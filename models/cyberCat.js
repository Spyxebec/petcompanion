// Canvas 2D procedural model: Cybercat / Visor Critter
// Local space: origin (0,0) is ground contact point at bottom-center of feet.
// Nominal height ~240px, width ~180px. Scale via ctx.scale or passed scale.

(function createCyberCatModule(root) {
  const OUTLINE_W = 7.5;

  const PALETTE = {
    outline: '#362620',
    metalHighlight: '#fff9f0',
    metalLight: '#f2e4d2',
    metalMid: '#d9c2a8',
    metalDark: '#b3967a',
    helmetGlare: 'rgba(255, 250, 240, 0.42)',
    podDark: '#6b5346',
    collarTop: '#594237',
    collarBot: '#3d2c24',
    visorTop: '#241a16',
    visorBot: '#382922',
    visorBezel: 'rgba(255, 224, 178, 0.16)',
    visorGlare: 'rgba(255, 242, 220, 0.14)',
    eyeBase: '#ffd466',
    eyeCatchlight: 'rgba(255, 252, 240, 0.9)',
    mouth: '#f6c86b',
    mouthInner: '#63411d',
    tunicTop: '#8f4f3c',
    tunicMid: '#b0664a',
    tunicBot: '#cf8e63',
    tunicShade: 'rgba(46, 22, 14, 0.2)',
    circuit: '#ffe1a8',
    circuitCore: '#fff7e8',
    innerEar: '#d99a98',
    whisker: 'rgba(255, 226, 173, 0.5)',
    blush: 'rgba(255, 138, 152, 0.58)',
    shadow: 'rgba(38, 22, 16, 0.22)',
  };

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function capsulePath(ctx, x, y, w, h) {
    const r = Math.min(w, h) / 2;
    roundRectPath(ctx, x, y, w, h, r);
  }

  function hueShiftHex(hex, deg, brightness = 1) {
    const n = parseInt(hex.slice(1), 16);
    let r = ((n >> 16) & 255) / 255;
    let g = ((n >> 8) & 255) / 255;
    let b = (n & 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r:
          h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
          break;
        case g:
          h = ((b - r) / d + 2) / 6;
          break;
        default:
          h = ((r - g) / d + 4) / 6;
          break;
      }
    }
    h = (((h + deg / 360) % 1) + 1) % 1;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      let tt = t;
      if (tt < 0) tt += 1;
      if (tt > 1) tt -= 1;
      if (tt < 1 / 6) return p + (q - p) * 6 * tt;
      if (tt < 1 / 2) return q;
      if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
      return p;
    };
    const mult = Math.max(0.28, Math.min(1.25, brightness));
    const R = Math.min(255, Math.round(hue2rgb(h + 1 / 3) * 255 * mult));
    const G = Math.min(255, Math.round(hue2rgb(h) * 255 * mult));
    const B = Math.min(255, Math.round(hue2rgb(h - 1 / 3) * 255 * mult));
    return `rgb(${R},${G},${B})`;
  }

  function lerpVal(cur, target, alpha) {
    return cur + (target - cur) * alpha;
  }

  function createCyberCatModel() {
    const params = {
      bobPhase: 0,
      bobAmp: 3,
      bobFreq: 4,
      bodyScaleX: 1,
      bodyScaleY: 1,
      tilt: 0,
      facing: 1,
      eyeOpen: 1,
      eyeShape: 'normal', // 'normal' | 'closed' | 'squint' | 'heart' | 'wide' | 'spinner'
      prevEyeShape: 'normal',
      eyeCrossfade: 1,
      spinnerPhase: 0,
      happySquint: 0,
      eyeLookX: 0,
      eyeLookY: 0,
      eyeHue: 0,
      eyeBrightness: 1,
      mouthOpen: 0,
      earPerk: 0,
      tailPhase: 0,
      tailWag: 0.65,
      circuitGlow: 1,
      trimPulsePos: 0,
      trimPulseAlpha: 0,
      trimFlash: 0,
      footPhase: 0,
      footStride: 0,
      walkSpeed: 0,
      turnHop: 0,
      squash: 0,
      squashVel: 0,
      blush: 0,
      microMotionScale: 1,
      reducedMotion: false,
    };

    const targets = {
      bobAmp: 3,
      bobFreq: 4,
      bodyScaleX: 1,
      bodyScaleY: 1,
      tilt: 0,
      facing: 1,
      eyeOpen: 1,
      eyeShape: 'normal',
      happySquint: 0,
      eyeLookX: 0,
      eyeLookY: 0,
      eyeHue: 0,
      eyeBrightness: 1,
      mouthOpen: 0,
      earPerk: 0,
      tailWag: 0.65,
      circuitGlow: 1,
      trimPulseActive: 0,
      trimFlash: 0,
      footStride: 0,
      walkSpeed: 0,
      squash: 0,
      blush: 0,
      microMotionScale: 1,
      reducedMotion: false,
    };

    let turnActive = false;
    let turnElapsed = 0;
    let turnFromFacing = 1;
    let turnToFacing = 1;
    const TURN_DURATION_SEC = 0.16;
    const EYE_CROSSFADE_SEC = 0.12;

    const renderParams = { ...params };
    let cachedGradCtx = null;
    let cachedTunicGrad = null;
    let cachedHeadGrad = null;
    let cachedVisorGrad = null;
    let cachedEyeKey = '';
    let cachedEyeColor = PALETTE.eyeBase;

    function ensureGradients(ctx) {
      if (cachedGradCtx === ctx && cachedTunicGrad && cachedHeadGrad && cachedVisorGrad) return;
      cachedGradCtx = ctx;

      cachedTunicGrad = ctx.createLinearGradient(0, -104, 0, -16);
      cachedTunicGrad.addColorStop(0, PALETTE.tunicTop);
      cachedTunicGrad.addColorStop(0.55, PALETTE.tunicMid);
      cachedTunicGrad.addColorStop(1, PALETTE.tunicBot);

      cachedHeadGrad = ctx.createLinearGradient(-56, -206, 48, -94);
      cachedHeadGrad.addColorStop(0, PALETTE.metalHighlight);
      cachedHeadGrad.addColorStop(0.5, PALETTE.metalLight);
      cachedHeadGrad.addColorStop(1, PALETTE.metalMid);

      cachedVisorGrad = ctx.createLinearGradient(0, -40, 0, 48);
      cachedVisorGrad.addColorStop(0, PALETTE.visorTop);
      cachedVisorGrad.addColorStop(1, PALETTE.visorBot);
    }

    function getEyeColor(hueDeg, brightness) {
      const qHue = Math.round(hueDeg);
      const qBright = Math.round(brightness * 100);
      const key = `${qHue}:${qBright}`;
      if (key !== cachedEyeKey) {
        cachedEyeKey = key;
        cachedEyeColor = hueShiftHex(PALETTE.eyeBase, qHue, qBright / 100);
      }
      return cachedEyeColor;
    }

    function setTargets(partial) {
      if (!partial || typeof partial !== 'object') return;
      Object.assign(targets, partial);
    }

    function setParams(partial) {
      if (!partial || typeof partial !== 'object') return;
      Object.assign(params, partial);
      Object.assign(targets, partial);
      if (partial.eyeShape) {
        params.prevEyeShape = partial.eyeShape;
        params.eyeCrossfade = 1;
      }
    }

    function update(dtSeconds) {
      const dt = Math.max(0, Math.min(0.1, Number(dtSeconds) || 0));
      if (dt === 0) return;

      const reduced = Boolean(targets.reducedMotion);
      params.reducedMotion = reduced;

      // 120ms crossfade between eye shapes instead of instant enum snap
      const nextShape = targets.eyeShape || 'normal';
      if (nextShape !== params.eyeShape) {
        params.prevEyeShape = params.eyeShape;
        params.eyeShape = nextShape;
        params.eyeCrossfade = reduced ? 1 : 0;
      }
      if (params.eyeCrossfade < 1) {
        params.eyeCrossfade = Math.min(1, params.eyeCrossfade + dt / EYE_CROSSFADE_SEC);
      }

      const fastAlpha = 1 - Math.exp(-16 * dt);
      const medAlpha = 1 - Math.exp(-11 * dt);
      const slowAlpha = 1 - Math.exp(-7 * dt);

      // Continuous state-driven lerps
      params.bodyScaleX = lerpVal(params.bodyScaleX, targets.bodyScaleX, fastAlpha);
      params.bodyScaleY = lerpVal(params.bodyScaleY, targets.bodyScaleY, fastAlpha);
      params.tilt = lerpVal(params.tilt, reduced ? 0 : targets.tilt, medAlpha);
      params.eyeOpen = lerpVal(params.eyeOpen, targets.eyeOpen, fastAlpha);
      params.happySquint = lerpVal(params.happySquint, targets.happySquint, medAlpha);
      params.eyeLookX = lerpVal(params.eyeLookX, targets.eyeLookX, fastAlpha);
      params.eyeLookY = lerpVal(params.eyeLookY, targets.eyeLookY, fastAlpha);
      params.eyeHue = lerpVal(params.eyeHue, targets.eyeHue, slowAlpha);
      params.eyeBrightness = lerpVal(params.eyeBrightness, targets.eyeBrightness, medAlpha);
      params.mouthOpen = lerpVal(params.mouthOpen, targets.mouthOpen, fastAlpha);
      params.earPerk = lerpVal(params.earPerk, targets.earPerk, medAlpha);
      params.circuitGlow = lerpVal(params.circuitGlow, targets.circuitGlow, medAlpha);
      params.trimFlash = lerpVal(params.trimFlash, targets.trimFlash, fastAlpha);
      params.blush = lerpVal(params.blush, targets.blush, medAlpha);
      params.microMotionScale = lerpVal(
        params.microMotionScale,
        reduced ? 0 : (Number.isFinite(targets.microMotionScale) ? targets.microMotionScale : 1),
        medAlpha
      );

      // Underdamped spring on squash so react/petted/land squash slightly overshoots and settles
      const squashTarget = reduced ? 0 : targets.squash;
      const stiffness = 190;
      const damping = 16;
      const accel = (squashTarget - params.squash) * stiffness - params.squashVel * damping;
      params.squashVel += accel * dt;
      params.squash += params.squashVel * dt;

      // 160ms edge-on turn with a small hop
      const targetFacing = targets.facing >= 0 ? 1 : -1;
      if (reduced) {
        params.facing = targetFacing;
        params.turnHop = 0;
        turnActive = false;
      } else {
        if (!turnActive && Math.sign(targetFacing) !== Math.sign(params.facing)) {
          turnActive = true;
          turnElapsed = 0;
          turnFromFacing = params.facing >= 0 ? 1 : -1;
          turnToFacing = targetFacing;
        }
        if (turnActive) {
          turnElapsed += dt;
          const u = Math.min(1, turnElapsed / TURN_DURATION_SEC);
          const smooth = u * u * (3 - 2 * u);
          params.facing = lerpVal(turnFromFacing, turnToFacing, smooth);
          params.turnHop = Math.sin(u * Math.PI) * 5;
          if (u >= 1) {
            params.facing = turnToFacing;
            params.turnHop = 0;
            turnActive = false;
          }
        } else {
          params.facing = targetFacing;
          params.turnHop = 0;
        }
      }

      // Smooth bob, tail, distance-based walk stride, and trim pulse (no phase resets)
      params.bobAmp = lerpVal(params.bobAmp, reduced ? 0 : targets.bobAmp, medAlpha);
      params.bobFreq = lerpVal(params.bobFreq, targets.bobFreq, medAlpha);
      params.tailWag = lerpVal(params.tailWag, reduced ? 0 : targets.tailWag, slowAlpha);
      params.footStride = lerpVal(params.footStride, reduced ? 0 : targets.footStride, fastAlpha);
      params.walkSpeed = lerpVal(params.walkSpeed, targets.walkSpeed || 0, fastAlpha);
      params.trimPulseAlpha = lerpVal(
        params.trimPulseAlpha,
        reduced ? 0 : targets.trimPulseActive,
        medAlpha
      );

      if (!reduced) {
        params.bobPhase += dt * params.bobFreq;
        params.tailPhase += dt * (1.8 + 2.2 * Math.max(0, params.tailWag));
        if (params.footStride > 0.01) {
          const speedPx = Math.max(20, params.walkSpeed || 80);
          params.footPhase += (speedPx / 5.5) * dt;
        }
        if (params.trimPulseAlpha > 0.01) {
          params.trimPulsePos = (params.trimPulsePos + dt * 1.4) % 1;
        }
      }

      if (params.eyeShape === 'spinner' || params.prevEyeShape === 'spinner') {
        params.spinnerPhase += dt * 9;
      }
    }

    function drawShadow(ctx) {
      ctx.save();
      ctx.fillStyle = PALETTE.shadow;
      ctx.beginPath();
      ctx.ellipse(0, 0, 62, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function drawTail(ctx, p) {
      ctx.save();
      const wag = Math.sin(p.tailPhase) * 0.22 * p.tailWag;
      ctx.translate(-48, -36);
      ctx.rotate(-0.32 + wag);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      ctx.beginPath();
      ctx.moveTo(6, 5);
      ctx.bezierCurveTo(-26, 14, -56, -2, -52, -38);
      ctx.bezierCurveTo(-48, -60, -28, -62, -26, -44);
      ctx.bezierCurveTo(-25, -30, -34, -22, -22, -12);
      ctx.bezierCurveTo(-12, -5, 0, -6, 8, -7);
      ctx.closePath();

      ctx.fillStyle = PALETTE.metalMid;
      ctx.fill();
      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();

      ctx.save();
      ctx.clip();
      ctx.strokeStyle = PALETTE.metalDark;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-42, -8);
      ctx.quadraticCurveTo(-22, -16, -2, -4);
      ctx.moveTo(-54, -26);
      ctx.quadraticCurveTo(-34, -32, -20, -20);
      ctx.stroke();

      const glow = Math.max(0.2, Math.min(1.35, p.circuitGlow));
      ctx.strokeStyle = PALETTE.circuit;
      ctx.globalAlpha = 0.85 * glow;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(-50, -45);
      ctx.quadraticCurveTo(-37, -52, -24, -42);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    function drawFeet(ctx, p) {
      ctx.save();
      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = OUTLINE_W;
      ctx.lineJoin = 'round';

      const walk = p.footPhase;
      const liftL = Math.max(0, Math.sin(walk)) * 7 * p.footStride;
      const liftR = Math.max(0, Math.sin(walk + Math.PI)) * 7 * p.footStride;

      ctx.save();
      ctx.translate(-23, -12 - liftL);
      roundRectPath(ctx, -15, -10, 30, 19, 9);
      ctx.fillStyle = PALETTE.metalMid;
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = PALETTE.podDark;
      ctx.fillRect(-17, 3, 34, 8);
      ctx.fillStyle = PALETTE.metalHighlight;
      ctx.beginPath();
      ctx.ellipse(-4, -5, 7, 2.8, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      roundRectPath(ctx, -15, -10, 30, 19, 9);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(23, -12 - liftR);
      roundRectPath(ctx, -15, -10, 30, 19, 9);
      ctx.fillStyle = PALETTE.metalMid;
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = PALETTE.podDark;
      ctx.fillRect(-17, 3, 34, 8);
      ctx.fillStyle = PALETTE.metalHighlight;
      ctx.beginPath();
      ctx.ellipse(-4, -5, 7, 2.8, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      roundRectPath(ctx, -15, -10, 30, 19, 9);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    function drawPaws(ctx, p) {
      const swing =
        p.footStride > 0.02
          ? Math.sin(p.footPhase) * 0.18 * p.footStride
          : Math.sin(p.bobPhase) * 0.04 * (p.bobAmp / 3);
      const perkLift = Math.max(0, p.earPerk - 0.3) * -6;

      ctx.save();
      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = OUTLINE_W * 0.85;
      ctx.lineJoin = 'round';

      ctx.save();
      ctx.translate(-48, -68 + perkLift);
      ctx.rotate(0.28 + swing);
      capsulePath(ctx, -10, -8, 21, 24);
      ctx.fillStyle = PALETTE.metalLight;
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(48, -68 + perkLift);
      ctx.rotate(-0.28 - swing);
      capsulePath(ctx, -11, -8, 21, 24);
      ctx.fillStyle = PALETTE.metalLight;
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    function drawTunic(ctx, p) {
      ctx.save();
      ensureGradients(ctx);
      const topW = 60;
      const botW = 108;
      const topY = -102;
      const botY = -18;

      ctx.beginPath();
      ctx.moveTo(-topW / 2, topY);
      ctx.quadraticCurveTo(-botW / 2 - 4, topY + 36, -botW / 2, botY);
      ctx.quadraticCurveTo(0, botY + 11, botW / 2, botY);
      ctx.quadraticCurveTo(botW / 2 + 4, topY + 36, topW / 2, topY);
      ctx.closePath();

      ctx.fillStyle = cachedTunicGrad;
      ctx.fill();

      ctx.save();
      ctx.clip();

      ctx.fillStyle = PALETTE.tunicShade;
      ctx.beginPath();
      ctx.moveTo(14, topY);
      ctx.lineTo(botW / 2 + 8, topY);
      ctx.lineTo(botW / 2 + 8, botY + 14);
      ctx.lineTo(26, botY + 14);
      ctx.closePath();
      ctx.fill();

      const glow = Math.max(0.2, Math.min(1.5, p.circuitGlow + p.trimFlash * 0.5));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = PALETTE.circuit;
      ctx.globalAlpha = Math.min(0.45, 0.25 * glow);
      ctx.lineWidth = 13;
      ctx.beginPath();
      ctx.moveTo(-21, topY + 6);
      ctx.lineTo(-21, botY - 4);
      ctx.moveTo(-21, topY + 21);
      ctx.lineTo(-44, topY + 40);
      ctx.moveTo(21, topY + 6);
      ctx.lineTo(21, botY - 4);
      ctx.moveTo(21, topY + 21);
      ctx.lineTo(44, topY + 40);
      ctx.stroke();

      ctx.globalAlpha = Math.min(1, 0.8 + 0.2 * glow);
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.globalAlpha = Math.min(0.75, 0.45 * glow);
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-botW / 2 + 4, botY - 3);
      ctx.quadraticCurveTo(0, botY + 8, botW / 2 - 4, botY - 3);
      ctx.stroke();

      ctx.strokeStyle = PALETTE.circuitCore;
      ctx.fillStyle = PALETTE.circuitCore;
      ctx.lineWidth = 2;
      ctx.globalAlpha = Math.min(1, 0.92 * glow);
      ctx.beginPath();
      ctx.moveTo(-21, topY + 8);
      ctx.lineTo(-21, botY - 6);
      ctx.moveTo(21, topY + 8);
      ctx.lineTo(21, botY - 6);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(-21, topY + 21, 3.2, 0, Math.PI * 2);
      ctx.arc(21, topY + 21, 3.2, 0, Math.PI * 2);
      ctx.fill();

      if (p.trimPulseAlpha > 0.02) {
        const pulseY = topY + 8 + p.trimPulsePos * (botY - topY - 24);
        ctx.strokeStyle = PALETTE.circuitCore;
        ctx.globalAlpha = 0.95 * p.trimPulseAlpha;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(-21, pulseY);
        ctx.lineTo(-21, pulseY + 14);
        ctx.moveTo(21, pulseY);
        ctx.lineTo(21, pulseY + 14);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = OUTLINE_W;
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.fillStyle = PALETTE.collarTop;
      roundRectPath(ctx, -37, -109, 74, 15, 7.5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PALETTE.circuit;
      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(0, -92, 8.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.circuitCore;
      ctx.beginPath();
      ctx.arc(-2.2, -94.4, 2.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    function drawEars(ctx, p) {
      const rot = -0.15 * p.earPerk;
      const glow = Math.max(0.2, Math.min(1.4, p.circuitGlow));

      ctx.save();
      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = OUTLINE_W;
      ctx.lineJoin = 'round';

      ctx.save();
      ctx.translate(-44, -189);
      ctx.rotate(-0.26 - rot);
      ctx.beginPath();
      ctx.moveTo(-21, 16);
      ctx.bezierCurveTo(-19, -18, -11, -38, -1, -38);
      ctx.bezierCurveTo(9, -38, 17, -18, 21, 14);
      ctx.closePath();
      ctx.fillStyle = PALETTE.metalLight;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-11, 7);
      ctx.bezierCurveTo(-9, -11, -5, -23, 0, -23);
      ctx.bezierCurveTo(5, -23, 9, -11, 11, 7);
      ctx.closePath();
      ctx.fillStyle = PALETTE.innerEar;
      ctx.fill();

      ctx.strokeStyle = PALETTE.circuit;
      ctx.globalAlpha = 0.65 * glow;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-2, -13);
      ctx.lineTo(0, -4);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(44, -189);
      ctx.rotate(0.26 + rot);
      ctx.beginPath();
      ctx.moveTo(21, 16);
      ctx.bezierCurveTo(19, -18, 11, -38, 1, -38);
      ctx.bezierCurveTo(-9, -38, -17, -18, -21, 14);
      ctx.closePath();
      ctx.fillStyle = PALETTE.metalLight;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(11, 7);
      ctx.bezierCurveTo(9, -11, 5, -23, 0, -23);
      ctx.bezierCurveTo(-5, -23, -9, -11, -11, 7);
      ctx.closePath();
      ctx.fillStyle = PALETTE.innerEar;
      ctx.fill();

      ctx.strokeStyle = PALETTE.circuit;
      ctx.globalAlpha = 0.65 * glow;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(2, -13);
      ctx.lineTo(0, -4);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    function drawHead(ctx, p) {
      ctx.save();
      ensureGradients(ctx);
      ctx.translate(0, -148);

      ctx.fillStyle = PALETTE.podDark;
      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = OUTLINE_W * 0.85;
      roundRectPath(ctx, -82, -12, 16, 30, 7);
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, 66, -12, 16, 30, 7);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = cachedHeadGrad;
      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = OUTLINE_W;
      ctx.lineJoin = 'round';

      ctx.beginPath();
      ctx.moveTo(-68, -38);
      ctx.bezierCurveTo(-82, -12, -80, 26, -64, 44);
      ctx.quadraticCurveTo(-36, 58, 0, 58);
      ctx.quadraticCurveTo(36, 58, 64, 44);
      ctx.bezierCurveTo(80, 26, 82, -12, 68, -38);
      ctx.quadraticCurveTo(46, -58, 0, -56);
      ctx.quadraticCurveTo(-46, -58, -68, -38);
      ctx.closePath();
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.fillStyle = PALETTE.helmetGlare;
      ctx.beginPath();
      ctx.ellipse(-26, -42, 26, 8, -0.22, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = PALETTE.metalDark;
      ctx.lineWidth = 4;
      ctx.globalAlpha = 0.42;
      ctx.beginPath();
      ctx.moveTo(-56, -34);
      ctx.quadraticCurveTo(-22, -50, 0, -47);
      ctx.moveTo(-64, 18);
      ctx.quadraticCurveTo(-48, 6, -40, -14);
      ctx.stroke();
      ctx.restore();

      ctx.stroke();

      ctx.fillStyle = cachedVisorGrad;
      ctx.strokeStyle = PALETTE.outline;
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      ctx.ellipse(0, 4, 59, 41, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(0, 4, 56, 38, 0, 0, Math.PI * 2);
      ctx.clip();

      ctx.strokeStyle = PALETTE.visorBezel;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(0, 4, 54, 36, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = PALETTE.visorGlare;
      ctx.beginPath();
      ctx.ellipse(-22, -23, 30, 12, -0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-40, -8, 12, 4.5, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = PALETTE.whisker;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-52, 8);
      ctx.lineTo(-42, 9);
      ctx.moveTo(-50, 15);
      ctx.lineTo(-41, 14);
      ctx.moveTo(52, 8);
      ctx.lineTo(42, 9);
      ctx.moveTo(50, 15);
      ctx.lineTo(41, 14);
      ctx.stroke();
      ctx.restore();

      const eyeColor = getEyeColor(p.eyeHue, p.eyeBrightness);
      const lx = p.eyeLookX * 6;
      const ly = p.eyeLookY * 4;

      function drawSingleEyeShape(shapeName, alphaWeight) {
        if (alphaWeight <= 0.02) return;
        const resolved =
          shapeName === 'normal' && p.happySquint > 0.5
            ? 'squint'
            : shapeName === 'normal' && p.eyeOpen < 0.14
              ? 'closed'
              : shapeName;
        const wideScale = resolved === 'wide' ? 1.16 : 1;
        const eyeW = 22 * wideScale;
        const eyeH = 33 * wideScale * Math.max(0.05, p.eyeOpen);

        ctx.save();
        if (resolved === 'squint') {
          const lift = 9 * Math.max(0.35, p.happySquint);
          ctx.globalAlpha = alphaWeight;
          ctx.strokeStyle = eyeColor;
          ctx.lineWidth = 6;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(-36 + lx, 5 + ly);
          ctx.quadraticCurveTo(-26 + lx, 5 - lift + ly, -15 + lx, 5 + ly);
          ctx.moveTo(15 + lx, 5 + ly);
          ctx.quadraticCurveTo(26 + lx, 5 - lift + ly, 36 + lx, 5 + ly);
          ctx.stroke();
        } else if (resolved === 'heart') {
          ctx.globalAlpha = alphaWeight;
          ctx.fillStyle = eyeColor;
          for (let s = -1; s <= 1; s += 2) {
            const hx = s * 23 + lx;
            const hy = -2 + ly;
            ctx.beginPath();
            ctx.moveTo(hx, hy + 10);
            ctx.bezierCurveTo(hx - 14, hy - 2, hx - 12, hy - 14, hx, hy - 5);
            ctx.bezierCurveTo(hx + 12, hy - 14, hx + 14, hy - 2, hx, hy + 10);
            ctx.fill();
          }
        } else if (resolved === 'spinner') {
          ctx.globalAlpha = alphaWeight;
          ctx.strokeStyle = eyeColor;
          ctx.lineWidth = 5;
          ctx.lineCap = 'round';
          const a = p.spinnerPhase;
          ctx.beginPath();
          ctx.arc(-22 + lx, -2 + ly, 11, a, a + Math.PI * 1.35);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(22 + lx, -2 + ly, 11, -a, -a + Math.PI * 1.35);
          ctx.stroke();
        } else if (resolved === 'closed') {
          ctx.globalAlpha = alphaWeight;
          ctx.strokeStyle = eyeColor;
          ctx.lineWidth = 5.5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-35 + lx, 2 + ly);
          ctx.lineTo(-16 + lx, 2 + ly);
          ctx.moveTo(16 + lx, 2 + ly);
          ctx.lineTo(35 + lx, 2 + ly);
          ctx.stroke();
        } else {
          ctx.fillStyle = eyeColor;
          ctx.globalAlpha = alphaWeight * Math.min(0.32, 0.24 * p.eyeBrightness);
          capsulePath(ctx, -36.5 + lx, -4.5 + ly - eyeH / 2, eyeW + 7, eyeH + 7);
          ctx.fill();
          capsulePath(ctx, 7.5 + lx, -4.5 + ly - eyeH / 2, eyeW + 7, eyeH + 7);
          ctx.fill();

          ctx.globalAlpha = alphaWeight;
          capsulePath(ctx, -33 + lx, -1 + ly - eyeH / 2, eyeW, eyeH);
          ctx.fill();
          capsulePath(ctx, 11 + lx, -1 + ly - eyeH / 2, eyeW, eyeH);
          ctx.fill();

          if (eyeH > 14) {
            ctx.fillStyle = PALETTE.eyeCatchlight;
            ctx.beginPath();
            ctx.ellipse(-27 + lx, -1 + ly - eyeH * 0.22, 4.4, 5.2, 0, 0, Math.PI * 2);
            ctx.ellipse(17 + lx, -1 + ly - eyeH * 0.22, 4.4, 5.2, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.arc(-17.5 + lx, 3 + ly + eyeH * 0.16, 2.2, 0, Math.PI * 2);
            ctx.arc(26.5 + lx, 3 + ly + eyeH * 0.16, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      ctx.save();
      if (p.eyeCrossfade < 1 && p.prevEyeShape !== p.eyeShape) {
        drawSingleEyeShape(p.prevEyeShape, 1 - p.eyeCrossfade);
        drawSingleEyeShape(p.eyeShape, p.eyeCrossfade);
      } else {
        drawSingleEyeShape(p.eyeShape, 1);
      }

      if (p.blush > 0.05) {
        ctx.globalAlpha = Math.min(1, p.blush);
        ctx.fillStyle = PALETTE.blush;
        ctx.beginPath();
        ctx.ellipse(-38, 18, 9.5, 4.6, 0, 0, Math.PI * 2);
        ctx.ellipse(38, 18, 9.5, 4.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.save();
      if (p.mouthOpen > 0.24) {
        const mh = 8 + p.mouthOpen * 10;
        const mw = 15 + p.mouthOpen * 4;
        ctx.fillStyle = PALETTE.mouthInner;
        ctx.strokeStyle = PALETTE.mouth;
        ctx.lineWidth = 3;
        capsulePath(ctx, -mw / 2, 23 - mh / 2 + 1, mw, mh);
        ctx.fill();
        ctx.stroke();
      } else if (p.eyeShape === 'closed' || p.eyeOpen < 0.14) {
        ctx.strokeStyle = PALETTE.mouth;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-6, 24);
        ctx.lineTo(6, 24);
        ctx.stroke();
      } else {
        ctx.strokeStyle = PALETTE.mouth;
        ctx.lineWidth = 3.4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-8.5, 20.5);
        ctx.quadraticCurveTo(-4.2, 26.5, 0, 21.5);
        ctx.quadraticCurveTo(4.2, 26.5, 8.5, 20.5);
        ctx.stroke();
      }
      ctx.restore();

      ctx.restore();
    }

    function draw(ctx, opts = {}) {
      renderParams.bobPhase = params.bobPhase;
      renderParams.bobAmp = params.bobAmp;
      renderParams.bodyScaleX = params.bodyScaleX;
      renderParams.bodyScaleY = params.bodyScaleY;
      renderParams.tilt = params.tilt;
      renderParams.facing = opts.facing ?? params.facing;
      renderParams.eyeOpen = params.eyeOpen;
      renderParams.eyeShape = params.eyeShape;
      renderParams.prevEyeShape = params.prevEyeShape;
      renderParams.eyeCrossfade = params.eyeCrossfade;
      renderParams.spinnerPhase = params.spinnerPhase;
      renderParams.happySquint = params.happySquint;
      renderParams.eyeLookX = params.eyeLookX;
      renderParams.eyeLookY = params.eyeLookY;
      renderParams.eyeHue = params.eyeHue;
      renderParams.eyeBrightness = params.eyeBrightness;
      renderParams.mouthOpen = params.mouthOpen;
      renderParams.earPerk = params.earPerk;
      renderParams.tailPhase = params.tailPhase;
      renderParams.tailWag = params.tailWag;
      renderParams.circuitGlow = params.circuitGlow;
      renderParams.trimPulsePos = params.trimPulsePos;
      renderParams.trimPulseAlpha = params.trimPulseAlpha;
      renderParams.trimFlash = params.trimFlash;
      renderParams.footPhase = params.footPhase;
      renderParams.footStride = params.footStride;
      renderParams.turnHop = params.turnHop;
      renderParams.squash = params.squash;
      renderParams.blush = params.blush;

      if (opts.params) {
        Object.assign(renderParams, opts.params);
      }

      const scale = opts.scale ?? 1;
      const safeFacing =
        Math.abs(renderParams.facing) < 0.08
          ? 0.08 * (renderParams.facing >= 0 ? 1 : -1)
          : renderParams.facing;

      ctx.save();
      ctx.translate(opts.x ?? 0, opts.y ?? 0);
      ctx.scale(safeFacing * scale, scale);

      drawShadow(ctx);

      const bob = Math.sin(renderParams.bobPhase) * renderParams.bobAmp + renderParams.turnHop;
      ctx.translate(0, -bob);

      ctx.save();
      ctx.translate(0, -96);
      ctx.rotate(renderParams.tilt);
      ctx.scale(
        renderParams.bodyScaleX + renderParams.squash * 0.1,
        renderParams.bodyScaleY - renderParams.squash * 0.12
      );
      ctx.translate(0, 96);

      drawTail(ctx, renderParams);
      drawFeet(ctx, renderParams);
      drawPaws(ctx, renderParams);
      drawTunic(ctx, renderParams);
      drawEars(ctx, renderParams);
      drawHead(ctx, renderParams);

      ctx.restore();
      ctx.restore();
    }

    function isTransitioning() {
      return (
        turnActive ||
        params.eyeCrossfade < 1 ||
        Math.abs(params.squashVel) > 0.04 ||
        Math.abs(params.earPerk - targets.earPerk) > 0.03 ||
        Math.abs(params.eyeOpen - targets.eyeOpen) > 0.03 ||
        Math.abs(params.eyeLookX - targets.eyeLookX) > 0.03 ||
        Math.abs(params.eyeLookY - targets.eyeLookY) > 0.03 ||
        Math.abs(params.tilt - (params.reducedMotion ? 0 : targets.tilt)) > 0.01 ||
        Math.abs(params.bodyScaleY - targets.bodyScaleY) > 0.01 ||
        Math.abs(params.mouthOpen - targets.mouthOpen) > 0.03 ||
        Math.abs(params.blush - targets.blush) > 0.03 ||
        Math.abs(params.microMotionScale - (params.reducedMotion ? 0 : (targets.microMotionScale ?? 1))) > 0.03
      );
    }

    return {
      params,
      targets,
      setTargets,
      setParams,
      update,
      draw,
      isTransitioning,
      measure() {
        return {
          width: 180,
          height: 240,
          hitRadius: 92,
          dropRadius: 40,
          anchorHead: { x: 0, y: -230 },
          anchorMouth: { x: 0, y: -124 },
          anchorGround: { x: 0, y: 0 },
        };
      },
    };
  }

  const exported = {
    PALETTE,
    createCyberCatModel,
    hueShiftHex,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.CyberCatModel = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
