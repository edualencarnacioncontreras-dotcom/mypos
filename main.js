const { app, BrowserWindow, Menu, ipcMain, dialog } = require('electron');
const path = require('path');
const fs   = require('fs');
const http = require('http');
const os   = require('os');

// ── Servidor HTTP local para celulares ────────────────────────────────────────
let _httpServer   = null;
let _httpRunning  = false;
let _httpPort     = 3456;
let _httpIP       = '';

function getLocalIP() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

function startHttpServer(port) {
  return new Promise((resolve, reject) => {
    if (_httpRunning && _httpServer) {
      resolve({ running: true, ip: _httpIP, port: _httpPort, url: 'http://' + _httpIP + ':' + _httpPort });
      return;
    }
    _httpPort = port || 3456;
    _httpIP   = getLocalIP();

    const indexPath = path.join(__dirname, 'index.html');

    const CORS_HEADERS = {
      'Access-Control-Allow-Origin':  '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };

    _httpServer = http.createServer((req, res) => {
      // CORS preflight
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS_HEADERS);
        res.end(); return;
      }

      const reqPath = req.url.split('?')[0];

      // ── API REST para sincronización de datos ──────────────────────
      if (reqPath === '/api/state' && req.method === 'GET') {
        // Leer estado actual desde el archivo de BD del PC
        try {
          const cfg = appConfig || {};
          const sep = (cfg.dbFolder || '').indexOf('/') !== -1 ? '/' : '\\';
          const dbPath = cfg.dbFolder ? (cfg.dbFolder.replace(/[\/\\]+$/, '') + sep + (cfg.dbFile || 'mypos_data.json')) : null;
          if (dbPath && fs.existsSync(dbPath)) {
            const raw = fs.readFileSync(dbPath, 'utf8');
            const parsed = JSON.parse(raw);
            // Devolver solo el estado compartido (shared), no sesiones locales
            const stateToSend = parsed.shared || parsed;
            res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, state: stateToSend, ts: Date.now() }));
          } else {
            res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'no-db', state: null }));
          }
        } catch(e) {
          res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
        return;
      }

      if (reqPath === '/api/state' && req.method === 'POST') {
        // Recibir estado desde el celular y guardarlo en la BD
        let body = '';
        req.on('data', chunk => { body += chunk; if (body.length > 10_000_000) req.destroy(); });
        req.on('end', () => {
          try {
            const cfg = appConfig || {};
            const sep = (cfg.dbFolder || '').indexOf('/') !== -1 ? '/' : '\\';
            const dbPath = cfg.dbFolder ? (cfg.dbFolder.replace(/[\/\\]+$/, '') + sep + (cfg.dbFile || 'mypos_data.json')) : null;
            if (!dbPath) {
              res.writeHead(400, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: 'no-db-path' })); return;
            }
            const incoming = JSON.parse(body);
            // Leer estado actual, mergearlo y escribir
            let current = {};
            if (fs.existsSync(dbPath)) {
              try { current = JSON.parse(fs.readFileSync(dbPath, 'utf8')); } catch(e) {}
            }
            // Mergear: el celular solo puede actualizar campos seguros
            const SAFE = ['products','customers','suppliers','categories','units','groups',
              'paymentMethods','payTypes','taxRates','voidReasons','config','promos',
              'loyaltyProgram','loyalty','sales','saleCount','purchases','purchaseCount',
              'refunds','stockCounts','losses','users','auditLogs','ecfList','ncfSecuencias',
              'cuentas','asientos','cxcList','cxpList','empleados'];
            const shared = current.shared || current;
            const newState = incoming.state || incoming;
            SAFE.forEach(f => { if (f in newState) shared[f] = newState[f]; });
            current.shared = shared;
            current.lastUpdate = new Date().toISOString();
            const tmp = dbPath + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(current, null, 2), 'utf8');
            fs.renameSync(tmp, dbPath);
            // Notificar a la ventana principal que hay datos nuevos
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('remote-state-update', shared);
            }
            res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch(e) {
            res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: e.message }));
          }
        });
        return;
      }

      if (reqPath === '/api/ping') {
        res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, role: 'server', ts: Date.now() }));
        return;
      }

      // ── Servir archivos estáticos ──────────────────────────────────
      let filePath = path.join(__dirname, reqPath === '/' ? 'index.html' : reqPath.replace(/^\//, ''));
      if (!filePath.startsWith(__dirname)) filePath = indexPath;

      fs.readFile(filePath, (err, data) => {
        if (err) {
          fs.readFile(indexPath, (err2, data2) => {
            if (err2) { res.writeHead(404); res.end('Not found'); return; }
            res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
            res.end(data2);
          });
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        const mime = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css',
                       '.png':'image/png', '.jpg':'image/jpeg', '.ico':'image/x-icon',
                       '.json':'application/json', '.woff2':'font/woff2', '.woff':'font/woff' };
        res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': (mime[ext] || 'application/octet-stream') + (ext==='.html'?'; charset=utf-8':'') });
        res.end(data);
      });
    });

    _httpServer.listen(_httpPort, '0.0.0.0', () => {
      _httpRunning = true;
      console.log('[MyPOS] Servidor HTTP activo en http://' + _httpIP + ':' + _httpPort);
      // Notificar a la ventana principal
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('local-server-status', {
          running: true, ip: _httpIP, port: _httpPort,
          url: 'http://' + _httpIP + ':' + _httpPort
        });
      }
      resolve({ running: true, ip: _httpIP, port: _httpPort, url: 'http://' + _httpIP + ':' + _httpPort });
    });

    _httpServer.on('error', (e) => {
      if (e.code === 'EADDRINUSE') {
        // Puerto ocupado — intentar con el siguiente
        _httpPort++;
        _httpServer.close();
        _httpServer = null;
        startHttpServer(_httpPort).then(resolve).catch(reject);
      } else {
        reject(e);
      }
    });
  });
}

function stopHttpServer() {
  return new Promise((resolve) => {
    if (!_httpServer || !_httpRunning) { resolve({ running: false }); return; }
    _httpServer.close(() => {
      _httpRunning = false;
      _httpServer  = null;
      console.log('[MyPOS] Servidor HTTP detenido');
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('local-server-status', { running: false });
      }
      resolve({ running: false });
    });
  });
}

// IPC handlers para el servidor HTTP
ipcMain.handle('start-local-server', async (_, port) => {
  try { return await startHttpServer(port || 3456); }
  catch(e) { return { running: false, error: e.message }; }
});

ipcMain.handle('stop-local-server', async () => {
  try { return await stopHttpServer(); }
  catch(e) { return { running: false, error: e.message }; }
});

ipcMain.handle('toggle-local-server', async (_, port) => {
  try {
    if (_httpRunning) return await stopHttpServer();
    return await startHttpServer(port || 3456);
  } catch(e) { return { running: false, error: e.message }; }
});

ipcMain.handle('get-local-server-status', () => ({
  running: _httpRunning,
  ip:      _httpIP,
  port:    _httpPort,
  url:     _httpRunning ? ('http://' + _httpIP + ':' + _httpPort) : ''
}));

// Obtener IP local sin iniciar servidor
ipcMain.handle('get-local-ip', () => getLocalIP());

// Notificar al renderer cuando llegan datos del celular
ipcMain.handle('get-remote-update', () => null); // placeholder


const CONFIG_FILE = path.join(app.getPath('userData'), 'mypos_config.json');

// ── Configuración ──────────────────────────────────────────────────────────────
function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch(e) {}
  return null;
}
function saveConfig(cfg) {
  try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8'); } catch(e) {}
}

let mainWindow  = null;
let setupWindow = null;
let appConfig   = null;
let _allowClose = false;

// ── IPC: Configuración ─────────────────────────────────────────────────────────
ipcMain.handle('get-config', () => appConfig);

ipcMain.handle('change-mode', async () => {
  _allowClose = true;
  if (mainWindow) { mainWindow.close(); mainWindow = null; }
  _allowClose = false;
  try { fs.unlinkSync(CONFIG_FILE); } catch(e) {}
  appConfig = null;
  createSetupWindow();
  return { ok: true };
});

ipcMain.handle('update-db-config', async (_, { dbFolder, dbFile }) => {
  try {
    let cfg = {};
    if (fs.existsSync(CONFIG_FILE)) { try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch(e){} }
    cfg.dbFolder = dbFolder;
    cfg.dbFile   = dbFile;
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
    if (appConfig) { appConfig.dbFolder = dbFolder; appConfig.dbFile = dbFile; }
    return { ok: true };
  } catch(e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('relaunch-app', () => { app.relaunch(); app.exit(0); });

// ── IPC: Base de datos principal ───────────────────────────────────────────────
//
//  REGLA:
//    • La ruta principal (dbPath) es LA fuente de verdad. El sistema siempre trabaja con ella.
//    • Si el archivo NO existe al arrancar → se muestra diálogo para crear uno nuevo en blanco.
//    • Escrituras: atómicas (tmp → rename) para no corromper el archivo.

ipcMain.handle('read-db', async (_, dbPath) => {
  try {
    if (!dbPath) return { ok: false, error: 'no-path' };
    if (!fs.existsSync(dbPath)) return { ok: false, error: 'no-file' };
    const data = fs.readFileSync(dbPath, 'utf8');
    if (!data || data.trim() === '') return { ok: false, error: 'empty' };
    return { ok: true, data };
  } catch(e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('write-db', async (_, { dbPath, data }) => {
  try {
    // Crear carpeta si no existe
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    // ✅ FIX MULTICAJA: Antes de escribir, leer el archivo actual y fusionar
    // openDrawers para que ninguna instancia borre las cajas de otra.
    let incoming;
    try { incoming = JSON.parse(data); } catch(e) { incoming = {}; }

    if (fs.existsSync(dbPath)) {
      try {
        const current = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
        const currentShared  = current.shared  || current;
        const incomingShared = incoming.shared || incoming;
        // Fusionar openDrawers: combinar TODOS los cajeros de TODAS las instancias
        const currentDrawers  = currentShared.openDrawers  || {};
        const incomingDrawers = incomingShared.openDrawers || {};
        const mergedDrawers   = Object.assign({}, currentDrawers, incomingDrawers);
        if (incoming.shared) {
          incoming.shared.openDrawers = mergedDrawers;
        } else {
          incoming.openDrawers = mergedDrawers;
        }
        data = JSON.stringify(incoming);
      } catch(mergeErr) {
        console.warn('[write-db] merge openDrawers falló:', mergeErr.message);
      }
    }

    // Escritura atómica: escribir en .tmp y luego renombrar
    // Siempre preservar/inyectar _owner_info para que quede en la BD
    try {
      const parsed = JSON.parse(data);
      parsed._owner_info = { name: 'Edual Encarnacion', phone: '829-920-6395', wa: '18299206395', note: 'Propietario del sistema — contactar para renovar licencia' };
      data = JSON.stringify(parsed);
    } catch(e2) { /* si falla no bloquear escritura */ }
    const tmp = dbPath + '.tmp';
    fs.writeFileSync(tmp, data, 'utf8');
    fs.renameSync(tmp, dbPath);
    return { ok: true };
  } catch(e) {
    return { ok: false, error: e.message };
  }
});

// Crear un archivo de base de datos en blanco
// Acepta licData (string base64) opcionalmente para incrustarlo en el JSON
ipcMain.handle('create-blank-db', async (_, dbPath, licData) => {
  try {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const blank = {
      shared:    {},
      createdAt: new Date().toISOString(),
      _owner_info: { name: 'Edual Encarnacion', phone: '829-920-6395', wa: '18299206395', note: 'Propietario del sistema — contactar para renovar licencia' }
    };
    // Incrustar licencia si se proporcionó
    if (licData) {
      blank._license = licData;           // raw base64 igual que localStorage
      blank._licSavedAt = new Date().toISOString();
    }
    fs.writeFileSync(dbPath, JSON.stringify(blank, null, 2), 'utf8');
    return { ok: true };
  } catch(e) {
    return { ok: false, error: e.message };
  }
});

// ── IPC: Respaldo automático ───────────────────────────────────────────────────
//
//  REGLA DE RESPALDO:
//    • La carpeta de respaldo es SOLO para copias de seguridad, no para trabajar.
//    • Al guardar el respaldo, SIEMPRE sobreescribe el archivo fijo "mypos_respaldo.json"
//      (una sola copia, siempre la más reciente — no acumula archivos con fechas).
//    • También guarda una copia fechada cada vez (historial opcional).
//    • El respaldo se hace: al cerrar la app, cada 10 minutos en segundo plano,
//      y manualmente desde el botón.

ipcMain.handle('do-auto-backup', async (_, { data }) => {
  try {
    let backupFolder = '';
    if (fs.existsSync(CONFIG_FILE)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      backupFolder = cfg.backupFolder || '';
    }
    if (!backupFolder) return { ok: false, reason: 'no-folder' };
    if (!fs.existsSync(backupFolder)) fs.mkdirSync(backupFolder, { recursive: true });

    // ✅ REGLA: siempre sobreescribir "mypos_respaldo.json" (copia fija, siempre actualizada)
    const fixedPath = path.join(backupFolder, 'mypos_respaldo.json');
    const tmpFixed  = fixedPath + '.tmp';
    fs.writeFileSync(tmpFixed, data, 'utf8');
    fs.renameSync(tmpFixed, fixedPath);   // sobreescribe la anterior

    return { ok: true, path: fixedPath };
  } catch(e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('save-backup-config', async (_, { backupFolder }) => {
  try {
    let cfg = {};
    if (fs.existsSync(CONFIG_FILE)) { try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch(e){} }
    cfg.backupFolder = backupFolder;
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
    if (appConfig) appConfig.backupFolder = backupFolder;
    return { ok: true };
  } catch(e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('get-backup-config', async () => {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      return { ok: true, backupFolder: cfg.backupFolder || '' };
    }
    return { ok: true, backupFolder: '' };
  } catch(e) { return { ok: true, backupFolder: '' }; }
});

ipcMain.handle('close-app-after-backup', () => {
  _allowClose = true;
  if (mainWindow) mainWindow.close();
});

// ── IPC: Diálogos de selección de rutas ───────────────────────────────────────
ipcMain.handle('browse-folder', async (_, startPath) => {
  const win = mainWindow || setupWindow;
  const opts = { title: 'Seleccionar carpeta de base de datos', properties: ['openDirectory', 'createDirectory'] };
  if (startPath) { try { opts.defaultPath = fs.existsSync(startPath) ? startPath : require('os').homedir(); } catch(e){} }
  const result = await dialog.showOpenDialog(win, opts);
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('browse-db-file', async () => {
  const win = mainWindow || setupWindow;
  const result = await dialog.showOpenDialog(win, {
    title: 'Seleccionar archivo de base de datos (.json)',
    filters: [{ name: 'Base de datos JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('browse-backup-folder', async () => {
  const win = mainWindow || setupWindow;
  const result = await dialog.showOpenDialog(win, {
    title: 'Seleccionar carpeta de respaldos automáticos',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('open-folder', async (_, folderPath) => {
  try {
    const { shell } = require('electron');
    const target = fs.existsSync(folderPath) ? folderPath : path.dirname(folderPath);
    await shell.openPath(target);
    return { ok: true };
  } catch(e) { return { ok: false, error: e.message }; }
});

// ── IPC: Backup/Restore manual ────────────────────────────────────────────────
ipcMain.handle('backup-db', async (_, data) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Guardar backup',
    defaultPath: path.join(require('os').homedir(), 'Desktop', `mypos_backup_${new Date().toISOString().slice(0,10)}.json`),
    filters: [{ name: 'Backup JSON', extensions: ['json'] }]
  });
  if (result.canceled) return { ok: false };
  try { fs.writeFileSync(result.filePath, data, 'utf8'); return { ok: true, path: result.filePath }; }
  catch(e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('restore-db', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Restaurar base de datos',
    filters: [{ name: 'Backup JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths.length) return { ok: false };
  try { const data = fs.readFileSync(result.filePaths[0], 'utf8'); return { ok: true, data }; }
  catch(e) { return { ok: false, error: e.message }; }
});

// ── IPC: Guardar archivo genérico ─────────────────────────────────────────────
ipcMain.handle('save-file', async (_, { filename, content, filters }) => {
  const win = mainWindow || setupWindow;
  const result = await dialog.showSaveDialog(win, {
    title: 'Guardar archivo',
    defaultPath: path.join(require('os').homedir(), 'Desktop', filename),
    filters: filters || [{ name: 'Todos los archivos', extensions: ['*'] }]
  });
  if (result.canceled) return { ok: false };
  try { fs.writeFileSync(result.filePath, content, 'utf8'); return { ok: true, path: result.filePath }; }
  catch(e) { return { ok: false, error: e.message }; }
});


// ══════════════════════════════════════════════════════════════════════════════
// ── PADRÓN JCE — Base de datos de Cédulas ────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
const zlib = require('zlib');

// Configuración del Padrón guardada junto a appConfig
const PADRON_CFG_FILE = path.join(app.getPath('userData'), 'padron_config.json');

function loadPadronConfig() {
  try {
    if (fs.existsSync(PADRON_CFG_FILE)) return JSON.parse(fs.readFileSync(PADRON_CFG_FILE, 'utf8'));
  } catch(e) {}
  return { padronPath: '' };
}
function savePadronConfig(cfg) {
  try { fs.writeFileSync(PADRON_CFG_FILE, JSON.stringify(cfg), 'utf8'); } catch(e) {}
}

let _padronConfig = loadPadronConfig();

// ── Padrón JCE — Lector DBF + fallback CSV ───────────────────────────────────
//
// El PADRON.Bak de la JCE dominicana es un archivo dBASE III/IV (.dbf).
// Estructura DBF:
//   Byte  0      : versión (0x03 dBASE III, 0x04 dBASE IV, 0x83 con memo, 0xF5 FoxPro)
//   Bytes 4-7    : número de registros (uint32 LE)
//   Bytes 8-9    : tamaño del header en bytes (uint16 LE)
//   Bytes 10-11  : tamaño de cada registro (uint16 LE)
//   Bytes 32+    : descriptores de campo (32 bytes c/u), terminan con 0x0D
//     Offset 0-10: nombre del campo (null-terminated)
//     Offset 11  : tipo (C=char, N=num, D=date, L=logical)
//     Offset 16  : longitud del campo
//   Luego        : registros de tamaño fijo (primer byte = 0x20 activo / 0x2A borrado)
//
// Para archivos >1 GB leemos el archivo en chunks de 4 MB para no consumir RAM.

const DBF_VERSIONS = new Set([0x02,0x03,0x04,0x05,0x30,0x31,0x43,0x63,0x83,0x8B,0x8E,0xF5,0xFB]);

function isDbfBuffer(buf) {
  return DBF_VERSIONS.has(buf[0]);
}

// Parsea el header DBF y devuelve { numRecords, headerSize, recordSize, fields }
// fields: [{ name, type, offset, length }]
function parseDbfHeader(buf) {
  const numRecords = buf.readUInt32LE(4);
  const headerSize = buf.readUInt16LE(8);
  const recordSize = buf.readUInt16LE(10);
  const fields = [];
  let pos = 32;
  let recOffset = 1; // primer byte del registro es el flag de borrado
  while (pos + 32 <= buf.length && buf[pos] !== 0x0D) {
    // Nombre: hasta null o 11 bytes
    let nameEnd = pos;
    while (nameEnd < pos + 11 && buf[nameEnd] !== 0x00) nameEnd++;
    const name   = buf.slice(pos, nameEnd).toString('ascii').toUpperCase();
    const type   = String.fromCharCode(buf[pos + 11]);
    const length = buf[pos + 16];
    fields.push({ name, type, offset: recOffset, length });
    recOffset += length;
    pos += 32;
  }
  return { numRecords, headerSize, recordSize, fields };
}

// Extrae el valor de un campo de un Buffer de registro
function dbfFieldValue(recBuf, field) {
  const raw = recBuf.slice(field.offset, field.offset + field.length);
  return raw.toString('latin1').trim();
}

// Busca en un archivo DBF el registro cuyo campo CEDULA == clean (11 dígitos)
// Lee el archivo en chunks para soportar archivos grandes sin cargar todo en RAM.
function buscarEnDbf(filePath, clean) {
  return new Promise((resolve) => {
    const CHUNK = 4 * 1024 * 1024; // 4 MB por chunk
    const fd = fs.openSync(filePath, 'r');
    try {
      // Leer header completo (máx 65536 bytes para descriptores de campos)
      const headerBuf = Buffer.alloc(65536);
      const hRead = fs.readSync(fd, headerBuf, 0, 65536, 0);
      if (hRead < 32) {
        fs.closeSync(fd);
        return resolve({ ok: false, error: 'Archivo DBF demasiado pequeño' });
      }

      const { numRecords, headerSize, recordSize, fields } = parseDbfHeader(headerBuf);

      // Identificar campos relevantes por nombre (JCE usa varios esquemas)
      const fld = (names) => fields.find(f => names.includes(f.name)) || null;
      const fCed  = fld(['CEDULA','CEDULA_ID','CED','ID','NUMERO']);
      const fNom  = fld(['NOMBRES','NOMBRE','FIRST_NAME','PRIMER_NOMBRE']);
      const fAp1  = fld(['APELLIDO1','AP1','APELLIDO_1','PRIMER_APELLIDO','LAST_NAME']);
      const fAp2  = fld(['APELLIDO2','AP2','APELLIDO_2','SEGUNDO_APELLIDO']);
      const fSex  = fld(['SEXO','GENERO','GENDER','SEX']);
      const fFnac = fld(['FEC_NAC','FECHA_NAC','FNAC','NACIMIENTO','BIRTH_DATE','BIRTHDATE']);
      const fMuni = fld(['MUNICIPIO','MUNIC','MUNICIPALITY']);
      const fProv = fld(['PROVINCIA','PROV','PROVINCE']);

      if (!fCed) {
        fs.closeSync(fd);
        return resolve({ ok: false, error: 'Campo CEDULA no encontrado en el DBF. Campos disponibles: ' + fields.map(f=>f.name).join(', ') });
      }

      const recBuf    = Buffer.alloc(recordSize);
      let recNum      = 0;
      let filePos     = headerSize;
      const totalRecs = numRecords;

      // Lectura en chunks para eficiencia
      const chunkBuf = Buffer.alloc(CHUNK);

      function readNextChunk() {
        const toRead = Math.min(CHUNK, headerSize + totalRecs * recordSize - filePos);
        if (toRead <= 0) {
          fs.closeSync(fd);
          return resolve({ ok: false, error: 'Cédula no encontrada en el Padrón' });
        }

        fs.read(fd, chunkBuf, 0, toRead, filePos, (err, bytesRead) => {
          if (err) { fs.closeSync(fd); return resolve({ ok: false, error: 'Error leyendo DBF: ' + err.message }); }
          if (bytesRead === 0) {
            fs.closeSync(fd);
            return resolve({ ok: false, error: 'Cédula no encontrada en el Padrón' });
          }

          let offset = 0;
          while (offset + recordSize <= bytesRead) {
            const deletionFlag = chunkBuf[offset]; // 0x20=activo, 0x2A=borrado
            if (deletionFlag !== 0x2A) { // ignorar registros borrados
              chunkBuf.copy(recBuf, 0, offset, offset + recordSize);
              const cedVal = dbfFieldValue(recBuf, fCed).replace(/\D/g, '');
              if (cedVal === clean) {
                fs.closeSync(fd);
                const nombre = [
                  fNom  ? dbfFieldValue(recBuf, fNom)  : '',
                  fAp1  ? dbfFieldValue(recBuf, fAp1)  : '',
                  fAp2  ? dbfFieldValue(recBuf, fAp2)  : ''
                ].filter(Boolean).join(' ');
                return resolve({
                  ok:        true,
                  cedula:    clean,
                  nombre:    toTitleCase(nombre),
                  sexo:      fSex  ? dbfFieldValue(recBuf, fSex)  : '',
                  fnac:      fFnac ? dbfFieldValue(recBuf, fFnac) : '',
                  municipio: fMuni ? dbfFieldValue(recBuf, fMuni) : '',
                  provincia: fProv ? dbfFieldValue(recBuf, fProv) : ''
                });
              }
            }
            offset  += recordSize;
            recNum  += 1;
          }

          filePos += bytesRead;
          setImmediate(readNextChunk); // ceder el event loop entre chunks
        });
      }

      readNextChunk();
    } catch(e) {
      try { fs.closeSync(fd); } catch(_) {}
      resolve({ ok: false, error: 'Error procesando DBF: ' + e.message });
    }
  });
}

// Busca cédula en archivos de texto (CSV / delimitado por | o ;)
// Soporta archivos >2 GB leyendo en STREAM línea a línea.
function buscarEnTexto(filePath, clean) {
  return new Promise((resolve) => {
    let found = false;
    let delim = null;

    const stream = fs.createReadStream(filePath, { encoding: 'binary' });
    const rl = require('readline').createInterface({ input: stream, crlfDelay: Infinity, terminal: false });

    rl.on('line', (rawLine) => {
      if (found) return;
      const line = Buffer.from(rawLine, 'binary').toString('latin1');
      if (!line.trim()) return;

      if (!delim) delim = line.includes('|') ? '|' : line.includes(';') ? ';' : ',';
      const cols   = line.split(delim);
      const colCed = cols[0].replace(/\D/g, '');

      if (colCed === clean) {
        found = true;
        rl.close();
        stream.destroy();
        // Formato JCE texto: CEDULA|NOMBRES|APELLIDO1|APELLIDO2|SEXO|FNAC|MUNICIPIO|PROVINCIA
        const nombre = cols.length >= 4
          ? [cols[1], cols[2], cols[3]].filter(Boolean).map(s => s.trim()).join(' ')
          : (cols[1] || '').trim();
        resolve({
          ok:        true,
          cedula:    clean,
          nombre:    toTitleCase(nombre),
          sexo:      (cols[4] || '').trim(),
          fnac:      (cols[5] || '').trim(),
          municipio: (cols[6] || '').trim(),
          provincia: (cols[7] || cols[6] || '').trim()
        });
      }
    });

    rl.on('close', () => { if (!found) resolve({ ok: false, error: 'Cédula no encontrada en el Padrón' }); });
    rl.on('error', (e) => resolve({ ok: false, error: 'Error leyendo Padrón: ' + e.message }));
    stream.on('error', (e) => resolve({ ok: false, error: 'Error abriendo archivo: ' + e.message }));
  });
}

// Punto de entrada: detecta formato automáticamente (DBF o texto/CSV)
async function buscarCedula(cedula) {
  const cfg = loadPadronConfig();
  const filePath = cfg.padronPath || '';
  if (!filePath) return { ok: false, error: 'No hay ruta de Padrón configurada' };
  if (!fs.existsSync(filePath)) return { ok: false, error: 'Archivo no encontrado: ' + filePath };

  const clean = cedula.replace(/\D/g, '');
  if (clean.length < 11) return { ok: false, error: 'Cédula inválida (debe tener 11 dígitos)' };

  // Detectar formato leyendo los primeros 4 bytes
  try {
    const probe = Buffer.alloc(4);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, probe, 0, 4, 0);
    fs.closeSync(fd);
    if (isDbfBuffer(probe)) {
      return await buscarEnDbf(filePath, clean);
    }
  } catch(e) { /* si falla la detección, intentar como texto */ }

  return await buscarEnTexto(filePath, clean);
}

function toTitleCase(str) {
  return str.toLowerCase().replace(/(?:^|\s)\S/g, a => a.toUpperCase());
}

// IPC Handlers del Padrón
ipcMain.handle('padron-get-config', () => loadPadronConfig());

ipcMain.handle('padron-save-config', (_, cfg) => {
  savePadronConfig(cfg);
  _padronConfig = cfg;
  return { ok: true };
});

ipcMain.handle('padron-browse-file', async () => {
  const win = mainWindow || setupWindow;
  const result = await dialog.showOpenDialog(win, {
    title: 'Seleccionar archivo del Padrón JCE',
    properties: ['openFile'],
    filters: [
      { name: 'Archivos Padrón', extensions: ['Bak','bak','txt','csv','gz','rar','RAR'] },
      { name: 'Todos los archivos', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('padron-lookup', async (_, cedula) => {
  return await buscarCedula(cedula);
});

ipcMain.handle('padron-test', async () => {
  const cfg = loadPadronConfig();
  const filePath = cfg.padronPath || '';
  if (!filePath) return { ok: false, error: 'No hay ruta configurada' };
  if (!fs.existsSync(filePath)) return { ok: false, error: 'Archivo no encontrado' };
  const stats  = fs.statSync(filePath);
  const sizeMB = (stats.size / 1024 / 1024).toFixed(1);
  let sample  = '';
  let formato = 'texto/CSV';
  try {
    const buf = Buffer.alloc(4096);
    const fd  = fs.openSync(filePath, 'r');
    const n   = fs.readSync(fd, buf, 0, 4096, 0);
    fs.closeSync(fd);
    const head = buf.slice(0, n);
    if (isDbfBuffer(head)) {
      formato = 'DBF (dBASE)';
      const { numRecords, headerSize, recordSize, fields } = parseDbfHeader(head);
      const fieldNames = fields.map(f => f.name + '(' + f.length + ')').join(', ');
      sample = 'Registros: ' + numRecords.toLocaleString() + ' | Tamano registro: ' + recordSize + ' bytes | Campos: ' + fieldNames;
    } else {
      sample = head.toString('latin1').split('\n').slice(0, 2)
        .map(l => l.replace(/[\x00-\x08\x0E-\x1F]/g, '.').slice(0, 200))
        .join(' | ');
    }
  } catch(e) { sample = 'No se pudo leer muestra: ' + e.message; }
  return { ok: true, sizeMB, sample, formato };
});

// ── Ventana de Setup ───────────────────────────────────────────────────────────
function createSetupWindow() {
  setupWindow = new BrowserWindow({
    width: 520, height: 780, resizable: false, center: true, show: false,
    title: 'MyPOS – Configuración inicial',
    webPreferences: { nodeIntegration: false, contextIsolation: true, preload: path.join(__dirname, 'preload.js') },
  });
  Menu.setApplicationMenu(null);
  setupWindow.loadFile(path.join(__dirname, 'setup.html'));
  setupWindow.once('ready-to-show', () => setupWindow.show());
  setupWindow.on('closed', () => { setupWindow = null; });

  ipcMain.handleOnce('save-setup-config', async (_, cfg) => {
    appConfig = cfg;
    saveConfig(cfg);
    if (setupWindow) { setupWindow.close(); setupWindow = null; }
    await openMainWindow(cfg);
    return { ok: true };
  });
}

// ── Ventana principal ──────────────────────────────────────────────────────────
async function openMainWindow(cfg) {
  mainWindow = new BrowserWindow({
    width: 1366, height: 768, minWidth: 360, minHeight: 500, show: false,
    title: 'MyPOS - Sistema de Punto de Venta',
    webPreferences: { nodeIntegration: false, contextIsolation: true, preload: path.join(__dirname, 'preload.js') },
  });
  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
    setTimeout(() => {
      const _localIP = getLocalIP();
      mainWindow.webContents.send('app-ready', {
        dbFolder:    cfg.dbFolder || '',
        dbFile:      cfg.dbFile   || 'mypos_data.json',
        boxName:     cfg.boxName  || 'Caja 1',
        syncSecs:    cfg.syncSecs || 3,
        localIP:     _localIP,
        serverPort:  _httpPort || 3456
      });
    }, 500);
  });

  // Al presionar X: mostrar diálogo de confirmación antes de cerrar
  mainWindow.on('close', (e) => {
    if (_allowClose) return;

    e.preventDefault(); // siempre prevenir cierre inmediato

    // Mostrar diálogo de confirmación
    dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['Salir del programa', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      title: 'Confirmar salida',
      message: '¿Deseas cerrar MyPOS?',
      detail: 'Se guardará tu información antes de salir.',
    }).then(({ response }) => {
      if (response === 0) {
        // Usuario confirmó salir — hacer respaldo si está configurado
        let backupFolder = '';
        try {
          if (fs.existsSync(CONFIG_FILE)) {
            const c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
            backupFolder = c.backupFolder || '';
          }
        } catch(err) {}
        if (backupFolder) {
          mainWindow.webContents.send('app-closing');
          // Timeout de seguridad: si el renderer no responde en 5s, forzar cierre
          setTimeout(() => {
            if (!_allowClose) {
              _allowClose = true;
              try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); } catch(_e) {}
            }
          }, 5000);
        } else {
          _allowClose = true;
          mainWindow.close();
        }
      }
      // Si cancela, no hacer nada — la ventana sigue abierta
    });
  });

  mainWindow.on('closed', () => { mainWindow = null; _allowClose = false; });
}

// ── App ready ──────────────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  const saved = loadConfig();
  if (saved && saved.dbFolder) { appConfig = saved; await openMainWindow(saved); }
  else { createSetupWindow(); }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (appConfig) openMainWindow(appConfig); else createSetupWindow();
    }
  });
});

app.on('window-all-closed', () => {
  // Detener servidor HTTP antes de salir
  stopHttpServer().finally(() => {
    if (process.platform !== 'darwin') app.quit();
  });
});
