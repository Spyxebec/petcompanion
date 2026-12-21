// Pure Command Pad helpers: normalization, strict validation, CRUD, fuzzy search,
// frecency tracking, pinning, tag aggregation, and /cmd parsing.
// No fs, Electron, logging, timers, or execution.

const MAX_COMMAND_LIBRARY_ENTRIES = 100;
const MAX_COMMAND_TITLE_CHARS = 60;
const MAX_COMMAND_TEXT_CHARS = 2000;
const MAX_COMMAND_TAGS = 8;
const MAX_COMMAND_TAG_CHARS = 24;
const DEFAULT_PALETTE_LIMIT = 8;
const DEFAULT_RECENT_LIMIT = 5;

const ALLOWED_COMMAND_KEYS = new Set(['title', 'command', 'tags', 'pinned']);

const RANK = Object.freeze({
  EXACT_TITLE: 0,
  TITLE_STARTS_WITH: 1,
  COMMAND_STARTS_WITH: 2,
  TAG_STARTS_WITH: 3,
  TITLE_SUBSEQ: 4,
  COMMAND_SUBSEQ: 5,
  TAG_SUBSEQ: 6,
});

function normalizeTags(raw) {
  let parts = [];
  if (Array.isArray(raw)) {
    parts = raw;
  } else if (typeof raw === 'string') {
    parts = raw.split(',');
  } else {
    return [];
  }

  const seen = new Set();
  const out = [];
  for (const part of parts) {
    if (typeof part !== 'string') continue;
    const clean = part.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-').slice(0, MAX_COMMAND_TAG_CHARS);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_COMMAND_TAGS) break;
  }
  return out;
}

function makeCommandId(now = Date.now()) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `cmd_${Number(now).toString(36)}_${rand}`;
}

function validateCommandPayload(payload, { allowPartial = false } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Invalid command payload.' };
  }

  const keys = Object.keys(payload);
  const unknown = keys.filter((k) => !ALLOWED_COMMAND_KEYS.has(k));
  if (unknown.length > 0) {
    return { ok: false, error: `Unknown command field(s): ${unknown.join(', ')}` };
  }

  const out = {};
  if ('title' in payload) {
    if (typeof payload.title !== 'string') {
      return { ok: false, error: 'Command title must be a string.' };
    }
    const cleanTitle = payload.title.trim().slice(0, MAX_COMMAND_TITLE_CHARS);
    if (!cleanTitle) {
      return { ok: false, error: 'Command title is required.' };
    }
    out.title = cleanTitle;
  } else if (!allowPartial) {
    return { ok: false, error: 'Command title is required.' };
  }

  if ('command' in payload) {
    if (typeof payload.command !== 'string') {
      return { ok: false, error: 'Command text must be a string.' };
    }
    const cleanCommand = payload.command.trim().slice(0, MAX_COMMAND_TEXT_CHARS);
    if (!cleanCommand) {
      return { ok: false, error: 'Command text is required.' };
    }
    out.command = cleanCommand;
  } else if (!allowPartial) {
    return { ok: false, error: 'Command text is required.' };
  }

  if ('tags' in payload) {
    if (
      payload.tags !== null &&
      payload.tags !== undefined &&
      !Array.isArray(payload.tags) &&
      typeof payload.tags !== 'string'
    ) {
      return { ok: false, error: 'Tags must be an array of strings or comma-separated string.' };
    }
    if (Array.isArray(payload.tags) && payload.tags.some((t) => typeof t !== 'string')) {
      return { ok: false, error: 'All tags must be strings.' };
    }
    out.tags = normalizeTags(payload.tags);
  } else if (!allowPartial) {
    out.tags = [];
  }

  if ('pinned' in payload) {
    if (typeof payload.pinned !== 'boolean') {
      return { ok: false, error: 'pinned must be a boolean.' };
    }
    out.pinned = payload.pinned;
  } else if (!allowPartial) {
    out.pinned = false;
  }

  return { ok: true, value: out };
}

function sanitizeCommandLibrary(raw = []) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seenIds = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : '';
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, MAX_COMMAND_TITLE_CHARS) : '';
    const command = typeof item.command === 'string' ? item.command.trim().slice(0, MAX_COMMAND_TEXT_CHARS) : '';
    if (!id || !title || !command || seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      title,
      command,
      tags: normalizeTags(item.tags),
      pinned: Boolean(item.pinned === true),
      useCount: Number.isFinite(item.useCount) && item.useCount > 0 ? Math.floor(item.useCount) : 0,
      lastUsedAt: Number.isFinite(item.lastUsedAt) && item.lastUsedAt > 0 ? Math.floor(item.lastUsedAt) : 0,
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : Date.now(),
    });
    if (out.length >= MAX_COMMAND_LIBRARY_ENTRIES) break;
  }
  return out;
}

function addCommand(library = [], item = {}, now = Date.now()) {
  const list = Array.isArray(library) ? library : [];
  if (list.length >= MAX_COMMAND_LIBRARY_ENTRIES) {
    return {
      ok: false,
      reason: 'full',
      message: `Command pad is full (max ${MAX_COMMAND_LIBRARY_ENTRIES} entries). Delete one first.`,
      library: list,
      entry: null,
    };
  }

  const check = validateCommandPayload(
    {
      title: item?.title,
      command: item?.command,
      tags: item?.tags ?? [],
      pinned: item?.pinned === true,
    },
    { allowPartial: false },
  );
  if (!check.ok) {
    return {
      ok: false,
      reason: 'invalid',
      message: check.error,
      library: list,
      entry: null,
    };
  }

  const id = typeof item?.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : makeCommandId(now);
  const entry = {
    id,
    title: check.value.title,
    command: check.value.command,
    tags: check.value.tags,
    pinned: Boolean(check.value.pinned),
    useCount: 0,
    lastUsedAt: 0,
    updatedAt: Number.isFinite(now) ? now : Date.now(),
  };

  return {
    ok: true,
    entry,
    library: [...list, entry],
  };
}

function updateCommand(library = [], id, patch = {}, now = Date.now()) {
  const list = Array.isArray(library) ? library : [];
  const idx = list.findIndex((item) => item && item.id === id);
  if (idx === -1) {
    return { ok: false, reason: 'not-found', message: 'Command entry not found.', entry: null, library: list };
  }

  const check = validateCommandPayload(patch, { allowPartial: true });
  if (!check.ok) {
    return { ok: false, reason: 'invalid', message: check.error, entry: null, library: list };
  }

  const existing = list[idx];
  const updated = {
    ...existing,
    ...check.value,
    updatedAt: Number.isFinite(now) ? now : Date.now(),
  };
  const nextList = list.slice();
  nextList[idx] = updated;
  return { ok: true, entry: updated, library: nextList };
}

function removeCommand(library = [], id) {
  const list = Array.isArray(library) ? library : [];
  const nextList = list.filter((item) => item && item.id !== id);
  return {
    removed: nextList.length !== list.length,
    library: nextList,
  };
}

function recordCommandUse(library = [], id, now = Date.now()) {
  const list = Array.isArray(library) ? library : [];
  const idx = list.findIndex((item) => item && item.id === id);
  if (idx === -1) {
    return { ok: false, reason: 'not-found', entry: null, library: list };
  }
  const existing = list[idx];
  const updated = {
    ...existing,
    useCount: (Number.isFinite(existing.useCount) ? Math.floor(existing.useCount) : 0) + 1,
    lastUsedAt: Number.isFinite(now) ? Math.floor(now) : Date.now(),
  };
  const nextList = list.slice();
  nextList[idx] = updated;
  return { ok: true, entry: updated, library: nextList };
}

function toggleCommandPin(library = [], id) {
  const list = Array.isArray(library) ? library : [];
  const idx = list.findIndex((item) => item && item.id === id);
  if (idx === -1) {
    return { ok: false, reason: 'not-found', entry: null, library: list };
  }
  const existing = list[idx];
  const updated = {
    ...existing,
    pinned: !existing.pinned,
  };
  const nextList = list.slice();
  nextList[idx] = updated;
  return { ok: true, entry: updated, library: nextList };
}

function compareFrecency(a, b) {
  const useDiff = (b.useCount || 0) - (a.useCount || 0);
  if (useDiff !== 0) return useDiff;
  const lastDiff = (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
  if (lastDiff !== 0) return lastDiff;
  return (b.updatedAt || 0) - (a.updatedAt || 0);
}

/**
 * Find character indices of needle matched as a subsequence inside haystack.
 * Prefers contiguous substring match first, then word-boundary matches, then greedy scan.
 * Returns null when needle is not a subsequence of haystack.
 */
function subsequenceIndices(haystack, needle) {
  if (!needle) return [];
  if (!haystack) return null;
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();

  const exactIdx = h.indexOf(n);
  if (exactIdx !== -1) {
    return Array.from({ length: n.length }, (_, k) => exactIdx + k);
  }

  // Greedy scan preferring word-boundary character positions when possible
  const indices = [];
  let cursor = 0;
  for (let i = 0; i < n.length; i += 1) {
    const ch = n[i];
    let foundBoundary = -1;
    let foundAny = -1;
    for (let j = cursor; j < h.length; j += 1) {
      if (h[j] !== ch) continue;
      if (foundAny === -1) foundAny = j;
      if (j === 0 || /[\s\-_.:/]/.test(h[j - 1])) {
        foundBoundary = j;
        break;
      }
    }
    const pick = foundBoundary !== -1 ? foundBoundary : foundAny;
    if (pick === -1) return null;
    indices.push(pick);
    cursor = pick + 1;
  }
  return indices;
}

/**
 * Merge a sorted list of character indices into compact [start, endExclusive] ranges.
 */
function mergeRanges(indices) {
  if (!Array.isArray(indices) || indices.length === 0) return [];
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const ranges = [];
  let start = sorted[0];
  let end = sorted[0] + 1;
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === end) {
      end += 1;
    } else {
      ranges.push([start, end]);
      start = sorted[i];
      end = sorted[i] + 1;
    }
  }
  ranges.push([start, end]);
  return ranges;
}

function getTopTags(library = [], max = 6) {
  const counts = new Map();
  for (const item of Array.isArray(library) ? library : []) {
    if (!item || !Array.isArray(item.tags)) continue;
    for (const rawTag of item.tags) {
      const t = String(rawTag || '').trim().toLowerCase();
      if (!t) continue;
      counts.set(t, (counts.get(t) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, Number(max) || 6))
    .map(([tag]) => tag);
}

/**
 * Match a single non-tag token against title, command, and tags.
 * Returns null if no match, otherwise { rank, titleIndices, commandIndices }.
 */
function matchTokenOnEntry(entry, token) {
  const title = String(entry.title || '');
  const command = String(entry.command || '');
  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  const tLower = title.toLowerCase();
  const cLower = command.toLowerCase();
  const tok = token.toLowerCase();

  let bestRank = Infinity;
  let titleIndices = null;
  let commandIndices = null;

  if (tLower === tok) {
    bestRank = Math.min(bestRank, RANK.EXACT_TITLE);
    titleIndices = Array.from({ length: tok.length }, (_, i) => i);
  } else if (tLower.startsWith(tok)) {
    bestRank = Math.min(bestRank, RANK.TITLE_STARTS_WITH);
    titleIndices = Array.from({ length: tok.length }, (_, i) => i);
  } else {
    const ti = subsequenceIndices(title, tok);
    if (ti) {
      bestRank = Math.min(bestRank, RANK.TITLE_SUBSEQ);
      titleIndices = ti;
    }
  }

  if (cLower.startsWith(tok)) {
    bestRank = Math.min(bestRank, RANK.COMMAND_STARTS_WITH);
    commandIndices = Array.from({ length: tok.length }, (_, i) => i);
  } else {
    const ci = subsequenceIndices(command, tok);
    if (ci) {
      bestRank = Math.min(bestRank, RANK.COMMAND_SUBSEQ);
      commandIndices = ci;
    }
  }

  for (const tag of tags) {
    const tagLower = String(tag || '').toLowerCase();
    if (tagLower.startsWith(tok)) {
      bestRank = Math.min(bestRank, RANK.TAG_STARTS_WITH);
    } else if (subsequenceIndices(tagLower, tok)) {
      bestRank = Math.min(bestRank, RANK.TAG_SUBSEQ);
    }
  }

  if (!Number.isFinite(bestRank)) return null;
  return {
    rank: bestRank,
    titleIndices: titleIndices || [],
    commandIndices: commandIndices || [],
  };
}

/**
 * Pure fuzzy search + frecency + pinned section ranking for Command Pad.
 * Returns { items, total, remaining, topTags, query }.
 * Each item is { entry, section, rank, titleRanges, commandRanges }.
 */
function searchCommandsFuzzy(
  library = [],
  query = '',
  { limit = DEFAULT_PALETTE_LIMIT, recentLimit = DEFAULT_RECENT_LIMIT } = {},
) {
  const list = Array.isArray(library) ? library.filter(Boolean) : [];
  const cap = Math.max(1, Number(limit) || DEFAULT_PALETTE_LIMIT);
  const recentCap = Math.max(0, Number(recentLimit) || DEFAULT_RECENT_LIMIT);
  const topTags = getTopTags(list, 6);
  const rawQuery = typeof query === 'string' ? query.trim() : '';

  // Empty query: Pinned first, then Recent (last 5 by lastUsedAt > 0), then top frecency.
  if (!rawQuery) {
    const pinned = list.filter((e) => e.pinned).sort(compareFrecency);
    const unpinned = list.filter((e) => !e.pinned);
    const recent = unpinned
      .filter((e) => (e.lastUsedAt || 0) > 0)
      .sort((a, b) => ((b.lastUsedAt || 0) - (a.lastUsedAt || 0)) || compareFrecency(a, b))
      .slice(0, recentCap);
    const recentIds = new Set(recent.map((e) => e.id));
    const frequent = unpinned.filter((e) => !recentIds.has(e.id)).sort(compareFrecency);

    const ordered = [
      ...pinned.map((entry) => ({ entry, section: 'pinned', rank: -1, titleRanges: [], commandRanges: [] })),
      ...recent.map((entry) => ({ entry, section: 'recent', rank: 0, titleRanges: [], commandRanges: [] })),
      ...frequent.map((entry) => ({ entry, section: 'frequent', rank: 1, titleRanges: [], commandRanges: [] })),
    ];
    const items = ordered.slice(0, cap);
    return {
      items,
      total: ordered.length,
      remaining: Math.max(0, ordered.length - items.length),
      topTags,
      query: '',
    };
  }

  const tokens = rawQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const tagFilters = [];
  const searchTokens = [];
  for (const tok of tokens) {
    if (tok.startsWith('#') && tok.length > 1) {
      tagFilters.push(tok.slice(1));
    } else if (!tok.startsWith('#')) {
      searchTokens.push(tok);
    }
  }
  const fullPhrase = searchTokens.join(' ');

  const matched = [];
  for (const entry of list) {
    const tags = Array.isArray(entry.tags) ? entry.tags.map((t) => String(t).toLowerCase()) : [];

    // Every #tag filter must match (AND)
    let tagsOk = true;
    for (const tf of tagFilters) {
      if (!tags.some((t) => t === tf || t.startsWith(tf) || Boolean(subsequenceIndices(t, tf)))) {
        tagsOk = false;
        break;
      }
    }
    if (!tagsOk) continue;

    // If only #tag filter(s) were typed, match all entries carrying those tags.
    if (searchTokens.length === 0) {
      matched.push({
        entry,
        section: entry.pinned ? 'pinned' : 'match',
        rank: RANK.TAG_STARTS_WITH,
        titleRanges: [],
        commandRanges: [],
      });
      continue;
    }

    // Evaluate each token (AND semantics)
    let ok = true;
    let worstRank = -1;
    const allTitleIdx = [];
    const allCmdIdx = [];
    for (const tok of searchTokens) {
      const m = matchTokenOnEntry(entry, tok);
      if (!m) {
        ok = false;
        break;
      }
      if (m.rank > worstRank) worstRank = m.rank;
      allTitleIdx.push(...m.titleIndices);
      allCmdIdx.push(...m.commandIndices);
    }
    if (!ok) continue;

    // Boost rank when the full phrase matches title or command directly
    let rank = worstRank;
    const tLower = String(entry.title || '').toLowerCase();
    const cLower = String(entry.command || '').toLowerCase();
    if (tLower === fullPhrase) {
      rank = RANK.EXACT_TITLE;
      allTitleIdx.push(...Array.from({ length: tLower.length }, (_, i) => i));
    } else if (tLower.startsWith(fullPhrase)) {
      rank = Math.min(rank, RANK.TITLE_STARTS_WITH);
      allTitleIdx.push(...Array.from({ length: fullPhrase.length }, (_, i) => i));
    } else if (cLower.startsWith(fullPhrase)) {
      rank = Math.min(rank, RANK.COMMAND_STARTS_WITH);
      allCmdIdx.push(...Array.from({ length: fullPhrase.length }, (_, i) => i));
    }

    matched.push({
      entry,
      section: entry.pinned ? 'pinned' : 'match',
      rank,
      titleRanges: mergeRanges(allTitleIdx),
      commandRanges: mergeRanges(allCmdIdx),
    });
  }

  // Sort: Pinned section above others, then rank asc, then frecency (useCount desc, lastUsedAt desc, updatedAt desc).
  matched.sort((a, b) => {
    const pinDiff = (b.entry.pinned ? 1 : 0) - (a.entry.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return compareFrecency(a.entry, b.entry);
  });

  const items = matched.slice(0, cap);
  return {
    items,
    total: matched.length,
    remaining: Math.max(0, matched.length - items.length),
    topTags,
    query: rawQuery,
  };
}

function searchCommands(library = [], query = '') {
  return searchCommandsFuzzy(library, query, { limit: MAX_COMMAND_LIBRARY_ENTRIES }).items.map((r) => r.entry);
}

/**
 * Pure helper mapping number keys '1'..'8' to zero-based result index 0..7.
 * Returns -1 when invalid or out of bounds.
 */
function mapNumberKeyToIndex(key, itemCount = 0) {
  if (typeof key !== 'string' || !/^[1-8]$/.test(key)) return -1;
  const idx = Number(key) - 1;
  return idx >= 0 && idx < itemCount ? idx : -1;
}

function parseCmdSlashCommand(text) {
  if (typeof text !== 'string') return { matched: false, query: '' };
  const trimmed = text.trim();
  const match = trimmed.match(/^\/cmd(?:\s+([\s\S]*))?$/i);
  if (!match) return { matched: false, query: '' };
  return { matched: true, query: (match[1] || '').trim() };
}

module.exports = {
  MAX_COMMAND_LIBRARY_ENTRIES,
  MAX_COMMAND_TITLE_CHARS,
  MAX_COMMAND_TEXT_CHARS,
  MAX_COMMAND_TAGS,
  MAX_COMMAND_TAG_CHARS,
  DEFAULT_PALETTE_LIMIT,
  DEFAULT_RECENT_LIMIT,
  RANK,
  normalizeTags,
  validateCommandPayload,
  sanitizeCommandLibrary,
  addCommand,
  updateCommand,
  removeCommand,
  recordCommandUse,
  toggleCommandPin,
  subsequenceIndices,
  mergeRanges,
  getTopTags,
  searchCommandsFuzzy,
  searchCommands,
  mapNumberKeyToIndex,
  parseCmdSlashCommand,
};
