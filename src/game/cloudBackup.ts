/**
 * Scull3D Cloud & Local Backup Manager (Google Drive API v3 + Windows Google Drive Desktop)
 *
 * Keeps user profiles, completed training programmes, and workout history safely backed up:
 *  - On Windows 10 Desktop App (Electron):
 *      1. Automatic local disk backup in %APPDATA%\Scull3D\backups\scull3d-user-data.json
 *      2. Automatic mirror to your local Google Drive for Desktop folder (e.g. G:\My Drive\Scull3D\)
 *  - On Both Desktop App & Traveling Laptop Web Browser:
 *      3. Direct Google Drive REST API v3 OAuth sync (creates/updates Scull3D_Backups/scull3d-user-data.json
 *         and Scull3D_Backups/CrashLogs/*.log) using minimal drive.file scope.
 *      4. One-click manual JSON Backup Export / Import fallback.
 */

import type { CrashLogger } from './crashLogger';
import type { UserStoreState } from './userStore';

export interface CloudBackupConfig {
  googleClientId: string;
  autoBackupEnabled: boolean;
  lastLocalBackupAt: string | null;
  lastDriveBackupAt: string | null;
  lastBackupStatus: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

interface GoogleIdentityAccounts {
  oauth2: {
    initTokenClient(cfg: {
      client_id: string;
      scope: string;
      callback: (resp: GoogleTokenResponse) => void;
    }): { requestAccessToken(opts?: { prompt?: string }): void };
  };
}

declare global {
  interface Window {
    google?: { accounts?: GoogleIdentityAccounts };
  }
}

const CONFIG_KEY = 'scull3d_cloud_backup_cfg_v1';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const BACKUP_FOLDER_NAME = 'Scull3D_Backups';
const CRASH_FOLDER_NAME = 'CrashLogs';
const USER_BACKUP_FILENAME = 'scull3d-user-data.json';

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
    // Ignore storage quota errors
  }
}

export class CloudBackupManager {
  private config: CloudBackupConfig;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private cachedBackupFolderId: string | null = null;
  private cachedCrashFolderId: string | null = null;
  private desktopGoogleDriveDir: string | null = null;
  private desktopLocalBackupDir: string | null = null;
  private statusListeners = new Set<(cfg: CloudBackupConfig) => void>();
  private readonly crashLogger: CrashLogger;

  constructor(crashLogger: CrashLogger) {
    this.crashLogger = crashLogger;
    this.config = this.loadConfig();

    // Wire crash logger so crashes automatically upload to Google Drive API when connected
    this.crashLogger.setDriveUploader(async (filename, textContent) => {
      return this.uploadCrashLogToDriveAPI(filename, textContent);
    });

    void this.refreshDesktopPaths();
  }

  private loadConfig(): CloudBackupConfig {
    const raw = safeGet(CONFIG_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<CloudBackupConfig>;
        return {
          googleClientId: parsed.googleClientId ?? '',
          autoBackupEnabled: parsed.autoBackupEnabled ?? true,
          lastLocalBackupAt: parsed.lastLocalBackupAt ?? null,
          lastDriveBackupAt: parsed.lastDriveBackupAt ?? null,
          lastBackupStatus: parsed.lastBackupStatus ?? 'Ready for backup',
        };
      } catch {
        // Fall through
      }
    }
    return {
      googleClientId: '',
      autoBackupEnabled: true,
      lastLocalBackupAt: null,
      lastDriveBackupAt: null,
      lastBackupStatus: 'Ready for backup',
    };
  }

  private saveConfig(): void {
    safeSet(CONFIG_KEY, JSON.stringify(this.config));
    for (const l of this.statusListeners) {
      try {
        l({ ...this.config });
      } catch {
        // Isolate UI callback errors
      }
    }
  }

  public onStatusChange(listener: (cfg: CloudBackupConfig) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  public getConfig(): CloudBackupConfig {
    return { ...this.config };
  }

  public getDesktopFolders(): { localBackupDir: string | null; googleDriveDir: string | null } {
    return {
      localBackupDir: this.desktopLocalBackupDir,
      googleDriveDir: this.desktopGoogleDriveDir,
    };
  }

  public isGoogleDriveOAuthConnected(): boolean {
    return Boolean(this.accessToken && Date.now() < this.tokenExpiresAt - 15000);
  }

  public setGoogleClientId(clientId: string): void {
    this.config.googleClientId = clientId.trim();
    this.saveConfig();
  }

  public setAutoBackupEnabled(enabled: boolean): void {
    this.config.autoBackupEnabled = enabled;
    this.saveConfig();
  }

  public async refreshDesktopPaths(): Promise<void> {
    if (typeof window === 'undefined' || !window.scull3dDesktop) return;
    try {
      const paths = await window.scull3dDesktop.getPaths();
      this.desktopLocalBackupDir = paths.backupDir;
      this.desktopGoogleDriveDir = paths.googleDriveDir;
      if (paths.googleDriveDir) {
        this.config.lastBackupStatus = `Google Drive Desktop detected (${paths.googleDriveDir})`;
        this.saveConfig();
      }
    } catch {
      // Ignore desktop bridge query failures
    }
  }

  public async chooseDesktopGoogleDriveFolder(): Promise<string | null> {
    if (typeof window === 'undefined' || !window.scull3dDesktop) return null;
    try {
      const picked = await window.scull3dDesktop.chooseGoogleDriveFolder();
      if (picked) {
        this.desktopGoogleDriveDir = picked;
        this.config.lastBackupStatus = `Google Drive folder set: ${picked}`;
        this.saveConfig();
      }
      return picked;
    } catch (err) {
      await this.crashLogger.captureException(
        'cloud_backup',
        err,
        'Could not open the folder picker. Your local workouts remain safe.',
        'warning'
      );
      return null;
    }
  }

  /**
   * Sign into Google Drive via Google Identity Services OAuth 2.0 (works in Web & Electron).
   */
  public async connectGoogleDriveOAuth(): Promise<boolean> {
    const clientId = this.config.googleClientId.trim();
    if (!clientId) {
      this.config.lastBackupStatus =
        'Enter your Google OAuth Client ID first (or use Google Drive for Desktop folder on Windows).';
      this.saveConfig();
      return false;
    }

    try {
      await this.ensureGISScriptLoaded();
      if (!window.google?.accounts?.oauth2) {
        throw new Error('Google Identity Services script failed to initialize.');
      }

      const token = await new Promise<string>((resolve, reject) => {
        const client = window.google!.accounts!.oauth2.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPE,
          callback: (resp) => {
            if (resp.error || !resp.access_token) {
              reject(new Error(resp.error || 'Google Drive sign-in cancelled.'));
            } else {
              this.tokenExpiresAt = Date.now() + (resp.expires_in ?? 3500) * 1000;
              resolve(resp.access_token);
            }
          },
        });
        client.requestAccessToken({ prompt: this.accessToken ? '' : 'consent' });
      });

      this.accessToken = token;
      this.cachedBackupFolderId = null;
      this.cachedCrashFolderId = null;
      this.config.lastBackupStatus = 'Connected to Google Drive Cloud API';
      this.saveConfig();
      this.crashLogger.addBreadcrumb('Signed into Google Drive API v3');
      return true;
    } catch (err) {
      this.config.lastBackupStatus = `Google Drive sign-in failed: ${err instanceof Error ? err.message : String(err)}`;
      this.saveConfig();
      await this.crashLogger.captureException(
        'cloud_backup',
        err,
        'Google Drive sign-in did not complete. Your workouts are still safely saved locally.',
        'warning'
      );
      return false;
    }
  }

  private ensureGISScriptLoaded(): Promise<void> {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return Promise.reject(new Error('No browser environment available.'));
    }
    if (window.google?.accounts?.oauth2) return Promise.resolve();

    return new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-gis="true"]');
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.gis = 'true';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Unable to reach accounts.google.com (offline?).'));
      document.head.appendChild(script);
    });
  }

  /**
   * Back up full user profiles & workout history locally and to Google Drive.
   */
  public async backupUserData(state: UserStoreState): Promise<{
    localOk: boolean;
    driveOk: boolean;
    message: string;
  }> {
    const payload = JSON.stringify(
      {
        schemaVersion: 1,
        app: 'Scull3D',
        backedUpAt: new Date().toISOString(),
        data: state,
      },
      null,
      2
    );

    let localOk = true;
    let driveOk = false;
    const notes: string[] = [];

    // 1. Windows Desktop App: write to %APPDATA%\Scull3D\backups + Google Drive Desktop sync folder
    if (typeof window !== 'undefined' && window.scull3dDesktop) {
      try {
        const res = await window.scull3dDesktop.saveBackupFile(payload);
        if (res.error) {
          localOk = false;
          notes.push(`Local disk warning: ${res.error}`);
        } else {
          this.config.lastLocalBackupAt = new Date().toISOString();
          notes.push('Saved to Windows AppData');
          if (res.drivePath) {
            driveOk = true;
            this.config.lastDriveBackupAt = new Date().toISOString();
            notes.push('Mirrored to Google Drive folder');
          }
        }
      } catch (err) {
        localOk = false;
        await this.crashLogger.captureException(
          'cloud_backup',
          err,
          'Could not write desktop backup file; browser storage copy is still intact.',
          'warning'
        );
      }
    } else {
      this.config.lastLocalBackupAt = new Date().toISOString();
      notes.push('Saved in local browser storage');
    }

    // 2. Google Drive API v3 Cloud Upload (when OAuth signed in — works on travel laptop too!)
    if (this.isGoogleDriveOAuthConnected()) {
      try {
        const folderId = await this.ensureDriveFolder(BACKUP_FOLDER_NAME);
        await this.upsertDriveFile(folderId, USER_BACKUP_FILENAME, payload, 'application/json');
        driveOk = true;
        this.config.lastDriveBackupAt = new Date().toISOString();
        notes.push('Synced to Google Drive Cloud');
      } catch (err) {
        await this.crashLogger.captureException(
          'cloud_backup',
          err,
          'Google Drive cloud sync failed (offline or expired token). Local backup succeeded.',
          'warning'
        );
        notes.push('Cloud sync failed (saved locally)');
      }
    }

    const message = notes.join(' · ') || 'Backup complete';
    this.config.lastBackupStatus = message;
    this.saveConfig();
    return { localOk, driveOk, message };
  }

  /**
   * Restore user profiles & workout history from Google Drive Cloud API or Desktop Drive folder.
   */
  public async restoreUserData(): Promise<{
    state: UserStoreState | null;
    source: string;
  }> {
    // Try Google Drive Cloud API first if signed in
    if (this.isGoogleDriveOAuthConnected()) {
      try {
        const folderId = await this.ensureDriveFolder(BACKUP_FOLDER_NAME);
        const existingId = await this.findDriveFileId(folderId, USER_BACKUP_FILENAME);
        if (existingId) {
          const resp = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingId)}?alt=media`,
            { headers: { Authorization: `Bearer ${this.accessToken}` } }
          );
          if (resp.ok) {
            const parsed = (await resp.json()) as { data?: UserStoreState };
            if (parsed.data && Array.isArray(parsed.data.users)) {
              this.config.lastBackupStatus = 'Restored profiles & workouts from Google Drive Cloud';
              this.saveConfig();
              return { state: parsed.data, source: 'Google Drive Cloud' };
            }
          }
        }
      } catch (err) {
        await this.crashLogger.captureException(
          'cloud_backup',
          err,
          'Could not read backup from Google Drive Cloud.',
          'warning'
        );
      }
    }

    // Try Windows Desktop Google Drive folder / AppData backup
    if (typeof window !== 'undefined' && window.scull3dDesktop) {
      try {
        const res = await window.scull3dDesktop.loadLatestBackupFile();
        if (res.content) {
          const parsed = JSON.parse(res.content) as { data?: UserStoreState };
          if (parsed.data && Array.isArray(parsed.data.users)) {
            const label = res.source === 'google_drive' ? 'Google Drive Folder' : 'Local AppData';
            this.config.lastBackupStatus = `Restored profiles & workouts from ${label}`;
            this.saveConfig();
            return { state: parsed.data, source: label };
          }
        }
      } catch (err) {
        await this.crashLogger.captureException(
          'cloud_backup',
          err,
          'Could not read backup file from disk.',
          'warning'
        );
      }
    }

    return { state: null, source: 'none' };
  }

  public async uploadCrashLogToDriveAPI(
    filename: string,
    textContent: string
  ): Promise<string | null> {
    if (!this.isGoogleDriveOAuthConnected()) return null;
    try {
      const rootId = await this.ensureDriveFolder(BACKUP_FOLDER_NAME);
      const crashFolderId = await this.ensureDriveFolder(CRASH_FOLDER_NAME, rootId);
      return await this.upsertDriveFile(crashFolderId, filename, textContent, 'text/plain');
    } catch {
      return null;
    }
  }

  /**
   * Upload compact binary scull3d-ghosts.s3dg archive to Google Drive Cloud API v3.
   */
  public async uploadGhostArchiveToDriveAPI(binary: Uint8Array): Promise<boolean> {
    if (!this.isGoogleDriveOAuthConnected()) return false;
    try {
      const folderId = await this.ensureDriveFolder(BACKUP_FOLDER_NAME);
      const existingId = await this.findDriveFileId(folderId, 'scull3d-ghosts.s3dg');
      const boundary = `scull3d_bin_${Date.now().toString(36)}`;
      const metadata: Record<string, unknown> = existingId
        ? { name: 'scull3d-ghosts.s3dg', mimeType: 'application/octet-stream' }
        : { name: 'scull3d-ghosts.s3dg', mimeType: 'application/octet-stream', parents: [folderId] };

      const enc = new TextEncoder();
      const part1 = enc.encode(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
          metadata
        )}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`
      );
      const part3 = enc.encode(`\r\n--${boundary}--`);
      const body = new Uint8Array(part1.byteLength + binary.byteLength + part3.byteLength);
      body.set(part1, 0);
      body.set(binary, part1.byteLength);
      body.set(part3, part1.byteLength + binary.byteLength);

      const url = existingId
        ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=multipart&fields=id`
        : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';

      const resp = await fetch(url, {
        method: existingId ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      });
      return resp.ok;
    } catch {
      return false;
    }
  }

  /**
   * Download binary scull3d-ghosts.s3dg archive from Google Drive Cloud API v3.
   */
  public async downloadGhostArchiveFromDriveAPI(): Promise<Uint8Array | null> {
    if (!this.isGoogleDriveOAuthConnected()) return null;
    try {
      const folderId = await this.ensureDriveFolder(BACKUP_FOLDER_NAME);
      const existingId = await this.findDriveFileId(folderId, 'scull3d-ghosts.s3dg');
      if (!existingId) return null;
      const resp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingId)}?alt=media`,
        { headers: { Authorization: `Bearer ${this.accessToken}` } }
      );
      if (!resp.ok) return null;
      const buf = await resp.arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      return null;
    }
  }

  private async ensureDriveFolder(name: string, parentId?: string): Promise<string> {
    if (!parentId && name === BACKUP_FOLDER_NAME && this.cachedBackupFolderId) {
      return this.cachedBackupFolderId;
    }
    if (parentId && name === CRASH_FOLDER_NAME && this.cachedCrashFolderId) {
      return this.cachedCrashFolderId;
    }

    const parentQuery = parentId ? ` and '${parentId}' in parents` : '';
    const q = encodeURIComponent(
      `name='${name}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentQuery}`
    );
    const searchResp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive`,
      { headers: { Authorization: `Bearer ${this.accessToken}` } }
    );
    if (!searchResp.ok) throw new Error(`Drive search HTTP ${searchResp.status}`);
    const data = (await searchResp.json()) as { files?: Array<{ id: string }> };

    let folderId = data.files?.[0]?.id;
    if (!folderId) {
      const meta: Record<string, unknown> = {
        name,
        mimeType: 'application/vnd.google-apps.folder',
      };
      if (parentId) meta.parents = [parentId];
      const createResp = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(meta),
      });
      if (!createResp.ok) throw new Error(`Drive folder create HTTP ${createResp.status}`);
      const created = (await createResp.json()) as { id: string };
      folderId = created.id;
    }

    if (!parentId && name === BACKUP_FOLDER_NAME) this.cachedBackupFolderId = folderId;
    if (parentId && name === CRASH_FOLDER_NAME) this.cachedCrashFolderId = folderId;
    return folderId;
  }

  private async findDriveFileId(folderId: string, filename: string): Promise<string | null> {
    const q = encodeURIComponent(
      `name='${filename}' and '${folderId}' in parents and trashed=false`
    );
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`,
      { headers: { Authorization: `Bearer ${this.accessToken}` } }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as { files?: Array<{ id: string }> };
    return data.files?.[0]?.id ?? null;
  }

  private async upsertDriveFile(
    folderId: string,
    filename: string,
    content: string,
    mimeType: string
  ): Promise<string> {
    const existingId = await this.findDriveFileId(folderId, filename);
    const boundary = `scull3d_${Date.now().toString(36)}`;
    const metadata: Record<string, unknown> = existingId
      ? { name: filename, mimeType }
      : { name: filename, mimeType, parents: [folderId] };

    const body = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      `Content-Type: ${mimeType}`,
      '',
      content,
      `--${boundary}--`,
    ].join('\r\n');

    const url = existingId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=multipart&fields=id`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';

    const resp = await fetch(url, {
      method: existingId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    if (!resp.ok) throw new Error(`Drive upload HTTP ${resp.status}`);
    const out = (await resp.json()) as { id: string };
    return out.id;
  }

  public downloadJsonBackup(state: UserStoreState): void {
    const payload = JSON.stringify(
      { schemaVersion: 1, app: 'Scull3D', backedUpAt: new Date().toISOString(), data: state },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scull3d-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
}
