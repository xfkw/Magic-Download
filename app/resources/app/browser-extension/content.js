// Magic Download 魔法下载器助手 v1.4 — YouTube / B站 Apple 液态玻璃悬浮分辨率选择器
(() => {
  'use strict';
  if (window.top !== window) return;

  if (typeof window.__ddExtCleanup === 'function') {
    try { window.__ddExtCleanup(); } catch {}
  }

  const I18N = globalThis.DD_EXT_I18N;
  const BAR_ID = 'dd-floating-download-bar';
  const PANEL_ID = 'dd-floating-quality-panel';
  const STYLE_ID = 'dd-liquid-glass-style';

  for (const staleId of [BAR_ID, PANEL_ID, STYLE_ID]) {
    const staleEl = document.getElementById(staleId);
    if (staleEl) staleEl.remove();
  }

  let enabled = true;
  let currentLang = 'zh-CN';
  let extLangPref = 'auto';
  let clientLang = 'zh-CN';
  let dismissedForUrl = '';
  let lastVisitPingUrl = '';
  let panelOpen = false;
  let feedbackTimer = null;
  let globalListenersBound = false;

  const formatCache = new Map();
  const formatInFlight = new Map();

  function t(key, vars) {
    return I18N ? I18N.t(currentLang, key, vars) : key;
  }

  function resolveEffectiveLang() {
    const raw = extLangPref === 'auto' ? (clientLang || 'zh-CN') : extLangPref;
    currentLang = I18N ? I18N.normalizeLang(raw) : raw;
    return currentLang;
  }

  function getQuickPresets() {
    return [
      {
        label: t('panelPresetBest'),
        mode: 'video',
        format: 'best',
        needsMerge: true,
        quality: t('qualityBest'),
      },
      {
        label: '4K',
        mode: 'video',
        format: 'bestvideo[height<=2160][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=2160]+bestaudio/best[height<=2160]',
        needsMerge: true,
        quality: '4K',
      },
      {
        label: '1080p',
        mode: 'video',
        format: 'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]',
        needsMerge: true,
        quality: '1080p',
      },
      {
        label: '720p',
        mode: 'video',
        format: 'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]',
        needsMerge: true,
        quality: '720p',
      },
      {
        label: '480p',
        mode: 'video',
        format: 'bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=480]+bestaudio/best[height<=480]',
        needsMerge: true,
        quality: '480p',
      },
      {
        label: t('panelPresetMp3'),
        mode: 'audio',
        format: 'bestaudio/best',
        needsMerge: false,
        quality: t('qualityAudioMp3'),
      },
    ];
  }

  function ensureLiquidStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${BAR_ID} {
        position: fixed; right: 20px; bottom: 24px; z-index: 2147483640;
        display: flex; align-items: center; gap: 6px; padding: 5.5px 8px 5.5px 6.5px;
        border-radius: 999px;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "Microsoft YaHei", sans-serif;
        font-size: 12.5px; color: #f5f5f7; user-select: none;
        background: rgba(20, 20, 24, 0.76);
        backdrop-filter: blur(28px) saturate(180%);
        -webkit-backdrop-filter: blur(28px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow:
          inset 0 1px 0 rgba(255, 255, 255, 0.24),
          inset 0 -1px 0 rgba(0, 0, 0, 0.35),
          0 12px 34px rgba(0, 0, 0, 0.48);
      }
      .dd-lg-primary {
        position: relative; overflow: hidden; isolation: isolate;
        border-radius: 999px; padding: 6px 14px;
        font-size: 12px; font-weight: 600; color: #fff; cursor: pointer; line-height: 1.2;
        letter-spacing: 0.15px;
        text-shadow: 0 1px 1.5px rgba(0, 20, 56, 0.28);
        background:
          radial-gradient(110px circle at var(--mx, 50%) var(--my, 35%), rgba(255, 255, 255, 0.28), transparent 66%),
          linear-gradient(180deg, rgba(54, 156, 255, 0.94) 0%, rgba(10, 132, 255, 0.92) 52%, rgba(0, 102, 224, 0.97) 100%);
        border: 1px solid rgba(255, 255, 255, 0.38);
        box-shadow:
          inset 0 1.5px 0 rgba(255, 255, 255, 0.58),
          inset 0 -1px 1.5px rgba(0, 32, 86, 0.28),
          0 5px 16px rgba(10, 132, 255, 0.32);
        transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.18s ease, border-color 0.15s ease;
      }
      .dd-lg-primary::before {
        content: ""; position: absolute; inset: 1px 4px auto 4px; height: 46%;
        border-radius: 999px;
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.44), rgba(255, 255, 255, 0.02));
        pointer-events: none;
      }
      .dd-lg-primary::after {
        content: ""; position: absolute; top: -35%; left: -75%; width: 52%; height: 170%;
        background: linear-gradient(110deg, transparent 15%, rgba(255, 255, 255, 0.40) 50%, transparent 85%);
        transform: translateX(0); transition: transform 0.58s cubic-bezier(0.22, 1, 0.36, 1);
        pointer-events: none;
      }
      .dd-lg-primary:hover:not(:disabled) {
        transform: translateY(-1px) scale(1.015);
        border-color: rgba(255, 255, 255, 0.58);
        box-shadow:
          inset 0 1.5px 0 rgba(255, 255, 255, 0.74),
          inset 0 -1px 1.5px rgba(0, 32, 86, 0.30),
          0 8px 22px rgba(10, 132, 255, 0.42);
      }
      .dd-lg-primary:hover:not(:disabled)::after { transform: translateX(350%); }
      .dd-lg-primary:active:not(:disabled) { transform: translateY(0.5px) scale(0.965); }
      .dd-lg-primary:disabled { opacity: 0.6; cursor: not-allowed; }
      .dd-lg-pill {
        position: relative; overflow: hidden;
        border-radius: 999px; padding: 6px 11px;
        font-size: 12px; font-weight: 500; color: #f5f5f7; cursor: pointer; line-height: 1.2;
        background: rgba(255, 255, 255, 0.09);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16);
        transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
      }
      .dd-lg-pill:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.16);
        border-color: rgba(255, 255, 255, 0.28);
      }
      .dd-lg-pill:active:not(:disabled) { transform: scale(0.96); }
      .dd-lg-pill:disabled { opacity: 0.6; cursor: not-allowed; }
      .dd-lg-close {
        width: 24px; height: 24px; border-radius: 999px; border: none;
        background: rgba(255, 255, 255, 0.06); color: #8e8e93; cursor: pointer;
        font-size: 11.5px; display: inline-flex; align-items: center; justify-content: center;
        transition: background 0.14s ease, color 0.14s ease;
      }
      .dd-lg-close:hover { background: rgba(255, 255, 255, 0.16); color: #f5f5f7; }
      #${PANEL_ID} {
        position: fixed; right: 20px; bottom: 72px; width: 340px; max-height: 72vh;
        z-index: 2147483641; display: none; flex-direction: column;
        border-radius: 20px; box-sizing: border-box; overflow: hidden; user-select: none;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "Microsoft YaHei", sans-serif;
        color: #f5f5f7;
        background: rgba(18, 18, 22, 0.88);
        backdrop-filter: blur(32px) saturate(180%);
        -webkit-backdrop-filter: blur(32px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.15);
        box-shadow:
          inset 0 1px 0 rgba(255, 255, 255, 0.22),
          inset 0 -1px 0 rgba(0, 0, 0, 0.35),
          0 20px 54px rgba(0, 0, 0, 0.60);
        animation: ddPanelIn 0.24s cubic-bezier(0.22, 1.12, 0.36, 1);
      }
      @keyframes ddPanelIn {
        from { opacity: 0; transform: translateY(8px) scale(0.96); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .dd-lg-preset {
        border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 999px;
        padding: 6px 6px; font-size: 11.5px; font-weight: 500; color: #f5f5f7;
        background: rgba(255, 255, 255, 0.08);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16);
        cursor: pointer; white-space: nowrap; transition: all 0.15s ease;
      }
      .dd-lg-preset:hover:not(:disabled) {
        background: rgba(10, 132, 255, 0.22);
        border-color: rgba(10, 132, 255, 0.56);
        transform: translateY(-0.5px);
      }
      .dd-lg-preset-best {
        background: linear-gradient(180deg, rgba(54, 156, 255, 0.94), rgba(0, 102, 224, 0.96));
        border-color: rgba(255, 255, 255, 0.38);
        font-weight: 600;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55), 0 4px 12px rgba(10, 132, 255, 0.28);
      }
      .dd-lg-row {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        width: 100%; text-align: left;
        border: 1px solid rgba(255, 255, 255, 0.09); border-radius: 12px;
        padding: 7.5px 10px;
        background: rgba(255, 255, 255, 0.05);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10);
        color: #f5f5f7; cursor: pointer; font-size: 12px;
        transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
      }
      .dd-lg-row:hover:not(:disabled) {
        background: rgba(10, 132, 255, 0.18);
        border-color: rgba(10, 132, 255, 0.55);
        transform: translateY(-0.5px);
      }
      .dd-lg-row-audio:hover:not(:disabled) {
        background: rgba(48, 209, 88, 0.16);
        border-color: rgba(48, 209, 88, 0.50);
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function isVideoWatchPage() {
    const h = location.hostname.toLowerCase();
    const p = location.pathname;
    if (h.includes('youtube.com')) {
      return (p === '/watch' && new URLSearchParams(location.search).has('v')) ||
        p.startsWith('/shorts/') ||
        p.startsWith('/live/');
    }
    if (h.includes('bilibili.com')) {
      return /^\/(video|bangumi\/play)\//.test(p);
    }
    return false;
  }

  function cleanTitle() {
    return (document.title || t('defaultVideoTitle'))
      .replace(/\s*-\s*YouTube$/i, '')
      .replace(/_哔哩哔哩_bilibili$/i, '')
      .trim() || t('defaultVideoTitle');
  }

  function getThumbnail() {
    return document.querySelector('meta[property="og:image"]')?.content || '';
  }

  function sendRuntimeMessage(payload, timeoutMs = 10000, retries = 1) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        resolve(res);
      };

      const safetyTimer = setTimeout(() => {
        done({ ok: false, error: t('msgTimeout') });
      }, timeoutMs);

      try {
        chrome.runtime.sendMessage(payload, (res) => {
          const lastErr = chrome.runtime.lastError && chrome.runtime.lastError.message;
          if (lastErr) {
            clearTimeout(safetyTimer);
            settled = true;
            if (/invalidated/i.test(lastErr)) {
              resolve({ ok: false, error: t('msgExtUpdated') });
              return;
            }
            if (/message port closed|receiving end does not exist|could not establish connection/i.test(lastErr) && retries > 0) {
              setTimeout(() => {
                sendRuntimeMessage(payload, timeoutMs, retries - 1).then(resolve);
              }, 280);
              return;
            }
            resolve({ ok: false, error: t('msgExtConnFail') });
            return;
          }
          done(res || { ok: false, error: t('msgNoResp') });
        });
      } catch (err) {
        clearTimeout(safetyTimer);
        settled = true;
        const stale = /invalidated/i.test(String(err && err.message));
        resolve({
          ok: false,
          error: stale ? t('msgExtUpdated') : t('msgSendFail'),
        });
      }
    });
  }

  function showFeedback(text, color) {
    const bar = document.getElementById(BAR_ID);
    const msgEl = bar && bar.querySelector('[data-dd-msg="1"]');
    if (!msgEl) return;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    msgEl.style.color = color;
    msgEl.textContent = text;
    msgEl.style.display = 'inline';
    feedbackTimer = setTimeout(() => {
      msgEl.style.display = 'none';
    }, 4500);
  }

  function closePanel() {
    panelOpen = false;
    const panel = document.getElementById(PANEL_ID);
    if (panel) panel.style.display = 'none';
  }

  function onDocClick(e) {
    if (!panelOpen) return;
    const bar = document.getElementById(BAR_ID);
    const panel = document.getElementById(PANEL_ID);
    const target = e.target;
    if ((bar && bar.contains(target)) || (panel && panel.contains(target))) return;
    closePanel();
  }

  function onDocKeydown(e) {
    if (panelOpen && e.key === 'Escape') {
      closePanel();
    }
  }

  function onDocPointerMove(e) {
    const tEl = e.target && e.target.closest
      ? e.target.closest('.dd-lg-primary, .dd-lg-pill, .dd-lg-preset, .dd-lg-row')
      : null;
    if (!tEl) return;
    const rect = tEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const mx = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const my = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    tEl.style.setProperty('--mx', `${mx.toFixed(1)}%`);
    tEl.style.setProperty('--my', `${my.toFixed(1)}%`);
  }

  function bindGlobalListeners() {
    if (globalListenersBound) return;
    globalListenersBound = true;
    document.addEventListener('click', onDocClick, true);
    document.addEventListener('keydown', onDocKeydown);
    document.addEventListener('pointermove', onDocPointerMove, { passive: true });
  }

  async function dispatchDownload(opts, triggerBtn) {
    if (triggerBtn && triggerBtn.disabled) return;
    const isSimpleBtn = !!(triggerBtn && triggerBtn.childElementCount === 0);
    const origText = isSimpleBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      if (isSimpleBtn) triggerBtn.textContent = t('barSyncing');
      else triggerBtn.style.opacity = '0.6';
    }
    showFeedback(t('barQueueing'), '#7cc0ff');
    const res = await sendRuntimeMessage({
      type: 'downloadPage',
      url: location.href,
      title: opts.title || cleanTitle(),
      thumbnail: opts.thumbnail || getThumbnail(),
      mode: opts.mode || 'video',
      format: opts.format || '',
      needsMerge: opts.needsMerge,
      quality: opts.quality || '',
      estSize: opts.estSize || 0,
    }, 12000, 1);

    if (triggerBtn) {
      triggerBtn.disabled = false;
      if (isSimpleBtn) triggerBtn.textContent = origText;
      else triggerBtn.style.opacity = '';
    }

    if (!res || !res.ok) {
      const errText = (res && res.error) ? res.error : t('barOpenClientFirst');
      const isWarm = errText === t('msgTimeout') || errText === t('msgExtUpdated') || errText === t('msgExtConnFail') || errText === t('msgSendFail');
      showFeedback(errText, isWarm ? '#ffd54f' : '#ff8a80');
      return;
    }

    closePanel();
    let label;
    if (opts.mode === 'audio') {
      label = (opts.quality && opts.quality !== t('qualityAudioMp3'))
        ? t('barQueuedQualityMp3', { quality: opts.quality })
        : t('barQueuedMp3');
    } else {
      label = t('barQueuedVideo', { quality: opts.quality || t('qualityBest') });
    }
    showFeedback(label, '#8ee0a8');
  }

  function createEl(tag, css, text, cls) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (css) node.style.cssText = css;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function fetchFormatsForUrl(url, forceRefresh = false) {
    if (!forceRefresh && formatCache.has(url)) {
      return Promise.resolve({ ok: true, info: formatCache.get(url) });
    }
    if (!forceRefresh && formatInFlight.has(url)) {
      return formatInFlight.get(url);
    }
    const p = sendRuntimeMessage({ type: 'fetchFormats', url }, 68000, 1)
      .then((res) => {
        if (res && res.ok && res.info) {
          formatCache.set(url, res.info);
        }
        return res;
      })
      .finally(() => {
        if (formatInFlight.get(url) === p) {
          formatInFlight.delete(url);
        }
      });
    formatInFlight.set(url, p);
    return p;
  }

  function renderPanelFormats(bodyEl, targetUrl, forceRefresh = false) {
    while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);

    if (!forceRefresh && formatCache.has(targetUrl)) {
      paintParsedInfo(bodyEl, targetUrl, formatCache.get(targetUrl));
      return;
    }

    const loadingBox = createEl(
      'div',
      'padding:12px 10px;border-radius:12px;background:rgba(255,255,255,0.06);color:#c2cfe2;font-size:12px;line-height:1.5;text-align:center;',
      t('panelLoadingFormats')
    );
    bodyEl.appendChild(loadingBox);

    fetchFormatsForUrl(targetUrl, forceRefresh).then((res) => {
      if (location.href !== targetUrl) return;
      const panel = document.getElementById(PANEL_ID);
      if (!panel) return;
      while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);

      if (!res || !res.ok || !res.info) {
        const errWrap = createEl(
          'div',
          'padding:10px;border-radius:12px;background:rgba(255,107,107,0.14);border:1px solid rgba(255,107,107,0.34);color:#ffb8b8;font-size:11.5px;line-height:1.5;display:flex;flex-direction:column;gap:8px;'
        );
        errWrap.appendChild(createEl('div', '', (res && res.error) ? res.error : t('panelParseFailFallback')));
        const retryBtn = createEl(
          'button',
          'align-self:flex-start;border:1px solid rgba(255,255,255,0.22);border-radius:999px;padding:4px 12px;font-size:11.5px;font-weight:600;background:rgba(255,255,255,0.14);color:#fff;cursor:pointer;',
          t('panelRetryBtn')
        );
        retryBtn.onclick = (e) => {
          e.stopPropagation();
          renderPanelFormats(bodyEl, targetUrl, true);
        };
        errWrap.appendChild(retryBtn);
        bodyEl.appendChild(errWrap);
        return;
      }

      paintParsedInfo(bodyEl, targetUrl, res.info);
    });
  }

  function paintParsedInfo(bodyEl, targetUrl, info) {
    if (info.cookieWarning || info.lowQualityOnly) {
      const warnText = info.cookieWarning || t('panelLowQualityWarn');
      const warnBox = createEl(
        'div',
        'margin-bottom:8px;padding:7px 9px;border-radius:10px;background:rgba(255,193,7,0.15);border:1px solid rgba(255,193,7,0.38);color:#ffe082;font-size:11px;line-height:1.45;',
        warnText
      );
      bodyEl.appendChild(warnBox);
    }

    const formats = Array.isArray(info.formats) ? info.formats : [];
    const audioFormats = Array.isArray(info.audioFormats) ? info.audioFormats : [];

    if (formats.length > 0) {
      const list = createEl('div', 'display:flex;flex-direction:column;gap:5px;');
      for (const f of formats) {
        const row = createEl('button', '', null, 'dd-lg-row');
        const left = createEl('span', 'display:flex;align-items:center;gap:7px;min-width:0;');
        const qBadge = createEl(
          'span',
          'display:inline-block;padding:2px 8px;border-radius:999px;background:rgba(70,158,255,0.28);border:1px solid rgba(116,194,255,0.35);color:#9ad0ff;font-weight:700;font-size:11.5px;flex-shrink:0;',
          f.quality || t('defaultVideoTitle')
        );
        const extUpper = String(f.ext || 'mp4').toUpperCase();
        const tagText = f.needsMerge ? t('panelTagMerge', { ext: extUpper }) : t('panelTagDirect', { ext: extUpper });
        const tag = createEl(
          'span',
          'color:#c3cfe2;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;',
          tagText
        );
        left.appendChild(qBadge);
        left.appendChild(tag);

        const sizeSpan = createEl(
          'span',
          'color:#8ee0a8;font-size:11.5px;font-weight:600;flex-shrink:0;',
          f.filesizeStr || t('panelSizeUnknown')
        );
        row.appendChild(left);
        row.appendChild(sizeSpan);

        row.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (location.href !== targetUrl) return;
          dispatchDownload({
            mode: 'video',
            format: f.formatId,
            needsMerge: !!f.needsMerge,
            quality: f.quality || t('defaultVideoTitle'),
            estSize: f.filesize || 0,
            title: info.title || cleanTitle(),
            thumbnail: info.thumbnail || getThumbnail(),
          }, row);
        };
        list.appendChild(row);
      }
      bodyEl.appendChild(list);
    }

    if (audioFormats.length > 0) {
      bodyEl.appendChild(createEl(
        'div',
        'margin:10px 0 5px;font-size:11px;color:#9eb0c9;font-weight:600;',
        t('panelPureAudioHeading')
      ));
      const aList = createEl('div', 'display:flex;flex-direction:column;gap:5px;');
      for (const af of audioFormats) {
        const row = createEl('button', '', null, 'dd-lg-row dd-lg-row-audio');
        const left = createEl('span', 'display:flex;align-items:center;gap:7px;');
        left.appendChild(createEl(
          'span',
          'display:inline-block;padding:2px 8px;border-radius:999px;background:rgba(142,224,168,0.22);border:1px solid rgba(142,224,168,0.36);color:#9beab4;font-weight:700;font-size:11.5px;',
          `🎵 ${af.quality || t('panelAudioLabel')}`
        ));
        left.appendChild(createEl('span', 'color:#c3cfe2;font-size:11px;', 'MP3'));

        row.appendChild(left);
        row.appendChild(createEl('span', 'color:#8ee0a8;font-size:11.5px;font-weight:600;', af.filesizeStr || t('panelSizeUnknown')));

        row.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (location.href !== targetUrl) return;
          dispatchDownload({
            mode: 'audio',
            format: af.formatId,
            needsMerge: false,
            quality: `${af.quality || t('panelAudioLabel')} MP3`,
            estSize: af.filesize || 0,
            title: info.title || cleanTitle(),
            thumbnail: info.thumbnail || getThumbnail(),
          }, row);
        };
        aList.appendChild(row);
      }
      bodyEl.appendChild(aList);
    }
  }

  function buildPanel() {
    ensureLiquidStyles();
    let panel = document.getElementById(PANEL_ID);
    if (panel) panel.remove();

    panel = createEl('div', '');
    panel.id = PANEL_ID;
    panel.onclick = (e) => e.stopPropagation();

    const header = createEl(
      'div',
      'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 13px;border-bottom:1px solid rgba(255,255,255,0.12);'
    );
    const titleBox = createEl('div', 'min-width:0;flex:1;');
    titleBox.appendChild(createEl('div', 'font-size:12.5px;font-weight:700;color:#fff;', t('panelTitle')));
    const videoTitleEl = createEl(
      'div',
      'font-size:11px;color:#9eb0c9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;',
      cleanTitle()
    );
    videoTitleEl.setAttribute('data-dd-title', '1');
    titleBox.appendChild(videoTitleEl);

    const headerActions = createEl('div', 'display:flex;align-items:center;gap:5px;flex-shrink:0;');
    const refreshBtn = createEl(
      'button',
      'border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.1);color:#e2ebfa;border-radius:999px;padding:4px 8px;font-size:11.5px;cursor:pointer;line-height:1;',
      '🔄'
    );
    refreshBtn.title = t('panelRefreshTitle');
    const panelCloseBtn = createEl('button', '', '✕', 'dd-lg-close');
    panelCloseBtn.title = t('panelCloseTitle');
    panelCloseBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      closePanel();
    };
    headerActions.appendChild(refreshBtn);
    headerActions.appendChild(panelCloseBtn);
    header.appendChild(titleBox);
    header.appendChild(headerActions);
    panel.appendChild(header);

    const quickSec = createEl('div', 'padding:10px 13px 9px;border-bottom:1px solid rgba(255,255,255,0.1);');
    quickSec.appendChild(createEl(
      'div',
      'font-size:11px;color:#9eb0c9;font-weight:600;margin-bottom:7px;',
      t('panelQuickTitle')
    ));
    const quickGrid = createEl('div', 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;');
    for (const preset of getQuickPresets()) {
      const cls = preset.format === 'best' ? 'dd-lg-preset dd-lg-preset-best' : 'dd-lg-preset';
      const btn = createEl('button', '', preset.label, cls);
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        dispatchDownload({
          mode: preset.mode,
          format: preset.format,
          needsMerge: preset.needsMerge,
          quality: preset.quality,
        }, btn);
      };
      quickGrid.appendChild(btn);
    }
    quickSec.appendChild(quickGrid);
    panel.appendChild(quickSec);

    const exactSec = createEl('div', 'padding:10px 13px 13px;overflow-y:auto;flex:1;min-height:90px;');
    exactSec.appendChild(createEl(
      'div',
      'font-size:11px;color:#9eb0c9;font-weight:600;margin-bottom:7px;',
      t('panelExactTitle')
    ));
    const exactBody = createEl('div', '');
    exactBody.setAttribute('data-dd-exact-body', '1');
    exactSec.appendChild(exactBody);
    panel.appendChild(exactSec);

    refreshBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      renderPanelFormats(exactBody, location.href, true);
    };

    (document.body || document.documentElement).appendChild(panel);
    return panel;
  }

  function ensurePanel() {
    let panel = document.getElementById(PANEL_ID);
    if (panel) return panel;
    return buildPanel();
  }

  function togglePanel() {
    const panel = ensurePanel();
    if (panelOpen) {
      closePanel();
      return;
    }
    panelOpen = true;
    const titleEl = panel.querySelector('[data-dd-title="1"]');
    if (titleEl) titleEl.textContent = cleanTitle();
    panel.style.display = 'flex';
    const exactBody = panel.querySelector('[data-dd-exact-body="1"]');
    if (exactBody) {
      renderPanelFormats(exactBody, location.href, false);
    }
  }

  function refreshBarAndPanelTexts() {
    const bar = document.getElementById(BAR_ID);
    if (bar) {
      const dl = bar.querySelector('[data-dd-dl="1"]');
      if (dl && !dl.disabled) {
        dl.textContent = t('barDownloadBtn');
        dl.title = t('barDownloadTitle');
      }
      const mp3 = bar.querySelector('[data-dd-mp3="1"]');
      if (mp3 && !mp3.disabled) {
        mp3.textContent = t('barMp3Btn');
        mp3.title = t('barMp3Title');
      }
      const cl = bar.querySelector('[data-dd-close="1"]');
      if (cl) cl.title = t('barCloseTitle');
    }
    const existingPanel = document.getElementById(PANEL_ID);
    if (existingPanel) {
      const wasOpen = panelOpen;
      buildPanel();
      if (wasOpen) {
        panelOpen = true;
        const p = document.getElementById(PANEL_ID);
        if (p) {
          p.style.display = 'flex';
          const eb = p.querySelector('[data-dd-exact-body="1"]');
          if (eb) renderPanelFormats(eb, location.href, false);
        }
      }
    }
  }

  function ensureBar() {
    bindGlobalListeners();
    ensureLiquidStyles();
    let el = document.getElementById(BAR_ID);
    const shouldShow = enabled && isVideoWatchPage() && dismissedForUrl !== location.href;
    if (!shouldShow) {
      closePanel();
      if (el) el.remove();
      const panel = document.getElementById(PANEL_ID);
      if (panel) panel.remove();
      return;
    }
    if (location.href !== lastVisitPingUrl) {
      lastVisitPingUrl = location.href;
      closePanel();
      try { chrome.runtime.sendMessage({ type: 'pageVisited' }); } catch {}
    }
    if (el) return;

    el = createEl('div', '');
    el.id = BAR_ID;

    const dlBtn = createEl('button', '', t('barDownloadBtn'), 'dd-lg-primary');
    dlBtn.setAttribute('data-dd-dl', '1');
    dlBtn.title = t('barDownloadTitle');
    dlBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      togglePanel();
    };

    const mp3Btn = createEl('button', '', t('barMp3Btn'), 'dd-lg-pill');
    mp3Btn.setAttribute('data-dd-mp3', '1');
    mp3Btn.title = t('barMp3Title');
    mp3Btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      dispatchDownload({
        mode: 'audio',
        format: 'bestaudio/best',
        needsMerge: false,
        quality: t('qualityAudioMp3'),
      }, mp3Btn);
    };

    const msgEl = createEl(
      'span',
      'font-size:11.5px;color:#8ee0a8;display:none;max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'
    );
    msgEl.setAttribute('data-dd-msg', '1');

    const closeBtn = createEl('button', '', '✕', 'dd-lg-close');
    closeBtn.setAttribute('data-dd-close', '1');
    closeBtn.title = t('barCloseTitle');
    closeBtn.onclick = () => {
      dismissedForUrl = location.href;
      closePanel();
      el.remove();
    };

    el.appendChild(dlBtn);
    el.appendChild(mp3Btn);
    el.appendChild(msgEl);
    el.appendChild(closeBtn);
    (document.body || document.documentElement).appendChild(el);
  }

  chrome.storage.local.get(['floatingBtnEnabled', 'extLanguage', 'clientLanguage'], (d) => {
    enabled = d.floatingBtnEnabled !== false;
    extLangPref = d.extLanguage || 'auto';
    clientLang = d.clientLanguage || 'zh-CN';
    resolveEffectiveLang();
    ensureBar();
  });

  function onStorageChanged(changes) {
    let langChanged = false;
    if (changes.extLanguage) {
      extLangPref = changes.extLanguage.newValue || 'auto';
      langChanged = true;
    }
    if (changes.clientLanguage) {
      clientLang = changes.clientLanguage.newValue || 'zh-CN';
      langChanged = true;
    }
    if (langChanged) {
      resolveEffectiveLang();
      refreshBarAndPanelTexts();
    }
    if (changes.floatingBtnEnabled) {
      enabled = changes.floatingBtnEnabled.newValue !== false;
      ensureBar();
    }
  }
  chrome.storage.onChanged.addListener(onStorageChanged);

  let lastHref = location.href;
  window.addEventListener('yt-navigate-finish', ensureBar);
  window.addEventListener('popstate', ensureBar);
  const navTimer = setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      ensureBar();
    }
  }, 1200);

  window.__ddExtCleanup = () => {
    clearInterval(navTimer);
    window.removeEventListener('yt-navigate-finish', ensureBar);
    window.removeEventListener('popstate', ensureBar);
    try { chrome.storage.onChanged.removeListener(onStorageChanged); } catch {}
    if (globalListenersBound) {
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onDocKeydown);
      document.removeEventListener('pointermove', onDocPointerMove);
      globalListenersBound = false;
    }
    for (const id of [BAR_ID, PANEL_ID, STYLE_ID]) {
      const node = document.getElementById(id);
      if (node) node.remove();
    }
  };
})();
