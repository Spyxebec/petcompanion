const IS_DEV = true;
const USE_MOCK_LLM = false;

const CONFIG = {
  walkSpeed: 80, // px/sec
  pauseMinMs: 1500,
  pauseMaxMs: 5000,
  lookDurationMs: 500,
  sleepAfterMs: 270000,
  lowEnergySleepAfterMs: 240000,
  sleepDurationMinMs: 240000,
  sleepDurationMaxMs: 300000,
  lateNightWakeMs: 15000,
  squashDurationMs: 150,
  walkLegPeriodMs: 150,
  dragThresholdPx: 5,
  typewriterCharMs: 24,
  maxRecentMessages: 20,
  maxMessageAgeMs: 7 * 24 * 60 * 60 * 1000,
  maxHistoryExchanges: 6,
  maxLikes: 10,
  sessionTickMs: 60000,
  absenceGreetingThresholdMs: 2 * 3600 * 1000,
  hungerThoughtIntervalMs: 11000,
  hungerThoughtDurationMs: 3200,
  marginPx: 40,
  maxDtMs: 50,
  zSpawnIntervalMs: 900,
  zMaxAgeMs: 2200,
  proactiveAutoDismissMs: 12000,
  proactiveFadeMs: 300,
  proactiveSoundCooldownMs: 30 * 60 * 1000,
  proactiveMaxChars: 120,
  fullscreenEyeDim: 0.3,
  fullscreenReorientMs: 30000,
  meetingGroggyMs: 5000,
  clickMaxDistPx: 5,
  clickMaxMs: 300,
  doubleClickMaxMs: 300,
  doubleClickMaxDistPx: 20,
  singleClickDelayMs: 210,
  petMinMs: 400,
  petMaxMs: 3000,
  petMaxDragDistPx: 100,
  petHoldSquintMs: 800,
  petWindowMs: 60000,
  snackSize: 18,
  snackFeedRadiusPx: 40,
  snackFadeWaitMs: 5000,
  snackFadeOutMs: 400,
  banterRadiusPx: 200,
  banterMaxChars: 80,
  banterStaggerMs: 4000,
  banterAutoDismissMs: 5000,
  bob: {
    idle: { amp: 3, freq: 0.004 },
    walk: { amp: 4.5, freq: 0.012 },
    look: { amp: 2, freq: 0.004 },
    sleep: { amp: 1.2, freq: 0.002 },
    react: { amp: 2, freq: 0.004 },
    chat: { amp: 2, freq: 0.003 },
    carried: { amp: 0, freq: 0.004 },
    petted: { amp: 1.5, freq: 0.008 },
    eating: { amp: 1, freq: 0.004 },
  },
};

const PET_DEFAULT_SIZE = 88;

const PALETTE = {
  outline: '#0f172a',
  darkGrey: '#1e293b',
  midGrey: '#334155',
  lightGrey: '#64748b',
  visor: '#090d16',
  eyeCore: '#cffafe',
};

const TRAIT_HUES = {
  chatty: 180,  // cyan (baseline)
  clingy: 335,  // warm pink
  grumpy: 32,   // amber/orange
  curious: 145, // soft green
  chill: 212,   // soft blue
};

function createRuntimePet(saved = {}, index = 0) {
  const baseHue = typeof saved.baseHue === 'number' ? saved.baseHue : 180;
  const traits = {
    chatty: 30,
    clingy: 30,
    grumpy: 30,
    curious: 30,
    chill: 30,
    ...(saved.traits && typeof saved.traits === 'object' ? saved.traits : {}),
  };
  const pos = saved.position && typeof saved.position === 'object' ? saved.position : null;
  const hasPos = pos && Number.isFinite(pos.x) && Number.isFinite(pos.y);

  return {
    id: typeof saved.id === 'string' && saved.id ? saved.id : `pet-${index + 1}`,
    name: typeof saved.name === 'string' && saved.name ? saved.name : 'Cybercat',
    width: PET_DEFAULT_SIZE,
    height: PET_DEFAULT_SIZE,
    x: hasPos ? pos.x : 0,
    y: hasPos ? pos.y : 0,
    hasInitializedPosition: hasPos,
    facing: 1, // 1 = right, -1 = left
    baseHue,
    currentEyeHue: baseHue,
    current: 'idle',
    previous: 'idle',
    returnState: 'idle',
    wokeFromSleep: false,
    hover: false,
    squashT: 0,
    happyFrames: 0,
    elapsedMs: 0,
    stateDurationMs: 0,
    targetX: null,
    targetY: null,
    goingToSleep: false,
    manualSleep: false,
    lastInteractionMs: performance.now(),
    zParticles: [],
    zSpawnTimerMs: 0,
    nightYawnTimerMs: 0,
    lateNightWokenActive: false,
    lastWakeAt: typeof saved.lastWakeAt === 'number' ? saved.lastWakeAt : null,
    lastWakeSyncMs: 0,
    eatAnim: { active: false, phase: 'notice', elapsedMs: 0, chewed: false },
    retreatAnim: null,
    retreatBias: null, // { verticalDir: -1 | 1, expiresAtMs }
    trickAnim: null, // { kind: 'spin' | 'wave' | 'highfive', elapsedMs, durationMs }
    trickXp: 0,
    lastCaretRetreatAt: 0,
    refuseHeadShakeMs: 0,
    petHoldUntil: 0,
    petRockAngle: 0,
    petRockTarget: 0,
    petAntennaPhase: 0,
    reactTiltUntil: 0,
    hungerThoughtTimerMs: 0,
    hungerThoughtVisible: false,
    currentBobOffset: 0,
    bobPhaseMs: Math.random() * Math.PI * 2,
    tailPhase: Math.random() * Math.PI * 2,
    footPhase: 0,
    blinkTimerMs: 3000 + Math.random() * 4000,
    blinkProgressMs: 0,
    isBlinking: false,
    doubleBlinkPending: false,
    currentWalkSpeedPx: 80,
    dragVelX: 0,
    earTwitchTimerMs: 4000 + Math.random() * 4000,
    earTwitchUntil: 0,
    gameFlashUntil: 0,
    gameFlickerUntil: 0,
    llmWaiting: false,
    model: window.CyberCatModel?.createCyberCatModel?.() || null,
    stats: {
      energy: 80,
      hunger: 30,
      mood: 70,
      ...(saved.stats && typeof saved.stats === 'object' ? saved.stats : {}),
    },
    traits,
    facts: {
      userName: saved.facts?.userName || null,
      likes: Array.isArray(saved.facts?.likes) ? [...saved.facts.likes] : [],
      notes: Array.isArray(saved.facts?.notes) ? [...saved.facts.notes] : [],
    },
    recentMessages: Array.isArray(saved.recentMessages)
      ? saved.recentMessages
          .map((m) => ({
            role: m.role,
            content: m.content ?? m.text,
            ts: m.ts || Date.now(),
          }))
          .filter((m) => m.content)
      : [],
    interactions: {
      lastPettedAt: null,
      pettingCountInWindow: 0,
      pettingWindowStart: null,
      miniGameBest: 0,
      lastMiniGameAt: null,
      ...(saved.interactions && typeof saved.interactions === 'object' ? saved.interactions : {}),
    },
    lastInteractionAt: saved.lastInteractionAt || Date.now(),
    lastEngagedAt: saved.lastEngagedAt || saved.lastInteractionAt || Date.now(),
    sessionAbsenceMs: 0,
    hasGreetedAbsence: false,
  };
}

const runtimePets = [createRuntimePet({ id: 'pet-default', name: 'Cybercat' }, 0)];
let activeChatPetId = runtimePets[0].id;
let chatOpen = false;
let lastCursor = null;

function getPetRuntimeById(petId) {
  if (!petId) return null;
  return runtimePets.find((p) => p.id === petId) || null;
}

function getActiveChatPet() {
  return getPetRuntimeById(activeChatPetId) || runtimePets[0] || null;
}

let petSettings = {
  muted: false,
  proactiveEnabled: true,
  awarenessEnabled: true,
  avoidTextCaret: true,
  reducedMotion: false,
};
// Active text-caret exclusion zone in local window coordinates (in-memory only, never logged/persisted).
// Strictly excludes mouse pointer coordinates.
let activeCaretZone = null;

let currentEyeBrightness = 1;
let currentFullscreenDim = 1;
let fullscreenActive = false;
let pendingFullscreenDim = false;
let fullscreenReorientUntil = 0;
let meetingGroggyUntil = 0;
let longFocusActive = false;
let currentAwareness = {
  activeApp: null,
  activeTitle: null,
  isFullscreen: null,
  isMeeting: false,
  isIdle: false,
  confidence: 'none',
};

let currentTimeInfo = {
  period: 'midday',
  nextPeriod: 'afternoon',
  minutesUntilNext: 0,
  sleepMs: 30000,
  speedMult: 1,
  energyDecayMult: 1,
  brightnessMult: 1,
  bobFreqMult: 1,
  timeAwareness: true,
  overridden: false,
};

const debugOverlay = document.getElementById('debug-overlay');
let debugOverlayOpen = false;
let diagFrameCount = 0;
let diagDrawCallCount = 0;
let diagFrameTimeSumMs = 0;
let diagLastReportAt = performance.now();
let diagLastFps = 0;
let diagLastFrameMs = 0;
let diagLastDrawCallsPerSec = 0;
let lastBenchMsPerPet = null;

function runCyberCatBenchmark() {
  const pet = getActiveChatPet();
  if (!pet?.model) return null;
  const benchCanvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(200, 260)
      : document.createElement('canvas');
  benchCanvas.width = 200;
  benchCanvas.height = 260;
  const bctx = benchCanvas.getContext('2d');
  if (!bctx) return null;
  const t0 = performance.now();
  for (let i = 0; i < 1000; i += 1) {
    pet.model.draw(bctx, { x: 100, y: 245, scale: 0.37, facing: 1 });
  }
  const elapsed = performance.now() - t0;
  lastBenchMsPerPet = Math.round((elapsed / 1000) * 1000) / 1000;
  return lastBenchMsPerPet;
}

async function refreshDebugOverlay() {
  if (!debugOverlayOpen || !debugOverlay) return;
  const snap = await window.petAPI?.getDiagSnapshot?.();
  if (!debugOverlayOpen || !debugOverlay) return;
  if (!snap) {
    debugOverlay.textContent = 'Diagnostics unavailable';
    return;
  }
  const petStr = (snap.pets || []).map((p) => `${p.name}:${p.state}`).join(', ') || 'none';
  const probeStr = snap.lastProbeResult
    ? `app=${snap.lastProbeResult.activeApp || 'null'} fs=${snap.lastProbeResult.isFullscreen} mtg=${snap.lastProbeResult.isMeeting} idle=${snap.lastProbeResult.isIdle} (${snap.lastProbeResult.confidence})`
    : 'none';
  debugOverlay.textContent =
    `FPS: ${diagLastFps} (${getFpsPromotionReason()}) | Frame: ${diagLastFrameMs}ms | DPR: ${snap.dpr}\n` +
    `Draw/s: ${diagLastDrawCallsPerSec} | Bench: ${lastBenchMsPerPet ?? '--'}ms/pet\n` +
    `CPU: ${snap.lastTreeCpuPercent ?? '--'}% | RAM: ${snap.lastWorkingSetMb ?? '--'}MB\n` +
    `Pets: ${petStr}\n` +
    `LLM Q: ${snap.llmQueueDepth} | Probes/m: ${snap.probeCountPerMin} | Ollama: ${snap.ollamaRssMb ?? '--'}MB\n` +
    `Proactive: ${snap.lastProactiveDecision}\n` +
    `Activity: ${snap.lastActivityDecision}\n` +
    `Probe: ${probeStr}`;
}

function toggleDebugOverlay() {
  debugOverlayOpen = !debugOverlayOpen;
  if (!debugOverlay) return;
  debugOverlay.classList.toggle('open', debugOverlayOpen);
  if (debugOverlayOpen) {
    runCyberCatBenchmark();
    refreshDebugOverlay();
  }
}

let isWindowHidden = false;
let activeDrag = null; // null | { kind: 'pet', petId } | { kind: 'snack' }
let gestureSession = null;
let snackDragOffset = null;
let snackHover = false;
let snackState = null;
let miniGame = {
  open: false,
  running: false,
  ended: false,
  score: 0,
  lives: 3,
  sparkX: 0,
  sparkY: 0,
  sparkVx: 0,
  sparkVy: 0,
  speed: 120,
  rafId: null,
  lastTickMs: 0,
  targetPetId: null,
};
let lastClickTime = null;
let lastClickPos = null;
let lastClickPetId = null;
let pendingSingleClickTimer = null;
let visibleBounds = null;
let activeProactiveBubble = null;
let queuedProactiveEvent = null;
let lastProactiveSoundAt = 0;
let proactiveHover = false;
let mutualProximityMs = 0;
let activeBanterBubble = null;
let banterSequenceGen = 0;

let lastFrameTime = performance.now();
let typewriterTimerId = null;
let replyGeneration = 0;
let isAwaitingReply = false;
let activeAbortController = null;
let nextRequestId = 0;

const canvas = document.getElementById('pet-canvas');
const ctx = canvas.getContext('2d');

const chatBubble = document.getElementById('chat-bubble');
const chatTitleEl = document.getElementById('chat-title');
const chatSwapBtn = document.getElementById('chat-swap-btn');
const chatStateLabelEl = document.getElementById('chat-state-label');
const statEnergyBar = document.getElementById('stat-energy');
const statHungerBar = document.getElementById('stat-hunger');
const statMoodBar = document.getElementById('stat-mood');
const chatCloseBtn = document.getElementById('chat-close');
const chatExpandBtn = document.getElementById('chat-expand');
let chatExpanded = false;
const chatMessagesEl = document.getElementById('chat-messages');
const chatTypingEl = document.getElementById('chat-typing');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const chatSendBtn = document.getElementById('chat-send');
const chatTail = document.getElementById('chat-tail');
const proactiveBubble = document.getElementById('proactive-bubble');
const proactiveTextEl = document.getElementById('proactive-text');
const proactiveCloseBtn = document.getElementById('proactive-close');
const proactiveTail = document.getElementById('proactive-tail');
const banterBubble = document.getElementById('banter-bubble');
const banterTextEl = document.getElementById('banter-text');
const banterTail = document.getElementById('banter-tail');
const gameModal = document.getElementById('game-modal');
const gameCanvas = document.getElementById('game-canvas');
const gameCtx = gameCanvas.getContext('2d');
const gameScoreEl = document.getElementById('game-score');
const gameLivesEl = document.getElementById('game-lives');
const gameCloseBtn = document.getElementById('game-close');
const gameOverlay = document.getElementById('game-overlay');
const gameOverlayTitle = document.getElementById('game-overlay-title');
const gameOverlaySub = document.getElementById('game-overlay-sub');
const gameStartBtn = document.getElementById('game-start-btn');
// Coding Helper DOM elements & UI state
const focusRingEl = document.getElementById('focus-ring');
const focusRingTrackEl = document.getElementById('focus-ring-track');
const chatModeExitBtn = document.getElementById('chat-mode-exit');
const codingPreviewBubble = document.getElementById('coding-preview-bubble');
const codingPreviewTitleEl = document.getElementById('coding-preview-title');
const codingPreviewSnippetEl = document.getElementById('coding-preview-snippet');
const codingPreviewNoteEl = document.getElementById('coding-preview-note');
const codingPreviewInputForm = document.getElementById('coding-preview-input-form');
const codingPreviewInput = document.getElementById('coding-preview-input');
const codingPreviewSendBtn = document.getElementById('coding-preview-send');
const codingPreviewConfirmBtn = document.getElementById('coding-preview-confirm');
const codingPreviewCancelBtn = document.getElementById('coding-preview-cancel');
const codingPreviewTailEl = document.getElementById('coding-preview-tail');
let previewBubbleTookFocus = false;
const codingSettingsModal = document.getElementById('coding-settings-modal');
const journalPanelModal = document.getElementById('journal-panel');
const promptLibraryModal = document.getElementById('prompt-library-modal');
const commandPadModal = document.getElementById('command-pad-modal');
const commandPadSearchEl = document.getElementById('cmd-pad-search');
const commandPadTagsBarEl = document.getElementById('cmd-pad-tags-bar');
const commandPadListEl = document.getElementById('cmd-pad-list');
const commandPadMoreEl = document.getElementById('cmd-pad-more');
const commandPadPreviewEl = document.getElementById('cmd-pad-preview');
const commandPadFormEl = document.getElementById('cmd-pad-form');
const cheatsheetModal = document.getElementById('cheatsheet-modal');
const cheatsheetModesEl = document.getElementById('cheatsheet-modes');
const commandPadTitleInput = document.getElementById('cmd-pad-title-input');
const commandPadCommandInput = document.getElementById('cmd-pad-command-input');
const commandPadTagsInput = document.getElementById('cmd-pad-tags-input');
const commandPadFormErrorEl = document.getElementById('cmd-pad-form-error');
const commandPadToastEl = document.getElementById('cmd-pad-toast');

let chatMode = 'chat'; // 'chat' | 'duck' | 'explain' | 'promptReview'
let ephemeralDuckHistory = [];
let promptCoachExpandedNext = false;
let promptReviewSession = {
  phase: 'initial', // 'initial' | 'awaitingClarify' | 'finalized'
  originalPrompt: '',
  answers: [],
  lastImproved: '',
};

function resetPromptReviewSession() {
  promptReviewSession = {
    phase: 'initial',
    originalPrompt: '',
    answers: [],
    lastImproved: '',
  };
}
let duckAhaUntil = 0;
let codingSettingsOpen = false;
let journalPanelOpen = false;
let promptLibraryOpen = false;
let commandPadOpen = false;
let cheatsheetOpen = false;
let commandPadItems = [];
let commandPadSelectedIdx = 0;
let commandPadEditingId = null;
let commandPadToastTimer = null;
let pendingExplainCommandText = null;
let previewBubbleOpen = false;
let codingSettingsCache = null;
let codingHotkeyStatuses = {};
let focusUiState = {
  active: false,
  startedAt: null,
  workMinutes: 50,
  breakMinutes: 10,
  elapsedMs: 0,
};
let lastFocusDeg = -1;
let lastFocusLeft = -1;
let lastFocusTop = -1;
let lastFocusSize = -1;
let activeMainRequestId = null;
let activeMainRequestKind = null; // 'explain' | 'promptReview'
let pendingPreviewContext = null;

function anyCodingModalOpen() {
  return codingSettingsOpen || journalPanelOpen || promptLibraryOpen || commandPadOpen || cheatsheetOpen;
}

const PROACTIVE_FALLBACK_LINES = {
  'return-from-away': [
    "Oh, you're back.",
    'I watched the cursor. It did not move. I got bored.',
    'Welcome back to the desk.',
  ],
  boredom: [
    "You've been quiet. I've been counting pixels.",
    'Just idling down here on the taskbar.',
    'Still here whenever you want to chat.',
  ],
  'hunger-critical': [
    "...got any snacks? I'm running on fumes.",
    'A snack sounds really good right now.',
    'Getting kinda hungry down here.',
  ],
  'late-night-checkin': [
    "It's late. Even I went to sleep. You should too.",
    "Still up? Don't forget to get some sleep.",
    'Late shift? Go get some rest soon.',
  ],
};

const REPLY_RULES = [
  {
    patterns: [/\b(hi|hello|hey|yo|sup|howdy)\b/i],
    responses: [
      'Hey! Good to see you.',
      "Hey there. What's up?",
      'Hey! Good to see your cursor moving again.',
    ],
  },
  {
    patterns: [/\b(name|who are you|what are you)\b/i],
    responses: [
      `I'm {PET_NAME}, your little desk companion.`,
      `I'm {PET_NAME} — just hanging out down here on your screen.`,
    ],
  },
  {
    patterns: [/\b(sleep|tired|nap|wake|sleepy)\b/i],
    responses: [
      'Napping is nice, though I’d rather hang out with you.',
      'I only doze off when things get quiet for a bit.',
    ],
  },
  {
    patterns: [/\b(how are you|how's it going|mood|feeling)\b/i],
    responses: [
      'Doing pretty good! Just chilling down here.',
      'Feeling good — always happy to pause and chat.',
    ],
  },
  {
    patterns: [/\b(joke|funny|laugh)\b/i],
    responses: [
      'Why did the desk bot cross the screen? To avoid a window edge.',
      'I tried counting sheep before my nap and lost count around twelve.',
    ],
  },
  {
    patterns: [/\b(bye|see ya|later|goodnight)\b/i],
    responses: [
      'Catch you later! Hit Esc or the x whenever you want to wrap up.',
      'See ya! I’ll be right here on the desktop.',
    ],
  },
  {
    patterns: [/\b(thanks|thank you|cool|nice|awesome)\b/i],
    responses: [
      'Anytime! *happy antenna wiggle*',
      'Glad to help keep your desktop company.',
    ],
  },
];

const FALLBACK_RESPONSES = [
  'Bleep bloop—interesting! Tell me more.',
  'Processing... yep, I am definitely nodding in 8-bit.',
  'My hardcoded brain likes the sound of that.',
  'Standing by at the bottom edge! What else is on your mind?',
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickRandom(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

let cachedViewportW = window.innerWidth || 520;
let cachedViewportH = window.innerHeight || 520;
let cachedCanvasRect = { left: 0, top: 0, width: cachedViewportW, height: cachedViewportH };
let lastMouseCaptureSent = null;

function getBounds(petWidth = PET_DEFAULT_SIZE, petHeight = PET_DEFAULT_SIZE) {
  const visLeft = visibleBounds ? visibleBounds.left : 0;
  const visTop = visibleBounds ? visibleBounds.top : 0;
  const visRight = visibleBounds ? visibleBounds.right : cachedViewportW;
  const visBottom = visibleBounds ? visibleBounds.bottom : cachedViewportH;

  const minX = Math.max(CONFIG.marginPx, visLeft + 8);
  const maxX = Math.max(
    minX,
    Math.min(cachedViewportW - petWidth - CONFIG.marginPx, visRight - petWidth - 8)
  );
  const minY = Math.max(CONFIG.marginPx, visTop + 8);
  const maxY = Math.max(
    minY,
    Math.min(cachedViewportH - petHeight - CONFIG.marginPx, visBottom - petHeight - 8)
  );
  return { minX, maxX, minY, maxY };
}

function clampPetToBounds(pet) {
  if (!pet) return;
  const { minX, maxX, minY, maxY } = getBounds(pet.width, pet.height);
  pet.x = Math.min(maxX, Math.max(minX, pet.x));
  pet.y = Math.min(maxY, Math.max(minY, pet.y));
}

function pickRandomTarget(pet) {
  const { minX, maxX, minY, maxY } = getBounds(pet.width, pet.height);
  if (snackState && (snackState.phase === 'ground' || snackState.phase === 'falling')) {
    // Bias wander toward watching the snack from ~48px away without standing on top of it
    const angle = randomBetween(0, Math.PI * 2);
    const desiredX = snackState.x + CONFIG.snackSize / 2 - pet.width / 2 + Math.cos(angle) * 48;
    const desiredY = snackState.y + CONFIG.snackSize / 2 - pet.height / 2 + Math.sin(angle) * 48;
    return {
      x: Math.round(Math.min(maxX, Math.max(minX, desiredX))),
      y: Math.round(Math.min(maxY, Math.max(minY, desiredY))),
    };
  }
  let tyMin = minY;
  let tyMax = maxY;
  if (pet.retreatBias && performance.now() < pet.retreatBias.expiresAtMs) {
    if (pet.retreatBias.verticalDir < 0) {
      tyMax = Math.max(minY, Math.min(maxY, pet.y));
      if (activeCaretZone && activeCaretZone.source !== 'cursor') {
        tyMax = Math.max(minY, Math.min(tyMax, activeCaretZone.top - pet.height - 16));
      }
    } else if (pet.retreatBias.verticalDir > 0) {
      tyMin = Math.min(maxY, Math.max(minY, pet.y));
      if (activeCaretZone && activeCaretZone.source !== 'cursor') {
        tyMin = Math.min(maxY, Math.max(tyMin, activeCaretZone.bottom + 16));
      }
    }
  } else if (pet.retreatBias) {
    pet.retreatBias = null;
  }

  // If the safe side has no valid range away from the active caret zone, stay put instead of looping back in.
  if (tyMin > tyMax) {
    return { x: Math.round(pet.x), y: Math.round(pet.y) };
  }

  for (let i = 0; i < 10; i += 1) {
    const tx = randomBetween(minX, maxX);
    const ty = randomBetween(tyMin, tyMax);
    const tooClose = Math.hypot(tx - pet.x, ty - pet.y) < 40;
    const hitsCaret =
      petSettings.avoidTextCaret !== false &&
      activeCaretZone &&
      activeCaretZone.source !== 'cursor' &&
      tx < activeCaretZone.right &&
      tx + pet.width > activeCaretZone.left &&
      ty < activeCaretZone.bottom + 12 &&
      ty + pet.height > activeCaretZone.top - 12;
    if (!tooClose && !hitsCaret) {
      return { x: Math.round(tx), y: Math.round(ty) };
    }
  }

  // No non-overlapping spot found; stay right where we are instead of walking back into the typing line.
  if (petSettings.avoidTextCaret !== false && activeCaretZone && activeCaretZone.source !== 'cursor') {
    return { x: Math.round(pet.x), y: Math.round(pet.y) };
  }
  return { x: Math.round(randomBetween(minX, maxX)), y: Math.round(randomBetween(tyMin, tyMax)) };
}

function pickNearestEdgeSpot(pet) {
  const { minX, maxX, minY, maxY } = getBounds(pet.width, pet.height);
  const candidates = [
    { x: Math.min(maxX, minX + 16), y: pet.y },
    { x: Math.max(minX, maxX - 16), y: pet.y },
    { x: pet.x, y: Math.min(maxY, minY + 16) },
    { x: pet.x, y: Math.max(minY, maxY - 16) },
  ];
  let best = candidates[0];
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = Math.hypot(c.x - pet.x, c.y - pet.y);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return { x: Math.round(best.x), y: Math.round(best.y) };
}

const states = {
  idle: {
    enter(pet) {
      pet.elapsedMs = 0;
      pet.stateDurationMs = randomBetween(CONFIG.pauseMinMs, CONFIG.pauseMaxMs);
      pet.targetX = null;
      pet.targetY = null;
      pet.goingToSleep = false;
      pet.nightYawnTimerMs = 0;
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;

      const inLateNightWakeWindow =
        currentTimeInfo.period === 'late_night' &&
        pet.lastWakeAt !== null &&
        Date.now() - pet.lastWakeAt <= CONFIG.lateNightWakeMs;

      if (inLateNightWakeWindow) {
        if (pet.zParticles.length < 2) {
          spawnZParticle(pet);
        }
      } else if (currentTimeInfo.period === 'night' || currentTimeInfo.period === 'late_night') {
        pet.nightYawnTimerMs += dtMs;
        if (pet.nightYawnTimerMs >= 5000 && pet.zParticles.length < 2) {
          pet.nightYawnTimerMs = 0;
          spawnZParticle(pet);
        }
      }

      if (pet.elapsedMs >= pet.stateDurationMs) {
        if (fullscreenActive || Date.now() < fullscreenReorientUntil || miniGame.open) {
          pet.elapsedMs = 0;
          return;
        }
        const target = pickRandomTarget(pet);
        pet.targetX = target.x;
        pet.targetY = target.y;
        setState(pet, 'walk');
      }
    },
  },

  walk: {
    enter(pet) {
      pet.elapsedMs = 0;
      if (pet.targetX === null || pet.targetY === null) {
        const target = pickRandomTarget(pet);
        pet.targetX = target.x;
        pet.targetY = target.y;
      }
      const dx = pet.targetX - pet.x;
      if (Math.abs(dx) > 0.5) {
        pet.facing = dx >= 0 ? 1 : -1;
      }
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;
      if (pet.targetX === null || pet.targetY === null) {
        setState(pet, 'idle');
        return;
      }
      const dx = pet.targetX - pet.x;
      const dy = pet.targetY - pet.y;
      const dist = Math.hypot(dx, dy);
      const moodSpeed = pet.stats.mood < 30 ? CONFIG.walkSpeed * 0.7 : CONFIG.walkSpeed;
      const effectiveSpeed = moodSpeed * (currentTimeInfo.speedMult || 1);
      pet.currentWalkSpeedPx = effectiveSpeed;
      const step = (effectiveSpeed * dtMs) / 1000;

      if (dist <= step || dist === 0) {
        pet.x = pet.targetX;
        pet.y = pet.targetY;
        if (pet.goingToSleep) {
          pet.goingToSleep = false;
          setState(pet, 'sleep');
        } else {
          setState(pet, 'look');
        }
        return;
      }

      if (Math.abs(dx) > 0.5) {
        pet.facing = dx >= 0 ? 1 : -1;
      }
      // Normalize vector so diagonal movement matches axis speed
      pet.x += (dx / dist) * step;
      pet.y += (dy / dist) * step;
    },
  },

  look: {
    enter(pet) {
      pet.elapsedMs = 0;
      pet.stateDurationMs = CONFIG.lookDurationMs;
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;
      if (pet.elapsedMs >= pet.stateDurationMs) {
        setState(pet, 'idle');
      }
    },
  },

  sleep: {
    enter(pet) {
      pet.elapsedMs = 0;
      pet.stateDurationMs = randomBetween(CONFIG.sleepDurationMinMs, CONFIG.sleepDurationMaxMs);
      pet.goingToSleep = false;
      pet.targetX = null;
      pet.zSpawnTimerMs = CONFIG.zSpawnIntervalMs * 0.6;
      triggerCompanionMicroReaction(pet, 'sleep');
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;
      pet.zSpawnTimerMs += dtMs;
      if (pet.zSpawnTimerMs >= CONFIG.zSpawnIntervalMs && pet.zParticles.length < 3) {
        pet.zSpawnTimerMs = 0;
        spawnZParticle(pet);
      }
      if (pet.elapsedMs >= pet.stateDurationMs && !pet.manualSleep) {
        pet.stats.energy = Math.min(100, (pet.stats.energy || 0) + 35);
        recordInteraction(pet);
        setState(pet, 'idle');
      }
    },
  },

  chat: {
    enter(pet) {
      pet.elapsedMs = 0;
      pet.targetX = null;
      pet.goingToSleep = false;
      if (lastCursor) {
        pet.facing = lastCursor.x >= pet.x + pet.width / 2 ? 1 : -1;
      }
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;
    },
  },

  carried: {
    enter(pet) {
      pet.elapsedMs = 0;
      pet.targetX = null;
      pet.goingToSleep = false;
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;
    },
  },

  react: {
    enter(pet) {
      pet.elapsedMs = 0;
      pet.squashT = 0.001;
      pet.happyFrames = 1;
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;
      if (pet.elapsedMs >= CONFIG.squashDurationMs) {
        pet.squashT = 0;
        const next = pet.returnState || 'idle';
        pet.returnState = 'idle';
        setState(pet, next);
      } else {
        pet.squashT = pet.elapsedMs / CONFIG.squashDurationMs;
      }
    },
  },

  petted: {
    enter(pet) {
      pet.elapsedMs = 0;
      pet.targetX = null;
      pet.goingToSleep = false;
      pet.petHoldUntil = 0;
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;
      pet.petRockAngle += (pet.petRockTarget - pet.petRockAngle) * Math.min(1, dtMs / 80);
      pet.petRockTarget *= Math.max(0, 1 - dtMs / 160);
      if (pet.petHoldUntil > 0 && Date.now() >= pet.petHoldUntil) {
        pet.petHoldUntil = 0;
        pet.petRockAngle = 0;
        pet.petRockTarget = 0;
        const isChatTarget = chatOpen && pet.id === activeChatPetId;
        setState(pet, isChatTarget ? 'chat' : 'idle');
        if (pet.traits.clingy > 60 && Math.random() < 0.35 && !activeProactiveBubble) {
          showTransientThought('More pets?', 'petting', pet);
        }
      }
    },
  },

  eating: {
    enter(pet) {
      pet.elapsedMs = 0;
      pet.targetX = null;
      pet.goingToSleep = false;
    },
    update(pet, dtMs) {
      pet.elapsedMs += dtMs;
      if (!pet.eatAnim.active) {
        setState(pet, 'idle');
        return;
      }
      pet.eatAnim.elapsedMs += dtMs;
      if (pet.eatAnim.phase === 'notice' && pet.eatAnim.elapsedMs >= 180) {
        pet.eatAnim.phase = 'tween';
        pet.eatAnim.elapsedMs = 0;
      } else if (pet.eatAnim.phase === 'tween') {
        const t = Math.min(1, pet.eatAnim.elapsedMs / 300);
        if (snackState) {
          const mouthPt = getPetWorldAnchor(pet, 'anchorMouth');
          const targetX = mouthPt.x - CONFIG.snackSize / 2;
          const targetY = mouthPt.y - CONFIG.snackSize / 2;
          snackState.x = snackState.eatStartX + (targetX - snackState.eatStartX) * t;
          snackState.y = snackState.eatStartY + (targetY - snackState.eatStartY) * t;
        }
        if (t >= 1) {
          pet.eatAnim.phase = 'chew';
          pet.eatAnim.elapsedMs = 0;
          pet.eatAnim.chewed = false;
          snackState = null;
          window.AudioManager?.play('chew');
        }
      } else if (pet.eatAnim.phase === 'chew') {
        const t = Math.min(1, pet.eatAnim.elapsedMs / 600);
        pet.squashT = Math.abs(Math.sin(t * Math.PI * 3)) * 0.65;
        if (t >= 1) {
          pet.eatAnim.active = false;
          pet.squashT = 0;
          pet.stats.hunger = Math.max(0, Number((pet.stats.hunger - 25).toFixed(2)));
          pet.stats.mood = Math.min(100, Number((pet.stats.mood + 5).toFixed(2)));
          pet.stats.energy = Math.min(100, Number((pet.stats.energy + 3).toFixed(2)));
          updateStatHeader();
          syncStateToMain(pet);
          if (Math.random() < 0.5) {
            showTransientThought('...not bad.', 'snack', pet);
          }
          setState(pet, 'idle');
        }
      }
    },
  },
};

function setState(pet, name) {
  if (!pet || !states[name]) {
    console.warn(`Unknown pet state: "${name}"`);
    return false;
  }
  if (name !== 'sleep') {
    pet.manualSleep = false;
  }

  let resolvedName = name;
  if (pet.current === 'sleep' && resolvedName === 'walk') {
    resolvedName = 'idle';
  }

  if (resolvedName === pet.current && resolvedName !== 'react') {
    return false;
  }

  pet.previous = pet.current;
  pet.current = resolvedName;
  states[resolvedName].enter(pet);
  return true;
}

function markLateNightWake(pet, { forceSync = true } = {}) {
  if (!pet || currentTimeInfo.period !== 'late_night') return;
  pet.lateNightWokenActive = true;
  const now = Date.now();
  pet.lastWakeAt = now;
  if (forceSync || now - pet.lastWakeSyncMs >= 2000) {
    pet.lastWakeSyncMs = now;
    syncStateToMain(pet);
  }
}

function recordInteraction(pet, nowMs = performance.now()) {
  if (!pet) return;
  pet.lastInteractionMs = nowMs;
  pet.lastInteractionAt = Date.now();
  if (pet.lateNightWokenActive) {
    markLateNightWake(pet, { forceSync: false });
  }
  if (pet.goingToSleep) {
    pet.goingToSleep = false;
    pet.targetX = null;
    pet.targetY = null;
    if (pet.current === 'walk') {
      setState(pet, 'idle');
    }
  }
}

function getOneWordStateLabel(pet) {
  if (!pet) return 'content';
  if (pet.current === 'sleep') return 'napping';
  if (pet.stats.energy < 20) return 'sleepy';
  if (pet.stats.hunger > 80) return 'starving';
  if (pet.stats.hunger > 60) return 'peckish';
  if (pet.stats.mood < 30) return 'grumpy';
  if (currentTimeInfo.period === 'late_night' || currentTimeInfo.period === 'night') {
    return 'drowsy';
  }
  if (currentTimeInfo.period === 'evening') return 'cozy';
  if (currentTimeInfo.period === 'morning') return 'perky';
  return 'content';
}

function updateStatHeader() {
  const pet = getActiveChatPet();
  if (!pet) return;
  if (chatMode === 'chat') {
    chatTitleEl.textContent = `Talking to: ${pet.name}`;
  }
  if (chatSwapBtn) {
    chatSwapBtn.classList.toggle('visible', runtimePets.length > 1);
  }
  chatStateLabelEl.textContent = getOneWordStateLabel(pet);
  statEnergyBar.style.width = `${Math.round(pet.stats.energy)}%`;
  statHungerBar.style.width = `${Math.round(pet.stats.hunger)}%`;
  statMoodBar.style.width = `${Math.round(pet.stats.mood)}%`;
}

function syncStateToMain(pet = getActiveChatPet()) {
  if (!pet) return;
  window.petAPI.saveState({
    petId: pet.id,
    position: { x: Math.round(pet.x), y: Math.round(pet.y) },
    stats: { ...pet.stats },
    facts: {
      userName: pet.facts.userName,
      likes: [...pet.facts.likes],
      notes: [...pet.facts.notes],
    },
    recentMessages: pet.recentMessages.slice(-CONFIG.maxRecentMessages),
    lastInteractionAt: pet.lastInteractionAt,
    lastEngagedAt: pet.lastEngagedAt,
    lastWakeAt: pet.lastWakeAt,
    interactions: { ...pet.interactions },
  });
}

const NON_NAME_WORDS = new Set([
  'hungry', 'tired', 'sleepy', 'fine', 'good', 'okay', 'ok', 'great', 'happy',
  'sad', 'grumpy', 'here', 'back', 'sorry', 'sure', 'just', 'going', 'trying',
  'bored', 'busy', 'ready', 'doing', 'working', 'not', 'a', 'the',
]);

function extractFactsFromUserMessage(pet, text) {
  if (!pet) return '';
  const learned = [];
  let changed = false;

  const nameMatch = text.match(
    /\b(?:my name is|i'm|i am|call me)\s+([A-Za-z][A-Za-z0-9_-]{1,24})\b/i
  );
  if (nameMatch) {
    const candidate = nameMatch[1];
    if (!NON_NAME_WORDS.has(candidate.toLowerCase())) {
      const formatted = candidate.charAt(0).toUpperCase() + candidate.slice(1);
      if (pet.facts.userName !== formatted) {
        pet.facts.userName = formatted;
        learned.push(`user's name is ${formatted}`);
        changed = true;
      }
    }
  }

  const likeRegex = /\b(?:i like|i love)\s+([^.!?\n]{2,45})/gi;
  let likeMatch;
  while ((likeMatch = likeRegex.exec(text)) !== null) {
    const rawLikes = likeMatch[1].split(/\s*(?:,|\band\b)\s*/i);
    for (const rawItem of rawLikes) {
      const item = rawItem.trim().replace(/^the\s+/i, '');
      if (item.length < 2 || item.length > 32) continue;
      const exists = pet.facts.likes.some(
        (existing) => existing.toLowerCase() === item.toLowerCase()
      );
      if (!exists && pet.facts.likes.length < CONFIG.maxLikes) {
        pet.facts.likes.push(item);
        learned.push(`they like ${item}`);
        changed = true;
      }
    }
  }

  if (changed) {
    syncStateToMain(pet);
  }
  return learned.join('; ');
}

function pickDistantSpawnPosition(anchorPet, petWidth = PET_DEFAULT_SIZE, petHeight = PET_DEFAULT_SIZE) {
  const { minX, maxX, minY, maxY } = getBounds(petWidth, petHeight);
  let best = {
    x: Math.round(clampNumber(anchorPet.x + 170 <= maxX ? anchorPet.x + 170 : minX + 16, minX, maxX)),
    y: Math.round(clampNumber(anchorPet.y, minY, maxY)),
  };
  let bestDist = Math.hypot(best.x - anchorPet.x, best.y - anchorPet.y);

  for (let i = 0; i < 24; i += 1) {
    const cx = Math.round(randomBetween(minX, maxX));
    const cy = Math.round(randomBetween(minY, maxY));
    const d = Math.hypot(cx - anchorPet.x, cy - anchorPet.y);
    if (d >= 150) {
      return { x: cx, y: cy };
    }
    if (d > bestDist) {
      bestDist = d;
      best = { x: cx, y: cy };
    }
  }
  return best;
}

function clampNumber(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = window.innerWidth;
  const height = window.innerHeight;
  cachedViewportW = width;
  cachedViewportH = height;

  const nextCanvasW = Math.floor(width * dpr);
  const nextCanvasH = Math.floor(height * dpr);
  const backingChanged = canvas.width !== nextCanvasW || canvas.height !== nextCanvasH;
  if (backingChanged) {
    canvas.width = nextCanvasW;
    canvas.height = nextCanvasH;
    rebuildStaticLayer(width, height, dpr);
    lastRenderAt = 0;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cachedCanvasRect = canvas.getBoundingClientRect();

  for (let i = 0; i < runtimePets.length; i += 1) {
    const pet = runtimePets[i];
    if (!pet.hasInitializedPosition) {
      const initializedOther = runtimePets.find((other) => other.id !== pet.id && other.hasInitializedPosition);
      if (initializedOther) {
        const spot = pickDistantSpawnPosition(initializedOther, pet.width, pet.height);
        pet.x = spot.x;
        pet.y = spot.y;
      } else {
        pet.x = Math.round((width - pet.width) / 2);
        pet.y = Math.round((height - pet.height) / 2);
      }
      pet.hasInitializedPosition = true;
    }
    clampPetToBounds(pet);
  }

  if (chatOpen) {
    positionChatBubble();
  }
  if (activeProactiveBubble) {
    positionProactiveBubble({ force: true });
  }
}

function getCanvasPoint(event) {
  const rect = cachedCanvasRect;
  const scaleX = cachedViewportW / (rect.width || cachedViewportW);
  const scaleY = cachedViewportH / (rect.height || cachedViewportH);
  return {
    x: (event.clientX - rect.left) * scaleX,
    y: (event.clientY - rect.top) * scaleY,
  };
}

function isPointOverPet(x, y) {
  for (let i = runtimePets.length - 1; i >= 0; i -= 1) {
    const pet = runtimePets[i];
    const petTop = pet.y + pet.currentBobOffset;
    if (
      x >= pet.x &&
      x <= pet.x + pet.width &&
      y >= petTop &&
      y <= petTop + pet.height
    ) {
      return pet.id;
    }
    if (pet.model) {
      const m = pet.model.measure();
      const scaledR = m.hitRadius * (pet.height / m.height);
      const cx = pet.x + pet.width / 2;
      const cy = petTop + pet.height / 2;
      if (Math.hypot(x - cx, y - cy) <= scaledR) {
        return pet.id;
      }
    }
  }
  return null;
}

function isPointOverSnack(x, y) {
  if (!snackState || snackState.phase === 'eating' || snackState.phase === 'fading') return false;
  const pad = 4;
  return (
    x >= snackState.x - pad &&
    x <= snackState.x + CONFIG.snackSize + pad &&
    y >= snackState.y - pad &&
    y <= snackState.y + CONFIG.snackSize + pad
  );
}

function anyPetHovered() {
  return runtimePets.some((p) => p.hover);
}

function updateMouseCapture() {
  const nextCapture = Boolean(
    chatOpen ||
      miniGame.open ||
      codingSettingsOpen ||
      journalPanelOpen ||
      promptLibraryOpen ||
      commandPadOpen ||
      cheatsheetOpen ||
      previewBubbleOpen ||
      anyPetHovered() ||
      proactiveHover ||
      activityHover ||
      snackHover ||
      activeDrag
  );
  if (nextCapture === lastMouseCaptureSent) return;
  lastMouseCaptureSent = nextCapture;
  window.petAPI.setMouseCapture(nextCapture);
}

function isPointOverActivityBubble(clientX, clientY) {
  if (!activeActivityBubble || !activityBubble?.classList.contains('open')) return false;
  const rect = activityBubble.getBoundingClientRect();
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  );
}

function isPointOverProactiveBubble(clientX, clientY) {
  if (!activeProactiveBubble || !proactiveBubble.classList.contains('open')) return false;
  const rect = proactiveBubble.getBoundingClientRect();
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  );
}

function setHoverState(hoveredPetId) {
  let anyChanged = false;
  let wokeAny = false;
  let newlyHoveredPet = null;

  for (const pet of runtimePets) {
    const nextHover = pet.id === hoveredPetId;
    if (nextHover === pet.hover) continue;
    anyChanged = true;
    pet.hover = nextHover;

    if (nextHover) {
      recordInteraction(pet);
      if (pet.current === 'sleep') {
        markLateNightWake(pet, { forceSync: true });
        setState(pet, 'idle');
        wokeAny = true;
      } else {
        if (pet.lateNightWokenActive) {
          markLateNightWake(pet, { forceSync: true });
        }
        newlyHoveredPet = pet;
      }
    } else if (pet.lateNightWokenActive) {
      markLateNightWake(pet, { forceSync: true });
    }
  }

  if (!anyChanged) return;

  document.body.classList.toggle('pet-hover', anyPetHovered() || snackHover);
  updateMouseCapture();

  if (wokeAny) {
    window.AudioManager?.play('wake');
  } else if (newlyHoveredPet) {
    const suppressHoverSound =
      Boolean(activeDrag) ||
      fullscreenActive ||
      newlyHoveredPet.current === 'petted' ||
      gestureSession?.locked === 'pet';
    if (!suppressHoverSound) {
      window.AudioManager?.play('hover');
    }
  }
}

function getPetWorldAnchor(pet, anchorKey) {
  if (!pet) return { x: 0, y: 0 };
  const groundX = pet.x + pet.width / 2;
  const groundY = pet.y + pet.height;
  const m = pet.model?.measure?.();
  const pt = m?.[anchorKey];
  if (m && pt) {
    const scale = pet.height / m.height;
    return {
      x: groundX + pt.x * pet.facing * scale,
      y: groundY + pt.y * scale,
    };
  }
  if (anchorKey === 'anchorHead') return { x: groundX, y: pet.y };
  if (anchorKey === 'anchorMouth') return { x: groundX, y: pet.y + pet.height * 0.52 };
  return { x: groundX, y: groundY };
}

function positionBubbleElement(
  bubbleEl,
  tailEl,
  pet,
  { fallbackWidth, fallbackHeight, gap, minTailOffset, maxWidthOverride = null, force = true }
) {
  const anchorPet = pet || getActiveChatPet();
  if (!anchorPet) return;
  const visLeft = visibleBounds ? visibleBounds.left : 0;
  const visTop = visibleBounds ? visibleBounds.top : 0;
  const visRight = visibleBounds ? visibleBounds.right : cachedViewportW;
  const visBottom = visibleBounds ? visibleBounds.bottom : cachedViewportH;
  const anchorKey = `${Math.round(anchorPet.x)}|${Math.round(anchorPet.y)}|${anchorPet.facing}|${visLeft}|${visTop}|${visRight}|${visBottom}|${maxWidthOverride || ''}`;
  if (!force && bubbleEl._lastAnchorKey === anchorKey) return;
  bubbleEl._lastAnchorKey = anchorKey;
  const margin = 8;

  const maxAvailWidth = Math.max(160, visRight - visLeft - margin * 2);
  const clampedMaxWidth = maxWidthOverride
    ? Math.min(maxWidthOverride, maxAvailWidth)
    : maxAvailWidth;
  bubbleEl.style.maxWidth = `${Math.round(clampedMaxWidth)}px`;

  const bubbleWidth = bubbleEl.offsetWidth || fallbackWidth;
  const bubbleHeight = bubbleEl.offsetHeight || fallbackHeight;
  const headAnchor = getPetWorldAnchor(anchorPet, 'anchorHead');
  const groundAnchor = getPetWorldAnchor(anchorPet, 'anchorGround');
  const petCenterX = headAnchor.x;

  const minLeft = visLeft + margin;
  const maxLeft = Math.max(minLeft, visRight - bubbleWidth - margin);
  const clampedLeft = Math.min(
    Math.max(minLeft, petCenterX - bubbleWidth / 2),
    maxLeft
  );

  // Place below the pet if it is in the top half of the window, otherwise above
  const preferBelow = anchorPet.y + anchorPet.height / 2 < cachedViewportH / 2;
  const belowTop = groundAnchor.y + gap;
  const aboveTop = headAnchor.y - bubbleHeight - gap;
  const fitsBelow = belowTop + bubbleHeight <= visBottom - margin;
  const fitsAbove = aboveTop >= visTop + margin;

  let placeBelow = preferBelow;
  if (preferBelow && !fitsBelow && fitsAbove) {
    placeBelow = false;
  } else if (!preferBelow && !fitsAbove && fitsBelow) {
    placeBelow = true;
  }

  let top = placeBelow ? belowTop : aboveTop;
  top = Math.min(
    Math.max(visTop + margin, top),
    Math.max(visTop + margin, visBottom - bubbleHeight - margin)
  );

  bubbleEl.classList.toggle('below', placeBelow);
  bubbleEl.style.left = `${Math.round(clampedLeft)}px`;
  bubbleEl.style.top = `${Math.round(top)}px`;
  bubbleEl.style.bottom = 'auto';

  const tailX = Math.round(
    Math.min(
      Math.max(minTailOffset, petCenterX - clampedLeft),
      bubbleWidth - minTailOffset
    )
  );
  bubbleEl.style.setProperty('--tail-x', `${tailX}px`);
  tailEl.style.left = `${tailX}px`;
}

function positionChatBubble() {
  positionBubbleElement(chatBubble, chatTail, getActiveChatPet(), {
    fallbackWidth: chatExpanded ? 480 : 300,
    fallbackHeight: chatExpanded ? 360 : 180,
    gap: 14,
    minTailOffset: 18,
    force: true,
  });
}

function setChatExpanded(expanded) {
  chatExpanded = Boolean(expanded);
  chatBubble.classList.toggle('expanded', chatExpanded);
  if (chatExpandBtn) {
    chatExpandBtn.setAttribute('aria-expanded', String(chatExpanded));
    chatExpandBtn.setAttribute('aria-label', chatExpanded ? 'Shrink chat' : 'Enlarge chat');
    chatExpandBtn.title = chatExpanded ? 'Shrink chat' : 'Enlarge chat';
    chatExpandBtn.textContent = chatExpanded ? '⤡' : '⤢';
  }
  if (chatOpen) {
    positionChatBubble();
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }
}

function positionProactiveBubble({ force = false } = {}) {
  const pet = getPetRuntimeById(activeProactiveBubble?.petId) || getActiveChatPet();
  positionBubbleElement(proactiveBubble, proactiveTail, pet, {
    fallbackWidth: 190,
    fallbackHeight: 48,
    gap: 10,
    minTailOffset: 14,
    maxWidthOverride: 200,
    force,
  });
}

function createMessageElement(role, text, opts = {}) {
  const msgEl = document.createElement('div');
  msgEl.className = `chat-msg ${role}`;
  const bodyEl = document.createElement('div');
  bodyEl.textContent = text;
  msgEl.appendChild(bodyEl);

  if (role === 'pet' && typeof opts.copyText === 'string' && opts.copyText.trim()) {
    const copyValue = opts.copyText.trim();
    const footer = document.createElement('div');
    footer.className = 'chat-msg-footer';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'chat-copy-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.setAttribute('aria-label', 'Copy improved prompt');
    let resetTimer = null;
    copyBtn.addEventListener('click', async (event) => {
      event.stopPropagation();
      let copied = false;
      try {
        if (window.petAPI?.copyText) {
          const res = await window.petAPI.copyText(copyValue);
          copied = Boolean(res?.ok);
        }
      } catch {
        // Fallback below
      }
      if (!copied && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(copyValue);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (copied) {
        window.AudioManager?.play('blip', { gainScale: 0.55 });
        copyBtn.textContent = 'Copied!';
        copyBtn.classList.add('copied');
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          copyBtn.textContent = 'Copy';
          copyBtn.classList.remove('copied');
        }, 1400);
      } else {
        copyBtn.textContent = 'Failed';
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1400);
      }
    });
    footer.appendChild(copyBtn);
    msgEl.appendChild(footer);
  }
  return msgEl;
}

function appendMessageElement(role, text, opts = {}) {
  const msgEl = createMessageElement(role, text, opts);
  chatMessagesEl.appendChild(msgEl);
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  if (chatOpen) {
    positionChatBubble();
  }
  return msgEl;
}

function pushRecentMessage(pet, role, content) {
  if (!pet) return;
  const now = Date.now();
  pet.recentMessages.push({ role, content, ts: now });
  const cutoff = now - CONFIG.maxMessageAgeMs;
  for (let i = pet.recentMessages.length - 1; i >= 0; i -= 1) {
    if (pet.recentMessages[i].ts < cutoff) {
      pet.recentMessages.splice(i, 1);
    }
  }
  if (pet.recentMessages.length > CONFIG.maxRecentMessages) {
    pet.recentMessages.splice(0, pet.recentMessages.length - CONFIG.maxRecentMessages);
  }
}

function setSendButtonMode(streaming) {
  if (streaming) {
    chatSendBtn.textContent = 'Stop';
    chatSendBtn.type = 'button';
    chatSendBtn.classList.add('stop');
    chatSendBtn.disabled = false;
  } else {
    chatSendBtn.textContent = 'Send';
    chatSendBtn.type = 'submit';
    chatSendBtn.classList.remove('stop');
    chatSendBtn.disabled = false;
  }
}

function stopTypewriter() {
  if (typewriterTimerId !== null) {
    clearTimeout(typewriterTimerId);
    typewriterTimerId = null;
  }
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  if (activeMainRequestId) {
    window.petAI?.abortChat?.(activeMainRequestId);
    activeMainRequestId = null;
    activeMainRequestKind = null;
  }
  const activePet = getActiveChatPet();
  if (activePet) activePet.llmWaiting = false;
  replyGeneration += 1;
  isAwaitingReply = false;
  chatTypingEl.classList.remove('active');
  setSendButtonMode(false);
}

async function getMockReply(userText, context, onToken, onDone) {
  await sleep(context.skipDelay ? 0 : 400 + Math.random() * 800);

  let text;
  if (context.absenceHours) {
    if (context.stats.mood < 40) {
      text = `Oh, so you DO still exist. It has been ${context.absenceHours} hours!`;
    } else if (context.stats.hunger > 80) {
      text = `You're back after ${context.absenceHours} hours! ...do you have snacks?`;
    } else {
      const namePart = context.facts?.userName ? `, ${context.facts.userName}` : '';
      text = `You're back${namePart}! I kept your spot warm for ${context.absenceHours} hours.`;
    }
  } else if (context.justLearned) {
    const nameNote = context.facts?.userName ? `Noted, ${context.facts.userName}.` : 'Noted.';
    text = `${nameNote} Filing that into my memory banks.`;
  } else if (context.stats.energy < 20) {
    text = 'Battery is critically low... trying to stay awake for you.';
  } else if (context.stats.hunger > 80) {
    text = '...do you have snacks? I am running on fumes here.';
  } else if (context.state.includes('groggy')) {
    const wakePet = getPetRuntimeById(context.petId) || getActiveChatPet();
    if (wakePet) wakePet.wokeFromSleep = false;
    text = '*yawn* ...I was right in the middle of a good dream! Anyway, what is up?';
  } else {
    const matched = REPLY_RULES.find((rule) =>
      rule.patterns.some((pattern) => pattern.test(userText))
    );
    if (matched) {
      text = pickRandom(matched.responses).replace(/\{PET_NAME\}/g, context.petName || 'Cybercat');
    } else if (Math.random() < 0.25) {
      text = `I'm parked here in ${context.state} mode—${pickRandom(FALLBACK_RESPONSES).toLowerCase()}`;
    } else {
      text = pickRandom(FALLBACK_RESPONSES);
    }
  }

  for (const word of text.split(/(\s+)/)) {
    if (context.signal?.aborted) {
      onDone({ aborted: true }, '');
      return text;
    }
    onToken(word);
    await sleep(24);
  }
  onDone({ aborted: false }, text);
  return text;
}

// Thin wrapper over window.petAI.streamChat(); keeps the getReply() seam unchanged
function getReply(userText, context, { onToken, onDone, onError, onCloudRequired, signal } = {}) {
  if (['duck', 'explain', 'promptReview'].includes(context?.mode)) {
    console.log('[getReply]', {
      mode: context.mode,
      userTextLength: typeof userText === 'string' ? userText.length : 0,
      contextMode: context.mode,
      provider: USE_MOCK_LLM ? 'mock' : 'ipc',
    });
  } else {
    console.log('[getReply]', { userText, context });
  }

  if (USE_MOCK_LLM) {
    return new Promise((resolve) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        if (onDone) onDone({ aborted: true, fullText: '' });
        resolve({ text: '', aborted: true });
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });

      getMockReply(
        userText,
        { ...context, signal },
        (tok) => { if (!settled && onToken) onToken(tok); },
        (meta, fullText = '') => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          if (onDone) onDone({ ...meta, fullText });
          resolve({ text: fullText, ...meta });
        }
      );
    });
  }

  const requestId = `llm-${++nextRequestId}`;
  let fullText = '';

  return new Promise((resolve) => {
    let settled = false;

    const cleanup = () => {
      unsubToken();
      unsubDone();
      unsubError();
      unsubCloud();
      signal?.removeEventListener('abort', handleAbort);
    };

    const finish = (text, meta) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ text, ...meta });
    };

    const handleAbort = () => {
      window.petAI.abortChat(requestId);
      if (onDone) onDone({ aborted: true, fullText });
      finish(fullText, { aborted: true });
    };

    if (signal?.aborted) {
      handleAbort();
      return;
    }
    signal?.addEventListener('abort', handleAbort, { once: true });

    const unsubToken = window.petAI.onToken((data) => {
      if (!data || data.requestId !== requestId) return;
      fullText += data.token;
      if (onToken) onToken(data.token);
    });

    const unsubDone = window.petAI.onDone((data) => {
      if (!data || data.requestId !== requestId) return;
      const finalOut = data.postProcessed && typeof data.finalText === 'string'
        ? data.finalText
        : fullText;
      if (onDone) {
        onDone({
          aborted: Boolean(data.aborted),
          fullText: finalOut,
          postProcessed: Boolean(data.postProcessed),
          rejected: Boolean(data.rejected),
          needsClarification: Boolean(data.needsClarification),
          hasRewrite: Boolean(data.hasRewrite),
          mode: data.mode || context?.mode || 'chat',
        });
      }
      finish(finalOut, {
        aborted: Boolean(data.aborted),
        postProcessed: Boolean(data.postProcessed),
        rejected: Boolean(data.rejected),
        needsClarification: Boolean(data.needsClarification),
      });
    });

    const unsubError = window.petAI.onError((data) => {
      if (!data || data.requestId !== requestId) return;
      const errMsg = data.message || "My circuits fizzled on that thought. Try again?";
      if (onError) onError(errMsg);
      finish(errMsg, { error: true });
    });

    const unsubCloud = window.petAI.onCloudRequired
      ? window.petAI.onCloudRequired((data) => {
          if (!data || data.requestId !== requestId) return;
          if (onCloudRequired) onCloudRequired(data);
          finish('', { cloudRequired: true, ...data });
        })
      : () => {};

    window.petAI.streamChat({ requestId, context });
  });
}

function positionBanterBubble({ force = false } = {}) {
  if (!activeBanterBubble || !banterBubble) return;
  const pet = getPetRuntimeById(activeBanterBubble.petId) || getActiveChatPet();
  positionBubbleElement(banterBubble, banterTail, pet, {
    fallbackWidth: 180,
    fallbackHeight: 44,
    gap: 10,
    minTailOffset: 14,
    maxWidthOverride: 200,
    force,
  });
}

function dismissBanterBubble({ immediate = false } = {}) {
  if (!activeBanterBubble || !banterBubble) return;
  const closing = activeBanterBubble;
  if (closing.timerId !== null) clearTimeout(closing.timerId);
  if (closing.fadeTimerId !== null) clearTimeout(closing.fadeTimerId);
  banterBubble.classList.remove('visible');

  const finalizeClose = () => {
    if (activeBanterBubble !== closing) return;
    banterBubble.classList.remove('open', 'visible');
    activeBanterBubble = null;
  };
  if (immediate) {
    finalizeClose();
  } else {
    closing.fadeTimerId = setTimeout(finalizeClose, CONFIG.proactiveFadeMs);
  }
}

function showBanterReplyBubble({ petId, text, durationMs = CONFIG.banterAutoDismissMs }) {
  if (!banterBubble || isWindowHidden || miniGame.open || chatOpen) return;
  dismissBanterBubble({ immediate: true });
  activeBanterBubble = {
    petId,
    text,
    timerId: null,
    fadeTimerId: null,
  };
  banterTextEl.textContent = text;
  banterBubble.classList.add('open');
  banterBubble.classList.remove('visible');
  positionBanterBubble({ force: true });
  void banterBubble.offsetWidth;
  banterBubble.classList.add('visible');
  window.AudioManager?.play('banter');
  activeBanterBubble.timerId = setTimeout(() => {
    dismissBanterBubble();
  }, durationMs);
}

function getDndState() {
  const asleepByPetId = {};
  for (const p of runtimePets) {
    asleepByPetId[p.id] = p.current === 'sleep';
  }
  const activePet = getActiveChatPet();
  return {
    petId: activePet?.id || null,
    isAsleep: runtimePets.every((p) => p.current === 'sleep'),
    asleepByPetId,
    mutualProximityMs: Math.round(mutualProximityMs),
    chatOpen,
    chatInputFocused: document.activeElement === chatInput,
    isDragging:
      Boolean(activeDrag && activeDrag.kind === 'pet') ||
      runtimePets.some((p) => p.current === 'carried'),
    miniGameOpen: miniGame.open,
  };
}

function stripProactiveMarkdown(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatProactiveText(rawText, eventId, maxChars = CONFIG.proactiveMaxChars) {
  const cleaned = stripProactiveMarkdown(rawText);
  if (!cleaned) {
    const lines = PROACTIVE_FALLBACK_LINES[eventId] || PROACTIVE_FALLBACK_LINES.boredom;
    return pickRandom(lines).slice(0, maxChars);
  }
  if (cleaned.length <= maxChars) {
    return cleaned;
  }

  const windowSlice = cleaned.slice(0, maxChars);
  let lastSentenceEnd = -1;
  const sentenceRe = /[.!?](?=\s|$)/g;
  let m;
  while ((m = sentenceRe.exec(windowSlice)) !== null) {
    lastSentenceEnd = m.index;
  }
  if (lastSentenceEnd >= 12) {
    return windowSlice.slice(0, lastSentenceEnd + 1).trim();
  }

  const ellipsisBudget = Math.max(10, maxChars - 3);
  const ellipsisSlice = cleaned.slice(0, ellipsisBudget);
  const lastSpace = ellipsisSlice.lastIndexOf(' ');
  const cut = lastSpace > 16 ? ellipsisSlice.slice(0, lastSpace) : ellipsisSlice;
  return `${cut.replace(/[,;:\s]+$/, '')}...`;
}

function startProactiveTimer() {
  if (!activeProactiveBubble || activeProactiveBubble.hovered) return;
  if (activeProactiveBubble.timerId !== null) {
    clearTimeout(activeProactiveBubble.timerId);
  }
  activeProactiveBubble.startedAt = Date.now();
  activeProactiveBubble.timerId = setTimeout(() => {
    dismissProactiveBubble({ outcomeDismissed: false });
  }, activeProactiveBubble.remainingMs);
}

function pauseProactiveTimer() {
  if (!activeProactiveBubble || activeProactiveBubble.hovered) return;
  activeProactiveBubble.hovered = true;
  if (activeProactiveBubble.timerId !== null) {
    clearTimeout(activeProactiveBubble.timerId);
    activeProactiveBubble.timerId = null;
    const elapsed = Date.now() - activeProactiveBubble.startedAt;
    activeProactiveBubble.remainingMs = Math.max(0, activeProactiveBubble.remainingMs - elapsed);
  }
}

function resumeProactiveTimer() {
  if (!activeProactiveBubble || !activeProactiveBubble.hovered) return;
  activeProactiveBubble.hovered = false;
  startProactiveTimer();
}

function dismissProactiveBubble({ outcomeDismissed = false, immediate = false } = {}) {
  if (!activeProactiveBubble) return;
  const closing = activeProactiveBubble;

  if (closing.timerId !== null) {
    clearTimeout(closing.timerId);
    closing.timerId = null;
  }
  if (closing.fadeTimerId !== null) {
    clearTimeout(closing.fadeTimerId);
    closing.fadeTimerId = null;
  }

  if (!closing.reported && closing.isProactive !== false) {
    closing.reported = true;
    window.petAPI.reportProactiveOutcome({
      id: closing.id,
      petId: closing.petId || activeChatPetId,
      dismissed: Boolean(outcomeDismissed),
    });
  } else {
    closing.reported = true;
  }

  proactiveBubble.classList.remove('visible');
  proactiveHover = false;

  const finalizeClose = () => {
    if (activeProactiveBubble !== closing) return;
    proactiveBubble.classList.remove('open', 'visible');
    activeProactiveBubble = null;
    updateMouseCapture();

    if (
      queuedProactiveEvent &&
      !chatOpen &&
      !isWindowHidden &&
      petSettings.proactiveEnabled !== false
    ) {
      const nextItem = queuedProactiveEvent;
      queuedProactiveEvent = null;
      showProactiveBubble(nextItem);
    }
  };

  if (immediate) {
    finalizeClose();
  } else {
    closing.fadeTimerId = setTimeout(finalizeClose, CONFIG.proactiveFadeMs);
  }
}

function showProactiveBubble({
  id,
  text,
  isProactive = true,
  petId = null,
  autoDismissMs = CONFIG.proactiveAutoDismissMs,
  soundName = 'proactive',
}) {
  if (isWindowHidden || miniGame.open) return;
  if (isProactive && petSettings.proactiveEnabled === false) return;

  const targetPet = getPetRuntimeById(petId) || getActiveChatPet();
  activeProactiveBubble = {
    id,
    petId: targetPet?.id || activeChatPetId,
    text,
    isProactive,
    timerId: null,
    fadeTimerId: null,
    startedAt: Date.now(),
    remainingMs: autoDismissMs,
    hovered: false,
    reported: false,
  };

  proactiveTextEl.textContent = text;
  proactiveBubble.classList.add('open');
  proactiveBubble.classList.remove('visible');
  positionProactiveBubble({ force: true });
  void proactiveBubble.offsetWidth;
  proactiveBubble.classList.add('visible');

  const now = Date.now();
  if (soundName === 'banter') {
    window.AudioManager?.play('banter');
  } else if (now - lastProactiveSoundAt > CONFIG.proactiveSoundCooldownMs) {
    lastProactiveSoundAt = now;
    window.AudioManager?.play(soundName);
  }

  startProactiveTimer();
}

function enqueueOrShowProactiveBubble(item) {
  if (activeProactiveBubble) {
    queuedProactiveEvent = item; // max queue depth 1, drop older
    return;
  }
  showProactiveBubble(item);
}

function showTransientThought(text, id = 'interaction', pet = getActiveChatPet()) {
  if (!text) return;
  if (activeProactiveBubble) {
    dismissProactiveBubble({ outcomeDismissed: false, immediate: true });
  }
  showProactiveBubble({ id, text, isProactive: false, petId: pet?.id || activeChatPetId });
}

const BANTER_FALLBACK_LINES = [
  ['Quiet day on the taskbar, huh?', 'Not bad. My hover coil is humming.'],
  ['Still keeping watch over there?', 'Always. Somebody has to count the pixels.'],
  ['Battery feels alright today.', 'Same. Ready whenever they take a break.'],
];

async function triggerBanterSequence(banterEvent) {
  if (!banterEvent || runtimePets.length < 2) return null;
  if (isWindowHidden || miniGame.open || chatOpen) return null;

  const initiator = getPetRuntimeById(banterEvent.initiatorId) || runtimePets[0];
  const responder = getPetRuntimeById(banterEvent.responderId) || runtimePets[1];
  if (!initiator || !responder || initiator.id === responder.id) return null;
  if (initiator.current === 'sleep' || responder.current === 'sleep') return null;

  const gen = ++banterSequenceGen;
  const fallbackPair = pickRandom(BANTER_FALLBACK_LINES);

  // Face each other during banter when idle/look
  const initCx = initiator.x + initiator.width / 2;
  const respCx = responder.x + responder.width / 2;
  if (initiator.current === 'idle' || initiator.current === 'look') {
    initiator.facing = respCx >= initCx ? 1 : -1;
  }
  if (responder.current === 'idle' || responder.current === 'look') {
    responder.facing = initCx >= respCx ? 1 : -1;
  }

  const prompt1 = `You and ${responder.name} are hanging out together on the desktop. Say one short casual line to ${responder.name} (under 80 characters, plain text).`;
  const ctx1 = buildReplyContext({
    pet: initiator,
    requestType: 'banter',
    syntheticEvent: { role: 'system', content: prompt1 },
    skipDelay: true,
  });

  let line1 = '';
  try {
    const res1 = await getReply(prompt1, ctx1);
    if (!res1?.error && typeof res1?.text === 'string' && res1.text.trim()) {
      line1 = formatProactiveText(res1.text, 'banter', CONFIG.banterMaxChars);
    }
  } catch (err) {
    console.warn('[Banter] Initiator error:', err?.message || err);
  }
  if (!line1) line1 = fallbackPair[0].slice(0, CONFIG.banterMaxChars);

  if (gen !== banterSequenceGen || isWindowHidden || miniGame.open || chatOpen) {
    return null;
  }

  const bubble1ShownAt = Date.now();
  if (activeProactiveBubble) {
    dismissProactiveBubble({ outcomeDismissed: false, immediate: true });
  }
  showProactiveBubble({
    id: 'banter',
    petId: initiator.id,
    text: line1,
    isProactive: false,
    autoDismissMs: CONFIG.banterAutoDismissMs,
    soundName: 'banter',
  });

  // Sequential Call 2: responder sees initiator's actual line
  const prompt2 = `${initiator.name} just said to you: "${line1}". Reply with one short in-character line back to ${initiator.name} (under 80 characters, plain text).`;
  const ctx2 = buildReplyContext({
    pet: responder,
    requestType: 'banter',
    syntheticEvent: { role: 'system', content: prompt2 },
    skipDelay: true,
  });

  let line2 = '';
  try {
    const res2 = await getReply(prompt2, ctx2);
    if (!res2?.error && typeof res2?.text === 'string' && res2.text.trim()) {
      line2 = formatProactiveText(res2.text, 'banter', CONFIG.banterMaxChars);
    }
  } catch (err) {
    console.warn('[Banter] Responder error:', err?.message || err);
  }
  if (!line2) line2 = fallbackPair[1].slice(0, CONFIG.banterMaxChars);

  const elapsedSinceBubble1 = Date.now() - bubble1ShownAt;
  const remainingStagger = CONFIG.banterStaggerMs - elapsedSinceBubble1;
  if (remainingStagger > 0) {
    await sleep(remainingStagger);
  }

  if (gen !== banterSequenceGen || isWindowHidden || miniGame.open || chatOpen) {
    return null;
  }

  showBanterReplyBubble({
    petId: responder.id,
    text: line2,
    durationMs: CONFIG.banterAutoDismissMs,
  });

  console.log(`banter: ${initiator.name} -> "${line1}" | ${responder.name} -> "${line2}"`);
  return { line1, line2, initiatorId: initiator.id, responderId: responder.id };
}

async function triggerProactiveBubble(proactiveEvent) {
  if (!proactiveEvent || !proactiveEvent.id || (!proactiveEvent.prompt && !proactiveEvent.fixedText)) return null;

  const targetPet = getPetRuntimeById(proactiveEvent.petId) || getActiveChatPet();
  if (!targetPet) return null;

  if (proactiveEvent.fixedText) {
    if (proactiveEvent.id === 'focus-break-due') {
      targetPet.manualSleep = false;
      if (targetPet.current === 'sleep' || targetPet.current === 'idle' || targetPet.current === 'look') {
        targetPet.returnState = 'idle';
        setState(targetPet, 'react');
      }
      window.AudioManager?.play('proactive', { gainScale: 0.65 });
    }
    const fixedText = proactiveEvent.fixedText;
    window.petAPI.logProactiveFired({ id: proactiveEvent.id, petId: targetPet.id, text: fixedText });
    enqueueOrShowProactiveBubble({ id: proactiveEvent.id, petId: targetPet.id, text: fixedText });
    return fixedText;
  }

  const context = buildReplyContext({
    pet: targetPet,
    requestType: 'proactive',
    syntheticEvent: { role: 'system', content: proactiveEvent.prompt },
    skipDelay: true,
  });

  let finalText = '';
  try {
    const res = await getReply(proactiveEvent.prompt, context);
    if (!res?.error && typeof res?.text === 'string' && res.text.trim()) {
      finalText = formatProactiveText(res.text, proactiveEvent.id);
    }
  } catch (err) {
    console.warn('[Proactive] LLM reply error:', err?.message || err);
  }

  if (!finalText) {
    const lines = PROACTIVE_FALLBACK_LINES[proactiveEvent.id] || PROACTIVE_FALLBACK_LINES.boredom;
    finalText = pickRandom(lines);
  }

  if (proactiveEvent.id === 'return-from-away') {
    targetPet.hasGreetedAbsence = true;
  }

  window.petAPI.logProactiveFired({ id: proactiveEvent.id, petId: targetPet.id, text: finalText });
  enqueueOrShowProactiveBubble({ id: proactiveEvent.id, petId: targetPet.id, text: finalText });
  return finalText;
}

function applyAwarenessState(awareness, longFocus = false) {
  if (awareness && typeof awareness === 'object') {
    currentAwareness = { ...currentAwareness, ...awareness };
  }
  longFocusActive = Boolean(longFocus);

  const shouldFullscreen =
    petSettings.awarenessEnabled !== false &&
    currentAwareness.isFullscreen === true &&
    currentAwareness.confidence === 'high';

  const isDragging =
    Boolean(activeDrag && activeDrag.kind === 'pet') ||
    runtimePets.some((p) => p.current === 'carried');
  if (shouldFullscreen) {
    if (isDragging) {
      pendingFullscreenDim = true;
    } else {
      pendingFullscreenDim = false;
      fullscreenActive = true;
      for (const pet of runtimePets) {
        if (pet.current === 'walk' && !pet.goingToSleep) {
          setState(pet, 'idle');
        }
      }
      queuedProactiveEvent = null;
      dismissProactiveBubble({ outcomeDismissed: false, immediate: true });
    }
  } else {
    pendingFullscreenDim = false;
    if (fullscreenActive) {
      fullscreenActive = false;
      fullscreenReorientUntil = Date.now() + CONFIG.fullscreenReorientMs;
    }
  }
}

function getCompanionPet(pet) {
  if (!pet || runtimePets.length < 2) return null;
  return runtimePets.find((other) => other.id !== pet.id) || null;
}

function buildReplyContext(overrides = {}) {
  const pet = overrides.pet || getActiveChatPet();
  if (!pet) return {};
  const companion = getCompanionPet(pet);
  let readableState = getOneWordStateLabel(pet);
  if (pet.wokeFromSleep) {
    readableState = 'groggy (just woken up from sleep)';
  } else if (pet.current === 'sleep') {
    readableState = 'asleep';
  }

  const baseMessages = pet.recentMessages.slice(-(CONFIG.maxHistoryExchanges * 2));
  const messagesWithEvent = overrides.syntheticEvent
    ? [...baseMessages, overrides.syntheticEvent]
    : baseMessages;

  return {
    petId: pet.id,
    petName: pet.name,
    companionName: companion ? companion.name : '',
    requestType: overrides.requestType || 'user',
    state: readableState,
    timePeriod: currentTimeInfo.period,
    stats: { ...pet.stats },
    traits: { ...pet.traits },
    facts: {
      userName: pet.facts.userName,
      likes: [...pet.facts.likes],
      notes: [...pet.facts.notes],
    },
    justLearned: overrides.justLearned || '',
    absenceHours: overrides.absenceHours || 0,
    skipDelay: Boolean(overrides.skipDelay),
    awareness: { ...currentAwareness, longFocus: longFocusActive },
    mode: overrides.mode || 'chat',
    recentMessages: messagesWithEvent,
  };
}

async function runStreamingPetReply({ pet = getActiveChatPet(), userText, context, showTypingIndicator = true }) {
  isAwaitingReply = true;
  setSendButtonMode(true);

  const mode = context?.mode || 'chat';
  const isBuffered = ['duck', 'explain', 'journal', 'promptReview'].includes(mode);
  const shouldPersist = !['duck', 'explain', 'promptReview'].includes(mode);

  const token = ++replyGeneration;
  const controller = new AbortController();
  activeAbortController = controller;

  if (showTypingIndicator) {
    chatTypingEl.classList.add('active');
  }
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;

  let streamBuffer = '';
  let displayedLen = 0;
  let streamEnded = false;
  let wasAborted = false;
  let hadError = false;
  let wasRejected = false;
  let petMsgEl = null;
  let lastMsgListHeight = 0;

  function finalizeStreamMessage() {
    typewriterTimerId = null;
    if (token !== replyGeneration || !chatOpen) return;

    const finalText = streamBuffer.trim()
      ? streamBuffer
      : wasAborted
        ? ''
        : '...my thoughts got stuck. say that again?';

    if (!petMsgEl && finalText) {
      petMsgEl = appendMessageElement('pet', finalText);
    } else if (petMsgEl && finalText !== petMsgEl.textContent) {
      petMsgEl.textContent = finalText;
    }

    if (finalText && !hadError && !wasRejected && pet) {
      if (mode === 'duck') {
        ephemeralDuckHistory.push({ role: 'assistant', content: finalText });
      } else if (shouldPersist) {
        pushRecentMessage(pet, 'pet', finalText);
        syncStateToMain(pet);
      }
    }

    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    isAwaitingReply = false;
    setSendButtonMode(false);
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }

  function pumpTypewriter() {
    if (token !== replyGeneration || !chatOpen) {
      typewriterTimerId = null;
      return;
    }

    if (displayedLen < streamBuffer.length) {
      const backlog = streamBuffer.length - displayedLen;
      const step = backlog > 24 ? 3 : backlog > 10 ? 2 : 1;
      displayedLen = Math.min(streamBuffer.length, displayedLen + step);
      petMsgEl.textContent = streamBuffer.slice(0, displayedLen);
      chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
      const curMsgListHeight = chatMessagesEl.offsetHeight;
      if (curMsgListHeight !== lastMsgListHeight) {
        lastMsgListHeight = curMsgListHeight;
        positionChatBubble();
      }
      const delay = backlog > 24 ? 10 : CONFIG.typewriterCharMs;
      typewriterTimerId = setTimeout(pumpTypewriter, delay);
      return;
    }

    typewriterTimerId = null;
    if (streamEnded) {
      finalizeStreamMessage();
    }
  }

  function ensurePetBubbleStarted() {
    if (!petMsgEl) {
      chatTypingEl.classList.remove('active');
      petMsgEl = appendMessageElement('pet', '');
      lastMsgListHeight = chatMessagesEl.offsetHeight;
    }
  }

  if (pet && pet.wokeFromSleep) {
    pet.wokeFromSleep = false;
  }

  if (pet) {
    pet.llmWaiting = true;
  }

  await getReply(userText, context, {
    signal: controller.signal,
    onToken(chunk) {
      if (isBuffered) return; // Never show unvalidated/over-cap tokens for coding modes
      if (token !== replyGeneration || !chatOpen) return;
      if (pet) pet.llmWaiting = false;
      const isFirstToken = !petMsgEl;
      ensurePetBubbleStarted();
      if (isFirstToken) {
        window.AudioManager?.play('reply');
      }
      streamBuffer += chunk;
      if (typewriterTimerId === null) {
        pumpTypewriter();
      }
    },
    onDone({ aborted, finalText, fullText, postProcessed, rejected }) {
      if (pet) pet.llmWaiting = false;
      if (token !== replyGeneration || !chatOpen) return;
      chatTypingEl.classList.remove('active');
      streamEnded = true;
      wasAborted = Boolean(aborted);
      wasRejected = Boolean(rejected);

      if (isBuffered && postProcessed) {
        streamBuffer = typeof finalText === 'string' ? finalText : fullText;
        if (!wasAborted && streamBuffer) {
          window.AudioManager?.play(wasRejected ? 'error' : 'reply', { gainScale: 0.75 });
        }
        finalizeStreamMessage();
        return;
      }

      if (wasAborted) {
        if (typewriterTimerId !== null) {
          clearTimeout(typewriterTimerId);
          typewriterTimerId = null;
        }
        if (petMsgEl && displayedLen < streamBuffer.length) {
          petMsgEl.textContent = streamBuffer;
        }
        finalizeStreamMessage();
        return;
      }

      if (typewriterTimerId === null) {
        finalizeStreamMessage();
      }
    },
    onError(errMessage) {
      if (token !== replyGeneration || !chatOpen) return;
      hadError = true;
      streamEnded = true;
      window.AudioManager?.play('error');
      ensurePetBubbleStarted();
      streamBuffer = errMessage;
      if (typewriterTimerId === null) {
        pumpTypewriter();
      }
    },
  });
}

async function handleChatSubmit(userText) {
  const trimmed = userText.trim();
  const pet = getActiveChatPet();
  if (!trimmed || isAwaitingReply || !chatOpen || !pet) return;

  recordInteraction(pet);
  chatInput.value = '';

  // Slash command: /review [optional draft]
  if (/^\/review(?:\s+([\s\S]*))?$/i.test(trimmed)) {
    const match = trimmed.match(/^\/review(?:\s+([\s\S]*))?$/i);
    const draft = (match?.[1] || '').trim();
    if (draft) {
      await beginPromptReviewDraftFlow(draft);
    } else {
      await beginClipboardPromptReviewPreview();
    }
    return;
  }

  // Slash command: /coding -> open Coding helper settings
  if (/^\/coding$/i.test(trimmed)) {
    await openCodingSettingsModal();
    return;
  }

  // Slash command: /cmd [optional query] -> open Command Pad palette
  if (/^\/cmd(?:\s+([\s\S]*))?$/i.test(trimmed)) {
    const match = trimmed.match(/^\/cmd(?:\s+([\s\S]*))?$/i);
    const query = (match?.[1] || '').trim();
    const res = await window.petAPI?.openCommandPalette?.(query);
    if (res && !res.ok) {
      appendMessageElement('pet', res.error || 'Enable Command Pad in Coding helper settings.');
    }
    return;
  }

  // Teachable one-shot tricks: /spin, /wave, /highfive, /sleep tight (no LLM call)
  if (/^\/(spin|wave|highfive)$/i.test(trimmed)) {
    const kind = trimmed.slice(1).toLowerCase();
    runPetTrick(pet, kind);
    return;
  }
  if (/^\/sleep\s+tight$/i.test(trimmed)) {
    pet.trickAnim = null;
    pet.manualSleep = true;
    pet.goingToSleep = false;
    pet.stats.mood = Math.min(100, Number(((pet.stats.mood || 70) + 1).toFixed(2)));
    setState(pet, 'sleep');
    updateStatHeader();
    syncStateToMain(pet);
    appendMessageElement('pet', 'Goodnight! Curling up for a cozy nap. (+5 XP)');
    window.AudioManager?.play('blip', { gainScale: 0.45 });
    return;
  }

  // Rubber Duck mode turns (never persisted to pet.recentMessages)
  if (chatMode === 'duck') {
    const lowerDuck = trimmed.toLowerCase();
    if (lowerDuck === '/clear') {
      ephemeralDuckHistory = [];
      await window.petAPI?.stopDuck?.({ solved: false });
      chatMode = 'chat';
      updateChatHeaderModeUI();
      renderChatHistoryForPet(pet);
      appendMessageElement('pet', 'Cleared duck session.');
      return;
    }
    if (lowerDuck === '/exit' || lowerDuck === '/cancel' || lowerDuck === 'done') {
      exitSpecialChatMode();
      return;
    }
    if (lowerDuck.startsWith('/')) {
      appendMessageElement('pet', 'Unknown command. Try /clear or /exit.');
      return;
    }
    if (/^(?:solved|got it)[.!]?$/i.test(trimmed)) {
      appendMessageElement('user', trimmed);
      await window.petAPI?.stopDuck?.({ solved: true });
      duckAhaUntil = Date.now() + 1800;
      window.AudioManager?.play('reply', { gainScale: 0.75 });
      ephemeralDuckHistory = [];
      chatMode = 'chat';
      updateChatHeaderModeUI();
      renderChatHistoryForPet(pet);
      appendMessageElement('pet', 'Nice breakthrough — logged to your journal. Back to normal chat.');
      return;
    }

    appendMessageElement('user', trimmed);
    ephemeralDuckHistory.push({ role: 'user', content: trimmed });
    if (ephemeralDuckHistory.length > 10) {
      ephemeralDuckHistory = ephemeralDuckHistory.slice(-10);
    }
    const duckContext = buildReplyContext({
      pet,
      mode: 'duck',
      syntheticEvent: null,
    });
    duckContext.recentMessages = ephemeralDuckHistory.slice();
    await runStreamingPetReply({
      pet,
      userText: trimmed,
      context: duckContext,
      showTypingIndicator: true,
    });
    return;
  }

  // Prompt Review mode follow-up commands (never persisted to recentMessages; save only via explicit "save")
  if (chatMode === 'promptReview') {
    const lowerPr = trimmed.toLowerCase();
    if (lowerPr === '/clear') {
      resetPromptReviewSession();
      promptCoachExpandedNext = false;
      window.petAPI?.cancelCodingPreview?.('promptReview');
      chatMode = 'chat';
      updateChatHeaderModeUI();
      renderChatHistoryForPet(pet);
      appendMessageElement('pet', 'Cleared prompt review.');
      return;
    }
    if (lowerPr === '/exit' || lowerPr === '/cancel' || lowerPr === 'done') {
      exitSpecialChatMode();
      return;
    }
    if (lowerPr.startsWith('/')) {
      appendMessageElement('pet', 'Unknown command. Try /clear or re-open prompt review.');
      return;
    }
    await handlePromptReviewFollowupInput(trimmed);
    return;
  }

  if (trimmed.toLowerCase() === '/clear') {
    pet.recentMessages.length = 0;
    chatMessagesEl.innerHTML = '';
    syncStateToMain(pet);
    positionChatBubble();
    return;
  }

  if (trimmed.toLowerCase() === '/forget me') {
    pet.facts = { userName: null, likes: [], notes: [] };
    pet.recentMessages.length = 0;
    chatMessagesEl.innerHTML = '';
    appendMessageElement('pet', 'Memory wiped. Who are you again?');
    syncStateToMain(pet);
    return;
  }

  if (trimmed.toLowerCase() === '/traits') {
    const lines = [
      'Trait    | Value',
      '---------+------',
      ...Object.entries(pet.traits).map(
        ([k, v]) => `${k.padEnd(8)} | ${v.toFixed(1)}`
      ),
    ];
    appendMessageElement('pet', lines.join('\n'));
    return;
  }

  if (/^\/sleep$/i.test(trimmed)) {
    pet.manualSleep = true;
    closeChat();
    setState(pet, 'sleep');
    return;
  }

  if (/^\/wake$/i.test(trimmed)) {
    pet.manualSleep = false;
    recordInteraction(pet);
    setState(pet, 'chat');
    appendMessageElement('pet', `${pet.name} is awake now.`);
    return;
  }

  if (trimmed.toLowerCase() === '/time') {
    const info = await window.petAPI.getTimeInfo();
    if (info) {
      currentTimeInfo = info;
    }
    const effSleepMs = Math.min(
      currentTimeInfo.sleepMs,
      pet.stats.energy < 20 ? CONFIG.lowEnergySleepAfterMs : Infinity
    );
    const suffix = currentTimeInfo.timeAwareness
      ? `switch to ${currentTimeInfo.nextPeriod} in ${currentTimeInfo.minutesUntilNext}m, sleep ${Math.round(effSleepMs / 1000)}s, speed ${currentTimeInfo.speedMult}x`
      : 'timeAwareness disabled (midday baseline)';
    appendMessageElement('pet', `currently: ${currentTimeInfo.period} (${suffix})`);
    return;
  }

  const timeOverrideMatch = trimmed.match(/^\/time\s+override\s+(\S+)$/i);
  if (timeOverrideMatch) {
    const res = await window.petAPI.setTimeOverride(timeOverrideMatch[1]);
    if (res?.ok && res.timeInfo) {
      currentTimeInfo = res.timeInfo;
      updateStatHeader();
      const effSleepMs = Math.min(
        currentTimeInfo.sleepMs,
        pet.stats.energy < 20 ? CONFIG.lowEnergySleepAfterMs : Infinity
      );
      appendMessageElement(
        'pet',
        `Time overridden -> ${currentTimeInfo.period} (sleep ${Math.round(effSleepMs / 1000)}s, speed ${currentTimeInfo.speedMult}x)`
      );
    } else {
      appendMessageElement('pet', res?.error || 'Usage: /time override HH:MM');
    }
    return;
  }

  const setMatch = trimmed.match(/^\/trait\s+set\s+(\w+)\s+(-?\d+(?:\.\d+)?)$/i);
  if (setMatch) {
    const [, name, rawVal] = setMatch;
    const res = await window.petAPI.setTrait(name, Number(rawVal), pet.id);
    if (res?.ok && res.traits) {
      pet.traits = { ...pet.traits, ...res.traits };
      appendMessageElement('pet', `Set ${name.toLowerCase()} = ${pet.traits[name.toLowerCase()].toFixed(1)}`);
    } else {
      appendMessageElement('pet', res?.error || 'Usage: /trait set <name> <0..100>');
    }
    return;
  }

  const simMatch = trimmed.match(/^\/trait\s+simulate\s+(\S+)$/i);
  if (simMatch) {
    const [, preset] = simMatch;
    const res = await window.petAPI.simulateTrait(preset, pet.id);
    if (res?.ok && res.traits) {
      pet.traits = { ...pet.traits, ...res.traits };
      const lines = [
        `Simulated ${preset}:`,
        'Trait    | Value',
        '---------+------',
        ...Object.entries(pet.traits).map(
          ([k, v]) => `${k.padEnd(8)} | ${v.toFixed(1)}`
        ),
      ];
      appendMessageElement('pet', lines.join('\n'));
    } else {
      appendMessageElement('pet', res?.error || 'Usage: /trait simulate week-chatty');
    }
    return;
  }

  if (trimmed.toLowerCase() === '/proactive') {
    const st = await window.petAPI.getProactiveStatus({ ...getDndState(), petId: pet.id });
    if (!st) {
      appendMessageElement('pet', 'Proactive status unavailable.');
      return;
    }
    const graceLine =
      st.graceRemainingMs > 0
        ? `active (${Math.ceil(st.graceRemainingMs / 3600000)}h left)`
        : 'complete';
    const dndLine = st.dndActive ? `ON (${st.dndReasons.join(', ')})` : 'OFF';
    const backoffTag = st.backoffActive ? ' [3x backoff]' : '';
    const nextLines = st.nextEligible
      .map((e) => `  - ${e.id} (p${e.priority}): ${e.cooldownRemainingSec}s cooldown`)
      .join('\n');
    appendMessageElement(
      'pet',
      [
        `DND: ${dndLine}`,
        `Grace: ${graceLine}`,
        `Global cooldown: ${st.globalCooldownRemainingSec}s${backoffTag}`,
        `Hourly budget: ${st.hourlyRemaining}/${st.hourlyLimit} remaining`,
        `Daily budget: ${st.dailyRemaining}/${st.dailyLimit} remaining`,
        `Events:\n${nextLines}`,
      ].join('\n')
    );
    return;
  }

  const proactiveForceMatch = trimmed.match(/^\/proactive\s+force\s+(\S+)$/i);
  if (proactiveForceMatch) {
    const eventId = proactiveForceMatch[1];
    const res = await window.petAPI.forceProactive({
      eventId,
      petId: pet.id,
      dndState: getDndState(),
      fromChatCommand: true,
    });
    if (res?.ok && res.banterEvent) {
      appendMessageElement('pet', 'Forced banter between companions.');
      triggerBanterSequence(res.banterEvent);
    } else if (res?.ok && res.proactiveEvent) {
      appendMessageElement('pet', `Forced proactive event: ${res.proactiveEvent.id}`);
      triggerProactiveBubble(res.proactiveEvent);
    } else {
      appendMessageElement('pet', res?.error || 'Usage: /proactive force <event-id>');
    }
    return;
  }

  const proactiveOffMatch = trimmed.match(/^\/proactive\s+off(?:\s+(\S+))?$/i);
  if (proactiveOffMatch) {
    const arg = proactiveOffMatch[1] ?? '60';
    const res = await window.petAPI.setProactiveDnd(arg);
    if (res?.ok) {
      appendMessageElement(
        'pet',
        res.active ? `Proactive DND enabled for ${res.minutes}m.` : 'Proactive DND override cleared.'
      );
    } else {
      appendMessageElement('pet', res?.error || 'Usage: /proactive off <minutes>');
    }
    return;
  }

  if (trimmed.toLowerCase() === '/awareness') {
    const info = await window.petAPI.getAwarenessInfo();
    if (!info) {
      appendMessageElement('pet', 'Awareness info unavailable.');
      return;
    }
    if (!info.enabled) {
      appendMessageElement('pet', 'Screen awareness: disabled (settings.awarenessEnabled = false)');
      return;
    }
    const cur = info.current || {};
    const histLines = (info.history || [])
      .map(
        (h) =>
          `  - app=${h.activeApp || 'none'} fs=${h.isFullscreen} mtg=${h.isMeeting} idle=${h.isIdle} (${h.confidence})`
      )
      .join('\n');
    appendMessageElement(
      'pet',
      [
        `Now: ${info.nowLabel}${info.forcedMode ? ` [forced: ${info.forcedMode}]` : ''}`,
        `Probe: app=${cur.activeApp || 'null'} title=${cur.activeTitle ? `"${cur.activeTitle.slice(0, 40)}"` : 'null'} fs=${cur.isFullscreen} mtg=${cur.isMeeting} idle=${cur.isIdle} conf=${cur.confidence}`,
        `Streak: codingTicks=${info.codingStreakTicks}, hiddenByMeeting=${info.hiddenByMeeting}`,
        `Behaviors: ${info.activeBehaviors.length > 0 ? info.activeBehaviors.join(', ') : 'none'}`,
        `Last ${info.history?.length || 0} ticks:\n${histLines || '  (none yet)'}`,
      ].join('\n')
    );
    return;
  }

  const awarenessForceMatch = trimmed.match(/^\/awareness\s+force\s+(\S+)$/i);
  if (awarenessForceMatch) {
    const mode = awarenessForceMatch[1];
    const res = await window.petAPI.forceAwareness(mode);
    if (res?.ok) {
      applyAwarenessState(res.awareness, res.longFocus);
      appendMessageElement(
        'pet',
        res.mode ? `Awareness forced -> ${res.mode}` : 'Awareness override cleared.'
      );
    } else {
      appendMessageElement(
        'pet',
        res?.error || 'Usage: /awareness force <meeting|fullscreen|working|idle|code|clear>'
      );
    }
    return;
  }

  if (chatMode === 'explain') {
    window.petAPI?.cancelCodingPreview?.('explain');
    chatMode = 'chat';
    updateChatHeaderModeUI();
  }

  pet.lastEngagedAt = Date.now();
  pet.stats.mood = Math.min(100, pet.stats.mood + 2);
  updateStatHeader();

  const updatedTraits = await window.petAPI.evolveTrait({
    petId: pet.id,
    type: 'user_message',
    length: trimmed.length,
  });
  if (updatedTraits) {
    pet.traits = { ...pet.traits, ...updatedTraits };
  }

  const justLearned = extractFactsFromUserMessage(pet, trimmed);
  window.AudioManager?.play('blip');
  appendMessageElement('user', trimmed);
  pushRecentMessage(pet, 'user', trimmed);
  syncStateToMain(pet);

  const context = buildReplyContext({ pet, justLearned });
  await runStreamingPetReply({
    pet,
    userText: trimmed,
    context,
    showTypingIndicator: true,
  });
}

async function triggerAbsenceGreeting(pet, elapsedMs) {
  if (!pet) return;
  const hours = Math.max(2, Math.round(elapsedMs / 3600000));
  const syntheticEvent = {
    role: 'system',
    content: `The user just returned after ${hours} hours. Greet them in character based on how long it's been and your current stats.`,
  };
  const context = buildReplyContext({
    pet,
    syntheticEvent,
    absenceHours: hours,
    skipDelay: true,
  });
  await runStreamingPetReply({
    pet,
    userText: syntheticEvent.content,
    context,
    showTypingIndicator: false,
  });
}

function renderChatHistoryForPet(pet, { skipPosition = false } = {}) {
  if (!pet) {
    chatMessagesEl.replaceChildren();
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const msg of pet.recentMessages) {
    const content = msg.content ?? msg.text;
    if (!content) continue;
    if (msg.role === 'user' || msg.role === 'pet') {
      fragment.appendChild(createMessageElement(msg.role, content));
    }
  }
  chatMessagesEl.replaceChildren(fragment);
  if (!skipPosition) {
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
    if (chatOpen) {
      positionChatBubble();
    }
  }
}

async function openChat(targetPet = getActiveChatPet()) {
  const pet = targetPet || getActiveChatPet();
  if (!pet) return;

  const switchingPet = pet.id !== activeChatPetId;
  activeChatPetId = pet.id;
  if (switchingPet) {
    window.petAPI.saveState({ activeChatPetId });
  }

  banterSequenceGen += 1;
  dismissBanterBubble({ immediate: true });
  recordInteraction(pet);
  pet.lastEngagedAt = Date.now();

  if (chatOpen && !switchingPet) {
    chatInput.focus({ preventScroll: true });
    return;
  }

  if (chatOpen && switchingPet) {
    stopTypewriter();
    for (const p of runtimePets) {
      if (p.id !== pet.id && p.current === 'chat') {
        setState(p, 'idle');
      }
    }
  }

  if (pet.current === 'sleep') {
    pet.wokeFromSleep = true;
    markLateNightWake(pet, { forceSync: true });
  }
  const wasOpen = chatOpen;
  chatOpen = true;

  let chatModePromise = null;
  if (!wasOpen) {
    // Capture mouse and request window focus without delaying the entry transition
    window.petAPI.setMouseCapture(true);
    chatModePromise = window.petAPI.setChatMode(true);
    if (cachedViewportW !== window.innerWidth || cachedViewportH !== window.innerHeight) {
      resizeCanvas();
    }
  }

  updateChatHeaderModeUI();

  if (pet.current !== 'react') {
    setState(pet, 'chat');
  }
  if (chatMode === 'chat') {
    renderChatHistoryForPet(pet, { skipPosition: true });
  }
  updateStatHeader();

  if (!wasOpen) {
    const visLeft = visibleBounds ? visibleBounds.left : 0;
    const visRight = visibleBounds ? visibleBounds.right : cachedViewportW;
    const estWidth = Math.min(chatExpanded ? 480 : 300, Math.max(160, visRight - visLeft - 16));
    const petCenterX = getPetWorldAnchor(pet, 'anchorHead').x;
    const estLeft = Math.min(
      Math.max(visLeft + 8, petCenterX - estWidth / 2),
      Math.max(visLeft + 8, visRight - estWidth - 8)
    );
    const estTailX = Math.round(Math.min(Math.max(18, petCenterX - estLeft), estWidth - 18));
    chatBubble.style.setProperty('--tail-x', `${estTailX}px`);
    chatBubble.classList.toggle('below', pet.y + pet.height / 2 < cachedViewportH / 2);
  }

  uiTransitionUntil = performance.now() + 260;
  chatBubble.classList.add('open');
  positionChatBubble();
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;

  if (chatModePromise) {
    await chatModePromise;
    if (!chatOpen) return;
  }
  chatInput.focus({ preventScroll: true });

  if (chatMode === 'chat' && !pet.hasGreetedAbsence && pet.sessionAbsenceMs > CONFIG.absenceGreetingThresholdMs) {
    pet.hasGreetedAbsence = true;
    if (pet.sessionAbsenceMs > 8 * 3600000) {
      window.petAPI
        .evolveTrait({
          petId: pet.id,
          type: 'welcome_back_after_absence',
          elapsedMs: pet.sessionAbsenceMs,
        })
        .then((updated) => {
          if (updated) pet.traits = { ...pet.traits, ...updated };
        });
    }
    triggerAbsenceGreeting(pet, pet.sessionAbsenceMs);
  }
}

async function closeChat() {
  if (!chatOpen) return;

  stopTypewriter();
  if (chatMode === 'duck') {
    window.petAPI?.stopDuck?.({ solved: false });
    ephemeralDuckHistory = [];
  }
  if (chatMode === 'promptReview' || chatMode === 'explain') {
    window.petAPI?.cancelCodingPreview?.(chatMode);
    if (chatMode === 'promptReview') {
      resetPromptReviewSession();
    }
  }
  promptCoachExpandedNext = false;
  chatMode = 'chat';
  updateChatHeaderModeUI();
  chatOpen = false;
  const activePet = getActiveChatPet();
  if (activePet) {
    activePet.wokeFromSleep = false;
  }
  uiTransitionUntil = performance.now() + 200;
  chatBubble.classList.remove('open');

  for (const pet of runtimePets) {
    if (pet.current === 'chat') {
      recordInteraction(pet);
      setState(pet, 'idle');
    }
  }

  const hoveredPetId = lastCursor ? isPointOverPet(lastCursor.x, lastCursor.y) : null;
  for (const pet of runtimePets) {
    pet.hover = pet.id === hoveredPetId;
  }
  document.body.classList.toggle('pet-hover', Boolean(hoveredPetId) || snackHover);
  updateMouseCapture();

  await window.petAPI.setChatMode(false);
  if (cachedViewportW !== window.innerWidth || cachedViewportH !== window.innerHeight) {
    resizeCanvas();
  }
}

function onPetClicked(targetPet = getActiveChatPet()) {
  const pet = targetPet || getActiveChatPet();
  if (!pet) return;
  window.AudioManager?.init();
  banterSequenceGen += 1;
  dismissBanterBubble({ immediate: true });
  recordInteraction(pet);
  pet.lastEngagedAt = Date.now();

  if (chatOpen && activeChatPetId === pet.id) {
    pet.returnState = 'chat';
    setState(pet, 'react');
    window.AudioManager?.play('click');
    chatInput.focus();
    return;
  }

  pet.wokeFromSleep = pet.current === 'sleep';
  if (pet.wokeFromSleep) {
    markLateNightWake(pet, { forceSync: true });
    window.petAPI.evolveTrait({ petId: pet.id, type: 'rude_wake' }).then((updated) => {
      if (updated) pet.traits = { ...pet.traits, ...updated };
    });
    window.AudioManager?.play('wake');
  } else {
    window.AudioManager?.play('click');
  }
  pet.returnState = 'chat';
  setState(pet, 'react');
  openChat(pet);
}

function drawRoundedRect(context, x, y, width, height, radius) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.closePath();
}

function drawChevronEye(context, cx, cy, color) {
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  context.moveTo(cx - 4, cy + 2);
  context.lineTo(cx, cy - 2);
  context.lineTo(cx + 4, cy + 2);
  context.stroke();
}

function drawClosedEye(context, cx, cy) {
  context.strokeStyle = PALETTE.lightGrey;
  context.lineWidth = 2;
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(cx - 3, cy);
  context.lineTo(cx + 3, cy);
  context.stroke();
}

const TRAIT_KEYS = ['chatty', 'clingy', 'grumpy', 'curious', 'chill'];

function getTargetEyeHue(traits, baseHue = TRAIT_HUES.chatty) {
  let topName = 'chatty';
  let topVal = -1;
  let allMid = true;
  for (let i = 0; i < TRAIT_KEYS.length; i += 1) {
    const k = TRAIT_KEYS[i];
    const v = Number(traits?.[k]) || 0;
    if (v > topVal) {
      topVal = v;
      topName = k;
    }
    if (v < 40 || v > 50) {
      allMid = false;
    }
  }
  if (topVal <= 40 || allMid) return baseHue;

  const targetHue = TRAIT_HUES[topName] ?? baseHue;
  const strength = Math.min(1, Math.max(0, (topVal - 40) / 25));
  const diff = ((targetHue - baseHue + 540) % 360) - 180;
  return (baseHue + diff * strength + 360) % 360;
}

function clampColorLightness(val) {
  return Math.min(95, Math.max(8, Math.round(val)));
}

function getDynamicColors(pet = getActiveChatPet()) {
  const hue = Math.round(pet ? pet.currentEyeHue : TRAIT_HUES.chatty);
  const combinedBrightness = currentEyeBrightness * currentFullscreenDim;
  const qBright = Math.round(combinedBrightness * 100);
  const cacheKey = `${hue}:${qBright}`;
  if (pet && pet._dynColorsKey === cacheKey && pet._dynColorsVal) {
    return pet._dynColorsVal;
  }
  const b = qBright / 100;
  const val = {
    accent: `hsl(${hue}, 67%, ${clampColorLightness(42 * b)}%)`,
    hoverAccent: `hsl(${hue}, 100%, ${clampColorLightness(70 * b)}%)`,
    eyeCore: `hsl(${hue}, 100%, ${clampColorLightness(88 * b)}%)`,
    sleepZ: `hsl(${hue}, 80%, ${clampColorLightness(80 * b)}%)`,
  };
  if (pet) {
    pet._dynColorsKey = cacheKey;
    pet._dynColorsVal = val;
  }
  return val;
}

function drawHalfClosedEye(context, x, y, accentColor, eyeCoreColor, dimmed) {
  context.save();
  if (dimmed) {
    context.globalAlpha = 0.5;
  } else {
    context.globalAlpha = 0.18;
    context.fillStyle = accentColor;
    context.fillRect(x - 1, y + 2, 8, 5);
    context.globalAlpha = 1;
  }

  context.fillStyle = accentColor;
  context.fillRect(x, y + 3, 6, 3);
  context.fillStyle = eyeCoreColor;
  context.fillRect(x + 2, y + 3, 2, 1);
  context.fillStyle = PALETTE.midGrey;
  context.fillRect(x - 1, y, 8, 3);
  context.restore();
}

function drawGlowingEye(pet, context, x, y, accentColor, eyeCoreColor) {
  const lowEnergy = pet.stats.energy < 20 || Date.now() < meetingGroggyUntil;
  const lowMood = pet.stats.mood < 30;

  if (lowEnergy) {
    drawHalfClosedEye(context, x, y, accentColor, eyeCoreColor, lowMood);
    return;
  }

  context.save();
  if (lowMood) {
    context.globalAlpha = 0.5;
  } else {
    context.globalAlpha = 0.25;
    context.fillStyle = accentColor;
    context.fillRect(x - 2, y - 2, 10, 10);
    context.globalAlpha = 1;
  }

  context.fillStyle = accentColor;
  context.fillRect(x, y, 6, 6);

  context.fillStyle = eyeCoreColor;
  context.fillRect(x + 2, y + 1, 2, 2);
  context.restore();
}

function drawWideEye(context, x, y, accentColor, eyeCoreColor) {
  context.save();
  context.globalAlpha = 0.3;
  context.fillStyle = accentColor;
  context.fillRect(x - 3, y - 3, 12, 12);
  context.globalAlpha = 1;

  context.fillRect(x - 1, y - 1, 8, 8);
  context.fillStyle = eyeCoreColor;
  context.fillRect(x + 1, y + 1, 3, 3);
  context.restore();
}

function drawEyesForState(pet, state, context, headX, headY, headW, accentColor, eyeCoreColor) {
  if (pet.happyFrames > 0) {
    drawChevronEye(context, headX + 13, headY + 12, accentColor);
    drawChevronEye(context, headX + headW - 13, headY + 12, accentColor);
    pet.happyFrames -= 1;
    return;
  }

  switch (state) {
    case 'sleep':
      drawClosedEye(context, headX + 13, headY + 12);
      drawClosedEye(context, headX + headW - 13, headY + 12);
      break;
    case 'petted':
      drawChevronEye(context, headX + 13, headY + 12, accentColor);
      drawChevronEye(context, headX + headW - 13, headY + 12, accentColor);
      break;
    case 'eating':
      if (pet.eatAnim.phase === 'notice') {
        drawWideEye(context, headX + 10, headY + 9, accentColor, eyeCoreColor);
        drawWideEye(context, headX + headW - 16, headY + 9, accentColor, eyeCoreColor);
      } else {
        drawChevronEye(context, headX + 13, headY + 12, accentColor);
        drawChevronEye(context, headX + headW - 13, headY + 12, accentColor);
      }
      break;
    case 'carried':
      drawWideEye(context, headX + 10, headY + 9, accentColor, eyeCoreColor);
      drawWideEye(context, headX + headW - 16, headY + 9, accentColor, eyeCoreColor);
      break;
    case 'look': {
      // Robot is flipped horizontally via scale(facing, 1), so +3 local x shifts toward facing direction
      const shiftX = 3;
      drawGlowingEye(pet, context, headX + 10 + shiftX, headY + 9, accentColor, eyeCoreColor);
      drawGlowingEye(pet, context, headX + headW - 16 + shiftX, headY + 9, accentColor, eyeCoreColor);
      break;
    }
    case 'idle':
    case 'walk':
    case 'react':
    case 'chat':
    default:
      drawGlowingEye(pet, context, headX + 10, headY + 9, accentColor, eyeCoreColor);
      drawGlowingEye(pet, context, headX + headW - 16, headY + 9, accentColor, eyeCoreColor);
      break;
  }
}

function drawBaseForState(pet, state, context, cx, baseY, accentColor) {
  switch (state) {
    case 'walk': {
      const stepPhase = Math.floor(pet.elapsedMs / CONFIG.walkLegPeriodMs) % 2;
      const leftOffset = stepPhase === 0 ? -2 : 2;
      const rightOffset = -leftOffset;

      context.fillStyle = PALETTE.lightGrey;
      drawRoundedRect(context, cx - 12, baseY, 24, 3, 1.5);
      context.fill();

      // Animated feet alternating +/-2px
      context.fillStyle = PALETTE.midGrey;
      context.strokeStyle = PALETTE.outline;
      context.lineWidth = 1.5;
      drawRoundedRect(context, cx - 11, baseY + 2 + leftOffset * 0.5, 8, 4, 1.5);
      context.fill();
      context.stroke();
      drawRoundedRect(context, cx + 3, baseY + 2 + rightOffset * 0.5, 8, 4, 1.5);
      context.fill();
      context.stroke();
      break;
    }
    case 'sleep':
      context.fillStyle = PALETTE.midGrey;
      drawRoundedRect(context, cx - 12, baseY, 24, 5, 2);
      context.fill();
      break;
    case 'carried':
      context.save();
      context.translate(cx, baseY + 2.5);
      context.rotate(-0.18);
      context.fillStyle = PALETTE.lightGrey;
      drawRoundedRect(context, -12, -2.5, 24, 5, 2);
      context.fill();
      context.globalAlpha = 0.35;
      context.fillStyle = accentColor;
      context.fillRect(-10, 2.5, 20, 4);
      context.restore();
      break;
    case 'idle':
    case 'look':
    case 'react':
    case 'chat':
    default:
      context.fillStyle = PALETTE.lightGrey;
      drawRoundedRect(context, cx - 12, baseY, 24, 5, 2);
      context.fill();

      context.globalAlpha = 0.3;
      context.fillStyle = accentColor;
      context.fillRect(cx - 10, baseY + 5, 20, 4);
      context.globalAlpha = 1;
      context.fillRect(cx - 8, baseY + 5, 16, 2);
      break;
  }
}

function drawSleepParticles(pet, context, sleepZColor) {
  if (pet.zParticles.length === 0) return;

  context.save();
  context.font = 'bold 12px monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';

  for (const z of pet.zParticles) {
    const progress = Math.min(1, z.ageMs / CONFIG.zMaxAgeMs);
    context.globalAlpha = Math.max(0, 1 - progress);
    context.fillStyle = sleepZColor;
    context.fillText('z', z.x, z.y);
  }

  context.restore();
}

function drawHungerThoughtBubble(pet, context) {
  if (
    !pet.hungerThoughtVisible ||
    pet.stats.hunger <= 80 ||
    pet.current === 'sleep' ||
    (chatOpen && activeChatPetId === pet.id)
  ) {
    return;
  }

  const headAnchor = getPetWorldAnchor(pet, 'anchorHead');
  const bx = Math.round(headAnchor.x + pet.width * 0.24);
  const by = Math.round(headAnchor.y + pet.currentBobOffset - 14);

  context.save();
  // Little thought dots leading to bubble
  context.fillStyle = '#281e1b';
  context.strokeStyle = '#d9a16c';
  context.lineWidth = 1.5;
  context.beginPath();
  context.arc(bx - 6, by + 13, 2, 0, Math.PI * 2);
  context.fill();
  context.stroke();

  // Bubble box
  drawRoundedRect(context, bx - 4, by - 10, 34, 18, 6);
  context.fill();
  context.stroke();

  // "..." + tiny pixel snack/apple icon
  context.fillStyle = '#e8d5c4';
  context.fillRect(bx, by - 1, 2, 2);
  context.fillRect(bx + 4, by - 1, 2, 2);
  context.fillRect(bx + 8, by - 1, 2, 2);

  // Pixel fish icon
  context.fillStyle = '#f59e0b';
  // Tail fin
  context.fillRect(bx + 14, by - 4, 2, 2);
  context.fillRect(bx + 14, by, 2, 2);
  context.fillRect(bx + 15, by - 3, 2, 4);
  // Body
  context.fillRect(bx + 17, by - 4, 6, 6);
  context.fillRect(bx + 23, by - 3, 2, 4);
  context.fillRect(bx + 25, by - 2, 1, 2);
  // Highlight & eye
  context.fillStyle = '#fde68a';
  context.fillRect(bx + 18, by - 3, 4, 1);
  context.fillStyle = '#281e1b';
  context.fillRect(bx + 22, by - 2, 1, 1);
  context.restore();
}

function drawSnack(context) {
  if (!snackState) return;
  const s = CONFIG.snackSize;
  const bob = snackState.phase === 'ground' ? Math.sin(snackState.bobPhase) * 2 : 0;
  const cx = Math.round(snackState.x) + s / 2;
  const cy = Math.round(snackState.y + bob) + s / 2;
  const alpha =
    snackState.phase === 'fading'
      ? Math.max(0, 1 - snackState.fadeElapsedMs / CONFIG.snackFadeOutMs)
      : 1;

  context.save();
  context.globalAlpha = alpha;
  context.translate(cx, cy);
  context.lineJoin = 'round';
  context.lineCap = 'round';

  // Dorsal fin
  context.beginPath();
  context.moveTo(-2.5, -4);
  context.quadraticCurveTo(-0.5, -8.5, 3, -5);
  context.closePath();
  context.fillStyle = '#ea580c';
  context.strokeStyle = PALETTE.outline;
  context.lineWidth = 1.6;
  context.fill();
  context.stroke();

  // Forked tail fin
  context.beginPath();
  context.moveTo(-5, 0);
  context.lineTo(-10.5, -5.5);
  context.quadraticCurveTo(-8.5, 0, -10.5, 5.5);
  context.closePath();
  context.fillStyle = '#f97316';
  context.fill();
  context.stroke();

  // Fish body
  context.beginPath();
  context.moveTo(9.5, 0);
  context.bezierCurveTo(9, -5.2, 2.5, -6, -5.5, -1.5);
  context.lineTo(-6, 0);
  context.lineTo(-5.5, 1.5);
  context.bezierCurveTo(2.5, 6, 9, 5.2, 9.5, 0);
  context.closePath();
  const bodyGrad = context.createLinearGradient(0, -6, 0, 6);
  bodyGrad.addColorStop(0, '#fb923c');
  bodyGrad.addColorStop(0.55, '#f59e0b');
  bodyGrad.addColorStop(1, '#fde68a');
  context.fillStyle = bodyGrad;
  context.fill();
  context.stroke();

  // Subtle top highlight sheen
  context.beginPath();
  context.ellipse(1.5, -2.5, 4, 1.1, 0, 0, Math.PI * 2);
  context.fillStyle = 'rgba(255, 255, 255, 0.45)';
  context.fill();

  // Gill curve
  context.beginPath();
  context.arc(4.2, 0.2, 2.8, Math.PI * 0.65, Math.PI * 1.35);
  context.strokeStyle = '#9a3412';
  context.lineWidth = 1.2;
  context.stroke();

  // Tiny pectoral fin
  context.beginPath();
  context.moveTo(0.8, 1.2);
  context.quadraticCurveTo(-1.8, 3.2, -1.2, 5.2);
  context.quadraticCurveTo(1.2, 4, 1.6, 1.8);
  context.closePath();
  context.fillStyle = '#fb923c';
  context.strokeStyle = PALETTE.outline;
  context.lineWidth = 1.1;
  context.fill();
  context.stroke();

  // Eye
  context.beginPath();
  context.arc(5.5, -1.2, 1.35, 0, Math.PI * 2);
  context.fillStyle = PALETTE.outline;
  context.fill();
  context.beginPath();
  context.arc(5.9, -1.6, 0.45, 0, Math.PI * 2);
  context.fillStyle = '#ffffff';
  context.fill();

  context.restore();
}

const STATE_MODEL_PARAMS = {
  idle:    { eyeOpen: 1,    happySquint: 0, earPerk: 0.05, tailWag: 0.65, circuitGlow: 0.95, squash: 0,    blush: 0.26, tilt: 0,     bodyScaleX: 1,    bodyScaleY: 1,    eyeLookX: 0,    mouthOpen: 0 },
  walk:    { eyeOpen: 1,    happySquint: 0, earPerk: 0.25, tailWag: 0.95, circuitGlow: 1.05, squash: 0,    blush: 0.3,  tilt: 0.04,  bodyScaleX: 1,    bodyScaleY: 1,    eyeLookX: 0.45, mouthOpen: 0 },
  look:    { eyeOpen: 1,    happySquint: 0, earPerk: 0.4,  tailWag: 0.7,  circuitGlow: 1.0,  squash: 0,    blush: 0.32, tilt: 0.02,  bodyScaleX: 1,    bodyScaleY: 1,    eyeLookX: 0.6,  mouthOpen: 0 },
  sleep:   { eyeOpen: 0,    happySquint: 0, earPerk: -0.9, tailWag: 0.1,  circuitGlow: 0.35, squash: 0.05, blush: 0.18, tilt: 0,     bodyScaleX: 1.03, bodyScaleY: 0.96, eyeLookX: 0,    mouthOpen: 0 },
  chat:    { eyeOpen: 1,    happySquint: 0, earPerk: 0.6,  tailWag: 0.85, circuitGlow: 1.15, squash: 0,    blush: 0.45, tilt: 0,     bodyScaleX: 1,    bodyScaleY: 1,    eyeLookX: 0.25, mouthOpen: 0.15 },
  carried: { eyeOpen: 1,    happySquint: 0, earPerk: -0.6, tailWag: 0.4,  circuitGlow: 0.9,  squash: 0,    blush: 0.2,  tilt: -0.14, bodyScaleX: 0.96, bodyScaleY: 1.05, eyeLookX: 0,    mouthOpen: 0.2 },
  react:   { eyeOpen: 1,    happySquint: 0, earPerk: 1.0,  tailWag: 1.1,  circuitGlow: 1.35, squash: 0,    blush: 0.55, tilt: 0.06,  bodyScaleX: 0.94, bodyScaleY: 1.08, eyeLookX: 0.2,  mouthOpen: 0.35 },
  petted:  { eyeOpen: 0.2,  happySquint: 1, earPerk: 0.5,  tailWag: 1.2,  circuitGlow: 1.3,  squash: 0.75, blush: 0.92, tilt: 0,     bodyScaleX: 1.05, bodyScaleY: 0.95, eyeLookX: 0,    mouthOpen: 0.1 },
  eating:  { eyeOpen: 0.95, happySquint: 0, earPerk: 0.75, tailWag: 1.1,  circuitGlow: 1.35, squash: 0.15, blush: 0.58, tilt: 0,     bodyScaleX: 1,    bodyScaleY: 1,    eyeLookX: 0.35, mouthOpen: 0.65 },
};

const syncTargetsScratch = {
  bodyScaleX: 1,
  bodyScaleY: 1,
  tilt: 0,
  eyeOpen: 1,
  eyeLookX: 0,
  eyeLookY: 0,
  mouthOpen: 0,
  earPerk: 0,
  circuitGlow: 1,
  squash: 0,
  blush: 0,
  trimFlash: 0,
};

function syncPetModelParams(pet, state, nowMs, wallNowMs, dtMs = 16) {
  if (!pet.model) return;
  const preset = STATE_MODEL_PARAMS[state] || STATE_MODEL_PARAMS.idle;
  const p = pet.model.params;
  const reduced = Boolean(petSettings.reducedMotion);

  const isHoverHighlighted = pet.hover && state !== 'sleep' && state !== 'carried';
  const groggy = wallNowMs < meetingGroggyUntil;
  const squashAmount = !reduced && pet.squashT > 0 ? Math.sin(pet.squashT * Math.PI) : 0;
  const duckCelebrating = wallNowMs < duckAhaUntil;
  const inCalmFocus = Boolean(
    focusUiState.active &&
    !duckCelebrating &&
    state !== 'sleep' &&
    state !== 'carried' &&
    state !== 'chat' &&
    state !== 'petted' &&
    state !== 'eating'
  );

  let eyeOpen = preset.eyeOpen;
  let eyeShape =
    state === 'sleep'
      ? 'closed'
      : duckCelebrating
        ? 'squint'
      : state === 'react'
        ? 'wide'
        : state === 'petted'
          ? pet.stats.mood > 80 || pet.traits.clingy > 60
            ? 'heart'
            : 'squint'
          : 'normal';

  if (state === 'chat' && pet.llmWaiting) {
    eyeShape = 'spinner';
  } else if (groggy && state !== 'sleep') {
    eyeOpen = 0.4;
  } else if (!reduced && pet.isBlinking && state !== 'sleep' && state !== 'petted') {
    const t = pet.blinkProgressMs / 120;
    eyeOpen = Math.max(0.08, Math.abs(Math.cos(t * Math.PI)) * preset.eyeOpen);
  }

  let earPerk = preset.earPerk;
  if (!reduced && state === 'idle' && wallNowMs < pet.earTwitchUntil) {
    earPerk += 0.35;
  }

  const lowStats = pet.stats.energy < 25 || pet.stats.mood < 30;
  let circuitGlow = preset.circuitGlow + (isHoverHighlighted ? 0.2 : 0);
  if (inCalmFocus) {
    circuitGlow *= 0.88;
  } else if (duckCelebrating) {
    circuitGlow = Math.max(circuitGlow, 1.35);
  }
  let eyeBrightness = currentEyeBrightness * currentFullscreenDim;

  if (lowStats) {
    earPerk -= 0.45;
    circuitGlow *= 0.65;
    eyeBrightness *= 0.75;
  }

  let trimFlash = 0;
  if (wallNowMs < pet.gameFlashUntil) {
    trimFlash = 1;
    eyeBrightness = Math.min(1.25, eyeBrightness * 1.25);
  } else if (wallNowMs < pet.gameFlickerUntil) {
    const flicker = Math.sin(nowMs * 0.05) > 0 ? 0.4 : 1.0;
    circuitGlow *= flicker;
    eyeBrightness *= flicker;
  }

  let mouthOpen = preset.mouthOpen;
  if (state === 'chat') {
    const isSpeaking = typewriterTimerId !== null;
    mouthOpen = isSpeaking ? 0.15 + 0.65 * Math.abs(Math.sin(nowMs * 0.018)) : 0.1;
  } else if (state === 'eating') {
    if (pet.eatAnim.phase === 'chew') {
      mouthOpen = 0.15 + 0.75 * Math.abs(Math.sin(pet.eatAnim.elapsedMs * 0.025));
    } else if (pet.eatAnim.phase === 'tween') {
      mouthOpen = 0.85;
    }
  }

  // Mirror-safe gaze with 10px dead zone around head center to prevent jitter
  let eyeLookX = preset.eyeLookX;
  let eyeLookY = 0;
  if (lastCursor && state !== 'sleep' && state !== 'petted') {
    const cx = pet.x + pet.width / 2;
    const cy = pet.y + pet.height / 2;
    const rawDx = (lastCursor.x - cx) * pet.facing;
    const rawDy = lastCursor.y - cy;
    const dxDead = Math.abs(rawDx) < 10 ? 0 : rawDx - Math.sign(rawDx) * 10;
    const dyDead = Math.abs(rawDy) < 10 ? 0 : rawDy - Math.sign(rawDy) * 10;
    eyeLookX = Math.max(-1, Math.min(1, dxDead / 90));
    eyeLookY = Math.max(-1, Math.min(1, dyDead / 90));
  }

  let tilt = preset.tilt;
  if (state === 'carried') {
    tilt = Math.max(-0.22, Math.min(0.22, -(pet.dragVelX || 0) * 0.0005 * pet.facing));
  } else if (state === 'petted') {
    tilt = pet.petRockAngle;
  } else if (pet.reactTiltUntil > wallNowMs) {
    tilt = 0.06;
  }

  if (pet.trickAnim) {
    const tk = pet.trickAnim.kind;
    tilt = tk === 'wave' ? Math.sin((pet.trickAnim.elapsedMs / pet.trickAnim.durationMs) * Math.PI * 5) * 0.14 : tilt;
  }

  let trimPulseActive = 0;
  if (!reduced && !lowStats && !inCalmFocus) {
    const banterSync =
      runtimePets.length > 1 &&
      state !== 'sleep' &&
      isPetNearCompanion(pet, CONFIG.banterRadiusPx);
    if (state === 'petted' || state === 'chat' || state === 'eating' || banterSync || duckCelebrating) {
      trimPulseActive = 1;
    }
  }

  const traitHueOffset = (pet.currentEyeHue - 180) * 0.6;
  const bobCfg = CONFIG.bob[state] || CONFIG.bob.idle;
  const nearCompanion = state === 'idle' && isPetNearCompanion(pet, CONFIG.banterRadiusPx);
  const bobFreqMult =
    state === 'idle' || state === 'sleep'
      ? (currentTimeInfo.bobFreqMult || 1) * (nearCompanion ? 0.75 : 1)
      : 1;

  syncTargetsScratch.bobAmp = reduced ? 0 : (inCalmFocus ? 0.7 : bobCfg.amp);
  syncTargetsScratch.bobFreq = bobCfg.freq * 1000 * (inCalmFocus ? 0.65 : bobFreqMult);
  syncTargetsScratch.bodyScaleX = preset.bodyScaleX + squashAmount * 0.1;
  syncTargetsScratch.bodyScaleY = preset.bodyScaleY - squashAmount * 0.12;
  syncTargetsScratch.tilt = reduced ? 0 : tilt;
  syncTargetsScratch.facing = pet.facing;
  syncTargetsScratch.eyeOpen = eyeOpen;
  syncTargetsScratch.eyeShape = eyeShape;
  syncTargetsScratch.happySquint = (state === 'petted' && eyeShape !== 'heart') || duckCelebrating ? 1 : 0;
  syncTargetsScratch.eyeLookX = eyeLookX;
  syncTargetsScratch.eyeLookY = eyeLookY;
  syncTargetsScratch.eyeHue = traitHueOffset;
  syncTargetsScratch.eyeBrightness = eyeBrightness;
  syncTargetsScratch.mouthOpen = mouthOpen;
  syncTargetsScratch.earPerk = Math.max(-1, Math.min(1, earPerk));
  syncTargetsScratch.tailWag = reduced ? 0 : (inCalmFocus ? 0.14 : preset.tailWag);
  syncTargetsScratch.circuitGlow =
    reduced || lowStats ? circuitGlow : circuitGlow * (0.94 + 0.06 * Math.sin(nowMs * 0.003));
  syncTargetsScratch.trimPulseActive = trimPulseActive;
  syncTargetsScratch.trimFlash = trimFlash;
  syncTargetsScratch.footStride = state === 'walk' && !reduced ? 1 : 0;
  syncTargetsScratch.walkSpeed = pet.currentWalkSpeedPx || CONFIG.walkSpeed;
  syncTargetsScratch.squash = reduced ? 0 : preset.squash;
  syncTargetsScratch.blush = duckCelebrating ? Math.max(preset.blush, 0.75) : preset.blush;
  syncTargetsScratch.microMotionScale = reduced || inCalmFocus ? 0 : 1;
  syncTargetsScratch.reducedMotion = reduced;

  pet.model.setTargets(syncTargetsScratch);
  pet.model.update(dtMs / 1000);
}

function drawRobot(pet, state, context, x, y, width, height, { drawWorldOverlays = true, nowMs = performance.now(), wallNowMs = Date.now(), dtMs = 16, skipModelUpdate = false } = {}) {
  const dynColors = getDynamicColors(pet);
  const shakeOffsetX = pet.refuseHeadShakeMs > 0 ? Math.sin(pet.refuseHeadShakeMs * 0.045) * 4 : 0;
  const cx = x + width / 2 + shakeOffsetX;
  const anchorY = y + height;

  if (pet.model) {
    const m = pet.model.measure();
    const scale = height / m.height;
    if (!skipModelUpdate) {
      syncPetModelParams(pet, state, nowMs, wallNowMs, dtMs);
    }
    let trickHop = 0;
    let trickRot = 0;
    if (pet.trickAnim && !petSettings.reducedMotion) {
      const t = Math.min(1, pet.trickAnim.elapsedMs / pet.trickAnim.durationMs);
      if (pet.trickAnim.kind === 'spin') {
        const eased = 1 - Math.pow(1 - t, 3);
        trickRot = eased * Math.PI * 2;
        trickHop = Math.sin(t * Math.PI) * 14;
      } else if (pet.trickAnim.kind === 'wave') {
        trickRot = Math.sin(t * Math.PI * 5) * 0.12;
        trickHop = Math.abs(Math.sin(t * Math.PI * 2)) * 5;
      } else if (pet.trickAnim.kind === 'highfive') {
        trickHop = Math.sin(t * Math.PI) * 24;
      }
    }
    if (trickRot !== 0 || trickHop !== 0) {
      const pivotY = anchorY - height * 0.5;
      context.save();
      context.translate(cx, pivotY - trickHop);
      context.rotate(trickRot);
      context.translate(-cx, -pivotY);
      pet.model.draw(context, { x: cx, y: anchorY, scale, facing: pet.model.params.facing });
      context.restore();
    } else {
      pet.model.draw(context, { x: cx, y: anchorY, scale, facing: pet.model.params.facing });
    }

    if (drawWorldOverlays) {
      drawSleepParticles(pet, context, dynColors.sleepZ);
      drawHungerThoughtBubble(pet, context);
    }
    return;
  }

  const isHoverHighlighted = pet.hover && state !== 'sleep' && state !== 'carried';
  const accentColor = isHoverHighlighted ? dynColors.hoverAccent : dynColors.accent;
  const squashAmount = pet.squashT > 0 ? Math.sin(pet.squashT * Math.PI) : 0;
  const scaleY = 1 - 0.15 * squashAmount;
  const scaleX = 1 + 0.1 * squashAmount;

  context.save();

  // Horizontal facing flip + squash-and-stretch + petted rock / carried tilt
  context.translate(cx, anchorY);
  if (state === 'carried') {
    context.rotate(-0.07 * pet.facing);
  } else if (state === 'petted') {
    context.rotate(pet.petRockAngle);
  } else if (pet.reactTiltUntil > Date.now()) {
    context.rotate(0.06 * pet.facing);
  }
  context.scale(pet.facing * scaleX, scaleY);
  context.translate(-cx, -anchorY);

  // Antenna stem + tip (wiggles during petting / perks up when noticing snack)
  const antennaOffset =
    state === 'petted'
      ? Math.sin(pet.petAntennaPhase) * 3
      : state === 'eating' && pet.eatAnim.phase === 'notice'
        ? -2
        : 0;
  const antennaY = y + 4 + (state === 'eating' && pet.eatAnim.phase === 'notice' ? -2 : 0);
  context.fillStyle = PALETTE.lightGrey;
  context.fillRect(cx - 2 + antennaOffset * 0.5, antennaY, 4, 8);

  if (state !== 'sleep') {
    context.globalAlpha = 0.28;
    context.fillStyle = accentColor;
    context.beginPath();
    context.arc(cx + antennaOffset, antennaY, 7, 0, Math.PI * 2);
    context.fill();
    context.globalAlpha = 1;
  }

  context.fillStyle = state === 'sleep' ? PALETTE.lightGrey : accentColor;
  context.beginPath();
  context.arc(cx + antennaOffset, antennaY, 4, 0, Math.PI * 2);
  context.fill();

  // Head
  const headW = 40;
  const headH = 24;
  const headX = cx - headW / 2;
  const headY = y + 12;

  context.fillStyle = PALETTE.midGrey;
  context.strokeStyle = PALETTE.outline;
  context.lineWidth = 2;
  drawRoundedRect(context, headX, headY, headW, headH, 6);
  context.fill();
  context.stroke();

  // Visor screen
  context.fillStyle = PALETTE.visor;
  drawRoundedRect(context, headX + 5, headY + 5, headW - 10, 14, 3);
  context.fill();

  drawEyesForState(pet, state, context, headX, headY, headW, accentColor, dynColors.eyeCore);

  // Body
  const bodyW = 32;
  const bodyH = 18;
  const bodyX = cx - bodyW / 2;
  const bodyY = headY + headH + 2;

  context.fillStyle = PALETTE.darkGrey;
  context.strokeStyle = PALETTE.outline;
  context.lineWidth = 2;
  drawRoundedRect(context, bodyX, bodyY, bodyW, bodyH, 5);
  context.fill();
  context.stroke();

  // Chest panel accent (or open mouth rect when eating!)
  if (state === 'eating' && pet.eatAnim.phase === 'tween') {
    context.fillStyle = PALETTE.visor;
    drawRoundedRect(context, cx - 7, bodyY + 3, 14, 10, 2);
    context.fill();
  } else {
    context.fillStyle = PALETTE.midGrey;
    context.fillRect(cx - 8, bodyY + 5, 16, 6);
    context.fillStyle = state === 'sleep' ? PALETTE.lightGrey : accentColor;
    context.fillRect(cx - 5, bodyY + 7, 10, 2);
  }

  // Hover base / animated walk feet
  const baseY = bodyY + bodyH + 1;
  drawBaseForState(pet, state, context, cx, baseY, accentColor);

  context.restore();

  if (drawWorldOverlays) {
    // Draw floating z's and hunger thought bubble in world space so text/icons stay crisp
    drawSleepParticles(pet, context, dynColors.sleepZ);
    drawHungerThoughtBubble(pet, context);
  }
}

function updateHungerThought(pet, dtMs) {
  if (
    pet.stats.hunger <= 80 ||
    pet.current === 'sleep' ||
    (chatOpen && activeChatPetId === pet.id)
  ) {
    pet.hungerThoughtVisible = false;
    pet.hungerThoughtTimerMs = 0;
    return;
  }

  pet.hungerThoughtTimerMs += dtMs;
  if (!pet.hungerThoughtVisible && pet.hungerThoughtTimerMs >= CONFIG.hungerThoughtIntervalMs) {
    pet.hungerThoughtVisible = true;
    pet.hungerThoughtTimerMs = 0;
  } else if (pet.hungerThoughtVisible && pet.hungerThoughtTimerMs >= CONFIG.hungerThoughtDurationMs) {
    pet.hungerThoughtVisible = false;
    pet.hungerThoughtTimerMs = 0;
  }
}

function spawnZParticle(pet) {
  pet.zParticles.push({
    x: pet.x + pet.width / 2 + pet.facing * Math.round(pet.width * 0.18),
    y: pet.y + pet.currentBobOffset + 6,
    vx: pet.facing * 8 + randomBetween(-4, 4),
    vy: -18,
    ageMs: 0,
  });
}

function updateZParticles(pet, dtMs) {
  const dtSec = dtMs / 1000;
  for (let i = pet.zParticles.length - 1; i >= 0; i -= 1) {
    const z = pet.zParticles[i];
    z.ageMs += dtMs;
    z.x += z.vx * dtSec;
    z.y += z.vy * dtSec;
    if (z.ageMs >= CONFIG.zMaxAgeMs) {
      pet.zParticles.splice(i, 1);
    }
  }
}

function updateSnackPhysics(dtMs) {
  if (!snackState) return;
  const bounds = getBounds();
  const floorY = bounds.maxY + PET_DEFAULT_SIZE - CONFIG.snackSize;

  if (snackState.phase === 'ground') {
    snackState.bobPhase += dtMs * 0.005;
  } else if (snackState.phase === 'falling') {
    snackState.vy = Math.min(420, snackState.vy + 900 * (dtMs / 1000));
    snackState.y += snackState.vy * (dtMs / 1000);
    if (snackState.y >= floorY) {
      snackState.y = floorY;
      snackState.vy = 0;
    }
    snackState.ageMs += dtMs;
    if (snackState.ageMs >= CONFIG.snackFadeWaitMs) {
      snackState.phase = 'fading';
      snackState.fadeElapsedMs = 0;
    }
  } else if (snackState.phase === 'fading') {
    snackState.fadeElapsedMs += dtMs;
    if (snackState.fadeElapsedMs >= CONFIG.snackFadeOutMs) {
      snackState = null;
      snackHover = false;
      updateMouseCapture();
    }
  }
}

function chooseCaretRetreatTarget(pet, zoneLocal, bounds, margin = 64, diagX = 110) {
  const { minX, maxX, minY, maxY } = bounds;
  const clampX = (x) => Math.min(maxX, Math.max(minX, x));
  const clampY = (y) => Math.min(maxY, Math.max(minY, y));

  const petCenterX = pet.x + pet.width / 2;
  const petCenterY = pet.y + pet.height / 2;
  const zoneCenterX = (zoneLocal.left + zoneLocal.right) / 2;
  const zoneCenterY = (zoneLocal.top + zoneLocal.bottom) / 2;
  const preferredVerticalDir = petCenterY <= zoneCenterY ? -1 : 1;
  const upTargetClear = zoneLocal.top - pet.height - 12;
  const upY = upTargetClear >= minY
    ? Math.max(minY, Math.min(upTargetClear, zoneLocal.top - pet.height - margin))
    : clampY(zoneLocal.top - pet.height - margin);

  const downTargetClear = zoneLocal.bottom + 12;
  const downY = downTargetClear <= maxY
    ? Math.min(maxY, Math.max(downTargetClear, zoneLocal.bottom + margin))
    : clampY(zoneLocal.bottom + margin);

  const candidates = [
    { dir: 'up-left', verticalDir: -1, x: clampX(pet.x - diagX), y: upY },
    { dir: 'up-right', verticalDir: -1, x: clampX(pet.x + diagX), y: upY },
    { dir: 'up', verticalDir: -1, x: clampX(pet.x), y: upY },
    { dir: 'down-left', verticalDir: 1, x: clampX(pet.x - diagX), y: downY },
    { dir: 'down-right', verticalDir: 1, x: clampX(pet.x + diagX), y: downY },
    { dir: 'down', verticalDir: 1, x: clampX(pet.x), y: downY },
  ];

  let best = candidates[0];
  let bestScore = -Infinity;
  for (const c of candidates) {
    const isClearAbove = c.verticalDir === -1 && c.y + pet.height <= zoneLocal.top;
    const isClearBelow = c.verticalDir === 1 && c.y >= zoneLocal.bottom;
    const isClear = isClearAbove || isClearBelow;
    const movedX = Math.abs(c.x - pet.x);
    const dist = Math.hypot(c.x - pet.x, c.y - pet.y);
    let score = (isClear ? 1000 : -400) - dist * 0.6;
    if (c.verticalDir === preferredVerticalDir && isClear) score += 80;
    if (movedX >= 18) score += 120;
    if (Math.abs(c.x + pet.width / 2 - zoneCenterX) > Math.abs(petCenterX - zoneCenterX)) {
      score += 20;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return { x: Math.round(best.x), y: Math.round(best.y), dir: best.dir, verticalDir: best.verticalDir };
}

function updatePetCaretAvoidance(pet, dtMs, nowMs) {
  if (petSettings.avoidTextCaret === false) {
    pet.retreatAnim = null;
    pet.retreatBias = null;
    return false;
  }

  // Advance active smooth glide (~460ms ease-out cubic)
  if (pet.retreatAnim) {
    const anim = pet.retreatAnim;
    anim.elapsedMs += dtMs;
    const t = Math.min(1, anim.elapsedMs / anim.durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    pet.x = anim.startX + (anim.targetX - anim.startX) * eased;
    pet.y = anim.startY + (anim.targetY - anim.startY) * eased;
    clampPetToBounds(pet);
    if (t >= 1) {
      const biasDir = anim.verticalDir || -1;
      pet.retreatAnim = null;
      pet.retreatBias = { verticalDir: biasDir, expiresAtMs: nowMs + 12000 };
      // Rest cleanly outside the typing area instead of immediately triggering a bounce loop
      setState(pet, 'idle');
    }
    return true;
  }

  // Trigger ONLY on active text caret / typing-line zone — never on mouse hover/cursor
  if (!activeCaretZone || activeCaretZone.source === 'cursor') return false;
  if (miniGame.open || (chatOpen && activeChatPetId === pet.id)) return false;
  if (['carried', 'eating', 'petted', 'chat'].includes(pet.current)) return false;

  const overlaps =
    pet.x < activeCaretZone.right &&
    pet.x + pet.width > activeCaretZone.left &&
    pet.y < activeCaretZone.bottom &&
    pet.y + pet.height > activeCaretZone.top;
  if (!overlaps) return false;

  if (pet.lastCaretRetreatAt > 0 && nowMs - pet.lastCaretRetreatAt < 1800) {
    return false;
  }

  const bounds = getBounds(pet.width, pet.height);
  const target = chooseCaretRetreatTarget(pet, activeCaretZone, bounds);
  if (Math.hypot(target.x - pet.x, target.y - pet.y) < 12) return false;

  pet.lastCaretRetreatAt = nowMs;
  pet.targetX = null;
  pet.targetY = null;
  pet.goingToSleep = false;
  if (Math.abs(target.x - pet.x) > 0.5) {
    pet.facing = target.x >= pet.x ? 1 : -1;
  }

  if (petSettings.reducedMotion) {
    pet.x = target.x;
    pet.y = target.y;
    clampPetToBounds(pet);
    if (pet.current === 'walk') setState(pet, 'idle');
    return false;
  }

  pet.retreatAnim = {
    startX: pet.x,
    startY: pet.y,
    targetX: target.x,
    targetY: target.y,
    verticalDir: target.verticalDir,
    elapsedMs: 0,
    durationMs: 460,
  };
  return true;
}

function updatePetStateMachine(pet, dtMs, nowMs) {
  if (pet.refuseHeadShakeMs > 0) {
    pet.refuseHeadShakeMs = Math.max(0, pet.refuseHeadShakeMs - dtMs);
  }

  const isDraggingThisPet =
    pet.current === 'carried' || (activeDrag?.kind === 'pet' && activeDrag.petId === pet.id);
  if (isDraggingThisPet) {
    pet.retreatAnim = null;
    pet.retreatBias = null;
    states.carried.update(pet, dtMs);
    return;
  }

  if (updatePetCaretAvoidance(pet, dtMs, nowMs)) {
    updateZParticles(pet, dtMs);
    updateHungerThought(pet, dtMs);
    return;
  }

  if (pet.hover) {
    // Keep late_night wake timer fresh while user is actively hovering
    pet.lastInteractionMs = nowMs;
    if (pet.lateNightWokenActive) {
      markLateNightWake(pet, { forceSync: false });
    }
  }

  const baseSleepMs = Math.min(
    currentTimeInfo.sleepMs || CONFIG.sleepAfterMs,
    pet.stats.energy < 20 ? CONFIG.lowEnergySleepAfterMs : Infinity
  );
  const sleepThresholdMs = baseSleepMs;

  if (
    !(chatOpen && activeChatPetId === pet.id) &&
    !miniGame.open &&
    !pet.hover &&
    !pet.goingToSleep &&
    pet.current !== 'sleep' &&
    pet.current !== 'react' &&
    pet.current !== 'petted' &&
    pet.current !== 'eating' &&
    pet.current !== 'chat' &&
    nowMs - pet.lastInteractionMs >= sleepThresholdMs
  ) {
    pet.lateNightWokenActive = false;
    pet.goingToSleep = true;
    const edgeSpot = pickNearestEdgeSpot(pet);
    pet.targetX = edgeSpot.x;
    pet.targetY = edgeSpot.y;
    setState(pet, 'walk');
  }

  states[pet.current].update(pet, dtMs);
  clampPetToBounds(pet);
  updateZParticles(pet, dtMs);
  updateHungerThought(pet, dtMs);
}

function runPetTrick(pet, kind) {
  if (!pet) return;
  const durations = { spin: 650, wave: 850, highfive: 520 };
  const replies = {
    spin: 'Wheee! Did you see that spin?',
    wave: 'Hey there! *waves paw*',
    highfive: 'High five! Nailed it!',
  };
  const durationMs = durations[kind] || 600;
  pet.trickAnim = petSettings.reducedMotion ? null : { kind, elapsedMs: 0, durationMs };
  pet.trickXp = (pet.trickXp || 0) + 5;
  pet.squashT = 0.001;
  pet.stats.mood = Math.min(100, Number(((pet.stats.mood || 70) + 1).toFixed(2)));
  if (pet.model) {
    pet.model.setTargets({
      eyeShape: kind === 'highfive' ? 'heart' : 'squint',
      earPerk: kind === 'highfive' ? 1.0 : 0.75,
      blush: kind === 'highfive' ? 0.85 : 0.6,
      trimFlash: 0.85,
    });
  }
  updateStatHeader();
  syncStateToMain(pet);
  window.AudioManager?.play(kind === 'highfive' ? 'reply' : 'blip', { gainScale: 0.7 });
  appendMessageElement('pet', `${replies[kind] || 'Ta-da!'} (+5 XP · total ${pet.trickXp} XP)`);
}

function updatePetVisualDynamics(pet, dtMs) {
  if (pet.trickAnim) {
    pet.trickAnim.elapsedMs += dtMs;
    if (pet.trickAnim.elapsedMs >= pet.trickAnim.durationMs) {
      pet.trickAnim = null;
      if (pet.model) {
        pet.model.setTargets({ trimFlash: 0 });
      }
    }
  }
  const targetHue = getTargetEyeHue(pet.traits, pet.baseHue);
  const deltaHue = ((targetHue - pet.currentEyeHue + 540) % 360) - 180;
  const maxHueStep = 25 * (dtMs / 1000); // frame-rate independent hue drift
  if (Math.abs(deltaHue) <= maxHueStep) {
    pet.currentEyeHue = targetHue;
  } else {
    pet.currentEyeHue = (pet.currentEyeHue + Math.sign(deltaHue) * maxHueStep + 360) % 360;
  }

  const preset = STATE_MODEL_PARAMS[pet.current] || STATE_MODEL_PARAMS.idle;
  pet.tailPhase = (pet.tailPhase || 0) + (dtMs / 1000) * 3.2 * (preset.tailWag || 0.5);
  if (pet.current === 'walk') {
    pet.footPhase = (pet.footPhase || 0) + (dtMs / 1000) * 15;
  }

  if (pet.current !== 'sleep' && pet.current !== 'petted') {
    if (pet.isBlinking) {
      pet.blinkProgressMs += dtMs;
      if (pet.blinkProgressMs >= 120) {
        pet.isBlinking = false;
        pet.blinkProgressMs = 0;
        if (pet.doubleBlinkPending) {
          pet.doubleBlinkPending = false;
          pet.blinkTimerMs = 140;
        } else {
          pet.doubleBlinkPending = Math.random() < 0.22;
          pet.blinkTimerMs = pet.doubleBlinkPending ? 140 : 3000 + Math.random() * 4000;
        }
      }
    } else {
      pet.blinkTimerMs -= dtMs;
      if (pet.blinkTimerMs <= 0) {
        pet.isBlinking = true;
        pet.blinkProgressMs = 0;
      }
    }
  } else {
    pet.isBlinking = false;
    pet.doubleBlinkPending = false;
  }

  if (pet.current !== 'carried') {
    pet.dragVelX = (pet.dragVelX || 0) * Math.exp(-12 * (dtMs / 1000));
  }

  if (pet.current === 'idle' && !petSettings.reducedMotion && (!pet.model || pet.model.params.microMotionScale > 0.25)) {
    pet.earTwitchTimerMs -= dtMs;
    if (pet.earTwitchTimerMs <= 0) {
      pet.earTwitchUntil = Date.now() + 220;
      pet.earTwitchTimerMs = 4500 + Math.random() * 5500;
    }
  } else if (pet.model && pet.model.params.microMotionScale <= 0.25) {
    pet.earTwitchUntil = 0;
  }
}

function updateGlobalVisualDynamics(dtMs) {
  const targetBrightness = currentTimeInfo.brightnessMult || 1;
  const deltaBright = targetBrightness - currentEyeBrightness;
  const maxBrightStep = 0.6 * (dtMs / 1000); // frame-rate independent brightness lerp
  if (Math.abs(deltaBright) <= maxBrightStep) {
    currentEyeBrightness = targetBrightness;
  } else {
    currentEyeBrightness += Math.sign(deltaBright) * maxBrightStep;
  }

  const targetFullscreenDim = fullscreenActive ? CONFIG.fullscreenEyeDim : 1;
  const deltaFs = targetFullscreenDim - currentFullscreenDim;
  // Restore 0.30 -> 1.00 over 2.0s (0.35/s); dim in ~0.5s
  const fsRate = deltaFs > 0 ? (1 - CONFIG.fullscreenEyeDim) / 2 : 1.4;
  const maxFsStep = fsRate * (dtMs / 1000);
  if (Math.abs(deltaFs) <= maxFsStep) {
    currentFullscreenDim = targetFullscreenDim;
  } else {
    currentFullscreenDim += Math.sign(deltaFs) * maxFsStep;
  }
}

function getCompanionDistance(a, b) {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  return { dx: bx - ax, dy: by - ay, dist: Math.hypot(bx - ax, by - ay) };
}

function isPetNearCompanion(pet, radiusPx = CONFIG.banterRadiusPx) {
  const companion = getCompanionPet(pet);
  if (!companion) return false;
  return getCompanionDistance(pet, companion).dist < radiusPx;
}

function triggerCompanionMicroReaction(sourcePet, kind) {
  const other = getCompanionPet(sourcePet);
  if (!other || other.current === 'sleep') return;

  if (kind === 'care') {
    if (other.current !== 'idle' && other.current !== 'look') return;
    const { dist, dx } = getCompanionDistance(other, sourcePet);
    if (dist <= 250) {
      other.facing = dx >= 0 ? 1 : -1;
      other.reactTiltUntil = Date.now() + 900;
    }
  } else if (kind === 'sleep') {
    if (other.current !== 'idle' || other.goingToSleep || Math.random() > 0.4) return;
    const { minX, maxX, minY, maxY } = getBounds(other.width, other.height);
    const angle = randomBetween(0, Math.PI * 2);
    const tx = Math.round(clampNumber(sourcePet.x + Math.cos(angle) * 80, minX, maxX));
    const ty = Math.round(clampNumber(sourcePet.y + Math.sin(angle) * 80, minY, maxY));
    other.targetX = tx;
    other.targetY = ty;
    setState(other, 'walk');
  }
}

function updateMutualAttention(dtMs) {
  if (runtimePets.length < 2) {
    mutualProximityMs = 0;
    return;
  }
  const a = runtimePets[0];
  const b = runtimePets[1];
  const { dx, dist } = getCompanionDistance(a, b);
  const bothAwake = a.current !== 'sleep' && b.current !== 'sleep';
  const bothCalm =
    (a.current === 'idle' || a.current === 'look') &&
    (b.current === 'idle' || b.current === 'look');

  if (dist < CONFIG.banterRadiusPx && bothAwake) {
    if (a.current === 'idle' || a.current === 'look') {
      a.facing = dx >= 0 ? 1 : -1;
    }
    if (b.current === 'idle' || b.current === 'look') {
      b.facing = dx >= 0 ? -1 : 1;
    }
    if (bothCalm && !chatOpen && !miniGame.open && !activeDrag) {
      mutualProximityMs += dtMs;
    }
  } else {
    mutualProximityMs = 0;
  }
}

function updatePetSeparation(dtMs) {
  if (runtimePets.length < 2) return;
  const a = runtimePets[0];
  const b = runtimePets[1];
  const aDragging = a.current === 'carried' || (activeDrag?.kind === 'pet' && activeDrag.petId === a.id);
  const bDragging = b.current === 'carried' || (activeDrag?.kind === 'pet' && activeDrag.petId === b.id);
  if (aDragging && bDragging) return;

  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy);
  const minSep = Math.round(PET_DEFAULT_SIZE * 0.85);
  if (dist >= minSep) return;

  const overlap = minSep - dist;
  const nx = dist > 0.01 ? dx / dist : 1;
  const ny = dist > 0.01 ? dy / dist : 0;
  const push = Math.min(overlap, 110 * (dtMs / 1000));

  if (aDragging) {
    b.x += nx * push;
    b.y += ny * push;
    clampPetToBounds(b);
  } else if (bDragging) {
    a.x -= nx * push;
    a.y -= ny * push;
    clampPetToBounds(a);
  } else {
    a.x -= nx * push * 0.5;
    a.y -= ny * push * 0.5;
    b.x += nx * push * 0.5;
    b.y += ny * push * 0.5;
    clampPetToBounds(a);
    clampPetToBounds(b);
  }
}

const ANIMATED_STATES = new Set(['walk', 'react', 'petted', 'eating', 'chat', 'carried']);
let rafId = null;
let lastRenderAt = 0;
let pendingPointerEvent = null;
let uiTransitionUntil = 0;

const staticLayerCanvas =
  typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(1, 1)
    : document.createElement('canvas');
const staticLayerCtx = staticLayerCanvas.getContext('2d');
let staticLayerHasContent = false;

function rebuildStaticLayer(width, height, dpr) {
  staticLayerCanvas.width = Math.max(1, Math.floor(width * dpr));
  staticLayerCanvas.height = Math.max(1, Math.floor(height * dpr));
  if (staticLayerCtx) {
    staticLayerCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    staticLayerCtx.clearRect(0, 0, width, height);
  }
  staticLayerHasContent = false;
}

function isRenderPaused() {
  return document.hidden || isWindowHidden;
}

function getFpsPromotionReason(nowMs = performance.now()) {
  if (activeDrag !== null) return 'drag';
  if (snackState !== null) return 'snack';
  if (gestureSession !== null) return 'gesture';
  if (nowMs < uiTransitionUntil) return 'ui';
  for (let i = 0; i < runtimePets.length; i += 1) {
    const p = runtimePets[i];
    if (ANIMATED_STATES.has(p.current)) return p.current;
    if (p.hover) return 'hover';
    if (p.isBlinking) return 'blink';
    if (p.model?.isTransitioning?.()) return 'transition';
    if (p.zParticles.length > 0 || p.squashT > 0 || p.refuseHeadShakeMs > 0) return 'particles';
  }
  return 'idle 30fps';
}

function isAnyPetAnimating(nowMs = performance.now()) {
  if (snackState !== null || activeDrag !== null || gestureSession !== null || nowMs < uiTransitionUntil) {
    return true;
  }
  for (let i = 0; i < runtimePets.length; i += 1) {
    const p = runtimePets[i];
    if (
      ANIMATED_STATES.has(p.current) ||
      p.hover ||
      p.isBlinking ||
      p.model?.isTransitioning?.() ||
      p.zParticles.length > 0 ||
      p.squashT > 0 ||
      p.refuseHeadShakeMs > 0 ||
      p.retreatAnim !== null ||
      p.trickAnim !== null
    ) {
      return true;
    }
  }
  return false;
}

function pauseRenderLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function ensureAnimateRunning() {
  if (isRenderPaused() || rafId !== null) return;
  lastFrameTime = performance.now();
  lastRenderAt = 0;
  rafId = requestAnimationFrame(animate);
}

function flushPendingPointerEvent() {
  const event = pendingPointerEvent;
  if (!event) return;
  pendingPointerEvent = null;
  if (miniGame.open) return;

  const point = getCanvasPoint(event);
  lastCursor = point;

  if (activeDrag?.kind === 'snack' && snackState) {
    const bounds = getBounds();
    const minX = bounds.minX;
    const maxX = bounds.maxX + PET_DEFAULT_SIZE - CONFIG.snackSize;
    const minY = bounds.minY;
    const maxY = bounds.maxY + PET_DEFAULT_SIZE - CONFIG.snackSize;
    snackState.x = Math.min(maxX, Math.max(minX, point.x - (snackDragOffset?.dx || 0)));
    snackState.y = Math.min(maxY, Math.max(minY, point.y - (snackDragOffset?.dy || 0)));
    const snackCx = snackState.x + CONFIG.snackSize / 2;
    for (let i = 0; i < runtimePets.length; i += 1) {
      const p = runtimePets[i];
      if (p.current !== 'sleep') {
        p.facing = snackCx >= p.x + p.width / 2 ? 1 : -1;
      }
    }
    return;
  }

  if (gestureSession) {
    if (gestureSession.dragStarted && !gestureSession.localDrag) {
      GestureRecognizer.onMove(gestureSession, event.screenX, event.screenY);
    } else {
      const coalesced =
        typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : null;
      if (coalesced && coalesced.length > 0) {
        for (let i = 0; i < coalesced.length; i += 1) {
          if (!gestureSession) break;
          GestureRecognizer.onMove(gestureSession, coalesced[i].screenX, coalesced[i].screenY);
        }
      } else {
        GestureRecognizer.onMove(gestureSession, event.screenX, event.screenY);
      }
    }
    return;
  }

  const nextProactiveHover = isPointOverProactiveBubble(event.clientX, event.clientY);
  const nextActivityHover = isPointOverActivityBubble(event.clientX, event.clientY);
  const nextSnackHover = isPointOverSnack(point.x, point.y);
  if (
    nextProactiveHover !== proactiveHover ||
    nextActivityHover !== activityHover ||
    nextSnackHover !== snackHover
  ) {
    proactiveHover = nextProactiveHover;
    activityHover = nextActivityHover;
    snackHover = nextSnackHover;
    updateMouseCapture();
  }

  setHoverState(isPointOverPet(point.x, point.y));
}

function animate(nowMs) {
  rafId = null;
  if (isRenderPaused()) {
    return;
  }

  flushPendingPointerEvent();

  const targetIntervalMs = activeDrag !== null ? 0 : isAnyPetAnimating(nowMs) ? 1000 / 60 : 1000 / 30;
  if (targetIntervalMs > 0 && lastRenderAt > 0 && nowMs - lastRenderAt < targetIntervalMs - 4.5) {
    rafId = requestAnimationFrame(animate);
    return;
  }
  lastRenderAt = nowMs;

  const frameStartMs = performance.now();
  const wallNowMs = Date.now();
  const rawDt = nowMs - lastFrameTime;
  const dtMs = Math.min(CONFIG.maxDtMs, Math.max(0, rawDt));
  lastFrameTime = nowMs;

  if (!isWindowHidden) {
    updateSnackPhysics(dtMs);
    for (const pet of runtimePets) {
      updatePetStateMachine(pet, dtMs, nowMs);
      updatePetVisualDynamics(pet, dtMs);
    }
    updatePetSeparation(dtMs);
    updateMutualAttention(dtMs);
  }
  updateGlobalVisualDynamics(dtMs);

  for (let i = 0; i < runtimePets.length; i += 1) {
    const pet = runtimePets[i];
    if (pet.model) {
      syncPetModelParams(pet, pet.current, nowMs, wallNowMs, dtMs);
      pet.currentBobOffset = -Math.sin(pet.model.params.bobPhase) * pet.model.params.bobAmp;
    } else {
      const bobCfg = CONFIG.bob[pet.current] || CONFIG.bob.idle;
      const nearCompanion =
        pet.current === 'idle' && isPetNearCompanion(pet, CONFIG.banterRadiusPx);
      const bobFreqMult =
        pet.current === 'idle' || pet.current === 'sleep'
          ? (currentTimeInfo.bobFreqMult || 1) * (nearCompanion ? 0.75 : 1)
          : 1;
      pet.bobPhaseMs += dtMs * bobCfg.freq * bobFreqMult;
      pet.currentBobOffset = Math.sin(pet.bobPhaseMs) * bobCfg.amp;
    }
  }

  // Keep hover hit-testing accurate when not dragging (even under a stationary cursor)
  if (lastCursor !== null && !activeDrag && !gestureSession) {
    snackHover = isPointOverSnack(lastCursor.x, lastCursor.y);
    setHoverState(isPointOverPet(lastCursor.x, lastCursor.y));
  }

  ctx.clearRect(0, 0, cachedViewportW, cachedViewportH);
  diagDrawCallCount += 1;
  if (staticLayerHasContent) {
    ctx.drawImage(staticLayerCanvas, 0, 0, cachedViewportW, cachedViewportH);
    diagDrawCallCount += 1;
  }
  for (let i = 0; i < runtimePets.length; i += 1) {
    const pet = runtimePets[i];
    const drawY = pet.model ? pet.y : pet.y + pet.currentBobOffset;
    drawRobot(pet, pet.current, ctx, pet.x, drawY, pet.width, pet.height, {
      nowMs,
      wallNowMs,
      dtMs,
      skipModelUpdate: Boolean(pet.model),
    });
    diagDrawCallCount += 1;
  }
  drawSnack(ctx);
  if (snackState) diagDrawCallCount += 1;

  if (activeProactiveBubble && proactiveBubble.classList.contains('open')) {
    positionProactiveBubble();
  }
  if (activeBanterBubble && banterBubble.classList.contains('open')) {
    positionBanterBubble();
  }
  if (activeActivityBubble && activityBubble?.classList.contains('open')) {
    positionActivityBubble();
  }
  if (previewBubbleOpen && codingPreviewBubble) {
    positionCodingPreviewBubble({ force: false });
  }
  updateFocusRingVisual(wallNowMs);

  const frameCostMs = performance.now() - frameStartMs;
  diagFrameCount += 1;
  diagFrameTimeSumMs += frameCostMs;
  const diagElapsedMs = nowMs - diagLastReportAt;
  const reportIntervalMs = debugOverlayOpen ? 1000 : 10000;
  if (diagElapsedMs >= reportIntervalMs) {
    const elapsedSec = Math.max(0.001, diagElapsedMs / 1000);
    diagLastFps = Math.round((diagFrameCount / elapsedSec) * 10) / 10;
    diagLastFrameMs = Math.round((diagFrameTimeSumMs / Math.max(1, diagFrameCount)) * 100) / 100;
    diagLastDrawCallsPerSec = Math.round((diagDrawCallCount / elapsedSec) * 10) / 10;
    window.petAPI?.reportDiagMetrics?.({
      fps: diagLastFps,
      renderFrameMs: diagLastFrameMs,
      canvasDrawCallsPerSec: diagLastDrawCallsPerSec,
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      pets: runtimePets.map((p) => ({ name: p.name, state: p.current })),
    });
    if (debugOverlayOpen) {
      refreshDebugOverlay();
    }
    diagFrameCount = 0;
    diagDrawCallCount = 0;
    diagFrameTimeSumMs = 0;
    diagLastReportAt = nowMs;
  }

  if (!isRenderPaused()) {
    rafId = requestAnimationFrame(animate);
  }
}

resizeCanvas();
for (const pet of runtimePets) {
  states.idle.enter(pet);
}
window.addEventListener('resize', resizeCanvas);

function completePettingSuccess(pet = getActiveChatPet()) {
  if (!pet) return;
  const now = Date.now();
  recordInteraction(pet);
  pet.lastEngagedAt = now;
  window.AudioManager?.play('purr');
  pet.petHoldUntil = now + CONFIG.petHoldSquintMs;

  if (
    pet.interactions.pettingWindowStart === null ||
    now - pet.interactions.pettingWindowStart > CONFIG.petWindowMs
  ) {
    pet.interactions.pettingWindowStart = now;
    pet.interactions.pettingCountInWindow = 0;
  }

  pet.interactions.pettingCountInWindow += 1;
  pet.interactions.lastPettedAt = now;
  const limit = pet.traits.chill > 60 ? 8 : 5;

  let moodDelta = 0;
  if (pet.interactions.pettingCountInWindow === 1) {
    moodDelta = 2;
  } else if (pet.interactions.pettingCountInWindow <= limit) {
    moodDelta = 0.5;
  } else {
    moodDelta = 0;
    showTransientThought("Okay okay, that's enough", 'petting', pet);
  }

  pet.stats.mood = Math.min(100, Number((pet.stats.mood + moodDelta).toFixed(2)));
  pet.stats.energy = Math.max(0, Number((pet.stats.energy - 0.5).toFixed(2)));
  updateStatHeader();
  syncStateToMain(pet);
  triggerCompanionMicroReaction(pet, 'care');
}

function spawnSnack() {
  if (isWindowHidden || miniGame.open) return;
  const anchorPet = getActiveChatPet();
  if (!anchorPet) return;
  const { minX, maxX, minY, maxY } = getBounds(anchorPet.width, anchorPet.height);
  const angle = randomBetween(0, Math.PI * 2);
  const targetX = anchorPet.x + anchorPet.width / 2 - CONFIG.snackSize / 2 + Math.cos(angle) * 60;
  const targetY = anchorPet.y + anchorPet.height / 2 - CONFIG.snackSize / 2 + Math.sin(angle) * 60;

  snackState = {
    x: Math.round(Math.min(maxX + anchorPet.width - CONFIG.snackSize, Math.max(minX, targetX))),
    y: Math.round(Math.min(maxY + anchorPet.height - CONFIG.snackSize, Math.max(minY, targetY))),
    vy: 0,
    phase: 'ground',
    ageMs: 0,
    fadeElapsedMs: 0,
    bobPhase: 0,
    eatStartX: 0,
    eatStartY: 0,
  };
}

function getDistanceToPetBox(pet, cx, cy) {
  const clampedX = Math.min(pet.x + pet.width, Math.max(pet.x, cx));
  const clampedY = Math.min(pet.y + pet.height, Math.max(pet.y, cy));
  return Math.hypot(cx - clampedX, cy - clampedY);
}

function dropSnack() {
  if (!snackState) return;
  const centerX = snackState.x + CONFIG.snackSize / 2;
  const centerY = snackState.y + CONFIG.snackSize / 2;

  let closestPet = null;
  let closestDist = Infinity;
  for (const pet of runtimePets) {
    const d = getDistanceToPetBox(pet, centerX, centerY);
    if (d < closestDist) {
      closestDist = d;
      closestPet = pet;
    }
  }

  const feedRadius = closestPet?.model?.measure?.().dropRadius ?? CONFIG.snackFeedRadiusPx;
  if (closestPet && closestDist <= feedRadius) {
    recordInteraction(closestPet);
    closestPet.lastEngagedAt = Date.now();
    if (closestPet.stats.hunger < 20) {
      closestPet.refuseHeadShakeMs = 700;
      showTransientThought("I'm full.", 'snack', closestPet);
      snackState.phase = 'falling';
      snackState.ageMs = 0;
      snackState.vy = 0;
      return;
    }

    closestPet.facing = centerX >= closestPet.x + closestPet.width / 2 ? 1 : -1;
    snackState.phase = 'eating';
    snackState.eatStartX = snackState.x;
    snackState.eatStartY = snackState.y;
    closestPet.eatAnim = { active: true, phase: 'notice', elapsedMs: 0, chewed: false };
    setState(closestPet, 'eating');
    triggerCompanionMicroReaction(closestPet, 'care');
    return;
  }

  snackState.phase = 'falling';
  snackState.ageMs = 0;
  snackState.vy = 0;
}

function positionGameModal() {
  const visLeft = visibleBounds ? visibleBounds.left : 0;
  const visTop = visibleBounds ? visibleBounds.top : 0;
  const visRight = visibleBounds ? visibleBounds.right : window.innerWidth;
  const visBottom = visibleBounds ? visibleBounds.bottom : window.innerHeight;
  const w = 320;
  const h = 320;
  const left = Math.round(Math.max(visLeft + 4, (visLeft + visRight - w) / 2));
  const top = Math.round(Math.max(visTop + 4, (visTop + visBottom - h) / 2));
  gameModal.style.left = `${Math.min(Math.max(0, window.innerWidth - w), left)}px`;
  gameModal.style.top = `${Math.min(Math.max(0, window.innerHeight - h), top)}px`;
}

function updateGameHud() {
  gameScoreEl.textContent = `Score: ${miniGame.score}`;
  gameLivesEl.textContent = `Lives: ${miniGame.lives}`;
}

function spawnSpark() {
  const w = gameCanvas.width;
  const h = gameCanvas.height;
  const angle = randomBetween(0, Math.PI * 2);
  miniGame.sparkX = w / 2 + randomBetween(-16, 16);
  miniGame.sparkY = h / 2 + randomBetween(-16, 16);
  miniGame.speed = 120 * Math.pow(1.05, miniGame.score);
  miniGame.sparkVx = Math.cos(angle) * miniGame.speed;
  miniGame.sparkVy = Math.sin(angle) * miniGame.speed;
}

function drawGameCanvas() {
  const w = gameCanvas.width;
  const h = gameCanvas.height;
  gameCtx.clearRect(0, 0, w, h);

  // Subtle cozy grid
  gameCtx.strokeStyle = 'rgba(217, 161, 108, 0.14)';
  gameCtx.lineWidth = 1;
  for (let gx = 0; gx < w; gx += 32) {
    gameCtx.beginPath();
    gameCtx.moveTo(gx, 0);
    gameCtx.lineTo(gx, h);
    gameCtx.stroke();
  }
  for (let gy = 0; gy < h; gy += 32) {
    gameCtx.beginPath();
    gameCtx.moveTo(0, gy);
    gameCtx.lineTo(w, gy);
    gameCtx.stroke();
  }

  // Mini corner robot watching
  const gamePet = getPetRuntimeById(miniGame.targetPetId) || getActiveChatPet();
  if (gamePet) {
    const targetH = 54;
    const previewScale = targetH / gamePet.height;
    gameCtx.save();
    gameCtx.translate(16, h - targetH - 6);
    gameCtx.scale(previewScale, previewScale);
    drawRobot(gamePet, 'look', gameCtx, 0, 0, gamePet.width, gamePet.height, {
      drawWorldOverlays: false,
    });
    gameCtx.restore();
  }

  if (miniGame.running) {
    const dynColors = getDynamicColors(gamePet);
    gameCtx.save();
    gameCtx.globalAlpha = 0.3;
    gameCtx.fillStyle = dynColors.hoverAccent;
    gameCtx.beginPath();
    gameCtx.arc(miniGame.sparkX, miniGame.sparkY, 13, 0, Math.PI * 2);
    gameCtx.fill();

    gameCtx.globalAlpha = 1;
    gameCtx.fillStyle = '#ffd466';
    gameCtx.beginPath();
    gameCtx.arc(miniGame.sparkX, miniGame.sparkY, 7, 0, Math.PI * 2);
    gameCtx.fill();

    gameCtx.fillStyle = '#ffffff';
    gameCtx.fillRect(miniGame.sparkX - 2, miniGame.sparkY - 2, 4, 4);
    gameCtx.restore();
  }
}

function endMiniGame() {
  miniGame.running = false;
  miniGame.ended = true;
  if (miniGame.rafId !== null) {
    cancelAnimationFrame(miniGame.rafId);
    miniGame.rafId = null;
  }

  const pet = getPetRuntimeById(miniGame.targetPetId) || getActiveChatPet();
  const score = miniGame.score;
  const isBest = pet ? score > (pet.interactions.miniGameBest || 0) : false;
  if (pet) {
    if (isBest) {
      pet.interactions.miniGameBest = score;
    }
    pet.interactions.lastMiniGameAt = Date.now();
  }

  let moodGain = 2;
  let energyLoss = 3;
  let quip = '...maybe slower next time.';
  if (score >= 8) {
    moodGain = 15;
    energyLoss = 5;
    quip = "Not bad. You're quick.";
  } else if (score >= 3) {
    moodGain = 8;
    energyLoss = 3;
    quip = "Fun. Let's do it again.";
  }

  if (pet) {
    pet.stats.mood = Math.min(100, Number((pet.stats.mood + moodGain).toFixed(2)));
    pet.stats.energy = Math.max(0, Number((pet.stats.energy - energyLoss).toFixed(2)));
    updateStatHeader();
    syncStateToMain(pet);
  }

  gameOverlayTitle.textContent = `Score: ${score}`;
  gameOverlaySub.textContent = `${quip} (Best: ${pet?.interactions?.miniGameBest || 0})`;
  gameStartBtn.textContent = 'Play again';
  gameOverlay.classList.remove('hidden');
  drawGameCanvas();
  miniGame.pendingQuip = quip;
}

function stepMiniGame(nowMs) {
  if (!miniGame.open || !miniGame.running) return;
  const dtSec = Math.min(0.05, Math.max(0, (nowMs - miniGame.lastTickMs) / 1000));
  miniGame.lastTickMs = nowMs;

  miniGame.sparkX += miniGame.sparkVx * dtSec;
  miniGame.sparkY += miniGame.sparkVy * dtSec;

  const w = gameCanvas.width;
  const h = gameCanvas.height;
  if (miniGame.sparkX < 0 || miniGame.sparkX > w || miniGame.sparkY < 0 || miniGame.sparkY > h) {
    miniGame.lives -= 1;
    window.AudioManager?.play('game_miss');
    const gpMiss = getPetRuntimeById(miniGame.targetPetId);
    if (gpMiss) gpMiss.gameFlickerUntil = Date.now() + 260;
    updateGameHud();
    if (miniGame.lives <= 0) {
      endMiniGame();
      return;
    }
    spawnSpark();
  }

  drawGameCanvas();
  miniGame.rafId = requestAnimationFrame(stepMiniGame);
}

function startMiniGamePlay() {
  miniGame.score = 0;
  miniGame.lives = 3;
  miniGame.running = true;
  miniGame.ended = false;
  miniGame.pendingQuip = null;
  updateGameHud();
  gameOverlay.classList.add('hidden');
  spawnSpark();
  miniGame.lastTickMs = performance.now();
  miniGame.rafId = requestAnimationFrame(stepMiniGame);
}

async function openMiniGame(targetPet = getActiveChatPet()) {
  if (miniGame.open) return;
  const pet = targetPet || getActiveChatPet();
  if (!pet) return;
  if (chatOpen) {
    await closeChat();
  }
  queuedProactiveEvent = null;
  dismissProactiveBubble({ outcomeDismissed: false, immediate: true });

  miniGame.open = true;
  miniGame.targetPetId = pet.id;
  miniGame.running = false;
  miniGame.ended = false;
  miniGame.score = 0;
  miniGame.lives = 3;
  miniGame.pendingQuip = null;

  updateGameHud();
  gameOverlayTitle.textContent = 'Catch the spark';
  gameOverlaySub.textContent = `Best: ${pet.interactions.miniGameBest || 0}`;
  gameStartBtn.textContent = 'Start';
  gameOverlay.classList.remove('hidden');

  uiTransitionUntil = performance.now() + 260;
  window.petAPI.setMouseCapture(true);
  const chatModePromise = window.petAPI.setChatMode(true);
  positionGameModal();
  gameModal.classList.add('open');
  drawGameCanvas();
  await chatModePromise;
}

async function closeMiniGame() {
  if (!miniGame.open) return;
  const pet = getPetRuntimeById(miniGame.targetPetId) || getActiveChatPet();
  miniGame.open = false;
  miniGame.running = false;
  if (miniGame.rafId !== null) {
    cancelAnimationFrame(miniGame.rafId);
    miniGame.rafId = null;
  }

  const quip = miniGame.ended ? miniGame.pendingQuip : null;
  miniGame.ended = false;
  miniGame.pendingQuip = null;
  miniGame.targetPetId = null;
  uiTransitionUntil = performance.now() + 200;
  gameModal.classList.remove('open');

  if (pet) {
    recordInteraction(pet);
    setState(pet, 'idle');
  }
  updateMouseCapture();
  await window.petAPI.setChatMode(false);

  if (quip && pet) {
    showTransientThought(quip, 'minigame', pet);
  }
}

const GestureRecognizer = {
  createSession(targetPetId, startScreenX, startScreenY, startCanvasX, startCanvasY, now = Date.now()) {
    const pet = getPetRuntimeById(targetPetId) || getActiveChatPet();
    return {
      targetPetId,
      startTime: now,
      startScreenX,
      startScreenY,
      prevScreenX: startScreenX,
      startCanvasX,
      startCanvasY,
      startPetX: pet ? pet.x : 0,
      startPetY: pet ? pet.y : 0,
      localDrag: runtimePets.length > 1,
      maxDistPx: 0,
      strokeReversals: 0,
      lastDirX: 0,
      locked: null,
      dragStarted: false,
    };
  },

  onMove(gs, screenX, screenY) {
    const pet = getPetRuntimeById(gs.targetPetId) || getActiveChatPet();
    if (!pet) return 'ignore';

    const dist = Math.hypot(screenX - gs.startScreenX, screenY - gs.startScreenY);
    gs.maxDistPx = Math.max(gs.maxDistPx, dist);

    const dx = screenX - gs.prevScreenX;
    const canSampleReversal = !(gs.dragStarted && !gs.localDrag && gs.locked === 'drag');
    if (canSampleReversal && Math.abs(dx) >= 2) {
      const dirX = Math.sign(dx);
      const revThreshold = gs.dragStarted && !gs.localDrag ? 10 : 4;
      if (gs.lastDirX !== 0 && dirX !== gs.lastDirX && Math.abs(dx) > revThreshold) {
        gs.strokeReversals += 1;
      }
      gs.lastDirX = dirX;
      gs.prevScreenX = screenX;

      if (gs.locked === 'pet') {
        pet.petRockTarget = dirX * 0.14;
        pet.petAntennaPhase += 0.9;
      }
    }

    if (
      (gs.maxDistPx > CONFIG.petMaxDragDistPx || (gs.maxDistPx > 24 && gs.strokeReversals < 2)) &&
      gs.locked !== 'pet'
    ) {
      gs.locked = 'drag';
    } else if (
      gs.strokeReversals >= 3 &&
      gs.maxDistPx <= CONFIG.petMaxDragDistPx &&
      gs.locked !== 'drag'
    ) {
      if (gs.locked !== 'pet') {
        gs.locked = 'pet';
        if (gs.dragStarted) {
          if (gs.localDrag) {
            pet.x = gs.startPetX;
            pet.y = gs.startPetY;
            clampPetToBounds(pet);
          } else {
            window.petAPI.dragCancel();
          }
          gs.dragStarted = false;
        }
        activeDrag = null;
        document.body.classList.remove('pet-grabbing');
        setState(pet, 'petted');
      }
      return 'pet';
    }

    if (gs.locked !== 'pet' && dist >= CONFIG.dragThresholdPx) {
      if (!gs.dragStarted) {
        gs.dragStarted = true;
        activeDrag = { kind: 'pet', petId: pet.id };
        document.body.classList.add('pet-grabbing');
        pet.hover = false;
        document.body.classList.remove('pet-hover');
        setState(pet, 'carried');
        if (!gs.localDrag) {
          window.petAPI.dragStart({
            petId: pet.id,
            screenX: gs.startScreenX,
            screenY: gs.startScreenY,
            petRect: { x: pet.x, y: pet.y, width: pet.width, height: pet.height },
          });
        }
      }
      if (gs.dragStarted) {
        const instVx = Math.max(-900, Math.min(900, dx * 45));
        pet.dragVelX = (pet.dragVelX || 0) * 0.65 + instVx * 0.35;
      }
      if (gs.localDrag) {
        pet.x = gs.startPetX + (screenX - gs.startScreenX);
        pet.y = gs.startPetY + (screenY - gs.startScreenY);
        clampPetToBounds(pet);
        if (chatOpen && activeChatPetId === pet.id) {
          positionChatBubble();
        }
      } else {
        window.petAPI.dragMove({ screenX, screenY });
      }
      return 'drag';
    }

    return 'pending';
  },

  classifyEnd(gs, now = Date.now()) {
    const dur = now - gs.startTime;
    if (gs.maxDistPx < CONFIG.clickMaxDistPx && dur < CONFIG.clickMaxMs && gs.locked === null) {
      const isDouble =
        lastClickTime !== null &&
        lastClickPetId === gs.targetPetId &&
        now - lastClickTime <= CONFIG.doubleClickMaxMs &&
        Math.hypot(gs.startCanvasX - lastClickPos.x, gs.startCanvasY - lastClickPos.y) <=
          CONFIG.doubleClickMaxDistPx;

      if (isDouble) {
        if (pendingSingleClickTimer !== null) {
          clearTimeout(pendingSingleClickTimer);
          pendingSingleClickTimer = null;
        }
        lastClickTime = null;
        lastClickPos = null;
        lastClickPetId = null;
        return 'double_click';
      }

      lastClickTime = now;
      lastClickPos = { x: gs.startCanvasX, y: gs.startCanvasY };
      lastClickPetId = gs.targetPetId;
      return 'single_click';
    }

    if (
      gs.locked === 'pet' ||
      (gs.strokeReversals >= 3 &&
        dur >= CONFIG.petMinMs &&
        dur <= CONFIG.petMaxMs &&
        gs.maxDistPx <= CONFIG.petMaxDragDistPx)
    ) {
      return dur >= CONFIG.petMinMs && dur <= CONFIG.petMaxMs ? 'pet' : 'ignore';
    }

    if (gs.maxDistPx >= CONFIG.dragThresholdPx || gs.dragStarted) {
      return 'drag';
    }

    return 'ignore';
  },
};

function finalizeGestureOnMouseUp(triggerClick = true) {
  if (activeDrag?.kind === 'snack') {
    activeDrag = null;
    snackDragOffset = null;
    document.body.classList.remove('pet-grabbing');
    dropSnack();
    updateMouseCapture();
    return;
  }

  if (!gestureSession) return;
  const gs = gestureSession;
  const pet = getPetRuntimeById(gs.targetPetId) || getActiveChatPet();
  gestureSession = null;
  activeDrag = null;
  document.body.classList.remove('pet-grabbing');

  const gesture = triggerClick ? GestureRecognizer.classifyEnd(gs) : gs.dragStarted ? 'drag' : 'ignore';

  if (gesture === 'double_click') {
    openMiniGame(pet);
    return;
  }

  if (gesture === 'single_click') {
    if (pendingSingleClickTimer !== null) {
      clearTimeout(pendingSingleClickTimer);
    }
    pendingSingleClickTimer = setTimeout(() => {
      pendingSingleClickTimer = null;
      onPetClicked(pet);
    }, CONFIG.singleClickDelayMs);
    return;
  }

  if (gesture === 'pet') {
    completePettingSuccess(pet);
    return;
  }

  if (gesture === 'drag') {
    if (!gs.localDrag) {
      window.petAPI.dragEnd({ petId: pet?.id });
    }
    if (pet) {
      recordInteraction(pet);
      pet.lastEngagedAt = Date.now();
      pet.stats.mood = Math.min(100, pet.stats.mood + 2);
      if (triggerClick) pet.squashT = 1;
      updateStatHeader();
      setState(pet, chatOpen && activeChatPetId === pet.id ? 'chat' : 'idle');
      if (gs.localDrag) {
        syncStateToMain(pet);
      }
    }

    if (pendingFullscreenDim) {
      pendingFullscreenDim = false;
      applyAwarenessState(currentAwareness, longFocusActive);
    }

    const hoveredPetId = lastCursor ? isPointOverPet(lastCursor.x, lastCursor.y) : null;
    for (const p of runtimePets) {
      p.hover = p.id === hoveredPetId;
    }
    document.body.classList.toggle('pet-hover', Boolean(hoveredPetId));
    updateMouseCapture();
    return;
  }

  if (pet && pet.current === 'petted') {
    setState(pet, chatOpen && activeChatPetId === pet.id ? 'chat' : 'idle');
  }
}

// Listen on document so drag/petting continues smoothly even if cursor temporarily outruns the moving window.
// Throttled to one sample per rAF; coalesced events preserve smooth petting stroke reversals.
document.addEventListener('pointermove', (event) => {
  if (miniGame.open || anyCodingModalOpen()) return;
  pendingPointerEvent = event;
});

document.addEventListener('mouseup', () => {
  if (miniGame.open || anyCodingModalOpen()) return;
  finalizeGestureOnMouseUp(true);
});

document.addEventListener('mouseleave', () => {
  if (activeDrag || gestureSession) return;
  lastCursor = null;
  proactiveHover = false;
  snackHover = false;
  if (!chatOpen && !miniGame.open && !anyCodingModalOpen() && !previewBubbleOpen) {
    setHoverState(null);
    updateMouseCapture();
  } else {
    for (const p of runtimePets) p.hover = false;
    document.body.classList.remove('pet-hover');
  }
});

window.addEventListener('blur', () => {
  if (activeDrag || gestureSession) {
    finalizeGestureOnMouseUp(false);
  }
  lastCursor = null;
  proactiveHover = false;
  snackHover = false;
  if (!chatOpen && !miniGame.open && !anyCodingModalOpen() && !previewBubbleOpen) {
    setHoverState(null);
    updateMouseCapture();
  } else {
    // Alt-tabbing out while chat is open keeps the bubble open without stealing focus back
    for (const p of runtimePets) p.hover = false;
    document.body.classList.remove('pet-hover');
  }
});

document.addEventListener('mousedown', (event) => {
  if (codingSettingsOpen) {
    if (!codingSettingsModal?.contains(event.target)) closeCodingSettingsModal();
    return;
  }
  if (journalPanelOpen) {
    if (!journalPanelModal?.contains(event.target)) closeJournalPanel();
    return;
  }
  if (cheatsheetOpen) {
    if (!cheatsheetModal?.contains(event.target)) closeCheatsheetModal();
    return;
  }
  if (commandPadOpen) {
    if (!commandPadModal?.contains(event.target)) closeCommandPadModal();
    return;
  }
  if (promptLibraryOpen) {
    if (!promptLibraryModal?.contains(event.target)) closePromptLibraryModal();
    return;
  }
  if (previewBubbleOpen) {
    if (!codingPreviewBubble?.contains(event.target)) cancelCodingPreviewUi();
    return;
  }
  if (miniGame.open) {
    if (!gameModal.contains(event.target)) {
      closeMiniGame();
    }
    return;
  }
  if (activeProactiveBubble && !proactiveBubble.contains(event.target)) {
    dismissProactiveBubble({ outcomeDismissed: false });
  }
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || miniGame.open) return;
  const point = getCanvasPoint(event);
  if (isPointOverSnack(point.x, point.y) || isPointOverPet(point.x, point.y)) {
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events without active pointerId
    }
  }
});

canvas.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || miniGame.open) return;

  const point = getCanvasPoint(event);
  if (activeDrag === null && isPointOverSnack(point.x, point.y)) {
    activeDrag = { kind: 'snack' };
    snackState.phase = 'carried';
    snackState.ageMs = 0;
    snackState.fadeElapsedMs = 0;
    snackDragOffset = { dx: point.x - snackState.x, dy: point.y - snackState.y };
    document.body.classList.add('pet-grabbing');
    updateMouseCapture();
    return;
  }

  const hitPetId = isPointOverPet(point.x, point.y);
  if (activeDrag === null && hitPetId) {
    gestureSession = GestureRecognizer.createSession(
      hitPetId,
      event.screenX,
      event.screenY,
      point.x,
      point.y
    );
    return;
  }

  if (chatOpen) {
    closeChat();
  }
});

canvas.addEventListener('contextmenu', (event) => {
  const point = getCanvasPoint(event);
  const hitPetId = isPointOverPet(point.x, point.y);
  if (!hitPetId) return;
  event.preventDefault();
  window.petAPI.showContextMenu(hitPetId);
});

chatBubble.addEventListener('mousedown', (event) => {
  event.stopPropagation();
});

// Isolate mini-game modal completely from GestureRecognizer
for (const evtName of ['mousedown', 'mouseup', 'click']) {
  gameModal.addEventListener(evtName, (event) => {
    event.stopPropagation();
  });
}

gameCloseBtn.addEventListener('click', () => {
  closeMiniGame();
});

gameStartBtn.addEventListener('click', () => {
  startMiniGamePlay();
});

gameCanvas.addEventListener('mousedown', (event) => {
  if (!miniGame.running || event.button !== 0) return;
  const rect = gameCanvas.getBoundingClientRect();
  const gx = ((event.clientX - rect.left) * gameCanvas.width) / rect.width;
  const gy = ((event.clientY - rect.top) * gameCanvas.height) / rect.height;
  if (Math.hypot(gx - miniGame.sparkX, gy - miniGame.sparkY) <= 18) {
    miniGame.score += 1;
    window.AudioManager?.play('game_catch');
    const gpCatch = getPetRuntimeById(miniGame.targetPetId);
    if (gpCatch) gpCatch.gameFlashUntil = Date.now() + 220;
    updateGameHud();
    spawnSpark();
  }
});

proactiveBubble.addEventListener('mousedown', (event) => {
  event.stopPropagation();
});

proactiveBubble.addEventListener('mouseenter', () => {
  proactiveHover = true;
  pauseProactiveTimer();
  updateMouseCapture();
});

proactiveBubble.addEventListener('mouseleave', () => {
  proactiveHover = false;
  resumeProactiveTimer();
  updateMouseCapture();
});

proactiveCloseBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  dismissProactiveBubble({ outcomeDismissed: true });
});

proactiveBubble.addEventListener('click', async (event) => {
  event.stopPropagation();
  if (!activeProactiveBubble) return;
  const bubbleText = activeProactiveBubble.text;
  const bubblePet = getPetRuntimeById(activeProactiveBubble.petId) || getActiveChatPet();
  dismissProactiveBubble({ outcomeDismissed: false, immediate: true });

  await openChat(bubblePet);
  if (bubbleText && bubblePet) {
    pushRecentMessage(bubblePet, 'pet', bubbleText);
    appendMessageElement('pet', bubbleText);
    syncStateToMain(bubblePet);
  }
});

chatCloseBtn.addEventListener('click', () => {
  closeChat();
});

chatExpandBtn?.addEventListener('click', (event) => {
  event.stopPropagation();
  setChatExpanded(!chatExpanded);
  chatInput.focus({ preventScroll: true });
});

chatSwapBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  const other = getCompanionPet(getActiveChatPet());
  if (other) {
    return openChat(other);
  }
  return undefined;
});

chatSendBtn.addEventListener('click', () => {
  if (isAwaitingReply && (activeAbortController || activeMainRequestId)) {
    stopTypewriter();
  }
});

chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  handleChatSubmit(chatInput.value);
});

chatInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.stopPropagation();
  }
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && previewBubbleOpen) {
    event.preventDefault();
    cancelCodingPreviewUi();
    return;
  }
  if (event.key === 'Escape' && cheatsheetOpen) {
    event.preventDefault();
    closeCheatsheetModal();
    return;
  }
  if (event.key === 'Escape' && commandPadOpen) {
    event.preventDefault();
    if (commandPadFormEl?.classList.contains('open')) {
      closeCommandPadForm();
    } else {
      closeCommandPadModal();
    }
    return;
  }
  if (event.key === 'Escape' && promptLibraryOpen) {
    event.preventDefault();
    closePromptLibraryModal();
    return;
  }
  if (event.key === 'Escape' && journalPanelOpen) {
    event.preventDefault();
    closeJournalPanel();
    return;
  }
  if (event.key === 'Escape' && codingSettingsOpen) {
    event.preventDefault();
    closeCodingSettingsModal();
    return;
  }
  if (event.key === 'Escape' && miniGame.open) {
    event.preventDefault();
    closeMiniGame();
    return;
  }
  if (event.key === 'Escape' && chatOpen) {
    event.preventDefault();
    if (chatMode === 'duck' || chatMode === 'promptReview' || chatMode === 'explain') {
      exitSpecialChatMode();
      return;
    }
    if (!chatInput.value.trim()) {
      closeChat();
    }
  }
});

  document.addEventListener(
  'mousedown',
  () => {
    window.AudioManager?.init();
  },
  { once: true }
);

document.addEventListener(
  'keydown',
  () => {
    window.AudioManager?.init();
  },
  { once: true }
);

if (IS_DEV) {
  window.__pet = {
    getPets: () => runtimePets,
    getActiveChatPet,
    setState: (name, petId) => setState(getPetRuntimeById(petId) || getActiveChatPet(), name),
    states,
    openChat,
    closeChat,
    getStats: (petId) => ({ ...(getPetRuntimeById(petId) || getActiveChatPet())?.stats }),
    getFacts: (petId) => ({ ...(getPetRuntimeById(petId) || getActiveChatPet())?.facts }),
    getSettings: () => ({ ...petSettings }),
    getTraits: (petId) => ({ ...(getPetRuntimeById(petId) || getActiveChatPet())?.traits }),
    getTimeInfo: () => ({ ...currentTimeInfo }),
    getInteractions: (petId) => ({
      ...(getPetRuntimeById(petId) || getActiveChatPet())?.interactions,
    }),
    spawnSnack,
    openMiniGame,
    closeMiniGame,
  };

  window.__petAI = {
    async testReply(text = 'Hey! How are you feeling right now?') {
      if (!chatOpen) {
        await openChat();
      }
      return handleChatSubmit(text);
    },
  };

  window.__petProactive = {
    getStatus: () => window.petAPI.getProactiveStatus(getDndState()),
    async force(eventId, petId = null) {
      const res = await window.petAPI.forceProactive({
        eventId,
        petId: petId || activeChatPetId,
        dndState: getDndState(),
        fromChatCommand: false,
      });
      if (res?.ok && res.banterEvent) {
        await triggerBanterSequence(res.banterEvent);
      } else if (res?.ok && res.proactiveEvent) {
        await triggerProactiveBubble(res.proactiveEvent);
      }
      return res;
    },
  };
}

function hydratePetsFromState(state, { elapsedMs = 0, isReset = false } = {}) {
  const savedPets = Array.isArray(state.pets) && state.pets.length > 0 ? state.pets : [state];
  const existingById = new Map(runtimePets.map((p) => [p.id, p]));
  const nextRuntime = [];

  for (let i = 0; i < savedPets.length; i += 1) {
    const saved = savedPets[i];
    const existing = saved.id ? existingById.get(saved.id) : null;
    if (existing) {
      existing.name = saved.name || existing.name;
      existing.baseHue = typeof saved.baseHue === 'number' ? saved.baseHue : existing.baseHue;
      if (saved.stats) existing.stats = { ...existing.stats, ...saved.stats };
      if (saved.traits) {
        existing.traits = { ...existing.traits, ...saved.traits };
        if (!isReset) {
          existing.currentEyeHue = getTargetEyeHue(existing.traits, existing.baseHue);
        }
      }
      if (saved.facts) {
        existing.facts = {
          userName: saved.facts.userName || null,
          likes: Array.isArray(saved.facts.likes) ? [...saved.facts.likes] : [],
          notes: Array.isArray(saved.facts.notes) ? [...saved.facts.notes] : [],
        };
      }
      if (saved.interactions && typeof saved.interactions === 'object') {
        existing.interactions = { ...existing.interactions, ...saved.interactions };
      }
      if (typeof saved.lastWakeAt === 'number' || saved.lastWakeAt === null) {
        existing.lastWakeAt = saved.lastWakeAt;
      }
      existing.lastInteractionAt = saved.lastInteractionAt || existing.lastInteractionAt;
      existing.lastEngagedAt = saved.lastEngagedAt || existing.lastInteractionAt;
      if (!isReset) {
        existing.sessionAbsenceMs = Math.max(0, Number(elapsedMs) || 0);
        if (Array.isArray(saved.recentMessages)) {
          existing.recentMessages = saved.recentMessages
            .map((m) => ({
              role: m.role,
              content: m.content ?? m.text,
              ts: m.ts || Date.now(),
            }))
            .filter((m) => m.content);
        }
      }
      nextRuntime.push(existing);
    } else {
      const created = createRuntimePet(saved, i);
      if (!isReset) {
        created.sessionAbsenceMs = Math.max(0, Number(elapsedMs) || 0);
        created.currentEyeHue = getTargetEyeHue(created.traits, created.baseHue);
      }
      states.idle.enter(created);
      nextRuntime.push(created);
    }
  }

  runtimePets.length = 0;
  runtimePets.push(...nextRuntime);

  if (state.activeChatPetId && getPetRuntimeById(state.activeChatPetId)) {
    activeChatPetId = state.activeChatPetId;
  } else if (!getPetRuntimeById(activeChatPetId) && runtimePets[0]) {
    activeChatPetId = runtimePets[0].id;
  }

  if (runtimePets.length < 2) {
    mutualProximityMs = 0;
    banterSequenceGen += 1;
    dismissBanterBubble({ immediate: true });
  }
  if (miniGame.open && miniGame.targetPetId && !getPetRuntimeById(miniGame.targetPetId)) {
    closeMiniGame();
  }
}

window.petAPI.onState(({ state, elapsedMs, isReset, visibleBounds: nextBounds, timeInfo, awareness, longFocus }) => {
  if (!state) return;
  if (timeInfo) {
    currentTimeInfo = timeInfo;
    if (!isReset) {
      currentEyeBrightness = timeInfo.brightnessMult || 1;
    }
  }
  if (awareness) {
    applyAwarenessState(awareness, longFocus);
  }
  if (state.settings) {
    petSettings = { ...petSettings, ...state.settings };
    document.body.classList.toggle('reduced-motion', Boolean(petSettings.reducedMotion));
    window.AudioManager?.setMuted(Boolean(petSettings.muted));
    if (typeof petSettings.volume === 'number') {
      window.AudioManager?.setVolume?.(petSettings.volume);
      const volSlider = document.getElementById('volume-slider');
      if (volSlider) volSlider.value = String(Math.round(petSettings.volume * 100));
    }
  }

  hydratePetsFromState(state, { elapsedMs, isReset });

  for (const pet of runtimePets) {
    if (
      currentTimeInfo.period === 'late_night' &&
      pet.lastWakeAt !== null &&
      Date.now() - pet.lastWakeAt <= CONFIG.lateNightWakeMs
    ) {
      pet.lateNightWokenActive = true;
    }
  }

  if (nextBounds) {
    visibleBounds = nextBounds;
  }
  resizeCanvas();

  if (!isReset) {
    renderChatHistoryForPet(getActiveChatPet());
  }

  updateStatHeader();
});

window.petAPI.onOpenChat((petId) => {
  if (miniGame.open) return;
  openChat(getPetRuntimeById(petId) || getActiveChatPet());
});

window.petAPI.onSpawnSnack(() => {
  spawnSnack();
});

window.petAPI.onSettings((settings) => {
  if (settings) {
    petSettings = { ...petSettings, ...settings };
    document.body.classList.toggle('reduced-motion', Boolean(petSettings.reducedMotion));
    window.AudioManager?.setMuted(Boolean(petSettings.muted));
    if (typeof petSettings.volume === 'number') {
      window.AudioManager?.setVolume?.(petSettings.volume);
      const volSlider = document.getElementById('volume-slider');
      if (volSlider) volSlider.value = String(Math.round(petSettings.volume * 100));
    }
    if (petSettings.proactiveEnabled === false) {
      queuedProactiveEvent = null;
      dismissProactiveBubble({ outcomeDismissed: false, immediate: true });
    }
    if (petSettings.avoidTextCaret === false) {
      activeCaretZone = null;
      for (const p of runtimePets) {
        p.retreatAnim = null;
      }
    }
    if (petSettings.awarenessEnabled === false) {
      applyAwarenessState(
        {
          activeApp: null,
          activeTitle: null,
          isFullscreen: null,
          isMeeting: false,
          isIdle: false,
          confidence: 'none',
        },
        false
      );
    }
  }
});

window.petAPI.onAwareness((payload) => {
  if (payload?.awareness) {
    applyAwarenessState(payload.awareness, payload.longFocus);
  }
});

window.petAPI.onMeetingEnded(() => {
  meetingGroggyUntil = Date.now() + CONFIG.meetingGroggyMs;
});

window.petAPI?.onCaretZone?.((zone) => {
  if (petSettings.avoidTextCaret === false || !zone || zone.source === 'cursor') {
    activeCaretZone = null;
    return;
  }
  activeCaretZone = zone;
});

window.petAPI.onTerritoryBounds((bounds) => {
  if (!bounds) return;
  visibleBounds = bounds;
  for (const pet of runtimePets) {
    clampPetToBounds(pet);
  }
  if (chatOpen) {
    positionChatBubble();
  }
  if (activeProactiveBubble) {
    positionProactiveBubble({ force: true });
  }
  if (activeBanterBubble) {
    positionBanterBubble({ force: true });
  }
  if (miniGame.open) {
    positionGameModal();
  }
});

window.petAPI.onVisibility((visible) => {
  isWindowHidden = !visible;
  if (isWindowHidden) {
    banterSequenceGen += 1;
    lastCursor = null;
    for (const pet of runtimePets) pet.hover = false;
    proactiveHover = false;
    snackHover = false;
    document.body.classList.remove('pet-hover');
    dismissProactiveBubble({ outcomeDismissed: false, immediate: true });
    dismissBanterBubble({ immediate: true });
    if (miniGame.open) {
      closeMiniGame();
    }
    if (chatOpen) {
      closeChat();
    }
    pauseRenderLoop();
    return;
  }

  ensureAnimateRunning();

  // Mini-return from tray: brief re-orient without triggering 2h+ welcome-back
  for (const pet of runtimePets) {
    recordInteraction(pet);
    pet.facing = pet.x < window.innerWidth / 2 ? 1 : -1;
    setState(pet, 'look');
  }
  updateStatHeader();
});

// Slow in-session decay tick (once per 60s) synced from main's pure applyDecay
setInterval(async () => {
  const result = await window.petAPI.applySessionTick({
    elapsedMs: CONFIG.sessionTickMs,
    ...getDndState(),
  });
  if (Array.isArray(result?.pets)) {
    for (const updated of result.pets) {
      const pet = getPetRuntimeById(updated.id);
      if (!pet) continue;
      if (updated.stats) pet.stats = { ...pet.stats, ...updated.stats };
      if (updated.traits) pet.traits = { ...pet.traits, ...updated.traits };
    }
    updateStatHeader();
  } else {
    const activePet = getActiveChatPet();
    if (activePet && result?.stats) {
      activePet.stats = { ...activePet.stats, ...result.stats };
      updateStatHeader();
    }
    if (activePet && result?.traits) {
      activePet.traits = { ...activePet.traits, ...result.traits };
    }
  }
  if (result?.timeInfo) {
    currentTimeInfo = result.timeInfo;
  }
  if (result?.awareness) {
    applyAwarenessState(result.awareness, result.longFocus);
  }
  if (result?.proactiveEvent) {
    triggerProactiveBubble(result.proactiveEvent);
  }
  if (result?.banterEvent) {
    triggerBanterSequence(result.banterEvent);
  }
  if (result?.codingFocusState) {
    focusUiState = { ...focusUiState, ...result.codingFocusState };
  }
}, CONFIG.sessionTickMs);

updateStatHeader();
window.petAPI?.onToggleDebugOverlay?.(() => toggleDebugOverlay());
document.addEventListener('visibilitychange', () => {
  if (isRenderPaused()) {
    pauseRenderLoop();
  } else {
    ensureAnimateRunning();
  }
});
ensureAnimateRunning();
window.petAPI?.onSetSleep?.((payload) => {
  const targetPet = getPetRuntimeById(payload?.petId) || getActiveChatPet();
  if (!targetPet) return;
  if (payload?.sleep) {
    targetPet.manualSleep = true;
    if (chatOpen && activeChatPetId === targetPet.id) {
      closeChat();
    }
    setState(targetPet, 'sleep');
  } else {
    targetPet.manualSleep = false;
    recordInteraction(targetPet);
    setState(targetPet, 'idle');
  }
});
document.addEventListener('pointerdown', () => {
  window.AudioManager?.unlock?.();
}, { once: true });
document.addEventListener('keydown', () => {
  window.AudioManager?.unlock?.();
}, { once: true });
const volumeSlider = document.getElementById('volume-slider');
if (volumeSlider) {
  volumeSlider.addEventListener('input', () => {
    const nextVol = Math.max(0, Math.min(1, Number(volumeSlider.value) / 100));
    petSettings.volume = nextVol;
    window.AudioManager?.unlock?.();
    window.AudioManager?.setVolume?.(nextVol);
    window.petAPI.saveState({ settings: { volume: nextVol } });
  });
}

const activityBubble = document.getElementById('activity-bubble');
const activityTextEl = document.getElementById('activity-text');
const activityCloseBtn = document.getElementById('activity-close');
const activityWhyBtn = document.getElementById('activity-why-btn');
const activityWhyTextEl = document.getElementById('activity-why-text');
const activityTail = document.getElementById('activity-tail');
let activeActivityBubble = null;
let activityHover = false;

function positionActivityBubble({ force = false } = {}) {
  if (!activeActivityBubble || !activityBubble) return;
  const targetPet = getPetRuntimeById(activeActivityBubble.petId) || getActiveChatPet();
  if (!targetPet) return;
  const anchorKey = `${Math.round(targetPet.x)}|${Math.round(targetPet.y)}|${targetPet.facing}|${cachedViewportW}|${cachedViewportH}`;
  if (!force && activityBubble._lastAnchorKey === anchorKey) return;
  activityBubble._lastAnchorKey = anchorKey;
  const bubbleW = activityBubble.offsetWidth || 180;
  const bubbleH = activityBubble.offsetHeight || 48;
  const headAnchor = getPetWorldAnchor(targetPet, 'anchorHead');
  const groundAnchor = getPetWorldAnchor(targetPet, 'anchorGround');
  const petCenterX = headAnchor.x;
  const left = Math.max(8, Math.min(cachedViewportW - bubbleW - 8, petCenterX - bubbleW / 2));
  const placeBelow = headAnchor.y - bubbleH - 12 < 8;
  const top = placeBelow
    ? Math.min(cachedViewportH - bubbleH - 8, groundAnchor.y + 10)
    : Math.max(8, headAnchor.y - bubbleH - 10);
  activityBubble.classList.toggle('below', placeBelow);
  activityBubble.style.left = `${Math.round(left)}px`;
  activityBubble.style.top = `${Math.round(top)}px`;
  const tailOffset = Math.round(Math.max(10, Math.min(bubbleW - 18, petCenterX - left - 5)));
  activityBubble.style.setProperty('--tail-x', `${tailOffset + 5}px`);
  if (activityTail) {
    activityTail.classList.toggle('below', placeBelow);
    activityTail.style.left = `${tailOffset}px`;
  }
}

function dismissActivityBubble({ immediate = false } = {}) {
  if (!activeActivityBubble || !activityBubble) return;
  const closing = activeActivityBubble;
  if (closing.timerId) clearTimeout(closing.timerId);
  if (closing.fadeTimerId) clearTimeout(closing.fadeTimerId);
  activityHover = false;
  activityBubble.classList.remove('visible');
  const finalize = () => {
    if (activeActivityBubble !== closing) return;
    activityBubble.classList.remove('open');
    activityWhyTextEl?.classList.remove('open');
    activeActivityBubble = null;
    updateMouseCapture();
  };
  if (immediate) {
    finalize();
  } else {
    closing.fadeTimerId = setTimeout(finalize, CONFIG.proactiveFadeMs);
  }
}

function showActivityCommentBubble(payload) {
  if (!payload || !payload.text || !activityBubble || isWindowHidden || miniGame.open || chatOpen) {
    return;
  }
  dismissActivityBubble({ immediate: true });
  activeActivityBubble = {
    petId: payload.petId || getActiveChatPet()?.id || null,
    text: payload.text,
    event: payload.event || {},
    timerId: null,
    fadeTimerId: null,
  };
  activityTextEl.textContent = payload.text;
  if (activityWhyTextEl) {
    const ev = payload.event || {};
    activityWhyTextEl.textContent = `${ev.type || 'activity'} · ${ev.category || 'unknown'} · ${ev.durationMin || 0}m`;
    activityWhyTextEl.classList.remove('open');
  }
  activityBubble.classList.add('open');
  activityBubble.classList.remove('visible');
  positionActivityBubble({ force: true });
  void activityBubble.offsetWidth;
  activityBubble.classList.add('visible');
  window.AudioManager?.play('comment');
  activeActivityBubble.timerId = setTimeout(() => {
    dismissActivityBubble();
  }, 10000);
}

activityWhyBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  activityWhyTextEl?.classList.toggle('open');
  positionActivityBubble({ force: true });
});

activityCloseBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  const cat = activeActivityBubble?.event?.category;
  if (cat) {
    const tomorrow = new Date();
    tomorrow.setHours(24, 0, 0, 0);
    window.petAPI?.muteActivityCategory?.(cat, tomorrow.getTime());
  }
  dismissActivityBubble();
});

activityBubble?.addEventListener('mouseenter', () => {
  activityHover = true;
  if (activeActivityBubble?.timerId) {
    clearTimeout(activeActivityBubble.timerId);
    activeActivityBubble.timerId = null;
  }
  updateMouseCapture();
});

activityBubble?.addEventListener('mouseleave', () => {
  activityHover = false;
  if (activeActivityBubble && !activeActivityBubble.timerId) {
    activeActivityBubble.timerId = setTimeout(() => dismissActivityBubble(), 5000);
  }
  updateMouseCapture();
});

window.petAPI?.onActivityComment?.((payload) => {
  showActivityCommentBubble(payload);
});

window.addEventListener('beforeunload', () => {
  pauseRenderLoop();
  window.AudioManager?.close?.();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'F12') {
    e.preventDefault();
    toggleDebugOverlay();
  }
});

// ---------------------------------------------------------------------------
// Coding Helper UI: Focus ring, Duck mode, Explain clipboard, Journal, Prompt Coach
// ---------------------------------------------------------------------------

function updateFocusRingVisual(nowMs = Date.now()) {
  if (!focusRingEl || !focusRingTrackEl) return;
  if (!focusUiState.active || !focusUiState.startedAt || isWindowHidden) {
    if (focusRingEl.classList.contains('active')) {
      focusRingEl.classList.remove('active');
    }
    return;
  }
  const pet = getActiveChatPet();
  if (!pet) return;

  if (!focusRingEl.classList.contains('active')) {
    focusRingEl.classList.add('active');
  }

  const head = getPetWorldAnchor(pet, 'anchorHead');
  const ground = getPetWorldAnchor(pet, 'anchorGround');
  const cx = (head.x + ground.x) / 2;
  const cy = (head.y + ground.y) / 2;
  const size = Math.round(Math.max(pet.width, Math.abs(ground.y - head.y)) + 16);
  const left = Math.round(cx - size / 2);
  const top = Math.round(cy - size / 2);

  if (left !== lastFocusLeft || top !== lastFocusTop || size !== lastFocusSize) {
    lastFocusLeft = left;
    lastFocusTop = top;
    lastFocusSize = size;
    focusRingEl.style.left = `${left}px`;
    focusRingEl.style.top = `${top}px`;
    focusRingEl.style.width = `${size}px`;
    focusRingEl.style.height = `${size}px`;
  }

  const totalMs = Math.max(60_000, (focusUiState.workMinutes || 50) * 60_000);
  const elapsed = Math.max(0, nowMs - focusUiState.startedAt);
  const deg = Math.min(360, Math.round(((elapsed / totalMs) * 360) * 2) / 2);
  if (deg !== lastFocusDeg) {
    lastFocusDeg = deg;
    focusRingTrackEl.style.setProperty('--focus-deg', `${deg}deg`);
  }
}

function positionCodingPreviewBubble({ force = true } = {}) {
  if (!previewBubbleOpen || !codingPreviewBubble || !codingPreviewTailEl) return;
  positionBubbleElement(codingPreviewBubble, codingPreviewTailEl, getActiveChatPet(), {
    fallbackWidth: 268,
    fallbackHeight: 112,
    gap: 12,
    minTailOffset: 16,
    maxWidthOverride: 274,
    force,
  });
}

function updateChatHeaderModeUI() {
  const pet = getActiveChatPet();
  const petName = pet?.name || 'Cybercat';
  if (chatMode === 'duck') {
    chatTitleEl.textContent = 'Duck mode (Esc or "solved")';
    chatModeExitBtn?.classList.add('visible');
    chatInput.maxLength = 2000;
    chatInput.placeholder = 'Talk through the bug ("solved" exits, "just tell me" solves)...';
  } else if (chatMode === 'promptReview') {
    chatTitleEl.textContent = 'Prompt review (Esc or "done")';
    chatModeExitBtn?.classList.add('visible');
    chatInput.maxLength = 4000;
    chatInput.placeholder = 'Type a prompt to improve or a follow-up (shorter, add vibe, save, done)...';
  } else if (chatMode === 'explain') {
    chatTitleEl.textContent = 'Explain snippet (Esc to exit)';
    chatModeExitBtn?.classList.add('visible');
    chatInput.maxLength = 4000;
    chatInput.placeholder = 'Say something...';
  } else {
    chatTitleEl.textContent = `Talking to: ${petName}`;
    chatModeExitBtn?.classList.remove('visible');
    chatInput.maxLength = 4000;
    chatInput.placeholder = 'Say something...';
  }
}

function exitSpecialChatMode() {
  stopTypewriter();
  if (chatMode === 'duck') {
    window.petAPI?.stopDuck?.({ solved: false });
    ephemeralDuckHistory = [];
  } else if (chatMode === 'promptReview' || chatMode === 'explain') {
    window.petAPI?.cancelCodingPreview?.(chatMode);
    if (chatMode === 'promptReview') {
      resetPromptReviewSession();
    }
  }
  promptCoachExpandedNext = false;
  chatMode = 'chat';
  updateChatHeaderModeUI();
  const pet = getActiveChatPet();
  if (pet) {
    renderChatHistoryForPet(pet);
  }
  chatInput.focus({ preventScroll: true });
}

chatModeExitBtn?.addEventListener('click', () => {
  exitSpecialChatMode();
});

function hideCodingPreviewBubble() {
  previewBubbleOpen = false;
  codingPreviewBubble?.classList.remove('open');
  if (codingPreviewInputForm) codingPreviewInputForm.style.display = 'none';
  if (codingPreviewInput) codingPreviewInput.value = '';
  pendingPreviewContext = null;
  if (previewBubbleTookFocus) {
    previewBubbleTookFocus = false;
    if (!chatOpen && !miniGame.open && !anyCodingModalOpen()) {
      window.petAPI?.setChatMode?.(false);
    }
  }
  updateMouseCapture();
}

function cancelCodingPreviewUi() {
  const mode = pendingPreviewContext?.mode;
  hideCodingPreviewBubble();
  if (mode) {
    window.petAPI?.cancelCodingPreview?.(mode);
  }
}

function showCodingPreviewBubble({
  title,
  snippetText,
  noteText = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  showConfirm = true,
  showPromptInput = false,
  promptInputPlaceholder = 'Type a prompt to improve...',
  promptInputSubmitLabel = 'Review',
  context = null,
}) {
  if (!codingPreviewBubble) return;
  pendingPreviewContext = context;
  codingPreviewTitleEl.textContent = title || 'Preview';
  if (snippetText) {
    codingPreviewSnippetEl.textContent = snippetText;
    codingPreviewSnippetEl.style.display = 'block';
  } else {
    codingPreviewSnippetEl.textContent = '';
    codingPreviewSnippetEl.style.display = 'none';
  }
  if (noteText) {
    codingPreviewNoteEl.textContent = noteText;
    codingPreviewNoteEl.style.display = 'block';
  } else {
    codingPreviewNoteEl.textContent = '';
    codingPreviewNoteEl.style.display = 'none';
  }
  if (codingPreviewInputForm && codingPreviewInput) {
    if (showPromptInput) {
      codingPreviewInputForm.style.display = 'flex';
      codingPreviewInput.value = '';
      codingPreviewInput.placeholder = promptInputPlaceholder;
      if (codingPreviewSendBtn) codingPreviewSendBtn.textContent = promptInputSubmitLabel;
    } else {
      codingPreviewInputForm.style.display = 'none';
      codingPreviewInput.value = '';
    }
  }
  codingPreviewConfirmBtn.textContent = confirmLabel;
  codingPreviewConfirmBtn.style.display = showConfirm ? 'inline-flex' : 'none';
  codingPreviewCancelBtn.textContent = cancelLabel;
  previewBubbleOpen = true;
  codingPreviewBubble.classList.add('open');
  updateMouseCapture();
  positionCodingPreviewBubble({ force: true });

  if (showPromptInput && codingPreviewInput) {
    if (!chatOpen) {
      previewBubbleTookFocus = true;
      window.petAPI?.setChatMode?.(true)?.then?.(() => {
        if (previewBubbleOpen) codingPreviewInput.focus({ preventScroll: true });
      });
    }
    codingPreviewInput.focus({ preventScroll: true });
  }
}

codingPreviewCancelBtn?.addEventListener('click', () => {
  cancelCodingPreviewUi();
});

codingPreviewInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.stopPropagation();
  }
});

codingPreviewInputForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  event.stopPropagation();
  const typed = (codingPreviewInput?.value || '').trim();
  if (!typed) {
    codingPreviewInput?.focus({ preventScroll: true });
    return;
  }
  hideCodingPreviewBubble();
  await beginPromptReviewDraftFlow(typed);
});

function appendNonPersistedSystemNote(text) {
  const el = appendMessageElement('pet', text);
  return el;
}

function appendCompareCard(beforeText, afterText) {
  const el = document.createElement('div');
  el.className = 'chat-msg pet compare-card';
  el.textContent = `Before:\n${beforeText}\n\nAfter:\n${afterText}`;
  chatMessagesEl.appendChild(el);
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  if (chatOpen) positionChatBubble();
  return el;
}

function getSafePetCtxForCoding() {
  const pet = getActiveChatPet();
  return {
    petId: pet?.id || 'pet-1',
    petName: pet?.name || 'Cybercat',
    traits: pet?.traits || {},
  };
}

function startWaitingForMainCodingRequest(requestId, mode) {
  const pet = getActiveChatPet();
  activeMainRequestId = requestId;
  activeMainRequestKind = mode;
  isAwaitingReply = true;
  setSendButtonMode(true);
  if (pet) pet.llmWaiting = true;
  chatTypingEl.classList.add('active');
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

function finishWaitingForMainCodingRequest() {
  const pet = getActiveChatPet();
  if (pet) pet.llmWaiting = false;
  activeMainRequestId = null;
  activeMainRequestKind = null;
  isAwaitingReply = false;
  setSendButtonMode(false);
  chatTypingEl.classList.remove('active');
}

// Listen for completion/error/cloud-required of main-dispatched explain & promptReview calls
window.petAI?.onDone?.((data) => {
  if (!data || !activeMainRequestId || data.requestId !== activeMainRequestId) return;
  const kind = activeMainRequestKind;
  finishWaitingForMainCodingRequest();
  if (data.aborted || !chatOpen) return;

  const text = typeof data.finalText === 'string' && data.finalText.trim()
    ? data.finalText.trim()
    : 'Done.';
  if (kind === 'promptReview' && !data.rejected) {
    if (typeof data.rewriteText === 'string' && data.rewriteText.trim()) {
      promptReviewSession.lastImproved = data.rewriteText.trim();
    }
    if (data.promptCoachAction === 'finalize') {
      promptReviewSession.phase = 'finalized';
    } else if (data.needsClarification && promptReviewSession.phase === 'initial') {
      promptReviewSession.phase = 'awaitingClarify';
    } else if (data.promptCoachAction === 'review' && !data.needsClarification) {
      promptReviewSession.phase = 'finalized';
    }
  }
  const copyText =
    kind === 'promptReview' && !data.rejected && typeof data.rewriteText === 'string' && data.rewriteText.trim()
      ? data.rewriteText.trim()
      : '';
  appendMessageElement('pet', text, copyText ? { copyText } : undefined);
  if (data.rejected) {
    window.AudioManager?.play('error');
  } else if (kind === 'explain' || kind === 'promptReview') {
    window.AudioManager?.play('reply', { gainScale: 0.75 });
  }
  if (kind === 'promptReview' && chatOpen) {
    chatInput.focus({ preventScroll: true });
  }
});

window.petAI?.onError?.((data) => {
  if (!data || !activeMainRequestId || data.requestId !== activeMainRequestId) return;
  finishWaitingForMainCodingRequest();
  if (!chatOpen) return;
  window.AudioManager?.play('error');
  appendMessageElement('pet', data.message || 'Request failed.');
});

window.petAI?.onCloudRequired?.((data) => {
  if (!data) return;
  // Handled when request matches activeMainRequestId (explain / promptReview)
  if (!activeMainRequestId || data.requestId !== activeMainRequestId) return;
  const mode = data.mode || activeMainRequestKind || 'explain';
  finishWaitingForMainCodingRequest();

  if (!data.allowCloudFallback) {
    window.AudioManager?.play('error');
    const msg = 'Ollama unavailable; cloud is off for this feature.';
    if (chatOpen) {
      appendMessageElement('pet', msg);
    } else {
      showCodingPreviewBubble({
        title: mode === 'promptReview' ? 'Prompt coach' : 'Explain clipboard',
        noteText: msg,
        showConfirm: false,
        cancelLabel: 'Close',
        context: { mode, type: 'offline' },
      });
    }
    window.petAPI?.cancelCodingPreview?.(mode);
    pendingExplainCommandText = null;
    return;
  }

  const label = mode === 'promptReview' ? 'prompt' : (pendingExplainCommandText ? 'command' : 'clipboard snippet');
  showCodingPreviewBubble({
    title: 'Cloud confirmation required',
    noteText: `Ollama unavailable. Send ${label} to Gemini cloud?`,
    confirmLabel: 'Send to cloud',
    cancelLabel: 'Cancel',
    showConfirm: true,
    context: {
      mode,
      type: 'cloud',
      fromCommandPad: Boolean(pendingExplainCommandText),
      retryFollowupKeyword: pendingPreviewContext?.retryFollowupKeyword || null,
    },
  });
});

codingPreviewConfirmBtn?.addEventListener('click', async () => {
  const ctx = pendingPreviewContext;
  if (!ctx) {
    hideCodingPreviewBubble();
    return;
  }
  hideCodingPreviewBubble();
  const pet = getActiveChatPet();
  const reqId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (ctx.mode === 'explain') {
    const cmdTextToRetry = ctx.fromCommandPad ? pendingExplainCommandText : null;
    pendingExplainCommandText = null;
    chatMode = 'explain';
    if (!chatOpen) await openChat(pet);
    updateChatHeaderModeUI();
    chatMessagesEl.replaceChildren();
    appendNonPersistedSystemNote(
      ctx.type === 'cloud'
        ? 'Sending to Gemini cloud...'
        : (cmdTextToRetry ? 'Explaining command...' : 'Explaining clipboard snippet...'),
    );
    startWaitingForMainCodingRequest(reqId, 'explain');
    const res = cmdTextToRetry
      ? await window.petAPI.explainCommand({
          command: cmdTextToRetry,
          requestId: reqId,
          cloudConfirmed: ctx.type === 'cloud',
          petContext: getSafePetCtxForCoding(),
        })
      : await window.petAPI.explainClipboard(true, undefined, {
          requestId: reqId,
          cloudConfirmed: ctx.type === 'cloud',
          petContext: getSafePetCtxForCoding(),
        });
    if (!res?.ok) {
      finishWaitingForMainCodingRequest();
      appendMessageElement('pet', res?.error || 'Could not explain snippet.');
    }
    return;
  }

  if (ctx.mode === 'promptReview') {
    const cloudConfirmed = ctx.type === 'cloud';
    const expandedFlag = promptCoachExpandedNext;
    promptCoachExpandedNext = false;

    chatMode = 'promptReview';
    if (!chatOpen) await openChat(pet);
    updateChatHeaderModeUI();
    if (!cloudConfirmed && !ctx.retryFollowupKeyword) {
      resetPromptReviewSession();
      promptReviewSession.originalPrompt = typeof ctx.draftText === 'string' ? ctx.draftText : '';
      chatMessagesEl.replaceChildren();
      appendNonPersistedSystemNote('Enhancing prompt draft...');
    }
    startWaitingForMainCodingRequest(reqId, 'promptReview');

    let res;
    if (cloudConfirmed && ctx.retryFollowupKeyword) {
      res = await window.petAPI.promptCoachFollowup(ctx.retryFollowupKeyword, null, null, {
        requestId: reqId,
        expanded: expandedFlag,
        cloudConfirmed: true,
        petContext: getSafePetCtxForCoding(),
      });
    } else {
      res = await window.petAPI.submitPromptReview(ctx.draftText || null, expandedFlag, {
        requestId: reqId,
        cloudConfirmed,
        petContext: getSafePetCtxForCoding(),
      });
    }
    if (!res?.ok) {
      finishWaitingForMainCodingRequest();
      appendMessageElement('pet', res?.error || 'Prompt review failed.');
    }
  }
});

async function beginClipboardPromptReviewPreview() {
  const res = await window.petAPI?.startPromptReview?.('clipboard');
  if (!res?.ok) {
    if (res?.empty) {
      if (chatOpen) {
        chatMode = 'promptReview';
        resetPromptReviewSession();
        updateChatHeaderModeUI();
        chatMessagesEl.replaceChildren();
        appendNonPersistedSystemNote('Prompt review ready — type a prompt below to improve.');
        chatInput.focus({ preventScroll: true });
      } else {
        showCodingPreviewBubble({
          title: 'Prompt review',
          noteText: '',
          cancelLabel: 'Cancel',
          showConfirm: false,
          showPromptInput: true,
          promptInputPlaceholder: 'Type a prompt to improve...',
          promptInputSubmitLabel: 'Review',
          context: { mode: 'promptReview', type: 'preview' },
        });
      }
      return;
    }
    if (chatOpen) {
      appendMessageElement('pet', res?.error || 'Enable Prompt Coach in Coding helper settings first.');
    } else {
      showCodingPreviewBubble({
        title: 'Prompt review',
        noteText: res?.error || 'Prompt Coach is disabled.',
        showConfirm: false,
        cancelLabel: 'Close',
        context: { mode: 'promptReview', type: 'offline' },
      });
    }
    return;
  }
  showCodingPreviewBubble({
    title: 'Prompt review',
    snippetText: res.preview,
    noteText: 'Runs locally via Ollama first. Never saved unless you type "save".',
    confirmLabel: 'Review clipboard',
    cancelLabel: 'Cancel',
    showConfirm: true,
    showPromptInput: true,
    promptInputPlaceholder: 'Type a prompt to improve...',
    promptInputSubmitLabel: 'Review',
    context: { mode: 'promptReview', type: 'preview' },
  });
}

async function beginPromptReviewDraftFlow(draftText) {
  const res = await window.petAPI?.startPromptReview?.('draft', draftText);
  if (!res?.ok) {
    if (!chatOpen) await openChat(getActiveChatPet());
    appendMessageElement('pet', res?.error || 'Prompt Coach is disabled in Coding helper settings.');
    return;
  }
  chatMode = 'promptReview';
  if (!chatOpen) await openChat(getActiveChatPet());
  updateChatHeaderModeUI();
  resetPromptReviewSession();
  promptReviewSession.originalPrompt = draftText;
  chatMessagesEl.replaceChildren();
  appendNonPersistedSystemNote(`Enhancing draft: ${res.preview}${draftText.length > 80 ? '...' : ''}`);
  chatInput.focus({ preventScroll: true });

  const expandedFlag = promptCoachExpandedNext;
  promptCoachExpandedNext = false;
  const reqId = `prv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  startWaitingForMainCodingRequest(reqId, 'promptReview');
  const sub = await window.petAPI.submitPromptReview(draftText, expandedFlag, {
    requestId: reqId,
    cloudConfirmed: false,
    petContext: getSafePetCtxForCoding(),
  });
  if (!sub?.ok) {
    finishWaitingForMainCodingRequest();
    appendMessageElement('pet', sub?.error || 'Could not start review.');
  }
}

async function handlePromptReviewFollowupInput(trimmed) {
  const reqId = `pcf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const expandedFlag = promptCoachExpandedNext;

  const isFollowupKeyword = /^(?:shorter|add examples|more specific|add format|add constraints|add[- ]vibe|more vibe|vibe|why|compare|expand|save|done|exit)\b/i.test(trimmed);
  const isClarifyAnswer = promptReviewSession.phase === 'awaitingClarify' && !isFollowupKeyword;
  const nextAnswers = isClarifyAnswer
    ? [...promptReviewSession.answers, trimmed].slice(-5)
    : promptReviewSession.answers.slice();

  const res = await window.petAPI.promptCoachFollowup(
    trimmed,
    promptReviewSession.originalPrompt || null,
    promptReviewSession.lastImproved || null,
    {
      requestId: reqId,
      expanded: expandedFlag,
      cloudConfirmed: false,
      phase: promptReviewSession.phase,
      answers: nextAnswers,
      petContext: getSafePetCtxForCoding(),
    },
  );

  if (!res) {
    appendMessageElement('pet', 'Prompt coach is unavailable.');
    return;
  }
  if (res.action === 'clear') {
    resetPromptReviewSession();
    promptCoachExpandedNext = false;
    chatMode = 'chat';
    updateChatHeaderModeUI();
    const pet = getActiveChatPet();
    if (pet) renderChatHistoryForPet(pet);
    appendMessageElement('pet', res.message || 'Cleared prompt review.');
    return;
  }
  if (res.action === 'exit') {
    exitSpecialChatMode();
    return;
  }
  if (!res.ok) {
    window.AudioManager?.play('error');
    appendMessageElement('pet', res.error || 'Could not process follow-up.');
    return;
  }

  if (res.isNewPrompt || (res.action === 'review' && !isClarifyAnswer)) {
    resetPromptReviewSession();
    promptReviewSession.originalPrompt = trimmed;
    appendMessageElement('user', trimmed);
  } else {
    appendMessageElement('user', trimmed);
  }
  if (res.action === 'expand') {
    promptCoachExpandedNext = true;
    appendMessageElement('pet', res.message || 'Expanded length unlocked for the next reply.');
    return;
  }
  if (res.action === 'compare') {
    appendCompareCard(res.before, res.after);
    return;
  }
  if (res.action === 'save') {
    window.AudioManager?.play('blip', { gainScale: 0.55 });
    appendMessageElement('pet', res.message || 'Saved.');
    return;
  }

  if (isClarifyAnswer || res.action === 'finalize') {
    promptReviewSession.answers = nextAnswers;
    promptReviewSession.phase = 'finalized';
  }

  // LLM review / rewrite / why / finalize request queued
  promptCoachExpandedNext = false;
  pendingPreviewContext = { retryFollowupKeyword: trimmed };
  startWaitingForMainCodingRequest(res.requestId || reqId, 'promptReview');
}

async function enterRubberDuckMode() {
  const check = await window.petAPI?.startDuck?.();
  if (check && !check.ok) {
    showCodingPreviewBubble({
      title: 'Rubber Duck',
      noteText: check.error || 'Enable Coding helper in tray first.',
      showConfirm: false,
      cancelLabel: 'Close',
      context: { mode: 'duck', type: 'offline' },
    });
    return;
  }
  ephemeralDuckHistory = [];
  chatMode = 'duck';
  if (!chatOpen) {
    await openChat();
  }
  updateChatHeaderModeUI();
  chatMessagesEl.replaceChildren();
  appendNonPersistedSystemNote('Rubber duck mode ready. Walk me through what should happen vs what happens.');
  chatInput.focus({ preventScroll: true });
}

// --- Coding Helper Settings Modal ---
function renderCodingSettingsModal(data) {
  if (!data?.coding) return;
  const c = data.coding;
  codingSettingsCache = c;
  codingHotkeyStatuses = data.hotkeyStatuses || {};

  document.getElementById('coding-opt-master').checked = Boolean(c.enabled);
  document.getElementById('coding-opt-duck').checked = Boolean(c.rubberDuck?.enabled);
  document.getElementById('coding-opt-focus').checked = Boolean(c.focus?.enabled);
  document.getElementById('coding-focus-work').value = c.focus?.workMinutes ?? 50;
  document.getElementById('coding-focus-break').value = c.focus?.breakMinutes ?? 10;
  document.getElementById('coding-focus-mute').checked = c.focus?.muteProactive !== false;
  document.getElementById('coding-opt-explain').checked = Boolean(c.explainClipboard?.enabled);
  document.getElementById('coding-explain-cloud').checked = Boolean(c.explainClipboard?.allowCloudFallback);
  document.getElementById('coding-opt-journal').checked = Boolean(c.journal?.enabled);
  document.getElementById('coding-opt-coach').checked = Boolean(c.promptCoach?.enabled);
  document.getElementById('coding-coach-cloud').checked = Boolean(c.promptCoach?.allowCloudFallback);
  const cmdPadChk = document.getElementById('coding-opt-command-pad');
  if (cmdPadChk) cmdPadChk.checked = Boolean(c.commandPad?.enabled);
  document.getElementById('coding-opt-stuck').checked = Boolean(c.stuckDetector?.enabled);

  const badgeMap = {
    rubberDuck: c.rubberDuck?.hotkey || 'Ctrl+Alt+D',
    focus: c.focus?.hotkey || 'Ctrl+Alt+F',
    explainClipboard: c.explainClipboard?.hotkey || 'Ctrl+Alt+E',
    journal: c.journal?.hotkey || 'Ctrl+Alt+J',
    promptCoach: c.promptCoach?.hotkey || 'Ctrl+Alt+P',
    promptCoachLibrary: c.promptCoach?.libraryHotkey || 'Ctrl+Alt+Shift+P',
    commandPad: c.commandPad?.hotkey || 'Ctrl+Alt+K',
  };
  for (const [key, defaultText] of Object.entries(badgeMap)) {
    const badge = document.getElementById(`hotkey-status-${key}`);
    if (!badge) continue;
    const st = codingHotkeyStatuses[key];
    if (c.enabled && st && st.ok === false) {
      badge.textContent = `${defaultText} (hotkey unavailable)`;
      badge.classList.add('unavailable');
    } else {
      badge.textContent = defaultText;
      badge.classList.remove('unavailable');
    }
  }
}

async function openCodingSettingsModal() {
  if (!codingSettingsModal) return;
  closeJournalPanel();
  closePromptLibraryModal();
  closeCommandPadModal();
  const data = await window.petAPI?.getCodingSettings?.();
  if (data?.ok) renderCodingSettingsModal(data);
  codingSettingsOpen = true;
  codingSettingsModal.classList.add('open');
  updateMouseCapture();
}

function closeCodingSettingsModal() {
  if (!codingSettingsOpen) return;
  codingSettingsOpen = false;
  codingSettingsModal?.classList.remove('open');
  updateMouseCapture();
}

async function applyCodingPatchFromUI(patch) {
  const res = await window.petAPI?.setCodingSettings?.(patch);
  if (res?.ok) {
    renderCodingSettingsModal({ coding: res.settings, hotkeyStatuses: res.hotkeyStatuses });
  }
}

document.getElementById('coding-settings-close')?.addEventListener('click', closeCodingSettingsModal);
document.getElementById('coding-settings-done')?.addEventListener('click', closeCodingSettingsModal);
document.getElementById('coding-opt-master')?.addEventListener('change', (e) => applyCodingPatchFromUI({ enabled: Boolean(e.target.checked) }));
document.getElementById('coding-opt-duck')?.addEventListener('change', (e) => applyCodingPatchFromUI({ rubberDuck: { enabled: Boolean(e.target.checked) } }));
document.getElementById('coding-opt-focus')?.addEventListener('change', (e) => applyCodingPatchFromUI({ focus: { enabled: Boolean(e.target.checked) } }));
document.getElementById('coding-focus-work')?.addEventListener('change', (e) => {
  const val = Math.max(5, Math.min(180, Math.round(Number(e.target.value) || 50)));
  applyCodingPatchFromUI({ focus: { workMinutes: val } });
});
document.getElementById('coding-focus-break')?.addEventListener('change', (e) => {
  const val = Math.max(1, Math.min(60, Math.round(Number(e.target.value) || 10)));
  applyCodingPatchFromUI({ focus: { breakMinutes: val } });
});
document.getElementById('coding-focus-mute')?.addEventListener('change', (e) => applyCodingPatchFromUI({ focus: { muteProactive: Boolean(e.target.checked) } }));
document.getElementById('coding-opt-explain')?.addEventListener('change', (e) => applyCodingPatchFromUI({ explainClipboard: { enabled: Boolean(e.target.checked) } }));
document.getElementById('coding-explain-cloud')?.addEventListener('change', (e) => applyCodingPatchFromUI({ explainClipboard: { allowCloudFallback: Boolean(e.target.checked) } }));
document.getElementById('coding-opt-journal')?.addEventListener('change', (e) => applyCodingPatchFromUI({ journal: { enabled: Boolean(e.target.checked) } }));
document.getElementById('coding-opt-coach')?.addEventListener('change', (e) => applyCodingPatchFromUI({ promptCoach: { enabled: Boolean(e.target.checked) } }));
document.getElementById('coding-coach-cloud')?.addEventListener('change', (e) => applyCodingPatchFromUI({ promptCoach: { allowCloudFallback: Boolean(e.target.checked) } }));
document.getElementById('coding-opt-command-pad')?.addEventListener('change', (e) => applyCodingPatchFromUI({ commandPad: { enabled: Boolean(e.target.checked) } }));
document.getElementById('coding-opt-stuck')?.addEventListener('change', (e) => applyCodingPatchFromUI({ stuckDetector: { enabled: Boolean(e.target.checked) } }));
document.getElementById('coding-open-journal-btn')?.addEventListener('click', () => openJournalPanel());
document.getElementById('coding-open-library-btn')?.addEventListener('click', () => openPromptLibraryModal());
document.getElementById('coding-open-command-pad-btn')?.addEventListener('click', () => openCommandPadModal(''));

// --- Daily Journal Panel ---
async function openJournalPanel() {
  if (!journalPanelModal) return;
  closeCodingSettingsModal();
  closePromptLibraryModal();
  closeCommandPadModal();
  const data = await window.petAPI?.getJournal?.();
  const entry = data?.entry || {};
  document.getElementById('journal-panel-title').textContent = `Daily Journal — ${entry.date || 'Today'}`;
  const grid = document.getElementById('journal-metrics-grid');
  const cats = entry.minutesByCategory || {};
  const stats = [
    ['Coding time', `${cats.coding || 0}m`],
    ['Sessions', `${entry.sessions || 0}`],
    ['Breaks', `${entry.breaksTaken || 0}`],
    ['Prompt reviews', `${entry.promptReviews || 0}`],
    ['Duck breakthroughs', `${entry.duckAhaCount || 0}`],
    ['Pet mood', `${entry.petMood || 'steady'}`],
  ];
  grid.replaceChildren(...stats.map(([k, v]) => {
    const box = document.createElement('div');
    box.className = 'journal-stat';
    box.textContent = `${k}: ${v}`;
    return box;
  }));
  document.getElementById('journal-summary-box').textContent = data?.fallbackText || '';
  document.getElementById('journal-copy-btn').textContent = 'Copy summary';
  journalPanelOpen = true;
  journalPanelModal.classList.add('open');
  updateMouseCapture();
}

function closeJournalPanel() {
  if (!journalPanelOpen) return;
  journalPanelOpen = false;
  journalPanelModal?.classList.remove('open');
  updateMouseCapture();
}

document.getElementById('journal-panel-close')?.addEventListener('click', closeJournalPanel);
document.getElementById('journal-close-btn')?.addEventListener('click', closeJournalPanel);
document.getElementById('journal-copy-btn')?.addEventListener('click', async () => {
  const res = await window.petAPI?.copyJournal?.();
  if (res?.ok) {
    window.AudioManager?.play('blip', { gainScale: 0.55 });
    document.getElementById('journal-copy-btn').textContent = 'Copied!';
  }
});

// --- Prompt Library Picker ---
async function renderPromptLibraryList(query = '') {
  const listEl = document.getElementById('prompt-lib-list');
  if (!listEl) return;
  const res = await window.petAPI?.listPromptLibrary?.(query);
  const items = res?.items || [];
  if (items.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'coding-feature-sub';
    emptyEl.textContent = query ? 'No matching saved prompts.' : 'No saved prompts yet. Type "save" after any prompt review.';
    listEl.replaceChildren(emptyEl);
    return;
  }

  const els = items.map((item) => {
    const card = document.createElement('div');
    card.className = 'coding-lib-item';

    const top = document.createElement('div');
    top.className = 'coding-lib-item-top';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = item.title || 'Saved prompt';
    top.appendChild(titleSpan);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '4px';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'coding-btn-sm primary';
    loadBtn.textContent = 'Use';
    loadBtn.addEventListener('click', async () => {
      closePromptLibraryModal();
      chatMode = 'promptReview';
      if (!chatOpen) await openChat();
      updateChatHeaderModeUI();
      chatMessagesEl.replaceChildren();
      appendNonPersistedSystemNote('Loaded saved prompt into draft. Type /review or edit below.');
      chatInput.value = `/review ${item.body}`;
      chatInput.focus({ preventScroll: true });
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'coding-btn-sm';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      await window.petAPI?.deletePromptFromLibrary?.(item.id);
      await renderPromptLibraryList(document.getElementById('prompt-lib-search')?.value || '');
    });

    actions.appendChild(loadBtn);
    actions.appendChild(delBtn);
    top.appendChild(actions);

    const preview = document.createElement('div');
    preview.className = 'coding-feature-sub';
    preview.textContent = item.body.length > 95 ? `${item.body.slice(0, 92)}...` : item.body;

    card.appendChild(top);
    card.appendChild(preview);
    return card;
  });
  listEl.replaceChildren(...els);
}

async function openPromptLibraryModal() {
  if (!promptLibraryModal) return;
  closeCodingSettingsModal();
  closeJournalPanel();
  closeCommandPadModal();
  const searchEl = document.getElementById('prompt-lib-search');
  if (searchEl) searchEl.value = '';
  await renderPromptLibraryList('');
  promptLibraryOpen = true;
  promptLibraryModal.classList.add('open');
  updateMouseCapture();
  searchEl?.focus({ preventScroll: true });
}

function closePromptLibraryModal() {
  if (!promptLibraryOpen) return;
  promptLibraryOpen = false;
  promptLibraryModal?.classList.remove('open');
  updateMouseCapture();
}

document.getElementById('prompt-lib-close')?.addEventListener('click', closePromptLibraryModal);
document.getElementById('prompt-lib-cancel')?.addEventListener('click', closePromptLibraryModal);
document.getElementById('prompt-lib-search')?.addEventListener('input', (e) => {
  renderPromptLibraryList(e.target.value || '');
});

// --- Command Pad Palette (local saved commands/snippets) ---
function createHighlightedFragment(text, ranges = []) {
  const frag = document.createDocumentFragment();
  const str = String(text || '');
  if (!Array.isArray(ranges) || ranges.length === 0) {
    frag.appendChild(document.createTextNode(str));
    return frag;
  }
  let cursor = 0;
  for (const [start, end] of ranges) {
    const s = Math.max(cursor, Math.min(str.length, start));
    const e = Math.max(s, Math.min(str.length, end));
    if (s > cursor) {
      frag.appendChild(document.createTextNode(str.slice(cursor, s)));
    }
    if (e > s) {
      const mark = document.createElement('mark');
      mark.className = 'cmd-pad-hl';
      mark.textContent = str.slice(s, e);
      frag.appendChild(mark);
    }
    cursor = e;
  }
  if (cursor < str.length) {
    frag.appendChild(document.createTextNode(str.slice(cursor)));
  }
  return frag;
}

function getSelectedCommandEntry() {
  const row = commandPadItems[commandPadSelectedIdx];
  return row ? (row.entry || row) : null;
}

function updateCommandPadPreview() {
  if (!commandPadPreviewEl) return;
  const entry = getSelectedCommandEntry();
  if (entry && entry.command) {
    commandPadPreviewEl.textContent = entry.command;
    commandPadPreviewEl.classList.add('open');
  } else {
    commandPadPreviewEl.textContent = '';
    commandPadPreviewEl.classList.remove('open');
  }
}

function showCommandPadToast(text = 'Copied') {
  if (!commandPadToastEl) return;
  commandPadToastEl.textContent = text;
  commandPadToastEl.classList.add('open');
  clearTimeout(commandPadToastTimer);
  commandPadToastTimer = setTimeout(() => {
    commandPadToastEl.classList.remove('open');
  }, 1300);
}

function openCommandPadForm(entry = null, prefillCommand = '') {
  if (!commandPadFormEl) return;
  commandPadEditingId = entry?.id || null;
  commandPadTitleInput.value = entry?.title || '';
  commandPadCommandInput.value = entry?.command || prefillCommand || '';
  commandPadTagsInput.value = Array.isArray(entry?.tags) ? entry.tags.join(', ') : '';
  if (commandPadFormErrorEl) {
    commandPadFormErrorEl.textContent = '';
    commandPadFormErrorEl.style.display = 'none';
  }
  commandPadFormEl.classList.add('open');
  commandPadTitleInput.focus({ preventScroll: true });
}

function closeCommandPadForm() {
  commandPadEditingId = null;
  commandPadFormEl?.classList.remove('open');
  if (commandPadFormErrorEl) {
    commandPadFormErrorEl.textContent = '';
    commandPadFormErrorEl.style.display = 'none';
  }
  commandPadSearchEl?.focus({ preventScroll: true });
}

function updateCommandPadSelectionHighlight() {
  if (!commandPadListEl) return;
  const rows = commandPadListEl.querySelectorAll('.cmd-pad-item');
  rows.forEach((el, idx) => {
    const active = idx === commandPadSelectedIdx;
    el.classList.toggle('selected', active);
    if (active) el.scrollIntoView({ block: 'nearest' });
  });
  updateCommandPadPreview();
}

async function copyCommandFromPad(entryOrText) {
  const entry = typeof entryOrText === 'object' && entryOrText ? entryOrText : null;
  const commandText = entry ? entry.command : entryOrText;
  if (!commandText) return;
  let copied = false;
  try {
    if (window.petAPI?.copyText) {
      const res = await window.petAPI.copyText(commandText);
      copied = Boolean(res?.ok);
    }
  } catch {
    // Fallback below
  }
  if (!copied && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(commandText);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (copied) {
    if (entry?.id) {
      window.petAPI?.recordCommandUse?.(entry.id);
    }
    window.AudioManager?.play('blip', { gainScale: 0.55 });
    showCommandPadToast('Copied');
    closeCommandPadModal();
  } else {
    showCommandPadToast('Copy failed');
  }
}

async function insertCommandIntoChat(entryOrText) {
  const entry = typeof entryOrText === 'object' && entryOrText ? entryOrText : null;
  const commandText = entry ? entry.command : entryOrText;
  if (!commandText) return;
  if (entry?.id) {
    window.petAPI?.recordCommandUse?.(entry.id);
  }
  closeCommandPadModal();
  if (!chatOpen) await openChat();
  chatInput.value = commandText;
  chatInput.focus({ preventScroll: true });
  showCommandPadToast('Inserted into chat');
}

async function togglePinForCommand(entry) {
  if (!entry?.id) return;
  const res = await window.petAPI?.toggleCommandPin?.(entry.id);
  if (res?.ok) {
    window.AudioManager?.play('blip', { gainScale: 0.45 });
    showCommandPadToast(res.entry?.pinned ? 'Pinned' : 'Unpinned');
    await renderCommandPadList(commandPadSearchEl?.value || '', { preserveId: entry.id });
  }
}

async function deleteSelectedCommandWithConfirm(entry) {
  if (!entry?.id) return;
  const ok = window.confirm(`Delete saved command "${entry.title || 'Command'}"?`);
  if (!ok) return;
  await window.petAPI?.deleteCommand?.(entry.id);
  showCommandPadToast('Deleted');
  await renderCommandPadList(commandPadSearchEl?.value || '');
}

async function explainSavedCommand(commandText) {
  if (!commandText) return;
  closeCommandPadModal();
  const pet = getActiveChatPet();
  chatMode = 'explain';
  if (!chatOpen) await openChat(pet);
  updateChatHeaderModeUI();
  chatMessagesEl.replaceChildren();
  appendNonPersistedSystemNote('Explaining command...');
  const reqId = `exp-cmd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  pendingExplainCommandText = commandText;
  startWaitingForMainCodingRequest(reqId, 'explain');
  const res = await window.petAPI?.explainCommand?.({
    command: commandText,
    requestId: reqId,
    cloudConfirmed: false,
    petContext: getSafePetCtxForCoding(),
  });
  if (!res?.ok) {
    pendingExplainCommandText = null;
    finishWaitingForMainCodingRequest();
    appendMessageElement('pet', res?.error || 'Could not explain command.');
  }
}

function renderCommandPadTagsBar(topTags = [], activeQuery = '') {
  if (!commandPadTagsBarEl) return;
  if (!Array.isArray(topTags) || topTags.length === 0) {
    commandPadTagsBarEl.replaceChildren();
    commandPadTagsBarEl.style.display = 'none';
    return;
  }
  const activeTagTokens = new Set(
    String(activeQuery || '')
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.startsWith('#') && t.length > 1)
      .map((t) => t.slice(1)),
  );
  commandPadTagsBarEl.style.display = 'flex';
  const chips = topTags.slice(0, 6).map((tag) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isActive = activeTagTokens.has(tag);
    btn.className = `cmd-pad-chip${isActive ? ' active' : ''}`;
    btn.textContent = `#${tag}`;
    btn.addEventListener('click', () => {
      const current = (commandPadSearchEl?.value || '').trim();
      const token = `#${tag}`;
      let next;
      if (isActive) {
        next = current
          .split(/\s+/)
          .filter((t) => t.toLowerCase() !== token)
          .join(' ');
      } else {
        next = current ? `${current} ${token}` : token;
      }
      if (commandPadSearchEl) {
        commandPadSearchEl.value = next;
        commandPadSearchEl.focus({ preventScroll: true });
      }
      commandPadSelectedIdx = 0;
      renderCommandPadList(next);
    });
    return btn;
  });
  commandPadTagsBarEl.replaceChildren(...chips);
}

async function renderCommandPadList(query = '', { preserveId = null } = {}) {
  if (!commandPadListEl) return;
  const res = await window.petAPI?.listCommands?.(query);
  const rawItems = Array.isArray(res?.items) ? res.items : [];
  const remaining = Number(res?.remaining) || 0;
  const topTags = Array.isArray(res?.topTags) ? res.topTags : [];
  commandPadItems = rawItems;
  renderCommandPadTagsBar(topTags, query);

  if (preserveId) {
    const foundIdx = commandPadItems.findIndex((r) => (r.entry?.id || r.id) === preserveId);
    if (foundIdx !== -1) commandPadSelectedIdx = foundIdx;
  }
  if (commandPadSelectedIdx >= commandPadItems.length) {
    commandPadSelectedIdx = Math.max(0, commandPadItems.length - 1);
  }

  if (commandPadMoreEl) {
    if (remaining > 0) {
      commandPadMoreEl.textContent = `…${remaining} more — keep typing`;
      commandPadMoreEl.style.display = 'block';
    } else {
      commandPadMoreEl.textContent = '';
      commandPadMoreEl.style.display = 'none';
    }
  }

  const trimmedQuery = String(query || '').trim();
  if (commandPadItems.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'coding-feature-sub';
    emptyEl.style.padding = '8px 4px';
    emptyEl.textContent = trimmedQuery
      ? `No matches — press Enter to save '${trimmedQuery}' as a new command`
      : 'No saved commands yet. Click "+ New" to add one.';
    commandPadListEl.replaceChildren(emptyEl);
    updateCommandPadPreview();
    return;
  }

  const nodes = [];
  const showSections = !trimmedQuery;
  let lastSection = null;
  const sectionLabels = { pinned: 'Pinned', recent: 'Recent', frequent: 'Frequent' };

  commandPadItems.forEach((row, idx) => {
    const entry = row.entry || row;
    const section = row.section || 'match';
    if (showSections && section !== lastSection && sectionLabels[section]) {
      const hdr = document.createElement('div');
      hdr.className = 'cmd-pad-section-label';
      hdr.textContent = sectionLabels[section];
      nodes.push(hdr);
      lastSection = section;
    }

    const card = document.createElement('div');
    card.className = `cmd-pad-item${idx === commandPadSelectedIdx ? ' selected' : ''}`;
    card.addEventListener('click', () => {
      commandPadSelectedIdx = idx;
      updateCommandPadSelectionHighlight();
    });
    card.addEventListener('dblclick', () => {
      copyCommandFromPad(entry);
    });

    const idxBadge = document.createElement('span');
    idxBadge.className = 'cmd-pad-idx';
    idxBadge.textContent = idx < 8 ? String(idx + 1) : '·';
    if (idx >= 8) {
      idxBadge.style.opacity = '0.4';
    }
    card.appendChild(idxBadge);

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = `cmd-pad-pin-btn${entry.pinned ? ' pinned' : ''}`;
    pinBtn.textContent = entry.pinned ? '★' : '☆';
    pinBtn.title = entry.pinned ? 'Unpin (Ctrl+P)' : 'Pin (Ctrl+P)';
    pinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePinForCommand(entry);
    });
    card.appendChild(pinBtn);

    const main = document.createElement('div');
    main.className = 'cmd-pad-main';

    const titleEl = document.createElement('span');
    titleEl.className = 'cmd-pad-title';
    titleEl.appendChild(createHighlightedFragment(entry.title || 'Command', row.titleRanges));
    main.appendChild(titleEl);

    const codeEl = document.createElement('span');
    codeEl.className = 'cmd-pad-code';
    codeEl.appendChild(createHighlightedFragment(entry.command || '', row.commandRanges));
    codeEl.title = entry.command || '';
    main.appendChild(codeEl);

    card.appendChild(main);

    const actions = document.createElement('div');
    actions.className = 'cmd-pad-row-actions';
    const makeMini = (label, title, handler) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cmd-pad-mini-btn';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        handler();
      });
      return b;
    };
    actions.appendChild(makeMini('Ins', 'Insert into chat (Shift+Enter)', () => insertCommandIntoChat(entry)));
    actions.appendChild(makeMini('?', 'Explain command', () => explainSavedCommand(entry.command)));
    actions.appendChild(makeMini('Edit', 'Edit command', () => openCommandPadForm(entry)));
    actions.appendChild(makeMini('×', 'Delete command (Del)', () => deleteSelectedCommandWithConfirm(entry)));
    card.appendChild(actions);

    nodes.push(card);
  });

  commandPadListEl.replaceChildren(...nodes);
  updateCommandPadPreview();
}

let commandPadTookFocus = false;

async function openCommandPadModal(initialQuery = '') {
  if (!commandPadModal) return;
  closeCodingSettingsModal();
  closeJournalPanel();
  closePromptLibraryModal();
  closeCommandPadForm();
  commandPadSelectedIdx = 0;
  if (commandPadSearchEl) {
    commandPadSearchEl.value = typeof initialQuery === 'string' ? initialQuery : '';
  }
  await renderCommandPadList(commandPadSearchEl?.value || '');
  commandPadOpen = true;
  commandPadModal.classList.add('open');
  updateMouseCapture();
  if (!chatOpen) {
    commandPadTookFocus = true;
    await window.petAPI?.setChatMode?.(true);
  }
  if (!commandPadOpen) return;
  commandPadSearchEl?.focus({ preventScroll: true });
}

function closeCommandPadModal() {
  if (!commandPadOpen) return;
  commandPadOpen = false;
  closeCommandPadForm();
  commandPadModal?.classList.remove('open');
  if (commandPadTookFocus) {
    commandPadTookFocus = false;
    if (!chatOpen && !miniGame.open && !anyCodingModalOpen() && !previewBubbleOpen) {
      window.petAPI?.setChatMode?.(false);
    }
  }
  updateMouseCapture();
}

document.getElementById('cmd-pad-close')?.addEventListener('click', closeCommandPadModal);
let commandPadScrollTimer = null;
commandPadListEl?.addEventListener('scroll', () => {
  commandPadListEl.classList.add('is-scrolling');
  clearTimeout(commandPadScrollTimer);
  commandPadScrollTimer = setTimeout(() => {
    commandPadListEl.classList.remove('is-scrolling');
  }, 600);
}, { passive: true });
document.getElementById('cmd-pad-new-btn')?.addEventListener('click', () => {
  const prefill = (commandPadSearchEl?.value || '').trim() || (chatOpen ? chatInput.value.trim() : '');
  openCommandPadForm(null, prefill);
});
document.getElementById('cmd-pad-form-cancel')?.addEventListener('click', closeCommandPadForm);
commandPadFormEl?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = (commandPadTitleInput?.value || '').trim();
  const command = (commandPadCommandInput?.value || '').trim();
  const tags = (commandPadTagsInput?.value || '').trim();
  const res = commandPadEditingId
    ? await window.petAPI?.updateCommand?.(commandPadEditingId, { title, command, tags })
    : await window.petAPI?.saveCommand?.({ title, command, tags });
  if (!res?.ok) {
    if (commandPadFormErrorEl) {
      commandPadFormErrorEl.textContent = res?.error || 'Title and command are required.';
      commandPadFormErrorEl.style.display = 'block';
    }
    return;
  }
  closeCommandPadForm();
  window.AudioManager?.play('blip', { gainScale: 0.55 });
  await renderCommandPadList(commandPadSearchEl?.value || '');
  showCommandPadToast('Saved');
});
commandPadSearchEl?.addEventListener('input', (e) => {
  commandPadSelectedIdx = 0;
  renderCommandPadList(e.target.value || '');
});
commandPadSearchEl?.addEventListener('keydown', (e) => {
  const searchVal = commandPadSearchEl?.value || '';

  // Number keys 1..8 immediately copy & close when search is empty
  if (
    !e.ctrlKey && !e.altKey && !e.metaKey &&
    !searchVal &&
    /^[1-8]$/.test(e.key)
  ) {
    const idx = Number(e.key) - 1;
    const row = commandPadItems[idx];
    if (row) {
      e.preventDefault();
      e.stopPropagation();
      copyCommandFromPad(row.entry || row);
      return;
    }
  }

  // Ctrl+P toggles pin on selected entry
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'p') {
    e.preventDefault();
    e.stopPropagation();
    const entry = getSelectedCommandEntry();
    if (entry) togglePinForCommand(entry);
    return;
  }

  // Delete / Backspace when search is empty deletes selected with confirmation
  if ((e.key === 'Delete' || e.key === 'Backspace') && !searchVal) {
    const entry = getSelectedCommandEntry();
    if (entry) {
      e.preventDefault();
      e.stopPropagation();
      deleteSelectedCommandWithConfirm(entry);
      return;
    }
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (commandPadItems.length > 0) {
      commandPadSelectedIdx = (commandPadSelectedIdx + 1) % commandPadItems.length;
      updateCommandPadSelectionHighlight();
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (commandPadItems.length > 0) {
      commandPadSelectedIdx = (commandPadSelectedIdx - 1 + commandPadItems.length) % commandPadItems.length;
      updateCommandPadSelectionHighlight();
    }
  } else if (e.key === 'Enter' && e.shiftKey) {
    e.preventDefault();
    e.stopPropagation();
    const entry = getSelectedCommandEntry();
    if (entry) insertCommandIntoChat(entry);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    const entry = getSelectedCommandEntry();
    if (entry) {
      copyCommandFromPad(entry);
    } else if (searchVal.trim()) {
      openCommandPadForm(null, searchVal.trim());
    }
  }
});

// --- Main -> Renderer Coding Helper event subscriptions ---
window.petAPI?.onFocusState?.((st) => {
  if (st && typeof st === 'object') {
    focusUiState = { ...focusUiState, ...st };
  }
});

window.petAPI?.onCodingSettings?.((payload) => {
  if (codingSettingsOpen && payload) {
    renderCodingSettingsModal(payload);
  }
});

function renderCheatsheetModes() {
  if (!cheatsheetModesEl) return;
  const chatLabels = {
    chat: 'Mode: Normal chat',
    duck: 'Mode: Duck',
    explain: 'Mode: Explain',
    promptReview: 'Mode: Prompt enhancer',
  };
  const pills = [
    { text: chatLabels[chatMode] || 'Mode: Normal chat', active: chatMode !== 'chat' },
    { text: focusUiState?.active ? 'Focus: ON' : 'Focus: off', active: Boolean(focusUiState?.active) },
    { text: codingSettingsCache?.enabled ? 'Coding helper: ON' : 'Coding helper: off', active: Boolean(codingSettingsCache?.enabled) },
    { text: petSettings.avoidTextCaret !== false ? 'Avoid caret: ON' : 'Avoid caret: off', active: petSettings.avoidTextCaret !== false },
  ];
  cheatsheetModesEl.replaceChildren(
    ...pills.map((p) => {
      const el = document.createElement('span');
      el.className = `cheatsheet-pill${p.active ? ' active' : ''}`;
      el.textContent = p.text;
      return el;
    }),
  );
}

async function openCheatsheetModal() {
  if (!cheatsheetModal) return;
  closeCodingSettingsModal();
  closeJournalPanel();
  closePromptLibraryModal();
  closeCommandPadModal();
  try {
    const data = await window.petAPI?.getCodingSettings?.();
    if (data?.ok && data.coding) {
      codingSettingsCache = data.coding;
    }
  } catch {
    // Keep cached settings if IPC fails
  }
  renderCheatsheetModes();
  cheatsheetOpen = true;
  cheatsheetModal.classList.add('open');
  updateMouseCapture();
}

function closeCheatsheetModal() {
  if (!cheatsheetOpen) return;
  cheatsheetOpen = false;
  cheatsheetModal?.classList.remove('open');
  updateMouseCapture();
}

document.getElementById('cheatsheet-close')?.addEventListener('click', closeCheatsheetModal);
document.getElementById('cheatsheet-done')?.addEventListener('click', closeCheatsheetModal);

window.petAPI?.onCodingPanel?.((panel, data) => {
  if (panel === 'settings') openCodingSettingsModal();
  else if (panel === 'journal') openJournalPanel();
  else if (panel === 'library') openPromptLibraryModal();
  else if (panel === 'commandPad') openCommandPadModal(data?.query || '');
  else if (panel === 'cheatsheet') {
    if (data?.toggle && cheatsheetOpen) {
      closeCheatsheetModal();
    } else {
      openCheatsheetModal();
    }
  }
});

window.petAPI?.onCodingHotkey?.(async (payload) => {
  if (!payload || !payload.action) return;
  if (payload.action === 'duck') {
    await enterRubberDuckMode();
    return;
  }
  if (payload.action === 'journal') {
    await openJournalPanel();
    return;
  }
  if (payload.action === 'promptLibrary') {
    await openPromptLibraryModal();
    return;
  }
  if (payload.action === 'commandPad') {
    if (cheatsheetOpen) {
    if (!cheatsheetModal?.contains(event.target)) closeCheatsheetModal();
    return;
  }
  if (commandPadOpen) {
      closeCommandPadModal();
    } else {
      await openCommandPadModal('');
    }
    return;
  }
  if (payload.action === 'explain') {
    if (payload.empty) {
      showCodingPreviewBubble({
        title: 'Explain clipboard',
        noteText: 'Clipboard is empty — copy a short snippet first.',
        showConfirm: false,
        cancelLabel: 'Close',
        context: { mode: 'explain', type: 'offline' },
      });
    } else {
      showCodingPreviewBubble({
        title: 'Explain snippet?',
        snippetText: payload.preview || '',
        noteText: 'Runs locally via Ollama first. Never saved or logged.',
        confirmLabel: 'Explain',
        cancelLabel: 'Cancel',
        showConfirm: true,
        context: { mode: 'explain', type: 'preview' },
      });
    }
    return;
  }
  if (payload.action === 'promptReview') {
    const existingDraft = chatOpen ? chatInput.value.trim() : '';
    if (existingDraft) {
      chatInput.value = '';
      await beginPromptReviewDraftFlow(existingDraft);
      return;
    }
    if (payload.empty) {
      showCodingPreviewBubble({
        title: 'Prompt review',
        noteText: '',
        cancelLabel: 'Cancel',
        showConfirm: false,
        showPromptInput: true,
        promptInputPlaceholder: 'Type a prompt to improve...',
        promptInputSubmitLabel: 'Review',
        context: { mode: 'promptReview', type: 'preview' },
      });
    } else {
      showCodingPreviewBubble({
        title: 'Prompt review',
        snippetText: payload.preview || '',
        noteText: 'Runs locally via Ollama first. Never saved unless you type "save".',
        confirmLabel: 'Review clipboard',
        cancelLabel: 'Cancel',
        showConfirm: true,
        showPromptInput: true,
        promptInputPlaceholder: 'Type a prompt to improve...',
        promptInputSubmitLabel: 'Review',
        context: { mode: 'promptReview', type: 'preview' },
      });
    }
  }
});

// Hydrate initial focus state if enabled cleanly (inert no-op when off)
window.petAPI?.getFocusState?.().then((st) => {
  if (st && typeof st === 'object') {
    focusUiState = { ...focusUiState, ...st };
  }
}).catch(() => {});
