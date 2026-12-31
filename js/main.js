// APEX GP — Main Three.js game controller, camera system, input & HUD loop

import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { CARS, AI_LIVERIES, TRACKS, RACE_MODES } from './config.js';
import { RaceTrack } from './track.js';
import { createCarMesh } from './car.js';
import { CarState, resolveCarCollisions } from './physics.js';
import { EffectsManager } from './particles.js';
import { SoundEngine } from './audio.js';

const CAM_MODES = ['CHASE', 'HIGH', 'HOOD'];

class ApexGame {
  constructor() {
    this.canvas = document.getElementById('scene-canvas');
    this.minimapCanvas = document.getElementById('minimap-canvas');
    this.minimapCtx = this.minimapCanvas.getContext('2d');

    this.state = 'menu'; // menu | countdown | racing | paused | finished
    this.selectedTrackIdx = 0;
    this.selectedCarIdx = 0;
    this.selectedModeIdx = 0;
    this.camModeIdx = 0;

    this.clockTime = 0;
    this.raceTime = 0;
    this.countdownTimer = 0;
    this.lastCountdownStage = -1;
    this.alertTimer = 0;
    this.shakeAmt = 0;

    this.keys = {};
    this.touch = { left: false, right: false, throttle: false, brake: false, drift: false, boost: false };

    this.sound = new SoundEngine();
    this.track = null;
    this.cars = [];
    this.playerCar = null;
    this.effects = null;
    this.sunLight = null;
    this.hemiLight = null;

    // Smoothed camera targets
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.tachoLen = 0;

    this._initRenderer();
    this._bindUI();
    this._bindInput();
    this._buildMenuSelectors();
    this._loadWorld();

    // Measure SVG tacho arc length
    const arc = document.getElementById('tacho-arc');
    if (arc && arc.getTotalLength) {
      this.tachoLen = arc.getTotalLength();
      arc.style.strokeDasharray = `${this.tachoLen}`;
      arc.style.strokeDashoffset = `${this.tachoLen}`;
    }

    this.lastFrame = performance.now();
    requestAnimationFrame((t) => this._loop(t));
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.4, 1600);

    // Rich glossy reflections on car paint & glass using RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTex;
    pmrem.dispose();

    // Lighting rig
    this.hemiLight = new THREE.HemisphereLight(0x99ccff, 0x7a5c44, 1.0);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffe0aa, 2.7);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 260;
    const d = 68;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.effects = new EffectsManager(this.scene);

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  _loadWorld() {
    // Clean old track & cars
    if (this.track) {
      this.scene.remove(this.track.group);
      this.track = null;
    }
    for (const c of this.cars) {
      this.scene.remove(c.mesh.root);
    }
    this.cars = [];
    this.effects.clear();

    const tDef = TRACKS[this.selectedTrackIdx];
    this.scene.fog = new THREE.FogExp2(tDef.fogColor, tDef.fogDensity);
    this.scene.background = new THREE.Color(tDef.skyHorizon);
    this.renderer.toneMappingExposure = tDef.exposure;
    this.scene.environmentIntensity = tDef.envIntensity;

    this.hemiLight.color.setHex(tDef.hemiSky);
    this.hemiLight.groundColor.setHex(tDef.hemiGround);
    this.hemiLight.intensity = tDef.hemiIntensity;

    this.sunLight.color.setHex(tDef.sunColor);
    this.sunLight.intensity = tDef.sunIntensity;

    this.track = new RaceTrack(tDef);
    this.scene.add(this.track.group);

    this._spawnCars();
    this._snapCameraToCar();
  }

  _spawnCars() {
    for (const c of this.cars) {
      this.scene.remove(c.mesh.root);
    }
    this.cars = [];

    const tDef = TRACKS[this.selectedTrackIdx];
    const mode = RACE_MODES[this.selectedModeIdx];
    const playerSpec = CARS[this.selectedCarIdx];

    if (mode.id === 'gp') {
      // 3 AI ahead (slots 0..2), player at P4 (slot 3) for exciting overtaking!
      AI_LIVERIES.forEach((ai, i) => {
        const spec = {
          ...CARS[(this.selectedCarIdx + i + 1) % CARS.length],
          ...ai,
        };
        const mesh = createCarMesh(spec, tDef.isNight);
        this.scene.add(mesh.root);
        this.cars.push(new CarState({
          id: `ai-${i}`,
          name: ai.name,
          isPlayer: false,
          spec,
          carMesh: mesh,
          track: this.track,
          gridSlot: i,
        }));
      });
    }

    const playerMesh = createCarMesh(playerSpec, tDef.isNight);
    this.scene.add(playerMesh.root);
    const pSlot = mode.id === 'gp' ? 3 : 0;
    this.playerCar = new CarState({
      id: 'player',
      name: 'YOU',
      isPlayer: true,
      spec: playerSpec,
      carMesh: playerMesh,
      track: this.track,
      gridSlot: pSlot,
    });
    this.cars.push(this.playerCar);

    document.getElementById('hud-total-cars').textContent = String(this.cars.length);
    document.getElementById('hud-total-laps').textContent = String(tDef.laps);
  }

  _snapCameraToCar() {
    if (!this.playerCar) return;
    const c = this.playerCar;
    const fx = Math.sin(c.heading);
    const fz = Math.cos(c.heading);
    this.camPos.set(c.x - fx * 9.5, c.y + 4.2, c.z - fz * 9.5);
    this.camLook.set(c.x + fx * 6, c.y + 1.3, c.z + fz * 6);
  }

  _buildMenuSelectors() {
    const trackEl = document.getElementById('track-selector');
    trackEl.innerHTML = '';
    TRACKS.forEach((t, i) => {
      const btn = document.createElement('button');
      btn.className = `select-pill ${i === this.selectedTrackIdx ? 'active' : ''}`;
      btn.innerHTML = `<span class="pill-name">${t.name}</span><span class="pill-sub">${t.subtitle}</span>`;
      btn.onclick = () => {
        if (this.selectedTrackIdx === i) return;
        this.selectedTrackIdx = i;
        this._buildMenuSelectors();
        this._loadWorld();
      };
      trackEl.appendChild(btn);
    });

    const modeEl = document.getElementById('mode-selector');
    modeEl.innerHTML = '';
    RACE_MODES.forEach((m, i) => {
      const btn = document.createElement('button');
      btn.className = `select-pill ${i === this.selectedModeIdx ? 'active' : ''}`;
      btn.innerHTML = `<span class="pill-name">${m.name}</span><span class="pill-sub">${m.desc}</span>`;
      btn.onclick = () => {
        this.selectedModeIdx = i;
        this._buildMenuSelectors();
        this._spawnCars();
      };
      modeEl.appendChild(btn);
    });

    const carEl = document.getElementById('car-selector');
    carEl.innerHTML = '';
    CARS.forEach((car, i) => {
      const hex = '#' + car.bodyColor.toString(16).padStart(6, '0');
      const btn = document.createElement('button');
      btn.className = `select-pill car-pill ${i === this.selectedCarIdx ? 'active' : ''}`;
      btn.innerHTML = `
        <span class="car-swatch" style="background:${hex}"></span>
        <span>
          <span class="pill-name">${car.name}</span>
          <span class="pill-sub">${car.tagline}</span>
        </span>
      `;
      btn.onclick = () => {
        this.selectedCarIdx = i;
        this._buildMenuSelectors();
        this._spawnCars();
      };
      carEl.appendChild(btn);
    });

    const c = CARS[this.selectedCarIdx];
    const statsEl = document.getElementById('car-stats');
    statsEl.innerHTML = [
      ['SPEED', c.stats.topSpeed],
      ['ACCEL', c.stats.accel],
      ['GRIP', c.stats.handling],
      ['DRIFT', c.stats.drift],
    ].map(([label, val]) => `
      <div class="stat-row">
        <span>${label}</span>
        <div class="stat-bar"><div class="stat-fill" style="width:${val}%"></div></div>
        <span class="stat-val mono">${val}</span>
      </div>
    `).join('');
  }

  _bindUI() {
    document.getElementById('start-btn').onclick = () => this.startRace();
    document.getElementById('resume-btn').onclick = () => this.togglePause();
    document.getElementById('pause-restart-btn').onclick = () => this.startRace();
    document.getElementById('pause-menu-btn').onclick = () => this.returnToMenu();
    document.getElementById('res-replay-btn').onclick = () => this.startRace();
    document.getElementById('res-menu-btn').onclick = () => this.returnToMenu();
    document.getElementById('hud-restart-btn').onclick = () => this.startRace();
    document.getElementById('hud-pause-btn').onclick = () => this.togglePause();
    document.getElementById('hud-cam-btn').onclick = () => this.cycleCamera();

    const toggleMute = () => {
      this.sound.init();
      const muted = this.sound.toggleMute();
      document.getElementById('game-root').classList.toggle('is-muted', muted);
    };
    document.getElementById('menu-sound-btn').onclick = toggleMute;
    document.getElementById('hud-sound-btn').onclick = toggleMute;

    // Show touch controls on touch devices
    if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
      document.getElementById('touch-controls').classList.add('active');
    }
    document.querySelectorAll('#touch-controls button').forEach((btn) => {
      const key = btn.dataset.ctrl;
      const set = (v) => (e) => {
        e.preventDefault();
        this.sound.init();
        this.touch[key] = v;
      };
      btn.addEventListener('pointerdown', set(true));
      btn.addEventListener('pointerup', set(false));
      btn.addEventListener('pointerleave', set(false));
      btn.addEventListener('pointercancel', set(false));
    });
  }

  _bindInput() {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        e.preventDefault();
      }
      this.keys[code] = true;

      if (code === 'KeyC' && (this.state === 'racing' || this.state === 'countdown')) {
        this.cycleCamera();
      } else if (code === 'KeyM') {
        this.sound.init();
        const muted = this.sound.toggleMute();
        document.getElementById('game-root').classList.toggle('is-muted', muted);
      } else if ((code === 'Escape' || code === 'KeyP') && (this.state === 'racing' || this.state === 'paused' || this.state === 'countdown')) {
        this.togglePause();
      } else if (code === 'KeyR' && (this.state === 'racing' || this.state === 'paused' || this.state === 'finished')) {
        this.startRace();
      } else if (code === 'Enter' && this.state === 'menu') {
        this.startRace();
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });
  }

  cycleCamera() {
    this.camModeIdx = (this.camModeIdx + 1) % CAM_MODES.length;
    document.getElementById('hud-cam-label').textContent = CAM_MODES[this.camModeIdx];
  }

  startRace() {
    this.sound.init();
    this.effects.clear();
    const mode = RACE_MODES[this.selectedModeIdx];
    this.cars.forEach((c, idx) => {
      const slot = mode.id === 'gp' ? (c.isPlayer ? 3 : idx) : 0;
      c.resetToGrid(slot);
    });
    this.raceTime = 0;
    this.countdownTimer = 3.2;
    this.lastCountdownStage = -1;
    this.state = 'countdown';
    this.shakeAmt = 0;
    this.track.setCountdownLights(0);
    this._snapCameraToCar();

    document.getElementById('menu-overlay').classList.add('hidden');
    document.getElementById('pause-overlay').classList.add('hidden');
    document.getElementById('results-overlay').classList.add('hidden');
    document.getElementById('hud').classList.remove('hidden');
    document.getElementById('alert-banner').classList.add('hidden');
    document.getElementById('wrong-way').classList.add('hidden');
    document.getElementById('pause-track-name').textContent = this.track.def.name;
  }

  togglePause() {
    if (this.state === 'racing' || this.state === 'countdown') {
      this._prePauseState = this.state;
      this.state = 'paused';
      document.getElementById('pause-overlay').classList.remove('hidden');
    } else if (this.state === 'paused') {
      this.state = this._prePauseState || 'racing';
      document.getElementById('pause-overlay').classList.add('hidden');
      this.lastFrame = performance.now();
    }
  }

  returnToMenu() {
    this.state = 'menu';
    this.track.setCountdownLights(-1);
    this.effects.clear();
    this._spawnCars();
    document.getElementById('hud').classList.add('hidden');
    document.getElementById('pause-overlay').classList.add('hidden');
    document.getElementById('results-overlay').classList.add('hidden');
    document.getElementById('menu-overlay').classList.remove('hidden');
  }

  _showAlert(text, duration = 2.0) {
    const el = document.getElementById('alert-banner');
    el.textContent = text;
    el.classList.remove('hidden');
    this.alertTimer = duration;
  }

  _getPlayerInput() {
    const throttle = (this.keys['KeyW'] || this.keys['ArrowUp'] || this.touch.throttle) ? 1 : 0;
    const brake = (this.keys['KeyS'] || this.keys['ArrowDown'] || this.touch.brake) ? 1 : 0;
    let steer = 0;
    if (this.keys['KeyA'] || this.keys['ArrowLeft'] || this.touch.left) steer += 1;
    if (this.keys['KeyD'] || this.keys['ArrowRight'] || this.touch.right) steer -= 1;
    const drift = Boolean(this.keys['Space'] || this.touch.drift);
    const boost = Boolean(this.keys['ShiftLeft'] || this.keys['ShiftRight'] || this.keys['KeyE'] || this.keys['KeyN'] || this.touch.boost);
    return { throttle, brake, steer, drift, boost };
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.clockTime += dt;

    if (this.state !== 'paused') {
      this._update(dt);
    }

    this.renderer.render(this.scene, this.camera);
  }

  _update(dt) {
    this.track.update(dt, this.clockTime);

    // Follow player with directional shadow frustum so shadows stay crisp across whole circuit
    if (this.playerCar) {
      const sDir = new THREE.Vector3(...this.track.def.sunDir).normalize();
      this.sunLight.position.set(
        this.playerCar.x + sDir.x * 110,
        this.playerCar.y + sDir.y * 110,
        this.playerCar.z + sDir.z * 110
      );
      this.sunLight.target.position.set(this.playerCar.x, this.playerCar.y, this.playerCar.z);
    }

    if (this.state === 'menu') {
      // Hero orbit camera around the player's car on the starting grid
      const c = this.playerCar;
      const ang = this.clockTime * 0.28 + 0.55;
      const rad = 8.4;
      this.camera.fov += (52 - this.camera.fov) * dt * 4;
      this.camera.updateProjectionMatrix();
      this.camera.position.set(
        c.x + Math.sin(ang) * rad,
        c.y + 2.75 + Math.sin(this.clockTime * 0.6) * 0.2,
        c.z + Math.cos(ang) * rad
      );
      this.camera.lookAt(c.x, c.y + 0.55, c.z);
      this.sound.update(dt, { active: false, rpmNorm: 0, throttle: 0, slipNorm: 0, boosting: false, onCurb: false, speedNorm: 0 });
      return;
    }

    // Countdown handling
    let canMove = false;
    const cdEl = document.getElementById('countdown-el');
    if (this.state === 'countdown') {
      this.countdownTimer -= dt;
      const stage = this.countdownTimer > 2.2 ? 1 : this.countdownTimer > 1.3 ? 2 : this.countdownTimer > 0.4 ? 3 : 4;
      if (stage !== this.lastCountdownStage) {
        this.lastCountdownStage = stage;
        cdEl.classList.remove('hidden', 'go');
        // Restart animation
        cdEl.style.animation = 'none';
        void cdEl.offsetWidth;
        cdEl.style.animation = '';

        if (stage <= 3) {
          cdEl.textContent = String(4 - stage);
          this.track.setCountdownLights(stage === 1 ? 2 : stage === 2 ? 4 : 5);
          this.sound.playCountdown(false);
        } else {
          cdEl.textContent = 'GO!';
          cdEl.classList.add('go');
          this.track.setCountdownLights(6);
          this.sound.playCountdown(true);
          this.state = 'racing';
          setTimeout(() => cdEl.classList.add('hidden'), 650);
        }
      }
    } else if (this.state === 'racing' || this.state === 'finished') {
      canMove = true;
      if (this.state === 'racing') {
        this.raceTime += dt;
      }
    }

    // Alert timer
    if (this.alertTimer > 0) {
      this.alertTimer -= dt;
      if (this.alertTimer <= 0) {
        document.getElementById('alert-banner').classList.add('hidden');
      }
    }

    // Step all cars
    const pInput = this._getPlayerInput();
    for (const car of this.cars) {
      const inp = car.isPlayer && this.state !== 'finished'
        ? pInput
        : car.computeAIInput(dt, this.cars, this.playerCar);

      const res = car.step(dt, inp, canMove, this.raceTime, this.effects, this.sound);
      if (car.isPlayer && res.wallHit > 0.1) {
        this.shakeAmt = Math.max(this.shakeAmt, res.wallHit * 0.45);
      }
      if (car.isPlayer && car.consumeLapEvent()) {
        if (car.finished) {
          this.sound.playFinish(this._getStandings()[0].id === 'player');
          this._finishRace();
        } else if (car.lap === this.track.def.laps) {
          this.sound.playLap(true);
          this._showAlert('FINAL LAP', 2.4);
        } else {
          this.sound.playLap(false);
          this._showAlert(`LAP ${car.lap}`, 1.8);
        }
      }
    }

    if (canMove) {
      resolveCarCollisions(this.cars, this.effects, this.sound);
    }

    this.effects.update(dt);
    this._updateCamera(dt);
    this._updateHUD();
    this._drawMinimap();

    // Update procedural audio engine
    if (this.playerCar) {
      const { rpm } = this.playerCar.getGearAndRpm();
      const throttleVal = this.state === 'countdown' ? pInput.throttle * 0.7 : pInput.throttle;
      this.sound.update(dt, {
        active: this.state === 'racing' || this.state === 'countdown',
        rpmNorm: this.state === 'countdown' ? 0.18 + throttleVal * 0.65 : rpm,
        throttle: throttleVal,
        slipNorm: this.playerCar.drifting ? Math.max(0.42, this.playerCar.slipNorm) : this.playerCar.slipNorm,
        boosting: this.playerCar.boosting,
        onCurb: this.playerCar.onCurb,
        speedNorm: Math.min(1, Math.abs(this.playerCar.speed) / this.playerCar.spec.physics.maxSpeed),
      });
    }
  }

  _updateCamera(dt) {
    const c = this.playerCar;
    const mode = CAM_MODES[this.camModeIdx];
    const fx = Math.sin(c.heading);
    const fz = Math.cos(c.heading);
    const speedRatio = Math.min(1, Math.abs(c.speed) / c.spec.physics.maxSpeed);

    const targetPos = new THREE.Vector3();
    const targetLook = new THREE.Vector3();
    let targetFov = 62 + speedRatio * 14 + (c.boosting ? 8 : 0);

    if (mode === 'CHASE') {
      const velAngle = c.speed > 10 ? Math.atan2(c.vx, c.vz) : c.heading;
      let blendAng = velAngle - c.heading;
      while (blendAng > Math.PI) blendAng -= Math.PI * 2;
      while (blendAng < -Math.PI) blendAng += Math.PI * 2;
      const camAng = c.heading + blendAng * 0.35;
      const dist = 8.4 + speedRatio * 1.4 + (c.boosting ? 0.9 : 0);
      targetPos.set(
        c.x - Math.sin(camAng) * dist,
        c.y + 3.45 + speedRatio * 0.35,
        c.z - Math.cos(camAng) * dist
      );
      targetLook.set(c.x + fx * 6.5, c.y + 1.35, c.z + fz * 6.5);
    } else if (mode === 'HIGH') {
      const dist = 14.5 + speedRatio * 2.0;
      targetPos.set(c.x - fx * dist, c.y + 9.2, c.z - fz * dist);
      targetLook.set(c.x + fx * 7.5, c.y + 1.0, c.z + fz * 7.5);
      targetFov = 58 + speedRatio * 10;
    } else {
      // HOOD / bumper camera
      targetPos.set(c.x + fx * 1.15, c.y + 1.42, c.z + fz * 1.15);
      targetLook.set(c.x + fx * 18, c.y + 1.15, c.z + fz * 18);
      targetFov = 72 + speedRatio * 16 + (c.boosting ? 9 : 0);
    }

    const lerpRate = mode === 'HOOD' ? 1 : Math.min(1, dt * 8.5);
    this.camPos.lerp(targetPos, lerpRate);
    this.camLook.lerp(targetLook, mode === 'HOOD' ? 1 : Math.min(1, dt * 11));

    // Micro shake on impact or rumble curb
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 1.9);
    const curbShake = c.onCurb && c.speed > 12 ? 0.045 : 0;
    const totalShake = this.shakeAmt + curbShake;
    const sx = (Math.random() - 0.5) * totalShake;
    const sy = (Math.random() - 0.5) * totalShake;

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();

    // Speed lines intensity
    const linesEl = document.getElementById('speed-lines');
    const lineOp = c.boosting ? 0.72 : Math.max(0, (speedRatio - 0.78) * 1.6);
    linesEl.style.opacity = lineOp.toFixed(2);
  }

  _getStandings() {
    return [...this.cars].sort((a, b) => b.totalProgress - a.totalProgress);
  }

  _formatTime(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '--:--.--';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const cs = Math.floor((sec * 100) % 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  _updateHUD() {
    const c = this.playerCar;
    const standings = this._getStandings();
    const rank = standings.indexOf(c) + 1;
    const suffixes = ['ST', 'ND', 'RD', 'TH'];
    document.getElementById('hud-pos').textContent = String(rank);
    document.getElementById('hud-pos-suf').textContent = suffixes[Math.min(3, rank - 1)];
    document.getElementById('hud-lap').textContent = String(Math.min(this.track.def.laps, c.lap));
    document.getElementById('hud-time').textContent = this.raceTime > 0 ? this._formatTime(this.raceTime) : '00:00.00';
    document.getElementById('hud-best').textContent = this._formatTime(c.bestLap);

    const kmh = Math.round(Math.abs(c.speed) * 3.45);
    const { gear, rpm } = c.getGearAndRpm();
    document.getElementById('hud-speed').textContent = String(kmh);
    document.getElementById('hud-gear').textContent = gear;

    // SVG tachometer arc fill
    const arc = document.getElementById('tacho-arc');
    if (arc && this.tachoLen > 0) {
      arc.style.strokeDashoffset = `${this.tachoLen * (1 - Math.min(1, rpm))}`;
      arc.style.stroke = c.boosting ? '#22d3ee' : rpm > 0.86 ? '#ef4444' : rpm > 0.65 ? '#f59e0b' : '#38bdf8';
    }

    document.getElementById('nitro-bar').style.width = `${c.nitro}%`;

    const driftPill = document.getElementById('drift-pill');
    if (c.drifting || c.driftCharge > 0.05) {
      driftPill.classList.remove('hidden');
      document.getElementById('drift-bar').style.width = `${Math.round(c.driftCharge * 100)}%`;
    } else {
      driftPill.classList.add('hidden');
    }

    document.getElementById('wrong-way').classList.toggle('hidden', !c.wrongWay || this.state !== 'racing');
  }

  _drawMinimap() {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const b = this.track.bounds;
    const scale = (w - 26) / b.span;
    const toMap = (x, z) => [
      w * 0.5 + (x - b.cx) * scale,
      h * 0.5 + (z - b.cz) * scale,
    ];

    const pts = this.track.minimapPoints;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Track outline
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const [mx, my] = toMap(p.x, p.z);
      if (idx === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(241,245,249,0.82)';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Start/finish marker dot
    const [sx, sy] = toMap(this.track.samples[0].pos.x, this.track.samples[0].pos.z);
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // AI cars
    for (const car of this.cars) {
      if (car.isPlayer) continue;
      const [cx, cy] = toMap(car.x, car.z);
      const col = '#' + car.spec.bodyColor.toString(16).padStart(6, '0');
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Player chevron
    if (this.playerCar) {
      const [px, py] = toMap(this.playerCar.x, this.playerCar.z);
      ctx.translate(px, py);
      ctx.rotate(-this.playerCar.heading + Math.PI);
      ctx.fillStyle = '#ef4444';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(5.5, 6);
      ctx.lineTo(0, 3);
      ctx.lineTo(-5.5, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  _finishRace() {
    this.state = 'finished';
    const standings = this._getStandings();
    const pRank = standings.indexOf(this.playerCar) + 1;
    const ordinals = ['1ST PLACE', '2ND PLACE', '3RD PLACE', '4TH PLACE'];
    document.getElementById('res-headline').textContent = ordinals[Math.min(3, pRank - 1)];
    document.getElementById('res-total-time').textContent = this._formatTime(this.playerCar.finishTime);
    document.getElementById('res-best-lap').textContent = this._formatTime(this.playerCar.bestLap);

    const listEl = document.getElementById('res-standings');
    listEl.innerHTML = standings.map((car, i) => {
      const col = '#' + car.spec.bodyColor.toString(16).padStart(6, '0');
      const timeStr = car.finished
        ? this._formatTime(car.finishTime)
        : `LAP ${car.lap}`;
      return `
        <div class="standing-row ${car.isPlayer ? 'player' : ''}">
          <span>#${i + 1}</span>
          <span class="standing-dot" style="background:${col}"></span>
          <span>${car.name} (${car.spec.name})</span>
          <span class="mono">${timeStr}</span>
        </div>
      `;
    }).join('');

    document.getElementById('results-overlay').classList.remove('hidden');
  }
}

new ApexGame();
