// Cross-platform helpers for Magic Download (win32 + darwin).
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { dirname, join, posix as posixPath } from 'path';

export const IS_WIN = process.platform === 'win32';
export const IS_MAC = process.platform === 'darwin';

export function resolveBinaryPaths(binDir, platform = process.platform, { existsFn = existsSync } = {}) {
  const win = platform === 'win32';
  const pathImpl = win ? { join } : posixPath;
  const j = (...parts) => (win ? join(...parts) : pathImpl.join(...parts));

  const ffmpeg = j(binDir, win ? 'ffmpeg.exe' : 'ffmpeg');
  const ffprobe = j(binDir, win ? 'ffprobe.exe' : 'ffprobe');
  const aria2c = j(binDir, win ? 'aria2c.exe' : 'aria2c');
  const ytDlpOnedir = j(binDir, 'yt-dlp', win ? 'yt-dlp.exe' : 'yt-dlp');
  const ytDlpPlain = j(binDir, win ? 'yt-dlp.exe' : 'yt-dlp');
  const ytDlpMac = j(binDir, 'yt-dlp_macos');
  const ytDlpOnefile = (!win && platform === 'darwin' && existsFn(ytDlpMac)) ? ytDlpMac : ytDlpPlain;
  const nodeBin = j(binDir, win ? 'node.exe' : 'node');

  const useBundledYtDlp = existsFn(ytDlpOnedir) || existsFn(ytDlpOnefile);
  const ytDlpPath = existsFn(ytDlpOnedir)
    ? ytDlpOnedir
    : (existsFn(ytDlpOnefile) ? ytDlpOnefile : 'yt-dlp');

  return {
    ffmpeg,
    ffprobe,
    aria2c,
    ytDlpOnedir,
    ytDlpOnefile,
    ytDlpPath,
    useBundledYtDlp,
    nodeBin,
  };
}

export function buildSpawnPath(binDir, existingPath = '', platform = process.platform) {
  const delim = platform === 'win32' ? ';' : ':';
  return binDir + delim + (existingPath || '');
}

export function parseScutilProxyOutput(out) {
  const txt = String(out || '');
  if (!txt.trim()) return '';
  const readBool = (key) => new RegExp(`\\b${key}\\s*:\\s*1\\b`, 'i').test(txt);
  const readStr = (key) => {
    const m = txt.match(new RegExp(`\\b${key}\\s*:\\s*(\\S+)`, 'i'));
    return m ? m[1].trim() : '';
  };

  if (readBool('HTTPSEnable')) {
    const host = readStr('HTTPSProxy');
    const port = readStr('HTTPSPort');
    if (host && port) return `http://${host}:${port}`;
  }
  if (readBool('HTTPEnable')) {
    const host = readStr('HTTPProxy');
    const port = readStr('HTTPPort');
    if (host && port) return `http://${host}:${port}`;
  }
  if (readBool('SOCKSEnable')) {
    const host = readStr('SOCKSProxy');
    const port = readStr('SOCKSPort');
    if (host && port) return `socks5://${host}:${port}`;
  }
  return '';
}

export function killProcessTree(child, platform = process.platform) {
  if (!child) return;
  if (platform === 'win32') {
    try { child.kill('SIGKILL'); } catch {}
    if (child.pid) {
      try {
        spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } catch {}
    }
    return;
  }

  if (child.pid) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  }
  try { child.kill('SIGKILL'); } catch {}
  if (child.pid) {
    try { spawn('pkill', ['-9', '-P', String(child.pid)], { stdio: 'ignore' }); } catch {}
  }
}

export function openPathInOS(targetPath, { reveal = false, env, platform = process.platform } = {}) {
  if (!targetPath) return;
  if (platform === 'win32') {
    const args = reveal ? [`/select,${targetPath}`] : [targetPath];
    spawn('explorer', args, { env, detached: true, stdio: 'ignore', windowsHide: false }).unref();
  } else if (platform === 'darwin') {
    const args = reveal ? ['-R', targetPath] : [targetPath];
    spawn('open', args, { env, detached: true, stdio: 'ignore' }).unref();
  } else {
    const arg = reveal ? dirname(targetPath) : targetPath;
    spawn('xdg-open', [arg], { env, detached: true, stdio: 'ignore' }).unref();
  }
}

export function getBrowserDefsForPlatform(platform = process.platform, env = process.env) {
  if (platform === 'darwin') {
    const home = env.HOME || '';
    return [
      {
        name: 'Chrome',
        appName: 'Google Chrome',
        exes: [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          posixPath.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
        ],
        userData: posixPath.join(home, 'Library/Application Support/Google/Chrome'),
      },
      {
        name: 'Edge',
        appName: 'Microsoft Edge',
        exes: [
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          posixPath.join(home, 'Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'),
        ],
        userData: posixPath.join(home, 'Library/Application Support/Microsoft Edge'),
      },
    ];
  }

  if (platform === 'win32') {
    return [
      {
        name: 'Chrome',
        exes: [
          join(env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
          join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
          join(env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
        ],
        userData: join(env.LOCALAPPDATA || '', 'Google\\Chrome\\User Data'),
      },
      {
        name: 'Edge',
        exes: [
          join(env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
          join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
        ],
        userData: join(env.LOCALAPPDATA || '', 'Microsoft\\Edge\\User Data'),
      },
    ];
  }

  const home = env.HOME || '';
  return [
    {
      name: 'Chrome',
      exes: ['/usr/bin/google-chrome', '/usr/bin/chromium'],
      userData: posixPath.join(home, '.config/google-chrome'),
    },
    {
      name: 'Edge',
      exes: ['/usr/bin/microsoft-edge'],
      userData: posixPath.join(home, '.config/microsoft-edge'),
    },
  ];
}

export function getInstalledCookieBrowsers(platform = process.platform, env = process.env, { existsFn = existsSync } = {}) {
  if (platform === 'darwin') {
    const home = env.HOME || '';
    const map = {
      chrome: posixPath.join(home, 'Library/Application Support/Google/Chrome'),
      edge: posixPath.join(home, 'Library/Application Support/Microsoft Edge'),
      firefox: posixPath.join(home, 'Library/Application Support/Firefox/Profiles'),
    };
    return ['chrome', 'edge', 'firefox'].filter((b) => existsFn(map[b]));
  }
  if (platform === 'win32') {
    return ['chrome', 'edge', 'firefox'].filter((b) => {
      if (b === 'chrome') return existsFn((env.LOCALAPPDATA || '') + '/Google/Chrome/User Data');
      if (b === 'edge') return existsFn((env.LOCALAPPDATA || '') + '/Microsoft/Edge/User Data');
      if (b === 'firefox') return existsFn((env.APPDATA || '') + '/Mozilla/Firefox/Profiles');
      return false;
    });
  }
  const home = env.HOME || '';
  return ['chrome', 'edge', 'firefox'].filter((b) => {
    if (b === 'chrome') return existsFn(posixPath.join(home, '.config/google-chrome'));
    if (b === 'edge') return existsFn(posixPath.join(home, '.config/microsoft-edge'));
    if (b === 'firefox') return existsFn(posixPath.join(home, '.mozilla/firefox'));
    return false;
  });
}
