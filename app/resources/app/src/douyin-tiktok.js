// ---------- Native Douyin / TikTok no-watermark engine (inspired by Evil0ctal/Douyin_TikTok_Download_API v5) ----------
// Zero external dependencies: uses only Node.js built-ins.
// Implements:
//   1. Safe short-link expansion (manual hop-by-hop redirect, allowlist check per hop, loop guard)
//   2. Clean-stream extraction (no-watermark by stream selection: Douyin _ROUTER_DATA/RENDER_DATA, TikTok __UNIVERSAL_DATA_FOR_REHYDRATION__)
//   3. Risk-control classifier (status codes, verify_center, captcha, empty payload) for seamless yt-dlp fallback
//   4. Bound-cookie policy (forward ONLY tt_chain_token to tiktok.com CDNs; never leak login cookies)
//   5. Go-downloader-style transfer: multi-mirror failover, strict MIME check, .part spool + byte ceiling + SHA-256 + atomic rename, Range + If-Range resume
import http from 'http';
import https from 'https';
import tls from 'tls';
import crypto from 'crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'fs';
import { join, extname } from 'path';

export const DOUYIN_DOMAINS = Object.freeze(['douyin.com', 'iesdouyin.com', 'amemv.com']);
export const TIKTOK_DOMAINS = Object.freeze(['tiktok.com']);
export const PAGE_ALLOW_DOMAINS = Object.freeze([...DOUYIN_DOMAINS, ...TIKTOK_DOMAINS]);

export const MEDIA_CDN_DOMAINS = Object.freeze([
  'douyinvod.com',
  'bytecdn.cn',
  'bytedance.com',
  'douyinpic.com',
  'ibytedtos.com',
  'byteimg.com',
  'snssdk.com',
  'amemv.com',
  'douyin.com',
  'iesdouyin.com',
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokcdn-eu.com',
  'tiktokv.com',
  'tiktok.com',
  'muscdn.com',
  'musical.ly',
  'akamaized.net',
  'byteoversea.com',
  'ibyteimg.com',
  'zjcdn.com',
  'bilivideo.com',
]);

export const DOUYIN_REFERER = 'https://www.douyin.com/';
export const TIKTOK_REFERER = 'https://www.tiktok.com/';

const MOBILE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const DOUYIN_RISK_STATUS_CODES = new Set([8, 2154, 2156, 10000, 10001]);
export const TIKTOK_RISK_STATUS_CODES = new Set([10204, 10216, 10222, 10101]);

export const VIDEO_ACCEPT = Object.freeze(['video/', 'application/octet-stream']);
export const AUDIO_ACCEPT = Object.freeze(['audio/', 'video/', 'application/octet-stream']);
export const IMAGE_ACCEPT = Object.freeze(['image/']);

const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'm4v']);
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'gif']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg']);

const DEFAULT_VIDEO_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB
const DEFAULT_IMAGE_MAX_BYTES = 32 * 1024 * 1024; // 32 MB
const MAX_ALBUM_ITEMS = 128;
const MAX_REDIRECTS = 5;
const MAX_RESUMES = 3;
const RESUME_WAITS_MS = [1000, 2000, 4000];
const PLAN_CACHE_TTL_MS = 20 * 60 * 1000;

export function extractFirstUrl(text) {
  const s = String(text || '');
  const m = s.match(/https?:\/\/[^\s<>"'`，。！？；：、（）【】《》]+/i);
  if (!m) return '';
  return m[0].replace(/[.,;:!?)\]]+$/, '');
}

export function isPrivateOrLoopbackHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.local') || h === '0.0.0.0' || h === '::1') return true;
  if (h.startsWith('::ffff:')) {
    return isPrivateOrLoopbackHost(h.slice('::ffff:'.length));
  }
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (h.includes(':')) {
    if (h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true;
  }
  return false;
}

export function canonicalizeFallbackUrl(rawUrl) {
  const clean = extractFirstUrl(rawUrl);
  if (!clean) return String(rawUrl || '');
  if (isDouyinUrl(clean)) {
    const dyId = extractDouyinItemId(clean);
    if (dyId && !/\/(?:video|note)\/\d{6,}/.test(clean)) {
      return `https://www.douyin.com/video/${dyId}`;
    }
  }
  return clean;
}

export function hostMatchesDomains(hostname, domains) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  for (const d of domains || []) {
    const clean = String(d || '').toLowerCase().replace(/^\./, '');
    if (!clean) continue;
    if (h === clean || h.endsWith('.' + clean)) return true;
  }
  return false;
}

export function isDouyinUrl(rawUrl) {
  const u = extractFirstUrl(rawUrl);
  if (!u) return false;
  try {
    const parsed = new URL(u);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && hostMatchesDomains(parsed.hostname, DOUYIN_DOMAINS);
  } catch {
    return false;
  }
}

export function isTikTokUrl(rawUrl) {
  const u = extractFirstUrl(rawUrl);
  if (!u) return false;
  try {
    const parsed = new URL(u);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && hostMatchesDomains(parsed.hostname, TIKTOK_DOMAINS);
  } catch {
    return false;
  }
}

export function isDouyinOrTikTokUrl(rawUrl) {
  return isDouyinUrl(rawUrl) || isTikTokUrl(rawUrl);
}

export function extractDouyinItemId(rawUrl) {
  const u = extractFirstUrl(rawUrl);
  if (!u) return '';
  try {
    const parsed = new URL(u);
    const p = parsed.pathname || '';
    const m =
      p.match(/\/(?:video|note|slides)\/(\d{6,})/) ||
      p.match(/\/share\/(?:video|note)\/(\d{6,})/) ||
      null;
    if (m) return m[1];
    const modal = parsed.searchParams.get('modal_id');
    if (modal && /^\d{6,}$/.test(modal)) return modal;
  } catch {}
  return '';
}

export function extractDouyinSecUid(rawUrl) {
  const u = extractFirstUrl(rawUrl);
  if (!u) return '';
  try {
    const parsed = new URL(u);
    if (!hostMatchesDomains(parsed.hostname, DOUYIN_DOMAINS)) return '';
    const p = parsed.pathname || '';
    const m = p.match(/\/(?:share\/)?user\/(MS4wLjABAAAA[A-Za-z0-9_-]+)/);
    if (m) return m[1];
    const q1 = parsed.searchParams.get('sec_uid') || parsed.searchParams.get('sec_user_id') || '';
    if (/^MS4wLjABAAAA[A-Za-z0-9_-]+$/.test(q1)) return q1;
  } catch {}
  return '';
}

export async function expandDouyinProfileUrl(rawUrl, {
  maxHops = MAX_REDIRECTS,
  proxyUrl = '',
  timeoutMs = 10000,
  signal,
} = {}) {
  let current = extractFirstUrl(rawUrl);
  if (!current) return null;
  const visited = new Set();
  for (let hop = 0; hop <= maxHops; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!hostMatchesDomains(u.hostname, DOUYIN_DOMAINS)) return null;
    const secUid = extractDouyinSecUid(current);
    if (secUid) return { finalUrl: current, secUid };
    if (extractDouyinItemId(current)) return null;
    if (visited.has(current)) return null;
    visited.add(current);
    if (hop === maxHops) break;
    const res = await httpRequestOnce(current, {
      headers: {
        'User-Agent': MOBILE_SAFARI_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      proxyUrl,
      timeoutMs,
      signal,
    });
    const status = res.statusCode || 0;
    const location = res.headers.location;
    res.resume();
    if (status >= 300 && status < 400 && location) {
      current = new URL(location, current).href;
      continue;
    }
    break;
  }
  const finalSec = extractDouyinSecUid(current);
  return finalSec ? { finalUrl: current, secUid: finalSec } : null;
}

export function extractTikTokItemId(rawUrl) {
  const u = extractFirstUrl(rawUrl);
  if (!u) return '';
  try {
    const parsed = new URL(u);
    const p = parsed.pathname || '';
    const m = p.match(/\/(?:video|photo)\/(\d{6,})/);
    if (m) return m[1];
    const itemId = parsed.searchParams.get('item_id');
    if (itemId && /^\d{6,}$/.test(itemId)) return itemId;
  } catch {}
  return '';
}

export function normalizeNoWatermarkUrl(rawUrl) {
  const u = String(rawUrl || '').trim();
  if (!u) return '';
  return u
    .replace(/\/playwm\//gi, '/play/')
    .replace(/([?&])watermark=1(&|$)/i, '$1watermark=0$2');
}

function uniqueCleanUrls(urls, { normalizePlay = false } = {}) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(urls) ? urls : []) {
    let s = String(raw || '').trim();
    if (!s || !/^https?:\/\//i.test(s)) continue;
    if (normalizePlay) s = normalizeNoWatermarkUrl(s);
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

function optionalInt(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function qualityLabel(height, width = 0) {
  const h = Number(height) || 0;
  const w = Number(width) || 0;
  const longEdge = Math.max(h, w);
  const shortEdge = Math.min(h, w) || h;
  if (shortEdge >= 2160 || longEdge >= 3840) return '4K';
  if (shortEdge >= 1440 || longEdge >= 2560) return '2K';
  if (shortEdge >= 1080 || longEdge >= 1920) return '1080p';
  if (shortEdge >= 720 || longEdge >= 1280) return '720p';
  if (shortEdge >= 540 || longEdge >= 960) return '540p';
  if (shortEdge >= 480) return '480p';
  if (h > 0) return `${h}p`;
  return '原画';
}

export function detectDouyinRiskControl(payload) {
  if (!payload || typeof payload !== 'object') return 'empty_body';
  const code = optionalInt(payload.status_code);
  if (code !== null && DOUYIN_RISK_STATUS_CODES.has(code)) {
    return `status_code:${code}`;
  }
  if (payload.verify_center_decision_conf) return 'verify_center';
  if (payload.captcha || payload.verify_page) return 'captcha_page';
  for (const key of ['aweme_detail', 'user']) {
    if (key in payload && !payload[key]) return `empty:${key}`;
  }
  return null;
}

export function detectTikTokRiskControl(payload) {
  if (!payload || typeof payload !== 'object') return 'empty_body';
  for (const key of ['statusCode', 'status_code']) {
    const code = optionalInt(payload[key]);
    if (code !== null && TIKTOK_RISK_STATUS_CODES.has(code)) {
      return `${key}:${code}`;
    }
  }
  if (payload.verify_event || payload.captcha) return 'captcha_page';
  if ('itemInfo' in payload && (!payload.itemInfo || !payload.itemInfo.itemStruct)) {
    return 'empty:itemInfo.itemStruct';
  }
  if ('userInfo' in payload && (!payload.userInfo || !payload.userInfo.user)) {
    return 'empty:userInfo.user';
  }
  return null;
}

function findAwemeInObject(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return null;
  if (obj.aweme_id && (obj.video || obj.images || obj.desc !== undefined)) {
    return obj;
  }
  if (Array.isArray(obj.item_list) && obj.item_list.length > 0 && obj.item_list[0]?.aweme_id) {
    return obj.item_list[0];
  }
  if (obj.aweme_detail && typeof obj.aweme_detail === 'object' && obj.aweme_detail.aweme_id) {
    return obj.aweme_detail;
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const found = findAwemeInObject(val, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function extractBalancedJson(src, startIdx) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (ch === '\\') {
        esc = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(startIdx, i + 1);
    }
  }
  return '';
}

function normalizeDouyinItem(aweme, fallbackId = '') {
  const id = String(aweme.aweme_id || aweme.id || fallbackId || '');
  const desc = String(aweme.desc || '').trim();
  const title = desc ? desc.slice(0, 120) : `douyin_${id || 'video'}`;
  const author = aweme.author?.nickname || aweme.author?.unique_id || '';
  const video = aweme.video || {};
  const durationMs = optionalInt(video.duration) || 0;
  const duration = durationMs > 1000 ? Math.round(durationMs / 1000) : durationMs;

  const covers = [
    ...(video.cover?.url_list || []),
    ...(video.origin_cover?.url_list || []),
    ...(video.dynamic_cover?.url_list || []),
  ];
  const thumbnail = uniqueCleanUrls(covers)[0] || '';

  // Image album (and Live Photo slides)
  const rawImages = Array.isArray(aweme.images) ? aweme.images : [];
  const albumItems = [];
  for (const img of rawImages.slice(0, MAX_ALBUM_ITEMS)) {
    const urls = uniqueCleanUrls(img.url_list || []);
    if (urls.length > 0) {
      albumItems.push({ kind: 'image', mirrors: urls, ext: guessExtFromUrl(urls[0], IMAGE_EXTENSIONS, 'jpg') });
    }
    const liveAddr = img.video?.play_addr?.url_list;
    const liveUrls = uniqueCleanUrls(liveAddr || [], { normalizePlay: true });
    if (liveUrls.length > 0) {
      albumItems.push({ kind: 'live_video', mirrors: liveUrls, ext: guessExtFromUrl(liveUrls[0], VIDEO_EXTENSIONS, 'mp4') });
    }
  }
  const contentKind = albumItems.length > 0 ? 'image_album' : 'video';

  // Clean video streams: prefer bit_rate gears (watermark-free) then video.play_addr
  const streams = [];
  if (Array.isArray(video.bit_rate)) {
    for (const gear of video.bit_rate) {
      const addr = gear?.play_addr;
      const urls = uniqueCleanUrls(addr?.url_list || [], { normalizePlay: true });
      if (urls.length === 0) continue;
      const w = optionalInt(addr?.width) || optionalInt(video.width) || 0;
      const h = optionalInt(addr?.height) || optionalInt(video.height) || 0;
      streams.push({
        mirrors: urls,
        width: w,
        height: h,
        bitrate: optionalInt(gear?.bit_rate) || 0,
        size: optionalInt(addr?.data_size) || 0,
        ext: 'mp4',
      });
    }
  }
  const playAddrUrls = uniqueCleanUrls(video.play_addr?.url_list || [], { normalizePlay: true });
  if (playAddrUrls.length > 0) {
    streams.push({
      mirrors: playAddrUrls,
      width: optionalInt(video.play_addr?.width) || optionalInt(video.width) || 0,
      height: optionalInt(video.play_addr?.height) || optionalInt(video.height) || 0,
      bitrate: 0,
      size: optionalInt(video.play_addr?.data_size) || 0,
      ext: 'mp4',
    });
  }

  // Sort by resolution desc, then bitrate desc
  streams.sort((a, b) => {
    const pxDiff = (b.width * b.height) - (a.width * a.height);
    if (pxDiff !== 0) return pxDiff;
    return (b.bitrate || 0) - (a.bitrate || 0);
  });

  // Deduplicate by quality label, keeping highest bitrate mirrors merged
  const byQuality = new Map();
  for (const s of streams) {
    const q = qualityLabel(s.height, s.width);
    if (!byQuality.has(q)) {
      byQuality.set(q, { ...s, quality: q, mirrors: [...s.mirrors] });
    } else {
      const existing = byQuality.get(q);
      for (const m of s.mirrors) {
        if (!existing.mirrors.includes(m)) existing.mirrors.push(m);
      }
      if (!existing.size && s.size) existing.size = s.size;
    }
  }

  const videoStreams = Array.from(byQuality.values()).map((s, idx) => ({
    formatId: `dtk-v-${idx}`,
    quality: s.quality,
    width: s.width,
    height: s.height,
    bitrate: s.bitrate,
    ext: 'mp4',
    filesize: s.size || null,
    needsMerge: false,
    mirrors: s.mirrors,
  }));

  const musicUrls = uniqueCleanUrls(aweme.music?.play_url?.url_list || []);
  const audioStreams = musicUrls.length > 0
    ? [{
        formatId: 'dtk-a-0',
        quality: '原声',
        ext: guessExtFromUrl(musicUrls[0], AUDIO_EXTENSIONS, 'mp3'),
        filesize: null,
        mirrors: musicUrls,
      }]
    : [];

  return {
    platform: 'douyin',
    id,
    title,
    description: desc.slice(0, 500),
    thumbnail,
    duration,
    uploader: author,
    contentKind,
    imageCount: rawImages.length,
    videoStreams,
    audioStreams,
    albumItems,
    referer: DOUYIN_REFERER,
  };
}

export function parseDouyinRouterData(html, fallbackId = '') {
  const s = String(html || '');
  let parsed = null;

  const routerMatch = s.match(/window\._ROUTER_DATA\s*=\s*/);
  if (routerMatch && routerMatch.index !== undefined) {
    const jsonStart = s.indexOf('{', routerMatch.index + routerMatch[0].length);
    if (jsonStart >= 0) {
      const rawJson = extractBalancedJson(s, jsonStart);
      if (rawJson) {
        parsed = JSON.parse(rawJson);
      }
    }
  }

  if (!parsed) {
    const renderMatch = s.match(/<script[^>]+id=["']RENDER_DATA["'][^>]*>([\s\S]*?)<\/script>/i);
    if (renderMatch) {
      const body = renderMatch[1].trim();
      try {
        parsed = JSON.parse(decodeURIComponent(body));
      } catch {
        parsed = JSON.parse(body);
      }
    }
  }

  if (!parsed) {
    throw new Error('未能从抖音页面中提取 _ROUTER_DATA 或 RENDER_DATA');
  }

  const risk = detectDouyinRiskControl(parsed);
  if (risk) {
    const err = new Error(`douyin risk control response: ${risk}`);
    err.riskControl = risk;
    throw err;
  }

  const aweme = findAwemeInObject(parsed);
  if (!aweme) {
    throw new Error('未能从抖音页面数据中定位作品详情');
  }
  const item = normalizeDouyinItem(aweme, fallbackId);
  if (item.videoStreams.length === 0 && item.albumItems.length === 0 && item.audioStreams.length === 0) {
    throw new Error('抖音作品未返回可用的无水印流或图集地址');
  }
  return item;
}

function normalizeTikTokItem(item, fallbackId = '') {
  const id = String(item.id || fallbackId || '');
  const desc = String(item.desc || '').trim();
  const title = desc ? desc.slice(0, 120) : `tiktok_${id || 'video'}`;
  const author = item.author?.nickname || item.author?.uniqueId || '';
  const video = item.video || {};
  const duration = optionalInt(video.duration) || 0;
  const thumbnail = uniqueCleanUrls([video.cover, video.originCover, video.dynamicCover])[0] || '';

  const albumItems = [];
  const rawImages = Array.isArray(item.imagePost?.images) ? item.imagePost.images : [];
  for (const img of rawImages.slice(0, MAX_ALBUM_ITEMS)) {
    const urls = uniqueCleanUrls(img.imageURL?.urlList || img.url_list || []);
    if (urls.length > 0) {
      albumItems.push({ kind: 'image', mirrors: urls, ext: guessExtFromUrl(urls[0], IMAGE_EXTENSIONS, 'jpg') });
    }
  }
  const contentKind = albumItems.length > 0 ? 'image_album' : 'video';

  const streams = [];
  if (Array.isArray(video.bitrateInfo)) {
    for (const gear of video.bitrateInfo) {
      const pa = gear?.PlayAddr || gear?.playAddr || {};
      const urls = uniqueCleanUrls(pa.UrlList || pa.urlList || []);
      if (urls.length === 0) continue;
      streams.push({
        mirrors: urls,
        width: optionalInt(pa.Width || video.width) || 0,
        height: optionalInt(pa.Height || video.height) || 0,
        bitrate: optionalInt(gear?.Bitrate || gear?.bitrate) || 0,
        size: optionalInt(pa.DataSize || pa.dataSize) || 0,
        ext: 'mp4',
      });
    }
  }
  const directUrls = uniqueCleanUrls([video.playAddr, video.downloadAddr]);
  if (directUrls.length > 0) {
    streams.push({
      mirrors: directUrls,
      width: optionalInt(video.width) || 0,
      height: optionalInt(video.height) || 0,
      bitrate: 0,
      size: 0,
      ext: 'mp4',
    });
  }

  streams.sort((a, b) => {
    const pxDiff = (b.width * b.height) - (a.width * a.height);
    if (pxDiff !== 0) return pxDiff;
    return (b.bitrate || 0) - (a.bitrate || 0);
  });

  const byQuality = new Map();
  for (const s of streams) {
    const q = qualityLabel(s.height, s.width);
    if (!byQuality.has(q)) {
      byQuality.set(q, { ...s, quality: q, mirrors: [...s.mirrors] });
    } else {
      const existing = byQuality.get(q);
      for (const m of s.mirrors) {
        if (!existing.mirrors.includes(m)) existing.mirrors.push(m);
      }
    }
  }

  const videoStreams = Array.from(byQuality.values()).map((s, idx) => ({
    formatId: `dtk-v-${idx}`,
    quality: s.quality,
    width: s.width,
    height: s.height,
    bitrate: s.bitrate,
    ext: 'mp4',
    filesize: s.size || null,
    needsMerge: false,
    mirrors: s.mirrors,
  }));

  const musicUrls = uniqueCleanUrls([item.music?.playUrl]);
  const audioStreams = musicUrls.length > 0
    ? [{
        formatId: 'dtk-a-0',
        quality: '原声',
        ext: guessExtFromUrl(musicUrls[0], AUDIO_EXTENSIONS, 'mp3'),
        filesize: null,
        mirrors: musicUrls,
      }]
    : [];

  return {
    platform: 'tiktok',
    id,
    title,
    description: desc.slice(0, 500),
    thumbnail,
    duration,
    uploader: author,
    contentKind,
    imageCount: rawImages.length,
    videoStreams,
    audioStreams,
    albumItems,
    referer: TIKTOK_REFERER,
  };
}

export function parseTikTokRehydrationData(html, fallbackId = '') {
  const s = String(html || '');
  const m = s.match(/<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) {
    throw new Error('未能从 TikTok 页面提取 __UNIVERSAL_DATA_FOR_REHYDRATION__');
  }
  const root = JSON.parse(m[1].trim());
  const scope = root?.__DEFAULT_SCOPE__;
  const detail = scope?.['webapp.video-detail'];
  if (!detail) {
    throw new Error('TikTok 页面缺少 webapp.video-detail 数据');
  }
  const risk = detectTikTokRiskControl(detail);
  if (risk) {
    const err = new Error(`tiktok risk control response: ${risk}`);
    err.riskControl = risk;
    throw err;
  }
  const itemStruct = detail?.itemInfo?.itemStruct;
  if (!itemStruct) {
    throw new Error('TikTok 页面缺少 itemInfo.itemStruct');
  }
  const item = normalizeTikTokItem(itemStruct, fallbackId);
  if (item.videoStreams.length === 0 && item.albumItems.length === 0 && item.audioStreams.length === 0) {
    throw new Error('TikTok 作品未返回可用的无水印流或图集地址');
  }
  return item;
}

// Bound-cookie policy ported from DTK media/plan.py & docker/downloader/cookies.go:
// NEVER ship login cookies or the whole cookie jar to CDNs.
// TikTok binds video CDN URLs only to anonymous tt_chain_token on tiktok.com hosts.
export function parseBoundCookies(cookiesFile, platform) {
  if (platform !== 'tiktok' || !cookiesFile || !existsSync(cookiesFile)) return [];
  try {
    const txt = readFileSync(cookiesFile, 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split('\t');
      if (parts.length < 7) continue;
      const domain = parts[0].toLowerCase().replace(/^\./, '');
      const name = parts[5];
      const value = parts[6];
      if (name === 'tt_chain_token' && value && hostMatchesDomains(domain, ['tiktok.com'])) {
        return [{ name: 'tt_chain_token', value, domain: 'tiktok.com' }];
      }
    }
  } catch {}
  return [];
}

function buildCookieHeader(hostname, cookies) {
  if (!Array.isArray(cookies) || cookies.length === 0) return '';
  const matched = [];
  for (const c of cookies) {
    if (c?.name && c?.value && hostMatchesDomains(hostname, [c.domain])) {
      matched.push(`${c.name}=${c.value}`);
    }
  }
  return matched.join('; ');
}

function guessExtFromUrl(rawUrl, allowedSet, fallback) {
  try {
    const p = new URL(rawUrl).pathname;
    const ext = extname(p).replace(/^\./, '').toLowerCase();
    if (ext && allowedSet.has(ext)) return ext;
  } catch {}
  return fallback;
}

function acceptableContentType(contentType, acceptList) {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!ct) return false;
  return (acceptList || []).some((prefix) => ct.startsWith(prefix.toLowerCase()));
}

function parseContentRange(header) {
  const m = String(header || '').trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!m) return null;
  return {
    start: Number(m[1]),
    end: Number(m[2]),
    total: m[3] === '*' ? null : Number(m[3]),
  };
}

function sleepMs(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function openConnectTunnel(proxyUrl, targetHost, targetPort, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    const proxy = new URL(proxyUrl);
    const req = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      timeout: timeoutMs,
    });
    const onAbort = () => req.destroy(new Error('aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    req.on('connect', (res, socket) => {
      signal?.removeEventListener('abort', onAbort);
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(new Error(`proxy CONNECT answered ${res.statusCode}`));
      }
      resolve(socket);
    });
    req.on('timeout', () => req.destroy(new Error('proxy connect timeout')));
    req.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    req.end();
  });
}

export async function httpRequestOnce(targetUrl, { headers = {}, proxyUrl = '', timeoutMs = 15000, signal } = {}) {
  if (signal?.aborted) throw new Error('aborted');
  const u = new URL(targetUrl);
  const isHttps = u.protocol === 'https:';
  const useHttpProxy = proxyUrl && /^https?:\/\//i.test(proxyUrl);

  let customSocket = null;
  if (useHttpProxy && isHttps) {
    const rawSock = await openConnectTunnel(proxyUrl, u.hostname, Number(u.port) || 443, timeoutMs, signal);
    customSocket = tls.connect({ socket: rawSock, servername: u.hostname });
  }

  return new Promise((resolve, reject) => {
    let req;
    const onAbort = () => {
      if (req) req.destroy(new Error('aborted'));
      if (customSocket) customSocket.destroy();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const reqOpts = {
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers,
      timeout: timeoutMs,
    };

    if (useHttpProxy && !isHttps) {
      const p = new URL(proxyUrl);
      reqOpts.hostname = p.hostname;
      reqOpts.port = Number(p.port) || 80;
      reqOpts.path = u.href;
    } else if (customSocket) {
      reqOpts.createConnection = () => customSocket;
    }

    const transport = (useHttpProxy && !isHttps) ? http : (isHttps ? https : http);
    req = transport.request(reqOpts, (res) => {
      signal?.removeEventListener('abort', onAbort);
      resolve(res);
    });
    req.on('timeout', () => {
      req.destroy(new Error(`request timeout (${u.hostname})`));
    });
    req.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    req.end();
  });
}

async function readResponseText(res, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    res.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        res.destroy(new Error('HTML response exceeded size ceiling'));
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.on('error', reject);
  });
}

export async function expandShortLink(rawUrl, {
  maxHops = MAX_REDIRECTS,
  proxyUrl = '',
  timeoutMs = 10000,
  allowedDomains = PAGE_ALLOW_DOMAINS,
  signal,
} = {}) {
  let current = extractFirstUrl(rawUrl);
  if (!current) throw new Error('无效的链接地址');

  const visited = new Set();
  for (let hop = 0; hop <= maxHops; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      throw new Error(`不允许的协议: ${u.protocol}`);
    }
    if (!hostMatchesDomains(u.hostname, allowedDomains)) {
      throw new Error(`域名不在允许列表内: ${u.hostname}`);
    }

    const dyId = extractDouyinItemId(current);
    if (dyId && hostMatchesDomains(u.hostname, DOUYIN_DOMAINS)) {
      return { finalUrl: current, platform: 'douyin', itemId: dyId };
    }
    const ttId = extractTikTokItemId(current);
    if (ttId && hostMatchesDomains(u.hostname, TIKTOK_DOMAINS)) {
      return { finalUrl: current, platform: 'tiktok', itemId: ttId };
    }

    if (visited.has(current)) {
      throw new Error('短链重定向循环');
    }
    visited.add(current);

    if (hop === maxHops) break;
    const res = await httpRequestOnce(current, {
      headers: {
        'User-Agent': MOBILE_SAFARI_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      proxyUrl,
      timeoutMs,
      signal,
    });
    const status = res.statusCode || 0;
    const location = res.headers.location;
    res.resume();

    if (status >= 300 && status < 400 && location) {
      current = new URL(location, current).href;
      continue;
    }
    break;
  }

  const finalDyId = extractDouyinItemId(current);
  if (finalDyId) return { finalUrl: current, platform: 'douyin', itemId: finalDyId };
  const finalTtId = extractTikTokItemId(current);
  if (finalTtId) return { finalUrl: current, platform: 'tiktok', itemId: finalTtId };
  throw new Error('未能从链接中解析出作品 ID');
}

function buildMediaHeaders(targetUrl, { userAgent, referer, cookies, extra = {} }) {
  const u = new URL(targetUrl);
  const h = {
    Accept: '*/*',
    'Accept-Encoding': 'identity',
    'User-Agent': userAgent || DESKTOP_CHROME_UA,
    ...extra,
  };
  if (referer) h.Referer = referer;
  const ck = buildCookieHeader(u.hostname, cookies);
  if (ck) h.Cookie = ck;
  return h;
}

async function openMediaWithRedirects(initialUrl, {
  allowedDomains = null,
  maxRedirects = MAX_REDIRECTS,
  userAgent,
  referer,
  cookies,
  proxyUrl,
  timeoutMs = 20000,
  signal,
  extraHeaders = {},
}) {
  let current = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      throw new Error(`disallowed scheme: ${u.protocol}`);
    }
    if (Array.isArray(allowedDomains) && allowedDomains.length > 0) {
      if (!hostMatchesDomains(u.hostname, allowedDomains)) {
        throw new Error(`disallowed media host: ${u.hostname}`);
      }
    } else if (isPrivateOrLoopbackHost(u.hostname)) {
      throw new Error(`disallowed private media host: ${u.hostname}`);
    }
    const headers = buildMediaHeaders(current, { userAgent, referer, cookies, extra: extraHeaders });
    const res = await httpRequestOnce(current, { headers, proxyUrl, timeoutMs, signal });
    const code = res.statusCode || 0;
    const loc = res.headers.location;
    if (code >= 300 && code < 400 && loc) {
      res.resume();
      if (hop === maxRedirects) throw new Error(`stopped after ${maxRedirects} redirects`);
      current = new URL(loc, current).href;
      continue;
    }
    return { res, finalUrl: current };
  }
  throw new Error(`stopped after ${maxRedirects} redirects`);
}

function safeUnlink(p) {
  try {
    if (existsSync(p)) unlinkSync(p);
  } catch {}
}

export async function downloadFromMirrors({
  mirrors,
  destPath,
  acceptTypes = VIDEO_ACCEPT,
  maxBytes = DEFAULT_VIDEO_MAX_BYTES,
  referer = '',
  userAgent = DESKTOP_CHROME_UA,
  cookies = [],
  proxyUrl = '',
  timeoutMs = 25000,
  signal,
  allowedDomains = null,
  onProgress,
}) {
  const list = uniqueCleanUrls(mirrors);
  if (list.length === 0) throw new Error('没有可用的媒体镜像地址');

  const partPath = `${destPath}.part`;
  let lastError = null;

  for (const mirrorUrl of list) {
    if (signal?.aborted) throw new Error('aborted');
    safeUnlink(partPath);
    let host = '';
    try {
      host = new URL(mirrorUrl).hostname;
      const { res, finalUrl } = await openMediaWithRedirects(mirrorUrl, {
        allowedDomains,
        userAgent,
        referer,
        cookies,
        proxyUrl,
        timeoutMs,
        signal,
      });

      const status = res.statusCode || 0;
      if (status !== 200) {
        res.resume();
        throw new Error(`${host} answered ${status}`);
      }

      const contentType = String(res.headers['content-type'] || '');
      if (!acceptableContentType(contentType, acceptTypes)) {
        res.resume();
        throw new Error(`${host} answered content-type "${contentType}", rejected by MIME guard`);
      }

      const declaredTotal = Number(res.headers['content-length'] || 0) || 0;
      if (maxBytes > 0 && declaredTotal > maxBytes) {
        res.resume();
        throw new Error(`${host} declares ${declaredTotal} bytes, over ceiling ${maxBytes}`);
      }

      const etag = String(res.headers.etag || '');
      const lastModified = String(res.headers['last-modified'] || '');
      const validator = etag && !etag.startsWith('W/') ? etag : (lastModified || '');

      const hash = crypto.createHash('sha256');
      const ws = createWriteStream(partPath);
      let written = 0;
      let resumes = 0;

      const writeStream = (incoming) =>
        new Promise((resolve, reject) => {
          let settled = false;
          const finish = (err) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', onAbort);
            if (err) reject(err);
            else resolve();
          };
          const onAbort = () => {
            incoming.destroy(new Error('aborted'));
            finish(new Error('aborted'));
          };
          signal?.addEventListener('abort', onAbort, { once: true });

          incoming.on('data', (chunk) => {
            written += chunk.length;
            if (maxBytes > 0 && written > maxBytes) {
              incoming.destroy(new Error(`exceeded byte ceiling ${maxBytes}`));
              return;
            }
            hash.update(chunk);
            const ok = ws.write(chunk);
            if (!ok) {
              incoming.pause();
              ws.once('drain', () => incoming.resume());
            }
            if (onProgress) {
              try { onProgress({ downloaded: written, total: declaredTotal }); } catch {}
            }
          });
          incoming.on('end', () => finish());
          incoming.on('close', () => finish());
          incoming.on('error', (err) => finish(err));
        });

      try {
        try {
          await writeStream(res);
        } catch (firstErr) {
          if (signal?.aborted || !(written > 0 && declaredTotal > 0 && written < declaredTotal)) {
            throw firstErr;
          }
        }

        // Same-mirror Range + If-Range resume on truncated response
        while (declaredTotal > 0 && written < declaredTotal && resumes < MAX_RESUMES) {
          if (signal?.aborted) throw new Error('aborted');
          resumes++;
          let resumedRes = null;
          let lastResumeErr = null;
          for (let attempt = 0; attempt <= RESUME_WAITS_MS.length; attempt++) {
            try {
              const extraHeaders = { Range: `bytes=${written}-` };
              if (validator) extraHeaders['If-Range'] = validator;
              const opened = await openMediaWithRedirects(finalUrl, {
                allowedDomains,
                userAgent,
                referer,
                cookies,
                proxyUrl,
                timeoutMs,
                signal,
                extraHeaders,
              });
              const rStatus = opened.res.statusCode || 0;
              if (rStatus === 206) {
                const cr = parseContentRange(opened.res.headers['content-range']);
                if (cr && cr.start === written && (cr.total === null || cr.total === declaredTotal)) {
                  resumedRes = opened.res;
                  break;
                }
                opened.res.resume();
                throw new Error(`range mismatch: ${opened.res.headers['content-range'] || 'missing'}`);
              }
              opened.res.resume();
              if (rStatus >= 500 || rStatus === 429) {
                lastResumeErr = new Error(`${host} resume answered ${rStatus}`);
              } else {
                throw new Error(`${host} refused range resume with status ${rStatus}`);
              }
            } catch (err) {
              if (signal?.aborted) throw err;
              lastResumeErr = err;
              if (/refused range|mismatch/i.test(err.message)) throw err;
            }
            if (attempt < RESUME_WAITS_MS.length) {
              await sleepMs(RESUME_WAITS_MS[attempt], signal);
            }
          }
          if (!resumedRes) throw lastResumeErr || new Error('range resume exhausted');
          try {
            await writeStream(resumedRes);
          } catch (resumeStreamErr) {
            if (signal?.aborted || !(written > 0 && declaredTotal > 0 && written < declaredTotal && resumes < MAX_RESUMES)) {
              throw resumeStreamErr;
            }
          }
        }

        if (declaredTotal > 0 && written < declaredTotal) {
          throw new Error(`${host} truncated transfer (${written}/${declaredTotal} bytes after ${resumes} resumes)`);
        }

        await new Promise((resolve, reject) => {
          ws.end((err) => (err ? reject(err) : resolve()));
        });
      } catch (innerErr) {
        try { ws.destroy(); } catch {}
        safeUnlink(partPath);
        throw innerErr;
      }

      if (signal?.aborted) {
        safeUnlink(partPath);
        throw new Error('aborted');
      }

      safeUnlink(destPath);
      renameSync(partPath, destPath);
      return {
        bytes: written,
        sha256: hash.digest('hex'),
        contentType,
        host,
        resumes,
        filePath: destPath,
      };
    } catch (err) {
      safeUnlink(partPath);
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }

  throw lastError || new Error('所有媒体镜像均下载失败');
}

export function createDouyinTikTokClient({ cookiesFile = '', getProxyForUrl = () => '' } = {}) {
  const planCache = new Map();

  function getCachedPlan(key) {
    const hit = planCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.ts > PLAN_CACHE_TTL_MS) {
      planCache.delete(key);
      return null;
    }
    return hit.plan;
  }

  function storePlan(plan, rawUrl) {
    const entry = { plan, ts: Date.now() };
    if (plan.platform && plan.id) planCache.set(`${plan.platform}:${plan.id}`, entry);
    if (rawUrl) planCache.set(extractFirstUrl(rawUrl) || rawUrl, entry);
  }

  async function fetchPlan(rawUrl, signal) {
    const cleanUrl = extractFirstUrl(rawUrl);
    if (!cleanUrl) throw new Error('无效链接');

    const cached = getCachedPlan(cleanUrl);
    if (cached) return cached;

    const proxyUrl = getProxyForUrl ? getProxyForUrl(cleanUrl) : '';
    const expanded = await expandShortLink(cleanUrl, { proxyUrl, signal });
    const idKey = `${expanded.platform}:${expanded.itemId}`;
    const idCached = getCachedPlan(idKey);
    if (idCached) return idCached;

    let plan;
    if (expanded.platform === 'douyin') {
      const shareUrl = `https://www.iesdouyin.com/share/video/${expanded.itemId}/`;
      const res = await httpRequestOnce(shareUrl, {
        headers: {
          'User-Agent': MOBILE_SAFARI_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
        proxyUrl,
        timeoutMs: 15000,
        signal,
      });
      if ((res.statusCode || 0) >= 400) {
        res.resume();
        throw new Error(`抖音页面返回 ${res.statusCode}`);
      }
      const html = await readResponseText(res);
      plan = parseDouyinRouterData(html, expanded.itemId);
    } else {
      const res = await httpRequestOnce(expanded.finalUrl, {
        headers: {
          'User-Agent': DESKTOP_CHROME_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        proxyUrl,
        timeoutMs: 15000,
        signal,
      });
      if ((res.statusCode || 0) >= 400) {
        res.resume();
        throw new Error(`TikTok 页面返回 ${res.statusCode}`);
      }
      const html = await readResponseText(res);
      plan = parseTikTokRehydrationData(html, expanded.itemId);
    }

    plan.boundCookies = parseBoundCookies(cookiesFile, plan.platform);
    storePlan(plan, cleanUrl);
    return plan;
  }

  return {
    isSupportedUrl: isDouyinOrTikTokUrl,
    isDouyinUrl,
    async expandProfileUrl(rawUrl, signal) {
      const clean = extractFirstUrl(rawUrl);
      if (!clean || !isDouyinUrl(clean)) return null;
      const proxyUrl = getProxyForUrl ? getProxyForUrl(clean) : '';
      return expandDouyinProfileUrl(clean, { proxyUrl, signal });
    },
    primeFromRawAweme(aweme) {
      try {
        if (!aweme || !aweme.aweme_id) return false;
        const plan = normalizeDouyinItem(aweme, String(aweme.aweme_id));
        if (plan.videoStreams.length === 0 && plan.albumItems.length === 0 && plan.audioStreams.length === 0) {
          return false;
        }
        plan.boundCookies = [];
        storePlan(plan, `https://www.douyin.com/video/${plan.id}`);
        return true;
      } catch {
        return false;
      }
    },
    clearCache() {
      planCache.clear();
    },
    async getVideoInfo(rawUrl, signal) {
      const plan = await fetchPlan(rawUrl, signal);
      const formats = plan.videoStreams.map((v) => ({
        formatId: v.formatId,
        quality: v.quality,
        height: v.height || undefined,
        ext: v.ext || 'mp4',
        sourceExt: 'mp4',
        filesize: v.filesize || null,
        needsMerge: false,
      }));
      const audioFormats = plan.audioStreams.map((a) => ({
        formatId: a.formatId,
        quality: a.quality,
        ext: a.ext || 'mp3',
        sourceExt: a.ext || 'mp3',
        filesize: a.filesize || null,
      }));
      return {
        id: plan.id,
        title: plan.title,
        description: plan.description,
        thumbnail: plan.thumbnail,
        duration: plan.duration,
        uploader: plan.uploader,
        platform: plan.platform,
        engine: 'dtk-native',
        contentKind: plan.contentKind,
        imageCount: plan.imageCount,
        formats,
        audioFormats,
      };
    },
    async downloadTask(task, { destDir, fileStem, signal, onProgress, onStage } = {}) {
      if (onStage) onStage('原生无水印引擎解析中…');
      const plan = await fetchPlan(task.url, signal);
      const proxyUrl = getProxyForUrl ? getProxyForUrl(task.url) : '';
      const cookies = plan.boundCookies || parseBoundCookies(cookiesFile, plan.platform);

      // Audio-only mode
      if (task.type === 'audio' && plan.audioStreams.length > 0) {
        const chosenAudio = plan.audioStreams.find((a) => a.formatId === task.format) || plan.audioStreams[0];
        const destPath = join(destDir, `${fileStem}.${chosenAudio.ext || 'mp3'}`);
        if (onStage) onStage('原生无水印直连下载音频…');
        const res = await downloadFromMirrors({
          mirrors: chosenAudio.mirrors,
          destPath,
          acceptTypes: AUDIO_ACCEPT,
          maxBytes: DEFAULT_VIDEO_MAX_BYTES,
          referer: plan.referer,
          cookies,
          proxyUrl,
          signal,
          onProgress,
        });
        return {
          filePath: res.filePath,
          fileSize: res.bytes,
          sha256: res.sha256,
          isAlbum: false,
          fileCount: 1,
          host: res.host,
          resumes: res.resumes,
        };
      }

      // Image album (+ Live Photo clips) mode
      if (plan.contentKind === 'image_album' && plan.albumItems.length > 0) {
        const albumDir = join(destDir, fileStem);
        if (!existsSync(albumDir)) mkdirSync(albumDir, { recursive: true });
        let totalBytes = 0;
        let lastFile = albumDir;
        let doneCount = 0;
        for (let i = 0; i < plan.albumItems.length; i++) {
          const item = plan.albumItems[i];
          if (signal?.aborted) throw new Error('aborted');
          if (onStage) onStage(`下载图集 (${i + 1}/${plan.albumItems.length})…`);
          const isVideoClip = item.kind === 'live_video';
          const outName = `${String(i + 1).padStart(2, '0')}${isVideoClip ? '_live' : ''}.${item.ext}`;
          const destPath = join(albumDir, outName);
          const res = await downloadFromMirrors({
            mirrors: item.mirrors,
            destPath,
            acceptTypes: isVideoClip ? VIDEO_ACCEPT : IMAGE_ACCEPT,
            maxBytes: DEFAULT_IMAGE_MAX_BYTES,
            referer: plan.referer,
            cookies,
            proxyUrl,
            signal,
          });
          totalBytes += res.bytes;
          lastFile = res.filePath;
          doneCount++;
          if (onProgress) onProgress({ downloaded: doneCount, total: plan.albumItems.length });
        }
        return {
          filePath: doneCount === 1 ? lastFile : albumDir,
          fileSize: totalBytes,
          sha256: '',
          isAlbum: true,
          fileCount: doneCount,
          host: 'album',
          resumes: 0,
        };
      }

      // Clean video stream download
      if (plan.videoStreams.length === 0) {
        throw new Error('作品未提供可用的无水印视频流');
      }
      const chosen = plan.videoStreams.find((v) => v.formatId === task.format) || plan.videoStreams[0];
      const destPath = join(destDir, `${fileStem}.mp4`);
      if (onStage) onStage(`原生无水印直连下载 (${chosen.quality})…`);
      const res = await downloadFromMirrors({
        mirrors: chosen.mirrors,
        destPath,
        acceptTypes: VIDEO_ACCEPT,
        maxBytes: DEFAULT_VIDEO_MAX_BYTES,
        referer: plan.referer,
        cookies,
        proxyUrl,
        signal,
        onProgress,
      });
      return {
        filePath: res.filePath,
        fileSize: res.bytes || (existsSync(res.filePath) ? statSync(res.filePath).size : 0),
        sha256: res.sha256,
        isAlbum: false,
        fileCount: 1,
        host: res.host,
        resumes: res.resumes,
      };
    },
  };
}
