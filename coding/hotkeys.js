// Pure hotkey gating + Electron globalShortcut synchronization helper.
// Never registers hotkeys when coding.enabled is false or when the specific feature is disabled.

function toElectronAccelerator(hotkey) {
  if (typeof hotkey !== 'string') return '';
  return hotkey.trim().replace(/^Ctrl\+/i, 'CommandOrControl+');
}

const FEATURE_HOTKEY_SPECS = Object.freeze([
  {
    featureKey: 'rubberDuck',
    action: 'duck',
    getHotkey: (coding) => coding.rubberDuck?.hotkey,
    isEnabled: (coding) => Boolean(coding.rubberDuck?.enabled),
  },
  {
    featureKey: 'explainClipboard',
    action: 'explain',
    getHotkey: (coding) => coding.explainClipboard?.hotkey,
    isEnabled: (coding) => Boolean(coding.explainClipboard?.enabled),
  },
  {
    featureKey: 'focus',
    action: 'focus',
    getHotkey: (coding) => coding.focus?.hotkey,
    isEnabled: (coding) => Boolean(coding.focus?.enabled),
  },
  {
    featureKey: 'journal',
    action: 'journal',
    getHotkey: (coding) => coding.journal?.hotkey,
    isEnabled: (coding) => Boolean(coding.journal?.enabled),
  },
  {
    featureKey: 'promptCoach',
    action: 'promptReview',
    getHotkey: (coding) => coding.promptCoach?.hotkey,
    isEnabled: (coding) => Boolean(coding.promptCoach?.enabled),
  },
  {
    featureKey: 'promptCoachLibrary',
    action: 'promptLibrary',
    getHotkey: (coding) => coding.promptCoach?.libraryHotkey,
    isEnabled: (coding) => Boolean(coding.promptCoach?.enabled),
  },
  {
    featureKey: 'commandPad',
    action: 'commandPad',
    getHotkey: (coding) => coding.commandPad?.hotkey,
    isEnabled: (coding) => Boolean(coding.commandPad?.enabled),
  },
]);

/**
 * Computes which coding hotkeys should be registered right now.
 * Returns [] whenever coding.enabled !== true.
 */
function getDesiredCodingHotkeys(codingSettings) {
  if (!codingSettings || codingSettings.enabled !== true) {
    return [];
  }
  const desired = [];
  for (const spec of FEATURE_HOTKEY_SPECS) {
    if (!spec.isEnabled(codingSettings)) continue;
    const rawHotkey = spec.getHotkey(codingSettings);
    const accelerator = toElectronAccelerator(rawHotkey);
    if (!accelerator) continue;
    desired.push({
      featureKey: spec.featureKey,
      action: spec.action,
      displayHotkey: rawHotkey,
      accelerator,
    });
  }
  return desired;
}

/**
 * Unregisters previously registered coding shortcuts ONLY (leaving Ctrl+Alt+B / Ctrl+Alt+S untouched),
 * then registers desired coding shortcuts strictly gated on settings.
 * Each registration is wrapped in try/catch and surfaces per-hotkey availability status.
 */
function syncCodingShortcuts(globalShortcutApi, prevRegistered = [], codingSettings, handlers = {}) {
  if (globalShortcutApi && typeof globalShortcutApi.unregister === 'function') {
    for (const acc of prevRegistered) {
      if (!acc) continue;
      try {
        globalShortcutApi.unregister(acc);
      } catch (_) {
        // Ignore cleanup errors on already-unregistered keys.
      }
    }
  }

  const desired = getDesiredCodingHotkeys(codingSettings);
  const nextRegistered = [];
  const statuses = {};

  for (const item of desired) {
    const handler = typeof handlers[item.action] === 'function' ? handlers[item.action] : null;
    if (!handler || !globalShortcutApi || typeof globalShortcutApi.register !== 'function') {
      statuses[item.featureKey] = {
        ok: false,
        accelerator: item.displayHotkey,
        error: 'hotkey unavailable',
      };
      continue;
    }

    try {
      const ok = Boolean(globalShortcutApi.register(item.accelerator, handler));
      if (ok) {
        nextRegistered.push(item.accelerator);
        statuses[item.featureKey] = {
          ok: true,
          accelerator: item.displayHotkey,
        };
      } else {
        statuses[item.featureKey] = {
          ok: false,
          accelerator: item.displayHotkey,
          error: 'hotkey unavailable',
        };
      }
    } catch (_) {
      statuses[item.featureKey] = {
        ok: false,
        accelerator: item.displayHotkey,
        error: 'hotkey unavailable',
      };
    }
  }

  return {
    registered: nextRegistered,
    statuses,
  };
}

module.exports = {
  FEATURE_HOTKEY_SPECS,
  toElectronAccelerator,
  getDesiredCodingHotkeys,
  syncCodingShortcuts,
};
