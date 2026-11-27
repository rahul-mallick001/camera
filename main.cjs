const { app, BrowserWindow, ipcMain } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const isDev = process.env.NODE_ENV === 'development';

const CSC_CANDIDATES = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];

let compiledExePromise = null;

async function ensureCameraHostBinary() {
  if (process.platform !== 'win32') return null;
  if (compiledExePromise) return compiledExePromise;

  compiledExePromise = (async () => {
    const csPath = path.join(__dirname, 'server', 'winCameraHost.cs');
    if (!fs.existsSync(csPath)) return null;

    const cacheDir = path.join(os.tmpdir(), 'stereoscope-control-bridge');
    fs.mkdirSync(cacheDir, { recursive: true });
    const exePath = path.join(cacheDir, 'winCameraHost.exe');

    const csStat = fs.statSync(csPath);
    if (fs.existsSync(exePath)) {
      const exeStat = fs.statSync(exePath);
      if (exeStat.mtimeMs >= csStat.mtimeMs && exeStat.size > 0) {
        return exePath;
      }
    }

    const cscPath = CSC_CANDIDATES.find((c) => fs.existsSync(c));
    if (!cscPath) return null;

    try {
      await execFileAsync(cscPath, ['/nologo', '/optimize+', `/out:${exePath}`, csPath], {
        windowsHide: true,
        timeout: 15000,
      });
      return fs.existsSync(exePath) ? exePath : null;
    } catch (err) {
      console.error('[Electron CameraBridge] Compile failed:', err);
      compiledExePromise = null;
      return null;
    }
  })();

  return compiledExePromise;
}

async function runCameraHost(args) {
  const exe = await ensureCameraHostBinary();
  if (!exe) return { ok: false, error: 'Native Windows UVC/KS bridge unavailable' };
  const { stdout } = await execFileAsync(exe, args, {
    windowsHide: true,
    timeout: 8000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim());
}

function registerCameraIpc() {
  ipcMain.handle('camera:devices', async () => {
    if (process.platform !== 'win32') {
      return { platform: process.platform, bridgeAvailable: false, devices: [] };
    }
    try {
      const res = await runCameraHost(['list']);
      return {
        platform: process.platform,
        bridgeAvailable: Boolean(res && res.ok),
        devices: Array.isArray(res && res.devices) ? res.devices : [],
      };
    } catch {
      return { platform: process.platform, bridgeAvailable: false, devices: [] };
    }
  });

  ipcMain.handle('camera:control', async (_event, params) => {
    const { target, domain, property, value, isAuto } = params || {};
    return runCameraHost([
      'set',
      String(target || ''),
      domain === 'cameracontrol' ? 'cameracontrol' : 'procamp',
      String(property || ''),
      String(Math.round(Number(value) || 0)),
      isAuto ? 'true' : 'false',
    ]);
  });

  ipcMain.handle('camera:reset', async (_event, params) => {
    const { target } = params || {};
    return runCameraHost(['reset', String(target || '')]);
  });

  ipcMain.handle('camera:xu', async (_event, params) => {
    const { devicePath, mode, guid, nodeId, cs, hexPayload } = params || {};
    const args = [
      'xu',
      String(devicePath || ''),
      mode === 'set' ? 'set' : 'get',
      String(typeof nodeId === 'number' ? nodeId : 4),
      String(typeof cs === 'number' ? cs : 4),
      String(guid || ''),
    ];
    if (hexPayload) args.push(String(hexPayload));
    return runCameraHost(args);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
    title: 'StereoScope Control',
    backgroundColor: '#E4E3E0',
  });

  if (isDev) {
    win.loadURL('http://localhost:3000');
  } else {
    win.loadFile(path.join(__dirname, 'dist/index.html'));
  }

  ipcMain.on('quit-app', () => {
    app.quit();
  });

  if (isDev) {
    win.webContents.openDevTools();
  }
}

app.whenReady().then(() => {
  ensureCameraHostBinary().catch(() => {});
  registerCameraIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
