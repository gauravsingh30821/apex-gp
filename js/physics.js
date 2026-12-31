// Arcade-sim racing vehicle physics, drifting, lap tracking & AI driver controller

import * as THREE from 'three';

export class CarState {
  constructor({ id, name, isPlayer, spec, carMesh, track, gridSlot }) {
    this.id = id;
    this.name = name;
    this.isPlayer = isPlayer;
    this.spec = spec;
    this.mesh = carMesh;
    this.track = track;
    this.gridSlot = gridSlot;

    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.vx = 0;
    this.vz = 0;
    this.heading = 0;
    this.speed = 0;
    this.fwdSpeed = 0;
    this.latSpeed = 0;
    this.steerAngle = 0;
    this.roll = 0;
    this.pitch = 0;
    this.trackPitch = 0;

    this.drifting = false;
    this.driftTime = 0;
    this.driftDir = 0;
    this.driftCharge = 0; // 0..1 mini-turbo charge
    this.nitro = 100;      // 0..100
    this.boostTimer = 0;   // drift release burst timer
    this.boosting = false;
    this.braking = false;
    this.onCurb = false;
    this.offTrack = false;
    this.wrongWay = false;
    this.slipNorm = 0;
    this.impactCooldown = 0;

    // Race progress
    this.trackIndex = 0;
    this.s = 0;
    this.lastS = 0;
    this.lap = 1;
    this.maxCheckpoint = 0; // 0..3 quarters crossed in order
    this.totalProgress = 0;
    this.finished = false;
    this.finishTime = 0;
    this.lapStartTime = 0;
    this.bestLap = Infinity;
    this.lastLap = 0;

    // AI params
    this.aiTargetOffset = (gridSlot % 2 === 0 ? -1 : 1) * (1.8 + Math.random() * 1.6);
    this.aiLaneTimer = 1.5 + Math.random() * 2.5;
    this.aiSkill = 0.87 + gridSlot * 0.032; // slight pace spread across AI pack

    this.resetToGrid(gridSlot);
  }

  resetToGrid(slot) {
    const startDist = -10 - slot * 8;
    const sPos = ((this.track.totalLength + startDist) % this.track.totalLength + this.track.totalLength) % this.track.totalLength;
    const sample = this.track.sampleAtS(sPos);
    const lat = (slot % 2 === 0 ? -1 : 1) * 3.4;

    this.x = sample.pos.x + sample.right.x * lat;
    this.y = sample.pos.y;
    this.z = sample.pos.z + sample.right.z * lat;
    this.heading = sample.heading;
    this.vx = 0;
    this.vz = 0;
    this.speed = 0;
    this.fwdSpeed = 0;
    this.latSpeed = 0;
    this.steerAngle = 0;
    this.roll = 0;
    this.pitch = 0;
    this.trackPitch = -Math.asin(Math.max(-0.5, Math.min(0.5, sample.tangent.y)));

    this.drifting = false;
    this.driftTime = 0;
    this.driftDir = 0;
    this.driftCharge = 0;
    this.nitro = 75;
    this.boostTimer = 0;
    this.boosting = false;
    this.braking = false;
    this.onCurb = false;
    this.offTrack = false;
    this.wrongWay = false;
    this.slipNorm = 0;

    this.trackIndex = sample.index;
    this.s = sample.s;
    this.lastS = sample.s;
    this.lap = 1;
    this.maxCheckpoint = 0;
    // Slightly negative progress behind start line so P1..P4 sort correctly on grid
    this.totalProgress = startDist / this.track.totalLength;
    this.finished = false;
    this.finishTime = 0;
    this.lapStartTime = 0;
    this.bestLap = Infinity;
    this.lastLap = 0;

    this.syncMesh(0);
  }

  getGearAndRpm() {
    const absSpeed = Math.abs(this.fwdSpeed);
    const maxS = this.spec.physics.maxSpeed;
    const ratio = Math.min(1.12, absSpeed / maxS);
    if (this.fwdSpeed < -1.5) return { gear: 'R', rpm: Math.min(1, absSpeed / 22) };
    if (absSpeed < 1.0) return { gear: 'N', rpm: 0.14 };
    const thresholds = [0, 0.18, 0.34, 0.51, 0.69, 0.86, 1.2];
    let gear = 1;
    for (let g = 1; g <= 6; g++) {
      if (ratio >= thresholds[g - 1] && ratio < thresholds[g]) {
        gear = g;
        break;
      }
    }
    const low = thresholds[gear - 1];
    const high = thresholds[gear];
    const rpm = Math.max(0.28, Math.min(1.0, (ratio - low) / (high - low)));
    return { gear: String(gear), rpm };
  }

  computeAIInput(dt, allCars, playerCar) {
    const N = this.track.samples.length;
    const proj = this.track.project(this.x, this.z, this.trackIndex);

    this.aiLaneTimer -= dt;
    if (this.aiLaneTimer <= 0) {
      this.aiLaneTimer = 1.6 + Math.random() * 2.4;
      this.aiTargetOffset = (Math.random() - 0.5) * (this.track.def.roadWidth * 0.62);
    }

    // Look ahead along the spline
    const lookSteps = Math.max(7, Math.min(20, Math.round(7 + Math.abs(this.fwdSpeed) * 0.16)));
    const targetSample = this.track.samples[(proj.index + lookSteps) % N];
    const tx = targetSample.pos.x + targetSample.right.x * this.aiTargetOffset;
    const tz = targetSample.pos.z + targetSample.right.z * this.aiTargetOffset;

    const desiredHeading = Math.atan2(tx - this.x, tz - this.z);
    let diff = desiredHeading - this.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const steer = Math.max(-1, Math.min(1, diff * 2.35));

    // Check upcoming curvature for smart corner braking
    let maxCurv = 0;
    for (let off = 4; off <= 24; off += 4) {
      const c = Math.abs(this.track.samples[(proj.index + off) % N].curvature);
      if (c > maxCurv) maxCurv = c;
    }

    // Gentle rubber-banding against player so races remain lively and competitive
    let paceMult = this.aiSkill;
    if (playerCar && !playerCar.finished) {
      const gap = this.totalProgress - playerCar.totalProgress;
      if (gap > 0.18) paceMult *= 0.88;
      else if (gap < -0.14) paceMult *= 1.07;
    }

    const baseMax = this.spec.physics.maxSpeed * paceMult;
    const targetSpeed = Math.max(baseMax * 0.50, baseMax * (1 - maxCurv * 0.92));

    let throttle = 0;
    let brake = 0;
    if (this.fwdSpeed < targetSpeed - 2) {
      throttle = 1;
    } else if (this.fwdSpeed > targetSpeed + 6) {
      brake = 0.7;
    } else {
      throttle = 0.45;
    }

    // Mild side avoidance if very close to another car directly ahead
    for (const other of allCars) {
      if (other === this) continue;
      const dx = other.x - this.x;
      const dz = other.z - this.z;
      const d = Math.hypot(dx, dz);
      if (d < 6.5 && d > 0.5) {
        const fwdDot = (dx * Math.sin(this.heading) + dz * Math.cos(this.heading)) / d;
        if (fwdDot > 0.5) {
          this.aiTargetOffset = -Math.sign(this.aiTargetOffset || 1) * 4.2;
        }
      }
    }

    return {
      throttle,
      brake,
      steer,
      drift: Math.abs(diff) > 0.55 && this.fwdSpeed > 32,
      boost: maxCurv < 0.12 && this.nitro > 60 && this.fwdSpeed > 36 && Math.random() < 0.008,
    };
  }

  step(dt, input, canMove, raceTime, effects, sound) {
    const p = this.spec.physics;
    if (this.impactCooldown > 0) this.impactCooldown -= dt;

    if (!canMove) {
      // Allow subtle engine rev on grid without moving
      this.braking = input.brake > 0.1;
      this.steerAngle += (input.steer * 0.35 - this.steerAngle) * Math.min(1, dt * 10);
      this.syncMesh(dt);
      return { wallHit: 0 };
    }

    // Decompose velocity into car frame (+Z forward, right = (-cos h, sin h))
    const fwdX = Math.sin(this.heading);
    const fwdZ = Math.cos(this.heading);
    const rightX = -Math.cos(this.heading);
    const rightZ = Math.sin(this.heading);

    let fwdSpeed = this.vx * fwdX + this.vz * fwdZ;
    let latSpeed = this.vx * rightX + this.vz * rightZ;

    // Surface checks from track projection
    const proj = this.track.project(this.x, this.z, this.trackIndex);
    this.trackIndex = proj.index;
    const absLat = Math.abs(proj.lateral);
    this.onCurb = absLat > this.track.halfRoad - 0.3 && absLat <= this.track.halfTotal + 0.5;
    this.offTrack = absLat > this.track.halfTotal + 0.25;

    // Nitro & drift mini-turbo boost logic
    if (this.boostTimer > 0) {
      this.boostTimer -= dt;
    }
    const wantsNitro = input.boost && this.nitro > 1 && input.throttle >= 0 && fwdSpeed > 6;
    if (wantsNitro) {
      this.nitro = Math.max(0, this.nitro - dt * 36);
    } else {
      // Passive trickle recharge + faster recharge when drifting
      this.nitro = Math.min(100, this.nitro + dt * 2.2);
    }
    this.boosting = wantsNitro || this.boostTimer > 0;

    // Drift state
    const canDrift = fwdSpeed > 18 && Math.abs(input.steer) > 0.22 && !this.offTrack;
    if (input.drift && canDrift) {
      if (!this.drifting) {
        this.drifting = true;
        this.driftDir = Math.sign(input.steer);
        this.driftTime = 0;
      }
      this.driftTime += dt;
      this.driftCharge = Math.min(1, this.driftTime / 1.45);
      this.nitro = Math.min(100, this.nitro + dt * 19);
    } else {
      if (this.drifting) {
        if (this.driftCharge > 0.45) {
          this.boostTimer = 0.65 + this.driftCharge * 0.85;
          if (this.isPlayer && sound) sound.playBoostPop();
        }
        this.drifting = false;
        this.driftTime = 0;
        this.driftCharge = 0;
      }
    }

    // Acceleration / Braking / Reverse
    const maxSpeedMult = this.offTrack ? 0.58 : this.onCurb ? 0.96 : 1.0;
    const boostAdd = this.boosting ? p.boostPower : 0;
    const maxS = (p.maxSpeed + boostAdd) * maxSpeedMult;
    const accelRate = (p.accel + (this.boosting ? p.boostPower * 1.1 : 0)) * (this.offTrack ? 0.65 : 1.0);

    this.braking = false;
    if (input.throttle > 0.05) {
      // Soft torque curve tapers near top speed
      const speedFactor = Math.max(0.22, 1 - Math.max(0, fwdSpeed) / (maxS * 1.18));
      fwdSpeed += accelRate * input.throttle * speedFactor * dt;
    }
    if (input.brake > 0.05) {
      if (fwdSpeed > 2.2) {
        fwdSpeed -= p.brake * input.brake * dt;
        this.braking = true;
      } else {
        fwdSpeed = Math.max(-22, fwdSpeed - 18 * input.brake * dt);
        this.braking = true;
      }
    }

    // Rolling drag & aerodynamic drag
    const drag = this.offTrack ? 1.85 : input.throttle < 0.05 && input.brake < 0.05 ? 0.62 : 0.24;
    fwdSpeed *= Math.max(0, 1 - drag * dt);
    if (fwdSpeed > maxS) {
      fwdSpeed += (maxS - fwdSpeed) * Math.min(1, dt * 4.2);
    }

    // Steering response
    const speedSteerScale = Math.min(1, Math.abs(fwdSpeed) / 14) * Math.max(0.46, 1 - Math.abs(fwdSpeed) / 128);
    const revSign = fwdSpeed >= -0.5 ? 1 : -1;
    let effectiveSteer = input.steer;
    if (this.drifting) {
      // Bias slightly into drift direction while allowing countersteer control
      effectiveSteer = input.steer * 0.8 + this.driftDir * 0.45;
    }
    this.heading += effectiveSteer * p.steerRate * speedSteerScale * revSign * dt;

    // Recompute basis after turning? No — apply lateral grip relative to new heading so turning induces slip!
    const nFwdX = Math.sin(this.heading);
    const nFwdZ = Math.cos(this.heading);
    const nRightX = -Math.cos(this.heading);
    const nRightZ = Math.sin(this.heading);

    // Keep slight momentum drift carryover before lateral damping
    const prevVelX = fwdSpeed * fwdX + latSpeed * rightX;
    const prevVelZ = fwdSpeed * fwdZ + latSpeed * rightZ;
    let nf = prevVelX * nFwdX + prevVelZ * nFwdZ;
    let nl = prevVelX * nRightX + prevVelZ * nRightZ;

    // Lateral tire grip
    const grip = this.offTrack ? 3.2 : this.drifting ? p.driftGrip : p.grip;
    nl *= Math.exp(-grip * dt);

    // Slight boost kick forward when drifting smoothly
    if (this.drifting && input.throttle > 0.2) {
      nf = Math.min(maxS, nf + 2.5 * dt);
    }

    this.vx = nf * nFwdX + nl * nRightX;
    this.vz = nf * nFwdZ + nl * nRightZ;
    this.fwdSpeed = nf;
    this.latSpeed = nl;
    this.speed = Math.hypot(this.vx, this.vz);
    this.slipNorm = Math.min(1, Math.abs(nl) / 14);

    // Integrate position
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Guardrail collision & smooth tangent deflection
    const newProj = this.track.project(this.x, this.z, this.trackIndex);
    this.trackIndex = newProj.index;
    const wallLimit = this.track.barrierOffset - 1.15;
    let wallHit = 0;

    if (Math.abs(newProj.lateral) > wallLimit) {
      const sign = Math.sign(newProj.lateral);
      const excess = Math.abs(newProj.lateral) - wallLimit;
      this.x -= newProj.right.x * sign * excess;
      this.z -= newProj.right.z * sign * excess;

      // Remove outward velocity component and softly scrape/damp
      const vLat = this.vx * newProj.right.x + this.vz * newProj.right.z;
      if (vLat * sign > 0) {
        wallHit = Math.min(1, Math.abs(vLat) / 22);
        this.vx -= newProj.right.x * vLat * 1.28;
        this.vz -= newProj.right.z * vLat * 1.28;
        this.vx *= 0.90;
        this.vz *= 0.90;

        // Emit wall sparks
        if (effects && Math.abs(vLat) > 4) {
          const sparkX = this.x + newProj.right.x * sign * 0.95;
          const sparkZ = this.z + newProj.right.z * sign * 0.95;
          for (let k = 0; k < 4; k++) {
            effects.emitSpark(sparkX, this.y + 0.55, sparkZ, -this.vx * 0.2, 1.5, -this.vz * 0.2);
          }
        }
        if (this.isPlayer && sound && this.impactCooldown <= 0 && wallHit > 0.16) {
          sound.playImpact(wallHit);
          this.impactCooldown = 0.25;
        }
      }
    }

    // Track elevation & gentle slope pitch
    this.y += (newProj.roadY - this.y) * Math.min(1, dt * 18);
    const tangentDotHeading = newProj.tangent.x * nFwdX + newProj.tangent.z * nFwdZ;
    const slope = newProj.tangent.y * tangentDotHeading;
    const targetTrackPitch = -Math.asin(Math.max(-0.45, Math.min(0.45, slope)));
    this.trackPitch += (targetTrackPitch - this.trackPitch) * Math.min(1, dt * 10);

    // Wrong way detection
    this.wrongWay = this.fwdSpeed > 4 && tangentDotHeading < -0.45;

    // Suspension roll & pitch for expressive juice
    const targetRoll = Math.max(-0.11, Math.min(0.11, -nl * 0.0085 - input.steer * 0.028 * Math.min(1, Math.abs(nf) / 35)));
    const targetPitch = this.braking ? 0.045 : this.boosting ? -0.048 : input.throttle > 0.2 ? -0.022 : 0;
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 9);
    this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 8);
    this.steerAngle += (input.steer * 0.38 - this.steerAngle) * Math.min(1, dt * 12);

    // Particles & Skid marks when drifting or off-track
    if (effects && this.speed > 10) {
      const rearZ = -1.35;
      if (this.drifting || this.slipNorm > 0.38) {
        [-0.96, 0.96].forEach((side) => {
          const wx = this.x + nFwdX * rearZ + nRightX * side;
          const wz = this.z + nFwdZ * rearZ + nRightZ * side;
          effects.emitSkid(wx, this.y, wz, Math.atan2(this.vx, this.vz), 0.32 + this.slipNorm * 0.24);
          if (Math.random() < 0.65) {
            effects.emitSmoke(wx, this.y + 0.18, wz, -this.vx * 0.08, 0.9, -this.vz * 0.08, 0xf1f5f9, 0.9 + this.slipNorm * 0.45, 0.42);
          }
        });
      } else if (this.offTrack && Math.random() < 0.55) {
        const side = (Math.random() > 0.5 ? 1 : -1) * 0.9;
        const wx = this.x + nFwdX * rearZ + nRightX * side;
        const wz = this.z + nFwdZ * rearZ + nRightZ * side;
        effects.emitSmoke(wx, this.y + 0.2, wz, -this.vx * 0.1, 1.3, -this.vz * 0.1, 0xc2b280, 1.15, 0.38);
      }
    }

    // Lap & checkpoint progress tracking
    this._updateRaceProgress(newProj.s, raceTime);

    this.syncMesh(dt, raceTime);
    return { wallHit };
  }

  _updateRaceProgress(newS, raceTime) {
    const L = this.track.totalLength;
    const prevS = this.s;
    const u = newS / L;

    // 4-sector anti-cheat checkpoint progression
    if (u > 0.20 && u < 0.45 && this.maxCheckpoint === 0) this.maxCheckpoint = 1;
    else if (u > 0.45 && u < 0.72 && this.maxCheckpoint === 1) this.maxCheckpoint = 2;
    else if (u > 0.72 && u < 0.95 && this.maxCheckpoint === 2) this.maxCheckpoint = 3;

    // Detect crossing the start/finish line forward (from >0.85 to <0.15)
    if (prevS > L * 0.85 && newS < L * 0.15 && this.maxCheckpoint === 3) {
      const lapDuration = raceTime - this.lapStartTime;
      if (lapDuration > 4) {
        this.lastLap = lapDuration;
        if (lapDuration < this.bestLap) this.bestLap = lapDuration;
      }
      this.lapStartTime = raceTime;
      this.maxCheckpoint = 0;

      if (this.lap >= this.track.def.laps && !this.finished) {
        this.finished = true;
        this.finishTime = raceTime;
        this.lap = this.track.def.laps;
      } else if (!this.finished) {
        this.lap += 1;
      }
      this._lapEvent = true;
    }

    this.lastS = prevS;
    this.s = newS;

    // Smooth monotonic totalProgress so race standings stay flicker-free behind the start line
    if (this.lap === 1 && this.maxCheckpoint === 0 && newS > L * 0.75) {
      this.totalProgress = (newS - L) / L;
    } else if (this.finished) {
      this.totalProgress = this.track.def.laps + 1 + (10000 - this.finishTime) * 0.0001;
    } else {
      this.totalProgress = (this.lap - 1) + u;
    }
  }

  consumeLapEvent() {
    if (this._lapEvent) {
      this._lapEvent = false;
      return true;
    }
    return false;
  }

  syncMesh(dt, time = 0) {
    this.mesh.root.position.set(this.x, this.y, this.z);
    this.mesh.root.rotation.order = 'YXZ';
    this.mesh.root.rotation.y = this.heading;
    this.mesh.root.rotation.x = this.trackPitch;

    this.mesh.bodyTilt.rotation.z = this.roll;
    this.mesh.bodyTilt.rotation.x = this.pitch;
    this.mesh.bodyTilt.position.y = this.onCurb && this.speed > 10 ? Math.sin(time * 55) * 0.032 : 0;

    this.mesh.setBraking(this.braking);
    this.mesh.setBoost(this.boosting ? 1.0 : this.driftCharge * 0.55, time);
    this.mesh.updateWheels(this.fwdSpeed, this.steerAngle, dt);
  }
}

export function resolveCarCollisions(cars, effects, sound) {
  const minDist = 2.95;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.001 && d < minDist) {
        const nx = dx / d;
        const nz = dz / d;
        const overlap = (minDist - d) * 0.52;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;

        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const sep = rvx * nx + rvz * nz;
        if (sep < 0) {
          const impulse = -sep * 0.72;
          a.vx -= nx * impulse;
          a.vz -= nz * impulse;
          b.vx += nx * impulse;
          b.vz += nz * impulse;

          const strength = Math.min(1, Math.abs(sep) / 18);
          if (effects && strength > 0.14) {
            const mx = (a.x + b.x) * 0.5;
            const mz = (a.z + b.z) * 0.5;
            for (let k = 0; k < 3; k++) {
              effects.emitSpark(mx, a.y + 0.65, mz, 0, 1.5, 0);
            }
          }
          if (sound && (a.isPlayer || b.isPlayer) && strength > 0.18) {
            const pCar = a.isPlayer ? a : b;
            if (pCar.impactCooldown <= 0) {
              sound.playImpact(strength);
              pCar.impactCooldown = 0.28;
            }
          }
        }
      }
    }
  }
}
