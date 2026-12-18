// Pure Focus Mode proactive suppression, break-due deferral, and auto-start guard logic.

const CRITICAL_HUNGER_EMERGENCY_THRESHOLD = 10;
const DEFAULT_BREAK_DEFER_WINDOW_MS = 5 * 60_000;
const DEFAULT_MANUAL_STOP_SUPPRESS_MS = 30 * 60_000;

/**
 * Determines whether a proactive or activity trigger must be suppressed while Focus Mode is active.
 * Correction #5:
 * - Suppress ALL proactive triggers during focus EXCEPT 'focus-break-due'
 *   (and 'hunger-critical' ONLY if hunger <= 10).
 * - Activity comments & banter are suppressed during focus.
 */
function evaluateFocusSuppression({
  focusActive = false,
  muteProactive = true,
  triggerId = '',
  kind = 'proactive', // 'proactive' | 'banter' | 'activity'
  petHunger = 100,
} = {}) {
  if (!focusActive || !muteProactive) {
    return { suppressed: false, reason: null };
  }

  if (kind === 'banter') {
    return { suppressed: true, reason: 'focus-active' };
  }
  if (kind === 'activity') {
    return { suppressed: true, reason: 'focus-active' };
  }

  if (triggerId === 'focus-break-due') {
    return { suppressed: false, reason: null };
  }

  if (triggerId === 'hunger-critical') {
    if (Number.isFinite(petHunger) && petHunger <= CRITICAL_HUNGER_EMERGENCY_THRESHOLD) {
      return { suppressed: false, reason: null };
    }
    return { suppressed: true, reason: 'focus-active' };
  }

  return { suppressed: true, reason: 'focus-active' };
}

/**
 * Break-due deferral helper (Correction #5):
 * Defer if meeting / fullscreen / chatOpen / chatInputFocused / dragging;
 * retry on next tick for up to 5 minutes, then skip (don't fire stale).
 */
function evaluateBreakDueDecision({
  due = false,
  alreadyFiredThisBlock = false,
  focusActive = false,
  blocked = false,
  now = Date.now(),
  firstDueAt = null,
  maxDeferMs = DEFAULT_BREAK_DEFER_WINDOW_MS,
} = {}) {
  if (!focusActive || !due || alreadyFiredThisBlock) {
    return { action: 'none', firstDueAt: null };
  }

  const effectiveFirstDueAt = Number.isFinite(firstDueAt) ? firstDueAt : now;
  const elapsedDeferMs = Math.max(0, now - effectiveFirstDueAt);

  if (elapsedDeferMs > maxDeferMs) {
    return { action: 'skip-stale', firstDueAt: effectiveFirstDueAt };
  }

  if (blocked) {
    return { action: 'defer', firstDueAt: effectiveFirstDueAt };
  }

  return { action: 'fire', firstDueAt: effectiveFirstDueAt };
}

/**
 * Auto-start guard helper (Correction #5):
 * Manual stop (Ctrl+Alt+F) disables auto-start for the remainder of the current coding session
 * (or 30 minutes), preventing instant re-trigger on the very next tick.
 */
function shouldAutoStartFocus({
  codingEnabled = false,
  focusEnabled = false,
  focusActive = false,
  codingActive = false,
  continuousCodingMin = 0,
  autoStartAfterCodingMin = 3,
  manualStopSuppressUntil = 0,
  manualStopSessionId = null,
  currentSessionId = null,
  now = Date.now(),
} = {}) {
  if (!codingEnabled || !focusEnabled || focusActive || !codingActive) {
    return false;
  }
  if (!Number.isFinite(autoStartAfterCodingMin) || autoStartAfterCodingMin <= 0) {
    return false;
  }
  if (continuousCodingMin < autoStartAfterCodingMin) {
    return false;
  }
  if (manualStopSessionId !== null && manualStopSessionId === currentSessionId) {
    return false;
  }
  if (Number.isFinite(manualStopSuppressUntil) && now < manualStopSuppressUntil) {
    return false;
  }
  return true;
}

module.exports = {
  CRITICAL_HUNGER_EMERGENCY_THRESHOLD,
  DEFAULT_BREAK_DEFER_WINDOW_MS,
  DEFAULT_MANUAL_STOP_SUPPRESS_MS,
  evaluateFocusSuppression,
  evaluateBreakDueDecision,
  shouldAutoStartFocus,
};
