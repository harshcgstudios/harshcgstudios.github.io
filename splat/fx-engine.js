// High-Performance 60 FPS Photoreal 3D-Simulated Fluid + Blade Runner FX Engine (v4) for Cyber-Dock 360°
// ZERO per-frame Spark SplatMesh re-sorting! Static 6M splats stay idle at 60fps.
// Pipeline (strict transparent renderOrder):
//   0: SparkRenderer (6M Full-SH3 static Gaussian Splats)
//   1: High-res 360x180 invisible depth occluder shell (colorWrite:false, depthWrite:true)
//   2: Night Blade Runner storm sky dome (depth-masked behind skyscraper silhouettes)
//   3: Fullscreen Multiply Day-for-Night / Wet-Overcast atmosphere relight pass
//   4: Terrain-hugging wet concrete darkening pass (512x512 floor clearance mask)
//   5: Mirror-reflective rippling concrete puddles (world-aligned 360° env + live neon/spark streaks)
//   6: True 3D Navier-Stokes skyline smokestacks (48 x 448px HD + DIS optical flow)
//   7: Distant patrolling Blade Runner Spinners & heavy cargo barges + volumetric searchlights
//   8: True 3D Navier-Stokes ground steam vents (48 x 448px HD + DIS optical flow + neon scatter)
//   9: 11 raycast-verified wind-swaying hanging power cables & dangling broken wires
//  10: Depth-occluded infinite 3D wind-tilted rain streaks catching neon backlight
//  11: Additive sparks, arcs, neon light pools, dock work-lights, ship lights, splashes, drips & beacons

import * as THREE from "three";
import { createBladeRunnerFX } from "./fx-bladerunner.js?v=2.0";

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

// Build invisible 3D depth-only occluder shell from cyber_dock_44cam.depth_hi.bin (or depth.bin)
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
  mesh.renderOrder = 1; // Renders AFTER Spark (0) -> populates depth without clipping 6M splats!
  mesh.frustumCulled = false;
  return mesh;
}

// ============================================================================
// OPTICAL-FLOW WARPED 3D FLUID PLUME SHADER (Day / Rain / Night Blade Runner)
// ============================================================================
const PLUME_VERT = /* glsl */ `
  attribute vec3 aOrigin;
  attribute vec3 aAxisX;
  attribute vec3 aAxisY;
  attribute vec4 aAnchor;   // x=nozzleU, y=nozzleV, z=flipU, w=frameFloat
  attribute vec4 aStyle;    // x=opacity, y=brightness, z=skyHazeMix, w=redBounce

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
  uniform float uNight;
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;
  uniform vec3 uCyanNeonPos;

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
    vec3 skyHazeCol = mix(vec3(0.76, 0.78, 0.79), vec3(0.42, 0.48, 0.54), uRain * 0.65);
    skyHazeCol = mix(skyHazeCol, vec3(0.08, 0.12, 0.18), uNight);
    col = mix(col, skyHazeCol, vStyle.z);

    // Rainy day cool damp tint
    col *= mix(vec3(1.0), vec3(0.84, 0.89, 0.96), uRain * (1.0 - uNight));

    // Night Blade Runner volumetric relighting!
    if (uNight > 0.005) {
      if (uIsChimney > 0.5) {
        // Dark smoky industrial silhouettes backlit softly by distant megacity horizon glow
        vec3 nightChim = col * vec3(0.16, 0.21, 0.29) + vec3(0.025, 0.04, 0.065) * (1.0 - a * 0.5);
        col = mix(col, nightChim, uNight);
      } else {
        // Steam drops into cool wet midnight-blue shadow, ready to ignite under nearby neon!
        vec3 nightSteam = col * vec3(0.18, 0.25, 0.36);
        // Subtle icy cyan glow on left yard steam from left tower neon sign
        float dCyan = length(vWorldPos - uCyanNeonPos);
        float cyanHit = smoothstep(28.0, 6.0, dCyan);
        nightSteam += vec3(0.10, 0.52, 0.65) * cyanHit * (0.28 + 0.35 * (1.0 - a * 0.4));
        col = mix(col, nightSteam, uNight);
      }
    }

    // Real-time 3D crimson neon subsurface scatter on Hero Right Vent (dramatic in Night Blade Runner!)
    if (vStyle.w > 0.5) {
      float dn = length(vWorldPos - uRedNeonPos);
      float redHit = smoothstep(mix(5.8, 8.2, uNight), 1.1, dn) * uRedFlicker;
      vec3 neonCol = mix(vec3(1.0, 0.28, 0.22), vec3(1.0, 0.14, 0.24), uNight);
      float redStr = clamp(redHit * (mix(0.28, 0.68, uNight) + 0.42 * (1.0 - a * 0.45)), 0.0, mix(0.66, 0.94, uNight));
      col = mix(col, neonCol, redStr);
      // Extra hot crimson core bloom right beside the neon tube at night
      col += vec3(0.45, 0.05, 0.09) * redHit * uNight * (0.35 + 0.65 * (1.0 - a * 0.5));
    }

    float rainAlphaBoost = 1.0 + 0.12 * uRain * (1.0 - uIsChimney);
    gl_FragColor = vec4(col, clamp(a * baseAlpha * rainAlphaBoost, 0.0, 0.96));
  }
`;

// ============================================================================
// GLSL VELOCITY-STRETCHED ADDITIVE SPARKS, ARCS, NEON POOLS, DRIPS & BEACONS
// ============================================================================
const SPARK_VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec3 aDir;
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
    if (vAlpha < 0.004) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;

    if (vMode < 0.5) {
      float core = exp(-p.x * p.x * 11.0 - p.y * p.y * 2.4);
      float halo = exp(-d2 * 3.8) * 0.45;
      float intens = (core + halo) * vAlpha;
      vec3 c = mix(vColor, vec3(1.0, 0.99, 0.92), clamp(core * 0.82, 0.0, 1.0));
      gl_FragColor = vec4(c * intens, intens);
    } else {
      float g = pow(max(0.0, 1.0 - sqrt(d2)), 2.25);
      float core = exp(-d2 * 14.0) * 0.55;
      float intens = (g * 0.75 + core) * vAlpha;
      gl_FragColor = vec4(vColor * intens, intens);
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

export function createCyberDockFX(fxConfig, { isMobile = false, depthBuffer = null, baseDir = null, onSparkArc = null } = {}) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.044;
  const resolvedBase = baseDir || (typeof location !== "undefined" ? new URL("./models/", location.href).href : "http://localhost/models/");

  const steamEmitters   = emitters.filter((e) => e.kind === "steam");
  const chimneyEmitters = emitters.filter((e) => e.kind === "chimney");
  const sparkEmitters   = emitters.filter((e) => e.kind === "spark");
  const neonEmitters    = emitters.filter((e) => e.kind === "sign" || e.kind === "neon");
  const beaconEmitters  = emitters.filter((e) => e.kind === "beacon");
  const neonLights      = Array.isArray(fxConfig?.neon_lights) ? fxConfig.neon_lights : [];
  const heroRedNeon     = neonEmitters.find((e) => e.id === "neon_right_red");
  const heroCyanNeon    = neonEmitters.find((e) => e.id === "neon_left_cyan");

  const root = new THREE.Group();

  // RenderOrder 1: High-res 360x180 invisible 3D depth occluder shell
  if (depthBuffer) {
    root.add(buildDepthOccluderMesh(depthBuffer));
  }

  // Mount Blade Runner Rain + Wet Puddles + Swaying Cables + Patrolling Spinners module!
  const bladeRunner = createBladeRunnerFX(fxConfig, { isMobile, baseDir: resolvedBase });
  root.add(bladeRunner.root);

  const basePlane = new THREE.PlaneGeometry(1, 1);
  const sparkPlane = new THREE.PlaneGeometry(2, 2);

  // Load 48-frame HD 3D-simulated fluid atlases + DIS optical flow maps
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
  const heroCyanPosVec = new THREE.Vector3(...(heroCyanNeon ? heroCyanNeon.pos : [-15.82, 19.404, 10.042]));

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

    steamInstances.push({
      em, w: wBase, h: hBase, yBias: -0.18, depthOff: 0.0,
      anchorU: 0.41, anchorV: 0.945, flipU: 0.0,
      fps: (isHero ? 11.5 : 10.2) * (0.90 + 0.20 * seed),
      phase: seed * 48.0, opacity: baseOpacity, bright, haze,
      redBounce: em.redBounce ? 1.0 : 0.0, camD2: 0,
    });
    steamInstances.push({
      em, w: wBase * 1.12, h: hBase * 0.96, yBias: -0.12, depthOff: isHero ? 0.28 : 0.20,
      anchorU: 0.41, anchorV: 0.945, flipU: 1.0,
      fps: (isHero ? 9.4 : 8.6) * (0.90 + 0.20 * hash1(i * 31.7)),
      phase: (seed * 48.0 + 23.0) % 48.0, opacity: baseOpacity * 0.34, bright: bright * 0.95, haze: haze + 0.04,
      redBounce: em.redBounce ? 1.0 : 0.0, camD2: 0,
    });
  }

  const steamUniforms = {
    uPlumeTex:    { value: steamAtlases.plumeTex },
    uFlowTex:     { value: steamAtlases.flowTex },
    uLoaded:      { value: 0.0 },
    uGrid:        { value: new THREE.Vector2(8.0, 6.0) },
    uNumFrames:   { value: 48.0 },
    uMaxFlowUv:   { value: 0.065 },
    uIsChimney:   { value: 0.0 },
    uRain:        { value: 0.0 },
    uNight:       { value: 0.0 },
    uRedNeonPos:  { value: heroNeonPosVec },
    uRedFlicker:  { value: 1.0 },
    uCyanNeonPos: { value: heroCyanPosVec },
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
    uPlumeTex:    { value: chimneyAtlases.plumeTex },
    uFlowTex:     { value: chimneyAtlases.flowTex },
    uLoaded:      { value: 0.0 },
    uGrid:        { value: new THREE.Vector2(8.0, 6.0) },
    uNumFrames:   { value: 48.0 },
    uMaxFlowUv:   { value: 0.065 },
    uIsChimney:   { value: 1.0 },
    uRain:        { value: 0.0 },
    uNight:       { value: 0.0 },
    uRedNeonPos:  { value: heroNeonPosVec },
    uRedFlicker:  { value: 1.0 },
    uCyanNeonPos: { value: heroCyanPosVec },
  };
  const chimneyLayer = createPlumeLayerMesh(Math.max(1, chimneyInstances.length), basePlane, chimneyUniforms, 6);
  root.add(chimneyLayer.mesh);

  // --- 2. Wire Sparks + Electrical Arcs + Neon Light Pools + Dock Work-Lights + Ship Lights + Splashes + Beacons ---
  const density = isMobile ? 0.75 : 1.0;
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

  let rainTarget = false;
  let nightTarget = false;
  let rainFactor = 0.0;
  let nightFactor = 0.0;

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
      sp.vy = Math.sin(elev) * spd + 0.9 * pScale;
      sp.vz = Math.sin(theta) * ce * spd;
      sp.age = 0;
      sp.life = (0.55 + nextRand(sys) * 1.15) * (isHigh ? 1.35 : 1.0);
      sp.width = (0.026 + nextRand(sys) * 0.024) * pScale;
      spawned++;
    }

    // Notify puddle flash + 3D spatial audio crackle!
    bladeRunner.notifySparkFlash(em.pos, pScale * (1.0 + 0.4 * rainFactor));
    if (onSparkArc) onSparkArc(em.pos, pScale);

    // Rain causes wires to short-circuit noticeably more frequently!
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

  // Headroom for sparks + boosted night neon light pools + auto-discovered 3D signboard bounce washes + dock lights + ships + drips + splashes
  const maxGlow = sparkSystems.length * (sparksPerEmitter + 4) + neonEmitters.length * 4 + neonLights.length * 3 + beaconEmitters.length * 2 + motes.length + 200;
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
  glowMesh.renderOrder = 12;
  glowMesh.frustumCulled = false;
  root.add(glowMesh);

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

    // Smooth cinematic crossfade for Rain & Night Blade Runner buttons (~0.65s transition!)
    const ramp = Math.min(1.0, dt * 2.4);
    rainFactor  += ((rainTarget  ? 1.0 : 0.0) - rainFactor)  * ramp;
    nightFactor += ((nightTarget ? 1.0 : 0.0) - nightFactor) * ramp;
    if (Math.abs(rainFactor  - (rainTarget  ? 1 : 0)) < 0.002) rainFactor  = rainTarget  ? 1 : 0;
    if (Math.abs(nightFactor - (nightTarget ? 1 : 0)) < 0.002) nightFactor = nightTarget ? 1 : 0;

    if (steamReady && steamFade < 1.0) steamFade = Math.min(1.0, steamFade + dt * 2.8);
    if (chimneyReady && chimneyFade < 1.0) chimneyFade = Math.min(1.0, chimneyFade + dt * 2.8);

    const heroRedFlick = heroRedNeon ? neonFlicker(t, 1.37) : 1.0;
    lastRedFlick = heroRedFlick;

    steamUniforms.uLoaded.value = steamFade;
    steamUniforms.uRain.value = rainFactor;
    steamUniforms.uNight.value = nightFactor;
    steamUniforms.uRedFlicker.value = heroRedFlick;

    chimneyUniforms.uLoaded.value = chimneyFade;
    chimneyUniforms.uRain.value = rainFactor;
    chimneyUniforms.uNight.value = nightFactor;
    chimneyUniforms.uRedFlicker.value = heroRedFlick;

    if (camera) camera.getWorldPosition(camWorldPos);
    const cx = camWorldPos.x, cy = camWorldPos.y, cz = camWorldPos.z;

    // --- 1A. Update Ground Steam Plumes ---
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

    // --- 1B. Update Skyline Smokestacks ---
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

    // --- 2. Shared Additive Glow Buffer (Sparks, Neon Pools, Ships, Splashes, Drips, Beacons, Motes) ---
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

    // Update Blade Runner Rain, Puddles, Cables, Spinners, Drips & Splashes!
    bladeRunner.update(dt, t, camera, {
      rain: rainFactor,
      night: nightFactor,
      redFlicker: heroRedFlick,
      pushGlow,
    });

    // Wire Sparks & Electric Arcs (brighter & punchier in Night Blade Runner & Rain!)
    const drag = Math.exp(-1.12 * dt);
    const sparkBoost = 1.0 + 0.35 * nightFactor + 0.15 * rainFactor;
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
        pushGlow(ox, oy, oz, 0, 0, 0, (2.2 + 1.8 * nightFactor) * pScale, (2.2 + 1.8 * nightFactor) * pScale, Math.min(0.65, 0.34 * fl), 0.32, 0.74, 1.0, 1.0);
      }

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
        const alpha = (1.0 - smoothstep(0.55, 1.0, u)) * 0.96;
        const len = Math.max(sp.width * 1.6, sp.width + spd * 0.055);
        pushGlow(sp.x, sp.y, sp.z, sp.vx, sp.vy, sp.vz, sp.width, len, alpha, cr, cg, cb, 0.0);
      }
    }

    // Flickering Neon Signs -> subtle in Day, BLAZING atmospheric neon halos & wet-surface color washes in Night Blade Runner!
    for (let i = 0; i < neonEmitters.length; i++) {
      const em = neonEmitters[i];
      const [ox, oy, oz] = em.pos;
      const flick = em.id === "neon_right_red" ? heroRedFlick : neonFlicker(t, i * 2.17 + 0.8);
      const col = em.color || [1.0, 0.25, 0.2];
      const sz = em.size || 1.3;
      const coreAlpha = (0.14 + 0.58 * nightFactor + 0.12 * rainFactor) * flick;
      pushGlow(ox, oy, oz, 0, 0, 0, sz * (1.2 + 0.55 * nightFactor), sz * (2.6 + 0.9 * nightFactor), coreAlpha, col[0], col[1], col[2], 1.0);
      if (nightFactor > 0.02 || rainFactor > 0.05) {
        const hazeStr = (0.34 * nightFactor + 0.09 * rainFactor) * flick;
        pushGlow(ox, oy, oz, 0, 0, 0, sz * 6.5, sz * 7.8, hazeStr, col[0], col[1], col[2], 1.0);
      }
    }

    // All 10 real auto-discovered 3D neon signboards cast atmospheric misty bloom + colored wet-ground bounce light!
    if (nightFactor > 0.02 || rainFactor > 0.08) {
      const glowEnv = 0.28 * nightFactor + 0.08 * rainFactor;
      for (let i = 0; i < neonLights.length; i++) {
        const nl = neonLights[i];
        const [ox, oy, oz] = nl.pos;
        const [cr, cg, cb] = nl.color;
        const w = Math.min(1.8, nl.weight || 1.0);
        const fl = i === 0 ? heroRedFlick : (0.90 + 0.10 * Math.sin(t * (2.4 + i * 1.1) + i * 3.2));
        // Soft atmospheric wet-mist halo right on the glowing signboard
        pushGlow(ox, oy, oz, 0, 0, 0, 3.6 * w, 4.4 * w, glowEnv * 0.92 * fl, cr, cg, cb, 1.0);
        // Colored wet-surface light reflection pool cast onto the damp tarmac right underneath!
        if (oy > floorY + 0.8 && oy < floorY + 24.0) {
          const dropFade = Math.max(0.25, 1.0 - (oy - floorY) / 28.0);
          pushGlow(ox, floorY + 0.25, oz, 0, 0, 0, 6.2 * w, 2.2 * w, glowEnv * 0.68 * dropFade * fl, cr, cg, cb, 1.0);
        }
      }
    }

    // Central Loading Dock Night Work-Lights (crisp cyan terminal glow + warm amber hazard lamp)
    if (nightFactor > 0.02) {
      const dockPulse = 0.88 + 0.12 * Math.sin(t * 2.4);
      pushGlow(-1.4, -0.65, -6.2, 0, 0, 0, 3.4, 2.6, 0.34 * nightFactor * dockPulse, 0.14, 0.92, 1.0, 1.0);
      pushGlow( 1.2, -0.55, -6.5, 0, 0, 0, 2.8, 2.2, 0.28 * nightFactor * dockPulse, 0.14, 0.92, 1.0, 1.0);
      pushGlow( 0.0, -1.35, -4.8, 0, 0, 0, 6.4, 4.2, 0.22 * nightFactor, 1.0, 0.56, 0.14, 1.0);
    }

    // Skyline Aircraft Warning Beacons (crimson strobes shine dramatically at night!)
    for (let i = 0; i < beaconEmitters.length; i++) {
      const em = beaconEmitters[i];
      const [ox, oy, oz] = em.pos;
      const cycle = ((t * 0.38) + i * 0.19) % 1.0;
      let pulse = 0.04;
      if (cycle < 0.14) pulse = smoothstep(0.0, 0.05, cycle);
      else if (cycle < 0.38) pulse = 1.0 - smoothstep(0.14, 0.38, cycle);
      const sz = (em.size || 0.9) * (0.8 + 0.35 * pulse) * (1.0 + 0.35 * nightFactor);
      pushGlow(ox, oy, oz, 0, 0, 0, sz * 1.15, sz * 1.15, Math.min(1.0, (0.92 + 0.25 * nightFactor) * pulse), 1.0, 0.14, 0.10, 1.0);
      pushGlow(ox, oy, oz, 0, 0, 0, sz * (3.8 + 2.4 * nightFactor), sz * (3.8 + 2.4 * nightFactor), (0.24 + 0.22 * nightFactor) * pulse, 1.0, 0.08, 0.04, 1.0);
    }

    // Subtle floating yard ember & mist dust specks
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
        pushGlow(x, y, z, 0, 0, 0, m.size, m.size, fade * (0.58 + 0.32 * nightFactor) * gl, 1.0, 0.44, 0.12, 1.0);
      } else {
        pushGlow(x, y, z, 0, 0, 0, m.size, m.size, fade * 0.12 * (1.0 - nightFactor * 0.5), 0.78, 0.80, 0.78, 1.0);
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
    get nightEnabled() { return nightTarget; },
    setNight(v) { nightTarget = !!v; },
    get rainFactor() { return rainFactor; },
    get nightFactor() { return nightFactor; },
    get redFlicker() { return lastRedFlick; },
    get closestShipPos() { return bladeRunner.closestShipPos; },
    get simTime() { return simTime; },
    get steamCount() { return steamInstances.length; },
    get chimneyCount() { return chimneyInstances.length; },
    get cableCount() { return bladeRunner.cableCount; },
    get shipCount() { return bladeRunner.shipCount; },
    get rainCount() { return bladeRunner.rainCount; },
    get maxGlow() { return maxGlow; },
  };
}
