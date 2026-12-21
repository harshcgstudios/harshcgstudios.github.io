// High-Performance 60 FPS GLSL Volumetric FX Engine for Cyber-Dock 360°
// ZERO per-frame Spark SplatMesh re-sorting! Static 6M splats stay idle at 60fps.
// Features:
//  - Invisible 3D spherical depth-only occluder mesh (colorWrite:false, depthWrite:true)
//    so volumetric smoke & sparks naturally occlude BEHIND foreground pipes, signs & crates.
//  - Custom GLSL 4-octave domain-warped FBM fluid smoke shader with Beer-Lambert
//    directional self-shadowing (sculpted dark undersides + bright overcast rims) +
//    real 3D crimson neon subsurface bounce light.
//  - Velocity-stretched GLSL additive electrical wire sparks with real gravity & concrete floor bounce.
//  - Aged fluorescent neon flicker halos + synchronized skyline aircraft warning beacons.

import * as THREE from "three";

const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function curlTurbulence(x, y, z, t, freq, out) {
  const fx = x * freq, fy = y * freq, fz = z * freq;
  const t1 = t * 0.72, t2 = t * 0.46;
  out[0] = Math.sin(fy * 1.13 + t1) * Math.cos(fz * 0.91 - t2) + 0.5 * Math.cos(fy * 2.17 - t2 * 1.3 + fz * 1.4);
  out[1] = Math.cos(fx * 1.07 - t2) * Math.sin(fz * 1.19 + t1) * 0.45;
  out[2] = Math.sin(fx * 0.97 + t1 * 0.85) * Math.cos(fy * 1.27 + t2) + 0.5 * Math.sin(fx * 2.03 + fy * 1.6 - t1);
}

function neonFlicker(t, seed) {
  const s1 = Math.sin(t * 2.3 + seed * 11.7);
  const s2 = Math.sin(t * 17.9 + seed * 5.3);
  const s3 = Math.sin(t * 43.1 + seed * 2.9);
  const burstPhase = (t * 0.13 + seed * 0.37) % 1.0;
  let glitch = 1.0;
  if (burstPhase > 0.88 && burstPhase < 0.95) {
    glitch = (s2 * s3 > 0.15) ? 0.25 : 1.15;
  }
  return Math.max(0.18, (0.88 + 0.07 * s1 + 0.04 * s2) * glitch);
}

// Build invisible 3D depth-only occluder shell from cyber_dock_44cam.depth.bin (63 KB)
export function buildDepthOccluderMesh(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  const W = dv.getUint16(0, true);
  const H = dv.getUint16(2, true);
  const grid = new Float32Array(arrayBuffer, 4, W * H);

  const verts = new Float32Array((W + 1) * H * 3);
  let vi = 0;
  for (let y = 0; y < H; y++) {
    const el = ((90.0 - ((y + 0.5) / H) * 180.0) * Math.PI) / 180.0;
    const ce = Math.cos(el), se = Math.sin(el);
    for (let x = 0; x <= W; x++) {
      const gx = x % W;
      const az = (((gx + 0.5) / W) * 360.0 - 180.0) * Math.PI / 180.0;
      const d = grid[y * W + gx];
      verts[vi++] = Math.sin(az) * ce * d;
      verts[vi++] = se * d;
      verts[vi++] = -Math.cos(az) * ce * d;
    }
  }

  const indices = [];
  const stride = W + 1;
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W; x++) {
      const a = y * stride + x;
      const b = a + 1;
      const c = (y + 1) * stride + x;
      const d = c + 1;
      // Skip huge depth-discontinuity triangles (> 45% jump) so foreground pipes don't bridge to far sky!
      const da = grid[y * W + (x % W)];
      const db = grid[y * W + ((x + 1) % W)];
      const dc = grid[(y + 1) * W + (x % W)];
      const dd = grid[(y + 1) * W + ((x + 1) % W)];
      const dMin = Math.min(da, db, dc, dd);
      const dMax = Math.max(da, db, dc, dd);
      if (dMax > dMin * 1.48) continue;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
  geo.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    transparent: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 1; // Renders AFTER Spark (0) -> writes depth buffer without clipping splats!
  mesh.frustumCulled = false;
  return mesh;
}

// ============================================================================
// GLSL VOLUMETRIC FLUID SMOKE SHADER (4-octave domain-warped FBM + 3D shading)
// ============================================================================
const SMOKE_VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec4 aParams;   // x=radius, y=rot, z=age, w=seed
  attribute vec4 aStyle;    // x=opacity, y=kind (0=steam, 1=chimney, 2=mist), z=darkness, w=redBounce

  varying vec2 vUv;
  varying float vAge;
  varying float vSeed;
  varying float vOpacity;
  varying float vKind;
  varying float vDark;
  varying float vRedBounce;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vAge = aParams.z;
    vSeed = aParams.w;
    vOpacity = aStyle.x;
    vKind = aStyle.y;
    vDark = aStyle.z;
    vRedBounce = aStyle.w;

    // Camera-facing billboard with smooth per-puff rotation
    float c = cos(aParams.y);
    float s = sin(aParams.y);
    vec2 local = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * aParams.x;

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 wPos = aPos + camRight * local.x + camUp * local.y;
    vWorldPos = wPos;

    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
  }
`;

const SMOKE_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;

  varying vec2 vUv;
  varying float vAge;
  varying float vSeed;
  varying float vOpacity;
  varying float vKind;
  varying float vDark;
  varying float vRedBounce;
  varying vec3 vWorldPos;

  // Fast smooth 2D gradient/value noise (zero texture lookups!)
  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // 4-octave billowy FBM (cauliflower smoke curls)
  float fbm4(vec2 p) {
    float v = 0.0;
    float amp = 0.52;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      // Soft ridged-billow blend gives crisp organic cauliflower puffs
      float n = vnoise(p);
      float billow = 1.0 - abs(n * 2.0 - 1.0);
      v += amp * mix(n, billow, 0.42);
      p = rot * p * 2.07 + vec2(13.1, 7.7);
      amp *= 0.50;
    }
    return v;
  }

  float smokeDensity(vec2 p, vec2 seedOff, float flowT) {
    // Domain-warp UVs for real curling fluid advection inside each puff
    vec2 q = p * 2.45 + seedOff + vec2(0.0, -flowT * 0.52);
    float wx = vnoise(q * 1.35 + vec2(3.7, -flowT * 0.42)) - 0.5;
    float wy = vnoise(q * 1.35 + vec2(-5.2, flowT * 0.36)) - 0.5;
    float n = fbm4(q + vec2(wx, wy) * 0.72);
    float r = length(p);
    // Soft radial envelope sculpted strongly by turbulent noise (no circular border!)
    float mask = smoothstep(0.98, 0.14, r + (0.52 - n) * 0.58);
    // Shred wispy edges as puff ages
    float erode = mix(0.24, 0.56, vAge);
    float wisps = smoothstep(erode, erode + 0.42, n * 0.88 + (1.0 - r) * 0.38);
    return mask * wisps;
  }

  void main() {
    if (vOpacity < 0.005) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 0.99) discard;

    vec2 seedOff = vec2(fract(vSeed * 0.173) * 31.0, fract(vSeed * 0.391) * 31.0);
    float flowT = uTime * (vKind < 0.5 ? 1.15 : 0.38) + vSeed * 0.7;

    float d = smokeDensity(p, seedOff, flowT);
    if (d < 0.015) discard;

    // Directional derivative self-shadowing (sample upward toward bright overcast sky + slight left-top sun)
    float dLight = smokeDensity(p + vec2(-0.08, 0.14), seedOff, flowT);
    float dRim   = smokeDensity(p + vec2( 0.09, 0.10), seedOff, flowT);

    // Beer-Lambert optical thickness -> sculpted dark undersides + bright sunlit cauliflower tops!
    float thickness = clamp((dLight - d) * 2.2 + 0.5, 0.0, 1.0);
    float topGrad = clamp(p.y * 0.5 + 0.5, 0.0, 1.0);
    float sunlit = clamp((1.0 - thickness) * 0.72 + topGrad * 0.42 - d * 0.22, 0.0, 1.0);
    float rim = pow(clamp(1.0 - dRim, 0.0, 1.0), 1.8) * (0.4 + 0.6 * topGrad);

    vec3 col;
    float finalAlpha;

    if (vKind < 0.5) {
      // PRESSURIZED STEAM VENT: sculpted cool-slate shaded core + crisp bright overcast tops!
      vec3 shadowCol = vec3(0.36, 0.39, 0.41);
      vec3 midCol    = vec3(0.76, 0.78, 0.77);
      vec3 topCol    = vec3(0.95, 0.96, 0.94);
      col = mix(shadowCol, midCol, smoothstep(0.05, 0.65, sunlit));
      col = mix(col, topCol, smoothstep(0.55, 1.0, sunlit + rim * 0.45));

      // Real 3D crimson neon subsurface bounce light on right foreground vent!
      if (vRedBounce > 0.5) {
        float dn = length(vWorldPos - uRedNeonPos);
        float redHit = smoothstep(6.2, 1.2, dn) * uRedFlicker;
        // Thin backlit edges glow deeper neon crimson; thick core catches warm coral bounce
        vec3 neonCol = vec3(1.0, 0.28, 0.22);
        col = mix(col, neonCol, clamp(redHit * (0.32 + 0.45 * (1.0 - d)), 0.0, 0.72));
      }
      finalAlpha = clamp(d * vOpacity * 1.45, 0.0, 0.88);
    } else if (vKind < 1.5) {
      // TALL SKYLINE SMOKESTACK: brooding charcoal underside + overcast ash-grey sunlit billow tops!
      vec3 coreCol = vec3(vDark * 0.58, vDark * 0.60, vDark * 0.63);
      vec3 midCol  = vec3(vDark * 1.25, vDark * 1.28, vDark * 1.32);
      vec3 rimCol  = vec3(min(0.76, vDark * 2.15 + 0.14), min(0.77, vDark * 2.18 + 0.15), min(0.79, vDark * 2.22 + 0.16));
      col = mix(coreCol, midCol, smoothstep(0.08, 0.68, sunlit));
      col = mix(col, rimCol, smoothstep(0.58, 1.0, sunlit + rim * 0.35));
      // Blend gracefully toward pale overcast sky at tail end of plume
      col = mix(col, vec3(0.74, 0.76, 0.77), smoothstep(0.55, 1.0, vAge) * 0.55);
      finalAlpha = clamp(d * vOpacity * 1.55, 0.0, 0.90);
    } else {
      // LOW YARD GROUND MIST: whisper-soft drifting industrial vapor
      col = mix(vec3(0.56, 0.58, 0.58), vec3(0.80, 0.81, 0.80), sunlit);
      finalAlpha = clamp(d * vOpacity, 0.0, 0.24);
    }

    gl_FragColor = vec4(col, finalAlpha);
  }
`;

// ============================================================================
// GLSL VELOCITY-STRETCHED ADDITIVE SPARKS, ARCS, NEON HALOS & BEACONS SHADER
// ============================================================================
const SPARK_VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec3 aDir;     // world-space streak velocity vector (0 for radial glow/beacon)
  attribute vec4 aSize;    // x=width, y=length, z=alpha, w=mode (0=streak, 1=soft glow)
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
      // Velocity-aligned billboard streak!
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
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vMode;

  void main() {
    if (vAlpha < 0.005) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;

    if (vMode < 0.5) {
      // Crisp incandescent spark streak: blinding white-hot filament core + warm outer glow
      float core = exp(-p.x * p.x * 11.0 - p.y * p.y * 2.4);
      float halo = exp(-d2 * 3.8) * 0.45;
      float intens = (core + halo) * vAlpha;
      vec3 c = mix(vColor, vec3(1.0, 0.99, 0.92), clamp(core * 0.82, 0.0, 1.0));
      gl_FragColor = vec4(c * intens, intens);
    } else {
      // Soft atmospheric arc corona / neon ballast glow / aviation beacon strobe
      float g = pow(max(0.0, 1.0 - sqrt(d2)), 2.25);
      float core = exp(-d2 * 14.0) * 0.55;
      float intens = (g * 0.75 + core) * vAlpha;
      gl_FragColor = vec4(vColor * intens, intens);
    }
  }
`;

export function createCyberDockFX(fxConfig, { isMobile = false, depthBuffer = null } = {}) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.04;

  const steamEmitters = emitters.filter((e) => e.kind === "steam");
  const chimneyEmitters = emitters.filter((e) => e.kind === "chimney");
  const sparkEmitters = emitters.filter((e) => e.kind === "spark");
  const neonEmitters = emitters.filter((e) => e.kind === "neon");
  const beaconEmitters = emitters.filter((e) => e.kind === "beacon");
  const heroRedNeon = neonEmitters.find((e) => e.id === "neon_right_red");

  const root = new THREE.Group();

  // Optional 3D depth-only occluder shell (makes smoke & sparks occlude behind pipes/signs/buildings!)
  let depthMesh = null;
  if (depthBuffer) {
    depthMesh = buildDepthOccluderMesh(depthBuffer);
    root.add(depthMesh);
  }

  const density = isMobile ? 0.72 : 1.0;

  // --- 1. Build volumetric billow descriptors (steam vents + skyline smokestacks + yard mist) ---
  const billows = [];

  // Pressurized Ground Steam Vents
  for (let ei = 0; ei < steamEmitters.length; ei++) {
    const em = steamEmitters[ei];
    const isHero = em.id.includes("hero");
    const count = Math.round((isHero ? 42 : 24) * density);
    const sc = em.scale || 1.0;
    const lifeBase = isHero ? 4.2 : 3.6;
    for (let i = 0; i < count; i++) {
      const seed = ei * 1000 + i * 2.13;
      billows.push({
        kind: 0,
        em,
        seed,
        phase: (i + hash1(seed) * 0.8) / count,
        life: lifeBase * (0.80 + 0.40 * hash1(seed + 3.1)),
        sc: sc * (0.82 + 0.42 * hash1(seed + 7.7)),
        riseSpd: (isHero ? 1.55 : 1.25) * (0.84 + 0.32 * hash1(seed + 11.3)),
        windSpd: (isHero ? 0.56 : 0.42) * (0.75 + 0.50 * hash1(seed + 19.1)),
        latOffX: (hash1(seed + 23.4) - 0.5) * 0.28 * sc,
        latOffZ: (hash1(seed + 29.8) - 0.5) * 0.28 * sc,
        rot0: hash1(seed + 33.1) * Math.PI * 2,
        rotSpd: (hash1(seed + 37.9) - 0.5) * 0.65,
        dark: 0.0,
        redBounce: em.redBounce ? 1.0 : 0.0,
        peakAlpha: isHero ? 0.64 : 0.46,
        x: 0, y: 0, z: 0, r: 0, rot: 0, age: 0, alpha: 0, camD2: 0,
      });
    }
  }

  // Towering Red-and-White Skyline Smokestacks
  for (let ei = 0; ei < chimneyEmitters.length; ei++) {
    const em = chimneyEmitters[ei];
    const count = Math.round(34 * density);
    const sc = em.scale || 1.3;
    const dScale = Math.max(0.85, Math.min(2.1, (em.dist || 42) / 36));
    const dark = em.dark ?? 0.25;
    const lifeBase = 15.0 * (0.88 + 0.22 * sc);
    for (let i = 0; i < count; i++) {
      const seed = 20000 + ei * 1000 + i * 2.71;
      billows.push({
        kind: 1,
        em,
        seed,
        phase: (i + hash1(seed) * 0.85) / count,
        life: lifeBase * (0.82 + 0.36 * hash1(seed + 5.1)),
        sc: sc * dScale * (0.85 + 0.38 * hash1(seed + 9.2)),
        riseSpd: (0.88 + 0.36 * hash1(seed + 13.7)) * sc * dScale * 0.82,
        windSpd: (1.75 + 0.75 * hash1(seed + 17.9)) * sc * dScale * 0.96,
        latOffX: (hash1(seed + 41.2) - 0.5) * 0.65 * sc,
        latOffZ: (hash1(seed + 47.6) - 0.5) * 0.65 * sc,
        rot0: hash1(seed + 51.3) * Math.PI * 2,
        rotSpd: (hash1(seed + 59.7) - 0.5) * 0.24,
        dark,
        redBounce: 0.0,
        peakAlpha: 0.74,
        x: 0, y: 0, z: 0, r: 0, rot: 0, age: 0, alpha: 0, camD2: 0,
      });
    }
  }

  // Subtle low ground yard mist hugging the cable trenches
  const mistCount = Math.round(24 * density);
  for (let i = 0; i < mistCount; i++) {
    const seed = 50000 + i * 3.17;
    const ang = hash1(seed) * Math.PI * 2;
    const rad = 5.0 + hash1(seed + 2.1) * 13.0;
    billows.push({
      kind: 2,
      em: { pos: [Math.sin(ang) * rad, floorY + 0.85 + hash1(seed + 8.9) * 1.1, -Math.cos(ang) * rad], wind: [Math.cos(ang), 0, Math.sin(ang)] },
      seed,
      phase: hash1(seed + 4.3),
      life: 11.0 + hash1(seed + 6.7) * 7.0,
      sc: 2.2 + hash1(seed + 11.1) * 1.9,
      riseSpd: 0.08,
      windSpd: 0.55,
      latOffX: 0, latOffZ: 0,
      rot0: hash1(seed + 15.1) * Math.PI * 2,
      rotSpd: (hash1(seed + 17.3) - 0.5) * 0.14,
      dark: 0.5,
      redBounce: 0.0,
      peakAlpha: 0.16,
      x: 0, y: 0, z: 0, r: 0, rot: 0, age: 0, alpha: 0, camD2: 0,
    });
  }

  const maxSmoke = billows.length;
  const smokeGeo = new THREE.InstancedBufferGeometry();
  const basePlane = new THREE.PlaneGeometry(2, 2);
  smokeGeo.index = basePlane.index;
  smokeGeo.attributes.position = basePlane.attributes.position;
  smokeGeo.attributes.uv = basePlane.attributes.uv;

  const sPosArr = new Float32Array(maxSmoke * 3);
  const sParArr = new Float32Array(maxSmoke * 4);
  const sStyArr = new Float32Array(maxSmoke * 4);
  const sPosAttr = new THREE.InstancedBufferAttribute(sPosArr, 3);
  const sParAttr = new THREE.InstancedBufferAttribute(sParArr, 4);
  const sStyAttr = new THREE.InstancedBufferAttribute(sStyArr, 4);
  sPosAttr.setUsage(THREE.DynamicDrawUsage);
  sParAttr.setUsage(THREE.DynamicDrawUsage);
  sStyAttr.setUsage(THREE.DynamicDrawUsage);
  smokeGeo.setAttribute("aPos", sPosAttr);
  smokeGeo.setAttribute("aParams", sParAttr);
  smokeGeo.setAttribute("aStyle", sStyAttr);

  const smokeUniforms = {
    uTime: { value: 0 },
    uRedNeonPos: { value: new THREE.Vector3(...(heroRedNeon ? heroRedNeon.pos : [12, 2.5, 3.8])) },
    uRedFlicker: { value: 1.0 },
  };
  const smokeMat = new THREE.ShaderMaterial({
    vertexShader: SMOKE_VERT,
    fragmentShader: SMOKE_FRAG,
    uniforms: smokeUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const smokeMesh = new THREE.Mesh(smokeGeo, smokeMat);
  smokeMesh.renderOrder = 2;
  smokeMesh.frustumCulled = false;
  root.add(smokeMesh);

  // --- 2. Wire Sparks + Electrical Arcs + Neon Halos + Aviation Beacons + Dust Motes ---
  const sparksPerEmitter = Math.round(36 * density);
  const sparkSystems = sparkEmitters.map((em, ei) => {
    const sparks = [];
    for (let i = 0; i < sparksPerEmitter; i++) {
      sparks.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, width: 0.04 });
    }
    return {
      em, ei, sparks,
      arcAge: 99, arcDur: 0.16,
      nextBurstIn: 0.8 + ei * 0.72 + hash1(ei * 71.3) * 1.1,
      doublePopQueued: false,
      rngState: (ei + 1) * 918273,
    };
  });

  function nextRand(sys) {
    sys.rngState = (sys.rngState * 1664525 + 1013904223) >>> 0;
    return (sys.rngState & 0xFFFFFF) / 0x1000000;
  }

  function triggerArcBurst(sys) {
    const em = sys.em;
    const isSmall = em.id === "spark_dock_arm";
    const isHigh = em.id === "spark_pylon_hi";
    const pScale = isSmall ? 0.58 : isHigh ? 1.45 : 1.05;
    const [ox, oy, oz] = em.pos;

    sys.arcAge = 0;
    sys.arcDur = 0.12 + nextRand(sys) * 0.09;

    const nBurst = Math.max(14, Math.floor((0.65 + 0.35 * nextRand(sys)) * sys.sparks.length));
    let spawned = 0;
    for (let i = 0; i < sys.sparks.length && spawned < nBurst; i++) {
      const sp = sys.sparks[i];
      if (sp.active && sp.age < sp.life * 0.65) continue;
      const theta = nextRand(sys) * Math.PI * 2;
      const elev = (nextRand(sys) - 0.35) * Math.PI * 0.65;
      const spd = (2.6 + nextRand(sys) * 5.8) * pScale;
      const ce = Math.cos(elev);
      sp.active = true;
      sp.x = ox + (nextRand(sys) - 0.5) * 0.14 * pScale;
      sp.y = oy + (nextRand(sys) - 0.5) * 0.10 * pScale;
      sp.z = oz + (nextRand(sys) - 0.5) * 0.14 * pScale;
      sp.vx = Math.cos(theta) * ce * spd;
      sp.vy = Math.sin(elev) * spd + 0.9 * pScale;
      sp.vz = Math.sin(theta) * ce * spd;
      sp.age = 0;
      sp.life = (0.55 + nextRand(sys) * 1.15) * (isHigh ? 1.35 : 1.0);
      sp.width = (0.026 + nextRand(sys) * 0.024) * pScale;
      spawned++;
    }

    if (!sys.doublePopQueued && nextRand(sys) < 0.42) {
      sys.doublePopQueued = true;
      sys.nextBurstIn = 0.16 + nextRand(sys) * 0.22;
    } else {
      sys.doublePopQueued = false;
      const rate = em.rate || 1.0;
      sys.nextBurstIn = (2.0 + nextRand(sys) * 3.8) / rate;
    }
  }

  // Ambient floating warm ember / dust specks
  const moteCount = Math.round(70 * density);
  const motes = [];
  for (let i = 0; i < moteCount; i++) {
    const seed = 70000 + i * 4.91;
    const ang = hash1(seed) * Math.PI * 2;
    const rad = 3.2 + hash1(seed + 1.9) * 18.0;
    const isEmber = hash1(seed + 9.7) > 0.72;
    motes.push({
      seed, phase: hash1(seed + 3.1), life: 9.0 + hash1(seed + 5.7) * 8.0,
      bx: Math.sin(ang) * rad, by: floorY + 0.8 + hash1(seed + 7.3) * 8.0, bz: -Math.cos(ang) * rad,
      wx: Math.cos(ang), wz: Math.sin(ang), isEmber,
      size: isEmber ? (0.04 + hash1(seed + 12.1) * 0.04) : (0.035 + hash1(seed + 12.1) * 0.04),
    });
  }

  const maxGlow = sparkSystems.length * (sparksPerEmitter + 3) + neonEmitters.length * 2 + beaconEmitters.length * 2 + motes.length + 16;
  const glowGeo = new THREE.InstancedBufferGeometry();
  glowGeo.index = basePlane.index;
  glowGeo.attributes.position = basePlane.attributes.position;
  glowGeo.attributes.uv = basePlane.attributes.uv;

  const gPosArr = new Float32Array(maxGlow * 3);
  const gDirArr = new Float32Array(maxGlow * 3);
  const gSzArr  = new Float32Array(maxGlow * 4);
  const gColArr = new Float32Array(maxGlow * 3);
  const gPosAttr = new THREE.InstancedBufferAttribute(gPosArr, 3);
  const gDirAttr = new THREE.InstancedBufferAttribute(gDirArr, 3);
  const gSzAttr  = new THREE.InstancedBufferAttribute(gSzArr, 4);
  const gColAttr = new THREE.InstancedBufferAttribute(gColArr, 3);
  gPosAttr.setUsage(THREE.DynamicDrawUsage);
  gDirAttr.setUsage(THREE.DynamicDrawUsage);
  gSzAttr.setUsage(THREE.DynamicDrawUsage);
  gColAttr.setUsage(THREE.DynamicDrawUsage);
  glowGeo.setAttribute("aPos", gPosAttr);
  glowGeo.setAttribute("aDir", gDirAttr);
  glowGeo.setAttribute("aSize", gSzAttr);
  glowGeo.setAttribute("aColor", gColAttr);

  const glowMat = new THREE.ShaderMaterial({
    vertexShader: SPARK_VERT,
    fragmentShader: SPARK_FRAG,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const glowMesh = new THREE.Mesh(glowGeo, glowMat);
  glowMesh.renderOrder = 3;
  glowMesh.frustumCulled = false;
  root.add(glowMesh);

  // Reusable scratch buffers
  const curl = [0, 0, 0];
  const sortIdx = new Int32Array(maxSmoke);
  for (let i = 0; i < maxSmoke; i++) sortIdx[i] = i;
  const camWorldPos = new THREE.Vector3();

  let enabled = true;
  let simTime = 0;

  function update(dtRaw, camera) {
    if (!enabled) return;
    const dt = Math.min(0.05, Math.max(0.001, dtRaw));
    simTime += dt;
    const t = simTime;

    const heroRedFlick = heroRedNeon ? neonFlicker(t, 1.37) : 1.0;
    smokeUniforms.uTime.value = t;
    smokeUniforms.uRedFlicker.value = heroRedFlick;

    if (camera) camera.getWorldPosition(camWorldPos);
    const cx = camWorldPos.x, cy = camWorldPos.y, cz = camWorldPos.z;

    // 1. Update volumetric smoke billows & compute camera distance for clean back-to-front sorting
    for (let i = 0; i < maxSmoke; i++) {
      const b = billows[i];
      const age = ((t / b.life) + b.phase) % 1.0;
      const elT = age * b.life;
      const [ox, oy, oz] = b.em.pos;
      const [wx, , wz] = b.em.wind;

      let x, y, z, r, alpha;
      if (b.kind === 0) {
        // Pressurized ground steam vent
        const rise = b.riseSpd * (elT - 0.042 * elT * elT);
        const drift = b.windSpd * elT * (0.28 + 0.90 * age);
        x = ox + b.latOffX * (1 + age * 2.0) + wx * drift;
        y = oy + Math.max(0.05, rise);
        z = oz + b.latOffZ * (1 + age * 2.0) + wz * drift;
        curlTurbulence(x, y, z, t + b.seed * 0.01, 0.52, curl);
        const eddy = (0.14 + 0.72 * age) * b.sc;
        x += curl[0] * eddy; y += curl[1] * eddy * 0.45; z += curl[2] * eddy;
        r = (0.42 + 1.55 * Math.pow(age, 0.75)) * b.sc;
        alpha = smoothstep(0.0, 0.09, age) * (1.0 - smoothstep(0.36, 1.0, age)) * b.peakAlpha;
      } else if (b.kind === 1) {
        // Towering red-white skyline smokestack
        const rise = b.riseSpd * elT * (1.0 - 0.30 * age);
        const drift = b.windSpd * elT * (0.24 + 0.96 * Math.pow(age, 1.12));
        x = ox + b.latOffX + wx * drift;
        y = oy + rise;
        z = oz + b.latOffZ + wz * drift;
        curlTurbulence(x, y, z, t * 0.42 + b.seed * 0.01, 0.13, curl);
        const eddy = (0.55 + 3.2 * age) * b.sc * 0.52;
        x += curl[0] * eddy; y += curl[1] * eddy * 0.6; z += curl[2] * eddy;
        r = (1.65 + 7.2 * Math.pow(age, 0.78)) * b.sc;
        alpha = smoothstep(0.0, 0.07, age) * (1.0 - smoothstep(0.42, 1.0, age)) * b.peakAlpha;
      } else {
        // Low ground yard mist
        const drift = (age - 0.5) * 5.2;
        x = ox + wx * drift;
        y = oy + Math.sin(t * 0.35 + b.seed) * 0.25 + age * 0.4;
        z = oz + wz * drift;
        r = b.sc * (0.9 + 0.35 * age);
        alpha = smoothstep(0.0, 0.25, age) * (1.0 - smoothstep(0.58, 1.0, age)) * b.peakAlpha;
      }

      b.x = x; b.y = y; b.z = z;
      b.r = r;
      b.rot = b.rot0 + b.rotSpd * elT;
      b.age = age;
      b.alpha = alpha;
      const dx = x - cx, dy = y - cy, dz = z - cz;
      b.camD2 = dx * dx + dy * dy + dz * dz;
    }

    // Back-to-front insertion sort (super fast on ~340 nearly-sorted quads: < 0.05ms!)
    for (let i = 1; i < maxSmoke; i++) {
      const key = sortIdx[i];
      const kd = billows[key].camD2;
      let j = i - 1;
      while (j >= 0 && billows[sortIdx[j]].camD2 < kd) {
        sortIdx[j + 1] = sortIdx[j];
        j--;
      }
      sortIdx[j + 1] = key;
    }

    let scnt = 0;
    for (let k = 0; k < maxSmoke; k++) {
      const b = billows[sortIdx[k]];
      if (b.alpha < 0.006) continue;
      const i3 = scnt * 3, i4 = scnt * 4;
      sPosArr[i3]     = b.x;  sPosArr[i3 + 1] = b.y;   sPosArr[i3 + 2] = b.z;
      sParArr[i4]     = b.r;  sParArr[i4 + 1] = b.rot; sParArr[i4 + 2] = b.age;  sParArr[i4 + 3] = b.seed;
      sStyArr[i4]     = b.alpha; sStyArr[i4 + 1] = b.kind; sStyArr[i4 + 2] = b.dark; sStyArr[i4 + 3] = b.redBounce;
      scnt++;
    }
    smokeGeo.instanceCount = scnt;
    sPosAttr.needsUpdate = true;
    sParAttr.needsUpdate = true;
    sStyAttr.needsUpdate = true;

    // 2. Update sparks, electrical wire arcs, neon halos, aviation beacons & dust motes
    let gcnt = 0;
    const pushGlow = (x, y, z, dx, dy, dz, w, h, alpha, r, g, b, mode) => {
      if (gcnt >= maxGlow || alpha < 0.006) return;
      const i3 = gcnt * 3, i4 = gcnt * 4;
      gPosArr[i3] = x; gPosArr[i3 + 1] = y; gPosArr[i3 + 2] = z;
      gDirArr[i3] = dx; gDirArr[i3 + 1] = dy; gDirArr[i3 + 2] = dz;
      gSzArr[i4]  = w; gSzArr[i4 + 1]  = h; gSzArr[i4 + 2]  = alpha; gSzArr[i4 + 3] = mode;
      gColArr[i3] = r; gColArr[i3 + 1] = g; gColArr[i3 + 2] = b;
      gcnt++;
    };

    const drag = Math.exp(-1.12 * dt);
    for (let si = 0; si < sparkSystems.length; si++) {
      const sys = sparkSystems[si];
      sys.nextBurstIn -= dt;
      if (sys.nextBurstIn <= 0) triggerArcBurst(sys);

      const [ox, oy, oz] = sys.em.pos;
      const isSmall = sys.em.id === "spark_dock_arm";
      const pScale = isSmall ? 0.58 : sys.em.id === "spark_pylon_hi" ? 1.45 : 1.05;

      // Blinding electric cyan-white arc core + corona bloom
      if (sys.arcAge < sys.arcDur) {
        sys.arcAge += dt;
        const k = 1.0 - sys.arcAge / sys.arcDur;
        const jitter = 0.65 + 0.35 * Math.abs(Math.sin(t * 145 + si * 7));
        const fl = k * jitter;
        const jx = Math.sin(t * 210 + si) * 0.06 * pScale;
        const jy = Math.cos(t * 185 + si) * 0.06 * pScale;
        pushGlow(ox + jx, oy + jy, oz, 0, 0, 0, 0.38 * pScale, 0.38 * pScale, 0.95 * fl, 0.85, 0.96, 1.0, 1.0);
        pushGlow(ox, oy, oz, 0, 0, 0, 2.2 * pScale, 2.2 * pScale, 0.34 * fl, 0.35, 0.72, 1.0, 1.0);
      }

      // Incandescent gravity-driven bouncing spark streaks
      for (let j = 0; j < sys.sparks.length; j++) {
        const sp = sys.sparks[j];
        if (!sp.active) continue;
        sp.age += dt;
        if (sp.age >= sp.life) { sp.active = false; continue; }
        sp.vy -= 9.8 * dt;
        sp.vx *= drag; sp.vy *= drag; sp.vz *= drag;
        sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.z += sp.vz * dt;

        if (sp.y < floorY + 0.06) {
          sp.y = floorY + 0.06;
          if (sp.vy < -0.45) {
            sp.vy = -sp.vy * 0.36;
            sp.vx *= 0.62;
            sp.vz *= 0.62;
          } else {
            sp.vy = 0; sp.vx *= 0.45; sp.vz *= 0.45;
          }
        }

        const u = sp.age / sp.life;
        const spd = Math.hypot(sp.vx, sp.vy, sp.vz);
        let cr, cg, cb;
        if (u < 0.25) {
          const k = u / 0.25;
          cr = 1.0; cg = 0.98 - 0.16 * k; cb = 0.88 - 0.58 * k;
        } else if (u < 0.65) {
          const k = (u - 0.25) / 0.40;
          cr = 1.0; cg = 0.82 - 0.46 * k; cb = 0.30 - 0.24 * k;
        } else {
          const k = (u - 0.65) / 0.35;
          cr = 1.0 - 0.35 * k; cg = 0.36 - 0.28 * k; cb = 0.06 - 0.05 * k;
        }
        const alpha = (1.0 - smoothstep(0.55, 1.0, u)) * 0.95;
        const len = Math.max(sp.width * 1.6, sp.width + spd * 0.055);
        pushGlow(sp.x, sp.y, sp.z, sp.vx, sp.vy, sp.vz, sp.width, len, alpha, cr, cg, cb, 0.0);
      }
    }

    // Flickering Neon Signs (subtle atmospheric ballast bloom)
    for (let i = 0; i < neonEmitters.length; i++) {
      const em = neonEmitters[i];
      const [ox, oy, oz] = em.pos;
      const flick = em.id === "neon_right_red" ? heroRedFlick : neonFlicker(t, i * 2.17 + 0.8);
      const col = em.color || [1.0, 0.25, 0.2];
      const sz = em.size || 1.3;
      pushGlow(ox, oy, oz, 0, 0, 0, sz * 1.35, sz * 2.8, 0.14 * flick, col[0], col[1], col[2], 1.0);
    }

    // Skyline Aircraft Warning Beacons (slow crisp crimson strobes)
    for (let i = 0; i < beaconEmitters.length; i++) {
      const em = beaconEmitters[i];
      const [ox, oy, oz] = em.pos;
      const cycle = ((t * 0.38) + i * 0.19) % 1.0;
      let pulse = 0.04;
      if (cycle < 0.14) pulse = smoothstep(0.0, 0.05, cycle);
      else if (cycle < 0.38) pulse = 1.0 - smoothstep(0.14, 0.38, cycle);
      const sz = (em.size || 0.9) * (0.8 + 0.35 * pulse);
      pushGlow(ox, oy, oz, 0, 0, 0, sz * 1.1, sz * 1.1, 0.92 * pulse, 1.0, 0.16, 0.10, 1.0);
      pushGlow(ox, oy, oz, 0, 0, 0, sz * 3.8, sz * 3.8, 0.24 * pulse, 1.0, 0.08, 0.04, 1.0);
    }

    // Ambient floating dust & tiny glowing ember motes
    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      const age = ((t / m.life) + m.phase) % 1.0;
      const drift = (age - 0.5) * 5.8;
      const x = m.bx + m.wx * drift + Math.sin(t * 0.7 + m.seed) * 0.35;
      const y = m.by + Math.cos(t * 0.55 + m.seed * 1.3) * 0.45 + (m.isEmber ? age * 1.8 : 0);
      const z = m.bz + m.wz * drift + Math.cos(t * 0.65 + m.seed) * 0.35;
      const fade = smoothstep(0, 0.15, age) * (1 - smoothstep(0.75, 1, age));
      if (m.isEmber) {
        const gl = 0.75 + 0.25 * Math.sin(t * 9.0 + m.seed);
        pushGlow(x, y, z, 0, 0, 0, m.size, m.size, fade * 0.62 * gl, 1.0, 0.46, 0.12, 1.0);
      } else {
        pushGlow(x, y, z, 0, 0, 0, m.size, m.size, fade * 0.16, 0.78, 0.80, 0.78, 1.0);
      }
    }

    glowGeo.instanceCount = gcnt;
    gPosAttr.needsUpdate = true;
    gDirAttr.needsUpdate = true;
    gSzAttr.needsUpdate = true;
    gColAttr.needsUpdate = true;
  }

  return {
    root,
    update,
    get enabled() { return enabled; },
    setEnabled(v) {
      enabled = !!v;
      root.visible = enabled;
    },
    get smokeCount() { return maxSmoke; },
    get maxGlow() { return maxGlow; },
  };
}
