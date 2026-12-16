const TRACKING_QUERY_PARAMS = new Set([
  'spm_id_from', 'from_source', 'from', 'seid', 'vd_source', 'share_source',
  'share_medium', 'share_plat', 'share_session_id', 'share_tag', 'unique_k',
  'si', 'pp', 'feature', 'fbclid', 'gclid',
]);

/**
 * Normalize a media URL or platform ID into a canonical deduplication key.
 */
export function normalizeMediaKey(rawUrl, explicitId = '') {
  const cleanId = String(explicitId || '').trim();
  const str = String(rawUrl || '').trim();
  if (!str) return cleanId ? `id:${cleanId.toLowerCase()}` : '';
  try {
    const u = new URL(str);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('youtube.com') || host === 'youtu.be' || host.includes('youtube-nocookie.com')) {
      const vid = host === 'youtu.be'
        ? u.pathname.replace(/^\/+/, '').split('/')[0]
        : (u.searchParams.get('v') || (u.pathname.startsWith('/shorts/') ? u.pathname.split('/')[2] : ''));
      if (vid) return `yt:${vid.toLowerCase()}`;
    }
    if (host.includes('bilibili.com') || host === 'b23.tv') {
      const m = u.pathname.match(/\/(BV[0-9A-Za-z]{10}|av\d+)/i);
      const p = u.searchParams.get('p');
      if (m) return `bili:${m[1].toLowerCase()}${p && p !== '1' ? `:p${p}` : ''}`;
    }
    if (host.includes('douyin.com') || host.includes('iesdouyin.com')) {
      const m = u.pathname.match(/\/(?:video|note)\/(\d+)/) || [];
      const mid = m[1] || u.searchParams.get('modal_id') || cleanId;
      if (mid) return `douyin:${mid.toLowerCase()}`;
    }
    if (host === 'x.com' || host === 'twitter.com' || host === 'mobile.twitter.com') {
      const m = u.pathname.match(/\/status\/(\d+)/);
      if (m) return `x:${m[1]}`;
    }
    const kept = [];
    for (const [k, v] of [...u.searchParams.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const kl = k.toLowerCase();
      if (kl.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(kl)) continue;
      kept.push([k, v]);
    }
    const qs = kept.length ? '?' + new URLSearchParams(kept).toString() : '';
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `url:${host}${pathname}${qs}`.toLowerCase();
  } catch {
    return cleanId ? `id:${cleanId.toLowerCase()}` : `raw:${str.toLowerCase()}`;
  }
}

/**
 * Extract unique HTTP(S) URLs from multi-line text or mixed share snippets.
 */
export function parseMultiLinkText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const urls = [];
  const seenKeys = new Set();
  let duplicateCount = 0;
  let invalidLines = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const matches = trimmed.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi);
    if (!matches || matches.length === 0) {
      invalidLines++;
      continue;
    }
    for (const raw of matches) {
      const cleaned = raw.replace(/[)\].,;!?，。！？、》」』】"']+$/g, '');
      try {
        const parsed = new URL(cleaned);
        if (!/^https?:$/i.test(parsed.protocol)) continue;
      } catch {
        continue;
      }
      const key = normalizeMediaKey(cleaned);
      if (seenKeys.has(key)) {
        duplicateCount++;
        continue;
      }
      seenKeys.add(key);
      urls.push(cleaned);
    }
  }
  return { urls, duplicateCount, invalidLines };
}

/**
 * Async mutex-serialized rate limiter with random jitter inside the lock.
 */
export function createRateLimiter({ minIntervalMs = 600, maxJitterMs = 500 } = {}) {
  let minMs = Math.max(0, Number(minIntervalMs) || 0);
  let jitterMs = Math.max(0, Number(maxJitterMs) || 0);
  let lastFireAt = 0;
  let chain = Promise.resolve();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    updateConfig({ minIntervalMs: nextMin, maxJitterMs: nextJitter } = {}) {
      if (nextMin !== undefined) minMs = Math.max(0, Number(nextMin) || 0);
      if (nextJitter !== undefined) jitterMs = Math.max(0, Number(nextJitter) || 0);
    },
    acquire() {
      const run = chain.then(async () => {
        const now = Date.now();
        const elapsed = now - lastFireAt;
        if (lastFireAt > 0 && elapsed < minMs) {
          await sleep(minMs - elapsed);
        }
        if (jitterMs > 0) {
          await sleep(Math.round(Math.random() * jitterMs));
        }
        lastFireAt = Date.now();
      });
      chain = run.catch(() => {});
      return run;
    },
  };
}

/**
 * Snapshot retry wrapper with tiered backoff delays.
 */
export async function executeWithRetry(fn, opts = {}) {
  const maxRetries = Math.max(0, Math.min(10, Number(opts.maxRetries ?? 3) || 0));
  const delays = Array.isArray(opts.delaysMs) && opts.delaysMs.length ? opts.delaysMs : [1000, 2000, 5000];
  const shouldRetry = typeof opts.shouldRetry === 'function' ? opts.shouldRetry : () => true;
  const onRetry = typeof opts.onRetry === 'function' ? opts.onRetry : null;
  const sleep = typeof opts.sleepFn === 'function'
    ? opts.sleepFn
    : (ms) => new Promise((r) => setTimeout(r, ms));

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !shouldRetry(err, attempt)) {
        throw err;
      }
      const delayMs = delays[Math.min(attempt, delays.length - 1)];
      if (onRetry) await onRetry(attempt + 1, maxRetries, delayMs, err);
      await sleep(delayMs);
    }
  }
  throw lastError;
}

/**
 * Classify a failure message into an actionable diagnostic category.
 */
export function classifyFailureReason(errMsg) {
  const s = String(errMsg || '').toLowerCase();
  if (!s) return 'other';
  if (/cancelled|canceled|aborted|已取消/.test(s)) return 'cancelled';
  if (/cookie|login|sign in|bot|401|not logged|验证登录/.test(s)) return 'cookie_required';
  if (/429|412|rate.?limit|too many|频繁|风控|-799/.test(s)) return 'rate_limited';
  if (/timeout|timed out|econnreset|etimedout|ssl|tls|network|urlopen|broken pipe|403|502|503|504/.test(s)) {
    return 'network_timeout';
  }
  if (/format|unavailable|no video formats|unsupported url/.test(s)) return 'format_unavailable';
  return 'other';
}

/**
 * Summarize outcomes across a batch or task collection.
 */
export function aggregateReasons(records) {
  const summary = {
    total: 0,
    completed: 0,
    skipped: 0,
    failed: 0,
    reasons: {},
  };
  for (const r of (Array.isArray(records) ? records : [])) {
    summary.total++;
    const st = String(r?.status || '');
    if (st === 'completed' || st === 'enqueued') summary.completed++;
    else if (st === 'skipped') {
      summary.skipped++;
      const reason = String(r?.reason || 'already_downloaded');
      summary.reasons[reason] = (summary.reasons[reason] || 0) + 1;
    } else if (st === 'error' || st === 'failed') {
      summary.failed++;
      const reason = String(r?.reason || classifyFailureReason(r?.error));
      summary.reasons[reason] = (summary.reasons[reason] || 0) + 1;
    }
  }
  return summary;
}

function cleanSegment(val) {
  return String(val || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
}

/**
 * Format an output filename stem using tokens:
 * {date}, {year}, {month}, {day}, {author}, {title}, {id}, {quality}
 */
export function renderFilenameTemplate(template, meta = {}) {
  const tpl = String(template || '').trim() || '{title} [{id}]';
  const d = meta.date instanceof Date && !Number.isNaN(meta.date.getTime()) ? meta.date : new Date();
  const pad2 = (n) => String(n).padStart(2, '0');
  const year = String(d.getFullYear());
  const month = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const dateStr = `${year}-${month}-${day}`;

  const idClean = cleanSegment(meta.id || 'media') || 'media';
  const titleClean = cleanSegment(meta.title || meta.id || 'video') || idClean;
  const authorClean = cleanSegment(meta.author || '') || 'Unknown';
  const qualityClean = cleanSegment(meta.quality || '');

  let rendered = tpl
    .replace(/\{year\}/gi, year)
    .replace(/\{month\}/gi, month)
    .replace(/\{day\}/gi, day)
    .replace(/\{date\}/gi, dateStr)
    .replace(/\{author\}/gi, authorClean)
    .replace(/\{title\}/gi, titleClean)
    .replace(/\{id\}/gi, idClean)
    .replace(/\{quality\}/gi, qualityClean);

  rendered = cleanSegment(rendered)
    .replace(/\[\s*\]/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s*[-_]\s*$/g, '')
    .replace(/^\s*[-_]\s*/g, '')
    .trim();

  if (!rendered) rendered = `video_${idClean}`;
  if (rendered.length > 140) rendered = rendered.slice(0, 140).replace(/[.\s_-]+$/g, '') || `video_${idClean}`;
  return rendered;
}
