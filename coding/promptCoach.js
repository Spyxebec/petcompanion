// Pure Prompt Coach engine: prompts, post-processing guards, keyword routing, and library helpers.
// No fs, Electron, logging, or timers.

const { stripMarkdown, capToSentenceBoundary } = require('./prompts');

const DEFAULT_PROMPT_COACH_MAX_CHARS = 400;
const WHY_MAX_CHARS = 200;
const COMPARE_MAX_CHARS = 200;
const MAX_PROMPT_LIBRARY_ENTRIES = 100;
const MAX_PROMPT_TITLE_CHARS = 60;
const DEFAULT_TITLE_PREVIEW_CHARS = 40;

const REWRITE_MODES = Object.freeze([
  'shorter',
  'add-examples',
  'more-specific',
  'add-format',
  'add-constraints',
  'why',
]);

const PROMPT_REVIEW_CHECKLIST = Object.freeze([
  'role/goal clarity',
  'context/background given',
  'constraints and limits',
  'output format and length',
  'examples (few-shot) if useful',
  'edge cases',
  'chain-of-thought / reasoning hints',
  'ambiguity or contradictory asks',
]);

const PRAISE_PHRASES_RE = /\b(?:looks great|no issues|well[- ]written|already perfect|nothing to improve|no improvements needed)\b|(?<!not\s)(?<!isn['’]t\s)(?<!far from\s)\bperfect\b/i;

// Matches a structural rewrite heading like "Improved version:", "3. Rewritten improved version:", "Rewrite:"
const REWRITE_SECTION_HEADING_RE = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*{1,2})?(?:\d+[.)]\s*)?(?:rewritten(?:\s+improved)?(?:\s+version|\s+prompt)?|improved(?:\s+version|\s+prompt)?|rewrite|suggested\s+prompt)(?:\*{1,2})?\s*:/im;

// Matches optional Section 4 clarifying question heading after rewrite
const QUESTION_SECTION_HEADING_RE = /\n\s*(?:#{1,6}\s*)?(?:\*{1,2})?(?:4[.)]\s*)?(?:optional\s*:\s*)?(?:clarifying\s+question|question)\*{0,2}\s*:/im;

// Matches a concrete issue bullet (- ..., * ..., • ..., 1. ..., Issue 1: ...)
const ISSUE_BULLET_RE = /(?:^|\n)\s*(?:[-*•]|\d+[.)]|issue\s*\d*\s*:)\s+(?!verdict\b|top\s*3\b|rewritten\b|improved\b|rewrite\b)\S.{3,}/i;

function normalizeForComparison(text) {
  return stripMarkdown(typeof text === 'string' ? text : '', { preserveNewlines: false })
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Compute longest common contiguous substring length (bounded memory O(M)).
 */
function longestCommonSubstringLength(a, b) {
  if (!a || !b) return 0;
  // Cap to keep pathological inputs bounded in CPU time.
  const sa = a.length > 2000 ? a.slice(0, 2000) : a;
  const sb = b.length > 2000 ? b.slice(0, 2000) : b;
  const m = sb.length;
  let prev = new Uint16Array(m + 1);
  let curr = new Uint16Array(m + 1);
  let best = 0;

  for (let i = 1; i <= sa.length; i += 1) {
    const ca = sa.charCodeAt(i - 1);
    for (let j = 1; j <= m; j += 1) {
      if (ca === sb.charCodeAt(j - 1)) {
        const len = prev[j - 1] + 1;
        curr[j] = len;
        if (len > best) best = len;
      } else {
        curr[j] = 0;
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return best;
}

/**
 * Compute normalized Levenshtein similarity in [0, 1].
 */
function stringSimilarity(a, b) {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;
  const sa = a.length > 1500 ? a.slice(0, 1500) : a;
  const sb = b.length > 1500 ? b.slice(0, 1500) : b;
  const maxLen = Math.max(sa.length, sb.length);
  if (Math.abs(sa.length - sb.length) / maxLen > 0.25) {
    // Fast short-circuit when length alone guarantees similarity < 0.90.
    return 1 - Math.abs(sa.length - sb.length) / maxLen;
  }
  let prev = new Uint16Array(sb.length + 1);
  let curr = new Uint16Array(sb.length + 1);
  for (let j = 0; j <= sb.length; j += 1) prev[j] = j;
  for (let i = 1; i <= sa.length; i += 1) {
    curr[0] = i;
    const ca = sa.charCodeAt(i - 1);
    for (let j = 1; j <= sb.length; j += 1) {
      const cost = ca === sb.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return 1 - prev[sb.length] / maxLen;
}

/**
 * Build system prompt + messages for Prompt Review mode ('promptReview').
 * The system prompt itself follows strong prompt-engineering principles:
 * clear role, ordered checklist, fixed 4-part format, length cap, and anti-patterns.
 */
function buildPromptReviewPrompt(petVoice = '', userPrompt = null, { expanded = false, maxChars = DEFAULT_PROMPT_COACH_MAX_CHARS } = {}) {
  const voice = typeof petVoice === 'string' && petVoice.trim()
    ? petVoice.trim()
    : 'Direct, practical, sharp companion.';
  const capRule = expanded
    ? 'Length cap: temporarily expanded for this single reply (still stay focused and concise).'
    : `Length cap: strictly <= ${Number(maxChars) || DEFAULT_PROMPT_COACH_MAX_CHARS} characters total unless the user asks to "expand".`;

  const system = [
    `Role: You are an expert prompt-engineering coach — useful, rigorous, and concise. Companion voice: ${voice}`,
    '',
    'Review Checklist (evaluate EVERY item strictly in this order):',
    '1. role/goal clarity',
    '2. context/background given',
    '3. constraints and limits',
    '4. output format and length',
    '5. examples (few-shot) if useful',
    '6. edge cases',
    '7. chain-of-thought / reasoning hints',
    '8. ambiguity or contradictory asks',
    '',
    'Required Output Format (exact 4-part structure, plain text without markdown code fences or headings):',
    '1. One-line verdict',
    '2. Top 3 concrete issues (bulleted with "- "), each naming what is missing and why it matters',
    '3. Rewritten improved version (start this line cleanly with "Improved version:")',
    '4. Optional: one clarifying question if intent is ambiguous',
    '',
    'Constraints:',
    `- ${capRule}`,
    '- Never echo the user prompt verbatim in your critique; quote only short fragments (<= 5 words) when pointing at an issue.',
    '- Anti-pattern: NEVER emit empty praise ("looks great", "no issues", "perfect", "well written"). Even if checklist items pass, name 3 concrete improvements or state exactly what is missing.',
    '- Clarification escape hatch: ONLY if user intent is genuinely too ambiguous to critique or rewrite, skip the 4-part review and ask ONE clarifying question (<= 40 words, ending with "?", zero praise).',
  ].join('\n');

  const messages = typeof userPrompt === 'string' && userPrompt.length > 0
    ? [{ role: 'user', content: userPrompt }]
    : [];

  return { system, messages };
}

/**
 * Build system + messages for targeted Prompt Coach follow-ups.
 */
function buildPromptRewritePrompt(petVoice = '', original = '', mode = 'more-specific', { lastImproved = '', expanded = false, extra = '' } = {}) {
  if (!REWRITE_MODES.includes(mode)) {
    throw new Error(`Invalid prompt rewrite mode: ${String(mode)}`);
  }

  const voice = typeof petVoice === 'string' && petVoice.trim()
    ? petVoice.trim()
    : 'Direct, practical, sharp companion.';

  const modeInstructions = {
    'shorter': 'Make the prompt noticeably tighter and remove fluff while preserving all core intent and constraints. Apply ONLY this change and output ONLY the rewritten prompt.',
    'add-examples': 'Add 1 or 2 concise few-shot input/output examples directly into the prompt. Apply ONLY this change and output ONLY the rewritten prompt.',
    'more-specific': 'Replace vague words, scope, and success criteria with concrete specifics. Apply ONLY this change and output ONLY the rewritten prompt.',
    'add-format': 'Add explicit output structure, formatting, and length bounds to the prompt. Apply ONLY this change and output ONLY the rewritten prompt.',
    'add-constraints': 'Add explicit boundaries, exclusions, and edge-case rules to the prompt. Apply ONLY this change and output ONLY the rewritten prompt.',
    'why': 'Explain concisely (<= 200 characters) WHY the last suggested improvements strengthen the prompt. Do NOT rewrite the prompt.',
  };

  const capLine = mode === 'why'
    ? `Strictly <= ${WHY_MAX_CHARS} characters total.`
    : (expanded
      ? 'Keep it focused and practical (length cap lifted for this single reply).'
      : `Keep the output concise and strictly <= ${DEFAULT_PROMPT_COACH_MAX_CHARS} characters.`);

  const system = [
    `Role: Prompt-engineering coach applying a single targeted edit. Companion voice: ${voice}`,
    `Task (${mode}): ${modeInstructions[mode]}`,
    'Constraints:',
    `- ${capLine}`,
    '- Plain text only (no markdown headings or code fences).',
    '- Do not repeat the original prompt verbatim without applying the requested change.',
  ].join('\n');

  const sourcePrompt = typeof original === 'string' ? original : '';
  const improvedCtx = typeof lastImproved === 'string' && lastImproved.trim()
    ? `\n\nLatest improved draft:\n${lastImproved.trim()}`
    : '';
  const extraNote = typeof extra === 'string' && extra.trim()
    ? `\n\nAdditional user detail: ${extra.trim()}`
    : '';

  const userContent = mode === 'why'
    ? `Original prompt:\n${sourcePrompt}${improvedCtx}`
    : `Base prompt to update:\n${lastImproved && lastImproved.trim() ? lastImproved.trim() : sourcePrompt}${extraNote}`;

  return {
    system,
    messages: [{ role: 'user', content: userContent }],
  };
}

function splitReviewSections(rawReply) {
  const normalized = typeof rawReply === 'string' ? rawReply.replace(/\r\n/g, '\n') : '';
  const headingMatch = REWRITE_SECTION_HEADING_RE.exec(normalized);
  const fenceRe = /```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g;
  const fenceMatch = fenceRe.exec(normalized);

  let critiquePart = normalized;
  let rewriteRaw = '';
  let hasRewriteSection = false;

  if (headingMatch) {
    hasRewriteSection = true;
    critiquePart = normalized.slice(0, headingMatch.index);
    rewriteRaw = normalized.slice(headingMatch.index + headingMatch[0].length);
    const qMatch = QUESTION_SECTION_HEADING_RE.exec(rewriteRaw);
    if (qMatch) {
      rewriteRaw = rewriteRaw.slice(0, qMatch.index);
    }
  } else if (fenceMatch) {
    hasRewriteSection = true;
    critiquePart = normalized.replace(/```[a-zA-Z0-9_-]*\n?[\s\S]*?```/g, '');
    rewriteRaw = fenceMatch[1] || '';
  }

  // Always exclude fenced code blocks and quoted > lines from critique portion before echo checks.
  critiquePart = critiquePart
    .replace(/```[a-zA-Z0-9_-]*\n?[\s\S]*?```/g, '')
    .replace(/^\s*>.*$/gm, '');

  const rewriteText = stripMarkdown(rewriteRaw, { preserveNewlines: true }).trim();
  if (!rewriteText) {
    hasRewriteSection = false;
  }

  return {
    critiquePart,
    rewriteText,
    hasRewriteSection,
  };
}

/**
 * Post-processes and enforces all Prompt Review structural, anti-praise, anti-echo, and cap guards.
 *
 * Returns:
 *   { ok: true, needsClarification: boolean, text, critiqueText, rewriteText }
 * OR
 *   { ok: false, reason, retryMessage }
 */
function postProcessPromptReviewReply(replyText, originalPrompt = '', options = {}) {
  const maxChars = Math.max(80, Number(options.maxChars) || DEFAULT_PROMPT_COACH_MAX_CHARS);
  const expanded = Boolean(options.expanded);
  const raw = typeof replyText === 'string' ? replyText.trim() : '';

  if (!raw) {
    return {
      ok: false,
      reason: 'empty',
      retryMessage: 'Review came back empty — please try again.',
    };
  }

  const origTrimmed = typeof originalPrompt === 'string' ? originalPrompt.trim() : '';
  const normOrig = normalizeForComparison(origTrimmed);
  const normWhole = normalizeForComparison(raw);

  // Exact identity is never acceptable, regardless of prompt length.
  if (normOrig.length > 0 && normWhole === normOrig) {
    return {
      ok: false,
      reason: 'verbatim-echo',
      retryMessage: 'Review just repeated your prompt without critiquing it — please retry.',
    };
  }

  const { critiquePart, rewriteText, hasRewriteSection } = splitReviewSections(raw);
  const hasIssueBullet = ISSUE_BULLET_RE.test(critiquePart);

  // Clarification-only escape hatch: <= 40 words, ends with "?", no praise phrases.
  const plainWholeSingleLine = stripMarkdown(raw, { preserveNewlines: false });
  const wholeWords = plainWholeSingleLine.split(/\s+/).filter(Boolean);
  const isClarificationCandidate = (
    (!hasIssueBullet || !hasRewriteSection) &&
    wholeWords.length > 0 &&
    wholeWords.length <= 40 &&
    plainWholeSingleLine.endsWith('?') &&
    !PRAISE_PHRASES_RE.test(plainWholeSingleLine)
  );

  if (isClarificationCandidate) {
    return {
      ok: true,
      needsClarification: true,
      text: plainWholeSingleLine,
      critiqueText: plainWholeSingleLine,
      rewriteText: '',
    };
  }

  // Structural guard (Correction #2): require at least one concrete issue bullet AND a rewrite/improved section.
  if (!hasIssueBullet || !hasRewriteSection) {
    const praiseTriggered = PRAISE_PHRASES_RE.test(plainWholeSingleLine);
    return {
      ok: false,
      reason: praiseTriggered ? 'empty-praise' : 'missing-structure',
      retryMessage: praiseTriggered
        ? 'Review rejected: empty praise with no concrete critique or rewrite. Please retry.'
        : 'Review lacked concrete issues and a rewrite section — please retry.',
    };
  }

  // Empty-praise phrase guard on critique portion.
  const normCritiqueText = stripMarkdown(critiquePart, { preserveNewlines: false });
  if (PRAISE_PHRASES_RE.test(normCritiqueText)) {
    return {
      ok: false,
      reason: 'empty-praise',
      retryMessage: 'Review rejected: contained empty praise instead of actionable issues. Please retry.',
    };
  }

  // Verbatim-echo guard (Correction #1):
  // - Skip similarity/critique-substring thresholds for prompts < 40 chars (exact identity already checked above).
  // - For prompts >= 40 chars: reject if critique contains >= 60% of original as contiguous substring,
  //   OR whole reply is >= 90% identical to original prompt.
  if (origTrimmed.length >= 40 && normOrig.length > 0) {
    if (stringSimilarity(normWhole, normOrig) >= 0.90) {
      return {
        ok: false,
        reason: 'verbatim-echo',
        retryMessage: 'Review echoed too much of your original prompt without enough changes — please retry.',
      };
    }

    const normCritiqueLower = normalizeForComparison(critiquePart);
    const lcsLen = longestCommonSubstringLength(normCritiqueLower, normOrig);
    if (lcsLen / normOrig.length >= 0.60) {
      return {
        ok: false,
        reason: 'critique-echo',
        retryMessage: 'Critique repeated too much of your prompt verbatim — please retry.',
      };
    }
  }

  let cleanReply = stripMarkdown(raw, { preserveNewlines: true });
  if (!expanded) {
    cleanReply = capToSentenceBoundary(cleanReply, maxChars);
  }

  return {
    ok: true,
    needsClarification: false,
    text: cleanReply,
    critiqueText: stripMarkdown(critiquePart, { preserveNewlines: true }),
    rewriteText,
  };
}

/**
 * Post-process targeted rewrite/why follow-up replies.
 */
function postProcessPromptRewriteReply(replyText, originalPrompt = '', mode = 'more-specific', options = {}) {
  const expanded = Boolean(options.expanded);
  const raw = typeof replyText === 'string' ? replyText.trim() : '';
  if (!raw) {
    return {
      ok: false,
      reason: 'empty',
      retryMessage: 'Rewrite came back empty — please try again.',
    };
  }

  let clean = stripMarkdown(raw, { preserveNewlines: mode !== 'why' });
  // Unwrap accidental "Rewrite:" / "Improved version:" prefix if the model added one on rewrite.
  if (mode !== 'why') {
    clean = clean.replace(/^(?:improved\s+version|rewritten\s+version|rewrite)\s*:\s*/i, '').trim();
  }

  const normOrig = normalizeForComparison(originalPrompt);
  const normClean = normalizeForComparison(clean);
  if (normOrig.length > 0 && normClean === normOrig) {
    return {
      ok: false,
      reason: 'verbatim-echo',
      retryMessage: 'Rewrite was identical to the input — please retry.',
    };
  }

  if (mode === 'why') {
    clean = capToSentenceBoundary(clean, WHY_MAX_CHARS);
    return { ok: true, mode, text: clean, rewriteText: '' };
  }

  const cap = Number(options.maxChars) || DEFAULT_PROMPT_COACH_MAX_CHARS;
  if (!expanded) {
    clean = capToSentenceBoundary(clean, cap);
  }
  return { ok: true, mode, text: clean, rewriteText: clean };
}

/**
 * Parse follow-up keyword command prefix in promptReview mode (case-insensitive).
 */
function parsePromptCoachCommand(text) {
  if (typeof text !== 'string') return { type: 'chat', text: '' };
  const trimmed = text.trim();
  if (!trimmed) return { type: 'empty', text: '' };
  const lower = trimmed.toLowerCase();

  if (lower === 'done' || lower === 'exit') {
    return { type: 'exit' };
  }
  if (lower === 'compare') {
    return { type: 'compare' };
  }
  if (lower === 'expand') {
    return { type: 'expand' };
  }
  if (lower === 'why' || lower.startsWith('why ')) {
    return { type: 'why', mode: 'why', extra: trimmed.slice(3).trim() };
  }
  if (lower === 'save') {
    return { type: 'save', title: null };
  }
  if (lower.startsWith('save as ')) {
    const rawTitle = trimmed.slice(8).trim();
    return {
      type: 'save',
      title: rawTitle ? rawTitle.slice(0, MAX_PROMPT_TITLE_CHARS).trim() : null,
    };
  }

  const rewriteKeywords = [
    ['shorter', 'shorter'],
    ['add examples', 'add-examples'],
    ['more specific', 'more-specific'],
    ['add format', 'add-format'],
    ['add constraints', 'add-constraints'],
  ];

  for (const [kw, mode] of rewriteKeywords) {
    if (lower === kw || lower.startsWith(`${kw} `) || lower.startsWith(`${kw}:`)) {
      return {
        type: 'rewrite',
        mode,
        extra: trimmed.slice(kw.length).replace(/^[:\s]+/, '').trim(),
      };
    }
  }

  return { type: 'clarification', text: trimmed };
}

/**
 * Produce concise Before/After blocks (<= 200 chars each).
 */
function formatCompareBlocks(beforeText = '', afterText = '', maxEach = COMPARE_MAX_CHARS) {
  const limit = Math.max(40, Number(maxEach) || COMPARE_MAX_CHARS);
  const cleanBefore = stripMarkdown(String(beforeText || ''), { preserveNewlines: false });
  const cleanAfter = stripMarkdown(String(afterText || ''), { preserveNewlines: false });
  const before = cleanBefore.length <= limit ? cleanBefore : `${cleanBefore.slice(0, limit - 3).trim()}...`;
  const after = cleanAfter.length <= limit ? cleanAfter : `${cleanAfter.slice(0, limit - 3).trim()}...`;
  return {
    before,
    after,
    text: `Before: ${before}\n\nAfter: ${after}`,
  };
}

function makePromptId(now = Date.now()) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `pm_${Number(now).toString(36)}_${rand}`;
}

function deriveDefaultTitle(body) {
  const oneLine = String(body || '').replace(/\s+/g, ' ').trim();
  if (!oneLine) return 'Saved prompt';
  return oneLine.slice(0, DEFAULT_TITLE_PREVIEW_CHARS).trim();
}

/**
 * Pure prompt library helpers.
 */
function addPrompt(library = [], item = {}, now = Date.now()) {
  const list = Array.isArray(library) ? library : [];
  if (list.length >= MAX_PROMPT_LIBRARY_ENTRIES) {
    return {
      ok: false,
      reason: 'full',
      message: `Prompt library is full (max ${MAX_PROMPT_LIBRARY_ENTRIES} entries). Delete one first.`,
      library: list,
      entry: null,
    };
  }

  const body = typeof item?.body === 'string' ? item.body.trim() : '';
  if (!body) {
    return {
      ok: false,
      reason: 'empty-body',
      message: 'Cannot save an empty prompt.',
      library: list,
      entry: null,
    };
  }

  const rawTitle = typeof item?.title === 'string' ? item.title.trim() : '';
  const title = (rawTitle || deriveDefaultTitle(body)).slice(0, MAX_PROMPT_TITLE_CHARS).trim();
  const id = typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : makePromptId(now);
  const entry = {
    id,
    title,
    body,
    updatedAt: Number.isFinite(now) ? now : Date.now(),
  };

  return {
    ok: true,
    entry,
    library: [...list, entry],
  };
}

function updatePrompt(library = [], id, patch = {}, now = Date.now()) {
  const list = Array.isArray(library) ? library : [];
  const idx = list.findIndex((item) => item && item.id === id);
  if (idx === -1) {
    return { ok: false, reason: 'not-found', entry: null, library: list };
  }
  const existing = list[idx];
  const nextBody = typeof patch.body === 'string' && patch.body.trim() ? patch.body.trim() : existing.body;
  const nextTitle = typeof patch.title === 'string' && patch.title.trim()
    ? patch.title.trim().slice(0, MAX_PROMPT_TITLE_CHARS)
    : existing.title;
  const updated = {
    ...existing,
    title: nextTitle,
    body: nextBody,
    updatedAt: Number.isFinite(now) ? now : Date.now(),
  };
  const nextList = list.slice();
  nextList[idx] = updated;
  return { ok: true, entry: updated, library: nextList };
}

function removePrompt(library = [], id) {
  const list = Array.isArray(library) ? library : [];
  const nextList = list.filter((item) => item && item.id !== id);
  return {
    removed: nextList.length !== list.length,
    library: nextList,
  };
}

function searchPrompts(library = [], query = '') {
  const list = Array.isArray(library) ? library.filter(Boolean) : [];
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const filtered = q
    ? list.filter((item) => (
      String(item.title || '').toLowerCase().includes(q) ||
      String(item.body || '').toLowerCase().includes(q)
    ))
    : list.slice();
  return filtered.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

module.exports = {
  DEFAULT_PROMPT_COACH_MAX_CHARS,
  WHY_MAX_CHARS,
  COMPARE_MAX_CHARS,
  MAX_PROMPT_LIBRARY_ENTRIES,
  MAX_PROMPT_TITLE_CHARS,
  REWRITE_MODES,
  PROMPT_REVIEW_CHECKLIST,
  PRAISE_PHRASES_RE,
  buildPromptReviewPrompt,
  buildPromptRewritePrompt,
  postProcessPromptReviewReply,
  postProcessPromptRewriteReply,
  parsePromptCoachCommand,
  formatCompareBlocks,
  addPrompt,
  updatePrompt,
  removePrompt,
  searchPrompts,
};
