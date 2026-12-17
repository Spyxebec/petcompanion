const DEFAULT_COOLDOWNS_MS = {
  long_focus: 60 * 60 * 1000,
  focus_ended: 30 * 60 * 1000,
  switch_storm: 30 * 60 * 1000,
  social_during_work: 45 * 60 * 1000,
  late_media: 45 * 60 * 1000,
  returned_to_work: 30 * 60 * 1000,
  long_idle: 30 * 60 * 1000,
  game_ended: 30 * 60 * 1000,
};

const VERBOSITY_MULT = {
  rare: 0.5,
  normal: 1,
  chatty: 1.6,
};

const COMMENT_THRESHOLD = 0.55;
const ONE_HOUR_MS = 60 * 60 * 1000;
const TEN_MIN_MS = 10 * 60 * 1000;

function parseHhMmToMinutes(str, fallbackMinutes) {
  if (typeof str !== 'string') return fallbackMinutes;
  const m = str.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallbackMinutes;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallbackMinutes;
  return hh * 60 + mm;
}

function isWithinQuietHours(quietHours, date = new Date()) {
  if (!quietHours || quietHours.enabled !== true) return false;
  const startMin = parseHhMmToMinutes(quietHours.start, 23 * 60);
  const endMin = parseHhMmToMinutes(quietHours.end, 8 * 60);
  const curMin = date.getHours() * 60 + date.getMinutes();
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  // Overnight wrap (e.g. 23:00 -> 08:00)
  return curMin >= startMin || curMin < endMin;
}

function getLocalMidnightMs(now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function normalizeActivityBudget(budgetState, now = Date.now()) {
  const todayStart = getLocalMidnightMs(now);
  const cur = budgetState && typeof budgetState === 'object' ? budgetState : {};
  const isNewDay = cur.dayStart !== todayStart;
  const recentTimestamps = Array.isArray(cur.recentTimestamps)
    ? cur.recentTimestamps.filter((t) => typeof t === 'number' && now - t < ONE_HOUR_MS)
    : [];

  return {
    dayStart: todayStart,
    countToday: isNewDay ? 0 : Math.max(0, Number(cur.countToday) || 0),
    recentTimestamps,
    lastByType: cur.lastByType && typeof cur.lastByType === 'object' ? { ...cur.lastByType } : {},
    lastCommentEventType: cur.lastCommentEventType || null,
  };
}

function shouldComment(event, ctx = {}) {
  const now = typeof ctx.now === 'number' ? ctx.now : Date.now();
  if (!event || typeof event !== 'object') {
    return { allowed: false, reason: 'invalid_event', score: 0 };
  }

  // Hard suppresses (Constraint 5)
  if (ctx.enabled !== true) return { allowed: false, reason: 'disabled', score: 0 };
  if (ctx.dnd) return { allowed: false, reason: 'dnd', score: 0 };
  if (ctx.quietHoursActive) return { allowed: false, reason: 'quiet_hours', score: 0 };
  if (ctx.isMeeting) return { allowed: false, reason: 'meeting', score: 0 };
  if (ctx.isFullscreen) return { allowed: false, reason: 'fullscreen', score: 0 };
  if (ctx.isScreenSharing) return { allowed: false, reason: 'screen_sharing', score: 0 };
  if (ctx.windowHidden) return { allowed: false, reason: 'window_hidden', score: 0 };
  if (typeof ctx.batteryPct === 'number' && ctx.batteryPct < 20) {
    return { allowed: false, reason: 'low_battery', score: 0 };
  }

  if (!event.category || event.category === 'unknown') {
    return { allowed: false, reason: 'unknown_category', score: 0 };
  }

  // Muted categories
  const mutedUntil = ctx.mutedCategories?.[event.category];
  if (typeof mutedUntil === 'number' && mutedUntil > now) {
    return { allowed: false, reason: 'muted_category', score: 0 };
  }

  // Excluded apps
  if (ctx.currentApp && Array.isArray(ctx.excludedApps)) {
    const appLower = String(ctx.currentApp).toLowerCase().replace(/\.exe$/i, '');
    const isExcluded = ctx.excludedApps.some(
      (a) => String(a).toLowerCase().replace(/\.exe$/i, '') === appLower
    );
    if (isExcluded) {
      return { allowed: false, reason: 'excluded_app', score: 0 };
    }
  }

  // Normalize budget
  const budget = normalizeActivityBudget(ctx.budgetState, now);
  const limits = {
    per10min: ctx.budgetLimits?.per10min ?? 1,
    perHour: ctx.budgetLimits?.perHour ?? 4,
    perDay: ctx.budgetLimits?.perDay ?? 12,
  };

  // Per-type cooldown
  const cooldownMs = ctx.cooldownsMs?.[event.type] ?? DEFAULT_COOLDOWNS_MS[event.type] ?? 30 * 60 * 1000;
  const lastTypeAt = budget.lastByType[event.type];
  if (typeof lastTypeAt === 'number' && now - lastTypeAt < cooldownMs) {
    return { allowed: false, reason: 'type_cooldown', score: 0 };
  }

  // Sub-budget checks (1 per 10m, 4 per hr, 12 per day)
  const count10m = budget.recentTimestamps.filter((t) => now - t < TEN_MIN_MS).length;
  if (count10m >= limits.per10min) {
    return { allowed: false, reason: 'budget_10m', score: 0 };
  }
  if (budget.recentTimestamps.length >= limits.perHour) {
    return { allowed: false, reason: 'budget_hour', score: 0 };
  }
  if (budget.countToday >= limits.perDay) {
    return { allowed: false, reason: 'budget_day', score: 0 };
  }

  // Score calculation
  let score = Number.isFinite(event.salience) ? event.salience : 0.5;
  if (budget.lastCommentEventType && budget.lastCommentEventType === event.type) {
    score *= 0.4; // novelty decay
  }
  const verbosityMult = VERBOSITY_MULT[ctx.verbosity] ?? VERBOSITY_MULT.normal;
  score *= verbosityMult;

  if (ctx.timePeriod === 'late_night') {
    score *= 0.6;
  }

  score = Math.round(score * 1000) / 1000;
  if (score < COMMENT_THRESHOLD) {
    return { allowed: false, reason: 'below_threshold', score };
  }

  return { allowed: true, reason: 'approved', score };
}

function recordCommentResult(budgetState, event, { now = Date.now(), skipped = false } = {}) {
  const next = normalizeActivityBudget(budgetState, now);
  if (skipped || !event || !event.type) {
    // On SKIP, do NOT consume cooldown or budget
    return next;
  }
  next.lastByType[event.type] = now;
  next.lastCommentEventType = event.type;
  next.recentTimestamps.push(now);
  next.countToday += 1;
  return next;
}

function postProcessActivityReply(rawReply, { titleSnippet = null } = {}) {
  if (typeof rawReply !== 'string') {
    return { skip: true, rejectedReason: 'empty', text: '' };
  }
  let text = rawReply.trim();
  if (!text) {
    return { skip: true, rejectedReason: 'empty', text: '' };
  }

  // Strip markdown formatting
  text = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^#+\s+/gm, '')
    .replace(/^[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text || /^SKIP$/i.test(text)) {
    return { skip: true, rejectedReason: 'model_skip', text: '' };
  }

  // Reject email or URL leakage
  if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(text)) {
    return { skip: true, rejectedReason: 'email_leak', text: '' };
  }
  if (/https?:\/\/|www\./i.test(text)) {
    return { skip: true, rejectedReason: 'url_leak', text: '' };
  }
  if (typeof titleSnippet === 'string' && titleSnippet.trim().length >= 4) {
    const snippetLower = titleSnippet.trim().toLowerCase();
    if (text.toLowerCase().includes(snippetLower)) {
      return { skip: true, rejectedReason: 'title_leak', text: '' };
    }
  }

  if (text.length > 80) {
    const slice = text.slice(0, 80);
    const lastSpace = slice.lastIndexOf(' ');
    text = (lastSpace > 45 ? slice.slice(0, lastSpace) : slice).trim();
  }

  return { skip: false, rejectedReason: null, text };
}

module.exports = {
  DEFAULT_COOLDOWNS_MS,
  VERBOSITY_MULT,
  COMMENT_THRESHOLD,
  isWithinQuietHours,
  normalizeActivityBudget,
  shouldComment,
  recordCommentResult,
  postProcessActivityReply,
};
