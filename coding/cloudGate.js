// Pure privacy logging, cloud fallback gating, and mode post-processing router.
// Shared cleanly by main.js and unit tests.

const {
  detectSolveRequest,
  postProcessDuckReply,
  postProcessExplainReply,
  postProcessJournalReply,
} = require('./prompts');
const {
  postProcessPromptReviewReply,
  postProcessPromptRewriteReply,
} = require('./promptCoach');

const PRIVATE_CODING_MODES = new Set(['duck', 'explain', 'promptReview']);
const BUFFERED_CODING_MODES = new Set(['duck', 'explain', 'journal', 'promptReview']);
const CLOUD_GATED_MODES = new Set(['explain', 'promptReview']);

function isPrivateCodingMode(mode) {
  return PRIVATE_CODING_MODES.has(mode);
}

function isBufferedCodingMode(mode) {
  return BUFFERED_CODING_MODES.has(mode);
}

function isCloudGatedMode(mode) {
  return CLOUD_GATED_MODES.has(mode);
}

/**
 * Correction #3: For duck / explain / promptReview modes, log ONLY
 * { requestId, mode, userTextLength, contextMode, provider } — NEVER userText,
 * context, messages, or systemPrompt.
 */
function buildSafeLlmLogPayload({ requestId, context = {}, messages = [], systemPrompt = '', provider = 'ollama' }) {
  const mode = typeof context?.mode === 'string' && context.mode ? context.mode : 'chat';
  if (PRIVATE_CODING_MODES.has(mode)) {
    const lastUser = [...(Array.isArray(messages) ? messages : [])]
      .reverse()
      .find((m) => m && m.role === 'user' && typeof m.content === 'string');
    return {
      requestId,
      mode,
      userTextLength: lastUser ? lastUser.content.length : 0,
      contextMode: mode,
      provider,
    };
  }
  return {
    requestId,
    requestType: context?.requestType || 'user',
    messageCount: Array.isArray(messages) ? messages.length : 0,
    systemPrompt,
  };
}

/**
 * Correction #4: Cloud fallback decision for explain & promptReview modes.
 * Never allows falling back to streamGemini unless allowCloudFallback === true
 * AND cloudConfirmed === true on this specific request.
 */
function evaluateCloudGateDecision({
  mode = 'chat',
  allowCloudFallback = false,
  canUseGemini = false,
  cloudConfirmed = false,
} = {}) {
  if (!isCloudGatedMode(mode)) {
    return {
      allowCloud: Boolean(canUseGemini),
      emitCloudRequired: false,
      allowCloudFallback: true,
      errorMessage: null,
    };
  }

  if (cloudConfirmed === true && allowCloudFallback === true) {
    if (canUseGemini) {
      return {
        allowCloud: true,
        emitCloudRequired: false,
        allowCloudFallback: true,
        errorMessage: null,
      };
    }
    return {
      allowCloud: false,
      emitCloudRequired: false,
      allowCloudFallback: true,
      errorMessage: 'Ollama unavailable and Gemini cloud fallback is not configured.',
    };
  }

  return {
    allowCloud: false,
    emitCloudRequired: true,
    allowCloudFallback: Boolean(allowCloudFallback),
    geminiConfigured: Boolean(canUseGemini),
    errorMessage: null,
  };
}

/**
 * Post-processes the full buffered response for buffered coding modes
 * before rendering it in the bubble.
 */
function postProcessCodingReply({
  mode,
  rawText = '',
  originalText = '',
  lastUserText = '',
  promptCoachAction = 'review',
  maxChars = 400,
  expanded = false,
} = {}) {
  if (mode === 'duck') {
    const userAskedForSolution = detectSolveRequest(lastUserText);
    return {
      ok: true,
      text: postProcessDuckReply(rawText, { userAskedForSolution }),
    };
  }

  if (mode === 'explain') {
    const cleaned = postProcessExplainReply(rawText, originalText, 420);
    if (!cleaned) {
      return {
        ok: false,
        reason: 'empty',
        text: 'Could not form an explanation for that snippet — try again?',
      };
    }
    return {
      ok: true,
      text: cleaned,
    };
  }

  if (mode === 'journal') {
    return {
      ok: true,
      text: postProcessJournalReply(rawText, 400),
    };
  }

  if (mode === 'promptReview') {
    if (promptCoachAction && promptCoachAction !== 'review') {
      const rw = postProcessPromptRewriteReply(rawText, originalText, promptCoachAction, {
        maxChars,
        expanded,
      });
      if (!rw.ok) {
        return {
          ok: false,
          reason: rw.reason,
          text: rw.retryMessage,
          fallbackText: rw.fallbackText || null,
        };
      }
      return {
        ok: true,
        needsClarification: false,
        text: rw.text,
        rewriteText: rw.rewriteText,
      };
    }

    const res = postProcessPromptReviewReply(rawText, originalText, { maxChars, expanded });
    if (!res.ok) {
      return {
        ok: false,
        reason: res.reason,
        text: res.retryMessage,
        fallbackText: res.fallbackText || null,
      };
    }
    return {
      ok: true,
      needsClarification: res.needsClarification,
      text: res.text,
      addedText: res.addedText || '',
      questionText: res.questionText || '',
      rewriteText: res.rewriteText,
    };
  }

  return { ok: true, text: String(rawText || '') };
}

/**
 * Pure helper to determine versioned backup filename before migration.
 */
function getBackupFilenameForVersion(prevVersion) {
  if (prevVersion === 9) return 'pet-state.v9.backup.json';
  if (prevVersion === 8) return 'pet-state.v8.backup.json';
  if (prevVersion === 7) return 'pet-state.v7.backup.json';
  if (prevVersion === 6) return 'pet-state.v6.backup.json';
  if (prevVersion === 5) return 'pet-state.v5.backup.json';
  if (prevVersion === 4) return 'pet-state.v4.backup.json';
  if (prevVersion === 3) return 'pet-state.v3.backup.json';
  if (prevVersion === 2) return 'pet-state.v2.backup.json';
  return 'pet-state.backup.json';
}

module.exports = {
  PRIVATE_CODING_MODES,
  BUFFERED_CODING_MODES,
  CLOUD_GATED_MODES,
  isPrivateCodingMode,
  isBufferedCodingMode,
  isCloudGatedMode,
  buildSafeLlmLogPayload,
  evaluateCloudGateDecision,
  postProcessCodingReply,
  getBackupFilenameForVersion,
};
