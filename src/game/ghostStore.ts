/**
 * Scull3D Binary Ghost Recording & Replay Engine (.s3dg format)
 *
 * Records player rowing telemetry at 2 Hz into an ultra-compact binary format:
 *
 * Binary Archive Layout (Little-Endian):
 *   [0..3]   Magic bytes: "S3DG" (0x53 0x33 0x44 0x47)
 *   [4..5]   uint16 version = 1
 *   [6..7]   uint16 flags = 0
 *   [8..11]  uint32 recordCount
 *   Repeated recordCount times:
 *     uint32 metaByteLen
 *     uint8[metaByteLen] UTF-8 JSON metadata
 *     uint32 sampleCount
 *     Repeated sampleCount times (8 bytes per sample):
 *       float32 distanceM        (exact meters rowed)
 *       uint16  speedMms         (speed in mm/s, 0..65.535 m/s)
 *       uint8   spm              (strokes per minute, 0..255)
 *       uint8   strokeStateCode  (0=wait_min, 1=wait_accel, 2=driving, 3=dwelling, 4=recovery)
 *
 * Size efficiency: a 2,000m race (~7.5 min at 2 Hz = 900 samples) takes ~7.3 KB total!
 * Stored locally (Electron %APPDATA%\Scull3D\backups\scull3d-ghosts.s3dg or IndexedDB)
 * and backed up automatically to Google Drive (Drive Desktop folder + Drive API v3).
 */

import type { GameMode, StrokeState } from './types';

export const GHOST_MAGIC = [0x53, 0x33, 0x44, 0x47] as const; // "S3DG"
export const GHOST_FORMAT_VERSION = 1;
export const GHOST_SAMPLE_HZ = 2;
export const GHOST_BYTES_PER_SAMPLE = 8;

const IDB_NAME = 'scull3d_ghosts_db_v1';
const IDB_STORE = 'archives';
const IDB_KEY = 'primary_s3dg';
const MAX_STORED_GHOSTS = 120;

export interface GhostRecordingMeta {
  id: string;
  userId: string;
  mode: GameMode;
  title: string;
  timestamp: string;
  targetDistanceM: number;
  totalDistanceM: number;
  totalTimeSec: number;
  avgPace500mSec: number;
  avgWatts: number;
  avgSpm: number;
  sampleHz: number;
}

export interface GhostRecording {
  meta: GhostRecordingMeta;
  /** Packed sample arrays (same length = sampleCount) */
  distanceM: Float32Array;
  speedMms: Uint16Array;
  spm: Uint8Array;
  strokeStateCode: Uint8Array;
}

export interface GhostPlaybackSample {
  distanceM: number;
  speedMps: number;
  spm: number;
  strokeState: StrokeState;
  finished: boolean;
}

export function strokeStateToCode(state: StrokeState): number {
  switch (state) {
    case 'waiting_min_speed':
      return 0;
    case 'waiting_accelerate':
      return 1;
    case 'driving':
      return 2;
    case 'dwelling':
      return 3;
    case 'recovery':
      return 4;
    default:
      return 0;
  }
}

export function codeToStrokeState(code: number): StrokeState {
  switch (code) {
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

/**
 * Encode an array of GhostRecordings into a single compact S3DG binary buffer.
 */
export function encodeGhostArchive(recordings: GhostRecording[]): Uint8Array {
  const encoder = new TextEncoder();
  const encodedMetas = recordings.map((r) => encoder.encode(JSON.stringify(r.meta)));

  let totalBytes = 12; // Header: 4 magic + 2 ver + 2 flags + 4 count
  for (let i = 0; i < recordings.length; i++) {
    const sampleCount = recordings[i].distanceM.length;
    totalBytes += 4 + encodedMetas[i].byteLength + 4 + sampleCount * GHOST_BYTES_PER_SAMPLE;
  }

  const buffer = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Header
  bytes[0] = GHOST_MAGIC[0];
  bytes[1] = GHOST_MAGIC[1];
  bytes[2] = GHOST_MAGIC[2];
  bytes[3] = GHOST_MAGIC[3];
  view.setUint16(4, GHOST_FORMAT_VERSION, true);
  view.setUint16(6, 0, true);
  view.setUint32(8, recordings.length, true);

  let offset = 12;
  for (let i = 0; i < recordings.length; i++) {
    const rec = recordings[i];
    const metaBytes = encodedMetas[i];
    view.setUint32(offset, metaBytes.byteLength, true);
    offset += 4;
    bytes.set(metaBytes, offset);
    offset += metaBytes.byteLength;

    const n = rec.distanceM.length;
    view.setUint32(offset, n, true);
    offset += 4;

    for (let s = 0; s < n; s++) {
      view.setFloat32(offset, rec.distanceM[s], true);
      view.setUint16(offset + 4, rec.speedMms[s], true);
      bytes[offset + 6] = rec.spm[s];
      bytes[offset + 7] = rec.strokeStateCode[s];
      offset += GHOST_BYTES_PER_SAMPLE;
    }
  }

  return bytes;
}

/**
 * Decode an S3DG binary buffer back into GhostRecordings.
 * Safely returns [] if corrupted or invalid magic header.
 */
export function decodeGhostArchive(binary: Uint8Array): GhostRecording[] {
  if (!binary || binary.byteLength < 12) return [];
  if (
    binary[0] !== GHOST_MAGIC[0] ||
    binary[1] !== GHOST_MAGIC[1] ||
    binary[2] !== GHOST_MAGIC[2] ||
    binary[3] !== GHOST_MAGIC[3]
  ) {
    return [];
  }

  const view = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  const version = view.getUint16(4, true);
  if (version !== GHOST_FORMAT_VERSION) return [];

  const count = view.getUint32(8, true);
  const decoder = new TextDecoder();
  const out: GhostRecording[] = [];
  let offset = 12;

  for (let i = 0; i < count; i++) {
    if (offset + 4 > binary.byteLength) break;
    const metaLen = view.getUint32(offset, true);
    offset += 4;
    if (offset + metaLen + 4 > binary.byteLength) break;

    let meta: GhostRecordingMeta;
    try {
      meta = JSON.parse(
        decoder.decode(binary.subarray(offset, offset + metaLen))
      ) as GhostRecordingMeta;
    } catch {
      break;
    }
    offset += metaLen;

    const sampleCount = view.getUint32(offset, true);
    offset += 4;
    const sampleBytes = sampleCount * GHOST_BYTES_PER_SAMPLE;
    if (offset + sampleBytes > binary.byteLength) break;

    const distanceM = new Float32Array(sampleCount);
    const speedMms = new Uint16Array(sampleCount);
    const spm = new Uint8Array(sampleCount);
    const strokeStateCode = new Uint8Array(sampleCount);

    for (let s = 0; s < sampleCount; s++) {
      distanceM[s] = view.getFloat32(offset, true);
      speedMms[s] = view.getUint16(offset + 4, true);
      spm[s] = binary[offset + 6];
      strokeStateCode[s] = binary[offset + 7];
      offset += GHOST_BYTES_PER_SAMPLE;
    }

    out.push({ meta, distanceM, speedMms, spm, strokeStateCode });
  }

  return out;
}

/**
 * Sample a recorded Ghost at any elapsed race time `tSec` with smooth linear interpolation.
 */
export function sampleGhostAtTime(rec: GhostRecording, tSec: number): GhostPlaybackSample {
  const n = rec.distanceM.length;
  if (n === 0) {
    return {
      distanceM: 0,
      speedMps: 0,
      spm: 0,
      strokeState: 'waiting_min_speed',
      finished: true,
    };
  }

  const hz = rec.meta.sampleHz > 0 ? rec.meta.sampleHz : GHOST_SAMPLE_HZ;
  if (tSec <= 0) {
    return {
      distanceM: rec.distanceM[0],
      speedMps: rec.speedMms[0] / 1000,
      spm: rec.spm[0],
      strokeState: codeToStrokeState(rec.strokeStateCode[0]),
      finished: false,
    };
  }

  const fIdx = tSec * hz;
  const maxIdx = n - 1;
  if (fIdx >= maxIdx) {
    return {
      distanceM: rec.distanceM[maxIdx],
      speedMps: rec.speedMms[maxIdx] / 1000,
      spm: rec.spm[maxIdx],
      strokeState: codeToStrokeState(rec.strokeStateCode[maxIdx]),
      finished: tSec >= rec.meta.totalTimeSec,
    };
  }

  const i0 = Math.floor(fIdx);
  const i1 = Math.min(maxIdx, i0 + 1);
  const alpha = fIdx - i0;

  const dist = rec.distanceM[i0] + (rec.distanceM[i1] - rec.distanceM[i0]) * alpha;
  const speed = (rec.speedMms[i0] + (rec.speedMms[i1] - rec.speedMms[i0]) * alpha) / 1000;
  const spm = Math.round(rec.spm[i0] + (rec.spm[i1] - rec.spm[i0]) * alpha);
  const strokeState = codeToStrokeState(rec.strokeStateCode[i0]);

  return {
    distanceM: dist,
    speedMps: speed,
    spm,
    strokeState,
    finished: false,
  };
}

/**
 * Live 2 Hz Ghost Recorder attached to an active rowing session.
 */
export class LiveGhostRecorder {
  private distances: number[] = [];
  private speedsMms: number[] = [];
  private spms: number[] = [];
  private states: number[] = [];
  private sampleAccum = 0;
  private readonly periodSec = 1 / GHOST_SAMPLE_HZ;

  public reset(): void {
    this.distances = [];
    this.speedsMms = [];
    this.spms = [];
    this.states = [];
    this.sampleAccum = this.periodSec; // capture t=0 sample immediately
  }

  public pushFrame(
    dt: number,
    distanceM: number,
    speedMps: number,
    spm: number,
    strokeState: StrokeState
  ): void {
    this.sampleAccum += dt;
    while (this.sampleAccum >= this.periodSec) {
      this.sampleAccum -= this.periodSec;
      this.recordPoint(distanceM, speedMps, spm, strokeState);
    }
  }

  private recordPoint(
    distanceM: number,
    speedMps: number,
    spm: number,
    strokeState: StrokeState
  ): void {
    this.distances.push(Math.max(0, distanceM));
    this.speedsMms.push(Math.max(0, Math.min(65535, Math.round(speedMps * 1000))));
    this.spms.push(Math.max(0, Math.min(255, Math.round(spm))));
    this.states.push(strokeStateToCode(strokeState));
  }

  public finalize(meta: Omit<GhostRecordingMeta, 'id' | 'timestamp' | 'sampleHz'>): GhostRecording | null {
    // Require at least 40m or 10 seconds of data so accidental aborted clicks aren't saved as ghosts
    if (this.distances.length < 4 || (meta.totalDistanceM < 40 && meta.totalTimeSec < 10)) {
      return null;
    }
    // Ensure final endpoint matches exact finish distance
    if (
      this.distances.length === 0 ||
      Math.abs(this.distances[this.distances.length - 1] - meta.totalDistanceM) > 0.2
    ) {
      this.recordPoint(meta.totalDistanceM, 0, meta.avgSpm, 'recovery');
    }

    return {
      meta: {
        ...meta,
        id: `ghost_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        sampleHz: GHOST_SAMPLE_HZ,
      },
      distanceM: Float32Array.from(this.distances),
      speedMms: Uint16Array.from(this.speedsMms),
      spm: Uint8Array.from(this.spms),
      strokeStateCode: Uint8Array.from(this.states),
    };
  }
}

// IndexedDB binary fallback for web browsers (stores raw Uint8Array cleanly without base64 bloat)
function openGhostIDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSaveBinary(data: Uint8Array): Promise<void> {
  const db = await openGhostIDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(data, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbLoadBinary(): Promise<Uint8Array | null> {
  const db = await openGhostIDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export type GhostDriveUploader = (binary: Uint8Array) => Promise<boolean>;
export type GhostDriveDownloader = () => Promise<Uint8Array | null>;

/**
 * Manages persisted binary Ghost recordings locally (Electron AppData / IndexedDB)
 * and mirrored to Google Drive (Drive Desktop folder + Google Drive Cloud API).
 */
export class GhostStore {
  private recordings: GhostRecording[] = [];
  private listeners = new Set<() => void>();
  private driveUploader: GhostDriveUploader | null = null;
  private driveDownloader: GhostDriveDownloader | null = null;

  public setCloudSync(uploader: GhostDriveUploader, downloader: GhostDriveDownloader): void {
    this.driveUploader = uploader;
    this.driveDownloader = downloader;
  }

  public onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // Isolate UI listeners
      }
    }
  }

  public async load(): Promise<void> {
    // 1. Electron Desktop: load binary .s3dg from Google Drive folder or local AppData
    if (typeof window !== 'undefined' && window.scull3dDesktop?.loadGhostArchive) {
      try {
        const res = await window.scull3dDesktop.loadGhostArchive();
        if (res.data && res.data.byteLength >= 12) {
          this.recordings = decodeGhostArchive(new Uint8Array(res.data));
          this.notify();
          return;
        }
      } catch {
        // Fall through to IndexedDB
      }
    }

    // 2. Web Browser IndexedDB fallback
    const localBin = await idbLoadBinary();
    if (localBin && localBin.byteLength >= 12) {
      this.recordings = decodeGhostArchive(localBin);
      this.notify();
    }
  }

  public async syncFromCloud(): Promise<boolean> {
    if (!this.driveDownloader) return false;
    try {
      const bin = await this.driveDownloader();
      if (!bin || bin.byteLength < 12) return false;
      const decoded = decodeGhostArchive(bin);
      if (decoded.length === 0) return false;
      this.mergeRecordings(decoded);
      await this.persistLocalOnly();
      this.notify();
      return true;
    } catch {
      return false;
    }
  }

  private mergeRecordings(incoming: GhostRecording[]): void {
    const byId = new Map<string, GhostRecording>();
    for (const r of this.recordings) byId.set(r.meta.id, r);
    for (const r of incoming) byId.set(r.meta.id, r);
    this.recordings = Array.from(byId.values())
      .sort((a, b) => Date.parse(b.meta.timestamp) - Date.parse(a.meta.timestamp))
      .slice(0, MAX_STORED_GHOSTS);
  }

  public async saveRecording(rec: GhostRecording): Promise<{
    bytes: number;
    savedLocally: boolean;
    savedToDrive: boolean;
  }> {
    this.recordings.unshift(rec);
    if (this.recordings.length > MAX_STORED_GHOSTS) {
      this.recordings = this.recordings.slice(0, MAX_STORED_GHOSTS);
    }
    this.notify();
    return this.persistAll();
  }

  private async persistLocalOnly(): Promise<boolean> {
    const binary = encodeGhostArchive(this.recordings);
    let ok = true;
    if (typeof window !== 'undefined' && window.scull3dDesktop?.saveGhostArchive) {
      try {
        const res = await window.scull3dDesktop.saveGhostArchive(binary);
        if (res.error) ok = false;
      } catch {
        ok = false;
      }
    }
    await idbSaveBinary(binary);
    return ok;
  }

  public async persistAll(): Promise<{
    bytes: number;
    savedLocally: boolean;
    savedToDrive: boolean;
  }> {
    const binary = encodeGhostArchive(this.recordings);
    let savedLocally = true;
    let savedToDrive = false;

    if (typeof window !== 'undefined' && window.scull3dDesktop?.saveGhostArchive) {
      try {
        const res = await window.scull3dDesktop.saveGhostArchive(binary);
        if (res.error) savedLocally = false;
        if (res.drivePath) savedToDrive = true;
      } catch {
        savedLocally = false;
      }
    }

    await idbSaveBinary(binary);

    if (this.driveUploader) {
      try {
        const cloudOk = await this.driveUploader(binary);
        if (cloudOk) savedToDrive = true;
      } catch {
        // Non-fatal
      }
    }

    return { bytes: binary.byteLength, savedLocally, savedToDrive };
  }

  public exportBinary(): Uint8Array {
    return encodeGhostArchive(this.recordings);
  }

  public getAllRecordings(): GhostRecording[] {
    return this.recordings;
  }

  public getRecordingsForUser(userId: string): GhostRecording[] {
    return this.recordings.filter((r) => r.meta.userId === userId);
  }

  public getRecordingById(id: string): GhostRecording | null {
    return this.recordings.find((r) => r.meta.id === id) ?? null;
  }

  /**
   * Resolve the active Ghost selection:
   *  - 'none': no ghost
   *  - 'personal_best': fastest completed row for the user matching current mode/distance (or best split overall)
   *  - '<recordingId>': specific recorded row
   */
  public resolveGhost(
    selection: string,
    userId: string,
    mode: GameMode,
    targetDistanceM: number | null
  ): GhostRecording | null {
    if (!selection || selection === 'none') return null;
    if (selection === 'personal_best') {
      const userRecs = this.getRecordingsForUser(userId);
      if (userRecs.length === 0) return null;
      const sameTarget =
        targetDistanceM !== null
          ? userRecs.filter(
              (r) =>
                r.meta.mode === mode &&
                r.meta.totalDistanceM >= targetDistanceM * 0.98 &&
                r.meta.totalTimeSec > 0
            )
          : userRecs.filter((r) => r.meta.mode === mode && r.meta.avgPace500mSec > 0);
      const pool = sameTarget.length > 0 ? sameTarget : userRecs;
      return [...pool].sort((a, b) => {
        if (targetDistanceM !== null && sameTarget.length > 0) {
          return a.meta.totalTimeSec - b.meta.totalTimeSec;
        }
        return (a.meta.avgPace500mSec || 999) - (b.meta.avgPace500mSec || 999);
      })[0];
    }
    return this.getRecordingById(selection);
  }
}
