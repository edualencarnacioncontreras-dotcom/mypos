const { contextBridge, ipcRenderer } = require('electron');

// ── API para la ventana de Setup ──────────────────────────────────────────────
contextBridge.exposeInMainWorld('setupAPI', {
  saveConfig:          (cfg)  => ipcRenderer.invoke('save-setup-config', cfg),
  browseFolder:        ()     => ipcRenderer.invoke('browse-folder'),
  browseBackupFolder:  ()     => ipcRenderer.invoke('browse-backup-folder'),
  updateDbConfig:      (cfg)  => ipcRenderer.invoke('update-db-config', cfg),
  relaunchApp:         ()     => ipcRenderer.invoke('relaunch-app'),
});

// ── API principal para index.html ─────────────────────────────────────────────
contextBridge.exposeInMainWorld('electronAPI', {
  // Configuración
  getConfig:    ()       => ipcRenderer.invoke('get-config'),
  changeMode:   ()       => ipcRenderer.invoke('change-mode'),

  // Base de datos compartida por archivo de red
  readDb:         (dbPath)       => ipcRenderer.invoke('read-db', dbPath),
  writeDb:        (dbPath, data) => ipcRenderer.invoke('write-db', { dbPath, data }),
  createBlankDb:  (dbPath, licData) => ipcRenderer.invoke('create-blank-db', dbPath, licData),

  // Diálogos de selección
  browseFolder:       (startPath) => ipcRenderer.invoke('browse-folder', startPath || null),
  browseDbFile:       ()          => ipcRenderer.invoke('browse-db-file'),
  browseBackupFolder: ()          => ipcRenderer.invoke('browse-backup-folder'),
  openFolder:         (folderPath)=> ipcRenderer.invoke('open-folder', folderPath),
  saveFile:           (opts)      => ipcRenderer.invoke('save-file', opts),
  backupDb:           (data)      => ipcRenderer.invoke('backup-db', data),
  restoreDb:          ()          => ipcRenderer.invoke('restore-db'),

  // Respaldos automáticos
  saveBackupConfig:    (cfg)  => ipcRenderer.invoke('save-backup-config', cfg),
  getBackupConfig:     ()     => ipcRenderer.invoke('get-backup-config'),
  doAutoBackup:        (data) => ipcRenderer.invoke('do-auto-backup', { data }),
  closeAppAfterBackup: ()     => ipcRenderer.invoke('close-app-after-backup'),

  // FIX: Funciones de cambio de ruta DB
  updateDbConfig: (cfg) => ipcRenderer.invoke('update-db-config', cfg),
  relaunchApp:    ()    => ipcRenderer.invoke('relaunch-app'),

  // Servidor HTTP local para celulares
  startLocalServer:     (port) => ipcRenderer.invoke('start-local-server', port || 3456),
  stopLocalServer:      ()     => ipcRenderer.invoke('stop-local-server'),
  toggleLocalServer:    (port) => ipcRenderer.invoke('toggle-local-server', port || 3456),
  getLocalServerStatus: ()     => ipcRenderer.invoke('get-local-server-status'),
  getLocalIP:           ()     => ipcRenderer.invoke('get-local-ip'),

  // Eventos del proceso principal → renderer
  onAppReady:          (cb) => ipcRenderer.on('app-ready',            (_, d) => cb(d)),
  onAppClosing:        (cb) => ipcRenderer.on('app-closing',          ()     => cb()),
  onLocalServerStatus:  (cb) => ipcRenderer.on('local-server-status',  (_, d) => cb(d)),
  onRemoteStateUpdate:  (cb) => ipcRenderer.on('remote-state-update',  (_, d) => cb(d)),
  // ── Padrón JCE — Base de datos de Cédulas ──────────────────────────────────
  padronGetConfig:  ()        => ipcRenderer.invoke('padron-get-config'),
  padronSaveConfig: (cfg)     => ipcRenderer.invoke('padron-save-config', cfg),
  padronBrowseFile: ()        => ipcRenderer.invoke('padron-browse-file'),
  padronLookup:     (cedula)  => ipcRenderer.invoke('padron-lookup', cedula),
  padronTest:       ()        => ipcRenderer.invoke('padron-test'),
});
