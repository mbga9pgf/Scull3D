'use strict';

const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

// =========================================================================
// DirectX 11 + NVIDIA GTX 1650 + AMD Ryzen 9 3900X Hardware Acceleration
// =========================================================================
app.commandLine.appendSwitch('use-angle', 'd3d11');
app.commandLine.appendSwitch('enable-webgl');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

const CONCEPT2_VENDOR_ID = 0x17a4;

let mainWindow = null;

function getDesktopConfigPath() {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function loadDesktopConfig() {
  try {
    const raw = fs.readFileSync(getDesktopConfigPath(), 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function saveDesktopConfig(cfg) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getDesktopConfigPath(), JSON.stringify(cfg, null, 2), 'utf8');
  } catch {
    // Non-fatal
  }
}

/**
 * Automatically detect Google Drive for Desktop on Windows 10 (e.g. G:\My Drive)
 * or use a user-selected Google Drive sync directory.
 */
function resolveGoogleDriveBaseDir() {
  const cfg = loadDesktopConfig();
  if (cfg.googleDriveDir && fs.existsSync(cfg.googleDriveDir)) {
    return cfg.googleDriveDir;
  }

  const home = os.homedir();
  const candidates = [
    'G:\\My Drive',
    'H:\\My Drive',
    path.join(home, 'Google Drive', 'My Drive'),
    path.join(home, 'Google Drive'),
    path.join(home, 'My Drive'),
  ];

  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir)) {
        return path.join(dir, 'Scull3D');
      }
    } catch {
      // Skip inaccessible drive letters
    }
  }
  return null;
}

function getStoragePaths() {
  const appDataDir = app.getPath('userData');
  const backupDir = path.join(appDataDir, 'backups');
  const crashLogDir = path.join(appDataDir, 'crash-logs');
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(crashLogDir, { recursive: true });
  const googleDriveDir = resolveGoogleDriveBaseDir();
  return { appDataDir, backupDir, crashLogDir, googleDriveDir };
}

function writeMainProcessCrash(source, err) {
  try {
    const paths = getStoragePaths();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `main-crash_${stamp}.log`;
    const body = [
      '================ SCULL3D DESKTOP CRASH REPORT ================',
      `Timestamp: ${new Date().toISOString()}`,
      `Source:    ${source}`,
      `Platform:  ${process.platform} ${process.arch} (${os.release()})`,
      `CPU:       ${os.cpus()[0]?.model || 'unknown'} (${os.cpus().length} threads)`,
      `Error:     ${err instanceof Error ? err.message : String(err)}`,
      '',
      '--- Stack Trace ---',
      err instanceof Error ? err.stack || '(no stack)' : String(err),
      '==============================================================',
    ].join('\n');

    fs.writeFileSync(path.join(paths.crashLogDir, filename), body, 'utf8');
    if (paths.googleDriveDir) {
      const driveCrashDir = path.join(paths.googleDriveDir, 'crash-logs');
      fs.mkdirSync(driveCrashDir, { recursive: true });
      fs.writeFileSync(path.join(driveCrashDir, filename), body, 'utf8');
    }
  } catch {
    // Never recursively crash inside crash logger
  }
}

process.on('uncaughtException', (err) => {
  writeMainProcessCrash('main_uncaughtException', err);
});

process.on('unhandledRejection', (reason) => {
  writeMainProcessCrash('main_unhandledRejection', reason);
});

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    title: 'Scull3D — Concept2 PM3/PM4/PM5 3D Rowing',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0a1420',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Auto-grant Concept2 PM3 / PM4 / PM5 USB HID access (VID 0x17A4)
  const ses = session.defaultSession;
  ses.setPermissionCheckHandler((_wc, permission) => {
    if (permission === 'hid') return true;
    return true;
  });
  ses.setDevicePermissionHandler((details) => {
    if (details.deviceType === 'hid' && details.device?.vendorId === CONCEPT2_VENDOR_ID) {
      return true;
    }
    return false;
  });
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const list = details.deviceList || [];
    const c2 = list.find((d) => d.vendorId === CONCEPT2_VENDOR_ID) || list[0];
    callback(c2 ? c2.deviceId : '');
  });

  // Sympathetic renderer crash recovery
  mainWindow.webContents.on('render-process-gone', (_ev, details) => {
    writeMainProcessCrash('renderer_gone', new Error(`Renderer exited: ${details.reason} (${details.exitCode})`));
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      title: 'Scull3D Recovered from a Graphics/Process Hiccup',
      message: 'The 3D renderer encountered an unexpected interruption.',
      detail:
        'A crash log has been saved locally and mirrored to your Google Drive folder (if configured). Your saved workouts are safe. Would you like to reload Scull3D?',
      buttons: ['Reload Scull3D', 'Close'],
      defaultId: 0,
    });
    if (choice === 0 && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });

  const devUrl = process.env.SCULL3D_DEV_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

// =========================================================================
// IPC Handlers: Local AppData + Google Drive Desktop Backup & Crash Logs
// =========================================================================

ipcMain.handle('scull3d:getPaths', () => {
  return getStoragePaths();
});

ipcMain.handle('scull3d:chooseGoogleDriveFolder', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select your Google Drive Sync Folder for Scull3D Backups & Crash Logs',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  const chosen = path.join(res.filePaths[0], 'Scull3D');
  fs.mkdirSync(chosen, { recursive: true });
  const cfg = loadDesktopConfig();
  cfg.googleDriveDir = chosen;
  saveDesktopConfig(cfg);
  return chosen;
});

ipcMain.handle('scull3d:saveBackupFile', (_ev, jsonContent) => {
  try {
    const paths = getStoragePaths();
    const localPath = path.join(paths.backupDir, 'scull3d-user-data.json');
    fs.writeFileSync(localPath, String(jsonContent), 'utf8');

    let drivePath = null;
    if (paths.googleDriveDir) {
      const driveBackupDir = path.join(paths.googleDriveDir, 'backups');
      fs.mkdirSync(driveBackupDir, { recursive: true });
      drivePath = path.join(driveBackupDir, 'scull3d-user-data.json');
      fs.writeFileSync(drivePath, String(jsonContent), 'utf8');
    }
    return { localPath, drivePath };
  } catch (err) {
    return {
      localPath: '',
      drivePath: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('scull3d:loadLatestBackupFile', () => {
  try {
    const paths = getStoragePaths();
    if (paths.googleDriveDir) {
      const driveFile = path.join(paths.googleDriveDir, 'backups', 'scull3d-user-data.json');
      if (fs.existsSync(driveFile)) {
        return {
          content: fs.readFileSync(driveFile, 'utf8'),
          source: 'google_drive',
          path: driveFile,
        };
      }
    }
    const localFile = path.join(paths.backupDir, 'scull3d-user-data.json');
    if (fs.existsSync(localFile)) {
      return {
        content: fs.readFileSync(localFile, 'utf8'),
        source: 'local',
        path: localFile,
      };
    }
    return { content: null, source: 'none' };
  } catch {
    return { content: null, source: 'none' };
  }
});

ipcMain.handle('scull3d:saveCrashLogFile', (_ev, filename, textContent) => {
  try {
    const safeName = path.basename(String(filename || `crash_${Date.now()}.log`));
    const paths = getStoragePaths();
    const localPath = path.join(paths.crashLogDir, safeName);
    fs.writeFileSync(localPath, String(textContent), 'utf8');

    let drivePath = null;
    if (paths.googleDriveDir) {
      const driveCrashDir = path.join(paths.googleDriveDir, 'crash-logs');
      fs.mkdirSync(driveCrashDir, { recursive: true });
      drivePath = path.join(driveCrashDir, safeName);
      fs.writeFileSync(drivePath, String(textContent), 'utf8');
    }
    return { localPath, drivePath };
  } catch (err) {
    return {
      localPath: '',
      drivePath: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('scull3d:openCrashLogsFolder', async () => {
  const paths = getStoragePaths();
  await shell.openPath(paths.crashLogDir);
});

ipcMain.handle('scull3d:saveGhostArchive', (_ev, binaryData) => {
  try {
    const buf = Buffer.from(binaryData);
    const paths = getStoragePaths();
    const localPath = path.join(paths.backupDir, 'scull3d-ghosts.s3dg');
    fs.writeFileSync(localPath, buf);

    let drivePath = null;
    if (paths.googleDriveDir) {
      const driveBackupDir = path.join(paths.googleDriveDir, 'backups');
      fs.mkdirSync(driveBackupDir, { recursive: true });
      drivePath = path.join(driveBackupDir, 'scull3d-ghosts.s3dg');
      fs.writeFileSync(drivePath, buf);
    }
    return { localPath, drivePath, bytes: buf.length };
  } catch (err) {
    return {
      localPath: '',
      drivePath: null,
      bytes: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('scull3d:loadGhostArchive', () => {
  try {
    const paths = getStoragePaths();
    const localFile = path.join(paths.backupDir, 'scull3d-ghosts.s3dg');
    const driveFile = paths.googleDriveDir
      ? path.join(paths.googleDriveDir, 'backups', 'scull3d-ghosts.s3dg')
      : null;

    const hasDrive = Boolean(driveFile && fs.existsSync(driveFile));
    const hasLocal = fs.existsSync(localFile);

    let chosen = null;
    let source = 'none';
    if (hasDrive && hasLocal) {
      const dStat = fs.statSync(driveFile);
      const lStat = fs.statSync(localFile);
      if (dStat.mtimeMs >= lStat.mtimeMs) {
        chosen = driveFile;
        source = 'google_drive';
      } else {
        chosen = localFile;
        source = 'local';
      }
    } else if (hasDrive) {
      chosen = driveFile;
      source = 'google_drive';
    } else if (hasLocal) {
      chosen = localFile;
      source = 'local';
    }

    if (chosen) {
      const buf = fs.readFileSync(chosen);
      return { data: new Uint8Array(buf), source, path: chosen };
    }
    return { data: null, source: 'none' };
  } catch {
    return { data: null, source: 'none' };
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
