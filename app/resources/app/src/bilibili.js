// ---------- 哔哩哔哩 API 客户端（WBI 签名 + 设备指纹）----------
// 用于「批量下载」：列出某个 UP主 的全部投稿视频。
// B站 对新版接口启用了风控（412/352/-799），匿名调用需要：
//   1) 设备指纹 cookie（buvid3 / buvid4）
//   2) WBI 签名（w_rid）
//   3) 正确的 Referer
// 若用户导入过含 bilibili.com 的 cookies.txt，会一并带上（可访问会员/受限内容）。
import crypto from 'crypto';
import { existsSync, readFileSync } from 'fs';

const MIXIN_KEY_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];
const BILI_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function md5Hex(s) {
  return crypto.createHash('md5').update(s, 'utf8').digest('hex');
}

function collectSetCookies(res, jar) {
  try {
    const list = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);
    for (const line of list) {
      const first = String(line).split(';')[0];
      const i = first.indexOf('=');
      if (i > 0) jar[first.slice(0, i).trim()] = first.slice(i + 1).trim();
    }
  } catch { /* ignore */ }
}

// 从 cookies.txt（Netscape 格式）里挑出 bilibili 的 cookie
function cookiesFromFile(file) {
  const jar = {};
  try {
    if (!file || !existsSync(file)) return jar;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const p = t.split('\t');
      if (p.length >= 7 && String(p[0]).toLowerCase().includes('bilibili.com')) {
        jar[p[5]] = p[6];
      }
    }
  } catch { /* ignore */ }
  return jar;
}

export function createBilibiliClient({ cookiesFile } = {}) {
  let cache = { cookie: '', ts: 0 };
  let wbiCache = { key: '', ts: 0 };
  const listCache = new Map(); // uid -> { ts, data }
  const LIST_TTL = 5 * 60 * 1000;
  const WBI_TTL = 30 * 60 * 1000;

  async function fetchWithTimeout(url, opts = {}, timeoutMs = 4500) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      return await fetch(url, { ...opts, signal: ac.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  // B站 限流时会返回 HTML 而不是 JSON，这里统一处理并做退避重试
  async function fetchJson(url, opts, { retries = 2, baseDelay = 2200, timeoutMs = 6000 } = {}) {
    let lastErr;
    for (let i = 0; i <= retries; i++) {
      try {
        const r = await fetchWithTimeout(url, opts, timeoutMs);
        const text = await r.text();
        const t = text.trim();
        if (!t.startsWith('{')) {
          const err = new Error('RATE_LIMITED');
          err.rateLimited = true;
          throw err;
        }
        return JSON.parse(t);
      } catch (e) {
        lastErr = e;
        if (i < retries) await new Promise((res) => setTimeout(res, baseDelay * (i + 1)));
      }
    }
    throw lastErr;
  }

  async function buildCookieHeader() {
    if (cache.cookie && Date.now() - cache.ts < 30 * 60 * 1000) return cache.cookie;
    const jar = cookiesFromFile(cookiesFile);
    // 首页拿基础 cookie（b_nut 等）
    try {
      const r = await fetchWithTimeout('https://www.bilibili.com/', { headers: { 'User-Agent': BILI_UA } }, 4500);
      collectSetCookies(r, jar);
      try { await r.text(); } catch {}
    } catch { /* ignore */ }
    // 设备指纹（关键：没有它 space 接口会返回风控失败）
    try {
      const r = await fetchWithTimeout('https://api.bilibili.com/x/frontend/finger/spi', {
        headers: { 'User-Agent': BILI_UA, Referer: 'https://www.bilibili.com/' },
      }, 4500);
      const j = await r.json();
      if (j && j.code === 0 && j.data) {
        if (j.data.b_3) jar.buvid3 = j.data.b_3;
        if (j.data.b_4) jar.buvid4 = j.data.b_4;
      }
    } catch { /* ignore */ }
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    cache = { cookie, ts: Date.now() };
    return cookie;
  }

  async function getWbiKeys() {
    if (wbiCache.key && (Date.now() - wbiCache.ts < WBI_TTL)) return wbiCache.key;
    const cookie = await buildCookieHeader();
    const j = await fetchJson('https://api.bilibili.com/x/web-interface/nav', {
      headers: { 'User-Agent': BILI_UA, Referer: 'https://www.bilibili.com/', Cookie: cookie },
    }, { retries: 1, baseDelay: 800, timeoutMs: 4500 });
    const img = j?.data?.wbi_img?.img_url || '';
    const sub = j?.data?.wbi_img?.sub_url || '';
    const key = (u) => (u.split('/').pop() || '').split('.')[0];
    const imgKey = key(img), subKey = key(sub);
    if (!imgKey || !subKey) throw new Error('无法获取 B站 WBI 密钥');
    const orig = imgKey + subKey;
    const mixinKey = MIXIN_KEY_TAB.map((i) => orig[i] || '').join('').slice(0, 32);
    wbiCache = { key: mixinKey, ts: Date.now() };
    return mixinKey;
  }

  // 对参数做 WBI 签名
  function sign(params, mixinKey) {
    const wts = Math.floor(Date.now() / 1000);
    const all = { ...params, wts };
    const query = Object.keys(all)
      .sort()
      .map((k) => `${k}=${encodeURIComponent(String(all[k]).replace(/[!'()*]/g, ''))}`)
      .join('&');
    return `${query}&w_rid=${md5Hex(query + mixinKey)}`;
  }

  function parseDuration(v) {
    // B站返回的 length 形如 "12:34" 或 "1:02:03"
    if (typeof v === 'number') return v;
    if (typeof v !== 'string') return 0;
    const parts = v.split(':').map((x) => parseInt(x, 10) || 0);
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }

  function normalizeItem(v) {
    const bvid = v.bvid || v.bv_id || '';
    return {
      id: bvid,
      title: v.title || bvid,
      url: bvid ? `https://www.bilibili.com/video/${bvid}` : (v.arcurl || ''),
      duration: parseDuration(v.duration || v.length),
      cover: (v.pic || '').startsWith('//') ? 'https:' + v.pic : (v.pic || ''),
      created: v.created || v.pubdate || 0,
      author: v.author || '',
      views: v.play || 0,
    };
  }

  return {
    clearCookieCache() {
      cache = { cookie: '', ts: 0 };
      wbiCache = { key: '', ts: 0 };
      listCache.clear();
    },

    parseBvid(rawUrl) {
      try {
        const u = new URL(rawUrl);
        if (!/(^|\.)bilibili\.com$/i.test(u.hostname)) return null;
        if (/^space\.bilibili\.com$/i.test(u.hostname)) return null;
        if (/\/bangumi\/play/i.test(u.pathname)) return null;
        const m = u.pathname.match(/\/video\/(BV[0-9A-Za-z]{10})/i);
        if (!m) return null;
        const p = Math.max(1, parseInt(u.searchParams.get('p') || '1', 10) || 1);
        return { bvid: m[1], page: p };
      } catch {
        return null;
      }
    },

    async getVideoInfo(rawUrl) {
      const parsed = this.parseBvid(rawUrl);
      if (!parsed) return null;
      const { bvid, page } = parsed;
      try {
        const [cookie, mixinKey] = await Promise.all([buildCookieHeader(), getWbiKeys()]);
        const headers = {
          'User-Agent': BILI_UA,
          Referer: `https://www.bilibili.com/video/${bvid}`,
          Cookie: cookie,
        };
        const viewRes = await fetchJson(
          `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
          { headers },
          { retries: 0, timeoutMs: 4500 },
        );
        if (!viewRes || viewRes.code !== 0 || !viewRes.data) return null;
        const vdata = viewRes.data;
        const pages = Array.isArray(vdata.pages) ? vdata.pages : [];
        const targetPage = pages[page - 1] || pages[0];
        const cid = targetPage?.cid || vdata.cid;
        if (!cid) return null;

        const duration = Number(targetPage?.duration || vdata.duration || 0);
        const qs = sign({
          bvid,
          cid: String(cid),
          qn: '120',
          fnval: '4048',
          fnver: '0',
          fourk: '1',
        }, mixinKey);
        const playRes = await fetchJson(
          `https://api.bilibili.com/x/player/wbi/playurl?${qs}`,
          { headers },
          { retries: 0, timeoutMs: 4500 },
        );
        const dashVideos = playRes?.data?.dash?.video;
        if (!playRes || playRes.code !== 0 || !Array.isArray(dashVideos) || dashVideos.length === 0) {
          return null;
        }

        const dashAudios = Array.isArray(playRes.data.dash.audio)
          ? [...playRes.data.dash.audio].sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))
          : [];
        const bestAudio = dashAudios[0] || null;
        const bestAudioBw = bestAudio?.bandwidth || 128000;

        // Deduplicate by height keeping highest bandwidth (preferring AVC/HEVC over AV1 on ties)
        const byHeight = new Map();
        const codecScore = (c) => (String(c || '').startsWith('avc') ? 2 : String(c || '').startsWith('hev') || String(c || '').startsWith('hvc') ? 1 : 0);
        for (const v of dashVideos) {
          const h = Number(v.height || 0);
          if (!h) continue;
          const prev = byHeight.get(h);
          if (!prev) {
            byHeight.set(h, v);
          } else {
            const bwDiff = (v.bandwidth || 0) - (prev.bandwidth || 0);
            if (bwDiff > 0 || (bwDiff === 0 && codecScore(v.codecs) > codecScore(prev.codecs))) {
              byHeight.set(h, v);
            }
          }
        }
        const sortedHeights = [...byHeight.entries()].sort((a, b) => b[0] - a[0]);
        if (sortedHeights.length === 0) return null;

        const qualityLabel = (h) => (h >= 4320 ? '8K' : h >= 2160 ? '4K' : h >= 1440 ? '2K' : `${h}p`);
        const formats = sortedHeights.map(([h, v]) => {
          const est = duration ? Math.round((((v.bandwidth || 0) + bestAudioBw) / 8) * duration) : 0;
          return {
            formatId: `bestvideo[height<=${h}]+bestaudio/best[height<=${h}]`,
            quality: qualityLabel(h),
            height: h,
            ext: 'mp4',
            sourceExt: 'm4s',
            filesize: est || null,
            estSize: est || 0,
            needsMerge: true,
          };
        });

        const audioFormats = [];
        const seenAbr = new Set();
        for (const a of dashAudios) {
          const kbps = a.bandwidth ? Math.round(a.bandwidth / 1000) : 0;
          const label = kbps ? `${kbps}kbps` : '音频';
          if (seenAbr.has(label)) continue;
          seenAbr.add(label);
          const est = duration && a.bandwidth ? Math.round((a.bandwidth / 8) * duration) : 0;
          audioFormats.push({
            formatId: 'bestaudio/best',
            quality: label,
            ext: 'mp3',
            sourceExt: 'm4a',
            filesize: est || null,
            estSize: est || 0,
          });
          if (audioFormats.length >= 3) break;
        }
        if (audioFormats.length === 0) {
          audioFormats.push({
            formatId: 'bestaudio/best',
            quality: '最佳音质',
            ext: 'mp3',
            sourceExt: 'm4a',
            filesize: null,
            estSize: 0,
          });
        }

        const pageTitle = targetPage?.part && pages.length > 1 ? `${vdata.title} - P${page} ${targetPage.part}` : vdata.title;
        const pic = vdata.pic || '';
        return {
          id: bvid,
          title: pageTitle || bvid,
          description: (vdata.desc || '').slice(0, 500),
          thumbnail: pic.startsWith('http://') ? pic.replace('http://', 'https://') : pic,
          duration,
          uploader: vdata.owner?.name || '',
          viewCount: vdata.stat?.view || 0,
          cookieWarning: '',
          formats,
          audioFormats,
          lowQualityOnly: formats.length > 0 && formats.every((f) => (f.height || 0) <= 360),
          fastSource: 'bilibili-api',
        };
      } catch {
        return null;
      }
    },

    // 从任意 B站 URL 里解析出 UP主 uid
    parseUid(url) {
      try {
        const u = new URL(url);
        if (/space\.bilibili\.com$/i.test(u.hostname)) {
          const m = u.pathname.match(/\/(\d+)/);
          if (m) return m[1];
        }
        // 形如 https://www.bilibili.com/video/BVxxx 里没有 uid，需另查
      } catch { /* ignore */ }
      return null;
    },

    // 列出该 UP主 的投稿视频（按发布时间倒序）
    async listUserVideos(uid, limit = 50) {
      const hit = listCache.get(uid);
      if (hit && Date.now() - hit.ts < LIST_TTL && hit.data.entries.length >= limit) {
        return { ...hit.data, entries: hit.data.entries.slice(0, limit), cached: true };
      }
      const mixinKey = await getWbiKeys();
      const cookie = await buildCookieHeader();
      const pageSize = 30;
      const out = [];
      let total = 0;
      try {
        for (let pn = 1; out.length < limit && pn <= 40; pn++) {
          const qs = sign({ mid: String(uid), order: 'pubdate', pn: String(pn), ps: String(pageSize) }, mixinKey);
          const j = await fetchJson(`https://api.bilibili.com/x/space/wbi/arc/search?${qs}`, {
            headers: {
              'User-Agent': BILI_UA,
              Referer: `https://space.bilibili.com/${uid}/video`,
              Origin: 'https://space.bilibili.com',
              Cookie: cookie,
            },
          }, { retries: pn === 1 ? 2 : 0 });
          if (!j || j.code !== 0) {
            const msg = j?.message || `code ${j?.code}`;
            if (out.length === 0) {
              const err = new Error(`B站接口返回：${msg}`);
              if (j && (j.code === -412 || j.code === -799 || j.code === -352)) err.rateLimited = true;
              throw err;
            }
            break;
          }
          const vlist = j?.data?.list?.vlist || [];
          total = j?.data?.page?.count || total;
          const author = vlist[0]?.author || '';
          for (const v of vlist) {
            if (out.length >= limit) break;
            const item = normalizeItem(v);
            if (item.id) { item.author = item.author || author; out.push(item); }
          }
          if (vlist.length === 0) break;
          await new Promise((res) => setTimeout(res, 400)); // 限速，避免触发风控
        }
      } catch (e) {
        // 已有部分结果就先用着；否则往上报
        if (out.length === 0) throw e;
      }
      const data = { total, entries: out, author: out[0]?.author || '' };
      if (out.length) listCache.set(uid, { ts: Date.now(), data });
      return data;
    },
  };
}
