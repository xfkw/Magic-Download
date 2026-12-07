// ---------- Generic HTTP download engine (IDM-style, aria2c-backed) ----------
// v1.2:
//   - Concurrent queue limited by settings.maxConcurrent
//   - Unique filename auto-incrementing to prevent accidental overwrite
//   - Referer & Cookie header forwarding for anti-hotlink / authenticated links
//   - Enhanced HTML/JSON error-response detection (handles UTF-8 BOM & small JSON errors)
//   - Directory locking per task + restore support for interrupted sessions
import { spawn } from 'child_process';
import { existsSync, statSync, openSync, readSync, closeSync, unlinkSync } from 'fs';
import { stat as statAsync } from 'fs/promises';
import { join, basename, extname } from 'path';
import crypto from 'crypto';
import { createSpeedTracker } from './speed-tracker.js';
import { IS_WIN, killProcessTree } from './platform.js';

function sanitizeFileName(name) {
  let clean = basename(String(name || '').trim())
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!clean || clean === '.' || clean === '..') {
    clean = 'download_' + crypto.randomUUID().slice(0, 6);
  }
  if (clean.length > 180) {
    const dot = clean.lastIndexOf('.');
    const ext = dot > 0 && clean.length - dot <= 16 ? clean.slice(dot) : '';
    clean = clean.slice(0, 180 - ext.length) + ext;
  }
  return clean;
}

function sanitizeHeaderValue(v, maxLen = 4096) {
  return String(v || '').replace(/[\r\n\x00]/g, '').trim().slice(0, maxLen);
}

function parseContentDisposition(header) {
  if (!header) return '';
  const utf8 = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;]+)/i);
  if (utf8) {
    try { return decodeURIComponent(utf8[1].trim().replace(/^["']|["']$/g, '')); } catch {}
  }
  const plain = header.match(/filename\s*=\s*"([^"]+)"/i) || header.match(/filename\s*=\s*([^;]+)/i);
  if (plain) return plain[1].trim().replace(/^["']|["']$/g, '');
  return '';
}

function unitMult(unit) {
  const u = (unit || '').toUpperCase();
  if (u === 'G') return 1024 ** 3;
  if (u === 'M') return 1024 ** 2;
  if (u === 'K') return 1024;
  return 1;
}

function formatEta(sec) {
  if (!sec || !isFinite(sec) || sec < 0) return '';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function createGenericDownloader({
  getDownloadsDir,
  getTargetDir,
  getSettings,
  getProxyForUrl,
  aria2cPath,
  spawnEnv,
  historyStore,
  onEvent,
  onPersist,
}) {
  const tasks = new Map();
  const queue = [];
  let runningCount = 0;

  const dlDir = (subFolder = '') => (getTargetDir ? getTargetDir('generic', subFolder) : getDownloadsDir());

  function isNameInUse(dir, candidateName, selfId) {
    if (existsSync(join(dir, candidateName)) && !existsSync(join(dir, candidateName + '.aria2'))) {
      return true;
    }
    for (const t of tasks.values()) {
      if (t.id !== selfId && t.downloadsDir === dir && t.fileName === candidateName && t.status !== 'completed' && t.status !== 'cancelled') {
        return true;
      }
    }
    return false;
  }

  function ensureUniqueFileName(dir, fileName, selfId) {
    const clean = sanitizeFileName(fileName);
    if (!isNameInUse(dir, clean, selfId)) return clean;
    const ext = extname(clean);
    const stem = ext ? clean.slice(0, clean.length - ext.length) : clean;
    for (let i = 1; i <= 999; i++) {
      const cand = `${stem} (${i})${ext}`;
      if (!isNameInUse(dir, cand, selfId)) return cand;
    }
    return `${stem}_${crypto.randomUUID().slice(0, 4)}${ext}`;
  }

  function snapshotOf(task) {
    return {
      id: task.id,
      kind: 'generic',
      type: 'generic',
      url: task.url,
      title: task.fileName,
      fileName: task.fileName,
      filePath: task.status === 'completed' ? join(task.downloadsDir || dlDir(), task.fileName) : '',
      downloadsDir: task.downloadsDir || dlDir(),
      quality: '',
      status: task.status,
      stageLabel: task.stageLabel || '',
      percent: task.percent || 0,
      downloaded: task.downloaded || 0,
      total: task.total || 0,
      speed: task.speed || 0,
      eta: task.eta || '',
      size: task.size || 0,
      error: task.error || '',
      createdAt: task.createdAt,
    };
  }

  function serializeForPersist(task) {
    return {
      id: task.id,
      kind: 'generic',
      url: task.url,
      fileName: task.fileName,
      downloadsDir: task.downloadsDir || dlDir(),
      total: task.total || 0,
      downloaded: task.downloaded || 0,
      percent: task.percent || 0,
      status: (task.status === 'downloading' || task.status === 'queued') ? 'paused' : task.status,
      referrer: task.referrer || '',
      error: task.error || '',
      createdAt: task.createdAt,
    };
  }

  function triggerPersist() {
    if (onPersist) {
      try { onPersist(); } catch {}
    }
  }

  function broadcast(task, event) {
    const payload = event.id ? event : { ...event, id: task.id };
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of task.sseClients) {
      try { res.write(data); } catch {}
    }
    if (onEvent) {
      try { onEvent(task, payload, snapshotOf(task)); } catch {}
    }
  }

  function finishClients(task, event) {
    const payload = event.id ? event : { ...event, id: task.id };
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of task.sseClients) {
      try { res.write(data); res.end(); } catch {}
    }
    task.sseClients.clear();
    if (onEvent) {
      try { onEvent(task, payload, snapshotOf(task)); } catch {}
    }
    triggerPersist();
  }

  async function targetFileBytes(task) {
    try {
      const dir = task.downloadsDir || dlDir();
      const st = await statAsync(join(dir, task.fileName));
      return st.size || 0;
    } catch {
      return 0;
    }
  }

  function startMonitor(task) {
    if (!task._speedTracker) task._speedTracker = createSpeedTracker();
    let last = { bcastPct: -1, bcastTime: 0 };
    task._pollTimer = setInterval(async () => {
      if (['completed', 'error', 'paused', 'cancelled'].includes(task.status)) {
        clearInterval(task._pollTimer);
        task._pollTimer = null;
        return;
      }
      const now = Date.now();
      let bytes = task.downloaded || 0;
      if (!task._aria2HasSize) {
        bytes = await targetFileBytes(task);
        task._speedTracker.recordDiskBytes(bytes, now);
      }
      const total = task.total || 0;
      const speed = task._speedTracker.getSpeed(now);
      const pct = task._aria2HasSize
        ? (task.percent || (total ? Math.min(100, (bytes / total) * 100) : 0))
        : (total ? Math.min(100, (bytes / total) * 100) : 0);

      const changed = Math.abs(pct - last.bcastPct) >= 0.2 || (now - last.bcastTime) > 550;
      if (!changed && pct < 100) return;
      last.bcastPct = pct;
      last.bcastTime = now;

      task.downloaded = bytes;
      task.percent = pct;
      task.speed = speed;
      task.eta = total > bytes ? task._speedTracker.computeEta(total - bytes, now) : '';
      broadcast(task, {
        type: 'progress',
        percent: pct,
        downloaded: bytes,
        total,
        speed,
        eta: task.eta,
        status: 'downloading',
      });
    }, 500);
  }

  function looksLikeErrorResponse(filePath, fileName) {
    let fd = null;
    try {
      const fsize = statSync(filePath).size;
      fd = openSync(filePath, 'r');
      const len = Math.min(4096, fsize);
      const buf = Buffer.alloc(len);
      const n = readSync(fd, buf, 0, len, 0);
      const raw = buf.subarray(0, n).toString('utf8').replace(/^\uFEFF/, '').trim();
      const head = raw.toLowerCase();
      if (
        head.startsWith('<!doctype html') ||
        head.startsWith('<html') ||
        (head.startsWith('<!--') && (head.includes('<html') || head.includes('<head') || head.includes('<body'))) ||
        (head.startsWith('<') && (head.includes('<title>') || head.includes('<body>')))
      ) {
        return '该链接返回的是网页而不是文件。若是视频页面请改用视频解析；若是网盘/登录资源，请刷新登录态后用浏览器助手重新下载。';
      }
      if (fsize < 4096 && !/\.(json|txt|csv|xml|log|yaml|yml)$/i.test(fileName || '') && raw.startsWith('{')) {
        try {
          const j = JSON.parse(raw);
          if (j && typeof j === 'object' && ('error' in j || 'message' in j || 'msg' in j || 'code' in j)) {
            const detail = j.error || j.message || j.msg || '';
            return `服务器返回了 JSON 错误响应而不是文件${detail ? '：' + String(detail).slice(0, 120) : ''}`;
          }
        } catch {}
      }
      return '';
    } catch {
      return '';
    } finally {
      try { if (fd !== null) closeSync(fd); } catch {}
    }
  }

  function resolveFileName(url, provided, dir, selfId) {
    if (provided && String(provided).trim()) {
      return { name: ensureUniqueFileName(dir, provided, selfId), guessed: false };
    }
    try {
      const u = new URL(url);
      const name = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
      if (name && /\.[A-Za-z0-9]{1,10}$/.test(name)) {
        return { name: ensureUniqueFileName(dir, name, selfId), guessed: false };
      }
      const host = u.hostname.replace(/^www\./, '').replace(/[^\w.-]/g, '') || 'file';
      return { name: ensureUniqueFileName(dir, `${host}_${crypto.randomUUID().slice(0, 6)}`, selfId), guessed: true };
    } catch {}
    return { name: ensureUniqueFileName(dir, 'download_' + crypto.randomUUID().slice(0, 6), selfId), guessed: true };
  }

  async function probeHead(task, proxy) {
    if (proxy) return;
    if (task.total > 0 && !task._guessedName) return;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5000);
    try {
      const headers = {};
      if (task.referrer) headers.Referer = task.referrer;
      if (task.cookieHeader) headers.Cookie = task.cookieHeader;
      const r = await fetch(task.url, { method: 'HEAD', headers, redirect: 'follow', signal: ac.signal });
      if (!r.ok) return;
      const cl = Number(r.headers.get('content-length') || 0);
      if (cl > 0 && !task.total) task.total = cl;
      if (task._guessedName) {
        const cd = parseContentDisposition(r.headers.get('content-disposition'));
        if (cd) {
          task.fileName = ensureUniqueFileName(task.downloadsDir || dlDir(), cd, task.id);
          task._guessedName = false;
        }
      }
    } catch {
      // ignore probe failure
    } finally {
      clearTimeout(timer);
    }
  }

  function parseAria2Progress(chunkText, task) {
    const now = Date.now();
    const sizeMatch = chunkText.match(/(?:SIZE:)?([\d.]+)([KMG])?i?B\/([\d.]+)([KMG])?i?B\((\d+)%\)/i);
    if (sizeMatch) {
      const dl = Math.round(parseFloat(sizeMatch[1]) * unitMult(sizeMatch[2]));
      const tot = Math.round(parseFloat(sizeMatch[3]) * unitMult(sizeMatch[4]));
      const pct = parseFloat(sizeMatch[5]);
      task._aria2HasSize = true;
      if (tot > 0) task.total = tot;
      task.downloaded = dl;
      task.percent = isFinite(pct) ? pct : (tot > 0 ? Math.min(100, (dl / tot) * 100) : 0);
    }
    const speedMatch = chunkText.match(/\((\d+)%\)\s+CN:(\d+)\s+DL:([\d.]+)([KMG])?i?B/i);
    if (speedMatch) {
      const pct = parseFloat(speedMatch[1]);
      const rawSpeed = parseFloat(speedMatch[3]) * unitMult(speedMatch[4]);
      if (isFinite(pct) && !task._aria2HasSize) task.percent = pct;
      if (isFinite(rawSpeed)) {
        task.speed = task._speedTracker ? task._speedTracker.recordReported(rawSpeed, now) : rawSpeed;
      }
      if (task.total > task.downloaded && task._speedTracker) {
        task.eta = task._speedTracker.computeEta(task.total - task.downloaded, now);
      } else {
        task.eta = '';
      }
    }
  }

  async function runDownload(task) {
    if (task._running || task.status === 'cancelled' || task.status === 'completed' || task.status === 'paused') return;
    task._running = true;
    task._aria2HasSize = false;
    task._speedTracker = createSpeedTracker();
    task.status = 'downloading';
    task.stageLabel = '';
    task.error = '';
    task._err = '';
    broadcast(task, { type: 'status', status: 'downloading', stageLabel: '', percent: task.percent || 0 });
    triggerPersist();

    const settings = getSettings ? getSettings() : {};
    const connections = Math.min(16, Math.max(1, Number(settings.connections) || 16));
    const speedLimitKB = Math.max(0, parseInt(settings.speedLimit, 10) || 0);
    const proxy = String((getProxyForUrl ? getProxyForUrl(task.url) : (settings.effectiveProxy || settings.proxy)) || '').trim();
    const targetDir = task.downloadsDir || dlDir();
    task.downloadsDir = targetDir;

    await probeHead(task, proxy);
    if (task.status === 'paused' || task.status === 'cancelled') {
      task._running = false;
      return;
    }

    startMonitor(task);

    const out = join(targetDir, task.fileName);
    const buildArgs = () => {
      const a = [
        '--dir', targetDir,
        '--out', task.fileName,
        '--continue=true',
        '--auto-file-renaming=false',
        '--file-allocation=none',
        '--disk-cache=32M',
        '--lowest-speed-limit=10K',
        '--async-dns=true',
        '--enable-http-pipelining=true',
        `--max-connection-per-server=${connections}`,
        `--split=${connections}`,
        '--min-split-size=1M',
        '--max-tries=5',
        '--retry-wait=3',
        '--timeout=20',
        '--connect-timeout=15',
        '--console-log-level=warn',
        '--summary-interval=1',
      ];
      if (speedLimitKB > 0) a.push(`--max-overall-download-limit=${speedLimitKB}K`);
      if (proxy) a.push(`--all-proxy=${proxy}`);
      if (task.referrer) a.push(`--header=Referer: ${task.referrer}`);
      if (task.cookieHeader) a.push(`--header=Cookie: ${task.cookieHeader}`);
      a.push(task.url);
      return a;
    };

    const spawnOnce = () => new Promise((resolveCode) => {
      const child = spawn(aria2cPath, buildArgs(), { env: spawnEnv, windowsHide: true, detached: !IS_WIN });
      task.child = child;
      task._kill = () => killProcessTree(child);

      let buf = '';
      const onChunk = (c) => {
        const s = c.toString();
        buf += s;
        if (buf.length > 4000) buf = buf.slice(-4000);
        task._err = buf;
        parseAria2Progress(s, task);
      };
      child.stderr.on('data', onChunk);
      child.stdout.on('data', onChunk);

      child.on('error', (e) => {
        task._err = e.message;
        resolveCode(-1);
      });

      child.on('close', (code) => {
        resolveCode(code == null ? 1 : code);
      });
    });

    let code = await spawnOnce();
    task.child = null;

    if (
      code !== 0 &&
      task.status !== 'paused' &&
      task.status !== 'cancelled' &&
      existsSync(out + '.aria2')
    ) {
      task.stageLabel = '断点自动重试…';
      task._speedTracker?.reset();
      task.speed = 0;
      task.eta = '';
      broadcast(task, { type: 'status', status: 'downloading', stageLabel: task.stageLabel, percent: task.percent || 0, speed: 0, eta: '' });
      await new Promise((r) => setTimeout(r, 2500));
      if (task.status !== 'paused' && task.status !== 'cancelled') {
        code = await spawnOnce();
        task.child = null;
      }
    }

    task._running = false;
    task.stageLabel = '';
    if (task._pollTimer) { clearInterval(task._pollTimer); task._pollTimer = null; }
    task._speedTracker?.reset();
    if (task.status === 'paused' || task.status === 'cancelled') {
      return;
    }

    const outFile = join(targetDir, task.fileName);
    if (code === 0 && existsSync(outFile) && statSync(outFile).size > 0) {
      const errReason = looksLikeErrorResponse(outFile, task.fileName);
      if (errReason) {
        task.status = 'error';
        task.error = errReason;
        try { unlinkSync(outFile); } catch {}
        finishClients(task, { type: 'error', message: task.error });
        return;
      }
      task.status = 'completed';
      task.size = statSync(outFile).size;
      task.downloaded = task.size;
      task.total = task.size;
      task.percent = 100;
      task.speed = 0;
      task.eta = '';
      historyStore.add({
        id: task.id,
        title: task.fileName,
        quality: '',
        type: 'generic',
        fileName: task.fileName,
        filePath: outFile,
        url: task.url,
        ext: task.fileName.includes('.') ? task.fileName.split('.').pop() : '',
        size: task.size,
        createdAt: task.createdAt,
        status: 'completed',
      });
      finishClients(task, {
        type: 'done',
        id: task.id,
        fileName: task.fileName,
        filePath: outFile,
        size: task.size,
        title: task.fileName,
      });
    } else {
      const resumable = existsSync(out + '.aria2');
      task.status = 'error';
      task.speed = 0;
      task.error = resumable
        ? '下载中断（可点继续或更新链接）'
        : (task._err.split('\n').filter(Boolean).pop()?.slice(0, 300) || '下载失败');
      finishClients(task, { type: 'error', message: task.error, resumable });
    }
  }

  function pumpQueue() {
    const maxC = Math.min(5, Math.max(1, Number(getSettings?.().maxConcurrent) || 2));
    while (runningCount < maxC && queue.length > 0) {
      const task = queue.shift();
      if (!task || task.status !== 'queued' || task._running) continue;
      runningCount++;
      runDownload(task)
        .catch((e) => {
          task.status = 'error';
          task.error = String(e?.message || e);
          finishClients(task, { type: 'error', message: task.error });
        })
        .finally(() => {
          runningCount = Math.max(0, runningCount - 1);
          pumpQueue();
        });
    }
  }

  function enqueueTask(task) {
    if (!queue.includes(task)) queue.push(task);
    pumpQueue();
  }

  return {
    tasks,
    snapshotOf,
    serializeAll() {
      return [...tasks.values()]
        .filter((t) => !['completed', 'cancelled'].includes(t.status))
        .map(serializeForPersist);
    },
    restore(list = []) {
      for (const item of list) {
        if (!item || !item.id || !item.url || tasks.has(item.id)) continue;
        const task = {
          id: item.id,
          url: item.url,
          fileName: sanitizeFileName(item.fileName || 'download'),
          downloadsDir: item.downloadsDir || dlDir(),
          _guessedName: false,
          type: 'generic',
          kind: 'generic',
          total: Number(item.total) || 0,
          status: item.status === 'error' ? 'error' : 'paused',
          percent: Number(item.percent) || 0,
          downloaded: Number(item.downloaded) || 0,
          speed: 0,
          eta: '',
          size: 0,
          error: item.error || '',
          referrer: sanitizeHeaderValue(item.referrer, 2048),
          cookieHeader: '',
          _err: '',
          _running: false,
          _aria2HasSize: false,
          child: null,
          sseClients: new Set(),
          createdAt: item.createdAt || Date.now(),
        };
        tasks.set(task.id, task);
      }
    },
    pumpQueue,
    start({ url, fileName, total, referrer = '', cookieHeader = '', subFolder = '', autoStart = true }) {
      const id = crypto.randomUUID().slice(0, 8);
      const targetDir = dlDir(subFolder);
      const resolved = resolveFileName(url, fileName, targetDir, id);
      const task = {
        id,
        url,
        fileName: resolved.name,
        downloadsDir: targetDir,
        _guessedName: resolved.guessed,
        type: 'generic',
        kind: 'generic',
        total: Number(total) || 0,
        status: 'queued',
        percent: 0,
        downloaded: 0,
        speed: 0,
        eta: '',
        size: 0,
        error: '',
        referrer: sanitizeHeaderValue(referrer, 2048),
        cookieHeader: sanitizeHeaderValue(cookieHeader, 8192),
        _err: '',
        _running: false,
        _aria2HasSize: false,
        child: null,
        sseClients: new Set(),
        createdAt: Date.now(),
      };
      tasks.set(id, task);
      if (onEvent) {
        try { onEvent(task, { type: 'created', id: task.id }, snapshotOf(task)); } catch {}
      }
      triggerPersist();
      if (autoStart) enqueueTask(task);
      return task;
    },
    subscribe(task, res) {
      task.sseClients.add(res);
      res.write(`data: ${JSON.stringify({
        type: 'snapshot',
        status: task.status,
        percent: task.percent,
        downloaded: task.downloaded,
        total: task.total,
        speed: task.speed,
        eta: task.eta,
        id: task.id,
        fileName: task.fileName,
        error: task.error,
      })}\n\n`);
      res.on('close', () => {
        task.sseClients.delete(res);
      });
      if (!task._running && task.status === 'queued') {
        enqueueTask(task);
      }
    },
    pause(task) {
      if (task.status === 'completed' || task.status === 'cancelled') return;
      task.status = 'paused';
      task.speed = 0;
      task.eta = '';
      task._speedTracker?.reset();
      const qi = queue.indexOf(task);
      if (qi >= 0) queue.splice(qi, 1);
      if (task._pollTimer) { clearInterval(task._pollTimer); task._pollTimer = null; }
      if (task._running) {
        task._running = false;
        task._kill?.();
      }
      broadcast(task, { type: 'status', status: 'paused', percent: task.percent });
      triggerPersist();
    },
    resume(task) {
      if (task._running || task.status === 'completed' || task.status === 'cancelled') return;
      task.status = 'queued';
      task.stageLabel = '';
      task.error = '';
      broadcast(task, { type: 'status', status: 'queued', percent: task.percent });
      triggerPersist();
      enqueueTask(task);
    },
    refreshUrl(task, { url, referrer, cookieHeader } = {}) {
      if (!url || task.status === 'completed' || task.status === 'cancelled') return false;
      if (task._running) {
        task.status = 'paused';
        task._running = false;
        if (task._pollTimer) { clearInterval(task._pollTimer); task._pollTimer = null; }
        task._kill?.();
      }
      task.url = String(url).trim();
      if (typeof referrer === 'string' && referrer.trim()) {
        task.referrer = sanitizeHeaderValue(referrer, 2048);
      }
      if (typeof cookieHeader === 'string' && cookieHeader.trim()) {
        task.cookieHeader = sanitizeHeaderValue(cookieHeader, 8192);
      }
      task.status = 'queued';
      task.stageLabel = '';
      task.error = '';
      broadcast(task, { type: 'status', status: 'queued', percent: task.percent });
      triggerPersist();
      enqueueTask(task);
      return true;
    },
    cancel(task) {
      task.status = 'cancelled';
      task.speed = 0;
      task.eta = '';
      task._speedTracker?.reset();
      const qi = queue.indexOf(task);
      if (qi >= 0) queue.splice(qi, 1);
      if (task._pollTimer) { clearInterval(task._pollTimer); task._pollTimer = null; }
      if (task._running) {
        task._running = false;
        task._kill?.();
      }
      const out = join(task.downloadsDir || dlDir(), task.fileName);
      setTimeout(() => {
        try { if (existsSync(out + '.aria2')) unlinkSync(out + '.aria2'); } catch {}
        try { if (existsSync(out) && task.status === 'cancelled') unlinkSync(out); } catch {}
      }, 400);
      finishClients(task, { type: 'cancelled', message: '已取消' });
      tasks.delete(task.id);
      triggerPersist();
    },
  };
}
