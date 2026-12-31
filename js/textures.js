// Procedural CanvasTexture generators for rich surfaces & sprites

import * as THREE from 'three';

function createCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function createRoadTexture(track) {
  const w = 512;
  const h = 512;
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  const rand = seededRand(track.id === 'tokyo' ? 91 : track.id === 'montagne' ? 42 : 7);

  // Base asphalt
  ctx.fillStyle = track.asphaltColor;
  ctx.fillRect(0, 0, w, h);

  // Subtle shoulder curb bands on left/right edges (0..0.075 and 0.925..1)
  const curbPx = Math.floor(w * 0.068);
  const curbA = track.isNight ? '#ff2e93' : '#e12d2d';
  const curbB = track.isNight ? '#19f3ff' : '#f4f5f7';
  const stripes = 8;
  const sh = h / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? curbA : curbB;
    ctx.fillRect(0, i * sh, curbPx, sh + 1);
    ctx.fillRect(w - curbPx, i * sh, curbPx, sh + 1);
  }

  // Asphalt aggregate speckle
  for (let i = 0; i < 16000; i++) {
    const x = curbPx + rand() * (w - curbPx * 2);
    const y = rand() * h;
    const v = rand();
    const shade = track.isNight
      ? Math.floor(18 + v * 36)
      : Math.floor(38 + v * 48);
    ctx.fillStyle = `rgba(${shade},${shade + 2},${shade + 6},${0.22 + rand() * 0.25})`;
    const sz = 1 + rand() * 2;
    ctx.fillRect(x, y, sz, sz);
  }

  // Subtle rubber racing grooves along lanes
  const grooves = [w * 0.30, w * 0.42, w * 0.58, w * 0.70];
  grooves.forEach((gx) => {
    const grad = ctx.createLinearGradient(gx - 28, 0, gx + 28, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.5, track.isNight ? 'rgba(10,14,26,0.36)' : 'rgba(18,20,24,0.22)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(gx - 28, 0, 56, h);
  });

  // Painted white/neon road boundary lines
  ctx.fillStyle = track.isNight ? 'rgba(160, 240, 255, 0.85)' : 'rgba(245, 247, 250, 0.9)';
  ctx.fillRect(curbPx + 6, 0, 10, h);
  ctx.fillRect(w - curbPx - 16, 0, 10, h);

  // Subtle dashed center line
  ctx.fillStyle = track.isNight ? 'rgba(255, 215, 110, 0.55)' : 'rgba(250, 250, 245, 0.42)';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(w / 2 - 4, i * 128 + 18, 8, 62);
  }

  // Subtle wet-look sheen streaks for Tokyo night
  if (track.isNight) {
    for (let i = 0; i < 14; i++) {
      const gx = curbPx + 30 + rand() * (w - curbPx * 2 - 60);
      const grad = ctx.createLinearGradient(gx - 18, 0, gx + 18, 0);
      grad.addColorStop(0, 'rgba(90,140,255,0)');
      grad.addColorStop(0.5, 'rgba(110,170,255,0.08)');
      grad.addColorStop(1, 'rgba(90,140,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(gx - 18, 0, 36, h);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createRoadBumpTexture() {
  const w = 256;
  const h = 256;
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  const rand = seededRand(123);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    const g = Math.floor(85 + rand() * 85);
    ctx.fillStyle = `rgb(${g},${g},${g})`;
    ctx.fillRect(rand() * w, rand() * h, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

export function createTerrainTexture(track) {
  const c = createCanvas(512, 512);
  const ctx = c.getContext('2d');
  const rand = seededRand(track.id === 'montagne' ? 55 : track.id === 'tokyo' ? 88 : 22);

  ctx.fillStyle = track.groundColor;
  ctx.fillRect(0, 0, 512, 512);

  // Organic patches
  for (let i = 0; i < 240; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 14 + rand() * 48;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const col = i % 3 === 0 ? track.sandColor : track.groundColor2;
    g.addColorStop(0, col + (track.isNight ? '44' : '66'));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine noise grain
  for (let i = 0; i < 12000; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(rand() * 512, rand() * 512, 2, 2);
  }

  // Subtle city grid lines on Tokyo night terrain
  if (track.isNight) {
    ctx.strokeStyle = 'rgba(80, 120, 220, 0.12)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 512); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(512, i); ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(20, 20);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCheckerTexture() {
  const c = createCanvas(512, 128);
  const ctx = c.getContext('2d');
  const cols = 16;
  const rows = 4;
  const cw = c.width / cols;
  const ch = c.height / rows;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f8fafc' : '#111827';
      ctx.fillRect(x * cw, y * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createBarrierTexture(colorA, colorB) {
  const c = createCanvas(256, 64);
  const ctx = c.getContext('2d');
  const count = 4;
  const sw = 256 / count;
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = i % 2 === 0 ? colorA : colorB;
    ctx.fillRect(i * sw, 0, sw, 64);
  }
  // Metallic horizontal bevel lines
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(0, 14, 256, 5);
  ctx.fillRect(0, 44, 256, 5);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(0, 19, 256, 3);
  ctx.fillRect(0, 49, 256, 3);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const SPONSOR_BRANDS = [
  { text: 'APEX GP', bg: '#0f172a', fg: '#f8fafc', accent: '#ef4444' },
  { text: 'VELOCE', bg: '#dc2626', fg: '#ffffff', accent: '#fde047' },
  { text: 'NITRO X', bg: '#0369a1', fg: '#e0f2fe', accent: '#38bdf8' },
  { text: 'TURBO 99', bg: '#111827', fg: '#facc15', accent: '#f97316' },
  { text: 'SOLARIS', bg: '#f8fafc', fg: '#0f172a', accent: '#0284c7' },
  { text: 'KINETIC', bg: '#4c1d95', fg: '#f5f3ff', accent: '#f472b6' },
];

export function createBillboardTexture(idx, isNight = false) {
  const b = SPONSOR_BRANDS[idx % SPONSOR_BRANDS.length];
  const c = createCanvas(512, 160);
  const ctx = c.getContext('2d');
  ctx.fillStyle = b.bg;
  ctx.fillRect(0, 0, 512, 160);
  // Diagonal racing stripe
  ctx.fillStyle = b.accent;
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(110, 0); ctx.lineTo(42, 160); ctx.lineTo(0, 160);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(0, 144, 512, 16);
  // Border
  ctx.strokeStyle = isNight ? b.accent : 'rgba(255,255,255,0.28)';
  ctx.lineWidth = isNight ? 10 : 6;
  ctx.strokeRect(4, 4, 504, 152);
  // Brand text
  ctx.fillStyle = b.fg;
  ctx.font = 'italic 900 72px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(b.text, 286, 78);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createGantryBannerTexture(text = 'APEX GRAND PRIX') {
  const c = createCanvas(1024, 192);
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(0.5, '#1e293b');
  grad.addColorStop(1, '#0f172a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 192);

  // Checkered accents on sides
  const sq = 24;
  for (let side = 0; side < 2; side++) {
    const sx = side === 0 ? 0 : 1024 - sq * 4;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 4; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#f8fafc' : '#e11d48';
        ctx.fillRect(sx + x * sq, y * sq, sq, sq);
      }
    }
  }
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(0, 0, 1024, 8);
  ctx.fillRect(0, 184, 1024, 8);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'italic 900 76px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, 98);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createRadialGlowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = createCanvas(128, 128);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, inner.replace(/[\d.]+\)$/, '0.45)'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCarShadowTexture() {
  const c = createCanvas(128, 256);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 128, 16, 64, 128, 60);
  g.addColorStop(0, 'rgba(0,0,0,0.68)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.38)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save();
  ctx.scale(1, 2);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(64, 64, 60, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  return new THREE.CanvasTexture(c);
}

export function createSkyDomeTexture(topHex, midHex, horizonHex, isNight = false) {
  const c = createCanvas(64, 512);
  const ctx = c.getContext('2d');
  const toCss = (h) => '#' + h.toString(16).padStart(6, '0');
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, toCss(topHex));
  grad.addColorStop(0.36, toCss(midHex));
  grad.addColorStop(0.52, toCss(horizonHex));
  grad.addColorStop(0.68, toCss(horizonHex));
  grad.addColorStop(1.0, toCss(isNight ? 0x060812 : midHex));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 512);

  if (isNight) {
    const rand = seededRand(777);
    for (let i = 0; i < 65; i++) {
      const x = rand() * 64;
      const y = rand() * 210;
      const a = 0.35 + rand() * 0.65;
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fillRect(x, y, 1.2, 1.2);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWaterNormalTexture() {
  const c = createCanvas(256, 256);
  const ctx = c.getContext('2d');
  const rand = seededRand(303);
  ctx.fillStyle = '#0f8fa8';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 90; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const w = 18 + rand() * 44;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.14)' : 'rgba(0,40,65,0.16)';
    ctx.fillRect(x, y, w, 2 + rand() * 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 36);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createHeadlightPoolTexture() {
  const c = createCanvas(256, 256);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 220, 8, 128, 130, 130);
  g.addColorStop(0.0, 'rgba(235, 248, 255, 0.72)');
  g.addColorStop(0.35, 'rgba(200, 232, 255, 0.34)');
  g.addColorStop(0.75, 'rgba(160, 210, 255, 0.08)');
  g.addColorStop(1.0, 'rgba(160, 210, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(96, 245);
  ctx.lineTo(16, 14);
  ctx.lineTo(240, 14);
  ctx.lineTo(160, 245);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createChevronTexture(bg = '#111827', fg = '#facc15', dir = 1) {
  const c = createCanvas(128, 128);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 22;
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  if (dir >= 0) {
    ctx.moveTo(34, 22);
    ctx.lineTo(90, 64);
    ctx.lineTo(34, 106);
  } else {
    ctx.moveTo(94, 22);
    ctx.lineTo(38, 64);
    ctx.lineTo(94, 106);
  }
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createBuildingFacadeTexture(baseHex, litColor = '#ffe9a6') {
  const c = createCanvas(128, 256);
  const ctx = c.getContext('2d');
  const rand = seededRand(baseHex.length * 17 + litColor.charCodeAt(1));
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 128, 256);
  const cols = 6;
  const rows = 14;
  const ww = 12;
  const wh = 10;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      if (rand() > 0.36) {
        ctx.fillStyle = rand() > 0.25 ? litColor : '#67e8f9';
        ctx.globalAlpha = 0.55 + rand() * 0.45;
        ctx.fillRect(10 + col * 19, 10 + r * 17, ww, wh);
      }
    }
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
