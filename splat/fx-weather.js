// Clean Weather & Wet Surface FX Module for Cyber-Dock 360°
// ZERO Spark SplatMesh re-sorting (locked 60 FPS!).
// Features:
//  - Smooth cool overcast wet-weather atmosphere grade
//  - Terrain-hugging wet concrete darkening + mirror-reflective puddles with 3-layer expanding
//    concentric raindrop ripples, world-aligned 360° env reflections, and live neon/spark reflections
//  - 11 raycast-verified 3D wind-swaying hanging power cables & dangling broken wires
//  - Depth-occluded infinite 3D wind-tilted rain streaks + concrete splashes + viaduct pipe drips

import * as THREE from "three";

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function loadRawTexture(loader, url, onLoad, { wrapRepeat = false } = {}) {
  const cfg = (t) => {
    t.flipY = false;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.wrapS = wrapRepeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    if (onLoad) onLoad(t);
  };
  const tex = loader.load(url, cfg);
  tex.flipY = false;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = wrapRepeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

// ============================================================================
// 1. SMOOTH OVERCAST WET-WEATHER MULTIPLY GRADE (ZERO SKY PATCHES!)
// ============================================================================
const GRADE_VERT = /* glsl */ `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const GRADE_FRAG = /* glsl */ `
  precision highp float;
  uniform float uRain;
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  varying vec2 vNdc;

  void main() {
    vec4 clip = vec4(vNdc, 1.0, 1.0);
    vec4 view = uInvProj * clip;
    vec3 dirW = normalize((uCamWorld * vec4(view.xyz / view.w, 0.0)).xyz);
    float el = clamp(dirW.y, -1.0, 1.0);

    vec3 rainGround = vec3(0.76, 0.81, 0.88);
    vec3 rainSky    = vec3(0.66, 0.73, 0.82);
    vec3 rainMul    = mix(rainGround, rainSky, smoothstep(-0.15, 0.55, el));
    vec3 tint       = mix(vec3(1.0), rainMul, uRain);
    gl_FragColor = vec4(tint, 1.0);
  }
`;

// ============================================================================
// 2. WET CONCRETE DARKENING + REFLECTIVE RIPPLING PUDDLES
// ============================================================================
const GROUND_VERT = /* glsl */ `
  uniform sampler2D uMaskTex;
  uniform float uExtent;
  uniform float uFloorY;
  uniform float uYOffset;

  varying vec3 vWorldPos;
  varying vec2 vMaskUv;

  void main() {
    vec2 xz = position.xz;
    vec2 mUv = (xz + uExtent) / (2.0 * uExtent);
    vMaskUv = mUv;
    vec4 m = texture2D(uMaskTex, clamp(mUv, vec2(0.002), vec2(0.998)));
    float localY = (uFloorY - 0.65) + m.g * 1.30 + uYOffset;
    vec3 wPos = vec3(xz.x, localY, xz.y);
    vWorldPos = wPos;
    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
  }
`;

const WET_DARKEN_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uMaskTex;
  uniform float uWet;
  varying vec2 vMaskUv;

  void main() {
    if (uWet < 0.005) discard;
    vec4 m = texture2D(uMaskTex, vMaskUv);
    float openTarmac = m.r;
    float skyOpen = m.b;
    float yard = m.a;
    float soak = yard * (0.34 + 0.66 * openTarmac * skyOpen) * uWet;
    vec3 mulCol = mix(vec3(1.0), vec3(0.46, 0.50, 0.56), soak);
    gl_FragColor = vec4(mulCol, 1.0);
  }
`;

const PUDDLE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uMaskTex;
  uniform sampler2D uEnvTex;
  uniform float uTime;
  uniform float uRain;
  uniform float uMasksLoaded;
  uniform vec3 uNeonPos[8];
  uniform vec4 uNeonCol[8];
  uniform float uRedFlicker;
  uniform vec3 uSparkFlashPos;
  uniform float uSparkFlashAmp;

  varying vec3 vWorldPos;
  varying vec2 vMaskUv;

  const float PI = 3.14159265359;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm3(vec2 p) {
    float v = 0.0, a = 0.52;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.08 + vec2(9.1, 4.7);
      a *= 0.48;
    }
    return v;
  }

  vec2 rippleLayer(vec2 uv, float t) {
    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    vec2 grad = vec2(0.0);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 rnd = hash22(cell + g);
        vec2 center = g + 0.16 + 0.68 * rnd;
        vec2 diff = f - center;
        float dist = length(diff);
        float phase = fract(t * (0.72 + 0.36 * rnd.x) + rnd.y * 7.13);
        float maxR = 0.72;
        float ringR = phase * maxR;
        float band = dist - ringR;
        float env = exp(-band * band * 88.0) * (1.0 - phase) * smoothstep(0.0, 0.08, phase) * smoothstep(maxR, 0.05, dist);
        float wave = cos(band * 44.0) * env;
        vec2 dir = diff / max(dist, 0.001);
        grad += dir * wave;
      }
    }
    return grad;
  }

  vec3 sampleEnv(vec3 dirW) {
    vec3 d = normalize(dirW);
    float az = atan(d.x, -d.z);
    float el = asin(clamp(d.y, -1.0, 1.0));
    vec2 uv = vec2(az / (2.0 * PI) + 0.5, 0.5 - el / PI);
    uv.y = clamp(uv.y, 0.01, 0.99);
    return texture2D(uEnvTex, uv).rgb;
  }

  vec3 wetNeonStreak(vec3 wPos, vec3 V, vec3 N, vec3 lightPos, vec3 lightCol, float weight, float rough) {
    vec3 L = lightPos - wPos;
    float d = length(L);
    vec3 Ln = L / max(d, 0.2);
    vec3 H = normalize(Ln + V);
    float ndh = max(0.0, dot(N, H));
    float specSharp = pow(ndh, mix(42.0, 9.0, rough));
    float specBroad = pow(ndh, mix(10.0, 3.5, rough)) * 0.30;
    float atten = 1.0 / (1.0 + d * d * 0.006);
    return lightCol * (specSharp + specBroad) * atten * weight;
  }

  void main() {
    float wet = uRain * uMasksLoaded;
    if (wet < 0.005) discard;

    vec4 m = texture2D(uMaskTex, vMaskUv);
    float flatOpen = m.r;
    float skyOpen  = m.b;
    float yard     = m.a;
    if (flatOpen * yard < 0.03) discard;

    float nBroad = fbm3(vWorldPos.xz * 0.25 + vec2(4.2, -1.7));
    float nFine  = vnoise(vWorldPos.xz * 1.45);
    float puddleNoise = nBroad * 0.76 + nFine * 0.24;
    float puddleCore = smoothstep(0.28, 0.50, puddleNoise * (0.62 + 0.50 * skyOpen)) * smoothstep(0.14, 0.58, flatOpen);
    float dampSheen  = smoothstep(0.08, 0.42, flatOpen) * (0.45 + 0.20 * nFine);
    float waterCov   = clamp(max(puddleCore, dampSheen) * yard, 0.0, 1.0);
    if (waterCov < 0.01) discard;

    vec3 toCam = cameraPosition - vWorldPos;
    float camDist = length(toCam);
    vec3 V = toCam / max(camDist, 0.01);
    float rippleFade = smoothstep(26.0, 3.5, camDist) * uRain * (0.35 + 0.65 * puddleCore);

    vec2 rGrad = vec2(0.0);
    if (rippleFade > 0.01) {
      rGrad += rippleLayer(vWorldPos.xz * 1.15, uTime * 1.05);
      rGrad += rippleLayer(vWorldPos.xz * 1.72 + vec2(17.3, -9.1), uTime * 1.28 + 3.1) * 0.72;
      rGrad += vec2(
        sin(vWorldPos.x * 7.5 + vWorldPos.z * 4.2 + uTime * 3.8),
        cos(vWorldPos.x * 4.8 - vWorldPos.z * 8.1 + uTime * 3.3)
      ) * 0.05;
    }

    vec2 roughGrad = vec2(vnoise(vWorldPos.xz * 4.2) - 0.5, vnoise(vWorldPos.xz * 4.2 + 11.7) - 0.5) * (1.0 - puddleCore) * 0.18;
    vec2 totalGrad = rGrad * (0.21 * rippleFade) + roughGrad;
    vec3 N = normalize(vec3(totalGrad.x, 1.0, totalGrad.y));

    vec3 R = reflect(-V, N);
    R.y = max(0.012, R.y);
    vec3 envCol = sampleEnv(R) * 1.10;

    float ringGlint = clamp(length(rGrad) * 0.62, 0.0, 0.75) * rippleFade;
    envCol += vec3(0.62, 0.72, 0.80) * ringGlint * 0.50;

    float rough = 1.0 - puddleCore * 0.86;
    for (int i = 0; i < 8; i++) {
      float w = uNeonCol[i].w;
      if (w > 0.01) {
        float fl = (i == 0) ? uRedFlicker : (0.90 + 0.10 * sin(uTime * (2.5 + float(i) * 1.1) + float(i) * 3.7));
        envCol += wetNeonStreak(vWorldPos, V, N, uNeonPos[i], uNeonCol[i].rgb, w * 1.25 * fl, rough);
      }
    }
    if (uSparkFlashAmp > 0.01) {
      envCol += wetNeonStreak(vWorldPos, V, N, uSparkFlashPos, vec3(0.55, 0.88, 1.0), 5.5 * uSparkFlashAmp, rough);
    }

    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.14 + 0.86 * pow(1.0 - ndv, 3.0);
    float alpha = clamp(waterCov * mix(0.34, 0.90, fresnel) * wet, 0.0, 0.88);
    gl_FragColor = vec4(envCol, alpha);
  }
`;

// ============================================================================
// 3. 3D WIND-SWAYING HANGING POWER CABLES & DANGLING WIRES
// ============================================================================
const CABLE_VERT = /* glsl */ `
  attribute vec3 aPointA;
  attribute vec3 aPointB;
  attribute vec4 aCableParams;

  uniform float uTime;
  uniform float uWindBoost;

  varying float vSide;
  varying vec3 vWorldPos;

  void main() {
    float s = position.x;
    vSide = position.y;

    float isDangle = step(500.0, aCableParams.w);
    float seed = mod(aCableParams.w, 500.0);
    float sag = aCableParams.x;
    float swayAmp = aCableParams.y * uWindBoost;
    float radius = aCableParams.z;

    vec3 baseP = mix(aPointA, aPointB, s);
    vec3 chord = aPointB - aPointA;
    vec3 perp = normalize(vec3(-chord.z, 0.0, chord.x) + vec3(0.0001, 0.0, 0.0));

    float sagProfile = mix(4.0 * s * (1.0 - s), s * s, isDangle);
    float gust1 = sin(uTime * (1.65 + 0.35 * fract(seed * 0.37)) + seed * 3.1 + s * 2.2);
    float gust2 = cos(uTime * (3.10 + 0.60 * fract(seed * 0.71)) + seed * 1.7 - s * 3.8) * 0.38;
    float sway = (gust1 + gust2) * swayAmp * sagProfile;

    vec3 center = baseP + vec3(0.0, -sag * (1.0 - isDangle) * sagProfile + abs(sway) * 0.14, 0.0) + perp * sway;

    float s2 = min(1.0, s + 0.04);
    float sp2 = mix(4.0 * s2 * (1.0 - s2), s2 * s2, isDangle);
    vec3 c2 = mix(aPointA, aPointB, s2) + vec3(0.0, -sag * (1.0 - isDangle) * sp2, 0.0) + perp * (gust1 * swayAmp * sp2);
    vec3 tang = normalize(c2 - center + vec3(0.0, -0.001, 0.0));
    vec3 toCam = normalize(cameraPosition - center);
    vec3 side = normalize(cross(tang, toCam) + vec3(0.0001, 0.0, 0.0));

    float camD = length(cameraPosition - center);
    float effR = max(radius, camD * 0.0018);
    vec3 wPos = center + side * (position.y * effR);
    vWorldPos = wPos;
    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
  }
`;

const CABLE_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uRain;
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;
  uniform vec3 uCyanNeonPos;
  varying float vSide;
  varying vec3 vWorldPos;

  void main() {
    float edge = 1.0 - abs(vSide);
    float alpha = smoothstep(0.0, 0.38, edge);
    if (alpha < 0.02) discard;

    vec3 baseCol = vec3(0.07, 0.075, 0.08);
    float wetGlint = smoothstep(0.22, 0.85, vSide) * (0.20 + 0.50 * uRain);
    vec3 col = baseCol + vec3(0.58, 0.66, 0.72) * wetGlint;

    float dnR = length(vWorldPos - uRedNeonPos);
    float redHit = smoothstep(12.0, 2.0, dnR) * uRedFlicker * 0.38;
    col += vec3(1.0, 0.20, 0.22) * redHit * (0.25 + 0.45 * wetGlint);

    float dnC = length(vWorldPos - uCyanNeonPos);
    float cyanHit = smoothstep(16.0, 3.0, dnC) * 0.25;
    col += vec3(0.18, 0.90, 1.0) * cyanHit * (0.20 + 0.40 * wetGlint);

    gl_FragColor = vec4(col, alpha * 0.94);
  }
`;

// ============================================================================
// 4. CAMERA-WRAPPED 3D WIND-TILTED RAIN STREAKS
// ============================================================================
const RAIN_VERT = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aMeta;

  uniform float uTime;
  uniform vec3 uBoxSize;
  uniform vec3 uWindVel;
  uniform float uRain;
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;
  uniform vec3 uCyanNeonPos;

  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vUv = uv;
    vec3 fallVel = vec3(uWindVel.x, -aMeta.x, uWindVel.z);
    vec3 rawPos = aOffset * uBoxSize + fallVel * uTime;
    vec3 rel = mod(rawPos - cameraPosition + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
    vec3 wCenter = cameraPosition + rel;

    float dCam = length(rel);
    float nearFade = smoothstep(1.1, 2.6, dCam);
    float farFade  = smoothstep(uBoxSize.x * 0.48, uBoxSize.x * 0.25, dCam);
    float floorFade = smoothstep(-3.2, -2.5, wCenter.y);

    vec3 fwd = normalize(fallVel);
    vec3 toCam = normalize(cameraPosition - wCenter);
    vec3 side = cross(fwd, toCam);
    float sl = length(side);
    side = sl > 0.001 ? side / sl : vec3(1.0, 0.0, 0.0);

    vec3 wPos = wCenter + side * (position.x * aMeta.z) + fwd * (position.y * aMeta.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);

    vec3 baseCol = vec3(0.76, 0.82, 0.88);
    float redHit  = smoothstep(11.0, 2.0, length(wCenter - uRedNeonPos)) * uRedFlicker;
    float cyanHit = smoothstep(15.0, 3.0, length(wCenter - uCyanNeonPos));
    baseCol += vec3(1.0, 0.22, 0.26) * redHit * 0.72;
    baseCol += vec3(0.18, 0.90, 1.0) * cyanHit * 0.52;

    vColor = baseCol;
    vAlpha = aMeta.w * uRain * nearFade * farFade * floorFade * (1.0 + 0.55 * (redHit + cyanHit));
  }
`;

const RAIN_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha < 0.005) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float coreX = exp(-p.x * p.x * 9.5);
    float taperY = smoothstep(-1.0, 0.35, p.y) * smoothstep(1.0, 0.15, p.y);
    float a = coreX * taperY * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

export function createWeatherFX(fxConfig, { isMobile = false, baseDir = null } = {}) {
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.044;
  const extent = Number.isFinite(fxConfig?.puddle_extent) ? fxConfig.puddle_extent : 24.0;
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const cablesCfg = Array.isArray(fxConfig?.cables) ? fxConfig.cables : [];
  const dripsCfg = Array.isArray(fxConfig?.drips) ? fxConfig.drips : [];
  const neonLightsCfg = Array.isArray(fxConfig?.neon_lights) ? fxConfig.neon_lights : [];
  const resolvedBase = baseDir || (typeof location !== "undefined" ? new URL("./models/", location.href).href : "http://localhost/models/");

  const findPos = (id, fallback) => {
    const e = emitters.find((x) => x.id === id);
    return new THREE.Vector3(...(e ? e.pos : fallback));
  };
  const redNeonPos  = findPos("neon_right_red", [12.038, 2.513, 3.817]);
  const cyanNeonPos = findPos("neon_left_cyan", [-15.82, 19.404, 10.042]);

  const uNeonPosArr = [];
  const uNeonColArr = [];
  for (let i = 0; i < 8; i++) {
    const src = neonLightsCfg[i];
    if (src) {
      uNeonPosArr.push(new THREE.Vector3(...src.pos));
      uNeonColArr.push(new THREE.Vector4(src.color[0], src.color[1], src.color[2], src.weight ?? 1.0));
    } else {
      uNeonPosArr.push(new THREE.Vector3(0, 10, 0));
      uNeonColArr.push(new THREE.Vector4(0, 0, 0, 0));
    }
  }

  const root = new THREE.Group();

  const hasLoader = typeof Image !== "undefined" && typeof THREE.TextureLoader === "function";
  const loader = hasLoader ? new THREE.TextureLoader() : null;
  const dummyTex = new THREE.DataTexture(new Uint8Array([0, 128, 255, 0]), 1, 1);
  dummyTex.needsUpdate = true;

  let loadedCount = 0;
  let assetsReady = false;
  let assetsFade = 0;
  const onAsset = () => { if (++loadedCount >= 2) assetsReady = true; };

  const maskTex = loader ? loadRawTexture(loader, new URL("cyber_dock_rain_mask.webp?v=1", resolvedBase).href, onAsset) : dummyTex;
  const envTex  = loader ? loadRawTexture(loader, new URL("cyber_dock_env.webp?v=1", resolvedBase).href, onAsset, { wrapRepeat: true }) : dummyTex;

  // --- A. Overcast Wet Multiply Grade (renderOrder 3) ---
  const gradeUniforms = {
    uRain:     { value: 0 },
    uInvProj:  { value: new THREE.Matrix4() },
    uCamWorld: { value: new THREE.Matrix4() },
  };
  const gradeMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      vertexShader: GRADE_VERT,
      fragmentShader: GRADE_FRAG,
      uniforms: gradeUniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.ZeroFactor,
    })
  );
  gradeMesh.renderOrder = 3;
  gradeMesh.frustumCulled = false;
  gradeMesh.visible = false;
  root.add(gradeMesh);

  // --- B. Wet Concrete Darkening + Mirror Rippling Puddles (renderOrder 4 & 5) ---
  const groundSegs = isMobile ? 56 : 84;
  const groundGeo = new THREE.PlaneGeometry(extent * 2, extent * 2, groundSegs, groundSegs);
  groundGeo.rotateX(-Math.PI / 2);

  const wetDarkenUniforms = {
    uMaskTex: { value: maskTex },
    uExtent:  { value: extent },
    uFloorY:  { value: floorY },
    uYOffset: { value: 0.015 },
    uWet:     { value: 0 },
  };
  const wetDarkenMesh = new THREE.Mesh(
    groundGeo,
    new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT,
      fragmentShader: WET_DARKEN_FRAG,
      uniforms: wetDarkenUniforms,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.ZeroFactor,
      side: THREE.DoubleSide,
    })
  );
  wetDarkenMesh.renderOrder = 4;
  wetDarkenMesh.frustumCulled = false;
  wetDarkenMesh.visible = false;
  root.add(wetDarkenMesh);

  const puddleUniforms = {
    uMaskTex:       { value: maskTex },
    uEnvTex:        { value: envTex },
    uExtent:        { value: extent },
    uFloorY:        { value: floorY },
    uYOffset:       { value: 0.035 },
    uTime:          { value: 0 },
    uRain:          { value: 0 },
    uMasksLoaded:   { value: 0 },
    uNeonPos:       { value: uNeonPosArr },
    uNeonCol:       { value: uNeonColArr },
    uRedFlicker:    { value: 1.0 },
    uSparkFlashPos: { value: new THREE.Vector3(10, 2, 5) },
    uSparkFlashAmp: { value: 0.0 },
  };
  const puddleMesh = new THREE.Mesh(
    groundGeo,
    new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT,
      fragmentShader: PUDDLE_FRAG,
      uniforms: puddleUniforms,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  puddleMesh.renderOrder = 5;
  puddleMesh.frustumCulled = false;
  puddleMesh.visible = false;
  root.add(puddleMesh);

  // --- C. 11 Wind-Swaying Hanging Power Cables (renderOrder 9) ---
  const segs = 22;
  const cableStripGeo = new THREE.PlaneGeometry(1, 2, segs, 1);
  cableStripGeo.translate(0.5, 0, 0);
  const cableInstGeo = new THREE.InstancedBufferGeometry();
  cableInstGeo.index = cableStripGeo.index;
  cableInstGeo.attributes.position = cableStripGeo.attributes.position;

  const nCables = Math.max(1, cablesCfg.length);
  const cA = new Float32Array(nCables * 3);
  const cB = new Float32Array(nCables * 3);
  const cP = new Float32Array(nCables * 4);
  for (let i = 0; i < cablesCfg.length; i++) {
    const c = cablesCfg[i];
    cA[i * 3] = c.a[0]; cA[i * 3 + 1] = c.a[1]; cA[i * 3 + 2] = c.a[2];
    cB[i * 3] = c.b[0]; cB[i * 3 + 1] = c.b[1]; cB[i * 3 + 2] = c.b[2];
    cP[i * 4]     = c.sag ?? 1.5;
    cP[i * 4 + 1] = c.sway ?? 0.35;
    cP[i * 4 + 2] = c.radius ?? 0.03;
    cP[i * 4 + 3] = (i * 17.3 + 1.9) + (c.dangle ? 1000.0 : 0.0);
  }
  cableInstGeo.setAttribute("aPointA", new THREE.InstancedBufferAttribute(cA, 3));
  cableInstGeo.setAttribute("aPointB", new THREE.InstancedBufferAttribute(cB, 3));
  cableInstGeo.setAttribute("aCableParams", new THREE.InstancedBufferAttribute(cP, 4));
  cableInstGeo.instanceCount = cablesCfg.length;

  const cableUniforms = {
    uTime:        { value: 0 },
    uWindBoost:   { value: 0.45 },
    uRain:        { value: 0 },
    uRedNeonPos:  { value: redNeonPos },
    uRedFlicker:  { value: 1.0 },
    uCyanNeonPos: { value: cyanNeonPos },
  };
  const cableMesh = new THREE.Mesh(
    cableInstGeo,
    new THREE.ShaderMaterial({
      vertexShader: CABLE_VERT,
      fragmentShader: CABLE_FRAG,
      uniforms: cableUniforms,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  cableMesh.renderOrder = 9;
  cableMesh.frustumCulled = false;
  cableMesh.visible = false;
  root.add(cableMesh);

  // --- D. Camera-Wrapped 3D Rain Streaks (renderOrder 10) ---
  const rainCount = isMobile ? 480 : 880;
  const rainPlane = new THREE.PlaneGeometry(2, 2);
  const rainGeo = new THREE.InstancedBufferGeometry();
  rainGeo.index = rainPlane.index;
  rainGeo.attributes.position = rainPlane.attributes.position;
  rainGeo.attributes.uv = rainPlane.attributes.uv;

  const rOff = new Float32Array(rainCount * 3);
  const rMet = new Float32Array(rainCount * 4);
  for (let i = 0; i < rainCount; i++) {
    const s = i * 3.17 + 11.4;
    rOff[i * 3]     = hash1(s);
    rOff[i * 3 + 1] = hash1(s + 1.3);
    rOff[i * 3 + 2] = hash1(s + 2.7);
    rMet[i * 4]     = 14.0 + hash1(s + 4.1) * 8.0;
    rMet[i * 4 + 1] = 0.28 + hash1(s + 5.9) * 0.34;
    rMet[i * 4 + 2] = 0.008 + hash1(s + 7.3) * 0.009;
    rMet[i * 4 + 3] = 0.20 + hash1(s + 9.1) * 0.28;
  }
  rainGeo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(rOff, 3));
  rainGeo.setAttribute("aMeta", new THREE.InstancedBufferAttribute(rMet, 4));
  rainGeo.instanceCount = rainCount;

  const rainUniforms = {
    uTime:        { value: 0 },
    uBoxSize:     { value: new THREE.Vector3(24.0, 18.0, 24.0) },
    uWindVel:     { value: new THREE.Vector3(1.85, 0.0, 1.35) },
    uRain:        { value: 0 },
    uRedNeonPos:  { value: redNeonPos },
    uRedFlicker:  { value: 1.0 },
    uCyanNeonPos: { value: cyanNeonPos },
  };
  const rainMesh = new THREE.Mesh(
    rainGeo,
    new THREE.ShaderMaterial({
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      uniforms: rainUniforms,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  rainMesh.renderOrder = 10;
  rainMesh.frustumCulled = false;
  rainMesh.visible = false;
  root.add(rainMesh);

  // --- E. Viaduct Overhead Pipe Drips + Concrete Micro-Splashes ---
  const dripParticles = dripsCfg.map((d, i) => ({
    origin: d.pos,
    phase: hash1(i * 19.7 + 2.3),
    period: 1.45 + hash1(i * 31.1) * 1.35,
  }));
  const splashCount = isMobile ? 55 : 95;
  const splashes = [];
  for (let i = 0; i < splashCount; i++) {
    const s = i * 13.7 + 5.1;
    const ang = hash1(s) * Math.PI * 2;
    const rad = 2.4 + Math.sqrt(hash1(s + 2.1)) * 13.5;
    splashes.push({
      x: Math.sin(ang) * rad,
      z: -Math.cos(ang) * rad,
      phase: hash1(s + 4.3),
      period: 0.42 + hash1(s + 6.7) * 0.55,
    });
  }

  let sparkFlashAmp = 0;
  const sparkFlashPos = new THREE.Vector3(10, 2, 5);

  function notifySparkFlash(pos, intensity = 1.0) {
    sparkFlashPos.set(pos[0], pos[1], pos[2]);
    sparkFlashAmp = Math.max(sparkFlashAmp, Math.min(1.5, intensity));
  }

  function update(dt, t, camera, { rain, redFlicker, pushGlow }) {
    if (assetsReady && assetsFade < 1.0) assetsFade = Math.min(1.0, assetsFade + dt * 2.5);
    sparkFlashAmp = Math.max(0, sparkFlashAmp - dt * 4.5);

    const gradeVis = rain > 0.005;
    gradeMesh.visible = gradeVis;
    if (gradeVis && camera) {
      camera.updateMatrixWorld();
      gradeUniforms.uRain.value = rain;
      gradeUniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      gradeUniforms.uCamWorld.value.copy(camera.matrixWorld);
    }

    const wetVis = rain > 0.005 && assetsFade > 0.005;
    wetDarkenMesh.visible = wetVis;
    puddleMesh.visible = wetVis;
    if (wetVis) {
      wetDarkenUniforms.uWet.value = rain * assetsFade;
      puddleUniforms.uTime.value = t;
      puddleUniforms.uRain.value = rain;
      puddleUniforms.uMasksLoaded.value = assetsFade;
      puddleUniforms.uRedFlicker.value = redFlicker;
      puddleUniforms.uSparkFlashPos.value.copy(sparkFlashPos);
      puddleUniforms.uSparkFlashAmp.value = sparkFlashAmp;
    }

    const cableVis = rain > 0.02 && cablesCfg.length > 0;
    cableMesh.visible = cableVis;
    if (cableVis) {
      cableUniforms.uTime.value = t;
      cableUniforms.uWindBoost.value = 0.55 + 0.85 * rain;
      cableUniforms.uRain.value = rain;
      cableUniforms.uRedFlicker.value = redFlicker;
    }

    rainMesh.visible = rain > 0.01;
    if (rainMesh.visible) {
      rainUniforms.uTime.value = t;
      rainUniforms.uRain.value = rain;
      rainUniforms.uRedFlicker.value = redFlicker;
    }

    if (rain > 0.02 && pushGlow) {
      for (let i = 0; i < dripParticles.length; i++) {
        const dp = dripParticles[i];
        const u = ((t / dp.period) + dp.phase) % 1.0;
        const [ox, oy, oz] = dp.origin;
        const dropT = u * 1.15;
        const y = oy - 0.5 * 9.8 * dropT * dropT;
        if (y > floorY + 0.05) {
          const vy = -9.8 * dropT;
          pushGlow(ox, y, oz, 0, vy, 0, 0.022, 0.16 + Math.abs(vy) * 0.022, 0.54 * rain, 0.75, 0.82, 0.88, 0.0);
        } else if (u < 0.85) {
          const spA = Math.max(0, 1.0 - Math.abs(floorY - y) * 1.6) * 0.48 * rain;
          pushGlow(ox, floorY + 0.06, oz, 0, 0, 0, 0.24, 0.13, spA, 0.75, 0.82, 0.88, 1.0);
        }
      }
      for (let i = 0; i < splashes.length; i++) {
        const sp = splashes[i];
        const u = ((t / sp.period) + sp.phase) % 1.0;
        if (u > 0.28) continue;
        const k = u / 0.28;
        const a = Math.sin(k * Math.PI) * 0.36 * rain;
        const sz = 0.06 + k * 0.15;
        pushGlow(sp.x, floorY + 0.04 + k * 0.05, sp.z, 0, 0, 0, sz, sz * 0.55, a, 0.75, 0.82, 0.88, 1.0);
      }
    }
  }

  return {
    root,
    update,
    notifySparkFlash,
    get cableCount() { return cablesCfg.length; },
    get rainCount() { return rainCount; },
  };
}
