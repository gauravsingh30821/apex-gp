// Procedural Web Audio API engine & race sound synthesizer

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.initialized = false;

    this.engineOsc1 = null;
    this.engineOsc2 = null;
    this.engineFilter = null;
    this.engineGain = null;

    this.screechFilter = null;
    this.screechGain = null;

    this.boostFilter = null;
    this.boostGain = null;
    this.curbTimer = 0;
  }

  init() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.42;
    this.master.connect(this.ctx.destination);

    // Dual-oscillator sport engine
    this.engineOsc1 = this.ctx.createOscillator();
    this.engineOsc2 = this.ctx.createOscillator();
    this.engineOsc1.type = 'sawtooth';
    this.engineOsc2.type = 'triangle';
    this.engineOsc1.frequency.value = 65;
    this.engineOsc2.frequency.value = 130;

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 340;
    this.engineFilter.Q.value = 2.8;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    this.engineOsc1.connect(this.engineFilter);
    this.engineOsc2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc1.start();
    this.engineOsc2.start();

    // Shared noise buffer for tire screech & boost whoosh
    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // Tire screech loop
    const screechSrc = this.ctx.createBufferSource();
    screechSrc.buffer = noiseBuffer;
    screechSrc.loop = true;
    this.screechFilter = this.ctx.createBiquadFilter();
    this.screechFilter.type = 'bandpass';
    this.screechFilter.frequency.value = 1350;
    this.screechFilter.Q.value = 5.5;
    this.screechGain = this.ctx.createGain();
    this.screechGain.gain.value = 0;
    screechSrc.connect(this.screechFilter);
    this.screechFilter.connect(this.screechGain);
    this.screechGain.connect(this.master);
    screechSrc.start();

    // Nitro boost whoosh loop
    const boostSrc = this.ctx.createBufferSource();
    boostSrc.buffer = noiseBuffer;
    boostSrc.loop = true;
    this.boostFilter = this.ctx.createBiquadFilter();
    this.boostFilter.type = 'bandpass';
    this.boostFilter.frequency.value = 600;
    this.boostFilter.Q.value = 1.6;
    this.boostGain = this.ctx.createGain();
    this.boostGain.gain.value = 0;
    boostSrc.connect(this.boostFilter);
    this.boostFilter.connect(this.boostGain);
    this.boostGain.connect(this.master);
    boostSrc.start();

    this.initialized = true;
  }

  setMuted(mute) {
    this.muted = mute;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(mute ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  update(dt, { active, rpmNorm, throttle, slipNorm, boosting, onCurb, speedNorm }) {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;

    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, t, 0.08);
      this.screechGain.gain.setTargetAtTime(0, t, 0.05);
      this.boostGain.gain.setTargetAtTime(0, t, 0.06);
      return;
    }

    const baseFreq = 58 + rpmNorm * 145 + (boosting ? 28 : 0);
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, t, 0.045);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.995, t, 0.045);
    this.engineFilter.frequency.setTargetAtTime(
      260 + rpmNorm * 900 + throttle * 450 + (boosting ? 500 : 0),
      t,
      0.05
    );
    this.engineGain.gain.setTargetAtTime(
      0.09 + throttle * 0.11 + rpmNorm * 0.05,
      t,
      0.05
    );

    const screechAmt = Math.min(1, Math.max(0, slipNorm)) * Math.min(1, speedNorm * 1.8);
    this.screechFilter.frequency.setTargetAtTime(1150 + screechAmt * 520, t, 0.04);
    this.screechGain.gain.setTargetAtTime(screechAmt * 0.13, t, 0.04);

    this.boostFilter.frequency.setTargetAtTime(boosting ? 950 + speedNorm * 650 : 400, t, 0.08);
    this.boostGain.gain.setTargetAtTime(boosting ? 0.18 : 0, t, 0.06);

    if (onCurb && speedNorm > 0.12) {
      this.curbTimer -= dt;
      if (this.curbTimer <= 0) {
        this.curbTimer = Math.max(0.032, 0.095 - speedNorm * 0.055);
        this.playCurbTick(speedNorm);
      }
    } else {
      this.curbTimer = 0;
    }
  }

  playCurbTick(intensity = 0.5) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(72 + Math.random() * 20, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.04);
    g.gain.setValueAtTime(0.08 * intensity, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.045);
  }

  playImpact(strength = 0.6) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const s = Math.min(1, Math.max(0.15, strength));
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140 * (0.8 + s * 0.4), t);
    osc.frequency.exponentialRampToValueAtTime(32, t + 0.18);
    g.gain.setValueAtTime(0.28 * s, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.21);
  }

  playTone(freq, dur = 0.18, type = 'sine', vol = 0.22, delay = 0) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  playCountdown(go = false) {
    if (go) {
      this.playTone(880, 0.42, 'triangle', 0.28, 0);
      this.playTone(1320, 0.42, 'sine', 0.2, 0);
    } else {
      this.playTone(440, 0.2, 'triangle', 0.22, 0);
    }
  }

  playBoostPop() {
    this.playTone(220, 0.16, 'sawtooth', 0.12, 0);
    this.playTone(520, 0.22, 'triangle', 0.1, 0.04);
  }

  playLap(isFinal = false) {
    if (isFinal) {
      this.playTone(523.25, 0.16, 'triangle', 0.22, 0);
      this.playTone(659.25, 0.16, 'triangle', 0.22, 0.11);
      this.playTone(783.99, 0.18, 'triangle', 0.24, 0.22);
      this.playTone(1046.5, 0.36, 'sine', 0.24, 0.34);
    } else {
      this.playTone(659.25, 0.14, 'triangle', 0.2, 0);
      this.playTone(880, 0.24, 'triangle', 0.2, 0.1);
    }
  }

  playFinish(won = true) {
    const notes = won
      ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
      : [440, 523.25, 659.25, 587.33];
    notes.forEach((n, i) => {
      this.playTone(n, i === notes.length - 1 ? 0.65 : 0.18, 'triangle', 0.22, i * 0.11);
    });
  }
}
