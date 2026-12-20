// Pure Prompt Coach engine: enhancer prompts, post-processing guards, anti-artifact guard,
// keyword routing, and library helpers.
// No fs, Electron, logging, or timers.

const { stripMarkdown, capToSentenceBoundary } = require('./prompts');

const DEFAULT_PROMPT_COACH_MAX_CHARS = 400;
const WHY_MAX_CHARS = 200;
const COMPARE_MAX_CHARS = 200;
const ADDED_LINE_MAX_CHARS = 80;
const MAX_PROMPT_LIBRARY_ENTRIES = 100;
const MAX_PROMPT_TITLE_CHARS = 60;
const DEFAULT_TITLE_PREVIEW_CHARS = 40;

const ANTI_ARTIFACT_RETRY_REMINDER =
  'rewrite the prompt, not the answer; do not output code or the artifact.';

const REWRITE_MODES = Object.freeze([
  'shorter',
  'add-examples',
  'more-specific',
  'add-format',
  'add-constraints',
  'add-vibe',
  'why',
  'finalize',
]);

const PRAISE_PHRASES_RE = /\b(?:looks great|no issues|well[- ]written|already perfect|nothing to improve|no improvements needed)\b|(?<!not\s)(?<!isn['’]t\s)(?<!far from\s)\bperfect\b/i;

// Matches "Improved prompt:", "Updated prompt:", "Improved version:", "Rewrite:", etc.
const IMPROVED_HEADING_RE = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*{1,2})?(?:\d+[.)]\s*)?(?:updated(?:\s+prompt)?|improved(?:\s+prompt|\s+version)?|rewritten(?:\s+improved)?(?:\s+prompt|\s+version)?|rewrite|suggested\s+prompt)(?:\*{1,2})?\s*:/im;

// Matches optional "Added:" / "2. Added:" line
const ADDED_LINE_RE = /(?:^|\n)\s*(?:\*{1,2})?(?:\d+[.)]\s*)?added(?:\*{1,2})?\s*:\s*([^\n]+)/im;

// Matches optional trailing clarifying question line (including "3. Optional: ...")
const QUESTION_LINE_RE = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*{1,2})?(?:\d+[.)]\s*)?(?:optional(?:\s+(?:clarifying\s+)?question)?|clarifying\s+question|question)\*{0,2}\s*:\s*([^\n]+)/im;

// Matches code / artifact implementations (must NOT trigger on natural-language coding prompts)
const ARTIFACT_PATTERNS = [
  // C / C++ / Java / C# / Go / Rust function definition with body brace or arrow
  /\b(?:int|float|double|void|char|bool|long|short|unsigned|const\s+\w+|string|std::\w+|auto|static|public|private|protected|func|fn)\s+[a-zA-Z_]\w*\s*\([^()\n]*\)\s*(?:\{|->)/m,
  // JavaScript / TypeScript function declaration
  /\bfunction\s+[a-zA-Z_]\w*\s*\([^()\n]*\)\s*\{/m,
  // JS / TS arrow function assignment
  /\b(?:const|let|var)\s+[a-zA-Z_]\w*\s*=\s*(?:async\s*)?(?:\([^()\n]*\)|[a-zA-Z_]\w*)\s*=>/m,
  // Python def / class block
  /^\s*(?:async\s+)?def\s+[a-zA-Z_]\w*\s*\([^()\n]*\)\s*:/m,
  /^\s*class\s+[a-zA-Z_]\w*(?:\([^()\n]*\))?\s*:/m,
  // Preprocessor / imports typical of pasted code solutions
  /^\s*#include\s*<[^>\n]+>/m,
  // Embedded image / SVG artifact output
  /<svg[\s>]|<img[\s>]|data:image\//i,
];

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
 * Detect whether a candidate "Improved prompt" / "Updated prompt" text looks like
 * a finished code implementation or artifact instead of an instruction/prompt.
 */
function looksLikeArtifact(text) {
  if (typeof text !== 'string') return false;
  const raw = text.trim();
  if (!raw) return false;

  // Fenced code block that contains code-like tokens is an implementation artifact.
  const fenceMatches = [...raw.matchAll(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g)];
  for (const m of fenceMatches) {
    const inner = (m[1] || '').trim();
    if (/[{};]|=>|\breturn\b|\bdef\b|\bfunction\b|\bclass\b|\b#include\b/.test(inner)) {
      return true;
    }
  }

  for (const re of ARTIFACT_PATTERNS) {
    if (re.test(raw)) return true;
  }

  // Fallback check: brace block with a return statement.
  if (/\{[\s\S]*\breturn\b[\s\S]*;[\s\S]*\}/.test(raw)) {
    return true;
  }

  return false;
}

/**
 * Build a short, safe fallback prompt when artifact retries still fail.
 */
function buildFallbackPrompt(originalPrompt = '') {
  const clean = stripMarkdown(String(originalPrompt || ''), { preserveNewlines: false })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
    .replace(/[.?!]+$/, '');
  const subject = clean || 'Complete the requested task';
  return `Improved prompt: ${subject}. Specify the desired style, key constraints, audience, and expected output format clearly.\nAdded: generic clarity framing (kept it simple)`;
}

/**
 * Build system prompt + messages for Prompt Enhancer mode ('promptReview').
 * The system prompt is itself a clean prompt-engineering example: role, rules,
 * output format, and anti-patterns.
 */
function buildPromptReviewPrompt(
  petVoice = '',
  userPrompt = null,
  { expanded = false, maxChars = DEFAULT_PROMPT_COACH_MAX_CHARS, retryReminder = '' } = {},
) {
  const voice = typeof petVoice === 'string' && petVoice.trim()
    ? petVoice.trim()
    : 'Direct, practical, creative companion.';
  const limit = Number(maxChars) || DEFAULT_PROMPT_COACH_MAX_CHARS;
  const capRule = expanded
    ? 'Length cap: temporarily expanded for this single reply (keep it focused and copy-pasteable).'
    : `Length cap: keep "Improved prompt:" <= ${limit} characters total unless the user says "expand".`;

  const lines = [
    `Role: You improve and enrich prompts. You never answer the prompt and never output the thing the prompt asks for. You never output the artifact. Companion voice: ${voice}`,
    '',
    'Rules:',
    '- Detect the user\'s intent and subject from the prompt.',
    '- Keep that intent; do NOT change the subject or add unrelated features.',
    '- Add 2-4 concrete, tasteful specifics when the prompt is vague: style/vibe, setting, lighting/mood, audience, format/length, and constraints (as relevant to the subject).',
    '- For code prompts add: language, function name, inputs/outputs, constraints, and expected format; never output the code itself.',
    '- Do not invent requirements that contradict the user\'s ask.',
    '- If the prompt is already detailed, tighten wording and fill only real gaps.',
    '- Prefer enriching with sensible defaults over asking questions.',
    `- ${capRule}`,
    '',
    'Output Format (plain text, copy-pasteable as-is, no markdown code fences):',
    '1. Improved prompt: <the enhanced, directly usable prompt>',
    '2. Added: <optional short summary of what you added, <= 80 chars>',
    '3. Optional: at most one clarifying question, ONLY if the intent is truly impossible to enrich without it.',
    '',
    'Anti-patterns (NEVER do these):',
    '- Never output the artifact (no image, no story, no finished answer, no code implementation or function definition).',
    '- Never repeat the user prompt verbatim without improving it.',
    '- Never use empty praise ("looks great", "no issues", "perfect", "well written").',
    '- Never include rigid critique templates, grades, or multi-bullet issue lists.',
  ];

  if (typeof retryReminder === 'string' && retryReminder.trim()) {
    lines.push('', `IMPORTANT RETRY INSTRUCTION: ${retryReminder.trim()}`);
  }

  const system = lines.join('\n');

  const messages = typeof userPrompt === 'string' && userPrompt.length > 0
    ? [{ role: 'user', content: userPrompt }]
    : [];

  return { system, messages };
}

/**
 * Build system + messages for targeted Prompt Enhancer follow-ups and Turn-2 finalize.
 */
function buildPromptRewritePrompt(
  petVoice = '',
  original = '',
  mode = 'more-specific',
  { lastImproved = '', expanded = false, extra = '', answers = [], retryReminder = '' } = {},
) {
  if (!REWRITE_MODES.includes(mode)) {
    throw new Error(`Invalid prompt rewrite mode: ${String(mode)}`);
  }

  const voice = typeof petVoice === 'string' && petVoice.trim()
    ? petVoice.trim()
    : 'Direct, practical, creative companion.';

  const modeInstructions = {
    'shorter': 'Make the prompt noticeably tighter and remove fluff while preserving intent and constraints. Output ONLY the improved prompt.',
    'add-examples': 'Add 1 or 2 concise input/output examples directly into the prompt instructions. Output ONLY the improved prompt.',
    'more-specific': 'Replace vague words, scope, and success criteria with concrete specifics. Output ONLY the improved prompt.',
    'add-format': 'Add explicit output structure, formatting, and length bounds to the prompt. Output ONLY the improved prompt.',
    'add-constraints': 'Add explicit boundaries, exclusions, and edge-case rules to the prompt. Output ONLY the improved prompt.',
    'add-vibe': 'Enrich the prompt with tasteful style, mood, setting, and lighting/tone details matching the subject. Output ONLY the improved prompt.',
    'why': `Explain concisely (<= ${WHY_MAX_CHARS} characters) WHY the last edits strengthen the prompt. Do NOT rewrite the prompt.`,
    'finalize': 'Consolidate the original prompt and the user\'s clarifying answer(s) into ONE copy-pasteable improved prompt. Start cleanly with "Updated prompt:". Do NOT ask another question. Do NOT include any critique template.',
  };

  const capLine = mode === 'why'
    ? `Strictly <= ${WHY_MAX_CHARS} characters total.`
    : (expanded
      ? 'Keep it focused and copy-pasteable (length cap lifted for this single reply).'
      : `Keep the output concise and strictly <= ${DEFAULT_PROMPT_COACH_MAX_CHARS} characters.`);

  const lines = [
    `Role: You improve and enrich prompts. You never answer the prompt and never output the artifact or code. Companion voice: ${voice}`,
    `Task (${mode}): ${modeInstructions[mode]}`,
    'Constraints:',
    `- ${capLine}`,
    '- Output the improved PROMPT instruction only (never code, function definitions, or the finished artifact).',
    '- Plain text only (no markdown headings or code fences).',
    '- Do not repeat the input prompt verbatim without applying the requested update.',
  ];

  if (typeof retryReminder === 'string' && retryReminder.trim()) {
    lines.push(`IMPORTANT RETRY INSTRUCTION: ${retryReminder.trim()}`);
  }

  const system = lines.join('\n');

  const sourcePrompt = typeof original === 'string' ? original.trim() : '';
  const improvedCtx = typeof lastImproved === 'string' && lastImproved.trim()
    ? `\n\nLatest improved draft:\n${lastImproved.trim()}`
    : '';
  const answerList = Array.isArray(answers)
    ? answers.map((a) => String(a || '').trim()).filter(Boolean)
    : [];
  const answersCtx = answerList.length > 0
    ? `\n\nUser clarifying answer(s):\n${answerList.map((a) => `- ${a}`).join('\n')}`
    : '';
  const extraNote = typeof extra === 'string' && extra.trim()
    ? `\n\nAdditional user detail: ${extra.trim()}`
    : '';

  let userContent;
  if (mode === 'why') {
    userContent = `Original prompt:\n${sourcePrompt}${improvedCtx}`;
  } else if (mode === 'finalize') {
    userContent = `Original prompt:\n${sourcePrompt}${improvedCtx}${answersCtx}${extraNote}`;
  } else {
    userContent = `Base prompt to update:\n${lastImproved && lastImproved.trim() ? lastImproved.trim() : sourcePrompt}${extraNote}`;
  }

  return {
    system,
    messages: [{ role: 'user', content: userContent }],
  };
}

/**
 * Parse enhancer response into { improvedRaw, addedText, questionText, hasImprovedSection }.
 */
function parseEnhancerSections(rawReply) {
  const normalized = typeof rawReply === 'string' ? rawReply.replace(/\r\n/g, '\n') : '';
  const headingMatch = IMPROVED_HEADING_RE.exec(normalized);
  const addedMatch = ADDED_LINE_RE.exec(normalized);
  const qMatch = QUESTION_LINE_RE.exec(normalized);

  let improvedRaw = '';
  let hasImprovedSection = false;

  if (headingMatch) {
    hasImprovedSection = true;
    improvedRaw = normalized.slice(headingMatch.index + headingMatch[0].length);
    // Cut at Added: or Question: line if present
    const cutMarkers = [];
    const relAdded = ADDED_LINE_RE.exec(improvedRaw);
    if (relAdded) cutMarkers.push(relAdded.index);
    const relQ = QUESTION_LINE_RE.exec(improvedRaw);
    if (relQ) cutMarkers.push(relQ.index);
    if (cutMarkers.length > 0) {
      improvedRaw = improvedRaw.slice(0, Math.min(...cutMarkers));
    }
    // Also detect a trailing standalone question paragraph (single line ending with '?')
    if (!qMatch) {
      const lines = improvedRaw.trim().split('\n');
      if (lines.length > 1) {
        const lastLine = lines[lines.length - 1].trim();
        if (lastLine.endsWith('?') && lastLine.split(/\s+/).length <= 35) {
          improvedRaw = lines.slice(0, -1).join('\n');
          return {
            improvedRaw: improvedRaw.trim(),
            addedText: addedMatch ? stripMarkdown(addedMatch[1], { preserveNewlines: false }).trim() : '',
            questionText: stripMarkdown(lastLine, { preserveNewlines: false }).trim(),
            hasImprovedSection: Boolean(improvedRaw.trim()),
          };
        }
      }
    }
  } else {
    improvedRaw = normalized;
    if (addedMatch) {
      improvedRaw = improvedRaw.replace(addedMatch[0], '');
    }
    if (qMatch) {
      improvedRaw = improvedRaw.replace(qMatch[0], '');
    }
  }

  return {
    improvedRaw: improvedRaw.trim(),
    addedText: addedMatch ? stripMarkdown(addedMatch[1], { preserveNewlines: false }).trim() : '',
    questionText: qMatch ? stripMarkdown(qMatch[1], { preserveNewlines: false }).trim() : '',
    hasImprovedSection,
  };
}

/**
 * Post-processes and enforces Prompt Enhancer guards (anti-artifact, anti-praise,
 * anti-echo, optional single clarifying question, and char cap).
 *
 * Returns:
 *   { ok: true, needsClarification: boolean, text, rewriteText, addedText, questionText }
 * OR
 *   { ok: false, reason, retryMessage, fallbackText? }
 */
function postProcessPromptReviewReply(replyText, originalPrompt = '', options = {}) {
  const maxChars = Math.max(80, Number(options.maxChars) || DEFAULT_PROMPT_COACH_MAX_CHARS);
  const expanded = Boolean(options.expanded);
  const raw = typeof replyText === 'string' ? replyText.trim() : '';

  if (!raw) {
    return {
      ok: false,
      reason: 'empty',
      retryMessage: 'Enhancement came back empty — please try again.',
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
      retryMessage: 'That just repeated your prompt without improving it — please retry.',
    };
  }

  const parsed = parseEnhancerSections(raw);
  const rawCandidateForArtifactCheck = parsed.hasImprovedSection ? parsed.improvedRaw : raw;

  // Anti-artifact guard (MUST check before stripping markdown fences!)
  if (looksLikeArtifact(rawCandidateForArtifactCheck) || looksLikeArtifact(raw)) {
    return {
      ok: false,
      reason: 'artifact-detected',
      retryMessage: ANTI_ARTIFACT_RETRY_REMINDER,
      fallbackText: buildFallbackPrompt(originalPrompt),
    };
  }

  const cleanImproved = stripMarkdown(parsed.improvedRaw, { preserveNewlines: true })
    .replace(/^(?:improved\s+prompt|updated\s+prompt|rewritten\s+prompt|improved\s+version|rewrite)\s*:\s*/i, '')
    .trim();

  // Check if reply is a pure single clarifying question (<= 40 words, ends with "?", no praise)
  const plainWholeSingleLine = stripMarkdown(raw, { preserveNewlines: false });
  const wholeWords = plainWholeSingleLine.split(/\s+/).filter(Boolean);
  if (
    !parsed.hasImprovedSection &&
    wholeWords.length > 0 &&
    wholeWords.length <= 40 &&
    plainWholeSingleLine.endsWith('?') &&
    !PRAISE_PHRASES_RE.test(plainWholeSingleLine)
  ) {
    return {
      ok: true,
      needsClarification: true,
      text: plainWholeSingleLine,
      rewriteText: '',
      addedText: '',
      questionText: plainWholeSingleLine,
    };
  }

  // Empty-praise guard
  if (!cleanImproved && PRAISE_PHRASES_RE.test(plainWholeSingleLine)) {
    return {
      ok: false,
      reason: 'empty-praise',
      retryMessage: 'Enhancement rejected: empty praise with no improved prompt. Please retry.',
    };
  }
  if (!parsed.hasImprovedSection && PRAISE_PHRASES_RE.test(plainWholeSingleLine) && wholeWords.length <= 16) {
    return {
      ok: false,
      reason: 'empty-praise',
      retryMessage: 'Enhancement rejected: empty praise with no improved prompt. Please retry.',
    };
  }

  const improvedText = cleanImproved || plainWholeSingleLine;
  if (!improvedText) {
    return {
      ok: false,
      reason: 'empty',
      retryMessage: 'Enhancement came back empty — please try again.',
    };
  }

  // Reject if the improved prompt itself is identical to the original
  const normImproved = normalizeForComparison(improvedText);
  if (normOrig.length > 0 && normImproved === normOrig) {
    return {
      ok: false,
      reason: 'verbatim-echo',
      retryMessage: 'Improved prompt was identical to your original — please retry.',
    };
  }

  // For long prompts (>= 40 chars), reject near-identical whole replies
  if (origTrimmed.length >= 40 && normOrig.length > 0 && stringSimilarity(normImproved, normOrig) >= 0.92) {
    return {
      ok: false,
      reason: 'verbatim-echo',
      retryMessage: 'Enhancement echoed too much of your original prompt without adding detail — please retry.',
    };
  }

  const cappedImproved = expanded
    ? improvedText
    : capToSentenceBoundary(improvedText, maxChars);

  const outLines = [`Improved prompt: ${cappedImproved}`];
  let addedText = parsed.addedText || '';
  if (addedText) {
    if (addedText.length > ADDED_LINE_MAX_CHARS) {
      addedText = `${addedText.slice(0, ADDED_LINE_MAX_CHARS - 3).trim()}...`;
    }
    outLines.push(`Added: ${addedText}`);
  }

  let questionText = parsed.questionText || '';
  let needsClarification = false;
  if (questionText) {
    const qWords = questionText.split(/\s+/).filter(Boolean);
    if (qWords.length <= 40 && !PRAISE_PHRASES_RE.test(questionText)) {
      if (!questionText.endsWith('?')) {
        questionText = `${questionText.replace(/[.!]+$/, '')}?`;
      }
      outLines.push(questionText);
      needsClarification = true;
    } else {
      questionText = '';
    }
  }

  return {
    ok: true,
    needsClarification,
    text: outLines.join('\n'),
    rewriteText: cappedImproved,
    addedText,
    questionText,
  };
}

/**
 * Post-process targeted rewrite / why / finalize follow-up replies.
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

  // Anti-artifact guard for all prompt-producing rewrite modes (including finalize).
  if (mode !== 'why' && looksLikeArtifact(raw)) {
    return {
      ok: false,
      reason: 'artifact-detected',
      retryMessage: ANTI_ARTIFACT_RETRY_REMINDER,
      fallbackText: buildFallbackPrompt(originalPrompt),
    };
  }

  let clean = stripMarkdown(raw, { preserveNewlines: mode !== 'why' });
  if (mode !== 'why') {
    clean = clean
      .replace(/^(?:updated\s+prompt|improved\s+prompt|improved\s+version|rewritten\s+version|rewritten\s+prompt|rewrite)\s*:\s*/i, '')
      .trim();
  }

  if (mode === 'finalize') {
    // Strip any accidental trailing clarifying question on finalize (never ask another question).
    const qMatch = QUESTION_LINE_RE.exec(clean);
    if (qMatch) {
      clean = clean.slice(0, qMatch.index).trim();
    }
    const addedMatch = ADDED_LINE_RE.exec(clean);
    if (addedMatch) {
      clean = clean.replace(addedMatch[0], '').trim();
    }
  }

  const normOrig = normalizeForComparison(originalPrompt);
  const normClean = normalizeForComparison(clean);
  if (mode !== 'finalize' && normOrig.length > 0 && normClean === normOrig) {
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
  const body = expanded ? clean : capToSentenceBoundary(clean, cap);
  if (mode === 'finalize') {
    return {
      ok: true,
      mode,
      text: `Updated prompt: ${body}`,
      rewriteText: body,
    };
  }

  return { ok: true, mode, text: body, rewriteText: body };
}

/**
 * Parse follow-up keyword command prefix in promptReview mode (case-insensitive).
 */
function parsePromptCoachCommand(text) {
  if (typeof text !== 'string') return { type: 'chat', text: '' };
  const trimmed = text.trim();
  if (!trimmed) return { type: 'empty', text: '' };
  const lower = trimmed.toLowerCase();

  if (lower === '/clear') {
    return { type: 'clear' };
  }
  if (lower === 'done' || lower === 'exit' || lower === '/exit' || lower === '/cancel') {
    return { type: 'exit' };
  }
  if (lower.startsWith('/')) {
    return { type: 'unknown-command', text: trimmed };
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
    ['add-vibe', 'add-vibe'],
    ['add vibe', 'add-vibe'],
    ['more vibe', 'add-vibe'],
    ['vibe', 'add-vibe'],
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

function createPromptReviewSessionState() {
  return {
    phase: 'initial', // 'initial' | 'awaitingClarify' | 'finalized'
    originalText: '',
    originalPreview200: '',
    lastImprovedText: '',
    needsClarification: false,
    answers: [],
  };
}

/**
 * Pure turn router for Prompt Enhancer mode:
 * - awaitingClarify + non-keyword -> finalize with answer
 * - finalized / initial (no pending question) + non-keyword -> enhance as a NEW prompt immediately
 * - follow-up keyword -> targeted rewrite / why / compare / expand / save
 * - /clear, /exit, /cancel, done, unknown /... -> local exit/reset/error without LLM
 */
function routePromptReviewTurn(session = {}, rawInput = '') {
  const cmd = parsePromptCoachCommand(rawInput);
  if (cmd.type === 'empty') {
    return { action: 'empty', cmd, needsLlm: false };
  }
  if (cmd.type === 'clear') {
    return { action: 'clear', cmd, needsLlm: false, message: 'Cleared prompt review.' };
  }
  if (cmd.type === 'exit') {
    return { action: 'exit', cmd, needsLlm: false };
  }
  if (cmd.type === 'unknown-command') {
    return {
      action: 'unknown-command',
      cmd,
      needsLlm: false,
      error: 'Unknown command. Try /clear or re-open prompt review.',
    };
  }
  if (cmd.type === 'expand' || cmd.type === 'compare' || cmd.type === 'save') {
    return { action: cmd.type, cmd, needsLlm: false };
  }

  if (cmd.type === 'clarification') {
    const phase = session?.phase || 'initial';
    if (phase === 'awaitingClarify' || Boolean(session?.needsClarification)) {
      return {
        action: 'finalize',
        cmd,
        needsLlm: true,
        promptCoachAction: 'finalize',
        answerText: cmd.text,
      };
    }
    return {
      action: 'review',
      cmd,
      needsLlm: true,
      promptCoachAction: 'review',
      isNewPrompt: true,
      newPromptText: cmd.text,
    };
  }

  return {
    action: cmd.mode,
    cmd,
    needsLlm: true,
    promptCoachAction: cmd.mode,
  };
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
  ADDED_LINE_MAX_CHARS,
  MAX_PROMPT_LIBRARY_ENTRIES,
  MAX_PROMPT_TITLE_CHARS,
  ANTI_ARTIFACT_RETRY_REMINDER,
  REWRITE_MODES,
  PRAISE_PHRASES_RE,
  looksLikeArtifact,
  buildFallbackPrompt,
  buildPromptReviewPrompt,
  buildPromptRewritePrompt,
  postProcessPromptReviewReply,
  postProcessPromptRewriteReply,
  parsePromptCoachCommand,
  createPromptReviewSessionState,
  routePromptReviewTurn,
  formatCompareBlocks,
  addPrompt,
  updatePrompt,
  removePrompt,
  searchPrompts,
};
