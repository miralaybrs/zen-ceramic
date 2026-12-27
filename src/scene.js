import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import {
  createBaseMetalTextures,
  createWheelRimTextures,
  createWheelTopTextures
} from './textures.js';
import { ClayPot } from './clay.js';
import { ClayAudio } from './audio.js';
import { getOrderTargetProfile } from './orders.js';

export const STAGE_WIDTH = 1512;
export const STAGE_HEIGHT = 2168;
export const STAGE_ASPECT = STAGE_WIDTH / STAGE_HEIGHT;

// Tabla top center target pixel in 1512x2168 stage
const TARGET_PIXEL_X = 759;
const TARGET_PIXEL_Y = 1710;

// Camera defaults: wide studio framing during setup, closer immersive framing during play
const CAMERA_FOV = 45.26;
const CAMERA_ELEVATION_DEG = 16;
const SETUP_CAMERA_DISTANCE = 11.35;
const PLAY_CAMERA_DISTANCE = 8.35;

// Object dimensions
export const WHEEL_RADIUS = 2.2;
export const WHEEL_THICKNESS = 0.42;
export const BASE_TOP_RADIUS = 1.2;
export const BASE_BOTTOM_RADIUS = 1.3;
export const BASE_HEIGHT = 0.46;
export const TABLE_TOP_Y = -(WHEEL_THICKNESS + BASE_HEIGHT); // -0.88

const TOOL_GUIDE_CONFIG = {
  hand: {
    color: 0xffe4be,
    bandHeight: 0.24,
    opacity: 0.14,
    svg: '<svg viewBox="0 0 24 24"><path d="M7.5 11.5V6.5a1.25 1.25 0 0 1 2.5 0V10m0-4.5a1.25 1.25 0 0 1 2.5 0V10m0-3.5a1.25 1.25 0 0 1 2.5 0V11m0-2a1.25 1.25 0 0 1 2.5 0v5.2a5.8 5.8 0 0 1-5.8 5.8h-.7a5.5 5.5 0 0 1-4.8-2.8L4.7 14a1.3 1.3 0 0 1 2.1-1.5l.7.9"/></svg>'
  },
  sponge: {
    color: 0x9ce2fa,
    bandHeight: 0.34,
    opacity: 0.13,
    svg: '<svg viewBox="0 0 24 24"><rect x="4" y="7" width="16" height="10" rx="4"/><circle cx="9" cy="11" r="0.9" fill="currentColor" stroke="none"/><circle cx="13.5" cy="10" r="0.9" fill="currentColor" stroke="none"/><circle cx="15.5" cy="13.5" r="0.9" fill="currentColor" stroke="none"/><circle cx="10.5" cy="14" r="0.9" fill="currentColor" stroke="none"/></svg>'
  },
  rib: {
    color: 0xf0c286,
    bandHeight: 0.48,
    opacity: 0.12,
    svg: '<svg viewBox="0 0 24 24"><path d="M5 16.5C5 10.5 9.5 6.5 15.5 6.5c2 0 3.5 1.2 3.5 3 0 4.5-4.2 8-10.5 8H6.5A1.5 1.5 0 0 1 5 16.5Z"/></svg>'
  },
  carve: {
    color: 0xffa67a,
    bandHeight: 0.055,
    opacity: 0.34,
    svg: '<svg viewBox="0 0 24 24"><path d="M18.5 5.5 8 16l-3 3 3-3 10.5-10.5Z"/><path d="m14.5 6.5 3 3"/></svg>'
  }
};

export class PotteryScene {
  constructor(canvas, stageEl) {
    this.canvas = canvas;
    this.stageEl = stageEl;
    this.wheelSpeed = 0; // rad/s (controlled by finger/mouse swipe)
    this.minSpinForShaping = 0.25; // rad/s minimum wheel speed required to shape clay
    this.spinHoldDuration = 30; // seconds to maintain imparted speed before slowing down
    this.spinHoldTimer = 0;
    this.wheelFriction = 0.45; // smooth deceleration after 30s hold expires
    this._braking = false; // smooth ~1.5s braking when user taps/holds rim to stop
    this.maxWheelSpeed = 20; // rad/s clamp
    this.clock = new THREE.Clock();

    this.hintEl = document.getElementById('spin-hint');
    this.wheelIndicatorEl = document.getElementById('wheel-indicator');
    this.fpsEl = document.getElementById('fps-badge');
    this.toolCursorEl = document.getElementById('tool-cursor');
    this.spongeBtnEl = document.getElementById('btn-tool-sponge');
    this.moistureFillEl = document.getElementById('moisture-fill');
    this.moistureBarFillEl = document.getElementById('moisture-bar-fill');
    this.moistureDropEl = document.getElementById('moisture-drop');
    this.bgImageEl = document.getElementById('bg-image');
    this._galleryBgImg = new Image();
    this._galleryBgImg.src = 'assets/galeri.jpg';
    this._lastMoisturePct = -1;
    this._hintTimeout = null;
    this._openHintShown = false; // One-time onboarding hint for thumb-opening solid clay lump
    this._fpsFrames = 0;
    this._fpsLastUpdate = performance.now();
    this._guideVisible = false;
    this._guideY = 1.1;
    this._orderGuideGroup = null;
    this._orderGuideEnabled = true;

    // Smooth cinematic zoom: starts further back during setup, glides closer into play mode on "Başla"
    this._camDist = SETUP_CAMERA_DISTANCE;
    this._targetCamDist = SETUP_CAMERA_DISTANCE;
    this._zoomProgress = 0; // 0 = setup wide view, 1 = play close-up view

    // Persistent user camera peek angle (drag empty background to orbit & stay; double-tap to reset)
    this._camOrbit = {
      targetYaw: 0, // -1 .. +1 (left/right peek)
      targetPitch: 0, // -0.35 .. +1.25 (up/down peek into hollow interior)
      curYaw: 0,
      curPitch: 0,
      lastEmptyTapTime: 0
    };

    // Hardware gyroscope tilt parallax (adds subtle 3D depth on top of camera angle)
    this._parallax = {
      targetX: 0, // -1 .. +1
      targetY: 0, // -1 .. +1
      curX: 0,
      curY: 0,
      baseBeta: null,
      gyroReady: false,
      gyroGranted: false
    };

    this.audio = new ClayAudio();
    this.activeTool = 'hand'; // 'hand' | 'sponge' | 'rib' | 'carve'
    this.paintColor = '#1f4e8c';
    this.paintPattern = 'solid'; // 'solid' | 'dots' | 'wave' | 'zigzag' | 'diamonds' | 'leaves' | 'stripes'
    this.paintSize = 1.0; // 0.65 (S) | 1.0 (M) | 1.55 (L)
    this.mode = 'setup'; // 'setup' | 'play' | 'firing' | 'showcase' | 'paint'
    this.sessionActive = false; // True only during 'play' mode
    this._shapeAudioLevel = 0;
    this._firingElapsed = 0;
    this._firingDuration = 3.2; // seconds for 20°C -> 1050°C kiln sequence
    this._onShowcaseReady = null;
    this._showcase = {
      yaw: 0,
      yawVel: 0.42, // Gentle showcase turntable spin until user drags
      pitch: 0.35, // Slight elevated gallery viewing angle
      dragging: false,
      peekBottom: false, // Smoothly lifts & tilts ceramic to inspect the bottom artist stamp!
      peekProgress: 0
    };
    this._shapeHeightNorm = 0.5;
    this._heightAction = 0; // +1 = extend (Uzat), -1 = press (Bastır), 0 = idle
    this._heightActionStartTime = 0;

    this._drag = {
      active: false,
      mode: null, // 'clay' | 'wheel'
      pointerId: null,
      lastX: 0,
      lastY: 0,
      lastTime: 0,
      smoothedVel: 0,
      totalWheelMove: 0,
      claySide: 1, // +1 right side of clay, -1 left side of clay
      grabRadiusOffset: 0, // Prevents jump if user grabs front face instead of exact silhouette edge
      worldX: 0,
      worldY: 1.1,
      prevWorldX: 0,
      prevWorldY: 1.1,
      clientX: 0,
      clientY: 0,
      isTouch: false,
      frameMotion: 0
    };

    this._initRenderer();
    this._initScene();
    this._initCamera();
    this._initLighting();
    this._initEnvironment();
    this._initObjects();
    this._createDustMotes();
    this._createKilnSparks();
    this._createToolGuide();
    this._initPointerControls();
    this._initParallax();
    this._initResize();
    this.setTool('hand');
  }

  _initRenderer() {
    this._isMobile =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 820);
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance'
    });
    // Cap DPR at 1.65 on mobile Retina screens for rock-solid locked 60 FPS with crisp visual clarity
    const maxDpr = this._isMobile ? 1.65 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  _initScene() {
    this.scene = new THREE.Scene();
  }

  _initCamera() {
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, STAGE_ASPECT, 0.1, 60);

    const elevRad = THREE.MathUtils.degToRad(CAMERA_ELEVATION_DEG);
    this._elevSin = Math.sin(elevRad);
    this._elevCos = Math.cos(elevRad);
    this._baseCamY = this._camDist * this._elevSin;
    this._baseCamZ = this._camDist * this._elevCos;
    this.camera.position.set(0, this._baseCamY, this._baseCamZ);
    this.camera.lookAt(0, 0, 0);

    // Shift frustum via setViewOffset so world (0,0,0) projects to (759, 1730)
    const offsetX = STAGE_WIDTH * 0.5 - TARGET_PIXEL_X;
    const offsetY = STAGE_HEIGHT * 0.5 - TARGET_PIXEL_Y;
    this.camera.setViewOffset(
      STAGE_WIDTH,
      STAGE_HEIGHT,
      offsetX,
      offsetY,
      STAGE_WIDTH,
      STAGE_HEIGHT
    );
    this.camera.updateProjectionMatrix();
  }

  _initLighting() {
    // Deeper studio ambient so cast shadows and clay shadow side have richer contrast
    const hemi = new THREE.HemisphereLight(0xf2efe9, 0x382a1e, 0.26);
    this.scene.add(hemi);

    // Warm primary window light from the left (complements the 360° indoor studio HDRI with crisp cast shadows)
    this.keyLight = new THREE.DirectionalLight(0xffeede, 2.85);
    this.keyLight.position.set(-7.8, 5.9, 3.0);
    this.keyLight.castShadow = true;
    const shadowRes = this._isMobile ? 512 : 1024;
    this.keyLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 22;
    const d = 4.6;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.024;
    this.keyLight.shadow.radius = 3.8;
    this.scene.add(this.keyLight);

    // Subtle cool fill from right-side window (kept low to preserve rich dark shadows)
    const fillLight = new THREE.DirectionalLight(0xe4eeff, 0.14);
    fillLight.position.set(6.8, 4.6, 3.0);
    this.scene.add(fillLight);

    // Crisp cool daylight RIM light from back-right to separate clay silhouette from studio background
    const rimLight = new THREE.DirectionalLight(0xdcebff, 1.15);
    rimLight.position.set(5.4, 5.2, -6.4);
    this.scene.add(rimLight);

    // Warm kiln point light (hidden until firing phase)
    this.kilnLight = new THREE.PointLight(0xff6b1a, 0, 14, 1.5);
    this.kilnLight.position.set(0, 2.2, 2.8);
    this.scene.add(this.kilnLight);

    // Soft under-bounce light (turns on in Archive / Bottom Peek so the ceramic underside & stamp are clearly lit!)
    this.bottomLight = new THREE.DirectionalLight(0xfff4e2, 0);
    this.bottomLight.position.set(0.5, -6.5, 5.5);
    this.scene.add(this.bottomLight);

    // Subtle front-left window specular highlight for wet clay sheen
    const specFill = new THREE.DirectionalLight(0xfff8ee, 0.32);
    specFill.position.set(-2.8, 4.8, 7.0);
    this.scene.add(specFill);
  }

  _initEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();

    const buildHdrStudioEnv = (studioTex = null) => {
      // Offscreen HDR light-studio scene -> rendered by PMREM into a true HalfFloat HDR env map
      const envScene = new THREE.Scene();

      // 1. Studio room shell (tinted slightly darker so HDR window highlights pop with real contrast)
      const roomGeo = new THREE.SphereGeometry(20, 32, 16);
      const roomMat = new THREE.MeshBasicMaterial({
        color: studioTex ? 0x8e867d : 0x7a736b,
        map: studioTex,
        side: THREE.BackSide
      });
      envScene.add(new THREE.Mesh(roomGeo, roomMat));

      // 2. Dark warm floor bounce (grounds metallic & wet bottom reflections)
      const floorGeo = new THREE.CircleGeometry(18, 32);
      floorGeo.rotateX(-Math.PI / 2);
      const floorMat = new THREE.MeshBasicMaterial({ color: 0x2b2016 });
      const floor = new THREE.Mesh(floorGeo, floorMat);
      floor.position.y = -6;
      envScene.add(floor);

      // 3. True HDR tall sunlit studio window softboxes on the LEFT (values > 1.0 for real wet specular!)
      const leftWinMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(4.8, 4.5, 4.0)
      });
      const leftWin1 = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 11), leftWinMat);
      leftWin1.position.set(-12, 4.5, 5.5);
      leftWin1.lookAt(0, 1, 0);
      envScene.add(leftWin1);

      const leftWin2 = new THREE.Mesh(
        new THREE.PlaneGeometry(4.5, 10),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 3.5, 3.3) })
      );
      leftWin2.position.set(-7.5, 5.5, 11);
      leftWin2.lookAt(0, 1, 0);
      envScene.add(leftWin2);

      // 4. Soft cooler HDR rim window on the RIGHT-BACK
      const rightWin = new THREE.Mesh(
        new THREE.PlaneGeometry(4.0, 9),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 2.2, 2.5) })
      );
      rightWin.position.set(12, 4.0, -3.0);
      rightWin.lookAt(0, 1, 0);
      envScene.add(rightWin);

      // 5. Soft overhead studio skylight strip
      const skylight = new THREE.Mesh(
        new THREE.PlaneGeometry(9, 4),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.15, 2.05) })
      );
      skylight.position.set(-1.5, 13, 2);
      skylight.lookAt(0, 0, 0);
      envScene.add(skylight);

      const rt = pmrem.fromScene(envScene, 0.03);
      if (this._envRenderTarget) this._envRenderTarget.dispose();
      this._envRenderTarget = rt;
      this.scene.environment = rt.texture;

      roomGeo.dispose();
      roomMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      leftWin1.geometry.dispose();
      leftWinMat.dispose();
      leftWin2.geometry.dispose();
      leftWin2.material.dispose();
      rightWin.geometry.dispose();
      rightWin.material.dispose();
      skylight.geometry.dispose();
      skylight.material.dispose();
    };

    // Immediate fallback env on frame 1, then replace with real 360° indoor studio HDRI (.hdr)
    buildHdrStudioEnv(null);

    const hdrLoader = new HDRLoader();
    hdrLoader.setDataType(THREE.HalfFloatType);
    this.envReadyPromise = new Promise((resolve) => {
      hdrLoader.load(
        'assets/studio.hdr',
        (hdrTex) => {
          // Wrap 360° HDRI in a sky sphere and pre-blur via PMREM sigma=0.055 so reflections look soft & porcelain-like (no sharp mirror window edges!)
          hdrTex.mapping = THREE.EquirectangularReflectionMapping;
          const blurScene = new THREE.Scene();
          const sphereGeo = new THREE.SphereGeometry(20, 48, 24);
          const sphereMat = new THREE.MeshBasicMaterial({
            map: hdrTex,
            side: THREE.BackSide
          });
          blurScene.add(new THREE.Mesh(sphereGeo, sphereMat));

          const rt = pmrem.fromScene(blurScene, 0.055);
          if (this._envRenderTarget) this._envRenderTarget.dispose();
          this._envRenderTarget = rt;
          this.scene.environment = rt.texture;
          this.scene.environmentRotation.y = 0.65;

          sphereGeo.dispose();
          sphereMat.dispose();
          hdrTex.dispose();
          pmrem.dispose();
          resolve();
        },
        undefined,
        () => {
          // Graceful fallback if HDR fails to load
          pmrem.dispose();
          resolve();
        }
      );
    });
  }

  _initObjects() {
    this.wheelGroup = new THREE.Group();
    this.scene.add(this.wheelGroup);

    this._createTable();
    this._createBase();
    this._createWheelHead();
    this._createClay();
  }

  _createClay() {
    this.clay = new ClayPot();
    // Clay sits directly on the wheel top (y = 0) and rotates at the exact same speed as the wheel
    this.wheelGroup.add(this.clay.mesh);

    // Subtle wet slip contact ring on the wheel surface right under the clay base
    const slipCanvas = document.createElement('canvas');
    slipCanvas.width = 256;
    slipCanvas.height = 256;
    const sctx = slipCanvas.getContext('2d');
    const sgrad = sctx.createRadialGradient(128, 128, 62, 128, 128, 124);
    sgrad.addColorStop(0, 'rgba(42, 32, 22, 0.72)');
    sgrad.addColorStop(0.55, 'rgba(95, 78, 60, 0.38)');
    sgrad.addColorStop(0.85, 'rgba(130, 112, 92, 0.14)');
    sgrad.addColorStop(1, 'rgba(130, 112, 92, 0)');
    sctx.fillStyle = sgrad;
    sctx.fillRect(0, 0, 256, 256);

    const slipTex = new THREE.CanvasTexture(slipCanvas);
    const slipGeo = new THREE.PlaneGeometry(2.75, 2.75);
    slipGeo.rotateX(-Math.PI / 2);
    const slipMat = new THREE.MeshBasicMaterial({
      map: slipTex,
      transparent: true,
      depthWrite: false
    });
    this.clayContactRing = new THREE.Mesh(slipGeo, slipMat);
    this.clayContactRing.position.y = 0.003;
    this.wheelGroup.add(this.clayContactRing);

    // Rich dark-stained walnut wood gallery pedestal (shown in 360° showcase & paint modes)
    const pedLoader = new THREE.TextureLoader();
    const pedWood = pedLoader.load('assets/tahta.jpeg');
    pedWood.colorSpace = THREE.SRGBColorSpace;
    pedWood.wrapS = THREE.MirroredRepeatWrapping;
    pedWood.wrapT = THREE.MirroredRepeatWrapping;
    pedWood.repeat.set(1.6, 1.0);
    const pedBump = pedLoader.load('assets/tahta_deepth.jpeg');
    pedBump.wrapS = THREE.MirroredRepeatWrapping;
    pedBump.wrapT = THREE.MirroredRepeatWrapping;
    pedBump.repeat.set(1.6, 1.0);

    const pedGeo = new THREE.CylinderGeometry(1.75, 1.92, 0.42, 72);
    const pedMat = new THREE.MeshStandardMaterial({
      color: 0x5c3c26,
      map: pedWood,
      bumpMap: pedBump,
      bumpScale: 0.024,
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.18
    });
    this.showcasePedestal = new THREE.Mesh(pedGeo, pedMat);
    this.showcasePedestal.position.y = -0.21;
    this.showcasePedestal.receiveShadow = true;
    this.showcasePedestal.castShadow = true;
    this.showcasePedestal.visible = false;
    this.wheelGroup.add(this.showcasePedestal);

    // Soft ambient-occlusion grounding ring on top of the walnut pedestal right under the ceramic foot
    const pAoGeo = new THREE.PlaneGeometry(2.8, 2.8);
    pAoGeo.rotateX(-Math.PI / 2);
    this.pedestalAoMat = new THREE.MeshBasicMaterial({
      map: slipTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false
    });
    this.pedestalAoMesh = new THREE.Mesh(pAoGeo, this.pedestalAoMat);
    this.pedestalAoMesh.position.y = 0.004;
    this.pedestalAoMesh.visible = false;
    this.wheelGroup.add(this.pedestalAoMesh);
  }

  _createDustMotes() {
    // Soft out-of-focus bokeh dust sprite texture
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(255, 250, 236, 0.95)');
    g.addColorStop(0.35, 'rgba(255, 244, 220, 0.45)');
    g.addColorStop(0.75, 'rgba(255, 238, 206, 0.12)');
    g.addColorStop(1, 'rgba(255, 238, 206, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);

    const dustTex = new THREE.CanvasTexture(c);

    const count = 64;
    const positions = new Float32Array(count * 3);
    this._dustSeeds = new Float32Array(count * 4); // baseX, baseY, baseZ, phase

    for (let i = 0; i < count; i++) {
      // Spread gently across sunlit studio air (mostly mid-back behind & beside the clay)
      const x = (Math.random() - 0.5) * 7.5;
      const y = 0.2 + Math.random() * 5.8;
      const z = -4.2 + Math.random() * 4.4;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      this._dustSeeds[i * 4] = x;
      this._dustSeeds[i * 4 + 1] = y;
      this._dustSeeds[i * 4 + 2] = z;
      this._dustSeeds[i * 4 + 3] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);

    const mat = new THREE.PointsMaterial({
      map: dustTex,
      size: 0.13,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.dustPoints = new THREE.Points(geo, mat);
    this._dustTime = 0;
    this.scene.add(this.dustPoints);
  }

  _createKilnSparks() {
    // Glowing fiery orange-gold kiln embers & sparks rising during 1050°C firing
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 28);
    g.addColorStop(0, 'rgba(255, 252, 210, 1)');
    g.addColorStop(0.28, 'rgba(255, 168, 48, 0.92)');
    g.addColorStop(0.65, 'rgba(240, 74, 16, 0.42)');
    g.addColorStop(1, 'rgba(200, 32, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);

    const sparkTex = new THREE.CanvasTexture(c);
    const count = 88;
    const positions = new Float32Array(count * 3);
    this._sparkSeeds = new Float32Array(count * 4); // angle, radius, yOffset, speed

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 0.75 + Math.random() * 2.4;
      const yOff = Math.random() * 4.5;
      const spd = 0.85 + Math.random() * 1.4;
      this._sparkSeeds[i * 4] = angle;
      this._sparkSeeds[i * 4 + 1] = radius;
      this._sparkSeeds[i * 4 + 2] = yOff;
      this._sparkSeeds[i * 4 + 3] = spd;

      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = yOff;
      positions[i * 3 + 2] = Math.sin(angle) * radius;
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);

    this.sparkMat = new THREE.PointsMaterial({
      map: sparkTex,
      size: 0.16,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.sparkPoints = new THREE.Points(geo, this.sparkMat);
    this.sparkPoints.visible = false;
    this.scene.add(this.sparkPoints);
  }

  _setBackdrop(src) {
    if (!this.bgImageEl) return;
    if (this.bgImageEl.getAttribute('src') !== src) {
      this.bgImageEl.setAttribute('src', src);
    }
  }

  _createToolGuide() {
    // Translucent 3D band that hugs the exact clay radius & height where the active tool is working
    const bandGeo = new THREE.CylinderGeometry(1, 1, 1, 64, 1, true);
    this.guideBandMat = new THREE.MeshBasicMaterial({
      color: 0xffe4be,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.guideBand = new THREE.Mesh(bandGeo, this.guideBandMat);

    // Subtle delicate center ring line inside the band
    const lineGeo = new THREE.TorusGeometry(1, 0.01, 8, 64);
    lineGeo.rotateX(Math.PI / 2);
    this.guideLineMat = new THREE.MeshBasicMaterial({
      color: 0xfff6e8,
      transparent: true,
      opacity: 0.42,
      depthWrite: false
    });
    this.guideLine = new THREE.Mesh(lineGeo, this.guideLineMat);

    this.guideGroup = new THREE.Group();
    this.guideGroup.add(this.guideBand);
    this.guideGroup.add(this.guideLine);
    this.guideGroup.visible = false;
    this.scene.add(this.guideGroup);
  }

  _updateGuideVisual(worldY, clientX, clientY, isTouch) {
    const cfg = TOOL_GUIDE_CONFIG[this.activeTool] || TOOL_GUIDE_CONFIG.hand;
    const clampedY = THREE.MathUtils.clamp(worldY, 0.04, Math.max(0.08, this.clay.height - 0.02));
    const r = this.clay.getRadiusAtHeight(clampedY) + 0.026;
    const bandH = Math.min(cfg.bandHeight, this.clay.height * 0.65);

    this._guideY = clampedY;
    this._guideVisible = true;
    this.guideGroup.visible = true;
    this.guideGroup.position.y = clampedY;
    this.guideBand.scale.set(r, bandH, r);
    this.guideLine.scale.set(r, 1, r);

    if (this.toolCursorEl && clientX != null && clientY != null) {
      const rect = this.stageEl.getBoundingClientRect();
      const lx = clientX - rect.left;
      const ly = clientY - rect.top;
      // Offset upward on touch so the user's finger doesn't hide the active tool icon
      const offsetY = isTouch ? -44 : -26;
      const offsetX = isTouch ? 0 : 22;
      this.toolCursorEl.style.transform = `translate3d(${Math.round(lx + offsetX - 17)}px, ${Math.round(ly + offsetY - 17)}px, 0)`;
      this.toolCursorEl.classList.add('is-visible');
    }
  }

  _hideGuideVisual() {
    this._guideVisible = false;
    if (this.guideGroup) {
      this.guideGroup.visible = false;
    }
    if (this.toolCursorEl) {
      this.toolCursorEl.classList.remove('is-visible');
    }
  }

  _createTable() {
    const loader = new THREE.TextureLoader();
    const woodMap = loader.load('assets/tahta.jpeg');
    woodMap.colorSpace = THREE.SRGBColorSpace;
    woodMap.wrapS = THREE.MirroredRepeatWrapping;
    woodMap.wrapT = THREE.MirroredRepeatWrapping;
    woodMap.repeat.set(1.4, 1.15);
    woodMap.anisotropy = 8;

    const woodDepth = loader.load('assets/tahta_deepth.jpeg');
    woodDepth.wrapS = THREE.MirroredRepeatWrapping;
    woodDepth.wrapT = THREE.MirroredRepeatWrapping;
    woodDepth.repeat.set(1.4, 1.15);
    woodDepth.anisotropy = 8;

    const tableMat = new THREE.MeshStandardMaterial({
      map: woodMap,
      bumpMap: woodDepth,
      bumpScale: 0.085,
      displacementMap: woodDepth,
      displacementScale: 0.032,
      displacementBias: -0.032,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.14
    });

    // Foreground rustic wooden worktable (lightweight geometry + crisp depth bump for 60 FPS mobile)
    const tableWidth = 16.0;
    const tableHeight = 0.6;
    const tableDepth = 11.5;
    const geo = new THREE.BoxGeometry(tableWidth, tableHeight, tableDepth, 16, 1, 12);
    this.tableMesh = new THREE.Mesh(geo, tableMat);
    // Top face sits at TABLE_TOP_Y (-0.88); extends cleanly to the very bottom of tall portrait viewports
    this.tableMesh.position.set(0, TABLE_TOP_Y - tableHeight * 0.5, 3.6);
    this.tableMesh.receiveShadow = true;
    this.scene.add(this.tableMesh);

    // Soft ambient-occlusion contact shadow directly under the wheel base
    const aoCanvas = document.createElement('canvas');
    aoCanvas.width = 256;
    aoCanvas.height = 256;
    const aoCtx = aoCanvas.getContext('2d');
    const aoGrad = aoCtx.createRadialGradient(128, 128, 30, 128, 128, 124);
    aoGrad.addColorStop(0, 'rgba(14, 9, 5, 0.86)');
    aoGrad.addColorStop(0.55, 'rgba(14, 9, 5, 0.48)');
    aoGrad.addColorStop(1, 'rgba(14, 9, 5, 0)');
    aoCtx.fillStyle = aoGrad;
    aoCtx.fillRect(0, 0, 256, 256);

    const aoTex = new THREE.CanvasTexture(aoCanvas);
    const aoGeo = new THREE.PlaneGeometry(5.2, 5.2);
    aoGeo.rotateX(-Math.PI / 2);
    const aoMat = new THREE.MeshBasicMaterial({
      map: aoTex,
      transparent: true,
      depthWrite: false
    });
    this.aoMesh = new THREE.Mesh(aoGeo, aoMat);
    this.aoMesh.position.set(0.18, TABLE_TOP_Y + 0.004, 0.08);
    this.scene.add(this.aoMesh);
  }

  _createBase() {
    const tex = createBaseMetalTextures();
    const baseMat = new THREE.MeshStandardMaterial({
      map: tex.map,
      roughnessMap: tex.roughnessMap,
      bumpMap: tex.bumpMap,
      bumpScale: 0.012,
      roughness: 0.46,
      metalness: 0.55,
      envMapIntensity: 0.9
    });

    // Tapered dark-blue cast-metal base with small seated lip on the table
    const yBottom = TABLE_TOP_Y;
    const yTop = -WHEEL_THICKNESS;
    const points = [
      new THREE.Vector2(0.01, yBottom),
      new THREE.Vector2(BASE_BOTTOM_RADIUS + 0.03, yBottom),
      new THREE.Vector2(BASE_BOTTOM_RADIUS + 0.03, yBottom + 0.05),
      new THREE.Vector2(BASE_BOTTOM_RADIUS, yBottom + 0.07),
      new THREE.Vector2(BASE_TOP_RADIUS, yTop - 0.03),
      new THREE.Vector2(BASE_TOP_RADIUS - 0.04, yTop),
      new THREE.Vector2(0.01, yTop)
    ];

    const geo = new THREE.LatheGeometry(points, 96);
    this.baseMesh = new THREE.Mesh(geo, baseMat);
    this.baseMesh.castShadow = true;
    this.baseMesh.receiveShadow = true;
    this.scene.add(this.baseMesh);
  }

  _createWheelHead() {
    this.wheelHeadGroup = new THREE.Group();
    this.wheelGroup.add(this.wheelHeadGroup);

    const topTex = createWheelTopTextures();
    const rimTex = createWheelRimTextures();

    const topMat = new THREE.MeshStandardMaterial({
      map: topTex.map,
      roughnessMap: topTex.roughnessMap,
      bumpMap: topTex.bumpMap,
      bumpScale: 0.014,
      metalness: 0.86,
      roughness: 0.28,
      envMapIntensity: 1.15
    });

    const rimMat = new THREE.MeshStandardMaterial({
      map: rimTex.map,
      roughnessMap: rimTex.roughnessMap,
      bumpMap: rimTex.bumpMap,
      bumpScale: 0.008,
      metalness: 0.88,
      roughness: 0.26,
      envMapIntensity: 1.2
    });

    const bevel = 0.045;
    const r = WHEEL_RADIUS;
    const h = WHEEL_THICKNESS;

    // 1. Chamfered outer rim (LatheGeometry from bottom underside to top bevel)
    const rimPoints = [
      new THREE.Vector2(BASE_TOP_RADIUS - 0.1, -h),
      new THREE.Vector2(r - bevel, -h),
      new THREE.Vector2(r, -h + bevel),
      new THREE.Vector2(r, -bevel),
      new THREE.Vector2(r - bevel, 0)
    ];
    const rimGeo = new THREE.LatheGeometry(rimPoints, 96);
    this.wheelRimMesh = new THREE.Mesh(rimGeo, rimMat);
    this.wheelRimMesh.castShadow = true;
    this.wheelRimMesh.receiveShadow = true;
    this.wheelHeadGroup.add(this.wheelRimMesh);

    // 2. Top circular brushed face at y = 0
    const topGeo = new THREE.CircleGeometry(r - bevel + 0.004, 96);
    topGeo.rotateX(-Math.PI / 2);
    const topMesh = new THREE.Mesh(topGeo, topMat);
    topMesh.position.y = 0;
    topMesh.receiveShadow = true;
    this.wheelHeadGroup.add(topMesh);
  }

  /**
   * Returns 0 when wheel is stationary (blocking clay deformation),
   * or a smooth speed-coupled multiplier (0.15 .. 1.45) proportional to wheel spin speed.
   */
  _getSpinShapingFactor() {
    const speedAbs = Math.abs(this.wheelSpeed);
    if (speedAbs < this.minSpinForShaping) return 0;
    const norm = Math.min(1, (speedAbs - this.minSpinForShaping) / 8.5);
    return 0.15 + Math.pow(norm, 0.85) * 1.3;
  }

  _showHint(message) {
    if (!this.hintEl) return;
    this.hintEl.textContent = message;
    this.hintEl.classList.add('is-visible');
    clearTimeout(this._hintTimeout);
    this._hintTimeout = setTimeout(() => {
      this.hintEl.classList.remove('is-visible');
    }, 1700);
  }

  _showSpinHint() {
    this._showHint('Şekil vermek için önce tablayı çevirin');
  }

  _showDryHint() {
    this._showHint('Çamur kurudu — süngerle ıslatın');
  }

  _syncContactRing() {
    if (!this.clayContactRing || !this.clay) return;
    const scale = this.clay.radii[0] / 0.96;
    this.clayContactRing.scale.set(scale, 1, scale);
  }

  _initPointerControls() {
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const centerPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const planeHit = new THREE.Vector3();

    const updateRay = (clientX, clientY) => {
      const rect = this.canvas.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, this.camera);
    };

    const onPointerDown = (e) => {
      if (this.mode === 'paint') {
        this.audio.unlock();
        updateRay(e.clientX, e.clientY);
        const hits = raycaster.intersectObject(this.clay.mesh, false);
        if (hits.length > 0) {
          this._drag.active = true;
          this._drag.mode = 'paint';
          this._drag.pointerId = e.pointerId;
          this._drag.worldY = THREE.MathUtils.clamp(hits[0].point.y, 0.02, this.clay.height);
          // Show live silhouette preview while pressing/aiming; commit cleanly on pointerup!
          this.clay.previewPaintAtHeight(
            this._drag.worldY,
            this.paintColor,
            this.paintPattern,
            this.paintSize
          );
          try {
            this.canvas.setPointerCapture(e.pointerId);
          } catch (_) {}
        }
        return;
      }

      if (this.mode === 'showcase' || this.mode === 'archive') {
        this.audio.unlock();
        this._drag.active = true;
        this._drag.mode = 'showcase';
        this._drag.pointerId = e.pointerId;
        this._drag.lastX = e.clientX;
        this._drag.lastY = e.clientY;
        this._drag.lastTime = performance.now();
        this._showcase.dragging = true;
        this._showcase.yawVel = 0;
        this.canvas.classList.add('is-dragging');
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch (_) {}
        return;
      }

      if (!this.sessionActive || this._drag.active) return;
      this.audio.unlock();
      this._requestGyroIfNeeded();
      updateRay(e.clientX, e.clientY);

      // Priority 1: Touching the clay OR the generous top-rim catch zone enters clay shaping / opening
      const clayHits = raycaster.intersectObject(this.clay.mesh, false);
      const planeOk = raycaster.ray.intersectPlane(centerPlane, planeHit);
      const topR = this.clay.radii[this.clay.profileCount - 1];
      const nearTopRimZone =
        clayHits.length === 0 &&
        planeOk &&
        planeHit.y >= this.clay.height - 0.25 &&
        planeHit.y <= this.clay.height + 0.24 &&
        Math.abs(planeHit.x) <= topR + 0.26;

      if (clayHits.length > 0 || nearTopRimZone) {
        if (this._getSpinShapingFactor() <= 0) {
          this._showSpinHint();
          return;
        }
        if (this.activeTool !== 'sponge' && this.clay.getMoistureEffectiveness(this.activeTool) <= 0) {
          this._showDryHint();
          return;
        }
        const hit = clayHits.length > 0 ? clayHits[0].point : planeHit;
        const startWorldX = planeOk ? planeHit.x : hit.x;
        const startWorldY = THREE.MathUtils.clamp(
          planeOk ? planeHit.y : hit.y,
          0.02,
          this.clay.height
        );
        const side = Math.abs(startWorldX) < 0.08 ? 1 : Math.sign(startWorldX);
        const surfaceR = this.clay.getRadiusAtHeight(startWorldY);

        // If clay is still a solid lump (openProgress < 0.98) and user presses near the top center,
        // enter 'open' mode to hollow out the clay with their thumb!
        const hitTopCenter =
          this.activeTool !== 'sponge' &&
          this.clay.openProgress < 0.98 &&
          startWorldY >= this.clay.height * 0.72 &&
          Math.abs(startWorldX) <= surfaceR * 0.78;

        this._drag.active = true;
        this._drag.mode = hitTopCenter ? 'open' : 'clay';
        // Save sculpting undo snapshot once at the beginning of each clay stroke
        if (this.activeTool !== 'sponge') {
          this.clay.pushUndo();
        }
        this._drag.pointerId = e.pointerId;
        this._drag.lastX = e.clientX;
        this._drag.lastY = e.clientY;
        this._drag.clientX = e.clientX;
        this._drag.clientY = e.clientY;
        this._drag.isTouch = e.pointerType === 'touch';
        this._drag.lastTime = performance.now();
        this._drag.claySide = side;
        this._drag.worldX = startWorldX;
        this._drag.worldY = startWorldY;
        this._drag.prevWorldX = startWorldX;
        this._drag.prevWorldY = startWorldY;
        this._drag.frameMotion = 0;
        // Anchor target radius to current surface radius so touching front face never snaps/jumps
        this._drag.grabRadiusOffset = surfaceR - startWorldX * side;

        this._updateGuideVisual(startWorldY, e.clientX, e.clientY, this._drag.isTouch);

        this.canvas.classList.add('is-shaping');
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch (_) {}
        return;
      }

      // Priority 2: Spinning ONLY activates on the front rim / bottom spin band (never near the vase/top disc)
      const rect = this.canvas.getBoundingClientRect();
      const relY = (e.clientY - rect.top) / rect.height;
      const rimHits = raycaster.intersectObjects([this.wheelRimMesh, this.baseMesh], false);
      const inBottomSpinBand = relY >= 0.855 || (rimHits.length > 0 && relY >= 0.825);
      if (inBottomSpinBand) {
        if (this.wheelIndicatorEl && !this.wheelIndicatorEl.classList.contains('is-dismissed')) {
          this.wheelIndicatorEl.classList.add('is-dismissed');
        }
        this._drag.active = true;
        this._drag.mode = 'wheel';
        this._drag.pointerId = e.pointerId;
        this._drag.lastX = e.clientX;
        this._drag.lastTime = performance.now();
        this._drag.smoothedVel = 0;
        this._drag.totalWheelMove = 0;
        // Do NOT snap wheelSpeed to 0 immediately; gently brake if held still, or take over on swipe
        this.spinHoldTimer = 0;
        this._braking = true;

        this.canvas.classList.add('is-dragging');
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch (_) {}
        return;
      }

      // Priority 3: Dragging in empty background space smoothly orbits camera & stays at that angle!
      // Double-tapping in empty space smoothly resets camera back to center.
      const now = performance.now();
      if (now - this._camOrbit.lastEmptyTapTime < 300) {
        this._camOrbit.targetYaw = 0;
        this._camOrbit.targetPitch = 0;
        this._camOrbit.lastEmptyTapTime = 0;
        return;
      }
      this._camOrbit.lastEmptyTapTime = now;

      this._drag.active = true;
      this._drag.mode = 'camera';
      this._drag.pointerId = e.pointerId;
      this._drag.lastX = e.clientX;
      this._drag.lastY = e.clientY;
      this._drag.lastTime = now;
      this.canvas.classList.add('is-dragging');
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
    };

    const onPointerMove = (e) => {
      if (this.mode === 'paint') {
        if (!this._drag.active || e.pointerId !== this._drag.pointerId) return;
        updateRay(e.clientX, e.clientY);
        if (raycaster.ray.intersectPlane(centerPlane, planeHit)) {
          const y = THREE.MathUtils.clamp(planeHit.y, 0.02, this.clay.height);
          this._drag.worldY = y;
          // Slide live ghost silhouette smoothly up/down to aim exact pattern placement
          this.clay.previewPaintAtHeight(y, this.paintColor, this.paintPattern, this.paintSize);
        }
        return;
      }

      if (this.mode === 'showcase' || this.mode === 'archive') {
        if (!this._drag.active || e.pointerId !== this._drag.pointerId) return;
        const now = performance.now();
        const dx = e.clientX - this._drag.lastX;
        const dy = e.clientY - this._drag.lastY;
        const dt = Math.max((now - this._drag.lastTime) / 1000, 0.004);
        const rect = this.canvas.getBoundingClientRect();

        // Smooth 360° horizontal inspection + generous vertical tilt (in archive mode, peek both underneath and inside!)
        const dYaw = (dx / Math.max(rect.width, 1)) * Math.PI * 2.2;
        this.wheelGroup.rotation.y += dYaw;
        this._showcase.yawVel = THREE.MathUtils.clamp(dYaw / dt, -10, 10);
        const minPitch = this.mode === 'archive' ? -1.45 : -0.15;
        const maxPitch = this.mode === 'archive' ? 1.75 : 1.35;
        this._showcase.pitch = THREE.MathUtils.clamp(
          this._showcase.pitch + (dy / Math.max(rect.height, 1)) * 2.4,
          minPitch,
          maxPitch
        );

        this._drag.lastX = e.clientX;
        this._drag.lastY = e.clientY;
        this._drag.lastTime = now;
        return;
      }

      if (!this.sessionActive) {
        this._hideGuideVisual();
        return;
      }
      // Desktop hover preview: show active tool icon + 3D contact ring when hovering over clay
      if (!this._drag.active) {
        if (e.pointerType === 'mouse') {
          updateRay(e.clientX, e.clientY);
          const hoverHits = raycaster.intersectObject(this.clay.mesh, false);
          if (hoverHits.length > 0) {
            this._updateGuideVisual(hoverHits[0].point.y, e.clientX, e.clientY, false);
          } else {
            this._hideGuideVisual();
          }
        }
        return;
      }
      if (e.pointerId !== this._drag.pointerId) return;

      const now = performance.now();
      const dx = e.clientX - this._drag.lastX;
      const dy = e.clientY - this._drag.lastY;
      const dt = Math.max((now - this._drag.lastTime) / 1000, 0.004);
      const stageW = Math.max(this.canvas.getBoundingClientRect().width, 1);

      if (this._drag.mode === 'open') {
        const spinFactor = this._getSpinShapingFactor();
        if (spinFactor <= 0) {
          this._showSpinHint();
        } else {
          this._drag.clientX = e.clientX;
          this._drag.clientY = e.clientY;
          const moveDist = Math.hypot(dx, dy) / stageW;
          this._drag.frameMotion = Math.min(1, this._drag.frameMotion + moveDist * 14);
          this._updateGuideVisual(
            this.clay.height,
            e.clientX,
            e.clientY,
            e.pointerType === 'touch'
          );
        }
      } else if (this._drag.mode === 'clay') {
        const spinFactor = this._getSpinShapingFactor();
        if (spinFactor <= 0) {
          this._showSpinHint();
        } else {
          updateRay(e.clientX, e.clientY);
          if (raycaster.ray.intersectPlane(centerPlane, planeHit)) {
            const worldX = planeHit.x;
            const worldY = THREE.MathUtils.clamp(planeHit.y, 0.02, this.clay.height);
            const dxWorld = worldX - this._drag.worldX;
            const dyWorld = worldY - this._drag.worldY;

            // Natural vertical finger pull-up / press-down ONLY for Hand (Rib glides up/down to straighten walls without altering height)
            const canStretchVertically = this.activeTool === 'hand';
            if (
              canStretchVertically &&
              Math.abs(dyWorld) > Math.abs(dxWorld) * 1.25 &&
              Math.abs(dyWorld) > 0.002
            ) {
              const verticalScale = dyWorld > 0 ? 0.42 : 0.48;
              const movedH = this.clay.adjustHeight(dyWorld * verticalScale * spinFactor);
              if (movedH) {
                this.clay.setMoisture(
                  this.clay.moisture - Math.abs(dyWorld) * 0.018
                );
              }
            }

            this._drag.worldX = worldX;
            this._drag.worldY = THREE.MathUtils.clamp(worldY, 0.02, this.clay.height);
            this._drag.clientX = e.clientX;
            this._drag.clientY = e.clientY;
            this._drag.isTouch = e.pointerType === 'touch';

            const moveDist = Math.hypot(dx, dy) / stageW;
            this._drag.frameMotion = Math.min(1, this._drag.frameMotion + moveDist * 14);
            this._updateGuideVisual(
              this._drag.worldY,
              e.clientX,
              e.clientY,
              this._drag.isTouch
            );
          }
        }
      } else if (this._drag.mode === 'camera') {
        // Dragging empty background peeks around the 3D clay & stays where released
        const stageH = Math.max(this.canvas.getBoundingClientRect().height, 1);
        this._camOrbit.targetYaw = THREE.MathUtils.clamp(
          this._camOrbit.targetYaw - (dx / stageW) * 2.6,
          -1,
          1
        );
        // Dragging down tilts camera higher so you can look right inside the hollow vessel!
        this._camOrbit.targetPitch = THREE.MathUtils.clamp(
          this._camOrbit.targetPitch + (dy / stageH) * 2.8,
          -0.35,
          1.25
        );
      } else if (this._drag.mode === 'wheel') {
        this._drag.totalWheelMove += Math.abs(dx);
        if (this._drag.totalWheelMove > 4) {
          this._braking = false;
          const dAngle = (dx / stageW) * Math.PI * 2.4;
          this.wheelGroup.rotation.y += dAngle;

          const instantVel = THREE.MathUtils.clamp(
            dAngle / dt,
            -this.maxWheelSpeed,
            this.maxWheelSpeed
          );
          this._drag.smoothedVel = this._drag.smoothedVel * 0.55 + instantVel * 0.45;
        }
      }

      this._drag.lastX = e.clientX;
      this._drag.lastY = e.clientY;
      this._drag.lastTime = now;
    };

    const endDrag = (e) => {
      if (!this._drag.active || e.pointerId !== this._drag.pointerId) return;

      if (this._drag.mode === 'paint') {
        if (e.type === 'pointerup') {
          // Stamp the aimed pattern permanently right where the user released!
          this.clay.paintAtHeight(
            this._drag.worldY,
            this.paintColor,
            this.paintPattern,
            this.paintSize
          );
          this._shapeAudioLevel = Math.max(this._shapeAudioLevel, 0.42);
          this._shapeHeightNorm = THREE.MathUtils.clamp(
            this._drag.worldY / Math.max(this.clay.height, 0.1),
            0,
            1
          );
        } else {
          this.clay.clearPaintPreview();
        }
      } else if (this._drag.mode === 'showcase') {
        this._showcase.dragging = false;
        const idleMs = performance.now() - this._drag.lastTime;
        if (idleMs > 90) {
          this._showcase.yawVel = 0;
        }
      } else if (this._drag.mode === 'wheel') {
        const idleMs = performance.now() - this._drag.lastTime;
        const didSwipe = this._drag.totalWheelMove > 8 && idleMs <= 95 && Math.abs(this._drag.smoothedVel) >= 0.08;
        if (didSwipe) {
          this.wheelSpeed = this._drag.smoothedVel;
          this.spinHoldTimer = this.spinHoldDuration;
          this._braking = false;
          // Show one-time onboarding tip the first time user spins a solid clay mound
          if (!this._openHintShown && this.clay.openProgress < 0.2) {
            this._openHintShown = true;
            this._showHint('İçini açmak için üst ortasına basılı tut');
          }
        } else {
          // Smoothly slow down to a stop over ~1.5-2 seconds instead of snapping dead
          this.spinHoldTimer = 0;
          this._braking = true;
        }
      }

      this._drag.active = false;
      this._drag.mode = null;
      this._drag.pointerId = null;
      this.canvas.classList.remove('is-dragging', 'is-shaping');
      if (e.pointerType !== 'mouse') {
        this._hideGuideVisual();
      }
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}
    };

    this.canvas.addEventListener('pointerdown', onPointerDown);
    this.canvas.addEventListener('pointermove', onPointerMove);
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('pointerleave', () => {
      if (!this._drag.active) this._hideGuideVisual();
    });
  }

  _initParallax() {
    const onOrientation = (e) => {
      if (e.gamma == null || e.beta == null) return;
      this._parallax.gyroReady = true;
      if (this._parallax.baseBeta === null) {
        this._parallax.baseBeta = e.beta;
      }
      // Calm, refined phone tilt range (±34° horizontal, ±26° vertical) for smooth 3D gyro parallax
      this._parallax.targetX = THREE.MathUtils.clamp(e.gamma / 34, -1, 1);
      const dBeta = e.beta - this._parallax.baseBeta;
      this._parallax.targetY = THREE.MathUtils.clamp(dBeta / 26, -1, 1);
    };
    this._onOrientation = onOrientation;

    // Non-iOS devices (Android etc.) allow listening immediately without permission prompt
    if (
      typeof window !== 'undefined' &&
      'DeviceOrientationEvent' in window &&
      typeof DeviceOrientationEvent.requestPermission !== 'function'
    ) {
      window.addEventListener('deviceorientation', onOrientation, { passive: true });
      this._parallax.gyroGranted = true;
    }

    // Subtle desktop mouse parallax when hovering (does not fight with drag-orbit)
    window.addEventListener(
      'pointermove',
      (e) => {
        if (this._parallax.gyroReady || this._drag.active || e.pointerType !== 'mouse') return;
        const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
        const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
        this._parallax.targetX = nx * 0.4;
        this._parallax.targetY = ny * 0.25;
      },
      { passive: true }
    );
  }

  _requestGyroIfNeeded() {
    if (this._parallax.gyroGranted) return;
    if (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    ) {
      DeviceOrientationEvent.requestPermission()
        .then((res) => {
          if (res === 'granted') {
            this._parallax.gyroGranted = true;
            window.addEventListener('deviceorientation', this._onOrientation, { passive: true });
          }
        })
        .catch(() => {});
    }
  }

  /**
   * Controls continuous Uzat (+1), Bastır (-1), or stop (0).
   * Requires the wheel to be spinning; rate scales with wheel speed.
   */
  setHeightAction(dir) {
    this.audio.unlock();
    this._heightAction = dir;
    if (dir !== 0) {
      const spinFactor = this._getSpinShapingFactor();
      if (spinFactor <= 0) {
        this._heightAction = 0;
        this._showSpinHint();
        return;
      }
      if (this.clay.getMoistureEffectiveness('hand') <= 0) {
        this._heightAction = 0;
        this._showDryHint();
        return;
      }
      this._heightActionStartTime = performance.now();
      this.clay.pushUndo();
      // Fine, controllable micro-step on single tap
      const moved = this.clay.adjustHeight(dir * 0.018 * spinFactor);
      if (moved) {
        this._syncContactRing();
        this._shapeAudioLevel = Math.max(this._shapeAudioLevel, 0.38 * Math.min(1.1, spinFactor));
        this._shapeHeightNorm = dir > 0 ? 0.72 : 0.35;
      }
    }
  }

  setTool(tool) {
    this.activeTool = tool;
    const cfg = TOOL_GUIDE_CONFIG[tool] || TOOL_GUIDE_CONFIG.hand;
    if (this.guideBandMat) {
      this.guideBandMat.color.setHex(cfg.color);
      this.guideBandMat.opacity = cfg.opacity;
    }
    if (this.guideLineMat) {
      this.guideLineMat.color.setHex(cfg.color);
    }
    if (this.toolCursorEl) {
      this.toolCursorEl.dataset.tool = tool;
      this.toolCursorEl.innerHTML = cfg.svg;
    }
  }

  setClaySize(sizeKey) {
    this.audio.unlock();
    this.clay.setSize(sizeKey, true);
  }

  setClayType(typeKey) {
    this.audio.unlock();
    this.clay.setClayType(typeKey, true);
  }

  startSession() {
    this.audio.unlock();
    this._requestGyroIfNeeded();
    this.mode = 'play';
    this.sessionActive = true;
    this._targetCamDist = PLAY_CAMERA_DISTANCE;
    this.clay.setMoisture(1.0);
    this.wheelSpeed = 0;
    this.spinHoldTimer = 0;
    this._braking = false;
    this._setBackdrop('assets/atolye.jpg');
    this._setStudioWheelVisible(true, false, true);
    if (this.sparkPoints) this.sparkPoints.visible = false;
    if (this._orderGuideGroup) {
      this._orderGuideGroup.visible = this._orderGuideEnabled;
    }
    const rect = this.stageEl.getBoundingClientRect();
    this._updateCameraProjection(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)));
  }

  enterSetupMode() {
    this.mode = 'setup';
    this.sessionActive = false;
    this._targetCamDist = SETUP_CAMERA_DISTANCE;
    this._heightAction = 0;
    this.wheelSpeed = 0;
    this.spinHoldTimer = 0;
    this._braking = false;
    this._camOrbit.targetYaw = 0;
    this._camOrbit.targetPitch = 0;
    this._showcase.peekBottom = false;
    this._showcase.peekProgress = 0;
    this.clay.mesh.rotation.x = 0;
    this.clay.mesh.position.y = 0;
    this.kilnLight.intensity = 0;
    this._hideGuideVisual();
    this._setBackdrop('assets/atolye.jpg');
    this._setStudioWheelVisible(true, false, true);
    if (this.sparkPoints) this.sparkPoints.visible = false;
    if (this._orderGuideGroup) this._orderGuideGroup.visible = false;
    this.clay.reset();
    this._syncContactRing();
    this.audio.setKilnIntensity(0);
    const rect = this.stageEl.getBoundingClientRect();
    this._updateCameraProjection(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)));
  }

  _setStudioWheelVisible(showWheel, showPedestal = !showWheel, showTable = true) {
    if (this.wheelHeadGroup) this.wheelHeadGroup.visible = showWheel;
    if (this.baseMesh) this.baseMesh.visible = showWheel;
    if (this.clayContactRing) this.clayContactRing.visible = showWheel;
    if (this.showcasePedestal) this.showcasePedestal.visible = showPedestal;
    if (this.pedestalAoMesh) this.pedestalAoMesh.visible = showPedestal;
    if (this.tableMesh) this.tableMesh.visible = showTable;
    if (this.aoMesh) this.aoMesh.visible = showTable;
  }

  /**
   * Starts the 1050°C kiln firing transition, then switches into the 360° Showcase scene.
   */
  startFiring(onTempUpdate, onShowcaseReady) {
    this.audio.unlock();
    this.mode = 'firing';
    this.sessionActive = false;
    this._heightAction = 0;
    this.wheelSpeed = 0;
    this.spinHoldTimer = 0;
    this._hideGuideVisual();
    if (this._orderGuideGroup) this._orderGuideGroup.visible = false;
    this._setBackdrop('assets/firin.jpg');
    if (this.sparkPoints) this.sparkPoints.visible = true;
    this._firingElapsed = 0;
    this._onTempUpdate = onTempUpdate;
    this._onShowcaseReady = onShowcaseReady;
    this._targetCamDist = 9.2;
    this._camOrbit.targetYaw = 0;
    this._camOrbit.targetPitch = 0.25;
  }

  _renderCompositeCanvas(targetW, targetH, bgOverrideImg = null, forceCleanBg = false) {
    this.renderer.render(this.scene, this.camera);
    const out = document.createElement('canvas');
    out.width = targetW;
    out.height = targetH;
    const ctx = out.getContext('2d');

    const img = bgOverrideImg && bgOverrideImg.complete && bgOverrideImg.naturalWidth
      ? bgOverrideImg
      : this.bgImageEl;

    if (img && img.complete && img.naturalWidth) {
      const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      const outAspect = targetW / Math.max(1, targetH);
      let dw = targetW, dh = targetH, dx = 0, dy = 0;
      if (imgAspect > outAspect) {
        dw = targetH * imgAspect;
        dx = (targetW - dw) * 0.5;
      } else {
        dh = targetW / imgAspect;
        dy = targetH - dh;
      }
      ctx.filter = forceCleanBg || this.mode === 'archive' ? 'none' : 'blur(6px) brightness(0.68)';
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.filter = 'none';
    } else {
      ctx.fillStyle = '#e6dfd5';
      ctx.fillRect(0, 0, targetW, targetH);
    }

    ctx.drawImage(this.canvas, 0, 0, targetW, targetH);
    return out;
  }

  /**
   * Captures a high-res composite PNG (studio background + 3D ceramic) and downloads it.
   */
  capturePhoto() {
    const out = this._renderCompositeCanvas(this.canvas.width, this.canvas.height);
    const link = document.createElement('a');
    link.download = `zen-ceramic-${Date.now()}.png`;
    link.href = out.toDataURL('image/png');
    link.click();
  }

  /**
   * Captures a clean single-object museum gallery thumbnail (galeri.jpg + ceramic only, no table/pedestal)
   * for the Atölye Arşivi cards.
   */
  captureThumbnail() {
    const prevWheel = this.wheelHeadGroup ? this.wheelHeadGroup.visible : false;
    const prevBase = this.baseMesh ? this.baseMesh.visible : false;
    const prevRing = this.clayContactRing ? this.clayContactRing.visible : false;
    const prevPed = this.showcasePedestal ? this.showcasePedestal.visible : false;
    const prevTable = this.tableMesh ? this.tableMesh.visible : false;
    const prevAo = this.aoMesh ? this.aoMesh.visible : false;
    const prevDust = this.dustPoints ? this.dustPoints.visible : false;
    const prevMode = this.mode;
    const prevMeshY = this.clay.mesh.position.y;
    const prevMeshRotX = this.clay.mesh.rotation.x;

    // Temporarily render clean upright single-product gallery frame
    this.clay.mesh.position.y = 0;
    this.clay.mesh.rotation.x = 0;
    this._setStudioWheelVisible(false, false, false);
    if (this.dustPoints) this.dustPoints.visible = false;
    this.mode = 'archive';
    const rect = this.stageEl.getBoundingClientRect();
    const rw = Math.max(1, Math.round(rect.width));
    const rh = Math.max(1, Math.round(rect.height));
    this._updateCameraProjection(rw, rh);

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const w = 240;
    const h = Math.round(w / Math.max(0.4, aspect));
    const out = this._renderCompositeCanvas(w, h, this._galleryBgImg, true);

    // Restore live showcase scene seamlessly
    this.mode = prevMode;
    this.clay.mesh.position.y = prevMeshY;
    this.clay.mesh.rotation.x = prevMeshRotX;
    if (this.wheelHeadGroup) this.wheelHeadGroup.visible = prevWheel;
    if (this.baseMesh) this.baseMesh.visible = prevBase;
    if (this.clayContactRing) this.clayContactRing.visible = prevRing;
    if (this.showcasePedestal) this.showcasePedestal.visible = prevPed;
    if (this.tableMesh) this.tableMesh.visible = prevTable;
    if (this.aoMesh) this.aoMesh.visible = prevAo;
    if (this.dustPoints) this.dustPoints.visible = prevDust;
    this._updateCameraProjection(rw, rh);
    this.renderer.render(this.scene, this.camera);

    return out.toDataURL('image/jpeg', 0.8);
  }

  enterPaintMode() {
    this.audio.unlock();
    this.mode = 'paint';
    this.sessionActive = false;
    this._hideGuideVisual();
    this._setBackdrop('assets/boyama.jpg');
    this._setStudioWheelVisible(false);
    if (this.sparkPoints) this.sparkPoints.visible = false;
    this._targetCamDist = 8.4;
    this._showcase.pitch = 0.22;
    this._showcase.peekBottom = false;
    this._refreshCameraProjection();
  }

  exitPaintMode() {
    this.mode = 'showcase';
    this._setBackdrop('assets/boyama.jpg');
    this._targetCamDist = 8.0;
    this._showcase.yawVel = 0.34;
    this._showcase.pitch = 0.36;
    this._refreshCameraProjection();
  }

  setPaintColor(hex) {
    this.paintColor = hex;
  }

  setPaintPattern(pattern) {
    this.paintPattern = pattern;
  }

  setPaintSize(scale) {
    this.paintSize = scale;
  }

  fillAllPaint() {
    this.audio.unlock();
    this.clay.fillAllPaint(this.paintColor);
    this._shapeAudioLevel = Math.max(this._shapeAudioLevel, 0.45);
  }

  setGlazeMode(mode) {
    this.clay.setGlazeMode(mode);
  }

  clearPaint() {
    this.clay.clearPaint();
  }

  /**
   * Opens a previously archived 3D ceramic piece ALONE on the museum gallery backdrop
   * (no wheel, no pedestal, no wood table — pure centered 360° inspection!).
   */
  openArchivedPiece(item) {
    this.audio.unlock();
    this.mode = 'archive';
    this.sessionActive = false;
    this._heightAction = 0;
    this.wheelSpeed = 0;
    this.spinHoldTimer = 0;
    this.kilnLight.intensity = 0;
    this._hideGuideVisual();
    this._setBackdrop('assets/galeri.jpg');
    this._setStudioWheelVisible(false, false, false);
    if (this.sparkPoints) this.sparkPoints.visible = false;
    this.clay.importState(item);
    this._targetCamDist = 7.2;
    this._showcase.yawVel = 0.34;
    this._showcase.pitch = 0.28;
    this._showcase.peekBottom = false;
    const rect = this.stageEl.getBoundingClientRect();
    this._updateCameraProjection(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)));
  }

  undoClay() {
    this.audio.unlock();
    if (this.clay.undo()) {
      this._syncContactRing();
    }
  }

  undoPaint() {
    this.audio.unlock();
    this.clay.undoPaint();
  }

  applyArtistStamp(text, style) {
    this.audio.unlock();
    this.clay.applyBottomStamp(text, style);
    // Automatically lift & tilt the ceramic up so the user immediately sees their bottom stamp!
    this._showcase.peekBottom = true;
    this._showHint('Damga basıldı — tekrar dokunup düzeltebilirsin');
  }

  toggleBottomPeek() {
    this._showcase.peekBottom = !this._showcase.peekBottom;
    return this._showcase.peekBottom;
  }

  setBottomPeek(val) {
    this._showcase.peekBottom = Boolean(val);
  }

  /**
   * Global vertical camera elevation slider (0 = low/underside, 1 = high top-down view)
   * Works smoothly across Sculpt (play), Paint, Showcase, and Archive modes!
   */
  setCameraPitchNorm(norm) {
    const n = THREE.MathUtils.clamp(norm, 0, 1);
    if (this.mode === 'archive') {
      this._showcase.pitch = THREE.MathUtils.lerp(-1.55, 1.2, n);
    } else if (this.mode === 'showcase' || this.mode === 'paint') {
      this._showcase.pitch = THREE.MathUtils.lerp(-0.35, 1.45, n);
    } else {
      this._camOrbit.targetPitch = THREE.MathUtils.lerp(-0.25, 1.55, n);
    }
  }

  getCameraPitchNorm() {
    if (this.mode === 'archive') {
      return THREE.MathUtils.clamp((this._showcase.pitch + 1.55) / (1.2 + 1.55), 0, 1);
    }
    if (this.mode === 'showcase' || this.mode === 'paint') {
      return THREE.MathUtils.clamp((this._showcase.pitch + 0.35) / (1.45 + 0.35), 0, 1);
    }
    return THREE.MathUtils.clamp((this._camOrbit.targetPitch + 0.25) / (1.55 + 0.25), 0, 1);
  }

  resetCameraPitch() {
    if (this.mode === 'archive') {
      this._showcase.pitch = 0.28;
    } else if (this.mode === 'showcase') {
      this._showcase.pitch = 0.36;
    } else if (this.mode === 'paint') {
      this._showcase.pitch = 0.22;
    } else {
      this._camOrbit.targetYaw = 0;
      this._camOrbit.targetPitch = 0;
    }
    return this.getCameraPitchNorm();
  }

  clearOrderTarget() {
    if (this._orderGuideGroup) {
      this.scene.remove(this._orderGuideGroup);
      this._orderGuideGroup.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) obj.material.dispose();
      });
      this._orderGuideGroup = null;
    }
  }

  /**
   * Builds a lightweight translucent golden 3D target silhouette guide for Mağaza Modu orders.
   */
  setOrderTarget(order) {
    this.clearOrderTarget();
    if (!order) return;

    const samples = 40;
    const radii = getOrderTargetProfile(order, samples);
    const h = order.targetHeight;
    const pts = [];
    for (let i = 0; i < samples; i++) {
      const t = i / (samples - 1);
      pts.push(new THREE.Vector2(radii[i], t * h));
    }

    const group = new THREE.Group();

    // Soft translucent golden ghost silhouette shell
    const shellGeo = new THREE.LatheGeometry(pts, 48);
    const shellMat = new THREE.MeshBasicMaterial({
      color: 0xffd57a,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const shellMesh = new THREE.Mesh(shellGeo, shellMat);
    group.add(shellMesh);

    // Subtle crisp top-rim target ring so user sees exact target height & mouth width
    const rimR = radii[samples - 1];
    const rimGeo = new THREE.TorusGeometry(rimR, 0.014, 8, 56);
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0xffe49c,
      transparent: true,
      opacity: 0.62,
      depthWrite: false
    });
    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rimMesh.position.y = h;
    group.add(rimMesh);

    // Subtle mid-belly guide ring
    const midIdx = Math.floor(samples * 0.5);
    const midGeo = new THREE.TorusGeometry(radii[midIdx], 0.009, 8, 56);
    midGeo.rotateX(Math.PI / 2);
    const midMat = new THREE.MeshBasicMaterial({
      color: 0xffd57a,
      transparent: true,
      opacity: 0.34,
      depthWrite: false
    });
    const midMesh = new THREE.Mesh(midGeo, midMat);
    midMesh.position.y = h * 0.5;
    group.add(midMesh);

    group.visible = this.mode === 'play' && this._orderGuideEnabled;
    this._orderGuideGroup = group;
    this.scene.add(group);
  }

  setOrderGuideVisible(show) {
    this._orderGuideEnabled = Boolean(show);
    if (this._orderGuideGroup) {
      this._orderGuideGroup.visible = this.mode === 'play' && this._orderGuideEnabled;
    }
  }

  resetClay() {
    this.audio.unlock();
    this.clay.reset();
    this._syncContactRing();
  }

  _updateCameraProjection(w, h) {
    const aspect = w / h;
    // Keep horizontal FOV locked to the 1512x2168 reference when viewport is taller (mobile portrait)
    // so the wheel always spans the same width while filling 100% of the screen vertically.
    if (aspect < STAGE_ASPECT) {
      const refTanHalfV = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV * 0.5));
      const newVFov = THREE.MathUtils.radToDeg(
        2 * Math.atan(refTanHalfV * (STAGE_ASPECT / aspect))
      );
      this.camera.fov = newVFov;
    } else {
      this.camera.fov = CAMERA_FOV;
    }

    this.camera.aspect = aspect;

    // Position the ceramic cleanly above bottom controls in Paint, Showcase, and Archive modes
    const isElevatedView =
      this.mode === 'archive' || this.mode === 'paint' || this.mode === 'showcase';
    const targetX = isElevatedView ? w * 0.5 : w * (TARGET_PIXEL_X / STAGE_WIDTH);
    const targetY =
      this.mode === 'paint'
        ? h * 0.54
        : this.mode === 'showcase'
          ? h * 0.60
          : this.mode === 'archive'
            ? h * 0.58
            : h * (TARGET_PIXEL_Y / STAGE_HEIGHT);
    const offsetX = w * 0.5 - targetX;
    const offsetY = h * 0.5 - targetY;

    this.camera.setViewOffset(w, h, offsetX, offsetY, w, h);
    this.camera.updateProjectionMatrix();
  }

  _refreshCameraProjection() {
    const rect = this.stageEl.getBoundingClientRect();
    this._updateCameraProjection(
      Math.max(1, Math.round(rect.width)),
      Math.max(1, Math.round(rect.height))
    );
  }

  _initResize() {
    const updateSize = () => {
      const rect = this.stageEl.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      this.renderer.setSize(w, h, false);
      this._updateCameraProjection(w, h);
    };

    updateSize();
    this.resizeObserver = new ResizeObserver(updateSize);
    this.resizeObserver.observe(this.stageEl);
    window.addEventListener('resize', updateSize);
  }

  start() {
    const animate = () => {
      this._rafId = requestAnimationFrame(animate);
      const dt = Math.min(this.clock.getDelta(), 0.05);

      // Rotation & phase logic per mode: setup | play | firing | showcase
      if (this.mode === 'setup') {
        this.wheelGroup.rotation.y += 0.42 * dt;
      } else if (this.mode === 'firing') {
        this._firingElapsed += dt;
        const p = Math.min(1, this._firingElapsed / this._firingDuration);
        const eased = p * p * (3 - 2 * p);
        this.wheelGroup.rotation.y += 0.35 * dt;
        this.clay.setFiredProgress(eased);

        // Kiln heat glow & rising fiery sparks
        const heatGlow = Math.sin(eased * Math.PI);
        this.kilnLight.intensity = heatGlow * 10.5;
        this.audio.setKilnIntensity(heatGlow);

        if (this.sparkPoints && this.sparkPoints.visible) {
          this.sparkMat.opacity = Math.min(0.95, heatGlow * 1.15);
          const posAttr = this.sparkPoints.geometry.attributes.position;
          const arr = posAttr.array;
          const seeds = this._sparkSeeds;
          const count = posAttr.count;
          const tFire = this._firingElapsed;
          for (let i = 0; i < count; i++) {
            const s = i * 4;
            const angle = seeds[s] + tFire * (0.7 + (i % 4) * 0.2);
            const r = seeds[s + 1] + Math.sin(tFire * 2.5 + i) * 0.16;
            const y = ((seeds[s + 2] + tFire * seeds[s + 3] * 1.9) % 4.8) - 0.3;
            arr[i * 3] = Math.cos(angle) * r;
            arr[i * 3 + 1] = y;
            arr[i * 3 + 2] = Math.sin(angle) * r;
          }
          posAttr.needsUpdate = true;
        }

        const tempC = Math.round(20 + eased * 1030);
        if (this._onTempUpdate) this._onTempUpdate(tempC, eased);

        if (p >= 1) {
          this.mode = 'showcase';
          this.kilnLight.intensity = 0;
          this.audio.setKilnIntensity(0);
          if (this.sparkPoints) this.sparkPoints.visible = false;
          this._setBackdrop('assets/boyama.jpg');
          this._setStudioWheelVisible(false);
          this._targetCamDist = 8.0;
          this._showcase.yawVel = 0.36;
          this._showcase.pitch = 0.36;
          this._refreshCameraProjection();
          if (this._onShowcaseReady) this._onShowcaseReady();
        }
      } else if (this.mode === 'paint') {
        // Calm, slow rotation while aiming & stamping ceramic patterns
        this.wheelGroup.rotation.y += 0.22 * dt;
      } else if (this.mode === 'showcase' || this.mode === 'archive') {
        if (!this._showcase.dragging) {
          if (this._showcase.peekBottom) {
            // Smoothly align wheel rotation to nearest front-facing 2*PI so bottom stamp is always 100% upright!
            this._showcase.yawVel = 0;
            const twoPi = Math.PI * 2;
            const targetRot = Math.round(this.wheelGroup.rotation.y / twoPi) * twoPi;
            this.wheelGroup.rotation.y +=
              (targetRot - this.wheelGroup.rotation.y) * (1 - Math.exp(-7.0 * dt));
          } else {
            this.wheelGroup.rotation.y += this._showcase.yawVel * dt;
            this._showcase.yawVel = THREE.MathUtils.lerp(
              this._showcase.yawVel,
              0.28,
              1 - Math.exp(-3.2 * dt)
            );
          }
        }
      } else {
        // 'play' mode: Rotate wheel + clay together; smoothly brake over ~1.5s when user touches/holds rim to stop
        const activelySwipingWheel =
          this._drag.active && this._drag.mode === 'wheel' && this._drag.totalWheelMove > 4;
        if (!activelySwipingWheel && Math.abs(this.wheelSpeed) > 0.002) {
          this.wheelGroup.rotation.y += this.wheelSpeed * dt;
          if (this.spinHoldTimer > 0 && !this._braking) {
            this.spinHoldTimer = Math.max(0, this.spinHoldTimer - dt);
          } else {
            const damping = this._braking ? 2.1 : this.wheelFriction;
            this.wheelSpeed *= Math.exp(-damping * dt);
            if (Math.abs(this.wheelSpeed) <= 0.02) {
              this.wheelSpeed = 0;
              this._braking = false;
            }
          }
        }
      }

      // Pressing top center of solid clay lump smoothly opens the hollow cavity!
      if (this._drag.active && this._drag.mode === 'open') {
        const spinFactor = this._getSpinShapingFactor();
        if (spinFactor > 0) {
          const moistureEff = this.clay.getMoistureEffectiveness('hand');
          if (moistureEff <= 0) {
            this._showDryHint();
          } else {
            const openRate = (0.68 + this._drag.frameMotion * 0.55) * Math.min(1.3, spinFactor);
            const opened = this.clay.openCenter(openRate * dt);
            if (opened > 0) {
              this.clay.setMoisture(this.clay.moisture - opened * 0.05);
              this._shapeAudioLevel = Math.max(
                this._shapeAudioLevel,
                0.55 * Math.min(1.1, spinFactor)
              );
              this._shapeHeightNorm = 0.85;
            }
          }
        }
        this._drag.frameMotion *= Math.exp(-16 * dt);
      }

      // Continuous per-frame fingertip clay shaping (tracks target radius + works when holding finger steady against spinning clay!)
      const isTouchingClay = this._drag.active && this._drag.mode === 'clay';
      if (isTouchingClay) {
        const spinFactor = this._getSpinShapingFactor();
        if (spinFactor > 0) {
          const moistureEff = this.clay.getMoistureEffectiveness(this.activeTool);
          if (this.activeTool !== 'sponge' && moistureEff <= 0) {
            this._showDryHint();
          } else {
            const targetR =
              this._drag.worldX * this._drag.claySide + this._drag.grabRadiusOffset;
            const totalDelta = this.clay.applyContinuousTool(
              this.activeTool,
              this._drag.worldY,
              targetR,
              spinFactor,
              dt,
              this._drag.frameMotion
            );

            if (this.activeTool === 'sponge') {
              // Holding or rubbing the wet sponge against spinning clay steadily re-wets it (2x deliberate pace)
              const spongeRate = (0.14 + this._drag.frameMotion * 0.35) * Math.min(1.2, spinFactor);
              this.clay.setMoisture(this.clay.moisture + spongeRate * dt);
              this._shapeAudioLevel = Math.max(
                this._shapeAudioLevel,
                (0.26 + this._drag.frameMotion * 0.35) * Math.min(1.1, spinFactor)
              );
              this._shapeHeightNorm = THREE.MathUtils.clamp(
                this._drag.worldY / Math.max(this.clay.height, 0.1),
                0,
                1
              );
            } else if (totalDelta > 0.0005) {
              // Time-normalized drying while actively shaping (~18-25s of continuous sculpting from 100% -> 0%)
              const deformFactor = Math.min(1, totalDelta * 1.2);
              const dryAmount = (0.016 + deformFactor * 0.026) * dt;
              this.clay.setMoisture(this.clay.moisture - dryAmount);
              const audioBoost = Math.min(1, 0.25 + totalDelta * 1.4 + this._drag.frameMotion * 0.4);
              this._shapeAudioLevel = Math.max(
                this._shapeAudioLevel,
                audioBoost * Math.min(1.1, spinFactor) * Math.max(0.25, moistureEff)
              );
              this._shapeHeightNorm = THREE.MathUtils.clamp(
                this._drag.worldY / Math.max(this.clay.height, 0.1),
                0,
                1
              );
            }
          }
        }
        this._drag.frameMotion *= Math.exp(-16 * dt);
      }

      // Continuous Uzat / Bastır height adjustment after short hold delay (smooth & precise)
      if (this._heightAction !== 0 && performance.now() - this._heightActionStartTime > 120) {
        const spinFactor = this._getSpinShapingFactor();
        if (spinFactor > 0) {
          const moved = this.clay.adjustHeight(this._heightAction * 0.28 * spinFactor * dt);
          if (moved) {
            this._syncContactRing();
            this._shapeAudioLevel = Math.max(
              this._shapeAudioLevel,
              0.38 * Math.min(1.1, spinFactor)
            );
            this._shapeHeightNorm = this._heightAction > 0 ? 0.72 : 0.35;
          }
        }
      }

      // Continuous time-based evaporation (always dries gently in studio air)
      // + extra airflow drying when spinning + faster drying while actively shaping
      const speedAbs = Math.abs(this.wheelSpeed);
      const isSponging =
        this._drag.active &&
        this._drag.mode === 'clay' &&
        this.activeTool === 'sponge' &&
        speedAbs >= this.minSpinForShaping;

      if (this.sessionActive && !isSponging) {
        const spinNorm = Math.min(1, speedAbs / 10);
        const ambientDry = 0.01; // Gentle steady evaporation (~1%/s idle)
        const airflowDry = speedAbs >= this.minSpinForShaping ? 0.012 * spinNorm : 0;
        const activeHeightDry = this._heightAction !== 0 ? 0.018 : 0;
        this.clay.setMoisture(
          this.clay.moisture - (ambientDry + airflowDry + activeHeightDry) * dt
        );
      }

      // Sync moisture bars & droplet color smoothly (0.2% precision for fluid gliding bar)
      const pctStep = Math.round(this.clay.moisture * 500);
      if (pctStep !== this._lastMoisturePct) {
        this._lastMoisturePct = pctStep;
        const frac = pctStep / 500;
        const pct = frac * 100;
        const scaleStr = `scaleX(${frac.toFixed(3)})`;
        if (this.moistureFillEl) {
          this.moistureFillEl.style.transform = scaleStr;
        }
        if (this.moistureBarFillEl) {
          this.moistureBarFillEl.style.transform = scaleStr;
        }
        if (this.moistureDropEl) {
          const dropColor =
            pct < 30 ? '#e85d4a' : pct < 65 ? '#f0ae54' : '#64c8f5';
          this.moistureDropEl.style.fill = dropColor;
        }
        if (this.spongeBtnEl) {
          this.spongeBtnEl.classList.toggle('needs-water', pct < 25);
        }
      }

      // Smoothly decay wet clay shaping audio intensity
      this._shapeAudioLevel *= Math.exp(-9.0 * dt);
      if (this._shapeAudioLevel < 0.005) this._shapeAudioLevel = 0;

      this.audio.update(
        this._shapeAudioLevel,
        this._shapeHeightNorm,
        speedAbs,
        this.activeTool,
        this.clay.moisture
      );

      // Smooth 3D shape morph (S/M/L) & clay color/texture crossfade during setup
      if (this.clay.stepTransitions(dt)) {
        this._syncContactRing();
      }

      // Flush batched clay geometry updates at most once per animation frame
      if (this.clay.flushGeometry()) {
        this._syncContactRing();
        if (this._guideVisible) {
          const cfg = TOOL_GUIDE_CONFIG[this.activeTool] || TOOL_GUIDE_CONFIG.hand;
          const clampedY = THREE.MathUtils.clamp(
            this._guideY,
            0.04,
            Math.max(0.08, this.clay.height - 0.02)
          );
          const r = this.clay.getRadiusAtHeight(clampedY) + 0.026;
          const bandH = Math.min(cfg.bandHeight, this.clay.height * 0.65);
          this.guideGroup.position.y = clampedY;
          this.guideBand.scale.set(r, bandH, r);
          this.guideLine.scale.set(r, 1, r);
        }
      }

      // Smooth cinematic camera zoom transition (setup wide view <-> closer play view)
      const zoomLerp = 1 - Math.exp(-4.2 * dt);
      this._camDist += (this._targetCamDist - this._camDist) * zoomLerp;
      this._baseCamY = this._camDist * this._elevSin;
      this._baseCamZ = this._camDist * this._elevCos;
      this._zoomProgress = THREE.MathUtils.clamp(
        (SETUP_CAMERA_DISTANCE - this._camDist) /
          (SETUP_CAMERA_DISTANCE - PLAY_CAMERA_DISTANCE),
        0,
        1
      );

      // Combine persistent drag-to-peek camera orbit + calm silky hardware gyro parallax
      const pLerp = 1 - Math.exp(-7.5 * dt);
      const gyroLerp = 1 - Math.exp(-3.2 * dt);
      this._camOrbit.curYaw += (this._camOrbit.targetYaw - this._camOrbit.curYaw) * pLerp;
      this._camOrbit.curPitch += (this._camOrbit.targetPitch - this._camOrbit.curPitch) * pLerp;
      this._parallax.curX += (this._parallax.targetX - this._parallax.curX) * gyroLerp;
      this._parallax.curY += (this._parallax.targetY - this._parallax.curY) * gyroLerp;

      // Smooth lift-and-tilt animation when inspecting the bottom Artist's Maker's Stamp!
      const wantPeek =
        (this.mode === 'showcase' || this.mode === 'archive') && this._showcase.peekBottom;
      const targetPeek = wantPeek ? 1 : 0;
      this._showcase.peekProgress +=
        (targetPeek - this._showcase.peekProgress) * (1 - Math.exp(-7.5 * dt));
      const pk = this._showcase.peekProgress;
      if (pk > 0.001) {
        // Lift ceramic cleanly above the walnut pedestal & bottom buttons (scales with wide bowls/plates!)
        const wideClearance = Math.max(1.75, this.clay.getRadiusAtHeight(this.clay.height) * 1.12);
        const liftY = this.mode === 'archive' ? 0.95 : wideClearance;
        this.clay.mesh.position.y = pk * liftY;
        this.clay.mesh.rotation.x = -pk * 1.48;
      } else if (this.clay.mesh.position.y !== 0 || this.clay.mesh.rotation.x !== 0) {
        this.clay.mesh.position.y = 0;
        this.clay.mesh.rotation.x = 0;
      }
      if (this.pedestalAoMat) {
        this.pedestalAoMat.opacity = Math.max(0, 0.78 * (1 - pk * 1.4));
      }

      // Gently illuminate underside when inspecting in Archive mode or peeking at the bottom stamp
      if (this.bottomLight) {
        const wantBottomLight =
          this.mode === 'archive' ? 1.35 : pk > 0.02 ? pk * 1.25 : 0;
        this.bottomLight.intensity +=
          (wantBottomLight - this.bottomLight.intensity) * (1 - Math.exp(-8 * dt));
      }

      const isGalleryView =
        this.mode === 'showcase' || this.mode === 'paint' || this.mode === 'archive';
      const camX = THREE.MathUtils.clamp(
        isGalleryView
          ? this._parallax.curX * 0.42
          : this._camOrbit.curYaw * 2.15 + this._parallax.curX * 0.58,
        -2.6,
        2.6
      );
      const lookY = isGalleryView
        ? this.clay.height * 0.44 + pk * (this.mode === 'archive' ? 0.35 : 0.72)
        : 0;

      let camY;
      let camZ = this._baseCamZ;
      if (this.mode === 'archive') {
        // True spherical vertical orbit so user can inspect BOTH the underside foot & top hollow interior!
        const elevAngle = THREE.MathUtils.clamp(
          0.22 + this._showcase.pitch * 0.82 - this._parallax.curY * 0.16,
          -1.38,
          1.18
        );
        const dist = this._camDist;
        camY = lookY + Math.sin(elevAngle) * dist;
        camZ = Math.cos(elevAngle) * dist;
      } else {
        const pitchOffset = isGalleryView
          ? this._showcase.pitch * 2.15
          : this._camOrbit.curPitch * 2.05;
        const gyroY = isGalleryView ? this._parallax.curY * 0.55 : this._parallax.curY * 0.85;
        camY = THREE.MathUtils.clamp(
          this._baseCamY + pitchOffset - gyroY,
          this._baseCamY - 1.15,
          this._baseCamY + 3.95
        );
      }

      this.camera.position.set(camX, camY, camZ);
      this.camera.lookAt(0, lookY, 0);

      if (this.bgImageEl) {
        const bgScale = (1.1 + this._zoomProgress * 0.08).toFixed(3);
        const bgShiftX = THREE.MathUtils.clamp(-camX * 11, -30, 30).toFixed(2);
        const bgShiftY = THREE.MathUtils.clamp((camY - this._baseCamY) * 9, -20, 22).toFixed(2);
        this.bgImageEl.style.transform = `scale(${bgScale}) translate3d(${bgShiftX}px, ${bgShiftY}px, 0)`;
      }

      // Lazy sunlit studio dust motes floating in the air (zero perf cost: 64 points)
      if (this.dustPoints) {
        this._dustTime += dt;
        const t = this._dustTime;
        const posAttr = this.dustPoints.geometry.attributes.position;
        const arr = posAttr.array;
        const seeds = this._dustSeeds;
        const count = posAttr.count;
        for (let i = 0; i < count; i++) {
          const s = i * 4;
          const phase = seeds[s + 3];
          const p = i * 3;
          arr[p] = seeds[s] + Math.sin(t * 0.32 + phase) * 0.32;
          // Gentle slow upward thermal drift wrapping smoothly inside studio volume
          const rise = (seeds[s + 1] + t * (0.08 + (i % 5) * 0.015)) % 6.0;
          arr[p + 1] = rise;
          arr[p + 2] = seeds[s + 2] + Math.cos(t * 0.25 + phase * 1.3) * 0.22;
        }
        posAttr.needsUpdate = true;
      }

      this.renderer.render(this.scene, this.camera);

      // Lightweight FPS readout (updates DOM only every 400ms so it costs ~0ms)
      this._fpsFrames++;
      const now = performance.now();
      const elapsed = now - this._fpsLastUpdate;
      if (elapsed >= 400) {
        const fps = Math.round((this._fpsFrames * 1000) / elapsed);
        if (this.fpsEl) {
          this.fpsEl.textContent = `${fps} FPS`;
          this.fpsEl.classList.toggle('is-mid', fps >= 30 && fps < 50);
          this.fpsEl.classList.toggle('is-low', fps < 30);
        }
        this._fpsFrames = 0;
        this._fpsLastUpdate = now;
      }
    };
    animate();
  }
}
