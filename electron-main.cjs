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

function readSavedUpdateFeedUrl() {
  try {
    const dbPath = path.join(app.getPath('userData'), 'aiteam.db');
    if (!fs.existsSync(dbPath)) return '';
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db
      .prepare('SELECT update_feed_url FROM platform_settings WHERE id = 1')
      .get();
    db.close();
    return row && typeof row.update_feed_url === 'string'
      ? row.update_feed_url.trim()
      : '';
  } catch {
    return '';
  }
}

function applyFeedOverride(explicitFeedUrl) {
  if (!autoUpdater) return;
  const raw = (explicitFeedUrl || readSavedUpdateFeedUrl() || '').trim();
  if (!raw) return;

  const shortMatch = raw.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?$/);
  if (shortMatch) {
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: shortMatch[1],
      repo: shortMatch[2],
    });
    return;
  }

  try {
    const parsed = new URL(raw);
    if (parsed.hostname.toLowerCase() === 'github.com') {
      const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length >= 2) {
        autoUpdater.setFeedURL({
          provider: 'github',
          owner: parts[0],
          repo: parts[1].replace(/\.git$/i, ''),
        });
      }
      return;
    }
    if (parsed.protocol === 'https:') {
      autoUpdater.setFeedURL({
        provider: 'generic',
        url: raw.replace(/\/version\.json$/i, '').replace(/\/+$/, ''),
      });
    }
  } catch {
    // ignore invalid feed string and keep built-in publish config
  }
}

function formatUpdaterError(err) {
  const msg = err && err.message ? String(err.message) : 'تعذر التحقق من التحديثات.';
  if (msg.includes('latest.yml')) {
    return 'ملف latest.yml غير موجود في آخر Release على GitHub. يجب نشر الإصدار عبر Tag يبدأ بحرف v (مثل v1.0.1) أو تشغيل GitHub Actions مع خيار النشر ليتم رفع ملف latest.yml بجانب ملف .exe تلقائياً.';
  }
  if (msg.includes('404') || msg.includes('releases.atom')) {
    return 'تعذر الوصول إلى صفحة التحديثات على GitHub (خطأ 404). تأكد أن: 1) مستودع GitHub عام (Public) وليس خاصاً (Private)، 2) اسم المستودع مكتوب بدقة في «مصدر التحديثات» (مثل owner/AITeam)، 3) يوجد Release منشور على GitHub يحتوي على ملف .exe وملف latest.yml.';
  }
  return msg;
}

function setupAutoUpdater() {
  if (!autoUpdater || !app.isPackaged) return;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  applyFeedOverride();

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
      message: formatUpdaterError(err),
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
      applyFeedOverride();
      autoUpdater.checkForUpdates().catch(() => {});
    }, 2500);
  }
}

ipcMain.handle('aiteam:check-updates', async (_event, feedUrl) => {
  if (!autoUpdater || !app.isPackaged) {
    return { supported: false };
  }
  try {
    applyFeedOverride(typeof feedUrl === 'string' ? feedUrl : undefined);
    await autoUpdater.checkForUpdates();
    return { supported: true, ok: true };
  } catch (err) {
    return {
      supported: true,
      ok: false,
      error: formatUpdaterError(err),
    };
  }
});

ipcMain.handle('aiteam:download-update', async () => {
  if (!autoUpdater || !app.isPackaged) return { ok: false };
  try {
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatUpdaterError(err) };
  }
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
