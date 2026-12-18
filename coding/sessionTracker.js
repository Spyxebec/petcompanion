// Pure coding session tracker — no fs, Electron, or timers.
// Tracks foreground coding sessions purely from app/category signals.

const DEFAULT_CODING_APPS = Object.freeze([
  'code.exe',
  'cursor.exe',
  'idea64.exe',
  'pycharm64.exe',
  'wt.exe',
  'wezterm.exe',
  'wezterm-gui.exe',
  'vim.exe',
  'nvim.exe',
  'sublime_text.exe',
  'windowsterminal.exe',
  'zed.exe',
  'goland64.exe',
  'webstorm64.exe',
  'clion64.exe',
  'rider64.exe',
  'devenv.exe',
]);

const DEFAULT_PAUSE_AFTER_MIN = 2;
const DEFAULT_END_AFTER_MIN = 10;

function normalizeExeName(exe) {
  if (typeof exe !== 'string') return '';
  const trimmed = exe.trim().toLowerCase();
  if (!trimmed) return '';
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

function stripExeExt(name) {
  return name.endsWith('.exe') ? name.slice(0, -4) : name;
}

/**
 * Returns true if the given process/exe name belongs to the coding app list.
 */
function isCodingApp(exe, codingApps = DEFAULT_CODING_APPS) {
  const base = normalizeExeName(exe);
  if (!base) return false;
  const stem = stripExeExt(base);
  const list = Array.isArray(codingApps) && codingApps.length > 0 ? codingApps : DEFAULT_CODING_APPS;
  for (let i = 0; i < list.length; i += 1) {
    const candidate = normalizeExeName(list[i]);
    if (!candidate) continue;
    if (base === candidate || stem === stripExeExt(candidate)) {
      return true;
    }
  }
  return false;
}

function resolveCategory(sample, codingApps) {
  if (!sample || typeof sample !== 'object') return 'other';
  const rawCat = typeof sample.category === 'string' ? sample.category.trim().toLowerCase() : '';
  if (rawCat) {
    if (rawCat === 'coding' || rawCat === 'code') return 'coding';
    return rawCat;
  }
  const exe = sample.exe ?? sample.app ?? '';
  if (isCodingApp(exe, codingApps)) return 'coding';
  return 'other';
}

function isSampleCoding(sample, codingApps) {
  return resolveCategory(sample, codingApps) === 'coding';
}

function emptyCategoryMap() {
  return {
    coding: 0,
    browser: 0,
    comms: 0,
    docs: 0,
    media: 0,
    other: 0,
  };
}

/**
 * Pure computation of coding session state across a sample stream up to `now`.
 * Pause after `pauseAfterMin` (default 2) minutes away; end after `endAfterMin` (default 10) minutes away.
 * Never retains exe names, titles, or URLs in output.
 */
function sessionState(samples = [], now = Date.now(), cfg = {}) {
  const codingApps = Array.isArray(cfg.codingApps) ? cfg.codingApps : DEFAULT_CODING_APPS;
  const pauseAfterMs = Math.max(10_000, Number(cfg.pauseAfterMin ?? DEFAULT_PAUSE_AFTER_MIN) * 60_000);
  const endAfterMs = Math.max(pauseAfterMs, Number(cfg.endAfterMin ?? DEFAULT_END_AFTER_MIN) * 60_000);
  const tailCreditMs = Math.max(0, Number(cfg.tailStepMs ?? 0));

  const ordered = (Array.isArray(samples) ? samples : [])
    .filter((s) => s && Number.isFinite(s.ts) && s.ts <= now)
    .slice()
    .sort((a, b) => a.ts - b.ts);

  let status = 'idle'; // 'idle' | 'active' | 'paused' | 'ended'
  let sessionStartTs = null;
  let pausedAt = null;
  let endedAt = null;
  let awayStartTs = null;
  let lastSample = null;
  let lastCodingTs = null;
  let lastPauseEventTs = null;
  let currentSessionWorkMs = 0;
  let workMs = 0;
  let breakMs = 0;
  let sessionsToday = 0;
  const categoryMs = emptyCategoryMap();
  const events = [];

  function recordCategoryMs(cat, ms) {
    if (ms <= 0) return;
    const key = Object.prototype.hasOwnProperty.call(categoryMs, cat) ? cat : 'other';
    categoryMs[key] += ms;
  }

  function advanceNonCodingSpan(fromTs, toTs) {
    if (status !== 'active' && status !== 'paused') return;
    if (toTs <= fromTs) return;
    if (awayStartTs === null) awayStartTs = fromTs;
    const pauseTriggerTs = awayStartTs + pauseAfterMs;
    const endTriggerTs = awayStartTs + endAfterMs;

    if (status === 'active' && toTs >= pauseTriggerTs) {
      const effectivePauseTs = Math.max(fromTs, pauseTriggerTs);
      status = 'paused';
      pausedAt = effectivePauseTs;
      lastPauseEventTs = effectivePauseTs;
      events.push({
        type: 'paused',
        ts: effectivePauseTs,
        durationMin: Math.round(currentSessionWorkMs / 60_000),
      });
    }

    if (status === 'paused') {
      const breakStart = Math.max(fromTs, pausedAt ?? awayStartTs);
      const breakEnd = Math.min(toTs, endTriggerTs);
      if (breakEnd > breakStart) {
        breakMs += breakEnd - breakStart;
      }
    }

    if (toTs >= endTriggerTs) {
      const effectiveEndTs = Math.max(fromTs, endTriggerTs);
      status = 'ended';
      endedAt = effectiveEndTs;
      events.push({
        type: 'ended',
        ts: effectiveEndTs,
        durationMin: Math.round(currentSessionWorkMs / 60_000),
      });
      awayStartTs = null;
      pausedAt = null;
    }
  }

  for (let i = 0; i < ordered.length; i += 1) {
    const sample = ordered[i];
    const sampleIsCoding = isSampleCoding(sample, codingApps);
    const sampleCat = resolveCategory(sample, codingApps);

    if (lastSample) {
      const dt = sample.ts - lastSample.ts;
      const prevCat = resolveCategory(lastSample, codingApps);
      const prevCoding = prevCat === 'coding';

      if (prevCoding && sampleIsCoding) {
        workMs += dt;
        currentSessionWorkMs += dt;
        recordCategoryMs('coding', dt);
      } else if (prevCoding && !sampleIsCoding) {
        if (dt >= endAfterMs) {
          advanceNonCodingSpan(lastSample.ts, sample.ts);
        } else {
          workMs += dt;
          currentSessionWorkMs += dt;
          recordCategoryMs('coding', dt);
        }
      } else {
        // Previous sample was non-coding.
        recordCategoryMs(prevCat, Math.min(dt, endAfterMs));
        advanceNonCodingSpan(lastSample.ts, sample.ts);
      }
    }

    if (sampleIsCoding) {
      if (status === 'idle' || status === 'ended') {
        status = 'active';
        sessionStartTs = sample.ts;
        pausedAt = null;
        endedAt = null;
        awayStartTs = null;
        currentSessionWorkMs = 0;
        sessionsToday += 1;
        events.push({ type: 'started', ts: sample.ts, durationMin: 0 });
      } else if (status === 'paused') {
        status = 'active';
        pausedAt = null;
        awayStartTs = null;
        events.push({
          type: 'resumed',
          ts: sample.ts,
          durationMin: Math.round(currentSessionWorkMs / 60_000),
        });
      } else {
        awayStartTs = null;
      }
      lastCodingTs = sample.ts;
    } else if (status === 'active' && awayStartTs === null) {
      awayStartTs = sample.ts;
    }

    lastSample = sample;
  }

  // Advance from the final sample to `now`.
  if (lastSample && now > lastSample.ts) {
    const dtNow = now - lastSample.ts;
    const lastCat = resolveCategory(lastSample, codingApps);
    if (lastCat === 'coding') {
      if (dtNow >= pauseAfterMs) {
        const credit = Math.min(tailCreditMs, pauseAfterMs);
        if (credit > 0) {
          workMs += credit;
          currentSessionWorkMs += credit;
          recordCategoryMs('coding', credit);
        }
        advanceNonCodingSpan(lastSample.ts + credit, now);
      } else {
        const credit = tailCreditMs > 0 ? Math.min(dtNow, tailCreditMs) : dtNow;
        workMs += credit;
        currentSessionWorkMs += credit;
        recordCategoryMs('coding', credit);
      }
    } else {
      recordCategoryMs(lastCat, Math.min(dtNow, endAfterMs));
      advanceNonCodingSpan(lastSample.ts, now);
    }
  }

  const minutesByCategory = {};
  for (const key of Object.keys(categoryMs)) {
    minutesByCategory[key] = Math.round(categoryMs[key] / 60_000);
  }

  const started = events.some((e) => e.type === 'started');
  const paused = status === 'paused' || lastPauseEventTs !== null && events.some((e) => e.type === 'paused');
  const ended = status === 'ended' || events.some((e) => e.type === 'ended');
  const durationMin = Math.round(currentSessionWorkMs / 60_000);

  return {
    status,
    codingActive: status === 'active',
    sessionActive: status === 'active' || status === 'paused',
    startedAt: sessionStartTs,
    pausedAt,
    endedAt,
    lastCodingTs,
    durationMin,
    workMinutes: Math.round(workMs / 60_000),
    breakMinutes: Math.round(breakMs / 60_000),
    sessionsToday,
    minutesByCategory,
    events,
    summary: {
      started,
      paused,
      ended,
      durationMin,
    },
  };
}

/**
 * Pure incremental wrapper around sessionState for single-tick updates.
 * Keeps only minimal { ts, category } pairs in memory (never exe/title).
 */
function createSessionTracker(cfg = {}) {
  let samples = [];
  let currentDayKey = null;
  let lastState = sessionState([], 0, cfg);

  function localDayKey(ts) {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  return {
    pushSample(sample, now = sample?.ts ?? Date.now()) {
      const dayKey = localDayKey(now);
      if (currentDayKey && currentDayKey !== dayKey) {
        samples = [];
      }
      currentDayKey = dayKey;
      const category = resolveCategory(sample, cfg.codingApps);
      const compactSample = {
        ts: Number.isFinite(sample?.ts) ? sample.ts : now,
        category,
      };
      samples.push(compactSample);
      // Cap in-memory samples to a single day's reasonable polling history.
      if (samples.length > 5000) {
        samples = samples.slice(-5000);
      }
      const next = sessionState(samples, now, cfg);
      const transition = {
        started: next.sessionsToday > lastState.sessionsToday,
        paused: next.status === 'paused' && lastState.status !== 'paused',
        ended: next.status === 'ended' && lastState.status !== 'ended',
        durationMin: next.durationMin,
      };
      lastState = next;
      return { state: next, events: transition };
    },
    getState(now = Date.now()) {
      lastState = sessionState(samples, now, cfg);
      return lastState;
    },
    reset() {
      samples = [];
      currentDayKey = null;
      lastState = sessionState([], 0, cfg);
    },
  };
}

module.exports = {
  DEFAULT_CODING_APPS,
  DEFAULT_PAUSE_AFTER_MIN,
  DEFAULT_END_AFTER_MIN,
  normalizeExeName,
  isCodingApp,
  sessionState,
  createSessionTracker,
};
