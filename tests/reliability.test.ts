import { describe, expect, it, vi } from 'vitest';
import { CrashLogger, formatCrashLogText } from '../src/game/crashLogger';
import { CloudBackupManager } from '../src/game/cloudBackup';
import { UserHistoryStore } from '../src/game/userStore';

describe('CrashLogger & Google Drive Backup Resilience', () => {
  it('captures exceptions with breadcrumbs, sympathetic message, and calls Google Drive crash uploader', async () => {
    const logger = new CrashLogger();
    logger.addBreadcrumb('Launched 2K Regatta');
    logger.addBreadcrumb('Connected Concept2 PM3');
    logger.setContextProvider(() => ({ activeUser: 'Sam', gpu: 'GTX 1650 DX11' }));

    const uploadSpy = vi.fn(async () => 'drive_file_123');
    logger.setDriveUploader(uploadSpy);

    const entry = await logger.captureException(
      'pm3_usb',
      new Error('USB pipe stalled'),
      'Your PM3 USB cable disconnected — workout meters preserved!',
      'error'
    );

    expect(entry.subsystem).toBe('pm3_usb');
    expect(entry.savedLocally).toBe(true);
    expect(entry.savedToGoogleDrive).toBe(true);
    expect(entry.driveFilePath).toContain('drive_file_123');
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    const text = formatCrashLogText(entry);
    expect(text).toContain('SCULL3D CRASH REPORT');
    expect(text).toContain('USB pipe stalled');
    expect(text).toContain('Connected Concept2 PM3');
    expect(text).toContain('GTX 1650 DX11');
  });

  it('never throws if the Google Drive crash uploader itself fails', async () => {
    const logger = new CrashLogger();
    logger.setDriveUploader(async () => {
      throw new Error('Network unreachable');
    });

    const entry = await logger.captureException(
      'webgl',
      new Error('Context lost'),
      '3D graphics context was reset safely.',
      'warning'
    );

    expect(entry.savedLocally).toBe(true);
    expect(entry.savedToGoogleDrive).toBe(false);
    expect(logger.getLogs().length).toBeGreaterThanOrEqual(1);
  });

  it('backs up user profiles gracefully even when offline / unauthenticated', async () => {
    const logger = new CrashLogger();
    const backup = new CloudBackupManager(logger);
    const store = new UserHistoryStore({ activeUserId: null, users: [], workouts: [] });
    store.createUser('Travel Rower', 185);

    const res = await backup.backupUserData(store.exportState());
    expect(res.localOk).toBe(true);
    expect(res.message).toContain('Saved');
  });
});
