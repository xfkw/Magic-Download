// Electron main process: Magic Download (魔法下载器) v1.4 desktop shell.
'use strict';

const { app, BrowserWindow, Tray, Menu, shell, nativeImage, nativeTheme, ipcMain, dialog, clipboard } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SERVER_JS = path.join(ROOT, 'src', 'index.js');
const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const ICON_PATH = path.join(ROOT, IS_MAC ? 'public/icon.png' : 'app.ico');
const AUTH_TOKEN = crypto.randomBytes(24).toString('hex');

let mainWindow = null;
let tray = null;
let serverProc = null;
let browserHelperServer = null;
let browserHelperUrl = '';
let logStream = null;
let quitting = false;
let activePort = 3001;
let currentDataDir = '';
let currentThemePref = 'dark';
let currentTheme = 'dark';
let currentGlassOpacity = 78;
let currentLanguage = 'zh-CN';
let startupDone = false;

const MAIN_I18N = {
  'zh-CN': {
    title: '魔法下载器 · Magic Download',
    sub: 'Magic Download · 免费多线程视频下载工具',
    starting: '正在启动本地下载服务，请稍候…',
    retrying: '正在连接本地服务（第 {n} 次重试）…',
    timedOut: '本地下载服务启动超时或连接失败（{err}）',
    crashMsg: '界面渲染异常，请点击下方按钮重新加载',
    reload: '重新加载',
    showWindow: '显示主窗口',
    openDownloads: '打开下载目录',
    quit: '退出',
    pickFolder: '选择下载目录',
  },
  en: {
    title: 'Magic Download',
    sub: 'Magic Download · Free Multi-thread Video Downloader',
    starting: 'Starting local download service, please wait…',
    retrying: 'Connecting to local service (attempt {n})…',
    timedOut: 'Local download service timed out or failed ({err})',
    crashMsg: 'Renderer crashed, please click below to reload',
    reload: 'Reload',
    showWindow: 'Show Main Window',
    openDownloads: 'Open Downloads Folder',
    quit: 'Quit',
    pickFolder: 'Select Downloads Folder',
  },
  ko: {
    title: '매직 다운로더 · Magic Download',
    sub: 'Magic Download · 무료 멀티스레드 동영상 다운로더',
    starting: '로컬 다운로드 서비스를 시작하는 중입니다…',
    retrying: '로컬 서비스에 연결 중 ({n}회 재시도)…',
    timedOut: '로컬 다운로드 서비스 연결 시간 초과 ({err})',
    crashMsg: '화면 렌더링 오류가 발생했습니다. 다시 로드하세요',
    reload: '다시 로드',
    showWindow: '메인 창 보기',
    openDownloads: '다운로드 폴더 열기',
    quit: '종료',
    pickFolder: '다운로드 폴더 선택',
  },
  ja: {
    title: 'マジックダウンローダー · Magic Download',
    sub: 'Magic Download · 無料マルチスレッド動画ダウンローダー',
    starting: 'ローカルダウンロードサービスを起動中…',
    retrying: 'ローカルサービスに接続中（{n} 回目）…',
    timedOut: 'ローカルサービスの起動または接続に失敗しました（{err}）',
    crashMsg: '画面の描画エラーが発生しました。再読み込みしてください',
    reload: '再読み込み',
    showWindow: 'メインウィンドウを表示',
    openDownloads: 'ダウンロードフォルダを開く',
    quit: '終了',
    pickFolder: 'ダウンロード先フォルダを選択',
  },
};

function mt(key, vars) {
  const dict = MAIN_I18N[currentLanguage] || MAIN_I18N['zh-CN'];
  let s = dict[key] || MAIN_I18N['zh-CN'][key] || key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return s;
}
let loadFailed = false;
let loadRetries = 0;
let retryTimer = null;
let crashRetries = 0;

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => {
      srv.close(() => resolve(true));
    });
  });
}

async function findAvailablePort(start = 3001, end = 3050) {
  for (let p = start; p <= end; p++) {
    if (await isPortFree(p)) return p;
  }
  return start;
}

function getDataDir() {
  const dir = app.getPath('userData');
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  try {
    const legacyDir = path.join(app.getPath('appData'), '叮咚下载器');
    if (
      path.resolve(legacyDir) !== path.resolve(dir) &&
      fs.existsSync(legacyDir) &&
      !fs.existsSync(path.join(dir, 'settings.json')) &&
      !fs.existsSync(path.join(dir, 'history.json'))
    ) {
      for (const fname of ['settings.json', 'history.json', 'cookies.txt', 'cookie-meta.json', 'pending-tasks.json']) {
        const src = path.join(legacyDir, fname);
        const dst = path.join(dir, fname);
        if (fs.existsSync(src) && !fs.existsSync(dst)) {
          try { fs.copyFileSync(src, dst); } catch {}
        }
      }
    }
  } catch {}
  return dir;
}

const VALID_THEMES = ['light', 'alabaster', 'dark', 'sapphire', 'aurora', 'system'];

function readSavedTheme(dataDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
    if (raw && VALID_THEMES.includes(raw.theme)) return raw.theme;
  } catch {}
  return 'dark';
}

function resolveEffectiveTheme(pref) {
  if (pref === 'system') return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return (pref === 'light' || pref === 'alabaster') ? 'light' : 'dark';
}

function windowBgForTheme(pref, effectiveTheme) {
  const table = {
    light: '#dce7f5',
    alabaster: '#ede9e0',
    sapphire: '#080c16',
    aurora: '#071014',
    dark: '#09090c',
  };
  if (pref !== 'system' && table[pref]) return table[pref];
  return effectiveTheme === 'light' ? '#dce7f5' : '#09090c';
}

function readSavedLanguage(dataDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
    if (raw && Object.prototype.hasOwnProperty.call(MAIN_I18N, raw.language)) return raw.language;
  } catch {}
  return 'zh-CN';
}

function readSavedGlassOpacity(dataDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
    const val = parseInt(raw && raw.glassOpacity, 10);
    if (Number.isFinite(val)) return Math.min(100, Math.max(40, val));
  } catch {}
  return 78;
}


function clearRetryTimer() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSplashHtml(theme, message, retryUrl = '') {
  const light = theme === 'light';
  const bg = windowBgForTheme(currentThemePref, theme);
  const panel = light ? '#ffffff' : '#151923';
  const text = light ? '#0b1220' : '#f8fafc';
  const muted = light ? '#475569' : '#94a3b8';
  const line = light ? 'rgba(15,23,42,0.10)' : 'rgba(255,255,255,0.12)';
  const accent = currentThemePref === 'alabaster' ? '#3b5bdb' : (currentThemePref === 'aurora' ? '#14b8a6' : (light ? '#3987db' : '#0a84ff'));
  const btnHtml = retryUrl
    ? `<button class="btn" onclick="location.href='${escapeHtml(retryUrl)}'">${escapeHtml(mt('reload'))}</button>`
    : '';
  return `<!doctype html>
<html lang="${escapeHtml(currentLanguage)}">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(mt('title'))}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: ${bg}; color: ${text}; font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; overflow: hidden; }
  .drag { height: 46px; background: ${panel}; border-bottom: 1px solid ${line}; display: flex; align-items: center; padding: 0 16px; font-weight: 700; font-size: 14px; }
  .wrap { height: calc(100% - 46px); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 24px; text-align: center; }
  .msg { font-size: 15px; color: ${text}; }
  .sub { font-size: 12.5px; color: ${muted}; }
  .btn { -webkit-app-region: no-drag; margin-top: 6px; padding: 8px 20px; border: none; border-radius: 999px; background: ${accent}; color: #fff; font-size: 13.5px; font-weight: 600; cursor: pointer; }
  .btn:hover { opacity: .92; }
</style>
</head>
<body>
  <div class="drag">${escapeHtml(mt('title'))}</div>
  <div class="wrap">
    <div class="msg">${escapeHtml(message)}</div>
    <div class="sub">${escapeHtml(mt('sub'))}</div>
    ${btnHtml}
  </div>
</body>
</html>`;
}

function showSplash(message, retryUrl = '') {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const html = buildSplashHtml(currentTheme, message, retryUrl);
  mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
}

function startServer(port, dataDir) {
  if (logStream) {
    try { logStream.end(); } catch {}
    logStream = null;
  }
  const logPath = path.join(dataDir, 'backend.log');
  try {
    logStream = fs.createWriteStream(logPath, { flags: 'w', encoding: 'utf8' });
    logStream.write('\uFEFF'); // UTF-8 BOM so Notepad/Windows readers display Chinese cleanly
  } catch {
    logStream = null;
  }

  const env = {
    ...process.env,
    PORT: String(port),
    DD_DATA_DIR: dataDir,
    DD_AUTH_TOKEN: AUTH_TOKEN,
    DD_BROWSER_HELPER_URL: browserHelperUrl,
    DD_ELECTRON_EXE: process.execPath,
    ELECTRON_RUN_AS_NODE: '1',
  };

  serverProc = spawn(process.execPath, [SERVER_JS], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: !IS_WIN,
  });

  if (logStream) {
    serverProc.stdout.pipe(logStream, { end: false });
    serverProc.stderr.pipe(logStream, { end: false });
  }

  serverProc.on('error', (e) => {
    console.error('server spawn error', e);
    if (logStream) logStream.write(`[main] spawn error: ${e.message}\n`);
  });
  serverProc.on('exit', (code) => {
    serverProc = null;
    if (!quitting) {
      console.error('server exited', code);
      if (logStream) logStream.write(`[main] server exited with code ${code}\n`);
    }
  });
}

function stopServer() {
  if (serverProc) {
    if (IS_WIN) {
      try {
        spawn('taskkill', ['/F', '/T', '/PID', String(serverProc.pid)], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } catch {}
    } else {
      try { process.kill(-serverProc.pid, 'SIGKILL'); } catch {}
      try { serverProc.kill('SIGKILL'); } catch {}
    }
    serverProc = null;
  }
  if (logStream) {
    try { logStream.end(); } catch {}
    logStream = null;
  }
}

function stopBrowserHelperServer() {
  if (browserHelperServer) {
    try { browserHelperServer.close(); } catch {}
    browserHelperServer = null;
    browserHelperUrl = '';
  }
}

async function extractDouyinProfileWithChromium(secUid, limit = 50) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      partition: 'persist:douyin-profile',
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  );

  const collected = new Map();
  let author = '';
  let hasMore = true;
  let apiHits = 0;
  const pendingReqs = new Set();
  const bodyPromises = new Set();
  let dbgAttached = false;

  const ingestPayload = (json) => {
    if (!json || typeof json !== 'object') return;
    apiHits++;
    if (typeof json.has_more === 'number' || typeof json.has_more === 'boolean') {
      hasMore = Boolean(json.has_more);
    }
    const list = Array.isArray(json.aweme_list) ? json.aweme_list : [];
    for (const item of list) {
      const id = String(item?.aweme_id || '');
      if (!id || collected.has(id)) continue;
      if (!author && item?.author?.nickname) author = String(item.author.nickname);
      collected.set(id, item);
      if (collected.size >= safeLimit) break;
    }
  };

  const dbgLog = () => {};

  try {
    dbgLog('loading about:blank');
    await win.loadURL('about:blank');
    dbgLog('before debugger.attach');
    win.webContents.debugger.attach('1.3');
    dbgAttached = true;
    await win.webContents.debugger.sendCommand('Page.enable');
    await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        (function () {
          if (window.__ddDyHooked) return;
          window.__ddDyHooked = true;
          window.__ddDyPosts = [];
          const MATCH = '/aweme/v1/web/aweme/post/';
          const pushText = (txt) => {
            if (!txt || typeof txt !== 'string') return;
            try { window.__ddDyPosts.push(txt); } catch (e) {}
          };
          const origFetch = window.fetch;
          if (typeof origFetch === 'function') {
            window.fetch = function (...args) {
              const url = String((args[0] && args[0].url) || args[0] || '');
              const p = origFetch.apply(this, args);
              if (url.includes(MATCH)) {
                p.then((res) => {
                  try { res.clone().text().then(pushText).catch(() => {}); } catch (e) {}
                }).catch(() => {});
              }
              return p;
            };
          }
          const origOpen = XMLHttpRequest.prototype.open;
          const origSend = XMLHttpRequest.prototype.send;
          XMLHttpRequest.prototype.open = function (method, url, ...rest) {
            try { this.__ddDyUrl = String(url || ''); } catch (e) {}
            return origOpen.call(this, method, url, ...rest);
          };
          XMLHttpRequest.prototype.send = function (...args) {
            if (this.__ddDyUrl && this.__ddDyUrl.includes(MATCH)) {
              this.addEventListener('load', function () {
                try {
                  if (typeof this.responseText === 'string' && this.responseText.length > 0) {
                    pushText(this.responseText);
                  }
                } catch (e) {}
              });
            }
            return origSend.apply(this, args);
          };
        })();
      `,
    });
    dbgLog('hook installed, enabling Network');
    await win.webContents.debugger.sendCommand('Network.enable', {
      maxResourceBufferSize: 16 * 1024 * 1024,
      maxTotalBufferSize: 64 * 1024 * 1024,
    });
    dbgLog('after Network.enable');

    win.webContents.debugger.on('message', (_event, method, params) => {
      if (method === 'Network.responseReceived') {
        const u = String(params?.response?.url || '');
        if (u.includes('/aweme/v1/web/aweme/post/')) {
          dbgLog(`post resp status=${params?.response?.status} url=${u.slice(0, 120)}`);
          pendingReqs.add(params.requestId);
        }
      } else if (method === 'Network.loadingFinished') {
        const reqId = params?.requestId;
        if (!pendingReqs.has(reqId)) return;
        pendingReqs.delete(reqId);
        const p = win.webContents.debugger
          .sendCommand('Network.getResponseBody', { requestId: reqId })
          .then((res) => {
            if (!res || !res.body) return;
            const txt = res.base64Encoded
              ? Buffer.from(res.body, 'base64').toString('utf8')
              : String(res.body);
            try {
              ingestPayload(JSON.parse(txt));
              dbgLog(`cdp ingested total=${collected.size} hasMore=${hasMore}`);
            } catch {}
          })
          .catch(() => {})
          .finally(() => bodyPromises.delete(p));
        bodyPromises.add(p);
      }
    });

    const loadDone = new Promise((resolve) => {
      const timer = setTimeout(resolve, 6000);
      win.webContents.once('did-finish-load', () => {
        clearTimeout(timer);
        resolve();
      });
      win.webContents.once('did-fail-load', (_e, code, desc) => {
        dbgLog(`did-fail-load code=${code} desc=${desc}`);
        clearTimeout(timer);
        resolve();
      });
    });

    dbgLog(`loading https://www.douyin.com/user/${secUid}`);
    win.loadURL(`https://www.douyin.com/user/${secUid}`).catch((e) => dbgLog(`loadURL err=${e.message}`));
    await loadDone;
    const initTitle = await win.webContents.executeJavaScript('document.title + " | " + location.href').catch(() => '');
    dbgLog(`loaded title=${initTitle}`);

    const drainHookedPosts = async () => {
      if (win.isDestroyed()) return;
      const list = await win.webContents
        .executeJavaScript('(function(){ try { return Array.isArray(window.__ddDyPosts) ? window.__ddDyPosts.splice(0) : []; } catch(e){ return []; } })()')
        .catch(() => []);
      if (Array.isArray(list) && list.length > 0) {
        for (const txt of list) {
          try {
            ingestPayload(JSON.parse(txt));
          } catch {}
        }
        dbgLog(`hook ingested ${list.length} chunks, total=${collected.size} hasMore=${hasMore}`);
      }
    };

    const startMs = Date.now();
    let idleScrolls = 0;
    let prevCount = 0;
    while (Date.now() - startMs < 25000) {
      await new Promise((r) => setTimeout(r, 1400));
      await drainHookedPosts();
      if (bodyPromises.size > 0) {
        await Promise.allSettled([...bodyPromises]);
      }
      if (collected.size >= safeLimit) break;
      if (apiHits >= 1 && !hasMore && collected.size > 0) break;

      if (collected.size === prevCount) {
        idleScrolls++;
      } else {
        idleScrolls = 0;
        prevCount = collected.size;
      }
      if (apiHits >= 1 && idleScrolls >= 4) break;
      if (apiHits === 0 && idleScrolls >= 6) break;

      if (!win.isDestroyed()) {
        win.webContents.executeJavaScript('window.scrollBy(0, 1500);').catch(() => {});
      }
    }

    await drainHookedPosts();
    if (bodyPromises.size > 0) {
      await Promise.allSettled([...bodyPromises]);
    }

    const rawItems = Array.from(collected.values()).slice(0, safeLimit);
    const entries = rawItems.map((it) => {
      const id = String(it.aweme_id || '');
      const durMs = Number(it.video?.duration) || 0;
      const durSec = durMs > 1000 ? Math.round(durMs / 1000) : durMs;
      const cover =
        it.video?.cover?.url_list?.[0] ||
        it.video?.origin_cover?.url_list?.[0] ||
        it.images?.[0]?.url_list?.[0] ||
        '';
      return {
        id,
        title: String(it.desc || '').trim() || `douyin_${id}`,
        url: `https://www.douyin.com/video/${id}`,
        duration: durSec,
        cover,
        author: it.author?.nickname || author || '',
        views: Number(it.statistics?.digg_count || 0),
      };
    });

    return {
      ok: true,
      author,
      hasMore,
      apiHits,
      count: entries.length,
      entries,
      rawItems,
    };
  } finally {
    if (dbgAttached && !win.isDestroyed()) {
      try { win.webContents.debugger.detach(); } catch {}
    }
    if (!win.isDestroyed()) {
      try { win.destroy(); } catch {}
    }
  }
}

function startBrowserHelperServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (req.headers['x-auth-token'] !== AUTH_TOKEN) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/extract-douyin-profile') {
        let raw = '';
        req.on('data', (chunk) => {
          raw += chunk.toString('utf8');
          if (raw.length > 64 * 1024) req.destroy();
        });
        req.on('end', async () => {
          try {
            const body = JSON.parse(raw || '{}');
            const secUid = String(body.secUid || '').trim();
            if (!/^[A-Za-z0-9_-]{12,160}$/.test(secUid)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: 'Invalid secUid' }));
              return;
            }
            const result = await extractDouyinProfileWithChromium(secUid, body.limit);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
          }
        });
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Not found' }));
    });
    srv.on('error', () => resolve(''));
    srv.listen(0, '127.0.0.1', () => {
      browserHelperServer = srv;
      const addr = srv.address();
      browserHelperUrl = addr && addr.port ? `http://127.0.0.1:${addr.port}` : '';
      resolve(browserHelperUrl);
    });
  });
}

function waitForServer(port, attempts = 150, intervalMs = 200) {
  return new Promise((resolve) => {
    let n = 0;
    const tryOnce = () => {
      n++;
      const s = net.connect(port, '127.0.0.1');
      s.on('connect', () => { s.destroy(); resolve(true); });
      s.on('error', () => {
        s.destroy();
        if (n >= attempts) resolve(false);
        else setTimeout(tryOnce, intervalMs);
      });
    };
    tryOnce();
  });
}

function requestLocalApi(method, apiPath) {
  return new Promise((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: activePort,
      path: apiPath,
      method,
      headers: { 'X-DD-Token': AUTH_TOKEN },
      timeout: 3000,
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(body) }); }
        catch { resolve({ ok: false, data: null }); }
      });
    });
    req.on('error', () => resolve({ ok: false, data: null }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, data: null }); });
    req.end();
  });
}

function loadAppPage() {
  clearRetryTimer();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!serverProc && !quitting && currentDataDir) {
    startServer(activePort, currentDataDir);
  }
  mainWindow.loadURL(`http://127.0.0.1:${activePort}`).catch(() => {});
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  const curUrl = mainWindow.webContents.getURL() || '';
  if (startupDone && (loadFailed || !curUrl.startsWith(`http://127.0.0.1:${activePort}`))) {
    loadRetries = 0;
    loadAppPage();
  }
}

function setupMacMenu() {
  if (!IS_MAC) return;
  const template = [
    {
      label: 'Magic Download',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: mt('quit'), accelerator: 'Command+Q', click: () => { quitting = true; app.quit(); } },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(port, initialTheme) {
  const winOpts = {
    width: 1120,
    height: 750,
    minWidth: 800,
    minHeight: 540,
    backgroundColor: windowBgForTheme(currentThemePref, initialTheme),
    title: mt('title'),
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
  if (IS_MAC) {
    winOpts.titleBarStyle = 'hiddenInset';
    winOpts.trafficLightPosition = { x: 14, y: 16 };
    winOpts.vibrancy = 'under-window';
    winOpts.visualEffectState = 'active';
  } else {
    winOpts.autoHideMenuBar = true;
    winOpts.frame = false;
  }

  mainWindow = new BrowserWindow(winOpts);
  if (!IS_MAC) mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const url = mainWindow.webContents.getURL() || '';
    if (url.startsWith(`http://127.0.0.1:${activePort}`)) {
      loadFailed = false;
      loadRetries = 0;
      crashRetries = 0;
    }
  });

  mainWindow.webContents.on('did-fail-load', (_e, errorCode, errorDesc, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (!validatedURL || !validatedURL.startsWith(`http://127.0.0.1:${activePort}`)) return;
    loadFailed = true;
    if (logStream) logStream.write(`[main] did-fail-load (${errorCode} ${errorDesc}) url=${validatedURL}\n`);
    if (quitting) return;
    clearRetryTimer();
    if (loadRetries < 20) {
      loadRetries++;
      showSplash(mt('retrying', { n: loadRetries }));
      retryTimer = setTimeout(() => {
        retryTimer = null;
        loadAppPage();
      }, 800);
    } else {
      showSplash(
        mt('timedOut', { err: errorDesc || errorCode }),
        `http://127.0.0.1:${activePort}`,
      );
    }
  });

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    const reason = details && details.reason ? details.reason : 'unknown';
    const exitCode = details && details.exitCode !== undefined ? details.exitCode : '';
    if (logStream) logStream.write(`[main] render-process-gone reason=${reason} exitCode=${exitCode}\n`);
    loadFailed = true;
    if (quitting || reason === 'clean-exit') return;
    clearRetryTimer();
    if (crashRetries < 3) {
      crashRetries++;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        loadAppPage();
      }, 600);
    } else {
      showSplash(mt('crashMsg'), `http://127.0.0.1:${activePort}`);
    }
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const isReload = input.key === 'F5' || ((input.control || input.meta) && String(input.key).toLowerCase() === 'r');
    if (isReload) {
      event.preventDefault();
      loadRetries = 0;
      loadAppPage();
    }
  });

  mainWindow.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.webContents.send('dd:win-maximized-changed', true); } catch {}
    }
  });

  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.webContents.send('dd:win-maximized-changed', false); } catch {}
    }
  });

  mainWindow.on('closed', () => {
    clearRetryTimer();
    mainWindow = null;
  });
}

function refreshTray() {
  if (!tray) return;
  tray.setToolTip(mt('title'));
  const menu = Menu.buildFromTemplate([
    {
      label: mt('showWindow'),
      click: () => {
        showMainWindow();
      },
    },
    {
      label: mt('openDownloads'),
      click: async () => {
        const res = await requestLocalApi('GET', '/api/settings');
        if (res.ok && res.data && res.data.downloadsDir) {
          shell.openPath(res.data.downloadsDir);
        } else {
          await requestLocalApi('POST', '/api/open-downloads');
        }
      },
    },
    { type: 'separator' },
    {
      label: mt('quit'),
      click: () => { quitting = true; app.quit(); },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  let icon;
  const pngIcon = path.join(ROOT, 'public', 'icon.png');
  const traySrc = fs.existsSync(pngIcon) ? pngIcon : ICON_PATH;
  if (fs.existsSync(traySrc)) {
    icon = nativeImage.createFromPath(traySrc).resize({ width: 16, height: 16 });
  } else {
    const buf = Buffer.alloc(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i++) {
      buf[i * 4] = 0x2d; buf[i * 4 + 1] = 0x8c; buf[i * 4 + 2] = 0xff; buf[i * 4 + 3] = 0xff;
    }
    icon = nativeImage.createFromBitmap(buf, { width: 16, height: 16 });
  }

  tray = new Tray(icon);
  refreshTray();
  tray.on('double-click', () => {
    showMainWindow();
  });
}

ipcMain.on('dd:get-config', (e) => {
  e.returnValue = {
    isElectron: true,
    platform: process.platform,
    token: AUTH_TOKEN,
    port: activePort,
    systemTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    initialTheme: currentThemePref,
    initialGlassOpacity: currentGlassOpacity,
    initialLanguage: currentLanguage,
    isMaximized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized()),
  };
});

ipcMain.handle('dd:win-minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
  return true;
});

ipcMain.handle('dd:win-toggle-maximize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});

ipcMain.handle('dd:win-close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  return true;
});

ipcMain.handle('dd:set-theme', (_e, pref) => {
  const validPref = VALID_THEMES.includes(pref) ? pref : 'dark';
  currentThemePref = validPref;
  const effective = resolveEffectiveTheme(validPref);
  currentTheme = effective;
  return { pref: currentThemePref, effective };
});

ipcMain.handle('dd:set-glass-opacity', (_e, val) => {
  const parsed = parseInt(val, 10);
  const clamped = Number.isFinite(parsed) ? Math.min(100, Math.max(40, parsed)) : 78;
  currentGlassOpacity = clamped;
  return clamped;
});

nativeTheme.on('updated', () => {
  const effective = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  if (currentThemePref === 'system') {
    currentTheme = effective;
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.webContents.send('dd:system-theme-changed', effective); } catch {}
    }
  }
});

ipcMain.handle('dd:set-language', (_e, lang) => {
  if (Object.prototype.hasOwnProperty.call(MAIN_I18N, lang)) {
    currentLanguage = lang;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle(mt('title'));
    }
    refreshTray();
  }
  return true;
});

ipcMain.handle('dd:pick-folder', async (_e, defaultPath) => {
  const opts = {
    title: mt('pickFolder'),
    properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
  };
  if (defaultPath && typeof defaultPath === 'string') opts.defaultPath = defaultPath;
  const r = mainWindow
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  if (r.canceled || !r.filePaths || !r.filePaths.length) return null;
  return r.filePaths[0];
});

ipcMain.handle('dd:open-path', async (_e, p) => {
  if (typeof p !== 'string' || !p) return false;
  const err = await shell.openPath(p);
  return !err;
});

ipcMain.handle('dd:open-folder', async (_e, p) => {
  if (typeof p !== 'string' || !p.trim()) return false;
  const dir = path.resolve(p.trim());
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  const err = await shell.openPath(dir);
  return !err;
});

ipcMain.handle('dd:show-in-folder', async (_e, p) => {
  if (typeof p !== 'string' || !p.trim()) return false;
  const target = path.resolve(p.trim());
  if (!fs.existsSync(target)) return false;
  shell.showItemInFolder(target);
  return true;
});

ipcMain.handle('dd:open-external', async (_e, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) return false;
  await shell.openExternal(url.trim());
  return true;
});

ipcMain.handle('dd:read-clipboard', () => {
  try { return clipboard.readText() || ''; } catch { return ''; }
});

if (IS_WIN) {
  app.commandLine.appendSwitch('disable-features', 'SkiaGraphite');
  app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(async () => {
    const dataDir = getDataDir();
    currentDataDir = dataDir;
    const themePref = readSavedTheme(dataDir);
    currentThemePref = themePref;
    const initialTheme = resolveEffectiveTheme(themePref);
    currentTheme = initialTheme;
    currentGlassOpacity = readSavedGlassOpacity(dataDir);
    currentLanguage = readSavedLanguage(dataDir);
    activePort = await findAvailablePort(3001, 3050);
    await startBrowserHelperServer();
    startServer(activePort, dataDir);
    const up = await waitForServer(activePort, 150, 200);
    if (!up) {
      console.error('backend did not come up on port', activePort);
      if (logStream) logStream.write(`[main] waitForServer timed out on port ${activePort}\n`);
    }
    createWindow(activePort, initialTheme);
    setupMacMenu();
    createTray();
    startupDone = true;
    if (up) {
      loadAppPage();
    } else {
      showSplash(mt('timedOut', { err: 'timeout' }), `http://127.0.0.1:${activePort}`);
    }
    app.on('activate', () => {
      showMainWindow();
    });
  });

  app.on('before-quit', () => {
    quitting = true;
    clearRetryTimer();
    stopBrowserHelperServer();
    stopServer();
  });

  app.on('window-all-closed', () => {
    // Keep running in tray
  });
}
