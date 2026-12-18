// Pure coding helper prompt builders and reply post-processors.
// No fs, Electron, logging, or timers.

const SAFE_JOURNAL_CATEGORIES = ['coding', 'browser', 'comms', 'docs', 'media', 'other'];

/**
 * Strip markdown syntax cleanly while preserving helpful line structure.
 */
function stripMarkdown(text, { preserveNewlines = false } = {}) {
  if (typeof text !== 'string') return '';
  let out = text.replace(/\r\n/g, '\n');
  // Remove fenced code delimiters while retaining inner text.
  out = out.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, '$1');
  // Unwrap inline code ticks.
  out = out.replace(/`([^`]*)`/g, '$1');
  // Remove heading prefixes.
  out = out.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  // Unwrap bold/italic emphasis markers.
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
  out = out.replace(/\*\*([^*]+)\*\*/g, '$1');
  out = out.replace(/(^|[^\w*])\*([^*\n]+)\*([^\w*]|$)/g, '$1$2$3');
  out = out.replace(/__([^_]+)__/g, '$1');
  // Replace markdown links [label](url) with label only.
  out = out.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  if (preserveNewlines) {
    out = out
      .split('\n')
      .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
      .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
      .join('\n')
      .trim();
  } else {
    out = out.replace(/\s+/g, ' ').trim();
  }
  return out;
}

/**
 * Cap text cleanly at a sentence (or word) boundary <= maxChars.
 */
function capToSentenceBoundary(text, maxChars = 400) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) return '';
  const limit = Math.max(20, Number(maxChars) || 400);
  if (clean.length <= limit) return clean;

  const slice = clean.slice(0, limit);
  // Prefer finishing on a sentence-ending punctuation mark.
  const sentenceMatches = [...slice.matchAll(/[.!?](?=\s|$)/g)];
  if (sentenceMatches.length > 0) {
    const lastIdx = sentenceMatches[sentenceMatches.length - 1].index;
    if (lastIdx >= Math.floor(limit * 0.35)) {
      return slice.slice(0, lastIdx + 1).trim();
    }
  }
  // Fall back to newline boundary if multiline.
  const lastNewline = slice.lastIndexOf('\n');
  if (lastNewline >= Math.floor(limit * 0.45)) {
    return slice.slice(0, lastNewline).trim();
  }
  // Fall back to last whitespace word boundary.
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(limit * 0.5) ? slice.slice(0, lastSpace).trim() : slice.trim();
  return cut.replace(/[,;:\-]+$/, '').trim();
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content }));
}

function detectSolveRequest(userText) {
  if (typeof userText !== 'string') return false;
  return /\bjust tell me\b/i.test(userText);
}

/**
 * Build system + messages for Rubber Duck debugging mode.
 */
function buildDuckPrompt(petVoice = '', conversation = []) {
  const voice = typeof petVoice === 'string' && petVoice.trim()
    ? petVoice.trim()
    : 'Warm, curious, steady companion.';

  const system = [
    `You are acting as a patient rubber-duck debugging partner. Personality voice: ${voice}`,
    'Rules you MUST follow on every turn unless the user explicitly writes "just tell me":',
    '1. Do NOT solve the problem, suggest fixes, or write code unprompted.',
    '2. Ask AT MOST ONE short clarifying question per reply, under 15 words total.',
    '3. Ask about expected vs actual behavior, assumptions, inputs, or what they already tried.',
    '4. Occasionally reflect the user explanation back in one brief phrase before your question.',
    '5. Only give a direct answer if the user explicitly says "just tell me".',
    '6. Plain text only. No markdown, no lists, no code blocks.',
  ].join('\n');

  return {
    system,
    messages: normalizeMessages(conversation),
  };
}

/**
 * Post-process rubber duck reply: strip markdown, and unless user asked "just tell me",
 * keep to a single clarifying question/sentence capped at <= 15 words.
 */
function postProcessDuckReply(replyText, { userAskedForSolution = false, maxSolvedChars = 400 } = {}) {
  const plain = stripMarkdown(replyText, { preserveNewlines: false });
  if (!plain) return 'What did you expect to happen instead?';

  if (userAskedForSolution) {
    return capToSentenceBoundary(plain, maxSolvedChars);
  }

  // Isolate the first question if present, otherwise first sentence.
  const qIdx = plain.indexOf('?');
  let target = plain;
  if (qIdx !== -1) {
    // Check if there's an earlier sentence before the question; keep the question sentence cleanly.
    const prefix = plain.slice(0, qIdx + 1).trim();
    const prefixWords = prefix.split(/\s+/).filter(Boolean);
    if (prefixWords.length <= 15) {
      target = prefix;
    } else {
      // Take the sentence ending at qIdx if possible.
      const prevEnd = Math.max(
        prefix.lastIndexOf('.', qIdx - 1),
        prefix.lastIndexOf('!', qIdx - 1),
      );
      const justQuestion = prevEnd !== -1 ? prefix.slice(prevEnd + 1).trim() : prefix;
      target = justQuestion;
    }
  } else {
    const firstSentence = plain.match(/^[^.!?]+[.!?]?/);
    target = firstSentence ? firstSentence[0].trim() : plain;
  }

  const words = target.split(/\s+/).filter(Boolean);
  if (words.length <= 15) {
    return target;
  }
  const truncated = words.slice(0, 15).join(' ').replace(/[,;:.!?]+$/, '');
  return qIdx !== -1 ? `${truncated}?` : `${truncated}?`;
}

/**
 * Build system + messages for one-shot Explain-this-clipboard mode.
 * Snippet is placed only in the user message, never in the system prompt.
 */
function buildExplainPrompt(petVoice = '', snippet = '') {
  const voice = typeof petVoice === 'string' && petVoice.trim()
    ? petVoice.trim()
    : 'Clear, helpful desktop companion.';

  const system = [
    `Explain a short code or error snippet in plain, friendly language. Personality voice: ${voice}`,
    'Rules:',
    '1. Explain what it does or means in 2-3 clear sentences.',
    '2. Add one concrete next-step suggestion.',
    '3. Do NOT echo the snippet verbatim back to the user.',
    '4. Plain text only (no markdown headings or code fences). Keep the reply under 420 characters.',
  ].join('\n');

  const safeSnippet = typeof snippet === 'string' ? snippet : '';
  return {
    system,
    messages: [{ role: 'user', content: safeSnippet }],
  };
}

/**
 * Remove any accidental verbatim snippet leakage from explain output and cap length.
 */
function postProcessExplainReply(replyText, originalSnippet = '', maxChars = 420) {
  let plain = stripMarkdown(replyText, { preserveNewlines: false });
  if (!plain) return '';

  const trimmedSnippet = typeof originalSnippet === 'string' ? originalSnippet.trim() : '';
  if (trimmedSnippet.length >= 16) {
    const normSnippet = trimmedSnippet.replace(/\s+/g, ' ').trim();
    if (normSnippet.length >= 16) {
      // Remove direct match of full snippet or long contiguous slice (>= 65% of snippet)
      const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const lowerPlain = plain.toLowerCase();
      const lowerSnip = normSnippet.toLowerCase();
      if (lowerPlain.includes(lowerSnip)) {
        plain = plain.replace(new RegExp(escapeRegExp(normSnippet), 'gi'), 'the snippet');
      } else {
        const probeLen = Math.max(16, Math.floor(lowerSnip.length * 0.65));
        for (let i = 0; i + probeLen <= lowerSnip.length; i += Math.max(4, Math.floor(probeLen / 4))) {
          const chunk = normSnippet.slice(i, i + probeLen);
          const idx = plain.toLowerCase().indexOf(chunk.toLowerCase());
          if (idx !== -1) {
            plain = `${plain.slice(0, idx)}the snippet${plain.slice(idx + chunk.length)}`;
            break;
          }
        }
      }
      plain = plain.replace(/\s+/g, ' ').trim();
    }
  }

  return capToSentenceBoundary(plain, maxChars);
}

/**
 * Strip URLs, emails, and file-path-like tokens from short derived strings.
 */
function sanitizeDerivedText(value, maxLen = 40) {
  if (typeof value !== 'string') return '';
  let clean = value
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '')
    .replace(/[a-zA-Z]:\\[^\s]+/g, '')
    .replace(/\/[\w./-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length > maxLen) clean = clean.slice(0, maxLen).trim();
  return clean;
}

function sanitizeDerivedJournalInput(derived = {}) {
  const safeMinutes = {};
  const rawCats = derived?.minutesByCategory && typeof derived.minutesByCategory === 'object'
    ? derived.minutesByCategory
    : {};
  for (const cat of SAFE_JOURNAL_CATEGORIES) {
    const val = Number(rawCats[cat]);
    safeMinutes[cat] = Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
  }

  const rawDate = typeof derived?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(derived.date.trim())
    ? derived.date.trim()
    : 'today';

  return {
    date: rawDate,
    minutesByCategory: safeMinutes,
    sessions: Math.max(0, Math.round(Number(derived?.sessions) || 0)),
    breaksTaken: Math.max(0, Math.round(Number(derived?.breaksTaken) || 0)),
    petMood: sanitizeDerivedText(derived?.petMood || 'steady', 24) || 'steady',
    promptReviews: Math.max(0, Math.round(Number(derived?.promptReviews) || 0)),
    duckAhaCount: Math.max(0, Math.round(Number(derived?.duckAhaCount) || 0)),
  };
}

/**
 * Build system + messages for Daily Coding Journal summary.
 * Accepts ONLY derived stats; ignores and strips any titles/URLs/emails/file names/prompt text.
 */
function buildJournalPrompt(petVoice = '', derived = {}) {
  const voice = typeof petVoice === 'string' && petVoice.trim()
    ? petVoice.trim()
    : 'Warm, grounded companion.';
  const safeDerived = sanitizeDerivedJournalInput(derived);

  const system = [
    `Write a brief standup-style daily coding wrap-up in this pet voice: ${voice}`,
    'Rules:',
    '1. Use ONLY the derived numbers provided (durations, categories, session/break counts, mood, prompt reviews).',
    '2. NEVER invent or mention window titles, URLs, emails, file names, or prompt text.',
    '3. Keep it warm, plain text only, and strictly under 400 characters.',
  ].join('\n');

  const userSummary = [
    `Date: ${safeDerived.date}`,
    `Minutes by category: ${JSON.stringify(safeDerived.minutesByCategory)}`,
    `Sessions: ${safeDerived.sessions}`,
    `Breaks taken: ${safeDerived.breaksTaken}`,
    `Prompt reviews: ${safeDerived.promptReviews}`,
    `Duck breakthroughs: ${safeDerived.duckAhaCount}`,
    `Pet mood: ${safeDerived.petMood}`,
  ].join('\n');

  return {
    system,
    messages: [{ role: 'user', content: userSummary }],
  };
}

function postProcessJournalReply(replyText, maxChars = 400) {
  let plain = stripMarkdown(replyText, { preserveNewlines: false });
  plain = plain
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return capToSentenceBoundary(plain, Math.min(400, Number(maxChars) || 400));
}

module.exports = {
  SAFE_JOURNAL_CATEGORIES,
  stripMarkdown,
  capToSentenceBoundary,
  detectSolveRequest,
  buildDuckPrompt,
  postProcessDuckReply,
  buildExplainPrompt,
  postProcessExplainReply,
  sanitizeDerivedJournalInput,
  buildJournalPrompt,
  postProcessJournalReply,
};
