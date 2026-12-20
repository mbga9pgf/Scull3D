/**
 * Scull3D Crash Logger & Sympathetic Failure Recovery System
 *
 * Captures handled and unhandled runtime exceptions, WebGL context losses,
 * Concept2 PM3 USB interruptions, and storage/network errors.
 * Every crash is persisted:
 *   1. Locally (localStorage ring buffer + real %APPDATA%\Scull3D\crash-logs\ file on Windows Desktop)
 *   2. To Google Drive (Google Drive for Desktop sync folder AND/OR Google Drive API v3 upload)
 */

export type CrashSubsystem =
  | 'webgl'
  | 'pm3_usb'
  | 'audio'
  | 'storage'
  | 'cloud_backup'
  | 'runtime';

export type CrashSeverity = 'warning' | 'error' | 'fatal';

export interface CrashLogEntry {
  id: string;
  timestamp: string;
  severity: CrashSeverity;
  subsystem: CrashSubsystem;
  message: string;
  friendlyMessage: string;
  stack?: string;
  appVersion: string;
  context: Record<string, string | number | boolean | undefined>;
  breadcrumbs: string[];
  savedLocally: boolean;
  savedToGoogleDrive: boolean;
  localFilePath?: string;
  driveFilePath?: string;
}

export interface DesktopBridgeAPI {
  isElectron: boolean;
  platform: string;
  getPaths: () => Promise<{
    appDataDir: string;
    backupDir: string;
    crashLogDir: string;
    googleDriveDir: string | null;
  }>;
  chooseGoogleDriveFolder: () => Promise<string | null>;
  saveBackupFile: (jsonContent: string) => Promise<{
    localPath: string;
    drivePath: string | null;
    error?: string;
  }>;
  loadLatestBackupFile: () => Promise<{
    content: string | null;
    source: 'google_drive' | 'local' | 'none';
    path?: string;
  }>;
  saveCrashLogFile: (
    filename: string,
    textContent: string
  ) => Promise<{
    localPath: string;
    drivePath: string | null;
    error?: string;
  }>;
  openCrashLogsFolder: () => Promise<void>;
  saveGhostArchive?: (binaryData: Uint8Array) => Promise<{
    localPath: string;
    drivePath: string | null;
    bytes: number;
    error?: string;
  }>;
  loadGhostArchive?: () => Promise<{
    data: Uint8Array | null;
    source: 'google_drive' | 'local' | 'none';
    path?: string;
  }>;
}

declare global {
  interface Window {
    scull3dDesktop?: DesktopBridgeAPI;
  }
}

export type CrashNoticeListener = (entry: CrashLogEntry) => void;
export type DriveCrashUploader = (filename: string, textContent: string) => Promise<string | null>;

const CRASH_STORAGE_KEY = 'scull3d_crash_logs_v1';
const APP_VERSION = '1.2.0';

function safeGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(key: string, val: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
  } catch {
    // Storage unavailable or full — fail silently
  }
}

export function formatCrashLogText(entry: CrashLogEntry): string {
  const lines = [
    `================ SCULL3D CRASH REPORT ================`,
    `ID:          ${entry.id}`,
    `Timestamp:   ${entry.timestamp}`,
    `App Version: ${entry.appVersion}`,
    `Severity:    ${entry.severity.toUpperCase()}`,
    `Subsystem:   ${entry.subsystem}`,
    `User Note:   ${entry.friendlyMessage}`,
    `Error:       ${entry.message}`,
    ``,
    `--- Runtime Context ---`,
    ...Object.entries(entry.context).map(([k, v]) => `  ${k}: ${String(v ?? '')}`),
    ``,
    `--- Recent Breadcrumbs ---`,
    ...entry.breadcrumbs.map((b) => `  • ${b}`),
    ``,
    `--- Stack Trace ---`,
    entry.stack || '(no stack trace available)',
    `======================================================`,
  ];
  return lines.join('\n');
}

export class CrashLogger {
  private logs: CrashLogEntry[] = [];
  private breadcrumbs: string[] = [];
  private listeners = new Set<CrashNoticeListener>();
  private driveUploader: DriveCrashUploader | null = null;
  private contextProvider: () => Record<string, string | number | boolean | undefined> = () => ({});
  private installedGlobalHandlers = false;

  constructor() {
    this.loadLogs();
  }

  private loadLogs(): void {
    const raw = safeGet(CRASH_STORAGE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.logs = parsed.slice(0, 50);
      }
    } catch {
      this.logs = [];
    }
  }

  private persistLogs(): void {
    safeSet(CRASH_STORAGE_KEY, JSON.stringify(this.logs.slice(0, 50)));
  }

  public setContextProvider(
    fn: () => Record<string, string | number | boolean | undefined>
  ): void {
    this.contextProvider = fn;
  }

  public setDriveUploader(uploader: DriveCrashUploader): void {
    this.driveUploader = uploader;
  }

  public onCrash(listener: CrashNoticeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public addBreadcrumb(action: string): void {
    const stamp = new Date().toISOString().slice(11, 19);
    this.breadcrumbs.push(`[${stamp}] ${action}`);
    if (this.breadcrumbs.length > 25) {
      this.breadcrumbs.shift();
    }
  }

  public getLogs(): CrashLogEntry[] {
    return this.logs.map((l) => ({ ...l }));
  }

  public clearLogs(): void {
    this.logs = [];
    this.persistLogs();
  }

  public installGlobalHandlers(): void {
    if (this.installedGlobalHandlers || typeof window === 'undefined') return;
    this.installedGlobalHandlers = true;

    window.addEventListener('error', (ev) => {
      const err = ev.error ?? new Error(ev.message || 'Unhandled window error');
      void this.captureException(
        'runtime',
        err,
        'An unexpected error occurred, but Scull3D stayed running and saved a crash report.',
        'error'
      );
    });

    window.addEventListener('unhandledrejection', (ev) => {
      const reason = ev.reason instanceof Error ? ev.reason : new Error(String(ev.reason));
      void this.captureException(
        'runtime',
        reason,
        'A background task failed safely. Your workout data has been preserved.',
        'warning'
      );
    });
  }

  public async captureException(
    subsystem: CrashSubsystem,
    error: unknown,
    friendlyMessage: string,
    severity: CrashSeverity = 'error',
    extraContext: Record<string, string | number | boolean | undefined> = {}
  ): Promise<CrashLogEntry> {
    const errObj = error instanceof Error ? error : new Error(String(error));
    const now = new Date();
    const id = `crash_${now.toISOString().replace(/[:.]/g, '-')}_${Math.random().toString(36).slice(2, 5)}`;

    let baseCtx: Record<string, string | number | boolean | undefined> = {};
    try {
      baseCtx = this.contextProvider();
    } catch {
      baseCtx = {};
    }

    const entry: CrashLogEntry = {
      id,
      timestamp: now.toISOString(),
      severity,
      subsystem,
      message: errObj.message || 'Unknown error',
      friendlyMessage,
      stack: errObj.stack,
      appVersion: APP_VERSION,
      context: {
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
        ...baseCtx,
        ...extraContext,
      },
      breadcrumbs: [...this.breadcrumbs],
      savedLocally: true,
      savedToGoogleDrive: false,
    };

    this.logs.unshift(entry);
    if (this.logs.length > 50) this.logs.pop();
    this.persistLogs();

    const textReport = formatCrashLogText(entry);
    const filename = `${id}.log`;

    // 1. Save real local disk file + Google Drive Desktop mirror if running in Windows Desktop App
    if (typeof window !== 'undefined' && window.scull3dDesktop) {
      try {
        const res = await window.scull3dDesktop.saveCrashLogFile(filename, textReport);
        entry.localFilePath = res.localPath;
        if (res.drivePath) {
          entry.savedToGoogleDrive = true;
          entry.driveFilePath = res.drivePath;
        }
      } catch {
        // LocalStorage copy is already preserved
      }
    }

    // 2. Also upload directly to Google Drive Cloud API v3 if signed in
    if (this.driveUploader) {
      try {
        const driveId = await this.driveUploader(filename, textReport);
        if (driveId) {
          entry.savedToGoogleDrive = true;
          entry.driveFilePath = entry.driveFilePath || `Google Drive (ID: ${driveId})`;
        }
      } catch {
        // Never cascade errors inside the crash logger
      }
    }

    this.persistLogs();

    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // Isolate UI listener errors
      }
    }

    return entry;
  }

  public downloadLatestCrashLog(entry?: CrashLogEntry): void {
    const target = entry ?? this.logs[0];
    if (!target || typeof document === 'undefined') return;
    const blob = new Blob([formatCrashLogText(target)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${target.id}.log`;
    a.click();
    URL.revokeObjectURL(url);
  }
}
