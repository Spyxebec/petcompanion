const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

let optionalActiveWin = null;
let triedOptionalActiveWin = false;

function getOptionalActiveWindow() {
  if (triedOptionalActiveWin) return optionalActiveWin;
  triedOptionalActiveWin = true;
  try {
    // Optional native module on macOS/Linux; never required
    optionalActiveWin = require('electron-active-window');
  } catch {
    optionalActiveWin = null;
  }
  return optionalActiveWin;
}

function createActivitySampler({ psHost, shouldSkip, getPollIntervalMs, onSample }) {
  let timer = null;
  let running = false;
  let pollingInFlight = false;

  async function sampleOnce() {
    if (typeof shouldSkip === 'function' && shouldSkip()) {
      return null;
    }

    let sample = null;
    if (process.platform === 'win32' && psHost) {
      const raw = await psHost.sample();
      sample = {
        ts: raw.ts || Date.now(),
        app: raw.app || null,
        title: raw.title || null,
        idleSec: Number(raw.idleSec) || 0,
        fullscreen: typeof raw.fullscreen === 'boolean' ? raw.fullscreen : null,
        meeting: Boolean(raw.meeting),
        onBattery: Boolean(raw.onBattery),
        batteryPct: typeof raw.batteryPct === 'number' ? raw.batteryPct : null,
        confidence: raw.confidence || 'low',
      };
    } else {
      const activeWin = getOptionalActiveWindow();
      if (activeWin && typeof activeWin.getActiveWindow === 'function') {
        try {
          const info = await activeWin.getActiveWindow();
          sample = {
            ts: Date.now(),
            app: info?.windowClass || info?.application || null,
            title: info?.windowName || null,
            idleSec: 0,
            fullscreen: null,
            meeting: false,
            confidence: info ? 'high' : 'low',
          };
        } catch {
          sample = null;
        }
      }

      if (!sample && process.platform === 'win32') {
        // Last-resort fallback if psHost wasn't provided
        try {
          const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], {
            timeout: 2000,
            windowsHide: true,
          });
          const hasMeeting = /\b(zoom|teams|ms-teams|discord|slack|webex)\.exe\b/i.test(stdout || '');
          sample = {
            ts: Date.now(),
            app: null,
            title: null,
            idleSec: 0,
            fullscreen: null,
            meeting: hasMeeting,
            confidence: 'low',
          };
        } catch {
          sample = {
            ts: Date.now(),
            app: null,
            title: null,
            idleSec: 0,
            fullscreen: null,
            meeting: false,
            confidence: 'none',
          };
        }
      }

      if (!sample) {
        sample = {
          ts: Date.now(),
          app: null,
          title: null,
          idleSec: 0,
          fullscreen: null,
          meeting: false,
          confidence: 'none',
        };
      }
    }

    if (typeof onSample === 'function') {
      onSample(sample);
    }
    return sample;
  }

  function scheduleNext() {
    if (!running) return;
    const delayMs = Math.max(5000, Number(getPollIntervalMs?.()) || 25000);
    timer = setTimeout(async () => {
      timer = null;
      if (!running) return;
      if (!pollingInFlight) {
        pollingInFlight = true;
        try {
          await sampleOnce();
        } catch {
          // Never throw out of sampler
        } finally {
          pollingInFlight = false;
        }
      }
      scheduleNext();
    }, delayMs);
  }

  function start() {
    if (running) return;
    running = true;
    scheduleNext();
  }

  function stop() {
    running = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    sampleOnce,
    isRunning: () => running,
  };
}

module.exports = {
  createActivitySampler,
};
