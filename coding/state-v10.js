// Pure v9 -> v10 state schema, strict validation, and migration helpers.
// Keeps existing v1..v9 data untouched and keeps all coding features default OFF / inert.

const { sanitizeJournalEntry, MAX_JOURNAL_DAYS } = require('./journal');
const {
  MAX_PROMPT_LIBRARY_ENTRIES,
  MAX_PROMPT_TITLE_CHARS,
  DEFAULT_PROMPT_COACH_MAX_CHARS,
} = require('./promptCoach');
const { sanitizeCommandLibrary } = require('./commandPad');
const { DEFAULT_CODING_APPS } = require('./sessionTracker');

const HOTKEY_RE = /^(?:(?:Ctrl|CommandOrControl|Control|CmdOrCtrl|Alt|Option|Shift|Super)\+)+[A-Za-z0-9]$/;

const ALLOWED_CODING_TOP_KEYS = new Set([
  'enabled',
  'rubberDuck',
  'explainClipboard',
  'focus',
  'stuckDetector',
  'journal',
  'promptCoach',
  'commandPad',
  'codingApps',
]);

const SUBFEATURE_KEY_ALLOWLIST = {
  rubberDuck: new Set(['enabled', 'hotkey']),
  explainClipboard: new Set(['enabled', 'hotkey', 'allowCloudFallback']),
  focus: new Set([
    'enabled',
    'hotkey',
    'workMinutes',
    'breakMinutes',
    'autoStartAfterCodingMin',
    'muteProactive',
  ]),
  stuckDetector: new Set(['enabled', 'idleSec', 'minSessionMin', 'cooldownMin']),
  journal: new Set(['enabled', 'hotkey', 'keepDays']),
  promptCoach: new Set(['enabled', 'hotkey', 'libraryHotkey', 'maxChars', 'allowCloudFallback']),
  commandPad: new Set(['enabled', 'hotkey']),
};

function createDefaultCodingSettings() {
  return {
    enabled: false,
    rubberDuck: {
      enabled: true,
      hotkey: 'Ctrl+Alt+D',
    },
    explainClipboard: {
      enabled: true,
      hotkey: 'Ctrl+Alt+E',
      allowCloudFallback: false,
    },
    focus: {
      enabled: true,
      hotkey: 'Ctrl+Alt+F',
      workMinutes: 50,
      breakMinutes: 10,
      autoStartAfterCodingMin: 3,
      muteProactive: true,
    },
    stuckDetector: {
      enabled: false,
      idleSec: 90,
      minSessionMin: 10,
      cooldownMin: 20,
    },
    journal: {
      enabled: true,
      hotkey: 'Ctrl+Alt+J',
      keepDays: MAX_JOURNAL_DAYS,
    },
    promptCoach: {
      enabled: true,
      hotkey: 'Ctrl+Alt+P',
      libraryHotkey: 'Ctrl+Alt+Shift+P',
      maxChars: DEFAULT_PROMPT_COACH_MAX_CHARS,
      allowCloudFallback: false,
    },
    commandPad: {
      enabled: true,
      hotkey: 'Ctrl+Alt+K',
    },
    codingApps: DEFAULT_CODING_APPS.slice(),
    journalEntries: [],
  };
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeHotkey(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return HOTKEY_RE.test(trimmed) ? trimmed : fallback;
}

function sanitizeCodingApps(raw, fallback) {
  if (!Array.isArray(raw)) return fallback.slice();
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().toLowerCase();
    if (!clean || clean.length > 64 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 40) break;
  }
  return out.length > 0 ? out : fallback.slice();
}

function sanitizeCodingSettings(raw = {}) {
  const d = createDefaultCodingSettings();
  const src = raw && typeof raw === 'object' ? raw : {};

  const keepDays = clampInt(src.journal?.keepDays, d.journal.keepDays, 1, 90);
  const rawJournal = Array.isArray(src.journalEntries) ? src.journalEntries : [];
  const sanitizedJournal = [];
  const seenDates = new Set();
  for (const entry of rawJournal) {
    if (!entry || typeof entry !== 'object') continue;
    const clean = sanitizeJournalEntry(entry);
    if (seenDates.has(clean.date)) continue;
    seenDates.add(clean.date);
    sanitizedJournal.push(clean);
  }
  sanitizedJournal.sort((a, b) => a.date.localeCompare(b.date));
  const boundedJournal = sanitizedJournal.length > keepDays
    ? sanitizedJournal.slice(sanitizedJournal.length - keepDays)
    : sanitizedJournal;

  return {
    enabled: Boolean(src.enabled === true),
    rubberDuck: {
      enabled: typeof src.rubberDuck?.enabled === 'boolean' ? src.rubberDuck.enabled : d.rubberDuck.enabled,
      hotkey: sanitizeHotkey(src.rubberDuck?.hotkey, d.rubberDuck.hotkey),
    },
    explainClipboard: {
      enabled: typeof src.explainClipboard?.enabled === 'boolean' ? src.explainClipboard.enabled : d.explainClipboard.enabled,
      hotkey: sanitizeHotkey(src.explainClipboard?.hotkey, d.explainClipboard.hotkey),
      allowCloudFallback: typeof src.explainClipboard?.allowCloudFallback === 'boolean'
        ? src.explainClipboard.allowCloudFallback
        : d.explainClipboard.allowCloudFallback,
    },
    focus: {
      enabled: typeof src.focus?.enabled === 'boolean' ? src.focus.enabled : d.focus.enabled,
      hotkey: sanitizeHotkey(src.focus?.hotkey, d.focus.hotkey),
      workMinutes: clampInt(src.focus?.workMinutes, d.focus.workMinutes, 5, 180),
      breakMinutes: clampInt(src.focus?.breakMinutes, d.focus.breakMinutes, 1, 60),
      autoStartAfterCodingMin: clampInt(src.focus?.autoStartAfterCodingMin, d.focus.autoStartAfterCodingMin, 0, 60),
      muteProactive: typeof src.focus?.muteProactive === 'boolean' ? src.focus.muteProactive : d.focus.muteProactive,
    },
    stuckDetector: {
      enabled: typeof src.stuckDetector?.enabled === 'boolean' ? src.stuckDetector.enabled : d.stuckDetector.enabled,
      idleSec: clampInt(src.stuckDetector?.idleSec, d.stuckDetector.idleSec, 30, 600),
      minSessionMin: clampInt(src.stuckDetector?.minSessionMin, d.stuckDetector.minSessionMin, 1, 120),
      cooldownMin: clampInt(src.stuckDetector?.cooldownMin, d.stuckDetector.cooldownMin, 5, 120),
    },
    journal: {
      enabled: typeof src.journal?.enabled === 'boolean' ? src.journal.enabled : d.journal.enabled,
      hotkey: sanitizeHotkey(src.journal?.hotkey, d.journal.hotkey),
      keepDays,
    },
    promptCoach: {
      enabled: typeof src.promptCoach?.enabled === 'boolean' ? src.promptCoach.enabled : d.promptCoach.enabled,
      hotkey: sanitizeHotkey(src.promptCoach?.hotkey, d.promptCoach.hotkey),
      libraryHotkey: sanitizeHotkey(src.promptCoach?.libraryHotkey, d.promptCoach.libraryHotkey),
      maxChars: clampInt(src.promptCoach?.maxChars, d.promptCoach.maxChars, 150, 1200),
      allowCloudFallback: typeof src.promptCoach?.allowCloudFallback === 'boolean'
        ? src.promptCoach.allowCloudFallback
        : d.promptCoach.allowCloudFallback,
    },
    commandPad: {
      enabled: typeof src.commandPad?.enabled === 'boolean' ? src.commandPad.enabled : d.commandPad.enabled,
      hotkey: sanitizeHotkey(src.commandPad?.hotkey, d.commandPad.hotkey),
    },
    codingApps: sanitizeCodingApps(src.codingApps, d.codingApps),
    journalEntries: boundedJournal,
  };
}

function sanitizePromptLibrary(raw = []) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seenIds = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : '';
    const body = typeof item.body === 'string' ? item.body.trim() : '';
    if (!id || !body || seenIds.has(id)) continue;
    seenIds.add(id);
    const title = typeof item.title === 'string' && item.title.trim()
      ? item.title.trim().slice(0, MAX_PROMPT_TITLE_CHARS)
      : body.slice(0, 40).trim();
    out.push({
      id,
      title,
      body,
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : Date.now(),
    });
    if (out.length >= MAX_PROMPT_LIBRARY_ENTRIES) break;
  }
  return out;
}

/**
 * Strictly validate an incoming settings.coding patch from IPC.
 * Rejects unknown keys or invalid value types, and never auto-enables sibling features.
 */
function validateCodingSettingsPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, error: 'Invalid coding settings payload' };
  }

  const sanitized = {};
  for (const key of Object.keys(patch)) {
    if (!ALLOWED_CODING_TOP_KEYS.has(key)) {
      return { ok: false, error: `Unknown coding setting key: ${key}` };
    }
    const val = patch[key];

    if (key === 'enabled') {
      if (typeof val !== 'boolean') {
        return { ok: false, error: 'enabled must be a boolean' };
      }
      sanitized.enabled = val;
      continue;
    }

    if (key === 'codingApps') {
      if (!Array.isArray(val) || val.some((x) => typeof x !== 'string')) {
        return { ok: false, error: 'codingApps must be an array of strings' };
      }
      sanitized.codingApps = sanitizeCodingApps(val, DEFAULT_CODING_APPS);
      continue;
    }

    const allowedSubKeys = SUBFEATURE_KEY_ALLOWLIST[key];
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      return { ok: false, error: `${key} must be an object` };
    }
    const subOut = {};
    for (const subKey of Object.keys(val)) {
      if (!allowedSubKeys.has(subKey)) {
        return { ok: false, error: `Unknown key ${key}.${subKey}` };
      }
      const subVal = val[subKey];
      if (subKey === 'enabled' || subKey === 'allowCloudFallback' || subKey === 'muteProactive') {
        if (typeof subVal !== 'boolean') {
          return { ok: false, error: `${key}.${subKey} must be a boolean` };
        }
        subOut[subKey] = subVal;
      } else if (subKey === 'hotkey' || subKey === 'libraryHotkey') {
        if (typeof subVal !== 'string' || !HOTKEY_RE.test(subVal.trim())) {
          return { ok: false, error: `${key}.${subKey} is not a valid hotkey` };
        }
        subOut[subKey] = subVal.trim();
      } else {
        if (typeof subVal !== 'number' || !Number.isFinite(subVal)) {
          return { ok: false, error: `${key}.${subKey} must be a finite number` };
        }
        const bounds = {
          workMinutes: [5, 180],
          breakMinutes: [1, 60],
          autoStartAfterCodingMin: [0, 60],
          idleSec: [30, 600],
          minSessionMin: [1, 120],
          cooldownMin: [5, 120],
          keepDays: [1, 90],
          maxChars: [150, 1200],
        }[subKey] || [0, 10000];
        if (subVal < bounds[0] || subVal > bounds[1]) {
          return { ok: false, error: `${key}.${subKey} must be between ${bounds[0]} and ${bounds[1]}` };
        }
        subOut[subKey] = Math.round(subVal);
      }
    }
    sanitized[key] = subOut;
  }

  return { ok: true, value: sanitized };
}

function applyCodingSettingsPatch(currentCoding, validatedPatch) {
  const base = sanitizeCodingSettings(currentCoding);
  const next = { ...base };
  for (const key of Object.keys(validatedPatch)) {
    if (key === 'enabled') {
      next.enabled = validatedPatch.enabled;
    } else if (key === 'codingApps') {
      next.codingApps = validatedPatch.codingApps.slice();
    } else {
      next[key] = { ...base[key], ...validatedPatch[key] };
    }
  }
  return sanitizeCodingSettings(next);
}

function validatePromptCoachSettingsPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, error: 'Invalid promptCoach settings payload' };
  }
  const res = validateCodingSettingsPatch({ promptCoach: patch });
  if (!res.ok) return res;
  return { ok: true, value: res.value.promptCoach };
}

function validateCommandPadSettingsPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, error: 'Invalid commandPad settings payload' };
  }
  const res = validateCodingSettingsPatch({ commandPad: patch });
  if (!res.ok) return res;
  return { ok: true, value: res.value.commandPad };
}

/**
 * Pure migration from v9 -> v10 preserving all v9 keys and adding coding defaults (OFF) + promptLibrary + commandLibrary.
 */
function migrateStateV9ToV10(rawState = {}) {
  const base = rawState && typeof rawState === 'object' ? { ...rawState } : {};
  const existingSettings = base.settings && typeof base.settings === 'object' ? { ...base.settings } : {};

  return {
    ...base,
    version: 10,
    settings: {
      ...existingSettings,
      coding: sanitizeCodingSettings(existingSettings.coding),
    },
    promptLibrary: sanitizePromptLibrary(base.promptLibrary),
    commandLibrary: sanitizeCommandLibrary(base.commandLibrary),
  };
}

module.exports = {
  HOTKEY_RE,
  createDefaultCodingSettings,
  sanitizeCodingSettings,
  sanitizePromptLibrary,
  validateCodingSettingsPatch,
  applyCodingSettingsPatch,
  validatePromptCoachSettingsPatch,
  validateCommandPadSettingsPatch,
  migrateStateV9ToV10,
};
