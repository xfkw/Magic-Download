import express from 'express';
import http from 'http';
import { spawn, execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import {
  createReadStream, createWriteStream, existsSync, unlinkSync, mkdirSync,
  statSync, writeFileSync, readFileSync, readdirSync, copyFileSync, renameSync, rmSync, chmodSync,
  openSync, readSync, closeSync,
} from 'fs';
import { readdir, stat as statAsync } from 'fs/promises';
import { join, dirname, resolve, basename, sep, extname } from 'path';
import { tmpdir, release as osRelease } from 'os';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { createBilibiliClient } from './bilibili.js';
import { createDouyinTikTokClient, canonicalizeFallbackUrl } from './douyin-tiktok.js';
import { createGenericDownloader } from './generic-download.js';
import { createSpeedTracker, formatEtaSeconds } from './speed-tracker.js';
import {
  IS_WIN, IS_MAC, resolveBinaryPaths, buildSpawnPath, parseScutilProxyOutput,
  killProcessTree, openPathInOS, getBrowserDefsForPlatform, getInstalledCookieBrowsers,
} from './platform.js';
import {
  normalizeMediaKey, parseMultiLinkText, createRateLimiter,
  executeWithRetry, classifyFailureReason, aggregateReasons, renderFilenameTemplate,
} from './batch-tools.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);

// ---------- Runtime paths ----------
const IS_PKG = !!process.pkg;
const APP_DIR = IS_PKG ? dirname(process.execPath) : resolve(__dirname, '..');
const BIN_DIR = join(APP_DIR, 'bin');
const _bins = resolveBinaryPaths(BIN_DIR);
const YT_DLP_ONEDIR = _bins.ytDlpOnedir;
const YT_DLP_ONEFILE = _bins.ytDlpOnefile;
const USE_BUNDLED = _bins.useBundledYtDlp;
const PUBLIC_DIR = IS_PKG ? join(__dirname, 'public') : join(APP_DIR, 'public');
const DATA_DIR = process.env.DD_DATA_DIR ? resolve(process.env.DD_DATA_DIR) : APP_DIR;
const AUTH_TOKEN = process.env.DD_AUTH_TOKEN || '';

if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
const YTDLP_CACHE_DIR = join(DATA_DIR, 'yt-dlp-cache');
try { mkdirSync(YTDLP_CACHE_DIR, { recursive: true }); } catch {}

// Clean env without ELECTRON_RUN_AS_NODE for launching GUI apps (Explorer / Finder / Browser)
const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;

// Env for CLI tools (yt-dlp, aria2c, ffmpeg)
const spawnEnv = { ...process.env, PATH: buildSpawnPath(BIN_DIR, process.env.PATH || '') };

const FFMPEG_PATH = _bins.ffmpeg;
const FFPROBE_PATH = _bins.ffprobe;
const ARIA2C_PATH = _bins.aria2c;
const YT_DLP_PATH = _bins.ytDlpPath;
const NODE_PATH = existsSync(_bins.nodeBin)
  ? _bins.nodeBin
  : (process.env.DD_ELECTRON_EXE || 'node');

// ---------- Downloads directory & data migration ----------
function expandEnvVars(s) {
  return String(s).replace(/%([^%]+)%/g, (_, n) => process.env[n] ?? `%${n}%`);
}

function resolveDownloadsDir() {
  if (process.env.DD_DOWNLOADS_DIR) {
    try { mkdirSync(process.env.DD_DOWNLOADS_DIR, { recursive: true }); } catch {}
    return process.env.DD_DOWNLOADS_DIR;
  }
  const candidates = [];
  if (IS_WIN) {
    try {
      const out = execFileSync('reg', [
        'query',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
        '/v', '{374DE290-123F-4565-9164-39C4925E467B}',
      ], { windowsHide: true, encoding: 'utf8' });
      const m = out.match(/REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m);
      if (m) candidates.push(join(expandEnvVars(m[1]), 'Magic Download'));
    } catch {}
  }
  const home = process.env.USERPROFILE || process.env.HOME;
  if (home) candidates.push(join(home, 'Downloads', 'Magic Download'));
  candidates.push(join(DATA_DIR, 'downloads'));
  for (const c of candidates) {
    try { mkdirSync(c, { recursive: true }); return c; } catch {}
  }
  return join(DATA_DIR, 'downloads');
}

const DEFAULT_DOWNLOADS_DIR = resolveDownloadsDir();

const COOKIES_FILE = join(DATA_DIR, 'cookies.txt');
const SANITIZED_COOKIES_FILE = join(DATA_DIR, 'cookies.sanitized.txt');
const COOKIE_META_FILE = join(DATA_DIR, 'cookie-meta.json');
const HISTORY_FILE = join(DATA_DIR, 'history.json');
const SETTINGS_FILE = join(DATA_DIR, 'settings.json');
const PENDING_TASKS_FILE = join(DATA_DIR, 'pending-tasks.json');
const INFO_JSON_DIR = join(DATA_DIR, 'info-json-cache');
try {
  mkdirSync(INFO_JSON_DIR, { recursive: true });
  // Prune stale .info.json files (> 30 min old) on startup
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const f of readdirSync(INFO_JSON_DIR)) {
    if (!f.endsWith('.info.json')) continue;
    const fp = join(INFO_JSON_DIR, f);
    try { if (statSync(fp).mtimeMs < cutoff) unlinkSync(fp); } catch {}
  }
} catch {}
const EXT_DIR = join(APP_DIR, 'browser-extension');

if (resolve(DATA_DIR) !== resolve(APP_DIR)) {
  for (const fname of ['settings.json', 'history.json', 'cookies.txt', 'cookie-meta.json']) {
    const oldP = join(APP_DIR, fname);
    const newP = join(DATA_DIR, fname);
    if (!existsSync(newP) && existsSync(oldP)) {
      try { copyFileSync(oldP, newP); } catch {}
    }
  }
}

// ---------- Settings ----------
const SUPPORTED_LANGS = ['zh-CN', 'en', 'ko', 'ja'];
const VALID_THEMES = ['light', 'alabaster', 'dark', 'sapphire', 'aurora', 'system'];
const DEFAULT_CATEGORY_DIRS = { video: '视频', audio: '音频', file: '文件' };
const DEFAULT_SETTINGS = {
  downloadsDir: DEFAULT_DOWNLOADS_DIR,
  proxy: '',
  proxyMode: 'smart', // 'smart' | 'all' | 'direct'
  maxConcurrent: 2,
  connections: 16,
  speedLimit: 0, // KB/s (0 = unlimited)
  autoSubdir: true,
  categoryDirs: { ...DEFAULT_CATEGORY_DIRS },
  autoAuthorSubdir: true,
  soundOnComplete: true,
  ignoreCertErrors: false,
  clipboardWatch: false,
  theme: 'dark',
  glassOpacity: 78,
  language: 'zh-CN',
  cloudSyncUrl: '',
  cloudSyncToken: '',
  cloudAutoPush: true,
  filenameTemplate: '{title} [{id}]',
  batchRetryTimes: 3,
  batchMinIntervalMs: 600,
  redownloadMissing: true,
  transcribeApiUrl: 'https://api.openai.com/v1/audio/transcriptions',
  transcribeApiKey: '',
  transcribeModel: 'whisper-1',
};

const DOMESTIC_HOSTS = [
  'bilibili.com', 'b23.tv', 'bilivideo.com', 'bilivideo.cn', 'hdslb.com',
  'acfun.cn', 'douyin.com', 'iesdouyin.com', 'kuaishou.com', 'ixigua.com',
  'iqiyi.com', 'youku.com', 'qq.com', 'weibo.com', 'weibo.cn',
  'baidu.com', 'baidupcs.com', '163.com', '126.net', 'aliyun.com',
  'aliyuncs.com', 'myqcloud.com', 'jd.com', 'taobao.com', 'gitee.com',
  'mi.com', 'huawei.com', 'localhost', '127.0.0.1', '::1',
];

function isDomesticUrl(rawUrl) {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (h.endsWith('.cn')) return true;
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(h)) return true;
    return DOMESTIC_HOSTS.some((d) => h === d || h.endsWith('.' + d));
  } catch {
    return false;
  }
}

function loadSettingsRaw() {
  try { return JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')); } catch { return {}; }
}

let sysProxyCache = { ts: 0, value: '', refreshing: false };
function parseWindowsProxyServer(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!s.includes('=')) {
    return /^[a-z0-9]+:\/\//i.test(s) ? s : `http://${s}`;
  }
  const map = {};
  for (const part of s.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim().toLowerCase()] = part.slice(idx + 1).trim();
    }
  }
  const pick = map.https || map.http || (map.socks ? `socks5://${map.socks.replace(/^socks5?:\/\//i, '')}` : '');
  if (!pick) return '';
  return /^[a-z0-9]+:\/\//i.test(pick) ? pick : `http://${pick}`;
}

function parseRegProxyOutput(out) {
  if (!out) return '';
  const enMatch = out.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i);
  const enabled = enMatch ? parseInt(enMatch[1], 16) !== 0 : false;
  if (!enabled) return '';
  const srvMatch = out.match(/ProxyServer\s+REG_SZ\s+(.+?)\s*$/m);
  return srvMatch ? parseWindowsProxyServer(srvMatch[1]) : '';
}

function refreshSystemProxyAsync() {
  if (sysProxyCache.refreshing) return;
  if (IS_WIN) {
    sysProxyCache.refreshing = true;
    execFile(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { windowsHide: true, encoding: 'utf8', timeout: 2000 },
      (err, stdout) => {
        sysProxyCache.refreshing = false;
        sysProxyCache.ts = Date.now();
        if (!err) sysProxyCache.value = parseRegProxyOutput(stdout);
      },
    );
  } else if (IS_MAC) {
    sysProxyCache.refreshing = true;
    execFile(
      'scutil',
      ['--proxy'],
      { encoding: 'utf8', timeout: 2000 },
      (err, stdout) => {
        sysProxyCache.refreshing = false;
        sysProxyCache.ts = Date.now();
        if (!err) sysProxyCache.value = parseScutilProxyOutput(stdout);
      },
    );
  } else {
    sysProxyCache.ts = Date.now();
    sysProxyCache.value = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
  }
}

function detectSystemProxy() {
  if (sysProxyCache.ts === 0) {
    let value = '';
    try {
      if (IS_WIN) {
        const out = execFileSync('reg', [
          'query',
          'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
        ], { windowsHide: true, encoding: 'utf8', timeout: 2000 });
        value = parseRegProxyOutput(out);
      } else if (IS_MAC) {
        const out = execFileSync('scutil', ['--proxy'], { encoding: 'utf8', timeout: 2000 });
        value = parseScutilProxyOutput(out);
      } else {
        value = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
      }
    } catch {}
    sysProxyCache = { ts: Date.now(), value, refreshing: false };
    return value;
  }
  if (Date.now() - sysProxyCache.ts >= 30000) {
    refreshSystemProxyAsync();
  }
  return sysProxyCache.value;
}

function getEffectiveProxy() {
  const raw = loadSettingsRaw();
  const manual = typeof raw.proxy === 'string' ? raw.proxy.trim() : '';
  return manual || detectSystemProxy();
}

function getProxyForUrl(rawUrl) {
  const s = getSettings();
  if (s.proxyMode === 'direct') return '';
  if (s.proxyMode === 'smart' && rawUrl && isDomesticUrl(rawUrl)) return '';
  return s.effectiveProxy || '';
}

function sanitizeSubfolderName(name) {
  let s = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!s || s === '.' || s === '..') return '';
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(s)) s = '_' + s;
  if (s.length > 80) s = s.slice(0, 80).replace(/[.\s]+$/g, '');
  return s;
}

function sanitizeRelativeSubPath(raw) {
  if (!raw) return [];
  const parts = String(raw).split(/[/\\]+/).slice(0, 2);
  const segs = [];
  for (const p of parts) {
    if (p.trim() === '..' || p.trim() === '.') continue;
    const clean = sanitizeSubfolderName(p);
    if (clean) segs.push(clean);
  }
  return segs;
}

function normalizeCategoryDirs(rawDirs) {
  const src = (rawDirs && typeof rawDirs === 'object') ? rawDirs : {};
  return {
    video: sanitizeSubfolderName(src.video) || DEFAULT_CATEGORY_DIRS.video,
    audio: sanitizeSubfolderName(src.audio) || DEFAULT_CATEGORY_DIRS.audio,
    file: sanitizeSubfolderName(src.file) || DEFAULT_CATEGORY_DIRS.file,
  };
}

function resolveTargetDirForType(type, subFolder = '', { ensure = true } = {}) {
  const s = getSettings();
  const base = resolve(DOWNLOADS_DIR);
  const catName = s.autoSubdir
    ? (type === 'audio' ? s.categoryDirs.audio : type === 'generic' ? s.categoryDirs.file : s.categoryDirs.video)
    : '';
  const subSegs = sanitizeRelativeSubPath(subFolder);
  const segs = [];
  if (catName) segs.push(catName);
  for (const seg of subSegs) segs.push(seg);

  const prefix = base.endsWith(sep) ? base : base + sep;
  let dir = segs.length ? resolve(base, ...segs) : base;
  if (dir !== base && !dir.startsWith(prefix)) {
    dir = catName ? resolve(base, catName) : base;
  }
  if (ensure) {
    try { mkdirSync(dir, { recursive: true }); } catch {}
  }
  return dir;
}

function resolveCategoryDir(type, { ensure = false } = {}) {
  return resolveTargetDirForType(type, '', { ensure });
}

function getSettings() {
  const raw = loadSettingsRaw();
  const maxConcurrent = Math.min(5, Math.max(1, parseInt(raw.maxConcurrent, 10) || DEFAULT_SETTINGS.maxConcurrent));
  const connRaw = parseInt(raw.connections, 10) || DEFAULT_SETTINGS.connections;
  const connections = [4, 8, 16].includes(connRaw) ? connRaw : Math.min(16, Math.max(1, connRaw));
  const proxyMode = ['smart', 'all', 'direct'].includes(raw.proxyMode) ? raw.proxyMode : 'smart';
  const speedLimit = Math.min(1048576, Math.max(0, parseInt(raw.speedLimit, 10) || 0));
  const theme = VALID_THEMES.includes(raw.theme) ? raw.theme : 'dark';
  const rawGlass = parseInt(raw.glassOpacity, 10);
  const glassOpacity = Number.isFinite(rawGlass) ? Math.min(100, Math.max(40, rawGlass)) : 78;
  const language = SUPPORTED_LANGS.includes(raw.language) ? raw.language : 'zh-CN';
  const manualProxy = typeof raw.proxy === 'string' ? raw.proxy.trim() : '';
  const detectedSystemProxy = detectSystemProxy();
  const categoryDirs = normalizeCategoryDirs(raw.categoryDirs);
  return {
    downloadsDir: DOWNLOADS_DIR,
    defaultDownloadsDir: DEFAULT_DOWNLOADS_DIR,
    proxy: manualProxy,
    proxyMode,
    detectedSystemProxy,
    effectiveProxy: manualProxy || detectedSystemProxy,
    maxConcurrent,
    connections,
    speedLimit,
    autoSubdir: typeof raw.autoSubdir === 'boolean' ? raw.autoSubdir : true,
    categoryDirs,
    autoAuthorSubdir: typeof raw.autoAuthorSubdir === 'boolean' ? raw.autoAuthorSubdir : true,
    soundOnComplete: typeof raw.soundOnComplete === 'boolean' ? raw.soundOnComplete : true,
    ignoreCertErrors: typeof raw.ignoreCertErrors === 'boolean' ? raw.ignoreCertErrors : false,
    clipboardWatch: typeof raw.clipboardWatch === 'boolean' ? raw.clipboardWatch : false,
    theme,
    glassOpacity,
    language,
    cloudSyncUrl: typeof raw.cloudSyncUrl === 'string' ? raw.cloudSyncUrl.trim().replace(/\/+$/, '') : '',
    cloudSyncToken: typeof raw.cloudSyncToken === 'string' ? raw.cloudSyncToken.trim() : '',
    cloudAutoPush: typeof raw.cloudAutoPush === 'boolean' ? raw.cloudAutoPush : true,
    filenameTemplate: (typeof raw.filenameTemplate === 'string' && raw.filenameTemplate.trim()) ? raw.filenameTemplate.trim().slice(0, 120) : DEFAULT_SETTINGS.filenameTemplate,
    batchRetryTimes: Number.isFinite(parseInt(raw.batchRetryTimes, 10)) ? Math.min(5, Math.max(0, parseInt(raw.batchRetryTimes, 10))) : DEFAULT_SETTINGS.batchRetryTimes,
    batchMinIntervalMs: Number.isFinite(parseInt(raw.batchMinIntervalMs, 10)) ? Math.min(5000, Math.max(0, parseInt(raw.batchMinIntervalMs, 10))) : DEFAULT_SETTINGS.batchMinIntervalMs,
    redownloadMissing: typeof raw.redownloadMissing === 'boolean' ? raw.redownloadMissing : true,
    transcribeApiUrl: (typeof raw.transcribeApiUrl === 'string' && raw.transcribeApiUrl.trim()) ? raw.transcribeApiUrl.trim().replace(/\/+$/, '') : DEFAULT_SETTINGS.transcribeApiUrl,
    transcribeApiKey: typeof raw.transcribeApiKey === 'string' ? raw.transcribeApiKey.trim() : '',
    transcribeModel: (typeof raw.transcribeModel === 'string' && raw.transcribeModel.trim()) ? raw.transcribeModel.trim() : DEFAULT_SETTINGS.transcribeModel,
  };
}

function saveSettings(patch) {
  try {
    const next = { ...loadSettingsRaw(), ...patch };
    writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2));
  } catch (e) {
    console.error('saveSettings', e);
  }
}

let DOWNLOADS_DIR = DEFAULT_DOWNLOADS_DIR;
{
  const savedDir = loadSettingsRaw().downloadsDir;
  if (savedDir && typeof savedDir === 'string') {
    try {
      mkdirSync(savedDir, { recursive: true });
      DOWNLOADS_DIR = savedDir;
    } catch {}
  }
}
if (!existsSync(DOWNLOADS_DIR)) mkdirSync(DOWNLOADS_DIR, { recursive: true });

function safePathInDownloads(fileName, baseDir = DOWNLOADS_DIR) {
  if (typeof fileName !== 'string' || !fileName.trim()) return null;
  const clean = basename(fileName.trim());
  if (!clean || clean === '.' || clean === '..') return null;
  const base = resolve(baseDir);
  const target = resolve(base, clean);
  const prefix = base.endsWith(sep) ? base : base + sep;
  if (!target.startsWith(prefix)) return null;
  return target;
}

function sanitizeTitleForFilename(title, fallback = 'video') {
  let clean = String(title || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!clean) clean = fallback;
  if (clean.length > 100) clean = clean.slice(0, 100).trim();
  return clean;
}

async function moveToRecycleBin(filePath) {
  if (!filePath || !existsSync(filePath)) return false;
  try {
    if (IS_WIN) {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:DD_TRASH_TARGET, 'OnlyErrorDialogs', 'SendToRecycleBin')",
      ], {
        env: { ...cleanEnv, DD_TRASH_TARGET: filePath },
        windowsHide: true,
        timeout: 15000,
      });
      return true;
    }
    if (IS_MAC) {
      await execFileAsync('osascript', [
        '-e', 'on run argv',
        '-e', 'tell application "Finder" to delete POSIX file (item 1 of argv)',
        '-e', 'end run',
        filePath,
      ], { timeout: 15000 });
      return true;
    }
    unlinkSync(filePath);
    return true;
  } catch {
    try { unlinkSync(filePath); return true; } catch { return false; }
  }
}

// ---------- History persistence ----------
function loadHistory() {
  try { return JSON.parse(readFileSync(HISTORY_FILE, 'utf8')); } catch { return []; }
}
let history = loadHistory();
function saveHistory() {
  try { writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2)); } catch (e) { console.error('saveHistory', e); }
}
function addHistory(rec) {
  const i = history.findIndex(h => h.id === rec.id);
  if (i >= 0) history.splice(i, 1);
  history.unshift(rec);
  history = history.slice(0, 300);
  saveHistory();
}

function resolveHistoryFilePath(rec) {
  if (!rec) return null;
  if (typeof rec.filePath === 'string' && rec.filePath.trim() && existsSync(rec.filePath)) {
    return rec.filePath;
  }
  return safePathInDownloads(rec.fileName);
}

// ---------- Express + Security Middleware ----------
const app = express();
const PORT = Number(process.env.PORT) || 3001;

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (
    origin === `http://localhost:${PORT}` ||
    origin === `http://127.0.0.1:${PORT}` ||
    origin === `http://[::1]:${PORT}`
  ) return true;
  if (/^(chrome|edge|moz)-extension:\/\//i.test(origin)) return true;
  return false;
}

app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin) {
    if (!isAllowedOrigin(origin)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-DD-Token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function requireAuth(req, res, next) {
  if (!AUTH_TOKEN) return next();
  const tok = req.get('x-dd-token') || '';
  if (tok !== AUTH_TOKEN) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

app.use(express.json({ limit: '10mb' }));
app.use(express.text({ limit: '2mb', type: 'text/plain' }));
app.use(express.static(PUBLIC_DIR));

app.get(/^\/(?!api\/).*/, (req, res) => {
  res.sendFile(join(PUBLIC_DIR, 'index.html'), (err) => {
    if (err) res.status(404).send('Not found.');
  });
});

// ---------- Global SSE Task Bus ----------
const globalClients = new Set();

function emitGlobal(payload) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of globalClients) {
    try { res.write(data); } catch {}
  }
}

// ---------- Cookie management (domain merge + dual-platform detection) ----------
function loadCookieMeta() {
  try { return JSON.parse(readFileSync(COOKIE_META_FILE, 'utf8')); } catch { return {}; }
}
function saveCookieMeta(m) {
  try { writeFileSync(COOKIE_META_FILE, JSON.stringify(m)); } catch {}
}

function parseNetscapeLines(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || t.startsWith('#')) continue;
    const p = t.split('\t');
    if (p.length >= 6) {
      out.push({ raw: t, domain: (p[0] || '').toLowerCase(), name: p[5] || '', value: p[6] || '' });
    }
  }
  return out;
}

function domainFamily(domain) {
  const d = String(domain || '').toLowerCase().replace(/^\./, '');
  if (d === 'youtube.com' || d.endsWith('.youtube.com')) return 'youtube.com';
  if (d === 'bilibili.com' || d.endsWith('.bilibili.com')) return 'bilibili.com';
  return d;
}

let cookieInfoCache = { mtime: 0, info: null };
function getCookieFileInfo() {
  try {
    if (!existsSync(COOKIES_FILE)) {
      return { present: false, isLoggedIn: false, youtubeLoggedIn: false, bilibiliLoggedIn: false, tokenCount: 0 };
    }
    const mtime = statSync(COOKIES_FILE).mtimeMs;
    if (cookieInfoCache.info && cookieInfoCache.mtime === mtime) return cookieInfoCache.info;
    const ytNames = new Set();
    const biliNames = new Set();
    for (const item of parseNetscapeLines(readFileSync(COOKIES_FILE, 'utf8'))) {
      if (item.domain.includes('youtube.com')) ytNames.add(item.name);
      if (item.domain.includes('bilibili.com')) biliNames.add(item.name);
    }
    const YT_AUTH = ['__Secure-1PSID', '__Secure-3PSID', 'LOGIN_INFO', 'SID', 'SSID', 'HSID', 'APISID', 'SAPISID'];
    const tokenCount = YT_AUTH.filter(t => ytNames.has(t)).length;
    const youtubeLoggedIn = ytNames.has('__Secure-1PSID') || ytNames.has('__Secure-3PSID') || ytNames.has('LOGIN_INFO');
    const bilibiliLoggedIn = biliNames.has('SESSDATA') && Boolean(biliNames.size);
    const info = {
      present: true,
      mtime,
      isLoggedIn: youtubeLoggedIn || bilibiliLoggedIn,
      youtubeLoggedIn,
      bilibiliLoggedIn,
      tokenCount,
    };
    cookieInfoCache = { mtime, info };
    return info;
  } catch {
    return { present: false, isLoggedIn: false, youtubeLoggedIn: false, bilibiliLoggedIn: false, tokenCount: 0 };
  }
}

const bilibili = createBilibiliClient({ cookiesFile: COOKIES_FILE });
const douyinTikTok = createDouyinTikTokClient({ cookiesFile: COOKIES_FILE, getProxyForUrl });
let cookieHealth = { state: 'unknown', note: '', checkedAt: 0 };

function isCookieInvalidText(text) {
  const s = String(text || '');
  return /cookies are no longer valid|have likely been rotated|sign in to confirm|confirm you.*not a bot/i.test(s);
}

let cloudSyncState = { lastPushAt: 0, lastVersion: '', lastError: '' };

function normalizeCloudSyncBase(rawUrl) {
  const s = String(rawUrl || '').trim().replace(/\/+$/, '');
  return s.endsWith('/api/cookies') ? s.slice(0, -'/api/cookies'.length) : s;
}

function encryptCloudCookiePayload(plainText, token) {
  const key = crypto.createHash('sha256').update('magic-download-cookie-sync:' + String(token || ''), 'utf8').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plainText || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encrypted: true,
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    data: Buffer.concat([enc, tag]).toString('base64'),
    source: 'desktop',
  };
}

async function pushCookiesToCloud(cookiesText, cfgOverride = null) {
  const cfg = cfgOverride || getSettings();
  const baseUrl = normalizeCloudSyncBase(cfg.cloudSyncUrl);
  const token = String(cfg.cloudSyncToken || '').trim();
  const bodyText = String(cookiesText || '').trim();
  if (!baseUrl || !token) return { ok: false, skipped: true, error: '未配置阿里云同步地址或密钥' };
  if (!bodyText) return { ok: false, skipped: true, error: '当前本地尚无有效 Cookies 可推送' };
  try {
    const envelope = encryptCloudCookiePayload(bodyText + '\n', token);
    const res = await fetch(`${baseUrl}/api/cookies`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Token': token,
      },
      body: JSON.stringify(envelope),
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) {
      const errMsg = json.error || `HTTP ${res.status}`;
      cloudSyncState = { ...cloudSyncState, lastError: errMsg };
      return { ok: false, error: errMsg };
    }
    cloudSyncState = {
      lastPushAt: Date.now(),
      lastVersion: json.version || '',
      lastError: '',
    };
    return { ok: true, version: json.version || '', updatedAt: json.updatedAt || Date.now() };
  } catch (err) {
    const msg = err?.message || '云同步请求失败';
    cloudSyncState = { ...cloudSyncState, lastError: msg };
    return { ok: false, error: msg };
  }
}

async function mergeAndSaveCookies(rawText, { mode = 'replace', source = 'manual' } = {}) {
  const incoming = parseNetscapeLines(rawText);
  if (!String(rawText || '').trim() || incoming.length === 0) {
    return { empty: true, info: getCookieFileInfo(), count: 0 };
  }

  let finalLines;
  if (mode === 'merge' && existsSync(COOKIES_FILE)) {
    const existing = parseNetscapeLines(readFileSync(COOKIES_FILE, 'utf8'));
    const incomingFamilies = new Set(incoming.map(item => domainFamily(item.domain)));
    const kept = existing.filter(item => !incomingFamilies.has(domainFamily(item.domain)));
    finalLines = kept.map(i => i.raw).concat(incoming.map(i => i.raw));
  } else {
    finalLines = incoming.map(i => i.raw);
  }

  const stream = createWriteStream(COOKIES_FILE);
  stream.write('# Netscape HTTP Cookie File\n');
  stream.write('# Managed by Magic Download\n\n');
  stream.write(finalLines.join('\n') + '\n');
  stream.end();
  await new Promise((resolveP, rejectP) => { stream.on('finish', resolveP); stream.on('error', rejectP); });

  cookieInfoCache = { mtime: 0, info: null };
  infoCache.clear();
  bilibili.clearCookieCache();
  cookieHealth = { state: 'ok', note: '', checkedAt: Date.now() };

  const info = getCookieFileInfo();
  saveCookieMeta({
    source,
    ts: Date.now(),
    isLoggedIn: info.isLoggedIn,
    youtubeLoggedIn: info.youtubeLoggedIn,
    bilibiliLoggedIn: info.bilibiliLoggedIn,
    tokenCount: info.tokenCount,
  });

  const cfgNow = getSettings();
  if (cfgNow.cloudAutoPush && cfgNow.cloudSyncUrl && cfgNow.cloudSyncToken && existsSync(COOKIES_FILE)) {
    try {
      const fullCookieText = readFileSync(COOKIES_FILE, 'utf8');
      void pushCookiesToCloud(fullCookieText, cfgNow);
    } catch {}
  }

  return { empty: false, info, count: finalLines.length };
}

app.get('/api/status', (req, res) => {
  const meta = loadCookieMeta();
  const cInfo = getCookieFileInfo();
  const curSettings = getSettings();
  res.json({
    port: PORT,
    language: curSettings.language,
    clipboardWatch: !!curSettings.clipboardWatch,
    autoSubdir: !!curSettings.autoSubdir,
    categoryDirs: curSettings.categoryDirs,
    autoAuthorSubdir: !!curSettings.autoAuthorSubdir,
    cookiesFile: existsSync(COOKIES_FILE),
    multithread: existsSync(ARIA2C_PATH),
    downloadsDir: DOWNLOADS_DIR,
    browsers: getInstalledCookieBrowsers(),
    cookie: {
      ...cInfo,
      source: meta.source || null,
      lastSync: meta.ts || null,
      health: cInfo.present ? cookieHealth.state : 'none',
      healthNote: cookieHealth.note || '',
      checkedAt: cookieHealth.checkedAt || 0,
      extensionAvailable: existsSync(EXT_DIR),
    },
    cloudSync: {
      configured: Boolean(curSettings.cloudSyncUrl && curSettings.cloudSyncToken),
      autoPush: !!curSettings.cloudAutoPush,
      ...cloudSyncState,
    },
  });
});

app.post('/api/cloud-sync/push', requireAuth, async (req, res) => {
  if (!existsSync(COOKIES_FILE)) {
    return res.status(400).json({ error: '本地尚无已保存的 Cookie，请先导入或从浏览器同步。' });
  }
  const text = readFileSync(COOKIES_FILE, 'utf8');
  const result = await pushCookiesToCloud(text);
  if (!result.ok) {
    return res.status(400).json({ error: result.error || '推送到云端失败' });
  }
  return res.json({ success: true, ...result });
});

app.post('/api/cookies', async (req, res) => {
  try {
    const body = typeof req.body === 'string' ? req.body : '';
    const mode = req.query.mode === 'merge' ? 'merge' : 'replace';
    const source = req.query.source === 'extension' ? 'extension' : 'manual';
    const result = await mergeAndSaveCookies(body, { mode, source });

    if (result.empty) {
      if (mode === 'merge') {
        return res.json({
          success: true,
          ...result.info,
          message: '未检测到可合并的新 Cookie 记录。',
        });
      }
      return res.status(400).json({ error: 'Cookie 格式无效。请粘贴从浏览器扩展导出的 Netscape 格式 cookies.txt 内容。' });
    }

    const { info, count } = result;
    const parts = [];
    if (info.youtubeLoggedIn) parts.push('YouTube 已登录');
    if (info.bilibiliLoggedIn) parts.push('B站 已登录');

    res.json({
      success: true,
      language: getSettings().language,
      isLoggedIn: info.isLoggedIn,
      youtubeLoggedIn: info.youtubeLoggedIn,
      bilibiliLoggedIn: info.bilibiliLoggedIn,
      loginTokenCount: info.tokenCount,
      message: parts.length
        ? `导入成功：检测到 ${parts.join('、')}。Cookie 已生效。`
        : `已写入 ${count} 条记录，但未检测到 YouTube 或 B站 登录态令牌。请先在浏览器中登录账号后重试。`,
    });
  } catch (err) {
    console.error('Cookie upload error:', err);
    res.status(500).json({ error: 'Cookie 导入失败：' + err.message });
  }
});

app.post('/api/cookies/test', requireAuth, async (req, res) => {
  if (!existsSync(COOKIES_FILE)) {
    cookieHealth = { state: 'none', note: '尚未导入 Cookie', checkedAt: Date.now() };
    return res.json({ ok: true, valid: false, stale: false, message: '尚未导入 Cookie。', health: cookieHealth });
  }
  const testUrl = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
  const tmpCookie = prepareTempCookiesFile();
  try {
    const b = buildBaseArgs(true, { cookieFilePath: tmpCookie, targetUrl: testUrl, fastInfo: true });
    const { stderr } = await execFileAsync(YT_DLP_PATH, b.concat(['--simulate', '--print', '%(id)s', testUrl]), {
      env: spawnEnv,
      windowsHide: true,
      timeout: 35000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const warn = String(stderr || '');
    if (isCookieInvalidText(warn)) {
      cookieHealth = { state: 'stale', note: 'YouTube Cookie 已在浏览器轮换失效，请刷新 YouTube 页面或重新同步', checkedAt: Date.now() };
      return res.json({ ok: true, valid: false, stale: true, message: cookieHealth.note, health: cookieHealth });
    }
    cookieHealth = { state: 'ok', note: 'YouTube Cookie 当前有效', checkedAt: Date.now() };
    return res.json({ ok: true, valid: true, stale: false, message: 'Cookie 检测通过 ✓', health: cookieHealth });
  } catch (err) {
    const errText = [err?.stderr, err?.message].filter(Boolean).join('\n');
    if (isCookieInvalidText(errText)) {
      cookieHealth = { state: 'stale', note: 'YouTube Cookie 已失效或触发人机验证，请刷新浏览器页面重新同步', checkedAt: Date.now() };
      return res.json({ ok: true, valid: false, stale: true, message: cookieHealth.note, health: cookieHealth });
    }
    return res.status(500).json({ error: infoErrorMessage(err) });
  } finally {
    cleanupTempFile(tmpCookie);
  }
});

app.post('/api/cookies/import-browser', requireAuth, async (req, res) => {
  const browser = String(req.body?.browser || '').toLowerCase().trim();
  if (!['firefox', 'edge', 'chrome'].includes(browser)) {
    return res.status(400).json({ error: '不支持的浏览器类型' });
  }
  const tmpOut = join(tmpdir(), `dd-bck-${crypto.randomUUID()}.txt`);
  const probeUrl = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
  try {
    const args = [
      '--cookies-from-browser', browser,
      '--cookies', tmpOut,
      '--skip-download',
      '--no-warnings',
      '--cache-dir', YTDLP_CACHE_DIR,
    ];
    const proxy = getProxyForUrl(probeUrl);
    if (proxy) args.push('--proxy', proxy);
    args.push(probeUrl);

    await execFileAsync(YT_DLP_PATH, args, {
      env: spawnEnv,
      windowsHide: true,
      timeout: 35000,
      maxBuffer: 16 * 1024 * 1024,
    }).catch((err) => {
      if (!existsSync(tmpOut) || statSync(tmpOut).size < 20) throw err;
    });

    if (!existsSync(tmpOut) || statSync(tmpOut).size < 20) {
      return res.status(400).json({ error: `未从 ${browser} 提取到 Cookie，请确认浏览器已登录对应站点。` });
    }
    const raw = readFileSync(tmpOut, 'utf8');
    const result = await mergeAndSaveCookies(raw, { mode: 'merge', source: browser });
    const parts = [];
    if (result.info.youtubeLoggedIn) parts.push('YouTube 已登录');
    if (result.info.bilibiliLoggedIn) parts.push('B站 已登录');
    return res.json({
      success: true,
      ...result.info,
      message: parts.length
        ? `已从 ${browser} 导入并合并（${parts.join('、')}）`
        : `已从 ${browser} 提取 ${result.count} 条记录（未检测到登录态令牌）`,
    });
  } catch (err) {
    const detail = [err?.stderr, err?.message].filter(Boolean).join('\n');
    if (/dpapi|decrypt|could not copy|app-bound|permission/i.test(detail)) {
      return res.status(400).json({
        error: `${browser} 在新版 Windows 上启用了 Cookie 加密锁，外部程序无法直接解密本地数据库。请改用内置「浏览器助手」扩展一键自动同步！`,
      });
    }
    return res.status(500).json({ error: `从 ${browser} 导入失败：` + detail.slice(0, 240) });
  } finally {
    cleanupTempFile(tmpOut);
  }
});

app.delete('/api/cookies', requireAuth, (req, res) => {
  try {
    if (existsSync(COOKIES_FILE)) unlinkSync(COOKIES_FILE);
    cookieInfoCache = { mtime: 0, info: null };
    infoCache.clear();
    bilibili.clearCookieCache();
    cookieHealth = { state: 'unknown', note: '', checkedAt: 0 };
    saveCookieMeta({ source: null, ts: Date.now(), isLoggedIn: false, youtubeLoggedIn: false, bilibiliLoggedIn: false, tokenCount: 0 });
    res.json({ success: true, message: 'Cookie 已清除' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/open-extension-folder', requireAuth, (req, res) => {
  try {
    if (!existsSync(EXT_DIR)) return res.status(404).json({ error: '扩展目录不存在（browser-extension）。' });
    openPathInOS(EXT_DIR, { env: cleanEnv });
    res.json({ success: true, path: EXT_DIR });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- yt-dlp base args & fast extraction ----------
const sanitizedCookieCache = { mtimeMs: 0, size: 0 };

function isYouTubeUrl(u) {
  return /(^|\.)(youtube\.com|youtu\.be)/i.test(String(u || ''));
}

function shouldPreferNativeYtDlp(rawUrl) {
  const u = String(rawUrl || '');
  return isYouTubeUrl(u) || /\.m3u8(\?|$)/i.test(u);
}

function prepareTempCookiesFile() {
  try {
    if (!existsSync(COOKIES_FILE)) return null;
    const st = statSync(COOKIES_FILE);
    if (
      st.mtimeMs === sanitizedCookieCache.mtimeMs &&
      st.size === sanitizedCookieCache.size &&
      existsSync(SANITIZED_COOKIES_FILE)
    ) {
      return SANITIZED_COOKIES_FILE;
    }
    const raw = readFileSync(COOKIES_FILE, 'utf8');
    const fallbackExp = String(Math.floor(Date.now() / 1000) + 86400);
    const lines = raw.split(/\r?\n/).map((line) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return line;
      const parts = t.split('\t');
      if (parts.length >= 7 && (parts[4] === '0' || !parts[4])) {
        parts[4] = fallbackExp;
        return parts.join('\t');
      }
      return t;
    });
    writeFileSync(SANITIZED_COOKIES_FILE, lines.join('\n') + '\n', 'utf8');
    sanitizedCookieCache.mtimeMs = st.mtimeMs;
    sanitizedCookieCache.size = st.size;
    return SANITIZED_COOKIES_FILE;
  } catch {
    return null;
  }
}

function cleanupTempFile(p) {
  if (!p || p === SANITIZED_COOKIES_FILE) return;
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

function buildBaseArgs(
  useCookies = false,
  { remoteEjs = false, impersonate = false, clients = null, cookieFilePath = null, targetUrl = '', fastInfo = false } = {},
) {
  const s = getSettings();
  const base = [
    '--js-runtimes', `node:${NODE_PATH}`,
    '--ffmpeg-location', BIN_DIR.replace(/\\/g, '/'),
    '--cache-dir', YTDLP_CACHE_DIR,
    '--no-playlist',
    '--socket-timeout', '15',
    '--force-ipv4',
    '--legacy-server-connect',
  ];
  const proxy = targetUrl ? getProxyForUrl(targetUrl) : getEffectiveProxy();
  if (proxy) base.push('--proxy', proxy);
  if (s.ignoreCertErrors) base.push('--no-check-certificates');
  if (impersonate) base.push('--impersonate', 'chrome');
  if (remoteEjs) base.push('--remote-components', 'ejs:github');

  if (fastInfo) {
    base.push('--no-warnings', '--no-check-formats', '--no-write-subs', '--skip-download');
    if (!targetUrl || isYouTubeUrl(targetUrl)) {
      const ytArgs = ['skip=translated_subs,hls'];
      if (clients) ytArgs.push(`player_client=${clients}`);
      base.push('--extractor-args', `youtube:${ytArgs.join(';')}`);
    }
  } else if (clients && (!targetUrl || isYouTubeUrl(targetUrl))) {
    base.push('--extractor-args', `youtube:player_client=${clients}`);
  }

  if (useCookies) {
    const ck = cookieFilePath && existsSync(cookieFilePath)
      ? cookieFilePath
      : (existsSync(COOKIES_FILE) ? COOKIES_FILE : null);
    if (ck) base.push('--cookies', ck);
  }
  return base;
}

const isBotBlock = err => {
  const s = (err?.stderr || err?.message || '').toLowerCase();
  return s.includes('sign in to confirm') || s.includes('bot') ||
    s.includes('429') || s.includes('too many') || s.includes('rate') ||
    s.includes('unavailable') || s.includes('temporarily');
};
const isSilentFail = err =>
  err && err.code === 1 && !(err.stdout || '').trim() && !(err.stderr || '').trim();
const isSslOrNetErr = err => {
  const s = (err?.stderr || err?.message || '').toLowerCase();
  return s.includes('unexpected_eof_while_reading') ||
    s.includes('eof occurred in violation of protocol') ||
    s.includes('ssl:') ||
    s.includes('connectionreset') ||
    s.includes('timed out');
};
const needsEjsFallback = err => {
  const s = (err?.stderr || err?.message || '').toLowerCase();
  return s.includes('n challenge solving failed') ||
    s.includes('remote-components') ||
    s.includes('challenge solver') ||
    s.includes('ejs');
};

async function runYtDlp(extraArgs, options = {}) {
  const { targetUrl = '', fastInfo = false, ...restOpts } = options;
  const execOpts = {
    env: spawnEnv,
    windowsHide: true,
    timeout: 90000,
    maxBuffer: 128 * 1024 * 1024,
    ...restOpts,
  };
  const hasCookies = existsSync(COOKIES_FILE);
  const tmpCookie = hasCookies ? prepareTempCookiesFile() : null;
  const runOnce = (useCk, opts = {}) => {
    const b = buildBaseArgs(useCk, { cookieFilePath: tmpCookie, targetUrl, fastInfo, ...opts });
    return execFileAsync(YT_DLP_PATH, b.concat(extraArgs), execOpts);
  };

  const knownStaleYt = hasCookies &&
    isYouTubeUrl(targetUrl) &&
    cookieHealth.state === 'stale' &&
    (Date.now() - (cookieHealth.checkedAt || 0) < 10 * 60 * 1000);

  try {
    if (knownStaleYt) {
      try {
        const res = await runOnce(false, {});
        return { ...res, usedCookieFallback: true };
      } catch (err) {
        if (isBotBlock(err)) {
          const res = await runOnce(false, { impersonate: true, fastInfo: false });
          return { ...res, usedCookieFallback: true };
        }
        throw err;
      }
    }

    try {
      const res = await runOnce(hasCookies, {});
      if (hasCookies) {
        if (isCookieInvalidText(res.stderr)) {
          cookieHealth = { state: 'stale', note: 'YouTube Cookie 已在浏览器中轮换失效', checkedAt: Date.now() };
        } else {
          cookieHealth = { state: 'ok', note: '', checkedAt: Date.now() };
        }
      }
      return { ...res, usedCookieFallback: false };
    } catch (err) {
      if (hasCookies && isCookieInvalidText(err?.stderr)) {
        cookieHealth = { state: 'stale', note: 'YouTube Cookie 已在浏览器中轮换失效', checkedAt: Date.now() };
      }
      if (isSslOrNetErr(err)) {
        const res = await runOnce(hasCookies, { impersonate: true });
        return { ...res, usedCookieFallback: false };
      }
      if (needsEjsFallback(err)) {
        const res = await runOnce(hasCookies, { remoteEjs: true });
        return { ...res, usedCookieFallback: false };
      }
      if (isBotBlock(err) || isCookieInvalidText(err?.stderr)) {
        if (hasCookies) {
          cookieHealth = { state: 'stale', note: 'Cookie 触发验证，已尝试免 Cookie 通道', checkedAt: Date.now() };
          try {
            const res = await runOnce(false, { fastInfo: false });
            return { ...res, usedCookieFallback: true };
          } catch {}
        }
        const res = await runOnce(false, { impersonate: true, fastInfo: false });
        return { ...res, usedCookieFallback: hasCookies };
      }
      throw err;
    }
  } finally {
    cleanupTempFile(tmpCookie);
  }
}

// ---------- Video task manager & concurrent queue ----------
const tasks = new Map();
const videoQueue = [];
let activeVideoCount = 0;

function videoSnapshot(task) {
  return {
    id: task.id,
    kind: task.kind || 'yt',
    type: task.type || 'video',
    url: task.url,
    title: task.title || '视频',
    author: task.author || '',
    thumbnail: task.thumbnail || '',
    fileName: task.fileName || '',
    filePath: task.status === 'completed' && task.fileName ? join(task.downloadsDir || DOWNLOADS_DIR, task.fileName) : '',
    downloadsDir: task.downloadsDir || DOWNLOADS_DIR,
    quality: task.quality || '',
    formatId: task.format || '',
    needsMerge: !!task.needsMerge,
    status: task.status,
    stageLabel: task.stageLabel || '',
    percent: task.percent || 0,
    downloaded: task.downloaded || 0,
    total: task.total || task.estSize || 0,
    speed: task.speed || 0,
    eta: task.eta || '',
    size: task.size || 0,
    error: task.error || '',
    errorCategory: task.errorCategory || '',
    createdAt: task.createdAt,
  };
}

function serializeVideoForPersist(task) {
  return {
    id: task.id,
    kind: 'yt',
    url: task.url,
    format: task.format,
    type: task.type || 'video',
    needsMerge: !!task.needsMerge,
    title: task.title || '视频',
    thumbnail: task.thumbnail || '',
    quality: task.quality || '',
    subtitleMode: task.subtitleMode || 'none',
    embedSubs: task.embedSubs !== false,
    embedMeta: !!task.embedMeta,
    clipStart: task.clipStart || '',
    clipEnd: task.clipEnd || '',
    estSize: task.estSize || 0,
    downloadsDir: task.downloadsDir || DOWNLOADS_DIR,
    status: ['downloading', 'merging', 'queued'].includes(task.status) ? 'paused' : task.status,
    percent: task.percent || 0,
    downloaded: task.downloaded || 0,
    total: task.total || 0,
    error: task.error || '',
    createdAt: task.createdAt,
  };
}

let persistTimer = null;
function writePendingTasksNow() {
  try {
    const videoPending = [...tasks.values()]
      .filter((t) => !['completed', 'cancelled'].includes(t.status))
      .map(serializeVideoForPersist);
    const genericPending = generic ? generic.serializeAll() : [];
    writeFileSync(PENDING_TASKS_FILE, JSON.stringify([...videoPending, ...genericPending], null, 2));
  } catch (e) {
    console.error('persistPendingTasks', e);
  }
}

function schedulePersistTasks() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    writePendingTasksNow();
  }, 800);
}

const batchRateLimiter = createRateLimiter({ minIntervalMs: 600, maxJitterMs: 500 });

function buildCompletedMediaIndex({ redownloadMissing = true } = {}) {
  const idx = new Map();
  for (const h of history) {
    if (!h || h.status !== 'completed') continue;
    const key = normalizeMediaKey(h.url, h.mediaId || '');
    if (!key) continue;
    const fp = resolveHistoryFilePath(h);
    const existsOnDisk = !!(fp && existsSync(fp));
    if (redownloadMissing && !existsOnDisk) continue;
    if (!idx.has(key)) {
      idx.set(key, {
        filePath: fp || '',
        fileName: h.fileName || '',
        existsOnDisk,
        createdAt: h.createdAt || 0,
      });
    }
  }
  return idx;
}

function buildActiveMediaKeySet() {
  const keys = new Set();
  for (const t of tasks.values()) {
    if (['queued', 'downloading', 'merging', 'paused'].includes(t.status)) {
      const k = normalizeMediaKey(t.url, t.mediaId || '');
      if (k) keys.add(k);
    }
  }
  for (const gt of generic.tasks.values()) {
    if (['queued', 'downloading', 'paused'].includes(gt.status)) {
      const k = normalizeMediaKey(gt.url);
      if (k) keys.add(k);
    }
  }
  return keys;
}

function pumpVideoQueue() {
  const s = getSettings();
  const maxC = s.maxConcurrent;
  batchRateLimiter.updateConfig({
    minIntervalMs: s.batchMinIntervalMs,
    maxJitterMs: Math.min(500, Math.max(120, Math.round(s.batchMinIntervalMs * 0.6))),
  });
  while (activeVideoCount < maxC && videoQueue.length > 0) {
    const task = videoQueue.shift();
    if (!task || task.status === 'cancelled' || task.status === 'paused' || task._running) continue;
    const needRateLimit = activeVideoCount > 0 || videoQueue.length > 0 || task._fromBatch;
    activeVideoCount++;
    (async () => {
      if (needRateLimit) {
        await batchRateLimiter.acquire();
        if (task.status === 'cancelled' || task.status === 'paused') return;
      }
      await runTaskDownload(task);
    })()
      .catch((e) => {
        task.status = 'error';
        task.error = String(e?.message || e);
        task.errorCategory = classifyFailureReason(task.error);
        finishClients(task, { type: 'error', message: task.error, errorCategory: task.errorCategory });
      })
      .finally(() => {
        activeVideoCount = Math.max(0, activeVideoCount - 1);
        pumpVideoQueue();
      });
  }
}

const INFO_OK_TTL = 30 * 60 * 1000;
const INFO_FAIL_TTL = 15 * 1000;
const INFO_JSON_TTL = 15 * 60 * 1000;
const infoCache = new Map();
const infoJsonCache = new Map(); // cacheKey -> { filePath, ts }
const infoInFlight = new Map();

function infoCacheKey(url) {
  try {
    const u = new URL(url);
    const id = u.searchParams.get('v') || u.searchParams.get('docid');
    if (id) return 'yt:' + id;
    const m = u.pathname.match(/(?:shorts|embed)\/([A-Za-z0-9_-]{6,})/);
    if (m) return 'yt:' + m[1];
    if (u.hostname.includes('youtu')) return 'yt:' + u.pathname;
  } catch {}
  return url;
}

function saveInfoJsonCache(key, rawObj) {
  try {
    if (!rawObj || !Array.isArray(rawObj.formats) || rawObj.formats.length === 0 || rawObj._type === 'playlist') {
      return;
    }
    const hash = crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 16);
    const filePath = join(INFO_JSON_DIR, `${hash}.info.json`);
    writeFileSync(filePath, JSON.stringify(rawObj), 'utf8');
    infoJsonCache.set(key, { filePath, ts: Date.now() });
  } catch {}
}

function getInfoJsonCachePath(url) {
  const key = infoCacheKey(url);
  const hit = infoJsonCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts >= INFO_JSON_TTL || !existsSync(hit.filePath)) {
    infoJsonCache.delete(key);
    return null;
  }
  return hit.filePath;
}

function invalidateInfoJsonCache(url) {
  const key = infoCacheKey(url);
  const hit = infoJsonCache.get(key);
  if (hit) {
    infoJsonCache.delete(key);
    try { if (existsSync(hit.filePath)) unlinkSync(hit.filePath); } catch {}
  }
}

function infoErrorMessage(err) {
  const stderr = (err?.stderr || err?.message || '').toString();
  const s = stderr.toLowerCase();
  if (isSslOrNetErr(err)) {
    return '代理连接被意外中断（SSL EOF / 网络超时），多为当前代理节点波动所致。请重试一次，或切换代理节点后再试。';
  }
  if (s.includes('sign in to confirm') || s.includes('bot')) {
    if (!existsSync(COOKIES_FILE)) {
      return '此视频需要登录验证。请点击「🍪 导入 Cookie」或安装「浏览器助手」扩展自动同步登录态。';
    }
    return 'YouTube 返回了人机验证（可能是当前网络/IP 被限流，或 Cookie 已失效）。请间隔 1–2 分钟再试，或更新 Cookie。';
  }
  if (s.includes('video unavailable') || s.includes('private video')) {
    return '视频不可用，可能是私享视频、已删除或受地区限制。';
  }
  if (isBotBlock(err) || isSilentFail(err) || !s.trim()) {
    return '目标站点暂时拒绝了该请求（可能被限流或需要验证）。请稍候重试或检查网络/代理设置。';
  }
  const errLines = stderr.split(/\r?\n/).filter((l) => /^ERROR:/i.test(l.trim()));
  const detail = errLines.length ? errLines.join(' ').slice(0, 280) : stderr.slice(0, 280);
  return '无法获取视频信息：' + detail;
}

const recentDiagLogs = [];
function redactSecrets(text) {
  return String(text || '')
    .replace(/([a-zA-Z0-9_-]*(?:cookie|authorization|token|password|dd-token|passwd|secret|apikey|api_key)[a-zA-Z0-9_-]*\s*[:=]\s*)[^\s;,&\r\n]+/gi, '$1[REDACTED]')
    .replace(/sk-[a-zA-Z0-9_-]{10,}/g, 'sk-[REDACTED]')
    .replace(/(:\/\/)([^:@/\s]+):([^@/\s]+)@/g, '$1[REDACTED]:[REDACTED]@');
}
function pushDiagLog(level, msg) {
  const line = `[${new Date().toISOString()}] [${String(level || 'INFO').toUpperCase()}] ${redactSecrets(msg).slice(0, 600)}`;
  recentDiagLogs.push(line);
  if (recentDiagLogs.length > 150) recentDiagLogs.shift();
}

const VALID_SUB_MODES = ['none', 'zh', 'en', 'bilingual', 'all'];
function normalizeClipTime(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  return /^\d{1,3}(:\d{1,2}){0,2}$/.test(s) ? s : '';
}
function parseClipSeconds(v) {
  const norm = normalizeClipTime(v);
  if (!norm) return null;
  const parts = norm.split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) {
    if (parts[1] >= 60) return null;
    return parts[0] * 60 + parts[1];
  }
  if (parts[1] >= 60 || parts[2] >= 60) return null;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function createTask({
  url, format, type, needsMerge, title, thumbnail = '', quality = '', taskId, estSize,
  subtitleMode = 'none', embedSubs = true, embedMeta = false, clipStart = '', clipEnd = '',
  subFolder = '', author = '', mediaId = '', kind = 'yt', fromBatch = false,
}) {
  const id = taskId || crypto.randomUUID().slice(0, 8);
  const taskType = type || 'video';
  const targetDir = resolveTargetDirForType(taskType, subFolder);
  const outputTemplate = join(targetDir, `${id}.%(ext)s`);
  const safeSubMode = VALID_SUB_MODES.includes(subtitleMode) ? subtitleMode : 'none';
  const cStart = normalizeClipTime(clipStart);
  const cEnd = normalizeClipTime(clipEnd);
  let displayQuality = quality || '';
  if (cStart || cEnd) {
    const rangeTag = `${cStart || '0:00'}-${cEnd || 'END'}`;
    displayQuality = displayQuality ? `${displayQuality} · ${rangeTag}` : rangeTag;
  }
  const task = {
    id,
    kind,
    url,
    format,
    type: type || 'video',
    needsMerge: needsMerge === 'true' || needsMerge === true,
    title: title || 'video',
    author: String(author || '').trim(),
    mediaId: String(mediaId || '').trim(),
    subFolder: String(subFolder || '').trim(),
    _fromBatch: !!fromBatch,
    thumbnail: thumbnail || '',
    quality: displayQuality,
    subtitleMode: safeSubMode,
    embedSubs: embedSubs !== false && embedSubs !== 'false',
    embedMeta: embedMeta === true || embedMeta === 'true',
    clipStart: cStart,
    clipEnd: cEnd,
    estSize: Number(estSize) || 0,
    downloadsDir: targetDir,
    fileName: '',
    size: 0,
    status: 'queued',
    stageLabel: '',
    _streamIndex: 0,
    percent: 0,
    downloaded: 0,
    total: Number(estSize) || 0,
    speed: 0,
    eta: '',
    outputTemplate,
    child: null,
    sseClients: new Set(),
    error: '',
    errorCategory: '',
    _err: '',
    _running: false,
    createdAt: Date.now(),
  };
  tasks.set(id, task);
  emitGlobal({ type: 'task_event', event: 'created', task: videoSnapshot(task) });
  schedulePersistTasks();
  return task;
}

function withTaskId(task, event) {
  return event.id ? event : { ...event, id: task.id };
}

function broadcast(task, event) {
  const payload = withTaskId(task, event);
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of task.sseClients) {
    try { res.write(data); } catch {}
  }
  emitGlobal({ type: 'task_event', event: payload.type || 'update', task: videoSnapshot(task) });
}

function finishClients(task, event) {
  const payload = withTaskId(task, event);
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of task.sseClients) {
    try { res.write(data); res.end(); } catch {}
  }
  task.sseClients.clear();
  emitGlobal({ type: 'task_event', event: payload.type || 'done', task: videoSnapshot(task) });
  schedulePersistTasks();
}

function parseSizeToBytes(s) {
  if (!s) return 0;
  const m = String(s).trim().match(/^([\d.]+)\s*([KMG])?i?B$/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const u = (m[2] || '').toUpperCase();
  const mult = u === 'G' ? 1024 ** 3 : u === 'M' ? 1024 ** 2 : u === 'K' ? 1024 : 1;
  return Math.round(n * mult);
}

function parseSpeedToBps(s) {
  if (!s) return 0;
  return parseSizeToBytes(String(s).replace(/\/s$/i, ''));
}

function parseProgressLine(line) {
  const m = line.match(/\[download\]\s+([\d.]+)%\s+of\s+~?([\d.]+\s*\w*i?B)(?:\s+at\s+([\d.]+\s*\w*i?B\/s))?(?:\s+ETA\s+([\d:]+))?/);
  if (!m) return null;
  return {
    percent: parseFloat(m[1]),
    total: parseSizeToBytes(m[2]),
    speed: parseSpeedToBps(m[3]),
    eta: m[4] || '',
  };
}

function parseAria2ProgressLine(line) {
  // Match aria2c console summary line like: [#1a2b3c 12.3MiB/50.0MiB(24%) CN:16 DL:8.5MiB ETA:4s]
  const m = line.match(/(?:SIZE:)?([\d.]+\s*[KMG]?i?B)\/([\d.]+\s*[KMG]?i?B)\((\d+(?:\.\d+)?)%\).*?\bDL:([\d.]+\s*[KMG]?i?B)/i);
  if (!m) return null;
  const downloaded = parseSizeToBytes(m[1]);
  const total = parseSizeToBytes(m[2]);
  const percent = parseFloat(m[3]);
  const speed = parseSizeToBytes(m[4]);
  return {
    percent: Number.isFinite(percent) ? percent : (total > 0 ? (downloaded / total) * 100 : 0),
    downloaded,
    total,
    speed,
    eta: '',
  };
}

function isTwoStageTask(task) {
  if (task.type === 'audio') return false;
  return !!(task.needsMerge || !task.format || task.format === 'best' || String(task.format).includes('+'));
}

function handleLine(task, line) {
  if (/\[download\]\s+Destination:|has already been downloaded/i.test(line)) {
    task._streamIndex = Math.min(2, (task._streamIndex || 0) + 1);
    task._speedTracker?.resetDiskWindow();
    if (isTwoStageTask(task)) {
      if (task._streamIndex === 1) {
        task.stageLabel = '下载视频 (1/2)';
      } else {
        task.stageLabel = '下载音频 (2/2)';
        task.percent = Math.max(task.percent || 0, 85);
      }
      task.status = 'downloading';
      broadcast(task, { type: 'status', status: 'downloading', stageLabel: task.stageLabel, percent: task.percent });
    }
    return;
  }
  if (/\[Merger\]|Merging formats|ExtractAudio|\[Fixup/i.test(line)) {
    if (task.status !== 'completed') {
      task._speedTracker?.reset();
      task.status = 'merging';
      task.stageLabel = task.type === 'audio' ? '转换 MP3 中' : '合并中';
      task.percent = Math.max(task.percent || 0, 97);
      task.speed = 0;
      task.eta = '';
      broadcast(task, {
        type: 'status',
        status: 'merging',
        stageLabel: task.stageLabel,
        percent: task.percent,
        speed: 0,
        eta: '',
      });
    }
    return;
  }
  const p = parseProgressLine(line) || parseAria2ProgressLine(line);
  if (p) {
    const now = Date.now();
    const twoStage = isTwoStageTask(task);
    const stage = (task._streamIndex || 1) >= 2 ? 2 : 1;
    let mappedPct;
    if (twoStage) {
      if (stage === 1) {
        task.stageLabel = task.stageLabel || '下载视频 (1/2)';
        mappedPct = p.percent * 0.85;
      } else {
        task.stageLabel = '下载音频 (2/2)';
        mappedPct = 85 + p.percent * 0.12;
      }
    } else {
      mappedPct = Math.min(99, p.percent);
    }
    task.percent = Math.max(task.percent || 0, Math.min(99, mappedPct));
    if (stage === 1 || !twoStage) {
      task.total = p.total || task.total;
      const reportedDl = p.downloaded != null ? p.downloaded : (task.total ? Math.round(task.total * p.percent / 100) : 0);
      if (reportedDl > 0) task.downloaded = Math.max(task.downloaded || 0, reportedDl);
    } else {
      task.downloaded = Math.max(task.downloaded || 0, Math.round((task.total || 0) * task.percent / 100));
    }

    const smoothSpeed = task._speedTracker
      ? task._speedTracker.recordReported(p.speed || 0, now)
      : (p.speed || 0);
    task.speed = smoothSpeed;
    if (task.total > 0 && task.downloaded < task.total && task._speedTracker) {
      task.eta = task._speedTracker.computeEta(task.total - task.downloaded, now) || p.eta || '';
    } else {
      task.eta = p.eta || '';
    }
    task.status = 'downloading';
    broadcast(task, {
      type: 'progress',
      percent: task.percent,
      downloaded: task.downloaded,
      total: task.total,
      speed: task.speed,
      eta: task.eta,
      stageLabel: task.stageLabel,
      status: 'downloading',
    });
  }
}

async function sumPartialBytes(task) {
  const dir = task.downloadsDir || DOWNLOADS_DIR;
  try {
    const files = await readdir(dir);
    let total = 0;
    for (const f of files) {
      if (f.startsWith(task.id + '.') && !/\.(aria2|ytdl|tmp)$/i.test(f)) {
        try { total += (await statAsync(join(dir, f))).size; } catch {}
      }
    }
    return total;
  } catch {
    return 0;
  }
}

function formatEta(sec) {
  return formatEtaSeconds(sec);
}

function startProgressMonitor(task) {
  if (!task._speedTracker) task._speedTracker = createSpeedTracker();
  let last = { bcastPct: -1, bcastTime: 0 };
  task._pollTimer = setInterval(async () => {
    if (['merging', 'completed', 'error', 'paused', 'cancelled'].includes(task.status)) {
      stopProgressMonitor(task);
      return;
    }
    let bytes = 0;
    try { bytes = await sumPartialBytes(task); } catch { return; }
    if (bytes === 0) return;
    const total = task.total || task.estSize || 0;
    const now = Date.now();
    task._speedTracker.recordDiskBytes(bytes, now);
    const speed = task._speedTracker.getSpeed(now);

    const rawPct = total ? Math.min(100, (bytes / total) * 100) : 0;
    const twoStage = isTwoStageTask(task);
    const stage = (task._streamIndex || 1) >= 2 ? 2 : 1;
    const mappedPct = twoStage
      ? (stage === 1 ? rawPct * 0.85 : Math.max(85, Math.min(97, rawPct)))
      : Math.min(99, rawPct);
    const pct = Math.max(task.percent || 0, mappedPct);
    const changed = Math.abs(pct - last.bcastPct) >= 0.2 || (now - last.bcastTime) > 550;
    if (!changed && pct < 100) return;
    last.bcastPct = pct;
    last.bcastTime = now;
    task.status = 'downloading';
    task.downloaded = Math.max(task.downloaded || 0, bytes);
    task.total = total || task.total;
    task.percent = pct;
    task.speed = speed;
    task.eta = (task.total > task.downloaded)
      ? task._speedTracker.computeEta(task.total - task.downloaded, now)
      : '';
    broadcast(task, {
      type: 'progress',
      percent: pct,
      downloaded: task.downloaded,
      total: task.total,
      speed,
      eta: task.eta,
      stageLabel: task.stageLabel,
      status: 'downloading',
    });
  }, 500);
}

function stopProgressMonitor(task) {
  if (task._pollTimer) { clearInterval(task._pollTimer); task._pollTimer = null; }
}

function getDownloaderArgs(targetUrl = '', useAria2 = true) {
  const s = getSettings();
  const conns = s.connections || 16;
  const speedLimitKB = Math.max(0, parseInt(s.speedLimit, 10) || 0);
  const proxy = targetUrl ? getProxyForUrl(targetUrl) : getEffectiveProxy();
  if (useAria2 && existsSync(ARIA2C_PATH) && !process.env.NO_ARIA2C) {
    const aArgs = [
      `-x ${conns}`, `-s ${conns}`, '-k 1M', '-c',
      '--file-allocation=none',
      '--disk-cache=32M',
      '--lowest-speed-limit=10K',
      '--async-dns=true',
      '--enable-http-pipelining=true',
      '--max-tries=5', '--retry-wait=3', '--timeout=20', '--connect-timeout=15',
      '--console-log-level=warn',
      '--summary-interval=1',
    ];
    if (speedLimitKB > 0) aArgs.push(`--max-overall-download-limit=${speedLimitKB}K`);
    if (proxy) aArgs.push(`--all-proxy=${proxy}`);
    return ['--external-downloader', 'aria2c', '--external-downloader-args', `aria2c:${aArgs.join(' ')}`];
  }
  const nativeArgs = [
    '-N', String(Math.min(16, conns)),
    '--http-chunk-size', '10M',
    '--buffer-size', '64K',
  ];
  if (speedLimitKB > 0) nativeArgs.push('-r', `${speedLimitKB}K`);
  return nativeArgs;
}

function buildDownloadArgs(task, { useAria2 = true, infoJsonPath = null } = {}) {
  const hasClip = !!(task.clipStart || task.clipEnd);
  const hasSubs = !!(task.subtitleMode && task.subtitleMode !== 'none');
  const args = [
    '--newline', '--output', task.outputTemplate, '--no-mtime',
    '--retries', '5', '--fragment-retries', '8', '--retry-sleep', '2',
    '--ignore-errors',
  ];
  args.push(...getDownloaderArgs(task.url, hasClip ? false : useAria2));
  if (task.type === 'audio') {
    const audioFmt = (task.format && task.format !== 'best') ? task.format : 'bestaudio/best';
    args.push('-f', audioFmt, '-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else {
    const hasCompositeFmt = task.format && (/[+/]/.test(String(task.format)) || task.format === 'best');
    if (task.needsMerge && task.format && !hasCompositeFmt) {
      args.push('-f', `${task.format}+bestaudio[ext=m4a]/${task.format}+bestaudio/best`);
    } else if (task.format && task.format !== 'best' && task.format !== 'bestvideo+bestaudio/best') {
      args.push('-f', task.format);
    } else {
      args.push('-f', 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best');
    }
    args.push('--remux-video', 'mp4', '--merge-output-format', 'mp4');
  }

  if (hasClip) {
    args.push('--download-sections', `*${task.clipStart || '0'}-${task.clipEnd || 'inf'}`, '--force-keyframes-at-cuts');
  }
  if (hasSubs) {
    const subLangMap = {
      zh: 'zh-Hans,zh-Hant,zh.*,zh',
      en: 'en.*,en',
      bilingual: 'zh-Hans,zh-Hant,zh.*,zh,en.*,en',
      all: 'all',
    };
    const subLangs = subLangMap[task.subtitleMode] || 'zh-Hans,zh-Hant,zh.*,zh';
    args.push('--write-subs', '--write-auto-subs', '--sub-langs', subLangs, '--sub-format', 'srt/best', '--convert-subs', 'srt');
    if (task.embedSubs !== false && task.type !== 'audio') {
      args.push('--embed-subs');
    }
  }
  if (task.embedMeta) {
    args.push('--embed-thumbnail', '--add-metadata', '--convert-thumbnails', 'jpg');
  }

  if (infoJsonPath && existsSync(infoJsonPath) && !hasClip && !hasSubs) {
    args.push('--load-info-json', infoJsonPath);
  } else {
    args.push(task.url);
  }
  return args;
}

function attemptStream(useCookies, opts, extra, task) {
  return new Promise((resolveP, rejectP) => {
    const tmpCookie = useCookies ? prepareTempCookiesFile() : null;
    const b = buildBaseArgs(useCookies, { targetUrl: task.url, ...(opts || {}), cookieFilePath: tmpCookie });
    const child = spawn(YT_DLP_PATH, b.concat(extra), { env: spawnEnv, windowsHide: true, detached: !IS_WIN });
    task.child = child;
    task._kill = () => killProcessTree(child);
    let buffer = '';
    const onData = (chunk) => {
      const txt = chunk.toString();
      task._err += txt;
      if (task._err.length > 6000) task._err = task._err.slice(-6000);
      buffer += txt;
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        handleLine(task, line);
      }
    };
    child.stderr.on('data', onData);
    child.stdout.on('data', onData);
    child.on('error', (e) => { cleanupTempFile(tmpCookie); rejectP(e); });
    child.on('close', (code) => { cleanupTempFile(tmpCookie); resolveP(code == null ? 1 : code); });
  });
}

async function findTaskFile(task) {
  const dir = task.downloadsDir || DOWNLOADS_DIR;
  const files = await readdir(dir);
  const matched = files.filter(f => f.startsWith(task.id + '.') && !/\.(part|ytdl|tmp|aria2)$/i.test(f));
  const cands = await Promise.all(
    matched.map(async (f) => {
      try {
        const st = await statAsync(join(dir, f));
        return { name: f, mtime: st.mtimeMs };
      } catch {
        return { name: f, mtime: 0 };
      }
    })
  );
  cands.sort((a, b) => b.mtime - a.mtime);
  return cands.length ? join(dir, cands[0].name) : null;
}

function renameToReadableFile(srcPath, task) {
  const ext = extname(srcPath) || (task.type === 'audio' ? '.mp3' : '.mp4');
  const s = getSettings();
  const baseStem = renderFilenameTemplate(s.filenameTemplate, {
    title: task.title,
    author: task.author || task.subFolder || '',
    id: task.mediaId || task.id,
    quality: task.quality || '',
    date: new Date(task.createdAt || Date.now()),
  });
  let candidate = `${baseStem}${ext}`;
  let dstPath = join(dirname(srcPath), candidate);
  if (srcPath === dstPath) return srcPath;
  if (existsSync(dstPath)) {
    candidate = `${baseStem}_${task.id}${ext}`;
    dstPath = join(dirname(srcPath), candidate);
  }
  try {
    if (existsSync(dstPath)) unlinkSync(dstPath);
    renameSync(srcPath, dstPath);
    return dstPath;
  } catch {
    return srcPath;
  }
}

async function runTaskDownload(task) {
  if (task._running || task.status === 'cancelled' || task.status === 'completed' || task.status === 'paused') return;
  task._running = true;
  task._streamIndex = 0;
  task._speedTracker = createSpeedTracker();
  task.stageLabel = isTwoStageTask(task) ? '下载视频 (1/2)' : '';
  task.status = 'downloading';
  task.error = '';
  task._err = '';
  broadcast(task, { type: 'status', status: 'downloading', stageLabel: task.stageLabel, percent: task.percent || 0 });
  schedulePersistTasks();

  startProgressMonitor(task);

  const isAria2Failure = (txt) => /aria2c exited with code|aria2c.*error/i.test(String(txt || ''));
  const isTransientNet = (txt) => isSslOrNetErr({ stderr: txt }) || /http error (403|429|5\d\d)|connection aborted|broken pipe|reset by peer/i.test(String(txt || ''));

  let code = 1;
  try {
    const hasCookies = existsSync(COOKIES_FILE);
    const hasClip = !!(task.clipStart || task.clipEnd);
    const hasSubs = !!(task.subtitleMode && task.subtitleMode !== 'none');

    // Fast native clean-stream path for Douyin & TikTok (Evil0ctal-style mirror failover + MIME guard + Range resume)
    const canUseDtkNative = douyinTikTok.isSupportedUrl(task.url) && !hasClip && !hasSubs;
    if (canUseDtkNative) {
      const abortCtrl = new AbortController();
      task._kill = () => abortCtrl.abort();
      try {
        const s = getSettings();
        const fileStem = renderFilenameTemplate(s.filenameTemplate, {
          title: task.title,
          author: task.author || task.subFolder || '',
          id: task.mediaId || task.id,
          quality: task.quality || '',
          date: new Date(task.createdAt || Date.now()),
        });
        let lastDtkProgressEmit = 0;
        const dlRes = await douyinTikTok.downloadTask(task, {
          destDir: task.downloadsDir || DOWNLOADS_DIR,
          fileStem,
          signal: abortCtrl.signal,
          onStage: (label) => {
            task.stageLabel = label;
            broadcast(task, { type: 'status', status: 'downloading', stageLabel: label, percent: task.percent || 0 });
          },
          onProgress: ({ downloaded, total }) => {
            try {
              const now = Date.now();
              const isDone = total > 0 && downloaded >= total;
              if (!isDone && now - lastDtkProgressEmit < 200) return;
              lastDtkProgressEmit = now;
              task.downloaded = downloaded || 0;
              task.total = total || task.total || 0;
              if (total > 0) task.percent = Math.min(99.9, Math.round((downloaded / total) * 1000) / 10);
              const speed = task._speedTracker ? task._speedTracker.recordDiskBytes(downloaded, now) : 0;
              const rem = Math.max(0, (total || 0) - (downloaded || 0));
              const eta = task._speedTracker
                ? task._speedTracker.computeEta(rem, now)
                : ((rem > 0 && speed > 0) ? formatEtaSeconds(Math.round(rem / speed)) : '');
              task.speed = speed;
              task.eta = eta;
              broadcast(task, {
                type: 'progress',
                percent: task.percent || 0,
                downloaded: task.downloaded,
                total: task.total,
                speed: task.speed,
                eta: task.eta,
              });
            } catch {}
          },
        });
        if (task.status === 'paused' || task.status === 'cancelled') {
          task._running = false;
          task.child = null;
          stopProgressMonitor(task);
          task._speedTracker?.reset();
          return;
        }
        task._running = false;
        task.child = null;
        stopProgressMonitor(task);
        task._speedTracker?.reset();
        task.status = 'completed';
        task.stageLabel = '';
        task.fileName = basename(dlRes.filePath);
        task.size = dlRes.fileSize || 0;
        task.downloaded = task.size;
        task.total = task.size;
        task.percent = 100;
        task.speed = 0;
        task.eta = '';
        pushDiagLog('info', `dtk-native done id=${task.id} host=${dlRes.host} resumes=${dlRes.resumes} album=${dlRes.isAlbum}`);
        addHistory({
          id: task.id,
          title: task.title,
          quality: task.quality,
          type: task.type,
          fileName: task.fileName,
          filePath: dlRes.filePath,
          url: task.url,
          thumbnail: task.thumbnail || '',
          ext: dlRes.isAlbum ? 'dir' : (task.fileName.includes('.') ? task.fileName.split('.').pop() : ''),
          size: task.size,
          createdAt: task.createdAt,
          status: 'completed',
        });
        finishClients(task, {
          type: 'done',
          id: task.id,
          fileName: task.fileName,
          filePath: dlRes.filePath,
          size: task.size,
          title: task.title,
          quality: task.quality,
          mediaType: task.type,
          engine: 'dtk-native',
        });
        return;
      } catch (dtkErr) {
        if (task.status === 'paused' || task.status === 'cancelled' || abortCtrl.signal.aborted) {
          task._running = false;
          task.child = null;
          stopProgressMonitor(task);
          task._speedTracker?.reset();
          return;
        }
        pushDiagLog('warn', `dtk-native fallback to yt-dlp id=${task.id}: ${dtkErr.message}`);
        task.url = canonicalizeFallbackUrl(task.url);
        if (task.format && String(task.format).startsWith('dtk-')) {
          task.format = task.type === 'audio' ? 'bestaudio/best' : 'bestvideo+bestaudio/best';
        }
        task._speedTracker?.reset();
        task.speed = 0;
        task.eta = '';
        task.stageLabel = '切换 yt-dlp 兜底引擎…';
        broadcast(task, { type: 'status', status: 'downloading', stageLabel: task.stageLabel, percent: 0, speed: 0, eta: '' });
      }
    }

    let curCookies = hasCookies && !(isYouTubeUrl(task.url) && cookieHealth.state === 'stale' && (Date.now() - (cookieHealth.checkedAt || 0) < 10 * 60 * 1000));
    let curAria2 = hasClip ? false : !shouldPreferNativeYtDlp(task.url);
    let curInfoJson = (hasClip || hasSubs) ? null : getInfoJsonCachePath(task.url);
    task._err = '';
    code = await attemptStream(curCookies, {}, buildDownloadArgs(task, { useAria2: curAria2, infoJsonPath: curInfoJson }), task);

    if (code !== 0 && task.status !== 'paused' && task.status !== 'cancelled' && curInfoJson) {
      invalidateInfoJsonCache(task.url);
      curInfoJson = null;
      task._speedTracker.reset();
      task._err = '';
      code = await attemptStream(curCookies, {}, buildDownloadArgs(task, { useAria2: curAria2, infoJsonPath: null }), task);
    }

    if (code !== 0 && task.status !== 'paused' && task.status !== 'cancelled') {
      const errLog = task._err;
      let retryOpts = null;
      if (isAria2Failure(errLog)) {
        curAria2 = false;
        task.stageLabel = '切换原生引擎重试 (2/3)…';
        retryOpts = {};
      } else if (curCookies && isCookieInvalidText(errLog)) {
        cookieHealth = { state: 'stale', note: 'YouTube Cookie 已在浏览器中轮换失效', checkedAt: Date.now() };
        curCookies = false;
        task.stageLabel = '免 Cookie 重试 (2/3)…';
        retryOpts = {};
      } else if (isSslOrNetErr({ stderr: errLog })) {
        task.stageLabel = '切换指纹重试 (2/3)…';
        retryOpts = { impersonate: true };
      } else if (needsEjsFallback({ stderr: errLog })) {
        task.stageLabel = '拉取挑战脚本重试 (2/3)…';
        retryOpts = { remoteEjs: true };
      }
      if (retryOpts) {
        task._speedTracker.reset();
        task.speed = 0;
        task.eta = '';
        broadcast(task, { type: 'status', status: 'downloading', stageLabel: task.stageLabel, percent: task.percent || 0, speed: 0, eta: '' });
        task._err = '';
        code = await attemptStream(curCookies, retryOpts, buildDownloadArgs(task, { useAria2: curAria2, infoJsonPath: null }), task);
      }
    }

    if (code !== 0 && task.status !== 'paused' && task.status !== 'cancelled' && isTransientNet(task._err)) {
      const retryCount = getSettings().batchRetryTimes;
      if (retryCount > 0) {
        try {
          code = await executeWithRetry(async (attempt) => {
            if (attempt === 0) {
              throw new Error(task._err || 'transient');
            }
            if (task.status === 'paused' || task.status === 'cancelled') return 1;
            task._err = '';
            const c = await attemptStream(curCookies, { impersonate: true }, buildDownloadArgs(task, { useAria2: false, infoJsonPath: null }), task);
            if (c !== 0) {
              const e = new Error(task._err || `yt-dlp exited ${c}`);
              e.exitCode = c;
              throw e;
            }
            return 0;
          }, {
            maxRetries: retryCount,
            delaysMs: [1000, 2000, 5000],
            shouldRetry: () => task.status !== 'paused' && task.status !== 'cancelled' && isTransientNet(task._err),
            onRetry: async (retryIdx, totalRetries, delayMs) => {
              task.stageLabel = `退避重试 (${retryIdx}/${totalRetries})…`;
              task._speedTracker.reset();
              task.speed = 0;
              task.eta = '';
              broadcast(task, { type: 'status', status: 'downloading', stageLabel: task.stageLabel, percent: task.percent || 0, speed: 0, eta: '' });
              pushDiagLog('info', `task ${task.id} retry ${retryIdx}/${totalRetries} in ${delayMs}ms`);
            },
          });
        } catch (retryErr) {
          code = retryErr?.exitCode || 1;
        }
      }
    }
  } catch (e) {
    task._err += (e.message || '') + '\n';
    code = 1;
  }

  task._running = false;
  task.child = null;
  stopProgressMonitor(task);
  task._speedTracker?.reset();

  if (task.status === 'paused' || task.status === 'cancelled') return;

  if (code === 0) {
    const found = await findTaskFile(task);
    if (found && statSync(found).size > 0) {
      const finalPath = renameToReadableFile(found, task);
      task.status = 'completed';
      task.stageLabel = '';
      task.fileName = finalPath.split(/[\\/]/).pop();
      task.size = statSync(finalPath).size;
      task.downloaded = task.size;
      task.total = task.size;
      task.percent = 100;
      task.speed = 0;
      task.eta = '';
      addHistory({
        id: task.id,
        title: task.title,
        quality: task.quality,
        type: task.type,
        fileName: task.fileName,
        filePath: finalPath,
        url: task.url,
        thumbnail: task.thumbnail || '',
        ext: task.fileName.includes('.') ? task.fileName.split('.').pop() : '',
        size: task.size,
        createdAt: task.createdAt,
        status: 'completed',
      });
      finishClients(task, {
        type: 'done',
        id: task.id,
        fileName: task.fileName,
        filePath: finalPath,
        size: task.size,
        title: task.title,
        quality: task.quality,
        mediaType: task.type,
      });
      return;
    }
  }

  task.status = 'error';
  task.speed = 0;
  task.eta = '';
  pushDiagLog('error', `download fail id=${task.id} url=${task.url} err=${(task._err || '').slice(-400)}`);
  console.error(`[download fail] id=${task.id} url=${task.url}\n${task._err.slice(-2000)}`);
  task.error = (task._err || '下载失败').split('\n').filter(Boolean).pop()?.slice(0, 400) || '下载失败';
  task.errorCategory = classifyFailureReason(task.error);
  finishClients(task, { type: 'error', message: task.error, errorCategory: task.errorCategory });
}

function sendSnapshot(task, res) {
  res.write(`data: ${JSON.stringify({
    type: 'snapshot',
    status: task.status,
    percent: task.percent,
    downloaded: task.downloaded,
    total: task.total,
    speed: task.speed,
    eta: task.eta,
    id: task.id,
    title: task.title,
    quality: task.quality,
    error: task.error,
  })}\n\n`);
}

// ---------- Generic HTTP download engine ----------
const generic = createGenericDownloader({
  getDownloadsDir: () => DOWNLOADS_DIR,
  getTargetDir: (type, subFolder) => resolveTargetDirForType(type || 'generic', subFolder),
  getSettings,
  getProxyForUrl,
  aria2cPath: ARIA2C_PATH,
  spawnEnv,
  historyStore: { add: addHistory },
  onEvent: (_task, payload, snapshot) => {
    emitGlobal({ type: 'task_event', event: payload.type || 'update', task: snapshot });
  },
  onPersist: schedulePersistTasks,
});

// Restore pending tasks from previous session
{
  try {
    if (existsSync(PENDING_TASKS_FILE)) {
      const saved = JSON.parse(readFileSync(PENDING_TASKS_FILE, 'utf8'));
      if (Array.isArray(saved)) {
        const genericList = [];
        for (const item of saved) {
          if (!item || !item.id || !item.url) continue;
          if (item.kind === 'generic') {
            genericList.push(item);
          } else if (item.kind === 'yt') {
            const dir = item.downloadsDir || DOWNLOADS_DIR;
            tasks.set(item.id, {
              id: item.id,
              url: item.url,
              format: item.format || 'bestvideo+bestaudio/best',
              type: item.type || 'video',
              needsMerge: !!item.needsMerge,
              title: item.title || '视频',
              thumbnail: item.thumbnail || '',
              quality: item.quality || '',
              subtitleMode: VALID_SUB_MODES.includes(item.subtitleMode) ? item.subtitleMode : 'none',
              embedSubs: item.embedSubs !== false,
              embedMeta: !!item.embedMeta,
              clipStart: normalizeClipTime(item.clipStart),
              clipEnd: normalizeClipTime(item.clipEnd),
              estSize: Number(item.estSize) || 0,
              downloadsDir: dir,
              fileName: '',
              size: 0,
              status: item.status === 'error' ? 'error' : 'paused',
              stageLabel: '',
              _streamIndex: 0,
              percent: Number(item.percent) || 0,
              downloaded: Number(item.downloaded) || 0,
              total: Number(item.total) || 0,
              speed: 0,
              eta: '',
              outputTemplate: join(dir, `${item.id}.%(ext)s`),
              child: null,
              sseClients: new Set(),
              error: item.error || '',
              _err: '',
              _running: false,
              createdAt: item.createdAt || Date.now(),
            });
          }
        }
        generic.restore(genericList);
      }
    }
  } catch (e) {
    console.error('restore pending tasks error', e);
  }
}

// ---------- Global tasks API & SSE ----------
app.get('/api/tasks', (req, res) => {
  const list = [
    ...[...tasks.values()].map(videoSnapshot),
    ...[...generic.tasks.values()].map(generic.snapshotOf),
  ].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  res.json(list);
});

app.get('/api/tasks/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  globalClients.add(res);
  const initial = [
    ...[...tasks.values()].map(videoSnapshot),
    ...[...generic.tasks.values()].map(generic.snapshotOf),
  ];
  res.write(`data: ${JSON.stringify({ type: 'snapshot', tasks: initial })}\n\n`);
  const hb = setInterval(() => {
    try { res.write(': keepalive\n\n'); } catch {}
  }, 25000);
  req.on('close', () => {
    clearInterval(hb);
    globalClients.delete(res);
  });
});

app.post('/api/tasks/pause-all', requireAuth, (req, res) => {
  let count = 0;
  for (const task of tasks.values()) {
    if (['queued', 'downloading', 'merging'].includes(task.status)) {
      task.status = 'paused';
      task.speed = 0;
      task.eta = '';
      task._speedTracker?.reset();
      stopProgressMonitor(task);
      if (task._running && task._kill) task._kill();
      const qi = videoQueue.indexOf(task);
      if (qi >= 0) videoQueue.splice(qi, 1);
      broadcast(task, { type: 'status', status: 'paused', percent: task.percent });
      count++;
    }
  }
  for (const task of generic.tasks.values()) {
    if (['queued', 'downloading'].includes(task.status)) {
      generic.pause(task);
      count++;
    }
  }
  schedulePersistTasks();
  res.json({ success: true, count });
});

app.post('/api/tasks/resume-all', requireAuth, (req, res) => {
  let count = 0;
  for (const task of tasks.values()) {
    if (['paused', 'error'].includes(task.status) && !task._running && task.kind !== 'live') {
      task.status = 'queued';
      task.error = '';
      task.errorCategory = '';
      if (!videoQueue.includes(task)) videoQueue.push(task);
      broadcast(task, { type: 'status', status: 'queued', percent: task.percent });
      count++;
    }
  }
  pumpVideoQueue();
  for (const task of generic.tasks.values()) {
    if (['paused', 'error'].includes(task.status) && !task._running) {
      generic.resume(task);
      count++;
    }
  }
  schedulePersistTasks();
  res.json({ success: true, count });
});

app.post('/api/tasks/retry-failed', requireAuth, (_req, res) => {
  let count = 0;
  for (const task of tasks.values()) {
    if (task.status === 'error' && !task._running && task.kind !== 'live') {
      task.status = 'queued';
      task.error = '';
      task.errorCategory = '';
      task.stageLabel = '';
      if (!videoQueue.includes(task)) videoQueue.push(task);
      broadcast(task, { type: 'status', status: 'queued', percent: task.percent });
      count++;
    }
  }
  pumpVideoQueue();
  for (const task of generic.tasks.values()) {
    if (task.status === 'error' && !task._running) {
      generic.resume(task);
      count++;
    }
  }
  schedulePersistTasks();
  res.json({ ok: true, count });
});

// ---------- Video download control endpoints ----------
app.post('/api/download/start', (req, res) => {
  const {
    url, format, type = 'video', needsMerge, title = '视频', thumbnail = '', quality = '', estSize = 0,
    subtitleMode = 'none', embedSubs = true, embedMeta = false, clipStart = '', clipEnd = '',
    subFolder = '',
  } = req.body || {};
  if (!url) return res.status(400).json({ error: '缺少 url' });
  const rawStart = String(clipStart || '').trim();
  const rawEnd = String(clipEnd || '').trim();
  const cStart = normalizeClipTime(rawStart);
  const cEnd = normalizeClipTime(rawEnd);
  if (rawStart && !cStart) {
    return res.status(400).json({ error: '开始时间格式无效（示例：00:30 或 1:02:15）' });
  }
  if (rawEnd && !cEnd) {
    return res.status(400).json({ error: '结束时间格式无效（示例：01:45 或 1:05:00）' });
  }
  const sSec = cStart ? parseClipSeconds(cStart) : null;
  const eSec = cEnd ? parseClipSeconds(cEnd) : null;
  if (cStart && sSec === null) {
    return res.status(400).json({ error: '开始时间数值无效' });
  }
  if (cEnd && eSec === null) {
    return res.status(400).json({ error: '结束时间数值无效' });
  }
  if (sSec !== null && eSec !== null && eSec <= sSec) {
    return res.status(400).json({ error: '结束时间必须大于开始时间' });
  }
  const task = createTask({
    url, format, type, needsMerge, title, thumbnail, quality, estSize,
    subtitleMode, embedSubs, embedMeta, clipStart: cStart, clipEnd: cEnd, subFolder,
  });
  console.log(`[download/start] id=${task.id} type=${task.type} format=${task.format} url=${task.url}`);
  videoQueue.push(task);
  pumpVideoQueue();
  res.json({ taskId: task.id, task: videoSnapshot(task) });
});

app.post('/api/batch/enqueue', (req, res) => {
  const { items, format, subFolder = '', skipDownloaded = true, redownloadMissing } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: '缺少要下载的视频列表' });
  }
  const s = getSettings();
  const effectiveRedownloadMissing = typeof redownloadMissing === 'boolean' ? redownloadMissing : s.redownloadMissing;
  const completedIdx = skipDownloaded ? buildCompletedMediaIndex({ redownloadMissing: effectiveRedownloadMissing }) : new Map();
  const activeSet = buildActiveMediaKeySet();

  const fmt = format || {};
  const taskIds = [];
  const records = [];
  let skippedCount = 0;

  for (const item of items) {
    if (!item || !item.url) continue;
    const key = normalizeMediaKey(item.url, item.id || '');
    if (skipDownloaded && key && completedIdx.has(key)) {
      skippedCount++;
      records.push({ status: 'skipped', reason: 'already_downloaded' });
      continue;
    }
    if (key && activeSet.has(key)) {
      skippedCount++;
      records.push({ status: 'skipped', reason: 'already_in_queue' });
      continue;
    }
    if (key) activeSet.add(key);
    const task = createTask({
      url: item.url,
      format: fmt.formatId || 'bestvideo+bestaudio/best',
      type: fmt.type || 'video',
      needsMerge: fmt.needsMerge !== false,
      title: item.title || '视频',
      author: item.author || '',
      mediaId: item.id || '',
      thumbnail: item.thumbnail || item.cover || '',
      quality: fmt.quality || '最佳',
      estSize: 0,
      subFolder: item.subFolder || subFolder || '',
      fromBatch: true,
    });
    videoQueue.push(task);
    taskIds.push(task.id);
    records.push({ status: 'enqueued' });
  }
  pumpVideoQueue();
  res.json({
    ok: true,
    count: taskIds.length,
    skippedCount,
    taskIds,
    reasonSummary: aggregateReasons(records),
  });
});

app.post('/api/batch/enqueue-links', (req, res) => {
  const { text = '', format, subFolder = '', skipDownloaded = true, redownloadMissing } = req.body || {};
  const parsed = parseMultiLinkText(text);
  if (!parsed.urls.length) {
    return res.status(400).json({ error: '未从输入内容中识别到有效的 http(s) 链接' });
  }
  const s = getSettings();
  const effectiveRedownloadMissing = typeof redownloadMissing === 'boolean' ? redownloadMissing : s.redownloadMissing;
  const completedIdx = skipDownloaded ? buildCompletedMediaIndex({ redownloadMissing: effectiveRedownloadMissing }) : new Map();
  const activeSet = buildActiveMediaKeySet();

  const fmt = format || {};
  const directFileRe = /\.(zip|rar|7z|tar|gz|iso|exe|msi|dmg|pkg|deb|rpm|apk|ipa|pdf|docx?|xlsx?|pptx?|mp3|flac|wav|m4a|aac|ogg|mp4|mkv|webm|mov|avi|flv)$/i;
  const videoHostRe = /(youtube\.com|youtu\.be|bilibili\.com|b23\.tv|douyin\.com|iesdouyin\.com|tiktok\.com|instagram\.com|twitter\.com|x\.com|twitch\.tv|xiaohongshu\.com)/i;
  const taskIds = [];
  const records = [];
  let skippedCount = parsed.duplicateCount;
  for (let i = 0; i < parsed.duplicateCount; i++) {
    records.push({ status: 'skipped', reason: 'duplicate_in_input' });
  }

  for (const url of parsed.urls) {
    const key = normalizeMediaKey(url);
    if (skipDownloaded && key && completedIdx.has(key)) {
      skippedCount++;
      records.push({ status: 'skipped', reason: 'already_downloaded' });
      continue;
    }
    if (key && activeSet.has(key)) {
      skippedCount++;
      records.push({ status: 'skipped', reason: 'already_in_queue' });
      continue;
    }
    if (key) activeSet.add(key);

    let isDirect = false;
    try {
      const u = new URL(url);
      isDirect = directFileRe.test(u.pathname) && !videoHostRe.test(u.hostname);
    } catch {}

    if (isDirect) {
      const gt = generic.start({ url, subFolder, autoStart: true });
      taskIds.push(gt.id);
    } else {
      const task = createTask({
        url,
        format: fmt.formatId || 'bestvideo+bestaudio/best',
        type: fmt.type || 'video',
        needsMerge: fmt.needsMerge !== false,
        title: url,
        quality: fmt.quality || '最佳',
        subFolder: subFolder || '',
        fromBatch: true,
      });
      videoQueue.push(task);
      taskIds.push(task.id);
    }
    records.push({ status: 'enqueued' });
  }
  pumpVideoQueue();
  res.json({
    ok: true,
    count: taskIds.length,
    skippedCount,
    duplicateInInputCount: parsed.duplicateCount,
    invalidLineCount: parsed.invalidLines,
    taskIds,
    reasonSummary: aggregateReasons(records),
  });
});

// ---------- Live Stream Segmented Recording ----------
function formatElapsedLabel(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
}

app.post('/api/live/start', requireAuth, async (req, res) => {
  const { url = '', title = '', segmentMinutes = 60, maxDurationMinutes = 0, subFolder = '' } = req.body || {};
  const liveUrl = String(url || '').trim();
  if (!liveUrl || !/^https?:\/\//i.test(liveUrl)) {
    return res.status(400).json({ error: '请输入有效的直播间或直播流 http(s) 链接' });
  }
  if (!existsSync(FFMPEG_PATH)) {
    return res.status(500).json({ error: '未找到内置 FFmpeg 组件' });
  }

  let streamUrl = liveUrl;
  let resolvedTitle = String(title || '').trim();
  let authorName = '';
  const isDirectStream = /\.(m3u8|flv|ts)(\?|$)/i.test(liveUrl);

  if (!isDirectStream) {
    const useCookies = existsSync(COOKIES_FILE);
    const tmpCookie = useCookies ? prepareTempCookiesFile() : null;
    try {
      const base = buildBaseArgs(useCookies, { cookieFilePath: tmpCookie, targetUrl: liveUrl });
      const { stdout } = await execFileAsync(YT_DLP_PATH, base.concat(['--dump-json', '--no-warnings', liveUrl]), {
        maxBuffer: 32 * 1024 * 1024,
        timeout: 30000,
        windowsHide: true,
        env: spawnEnv,
      });
      const firstLine = String(stdout || '').split('\n').find((l) => l.trim().startsWith('{'));
      if (firstLine) {
        const info = JSON.parse(firstLine);
        resolvedTitle = resolvedTitle || info.title || info.fulltitle || '';
        authorName = info.uploader || info.channel || '';
        if (info.url && /^https?:/i.test(info.url)) {
          streamUrl = info.url;
        } else if (Array.isArray(info.formats)) {
          const picked = [...info.formats].reverse().find((f) => f && f.url && /^https?:/i.test(f.url));
          if (picked) streamUrl = picked.url;
        }
      }
    } catch (err) {
      return res.status(500).json({ error: '解析直播流失败：' + (infoErrorMessage(err) || err.message) });
    } finally {
      cleanupTempFile(tmpCookie);
    }
  }

  const segMin = Math.min(180, Math.max(5, parseInt(segmentMinutes, 10) || 60));
  const maxMin = Math.min(720, Math.max(0, parseInt(maxDurationMinutes, 10) || 0));
  const targetSub = String(subFolder || '').trim() || sanitizeTitleForFilename(authorName || '直播录制');
  const displayTitle = resolvedTitle || `直播录制_${crypto.randomUUID().slice(0, 4)}`;

  const task = createTask({
    url: liveUrl,
    format: 'live',
    type: 'video',
    needsMerge: false,
    title: displayTitle,
    author: authorName,
    quality: `直播录制 · ${segMin}m分段`,
    subFolder: targetSub,
    kind: 'live',
  });

  const targetDir = task.downloadsDir;
  mkdirSync(targetDir, { recursive: true });
  const prefix = `${sanitizeTitleForFilename(displayTitle, task.id)}_${task.id}`;
  const outPattern = join(targetDir, `${prefix}_%Y%m%d_%H%M%S.mp4`);

  const proxy = getProxyForUrl(streamUrl);
  const ffArgs = [
    '-hide_banner', '-loglevel', 'warning',
    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
    ...(proxy && /^http/i.test(proxy) ? ['-http_proxy', proxy] : []),
    '-i', streamUrl,
    '-c', 'copy',
    '-f', 'segment',
    '-segment_time', String(segMin * 60),
    '-reset_timestamps', '1',
    '-strftime', '1',
    '-segment_format', 'mp4',
    '-movflags', '+faststart',
    outPattern,
  ];

  const child = spawn(FFMPEG_PATH, ffArgs, { env: spawnEnv, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  task.child = child;
  task._running = true;
  task._livePrefix = prefix;
  task._liveUserStop = false;
  task.status = 'downloading';
  task.stageLabel = '直播录制中 00:00';
  broadcast(task, { type: 'status', status: 'downloading', stageLabel: task.stageLabel, percent: 0 });

  const startedAt = Date.now();
  let ffErr = '';
  child.stderr?.on('data', (chunk) => {
    ffErr = (ffErr + chunk.toString('utf8')).slice(-800);
  });

  const listSegments = () => {
    try {
      return readdirSync(targetDir)
        .filter((n) => n.startsWith(prefix + '_') && /\.mp4$/i.test(n))
        .map((n) => join(targetDir, n))
        .sort();
    } catch {
      return [];
    }
  };

  let prevBytes = 0;
  let prevAt = startedAt;
  const monitor = setInterval(() => {
    if (!task._running) return;
    const now = Date.now();
    const segs = listSegments();
    let totalBytes = 0;
    for (const p of segs) {
      try { totalBytes += statSync(p).size; } catch {}
    }
    const dt = Math.max(0.5, (now - prevAt) / 1000);
    const speed = Math.max(0, Math.round((totalBytes - prevBytes) / dt));
    prevBytes = totalBytes;
    prevAt = now;
    task.downloaded = totalBytes;
    task.total = totalBytes;
    task.speed = speed;
    task.stageLabel = `直播录制中 ${formatElapsedLabel((now - startedAt) / 1000)} (${segs.length}段)`;
    broadcast(task, {
      type: 'progress',
      percent: 0,
      downloaded: totalBytes,
      total: totalBytes,
      speed,
      eta: '',
      stageLabel: task.stageLabel,
      status: 'downloading',
    });
  }, 1500);

  let maxTimer = null;
  if (maxMin > 0) {
    maxTimer = setTimeout(() => {
      task._stopLive?.();
    }, maxMin * 60 * 1000);
  }

  task._stopLive = () => {
    if (!task._running) return;
    task._liveUserStop = true;
    try { child.stdin?.write('q\n'); } catch {}
    setTimeout(() => {
      if (task._running) killProcessTree(child);
    }, 5000);
  };
  task._kill = task._stopLive;

  child.on('close', (code) => {
    clearInterval(monitor);
    if (maxTimer) clearTimeout(maxTimer);
    task._running = false;
    task.child = null;

    const segs = listSegments().filter((p) => {
      try { return statSync(p).size > 0; } catch { return false; }
    });

    if (segs.length > 0 && (task._liveUserStop || code === 0 || code === 255)) {
      let totalSize = 0;
      for (const segPath of segs) {
        let sz = 0;
        try { sz = statSync(segPath).size; } catch {}
        totalSize += sz;
        const fName = basename(segPath);
        const recId = segs.length === 1 ? task.id : `${task.id}_${basename(segPath, '.mp4').slice(-6)}`;
        addHistory({
          id: recId,
          title: segs.length > 1 ? `${task.title} (${fName.slice(-10, -4)})` : task.title,
          quality: task.quality,
          type: 'video',
          fileName: fName,
          filePath: segPath,
          url: task.url,
          thumbnail: '',
          ext: 'mp4',
          size: sz,
          createdAt: Date.now(),
          status: 'completed',
        });
      }
      const lastSeg = segs[segs.length - 1];
      task.status = 'completed';
      task.stageLabel = '';
      task.fileName = basename(lastSeg);
      task.size = totalSize;
      task.downloaded = totalSize;
      task.total = totalSize;
      task.percent = 100;
      task.speed = 0;
      finishClients(task, {
        type: 'done',
        id: task.id,
        fileName: task.fileName,
        filePath: lastSeg,
        size: totalSize,
        title: task.title,
        quality: task.quality,
        mediaType: 'video',
      });
      return;
    }

    task.status = 'error';
    task.speed = 0;
    task.error = ffErr.split('\n').filter(Boolean).pop()?.slice(0, 300) || '直播录制已中断或未收到流数据';
    task.errorCategory = classifyFailureReason(task.error);
    finishClients(task, { type: 'error', message: task.error, errorCategory: task.errorCategory });
  });

  res.json({ ok: true, taskId: task.id, task: videoSnapshot(task) });
});

app.post('/api/live/stop', requireAuth, (req, res) => {
  const id = String(req.body?.taskId || '').trim();
  const task = tasks.get(id);
  if (!task || task.kind !== 'live') {
    return res.status(404).json({ error: '未找到进行中的直播录制任务' });
  }
  task._stopLive?.();
  res.json({ ok: true, stopping: true, taskId: id });
});

app.post('/api/download/pause', (req, res) => {
  const task = tasks.get(req.body?.taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });
  task.status = 'paused';
  task.speed = 0;
  task.eta = '';
  task._speedTracker?.reset();
  stopProgressMonitor(task);
  const qi = videoQueue.indexOf(task);
  if (qi >= 0) videoQueue.splice(qi, 1);
  if (task._running && task._kill) task._kill();
  broadcast(task, { type: 'status', status: 'paused', percent: task.percent });
  schedulePersistTasks();
  res.json({ success: true });
});

app.post('/api/download/resume', (req, res) => {
  const task = tasks.get(req.body?.taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });
  if (task._running || task.status === 'completed') return res.json({ success: true });
  task.status = 'queued';
  task.error = '';
  if (!videoQueue.includes(task)) videoQueue.push(task);
  broadcast(task, { type: 'status', status: 'queued', percent: task.percent });
  schedulePersistTasks();
  pumpVideoQueue();
  res.json({ success: true });
});

app.post('/api/download/cancel', (req, res) => {
  const id = req.body?.taskId;
  const task = tasks.get(id);
  if (!task) return res.status(404).json({ error: 'task not found' });
  task.status = 'cancelled';
  task.speed = 0;
  task.eta = '';
  task._speedTracker?.reset();
  stopProgressMonitor(task);
  if (task._running && task._kill) task._kill();
  const qi = videoQueue.indexOf(task);
  if (qi >= 0) videoQueue.splice(qi, 1);
  finishClients(task, { type: 'cancelled', message: '已取消' });
  tasks.delete(id);
  schedulePersistTasks();
  const dir = task.downloadsDir || DOWNLOADS_DIR;
  setTimeout(async () => {
    try {
      const files = await readdir(dir);
      for (const f of files) {
        if (f.startsWith(id + '.')) {
          try { unlinkSync(join(dir, f)); } catch {}
        }
      }
    } catch {}
  }, 400);
  res.json({ success: true });
});

app.get('/api/download/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const q = req.query;
  const taskId = q.taskId;
  let task;

  if (taskId && tasks.has(taskId)) {
    task = tasks.get(taskId);
    if (task.status === 'completed') {
      res.write(`data: ${JSON.stringify({
        type: 'done', id: task.id, fileName: task.fileName, size: task.size,
        title: task.title, quality: task.quality, mediaType: task.type,
      })}\n\n`);
      res.end();
      return;
    }
    task.sseClients.add(res);
    sendSnapshot(task, res);
    if (!task._running && task.status !== 'queued') {
      task.status = 'queued';
      if (!videoQueue.includes(task)) videoQueue.push(task);
      pumpVideoQueue();
    }
  } else {
    task = createTask({
      url: q.url,
      format: q.format,
      type: q.type || 'video',
      needsMerge: q.needsMerge,
      title: q.title || '视频',
      quality: q.quality || '',
      taskId: taskId || undefined,
      estSize: q.estSize,
    });
    task.sseClients.add(res);
    sendSnapshot(task, res);
    videoQueue.push(task);
    pumpVideoQueue();
  }

  req.on('close', () => {
    if (task) task.sseClients.delete(res);
  });
});

// ---------- History endpoints ----------
app.get('/api/history', (req, res) => {
  res.json(history.slice(0, 300).map(h => {
    const fp = resolveHistoryFilePath(h);
    const missing = !(fp && existsSync(fp));
    return {
      id: h.id,
      title: h.title,
      quality: h.quality,
      type: h.type,
      fileName: h.fileName,
      filePath: h.filePath || '',
      url: h.url || '',
      thumbnail: h.thumbnail || '',
      ext: h.ext,
      size: h.size,
      createdAt: h.createdAt,
      status: h.status,
      missing,
    };
  }));
});

app.post('/api/history/clean-missing', requireAuth, (req, res) => {
  const before = history.length;
  history = history.filter((h) => {
    const fp = resolveHistoryFilePath(h);
    return !!(fp && existsSync(fp));
  });
  const removed = before - history.length;
  if (removed > 0) saveHistory();
  res.json({ success: true, removed });
});

app.get('/api/history/:id/file', (req, res) => {
  const rec = history.find(h => h.id === req.params.id);
  if (!rec) return res.status(404).json({ error: '未找到记录' });
  const fp = resolveHistoryFilePath(rec);
  if (!fp || !existsSync(fp)) return res.status(404).json({ error: '文件已不存在，可能已被移动或清理' });
  const size = statSync(fp).size;
  res.setHeader('Content-Type', rec.ext === 'mp3' ? 'audio/mpeg' : rec.ext === 'm4a' ? 'audio/mp4' : 'video/mp4');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(rec.fileName)}`);
  res.setHeader('Content-Length', size);
  createReadStream(fp).pipe(res);
});

app.delete('/api/history/:id', requireAuth, async (req, res) => {
  const i = history.findIndex(h => h.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: '未找到' });
  const rec = history[i];
  const deleteFile = req.query.deleteFile === '1' || req.query.deleteFile === 'true';
  let trashed = false;
  if (deleteFile) {
    const fp = resolveHistoryFilePath(rec);
    if (fp && existsSync(fp)) {
      trashed = await moveToRecycleBin(fp);
    }
  }
  history.splice(i, 1);
  saveHistory();
  res.json({ success: true, trashed });
});

app.post('/api/history/clear', requireAuth, (req, res) => {
  const cleared = history.length;
  history = [];
  saveHistory();
  res.json({ success: true, cleared });
});

// ---------- 批量下载 ----------
function isBilibiliSpace(url) {
  try { return /(^|\.)space\.bilibili\.com$/i.test(new URL(url).hostname); } catch { return false; }
}

app.get('/api/playlist', async (req, res) => {
  const url = String(req.query.url || '').trim();
  if (!url) return res.status(400).json({ error: '缺少 url 参数' });
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
  try {
    const s = getSettings();
    const completedIdx = buildCompletedMediaIndex({ redownloadMissing: s.redownloadMissing });
    const annotateEntries = (rawEntries) => {
      let alreadyDownloadedCount = 0;
      const list = (rawEntries || []).map((e) => {
        const key = normalizeMediaKey(e.url, e.id || '');
        const hit = key ? completedIdx.get(key) : null;
        if (hit) alreadyDownloadedCount++;
        return {
          ...e,
          mediaKey: key,
          alreadyDownloaded: !!hit,
          existingFileName: hit?.fileName || '',
        };
      });
      return { list, alreadyDownloadedCount };
    };

    if (isBilibiliSpace(url)) {
      const uid = bilibili.parseUid(url);
      if (!uid) return res.status(400).json({ error: '无法从该链接解析出 UP主 ID（形如 space.bilibili.com/123456）' });
      const r = await bilibili.listUserVideos(uid, limit);
      const { list, alreadyDownloadedCount } = annotateEntries(r.entries);
      return res.json({
        source: 'bilibili',
        title: r.author ? `${r.author} · 投稿视频` : 'B站 UP主 投稿',
        author: r.author || r.entries?.[0]?.author || '',
        total: r.total,
        count: list.length,
        alreadyDownloadedCount,
        entries: list,
      });
    }

    if (douyinTikTok.isDouyinUrl(url)) {
      const prof = await douyinTikTok.expandProfileUrl(url);
      if (prof && prof.secUid) {
        const helperUrl = String(process.env.DD_BROWSER_HELPER_URL || '').trim();
        if (!helperUrl) {
          return res.status(400).json({ error: '抖音主页批量解析需要通过桌面客户端运行' });
        }
        const resp = await fetch(`${helperUrl}/extract-douyin-profile`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Auth-Token': String(process.env.DD_AUTH_TOKEN || ''),
          },
          body: JSON.stringify({ secUid: prof.secUid, limit }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) {
          return res.status(502).json({ error: data.error || `抖音主页抓取失败 (HTTP ${resp.status})` });
        }
        const rawItems = Array.isArray(data.rawItems) ? data.rawItems : [];
        for (const raw of rawItems) {
          douyinTikTok.primeFromRawAweme(raw);
        }
        const entries = Array.isArray(data.entries) ? data.entries : [];
        if (entries.length === 0) {
          return res.status(502).json({
            error: '未获取到抖音主页作品列表（可能触发了滑块验证或该主页无公开作品）。请稍后重试或粘贴单条视频链接。',
          });
        }
        const { list, alreadyDownloadedCount } = annotateEntries(entries);
        return res.json({
          source: 'douyin',
          title: data.author ? `${data.author} · 抖音主页作品` : '抖音主页作品',
          author: data.author || list.find((e) => e.author)?.author || '',
          total: list.length,
          count: list.length,
          alreadyDownloadedCount,
          entries: list,
        });
      }
    }

    const useCookies = existsSync(COOKIES_FILE);
    const tmpCookie = useCookies ? prepareTempCookiesFile() : null;
    const base = buildBaseArgs(useCookies, { cookieFilePath: tmpCookie, targetUrl: url }).filter((a) => a !== '--no-playlist');
    const args = base.concat([
      '--flat-playlist', '--dump-json', '--ignore-errors',
      '--playlist-end', String(limit), url,
    ]);
    let stdout;
    try {
      ({ stdout } = await execFileAsync(YT_DLP_PATH, args, {
        maxBuffer: 512 * 1024 * 1024, timeout: 600000, windowsHide: true, env: spawnEnv,
      }));
    } finally {
      cleanupTempFile(tmpCookie);
    }
    const entries = [];
    for (const line of String(stdout).split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      let j; try { j = JSON.parse(t); } catch { continue; }
      let link = j.webpage_url || j.url || '';
      if (link && !/^https?:/i.test(link) && j.id) {
        link = `https://www.youtube.com/watch?v=${j.id}`;
      }
      entries.push({
        id: j.id || '',
        title: j.title || j.fulltitle || j.id || '',
        url: link,
        duration: Number(j.duration) || 0,
        cover: j.thumbnail || (Array.isArray(j.thumbnails) && j.thumbnails.length ? j.thumbnails[j.thumbnails.length - 1].url : ''),
        author: j.uploader || j.channel || j.playlist_uploader || '',
        views: j.view_count || 0,
      });
    }
    const { list, alreadyDownloadedCount } = annotateEntries(entries);
    res.json({
      source: 'yt-dlp',
      title: '',
      author: list.find((e) => e.author)?.author || '',
      total: list.length,
      count: list.length,
      alreadyDownloadedCount,
      entries: list,
    });
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    res.status(500).json({
      error: /412|banned|风控|-799|频繁/.test(msg)
        ? 'B站 触发了访问限制（这是 B站的防护机制）。请等几分钟再试；导入 B站 Cookie 可明显提高成功率。'
        : (infoErrorMessage(err) || msg),
    });
  }
});

// ---------- /api/info ----------
app.get('/api/info', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: '缺少 url 参数' });
  const key = infoCacheKey(url);
  try {
    const cached = infoCache.get(key);
    if (cached) {
      if (cached.ok && (Date.now() - cached.ts < INFO_OK_TTL)) return res.json(cached.data);
      if (!cached.ok && (Date.now() - cached.ts < INFO_FAIL_TTL)) {
        return res.status(500).json({ error: cached.data });
      }
    }

    if (infoInFlight.has(key)) {
      try {
        const data = await infoInFlight.get(key);
        return res.json(data);
      } catch {}
    }

    const computeInfoResult = async () => {
      // Fast track for Bilibili single videos (~200-500ms vs 3-5s Python spawn)
      if (bilibili.parseBvid(url)) {
        try {
          const fastBili = await bilibili.getVideoInfo(url);
          if (fastBili && Array.isArray(fastBili.formats) && fastBili.formats.length > 0) {
            const formatted = {
              ...fastBili,
              durationStr: formatDuration(fastBili.duration),
              formats: fastBili.formats.map((f) => ({
                ...f,
                filesizeStr: f.filesize ? '~' + formatFileSize(f.filesize) : '未知',
              })),
              audioFormats: (fastBili.audioFormats || []).map((a) => ({
                ...a,
                filesizeStr: a.filesize ? formatFileSize(a.filesize) : '未知',
              })),
            };
            infoCache.set(key, { ok: true, data: formatted, ts: Date.now() });
            return formatted;
          }
        } catch {}
      }

      // Fast track for Douyin / TikTok clean no-watermark stream extraction (Evil0ctal DTK v5 style)
      if (douyinTikTok.isSupportedUrl(url)) {
        try {
          const fastDtk = await douyinTikTok.getVideoInfo(url);
          if (fastDtk && (fastDtk.formats.length > 0 || fastDtk.audioFormats.length > 0 || fastDtk.contentKind === 'image_album')) {
            const formatted = {
              ...fastDtk,
              durationStr: formatDuration(fastDtk.duration),
              formats: (fastDtk.formats || []).map((f) => ({
                ...f,
                filesizeStr: f.filesize ? '~' + formatFileSize(f.filesize) : '未知',
              })),
              audioFormats: (fastDtk.audioFormats || []).map((a) => ({
                ...a,
                filesizeStr: a.filesize ? formatFileSize(a.filesize) : '未知',
              })),
            };
            infoCache.set(key, { ok: true, data: formatted, ts: Date.now() });
            return formatted;
          }
        } catch (dtkErr) {
          pushDiagLog('info', `dtk-native parse fallback to yt-dlp: ${dtkErr.message}`);
        }
      }

      let usedCookieFallback = false;
      const r1 = await runYtDlp(['--dump-json', url], { targetUrl: url, fastInfo: true });
      let info = JSON.parse(r1.stdout);
      if (r1.usedCookieFallback) usedCookieFallback = true;
      if (!Array.isArray(info.formats) || info.formats.length === 0) {
        const r2 = await runYtDlp(['--dump-json', url], { targetUrl: url, fastInfo: false });
        if (r2.usedCookieFallback) usedCookieFallback = true;
        info = JSON.parse(r2.stdout);
      }

      saveInfoJsonCache(key, info);

      const result = {
        id: info.id,
        title: info.title,
        description: info.description?.slice(0, 500) || '',
        thumbnail: info.thumbnail,
        duration: info.duration,
        durationStr: formatDuration(info.duration),
        uploader: info.uploader,
        viewCount: info.view_count,
        cookieWarning: usedCookieFallback
          ? '检测到 YouTube Cookie 已轮换失效，已自动切换免 Cookie 通道完成解析；建议在浏览器刷新 YouTube 页面同步最新 Cookie。'
          : '',
        formats: [],
        audioFormats: [],
      };
      const allFmts = info.formats || [];
      const dur = info.duration || 0;
      const fsizeOf = f => {
        if (f.filesize) return { size: f.filesize, exact: true };
        if (f.filesize_approx) return { size: f.filesize_approx, exact: false };
        if (f.tbr && dur) return { size: Math.round((f.tbr * 1000 / 8) * dur), exact: false };
        return { size: 0, exact: false };
      };
      const isHls = f => String(f.protocol || '').includes('m3u8');

      const combined = allFmts
        .filter(f => f.vcodec !== 'none' && f.acodec !== 'none' && f.ext === 'mp4' && (f.height || 0) > 0)
        .sort((a, b) => (b.height || 0) - (a.height || 0));

      const videoOnly = allFmts
        .filter(f => f.vcodec !== 'none' && f.acodec === 'none' && !isHls(f) && (f.height || 0) > 0 && ['mp4', 'webm', 'mkv'].includes(f.ext))
        .sort((a, b) => {
          const hd = (b.height || 0) - (a.height || 0);
          if (hd !== 0) return hd;
          const extDiff = (a.ext === 'mp4' ? 0 : 1) - (b.ext === 'mp4' ? 0 : 1);
          if (extDiff !== 0) return extDiff;
          return (b.tbr || 0) - (a.tbr || 0);
        });

      const seenQ = new Set();
      const qualityLabel = h => {
        if (h >= 4320) return '8K';
        if (h >= 2160) return '4K';
        if (h >= 1440) return '2K';
        return `${h}p`;
      };
      const pushFmt = (f, needsMerge) => {
        const k = `${f.height}p`;
        if (seenQ.has(k)) return;
        seenQ.add(k);
        const { size, exact } = fsizeOf(f);
        const est = needsMerge && size ? Math.round(size * 1.08) : size;
        const str = est
          ? (exact && !needsMerge ? formatFileSize(est) : '~' + formatFileSize(est))
          : '未知';
        result.formats.push({
          formatId: f.format_id,
          quality: qualityLabel(f.height),
          height: f.height,
          ext: 'mp4',
          sourceExt: f.ext,
          filesize: est || null,
          filesizeStr: str,
          needsMerge,
        });
      };
      for (const f of combined) pushFmt(f, false);
      for (const f of videoOnly) pushFmt(f, true);
      result.formats.sort((a, b) => (b.height || 0) - (a.height || 0));
      result.lowQualityOnly = result.formats.length > 0 &&
        result.formats.every(f => (f.height || parseInt(f.quality) || 0) <= 360);

      if (result.formats.length === 0) {
        result.formats.push({
          formatId: 'bestvideo+bestaudio/best',
          quality: '最高画质',
          ext: 'mp4',
          filesize: null,
          filesizeStr: '未知',
          needsMerge: true,
        });
      }

      const audioOnly = allFmts
        .filter(f => f.vcodec === 'none' && f.acodec !== 'none')
        .sort((a, b) => (b.abr || 0) - (a.abr || 0))
        .slice(0, 3);
      for (const f of audioOnly) {
        const { size } = fsizeOf(f);
        result.audioFormats.push({
          formatId: f.format_id,
          quality: f.abr ? `${Math.round(f.abr)}kbps` : '音频',
          ext: 'mp3',
          sourceExt: f.ext || 'm4a',
          filesize: size || null,
          filesizeStr: size ? formatFileSize(size) : '未知',
        });
      }
      if (result.audioFormats.length === 0) {
        result.audioFormats.push({ formatId: 'bestaudio/best', quality: '最佳音质', ext: 'mp3', sourceExt: 'm4a', filesize: null, filesizeStr: '未知' });
      }
      infoCache.set(key, { ok: true, data: result, ts: Date.now() });
      return result;
    };

    const p = computeInfoResult();
    infoInFlight.set(key, p);
    let result;
    try {
      result = await p;
    } catch (err) {
      const msg = infoErrorMessage(err);
      if (isBotBlock(err)) {
        infoCache.set(key, { ok: false, data: msg, ts: Date.now() });
      }
      return res.status(500).json({ error: msg, rateLimited: isBotBlock(err) || isSilentFail(err) });
    } finally {
      infoInFlight.delete(key);
    }
    res.json(result);
  } catch (err) {
    const msg = infoErrorMessage(err);
    if (isBotBlock(err)) {
      infoCache.set(key, { ok: false, data: msg, ts: Date.now() });
    }
    res.status(500).json({ error: msg, rateLimited: isBotBlock(err) || isSilentFail(err) });
  }
});

// ---------- Helpers ----------
function formatDuration(seconds) {
  if (!seconds) return '未知';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}
function formatFileSize(bytes) {
  if (!bytes) return '未知';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, size = bytes;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(1)} ${units[i]}`;
}

// ---------- Generic HTTP download endpoints ----------
app.post('/api/generic/start', (req, res) => {
  const { url, fileName, total, referrer = '', cookieHeader = '', subFolder = '' } = req.body || {};
  if (!url) return res.status(400).json({ error: '缺少 url' });
  const task = generic.start({ url, fileName, total, referrer, cookieHeader, subFolder, autoStart: true });
  res.json({ taskId: task.id, fileName: task.fileName });
});

app.get('/api/generic/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const { taskId } = req.query;
  const task = generic.tasks.get(taskId);
  if (!task) { res.write('data: {"type":"error","message":"task not found"}\n\n'); res.end(); return; }
  if (task.status === 'completed') {
    res.write(`data: ${JSON.stringify({ type: 'done', id: task.id, fileName: task.fileName, size: task.size })}\n\n`);
    res.end(); return;
  }
  generic.subscribe(task, res);
});

app.post('/api/generic/pause', (req, res) => {
  const task = generic.tasks.get(req.body?.taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });
  generic.pause(task);
  res.json({ success: true });
});

app.post('/api/generic/resume', (req, res) => {
  const task = generic.tasks.get(req.body?.taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });
  generic.resume(task);
  res.json({ success: true });
});

app.post('/api/generic/cancel', (req, res) => {
  const task = generic.tasks.get(req.body?.taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });
  generic.cancel(task);
  res.json({ success: true });
});

app.post('/api/generic/refresh-url', requireAuth, (req, res) => {
  const { taskId, url, referrer = '', cookieHeader = '' } = req.body || {};
  const task = generic.tasks.get(taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });
  const cleanUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    return res.status(400).json({ error: '请输入有效的 http(s) 下载链接' });
  }
  const ok = generic.refreshUrl(task, { url: cleanUrl, referrer, cookieHeader });
  if (!ok) return res.status(400).json({ error: '当前任务状态不支持替换链接' });
  res.json({ success: true, task: generic.snapshotOf(task) });
});

// ---------- File & folder actions ----------
function resolveTargetFile({ id, fileName }) {
  if (id) {
    const rec = history.find(h => h.id === id);
    if (rec) {
      const fp = resolveHistoryFilePath(rec);
      if (fp) return fp;
    }
    const gt = generic.tasks.get(id);
    if (gt && gt.fileName) {
      return safePathInDownloads(gt.fileName, gt.downloadsDir || DOWNLOADS_DIR);
    }
    const vt = tasks.get(id);
    if (vt && vt.fileName) {
      return safePathInDownloads(vt.fileName, vt.downloadsDir || DOWNLOADS_DIR);
    }
  }
  if (fileName) return safePathInDownloads(fileName);
  return null;
}

app.post('/api/open-downloads', requireAuth, (req, res) => {
  try {
    if (!existsSync(DOWNLOADS_DIR)) mkdirSync(DOWNLOADS_DIR, { recursive: true });
    if (!req.body?.resolveOnly) {
      openPathInOS(DOWNLOADS_DIR, { env: cleanEnv });
    }
    res.json({ success: true, path: DOWNLOADS_DIR });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/open-file', requireAuth, (req, res) => {
  try {
    const { id, fileName, resolveOnly } = req.body || {};
    if (!id && !fileName) return res.status(400).json({ error: '缺少文件名或任务 ID' });
    const fp = resolveTargetFile({ id, fileName });
    if (!fp) return res.status(403).json({ error: '非法文件路径' });
    if (!existsSync(fp)) return res.status(404).json({ error: '文件已不存在，可能已被移动或删除' });
    if (!resolveOnly) {
      openPathInOS(fp, { env: cleanEnv });
    }
    res.json({ success: true, path: fp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/reveal-file', requireAuth, (req, res) => {
  try {
    const { id, fileName, resolveOnly } = req.body || {};
    if (!id && !fileName) return res.status(400).json({ error: '缺少文件名或任务 ID' });
    const fp = resolveTargetFile({ id, fileName });
    if (!fp) return res.status(403).json({ error: '非法文件路径' });
    if (!existsSync(fp)) return res.status(404).json({ error: '文件已不存在，可能已被移动或删除' });
    if (!resolveOnly) {
      openPathInOS(fp, { reveal: true, env: cleanEnv });
    }
    res.json({ success: true, path: fp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Settings endpoints ----------
app.get('/api/settings', requireAuth, (req, res) => {
  res.json(getSettings());
});

app.post('/api/settings', requireAuth, (req, res) => {
  try {
    const body = req.body || {};
    const patch = {};

    if (typeof body.downloadsDir === 'string') {
      const dir = body.downloadsDir.trim();
      if (!dir) return res.status(400).json({ error: '下载目录不能为空' });
      mkdirSync(dir, { recursive: true });
      const probe = join(dir, `.dd-write-test-${Date.now()}`);
      writeFileSync(probe, 'ok');
      unlinkSync(probe);
      DOWNLOADS_DIR = dir;
      patch.downloadsDir = dir;
    }

    if (typeof body.proxy === 'string') {
      const px = body.proxy.trim();
      if (px) {
        if (/[\s\x00-\x1f]/.test(px) || !/^(https?|socks4|socks5|socks5h):\/\/.+/i.test(px)) {
          return res.status(400).json({ error: '代理地址格式无效（示例：http://127.0.0.1:7890 或 socks5://127.0.0.1:1080）' });
        }
      }
      patch.proxy = px;
    }

    if (typeof body.proxyMode === 'string') {
      if (!['smart', 'all', 'direct'].includes(body.proxyMode)) {
        return res.status(400).json({ error: '代理分流模式无效' });
      }
      patch.proxyMode = body.proxyMode;
    }

    if (body.maxConcurrent !== undefined) {
      const mc = parseInt(body.maxConcurrent, 10);
      if (!isFinite(mc) || mc < 1 || mc > 5) {
        return res.status(400).json({ error: '最大同时下载数需在 1–5 之间' });
      }
      patch.maxConcurrent = mc;
    }

    if (body.connections !== undefined) {
      const cn = parseInt(body.connections, 10);
      if (!isFinite(cn) || cn < 1 || cn > 16) {
        return res.status(400).json({ error: '单文件线程数需在 1–16 之间' });
      }
      patch.connections = cn;
    }

    if (body.speedLimit !== undefined) {
      const sl = parseInt(body.speedLimit, 10);
      if (!isFinite(sl) || sl < 0 || sl > 1048576) {
        return res.status(400).json({ error: '全局限速需在 0–1048576 KB/s 之间' });
      }
      patch.speedLimit = sl;
    }

    if (typeof body.autoSubdir === 'boolean') {
      patch.autoSubdir = body.autoSubdir;
    }

    if (body.categoryDirs && typeof body.categoryDirs === 'object') {
      patch.categoryDirs = normalizeCategoryDirs(body.categoryDirs);
    }

    if (typeof body.autoAuthorSubdir === 'boolean') {
      patch.autoAuthorSubdir = body.autoAuthorSubdir;
    }

    if (typeof body.soundOnComplete === 'boolean') {
      patch.soundOnComplete = body.soundOnComplete;
    }

    if (typeof body.ignoreCertErrors === 'boolean') {
      patch.ignoreCertErrors = body.ignoreCertErrors;
    }

    if (typeof body.clipboardWatch === 'boolean') {
      patch.clipboardWatch = body.clipboardWatch;
    }

    if (VALID_THEMES.includes(body.theme)) {
      patch.theme = body.theme;
    }

    if (body.glassOpacity !== undefined) {
      const go = parseInt(body.glassOpacity, 10);
      if (!isFinite(go) || go < 40 || go > 100) {
        return res.status(400).json({ error: '液态玻璃透明度需在 40–100 之间' });
      }
      patch.glassOpacity = go;
    }

    if (typeof body.language === 'string') {
      if (!SUPPORTED_LANGS.includes(body.language)) {
        return res.status(400).json({ error: '不支持的界面语言' });
      }
      patch.language = body.language;
    }

    if (typeof body.cloudSyncUrl === 'string') {
      const cu = body.cloudSyncUrl.trim().replace(/\/+$/, '');
      if (cu && !/^https?:\/\/.+/i.test(cu)) {
        return res.status(400).json({ error: '云端同步地址需以 http:// 或 https:// 开头' });
      }
      patch.cloudSyncUrl = cu;
    }

    if (typeof body.cloudSyncToken === 'string') {
      patch.cloudSyncToken = body.cloudSyncToken.trim();
    }

    if (typeof body.cloudAutoPush === 'boolean') {
      patch.cloudAutoPush = body.cloudAutoPush;
    }

    if (typeof body.filenameTemplate === 'string') {
      const ft = body.filenameTemplate.trim().slice(0, 120);
      patch.filenameTemplate = ft || DEFAULT_SETTINGS.filenameTemplate;
    }

    if (body.batchRetryTimes !== undefined) {
      const br = parseInt(body.batchRetryTimes, 10);
      if (!isFinite(br) || br < 0 || br > 5) {
        return res.status(400).json({ error: '批量失败自动重试次数需在 0–5 之间' });
      }
      patch.batchRetryTimes = br;
    }

    if (body.batchMinIntervalMs !== undefined) {
      const bi = parseInt(body.batchMinIntervalMs, 10);
      if (!isFinite(bi) || bi < 0 || bi > 5000) {
        return res.status(400).json({ error: '批量限流间隔需在 0–5000 ms 之间' });
      }
      patch.batchMinIntervalMs = bi;
    }

    if (typeof body.redownloadMissing === 'boolean') {
      patch.redownloadMissing = body.redownloadMissing;
    }

    if (typeof body.transcribeApiUrl === 'string') {
      const tu = body.transcribeApiUrl.trim().replace(/\/+$/, '');
      if (tu && !/^https?:\/\/.+/i.test(tu)) {
        return res.status(400).json({ error: '语音转写接口地址需以 http:// 或 https:// 开头' });
      }
      patch.transcribeApiUrl = tu || DEFAULT_SETTINGS.transcribeApiUrl;
    }

    if (typeof body.transcribeApiKey === 'string') {
      patch.transcribeApiKey = body.transcribeApiKey.trim();
    }

    if (typeof body.transcribeModel === 'string') {
      patch.transcribeModel = body.transcribeModel.trim() || DEFAULT_SETTINGS.transcribeModel;
    }

    saveSettings(patch);
    pumpVideoQueue();
    generic.pumpQueue();
    res.json({ ok: true, ...getSettings() });
  } catch (err) {
    res.status(500).json({ error: '保存设置失败：' + (err?.message || err) });
  }
});

app.post('/api/settings/reset-downloads', requireAuth, (req, res) => {
  try {
    if (!existsSync(DEFAULT_DOWNLOADS_DIR)) mkdirSync(DEFAULT_DOWNLOADS_DIR, { recursive: true });
    DOWNLOADS_DIR = DEFAULT_DOWNLOADS_DIR;
    saveSettings({ downloadsDir: null });
    res.json({ ok: true, ...getSettings() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- yt-dlp kernel update ----------
app.post('/api/ytdlp/update', requireAuth, async (req, res) => {
  const proxy = getEffectiveProxy();
  try {
    const args = ['-U'];
    if (proxy) args.push('--proxy', proxy);
    const { stdout, stderr } = await execFileAsync(YT_DLP_PATH, args, {
      env: spawnEnv,
      timeout: 120000,
      windowsHide: true,
    });
    const ver = await execFileAsync(YT_DLP_PATH, ['--version'], { env: spawnEnv, timeout: 10000, windowsHide: true })
      .then(r => r.stdout.trim()).catch(() => '');
    const out = [stdout, stderr].filter(Boolean).join('\n').trim();
    res.json({ ok: true, version: ver, output: out || '已完成检查' });
  } catch (err) {
    const msg = [err?.stdout, err?.stderr, err?.message].filter(Boolean).join('\n').trim();
    // If GitHub API rate-limited (403) and bundled yt-dlp + aria2c exist, fallback to GitHub web release redirect
    if (/403|rate limit/i.test(msg) && USE_BUNDLED && existsSync(ARIA2C_PATH)) {
      const isOnedir = YT_DLP_PATH === YT_DLP_ONEDIR;
      const tmpDir = join(tmpdir(), `dd-ytdlp-upd-${crypto.randomUUID().slice(0, 8)}`);
      try {
        mkdirSync(tmpDir, { recursive: true });
        if (!IS_WIN) {
          const assetName = IS_MAC ? 'yt-dlp_macos' : 'yt-dlp';
          const tmpName = `${assetName}.new`;
          const tmpPath = join(BIN_DIR, tmpName);
          if (existsSync(tmpPath)) unlinkSync(tmpPath);
          const dlArgs = ['--dir', BIN_DIR, '--out', tmpName, '--allow-overwrite=true', '--max-connection-per-server=4', '--split=4'];
          if (proxy) dlArgs.push(`--all-proxy=${proxy}`);
          dlArgs.push(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName}`);
          await execFileAsync(ARIA2C_PATH, dlArgs, { env: spawnEnv, timeout: 120000, windowsHide: true });
          chmodSync(tmpPath, 0o755);
          const { stdout: vOut } = await execFileAsync(tmpPath, ['--version'], { env: spawnEnv, timeout: 15000, windowsHide: true });
          const newVer = vOut.trim();
          if (newVer && statSync(tmpPath).size > 5 * 1024 * 1024) {
            renameSync(tmpPath, YT_DLP_PATH);
            chmodSync(YT_DLP_PATH, 0o755);
            return res.json({ ok: true, version: newVer, output: `已通过直链通道更新至 ${newVer}` });
          }
          if (existsSync(tmpPath)) unlinkSync(tmpPath);
        } else if (isOnedir) {
          const zipName = 'yt-dlp_win.zip';
          const zipPath = join(tmpDir, zipName);
          const dlArgs = ['--dir', tmpDir, '--out', zipName, '--allow-overwrite=true', '--max-connection-per-server=4', '--split=4'];
          if (proxy) dlArgs.push(`--all-proxy=${proxy}`);
          dlArgs.push('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_win.zip');
          await execFileAsync(ARIA2C_PATH, dlArgs, { env: spawnEnv, timeout: 120000, windowsHide: true });
          const extDir = join(tmpDir, 'ext');
          await execFileAsync('powershell.exe', [
            '-NoProfile', '-NonInteractive', '-Command',
            `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extDir.replace(/'/g, "''")}' -Force`,
          ], { env: cleanEnv, timeout: 60000, windowsHide: true });
          const candidateExe = join(extDir, 'yt-dlp.exe');
          if (existsSync(candidateExe)) {
            const { stdout: vOut } = await execFileAsync(candidateExe, ['--version'], { env: spawnEnv, timeout: 15000, windowsHide: true });
            const newVer = vOut.trim();
            if (newVer) {
              const targetDir = join(BIN_DIR, 'yt-dlp');
              const backupDir = join(BIN_DIR, 'yt-dlp.old');
              if (existsSync(backupDir)) rmSync(backupDir, { recursive: true, force: true });
              if (existsSync(targetDir)) renameSync(targetDir, backupDir);
              await execFileAsync('robocopy', [extDir, targetDir, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NC', '/NS'], {
                env: cleanEnv, timeout: 30000, windowsHide: true,
              }).catch((e) => { if ((e?.code ?? 8) >= 8) throw e; });
              if (existsSync(backupDir)) rmSync(backupDir, { recursive: true, force: true });
              return res.json({ ok: true, version: newVer, output: `已通过直链通道更新至 ${newVer}` });
            }
          }
        } else {
          const tmpName = 'yt-dlp.exe.new';
          const tmpPath = join(BIN_DIR, tmpName);
          if (existsSync(tmpPath)) unlinkSync(tmpPath);
          const dlArgs = ['--dir', BIN_DIR, '--out', tmpName, '--allow-overwrite=true', '--max-connection-per-server=4', '--split=4'];
          if (proxy) dlArgs.push(`--all-proxy=${proxy}`);
          dlArgs.push('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe');
          await execFileAsync(ARIA2C_PATH, dlArgs, { env: spawnEnv, timeout: 120000, windowsHide: true });
          const { stdout: vOut } = await execFileAsync(tmpPath, ['--version'], { env: spawnEnv, timeout: 15000, windowsHide: true });
          const newVer = vOut.trim();
          if (newVer && statSync(tmpPath).size > 10 * 1024 * 1024) {
            renameSync(tmpPath, YT_DLP_PATH);
            return res.json({ ok: true, version: newVer, output: `已通过直链通道更新至 ${newVer}` });
          }
          if (existsSync(tmpPath)) unlinkSync(tmpPath);
        }
      } catch {}
      finally {
        try { if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true }); } catch {}
      }
    }
    res.status(500).json({ error: msg.slice(0, 500) || '更新失败' });
  }
});

// ---------- Level-2 / Level-3 Subfolder Management APIs ----------
app.get('/api/dirs/subfolders', (req, res) => {
  const rawType = String(req.query.type || 'video');
  const type = ['video', 'audio', 'generic'].includes(rawType) ? rawType : 'video';
  const s = getSettings();
  const catDir = resolveCategoryDir(type, { ensure: false });
  let folders = [];
  if (existsSync(catDir)) {
    try {
      folders = readdirSync(catDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, 'zh-CN'));
    } catch {}
  }
  res.json({
    ok: true,
    baseDir: DOWNLOADS_DIR,
    categoryDir: catDir,
    autoSubdir: s.autoSubdir,
    folders,
  });
});

app.post('/api/dirs/subfolders', requireAuth, (req, res) => {
  const rawType = String(req.body?.type || 'video');
  const type = ['video', 'audio', 'generic'].includes(rawType) ? rawType : 'video';
  const segs = sanitizeRelativeSubPath(req.body?.name || '');
  if (!segs.length) {
    return res.status(400).json({ error: '文件夹名称无效' });
  }
  const cleanName = segs.join('/');
  const dirPath = resolveTargetDirForType(type, cleanName, { ensure: true });
  res.json({ ok: true, name: cleanName, path: dirPath });
});

// ---------- HD Thumbnail Save, Local Media Toolbox, Real Update Check & Diagnostics ----------
function isPrivateOrLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0') return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^(fc|fd|fe80:)/i.test(h)) return true;
  return false;
}

function uniqueOutputFilePath(dir, stem, ext) {
  let cleanExt = String(ext || '').replace(/^\.+/, '') || 'bin';
  let candidate = `${stem}.${cleanExt}`;
  let outPath = join(dir, candidate);
  if (!existsSync(outPath)) return { fileName: candidate, filePath: outPath };
  for (let i = 1; i <= 999; i++) {
    candidate = `${stem} (${i}).${cleanExt}`;
    outPath = join(dir, candidate);
    if (!existsSync(outPath)) return { fileName: candidate, filePath: outPath };
  }
  candidate = `${stem}_${crypto.randomUUID().slice(0, 6)}.${cleanExt}`;
  return { fileName: candidate, filePath: join(dir, candidate) };
}

function readPackageVersionRaw() {
  try {
    const pkg = JSON.parse(readFileSync(join(APP_DIR, 'package.json'), 'utf8'));
    return String(pkg.displayVersion || pkg.version || '1.0').replace(/^v/i, '');
  } catch {
    return '1.44';
  }
}

function compareSemverish(a, b) {
  const segs = (v) => String(v || '').replace(/^v/i, '').split(/[^\d]+/).filter(Boolean).map((n) => parseInt(n, 10) || 0);
  const pa = segs(a);
  const pb = segs(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

app.post('/api/thumbnail/save', requireAuth, async (req, res) => {
  const { url, title = 'cover' } = req.body || {};
  let parsedUrl;
  try {
    parsedUrl = new URL(String(url || '').trim());
  } catch {
    return res.status(400).json({ error: '封面地址无效' });
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol) || isPrivateOrLoopbackHost(parsedUrl.hostname)) {
    return res.status(400).json({ error: '不支持的封面地址或内网地址' });
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 12000);
  try {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };
    const host = parsedUrl.hostname.toLowerCase();
    if (host.includes('hdslb.com') || host.includes('bilibili.com')) {
      headers.Referer = 'https://www.bilibili.com/';
    } else if (host.includes('ytimg.com') || host.includes('youtube.com')) {
      headers.Referer = 'https://www.youtube.com/';
    } else if (host.includes('douyinpic.com') || host.includes('byteimg.com') || host.includes('ibytedtos.com') || host.includes('douyin.com')) {
      headers.Referer = 'https://www.douyin.com/';
    } else if (host.includes('tiktokcdn.com') || host.includes('ibyteimg.com') || host.includes('tiktok.com')) {
      headers.Referer = 'https://www.tiktok.com/';
    }
    const r = await fetch(parsedUrl.toString(), { headers, redirect: 'follow', signal: ac.signal });
    if (!r.ok) {
      return res.status(502).json({ error: `下载封面失败 (HTTP ${r.status})` });
    }
    const ct = String(r.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/')) {
      return res.status(400).json({ error: '目标地址返回的不是图片资源' });
    }
    const cl = Number(r.headers.get('content-length') || 0);
    if (cl > 25 * 1024 * 1024) {
      return res.status(400).json({ error: '封面图片体积过大（>25MB）' });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 25 * 1024 * 1024) {
      return res.status(400).json({ error: '封面图片数据无效或过大' });
    }
    const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
    const stem = `${sanitizeTitleForFilename(title, 'cover')}_cover`;
    const { fileName, filePath } = uniqueOutputFilePath(DOWNLOADS_DIR, stem, ext);
    writeFileSync(filePath, buf);
    res.json({ success: true, fileName, filePath });
  } catch (err) {
    pushDiagLog('warn', `thumbnail save error: ${err?.message || err}`);
    res.status(500).json({ error: '保存封面失败：' + (err?.message || err) });
  } finally {
    clearTimeout(timer);
  }
});

app.post('/api/media/process', requireAuth, async (req, res) => {
  const {
    id, mode, preset = 'balanced', start = '', end = '', fastCopy = true,
    engine = 'auto', format = 'srt', language = '',
  } = req.body || {};
  if (!['extract-audio', 'compress', 'trim', 'transcribe'].includes(mode)) {
    return res.status(400).json({ error: '不支持的处理模式' });
  }
  const rec = history.find((h) => h.id === id);
  const srcPath = resolveHistoryFilePath(rec);
  if (!rec || !srcPath || !existsSync(srcPath)) {
    return res.status(404).json({ error: '找不到对应的已下载视频文件' });
  }
  if (!existsSync(FFMPEG_PATH)) {
    return res.status(500).json({ error: '未找到内置 FFmpeg 组件' });
  }

  const srcDir = dirname(srcPath);
  const baseStem = basename(srcPath, extname(srcPath));

  if (mode === 'transcribe') {
    const outFmt = format === 'txt' ? 'text' : 'srt';
    const outExt = outFmt === 'text' ? 'txt' : 'srt';
    const outInfo = uniqueOutputFilePath(srcDir, baseStem, outExt);
    const tmpAudio = join(tmpdir(), `dd-transcribe-${crypto.randomUUID().slice(0, 8)}.mp3`);
    const s = getSettings();
    const apiKey = String(s.transcribeApiKey || process.env.OPENAI_API_KEY || '').trim();
    const useApi = engine === 'api' || (engine === 'auto' && Boolean(apiKey));
    const hasLocalWhisper = await (async () => {
      try {
        await execFileAsync(IS_WIN ? 'where.exe' : 'which', ['whisper'], { env: spawnEnv, timeout: 4000, windowsHide: true });
        return true;
      } catch {
        return false;
      }
    })();

    if (useApi && !apiKey) {
      return res.status(400).json({ error: '请先在「设置 → 语音转写 API Key」填写 OpenAI / Whisper 兼容密钥' });
    }
    if (!useApi && !hasLocalWhisper) {
      return res.status(400).json({ error: '未检测到本地 whisper 命令且未配置语音转写 API Key；请先在「设置」填写 API Key，或安装 openai-whisper' });
    }

    try {
      await execFileAsync(FFMPEG_PATH, [
        '-y', '-i', srcPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '64k', tmpAudio,
      ], { env: spawnEnv, windowsHide: true, timeout: 5 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });

      if (!existsSync(tmpAudio) || statSync(tmpAudio).size <= 0) {
        return res.status(500).json({ error: '音频提取失败，无法识别音轨' });
      }

      if (useApi) {
        const apiUrl = s.transcribeApiUrl || DEFAULT_SETTINGS.transcribeApiUrl;
        const model = s.transcribeModel || 'whisper-1';
        const proxy = getProxyForUrl(apiUrl);
        const curlBin = IS_WIN ? 'curl.exe' : 'curl';
        const cArgs = [
          '-fsSL', '--max-time', '300',
          ...(proxy ? ['-x', proxy] : []),
          '-H', `Authorization: Bearer ${apiKey}`,
          '-F', `file=@${tmpAudio}`,
          '-F', `model=${model}`,
          '-F', `response_format=${outFmt}`,
        ];
        if (language && language !== 'auto') {
          cArgs.push('-F', `language=${String(language).trim()}`);
        }
        cArgs.push(apiUrl);
        const { stdout: txtOut } = await execFileAsync(curlBin, cArgs, {
          env: spawnEnv, windowsHide: true, timeout: 310000, maxBuffer: 16 * 1024 * 1024,
        });
        const cleanOut = String(txtOut || '').trim();
        if (!cleanOut) {
          return res.status(502).json({ error: '转写接口返回内容为空' });
        }
        writeFileSync(outInfo.filePath, cleanOut + '\n', 'utf8');
      } else {
        const tmpOutDir = join(tmpdir(), `dd-whisper-${crypto.randomUUID().slice(0, 8)}`);
        mkdirSync(tmpOutDir, { recursive: true });
        try {
          const wArgs = [
            tmpAudio,
            '--output_dir', tmpOutDir,
            '--output_format', outExt,
            '--model', 'base',
          ];
          if (language && language !== 'auto') {
            wArgs.push('--language', String(language).trim());
          }
          await execFileAsync('whisper', wArgs, {
            env: spawnEnv, windowsHide: true, timeout: 15 * 60 * 1000, maxBuffer: 16 * 1024 * 1024,
          });
          const expectedOut = join(tmpOutDir, `${basename(tmpAudio, '.mp3')}.${outExt}`);
          if (!existsSync(expectedOut)) {
            return res.status(500).json({ error: '本地 whisper 未输出字幕文件' });
          }
          copyFileSync(expectedOut, outInfo.filePath);
        } finally {
          try { rmSync(tmpOutDir, { recursive: true, force: true }); } catch {}
        }
      }

      const content = readFileSync(outInfo.filePath, 'utf8');
      const sz = statSync(outInfo.filePath).size;
      return res.json({
        success: true,
        fileName: outInfo.fileName,
        filePath: outInfo.filePath,
        size: sz,
        previewText: content.slice(0, 1200),
      });
    } catch (err) {
      try { if (existsSync(outInfo.filePath)) unlinkSync(outInfo.filePath); } catch {}
      const msg = redactSecrets(String(err?.stderr || err?.message || err).slice(-300));
      pushDiagLog('error', `transcribe failed: ${msg}`);
      return res.status(500).json({ error: '语音转写失败：' + msg });
    } finally {
      try { if (existsSync(tmpAudio)) unlinkSync(tmpAudio); } catch {}
    }
  }
  let outInfo;
  let args;
  let outType = 'video';
  let outExt = 'mp4';
  let outQuality = rec.quality || '';

  if (mode === 'extract-audio') {
    outType = 'audio';
    outExt = 'mp3';
    outQuality = 'MP3';
    outInfo = uniqueOutputFilePath(srcDir, `${baseStem}_audio`, 'mp3');
    args = ['-y', '-i', srcPath, '-vn', '-c:a', 'libmp3lame', '-q:a', '0', outInfo.filePath];
  } else if (mode === 'compress') {
    outExt = 'mp4';
    const vf = preset === 'small' ? 'scale=-2:480' : preset === '720p' ? 'scale=-2:720' : '';
    const crf = preset === 'small' ? '28' : '26';
    outQuality = preset === 'small' ? '480p 轻量压缩' : preset === '720p' ? '720p 压缩' : '高画质压缩';
    outInfo = uniqueOutputFilePath(srcDir, `${baseStem}_compressed`, 'mp4');
    args = [
      '-y', '-i', srcPath,
      ...(vf ? ['-vf', vf] : []),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', crf,
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
      outInfo.filePath,
    ];
  } else {
    const rawStart = String(start || '').trim();
    const rawEnd = String(end || '').trim();
    const cStart = normalizeClipTime(rawStart);
    const cEnd = normalizeClipTime(rawEnd);
    if ((rawStart && !cStart) || (rawEnd && !cEnd) || (!cStart && !cEnd)) {
      return res.status(400).json({ error: '请填写有效的开始或结束时间（如 00:15 或 01:30）' });
    }
    const sSec = cStart ? parseClipSeconds(cStart) : null;
    const eSec = cEnd ? parseClipSeconds(cEnd) : null;
    if ((cStart && sSec === null) || (cEnd && eSec === null)) {
      return res.status(400).json({ error: '时间格式数值无效' });
    }
    if (sSec !== null && eSec !== null && eSec <= sSec) {
      return res.status(400).json({ error: '结束时间必须大于开始时间' });
    }
    outExt = 'mp4';
    outQuality = `裁剪 ${cStart || '0:00'}-${cEnd || 'END'}`;
    outInfo = uniqueOutputFilePath(srcDir, `${baseStem}_clip`, 'mp4');
    if (fastCopy) {
      args = [
        '-y',
        ...(cStart ? ['-ss', cStart] : []),
        ...(cEnd ? ['-to', cEnd] : []),
        '-i', srcPath,
        '-c', 'copy', '-avoid_negative_ts', 'make_zero',
        outInfo.filePath,
      ];
    } else {
      args = [
        '-y',
        ...(cStart ? ['-ss', cStart] : []),
        ...(cEnd ? ['-to', cEnd] : []),
        '-i', srcPath,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
        outInfo.filePath,
      ];
    }
  }

  try {
    await execFileAsync(FFMPEG_PATH, args, {
      env: spawnEnv,
      windowsHide: true,
      timeout: 10 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (!existsSync(outInfo.filePath) || statSync(outInfo.filePath).size <= 0) {
      return res.status(500).json({ error: 'FFmpeg 处理完成但未生成有效文件' });
    }
    const size = statSync(outInfo.filePath).size;
    const newId = crypto.randomUUID().slice(0, 8);
    const record = {
      id: newId,
      kind: 'yt',
      title: rec.title || outInfo.fileName,
      quality: outQuality,
      type: outType,
      fileName: outInfo.fileName,
      filePath: outInfo.filePath,
      url: rec.url || '',
      thumbnail: rec.thumbnail || '',
      ext: outExt,
      size,
      downloaded: size,
      total: size,
      percent: 100,
      createdAt: Date.now(),
      status: 'completed',
    };
    addHistory({
      id: record.id,
      title: record.title,
      quality: record.quality,
      type: record.type,
      fileName: record.fileName,
      filePath: record.filePath,
      url: record.url,
      thumbnail: record.thumbnail,
      ext: record.ext,
      size: record.size,
      createdAt: record.createdAt,
      status: 'completed',
    });
    emitGlobal({ type: 'task_event', event: 'created', task: record });
    res.json({ success: true, fileName: outInfo.fileName, filePath: outInfo.filePath, size, record });
  } catch (err) {
    try { if (existsSync(outInfo.filePath)) unlinkSync(outInfo.filePath); } catch {}
    const msg = String(err?.stderr || err?.message || err).slice(-300);
    pushDiagLog('error', `ffmpeg process (${mode}) failed: ${msg}`);
    res.status(500).json({ error: '媒体处理失败：' + msg });
  }
});

const APP_UPDATE_DIR = join(tmpdir(), 'magic-download-updates');
const ALLOWED_UPDATE_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

let appUpdateState = {
  status: 'idle', // idle | downloading | ready | error
  progress: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  filePath: '',
  assetName: '',
  version: '',
  error: '',
};

async function curlText(url, { proxy = '', timeoutMs = 8000, headers = {}, effectiveUrlOnly = false } = {}) {
  const curlBin = IS_WIN ? 'curl.exe' : 'curl';
  const maxSec = Math.max(3, Math.ceil(timeoutMs / 1000));
  const args = ['-fsSL', '--max-time', String(maxSec)];
  if (proxy) args.push('-x', proxy);
  for (const [k, v] of Object.entries(headers || {})) {
    if (v != null && String(v).trim()) args.push('-H', `${k}: ${v}`);
  }
  if (effectiveUrlOnly) {
    args.push('-I', '-o', IS_WIN ? 'NUL' : '/dev/null', '-w', '%{url_effective}');
  }
  args.push(url);
  const { stdout } = await execFileAsync(curlBin, args, { env: spawnEnv, timeout: timeoutMs + 2000, windowsHide: true });
  return String(stdout || '').trim();
}

function pickDesktopReleaseAsset(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const valid = list.filter((a) => a && a.name && a.browser_download_url);
  let chosen = null;
  if (IS_WIN) {
    chosen = valid.find((a) => /windows.*setup.*\.exe$/i.test(a.name))
      || valid.find((a) => /Magic-Download.*\.exe$/i.test(a.name))
      || valid.find((a) => /\.exe$/i.test(a.name));
  } else if (IS_MAC) {
    const isArm = process.arch === 'arm64';
    chosen = valid.find((a) => (isArm ? /arm64\.dmg$/i : /(x64|amd64|intel)\.dmg$/i).test(a.name))
      || valid.find((a) => /\.dmg$/i.test(a.name))
      || valid.find((a) => /\.zip$/i.test(a.name));
  }
  if (!chosen) return { assetName: '', assetSize: 0, downloadUrl: '' };
  return {
    assetName: String(chosen.name || ''),
    assetSize: Number(chosen.size || 0) || 0,
    downloadUrl: String(chosen.browser_download_url || ''),
  };
}

function buildSynthesizedDesktopAsset(tag) {
  const cleanTag = /^v/i.test(tag) ? tag : `v${tag}`;
  if (IS_WIN) {
    const name = `Magic-Download-Windows-${cleanTag}-Setup.exe`;
    return {
      assetName: name,
      assetSize: 0,
      downloadUrl: `https://github.com/xfkw/Magic-Download/releases/download/${cleanTag}/${name}`,
    };
  }
  if (IS_MAC) {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const rawVer = cleanTag.replace(/^v/i, '');
    const ver3 = /^\d+\.\d+$/.test(rawVer) ? `${rawVer}.0` : rawVer;
    const name = `Magic-Download-v${ver3}-mac-${arch}.dmg`;
    return {
      assetName: name,
      assetSize: 0,
      downloadUrl: `https://github.com/xfkw/Magic-Download/releases/download/${cleanTag}/${name}`,
    };
  }
  return { assetName: '', assetSize: 0, downloadUrl: '' };
}

function isAllowedUpdateUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_UPDATE_HOSTS.has(host)) return false;
    if (host === 'github.com' && !u.pathname.startsWith('/xfkw/Magic-Download/releases/')) return false;
    return true;
  } catch {
    return false;
  }
}

function verifyDownloadedUpdateFile(filePath, assetName) {
  if (!existsSync(filePath)) return false;
  const st = statSync(filePath);
  if (st.size < 10 * 1024 * 1024) return false;
  if (/\.exe$/i.test(assetName)) {
    const fd = openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(2);
      const n = readSync(fd, buf, 0, 2, 0);
      return n === 2 && buf[0] === 0x4d && buf[1] === 0x5a; // 'MZ'
    } finally {
      closeSync(fd);
    }
  }
  return true;
}

function runCandidateUpdateDownload({ sourceUrl, proxy, destDir, partName, onProgress }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const partPath = join(destDir, partName);
    try { if (existsSync(partPath)) unlinkSync(partPath); } catch {}
    const useAria2 = USE_BUNDLED && existsSync(ARIA2C_PATH);
    let bin;
    let args;
    if (useAria2) {
      bin = ARIA2C_PATH;
      args = [
        '--dir', destDir,
        '--out', partName,
        '--allow-overwrite=true',
        '--file-allocation=none',
        '--max-connection-per-server=4',
        '--split=4',
        '--connect-timeout=15',
        '--timeout=60',
        '--summary-interval=1',
      ];
      if (proxy) args.push(`--all-proxy=${proxy}`);
      args.push(sourceUrl);
    } else {
      bin = IS_WIN ? 'curl.exe' : 'curl';
      args = ['-fSL', '--max-time', '600', '--connect-timeout', '15', '-o', partPath];
      if (proxy) args.push('-x', proxy);
      args.push(sourceUrl);
    }

    const child = spawn(bin, args, { env: spawnEnv, windowsHide: true });
    let stderrTail = '';
    const parseChunk = (buf) => {
      const text = buf.toString('utf8');
      stderrTail = (stderrTail + text).slice(-600);
      const pctMatch = text.match(/\((\d{1,3})%\)/);
      if (pctMatch) {
        const pct = Math.min(99, Math.max(0, parseInt(pctMatch[1], 10) || 0));
        const curSize = existsSync(partPath) ? statSync(partPath).size : 0;
        onProgress(pct, curSize);
      }
    };
    child.stdout?.on('data', parseChunk);
    child.stderr?.on('data', parseChunk);

    const pollTimer = setInterval(() => {
      try {
        if (existsSync(partPath)) {
          const curSize = statSync(partPath).size;
          onProgress(null, curSize);
        }
      } catch {}
    }, 450);

    child.on('error', (err) => {
      clearInterval(pollTimer);
      rejectPromise(err);
    });
    child.on('close', (code) => {
      clearInterval(pollTimer);
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`exit ${code}: ${stderrTail.trim().slice(0, 180)}`));
    });
  });
}

async function startDesktopUpdateDownload({ downloadUrl, assetName, version, totalBytes }) {
  const safeName = basename(String(assetName || 'Magic-Download-Setup.exe')).replace(/[^A-Za-z0-9._-]/g, '_');
  const partName = `${safeName}.part`;
  const finalPath = join(APP_UPDATE_DIR, safeName);
  mkdirSync(APP_UPDATE_DIR, { recursive: true });
  try { if (existsSync(finalPath)) unlinkSync(finalPath); } catch {}

  appUpdateState = {
    status: 'downloading',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: Number(totalBytes || 0) || 0,
    filePath: '',
    assetName: safeName,
    version: String(version || ''),
    error: '',
  };

  const proxy = getProxyForUrl('https://github.com');
  const candidates = [];
  if (proxy) candidates.push({ sourceUrl: downloadUrl, proxy, label: 'proxy' });
  candidates.push({ sourceUrl: downloadUrl, proxy: '', label: 'direct' });
  candidates.push({ sourceUrl: `https://gh-proxy.com/${downloadUrl}`, proxy: '', label: 'gh-proxy' });
  candidates.push({ sourceUrl: `https://ghfast.top/${downloadUrl}`, proxy: '', label: 'ghfast' });

  let lastErr = 'All update download sources failed';
  for (const cand of candidates) {
    try {
      await runCandidateUpdateDownload({
        sourceUrl: cand.sourceUrl,
        proxy: cand.proxy,
        destDir: APP_UPDATE_DIR,
        partName,
        onProgress: (pct, bytes) => {
          if (appUpdateState.status !== 'downloading') return;
          if (bytes > 0) appUpdateState.downloadedBytes = bytes;
          if (typeof pct === 'number') {
            appUpdateState.progress = Math.max(appUpdateState.progress, pct);
          } else if (appUpdateState.totalBytes > 0 && bytes > 0) {
            appUpdateState.progress = Math.min(99, Math.round((bytes * 100) / appUpdateState.totalBytes));
          }
        },
      });
      const partPath = join(APP_UPDATE_DIR, partName);
      if (!verifyDownloadedUpdateFile(partPath, safeName)) {
        throw new Error('Downloaded installer failed verification');
      }
      renameSync(partPath, finalPath);
      const finalSize = statSync(finalPath).size;
      appUpdateState = {
        ...appUpdateState,
        status: 'ready',
        progress: 100,
        downloadedBytes: finalSize,
        totalBytes: appUpdateState.totalBytes || finalSize,
        filePath: finalPath,
        error: '',
      };
      pushDiagLog('info', `app update ready (${cand.label}): ${finalPath}`);
      return;
    } catch (err) {
      lastErr = `${cand.label}: ${err?.message || err}`;
      pushDiagLog('warn', `app update candidate failed: ${lastErr}`);
      try { unlinkSync(join(APP_UPDATE_DIR, partName)); } catch {}
    }
  }

  appUpdateState = {
    ...appUpdateState,
    status: 'error',
    error: lastErr,
  };
}

app.get('/api/app/check-update', async (_req, res) => {
  const currentRaw = readPackageVersionRaw();
  const currentVersion = `v${currentRaw}`;
  const releasesFallback = 'https://github.com/xfkw/Magic-Download/releases';
  const apiUrl = 'https://api.github.com/repos/xfkw/Magic-Download/releases/latest';
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `Magic-Download/${currentRaw}`,
  };
  const proxy = getProxyForUrl(apiUrl);

  const apiProxies = [];
  if (proxy) apiProxies.push(proxy);
  apiProxies.push('');

  for (const px of apiProxies) {
    try {
      const body = await curlText(apiUrl, { proxy: px, timeoutMs: 7000, headers });
      const j = JSON.parse(body);
      const tag = String(j?.tag_name || '').trim();
      if (!tag) continue;
      const latestVersion = /^v/i.test(tag) ? tag : `v${tag}`;
      const hasUpdate = compareSemverish(latestVersion, currentRaw) > 0;
      const asset = pickDesktopReleaseAsset(j?.assets);
      return res.json({
        ok: true,
        currentVersion,
        latestVersion,
        hasUpdate,
        releaseUrl: j?.html_url || releasesFallback,
        publishedAt: j?.published_at || '',
        releaseNotes: String(j?.body || '').slice(0, 300),
        assetName: asset.assetName,
        assetSize: asset.assetSize,
        downloadUrl: asset.downloadUrl,
        canAutoInstall: Boolean(asset.downloadUrl),
      });
    } catch (err) {
      pushDiagLog('warn', `check-update api (${px ? 'proxy' : 'direct'}): ${err?.message || err}`);
    }
  }

  // Fallback via GitHub /releases/latest HTTP redirect (bypasses API rate-limit)
  const webLatestUrl = 'https://github.com/xfkw/Magic-Download/releases/latest';
  const redirectCandidates = [];
  if (proxy) redirectCandidates.push({ url: webLatestUrl, proxy });
  redirectCandidates.push({ url: webLatestUrl, proxy: '' });
  redirectCandidates.push({ url: `https://gh-proxy.com/${webLatestUrl}`, proxy: '' });

  for (const cand of redirectCandidates) {
    try {
      const effUrl = await curlText(cand.url, { proxy: cand.proxy, timeoutMs: 8000, headers: { 'User-Agent': `Magic-Download/${currentRaw}` }, effectiveUrlOnly: true });
      const m = effUrl.match(/\/releases\/tag\/(v?[\d.]+)/i);
      if (m) {
        const rawTag = m[1];
        const latestVersion = /^v/i.test(rawTag) ? rawTag : `v${rawTag}`;
        const hasUpdate = compareSemverish(latestVersion, currentRaw) > 0;
        const synth = buildSynthesizedDesktopAsset(latestVersion);
        return res.json({
          ok: true,
          currentVersion,
          latestVersion,
          hasUpdate,
          releaseUrl: `https://github.com/xfkw/Magic-Download/releases/tag/${latestVersion}`,
          publishedAt: '',
          releaseNotes: '',
          assetName: synth.assetName,
          assetSize: 0,
          downloadUrl: synth.downloadUrl,
          canAutoInstall: Boolean(synth.downloadUrl),
        });
      }
    } catch {}
  }

  // Fallback via jsDelivr CDN (works without proxy in China and bypasses GitHub API rate limits)
  const cdnPkgUrls = [
    { url: 'https://cdn.jsdelivr.net/gh/xfkw/Magic-Download@main/app/resources/app/package.json', proxy: '' },
    { url: 'https://fastly.jsdelivr.net/gh/xfkw/Magic-Download@main/app/resources/app/package.json', proxy: '' },
  ];
  if (proxy) {
    cdnPkgUrls.push({ url: 'https://cdn.jsdelivr.net/gh/xfkw/Magic-Download@main/app/resources/app/package.json', proxy });
  }
  for (const cand of cdnPkgUrls) {
    try {
      const body = await curlText(cand.url, { proxy: cand.proxy, timeoutMs: 7000, headers: { 'User-Agent': `Magic-Download/${currentRaw}` } });
      const pkg = JSON.parse(body);
      const rawVer = String(pkg?.displayVersion || pkg?.version || '').trim();
      if (!rawVer) continue;
      const latestVersion = /^v/i.test(rawVer) ? rawVer : `v${rawVer}`;
      const hasUpdate = compareSemverish(latestVersion, currentRaw) > 0;
      const synth = buildSynthesizedDesktopAsset(latestVersion);
      return res.json({
        ok: true,
        currentVersion,
        latestVersion,
        hasUpdate,
        releaseUrl: `https://github.com/xfkw/Magic-Download/releases/tag/${latestVersion}`,
        publishedAt: '',
        releaseNotes: '',
        assetName: synth.assetName,
        assetSize: 0,
        downloadUrl: synth.downloadUrl,
        canAutoInstall: Boolean(synth.downloadUrl),
      });
    } catch {}
  }

  return res.json({ ok: false, reason: 'network', currentVersion, releaseUrl: releasesFallback, message: 'Unable to reach GitHub Releases' });
});

app.get('/api/app/update/status', (_req, res) => {
  res.json({ ...appUpdateState });
});

app.post('/api/app/update/download', requireAuth, (req, res) => {
  const { downloadUrl, assetName, version, totalBytes } = req.body || {};
  if (!isAllowedUpdateUrl(downloadUrl)) {
    return res.status(400).json({ error: '无效或不受信任的更新下载地址' });
  }
  const cleanName = basename(String(assetName || 'Magic-Download-Setup.exe')).replace(/[^A-Za-z0-9._-]/g, '_');
  if (!/\.(exe|dmg|zip)$/i.test(cleanName)) {
    return res.status(400).json({ error: '不支持的安装包格式' });
  }
  if (appUpdateState.status === 'downloading') {
    return res.json({ ok: true, alreadyDownloading: true, state: { ...appUpdateState } });
  }
  if (
    appUpdateState.status === 'ready'
    && appUpdateState.version === String(version || '')
    && appUpdateState.assetName === cleanName
    && existsSync(appUpdateState.filePath)
  ) {
    return res.json({ ok: true, alreadyReady: true, state: { ...appUpdateState } });
  }

  startDesktopUpdateDownload({ downloadUrl, assetName: cleanName, version, totalBytes });
  res.json({ ok: true, state: { ...appUpdateState } });
});

app.post('/api/app/update/install', requireAuth, (_req, res) => {
  if (appUpdateState.status !== 'ready' || !appUpdateState.filePath || !existsSync(appUpdateState.filePath)) {
    return res.status(400).json({ error: '更新安装包尚未准备就绪' });
  }
  try {
    if (IS_WIN) {
      const child = spawn(appUpdateState.filePath, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        env: cleanEnv,
      });
      child.unref();
    } else {
      openPathInOS(appUpdateState.filePath, { env: cleanEnv });
    }
    res.json({ ok: true, launched: true, filePath: appUpdateState.filePath });
  } catch (err) {
    res.status(500).json({ error: '启动安装程序失败：' + (err?.message || err) });
  }
});

app.post('/api/diagnostics/export', requireAuth, (req, res) => {
  try {
    const currentRaw = readPackageVersionRaw();
    const s = getSettings();
    const cInfo = getCookieFileInfo();
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    const fileName = `Magic-Download-Diagnostics-${stamp}.txt`;
    const filePath = join(DOWNLOADS_DIR, fileName);

    let backendTail = [];
    const backendLogPath = join(DATA_DIR, 'backend.log');
    if (existsSync(backendLogPath)) {
      try {
        const lines = readFileSync(backendLogPath, 'utf8').split(/\r?\n/).filter(Boolean);
        backendTail = lines.slice(-60).map(redactSecrets);
      } catch {}
    }

    const report = {
      generatedAt: d.toISOString(),
      app: 'Magic Download',
      version: `v${currentRaw}`,
      platform: `${process.platform} ${process.arch} (${osRelease()})`,
      nodeVersion: process.version,
      tools: {
        ytDlp: existsSync(YT_DLP_PATH),
        aria2c: existsSync(ARIA2C_PATH),
        ffmpeg: existsSync(FFMPEG_PATH),
        ffprobe: existsSync(FFPROBE_PATH),
      },
      settings: {
        proxyMode: s.proxyMode,
        hasManualProxy: Boolean(s.proxy),
        hasSystemProxy: Boolean(s.detectedSystemProxy),
        maxConcurrent: s.maxConcurrent,
        connections: s.connections,
        speedLimit: s.speedLimit,
        autoSubdir: s.autoSubdir,
        filenameTemplate: s.filenameTemplate,
        batchRetryTimes: s.batchRetryTimes,
        batchMinIntervalMs: s.batchMinIntervalMs,
        redownloadMissing: s.redownloadMissing,
        hasTranscribeApiKey: Boolean(s.transcribeApiKey),
        clipboardWatch: s.clipboardWatch,
        theme: s.theme,
        glassOpacity: s.glassOpacity,
        language: s.language,
      },
      cookiesSummary: {
        present: !!cInfo.present,
        healthState: cInfo.present ? cookieHealth.state : 'none',
        domainCount: Number(cInfo.tokenCount || 0),
        youtubeLoggedIn: !!cInfo.youtubeLoggedIn,
        bilibiliLoggedIn: !!cInfo.bilibiliLoggedIn,
      },
      tasksCount: {
        video: tasks.size,
        generic: generic ? generic.tasks.size : 0,
        history: history.length,
      },
    };

    const textOut = [
      '=== Magic Download Diagnostic Report (Redacted) ===',
      JSON.stringify(report, null, 2),
      '',
      '=== Recent Runtime Events ===',
      ...(recentDiagLogs.length ? recentDiagLogs : ['(none)']),
      '',
      '=== Backend Log Tail (Last 60 lines, Redacted) ===',
      ...(backendTail.length ? backendTail : ['(no backend.log found)']),
      '',
    ].join('\n');

    writeFileSync(filePath, '\uFEFF' + textOut, 'utf8');
    res.json({ success: true, fileName, filePath });
  } catch (err) {
    res.status(500).json({ error: '导出诊断日志失败：' + (err?.message || err) });
  }
});

// ---------- Browser extension helper ----------
const BROWSER_DEFS = getBrowserDefsForPlatform();

function detectBrowsers() {
  return BROWSER_DEFS.map((b) => {
    const exe = b.exes.find((p) => p && existsSync(p)) || null;
    let profiles = [];
    if (existsSync(b.userData)) {
      try {
        profiles = readdirSync(b.userData, { withFileTypes: true })
          .filter((e) => e.isDirectory() && /^(Default|Profile \d+)$/.test(e.name))
          .map((e) => e.name);
      } catch {}
    }
    return { name: b.name, appName: b.appName || b.name, exe, installed: !!exe, profiles };
  });
}

app.get('/api/browsers', (req, res) => {
  res.json({
    extensionDir: EXT_DIR,
    extensionAvailable: existsSync(EXT_DIR),
    browsers: detectBrowsers(),
  });
});

app.post('/api/extension/open', requireAuth, async (req, res) => {
  const { browser, target } = req.body || {};
  try {
    if (target === 'folder') {
      if (!existsSync(EXT_DIR)) return res.status(404).json({ error: '扩展目录不存在' });
      openPathInOS(EXT_DIR, { env: cleanEnv });
      return res.json({ success: true, path: EXT_DIR });
    }
    const b = detectBrowsers().find((x) => x.name === browser && x.installed) || detectBrowsers().find((x) => x.installed);
    if (!b) return res.status(404).json({ error: '未检测到 Chrome / Edge 浏览器' });
    const extPage = b.name === 'Edge' ? 'edge://extensions/' : 'chrome://extensions/';
    if (IS_MAC) {
      spawn('open', ['-a', b.appName || b.name, extPage], { env: cleanEnv, detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn(b.exe, [extPage], { env: cleanEnv, detached: true, stdio: 'ignore', windowsHide: false }).unref();
    }
    res.json({ success: true, browser: b.name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

process.on('SIGINT', () => { writePendingTasksNow(); process.exit(0); });
process.on('SIGTERM', () => { writePendingTasksNow(); process.exit(0); });

const srv4 = http.createServer(app);
srv4.listen(PORT, '127.0.0.1', () => {
  console.log(`Server running on http://127.0.0.1:${PORT}`);
  console.log(`App dir: ${APP_DIR}`);
  console.log(`Data dir: ${DATA_DIR}`);
  console.log(`Downloads dir: ${DOWNLOADS_DIR}`);
  setTimeout(() => {
    const cfg = getSettings();
    if (cfg.cloudAutoPush && cfg.cloudSyncUrl && cfg.cloudSyncToken && existsSync(COOKIES_FILE)) {
      try {
        void pushCookiesToCloud(readFileSync(COOKIES_FILE, 'utf8'), cfg);
      } catch {}
    }
  }, 3000);
});

// Bind IPv6 loopback as well so Chrome resolving localhost -> ::1 never stalls
const srv6 = http.createServer(app);
srv6.on('error', () => {});
srv6.listen(PORT, '::1');
