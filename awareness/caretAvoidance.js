// Pure caret/typing-line avoidance helpers (zero fs, Electron, timers, or logging).
// Strictly ignores mouse-cursor coordinates; reacts ONLY to active text caret / typing-line zones.

const DEFAULT_CARET_PAD_X = 220;
const DEFAULT_CARET_PAD_Y = 18;
const DEFAULT_RETREAT_MARGIN_PX = 12;
const DEFAULT_RETREAT_DIAG_X = 48;
const DEFAULT_RETREAT_DURATION_MS = 400;
const DEFAULT_RETREAT_COOLDOWN_MS = 1200;
const MIN_CARET_HEIGHT_PX = 2;
const MAX_CARET_HEIGHT_PX = 120;

const TEXT_EDITOR_APPS = Object.freeze([
  'code',
  'code.exe',
  'cursor',
  'cursor.exe',
  'idea64',
  'idea64.exe',
  'pycharm64',
  'pycharm64.exe',
  'webstorm64',
  'webstorm64.exe',
  'goland64',
  'goland64.exe',
  'clion64',
  'clion64.exe',
  'rider64',
  'rider64.exe',
  'devenv',
  'devenv.exe',
  'notepad',
  'notepad.exe',
  'notepad++',
  'notepad++.exe',
  'wordpad',
  'wordpad.exe',
  'sublime_text',
  'sublime_text.exe',
  'zed',
  'zed.exe',
  'vim',
  'vim.exe',
  'nvim',
  'nvim.exe',
  'wt',
  'wt.exe',
  'windowsterminal',
  'windowsterminal.exe',
  'wezterm',
  'wezterm.exe',
  'wezterm-gui',
  'wezterm-gui.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
  'cmd',
  'cmd.exe',
  'obsidian',
  'obsidian.exe',
  'winword',
  'winword.exe',
]);

const TEXT_EDITOR_STEM_SET = new Set(
  TEXT_EDITOR_APPS.map((name) => name.replace(/\.exe$/i, '').toLowerCase())
);

function normalizeEditorAppStem(appName) {
  if (typeof appName !== 'string') return '';
  const trimmed = appName.trim().toLowerCase();
  if (!trimmed) return '';
  const parts = trimmed.split(/[\\/]/);
  return (parts[parts.length - 1] || '').replace(/\.exe$/i, '');
}

function isTextEditorApp(appName) {
  const stem = normalizeEditorAppStem(appName);
  return Boolean(stem) && TEXT_EDITOR_STEM_SET.has(stem);
}

function isFiniteRect(rect) {
  return Boolean(
    rect &&
      typeof rect === 'object' &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.top) &&
      Number.isFinite(rect.right) &&
      Number.isFinite(rect.bottom)
  );
}

function isValidCaretRect(rect) {
  if (!isFiniteRect(rect)) return false;
  const w = rect.right - rect.left;
  const h = rect.bottom - rect.top;
  if (w < 0 || h < MIN_CARET_HEIGHT_PX || h > MAX_CARET_HEIGHT_PX) return false;
  // Reject degenerate all-zero origin rect reported when no caret exists.
  if (rect.left === 0 && rect.top === 0 && rect.right === 0 && rect.bottom === 0) {
    return false;
  }
  return true;
}

function rectsOverlap(a, b) {
  if (!isFiniteRect(a) || !isFiniteRect(b)) return false;
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function toLocalRect(screenRect, winPos) {
  if (!isFiniteRect(screenRect) || !winPos || !Number.isFinite(winPos.x) || !Number.isFinite(winPos.y)) {
    return null;
  }
  return {
    left: Math.round(screenRect.left - winPos.x),
    top: Math.round(screenRect.top - winPos.y),
    right: Math.round(screenRect.right - winPos.x),
    bottom: Math.round(screenRect.bottom - winPos.y),
    ...(screenRect.source ? { source: screenRect.source } : {}),
  };
}

/**
 * Builds a screen-space exclusion zone anchored strictly to the active text caret
 * / typing line. Explicitly refuses mouse-cursor sources.
 */
function buildCaretExclusionZone(sample, { padX = DEFAULT_CARET_PAD_X, padY = DEFAULT_CARET_PAD_Y } = {}) {
  if (!sample || typeof sample !== 'object') return null;
  if (sample.isSelf === true) return null;
  if (sample.source === 'cursor') return null;

  let anchorRect = null;
  let source = null;

  if (sample.hasCaret === true && isValidCaretRect(sample.caretRect)) {
    anchorRect = sample.caretRect;
    source = 'caret';
  } else if (
    sample.source === 'editor-anchor' &&
    isTextEditorApp(sample.app) &&
    isValidCaretRect(sample.anchorRect)
  ) {
    anchorRect = sample.anchorRect;
    source = 'editor-anchor';
  } else {
    return null;
  }

  let left = anchorRect.left - padX;
  let right = anchorRect.right + padX;
  if (isFiniteRect(sample.fgRect) && sample.fgRect.right > sample.fgRect.left) {
    // Clamp the wide horizontal band to the active editor window while preserving a local buffer around the caret.
    left = Math.max(sample.fgRect.left, Math.min(left, anchorRect.left - 32));
    right = Math.min(sample.fgRect.right, Math.max(right, anchorRect.right + 32));
    if (left >= right) {
      left = anchorRect.left - 48;
      right = anchorRect.right + 48;
    }
  }

  return {
    left: Math.round(left),
    top: Math.round(anchorRect.top - padY),
    right: Math.round(right),
    bottom: Math.round(anchorRect.bottom + padY),
    source,
  };
}

/**
 * Computes an upward retreat target (preferring up-left or up-right diagonal above the
 * typing line rather than sliding sideways along the same line).
 */
function chooseRetreatTarget(
  petRect,
  zoneLocal,
  bounds,
  { margin = DEFAULT_RETREAT_MARGIN_PX, diagX = DEFAULT_RETREAT_DIAG_X } = {}
) {
  const { minX, maxX, minY, maxY } = bounds;
  const clampX = (x) => Math.min(maxX, Math.max(minX, x));
  const clampY = (y) => Math.min(maxY, Math.max(minY, y));

  const petCenterX = petRect.x + petRect.width / 2;
  const zoneCenterX = (zoneLocal.left + zoneLocal.right) / 2;
  const desiredY = zoneLocal.top - petRect.height - margin;
  const clampedY = clampY(desiredY);

  const candidates = [
    {
      dir: 'up-left',
      x: clampX(petRect.x - diagX),
      y: clampedY,
    },
    {
      dir: 'up-right',
      x: clampX(petRect.x + diagX),
      y: clampedY,
    },
    {
      dir: 'up',
      x: clampX(petRect.x),
      y: clampedY,
    },
  ];

  let best = candidates[0];
  let bestScore = -Infinity;

  for (const c of candidates) {
    const bottomEdge = c.y + petRect.height;
    const isClearAbove = bottomEdge <= zoneLocal.top;
    const movedUpPx = Math.max(0, petRect.y - c.y);
    const movedX = Math.abs(c.x - petRect.x);
    const dist = Math.hypot(c.x - petRect.x, c.y - petRect.y);

    let score = 0;
    // Strongly reward clearing completely above the typing line.
    score += isClearAbove ? 1000 : -400;
    // Strongly reward actual upward displacement (never sideways-only along the same line).
    score += movedUpPx * 3;
    // Prefer up-left / up-right diagonals when horizontal room exists.
    if (c.dir !== 'up' && movedX >= 18) {
      score += 120;
    }
    // Mildly prefer escaping horizontally away from the center of the caret band.
    const candCenterX = c.x + petRect.width / 2;
    if (Math.abs(candCenterX - zoneCenterX) > Math.abs(petCenterX - zoneCenterX)) {
      score += 20;
    }
    // Prefer the nearest safe exit spot among equally good diagonals.
    score -= dist * 0.25;

    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  return {
    x: Math.round(best.x),
    y: Math.round(best.y),
    dir: best.dir,
  };
}

/**
 * Pure decision gate for caret-only avoidance.
 * Never triggers on mouse cursor zones, disabled setting, non-overlap, or inside cooldown.
 */
function evaluateCaretAvoidance({
  enabled = true,
  petRect,
  caretZoneLocal = null,
  bounds,
  nowMs = 0,
  lastRetreatAt = 0,
  cooldownMs = DEFAULT_RETREAT_COOLDOWN_MS,
} = {}) {
  if (enabled !== true) {
    return { shouldRetreat: false, reason: 'disabled', target: null };
  }
  if (!caretZoneLocal || !isFiniteRect(caretZoneLocal)) {
    return { shouldRetreat: false, reason: 'no-caret', target: null };
  }
  if (caretZoneLocal.source === 'cursor') {
    return { shouldRetreat: false, reason: 'cursor-ignored', target: null };
  }
  if (!petRect || !bounds) {
    return { shouldRetreat: false, reason: 'missing-bounds', target: null };
  }

  const petBox = {
    left: petRect.x,
    top: petRect.y,
    right: petRect.x + petRect.width,
    bottom: petRect.y + petRect.height,
  };

  if (!rectsOverlap(petBox, caretZoneLocal)) {
    return { shouldRetreat: false, reason: 'no-overlap', target: null };
  }
  if (lastRetreatAt > 0 && nowMs - lastRetreatAt < cooldownMs) {
    return { shouldRetreat: false, reason: 'cooldown', target: null };
  }

  const target = chooseRetreatTarget(petRect, caretZoneLocal, bounds);
  if (Math.hypot(target.x - petRect.x, target.y - petRect.y) < 4) {
    return { shouldRetreat: false, reason: 'already-at-limit', target: null };
  }

  return {
    shouldRetreat: true,
    reason: 'caret-overlap',
    target,
  };
}

function easeOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 3);
}

function zonesApproximatelyEqual(a, b, tolerancePx = 3) {
  if (a === null && b === null) return true;
  if (!a || !b) return false;
  return (
    a.source === b.source &&
    Math.abs(a.left - b.left) <= tolerancePx &&
    Math.abs(a.top - b.top) <= tolerancePx &&
    Math.abs(a.right - b.right) <= tolerancePx &&
    Math.abs(a.bottom - b.bottom) <= tolerancePx
  );
}

module.exports = {
  TEXT_EDITOR_APPS,
  DEFAULT_CARET_PAD_X,
  DEFAULT_CARET_PAD_Y,
  DEFAULT_RETREAT_MARGIN_PX,
  DEFAULT_RETREAT_DIAG_X,
  DEFAULT_RETREAT_DURATION_MS,
  DEFAULT_RETREAT_COOLDOWN_MS,
  isTextEditorApp,
  isFiniteRect,
  isValidCaretRect,
  rectsOverlap,
  toLocalRect,
  buildCaretExclusionZone,
  chooseRetreatTarget,
  evaluateCaretAvoidance,
  easeOutCubic,
  zonesApproximatelyEqual,
};
