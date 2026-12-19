/**
 * Concept2 PM3 / PM4 / PM5 CSAFE Protocol over USB HID
 *
 * Implements the official Concept2 PM3/PM4/PM5 CSAFE Communication Definition:
 *  - USB Vendor ID: 0x17A4 (Concept2)
 *  - USB Product IDs: 0x0001 (PM3), 0x0002 (PM4), 0x0003/0x0004 (PM5)
 *  - Standard CSAFE framing: [0xF1] [contents...] [XOR checksum] [0xF2]
 *  - Byte stuffing for 0xF0..0xF3 -> [0xF3, byte - 0xF0]
 *  - USB HID Report IDs: 0x01 (20B payload), 0x04 (62B on PM3/PM4, 500B on PM5 v26+), 0x02 (120B payload)
 *  - Public PM3 CSAFE Polling (strictly compliant with PM3/PM4 Spec Table 3 & 96-byte max frame):
 *      Poll A (Standard CSAFE): WorkTime, Horizontal Dist, Pace, Cadence, Power, Calories, HeartRate (0xB0)
 *      Poll B (PM3 0x1A Public): PM WorkTime (0.01s), PM WorkDistance (0.1m), StrokeState, DragFactor
 *      Poll C (PM3 0x1A Force): ForcePlotData (0x6B) — dedicated isolated poll while driving
 */

import type { HeartRateState, StrokeState } from '../game/types';

export const CONCEPT2_VENDOR_ID = 0x17a4;
export const CONCEPT2_PRODUCT_IDS: Record<number, string> = {
  0x0001: 'Concept2 PM3',
  0x0002: 'Concept2 PM4',
  0x0003: 'Concept2 PM5',
  0x0004: 'Concept2 PM5',
  0x0017: 'Concept2 PM3/PM4',
};

// CSAFE Frame delimiters
export const CSAFE_EXT_FRAME_START_BYTE = 0xf0;
export const CSAFE_FRAME_START_BYTE = 0xf1;
export const CSAFE_FRAME_END_BYTE = 0xf2;
export const CSAFE_FRAME_STUFF_BYTE = 0xf3;

// CSAFE Previous Frame Status codes (statusByte >> 4) & 0x03
export const CSAFE_PREV_OK = 0x00;
export const CSAFE_PREV_REJECT = 0x01;
export const CSAFE_PREV_BAD = 0x02;
export const CSAFE_PREV_NOT_READY = 0x03;

export const CSAFE_SLAVE_STATES: Record<number, string> = {
  0: 'Error',
  1: 'Ready',
  2: 'Idle',
  3: 'HaveID',
  5: 'InUse',
  6: 'Paused',
  7: 'Finished',
  8: 'Manual',
  9: 'Offline',
};

// Standard CSAFE Short Commands (100% public on PM3/PM4/PM5)
export const CSAFE_GETSTATUS_CMD = 0x80;
export const CSAFE_RESET_CMD = 0x81;
export const CSAFE_GOIDLE_CMD = 0x82;
export const CSAFE_GOINUSE_CMD = 0x85;
export const CSAFE_GOFINISHED_CMD = 0x86;
export const CSAFE_GOREADY_CMD = 0x87;

export const CSAFE_GETVERSION_CMD = 0x91;
export const CSAFE_GETSERIAL_CMD = 0x94;

export const CSAFE_GETTWORK_CMD = 0xa0;
export const CSAFE_GETHORIZONTAL_CMD = 0xa1;
export const CSAFE_GETCALORIES_CMD = 0xa3;
export const CSAFE_GETPACE_CMD = 0xa6;
export const CSAFE_GETCADENCE_CMD = 0xa7;
export const CSAFE_GETHRCUR_CMD = 0xb0; // 1 byte: current BPM (0 or 255 if no strap)
export const CSAFE_GETPOWER_CMD = 0xb4;
export const CSAFE_GETHRAVG_CMD = 0xb5; // 1 byte: average BPM

// Standard Long Wrapper used by Concept2 PM3/PM4/PM5 for public PM-specific commands
export const CSAFE_SETUSERCFG1_CMD = 0x1a;
export const CSAFE_GETPMCFG_CMD = 0x7e;
export const CSAFE_GETPMDATA_CMD = 0x7f;

// Concept2 PM3 Public Short Commands (Table 3 of PM3/PM4 Spec — allowed inside 0x1A without auth)
export const CSAFE_PM_GET_WORKTIME = 0xa0; // 5 bytes: 4B uint32 (0.01s) + 1B frac
export const CSAFE_PM_GET_WORKDISTANCE = 0xa3; // 5 bytes: 4B uint32 (0.1m) + 1B frac
export const CSAFE_PM_GET_STROKESTATE = 0xbf; // 1 byte (0..4)
export const CSAFE_PM_GET_DRAGFACTOR = 0xc1; // 1 byte

// Concept2 PM4/PM5 Extended Proprietary Commands (parsed if ever present, NOT requested on PM3 public poll!)
export const CSAFE_PM_GET_STROKE_500MPACE = 0xa8;
export const CSAFE_PM_GET_STROKE_POWER = 0xa9;
export const CSAFE_PM_GET_STROKERATE = 0xb3;
export const CSAFE_PM_GET_AVG_HEARTRATE = 0xb6;
export const CSAFE_PM_GET_HEARTRATESTATE = 0xc3;

// Concept2 PM3 Public Long Pull Data Commands (inside 0x1A)
export const CSAFE_PM_GET_FORCEPLOTDATA = 0x6b; // [0x6B, 0x01, blockSize(<=32)]

// CSAFE Unit Codes
const UNIT_KM_0_0 = 0x21;
const UNIT_KM_0_1 = 0x22;
const UNIT_METERS_0_0 = 0x24;
const UNIT_METERS_0_1 = 0x25;
const UNIT_MINUTES_PER_MILE = 0x37;
const UNIT_MINUTES_PER_KM = 0x38;
const UNIT_SECONDS_PER_KM = 0x39;
const UNIT_SECONDS_PER_MILE = 0x3a;
const UNIT_STROKES_PER_MIN = 0x54;
const UNIT_WATTS = 0x58;

export interface ParsedCSAFEResponse {
  statusByte: number;
  slaveState: number;
  prevFrameStatus: number;
  workTimeSec?: number;
  workDistanceM?: number;
  /** True when workDistanceM came from high-resolution 0.1m PM_GET_WORKDISTANCE */
  workDistanceHighRes?: boolean;
  pace500mSec?: number;
  watts?: number;
  strokeRate?: number;
  strokeState?: StrokeState;
  dragFactor?: number;
  calories?: number;
  heartRate?: number;
  heartRateState?: HeartRateState;
  avgHeartRate?: number;
  forcePlotRaw?: number[];
  version?: {
    manufacturerId: number;
    cid: number;
    model: number;
    hwVersion: number;
    swVersion: number;
  };
  serialNumber?: string;
}

export interface HeartRateZoneInfo {
  zone: 0 | 1 | 2 | 3 | 4 | 5;
  label: string;
  color: string;
  pctMax: number;
}

/**
 * Compute 5-zone rowing Heart Rate training zone from live BPM & Max HR.
 */
export function computeHeartRateZone(bpm: number, maxHr = 190): HeartRateZoneInfo {
  if (!Number.isFinite(bpm) || bpm < 35 || bpm > 235) {
    return { zone: 0, label: 'NO HRM', color: '#72859c', pctMax: 0 };
  }
  const safeMax = Math.max(130, Math.min(220, maxHr));
  const pct = Math.round((bpm / safeMax) * 100);
  if (pct < 60) return { zone: 1, label: 'Z1 RECOVER', color: '#38bdf8', pctMax: pct };
  if (pct < 72) return { zone: 2, label: 'Z2 STEADY', color: '#10b981', pctMax: pct };
  if (pct < 82) return { zone: 3, label: 'Z3 TEMPO', color: '#eab308', pctMax: pct };
  if (pct < 91) return { zone: 4, label: 'Z4 THRESH', color: '#f97316', pctMax: pct };
  return { zone: 5, label: 'Z5 MAX', color: '#ef4444', pctMax: pct };
}

/**
 * Concept2 official physics conversion:
 *   Watts = 2.80 / (pace_sec_per_meter)^3
 */
export function wattsToSpeedMps(watts: number): number {
  if (!Number.isFinite(watts) || watts <= 0.1) return 0;
  return Math.cbrt(watts / 2.8);
}

export function speedMpsToWatts(speedMps: number): number {
  if (!Number.isFinite(speedMps) || speedMps <= 0.01) return 0;
  return 2.8 * speedMps * speedMps * speedMps;
}

export function pace500mToSpeedMps(pace500mSec: number): number {
  if (!Number.isFinite(pace500mSec) || pace500mSec <= 10 || pace500mSec > 1200) return 0;
  return 500 / pace500mSec;
}

export function speedMpsToPace500m(speedMps: number): number {
  if (!Number.isFinite(speedMps) || speedMps <= 0.25) return 0;
  return 500 / speedMps;
}

export function mapStrokeState(code: number): StrokeState {
  switch (code) {
    case 0:
      return 'waiting_min_speed';
    case 1:
      return 'waiting_accelerate';
    case 2:
      return 'driving';
    case 3:
      return 'dwelling';
    case 4:
      return 'recovery';
    default:
      return 'waiting_min_speed';
  }
}

export function mapHeartRateState(code: number): HeartRateState {
  if (code >= 2) return 'locked';
  if (code === 1) return 'searching';
  return 'none';
}

export function describePrevFrameStatus(code: number): string {
  switch (code) {
    case CSAFE_PREV_OK:
      return 'OK';
    case CSAFE_PREV_REJECT:
      return 'PrevReject';
    case CSAFE_PREV_BAD:
      return 'PrevBad';
    case CSAFE_PREV_NOT_READY:
      return 'PrevNotReady';
    default:
      return `Status(${code})`;
  }
}

export function bytesToHex(bytes: Uint8Array | number[], maxLen = 48): string {
  const arr = Array.from(bytes.slice(0, maxLen));
  const s = arr.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  return bytes.length > maxLen ? `${s} … (+${bytes.length - maxLen}B)` : s;
}

export function stuffCSAFEBytes(raw: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i] & 0xff;
    if (b >= 0xf0 && b <= 0xf3) {
      out.push(CSAFE_FRAME_STUFF_BYTE, b - 0xf0);
    } else {
      out.push(b);
    }
  }
  return out;
}

export function unstuffCSAFEBytes(stuffed: Uint8Array | number[]): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < stuffed.length; i++) {
    const b = stuffed[i] & 0xff;
    if (b === CSAFE_FRAME_STUFF_BYTE && i + 1 < stuffed.length) {
      out.push(0xf0 + (stuffed[i + 1] & 0x03));
      i++;
    } else {
      out.push(b);
    }
  }
  return new Uint8Array(out);
}

export function buildCSAFEFrame(commandBytes: number[]): Uint8Array {
  let checksum = 0;
  for (let i = 0; i < commandBytes.length; i++) {
    checksum ^= commandBytes[i] & 0xff;
  }
  const stuffed = stuffCSAFEBytes([...commandBytes, checksum]);
  const frame = new Uint8Array(stuffed.length + 2);
  frame[0] = CSAFE_FRAME_START_BYTE;
  frame.set(stuffed, 1);
  frame[frame.length - 1] = CSAFE_FRAME_END_BYTE;
  return frame;
}

export function wrapForConcept2HID(
  csafeFrame: Uint8Array,
  supportedReports?: Array<{ reportId: number; byteLength: number }>
): { reportId: number; data: Uint8Array } {
  // Always honor descriptor-advertised reports when available; otherwise use safe PM3/PM4/PM5 IDs (1 & 2, plus 4)
  const candidates =
    supportedReports && supportedReports.length > 0
      ? [...supportedReports].sort((a, b) => a.byteLength - b.byteLength)
      : [
          { reportId: 1, byteLength: 20 },
          { reportId: 4, byteLength: 62 },
          { reportId: 2, byteLength: 120 },
        ];

  const chosen =
    candidates.find((r) => r.byteLength >= csafeFrame.length) ??
    candidates[candidates.length - 1];

  const payload = new Uint8Array(chosen.byteLength);
  payload.set(csafeFrame.subarray(0, Math.min(csafeFrame.length, chosen.byteLength)), 0);
  return { reportId: chosen.reportId, data: payload };
}

export function extractCSAFEFrameFromHID(hidPayload: Uint8Array): Uint8Array | null {
  let startIdx = -1;
  let endIdx = -1;

  for (let i = 0; i < hidPayload.length; i++) {
    const b = hidPayload[i];
    if (startIdx === -1) {
      if (b === CSAFE_FRAME_START_BYTE || b === CSAFE_EXT_FRAME_START_BYTE) {
        startIdx = i;
      }
    } else if (b === CSAFE_FRAME_END_BYTE) {
      endIdx = i;
      break;
    }
  }

  if (startIdx === -1 || endIdx <= startIdx + 1) {
    return null;
  }

  const isExtended = hidPayload[startIdx] === CSAFE_EXT_FRAME_START_BYTE;
  const unstuffed = unstuffCSAFEBytes(hidPayload.subarray(startIdx + 1, endIdx));
  const contentStart = isExtended ? 2 : 0;
  if (unstuffed.length < contentStart + 2) {
    return null;
  }

  const expectedChecksum = unstuffed[unstuffed.length - 1];
  // Per Concept2 CSAFE spec (Page 9): checksum XOR covers frame contents excluding start/stop flags & addresses
  let computed = 0;
  for (let i = contentStart; i < unstuffed.length - 1; i++) {
    computed ^= unstuffed[i];
  }
  if (computed !== expectedChecksum) {
    // Some older extended-frame implementations include dst/src in checksum; try fallback before rejecting
    if (isExtended) {
      let computedWithAddr = 0;
      for (let i = 0; i < unstuffed.length - 1; i++) {
        computedWithAddr ^= unstuffed[i];
      }
      if (computedWithAddr !== expectedChecksum) {
        return null;
      }
    } else {
      return null;
    }
  }

  return unstuffed.subarray(contentStart, unstuffed.length - 1);
}

/**
 * Poll A — Standard Public CSAFE Telemetry Frame (10 bytes TX -> fits in HID Report ID #1).
 * 100% supported on EVERY Concept2 PM3, PM4, and PM5 firmware without proprietary extensions!
 */
export function buildStandardTelemetryPollFrame(): Uint8Array {
  return buildCSAFEFrame([
    CSAFE_GETTWORK_CMD,
    CSAFE_GETHORIZONTAL_CMD,
    CSAFE_GETPACE_CMD,
    CSAFE_GETCADENCE_CMD,
    CSAFE_GETPOWER_CMD,
    CSAFE_GETCALORIES_CMD,
    CSAFE_GETHRCUR_CMD,
  ]);
}

/**
 * Poll B — Official PM3/PM4/PM5 Public Extensions via CSAFE_SETUSERCFG1_CMD (0x1A).
 * Uses ONLY commands documented in Table 3 of the PM3/PM4 Public CSAFE Spec (9 bytes TX -> Report ID #1).
 */
export function buildPM3ExtensionsPollFrame(): Uint8Array {
  const pmSubCommands: number[] = [
    CSAFE_PM_GET_WORKTIME,
    CSAFE_PM_GET_WORKDISTANCE,
    CSAFE_PM_GET_STROKESTATE,
    CSAFE_PM_GET_DRAGFACTOR,
  ];
  return buildCSAFEFrame([CSAFE_SETUSERCFG1_CMD, pmSubCommands.length, ...pmSubCommands]);
}

/**
 * Poll C — Dedicated Force Plot Data Poll via 0x1A + 0x6B (8 bytes TX -> Report ID #1).
 * Isolated so if older PM3 firmware or PM5v1 rejects 0x6B, core rowing telemetry is never impacted.
 */
export function buildForcePlotPollFrame(blockSizeBytes = 16): Uint8Array {
  const clampedSize = Math.max(4, Math.min(32, blockSizeBytes & ~1));
  return buildCSAFEFrame([
    CSAFE_SETUSERCFG1_CMD,
    3,
    CSAFE_PM_GET_FORCEPLOTDATA,
    0x01,
    clampedSize,
  ]);
}

/**
 * Legacy helper retained for API compatibility — builds a compact PM3-safe combined frame
 * using strictly public Table 3 commands (no unauthenticated 0xC3/0xB6).
 */
export function buildTelemetryPollFrame(includeForcePlot = false): Uint8Array {
  const pmSubCommands: number[] = [
    CSAFE_PM_GET_WORKTIME,
    CSAFE_PM_GET_WORKDISTANCE,
    CSAFE_PM_GET_STROKESTATE,
    CSAFE_PM_GET_DRAGFACTOR,
  ];
  if (includeForcePlot) {
    pmSubCommands.push(CSAFE_PM_GET_FORCEPLOTDATA, 0x01, 0x10);
  }

  const commands: number[] = [
    CSAFE_GETPACE_CMD,
    CSAFE_GETCADENCE_CMD,
    CSAFE_GETPOWER_CMD,
    CSAFE_GETCALORIES_CMD,
    CSAFE_GETHRCUR_CMD,
    CSAFE_SETUSERCFG1_CMD,
    pmSubCommands.length,
    ...pmSubCommands,
  ];

  return buildCSAFEFrame(commands);
}

export function buildVersionQueryFrame(): Uint8Array {
  return buildCSAFEFrame([CSAFE_GETVERSION_CMD, CSAFE_GETSERIAL_CMD]);
}

export function buildResetWorkoutFrame(): Uint8Array {
  return buildCSAFEFrame([CSAFE_GOIDLE_CMD, CSAFE_RESET_CMD, CSAFE_GOREADY_CMD]);
}

export function parseCSAFEResponse(contents: Uint8Array): ParsedCSAFEResponse | null {
  if (contents.length < 1) return null;

  const statusByte = contents[0];
  const parsed: ParsedCSAFEResponse = {
    statusByte,
    slaveState: statusByte & 0x0f,
    prevFrameStatus: (statusByte >> 4) & 0x03,
  };

  let i = 1;
  while (i + 1 < contents.length) {
    const cmdId = contents[i++];
    const len = contents[i++];
    if (i + len > contents.length) break;
    const data = contents.subarray(i, i + len);
    i += len;

    switch (cmdId) {
      case CSAFE_GETVERSION_CMD:
        if (len >= 5) {
          parsed.version = {
            manufacturerId: data[0],
            cid: data[1],
            model: data[2],
            hwVersion: data[3] | ((data[4] ?? 0) << 8),
            swVersion: len >= 7 ? data[5] | (data[6] << 8) : data[4],
          };
        }
        break;

      case CSAFE_GETSERIAL_CMD: {
        let serial = '';
        for (let j = 0; j < len; j++) {
          const ch = data[j];
          if (ch >= 0x20 && ch <= 0x7e) serial += String.fromCharCode(ch);
        }
        parsed.serialNumber = serial.trim();
        break;
      }

      case CSAFE_GETTWORK_CMD:
        if (len >= 3 && parsed.workTimeSec === undefined) {
          parsed.workTimeSec = data[0] * 3600 + data[1] * 60 + data[2];
        }
        break;

      case CSAFE_GETHORIZONTAL_CMD:
        if (len >= 2 && !parsed.workDistanceHighRes) {
          let raw = 0;
          let unit = UNIT_METERS_0_0;
          if (len >= 5) {
            raw = (data[0] | (data[1] << 8) | (data[2] << 16) | (data[3] << 24)) >>> 0;
            unit = data[4];
          } else if (len >= 3) {
            raw = data[0] | (data[1] << 8);
            unit = data[2];
          } else {
            raw = data[0] | (data[1] << 8);
          }

          if (unit === UNIT_METERS_0_1) parsed.workDistanceM = raw * 0.1;
          else if (unit === UNIT_KM_0_1) parsed.workDistanceM = raw * 100;
          else if (unit === UNIT_KM_0_0) parsed.workDistanceM = raw * 1000;
          else parsed.workDistanceM = raw;
        }
        break;

      case CSAFE_GETCALORIES_CMD:
        if (len >= 2) {
          parsed.calories = data[0] | (data[1] << 8);
        }
        break;

      case CSAFE_GETPACE_CMD:
        if (len >= 2) {
          const raw = data[0] | (data[1] << 8);
          const unit = len >= 3 ? data[2] : UNIT_SECONDS_PER_KM;
          if (raw === 0 || raw >= 0xfffe) {
            parsed.pace500mSec = 0;
          } else if (unit === UNIT_SECONDS_PER_KM) {
            parsed.pace500mSec = raw * 0.5;
          } else if (unit === UNIT_MINUTES_PER_KM) {
            parsed.pace500mSec = raw * 30;
          } else if (unit === UNIT_SECONDS_PER_MILE) {
            parsed.pace500mSec = raw * (500 / 1609.344);
          } else if (unit === UNIT_MINUTES_PER_MILE) {
            parsed.pace500mSec = raw * 60 * (500 / 1609.344);
          } else {
            parsed.pace500mSec = raw * 0.5;
          }
          if (parsed.pace500mSec > 900) {
            parsed.pace500mSec = 0;
          }
        }
        break;

      case CSAFE_GETCADENCE_CMD: {
        // PM3 Spec: usually 3 bytes [LSB, MSB, 0x54], but some firmware returns 2 bytes [SPM, 0x54] or 1 byte [SPM]
        let spm = 0;
        if (len >= 3) {
          spm = data[0] | (data[1] << 8);
        } else if (len === 2) {
          spm = data[1] === UNIT_STROKES_PER_MIN ? data[0] : data[0] | (data[1] << 8);
        } else if (len === 1) {
          spm = data[0];
        }
        if (spm <= 99) {
          parsed.strokeRate = spm;
        }
        break;
      }

      case CSAFE_GETPOWER_CMD: {
        let watts = 0;
        if (len >= 3) {
          watts = data[0] | (data[1] << 8);
        } else if (len === 2) {
          watts = data[1] === UNIT_WATTS ? data[0] : data[0] | (data[1] << 8);
        } else if (len === 1) {
          watts = data[0];
        }
        if (watts < 0xfffe && watts <= 4000) {
          parsed.watts = watts;
        }
        break;
      }

      case CSAFE_GETHRCUR_CMD:
        if (len >= 1) {
          const bpm = data[0];
          // PM3 returns 0 or 255 (0xFF) when no chest strap is detected
          parsed.heartRate = bpm >= 35 && bpm <= 235 ? bpm : 0;
        }
        break;

      case CSAFE_GETHRAVG_CMD:
        if (len >= 1) {
          const bpm = data[0];
          if (bpm >= 35 && bpm <= 235) {
            parsed.avgHeartRate = bpm;
          }
        }
        break;

      case CSAFE_SETUSERCFG1_CMD:
      case CSAFE_GETPMDATA_CMD:
      case CSAFE_GETPMCFG_CMD:
        parsePMProprietaryBlock(data, parsed);
        break;
    }
  }

  // Fallback cross-derivation between watts & pace if one is missing
  if ((parsed.pace500mSec === undefined || parsed.pace500mSec === 0) && parsed.watts && parsed.watts > 0) {
    parsed.pace500mSec = speedMpsToPace500m(wattsToSpeedMps(parsed.watts));
  } else if ((parsed.watts === undefined || parsed.watts === 0) && parsed.pace500mSec && parsed.pace500mSec > 10) {
    parsed.watts = Math.round(speedMpsToWatts(pace500mToSpeedMps(parsed.pace500mSec)));
  }

  // If valid BPM is reported directly via CSAFE_GETHRCUR_CMD (0xB0), mark HR state as locked
  if (parsed.heartRate && parsed.heartRate >= 35 && parsed.heartRate <= 235) {
    parsed.heartRateState = 'locked';
  } else if (parsed.heartRate === 0 && parsed.heartRateState === undefined) {
    parsed.heartRateState = 'none';
  }

  return parsed;
}

function parsePMProprietaryBlock(block: Uint8Array, out: ParsedCSAFEResponse): void {
  let j = 0;
  while (j + 1 < block.length) {
    const subId = block[j++];
    const subLen = block[j++];
    if (j + subLen > block.length) break;
    const subData = block.subarray(j, j + subLen);
    j += subLen;

    switch (subId) {
      case CSAFE_PM_GET_WORKTIME:
        if (subLen >= 4) {
          const centisec =
            (subData[0] |
              (subData[1] << 8) |
              (subData[2] << 16) |
              (subData[3] << 24)) >>>
            0;
          out.workTimeSec = centisec / 100;
        }
        break;

      case CSAFE_PM_GET_WORKDISTANCE:
        if (subLen >= 4) {
          const decimeters =
            (subData[0] |
              (subData[1] << 8) |
              (subData[2] << 16) |
              (subData[3] << 24)) >>>
            0;
          out.workDistanceM = decimeters / 10;
          out.workDistanceHighRes = true;
        }
        break;

      case CSAFE_PM_GET_STROKE_500MPACE:
        if (subLen >= 4) {
          const centisec =
            (subData[0] |
              (subData[1] << 8) |
              (subData[2] << 16) |
              (subData[3] << 24)) >>>
            0;
          if (centisec > 0 && centisec < 90000) out.pace500mSec = centisec / 100;
        }
        break;

      case CSAFE_PM_GET_STROKE_POWER:
        if (subLen >= 4) {
          const w =
            (subData[0] |
              (subData[1] << 8) |
              (subData[2] << 16) |
              (subData[3] << 24)) >>>
            0;
          if (w <= 4000) out.watts = w;
        }
        break;

      case CSAFE_PM_GET_STROKERATE:
        if (subLen >= 1 && subData[0] <= 99) {
          out.strokeRate = subData[0];
        }
        break;

      case CSAFE_PM_GET_AVG_HEARTRATE:
        if (subLen >= 1 && subData[0] >= 35 && subData[0] <= 235) {
          out.avgHeartRate = subData[0];
        }
        break;

      case CSAFE_PM_GET_STROKESTATE:
        if (subLen >= 1) {
          out.strokeState = mapStrokeState(subData[0]);
        }
        break;

      case CSAFE_PM_GET_DRAGFACTOR:
        if (subLen >= 1 && subData[0] > 0 && subData[0] < 255) {
          out.dragFactor = subData[0];
        }
        break;

      case CSAFE_PM_GET_HEARTRATESTATE:
        if (subLen >= 1) {
          out.heartRateState = mapHeartRateState(subData[0]);
        }
        break;

      case CSAFE_PM_GET_FORCEPLOTDATA:
        if (subLen >= 1) {
          const validBytes = Math.min(subData[0], subLen - 1);
          const samples: number[] = [];
          for (let k = 1; k + 1 < 1 + validBytes; k += 2) {
            samples.push(subData[k] | (subData[k + 1] << 8));
          }
          if (samples.length > 0) {
            out.forcePlotRaw = samples;
          }
        }
        break;
    }
  }
}
