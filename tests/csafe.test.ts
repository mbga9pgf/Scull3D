import { describe, expect, it } from 'vitest';
import {
  CSAFE_EXT_FRAME_START_BYTE,
  CSAFE_FRAME_END_BYTE,
  CSAFE_FRAME_START_BYTE,
  CSAFE_GETCADENCE_CMD,
  CSAFE_GETHORIZONTAL_CMD,
  CSAFE_GETHRCUR_CMD,
  CSAFE_GETPACE_CMD,
  CSAFE_GETPOWER_CMD,
  CSAFE_GETTWORK_CMD,
  CSAFE_PM_GET_AVG_HEARTRATE,
  CSAFE_PM_GET_DRAGFACTOR,
  CSAFE_PM_GET_FORCEPLOTDATA,
  CSAFE_PM_GET_HEARTRATESTATE,
  CSAFE_PM_GET_STROKESTATE,
  CSAFE_PM_GET_WORKDISTANCE,
  CSAFE_PM_GET_WORKTIME,
  CSAFE_PREV_REJECT,
  CSAFE_SETUSERCFG1_CMD,
  buildCSAFEFrame,
  buildForcePlotPollFrame,
  buildPM3ExtensionsPollFrame,
  buildStandardTelemetryPollFrame,
  buildTelemetryPollFrame,
  computeHeartRateZone,
  extractCSAFEFrameFromHID,
  pace500mToSpeedMps,
  parseCSAFEResponse,
  speedMpsToWatts,
  stuffCSAFEBytes,
  unstuffCSAFEBytes,
  wattsToSpeedMps,
  wrapForConcept2HID,
} from '../src/pm3/csafe';

describe('Concept2 PM3 CSAFE Protocol & HRM', () => {
  it('correctly byte-stuffs and unstuffs 0xF0..0xF3 reserved bytes', () => {
    const raw = [0x10, 0xf0, 0xf1, 0xf2, 0xf3, 0x7f];
    const stuffed = stuffCSAFEBytes(raw);
    expect(stuffed).toEqual([0x10, 0xf3, 0x00, 0xf3, 0x01, 0xf3, 0x02, 0xf3, 0x03, 0x7f]);
    const unstuffed = Array.from(unstuffCSAFEBytes(stuffed));
    expect(unstuffed).toEqual(raw);
  });

  it('builds 3 fault-isolated PM3-safe poll frames that all fit in universal HID Report ID #1 (<=20B) and omit unauthenticated 0xC3/0xB6', () => {
    const std = buildStandardTelemetryPollFrame();
    const ext = buildPM3ExtensionsPollFrame();
    const frc = buildForcePlotPollFrame(16);
    const legacy = buildTelemetryPollFrame(false);

    for (const frame of [std, ext, frc, legacy]) {
      expect(frame[0]).toBe(CSAFE_FRAME_START_BYTE);
      expect(frame[frame.length - 1]).toBe(CSAFE_FRAME_END_BYTE);
      const wrapped = wrapForConcept2HID(frame);
      expect(wrapped.reportId).toBe(1);
      expect(wrapped.data.length).toBe(20);
      const extracted = extractCSAFEFrameFromHID(wrapped.data);
      expect(extracted).not.toBeNull();
      // Never send unauthenticated PM4/PM5-only 0xC3 or 0xB6 commands to a PM3
      expect(Array.from(extracted!)).not.toContain(CSAFE_PM_GET_HEARTRATESTATE);
      expect(Array.from(extracted!)).not.toContain(CSAFE_PM_GET_AVG_HEARTRATE);
    }

    const stdExtracted = extractCSAFEFrameFromHID(wrapForConcept2HID(std).data)!;
    expect(Array.from(stdExtracted)).toContain(CSAFE_GETTWORK_CMD);
    expect(Array.from(stdExtracted)).toContain(CSAFE_GETHORIZONTAL_CMD);
    expect(Array.from(stdExtracted)).toContain(CSAFE_GETHRCUR_CMD);
  });

  it('parses standard public CSAFE response including 2-byte cadence, horizontal distance, and invalid 0xFF HR filtering', () => {
    const payload = [
      0x85, // Frame toggle + SLAVESTATE_INUSE
      CSAFE_GETTWORK_CMD, 3, 0x00, 0x02, 0x15, // 2m 21s = 141s
      CSAFE_GETHORIZONTAL_CMD, 3, 0xf4, 0x01, 0x24, // 500 m (unit 0x24)
      CSAFE_GETPACE_CMD, 3, 0xe6, 0x00, 0x39, // 230 sec/km = 115.0 sec/500m
      CSAFE_GETCADENCE_CMD, 2, 27, 0x54, // 2-byte format: [27 SPM, unit 0x54]
      CSAFE_GETPOWER_CMD, 3, 0xe6, 0x00, 0x58, // 230 W
      CSAFE_GETHRCUR_CMD, 1, 0xff, // 0xFF = no HR strap connected on PM3
    ];

    const frame = buildCSAFEFrame(payload);
    const extracted = extractCSAFEFrameFromHID(wrapForConcept2HID(frame).data);
    expect(extracted).not.toBeNull();

    const parsed = parseCSAFEResponse(extracted!);
    expect(parsed).not.toBeNull();
    expect(parsed!.slaveState).toBe(5);
    expect(parsed!.workTimeSec).toBe(141);
    expect(parsed!.workDistanceM).toBe(500);
    expect(parsed!.pace500mSec).toBeCloseTo(115.0, 2);
    expect(parsed!.strokeRate).toBe(27);
    expect(parsed!.watts).toBe(230);
    expect(parsed!.heartRate).toBe(0);
    expect(parsed!.heartRateState).toBe('none');
  });

  it('parses a realistic PM3 USB HID telemetry response including 0x1A extensions and Heart Rate Monitor data', () => {
    const pmBlock = [
      CSAFE_PM_GET_WORKTIME, 5, 0x39, 0x30, 0x00, 0x00, 0x00,
      CSAFE_PM_GET_WORKDISTANCE, 5, 0x32, 0x15, 0x00, 0x00, 0x00,
      CSAFE_PM_GET_STROKESTATE, 1, 0x02,
      CSAFE_PM_GET_DRAGFACTOR, 1, 125,
      CSAFE_PM_GET_FORCEPLOTDATA, 5, 4, 120, 0, 84, 1,
    ];

    const payload = [
      0x05, // SLAVESTATE_INUSE
      CSAFE_GETPACE_CMD, 3, 0xe6, 0x00, 0x39,
      CSAFE_GETCADENCE_CMD, 3, 28, 0x00, 0x54,
      CSAFE_GETPOWER_CMD, 3, 0xe6, 0x00, 0x58,
      CSAFE_GETHRCUR_CMD, 1, 162, // 162 BPM live HR
      CSAFE_SETUSERCFG1_CMD, pmBlock.length, ...pmBlock,
    ];

    const frame = buildCSAFEFrame(payload);
    const wrapped = wrapForConcept2HID(frame);
    expect(wrapped.reportId).toBe(4); // 62-byte report

    const extracted = extractCSAFEFrameFromHID(wrapped.data);
    expect(extracted).not.toBeNull();

    const parsed = parseCSAFEResponse(extracted!);
    expect(parsed).not.toBeNull();
    expect(parsed!.slaveState).toBe(5);
    expect(parsed!.pace500mSec).toBeCloseTo(115.0, 2);
    expect(parsed!.strokeRate).toBe(28);
    expect(parsed!.watts).toBe(230);
    expect(parsed!.heartRate).toBe(162);
    expect(parsed!.heartRateState).toBe('locked');
    expect(parsed!.workTimeSec).toBeCloseTo(123.45, 2);
    expect(parsed!.workDistanceM).toBeCloseTo(542.6, 1);
    expect(parsed!.workDistanceHighRes).toBe(true);
    expect(parsed!.strokeState).toBe('driving');
    expect(parsed!.dragFactor).toBe(125);
    expect(parsed!.forcePlotRaw).toEqual([120, 340]);
  });

  it('extracts extended CSAFE frames (0xF0) with payload-only checksum and detects PrevReject', () => {
    const content = [0x15]; // PrevReject (0x10) | InUse (0x05)
    const chk = content.reduce((a, b) => a ^ b, 0);
    const stuffed = stuffCSAFEBytes([0x00, 0xfd, ...content, chk]);
    const extFrame = new Uint8Array([CSAFE_EXT_FRAME_START_BYTE, ...stuffed, CSAFE_FRAME_END_BYTE]);

    const extracted = extractCSAFEFrameFromHID(extFrame);
    expect(extracted).not.toBeNull();
    const parsed = parseCSAFEResponse(extracted!);
    expect(parsed).not.toBeNull();
    expect(parsed!.prevFrameStatus).toBe(CSAFE_PREV_REJECT);
    expect(parsed!.slaveState).toBe(5);
  });

  it('computes 5-zone rowing Heart Rate training zones accurately and rejects invalid 255 BPM', () => {
    expect(computeHeartRateZone(0, 190).zone).toBe(0);
    expect(computeHeartRateZone(255, 190).zone).toBe(0);
    expect(computeHeartRateZone(108, 190).zone).toBe(1); // 57%
    expect(computeHeartRateZone(130, 190).zone).toBe(2); // 68%
    expect(computeHeartRateZone(148, 190).zone).toBe(3); // 78%
    expect(computeHeartRateZone(165, 190).zone).toBe(4); // 87%
    expect(computeHeartRateZone(180, 190).zone).toBe(5); // 95%
  });

  it('rejects corrupted CSAFE frames with invalid checksum', () => {
    const frame = buildCSAFEFrame([0x05, CSAFE_GETPOWER_CMD, 3, 0xc8, 0x00, 0x58]);
    frame[2] ^= 0xff;
    expect(extractCSAFEFrameFromHID(frame)).toBeNull();
  });

  it('matches Concept2 official Watts <-> Pace physics equation', () => {
    const speed = pace500mToSpeedMps(120);
    const watts = speedMpsToWatts(speed);
    expect(watts).toBeCloseTo(202.5, 0);
    expect(wattsToSpeedMps(watts)).toBeCloseTo(speed, 4);
  });
});
