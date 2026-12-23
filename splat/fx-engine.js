// High-Performance 60 FPS Photoreal 3D-Simulated Fluid + Weather FX Engine (v5) for Cyber-Dock 360°
// ZERO per-frame Spark SplatMesh re-sorting! Static 6M splats stay idle at 60fps.
// Pipeline (strict transparent renderOrder):
//   0: SparkRenderer (6M Full-SH3 static Gaussian Splats)
//   1: High-res 360x180 invisible depth occluder shell (colorWrite:false, depthWrite:true)
//   3: Smooth wet-overcast atmosphere grade (when Rain is ON)
//   4: Terrain-hugging wet concrete darkening pass (512x512 floor clearance mask)
//   5: Mirror-reflective rippling concrete puddles (world-aligned 360° env + neon/spark streaks)
//   6: True 3D Navier-Stokes skyline smokestacks (48 x 448px HD + DIS optical flow)
//   8: True 3D Navier-Stokes ground steam vents (48 x 448px HD + DIS optical flow + crimson neon scatter)
//   9: 11 raycast-verified wind-swaying hanging power cables & dangling broken wires
//  10: Depth-occluded infinite 3D wind-tilted rain streaks
//  12: Additive wire sparks, arcs, neon halos, rain splashes, viaduct drips, beacons & dust motes

import * as THREE from "three";
import { createWeatherFX } from "./fx-weather.js?v=3.0";
import { createLiveSparkingWires } from "./fx-live-wires.js?v=3";

const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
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
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  return mesh;
}

// ============================================================================
// OPTICAL-FLOW WARPED 3D FLUID PLUME SHADER (48 x 448px HD Volumetric Frames)
// ============================================================================
const PLUME_VERT = /* glsl */ `
  attribute vec3 aOrigin;
  attribute vec3 aAxisX;
  attribute vec3 aAxisY;
  attribute vec4 aAnchor;
  attribute vec4 aStyle;

  varying vec2 vTileUv;
  varying float vFrame;
  varying vec4 vStyle;
  varying vec3 vWorldPos;

  void main() {
    float uTile = mix(uv.x, 1.0 - uv.x, aAnchor.z);
    float vTile = 1.0 - uv.y;
    vTileUv = vec2(uTile, vTile);
    vFrame = aAnchor.w;
    vStyle = aStyle;

    float anchorU = mix(aAnchor.x, 1.0 - aAnchor.x, aAnchor.z);
    float dx = uv.x - anchorU;
    float dy = aAnchor.y - vTile;

    vec3 wPos = aOrigin + aAxisX * dx + aAxisY * dy;
    vWorldPos = wPos;
    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
  }
`;

const PLUME_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uPlumeTex;
  uniform sampler2D uFlowTex;
  uniform float uLoaded;
  uniform vec2 uGrid;
  uniform float uNumFrames;
  uniform float uMaxFlowUv;
  uniform float uIsChimney;
  uniform float uRain;
  uniform float uLinearOut;
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;

  varying vec2 vTileUv;
  varying float vFrame;
  varying vec4 vStyle;
  varying vec3 vWorldPos;

  vec2 tileToAtlas(float idx, vec2 tuv) {
    float ci = mod(idx, uGrid.x);
    float ri = floor(idx / uGrid.x);
    vec2 safeTuv = clamp(tuv, vec2(0.0045), vec2(0.9955));
    return (vec2(ci, ri) + safeTuv) / uGrid;
  }

  void main() {
    float baseAlpha = vStyle.x * uLoaded;
    if (baseAlpha < 0.004) discard;

    float f = mod(vFrame, uNumFrames);
    float fA = floor(f);
    float fB = mod(fA + 1.0, uNumFrames);
    float frac = fract(f);

    vec2 flow = (texture2D(uFlowTex, tileToAtlas(fA, vTileUv)).rg * 2.0 - 1.0) * uMaxFlowUv;
    vec2 uvA = vTileUv - flow * frac;
    vec2 uvB = vTileUv + flow * (1.0 - frac);

    vec4 sA = texture2D(uPlumeTex, tileToAtlas(fA, uvA));
    vec4 sB = texture2D(uPlumeTex, tileToAtlas(fB, uvB));

    vec3 rgbPre = mix(sA.rgb * sA.a, sB.rgb * sB.a, frac);
    float a = mix(sA.a, sB.a, frac);
    if (a < 0.006) discard;
    vec3 col = rgbPre / max(a, 0.001);

    col *= vStyle.y;
    vec3 skyHazeCol = mix(vec3(0.76, 0.78, 0.79), vec3(0.50, 0.56, 0.62), uRain * 0.65);
    col = mix(col, skyHazeCol, vStyle.z);
    col *= mix(vec3(1.0), vec3(0.84, 0.89, 0.96), uRain);

    if (vStyle.w > 0.5) {
      float dn = length(vWorldPos - uRedNeonPos);
      float redHit = smoothstep(5.4, 1.3, dn) * uRedFlicker;
      // Subtle filmic crimson neon bounce (natural red-coral glow, never pastel bubblegum pink!)
      vec3 neonCol = vec3(0.92, 0.22, 0.16);
      col = mix(col, neonCol, clamp(redHit * (0.20 + 0.30 * (1.0 - a * 0.5)), 0.0, 0.46));
    }

    float rainAlphaBoost = 1.0 + 0.10 * uRain * (1.0 - uIsChimney);
    if (uLinearOut > 0.5) col = pow(max(col, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(col, clamp(a * baseAlpha * rainAlphaBoost, 0.0, 0.96));
  }
`;

// ============================================================================
// GLSL VELOCITY-STRETCHED ADDITIVE SPARKS, ARCS, NEON HALOS, DRIPS & BEACONS
// ============================================================================
const SPARK_VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec3 aDir;
  attribute vec4 aSize;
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
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;

    if (vMode < 0.5) {
      float core = exp(-p.x * p.x * 11.0 - p.y * p.y * 2.4);
      float halo = exp(-d2 * 3.8) * 0.45;
      float intens = (core + halo) * vAlpha;
      vec3 c = mix(vColor, vec3(1.0, 0.99, 0.92), clamp(core * 0.82, 0.0, 1.0));
      if (uLinearOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));
      gl_FragColor = vec4(c * intens, intens);
    } else {
      float g = pow(max(0.0, 1.0 - sqrt(d2)), 2.25);
      float core = exp(-d2 * 14.0) * 0.55;
      float intens = (g * 0.75 + core) * vAlpha;
      vec3 c = vColor;
      if (uLinearOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));
      gl_FragColor = vec4(c * intens, intens);
    }
  }
`;

function loadAtlasPair(loader, baseDir, plumeName, flowName, onReady) {
  let loaded = 0;
  const configure = (tex) => {
    tex.flipY = false;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    loaded++;
    if (loaded === 2 && onReady) onReady();
  };
  const pUrl = new URL(plumeName, baseDir).href;
  const fUrl = new URL(flowName, baseDir).href;
  const plumeTex = loader.load(pUrl, configure);
  const flowTex = loader.load(fUrl, configure);
  [plumeTex, flowTex].forEach((tex) => {
    tex.flipY = false;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.NoColorSpace;
  });
  return { plumeTex, flowTex };
}

function createPlumeLayerMesh(count, basePlane, uniforms, renderOrder) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = basePlane.index;
  geo.attributes.position = basePlane.attributes.position;
  geo.attributes.uv = basePlane.attributes.uv;

  const originArr = new Float32Array(count * 3);
  const axisXArr  = new Float32Array(count * 3);
  const axisYArr  = new Float32Array(count * 3);
  const anchorArr = new Float32Array(count * 4);
  const styleArr  = new Float32Array(count * 4);

  const originAttr = new THREE.InstancedBufferAttribute(originArr, 3);
  const axisXAttr  = new THREE.InstancedBufferAttribute(axisXArr, 3);
  const axisYAttr  = new THREE.InstancedBufferAttribute(axisYArr, 3);
  const anchorAttr = new THREE.InstancedBufferAttribute(anchorArr, 4);
  const styleAttr  = new THREE.InstancedBufferAttribute(styleArr, 4);

  [originAttr, axisXAttr, axisYAttr, anchorAttr, styleAttr].forEach((a) => a.setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("aOrigin", originAttr);
  geo.setAttribute("aAxisX", axisXAttr);
  geo.setAttribute("aAxisY", axisYAttr);
  geo.setAttribute("aAnchor", anchorAttr);
  geo.setAttribute("aStyle", styleAttr);

  const mat = new THREE.ShaderMaterial({
    vertexShader: PLUME_VERT,
    fragmentShader: PLUME_FRAG,
    uniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = renderOrder;
  mesh.frustumCulled = false;

  return {
    mesh, geo, mat, uniforms,
    originArr, axisXArr, axisYArr, anchorArr, styleArr,
    originAttr, axisXAttr, axisYAttr, anchorAttr, styleAttr,
  };
}

export function createCyberDockFX(fxConfig, { isMobile = false, depthBuffer = null, baseDir = null, onSparkArc = null, onLightning = null } = {}) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.044;
  const resolvedBase = baseDir || (typeof location !== "undefined" ? new URL("./models/", location.href).href : "http://localhost/models/");

  const steamEmitters   = emitters.filter((e) => e.kind === "steam");
  const chimneyEmitters = emitters.filter((e) => e.kind === "chimney");
  const sparkEmitters   = emitters.filter((e) => e.kind === "spark");
  const neonEmitters    = emitters.filter((e) => e.kind === "sign" || e.kind === "neon");
  const beaconEmitters  = emitters.filter((e) => e.kind === "beacon");
  const heroRedNeon     = neonEmitters.find((e) => e.id === "neon_right_red");

  const root = new THREE.Group();

  if (depthBuffer) {
    root.add(buildDepthOccluderMesh(depthBuffer));
  }

  const weather = createWeatherFX(fxConfig, { isMobile, depthBuffer, baseDir: resolvedBase, onLightning });
  root.add(weather.root);

  const basePlane = new THREE.PlaneGeometry(1, 1);
  const sparkPlane = new THREE.PlaneGeometry(2, 2);

  const hasTexLoader = typeof Image !== "undefined" && typeof THREE.TextureLoader === "function";
  const texLoader = hasTexLoader ? new THREE.TextureLoader() : null;
  let steamReady = false;
  let chimneyReady = false;
  let steamFade = 0;
  let chimneyFade = 0;

  const dummyTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 0]), 1, 1);
  dummyTex.needsUpdate = true;

  const steamAtlases = texLoader
    ? loadAtlasPair(texLoader, resolvedBase, "fx_steam_plume.webp?v=3", "fx_steam_flow.webp?v=3", () => { steamReady = true; })
    : { plumeTex: dummyTex, flowTex: dummyTex };
  const chimneyAtlases = texLoader
    ? loadAtlasPair(texLoader, resolvedBase, "fx_chimney_plume.webp?v=3", "fx_chimney_flow.webp?v=3", () => { chimneyReady = true; })
    : { plumeTex: dummyTex, flowTex: dummyTex };

  const heroNeonPosVec = new THREE.Vector3(...(heroRedNeon ? heroRedNeon.pos : [12.038, 2.513, 3.817]));

  // --- 1A. Ground Pressurized Steam Vents (renderOrder 8) ---
  const steamInstances = [];
  for (let i = 0; i < steamEmitters.length; i++) {
    const em = steamEmitters[i];
    const isHero = em.id.includes("hero");
    const sc = em.scale || 1.0;
    const hBase = isHero ? (em.id === "vent_hero_right" ? 6.4 : 5.9) : 4.4 * sc;
    const wBase = hBase * 0.84;
    const baseOpacity = isHero ? 0.94 : 0.72;
    const bright = isHero ? 1.02 : 0.94;
    const haze = isHero ? 0.0 : 0.10;
    const seed = hash1(i * 19.3 + 3.1);

    const yBaseBias = em.id === "vent_hero_right" ? -0.36 : -0.22;
    steamInstances.push({
      em, w: wBase, h: hBase, yBias: yBaseBias, depthOff: 0.0,
      anchorU: 0.41, anchorV: 0.945, flipU: 0.0,
      fps: (isHero ? 11.5 : 10.2) * (0.90 + 0.20 * seed),
      phase: seed * 48.0, opacity: baseOpacity, bright, haze,
      redBounce: em.redBounce ? 1.0 : 0.0, camD2: 0,
    });
    steamInstances.push({
      em, w: wBase * 1.12, h: hBase * 0.96, yBias: yBaseBias + 0.06, depthOff: isHero ? 0.28 : 0.20,
      anchorU: 0.41, anchorV: 0.945, flipU: 1.0,
      fps: (isHero ? 9.4 : 8.6) * (0.90 + 0.20 * hash1(i * 31.7)),
      phase: (seed * 48.0 + 23.0) % 48.0, opacity: baseOpacity * 0.34, bright: bright * 0.95, haze: haze + 0.04,
      redBounce: em.redBounce ? 1.0 : 0.0, camD2: 0,
    });
  }

  const steamUniforms = {
    uPlumeTex:   { value: steamAtlases.plumeTex },
    uFlowTex:    { value: steamAtlases.flowTex },
    uLoaded:     { value: 0.0 },
    uGrid:       { value: new THREE.Vector2(8.0, 6.0) },
    uNumFrames:  { value: 48.0 },
    uMaxFlowUv:  { value: 0.065 },
    uIsChimney:  { value: 0.0 },
    uRain:       { value: 0.0 },
    uLinearOut:  { value: 0.0 },
    uRedNeonPos: { value: heroNeonPosVec },
    uRedFlicker: { value: 1.0 },
  };
  const steamLayer = createPlumeLayerMesh(Math.max(1, steamInstances.length), basePlane, steamUniforms, 8);
  root.add(steamLayer.mesh);

  // --- 1B. Skyline Smokestacks (renderOrder 6) ---
  const chimneyInstances = [];
  for (let i = 0; i < chimneyEmitters.length; i++) {
    const em = chimneyEmitters[i];
    const sc = em.scale || 1.3;
    const dFactor = Math.max(0.85, Math.min(1.65, (em.dist || 40) / 36.0));
    const wBase = 23.5 * dFactor * (sc / 1.40);
    const hBase = 21.5 * dFactor * (sc / 1.40);
    const dark = em.dark ?? 0.26;
    const bright = 0.88 + (dark - 0.22) * 1.15;
    const haze = Math.max(0.0, Math.min(0.45, ((em.dist || 38) - 32.0) / 60.0 + (dark - 0.24) * 0.7));
    const baseOpacity = Math.max(0.62, Math.min(0.95, 0.94 - haze * 0.45));
    const seed = hash1(i * 41.9 + 7.3);

    chimneyInstances.push({
      em, w: wBase, h: hBase, yBias: -0.65 * dFactor, yawOffset: 0.0,
      anchorU: 0.13, anchorV: 0.91, flipU: 0.0,
      fps: (5.6 + 1.4 * seed) / Math.max(0.85, Math.min(1.3, sc / 1.35)),
      phase: seed * 48.0, opacity: baseOpacity, bright, haze, camD2: 0,
    });
    chimneyInstances.push({
      em, w: wBase * 1.06, h: hBase * 0.95, yBias: -0.55 * dFactor, yawOffset: 0.36,
      anchorU: 0.13, anchorV: 0.91, flipU: 0.0,
      fps: (4.6 + 1.2 * hash1(i * 53.1)) / Math.max(0.85, Math.min(1.3, sc / 1.35)),
      phase: (seed * 48.0 + 21.0) % 48.0, opacity: baseOpacity * 0.36, bright: bright * 0.94,
      haze: Math.min(0.55, haze + 0.08), camD2: 0,
    });
  }

  const chimneyUniforms = {
    uPlumeTex:   { value: chimneyAtlases.plumeTex },
    uFlowTex:    { value: chimneyAtlases.flowTex },
    uLoaded:     { value: 0.0 },
    uGrid:       { value: new THREE.Vector2(8.0, 6.0) },
    uNumFrames:  { value: 48.0 },
    uMaxFlowUv:  { value: 0.065 },
    uIsChimney:  { value: 1.0 },
    uRain:       { value: 0.0 },
    uLinearOut:  { value: 0.0 },
    uRedNeonPos: { value: heroNeonPosVec },
    uRedFlicker: { value: 1.0 },
  };
  const chimneyLayer = createPlumeLayerMesh(Math.max(1, chimneyInstances.length), basePlane, chimneyUniforms, 6);
  root.add(chimneyLayer.mesh);

  // --- 1C. Consistent Swaying Overhead Viaduct & Signboard Cables (matching Mars, Dusk & Blizzard!) ---
  const cablesCfg = Array.isArray(fxConfig?.cables) ? fxConfig.cables : [];
  const cableUniforms = { uTime: { value: 0 }, uLinearOut: { value: 0.0 }, uRain: { value: 0.0 } };
  if (cablesCfg.length > 0) {
    const segs = 12;
    const positions = [], uvs = [], paramsA = [], paramsB = [], indices = [];
    let vBase = 0;
    for (let ci = 0; ci < cablesCfg.length; ci++) {
      const c = cablesCfg[ci];
      const [ax, ay, az] = c.a, [bx, by, bz] = c.b;
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const hl = Math.hypot(dx, dz) + 1e-4;
      const sx = -dz / hl, sz = dx / hl;
      const r = (c.radius || 0.03) * 1.1;
      const sag = c.sag || 1.2, sway = (c.sway || 0.32) * 1.05, ph = hash1(ci * 23.7) * 6.283;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const px = ax + dx * t, py = ay + dy * t - 4.0 * sag * t * (1.0 - t), pz = az + dz * t;
        for (const side of [-1, 1]) {
          positions.push(px, py + side * r, pz);
          uvs.push(t, side * 0.5 + 0.5);
          paramsA.push(sx * sway, sz * sway, c.dangle ? t * t : Math.sin(t * Math.PI));
          paramsB.push(ph, 1.45 + 0.5 * hash1(ci * 13.1), side);
        }
      }
      for (let s = 0; s < segs; s++) {
        const i0 = vBase + s * 2;
        indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
      }
      vBase += (segs + 1) * 2;
    }
    const cGeo = new THREE.BufferGeometry();
    cGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    cGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    cGeo.setAttribute("aSway", new THREE.Float32BufferAttribute(paramsA, 3));
    cGeo.setAttribute("aPhase", new THREE.Float32BufferAttribute(paramsB, 3));
    cGeo.setIndex(indices);
    const cableMesh = new THREE.Mesh(cGeo, new THREE.ShaderMaterial({
      uniforms: cableUniforms,
      vertexShader: `
        attribute vec3 aSway; attribute vec3 aPhase; uniform float uTime; varying float vTop;
        void main() {
          float g = sin(uTime * aPhase.y + aPhase.x) + 0.35 * sin(uTime * 2.4 + aPhase.x * 1.7);
          vec3 p = position;
          p.x += aSway.x * aSway.z * g; p.z += aSway.y * aSway.z * g;
          vTop = step(0.0, aPhase.z);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        precision mediump float; uniform float uLinearOut; uniform float uRain; varying float vTop;
        void main() {
          vec3 dryCol = mix(vec3(0.05, 0.055, 0.06), vec3(0.24, 0.25, 0.24), vTop * 0.45);
          vec3 wetCol = mix(vec3(0.03, 0.04, 0.055), vec3(0.22, 0.28, 0.36), vTop * 0.60);
          vec3 c = mix(dryCol, wetCol, uRain);
          if (uLinearOut > 0.5) c = pow(c, vec3(2.2));
          gl_FragColor = vec4(c, 0.95);
        }
      `,
      transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    cableMesh.renderOrder = 9;
    cableMesh.frustumCulled = false;
    root.add(cableMesh);
  }

  // --- 2. Wire Sparks + Electrical Arcs + 3D Depth-Map & Ground Collision Physics ---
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

  const density = isMobile ? 0.75 : 1.0;
  const sparksPerEmitter = Math.round(40 * density);
  const sparkSystems = sparkEmitters.map((em, ei) => {
    const sparks = [];
    for (let i = 0; i < sparksPerEmitter; i++) {
      sparks.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, width: 0.04, bounces: 0, hitFlash: 0, hitX: 0, hitY: 0, hitZ: 0 });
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

  let rainTarget = false;
  let rainFactor = 0.0;

  function triggerArcBurst(sys) {
    const em = sys.em;
    const isSmall = em.id === "spark_dock_arm";
    const isHigh = em.id === "spark_pylon_hi";
    const pScale = isSmall ? 0.58 : isHigh ? 1.45 : 1.05;
    const [ox, oy, oz] = em.pos;

    sys.arcAge = 0;
    sys.arcDur = 0.12 + nextRand(sys) * 0.10;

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
      sp.vy = Math.sin(elev) * spd + 0.75 * pScale;
      sp.vz = Math.sin(theta) * ce * spd;
      sp.age = 0;
      sp.life = (1.75 + nextRand(sys) * 1.35) * (isHigh ? 1.32 : isSmall ? 0.85 : 1.0);
      sp.width = (0.025 + nextRand(sys) * 0.022) * pScale;
      sp.bounces = 0;
      sp.hitFlash = 0;
      spawned++;
    }

    if (onSparkArc) onSparkArc(em.pos, pScale);

    const rainRateBoost = 1.0 + 0.72 * rainFactor;
    if (!sys.doublePopQueued && nextRand(sys) < (0.42 + 0.18 * rainFactor)) {
      sys.doublePopQueued = true;
      sys.nextBurstIn = 0.15 + nextRand(sys) * 0.22;
    } else {
      sys.doublePopQueued = false;
      const rate = (em.rate || 1.0) * rainRateBoost;
      sys.nextBurstIn = (2.0 + nextRand(sys) * 3.8) / rate;
    }
  }

  const moteCount = Math.round(52 * density);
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
      size: isEmber ? (0.038 + hash1(seed + 12.1) * 0.035) : (0.030 + hash1(seed + 12.1) * 0.032),
    });
  }

  const maxGlow = sparkSystems.length * (sparksPerEmitter * 2 + 4) + neonEmitters.length * 3 + beaconEmitters.length * 2 + motes.length + 140;
  const glowGeo = new THREE.InstancedBufferGeometry();
  glowGeo.index = sparkPlane.index;
  glowGeo.attributes.position = sparkPlane.attributes.position;
  glowGeo.attributes.uv = sparkPlane.attributes.uv;

  const gPosArr = new Float32Array(maxGlow * 3);
  const gDirArr = new Float32Array(maxGlow * 3);
  const gSzArr  = new Float32Array(maxGlow * 4);
  const gColArr = new Float32Array(maxGlow * 3);
  const gPosAttr = new THREE.InstancedBufferAttribute(gPosArr, 3);
  const gDirAttr = new THREE.InstancedBufferAttribute(gDirArr, 3);
  const gSzAttr  = new THREE.InstancedBufferAttribute(gSzArr, 4);
  const gColAttr = new THREE.InstancedBufferAttribute(gColArr, 3);
  [gPosAttr, gDirAttr, gSzAttr, gColAttr].forEach((a) => a.setUsage(THREE.DynamicDrawUsage));
  glowGeo.setAttribute("aPos", gPosAttr);
  glowGeo.setAttribute("aDir", gDirAttr);
  glowGeo.setAttribute("aSize", gSzAttr);
  glowGeo.setAttribute("aColor", gColAttr);

  const glowUniforms = { uLinearOut: { value: 0.0 } };
  const glowMat = new THREE.ShaderMaterial({
    vertexShader: SPARK_VERT,
    fragmentShader: SPARK_FRAG,
    uniforms: glowUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const glowMesh = new THREE.Mesh(glowGeo, glowMat);
  glowMesh.renderOrder = 12;
  glowMesh.frustumCulled = false;
  root.add(glowMesh);

  // Animated hanging live-sparking wires anchored directly to the overhead viaduct rails!
  const liveWires = createLiveSparkingWires(fxConfig, {
    isMobile, depthBuffer, floorY,
    baseCol: [0.045, 0.05, 0.055], rimCol: [0.28, 0.32, 0.36],
    windDir: [0.82, 0.56], onSparkArc,
  });
  root.add(liveWires.group);

  const camWorldPos = new THREE.Vector3();
  const steamOrder = steamInstances.map((_, i) => i);
  const chimneyOrder = chimneyInstances.map((_, i) => i);

  let enabled = true;
  let simTime = 0;
  let lastRedFlick = 1.0;

  function update(dtRaw, camera) {
    if (!enabled) return;
    const dt = Math.min(0.05, Math.max(0.001, dtRaw));
    simTime += dt;
    const t = simTime;

    const ramp = Math.min(1.0, dt * 2.4);
    rainFactor += ((rainTarget ? 1.0 : 0.0) - rainFactor) * ramp;
    if (Math.abs(rainFactor - (rainTarget ? 1 : 0)) < 0.002) rainFactor = rainTarget ? 1 : 0;

    if (steamReady && steamFade < 1.0) steamFade = Math.min(1.0, steamFade + dt * 2.8);
    if (chimneyReady && chimneyFade < 1.0) chimneyFade = Math.min(1.0, chimneyFade + dt * 2.8);

    const heroRedFlick = heroRedNeon ? neonFlicker(t, 1.37) : 1.0;
    lastRedFlick = heroRedFlick;

    const isLinearPass = enabled && rainFactor > 0.005 ? 1.0 : 0.0;
    steamUniforms.uLoaded.value = steamFade;
    steamUniforms.uRain.value = rainFactor;
    steamUniforms.uLinearOut.value = isLinearPass;
    steamUniforms.uRedFlicker.value = heroRedFlick;

    chimneyUniforms.uLoaded.value = chimneyFade;
    chimneyUniforms.uRain.value = rainFactor;
    chimneyUniforms.uLinearOut.value = isLinearPass;
    chimneyUniforms.uRedFlicker.value = heroRedFlick;
    glowUniforms.uLinearOut.value = isLinearPass;
    cableUniforms.uTime.value = t;
    cableUniforms.uLinearOut.value = isLinearPass;
    cableUniforms.uRain.value = rainFactor;

    if (camera) camera.getWorldPosition(camWorldPos);
    const cx = camWorldPos.x, cy = camWorldPos.y, cz = camWorldPos.z;

    for (let i = 0; i < steamInstances.length; i++) {
      const st = steamInstances[i];
      const [ox, oy, oz] = st.em.pos;
      const dx = ox - cx, dy = oy + st.h * 0.35 - cy, dz = oz - cz;
      st.camD2 = dx * dx + dy * dy + dz * dz + st.depthOff * 0.5;
    }
    steamOrder.sort((a, b) => steamInstances[b].camD2 - steamInstances[a].camD2);

    for (let k = 0; k < steamOrder.length; k++) {
      const st = steamInstances[steamOrder[k]];
      const [ox, oy, oz] = st.em.pos;
      let tx = cx - ox, tz = cz - oz;
      const tLen = Math.hypot(tx, tz) || 1.0;
      tx /= tLen; tz /= tLen;
      const rx = tz, rz = -tx;

      const px = ox - tx * st.depthOff;
      const py = oy + st.yBias;
      const pz = oz - tz * st.depthOff;

      const i3 = k * 3, i4 = k * 4;
      steamLayer.originArr[i3]     = px;        steamLayer.originArr[i3 + 1] = py;   steamLayer.originArr[i3 + 2] = pz;
      steamLayer.axisXArr[i3]      = rx * st.w; steamLayer.axisXArr[i3 + 1] = 0.0;  steamLayer.axisXArr[i3 + 2]  = rz * st.w;
      steamLayer.axisYArr[i3]      = 0.0;       steamLayer.axisYArr[i3 + 1] = st.h; steamLayer.axisYArr[i3 + 2]  = 0.0;
      steamLayer.anchorArr[i4]     = st.anchorU;
      steamLayer.anchorArr[i4 + 1] = st.anchorV;
      steamLayer.anchorArr[i4 + 2] = st.flipU;
      steamLayer.anchorArr[i4 + 3] = (st.phase + t * st.fps) % 48.0;
      steamLayer.styleArr[i4]      = st.opacity;
      steamLayer.styleArr[i4 + 1]  = st.bright;
      steamLayer.styleArr[i4 + 2]  = st.haze;
      steamLayer.styleArr[i4 + 3]  = st.redBounce;
    }
    steamLayer.geo.instanceCount = steamOrder.length;
    steamLayer.originAttr.needsUpdate = true;
    steamLayer.axisXAttr.needsUpdate = true;
    steamLayer.axisYAttr.needsUpdate = true;
    steamLayer.anchorAttr.needsUpdate = true;
    steamLayer.styleAttr.needsUpdate = true;

    for (let i = 0; i < chimneyInstances.length; i++) {
      const ch = chimneyInstances[i];
      const [ox, oy, oz] = ch.em.pos;
      const dx = ox - cx, dy = oy + ch.h * 0.4 - cy, dz = oz - cz;
      ch.camD2 = dx * dx + dy * dy + dz * dz + ch.yawOffset * 2.0;
    }
    chimneyOrder.sort((a, b) => chimneyInstances[b].camD2 - chimneyInstances[a].camD2);

    for (let k = 0; k < chimneyOrder.length; k++) {
      const ch = chimneyInstances[chimneyOrder[k]];
      const [ox, oy, oz] = ch.em.pos;
      const [wx0, , wz0] = ch.em.wind;
      const cyaw = Math.cos(ch.yawOffset), syaw = Math.sin(ch.yawOffset);
      let wx = wx0 * cyaw - wz0 * syaw;
      let wz = wx0 * syaw + wz0 * cyaw;
      const wLen = Math.hypot(wx, wz) || 1.0;
      wx /= wLen; wz /= wLen;

      let tx = cx - ox, tz = cz - oz;
      const tLen = Math.hypot(tx, tz) || 1.0;
      tx /= tLen; tz /= tLen;
      const camRx = tz, camRz = -tx;
      const edgeDot = Math.abs(wx * tx + wz * tz);
      const edgeFade = ch.yawOffset > 0.01 ? smoothstep(0.92, 0.45, edgeDot) : 1.0;
      if (ch.yawOffset < 0.01 && edgeDot > 0.65) {
        const blend = smoothstep(0.65, 0.96, edgeDot) * 0.65;
        const alignSign = (wx * camRx + wz * camRz) >= 0 ? 1 : -1;
        wx = wx * (1 - blend) + camRx * alignSign * blend;
        wz = wz * (1 - blend) + camRz * alignSign * blend;
        const nLen = Math.hypot(wx, wz) || 1.0;
        wx /= nLen; wz /= nLen;
      }

      const i3 = k * 3, i4 = k * 4;
      chimneyLayer.originArr[i3]     = ox;        chimneyLayer.originArr[i3 + 1] = oy + ch.yBias; chimneyLayer.originArr[i3 + 2] = oz;
      chimneyLayer.axisXArr[i3]      = wx * ch.w; chimneyLayer.axisXArr[i3 + 1]  = 0.0;           chimneyLayer.axisXArr[i3 + 2]  = wz * ch.w;
      chimneyLayer.axisYArr[i3]      = 0.0;       chimneyLayer.axisYArr[i3 + 1]  = ch.h;          chimneyLayer.axisYArr[i3 + 2]  = 0.0;
      chimneyLayer.anchorArr[i4]     = ch.anchorU;
      chimneyLayer.anchorArr[i4 + 1] = ch.anchorV;
      chimneyLayer.anchorArr[i4 + 2] = ch.flipU;
      chimneyLayer.anchorArr[i4 + 3] = (ch.phase + t * ch.fps) % 48.0;
      chimneyLayer.styleArr[i4]      = ch.opacity * edgeFade;
      chimneyLayer.styleArr[i4 + 1]  = ch.bright;
      chimneyLayer.styleArr[i4 + 2]  = ch.haze;
      chimneyLayer.styleArr[i4 + 3]  = 0.0;
    }
    chimneyLayer.geo.instanceCount = chimneyOrder.length;
    chimneyLayer.originAttr.needsUpdate = true;
    chimneyLayer.axisXAttr.needsUpdate = true;
    chimneyLayer.axisYAttr.needsUpdate = true;
    chimneyLayer.anchorAttr.needsUpdate = true;
    chimneyLayer.styleAttr.needsUpdate = true;

    let gcnt = 0;
    const pushGlow = (x, y, z, dx, dy, dz, w, h, alpha, r, g, b, mode) => {
      if (gcnt >= maxGlow || alpha < 0.004) return;
      const i3 = gcnt * 3, i4 = gcnt * 4;
      gPosArr[i3] = x; gPosArr[i3 + 1] = y; gPosArr[i3 + 2] = z;
      gDirArr[i3] = dx; gDirArr[i3 + 1] = dy; gDirArr[i3 + 2] = dz;
      gSzArr[i4]  = w; gSzArr[i4 + 1]  = h; gSzArr[i4 + 2]  = alpha; gSzArr[i4 + 3] = mode;
      gColArr[i3] = r; gColArr[i3 + 1] = g; gColArr[i3 + 2] = b;
      gcnt++;
    };

    weather.update(dt, t, camera, {
      rain: rainFactor,
      redFlicker: heroRedFlick,
      pushGlow,
    });
    liveWires.update(dt, t, camera, { linearOut: isLinearPass });

    const dragAir = Math.exp(-0.54 * dt);
    const dragGround = Math.exp(-3.4 * dt);
    const sparkBoost = 1.0 + 0.15 * rainFactor;
    for (let si = 0; si < sparkSystems.length; si++) {
      const sys = sparkSystems[si];
      sys.nextBurstIn -= dt;
      if (sys.nextBurstIn <= 0) triggerArcBurst(sys);

      const [ox, oy, oz] = sys.em.pos;
      const isSmall = sys.em.id === "spark_dock_arm";
      const pScale = isSmall ? 0.58 : sys.em.id === "spark_pylon_hi" ? 1.45 : 1.05;

      if (sys.arcAge < sys.arcDur) {
        sys.arcAge += dt;
        const k = 1.0 - sys.arcAge / sys.arcDur;
        const jitter = 0.65 + 0.35 * Math.abs(Math.sin(t * 145 + si * 7));
        const fl = k * jitter * sparkBoost;
        const jx = Math.sin(t * 210 + si) * 0.06 * pScale;
        const jy = Math.cos(t * 185 + si) * 0.06 * pScale;
        pushGlow(ox + jx, oy + jy, oz, 0, 0, 0, 0.38 * pScale, 0.38 * pScale, Math.min(1.0, 0.95 * fl), 0.85, 0.96, 1.0, 1.0);
        pushGlow(ox, oy, oz, 0, 0, 0, 2.2 * pScale, 2.2 * pScale, Math.min(0.60, 0.34 * fl), 0.32, 0.74, 1.0, 1.0);
      }

      for (let j = 0; j < sys.sparks.length; j++) {
        const sp = sys.sparks[j];
        if (!sp.active) continue;
        sp.age += dt;
        if (sp.age >= sp.life) { sp.active = false; continue; }

        const prevX = sp.x, prevY = sp.y, prevZ = sp.z;
        const prevR = Math.hypot(prevX, prevY, prevZ);
        const prevD = (sp.age > 0.22 && sp.vy < -0.5) ? sampleSceneDepth(prevX, prevY, prevZ) : 999.0;

        sp.vy -= 10.6 * dt;
        sp.vx *= dragAir; sp.vy *= dragAir; sp.vz *= dragAir;
        sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.z += sp.vz * dt;

        // 1) Real 3D crate/dock/pipe collision via 360x180 depth map, or 2) Yard ground collision!
        const hitFloor = sp.y < floorY + 0.055;
        let hitObj = false;
        if (!hitFloor && sp.age > 0.24 && sp.vy < -0.55 && sp.y < oy - 0.65) {
          const curR = Math.hypot(sp.x, sp.y, sp.z);
          const curD = sampleSceneDepth(sp.x, sp.y, sp.z);
          if (prevR < prevD - 0.03 && curR >= curD - 0.08 && curD < 48.0) {
            hitObj = true;
          }
        }

        if (hitFloor || hitObj) {
          if (hitFloor) {
            sp.y = floorY + 0.055;
          } else {
            sp.x = prevX; sp.y = prevY + 0.035; sp.z = prevZ;
          }
          if (sp.vy < -0.65 && sp.bounces < 4) {
            const restit = 0.34 + 0.22 * nextRand(sys);
            const scatter = 1.8 + 0.9 * Math.min(2.5, Math.abs(sp.vy) * 0.25);
            sp.vy = Math.abs(sp.vy) * restit;
            sp.vx = sp.vx * 0.64 + (nextRand(sys) - 0.5) * scatter;
            sp.vz = sp.vz * 0.64 + (nextRand(sys) - 0.5) * scatter;
            sp.bounces++;
            sp.hitFlash = 0.075;
            sp.hitX = sp.x; sp.hitY = sp.y; sp.hitZ = sp.z;
          } else {
            sp.vy = 0;
            sp.vx *= dragGround;
            sp.vz *= dragGround;
          }
        }

        if (sp.hitFlash > 0) {
          sp.hitFlash = Math.max(0, sp.hitFlash - dt);
          const hf = sp.hitFlash / 0.075;
          const sz = (0.14 + 0.14 * hf) * pScale;
          pushGlow(sp.hitX, sp.hitY, sp.hitZ, 0, 0, 0, sz, sz, hf * 0.78, 1.0, 0.86, 0.48, 1.0);
        }

        const u = sp.age / sp.life;
        const spd = Math.hypot(sp.vx, sp.vy, sp.vz);
        let cr, cg, cb;
        if (u < 0.22) {
          const k = u / 0.22;
          cr = 1.0; cg = 0.98 - 0.14 * k; cb = 0.90 - 0.55 * k;
        } else if (u < 0.68) {
          const k = (u - 0.22) / 0.46;
          cr = 1.0; cg = 0.84 - 0.46 * k; cb = 0.35 - 0.28 * k;
        } else {
          const k = (u - 0.68) / 0.32;
          cr = 1.0 - 0.32 * k; cg = 0.38 - 0.28 * k; cb = 0.07 - 0.06 * k;
        }
        const alpha = (1.0 - smoothstep(0.68, 1.0, u)) * 0.96;
        if (spd < 0.35) {
          // Glowing cooling ember resting/skittering on the ground or crate!
          const coalSz = sp.width * (1.8 + 0.4 * Math.sin(t * 28.0 + j));
          pushGlow(sp.x, sp.y, sp.z, 0, 0, 0, coalSz, coalSz, alpha * 0.92, cr, cg, cb, 1.0);
        } else {
          const len = Math.max(sp.width * 1.8, sp.width + spd * 0.052);
          pushGlow(sp.x, sp.y, sp.z, sp.vx, sp.vy, sp.vz, sp.width, len, alpha, cr, cg, cb, 0.0);
        }
      }
    }

    // Subtle flickering neon sign ballast halos
    for (let i = 0; i < neonEmitters.length; i++) {
      const em = neonEmitters[i];
      const [ox, oy, oz] = em.pos;
      const flick = em.id === "neon_right_red" ? heroRedFlick : neonFlicker(t, i * 2.17 + 0.8);
      const col = em.color || [1.0, 0.25, 0.2];
      const sz = em.size || 1.3;
      const coreAlpha = (0.12 + 0.10 * rainFactor) * flick;
      pushGlow(ox, oy, oz, 0, 0, 0, sz * 1.15, sz * 2.4, coreAlpha, col[0], col[1], col[2], 1.0);
    }

    // Skyline Aircraft Warning Beacons
    for (let i = 0; i < beaconEmitters.length; i++) {
      const em = beaconEmitters[i];
      const [ox, oy, oz] = em.pos;
      const cycle = ((t * 0.38) + i * 0.19) % 1.0;
      let pulse = 0.04;
      if (cycle < 0.14) pulse = smoothstep(0.0, 0.05, cycle);
      else if (cycle < 0.38) pulse = 1.0 - smoothstep(0.14, 0.38, cycle);
      const sz = (em.size || 0.9) * (0.8 + 0.35 * pulse);
      pushGlow(ox, oy, oz, 0, 0, 0, sz * 1.15, sz * 1.15, 0.92 * pulse, 1.0, 0.14, 0.10, 1.0);
      pushGlow(ox, oy, oz, 0, 0, 0, sz * 3.8, sz * 3.8, 0.24 * pulse, 1.0, 0.08, 0.04, 1.0);
    }

    // Floating yard embers & subtle dust specks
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
        pushGlow(x, y, z, 0, 0, 0, m.size, m.size, fade * 0.58 * gl, 1.0, 0.44, 0.12, 1.0);
      } else {
        pushGlow(x, y, z, 0, 0, 0, m.size, m.size, fade * 0.14, 0.78, 0.80, 0.78, 1.0);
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
    get rainEnabled() { return rainTarget; },
    setRain(v) { rainTarget = !!v; },
    get rainFactor() { return rainFactor; },
    get usesPostPass() { return enabled && rainFactor > 0.005; },
    renderWeatherPass(renderer, camera, sceneTexture) {
      weather.renderPostPass(renderer, camera, sceneTexture);
    },
    get redFlicker() { return lastRedFlick; },
    get simTime() { return simTime; },
    get steamCount() { return steamInstances.length; },
    get chimneyCount() { return chimneyInstances.length; },
    get rainCount() { return weather.rainCount; },
    get lightAmp() { return weather.lightAmp; },
    get maxGlow() { return maxGlow; },
  };
}
