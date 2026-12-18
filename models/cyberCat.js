// Canvas 2D procedural model: Cybercat / Visor Critter
// Local space: origin (0,0) is ground contact point at bottom-center of feet.
// Nominal height ~240px, width ~180px. Scale via ctx.scale or passed scale.

(function createCyberCatModule(root) {
  const OUTLINE = '#0b0d0e';
  const OUTLINE_W = 7.5;

  const PALETTE = {
    metalHighlight: '#dce7e4',
    metalLight: '#b7c6c3',
    metalMid: '#859694',
    metalDark: '#526160',
    podDark: '#2a3338',
    collarTop: '#24303a',
    collarBot: '#182028',
    visorTop: '#13171b',
    visorBot: '#232a31',
    visorBezel: 'rgba(170, 225, 235, 0.16)',
    visorGlare: 'rgba(225, 250, 255, 0.13)',
    mouth: '#f6d244',
    mouthInner: '#59460e',
    tunicTop: '#0d2e54',
    tunicMid: '#104e75',
    tunicBot: '#0b8773',
    tunicShade: 'rgba(5, 16, 32, 0.24)',
    circuit: '#5ff4ff',
    circuitCore: '#e6ffff',
    innerEar: '#28363b',
    whisker: 'rgba(95, 244, 255, 0.42)',
    blush: 'rgba(255, 120, 152, 0.58)',
    shadow: 'rgba(0, 0, 0, 0.18)',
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

  function createCyberCatModel() {
    const params = {
      bobPhase: 0,
      bobAmp: 3,
      bodyScaleX: 1,
      bodyScaleY: 1,
      tilt: 0,
      facing: 1,
      eyeOpen: 1,
      eyeShape: 'normal', // 'normal' | 'closed' | 'squint' | 'heart' | 'wide' | 'spinner'
      spinnerPhase: 0,
      happySquint: 0,
      eyeLookX: 0,
      eyeLookY: 0,
      eyeHue: 0,
      eyeBrightness: 1,
      mouthOpen: 0,
      earPerk: 0,
      tailPhase: 0,
      tailWag: 1,
      circuitGlow: 1,
      trimPulsePos: -1, // -1 = off, 0..1 = traveling neck -> hem
      trimFlash: 0,     // 0..1 = spike / catch flash
      footPhase: 0,
      squash: 0,
      blush: 0,
    };

    const renderParams = { ...params };
    let cachedGradCtx = null;
    let cachedTunicGrad = null;
    let cachedHeadGrad = null;
    let cachedVisorGrad = null;
    let cachedEyeKey = '';
    let cachedEyeColor = '#ffea52';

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
        cachedEyeColor = hueShiftHex('#ffea52', qHue, qBright / 100);
      }
      return cachedEyeColor;
    }

    function drawShadow(ctx) {
      ctx.save();
      ctx.fillStyle = PALETTE.shadow;
      ctx.beginPath();
      ctx.ellipse(0, 0, 70, 15, 0, 0, Math.PI * 2);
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

      // Graceful S-curve tapered cyber-cat tail
      ctx.beginPath();
      ctx.moveTo(6, 5);
      ctx.bezierCurveTo(-26, 14, -56, -2, -52, -38);
      ctx.bezierCurveTo(-48, -60, -28, -62, -26, -44);
      ctx.bezierCurveTo(-25, -30, -34, -22, -22, -12);
      ctx.bezierCurveTo(-12, -5, 0, -6, 8, -7);
      ctx.closePath();

      ctx.fillStyle = PALETTE.metalMid;
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();

      // Tail stripes + glowing cyan tip ring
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
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = OUTLINE_W;
      ctx.lineJoin = 'round';

      const walk = p.footPhase;
      const liftL = Math.max(0, Math.sin(walk)) * 7;
      const liftR = Math.max(0, Math.sin(walk + Math.PI)) * 7;

      // Left boot/paw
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

      // Right boot/paw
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
      const swing = p.footPhase !== 0 ? Math.sin(p.footPhase) * 0.18 : Math.sin(p.bobPhase) * 0.04;
      const perkLift = p.earPerk > 0.4 ? -4 : 0;

      ctx.save();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = OUTLINE_W * 0.85;
      ctx.lineJoin = 'round';

      // Left little paw/sleeve peeking from cloak side
      ctx.save();
      ctx.translate(-48, -68 + perkLift);
      ctx.rotate(0.28 + swing);
      capsulePath(ctx, -10, -8, 19, 26);
      ctx.fillStyle = PALETTE.metalLight;
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Right little paw/sleeve peeking from cloak side
      ctx.save();
      ctx.translate(48, -68 + perkLift);
      ctx.rotate(-0.28 - swing);
      capsulePath(ctx, -9, -8, 19, 26);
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

      // Cloak folds & crisp Y-circuit trim (zero shadowBlur)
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

      // Soft outer halo stroke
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

      // Main cyan piping
      ctx.globalAlpha = Math.min(1, 0.8 + 0.2 * glow);
      ctx.lineWidth = 6;
      ctx.stroke();

      // Hem trim subtle glow
      ctx.globalAlpha = Math.min(0.75, 0.45 * glow);
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-botW / 2 + 4, botY - 3);
      ctx.quadraticCurveTo(0, botY + 8, botW / 2 - 4, botY - 3);
      ctx.stroke();

      // Core highlight + shoulder nodes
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

      // Traveling neck->hem pulse wave (for chat/petted/eating/banter HUD)
      if (p.trimPulsePos >= 0 && p.trimPulsePos <= 1) {
        const pulseY = topY + 8 + p.trimPulsePos * (botY - topY - 24);
        ctx.strokeStyle = PALETTE.circuitCore;
        ctx.globalAlpha = 0.95;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(-21, pulseY);
        ctx.lineTo(-21, pulseY + 14);
        ctx.moveTo(21, pulseY);
        ctx.lineTo(21, pulseY + 14);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = OUTLINE_W;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Cozy cyber-collar + glowing cyan bell tag
      ctx.fillStyle = PALETTE.collarTop;
      roundRectPath(ctx, -37, -109, 74, 15, 7.5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PALETTE.circuit;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(0, -93, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.circuitCore;
      ctx.beginPath();
      ctx.arc(-1.8, -95, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    function drawEars(ctx, p) {
      const rot = -0.15 * p.earPerk;
      const glow = Math.max(0.2, Math.min(1.4, p.circuitGlow));

      ctx.save();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = OUTLINE_W;
      ctx.lineJoin = 'round';

      // Left cat ear with cyber inner-ear LED accent
      ctx.save();
      ctx.translate(-44, -190);
      ctx.rotate(-0.24 - rot);
      ctx.beginPath();
      ctx.moveTo(-20, 16);
      ctx.quadraticCurveTo(-15, -28, -2, -40);
      ctx.quadraticCurveTo(13, -30, 20, 14);
      ctx.closePath();
      ctx.fillStyle = PALETTE.metalLight;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-10, 7);
      ctx.quadraticCurveTo(-7, -17, 0, -25);
      ctx.quadraticCurveTo(8, -17, 10, 7);
      ctx.closePath();
      ctx.fillStyle = PALETTE.innerEar;
      ctx.fill();

      ctx.strokeStyle = PALETTE.circuit;
      ctx.globalAlpha = 0.65 * glow;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-2, -14);
      ctx.lineTo(0, -4);
      ctx.stroke();
      ctx.restore();

      // Right cat ear with cyber inner-ear LED accent
      ctx.save();
      ctx.translate(44, -190);
      ctx.rotate(0.24 + rot);
      ctx.beginPath();
      ctx.moveTo(20, 16);
      ctx.quadraticCurveTo(15, -28, 2, -40);
      ctx.quadraticCurveTo(-13, -30, -20, 14);
      ctx.closePath();
      ctx.fillStyle = PALETTE.metalLight;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(10, 7);
      ctx.quadraticCurveTo(7, -17, 0, -25);
      ctx.quadraticCurveTo(-8, -17, -10, 7);
      ctx.closePath();
      ctx.fillStyle = PALETTE.innerEar;
      ctx.fill();

      ctx.strokeStyle = PALETTE.circuit;
      ctx.globalAlpha = 0.65 * glow;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(2, -14);
      ctx.lineTo(0, -4);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    function drawHead(ctx, p) {
      ctx.save();
      ensureGradients(ctx);
      ctx.translate(0, -148);

      // Temple audio-node side pods (subtle headphone/cyber-cat silhouette polish)
      ctx.fillStyle = PALETTE.podDark;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = OUTLINE_W * 0.85;
      roundRectPath(ctx, -82, -12, 16, 30, 7);
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, 66, -12, 16, 30, 7);
      ctx.fill();
      ctx.stroke();

      // Main chibi rounded cat helmet
      ctx.fillStyle = cachedHeadGrad;
      ctx.strokeStyle = OUTLINE;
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

      // Helmet specular rim & seam shading (clipped)
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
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

      // Sleek curved cat-visor faceplate
      ctx.fillStyle = cachedVisorGrad;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      ctx.ellipse(0, 4, 59, 41, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Subtle inner bezel highlight + diagonal glass glare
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

      // Subtle glowing LED cheek whiskers on visor edges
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

      // Expressive luminous eyes
      const eyeColor = getEyeColor(p.eyeHue, p.eyeBrightness);
      const wideScale = p.eyeShape === 'wide' ? 1.18 : 1;
      const eyeW = 19 * wideScale;
      const eyeH = 34 * wideScale * Math.max(0.05, p.eyeOpen);
      const lx = p.eyeLookX * 6;
      const ly = p.eyeLookY * 4;
      const resolvedShape =
        p.happySquint > 0.5
          ? 'squint'
          : p.eyeShape === 'closed' || p.eyeOpen < 0.14
            ? 'closed'
            : p.eyeShape;

      ctx.save();
      if (resolvedShape === 'squint') {
        ctx.strokeStyle = eyeColor;
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-36 + lx, 5 + ly);
        ctx.quadraticCurveTo(-26 + lx, -9 + ly, -15 + lx, 5 + ly);
        ctx.moveTo(15 + lx, 5 + ly);
        ctx.quadraticCurveTo(26 + lx, -9 + ly, 36 + lx, 5 + ly);
        ctx.stroke();
      } else if (resolvedShape === 'heart') {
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
      } else if (resolvedShape === 'spinner') {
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
      } else if (resolvedShape === 'closed') {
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
        // Soft eye halo (zero shadowBlur)
        ctx.fillStyle = eyeColor;
        ctx.globalAlpha = Math.min(0.32, 0.24 * p.eyeBrightness);
        capsulePath(ctx, -34.5 + lx, -6 + ly - eyeH / 2, eyeW + 7, eyeH + 7);
        ctx.fill();
        capsulePath(ctx, 8.5 + lx, -6 + ly - eyeH / 2, eyeW + 7, eyeH + 7);
        ctx.fill();

        // Crisp eye capsules
        ctx.globalAlpha = 1;
        capsulePath(ctx, -31 + lx, -2.5 + ly - eyeH / 2, eyeW, eyeH);
        ctx.fill();
        capsulePath(ctx, 12 + lx, -2.5 + ly - eyeH / 2, eyeW, eyeH);
        ctx.fill();

        // Dual catchlights for lively expression
        if (eyeH > 14) {
          ctx.fillStyle = 'rgba(255, 255, 236, 0.85)';
          ctx.beginPath();
          ctx.ellipse(-25 + lx, -2.5 + ly - eyeH * 0.24, 3.6, 5, 0, 0, Math.PI * 2);
          ctx.ellipse(18 + lx, -2.5 + ly - eyeH * 0.24, 3.6, 5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(-18 + lx, 3 + ly + eyeH * 0.16, 1.8, 0, Math.PI * 2);
          ctx.arc(25 + lx, 3 + ly + eyeH * 0.16, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (p.blush > 0.05) {
        ctx.globalAlpha = Math.min(1, p.blush);
        ctx.fillStyle = PALETTE.blush;
        ctx.beginPath();
        ctx.ellipse(-39, 20, 8.5, 4.2, 0, 0, Math.PI * 2);
        ctx.ellipse(39, 20, 8.5, 4.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Cute Cybercat mouth (:3 idle/happy, 'o' talking/eating, '-' sleeping)
      ctx.save();
      if (p.mouthOpen > 0.24) {
        const mh = 8 + p.mouthOpen * 10;
        const mw = 15 + p.mouthOpen * 4;
        ctx.fillStyle = PALETTE.mouthInner;
        ctx.strokeStyle = PALETTE.mouth;
        ctx.lineWidth = 3;
        capsulePath(ctx, -mw / 2, 24 - mh / 2 + 1, mw, mh);
        ctx.fill();
        ctx.stroke();
      } else if (p.eyeOpen < 0.14) {
        ctx.strokeStyle = PALETTE.mouth;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-6, 25);
        ctx.lineTo(6, 25);
        ctx.stroke();
      } else {
        ctx.strokeStyle = PALETTE.mouth;
        ctx.lineWidth = 3.6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-9.5, 22);
        ctx.quadraticCurveTo(-4.8, 28.5, 0, 23);
        ctx.quadraticCurveTo(4.8, 28.5, 9.5, 22);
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
      renderParams.trimFlash = params.trimFlash;
      renderParams.footPhase = params.footPhase;
      renderParams.squash = params.squash;
      renderParams.blush = params.blush;

      if (opts.params) {
        Object.assign(renderParams, opts.params);
      }

      const scale = opts.scale ?? 1;

      ctx.save();
      ctx.translate(opts.x ?? 0, opts.y ?? 0);
      ctx.scale(renderParams.facing * scale, scale);

      drawShadow(ctx);

      const bob = Math.sin(renderParams.bobPhase) * renderParams.bobAmp;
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

    function lerpTowards(targets, dtMs, speed = 12) {
      const alpha = 1 - Math.exp(-speed * Math.max(0, dtMs) / 1000);
      if (typeof targets.bodyScaleX === 'number') params.bodyScaleX += (targets.bodyScaleX - params.bodyScaleX) * alpha;
      if (typeof targets.bodyScaleY === 'number') params.bodyScaleY += (targets.bodyScaleY - params.bodyScaleY) * alpha;
      if (typeof targets.tilt === 'number') params.tilt += (targets.tilt - params.tilt) * alpha;
      if (typeof targets.eyeOpen === 'number') params.eyeOpen += (targets.eyeOpen - params.eyeOpen) * alpha;
      if (typeof targets.eyeLookX === 'number') params.eyeLookX += (targets.eyeLookX - params.eyeLookX) * alpha;
      if (typeof targets.eyeLookY === 'number') params.eyeLookY += (targets.eyeLookY - params.eyeLookY) * alpha;
      if (typeof targets.mouthOpen === 'number') params.mouthOpen += (targets.mouthOpen - params.mouthOpen) * alpha;
      if (typeof targets.earPerk === 'number') params.earPerk += (targets.earPerk - params.earPerk) * alpha;
      if (typeof targets.circuitGlow === 'number') params.circuitGlow += (targets.circuitGlow - params.circuitGlow) * alpha;
      if (typeof targets.squash === 'number') params.squash += (targets.squash - params.squash) * alpha;
      if (typeof targets.blush === 'number') params.blush += (targets.blush - params.blush) * alpha;
      if (typeof targets.trimFlash === 'number') params.trimFlash += (targets.trimFlash - params.trimFlash) * alpha;
    }

    return {
      params,
      draw,
      setParams(next) {
        Object.assign(params, next);
      },
      lerpTowards,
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
