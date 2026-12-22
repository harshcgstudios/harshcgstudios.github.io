// Blade Runner Rain & Night Atmosphere FX Module for Cyber-Dock 360°
// Plugs directly into fx-engine.js with ZERO Spark SplatMesh re-sorting (locked 60 FPS!).
// Layers:
//  - Night Blade Runner storm sky dome (depth-masked cleanly behind 360x180 skyscraper silhouettes)
//  - Real-time Day-for-Night & Wet Overcast multiply atmosphere relight pass
//  - Terrain-hugging 512x512 floor-masked wet concrete darkening + mirror puddle reflections
//    with 3-layer expanding concentric raindrop ripples, 360° world-aligned env reflections & live neon streaks
//  - 11 raycast-verified 3D wind-swaying hanging power cables & dangling live wires
//  - 6 distant patrolling Blade Runner Spinners & heavy cargo barges with sweeping volumetric searchlights
//  - Depth-occluded camera-wrapped 3D wind-tilted rain streaks catching crimson/cyan neon backlight,
//    plus floor raindrop micro-splashes & viaduct overhead pipe water drips

import * as THREE from "three";

const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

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
// 1. NIGHT BLADE RUNNER STORM SKY DOME (Depth-masked strictly to open sky!)
// ============================================================================
const NIGHT_SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 wPos = vec4(cameraPosition + position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wPos;
  }
`;

const NIGHT_SKY_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uNight;
  uniform float uRain;
  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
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
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.04 + vec2(7.3, 11.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float vis = max(uNight, uRain * 0.42);
    if (vis < 0.005) discard;

    vec3 d = normalize(vDir);
    float el = clamp(d.y, -0.2, 1.0);
    float az = atan(d.x, -d.z);

    // Drifting storm cloud deck projected onto sky hemisphere
    vec2 cloudUv = vec2(az * 2.1 - uTime * 0.032, pow(max(0.02, el + 0.06), 0.55) * 4.5);
    float c1 = fbm(cloudUv);
    float c2 = fbm(cloudUv * 2.1 + vec2(-uTime * 0.045, 3.4));
    float clouds = smoothstep(0.28, 0.82, c1 * 0.68 + c2 * 0.32);

    // Day Rain overcast brooding sky vs Night Blade Runner midnight neon-smog storm sky
    vec3 rainHoriz = vec3(0.46, 0.52, 0.58);
    vec3 rainZen   = vec3(0.26, 0.31, 0.37);
    vec3 rainSky   = mix(rainHoriz, rainZen, smoothstep(0.0, 0.65, el));
    rainSky = mix(rainSky, rainSky * 0.72, clouds * 0.65);

    vec3 nightHoriz = vec3(0.11, 0.16, 0.22);
    vec3 nightZen   = vec3(0.015, 0.026, 0.048);
    vec3 nightSky   = mix(nightHoriz, nightZen, smoothstep(-0.02, 0.58, el));
    // Subtle distant megacity neon smog glow along lower cloud bellies (warm orange/magenta + cyber teal)
    float horizBand = exp(-pow((el - 0.10) / 0.16, 2.0));
    float crimsonGlow = smoothstep(0.3, 1.0, sin(az - 0.8)) * horizBand;
    float tealGlow    = smoothstep(0.2, 1.0, cos(az + 1.1)) * horizBand;
    nightSky += vec3(0.16, 0.045, 0.06) * crimsonGlow * (0.45 + 0.55 * clouds);
    nightSky += vec3(0.02, 0.11, 0.14)  * tealGlow    * (0.45 + 0.55 * clouds);
    nightSky = mix(nightSky, nightSky * 0.48 + vec3(0.03, 0.05, 0.08), clouds * 0.72);

    vec3 col = mix(rainSky, nightSky, uNight);
    float alpha = mix(uRain * 0.45, 0.96, uNight) * smoothstep(-0.12, 0.06, el);
    gl_FragColor = vec4(col, alpha);
  }
`;

// ============================================================================
// 2. FULLSCREEN MULTIPLY ATMOSPHERE RELIGHT PASS (Day-for-Night & Wet Soak)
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
  uniform float uNight;
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  varying vec2 vNdc;

  void main() {
    // Reconstruct world ray direction for smooth vertical atmospheric grading
    vec4 clip = vec4(vNdc, 1.0, 1.0);
    vec4 view = uInvProj * clip;
    vec3 dirW = normalize((uCamWorld * vec4(view.xyz / view.w, 0.0)).xyz);
    float el = clamp(dirW.y, -1.0, 1.0);

    // Day Rain: cool wet overcast darkening (wet concrete & damp metal feel!)
    vec3 rainMul = mix(vec3(0.76, 0.81, 0.88), vec3(0.68, 0.75, 0.84), smoothstep(-0.2, 0.5, el));
    vec3 tint = mix(vec3(1.0), rainMul, uRain * (1.0 - uNight * 0.5));

    // Night Blade Runner: deep cinematic midnight teal-blue soak (bright FX/neons/puddles draw AFTER this!)
    vec3 nightGround = vec3(0.20, 0.25, 0.34);
    vec3 nightHoriz  = vec3(0.24, 0.29, 0.38);
    vec3 nightZenith = vec3(0.10, 0.14, 0.22);
    vec3 nightMul = mix(nightGround, nightHoriz, smoothstep(-0.45, 0.05, el));
    nightMul = mix(nightMul, nightZenith, smoothstep(0.08, 0.65, el));
    tint = mix(tint, nightMul, uNight);

    gl_FragColor = vec4(tint, 1.0);
  }
`;

// ============================================================================
// 3. WET CONCRETE DARKENING + REFLECTIVE RIPPLING PUDDLE SHADER
// ============================================================================
const GROUND_VERT = /* glsl */ `
  uniform sampler2D uMaskTex;
  uniform float uExtent;
  uniform float uFloorY;
  uniform float uYOffset;

  varying vec3 vWorldPos;
  varying vec2 vMaskUv;

  void main() {
    // Plane spans [-uExtent, +uExtent] in X and Z (created rotated into XZ)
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
    // Porous concrete absorbs water -> puddles & rain-soaked tarmac turn richly darker than sheltered dry spots
    float soak = yard * (0.28 + 0.72 * openTarmac * skyOpen) * uWet;
    vec3 mulCol = mix(vec3(1.0), vec3(0.46, 0.50, 0.56), soak);
    gl_FragColor = vec4(mulCol, 1.0);
  }
`;

const PUDDLE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uMaskTex;
  uniform sampler2D uEnvDayTex;
  uniform sampler2D uEnvNightTex;
  uniform float uTime;
  uniform float uRain;
  uniform float uNight;
  uniform float uMasksLoaded;
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;
  uniform vec3 uCyanNeonPos;
  uniform vec3 uAmberNeonPos;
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

  // Analytical multi-cell expanding concentric raindrop ripples (Sébastien Lagarde technique!)
  vec2 rippleLayer(vec2 uv, float t) {
    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    vec2 grad = vec2(0.0);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 rnd = hash22(cell + g);
        vec2 center = g + 0.18 + 0.64 * rnd;
        vec2 diff = f - center;
        float dist = length(diff);
        float phase = fract(t * (0.72 + 0.35 * rnd.x) + rnd.y * 7.13);
        float maxR = 0.68;
        float ringR = phase * maxR;
        float band = dist - ringR;
        // Sharp expanding concentric wave packet that decays smoothly as ring widens
        float env = exp(-band * band * 95.0) * (1.0 - phase) * smoothstep(0.0, 0.08, phase) * smoothstep(maxR, 0.05, dist);
        float wave = cos(band * 46.0) * env;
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
    vec3 dayC   = texture2D(uEnvDayTex, uv).rgb;
    vec3 nightC = texture2D(uEnvNightTex, uv).rgb;
    return mix(dayC, nightC, uNight);
  }

  // Analytical glossy specular pool reflection streak from a 3D neon sign onto wet concrete
  vec3 neonReflection(vec3 wPos, vec3 V, vec3 N, vec3 lightPos, vec3 lightCol, float intensity, float rough) {
    vec3 L = lightPos - wPos;
    float d = length(L);
    vec3 Ln = L / max(d, 0.1);
    vec3 H = normalize(Ln + V);
    float ndh = max(0.0, dot(N, H));
    float specPow = mix(90.0, 14.0, rough);
    float spec = pow(ndh, specPow) * (1.0 / (1.0 + d * d * 0.012));
    // Vertical streak softness (tall neon tubes stretch vertically along reflected view ray!)
    return lightCol * spec * intensity;
  }

  void main() {
    float wet = max(uRain, uNight * 0.65) * uMasksLoaded;
    if (wet < 0.005) discard;

    vec4 m = texture2D(uMaskTex, vMaskUv);
    float flatOpen = m.r;
    float skyOpen  = m.b;
    float yard     = m.a;
    if (flatOpen * yard < 0.04) discard;

    // Organic rainwater puddle pooling across the open concrete slabs!
    float nBroad = fbm3(vWorldPos.xz * 0.28 + vec2(4.2, -1.7));
    float nFine  = vnoise(vWorldPos.xz * 1.45);
    float puddleNoise = nBroad * 0.78 + nFine * 0.22;
    // Deep mirror puddles in natural lows + glossy damp concrete halos around them
    float puddleCore = smoothstep(0.36, 0.56, puddleNoise * (0.55 + 0.55 * skyOpen)) * smoothstep(0.18, 0.65, flatOpen);
    float dampSheen  = smoothstep(0.16, 0.48, puddleNoise) * smoothstep(0.10, 0.50, flatOpen) * 0.42;
    float waterCov   = clamp(max(puddleCore, dampSheen) * yard, 0.0, 1.0);
    if (waterCov < 0.01) discard;

    // 3-layer expanding concentric raindrop ripples (distance-faded so far tarmac never shimmers/aliases!)
    vec3 toCam = cameraPosition - vWorldPos;
    float camDist = length(toCam);
    vec3 V = toCam / max(camDist, 0.01);
    float rippleFade = smoothstep(24.0, 4.0, camDist) * uRain * puddleCore;

    vec2 rGrad = vec2(0.0);
    if (rippleFade > 0.01) {
      rGrad += rippleLayer(vWorldPos.xz * 1.15, uTime * 1.05);
      rGrad += rippleLayer(vWorldPos.xz * 1.72 + vec2(17.3, -9.1), uTime * 1.28 + 3.1) * 0.72;
      // Subtle wind micro-ripple shimmer
      rGrad += vec2(
        sin(vWorldPos.x * 7.5 + vWorldPos.z * 4.2 + uTime * 3.8),
        cos(vWorldPos.x * 4.8 - vWorldPos.z * 8.1 + uTime * 3.3)
      ) * 0.045;
    }

    // Damp rough asphalt micro-bump outside mirror puddle cores
    vec2 roughGrad = vec2(vnoise(vWorldPos.xz * 4.5) - 0.5, vnoise(vWorldPos.xz * 4.5 + 11.7) - 0.5) * (1.0 - puddleCore) * 0.14;
    vec2 totalGrad = rGrad * (0.19 * rippleFade) + roughGrad;
    vec3 N = normalize(vec3(totalGrad.x, 1.0, totalGrad.y));

    // Mirror reflection vector -> world-aligned 360° Cyber-Dock env map!
    vec3 R = reflect(-V, N);
    R.y = max(0.015, R.y);
    vec3 envCol = sampleEnv(R);

    // Subtle crisp bright silver-cyan highlight on expanding ripple ring crests
    float ringGlint = clamp(length(rGrad) * 0.55, 0.0, 0.65) * rippleFade;
    envCol += mix(vec3(0.55, 0.64, 0.72), vec3(0.28, 0.42, 0.56), uNight) * ringGlint * 0.42;

    // Live dynamic neon & electric spark reflections dancing in the ripples!
    float rough = 1.0 - puddleCore * 0.88;
    float neonBoost = mix(1.0, 2.35, uNight);
    envCol += neonReflection(vWorldPos, V, N, uRedNeonPos,   vec3(1.0, 0.18, 0.22), 2.8 * uRedFlicker * neonBoost, rough);
    envCol += neonReflection(vWorldPos, V, N, uCyanNeonPos,  vec3(0.18, 0.88, 1.0), 2.2 * neonBoost, rough);
    envCol += neonReflection(vWorldPos, V, N, uAmberNeonPos, vec3(1.0, 0.58, 0.16), 1.7 * neonBoost, rough);
    if (uSparkFlashAmp > 0.01) {
      envCol += neonReflection(vWorldPos, V, N, uSparkFlashPos, vec3(0.55, 0.85, 1.0), 4.5 * uSparkFlashAmp, rough);
    }

    // Physically based Schlick Fresnel: clear dark concrete straight down, liquid mirror at grazing angles!
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.06 + 0.94 * pow(1.0 - ndv, 3.6);
    float alpha = clamp(waterCov * mix(0.26, 0.92, fresnel) * wet, 0.0, 0.88);
    // Boost puddle mirror crispness slightly in Blade Runner night so neon reflections really sing!
    envCol *= mix(0.95, 1.22, uNight);

    gl_FragColor = vec4(envCol, alpha);
  }
`;

// ============================================================================
// 4. 3D WIND-SWAYING HANGING POWER CABLES & DANGLING WIRES SHADER
// ============================================================================
const CABLE_VERT = /* glsl */ `
  attribute vec3 aPointA;
  attribute vec3 aPointB;
  attribute vec4 aCableParams; // x=sag, y=swayAmp, z=radius, w=seed + (dangle ? 1000 : 0)

  uniform float uTime;
  uniform float uWindBoost;

  varying float vSide; // -1..+1 across ribbon thickness (for wet top-edge sheen)
  varying vec3 vWorldPos;

  void main() {
    // Base ribbon: position.x in [0, 1] along cable length, position.y in [-1, +1] across radius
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

    // Parabolic catenary sag (0 at anchors, peak at midpoint) OR pendulum whip for snapped dangling wires!
    float sagProfile = mix(4.0 * s * (1.0 - s), s * s, isDangle);
    float gust1 = sin(uTime * (1.65 + 0.35 * fract(seed * 0.37)) + seed * 3.1 + s * 2.2);
    float gust2 = cos(uTime * (3.10 + 0.60 * fract(seed * 0.71)) + seed * 1.7 - s * 3.8) * 0.38;
    float sway = (gust1 + gust2) * swayAmp * sagProfile;

    vec3 center = baseP + vec3(0.0, -sag * (1.0 - isDangle) * sagProfile + abs(sway) * 0.14, 0.0) + perp * sway;

    // Approximate tangent along cable to orient ribbon width cleanly toward camera
    float s2 = min(1.0, s + 0.04);
    float sp2 = mix(4.0 * s2 * (1.0 - s2), s2 * s2, isDangle);
    vec3 c2 = mix(aPointA, aPointB, s2) + vec3(0.0, -sag * (1.0 - isDangle) * sp2, 0.0) + perp * (gust1 * swayAmp * sp2);
    vec3 tang = normalize(c2 - center + vec3(0.0, -0.001, 0.0));
    vec3 toCam = normalize(cameraPosition - center);
    vec3 side = normalize(cross(tang, toCam) + vec3(0.0001, 0.0, 0.0));

    // Distance-aware minimum screen-pixel width prevents sub-pixel shimmering/flicker at distance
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
  uniform float uNight;
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;
  varying float vSide;
  varying vec3 vWorldPos;

  void main() {
    float edge = 1.0 - abs(vSide);
    float alpha = smoothstep(0.0, 0.38, edge);
    if (alpha < 0.02) discard;

    // Matte dark rubber-sheathed cable with wet top-edge specular sheen & crimson neon rim!
    vec3 baseCol = mix(vec3(0.07, 0.075, 0.08), vec3(0.02, 0.028, 0.042), uNight);
    float wetGlint = smoothstep(0.25, 0.85, vSide) * (0.15 + 0.45 * uRain);
    vec3 skySheen = mix(vec3(0.55, 0.62, 0.68), vec3(0.18, 0.32, 0.44), uNight);
    vec3 col = baseCol + skySheen * wetGlint;

    float dn = length(vWorldPos - uRedNeonPos);
    float redHit = smoothstep(10.0, 2.0, dn) * uRedFlicker * (0.3 + 0.7 * uNight);
    col += vec3(0.95, 0.18, 0.16) * redHit * (0.22 + 0.45 * wetGlint);

    gl_FragColor = vec4(col, alpha * 0.94);
  }
`;

// ============================================================================
// 5. CAMERA-WRAPPED 3D WIND-TILTED RAIN STREAKS SHADER
// ============================================================================
const RAIN_VERT = /* glsl */ `
  attribute vec3 aOffset;   // normalized [0,1]^3 tile coords inside moving camera box
  attribute vec4 aMeta;     // x=speed, y=length, z=width, w=alphaScale

  uniform float uTime;
  uniform vec3 uBoxSize;    // (26.0, 20.0, 26.0)
  uniform vec3 uWindVel;    // gentle clockwise/diagonal storm wind drift
  uniform float uRain;
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;
  uniform vec3 uCyanNeonPos;
  uniform float uNight;

  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vUv = uv;
    // Infinite camera-centered wrapping volume -> zero CPU cost wherever you walk!
    vec3 fallVel = vec3(uWindVel.x, -aMeta.x, uWindVel.z);
    vec3 rawPos = aOffset * uBoxSize + fallVel * uTime;
    vec3 rel = mod(rawPos - cameraPosition + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
    vec3 wCenter = cameraPosition + rel;

    // Fade streaks very close to lens (< 1.4m) and near box boundary (> 11.5m)
    float dCam = length(rel);
    float nearFade = smoothstep(1.1, 2.6, dCam);
    float farFade  = smoothstep(uBoxSize.x * 0.48, uBoxSize.x * 0.25, dCam);
    // Keep rain strictly above yard floor (-3.04m)
    float floorFade = smoothstep(-3.2, -2.5, wCenter.y);

    // Velocity-aligned billboard streak
    vec3 fwd = normalize(fallVel);
    vec3 toCam = normalize(cameraPosition - wCenter);
    vec3 side = cross(fwd, toCam);
    float sl = length(side);
    side = sl > 0.001 ? side / sl : vec3(1.0, 0.0, 0.0);

    vec3 wPos = wCenter + side * (position.x * aMeta.z) + fwd * (position.y * aMeta.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);

    // Base silvery-blue rain streak catches glowing crimson & cyan backlight near neon signs!
    vec3 baseCol = mix(vec3(0.76, 0.82, 0.88), vec3(0.36, 0.52, 0.68), uNight);
    float redHit  = smoothstep(10.5, 2.2, length(wCenter - uRedNeonPos)) * uRedFlicker;
    float cyanHit = smoothstep(14.0, 3.0, length(wCenter - uCyanNeonPos));
    baseCol += vec3(1.0, 0.22, 0.24) * redHit  * mix(0.65, 1.35, uNight);
    baseCol += vec3(0.18, 0.88, 1.0) * cyanHit * mix(0.45, 1.05, uNight);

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
    // Soft tapered motion-blurred raindrop filament (brighter near bottom head, trailing tail above)
    float coreX = exp(-p.x * p.x * 9.5);
    float taperY = smoothstep(-1.0, 0.35, p.y) * smoothstep(1.0, 0.15, p.y);
    float a = coreX * taperY * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

// ============================================================================
// 6. VOLUMETRIC SPINNER SEARCHLIGHT CONE SHADER
// ============================================================================
const BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const BEAM_FRAG = /* glsl */ `
  precision mediump float;
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;

  void main() {
    if (uIntensity < 0.005) discard;
    // Soft volumetric edge falloff (fades cleanly at silhouette edges -> ZERO hard cone border!)
    float fresnel = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.75);
    // vUv.y = 1 at apex (ship nose), 0 at wide open bottom
    float lenFade = smoothstep(0.0, 0.55, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
    // Subtle drifting rainy mist turbulence inside searchlight beam
    float mist = 0.82 + 0.18 * sin(vUv.y * 18.0 - uTime * 4.5 + vUv.x * 12.56);
    float a = fresnel * lenFade * mist * uIntensity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor * a, a);
  }
`;

// ============================================================================
// BUILD SLEEK BRUTALIST BLADE RUNNER SPINNER & CARGO BARGE HULLS (Zero GLBs!)
// ============================================================================
function buildSpinnerMesh(isHeavyBarge, beamColorHex) {
  const grp = new THREE.Group();
  const hullMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x090d14),
    transparent: true,
    opacity: 0.92,
    depthTest: true,
    depthWrite: false,
  });

  // Low-profile wedged Blade Runner Spinner / heavy atmospheric freighter body
  const sx = isHeavyBarge ? 1.55 : 0.72;
  const sy = isHeavyBarge ? 0.52 : 0.24;
  const sz = isHeavyBarge ? 3.80 : 1.85;
  const body = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), hullMat);
  grp.add(body);

  // Twin side VTOL thruster nacelles
  const nacGeo = new THREE.BoxGeometry(sx * 0.36, sy * 0.78, sz * 0.64);
  const nacL = new THREE.Mesh(nacGeo, hullMat);
  nacL.position.set(-sx * 0.64, -sy * 0.10, sz * 0.06);
  const nacR = new THREE.Mesh(nacGeo, hullMat);
  nacR.position.set( sx * 0.64, -sy * 0.10, sz * 0.06);
  grp.add(nacL, nacR);

  // Volumetric searchlight cone pointing downward & slightly forward through rainy fog
  const beamLen = isHeavyBarge ? 22.0 : 14.5;
  const beamRad = isHeavyBarge ? 4.2 : 2.3;
  const coneGeo = new THREE.ConeGeometry(beamRad, beamLen, 20, 1, true);
  // Shift apex to origin (0,0,0), opening downward along -Y
  coneGeo.translate(0, -beamLen * 0.5, 0);
  const beamUniforms = {
    uColor: { value: new THREE.Color(beamColorHex) },
    uIntensity: { value: 0.0 },
    uTime: { value: 0.0 },
  };
  const beamMat = new THREE.ShaderMaterial({
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    uniforms: beamUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(coneGeo, beamMat);
  beam.position.set(0, -sy * 0.45, -sz * 0.32);
  beam.rotation.x = -0.34; // angled slightly forward
  grp.add(beam);

  grp.traverse((obj) => {
    if (obj.isMesh) {
      obj.renderOrder = 7;
      obj.frustumCulled = false;
    }
  });

  return { group: grp, hullMat, beam, beamUniforms, sx, sy, sz, isHeavyBarge };
}

export function createBladeRunnerFX(fxConfig, { isMobile = false, baseDir = null } = {}) {
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.044;
  const extent = Number.isFinite(fxConfig?.puddle_extent) ? fxConfig.puddle_extent : 24.0;
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const cablesCfg = Array.isArray(fxConfig?.cables) ? fxConfig.cables : [];
  const dripsCfg = Array.isArray(fxConfig?.drips) ? fxConfig.drips : [];
  const resolvedBase = baseDir || (typeof location !== "undefined" ? new URL("./models/", location.href).href : "http://localhost/models/");

  const findPos = (id, fallback) => {
    const e = emitters.find((x) => x.id === id);
    return new THREE.Vector3(...(e ? e.pos : fallback));
  };
  const redNeonPos   = findPos("neon_right_red",  [12.038, 2.513, 3.817]);
  const cyanNeonPos  = findPos("neon_left_cyan",  [-15.82, 19.404, 10.042]);
  const amberNeonPos = findPos("neon_left_amber", [-30.407, 17.926, -14.564]);

  const root = new THREE.Group();

  // Load baked puddle/height mask + world-aligned day/night reflection maps
  const hasLoader = typeof Image !== "undefined" && typeof THREE.TextureLoader === "function";
  const loader = hasLoader ? new THREE.TextureLoader() : null;
  const dummyTex = new THREE.DataTexture(new Uint8Array([0, 128, 255, 0]), 1, 1);
  dummyTex.needsUpdate = true;

  let loadedCount = 0;
  let assetsReady = false;
  let assetsFade = 0;
  const onAsset = () => { if (++loadedCount >= 3) assetsReady = true; };

  const maskTex     = loader ? loadRawTexture(loader, new URL("cyber_dock_rain_mask.webp?v=1", resolvedBase).href, onAsset) : dummyTex;
  const envDayTex   = loader ? loadRawTexture(loader, new URL("cyber_dock_env.webp?v=1", resolvedBase).href, onAsset, { wrapRepeat: true }) : dummyTex;
  const envNightTex = loader ? loadRawTexture(loader, new URL("cyber_dock_env_night.webp?v=1", resolvedBase).href, onAsset, { wrapRepeat: true }) : dummyTex;

  // --- A. Night Storm Sky Dome (renderOrder 2 — depth-masked strictly behind skyscrapers!) ---
  const nightSkyUniforms = {
    uTime:  { value: 0 },
    uNight: { value: 0 },
    uRain:  { value: 0 },
  };
  const nightSkyMesh = new THREE.Mesh(
    new THREE.SphereGeometry(260, 42, 22),
    new THREE.ShaderMaterial({
      vertexShader: NIGHT_SKY_VERT,
      fragmentShader: NIGHT_SKY_FRAG,
      uniforms: nightSkyUniforms,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.BackSide,
    })
  );
  nightSkyMesh.renderOrder = 2;
  nightSkyMesh.frustumCulled = false;
  nightSkyMesh.visible = false;
  root.add(nightSkyMesh);

  // --- B. Fullscreen Multiply Atmosphere Relight Pass (renderOrder 3 — before glowing FX!) ---
  const gradeUniforms = {
    uRain:     { value: 0 },
    uNight:    { value: 0 },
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

  // --- C. Terrain-Hugging Wet Concrete Darken + Mirror Puddle Reflection Meshes (renderOrder 4 & 5) ---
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
    uEnvDayTex:     { value: envDayTex },
    uEnvNightTex:   { value: envNightTex },
    uExtent:        { value: extent },
    uFloorY:        { value: floorY },
    uYOffset:       { value: 0.035 },
    uTime:          { value: 0 },
    uRain:          { value: 0 },
    uNight:         { value: 0 },
    uMasksLoaded:   { value: 0 },
    uRedNeonPos:    { value: redNeonPos },
    uRedFlicker:    { value: 1.0 },
    uCyanNeonPos:   { value: cyanNeonPos },
    uAmberNeonPos:  { value: amberNeonPos },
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

  // --- D. 11 Raycast-Verified Wind-Swaying Hanging Power Cables (renderOrder 9) ---
  const segs = 22;
  const cableStripGeo = new THREE.PlaneGeometry(1, 2, segs, 1);
  cableStripGeo.translate(0.5, 0, 0); // x in [0, 1], y in [-1, +1]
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
    uTime:       { value: 0 },
    uWindBoost:  { value: 0.45 },
    uRain:       { value: 0 },
    uNight:      { value: 0 },
    uRedNeonPos: { value: redNeonPos },
    uRedFlicker: { value: 1.0 },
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

  // --- E. 6 Patrolling Blade Runner Spinners & Heavy Off-World Cargo Barges (renderOrder 7) ---
  const shipSpecs = [
    // Hero Police Spinner patrolling wide elliptical skyline loop with sweeping cyan-white searchlight!
    { rX: 34, rZ: 30, yBase: 19.5, yBob: 2.2, spd: 0.095,  phase: 0.4, heavy: false, beamCol: 0x9de8ff, hasBeam: true,  sweepSpd: 0.72 },
    // Second Spinner weaving lower between far towers with warm amber-gold searchlight!
    { rX: 44, rZ: 38, yBase: 25.0, yBob: 3.1, spd: -0.072, phase: 2.3, heavy: false, beamCol: 0xffc67a, hasBeam: true,  sweepSpd: 0.58 },
    // Slow brooding heavy Off-World atmospheric cargo barge gliding high overhead with wide pale searchlight!
    { rX: 50, rZ: 46, yBase: 35.0, yBob: 1.4, spd: 0.042,  phase: 4.1, heavy: true,  beamCol: 0xbfe2ff, hasBeam: true,  sweepSpd: 0.32 },
    // Fast distant high-altitude skyline traffic cruisers (subtle glowing lights cutting through the rain fog!)
    { rX: 58, rZ: 54, yBase: 28.0, yBob: 2.0, spd: 0.135,  phase: 1.1, heavy: false, beamCol: 0x8ad8ff, hasBeam: false, sweepSpd: 0.5 },
    { rX: 62, rZ: 48, yBase: 39.0, yBob: 1.8, spd: -0.115, phase: 5.2, heavy: false, beamCol: 0xffa080, hasBeam: false, sweepSpd: 0.5 },
    { rX: 38, rZ: 42, yBase: 31.5, yBob: 2.5, spd: 0.082,  phase: 3.4, heavy: false, beamCol: 0x9ae6ff, hasBeam: false, sweepSpd: 0.5 },
  ];
  const shipsGroup = new THREE.Group();
  const ships = shipSpecs.map((sp, i) => {
    const built = buildSpinnerMesh(sp.heavy, sp.beamCol);
    shipsGroup.add(built.group);
    return { ...sp, ...built, idx: i, worldPos: new THREE.Vector3(), fwd: new THREE.Vector3() };
  });
  shipsGroup.visible = false;
  root.add(shipsGroup);

  // --- F. Infinite Camera-Wrapped 3D Wind-Tilted Rain Streaks (renderOrder 10) ---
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
    rMet[i * 4]     = 14.0 + hash1(s + 4.1) * 8.0;     // fall speed m/s
    rMet[i * 4 + 1] = 0.28 + hash1(s + 5.9) * 0.34;    // streak length m
    rMet[i * 4 + 2] = 0.008 + hash1(s + 7.3) * 0.009;  // thin crisp streak width m
    rMet[i * 4 + 3] = 0.20 + hash1(s + 9.1) * 0.28;    // delicate subtle opacity
  }
  rainGeo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(rOff, 3));
  rainGeo.setAttribute("aMeta", new THREE.InstancedBufferAttribute(rMet, 4));
  rainGeo.instanceCount = rainCount;

  const rainUniforms = {
    uTime:        { value: 0 },
    uBoxSize:     { value: new THREE.Vector3(24.0, 18.0, 24.0) },
    uWindVel:     { value: new THREE.Vector3(1.85, 0.0, 1.35) },
    uRain:        { value: 0 },
    uNight:       { value: 0 },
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

  // --- G. Viaduct Overhead Pipe Drips + Concrete Micro-Splash Particles (fed into shared additive pass!) ---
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
  const closestShipPos = new THREE.Vector3(34, 20, 0);

  function notifySparkFlash(pos, intensity = 1.0) {
    sparkFlashPos.set(pos[0], pos[1], pos[2]);
    sparkFlashAmp = Math.max(sparkFlashAmp, Math.min(1.4, intensity));
  }

  function update(dt, t, camera, { rain, night, redFlicker, pushGlow }) {
    if (assetsReady && assetsFade < 1.0) assetsFade = Math.min(1.0, assetsFade + dt * 2.5);
    sparkFlashAmp = Math.max(0, sparkFlashAmp - dt * 4.8);

    // 1. Night storm sky dome + atmosphere multiply grade
    const skyVis = night > 0.005 || rain > 0.005;
    nightSkyMesh.visible = skyVis;
    nightSkyUniforms.uTime.value = t;
    nightSkyUniforms.uNight.value = night;
    nightSkyUniforms.uRain.value = rain;

    const gradeVis = rain > 0.005 || night > 0.005;
    gradeMesh.visible = gradeVis;
    if (gradeVis && camera) {
      camera.updateMatrixWorld();
      gradeUniforms.uRain.value = rain;
      gradeUniforms.uNight.value = night;
      gradeUniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      gradeUniforms.uCamWorld.value.copy(camera.matrixWorld);
    }

    // 2. Wet concrete darkening & reflective rippling puddles
    const wetStrength = Math.max(rain, night * 0.65);
    const wetVis = wetStrength > 0.005 && assetsFade > 0.005;
    wetDarkenMesh.visible = wetVis;
    puddleMesh.visible = wetVis;
    if (wetVis) {
      wetDarkenUniforms.uWet.value = wetStrength * assetsFade;
      puddleUniforms.uTime.value = t;
      puddleUniforms.uRain.value = rain;
      puddleUniforms.uNight.value = night;
      puddleUniforms.uMasksLoaded.value = assetsFade;
      puddleUniforms.uRedFlicker.value = redFlicker;
      puddleUniforms.uSparkFlashPos.value.copy(sparkFlashPos);
      puddleUniforms.uSparkFlashAmp.value = sparkFlashAmp;
    }

    // 3. Swaying hanging cables (visible in Rain & Night Blade Runner; stronger whip in rain/storm!)
    const cableVis = (rain > 0.02 || night > 0.02) && cablesCfg.length > 0;
    cableMesh.visible = cableVis;
    if (cableVis) {
      cableUniforms.uTime.value = t;
      cableUniforms.uWindBoost.value = 0.55 + 0.85 * rain + 0.35 * night;
      cableUniforms.uRain.value = rain;
      cableUniforms.uNight.value = night;
      cableUniforms.uRedFlicker.value = redFlicker;
    }

    // 4. Distant Patrolling Blade Runner Spinners & Volumetric Searchlights!
    // Visible in Night Blade Runner (full dramatic searchlights!) and subtle misty silhouettes in Day Rain
    const shipVis = Math.max(night, rain * 0.65);
    shipsGroup.visible = shipVis > 0.02;
    let bestShipD2 = 1e9;
    const camP = camera ? camera.position : null;
    if (shipsGroup.visible) {
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i];
        const ang = t * s.spd + s.phase;
        const x = Math.cos(ang) * s.rX;
        const z = Math.sin(ang) * s.rZ;
        const y = s.yBase + Math.sin(t * 0.42 + s.phase * 1.7) * s.yBob;
        const vx = -Math.sin(ang) * s.rX * s.spd;
        const vz =  Math.cos(ang) * s.rZ * s.spd;
        const vy =  Math.cos(t * 0.42 + s.phase * 1.7) * s.yBob * 0.42;

        s.worldPos.set(x, y, z);
        s.fwd.set(vx, vy, vz).normalize();
        s.group.position.copy(s.worldPos);
        // Face direction of flight (-Z forward in local box space) with subtle banking roll
        const yaw = Math.atan2(-s.fwd.x, -s.fwd.z);
        s.group.rotation.set(0.04 * Math.sin(t * 0.7 + i), yaw, (s.spd > 0 ? 0.14 : -0.14));
        s.hullMat.opacity = 0.88 * smoothstep(0.02, 0.25, shipVis);

        if (s.hasBeam) {
          s.beam.visible = true;
          s.beamUniforms.uTime.value = t;
          // Volumetric searchlight sweeps dramatically in Night Blade Runner, soft haze shaft in Day Rain!
          s.beamUniforms.uIntensity.value = mixNum(0.055 * rain, 0.22, night) * (0.85 + 0.15 * Math.sin(t * 2.1 + i));
          s.beam.rotation.z = Math.sin(t * s.sweepSpd + i * 2.1) * 0.42;
          s.beam.rotation.x = -0.32 + Math.cos(t * s.sweepSpd * 0.7 + i) * 0.20;
        } else {
          s.beam.visible = false;
        }

        // Push glowing ship navigation strobes, twin crimson tail thrusters & nose headlights into shared additive pass!
        if (pushGlow) {
          const rightX = -s.fwd.z, rightZ = s.fwd.x;
          const tailX = x - s.fwd.x * s.sz * 0.56;
          const tailY = y - s.sy * 0.08;
          const tailZ = z - s.fwd.z * s.sz * 0.56;
          const noseX = x + s.fwd.x * s.sz * 0.54;
          const noseY = y - s.sy * 0.05;
          const noseZ = z + s.fwd.z * s.sz * 0.54;

          const glowBoost = mixNum(0.55, 1.15, night) * smoothstep(0.02, 0.25, shipVis);
          // Warm amber-red twin thruster exhausts
          const thrSz = s.heavy ? 1.45 : 0.85;
          pushGlow(tailX + rightX * s.sx * 0.5, tailY, tailZ + rightZ * s.sx * 0.5, 0, 0, 0, thrSz, thrSz, 0.82 * glowBoost, 1.0, 0.34, 0.14, 1.0);
          pushGlow(tailX - rightX * s.sx * 0.5, tailY, tailZ - rightZ * s.sx * 0.5, 0, 0, 0, thrSz, thrSz, 0.82 * glowBoost, 1.0, 0.34, 0.14, 1.0);
          // Cool white-cyan nose headlights
          const headSz = s.heavy ? 1.85 : 1.05;
          pushGlow(noseX, noseY, noseZ, 0, 0, 0, headSz, headSz, 0.88 * glowBoost, 0.78, 0.94, 1.0, 1.0);
          // Alternating wingtip aviation anti-collision strobe
          const strobe = ((t * 1.15 + i * 0.31) % 1.0) < 0.14 ? 1.0 : 0.08;
          pushGlow(x + rightX * s.sx * 0.9, y + s.sy * 0.35, z + rightZ * s.sx * 0.9, 0, 0, 0, 0.72, 0.72, 0.90 * strobe * glowBoost, 1.0, 0.14, 0.10, 1.0);
          pushGlow(x - rightX * s.sx * 0.9, y + s.sy * 0.35, z - rightZ * s.sx * 0.9, 0, 0, 0, 0.65, 0.65, 0.75 * strobe * glowBoost, 0.18, 0.92, 1.0, 1.0);
        }

        if (camP) {
          const dx = x - camP.x, dy = y - camP.y, dz = z - camP.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < bestShipD2) {
            bestShipD2 = d2;
            closestShipPos.copy(s.worldPos);
          }
        }
      }
    }

    // 5. Camera-wrapped 3D Wind-Tilted Rain Streaks
    rainMesh.visible = rain > 0.01;
    if (rainMesh.visible) {
      rainUniforms.uTime.value = t;
      rainUniforms.uRain.value = rain;
      rainUniforms.uNight.value = night;
      rainUniforms.uRedFlicker.value = redFlicker;
    }

    // 6. Viaduct Overhead Pipe Drips + Concrete Micro-Splashes (shared additive glow pass!)
    if (rain > 0.02 && pushGlow) {
      const rTintR = mixNum(0.75, 0.42, night);
      const rTintG = mixNum(0.82, 0.62, night);
      const rTintB = mixNum(0.88, 0.80, night);
      // Falling water drops dripping off viaduct pipes
      for (let i = 0; i < dripParticles.length; i++) {
        const dp = dripParticles[i];
        const u = ((t / dp.period) + dp.phase) % 1.0;
        const [ox, oy, oz] = dp.origin;
        const dropT = u * 1.15;
        const y = oy - 0.5 * 9.8 * dropT * dropT;
        if (y > floorY + 0.05) {
          const vy = -9.8 * dropT;
          pushGlow(ox, y, oz, 0, vy, 0, 0.022, 0.16 + Math.abs(vy) * 0.022, 0.52 * rain, rTintR, rTintG, rTintB, 0.0);
        } else if (u < 0.85) {
          // Small splash pop right where the viaduct drip hits the concrete!
          const spA = Math.max(0, 1.0 - Math.abs(floorY - y) * 1.6) * 0.45 * rain;
          pushGlow(ox, floorY + 0.06, oz, 0, 0, 0, 0.22, 0.12, spA, rTintR, rTintG, rTintB, 1.0);
        }
      }
      // Concrete raindrop micro-splashes popping around the open yard
      for (let i = 0; i < splashes.length; i++) {
        const sp = splashes[i];
        const u = ((t / sp.period) + sp.phase) % 1.0;
        if (u > 0.28) continue;
        const k = u / 0.28;
        const a = Math.sin(k * Math.PI) * 0.34 * rain;
        const sz = 0.06 + k * 0.14;
        pushGlow(sp.x, floorY + 0.04 + k * 0.05, sp.z, 0, 0, 0, sz, sz * 0.55, a, rTintR, rTintG, rTintB, 1.0);
      }
    }
  }

  return {
    root,
    update,
    notifySparkFlash,
    get closestShipPos() { return closestShipPos; },
    get shipCount() { return ships.length; },
    get cableCount() { return cablesCfg.length; },
    get rainCount() { return rainCount; },
  };
}

function mixNum(a, b, t) {
  return a + (b - a) * t;
}
