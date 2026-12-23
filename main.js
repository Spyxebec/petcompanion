const BROKEN_PIPE_CODES = new Set([
  'EPIPE',
  'ERR_STREAM_DESTROYED',
  'ERR_STREAM_WRITE_AFTER_END',
  'ECONNRESET',
]);

function isBrokenPipeError(err) {
  if (!err || typeof err !== 'object') return false;
  if (BROKEN_PIPE_CODES.has(err.code)) return true;
  const msg = String(err.message || '');
  return msg.includes('EPIPE') || msg.includes('broken pipe');
}

const streamHealth = {
  stdout: true,
  stderr: true,
};

function installBrokenPipeStreamGuard(stream, key) {
  if (!stream || typeof stream.write !== 'function') return;

  if (typeof stream.on === 'function') {
    stream.on('error', (err) => {
      if (isBrokenPipeError(err)) {
        streamHealth[key] = false;
        return;
      }
      throw err;
    });
    stream.on('close', () => {
      streamHealth[key] = false;
    });
  }

  const originalWrite = stream.write.bind(stream);
  stream.write = function safeStreamWrite(chunk, encoding, callback) {
    if (!streamHealth[key] || stream.destroyed || stream.writableEnded) {
      if (typeof encoding === 'function') {
        encoding();
      } else if (typeof callback === 'function') {
        callback();
      }
      return true;
    }
    try {
      return originalWrite(chunk, encoding, callback);
    } catch (err) {
      if (isBrokenPipeError(err)) {
        streamHealth[key] = false;
        return true;
      }
      throw err;
    }
  };
}

installBrokenPipeStreamGuard(process.stdout, 'stdout');
installBrokenPipeStreamGuard(process.stderr, 'stderr');

for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
  const original = typeof console[method] === 'function' ? console[method].bind(console) : null;
  if (!original) continue;
  console[method] = (...args) => {
    try {
      return original(...args);
    } catch (err) {
      if (isBrokenPipeError(err)) {
        streamHealth.stdout = false;
        streamHealth.stderr = false;
        return undefined;
      }
      throw err;
    }
  };
}

if (typeof process !== 'undefined' && typeof process.on === 'function') {
  process.on('uncaughtException', (err) => {
    if (isBrokenPipeError(err)) {
      streamHealth.stdout = false;
      streamHealth.stderr = false;
      return;
    }
    throw err;
  });
}

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { createDiagnosticsCollector } = require('./diagnostics/collector');
const { PersistentPowerShellHost } = require('./awareness/ps-host');
const {
  buildCaretExclusionZone,
  toLocalRect,
  rectsOverlap,
  zonesApproximatelyEqual,
} = require('./awareness/caretAvoidance');
const {
  createDefaultActivityAwareness,
  sanitizeActivityAwareness,
  validateActivitySettingsPatch,
} = require('./activity/state-v9');
const { createActivityAnalyzer } = require('./activity/analyzer');
const {
  isWithinQuietHours,
  normalizeActivityBudget,
  shouldComment,
  recordCommentResult,
  postProcessActivityReply,
} = require('./activity/gate');
const { createActivitySampler } = require('./activity/sampler');
const { createSessionTracker } = require('./coding/sessionTracker');
const { detectStuck } = require('./coding/stuckDetector');
const { buildDuckPrompt, buildExplainPrompt, buildJournalPrompt } = require('./coding/prompts');
const {
  buildPromptReviewPrompt,
  buildPromptRewritePrompt,
  createPromptReviewSessionState,
  routePromptReviewTurn,
  formatCompareBlocks,
  addPrompt,
  removePrompt,
  searchPrompts,
} = require('./coding/promptCoach');
const {
  formatLocalDate,
  aggregateDailyJournal,
  formatDerivedJournalFallback,
} = require('./coding/journal');
const {
  sanitizeCommandLibrary,
  addCommand,
  updateCommand,
  removeCommand,
  recordCommandUse,
  toggleCommandPin,
  searchCommandsFuzzy,
} = require('./coding/commandPad');
const {
  createDefaultCodingSettings,
  sanitizeCodingSettings,
  sanitizePromptLibrary,
  validateCodingSettingsPatch,
  applyCodingSettingsPatch,
  validatePromptCoachSettingsPatch,
  validateCommandPadSettingsPatch,
} = require('./coding/state-v10');
const { syncCodingShortcuts } = require('./coding/hotkeys');
const {
  DEFAULT_MANUAL_STOP_SUPPRESS_MS,
  evaluateFocusSuppression,
  evaluateBreakDueDecision,
  shouldAutoStartFocus,
} = require('./coding/focusSuppress');
const {
  isPrivateCodingMode,
  isBufferedCodingMode,
  isCloudGatedMode,
  buildSafeLlmLogPayload,
  evaluateCloudGateDecision,
  postProcessCodingReply,
  getBackupFilenameForVersion,
} = require('./coding/cloudGate');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  powerMonitor,
  screen,
} = require('electron');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(__dirname, '.env'));

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

const STATE_VERSION = 10;
const WINDOW_SIZE = 520;
const PET_SIZE = 88;
const SAVE_DEBOUNCE_MS = 5000;
const MAX_RECENT_MESSAGES = 20;
const MAX_MESSAGE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LIKES = 10;
const TRAIT_BASELINE = 30;
const TRAIT_DECAY_PER_HOUR = 0.1;
const TRAIT_NAMES = ['chatty', 'clingy', 'grumpy', 'curious', 'chill'];
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const PROACTIVE_CONFIG = {
  globalCooldownMs: 10 * 60 * 1000,
  globalHourlyBudget: 3,
  backoffMultiplier: 3,
  backoffDurationMs: ONE_DAY_MS,
  hourlyBudget: 2,
  hourlyWindowMs: 60 * 60 * 1000,
  dailyBudget: 8,
  firstRunGraceMs: ONE_DAY_MS,
  awayThresholdSec: 600,
  returnActiveThresholdSec: 30,
  dndIdleSec: 180,
  lateNightIdleSec: 120,
  boredomMs: 45 * 60 * 1000,
  hungerRisingEdge: 85,
  dismissalWindowCount: 5,
  dismissalTriggerCount: 3,
  longFocusIntervalMs: 90 * 60 * 1000,
  longFocusStreakTicks: 3,
  banterCooldownMs: 60 * 60 * 1000,
  banterHourlyBudget: 1,
  banterProximityMs: 30 * 1000,
  banterUserQuietMs: 5 * 60 * 1000,
};

const AWARENESS_CONFIG = {
  probeTimeoutMs: 5000,
  fullscreenCheckEveryTicks: 3,
  meetingReturnGraceMs: 10000,
  postMeetingQuietMs: 2 * 60 * 1000,
  postFullscreenQuietMs: 30 * 1000,
  meetingFlourishWindowMs: 5 * 60 * 1000,
  meetingFlourishCooldownMs: 60 * 60 * 1000,
  ringBufferSize: 5,
  meetingProcesses: ['zoom.exe', 'teams.exe', 'ms-teams.exe', 'discord.exe', 'slack.exe', 'webex.exe'],
  meetingKeywordsRegex: /\b(meeting|call|huddle)\b/i,
  codingApps: ['code', 'terminal'],
};

const TIME_CONFIG = {
  lateNightWakeMs: 15000,
  periods: {
    morning:    { start: 5,  end: 10, sleepMs: 300000, speedMult: 1.15, energyDecayMult: 1.1, brightnessMult: 1.10, bobFreqMult: 1.25 },
    midday:     { start: 10, end: 14, sleepMs: 270000, speedMult: 1.00, energyDecayMult: 1.0, brightnessMult: 1.00, bobFreqMult: 1.00 },
    afternoon:  { start: 14, end: 18, sleepMs: 270000, speedMult: 1.00, energyDecayMult: 1.0, brightnessMult: 1.00, bobFreqMult: 1.00 },
    evening:    { start: 18, end: 22, sleepMs: 240000, speedMult: 0.85, energyDecayMult: 0.9, brightnessMult: 0.90, bobFreqMult: 0.80 },
    night:      { start: 22, end: 1,  sleepMs: 240000, speedMult: 0.70, energyDecayMult: 0.5, brightnessMult: 0.70, bobFreqMult: 0.60 },
    late_night: { start: 1,  end: 5,  sleepMs: 240000, speedMult: 0.60, energyDecayMult: 0.7, brightnessMult: 0.70, bobFreqMult: 0.60 },
  },
};

const PERIOD_ORDER = ['morning', 'midday', 'afternoon', 'evening', 'night', 'late_night'];

const LLM_CONFIG = {
  ollamaHost: process.env.OLLAMA_HOST || 'http://localhost:11434',
  ollamaModel: process.env.OLLAMA_MODEL || 'qwen2.5-coder:7b',
  numCtx: 8192,
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  geminiFallback: true,
  maxHistoryExchanges: 6,
};

const OLLAMA_MODE_TEMPERATURES = {
  chat: 0.75,
  duck: 0.75,
  explain: 0.35,
  promptReview: 0.35,
  journal: 0.35,
};

function getTemperatureForMode(mode) {
  if (typeof mode !== 'string' || !mode) return undefined;
  return Object.prototype.hasOwnProperty.call(OLLAMA_MODE_TEMPERATURES, mode)
    ? OLLAMA_MODE_TEMPERATURES[mode]
    : 0.5;
}

// Single clearly marked personality prompt so voice can be rewritten in one place
const PET_PERSONALITY =
  'You are Cybercat, a small desk cyber-cat companion. Talk naturally, warmly, and casually like a real person — ' +
  'in short, punchy sentences. Keep a light, charming touch of being a tiny cyber-cat hanging out near the cursor or wanting a snack, ' +
  'but do NOT force clichés: avoid "beep boop", "meow" spam, "circuits", "processors", "sensors", "human", or reciting stats unless asked.';

const activeStreams = new Map();
const LLM_QUEUE_TIMEOUT_MS = 10000;
const LLM_TOTAL_TIMEOUT_MS = 90000;
const llmQueue = [];
let inFlightLlmJob = null;
let ollamaConsecutiveFailures = 0;
let ollamaCircuitOpenUntil = 0;
let mainWindow = null;
let tray = null; // Module-level reference prevents GC from destroying the Tray icon
let isQuitting = false;
let lastProactiveDecision = 'none';
let lastActivityDecision = 'none (disabled)';
let rendererPetStates = [];
let diagnosticsCollector = null;
let psHost = null;
let lastBatteryState = { onBattery: false, batteryPct: null };
let awarenessSkipToggle = false;
let lastSessionTickAt = Date.now();
let suspendedAt = null;
let persistedState = null;
let saveTimer = null;
let dragOrigin = null;
let timeOverrideMinutes = null; // session-only /time override (not persisted)
let lastLoggedPeriod = null;
let proactiveDndUntil = null; // session-only /proactive off override (not persisted)
let prevSystemIdleSec = 0;
const prevHungerByPetId = new Map();
const firedLateNightByPetId = new Map();
let lastMeetingFlourishAt = null;
let awarenessTickCount = 0;
let awarenessLastErrorLogAt = 0;
let awarenessForcedMode = null; // in-memory /awareness force override
let awarenessRingBuffer = [];
let currentAwareness = {
  activeApp: null,
  activeTitle: null,
  isFullscreen: null,
  isMeeting: false,
  isIdle: false,
  confidence: 'none',
  ts: Date.now(),
};
let lastKnownFullscreen = null;
let codingStreakTicks = 0;
let wasFullscreenActive = false;
let hiddenByMeeting = false;
let meetingEscapeOverride = false;
let meetingGraceTimer = null;

function getStateFilePath() {
  return path.join(app.getPath('userData'), 'pet-state.json');
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function createDefaultTraits() {
  return {
    chatty: TRAIT_BASELINE,
    clingy: TRAIT_BASELINE,
    grumpy: TRAIT_BASELINE,
    curious: TRAIT_BASELINE,
    chill: TRAIT_BASELINE,
  };
}

function getLocalDateKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getLocalDayStart(ts = Date.now()) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function createDefaultProactive(now = Date.now()) {
  return {
    lastProactiveAt: null,
    lastByEventId: {},
    hourlyTimestamps: [],
    countToday: 0,
    dayStart: getLocalDayStart(now),
    dismissedRecent: [],
    backoffUntil: null,
    firstRunAt: now,
  };
}

function sanitizeProactive(rawProactive, now = Date.now()) {
  const defaults = createDefaultProactive(now);
  if (!rawProactive || typeof rawProactive !== 'object') return defaults;

  const lastByEventId = {};
  if (rawProactive.lastByEventId && typeof rawProactive.lastByEventId === 'object') {
    for (const [k, v] of Object.entries(rawProactive.lastByEventId)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        lastByEventId[k] = v;
      }
    }
  }

  const hourlyTimestamps = Array.isArray(rawProactive.hourlyTimestamps)
    ? rawProactive.hourlyTimestamps.filter((ts) => typeof ts === 'number' && Number.isFinite(ts))
    : [];

  const dismissedRecent = Array.isArray(rawProactive.dismissedRecent)
    ? rawProactive.dismissedRecent
        .filter((item) => item && typeof item.ts === 'number' && typeof item.id === 'string')
        .map((item) => ({
          ts: item.ts,
          id: item.id,
          dismissed: item.dismissed !== false,
        }))
        .slice(-PROACTIVE_CONFIG.dismissalWindowCount)
    : [];

  return {
    lastProactiveAt:
      typeof rawProactive.lastProactiveAt === 'number' ? rawProactive.lastProactiveAt : null,
    lastByEventId,
    hourlyTimestamps,
    countToday: Number.isFinite(rawProactive.countToday) ? Math.max(0, rawProactive.countToday) : 0,
    dayStart:
      typeof rawProactive.dayStart === 'number' ? rawProactive.dayStart : getLocalDayStart(now),
    dismissedRecent,
    backoffUntil:
      typeof rawProactive.backoffUntil === 'number' ? rawProactive.backoffUntil : null,
    firstRunAt:
      typeof rawProactive.firstRunAt === 'number' ? rawProactive.firstRunAt : now,
  };
}

function normalizeProactiveForNow(proactive, now = Date.now(), { logRollover = false } = {}) {
  const next = sanitizeProactive(proactive, now);

  next.hourlyTimestamps = next.hourlyTimestamps.filter(
    (ts) => ts <= now && now - ts < PROACTIVE_CONFIG.hourlyWindowMs
  );

  if (getLocalDateKey(next.dayStart) !== getLocalDateKey(now)) {
    const prevCount = next.countToday;
    next.countToday = 0;
    next.dayStart = getLocalDayStart(now);
    if (logRollover) {
      console.log(
        `[Proactive] Day rollover -> reset daily budget (${prevCount} -> 0/${PROACTIVE_CONFIG.dailyBudget})`
      );
    }
  }

  next.dismissedRecent = next.dismissedRecent
    .filter((item) => item.ts <= now && now - item.ts < PROACTIVE_CONFIG.backoffDurationMs)
    .slice(-PROACTIVE_CONFIG.dismissalWindowCount);

  if (next.backoffUntil !== null && now >= next.backoffUntil) {
    next.backoffUntil = null;
  }

  return next;
}

function createDefaultAwareness() {
  return {
    lastMeetingEndedAt: null,
    lastFullscreenEndedAt: null,
    lastLongFocusFiredAt: null,
  };
}

function createDefaultInteractions() {
  return {
    lastPettedAt: null,
    pettingCountInWindow: 0,
    pettingWindowStart: null,
    miniGameBest: 0,
    lastMiniGameAt: null,
  };
}

function sanitizeInteractions(rawInteractions) {
  const defaults = createDefaultInteractions();
  if (!rawInteractions || typeof rawInteractions !== 'object') return defaults;
  return {
    lastPettedAt:
      typeof rawInteractions.lastPettedAt === 'number'
        ? rawInteractions.lastPettedAt
        : null,
    pettingCountInWindow: Number.isFinite(rawInteractions.pettingCountInWindow)
      ? Math.max(0, Math.round(rawInteractions.pettingCountInWindow))
      : 0,
    pettingWindowStart:
      typeof rawInteractions.pettingWindowStart === 'number'
        ? rawInteractions.pettingWindowStart
        : null,
    miniGameBest: Number.isFinite(rawInteractions.miniGameBest)
      ? Math.max(0, Math.round(rawInteractions.miniGameBest))
      : 0,
    lastMiniGameAt:
      typeof rawInteractions.lastMiniGameAt === 'number'
        ? rawInteractions.lastMiniGameAt
        : null,
  };
}

function sanitizeAwareness(rawAwareness) {
  const defaults = createDefaultAwareness();
  if (!rawAwareness || typeof rawAwareness !== 'object') return defaults;
  return {
    lastMeetingEndedAt:
      typeof rawAwareness.lastMeetingEndedAt === 'number'
        ? rawAwareness.lastMeetingEndedAt
        : null,
    lastFullscreenEndedAt:
      typeof rawAwareness.lastFullscreenEndedAt === 'number'
        ? rawAwareness.lastFullscreenEndedAt
        : null,
    lastLongFocusFiredAt:
      typeof rawAwareness.lastLongFocusFiredAt === 'number'
        ? rawAwareness.lastLongFocusFiredAt
        : null,
  };
}

function generatePetId() {
  return `pet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createDefaultGlobalProactive() {
  return {
    lastProactiveAt: null,
    hourlyTimestamps: [],
    lastBanterAt: null,
  };
}

function normalizeGlobalProactive(rawGlobal, now = Date.now()) {
  const g = rawGlobal && typeof rawGlobal === 'object' ? rawGlobal : {};
  const hourly = Array.isArray(g.hourlyTimestamps)
    ? g.hourlyTimestamps.filter(
        (ts) => typeof ts === 'number' && Number.isFinite(ts) && ts <= now && now - ts < PROACTIVE_CONFIG.hourlyWindowMs
      )
    : [];
  return {
    lastProactiveAt: typeof g.lastProactiveAt === 'number' ? g.lastProactiveAt : null,
    hourlyTimestamps: hourly,
    lastBanterAt: typeof g.lastBanterAt === 'number' ? g.lastBanterAt : null,
  };
}

function createDefaultPet(overrides = {}, now = Date.now()) {
  const id = typeof overrides.id === 'string' && overrides.id.trim() ? overrides.id.trim() : generatePetId();
  return {
    id,
    name: typeof overrides.name === 'string' && overrides.name.trim() ? overrides.name.trim() : 'Cybercat',
    baseHue: Number.isFinite(overrides.baseHue) ? overrides.baseHue : 180,
    personalitySeed: typeof overrides.personalitySeed === 'string' ? overrides.personalitySeed : null,
    position:
      overrides.position &&
      Number.isFinite(overrides.position.x) &&
      Number.isFinite(overrides.position.y)
        ? { x: Math.round(overrides.position.x), y: Math.round(overrides.position.y) }
        : null,
    createdAt: typeof overrides.createdAt === 'number' ? overrides.createdAt : now,
    lastSeenAt: typeof overrides.lastSeenAt === 'number' ? overrides.lastSeenAt : now,
    lastInteractionAt: typeof overrides.lastInteractionAt === 'number' ? overrides.lastInteractionAt : now,
    lastEngagedAt: typeof overrides.lastEngagedAt === 'number' ? overrides.lastEngagedAt : now,
    lastUserMessageAt: typeof overrides.lastUserMessageAt === 'number' ? overrides.lastUserMessageAt : null,
    lastTraitUpdateAt: typeof overrides.lastTraitUpdateAt === 'number' ? overrides.lastTraitUpdateAt : now,
    lastAbandonedAt: typeof overrides.lastAbandonedAt === 'number' ? overrides.lastAbandonedAt : now,
    lastWakeAt: typeof overrides.lastWakeAt === 'number' ? overrides.lastWakeAt : null,
    dailyChatDate: typeof overrides.dailyChatDate === 'string' ? overrides.dailyChatDate : getLocalDateKey(now),
    dailyChatCount: Number.isFinite(overrides.dailyChatCount) ? Math.max(0, overrides.dailyChatCount) : 0,
    balancedDayAwarded: Boolean(overrides.balancedDayAwarded),
    stats: {
      energy: 80,
      hunger: 30,
      mood: 70,
      ...(overrides.stats && typeof overrides.stats === 'object' ? overrides.stats : {}),
    },
    traits: sanitizeTraits(overrides.traits),
    proactive: sanitizeProactive(overrides.proactive, now),
    awareness: sanitizeAwareness(overrides.awareness),
    interactions: sanitizeInteractions(overrides.interactions),
    facts: { userName: null, likes: [], notes: [] },
    recentMessages: [],
  };
}

function sanitizePet(rawPet, now = Date.now()) {
  if (!rawPet || typeof rawPet !== 'object') return createDefaultPet({}, now);
  const stats = rawPet.stats && typeof rawPet.stats === 'object' ? rawPet.stats : {};
  const facts = rawPet.facts && typeof rawPet.facts === 'object' ? rawPet.facts : {};
  const defaults = createDefaultPet({}, now);
  const rawName =
    typeof rawPet.name === 'string' && rawPet.name.trim()
      ? rawPet.name.trim()
      : typeof rawPet.petName === 'string' && rawPet.petName.trim()
        ? rawPet.petName.trim()
        : defaults.name;
  const resolvedId = typeof rawPet.id === 'string' && rawPet.id.trim() ? rawPet.id.trim() : defaults.id;
  const name =
    rawName === 'Bolt' && (resolvedId === 'pet-1' || resolvedId === 'pet-default') ? 'Cybercat' : rawName;

  return {
    id: resolvedId,
    name,
    baseHue: Number.isFinite(rawPet.baseHue) ? ((rawPet.baseHue % 360) + 360) % 360 : 180,
    personalitySeed: typeof rawPet.personalitySeed === 'string' ? rawPet.personalitySeed : null,
    position:
      rawPet.position &&
      typeof rawPet.position === 'object' &&
      Number.isFinite(rawPet.position.x) &&
      Number.isFinite(rawPet.position.y)
        ? { x: Math.round(rawPet.position.x), y: Math.round(rawPet.position.y) }
        : null,
    createdAt: typeof rawPet.createdAt === 'number' ? rawPet.createdAt : now,
    lastSeenAt: typeof rawPet.lastSeenAt === 'number' ? rawPet.lastSeenAt : now,
    lastInteractionAt:
      typeof rawPet.lastInteractionAt === 'number' ? rawPet.lastInteractionAt : now,
    lastEngagedAt:
      typeof rawPet.lastEngagedAt === 'number'
        ? rawPet.lastEngagedAt
        : typeof rawPet.lastInteractionAt === 'number'
          ? rawPet.lastInteractionAt
          : now,
    lastUserMessageAt:
      typeof rawPet.lastUserMessageAt === 'number' ? rawPet.lastUserMessageAt : null,
    lastTraitUpdateAt:
      typeof rawPet.lastTraitUpdateAt === 'number' ? rawPet.lastTraitUpdateAt : now,
    lastAbandonedAt:
      typeof rawPet.lastAbandonedAt === 'number' ? rawPet.lastAbandonedAt : null,
    lastWakeAt: typeof rawPet.lastWakeAt === 'number' ? rawPet.lastWakeAt : null,
    dailyChatDate:
      typeof rawPet.dailyChatDate === 'string' ? rawPet.dailyChatDate : getLocalDateKey(now),
    dailyChatCount: Number.isFinite(rawPet.dailyChatCount) ? Math.max(0, rawPet.dailyChatCount) : 0,
    balancedDayAwarded: Boolean(rawPet.balancedDayAwarded),
    stats: {
      energy: clamp(Number.isFinite(stats.energy) ? stats.energy : defaults.stats.energy, 0, 100),
      hunger: clamp(Number.isFinite(stats.hunger) ? stats.hunger : defaults.stats.hunger, 0, 100),
      mood: clamp(Number.isFinite(stats.mood) ? stats.mood : defaults.stats.mood, 0, 100),
    },
    traits: sanitizeTraits(rawPet.traits),
    proactive: sanitizeProactive(rawPet.proactive, now),
    awareness: sanitizeAwareness(rawPet.awareness),
    interactions: sanitizeInteractions(rawPet.interactions),
    facts: {
      userName:
        typeof facts.userName === 'string' && facts.userName.trim()
          ? facts.userName.trim()
          : null,
      likes: Array.isArray(facts.likes)
        ? facts.likes.filter((x) => typeof x === 'string' && x.trim()).slice(0, MAX_LIKES)
        : [],
      notes: Array.isArray(facts.notes)
        ? facts.notes.filter((x) => typeof x === 'string' && x.trim()).slice(0, 20)
        : [],
    },
    recentMessages: trimRecentMessages(rawPet.recentMessages, now),
  };
}

function createDefaultState(now = Date.now()) {
  const firstPet = createDefaultPet({ id: 'pet-1', name: 'Cybercat', baseHue: 180 }, now);
  return {
    version: STATE_VERSION,
    window: null,
    settings: {
      muted: false,
      volume: 0.8,
      timeAwareness: true,
      sleepHours: { start: 22, end: 7 },
      proactiveEnabled: true,
      awarenessEnabled: true,
      avoidTextCaret: true,
      avoidTextCaretMode: 'typing',
      reducedMotion: false,
      llm: {
        model: LLM_CONFIG.ollamaModel,
        numCtx: LLM_CONFIG.numCtx,
        firstTokenTimeoutMs: 10000,
        totalTimeoutMs: 90000,
        circuitBreakerThreshold: 3,
        circuitBreakerProbeMs: 300000,
      },
      coding: createDefaultCodingSettings(),
    },
    firstRunAt: now,
    activeChatPetId: firstPet.id,
    globalProactive: createDefaultGlobalProactive(),
    banter: createDefaultGlobalProactive(),
    activityAwareness: createDefaultActivityAwareness(),
    promptLibrary: [],
    commandLibrary: [],
    pets: [firstPet],
    retiredPets: [],
  };
}

function trimRecentMessages(messages, now = Date.now()) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter(
      (m) =>
        m &&
        typeof m.role === 'string' &&
        typeof (m.content ?? m.text) === 'string' &&
        (m.content ?? m.text).trim().length > 0 &&
        (typeof m.ts !== 'number' || now - m.ts <= MAX_MESSAGE_AGE_MS)
    )
    .map((m) => ({
      role: m.role,
      content: m.content ?? m.text,
      ts: typeof m.ts === 'number' ? m.ts : now,
    }))
    .slice(-MAX_RECENT_MESSAGES);
}

function sanitizeTraits(rawTraits) {
  const defaults = createDefaultTraits();
  if (!rawTraits || typeof rawTraits !== 'object') return defaults;
  const out = {};
  for (const name of TRAIT_NAMES) {
    const val = rawTraits[name];
    out[name] = Number.isFinite(val) ? Number(clamp(val, 0, 100).toFixed(2)) : defaults[name];
  }
  return out;
}

function sanitizeSleepHours(rawHours, fallback) {
  const start = Number(rawHours?.start);
  const end = Number(rawHours?.end);
  return {
    start: Number.isFinite(start) ? ((Math.round(start) % 24) + 24) % 24 : fallback.start,
    end: Number.isFinite(end) ? ((Math.round(end) % 24) + 24) % 24 : fallback.end,
  };
}

function sanitizeState(raw, now = Date.now()) {
  const defaults = createDefaultState(now);
  if (!raw || typeof raw !== 'object') return defaults;

  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const winPos =
    raw.window &&
    typeof raw.window === 'object' &&
    Number.isFinite(raw.window.x) &&
    Number.isFinite(raw.window.y)
      ? { x: Math.round(raw.window.x), y: Math.round(raw.window.y) }
      : null;

  let pets;
  if (Array.isArray(raw.pets) && raw.pets.length > 0) {
    pets = raw.pets.slice(0, 2).map((p) => sanitizePet(p, now));
  } else {
    // Migrate v1..v7 single-pet root fields into pets[0]
    const migratedPet = sanitizePet(
      {
        id: 'pet-1',
        name: raw.petName === 'Bolt' ? 'Cybercat' : raw.petName || 'Cybercat',
        baseHue: 180,
        createdAt: raw.createdAt,
        lastSeenAt: raw.lastSeenAt,
        lastInteractionAt: raw.lastInteractionAt,
        lastEngagedAt: raw.lastEngagedAt,
        lastUserMessageAt: raw.lastUserMessageAt,
        lastTraitUpdateAt: raw.lastTraitUpdateAt,
        lastAbandonedAt: raw.lastAbandonedAt,
        lastWakeAt: raw.lastWakeAt,
        dailyChatDate: raw.dailyChatDate,
        dailyChatCount: raw.dailyChatCount,
        balancedDayAwarded: raw.balancedDayAwarded,
        stats: raw.stats,
        traits: raw.traits,
        proactive: raw.proactive,
        awareness: raw.awareness,
        interactions: raw.interactions,
        facts: raw.facts,
        recentMessages: raw.recentMessages,
      },
      now
    );
    pets = [migratedPet];
  }

  const activeExists = pets.some((p) => p.id === raw.activeChatPetId);
  const activeChatPetId = activeExists ? raw.activeChatPetId : pets[0].id;
  const firstRunAt =
    typeof raw.firstRunAt === 'number'
      ? raw.firstRunAt
      : typeof pets[0]?.proactive?.firstRunAt === 'number'
        ? pets[0].proactive.firstRunAt
        : now;

  const retiredPets = Array.isArray(raw.retiredPets)
    ? raw.retiredPets.map((p) => sanitizePet(p, now))
    : [];

  return {
    version: STATE_VERSION,
    window: winPos,
    settings: {
      muted: typeof settings.muted === 'boolean' ? settings.muted : defaults.settings.muted,
      volume:
        typeof settings.volume === 'number' && Number.isFinite(settings.volume)
          ? Math.max(0, Math.min(1, settings.volume))
          : defaults.settings.volume,
      timeAwareness:
        typeof settings.timeAwareness === 'boolean'
          ? settings.timeAwareness
          : defaults.settings.timeAwareness,
      sleepHours: sanitizeSleepHours(settings.sleepHours, defaults.settings.sleepHours),
      proactiveEnabled:
        typeof settings.proactiveEnabled === 'boolean'
          ? settings.proactiveEnabled
          : defaults.settings.proactiveEnabled,
      awarenessEnabled:
        typeof settings.awarenessEnabled === 'boolean'
          ? settings.awarenessEnabled
          : defaults.settings.awarenessEnabled,
      avoidTextCaret:
        typeof settings.avoidTextCaret === 'boolean'
          ? settings.avoidTextCaret
          : defaults.settings.avoidTextCaret,
      avoidTextCaretMode:
        settings.avoidTextCaretMode === 'off' || settings.avoidTextCaretMode === 'typing' || settings.avoidTextCaretMode === 'always'
          ? settings.avoidTextCaretMode
          : (settings.avoidTextCaret === false ? 'off' : 'typing'),
      reducedMotion:
        typeof settings.reducedMotion === 'boolean'
          ? settings.reducedMotion
          : defaults.settings.reducedMotion,
      llm: {
        model:
          typeof settings.llm?.model === 'string' && settings.llm.model.trim()
            ? settings.llm.model.trim()
            : defaults.settings.llm.model,
        numCtx:
          Number.isFinite(settings.llm?.numCtx) && settings.llm.numCtx >= 512
            ? Math.round(settings.llm.numCtx)
            : defaults.settings.llm.numCtx,
        firstTokenTimeoutMs:
          Number.isFinite(settings.llm?.firstTokenTimeoutMs) && settings.llm.firstTokenTimeoutMs >= 1000
            ? settings.llm.firstTokenTimeoutMs
            : defaults.settings.llm.firstTokenTimeoutMs,
        totalTimeoutMs:
          Number.isFinite(settings.llm?.totalTimeoutMs) && settings.llm.totalTimeoutMs >= 5000
            ? settings.llm.totalTimeoutMs
            : defaults.settings.llm.totalTimeoutMs,
        circuitBreakerThreshold:
          Number.isFinite(settings.llm?.circuitBreakerThreshold) && settings.llm.circuitBreakerThreshold >= 1
            ? Math.round(settings.llm.circuitBreakerThreshold)
            : defaults.settings.llm.circuitBreakerThreshold,
        circuitBreakerProbeMs:
          Number.isFinite(settings.llm?.circuitBreakerProbeMs) && settings.llm.circuitBreakerProbeMs >= 5000
            ? settings.llm.circuitBreakerProbeMs
            : defaults.settings.llm.circuitBreakerProbeMs,
      },
      coding: sanitizeCodingSettings(settings.coding),
    },
    firstRunAt,
    activeChatPetId,
    globalProactive: normalizeGlobalProactive(
      raw.globalProactive || {
        lastProactiveAt: pets[0]?.proactive?.lastProactiveAt ?? null,
        hourlyTimestamps: pets[0]?.proactive?.hourlyTimestamps ?? [],
      },
      now
    ),
    banter: normalizeGlobalProactive(raw.banter, now),
    activityAwareness: sanitizeActivityAwareness(raw.activityAwareness),
    promptLibrary: sanitizePromptLibrary(raw.promptLibrary),
    commandLibrary: sanitizeCommandLibrary(raw.commandLibrary),
    pets,
    retiredPets,
  };
}

function getPetById(petId = persistedState?.activeChatPetId, state = persistedState) {
  if (!state || !Array.isArray(state.pets) || state.pets.length === 0) return null;
  if (petId) {
    const match = state.pets.find((p) => p.id === petId);
    if (match) return match;
  }
  return state.pets[0];
}

function getActivePet(state = persistedState) {
  return getPetById(state?.activeChatPetId, state);
}

// Pure trait decay toward baseline 30 (~0.1/hr), computed from elapsedMs since lastTraitUpdateAt
function applyTraitDecay(traits, elapsedMs) {
  const clampedMs = Math.max(0, Number(elapsedMs) || 0);
  const step = (clampedMs / 3600000) * TRAIT_DECAY_PER_HOUR;
  const next = sanitizeTraits(traits);

  for (const name of TRAIT_NAMES) {
    const cur = next[name];
    const diff = TRAIT_BASELINE - cur;
    const move = Math.min(Math.abs(diff), step);
    next[name] = Number(clamp(cur + Math.sign(diff) * move, 0, 100).toFixed(2));
  }
  return next;
}

// Pure discrete trait evolution with single-pass opposition rules
function evolveTraits(traits, event) {
  const next = sanitizeTraits(traits);
  const type = typeof event === 'string' ? event : event?.type;
  const changed = [];

  switch (type) {
    case 'user_message':
      next.chatty += 1;
      next.curious += 0.5;
      break;
    case 'user_message_long':
      next.curious += 0.5;
      break;
    case 'quick_exchange':
      next.chatty += 0.5;
      break;
    case 'welcome_back_after_absence': {
      const elapsedMs = Math.max(0, Number(event?.elapsedMs) || 0);
      if (elapsedMs > 8 * 3600000) {
        next.clingy += 2;
      }
      if (elapsedMs > 24 * 3600000) {
        next.grumpy += 1;
      }
      break;
    }
    case 'rude_wake':
      next.grumpy += 0.5;
      break;
    case 'balanced_day':
      next.chill += 1;
      break;
    case 'abandoned_day':
      next.grumpy += 2;
      next.clingy += 1;
      break;
    default:
      break;
  }

  // Opposition rules applied ONCE per update (never in a loop)
  if (next.grumpy > 60) next.chill -= 0.5;
  if (next.chill > 60) next.grumpy -= 0.5;
  if (next.clingy > 60) next.chill -= 0.5;
  if (next.chill > 60) next.clingy -= 0.5;

  for (const name of TRAIT_NAMES) {
    next[name] = Number(clamp(next[name], 0, 100).toFixed(2));
    if (next[name] !== traits[name]) {
      changed.push(`${name} ${next[name].toFixed(1)}`);
    }
  }

  if (changed.length > 0) {
    console.log(`evolveTraits: ${type} -> ${changed.join(', ')}`);
  }
  return next;
}

function checkAbandonedDays(state, now = Date.now()) {
  const lastMsgOrSeen = state.lastUserMessageAt ?? state.lastInteractionAt ?? state.createdAt ?? now;
  const anchor =
    state.lastAbandonedAt === null
      ? lastMsgOrSeen
      : Math.max(state.lastAbandonedAt, lastMsgOrSeen);
  const gapMs = Math.max(0, now - anchor);
  const fullDays = Math.floor(gapMs / ONE_DAY_MS);
  if (fullDays <= 0) return state;

  let nextTraits = state.traits;
  for (let i = 0; i < fullDays; i += 1) {
    nextTraits = evolveTraits(nextTraits, { type: 'abandoned_day' });
  }
  return {
    ...state,
    traits: nextTraits,
    lastAbandonedAt: anchor + fullDays * ONE_DAY_MS,
    lastTraitUpdateAt: now,
  };
}

function getEffectiveLocalDate() {
  if (typeof timeOverrideMinutes === 'number') {
    const d = new Date();
    d.setHours(Math.floor(timeOverrideMinutes / 60), timeOverrideMinutes % 60, 0, 0);
    return d;
  }
  return new Date();
}

function getResolvedPeriodRanges(settings = persistedState?.settings) {
  const sleepHours = settings?.sleepHours || { start: 22, end: 7 };
  const nightStart = Number.isFinite(sleepHours.start) ? ((sleepHours.start % 24) + 24) % 24 : 22;
  const wakeEnd = Number.isFinite(sleepHours.end) ? ((sleepHours.end % 24) + 24) % 24 : 7;
  const rawMorningStart = wakeEnd === 7 ? TIME_CONFIG.periods.morning.start : wakeEnd;
  const morningStart = clamp(rawMorningStart, 4, TIME_CONFIG.periods.midday.start - 1);
  const lateNightStart = (nightStart + 3) % 24;

  return {
    morning:    { ...TIME_CONFIG.periods.morning,    start: morningStart, end: TIME_CONFIG.periods.midday.start },
    midday:     { ...TIME_CONFIG.periods.midday },
    afternoon:  { ...TIME_CONFIG.periods.afternoon },
    evening:    { ...TIME_CONFIG.periods.evening,    end: nightStart },
    night:      { ...TIME_CONFIG.periods.night,      start: nightStart, end: lateNightStart },
    late_night: { ...TIME_CONFIG.periods.late_night, start: lateNightStart, end: morningStart },
  };
}

function isHourInRange(hour, start, end) {
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

// Pure time-period lookup using local time (never UTC)
function getTimePeriod(date = getEffectiveLocalDate(), settings = persistedState?.settings) {
  if (settings && settings.timeAwareness === false) {
    return 'midday';
  }
  const hour = date.getHours();
  const ranges = getResolvedPeriodRanges(settings);
  for (const name of PERIOD_ORDER) {
    const r = ranges[name];
    if (isHourInRange(hour, r.start, r.end)) {
      return name;
    }
  }
  return 'midday';
}

function getTimePeriodInfo(date = getEffectiveLocalDate(), settings = persistedState?.settings) {
  const period = getTimePeriod(date, settings);
  const ranges = getResolvedPeriodRanges(settings);
  const cfg = ranges[period] || TIME_CONFIG.periods.midday;

  const curIdx = PERIOD_ORDER.indexOf(period);
  const nextPeriod = PERIOD_ORDER[(curIdx + 1) % PERIOD_ORDER.length];

  const curMinutes = date.getHours() * 60 + date.getMinutes();
  const endMinutes = cfg.end * 60;
  let minutesUntilNext = endMinutes - curMinutes;
  if (minutesUntilNext <= 0) minutesUntilNext += 24 * 60;

  return {
    period,
    nextPeriod: settings?.timeAwareness === false ? 'midday' : nextPeriod,
    minutesUntilNext: settings?.timeAwareness === false ? 0 : minutesUntilNext,
    sleepMs: cfg.sleepMs,
    speedMult: cfg.speedMult,
    energyDecayMult: cfg.energyDecayMult,
    brightnessMult: cfg.brightnessMult,
    bobFreqMult: cfg.bobFreqMult,
    timeAwareness: settings?.timeAwareness !== false,
    overridden: typeof timeOverrideMinutes === 'number',
  };
}

// Pure decay function: single source of truth for load-time and slow in-session drift
function applyDecay(
  state,
  elapsedMs,
  { isAsleep = false, isStartup = false, energyDecayMult = 1 } = {}
) {
  const clampedMs = Math.max(0, Number(elapsedMs) || 0);
  const elapsedMin = clampedMs / 60000;
  const elapsedHours = clampedMs / 3600000;

  const useSleepEnergyRate = isAsleep || elapsedHours > 2;
  const baseEnergyLoss = useSleepEnergyRate ? elapsedMin / 6 : elapsedMin / 2;
  const energyLoss = baseEnergyLoss * (Number.isFinite(energyDecayMult) ? energyDecayMult : 1);
  const hungerGain = elapsedMin / 3;

  const baselineMood = 60;
  const currentMood = state.stats.mood;
  const moodDriftStep = Math.min(Math.abs(baselineMood - currentMood), elapsedMin / 15);
  let nextMood = currentMood + Math.sign(baselineMood - currentMood) * moodDriftStep;

  if (isStartup && elapsedHours > 8) {
    nextMood -= 20;
  }

  return {
    ...state,
    stats: {
      energy: Number(clamp(state.stats.energy - energyLoss, 0, 100).toFixed(2)),
      hunger: Number(clamp(state.stats.hunger + hungerGain, 0, 100).toFixed(2)),
      mood: Number(clamp(nextMood, 0, 100).toFixed(2)),
    },
  };
}

function migrateDevStateIfNeeded() {
  if (!app.isPackaged) return;
  const targetPath = getStateFilePath();
  if (fs.existsSync(targetPath)) return;

  const appDataDir = app.getPath('appData');
  const candidates = [
    path.join(appDataDir, 'desktop-pet', 'pet-state.json'),
    path.join(appDataDir, 'Electron', 'pet-state.json'),
  ];

  for (const srcPath of candidates) {
    if (fs.existsSync(srcPath)) {
      try {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.copyFileSync(srcPath, targetPath);
        console.log(`[State] Migrated dev pet-state.json from ${srcPath} -> ${targetPath}`);
        return;
      } catch (err) {
        console.warn('[State] Failed to migrate dev state:', err.message);
      }
    }
  }
}

function loadPetState() {
  const statePath = getStateFilePath();
  const now = Date.now();

  if (!fs.existsSync(statePath)) {
    console.warn('[State] pet-state.json not found, initializing defaults at', statePath);
    const fresh = createDefaultState(now);
    return { state: fresh, elapsedMs: 0 };
  }

  try {
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    const prevVersion = parsed && typeof parsed.version === 'number' ? parsed.version : 1;

    if (!parsed || prevVersion < STATE_VERSION) {
      const backupFileName = getBackupFilenameForVersion(prevVersion);
      const backupPath = path.join(path.dirname(statePath), backupFileName);
      try {
        fs.writeFileSync(backupPath, raw, 'utf8');
        console.log(`[State] Migrating v${prevVersion} -> v${STATE_VERSION}; backed up to ${backupPath}`);
      } catch (backupErr) {
        console.warn('[State] Failed to write backup before migration:', backupErr.message);
      }
    }

    const clean = sanitizeState(parsed, now);
    if (!clean.window) {
      clean.window = getCenteredWindowPosition();
    }

    const startupTimeInfo = getTimePeriodInfo(getEffectiveLocalDate(), clean.settings);
    let maxElapsedMs = 0;
    clean.pets = clean.pets.map((pet) => {
      const petElapsedMs = Math.max(0, now - pet.lastSeenAt);
      maxElapsedMs = Math.max(maxElapsedMs, petElapsedMs);
      let nextPet = applyDecay(pet, petElapsedMs, {
        isAsleep: false,
        isStartup: true,
        energyDecayMult: startupTimeInfo.energyDecayMult,
      });
      const traitElapsedMs = Math.max(0, now - pet.lastTraitUpdateAt);
      nextPet.traits = applyTraitDecay(nextPet.traits, traitElapsedMs);
      nextPet.lastTraitUpdateAt = now;
      nextPet = checkAbandonedDays(nextPet, now);
      nextPet.proactive = normalizeProactiveForNow(nextPet.proactive, now, { logRollover: true });
      // Ensure pet launches awake with normal mood & energy instead of trapped in low-energy sleep
      nextPet.stats.energy = Math.max(nextPet.stats.energy, 70);
      nextPet.stats.mood = Math.max(nextPet.stats.mood, 70);
      nextPet.lastSeenAt = now;
      return nextPet;
    });
    clean.globalProactive = normalizeGlobalProactive(clean.globalProactive, now);
    return { state: clean, elapsedMs: maxElapsedMs };
  } catch (err) {
    console.warn('[State] Corrupt pet-state.json, using defaults:', err.message);
    return { state: createDefaultState(now), elapsedMs: 0 };
  }
}

function flushSaveSync() {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!persistedState) return;

  const statePath = getStateFilePath();
  const tmpPath = `${statePath}.tmp`;
  const now = Date.now();
  persistedState = {
    ...persistedState,
    pets: persistedState.pets.map((pet) => ({
      ...pet,
      lastSeenAt: now,
      recentMessages: trimRecentMessages(pet.recentMessages, now),
    })),
  };

  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    if (fs.existsSync(statePath)) {
      const bak1 = `${statePath}.bak.1`;
      const bak2 = `${statePath}.bak.2`;
      const bak3 = `${statePath}.bak.3`;
      try {
        if (fs.existsSync(bak2)) fs.copyFileSync(bak2, bak3);
        if (fs.existsSync(bak1)) fs.copyFileSync(bak1, bak2);
        fs.copyFileSync(statePath, bak1);
      } catch {
        // Non-fatal backup rotation error
      }
    }
    fs.writeFileSync(tmpPath, JSON.stringify(persistedState, null, 2), 'utf8');
    fs.renameSync(tmpPath, statePath);
  } catch (err) {
    console.error('[State] Failed to write pet-state.json:', err.message);
  }
}

function scheduleSave() {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSaveSync();
  }, SAVE_DEBOUNCE_MS);
}

function mergeStateDiff(diff) {
  if (!persistedState || !diff || typeof diff !== 'object') return;
  const now = Date.now();

  if (
    diff.window &&
    typeof diff.window === 'object' &&
    Number.isFinite(diff.window.x) &&
    Number.isFinite(diff.window.y)
  ) {
    persistedState.window = {
      x: Math.round(diff.window.x),
      y: Math.round(diff.window.y),
    };
  }

  if (diff.settings && typeof diff.settings === 'object') {
    const s = diff.settings;
    persistedState.settings = {
      ...persistedState.settings,
      ...(typeof s.muted === 'boolean' ? { muted: s.muted } : {}),
      ...(typeof s.volume === 'number' && Number.isFinite(s.volume)
        ? { volume: Math.max(0, Math.min(1, s.volume)) }
        : {}),
      ...(typeof s.timeAwareness === 'boolean' ? { timeAwareness: s.timeAwareness } : {}),
      ...(s.sleepHours !== undefined
        ? { sleepHours: sanitizeSleepHours(s.sleepHours, persistedState.settings.sleepHours) }
        : {}),
      ...(typeof s.proactiveEnabled === 'boolean'
        ? { proactiveEnabled: s.proactiveEnabled }
        : {}),
      ...(typeof s.awarenessEnabled === 'boolean'
        ? { awarenessEnabled: s.awarenessEnabled }
        : {}),
      ...(typeof s.avoidTextCaret === 'boolean'
        ? { avoidTextCaret: s.avoidTextCaret }
        : {}),
      ...(s.avoidTextCaretMode === 'off' || s.avoidTextCaretMode === 'typing' || s.avoidTextCaretMode === 'always'
        ? { avoidTextCaretMode: s.avoidTextCaretMode }
        : {}),
      ...(typeof s.reducedMotion === 'boolean'
        ? { reducedMotion: s.reducedMotion }
        : {}),
      ...(s.llm && typeof s.llm === 'object'
        ? {
            llm: {
              ...persistedState.settings.llm,
              ...(typeof s.llm.model === 'string' && s.llm.model.trim()
                ? { model: s.llm.model.trim() }
                : {}),
              ...(Number.isFinite(s.llm.numCtx) && s.llm.numCtx >= 512
                ? { numCtx: Math.round(s.llm.numCtx) }
                : {}),
              ...(Number.isFinite(s.llm.firstTokenTimeoutMs) && s.llm.firstTokenTimeoutMs >= 1000
                ? { firstTokenTimeoutMs: s.llm.firstTokenTimeoutMs }
                : {}),
              ...(Number.isFinite(s.llm.totalTimeoutMs) && s.llm.totalTimeoutMs >= 5000
                ? { totalTimeoutMs: s.llm.totalTimeoutMs }
                : {}),
              ...(Number.isFinite(s.llm.circuitBreakerThreshold) && s.llm.circuitBreakerThreshold >= 1
                ? { circuitBreakerThreshold: Math.round(s.llm.circuitBreakerThreshold) }
                : {}),
              ...(Number.isFinite(s.llm.circuitBreakerProbeMs) && s.llm.circuitBreakerProbeMs >= 5000
                ? { circuitBreakerProbeMs: s.llm.circuitBreakerProbeMs }
                : {}),
            },
          }
        : {}),
    };
  }

  if (typeof diff.activeChatPetId === 'string') {
    const exists = persistedState.pets.some((p) => p.id === diff.activeChatPetId);
    if (exists) {
      persistedState.activeChatPetId = diff.activeChatPetId;
    }
  }

  const mergePetFields = (pet, petDiff) => {
    if (!pet || !petDiff || typeof petDiff !== 'object') return;
    if (
      petDiff.position &&
      typeof petDiff.position === 'object' &&
      Number.isFinite(petDiff.position.x) &&
      Number.isFinite(petDiff.position.y)
    ) {
      pet.position = {
        x: Math.round(petDiff.position.x),
        y: Math.round(petDiff.position.y),
      };
    }

    if (petDiff.stats && typeof petDiff.stats === 'object') {
      pet.stats = {
        energy: clamp(
          Number.isFinite(petDiff.stats.energy) ? petDiff.stats.energy : pet.stats.energy,
          0,
          100
        ),
        hunger: clamp(
          Number.isFinite(petDiff.stats.hunger) ? petDiff.stats.hunger : pet.stats.hunger,
          0,
          100
        ),
        mood: clamp(
          Number.isFinite(petDiff.stats.mood) ? petDiff.stats.mood : pet.stats.mood,
          0,
          100
        ),
      };
    }

    if (petDiff.lastWakeAt === null || typeof petDiff.lastWakeAt === 'number') {
      pet.lastWakeAt = petDiff.lastWakeAt;
    }
    if (typeof petDiff.lastEngagedAt === 'number') {
      pet.lastEngagedAt = petDiff.lastEngagedAt;
    }
    if (typeof petDiff.lastInteractionAt === 'number') {
      pet.lastInteractionAt = petDiff.lastInteractionAt;
    }
    if (petDiff.interactions && typeof petDiff.interactions === 'object') {
      pet.interactions = sanitizeInteractions({
        ...pet.interactions,
        ...petDiff.interactions,
      });
    }
    if (petDiff.facts && typeof petDiff.facts === 'object') {
      pet.facts = {
        userName:
          petDiff.facts.userName === null
            ? null
            : typeof petDiff.facts.userName === 'string' && petDiff.facts.userName.trim()
              ? petDiff.facts.userName.trim()
              : pet.facts.userName,
        likes: Array.isArray(petDiff.facts.likes)
          ? petDiff.facts.likes.filter((x) => typeof x === 'string' && x.trim()).slice(0, MAX_LIKES)
          : pet.facts.likes,
        notes: Array.isArray(petDiff.facts.notes)
          ? petDiff.facts.notes.filter((x) => typeof x === 'string' && x.trim()).slice(0, 20)
          : pet.facts.notes,
      };
    }
    if (Array.isArray(petDiff.recentMessages)) {
      pet.recentMessages = trimRecentMessages(petDiff.recentMessages, now);
    }
    pet.lastSeenAt = now;
  };

  if (Array.isArray(diff.pets)) {
    for (const petDiff of diff.pets) {
      if (petDiff && typeof petDiff.id === 'string') {
        mergePetFields(getPetById(petDiff.id), petDiff);
      }
    }
  } else {
    mergePetFields(getPetById(diff.petId || persistedState.activeChatPetId), diff);
  }
}

const PROACTIVE_EVENTS = [
  {
    id: 'return-from-away',
    priority: 5,
    cooldownMs: 30 * 60 * 1000,
    canFire(ctx) {
      return (
        ctx.prevSystemIdleSec > PROACTIVE_CONFIG.awayThresholdSec &&
        ctx.curSystemIdleSec < PROACTIVE_CONFIG.returnActiveThresholdSec
      );
    },
    buildPrompt(ctx, now = Date.now()) {
      const mins = Math.max(10, Math.round(ctx.prevSystemIdleSec / 60));
      const lastMeetEnd = ctx.state?.awareness?.lastMeetingEndedAt;
      const canFlourish =
        ctx.state?.settings?.awarenessEnabled !== false &&
        typeof lastMeetEnd === 'number' &&
        now - lastMeetEnd <= AWARENESS_CONFIG.meetingFlourishWindowMs &&
        (lastMeetingFlourishAt === null ||
          now - lastMeetingFlourishAt >= AWARENESS_CONFIG.meetingFlourishCooldownMs);
      const flourishPrefix = canFlourish
        ? "They just wrapped up a call/meeting (you can briefly note it, e.g. 'That was a long call.'). "
        : '';
      return `${flourishPrefix}The user just came back to the desk after ${mins} minutes. Greet them briefly, in character.`;
    },
  },
  {
    id: 'hunger-critical',
    priority: 3,
    cooldownMs: 90 * 60 * 1000,
    canFire(ctx) {
      return (
        ctx.prevHunger !== null &&
        ctx.prevHunger <= PROACTIVE_CONFIG.hungerRisingEdge &&
        ctx.state.stats.hunger > PROACTIVE_CONFIG.hungerRisingEdge
      );
    },
    buildPrompt() {
      return "You're very hungry. Complain briefly, in character.";
    },
  },
  {
    id: 'late-night-checkin',
    priority: 3,
    cooldownMs: 120 * 60 * 1000,
    canFire(ctx) {
      return (
        ctx.timePeriod === 'late_night' &&
        ctx.curSystemIdleSec < PROACTIVE_CONFIG.lateNightIdleSec &&
        !ctx.firedThisLateNight
      );
    },
    buildPrompt(ctx) {
      const displayHour = ctx.localHour === 0 ? 12 : ctx.localHour;
      return `It's ${displayHour}am and the user is still awake. Nudge them to sleep, in character, gently.`;
    },
  },
  {
    id: 'boredom',
    priority: 2,
    cooldownMs: 45 * 60 * 1000,
    canFire(ctx, now) {
      const anchor = ctx.state.lastEngagedAt || ctx.state.createdAt || now;
      return (
        now - anchor >= PROACTIVE_CONFIG.boredomMs &&
        ctx.curSystemIdleSec < PROACTIVE_CONFIG.dndIdleSec
      );
    },
    buildPrompt() {
      return 'Nothing has happened for 45 minutes. Say a short, lonely thing.';
    },
  },
  {
    id: 'long-focus',
    priority: 2,
    cooldownMs: 3 * 60 * 60 * 1000,
    canFire(ctx, now) {
      const awareness = ctx.awareness || {};
      if (awareness.isMeeting || awareness.isFullscreen) return false;
      if (ctx.curSystemIdleSec >= PROACTIVE_CONFIG.dndIdleSec) return false;

      const lastProactiveAt = ctx.state.proactive?.lastProactiveAt;
      if (
        typeof lastProactiveAt === 'number' &&
        now - lastProactiveAt < PROACTIVE_CONFIG.longFocusIntervalMs
      ) {
        return false;
      }

      const hasCodingStreak =
        awareness.confidence === 'high' &&
        codingStreakTicks >= PROACTIVE_CONFIG.longFocusStreakTicks;
      const chatAnchor = ctx.state.lastUserMessageAt || ctx.state.createdAt || now;
      const noChat90m = now - chatAnchor >= PROACTIVE_CONFIG.longFocusIntervalMs;
      return hasCodingStreak || noChat90m;
    },
    buildPrompt() {
      return 'The user has been working heads-down for a long time. Suggest taking a short stretch break, gently and in character.';
    },
  },
].sort((a, b) => b.priority - a.priority);

function execFileAsync(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, options, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function normalizeAppName(rawName) {
  if (!rawName || typeof rawName !== 'string') return null;
  const cleaned = rawName.trim().replace(/\.exe$/i, '').toLowerCase();
  if (!cleaned) return null;
  if (
    [
      'windowsterminal',
      'wt',
      'pwsh',
      'powershell',
      'cmd',
      'alacritty',
      'wezterm-gui',
      'hyper',
      'iterm2',
      'terminal',
    ].includes(cleaned)
  ) {
    return 'terminal';
  }
  if (['code', 'code - insiders', 'cursor', 'windsurf'].includes(cleaned)) {
    return 'code';
  }
  if (['ms-teams', 'teams'].includes(cleaned)) {
    return 'teams';
  }
  if (cleaned === 'msedge') return 'edge';
  return cleaned;
}

function parseTasklistMeetingProcesses(stdout) {
  const found = new Set();
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('"')) continue;
    const endQuote = line.indexOf('"', 1);
    if (endQuote === -1) continue;
    const procName = line.slice(1, endQuote).toLowerCase();
    if (AWARENESS_CONFIG.meetingProcesses.includes(procName)) {
      found.add(procName);
    }
  }
  return Array.from(found);
}

function buildWindowsProbePsScript(checkFullscreen) {
  const fsFlag = checkFullscreen ? '$true' : '$false';
  return `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@
$hwnd = [WinProbe]::GetForegroundWindow()
$fgApp = $null; $fgTitle = $null; $isFs = $null
if ($hwnd -ne [IntPtr]::Zero) {
  $sb = New-Object System.Text.StringBuilder 512
  [void][WinProbe]::GetWindowText($hwnd, $sb, $sb.Capacity)
  $fgTitle = $sb.ToString()
  [uint32]$pidVal = 0
  [void][WinProbe]::GetWindowThreadProcessId($hwnd, [ref]$pidVal)
  $proc = Get-Process -Id $pidVal -ErrorAction SilentlyContinue
  if ($proc) { $fgApp = $proc.ProcessName }
  if (${fsFlag}) {
    $r = New-Object WinProbe+RECT
    if ([WinProbe]::GetWindowRect($hwnd, [ref]$r)) {
      $bounds = [System.Windows.Forms.Screen]::FromHandle($hwnd).Bounds
      $style = [WinProbe]::GetWindowLong($hwnd, -16)
      $hasCaption = ($style -band 0x00C00000) -eq 0x00C00000
      $coversMonitor = ($bounds.Width -gt 0 -and $bounds.Height -gt 0 -and $r.Left -le $bounds.Left -and $r.Top -le $bounds.Top -and ($r.Right - $r.Left) -ge $bounds.Width -and ($r.Bottom - $r.Top) -ge $bounds.Height)
      $isFs = [bool]($coversMonitor -and (-not $hasCaption))
    }
  }
}
$mTitles = @(Get-Process -Name zoom,teams,ms-teams,discord,slack,webex -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ForEach-Object { @{ name = $_.ProcessName; title = $_.MainWindowTitle } })
@{ fgApp = $fgApp; fgTitle = $fgTitle; isFullscreen = $isFs; meetingWindows = $mTitles } | ConvertTo-Json -Compress -Depth 3
`.trim();
}

function logAwarenessErrorOncePerMin(msg) {
  const now = Date.now();
  if (now - awarenessLastErrorLogAt >= 60000) {
    awarenessLastErrorLogAt = now;
    console.warn(`[Awareness] ${msg}`);
  }
}

async function probeWindowsAwareness({ isIdle, now }) {
  try {
    if (!psHost) {
      psHost = new PersistentPowerShellHost({
        onSpawn: () => diagnosticsCollector?.recordProbeRun(),
      });
    }
    const sample = await psHost.sample();
    if (typeof sample.onBattery === 'boolean') {
      lastBatteryState = {
        onBattery: sample.onBattery,
        batteryPct: typeof sample.batteryPct === 'number' ? sample.batteryPct : null,
      };
    }

    const activeApp = normalizeAppName(sample.app);
    const activeTitle =
      typeof sample.title === 'string' && sample.title.trim() ? sample.title.trim() : null;
    if (typeof sample.fullscreen === 'boolean') {
      lastKnownFullscreen = sample.fullscreen;
    } else {
      lastKnownFullscreen = null;
    }

    const isMeeting = Boolean(sample.meeting);
    const confidence = sample.confidence || (activeApp ? 'high' : 'low');

    return {
      activeApp,
      activeTitle,
      isFullscreen: lastKnownFullscreen,
      isMeeting,
      isIdle,
      confidence,
      onBattery: lastBatteryState.onBattery,
      batteryPct: lastBatteryState.batteryPct,
      ts: now,
    };
  } catch (err) {
    logAwarenessErrorOncePerMin(`Probe failed: ${err?.message || err}`);
    lastKnownFullscreen = null;
    return {
      activeApp: null,
      activeTitle: null,
      isFullscreen: null,
      isMeeting: false,
      isIdle,
      confidence: 'none',
      ts: now,
    };
  }
}

async function probeNonWindowsAwareness({ isIdle, now }) {
  if (process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland') {
    return {
      activeApp: null,
      activeTitle: null,
      isFullscreen: null,
      isMeeting: false,
      isIdle: false,
      confidence: 'none',
      ts: now,
    };
  }

  try {
    // Optional dependency on macOS/Linux; never crash if absent
    const activeWin = require('electron-active-window');
    if (activeWin && typeof activeWin.getActiveWindow === 'function') {
      const info = await activeWin.getActiveWindow();
      const rawApp = info?.windowClass || info?.app || info?.owner?.name || null;
      const activeApp = normalizeAppName(rawApp);
      const activeTitle =
        typeof info?.windowName === 'string' && info.windowName.trim()
          ? info.windowName.trim()
          : null;
      const isMeetingApp =
        activeApp && ['zoom', 'teams', 'discord', 'slack', 'webex'].includes(activeApp);
      const isMeeting = Boolean(
        isMeetingApp && activeTitle && AWARENESS_CONFIG.meetingKeywordsRegex.test(activeTitle)
      );
      return {
        activeApp,
        activeTitle,
        isFullscreen: null,
        isMeeting,
        isIdle,
        confidence: activeApp ? 'high' : 'none',
        ts: now,
      };
    }
  } catch (_err) {
    // Optional native module missing or failed; degrade cleanly to idle-only
  }

  return {
    activeApp: null,
    activeTitle: null,
    isFullscreen: null,
    isMeeting: false,
    isIdle,
    confidence: 'none',
    ts: now,
  };
}

function getAwarenessNowLabel(snapshot = currentAwareness) {
  if (persistedState?.settings?.awarenessEnabled === false) return 'disabled';
  if (!snapshot || snapshot.confidence === 'none') return 'unknown';
  if (snapshot.isMeeting && snapshot.confidence === 'high') return 'meeting';
  if (snapshot.isFullscreen && snapshot.confidence === 'high') return 'fullscreen';
  if (snapshot.isIdle) return 'idle';
  return 'working';
}

function applyAwarenessTransitions(snapshot, now = Date.now()) {
  if (!persistedState) return;

  const isMeetingHigh = Boolean(snapshot.isMeeting && snapshot.confidence === 'high');
  const isFullscreenHigh = Boolean(snapshot.isFullscreen === true && snapshot.confidence === 'high');

  if (isMeetingHigh) {
    if (meetingGraceTimer !== null) {
      clearTimeout(meetingGraceTimer);
      meetingGraceTimer = null;
    }
    if (meetingEscapeOverride) {
      // Escape hatch kept window visible for one cycle; re-arm meeting hiding on this tick
      meetingEscapeOverride = false;
    }
    if (!hiddenByMeeting) {
      hiddenByMeeting = true;
      hideWindowToTray();
      if (tray) tray.setToolTip('Cybercat is quiet (meeting)');
    }
  } else {
    meetingEscapeOverride = false;
    if (hiddenByMeeting && meetingGraceTimer === null) {
      meetingGraceTimer = setTimeout(() => {
        meetingGraceTimer = null;
        hiddenByMeeting = false;
        if (persistedState && Array.isArray(persistedState.pets)) {
          const endedAt = Date.now();
          for (const pet of persistedState.pets) {
            pet.awareness = {
              ...pet.awareness,
              lastMeetingEndedAt: endedAt,
            };
          }
          scheduleSave();
        }
        if (tray) tray.setToolTip('Cybercat — Desktop Pet');
        showWindowFromTray();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('pet:meeting-ended');
        }
      }, AWARENESS_CONFIG.meetingReturnGraceMs);
    }
  }

  if (wasFullscreenActive && !isFullscreenHigh && Array.isArray(persistedState.pets)) {
    for (const pet of persistedState.pets) {
      pet.awareness = {
        ...pet.awareness,
        lastFullscreenEndedAt: now,
      };
    }
  }
  wasFullscreenActive = isFullscreenHigh;

  if (
    snapshot.confidence === 'high' &&
    !snapshot.isIdle &&
    !isMeetingHigh &&
    !isFullscreenHigh &&
    AWARENESS_CONFIG.codingApps.includes(snapshot.activeApp)
  ) {
    codingStreakTicks += 1;
  } else {
    codingStreakTicks = 0;
  }
}

const ScreenAwareness = {
  async probe(now = Date.now(), { curSystemIdleSec = null } = {}) {
    if (persistedState?.settings?.awarenessEnabled === false) {
      currentAwareness = {
        activeApp: null,
        activeTitle: null,
        isFullscreen: null,
        isMeeting: false,
        isIdle: false,
        confidence: 'none',
        ts: now,
      };
      codingStreakTicks = 0;
      wasFullscreenActive = false;
      if (meetingGraceTimer !== null) {
        clearTimeout(meetingGraceTimer);
        meetingGraceTimer = null;
      }
      if (hiddenByMeeting) {
        hiddenByMeeting = false;
        if (tray) tray.setToolTip('Cybercat — Desktop Pet');
        showWindowFromTray();
      }
      return currentAwareness;
    }

    const idleSec =
      typeof curSystemIdleSec === 'number' ? curSystemIdleSec : safeGetSystemIdleTime();
    const isIdle =
      process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland'
        ? false
        : idleSec > PROACTIVE_CONFIG.dndIdleSec;

    let snapshot;
    if (awarenessForcedMode) {
      snapshot = {
        activeApp:
          awarenessForcedMode === 'code'
            ? 'code'
            : awarenessForcedMode === 'meeting'
              ? 'zoom'
              : awarenessForcedMode === 'fullscreen'
                ? 'chrome'
                : 'explorer',
        activeTitle:
          awarenessForcedMode === 'meeting'
            ? 'Weekly Sync Meeting'
            : awarenessForcedMode === 'fullscreen'
              ? 'Fullscreen Video'
              : null,
        isFullscreen: awarenessForcedMode === 'fullscreen',
        isMeeting: awarenessForcedMode === 'meeting',
        isIdle: awarenessForcedMode === 'idle',
        confidence: 'high',
        ts: now,
        forced: true,
      };
    } else if (process.platform === 'win32') {
      const winHiddenOrMin =
        mainWindow &&
        !mainWindow.isDestroyed() &&
        (!mainWindow.isVisible() || mainWindow.isMinimized()) &&
        !hiddenByMeeting;
      const lowBatterySkip =
        lastBatteryState.onBattery &&
        lastBatteryState.batteryPct !== null &&
        lastBatteryState.batteryPct < 20;
      const midBattery =
        lastBatteryState.onBattery &&
        lastBatteryState.batteryPct !== null &&
        lastBatteryState.batteryPct <= 50;

      if (winHiddenOrMin || lowBatterySkip) {
        return currentAwareness;
      }
      if (midBattery) {
        awarenessSkipToggle = !awarenessSkipToggle;
        if (awarenessSkipToggle) {
          return currentAwareness;
        }
      }
      awarenessTickCount += 1;
      snapshot = await probeWindowsAwareness({ isIdle, now });
    } else {
      snapshot = await probeNonWindowsAwareness({ isIdle, now });
    }

    currentAwareness = snapshot;
    awarenessRingBuffer.push(snapshot);
    if (awarenessRingBuffer.length > AWARENESS_CONFIG.ringBufferSize) {
      awarenessRingBuffer.shift();
    }

    applyAwarenessTransitions(snapshot, now);
    return snapshot;
  },

  setForceMode(mode) {
    const m = String(mode || '').trim().toLowerCase();
    if (!m || m === 'clear' || m === 'reset' || m === 'off') {
      awarenessForcedMode = null;
      return { ok: true, mode: null };
    }
    if (!['meeting', 'fullscreen', 'working', 'idle', 'code'].includes(m)) {
      return {
        ok: false,
        error: 'Usage: /awareness force <meeting|fullscreen|working|idle|code|clear>',
      };
    }
    awarenessForcedMode = m;
    return { ok: true, mode: m };
  },

  getDebugInfo() {
    const enabled = persistedState?.settings?.awarenessEnabled !== false;
    const activeBehaviors = [];
    if (enabled && currentAwareness.confidence === 'high') {
      if (currentAwareness.isFullscreen) activeBehaviors.push('fullscreen-dim');
      if (currentAwareness.isMeeting || hiddenByMeeting) activeBehaviors.push('meeting-hide');
      if (codingStreakTicks >= PROACTIVE_CONFIG.longFocusStreakTicks) {
        activeBehaviors.push('heads-down');
      }
    }
    return {
      enabled,
      forcedMode: awarenessForcedMode,
      nowLabel: getAwarenessNowLabel(currentAwareness),
      current: currentAwareness,
      codingStreakTicks,
      hiddenByMeeting,
      history: [...awarenessRingBuffer],
      activeBehaviors,
    };
  },
};

const activityAnalyzer = createActivityAnalyzer();
let activityBudgetState = normalizeActivityBudget({}, Date.now());
let pendingActivityEvents = [];
let activitySampler = null;
let lastActivitySample = null;
let activityCommentInFlight = false;

// --- Coding helper runtime state (in-memory only unless explicitly saved) ---
let codingRegisteredShortcuts = [];
let codingHotkeyStatuses = {};
let codingSessionTracker = null;
let lastCodingForegroundDecision = 'none (coding disabled)';
let lastJournalReadyDate = null;
let pendingExplainSnippet = null;
let pendingExplainCloudSnippet = null;
let pendingPromptReviewClipboard = null;

const activePromptReviewSession = createPromptReviewSessionState();

const focusRuntime = {
  active: false,
  startedAt: null,
  workMinutes: 50,
  breakMinutes: 10,
  breakFiredThisBlock: false,
  firstBreakDueDeferAt: null,
  manualStopSessionId: null,
  manualStopSuppressUntil: 0,
  breaksTakenToday: 0,
  codingActive: false,
  codingSessionId: 0,
  codingSessionMin: 0,
  continuousCodingStartedAt: null,
  currentDayDate: null,
  promptReviewsToday: 0,
  duckAhaToday: 0,
};

const duckRuntime = {
  active: false,
  lastDuckAt: null,
  lastStuckAt: null,
};

function clearPromptReviewSessionMemory() {
  pendingPromptReviewClipboard = null;
  activePromptReviewSession.originalPreview200 = '';
  activePromptReviewSession.originalText = '';
  activePromptReviewSession.lastImprovedText = '';
  activePromptReviewSession.needsClarification = false;
  activePromptReviewSession.phase = 'initial';
  activePromptReviewSession.answers = [];
}

function clearExplainBuffers() {
  pendingExplainSnippet = null;
  pendingExplainCloudSnippet = null;
}

function getCodingSettings() {
  return sanitizeCodingSettings(persistedState?.settings?.coding);
}

function isFocusProactiveMuted(codingCfg = persistedState?.settings?.coding) {
  return Boolean(
    codingCfg?.enabled === true &&
    codingCfg?.focus?.enabled === true &&
    codingCfg?.focus?.muteProactive !== false &&
    focusRuntime.active
  );
}

function getPublicFocusState(now = Date.now()) {
  const codingCfg = getCodingSettings();
  return {
    active: Boolean(focusRuntime.active && codingCfg.enabled && codingCfg.focus.enabled),
    startedAt: focusRuntime.active ? focusRuntime.startedAt : null,
    workMinutes: focusRuntime.workMinutes,
    breakMinutes: focusRuntime.breakMinutes,
    elapsedMs: focusRuntime.active && focusRuntime.startedAt ? Math.max(0, now - focusRuntime.startedAt) : 0,
    codingActive: focusRuntime.codingActive,
    codingSessionMin: focusRuntime.codingSessionMin,
    breaksTakenToday: focusRuntime.breaksTakenToday,
    breakFiredThisBlock: focusRuntime.breakFiredThisBlock,
  };
}

function emitFocusState(now = Date.now()) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('coding:focus-state', getPublicFocusState(now));
  }
}

function resetDailyCountersIfNeeded(todayDate) {
  if (focusRuntime.currentDayDate && focusRuntime.currentDayDate !== todayDate) {
    focusRuntime.breaksTakenToday = 0;
    focusRuntime.promptReviewsToday = 0;
    focusRuntime.duckAhaToday = 0;
    lastJournalReadyDate = null;
  }
  focusRuntime.currentDayDate = todayDate;
}

function getActivePetMoodLabel() {
  const pet = getActivePet();
  const mood = pet?.stats?.mood;
  if (!Number.isFinite(mood)) return 'steady';
  if (mood >= 75) return 'bright';
  if (mood >= 45) return 'steady';
  return 'quiet';
}

function upsertTodayJournalDerived(trackerSnap = null, summaryText = null, now = Date.now()) {
  if (!persistedState || persistedState.settings?.coding?.enabled !== true) return null;
  const codingCfg = getCodingSettings();
  if (!codingCfg.journal?.enabled) return null;

  const today = formatLocalDate(now);
  resetDailyCountersIfNeeded(today);

  const snap = trackerSnap || codingSessionTracker?.getState(now) || null;
  const dayInput = {
    date: today,
    minutesByCategory: snap?.minutesByCategory || { coding: 0, browser: 0, comms: 0, docs: 0, media: 0, other: 0 },
    sessions: snap?.sessionsToday || 0,
    breaksTaken: focusRuntime.breaksTakenToday + (snap?.breakMinutes > 0 ? 1 : 0),
    petMood: getActivePetMoodLabel(),
    promptReviews: focusRuntime.promptReviewsToday,
    duckAhaCount: focusRuntime.duckAhaToday,
    ...(typeof summaryText === 'string' && summaryText.trim() ? { summaryText: summaryText.trim() } : {}),
  };

  const { entries, entry } = aggregateDailyJournal(
    codingCfg.journalEntries,
    dayInput,
    codingCfg.journal.keepDays
  );
  persistedState.settings.coding.journalEntries = entries;
  scheduleSave();
  return entry;
}

function startFocusSession(cfgOverride = {}, { autoStarted = false } = {}, now = Date.now()) {
  const codingCfg = getCodingSettings();
  if (!codingCfg.enabled || !codingCfg.focus.enabled) {
    return { ok: false, error: 'Focus sessions are disabled in Coding helper settings.' };
  }
  const rawWork = Number(cfgOverride?.workMinutes);
  const rawBreak = Number(cfgOverride?.breakMinutes);
  const workMinutes = Number.isFinite(rawWork)
    ? Math.max(5, Math.min(180, Math.round(rawWork)))
    : codingCfg.focus.workMinutes;
  const breakMinutes = Number.isFinite(rawBreak)
    ? Math.max(1, Math.min(60, Math.round(rawBreak)))
    : codingCfg.focus.breakMinutes;

  focusRuntime.active = true;
  focusRuntime.startedAt = now;
  focusRuntime.workMinutes = workMinutes;
  focusRuntime.breakMinutes = breakMinutes;
  focusRuntime.breakFiredThisBlock = false;
  focusRuntime.firstBreakDueDeferAt = null;
  lastCodingForegroundDecision = autoStarted ? `focus auto-started (${workMinutes}m)` : `focus started (${workMinutes}m)`;
  emitFocusState(now);
  return { ok: true, state: getPublicFocusState(now) };
}

function stopFocusSession({ manual = true } = {}, now = Date.now()) {
  const wasActive = focusRuntime.active;
  focusRuntime.active = false;
  focusRuntime.startedAt = null;
  focusRuntime.breakFiredThisBlock = false;
  focusRuntime.firstBreakDueDeferAt = null;
  if (manual && wasActive) {
    focusRuntime.manualStopSessionId = focusRuntime.codingSessionId;
    focusRuntime.manualStopSuppressUntil = now + DEFAULT_MANUAL_STOP_SUPPRESS_MS;
    lastCodingForegroundDecision = 'focus stopped manually (auto-start paused 30m/session)';
  }
  emitFocusState(now);
  return { ok: true, state: getPublicFocusState(now) };
}

function getOrInitCodingSessionTracker(codingCfg) {
  if (!codingSessionTracker) {
    codingSessionTracker = createSessionTracker({ codingApps: codingCfg.codingApps });
  }
  return codingSessionTracker;
}

async function sampleCodingForegroundApp({ awareness, curSystemIdleSec, now }) {
  const codingCfg = getCodingSettings();
  if (!codingCfg.enabled) {
    lastCodingForegroundDecision = 'none (coding disabled)';
    return null;
  }
  const needsFg = Boolean(
    codingCfg.focus?.enabled ||
    codingCfg.journal?.enabled ||
    codingCfg.stuckDetector?.enabled
  );
  if (!needsFg) {
    lastCodingForegroundDecision = 'none (tracking features off)';
    return null;
  }

  let fgApp = null;
  // Correction #6: reuse ScreenAwareness result when enabled & available; avoid extra probe.
  if (persistedState?.settings?.awarenessEnabled !== false && awareness) {
    fgApp = awareness.activeApp || null;
  } else if (process.platform === 'win32') {
    const winHiddenOrMin =
      mainWindow &&
      !mainWindow.isDestroyed() &&
      (!mainWindow.isVisible() || mainWindow.isMinimized()) &&
      !hiddenByMeeting;
    const lowBatterySkip =
      lastBatteryState.onBattery &&
      lastBatteryState.batteryPct !== null &&
      lastBatteryState.batteryPct < 20;
    if (!winHiddenOrMin && !lowBatterySkip) {
      try {
        if (!psHost) {
          psHost = new PersistentPowerShellHost({
            onSpawn: () => diagnosticsCollector?.recordProbeRun(),
          });
        }
        const fgSample = await psHost.sample();
        // Keep ONLY normalized app/exe name; discard window title immediately.
        fgApp = normalizeAppName(fgSample?.app);
      } catch (_) {
        fgApp = null;
      }
    }
  }

  const tracker = getOrInitCodingSessionTracker(codingCfg);
  const { state: sessState, events } = tracker.pushSample(
    {
      ts: now,
      exe: fgApp || 'unknown',
      idleSec: curSystemIdleSec,
    },
    now
  );

  if (events.started) {
    focusRuntime.codingSessionId += 1;
  }
  focusRuntime.codingActive = sessState.codingActive;
  focusRuntime.codingSessionMin = sessState.durationMin;

  if (sessState.codingActive) {
    if (focusRuntime.continuousCodingStartedAt === null) {
      focusRuntime.continuousCodingStartedAt = now;
    }
  } else {
    focusRuntime.continuousCodingStartedAt = null;
  }

  const continuousCodingMin = focusRuntime.continuousCodingStartedAt !== null
    ? Math.max(0, (now - focusRuntime.continuousCodingStartedAt) / 60_000)
    : 0;

  const autoStartAllowed = shouldAutoStartFocus({
    codingEnabled: codingCfg.enabled,
    focusEnabled: codingCfg.focus.enabled,
    focusActive: focusRuntime.active,
    codingActive: sessState.codingActive,
    continuousCodingMin,
    autoStartAfterCodingMin: codingCfg.focus.autoStartAfterCodingMin,
    manualStopSessionId: focusRuntime.manualStopSessionId,
    currentSessionId: focusRuntime.codingSessionId,
    manualStopSuppressUntil: focusRuntime.manualStopSuppressUntil,
    now,
  });

  if (autoStartAllowed && !currentAwareness.isMeeting && !currentAwareness.isFullscreen) {
    startFocusSession({}, { autoStarted: true }, now);
  }

  if (codingCfg.journal?.enabled) {
    upsertTodayJournalDerived(sessState, null, now);
  }

  lastCodingForegroundDecision = sessState.codingActive
    ? `coding active (${sessState.durationMin}m)`
    : `session ${sessState.status}`;
  return sessState;
}

function getPetVoiceSummary(context = {}) {
  const petName = context?.petName || getActivePet()?.name || 'Cybercat';
  const cleanTraits = sanitizeTraits(context?.traits || getActivePet()?.traits);
  const summary = buildPersonalitySummary(cleanTraits, { petName });
  return summary || `${petName}: warm, attentive, grounded desktop companion.`;
}

function refreshCodingShortcuts() {
  const codingCfg = getCodingSettings();
  const res = syncCodingShortcuts(globalShortcut, codingRegisteredShortcuts, codingCfg, {
    duck: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      showWindowFromTray({ focus: false });
      duckRuntime.active = true;
      duckRuntime.lastDuckAt = Date.now();
      mainWindow.webContents.send('coding:hotkey', { action: 'duck' });
    },
    explain: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const rawText = String(clipboard.readText() || '').trim();
      if (!rawText) {
        mainWindow.webContents.send('coding:hotkey', {
          action: 'explain',
          empty: true,
          preview: '',
        });
        return;
      }
      pendingExplainSnippet = rawText.slice(0, 8000);
      const preview = pendingExplainSnippet.replace(/\s+/g, ' ').trim().slice(0, 80);
      showWindowFromTray({ focus: false });
      mainWindow.webContents.send('coding:hotkey', {
        action: 'explain',
        empty: false,
        preview,
      });
    },
    focus: () => {
      if (focusRuntime.active) {
        stopFocusSession({ manual: true });
      } else {
        startFocusSession({}, { autoStarted: false });
      }
    },
    journal: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      showWindowFromTray({ focus: false });
      mainWindow.webContents.send('coding:hotkey', { action: 'journal' });
    },
    promptReview: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const rawText = String(clipboard.readText() || '').trim();
      showWindowFromTray({ focus: true });
      if (!rawText) {
        pendingPromptReviewClipboard = null;
        mainWindow.webContents.send('coding:hotkey', {
          action: 'promptReview',
          empty: true,
          preview: '',
        });
        return;
      }
      pendingPromptReviewClipboard = rawText.slice(0, 8000);
      const preview = pendingPromptReviewClipboard.replace(/\s+/g, ' ').trim().slice(0, 80);
      mainWindow.webContents.send('coding:hotkey', {
        action: 'promptReview',
        empty: false,
        preview,
      });
    },
    promptLibrary: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      showWindowFromTray({ focus: true });
      mainWindow.webContents.send('coding:hotkey', { action: 'promptLibrary' });
    },
    commandPad: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      showWindowFromTray({ focus: true });
      mainWindow.webContents.send('coding:hotkey', { action: 'commandPad' });
    },
  });
  codingRegisteredShortcuts = res.registered;
  codingHotkeyStatuses = res.statuses;
  return res;
}

function initActivitySampler() {
  if (activitySampler) return activitySampler;
  activitySampler = createActivitySampler({
    psHost,
    shouldSkip: () => {
      const cfg = persistedState?.activityAwareness;
      if (!cfg || cfg.enabled !== true || cfg.optInAcknowledgedAt === null) return true;
      if (hiddenByMeeting || wasFullscreenActive) return true;
      if (mainWindow && !mainWindow.isDestroyed() && (!mainWindow.isVisible() || mainWindow.isMinimized())) {
        return true;
      }
      if (
        lastBatteryState.onBattery &&
        lastBatteryState.batteryPct !== null &&
        lastBatteryState.batteryPct < 20
      ) {
        return true;
      }
      return false;
    },
    getPollIntervalMs: () => persistedState?.activityAwareness?.pollIntervalMs || 25000,
    onSample: (sample) => {
      lastActivitySample = sample;
      const timeInfo = getTimePeriodInfo(getEffectiveLocalDate(), persistedState?.settings);
      const events = activityAnalyzer.processSample(sample, { timePeriod: timeInfo.period });
      if (events.length > 0) {
        pendingActivityEvents.push(...events);
        if (pendingActivityEvents.length > 10) {
          pendingActivityEvents = pendingActivityEvents.slice(-10);
        }
      }
    },
  });
  return activitySampler;
}

async function promptActivityOptInIfNeeded() {
  if (!persistedState) return false;
  if (persistedState.activityAwareness?.optInAcknowledgedAt !== null) {
    return true;
  }
  const result = await dialog.showMessageBox(
    mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    {
      type: 'question',
      buttons: ['Enable Activity Awareness', 'Keep Off'],
      defaultId: 0,
      cancelId: 1,
      title: 'Enable Activity Awareness',
      message: 'Let Cybercat notice your current app category?',
      detail:
        'Cybercat only looks at coarse app categories (such as coding, docs, browser, or media) and session durations.\n\n' +
        'Raw window titles, URLs, emails, and document names are NEVER persisted, logged, or sent to the AI.',
    }
  );
  if (result.response !== 0) {
    return false;
  }
  persistedState.activityAwareness = sanitizeActivityAwareness({
    ...persistedState.activityAwareness,
    optInAcknowledgedAt: Date.now(),
  });
  flushSaveSync();
  return true;
}

async function applyActivitySettingsPatch(patch) {
  if (!persistedState) return { ok: false, error: 'State not ready.' };
  const current = persistedState.activityAwareness || createDefaultActivityAwareness();
  let next = sanitizeActivityAwareness({ ...current, ...patch });

  if (patch.enabled === true && next.optInAcknowledgedAt === null) {
    const consented = await promptActivityOptInIfNeeded();
    if (!consented) {
      next = { ...next, enabled: false };
      persistedState.activityAwareness = next;
      flushSaveSync();
      activitySampler?.stop();
      lastActivityDecision = 'opt-in declined (disabled)';
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pet:activity-settings', next);
      }
      return { ok: true, declined: true, settings: next };
    }
    next = sanitizeActivityAwareness({
      ...next,
      optInAcknowledgedAt: persistedState.activityAwareness.optInAcknowledgedAt,
    });
  }

  persistedState.activityAwareness = next;
  flushSaveSync();

  if (next.enabled && next.optInAcknowledgedAt !== null) {
    initActivitySampler().start();
    lastActivityDecision = `observing (${next.verbosity})`;
  } else {
    activitySampler?.stop();
    pendingActivityEvents = [];
    lastActivityDecision = 'none (disabled)';
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:activity-settings', next);
  }
  return { ok: true, settings: next };
}

function clearActivityTodayState() {
  activityAnalyzer.reset();
  pendingActivityEvents = [];
  activityBudgetState = normalizeActivityBudget({}, Date.now());
  lastActivityDecision = 'cleared today activity';
}

function buildActivityPrompt(event, snapshot, timePeriod, idleSec) {
  const angleHint = event.titleSnippet ? ` (angle: ${event.titleSnippet})` : '';
  return (
    `Time of day: ${timePeriod}. ` +
    `Activity event: ${event.type}${angleHint}. ` +
    `Category: ${event.category} (${event.durationMin}m). ` +
    `Recent switches (10m): ${snapshot.switches10m}. ` +
    `Idle: ${Math.round(idleSec || 0)}s.\n` +
    'Instruction: Comment briefly (<= 80 chars) in character. ' +
    'Never quote a window title, URL, email, or document name. ' +
    'Never comment on private apps. If nothing genuinely relevant, reply with exactly SKIP.'
  );
}

function evaluateActivityTick(dndState = {}, now = Date.now()) {
  if (isFocusProactiveMuted()) {
    lastActivityDecision = 'skip (focus-active)';
    return;
  }
  const cfg = persistedState?.activityAwareness;
  if (!cfg || cfg.enabled !== true || cfg.optInAcknowledgedAt === null) {
    lastActivityDecision = 'none (disabled)';
    return;
  }
  if (activityCommentInFlight || pendingActivityEvents.length === 0) {
    return;
  }

  const timeInfo = getTimePeriodInfo(getEffectiveLocalDate(), persistedState.settings);
  const quietHoursActive = isWithinQuietHours(cfg.quietHours, getEffectiveLocalDate());
  const windowHidden =
    Boolean(mainWindow && !mainWindow.isDestroyed() && (!mainWindow.isVisible() || mainWindow.isMinimized()));
  const dnd =
    Boolean(dndState.chatOpen) ||
    Boolean(dndState.chatInputFocused) ||
    Boolean(dndState.isDragging) ||
    Boolean(dndState.miniGameOpen) ||
    (proactiveDndUntil !== null && now < proactiveDndUntil);

  const snap = activityAnalyzer.getSnapshot();
  const candidates = pendingActivityEvents.splice(0, pendingActivityEvents.length);

  let best = null;
  let lastBlockReason = 'none';
  for (const ev of candidates) {
    const decision = shouldComment(ev, {
      now,
      enabled: cfg.enabled,
      dnd,
      quietHoursActive,
      isMeeting: Boolean(currentAwareness.isMeeting || hiddenByMeeting),
      isFullscreen: Boolean(currentAwareness.isFullscreen || wasFullscreenActive),
      isScreenSharing: false,
      windowHidden,
      batteryPct: lastBatteryState.onBattery ? lastBatteryState.batteryPct : null,
      mutedCategories: cfg.mutedCategories,
      excludedApps: cfg.excludedApps,
      currentApp: snap.currentApp,
      verbosity: cfg.verbosity,
      timePeriod: timeInfo.period,
      budgetState: activityBudgetState,
      budgetLimits: cfg.budget,
    });
    if (decision.allowed) {
      if (!best || decision.score > best.decision.score) {
        best = { event: ev, decision };
      }
    } else {
      lastBlockReason = decision.reason;
    }
  }

  if (!best) {
    lastActivityDecision = `skip (${lastBlockReason})`;
    return;
  }

  const activePet = getActivePet();
  if (!activePet) return;

  const { event, decision } = best;
  const idleSec = lastActivitySample?.idleSec ?? safeGetSystemIdleTime();
  const syntheticPrompt = buildActivityPrompt(event, snap, timeInfo.period, idleSec);
  const requestId = `act-${now}-${Math.random().toString(36).slice(2, 7)}`;
  let collected = '';
  activityCommentInFlight = true;
  lastActivityDecision = `queued ${event.type} (${event.category}, score=${decision.score})`;

  const collectorWebContents = {
    isDestroyed: () => !mainWindow || mainWindow.isDestroyed(),
    send: (channel, data) => {
      if (data?.requestId !== requestId) return;
      if (channel === 'llm:token' && typeof data.token === 'string') {
        collected += data.token;
      } else if (channel === 'llm:done') {
        activityCommentInFlight = false;
        if (data.aborted) {
          lastActivityDecision = `aborted ${event.type}`;
          return;
        }
        const processed = postProcessActivityReply(collected, {
          titleSnippet: event.titleSnippet || null,
        });
        if (processed.skip) {
          activityBudgetState = recordCommentResult(activityBudgetState, event, {
            now: Date.now(),
            skipped: true,
          });
          lastActivityDecision = `skip (${processed.rejectedReason})`;
          return;
        }
        activityBudgetState = recordCommentResult(activityBudgetState, event, {
          now: Date.now(),
          skipped: false,
        });
        lastActivityDecision = `fired ${event.type} (${event.category})`;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('pet:activity-comment', {
            petId: activePet.id,
            text: processed.text,
            event: {
              type: event.type,
              category: event.category,
              durationMin: event.durationMin,
            },
          });
        }
      } else if (channel === 'llm:error') {
        activityCommentInFlight = false;
        lastActivityDecision = `error ${event.type}`;
      }
    },
  };

  enqueueLlmRequest(collectorWebContents, {
    requestId,
    context: {
      requestType: 'activity',
      petId: activePet.id,
      name: activePet.name,
      companionName:
        persistedState.pets.length > 1
          ? persistedState.pets.find((p) => p.id !== activePet.id)?.name || null
          : null,
      stats: activePet.stats,
      traits: activePet.traits,
      facts: activePet.facts,
      timeInfo,
      awareness: currentAwareness,
      recentMessages: [{ role: 'system', content: syntheticPrompt }],
    },
  });
}

function safeGetSystemIdleTime() {
  try {
    if (powerMonitor && typeof powerMonitor.getSystemIdleTime === 'function') {
      const sec = powerMonitor.getSystemIdleTime();
      return Number.isFinite(sec) ? Math.max(0, sec) : 0;
    }
  } catch (err) {
    console.warn('[Proactive] getSystemIdleTime failed:', err.message);
  }
  return 0;
}

function formatDurationShort(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.ceil(totalSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h${remMins}m` : `${hrs}h`;
}

function getEffectiveGlobalCooldownMs(proactive, now = Date.now()) {
  const backoffActive = proactive.backoffUntil !== null && now < proactive.backoffUntil;
  return backoffActive
    ? PROACTIVE_CONFIG.globalCooldownMs * PROACTIVE_CONFIG.backoffMultiplier
    : PROACTIVE_CONFIG.globalCooldownMs;
}

function getProactiveDndReasons(dndState, curSystemIdleSec, now = Date.now(), pet = getActivePet()) {
  const reasons = [];
  if (persistedState?.settings?.proactiveEnabled === false) {
    reasons.push('disabled in settings');
  }
  if (proactiveDndUntil !== null && now < proactiveDndUntil) {
    reasons.push(`manual off (${formatDurationShort(proactiveDndUntil - now)} left)`);
  }
  if (dndState?.chatOpen) reasons.push('chat open');
  if (dndState?.chatInputFocused) reasons.push('chat input focused');
  if (dndState?.isDragging) reasons.push('dragging');
  if (dndState?.miniGameOpen) reasons.push('mini-game active');
  const lastGameAt = pet?.interactions?.lastMiniGameAt;
  if (typeof lastGameAt === 'number' && now - lastGameAt < 5 * 60 * 1000) {
    reasons.push('post-minigame quiet');
  }
  if (curSystemIdleSec > PROACTIVE_CONFIG.dndIdleSec) {
    reasons.push(`system idle ${Math.round(curSystemIdleSec)}s`);
  }
  if (persistedState?.settings?.awarenessEnabled !== false) {
    if (currentAwareness.confidence === 'high' && currentAwareness.isMeeting) {
      reasons.push('meeting');
    }
    if (currentAwareness.confidence === 'high' && currentAwareness.isFullscreen) {
      reasons.push('fullscreen');
    }
    const lastMeetEnd = pet?.awareness?.lastMeetingEndedAt;
    if (typeof lastMeetEnd === 'number' && now - lastMeetEnd < AWARENESS_CONFIG.postMeetingQuietMs) {
      reasons.push('post-meeting quiet');
    }
    const lastFsEnd = pet?.awareness?.lastFullscreenEndedAt;
    if (typeof lastFsEnd === 'number' && now - lastFsEnd < AWARENESS_CONFIG.postFullscreenQuietMs) {
      reasons.push('post-fullscreen reorient');
    }
  }
  return reasons;
}

function getRateLimitBlockReason(proactive, event, now, { ignoreCooldowns = false, globalProactive = persistedState?.globalProactive } = {}) {
  if (!ignoreCooldowns) {
    const graceRemainingMs = PROACTIVE_CONFIG.firstRunGraceMs - (now - proactive.firstRunAt);
    if (graceRemainingMs > 0) {
      return `first-run grace (${formatDurationShort(graceRemainingMs)} remaining)`;
    }
  }

  if (globalProactive) {
    const globalLimit = PROACTIVE_CONFIG.globalHourlyBudget || PROACTIVE_CONFIG.hourlyBudget;
    if (globalProactive.hourlyTimestamps.length >= globalLimit) {
      return `global hourly budget (${globalProactive.hourlyTimestamps.length}/${globalLimit})`;
    }
  }
  if (proactive.hourlyTimestamps.length >= PROACTIVE_CONFIG.hourlyBudget) {
    return `hourly budget (${proactive.hourlyTimestamps.length}/${PROACTIVE_CONFIG.hourlyBudget})`;
  }
  if (proactive.countToday >= PROACTIVE_CONFIG.dailyBudget) {
    return `daily budget (${proactive.countToday}/${PROACTIVE_CONFIG.dailyBudget})`;
  }

  if (!ignoreCooldowns) {
    if (globalProactive && globalProactive.lastProactiveAt !== null) {
      const globalAllRem = PROACTIVE_CONFIG.globalCooldownMs - (now - globalProactive.lastProactiveAt);
      if (globalAllRem > 0) {
        return `global cooldown ${formatDurationShort(globalAllRem)} remaining`;
      }
    }

    const globalCooldownMs = getEffectiveGlobalCooldownMs(proactive, now);
    if (proactive.lastProactiveAt !== null) {
      const globalRem = globalCooldownMs - (now - proactive.lastProactiveAt);
      if (globalRem > 0) {
        return `global cooldown ${formatDurationShort(globalRem)} remaining`;
      }
    }

    const lastEventAt = proactive.lastByEventId[event.id];
    if (typeof lastEventAt === 'number') {
      const eventRem = event.cooldownMs - (now - lastEventAt);
      if (eventRem > 0) {
        return `cooldown ${formatDurationShort(eventRem)} remaining`;
      }
    }
  }

  return null;
}

function recordProactiveFired(pet, eventId, now = Date.now()) {
  const proactive = pet.proactive;
  proactive.lastProactiveAt = now;
  proactive.lastByEventId[eventId] = now;
  proactive.hourlyTimestamps.push(now);
  proactive.countToday += 1;

  if (persistedState?.globalProactive) {
    persistedState.globalProactive.lastProactiveAt = now;
    persistedState.globalProactive.hourlyTimestamps.push(now);
  }

  if (eventId === 'late-night-checkin') {
    firedLateNightByPetId.set(pet.id, true);
  }
  if (eventId === 'long-focus' && pet.awareness) {
    pet.awareness.lastLongFocusFiredAt = now;
  }
}

const ProactiveEngine = {
  evaluateTick(dndState = {}, now = Date.now()) {
    if (!persistedState || !Array.isArray(persistedState.pets) || persistedState.pets.length === 0) {
      return null;
    }

    if (proactiveDndUntil !== null && now >= proactiveDndUntil) {
      proactiveDndUntil = null;
    }

    persistedState.globalProactive = normalizeGlobalProactive(persistedState.globalProactive, now);

    const effectiveDate = getEffectiveLocalDate();
    const timePeriod = getTimePeriod(effectiveDate, persistedState.settings);
    const curSystemIdleSec =
      typeof dndState.mockSystemIdleSec === 'number'
        ? dndState.mockSystemIdleSec
        : safeGetSystemIdleTime();

    const perPetAsleep =
      dndState && typeof dndState.asleepByPetId === 'object' ? dndState.asleepByPetId : null;

    let winningCandidate = null;

    for (const pet of persistedState.pets) {
      pet.proactive = normalizeProactiveForNow(pet.proactive, now, {
        logRollover: true,
      });
      if (timePeriod !== 'late_night') {
        firedLateNightByPetId.set(pet.id, false);
      }

      const prevHungerForPet = prevHungerByPetId.has(pet.id)
        ? prevHungerByPetId.get(pet.id)
        : pet.stats.hunger;

      const evalCtx = {
        state: {
          ...pet,
          settings: persistedState.settings,
        },
        pet,
        timePeriod,
        localHour: effectiveDate.getHours(),
        prevSystemIdleSec,
        curSystemIdleSec,
        prevHunger: prevHungerForPet,
        firedThisLateNight: Boolean(firedLateNightByPetId.get(pet.id)),
        awareness: currentAwareness,
      };

      const petAsleep = perPetAsleep
        ? Boolean(perPetAsleep[pet.id]) || hiddenByMeeting
        : Boolean(dndState?.isAsleep) || hiddenByMeeting;

      const allDndReasons = getProactiveDndReasons(dndState, curSystemIdleSec, now, pet);
      const logProactiveSkip = (msg) => {
        if (!streamHealth.stdout || process.stdout?.destroyed || process.stdout?.writableEnded) {
          return;
        }
        try {
          console.log(msg);
        } catch (err) {
          if (isBrokenPipeError(err)) {
            streamHealth.stdout = false;
            return;
          }
          throw err;
        }
      };

      for (const ev of PROACTIVE_EVENTS) {
        const focusSup = evaluateFocusSuppression({
          focusActive: focusRuntime.active,
          muteProactive: persistedState?.settings?.coding?.enabled === true &&
            persistedState?.settings?.coding?.focus?.enabled === true &&
            persistedState?.settings?.coding?.focus?.muteProactive !== false,
          triggerId: ev.id,
          kind: 'proactive',
          petHunger: pet.stats.hunger,
        });
        if (focusSup.suppressed) {
          logProactiveSkip(`proactive[${pet.name}]: ${ev.id} SKIP (${focusSup.reason})`);
          continue;
        }

        const triggered = ev.canFire(evalCtx, now);
        if (!triggered) {
          logProactiveSkip(`proactive[${pet.name}]: ${ev.id} SKIP (condition not met)`);
          continue;
        }

        const isReturn = ev.id === 'return-from-away';
        const activeDndReasons = isReturn
          ? allDndReasons.filter(
              (r) =>
                !r.startsWith('system idle') &&
                r !== 'post-meeting quiet' &&
                r !== 'post-fullscreen reorient'
            )
          : allDndReasons;

        if (activeDndReasons.length > 0) {
          logProactiveSkip(`proactive[${pet.name}]: ${ev.id} SKIP (DND: ${activeDndReasons.join(', ')})`);
          continue;
        }

        if (petAsleep && !isReturn) {
          logProactiveSkip(`proactive[${pet.name}]: ${ev.id} SKIP (pet asleep)`);
          continue;
        }

        const rateBlock = getRateLimitBlockReason(pet.proactive, ev, now, {
          globalProactive: persistedState.globalProactive,
        });
        if (rateBlock) {
          logProactiveSkip(`proactive[${pet.name}]: ${ev.id} SKIP (${rateBlock})`);
          continue;
        }

        if (!winningCandidate || ev.priority > winningCandidate.ev.priority) {
          winningCandidate = { pet, ev, evalCtx, isReturn };
        } else {
          logProactiveSkip(
            `proactive[${pet.name}]: ${ev.id} SKIP (preempted by ${winningCandidate.pet.name}:${winningCandidate.ev.id})`
          );
        }
      }

      prevHungerByPetId.set(pet.id, pet.stats.hunger);
    }

    prevSystemIdleSec = curSystemIdleSec;

    // Evaluate Coding Helper proactive events (break-due, stuck-prompt, journal-ready).
    // Note: Prompt Coach is ON-DEMAND ONLY and NEVER has a proactive trigger.
    const codingCfg = getCodingSettings();
    const activePetForCoding = getActivePet() || persistedState.pets[0];
    if (codingCfg.enabled && activePetForCoding) {
      // 1. focus-break-due (allowed during focus mode; once per work block; defers up to 5 min).
      if (codingCfg.focus.enabled && focusRuntime.active && !focusRuntime.breakFiredThisBlock) {
        const elapsedWorkMs = focusRuntime.startedAt ? Math.max(0, now - focusRuntime.startedAt) : 0;
        const due = elapsedWorkMs >= focusRuntime.workMinutes * 60_000;
        const isMeetingHigh = Boolean(
          persistedState?.settings?.awarenessEnabled !== false &&
          currentAwareness.confidence === 'high' &&
          currentAwareness.isMeeting
        );
        const isFullscreenHigh = Boolean(
          persistedState?.settings?.awarenessEnabled !== false &&
          currentAwareness.confidence === 'high' &&
          currentAwareness.isFullscreen
        );
        const blockedForBreak = Boolean(
          persistedState?.settings?.proactiveEnabled === false ||
          (proactiveDndUntil !== null && now < proactiveDndUntil) ||
          isMeetingHigh ||
          hiddenByMeeting ||
          isFullscreenHigh ||
          dndState?.chatOpen ||
          dndState?.chatInputFocused ||
          dndState?.isDragging ||
          dndState?.miniGameOpen
        );
        const breakDec = evaluateBreakDueDecision({
          due,
          alreadyFiredThisBlock: focusRuntime.breakFiredThisBlock,
          focusActive: focusRuntime.active,
          blocked: blockedForBreak,
          now,
          firstDueAt: focusRuntime.firstBreakDueDeferAt,
        });
        focusRuntime.firstBreakDueDeferAt = breakDec.firstDueAt;
        if (breakDec.action === 'skip-stale') {
          focusRuntime.breakFiredThisBlock = true;
          focusRuntime.firstBreakDueDeferAt = null;
        } else if (breakDec.action === 'fire') {
          focusRuntime.breakFiredThisBlock = true;
          focusRuntime.firstBreakDueDeferAt = null;
          focusRuntime.breaksTakenToday += 1;
          upsertTodayJournalDerived(null, null, now);
          emitFocusState(now);
          const breakBubbleText = `${focusRuntime.workMinutes} minutes. Eye break — 20-20-20?`;
          lastProactiveDecision = `fired ${activePetForCoding.name}:focus-break-due`;
          return {
            petId: activePetForCoding.id,
            id: 'focus-break-due',
            priority: 10,
            fixedText: breakBubbleText,
            workMinutes: focusRuntime.workMinutes,
          };
        }
      }

      // 2. stuck-prompt & journal-ready (muted while focusActive)
      if (!winningCandidate && !isFocusProactiveMuted(codingCfg)) {
        const activeDnd = getProactiveDndReasons(dndState, curSystemIdleSec, now, activePetForCoding)
          .filter((r) => !r.startsWith('system idle'));
        const petAsleepCoding = perPetAsleep
          ? Boolean(perPetAsleep[activePetForCoding.id]) || hiddenByMeeting
          : Boolean(dndState?.isAsleep) || hiddenByMeeting;

        if (activeDnd.length === 0 && !petAsleepCoding) {
          const fakeEv = { id: 'stuck-prompt', cooldownMs: codingCfg.stuckDetector.cooldownMin * 60_000 };
          if (
            codingCfg.stuckDetector.enabled &&
            detectStuck({
              enabled: true,
              codingActive: focusRuntime.codingActive,
              idleSec: curSystemIdleSec,
              sessionMin: focusRuntime.codingSessionMin,
              lastChatAt: activePetForCoding.lastUserMessageAt,
              lastDuckAt: duckRuntime.lastDuckAt,
              lastStuckAt: duckRuntime.lastStuckAt,
              now,
            }, codingCfg.stuckDetector) === 'stuck' &&
            !getRateLimitBlockReason(activePetForCoding.proactive, fakeEv, now, {
              globalProactive: persistedState.globalProactive,
            })
          ) {
            duckRuntime.lastStuckAt = now;
            recordProactiveFired(activePetForCoding, 'stuck-prompt', now);
            lastProactiveDecision = `fired ${activePetForCoding.name}:stuck-prompt`;
            return {
              petId: activePetForCoding.id,
              id: 'stuck-prompt',
              priority: 2,
              prompt:
                `The user has been staring quietly in their code editor for a bit during a ${focusRuntime.codingSessionMin}-minute session. ` +
                `Offer gently in one short sentence to talk it out in Rubber Duck mode (${codingCfg.rubberDuck.hotkey}).`,
            };
          }

          const todayKey = formatLocalDate(now);
          const snap = codingSessionTracker?.getState(now);
          const journalEv = { id: 'journal-ready', cooldownMs: 12 * 60 * 60_000 };
          if (
            codingCfg.journal.enabled &&
            effectiveDate.getHours() >= 17 &&
            lastJournalReadyDate !== todayKey &&
            snap &&
            snap.workMinutes >= 10 &&
            !getRateLimitBlockReason(activePetForCoding.proactive, journalEv, now, {
              globalProactive: persistedState.globalProactive,
            })
          ) {
            lastJournalReadyDate = todayKey;
            recordProactiveFired(activePetForCoding, 'journal-ready', now);
            lastProactiveDecision = `fired ${activePetForCoding.name}:journal-ready`;
            return {
              petId: activePetForCoding.id,
              id: 'journal-ready',
              priority: 1,
              fixedText: `Wrapped ${snap.workMinutes}m of coding today across ${snap.sessionsToday} session${snap.sessionsToday === 1 ? '' : 's'}. Check your journal (${codingCfg.journal.hotkey})?`,
            };
          }
        }
      }
    }

    if (!winningCandidate) {
      lastProactiveDecision = 'skip (no eligible event)';
      return null;
    }

    const { pet, ev, evalCtx, isReturn } = winningCandidate;
    const prompt = ev.buildPrompt(evalCtx, now);
    if (isReturn && prompt.startsWith('They just wrapped up a call/meeting')) {
      lastMeetingFlourishAt = now;
    }
    recordProactiveFired(pet, ev.id, now);
    lastProactiveDecision = `fired ${pet.name}:${ev.id} (p${ev.priority})`;
    console.log(`proactive[${pet.name}]: ${ev.id} FIRED (priority ${ev.priority})`);
    return { petId: pet.id, id: ev.id, priority: ev.priority, prompt };
  },

  forceEvent(eventId, dndState = {}, now = Date.now(), { fromChatCommand = false, petId = null } = {}) {
    if (!persistedState) return { ok: false, error: 'State not ready.' };

    const key = String(eventId || '').trim().toLowerCase();
    if (key === 'banter') {
      if (persistedState.pets.length < 2) {
        return { ok: false, error: 'Refused: Need 2 pets for banter.' };
      }
      if (persistedState.settings.proactiveEnabled === false) {
        return { ok: false, error: 'Refused: Proactive messages disabled in tray.' };
      }
      if (dndState?.isDragging) {
        return { ok: false, error: 'Refused: DND active (dragging).' };
      }
      persistedState.banter = normalizeGlobalProactive(persistedState.banter, now);
      const a = persistedState.pets[0];
      const b = persistedState.pets[1];
      persistedState.banter.lastProactiveAt = now;
      persistedState.banter.hourlyTimestamps.push(now);
      scheduleSave();
      console.log(`banter[${a.name} <-> ${b.name}]: FIRED (forced)`);
      return {
        ok: true,
        banterEvent: { initiatorId: a.id, responderId: b.id, forced: true },
      };
    }

    const pet = getPetById(petId || dndState?.petId || persistedState.activeChatPetId);
    if (!pet) return { ok: false, error: 'Pet not found.' };

    const ev = PROACTIVE_EVENTS.find((item) => item.id === key);
    if (!ev) {
      return {
        ok: false,
        error: `Unknown proactive event "${eventId}". Valid: ${PROACTIVE_EVENTS.map((e) => e.id).join(', ')}`,
      };
    }

    persistedState.globalProactive = normalizeGlobalProactive(persistedState.globalProactive, now);
    pet.proactive = normalizeProactiveForNow(pet.proactive, now, {
      logRollover: true,
    });
    const proactive = pet.proactive;

    if (persistedState.settings.proactiveEnabled === false) {
      return { ok: false, error: 'Refused: Proactive messages disabled in tray.' };
    }
    if (proactiveDndUntil !== null && now < proactiveDndUntil) {
      return {
        ok: false,
        error: `Refused: DND override active (${formatDurationShort(proactiveDndUntil - now)} left).`,
      };
    }
    if (!fromChatCommand && dndState?.chatInputFocused) {
      console.log(`proactive[${pet.name}]: ${ev.id} SKIP (DND: chat input focused)`);
      return { ok: false, error: 'Refused: DND active (chat input focused).' };
    }
    if (dndState?.isDragging) {
      return { ok: false, error: 'Refused: DND active (dragging).' };
    }

    const budgetBlock = getRateLimitBlockReason(proactive, ev, now, {
      ignoreCooldowns: true,
      globalProactive: persistedState.globalProactive,
    });
    if (budgetBlock) {
      console.log(`proactive[${pet.name}]: ${ev.id} SKIP (${budgetBlock})`);
      return { ok: false, error: `Refused: ${budgetBlock}.` };
    }

    const effectiveDate = getEffectiveLocalDate();
    const prevHungerForPet = prevHungerByPetId.has(pet.id)
      ? prevHungerByPetId.get(pet.id)
      : pet.stats.hunger;

    const evalCtx = {
      state: {
        ...pet,
        settings: persistedState.settings,
      },
      pet,
      timePeriod: getTimePeriod(effectiveDate, persistedState.settings),
      localHour: effectiveDate.getHours(),
      prevSystemIdleSec: Math.max(prevSystemIdleSec, 900),
      curSystemIdleSec: 0,
      prevHunger: prevHungerForPet,
      firedThisLateNight: false,
      awareness: currentAwareness,
    };

    const prompt = ev.buildPrompt(evalCtx, now);
    recordProactiveFired(pet, ev.id, now);
    scheduleSave();
    console.log(`proactive[${pet.name}]: ${ev.id} FIRED (forced)`);
    return {
      ok: true,
      proactiveEvent: { petId: pet.id, id: ev.id, priority: ev.priority, prompt, forced: true },
    };
  },

  recordOutcome(id, dismissed, now = Date.now(), petId = null) {
    if (!persistedState) return null;
    const pet = getPetById(petId || persistedState.activeChatPetId);
    if (!pet) return null;
    pet.proactive = normalizeProactiveForNow(pet.proactive, now);
    const proactive = pet.proactive;

    proactive.dismissedRecent.push({
      ts: now,
      id: String(id || 'unknown'),
      dismissed: Boolean(dismissed),
    });
    proactive.dismissedRecent = proactive.dismissedRecent.slice(
      -PROACTIVE_CONFIG.dismissalWindowCount
    );

    const dismissCount = proactive.dismissedRecent.filter((item) => item.dismissed).length;
    if (dismissCount >= PROACTIVE_CONFIG.dismissalTriggerCount) {
      proactive.backoffUntil = now + PROACTIVE_CONFIG.backoffDurationMs;
      proactive.dismissedRecent = [];
      console.log(`[Proactive:${pet.name}] 3/5 dismissals reached -> 3x cooldown backoff active for 24h`);
    }
    scheduleSave();
    return {
      petId: pet.id,
      backoffActive: proactive.backoffUntil !== null && now < proactive.backoffUntil,
      dismissCount,
    };
  },

  getBanterStatus(now = Date.now()) {
    if (!persistedState) return null;
    persistedState.banter = normalizeGlobalProactive(persistedState.banter, now);
    const banter = persistedState.banter;
    const remMs =
      banter.lastProactiveAt !== null
        ? Math.max(0, PROACTIVE_CONFIG.banterCooldownMs - (now - banter.lastProactiveAt))
        : 0;
    return {
      hourlyRemaining: Math.max(0, PROACTIVE_CONFIG.banterHourlyBudget - banter.hourlyTimestamps.length),
      hourlyLimit: PROACTIVE_CONFIG.banterHourlyBudget,
      cooldownRemainingSec: Math.ceil(remMs / 1000),
    };
  },

  evaluateBanterTick(dndState = {}, now = Date.now()) {
    if (!persistedState || !Array.isArray(persistedState.pets) || persistedState.pets.length < 2) {
      return null;
    }
    if (persistedState.settings.proactiveEnabled === false) return null;
    if (isFocusProactiveMuted()) return null;
    if (proactiveDndUntil !== null && now < proactiveDndUntil) return null;
    if (dndState?.chatOpen || dndState?.chatInputFocused || dndState?.isDragging || dndState?.miniGameOpen) {
      return null;
    }
    if (hiddenByMeeting) return null;
    if (persistedState.settings.awarenessEnabled !== false) {
      if (currentAwareness.confidence === 'high' && (currentAwareness.isMeeting || currentAwareness.isFullscreen)) {
        return null;
      }
    }

    const curSystemIdleSec =
      typeof dndState.mockSystemIdleSec === 'number'
        ? dndState.mockSystemIdleSec
        : safeGetSystemIdleTime();
    if (curSystemIdleSec > PROACTIVE_CONFIG.dndIdleSec) return null;

    const a = persistedState.pets[0];
    const b = persistedState.pets[1];
    const asleepMap = dndState?.asleepByPetId || {};
    if (asleepMap[a.id] || asleepMap[b.id]) return null;

    const mutualProximityMs = Number(dndState?.mutualProximityMs) || 0;
    if (mutualProximityMs <= PROACTIVE_CONFIG.banterProximityMs) return null;

    const lastUserEngagementAt = Math.max(
      a.lastEngagedAt || 0,
      b.lastEngagedAt || 0,
      a.lastUserMessageAt || 0,
      b.lastUserMessageAt || 0
    );
    if (lastUserEngagementAt > 0 && now - lastUserEngagementAt < PROACTIVE_CONFIG.banterUserQuietMs) {
      return null;
    }

    persistedState.banter = normalizeGlobalProactive(persistedState.banter, now);
    const banter = persistedState.banter;
    if (banter.hourlyTimestamps.length >= PROACTIVE_CONFIG.banterHourlyBudget) {
      return null;
    }
    if (
      banter.lastProactiveAt !== null &&
      now - banter.lastProactiveAt < PROACTIVE_CONFIG.banterCooldownMs
    ) {
      return null;
    }

    const initiator = Math.random() < 0.5 ? a : b;
    const responder = initiator.id === a.id ? b : a;
    banter.lastProactiveAt = now;
    banter.hourlyTimestamps.push(now);
    console.log(`banter[${initiator.name} -> ${responder.name}]: FIRED`);
    return {
      initiatorId: initiator.id,
      responderId: responder.id,
    };
  },

  getStatus(dndState = {}, now = Date.now(), petId = null) {
    if (!persistedState) return null;
    const pet = getPetById(petId || dndState?.petId || persistedState.activeChatPetId);
    if (!pet) return null;

    if (proactiveDndUntil !== null && now >= proactiveDndUntil) {
      proactiveDndUntil = null;
    }
    persistedState.globalProactive = normalizeGlobalProactive(persistedState.globalProactive, now);
    pet.proactive = normalizeProactiveForNow(pet.proactive, now);
    const proactive = pet.proactive;
    const globalProactive = persistedState.globalProactive;
    const curSystemIdleSec = safeGetSystemIdleTime();
    const dndReasons = getProactiveDndReasons(dndState, curSystemIdleSec, now, pet);

    const graceRemainingMs = Math.max(
      0,
      PROACTIVE_CONFIG.firstRunGraceMs - (now - proactive.firstRunAt)
    );
    const backoffActive = proactive.backoffUntil !== null && now < proactive.backoffUntil;
    const effectiveGlobalMs = getEffectiveGlobalCooldownMs(proactive, now);
    const petGlobalRemMs =
      proactive.lastProactiveAt !== null
        ? Math.max(0, effectiveGlobalMs - (now - proactive.lastProactiveAt))
        : 0;
    const allGlobalRemMs =
      globalProactive.lastProactiveAt !== null
        ? Math.max(0, PROACTIVE_CONFIG.globalCooldownMs - (now - globalProactive.lastProactiveAt))
        : 0;
    const globalCooldownRemainingMs = Math.max(petGlobalRemMs, allGlobalRemMs);

    const effectiveDate = getEffectiveLocalDate();
    const timePeriod = getTimePeriod(effectiveDate, persistedState.settings);
    const nextEligible = [];
    for (const ev of PROACTIVE_EVENTS) {
      const lastAt = proactive.lastByEventId[ev.id];
      const remMs = typeof lastAt === 'number' ? Math.max(0, ev.cooldownMs - (now - lastAt)) : 0;
      nextEligible.push({
        id: ev.id,
        priority: ev.priority,
        cooldownRemainingSec: Math.ceil(remMs / 1000),
      });
    }

    const globalHourlyLimit = PROACTIVE_CONFIG.globalHourlyBudget || PROACTIVE_CONFIG.hourlyBudget;
    return {
      petId: pet.id,
      petName: pet.name,
      dndActive: dndReasons.length > 0,
      dndReasons,
      graceRemainingMs,
      globalCooldownRemainingSec: Math.ceil(globalCooldownRemainingMs / 1000),
      backoffActive,
      hourlyRemaining: Math.max(
        0,
        PROACTIVE_CONFIG.hourlyBudget - proactive.hourlyTimestamps.length
      ),
      hourlyLimit: PROACTIVE_CONFIG.hourlyBudget,
      globalHourlyRemaining: Math.max(
        0,
        globalHourlyLimit - globalProactive.hourlyTimestamps.length
      ),
      globalHourlyLimit,
      dailyRemaining: Math.max(0, PROACTIVE_CONFIG.dailyBudget - proactive.countToday),
      dailyLimit: PROACTIVE_CONFIG.dailyBudget,
      timePeriod,
      nextEligible,
    };
  },
};

const TRAIT_BEHAVIORS = {
  chatty:
    "You've become chatty — you use a few more words than before, and occasionally start a thought unprompted.",
  clingy:
    "You've become clingy — you sometimes ask if the user is still there, or mention that you missed them.",
  grumpy:
    "You've become grumpy — your replies are shorter, drier, occasionally sarcastic. You still care, but you don't gush.",
  curious:
    "You've become curious — you often ask a small follow-up question about what the user just said.",
  chill:
    "You've become chill — relaxed and easygoing, you don't push for attention.",
};

function getDominantTraits(traits) {
  const clean = sanitizeTraits(traits);
  const sorted = TRAIT_NAMES
    .map((name) => ({ name, value: clean[name] }))
    .sort((a, b) => b.value - a.value);

  const top = sorted[0];
  if (!top || top.value <= 40) return [];

  // Young/balanced pet state: if every trait sits in 40..50, keep neutral voice
  if (sorted.every((t) => t.value >= 40 && t.value <= 50)) {
    return [];
  }

  const second = sorted[1];
  if (second && second.value > 40 && top.value - second.value <= 10) {
    return [top.name, second.name];
  }
  return [top.name];
}

function buildPersonalitySummary(traits, { suppressTraits = [], petName = 'Cybercat' } = {}) {
  const dominant = getDominantTraits(traits).filter((name) => !suppressTraits.includes(name));
  if (dominant.length === 0) return '';

  const label = dominant.join(' and ');
  const lines = dominant.map((name) => TRAIT_BEHAVIORS[name]).join(' ');
  return `Your personality has evolved over time. Right now you are ${label}: ${lines} Let this shape your voice, but stay recognizably ${petName}.`;
}

const TIME_OF_DAY_PROMPTS = {
  morning:
    "It is morning. You're energetic, fresh, and a little curious about the day. Short but bright replies.",
  midday: 'It is midday. Steady and even. Normal energy.',
  afternoon: 'It is afternoon. Slightly slower, winding down.',
  evening: 'It is evening. Drowsy. Occasional yawns or trailing-off thoughts.',
  night: 'It is night. Very sleepy. Terse, soft replies. You might mention wanting to sleep.',
  late_night:
    'It is the middle of the night. You were asleep and got woken up. Grumpy, blunt, one-sentence replies. No small talk. You want to go back to sleep.',
};

function buildTimeOfDayPrompt(period, traits) {
  const cleanTraits = sanitizeTraits(traits);
  const resolvedPeriod = TIME_OF_DAY_PROMPTS[period] ? period : getTimePeriod();

  if (cleanTraits.grumpy > 60 && resolvedPeriod === 'late_night') {
    return 'It is the middle of the night and you were woken up. Keep it terse, sleepy, and blunt in one short sentence so you can go back to sleep.';
  }

  if (cleanTraits.chatty > 60 && (resolvedPeriod === 'night' || resolvedPeriod === 'late_night')) {
    return 'It is late at night and you are a sleepyhead, yet still naturally chatty — keep replies warm, drowsy, and gentle rather than terse.';
  }

  return TIME_OF_DAY_PROMPTS[resolvedPeriod];
}

function buildSystemPrompt(context = {}) {
  const petName = context.petName || 'Cybercat';
  const currentState = context.state || 'awake';
  const stats = context.stats || {};
  const facts = context.facts || {};
  const timePeriod = context.timePeriod || getTimePeriod();
  const cleanTraits = sanitizeTraits(context.traits);
  const parts = [PET_PERSONALITY.replace('Cybercat', petName)];

  // Order: base personality -> traits -> time-of-day -> current stats/state
  const suppressGrumpy = cleanTraits.grumpy > 60 && timePeriod === 'late_night';
  const personalitySummary = buildPersonalitySummary(cleanTraits, {
    suppressTraits: suppressGrumpy ? ['grumpy'] : [],
    petName,
  });
  if (personalitySummary) {
    parts.push(personalitySummary);
  }

  const timePrompt = buildTimeOfDayPrompt(timePeriod, cleanTraits);
  if (timePrompt) {
    parts.push(timePrompt);
  }

  // Order: base personality -> traits -> time-of-day -> screen awareness -> current stats/state
  const awareness = context.awareness;
  if (awareness && awareness.confidence === 'high') {
    if (awareness.isFullscreen) {
      parts.push(
        'The user is watching something fullscreen. Keep replies very short if they somehow talk to you. You are in quiet mode.'
      );
    } else if (awareness.longFocus) {
      parts.push(
        "The user has been working heads-down for a long time. Be gentle; don't demand attention."
      );
    }
  }

  const energy = typeof stats.energy === 'number' ? Math.round(stats.energy) : 80;
  const hunger = typeof stats.hunger === 'number' ? Math.round(stats.hunger) : 30;
  const mood = typeof stats.mood === 'number' ? Math.round(stats.mood) : 70;

  const energyLabel = energy < 30 ? 'tired' : energy > 75 ? 'fresh' : 'steady';
  const hungerLabel = hunger > 75 ? ', pretty hungry' : hunger > 55 ? ', a little peckish' : '';
  const moodLabel = mood < 35 ? ', in a low mood' : mood > 75 ? ', in a good mood' : '';

  parts.push(
    `Right now you are ${currentState} and feeling ${energyLabel}${hungerLabel}${moodLabel}. Only mention energy or snacks if it comes up naturally.`
  );

  if (energy < 20) {
    parts.push('Your energy is critically low; you are exhausted and barely keeping your eyes open.');
  }
  if (hunger > 80) {
    parts.push('Your hunger is very high; you are starving and really want a snack.');
  } else if (hunger > 60) {
    parts.push('You are getting peckish.');
  }
  if (mood < 30) {
    if (timePeriod === 'late_night' || cleanTraits.grumpy > 60) {
      parts.push('Your mood is low; keep replies brief.');
    } else {
      parts.push('Your mood is low; keep replies extra brief and a bit grumpy.');
    }
  }

  const knownPieces = [];
  if (facts.userName) {
    knownPieces.push(`the user's name is ${facts.userName}`);
  }
  if (Array.isArray(facts.likes) && facts.likes.length > 0) {
    knownPieces.push(`they like ${facts.likes.join(', ')}`);
  }
  if (knownPieces.length > 0) {
    parts.push(`You know: ${knownPieces.join('; ')}.`);
  } else if (!facts.userName && (!Array.isArray(context.recentMessages) || context.recentMessages.length < 6)) {
    parts.push("You don't know the user's name yet; naturally ask for their name in character.");
  }

  let companionName = typeof context.companionName === 'string' && context.companionName.trim()
    ? context.companionName.trim()
    : '';
  if (!companionName && persistedState && Array.isArray(persistedState.pets) && persistedState.pets.length > 1) {
    const selfPet = getPetById(context.petId) || persistedState.pets.find((p) => p.name === petName);
    const other = persistedState.pets.find((p) => (selfPet ? p.id !== selfPet.id : p.name !== petName));
    if (other) companionName = other.name;
  }
  if (companionName) {
    parts.push(`Your companion is ${companionName}.`);
  }

  if (context.justLearned) {
    parts.push(`Briefly acknowledge learning this (${context.justLearned}) once in-character without gushing.`);
  }

  parts.push('Keep replies under 2 sentences. No markdown, no lists, no emoji unless explicitly asked.');
  return parts.join('\n');
}

function buildConversationMessages(recentMessages = []) {
  const maxMsgs = LLM_CONFIG.maxHistoryExchanges * 2;
  const trimmed = Array.isArray(recentMessages) ? recentMessages.slice(-maxMsgs) : [];
  return trimmed
    .filter((m) => m && typeof (m.content ?? m.text) === 'string' && (m.content ?? m.text).trim().length > 0)
    .map((m) => ({
      role: m.role === 'pet' ? 'assistant' : m.role === 'system' ? 'system' : 'user',
      content: m.content ?? m.text,
    }));
}

const OLLAMA_PING_TIMEOUT_MS = 2000;

function isConnectionRefusedError(err) {
  if (!err) return false;
  if (err.isOllamaConnectTimeout) return true;
  const code = err.code || err.cause?.code;
  if (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EHOSTUNREACH' ||
    code === 'ETIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT'
  ) {
    return true;
  }
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('fetch failed') || msg.includes('econnrefused');
}

async function ensureOllamaReachable(baseUrl, signal) {
  const pingController = new AbortController();
  let timedOut = false;

  const onUserAbort = () => pingController.abort();
  if (signal) {
    if (signal.aborted) {
      pingController.abort();
    } else {
      signal.addEventListener('abort', onUserAbort, { once: true });
    }
  }

  const pingTimer = setTimeout(() => {
    timedOut = true;
    pingController.abort();
  }, OLLAMA_PING_TIMEOUT_MS);

  try {
    const res = await fetch(`${baseUrl}/api/tags`, {
      method: 'GET',
      signal: pingController.signal,
    });
    if (!res.ok) {
      throw new Error(`Ollama /api/tags returned HTTP ${res.status}`);
    }
  } catch (err) {
    if (timedOut && !signal?.aborted) {
      const timeoutErr = new Error('Ollama ping timed out');
      timeoutErr.isOllamaConnectTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(pingTimer);
    signal?.removeEventListener('abort', onUserAbort);
  }
}

function getEffectiveLlmSettings() {
  const cfg = persistedState?.settings?.llm || {};
  const envModel = process.env.OLLAMA_MODEL ? process.env.OLLAMA_MODEL.trim() : '';
  const stateModel = typeof cfg.model === 'string' && cfg.model.trim() ? cfg.model.trim() : '';
  return {
    model: envModel || stateModel || LLM_CONFIG.ollamaModel,
    numCtx:
      Number.isFinite(cfg.numCtx) && cfg.numCtx >= 512
        ? Math.round(cfg.numCtx)
        : LLM_CONFIG.numCtx,
    firstTokenTimeoutMs:
      Number.isFinite(cfg.firstTokenTimeoutMs) && cfg.firstTokenTimeoutMs >= 1000
        ? cfg.firstTokenTimeoutMs
        : LLM_QUEUE_TIMEOUT_MS,
    totalTimeoutMs:
      Number.isFinite(cfg.totalTimeoutMs) && cfg.totalTimeoutMs >= 5000
        ? cfg.totalTimeoutMs
        : LLM_TOTAL_TIMEOUT_MS,
    circuitBreakerThreshold:
      Number.isFinite(cfg.circuitBreakerThreshold) && cfg.circuitBreakerThreshold >= 1
        ? cfg.circuitBreakerThreshold
        : 3,
    circuitBreakerProbeMs:
      Number.isFinite(cfg.circuitBreakerProbeMs) && cfg.circuitBreakerProbeMs >= 5000
        ? cfg.circuitBreakerProbeMs
        : 300000,
  };
}

function isTransientOllamaError(err) {
  if (!err) return false;
  if (isConnectionRefusedError(err)) return true;
  return err.httpStatus === 502 || err.httpStatus === 503 || err.httpStatus === 504;
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function warmUpOllama() {
  const baseUrl = LLM_CONFIG.ollamaHost.replace(/\/$/, '');
  const llmCfg = getEffectiveLlmSettings();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: llmCfg.model,
        messages: [{ role: 'user', content: 'ping' }],
        stream: false,
        options: { num_predict: 1, num_ctx: llmCfg.numCtx || 8192 },
      }),
    });
    if (res.ok) {
      console.log(`[LLM] Ollama pre-warm complete (${llmCfg.model}, num_ctx=${llmCfg.numCtx || 8192})`);
    } else {
      console.warn(`[LLM] Ollama pre-warm returned HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn(`[LLM] Ollama pre-warm skipped (${err?.message || 'unavailable'})`);
  } finally {
    clearTimeout(timer);
  }
}

async function streamOllama(
  webContents,
  requestId,
  systemPrompt,
  conversationMessages,
  signal,
  onFirstToken,
  requestOptions = {}
) {
  const baseUrl = LLM_CONFIG.ollamaHost.replace(/\/$/, '');
  await ensureOllamaReachable(baseUrl, signal);
  const llmCfg = getEffectiveLlmSettings();
  const options = {
    ...(requestOptions && typeof requestOptions === 'object' ? requestOptions : {}),
    num_ctx: llmCfg.numCtx || 8192,
  };

  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: llmCfg.model,
      messages: [{ role: 'system', content: systemPrompt }, ...conversationMessages],
      stream: true,
      options,
    }),
  });

  if (!response.ok) {
    const err = new Error(`Ollama returned HTTP ${response.status}`);
    err.httpStatus = response.status;
    throw err;
  }
  if (!response.body) {
    throw new Error('Ollama response had no readable stream body');
  }

  let firstTokenMarked = false;
  const markFirstToken = () => {
    if (!firstTokenMarked) {
      firstTokenMarked = true;
      if (typeof onFirstToken === 'function') onFirstToken();
    }
  };
  markFirstToken();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      const parsed = JSON.parse(line);
      const token = parsed.message?.content;
      if (typeof token === 'string' && token.length > 0 && !webContents.isDestroyed()) {
        webContents.send('llm:token', { requestId, token });
      }
      if (parsed.done) {
        return;
      }
    }
  }

  const trailing = buffer.trim();
  if (trailing) {
    const parsed = JSON.parse(trailing);
    const token = parsed.message?.content;
    if (typeof token === 'string' && token.length > 0 && !webContents.isDestroyed()) {
      webContents.send('llm:token', { requestId, token });
    }
  }
}

async function streamGemini(
  webContents,
  requestId,
  systemPrompt,
  conversationMessages,
  signal,
  onFirstToken
) {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(LLM_CONFIG.geminiModel)}` +
    `:streamGenerateContent?alt=sse&key=${encodeURIComponent(LLM_CONFIG.geminiApiKey)}`;

  const contents = conversationMessages.map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.role === 'system' ? `[Event: ${msg.content}]` : msg.content }],
  }));

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini returned HTTP ${response.status}`);
  }
  if (!response.body) {
    throw new Error('Gemini response had no readable stream body');
  }
  if (typeof onFirstToken === 'function') onFirstToken();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const jsonText = line.slice(5).trim();
      if (!jsonText || jsonText === '[DONE]') continue;

      const parsed = JSON.parse(jsonText);
      const parts = parsed.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (typeof part.text === 'string' && part.text.length > 0 && !webContents.isDestroyed()) {
            webContents.send('llm:token', { requestId, token: part.text });
          }
        }
      }
    }
  }
}

async function handleStreamChat(webContents, payload, externalController = null, jobMeta = null) {
  const { requestId, context } = payload || {};
  if (!requestId) return;

  const controller = externalController || new AbortController();
  activeStreams.set(requestId, controller);

  const mode = typeof context?.mode === 'string' && context.mode ? context.mode : 'chat';
  const buffered = isBufferedCodingMode(mode);
  const privateMode = isPrivateCodingMode(mode);
  const codingCfg = getCodingSettings();

  let systemPrompt = '';
  let conversationMessages = [];
  if (mode === 'duck') {
    const built = buildDuckPrompt(getPetVoiceSummary(context), buildConversationMessages(context?.recentMessages));
    systemPrompt = built.system;
    conversationMessages = built.messages;
  } else if (mode === 'explain') {
    const built = buildExplainPrompt(getPetVoiceSummary(context), context?._rawSnippet || '');
    systemPrompt = built.system;
    conversationMessages = built.messages;
  } else if (mode === 'journal') {
    const derived = context?.derivedJournal || upsertTodayJournalDerived() || {
      date: formatLocalDate(),
      minutesByCategory: { coding: 0, browser: 0, comms: 0, docs: 0, media: 0, other: 0 },
      sessions: 0,
      breaksTaken: 0,
      petMood: getActivePetMoodLabel(),
      promptReviews: focusRuntime.promptReviewsToday,
      duckAhaCount: focusRuntime.duckAhaToday,
    };
    const built = buildJournalPrompt(getPetVoiceSummary(context), derived);
    systemPrompt = built.system;
    conversationMessages = built.messages;
  } else if (mode === 'promptReview') {
    const coachAction = context?.promptCoachAction || 'review';
    const built = coachAction !== 'review'
      ? buildPromptRewritePrompt(
          getPetVoiceSummary(context),
          context?._rawPrompt || '',
          coachAction,
          {
            lastImproved: context?._lastImproved || '',
            expanded: Boolean(context?.expanded),
            extra: context?.extra || '',
            answers: Array.isArray(context?._answers) ? context._answers : [],
            retryReminder: context?._retryReminder || '',
          }
        )
      : buildPromptReviewPrompt(
          getPetVoiceSummary(context),
          context?._rawPrompt || '',
          {
            expanded: Boolean(context?.expanded),
            maxChars: codingCfg.promptCoach.maxChars,
            retryReminder: context?._retryReminder || '',
          }
        );
    systemPrompt = built.system;
    conversationMessages = built.messages;
  } else {
    systemPrompt = buildSystemPrompt(context);
    conversationMessages = buildConversationMessages(context?.recentMessages);
  }

  const lastUserMsg = [...conversationMessages].reverse().find((m) => m.role === 'user');
  const lastUserText = lastUserMsg ? lastUserMsg.content : '';
  const originalTextForGuard = mode === 'explain'
    ? String(context?._rawSnippet || '')
    : mode === 'promptReview'
      ? String(context?._rawPrompt || '')
      : '';

  const llmCfg = getEffectiveLlmSettings();
  const canUseGemini = Boolean(LLM_CONFIG.geminiFallback && LLM_CONFIG.geminiApiKey);
  const circuitOpen = canUseGemini && Date.now() < ollamaCircuitOpenUntil;
  const allowCloudFallbackForMode = mode === 'explain'
    ? codingCfg.explainClipboard.allowCloudFallback
    : mode === 'promptReview'
      ? codingCfg.promptCoach.allowCloudFallback
      : true;

  console.log(
    '[LLM] Request:',
    buildSafeLlmLogPayload({
      requestId,
      context,
      messages: conversationMessages,
      systemPrompt,
      provider: circuitOpen ? 'gemini' : 'ollama',
    })
  );

  let collectedTokens = '';
  const streamWebContents = buffered
    ? {
        isDestroyed: () => webContents.isDestroyed(),
        send: (channel, data) => {
          if (channel === 'llm:token' && data?.requestId === requestId && typeof data.token === 'string') {
            collectedTokens += data.token;
            return;
          }
          if (!webContents.isDestroyed()) {
            webContents.send(channel, data);
          }
        },
      }
    : webContents;

  const emitDoneSuccess = () => {
    if (webContents.isDestroyed()) return;
    if (!buffered) {
      webContents.send('llm:done', { requestId, aborted: false });
      return;
    }

    const processed = postProcessCodingReply({
      mode,
      rawText: collectedTokens,
      originalText: originalTextForGuard,
      lastUserText,
      promptCoachAction: context?.promptCoachAction || 'review',
      maxChars: codingCfg.promptCoach.maxChars,
      expanded: Boolean(context?.expanded),
    });

    const coachAction = context?.promptCoachAction || 'review';

    // Anti-artifact guard: retry ONCE with explicit reminder; if still failing, return safe fallback.
    if (mode === 'promptReview' && !processed.ok && processed.reason === 'artifact-detected') {
      if (!context?._artifactRetried) {
        enqueueLlmRequest(webContents, {
          requestId,
          context: {
            ...context,
            _artifactRetried: true,
            _retryReminder: processed.text,
          },
        });
        return;
      }
      if (processed.fallbackText) {
        const fb = processed.fallbackText;
        activePromptReviewSession.lastImprovedText = fb;
        activePromptReviewSession.needsClarification = false;
        activePromptReviewSession.phase = 'finalized';
        webContents.send('llm:done', {
          requestId,
          aborted: false,
          mode,
          promptCoachAction: coachAction,
          postProcessed: true,
          finalText: fb,
          rewriteText: fb,
          rejected: false,
          reason: 'artifact-fallback',
          needsClarification: false,
          hasRewrite: true,
          keptSimple: true,
        });
        return;
      }
    }

    if (mode === 'promptReview' && processed.ok) {
      if (processed.rewriteText) {
        activePromptReviewSession.lastImprovedText = processed.rewriteText;
      }
      activePromptReviewSession.needsClarification = Boolean(processed.needsClarification);
      if (coachAction === 'finalize') {
        activePromptReviewSession.phase = 'finalized';
        activePromptReviewSession.needsClarification = false;
      } else if (coachAction === 'review') {
        if (processed.needsClarification && activePromptReviewSession.phase === 'initial') {
          activePromptReviewSession.phase = 'awaitingClarify';
        } else if (!processed.needsClarification) {
          activePromptReviewSession.phase = 'finalized';
          focusRuntime.promptReviewsToday += 1;
          upsertTodayJournalDerived(null, null);
        }
      }
    }

    if (mode === 'journal' && processed.ok && processed.text) {
      upsertTodayJournalDerived(null, processed.text);
    }

    if (mode === 'explain') {
      clearExplainBuffers();
    }

    webContents.send('llm:done', {
      requestId,
      aborted: false,
      mode,
      promptCoachAction: coachAction,
      postProcessed: true,
      finalText: processed.text,
      rewriteText: processed.rewriteText || '',
      rejected: !processed.ok,
      reason: processed.reason || null,
      needsClarification: Boolean(processed.needsClarification),
      hasRewrite: Boolean(processed.rewriteText),
    });
  };

  try {
    if (circuitOpen) {
      if (isCloudGatedMode(mode)) {
        const gateDec = evaluateCloudGateDecision({
          mode,
          allowCloudFallback: allowCloudFallbackForMode,
          canUseGemini,
          cloudConfirmed: Boolean(context?.cloudConfirmed),
        });
        if (gateDec.emitCloudRequired) {
          if (!webContents.isDestroyed()) {
            webContents.send('llm:cloud-required', {
              requestId,
              mode,
              allowCloudFallback: gateDec.allowCloudFallback,
              geminiConfigured: gateDec.geminiConfigured,
            });
          }
          return;
        }
        if (!gateDec.allowCloud) {
          if (!webContents.isDestroyed()) {
            webContents.send('llm:error', {
              requestId,
              mode,
              message: gateDec.errorMessage || 'Ollama unavailable; cloud is off for this feature.',
            });
          }
          return;
        }
      }

      if (!privateMode) {
        console.log('[LLM] Circuit breaker open -> using Gemini fallback directly');
      }
      await streamGemini(
        streamWebContents,
        requestId,
        systemPrompt,
        conversationMessages,
        controller.signal,
        jobMeta?.onFirstToken
      );
      emitDoneSuccess();
      return;
    }

    const ollamaTemp = typeof context?.mode === 'string' && context.mode
      ? getTemperatureForMode(context.mode)
      : undefined;
    const ollamaRequestOptions = ollamaTemp !== undefined ? { temperature: ollamaTemp } : {};

    let lastErr = null;
    const maxRetries = 2;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        await streamOllama(
          streamWebContents,
          requestId,
          systemPrompt,
          conversationMessages,
          controller.signal,
          jobMeta?.onFirstToken,
          ollamaRequestOptions
        );
        ollamaConsecutiveFailures = 0;
        ollamaCircuitOpenUntil = 0;
        emitDoneSuccess();
        return;
      } catch (attemptErr) {
        lastErr = attemptErr;
        if (attemptErr?.name === 'AbortError' || controller.signal.aborted || jobMeta?.timedOut) {
          throw attemptErr;
        }
        if (attempt < maxRetries && isTransientOllamaError(attemptErr)) {
          const backoffMs = 300 * Math.pow(3, attempt);
          console.warn(`[LLM] Transient Ollama error (${attemptErr.message}), retrying in ${backoffMs}ms`);
          await sleepAbortable(backoffMs, controller.signal);
          continue;
        }
        throw attemptErr;
      }
    }
    throw lastErr;
  } catch (err) {
    if (jobMeta?.timedOut) {
      const timeoutMs = jobMeta.timeoutKind === 'total' ? llmCfg.totalTimeoutMs : llmCfg.firstTokenTimeoutMs;
      console.warn(`[LLM Queue] Request timed out (${jobMeta.timeoutKind || 'first-token'}, ${timeoutMs}ms):`, requestId);
      if (!webContents.isDestroyed()) {
        webContents.send('llm:error', {
          requestId,
          message: 'My circuits took too long to answer — try again?',
        });
      }
      return;
    }

    if (err.name === 'AbortError' || controller.signal.aborted) {
      if (mode === 'explain') clearExplainBuffers();
      if (!webContents.isDestroyed()) {
        webContents.send('llm:done', { requestId, aborted: true, mode });
      }
      return;
    }

    ollamaConsecutiveFailures += 1;
    if (canUseGemini && ollamaConsecutiveFailures >= llmCfg.circuitBreakerThreshold) {
      ollamaCircuitOpenUntil = Date.now() + llmCfg.circuitBreakerProbeMs;
      console.warn(
        `[LLM] Ollama circuit breaker OPEN for ${Math.round(llmCfg.circuitBreakerProbeMs / 1000)}s after ${ollamaConsecutiveFailures} failures`
      );
    }

    if (isConnectionRefusedError(err)) {
      if (isCloudGatedMode(mode)) {
        const gateDec = evaluateCloudGateDecision({
          mode,
          allowCloudFallback: allowCloudFallbackForMode,
          canUseGemini,
          cloudConfirmed: Boolean(context?.cloudConfirmed),
        });
        if (gateDec.emitCloudRequired) {
          if (!webContents.isDestroyed()) {
            webContents.send('llm:cloud-required', {
              requestId,
              mode,
              allowCloudFallback: gateDec.allowCloudFallback,
              geminiConfigured: gateDec.geminiConfigured,
            });
          }
          return;
        }
        if (!gateDec.allowCloud) {
          if (mode === 'explain') clearExplainBuffers();
          if (!webContents.isDestroyed()) {
            webContents.send('llm:error', {
              requestId,
              mode,
              message: gateDec.errorMessage || 'Ollama unavailable; cloud is off for this feature.',
            });
          }
          return;
        }
      }

      if (canUseGemini) {
        if (!privateMode) {
          console.log('LLM provider: gemini (fallback)');
        }
        try {
          await streamGemini(
            streamWebContents,
            requestId,
            systemPrompt,
            conversationMessages,
            controller.signal,
            jobMeta?.onFirstToken
          );
          emitDoneSuccess();
          return;
        } catch (geminiErr) {
          if (jobMeta?.timedOut) {
            if (!webContents.isDestroyed()) {
              webContents.send('llm:error', {
                requestId,
                message: 'My backup brain timed out — try again?',
              });
            }
            return;
          }
          if (geminiErr.name === 'AbortError' || controller.signal.aborted) {
            if (mode === 'explain') clearExplainBuffers();
            if (!webContents.isDestroyed()) {
              webContents.send('llm:done', { requestId, aborted: true, mode });
            }
            return;
          }
          console.error('[LLM] Gemini fallback error:', geminiErr.message);
          if (!webContents.isDestroyed()) {
            webContents.send('llm:error', {
              requestId,
              message: 'My backup brain had a hiccup — check my Gemini key or connection?',
            });
          }
          return;
        }
      }
    }

    if (mode === 'explain') clearExplainBuffers();
    console.error('[LLM] Ollama error:', err.message);
    if (!webContents.isDestroyed()) {
      const friendlyMessage = isConnectionRefusedError(err)
        ? "My brain isn't connected — is Ollama running?"
        : "My circuits fizzled on that thought. Try again?";
      webContents.send('llm:error', { requestId, message: friendlyMessage });
    }
  } finally {
    if (context && typeof context === 'object') {
      context._rawSnippet = null;
      context._rawPrompt = null;
      context._lastImproved = null;
    }
    activeStreams.delete(requestId);
  }
}

function pumpLlmQueue() {
  if (inFlightLlmJob || llmQueue.length === 0) return;

  const job = llmQueue.shift();
  if (job.aborted) {
    pumpLlmQueue();
    return;
  }

  const controller = new AbortController();
  const llmCfg = getEffectiveLlmSettings();
  job.controller = controller;
  job.timedOut = false;
  job.timeoutKind = null;
  inFlightLlmJob = job;

  console.log(`[LLM Queue] start type=${job.requestType} req=${job.requestId} remaining=${llmQueue.length}`);

  let firstTokenTimer = setTimeout(() => {
    if (!job.aborted && inFlightLlmJob === job) {
      job.timedOut = true;
      job.timeoutKind = 'first-token';
      controller.abort();
    }
  }, llmCfg.firstTokenTimeoutMs);

  const totalTimer = setTimeout(() => {
    if (!job.aborted && inFlightLlmJob === job) {
      job.timedOut = true;
      job.timeoutKind = 'total';
      controller.abort();
    }
  }, llmCfg.totalTimeoutMs);

  job.onFirstToken = () => {
    if (firstTokenTimer !== null) {
      clearTimeout(firstTokenTimer);
      firstTokenTimer = null;
    }
  };

  Promise.resolve(handleStreamChat(job.webContents, job.payload, controller, job))
    .catch((err) => {
      console.error('[LLM Queue] Unexpected job error:', err?.message || err);
    })
    .finally(() => {
      if (firstTokenTimer !== null) {
        clearTimeout(firstTokenTimer);
        firstTokenTimer = null;
      }
      clearTimeout(totalTimer);
      if (inFlightLlmJob === job) {
        inFlightLlmJob = null;
      }
      console.log(`[LLM Queue] finish type=${job.requestType} req=${job.requestId} remaining=${llmQueue.length}`);
      pumpLlmQueue();
    });
}

function enqueueLlmRequest(webContents, payload) {
  const { requestId, context } = payload || {};
  if (!requestId) return;

  const rawType = String(context?.requestType || 'user').toLowerCase();
  const requestType =
    rawType === 'activity'
      ? 'activity'
      : rawType === 'banter'
        ? 'banter'
        : rawType === 'proactive'
          ? 'proactive'
          : 'user';

  const job = {
    webContents,
    payload,
    requestId,
    requestType,
    aborted: false,
    timedOut: false,
    controller: null,
  };

  if (requestType === 'user') {
    for (let i = llmQueue.length - 1; i >= 0; i -= 1) {
      if (llmQueue[i].requestType === 'banter' || llmQueue[i].requestType === 'activity') {
        const dropped = llmQueue.splice(i, 1)[0];
        dropped.aborted = true;
        if (dropped.webContents && !dropped.webContents.isDestroyed?.()) {
          dropped.webContents.send('llm:done', { requestId: dropped.requestId, aborted: true });
        }
        console.log(`[LLM Queue] preempted queued ${dropped.requestType} req=${dropped.requestId}`);
      }
    }

    if (
      inFlightLlmJob &&
      (inFlightLlmJob.requestType === 'banter' || inFlightLlmJob.requestType === 'activity')
    ) {
      inFlightLlmJob.aborted = true;
      inFlightLlmJob.controller?.abort();
      console.log(
        `[LLM Queue] aborted in-flight ${inFlightLlmJob.requestType} req=${inFlightLlmJob.requestId} for user chat`
      );
    }

    llmQueue.unshift(job);
  } else if (requestType === 'activity') {
    llmQueue.push(job);
  } else {
    const firstActivityIdx = llmQueue.findIndex((q) => q.requestType === 'activity');
    if (firstActivityIdx === -1) {
      llmQueue.push(job);
    } else {
      llmQueue.splice(firstActivityIdx, 0, job);
    }
  }

  console.log(
    `[LLM Queue] enqueue type=${requestType} req=${requestId} depth=${llmQueue.length} inFlight=${inFlightLlmJob ? inFlightLlmJob.requestId : 'none'}`
  );
  pumpLlmQueue();
}

function abortLlmRequest(requestId) {
  if (!requestId) return;

  for (let i = llmQueue.length - 1; i >= 0; i -= 1) {
    if (llmQueue[i].requestId === requestId) {
      const removed = llmQueue.splice(i, 1)[0];
      removed.aborted = true;
      if (removed.webContents && !removed.webContents.isDestroyed?.()) {
        removed.webContents.send('llm:done', { requestId: removed.requestId, aborted: true });
      }
    }
  }

  if (inFlightLlmJob && inFlightLlmJob.requestId === requestId) {
    inFlightLlmJob.aborted = true;
    inFlightLlmJob.controller?.abort();
    return;
  }

  const controller = activeStreams.get(requestId);
  if (controller) {
    controller.abort();
    activeStreams.delete(requestId);
  }
}

function createFallbackTrayIcon() {
  // 16x16 dark-grey + cyan robot head PNG fallback if assets/tray.ico is missing
  const fallbackDataUrl =
    'data:image/png;base64,' +
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWElEQVR42mNgGAUgw4AJ' +
    '6B/DwP8QGgNjdTAyMv7///8/AwMDEwMDEwMDEwMDEwMDIyMjI6aB0Q2AGY4fP8bAwMCA' +
    'oYmREUMTIyOGJkZGDExMTEwMAL+aEfk5W9lGAAAAAElFTkSuQmCC';
  return nativeImage.createFromDataURL(fallbackDataUrl);
}

function loadTrayIcon() {
  const icoPath = path.join(__dirname, 'assets', 'tray.ico');
  if (fs.existsSync(icoPath)) {
    const icon = nativeImage.createFromPath(icoPath);
    if (!icon.isEmpty()) return icon;
  }
  console.warn('[Tray] assets/tray.ico missing or empty, using fallback PNG');
  return createFallbackTrayIcon();
}

let lastChatModeFocusAt = 0;

function popupMenuWithDismiss(menu, { fromTray = false } = {}) {
  if (!menu) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (fromTray && tray) tray.popUpContextMenu(menu);
    return;
  }
  const shouldUseWindowPopup = !fromTray || mainWindow.isVisible();
  if (!shouldUseWindowPopup) {
    tray.popUpContextMenu(menu);
    return;
  }
  const wasFocusable = mainWindow.isFocusable();
  if (!wasFocusable) {
    mainWindow.setFocusable(true);
  }
  if (!mainWindow.isFocused()) {
    mainWindow.focus();
  }
  menu.popup({
    window: mainWindow,
    callback: () => {
      setTimeout(() => {
        if (
          !wasFocusable &&
          !mainWindow.isDestroyed() &&
          Date.now() - lastChatModeFocusAt > 300
        ) {
          mainWindow.blur();
          mainWindow.setFocusable(false);
        }
      }, 80);
    },
  });
}

const CARET_POLL_INTERVAL_MS = 800;
let caretPollTimer = null;
let caretPollInFlight = false;
let lastSentCaretZone = null;

function emitCaretZone(zone, { forceSend = false } = {}) {
  if (!forceSend && zonesApproximatelyEqual(lastSentCaretZone, zone)) return;
  lastSentCaretZone = zone;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:caret-zone', zone);
  }
}

function stopCaretPolling() {
  if (caretPollTimer !== null) {
    clearInterval(caretPollTimer);
    caretPollTimer = null;
  }
  emitCaretZone(null);
}

async function pollCaretOnce({ forceSend = false } = {}) {
  if (
    process.platform !== 'win32' ||
    caretPollInFlight ||
    suspendedAt !== null ||
    persistedState?.settings?.avoidTextCaret === false ||
    !mainWindow ||
    mainWindow.isDestroyed() ||
    !mainWindow.isVisible()
  ) {
    return;
  }
  caretPollInFlight = true;
  try {
    if (!psHost) {
      psHost = new PersistentPowerShellHost({
        onSpawn: () => diagnosticsCollector?.recordProbeRun(),
      });
    }
    const sample = await psHost.sampleCaret();
    if (
      suspendedAt !== null ||
      persistedState?.settings?.avoidTextCaret === false ||
      !mainWindow ||
      mainWindow.isDestroyed() ||
      !mainWindow.isVisible()
    ) {
      emitCaretZone(null);
      return;
    }

    const isSelf = Number(sample?.pid) === process.pid;
    let normalizedSample = { ...sample, isSelf };
    if (sample?.coords === 'physical' && sample?.caretRect) {
      const [wx, wy] = mainWindow.getPosition();
      const disp = screen.getDisplayNearestPoint({
        x: Math.round(wx + WINDOW_SIZE / 2),
        y: Math.round(wy + WINDOW_SIZE / 2),
      });
      const sf = Number(disp?.scaleFactor) > 0 ? Number(disp.scaleFactor) : 1;
      if (sf !== 1) {
        normalizedSample = {
          ...normalizedSample,
          caretRect: {
            left: Math.round(sample.caretRect.left / sf),
            top: Math.round(sample.caretRect.top / sf),
            right: Math.round(sample.caretRect.right / sf),
            bottom: Math.round(sample.caretRect.bottom / sf),
          },
          coords: 'logical',
        };
      }
    }
    const screenZone = buildCaretExclusionZone(normalizedSample);
    if (!screenZone) {
      emitCaretZone(null, { forceSend });
      return;
    }

    const [winX, winY] = mainWindow.getPosition();
    const winScreenRect = {
      left: winX,
      top: winY,
      right: winX + WINDOW_SIZE,
      bottom: winY + WINDOW_SIZE,
    };
    if (!rectsOverlap(winScreenRect, screenZone)) {
      emitCaretZone(null, { forceSend });
      return;
    }
    const localZone = toLocalRect(screenZone, { x: winX, y: winY });
    emitCaretZone(localZone, { forceSend });
  } catch {
    // Keep silent on transient probe failures; never log caret coordinates.
  } finally {
    caretPollInFlight = false;
  }
}

function syncCaretPolling({ immediate = false } = {}) {
  const shouldRun =
    process.platform === 'win32' &&
    suspendedAt === null &&
    persistedState?.settings?.avoidTextCaret !== false &&
    Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());

  if (!shouldRun) {
    stopCaretPolling();
    return;
  }
  if (caretPollTimer === null) {
    caretPollTimer = setInterval(() => {
      pollCaretOnce();
    }, CARET_POLL_INTERVAL_MS);
  }
  if (immediate) {
    pollCaretOnce({ forceSend: true });
  }
}

function showWindowFromTray({ focus = false } = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (focus) {
    lastChatModeFocusAt = Date.now();
  }
  if (focus && !mainWindow.isFocusable()) {
    mainWindow.setFocusable(true);
  }
  if (!mainWindow.isVisible()) {
    if (focus) {
      mainWindow.show();
    } else {
      mainWindow.showInactive();
    }
    mainWindow.webContents.send('pet:visibility', true);
    syncCaretPolling({ immediate: true });
  } else if (focus && !mainWindow.isFocused()) {
    mainWindow.focus();
  }
}

function hideWindowToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
    mainWindow.webContents.send('pet:visibility', false);
    stopCaretPolling();
  }
}

function toggleWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    hideWindowToTray();
  } else {
    if (hiddenByMeeting) {
      meetingEscapeOverride = true;
      hiddenByMeeting = false;
      if (tray) tray.setToolTip('Cybercat — Desktop Pet');
    }
    showWindowFromTray();
  }
}

function triggerSnackSpawn() {
  showWindowFromTray();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:spawn-snack');
  }
}

function retirePetById(petId) {
  if (!persistedState || !Array.isArray(persistedState.pets) || persistedState.pets.length <= 1) {
    return { ok: false, error: 'Cannot retire the last remaining robot.' };
  }
  const idx = persistedState.pets.findIndex((p) => p.id === petId);
  if (idx === -1) {
    return { ok: false, error: 'Pet not found.' };
  }

  const [retired] = persistedState.pets.splice(idx, 1);
  if (!Array.isArray(persistedState.retiredPets)) {
    persistedState.retiredPets = [];
  }
  persistedState.retiredPets.push({
    ...retired,
    retiredAt: Date.now(),
  });
  prevHungerByPetId.delete(retired.id);
  firedLateNightByPetId.delete(retired.id);

  if (persistedState.activeChatPetId === retired.id || !getPetById(persistedState.activeChatPetId)) {
    persistedState.activeChatPetId = persistedState.pets[0].id;
  }

  flushSaveSync();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:state', {
      state: persistedState,
      elapsedMs: 0,
      isReset: false,
    });
  }
  console.log(`[Pets] Retired ${retired.name} (${retired.id}) -> retiredPets[]`);
  return { ok: true, retired, state: persistedState };
}

function truncateMenuLabel(text, max = 24) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length <= max ? clean : `${clean.slice(0, Math.max(1, max - 1)).trim()}…`;
}

function getAvoidTextCaretMode() {
  const s = persistedState?.settings;
  if (!s || s.avoidTextCaret === false) return 'off';
  if (s.avoidTextCaretMode === 'always' || s.avoidTextCaretMode === 'typing' || s.avoidTextCaretMode === 'off') {
    return s.avoidTextCaretMode;
  }
  return 'typing';
}

function setAvoidTextCaretMode(mode) {
  if (!persistedState) return;
  const normalized = mode === 'always' ? 'always' : mode === 'off' ? 'off' : 'typing';
  const enabled = normalized !== 'off';
  persistedState.settings = {
    ...persistedState.settings,
    avoidTextCaret: enabled,
    avoidTextCaretMode: normalized,
  };
  flushSaveSync();
  syncCaretPolling({ immediate: enabled });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:settings', persistedState.settings);
  }
  refreshTrayMenu();
}

function updateTrayTooltip() {
  if (!tray) return;
  const codingOn = persistedState?.settings?.coding?.enabled === true;
  const label = hiddenByMeeting
    ? 'Cybercat — quiet (meeting)'
    : focusRuntime.active
      ? 'Cybercat — Focus active'
      : codingOn
        ? 'Cybercat — Coding helper ON'
        : 'Cybercat — Desktop Pet';
  tray.setToolTip(truncateMenuLabel(label, 64));
}

function buildTrayMenu(contextPetId = null) {
  const isVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  const isMuted = Boolean(persistedState?.settings?.muted);
  const proactiveEnabled = persistedState?.settings?.proactiveEnabled !== false;
  const awarenessEnabled = persistedState?.settings?.awarenessEnabled !== false;
  const loginSettings = app.getLoginItemSettings();
  const codingCfg = getCodingSettings();
  const codingOn = codingCfg.enabled === true;
  const avoidMode = getAvoidTextCaretMode();

  const activePet = getPetById(contextPetId) || getActivePet();
  const shortPetName = truncateMenuLabel(activePet?.name || 'Bolt', 16);
  const petsList = Array.isArray(persistedState?.pets) ? persistedState.pets : [];

  const orderedForRemove = contextPetId
    ? [
        ...petsList.filter((p) => p.id === contextPetId),
        ...petsList.filter((p) => p.id !== contextPetId),
      ]
    : petsList;

  const activeRuntime = rendererPetStates.find((p) => p.name === activePet?.name);
  const isActivePetSleeping = activeRuntime?.state === 'sleep';

  const removeItems =
    petsList.length > 1
      ? orderedForRemove.map((pet) => ({
          label: `Remove ${truncateMenuLabel(pet.name, 16)}`,
          click: async () => {
            const safeName = truncateMenuLabel(pet.name, 16);
            const result = await dialog.showMessageBox({
              type: 'question',
              buttons: [`Remove ${safeName}`, 'Cancel'],
              defaultId: 1,
              cancelId: 1,
              title: `Remove ${safeName}`,
              message: `Remove ${safeName} from the desktop? Their memory will be kept in retiredPets.`,
            });
            if (result.response !== 0) return;
            retirePetById(pet.id);
            refreshTrayMenu();
          },
        }))
      : [];

  const showHideLabel = isVisible ? `Hide ${shortPetName}` : `Show ${shortPetName}`;
  const modelLabel = truncateMenuLabel(
    persistedState?.settings?.llm?.model || LLM_CONFIG.ollamaModel || 'ollama',
    24,
  );

  return Menu.buildFromTemplate([
    {
      label: showHideLabel,
      click: () => {
        toggleWindowVisibility();
        refreshTrayMenu();
      },
    },
    {
      label: 'Bring back',
      accelerator: 'CommandOrControl+Alt+B',
      click: () => bringBoltBack(),
    },
    {
      label: 'Give snack',
      accelerator: 'CommandOrControl+Alt+S',
      click: () => triggerSnackSpawn(),
    },
    { type: 'separator' },
    {
      label: 'Coding helper',
      submenu: [
        {
          label: 'Enable coding helper',
          type: 'checkbox',
          checked: codingOn,
          click: (menuItem) => {
            applyCodingSettingsPatchRuntime({ enabled: Boolean(menuItem.checked) });
            refreshTrayMenu();
          },
        },
        {
          label: focusRuntime.active ? 'Stop focus' : 'Start focus',
          enabled: Boolean(codingOn && codingCfg.focus?.enabled),
          click: () => {
            if (focusRuntime.active) {
              stopFocusSession({ manual: true });
            } else {
              startFocusSession({}, { autoStarted: false });
            }
            refreshTrayMenu();
          },
        },
        {
          label: 'Open Command Pad',
          accelerator: 'CommandOrControl+Alt+K',
          enabled: Boolean(codingOn && codingCfg.commandPad?.enabled),
          click: () => {
            showWindowFromTray({ focus: true });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('coding:open-panel', 'commandPad', { query: '' });
            }
          },
        },
        {
          label: 'Prompt review',
          accelerator: 'CommandOrControl+Alt+P',
          enabled: Boolean(codingOn && codingCfg.promptCoach?.enabled),
          click: () => {
            showWindowFromTray({ focus: true });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('coding:hotkey', { action: 'promptReview', empty: true, preview: '' });
            }
          },
        },
        {
          label: 'Explain clipboard',
          accelerator: 'CommandOrControl+Alt+E',
          enabled: Boolean(codingOn && codingCfg.explainClipboard?.enabled),
          click: () => {
            const rawText = String(clipboard.readText() || '').trim();
            showWindowFromTray({ focus: false });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('coding:hotkey', {
                action: 'explain',
                empty: !rawText,
                preview: rawText ? rawText.replace(/\s+/g, ' ').trim().slice(0, 80) : '',
              });
            }
          },
        },
        {
          label: 'Duck mode',
          accelerator: 'CommandOrControl+Alt+D',
          enabled: Boolean(codingOn && codingCfg.rubberDuck?.enabled),
          click: () => {
            showWindowFromTray({ focus: true });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('coding:hotkey', { action: 'duck' });
            }
          },
        },
        {
          label: 'Avoid text cursor',
          submenu: [
            {
              label: 'Off',
              type: 'radio',
              checked: avoidMode === 'off',
              click: () => setAvoidTextCaretMode('off'),
            },
            {
              label: 'When typing',
              type: 'radio',
              checked: avoidMode === 'typing',
              click: () => setAvoidTextCaretMode('typing'),
            },
            {
              label: 'Always in editor',
              type: 'radio',
              checked: avoidMode === 'always',
              click: () => setAvoidTextCaretMode('always'),
            },
          ],
        },
        { type: 'separator' },
        {
          label: 'Hotkey cheatsheet…',
          accelerator: 'CommandOrControl+Alt+H',
          click: () => {
            showWindowFromTray({ focus: true });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('coding:open-panel', 'cheatsheet', { toggle: false });
            }
          },
        },
        {
          label: 'Coding settings…',
          click: () => {
            showWindowFromTray({ focus: true });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('coding:open-panel', 'settings');
            }
          },
        },
      ],
    },
    {
      label: 'Activity awareness',
      submenu: [
        ...['off', 'rare', 'normal', 'chatty'].map((mode) => ({
          label: mode.charAt(0).toUpperCase() + mode.slice(1),
          type: 'radio',
          checked:
            mode === 'off'
              ? persistedState?.activityAwareness?.enabled !== true
              : persistedState?.activityAwareness?.enabled === true &&
                persistedState?.activityAwareness?.verbosity === mode,
          click: async () => {
            if (mode === 'off') {
              await applyActivitySettingsPatch({ enabled: false });
            } else {
              await applyActivitySettingsPatch({ enabled: true, verbosity: mode });
            }
            refreshTrayMenu();
          },
        })),
        { type: 'separator' },
        {
          label: "Forget today's activity",
          click: () => clearActivityTodayState(),
        },
      ],
    },
    {
      label: 'Pet',
      submenu: [
        {
          label: `Talk to ${shortPetName}`,
          click: () => {
            showWindowFromTray({ focus: true });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('pet:open-chat', activePet?.id);
            }
          },
        },
        {
          label: isActivePetSleeping ? `Wake ${shortPetName}` : `Sleep ${shortPetName}`,
          click: () => {
            showWindowFromTray({ focus: false });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('pet:set-sleep', {
                petId: activePet?.id || null,
                sleep: !isActivePetSleeping,
              });
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Reduce motion',
          type: 'checkbox',
          checked: Boolean(persistedState?.settings?.reducedMotion),
          click: (menuItem) => {
            if (!persistedState) return;
            persistedState.settings = {
              ...persistedState.settings,
              reducedMotion: Boolean(menuItem.checked),
            };
            flushSaveSync();
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('pet:settings', persistedState.settings);
            }
            refreshTrayMenu();
          },
        },
        {
          label: 'Mute sounds',
          type: 'checkbox',
          checked: isMuted,
          click: (menuItem) => {
            if (!persistedState) return;
            persistedState.settings = { ...persistedState.settings, muted: Boolean(menuItem.checked) };
            flushSaveSync();
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('pet:settings', persistedState.settings);
            }
            refreshTrayMenu();
          },
        },
        {
          label: 'Volume',
          submenu: [1, 0.75, 0.5, 0.25, 0.1].map((v) => ({
            label: `${Math.round(v * 100)}%`,
            type: 'radio',
            checked: Math.abs((persistedState?.settings?.volume ?? 0.8) - v) < 0.06,
            click: () => {
              if (!persistedState) return;
              persistedState.settings = { ...persistedState.settings, volume: v };
              flushSaveSync();
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('pet:settings', persistedState.settings);
              }
              refreshTrayMenu();
            },
          })),
        },
        {
          label: 'Proactive messages',
          type: 'checkbox',
          checked: proactiveEnabled,
          click: (menuItem) => {
            if (!persistedState) return;
            persistedState.settings = {
              ...persistedState.settings,
              proactiveEnabled: Boolean(menuItem.checked),
            };
            flushSaveSync();
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('pet:settings', persistedState.settings);
            }
            refreshTrayMenu();
          },
        },
        {
          label: 'Screen awareness',
          type: 'checkbox',
          checked: awarenessEnabled,
          click: async (menuItem) => {
            if (!persistedState) return;
            persistedState.settings = {
              ...persistedState.settings,
              awarenessEnabled: Boolean(menuItem.checked),
            };
            flushSaveSync();
            const snapshot = await ScreenAwareness.probe(Date.now());
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('pet:settings', persistedState.settings);
              mainWindow.webContents.send('pet:awareness', {
                awareness: snapshot,
                longFocus: codingStreakTicks >= PROACTIVE_CONFIG.longFocusStreakTicks,
              });
            }
            refreshTrayMenu();
          },
        },
        {
          label: 'Launch at startup',
          type: 'checkbox',
          checked: Boolean(loginSettings.openAtLogin),
          click: (menuItem) => {
            app.setLoginItemSettings({ openAtLogin: Boolean(menuItem.checked) });
            refreshTrayMenu();
          },
        },
        ...(petsList.length > 1
          ? [
              { type: 'separator' },
              {
                label: isVisible ? 'Hide all pets' : 'Show all pets',
                click: () => {
                  toggleWindowVisibility();
                  refreshTrayMenu();
                },
              },
              ...removeItems,
            ]
          : []),
        { type: 'separator' },
        {
          label: 'Reset stats',
          click: async () => {
            const result = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
              type: 'question',
              buttons: ['Reset', 'Cancel'],
              defaultId: 1,
              cancelId: 1,
              title: 'Reset Cybercat Stats',
              message: 'Reset Cybercat’s energy, hunger, and mood back to defaults?',
            });
            if (result.response !== 0 || !persistedState) return;
            for (const pet of persistedState.pets) {
              pet.stats = { energy: 80, hunger: 30, mood: 70 };
            }
            flushSaveSync();
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('pet:state', {
                state: persistedState,
                elapsedMs: 0,
                isReset: true,
              });
            }
          },
        },
      ],
    },
    {
      label: 'Model',
      submenu: [
        {
          label: modelLabel,
          enabled: false,
        },
      ],
    },
    { type: 'separator' },
    {
      label: 'Diagnostics',
      submenu: [
        {
          label: 'Toggle debug overlay',
          accelerator: 'F12',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('pet:toggle-debug-overlay');
            }
          },
        },
        {
          label: 'Export diagnostics',
          click: async () => {
            if (!diagnosticsCollector) return;
            try {
              await diagnosticsCollector.exportDiagnostics({
                dialog,
                parentWindow: mainWindow,
                state: persistedState,
                statePath: getStateFilePath(),
              });
            } catch (err) {
              console.error('[Diagnostics] Export failed:', err?.message || err);
            }
          },
        },
      ],
    },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildTrayMenu());
  updateTrayTooltip();
}

function createTray() {
  if (tray) return tray;
  tray = new Tray(loadTrayIcon());
  updateTrayTooltip();
  tray.setContextMenu(buildTrayMenu());

  tray.on('click', () => {
    toggleWindowVisibility();
    refreshTrayMenu();
  });

  tray.on('right-click', () => {
    // Reuse the single Tray instance; rebuild menu contents before popping up
    refreshTrayMenu();
    popupMenuWithDismiss(buildTrayMenu(), { fromTray: true });
  });

  return tray;
}

function getCenteredWindowPosition() {
  const { workArea } = screen.getPrimaryDisplay();
  return {
    x: Math.round(workArea.x + (workArea.width - WINDOW_SIZE) / 2),
    y: Math.round(workArea.y + (workArea.height - WINDOW_SIZE) / 2),
  };
}

function clampWindowForPet(x, y, petRect, referencePoint = null) {
  const pet = petRect || {
    x: Math.round((WINDOW_SIZE - PET_SIZE) / 2),
    y: Math.round((WINDOW_SIZE - PET_SIZE) / 2),
    width: PET_SIZE,
    height: PET_SIZE,
  };
  const point = referencePoint || {
    x: Math.round(x + pet.x + pet.width / 2),
    y: Math.round(y + pet.y + pet.height / 2),
  };
  const display = screen.getDisplayNearestPoint(point);
  const area = display.workArea;
  const pad = 4;

  // Clamp so Bolt itself stays fully inside the target display's workArea,
  // allowing the transparent 520x520 territory to reach any screen corner/edge.
  const minWinX = area.x + pad - pet.x;
  const maxWinX = area.x + area.width - pad - pet.x - pet.width;
  const minWinY = area.y + pad - pet.y;
  const maxWinY = area.y + area.height - pad - pet.y - pet.height;

  return {
    x: Math.round(clamp(x, minWinX, Math.max(minWinX, maxWinX))),
    y: Math.round(clamp(y, minWinY, Math.max(minWinY, maxWinY))),
  };
}

function getVisibleWindowBounds(winX, winY) {
  const center = {
    x: Math.round(winX + WINDOW_SIZE / 2),
    y: Math.round(winY + WINDOW_SIZE / 2),
  };
  const area = screen.getDisplayNearestPoint(center).workArea;
  return {
    left: Math.max(0, area.x - winX),
    top: Math.max(0, area.y - winY),
    right: Math.min(WINDOW_SIZE, area.x + area.width - winX),
    bottom: Math.min(WINDOW_SIZE, area.y + area.height - winY),
  };
}

function sendVisibleBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [x, y] = mainWindow.getPosition();
  mainWindow.webContents.send('pet:territory-bounds', getVisibleWindowBounds(x, y));
}

function bringBoltBack() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (hiddenByMeeting) {
    meetingEscapeOverride = true;
    hiddenByMeeting = false;
    if (tray) tray.setToolTip('Cybercat — Desktop Pet');
  }
  const centered = getCenteredWindowPosition();
  mainWindow.setPosition(centered.x, centered.y);
  if (persistedState) {
    persistedState.window = { ...centered };
    flushSaveSync();
  }
  showWindowFromTray();
  sendVisibleBounds();
  pollCaretOnce({ forceSend: true });
}

function resolveInitialWindowPosition() {
  if (
    persistedState?.window &&
    Number.isFinite(persistedState.window.x) &&
    Number.isFinite(persistedState.window.y)
  ) {
    return clampWindowForPet(persistedState.window.x, persistedState.window.y, null);
  }
  return getCenteredWindowPosition();
}

function createWindow(initialStatePayload) {
  const initialPos = resolveInitialWindowPosition();
  if (persistedState) {
    persistedState.window = { ...initialPos };
    flushSaveSync();
  }

  const win = new BrowserWindow({
    x: initialPos.x,
    y: initialPos.y,
    width: WINDOW_SIZE,
    height: WINDOW_SIZE,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow = win;

  // Intercept Alt+F4 / window close so it hides to tray unless explicitly quitting
  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hideWindowToTray();
    }
  });

  win.on('hide', () => {
    if (!win.isDestroyed()) win.webContents.send('pet:visibility', false);
  });
  win.on('minimize', () => {
    if (!win.isDestroyed()) win.webContents.send('pet:visibility', false);
  });
  win.on('show', () => {
    if (!win.isDestroyed()) win.webContents.send('pet:visibility', true);
  });
  win.on('restore', () => {
    if (!win.isDestroyed()) win.webContents.send('pet:visibility', true);
  });
  win.on('blur', () => {
    if (!win.isDestroyed() && (!win.isVisible() || win.isMinimized())) {
      win.webContents.send('pet:visibility', false);
    }
  });

  // Start in pass-through mode while keeping mousemove events forwarded for hit-testing
  win.setIgnoreMouseEvents(true, { forward: true });

  win.webContents.once('did-finish-load', () => {
    if (!win.isDestroyed()) {
      const timeInfo = getTimePeriodInfo();
      lastLoggedPeriod = timeInfo.period;
      win.webContents.send('pet:state', {
        ...initialStatePayload,
        visibleBounds: getVisibleWindowBounds(initialPos.x, initialPos.y),
        timeInfo,
        awareness: currentAwareness,
        longFocus: codingStreakTicks >= PROACTIVE_CONFIG.longFocusStreakTicks,
      });
    }
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      event.preventDefault();
      if (!win.isDestroyed()) {
        win.webContents.send('pet:toggle-debug-overlay');
      }
    }
  });

  win.loadFile('index.html');
}

function registerIpcHandlers() {
  ipcMain.on('pet:set-mouse-capture', (_event, capture) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    if (capture) {
      mainWindow.setIgnoreMouseEvents(false);
    } else {
      mainWindow.setIgnoreMouseEvents(true, { forward: true });
    }
  });

  ipcMain.on('pet:show-context-menu', (_event, targetPetId) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    popupMenuWithDismiss(buildTrayMenu(typeof targetPetId === 'string' ? targetPetId : null), { fromTray: false });
  });

  ipcMain.handle('pet:copy-text', (_event, text) => {
    if (typeof text !== 'string' || !text.trim()) return { ok: false };
    clipboard.writeText(text);
    return { ok: true };
  });

  ipcMain.handle('pet:set-chat-mode', (_event, open) => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;

    if (open) {
      lastChatModeFocusAt = Date.now();
      if (!mainWindow.isFocusable()) {
        mainWindow.setFocusable(true);
      }
      if (!mainWindow.isFocused()) {
        mainWindow.focus();
      }
    } else {
      if (mainWindow.isFocused()) {
        mainWindow.blur();
      }
      if (mainWindow.isFocusable()) {
        mainWindow.setFocusable(false);
      }
    }

    return mainWindow.getBounds();
  });

  ipcMain.on('pet:save', (_event, diff) => {
    mergeStateDiff(diff);
    scheduleSave();
  });

  ipcMain.on('pet:diag-metrics', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return;
    diagnosticsCollector?.updateRendererMetrics(payload);
    if (Array.isArray(payload.pets)) {
      rendererPetStates = payload.pets.map((p) => ({
        name: String(p.name || ''),
        state: String(p.state || ''),
      }));
    }
  });

  ipcMain.handle('pet:get-diag-snapshot', () => {
    return diagnosticsCollector ? diagnosticsCollector.getOverlaySnapshot() : null;
  });

  ipcMain.handle('pet:get-activity-settings', () => {
    return persistedState?.activityAwareness || createDefaultActivityAwareness();
  });

  ipcMain.handle('pet:set-activity-settings', async (_event, patch) => {
    const check = validateActivitySettingsPatch(patch);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    return applyActivitySettingsPatch(patch);
  });

  ipcMain.handle('pet:mute-activity-category', (_event, payload) => {
    if (!payload || typeof payload !== 'object' || typeof payload.category !== 'string' || !payload.category.trim()) {
      return { ok: false, error: 'Invalid category' };
    }
    const untilTs =
      typeof payload.untilTs === 'number' && Number.isFinite(payload.untilTs)
        ? payload.untilTs
        : (() => {
            const d = new Date();
            d.setHours(24, 0, 0, 0);
            return d.getTime();
          })();
    if (!persistedState) return { ok: false, error: 'State not ready' };
    persistedState.activityAwareness = sanitizeActivityAwareness({
      ...persistedState.activityAwareness,
      mutedCategories: {
        ...(persistedState.activityAwareness?.mutedCategories || {}),
        [payload.category.trim()]: untilTs,
      },
    });
    scheduleSave();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pet:activity-settings', persistedState.activityAwareness);
    }
    return { ok: true, settings: persistedState.activityAwareness };
  });

  ipcMain.handle('pet:clear-activity-today', () => {
    clearActivityTodayState();
    return { ok: true };
  });

  ipcMain.handle('pet:get-last-activity-decision', () => {
    return {
      decision: lastActivityDecision,
      snapshot: activityAnalyzer.getSnapshot(),
      budget: activityBudgetState,
    };
  });

  ipcMain.on('pet:drag-start', (_event, { screenX, screenY, petRect, petId } = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setIgnoreMouseEvents(false);
    const [windowX, windowY] = mainWindow.getPosition();
    const cursorPt = screen.getCursorScreenPoint();
    dragOrigin = {
      windowX,
      windowY,
      lastX: windowX,
      lastY: windowY,
      cursorX: Number.isFinite(cursorPt?.x) ? cursorPt.x : Number(screenX) || 0,
      cursorY: Number.isFinite(cursorPt?.y) ? cursorPt.y : Number(screenY) || 0,
      petRect: petRect || null,
      petId: petId || persistedState?.activeChatPetId || null,
    };
  });

  ipcMain.on('pet:drag-move', (_event, { screenX, screenY } = {}) => {
    if (!dragOrigin || !mainWindow || mainWindow.isDestroyed()) return;
    const cursorPt = screen.getCursorScreenPoint();
    const curX = Number.isFinite(cursorPt?.x) ? cursorPt.x : Number(screenX) || dragOrigin.cursorX;
    const curY = Number.isFinite(cursorPt?.y) ? cursorPt.y : Number(screenY) || dragOrigin.cursorY;
    const rawX = dragOrigin.windowX + (curX - dragOrigin.cursorX);
    const rawY = dragOrigin.windowY + (curY - dragOrigin.cursorY);

    // Clamp Bolt's sprite rect to the workArea of the display under the cursor
    const clamped = clampWindowForPet(rawX, rawY, dragOrigin.petRect, {
      x: Math.round(curX),
      y: Math.round(curY),
    });
    if (clamped.x !== dragOrigin.lastX || clamped.y !== dragOrigin.lastY) {
      dragOrigin.lastX = clamped.x;
      dragOrigin.lastY = clamped.y;
      mainWindow.setBounds({
        x: clamped.x,
        y: clamped.y,
        width: WINDOW_SIZE,
        height: WINDOW_SIZE,
      });
    }
  });

  ipcMain.on('pet:drag-end', (_event, payload = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const targetPetId = payload?.petId || dragOrigin?.petId || persistedState?.activeChatPetId;
    dragOrigin = null;

    const [x, y] = mainWindow.getPosition();
    if (persistedState) {
      const now = Date.now();
      persistedState.window = { x, y };
      const pet = getPetById(targetPetId);
      if (pet) {
        pet.lastInteractionAt = now;
        pet.lastEngagedAt = now;
        pet.stats.mood = clamp(pet.stats.mood + 2, 0, 100);
      }
      scheduleSave();
    }
    sendVisibleBounds();
    pollCaretOnce({ forceSend: true });
  });

  ipcMain.on('pet:drag-cancel', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (dragOrigin) {
      mainWindow.setBounds({
        x: dragOrigin.windowX,
        y: dragOrigin.windowY,
        width: WINDOW_SIZE,
        height: WINDOW_SIZE,
      });
      dragOrigin = null;
    }
    sendVisibleBounds();
  });

  ipcMain.handle(
    'pet:apply-session-tick',
    async (
      _event,
      { elapsedMs, isAsleep, asleepByPetId, chatOpen, chatInputFocused, isDragging, miniGameOpen, mutualProximityMs } = {}
    ) => {
      if (!persistedState) return null;
      const now = Date.now();
      lastSessionTickAt = now;
      const ranges = getResolvedPeriodRanges();
      const prevInfo = lastLoggedPeriod ? ranges[lastLoggedPeriod] : null;
      const timeInfo = getTimePeriodInfo();

      if (lastLoggedPeriod && lastLoggedPeriod !== timeInfo.period) {
        const prevSleepS = Math.round((prevInfo?.sleepMs || 30000) / 1000);
        const nextSleepS = Math.round(timeInfo.sleepMs / 1000);
        console.log(
          `time: ${lastLoggedPeriod} -> ${timeInfo.period} (sleep threshold ${prevSleepS}s -> ${nextSleepS}s)`
        );
      }
      lastLoggedPeriod = timeInfo.period;

      const asleepMap = asleepByPetId && typeof asleepByPetId === 'object' ? asleepByPetId : null;
      persistedState.pets = persistedState.pets.map((pet) => {
        const petAsleep = asleepMap ? Boolean(asleepMap[pet.id]) : Boolean(isAsleep);
        let updated = applyDecay(pet, elapsedMs, {
          isAsleep: petAsleep,
          isStartup: false,
          energyDecayMult: timeInfo.energyDecayMult,
        });
        const traitElapsedMs = Math.max(0, now - (updated.lastTraitUpdateAt || now));
        updated.traits = applyTraitDecay(updated.traits, traitElapsedMs);
        updated.lastTraitUpdateAt = now;
        updated = checkAbandonedDays(updated, now);
        updated.lastSeenAt = now;
        return updated;
      });

      const curSystemIdleSec = safeGetSystemIdleTime();
      const awareness = await ScreenAwareness.probe(now, { curSystemIdleSec });
      await sampleCodingForegroundApp({ awareness, curSystemIdleSec, now });

      const proactiveEvent = ProactiveEngine.evaluateTick(
        {
          isAsleep: Boolean(isAsleep) || hiddenByMeeting,
          asleepByPetId: asleepMap,
          chatOpen: Boolean(chatOpen),
          chatInputFocused: Boolean(chatInputFocused),
          isDragging: Boolean(isDragging),
          miniGameOpen: Boolean(miniGameOpen),
          curSystemIdleSec,
        },
        now
      );

      const banterEvent = !proactiveEvent
        ? ProactiveEngine.evaluateBanterTick(
            {
              asleepByPetId: asleepMap,
              chatOpen: Boolean(chatOpen),
              chatInputFocused: Boolean(chatInputFocused),
              isDragging: Boolean(isDragging),
              miniGameOpen: Boolean(miniGameOpen),
              mutualProximityMs: Number(mutualProximityMs) || 0,
              mockSystemIdleSec: undefined,
            },
            now
          )
        : null;

      scheduleSave();
      evaluateActivityTick(
        {
          chatOpen: Boolean(chatOpen),
          chatInputFocused: Boolean(chatInputFocused),
          isDragging: Boolean(isDragging),
          miniGameOpen: Boolean(miniGameOpen),
        },
        now
      );
      const activePet = getActivePet();
      return {
        stats: activePet ? activePet.stats : null,
        traits: activePet ? activePet.traits : null,
        pets: persistedState.pets.map((p) => ({
          id: p.id,
          stats: p.stats,
          traits: p.traits,
          interactions: p.interactions,
        })),
        timeInfo,
        proactiveEvent,
        banterEvent,
        awareness,
        longFocus: codingStreakTicks >= PROACTIVE_CONFIG.longFocusStreakTicks,
        codingFocusState: getPublicFocusState(now),
      };
    }
  );

  ipcMain.handle('pet:get-awareness-info', () => ScreenAwareness.getDebugInfo());

  ipcMain.handle('pet:force-awareness', async (_event, mode) => {
    const res = ScreenAwareness.setForceMode(mode);
    if (!res.ok) return res;
    const awareness = await ScreenAwareness.probe(Date.now());
    const payload = {
      awareness,
      longFocus: codingStreakTicks >= PROACTIVE_CONFIG.longFocusStreakTicks,
    };
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pet:awareness', payload);
    }
    return { ok: true, mode: res.mode, ...payload };
  });

  ipcMain.handle('pet:get-proactive-status', (_event, dndState = {}) =>
    ProactiveEngine.getStatus(dndState, Date.now(), dndState?.petId || null)
  );

  ipcMain.handle(
    'pet:force-proactive',
    (_event, { eventId, dndState = {}, fromChatCommand = false, petId = null } = {}) =>
      ProactiveEngine.forceEvent(eventId, dndState, Date.now(), { fromChatCommand, petId })
  );

  ipcMain.handle('pet:set-proactive-dnd', (_event, minutes) => {
    if (minutes === null || minutes === 'clear' || minutes === 'off' || Number(minutes) === 0) {
      proactiveDndUntil = null;
      return { ok: true, active: false };
    }
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins < 0) {
      return { ok: false, error: 'Usage: /proactive off <minutes> (or /proactive off clear)' };
    }
    proactiveDndUntil = Date.now() + mins * 60000;
    return { ok: true, active: true, minutes: mins };
  });

  ipcMain.handle('pet:proactive-outcome', (_event, { id, dismissed, petId = null } = {}) =>
    ProactiveEngine.recordOutcome(id, dismissed, Date.now(), petId)
  );

  ipcMain.on('pet:proactive-log', (_event, { id, text } = {}) => {
    console.log(`proactive: ${id || 'unknown'} FIRED -> '${String(text || '').replace(/\s+/g, ' ').trim()}'`);
  });

  ipcMain.handle('pet:get-time-info', () => getTimePeriodInfo());

  ipcMain.handle('pet:set-time-override', (_event, hhmm) => {
    if (hhmm === null || hhmm === 'clear' || hhmm === 'reset') {
      timeOverrideMinutes = null;
    } else {
      const match = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
      if (!match) return { ok: false, error: 'Usage: /time override HH:MM (or /time override clear)' };
      const h = Number(match[1]);
      const m = Number(match[2]);
      if (h < 0 || h > 23 || m < 0 || m > 59) {
        return { ok: false, error: 'Hour must be 00..23 and minute 00..59.' };
      }
      timeOverrideMinutes = h * 60 + m;
    }

    const prev = lastLoggedPeriod;
    const prevInfo = prev ? getResolvedPeriodRanges()[prev] : null;
    const info = getTimePeriodInfo();
    if (prev && prev !== info.period) {
      const prevSleepS = Math.round((prevInfo?.sleepMs || 30000) / 1000);
      const nextSleepS = Math.round(info.sleepMs / 1000);
      console.log(`time: ${prev} -> ${info.period} (sleep threshold ${prevSleepS}s -> ${nextSleepS}s)`);
    }
    lastLoggedPeriod = info.period;
    return { ok: true, timeInfo: info };
  });

  ipcMain.handle('pet:evolve-trait', (_event, event) => {
    if (!persistedState) return null;
    const pet = getPetById(event?.petId || persistedState.activeChatPetId);
    if (!pet) return null;
    const now = Date.now();
    const type = typeof event === 'string' ? event : event?.type;

    if (type === 'user_message') {
      const prevMsgAt = pet.lastUserMessageAt;
      pet.traits = evolveTraits(pet.traits, { type: 'user_message' });

      if (typeof event?.length === 'number' && event.length > 100) {
        pet.traits = evolveTraits(pet.traits, { type: 'user_message_long' });
      }
      if (typeof prevMsgAt === 'number' && now - prevMsgAt <= 60000) {
        pet.traits = evolveTraits(pet.traits, { type: 'quick_exchange' });
      }

      const today = getLocalDateKey(now);
      if (pet.dailyChatDate !== today) {
        pet.dailyChatDate = today;
        pet.dailyChatCount = 0;
        pet.balancedDayAwarded = false;
      }
      pet.dailyChatCount += 1;
      if (pet.dailyChatCount >= 5 && !pet.balancedDayAwarded) {
        pet.balancedDayAwarded = true;
        pet.traits = evolveTraits(pet.traits, { type: 'balanced_day' });
      }
      pet.lastUserMessageAt = now;
      pet.lastAbandonedAt = now;
      pet.lastEngagedAt = now;
    } else {
      pet.traits = evolveTraits(pet.traits, event);
    }

    pet.lastTraitUpdateAt = now;
    scheduleSave();
    return { ...pet.traits };
  });

  const TRAIT_SIMULATIONS = {
    'week-chatty': {
      chatty: 24,
      curious: 16,
      chill: 5,
      clingy: -4,
      grumpy: -4,
    },
  };

  ipcMain.handle('pet:set-trait', (_event, { name, value, petId } = {}) => {
    if (!persistedState) return null;
    const pet = getPetById(petId || persistedState.activeChatPetId);
    if (!pet) return null;
    const key = String(name || '').toLowerCase();
    const num = Number(value);
    if (!TRAIT_NAMES.includes(key) || !Number.isFinite(num)) {
      return { ok: false, error: `Invalid trait or value. Use one of: ${TRAIT_NAMES.join(', ')} (0..100).` };
    }
    pet.traits[key] = Number(clamp(num, 0, 100).toFixed(2));
    pet.lastTraitUpdateAt = Date.now();
    flushSaveSync();
    console.log(`evolveTraits[${pet.name}]: dev_set -> ${key} ${pet.traits[key].toFixed(1)}`);
    return { ok: true, petId: pet.id, traits: { ...pet.traits } };
  });

  ipcMain.handle('pet:simulate-trait', (_event, payload) => {
    if (!persistedState) return null;
    const preset = typeof payload === 'string' ? payload : payload?.preset;
    const pet = getPetById((typeof payload === 'object' ? payload?.petId : null) || persistedState.activeChatPetId);
    if (!pet) return null;
    const deltas = TRAIT_SIMULATIONS[String(preset || '').toLowerCase()];
    if (!deltas) {
      return { ok: false, error: `Unknown simulation "${preset}". Try: week-chatty` };
    }
    const changed = [];
    for (const name of TRAIT_NAMES) {
      const nextVal = clamp((pet.traits[name] ?? TRAIT_BASELINE) + (deltas[name] || 0), 0, 100);
      pet.traits[name] = Number(nextVal.toFixed(2));
      changed.push(`${name} ${pet.traits[name].toFixed(1)}`);
    }
    pet.lastTraitUpdateAt = Date.now();
    flushSaveSync();
    console.log(`evolveTraits[${pet.name}]: simulate_${preset} -> ${changed.join(', ')}`);
    return { ok: true, petId: pet.id, traits: { ...pet.traits } };
  });

  ipcMain.on('llm:stream-chat', (event, payload) => {
    enqueueLlmRequest(event.sender, payload);
  });

  ipcMain.on('llm:abort', (_event, requestId) => {
    abortLlmRequest(requestId);
    clearExplainBuffers();
  });

  // --- Coding helper IPC (all payloads strictly validated) ---
  function buildSafePetCtx(rawCtx) {
    const activePet = getPetById(rawCtx?.petId) || getActivePet();
    return {
      petId: activePet?.id || 'pet-1',
      petName: typeof rawCtx?.petName === 'string' ? rawCtx.petName.slice(0, 40) : (activePet?.name || 'Cybercat'),
      traits: sanitizeTraits(rawCtx?.traits || activePet?.traits),
      stats: activePet?.stats || { energy: 80, hunger: 30, mood: 70 },
    };
  }

  ipcMain.handle('coding:get-settings', () => ({
    ok: true,
    coding: getCodingSettings(),
    promptCoach: getCodingSettings().promptCoach,
    hotkeyStatuses: codingHotkeyStatuses,
    focusState: getPublicFocusState(),
  }));

  ipcMain.handle('coding:set-settings', (_event, patch) => {
    if (!persistedState) return { ok: false, error: 'State not ready.' };
    const validated = validateCodingSettingsPatch(patch);
    if (!validated.ok) return { ok: false, error: validated.error };

    const nextCoding = applyCodingSettingsPatch(persistedState.settings.coding, validated.value);
    persistedState.settings = {
      ...persistedState.settings,
      coding: nextCoding,
    };

    if (!nextCoding.enabled || !nextCoding.focus.enabled) {
      if (focusRuntime.active) stopFocusSession({ manual: false });
    }
    if (!nextCoding.enabled) {
      clearExplainBuffers();
      clearPromptReviewSessionMemory();
      codingSessionTracker?.reset();
      lastCodingForegroundDecision = 'none (coding disabled)';
    }

    flushSaveSync();
    const scRes = refreshCodingShortcuts();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('coding:settings', {
        coding: nextCoding,
        hotkeyStatuses: scRes.statuses,
      });
    }
    return {
      ok: true,
      settings: nextCoding,
      hotkeyStatuses: scRes.statuses,
    };
  });

  ipcMain.handle('coding:get-prompt-coach-settings', () => ({
    ok: true,
    settings: getCodingSettings().promptCoach,
    codingEnabled: getCodingSettings().enabled,
    hotkeyStatuses: codingHotkeyStatuses,
  }));

  ipcMain.handle('coding:set-prompt-coach-settings', (_event, patch) => {
    if (!persistedState) return { ok: false, error: 'State not ready.' };
    const validated = validatePromptCoachSettingsPatch(patch);
    if (!validated.ok) return { ok: false, error: validated.error };

    const nextCoding = applyCodingSettingsPatch(persistedState.settings.coding, {
      promptCoach: validated.value,
    });
    persistedState.settings = {
      ...persistedState.settings,
      coding: nextCoding,
    };
    flushSaveSync();
    const scRes = refreshCodingShortcuts();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('coding:settings', {
        coding: nextCoding,
        hotkeyStatuses: scRes.statuses,
      });
    }
    return {
      ok: true,
      settings: nextCoding.promptCoach,
      hotkeyStatuses: scRes.statuses,
    };
  });

  ipcMain.handle('coding:start-focus', (_event, cfg) => {
    if (cfg !== undefined && (typeof cfg !== 'object' || cfg === null || Array.isArray(cfg))) {
      return { ok: false, error: 'Invalid focus config' };
    }
    return startFocusSession(cfg || {}, { autoStarted: false });
  });

  ipcMain.handle('coding:stop-focus', () => stopFocusSession({ manual: true }));

  ipcMain.handle('coding:get-focus-state', () => getPublicFocusState());

  ipcMain.handle('coding:start-duck', () => {
    const codingCfg = getCodingSettings();
    if (!codingCfg.enabled || !codingCfg.rubberDuck.enabled) {
      return { ok: false, error: 'Rubber Duck mode is disabled in Coding helper settings.' };
    }
    duckRuntime.active = true;
    duckRuntime.lastDuckAt = Date.now();
    return { ok: true };
  });

  ipcMain.handle('coding:stop-duck', (_event, payload) => {
    if (payload !== undefined && (typeof payload !== 'object' || payload === null || Array.isArray(payload))) {
      return { ok: false, error: 'Invalid stopDuck payload' };
    }
    duckRuntime.active = false;
    if (payload?.solved === true) {
      focusRuntime.duckAhaToday += 1;
      upsertTodayJournalDerived(null, null);
    }
    return { ok: true, solved: Boolean(payload?.solved), duckAhaToday: focusRuntime.duckAhaToday };
  });

  ipcMain.handle('coding:explain-clipboard', (_event, payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Invalid explain payload' };
    }
    const codingCfg = getCodingSettings();
    if (!codingCfg.enabled || !codingCfg.explainClipboard.enabled) {
      clearExplainBuffers();
      return { ok: false, error: 'Explain clipboard is disabled in Coding helper settings.' };
    }

    const { confirmed, requestId, cloudConfirmed, petContext, readClipboard } = payload;
    if (confirmed === false) {
      clearExplainBuffers();
      return { ok: true, canceled: true };
    }

    if (confirmed === 'preview') {
      const rawText = String(clipboard.readText() || '').trim();
      if (!rawText) {
        clearExplainBuffers();
        return { ok: true, empty: true, preview: '' };
      }
      pendingExplainSnippet = rawText.slice(0, 8000);
      const preview = pendingExplainSnippet.replace(/\s+/g, ' ').trim().slice(0, 80);
      return { ok: true, empty: false, preview };
    }

    if (confirmed !== true) {
      return { ok: false, error: 'confirmed must be true, false, or "preview"' };
    }

    const sender = _event.sender;
    const isCloudRetry = Boolean(cloudConfirmed);
    let snippet = isCloudRetry
      ? (pendingExplainCloudSnippet || pendingExplainSnippet)
      : pendingExplainSnippet;

    if (!snippet && readClipboard === true) {
      const directRead = String(clipboard.readText() || '').trim();
      if (directRead) snippet = directRead.slice(0, 8000);
    }
    pendingExplainSnippet = null;

    if (!snippet || !snippet.trim()) {
      return { ok: false, error: 'Clipboard is empty — copy a short snippet first.' };
    }

    if (!isCloudRetry && codingCfg.explainClipboard.allowCloudFallback) {
      pendingExplainCloudSnippet = snippet;
    } else if (isCloudRetry) {
      pendingExplainCloudSnippet = null;
    }

    const reqId = typeof requestId === 'string' && requestId.trim()
      ? requestId.trim()
      : `exp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    enqueueLlmRequest(sender, {
      requestId: reqId,
      context: {
        ...buildSafePetCtx(petContext),
        requestType: 'user',
        mode: 'explain',
        cloudConfirmed: isCloudRetry,
        _rawSnippet: snippet,
      },
    });
    snippet = null;
    return { ok: true, requestId: reqId };
  });

  ipcMain.handle('coding:get-journal', (_event, date) => {
    const codingCfg = getCodingSettings();
    const targetDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
      ? date.trim()
      : formatLocalDate();
    if (codingCfg.enabled && codingCfg.journal.enabled && targetDate === formatLocalDate()) {
      upsertTodayJournalDerived(null, null);
    }
    const entries = sanitizeCodingSettings(persistedState?.settings?.coding).journalEntries;
    const entry = entries.find((e) => e.date === targetDate) || {
      date: targetDate,
      minutesByCategory: { coding: 0, browser: 0, comms: 0, docs: 0, media: 0, other: 0 },
      sessions: 0,
      breaksTaken: 0,
      petMood: getActivePetMoodLabel(),
      promptReviews: 0,
      duckAhaCount: 0,
    };
    return {
      ok: true,
      entry,
      entries,
      fallbackText: entry.summaryText || formatDerivedJournalFallback(entry),
    };
  });

  ipcMain.handle('coding:copy-journal', (_event, date) => {
    const targetDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
      ? date.trim()
      : formatLocalDate();
    const entries = sanitizeCodingSettings(persistedState?.settings?.coding).journalEntries;
    const entry = entries.find((e) => e.date === targetDate) || upsertTodayJournalDerived(null, null) || {
      date: targetDate,
      minutesByCategory: { coding: 0, browser: 0, comms: 0, docs: 0, media: 0, other: 0 },
      sessions: 0,
      breaksTaken: 0,
      petMood: getActivePetMoodLabel(),
      promptReviews: 0,
      duckAhaCount: 0,
    };
    const text = entry.summaryText || formatDerivedJournalFallback(entry);
    clipboard.writeText(text);
    return { ok: true, text };
  });

  ipcMain.handle('coding:start-prompt-review', (_event, payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Invalid startPromptReview payload' };
    }
    const codingCfg = getCodingSettings();
    if (!codingCfg.enabled || !codingCfg.promptCoach.enabled) {
      return { ok: false, error: 'Prompt coach is disabled in Coding helper settings.' };
    }
    const { source, draftText } = payload;
    if (source !== 'clipboard' && source !== 'draft') {
      return { ok: false, error: 'source must be "clipboard" or "draft"' };
    }

    if (source === 'clipboard') {
      const raw = String(clipboard.readText() || '').trim();
      if (!raw) {
        pendingPromptReviewClipboard = null;
        return { ok: false, error: 'Clipboard is empty — copy or type a prompt first.', empty: true, preview: '' };
      }
      pendingPromptReviewClipboard = raw.slice(0, 8000);
      const preview = pendingPromptReviewClipboard.replace(/\s+/g, ' ').trim().slice(0, 80);
      return {
        ok: true,
        source: 'clipboard',
        preview,
        empty: false,
        requiresCloudConfirm: false,
        mode: 'promptReview',
      };
    }

    const cleanDraft = typeof draftText === 'string' ? draftText.trim() : '';
    if (!cleanDraft) {
      return { ok: false, error: 'Enter a prompt draft to review.', empty: true, preview: '' };
    }
    pendingPromptReviewClipboard = null;
    const preview = cleanDraft.replace(/\s+/g, ' ').trim().slice(0, 80);
    return {
      ok: true,
      source: 'draft',
      preview,
      empty: false,
      requiresCloudConfirm: false,
      mode: 'promptReview',
    };
  });

  ipcMain.handle('coding:submit-prompt-review', (_event, payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Invalid submitPromptReview payload' };
    }
    const codingCfg = getCodingSettings();
    if (!codingCfg.enabled || !codingCfg.promptCoach.enabled) {
      clearPromptReviewSessionMemory();
      return { ok: false, error: 'Prompt coach is disabled.' };
    }

    const { promptText, expanded, requestId, cloudConfirmed, petContext } = payload;
    const rawFromArg = typeof promptText === 'string' ? promptText.trim() : '';
    const promptToReview = rawFromArg || pendingPromptReviewClipboard || activePromptReviewSession.originalText || '';
    pendingPromptReviewClipboard = null;

    if (!promptToReview) {
      return { ok: false, error: 'No prompt found to review.' };
    }

    activePromptReviewSession.originalText = promptToReview.slice(0, 8000);
    activePromptReviewSession.originalPreview200 = activePromptReviewSession.originalText
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    activePromptReviewSession.lastImprovedText = '';
    activePromptReviewSession.needsClarification = false;
    activePromptReviewSession.phase = 'initial';
    activePromptReviewSession.answers = [];

    const reqId = typeof requestId === 'string' && requestId.trim()
      ? requestId.trim()
      : `prv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    enqueueLlmRequest(_event.sender, {
      requestId: reqId,
      context: {
        ...buildSafePetCtx(petContext),
        requestType: 'user',
        mode: 'promptReview',
        promptCoachAction: 'review',
        expanded: Boolean(expanded),
        cloudConfirmed: Boolean(cloudConfirmed),
        _rawPrompt: activePromptReviewSession.originalText,
      },
    });
    return { ok: true, requestId: reqId };
  });

  ipcMain.handle('coding:prompt-coach-followup', (_event, payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Invalid promptCoachFollowup payload' };
    }
    const codingCfg = getCodingSettings();
    if (!codingCfg.enabled || !codingCfg.promptCoach.enabled) {
      return { ok: false, error: 'Prompt coach is disabled.' };
    }

    const { keyword, currentPrompt, lastImproved, requestId, expanded, cloudConfirmed, petContext } = payload;
    if (typeof keyword !== 'string' || !keyword.trim()) {
      return { ok: false, error: 'Follow-up text is required.' };
    }

    const effectivePhase = payload.phase || activePromptReviewSession.phase;
    const routed = routePromptReviewTurn(
      {
        phase: effectivePhase,
        needsClarification: activePromptReviewSession.needsClarification,
      },
      keyword,
    );
    const cmd = routed.cmd;
    const basePrompt = (typeof currentPrompt === 'string' && currentPrompt.trim())
      ? currentPrompt.trim().slice(0, 8000)
      : activePromptReviewSession.originalText;
    const latestRewrite = (typeof lastImproved === 'string' && lastImproved.trim())
      ? lastImproved.trim().slice(0, 8000)
      : activePromptReviewSession.lastImprovedText;

    if (routed.action === 'clear') {
      clearPromptReviewSessionMemory();
      return { ok: true, action: 'clear', message: routed.message };
    }

    if (routed.action === 'exit') {
      clearPromptReviewSessionMemory();
      return { ok: true, action: 'exit' };
    }

    if (routed.action === 'unknown-command') {
      return {
        ok: false,
        action: 'unknown-command',
        error: routed.error,
      };
    }

    if (routed.action === 'expand') {
      return {
        ok: true,
        action: 'expand',
        expandedNext: true,
        message: 'Expanded length unlocked for the next reply.',
      };
    }

    if (routed.action === 'compare') {
      if (!basePrompt && !latestRewrite) {
        return { ok: false, action: 'compare', error: 'Run a review first before comparing.' };
      }
      const blocks = formatCompareBlocks(
        activePromptReviewSession.originalPreview200 || basePrompt,
        latestRewrite || '(no rewrite yet — try "more specific" or re-run review)',
      );
      return { ok: true, action: 'compare', ...blocks };
    }

    if (routed.action === 'save') {
      const bodyToSave = latestRewrite || basePrompt;
      if (!bodyToSave) {
        return { ok: false, action: 'save', error: 'Nothing to save yet.' };
      }
      const lib = Array.isArray(persistedState.promptLibrary) ? persistedState.promptLibrary : [];
      const res = addPrompt(lib, { title: cmd.title, body: bodyToSave }, Date.now());
      if (!res.ok) {
        return { ok: false, action: 'save', error: res.message };
      }
      persistedState.promptLibrary = res.library;
      flushSaveSync();
      return {
        ok: true,
        action: 'save',
        entry: res.entry,
        message: `Saved. (${res.entry.id})`,
      };
    }

    const reqId = typeof requestId === 'string' && requestId.trim()
      ? requestId.trim()
      : `pcf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (routed.isNewPrompt) {
      pendingPromptReviewClipboard = null;
      activePromptReviewSession.originalText = routed.newPromptText.slice(0, 8000);
      activePromptReviewSession.originalPreview200 = activePromptReviewSession.originalText
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);
      activePromptReviewSession.lastImprovedText = '';
      activePromptReviewSession.needsClarification = false;
      activePromptReviewSession.phase = 'initial';
      activePromptReviewSession.answers = [];
      enqueueLlmRequest(_event.sender, {
        requestId: reqId,
        context: {
          ...buildSafePetCtx(petContext),
          requestType: 'user',
          mode: 'promptReview',
          promptCoachAction: 'review',
          expanded: Boolean(expanded),
          cloudConfirmed: Boolean(cloudConfirmed),
          _rawPrompt: activePromptReviewSession.originalText,
        },
      });
      return { ok: true, action: 'review', isNewPrompt: true, requestId: reqId };
    }

    if (!basePrompt) {
      return { ok: false, error: 'No active prompt draft in session. Paste a prompt or press Ctrl+Alt+P.' };
    }

    if (routed.action === 'finalize') {
      const nextAnswers = Array.isArray(payload.answers) && payload.answers.length > 0
        ? payload.answers.slice(-5).map((a) => String(a || '').slice(0, 1000))
        : [...activePromptReviewSession.answers, routed.answerText.slice(0, 1000)];
      activePromptReviewSession.answers = nextAnswers;
      activePromptReviewSession.phase = 'finalized';
      activePromptReviewSession.needsClarification = false;
      enqueueLlmRequest(_event.sender, {
        requestId: reqId,
        context: {
          ...buildSafePetCtx(petContext),
          requestType: 'user',
          mode: 'promptReview',
          promptCoachAction: 'finalize',
          expanded: Boolean(expanded),
          cloudConfirmed: Boolean(cloudConfirmed),
          _rawPrompt: basePrompt,
          _lastImproved: latestRewrite,
          _answers: nextAnswers,
        },
      });
      return { ok: true, action: 'finalize', requestId: reqId };
    }

    // rewrite or why
    enqueueLlmRequest(_event.sender, {
      requestId: reqId,
      context: {
        ...buildSafePetCtx(petContext),
        requestType: 'user',
        mode: 'promptReview',
        promptCoachAction: cmd.mode,
        expanded: Boolean(expanded),
        cloudConfirmed: Boolean(cloudConfirmed),
        extra: cmd.extra || '',
        _rawPrompt: basePrompt,
        _lastImproved: latestRewrite,
      },
    });
    return { ok: true, action: cmd.mode, requestId: reqId };
  });

  ipcMain.handle('coding:cancel-preview', (_event, mode) => {
    if (mode === 'explain') {
      clearExplainBuffers();
    } else if (mode === 'promptReview') {
      pendingPromptReviewClipboard = null;
      if (!activePromptReviewSession.lastImprovedText) {
        clearPromptReviewSessionMemory();
      }
    } else {
      clearExplainBuffers();
      clearPromptReviewSessionMemory();
    }
    return { ok: true };
  });

  ipcMain.handle('coding:save-prompt', (_event, entryPayload) => {
    if (!persistedState || !entryPayload || typeof entryPayload !== 'object' || Array.isArray(entryPayload)) {
      return { ok: false, error: 'Invalid prompt library payload.' };
    }
    const unknownKeys = Object.keys(entryPayload).filter((k) => !['title', 'body'].includes(k));
    if (unknownKeys.length > 0) {
      return { ok: false, error: `Unknown keys in prompt save: ${unknownKeys.join(', ')}` };
    }
    if (typeof entryPayload.body !== 'string' || !entryPayload.body.trim()) {
      return { ok: false, error: 'Prompt body is required.' };
    }
    if (entryPayload.title !== undefined && entryPayload.title !== null && typeof entryPayload.title !== 'string') {
      return { ok: false, error: 'Prompt title must be a string.' };
    }

    const lib = Array.isArray(persistedState.promptLibrary) ? persistedState.promptLibrary : [];
    const res = addPrompt(lib, { title: entryPayload.title, body: entryPayload.body }, Date.now());
    if (!res.ok) {
      return { ok: false, error: res.message };
    }
    persistedState.promptLibrary = res.library;
    flushSaveSync();
    return { ok: true, entry: res.entry };
  });

  ipcMain.handle('coding:list-prompts', (_event, query) => {
    if (query !== undefined && query !== null && typeof query !== 'string') {
      return { ok: false, error: 'Search query must be a string.' };
    }
    const lib = sanitizePromptLibrary(persistedState?.promptLibrary);
    return {
      ok: true,
      items: searchPrompts(lib, query || ''),
      total: lib.length,
    };
  });

  ipcMain.handle('coding:delete-prompt', (_event, id) => {
    if (typeof id !== 'string' || !id.trim()) {
      return { ok: false, error: 'Valid prompt id is required.' };
    }
    const lib = sanitizePromptLibrary(persistedState?.promptLibrary);
    const res = removePrompt(lib, id.trim());
    if (!res.removed) {
      return { ok: false, error: 'Prompt entry not found.' };
    }
    persistedState.promptLibrary = res.library;
    flushSaveSync();
    return { ok: true, removed: true };
  });

  ipcMain.handle('coding:get-command-pad-settings', () => {
    const codingCfg = getCodingSettings();
    return {
      ok: true,
      settings: codingCfg.commandPad,
      codingEnabled: codingCfg.enabled,
      hotkeyStatus: codingHotkeyStatuses.commandPad || null,
    };
  });

  ipcMain.handle('coding:set-command-pad-settings', (_event, patch) => {
    const check = validateCommandPadSettingsPatch(patch);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    const res = applyCodingSettingsPatchRuntime({ commandPad: check.value });
    if (!res?.ok) return res || { ok: false, error: 'Failed to update commandPad settings.' };
    return {
      ok: true,
      settings: res.settings.commandPad,
      hotkeyStatus: res.hotkeyStatuses?.commandPad || null,
    };
  });

  ipcMain.handle('coding:list-commands', (_event, query) => {
    if (query !== undefined && query !== null && typeof query !== 'string') {
      return { ok: false, error: 'Search query must be a string.' };
    }
    const lib = sanitizeCommandLibrary(persistedState?.commandLibrary);
    const result = searchCommandsFuzzy(lib, query || '', { limit: 100 });
    return {
      ok: true,
      items: result.items,
      total: result.total,
      remaining: Math.max(0, result.total - 8),
      topTags: result.topTags,
      libraryTotal: lib.length,
    };
  });

  ipcMain.handle('coding:record-command-use', (_event, id) => {
    if (typeof id !== 'string' || !id.trim()) {
      return { ok: false, error: 'Valid command id is required.' };
    }
    const lib = sanitizeCommandLibrary(persistedState?.commandLibrary);
    const res = recordCommandUse(lib, id.trim(), Date.now());
    if (!res.ok) {
      return { ok: false, error: 'Command entry not found.' };
    }
    persistedState.commandLibrary = res.library;
    flushSaveSync();
    return { ok: true, entry: res.entry };
  });

  ipcMain.handle('coding:toggle-command-pin', (_event, id) => {
    if (typeof id !== 'string' || !id.trim()) {
      return { ok: false, error: 'Valid command id is required.' };
    }
    const lib = sanitizeCommandLibrary(persistedState?.commandLibrary);
    const res = toggleCommandPin(lib, id.trim());
    if (!res.ok) {
      return { ok: false, error: 'Command entry not found.' };
    }
    persistedState.commandLibrary = res.library;
    flushSaveSync();
    return { ok: true, entry: res.entry };
  });

  ipcMain.handle('coding:save-command', (_event, entryPayload) => {
    if (!persistedState || !entryPayload || typeof entryPayload !== 'object' || Array.isArray(entryPayload)) {
      return { ok: false, error: 'Invalid command payload.' };
    }
    const lib = sanitizeCommandLibrary(persistedState.commandLibrary);
    const res = addCommand(lib, entryPayload, Date.now());
    if (!res.ok) {
      return { ok: false, error: res.message };
    }
    persistedState.commandLibrary = res.library;
    flushSaveSync();
    return { ok: true, entry: res.entry };
  });

  ipcMain.handle('coding:update-command', (_event, payload) => {
    if (!persistedState || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Invalid update command payload.' };
    }
    const unknownTop = Object.keys(payload).filter((k) => !['id', 'patch'].includes(k));
    if (unknownTop.length > 0) {
      return { ok: false, error: `Unknown keys in updateCommand: ${unknownTop.join(', ')}` };
    }
    if (typeof payload.id !== 'string' || !payload.id.trim()) {
      return { ok: false, error: 'Valid command id is required.' };
    }
    const lib = sanitizeCommandLibrary(persistedState.commandLibrary);
    const res = updateCommand(lib, payload.id.trim(), payload.patch, Date.now());
    if (!res.ok) {
      return { ok: false, error: res.message };
    }
    persistedState.commandLibrary = res.library;
    flushSaveSync();
    return { ok: true, entry: res.entry };
  });

  ipcMain.handle('coding:delete-command', (_event, id) => {
    if (typeof id !== 'string' || !id.trim()) {
      return { ok: false, error: 'Valid command id is required.' };
    }
    const lib = sanitizeCommandLibrary(persistedState?.commandLibrary);
    const res = removeCommand(lib, id.trim());
    if (!res.removed) {
      return { ok: false, error: 'Command entry not found.' };
    }
    persistedState.commandLibrary = res.library;
    flushSaveSync();
    return { ok: true, removed: true };
  });

  ipcMain.handle('coding:open-command-palette', (_event, query) => {
    if (query !== undefined && query !== null && typeof query !== 'string') {
      return { ok: false, error: 'Query must be a string.' };
    }
    const codingCfg = getCodingSettings();
    if (!codingCfg.enabled || !codingCfg.commandPad.enabled) {
      return { ok: false, error: 'Command pad is disabled in Coding helper settings.' };
    }
    showWindowFromTray({ focus: true });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('coding:open-panel', 'commandPad', { query: query || '' });
    }
    return { ok: true };
  });

  // Explicitly routes a saved command through the existing Explain path & cloud gate.
  ipcMain.handle('coding:explain-command', (_event, payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Invalid explainCommand payload.' };
    }
    const unknownKeys = Object.keys(payload).filter(
      (k) => !['command', 'cloudConfirmed', 'requestId', 'petContext'].includes(k),
    );
    if (unknownKeys.length > 0) {
      return { ok: false, error: `Unknown keys in explainCommand: ${unknownKeys.join(', ')}` };
    }
    const codingCfg = getCodingSettings();
    if (!codingCfg.enabled || !codingCfg.commandPad.enabled) {
      return { ok: false, error: 'Command pad is disabled in Coding helper settings.' };
    }
    const rawCmd = typeof payload.command === 'string' ? payload.command.trim().slice(0, 2000) : '';
    if (!rawCmd) {
      return { ok: false, error: 'Command text is required.' };
    }
    const isCloudRetry = Boolean(payload.cloudConfirmed);
    if (!isCloudRetry && codingCfg.explainClipboard.allowCloudFallback) {
      pendingExplainCloudSnippet = rawCmd;
    } else if (isCloudRetry) {
      pendingExplainCloudSnippet = null;
    }
    const reqId = typeof payload.requestId === 'string' && payload.requestId.trim()
      ? payload.requestId.trim()
      : `exp-cmd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    enqueueLlmRequest(_event.sender, {
      requestId: reqId,
      context: {
        ...buildSafePetCtx(payload.petContext),
        requestType: 'user',
        mode: 'explain',
        cloudConfirmed: isCloudRetry,
        _rawSnippet: rawCmd,
      },
    });
    return { ok: true, requestId: reqId };
  });

  ipcMain.handle('coding:get-last-decision', () => ({
    decision: lastCodingForegroundDecision,
    focus: getPublicFocusState(),
    hotkeyStatuses: codingHotkeyStatuses,
  }));
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    showWindowFromTray({ focus: true });
  });

  app.whenReady().then(() => {
    if (app.isPackaged) {
      loadEnvFile(path.join(app.getPath('userData'), '.env'));
      loadEnvFile(path.join(path.dirname(process.execPath), '.env'));
      if (process.env.GEMINI_API_KEY && !LLM_CONFIG.geminiApiKey) {
        LLM_CONFIG.geminiApiKey = process.env.GEMINI_API_KEY;
      }
      if (process.env.OLLAMA_HOST) LLM_CONFIG.ollamaHost = process.env.OLLAMA_HOST;
      if (process.env.OLLAMA_MODEL) LLM_CONFIG.ollamaModel = process.env.OLLAMA_MODEL;
    }

    const resolvedStatePath = getStateFilePath();
    console.log(`[State] Resolved pet-state.json path: ${resolvedStatePath}`);
    migrateDevStateIfNeeded();

    const { state, elapsedMs } = loadPetState();
    persistedState = state;
    prevSystemIdleSec = safeGetSystemIdleTime();
    for (const p of persistedState.pets) {
      prevHungerByPetId.set(p.id, p.stats.hunger);
    }
    flushSaveSync();

    console.log(`[State] Loaded pet-state.json (${resolvedStatePath}), elapsed=${Math.round(elapsedMs / 1000)}s`);
    const startupLlmCfg = getEffectiveLlmSettings();
    console.log(`LLM provider: ollama (model ${startupLlmCfg.model}, num_ctx ${startupLlmCfg.numCtx})`);
    if (LLM_CONFIG.geminiFallback && LLM_CONFIG.geminiApiKey) {
      console.log(`LLM provider: gemini (fallback ready: ${LLM_CONFIG.geminiModel})`);
    }

    diagnosticsCollector = createDiagnosticsCollector({
      app,
      getLlmQueueDepth: () => llmQueue.length + (inFlightLlmJob ? 1 : 0),
      getLastProactiveDecision: () => lastProactiveDecision,
      getLastActivityDecision: () => lastActivityDecision,
      getLastProbeSnapshot: () => currentAwareness,
      getPetStates: () =>
        rendererPetStates.length > 0
          ? rendererPetStates
          : (persistedState?.pets || []).map((p) => ({ name: p.name, state: 'unknown' })),
    });
    diagnosticsCollector.start(60000);

    if (process.platform === 'win32') {
      psHost = new PersistentPowerShellHost({
        onSpawn: () => diagnosticsCollector?.recordProbeRun(),
      });
    }

    initActivitySampler();
    if (
      persistedState?.activityAwareness?.enabled === true &&
      persistedState?.activityAwareness?.optInAcknowledgedAt !== null
    ) {
      activitySampler?.start();
    }

    powerMonitor.on('suspend', () => {
      suspendedAt = Date.now();
      awarenessRingBuffer.length = 0;
      codingStreakTicks = 0;
      activitySampler?.stop();
      stopCaretPolling();
      activityAnalyzer.reset();
      pendingActivityEvents = [];
    });

    powerMonitor.on('resume', () => {
      const now = Date.now();
      const baseAt = lastSessionTickAt || suspendedAt || now;
      const cappedElapsedMs = Math.min(24 * 60 * 60 * 1000, Math.max(0, now - baseAt));
      lastSessionTickAt = now;
      suspendedAt = null;
      if (persistedState && Array.isArray(persistedState.pets) && cappedElapsedMs > 0) {
        const timeInfo = getTimePeriodInfo(getEffectiveLocalDate(), persistedState.settings);
        persistedState.pets = persistedState.pets.map((pet) =>
          applyDecay(pet, cappedElapsedMs, {
            isAsleep: false,
            isStartup: false,
            energyDecayMult: timeInfo.energyDecayMult,
          })
        );
        scheduleSave();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('pet:state', {
            state: persistedState,
            elapsedMs: cappedElapsedMs,
            isReset: false,
          });
        }
      }
      if (process.platform === 'win32' && psHost) {
        psHost.kill();
      }
      if (
        persistedState?.activityAwareness?.enabled === true &&
        persistedState?.activityAwareness?.optInAcknowledgedAt !== null
      ) {
        activitySampler?.start();
      }
      syncCaretPolling({ immediate: true });
    });

    registerIpcHandlers();
    createTray();
    createWindow({ state: persistedState, elapsedMs });
    warmUpOllama().catch(() => {});

    if (persistedState?.settings?.awarenessEnabled !== false) {
      ScreenAwareness.probe(Date.now()).then((snapshot) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('pet:awareness', {
            awareness: snapshot,
            longFocus: codingStreakTicks >= PROACTIVE_CONFIG.longFocusStreakTicks,
          });
        }
      });
    }

    globalShortcut.register('CommandOrControl+Alt+B', () => {
      bringBoltBack();
    });

    globalShortcut.register('CommandOrControl+Alt+S', () => {
      triggerSnackSpawn();
    });

    globalShortcut.register('CommandOrControl+Alt+H', () => {
      showWindowFromTray({ focus: true });
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('coding:open-panel', 'cheatsheet', { toggle: true });
      }
    });

    refreshCodingShortcuts();
    syncCaretPolling({ immediate: true });
  });

  app.on('will-quit', () => {
    for (const acc of codingRegisteredShortcuts) {
      try {
        globalShortcut.unregister(acc);
      } catch (_) {}
    }
    codingRegisteredShortcuts = [];
    globalShortcut.unregisterAll();
    if (tray) {
      tray.destroy();
      tray = null;
    }
  });

  app.on('before-quit', () => {
    clearExplainBuffers();
    clearPromptReviewSessionMemory();
    isQuitting = true;
    while (llmQueue.length > 0) {
      const dropped = llmQueue.shift();
      dropped.aborted = true;
    }
    if (inFlightLlmJob) {
      inFlightLlmJob.aborted = true;
      inFlightLlmJob.controller?.abort();
    }
    for (const controller of activeStreams.values()) {
      controller.abort();
    }
    activeStreams.clear();
    activitySampler?.stop();
    stopCaretPolling();
    diagnosticsCollector?.stop();
    psHost?.dispose();
    flushSaveSync();
  });

  process.on('SIGINT', () => {
    isQuitting = true;
    flushSaveSync();
    app.quit();
  });

  process.on('SIGTERM', () => {
    isQuitting = true;
    flushSaveSync();
    app.quit();
  });

  process.on('message', (msg) => {
    if (msg && msg.type === 'shutdown') {
      isQuitting = true;
      flushSaveSync();
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    // Keep alive in tray unless explicitly quitting
    if (isQuitting && process.platform !== 'darwin') {
      app.quit();
    }
  });
}
