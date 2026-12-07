// Shared speed smoothing & ETA calculation for video and generic downloads.

export function formatEtaSeconds(sec) {
  if (!sec || !Number.isFinite(sec) || sec < 0) return '';
  const rounded = Math.round(sec);
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function createSpeedTracker({
  alpha = 0.30,
  windowMs = 3000,
  reportedTtlMs = 2200,
  zeroHoldMs = 2500,
  etaAlpha = 0.35,
} = {}) {
  let smoothed = 0;
  let lastReportedAt = 0;
  let lastReportedRaw = 0;
  let lastPositiveAt = 0;
  let diskSamples = [];
  let smoothedEtaSec = 0;

  function applySample(rawBps, now, { isDisk = false } = {}) {
    let bps = Number(rawBps);
    if (!Number.isFinite(bps) || bps < 0) bps = 0;

    if (bps > 0) {
      if (isDisk && smoothed > 0) {
        // Clamp sudden OS flush bursts so disk polling never creates giant spikes.
        bps = Math.min(bps, Math.max(smoothed * 2.5, 512 * 1024));
      }
      if (smoothed <= 0) {
        // Fast-start from zero instead of ramping slowly from 0 B/s.
        smoothed = bps;
      } else {
        smoothed = alpha * bps + (1 - alpha) * smoothed;
      }
      lastPositiveAt = now;
    } else if (smoothed > 0) {
      if (lastPositiveAt > 0 && (now - lastPositiveAt) < zeroHoldMs) {
        smoothed *= 0.85;
        if (smoothed < 1024) smoothed = 0;
      } else {
        smoothed = 0;
      }
    }

    return Math.round(smoothed);
  }

  function recordReported(rawBps, now = Date.now()) {
    lastReportedAt = now;
    const clean = Number(rawBps);
    lastReportedRaw = Number.isFinite(clean) && clean > 0 ? clean : 0;
    return applySample(lastReportedRaw, now, { isDisk: false });
  }

  function recordDiskBytes(totalBytes, now = Date.now()) {
    const bytes = Math.max(0, Number(totalBytes) || 0);
    if (diskSamples.length && bytes < diskSamples[diskSamples.length - 1].bytes) {
      // New stream or restarted file
      diskSamples = [];
    }
    diskSamples.push({ time: now, bytes });

    const cutoff = now - windowMs;
    while (diskSamples.length > 2 && diskSamples[1].time <= cutoff) {
      diskSamples.shift();
    }
    if (diskSamples.length > 1 && diskSamples[0].time < cutoff - windowMs) {
      diskSamples.shift();
    }

    let diskSpeed = 0;
    if (diskSamples.length >= 2) {
      const first = diskSamples[0];
      const dt = (now - first.time) / 1000;
      if (dt >= 0.35 && bytes >= first.bytes) {
        diskSpeed = (bytes - first.bytes) / dt;
      }
    }

    // Stdout progress stays authoritative while fresh; only fall back to disk delta when silent.
    if (lastReportedAt === 0 || (now - lastReportedAt) > reportedTtlMs) {
      applySample(diskSpeed, now, { isDisk: true });
    }

    return Math.round(smoothed);
  }

  function getSpeed(now = Date.now()) {
    if (smoothed > 0 && lastPositiveAt > 0 && (now - lastPositiveAt) >= zeroHoldMs) {
      if (lastReportedAt === 0 || (now - lastReportedAt) > zeroHoldMs) {
        smoothed = 0;
      }
    }
    return Math.round(smoothed);
  }

  function computeEta(remainingBytes, now = Date.now()) {
    const spd = getSpeed(now);
    const rem = Number(remainingBytes);
    if (!Number.isFinite(rem) || rem <= 0 || spd <= 0) {
      smoothedEtaSec = 0;
      return '';
    }
    const rawSec = rem / spd;
    if (!Number.isFinite(rawSec) || rawSec > 86400 * 7) return '';
    if (smoothedEtaSec <= 0) {
      smoothedEtaSec = rawSec;
    } else {
      smoothedEtaSec = etaAlpha * rawSec + (1 - etaAlpha) * smoothedEtaSec;
    }
    return formatEtaSeconds(Math.max(1, Math.round(smoothedEtaSec)));
  }

  function resetDiskWindow() {
    diskSamples = [];
  }

  function reset() {
    smoothed = 0;
    lastReportedAt = 0;
    lastReportedRaw = 0;
    lastPositiveAt = 0;
    diskSamples = [];
    smoothedEtaSec = 0;
  }

  return {
    recordReported,
    recordDiskBytes,
    getSpeed,
    computeEta,
    resetDiskWindow,
    reset,
  };
}
