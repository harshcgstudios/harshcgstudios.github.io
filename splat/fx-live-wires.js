// Animated Hanging Live-Sparking Cut Viaduct Wires v2.0
// Bold 3D wind-whipped broken industrial power cables anchored directly to overhead viaduct rails
// & under the pink signboard, with incandescent frayed copper tips, high-voltage electrical arc
// bursts, and continuous gravity/depth-bouncing spark fountains spitting straight from each
// cable's exact moving cut tip! (Set sparksEnabled:false on Blizzard for spark-free frosted cables.)

import * as THREE from "three";

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

const WIRE_VERT = /* glsl */ `
  attribute float aSide;
  varying float vSide;
  varying vec2 vUv;
  void main() {
    vSide = aSide;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

const WIRE_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uLinearOut;
  uniform vec3 uBaseCol;
  uniform vec3 uRimCol;
  uniform float uTipGlow;
  varying float vSide;
  varying vec2 vUv;
  void main() {
    // Crisp dark braided power-cable silhouette with metallic sheen + hot exposed copper tip
    float edge = 1.0 - abs(vSide);
    vec3 c = mix(uBaseCol, uRimCol, smoothstep(0.15, 0.90, vSide * 0.5 + 0.5) * 0.68);
    float tipHot = smoothstep(0.89, 1.0, vUv.x) * uTipGlow;
    c += vec3(1.0, 0.56, 0.14) * tipHot * 1.15;
    if (uLinearOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(c, 0.98 * smoothstep(0.0, 0.25, edge + 0.35));
  }
`;

const SPARK_VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec3 aDir;
  attribute vec4 aSize; // x=width, y=length, z=alpha, w=mode (0=streak, 1=core/glow)
  attribute vec3 aColor;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vMode;
  void main() {
    vUv = uv;
    vColor = aColor;
    vAlpha = aSize.z;
    vMode = aSize.w;
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 wPos;
    if (aSize.w < 0.5 && length(aDir) > 0.001) {
      vec3 toCam = normalize(cameraPosition - aPos);
      vec3 fwd = normalize(aDir);
      vec3 side = cross(fwd, toCam);
      float sl = length(side);
      side = sl > 0.001 ? side / sl : camRight;
      wPos = aPos + side * (position.x * aSize.x) + fwd * (position.y * aSize.y);
    } else {
      wPos = aPos + camRight * (position.x * aSize.x) + camUp * (position.y * aSize.y);
    }
    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
  }
`;

const SPARK_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uLinearOut;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vMode;
  void main() {
    if (vAlpha < 0.004) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float intensity;
    if (vMode < 0.5) {
      float core = exp(-p.x * p.x * 13.0) * smoothstep(1.0, 0.05, abs(p.y));
      float halo = exp(-p.x * p.x * 3.0 - p.y * p.y * 1.8) * 0.48;
      intensity = (core + halo) * vAlpha;
    } else {
      float r2 = dot(p, p);
      if (r2 > 1.0) discard;
      intensity = (exp(-r2 * 9.0) * 1.25 + exp(-r2 * 2.5) * 0.48) * vAlpha;
    }
    vec3 col = vColor * intensity;
    if (uLinearOut > 0.5) col = pow(max(col, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(col, clamp(intensity, 0.0, 1.0));
  }
`;

export function createLiveSparkingWires(fxConfig, {
  isMobile = false,
  depthBuffer = null,
  floorY = -2.736,
  baseCol = [0.04, 0.045, 0.055],
  rimCol = [0.34, 0.40, 0.48],
  windDir = [0.85, 0.52],
  sparksEnabled = true,
  onSparkArc = null,
} = {}) {
  const wiresCfg = Array.isArray(fxConfig?.live_wires) ? fxConfig.live_wires : [];
  const group = new THREE.Group();
  if (wiresCfg.length === 0) {
    return { group, update() {}, getBestArc() { return null; } };
  }

  const dView = depthBuffer ? new DataView(depthBuffer) : null;
  const dW = dView ? dView.getUint16(0, true) : 0;
  const dH = dView ? dView.getUint16(2, true) : 0;
  const dGrid = depthBuffer ? new Float32Array(depthBuffer, 4, dW * dH) : null;
  const sampleSceneDepth = (x, y, z) => {
    if (!dGrid) return 999.0;
    const r = Math.hypot(x, y, z);
    if (r < 0.05) return 999.0;
    const az = Math.atan2(x, -z);
    const el = Math.asin(Math.max(-1.0, Math.min(1.0, y / r)));
    const gx = Math.floor((((az / (Math.PI * 2) + 0.5) * dW) % dW + dW) % dW);
    const gy = Math.max(0, Math.min(dH - 1, Math.floor((0.5 - el / Math.PI) * dH)));
    return dGrid[gy * dW + gx];
  };

  // Multi-segment dynamic ribbon geometry for all hanging cut cables
  const SEGS = 18;
  const vertsPerWire = (SEGS + 1) * 2;
  const totalVerts = wiresCfg.length * vertsPerWire;
  const posArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  const sideArr = new Float32Array(totalVerts);
  const indices = [];

  for (let wi = 0; wi < wiresCfg.length; wi++) {
    const vBase = wi * vertsPerWire;
    for (let s = 0; s <= SEGS; s++) {
      const t = s / SEGS;
      const i0 = vBase + s * 2;
      uvArr[i0 * 2] = t;       uvArr[i0 * 2 + 1] = 0.0; sideArr[i0] = -1.0;
      uvArr[(i0 + 1) * 2] = t; uvArr[(i0 + 1) * 2 + 1] = 1.0; sideArr[i0 + 1] = 1.0;
    }
    for (let s = 0; s < SEGS; s++) {
      const i0 = vBase + s * 2;
      indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
    }
  }

  const wireGeo = new THREE.BufferGeometry();
  const wirePosAttr = new THREE.BufferAttribute(posArr, 3).setUsage(THREE.DynamicDrawUsage);
  wireGeo.setAttribute("position", wirePosAttr);
  wireGeo.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
  wireGeo.setAttribute("aSide", new THREE.BufferAttribute(sideArr, 1));
  wireGeo.setIndex(indices);

  const wireUniforms = {
    uLinearOut: { value: 0.0 },
    uBaseCol: { value: new THREE.Color(...baseCol) },
    uRimCol: { value: new THREE.Color(...rimCol) },
    uTipGlow: { value: sparksEnabled ? 1.0 : 0.0 },
  };
  const wireMesh = new THREE.Mesh(wireGeo, new THREE.ShaderMaterial({
    vertexShader: WIRE_VERT,
    fragmentShader: WIRE_FRAG,
    uniforms: wireUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  wireMesh.renderOrder = 10;
  wireMesh.frustumCulled = false;
  group.add(wireMesh);

  const sparksPerWire = isMobile ? 42 : 68;
  const wires = wiresCfg.map((cfg, idx) => {
    const wLen = Math.hypot(windDir[0], windDir[1]) || 1.0;
    const wx = windDir[0] / wLen, wz = windDir[1] / wLen;
    return {
      cfg,
      idx,
      anchor: cfg.anchor,
      len: cfg.length || 2.35,
      radius: cfg.radius || 0.072,
      sway: cfg.sway || 0.62,
      freq: cfg.freq || (1.50 + 0.35 * hash1(idx * 17.3 + 1.1)),
      phase: hash1(idx * 29.7 + 4.2) * Math.PI * 2,
      rate: cfg.rate || 1.50,
      wx, wz,
      px: -wz, pz: wx,
      tipX: cfg.anchor[0], tipY: cfg.anchor[1] - (cfg.length || 2.35), tipZ: cfg.anchor[2],
      tipVx: 0, tipVy: 0, tipVz: 0,
      kickX: 0, kickZ: 0,
      arcAge: 99, arcDur: 0.18,
      nextBurstIn: 0.15 + idx * 0.35,
      trickleAcc: 0,
      doublePop: false,
      rngState: (idx + 7) * 524287,
      sparks: Array.from({ length: sparksPerWire }, () => ({
        active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        age: 0, life: 1.0, width: 0.038, bounces: 0, hitFlash: 0, hitX: 0, hitY: 0, hitZ: 0,
      })),
    };
  });

  const nextRand = (w) => {
    w.rngState = (w.rngState * 1664525 + 1013904223) >>> 0;
    return (w.rngState & 0xffffff) / 0x1000000;
  };

  function spawnSpark(w, bigBurst) {
    for (let i = 0; i < w.sparks.length; i++) {
      const sp = w.sparks[i];
      if (sp.active && sp.age < sp.life * 0.72) continue;
      const th = nextRand(w) * Math.PI * 2;
      const el = (nextRand(w) - 0.56) * Math.PI * 0.78;
      const spd = bigBurst ? (2.6 + nextRand(w) * 5.2) : (1.4 + nextRand(w) * 3.0);
      const ce = Math.cos(el);
      sp.active = true;
      sp.x = w.tipX + (nextRand(w) - 0.5) * 0.08;
      sp.y = w.tipY + (nextRand(w) - 0.5) * 0.08;
      sp.z = w.tipZ + (nextRand(w) - 0.5) * 0.08;
      sp.vx = Math.cos(th) * ce * spd + w.tipVx * 0.72 + w.wx * 0.50;
      sp.vy = Math.sin(el) * spd + w.tipVy * 0.45 - 0.45;
      sp.vz = Math.sin(th) * ce * spd + w.tipVz * 0.72 + w.wz * 0.50;
      sp.age = 0;
      sp.life = bigBurst ? (1.60 + nextRand(w) * 1.25) : (0.85 + nextRand(w) * 0.80);
      sp.width = bigBurst ? (0.036 + nextRand(w) * 0.028) : (0.026 + nextRand(w) * 0.020);
      sp.bounces = 0;
      sp.hitFlash = 0;
      return true;
    }
    return false;
  }

  function triggerArcBurst(w) {
    w.arcAge = 0;
    w.arcDur = 0.16 + nextRand(w) * 0.14;
    w.kickX += (nextRand(w) - 0.5) * 0.30;
    w.kickZ += (nextRand(w) - 0.5) * 0.30;
    const count = Math.floor((0.52 + 0.35 * nextRand(w)) * w.sparks.length);
    for (let k = 0; k < count; k++) spawnSpark(w, true);
    if (onSparkArc) onSparkArc([w.tipX, w.tipY, w.tipZ], 1.15);
  }

  const sparkPlane = new THREE.PlaneGeometry(2, 2);
  const maxQuads = sparksEnabled ? wires.length * (sparksPerWire * 2 + 5) : 1;
  const sPosArr = new Float32Array(maxQuads * 3);
  const sDirArr = new Float32Array(maxQuads * 3);
  const sSzArr  = new Float32Array(maxQuads * 4);
  const sColArr = new Float32Array(maxQuads * 3);
  const sPosAttr = new THREE.InstancedBufferAttribute(sPosArr, 3).setUsage(THREE.DynamicDrawUsage);
  const sDirAttr = new THREE.InstancedBufferAttribute(sDirArr, 3).setUsage(THREE.DynamicDrawUsage);
  const sSzAttr  = new THREE.InstancedBufferAttribute(sSzArr, 4).setUsage(THREE.DynamicDrawUsage);
  const sColAttr = new THREE.InstancedBufferAttribute(sColArr, 3).setUsage(THREE.DynamicDrawUsage);

  const sparkGeo = new THREE.InstancedBufferGeometry();
  sparkGeo.index = sparkPlane.index;
  sparkGeo.attributes.position = sparkPlane.attributes.position;
  sparkGeo.attributes.uv = sparkPlane.attributes.uv;
  sparkGeo.setAttribute("aPos", sPosAttr);
  sparkGeo.setAttribute("aDir", sDirAttr);
  sparkGeo.setAttribute("aSize", sSzAttr);
  sparkGeo.setAttribute("aColor", sColAttr);

  const sparkUniforms = { uLinearOut: { value: 0.0 } };
  const sparkMesh = new THREE.Mesh(sparkGeo, new THREE.ShaderMaterial({
    vertexShader: SPARK_VERT,
    fragmentShader: SPARK_FRAG,
    uniforms: sparkUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }));
  sparkMesh.renderOrder = 13;
  sparkMesh.frustumCulled = false;
  sparkMesh.visible = sparksEnabled;
  group.add(sparkMesh);

  const camPos = new THREE.Vector3();
  let bestArc = null;

  function update(dtRaw, t, camera, { linearOut = 0.0 } = {}) {
    const dt = Math.min(0.05, Math.max(0.001, dtRaw));
    wireUniforms.uLinearOut.value = linearOut;
    sparkUniforms.uLinearOut.value = linearOut;
    if (camera) camera.getWorldPosition(camPos);

    let qi = 0;
    const pushQ = (px, py, pz, dx, dy, dz, sx, sy, alpha, mode, r, g, b) => {
      if (qi >= maxQuads || alpha < 0.004) return;
      sPosArr[qi * 3] = px; sPosArr[qi * 3 + 1] = py; sPosArr[qi * 3 + 2] = pz;
      sDirArr[qi * 3] = dx; sDirArr[qi * 3 + 1] = dy; sDirArr[qi * 3 + 2] = dz;
      sSzArr[qi * 4] = sx;  sSzArr[qi * 4 + 1] = sy;  sSzArr[qi * 4 + 2] = alpha; sSzArr[qi * 4 + 3] = mode;
      sColArr[qi * 3] = r;  sColArr[qi * 3 + 1] = g;  sColArr[qi * 3 + 2] = b;
      qi++;
    };

    const dragAir = Math.exp(-0.54 * dt);
    const dragGround = Math.exp(-3.6 * dt);
    bestArc = null;

    for (let wi = 0; wi < wires.length; wi++) {
      const w = wires[wi];
      const [ax, ay, az] = w.anchor;

      const kickDecay = Math.exp(-5.0 * dt);
      w.kickX *= kickDecay;
      w.kickZ *= kickDecay;

      // Prominent natural wind-blown pendulum swing + S-curve whip traveling down to the cut tip
      const gWind = 0.30 + Math.sin(t * w.freq + w.phase) + 0.42 * Math.sin(t * w.freq * 2.13 + w.phase * 1.7);
      const gPerp = 0.62 * Math.cos(t * w.freq * 0.76 + w.phase * 1.3) + 0.25 * Math.sin(t * w.freq * 1.9 + w.phase);

      const oldTipX = w.tipX, oldTipY = w.tipY, oldTipZ = w.tipZ;
      const vBase = wi * vertsPerWire;

      for (let s = 0; s <= SEGS; s++) {
        const u = s / SEGS;
        const flex = Math.pow(u, 1.50);
        // Natural relaxed S-bend coil memory (real snapped cable never hangs like a rigid straight stick!)
        const kink = Math.sin(u * Math.PI * 1.85 + w.phase * 0.7) * 0.16 * Math.pow(u, 0.9);
        const kink2 = Math.cos(u * Math.PI * 1.15 + w.phase * 1.3) * 0.11 * u;
        const whip = Math.sin(u * Math.PI * 1.65 - t * w.freq * 1.7 + w.phase) * 0.12 * u * u;
        const offX = (w.wx * gWind + w.px * gPerp) * w.sway * flex + w.px * (whip + kink) + w.wx * kink2 + w.kickX * flex;
        const offZ = (w.wz * gWind + w.pz * gPerp) * w.sway * flex + w.pz * (whip + kink) + w.wz * kink2 + w.kickZ * flex;
        const horizMag = Math.hypot(offX, offZ);
        const lift = Math.min(w.len * 0.24, (horizMag * horizMag) / (2.0 * w.len));
        const cx = ax + offX;
        const cy = ay - w.len * u + lift;
        const cz = az + offZ;

        if (s === SEGS) {
          w.tipX = cx; w.tipY = cy; w.tipZ = cz;
          w.tipVx = (cx - oldTipX) / dt;
          w.tipVy = (cy - oldTipY) / dt;
          w.tipVz = (cz - oldTipZ) / dt;
        }

        let vx = camPos.x - cx, vz = camPos.z - cz;
        const vl = Math.hypot(vx, vz) || 1.0;
        vx /= vl; vz /= vl;
        const rx = vz, rz = -vx;
        const rad = w.radius * (1.0 - 0.28 * u);

        const i0 = (vBase + s * 2) * 3;
        posArr[i0]     = cx - rx * rad; posArr[i0 + 1] = cy; posArr[i0 + 2] = cz - rz * rad;
        posArr[i0 + 3] = cx + rx * rad; posArr[i0 + 4] = cy; posArr[i0 + 5] = cz + rz * rad;
      }

      if (!sparksEnabled) continue;

      // Continuous sizzling spark stream + frequent dramatic high-voltage bursts right from the swaying cut end!
      w.trickleAcc += dt * (9.5 * w.rate);
      while (w.trickleAcc >= 1.0) {
        w.trickleAcc -= 1.0;
        if (nextRand(w) < 0.82) spawnSpark(w, false);
      }

      w.arcAge += dt;
      w.nextBurstIn -= dt;
      if (w.nextBurstIn <= 0) {
        triggerArcBurst(w);
        if (!w.doublePop && nextRand(w) < 0.48) {
          w.doublePop = true;
          w.nextBurstIn = 0.14 + nextRand(w) * 0.20;
        } else {
          w.doublePop = false;
          w.nextBurstIn = (0.95 + nextRand(w) * 1.45) / w.rate;
        }
      }

      // Constant subtle hot cut-tip ember + erratic electric crackle bursts right at the swaying wire tip
      const buzz = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(t * 47.0 + wi * 7.3), 2.0);
      pushQ(w.tipX, w.tipY, w.tipZ, 0, 0, 0, 0.18, 0.18, 0.72 * buzz, 1.0, 1.0, 0.80, 0.36);

      if (w.arcAge < w.arcDur) {
        const af = Math.sin((w.arcAge / w.arcDur) * Math.PI);
        const jit = 0.74 + 0.26 * Math.abs(Math.sin(t * 165.0 + wi * 9.1));
        const inten = af * jit;
        pushQ(w.tipX, w.tipY, w.tipZ, 0, 0, 0, 0.58, 0.58, Math.min(1.0, inten * 0.98), 1.0, 0.90, 0.97, 1.0);
        pushQ(w.tipX, w.tipY, w.tipZ, 0, 0, 0, 2.25, 2.25, Math.min(0.62, inten * 0.38), 1.0, 0.35, 0.78, 1.0);
        if (!bestArc || inten > bestArc.intensity) {
          bestArc = { x: w.tipX, y: w.tipY, z: w.tipZ, intensity: inten };
        }
      }

      for (let si = 0; si < w.sparks.length; si++) {
        const sp = w.sparks[si];
        if (!sp.active) continue;
        sp.age += dt;
        if (sp.age >= sp.life) { sp.active = false; continue; }

        const prevX = sp.x, prevY = sp.y, prevZ = sp.z;
        const prevR = Math.hypot(prevX, prevY, prevZ);
        const prevD = (sp.age > 0.16 && sp.vy < -0.5) ? sampleSceneDepth(prevX, prevY, prevZ) : 999.0;

        sp.vy -= 10.6 * dt;
        sp.vx *= dragAir; sp.vy *= dragAir; sp.vz *= dragAir;
        sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.z += sp.vz * dt;

        const hitFloor = sp.y < floorY + 0.055;
        let hitObj = false;
        if (!hitFloor && sp.age > 0.18 && sp.vy < -0.55 && sp.y < w.tipY - 0.50) {
          const curR = Math.hypot(sp.x, sp.y, sp.z);
          const curD = sampleSceneDepth(sp.x, sp.y, sp.z);
          if (prevR < prevD - 0.03 && curR >= curD - 0.08 && curD < 48.0) hitObj = true;
        }
        if (hitFloor || hitObj) {
          if (hitFloor) sp.y = floorY + 0.055;
          else { sp.x = prevX; sp.y = prevY + 0.035; sp.z = prevZ; }
          if (sp.vy < -0.65 && sp.bounces < 4) {
            const restit = 0.32 + 0.22 * nextRand(w);
            const scatter = 1.65 + 0.85 * Math.min(2.4, Math.abs(sp.vy) * 0.24);
            sp.vy = Math.abs(sp.vy) * restit;
            sp.vx = sp.vx * 0.62 + (nextRand(w) - 0.5) * scatter;
            sp.vz = sp.vz * 0.62 + (nextRand(w) - 0.5) * scatter;
            sp.bounces++;
            sp.hitFlash = 0.08;
            sp.hitX = sp.x; sp.hitY = sp.y; sp.hitZ = sp.z;
          } else {
            sp.vy = 0; sp.vx *= dragGround; sp.vz *= dragGround;
          }
        }
        if (sp.hitFlash > 0) {
          sp.hitFlash = Math.max(0, sp.hitFlash - dt);
          const hf = sp.hitFlash / 0.08;
          const sz = 0.16 + 0.16 * hf;
          pushQ(sp.hitX, sp.hitY, sp.hitZ, 0, 0, 0, sz, sz, hf * 0.82, 1.0, 1.0, 0.86, 0.46);
        }

        const u = sp.age / sp.life;
        const fade = Math.max(0.0, 1.0 - Math.max(0.0, (u - 0.64) / 0.36));
        const spd = Math.hypot(sp.vx, sp.vy, sp.vz);
        const cr = 1.0;
        const cg = Math.max(0.14, 0.94 - u * 0.72);
        const cb = Math.max(0.02, 0.66 - u * 0.80);
        if (spd < 0.35) {
          const coalSz = sp.width * (1.9 + 0.35 * Math.sin(t * 26.0 + si));
          pushQ(sp.x, sp.y, sp.z, 0, 0, 0, coalSz, coalSz, fade * 0.94, 1.0, cr, cg, cb);
        } else {
          pushQ(sp.x, sp.y, sp.z, sp.vx, sp.vy, sp.vz, sp.width, Math.max(0.068, spd * 0.058), fade * 0.98, 0.0, cr, cg, cb);
        }
      }
    }

    wirePosAttr.needsUpdate = true;
    if (sparksEnabled) {
      sparkGeo.instanceCount = qi;
      sPosAttr.needsUpdate = true;
      sDirAttr.needsUpdate = true;
      sSzAttr.needsUpdate = true;
      sColAttr.needsUpdate = true;
    }
  }

  return {
    group,
    update,
    getBestArc() { return bestArc; },
  };
}
