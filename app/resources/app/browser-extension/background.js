// Magic Download 魔法下载器助手 v1.4 — 后台 Service Worker
// 1) 严格仅接管正在进行的全新下载（防止重启/加载扩展时重下历史记录）
// 2) 透传 Referer 与当前域名 Cookie，提升防盗链/网盘直链成功率
// 3) 实时自动同步 YouTube 与 B站 登录 Cookie（按域名合并，互不覆盖）
// 4) 自动跟随 Magic Download 客户端语言设置（中 / 英 / 韩 / 日）

importScripts('i18n.js');

const DEFAULT_CFG = {
  targetUrl: 'http://127.0.0.1:3001',
  interceptEnabled: true,
  cookieSyncEnabled: true,
  floatingBtnEnabled: true,
  minInterceptSizeKB: 512,
  extLanguage: 'auto',
  clientLanguage: 'zh-CN',
};

const SYNC_ALARM = 'dd-cookie-sync';
const SKIP_EXT_RE = /\.(html?|mhtml|svg|xhtml)$/i;
const recentUrls = new Map();
let syncTimer = null;
let lastVisitSyncTs = 0;
let lastSyncSuccessTs = 0;
let lastMenuLang = '';

function t(lang, key, vars) {
  return globalThis.DD_EXT_I18N ? globalThis.DD_EXT_I18N.t(lang, key, vars) : key;
}

async function getEffectiveLang() {
  const stored = await chrome.storage.local.get(['extLanguage', 'clientLanguage']);
  const extL = stored.extLanguage || 'auto';
  const raw = extL === 'auto' ? (stored.clientLanguage || 'zh-CN') : extL;
  return globalThis.DD_EXT_I18N ? globalThis.DD_EXT_I18N.normalizeLang(raw) : raw;
}

function setupContextMenus(lang) {
  const eff = globalThis.DD_EXT_I18N ? globalThis.DD_EXT_I18N.normalizeLang(lang) : lang;
  if (eff === lastMenuLang) return;
  lastMenuLang = eff;
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'dd-download-link',
        title: t(eff, 'menuDownloadLink'),
        contexts: ['link'],
      });
      chrome.contextMenus.create({
        id: 'dd-download-page-video',
        title: t(eff, 'menuDownloadPage'),
        contexts: ['page', 'video'],
        documentUrlPatterns: ['*://*.youtube.com/*', '*://*.bilibili.com/*', '*://youtu.be/*'],
      });
    });
  } catch {}
}

async function updateClientLang(serverLang) {
  if (!serverLang) return;
  const norm = globalThis.DD_EXT_I18N ? globalThis.DD_EXT_I18N.normalizeLang(serverLang) : serverLang;
  const stored = await chrome.storage.local.get(['clientLanguage', 'extLanguage']);
  if (stored.clientLanguage !== norm) {
    await chrome.storage.local.set({ clientLanguage: norm });
  }
  const eff = (stored.extLanguage || 'auto') === 'auto' ? norm : stored.extLanguage;
  setupContextMenus(eff);
}

async function getConfig() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_CFG));
  return {
    targetUrl: String(stored.targetUrl || DEFAULT_CFG.targetUrl).replace(/\/+$/, ''),
    interceptEnabled: stored.interceptEnabled !== false,
    cookieSyncEnabled: stored.cookieSyncEnabled !== false,
    floatingBtnEnabled: stored.floatingBtnEnabled !== false,
    minInterceptSizeKB: Number(stored.minInterceptSizeKB ?? DEFAULT_CFG.minInterceptSizeKB),
  };
}

function fileNameFromUrl(url) {
  try {
    const u = new URL(url);
    const name = decodeURIComponent(u.pathname.split('/').pop() || '');
    if (name && /\.[A-Za-z0-9]{1,10}$/.test(name)) return name;
  } catch {}
  return '';
}

function isLocalDownloaderUrl(url) {
  try {
    const u = new URL(url);
    return (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && Number(u.port || 80) >= 3001 && Number(u.port || 80) <= 3050;
  } catch {
    return false;
  }
}

async function getCookieHeaderForUrl(url) {
  try {
    const list = await chrome.cookies.getAll({ url });
    if (!Array.isArray(list) || !list.length) return '';
    return list.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

async function notify(title, message) {
  try {
    await chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icon128.png',
      title,
      message,
    });
  } catch {}
}

async function setBadge(text, color) {
  try {
    await chrome.action.setBadgeText({ text });
    if (color) await chrome.action.setBadgeBackgroundColor({ color });
  } catch {}
}

function candidateBaseUrls(cfgTargetUrl) {
  const clean = String(cfgTargetUrl || DEFAULT_CFG.targetUrl).replace(/\/+$/, '');
  const list = [];
  const add = (u) => { if (u && !list.includes(u)) list.push(u); };
  if (/^http:\/\/localhost(:\d+)?$/i.test(clean)) {
    add(clean.replace(/^http:\/\/localhost/i, 'http://127.0.0.1'));
  }
  add(clean);
  if (/^http:\/\/(localhost|127\.0\.0\.1):3001$/i.test(clean)) {
    add('http://127.0.0.1:3002');
  }
  return list;
}

async function fetchLocal(path, init = {}, timeoutMs = 4000) {
  const cfg = await getConfig();
  const bases = candidateBaseUrls(cfg.targetUrl);
  let lastErr = null;
  for (const base of bases) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(base + path, { ...init, signal: ac.signal });
      clearTimeout(timer);
      return { res, base };
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
    }
  }
  const lang = await getEffectiveLang();
  throw lastErr || new Error(t(lang, 'errConnectClient'));
}

async function sendGenericToDownloader(url, fileName, total = 0, referrer = '', cookieHeader = '') {
  try {
    const { res } = await fetchLocal('/api/generic/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        fileName: fileName || fileNameFromUrl(url),
        total,
        referrer: referrer || '',
        cookieHeader: cookieHeader || '',
      }),
    }, 1500);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function ensureRecentCookies(maxAgeMs = 30000, timeoutMs = 2000) {
  if (Date.now() - lastSyncSuccessTs <= maxAgeMs) return true;
  let timer = null;
  try {
    return await Promise.race([
      syncCookies('page-action').catch(() => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function sendVideoPageToDownloader(urlOrOpts, title, mode = 'video', thumbnail = '') {
  const lang = await getEffectiveLang();
  const opts = typeof urlOrOpts === 'object' && urlOrOpts !== null
    ? urlOrOpts
    : { url: urlOrOpts, title, mode, thumbnail };
  const targetMode = opts.mode === 'audio' ? 'audio' : 'video';
  const qualityLabel = opts.quality || (targetMode === 'audio' ? t(lang, 'qualityAudioMp3') : t(lang, 'qualityBest'));
  try {
    const payload = targetMode === 'audio'
      ? {
          url: opts.url,
          format: opts.format || 'bestaudio/best',
          type: 'audio',
          needsMerge: false,
          title: opts.title || t(lang, 'defaultAudioTitle'),
          thumbnail: opts.thumbnail || '',
          quality: qualityLabel,
          estSize: Number(opts.estSize) || 0,
        }
      : {
          url: opts.url,
          format: opts.format || 'best',
          type: 'video',
          needsMerge: opts.needsMerge !== false,
          title: opts.title || t(lang, 'defaultVideoTitle'),
          thumbnail: opts.thumbnail || '',
          quality: qualityLabel,
          estSize: Number(opts.estSize) || 0,
        };
    const { res } = await fetchLocal('/api/download/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, 6000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || t(lang, 'errServiceHttp', { status: res.status }) };
    return { ok: true, data, quality: qualityLabel };
  } catch {
    return { ok: false, error: t(lang, 'errConnectClient') };
  }
}

async function fetchVideoFormats(url) {
  await ensureRecentCookies(30000, 2000);
  const lang = await getEffectiveLang();
  const keepAlive = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => {}); } catch {}
  }, 20000);
  try {
    const { res } = await fetchLocal('/api/info?url=' + encodeURIComponent(url), {}, 65000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.error || t(lang, 'errParseHttp', { status: res.status }) };
    }
    return { ok: true, info: data };
  } catch {
    return { ok: false, error: t(lang, 'errConnectClient') };
  } finally {
    clearInterval(keepAlive);
  }
}

const SECOND_LEVEL_TLDS = new Set([
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'co.uk', 'co.jp', 'com.tw', 'com.hk', 'com.au', 'com.br',
]);

function extractRootDomain(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) {
    return host;
  }
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const last2 = parts.slice(-2).join('.');
  if (SECOND_LEVEL_TLDS.has(last2) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return last2;
}

function toNetscape(cookies, siteLabel = '') {
  const lines = [
    '# Netscape HTTP Cookie File',
    '# https://curl.haxx.se/rfc/cookie_spec.html',
    '# Exported by Magic Download Helper',
  ];
  if (siteLabel) lines.push(`# Site: ${siteLabel}`);
  lines.push('');
  const fallbackExp = Math.floor(Date.now() / 1000) + 86400;
  for (const c of cookies) {
    const domain = c.domain || '';
    const includeSub = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const path = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expires = c.session || !c.expirationDate
      ? fallbackExp
      : Math.floor(c.expirationDate);
    lines.push([domain, includeSub, path, secure, expires, c.name, c.value].join('\t'));
  }
  return lines.join('\n') + '\n';
}

async function getCookiesForSite(rawUrl) {
  const lang = await getEffectiveLang();
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return { ok: false, error: t(lang, 'errInvalidPageUrl') };
  }
  if (!/^https?:$/i.test(u.protocol)) {
    return { ok: false, error: t(lang, 'errPageUnsupported') };
  }
  const hostname = u.hostname;
  const rootDomain = extractRootDomain(hostname);
  try {
    const [byUrl, byDomain] = await Promise.all([
      chrome.cookies.getAll({ url: rawUrl }).catch(() => []),
      rootDomain ? chrome.cookies.getAll({ domain: rootDomain }).catch(() => []) : Promise.resolve([]),
    ]);
    const map = new Map();
    for (const c of [...byUrl, ...byDomain]) {
      if (!c || !c.name) continue;
      const key = `${c.domain || ''}|${c.path || '/'}|${c.name}`;
      if (!map.has(key)) map.set(key, c);
    }
    const merged = [...map.values()].sort((a, b) => {
      const d = (a.domain || '').localeCompare(b.domain || '');
      if (d !== 0) return d;
      const p = (a.path || '').localeCompare(b.path || '');
      if (p !== 0) return p;
      return (a.name || '').localeCompare(b.name || '');
    });
    return {
      ok: true,
      hostname,
      rootDomain: rootDomain || hostname,
      count: merged.length,
      netscape: toNetscape(merged, hostname),
    };
  } catch (e) {
    return { ok: false, error: t(lang, 'errReadSiteCookies', { err: String((e && e.message) || e) }) };
  }
}

async function syncSiteCookies(rawUrl) {
  const lang = await getEffectiveLang();
  const r = await getCookiesForSite(rawUrl);
  if (!r.ok) return r;
  if (r.count === 0) {
    return { ok: false, error: t(lang, 'errNoSiteCookies', { domain: r.rootDomain }) };
  }
  try {
    const { res } = await fetchLocal('/api/cookies?source=extension&mode=merge', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: r.netscape,
    }, 4000);
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.language) await updateClientLang(data.language);
    if (!res.ok) {
      return { ok: false, error: data.error || t(lang, 'errServiceHttp', { status: res.status }) };
    }
    return { ok: true, hostname: r.hostname, rootDomain: r.rootDomain, count: r.count, data };
  } catch {
    return { ok: false, error: t(lang, 'errConnectClient') };
  }
}

async function syncCookies(reason) {
  const cfg = await getConfig();
  if (!cfg.cookieSyncEnabled && reason !== 'manual') return false;
  try {
    const [ytCookies, biliCookies] = await Promise.all([
      chrome.cookies.getAll({ domain: 'youtube.com' }),
      chrome.cookies.getAll({ domain: 'bilibili.com' }),
    ]);
    const all = [...ytCookies, ...biliCookies];
    const body = toNetscape(all);
    const { res } = await fetchLocal('/api/cookies?source=extension&mode=merge', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body,
    }, 3000);
    const data = await res.json().catch(() => ({}));
    await chrome.storage.local.set({
      lastSync: {
        ts: Date.now(),
        ok: res.ok,
        isLoggedIn: !!data.isLoggedIn,
        youtubeLoggedIn: !!data.youtubeLoggedIn,
        bilibiliLoggedIn: !!data.bilibiliLoggedIn,
        count: all.length,
        error: res.ok ? '' : (data.error || ('HTTP ' + res.status)),
        reason: reason || '',
      },
    });
    if (res.ok) {
      lastSyncSuccessTs = Date.now();
      if (data.language) await updateClientLang(data.language);
    }
    if (res.ok && data.isLoggedIn) await setBadge('✓', '#1a7f37');
    else if (res.ok) await setBadge('!', '#b25e09');
    else await setBadge('✕', '#cc0000');
    return res.ok && !!data.isLoggedIn;
  } catch (e) {
    await chrome.storage.local.set({
      lastSync: {
        ts: Date.now(),
        ok: false,
        isLoggedIn: false,
        youtubeLoggedIn: false,
        bilibiliLoggedIn: false,
        count: 0,
        error: String((e && e.message) || e),
        reason: reason || '',
      },
    });
    await setBadge('✕', '#cc0000');
    return false;
  }
}

function debounceSync(reason, ms = 1500) {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncCookies(reason), ms);
}

function isDuplicateRecentUrl(url) {
  const now = Date.now();
  for (const [k, ts] of recentUrls) {
    if (now - ts > 10000) recentUrls.delete(k);
  }
  const prev = recentUrls.get(url);
  if (prev && now - prev < 10000) return true;
  recentUrls.set(url, now);
  return false;
}

// 1) 下载接管（仅接管正在进行的全新下载）
chrome.downloads.onCreated.addListener(async (item) => {
  if (!item || !item.url || !/^https?:/i.test(item.url)) return;
  if (item.state && item.state !== 'in_progress') return;
  if (item.startTime) {
    const startMs = Date.parse(item.startTime);
    if (Number.isFinite(startMs) && Date.now() - startMs > 15000) return;
  }
  if (isLocalDownloaderUrl(item.url)) return;
  if (isDuplicateRecentUrl(item.url)) return;

  const cfg = await getConfig();
  if (!cfg.interceptEnabled) return;

  const fname = item.filename ? item.filename.split(/[\\/]/).pop() : fileNameFromUrl(item.url);
  if (fname && SKIP_EXT_RE.test(fname)) return;
  if (item.totalBytes > 0 && cfg.minInterceptSizeKB > 0 && item.totalBytes < cfg.minInterceptSizeKB * 1024) {
    return;
  }

  const cookieHeader = await getCookieHeaderForUrl(item.url);
  const r = await sendGenericToDownloader(
    item.url,
    fname,
    item.totalBytes > 0 ? item.totalBytes : 0,
    item.referrer || '',
    cookieHeader
  );
  if (r.ok) {
    const lang = await getEffectiveLang();
    try { await chrome.downloads.cancel(item.id); } catch {}
    try { await chrome.downloads.erase({ id: item.id }); } catch {}
    notify(t(lang, 'notifyTakeoverTitle'), t(lang, 'notifyTakeoverBody', { name: r.data?.fileName || fname || item.url }));
  }
});

async function reinjectVideoTabs() {
  if (!chrome.scripting || !chrome.tabs) return;
  try {
    const tabs = await chrome.tabs.query({
      url: ['*://*.youtube.com/*', '*://*.bilibili.com/*'],
    });
    for (const tab of tabs) {
      if (!tab || !tab.id) continue;
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['i18n.js', 'content.js'],
      }).catch(() => {});
    }
  } catch {}
}

// 2) 右键菜单
chrome.runtime.onInstalled.addListener(async () => {
  const lang = await getEffectiveLang();
  setupContextMenus(lang);
  chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 5 });
  syncCookies('installed');
  reinjectVideoTabs();
});

chrome.storage.onChanged.addListener(async (changes) => {
  if (changes.extLanguage || changes.clientLanguage) {
    const lang = await getEffectiveLang();
    setupContextMenus(lang);
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const lang = await getEffectiveLang();
  if (info.menuItemId === 'dd-download-link' && info.linkUrl) {
    const cookieHeader = await getCookieHeaderForUrl(info.linkUrl);
    const r = await sendGenericToDownloader(info.linkUrl, '', 0, info.pageUrl || tab?.url || '', cookieHeader);
    notify(
      t(lang, 'notifyTitle'),
      r.ok
        ? t(lang, 'notifyLinkQueued', { name: r.data?.fileName || '' })
        : t(lang, 'notifyLinkFail', { err: r.error || t(lang, 'errConnectClient') })
    );
  } else if (info.menuItemId === 'dd-download-page-video' && tab?.url) {
    const r = await sendVideoPageToDownloader(tab.url, tab.title);
    notify(
      t(lang, 'notifyTitle'),
      r.ok
        ? t(lang, 'notifyVideoQueued', { title: tab.title || '' })
        : t(lang, 'notifyLinkFail', { err: r.error || t(lang, 'errConnectClient') })
    );
  }
});

// 3) Cookie 自动同步监听
chrome.cookies.onChanged.addListener(({ cookie, removed }) => {
  const d = (cookie && cookie.domain) || '';
  if (d.includes('youtube.com') || d.includes('bilibili.com')) {
    debounceSync(removed ? 'removed' : 'changed');
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const lang = await getEffectiveLang();
  setupContextMenus(lang);
  syncCookies('startup');
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === SYNC_ALARM) syncCookies('alarm');
});

async function pingBackend() {
  try {
    const { res } = await fetchLocal('/api/status', {}, 4000);
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.language) await updateClientLang(data.language);
    return { ok: res.ok, status: data };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  const safeRespond = (val) => {
    try { sendResponse(val); } catch {}
  };
  if (msg.type === 'syncNow') {
    syncCookies('manual').then((ok) => safeRespond({ ok }));
    return true;
  }
  if (msg.type === 'pageVisited') {
    const now = Date.now();
    if (now - lastVisitSyncTs > 45000) {
      lastVisitSyncTs = now;
      syncCookies('page-visit').catch(() => {});
    }
    return;
  }
  if (msg.type === 'fetchFormats' && msg.url) {
    fetchVideoFormats(msg.url)
      .then((r) => safeRespond(r))
      .catch(async (e) => {
        const lang = await getEffectiveLang();
        safeRespond({ ok: false, error: String((e && e.message) || t(lang, 'errParseFormat')) });
      });
    return true;
  }
  if (msg.type === 'downloadPage' && msg.url) {
    (async () => {
      const lang = await getEffectiveLang();
      try {
        await ensureRecentCookies(30000, 2000);
        const r = await sendVideoPageToDownloader({
          url: msg.url,
          title: msg.title,
          thumbnail: msg.thumbnail || '',
          mode: msg.mode || 'video',
          format: msg.format || '',
          needsMerge: msg.needsMerge,
          quality: msg.quality || '',
          estSize: msg.estSize || 0,
        });
        if (r.ok) {
          notify(t(lang, 'notifyTitle'), t(lang, 'notifyPageQueued', { quality: r.quality, title: msg.title || msg.url }));
        }
        safeRespond(r);
      } catch (e) {
        safeRespond({ ok: false, error: String((e && e.message) || t(lang, 'errSendTask')) });
      }
    })();
    return true;
  }
  if (msg.type === 'exportSiteCookies' && msg.url) {
    getCookiesForSite(msg.url)
      .then((r) => safeRespond(r))
      .catch(async (e) => {
        const lang = await getEffectiveLang();
        safeRespond({ ok: false, error: String((e && e.message) || t(lang, 'errExtractFail')) });
      });
    return true;
  }
  if (msg.type === 'syncSiteCookies' && msg.url) {
    syncSiteCookies(msg.url)
      .then((r) => safeRespond(r))
      .catch(async (e) => {
        const lang = await getEffectiveLang();
        safeRespond({ ok: false, error: String((e && e.message) || t(lang, 'errSyncFailGeneric')) });
      });
    return true;
  }
  if (msg.type === 'ping') {
    pingBackend().then((r) => safeRespond(r));
    return true;
  }
});
