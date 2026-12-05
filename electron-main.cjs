const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

let serverProcess = null;
let mainWindow = null;
let autoUpdater = null;
let activePort = 3000;

try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  autoUpdater = null;
}

function sendUpdateEvent(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('aiteam:update-event', payload);
  }
}

function waitForServerReady(url, retries = 60) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const probe = () => {
      attempts++;
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (attempts < retries) {
          setTimeout(probe, 250);
        } else {
          reject(new Error('Server health check failed'));
        }
      });
      req.on('error', () => {
        if (attempts < retries) {
          setTimeout(probe, 250);
        } else {
          reject(new Error('Server failed to start'));
        }
      });
    };
    probe();
  });
}

function findAvailablePort(preferredPort = 3000) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on('error', reject);
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferredPort, '127.0.0.1', () => {
      server.close(() => resolve(preferredPort));
    });
  });
}

function startBackendServer(port) {
  const userDataDir = app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });

  const unpackedDir = __dirname.replace(/app\.asar([\\/]|$)/, 'app.asar.unpacked$1');
  const bundledServerUnpacked = path.join(unpackedDir, 'dist-server', 'server.mjs');
  const bundledServerLocal = path.join(__dirname, 'dist-server', 'server.mjs');
  const useUnpacked = unpackedDir !== __dirname && fs.existsSync(bundledServerUnpacked);
  const bundledServer = useUnpacked ? bundledServerUnpacked : bundledServerLocal;
  const appAssetsDir = useUnpacked ? unpackedDir : __dirname;
  const useBundled = fs.existsSync(bundledServer);

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    AITEAM_DATA_DIR: userDataDir,
    AITEAM_APP_DIR: appAssetsDir,
  };

  if (useBundled) {
    // Runs inside Electron's embedded Node.js runtime — zero external Node.js needed
    serverProcess = spawn(process.execPath, [bundledServer], {
      cwd: userDataDir,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'pipe',
    });
  } else {
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    serverProcess = spawn(npxCmd, ['tsx', path.join(__dirname, 'server.ts')], {
      cwd: __dirname,
      env,
      stdio: 'pipe',
    });
  }

  serverProcess.stderr?.on('data', (chunk) => {
    console.error('[AITeam Server]', chunk.toString());
  });
}

function setupAutoUpdater() {
  if (!autoUpdater || !app.isPackaged) return;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => {
    sendUpdateEvent({
      type: 'available',
      version: info.version,
      releaseNotes:
        typeof info.releaseNotes === 'string'
          ? info.releaseNotes
          : 'يتوفر إصدار جديد من AITeam.',
    });
  });

  autoUpdater.on('update-not-available', () => {
    sendUpdateEvent({ type: 'up-to-date', version: app.getVersion() });
  });

  autoUpdater.on('download-progress', (progress) => {
    sendUpdateEvent({
      type: 'progress',
      percent: Math.round(progress.percent || 0),
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    sendUpdateEvent({
      type: 'downloaded',
      version: info.version,
    });
  });

  autoUpdater.on('error', (err) => {
    sendUpdateEvent({
      type: 'error',
      message: err?.message || 'تعذر التحقق من التحديثات.',
    });
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'AITeam — منصة فريق الذكاء الاصطناعي',
    backgroundColor: '#0B0F17',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  await waitForServerReady(`http://127.0.0.1:${activePort}/api/health`);
  await mainWindow.loadURL(`http://127.0.0.1:${activePort}`);

  if (autoUpdater && app.isPackaged) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 2500);
  }
}

ipcMain.handle('aiteam:check-updates', async () => {
  if (!autoUpdater || !app.isPackaged) {
    return { supported: false };
  }
  await autoUpdater.checkForUpdates();
  return { supported: true };
});

ipcMain.handle('aiteam:download-update', async () => {
  if (!autoUpdater || !app.isPackaged) return { ok: false };
  await autoUpdater.downloadUpdate();
  return { ok: true };
});

ipcMain.handle('aiteam:restart-and-install', () => {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
  if (autoUpdater && app.isPackaged) {
    autoUpdater.quitAndInstall(false, true);
  } else {
    app.relaunch();
    app.exit(0);
  }
});

app.whenReady().then(async () => {
  activePort = await findAvailablePort(3000);
  startBackendServer(activePort);
  setupAutoUpdater();
  await createWindow();
});

app.on('window-all-closed', () => {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
