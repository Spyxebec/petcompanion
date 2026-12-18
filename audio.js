(function createAudioManagerModule() {
  const MAX_VOICES = 2;
  const HOVER_THROTTLE_MS = 500;
  const PURR_THROTTLE_MS = 5000;
  const ATTACK_SEC = 0.005;

  let audioCtx = null;
  let masterGainNode = null;
  let masterVolume = 0.8;
  let unlockedByGesture = false;
  let muted = false;
  let activeVoices = 0;
  let lastHoverAt = 0;
  let lastPurrAt = 0;

  function init({ unlock = false } = {}) {
    if (!audioCtx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
      masterGainNode = audioCtx.createGain();
      masterGainNode.gain.setValueAtTime(muted ? 0 : masterVolume, audioCtx.currentTime);
      masterGainNode.connect(audioCtx.destination);
    }
    if (unlock) {
      unlockedByGesture = true;
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
    }
    return audioCtx;
  }

  function unlock() {
    return init({ unlock: true });
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (masterGainNode && audioCtx) {
      masterGainNode.gain.setValueAtTime(muted ? 0 : masterVolume, audioCtx.currentTime);
    }
  }

  function isMuted() {
    return muted;
  }

  function setVolume(vol) {
    const num = Number(vol);
    if (!Number.isFinite(num)) return;
    masterVolume = Math.max(0, Math.min(1, num));
    if (masterGainNode && audioCtx) {
      masterGainNode.gain.setValueAtTime(muted ? 0 : masterVolume, audioCtx.currentTime);
    }
  }

  function getVolume() {
    return masterVolume;
  }

  function close() {
    if (audioCtx) {
      const ctxToClose = audioCtx;
      audioCtx = null;
      masterGainNode = null;
      ctxToClose.close().catch(() => {});
    }
  }

  function scheduleTone({
    type = 'square',
    startFreq = 440,
    endFreq = null,
    durationSec = 0.08,
    peakGain = 0.08,
    startOffsetSec = 0,
    vibratoHz = 0,
    vibratoDepth = 0,
  }) {
    if (!audioCtx || audioCtx.state !== 'running') return;
    if (activeVoices >= MAX_VOICES) return;

    const t0 = audioCtx.currentTime + startOffsetSec;
    const tEnd = t0 + durationSec;

    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, t0);
    if (endFreq !== null && endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), tEnd);
    }

    let lfo = null;
    if (vibratoHz > 0 && vibratoDepth > 0) {
      lfo = audioCtx.createOscillator();
      const lfoGain = audioCtx.createGain();
      lfo.frequency.setValueAtTime(vibratoHz, t0);
      lfoGain.gain.setValueAtTime(vibratoDepth, t0);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      lfo.start(t0);
      lfo.stop(tEnd);
    }

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(peakGain, t0 + Math.min(ATTACK_SEC, durationSec * 0.4));
    gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    osc.connect(gain);
    gain.connect(masterGainNode || audioCtx.destination);

    activeVoices += 1;
    osc.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
      osc.disconnect();
      gain.disconnect();
      if (lfo) lfo.disconnect();
    };

    osc.start(t0);
    osc.stop(tEnd + 0.005);
  }

  function play(name, options = {}) {
    if (muted || !audioCtx) return;
    if (audioCtx.state === 'suspended') {
      if (!unlockedByGesture) return;
      audioCtx.resume().catch(() => {});
    }
    const g = Number.isFinite(options?.gainScale) ? Math.max(0.05, Math.min(2, options.gainScale)) : 1;

    switch (name) {
      case 'blip':
        scheduleTone({ type: 'square', startFreq: 880, durationSec: 0.06, peakGain: 0.08 * g });
        break;
      case 'proactive':
        scheduleTone({ type: 'sine', startFreq: 780, durationSec: 0.045, peakGain: 0.025 * g });
        break;
      case 'comment':
        scheduleTone({ type: 'sine', startFreq: 700, durationSec: 0.04, peakGain: 0.015 * g });
        break;
      case 'banter':
        scheduleTone({ type: 'sine', startFreq: 660, durationSec: 0.045, peakGain: 0.02 * g, startOffsetSec: 0 });
        scheduleTone({ type: 'sine', startFreq: 880, durationSec: 0.055, peakGain: 0.02 * g, startOffsetSec: 0.07 });
        break;
      case 'reply':
        scheduleTone({ type: 'square', startFreq: 660, durationSec: 0.06, peakGain: 0.08 * g, startOffsetSec: 0 });
        scheduleTone({ type: 'square', startFreq: 880, durationSec: 0.06, peakGain: 0.08 * g, startOffsetSec: 0.06 });
        break;
      case 'hover': {
        const now = performance.now();
        if (now - lastHoverAt < HOVER_THROTTLE_MS) return;
        lastHoverAt = now;
        // ~ -24dB relative to 0.1
        scheduleTone({ type: 'sine', startFreq: 1200, durationSec: 0.03, peakGain: 0.0063 * g });
        break;
      }
      case 'click':
        scheduleTone({
          type: 'square',
          startFreq: 440,
          endFreq: 300,
          durationSec: 0.08,
          peakGain: 0.09 * g,
        });
        break;
      case 'wake':
        scheduleTone({
          type: 'triangle',
          startFreq: 330,
          endFreq: 660,
          durationSec: 0.2,
          peakGain: 0.1 * g,
        });
        break;
      case 'error':
        scheduleTone({
          type: 'square',
          startFreq: 220,
          durationSec: 0.15,
          peakGain: 0.09,
          vibratoHz: 18,
          vibratoDepth: 14,
        });
        break;
      case 'purr': {
        const now = performance.now();
        if (lastPurrAt > 0 && now - lastPurrAt < PURR_THROTTLE_MS) return;
        lastPurrAt = now;
        scheduleTone({
          type: 'square',
          startFreq: 180,
          durationSec: 0.4,
          peakGain: 0.02,
          vibratoHz: 10,
          vibratoDepth: 12,
        });
        break;
      }
      case 'chew':
        scheduleTone({ type: 'square', startFreq: 240, durationSec: 0.06, peakGain: 0.06, startOffsetSec: 0 });
        scheduleTone({ type: 'square', startFreq: 240, durationSec: 0.06, peakGain: 0.06, startOffsetSec: 0.12 });
        break;
      case 'game_catch':
        scheduleTone({ type: 'square', startFreq: 1400, durationSec: 0.04, peakGain: 0.07 });
        break;
      case 'game_miss':
        scheduleTone({ type: 'sawtooth', startFreq: 140, durationSec: 0.12, peakGain: 0.07 });
        break;
      default:
        break;
    }
  }

  window.AudioManager = {
    init,
    unlock,
    play,
    setMuted,
    isMuted,
    setVolume,
    getVolume,
    close,
  };
})();
