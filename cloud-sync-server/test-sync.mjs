import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decryptCookiePayload, encryptCookiePayload } from './crypto-helper.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOKEN = 'test-token-123456';

// 1. Deterministic cross-platform AES-256-GCM vector for Android unit test
const fixedIv = Buffer.alloc(12, 0);
const vectorPlain = '# Netscape\n.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSID\tabc';
const vectorEnv = encryptCookiePayload(vectorPlain, TOKEN, fixedIv);
assert.equal(decryptCookiePayload(vectorEnv, TOKEN), vectorPlain);
console.log('CROSS_PLATFORM_VECTOR_IV=' + vectorEnv.iv);
console.log('CROSS_PLATFORM_VECTOR_DATA=' + vectorEnv.data);

// 2. Live HTTP server integration test
const dataDir = mkdtempSync(join(tmpdir(), 'magic-sync-test-'));
const child = spawn(process.execPath, [join(HERE, 'server.mjs')], {
  env: { ...process.env, PORT: '0', HOST: '127.0.0.1', SYNC_TOKEN: TOKEN, DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  const baseUrl = await new Promise((resolveP, rejectP) => {
    let out = '';
    const timer = setTimeout(() => rejectP(new Error('Server start timeout: ' + out)), 8000);
    child.stdout.on('data', (d) => {
      out += d.toString();
      const m = out.match(/Listening on (http:\/\/127\.0\.0\.1:\d+)/);
      if (m) {
        clearTimeout(timer);
        resolveP(m[1]);
      }
    });
    child.stderr.on('data', (d) => { out += d.toString(); });
  });

  // Health check
  const hRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(hRes.status, 200);
  const hJson = await hRes.json();
  assert.equal(hJson.ok, true);
  assert.equal(hJson.hasCookie, false);

  // Bad token -> 401
  const badRes = await fetch(`${baseUrl}/api/cookies`, { headers: { 'X-Sync-Token': 'wrong-token-123' } });
  assert.equal(badRes.status, 401);

  // Encrypted POST
  const sampleCookies = '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1900000000\t__Secure-1PSID\ttest_val_999\n';
  const enc = encryptCookiePayload(sampleCookies, TOKEN);
  const pRes = await fetch(`${baseUrl}/api/cookies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sync-Token': TOKEN },
    body: JSON.stringify({ ...enc, source: 'desktop' }),
  });
  assert.equal(pRes.status, 200);
  const pJson = await pRes.json();
  assert.equal(pJson.ok, true);
  assert.ok(pJson.version);

  // GET 200 + decrypt round-trip
  const gRes = await fetch(`${baseUrl}/api/cookies`, { headers: { 'X-Sync-Token': TOKEN } });
  assert.equal(gRes.status, 200);
  const gJson = await gRes.json();
  assert.equal(gJson.version, pJson.version);
  assert.equal(decryptCookiePayload(gJson, TOKEN), sampleCookies);

  // GET If-None-Match -> 304
  const notModRes = await fetch(`${baseUrl}/api/cookies`, {
    headers: { 'X-Sync-Token': TOKEN, 'If-None-Match': `"${pJson.version}"` },
  });
  assert.equal(notModRes.status, 304);

  console.log('CLOUD_SYNC_SERVER_TESTS_OK');
} finally {
  child.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
