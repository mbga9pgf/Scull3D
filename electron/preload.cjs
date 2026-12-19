'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('scull3dDesktop', {
  isElectron: true,
  platform: process.platform,
  getPaths: () => ipcRenderer.invoke('scull3d:getPaths'),
  chooseGoogleDriveFolder: () => ipcRenderer.invoke('scull3d:chooseGoogleDriveFolder'),
  saveBackupFile: (jsonContent) => ipcRenderer.invoke('scull3d:saveBackupFile', jsonContent),
  loadLatestBackupFile: () => ipcRenderer.invoke('scull3d:loadLatestBackupFile'),
  saveCrashLogFile: (filename, textContent) =>
    ipcRenderer.invoke('scull3d:saveCrashLogFile', filename, textContent),
  openCrashLogsFolder: () => ipcRenderer.invoke('scull3d:openCrashLogsFolder'),
  saveGhostArchive: (binaryData) => ipcRenderer.invoke('scull3d:saveGhostArchive', binaryData),
  loadGhostArchive: () => ipcRenderer.invoke('scull3d:loadGhostArchive'),
});
