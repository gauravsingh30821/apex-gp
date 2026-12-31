// Pooled particle FX (tire smoke, dirt dust, sparks) and skid mark decals

import * as THREE from 'three';
import { createRadialGlowTexture } from './textures.js';

export class EffectsManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.smokeTex = createRadialGlowTexture('rgba(235,238,245,0.68)', 'rgba(235,238,245,0)');
    this.particles = [];
    this.maxParticles = 160;
    for (let i = 0; i < this.maxParticles; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.smokeTex,
        color: 0xf1f5f9,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      this.group.add(sp);
      this.particles.push({
        sprite: sp,
        life: 0,
        maxLife: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        startScale: 0.6,
        endScale: 2.2,
        startOpacity: 0.5,
      });
    }
    this.pCursor = 0;

    // Ring buffer of flat skid mark quads
    this.skids = [];
    this.maxSkids = 340;
    this.skidGeo = new THREE.PlaneGeometry(0.36, 1.05);
    this.skidGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < this.maxSkids; i++) {
      const m = new THREE.Mesh(
        this.skidGeo,
        new THREE.MeshBasicMaterial({
          color: 0x0b0c10,
          transparent: true,
          opacity: 0.0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        })
      );
      m.visible = false;
      this.group.add(m);
      this.skids.push({ mesh: m, life: 0, maxLife: 9 });
    }
    this.sCursor = 0;
  }

  emitSmoke(x, y, z, vx = 0, vy = 1.2, vz = 0, color = 0xe8edf5, scale = 1.0, opacity = 0.48) {
    const p = this.particles[this.pCursor];
    this.pCursor = (this.pCursor + 1) % this.maxParticles;
    p.sprite.position.set(x, y, z);
    p.sprite.material.color.setHex(color);
    p.sprite.material.blending = THREE.NormalBlending;
    p.sprite.visible = true;
    p.vx = vx + (Math.random() - 0.5) * 1.4;
    p.vy = vy + Math.random() * 0.9;
    p.vz = vz + (Math.random() - 0.5) * 1.4;
    p.startScale = 0.55 * scale;
    p.endScale = 2.6 * scale;
    p.startOpacity = opacity;
    p.life = 0.55 + Math.random() * 0.35;
    p.maxLife = p.life;
  }

  emitSpark(x, y, z, vx, vy, vz) {
    const p = this.particles[this.pCursor];
    this.pCursor = (this.pCursor + 1) % this.maxParticles;
    p.sprite.position.set(x, y, z);
    p.sprite.material.color.setHex(Math.random() > 0.4 ? 0xfbbf24 : 0xffffff);
    p.sprite.material.blending = THREE.AdditiveBlending;
    p.sprite.visible = true;
    p.vx = vx + (Math.random() - 0.5) * 6;
    p.vy = vy + 2 + Math.random() * 4;
    p.vz = vz + (Math.random() - 0.5) * 6;
    p.startScale = 0.42;
    p.endScale = 0.08;
    p.startOpacity = 0.95;
    p.life = 0.22 + Math.random() * 0.16;
    p.maxLife = p.life;
  }

  emitSkid(x, y, z, heading, opacity = 0.38) {
    const s = this.skids[this.sCursor];
    this.sCursor = (this.sCursor + 1) % this.maxSkids;
    s.mesh.position.set(x, y + 0.035, z);
    s.mesh.rotation.y = heading;
    s.mesh.material.opacity = opacity;
    s.mesh.visible = true;
    s.life = 9.0;
    s.maxLife = 9.0;
  }

  update(dt) {
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        continue;
      }
      const t = 1 - p.life / p.maxLife;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      p.vx *= 1 - dt * 2.2;
      p.vz *= 1 - dt * 2.2;
      const sc = p.startScale + (p.endScale - p.startScale) * t;
      p.sprite.scale.set(sc, sc, 1);
      p.sprite.material.opacity = p.startOpacity * (1 - t);
    }

    for (let i = 0; i < this.maxSkids; i++) {
      const s = this.skids[i];
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
      } else if (s.life < 2.0) {
        s.mesh.material.opacity = (s.life / 2.0) * 0.35;
      }
    }
  }

  clear() {
    for (const p of this.particles) {
      p.life = 0;
      p.sprite.visible = false;
    }
    for (const s of this.skids) {
      s.life = 0;
      s.mesh.visible = false;
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.skidGeo.dispose();
    this.smokeTex.dispose();
  }
}
