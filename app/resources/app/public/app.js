// Magic Download (魔法下载器) — 前端逻辑 (v1.4)
(function () {
  'use strict';

  const I18N = window.ddI18n;
  const t = (key, vars) => (I18N ? I18N.t(key, vars) : key);

  const $ = (s) => document.querySelector(s);
  const urlInput = $('#urlInput');
  const urlClearBtn = $('#urlClearBtn');
  const urlPasteBtn = $('#urlPasteBtn');
  const goBtn = $('#goBtn');
  const openFolderBtn = $('#openFolderBtn');
  const taskList = $('#taskList');
  const emptyEl = $('#empty');
  const statusPill = $('#statusPill');
  const statusTextEl = $('#statusText');
  const importCookieBtn = $('#importCookieBtn');
  const cookieHint = $('#cookieHint');
  const langMenuBtn = $('#langMenuBtn');
  const langBtnLabel = $('#langBtnLabel');
  const langMenu = $('#langMenu');
  const themeMenuBtn = $('#themeMenuBtn');
  const themeMenu = $('#themeMenu');
  const settingsLangSelect = $('#settingsLangSelect');
  const settingsGlassRange = $('#settingsGlassRange');
  const settingsGlassVal = $('#settingsGlassVal');
  const clipBanner = $('#clipBanner');
  const clipBannerUrl = $('#clipBannerUrl');
  const clipBannerGo = $('#clipBannerGo');
  const clipBannerDismiss = $('#clipBannerDismiss');
  const catList = $('#catList');
  const catIndicator = $('#catIndicator');

  const LANG_LABELS = {
    'zh-CN': '简体中文',
    en: 'English',
    ja: '日本語',
    ko: '한국어',
  };

  function setBtnText(btn, text) {
    if (!btn) return;
    const lbl = btn.querySelector('.btn-label');
    if (lbl) lbl.textContent = text;
    else btn.textContent = text;
  }

  const taskSearch = $('#taskSearch');
  const taskSearchClear = $('#taskSearchClear');
  const taskSort = $('#taskSort');
  const pauseAllBtn = $('#pauseAllBtn');
  const resumeAllBtn = $('#resumeAllBtn');
  const cleanMissingBtn = $('#cleanMissingBtn');
  const clearDoneBtn = $('#clearDoneBtn');

  const dropOverlay = $('#dropOverlay');
  const toastContainer = $('#toastContainer');

  const modal = $('#modal'), modalTitle = $('#modalTitle'), modalBody = $('#modalBody'),
        modalCancel = $('#modalCancel'), modalPreview = $('#modalPreview'),
        modalWarn = $('#modalWarn'), modalCookieShortcut = $('#modalCookieShortcut'),
        optSubMode = $('#optSubMode'), optEmbedSubs = $('#optEmbedSubs'),
        optEmbedMeta = $('#optEmbedMeta'), optClipStart = $('#optClipStart'),
        optClipEnd = $('#optClipEnd'), optSubFolder = $('#optSubFolder'),
        optSubFolderList = $('#optSubFolderList'), optUseAuthorBtn = $('#optUseAuthorBtn'),
        optDirPreview = $('#optDirPreview');
  const mediaToolsModal = $('#mediaToolsModal'), mediaToolsFile = $('#mediaToolsFile'),
        mtTabs = $('#mtTabs'), mtPanelAudio = $('#mtPanelAudio'),
        mtPanelCompress = $('#mtPanelCompress'), mtPanelTrim = $('#mtPanelTrim'),
        mtCompressPreset = $('#mtCompressPreset'), mtTrimStart = $('#mtTrimStart'),
        mtTrimEnd = $('#mtTrimEnd'), mtTrimFastCopy = $('#mtTrimFastCopy'),
        mediaToolsMsg = $('#mediaToolsMsg'), mediaToolsCancel = $('#mediaToolsCancel'),
        mediaToolsRunBtn = $('#mediaToolsRunBtn');
  const cookieModal = $('#cookieModal'), cookieText = $('#cookieText'), cookieSave = $('#cookieSave'),
        cookieCancel = $('#cookieCancel'), cookieInstallExt = $('#cookieInstallExt'),
        cookieClear = $('#cookieClear'), cookieMergeMode = $('#cookieMergeMode'),
        cookieTestBtn = $('#cookieTestBtn'), cookieImportFfBtn = $('#cookieImportFfBtn'),
        cookieModalMsg = $('#cookieModalMsg');
  const refreshUrlModal = $('#refreshUrlModal'), refreshUrlHint = $('#refreshUrlHint'),
        refreshUrlInput = $('#refreshUrlInput'), refreshUrlCancel = $('#refreshUrlCancel'),
        refreshUrlOk = $('#refreshUrlOk');
  const extModal = $('#extModal'), extBody = $('#extBody'), extClose = $('#extClose');
  const browserExtBtn = $('#browserExtBtn');
  const aboutModal = $('#aboutModal'), aboutBtn = $('#aboutBtn'), sidebarAboutBtn = $('#sidebarAboutBtn');

  if (window.ddAPI && window.ddAPI.isElectron) {
    document.documentElement.classList.add('is-electron');
    if (window.ddAPI.platform === 'darwin') document.documentElement.classList.add('is-mac');
    if (window.ddAPI.isMaximized) document.documentElement.classList.add('is-maximized');
    const winMinBtn = $('#winMinBtn');
    const winMaxBtn = $('#winMaxBtn');
    const winCloseBtn = $('#winCloseBtn');
    if (winMinBtn && window.ddAPI.winMinimize) {
      winMinBtn.addEventListener('click', () => window.ddAPI.winMinimize());
    }
    if (winMaxBtn && window.ddAPI.winToggleMaximize) {
      winMaxBtn.addEventListener('click', () => {
        window.ddAPI.winToggleMaximize().then((isMax) => {
          document.documentElement.classList.toggle('is-maximized', !!isMax);
        }).catch(() => {});
      });
    }
    if (winCloseBtn && window.ddAPI.winClose) {
      winCloseBtn.addEventListener('click', () => window.ddAPI.winClose());
    }
    if (window.ddAPI.onWinMaximizedChanged) {
      window.ddAPI.onWinMaximizedChanged((isMax) => {
        document.documentElement.classList.toggle('is-maximized', !!isMax);
      });
    }
  }

  // ================= API 封装 =================
  function apiFetch(url, opts = {}) {
    const headers = new Headers(opts.headers || {});
    if (window.ddAPI && window.ddAPI.token) {
      headers.set('X-DD-Token', window.ddAPI.token);
    }
    return fetch(url, { ...opts, headers });
  }

  function openExternalUrl(url) {
    const target = String(url || '').trim();
    if (!/^https?:\/\//i.test(target)) return;
    if (window.ddAPI && typeof window.ddAPI.openExternal === 'function') {
      window.ddAPI.openExternal(target).catch(() => {
        try { window.open(target, '_blank', 'noopener,noreferrer'); } catch {}
      });
      return;
    }
    try { window.open(target, '_blank', 'noopener,noreferrer'); } catch {}
  }

  // ================= Toast 轻提示 =================
  function showToast(message, type = 'info', duration = 3500) {
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = String(message || '');
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .2s ease';
      setTimeout(() => el.remove(), 220);
    }, duration);
  }

  // ================= 自定义确认弹窗 =================
  const confirmModal = $('#confirmModal');
  const confirmTitle = $('#confirmTitle');
  const confirmMsg = $('#confirmMsg');
  const confirmCheckWrap = $('#confirmCheckWrap');
  const confirmCheck = $('#confirmCheck');
  const confirmCheckLabel = $('#confirmCheckLabel');
  const confirmCancel = $('#confirmCancel');
  const confirmOk = $('#confirmOk');
  const confirmCloseX = $('#confirmCloseX');
  let confirmResolver = null;

  function closeConfirm(ok) {
    confirmModal.classList.add('hidden');
    if (confirmResolver) {
      const fn = confirmResolver;
      confirmResolver = null;
      fn({ ok: !!ok, checked: confirmCheck.checked });
    }
  }
  confirmCancel.onclick = () => closeConfirm(false);
  confirmCloseX.onclick = () => closeConfirm(false);
  confirmOk.onclick = () => closeConfirm(true);

  function showConfirm({ title = t('confirmTitleDefault'), message = '', confirmText = t('confirmOkDefault'), danger = false, checkboxLabel = '', defaultChecked = false }) {
    if (confirmResolver) closeConfirm(false);
    confirmTitle.textContent = title;
    confirmMsg.textContent = message;
    confirmOk.textContent = confirmText;
    confirmOk.className = danger ? 'btn btn-danger' : 'btn btn-primary btn-liquid-glass';
    if (checkboxLabel) {
      confirmCheckWrap.classList.remove('hidden');
      confirmCheckLabel.textContent = checkboxLabel;
      confirmCheck.checked = !!defaultChecked;
    } else {
      confirmCheckWrap.classList.add('hidden');
      confirmCheck.checked = false;
    }
    confirmModal.classList.remove('hidden');
    return new Promise((resolve) => { confirmResolver = resolve; });
  }

  // ================= 统一弹窗关闭（右上角 × / ESC / 遮罩点击） =================
  function closeTopModal() {
    if (!confirmModal.classList.contains('hidden')) { closeConfirm(false); return; }
    for (const m of [refreshUrlModal, modal, cookieModal, extModal, settingsModal, batchModal, aboutModal]) {
      if (m && !m.classList.contains('hidden')) { m.classList.add('hidden'); return; }
    }
  }
  let modalMouseDownTarget = null;
  document.addEventListener('mousedown', (e) => {
    modalMouseDownTarget = e.target;
  });
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-modal]');
    if (closeBtn) {
      const m = closeBtn.closest('.modal');
      if (m) m.classList.add('hidden');
      return;
    }
    if (e.target === modalMouseDownTarget && e.target.classList && e.target.classList.contains('modal')) {
      if (e.target === confirmModal) closeConfirm(false);
      else e.target.classList.add('hidden');
    }
  });
  document.addEventListener('keydown', (e) => {
    const activeDd = fluentDropdowns.find((dd) => dd.isOpen());
    if (activeDd && activeDd.handleKeyDown(e)) return;
    const tgt = e.target;
    const isEditable = tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable);
    if (e.key === 'Backspace' && !isEditable) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      if (isEditable) {
        tgt.blur();
        return;
      }
      closeTopModal();
    }
  });

  // ================= Fluent 下拉菜单控制器 =================
  const fluentDropdowns = [];
  function closeOpenMenus(restoreFocus = false) {
    let closedAny = false;
    for (const dd of fluentDropdowns) {
      if (dd.isOpen()) {
        dd.close(restoreFocus);
        closedAny = true;
      }
    }
    return closedAny;
  }

  function createFluentDropdown({ trigger, menu, onSelect }) {
    if (!trigger || !menu) {
      return { isOpen: () => false, open: () => {}, close: () => {}, setSelected: () => {} };
    }
    let open = false;
    let hideTimer = null;
    let focusedIdx = -1;
    const items = () => [...menu.querySelectorAll('.fm-item')];

    function setFocused(idx) {
      const list = items();
      if (!list.length) return;
      const wrapped = ((idx % list.length) + list.length) % list.length;
      focusedIdx = wrapped;
      list.forEach((it, i) => it.classList.toggle('is-focused', i === wrapped));
      list[wrapped].focus({ preventScroll: true });
    }

    function positionMenu() {
      const tr = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 8;
      const mw = menu.offsetWidth || 176;
      const mh = menu.offsetHeight || 160;
      let left = tr.right - mw;
      if (left + mw > vw - margin) left = vw - mw - margin;
      if (left < margin) left = margin;
      let top = tr.bottom + 6;
      if (top + mh > vh - margin) {
        const above = tr.top - mh - 6;
        top = above >= margin ? above : Math.max(margin, vh - mh - margin);
      }
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
    }

    function openMenu(viaKeyboard = false) {
      for (const other of fluentDropdowns) {
        if (other !== ctrl && other.isOpen()) other.close(false);
      }
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
      open = true;
      trigger.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      menu.classList.remove('hidden');
      positionMenu();
      requestAnimationFrame(() => {
        positionMenu();
        menu.classList.add('is-open');
      });
      const list = items();
      const selIdx = Math.max(0, list.findIndex((it) => it.classList.contains('is-selected')));
      if (viaKeyboard) {
        setFocused(selIdx);
      } else {
        focusedIdx = selIdx;
        list.forEach((it) => it.classList.remove('is-focused'));
      }
    }

    function closeMenu(restoreFocus = false) {
      if (!open && menu.classList.contains('hidden')) return;
      open = false;
      trigger.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      menu.classList.remove('is-open');
      items().forEach((it) => it.classList.remove('is-focused'));
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (!open) menu.classList.add('hidden');
      }, 180);
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    function setSelected(val) {
      items().forEach((it) => {
        const match = it.dataset.value === val;
        it.classList.toggle('is-selected', match);
        it.setAttribute('aria-checked', match ? 'true' : 'false');
      });
    }

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (open) closeMenu(false);
      else openMenu(e.detail === 0);
    });

    trigger.addEventListener('keydown', (e) => {
      if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        e.stopPropagation();
        openMenu(true);
      }
    });

    menu.addEventListener('click', (e) => {
      const btn = e.target.closest('.fm-item');
      if (!btn) return;
      e.stopPropagation();
      const val = btn.dataset.value;
      closeMenu(false);
      onSelect(val);
    });

    function handleKeyDown(e) {
      if (!open) return false;
      const list = items();
      if (!list.length) return false;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocused(focusedIdx < 0 ? 0 : focusedIdx + 1);
        return true;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocused(focusedIdx < 0 ? list.length - 1 : focusedIdx - 1);
        return true;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        setFocused(0);
        return true;
      }
      if (e.key === 'End') {
        e.preventDefault();
        setFocused(list.length - 1);
        return true;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const cur = list[focusedIdx] || list[0];
        if (cur) {
          const val = cur.dataset.value;
          closeMenu(true);
          onSelect(val);
        }
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
        return true;
      }
      if (e.key === 'Tab') {
        closeMenu(false);
      }
      return false;
    }

    const ctrl = {
      isOpen: () => open,
      open: openMenu,
      close: closeMenu,
      setSelected,
      handleKeyDown,
      reposition: () => { if (open) positionMenu(); },
    };
    fluentDropdowns.push(ctrl);
    return ctrl;
  }

  document.addEventListener('mousedown', (e) => {
    for (const dd of fluentDropdowns) {
      if (!dd.isOpen()) continue;
      const insideMenu = (langMenu && langMenu.contains(e.target)) || (themeMenu && themeMenu.contains(e.target));
      const insideBtn = (langMenuBtn && langMenuBtn.contains(e.target)) || (themeMenuBtn && themeMenuBtn.contains(e.target));
      if (!insideMenu && !insideBtn) dd.close(false);
    }
  });
  window.addEventListener('resize', () => {
    for (const dd of fluentDropdowns) dd.reposition();
  });

  // ================= 主题 & 多语言（独立管理 + 跟随系统） =================
  let currentThemePref = 'dark';
  const VALID_THEMES = ['light', 'alabaster', 'dark', 'sapphire', 'aurora', 'system'];
  let themeDirty = false;
  let glassDirty = false;
  let langDirty = false;
  const darkMediaQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let systemThemeCache = (window.ddAPI && window.ddAPI.systemTheme)
    || (darkMediaQuery && darkMediaQuery.matches ? 'dark' : 'light');

  function resolveThemeMeta(pref) {
    if (pref === 'system') {
      return systemThemeCache === 'light'
        ? { polarity: 'light', palette: 'glacier' }
        : { polarity: 'dark', palette: 'obsidian' };
    }
    if (pref === 'light') return { polarity: 'light', palette: 'glacier' };
    if (pref === 'alabaster') return { polarity: 'light', palette: 'alabaster' };
    if (pref === 'sapphire') return { polarity: 'dark', palette: 'sapphire' };
    if (pref === 'aurora') return { polarity: 'dark', palette: 'aurora' };
    return { polarity: 'dark', palette: 'obsidian' };
  }

  const themeDropdown = createFluentDropdown({
    trigger: themeMenuBtn,
    menu: themeMenu,
    onSelect: (val) => applyTheme(val, true),
  });

  const langDropdown = createFluentDropdown({
    trigger: langMenuBtn,
    menu: langMenu,
    onSelect: (val) => applyLanguage(val, true),
  });

  function applyTheme(pref, persist = false) {
    const validPref = VALID_THEMES.includes(pref) ? pref : 'dark';
    currentThemePref = validPref;
    const meta = resolveThemeMeta(validPref);
    document.documentElement.dataset.themePref = validPref;
    document.documentElement.dataset.theme = meta.polarity;
    document.documentElement.dataset.palette = meta.palette;
    themeDropdown.setSelected(validPref);
    if (typeof markThemeChoice === 'function') markThemeChoice();
    try { localStorage.setItem('dd-theme', validPref); } catch {}
    if (window.ddAPI && window.ddAPI.setTheme) {
      window.ddAPI.setTheme(validPref).catch(() => {});
    }
    if (persist) {
      themeDirty = true;
      apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: validPref }),
      }).catch(() => {});
    }
  }

  let currentGlassOpacity = 78;
  function applyGlassOpacity(pct, persist = false) {
    const parsed = parseInt(pct, 10);
    const val = Number.isFinite(parsed) ? Math.min(100, Math.max(40, parsed)) : 78;
    currentGlassOpacity = val;
    const tNorm = (val - 40) / 60; // 0.0 (通透) -> 1.0 (高实度)
    const panelA = 0.36 + tNorm * 0.61;
    const panel2A = Math.min(0.98, panelA + 0.07);
    const panel3A = Math.min(0.99, panelA + 0.12);
    const sbA = Math.min(0.97, panelA + 0.04);
    const blurPx = Math.round(38 - tNorm * 20);
    const satPct = Math.round(215 - tNorm * 35);
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--glass-panel-a', panelA.toFixed(3));
    rootStyle.setProperty('--glass-panel2-a', panel2A.toFixed(3));
    rootStyle.setProperty('--glass-panel3-a', panel3A.toFixed(3));
    rootStyle.setProperty('--glass-sb-a', sbA.toFixed(3));
    rootStyle.setProperty('--glass-blur', `${blurPx}px`);
    rootStyle.setProperty('--glass-sat', `${satPct}%`);

    if (settingsGlassRange) settingsGlassRange.value = String(val);
    if (settingsGlassVal) settingsGlassVal.textContent = `${val}%`;
    try { localStorage.setItem('dd-glass-opacity', String(val)); } catch {}
    if (window.ddAPI && window.ddAPI.setGlassOpacity) {
      window.ddAPI.setGlassOpacity(val).catch(() => {});
    }
    if (persist) {
      glassDirty = true;
      apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ glassOpacity: val }),
      }).catch(() => {});
    }
  }

  function initGlassOpacity() {
    let saved = (window.ddAPI && typeof window.ddAPI.initialGlassOpacity === 'number')
      ? window.ddAPI.initialGlassOpacity
      : null;
    if (saved === null) {
      try {
        const raw = localStorage.getItem('dd-glass-opacity');
        if (raw !== null) saved = parseInt(raw, 10);
      } catch {}
    }
    applyGlassOpacity(saved !== null && Number.isFinite(saved) ? saved : 78, false);
  }

  if (settingsGlassRange) {
    settingsGlassRange.addEventListener('input', () => { glassDirty = true; applyGlassOpacity(settingsGlassRange.value, false); });
    settingsGlassRange.addEventListener('change', () => { glassDirty = true; applyGlassOpacity(settingsGlassRange.value, true); });
  }

  function initTheme() {
    let saved = (window.ddAPI && window.ddAPI.initialTheme) ? window.ddAPI.initialTheme : null;
    if (!saved) {
      try { saved = localStorage.getItem('dd-theme'); } catch {}
    }
    applyTheme(saved || 'dark', false);
  }

  if (window.ddAPI && window.ddAPI.onSystemThemeChanged) {
    window.ddAPI.onSystemThemeChanged((resolved) => {
      systemThemeCache = resolved === 'light' ? 'light' : 'dark';
      if (currentThemePref === 'system') {
        const meta = resolveThemeMeta('system');
        document.documentElement.dataset.theme = meta.polarity;
        document.documentElement.dataset.palette = meta.palette;
      }
    });
  } else if (darkMediaQuery) {
    const onMqChange = (e) => {
      systemThemeCache = e.matches ? 'dark' : 'light';
      if (currentThemePref === 'system') {
        const meta = resolveThemeMeta('system');
        document.documentElement.dataset.theme = meta.polarity;
        document.documentElement.dataset.palette = meta.palette;
      }
    };
    if (darkMediaQuery.addEventListener) darkMediaQuery.addEventListener('change', onMqChange);
    else if (darkMediaQuery.addListener) darkMediaQuery.addListener(onMqChange);
  }

  let isParsingStatus = false;
  function refreshStatusPill() {
    const txt = isParsingStatus ? t('statusParsing') : t('statusReady');
    if (statusTextEl) statusTextEl.textContent = txt;
    else statusPill.textContent = txt;
    statusPill.classList.toggle('is-parsing', isParsingStatus);
  }

  function moveCatIndicator(targetEl, instant = false) {
    if (!catIndicator || !catList) return;
    const el = targetEl || catList.querySelector('.cat.active');
    if (!el) return;
    if (instant) catIndicator.style.transition = 'none';
    catIndicator.style.transform = `translateY(${el.offsetTop}px)`;
    catIndicator.style.height = `${el.offsetHeight}px`;
    catIndicator.style.opacity = '1';
    if (instant) {
      void catIndicator.offsetHeight;
      catIndicator.style.transition = '';
    }
  }

  function applyLanguage(lang, persist = false) {
    const next = I18N ? I18N.setLang(lang) : 'zh-CN';
    document.documentElement.lang = next;
    document.title = t('appTitle');
    if (langBtnLabel) langBtnLabel.textContent = LANG_LABELS[next] || next;
    langDropdown.setSelected(next);
    if (settingsLangSelect) settingsLangSelect.value = next;
    try { localStorage.setItem('dd-lang', next); } catch {}
    if (I18N) I18N.applyDom(document);
    refreshStatusPill();
    setBtnText(goBtn, goBtn.disabled ? t('goBtnParsing') : t('goBtn'));
    requestAnimationFrame(() => moveCatIndicator(null, true));
    if (window.ddAPI && window.ddAPI.setLanguage) {
      window.ddAPI.setLanguage(next).catch(() => {});
    }
    if (persist) {
      langDirty = true;
      apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: next }),
      }).catch(() => {});
    }
    if (typeof refresh === 'function') refresh(true);
    if (typeof loadStatus === 'function') loadStatus(false);
    if (batchModal && !batchModal.classList.contains('hidden')) renderBatchList();
    if (extModal && !extModal.classList.contains('hidden')) renderExtPanel();
    if (typeof refreshAboutText === 'function') refreshAboutText();
  }
  function initLanguage() {
    let saved = (window.ddAPI && window.ddAPI.initialLanguage) ? window.ddAPI.initialLanguage : null;
    if (!saved) {
      try { saved = localStorage.getItem('dd-lang'); } catch {}
    }
    applyLanguage(saved || 'zh-CN', false);
  }
  if (settingsLangSelect) {
    settingsLangSelect.addEventListener('change', () => applyLanguage(settingsLangSelect.value, true));
  }

  // ================= 提示音 =================
  let soundEnabled = true;
  let audioCtx = null;
  function playDingDong() {
    if (!soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const playTone = (freq, start, dur) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      };
      playTone(880, now, 0.18);
      playTone(659.25, now + 0.16, 0.34);
    } catch {}
  }

  // ================= 状态 =================
  const tasks = new Map();
  let activeCat = 'all';
  let searchQuery = '';
  let sortMode = 'default';
  let renderedKey = '';
  let sbSmoothedSpeed = 0;
  let softRefreshTimer = null;

  // ================= 工具 =================
  function fmtSize(bytes) {
    if (!bytes || bytes <= 0) return '';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0, s = bytes;
    while (s >= 1024 && i < u.length - 1) { s /= 1024; i++; }
    return s.toFixed(1) + ' ' + u[i];
  }
  const fmtSpeed = (bps) => (bps && bps > 0 ? fmtSize(bps) + '/s' : '');
  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const hm = `${hh}:${mm}`;
    if (d.toDateString() === now.toDateString()) return t('todayTime', { hm });
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hm}`;
  }
  function svgIco(path, sw = 1.65) {
    return `<svg class="ico ico-act" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  }

  function typeIcon(item) {
    if (item.type === 'audio') {
      return svgIco('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>');
    }
    const fn = (item.fileName || '').toLowerCase();
    if (item.kind === 'yt' || /\.(mp4|mkv|avi|mov|webm)$/.test(fn)) {
      return svgIco('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m10 9.5 5 2.5-5 2.5z"/>');
    }
    if (/\.(mp3|flac|wav|m4a|aac)$/.test(fn)) {
      return svgIco('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>');
    }
    if (/\.(jpg|jpeg|png|gif|webp|svg)$/.test(fn)) {
      return svgIco('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-11 9"/>');
    }
    if (/\.(zip|rar|7z|tar|gz|xz)$/.test(fn)) {
      return svgIco('<path d="M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8"/><path d="M23 3H1v5h22z"/><path d="M10 12h4"/>');
    }
    return svgIco('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>');
  }

  const VIDEO_SITE_RE = /(^|\.)(youtube\.com|youtu\.be|bilibili\.com|b23\.tv|acfun\.cn|douyin\.com|iesdouyin\.com|kuaishou\.com|ixigua\.com|xigua\.com|iqiyi\.com|youku\.com|v\.qq\.com|weibo\.com|weibo\.cn|twitter\.com|x\.com|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|vimeo\.com|dailymotion\.com|twitch\.tv|nicovideo\.jp|soundcloud\.com|bandcamp\.com|ted\.com|pornhub\.com|reddit\.com|bilibili\.tv)$/i;
  const FILE_EXT_RE = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|exe|msi|msix|apk|dmg|pkg|deb|rpm|iso|img|pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|json|xml|epub|mobi|mp3|flac|wav|aac|m4a|ogg|opus|mp4|mkv|avi|mov|wmv|flv|webm|m4v|3gp|jpg|jpeg|png|gif|bmp|svg|webp|tif|tiff|psd|ai|torrent|bin|dat|jar|war|whl|nupkg)$/i;

  function isVideoSite(u) {
    try { return VIDEO_SITE_RE.test(new URL(u).hostname); } catch { return false; }
  }
  function looksLikeDirectFile(u) {
    try { return FILE_EXT_RE.test(new URL(u).pathname); } catch { return false; }
  }
  function guessName(u) {
    try {
      const p = new URL(u).pathname;
      const last = decodeURIComponent(p.split('/').filter(Boolean).pop() || '');
      if (last && /\./.test(last)) return last;
      return '';
    } catch { return ''; }
  }
  function isHttpUrl(u) {
    return /^https?:\/\//i.test(String(u || '').trim());
  }
  const COLLECTION_RE = /(space\.bilibili\.com|bilibili\.com\/(medialist|list)\/|youtube\.com\/(playlist|channel\/|c\/|user\/|@))/i;
  function looksLikeCollectionUrl(u) { return COLLECTION_RE.test(u); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function translateStage(stageLabel) {
    if (!stageLabel) return '';
    if (stageLabel === '下载视频 (1/2)') return t('stStageVideo');
    if (stageLabel === '下载音频 (2/2)') return t('stStageAudio');
    if (stageLabel === '转换 MP3 中') return t('stStageMp3');
    if (stageLabel === '合并中') return t('stStageMerge');
    return stageLabel;
  }
  function statusTag(st, stageLabel) {
    const map = {
      queued: [t('stQueued'), 'st-queued'], downloading: [t('stDownloading'), 'st-downloading'],
      merging: [t('stMerging'), 'st-merging'], completed: [t('stCompleted'), 'st-completed'],
      paused: [t('stPaused'), 'st-paused'], error: [t('stError'), 'st-error'],
    };
    const [txt, cls] = map[st] || [st, 'st-queued'];
    const label = (st === 'downloading' || st === 'merging') && stageLabel ? translateStage(stageLabel) : txt;
    return `<span class="status-tag ${cls}">${esc(label)}</span>`;
  }
  const setStatus = (parsing) => {
    if (typeof parsing === 'boolean') {
      isParsingStatus = parsing;
      refreshStatusPill();
    } else {
      statusPill.textContent = String(parsing || t('statusReady'));
    }
  };
  const isActive = (t) => ['downloading', 'queued', 'merging', 'paused'].includes(t.status);

  function matchesCat(t, cat) {
    switch (cat) {
      case 'all': return true;
      case 'active': return isActive(t);
      case 'done': return t.status === 'completed';
      case 'video': return t.type === 'video' || (t.kind === 'yt' && t.type !== 'audio');
      case 'audio': return t.type === 'audio';
      case 'file': return t.kind === 'generic';
      case 'error': return t.status === 'error';
      default: return true;
    }
  }
  function matchesSearch(t, q) {
    if (!q) return true;
    const hay = `${t.fileName || ''} ${t.title || ''} ${t.url || ''}`.toLowerCase();
    return hay.includes(q);
  }

  // ================= 渲染与局部更新 =================
  function actionButtons(task) {
    const b = [];
    if (task.kind === 'live' && task.status === 'downloading') {
      b.push(`<button class="act-ico danger" data-act="stop-live" data-id="${task.id}" title="${esc(t('actStopLive'))}">${svgIco('<rect x="6" y="6" width="12" height="12" rx="1.5"/>')}</button>`);
    } else if (['downloading', 'queued', 'merging'].includes(task.status)) {
      b.push(`<button class="act-ico" data-act="pause" data-id="${task.id}" title="${esc(t('actPause'))}">${svgIco('<path d="M9 6v12M15 6v12"/>', 1.9)}</button>`);
    }
    if (task.kind !== 'live' && ['paused', 'error'].includes(task.status)) {
      b.push(`<button class="act-ico" data-act="resume" data-id="${task.id}" title="${esc(t('actResume'))}">${svgIco('<polygon points="7 5 19 12 7 19 7 5"/>')}</button>`);
      if (task.kind === 'generic') {
        b.push(`<button class="act-ico" data-act="refresh-url" data-id="${task.id}" title="${esc(t('actRefreshUrl'))}">${svgIco('<path d="M21 12a9 9 0 0 0-15.5-6.3L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 15.5 6.3L21 16"/><path d="M16 16h5v5"/>')}</button>`);
      }
    }
    if (task.status === 'completed') {
      b.push(`<button class="act-ico" data-act="open" data-id="${task.id}" title="${esc(t('actOpen'))}">${svgIco('<polygon points="7 5 19 12 7 19 7 5"/>')}</button>`);
      b.push(`<button class="act-ico" data-act="reveal" data-id="${task.id}" title="${esc(t('actReveal'))}">${svgIco('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>')}</button>`);
      if (!task.missing && task.type !== 'audio' && /\.(mp4|mkv|webm|mov|avi|flv|m4v)$/i.test(task.fileName || '')) {
        b.push(`<button class="act-ico" data-act="tools" data-id="${task.id}" title="${esc(t('actTools'))}">${svgIco('<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>')}</button>`);
      }
    }
    if (task.url) {
      b.push(`<button class="act-ico" data-act="copy" data-id="${task.id}" title="${esc(t('actCopy'))}">${svgIco('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>')}</button>`);
    }
    b.push(`<button class="act-ico danger" data-act="remove" data-id="${task.id}" title="${esc(t('actDelete'))}">${svgIco('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>')}</button>`);
    return b.join('');
  }

  function buildMetaHtml(item) {
    if (item.status === 'error' && item.error) {
      return `<span class="fmeta fmeta-err" title="${esc(item.error)}">❌ ${esc(item.error)}</span>`;
    }
    const timeStr = fmtTime(item.createdAt);
    const parts = [];
    if (item.kind === 'generic') {
      if (item.url) parts.push(item.url);
    } else {
      if (item.quality) parts.push(item.quality);
      parts.push(item.type === 'audio' ? t('metaAudio') : t('metaVideo'));
    }
    if (timeStr) parts.push(timeStr);
    const meta = parts.join(' · ') || (item.fileName || '');
    return `<span class="fmeta" title="${esc(item.url || meta)}">${esc(meta)}</span>`;
  }

  function buildSizeHtml(item) {
    const total = item.total || item.size || 0;
    const done = item.downloaded || (item.status === 'completed' ? (item.size || 0) : 0);
    const live = item.status === 'downloading' || item.status === 'merging' || item.status === 'paused';
    if (live && (done || total)) {
      return `<span class="size-main">${fmtSize(done) || '0 B'}</span>`
           + `<span class="size-sub">/ ${total ? fmtSize(total) : t('sizeCalculating')}</span>`;
    }
    return `<span class="size-main">${total ? fmtSize(total) : ''}</span>`;
  }

  function buildThumbHtml(t) {
    if (t.thumbnail && /^https?:\/\//i.test(t.thumbnail)) {
      return `<img class="t-img" src="${esc(t.thumbnail)}" referrerpolicy="no-referrer" alt="" loading="lazy" />`;
    }
    return `<span>${typeIcon(t)}</span>`;
  }

  function renderRow(item) {
    const name = item.status === 'completed' && item.fileName
      ? item.fileName
      : (item.kind === 'generic' ? (item.fileName || t('defaultTaskTitle')) : (item.title || t('defaultVideoTitle')));
    const missingBadge = item.status === 'completed' && item.missing
      ? `<span class="missing-badge" title="${esc(t('missingBadgeTitle'))}">${esc(t('missingBadge'))}</span>`
      : '';
    return `
      <div class="c-name">
        <div class="t-wrap">
          <div class="t-thumb">${buildThumbHtml(item)}</div>
          <div class="t-info">
            <span class="fname" title="${esc(name)}">${esc(name)}${missingBadge}</span>
            ${buildMetaHtml(item)}
          </div>
        </div>
      </div>
      <div class="c-size">${buildSizeHtml(item)}</div>
      <div class="c-progress">
        <div class="progress-pct">${statusTag(item.status, item.stageLabel)} ${Math.floor(item.percent || 0)}%</div>
        <div class="progress-bar"><div class="progress-fill" style="width:${Math.min(100, item.percent || 0)}%"></div></div>
      </div>
      <div class="c-speed">${item.status === 'downloading' ? fmtSpeed(item.speed) : ''}</div>
      <div class="c-eta">${item.status === 'downloading' ? esc(item.eta || '') : ''}</div>
      <div class="c-act">${actionButtons(item)}</div>`;
  }

  function updateRowInPlace(li, item) {
    const isMissing = !!(item.status === 'completed' && item.missing);
    const isLive = item.status === 'downloading' || item.status === 'merging';
    li.classList.toggle('is-missing', isMissing);
    li.classList.toggle('is-live', isLive);
    const name = item.status === 'completed' && item.fileName
      ? item.fileName
      : (item.kind === 'generic' ? (item.fileName || t('defaultTaskTitle')) : (item.title || t('defaultVideoTitle')));
    const fnameEl = li.querySelector('.fname');
    if (fnameEl) {
      const badgeHtml = isMissing ? `<span class="missing-badge" title="${esc(t('missingBadgeTitle'))}">${esc(t('missingBadge'))}</span>` : '';
      const desiredHtml = esc(name) + badgeHtml;
      if (fnameEl.innerHTML !== desiredHtml) {
        fnameEl.innerHTML = desiredHtml;
        fnameEl.title = name;
      }
    }
    const metaEl = li.querySelector('.fmeta');
    if (metaEl) {
      const tmp = document.createElement('div');
      tmp.innerHTML = buildMetaHtml(item);
      const nextMeta = tmp.firstElementChild;
      if (nextMeta && (metaEl.className !== nextMeta.className || metaEl.textContent !== nextMeta.textContent)) {
        metaEl.replaceWith(nextMeta);
      }
    }
    const sizeEl = li.querySelector('.c-size');
    if (sizeEl) sizeEl.innerHTML = buildSizeHtml(item);

    const pctEl = li.querySelector('.progress-pct');
    if (pctEl) pctEl.innerHTML = `${statusTag(item.status, item.stageLabel)} ${Math.floor(item.percent || 0)}%`;

    const fillEl = li.querySelector('.progress-fill');
    if (fillEl) fillEl.style.width = `${Math.min(100, item.percent || 0)}%`;

    const spdEl = li.querySelector('.c-speed');
    if (spdEl) spdEl.textContent = item.status === 'downloading' ? fmtSpeed(item.speed) : '';

    const etaEl = li.querySelector('.c-eta');
    if (etaEl) etaEl.textContent = item.status === 'downloading' ? (item.eta || '') : '';

    const actEl = li.querySelector('.c-act');
    const actSig = `${item.status}|${item.missing ? 1 : 0}|${item.url ? 1 : 0}|${I18N ? I18N.getLang() : 'zh-CN'}`;
    if (actEl && actEl.dataset.status !== actSig) {
      actEl.dataset.status = actSig;
      actEl.innerHTML = actionButtons(item);
    }
  }

  function updateCounts() {
    const all = [...tasks.values()];
    const counts = {
      all: all.length,
      active: all.filter((t) => isActive(t)).length,
      done: all.filter((t) => t.status === 'completed').length,
      video: all.filter((t) => t.type === 'video' || (t.kind === 'yt' && t.type !== 'audio')).length,
      audio: all.filter((t) => t.type === 'audio').length,
      file: all.filter((t) => t.kind === 'generic').length,
      error: all.filter((t) => t.status === 'error').length,
    };
    catList.querySelectorAll('.cat-num').forEach((el) => {
      const c = el.dataset.num;
      if (c in counts) el.textContent = counts[c];
    });
    const rawTotalSpeed = all.filter((t) => t.status === 'downloading').reduce((s, t) => s + (t.speed || 0), 0);
    if (counts.active === 0) {
      sbSmoothedSpeed = 0;
    } else if (rawTotalSpeed > 0) {
      sbSmoothedSpeed = sbSmoothedSpeed <= 0 ? rawTotalSpeed : (0.35 * rawTotalSpeed + 0.65 * sbSmoothedSpeed);
    } else {
      sbSmoothedSpeed *= 0.8;
      if (sbSmoothedSpeed < 1024) sbSmoothedSpeed = 0;
    }
    $('#sbSpeed').textContent = sbSmoothedSpeed > 0 ? fmtSize(sbSmoothedSpeed) + '/s' : '0 B/s';
    $('#sbActive').textContent = counts.active;
    $('#sbDone').textContent = counts.done;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todaySaved = all.filter((t) => t.status === 'completed' && (t.createdAt || 0) >= todayStart.getTime()).length;
    const ovTodaySaved = $('#ovTodaySaved');
    const ovInProgress = $('#ovInProgress');
    const ovNeedsAttention = $('#ovNeedsAttention');
    const retryAllFailedBtn = $('#retryAllFailedBtn');
    if (ovTodaySaved) ovTodaySaved.textContent = todaySaved;
    if (ovInProgress) ovInProgress.textContent = counts.active;
    if (ovNeedsAttention) ovNeedsAttention.textContent = counts.error;
    if (retryAllFailedBtn) {
      retryAllFailedBtn.classList.toggle('hidden', counts.error === 0);
      if (counts.error > 0) retryAllFailedBtn.textContent = t('retryAllFailedBtn', { n: counts.error });
    }
    const missingCount = all.filter((t) => t.status === 'completed' && t.missing).length;
    cleanMissingBtn.classList.toggle('hidden', missingCount === 0);
    if (missingCount > 0) setBtnText(cleanMissingBtn, t('cleanMissingCount', { n: missingCount }));
  }

  function sortRows(rows) {
    if (sortMode === 'newest') {
      return rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
    if (sortMode === 'size') {
      return rows.sort((a, b) => (b.size || b.total || 0) - (a.size || a.total || 0));
    }
    if (sortMode === 'status') {
      const rank = { downloading: 0, merging: 1, queued: 2, paused: 3, error: 4, completed: 5 };
      return rows.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9));
    }
    return rows;
  }

  function scheduleSoftRefresh() {
    if (softRefreshTimer) return;
    softRefreshTimer = setTimeout(() => {
      softRefreshTimer = null;
      refresh(false);
    }, 200);
  }

  function refresh(forceRebuild = false) {
    if (forceRebuild && softRefreshTimer) {
      clearTimeout(softRefreshTimer);
      softRefreshTimer = null;
    }
    const q = searchQuery.trim().toLowerCase();
    const rows = sortRows([...tasks.values()].filter((t) => matchesCat(t, activeCat) && matchesSearch(t, q)));
    const nextKey = `${activeCat}|${q}|${sortMode}|${rows.map((r) => r.id).join(',')}`;
    if (!forceRebuild && nextKey === renderedKey) {
      for (const t of rows) {
        const li = taskList.querySelector(`.task-row[data-id="${CSS.escape(t.id)}"]`);
        if (li) updateRowInPlace(li, t);
      }
      emptyEl.style.display = rows.length ? 'none' : 'flex';
      updateCounts();
      return;
    }
    renderedKey = nextKey;
    taskList.innerHTML = rows.map((rowTask) => {
      const missCls = rowTask.status === 'completed' && rowTask.missing ? ' is-missing' : '';
      const liveCls = (rowTask.status === 'downloading' || rowTask.status === 'merging') ? ' is-live' : '';
      return `<li class="task-row${missCls}${liveCls}" data-id="${esc(rowTask.id)}">${renderRow(rowTask)}</li>`;
    }).join('');
    rows.forEach((rowTask) => {
      const actEl = taskList.querySelector(`.task-row[data-id="${CSS.escape(rowTask.id)}"] .c-act`);
      if (actEl) actEl.dataset.status = `${rowTask.status}|${rowTask.missing ? 1 : 0}|${rowTask.url ? 1 : 0}|${I18N ? I18N.getLang() : 'zh-CN'}`;
    });
    emptyEl.style.display = rows.length ? 'none' : 'flex';
    updateCounts();
  }

  function upsertTask(id, patch) {
    const prev = tasks.get(id);
    if (!prev) {
      const nextMap = new Map();
      const obj = {
        id, title: '', fileName: '', url: '', thumbnail: '', kind: 'generic', status: 'queued',
        percent: 0, downloaded: 0, speed: 0, eta: '', total: 0, size: 0,
        quality: '', type: 'video', error: '', createdAt: Date.now(), ...patch,
      };
      if (obj.status !== 'completed') {
        nextMap.set(id, obj);
        for (const [k, v] of tasks) nextMap.set(k, v);
        tasks.clear();
        for (const [k, v] of nextMap) tasks.set(k, v);
      } else {
        tasks.set(id, obj);
      }
      refresh(true);
    } else {
      const prevStatus = prev.status;
      Object.assign(prev, patch);
      if (prev.status !== prevStatus) {
        refresh(false);
      } else {
        scheduleSoftRefresh();
      }
    }
  }

  // ================= 全局 SSE 任务流 =================
  let globalEs = null;
  function connectGlobalStream() {
    if (globalEs) { try { globalEs.close(); } catch {} }
    globalEs = new EventSource('/api/tasks/stream');
    globalEs.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'snapshot' && Array.isArray(msg.tasks)) {
        for (const t of msg.tasks) upsertTask(t.id, t);
      } else if (msg.type === 'task_event' && msg.task) {
        const item = msg.task;
        if (msg.event === 'cancelled') {
          tasks.delete(item.id);
          refresh(true);
          return;
        }
        const prevStatus = tasks.get(item.id)?.status;
        upsertTask(item.id, item);
        if (msg.event === 'done' && prevStatus !== 'completed') {
          playDingDong();
          showToast(t('toastDone', { name: item.fileName || item.title }), 'ok');
        }
      }
    };
    globalEs.onerror = () => {
      try { globalEs.close(); } catch {}
      setTimeout(connectGlobalStream, 3000);
    };
  }

  // ================= 下载启动 =================
  function parseClientClipSec(v) {
    const s = String(v || '').trim();
    if (!s) return { valid: true, val: '', sec: null };
    if (!/^\d{1,3}(:\d{1,2}){0,2}$/.test(s)) return { valid: false, val: s, sec: null };
    const parts = s.split(':').map((n) => parseInt(n, 10));
    if (parts.length === 2 && parts[1] >= 60) return { valid: false, val: s, sec: null };
    if (parts.length === 3 && (parts[1] >= 60 || parts[2] >= 60)) return { valid: false, val: s, sec: null };
    const sec = parts.length === 1 ? parts[0] : (parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] * 3600 + parts[1] * 60 + parts[2]);
    return { valid: true, val: s, sec };
  }

  function startYtDownload(info, fmt, opts = {}) {
    apiFetch('/api/download/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: info._url,
        format: fmt.formatId,
        type: fmt.type || 'video',
        needsMerge: !!fmt.needsMerge,
        title: info.title,
        thumbnail: info.thumbnail || '',
        quality: fmt.quality,
        estSize: fmt.estSize || fmt.filesize || 0,
        subtitleMode: opts.subtitleMode || 'none',
        embedSubs: opts.embedSubs !== false,
        embedMeta: !!opts.embedMeta,
        clipStart: opts.clipStart || '',
        clipEnd: opts.clipEnd || '',
        subFolder: opts.subFolder || '',
      }),
    }).then((r) => r.json()).then((d) => {
      if (d.error) { showToast(t('toastStartFail', { err: d.error }), 'err'); return; }
      if (d.task) upsertTask(d.task.id, d.task);
    }).catch((e) => showToast(t('toastReqFail', { err: e.message }), 'err'));
  }

  function startGenericDownload(url, fileName) {
    apiFetch('/api/generic/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, fileName }),
    }).then((r) => r.json()).then((d) => {
      if (d.error) { showToast(t('toastDlFail', { err: d.error }), 'err'); return; }
      upsertTask(d.taskId, { id: d.taskId, kind: 'generic', fileName: d.fileName, url, status: 'queued' });
      showToast(t('toastEnqueued', { name: d.fileName }), 'info');
    }).catch((e) => showToast(t('toastReqFail', { err: e.message }), 'err'));
  }

  // ================= 新建下载 & 输入框增强 =================
  let prefetchTimer = null;
  let prefetchAbortCtrl = null;
  const prefetchedUrls = new Map();

  function prefetchVideoInfo(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url || !isHttpUrl(url) || !isVideoSite(url) || looksLikeCollectionUrl(url)) return;
    const prevTs = prefetchedUrls.get(url);
    if (prevTs && (Date.now() - prevTs < 60000)) return;
    if (prefetchTimer) clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null;
      prefetchedUrls.set(url, Date.now());
      if (prefetchAbortCtrl) {
        try { prefetchAbortCtrl.abort(); } catch {}
      }
      prefetchAbortCtrl = new AbortController();
      fetch('/api/info?url=' + encodeURIComponent(url) + '&prefetch=1', { signal: prefetchAbortCtrl.signal })
        .catch(() => {});
    }, 250);
  }

  function syncUrlClearBtn() {
    urlClearBtn.classList.toggle('hidden', !urlInput.value.length);
  }
  urlInput.addEventListener('input', syncUrlClearBtn);
  urlInput.addEventListener('paste', () => {
    setTimeout(() => prefetchVideoInfo(urlInput.value), 50);
  });
  urlClearBtn.onclick = () => { urlInput.value = ''; syncUrlClearBtn(); urlInput.focus(); };
  urlPasteBtn.onclick = async () => {
    try {
      const txt = (await navigator.clipboard.readText()).trim();
      if (!txt) { showToast(t('toastClipEmpty'), 'warn'); return; }
      urlInput.value = txt;
      syncUrlClearBtn();
      urlInput.focus();
      prefetchVideoInfo(txt);
    } catch {
      showToast(t('toastClipErr'), 'warn');
    }
  };

  function handleGo(explicitUrl) {
    const url = (typeof explicitUrl === 'string' ? explicitUrl : urlInput.value).trim();
    if (!url) return;
    if (!isHttpUrl(url)) { showToast(t('toastInvalidUrl'), 'warn'); return; }

    if (looksLikeCollectionUrl(url)) {
      openBatch(url, { autoParse: true });
      urlInput.value = ''; syncUrlClearBtn();
      return;
    }

    if (looksLikeDirectFile(url) && !isVideoSite(url)) {
      startGenericDownload(url, guessName(url));
      urlInput.value = ''; syncUrlClearBtn();
      return;
    }

    const preferVideo = isVideoSite(url);
    setStatus(true);
    goBtn.disabled = true;
    setBtnText(goBtn, t('goBtnParsing'));
    fetch('/api/info?url=' + encodeURIComponent(url))
      .then((r) => r.json())
      .then((info) => {
        if (!info || info.error) {
          if (preferVideo) {
            showToast(t('toastParseFail', { err: (info && info.error) || t('toastUnknownErr') }), 'err', 5000);
            return;
          }
          startGenericDownload(url, guessName(url));
          urlInput.value = ''; syncUrlClearBtn();
          return;
        }
        showQualityModal(url, info);
      })
      .catch(() => {
        startGenericDownload(url, guessName(url));
        urlInput.value = ''; syncUrlClearBtn();
      })
      .finally(() => {
        setStatus(false);
        goBtn.disabled = false;
        setBtnText(goBtn, t('goBtn'));
      });
  }

  function showQualityModal(url, info) {
    modalTitle.textContent = t('modalQualityTitle');
    if (info.thumbnail || info.uploader || info.durationStr) {
      modalPreview.innerHTML = `
        ${info.thumbnail ? `<img src="${esc(info.thumbnail)}" referrerpolicy="no-referrer" alt="" />` : ''}
        <div class="vp-info">
          <div class="vp-title" title="${esc(info.title || '')}">${esc(info.title || t('defaultVideoTitle'))}</div>
          <div class="vp-meta">${[info.uploader, info.durationStr].filter(Boolean).map(esc).join(' · ')}</div>
        </div>
        ${info.thumbnail ? `<button id="modalSaveThumbBtn" type="button" class="btn btn-sm vp-thumb-btn">${esc(t('saveCoverBtn'))}</button>` : ''}`;
      modalPreview.classList.remove('hidden');
      const saveThumbBtn = $('#modalSaveThumbBtn');
      if (saveThumbBtn) {
        saveThumbBtn.onclick = () => {
          saveThumbBtn.disabled = true;
          apiFetch('/api/thumbnail/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: info.thumbnail, title: info.title || 'cover' }),
          }).then((r) => r.json()).then((d) => {
            if (d.error) { showToast(t('toastCoverSaveFail', { err: d.error }), 'err'); return; }
            showToast(t('toastCoverSaved', { name: d.fileName }), 'ok');
          }).catch((e) => showToast(t('toastCoverSaveFail', { err: e.message }), 'err')).finally(() => {
            saveThumbBtn.disabled = false;
          });
        };
      }
    } else {
      modalPreview.classList.add('hidden');
    }

    if (optSubMode) optSubMode.value = 'none';
    if (optEmbedSubs) optEmbedSubs.checked = true;
    if (optEmbedMeta) optEmbedMeta.checked = false;
    if (optClipStart) optClipStart.value = '';
    if (optClipEnd) optClipEnd.value = '';
    if (optSubFolder) optSubFolder.value = '';
    refreshSubfolderDatalist('video', optSubFolderList);
    if (optUseAuthorBtn) {
      const uploaderClean = cleanFolderClientName(info.uploader || '');
      optUseAuthorBtn.classList.toggle('hidden', !uploaderClean);
      optUseAuthorBtn.onclick = () => {
        if (optSubFolder && uploaderClean) {
          optSubFolder.value = uploaderClean;
          updateOptDirPreview();
        }
      };
    }
    updateOptDirPreview();

    modalWarn.classList.toggle('hidden', !info.lowQualityOnly);
    if (info.cookieWarning) {
      showToast(info.cookieWarning, 'warn', 6000);
      loadStatus(false);
    }

    const vids = (info.formats || []).map((f) => `
      <div class="fmt-row" data-fmt='${esc(JSON.stringify(f))}'>
        <div class="fmt-main">
          <span class="fmt-title">${esc(f.quality)} · ${esc(f.ext)}${f.sourceExt && f.sourceExt !== 'mp4' ? ' (' + esc(f.sourceExt) + '→mp4)' : ''}</span>
          <span class="fmt-info">${esc(f.filesizeStr || t('unknownSize'))}</span>
        </div>
        <span class="fmt-tag">${f.needsMerge ? t('tagMerge') : t('tagDirect')}</span>
      </div>`).join('');
    const auds = (info.audioFormats || []).map((f) => `
      <div class="fmt-row" data-fmt='${esc(JSON.stringify({ ...f, type: 'audio' }))}'>
        <div class="fmt-main">
          <span class="fmt-title">🎵 ${esc(f.quality)} · MP3</span>
          <span class="fmt-info">${esc(f.filesizeStr || t('unknownSize'))}</span>
        </div>
        <span class="fmt-tag">${t('tagPureMp3')}</span>
      </div>`).join('');
    modalBody.innerHTML = vids + auds;
    modal.classList.remove('hidden');
    modalBody.querySelectorAll('.fmt-row').forEach((row) => {
      row.onclick = () => {
        const sParsed = parseClientClipSec(optClipStart ? optClipStart.value : '');
        const eParsed = parseClientClipSec(optClipEnd ? optClipEnd.value : '');
        if (!sParsed.valid || !eParsed.valid || (sParsed.sec !== null && eParsed.sec !== null && eParsed.sec <= sParsed.sec)) {
          showToast(t('toastClipTimeInvalid'), 'warn');
          return;
        }
        const fmt = JSON.parse(row.dataset.fmt);
        modal.classList.add('hidden');
        startYtDownload({ ...info, _url: url }, fmt, {
          subtitleMode: optSubMode ? optSubMode.value : 'none',
          embedSubs: optEmbedSubs ? optEmbedSubs.checked : true,
          embedMeta: optEmbedMeta ? optEmbedMeta.checked : false,
          clipStart: sParsed.val,
          clipEnd: eParsed.val,
          subFolder: (optSubFolder ? optSubFolder.value : '').trim(),
        });
        urlInput.value = ''; syncUrlClearBtn();
      };
    });
  }
  modalCookieShortcut.onclick = () => {
    modal.classList.add('hidden');
    cookieModal.classList.remove('hidden');
  };

  // ================= 拖拽链接到窗口 =================
  let dragDepth = 0;
  document.addEventListener('dragenter', (e) => {
    if (e.dataTransfer && (e.dataTransfer.types.includes('text/uri-list') || e.dataTransfer.types.includes('text/plain'))) {
      dragDepth++;
      dropOverlay.classList.remove('hidden');
    }
  });
  document.addEventListener('dragover', (e) => {
    if (e.dataTransfer) e.preventDefault();
  });
  document.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.add('hidden');
  });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add('hidden');
    const raw = (e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '').trim();
    const firstLine = raw.split(/\r?\n/).find((l) => l && !l.startsWith('#')) || '';
    if (isHttpUrl(firstLine)) {
      urlInput.value = firstLine;
      syncUrlClearBtn();
      handleGo(firstLine);
    } else if (raw) {
      showToast(t('toastNotHttpDrop'), 'warn');
    }
  });

  // ================= 列表管理工具栏 =================
  taskSearch.addEventListener('input', () => {
    searchQuery = taskSearch.value;
    taskSearchClear.classList.toggle('hidden', !searchQuery.length);
    refresh(true);
  });
  taskSearchClear.onclick = () => {
    taskSearch.value = '';
    searchQuery = '';
    taskSearchClear.classList.add('hidden');
    refresh(true);
  };
  taskSort.onchange = () => {
    sortMode = taskSort.value;
    refresh(true);
  };
  pauseAllBtn.onclick = () => {
    apiFetch('/api/tasks/pause-all', { method: 'POST' })
      .then((r) => r.json())
      .then((d) => showToast(d.count ? t('toastPausedCount', { n: d.count }) : t('toastNoActivePause'), 'info'))
      .catch(() => showToast(t('toastOpFail'), 'err'));
  };
  resumeAllBtn.onclick = () => {
    apiFetch('/api/tasks/resume-all', { method: 'POST' })
      .then((r) => r.json())
      .then((d) => showToast(d.count ? t('toastResumedCount', { n: d.count }) : t('toastNoResume'), 'info'))
      .catch(() => showToast(t('toastOpFail'), 'err'));
  };
  cleanMissingBtn.onclick = async () => {
    const missingCount = [...tasks.values()].filter((item) => item.status === 'completed' && item.missing).length;
    if (!missingCount) { showToast(t('toastNoMissing'), 'info'); return; }
    const r = await showConfirm({
      title: t('confirmCleanMissingTitle'),
      message: t('confirmCleanMissingMsg', { n: missingCount }),
      confirmText: t('confirmCleanMissingBtn'),
    });
    if (!r.ok) return;
    apiFetch('/api/history/clean-missing', { method: 'POST' })
      .then((res) => res.json())
      .then((d) => {
        for (const [id, item] of tasks) {
          if (item.status === 'completed' && item.missing) tasks.delete(id);
        }
        refresh(true);
        showToast(t('toastCleanedMissing', { n: d.removed || missingCount }), 'ok');
      })
      .catch(() => showToast(t('toastCleanFail'), 'err'));
  };
  clearDoneBtn.onclick = async () => {
    const doneCount = [...tasks.values()].filter((item) => item.status === 'completed').length;
    if (!doneCount) { showToast(t('toastNoDone'), 'info'); return; }
    const r = await showConfirm({
      title: t('confirmClearDoneTitle'),
      message: t('confirmClearDoneMsg', { n: doneCount }),
      confirmText: t('confirmClearDoneBtn'),
    });
    if (!r.ok) return;
    apiFetch('/api/history/clear', { method: 'POST' })
      .then((res) => res.json())
      .then(() => {
        for (const [id, item] of tasks) {
          if (item.status === 'completed') tasks.delete(id);
        }
        refresh(true);
        showToast(t('toastClearedDone'), 'ok');
      })
      .catch(() => showToast(t('toastClearFail'), 'err'));
  };

  let refreshTargetId = null;
  function openRefreshUrlModal(task) {
    refreshTargetId = task.id;
    refreshUrlHint.textContent = t('refreshUrlHintTarget', { name: task.fileName || task.title || task.id });
    refreshUrlInput.value = task.url || '';
    refreshUrlModal.classList.remove('hidden');
    setTimeout(() => { refreshUrlInput.focus(); refreshUrlInput.select(); }, 30);
  }
  refreshUrlCancel.onclick = () => { refreshUrlModal.classList.add('hidden'); refreshTargetId = null; };
  refreshUrlOk.onclick = () => {
    const u = refreshUrlInput.value.trim();
    if (!isHttpUrl(u)) { showToast(t('toastInvalidDlUrl'), 'warn'); return; }
    const id = refreshTargetId;
    refreshUrlModal.classList.add('hidden');
    refreshTargetId = null;
    if (!id) return;
    apiFetch('/api/generic/refresh-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: id, url: u }),
    }).then((r) => r.json()).then((d) => {
      if (d.error) { showToast(d.error, 'err'); return; }
      if (d.task) upsertTask(id, d.task);
      showToast(t('toastUrlRefreshed'), 'ok');
    }).catch(() => showToast(t('toastUrlRefreshFail'), 'err'));
  };
  refreshUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') refreshUrlOk.click();
  });

  // ================= 任务行操作 =================
  taskList.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.dataset.id;
    const task = tasks.get(id);
    if (!task) return;
    const act = btn.dataset.act;

    if (act === 'stop-live') {
      apiFetch('/api/live/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: id }) })
        .catch(() => showToast(t('toastOpFail'), 'err'));
    } else if (act === 'pause') {
      const ep = task.kind === 'generic' ? '/api/generic/pause' : '/api/download/pause';
      apiFetch(ep, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: id }) });
      task.status = 'paused';
      task.speed = 0;
      refresh(false);
    } else if (act === 'resume') {
      const ep = task.kind === 'generic' ? '/api/generic/resume' : '/api/download/resume';
      apiFetch(ep, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: id }) });
      task.status = 'queued';
      task.error = '';
      refresh(false);
    } else if (act === 'refresh-url') {
      openRefreshUrlModal(task);
    } else if (act === 'open') {
      const useElectron = !!(window.ddAPI && window.ddAPI.openPath);
      apiFetch('/api/open-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: task.id, fileName: task.fileName, resolveOnly: useElectron }),
      }).then((r) => r.json()).then(async (d) => {
        if (d.error) { showToast(d.error, 'err'); return; }
        if (useElectron && d.path) {
          const ok = await window.ddAPI.openPath(d.path);
          if (!ok) showToast(t('toastOpenFileFail'), 'err');
        }
      }).catch(() => showToast(t('toastOpenFail'), 'err'));
    } else if (act === 'reveal') {
      const useElectron = !!(window.ddAPI && window.ddAPI.showInFolder);
      apiFetch('/api/reveal-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: task.id, fileName: task.fileName, resolveOnly: useElectron }),
      }).then((r) => r.json()).then(async (d) => {
        if (d.error) { showToast(d.error, 'err'); return; }
        if (useElectron && d.path) {
          const ok = await window.ddAPI.showInFolder(d.path);
          if (!ok) showToast(t('toastRevealFail'), 'err');
        }
      }).catch(() => showToast(t('toastLocateFail'), 'err'));
    } else if (act === 'tools') {
      openMediaToolsModal(task);
    } else if (act === 'copy') {
      if (!task.url) return;
      try {
        await navigator.clipboard.writeText(task.url);
        showToast(t('toastCopyOk'), 'ok');
      } catch {
        showToast(t('toastCopyFail'), 'err');
      }
    } else if (act === 'remove') {
      if (task.status === 'completed') {
        const name = task.fileName || task.title || t('fallbackRecordName');
        const r = await showConfirm({
          title: t('confirmDelTitle'),
          message: t('confirmDelMsg', { name }),
          confirmText: t('confirmDelBtn'),
          danger: true,
          checkboxLabel: t('confirmDelTrashCheck'),
          defaultChecked: false,
        });
        if (!r.ok) return;
        const q = r.checked ? '?deleteFile=1' : '';
        apiFetch('/api/history/' + encodeURIComponent(id) + q, { method: 'DELETE' })
          .then((res) => res.json())
          .then((d) => {
            tasks.delete(id);
            refresh(true);
            showToast(d.trashed ? t('toastDeletedTrash') : t('toastDeletedKeep'), 'ok');
          })
          .catch(() => showToast(t('toastDelFail'), 'err'));
      } else {
        const ep = task.kind === 'generic' ? '/api/generic/cancel' : '/api/download/cancel';
        apiFetch(ep, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: id }) });
        tasks.delete(id);
        refresh(true);
        showToast(t('toastCancelled'), 'info');
      }
    }
  });

  // ================= 分类切换 =================
  catList.addEventListener('click', (e) => {
    const li = e.target.closest('.cat');
    if (!li) return;
    catList.querySelectorAll('.cat').forEach((c) => c.classList.remove('active'));
    li.classList.add('active');
    moveCatIndicator(li);
    activeCat = li.dataset.cat;
    refresh(true);
  });
  window.addEventListener('resize', () => moveCatIndicator(null, true));

  // ================= 历史与状态加载 =================
  function loadHistory() {
    return fetch('/api/history').then((r) => r.json()).then((rows) => {
      rows.forEach((h) => upsertTask(h.id, {
        id: h.id, kind: h.type === 'generic' ? 'generic' : 'yt',
        fileName: h.fileName, filePath: h.filePath || '', url: h.url || '',
        thumbnail: h.thumbnail || '', title: h.title, status: h.status, size: h.size,
        percent: h.status === 'completed' ? 100 : 0, quality: h.quality,
        type: h.type, missing: !!h.missing, createdAt: h.createdAt || 0,
      }));
    }).catch(() => {});
  }

  function fmtRelativeTime(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    if (diff < 60 * 1000) return t('justNow');
    if (diff < 60 * 60 * 1000) return t('minsAgo', { n: Math.floor(diff / 60000) });
    if (diff < 24 * 60 * 60 * 1000) return t('hoursAgo', { n: Math.floor(diff / 3600000) });
    return t('daysAgo', { n: Math.floor(diff / 86400000) });
  }

  function loadStatus(syncSettings = true) {
    fetch('/api/status').then((r) => r.json()).then((s) => {
      cookieHint.classList.add('is-clickable');
      cookieHint.title = t('cookieHintTitle');
      if (s.cookie && s.cookie.present) {
        if (s.cookie.health === 'stale') {
          cookieHint.textContent = t('cookieHintStale');
          cookieHint.style.color = 'var(--warn)';
        } else {
          const parts = [];
          if (s.cookie.youtubeLoggedIn) parts.push('YouTube ✓');
          if (s.cookie.bilibiliLoggedIn) parts.push(t('cookieBiliLabel'));
          const age = s.cookie.lastSync ? fmtRelativeTime(s.cookie.lastSync) : '';
          cookieHint.textContent = parts.length
            ? t('cookieHintSynced', { parts: parts.join(' · '), age: age ? ' · ' + age : '' })
            : t('cookieHintNoAuth');
          cookieHint.style.color = parts.length ? '' : 'var(--warn)';
        }
      } else {
        cookieHint.textContent = t('cookieHintNone');
        cookieHint.style.color = '';
      }
      if (s.downloadsDir) {
        $('#sbDir').textContent = s.downloadsDir;
        const ovPath = $('#ovSavePath');
        if (ovPath) {
          ovPath.textContent = s.downloadsDir;
          ovPath.title = s.downloadsDir;
        }
        dirConfig.downloadsDir = s.downloadsDir;
      }
      const sideCookieDot = $('#sideCookieDot');
      const sideCookieStatus = $('#sideCookieStatus');
      const sideCookieSites = $('#sideCookieSites');
      const sideCloudBadge = $('#sideCloudBadge');
      if (sideCookieStatus && sideCookieDot) {
        if (s.cookie && s.cookie.present) {
          const isStale = s.cookie.health === 'stale';
          sideCookieDot.className = `side-acc-dot ${isStale ? 'is-warn' : 'is-ok'}`;
          sideCookieStatus.textContent = isStale ? t('sideCookieStale') : t('sideCookieOk');
          const accParts = [];
          if (s.cookie.youtubeLoggedIn) accParts.push('YouTube ✓');
          if (s.cookie.bilibiliLoggedIn) accParts.push(t('cookieBiliLabel'));
          if (sideCookieSites) sideCookieSites.textContent = accParts.length ? accParts.join(' · ') : `${s.cookie.tokenCount || 0} cookies`;
        } else {
          sideCookieDot.className = 'side-acc-dot';
          sideCookieStatus.textContent = t('sideCookieNone');
          if (sideCookieSites) sideCookieSites.textContent = 'YouTube · B站 · 抖音';
        }
      }
      if (sideCloudBadge) {
        sideCloudBadge.classList.toggle('hidden', !(s.cloudSync && s.cloudSync.configured));
      }
      if (typeof s.autoSubdir === 'boolean') dirConfig.autoSubdir = s.autoSubdir;
      if (s.categoryDirs && typeof s.categoryDirs === 'object') dirConfig.categoryDirs = s.categoryDirs;
      if (typeof s.autoAuthorSubdir === 'boolean') dirConfig.autoAuthorSubdir = s.autoAuthorSubdir;
      if (s.port) $('#sbPort').textContent = s.port;
    }).catch(() => {});

    if (syncSettings) {
      apiFetch('/api/settings').then((r) => r.json()).then((cfg) => {
        if (cfg && !cfg.error) {
          if (typeof cfg.soundOnComplete === 'boolean') soundEnabled = cfg.soundOnComplete;
          if (cfg.connections) $('#sbConn').textContent = cfg.connections;
          if (cfg.downloadsDir) dirConfig.downloadsDir = cfg.downloadsDir;
          if (typeof cfg.autoSubdir === 'boolean') dirConfig.autoSubdir = cfg.autoSubdir;
          if (cfg.categoryDirs && typeof cfg.categoryDirs === 'object') dirConfig.categoryDirs = cfg.categoryDirs;
          if (typeof cfg.autoAuthorSubdir === 'boolean') dirConfig.autoAuthorSubdir = cfg.autoAuthorSubdir;
          if (!themeDirty && cfg.theme && cfg.theme !== currentThemePref) {
            applyTheme(cfg.theme, false);
          }
          if (!glassDirty && typeof cfg.glassOpacity === 'number' && cfg.glassOpacity !== currentGlassOpacity) {
            applyGlassOpacity(cfg.glassOpacity, false);
          }
          if (!langDirty && cfg.language && I18N && cfg.language !== I18N.getLang()) {
            applyLanguage(cfg.language, false);
          }
          if (typeof cfg.clipboardWatch === 'boolean') {
            clipboardWatchEnabled = cfg.clipboardWatch;
          }
        }
      }).catch(() => {});
    }
  }

  // ================= 三级目录配置与路径预览 =================
  const dirConfig = {
    downloadsDir: '',
    autoSubdir: true,
    categoryDirs: { video: '视频', audio: '音频', file: '文件' },
    autoAuthorSubdir: true,
  };

  function cleanFolderClientName(raw) {
    return String(raw || '')
      .replace(/\s*·\s*投稿视频.*$/i, '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, 80);
  }

  function formatPreviewPath(type, subFolder) {
    const base = dirConfig.downloadsDir || 'Downloads\\Magic Download';
    const segs = [base];
    if (dirConfig.autoSubdir) {
      const cat = type === 'audio'
        ? (dirConfig.categoryDirs?.audio || '音频')
        : type === 'generic'
          ? (dirConfig.categoryDirs?.file || '文件')
          : (dirConfig.categoryDirs?.video || '视频');
      segs.push(cat);
    }
    const cleanSub = String(subFolder || '').split(/[/\\]+/).map((s) => cleanFolderClientName(s)).filter(Boolean).slice(0, 2);
    for (const s of cleanSub) segs.push(s);
    return segs.join('\\');
  }

  function updateOptDirPreview() {
    if (!optDirPreview) return;
    const p = formatPreviewPath('video', optSubFolder ? optSubFolder.value : '');
    optDirPreview.textContent = t('dirPreviewPrefix', { path: p });
    optDirPreview.title = p;
  }
  if (optSubFolder) optSubFolder.addEventListener('input', updateOptDirPreview);

  function refreshSubfolderDatalist(type, datalistEl) {
    if (!datalistEl) return;
    fetch('/api/dirs/subfolders?type=' + encodeURIComponent(type || 'video'))
      .then((r) => r.json())
      .then((d) => {
        if (!d || !Array.isArray(d.folders)) return;
        datalistEl.innerHTML = d.folders.map((name) => `<option value="${esc(name)}"></option>`).join('');
      })
      .catch(() => {});
  }

  // ================= 剪贴板智能监听 =================
  let clipboardWatchEnabled = false;
  let lastClipSeenText = '';
  let activeClipUrl = '';

  function hideClipBanner() {
    if (clipBanner) clipBanner.classList.add('hidden');
    activeClipUrl = '';
  }

  if (clipBannerDismiss) clipBannerDismiss.onclick = hideClipBanner;
  if (clipBannerGo) {
    clipBannerGo.onclick = () => {
      const target = activeClipUrl;
      hideClipBanner();
      if (!target) return;
      urlInput.value = target;
      syncUrlClearBtn();
      handleGo(target);
    };
  }

  function startClipboardWatcher() {
    if (!(window.ddAPI && typeof window.ddAPI.readClipboard === 'function')) return;
    // Prime with current clipboard content so enabling watch never triggers on old copy
    window.ddAPI.readClipboard().then((txt) => {
      lastClipSeenText = String(txt || '').trim();
    }).catch(() => {});
    setInterval(async () => {
      if (!clipboardWatchEnabled || document.hidden) return;
      try {
        const raw = String(await window.ddAPI.readClipboard() || '').trim();
        if (!raw || raw === lastClipSeenText) return;
        lastClipSeenText = raw;
        if (!isHttpUrl(raw)) return;
        if (!isVideoSite(raw) && !looksLikeDirectFile(raw) && !looksLikeCollectionUrl(raw)) return;
        if (urlInput.value.trim() === raw) return;
        activeClipUrl = raw;
        if (clipBannerUrl) clipBannerUrl.textContent = raw;
        if (clipBanner) clipBanner.classList.remove('hidden');
        if (isVideoSite(raw) && !looksLikeCollectionUrl(raw)) prefetchVideoInfo(raw);
      } catch {}
    }, 1500);
  }

  // ================= 本地媒体工具箱 =================
  let mtTargetTask = null;
  let mtCurrentMode = 'extract-audio';

  const mtTranscribeEngine = $('#mtTranscribeEngine');
  const mtTranscribeLang = $('#mtTranscribeLang');
  const mtTranscribeFmt = $('#mtTranscribeFmt');
  const mtTranscribeOpenSetBtn = $('#mtTranscribeOpenSetBtn');
  const mtTranscriptPreview = $('#mtTranscriptPreview');
  const mtPanelTranscribe = $('#mtPanelTranscribe');

  function setMediaToolsMode(mode) {
    mtCurrentMode = ['extract-audio', 'compress', 'trim', 'transcribe'].includes(mode) ? mode : 'extract-audio';
    if (mtTabs) {
      mtTabs.querySelectorAll('.mt-tab').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.mtMode === mtCurrentMode);
      });
    }
    if (mtPanelAudio) mtPanelAudio.classList.toggle('hidden', mtCurrentMode !== 'extract-audio');
    if (mtPanelCompress) mtPanelCompress.classList.toggle('hidden', mtCurrentMode !== 'compress');
    if (mtPanelTrim) mtPanelTrim.classList.toggle('hidden', mtCurrentMode !== 'trim');
    if (mtPanelTranscribe) mtPanelTranscribe.classList.toggle('hidden', mtCurrentMode !== 'transcribe');
    if (mtTranscriptPreview) { mtTranscriptPreview.classList.add('hidden'); mtTranscriptPreview.textContent = ''; }
    if (mediaToolsMsg) mediaToolsMsg.textContent = '';
  }

  if (mtTranscribeOpenSetBtn) {
    mtTranscribeOpenSetBtn.onclick = () => {
      if (mediaToolsModal) mediaToolsModal.classList.add('hidden');
      if (typeof openSettings === 'function') openSettings();
    };
  }

  function openMediaToolsModal(task) {
    if (!mediaToolsModal) return;
    mtTargetTask = task;
    if (mediaToolsFile) mediaToolsFile.textContent = task.fileName || task.title || task.id;
    if (mtTrimStart) mtTrimStart.value = '';
    if (mtTrimEnd) mtTrimEnd.value = '';
    if (mtTrimFastCopy) mtTrimFastCopy.checked = true;
    setMediaToolsMode('extract-audio');
    mediaToolsModal.classList.remove('hidden');
  }

  if (mtTabs) {
    mtTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.mt-tab[data-mt-mode]');
      if (btn) setMediaToolsMode(btn.dataset.mtMode);
    });
  }
  if (mediaToolsCancel && mediaToolsModal) {
    mediaToolsCancel.onclick = () => mediaToolsModal.classList.add('hidden');
  }
  if (mediaToolsRunBtn) {
    mediaToolsRunBtn.onclick = () => {
      if (!mtTargetTask) return;
      const body = { id: mtTargetTask.id, mode: mtCurrentMode };
      if (mtCurrentMode === 'compress') {
        body.preset = mtCompressPreset ? mtCompressPreset.value : 'balanced';
      } else if (mtCurrentMode === 'trim') {
        const sParsed = parseClientClipSec(mtTrimStart ? mtTrimStart.value : '');
        const eParsed = parseClientClipSec(mtTrimEnd ? mtTrimEnd.value : '');
        if ((!sParsed.val && !eParsed.val) || !sParsed.valid || !eParsed.valid || (sParsed.sec !== null && eParsed.sec !== null && eParsed.sec <= sParsed.sec)) {
          if (mediaToolsMsg) {
            mediaToolsMsg.style.color = 'var(--danger)';
            mediaToolsMsg.textContent = t('toastClipTimeInvalid');
          }
          return;
        }
        body.start = sParsed.val;
        body.end = eParsed.val;
        body.fastCopy = mtTrimFastCopy ? mtTrimFastCopy.checked : true;
      } else if (mtCurrentMode === 'transcribe') {
        body.engine = mtTranscribeEngine ? mtTranscribeEngine.value : 'auto';
        body.language = mtTranscribeLang ? mtTranscribeLang.value : 'auto';
        body.format = mtTranscribeFmt ? mtTranscribeFmt.value : 'srt';
      }

      mediaToolsRunBtn.disabled = true;
      setBtnText(mediaToolsRunBtn, t('mtRunningBtn'));
      if (mediaToolsMsg) {
        mediaToolsMsg.style.color = 'var(--accent2)';
        mediaToolsMsg.textContent = t('mtProcessingMsg');
      }
      apiFetch('/api/media/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => r.json()).then((d) => {
        if (d.error) {
          if (mediaToolsMsg) {
            mediaToolsMsg.style.color = 'var(--danger)';
            mediaToolsMsg.textContent = t('mtFailMsg', { err: d.error });
          }
          return;
        }
        if (d.record) upsertTask(d.record.id, d.record);
        if (mtCurrentMode === 'transcribe' && d.previewText && mtTranscriptPreview) {
          mtTranscriptPreview.textContent = d.previewText;
          mtTranscriptPreview.classList.remove('hidden');
          if (mediaToolsMsg) {
            mediaToolsMsg.style.color = 'var(--accent2)';
            mediaToolsMsg.textContent = t('mtDoneToast', { name: d.fileName });
          }
          showToast(t('mtDoneToast', { name: d.fileName }), 'ok');
          return;
        }
        if (mediaToolsModal) mediaToolsModal.classList.add('hidden');
        showToast(t('mtDoneToast', { name: d.fileName }), 'ok');
      }).catch((e) => {
        if (mediaToolsMsg) {
          mediaToolsMsg.style.color = 'var(--danger)';
          mediaToolsMsg.textContent = t('mtFailMsg', { err: e.message });
        }
      }).finally(() => {
        mediaToolsRunBtn.disabled = false;
        setBtnText(mediaToolsRunBtn, t('mtRunBtn'));
      });
    };
  }

  // ================= Cookie 弹窗 =================
  function setCookieModalMsg(text, ok = true) {
    cookieModalMsg.textContent = text || '';
    cookieModalMsg.style.color = ok ? 'var(--accent2)' : 'var(--warn)';
  }
  function openCookieModal() {
    setCookieModalMsg('');
    cookieModal.classList.remove('hidden');
  }
  const sideCookieManageBtn = $('#sideCookieManageBtn');
  if (sideCookieManageBtn) sideCookieManageBtn.onclick = openCookieModal;

  const ovOpenDirBtn = $('#ovOpenDirBtn');
  if (ovOpenDirBtn) ovOpenDirBtn.onclick = () => openFolderBtn?.click();
  const retryAllFailedBtn = $('#retryAllFailedBtn');
  if (retryAllFailedBtn) {
    retryAllFailedBtn.onclick = () => {
      apiFetch('/api/tasks/retry-failed', { method: 'POST' })
        .then((r) => r.json())
        .then((d) => showToast(d.count ? t('toastResumedCount', { n: d.count }) : t('toastNoResume'), 'info'))
        .catch(() => showToast(t('toastOpFail'), 'err'));
    };
  }
  document.querySelectorAll('.wb-stat[data-wb-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cat = btn.dataset.wbCat;
      const catEl = catList ? catList.querySelector(`.cat[data-cat="${CSS.escape(cat)}"]`) : null;
      if (catEl) catEl.click();
    });
  });

  importCookieBtn.onclick = openCookieModal;
  cookieHint.onclick = openCookieModal;
  cookieCancel.onclick = () => cookieModal.classList.add('hidden');
  cookieInstallExt.onclick = () => apiFetch('/api/open-extension-folder', { method: 'POST' });
  cookieTestBtn.onclick = () => {
    cookieTestBtn.disabled = true;
    setBtnText(cookieTestBtn, t('cookieTestingBtn'));
    setCookieModalMsg(t('cookieTestingMsg'));
    apiFetch('/api/cookies/test', { method: 'POST' })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) { setCookieModalMsg(d.error, false); return; }
        setCookieModalMsg(d.message || (d.valid ? t('cookieValidOk') : t('cookieInvalidMsg')), !!d.valid);
        loadStatus();
      })
      .catch(() => setCookieModalMsg(t('cookieTestFail'), false))
      .finally(() => {
        cookieTestBtn.disabled = false;
        setBtnText(cookieTestBtn, t('cookieTestBtn'));
      });
  };
  cookieImportFfBtn.onclick = () => {
    cookieImportFfBtn.disabled = true;
    setBtnText(cookieImportFfBtn, t('cookieImportingFfBtn'));
    setCookieModalMsg(t('cookieImportingFfMsg'));
    apiFetch('/api/cookies/import-browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ browser: 'firefox' }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) { setCookieModalMsg(d.error, false); return; }
        setCookieModalMsg(d.message || t('cookieImportOk'), true);
        showToast(d.message || t('cookieImportOk'), d.isLoggedIn ? 'ok' : 'warn', 4500);
        loadStatus();
      })
      .catch(() => setCookieModalMsg(t('cookieImportFfFail'), false))
      .finally(() => {
        cookieImportFfBtn.disabled = false;
        setBtnText(cookieImportFfBtn, t('cookieImportFfBtn'));
      });
  };
  cookieClear.onclick = async () => {
    const r = await showConfirm({
      title: t('confirmClearCookieTitle'),
      message: t('confirmClearCookieMsg'),
      confirmText: t('confirmClearCookieBtn'),
      danger: true,
    });
    if (!r.ok) return;
    apiFetch('/api/cookies', { method: 'DELETE' })
      .then((res) => res.json())
      .then((d) => { showToast(d.message || t('toastCookieCleared'), 'ok'); loadStatus(); });
  };
  cookieSave.onclick = () => {
    const mode = cookieMergeMode.checked ? 'merge' : 'replace';
    apiFetch(`/api/cookies?mode=${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: cookieText.value,
    }).then((r) => r.json()).then((d) => {
      if (d.error) { showToast(d.error, 'err', 4500); return; }
      showToast(d.message || t('cookieImportOk'), d.isLoggedIn ? 'ok' : 'warn', 4500);
      cookieModal.classList.add('hidden');
      loadStatus();
    });
  };

  // ================= 浏览器扩展弹窗 =================
  function renderExtPanel() {
    extBody.innerHTML = `<p class="modal-hint">${esc(t('extDetecting'))}</p>`;
    fetch('/api/browsers').then((r) => r.json()).then((info) => {
      const found = (info.browsers || []).filter((b) => b.installed);
      const list = found.length
        ? found.map((b) => `<div class="fmt-row" style="cursor:default"><div class="fmt-main"><span class="fmt-title">${esc(b.name)}</span><span class="fmt-info">${esc(t('extProfiles', { n: b.profiles.length }))}</span></div><span class="fmt-tag">${esc(t('extDetectedTag'))}</span></div>`).join('')
        : `<p class="modal-hint">${esc(t('extNoBrowser'))}</p>`;
      extBody.innerHTML = `
        ${list}
        <p class="modal-hint" style="margin-top:12px"><b>${esc(t('extGuideTitle'))}</b><br>
        ${t('extStep1')}<br>
        ${t('extStep2')}<br>
        ${t('extStep3')}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary btn-liquid-glass" id="extOpenPage">${esc(t('extOpenPageBtn'))}</button>
          <button class="btn" id="extOpenFolder">${esc(t('extOpenFolderBtn'))}</button>
          <button class="btn" id="extCopyPath">${esc(t('extCopyPathBtn'))}</button>
        </div>
        <p class="modal-hint" style="margin-top:10px;word-break:break-all">${esc(t('extDirLabel', { dir: info.extensionDir || '' }))}</p>`;
      const g = (s) => document.getElementById(s);
      g('extOpenPage').onclick = () => apiFetch('/api/extension/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: 'page' }) });
      g('extOpenFolder').onclick = () => apiFetch('/api/extension/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: 'folder' }) });
      g('extCopyPath').onclick = () => {
        const p = info.extensionDir || '';
        (navigator.clipboard ? navigator.clipboard.writeText(p) : Promise.resolve()).then(() => showToast(t('extCopiedPath'), 'ok'));
      };
    });
  }
  browserExtBtn.onclick = () => { extModal.classList.remove('hidden'); renderExtPanel(); };
  extClose.onclick = () => extModal.classList.add('hidden');

  // ================= 批量下载 =================
  const batchBtn = $('#batchBtn');
  const batchModal = $('#batchModal');
  const batchUrl = $('#batchUrl');
  const batchPasteBtn = $('#batchPasteBtn');
  const batchClearBtn = $('#batchClearBtn');
  const batchList = $('#batchList');
  const batchFilter = $('#batchFilter');
  const batchQuality = $('#batchQuality');
  const batchLimit = $('#batchLimit');
  const batchReload = $('#batchReload');
  const batchAll = $('#batchAll');
  const batchNone = $('#batchNone');
  const batchInvert = $('#batchInvert');
  const batchCount = $('#batchCount');
  const batchStart = $('#batchStart');
  const batchCancel = $('#batchCancel');
  const batchMsg = $('#batchMsg');
  const batchTitle = $('#batchTitle');
  const batchSub = $('#batchSub');
  const batchSubFolder = $('#batchSubFolder');
  const batchSubFolderList = $('#batchSubFolderList');
  const batchCreateSubBtn = $('#batchCreateSubBtn');
  const batchDirPreview = $('#batchDirPreview');

  function updateBatchDirPreview() {
    if (!batchDirPreview) return;
    const type = batchQuality && batchQuality.value === 'audio' ? 'audio' : 'video';
    const p = formatPreviewPath(type, batchSubFolder ? batchSubFolder.value : '');
    batchDirPreview.textContent = t('dirPreviewPrefix', { path: p });
    batchDirPreview.title = p;
  }
  if (batchSubFolder) batchSubFolder.addEventListener('input', updateBatchDirPreview);
  if (batchQuality) {
    batchQuality.addEventListener('change', () => {
      const type = batchQuality.value === 'audio' ? 'audio' : 'video';
      refreshSubfolderDatalist(type, batchSubFolderList);
      updateBatchDirPreview();
    });
  }
  if (batchCreateSubBtn) {
    batchCreateSubBtn.onclick = () => {
      const name = cleanFolderClientName(batchSubFolder ? batchSubFolder.value : '');
      if (!name) {
        setBatchMsg(t('toastSubdirNeedName'), false);
        if (batchSubFolder) batchSubFolder.focus();
        return;
      }
      const type = batchQuality && batchQuality.value === 'audio' ? 'audio' : 'video';
      batchCreateSubBtn.disabled = true;
      apiFetch('/api/dirs/subfolders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, name }),
      }).then((r) => r.json()).then((d) => {
        if (d.error) { setBatchMsg(t('toastSubdirCreateFail', { err: d.error }), false); return; }
        if (batchSubFolder) batchSubFolder.value = d.name || name;
        refreshSubfolderDatalist(type, batchSubFolderList);
        updateBatchDirPreview();
        setBatchMsg(t('toastSubdirCreated', { name: d.name || name }), true);
      }).catch((e) => setBatchMsg(t('toastSubdirCreateFail', { err: e.message }), false))
        .finally(() => { batchCreateSubBtn.disabled = false; });
    };
  }

  const batchModeTabs = $('#batchModeTabs');
  const batchPanelPlaylist = $('#batchPanelPlaylist');
  const batchPanelMultilink = $('#batchPanelMultilink');
  const batchPanelLive = $('#batchPanelLive');
  const batchSkipDoneCheck = $('#batchSkipDoneCheck');
  const batchSummaryBar = $('#batchSummaryBar');
  const multiLinkTextarea = $('#multiLinkTextarea');
  const multiLinkPasteBtn = $('#multiLinkPasteBtn');
  const multiLinkClearBtn = $('#multiLinkClearBtn');
  const multiLinkCount = $('#multiLinkCount');
  const multiLinkQuality = $('#multiLinkQuality');
  const multiLinkSubFolder = $('#multiLinkSubFolder');
  const multiLinkSkipDoneCheck = $('#multiLinkSkipDoneCheck');
  const liveUrlInput = $('#liveUrlInput');
  const livePasteBtn = $('#livePasteBtn');
  const liveClearBtn = $('#liveClearBtn');
  const liveTitleInput = $('#liveTitleInput');
  const liveSubFolderInput = $('#liveSubFolderInput');
  const liveSegmentSelect = $('#liveSegmentSelect');
  const liveMaxDurSelect = $('#liveMaxDurSelect');

  let batchMode = 'playlist';
  let batchItems = [];
  const batchPicked = new Set();
  let lastBatchUrl = '';
  const batchReadyHint = () => esc(batchUrl.value.trim() ? t('batchReadyToParse') : t('batchNoData'));

  function countMultiLinksClient(raw) {
    const seen = new Set();
    let dup = 0;
    const matches = String(raw || '').match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi) || [];
    for (const m of matches) {
      const cleaned = m.replace(/[)\].,;!?，。！？、》」』】"']+$/g, '');
      if (seen.has(cleaned)) dup++;
      else seen.add(cleaned);
    }
    return { count: seen.size, dup };
  }

  function updateBatchStartButton() {
    if (batchMode === 'playlist') {
      batchStart.textContent = t('batchStartBtn', { n: batchPicked.size });
      batchStart.disabled = batchPicked.size === 0;
    } else if (batchMode === 'multilink') {
      const { count } = countMultiLinksClient(multiLinkTextarea ? multiLinkTextarea.value : '');
      batchStart.textContent = `${t('multiLinkEnqueueBtn')} (${count})`;
      batchStart.disabled = count === 0;
    } else {
      batchStart.textContent = t('liveStartBtn');
      batchStart.disabled = !(liveUrlInput && liveUrlInput.value.trim());
    }
  }

  function setBatchMode(mode) {
    batchMode = ['playlist', 'multilink', 'live'].includes(mode) ? mode : 'playlist';
    if (batchModeTabs) {
      batchModeTabs.querySelectorAll('.mt-tab').forEach((b) => b.classList.toggle('active', b.dataset.batchMode === batchMode));
    }
    if (batchPanelPlaylist) batchPanelPlaylist.classList.toggle('hidden', batchMode !== 'playlist');
    if (batchPanelMultilink) batchPanelMultilink.classList.toggle('hidden', batchMode !== 'multilink');
    if (batchPanelLive) batchPanelLive.classList.toggle('hidden', batchMode !== 'live');
    setBatchMsg('', true);
    updateBatchStartButton();
  }

  if (batchModeTabs) {
    batchModeTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-batch-mode]');
      if (btn) setBatchMode(btn.dataset.batchMode);
    });
  }
  if (multiLinkTextarea) {
    multiLinkTextarea.addEventListener('input', () => {
      const { count, dup } = countMultiLinksClient(multiLinkTextarea.value);
      if (multiLinkCount) multiLinkCount.textContent = t('multiLinkCountText', { n: count, dup });
      updateBatchStartButton();
    });
  }
  if (liveUrlInput) liveUrlInput.addEventListener('input', updateBatchStartButton);

  async function readClipboardText() {
    try {
      if (window.ddAPI && typeof window.ddAPI.readClipboard === 'function') {
        const v = String(await window.ddAPI.readClipboard() || '');
        if (v.trim()) return v.trim();
      }
    } catch {}
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        return String(await navigator.clipboard.readText() || '').trim();
      }
    } catch {}
    return '';
  }

  if (batchPasteBtn) {
    batchPasteBtn.onclick = async () => {
      const txt = await readClipboardText();
      if (!txt) { setBatchMsg(t('toastClipEmpty'), false); return; }
      batchUrl.value = txt;
      batchUrl.focus();
      setBatchMsg(t('batchReadyToParse'), true);
      if (batchItems.length === 0) renderBatchList();
    };
  }
  if (batchClearBtn) {
    batchClearBtn.onclick = () => {
      batchUrl.value = '';
      lastBatchUrl = '';
      batchUrl.focus();
      setBatchMsg('', true);
      if (batchItems.length === 0) renderBatchList();
    };
  }
  if (multiLinkPasteBtn && multiLinkTextarea) {
    multiLinkPasteBtn.onclick = async () => {
      const txt = await readClipboardText();
      if (!txt) { setBatchMsg(t('toastClipEmpty'), false); return; }
      const cur = multiLinkTextarea.value.trim();
      multiLinkTextarea.value = cur ? `${cur}\n${txt}` : txt;
      multiLinkTextarea.dispatchEvent(new Event('input'));
      multiLinkTextarea.focus();
    };
  }
  if (multiLinkClearBtn && multiLinkTextarea) {
    multiLinkClearBtn.onclick = () => {
      multiLinkTextarea.value = '';
      multiLinkTextarea.dispatchEvent(new Event('input'));
      multiLinkTextarea.focus();
    };
  }
  if (livePasteBtn && liveUrlInput) {
    livePasteBtn.onclick = async () => {
      const txt = await readClipboardText();
      if (!txt) { setBatchMsg(t('toastClipEmpty'), false); return; }
      liveUrlInput.value = txt;
      liveUrlInput.dispatchEvent(new Event('input'));
      liveUrlInput.focus();
    };
  }
  if (liveClearBtn && liveUrlInput) {
    liveClearBtn.onclick = () => {
      liveUrlInput.value = '';
      liveUrlInput.dispatchEvent(new Event('input'));
      liveUrlInput.focus();
    };
  }

  function fmtDur(sec) {
    sec = Math.round(sec || 0);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }
  function setBatchMsg(text, ok = true) {
    batchMsg.textContent = text || '';
    batchMsg.style.color = ok ? 'var(--accent2)' : 'var(--danger)';
  }
  function batchFormat(quality) {
    switch (quality) {
      case '1080': return { formatId: 'bestvideo[height<=1080]', needsMerge: true, quality: '1080p' };
      case '720':  return { formatId: 'bestvideo[height<=720]',  needsMerge: true, quality: '720p' };
      case '480':  return { formatId: 'bestvideo[height<=480]',  needsMerge: true, quality: '480p' };
      case 'audio': return { formatId: 'bestaudio/best', needsMerge: false, quality: t('batchQualAudioTag'), type: 'audio' };
      default:     return { formatId: 'bestvideo', needsMerge: true, quality: t('batchQualBestTag') };
    }
  }
  function renderBatchList() {
    const kw = batchFilter.value.trim().toLowerCase();
    const rows = batchItems.map((e, i) => ({ e, i }))
      .filter(({ e }) => !kw || String(e.title).toLowerCase().includes(kw));
    if (!rows.length) {
      batchList.innerHTML = `<li class="batch-empty">${batchItems.length ? esc(t('batchNoMatch')) : batchReadyHint()}</li>`;
    } else {
      batchList.innerHTML = rows.map(({ e, i }) => `
        <li class="batch-item" data-i="${i}">
          <input type="checkbox" ${batchPicked.has(i) ? 'checked' : ''} data-i="${i}" />
          <span class="batch-idx">${i + 1}</span>
          <span class="batch-name">${esc(e.title)}</span>
          ${e.alreadyDownloaded ? `<span class="batch-done-tag">${esc(t('batchAlreadyDoneTag'))}</span>` : ''}
          <span class="batch-meta">${e.duration ? fmtDur(e.duration) : ''}</span>
        </li>`).join('');
    }
    const filtered = kw ? t('batchCountFiltered', { shown: rows.length }) : '';
    batchCount.textContent = t('batchCountSummary', { picked: batchPicked.size, total: batchItems.length, filtered });
    if (batchSummaryBar) {
      const doneCnt = batchItems.filter((e) => e.alreadyDownloaded).length;
      batchSummaryBar.textContent = batchItems.length
        ? t('batchSummaryText', { done: doneCnt, avail: batchItems.length - doneCnt, total: batchItems.length })
        : '';
    }
    updateBatchStartButton();
  }
  async function loadBatch() {
    const url = batchUrl.value.trim();
    if (!url) { setBatchMsg(t('batchNeedUrl'), false); return; }
    lastBatchUrl = url;
    batchMsg.textContent = '';
    batchTitle.textContent = t('batchParsingTitle');
    batchSub.textContent = '';
    batchList.innerHTML = `<li class="batch-empty">${esc(t('batchParsingList'))}</li>`;
    batchStart.disabled = true;
    batchReload.disabled = true;
    batchItems = []; batchPicked.clear();
    try {
      const r = await fetch(`/api/playlist?limit=${encodeURIComponent(batchLimit.value)}&url=${encodeURIComponent(url)}`);
      const d = await r.json();
      if (d.error) {
        batchTitle.textContent = t('batchTitle');
        batchList.innerHTML = `<li class="batch-empty">${esc(d.error)}</li>`;
        setBatchMsg(d.error, false);
        return;
      }
      batchItems = d.entries || [];
      batchTitle.textContent = d.title || t('batchTitle');
      batchSub.textContent = t('batchParsedSub', { total: d.total || batchItems.length, count: batchItems.length });
      if (dirConfig.autoAuthorSubdir && batchSubFolder && !batchSubFolder.value.trim()) {
        const authorCand = cleanFolderClientName(d.author || (batchItems[0] && batchItems[0].author) || '');
        if (authorCand) batchSubFolder.value = authorCand;
      }
      if (batchSkipDoneCheck && batchSkipDoneCheck.checked) {
        batchItems.forEach((e, idx) => {
          if (!e.alreadyDownloaded) batchPicked.add(idx);
        });
      }
      updateBatchDirPreview();
      renderBatchList();
      if (!batchItems.length) batchList.innerHTML = `<li class="batch-empty">${esc(t('batchEmptyResult'))}</li>`;
    } catch (e) {
      batchTitle.textContent = t('batchTitle');
      batchList.innerHTML = `<li class="batch-empty">${esc(t('batchParseErrList', { err: e.message }))}</li>`;
      setBatchMsg(t('batchParseErr'), false);
    } finally {
      batchReload.disabled = false;
    }
  }
  function openBatch(url, { autoParse = false } = {}) {
    setBatchMode('playlist');
    const incomingUrl = String(url || '').trim();
    if (incomingUrl) batchUrl.value = incomingUrl;
    const curUrl = batchUrl.value.trim();
    if (curUrl && curUrl !== lastBatchUrl) {
      batchItems = [];
      batchPicked.clear();
      batchTitle.textContent = t('batchTitle');
      batchSub.textContent = t('batchSub');
    }
    if (batchSubFolder) batchSubFolder.value = '';
    batchModal.classList.remove('hidden');
    batchMsg.textContent = '';
    const type = batchQuality && batchQuality.value === 'audio' ? 'audio' : 'video';
    refreshSubfolderDatalist(type, batchSubFolderList);
    updateBatchDirPreview();
    if (autoParse && curUrl) {
      loadBatch();
    } else {
      renderBatchList();
      if (curUrl) batchReload.focus();
      else batchUrl.focus();
    }
  }

  if (batchUrl) batchUrl.addEventListener('input', () => {
    if (!batchItems.length) renderBatchList();
  });
  batchBtn.onclick = () => openBatch(urlInput.value.trim(), { autoParse: false });
  batchCancel.onclick = () => batchModal.classList.add('hidden');
  batchReload.onclick = loadBatch;
  batchFilter.oninput = renderBatchList;
  batchList.addEventListener('change', (e) => {
    const cb = e.target.closest('input[type="checkbox"]');
    if (!cb) return;
    const i = Number(cb.dataset.i);
    if (cb.checked) batchPicked.add(i); else batchPicked.delete(i);
    renderBatchList();
  });
  batchList.addEventListener('click', (e) => {
    if (e.target.tagName === 'INPUT') return;
    const li = e.target.closest('.batch-item');
    if (!li) return;
    const i = Number(li.dataset.i);
    if (batchPicked.has(i)) batchPicked.delete(i); else batchPicked.add(i);
    renderBatchList();
  });
  function visibleIndexes() {
    const kw = batchFilter.value.trim().toLowerCase();
    return batchItems.map((_e, i) => i).filter((i) => !kw || String(batchItems[i].title).toLowerCase().includes(kw));
  }
  batchAll.onclick = () => { visibleIndexes().forEach((i) => batchPicked.add(i)); renderBatchList(); };
  batchNone.onclick = () => { visibleIndexes().forEach((i) => batchPicked.delete(i)); renderBatchList(); };
  batchInvert.onclick = () => { visibleIndexes().forEach((i) => { if (batchPicked.has(i)) batchPicked.delete(i); else batchPicked.add(i); }); renderBatchList(); };
  batchStart.onclick = () => {
    if (batchMode === 'multilink') {
      const text = multiLinkTextarea ? multiLinkTextarea.value : '';
      const baseFmt = batchFormat(multiLinkQuality ? multiLinkQuality.value : 'best');
      apiFetch('/api/batch/enqueue-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          format: baseFmt,
          subFolder: (multiLinkSubFolder ? multiLinkSubFolder.value : '').trim(),
          skipDownloaded: multiLinkSkipDoneCheck ? multiLinkSkipDoneCheck.checked : true,
        }),
      }).then((r) => r.json()).then((d) => {
        if (d.error) { setBatchMsg(d.error, false); return; }
        if (multiLinkTextarea) multiLinkTextarea.value = '';
        if (multiLinkCount) multiLinkCount.textContent = '0';
        batchModal.classList.add('hidden');
        showToast(t('multiLinkEnqueuedToast', { n: d.count || 0, skipped: d.skippedCount || 0 }), 'ok');
      }).catch((e) => setBatchMsg(t('batchEnqueueErr', { err: e.message }), false));
      return;
    }

    if (batchMode === 'live') {
      const liveUrl = liveUrlInput ? liveUrlInput.value.trim() : '';
      if (!liveUrl) { setBatchMsg(t('batchNeedUrl'), false); return; }
      batchStart.disabled = true;
      apiFetch('/api/live/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: liveUrl,
          title: liveTitleInput ? liveTitleInput.value.trim() : '',
          subFolder: liveSubFolderInput ? liveSubFolderInput.value.trim() : '',
          segmentMinutes: Number(liveSegmentSelect ? liveSegmentSelect.value : 60) || 60,
          maxDurationMinutes: Number(liveMaxDurSelect ? liveMaxDurSelect.value : 0) || 0,
        }),
      }).then((r) => r.json()).then((d) => {
        if (d.error) { setBatchMsg(d.error, false); return; }
        if (d.task) upsertTask(d.task.id, d.task);
        if (liveUrlInput) liveUrlInput.value = '';
        batchModal.classList.add('hidden');
        showToast(t('liveStartedToast'), 'ok');
      }).catch((e) => setBatchMsg(t('batchEnqueueErr', { err: e.message }), false))
        .finally(() => updateBatchStartButton());
      return;
    }

    const picked = [...batchPicked].sort((a, b) => a - b);
    if (!picked.length) return;
    const baseFmt = batchFormat(batchQuality.value);
    const items = picked.map((i) => batchItems[i]).filter((e) => e && e.url).map((e) => ({
      id: e.id || '', author: e.author || '', url: e.url, title: e.title, thumbnail: e.cover || '',
    }));
    apiFetch('/api/batch/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items,
        format: baseFmt,
        subFolder: (batchSubFolder ? batchSubFolder.value : '').trim(),
        skipDownloaded: batchSkipDoneCheck ? batchSkipDoneCheck.checked : true,
      }),
    }).then((r) => r.json()).then((d) => {
      if (d.error) { setBatchMsg(d.error, false); return; }
      batchModal.classList.add('hidden');
      showToast(t('multiLinkEnqueuedToast', { n: d.count || 0, skipped: d.skippedCount || 0 }), 'ok');
    }).catch((e) => setBatchMsg(t('batchEnqueueErr', { err: e.message }), false));
  };

  // ================= 设置 =================
  const settingsBtn = $('#settingsBtn');
  const settingsModal = $('#settingsModal');
  const downloadsDirInput = $('#downloadsDirInput');
  const proxyModeSelect = $('#proxyModeSelect');
  const proxyInput = $('#proxyInput');
  const maxConcurrentSelect = $('#maxConcurrentSelect');
  const connectionsSelect = $('#connectionsSelect');
  const speedLimitSelect = $('#speedLimitSelect');
  const autoSubdirCheck = $('#autoSubdirCheck');
  const catDirsWrap = $('#catDirsWrap');
  const catDirVideoInput = $('#catDirVideoInput');
  const catDirAudioInput = $('#catDirAudioInput');
  const catDirFileInput = $('#catDirFileInput');
  const autoAuthorSubdirCheck = $('#autoAuthorSubdirCheck');
  const soundOnCompleteCheck = $('#soundOnCompleteCheck');
  const ignoreCertCheck = $('#ignoreCertCheck');
  const clipboardWatchCheck = $('#clipboardWatchCheck');
  const pickFolderBtn = $('#pickFolderBtn');
  const openDirBtn = $('#openDirBtn');
  const resetDirBtn = $('#resetDirBtn');
  const updateYtdlpBtn = $('#updateYtdlpBtn');
  const exportDiagBtn = $('#exportDiagBtn');
  const cloudSyncUrlInput = $('#cloudSyncUrlInput');
  const cloudSyncTokenInput = $('#cloudSyncTokenInput');
  const cloudAutoPushCheck = $('#cloudAutoPushCheck');
  const cloudPushNowBtn = $('#cloudPushNowBtn');
  const cloudSyncStatusText = $('#cloudSyncStatusText');
  const filenameTemplateInput = $('#filenameTemplateInput');
  const filenameTemplatePreview = $('#filenameTemplatePreview');
  const batchRetryInput = $('#batchRetryInput');
  const batchIntervalInput = $('#batchIntervalInput');
  const redownloadMissingCheck = $('#redownloadMissingCheck');
  const transcribeApiUrlInput = $('#transcribeApiUrlInput');
  const transcribeApiKeyInput = $('#transcribeApiKeyInput');
  const transcribeModelInput = $('#transcribeModelInput');
  const settingsSave = $('#settingsSave');

  function updateFilenamePreview() {
    if (!filenameTemplatePreview) return;
    const rawTpl = (filenameTemplateInput ? filenameTemplateInput.value : '').trim() || '{title} [{id}]';
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const dateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const preview = rawTpl
      .replace(/\{year\}/gi, String(d.getFullYear()))
      .replace(/\{month\}/gi, pad(d.getMonth() + 1))
      .replace(/\{day\}/gi, pad(d.getDate()))
      .replace(/\{date\}/gi, dateStr)
      .replace(/\{author\}/gi, '叮咚哥')
      .replace(/\{title\}/gi, '示例视频标题')
      .replace(/\{quality\}/gi, '1080p')
      .replace(/\{id\}/gi, 'a1b2c3d4');
    filenameTemplatePreview.textContent = `${preview}.mp4`;
  }
  if (filenameTemplateInput) filenameTemplateInput.addEventListener('input', updateFilenamePreview);
  document.querySelectorAll('.tpl-preset[data-tpl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (filenameTemplateInput) {
        filenameTemplateInput.value = btn.dataset.tpl;
        updateFilenamePreview();
      }
    });
  });
  const settingsCancel = $('#settingsCancel');
  const settingsMsg = $('#settingsMsg');

  function setSettingsMsg(text, ok = true) {
    settingsMsg.textContent = text || '';
    settingsMsg.style.color = ok ? 'var(--accent2)' : 'var(--danger)';
    if (text) setTimeout(() => { if (settingsMsg.textContent === text) settingsMsg.textContent = ''; }, 5000);
  }
  function markThemeChoice() {
    document.querySelectorAll('.theme-choice').forEach((b) => b.classList.toggle('active', b.dataset.setTheme === currentThemePref));
  }
  function openSettings() {
    settingsMsg.textContent = '';
    apiFetch('/api/settings').then((r) => r.json()).then((s) => {
      if (s.error) { showToast(s.error, 'err'); return; }
      downloadsDirInput.value = s.downloadsDir || '';
      proxyModeSelect.value = ['smart', 'all', 'direct'].includes(s.proxyMode) ? s.proxyMode : 'smart';
      proxyInput.value = s.proxy || '';
      proxyInput.placeholder = s.detectedSystemProxy
        ? t('proxyPlaceholderAuto', { proxy: s.detectedSystemProxy })
        : t('proxyPlaceholderDirect');
      maxConcurrentSelect.value = String(s.maxConcurrent || 2);
      connectionsSelect.value = String(s.connections || 16);
      speedLimitSelect.value = String(s.speedLimit || 0);
      autoSubdirCheck.checked = s.autoSubdir !== false;
      if (catDirVideoInput) catDirVideoInput.value = s.categoryDirs?.video || '视频';
      if (catDirAudioInput) catDirAudioInput.value = s.categoryDirs?.audio || '音频';
      if (catDirFileInput) catDirFileInput.value = s.categoryDirs?.file || '文件';
      if (catDirsWrap) catDirsWrap.classList.toggle('is-disabled', !autoSubdirCheck.checked);
      if (autoAuthorSubdirCheck) autoAuthorSubdirCheck.checked = s.autoAuthorSubdir !== false;
      soundOnCompleteCheck.checked = s.soundOnComplete !== false;
      ignoreCertCheck.checked = !!s.ignoreCertErrors;
      if (clipboardWatchCheck) clipboardWatchCheck.checked = !!s.clipboardWatch;
      if (cloudSyncUrlInput) cloudSyncUrlInput.value = s.cloudSyncUrl || '';
      if (cloudSyncTokenInput) cloudSyncTokenInput.value = s.cloudSyncToken || '';
      if (cloudAutoPushCheck) cloudAutoPushCheck.checked = s.cloudAutoPush !== false;
      if (cloudSyncStatusText) cloudSyncStatusText.textContent = '';
      if (filenameTemplateInput) filenameTemplateInput.value = s.filenameTemplate || '{title} [{id}]';
      if (batchRetryInput) batchRetryInput.value = String(s.batchRetryTimes ?? 3);
      if (batchIntervalInput) batchIntervalInput.value = String(s.batchMinIntervalMs ?? 600);
      if (redownloadMissingCheck) redownloadMissingCheck.checked = s.redownloadMissing !== false;
      if (transcribeApiUrlInput) transcribeApiUrlInput.value = s.transcribeApiUrl || 'https://api.openai.com/v1/audio/transcriptions';
      if (transcribeApiKeyInput) transcribeApiKeyInput.value = s.transcribeApiKey || '';
      if (transcribeModelInput) transcribeModelInput.value = s.transcribeModel || 'whisper-1';
      updateFilenamePreview();
      if (settingsLangSelect) settingsLangSelect.value = s.language || (I18N ? I18N.getLang() : 'zh-CN');
      if (typeof s.glassOpacity === 'number') applyGlassOpacity(s.glassOpacity, false);
      markThemeChoice();
      settingsModal.classList.remove('hidden');
    }).catch(() => setSettingsMsg(t('settingsReadFail'), false));
  }

  settingsBtn.onclick = openSettings;
  settingsCancel.onclick = () => settingsModal.classList.add('hidden');
  if (autoSubdirCheck && catDirsWrap) {
    autoSubdirCheck.addEventListener('change', () => {
      catDirsWrap.classList.toggle('is-disabled', !autoSubdirCheck.checked);
    });
  }
  document.querySelectorAll('.theme-choice').forEach((b) => {
    b.onclick = () => { applyTheme(b.dataset.setTheme, true); markThemeChoice(); };
  });
  pickFolderBtn.onclick = async () => {
    if (window.ddAPI && window.ddAPI.pickFolder) {
      const p = await window.ddAPI.pickFolder(downloadsDirInput.value);
      if (p) {
        downloadsDirInput.value = p;
        apiFetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ downloadsDir: p }),
        }).then((r) => r.json()).then((d) => {
          if (d.error) { setSettingsMsg(d.error, false); showToast(d.error, 'err'); return; }
          downloadsDirInput.value = d.downloadsDir;
          setSettingsMsg(t('settingsDirSaved'));
          showToast(t('toastDirChanged', { dir: d.downloadsDir }), 'ok');
          loadStatus();
        }).catch(() => setSettingsMsg(t('settingsAutoSaveFail'), false));
      }
    } else {
      setSettingsMsg(t('settingsNoPicker'), false);
    }
  };
  openDirBtn.onclick = async () => {
    const p = downloadsDirInput.value.trim();
    const fn = (window.ddAPI && (window.ddAPI.openFolder || window.ddAPI.openPath));
    if (p && fn) {
      const ok = await fn(p);
      if (!ok) setSettingsMsg(t('settingsOpenDirFail'), false);
    } else {
      setSettingsMsg(t('settingsOpenDirFail'), false);
    }
  };
  resetDirBtn.onclick = () => {
    apiFetch('/api/settings/reset-downloads', { method: 'POST' })
      .then((r) => r.json())
      .then((d) => { downloadsDirInput.value = d.downloadsDir || ''; setSettingsMsg(t('settingsResetOk')); loadStatus(); })
      .catch(() => setSettingsMsg(t('toastOpFail'), false));
  };
  updateYtdlpBtn.onclick = () => {
    updateYtdlpBtn.disabled = true;
    setBtnText(updateYtdlpBtn, t('ytdlpUpdatingBtn'));
    setSettingsMsg(t('ytdlpUpdatingMsg'));
    apiFetch('/api/ytdlp/update', { method: 'POST' })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) setSettingsMsg(t('ytdlpUpdateFail', { err: d.error }), false);
        else setSettingsMsg(t('ytdlpUpdateOk', { ver: d.version || t('ytdlpLatest') }));
      })
      .catch((e) => setSettingsMsg(t('ytdlpUpdateErr', { err: e.message }), false))
      .finally(() => {
        updateYtdlpBtn.disabled = false;
        setBtnText(updateYtdlpBtn, t('updateYtdlpBtn'));
      });
  };
  if (exportDiagBtn) {
    exportDiagBtn.onclick = () => {
      exportDiagBtn.disabled = true;
      setBtnText(exportDiagBtn, t('exportingDiagBtn'));
      apiFetch('/api/diagnostics/export', { method: 'POST' })
        .then((r) => r.json())
        .then((d) => {
          if (d.error) { showToast(t('toastDiagExportFail', { err: d.error }), 'err'); return; }
          showToast(t('toastDiagExportOk', { name: d.fileName }), 'ok', 5000);
          if (window.ddAPI && window.ddAPI.showInFolder && d.filePath) {
            window.ddAPI.showInFolder(d.filePath).catch(() => {});
          }
        })
        .catch((e) => showToast(t('toastDiagExportFail', { err: e.message }), 'err'))
        .finally(() => {
          exportDiagBtn.disabled = false;
          setBtnText(exportDiagBtn, t('exportDiagBtn'));
        });
    };
  }
  settingsSave.onclick = () => {
    const dir = downloadsDirInput.value.trim();
    if (!dir) { setSettingsMsg(t('settingsNeedDir'), false); return; }
    const nextLang = settingsLangSelect ? settingsLangSelect.value : (I18N ? I18N.getLang() : 'zh-CN');
    const payload = {
      downloadsDir: dir,
      proxyMode: proxyModeSelect.value || 'smart',
      proxy: proxyInput.value.trim(),
      maxConcurrent: Number(maxConcurrentSelect.value) || 2,
      connections: Number(connectionsSelect.value) || 16,
      speedLimit: Number(speedLimitSelect.value) || 0,
      autoSubdir: autoSubdirCheck.checked,
      categoryDirs: {
        video: (catDirVideoInput ? catDirVideoInput.value : '').trim() || '视频',
        audio: (catDirAudioInput ? catDirAudioInput.value : '').trim() || '音频',
        file: (catDirFileInput ? catDirFileInput.value : '').trim() || '文件',
      },
      autoAuthorSubdir: autoAuthorSubdirCheck ? autoAuthorSubdirCheck.checked : true,
      soundOnComplete: soundOnCompleteCheck.checked,
      ignoreCertErrors: ignoreCertCheck.checked,
      clipboardWatch: clipboardWatchCheck ? clipboardWatchCheck.checked : false,
      language: nextLang,
      glassOpacity: currentGlassOpacity,
      cloudSyncUrl: cloudSyncUrlInput ? cloudSyncUrlInput.value.trim() : '',
      cloudSyncToken: cloudSyncTokenInput ? cloudSyncTokenInput.value.trim() : '',
      cloudAutoPush: cloudAutoPushCheck ? cloudAutoPushCheck.checked : true,
      filenameTemplate: filenameTemplateInput ? (filenameTemplateInput.value.trim() || '{title} [{id}]') : '{title} [{id}]',
      batchRetryTimes: batchRetryInput ? Math.min(5, Math.max(0, Number(batchRetryInput.value) || 0)) : 3,
      batchMinIntervalMs: batchIntervalInput ? Math.min(5000, Math.max(0, Number(batchIntervalInput.value) || 0)) : 600,
      redownloadMissing: redownloadMissingCheck ? redownloadMissingCheck.checked : true,
      transcribeApiUrl: transcribeApiUrlInput ? transcribeApiUrlInput.value.trim() : '',
      transcribeApiKey: transcribeApiKeyInput ? transcribeApiKeyInput.value.trim() : '',
      transcribeModel: transcribeModelInput ? transcribeModelInput.value.trim() : 'whisper-1',
    };
    apiFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => r.json()).then((d) => {
      if (d.error) { setSettingsMsg(d.error, false); return; }
      downloadsDirInput.value = d.downloadsDir;
      dirConfig.downloadsDir = d.downloadsDir || dirConfig.downloadsDir;
      dirConfig.autoSubdir = d.autoSubdir !== false;
      if (d.categoryDirs) dirConfig.categoryDirs = d.categoryDirs;
      dirConfig.autoAuthorSubdir = d.autoAuthorSubdir !== false;
      soundEnabled = d.soundOnComplete !== false;
      clipboardWatchEnabled = !!d.clipboardWatch;
      $('#sbConn').textContent = d.connections || 16;
      if (d.language && I18N && d.language !== I18N.getLang()) {
        applyLanguage(d.language, false);
      }
      setSettingsMsg(t('settingsSavedOk'));
      loadStatus(false);
    }).catch((e) => setSettingsMsg(t('settingsSaveFail', { err: e.message }), false));
  };

  if (cloudPushNowBtn) {
    cloudPushNowBtn.onclick = async () => {
      const cu = cloudSyncUrlInput ? cloudSyncUrlInput.value.trim() : '';
      const ct = cloudSyncTokenInput ? cloudSyncTokenInput.value.trim() : '';
      if (!cu || !ct) {
        if (cloudSyncStatusText) cloudSyncStatusText.textContent = '请先填写阿里云同步地址和密钥';
        return;
      }
      cloudPushNowBtn.disabled = true;
      if (cloudSyncStatusText) cloudSyncStatusText.textContent = '正在加密并推送到阿里云...';
      try {
        const saveRes = await apiFetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cloudSyncUrl: cu,
            cloudSyncToken: ct,
            cloudAutoPush: cloudAutoPushCheck ? cloudAutoPushCheck.checked : true,
          }),
        }).then((r) => r.json());
        if (saveRes.error) throw new Error(saveRes.error);
        const pushRes = await apiFetch('/api/cloud-sync/push', { method: 'POST' }).then((r) => r.json());
        if (pushRes.error) throw new Error(pushRes.error);
        if (cloudSyncStatusText) {
          cloudSyncStatusText.textContent = `已推送至云端（版本 ${String(pushRes.version || '').slice(0, 10)}），安卓端打开即可自动获取`;
        }
      } catch (e) {
        if (cloudSyncStatusText) cloudSyncStatusText.textContent = '推送失败：' + (e.message || e);
      } finally {
        cloudPushNowBtn.disabled = false;
      }
    };
  }

  // ================= 其它 =================
  goBtn.onclick = () => handleGo();
  urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') handleGo(); });
  openFolderBtn.onclick = async () => {
    const useElectron = !!(window.ddAPI && (window.ddAPI.openFolder || window.ddAPI.openPath));
    try {
      const r = await apiFetch('/api/open-downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolveOnly: useElectron }),
      });
      const d = await r.json();
      if (d.error) { showToast(d.error, 'err'); return; }
      if (useElectron && d.path) {
        const fn = window.ddAPI.openFolder || window.ddAPI.openPath;
        const ok = await fn(d.path);
        if (!ok) showToast(t('toastOpenDirFail'), 'err');
      }
    } catch {
      showToast(t('toastOpenDirFail'), 'err');
    }
  };
  modalCancel.onclick = () => modal.classList.add('hidden');

  // ================= Apple 液态玻璃光标折射高光 & 点击光波涟漪 =================
  function initLiquidGlassMotion() {
    let lastTarget = null;
    document.addEventListener('pointermove', (e) => {
      const target = e.target && e.target.closest
        ? e.target.closest('.btn-liquid-glass, .btn-primary, .btn-glass, .tb-menu-btn, .icon-btn, .cat, .fmt-row, .task-row')
        : null;
      if (!target) {
        lastTarget = null;
        return;
      }
      lastTarget = target;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const mx = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
      const my = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
      target.style.setProperty('--mx', `${mx.toFixed(1)}%`);
      target.style.setProperty('--my', `${my.toFixed(1)}%`);
    }, { passive: true });
    document.addEventListener('pointerdown', (e) => {
      const btn = e.target && e.target.closest
        ? e.target.closest('.btn-liquid-glass, .btn-primary, .btn-glass')
        : null;
      if (!btn || btn.disabled) return;
      const rect = btn.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const wave = document.createElement('span');
      wave.className = 'lg-ripple';
      const size = Math.max(rect.width, rect.height) * 1.4;
      wave.style.width = `${size}px`;
      wave.style.height = `${size}px`;
      wave.style.left = `${(e.clientX - rect.left) - size / 2}px`;
      wave.style.top = `${(e.clientY - rect.top) - size / 2}px`;
      btn.appendChild(wave);
      setTimeout(() => wave.remove(), 520);
    }, { passive: true });
    document.addEventListener('pointerleave', () => {
      if (lastTarget) {
        lastTarget.style.removeProperty('--mx');
        lastTarget.style.removeProperty('--my');
        lastTarget = null;
      }
    });
  }

  // ================= 关于软件（About）弹窗 =================
  const APP_META = window.ddAppMeta || {
    appName: 'Magic Download',
    version: 'v1.54',
    platform: 'Windows',
    languagesDisplay: '简体中文 / English / 日本語 / 한국어',
    updateChannel: 'GitHub Releases',
    copyright: '© 2026 Magic Download. All Rights Reserved.',
    author: { name: '叮咚哥', githubUrl: 'https://github.com/xfkw' },
    project: {
      name: 'Magic Download',
      platform: 'GitHub',
      repoUrl: 'https://github.com/xfkw/Magic-Download',
      issuesUrl: 'https://github.com/xfkw/Magic-Download/issues',
      releasesUrl: 'https://github.com/xfkw/Magic-Download/releases',
    },
  };

  function refreshAboutText() {
    const devByEl = $('#aboutDevBy');
    if (devByEl) devByEl.textContent = t('aboutDevelopedBy', { author: APP_META.author.name });
  }

  function initAboutModal() {
    const setText = (sel, val) => { const el = $(sel); if (el) el.textContent = val; };
    const bindLink = (sel, url) => {
      const el = $(sel);
      if (!el) return;
      if (el.tagName === 'A') el.href = url;
      el.addEventListener('click', (e) => {
        e.preventDefault();
        openExternalUrl((el.tagName === 'A' && el.getAttribute('href') && /^https?:\/\//i.test(el.getAttribute('href'))) ? el.getAttribute('href') : url);
      });
    };

    setText('#brandVerBadge', APP_META.version);
    setText('#aboutAppName', APP_META.appName);
    setText('#aboutHeroVer', APP_META.version);
    setText('#sidebarAboutVer', APP_META.version);
    setText('#aboutAuthorName', APP_META.author.name);
    setText('#aboutAuthorUrlText', APP_META.author.githubUrl);
    setText('#aboutProjectName', APP_META.project.name);
    setText('#aboutProjectPlatform', APP_META.project.platform);
    setText('#aboutProjectVer', APP_META.version);
    setText('#aboutRepoUrlText', APP_META.project.repoUrl);
    setText('#aboutMetaVersion', APP_META.version);
    setText('#aboutMetaPlatform', APP_META.platform);
    setText('#aboutMetaLangs', APP_META.languagesDisplay);
    setText('#aboutReleasesLabel', APP_META.updateChannel);
    setText('#aboutCopyright', APP_META.copyright);
    refreshAboutText();

    bindLink('#aboutAuthorLink', APP_META.author.githubUrl);
    bindLink('#aboutRepoLink', APP_META.project.repoUrl);
    bindLink('#aboutVisitRepoBtn', APP_META.project.repoUrl);
    bindLink('#aboutIssuesBtn', APP_META.project.issuesUrl);
    bindLink('#aboutReleasesLink', APP_META.project.releasesUrl);
    bindLink('#aboutNoticeReleasesLink', APP_META.project.releasesUrl);

    const notice = $('#aboutUpdateNotice');
    const noticeText = $('#aboutUpdateNoticeText');
    const noticeLink = $('#aboutNoticeReleasesLink');
    const checkBtn = $('#aboutCheckUpdateBtn');
    const installBtn = $('#aboutInstallUpdateBtn');
    const progWrap = $('#aboutUpdateProgressWrap');
    const progFill = $('#aboutUpdateProgressFill');
    const progText = $('#aboutUpdateProgressText');

    let latestUpdateMeta = null;
    let updatePollTimer = null;

    const formatBytesShort = (b) => {
      const n = Number(b || 0);
      if (n <= 0) return '0 MB';
      return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    };

    const setInstallBtnLabel = (key) => {
      if (!installBtn) return;
      const lbl = installBtn.querySelector('.btn-label') || installBtn;
      lbl.textContent = t(key);
    };

    const stopUpdatePoll = () => {
      if (updatePollTimer) {
        clearInterval(updatePollTimer);
        updatePollTimer = null;
      }
    };

    const launchDownloadedInstaller = () => {
      if (!installBtn) return;
      installBtn.disabled = true;
      apiFetch('/api/app/update/install', { method: 'POST' })
        .then((r) => r.json())
        .then((res) => {
          if (res.error) {
            if (noticeText) noticeText.textContent = t('aboutDownloadFailed', { err: res.error });
          } else {
            if (noticeText) noticeText.textContent = t('aboutLaunchingInstaller');
            setInstallBtnLabel('aboutInstallNowBtn');
          }
        })
        .catch((err) => {
          if (noticeText) noticeText.textContent = t('aboutDownloadFailed', { err: err.message });
        })
        .finally(() => {
          installBtn.disabled = false;
        });
    };

    const pollUpdateStatus = () => {
      apiFetch('/api/app/update/status')
        .then((r) => r.json())
        .then((st) => {
          if (!st) return;
          if (st.status === 'downloading') {
            if (progWrap) progWrap.classList.remove('hidden');
            const pct = Math.min(99, Math.max(0, Number(st.progress || 0)));
            if (progFill) progFill.style.width = `${pct}%`;
            if (progText) {
              const tot = st.totalBytes > 0 ? ` / ${formatBytesShort(st.totalBytes)}` : '';
              progText.textContent = `${pct}% · ${formatBytesShort(st.downloadedBytes)}${tot}`;
            }
            if (noticeText) noticeText.textContent = t('aboutDownloadingUpdate', { ver: st.version || '' });
          } else if (st.status === 'ready') {
            stopUpdatePoll();
            if (progWrap) progWrap.classList.remove('hidden');
            if (progFill) progFill.style.width = '100%';
            if (progText) progText.textContent = `100% · ${formatBytesShort(st.downloadedBytes || st.totalBytes)}`;
            if (noticeText) noticeText.textContent = t('aboutDownloadReady');
            setInstallBtnLabel('aboutInstallNowBtn');
            if (installBtn) {
              installBtn.classList.remove('hidden');
              installBtn.disabled = false;
            }
            launchDownloadedInstaller();
          } else if (st.status === 'error') {
            stopUpdatePoll();
            if (noticeText) noticeText.textContent = t('aboutDownloadFailed', { err: st.error || 'error' });
            setInstallBtnLabel('aboutInstallUpdateBtn');
            if (installBtn) {
              installBtn.classList.remove('hidden');
              installBtn.disabled = false;
            }
          }
        })
        .catch(() => {});
    };

    if (installBtn) {
      installBtn.addEventListener('click', () => {
        if (!latestUpdateMeta || !latestUpdateMeta.downloadUrl) return;
        installBtn.disabled = true;
        if (progWrap) progWrap.classList.remove('hidden');
        if (progFill) progFill.style.width = '0%';
        if (progText) progText.textContent = '0%';
        if (noticeText) noticeText.textContent = t('aboutDownloadingUpdate', { ver: latestUpdateMeta.latestVersion || '' });
        apiFetch('/api/app/update/download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            downloadUrl: latestUpdateMeta.downloadUrl,
            assetName: latestUpdateMeta.assetName,
            version: latestUpdateMeta.latestVersion,
            totalBytes: latestUpdateMeta.assetSize || 0,
          }),
        })
          .then((r) => r.json())
          .then((res) => {
            if (res.error) {
              if (noticeText) noticeText.textContent = t('aboutDownloadFailed', { err: res.error });
              installBtn.disabled = false;
              return;
            }
            if (res.alreadyReady) {
              launchDownloadedInstaller();
              return;
            }
            stopUpdatePoll();
            updatePollTimer = setInterval(pollUpdateStatus, 500);
            pollUpdateStatus();
          })
          .catch((err) => {
            if (noticeText) noticeText.textContent = t('aboutDownloadFailed', { err: err.message });
            installBtn.disabled = false;
          });
      });
    }

    const runCheckUpdate = (silent = false) => {
      if (!notice) return;
      if (!silent) {
        notice.classList.remove('hidden');
        if (noticeText) noticeText.textContent = t('aboutCheckingUpdate');
        if (checkBtn) checkBtn.disabled = true;
      }
      apiFetch('/api/app/check-update')
        .then((r) => r.json())
        .then((d) => {
          if (noticeLink && d.releaseUrl) noticeLink.href = d.releaseUrl;
          if (d.ok && d.hasUpdate) {
            latestUpdateMeta = d;
            if (aboutBtn) aboutBtn.classList.add('has-update');
            if (sidebarAboutBtn) sidebarAboutBtn.classList.add('has-update');
            notice.classList.remove('hidden');
            if (noticeText) noticeText.textContent = t('aboutUpdateAvailable', { latest: d.latestVersion, current: d.currentVersion });
            if (installBtn && d.downloadUrl) {
              setInstallBtnLabel('aboutInstallUpdateBtn');
              installBtn.classList.remove('hidden');
              installBtn.disabled = false;
            }
          } else if (!silent) {
            latestUpdateMeta = null;
            if (aboutBtn) aboutBtn.classList.remove('has-update');
            if (sidebarAboutBtn) sidebarAboutBtn.classList.remove('has-update');
            if (installBtn) installBtn.classList.add('hidden');
            if (progWrap) progWrap.classList.add('hidden');
            if (!noticeText) return;
            if (d.ok) {
              noticeText.textContent = t('aboutUpdateLatest', { current: d.currentVersion });
            } else if (d.reason === 'no_release') {
              noticeText.textContent = t('aboutUpdateNoRelease', { current: d.currentVersion });
            } else {
              noticeText.textContent = t('aboutUpdateFailed');
            }
          }
        })
        .catch(() => {
          if (!silent && noticeText) noticeText.textContent = t('aboutUpdateFailed');
        })
        .finally(() => {
          if (!silent && checkBtn) checkBtn.disabled = false;
        });
    };

    if (checkBtn && notice) {
      checkBtn.addEventListener('click', () => runCheckUpdate(false));
    }

    const openAbout = () => {
      if (!aboutModal) return;
      if (notice && !latestUpdateMeta) notice.classList.add('hidden');
      refreshAboutText();
      aboutModal.classList.remove('hidden');
    };
    if (aboutBtn) aboutBtn.addEventListener('click', openAbout);
    if (sidebarAboutBtn) sidebarAboutBtn.addEventListener('click', openAbout);

    setTimeout(() => runCheckUpdate(true), 4000);
  }

  // ================= 初始化 =================
  initAboutModal();
  initTheme();
  initGlassOpacity();
  initLanguage();
  initLiquidGlassMotion();
  requestAnimationFrame(() => moveCatIndicator(null, true));
  if (window.ddAPI && window.ddAPI.port) $('#sbPort').textContent = window.ddAPI.port;
  loadHistory().then(() => connectGlobalStream());
  loadStatus(true);
  startClipboardWatcher();
  setStatus(false);
})();
