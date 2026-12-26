import assert from 'assert';
import http from 'http';
import crypto from 'crypto';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  extractFirstUrl,
  isPrivateOrLoopbackHost,
  canonicalizeFallbackUrl,
  isDouyinUrl,
  isTikTokUrl,
  isDouyinOrTikTokUrl,
  extractDouyinItemId,
  extractDouyinSecUid,
  extractTikTokItemId,
  normalizeNoWatermarkUrl,
  detectDouyinRiskControl,
  detectTikTokRiskControl,
  parseDouyinRouterData,
  parseTikTokRehydrationData,
  parseBoundCookies,
  expandShortLink,
  downloadFromMirrors,
  VIDEO_ACCEPT,
} from './douyin-tiktok.js';

// 1. URL detection, ID extraction & watermark normalization
const shareText = '7.46 复制打开抖音，看看【测试作者】的作品 https://v.douyin.com/abc123XY/ 很好看！';
assert.strictEqual(extractFirstUrl(shareText), 'https://v.douyin.com/abc123XY/');
assert.strictEqual(isDouyinUrl(shareText), true);
assert.strictEqual(isTikTokUrl(shareText), false);
assert.strictEqual(isDouyinOrTikTokUrl(shareText), true);
assert.strictEqual(isTikTokUrl('https://www.tiktok.com/@demo/video/7401234567890123456'), true);
assert.strictEqual(isDouyinOrTikTokUrl('https://www.youtube.com/watch?v=abc'), false);

assert.strictEqual(extractDouyinItemId('https://www.douyin.com/video/7388123456789012345'), '7388123456789012345');
assert.strictEqual(extractDouyinItemId('https://www.iesdouyin.com/share/note/7388123456789012346/?region=CN'), '7388123456789012346');
assert.strictEqual(extractDouyinItemId('https://www.douyin.com/discover?modal_id=7388123456789012347'), '7388123456789012347');
assert.strictEqual(
  extractDouyinSecUid('https://www.iesdouyin.com/share/user/MS4wLjABAAAAcZYTN1Lh6-Vuh7NAI8or05X5B_rV5PkmUqVVZjQqtWs?from_ssr=1'),
  'MS4wLjABAAAAcZYTN1Lh6-Vuh7NAI8or05X5B_rV5PkmUqVVZjQqtWs'
);
assert.strictEqual(
  extractDouyinSecUid('https://www.douyin.com/user/MS4wLjABAAAAcZYTN1Lh6-Vuh7NAI8or05X5B_rV5PkmUqVVZjQqtWs'),
  'MS4wLjABAAAAcZYTN1Lh6-Vuh7NAI8or05X5B_rV5PkmUqVVZjQqtWs'
);
assert.strictEqual(extractDouyinSecUid('https://www.douyin.com/video/7388123456789012345'), '');
assert.strictEqual(extractTikTokItemId('https://www.tiktok.com/@user/video/7401234567890123456'), '7401234567890123456');
assert.strictEqual(extractTikTokItemId('https://www.tiktok.com/@user/photo/7401234567890123457'), '7401234567890123457');

assert.strictEqual(
  normalizeNoWatermarkUrl('https://aweme.snssdk.com/aweme/v1/playwm/?video_id=v0300&watermark=1'),
  'https://aweme.snssdk.com/aweme/v1/play/?video_id=v0300&watermark=0'
);

// 1b. Private/loopback guard & canonical fallback URL
assert.strictEqual(isPrivateOrLoopbackHost('127.0.0.1'), true);
assert.strictEqual(isPrivateOrLoopbackHost('192.168.1.10'), true);
assert.strictEqual(isPrivateOrLoopbackHost('10.0.0.1'), true);
assert.strictEqual(isPrivateOrLoopbackHost('169.254.169.254'), true);
assert.strictEqual(isPrivateOrLoopbackHost('localhost'), true);
assert.strictEqual(isPrivateOrLoopbackHost('::1'), true);
assert.strictEqual(isPrivateOrLoopbackHost('tlhzpf7css3qz.v1d.pkoplink.com'), false);
assert.strictEqual(isPrivateOrLoopbackHost('v3-web.douyinvod.com'), false);
assert.strictEqual(
  canonicalizeFallbackUrl('https://www.douyin.com/jingxuan?modal_id=7706109260941233418'),
  'https://www.douyin.com/video/7706109260941233418'
);

// 2. Risk-control classifier
assert.strictEqual(detectDouyinRiskControl({ status_code: 2154 }), 'status_code:2154');
assert.strictEqual(detectDouyinRiskControl({ verify_center_decision_conf: '{}' }), 'verify_center');
assert.strictEqual(detectDouyinRiskControl({ aweme_detail: null }), 'empty:aweme_detail');
assert.strictEqual(detectDouyinRiskControl({ status_code: 0, aweme_detail: { aweme_id: '1' } }), null);

assert.strictEqual(detectTikTokRiskControl({ statusCode: 10204 }), 'statusCode:10204');
assert.strictEqual(detectTikTokRiskControl({ itemInfo: { itemStruct: null } }), 'empty:itemInfo.itemStruct');
assert.strictEqual(detectTikTokRiskControl({ statusCode: 0, itemInfo: { itemStruct: { id: '1' } } }), null);

// 3. Parse Douyin _ROUTER_DATA (video + bit_rate gears)
const dyHtml = `<html><head></head><body><script>window._ROUTER_DATA = ${JSON.stringify({
  loaderData: {
    'video_(id)/page': {
      videoInfoRes: {
        item_list: [{
          aweme_id: '7388000111222333444',
          desc: '测试无水印抖音视频',
          author: { nickname: '演示作者', unique_id: 'demo' },
          video: {
            width: 1080,
            height: 1920,
            duration: 15200,
            cover: { url_list: ['https://p3-pc-sign.douyinpic.com/cover.jpg'] },
            play_addr: { url_list: ['https://aweme.snssdk.com/aweme/v1/playwm/?video_id=v1&watermark=1'], width: 720, height: 1280, data_size: 123456 },
            bit_rate: [
              {
                bit_rate: 2200000,
                play_addr: { url_list: ['https://v3-web.douyinvod.com/1080p.mp4'], width: 1080, height: 1920, data_size: 456789 },
              },
            ],
          },
          music: { play_url: { url_list: ['https://sf3-cdn-tos.douyinstatic.com/audio.mp3'] } },
        }],
      },
    },
  },
})};</script></body></html>`;

const dyItem = parseDouyinRouterData(dyHtml);
assert.strictEqual(dyItem.platform, 'douyin');
assert.strictEqual(dyItem.id, '7388000111222333444');
assert.strictEqual(dyItem.contentKind, 'video');
assert.strictEqual(dyItem.videoStreams[0].quality, '1080p');
assert.strictEqual(dyItem.videoStreams[0].mirrors[0], 'https://v3-web.douyinvod.com/1080p.mp4');
assert.strictEqual(dyItem.videoStreams[1].mirrors[0], 'https://aweme.snssdk.com/aweme/v1/play/?video_id=v1&watermark=0');
assert.strictEqual(dyItem.audioStreams.length, 1);

// 3b. Parse Douyin album + Live Photo clip
const dyAlbumHtml = `<html><script>window._ROUTER_DATA = ${JSON.stringify({
  loaderData: {
    page: {
      aweme_detail: {
        aweme_id: '7388000111222333555',
        desc: '测试实况图集',
        images: [
          { url_list: ['https://p3.douyinpic.com/1.webp'], video: { play_addr: { url_list: ['https://v3.douyinvod.com/live1.mp4'] } } },
          { url_list: ['https://p3.douyinpic.com/2.jpg'] },
        ],
      },
    },
  },
})};</script></html>`;
const dyAlbum = parseDouyinRouterData(dyAlbumHtml);
assert.strictEqual(dyAlbum.contentKind, 'image_album');
assert.strictEqual(dyAlbum.imageCount, 2);
assert.strictEqual(dyAlbum.albumItems.length, 3);
assert.strictEqual(dyAlbum.albumItems[1].kind, 'live_video');

// 3c. Parse TikTok __UNIVERSAL_DATA_FOR_REHYDRATION__
const ttHtml = `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
  __DEFAULT_SCOPE__: {
    'webapp.video-detail': {
      statusCode: 0,
      itemInfo: {
        itemStruct: {
          id: '7401234567890123456',
          desc: 'TikTok Clean Stream Test',
          author: { nickname: 'TT Author', uniqueId: 'tt_author' },
          video: {
            width: 1080,
            height: 1920,
            duration: 21,
            cover: 'https://p16-sign.tiktokcdn.com/cover.jpeg',
            playAddr: 'https://v16-webapp.tiktok.com/clean.mp4',
            bitrateInfo: [
              { Bitrate: 1500000, PlayAddr: { Width: 1080, Height: 1920, DataSize: 999999, UrlList: ['https://v16.tiktokcdn.com/1080.mp4'] } },
            ],
          },
          music: { playUrl: 'https://sf16.tiktokcdn.com/song.mp3' },
        },
      },
    },
  },
})}</script></html>`;
const ttItem = parseTikTokRehydrationData(ttHtml);
assert.strictEqual(ttItem.platform, 'tiktok');
assert.strictEqual(ttItem.videoStreams[0].quality, '1080p');
assert.strictEqual(ttItem.videoStreams[0].mirrors[0], 'https://v16.tiktokcdn.com/1080.mp4');
assert.strictEqual(ttItem.audioStreams.length, 1);

// 4. Bound-cookie policy
const tmpDir = mkdtempSync(join(tmpdir(), 'dtk-test-'));
try {
  const jarPath = join(tmpDir, 'cookies.txt');
  writeFileSync(jarPath, [
    '# Netscape HTTP Cookie File',
    '.tiktok.com\tTRUE\t/\tTRUE\t9999999999\tsessionid\tsecret_login_token',
    '.tiktok.com\tTRUE\t/\tTRUE\t9999999999\ttt_chain_token\tbound_anon_token',
    '.douyin.com\tTRUE\t/\tTRUE\t9999999999\tsessionid\tdouyin_secret',
  ].join('\n'), 'utf8');

  const ttCookies = parseBoundCookies(jarPath, 'tiktok');
  assert.deepStrictEqual(ttCookies, [{ name: 'tt_chain_token', value: 'bound_anon_token', domain: 'tiktok.com' }]);
  assert.deepStrictEqual(parseBoundCookies(jarPath, 'douyin'), []);

  // 5. Mock HTTP server: short-link expansion + mirror failover + MIME guard + Range/If-Range resume
  const payload = Buffer.alloc(64 * 1024);
  for (let i = 0; i < payload.length; i++) payload[i] = i % 251;
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');
  let mirror2Calls = 0;

  const server = http.createServer((req, res) => {
    if (req.url === '/hop1') {
      res.writeHead(302, { Location: '/hop2' });
      res.end();
      return;
    }
    if (req.url === '/hop2') {
      res.writeHead(302, { Location: 'https://www.douyin.com/video/7388123456789012345' });
      res.end();
      return;
    }
    if (req.url === '/loop') {
      res.writeHead(302, { Location: '/loop' });
      res.end();
      return;
    }
    if (req.url === '/evil') {
      res.writeHead(302, { Location: 'https://evil.example.org/video/1234567' });
      res.end();
      return;
    }
    if (req.url === '/bad-mime') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html>captcha</html>');
      return;
    }
    if (req.url === '/good-cut') {
      mirror2Calls++;
      if (!req.headers.range) {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': String(payload.length),
          ETag: '"test-etag-1"',
        });
        res.write(payload.subarray(0, 20000));
        setTimeout(() => res.destroy(), 15);
        return;
      }
      assert.strictEqual(req.headers['if-range'], '"test-etag-1"');
      const m = String(req.headers.range).match(/^bytes=(\d+)-$/);
      const offset = m ? Number(m[1]) : 0;
      const slice = payload.subarray(offset);
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes ${offset}-${payload.length - 1}/${payload.length}`,
        'Content-Length': String(slice.length),
        ETag: '"test-etag-1"',
      });
      res.end(slice);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 5a. 2-hop valid redirect
    const expanded = await expandShortLink(`${base}/hop1`, { allowedDomains: ['127.0.0.1', 'douyin.com'] });
    assert.strictEqual(expanded.platform, 'douyin');
    assert.strictEqual(expanded.itemId, '7388123456789012345');

    // 5b. Loop guard
    await assert.rejects(
      () => expandShortLink(`${base}/loop`, { allowedDomains: ['127.0.0.1'] }),
      /循环/
    );

    // 5c. Off-allowlist redirect guard
    await assert.rejects(
      () => expandShortLink(`${base}/evil`, { allowedDomains: ['127.0.0.1', 'douyin.com'] }),
      /允许列表/
    );

    // 5d. Mirror failover (MIME guard rejects /bad-mime) + Range/If-Range resume on /good-cut + atomic rename
    const destPath = join(tmpDir, 'out.mp4');
    const dlRes = await downloadFromMirrors({
      mirrors: [`${base}/bad-mime`, `${base}/good-cut`],
      destPath,
      acceptTypes: VIDEO_ACCEPT,
      allowedDomains: ['127.0.0.1'],
    });
    assert.strictEqual(dlRes.bytes, payload.length);
    assert.strictEqual(dlRes.sha256, expectedSha);
    assert.strictEqual(dlRes.resumes, 1);
    assert.strictEqual(mirror2Calls, 2);
    assert.strictEqual(existsSync(destPath), true);
    assert.strictEqual(existsSync(`${destPath}.part`), false);
    assert.deepStrictEqual(readFileSync(destPath), payload);
  } finally {
    server.close();
  }

  console.log('DOUYIN_TIKTOK_TESTS_OK');
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
