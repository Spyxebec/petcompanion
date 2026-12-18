// Pure derived-only Daily Coding Journal aggregator — no fs, Electron, or timers.
// NEVER stores window titles, URLs, emails, file names, raw activity samples, or prompt text.

const { SAFE_JOURNAL_CATEGORIES } = require('./prompts');

const MAX_JOURNAL_DAYS = 30;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatLocalDate(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeMinutesByCategory(raw) {
  const out = {};
  for (const cat of SAFE_JOURNAL_CATEGORIES) {
    const val = Number(raw?.[cat]);
    out[cat] = Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
  }
  return out;
}

/**
 * Strip every non-allowlisted field so only derived numeric/categorical summary remains.
 */
function sanitizeJournalEntry(raw = {}, fallbackDate = formatLocalDate()) {
  const date = typeof raw?.date === 'string' && ISO_DAY_RE.test(raw.date.trim())
    ? raw.date.trim()
    : fallbackDate;

  const mood = sanitizeJournalText(raw?.petMood, 24) || 'steady';
  let summaryText;
  if (typeof raw?.summaryText === 'string' && raw.summaryText.trim()) {
    summaryText = sanitizeDerivedSummaryText(raw.summaryText, 400);
  }

  const clean = {
    date,
    minutesByCategory: normalizeMinutesByCategory(raw?.minutesByCategory),
    sessions: Math.max(0, Math.round(Number(raw?.sessions) || 0)),
    breaksTaken: Math.max(0, Math.round(Number(raw?.breaksTaken) || 0)),
    petMood: mood,
    promptReviews: Math.max(0, Math.round(Number(raw?.promptReviews) || 0)),
    duckAhaCount: Math.max(0, Math.round(Number(raw?.duckAhaCount) || 0)),
  };
  if (summaryText) {
    clean.summaryText = summaryText;
  }
  return clean;
}

function sanitizeJournalText(val, maxLen) {
  if (typeof val !== 'string') return '';
  return val
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeDerivedSummaryText(val, maxLen = 400) {
  if (typeof val !== 'string') return '';
  return val
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Merge or upsert today's derived metrics into existing journal entries,
 * enforcing one entry per date and keeping at most `keepDays` (default 30) days.
 */
function aggregateDailyJournal(existingEntries = [], dayInput = {}, keepDays = MAX_JOURNAL_DAYS) {
  const limit = Math.max(1, Math.min(365, Math.round(Number(keepDays) || MAX_JOURNAL_DAYS)));
  const incoming = sanitizeJournalEntry(dayInput);

  const byDate = new Map();
  if (Array.isArray(existingEntries)) {
    for (const item of existingEntries) {
      if (!item || typeof item !== 'object') continue;
      const clean = sanitizeJournalEntry(item);
      byDate.set(clean.date, clean);
    }
  }

  const prev = byDate.get(incoming.date);
  if (!prev) {
    byDate.set(incoming.date, incoming);
  } else {
    const mergedCats = {};
    for (const cat of SAFE_JOURNAL_CATEGORIES) {
      mergedCats[cat] = Math.max(prev.minutesByCategory[cat] || 0, incoming.minutesByCategory[cat] || 0);
    }
    const merged = {
      date: incoming.date,
      minutesByCategory: mergedCats,
      sessions: Math.max(prev.sessions, incoming.sessions),
      breaksTaken: Math.max(prev.breaksTaken, incoming.breaksTaken),
      petMood: incoming.petMood || prev.petMood,
      promptReviews: Math.max(prev.promptReviews, incoming.promptReviews),
      duckAhaCount: Math.max(prev.duckAhaCount || 0, incoming.duckAhaCount || 0),
    };
    if (incoming.summaryText || prev.summaryText) {
      merged.summaryText = incoming.summaryText || prev.summaryText;
    }
    byDate.set(incoming.date, merged);
  }

  // Sort oldest -> newest, keep the newest `limit` days.
  const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  const trimmed = sorted.length > limit ? sorted.slice(sorted.length - limit) : sorted;
  const current = trimmed.find((e) => e.date === incoming.date) || incoming;
  return { entries: trimmed, entry: current };
}

/**
 * Deterministic derived-only standup summary fallback (<= 400 chars).
 */
function formatDerivedJournalFallback(entryInput = {}) {
  const e = sanitizeJournalEntry(entryInput);
  const codingMin = e.minutesByCategory.coding || 0;
  const parts = [
    `${e.date}: ${codingMin}m coding across ${e.sessions} session${e.sessions === 1 ? '' : 's'}`,
    `${e.breaksTaken} break${e.breaksTaken === 1 ? '' : 's'}`,
  ];
  if (e.promptReviews > 0) {
    parts.push(`${e.promptReviews} prompt review${e.promptReviews === 1 ? '' : 's'}`);
  }
  if (e.duckAhaCount > 0) {
    parts.push(`${e.duckAhaCount} duck aha${e.duckAhaCount === 1 ? '' : 's'}`);
  }
  return `${parts.join(', ')}. Mood: ${e.petMood}.`.slice(0, 400);
}

module.exports = {
  MAX_JOURNAL_DAYS,
  formatLocalDate,
  sanitizeJournalEntry,
  aggregateDailyJournal,
  formatDerivedJournalFallback,
};
