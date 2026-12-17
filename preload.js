const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petAPI', {
  setMouseCapture: (capture) => {
    ipcRenderer.send('pet:set-mouse-capture', Boolean(capture));
  },
  setChatMode: (open) => ipcRenderer.invoke('pet:set-chat-mode', Boolean(open)),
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
  onOpenAdopt: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('pet:open-adopt', listener);
    return () => ipcRenderer.removeListener('pet:open-adopt', listener);
  },
  adoptPet: (payload) => ipcRenderer.invoke('pet:adopt', payload),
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
});
