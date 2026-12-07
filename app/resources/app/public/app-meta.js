// Magic Download 集中式应用元数据（版本号、作者、GitHub 链接与版权声明单一数据源）
(function (root) {
  'use strict';

  const REPO_URL = 'https://github.com/xfkw/Magic-Download';
  const DETECTED_PLATFORM = (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent || ''))
    ? 'macOS'
    : 'Windows';

  const meta = Object.freeze({
    appName: 'Magic Download',
    version: 'v1.49',
    versionRaw: '1.49',
    platform: DETECTED_PLATFORM,
    languagesDisplay: '简体中文 / English / 日本語 / 한국어',
    updateChannel: 'GitHub Releases',
    copyright: '© 2026 Magic Download. All Rights Reserved.',
    author: Object.freeze({
      name: '叮咚哥',
      githubHandle: 'xfkw',
      githubUrl: 'https://github.com/xfkw',
    }),
    project: Object.freeze({
      name: 'Magic Download',
      platform: 'GitHub',
      repoUrl: REPO_URL,
      issuesUrl: `${REPO_URL}/issues`,
      releasesUrl: `${REPO_URL}/releases`,
    }),
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = meta;
  }
  root.ddAppMeta = meta;
})(typeof window !== 'undefined' ? window : globalThis);
