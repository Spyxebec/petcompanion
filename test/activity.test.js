const test = require('node:test');
const assert = require('node:assert/strict');

const {
  redactTitle,
  classifyApp,
  extractBrowserSiteKey,
  createActivityAnalyzer,
} = require('../activity/analyzer');
const {
  isWithinQuietHours,
  shouldComment,
  recordCommentResult,
  postProcessActivityReply,
} = require('../activity/gate');
const { createActivitySampler } = require('../activity/sampler');
const {
  createDefaultActivityAwareness,
  validateActivitySettingsPatch,
  migrateStateV8ToV9,
} = require('../activity/state-v9');
const { redactSecretsDeep } = require('../diagnostics/collector');

test('redactTitle redacts emails, URLs, quoted strings, long digits, and truncates <= 40 chars', () => {
  const fixtures = [
    ['Inbox (3) - alice@example.com - Gmail', '[email]'],
    ['https://secret.internal.corp/token/abc123 - Chrome', '[url]'],
    ['Reviewing github.com/acme/private-repo/pull/42', '[url]'],
    ['Editing "Project Phoenix Roadmap" v2', '[quoted]'],
    ["Notes on 'Confidential Salary 2026' draft", '[quoted]'],
    ['Order #9988776655 confirmation page', '[num]'],
    ['Pay 123456 to bob.smith@company.co.uk via https://pay.example.com/x', '[email]'],
    ['A very long document title that definitely exceeds forty characters easily', null],
    ['   spaced   out   title   ', 'spaced out title'],
    ['', ''],
    [null, ''],
    ['Ticket 44556677 - "User Crash" - dev@app.io', '[num]'],
  ];

  for (const [input, expectedToken] of fixtures) {
    const res = redactTitle(input);
    assert.ok(res.length <= 40, `Expected <= 40 chars, got ${res.length}: ${res}`);
    assert.ok(!/@/.test(res), `Leaked email in: ${res}`);
    assert.ok(!/https?:\/\//i.test(res), `Leaked URL in: ${res}`);
    assert.ok(!/\b\d{4,}\b/.test(res), `Leaked digit run in: ${res}`);
    if (expectedToken) {
      assert.ok(
        res.includes(expectedToken) || res === expectedToken,
        `Expected "${expectedToken}" in "${res}"`
      );
    }
  }
});

test('classifyApp and extractBrowserSiteKey classify known apps and sites', () => {
  assert.equal(classifyApp('Code.exe'), 'coding');
  assert.equal(classifyApp('chrome'), 'browser');
  assert.equal(classifyApp('Discord.exe'), 'comms');
  assert.equal(classifyApp('Spotify'), 'media');
  assert.equal(classifyApp('cs2.exe'), 'games');
  assert.equal(classifyApp('WINWORD.EXE'), 'docs');
  assert.equal(classifyApp('Figma'), 'design');
  assert.equal(classifyApp('random_unknown_app'), 'unknown');

  assert.equal(extractBrowserSiteKey('YouTube - Google Chrome'), 'youtube');
  assert.equal(extractBrowserSiteKey('Inbox (3) - a@b.com - Gmail'), 'gmail');
  assert.equal(extractBrowserSiteKey('Some Private Intranet Page'), null);
});

test('analyzer detects all 8 event types and ignores unknown apps', () => {
  const analyzer = createActivityAnalyzer();
  const base = 1_700_000_000_000;
  const min = 60 * 1000;

  // Unknown app produces no event
  assert.deepEqual(analyzer.processSample({ ts: base, app: 'mystery.exe', idleSec: 0 }), []);

  // long_focus (coding >= 30m)
  analyzer.processSample({ ts: base + 1 * min, app: 'code', idleSec: 0 });
  const focusEvs = analyzer.processSample({ ts: base + 32 * min, app: 'code', idleSec: 0 });
  assert.ok(focusEvs.some((e) => e.type === 'long_focus' && e.category === 'coding'));

  // focus_ended when leaving long_focus
  const endEvs = analyzer.processSample({ ts: base + 33 * min, app: 'chrome', idleSec: 0 });
  assert.ok(endEvs.some((e) => e.type === 'focus_ended' && e.category === 'coding'));

  // returned_to_work after >= 10m away
  const retEvs = analyzer.processSample({ ts: base + 45 * min, app: 'code', idleSec: 0 });
  assert.ok(retEvs.some((e) => e.type === 'returned_to_work' && e.category === 'coding'));

  // social_during_work during morning-afternoon
  analyzer.processSample({ ts: base + 46 * min, app: 'discord', idleSec: 0 }, { timePeriod: 'afternoon' });
  const socEvs = analyzer.processSample(
    { ts: base + 48 * min, app: 'discord', idleSec: 0 },
    { timePeriod: 'afternoon' }
  );
  assert.ok(socEvs.some((e) => e.type === 'social_during_work' && e.category === 'comms'));

  // late_media during night/late_night
  analyzer.processSample({ ts: base + 49 * min, app: 'spotify', idleSec: 0 }, { timePeriod: 'night' });
  const lateEvs = analyzer.processSample(
    { ts: base + 51 * min, app: 'spotify', idleSec: 0 },
    { timePeriod: 'night' }
  );
  assert.ok(lateEvs.some((e) => e.type === 'late_media' && e.category === 'media'));

  // game_ended
  analyzer.processSample({ ts: base + 52 * min, app: 'cs2', idleSec: 0 });
  const gameEndEvs = analyzer.processSample({ ts: base + 60 * min, app: 'code', idleSec: 0 });
  assert.ok(gameEndEvs.some((e) => e.type === 'game_ended' && e.category === 'games'));

  // long_idle (idle >= 10m)
  const idleEvs = analyzer.processSample({ ts: base + 75 * min, app: 'code', idleSec: 620 });
  assert.ok(idleEvs.some((e) => e.type === 'long_idle'));

  // switch_storm (>= 8 switches in 10m)
  const stormAnalyzer = createActivityAnalyzer();
  const apps = ['code', 'chrome', 'discord', 'spotify', 'winword', 'figma', 'code', 'chrome', 'discord', 'spotify'];
  let sawStorm = false;
  for (let i = 0; i < apps.length; i += 1) {
    const evs = stormAnalyzer.processSample({ ts: base + i * 20_000, app: apps[i], idleSec: 0 });
    if (evs.some((e) => e.type === 'switch_storm')) sawStorm = true;
  }
  assert.ok(sawStorm, 'Expected switch_storm after >= 8 switches in 10m');
});

test('gate enforces hard suppresses, cooldowns, budgets, multipliers, and SKIP preserves cooldown', () => {
  const now = 1_700_000_000_000;
  const ev = { type: 'long_focus', category: 'coding', durationMin: 35, salience: 0.7 };
  const baseCtx = {
    now,
    enabled: true,
    verbosity: 'normal',
    timePeriod: 'afternoon',
    currentApp: 'code',
    budgetState: {},
  };

  assert.equal(shouldComment(ev, { ...baseCtx, enabled: false }).reason, 'disabled');
  assert.equal(shouldComment(ev, { ...baseCtx, dnd: true }).reason, 'dnd');
  assert.equal(shouldComment(ev, { ...baseCtx, quietHoursActive: true }).reason, 'quiet_hours');
  assert.equal(shouldComment(ev, { ...baseCtx, isMeeting: true }).reason, 'meeting');
  assert.equal(shouldComment(ev, { ...baseCtx, isFullscreen: true }).reason, 'fullscreen');
  assert.equal(shouldComment(ev, { ...baseCtx, isScreenSharing: true }).reason, 'screen_sharing');
  assert.equal(shouldComment(ev, { ...baseCtx, windowHidden: true }).reason, 'window_hidden');
  assert.equal(shouldComment(ev, { ...baseCtx, batteryPct: 15 }).reason, 'low_battery');
  assert.equal(
    shouldComment(ev, { ...baseCtx, mutedCategories: { coding: now + 10000 } }).reason,
    'muted_category'
  );
  assert.equal(
    shouldComment(ev, { ...baseCtx, excludedApps: ['code'] }).reason,
    'excluded_app'
  );

  // Normal salience 0.7 >= 0.55 passes
  const okRes = shouldComment(ev, baseCtx);
  assert.equal(okRes.allowed, true);
  assert.equal(okRes.score, 0.7);

  // Rare verbosity 0.7 * 0.5 = 0.35 < 0.55 fails
  assert.equal(shouldComment(ev, { ...baseCtx, verbosity: 'rare' }).allowed, false);

  // late_night 0.7 * 0.6 = 0.42 < 0.55 fails
  assert.equal(shouldComment(ev, { ...baseCtx, timePeriod: 'late_night' }).allowed, false);

  // SKIP does not consume cooldown
  const afterSkip = recordCommentResult({}, ev, { now, skipped: true });
  assert.equal(shouldComment(ev, { ...baseCtx, now: now + 1000, budgetState: afterSkip }).allowed, true);

  // Actual comment consumes cooldown & 10m budget
  const afterSend = recordCommentResult({}, ev, { now, skipped: false });
  assert.equal(
    shouldComment(ev, { ...baseCtx, now: now + 60_000, budgetState: afterSend }).reason,
    'type_cooldown'
  );
  // Different event within 10m hits budget_10m
  const ev2 = { type: 'focus_ended', category: 'coding', durationMin: 36, salience: 0.8 };
  assert.equal(
    shouldComment(ev2, { ...baseCtx, now: now + 60_000, budgetState: afterSend }).reason,
    'budget_10m'
  );
  // Novelty decay: after 10m (different type passes, same type after cooldown gets 0.4x)
  const afterCooldown = now + 61 * 60 * 1000;
  const repeatRes = shouldComment(ev, { ...baseCtx, now: afterCooldown, budgetState: afterSend });
  assert.equal(repeatRes.allowed, false);
  assert.equal(repeatRes.score, 0.28);
});

test('isWithinQuietHours handles overnight and daytime ranges', () => {
  const qh = { enabled: true, start: '23:00', end: '08:00' };
  const late = new Date(2026, 0, 1, 23, 30);
  const early = new Date(2026, 0, 2, 7, 15);
  const day = new Date(2026, 0, 2, 14, 0);
  assert.equal(isWithinQuietHours(qh, late), true);
  assert.equal(isWithinQuietHours(qh, early), true);
  assert.equal(isWithinQuietHours(qh, day), false);
});

test('postProcessActivityReply strips markdown, caps 80 chars, handles SKIP, and rejects leaks', () => {
  assert.deepEqual(postProcessActivityReply('SKIP'), {
    skip: true,
    rejectedReason: 'model_skip',
    text: '',
  });
  const md = postProcessActivityReply('**Nice** focus on `coding`!');
  assert.equal(md.skip, false);
  assert.equal(md.text, 'Nice focus on coding!');

  const long = postProcessActivityReply(
    'You have been coding very steadily for quite a long time now, maybe take a short stretch break soon.'
  );
  assert.equal(long.skip, false);
  assert.ok(long.text.length <= 80);

  assert.equal(postProcessActivityReply('Check alice@example.com now').rejectedReason, 'email_leak');
  assert.equal(postProcessActivityReply('Visit https://foo.com/bar').rejectedReason, 'url_leak');
  assert.equal(
    postProcessActivityReply('Still watching YouTube?', { titleSnippet: 'youtube' }).rejectedReason,
    'title_leak'
  );
});

test('sampler regression: does not poll psHost when shouldSkip returns true', async () => {
  let hostCalls = 0;
  const fakeHost = {
    sample: async () => {
      hostCalls += 1;
      return { ts: Date.now(), app: 'code', title: 'x', idleSec: 0, fullscreen: false, meeting: false, confidence: 'high' };
    },
  };
  const sampler = createActivitySampler({
    psHost: fakeHost,
    shouldSkip: () => true,
    getPollIntervalMs: () => 25000,
    onSample: () => {
      throw new Error('Should not emit sample when skipped');
    },
  });
  const res = await sampler.sampleOnce();
  assert.equal(res, null);
  assert.equal(hostCalls, 0);
});

test('v8 -> v9 migration preserves all v8 fields and defaults activityAwareness.enabled to false', () => {
  const v8 = {
    version: 8,
    window: { x: 100, y: 200 },
    settings: { muted: true, timeAwareness: true },
    firstRunAt: 1700000000000,
    activeChatPetId: 'pet-1',
    pets: [{ id: 'pet-1', name: 'Bolt', stats: { energy: 80, hunger: 30, mood: 75 } }],
    retiredPets: [],
  };
  const v9 = migrateStateV8ToV9(v8);
  assert.equal(v9.version, 9);
  assert.deepEqual(v9.window, v8.window);
  assert.deepEqual(v9.settings, v8.settings);
  assert.deepEqual(v9.pets, v8.pets);
  assert.equal(v9.activityAwareness.enabled, false);
  assert.deepEqual(v9.activityAwareness, createDefaultActivityAwareness());
});

test('validateActivitySettingsPatch rejects unknown keys and bad types', () => {
  assert.equal(validateActivitySettingsPatch({ enabled: true }).ok, true);
  assert.equal(validateActivitySettingsPatch({ verbosity: 'rare' }).ok, true);
  assert.equal(validateActivitySettingsPatch({ unknownField: 123 }).ok, false);
  assert.equal(validateActivitySettingsPatch({ enabled: 'yes' }).ok, false);
  assert.equal(validateActivitySettingsPatch({ verbosity: 'loud' }).ok, false);
  assert.equal(validateActivitySettingsPatch({ quietHours: { start: '99:99' } }).ok, false);
});

test('simulated 45-min coding session produces exactly one long_focus comment', () => {
  const analyzer = createActivityAnalyzer();
  const base = 1_700_000_000_000;
  let budget = {};
  let allowedCount = 0;

  for (let m = 0; m <= 45; m += 5) {
    const ts = base + m * 60_000;
    const events = analyzer.processSample({
      ts,
      app: 'code',
      title: 'secret-project - a@b.com - VS Code',
      idleSec: 0,
    });
    for (const ev of events) {
      const dec = shouldComment(ev, {
        now: ts,
        enabled: true,
        verbosity: 'normal',
        timePeriod: 'afternoon',
        currentApp: 'code',
        budgetState: budget,
      });
      if (dec.allowed) {
        allowedCount += 1;
        budget = recordCommentResult(budget, ev, { now: ts, skipped: false });
      }
      assert.ok(!JSON.stringify(ev).includes('a@b.com'));
      assert.ok(!JSON.stringify(ev).includes('secret-project'));
    }
  }
  assert.equal(allowedCount, 1);
});

test('redactSecretsDeep redacts API keys and tokens in exported state', () => {
  const redacted = redactSecretsDeep({
    geminiApiKey: 'AIzaSyDummySecretKey1234567890123',
    nested: { apiToken: 'tok_abc', safeName: 'Bolt' },
  });
  assert.equal(redacted.geminiApiKey, '[REDACTED]');
  assert.equal(redacted.nested.apiToken, '[REDACTED]');
  assert.equal(redacted.nested.safeName, 'Bolt');
});

const { createCyberCatModel } = require('../models/cyberCat');

test('CyberCatModel measure() exposes anchors, setTargets/update() are continuous, and draw() runs cleanly', () => {
  const m1 = createCyberCatModel();
  const m2 = createCyberCatModel();
  // Independent per-instance params & targets
  m1.setTargets({ earPerk: 0.9, facing: -1 });
  assert.notEqual(m1.targets.earPerk, m2.targets.earPerk);
  // setTargets never jumps current params immediately
  assert.equal(m1.params.earPerk, 0);
  assert.equal(m1.params.facing, 1);

  const metrics = m1.measure();
  assert.equal(metrics.width, 180);
  assert.equal(metrics.height, 240);
  assert.equal(metrics.dropRadius, 40);
  assert.ok(metrics.anchorHead && typeof metrics.anchorHead.y === 'number');
  assert.ok(metrics.anchorMouth && typeof metrics.anchorMouth.y === 'number');
  assert.ok(metrics.anchorGround && metrics.anchorGround.y === 0);

  // dtSeconds-based update advances smoothly without snapping
  m1.update(0.016);
  assert.ok(m1.params.earPerk > 0 && m1.params.earPerk < 0.9);
  assert.ok(m1.params.facing < 1 && m1.params.facing > -1);
  assert.ok(m1.params.bobPhase > 0);

  // reducedMotion zeroes motion cleanly on update
  m1.setTargets({ reducedMotion: true });
  for (let i = 0; i < 40; i += 1) m1.update(0.033);
  assert.ok(m1.params.bobAmp < 0.05);

  const noop = () => {};
  const mockCtx = {
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arcTo: noop,
    arc: noop,
    ellipse: noop,
    bezierCurveTo: noop,
    quadraticCurveTo: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    fillRect: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
  };

  for (const eyeShape of ['normal', 'closed', 'squint', 'heart', 'wide', 'spinner']) {
    m1.setParams({ eyeShape, trimPulsePos: 0.5, trimPulseAlpha: 1, trimFlash: 0.8 });
    m1.draw(mockCtx, { x: 100, y: 240, scale: 0.32, facing: -1 });
  }
});

const fs = require('node:fs');
const path = require('node:path');
const {
  isTextEditorApp,
  buildCaretExclusionZone,
  toLocalRect,
  chooseRetreatTarget,
  evaluateCaretAvoidance,
  zonesApproximatelyEqual,
} = require('../awareness/caretAvoidance');

test('caretAvoidance: rejects cursor/self/empty rects, anchors to valid Win32 rcCaret', () => {
  assert.equal(isTextEditorApp('notepad.exe'), true);
  assert.equal(isTextEditorApp('Code'), true);
  assert.equal(isTextEditorApp('mspaint.exe'), false);

  // Explicitly refuses cursor-based exclusion zones
  assert.equal(
    buildCaretExclusionZone({
      hasCaret: true,
      source: 'cursor',
      caretRect: { left: 500, top: 400, right: 502, bottom: 420 },
    }),
    null,
  );
  // Ignores our own Electron app process
  assert.equal(
    buildCaretExclusionZone({
      isSelf: true,
      hasCaret: true,
      caretRect: { left: 500, top: 400, right: 502, bottom: 420 },
    }),
    null,
  );
  // No caret -> null even in a text editor (never falls back to mouse)
  assert.equal(
    buildCaretExclusionZone({
      hasCaret: false,
      app: 'code.exe',
      caretRect: null,
      fgRect: { left: 0, top: 0, right: 1200, bottom: 800 },
    }),
    null,
  );
  // Rejects degenerate zero rect or absurdly tall rect
  assert.equal(
    buildCaretExclusionZone({ hasCaret: true, caretRect: { left: 0, top: 0, right: 0, bottom: 0 } }),
    null,
  );
  assert.equal(
    buildCaretExclusionZone({ hasCaret: true, caretRect: { left: 100, top: 100, right: 102, bottom: 500 } }),
    null,
  );

  // Valid rcCaret builds a typing-line band clamped to fgRect
  const zone = buildCaretExclusionZone({
    hasCaret: true,
    app: 'notepad.exe',
    caretRect: { left: 300, top: 400, right: 302, bottom: 418 },
    fgRect: { left: 200, top: 100, right: 800, bottom: 700 },
  });
  assert.ok(zone);
  assert.equal(zone.source, 'caret');
  assert.equal(zone.left, 200);
  assert.equal(zone.right, 542);
  assert.equal(zone.top, 372);
  assert.equal(zone.bottom, 446);

  const local = toLocalRect(zone, { x: 100, y: 120 });
  assert.deepEqual(local, { left: 100, top: 252, right: 442, bottom: 326, source: 'caret' });
  assert.equal(zonesApproximatelyEqual(local, { ...local, left: local.left + 2 }), true);
  assert.equal(zonesApproximatelyEqual(local, { ...local, left: local.left + 20 }), false);

  // UIA caret (modern browsers/VS Code) preserves source 'uia-caret'
  const uiaCaretZone = buildCaretExclusionZone({
    hasCaret: true,
    source: 'uia-caret',
    app: 'Code',
    caretRect: { left: 400, top: 500, right: 402, bottom: 520 },
    fgRect: { left: 0, top: 0, right: 1536, bottom: 864 },
  });
  assert.ok(uiaCaretZone);
  assert.equal(uiaCaretZone.source, 'uia-caret');
  assert.equal(uiaCaretZone.top, 472);
  assert.equal(uiaCaretZone.bottom, 548);

  // UIA Edit box (focused input field when collapsed caret rect is empty) uses actual box bounds
  const uiaEditZone = buildCaretExclusionZone({
    hasCaret: true,
    source: 'uia-edit',
    app: 'chrome',
    caretRect: { left: 200, top: 600, right: 800, bottom: 650 },
  });
  assert.deepEqual(uiaEditZone, {
    left: 184,
    top: 580,
    right: 816,
    bottom: 670,
    source: 'uia-edit',
  });
});

test('caretAvoidance: retreats up-left/up-right above caret line, respects toggle and cooldown', () => {
  const bounds = { minX: 40, maxX: 392, minY: 40, maxY: 392 };
  const zone = { left: 80, top: 260, right: 440, bottom: 316, source: 'caret' };
  const petOnLine = { x: 200, y: 230, width: 88, height: 88 };

  // Toggle OFF -> never retreats
  assert.deepEqual(
    evaluateCaretAvoidance({ enabled: false, petRect: petOnLine, caretZoneLocal: zone, bounds, nowMs: 5000 }),
    { shouldRetreat: false, reason: 'disabled', target: null },
  );

  // Cursor source -> explicitly ignored even when enabled
  assert.deepEqual(
    evaluateCaretAvoidance({
      enabled: true,
      petRect: petOnLine,
      caretZoneLocal: { ...zone, source: 'cursor' },
      bounds,
      nowMs: 5000,
    }),
    { shouldRetreat: false, reason: 'cursor-ignored', target: null },
  );

  // No overlap -> stays put
  assert.equal(
    evaluateCaretAvoidance({
      enabled: true,
      petRect: { x: 200, y: 80, width: 88, height: 88 },
      caretZoneLocal: zone,
      bounds,
      nowMs: 5000,
    }).shouldRetreat,
    false,
  );

  // Inside cooldown -> stays put (no bouncing)
  assert.equal(
    evaluateCaretAvoidance({
      enabled: true,
      petRect: petOnLine,
      caretZoneLocal: zone,
      bounds,
      nowMs: 5000,
      lastRetreatAt: 4500,
      cooldownMs: 1200,
    }).reason,
    'cooldown',
  );

  // Valid overlap -> retreats up-left/up-right completely above zone.top
  const res = evaluateCaretAvoidance({
    enabled: true,
    petRect: petOnLine,
    caretZoneLocal: zone,
    bounds,
    nowMs: 5000,
    lastRetreatAt: 0,
  });
  assert.equal(res.shouldRetreat, true);
  assert.ok(res.target.dir === 'up-left' || res.target.dir === 'up-right');
  assert.ok(res.target.y + petOnLine.height <= zone.top, 'Retreat target must exit above caret line');

  // Pinned at left edge -> chooses up-right
  const leftEdge = chooseRetreatTarget({ x: 40, y: 230, width: 88, height: 88 }, zone, bounds);
  assert.equal(leftEdge.dir, 'up-right');
  assert.ok(leftEdge.y + 88 <= zone.top);

  // Pinned at right edge -> chooses up-left
  const rightEdge = chooseRetreatTarget({ x: 392, y: 230, width: 88, height: 88 }, zone, bounds);
  assert.equal(rightEdge.dir, 'up-left');
  assert.equal(rightEdge.verticalDir, -1);
  assert.ok(rightEdge.y + 88 <= zone.top);

  // Typing at the top (e.g. browser address bar) -> no room above, retreats DOWN below the bar
  const topZone = { left: 40, top: 30, right: 480, bottom: 96, source: 'uia-edit' };
  const topBarRetreat = chooseRetreatTarget({ x: 240, y: 40, width: 88, height: 88 }, topZone, bounds);
  assert.equal(topBarRetreat.verticalDir, 1);
  assert.ok(topBarRetreat.dir === 'down-left' || topBarRetreat.dir === 'down-right');
  assert.ok(topBarRetreat.y >= topZone.bottom, 'Retreat target must exit below top address bar');

  // Tray toggle wiring check
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  const rendererSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  assert.match(mainSrc, /label:\s*'Avoid text cursor'/);
  assert.match(mainSrc, /avoidTextCaret:\s*true/);
  assert.match(preloadSrc, /onCaretZone:/);
  assert.match(rendererSrc, /onCaretZone\?\.\(\(zone\)\s*=>/);
});
