import http from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decryptCookiePayload, safeTokenEquals } from './crypto-helper.mjs';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST || '0.0.0.0';
const SYNC_TOKEN = (process.env.SYNC_TOKEN || '').trim();
const DATA_DIR = resolve(process.env.DATA_DIR || './data');
const MAX_BODY_BYTES = 512 * 1024;
const AUTH_WINDOW_MS = 60_000;
const AUTH_MAX_FAILS = 30;

if (!SYNC_TOKEN || SYNC_TOKEN.length < 12) {
  console.error('[cookie-sync] ERROR: SYNC_TOKEN env var is required (at least 12 characters).');
  process.exit(1);
}

mkdirSync(DATA_DIR, { recursive: true });
const VAULT_FILE = join(DATA_DIR, 'cookie-vault.json');

const authFailures = new Map();

function loadVault() {
  if (!existsSync(VAULT_FILE)) return null;
  try {
    const raw = JSON.parse(readFileSync(VAULT_FILE, 'utf8'));
    if (raw && raw.iv && raw.data && raw.version) return raw;
  } catch (err) {
    console.error('[cookie-sync] Failed to read vault:', err.message);
  }
  return null;
}

function saveVaultAtomic(record) {
  const tmpFile = `${VAULT_FILE}.tmp.${process.pid}`;
  writeFileSync(tmpFile, JSON.stringify(record, null, 2), 'utf8');
  renameSync(tmpFile, VAULT_FILE);
}

function json(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolveP, rejectP) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectP(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolveP(text ? JSON.parse(text) : {});
      } catch {
        rejectP(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', rejectP);
  });
}

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const entry = authFailures.get(ip);
  if (!entry) return false;
  if (now - entry.start > AUTH_WINDOW_MS) {
    authFailures.delete(ip);
    return false;
  }
  return entry.count >= AUTH_MAX_FAILS;
}

function recordAuthFailure(ip) {
  const now = Date.now();
  const entry = authFailures.get(ip);
  if (!entry || now - entry.start > AUTH_WINDOW_MS) {
    authFailures.set(ip, { start: now, count: 1 });
  } else {
    entry.count += 1;
  }
}

function verifyRequestToken(req, res) {
  const ip = clientIp(req);
  if (isRateLimited(ip)) {
    json(res, 429, { ok: false, error: 'Too many failed auth attempts' });
    return false;
  }
  const provided = req.headers['x-sync-token'];
  if (!safeTokenEquals(provided, SYNC_TOKEN)) {
    recordAuthFailure(ip);
    json(res, 401, { ok: false, error: 'Unauthorized' });
    return false;
  }
  authFailures.delete(ip);
  return true;
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const path = urlObj.pathname;

  if (req.method === 'GET' && path === '/api/health') {
    const vault = loadVault();
    return json(res, 200, {
      ok: true,
      service: 'magic-download-cookie-sync',
      version: 1,
      hasCookie: Boolean(vault),
      updatedAt: vault?.updatedAt || null,
    });
  }

  if (path === '/api/cookies' && req.method === 'GET') {
    if (!verifyRequestToken(req, res)) return;
    const vault = loadVault();
    if (!vault) {
      return json(res, 404, { ok: false, error: 'No cookies stored yet' });
    }
    const inm = String(req.headers['if-none-match'] || '').replace(/^"|"$/g, '').trim();
    if (inm && inm === vault.version) {
      res.writeHead(304, { ETag: `"${vault.version}"`, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    console.log(`[cookie-sync] GET /api/cookies -> 200 (version=${vault.version.slice(0, 12)})`);
    return json(res, 200, vault, { ETag: `"${vault.version}"` });
  }

  if (path === '/api/cookies' && req.method === 'POST') {
    if (!verifyRequestToken(req, res)) return;
    try {
      const body = await readJsonBody(req);
      if (body.encrypted !== true || body.alg !== 'AES-256-GCM' || !body.iv || !body.data) {
        return json(res, 400, { ok: false, error: 'Encrypted AES-256-GCM envelope required' });
      }
      const plain = decryptCookiePayload(body, SYNC_TOKEN);
      if (!plain.trim()) {
        return json(res, 400, { ok: false, error: 'Cookie payload is empty' });
      }
      const version = createHash('sha256').update(plain, 'utf8').digest('hex');
      const updatedAt = Date.now();
      const source = body.source === 'android' ? 'android' : 'desktop';
      const record = {
        ok: true,
        version,
        updatedAt,
        source,
        encrypted: true,
        alg: 'AES-256-GCM',
        iv: String(body.iv),
        data: String(body.data),
      };
      saveVaultAtomic(record);
      console.log(`[cookie-sync] POST /api/cookies <- ${source} stored (version=${version.slice(0, 12)})`);
      return json(res, 200, { ok: true, version, updatedAt }, { ETag: `"${version}"` });
    } catch (err) {
      const code = err.statusCode || 400;
      return json(res, code, { ok: false, error: err.message || 'Bad request' });
    }
  }

  return json(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : PORT;
  console.log(`[cookie-sync] Listening on http://${HOST}:${actualPort} (data: ${DATA_DIR})`);
});
