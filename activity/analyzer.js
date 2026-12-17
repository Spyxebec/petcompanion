const APP_CATEGORIES = {
  coding: new Set([
    'code',
    'cursor',
    'windsurf',
    'antigravity ide',
    'antigravity',
    'idea64',
    'pycharm64',
    'pycharm',
    'webstorm64',
    'webstorm',
    'devenv',
    'windowsterminal',
    'wt',
    'terminal',
    'powershell',
    'pwsh',
    'cmd',
    'iterm2',
    'warp',
    'alacritty',
    'wezterm',
    'sublime_text',
    'nvim',
    'vim',
  ]),
  browser: new Set([
    'chrome',
    'msedge',
    'firefox',
    'brave',
    'arc',
    'opera',
    'vivaldi',
    'safari',
  ]),
  comms: new Set([
    'slack',
    'discord',
    'teams',
    'ms-teams',
    'zoom',
    'webex',
    'telegram',
    'whatsapp',
    'thunderbird',
    'outlook',
  ]),
  media: new Set([
    'spotify',
    'vlc',
    'mpv',
    'netflix',
    'itunes',
    'applemusic',
    'foobar2000',
  ]),
  games: new Set([
    'steam',
    'epicgameslauncher',
    'riotclientservices',
    'league of legends',
    'valorant',
    'minecraft',
    'javaw',
    'eldenring',
    'cs2',
    'dota2',
    'robloxplayerbeta',
  ]),
  docs: new Set([
    'winword',
    'excel',
    'powerpnt',
    'notion',
    'obsidian',
    'onenote',
    'acrobat',
    'foxitpdfreader',
    'notepad',
    'notepad++',
    'wordpad',
  ]),
  design: new Set([
    'figma',
    'photoshop',
    'illustrator',
    'blender',
    'gimp',
    'krita',
    'inkscape',
    'canva',
  ]),
};

const BROWSER_SITE_PATTERNS = [
  [/\byoutube\b/i, 'youtube'],
  [/\bgmail\b/i, 'gmail'],
  [/\bgithub\b/i, 'github'],
  [/\bgitlab\b/i, 'gitlab'],
  [/\bstack\s*overflow\b/i, 'stackoverflow'],
  [/\breddit\b/i, 'reddit'],
  [/\btwitch\b/i, 'twitch'],
  [/\bgoogle\s+docs\b/i, 'googledocs'],
  [/\bgoogle\s+sheets\b/i, 'googlesheets'],
  [/\bnotion\b/i, 'notion'],
  [/\bfigma\b/i, 'figma'],
  [/\bnetflix\b/i, 'netflix'],
  [/\bspotify\b/i, 'spotify'],
  [/\bchatgpt\b/i, 'chatgpt'],
  [/\bclaude\b/i, 'claude'],
  [/\b(x\.com|twitter)\b/i, 'x'],
  [/\blinkedin\b/i, 'linkedin'],
  [/\bwikipedia\b/i, 'wikipedia'],
];

const LONG_FOCUS_MIN = {
  coding: 30,
  docs: 45,
  browser: 60,
};

function normalizeAppKey(app) {
  if (typeof app !== 'string') return null;
  const clean = app.trim().toLowerCase().replace(/\.exe$/i, '');
  return clean || null;
}

function classifyApp(app) {
  const key = normalizeAppKey(app);
  if (!key) return 'unknown';
  for (const [category, set] of Object.entries(APP_CATEGORIES)) {
    if (set.has(key)) return category;
  }
  return 'unknown';
}

function redactTitle(str) {
  if (typeof str !== 'string') return '';
  let out = str;
  // Redact emails
  out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[email]');
  // Redact full URLs
  out = out.replace(/https?:\/\/[^\s]+/gi, '[url]');
  // Redact domain/path strings
  out = out.replace(/\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|edu|gov|co|uk|ai)\/[^\s]*/gi, '[url]');
  // Redact quoted strings
  out = out.replace(/"[^"]*"|'[^']*'/g, '[quoted]');
  // Redact long digit runs (4+ digits)
  out = out.replace(/\b\d{4,}\b/g, '[num]');
  out = out.replace(/\s+/g, ' ').trim();
  if (out.length > 40) {
    out = out.slice(0, 40).trim();
  }
  return out;
}

function extractBrowserSiteKey(title) {
  if (typeof title !== 'string' || !title.trim()) return null;
  for (const [re, key] of BROWSER_SITE_PATTERNS) {
    if (re.test(title)) return key;
  }
  return null;
}

function createActivityAnalyzer() {
  const state = {
    currentApp: null,
    currentCategory: 'unknown',
    currentSessionStart: null,
    switches: [],
    idleSince: null,
    seenAppsToday: new Set(),
    lastEmittedAt: {},
    inLongFocusCategory: null,
    lastLongFocusCategory: null,
    awayFromWorkSince: null,
    pendingCategory: null,
    pendingCategorySince: null,
    lastSampleTs: null,
    lastDayKey: null,
    longIdleEmitted: false,
    longFocusEmittedForSession: false,
  };

  function reset() {
    state.currentApp = null;
    state.currentCategory = 'unknown';
    state.currentSessionStart = null;
    state.switches = [];
    state.idleSince = null;
    state.seenAppsToday.clear();
    state.inLongFocusCategory = null;
    state.lastLongFocusCategory = null;
    state.awayFromWorkSince = null;
    state.pendingCategory = null;
    state.pendingCategorySince = null;
    state.lastSampleTs = null;
    state.longIdleEmitted = false;
    state.longFocusEmittedForSession = false;
  }

  function getDayKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  function processSample(sample, { timePeriod = 'midday' } = {}) {
    if (!sample || typeof sample !== 'object') return [];
    const ts = typeof sample.ts === 'number' ? sample.ts : Date.now();
    const dayKey = getDayKey(ts);
    if (state.lastDayKey && state.lastDayKey !== dayKey) {
      state.seenAppsToday.clear();
    }
    state.lastDayKey = dayKey;
    state.lastSampleTs = ts;

    const appKey = normalizeAppKey(sample.app);
    const rawCategory = classifyApp(appKey);
    const idleSec = Number(sample.idleSec) || 0;
    const events = [];

    if (appKey) {
      state.seenAppsToday.add(appKey);
    }

    // Track idle state
    if (idleSec >= 60) {
      if (state.idleSince === null) {
        state.idleSince = ts - idleSec * 1000;
      }
      const idleMin = (ts - state.idleSince) / 60000;
      if (idleMin >= 10 && !state.longIdleEmitted) {
        state.longIdleEmitted = true;
        events.push({
          type: 'long_idle',
          category: state.currentCategory,
          durationMin: Math.round(idleMin),
          salience: 0.6,
        });
      }
    } else {
      state.idleSince = null;
      state.longIdleEmitted = false;
    }

    // Prune switches to 15 min window
    const switchCutoff = ts - 15 * 60 * 1000;
    state.switches = state.switches.filter((t) => t >= switchCutoff);

    // Debounce category/app churn: emit on category change or 60s stability
    let effectiveCategory = state.currentCategory;
    if (rawCategory !== state.currentCategory) {
      if (state.pendingCategory !== rawCategory) {
        state.pendingCategory = rawCategory;
        state.pendingCategorySince = ts;
      }
      // Category change is accepted immediately if non-unknown or stable for 60s
      const stableMs = ts - (state.pendingCategorySince || ts);
      const isImmediateTransition =
        rawCategory !== 'unknown' &&
        (state.currentCategory === 'unknown' || stableMs >= 0);
      if (isImmediateTransition || stableMs >= 60000) {
        const prevCategory = state.currentCategory;
        const prevDurationMin = state.currentSessionStart
          ? Math.round((ts - state.currentSessionStart) / 60000)
          : 0;

        // Track switch
        if (prevCategory !== 'unknown' && rawCategory !== prevCategory) {
          state.switches.push(ts);
        }

        // Check game_ended
        if (prevCategory === 'games' && rawCategory !== 'games' && prevCategory !== rawCategory) {
          events.push({
            type: 'game_ended',
            category: 'games',
            durationMin: Math.max(1, prevDurationMin),
            salience: 0.6,
          });
        }

        // Check focus_ended
        if (state.inLongFocusCategory && rawCategory !== state.inLongFocusCategory) {
          events.push({
            type: 'focus_ended',
            category: state.inLongFocusCategory,
            durationMin: Math.max(1, prevDurationMin),
            salience: 0.8,
          });
          state.inLongFocusCategory = null;
          state.longFocusEmittedForSession = false;
        }

        // Track away from work (coding/docs)
        const isWorkPrev = prevCategory === 'coding' || prevCategory === 'docs';
        const isWorkNext = rawCategory === 'coding' || rawCategory === 'docs';
        if (isWorkPrev && !isWorkNext) {
          state.awayFromWorkSince = ts;
        } else if (isWorkNext && state.awayFromWorkSince !== null) {
          const awayMin = (ts - state.awayFromWorkSince) / 60000;
          state.awayFromWorkSince = null;
          if (awayMin >= 10) {
            events.push({
              type: 'returned_to_work',
              category: rawCategory,
              durationMin: Math.round(awayMin),
              salience: 0.5,
            });
          }
        }

        state.currentCategory = rawCategory;
        state.currentApp = appKey;
        state.currentSessionStart = ts;
        state.pendingCategory = null;
        state.pendingCategorySince = null;
        state.longFocusEmittedForSession = false;
        effectiveCategory = rawCategory;
      }
    } else {
      state.pendingCategory = null;
      state.pendingCategorySince = null;
      if (state.currentSessionStart === null) {
        state.currentSessionStart = ts;
      }
      if (appKey && appKey !== state.currentApp) {
        state.switches.push(ts);
        state.currentApp = appKey;
      }
    }

    // Never comment on unknown category (except long_idle/focus_ended already handled)
    if (effectiveCategory === 'unknown') {
      return events;
    }

    const sessionMin = state.currentSessionStart
      ? (ts - state.currentSessionStart) / 60000
      : 0;

    // switch_storm: >= 8 switches in 10 min
    const tenMinCutoff = ts - 10 * 60 * 1000;
    const recentSwitches10m = state.switches.filter((t) => t >= tenMinCutoff).length;
    if (recentSwitches10m >= 8) {
      events.push({
        type: 'switch_storm',
        category: effectiveCategory,
        durationMin: 10,
        salience: 0.6,
      });
    }

    // long_focus: coding >= 30m, docs >= 45m, browser >= 60m
    const longFocusThreshold = LONG_FOCUS_MIN[effectiveCategory];
    if (longFocusThreshold && sessionMin >= longFocusThreshold && !state.longFocusEmittedForSession) {
      state.inLongFocusCategory = effectiveCategory;
      state.longFocusEmittedForSession = true;
      events.push({
        type: 'long_focus',
        category: effectiveCategory,
        durationMin: Math.round(sessionMin),
        salience: 0.7,
      });
    }

    // social_during_work: comms/media during morning-afternoon
    if (
      (effectiveCategory === 'comms' || effectiveCategory === 'media') &&
      (timePeriod === 'morning' || timePeriod === 'midday' || timePeriod === 'afternoon') &&
      sessionMin >= 1
    ) {
      const siteKey =
        effectiveCategory === 'browser' ? extractBrowserSiteKey(sample.title) : null;
      events.push({
        type: 'social_during_work',
        category: effectiveCategory,
        durationMin: Math.max(1, Math.round(sessionMin)),
        ...(siteKey ? { titleSnippet: siteKey } : {}),
        salience: 0.5,
      });
    }

    // late_media: media/browser during night/late_night
    if (
      (effectiveCategory === 'media' || effectiveCategory === 'browser') &&
      (timePeriod === 'night' || timePeriod === 'late_night') &&
      sessionMin >= 1
    ) {
      const siteKey =
        effectiveCategory === 'browser' ? extractBrowserSiteKey(sample.title) : null;
      events.push({
        type: 'late_media',
        category: effectiveCategory,
        durationMin: Math.max(1, Math.round(sessionMin)),
        ...(siteKey ? { titleSnippet: siteKey } : {}),
        salience: 0.7,
      });
    }

    return events;
  }

  function getSnapshot() {
    const now = state.lastSampleTs || Date.now();
    const tenMinCutoff = now - 10 * 60 * 1000;
    return {
      currentApp: state.currentApp,
      currentCategory: state.currentCategory,
      durationMin: state.currentSessionStart
        ? Math.round((now - state.currentSessionStart) / 60000)
        : 0,
      switches10m: state.switches.filter((t) => t >= tenMinCutoff).length,
      seenAppsCount: state.seenAppsToday.size,
      inLongFocusCategory: state.inLongFocusCategory,
    };
  }

  return {
    processSample,
    getSnapshot,
    reset,
    _state: state,
  };
}

module.exports = {
  APP_CATEGORIES,
  LONG_FOCUS_MIN,
  normalizeAppKey,
  classifyApp,
  redactTitle,
  extractBrowserSiteKey,
  createActivityAnalyzer,
};
