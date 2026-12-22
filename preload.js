const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petAPI', {
  setMouseCapture: (capture) => {
    ipcRenderer.send('pet:set-mouse-capture', Boolean(capture));
  },
  setChatMode: (open) => ipcRenderer.invoke('pet:set-chat-mode', Boolean(open)),
  copyText: (text) => ipcRenderer.invoke('pet:copy-text', typeof text === 'string' ? text : ''),
  showContextMenu: (petId) => ipcRenderer.send('pet:show-context-menu', petId),
  dragStart: (coords) => ipcRenderer.send('pet:drag-start', coords),
  dragMove: (coords) => ipcRenderer.send('pet:drag-move', coords),
  dragEnd: (payload) => ipcRenderer.send('pet:drag-end', payload),
  dragCancel: () => ipcRenderer.send('pet:drag-cancel'),
  onState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('pet:state', listener);
    return () => ipcRenderer.removeListener('pet:state', listener);
  },
  onOpenChat: (callback) => {
    const listener = (_event, petId) => callback(petId);
    ipcRenderer.on('pet:open-chat', listener);
    return () => ipcRenderer.removeListener('pet:open-chat', listener);
  },
  onSpawnSnack: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('pet:spawn-snack', listener);
    return () => ipcRenderer.removeListener('pet:spawn-snack', listener);
  },
  onVisibility: (callback) => {
    const listener = (_event, visible) => callback(Boolean(visible));
    ipcRenderer.on('pet:visibility', listener);
    return () => ipcRenderer.removeListener('pet:visibility', listener);
  },
  onSettings: (callback) => {
    const listener = (_event, settings) => callback(settings);
    ipcRenderer.on('pet:settings', listener);
    return () => ipcRenderer.removeListener('pet:settings', listener);
  },
  onTerritoryBounds: (callback) => {
    const listener = (_event, bounds) => callback(bounds);
    ipcRenderer.on('pet:territory-bounds', listener);
    return () => ipcRenderer.removeListener('pet:territory-bounds', listener);
  },
  onCaretZone: (callback) => {
    const listener = (_event, zone) => callback(zone);
    ipcRenderer.on('pet:caret-zone', listener);
    return () => ipcRenderer.removeListener('pet:caret-zone', listener);
  },
  onAwareness: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('pet:awareness', listener);
    return () => ipcRenderer.removeListener('pet:awareness', listener);
  },
  onMeetingEnded: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('pet:meeting-ended', listener);
    return () => ipcRenderer.removeListener('pet:meeting-ended', listener);
  },
  saveState: (diff) => {
    ipcRenderer.send('pet:save', diff);
  },
  applySessionTick: (payload) =>
    ipcRenderer.invoke('pet:apply-session-tick', payload),
  evolveTrait: (event) => ipcRenderer.invoke('pet:evolve-trait', event),
  setTrait: (name, value, petId) => ipcRenderer.invoke('pet:set-trait', { name, value, petId }),
  simulateTrait: (preset, petId) => ipcRenderer.invoke('pet:simulate-trait', petId ? { preset, petId } : preset),
  getTimeInfo: () => ipcRenderer.invoke('pet:get-time-info'),
  setTimeOverride: (hhmm) => ipcRenderer.invoke('pet:set-time-override', hhmm),
  getProactiveStatus: (dndState) => ipcRenderer.invoke('pet:get-proactive-status', dndState),
  forceProactive: (payload) => ipcRenderer.invoke('pet:force-proactive', payload),
  setProactiveDnd: (minutes) => ipcRenderer.invoke('pet:set-proactive-dnd', minutes),
  reportProactiveOutcome: (payload) => ipcRenderer.invoke('pet:proactive-outcome', payload),
  logProactiveFired: (payload) => ipcRenderer.send('pet:proactive-log', payload),
  getAwarenessInfo: () => ipcRenderer.invoke('pet:get-awareness-info'),
  forceAwareness: (mode) => ipcRenderer.invoke('pet:force-awareness', mode),
  reportDiagMetrics: (payload) => ipcRenderer.send('pet:diag-metrics', payload),
  getDiagSnapshot: () => ipcRenderer.invoke('pet:get-diag-snapshot'),
  onToggleDebugOverlay: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('pet:toggle-debug-overlay', listener);
    return () => ipcRenderer.removeListener('pet:toggle-debug-overlay', listener);
  },
  onSetSleep: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('pet:set-sleep', listener);
    return () => ipcRenderer.removeListener('pet:set-sleep', listener);
  },
  getActivitySettings: () => ipcRenderer.invoke('pet:get-activity-settings'),
  setActivitySettings: (patch) => ipcRenderer.invoke('pet:set-activity-settings', patch),
  muteActivityCategory: (category, untilTs) =>
    ipcRenderer.invoke('pet:mute-activity-category', { category, untilTs }),
  clearActivityToday: () => ipcRenderer.invoke('pet:clear-activity-today'),
  getLastActivityDecision: () => ipcRenderer.invoke('pet:get-last-activity-decision'),
  onActivityComment: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('pet:activity-comment', listener);
    return () => ipcRenderer.removeListener('pet:activity-comment', listener);
  },
  onActivitySettings: (callback) => {
    const listener = (_event, settings) => callback(settings);
    ipcRenderer.on('pet:activity-settings', listener);
    return () => ipcRenderer.removeListener('pet:activity-settings', listener);
  },
  // --- Coding helper IPC ---
  startFocus: (cfg) => ipcRenderer.invoke('coding:start-focus', cfg),
  stopFocus: () => ipcRenderer.invoke('coding:stop-focus'),
  getFocusState: () => ipcRenderer.invoke('coding:get-focus-state'),
  getCodingSettings: () => ipcRenderer.invoke('coding:get-settings'),
  setCodingSettings: (patch) => ipcRenderer.invoke('coding:set-settings', patch),
  startDuck: () => ipcRenderer.invoke('coding:start-duck'),
  stopDuck: (opts) => ipcRenderer.invoke('coding:stop-duck', opts),
  explainClipboard: (confirmed, snippetPreview, opts) =>
    ipcRenderer.invoke('coding:explain-clipboard', { confirmed, snippetPreview, ...(opts && typeof opts === 'object' ? opts : {}) }),
  getJournal: (date) => ipcRenderer.invoke('coding:get-journal', date),
  copyJournal: (date) => ipcRenderer.invoke('coding:copy-journal', date),
  startPromptReview: (source, draftText) =>
    ipcRenderer.invoke('coding:start-prompt-review', { source, draftText }),
  submitPromptReview: (promptText, expanded, opts) =>
    ipcRenderer.invoke('coding:submit-prompt-review', { promptText, expanded: Boolean(expanded), ...(opts && typeof opts === 'object' ? opts : {}) }),
  promptCoachFollowup: (keyword, currentPrompt, lastImproved, opts) =>
    ipcRenderer.invoke('coding:prompt-coach-followup', { keyword, currentPrompt, lastImproved, ...(opts && typeof opts === 'object' ? opts : {}) }),
  cancelCodingPreview: (mode) => ipcRenderer.invoke('coding:cancel-preview', mode),
  savePromptToLibrary: (entry) => ipcRenderer.invoke('coding:save-prompt', entry),
  listPromptLibrary: (query) => ipcRenderer.invoke('coding:list-prompts', query),
  deletePromptFromLibrary: (id) => ipcRenderer.invoke('coding:delete-prompt', id),
  getPromptCoachSettings: () => ipcRenderer.invoke('coding:get-prompt-coach-settings'),
  setPromptCoachSettings: (patch) => ipcRenderer.invoke('coding:set-prompt-coach-settings', patch),
  getCommandPadSettings: () => ipcRenderer.invoke('coding:get-command-pad-settings'),
  setCommandPadSettings: (patch) => ipcRenderer.invoke('coding:set-command-pad-settings', patch),
  listCommands: (query) => ipcRenderer.invoke('coding:list-commands', query),
  saveCommand: (entry) => ipcRenderer.invoke('coding:save-command', entry),
  updateCommand: (id, patch) => ipcRenderer.invoke('coding:update-command', { id, patch }),
  deleteCommand: (id) => ipcRenderer.invoke('coding:delete-command', id),
  recordCommandUse: (id) => ipcRenderer.invoke('coding:record-command-use', id),
  toggleCommandPin: (id) => ipcRenderer.invoke('coding:toggle-command-pin', id),
  openCommandPalette: (query) => ipcRenderer.invoke('coding:open-command-palette', query),
  explainCommand: (payload) => ipcRenderer.invoke('coding:explain-command', payload),
  getLastCodingDecision: () => ipcRenderer.invoke('coding:get-last-decision'),
  onCodingHotkey: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('coding:hotkey', listener);
    return () => ipcRenderer.removeListener('coding:hotkey', listener);
  },
  onFocusState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('coding:focus-state', listener);
    return () => ipcRenderer.removeListener('coding:focus-state', listener);
  },
  onCodingSettings: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('coding:settings', listener);
    return () => ipcRenderer.removeListener('coding:settings', listener);
  },
  onCodingPanel: (callback) => {
    const listener = (_event, panel, data) => callback(panel, data);
    ipcRenderer.on('coding:open-panel', listener);
    return () => ipcRenderer.removeListener('coding:open-panel', listener);
  },
});

contextBridge.exposeInMainWorld('petAI', {
  streamChat: ({ requestId, context } = {}) => {
    const id = requestId || `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    ipcRenderer.send('llm:stream-chat', { requestId: id, context });
    return id;
  },
  abortChat: (requestId) => {
    if (requestId) {
      ipcRenderer.send('llm:abort', requestId);
    }
  },
  onToken: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('llm:token', listener);
    return () => ipcRenderer.removeListener('llm:token', listener);
  },
  onDone: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('llm:done', listener);
    return () => ipcRenderer.removeListener('llm:done', listener);
  },
  onError: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('llm:error', listener);
    return () => ipcRenderer.removeListener('llm:error', listener);
  },
  onCloudRequired: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('llm:cloud-required', listener);
    return () => ipcRenderer.removeListener('llm:cloud-required', listener);
  },
});
