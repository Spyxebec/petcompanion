// Pure rubber-duck stuck detector — no fs, Electron, or timers.

const DEFAULT_IDLE_SEC = 90;
const DEFAULT_MIN_SESSION_MIN = 10;
const DEFAULT_CHAT_SILENCE_MIN = 5;
const DEFAULT_COOLDOWN_MIN = 20;

/**
 * Evaluates whether to nudge the user with a gentle rubber-duck prompt.
 * Returns 'stuck' or null.
 *
 * @param {object} input
 * @param {boolean} input.codingActive
 * @param {number} input.idleSec
 * @param {number} input.sessionMin
 * @param {number|null|undefined} input.lastChatAt
 * @param {number|null|undefined} input.lastDuckAt
 * @param {number|null|undefined} [input.lastStuckAt]
 * @param {number} input.now
 * @param {boolean} [input.enabled]
 * @param {object} [cfg]
 */
function detectStuck(input = {}, cfg = {}) {
  if (!input || typeof input !== 'object') return null;
  if (input.enabled === false || cfg?.enabled === false) return null;

  const {
    codingActive,
    idleSec,
    sessionMin,
    lastChatAt,
    lastDuckAt,
    lastStuckAt,
    now,
  } = input;

  if (!codingActive) return null;
  if (!Number.isFinite(now)) return null;

  const idleThreshold = Number.isFinite(cfg?.idleSec) ? cfg.idleSec : DEFAULT_IDLE_SEC;
  const sessionThreshold = Number.isFinite(cfg?.minSessionMin) ? cfg.minSessionMin : DEFAULT_MIN_SESSION_MIN;
  const chatSilenceMs = (Number.isFinite(cfg?.chatSilenceMin) ? cfg.chatSilenceMin : DEFAULT_CHAT_SILENCE_MIN) * 60_000;
  const cooldownMs = (Number.isFinite(cfg?.cooldownMin) ? cfg.cooldownMin : DEFAULT_COOLDOWN_MIN) * 60_000;

  if (!Number.isFinite(idleSec) || idleSec < idleThreshold) return null;
  if (!Number.isFinite(sessionMin) || sessionMin < sessionThreshold) return null;

  if (Number.isFinite(lastChatAt)) {
    const sinceChat = now - lastChatAt;
    if (sinceChat <= chatSilenceMs) return null;
  }

  if (Number.isFinite(lastDuckAt)) {
    const sinceDuck = now - lastDuckAt;
    if (sinceDuck <= cooldownMs) return null;
  }

  if (Number.isFinite(lastStuckAt)) {
    const sinceStuck = now - lastStuckAt;
    if (sinceStuck <= cooldownMs) return null;
  }

  return 'stuck';
}

module.exports = {
  DEFAULT_IDLE_SEC,
  DEFAULT_MIN_SESSION_MIN,
  DEFAULT_CHAT_SILENCE_MIN,
  DEFAULT_COOLDOWN_MIN,
  detectStuck,
};
