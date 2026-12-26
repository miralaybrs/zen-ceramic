import * as THREE from 'three';

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, ctx: canvas.getContext('2d') };
}

function toTexture(canvas, isSRGB = false, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isSRGB) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Brushed aluminum wheel-head top with concentric lathe lines,
 * subtle centering rings, and faint wet clay slip marks.
 */
export function createWheelTopTextures() {
  const size = 1024;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size / 2;

  const albedo = createCanvas(size, size);
  const rough = createCanvas(size, size);
  const bump = createCanvas(size, size);

  // Base metallic gradient (rich brushed aluminum midtones)
  const baseGrad = albedo.ctx.createRadialGradient(cx, cy, 10, cx, cy, maxR);
  baseGrad.addColorStop(0, '#b8bec4');
  baseGrad.addColorStop(0.55, '#aeb5bc');
  baseGrad.addColorStop(0.92, '#9fa6ae');
  baseGrad.addColorStop(1, '#9098a0');
  albedo.ctx.fillStyle = baseGrad;
  albedo.ctx.fillRect(0, 0, size, size);

  rough.ctx.fillStyle = '#4c4c4c';
  rough.ctx.fillRect(0, 0, size, size);

  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, size, size);

  // Anisotropic radial sheen wedges (gives authentic turned-metal specular)
  for (let i = 0; i < 96; i++) {
    const a0 = (i / 96) * Math.PI * 2;
    const a1 = ((i + 1) / 96) * Math.PI * 2;
    const v = Math.sin(a0 * 2 + 0.5) * 0.5 + 0.5;
    const lum = Math.round(140 + v * 95);
    albedo.ctx.beginPath();
    albedo.ctx.moveTo(cx, cy);
    albedo.ctx.arc(cx, cy, maxR, a0, a1);
    albedo.ctx.closePath();
    albedo.ctx.fillStyle = `rgba(${lum}, ${lum + 2}, ${lum + 5}, 0.24)`;
    albedo.ctx.fill();

    const rLum = Math.round(52 + (1 - v) * 64);
    rough.ctx.beginPath();
    rough.ctx.moveTo(cx, cy);
    rough.ctx.arc(cx, cy, maxR, a0, a1);
    rough.ctx.closePath();
    rough.ctx.fillStyle = `rgba(${rLum}, ${rLum}, ${rLum}, 0.28)`;
    rough.ctx.fill();
  }

  // Fine concentric brushed lathe lines
  for (let r = 8; r < maxR; r += 1.4) {
    const n = Math.sin(r * 0.73) * 0.5 + Math.cos(r * 1.91) * 0.5;
    const alpha = 0.04 + Math.abs(n) * 0.08;
    albedo.ctx.beginPath();
    albedo.ctx.arc(cx, cy, r, 0, Math.PI * 2);
    albedo.ctx.strokeStyle = n > 0 ? `rgba(255,255,255,${alpha})` : `rgba(70,75,80,${alpha})`;
    albedo.ctx.lineWidth = 1.1;
    albedo.ctx.stroke();

    const bVal = Math.round(128 + n * 28);
    bump.ctx.beginPath();
    bump.ctx.arc(cx, cy, r, 0, Math.PI * 2);
    bump.ctx.strokeStyle = `rgb(${bVal},${bVal},${bVal})`;
    bump.ctx.lineWidth = 1.2;
    bump.ctx.stroke();
  }

  // Machined centering grooves (concentric rings)
  const grooves = [0.28, 0.44, 0.60, 0.76, 0.90];
  for (const frac of grooves) {
    const r = maxR * frac;

    albedo.ctx.beginPath();
    albedo.ctx.arc(cx, cy, r, 0, Math.PI * 2);
    albedo.ctx.strokeStyle = 'rgba(72, 76, 80, 0.48)';
    albedo.ctx.lineWidth = 3.2;
    albedo.ctx.stroke();

    albedo.ctx.beginPath();
    albedo.ctx.arc(cx, cy, r + 2.2, 0, Math.PI * 2);
    albedo.ctx.strokeStyle = 'rgba(245, 248, 250, 0.35)';
    albedo.ctx.lineWidth = 1.6;
    albedo.ctx.stroke();

    bump.ctx.beginPath();
    bump.ctx.arc(cx, cy, r, 0, Math.PI * 2);
    bump.ctx.strokeStyle = '#202020';
    bump.ctx.lineWidth = 3.5;
    bump.ctx.stroke();

    rough.ctx.beginPath();
    rough.ctx.arc(cx, cy, r, 0, Math.PI * 2);
    rough.ctx.strokeStyle = '#a8a8a8';
    rough.ctx.lineWidth = 3.5;
    rough.ctx.stroke();
  }

  // Subtle organic water/clay slip streaks so rotation speed & direction are unmistakably visible
  for (let i = 0; i < 26; i++) {
    const startAngle = (i * 1.13) % (Math.PI * 2);
    const arcLen = 0.35 + (i % 5) * 0.24;
    const r = maxR * (0.26 + ((i * 0.14) % 0.66));
    albedo.ctx.beginPath();
    albedo.ctx.arc(cx, cy, r, startAngle, startAngle + arcLen);
    albedo.ctx.strokeStyle =
      i % 2 === 0 ? 'rgba(148, 136, 120, 0.24)' : 'rgba(235, 238, 240, 0.18)';
    albedo.ctx.lineWidth = 7 + (i % 4) * 3.5;
    albedo.ctx.stroke();

    rough.ctx.beginPath();
    rough.ctx.arc(cx, cy, r, startAngle, startAngle + arcLen);
    rough.ctx.strokeStyle = 'rgba(155, 155, 155, 0.34)';
    rough.ctx.lineWidth = 7 + (i % 4) * 3.5;
    rough.ctx.stroke();
  }

  // Two authentic machined bat-pin sockets on opposite sides of the wheel head
  // (helps visually track rotation cleanly, just like a real pottery wheel)
  for (const angle of [0.35, 0.35 + Math.PI]) {
    const px = cx + Math.cos(angle) * (maxR * 0.79);
    const py = cy + Math.sin(angle) * (maxR * 0.79);

    albedo.ctx.beginPath();
    albedo.ctx.arc(px, py, 10, 0, Math.PI * 2);
    albedo.ctx.fillStyle = '#383d42';
    albedo.ctx.fill();
    albedo.ctx.lineWidth = 2;
    albedo.ctx.strokeStyle = 'rgba(240, 244, 248, 0.55)';
    albedo.ctx.stroke();

    bump.ctx.beginPath();
    bump.ctx.arc(px, py, 10, 0, Math.PI * 2);
    bump.ctx.fillStyle = '#101010';
    bump.ctx.fill();

    rough.ctx.beginPath();
    rough.ctx.arc(px, py, 10, 0, Math.PI * 2);
    rough.ctx.fillStyle = '#d0d0d0';
    rough.ctx.fill();
  }

  return {
    map: toTexture(albedo.canvas, true),
    roughnessMap: toTexture(rough.canvas, false),
    bumpMap: toTexture(bump.canvas, false)
  };
}

/**
 * Horizontal brushed metal texture for the outer rim of the wheel head.
 */
export function createWheelRimTextures() {
  const w = 1024;
  const h = 256;
  const albedo = createCanvas(w, h);
  const rough = createCanvas(w, h);
  const bump = createCanvas(w, h);

  const grad = albedo.ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#d6dade');
  grad.addColorStop(0.18, '#bfc5cb');
  grad.addColorStop(0.55, '#aeb4ba');
  grad.addColorStop(0.88, '#959ca3');
  grad.addColorStop(1, '#7f868d');
  albedo.ctx.fillStyle = grad;
  albedo.ctx.fillRect(0, 0, w, h);

  rough.ctx.fillStyle = '#585858';
  rough.ctx.fillRect(0, 0, w, h);

  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y += 2) {
    const n = Math.sin(y * 0.6) * 0.5 + Math.cos(y * 1.7) * 0.5;
    albedo.ctx.fillStyle =
      n > 0 ? `rgba(255,255,255,${0.05 + n * 0.05})` : `rgba(50,55,60,${0.05 - n * 0.05})`;
    albedo.ctx.fillRect(0, y, w, 1.5);

    const b = Math.round(128 + n * 24);
    bump.ctx.fillStyle = `rgb(${b},${b},${b})`;
    bump.ctx.fillRect(0, y, w, 1.5);
  }

  // Subtle vertical wear bands around circumference so spinning rim is subtly visible
  for (let i = 0; i < 24; i++) {
    const x = (i / 24) * w;
    const width = 14 + (i % 3) * 10;
    albedo.ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(60,64,68,0.04)';
    albedo.ctx.fillRect(x, 0, width, h);
  }

  return {
    map: toTexture(albedo.canvas, true),
    roughnessMap: toTexture(rough.canvas, false),
    bumpMap: toTexture(bump.canvas, false)
  };
}

/**
 * Dark navy painted cast-metal texture for the wheel base (ayak).
 */
export function createBaseMetalTextures() {
  const size = 512;
  const albedo = createCanvas(size, size);
  const rough = createCanvas(size, size);
  const bump = createCanvas(size, size);

  const grad = albedo.ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#1e3a56');
  grad.addColorStop(0.5, '#173049');
  grad.addColorStop(1, '#102336');
  albedo.ctx.fillStyle = grad;
  albedo.ctx.fillRect(0, 0, size, size);

  rough.ctx.fillStyle = '#7c7c7c';
  rough.ctx.fillRect(0, 0, size, size);

  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, size, size);

  // Subtle cast-iron pebble grain & studio wear
  for (let i = 0; i < 4000; i++) {
    const x = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const y = (Math.sin(i * 78.233) * 43758.5453) % 1;
    const px = Math.abs(x) * size;
    const py = Math.abs(y) * size;
    const light = i % 2 === 0;
    albedo.ctx.fillStyle = light ? 'rgba(130, 155, 178, 0.06)' : 'rgba(8, 16, 26, 0.08)';
    albedo.ctx.fillRect(px, py, 2, 2);

    const b = light ? 142 : 114;
    bump.ctx.fillStyle = `rgb(${b},${b},${b})`;
    bump.ctx.fillRect(px, py, 2, 2);
  }

  // Light dried clay dust specks near bottom edge
  for (let i = 0; i < 30; i++) {
    const px = ((i * 73) % size);
    const py = size * (0.72 + ((i * 0.07) % 0.25));
    albedo.ctx.fillStyle = 'rgba(182, 168, 148, 0.14)';
    albedo.ctx.beginPath();
    albedo.ctx.ellipse(px, py, 12 + (i % 8), 3, 0, 0, Math.PI * 2);
    albedo.ctx.fill();
  }

  return {
    map: toTexture(albedo.canvas, true),
    roughnessMap: toTexture(rough.canvas, false),
    bumpMap: toTexture(bump.canvas, false)
  };
}

/**
 * Weathered natural wood workshop table texture (masa).
 */
export function createWoodTableTextures() {
  const w = 1024;
  const h = 1024;
  const albedo = createCanvas(w, h);
  const rough = createCanvas(w, h);
  const bump = createCanvas(w, h);

  // Warm weathered workshop wood base (matching Image 2 workbench)
  albedo.ctx.fillStyle = '#9c7858';
  albedo.ctx.fillRect(0, 0, w, h);

  rough.ctx.fillStyle = '#cccbc9';
  rough.ctx.fillRect(0, 0, w, h);

  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, w, h);

  // Plank variations (5 horizontal weathered planks)
  const planks = 5;
  const plankH = h / planks;
  const plankTints = ['#9e7b5b', '#916e4e', '#a58262', '#8c694a', '#997656'];

  for (let p = 0; p < planks; p++) {
    const y0 = p * plankH;
    albedo.ctx.fillStyle = plankTints[p % plankTints.length];
    albedo.ctx.fillRect(0, y0, w, plankH);

    // Rich wood grain fibers along X
    for (let g = 0; g < 180; g++) {
      const gy = y0 + (g / 180) * plankH;
      const wave = Math.sin(g * 0.22 + p * 2.1) * 5;
      albedo.ctx.beginPath();
      albedo.ctx.moveTo(0, gy);
      for (let x = 0; x <= w; x += 48) {
        const dy = Math.sin(x * 0.009 + g * 0.14 + p) * 3.5 + wave * 0.35;
        albedo.ctx.lineTo(x, gy + dy);
      }
      const dark = g % 3 !== 0;
      albedo.ctx.strokeStyle = dark
        ? 'rgba(64, 42, 24, 0.24)'
        : 'rgba(204, 178, 148, 0.16)';
      albedo.ctx.lineWidth = 1.4 + (g % 2) * 0.9;
      albedo.ctx.stroke();

      bump.ctx.beginPath();
      bump.ctx.moveTo(0, gy);
      for (let x = 0; x <= w; x += 48) {
        const dy = Math.sin(x * 0.009 + g * 0.14 + p) * 3.5 + wave * 0.35;
        bump.ctx.lineTo(x, gy + dy);
      }
      bump.ctx.strokeStyle = dark ? 'rgba(82,82,82,0.45)' : 'rgba(166,166,166,0.3)';
      bump.ctx.lineWidth = 1.6;
      bump.ctx.stroke();
    }

    // Plank seam line
    if (p > 0) {
      albedo.ctx.fillStyle = 'rgba(42, 26, 14, 0.65)';
      albedo.ctx.fillRect(0, y0 - 1.5, w, 3);
      bump.ctx.fillStyle = '#1c1c1c';
      bump.ctx.fillRect(0, y0 - 2, w, 4);
      rough.ctx.fillStyle = '#f0f0f0';
      rough.ctx.fillRect(0, y0 - 2, w, 4);
    }
  }

  // Subtle dried clay dust & water marks around workshop table
  for (let i = 0; i < 45; i++) {
    const px = ((i * 197) % w);
    const py = ((i * 131) % h);
    const rx = 20 + (i % 5) * 14;
    const ry = 8 + (i % 4) * 5;
    albedo.ctx.fillStyle =
      i % 3 === 0 ? 'rgba(214, 204, 190, 0.12)' : 'rgba(110, 84, 62, 0.10)';
    albedo.ctx.beginPath();
    albedo.ctx.ellipse(px, py, rx, ry, (i % 7) * 0.1, 0, Math.PI * 2);
    albedo.ctx.fill();
  }

  return {
    map: toTexture(albedo.canvas, true, 1.4, 1.0),
    roughnessMap: toTexture(rough.canvas, false, 1.4, 1.0),
    bumpMap: toTexture(bump.canvas, false, 1.4, 1.0)
  };
}

/**
 * Wet stoneware clay texture with horizontal finger-throwing grooves,
 * slip sheen variations, and fine natural mineral speckles.
 */
export function createClayTextures() {
  const w = 1024;
  const h = 1024;
  const albedo = createCanvas(w, h);
  const rough = createCanvas(w, h);
  const bump = createCanvas(w, h);

  // Earthy raw stoneware clay tone (richer, natural damp potter's clay)
  const baseGrad = albedo.ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0, '#9f8b76');
  baseGrad.addColorStop(0.45, '#95816c');
  baseGrad.addColorStop(0.82, '#88745f');
  baseGrad.addColorStop(1, '#75624f');
  albedo.ctx.fillStyle = baseGrad;
  albedo.ctx.fillRect(0, 0, w, h);

  // Effective damp-clay roughness (~0.62 = 158/255): soft earthy satin, never plastic/glazed
  rough.ctx.fillStyle = '#a2a2a2';
  rough.ctx.fillRect(0, 0, w, h);

  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, w, h);

  // Organic damp/dry mottled clay patches (wrapped horizontally for seamless U=0/U=1 tiling)
  for (let i = 0; i < 65; i++) {
    const px = ((i * 173) % w);
    const py = ((i * 97) % h);
    const rx = 55 + (i % 5) * 32;
    const ry = 18 + (i % 4) * 14;
    const damp = i % 2 === 0;

    albedo.ctx.fillStyle = damp
      ? 'rgba(78, 63, 49, 0.08)'
      : 'rgba(182, 164, 144, 0.07)';
    rough.ctx.fillStyle = damp
      ? 'rgba(132, 132, 132, 0.35)'
      : 'rgba(196, 196, 196, 0.35)';

    for (const ox of [0, -w, w]) {
      albedo.ctx.beginPath();
      albedo.ctx.ellipse(px + ox, py, rx, ry, 0, 0, Math.PI * 2);
      albedo.ctx.fill();

      rough.ctx.beginPath();
      rough.ctx.ellipse(px + ox, py, rx, ry, 0, 0, Math.PI * 2);
      rough.ctx.fill();
    }
  }

  // Fine horizontal finger-throwing grooves & tactile hand-pulled ridges
  for (let y = 0; y < h; y += 1) {
    const t = y / h;
    const wave1 = Math.sin(t * Math.PI * 110) * 0.44;
    const wave2 = Math.sin(t * Math.PI * 270 + 1.7) * 0.34;
    const wave3 = Math.sin(t * Math.PI * 620 + 0.5) * 0.22;
    const ridge = wave1 + wave2 + wave3;

    if (ridge > 0) {
      albedo.ctx.fillStyle = `rgba(218, 202, 184, ${0.016 + ridge * 0.022})`;
    } else {
      albedo.ctx.fillStyle = `rgba(56, 44, 34, ${0.022 + Math.abs(ridge) * 0.032})`;
    }
    albedo.ctx.fillRect(0, y, w, 1);

    // Tactile throwing ridges in bump map
    const bVal = Math.round(Math.max(18, Math.min(238, 128 + ridge * 74)));
    bump.ctx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    bump.ctx.fillRect(0, y, w, 1);

    // Subtle roughness variation between damp grooves (0.54) and matte crests (0.74)
    const rVal = Math.round(Math.max(134, Math.min(198, 162 - ridge * 24)));
    rough.ctx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
    rough.ctx.fillRect(0, y, w, 1);
  }

  // Horizontal wet-slip finger streaks around circumference (organic & helps show wheel rotation)
  for (let i = 0; i < 60; i++) {
    const sy = ((i * 83) % h);
    const sx = ((i * 197) % w);
    const sw = 110 + (i % 7) * 68;
    const sh = 4 + (i % 4) * 3;
    const wet = i % 2 === 0;

    albedo.ctx.fillStyle = wet ? 'rgba(186, 170, 152, 0.07)' : 'rgba(68, 55, 43, 0.07)';
    albedo.ctx.fillRect(sx, sy, sw, sh);
    if (sx + sw > w) {
      albedo.ctx.fillRect(0, sy, sx + sw - w, sh);
    }

    rough.ctx.fillStyle = wet ? 'rgba(128, 128, 128, 0.32)' : 'rgba(198, 198, 198, 0.28)';
    rough.ctx.fillRect(sx, sy, sw, sh);
  }

  // Natural stoneware grog, fine sand & mineral grain speckles
  for (let i = 0; i < 6500; i++) {
    const px = Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1) * w;
    const py = Math.abs((Math.sin(i * 78.233) * 43758.5453) % 1) * h;
    const dark = i % 3 !== 0;
    albedo.ctx.fillStyle = dark ? 'rgba(54, 42, 32, 0.22)' : 'rgba(218, 204, 186, 0.14)';
    albedo.ctx.fillRect(px, py, 1.6, 1.6);

    const bGrain = dark ? 98 : 158;
    bump.ctx.fillStyle = `rgb(${bGrain},${bGrain},${bGrain})`;
    bump.ctx.fillRect(px, py, 1.5, 1.5);
  }

  return {
    map: toTexture(albedo.canvas, true, 1, 1),
    roughnessMap: toTexture(rough.canvas, false, 1, 1),
    bumpMap: toTexture(bump.canvas, false, 1, 1)
  };
}
