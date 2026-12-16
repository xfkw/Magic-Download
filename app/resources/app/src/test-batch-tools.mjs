import assert from 'node:assert/strict';
import {
  normalizeMediaKey,
  parseMultiLinkText,
  createRateLimiter,
  executeWithRetry,
  classifyFailureReason,
  aggregateReasons,
  renderFilenameTemplate,
} from './batch-tools.js';

// 1. normalizeMediaKey
assert.equal(
  normalizeMediaKey('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc&utm_source=x'),
  normalizeMediaKey('https://youtu.be/dQw4w9WgXcQ?t=10')
);
assert.equal(
  normalizeMediaKey('https://www.bilibili.com/video/BV1xx411c7mD/?spm_id_from=333.999'),
  normalizeMediaKey('https://www.bilibili.com/video/BV1xx411c7mD')
);
assert.notEqual(
  normalizeMediaKey('https://www.bilibili.com/video/BV1xx411c7mD?p=2'),
  normalizeMediaKey('https://www.bilibili.com/video/BV1xx411c7mD?p=1')
);
assert.equal(
  normalizeMediaKey('https://www.douyin.com/video/7412345678901234567'),
  'douyin:7412345678901234567'
);
assert.equal(
  normalizeMediaKey('https://x.com/user/status/1234567890?s=20'),
  'x:1234567890'
);

// 2. parseMultiLinkText
const parsed = parseMultiLinkText(`
  看看这个视频 https://youtu.be/dQw4w9WgXcQ，挺有意思
  https://www.youtube.com/watch?v=dQw4w9WgXcQ
  这行没有链接
  https://www.bilibili.com/video/BV1xx411c7mD/
`);
assert.equal(parsed.urls.length, 2);
assert.equal(parsed.duplicateCount, 1);
assert.equal(parsed.invalidLines, 1);
assert.equal(parsed.urls[0], 'https://youtu.be/dQw4w9WgXcQ');

// 3. createRateLimiter enforces min interval & serialization
{
  const limiter = createRateLimiter({ minIntervalMs: 60, maxJitterMs: 10 });
  const stamps = [];
  await Promise.all([
    limiter.acquire().then(() => stamps.push(Date.now())),
    limiter.acquire().then(() => stamps.push(Date.now())),
    limiter.acquire().then(() => stamps.push(Date.now())),
  ]);
  assert.equal(stamps.length, 3);
  assert.ok(stamps[1] - stamps[0] >= 50, `Expected >=50ms gap, got ${stamps[1] - stamps[0]}`);
  assert.ok(stamps[2] - stamps[1] >= 50, `Expected >=50ms gap, got ${stamps[2] - stamps[1]}`);
}

// 4. executeWithRetry snapshots maxRetries and applies tiered delays
{
  const cfg = { maxRetries: 2 };
  const recordedDelays = [];
  let calls = 0;
  const out = await executeWithRetry(async () => {
    calls++;
    if (calls === 1) {
      cfg.maxRetries = 0; // mutated live; must not abort snapshot!
      throw new Error('HTTP 429');
    }
    if (calls === 2) throw new Error('HTTP 503');
    return 'ok';
  }, {
    maxRetries: cfg.maxRetries,
    delaysMs: [100, 200, 500],
    sleepFn: async (ms) => { recordedDelays.push(ms); },
  });
  assert.equal(out, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(recordedDelays, [100, 200]);
}

// 5. classifyFailureReason & aggregateReasons
assert.equal(classifyFailureReason('Sign in to confirm you are not a bot'), 'cookie_required');
assert.equal(classifyFailureReason('HTTP Error 429: Too Many Requests'), 'rate_limited');
assert.equal(classifyFailureReason('Connection timed out'), 'network_timeout');
const agg = aggregateReasons([
  { status: 'completed' },
  { status: 'skipped', reason: 'already_downloaded' },
  { status: 'error', error: 'HTTP Error 429' },
]);
assert.deepEqual(agg, {
  total: 3,
  completed: 1,
  skipped: 1,
  failed: 1,
  reasons: { already_downloaded: 1, rate_limited: 1 },
});

// 6. renderFilenameTemplate
const stem = renderFilenameTemplate('{date}_{author}_{title}_{quality}_{id}', {
  date: new Date(2026, 11, 16),
  author: 'UP:Test/Creator',
  title: 'Hello <World>?',
  quality: '1080p',
  id: 'abc123',
});
assert.equal(stem, '2026-12-16_UP_Test_Creator_Hello _World___1080p_abc123');
assert.equal(renderFilenameTemplate('', { title: '', id: 'xyz' }), 'xyz [xyz]');

console.log('BATCH_TOOLS_TESTS_OK');
