// Procedural sculpted 3D sports/GT car builder (+Z forward, +Y up, +X left)

import * as THREE from 'three';
import { createCarShadowTexture, createRadialGlowTexture, createHeadlightPoolTexture } from './textures.js';

let sharedShadowTex = null;
let sharedGlowTex = null;
let sharedHeadlightTex = null;

function getSharedTextures() {
  if (!sharedShadowTex) sharedShadowTex = createCarShadowTexture();
  if (!sharedGlowTex) sharedGlowTex = createRadialGlowTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
  if (!sharedHeadlightTex) sharedHeadlightTex = createHeadlightPoolTexture();
  return { shadowTex: sharedShadowTex, glowTex: sharedGlowTex, headlightTex: sharedHeadlightTex };
}

export function createCarMesh(spec, isNight = false) {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group(); // Rolls & pitches on suspension
  root.add(bodyTilt);

  const { shadowTex, glowTex, headlightTex } = getSharedTextures();

  // Contact shadow right under the tires
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 5.4),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.04;
  root.add(shadow);

  // Materials
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: spec.bodyColor,
    roughness: 0.24,
    metalness: 0.42,
    clearcoat: 1.0,
    clearcoatRoughness: 0.14,
  });
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: spec.accentColor,
    roughness: 0.28,
    metalness: 0.35,
    clearcoat: 0.9,
  });
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x161922,
    roughness: 0.55,
    metalness: 0.45,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1322,
    roughness: 0.08,
    metalness: 0.75,
    clearcoat: 1.0,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.88, metalness: 0.08 });
  const rimMat = new THREE.MeshStandardMaterial({ color: spec.rimColor, roughness: 0.28, metalness: 0.88 });
  const brakeLightMat = new THREE.MeshBasicMaterial({ color: 0x8a0f18 });
  const headLightMat = new THREE.MeshBasicMaterial({ color: 0xfff8e6 });

  const width = spec.bodyStyle === 'hyper' ? 2.12 : spec.bodyStyle === 'aero' ? 2.04 : 1.98;
  const length = 4.6;

  // Sculpted side-profile extruded chassis (+X in shape becomes +Z forward after rotateY)
  const profile = new THREE.Shape();
  profile.moveTo(-2.22, 0.30);     // rear bottom
  profile.lineTo(-2.28, 0.80);     // rear bumper
  profile.lineTo(-1.72, 0.94);     // rear deck
  profile.lineTo(-0.98, 1.30);     // rear glass slope
  profile.lineTo(0.16, 1.32);      // roof line
  profile.lineTo(1.06, 0.88);      // windshield slope
  profile.lineTo(1.98, 0.68);      // hood curve
  profile.lineTo(2.30, 0.48);      // nose tip
  profile.lineTo(2.24, 0.28);      // front splitter edge
  profile.closePath();

  const extrudeGeo = new THREE.ExtrudeGeometry(profile, {
    depth: width - 0.16,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.08,
    bevelThickness: 0.08,
  });
  // Center extrusion in Z, then rotate so shape +X maps to +Z (forward)
  extrudeGeo.translate(0, 0, -(width - 0.16) * 0.5);
  extrudeGeo.rotateY(-Math.PI / 2);

  const hull = new THREE.Mesh(extrudeGeo, paintMat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyTilt.add(hull);

  // Flared side skirts & lower aero splitter/diffuser
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, 0.18, length - 0.35), carbonMat);
  skirt.position.set(0, 0.30, -0.02);
  bodyTilt.add(skirt);

  const frontSplitter = new THREE.Mesh(new THREE.BoxGeometry(width + 0.12, 0.08, 0.55), carbonMat);
  frontSplitter.position.set(0, 0.24, 2.15);
  bodyTilt.add(frontSplitter);

  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(width * 0.88, 0.22, 0.35), carbonMat);
  diffuser.position.set(0, 0.32, -2.20);
  bodyTilt.add(diffuser);

  // Sleek tapered glass canopy protruding cleanly past the beveled hull (+0.08 bevelSize/Thickness)
  const glassProfile = new THREE.Shape();
  glassProfile.moveTo(-1.54, 0.96);
  glassProfile.lineTo(-0.98, 1.38);
  glassProfile.lineTo(0.18, 1.40);
  glassProfile.lineTo(1.10, 0.94);
  glassProfile.lineTo(1.02, 0.88);
  glassProfile.lineTo(-1.50, 0.92);
  glassProfile.closePath();

  const glassGeo = new THREE.ExtrudeGeometry(glassProfile, {
    depth: width + 0.02,
    bevelEnabled: false,
  });
  glassGeo.translate(0, 0, -(width + 0.02) * 0.5);
  glassGeo.rotateY(-Math.PI / 2);
  const canopyGlass = new THREE.Mesh(glassGeo, glassMat);
  bodyTilt.add(canopyGlass);

  // Thin roof cap framing the side glass cleanly
  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(width - 0.14, 0.055, 1.18), paintMat);
  roofCap.position.set(0, 1.41, -0.40);
  roofCap.castShadow = true;
  bodyTilt.add(roofCap);

  // Flush sloped racing stripes following roof, hood, and rear deck angles
  const roofStripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 1.2), accentMat);
  roofStripe.position.set(0, 1.445, -0.40);
  bodyTilt.add(roofStripe);

  const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.96), accentMat);
  hoodStripe.position.set(0, 0.865, 1.54);
  hoodStripe.rotation.x = 0.21;
  bodyTilt.add(hoodStripe);

  const deckStripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.58), accentMat);
  deckStripe.position.set(0, 0.955, -1.96);
  deckStripe.rotation.x = -0.24;
  bodyTilt.add(deckStripe);

  // Rear fascia black recessed trim for sharp motorsport rear view
  const rearFascia = new THREE.Mesh(new THREE.BoxGeometry(width - 0.16, 0.28, 0.08), carbonMat);
  rearFascia.position.set(0, 0.70, -2.31);
  bodyTilt.add(rearFascia);

  // Side mirrors
  [-1, 1].forEach((side) => {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.18), paintMat);
    mirror.position.set(side * (width * 0.52), 0.96, 0.62);
    bodyTilt.add(mirror);
  });

  // Front grille air intake
  const grille = new THREE.Mesh(new THREE.BoxGeometry(width * 0.56, 0.22, 0.12), carbonMat);
  grille.position.set(0, 0.42, 2.28);
  bodyTilt.add(grille);

  // Rear wing variants
  if (spec.wingStyle === 'gt' || spec.wingStyle === 'swan') {
    const wingY = spec.wingStyle === 'swan' ? 1.36 : 1.24;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(width + 0.16, 0.07, 0.44), accentMat);
    blade.position.set(0, wingY, -2.02);
    blade.rotation.x = -0.14;
    blade.castShadow = true;
    bodyTilt.add(blade);
    [-0.58, 0.58].forEach((sx) => {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.08, wingY - 0.88, 0.26), carbonMat);
      pylon.position.set(sx, (wingY + 0.88) * 0.5, -1.96);
      bodyTilt.add(pylon);
    });
    [-1, 1].forEach((side) => {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.54), carbonMat);
      plate.position.set(side * (width * 0.5 + 0.08), wingY, -2.02);
      bodyTilt.add(plate);
    });
  } else {
    const lip = new THREE.Mesh(new THREE.BoxGeometry(width - 0.24, 0.11, 0.28), accentMat);
    lip.position.set(0, 1.00, -2.14);
    bodyTilt.add(lip);
  }

  // Headlights (+Z front)
  [-0.64, 0.64].forEach((hx) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.12), headLightMat);
    hl.position.set(hx, 0.60, 2.26);
    bodyTilt.add(hl);
  });

  // Soft ground-projected headlight light pool for night circuits (zero polygonal cone artifacts!)
  if (isNight) {
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 16.5),
      new THREE.MeshBasicMaterial({
        map: headlightTex,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(0, 0.06, 10.4);
    root.add(pool);
  }

  // Taillight bar (-Z rear)
  const tailLeft = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.10), brakeLightMat);
  tailLeft.position.set(-0.60, 0.72, -2.33);
  const tailRight = tailLeft.clone();
  tailRight.position.x = 0.60;
  const tailCenter = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.06, 0.08), brakeLightMat);
  tailCenter.position.set(0, 0.72, -2.33);
  bodyTilt.add(tailLeft, tailRight, tailCenter);

  // Brake glow sprites (brighten under braking)
  const brakeGlows = [-0.62, 0.62].map((bx) => {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xff1e2d,
        transparent: true,
        opacity: isNight ? 0.5 : 0.15,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    sp.position.set(bx, 0.72, -2.38);
    sp.scale.set(1.1, 0.7, 1);
    bodyTilt.add(sp);
    return sp;
  });

  // Dual exhaust pipes + boost flame cones
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const boostFlames = [];
  [-0.42, 0.42].forEach((ex) => {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.25, 8), rimMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ex, 0.34, -2.30);
    bodyTilt.add(pipe);

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.35, 8), flameMat);
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(ex, 0.34, -2.95);
    bodyTilt.add(flame);
    boostFlames.push(flame);
  });

  // Wheels (4 pivots: front pair steers)
  const wheelPositions = [
    { x: width * 0.5 + 0.02, z: 1.38, front: true },   // FL
    { x: -width * 0.5 - 0.02, z: 1.38, front: true },  // FR
    { x: width * 0.5 + 0.02, z: -1.36, front: false }, // RL
    { x: -width * 0.5 - 0.02, z: -1.36, front: false },// RR
  ];
  const wheelRadius = 0.39;
  const wheelWidth = 0.34;
  const wheels = [];
  const frontPivots = [];

  const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 16);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(wheelRadius * 0.62, wheelRadius * 0.62, wheelWidth + 0.02, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(wheelWidth + 0.04, wheelRadius * 1.15, 0.06);

  wheelPositions.forEach((wp) => {
    const pivot = new THREE.Group();
    pivot.position.set(wp.x, wheelRadius, wp.z);
    const spinGroup = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, rimMat);
    const spoke1 = new THREE.Mesh(spokeGeo, rimMat);
    const spoke2 = new THREE.Mesh(spokeGeo, rimMat);
    spoke2.rotation.x = Math.PI / 2;
    spinGroup.add(tire, rim, spoke1, spoke2);
    pivot.add(spinGroup);
    root.add(pivot);
    wheels.push(spinGroup);
    if (wp.front) frontPivots.push(pivot);
  });

  return {
    root,
    bodyTilt,
    wheels,
    frontPivots,
    brakeLightMat,
    brakeGlows,
    boostFlames,
    flameMat,
    setBraking(on) {
      brakeLightMat.color.setHex(on ? 0xff2838 : 0x8a0f18);
      const op = on ? 0.95 : isNight ? 0.45 : 0.14;
      brakeGlows.forEach((s) => {
        s.material.opacity = op;
        const sc = on ? 1.5 : 1.05;
        s.scale.set(sc, sc * 0.65, 1);
      });
    },
    setBoost(amount, time) {
      if (amount > 0.05) {
        flameMat.opacity = 0.85 * amount;
        flameMat.color.setHex(Math.sin(time * 48) > 0 ? 0x38bdf8 : 0xfbbf24);
        boostFlames.forEach((f) => {
          const jitter = 0.8 + Math.random() * 0.55;
          f.scale.set(1, jitter * amount, 1);
        });
      } else {
        flameMat.opacity = 0;
      }
    },
    updateWheels(speed, steerAngle, dt) {
      const omega = speed / wheelRadius;
      wheels.forEach((w) => {
        w.rotation.x += omega * dt;
      });
      frontPivots.forEach((p) => {
        p.rotation.y = steerAngle;
      });
    },
  };
}
