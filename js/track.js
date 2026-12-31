// Procedural 3D track builder, spline projection math, and themed environments

import * as THREE from 'three';
import {
  createRoadTexture,
  createRoadBumpTexture,
  createTerrainTexture,
  createCheckerTexture,
  createBarrierTexture,
  createBillboardTexture,
  createGantryBannerTexture,
  createRadialGlowTexture,
  createSkyDomeTexture,
  createWaterNormalTexture,
  createBuildingFacadeTexture,
  createChevronTexture,
} from './textures.js';

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export class RaceTrack {
  constructor(def) {
    this.def = def;
    this.group = new THREE.Group();
    this.samples = [];
    this.totalLength = 0;
    this.gantryLights = [];
    this.clouds = [];
    this.waterMesh = null;
    this.waterTex = null;
    this.bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0, cx: 0, cz: 0, span: 1 };
    this.halfRoad = def.roadWidth * 0.5;
    this.halfTotal = this.halfRoad + def.curbWidth;
    this.barrierOffset = this.halfTotal + def.shoulderWidth;
    this.minimapPoints = [];

    this._buildSpline();
    this._buildSkyAndSun();
    this._buildTerrain();
    this._buildRoadRibbon();
    this._buildBarriers();
    this._buildStartFinishGantry();
    this._buildScenery();
  }

  _buildSpline() {
    const pts = this.def.controlPoints.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.45);
    this.totalLength = this.curve.getLength();

    const N = 480;
    const worldUp = new THREE.Vector3(0, 1, 0);
    const rawPos = [];
    for (let i = 0; i < N; i++) {
      rawPos.push(this.curve.getPointAt(i / N));
    }

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      const p = rawPos[i];
      const prev = rawPos[(i - 1 + N) % N];
      const next = rawPos[(i + 1) % N];
      const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
      // Right vector kept strictly horizontal for predictable road banking & car grounding
      const right = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
      const normal = new THREE.Vector3().crossVectors(right, tangent).normalize();
      const heading = Math.atan2(tangent.x, tangent.z);

      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);

      this.samples.push({
        index: i,
        u: i / N,
        s: (i / N) * this.totalLength,
        pos: p,
        tangent,
        right,
        normal,
        heading,
        curvature: 0,
      });
    }

    // Compute signed curvature ahead for AI corner braking and corner boards
    for (let i = 0; i < N; i++) {
      const a = this.samples[i].tangent;
      const b = this.samples[(i + 12) % N].tangent;
      const crossY = a.z * b.x - a.x * b.z;
      const dot = Math.max(-1, Math.min(1, a.x * b.x + a.z * b.z));
      const ang = Math.acos(dot);
      this.samples[i].curvature = crossY >= 0 ? ang : -ang;
    }

    const pad = 40;
    this.bounds = {
      minX: minX - pad,
      maxX: maxX + pad,
      minZ: minZ - pad,
      maxZ: maxZ + pad,
      cx: (minX + maxX) * 0.5,
      cz: (minZ + maxZ) * 0.5,
      span: Math.max(maxX - minX, maxZ - minZ) + pad * 2,
    };

    // Precompute minimap polyline (sampled every 4 steps)
    for (let i = 0; i < N; i += 4) {
      this.minimapPoints.push({ x: this.samples[i].pos.x, z: this.samples[i].pos.z });
    }
  }

  _minDistToTrack(x, z, stride = 3) {
    let bestSq = Infinity;
    let bestY = 0;
    const N = this.samples.length;
    for (let i = 0; i < N; i += stride) {
      const p = this.samples[i].pos;
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestSq) {
        bestSq = d2;
        bestY = p.y;
      }
    }
    return { dist: Math.sqrt(bestSq), y: bestY };
  }

  sampleAtS(s) {
    const N = this.samples.length;
    const wrapped = ((s % this.totalLength) + this.totalLength) % this.totalLength;
    const f = (wrapped / this.totalLength) * N;
    const i0 = Math.floor(f) % N;
    const i1 = (i0 + 1) % N;
    const t = f - Math.floor(f);
    const a = this.samples[i0];
    const b = this.samples[i1];

    const pos = new THREE.Vector3().lerpVectors(a.pos, b.pos, t);
    const tangent = new THREE.Vector3().lerpVectors(a.tangent, b.tangent, t).normalize();
    const right = new THREE.Vector3().lerpVectors(a.right, b.right, t).normalize();
    const normal = new THREE.Vector3().lerpVectors(a.normal, b.normal, t).normalize();
    const heading = Math.atan2(tangent.x, tangent.z);
    return { pos, tangent, right, normal, heading, s: wrapped, index: i0 };
  }

  project(x, z, hintIndex = -1) {
    const N = this.samples.length;
    let bestIdx = 0;
    let bestSq = Infinity;

    if (hintIndex >= 0) {
      const win = 26;
      for (let off = -win; off <= win; off++) {
        const i = (hintIndex + off + N) % N;
        const p = this.samples[i].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestSq) {
          bestSq = d2;
          bestIdx = i;
        }
      }
      // Fallback full scan if drifted far off
      if (bestSq > 65 * 65) {
        bestSq = Infinity;
        for (let i = 0; i < N; i++) {
          const p = this.samples[i].pos;
          const dx = x - p.x;
          const dz = z - p.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestSq) {
            bestSq = d2;
            bestIdx = i;
          }
        }
      }
    } else {
      for (let i = 0; i < N; i++) {
        const p = this.samples[i].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestSq) {
          bestSq = d2;
          bestIdx = i;
        }
      }
    }

    const s0 = this.samples[bestIdx];
    const segLen = this.totalLength / N;
    const dx = x - s0.pos.x;
    const dz = z - s0.pos.z;
    const along = dx * s0.tangent.x + dz * s0.tangent.z;
    const frac = Math.max(-0.5, Math.min(0.5, along / segLen));
    const sNext = frac >= 0 ? this.samples[(bestIdx + 1) % N] : this.samples[(bestIdx - 1 + N) % N];
    const blend = Math.abs(frac);

    const roadY = s0.pos.y * (1 - blend) + sNext.pos.y * blend;
    const lateral = dx * s0.right.x + dz * s0.right.z;
    const s = (((bestIdx + frac) / N) * this.totalLength + this.totalLength) % this.totalLength;

    return {
      index: bestIdx,
      s,
      lateral,
      roadY,
      tangent: s0.tangent,
      right: s0.right,
      normal: s0.normal,
      heading: s0.heading,
      curvature: s0.curvature,
      samplePos: s0.pos,
    };
  }

  _buildSkyAndSun() {
    const tex = createSkyDomeTexture(
      this.def.skyTop,
      this.def.skyMid,
      this.def.skyHorizon,
      this.def.isNight
    );
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(950, 32, 20),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false })
    );
    sky.position.set(this.bounds.cx, 0, this.bounds.cz);
    this.group.add(sky);

    // Sun / Moon disc & glow
    const sunDir = new THREE.Vector3(...this.def.sunDir).normalize();
    const sunPos = new THREE.Vector3(
      this.bounds.cx + sunDir.x * 760,
      sunDir.y * 760,
      this.bounds.cz + sunDir.z * 760
    );
    const sunGlowTex = createRadialGlowTexture(
      this.def.isNight ? 'rgba(200,225,255,0.95)' : 'rgba(255,244,200,1)',
      'rgba(255,200,120,0)'
    );
    const sunSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: sunGlowTex,
        color: this.def.isNight ? 0xcad8ff : 0xffdf9a,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    sunSprite.position.copy(sunPos);
    const sz = this.def.isNight ? 95 : 220;
    sunSprite.scale.set(sz, sz, 1);
    this.group.add(sunSprite);

    // Fluffy stylized clouds for daytime tracks
    if (!this.def.isNight) {
      const rand = seededRand(this.def.id === 'costa' ? 101 : 202);
      const cloudMat = new THREE.MeshStandardMaterial({
        color: this.def.theme === 'coastal' ? 0xfff3e3 : 0xffffff,
        roughness: 0.95,
        metalness: 0,
        fog: false,
      });
      for (let i = 0; i < 20; i++) {
        const g = new THREE.Group();
        const puffs = 3 + Math.floor(rand() * 3);
        for (let p = 0; p < puffs; p++) {
          const r = 14 + rand() * 16;
          const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), cloudMat);
          m.position.set((p - puffs * 0.5) * 16, (rand() - 0.5) * 6, (rand() - 0.5) * 10);
          m.scale.set(1.25, 0.55, 0.95);
          g.add(m);
        }
        const angle = (i / 20) * Math.PI * 2 + rand() * 0.25;
        const rad = 280 + rand() * 240;
        g.position.set(
          this.bounds.cx + Math.cos(angle) * rad,
          105 + rand() * 55,
          this.bounds.cz + Math.sin(angle) * rad
        );
        this.group.add(g);
        this.clouds.push({ mesh: g, speed: 1.5 + rand() * 2.2 });
      }
    }
  }

  _buildTerrain() {
    const tex = createTerrainTexture(this.def);
    const size = 1200;
    const segs = 120;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const clearance = this.barrierOffset + 6;
    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i) + this.bounds.cx;
      const wz = pos.getZ(i) + this.bounds.cz;
      const info = this._minDistToTrack(wx, wz, 2);

      // Gentle rolling base terrain
      let h = Math.sin(wx * 0.012) * Math.cos(wz * 0.011) * 8 +
              Math.sin(wx * 0.029 + wz * 0.023) * 3.5;

      if (this.def.theme === 'coastal') {
        // Sloping toward sea on the -X / +Z side
        if (wx < -85 || wz > 235) {
          h = -9.5;
        } else if (info.dist > clearance + 45) {
          h = Math.max(-2, h + (info.dist - clearance - 45) * 0.09);
        }
      } else if (this.def.theme === 'alpine') {
        if (info.dist > clearance + 28) {
          h = info.y + (info.dist - clearance - 28) * 0.22 + Math.abs(h) * 1.1;
        }
      } else {
        // Tokyo bay: mostly flat reclaimed city island surrounded by dark bay
        if (info.dist > clearance + 120) {
          h = -6.5;
        } else {
          h = -0.35;
        }
      }

      // Smoothly conform terrain just below the track ribbon so road never clips
      const roadBed = info.y - 0.38;
      if (info.dist <= clearance) {
        h = roadBed;
      } else if (info.dist < clearance + 26) {
        const t = (info.dist - clearance) / 26;
        const smooth = t * t * (3 - 2 * t);
        h = roadBed * (1 - smooth) + h * smooth;
      }

      pos.setY(i, h);
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: this.def.isNight ? 0.85 : 0.94,
      metalness: 0.05,
    });
    const terrain = new THREE.Mesh(geo, mat);
    terrain.position.set(this.bounds.cx, 0, this.bounds.cz);
    terrain.receiveShadow = true;
    this.group.add(terrain);

    // Ocean / Bay water plane
    if (this.def.waterLevel !== null) {
      this.waterTex = createWaterNormalTexture();
      const waterMat = new THREE.MeshStandardMaterial({
        color: this.def.waterColor,
        map: this.waterTex,
        roughness: this.def.isNight ? 0.14 : 0.22,
        metalness: this.def.isNight ? 0.72 : 0.35,
      });
      this.waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), waterMat);
      this.waterMesh.rotation.x = -Math.PI / 2;
      this.waterMesh.position.set(this.bounds.cx, this.def.waterLevel, this.bounds.cz);
      this.waterMesh.receiveShadow = false;
      this.group.add(this.waterMesh);
    }
  }

  _buildRoadRibbon() {
    const N = this.samples.length;
    const half = this.halfTotal;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    const tileLen = 18;
    for (let i = 0; i <= N; i++) {
      const s = this.samples[i % N];
      const vCoord = (i / N) * (this.totalLength / tileLen);
      const L = new THREE.Vector3().copy(s.pos).addScaledVector(s.right, -half);
      const R = new THREE.Vector3().copy(s.pos).addScaledVector(s.right, half);

      positions.push(L.x, L.y, L.z, R.x, R.y, R.z);
      normals.push(s.normal.x, s.normal.y, s.normal.z, s.normal.x, s.normal.y, s.normal.z);
      uvs.push(0, vCoord, 1, vCoord);
    }

    for (let i = 0; i < N; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Verified upward-facing (+Y) winding
      indices.push(a, b, c, b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const roadTex = createRoadTexture(this.def);
    const bumpTex = createRoadBumpTexture();
    bumpTex.repeat.set(3, this.totalLength / 10);

    const mat = new THREE.MeshStandardMaterial({
      map: roadTex,
      bumpMap: bumpTex,
      bumpScale: 0.04,
      roughness: this.def.asphaltRoughness,
      metalness: this.def.isNight ? 0.35 : 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const roadMesh = new THREE.Mesh(geo, mat);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    // Solid shoulder skirt down to ground so elevated roads sit on embankments
    this._buildShoulderSkirts();
  }

  _buildShoulderSkirts() {
    const N = this.samples.length;
    const mat = new THREE.MeshStandardMaterial({
      color: this.def.isNight ? 0x1e2433 : this.def.theme === 'alpine' ? 0x6b7280 : 0x8b816f,
      roughness: 0.92,
      metalness: 0.05,
    });
    const half = this.halfTotal;
    const outer = this.barrierOffset + 1.0;

    [-1, 1].forEach((side) => {
      const pos = [];
      const idx = [];
      for (let i = 0; i <= N; i++) {
        const s = this.samples[i % N];
        const inner = new THREE.Vector3().copy(s.pos).addScaledVector(s.right, side * half);
        const edge = new THREE.Vector3().copy(s.pos).addScaledVector(s.right, side * outer);
        const base = new THREE.Vector3(edge.x, edge.y - 10, edge.z);
        pos.push(inner.x, inner.y - 0.03, inner.z, edge.x, edge.y - 0.14, edge.z, base.x, base.y, base.z);
      }
      for (let i = 0; i < N; i++) {
        const a = i * 3;
        const b = a + 1;
        const c = a + 2;
        const a2 = a + 3;
        const b2 = a + 4;
        const c2 = a + 5;
        if (side > 0) {
          idx.push(a, b, a2, b, b2, a2);
          idx.push(b, c, b2, c, c2, b2);
        } else {
          idx.push(b, a, a2, b2, b, a2);
          idx.push(c, b, b2, c2, c, b2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    });
  }

  _buildBarriers() {
    const N = this.samples.length;
    const tex = createBarrierTexture(this.def.barrierA, this.def.barrierB);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.48,
      metalness: 0.3,
      side: THREE.DoubleSide,
    });

    const wallH = 1.25;
    const offset = this.barrierOffset;
    const tileLen = 14;

    [-1, 1].forEach((side) => {
      const pos = [];
      const uvs = [];
      const idx = [];
      for (let i = 0; i <= N; i++) {
        const s = this.samples[i % N];
        const b = new THREE.Vector3().copy(s.pos).addScaledVector(s.right, side * offset);
        const u = (i / N) * (this.totalLength / tileLen);
        pos.push(b.x, b.y - 0.15, b.z, b.x, b.y + wallH, b.z);
        uvs.push(u, 0, u, 1);
      }
      for (let i = 0; i < N; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    });

    // Subtle neon accent rail strip for Tokyo night
    if (this.def.isNight) {
      const neonColors = [0xff2e93, 0x00e5ff];
      [-1, 1].forEach((side, sIdx) => {
        const pts = [];
        for (let i = 0; i < N; i += 2) {
          const s = this.samples[i];
          pts.push(new THREE.Vector3().copy(s.pos).addScaledVector(s.right, side * (offset - 0.12)).add(new THREE.Vector3(0, wallH + 0.08, 0)));
        }
        const curve = new THREE.CatmullRomCurve3(pts, true);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 240, 0.1, 4, true),
          new THREE.MeshBasicMaterial({ color: neonColors[sIdx] })
        );
        this.group.add(tube);
      });
    }
  }

  _buildStartFinishGantry() {
    const start = this.samples[0];
    const span = this.barrierOffset * 2 + 2.5;
    const height = 8.4;

    const gantry = new THREE.Group();
    gantry.position.copy(start.pos);
    gantry.rotation.y = start.heading;

    // Checkered line decal across the road
    const checkerTex = createCheckerTexture();
    const checker = new THREE.Mesh(
      new THREE.PlaneGeometry(this.def.roadWidth + 0.4, 4.4),
      new THREE.MeshStandardMaterial({
        map: checkerTex,
        roughness: 0.72,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
    checker.rotation.x = -Math.PI / 2;
    checker.position.y = 0.04;
    checker.receiveShadow = true;
    gantry.add(checker);

    // Starting grid boxes painted behind the line
    const boxMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.68,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    for (let i = 0; i < 4; i++) {
      const zOff = -10 - i * 8;
      const xOff = (i % 2 === 0 ? -1 : 1) * 3.4;
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.25), boxMat);
      bar.rotation.x = -Math.PI / 2;
      bar.position.set(xOff, 0.045, zOff + 2.2);
      gantry.add(bar);
      const sideL = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 1.5), boxMat);
      sideL.rotation.x = -Math.PI / 2;
      sideL.position.set(xOff - 1.2, 0.045, zOff + 1.5);
      gantry.add(sideL);
      const sideR = sideL.clone();
      sideR.position.x = xOff + 1.2;
      gantry.add(sideR);
    }

    // Steel pillars
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.75 });
    const pGeo = new THREE.BoxGeometry(1.1, height, 1.4);
    const pL = new THREE.Mesh(pGeo, pillarMat);
    pL.position.set(-span * 0.5, height * 0.5, 0);
    pL.castShadow = true;
    const pR = pL.clone();
    pR.position.x = span * 0.5;
    gantry.add(pL, pR);

    // Overhead bridge banner
    const bannerTex = createGantryBannerTexture(this.def.name);
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(span + 1.2, 2.5, 1.8),
      [
        pillarMat,
        pillarMat,
        pillarMat,
        pillarMat,
        new THREE.MeshBasicMaterial({ map: bannerTex }),
        new THREE.MeshBasicMaterial({ map: bannerTex }),
      ]
    );
    beam.position.set(0, height - 1.2, 0);
    beam.castShadow = true;
    gantry.add(beam);

    // 5 F1 starting light pods hanging under gantry facing drivers (-Z side)
    const housingMat = new THREE.MeshStandardMaterial({ color: 0x090b10, roughness: 0.4, metalness: 0.6 });
    this.gantryLights = [];
    for (let i = 0; i < 5; i++) {
      const lx = (i - 2) * 1.9;
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.4, 0.65), housingMat);
      pod.position.set(lx, height - 3.05, -0.5);
      gantry.add(pod);

      const bulbMat = new THREE.MeshBasicMaterial({ color: 0x260909 });
      const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.32, 16), bulbMat);
      bulb.position.set(lx, height - 3.05, -0.84);
      bulb.rotation.y = Math.PI;
      gantry.add(bulb);
      this.gantryLights.push(bulbMat);
    }

    this.group.add(gantry);
  }

  setCountdownLights(stage) {
    // stage: -1 = off, 1..5 = red pods lit, 6 = GO (green)
    this.gantryLights.forEach((mat, idx) => {
      if (stage === 6) {
        mat.color.setHex(0x22ff66);
      } else if (stage >= 1 && idx < stage) {
        mat.color.setHex(0xff2020);
      } else {
        mat.color.setHex(0x260909);
      }
    });
  }

  _buildScenery() {
    const rand = seededRand(this.def.id === 'montagne' ? 505 : this.def.id === 'tokyo' ? 808 : 303);

    // 1. Grandstands flanking start/finish straight
    this._placeGrandstand(22, 1);
    this._placeGrandstand(50, -1);

    // 2. Sponsor billboards on outside of sweeping turns
    const billMatCache = [];
    for (let b = 0; b < 6; b++) {
      const tex = createBillboardTexture(b, this.def.isNight);
      billMatCache.push(
        this.def.isNight
          ? new THREE.MeshBasicMaterial({ map: tex })
          : new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 })
      );
    }
    const N = this.samples.length;
    for (let i = 30; i < N - 20; i += 44) {
      const s = this.samples[i];
      const outside = s.curvature > 0 ? -1 : 1;
      const dist = this.barrierOffset + 4.5;
      const bx = s.pos.x + s.right.x * outside * dist;
      const bz = s.pos.z + s.right.z * outside * dist;
      if (this._minDistToTrack(bx, bz, 3).dist < this.barrierOffset + 3.2) continue;

      const board = new THREE.Group();
      board.position.set(bx, s.pos.y, bz);
      board.rotation.y = s.heading + Math.PI * 0.5 * outside;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(10.5, 3.0, 0.35), billMatCache[(i / 44) % billMatCache.length | 0]);
      panel.position.y = 3.2;
      panel.castShadow = true;
      board.add(panel);
      const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.4 });
      const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 3.2, 6), postMat);
      postL.position.set(-4, 1.5, 0);
      const postR = postL.clone();
      postR.position.x = 4;
      board.add(postL, postR);
      this.group.add(board);
    }

    // 3. Corner chevron distance boards on sharp turns with proper poles & arrow textures
    const chevLeftTex = createChevronTexture(this.def.isNight ? '#0f172a' : '#111827', this.def.isNight ? '#00f5ff' : '#facc15', -1);
    const chevRightTex = createChevronTexture(this.def.isNight ? '#0f172a' : '#111827', this.def.isNight ? '#00f5ff' : '#facc15', 1);
    const chevLeftMat = new THREE.MeshBasicMaterial({ map: chevLeftTex });
    const chevRightMat = new THREE.MeshBasicMaterial({ map: chevRightTex });
    const chevPostMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.4 });
    for (let i = 0; i < N; i += 10) {
      const s = this.samples[i];
      if (Math.abs(s.curvature) < 0.24) continue;
      const outside = s.curvature > 0 ? -1 : 1;
      const px = s.pos.x + s.right.x * outside * (this.barrierOffset + 1.05);
      const pz = s.pos.z + s.right.z * outside * (this.barrierOffset + 1.05);
      const signGroup = new THREE.Group();
      signGroup.position.set(px, s.pos.y, pz);
      signGroup.rotation.y = s.heading;
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(1.35, 1.15, 0.14),
        s.curvature > 0 ? chevLeftMat : chevRightMat
      );
      board.position.y = 2.05;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 2.2, 6), chevPostMat);
      post.position.y = 0.95;
      signGroup.add(board, post);
      this.group.add(signGroup);
    }

    // 4. Theme-specific props
    if (this.def.theme === 'coastal') {
      this._buildCoastalProps(rand);
    } else if (this.def.theme === 'alpine') {
      this._buildAlpineProps(rand);
    } else {
      this._buildNightCityProps(rand);
    }
  }

  _placeGrandstand(sampleIdx, side) {
    const s = this.samples[sampleIdx % this.samples.length];
    const dist = this.barrierOffset + 11.5;
    const gx = s.pos.x + s.right.x * side * dist;
    const gz = s.pos.z + s.right.z * side * dist;
    if (this._minDistToTrack(gx, gz, 2).dist < this.barrierOffset + 8.5) return;

    const stand = new THREE.Group();
    stand.position.set(gx, s.pos.y - 0.15, gz);
    // Face directly toward the road (+Z faces the track centerline)
    stand.rotation.y = s.heading + (side > 0 ? Math.PI / 2 : -Math.PI / 2);

    const concreteMat = new THREE.MeshStandardMaterial({ color: this.def.isNight ? 0x1e293b : 0xcbd5e1, roughness: 0.85 });
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.65 });
    const seatColors = [0xef4444, 0xf59e0b, 0x3b82f6, 0x10b981];

    // Solid concrete foundation plinth anchored deep into terrain
    const foundation = new THREE.Mesh(new THREE.BoxGeometry(36.4, 3.0, 10.6), concreteMat);
    foundation.position.set(0, -1.0, -3.2);
    stand.add(foundation);

    for (let tier = 0; tier < 4; tier++) {
      const h = 1.4 + tier * 1.35;
      const row = new THREE.Mesh(
        new THREE.BoxGeometry(36, h, 2.35),
        new THREE.MeshStandardMaterial({ color: this.def.isNight ? 0x1e293b : seatColors[tier % seatColors.length], roughness: 0.72 })
      );
      row.position.set(0, h * 0.5, -tier * 2.25);
      row.castShadow = true;
      row.receiveShadow = true;
      stand.add(row);
    }
    // Canopy roof sloped upward toward the track
    const roof = new THREE.Mesh(new THREE.BoxGeometry(38, 0.55, 11.2), baseMat);
    roof.position.set(0, 9.6, -3.2);
    roof.rotation.x = 0.08;
    roof.castShadow = true;
    stand.add(roof);
    const colMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.4 });
    [-16, -6, 6, 16].forEach((cx) => {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 10.2, 6), colMat);
      col.position.set(cx, 4.9, -7.2);
      stand.add(col);
    });
    this.group.add(stand);
  }

  _buildCoastalProps(rand) {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f35, roughness: 0.92 });
    const cypressMat = new THREE.MeshStandardMaterial({ color: 0x2d6a3e, roughness: 0.85 });
    const palmMat = new THREE.MeshStandardMaterial({ color: 0x4b8b3b, roughness: 0.82 });
    const villaMat = new THREE.MeshStandardMaterial({ color: 0xf6e8d5, roughness: 0.75 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xc25435, roughness: 0.8 });

    const clearance = this.barrierOffset + 7.5;
    for (let i = 0; i < 150; i++) {
      const x = this.bounds.cx + (rand() - 0.5) * 560;
      const z = this.bounds.cz + (rand() - 0.5) * 560;
      if (x < -82 || z > 228) continue;
      const info = this._minDistToTrack(x, z, 2);
      if (info.dist < clearance) continue;

      const isPalm = rand() > 0.52;
      const tree = new THREE.Group();
      tree.position.set(x, info.y - 0.25, z);
      const scale = 0.8 + rand() * 0.75;
      if (isPalm) {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.36, 7.5, 6), trunkMat);
        trunk.position.y = 3.7;
        trunk.rotation.z = (rand() - 0.5) * 0.14;
        trunk.castShadow = true;
        tree.add(trunk);
        for (let f = 0; f < 5; f++) {
          const leaf = new THREE.Mesh(new THREE.ConeGeometry(1.1, 4.4, 5), palmMat);
          leaf.position.set(0, 7.4, 0);
          leaf.rotation.order = 'YXZ';
          leaf.rotation.y = (f / 5) * Math.PI * 2;
          leaf.rotation.x = 1.15;
          leaf.scale.set(0.85, 1, 0.22);
          leaf.castShadow = true;
          tree.add(leaf);
        }
      } else {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.38, 2.2, 6), trunkMat);
        trunk.position.y = 1.1;
        const foliage = new THREE.Mesh(new THREE.ConeGeometry(2.1, 8.8, 7), cypressMat);
        foliage.position.y = 5.4;
        foliage.castShadow = true;
        tree.add(trunk, foliage);
      }
      tree.scale.setScalar(scale);
      this.group.add(tree);
    }

    // Coastal villas tucked into the hills
    for (let i = 0; i < 16; i++) {
      const x = this.bounds.cx + (rand() - 0.3) * 440;
      const z = this.bounds.cz + (rand() - 0.5) * 440;
      if (x < -55 || z > 200) continue;
      const info = this._minDistToTrack(x, z, 2);
      if (info.dist < clearance + 22) continue;
      const v = new THREE.Group();
      const w = 10 + rand() * 8;
      const h = 5.5 + rand() * 4;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, 8 + rand() * 6), villaMat);
      body.position.y = h * 0.5;
      body.castShadow = true;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.72, 3.2, 4), roofMat);
      roof.position.y = h + 1.5;
      roof.rotation.y = Math.PI * 0.25;
      v.add(body, roof);
      v.position.set(x, info.y, z);
      v.rotation.y = rand() * Math.PI;
      this.group.add(v);
    }

    // Distant coastal islands
    const islandMat = new THREE.MeshStandardMaterial({ color: 0x5f7c54, roughness: 0.95 });
    [[-340, 220, 75, 36], [-280, -80, 58, 28], [-190, 380, 82, 40]].forEach(([ix, iz, r, h]) => {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8), islandMat);
      m.position.set(ix, this.def.waterLevel + h * 0.32, iz);
      m.scale.set(1.4, 1, 0.9);
      this.group.add(m);
    });
  }

  _buildAlpineProps(rand) {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x523b28, roughness: 0.95 });
    const pineMat1 = new THREE.MeshStandardMaterial({ color: 0x1e5631, roughness: 0.88 });
    const pineMat2 = new THREE.MeshStandardMaterial({ color: 0x2c6e49, roughness: 0.88 });
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x7b818a, roughness: 0.92 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.82 });

    const clearance = this.barrierOffset + 7.5;
    for (let i = 0; i < 190; i++) {
      const x = this.bounds.cx + (rand() - 0.5) * 600;
      const z = this.bounds.cz + (rand() - 0.5) * 600;
      const info = this._minDistToTrack(x, z, 2);
      if (info.dist < clearance) continue;
      const g = new THREE.Group();
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 2.8, 6), trunkMat);
      t.position.y = 1.4;
      const m1 = new THREE.Mesh(new THREE.ConeGeometry(2.8, 5.5, 7), i % 2 === 0 ? pineMat1 : pineMat2);
      m1.position.y = 4.5;
      m1.castShadow = true;
      const m2 = new THREE.Mesh(new THREE.ConeGeometry(2.0, 4.8, 7), pineMat1);
      m2.position.y = 7.4;
      m2.castShadow = true;
      g.add(t, m1, m2);
      g.position.set(x, info.y + (info.dist - clearance) * 0.04, z);
      g.scale.setScalar(0.85 + rand() * 0.95);
      this.group.add(g);
    }

    // Dramatic snow-capped mountain ring on the horizon
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      const dist = 420 + (i % 3) * 65;
      const h = 115 + rand() * 95;
      const r = 85 + rand() * 55;
      const mx = this.bounds.cx + Math.cos(ang) * dist;
      const mz = this.bounds.cz + Math.sin(ang) * dist;
      const peak = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), rockMat);
      peak.position.set(mx, h * 0.36, mz);
      this.group.add(peak);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.42, h * 0.42, 7), snowMat);
      cap.position.set(mx, h * 0.36 + h * 0.31, mz);
      this.group.add(cap);
    }
  }

  _buildNightCityProps(rand) {
    const facadeA = createBuildingFacadeTexture('#111827', '#fde047');
    const facadeB = createBuildingFacadeTexture('#161b33', '#38bdf8');
    const facadeC = createBuildingFacadeTexture('#1f1530', '#f472b6');
    const facades = [facadeA, facadeB, facadeC];

    const clearance = this.barrierOffset + 10;
    for (let i = 0; i < 95; i++) {
      const x = this.bounds.cx + (rand() - 0.5) * 680;
      const z = this.bounds.cz + (rand() - 0.5) * 680;
      const info = this._minDistToTrack(x, z, 2);
      if (info.dist < clearance) continue;
      if (info.dist > 260 && rand() > 0.4) continue;

      const w = 14 + rand() * 20;
      const d = 14 + rand() * 20;
      const h = 28 + rand() * 95;
      const mat = new THREE.MeshStandardMaterial({
        map: facades[i % facades.length],
        emissiveMap: facades[i % facades.length],
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.62,
        roughness: 0.45,
        metalness: 0.55,
      });
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      b.position.set(x, h * 0.5 - 1, z);
      this.group.add(b);
    }

    // Trackside glowing streetlamps
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.8, roughness: 0.3 });
    const glowTex = createRadialGlowTexture('rgba(180,235,255,1)', 'rgba(100,180,255,0)');
    const N = this.samples.length;
    for (let i = 0; i < N; i += 20) {
      const s = this.samples[i];
      const side = (i / 20) % 2 === 0 ? 1 : -1;
      const lx = s.pos.x + s.right.x * side * (this.barrierOffset + 1.4);
      const lz = s.pos.z + s.right.z * side * (this.barrierOffset + 1.4);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 8.5, 6), poleMat);
      pole.position.set(lx, s.pos.y + 4.2, lz);
      this.group.add(pole);

      const bulb = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.25, 0.5),
        new THREE.MeshBasicMaterial({ color: 0xd8f3ff })
      );
      bulb.position.set(
        lx - s.right.x * side * 1.4,
        s.pos.y + 8.4,
        lz - s.right.z * side * 1.4
      );
      bulb.rotation.y = s.heading;
      this.group.add(bulb);

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: side > 0 ? 0x67e8f9 : 0xf472b6,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      halo.position.copy(bulb.position);
      halo.scale.set(9.5, 9.5, 1);
      this.group.add(halo);
    }
  }

  update(dt, time) {
    for (const c of this.clouds) {
      c.mesh.position.x += Math.sin(time * 0.05) * c.speed * dt * 0.4;
      c.mesh.position.z += c.speed * dt * 0.4;
      if (c.mesh.position.z > this.bounds.cz + 420) {
        c.mesh.position.z = this.bounds.cz - 420;
      }
    }
    if (this.waterTex) {
      this.waterTex.offset.x = (time * 0.012) % 1;
      this.waterTex.offset.y = (time * 0.008) % 1;
    }
  }
}
