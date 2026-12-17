const VALID_VERBOSITIES = new Set(['rare', 'normal', 'chatty']);
const ALLOWED_PATCH_KEYS = new Set([
  'enabled',
  'optInAcknowledgedAt',
  'verbosity',
  'pollIntervalMs',
  'excludedApps',
  'mutedCategories',
  'quietHours',
  'budget',
  'feedback',
]);

function createDefaultActivityAwareness() {
  return {
    enabled: false,
    optInAcknowledgedAt: null,
    verbosity: 'normal',
    pollIntervalMs: 25000,
    excludedApps: [],
    mutedCategories: {},
    quietHours: { enabled: true, start: '23:00', end: '08:00' },
    budget: { per10min: 1, perHour: 4, perDay: 12 },
    feedback: {},
  };
}

function isValidHhMm(str) {
  return typeof str === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(str.trim());
}

function sanitizeActivityAwareness(raw) {
  const def = createDefaultActivityAwareness();
  if (!raw || typeof raw !== 'object') return def;

  const excludedApps = Array.isArray(raw.excludedApps)
    ? raw.excludedApps
        .filter((s) => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().toLowerCase())
        .slice(0, 50)
    : [];

  const mutedCategories = {};
  if (raw.mutedCategories && typeof raw.mutedCategories === 'object' && !Array.isArray(raw.mutedCategories)) {
    for (const [k, v] of Object.entries(raw.mutedCategories)) {
      if (typeof k === 'string' && typeof v === 'number' && Number.isFinite(v)) {
        mutedCategories[k] = v;
      }
    }
  }

  const qh = raw.quietHours && typeof raw.quietHours === 'object' ? raw.quietHours : {};
  const b = raw.budget && typeof raw.budget === 'object' ? raw.budget : {};
  const fb =
    raw.feedback && typeof raw.feedback === 'object' && !Array.isArray(raw.feedback)
      ? { ...raw.feedback }
      : {};

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : def.enabled,
    optInAcknowledgedAt:
      typeof raw.optInAcknowledgedAt === 'number' && Number.isFinite(raw.optInAcknowledgedAt)
        ? raw.optInAcknowledgedAt
        : null,
    verbosity: VALID_VERBOSITIES.has(raw.verbosity) ? raw.verbosity : def.verbosity,
    pollIntervalMs:
      typeof raw.pollIntervalMs === 'number' && Number.isFinite(raw.pollIntervalMs)
        ? Math.max(5000, Math.min(300000, Math.round(raw.pollIntervalMs)))
        : def.pollIntervalMs,
    excludedApps,
    mutedCategories,
    quietHours: {
      enabled: typeof qh.enabled === 'boolean' ? qh.enabled : def.quietHours.enabled,
      start: isValidHhMm(qh.start) ? qh.start.trim() : def.quietHours.start,
      end: isValidHhMm(qh.end) ? qh.end.trim() : def.quietHours.end,
    },
    budget: {
      per10min:
        typeof b.per10min === 'number' && Number.isFinite(b.per10min)
          ? Math.max(1, Math.min(10, Math.round(b.per10min)))
          : def.budget.per10min,
      perHour:
        typeof b.perHour === 'number' && Number.isFinite(b.perHour)
          ? Math.max(1, Math.min(20, Math.round(b.perHour)))
          : def.budget.perHour,
      perDay:
        typeof b.perDay === 'number' && Number.isFinite(b.perDay)
          ? Math.max(1, Math.min(50, Math.round(b.perDay)))
          : def.budget.perDay,
    },
    feedback: fb,
  };
}

function validateActivitySettingsPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, error: 'Patch must be a plain object.' };
  }
  for (const key of Object.keys(patch)) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      return { ok: false, error: `Unknown activity setting key: ${key}` };
    }
  }
  if ('enabled' in patch && typeof patch.enabled !== 'boolean') {
    return { ok: false, error: 'enabled must be a boolean.' };
  }
  if (
    'optInAcknowledgedAt' in patch &&
    patch.optInAcknowledgedAt !== null &&
    (typeof patch.optInAcknowledgedAt !== 'number' || !Number.isFinite(patch.optInAcknowledgedAt))
  ) {
    return { ok: false, error: 'optInAcknowledgedAt must be a number or null.' };
  }
  if ('verbosity' in patch && !VALID_VERBOSITIES.has(patch.verbosity)) {
    return { ok: false, error: 'verbosity must be rare, normal, or chatty.' };
  }
  if (
    'pollIntervalMs' in patch &&
    (typeof patch.pollIntervalMs !== 'number' || !Number.isFinite(patch.pollIntervalMs))
  ) {
    return { ok: false, error: 'pollIntervalMs must be a number.' };
  }
  if (
    'excludedApps' in patch &&
    (!Array.isArray(patch.excludedApps) || patch.excludedApps.some((x) => typeof x !== 'string'))
  ) {
    return { ok: false, error: 'excludedApps must be an array of strings.' };
  }
  if (
    'mutedCategories' in patch &&
    (!patch.mutedCategories || typeof patch.mutedCategories !== 'object' || Array.isArray(patch.mutedCategories))
  ) {
    return { ok: false, error: 'mutedCategories must be an object.' };
  }
  if ('quietHours' in patch) {
    const qh = patch.quietHours;
    if (!qh || typeof qh !== 'object' || Array.isArray(qh)) {
      return { ok: false, error: 'quietHours must be an object.' };
    }
    if ('enabled' in qh && typeof qh.enabled !== 'boolean') {
      return { ok: false, error: 'quietHours.enabled must be a boolean.' };
    }
    if ('start' in qh && !isValidHhMm(qh.start)) {
      return { ok: false, error: 'quietHours.start must be HH:MM.' };
    }
    if ('end' in qh && !isValidHhMm(qh.end)) {
      return { ok: false, error: 'quietHours.end must be HH:MM.' };
    }
  }
  if ('budget' in patch && (!patch.budget || typeof patch.budget !== 'object' || Array.isArray(patch.budget))) {
    return { ok: false, error: 'budget must be an object.' };
  }
  if (
    'feedback' in patch &&
    (!patch.feedback || typeof patch.feedback !== 'object' || Array.isArray(patch.feedback))
  ) {
    return { ok: false, error: 'feedback must be an object.' };
  }
  return { ok: true };
}

function migrateStateV8ToV9(rawState) {
  if (!rawState || typeof rawState !== 'object') {
    return {
      version: 9,
      activityAwareness: createDefaultActivityAwareness(),
    };
  }
  return {
    ...rawState,
    version: 9,
    activityAwareness: sanitizeActivityAwareness(rawState.activityAwareness),
  };
}

module.exports = {
  VALID_VERBOSITIES,
  createDefaultActivityAwareness,
  sanitizeActivityAwareness,
  validateActivitySettingsPatch,
  migrateStateV8ToV9,
};
