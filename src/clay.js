import * as THREE from 'three';
import { createClayTextures } from './textures.js';

export const CLAY_PROFILE_COUNT = 56; // Smooth vertical profile optimized for locked 60 FPS mobile
export const CLAY_RADIAL_SEGMENTS = 88; // Silky circular silhouette with ~48% less GPU shadow/fragment cost
export const CLAY_DEFAULT_HEIGHT = 2.2;
export const CLAY_MIN_HEIGHT = 0.36;
export const CLAY_MAX_HEIGHT = 3.25;
export const CLAY_MIN_RADIUS = 0.3;
export const CLAY_MAX_RADIUS = 2.02;
export const CLAY_WALL_THICKNESS = 0.12;
export const CLAY_FLOOR_THICKNESS = 0.16;
export const CLAY_MIN_MOISTURE = 0.04; // Below this threshold clay is dry and cannot be shaped

// Authentic potter's clay lump presets (different mass, limits, and centered initial silhouettes)
export const CLAY_PRESETS = {
  S: {
    label: 'Küçük',
    height: 1.25,
    minHeight: 0.28,
    maxHeight: 2.05,
    minRadius: 0.24,
    maxRadius: 1.48,
    wallThickness: 0.095,
    floorThickness: 0.12
  },
  M: {
    label: 'Orta',
    height: 2.15,
    minHeight: 0.36,
    maxHeight: 3.05,
    minRadius: 0.28,
    maxRadius: 1.88,
    wallThickness: 0.12,
    floorThickness: 0.16
  },
  L: {
    label: 'Büyük',
    height: 2.6,
    minHeight: 0.44,
    maxHeight: 3.55,
    minRadius: 0.34,
    maxRadius: 2.06,
    wallThickness: 0.145,
    floorThickness: 0.19
  }
};

// 5 real studio clay textures (malzeme/clay_01..05.webp) with calibrated wet/dry tint multipliers
export const CLAY_TYPES = {
  clay_01: {
    name: 'Krem',
    texture: 'assets/clay_01.webp',
    wetTint: 0xd0c6b8,
    dryTint: 0xfaf5ee
  },
  clay_02: {
    name: 'Doğal',
    texture: 'assets/clay_02.webp',
    wetTint: 0xc2b8ae,
    dryTint: 0xf0eae2
  },
  clay_03: {
    name: 'Terakota',
    texture: 'assets/clay_03.webp',
    wetTint: 0xc8a492,
    dryTint: 0xf7e3d8
  },
  clay_04: {
    name: 'Toprak',
    texture: 'assets/clay_04.webp',
    wetTint: 0xc0a896,
    dryTint: 0xeddccf
  },
  clay_05: {
    name: 'Siyah',
    texture: 'assets/clay_05.webp',
    wetTint: 0xa4a4a4,
    dryTint: 0xdcdcdc
  }
};

const RIM_ARC_STEPS = 7;
const INNER_WALL_SAMPLES = 54;

export class ClayPot {
  constructor(initialSize = 'M', initialClayType = 'clay_02') {
    this.profileCount = CLAY_PROFILE_COUNT;
    this.radialSegments = CLAY_RADIAL_SEGMENTS;
    this.sizeKey = CLAY_PRESETS[initialSize] ? initialSize : 'M';
    this.clayTypeKey = CLAY_TYPES[initialClayType] ? initialClayType : 'clay_02';
    this._textureCache = new Map();
    this._loader = new THREE.TextureLoader();
    this._applyPresetLimits(this.sizeKey);

    // 72 outer radius samples from y = 0 (index 0) to y = height (index 71)
    this.radii = new Float32Array(this.profileCount);
    this._tempRadii = new Float32Array(this.profileCount);
    this._morphTargetRadii = new Float32Array(this.profileCount);
    this._morphTargetHeight = this.height;
    this._morphActive = false;
    this.openProgress = 0; // 0 = solid centered clay lump, 1 = fully opened hollow vessel
    this._initDefaultProfile();
    this._morphTargetRadii.set(this.radii);
    this._morphTargetHeight = this.height;
    this.targetVolumeMetric = this._computeVolumeMetric();

    // Reusable cross-section point & analytical 2D normal buffers (zero GC allocations!)
    this._crossSectionCount =
      2 + this.profileCount + RIM_ARC_STEPS + INNER_WALL_SAMPLES + 3;
    this._pts = Array.from(
      { length: this._crossSectionCount },
      () => new THREE.Vector2()
    );
    this._normR = new Float32Array(this._crossSectionCount);
    this._normY = new Float32Array(this._crossSectionCount);
    this._ao = new Float32Array(this._crossSectionCount);
    this._dirty = false;
    this._fillCrossSectionPoints();

    // Precompute sin/cos table for 96 radial segments
    this._sinPhi = new Float32Array(this.radialSegments + 1);
    this._cosPhi = new Float32Array(this.radialSegments + 1);
    for (let j = 0; j <= this.radialSegments; j++) {
      const phi = (j / this.radialSegments) * Math.PI * 2;
      this._sinPhi[j] = Math.sin(phi);
      this._cosPhi[j] = Math.cos(phi);
    }

    this._wetColor = new THREE.Color();
    this._dryColor = new THREE.Color();
    this._targetWetColor = new THREE.Color();
    this._targetDryColor = new THREE.Color();
    this._firedColor = new THREE.Color();
    this._colorMorphActive = false;
    this._prevClayImage = null;
    this._texCrossfade = 1; // 0..1 smooth texture crossfade during clay selection
    this.moisture = 1.0;
    this.firedProgress = 0; // 0 = raw clay, 1 = 1050°C bisque-fired ceramic
    this.glazeMode = 'matte'; // 'matte' | 'gloss'
    this.hasPaint = false;

    this._undoStack = [];
    this._paintUndoStack = [];
    this.stampInfo = null; // { text: 'ZEN', style: 'seal' | 'zen' | 'stamp' }

    // Offscreen paint + composite canvases for 60fps ceramic glaze painting
    this._paintSize = 512;
    this._paintCanvas = document.createElement('canvas');
    this._paintCanvas.width = this._paintSize;
    this._paintCanvas.height = this._paintSize;
    this._paintCtx = this._paintCanvas.getContext('2d');
    this._previewPaint = null; // Live ghost stamp preview while aiming { worldY, colorHex, pattern, sizeScale }

    this._compCanvas = document.createElement('canvas');
    this._compCanvas.width = this._paintSize;
    this._compCanvas.height = this._paintSize;
    this._compCtx = this._compCanvas.getContext('2d');
    this._compTex = new THREE.CanvasTexture(this._compCanvas);
    this._compTex.colorSpace = THREE.SRGBColorSpace;
    this._compTex.wrapS = THREE.RepeatWrapping;
    this._compTex.wrapT = THREE.ClampToEdgeWrapping;
    this._compTex.anisotropy = 8;
    this._baseClayImage = null;
    this._glazeRoughnessMap = this._createGlazeRoughnessMap();

    // MeshPhysicalMaterial: clearcoat models the real thin water/slip film on top of earthy clay!
    this.material = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      bumpScale: 0.042,
      roughness: 0.38,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.35,
      vertexColors: true
    });
    this.setClayType(this.clayTypeKey);

    this.geometry = new THREE.LatheGeometry(this._pts, this.radialSegments);
    const vertCount = this.geometry.attributes.position.count;
    const colorAttr = new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3);
    colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('color', colorAttr);
    this.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
    this.geometry.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    this.updateGeometry();

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'clay-pot';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;

    // Dedicated planar-UV circular underside cap so the clay texture renders naturally (zero radial UV streaks!)
    const capGeo = new THREE.CircleGeometry(1, 64);
    capGeo.rotateX(Math.PI / 2);
    this.bottomCapMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.0,
      bumpScale: 0.032,
      envMapIntensity: 0.45
    });
    this.bottomCapMesh = new THREE.Mesh(capGeo, this.bottomCapMat);
    this.bottomCapMesh.position.y = -0.004;
    this.bottomCapMesh.receiveShadow = true;
    this.mesh.add(this.bottomCapMesh);
    this._syncBottomCap();

    // Artist's Maker's Mark stamp disc flush on the ceramic underside (visible when flipping/peeking underneath!)
    const stampGeo = new THREE.CircleGeometry(0.58, 48);
    // Rotate +90° on X so normal faces -Y; when tilted -90° on X toward camera, text reads 100% upright!
    stampGeo.rotateX(Math.PI / 2);
    this.stampMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.stampMesh = new THREE.Mesh(stampGeo, this.stampMat);
    this.stampMesh.position.y = -0.011;
    this.stampMesh.visible = false;
    this.mesh.add(this.stampMesh);
  }

  /**
   * Saves a lightweight sculpting undo snapshot (up to 15 steps).
   */
  pushUndo() {
    this._undoStack.push({
      height: this.height,
      openProgress: this.openProgress,
      radii: new Float32Array(this.radii)
    });
    if (this._undoStack.length > 15) this._undoStack.shift();
  }

  undo() {
    const snap = this._undoStack.pop();
    if (!snap) return false;
    this.height = snap.height;
    this.openProgress = snap.openProgress;
    this.radii.set(snap.radii);
    this.targetVolumeMetric = this._computeVolumeMetric();
    this.markDirty();
    return true;
  }

  pushPaintUndo() {
    const s = this._paintSize;
    this._paintUndoStack.push({
      hasPaint: this.hasPaint,
      imageData: this._paintCtx.getImageData(0, 0, s, s)
    });
    if (this._paintUndoStack.length > 12) this._paintUndoStack.shift();
  }

  undoPaint() {
    const snap = this._paintUndoStack.pop();
    if (!snap) return false;
    this._previewPaint = null;
    this._paintCtx.putImageData(snap.imageData, 0, 0);
    this.hasPaint = snap.hasPaint;
    this._refreshCompositeTexture();
    this._applyFiredFinish();
    return true;
  }

  /**
   * Impresses an artisan maker's mark onto the bottom underside of the ceramic piece.
   */
  applyBottomStamp(text = 'ZEN', style = 'seal') {
    const clean = (text || 'ZEN').trim().toUpperCase().slice(0, 6) || 'ZEN';
    this.stampInfo = { text: clean, style };

    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;

    ctx.clearRect(0, 0, size, size);

    // High-contrast artisan stamp with subtle embossed kiln highlight + deep recessed ink
    const isDarkClay =
      this.clayTypeKey === 'clay_05' ||
      this.clayTypeKey === 'clay_04' ||
      this.clayTypeKey === 'clay_03';
    const ink = isDarkClay ? 'rgba(255, 228, 178, 0.96)' : 'rgba(42, 22, 10, 0.92)';
    const rimShadow = isDarkClay ? 'rgba(24, 12, 4, 0.55)' : 'rgba(255, 244, 224, 0.45)';
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.shadowColor = rimShadow;
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1.5;
    ctx.lineWidth = 7;

    if (style === 'zen') {
      // Open Zen brushstroke enso circle
      ctx.beginPath();
      ctx.arc(cx, cy, 86, 0.35, Math.PI * 2 - 0.15);
      ctx.lineCap = 'round';
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 72, 0, Math.PI * 2);
      ctx.lineWidth = 2.5;
      ctx.stroke();
    } else if (style === 'square') {
      // Traditional square ceramic hanko/chop seal
      const box = 148;
      ctx.lineWidth = 8;
      ctx.strokeRect(cx - box / 2, cy - box / 2, box, box);
      ctx.lineWidth = 2.5;
      ctx.strokeRect(cx - box / 2 + 11, cy - box / 2 + 11, box - 22, box - 22);
    } else {
      // Classic double-ring potter's medallion seal
      ctx.beginPath();
      ctx.arc(cx, cy, 90, 0, Math.PI * 2);
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 76, 0, Math.PI * 2);
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Crisp embossed artist initials / signature
    const fontSize = clean.length <= 3 ? 52 : clean.length <= 4 ? 42 : 34;
    ctx.font = `700 ${fontSize}px "Fuzzy Bubbles", Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(clean, cx, cy + 3);

    // Tiny subtle year/atelier dot accent
    ctx.beginPath();
    ctx.arc(cx, cy + 46, 3.5, 0, Math.PI * 2);
    ctx.fill();

    if (this.stampMat.map) this.stampMat.map.dispose();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.stampMat.map = tex;
    this.stampMat.needsUpdate = true;

    const footScale = Math.max(0.45, Math.min(1.25, this.radii[0] * 0.92));
    this.stampMesh.scale.set(footScale, 1, footScale);
    this.stampMesh.visible = true;
  }

  clearBottomStamp() {
    this.stampInfo = null;
    if (this.stampMesh) this.stampMesh.visible = false;
  }

  _syncBottomCap() {
    if (!this.bottomCapMesh || !this.bottomCapMat) return;
    const r = Math.max(0.08, this.radii[0] - 0.008);
    this.bottomCapMesh.scale.set(r, 1, r);
    const cached = this._textureCache.get(this.clayTypeKey);
    if (cached) {
      if (this.bottomCapMat.map !== cached.map) {
        this.bottomCapMat.map = cached.map;
        this.bottomCapMat.bumpMap = cached.map;
        this.bottomCapMat.needsUpdate = true;
      }
    }
    // Authentic unglazed bisque foot when fired, or matching raw clay color
    if (this.firedProgress > 0.5) {
      this.bottomCapMat.color.copy(this._firedColor);
      this.bottomCapMat.roughness = 0.86;
    } else {
      this.bottomCapMat.color.copy(this.material.color);
      this.bottomCapMat.roughness = 0.78;
    }
  }

  _applyPresetLimits(sizeKey) {
    const p = CLAY_PRESETS[sizeKey] || CLAY_PRESETS.M;
    this.sizeKey = sizeKey;
    this.minHeight = p.minHeight;
    this.maxHeight = p.maxHeight;
    this.minRadius = p.minRadius;
    this.maxRadius = p.maxRadius;
    this.wallThickness = p.wallThickness;
    this.floorThickness = p.floorThickness;
    this.height = p.height;
  }

  _computeProfileForSize(sizeKey, outRadii) {
    const p = CLAY_PRESETS[sizeKey] || CLAY_PRESETS.M;
    for (let i = 0; i < this.profileCount; i++) {
      const t = i / (this.profileCount - 1);
      let r;

      if (sizeKey === 'S') {
        const baseR = 0.86;
        const domeTaper = Math.pow(t, 1.5) * 0.24;
        const softBelly = Math.sin(t * Math.PI) * 0.08;
        const footTuck = Math.pow(Math.max(0, (0.1 - t) / 0.1), 2) * 0.04;
        r = baseR + softBelly - domeTaper - footTuck;
      } else if (sizeKey === 'L') {
        const baseR = 1.4;
        const coneTaper = Math.pow(t, 1.25) * 0.36;
        const shoulder = Math.sin(t * Math.PI) * 0.12;
        const footTuck = Math.pow(Math.max(0, (0.1 - t) / 0.1), 2) * 0.06;
        r = baseR + shoulder - coneTaper - footTuck;
      } else {
        const baseR = 1.1;
        const topRound = Math.pow(t, 1.65) * 0.22;
        const belly = Math.sin(t * Math.PI) * 0.09;
        const footTaper = Math.pow(Math.max(0, (0.12 - t) / 0.12), 2) * 0.06;
        r = baseR + belly - topRound - footTaper;
      }

      outRadii[i] = THREE.MathUtils.clamp(r, p.minRadius, p.maxRadius);
    }
    return p.height;
  }

  _initDefaultProfile() {
    this.openProgress = 0; // Starts as a solid centered potter's clay lump
    this.height = this._computeProfileForSize(this.sizeKey, this.radii);
  }

  /**
   * Opens the hollow center of the solid clay lump (like pressing a potter's thumb into the spinning crown).
   * Displaced center clay subtly flares the upper walls outward.
   */
  openCenter(amount) {
    if (this.openProgress >= 1 || amount <= 0) return 0;
    const moistureMul = this.getMoistureEffectiveness('hand');
    if (moistureMul <= 0) return 0;

    const prev = this.openProgress;
    const step = amount * moistureMul;
    this.openProgress = Math.min(1, prev + step);
    const delta = this.openProgress - prev;
    if (delta <= 0.0001) return 0;

    // Displaced clay from the center gently pushes the upper walls outward as the cavity opens
    const n = this.profileCount;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const flare = delta * 0.18 * Math.pow(t, 0.9);
      this.radii[i] = THREE.MathUtils.clamp(
        this.radii[i] + flare,
        this.minRadius,
        this.maxRadius
      );
    }

    this.targetVolumeMetric = this._computeVolumeMetric();
    this.markDirty();
    return delta;
  }

  setClayType(typeKey, smooth = false) {
    const preset = CLAY_TYPES[typeKey];
    if (!preset) return;
    const prevKey = this.clayTypeKey;
    const prevEntry = this._textureCache.get(prevKey);
    this.clayTypeKey = typeKey;

    this._targetWetColor.setHex(preset.wetTint);
    this._targetDryColor.setHex(preset.dryTint);
    this._firedColor.setHex(preset.dryTint).lerp(new THREE.Color(0xdba882), 0.22);

    if (smooth && prevKey !== typeKey) {
      this._colorMorphActive = true;
      if (prevEntry && prevEntry.image) {
        this._prevClayImage = prevEntry.image;
        this._texCrossfade = 0;
      }
    } else {
      this._wetColor.copy(this._targetWetColor);
      this._dryColor.copy(this._targetDryColor);
      this._colorMorphActive = false;
      this._texCrossfade = 1;
      this._syncMoistureMaterial();
    }

    const cached = this._textureCache.get(typeKey);
    if (cached) {
      this._baseClayImage = cached.image || null;
      if (smooth && this._prevClayImage && this._baseClayImage && !this.hasPaint) {
        this._renderClayCrossfade(0);
        this.material.map = this._compTex;
      } else {
        this.material.map = this.hasPaint ? this._compTex : cached.map;
      }
      this.material.bumpMap = cached.bump;
      if (this.hasPaint) this._refreshCompositeTexture();
      this.material.needsUpdate = true;
      this._syncBottomCap();
      return;
    }

    const map = this._loader.load(preset.texture);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.MirroredRepeatWrapping;
    map.wrapT = THREE.MirroredRepeatWrapping;
    map.repeat.set(2.0, 1.25);
    map.offset.set(0.25, 0);
    map.anisotropy = 8;

    const fallbackBump = this._loader.load(preset.texture);
    fallbackBump.wrapS = THREE.MirroredRepeatWrapping;
    fallbackBump.wrapT = THREE.MirroredRepeatWrapping;
    fallbackBump.repeat.set(2.0, 1.25);
    fallbackBump.offset.set(0.25, 0);
    fallbackBump.anisotropy = 8;

    const entry = { map, bump: fallbackBump };
    this._textureCache.set(typeKey, entry);

    this.material.map = map;
    this.material.bumpMap = fallbackBump;
    this.material.needsUpdate = true;
    this._syncBottomCap();

    // Build hybrid horizontal wheel-throwing ring bump map once per clay type
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      entry.image = img;
      if (this.clayTypeKey === typeKey) {
        this._baseClayImage = img;
        if (this.hasPaint) this._refreshCompositeTexture();
      }
      const size = 1024;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, size, size);

      for (let y = 0; y < size; y++) {
        const t = y / size;
        const w1 = Math.sin(t * Math.PI * 130) * 0.45;
        const w2 = Math.sin(t * Math.PI * 310 + 1.3) * 0.32;
        const w3 = Math.sin(t * Math.PI * 640 + 0.5) * 0.23;
        const ridge = w1 + w2 + w3;
        if (ridge > 0) {
          ctx.fillStyle = `rgba(255,255,255,${(ridge * 0.13).toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(0,0,0,${(Math.abs(ridge) * 0.16).toFixed(3)})`;
        }
        ctx.fillRect(0, y, size, 1);
      }

      const hybridBump = new THREE.CanvasTexture(c);
      hybridBump.wrapS = THREE.MirroredRepeatWrapping;
      hybridBump.wrapT = THREE.MirroredRepeatWrapping;
      hybridBump.repeat.set(2.0, 1.25);
      hybridBump.offset.set(0.25, 0);
      hybridBump.anisotropy = 8;
      hybridBump.needsUpdate = true;

      entry.bump = hybridBump;
      if (this.clayTypeKey === typeKey) {
        this.material.bumpMap = hybridBump;
        this.material.needsUpdate = true;
      }
      fallbackBump.dispose();
    };
    img.src = preset.texture;
  }

  _renderClayCrossfade(alpha) {
    const s = this._paintSize;
    const ctx = this._compCtx;
    ctx.clearRect(0, 0, s, s);
    if (this._prevClayImage) {
      ctx.globalAlpha = 1;
      ctx.drawImage(this._prevClayImage, 0, 0, s, s);
    }
    if (this._baseClayImage) {
      ctx.globalAlpha = THREE.MathUtils.clamp(alpha, 0, 1);
      ctx.drawImage(this._baseClayImage, 0, 0, s, s);
    }
    ctx.globalAlpha = 1;
    this._compTex.needsUpdate = true;
  }

  /**
   * Smoothly morphs clay geometry (S/M/L) & clay color/texture crossfade every frame.
   * Returns true if geometry changed (so caller can sync contact ring).
   */
  stepTransitions(dt) {
    let geoChanged = false;

    // 1. Smooth 3D shape morph between S / M / L
    if (this._morphActive) {
      const k = 1 - Math.exp(-9.5 * dt);
      let maxDiff = Math.abs(this._morphTargetHeight - this.height);
      this.height += (this._morphTargetHeight - this.height) * k;

      for (let i = 0; i < this.profileCount; i++) {
        const d = this._morphTargetRadii[i] - this.radii[i];
        if (Math.abs(d) > maxDiff) maxDiff = Math.abs(d);
        this.radii[i] += d * k;
      }

      if (maxDiff < 0.002) {
        this.height = this._morphTargetHeight;
        this.radii.set(this._morphTargetRadii);
        this._morphActive = false;
        this.targetVolumeMetric = this._computeVolumeMetric();
      }
      this.markDirty();
      geoChanged = true;
    }

    // 2. Smooth clay color tint & texture crossfade
    if (this._colorMorphActive || this._texCrossfade < 1) {
      const ck = 1 - Math.exp(-7.5 * dt);
      this._wetColor.lerp(this._targetWetColor, ck);
      this._dryColor.lerp(this._targetDryColor, ck);
      this._syncMoistureMaterial();

      if (this._texCrossfade < 1 && this._prevClayImage && this._baseClayImage && !this.hasPaint) {
        this._texCrossfade = Math.min(1, this._texCrossfade + dt * 2.8);
        const eased = this._texCrossfade * this._texCrossfade * (3 - 2 * this._texCrossfade);
        this._renderClayCrossfade(eased);
        this.material.map = this._compTex;
        if (this._texCrossfade >= 1) {
          this._prevClayImage = null;
          const cached = this._textureCache.get(this.clayTypeKey);
          if (cached) {
            this.material.map = cached.map;
            this.material.needsUpdate = true;
          }
        }
      }

      const colorDone =
        Math.abs(this._wetColor.r - this._targetWetColor.r) < 0.003 &&
        Math.abs(this._wetColor.g - this._targetWetColor.g) < 0.003 &&
        Math.abs(this._wetColor.b - this._targetWetColor.b) < 0.003;
      if (colorDone && this._texCrossfade >= 1) {
        this._wetColor.copy(this._targetWetColor);
        this._dryColor.copy(this._targetDryColor);
        this._colorMorphActive = false;
        this._syncMoistureMaterial();
      }
    }

    return geoChanged;
  }

  setSize(sizeKey, smooth = true) {
    if (!CLAY_PRESETS[sizeKey]) return;
    const prevHeight = this.height;
    this._applyPresetLimits(sizeKey);
    this.openProgress = 0;
    this.setMoisture(1.0);

    if (smooth) {
      // Restore current height as morph start, compute target shape, and glide smoothly!
      this.height = prevHeight;
      this._morphTargetHeight = this._computeProfileForSize(sizeKey, this._morphTargetRadii);
      this._morphActive = true;
    } else {
      this._morphActive = false;
      this._initDefaultProfile();
      this._morphTargetRadii.set(this.radii);
      this._morphTargetHeight = this.height;
      this.targetVolumeMetric = this._computeVolumeMetric();
      this.markDirty();
    }
  }

  /**
   * Approximate clay wall volume metric: proportional to height * mean(radius).
   */
  _computeVolumeMetric() {
    let sum = 0;
    for (let i = 0; i < this.profileCount; i++) {
      sum += this.radii[i];
    }
    return (sum / this.profileCount) * this.height;
  }

  _fillCrossSectionPoints() {
    const pts = this._pts;
    const n = this.profileCount;
    const h = this.height;
    const open = this.openProgress; // 0 = solid clay mound, 1 = fully opened hollow vessel
    const openEase = open * open * (3 - 2 * open);

    // When solid (open=0), inner floor sits just below the crown (tiny subtle potter's dimple).
    // As user presses the top center, the floor plunges smoothly to floorThickness.
    const targetFloorY = Math.min(this.floorThickness, h * 0.34);
    const closedTopY = Math.max(targetFloorY + 0.04, h - 0.045);
    const floorY = THREE.MathUtils.lerp(closedTopY, targetFloorY, openEase);

    let idx = 0;

    // 1. Bottom center -> outer foot edge
    pts[idx++].set(0.002, 0);
    pts[idx++].set(Math.max(0.06, this.radii[0] - 0.04), 0);

    // 2. 44 outer profile points from y = 0 to y = height
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      pts[idx++].set(this.radii[i], t * h);
    }

    // 3. Top crown / rounded rim: solid rounded dome when closed -> crisp rounded lip when opened
    const topOuterR = this.radii[n - 1];
    const openTopInnerR = Math.max(0.08, topOuterR - this.wallThickness);
    const closedTopInnerR = Math.max(0.06, topOuterR * 0.22);
    const topInnerR = THREE.MathUtils.lerp(closedTopInnerR, openTopInnerR, openEase);

    const rimRadius = (topOuterR - topInnerR) * 0.5;
    const rimCenterR = (topOuterR + topInnerR) * 0.5;
    const domeHeight = THREE.MathUtils.lerp(
      Math.min(0.14, topOuterR * 0.16),
      rimRadius * Math.min(0.9, (h - targetFloorY) * 1.4),
      openEase
    );
    for (let s = 1; s <= RIM_ARC_STEPS; s++) {
      const a = (s / (RIM_ARC_STEPS + 1)) * Math.PI;
      pts[idx++].set(
        rimCenterR + Math.cos(a) * rimRadius,
        h + Math.sin(a) * domeHeight
      );
    }

    // 4. Inner wall descending smoothly from y = height to y = floorY
    const innerMinY = floorY + Math.min(0.02, Math.max(0.002, (h - floorY) * 0.15));
    for (let s = 0; s < INNER_WALL_SAMPLES; s++) {
      const frac = s / (INNER_WALL_SAMPLES - 1);
      const y = h - frac * (h - innerMinY);
      const profPos = (y / Math.max(h, 0.05)) * (n - 1);
      const i0 = Math.min(n - 1, Math.floor(profPos));
      const i1 = Math.min(n - 1, i0 + 1);
      const alpha = profPos - i0;
      const outerR = this.radii[i0] * (1 - alpha) + this.radii[i1] * alpha;
      const openInnerR = Math.max(0.08, outerR - this.wallThickness);
      const closedInnerR = Math.max(0.04, topInnerR * (1 - frac * 0.65));
      const innerR = THREE.MathUtils.lerp(closedInnerR, openInnerR, openEase);
      pts[idx++].set(innerR, y);
    }

    // 5. Rounded inner corner & inner floor center
    const bottomOpenInnerR = Math.max(0.08, this.radii[0] - this.wallThickness);
    const bottomInnerR = THREE.MathUtils.lerp(0.05, bottomOpenInnerR, openEase);
    pts[idx++].set(bottomInnerR * 0.85, floorY + Math.min(0.01, (h - floorY) * 0.08));
    pts[idx++].set(bottomInnerR * 0.5, floorY);
    pts[idx++].set(0.002, floorY);
  }

  setMoisture(val) {
    const next = THREE.MathUtils.clamp(val, 0, 1);
    if (next === this.moisture) return;
    this.moisture = next;
    this._syncMoistureMaterial();
  }

  setFiredProgress(progress) {
    this.firedProgress = THREE.MathUtils.clamp(progress, 0, 1);
    const f = this.firedProgress;
    // Glow warm orange-red near peak kiln heat (~0.5..0.85), then cool into crisp matte bisque ceramic
    const glow = Math.sin(Math.min(1, f * 1.15) * Math.PI) * (f < 0.92 ? 1 : 0);
    this.material.emissive.setRGB(glow * 0.48, glow * 0.14, glow * 0.02);
    if (f >= 1) {
      this._applyFiredFinish();
    } else {
      this.material.roughness = THREE.MathUtils.lerp(0.88, 0.72, f);
      this.material.clearcoat = THREE.MathUtils.lerp(0.0, 0.12, f);
      this.material.clearcoatRoughness = 0.45;
      this.material.envMapIntensity = THREE.MathUtils.lerp(0.2, 0.48, f);
      this.material.color.lerpColors(this._dryColor, this._firedColor, f);
    }
  }

  _createGlazeRoughnessMap() {
    // Organic kiln-melted glaze micro-roughness (subtle porcelain orange-peel + horizontal flow variation)
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      const band = Math.sin((y / size) * Math.PI * 26) * 14 + Math.sin((y / size) * Math.PI * 64) * 7;
      for (let x = 0; x < size; x++) {
        const ripple =
          Math.sin((x / size) * Math.PI * 18 + (y / size) * Math.PI * 10) * 12 +
          Math.cos((x / size) * Math.PI * 42 - (y / size) * Math.PI * 28) * 8;
        const grain = (Math.random() - 0.5) * 18;
        const v = Math.max(95, Math.min(255, Math.round(172 + band + ripple + grain)));
        const idx = (y * size + x) * 4;
        d[idx] = v;
        d[idx + 1] = v;
        d[idx + 2] = v;
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 2);
    tex.needsUpdate = true;
    return tex;
  }

  _applyFiredFinish() {
    this.material.emissive.setRGB(0, 0, 0);
    if (this.glazeMode === 'gloss') {
      // Soft creamy porcelain / artisan ceramic glaze under pre-blurred indoor studio HDRI
      // (no extra roughnessMap fetch per fragment -> locked 60 FPS on mobile!)
      this.material.roughnessMap = null;
      this.material.roughness = 0.40;
      this.material.clearcoat = 0.66;
      this.material.clearcoatRoughness = 0.24;
      this.material.ior = 1.48;
      this.material.reflectivity = 0.54;
      this.material.bumpScale = 0.015;
      this.material.envMapIntensity = 0.88;
    } else {
      // Silky matte bisque ceramic (raw tactile stoneware grain)
      this.material.roughnessMap = null;
      this.material.roughness = 0.84;
      this.material.clearcoat = 0.02;
      this.material.clearcoatRoughness = 0.6;
      this.material.ior = 1.45;
      this.material.reflectivity = 0.25;
      this.material.bumpScale = 0.042;
      this.material.envMapIntensity = 0.45;
    }

    if (this.hasPaint || this._previewPaint) {
      this.material.color.setHex(0xffffff);
      this.material.map = this._compTex;
    } else {
      this.material.color.copy(this._firedColor);
      const cached = this._textureCache.get(this.clayTypeKey);
      if (cached) this.material.map = cached.map;
    }
    this.material.needsUpdate = true;
    this._syncBottomCap();
  }

  setGlazeMode(mode) {
    this.glazeMode = mode === 'gloss' ? 'gloss' : 'matte';
    if (this.firedProgress >= 1) {
      this._applyFiredFinish();
    }
  }

  clearPaint() {
    this.pushPaintUndo();
    this._paintCtx.clearRect(0, 0, this._paintSize, this._paintSize);
    this._previewPaint = null;
    this.hasPaint = false;
    if (this.firedProgress >= 1) {
      this._applyFiredFinish();
    }
  }

  _refreshCompositeTexture() {
    const s = this._paintSize;
    const ctx = this._compCtx;
    ctx.clearRect(0, 0, s, s);

    // 1. Draw tiled base fired clay texture with warm bisque tint
    ctx.fillStyle = `#${this._firedColor.getHexString()}`;
    ctx.fillRect(0, 0, s, s);

    if (this._baseClayImage) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(this._baseClayImage, 0, 0, s, s);
      ctx.restore();
    }

    // 2. Overlay committed ceramic paint bands
    if (this.hasPaint) {
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.drawImage(this._paintCanvas, 0, 0, s, s);
      ctx.restore();
    }

    // 3. Overlay live ghost silhouette preview while user aims where to stamp the pattern
    if (this._previewPaint) {
      const p = this._previewPaint;
      ctx.save();
      ctx.globalAlpha = 0.56;
      this._drawPatternOnCtx(ctx, p.worldY, p.colorHex, p.pattern, p.sizeScale);
      ctx.restore();
    }

    this._compTex.needsUpdate = true;
  }

  /**
   * Shows a live translucent silhouette of the selected pattern at worldY while aiming (before release).
   */
  previewPaintAtHeight(worldY, colorHex, pattern = 'solid', sizeScale = 1.0) {
    this._previewPaint = { worldY, colorHex, pattern, sizeScale };
    this._refreshCompositeTexture();
    this._applyFiredFinish();
  }

  clearPaintPreview() {
    if (!this._previewPaint) return;
    this._previewPaint = null;
    if (this.hasPaint) {
      this._refreshCompositeTexture();
    }
    this._applyFiredFinish();
  }

  /**
   * Dips/coats the entire ceramic vessel in a single glaze color (Komple Boya),
   * keeping natural stoneware pores subtly visible underneath.
   */
  fillAllPaint(colorHex) {
    this.pushPaintUndo();
    const s = this._paintSize;
    const ctx = this._paintCtx;
    ctx.save();
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, s, s);

    // Subtle artisan glaze depth: delicate vertical pooling + soft horizontal wheel-glaze brush flow
    const poolGrad = ctx.createLinearGradient(0, 0, 0, s);
    poolGrad.addColorStop(0, 'rgba(255, 250, 240, 0.14)');
    poolGrad.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
    poolGrad.addColorStop(0.85, 'rgba(18, 10, 4, 0.12)');
    poolGrad.addColorStop(1, 'rgba(18, 10, 4, 0.22)');
    ctx.fillStyle = poolGrad;
    ctx.fillRect(0, 0, s, s);

    for (let y = 0; y < s; y += 3) {
      const wave = Math.sin(y * 0.11) * 0.5 + Math.cos(y * 0.29) * 0.5;
      ctx.fillStyle =
        wave > 0
          ? `rgba(255,252,244,${(wave * 0.045).toFixed(3)})`
          : `rgba(20,12,6,${(Math.abs(wave) * 0.05).toFixed(3)})`;
      ctx.fillRect(0, y, s, 2);
    }
    ctx.restore();

    this.hasPaint = true;
    this._refreshCompositeTexture();
    this._applyFiredFinish();
  }

  /**
   * Commits/stamps a horizontal ceramic glaze band or pattern onto the vessel at worldY.
   */
  paintAtHeight(worldY, colorHex, pattern = 'solid', sizeScale = 1.0) {
    this.pushPaintUndo();
    this._previewPaint = null;
    this._drawPatternOnCtx(this._paintCtx, worldY, colorHex, pattern, sizeScale);
    this.hasPaint = true;
    this._refreshCompositeTexture();
    this._applyFiredFinish();
  }

  _drawPatternOnCtx(ctx, worldY, colorHex, pattern = 'solid', sizeScale = 1.0) {
    const s = this._paintSize;
    const clampedY = THREE.MathUtils.clamp(worldY, 0.02, this.height);
    const t = clampedY / Math.max(this.height, 0.05);

    const outerStart = 2;
    const profIdx = outerStart + t * (this.profileCount - 1);
    const vNorm = profIdx / (this._crossSectionCount - 1);
    const py = (1 - vNorm) * s;
    const sc = THREE.MathUtils.clamp(sizeScale, 0.5, 1.8);

    ctx.save();
    ctx.fillStyle = colorHex;
    ctx.strokeStyle = colorHex;

    if (pattern === 'solid') {
      const bandH = 18 * sc;
      const grad = ctx.createLinearGradient(0, py - bandH * 0.65, 0, py + bandH * 0.65);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.22, colorHex);
      grad.addColorStop(0.78, colorHex);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, py - bandH * 0.65, s, bandH * 1.3);
    } else if (pattern === 'stripes') {
      const gap = 7 * sc;
      const lw = 2.6 * sc;
      ctx.fillRect(0, py - gap - lw * 0.5, s, lw);
      ctx.fillRect(0, py - lw * 0.5, s, lw * 1.25);
      ctx.fillRect(0, py + gap - lw * 0.5, s, lw);
    } else if (pattern === 'dots') {
      const count = Math.max(10, Math.round(22 / Math.sqrt(sc)));
      const step = s / count;
      const radius = 5.2 * sc;
      for (let i = 0; i < count; i++) {
        ctx.beginPath();
        ctx.arc((i + 0.5) * step, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (pattern === 'wave') {
      const waves = Math.max(6, Math.round(11 / Math.sqrt(sc)));
      const amp = 8.5 * sc;
      ctx.lineWidth = 4.2 * sc;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let x = 0; x <= s; x += 4) {
        const y = py + Math.sin((x / s) * Math.PI * 2 * waves) * amp;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else if (pattern === 'zigzag') {
      const peaks = Math.max(8, Math.round(14 / Math.sqrt(sc)));
      const amp = 9 * sc;
      const halfStep = s / (peaks * 2);
      ctx.lineWidth = 3.8 * sc;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i <= peaks * 2; i++) {
        const x = i * halfStep;
        const y = py + (i % 2 === 0 ? -amp : amp);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else if (pattern === 'diamonds') {
      const count = Math.max(8, Math.round(16 / Math.sqrt(sc)));
      const step = s / count;
      const rx = step * 0.36;
      const ry = 10 * sc;
      ctx.lineWidth = 2.6 * sc;
      for (let i = 0; i < count; i++) {
        const cx = (i + 0.5) * step;
        ctx.beginPath();
        ctx.moveTo(cx, py - ry);
        ctx.lineTo(cx + rx, py);
        ctx.lineTo(cx, py + ry);
        ctx.lineTo(cx - rx, py);
        ctx.closePath();
        ctx.fill();
      }
    } else if (pattern === 'leaves') {
      const count = Math.max(8, Math.round(16 / Math.sqrt(sc)));
      const step = s / count;
      const leafLen = 11 * sc;
      const leafWid = 4.4 * sc;
      ctx.lineWidth = 2 * sc;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(s, py);
      ctx.stroke();
      for (let i = 0; i < count; i++) {
        const cx = (i + 0.5) * step;
        const dir = i % 2 === 0 ? -1 : 1;
        ctx.save();
        ctx.translate(cx, py + dir * 2.5 * sc);
        ctx.rotate(dir * 0.55);
        ctx.beginPath();
        ctx.ellipse(0, dir * leafLen * 0.45, leafWid, leafLen * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  _syncMoistureMaterial() {
    if (this.firedProgress > 0) return;
    const m = this.moisture;
    const wetCurve = Math.pow(m, 1.15);
    // Wet raw clay (m=1): soft diffused damp satin sheen + deep tactile throwing bump (NOT mirror glass!)
    // Dry raw clay (m=0): lighter chalky bone-dry matte clay
    this.material.emissive.setRGB(0, 0, 0);
    if (this.material.roughnessMap) {
      this.material.roughnessMap = null;
      this.material.needsUpdate = true;
    }
    this.material.roughness = THREE.MathUtils.lerp(0.92, 0.54, m);
    this.material.clearcoat = wetCurve * 0.55;
    this.material.clearcoatRoughness = THREE.MathUtils.lerp(0.9, 0.28, m);
    this.material.ior = 1.33; // Water IOR for wet clay vs 1.54 glass IOR for glaze!
    this.material.bumpScale = THREE.MathUtils.lerp(0.038, 0.048, m);
    this.material.envMapIntensity = THREE.MathUtils.lerp(0.14, 0.85, m);
    this.material.color.lerpColors(this._dryColor, this._wetColor, m);
  }

  /**
   * Returns tool effectiveness multiplier based on current clay moisture:
   * - 0 when completely dry (moisture < CLAY_MIN_MOISTURE) -> shaping stops!
   * - Smoothly scales shaping intensity with wetness for Hand, Rib, Uzat/Bastır, and Carve.
   */
  getMoistureEffectiveness(tool) {
    if (tool === 'sponge') return 1.0;
    const m = this.moisture;
    if (m <= CLAY_MIN_MOISTURE) return 0;

    const norm = (m - CLAY_MIN_MOISTURE) / (1 - CLAY_MIN_MOISTURE);
    if (tool === 'carve') {
      // Carves cleanest around leather-hard mid moisture, tapers cleanly to 0 when bone dry
      const dryRamp = Math.min(1, norm / 0.25);
      const sweet = THREE.MathUtils.clamp(1.1 - Math.abs(m - 0.55) * 0.55, 0.72, 1.1);
      return dryRamp * sweet;
    }
    // Hand, Rib, Uzat, Bastır: smooth 0 -> 1 intensity directly proportional to wetness
    return Math.pow(norm, 0.85);
  }

  /**
   * Marks geometry as needing a GPU buffer refresh on the next animation frame.
   * Prevents 120Hz/240Hz mobile touch events from rebuilding geometry multiple times per frame.
   */
  markDirty() {
    this._dirty = true;
  }

  flushGeometry() {
    if (!this._dirty) return false;
    this._dirty = false;
    this.updateGeometry();
    return true;
  }

  /**
   * Ultra-fast analytical 2D cross-section normals + single-pass Float32Array update.
   * ~50x faster than computeVertexNormals(), zero GC allocations, inherently seamless at phi=0/2PI.
   */
  updateGeometry() {
    this._fillCrossSectionPoints();

    const pts = this._pts;
    const m = this._crossSectionCount;
    const normR = this._normR;
    const normY = this._normY;
    const ao = this._ao;
    const n = this.profileCount;
    const outerStart = 2;
    const outerEnd = outerStart + n - 1;
    const rimStart = outerEnd + 1;
    const innerStart = rimStart + RIM_ARC_STEPS;
    const innerEnd = innerStart + INNER_WALL_SAMPLES - 1;

    // 1. Compute 2D outward normals (dy, -dr) and analytical Vertex AO for just M=91 profile points
    for (let i = 0; i < m; i++) {
      const prev = pts[i > 0 ? i - 1 : i];
      const next = pts[i < m - 1 ? i + 1 : i];
      const dr = next.x - prev.x;
      const dy = next.y - prev.y;
      let nr = dy;
      let ny = -dr;
      const len = Math.hypot(nr, ny) || 1;
      normR[i] = nr / len;
      normY[i] = ny / len;

      // Analytical Vertex Ambient Occlusion (zero GPU overhead):
      // - Deep shadow inside hollow cavity
      // - Soft contact grounding shadow at the wheel base
      // - Subtle crevice shading in concave curves / under overhangs
      if (i < outerStart) {
        // Keep bottom underside well-lit when fired/inspecting the maker's stamp
        ao[i] = this.firedProgress > 0.5 ? 0.88 : 0.56;
      } else if (i <= outerEnd) {
        const t = (i - outerStart) / (n - 1);
        const footAO = THREE.MathUtils.lerp(0.56, 1.0, Math.min(1, t / 0.18));
        // Overhang darkening when normal points slightly downward (under a wide belly)
        const overhangAO = ny < 0 ? 1.0 + ny * 0.34 : 1.0;
        // Subtle crevice darkening in tight concave necks
        const avgR = (prev.x + next.x) * 0.5;
        const concave = Math.max(0, avgR - pts[i].x);
        const creviceAO = Math.max(0.76, 1.0 - concave * 2.0);
        ao[i] = THREE.MathUtils.clamp(footAO * overhangAO * creviceAO, 0.44, 1.0);
      } else if (i < innerStart) {
        // Top rounded lip catches bright studio light
        const rimFrac = (i - rimStart) / Math.max(1, RIM_ARC_STEPS - 1);
        ao[i] = THREE.MathUtils.lerp(1.0, 0.85, rimFrac);
      } else if (i <= innerEnd) {
        // Hollow interior deepens naturally into rich dark warm shadow as the cavity opens
        const depthFrac = (i - innerStart) / Math.max(1, INNER_WALL_SAMPLES - 1);
        const deepTarget = THREE.MathUtils.lerp(0.86, 0.18, this.openProgress);
        ao[i] = THREE.MathUtils.lerp(0.9, deepTarget, Math.pow(depthFrac, 0.68));
      } else {
        // Inner floor darkens smoothly from solid crown (0.84) to deep hollow floor (0.16)
        ao[i] = THREE.MathUtils.lerp(0.84, 0.16, this.openProgress);
      }
    }

    // 2. Write positions, normals & vertex AO colors in a single tight pass
    const posAttr = this.geometry.attributes.position;
    const normAttr = this.geometry.attributes.normal;
    const colorAttr = this.geometry.attributes.color;
    const posArr = posAttr.array;
    const normArr = normAttr.array;
    const colArr = colorAttr.array;
    const segs = this.radialSegments;
    const sinPhi = this._sinPhi;
    const cosPhi = this._cosPhi;

    let v = 0;
    for (let j = 0; j <= segs; j++) {
      const sinP = sinPhi[j];
      const cosP = cosPhi[j];
      for (let i = 0; i < m; i++) {
        const pt = pts[i];
        const nr = normR[i];
        const shade = ao[i];
        posArr[v] = pt.x * sinP;
        posArr[v + 1] = pt.y;
        posArr[v + 2] = pt.x * cosP;

        normArr[v] = nr * sinP;
        normArr[v + 1] = normY[i];
        normArr[v + 2] = nr * cosP;

        // Slightly warmer shadow tint inside cavity & base
        colArr[v] = shade;
        colArr[v + 1] = shade * (0.96 + 0.04 * shade);
        colArr[v + 2] = shade * (0.91 + 0.09 * shade);
        v += 3;
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;

    // 3. O(1) analytical bounding sphere (no 8,800-vertex scan)
    if (!this.geometry.boundingSphere) {
      this.geometry.boundingSphere = new THREE.Sphere();
    }
    const halfH = this.height * 0.5;
    this.geometry.boundingSphere.center.set(0, halfH, 0);
    this.geometry.boundingSphere.radius = Math.hypot(this.maxRadius, halfH) + 0.15;
    this._syncBottomCap();
  }

  /**
   * Continuous fingertip target-radius shaping (runs per frame while touching spinning clay):
   * - 'hand': smoothly pulls/pushes clay wall toward targetR with Gaussian falloff & volume conservation
   * - 'sponge': re-wets clay & micro-polishes sharp kinks without altering silhouette
   * - 'rib': wide flat wooden rib that pulls wall toward targetR and straightens profile
   * - 'carve': narrow precision stylus carving decorative horizontal grooves toward targetR
   * Returns total magnitude of deformation applied (0 if none).
   */
  applyContinuousTool(tool, worldY, targetR, spinFactor, dt, motionStrength = 0) {
    const n = this.profileCount;
    const clampedY = THREE.MathUtils.clamp(worldY, 0, this.height);
    const centerIdx = (clampedY / Math.max(this.height, 0.05)) * (n - 1);

    if (tool === 'sponge') {
      const changed = this._applySponge(centerIdx, motionStrength + dt * 2.5);
      return changed ? 0.01 : 0;
    }

    const moistureMul = this.getMoistureEffectiveness(tool);
    if (moistureMul <= 0) return 0;

    const isCarve = tool === 'carve';
    const isRib = tool === 'rib';

    // Wooden Rib (Sıyırıcı): ALWAYS actively flattens/irons out grooves & wavy bumps
    // along the touched span as you glide up/down, even without pushing hard in/out!
    let totalDelta = 0;
    if (isRib) {
      const flatStrength = THREE.MathUtils.clamp(
        (0.32 + motionStrength * 0.45) * spinFactor * moistureMul * Math.min(1, dt * 18),
        0.04,
        0.58
      );
      totalDelta += this._straightenSpan(centerIdx, 8, flatStrength);
    }

    const currentCenterR = this.getRadiusAtHeight(clampedY);
    const clampedTargetR = THREE.MathUtils.clamp(targetR, this.minRadius, this.maxRadius);
    const diff = clampedTargetR - currentCenterR;

    if (Math.abs(diff) >= 0.002) {
      // Frame-rate independent smooth exponential tracking toward fingertip
      const baseRate = isCarve ? 9.5 : isRib ? 5.8 : 8.5;
      const stepFrac = 1 - Math.exp(-baseRate * spinFactor * moistureMul * dt);
      const maxStep = (isCarve ? 0.08 : 0.14) * Math.max(0.4, spinFactor);
      const deltaR = THREE.MathUtils.clamp(diff * stepFrac, -maxStep, maxStep);

      // Scale Gaussian sigmas proportionally to profileCount (72 vs 44) so physical brush width stays identical
      const resScale = n / 44;
      const nearTopRim = !isCarve && !isRib && centerIdx > n - Math.round(6 * resScale);
      const sigma = (isCarve ? 1.15 : isRib ? 7.2 : nearTopRim ? 3.2 : 4.2) * resScale;
      const twoSigmaSq = 2 * sigma * sigma;

      for (let i = 0; i < n; i++) {
        const dist = i - centerIdx;
        const g = Math.exp(-(dist * dist) / twoSigmaSq);
        if (g < 0.005) continue;

        const footWeight = isCarve
          ? i === 0 ? 0.15 : 1.0
          : i === 0 ? 0.35 : i === 1 ? 0.72 : 1.0;

        const prevR = this.radii[i];
        const nextR = THREE.MathUtils.clamp(
          prevR + deltaR * g * footWeight,
          this.minRadius,
          this.maxRadius
        );
        if (nextR !== prevR) {
          this.radii[i] = nextR;
          totalDelta += Math.abs(nextR - prevR);
        }
      }
    }

    if (totalDelta < 0.0001) return 0;

    if (isRib) {
      totalDelta += this._straightenSpan(centerIdx, 7, 0.25);
    } else if (!isCarve) {
      this._smoothProfile(0.08);
    }

    // Approximate volume conservation for Hand only (Rib & Carve keep vessel height rock-steady)
    if (!isCarve && !isRib) {
      const currentMetric = this._computeVolumeMetric();
      if (currentMetric > 0.01) {
        const desiredH = this.height * (this.targetVolumeMetric / currentMetric);
        this.height = THREE.MathUtils.clamp(
          THREE.MathUtils.lerp(this.height, desiredH, 0.22),
          this.minHeight,
          this.maxHeight
        );
      }
    }

    this.markDirty();
    return totalDelta;
  }

  _applySponge(centerIdx, motionStrength) {
    // Sponge primarily wets the clay and ONLY gently polishes tiny sharp kinks
    // without shrinking or altering the user's sculpted silhouette.
    const n = this.profileCount;
    const sigma = 3.5;
    const twoSigmaSq = 2 * sigma * sigma;
    const polishStrength = THREE.MathUtils.clamp(0.03 + motionStrength * 0.05, 0.03, 0.08);
    const kinkThreshold = 0.022; // Preserve smooth intentional curves; only soften sharp ridges

    this._tempRadii.set(this.radii);
    let changed = false;

    for (let i = 1; i < n - 1; i++) {
      const dist = i - centerIdx;
      const g = Math.exp(-(dist * dist) / twoSigmaSq);
      if (g < 0.02) continue;

      const avg = (this._tempRadii[i - 1] + this._tempRadii[i + 1]) * 0.5;
      const kink = Math.abs(this._tempRadii[i] - avg);
      if (kink < kinkThreshold) continue;

      const excess = (kink - kinkThreshold) / kink;
      const blended = THREE.MathUtils.lerp(
        this._tempRadii[i],
        avg,
        polishStrength * g * excess
      );
      if (Math.abs(blended - this.radii[i]) > 0.0001) {
        this.radii[i] = blended;
        changed = true;
      }
    }

    if (changed) {
      this.markDirty();
    }
    return changed;
  }

  _straightenSpan(centerIdx, halfSpan, blend) {
    const n = this.profileCount;
    const i0 = Math.max(1, Math.round(centerIdx - halfSpan));
    const i1 = Math.min(n - 1, Math.round(centerIdx + halfSpan));
    if (i1 - i0 < 2) return 0;

    const r0 = this.radii[i0];
    const r1 = this.radii[i1];
    let deltaSum = 0;
    for (let i = i0 + 1; i < i1; i++) {
      const frac = (i - i0) / (i1 - i0);
      const lineR = r0 + (r1 - r0) * frac;
      const centerWeight = 0.35 + 0.65 * Math.sin(frac * Math.PI);
      const prevR = this.radii[i];
      const nextR = THREE.MathUtils.lerp(prevR, lineR, blend * centerWeight);
      this.radii[i] = nextR;
      deltaSum += Math.abs(nextR - prevR);
    }
    return deltaSum;
  }

  /**
   * Extends (deltaH > 0) or presses down (deltaH < 0) the vessel.
   * Pressing down naturally splays the upper rim wider than the foot so you can form true bowls & plates!
   */
  adjustHeight(deltaH) {
    // Dry clay stops vertical stretching/pressing completely until re-wetted with sponge
    const moistureMul = this.getMoistureEffectiveness('hand');
    if (moistureMul <= 0) return false;
    const oldH = this.height;
    const newH = THREE.MathUtils.clamp(
      oldH + deltaH * moistureMul,
      this.minHeight,
      this.maxHeight
    );
    if (Math.abs(newH - oldH) < 0.0001) return false;

    const pressingDown = deltaH < 0;
    const radialScale = Math.pow(oldH / newH, 0.58);
    this.height = newH;

    // Extra plate/bowl splay scaled to this clay lump's size
    const splayStartH = this.minHeight + (CLAY_PRESETS[this.sizeKey].height - this.minHeight) * 0.55;
    const plateProgress = pressingDown
      ? THREE.MathUtils.clamp((splayStartH - newH) / Math.max(0.2, splayStartH - this.minHeight), 0, 1)
      : 0;

    for (let i = 0; i < this.profileCount; i++) {
      const t = i / (this.profileCount - 1);
      const heightWeight = pressingDown ? 0.28 + 0.88 * Math.pow(t, 0.85) : 0.45 + 0.55 * t;
      const localScale = THREE.MathUtils.lerp(1, radialScale, heightWeight);
      let nextR = this.radii[i] * localScale;

      if (plateProgress > 0) {
        const splayTarget = THREE.MathUtils.lerp(
          this.maxRadius * 0.54,
          this.maxRadius * 0.96,
          Math.pow(t, 0.72)
        );
        nextR = THREE.MathUtils.lerp(nextR, Math.max(nextR, splayTarget), plateProgress * 0.09);
      }

      this.radii[i] = THREE.MathUtils.clamp(nextR, this.minRadius, this.maxRadius);
    }

    this._smoothProfile(0.08);
    this.markDirty();
    return true;
  }

  _smoothProfile(strength) {
    const n = this.profileCount;
    this._tempRadii.set(this.radii);
    for (let i = 1; i < n - 1; i++) {
      const avg = (this._tempRadii[i - 1] + this._tempRadii[i + 1]) * 0.5;
      this.radii[i] = THREE.MathUtils.clamp(
        this._tempRadii[i] * (1 - strength) + avg * strength,
        this.minRadius,
        this.maxRadius
      );
    }
  }

  /**
   * Returns interpolated outer clay radius at a given world height Y (O(1)).
   */
  getRadiusAtHeight(worldY) {
    const n = this.profileCount;
    const t = THREE.MathUtils.clamp(worldY / Math.max(this.height, 0.01), 0, 1);
    const pos = t * (n - 1);
    const i0 = Math.min(n - 1, Math.floor(pos));
    const i1 = Math.min(n - 1, i0 + 1);
    const alpha = pos - i0;
    return this.radii[i0] * (1 - alpha) + this.radii[i1] * alpha;
  }

  exportState() {
    return {
      sizeKey: this.sizeKey,
      clayTypeKey: this.clayTypeKey,
      height: this.height,
      openProgress: this.openProgress,
      radii: Array.from(this.radii),
      glazeMode: this.glazeMode,
      paintData: this.hasPaint ? this._paintCanvas.toDataURL('image/png') : null,
      stampInfo: this.stampInfo ? { ...this.stampInfo } : null
    };
  }

  importState(data) {
    if (!data) return;
    this._applyPresetLimits(data.sizeKey || 'M');
    this.setClayType(data.clayTypeKey || 'clay_02');
    this.height = THREE.MathUtils.clamp(
      data.height ?? this.height,
      this.minHeight,
      this.maxHeight
    );
    this.openProgress = THREE.MathUtils.clamp(data.openProgress ?? 1, 0, 1);
    this.glazeMode = data.glazeMode === 'gloss' ? 'gloss' : 'matte';

    if (Array.isArray(data.radii) && data.radii.length >= 2) {
      const src = data.radii;
      const srcLast = src.length - 1;
      for (let i = 0; i < this.profileCount; i++) {
        const pos = (i / (this.profileCount - 1)) * srcLast;
        const i0 = Math.min(srcLast, Math.floor(pos));
        const i1 = Math.min(srcLast, i0 + 1);
        const alpha = pos - i0;
        const interp = src[i0] * (1 - alpha) + src[i1] * alpha;
        this.radii[i] = THREE.MathUtils.clamp(interp, this.minRadius, this.maxRadius);
      }
    }

    this._paintCtx.clearRect(0, 0, this._paintSize, this._paintSize);
    if (data.paintData) {
      this.hasPaint = true;
      const pImg = new Image();
      pImg.onload = () => {
        this._paintCtx.clearRect(0, 0, this._paintSize, this._paintSize);
        this._paintCtx.drawImage(pImg, 0, 0, this._paintSize, this._paintSize);
        this._refreshCompositeTexture();
        this._applyFiredFinish();
      };
      pImg.src = data.paintData;
    } else {
      this.hasPaint = false;
    }

    this.targetVolumeMetric = this._computeVolumeMetric();
    this.setFiredProgress(1);
    this.updateGeometry();
    if (data.stampInfo && data.stampInfo.text) {
      this.applyBottomStamp(data.stampInfo.text, data.stampInfo.style || 'seal');
    } else {
      this.clearBottomStamp();
    }
  }

  reset() {
    this._undoStack.length = 0;
    this._paintUndoStack.length = 0;
    this.clearBottomStamp();
    this._morphActive = false;
    this._colorMorphActive = false;
    this._texCrossfade = 1;
    this._prevClayImage = null;
    this.firedProgress = 0;
    this.glazeMode = 'matte';
    this.hasPaint = false;
    this._paintCtx.clearRect(0, 0, this._paintSize, this._paintSize);
    const cached = this._textureCache.get(this.clayTypeKey);
    if (cached) this.material.map = cached.map;
    this._initDefaultProfile();
    this.targetVolumeMetric = this._computeVolumeMetric();
    this.setMoisture(1.0);
    this.markDirty();
  }
}
