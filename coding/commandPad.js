// Pure Command Pad helpers: normalization, strict validation, CRUD, search, and /cmd parsing.
// No fs, Electron, logging, timers, or execution.

const MAX_COMMAND_LIBRARY_ENTRIES = 100;
const MAX_COMMAND_TITLE_CHARS = 60;
const MAX_COMMAND_TEXT_CHARS = 2000;
const MAX_COMMAND_TAGS = 8;
const MAX_COMMAND_TAG_CHARS = 24;

const ALLOWED_COMMAND_KEYS = new Set(['title', 'command', 'tags']);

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
    const clean = part.trim().toLowerCase().replace(/\s+/g, '-').slice(0, MAX_COMMAND_TAG_CHARS);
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

function searchCommands(library = [], query = '') {
  const list = Array.isArray(library) ? library.filter(Boolean) : [];
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const filtered = q
    ? list.filter((item) => (
      String(item.title || '').toLowerCase().includes(q) ||
      String(item.command || '').toLowerCase().includes(q) ||
      (Array.isArray(item.tags) && item.tags.some((t) => String(t).toLowerCase().includes(q)))
    ))
    : list.slice();
  return filtered.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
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
  normalizeTags,
  validateCommandPayload,
  sanitizeCommandLibrary,
  addCommand,
  updateCommand,
  removeCommand,
  searchCommands,
  parseCmdSlashCommand,
};
