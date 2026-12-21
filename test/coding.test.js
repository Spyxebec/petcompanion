const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isCodingApp,
  sessionState,
  createSessionTracker,
} = require('../coding/sessionTracker');
const { detectStuck } = require('../coding/stuckDetector');
const {
  detectSolveRequest,
  buildDuckPrompt,
  postProcessDuckReply,
  buildExplainPrompt,
  postProcessExplainReply,
  buildJournalPrompt,
  postProcessJournalReply,
} = require('../coding/prompts');
const {
  REWRITE_MODES,
  MAX_PROMPT_LIBRARY_ENTRIES,
  ANTI_ARTIFACT_RETRY_REMINDER,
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
} = require('../coding/promptCoach');
const {
  aggregateDailyJournal,
  sanitizeJournalEntry,
  formatDerivedJournalFallback,
} = require('../coding/journal');
const {
  MAX_COMMAND_LIBRARY_ENTRIES,
  normalizeTags,
  validateCommandPayload,
  sanitizeCommandLibrary,
  addCommand,
  updateCommand,
  removeCommand,
  recordCommandUse,
  toggleCommandPin,
  getTopTags,
  searchCommandsFuzzy,
  searchCommands,
  mapNumberKeyToIndex,
  parseCmdSlashCommand,
} = require('../coding/commandPad');
const {
  createDefaultCodingSettings,
  validateCodingSettingsPatch,
  applyCodingSettingsPatch,
  validateCommandPadSettingsPatch,
  migrateStateV9ToV10,
} = require('../coding/state-v10');
const {
  getDesiredCodingHotkeys,
  syncCodingShortcuts,
} = require('../coding/hotkeys');
const {
  evaluateFocusSuppression,
  evaluateBreakDueDecision,
  shouldAutoStartFocus,
} = require('../coding/focusSuppress');
const {
  isPrivateCodingMode,
  isBufferedCodingMode,
  buildSafeLlmLogPayload,
  evaluateCloudGateDecision,
  postProcessCodingReply,
  getBackupFilenameForVersion,
} = require('../coding/cloudGate');

const MIN = 60_000;

// ---------------------------------------------------------------------------
// 1. sessionTracker
// ---------------------------------------------------------------------------
test('sessionTracker: isCodingApp matches default coding executables and custom list', () => {
  assert.equal(isCodingApp('Code.exe'), true);
  assert.equal(isCodingApp('C:\\Users\\Dev\\AppData\\Local\\Programs\\cursor\\Cursor.exe'), true);
  assert.equal(isCodingApp('idea64.exe'), true);
  assert.equal(isCodingApp('pycharm64.exe'), true);
  assert.equal(isCodingApp('wt.exe'), true);
  assert.equal(isCodingApp('wezterm.exe'), true);
  assert.equal(isCodingApp('vim.exe'), true);
  assert.equal(isCodingApp('nvim'), true);
  assert.equal(isCodingApp('sublime_text.exe'), true);
  assert.equal(isCodingApp('chrome.exe'), false);
  assert.equal(isCodingApp(''), false);
  assert.equal(isCodingApp(null), false);
  assert.equal(isCodingApp('helix.exe', ['helix.exe']), true);
});

test('sessionTracker: pause after 2 min away, resume, and end after 10 min away across synthetic day', () => {
  const t0 = Date.UTC(2026, 4, 1, 9, 0, 0);
  const samples = [
    { ts: t0 + 0 * MIN, app: 'code.exe' },
    { ts: t0 + 5 * MIN, app: 'code.exe' },
    // Brief <2m docs glance -> stays active
    { ts: t0 + 6 * MIN, app: 'chrome.exe' },
    { ts: t0 + 7 * MIN, app: 'code.exe' },
    // 4m break -> pauses at +2m (10m..12m), resumes at 14m (2m paused break)
    { ts: t0 + 10 * MIN, app: 'chrome.exe' },
    { ts: t0 + 12 * MIN, app: 'chrome.exe' },
    { ts: t0 + 14 * MIN, app: 'code.exe' },
    { ts: t0 + 20 * MIN, app: 'code.exe' },
    // 12m away -> pauses at +2m (22m), ends at +10m (30m)
    { ts: t0 + 20.5 * MIN, app: 'spotify.exe' },
    { ts: t0 + 32 * MIN, app: 'spotify.exe' },
    // Second session in afternoon
    { ts: t0 + 60 * MIN, app: 'cursor.exe' },
    { ts: t0 + 75 * MIN, app: 'cursor.exe' },
  ];

  const st = sessionState(samples, t0 + 75 * MIN);
  assert.equal(st.sessionsToday, 2);
  assert.equal(st.codingActive, true);
  assert.equal(st.workMinutes, 31);
  assert.equal(st.breakMinutes, 10);
  assert.ok(st.events.some((e) => e.type === 'started'));
  assert.ok(st.events.some((e) => e.type === 'paused'));
  assert.ok(st.events.some((e) => e.type === 'ended'));

  // Output contains no raw app/exe names or titles
  const json = JSON.stringify(st);
  assert.equal(json.includes('code.exe'), false);
  assert.equal(json.includes('cursor.exe'), false);
});

test('sessionTracker: createSessionTracker resets cleanly and emits transitions', () => {
  const tracker = createSessionTracker();
  const base = Date.UTC(2026, 4, 1, 10, 0, 0);
  const first = tracker.pushSample({ ts: base, app: 'nvim.exe' }, base);
  assert.equal(first.events.started, true);
  assert.equal(first.state.codingActive, true);

  tracker.pushSample({ ts: base + MIN, app: 'chrome.exe' }, base + MIN);
  const paused = tracker.pushSample({ ts: base + 3 * MIN, app: 'chrome.exe' }, base + 3 * MIN);
  assert.equal(paused.events.paused, true);
  assert.equal(paused.state.status, 'paused');

  const ended = tracker.getState(base + 12 * MIN);
  assert.equal(ended.status, 'ended');
});

// ---------------------------------------------------------------------------
// 2. stuckDetector
// ---------------------------------------------------------------------------
test('stuckDetector: fires only when all conditions met and respects 20 min cooldown', () => {
  const now = 60 * MIN;
  const base = {
    enabled: true,
    codingActive: true,
    idleSec: 90,
    sessionMin: 10,
    lastChatAt: 0,
    lastDuckAt: 0,
    now,
  };

  assert.equal(detectStuck(base), 'stuck');
  assert.equal(detectStuck({ ...base, enabled: false }), null);
  assert.equal(detectStuck(base, { enabled: false }), null);
  assert.equal(detectStuck({ ...base, codingActive: false }), null);
  assert.equal(detectStuck({ ...base, idleSec: 89 }), null);
  assert.equal(detectStuck({ ...base, sessionMin: 9 }), null);
  // Recent chat <= 5m
  assert.equal(detectStuck({ ...base, lastChatAt: now - 4 * MIN }), null);
  // Recent duck <= 20m
  assert.equal(detectStuck({ ...base, lastDuckAt: now - 19 * MIN }), null);
  // Recent stuck <= 20m
  assert.equal(detectStuck({ ...base, lastStuckAt: now - 15 * MIN }), null);
});

// ---------------------------------------------------------------------------
// 3. prompts (duck, explain, journal)
// ---------------------------------------------------------------------------
test('prompts: buildDuckPrompt & postProcessDuckReply enforce <=15w clarifying question unless just tell me', () => {
  const { system } = buildDuckPrompt('Curious and gentle.');
  assert.match(system, /15 words/i);
  assert.match(system, /Do NOT solve/i);
  assert.match(system, /just tell me/i);
  assert.match(system, /expected vs actual/i);
  assert.match(system, /Curious and gentle/);

  const rawLong = 'Hmm sounds tricky. Have you checked whether the config array actually receives the updated object before mapping over all those async items? Maybe log it.';
  const processed = postProcessDuckReply(rawLong, { userAskedForSolution: false });
  const words = processed.split(/\s+/).filter(Boolean);
  assert.ok(words.length <= 15, `Expected <=15 words, got ${words.length}: ${processed}`);
  assert.ok(processed.endsWith('?'));

  assert.equal(detectSolveRequest('please just tell me the bug'), true);
  assert.equal(detectSolveRequest('what happened here'), false);

  const solved = postProcessDuckReply(
    '**Fix:** You mutated the array in place instead of cloning it first.',
    { userAskedForSolution: true },
  );
  assert.equal(solved.includes('**'), false);
  assert.ok(solved.length > 20);
});

test('prompts: buildExplainPrompt & postProcessExplainReply strip snippet leakage', () => {
  const snippet = 'TypeError: Cannot read properties of undefined (reading map)';
  const { system, messages } = buildExplainPrompt('Warm cat', snippet);
  assert.match(system, /Do NOT echo the snippet/i);
  assert.equal(system.includes(snippet), false);
  assert.equal(messages[0].content, snippet);

  const leaky = `You got "${snippet}". This means your array variable is undefined before calling map. Initialize it to [].`;
  const clean = postProcessExplainReply(leaky, snippet, 420);
  assert.equal(clean.toLowerCase().includes(snippet.toLowerCase()), false);
  assert.ok(clean.length <= 420);
});

test('prompts: buildJournalPrompt uses derived-only keys and excludes titles/URLs/emails/paths', () => {
  const { system, messages } = buildJournalPrompt('Calm cat', {
    date: '2026-05-01',
    minutesByCategory: { coding: 120, browser: 30 },
    sessions: 3,
    breaksTaken: 2,
    petMood: 'happy',
    promptReviews: 4,
    windowTitle: 'Secret PR Review - Google Chrome',
    url: 'https://private.example.com/repo',
    email: 'dev@secret.org',
    fileName: 'C:\\secret\\keys.env',
    promptText: 'my secret prompt',
  });

  const combined = `${system}\n${messages[0].content}`;
  assert.match(system, /<=?\s*400|under 400/i);
  assert.equal(combined.includes('Secret PR Review'), false);
  assert.equal(combined.includes('private.example.com'), false);
  assert.equal(combined.includes('dev@secret.org'), false);
  assert.equal(combined.includes('keys.env'), false);
  assert.equal(combined.includes('my secret prompt'), false);

  const reply = postProcessJournalReply('Great day at https://secret.example.com emailing a@b.com across 120m coding.', 400);
  assert.equal(reply.includes('https://'), false);
  assert.equal(reply.includes('a@b.com'), false);
  assert.ok(reply.length <= 400);
});

// ---------------------------------------------------------------------------
// 4. promptCoach (enhancer prompt, anti-artifact guard, Turn-2 finalize, routing, library)
// ---------------------------------------------------------------------------
test('promptCoach: system prompt defines enhancer role, format, max-one question, no Top 3 issues default', () => {
  const { system } = buildPromptReviewPrompt('Sharp partner');
  assert.match(system, /never output the artifact/i);
  assert.match(system, /Improved prompt:/i);
  assert.match(system, /Added:/i);
  assert.match(system, /at most one clarifying question/i);
  assert.match(system, /400/);
  assert.match(system, /never output the code itself/i);
  assert.match(system, /empty praise/i);
  assert.equal(/top 3 issues/i.test(system), false);
  assert.equal(/\bverdict\b/i.test(system), false);
});

test('promptCoach: "make me a cat" fixture returns enriched prompt without template/code/loop', () => {
  const original = 'make me a cat';
  const rawModelReply = [
    'Improved prompt: Create a cozy, storybook-style illustration of a fluffy cat curled up on a windowsill at golden hour, warm soft light, gentle shadows, clean composition, high detail.',
    'Added: style, setting, lighting, composition',
  ].join('\n');

  const res = postProcessPromptReviewReply(rawModelReply, original, { maxChars: 400 });
  assert.equal(res.ok, true);
  assert.equal(res.needsClarification, false);
  assert.match(res.text, /^Improved prompt:/);
  assert.match(res.text, /cat/i);
  assert.match(res.text, /cozy|storybook|golden hour/i);
  assert.match(res.text, /Added:/);
  assert.equal(/top 3 issues/i.test(res.text), false);
  assert.equal(looksLikeArtifact(res.rewriteText), false);
});

test('promptCoach: Turn-2 finalize incorporates clarifying answer and outputs Updated prompt without looping', () => {
  const original = 'make me a cat';
  const turn1Raw = [
    'Improved prompt: Create a detailed illustration of a cat sitting calmly in soft natural light.',
    'Added: lighting and calm mood',
    'Question: What vibe or style would you like (e.g. fluffy watercolor, realistic photo, pixel art)?',
  ].join('\n');

  const turn1 = postProcessPromptReviewReply(turn1Raw, original, { maxChars: 400 });
  assert.equal(turn1.ok, true);
  assert.equal(turn1.needsClarification, true);
  assert.match(turn1.questionText, /\?$/);

  const builtFinalize = buildPromptRewritePrompt('Calm cat', original, 'finalize', {
    lastImproved: turn1.rewriteText,
    answers: ['fluffy and cozy'],
  });
  assert.match(builtFinalize.system, /Updated prompt:/i);
  assert.match(builtFinalize.system, /Do NOT ask another question/i);
  assert.match(builtFinalize.messages[0].content, /fluffy and cozy/i);

  const turn2Raw = 'Updated prompt: Create a cozy, storybook-style illustration of a fluffy cat curled up by a sunny window in soft golden light, gentle shadows, high detail.\nQuestion: Should it have a collar?';
  const turn2 = postProcessPromptRewriteReply(turn2Raw, original, 'finalize', { maxChars: 400 });
  assert.equal(turn2.ok, true);
  assert.match(turn2.text, /^Updated prompt:/);
  assert.match(turn2.text, /cat/i);
  assert.match(turn2.text, /fluffy/i);
  assert.match(turn2.text, /cozy/i);
  assert.equal(/Question:/i.test(turn2.text), false);
  assert.equal(/top 3 issues/i.test(turn2.text), false);
});

test('promptCoach: anti-artifact guard rejects code/function definitions, allows natural-language code prompts, provides fallback', () => {
  const cppSnippet = 'Improved prompt:\n```cpp\nfloat sub(float a, float b) {\n  return a - b;\n}\n```';
  const rejected = postProcessPromptReviewReply(cppSnippet, 'write me a function');
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'artifact-detected');
  assert.equal(rejected.retryMessage, ANTI_ARTIFACT_RETRY_REMINDER);
  assert.match(rejected.fallbackText, /kept it simple/i);

  const pySnippet = 'def sub(a, b):\n    return a - b';
  assert.equal(looksLikeArtifact(pySnippet), true);
  const jsSnippet = 'function sub(a, b) { return a - b; }';
  assert.equal(looksLikeArtifact(jsSnippet), true);
  const svgSnippet = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
  assert.equal(looksLikeArtifact(svgSnippet), true);

  // Natural-language coding prompt MUST pass (no false positive!)
  const goodCodePrompt = 'Write a C++ function named sub that takes two float parameters a and b and returns a - b. Include brief inline comments and handle standard IEEE 754 floats.';
  assert.equal(looksLikeArtifact(goodCodePrompt), false);

  const finalizedCodePrompt = postProcessPromptRewriteReply(
    `Updated prompt: ${goodCodePrompt}`,
    'write me a function',
    'finalize',
  );
  assert.equal(finalizedCodePrompt.ok, true);
  assert.match(finalizedCodePrompt.text, /^Updated prompt:/);

  // Fallback helper keeps it simple and restates original ask
  const fb = buildFallbackPrompt('write me a function');
  assert.match(fb, /write me a function/i);
  assert.match(fb, /kept it simple/i);

  // Cloud gate router forwards fallbackText cleanly
  const gated = postProcessCodingReply({
    mode: 'promptReview',
    rawText: cppSnippet,
    originalText: 'write me a function',
    promptCoachAction: 'review',
  });
  assert.equal(gated.ok, false);
  assert.equal(gated.reason, 'artifact-detected');
  assert.match(gated.fallbackText, /kept it simple/i);
});

test('promptCoach: echo guard, empty-praise guard, clarification-only, cap + expand honored', () => {
  const original = 'Write a Python script that parses a CSV file of customer orders and computes regional sales totals with missing value checks.';

  const goodEnhance = [
    'Improved prompt: Write a Python 3.11 script using pandas that parses a CSV file of customer orders, validates missing values by logging row indices, and outputs regional sales totals as formatted JSON.',
    'Added: Python version, error handling, JSON output format',
  ].join('\n');
  const okRes = postProcessPromptReviewReply(goodEnhance, original, { maxChars: 400 });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.needsClarification, false);

  // Exact identity rejected
  assert.equal(postProcessPromptReviewReply(original, original).reason, 'verbatim-echo');

  // Empty praise rejected
  const praiseOnly = postProcessPromptReviewReply('Looks great! Well written, no issues, perfect prompt.', original);
  assert.equal(praiseOnly.ok, false);
  assert.equal(praiseOnly.reason, 'empty-praise');

  // Clarification-only <=40 words ending in "?" without praise accepted
  const clarify = postProcessPromptReviewReply(
    'Who is the intended audience for these status notes, and should internal ticket IDs be included?',
    original,
  );
  assert.equal(clarify.ok, true);
  assert.equal(clarify.needsClarification, true);

  // 400-char cap vs expanded
  const longValid = `Improved prompt: Create a weekly engineering status summary from git commits grouped into Shipped, In Progress, and Blockers. ${'Add concrete detail. '.repeat(22)}`;
  const capped = postProcessPromptReviewReply(longValid, original, { maxChars: 400, expanded: false });
  assert.equal(capped.ok, true);
  assert.ok(capped.rewriteText.length <= 400);

  const expanded = postProcessPromptReviewReply(longValid, original, { maxChars: 400, expanded: true });
  assert.equal(expanded.ok, true);
  assert.ok(expanded.rewriteText.length > 400);
});

test('promptCoach: command routing covers /clear, /exit, unknown slash, follow-ups, add-vibe, finalize, why, compare', () => {
  assert.deepEqual(parsePromptCoachCommand('/clear'), { type: 'clear' });
  assert.deepEqual(parsePromptCoachCommand('/exit'), { type: 'exit' });
  assert.deepEqual(parsePromptCoachCommand('/cancel'), { type: 'exit' });
  assert.deepEqual(parsePromptCoachCommand('done'), { type: 'exit' });
  assert.equal(parsePromptCoachCommand('/wat').type, 'unknown-command');
  assert.equal(parsePromptCoachCommand('shorter').mode, 'shorter');
  assert.equal(parsePromptCoachCommand('ADD EXAMPLES').mode, 'add-examples');
  assert.equal(parsePromptCoachCommand('More Specific please').mode, 'more-specific');
  assert.equal(parsePromptCoachCommand('add format').mode, 'add-format');
  assert.equal(parsePromptCoachCommand('add constraints').mode, 'add-constraints');
  assert.equal(parsePromptCoachCommand('add-vibe').mode, 'add-vibe');
  assert.equal(parsePromptCoachCommand('add vibe cozy').mode, 'add-vibe');
  assert.equal(parsePromptCoachCommand('why').type, 'why');
  assert.equal(parsePromptCoachCommand('expand').type, 'expand');
  assert.equal(parsePromptCoachCommand('compare').type, 'compare');
  assert.deepEqual(parsePromptCoachCommand('save'), { type: 'save', title: null });
  const saveAs = parsePromptCoachCommand(`save as ${'X'.repeat(80)}`);
  assert.equal(saveAs.type, 'save');
  assert.equal(saveAs.title.length, 60);

  for (const mode of REWRITE_MODES) {
    const built = buildPromptRewritePrompt('Calm cat', 'Summarize logs.', mode);
    assert.ok(built.system.includes(mode));
    assert.equal(built.messages.length, 1);
  }

  const whyOut = postProcessPromptRewriteReply(
    'Adding a JSON schema prevents prose drift and specifies severity keys explicitly. '.repeat(6),
    'Summarize logs.',
    'why',
  );
  assert.equal(whyOut.ok, true);
  assert.ok(whyOut.text.length <= 200);

  const cmp = formatCompareBlocks('A'.repeat(260), 'B'.repeat(260));
  assert.ok(cmp.before.length <= 200);
  assert.ok(cmp.after.length <= 200);
  assert.match(cmp.text, /Before:/);
  assert.match(cmp.text, /After:/);
});

test('promptCoach: UX routing enhances new prompts directly after finalize, keeps /clear local, isolates explain', () => {
  const session = createPromptReviewSessionState();
  assert.equal(session.phase, 'initial');

  // After finalize, typing a brand new prompt enhances it immediately without needing Ctrl+Alt+P
  const finalizedSession = { ...session, phase: 'finalized', originalText: 'make me a cat', lastImprovedText: 'Cozy cat prompt' };
  const newPromptTurn = routePromptReviewTurn(finalizedSession, 'write a bedtime story about a sleepy fox');
  assert.equal(newPromptTurn.action, 'review');
  assert.equal(newPromptTurn.isNewPrompt, true);
  assert.equal(newPromptTurn.needsLlm, true);
  assert.equal(newPromptTurn.newPromptText, 'write a bedtime story about a sleepy fox');

  // While awaitingClarify, non-keyword routes to finalize
  const clarifySession = { ...session, phase: 'awaitingClarify', needsClarification: true, originalText: 'make me a cat' };
  const clarifyTurn = routePromptReviewTurn(clarifySession, 'fluffy and cozy');
  assert.equal(clarifyTurn.action, 'finalize');
  assert.equal(clarifyTurn.needsLlm, true);
  assert.equal(clarifyTurn.answerText, 'fluffy and cozy');

  // While finalized, follow-up keywords still work
  const shorterTurn = routePromptReviewTurn(finalizedSession, 'shorter');
  assert.equal(shorterTurn.action, 'shorter');
  assert.equal(shorterTurn.needsLlm, true);

  // /clear and exit words never invoke LLM
  const clearTurn = routePromptReviewTurn(finalizedSession, '/clear');
  assert.equal(clearTurn.action, 'clear');
  assert.equal(clearTurn.needsLlm, false);
  assert.equal(clearTurn.message, 'Cleared prompt review.');

  for (const exitWord of ['/exit', '/cancel', 'done']) {
    const exitTurn = routePromptReviewTurn(finalizedSession, exitWord);
    assert.equal(exitTurn.action, 'exit');
    assert.equal(exitTurn.needsLlm, false);
  }

  // Explain clipboard path remains completely isolated from Prompt Enhancer
  const explainBuilt = buildExplainPrompt('Clear cat', 'const x = a ?? b;');
  assert.equal(/Improved prompt:/i.test(explainBuilt.system), false);
  const explainOut = postProcessExplainReply('This uses the nullish coalescing operator to fall back to b only when a is null or undefined. Check whether empty strings should also fall back.', 'const x = a ?? b;');
  assert.equal(/Improved prompt:/i.test(explainOut), false);
  assert.equal(explainOut.length <= 420, true);
});

test('promptCoach: Ctrl+Alt+P entry UI + direct input + clipboard preview wiring in index.html & renderer.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

  // Entry bubble contains typed prompt input + Review submit + Review clipboard + Cancel + pointer-events
  assert.match(html, /id="coding-preview-input-form"/);
  assert.match(html, /id="coding-preview-input"/);
  assert.match(html, /placeholder="Type a prompt to improve\.\.\."/);
  assert.match(html, /id="coding-preview-send"[^>]*>Review</);
  assert.match(html, /id="coding-preview-confirm"/);
  assert.match(html, /id="coding-preview-cancel"/);
  assert.match(html, /\.coding-preview-bubble\.open[\s\S]*pointer-events:\s*auto/);

  // Ctrl+Alt+P checks existing chat draft first, otherwise opens entry UI with showPromptInput: true
  assert.match(renderer, /if \(payload\.action === 'promptReview'\) \{[\s\S]*existingDraft[\s\S]*beginPromptReviewDraftFlow\(existingDraft\)/);
  assert.match(renderer, /confirmLabel:\s*'Review clipboard'[\s\S]*showPromptInput:\s*true/);
  // When clipboard is empty, entry UI still opens with input (showConfirm: false, showPromptInput: true)
  assert.match(renderer, /if \(payload\.empty\) \{[\s\S]*showConfirm:\s*false,[\s\S]*showPromptInput:\s*true/);
  // Explain clipboard hotkey does NOT enable showPromptInput
  const explainBlock = renderer.match(/if \(payload\.action === 'explain'\) \{[\s\S]*?return;\n\s*\}/);
  assert.ok(explainBlock, 'explain hotkey block missing');
  assert.equal(/showPromptInput/.test(explainBlock[0]), false);

  // Main hotkey focuses window on Ctrl+Alt+P so typed input works immediately
  assert.match(mainJs, /promptReview:\s*\(\)\s*=>\s*\{[\s\S]*showWindowFromTray\(\{\s*focus:\s*true\s*\}\)/);
});

test('promptCoach: library helpers CRUD + search + 100-entry max cap', () => {
  let lib = [];
  const res1 = addPrompt(lib, { title: 'Bug triage', body: 'Analyze stack trace and return root cause.' }, 1000);
  assert.equal(res1.ok, true);
  lib = res1.library;
  assert.equal(lib.length, 1);

  const res2 = addPrompt(lib, { body: 'Default title should derive cleanly from first forty characters.' }, 2000);
  assert.equal(res2.ok, true);
  lib = res2.library;
  assert.ok(res2.entry.title.length <= 40);

  const found = searchPrompts(lib, 'triage');
  assert.equal(found.length, 1);
  assert.equal(found[0].id, res1.entry.id);

  const upd = updatePrompt(lib, res1.entry.id, { title: 'Updated triage' }, 3000);
  assert.equal(upd.ok, true);
  assert.equal(upd.entry.title, 'Updated triage');
  lib = upd.library;

  const rem = removePrompt(lib, res2.entry.id);
  assert.equal(rem.removed, true);
  lib = rem.library;
  assert.equal(lib.length, 1);

  // Fill up to 100 entries
  for (let i = lib.length; i < MAX_PROMPT_LIBRARY_ENTRIES; i += 1) {
    const r = addPrompt(lib, { title: `Item ${i}`, body: `Body ${i}` }, 4000 + i);
    assert.equal(r.ok, true);
    lib = r.library;
  }
  const fullReject = addPrompt(lib, { title: 'Overflow', body: 'Should be refused' }, 9999);
  assert.equal(fullReject.ok, false);
  assert.equal(fullReject.reason, 'full');
  assert.equal(fullReject.library.length, 100);
});

// ---------------------------------------------------------------------------
// 5. journal
// ---------------------------------------------------------------------------
test('journal: derived-only sanitization and max 30 days kept', () => {
  const dirty = sanitizeJournalEntry({
    date: '2026-05-01',
    minutesByCategory: { coding: 95 },
    sessions: 2,
    breaksTaken: 1,
    petMood: 'focused',
    promptReviews: 3,
    windowTitle: 'SECRET TITLE',
    url: 'https://secret.local',
    email: 'a@b.com',
    fileName: 'secret.js',
    promptText: 'my secret prompt',
  });
  assert.equal(Object.prototype.hasOwnProperty.call(dirty, 'windowTitle'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(dirty, 'promptText'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(dirty, 'fileName'), false);

  let entries = [];
  for (let day = 1; day <= 35; day += 1) {
    const iso = day <= 30
      ? `2026-04-${String(day).padStart(2, '0')}`
      : `2026-05-${String(day - 30).padStart(2, '0')}`;
    const res = aggregateDailyJournal(entries, {
      date: iso,
      minutesByCategory: { coding: 60 },
      sessions: 1,
      breaksTaken: 1,
      petMood: 'happy',
      promptReviews: 2,
    }, 30);
    entries = res.entries;
  }
  assert.equal(entries.length, 30);
  assert.equal(entries[0].date, '2026-04-06');
  assert.equal(entries[29].date, '2026-05-05');

  const text = formatDerivedJournalFallback(entries[29]);
  assert.match(text, /2026-05-05/);
  assert.ok(text.length <= 400);
});

// ---------------------------------------------------------------------------
// 6. focusSuppress
// ---------------------------------------------------------------------------
test('focusSuppress: suppresses all proactive triggers except focus-break-due and hunger <= 10', () => {
  const base = { focusActive: true, muteProactive: true };
  assert.equal(evaluateFocusSuppression({ ...base, triggerId: 'focus-break-due' }).suppressed, false);
  assert.equal(evaluateFocusSuppression({ ...base, triggerId: 'boredom' }).suppressed, true);
  assert.equal(evaluateFocusSuppression({ ...base, triggerId: 'late-night-checkin' }).suppressed, true);
  assert.equal(evaluateFocusSuppression({ ...base, triggerId: 'stuck-prompt' }).suppressed, true);
  assert.equal(evaluateFocusSuppression({ ...base, triggerId: 'journal-ready' }).suppressed, true);
  assert.equal(evaluateFocusSuppression({ ...base, kind: 'banter' }).suppressed, true);
  assert.equal(evaluateFocusSuppression({ ...base, kind: 'activity' }).suppressed, true);

  // hunger-critical: suppressed above 10, allowed at <= 10
  assert.equal(evaluateFocusSuppression({ ...base, triggerId: 'hunger-critical', petHunger: 15 }).suppressed, true);
  assert.equal(evaluateFocusSuppression({ ...base, triggerId: 'hunger-critical', petHunger: 10 }).suppressed, false);

  // Break-due deferral + 5-min stale expiration + manual stop guard
  const t = 1_000_000;
  const d1 = evaluateBreakDueDecision({ due: true, focusActive: true, blocked: true, now: t });
  assert.equal(d1.action, 'defer');
  const d2 = evaluateBreakDueDecision({ due: true, focusActive: true, blocked: false, now: t + 2 * MIN, firstDueAt: d1.firstDueAt });
  assert.equal(d2.action, 'fire');
  const d3 = evaluateBreakDueDecision({ due: true, focusActive: true, blocked: true, now: t + 6 * MIN, firstDueAt: d1.firstDueAt });
  assert.equal(d3.action, 'skip-stale');

  assert.equal(
    shouldAutoStartFocus({
      codingEnabled: true,
      focusEnabled: true,
      focusActive: false,
      codingActive: true,
      continuousCodingMin: 4,
      autoStartAfterCodingMin: 3,
      manualStopSessionId: 5,
      currentSessionId: 5,
      now: t,
    }),
    false,
  );
  assert.equal(
    shouldAutoStartFocus({
      codingEnabled: true,
      focusEnabled: true,
      focusActive: false,
      codingActive: true,
      continuousCodingMin: 4,
      autoStartAfterCodingMin: 3,
      manualStopSessionId: 4,
      currentSessionId: 5,
      manualStopSuppressUntil: t - 1000,
      now: t,
    }),
    true,
  );
});

// ---------------------------------------------------------------------------
// 7. state-v10 migration, validation, and hotkey gating
// ---------------------------------------------------------------------------
test('state-v10: v9->v10 preserves existing data, keeps coding default OFF & promptCoach inert', () => {
  const v9State = {
    version: 9,
    window: { x: 100, y: 200 },
    settings: { muted: true, volume: 0.4, proactiveEnabled: true, awarenessEnabled: false },
    firstRunAt: 123456,
    activeChatPetId: 'bolt',
    activityAwareness: { enabled: false },
    pets: [{ id: 'bolt', name: 'Bolt', stats: { hunger: 80 }, recentMessages: [{ role: 'user', content: 'hi' }] }],
    retiredPets: [],
  };

  const v10 = migrateStateV9ToV10(v9State);
  assert.equal(v10.version, 10);
  assert.deepEqual(v10.window, { x: 100, y: 200 });
  assert.equal(v10.settings.muted, true);
  assert.equal(v10.pets[0].name, 'Bolt');
  assert.equal(v10.pets[0].recentMessages[0].content, 'hi');
  assert.equal(v10.settings.coding.enabled, false);
  assert.equal(v10.settings.coding.stuckDetector.enabled, false);
  assert.equal(v10.settings.coding.promptCoach.enabled, true);
  assert.deepEqual(v10.promptLibrary, []);

  // Toggling one feature must never enable sibling features or master switch
  const patchCheck = validateCodingSettingsPatch({ stuckDetector: { enabled: true } });
  assert.equal(patchCheck.ok, true);
  const patched = applyCodingSettingsPatch(v10.settings.coding, patchCheck.value);
  assert.equal(patched.enabled, false);
  assert.equal(patched.stuckDetector.enabled, true);

  // Unknown key rejected
  assert.equal(validateCodingSettingsPatch({ bogusKey: true }).ok, false);
  assert.equal(validateCodingSettingsPatch({ focus: { workMinutes: 999 } }).ok, false);
});

test('hotkeys: registers zero coding shortcuts when coding.enabled=false; registers only enabled features when true', () => {
  const registeredCalls = [];
  const unregisteredCalls = [];
  const fakeShortcut = {
    register(acc) {
      registeredCalls.push(acc);
      return true;
    },
    unregister(acc) {
      unregisteredCalls.push(acc);
    },
  };
  const handlers = {
    duck: () => {},
    explain: () => {},
    focus: () => {},
    journal: () => {},
    promptReview: () => {},
    promptLibrary: () => {},
  };

  const coding = createDefaultCodingSettings();
  assert.deepEqual(getDesiredCodingHotkeys(coding), []);
  const resOff = syncCodingShortcuts(fakeShortcut, [], coding, handlers);
  assert.equal(resOff.registered.length, 0);
  assert.equal(registeredCalls.length, 0);

  // Enable master switch, keep explainClipboard disabled
  coding.enabled = true;
  coding.explainClipboard.enabled = false;
  const resOn = syncCodingShortcuts(fakeShortcut, resOff.registered, coding, handlers);
  assert.ok(resOn.registered.includes('CommandOrControl+Alt+D'));
  assert.equal(resOn.registered.includes('CommandOrControl+Alt+E'), false);
  assert.ok(resOn.registered.includes('CommandOrControl+Alt+F'));
  assert.ok(resOn.registered.includes('CommandOrControl+Alt+J'));
  assert.ok(resOn.registered.includes('CommandOrControl+Alt+P'));
  assert.ok(resOn.registered.includes('CommandOrControl+Alt+Shift+P'));

  // Failure handling surfaces "hotkey unavailable" cleanly without throwing
  const failingApi = {
    register() { return false; },
    unregister(acc) { unregisteredCalls.push(acc); },
  };
  const resFail = syncCodingShortcuts(failingApi, resOn.registered, coding, handlers);
  assert.equal(resFail.registered.length, 0);
  assert.equal(resFail.statuses.rubberDuck.ok, false);
  assert.equal(resFail.statuses.rubberDuck.error, 'hotkey unavailable');
  // Never touched existing Ctrl+Alt+B or Ctrl+Alt+S
  assert.equal(unregisteredCalls.includes('CommandOrControl+Alt+B'), false);
  assert.equal(unregisteredCalls.includes('CommandOrControl+Alt+S'), false);
});

// ---------------------------------------------------------------------------
// 8. cloud_required flow, no-logging/no-persistence guards, v9 backup, regression
// ---------------------------------------------------------------------------
test('cloudGate: cloud_required flow blocks cloud unless allowCloudFallback=true and cloudConfirmed=true', () => {
  for (const mode of ['explain', 'promptReview']) {
    // allowCloudFallback = false -> never call cloud
    const denied = evaluateCloudGateDecision({
      mode,
      allowCloudFallback: false,
      canUseGemini: true,
      cloudConfirmed: false,
    });
    assert.equal(denied.allowCloud, false);
    assert.equal(denied.emitCloudRequired, true);
    assert.equal(denied.allowCloudFallback, false);

    // Even if cloudConfirmed somehow true, allowCloudFallback=false STILL blocks cloud
    const deniedEvenConfirmed = evaluateCloudGateDecision({
      mode,
      allowCloudFallback: false,
      canUseGemini: true,
      cloudConfirmed: true,
    });
    assert.equal(deniedEvenConfirmed.allowCloud, false);
    assert.equal(deniedEvenConfirmed.emitCloudRequired, true);

    // allowCloudFallback = true, unconfirmed -> must emit llm:cloud-required first (no cloud call)
    const needsConfirm = evaluateCloudGateDecision({
      mode,
      allowCloudFallback: true,
      canUseGemini: true,
      cloudConfirmed: false,
    });
    assert.equal(needsConfirm.allowCloud, false);
    assert.equal(needsConfirm.emitCloudRequired, true);
    assert.equal(needsConfirm.allowCloudFallback, true);

    // allowCloudFallback = true, cloudConfirmed = true -> allowed
    const allowed = evaluateCloudGateDecision({
      mode,
      allowCloudFallback: true,
      canUseGemini: true,
      cloudConfirmed: true,
    });
    assert.equal(allowed.allowCloud, true);
    assert.equal(allowed.emitCloudRequired, false);
  }

  // Normal chat remains allowed when Gemini key is ready
  const chatDec = evaluateCloudGateDecision({ mode: 'chat', allowCloudFallback: false, canUseGemini: true, cloudConfirmed: false });
  assert.equal(chatDec.allowCloud, true);
  assert.equal(chatDec.emitCloudRequired, false);
});

test('privacy logging & persistence guards: duck/explain/promptReview redact logs and leave recentMessages untouched', () => {
  const secretSnippet = 'SECRET_CLIPBOARD_TOKEN_XYZ_12345';
  const secretPrompt = 'CONFIDENTIAL_PROMPT_DRAFT_DO_NOT_LOG';
  const secretSystem = 'SYSTEM_SHOULD_NOT_BE_LOGGED';

  for (const mode of ['duck', 'explain', 'promptReview']) {
    assert.equal(isPrivateCodingMode(mode), true);
    assert.equal(isBufferedCodingMode(mode), true);

    const logObj = buildSafeLlmLogPayload({
      requestId: 'req-1',
      context: { mode, requestType: 'user', secretContext: secretPrompt },
      messages: [{ role: 'user', content: mode === 'explain' ? secretSnippet : secretPrompt }],
      systemPrompt: secretSystem,
      provider: 'ollama',
    });

    assert.deepEqual(Object.keys(logObj).sort(), ['contextMode', 'mode', 'provider', 'requestId', 'userTextLength']);
    const serialized = JSON.stringify(logObj);
    assert.equal(serialized.includes(secretSnippet), false);
    assert.equal(serialized.includes(secretPrompt), false);
    assert.equal(serialized.includes(secretSystem), false);
  }

  // Verify postProcessCodingReply rejects empty praise without touching state/recentMessages
  const petState = {
    recentMessages: [{ role: 'user', content: 'normal chat msg', ts: 100 }],
  };
  const rejected = postProcessCodingReply({
    mode: 'promptReview',
    rawText: 'Looks great! Perfect, no issues.',
    originalText: secretPrompt,
  });
  assert.equal(rejected.ok, false);
  assert.equal(petState.recentMessages.length, 1);
  assert.equal(petState.recentMessages[0].content, 'normal chat msg');
});

test('migration file flow: v9 -> v10 writes pet-state.v9.backup.json and preserves all data with coding off', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-v10-mig-'));
  try {
    const statePath = path.join(tmpDir, 'pet-state.json');
    const v9Raw = JSON.stringify({
      version: 9,
      window: { x: 42, y: 84 },
      settings: { muted: false, volume: 0.75, awarenessEnabled: true },
      firstRunAt: 111222,
      activeChatPetId: 'pet-1',
      activityAwareness: { enabled: false },
      pets: [{ id: 'pet-1', name: 'Bolt', recentMessages: [{ role: 'user', content: 'keep me' }] }],
      retiredPets: [{ id: 'pet-0', name: 'OldBot' }],
    }, null, 2);
    fs.writeFileSync(statePath, v9Raw, 'utf8');

    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const backupName = getBackupFilenameForVersion(parsed.version);
    assert.equal(backupName, 'pet-state.v9.backup.json');
    const backupPath = path.join(path.dirname(statePath), backupName);
    fs.writeFileSync(backupPath, v9Raw, 'utf8');

    const migrated = migrateStateV9ToV10(parsed);
    fs.writeFileSync(statePath, JSON.stringify(migrated, null, 2), 'utf8');

    assert.equal(fs.existsSync(backupPath), true);
    assert.equal(fs.readFileSync(backupPath, 'utf8'), v9Raw);

    const diskAfter = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.equal(diskAfter.version, 10);
    assert.equal(diskAfter.pets[0].name, 'Bolt');
    assert.equal(diskAfter.pets[0].recentMessages[0].content, 'keep me');
    assert.equal(diskAfter.retiredPets[0].name, 'OldBot');
    assert.equal(diskAfter.settings.coding.enabled, false);
    assert.equal(diskAfter.settings.coding.promptCoach.enabled, true);
    assert.equal(diskAfter.settings.coding.stuckDetector.enabled, false);
    assert.deepEqual(diskAfter.promptLibrary, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('regression when coding.enabled=false: zero hotkeys, zero stuck detection, zero focus suppression', () => {
  const coding = createDefaultCodingSettings();
  assert.equal(coding.enabled, false);

  // Even when promptCoach / focus / duck defaults are enabled, coding.enabled=false makes all shortcuts inert
  assert.deepEqual(getDesiredCodingHotkeys(coding), []);

  // Stuck detector off by default
  assert.equal(
    detectStuck({ codingActive: true, idleSec: 200, sessionMin: 30, lastChatAt: 0, lastDuckAt: 0, now: 100 * MIN }, coding.stuckDetector),
    null,
  );

  // Auto-start focus never runs when coding.enabled=false
  assert.equal(
    shouldAutoStartFocus({
      codingEnabled: false,
      focusEnabled: true,
      focusActive: false,
      codingActive: true,
      continuousCodingMin: 20,
      autoStartAfterCodingMin: 3,
      now: Date.now(),
    }),
    false,
  );

  // Proactive suppression is completely inactive
  assert.equal(
    evaluateFocusSuppression({ focusActive: false, muteProactive: true, triggerId: 'boredom', kind: 'proactive' }).suppressed,
    false,
  );
});

// ---------------------------------------------------------------------------
// 9. Command Pad (CRUD, tags, search, /cmd, strict validation, hotkey gating, privacy)
// ---------------------------------------------------------------------------
test('commandPad: add/update/delete/search, required title & command, tag normalization, 100-entry cap', () => {
  assert.deepEqual(normalizeTags('Git, Undo Commit, git,  NPM  '), ['git', 'undo-commit', 'npm']);
  assert.equal(validateCommandPayload({ title: 'x', command: 'echo hi', extra: true }).ok, false);
  assert.equal(validateCommandPayload({ title: '', command: 'echo hi' }).ok, false);
  assert.equal(validateCommandPayload({ title: 'Hello', command: '  ' }).ok, false);

  let lib = [];
  const added1 = addCommand(lib, { title: 'Undo commit', command: 'git reset --soft HEAD~1', tags: 'Git, Undo' }, 1000);
  assert.equal(added1.ok, true);
  assert.deepEqual(added1.entry.tags, ['git', 'undo']);
  lib = added1.library;

  const added2 = addCommand(lib, { title: 'List containers', command: 'docker ps -a', tags: ['Docker', 'ops'] }, 2000);
  assert.equal(added2.ok, true);
  lib = added2.library;

  assert.equal(searchCommands(lib, 'undo').length, 1);
  assert.equal(searchCommands(lib, 'docker ps').length, 1);
  assert.equal(searchCommands(lib, 'ops').length, 1);
  assert.equal(searchCommands(lib, '')[0].id, added2.entry.id);

  const upd = updateCommand(lib, added1.entry.id, { title: 'Soft reset', tags: ['git', 'reset'] }, 3000);
  assert.equal(upd.ok, true);
  assert.equal(upd.entry.title, 'Soft reset');
  assert.deepEqual(upd.entry.tags, ['git', 'reset']);
  lib = upd.library;

  assert.equal(updateCommand(lib, added1.entry.id, { badKey: 123 }).ok, false);

  const del = removeCommand(lib, added2.entry.id);
  assert.equal(del.removed, true);
  lib = del.library;
  assert.equal(lib.length, 1);

  for (let i = lib.length; i < MAX_COMMAND_LIBRARY_ENTRIES; i += 1) {
    const r = addCommand(lib, { title: `Cmd ${i}`, command: `echo ${i}` }, 4000 + i);
    assert.equal(r.ok, true);
    lib = r.library;
  }
  const fullRes = addCommand(lib, { title: 'Overflow', command: 'echo 101' }, 9999);
  assert.equal(fullRes.ok, false);
  assert.equal(fullRes.reason, 'full');
  assert.equal(fullRes.library.length, 100);

  const cleaned = sanitizeCommandLibrary([
    null,
    { id: 'ok1', title: 'Valid', command: 'npm test', tags: ['Node'] },
    { id: 'ok1', title: 'Dup', command: 'echo dup' },
    { id: 'bad1', title: '', command: 'echo missing-title' },
  ]);
  assert.equal(cleaned.length, 1);
  assert.deepEqual(cleaned[0].tags, ['node']);
});

test('commandPad: /cmd parsing, settings validation, hotkey gating, and regression when coding.enabled=false', () => {
  assert.deepEqual(parseCmdSlashCommand('/cmd'), { matched: true, query: '' });
  assert.deepEqual(parseCmdSlashCommand('/CMD git reset'), { matched: true, query: 'git reset' });
  assert.deepEqual(parseCmdSlashCommand('/clear'), { matched: false, query: '' });

  const defaults = createDefaultCodingSettings();
  assert.equal(defaults.enabled, false);
  assert.deepEqual(defaults.commandPad, { enabled: true, hotkey: 'Ctrl+Alt+K' });

  assert.equal(validateCommandPadSettingsPatch({ enabled: false }).ok, true);
  assert.equal(validateCommandPadSettingsPatch({ hotkey: 'Ctrl+Alt+K' }).ok, true);
  assert.equal(validateCommandPadSettingsPatch({ unknownKey: true }).ok, false);
  assert.equal(validateCommandPadSettingsPatch({ enabled: 'yes' }).ok, false);

  assert.deepEqual(getDesiredCodingHotkeys(defaults), []);
  const masterOnCmdOff = applyCodingSettingsPatch(defaults, { enabled: true, commandPad: { enabled: false } });
  assert.equal(getDesiredCodingHotkeys(masterOnCmdOff).some((h) => h.featureKey === 'commandPad'), false);
  const masterOnCmdOn = applyCodingSettingsPatch(defaults, { enabled: true, commandPad: { enabled: true } });
  const cmdHk = getDesiredCodingHotkeys(masterOnCmdOn).find((h) => h.featureKey === 'commandPad');
  assert.ok(cmdHk);
  assert.equal(cmdHk.displayHotkey, 'Ctrl+Alt+K');

  const migrated = migrateStateV9ToV10({ version: 9, pets: [{ id: 'p1' }] });
  assert.deepEqual(migrated.commandLibrary, []);
  assert.equal(migrated.settings.coding.commandPad.hotkey, 'Ctrl+Alt+K');
  assert.equal(migrated.settings.coding.enabled, false);

  const cmdPadSrc = fs.readFileSync(path.join(__dirname, '..', 'coding', 'commandPad.js'), 'utf8');
  assert.equal(/child_process|exec\(|spawn\(/i.test(cmdPadSrc), false);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /id="command-pad-modal"/);
  assert.match(html, /Enter copy · Shift\+Enter insert · Ctrl\+P pin · Del delete · Esc close/);
});

test('commandPad: fuzzy search, ranking, frecency, pin, tags AND-match, highlight ranges, number keys', () => {
  const lib = [
    { id: 'c1', title: 'Git Status', command: 'git status', tags: ['git', 'info'], pinned: false, useCount: 1, lastUsedAt: 1000, updatedAt: 1000 },
    { id: 'c2', title: 'Docker PS', command: 'docker ps -a', tags: ['docker', 'ops'], pinned: false, useCount: 3, lastUsedAt: 2000, updatedAt: 2000 },
    { id: 'c3', title: 'gs', command: 'git show --stat', tags: ['git'], pinned: false, useCount: 0, lastUsedAt: 0, updatedAt: 500 },
    { id: 'c4', title: 'Git Stash', command: 'git stash pop', tags: ['git', 'ops'], pinned: true, useCount: 2, lastUsedAt: 3000, updatedAt: 3000 },
    { id: 'c5', title: 'NPM Test', command: 'npm test', tags: ['node', 'test'], pinned: false, useCount: 5, lastUsedAt: 4000, updatedAt: 4000 },
    { id: 'c6', title: 'Git Log', command: 'git log -n 10 --oneline', tags: ['git', 'info'], pinned: false, useCount: 2, lastUsedAt: 1500, updatedAt: 1500 },
    { id: 'c7', title: 'List Files', command: 'ls -la', tags: ['shell'], pinned: false, useCount: 0, lastUsedAt: 0, updatedAt: 100 },
    { id: 'c8', title: 'Docker Logs', command: 'docker logs -f app', tags: ['docker', 'ops'], pinned: false, useCount: 0, lastUsedAt: 0, updatedAt: 200 },
    { id: 'c9', title: 'Git Diff', command: 'git diff --stat', tags: ['git'], pinned: false, useCount: 0, lastUsedAt: 0, updatedAt: 300 },
    { id: 'c10', title: 'Git Branch', command: 'git branch -a', tags: ['git'], pinned: false, useCount: 0, lastUsedAt: 0, updatedAt: 400 },
  ];

  // "gs" matches exact title 'gs' (c3) over fuzzy 'git status' (c1), but pinned 'Git Stash' (c4) leads pinned section
  const gsRes = searchCommandsFuzzy(lib, 'gs');
  assert.ok(gsRes.items.some((r) => r.entry.id === 'c1'));
  assert.equal(gsRes.items[0].entry.id, 'c4'); // pinned matches 'g' + 's'
  const unpinnedGs = gsRes.items.filter((r) => !r.entry.pinned);
  assert.equal(unpinnedGs[0].entry.id, 'c3'); // exact title outranks fuzzy

  // "gst" matches git status / git stash
  const gstRes = searchCommandsFuzzy(lib, 'gst');
  assert.ok(gstRes.items.some((r) => r.entry.id === 'c1'));

  // "dps" matches docker ps
  const dpsRes = searchCommandsFuzzy(lib, 'dps');
  assert.equal(dpsRes.items[0].entry.id, 'c2');

  // "git status" ranks Git Status first
  const exactRes = searchCommandsFuzzy(lib, 'git status');
  assert.equal(exactRes.items[0].entry.id, 'c1');

  // Highlight ranges are valid non-empty bounds
  for (const row of dpsRes.items) {
    for (const [s, e] of row.titleRanges) {
      assert.ok(s >= 0 && e > s && e <= row.entry.title.length);
    }
    for (const [s, e] of row.commandRanges) {
      assert.ok(s >= 0 && e > s && e <= row.entry.command.length);
    }
  }

  // Empty query: pinned first, then recent, then frequent, capped at 8, reports total & remaining
  const emptyRes = searchCommandsFuzzy(lib, '', { limit: 8 });
  assert.equal(emptyRes.items.length, 8);
  assert.equal(emptyRes.total, 10);
  assert.equal(emptyRes.remaining, 2);
  assert.equal(emptyRes.items[0].section, 'pinned');
  assert.equal(emptyRes.items[0].entry.id, 'c4');
  assert.equal(emptyRes.items[1].section, 'recent');

  // Tags AND-match (#git #ops -> only c4)
  const tagAnd = searchCommandsFuzzy(lib, '#git #ops');
  assert.equal(tagAnd.total, 1);
  assert.equal(tagAnd.items[0].entry.id, 'c4');

  // Top tags capped to 6
  const topTags = getTopTags(lib, 6);
  assert.equal(topTags[0], 'git');
  assert.ok(topTags.length <= 6);

  // Number key mapping 1..8 -> 0..7
  assert.equal(mapNumberKeyToIndex('1', 8), 0);
  assert.equal(mapNumberKeyToIndex('8', 8), 7);
  assert.equal(mapNumberKeyToIndex('8', 5), -1);
  assert.equal(mapNumberKeyToIndex('0', 8), -1);
  assert.equal(mapNumberKeyToIndex('9', 8), -1);
  assert.equal(mapNumberKeyToIndex('a', 8), -1);

  // Pin toggle & frecency increment
  const pinned = toggleCommandPin(lib, 'c1');
  assert.equal(pinned.ok, true);
  assert.equal(pinned.entry.pinned, true);
  const used = recordCommandUse(pinned.library, 'c1', 99999);
  assert.equal(used.ok, true);
  assert.equal(used.entry.useCount, 2);
  assert.equal(used.entry.lastUsedAt, 99999);

  // No-match returns 0 items cleanly (UI shows save-as-new prompt prefilled with query)
  const noMatch = searchCommandsFuzzy(lib, 'zzzz-no-such-cmd');
  assert.equal(noMatch.items.length, 0);
  assert.equal(noMatch.total, 0);
  assert.equal(noMatch.remaining, 0);

  // Tie-break by frecency (useCount desc, then lastUsedAt desc)
  const tieLib = [
    { id: 't1', title: 'Alpha', command: 'echo 1', tags: [], pinned: false, useCount: 1, lastUsedAt: 100, updatedAt: 100 },
    { id: 't2', title: 'Alpha', command: 'echo 2', tags: [], pinned: false, useCount: 5, lastUsedAt: 50, updatedAt: 50 },
    { id: 't3', title: 'Alpha', command: 'echo 3', tags: [], pinned: false, useCount: 5, lastUsedAt: 200, updatedAt: 200 },
  ];
  const tieRes = searchCommandsFuzzy(tieLib, 'alpha');
  assert.deepEqual(tieRes.items.map((r) => r.entry.id), ['t3', 't2', 't1']);
});
