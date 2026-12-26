/**
 * Procedural Web Audio synthesizer for realistic wet clay shaping & wheel slip sounds.
 * Zero external audio assets; unlocks automatically on first user pointer gesture.
 */
export class ClayAudio {
  constructor() {
    this.ctx = null;
    this.initialized = false;
    this.masterGain = null;
    this.squishGain = null;
    this.slipGain = null;
    this.squishFilter = null;
    this.slipFilter = null;
    this.wheelGain = null;
    this.wheelFilter = null;

    // Background ambient studio music routed through Web Audio GainNode
    // (critical for iOS Safari, which ignores HTMLAudioElement.volume!)
    this.musicEl = new Audio('assets/music.mp3');
    this.musicEl.loop = true;
    this.musicEl.preload = 'auto';
    this.musicEl.crossOrigin = 'anonymous';
    this.musicTargetVolume = 0.045;
    this.musicEl.volume = this.musicTargetVolume;
    this.musicGain = null;
    this.musicSourceConnected = false;
    this.musicMuted = false;
    this.musicStarted = false;
  }

  _connectMusicGraph() {
    if (this.musicSourceConnected || !this.ctx) return;
    try {
      const src = this.ctx.createMediaElementSource(this.musicEl);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicMuted ? 0 : this.musicTargetVolume;
      src.connect(this.musicGain);
      this.musicGain.connect(this.ctx.destination);
      // Keep element volume at 1.0 when GainNode controls attenuation cleanly on iOS & desktop
      this.musicEl.volume = 1.0;
      this.musicSourceConnected = true;
    } catch (_) {
      this.musicEl.volume = this.musicTargetVolume;
    }
  }

  /**
   * Starts ambient background music on first user gesture (respects mute state).
   */
  ensureMusicPlaying() {
    if (this.musicMuted) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this._connectMusicGraph();
      if (this.musicGain) {
        this.musicGain.gain.setTargetAtTime(this.musicTargetVolume, this.ctx.currentTime, 0.05);
      }
    } else {
      this.musicEl.volume = this.musicTargetVolume;
    }

    if (this.musicStarted && !this.musicEl.paused) return;
    const p = this.musicEl.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        this.musicStarted = true;
      }).catch(() => {});
    } else {
      this.musicStarted = true;
    }
  }

  toggleMusic() {
    this.musicMuted = !this.musicMuted;
    if (this.musicMuted) {
      if (this.musicGain && this.ctx) {
        this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
      this.musicEl.pause();
    } else {
      this.unlock();
      if (this.musicGain && this.ctx) {
        this.musicGain.gain.setTargetAtTime(this.musicTargetVolume, this.ctx.currentTime, 0.05);
      } else {
        this.musicEl.volume = this.musicTargetVolume;
      }
      const p = this.musicEl.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          this.musicStarted = true;
        }).catch(() => {});
      }
    }
    return !this.musicMuted;
  }

  waitForMusicReady(timeoutMs = 2500) {
    return new Promise((resolve) => {
      if (this.musicEl.readyState >= 3) {
        resolve();
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        this.musicEl.removeEventListener('canplay', finish);
        this.musicEl.removeEventListener('canplaythrough', finish);
        this.musicEl.removeEventListener('error', finish);
        resolve();
      };
      this.musicEl.addEventListener('canplay', finish, { once: true });
      this.musicEl.addEventListener('canplaythrough', finish, { once: true });
      this.musicEl.addEventListener('error', finish, { once: true });
      setTimeout(finish, timeoutMs);
    });
  }

  unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this._connectMusicGraph();
      this.ensureMusicPlaying();
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;
      this.masterGain.connect(this.ctx.destination);

      // Shared 2-second looping pink-ish noise buffer (organic wet texture & real kiln fire)
      const sampleRate = this.ctx.sampleRate;
      const length = sampleRate * 2;
      const noiseBuffer = this.ctx.createBuffer(1, length, sampleRate);
      this.noiseBuffer = noiseBuffer;
      const data = noiseBuffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
        b6 = white * 0.115926;
      }

      // Layer 1: Warm wet clay friction / body squish (bandpass ~380-750 Hz)
      const squishSource = this.ctx.createBufferSource();
      squishSource.buffer = noiseBuffer;
      squishSource.loop = true;

      this.squishFilter = this.ctx.createBiquadFilter();
      this.squishFilter.type = 'bandpass';
      this.squishFilter.frequency.value = 460;
      this.squishFilter.Q.value = 1.4;

      this.squishGain = this.ctx.createGain();
      this.squishGain.gain.value = 0;

      squishSource.connect(this.squishFilter);
      this.squishFilter.connect(this.squishGain);
      this.squishGain.connect(this.masterGain);
      squishSource.start();

      // Layer 2: Wet water-slip high shimmer (bandpass ~1600-2800 Hz)
      const slipSource = this.ctx.createBufferSource();
      slipSource.buffer = noiseBuffer;
      slipSource.loop = true;

      this.slipFilter = this.ctx.createBiquadFilter();
      this.slipFilter.type = 'bandpass';
      this.slipFilter.frequency.value = 1900;
      this.slipFilter.Q.value = 2.2;

      this.slipGain = this.ctx.createGain();
      this.slipGain.gain.value = 0;

      slipSource.connect(this.slipFilter);
      this.slipFilter.connect(this.slipGain);
      this.slipGain.connect(this.masterGain);
      slipSource.start();

      // Layer 3: Subtle soft spinning wheel whisper (lowpass ~220 Hz)
      const wheelSource = this.ctx.createBufferSource();
      wheelSource.buffer = noiseBuffer;
      wheelSource.loop = true;

      this.wheelFilter = this.ctx.createBiquadFilter();
      this.wheelFilter.type = 'lowpass';
      this.wheelFilter.frequency.value = 180;

      this.wheelGain = this.ctx.createGain();
      this.wheelGain.gain.value = 0;

      wheelSource.connect(this.wheelFilter);
      this.wheelFilter.connect(this.wheelGain);
      this.wheelGain.connect(this.masterGain);
      wheelSource.start();

      this.initialized = true;
      this._connectMusicGraph();
      this.ensureMusicPlaying();
    } catch (_) {
      this.initialized = false;
    }
  }

  /**
   * Updates wet clay shaping & wheel ambient sound every frame.
   * @param {number} shapeIntensity 0..1 intensity of active clay shaping
   * @param {number} heightNorm 0..1 normalized touch height on clay (modulates pitch)
   * @param {number} wheelSpeedAbs absolute angular velocity of wheel (rad/s)
   * @param {string} tool active tool ('hand' | 'sponge' | 'rib' | 'carve')
   * @param {number} moisture 0..1 clay wetness (1 = wet slip, 0 = dry friction)
   */
  update(shapeIntensity, heightNorm = 0.5, wheelSpeedAbs = 0, tool = 'hand', moisture = 1.0) {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const clampedShape = Math.max(0, Math.min(1, shapeIntensity));
    const spinFactor = Math.min(1, wheelSpeedAbs / 10);
    const wet = Math.max(0, Math.min(1, moisture));
    const dry = 1 - wet;

    // Subtle acoustic timbres per tool + moisture (wet = watery slip, dry = raspier friction)
    const squishMul = tool === 'sponge' ? 0.6 : tool === 'carve' ? 0.85 : 1.0;
    const slipMul =
      (tool === 'sponge' ? 1.55 : tool === 'carve' ? 1.3 : tool === 'rib' ? 0.9 : 1.0) *
      (0.35 + wet * 0.85);
    const freqShift =
      (tool === 'carve' ? 280 : tool === 'sponge' ? -60 : tool === 'rib' ? 70 : 0) +
      dry * 240;

    // Wet/dry clay friction body
    const targetSquish = clampedShape * (0.24 + spinFactor * 0.14) * squishMul;
    const targetSquishFreq = Math.max(180, 320 + heightNorm * 280 + clampedShape * 160 + freqShift);
    this.squishGain.gain.setTargetAtTime(targetSquish, now, 0.04);
    this.squishFilter.frequency.setTargetAtTime(targetSquishFreq, now, 0.05);
    this.squishFilter.Q.setTargetAtTime(1.2 + dry * 1.1, now, 0.06);

    // Wet slip shimmer (stronger when wet or sponging, quieter when dry)
    const targetSlip = clampedShape * (0.11 + spinFactor * 0.09) * slipMul;
    const targetSlipFreq = 1550 + heightNorm * 950 + spinFactor * 450 + freqShift * 1.1;
    this.slipGain.gain.setTargetAtTime(targetSlip, now, 0.035);
    this.slipFilter.frequency.setTargetAtTime(targetSlipFreq, now, 0.05);

    // Subtle wheel bearing hum when spinning (or warm kiln rumble during firing)
    const targetWheel = spinFactor * 0.045;
    this.wheelGain.gain.setTargetAtTime(targetWheel, now, 0.08);
    this.wheelFilter.frequency.setTargetAtTime(140 + spinFactor * 140, now, 0.08);
  }

  setKilnIntensity(level) {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0, Math.min(1, level));

    // Warm deep ceramic kiln air/flame whoosh (lowpass brown/pink noise)
    this.wheelGain.gain.setTargetAtTime(clamped * 0.28, now, 0.12);
    this.wheelFilter.frequency.setTargetAtTime(95 + clamped * 165, now, 0.12);

    // Subtle organic white-noise ember crackles (zero oscillator beep/bloop!)
    if (this.noiseBuffer && clamped > 0.15 && Math.random() < 0.16 * clamped) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 3200 + Math.random() * 2600;
      hp.Q.value = 1.6;

      const gain = this.ctx.createGain();
      const dur = 0.006 + Math.random() * 0.012;
      const peak = (0.14 + Math.random() * 0.18) * clamped;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.0015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(hp);
      hp.connect(gain);
      gain.connect(this.masterGain);
      const offset = Math.random() * 1.5;
      src.start(now, offset, dur + 0.005);
    }
  }
}
