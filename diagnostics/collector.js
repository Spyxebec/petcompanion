const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const MAX_LOG_BYTES = 2 * 1024 * 1024;
const MAX_ROTATED_FILES = 3;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function redactSecretsDeep(value, keyHint = '') {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (
      /key|token|secret|password|auth/i.test(keyHint) &&
      value.length > 0
    ) {
      return '[REDACTED]';
    }
    if (/^AIza[0-9A-Za-z_-]{20,}$/.test(value) || /^sk-[0-9A-Za-z_-]{16,}$/.test(value)) {
      return '[REDACTED]';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsDeep(item, keyHint));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactSecretsDeep(v, k);
    }
    return out;
  }
  return value;
}

function parseTasklistMemoryKb(memStr) {
  if (typeof memStr !== 'string') return 0;
  const digits = memStr.replace(/[^0-9]/g, '');
  const kb = Number(digits);
  return Number.isFinite(kb) ? kb : 0;
}

async function queryOllamaRssMb() {
  if (process.platform !== 'win32') return null;
  try {
    const { stdout } = await execFileAsync(
      'tasklist',
      ['/FI', 'IMAGENAME eq ollama*', '/FO', 'CSV', '/NH'],
      { timeout: 1500, windowsHide: true, maxBuffer: 512 * 1024 }
    );
    const lines = String(stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('INFO:'));
    if (lines.length === 0) return null;
    let totalKb = 0;
    for (const line of lines) {
      const cols = line.split('","').map((c) => c.replace(/^"|"$/g, ''));
      if (cols.length >= 5 && /ollama/i.test(cols[0])) {
        totalKb += parseTasklistMemoryKb(cols[4]);
      }
    }
    return totalKb > 0 ? Math.round((totalKb / 1024) * 10) / 10 : null;
  } catch {
    return null;
  }
}

function createDiagnosticsCollector({
  app,
  getLlmQueueDepth,
  getLastProactiveDecision,
  getLastActivityDecision,
  getLastProbeSnapshot,
  getPetStates,
}) {
  const logDir = path.join(app.getPath('appData'), 'pet', 'logs');
  const logPath = path.join(logDir, 'diag.log');

  let ticker = null;
  let prevCumulativeCpuByPid = new Map();
  let prevSampleAt = null;
  let probeCountWindow = 0;
  let lastProbeCountPerMin = 0;
  let lastOllamaCheckAt = 0;
  let lastOllamaRssMb = null;
  let rendererMetrics = {
    fps: 0,
    renderFrameMs: 0,
    canvasDrawCallsPerSec: 0,
    dpr: 1,
    updatedAt: null,
  };
  let lastDiagEntry = null;

  function ensureLogDir() {
    try {
      fs.mkdirSync(logDir, { recursive: true });
    } catch {
      // Ignore directory errors
    }
  }

  function rotateIfNeeded() {
    try {
      if (!fs.existsSync(logPath)) return;
      const stat = fs.statSync(logPath);
      if (stat.size < MAX_LOG_BYTES) return;
      for (let i = MAX_ROTATED_FILES - 1; i >= 1; i -= 1) {
        const src = i === 1 ? logPath : `${logPath}.${i - 1}`;
        const dst = `${logPath}.${i}`;
        if (fs.existsSync(src)) {
          try {
            if (fs.existsSync(dst)) fs.unlinkSync(dst);
            fs.renameSync(src, dst);
          } catch {
            // Ignore rotation error
          }
        }
      }
    } catch {
      // Ignore stat errors
    }
  }

  function appendLogEntry(entry) {
    ensureLogDir();
    rotateIfNeeded();
    try {
      fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // Never crash on diagnostics write
    }
  }

  function recordProbeRun() {
    probeCountWindow += 1;
  }

  function updateRendererMetrics(metrics) {
    if (!metrics || typeof metrics !== 'object') return;
    rendererMetrics = {
      fps: Number.isFinite(metrics.fps) ? Math.round(metrics.fps * 10) / 10 : 0,
      renderFrameMs: Number.isFinite(metrics.renderFrameMs)
        ? Math.round(metrics.renderFrameMs * 100) / 100
        : 0,
      canvasDrawCallsPerSec: Number.isFinite(metrics.canvasDrawCallsPerSec)
        ? Math.round(metrics.canvasDrawCallsPerSec * 10) / 10
        : 0,
      dpr: Number.isFinite(metrics.dpr) ? Math.round(metrics.dpr * 100) / 100 : 1,
      updatedAt: Date.now(),
    };
  }

  async function sampleAndLog() {
    const now = Date.now();
    const elapsedSec = prevSampleAt ? Math.max(0.1, (now - prevSampleAt) / 1000) : null;
    const metrics = app.getAppMetrics();
    const nextCpuMap = new Map();

    let totalWorkingSetKb = 0;
    let totalCpuPercent = 0;

    const processes = metrics.map((m) => {
      const workingSetKb = Number(m.memory?.workingSetSize) || 0;
      totalWorkingSetKb += workingSetKb;
      const cumCpu = Number(m.cpu?.cumulativeCPUUsage);
      let cpuPct = Number(m.cpu?.percentCPUUsage) || 0;
      if (elapsedSec !== null && Number.isFinite(cumCpu)) {
        nextCpuMap.set(m.pid, cumCpu);
        if (prevCumulativeCpuByPid.has(m.pid)) {
          const deltaCpuSec = Math.max(0, cumCpu - prevCumulativeCpuByPid.get(m.pid));
          cpuPct = (deltaCpuSec / elapsedSec) * 100;
        }
      } else if (Number.isFinite(cumCpu)) {
        nextCpuMap.set(m.pid, cumCpu);
      }
      totalCpuPercent += cpuPct;
      return {
        pid: m.pid,
        type: m.type || 'Unknown',
        workingSetMb: Math.round((workingSetKb / 1024) * 10) / 10,
        cpuPercent: Math.round(cpuPct * 100) / 100,
      };
    });

    prevCumulativeCpuByPid = nextCpuMap;
    prevSampleAt = now;

    lastProbeCountPerMin = probeCountWindow;
    probeCountWindow = 0;

    const queueDepth = typeof getLlmQueueDepth === 'function' ? getLlmQueueDepth() : 0;
    // Avoid spawning tasklist every 60s when Ollama wasn't recently seen and queue is empty
    const shouldCheckOllama =
      queueDepth > 0 || lastOllamaRssMb !== null || now - lastOllamaCheckAt >= 180000;
    if (shouldCheckOllama) {
      lastOllamaCheckAt = now;
      lastOllamaRssMb = await queryOllamaRssMb();
    }
    const ollamaRssMb = lastOllamaRssMb;

    const entry = {
      ts: now,
      iso: new Date(now).toISOString(),
      treeCpuPercent: Math.round(totalCpuPercent * 100) / 100,
      totalWorkingSetMb: Math.round((totalWorkingSetKb / 1024) * 10) / 10,
      processes,
      canvasDrawCallsPerSec: rendererMetrics.canvasDrawCallsPerSec,
      fps: rendererMetrics.fps,
      renderFrameMs: rendererMetrics.renderFrameMs,
      dpr: rendererMetrics.dpr,
      llmQueueDepth: queueDepth,
      probeCountPerMin: lastProbeCountPerMin,
      ollamaRssMb,
    };

    lastDiagEntry = entry;
    appendLogEntry(entry);
    return entry;
  }

  function getOverlaySnapshot() {
    const probe = typeof getLastProbeSnapshot === 'function' ? getLastProbeSnapshot() : null;
    return {
      fps: rendererMetrics.fps,
      renderFrameMs: rendererMetrics.renderFrameMs,
      canvasDrawCallsPerSec: rendererMetrics.canvasDrawCallsPerSec,
      dpr: rendererMetrics.dpr,
      pets: typeof getPetStates === 'function' ? getPetStates() : [],
      llmQueueDepth: queueDepth,
      lastProactiveDecision:
        typeof getLastProactiveDecision === 'function' ? getLastProactiveDecision() : 'none',
      lastActivityDecision:
        typeof getLastActivityDecision === 'function' ? getLastActivityDecision() : 'none (disabled)',
      lastProbeResult: probe
        ? {
            activeApp: probe.activeApp || null,
            isFullscreen: probe.isFullscreen ?? null,
            isMeeting: Boolean(probe.isMeeting),
            isIdle: Boolean(probe.isIdle),
            confidence: probe.confidence || 'none',
          }
        : null,
      probeCountPerMin: lastProbeCountPerMin + probeCountWindow,
      lastTreeCpuPercent: lastDiagEntry ? lastDiagEntry.treeCpuPercent : null,
      lastWorkingSetMb: lastDiagEntry ? lastDiagEntry.totalWorkingSetMb : null,
      ollamaRssMb: lastDiagEntry ? lastDiagEntry.ollamaRssMb : null,
      logPath,
    };
  }

  function readLast24hLogs(now = Date.now()) {
    const cutoff = now - ONE_DAY_MS;
    const files = [];
    for (let i = MAX_ROTATED_FILES - 1; i >= 1; i -= 1) {
      files.push(`${logPath}.${i}`);
    }
    files.push(logPath);

    const entries = [];
    for (const file of files) {
      if (!fs.existsSync(file)) continue;
      try {
        const raw = fs.readFileSync(file, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
          if (!line.trim()) continue;
          try {
            const parsed = JSON.parse(line);
            if (typeof parsed.ts === 'number' && parsed.ts >= cutoff) {
              entries.push(parsed);
            }
          } catch {
            // Skip malformed line
          }
        }
      } catch {
        // Ignore read error
      }
    }
    entries.sort((a, b) => a.ts - b.ts);
    return entries;
  }

  async function exportDiagnostics({ dialog, parentWindow, state, statePath }) {
    const now = Date.now();
    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
    const defaultPath = path.join(app.getPath('downloads'), `pet-diagnostics-${stamp}.json`);
    const saveRes = await dialog.showSaveDialog(
      parentWindow && !parentWindow.isDestroyed() ? parentWindow : undefined,
      {
        title: 'Export Diagnostics',
        defaultPath,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      }
    );
    if (saveRes.canceled || !saveRes.filePath) {
      return { exported: false, canceled: true };
    }

    let rawState = state;
    if (!rawState && statePath && fs.existsSync(statePath)) {
      try {
        rawState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      } catch {
        rawState = null;
      }
    }

    const bundle = {
      exportedAt: new Date(now).toISOString(),
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      logPath,
      diagEntriesLast24h: readLast24hLogs(now),
      stateRedacted: redactSecretsDeep(rawState || {}),
    };

    fs.writeFileSync(saveRes.filePath, JSON.stringify(bundle, null, 2), 'utf8');
    return { exported: true, filePath: saveRes.filePath, count: bundle.diagEntriesLast24h.length };
  }

  function start(intervalMs = 60000) {
    if (ticker) return;
    // Initial sample after a short warmup so renderer metrics are populated
    setTimeout(() => {
      sampleAndLog().catch(() => {});
    }, 5000);
    ticker = setInterval(() => {
      sampleAndLog().catch(() => {});
    }, intervalMs);
  }

  function stop() {
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  }

  return {
    logPath,
    start,
    stop,
    sampleAndLog,
    recordProbeRun,
    updateRendererMetrics,
    getOverlaySnapshot,
    exportDiagnostics,
  };
}

module.exports = {
  createDiagnosticsCollector,
  redactSecretsDeep,
};
