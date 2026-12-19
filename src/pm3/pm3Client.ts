/**
 * Unified Concept2 PM3/PM4/PM5 Input Manager
 *
 * Supports three transparent input feeds:
 *  1. Direct USB HID via Browser WebHID API (Chrome / Edge / Electron) — plug-and-play with Concept2 PM3!
 *  2. Local USB Bridge via WebSocket (ws://localhost:8765) — works with bridge/pm3_bridge.py on any browser/OS.
 *  3. Built-in Concept2 Flywheel Physics Simulator — Manual (Spacebar/Click pull) or Auto-Pace Erg Emulator.
 */

import type {
  InputSourceMode,
  PM3DiagnosticEvent,
  PM3Telemetry,
  StrokeState,
} from '../game/types';
import {
  CONCEPT2_PRODUCT_IDS,
  CONCEPT2_VENDOR_ID,
  CSAFE_PREV_OK,
  CSAFE_SLAVE_STATES,
  buildForcePlotPollFrame,
  buildPM3ExtensionsPollFrame,
  buildResetWorkoutFrame,
  buildStandardTelemetryPollFrame,
  buildVersionQueryFrame,
  bytesToHex,
  describePrevFrameStatus,
  extractCSAFEFrameFromHID,
  pace500mToSpeedMps,
  parseCSAFEResponse,
  speedMpsToPace500m,
  speedMpsToWatts,
  wattsToSpeedMps,
  wrapForConcept2HID,
} from './csafe';

// Minimal WebHID type declarations so strict TS builds cleanly across all DOM lib versions
interface HIDReportItemLike {
  reportSize?: number;
  reportCount?: number;
  isConstant?: boolean;
}
interface HIDReportInfoLike {
  reportId: number;
  items?: HIDReportItemLike[];
}
interface HIDCollectionInfoLike {
  usagePage?: number;
  usage?: number;
  outputReports?: HIDReportInfoLike[];
  inputReports?: HIDReportInfoLike[];
}
interface HIDInputReportEventLike extends Event {
  reportId: number;
  data: DataView;
}
interface HIDDeviceLike {
  opened: boolean;
  vendorId: number;
  productId: number;
  productName: string;
  collections: HIDCollectionInfoLike[];
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: Uint8Array): Promise<void>;
  addEventListener(
    type: 'inputreport',
    listener: (ev: HIDInputReportEventLike) => void
  ): void;
  removeEventListener(
    type: 'inputreport',
    listener: (ev: HIDInputReportEventLike) => void
  ): void;
}
interface NavigatorWithHID extends Navigator {
  hid?: {
    requestDevice(options: {
      filters: Array<{ vendorId?: number; productId?: number }>;
    }): Promise<HIDDeviceLike[]>;
    getDevices(): Promise<HIDDeviceLike[]>;
    addEventListener(
      type: 'disconnect',
      listener: (ev: { device: HIDDeviceLike }) => void
    ): void;
  };
}

export type TelemetryListener = (telemetry: PM3Telemetry) => void;
export type DiagnosticListener = (event: PM3DiagnosticEvent) => void;

type PollKind = 'version' | 'standard' | 'pm3ext' | 'forceplot' | 'reset';

interface HIDTransportCandidate {
  reportId: number;
  byteLength: number;
  label: string;
}

export function createEmptyTelemetry(
  source: InputSourceMode = 'simulator',
  deviceName = 'PM3 Disconnected'
): PM3Telemetry {
  return {
    timestamp: performance.now(),
    connected: false,
    source,
    deviceName,
    workTimeSec: 0,
    workDistanceM: 0,
    speedMps: 0,
    pace500mSec: 0,
    watts: 0,
    strokeRate: 0,
    strokeState: 'waiting_min_speed',
    dragFactor: 120,
    calories: 0,
    heartRate: 0,
    heartRateState: 'none',
    forceCurve: [],
    strokeCount: 0,
  };
}

/**
 * Realistic Concept2 Ergometer Flywheel Simulator
 * Models rotational inertia, damper drag factor, drive/dwell/recovery stroke state machine,
 * physiological first-order heart rate lag, and 64Hz bell-shaped force curve generation.
 */
export class ErgSimulator {
  public autoRow = false;
  public targetSplitSec = 115; // 1:55.0 / 500m
  public targetSpm = 26;
  public dragFactor = 120;

  private isManualPulling = false;
  private driveProgress = 0; // 0..1 within drive
  private strokePhaseTimer = 0;
  private strokeState: StrokeState = 'waiting_min_speed';
  private speedMps = 0;
  private workTimeSec = 0;
  private workDistanceM = 0;
  private calories = 0;
  private simHeartRate = 74;
  private strokeCount = 0;
  private lastStrokeTimestamps: number[] = [];
  private forceCurve: number[] = [];
  private currentDriveForce: number[] = [];
  private lastManualPullEnd = 0;

  public reset(): void {
    this.driveProgress = 0;
    this.strokePhaseTimer = 0;
    this.strokeState = 'waiting_min_speed';
    this.speedMps = 0;
    this.workTimeSec = 0;
    this.workDistanceM = 0;
    this.calories = 0;
    this.strokeCount = 0;
    this.lastStrokeTimestamps = [];
    this.forceCurve = [];
    this.currentDriveForce = [];
  }

  public setManualPull(active: boolean): void {
    if (active && !this.isManualPulling) {
      if (this.strokeState !== 'driving') {
        this.startDrive();
      }
    } else if (!active && this.isManualPulling) {
      this.lastManualPullEnd = performance.now();
    }
    this.isManualPulling = active;
  }

  private startDrive(): void {
    this.strokeState = 'driving';
    this.driveProgress = 0;
    this.strokePhaseTimer = 0;
    this.currentDriveForce = [];
    this.strokeCount++;
    const now = performance.now();
    this.lastStrokeTimestamps.push(now);
    if (this.lastStrokeTimestamps.length > 5) {
      this.lastStrokeTimestamps.shift();
    }
  }

  public step(dt: number, activeWorkout: boolean): PM3Telemetry {
    const clampedDt = Math.min(dt, 0.1);
    const now = performance.now();

    // Drag deceleration proportional to dragFactor (k = dragFactor * 1e-6 * v^2 feel)
    const dragCoeff = 0.068 * (this.dragFactor / 120);

    if (this.autoRow && activeWorkout) {
      const cycleSec = 60 / Math.max(14, Math.min(44, this.targetSpm));
      const driveSec = Math.min(0.85, cycleSec * 0.34);
      const dwellSec = 0.08;
      this.strokePhaseTimer += clampedDt;

      if (this.strokeState === 'waiting_min_speed' || this.strokeState === 'waiting_accelerate') {
        this.startDrive();
      }

      if (this.strokeState === 'driving') {
        this.driveProgress = Math.min(1, this.strokePhaseTimer / driveSec);
        const targetSpeed = pace500mToSpeedMps(this.targetSplitSec);
        const bell = Math.sin(this.driveProgress * Math.PI);
        const forceSample = Math.max(
          0.05,
          bell * (0.85 + 0.15 * Math.sin(this.driveProgress * Math.PI * 2))
        );
        this.currentDriveForce.push(forceSample);
        if (this.currentDriveForce.length > 36) this.currentDriveForce.shift();
        this.forceCurve = [...this.currentDriveForce];

        // Accelerate flywheel toward slightly above target speed on drive so mean equals target
        const peakSpeed = targetSpeed * 1.075;
        const accel = (peakSpeed - this.speedMps) * 4.2 + bell * 1.9;
        this.speedMps = Math.max(0, this.speedMps + accel * clampedDt);

        if (this.strokePhaseTimer >= driveSec) {
          this.strokeState = 'dwelling';
          this.strokePhaseTimer = 0;
        }
      } else if (this.strokeState === 'dwelling') {
        this.speedMps = Math.max(
          0,
          this.speedMps - dragCoeff * this.speedMps * this.speedMps * clampedDt
        );
        if (this.strokePhaseTimer >= dwellSec) {
          this.strokeState = 'recovery';
          this.strokePhaseTimer = 0;
        }
      } else {
        // Recovery coasting
        this.speedMps = Math.max(
          0,
          this.speedMps - dragCoeff * this.speedMps * this.speedMps * clampedDt
        );
        const recoverySec = Math.max(0.45, cycleSec - driveSec - dwellSec);
        if (this.strokePhaseTimer >= recoverySec) {
          this.startDrive();
        }
      }
    } else {
      // Manual keyboard / click pulling mode
      const maxDriveSec = 0.85;
      if (this.isManualPulling && activeWorkout) {
        if (this.strokeState !== 'driving') {
          this.startDrive();
        }
        this.strokePhaseTimer += clampedDt;
        this.driveProgress = Math.min(1, this.strokePhaseTimer / maxDriveSec);
        const bell = Math.sin(this.driveProgress * Math.PI);
        const forceSample = Math.max(0.08, bell);
        this.currentDriveForce.push(forceSample);
        if (this.currentDriveForce.length > 36) this.currentDriveForce.shift();
        this.forceCurve = [...this.currentDriveForce];

        // Strong erg drive impulse scaled by stroke envelope
        const driveAccel = (4.8 + 3.2 * bell) * (0.9 + 0.1 * (this.dragFactor / 120));
        this.speedMps = Math.min(
          6.4,
          this.speedMps +
            driveAccel * clampedDt -
            dragCoeff * this.speedMps * this.speedMps * clampedDt * 0.4
        );

        if (this.strokePhaseTimer >= maxDriveSec) {
          this.strokeState = 'dwelling';
          this.strokePhaseTimer = 0;
          this.isManualPulling = false;
        }
      } else {
        // Coasting / recovery
        this.strokePhaseTimer += clampedDt;
        const decay = dragCoeff * this.speedMps * this.speedMps + 0.22 * this.speedMps;
        this.speedMps = Math.max(0, this.speedMps - decay * clampedDt);

        if (this.strokeState === 'driving') {
          this.strokeState = 'dwelling';
          this.strokePhaseTimer = 0;
        } else if (this.strokeState === 'dwelling' && this.strokePhaseTimer > 0.1) {
          this.strokeState = 'recovery';
          this.strokePhaseTimer = 0;
        } else if (this.speedMps < 0.25 && now - this.lastManualPullEnd > 3500) {
          this.strokeState = 'waiting_min_speed';
        }
      }
    }

    if (activeWorkout && this.speedMps > 0.15) {
      this.workTimeSec += clampedDt;
      this.workDistanceM += this.speedMps * clampedDt;
      const watts = speedMpsToWatts(this.speedMps);
      // Concept2 calorie formula: Cal/hr = (watts * 4 * 0.8604) + 300
      const calPerSec = (watts * 3.4416 + 300) / 3600;
      this.calories += calPerSec * clampedDt;
    }

    // Compute rolling SPM from stroke timestamps (or target SPM when auto-rowing)
    let spm = 0;
    if (this.autoRow && activeWorkout) {
      spm = this.targetSpm;
    } else if (this.lastStrokeTimestamps.length >= 2) {
      const oldest = this.lastStrokeTimestamps[0];
      const newest = this.lastStrokeTimestamps[this.lastStrokeTimestamps.length - 1];
      const age = now - newest;
      if (age < 4500 && newest > oldest) {
        const avgInterval = (newest - oldest) / (this.lastStrokeTimestamps.length - 1);
        spm = Math.round(Math.min(55, Math.max(10, 60000 / avgInterval)));
      }
    } else if (this.speedMps > 0.5) {
      spm = 20;
    }

    const watts = Math.round(speedMpsToWatts(this.speedMps));
    const pace500mSec = speedMpsToPace500m(this.speedMps);

    // Smooth physiological first-order HR response (rises under load, drops during rest)
    const targetHr =
      activeWorkout && this.speedMps > 0.35
        ? Math.min(188, 92 + watts * 0.27 + spm * 0.65)
        : 76;
    const hrTau = targetHr > this.simHeartRate ? 14.0 : 24.0;
    this.simHeartRate += ((targetHr - this.simHeartRate) * clampedDt) / hrTau;

    return {
      timestamp: now,
      connected: true,
      source: 'simulator',
      deviceName: this.autoRow
        ? 'PM3 Auto-Erg Simulator'
        : 'PM3 Manual Simulator (Space/Click)',
      firmwareVersion: 'SIM-3.0',
      workTimeSec: this.workTimeSec,
      workDistanceM: this.workDistanceM,
      speedMps: this.speedMps,
      pace500mSec,
      watts,
      strokeRate: spm,
      strokeState: this.strokeState,
      dragFactor: this.dragFactor,
      calories: Math.round(this.calories),
      heartRate: Math.round(this.simHeartRate),
      heartRateState: 'locked',
      forceCurve: this.forceCurve,
      strokeCount: this.strokeCount,
    };
  }
}

/**
 * Main PM3 Client managing WebHID, WebSocket Bridge, and Fallback ErgSimulator.
 */
export class Concept2PM3Client {
  public readonly simulator = new ErgSimulator();

  private mode: InputSourceMode = 'simulator';
  private telemetry: PM3Telemetry = createEmptyTelemetry('simulator');
  private listeners = new Set<TelemetryListener>();
  private diagListeners = new Set<DiagnosticListener>();

  // WebHID state
  private hidDevice: HIDDeviceLike | null = null;
  private hidOutputReports: Array<{ reportId: number; byteLength: number; dataByteLength: number }> = [];
  private transportCandidates: HIDTransportCandidate[] = [];
  private activeTransportIdx = 0;
  private transportLocked = false;
  private txSinceLastProbeSwitch = 0;
  private pollTimer: number | null = null;
  private pollInFlight = false;
  private pollCount = 0;
  private rxPacketCount = 0;
  private badPacketCount = 0;
  private lastRxTime = 0;
  private lastPollKind: PollKind = 'standard';
  private lastSentFrameHex = '';

  // Fault-isolated PM3 capability detection
  private pm3ExtEnabled = true;
  private pm3ExtRejectStreak = 0;
  private forcePlotEnabled = true;
  private forcePlotRejectStreak = 0;
  private lastHighResDistTime = 0;
  private lastRealStrokeStateTime = 0;
  private lastRealForcePlotTime = 0;

  // Distance-delta velocity fallback & synthetic stroke/force fallback when rowing
  private lastDistSampleM: number | null = null;
  private lastDistSampleTime = 0;
  private derivedSpeedMps = 0;
  private lastMovementTime = 0;
  private syntheticCyclePhase = 0;
  private syntheticDriveForce: number[] = [];
  private lastStrokeState: StrokeState = 'waiting_min_speed';
  private forcePlotAccumulator: number[] = [];

  private currentPollHz = 0;
  private rxCountWindow = 0;
  private rxWindowStart = performance.now();

  // WebSocket bridge state
  private ws: WebSocket | null = null;

  constructor() {
    const nav = navigator as NavigatorWithHID;
    if (nav.hid) {
      nav.hid.addEventListener('disconnect', (ev) => {
        if (this.hidDevice && ev.device === this.hidDevice) {
          this.logDiag('ERR', 'Concept2 USB device disconnected.');
          this.disconnectHardware();
        }
      });
    }
  }

  public static isWebHIDSupported(): boolean {
    return typeof navigator !== 'undefined' && 'hid' in navigator;
  }

  public getMode(): InputSourceMode {
    return this.mode;
  }

  public getTelemetry(): PM3Telemetry {
    return this.telemetry;
  }

  public getPollHz(): number {
    return this.currentPollHz;
  }

  public onTelemetry(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public onDiagnostic(listener: DiagnosticListener): () => void {
    this.diagListeners.add(listener);
    return () => this.diagListeners.delete(listener);
  }

  private emitTelemetry(t: PM3Telemetry): void {
    this.telemetry = t;
    for (const l of this.listeners) l(t);
  }

  private logDiag(direction: PM3DiagnosticEvent['direction'], message: string, hex?: string): void {
    const evt: PM3DiagnosticEvent = {
      timestamp: performance.now(),
      direction,
      message,
      hex,
    };
    for (const l of this.diagListeners) l(evt);
  }

  /**
   * Prompt user to select their Concept2 PM3/PM4/PM5 over WebHID USB.
   */
  public async connectWebHID(): Promise<boolean> {
    const nav = navigator as NavigatorWithHID;
    if (!nav.hid) {
      this.logDiag(
        'ERR',
        'WebHID is not supported in this browser. Use Chrome/Edge or connect via the local Python USB bridge.'
      );
      return false;
    }

    try {
      this.logDiag('INFO', 'Opening USB HID picker for Concept2 (VID 0x17A4)...');
      const devices = await nav.hid.requestDevice({
        filters: [{ vendorId: CONCEPT2_VENDOR_ID }],
      });

      if (!devices || devices.length === 0) {
        this.logDiag('INFO', 'No Concept2 device selected.');
        return false;
      }

      const best = this.pickBestConcept2Device(devices);
      await this.attachHIDDevice(best);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logDiag('ERR', `WebHID connect failed: ${msg}`);
      return false;
    }
  }

  /**
   * Attempt silent auto-reconnect to a previously authorized Concept2 PM3.
   */
  public async tryAutoReconnectHID(): Promise<boolean> {
    const nav = navigator as NavigatorWithHID;
    if (!nav.hid) return false;
    try {
      const devices = await nav.hid.getDevices();
      const c2Devices = devices.filter((d) => d.vendorId === CONCEPT2_VENDOR_ID);
      if (c2Devices.length > 0) {
        await this.attachHIDDevice(this.pickBestConcept2Device(c2Devices));
        return true;
      }
    } catch {
      // Ignore silent auto-reconnect errors
    }
    return false;
  }

  private pickBestConcept2Device(devices: HIDDeviceLike[]): HIDDeviceLike {
    const withCsafe = devices.find((d) =>
      (d.collections ?? []).some((c) =>
        (c.outputReports ?? []).some((r) => r.reportId === 1 || r.reportId === 2 || r.reportId === 4)
      )
    );
    return withCsafe ?? devices[0];
  }

  private async attachHIDDevice(device: HIDDeviceLike): Promise<void> {
    this.disconnectHardware();

    if (!device.opened) {
      await device.open();
    }

    this.hidDevice = device;
    this.hidOutputReports = this.discoverOutputReports(device);
    this.transportCandidates = this.buildTransportCandidates(this.hidOutputReports);
    this.activeTransportIdx = 0;
    this.transportLocked = false;
    this.txSinceLastProbeSwitch = 0;

    const modelLabel =
      CONCEPT2_PRODUCT_IDS[device.productId] ??
      (device.productName || `Concept2 USB (PID 0x${device.productId.toString(16)})`);

    this.mode = 'webhid';
    this.telemetry = createEmptyTelemetry('webhid', modelLabel);
    this.telemetry.connected = true;
    this.lastStrokeState = 'waiting_min_speed';
    this.forcePlotAccumulator = [];
    this.syntheticDriveForce = [];
    this.pollCount = 0;
    this.rxPacketCount = 0;
    this.badPacketCount = 0;
    this.currentPollHz = 0;
    this.rxCountWindow = 0;
    this.rxWindowStart = performance.now();

    // Reset adaptive PM3 capability flags for fresh connection
    this.pm3ExtEnabled = true;
    this.pm3ExtRejectStreak = 0;
    this.forcePlotEnabled = true;
    this.forcePlotRejectStreak = 0;
    this.lastHighResDistTime = 0;
    this.lastRealStrokeStateTime = 0;
    this.lastRealForcePlotTime = 0;
    this.lastDistSampleM = null;
    this.lastDistSampleTime = 0;
    this.derivedSpeedMps = 0;
    this.lastMovementTime = 0;
    this.syntheticCyclePhase = 0;

    device.addEventListener('inputreport', this.handleHIDInputReport);

    const inSummary = (device.collections ?? [])
      .flatMap((c) => c.inputReports ?? [])
      .map((r) => `ID ${r.reportId}`)
      .join(', ');

    this.logDiag(
      'INFO',
      `Connected to ${modelLabel} (VID 0x${device.vendorId.toString(16)}, PID 0x${device.productId.toString(16)}). OUT: ${this.hidOutputReports
        .map((r) => `ID ${r.reportId} (${r.dataByteLength}B/${r.byteLength}B)`)
        .join(', ')} | IN: ${inSummary || 'default'}`
    );

    // Query firmware & serial first using best transport candidate (Report #2 120B first on Windows!)
    await this.sendCSAFEFrame(buildVersionQueryFrame(), 'version', 'Version Query');

    // Poll every 95ms (~10.5 Hz) — respects PM3 CSAFE_INTERFRAMEGAP_MIN = 50ms
    this.pollTimer = window.setInterval(() => {
      void this.pollPM3Once();
    }, 95);

    this.emitTelemetry(this.telemetry);
  }

  private discoverOutputReports(
    device: HIDDeviceLike
  ): Array<{ reportId: number; byteLength: number; dataByteLength: number }> {
    const reports: Array<{ reportId: number; byteLength: number; dataByteLength: number }> = [];
    for (const col of device.collections ?? []) {
      for (const rep of col.outputReports ?? []) {
        let totalBits = 0;
        let dataBits = 0;
        for (const item of rep.items ?? []) {
          const bits = (item.reportSize ?? 8) * (item.reportCount ?? 1);
          totalBits += bits;
          if (!item.isConstant) {
            dataBits += bits;
          }
        }
        const byteLength = Math.ceil(totalBits / 8);
        const dataByteLength = Math.ceil((dataBits > 0 ? dataBits : totalBits) / 8);
        if (rep.reportId > 0 && byteLength > 0) {
          reports.push({ reportId: rep.reportId, byteLength, dataByteLength });
        }
      }
    }
    if (reports.length === 0) {
      return [
        { reportId: 1, byteLength: 20, dataByteLength: 20 },
        { reportId: 4, byteLength: 62, dataByteLength: 62 },
        { reportId: 2, byteLength: 120, dataByteLength: 120 },
      ];
    }
    return reports;
  }

  /**
   * Build ordered HID report transport candidates for Concept2 PM3/PM4/PM5.
   * CRITICAL WINDOWS 10 FIX: Windows pads every HID report in the collection to max length (120B),
   * causing Report ID #1 (120B) to mismatch PM3's 20B Report #1. Report ID #2 (120B) matches
   * Windows' 120B buffer 1:1 (just like Concept2's native PM3USBCP.DLL), and if no RX arrives,
   * we automatically probe Report #1 (20B), Report #4 (62B), and padded Report #1 (120B).
   */
  private buildTransportCandidates(
    discovered: Array<{ reportId: number; byteLength: number; dataByteLength: number }>
  ): HIDTransportCandidate[] {
    const list: HIDTransportCandidate[] = [];
    const pushUnique = (reportId: number, byteLength: number, label: string) => {
      if (!list.some((c) => c.reportId === reportId && c.byteLength === byteLength)) {
        list.push({ reportId, byteLength, label });
      }
    };

    const rep2 = discovered.find((r) => r.reportId === 2);
    const rep1 = discovered.find((r) => r.reportId === 1);
    const rep4 = discovered.find((r) => r.reportId === 4);

    // 1. Report ID #2 (120B) — exact native match on Windows 10 PM3/PM4/PM5
    if (rep2) {
      pushUnique(2, rep2.byteLength, `Report #2 (${rep2.byteLength}B native)`);
    } else {
      pushUnique(2, 120, 'Report #2 (120B)');
    }

    // 2. Report ID #1 with true data size (20B) — works on macOS/Linux & non-padded Windows drivers
    if (rep1) {
      pushUnique(1, Math.min(20, rep1.dataByteLength), `Report #1 (${Math.min(20, rep1.dataByteLength)}B short)`);
    } else {
      pushUnique(1, 20, 'Report #1 (20B short)');
    }

    // 3. Report ID #4 (62B on PM3/PM4; skip if PM5 500B unless no others respond)
    if (rep4 && rep4.dataByteLength <= 128) {
      pushUnique(4, Math.min(62, rep4.dataByteLength), `Report #4 (${Math.min(62, rep4.dataByteLength)}B)`);
    }

    // 4. Padded descriptor-length fallbacks
    if (rep1 && rep1.byteLength !== 20) {
      pushUnique(1, rep1.byteLength, `Report #1 (${rep1.byteLength}B padded)`);
    }
    if (rep4) {
      pushUnique(4, rep4.byteLength, `Report #4 (${rep4.byteLength}B descriptor)`);
    }

    return list;
  }

  private async sendCSAFEFrame(
    frame: Uint8Array,
    kind: PollKind,
    label?: string
  ): Promise<void> {
    if (!this.hidDevice || !this.hidDevice.opened) return;

    const candidate = this.transportCandidates[this.activeTransportIdx];
    let reportId: number;
    let data: Uint8Array;

    if (candidate && candidate.byteLength >= frame.length) {
      reportId = candidate.reportId;
      data = new Uint8Array(candidate.byteLength);
      data.set(frame, 0);
    } else {
      const wrapped = wrapForConcept2HID(frame, this.hidOutputReports);
      reportId = wrapped.reportId;
      data = wrapped.data;
    }

    this.lastPollKind = kind;
    this.lastSentFrameHex = bytesToHex(frame);
    try {
      await this.hidDevice.sendReport(reportId, data);
      if (!this.transportLocked) {
        this.txSinceLastProbeSwitch++;
      }
      if (label || this.pollCount <= 4 || this.pollCount % 25 === 0) {
        this.logDiag(
          'TX',
          label
            ? `${label} (Report #${reportId}, ${data.length}B)`
            : `Poll #${this.pollCount} [${kind}] (Report #${reportId}, ${data.length}B)`,
          this.lastSentFrameHex
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logDiag('ERR', `USB sendReport failed (Report #${reportId}, ${data.length}B): ${msg}`);
      if (!this.transportLocked && this.transportCandidates.length > 1) {
        this.advanceTransportCandidate('sendReport error');
      }
    }
  }

  private advanceTransportCandidate(reason: string): void {
    const prev = this.transportCandidates[this.activeTransportIdx];
    this.activeTransportIdx = (this.activeTransportIdx + 1) % this.transportCandidates.length;
    this.txSinceLastProbeSwitch = 0;
    const next = this.transportCandidates[this.activeTransportIdx];
    this.logDiag(
      'INFO',
      `No RX on ${prev?.label ?? 'previous'} (${reason}) — auto-probing ${next?.label ?? 'next'}...`
    );
  }

  /**
   * Fault-isolated 3-phase PM3 polling with automatic HID Report ID probing until first RX:
   *  - Until first RX arrives: probes Version Query / Standard CSAFE across Report #2 (120B), #1 (20B), #4 (62B), #1 (120B).
   *  - Once locked: alternates Standard Public CSAFE + Public 0x1A PM3 Extensions + Isolated ForcePlot.
   */
  private async pollPM3Once(): Promise<void> {
    if (!this.hidDevice || !this.hidDevice.opened) return;
    if (this.pollInFlight && performance.now() - this.lastRxTime < 320 && this.rxPacketCount > 0) {
      return; // Respect PM3 request/response flow control & 50ms interframe gap
    }

    // If we have sent 5 frames with zero RX packets, rotate to the next HID Report ID candidate
    if (!this.transportLocked && this.rxPacketCount === 0 && this.txSinceLastProbeSwitch >= 5) {
      this.advanceTransportCandidate('no reply after 5 polls');
      await this.sendCSAFEFrame(buildVersionQueryFrame(), 'version', 'Probe Version Query');
      return;
    }

    this.pollInFlight = true;
    this.pollCount++;

    // Before first RX, only send minimal standard CSAFE queries (cleanest handshake)
    if (this.rxPacketCount === 0) {
      await this.sendCSAFEFrame(buildStandardTelemetryPollFrame(), 'standard');
      return;
    }

    const isActivelyRowing =
      this.telemetry.strokeState === 'driving' ||
      this.telemetry.strokeState === 'dwelling' ||
      this.telemetry.speedMps > 0.4;

    if (this.forcePlotEnabled && isActivelyRowing && this.pollCount % 3 === 0) {
      await this.sendCSAFEFrame(buildForcePlotPollFrame(16), 'forceplot');
      return;
    }

    if (this.pm3ExtEnabled && this.pollCount % 2 === 0) {
      await this.sendCSAFEFrame(buildPM3ExtensionsPollFrame(), 'pm3ext');
      return;
    }

    await this.sendCSAFEFrame(buildStandardTelemetryPollFrame(), 'standard');
  }

  private handleHIDInputReport = (ev: HIDInputReportEventLike): void => {
    try {
      this.pollInFlight = false;
      const now = performance.now();
      this.lastRxTime = now;
      this.rxPacketCount++;

      // Lock onto the working HID Report ID the instant the PM3 responds!
      if (!this.transportLocked) {
        this.transportLocked = true;
        const active = this.transportCandidates[this.activeTransportIdx];
        this.logDiag(
          'INFO',
          `PM3 replied! Locked USB transport to ${active?.label ?? `Report #${ev.reportId}`}.`
        );
      }

      // Update live poll rate Hz
      this.rxCountWindow++;
      if (now - this.rxWindowStart >= 1000) {
        this.currentPollHz = Math.round((this.rxCountWindow * 1000) / (now - this.rxWindowStart));
        this.rxCountWindow = 0;
        this.rxWindowStart = now;
      }

      const rawBytes = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength);
      if (this.rxPacketCount <= 3) {
        this.logDiag(
          'RX',
          `Raw HID IN #${this.rxPacketCount} (Report #${ev.reportId}, ${rawBytes.length}B)`,
          bytesToHex(rawBytes, 32)
        );
      }

      const contents = extractCSAFEFrameFromHID(rawBytes);
      if (!contents) {
        this.badPacketCount++;
        if (this.badPacketCount <= 5 || this.badPacketCount % 30 === 0) {
          this.logDiag(
            'ERR',
            `HID Report #${ev.reportId} (${rawBytes.length}B) had no valid CSAFE frame`,
            bytesToHex(rawBytes, 32)
          );
        }
        return;
      }

      const parsed = parseCSAFEResponse(contents);
      if (!parsed) return;

      // Track & report rejected frames immediately so capability fallback kicks in automatically
      if (parsed.prevFrameStatus !== CSAFE_PREV_OK) {
        const reason = describePrevFrameStatus(parsed.prevFrameStatus);
        const stateLabel = CSAFE_SLAVE_STATES[parsed.slaveState] ?? `0x${parsed.slaveState.toString(16)}`;
        this.logDiag(
          'ERR',
          `PM3 returned ${reason} (state=${stateLabel}) to [${this.lastPollKind}]`,
          `RX: ${bytesToHex(contents, 24)} | TX: ${this.lastSentFrameHex}`
        );

        if (this.lastPollKind === 'pm3ext') {
          this.pm3ExtRejectStreak++;
          if (this.pm3ExtRejectStreak >= 4) {
            this.pm3ExtEnabled = false;
            this.logDiag(
              'INFO',
              'Disabled optional PM3 0x1A extensions after repeated rejects; using universal Standard CSAFE polling.'
            );
          }
        } else if (this.lastPollKind === 'forceplot') {
          this.forcePlotRejectStreak++;
          if (this.forcePlotRejectStreak >= 4) {
            this.forcePlotEnabled = false;
            this.logDiag(
              'INFO',
              'ForcePlot (0x6B) not supported on this monitor firmware; using live power-derived Force Curve.'
            );
          }
        }
      } else {
        if (this.lastPollKind === 'pm3ext') this.pm3ExtRejectStreak = 0;
        if (this.lastPollKind === 'forceplot') this.forcePlotRejectStreak = 0;
      }

      const next: PM3Telemetry = {
        ...this.telemetry,
        timestamp: now,
        connected: true,
        rawStatusByte: parsed.statusByte,
      };

      if (parsed.version) {
        next.firmwareVersion = `HW ${parsed.version.hwVersion} / FW ${parsed.version.swVersion}`;
        this.logDiag('INFO', `PM3 Version detected: ${next.firmwareVersion}`);
      }
      if (parsed.serialNumber) {
        next.serialNumber = parsed.serialNumber;
      }
      if (parsed.workTimeSec !== undefined) {
        // Prefer high-res 0.01s workTime from pm3ext, don't let 1s standard clock step backward
        if (this.lastPollKind === 'pm3ext' || now - this.lastHighResDistTime > 1500) {
          next.workTimeSec = parsed.workTimeSec;
        }
      }

      if (parsed.workDistanceM !== undefined) {
        if (parsed.workDistanceHighRes) {
          this.lastHighResDistTime = now;
          next.workDistanceM = parsed.workDistanceM;
        } else if (
          now - this.lastHighResDistTime > 1500 ||
          parsed.workDistanceM > this.telemetry.workDistanceM + 1.2 ||
          parsed.workDistanceM < this.telemetry.workDistanceM - 2.0
        ) {
          // Use integer CSAFE_GETHORIZONTAL_CMD when high-res 0x1A isn't active or on workout reset
          next.workDistanceM = parsed.workDistanceM;
        }
      }

      // Compute distance-delta velocity so the boat responds on the VERY FIRST stroke before pace/watts latch
      if (next.workDistanceM !== this.lastDistSampleM) {
        if (this.lastDistSampleM !== null && this.lastDistSampleTime > 0) {
          const dDist = next.workDistanceM - this.lastDistSampleM;
          const dSec = (now - this.lastDistSampleTime) / 1000;
          if (dDist > 0.05 && dDist < 25 && dSec >= 0.05 && dSec <= 3.0) {
            const instSpeed = Math.min(7.5, dDist / dSec);
            this.derivedSpeedMps =
              this.derivedSpeedMps > 0.2
                ? this.derivedSpeedMps * 0.65 + instSpeed * 0.35
                : instSpeed;
            this.lastMovementTime = now;
          } else if (dDist < -1.0) {
            // Workout reset on PM3
            this.derivedSpeedMps = 0;
          }
        }
        this.lastDistSampleM = next.workDistanceM;
        this.lastDistSampleTime = now;
      } else if (now - this.lastMovementTime > 3800) {
        this.derivedSpeedMps *= 0.82;
        if (this.derivedSpeedMps < 0.15) this.derivedSpeedMps = 0;
      }

      if (parsed.watts !== undefined) next.watts = parsed.watts;
      if (parsed.pace500mSec !== undefined) next.pace500mSec = parsed.pace500mSec;
      if (parsed.strokeRate !== undefined) next.strokeRate = parsed.strokeRate;
      if (parsed.dragFactor !== undefined && parsed.dragFactor > 0) {
        next.dragFactor = parsed.dragFactor;
      }
      if (parsed.calories !== undefined) next.calories = parsed.calories;
      if (parsed.heartRate !== undefined) next.heartRate = parsed.heartRate;
      if (parsed.heartRateState !== undefined) next.heartRateState = parsed.heartRateState;
      if (parsed.avgHeartRate !== undefined && parsed.avgHeartRate > 0) {
        next.pm3AvgHeartRate = parsed.avgHeartRate;
      }

      // Derive crisp m/s speed from pace, watts, or distance-delta fallback
      if (next.pace500mSec > 10 && next.pace500mSec < 900) {
        next.speedMps = pace500mToSpeedMps(next.pace500mSec);
        if (next.watts <= 0) {
          next.watts = Math.round(speedMpsToWatts(next.speedMps));
        }
        this.lastMovementTime = now;
      } else if (next.watts > 0) {
        next.speedMps = wattsToSpeedMps(next.watts);
        next.pace500mSec = speedMpsToPace500m(next.speedMps);
        this.lastMovementTime = now;
      } else if (this.derivedSpeedMps > 0.25 && now - this.lastMovementTime < 3200) {
        next.speedMps = this.derivedSpeedMps;
        next.watts = Math.round(speedMpsToWatts(next.speedMps));
        next.pace500mSec = speedMpsToPace500m(next.speedMps);
      } else {
        next.speedMps = 0;
      }

      // If actively moving before PM3 reports first SPM, supply a sensible initial rate so animation runs smoothly
      if (next.speedMps > 0.45 && next.strokeRate === 0) {
        next.strokeRate = 20;
      }

      // Track stroke transitions for stroke counter & force curve reset
      if (parsed.strokeState !== undefined) {
        this.lastRealStrokeStateTime = now;
        if (parsed.strokeState === 'driving' && this.lastStrokeState !== 'driving') {
          next.strokeCount = this.telemetry.strokeCount + 1;
          this.forcePlotAccumulator = [];
          this.syntheticDriveForce = [];
        }
        this.lastStrokeState = parsed.strokeState;
        next.strokeState = parsed.strokeState;
      }

      if (parsed.forcePlotRaw && parsed.forcePlotRaw.length > 0) {
        this.lastRealForcePlotTime = now;
        for (const s of parsed.forcePlotRaw) {
          this.forcePlotAccumulator.push(Math.min(1, s / 450));
        }
        if (this.forcePlotAccumulator.length > 44) {
          this.forcePlotAccumulator = this.forcePlotAccumulator.slice(-44);
        }
        next.forceCurve = [...this.forcePlotAccumulator];
      }

      if (this.rxPacketCount <= 5 || this.rxPacketCount % 25 === 0 || parsed.version) {
        const stName = CSAFE_SLAVE_STATES[parsed.slaveState] ?? `0x${parsed.slaveState.toString(16)}`;
        this.logDiag(
          'RX',
          `#${this.rxPacketCount} [${this.lastPollKind}] State=${stName} Dist=${next.workDistanceM.toFixed(1)}m W=${Math.round(next.watts)} SPM=${next.strokeRate} HR=${next.heartRate} Stroke=${next.strokeState}`,
          bytesToHex(contents, 36)
        );
      }

      this.emitTelemetry(next);
    } catch (err) {
      this.logDiag(
        'ERR',
        `Safely ignored malformed USB HID packet: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  /**
   * Connect to the optional local Python USB HID WebSocket bridge (bridge/pm3_bridge.py)
   */
  public connectWebSocketBridge(url = 'ws://localhost:8765'): Promise<boolean> {
    return new Promise((resolve) => {
      this.disconnectHardware();
      this.logDiag('INFO', `Connecting to local PM3 WebSocket bridge at ${url}...`);

      try {
        const ws = new WebSocket(url);
        let settled = false;
        const timeout = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            ws.close();
            this.logDiag('ERR', `WebSocket bridge timed out (${url}).`);
            resolve(false);
          }
        }, 3500);

        ws.onopen = () => {
          window.clearTimeout(timeout);
          settled = true;
          this.ws = ws;
          this.mode = 'websocket';
          this.telemetry = createEmptyTelemetry('websocket', 'Concept2 PM3 (USB Bridge)');
          this.telemetry.connected = true;
          this.lastRealStrokeStateTime = 0;
          this.lastRealForcePlotTime = 0;
          this.logDiag('INFO', `Connected to PM3 USB Bridge at ${url}`);
          this.emitTelemetry(this.telemetry);
          resolve(true);
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as Partial<PM3Telemetry>;
            const now = performance.now();
            this.rxCountWindow++;
            if (now - this.rxWindowStart >= 1000) {
              this.currentPollHz = Math.round(
                (this.rxCountWindow * 1000) / (now - this.rxWindowStart)
              );
              this.rxCountWindow = 0;
              this.rxWindowStart = now;
            }
            if (msg.strokeState) this.lastRealStrokeStateTime = now;
            if (msg.forceCurve && msg.forceCurve.length > 0) this.lastRealForcePlotTime = now;
            const next: PM3Telemetry = {
              ...this.telemetry,
              ...msg,
              timestamp: now,
              connected: true,
              source: 'websocket',
            };
            if (next.speedMps <= 0 && next.pace500mSec > 10 && next.pace500mSec < 900) {
              next.speedMps = pace500mToSpeedMps(next.pace500mSec);
            } else if (next.speedMps <= 0 && next.watts > 0) {
              next.speedMps = wattsToSpeedMps(next.watts);
            }
            this.emitTelemetry(next);
          } catch {
            // Ignore malformed JSON frames
          }
        };

        ws.onerror = () => {
          window.clearTimeout(timeout);
          if (!settled) {
            settled = true;
            this.logDiag('ERR', `Could not reach PM3 USB bridge at ${url}.`);
            resolve(false);
          }
        };

        ws.onclose = () => {
          if (this.mode === 'websocket') {
            this.logDiag('INFO', 'PM3 WebSocket bridge closed; returning to Simulator.');
            this.useSimulator();
          }
        };
      } catch (err) {
        this.logDiag('ERR', `WebSocket error: ${String(err)}`);
        resolve(false);
      }
    });
  }

  public async resetPM3Workout(): Promise<void> {
    if (this.mode === 'webhid' && this.hidDevice?.opened) {
      await this.sendCSAFEFrame(buildResetWorkoutFrame(), 'reset', 'Reset PM3 Workout');
    } else if (this.mode === 'websocket' && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ cmd: 'reset' }));
    } else {
      this.simulator.reset();
    }
  }

  public useSimulator(): void {
    this.disconnectHardware();
    this.mode = 'simulator';
    this.currentPollHz = 0;
    this.telemetry = createEmptyTelemetry('simulator', 'PM3 Disconnected');
    this.emitTelemetry(this.telemetry);
  }

  public disconnectHardware(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.hidDevice) {
      this.hidDevice.removeEventListener('inputreport', this.handleHIDInputReport);
      void this.hidDevice.close().catch(() => {});
      this.hidDevice = null;
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onclose = null;
      old.close();
    }
    this.pollInFlight = false;
    this.mode = 'simulator';
    this.currentPollHz = 0;
    this.telemetry = createEmptyTelemetry('simulator', 'PM3 Disconnected');
  }

  /**
   * Called each render frame by the game engine.
   * Returns clean idle telemetry when no hardware PM3 is connected,
   * OR provides smooth synthetic stroke-phase & force-curve fallbacks when a real PM3
   * is sending speed/watts/distance without live 0xBF stroke-state or 0x6B force-plot data.
   */
  public tick(dt: number, activeWorkout: boolean): PM3Telemetry {
    if (this.mode === 'simulator') {
      if (this.simulator.autoRow) {
        const t = this.simulator.step(dt, activeWorkout);
        this.emitTelemetry(t);
        return t;
      }
      this.telemetry.timestamp = performance.now();
      return this.telemetry;
    }

    const now = performance.now();
    const clampedDt = Math.min(dt, 0.08);
    const hasRecentRealStroke = now - this.lastRealStrokeStateTime < 1800;
    const hasRecentRealForce = now - this.lastRealForcePlotTime < 2200;

    // If hardware is actively rowing (speed > 0.35 m/s) but firmware didn't send 0xBF stroke state,
    // synthesize a smooth biomechanically accurate stroke phase synchronized to live SPM!
    if (!hasRecentRealStroke) {
      if (this.telemetry.speedMps > 0.35) {
        const spm = Math.max(16, Math.min(44, this.telemetry.strokeRate || 22));
        const cycleSec = 60 / spm;
        const prevPhase = this.syntheticCyclePhase;
        this.syntheticCyclePhase = (this.syntheticCyclePhase + clampedDt / cycleSec) % 1;
        const nextState: StrokeState =
          this.syntheticCyclePhase < 0.35
            ? 'driving'
            : this.syntheticCyclePhase < 0.42
              ? 'dwelling'
              : 'recovery';

        if (this.syntheticCyclePhase < prevPhase) {
          this.telemetry.strokeCount++;
          this.syntheticDriveForce = [];
        }
        this.telemetry.strokeState = nextState;
      } else {
        this.telemetry.strokeState = 'waiting_min_speed';
      }
    }

    // If ForcePlot (0x6B) hasn't sent samples during the current drive, draw a power-scaled bell curve
    if (!hasRecentRealForce && this.telemetry.strokeState === 'driving' && this.telemetry.speedMps > 0.35) {
      const powerScale = Math.min(1.0, Math.max(0.25, (this.telemetry.watts || 120) / 320));
      const idx = this.syntheticDriveForce.length;
      if (idx < 28) {
        const u = idx / 27;
        const bell = Math.sin(u * Math.PI) * powerScale;
        this.syntheticDriveForce.push(Math.max(0.05, bell));
        this.telemetry.forceCurve = [...this.syntheticDriveForce];
      }
    }

    return this.telemetry;
  }
}
