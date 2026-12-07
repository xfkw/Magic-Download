const I18N = globalThis.DD_EXT_I18N;
const targetInput = document.getElementById('targetUrl');
const minSizeInput = document.getElementById('minSize');
const interceptEl = document.getElementById('interceptEnabled');
const cookieSyncEl = document.getElementById('cookieSyncEnabled');
const floatingBtnEl = document.getElementById('floatingBtnEnabled');
const saveBtn = document.getElementById('saveBtn');
const syncBtn = document.getElementById('syncBtn');
const statusBox = document.getElementById('statusBox');
const connPill = document.getElementById('connPill');
const connText = document.getElementById('connText');
const extLangSelect = document.getElementById('extLangSelect');

const siteMetaEl = document.getElementById('siteMeta');
const siteImportBtn = document.getElementById('siteImportBtn');
const siteCopyBtn = document.getElementById('siteCopyBtn');
const siteExportBtn = document.getElementById('siteExportBtn');
const siteCookieMsg = document.getElementById('siteCookieMsg');

let activeTabUrl = '';
let cachedSiteResult = null;
let currentLang = 'zh-CN';
let lastConnRes = null;

function t(key, vars) {
  return I18N ? I18N.t(currentLang, key, vars) : key;
}

async function resolvePopupLanguage() {
  const d = await chrome.storage.local.get(['extLanguage', 'clientLanguage']);
  const extL = d.extLanguage || 'auto';
  if (extLangSelect) extLangSelect.value = extL;
  const raw = extL === 'auto' ? (d.clientLanguage || 'zh-CN') : extL;
  currentLang = I18N ? I18N.normalizeLang(raw) : raw;
  return currentLang;
}

function applyStaticLabels() {
  document.getElementById('appTitleEl').textContent = t('appName');
  document.getElementById('optLangAuto').textContent = t('popupLangAuto');
  extLangSelect.title = t('popupLangLabel');
  document.getElementById('siteCardTitle').textContent = t('popupSiteCookieTitle');
  siteImportBtn.textContent = t('popupImportBtn');
  siteCopyBtn.textContent = t('popupCopyTxtBtn');
  siteExportBtn.textContent = t('popupExportFileBtn');
  document.getElementById('lblIntercept').textContent = t('popupToggleIntercept');
  document.getElementById('lblCookieSync').textContent = t('popupToggleCookieSync');
  document.getElementById('lblFloating').textContent = t('popupToggleFloating');
  document.getElementById('lblTargetUrl').textContent = t('popupTargetUrlLabel');
  document.getElementById('lblMinSize').textContent = t('popupMinSizeLabel');
  saveBtn.textContent = t('popupSaveBtn');
  syncBtn.textContent = t('popupSyncBtn');
  if (lastConnRes) showConnResult(lastConnRes);
  else connText.textContent = t('popupChecking');
}

function fmtTime(ts) {
  if (!ts) return '-';
  const diff = Date.now() - ts;
  if (diff < 60 * 1000) return t('popupTimeJustNow');
  if (diff < 60 * 60 * 1000) return t('popupTimeMins', { n: Math.floor(diff / 60000) });
  return new Date(ts).toLocaleString();
}

function sendBg(payload, retries = 1) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(payload, (res) => {
        const err = chrome.runtime.lastError && chrome.runtime.lastError.message;
        if (err) {
          if (retries > 0 && /port closed|receiving end|establish connection/i.test(err)) {
            setTimeout(() => sendBg(payload, retries - 1).then(resolve), 200);
            return;
          }
          resolve({ ok: false, error: err });
          return;
        }
        resolve(res || { ok: false, error: t('errNotResp') });
      });
    } catch (e) {
      resolve({ ok: false, error: String((e && e.message) || e) });
    }
  });
}

async function directPingUrls(savedUrl) {
  const clean = String(savedUrl || 'http://127.0.0.1:3001').replace(/\/+$/, '');
  const list = [];
  const add = (u) => { if (u && !list.includes(u)) list.push(u); };
  if (/^http:\/\/localhost(:\d+)?$/i.test(clean)) {
    add(clean.replace(/^http:\/\/localhost/i, 'http://127.0.0.1'));
  }
  add(clean);
  add('http://127.0.0.1:3001');
  add('http://127.0.0.1:3002');
  for (const base of list) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 1800);
    try {
      const res = await fetch(base + '/api/status', { cache: 'no-store', signal: ac.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        return { ok: true, status: data };
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: t('popupPortErr') };
}

function showConnResult(res) {
  lastConnRes = res;
  if (res && res.ok) {
    connPill.className = 'conn-pill on';
    const p = res.status && res.status.port ? `:${res.status.port}` : '';
    connText.textContent = t('popupConnected', { port: p });
    connPill.title = t('popupConnectedTip');
  } else {
    connPill.className = 'conn-pill off';
    connText.textContent = t('popupDisconnected');
    connPill.title = (res && res.error) ? res.error : t('popupDisconnectedTip');
  }
}

async function checkConnection() {
  const { targetUrl } = await chrome.storage.local.get(['targetUrl']);
  let res = await sendBg({ type: 'ping' }, 1);
  if (!res || !res.ok) {
    res = await directPingUrls(targetUrl);
  }
  if (res && res.ok && res.status && res.status.language) {
    const srvLang = I18N ? I18N.normalizeLang(res.status.language) : res.status.language;
    const prev = await chrome.storage.local.get(['clientLanguage', 'extLanguage']);
    if (prev.clientLanguage !== srvLang) {
      await chrome.storage.local.set({ clientLanguage: srvLang });
      if ((prev.extLanguage || 'auto') === 'auto' && srvLang !== currentLang) {
        currentLang = srvLang;
        applyStaticLabels();
        renderStatusBox();
        paintSiteMeta();
      }
    }
  }
  showConnResult(res);
}

function setSiteMsg(text, cls = '') {
  siteCookieMsg.className = 'site-msg' + (cls ? ' ' + cls : '');
  siteCookieMsg.textContent = text || '';
}

function setSiteButtonsDisabled(disabled) {
  siteImportBtn.disabled = disabled;
  siteCopyBtn.disabled = disabled;
  siteExportBtn.disabled = disabled;
}

function paintSiteMeta() {
  if (!activeTabUrl) {
    siteMetaEl.textContent = t('errNeedHttpPage');
    return;
  }
  if (!cachedSiteResult) {
    siteMetaEl.textContent = t('popupSiteReading');
    return;
  }
  if (!cachedSiteResult.ok) {
    siteMetaEl.textContent = cachedSiteResult.error || t('errReadTabFail');
    return;
  }
  const r = cachedSiteResult;
  const label = r.rootDomain && r.rootDomain !== r.hostname
    ? `${r.hostname} (${r.rootDomain})`
    : (r.hostname || r.rootDomain);
  siteMetaEl.textContent = t('popupSiteCount', { label, count: r.count });
}

async function initSiteCookieSection() {
  setSiteButtonsDisabled(true);
  setSiteMsg('');
  siteMetaEl.textContent = t('popupSiteReading');
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = Array.isArray(tabs) ? tabs[0] : null;
    const url = tab && tab.url ? tab.url : '';
    if (!/^https?:\/\//i.test(url)) {
      activeTabUrl = '';
      paintSiteMeta();
      return;
    }
    activeTabUrl = url;
    const res = await sendBg({ type: 'exportSiteCookies', url }, 1);
    cachedSiteResult = res;
    paintSiteMeta();
    if (!res || !res.ok) return;
    if (res.count === 0) {
      setSiteMsg(t('popupSiteEmptyWarn'), 'warn');
    } else {
      setSiteButtonsDisabled(false);
    }
  } catch {
    siteMetaEl.textContent = t('errReadTabFail');
  }
}

async function ensureSiteCookiesFresh() {
  if (cachedSiteResult && cachedSiteResult.ok && cachedSiteResult.netscape) {
    return cachedSiteResult;
  }
  if (!activeTabUrl) return { ok: false, error: t('errPageUnsupported') };
  const res = await sendBg({ type: 'exportSiteCookies', url: activeTabUrl }, 1);
  if (res && res.ok) cachedSiteResult = res;
  return res;
}

async function writeClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

siteImportBtn.addEventListener('click', async () => {
  if (!activeTabUrl) return;
  setSiteButtonsDisabled(true);
  setSiteMsg(t('popupImportingSite'));
  const res = await sendBg({ type: 'syncSiteCookies', url: activeTabUrl }, 1);
  setSiteButtonsDisabled(false);
  if (!res || !res.ok) {
    setSiteMsg((res && res.error) || t('popupImportFail'), 'err');
    return;
  }
  setSiteMsg(t('popupImportedSite', { count: res.count, domain: res.rootDomain }), 'ok');
  checkConnection();
});

siteCopyBtn.addEventListener('click', async () => {
  const res = await ensureSiteCookiesFresh();
  if (!res || !res.ok) {
    setSiteMsg((res && res.error) || t('popupExportFail'), 'err');
    return;
  }
  const copied = await writeClipboard(res.netscape);
  if (copied) {
    setSiteMsg(t('popupCopiedTxt', { count: res.count }), 'ok');
  } else {
    setSiteMsg(t('popupCopyFallback'), 'warn');
  }
});

siteExportBtn.addEventListener('click', async () => {
  const res = await ensureSiteCookiesFresh();
  if (!res || !res.ok) {
    setSiteMsg((res && res.error) || t('popupExportFail'), 'err');
    return;
  }
  const safeName = String(res.rootDomain || res.hostname || 'site').replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileName = `${safeName}_cookies.txt`;
  const blob = new Blob([res.netscape], { type: 'text/plain;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
  setSiteMsg(t('popupExportedFile', { file: fileName, count: res.count }), 'ok');
});

async function renderStatusBox() {
  const { lastSync: s } = await chrome.storage.local.get(['lastSync']);
  statusBox.textContent = '';
  if (!s) {
    const sp = document.createElement('span');
    sp.className = 'warn';
    sp.textContent = t('popupNeverSynced');
    statusBox.appendChild(sp);
    return;
  }
  const line1 = document.createElement('div');
  line1.textContent = t('popupLastSync', { time: fmtTime(s.ts) });
  statusBox.appendChild(line1);

  const line2 = document.createElement('div');
  if (s.ok) {
    const ytSpan = `<span class="${s.youtubeLoggedIn ? 'ok' : 'warn'}">${s.youtubeLoggedIn ? t('popupYtOk') : t('popupYtNo')}</span>`;
    const blSpan = `<span class="${s.bilibiliLoggedIn ? 'ok' : 'warn'}">${s.bilibiliLoggedIn ? t('popupBlOk') : t('popupBlNo')}</span>`;
    line2.innerHTML = t('popupSyncedLine', { count: s.count || 0, yt: ytSpan, bl: blSpan });
  } else {
    const sp = document.createElement('span');
    sp.className = 'err';
    sp.textContent = t('popupSyncErrLine', { err: s.error || t('popupClientStopped') });
    line2.appendChild(sp);
  }
  statusBox.appendChild(line2);
}

async function render() {
  await resolvePopupLanguage();
  applyStaticLabels();
  const data = await chrome.storage.local.get([
    'targetUrl', 'interceptEnabled', 'cookieSyncEnabled', 'floatingBtnEnabled', 'minInterceptSizeKB',
  ]);
  targetInput.value = data.targetUrl || 'http://127.0.0.1:3001';
  interceptEl.checked = data.interceptEnabled !== false;
  cookieSyncEl.checked = data.cookieSyncEnabled !== false;
  floatingBtnEl.checked = data.floatingBtnEnabled !== false;
  minSizeInput.value = data.minInterceptSizeKB ?? 512;
  await renderStatusBox();
}

if (extLangSelect) {
  extLangSelect.addEventListener('change', async () => {
    await chrome.storage.local.set({ extLanguage: extLangSelect.value || 'auto' });
    await resolvePopupLanguage();
    applyStaticLabels();
    await renderStatusBox();
    paintSiteMeta();
  });
}

interceptEl.addEventListener('change', () => {
  chrome.storage.local.set({ interceptEnabled: interceptEl.checked });
});
cookieSyncEl.addEventListener('change', () => {
  chrome.storage.local.set({ cookieSyncEnabled: cookieSyncEl.checked });
});
floatingBtnEl.addEventListener('change', () => {
  chrome.storage.local.set({ floatingBtnEnabled: floatingBtnEl.checked });
});

saveBtn.addEventListener('click', async () => {
  let url = (targetInput.value.trim() || 'http://127.0.0.1:3001').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;

  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url)) {
    try {
      const origin = new URL(url).origin + '/*';
      const granted = await chrome.permissions.request({ origins: [origin] });
      if (!granted) {
        statusBox.textContent = '';
        const sp = document.createElement('span');
        sp.className = 'err';
        sp.textContent = t('popupPermDenied');
        statusBox.appendChild(sp);
        return;
      }
    } catch (e) {
      statusBox.textContent = '';
      const sp = document.createElement('span');
      sp.className = 'err';
      sp.textContent = t('popupInvalidUrl', { err: e.message });
      statusBox.appendChild(sp);
      return;
    }
  }

  const minKB = Math.max(0, parseInt(minSizeInput.value, 10) || 0);
  await chrome.storage.local.set({
    targetUrl: url,
    interceptEnabled: interceptEl.checked,
    cookieSyncEnabled: cookieSyncEl.checked,
    floatingBtnEnabled: floatingBtnEl.checked,
    minInterceptSizeKB: minKB,
  });
  targetInput.value = url;
  statusBox.textContent = '';
  const sp = document.createElement('span');
  sp.className = 'ok';
  sp.textContent = t('popupSavedOk');
  statusBox.appendChild(sp);
  checkConnection();
  setTimeout(renderStatusBox, 1000);
});

syncBtn.addEventListener('click', async () => {
  statusBox.textContent = t('popupSyncingYtBl');
  await sendBg({ type: 'syncNow' }, 1);
  await resolvePopupLanguage();
  applyStaticLabels();
  checkConnection();
  renderStatusBox();
});

chrome.storage.onChanged.addListener(async (changes) => {
  if (changes.clientLanguage || changes.extLanguage) {
    await resolvePopupLanguage();
    applyStaticLabels();
    renderStatusBox();
    paintSiteMeta();
  }
});

render().then(() => {
  checkConnection();
  initSiteCookieSection();
});
