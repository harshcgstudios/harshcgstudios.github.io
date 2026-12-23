// Photoreal Thunderstorm Rain, Real-World SSR Water & Cloud Lightning Module (v3) for Cyber-Dock 360°
// ZERO second Spark render pass (locked 60 FPS!).
// Fixes & Features:
//  - ZERO floating depth-mist squares (removed origin-based NearestFilter depth mist from BLIT_FRAG!)
//  - Natural brooding thunderstorm atmosphere: slightly darker moody storm-cloud daylight with open shadows
//    (zero crushed blacks!) + pixel-perfect antialiased dark storm clouds strictly in the open sky
//  - Realistic irregular single/double-flicker intra-cloud sheet lightning + delicate sky-masked cloud bolts
//    illuminating the clouds, yard, and wet puddles (triggers speed-of-sound delayed 3D thunder!)
//  - Real-world 2-pass SSR + 3D depth-raymarched reflective water puddles with delicate raindrop ripples
//  - Depth-occluded 3D wind-tilted storm rain streaks, viaduct drips & concrete micro-splashes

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

// Pack 360x180 float32 spherical depth map into universal 16-bit RG DataTexture (used ONLY for 3D SSR raymarching!)
function buildDepthDataTexture(depthBuffer) {
  const dv = new DataView(depthBuffer);
  const W = dv.getUint16(0, true);
  const H = dv.getUint16(2, true);
  const grid = new Float32Array(depthBuffer, 4, W * H);
  const rgba = new Uint8Array(W * H * 4);
  const MAX_D = 128.0;
  for (let i = 0; i < W * H; i++) {
    const norm = Math.max(0, Math.min(1, grid[i] / MAX_D));
    const q = Math.round(norm * 65535);
    rgba[i * 4]     = (q >> 8) & 0xff;
    rgba[i * 4 + 1] = q & 0xff;
    rgba[i * 4 + 2] = 0;
    rgba[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(rgba, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Floor-depressed depth occluder for Pass 2 (eliminates jagged floor holes while keeping crisp crate/pipe occlusion!)
function buildWaterOccluderMesh(depthBuffer, floorY) {
  const dv = new DataView(depthBuffer);
  const W = dv.getUint16(0, true);
  const H = dv.getUint16(2, true);
  const grid = new Float32Array(depthBuffer, 4, W * H);

  const verts = new Float32Array((W + 1) * H * 3);
  let vi = 0;
  for (let y = 0; y < H; y++) {
    const el = ((90.0 - ((y + 0.5) / H) * 180.0) * Math.PI) / 180.0;
    const ce = Math.cos(el), se = Math.sin(el);
    for (let x = 0; x <= W; x++) {
      const gx = x % W;
      const az = (((gx + 0.5) / W) * 360.0 - 180.0) * Math.PI / 180.0;
      let d = grid[y * W + gx];
      if (se * d < floorY + 0.34) d += 4.5;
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
// 1. PASS-2 THUNDERSTORM ATMOSPHERE & CLOUD LIGHTNING BLIT (ZERO DEPTH PATCHES!)
// ============================================================================
const BLIT_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec2 vNdc;
  void main() {
    vUv = uv;
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const BLIT_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSceneTex;
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  uniform float uRain;
  uniform float uTime;
  uniform vec3 uLightDir;      // unit direction to active storm cloud lightning strike
  uniform float uLightAmp;     // smooth sheet-lightning intensity (0..1)
  uniform float uBoltAmp;      // brief crisp forked intra-cloud bolt intensity (0..1)
  uniform float uLightSeed;

  varying vec2 vUv;
  varying vec2 vNdc;

  vec3 linToSrgb(vec3 c) {
    c = max(c, vec3(0.0));
    vec3 lo = c * 12.92;
    vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(vec3(0.0031308), c));
  }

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

  float fbm3(vec2 p) {
    float v = 0.0, a = 0.52;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.04 + vec2(7.3, 11.1);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    // 1. Exact linear -> sRGB decode of Spark sceneRT (open shadows, ZERO crushed blacks!)
    vec3 srgb = linToSrgb(texture2D(uSceneTex, vUv).rgb);

    // View ray direction (continuous per-pixel -> ZERO floating square patches anywhere!)
    vec4 clip = vec4(vNdc, 1.0, 1.0);
    vec4 view = uInvProj * clip;
    vec3 dirW = normalize((uCamWorld * vec4(view.xyz / view.w, 0.0)).xyz);
    float el = clamp(dirW.y, -1.0, 1.0);
    float az = atan(dirW.x, -dirW.z);

    // 2. Smooth pixel-exact overcast sky detection (antialiased to the sub-pixel!)
    // Bright low-saturation pixels above horizon are the real 6M splat overcast sky clouds!
    float lum = dot(srgb, vec3(0.299, 0.587, 0.114));
    float mx  = max(max(srgb.r, srgb.g), srgb.b);
    float mn  = min(min(srgb.r, srgb.g), srgb.b);
    float sat = (mx - mn) / max(mx, 0.001);
    float skyMask = smoothstep(-0.02, 0.14, el) * smoothstep(0.42, 0.68, lum) * smoothstep(0.26, 0.08, sat);

    // 3. Natural moody thunderstorm overcast grade (slightly darker & cloudier, open lifted shadow toe!)
    // Desaturate gently (16%) like heavy storm daylight & shift cool steel-slate
    vec3 stormBase = mix(srgb, vec3(lum), 0.16 * uRain);
    // Gentle linear darkening (~24% dimmer) + soft toe lift keeps shadow detail readable and filmic!
    stormBase = stormBase * mix(vec3(1.0), vec3(0.71, 0.76, 0.84), uRain) + vec3(0.014, 0.018, 0.024) * uRain;

    // 4. Brooding animated heavy thunderclouds strictly inside pixel-perfect sky areas!
    vec2 cloudUv = vec2(az * 2.2 - uTime * 0.025, pow(max(0.02, el + 0.06), 0.60) * 4.2);
    float cBillow = fbm3(cloudUv);
    float cDetail = fbm3(cloudUv * 2.2 + vec2(-uTime * 0.038, 4.1));
    float cloudDens = smoothstep(0.24, 0.80, cBillow * 0.65 + cDetail * 0.35);
    // Heavy dark thundercloud underbellies + brooding stormy slate-blue sky tone
    vec3 thunderSky = stormBase * mix(vec3(0.74, 0.79, 0.87), vec3(0.46, 0.52, 0.62), cloudDens);
    stormBase = mix(stormBase, thunderSky, skyMask * uRain);

    // 5. Realistic Thunderstorm Cloud Lightning (localized intra-cloud sheet flash + brief cloud vein!)
    if (uLightAmp > 0.004 && uRain > 0.01) {
      float angMatch = max(0.0, dot(dirW, normalize(uLightDir)));
      // Broad soft intra-cloud scatter illuminating the billowing thunderclouds around the strike!
      float sheetGlow = pow(angMatch, 4.5) * (0.45 + 0.85 * (1.0 - cloudDens)) + pow(angMatch, 18.0) * 1.15;
      vec3 flashCol = vec3(0.74, 0.86, 1.0);
      stormBase += flashCol * sheetGlow * skyMask * uLightAmp * 0.95 * uRain;

      // Delicate jagged forked cloud-to-cloud lightning bolt hidden inside the storm cloud core!
      if (uBoltAmp > 0.01 && skyMask > 0.15 && angMatch > 0.84) {
        vec3 upRef = vec3(0.0, 1.0, 0.0);
        vec3 lRight = normalize(cross(upRef, normalize(uLightDir)));
        vec3 lUp = cross(normalize(uLightDir), lRight);
        float lx = dot(dirW - normalize(uLightDir), lRight);
        float ly = dot(dirW - normalize(uLightDir), lUp);
        // Jagged procedural lightning path along vertical/diagonal cloud fissure
        float jag1 = (vnoise(vec2(ly * 22.0 + uLightSeed * 13.7, uLightSeed * 5.1)) - 0.5) * 0.085;
        float jag2 = (vnoise(vec2(ly * 64.0 + uLightSeed * 29.3, uLightSeed * 9.7)) - 0.5) * 0.026;
        float boltDist = abs(lx - (jag1 + jag2 + ly * 0.18));
        float boltYMask = smoothstep(-0.22, -0.04, ly) * smoothstep(0.24, 0.02, ly);
        float boltCore = exp(-boltDist * 340.0) * boltYMask;
        float boltHalo = exp(-boltDist * 65.0) * 0.35 * boltYMask;
        // Secondary fine fork branch
        float forkDist = abs((lx - 0.03) - (jag1 * 0.7 - ly * 0.35));
        float forkMask = smoothstep(-0.14, -0.02, ly) * smoothstep(0.06, -0.05, ly);
        float forkLine = exp(-forkDist * 380.0) * 0.65 * forkMask;
        stormBase += vec3(0.88, 0.94, 1.0) * (boltCore + boltHalo + forkLine) * skyMask * uBoltAmp * 1.6 * uRain;
      }

      // Natural subtle ambient lightning illumination washing across the rainy buildings & yard!
      float yardFlash = uLightAmp * uRain * (0.14 + 0.12 * smoothstep(-0.3, 0.4, el));
      stormBase += stormBase * vec3(0.78, 0.88, 1.0) * yardFlash;
    }

    gl_FragColor = vec4(clamp(mix(srgb, stormBase, uRain), 0.0, 1.0), 1.0);
  }
`;

// ============================================================================
// 2. REAL-WORLD SSR + 3D DEPTH-RAYMARCHED REFLECTIVE WATER & PUDDLE SHADER
// ============================================================================
const WATER_VERT = /* glsl */ `
  uniform sampler2D uMaskTex;
  uniform float uExtent;
  uniform float uFloorY;

  varying vec3 vWorldPos;
  varying vec2 vMaskUv;
  varying vec4 vClipPos;

  void main() {
    vec2 xz = position.xz;
    vec2 mUv = (xz + uExtent) / (2.0 * uExtent);
    vMaskUv = mUv;
    vec4 m = texture2D(uMaskTex, clamp(mUv, vec2(0.002), vec2(0.998)));
    float localY = (uFloorY - 0.65) + m.g * 1.30 + 0.02;
    vec3 wPos = vec3(xz.x, localY, xz.y);
    vWorldPos = wPos;
    vClipPos = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
    gl_Position = vClipPos;
  }
`;

const WATER_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uSceneTex;
  uniform sampler2D uDepthTex;
  uniform sampler2D uMaskTex;
  uniform sampler2D uEnvTex;
  uniform mat4 uViewProj;
  uniform float uTime;
  uniform float uRain;
  uniform float uReady;
  uniform float uLightAmp;

  varying vec3 vWorldPos;
  varying vec2 vMaskUv;
  varying vec4 vClipPos;

  const float PI = 3.14159265359;
  const float MAX_DEPTH = 128.0;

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
      p = rot * p * 2.07 + vec2(9.1, 4.7);
      a *= 0.48;
    }
    return v;
  }

  vec2 subtleRippleLayer(vec2 uv, float t) {
    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    vec2 grad = vec2(0.0);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 rnd = hash22(cell + g);
        if (rnd.x < 0.30) continue;
        vec2 center = g + 0.20 + 0.60 * rnd;
        vec2 diff = f - center;
        float dist = length(diff);
        float phase = fract(t * (0.98 + 0.46 * rnd.x) + rnd.y * 9.73);
        float maxR = 0.48;
        float ringR = phase * maxR;
        float band = dist - ringR;
        float env = exp(-band * band * 165.0) * pow(1.0 - phase, 1.35) * smoothstep(0.0, 0.08, phase) * smoothstep(maxR, 0.04, dist);
        float wave = sin(band * 20.0) * env;
        vec2 dir = diff / max(dist, 0.001);
        grad += dir * wave;
      }
    }
    return grad;
  }

  float sampleWorldDepth(vec3 dirFromOrigin) {
    vec3 d = normalize(dirFromOrigin);
    float az = atan(d.x, -d.z);
    float el = asin(clamp(d.y, -1.0, 1.0));
    vec2 uv = vec2(az / (2.0 * PI) + 0.5, clamp(0.5 - el / PI, 0.004, 0.996));
    vec4 rg = texture2D(uDepthTex, uv);
    return (rg.r + rg.g / 255.0) * MAX_DEPTH;
  }

  vec3 sampleEnv(vec3 dirFromOrigin) {
    vec3 d = normalize(dirFromOrigin);
    float az = atan(d.x, -d.z);
    float el = asin(clamp(d.y, -1.0, 1.0));
    vec2 uv = vec2(az / (2.0 * PI) + 0.5, clamp(0.5 - el / PI, 0.01, 0.99));
    return texture2D(uEnvTex, uv).rgb;
  }

  vec3 linToSrgb(vec3 c) {
    c = max(c, vec3(0.0));
    vec3 lo = c * 12.92;
    vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(vec3(0.0031308), c));
  }

  void main() {
    float rainVis = uRain * uReady;
    if (rainVis < 0.005) discard;

    vec4 m = texture2D(uMaskTex, clamp(vMaskUv, vec2(0.002), vec2(0.998)));
    float flatOpen = m.r;
    float skyOpen  = m.b;
    float yard     = m.a;
    if (yard < 0.02 || flatOpen < 0.03) discard;

    vec2 screenUv = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
    if (screenUv.x < 0.0 || screenUv.x > 1.0 || screenUv.y < 0.0 || screenUv.y > 1.0) discard;

    float nBroad = fbm3(vWorldPos.xz * 0.24 + vec2(3.7, -2.1));
    float nFine  = vnoise(vWorldPos.xz * 1.65);
    float contour = nBroad * 0.80 + nFine * 0.20;

    float puddleCore = smoothstep(0.36, 0.52, contour * (0.60 + 0.50 * skyOpen)) * smoothstep(0.16, 0.58, flatOpen);
    float dampArea   = smoothstep(0.06, 0.42, flatOpen) * yard;
    if (dampArea < 0.01) discard;

    vec3 toCam = cameraPosition - vWorldPos;
    float camDist = length(toCam);
    vec3 V = toCam / max(camDist, 0.01);

    float rippleFade = smoothstep(22.0, 2.5, camDist) * uRain * puddleCore;
    vec2 rGrad = vec2(0.0);
    if (rippleFade > 0.01) {
      rGrad += subtleRippleLayer(vWorldPos.xz * 2.55, uTime * 1.18);
      rGrad += subtleRippleLayer(vWorldPos.xz * 3.65 + vec2(11.3, -7.7), uTime * 1.42 + 4.1) * 0.65;
      rGrad += vec2(
        sin(vWorldPos.x * 9.0 + vWorldPos.z * 5.2 + uTime * 3.4),
        cos(vWorldPos.x * 5.8 - vWorldPos.z * 9.6 + uTime * 2.9)
      ) * 0.025;
    }

    vec2 concreteBump = vec2(
      vnoise(vWorldPos.xz * 5.5) - 0.5,
      vnoise(vWorldPos.xz * 5.5 + 17.3) - 0.5
    ) * (1.0 - puddleCore) * 0.14;

    vec2 totalGrad = rGrad * (0.068 * rippleFade) + concreteBump;
    vec3 N = normalize(vec3(totalGrad.x, 1.0, totalGrad.y));

    vec3 R = reflect(-V, N);
    R.y = max(0.015, R.y);

    // 16-step 3D raymarch against real world depth map -> finds exact front-to-back surface crossings!
    vec3 hitPos = vWorldPos + R * 28.0;
    float tRay = 0.18;
    float prevT = 0.0;
    float pLen0 = length(vWorldPos);
    bool wasInFront = pLen0 < sampleWorldDepth(vWorldPos / max(pLen0, 0.001));
    for (int i = 0; i < 16; i++) {
      vec3 q = vWorldPos + R * tRay;
      float qLen = length(q);
      float sceneD = sampleWorldDepth(q / max(qLen, 0.001));
      bool inFront = qLen < sceneD;
      if (wasInFront && !inFront && q.y > vWorldPos.y + 0.05) {
        float lo = prevT;
        float hi = tRay;
        for (int b = 0; b < 3; b++) {
          float mid = 0.5 * (lo + hi);
          vec3 qm = vWorldPos + R * mid;
          if (length(qm) >= sampleWorldDepth(qm / max(length(qm), 0.001))) hi = mid; else lo = mid;
        }
        hitPos = vWorldPos + R * (0.5 * (lo + hi));
        break;
      }
      wasInFront = inFront;
      prevT = tRay;
      tRay = tRay * 1.32 + 0.12;
    }

    // Live Screen-Space Reflection from sceneRT + parallax-corrected env fallback!
    vec4 clipHit = uViewProj * vec4(hitPos, 1.0);
    float ssrWeight = 0.0;
    vec3 ssrCol = vec3(0.0);
    if (clipHit.w > 0.1) {
      vec2 ssrUv = (clipHit.xy / clipHit.w) * 0.5 + 0.5;
      vec2 distUv = ssrUv + vec2(totalGrad.x * 0.18, totalGrad.y * 0.14);
      float edgeX = smoothstep(0.0, 0.08, distUv.x) * smoothstep(1.0, 0.92, distUv.x);
      float edgeY = smoothstep(0.0, 0.09, distUv.y) * smoothstep(1.0, 0.91, distUv.y);
      float aboveOk = smoothstep(screenUv.y - 0.005, screenUv.y + 0.035, distUv.y);
      ssrWeight = edgeX * edgeY * aboveOk;

      if (ssrWeight > 0.005) {
        float blurR = mix(0.0055, 0.0010, puddleCore);
        vec2 b = vec2(blurR, blurR * 1.5);
        ssrCol = (
          texture2D(uSceneTex, clamp(distUv, 0.002, 0.998)).rgb * 0.40 +
          texture2D(uSceneTex, clamp(distUv + vec2( b.x,  b.y), 0.002, 0.998)).rgb * 0.15 +
          texture2D(uSceneTex, clamp(distUv + vec2(-b.x,  b.y), 0.002, 0.998)).rgb * 0.15 +
          texture2D(uSceneTex, clamp(distUv + vec2( b.x, -b.y), 0.002, 0.998)).rgb * 0.15 +
          texture2D(uSceneTex, clamp(distUv + vec2(-b.x, -b.y), 0.002, 0.998)).rgb * 0.15
        );
        ssrCol = linToSrgb(ssrCol) * vec3(0.73, 0.78, 0.86) + vec3(0.012, 0.016, 0.022);
      }
    }

    vec3 envCol = sampleEnv(normalize(hitPos)) * vec3(0.75, 0.80, 0.88);
    vec3 reflCol = mix(envCol, ssrCol, ssrWeight);
    // Lightning sky-flash glints brightly across every wet puddle!
    reflCol += vec3(0.55, 0.68, 0.86) * uLightAmp * (0.28 + 0.45 * puddleCore);

    // Physical wet concrete & water optics (matched cleanly to stormy daylight exposure!)
    vec3 baseCol = linToSrgb(texture2D(uSceneTex, screenUv).rgb) * vec3(0.71, 0.76, 0.84) + vec3(0.014, 0.018, 0.024);
    vec2 refrUv = clamp(screenUv + totalGrad * 0.012 * puddleCore, 0.002, 0.998);
    vec3 refrCol = linToSrgb(texture2D(uSceneTex, refrUv).rgb) * vec3(0.71, 0.76, 0.84) + vec3(0.014, 0.018, 0.024);

    vec3 dampConcrete = baseCol * vec3(0.76, 0.79, 0.83);
    vec3 puddleBed    = refrCol * vec3(0.60, 0.63, 0.68);
    if (uLightAmp > 0.005) {
      dampConcrete += dampConcrete * vec3(0.78, 0.88, 1.0) * (0.16 * uLightAmp);
      puddleBed    += puddleBed    * vec3(0.78, 0.88, 1.0) * (0.16 * uLightAmp);
    }

    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.03 + 0.95 * pow(1.0 - ndv, 3.8);

    vec3 dampSurf   = mix(dampConcrete, reflCol, fresnel * 0.36);
    vec3 puddleSurf = mix(puddleBed,    reflCol, clamp(0.10 + fresnel * 0.88, 0.10, 0.88));
    vec3 waterOut   = mix(dampSurf, puddleSurf, puddleCore);

    gl_FragColor = vec4(clamp(waterOut, 0.0, 1.0), clamp(dampArea * rainVis, 0.0, 1.0));
  }
`;

// ============================================================================
// 3. CAMERA-WRAPPED 3D WIND-TILTED STORM RAIN STREAKS (Rendered in Pass 2!)
// ============================================================================
const RAIN_VERT = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aMeta;

  uniform float uTime;
  uniform vec3 uBoxSize;
  uniform vec3 uWindVel;
  uniform float uRain;
  uniform float uLightAmp;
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

    vec3 baseCol = vec3(0.68, 0.76, 0.85) + vec3(0.28, 0.34, 0.44) * uLightAmp;
    float redHit  = smoothstep(9.5, 2.0, length(wCenter - uRedNeonPos)) * uRedFlicker;
    float cyanHit = smoothstep(13.0, 3.0, length(wCenter - uCyanNeonPos));
    baseCol += vec3(0.95, 0.22, 0.22) * redHit * 0.48;
    baseCol += vec3(0.18, 0.85, 1.0) * cyanHit * 0.36;

    vColor = baseCol;
    vAlpha = aMeta.w * uRain * nearFade * farFade * floorFade * (1.0 + 0.40 * (redHit + cyanHit) + 0.45 * uLightAmp);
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

export function createWeatherFX(fxConfig, { isMobile = false, depthBuffer = null, baseDir = null, onLightning = null } = {}) {
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.044;
  const extent = Number.isFinite(fxConfig?.puddle_extent) ? fxConfig.puddle_extent : 24.0;
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const dripsCfg = Array.isArray(fxConfig?.drips) ? fxConfig.drips : [];
  const resolvedBase = baseDir || (typeof location !== "undefined" ? new URL("./models/", location.href).href : "http://localhost/models/");

  const findPos = (id, fallback) => {
    const e = emitters.find((x) => x.id === id);
    return new THREE.Vector3(...(e ? e.pos : fallback));
  };
  const redNeonPos  = findPos("neon_right_red", [12.038, 2.513, 3.817]);
  const cyanNeonPos = findPos("neon_left_cyan", [-15.82, 19.404, 10.042]);

  const root = new THREE.Group();
  const postScene = new THREE.Scene();

  const hasLoader = typeof Image !== "undefined" && typeof THREE.TextureLoader === "function";
  const loader = hasLoader ? new THREE.TextureLoader() : null;
  const dummyTex = new THREE.DataTexture(new Uint8Array([0, 128, 255, 255]), 1, 1);
  dummyTex.needsUpdate = true;

  let loadedCount = 0;
  let assetsReady = false;
  let assetsFade = 0;
  const onAsset = () => { if (++loadedCount >= 2) assetsReady = true; };

  const maskTex  = loader ? loadRawTexture(loader, new URL("cyber_dock_rain_mask.webp?v=2", resolvedBase).href, onAsset) : dummyTex;
  const envTex   = loader ? loadRawTexture(loader, new URL("cyber_dock_env.webp?v=2", resolvedBase).href, onAsset, { wrapRepeat: true }) : dummyTex;
  const depthTex = depthBuffer ? buildDepthDataTexture(depthBuffer) : dummyTex;

  // --- PASS 2A: Thunderstorm Clouds + Realistic Cloud Lightning Blit (renderOrder 0) ---
  const lightDirVec = new THREE.Vector3(0.35, 0.42, -0.84).normalize();
  const blitUniforms = {
    uSceneTex:  { value: dummyTex },
    uInvProj:   { value: new THREE.Matrix4() },
    uCamWorld:  { value: new THREE.Matrix4() },
    uRain:      { value: 0 },
    uTime:      { value: 0 },
    uLightDir:  { value: lightDirVec },
    uLightAmp:  { value: 0 },
    uBoltAmp:   { value: 0 },
    uLightSeed: { value: 1.0 },
  };
  const blitMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      vertexShader: BLIT_VERT,
      fragmentShader: BLIT_FRAG,
      uniforms: blitUniforms,
      depthTest: false,
      depthWrite: false,
    })
  );
  blitMesh.renderOrder = 0;
  blitMesh.frustumCulled = false;
  postScene.add(blitMesh);

  // --- PASS 2B: Floor-Depressed 360x180 Depth Occluder (renderOrder 1) ---
  if (depthBuffer) {
    postScene.add(buildWaterOccluderMesh(depthBuffer, floorY));
  }

  // --- PASS 2C: Real-World SSR + 3D Depth-Raymarched Reflective Water (renderOrder 2) ---
  const groundSegs = isMobile ? 64 : 96;
  const groundGeo = new THREE.PlaneGeometry(extent * 2, extent * 2, groundSegs, groundSegs);
  groundGeo.rotateX(-Math.PI / 2);

  const viewProjMat = new THREE.Matrix4();
  const waterUniforms = {
    uSceneTex: { value: dummyTex },
    uDepthTex: { value: depthTex },
    uMaskTex:  { value: maskTex },
    uEnvTex:   { value: envTex },
    uViewProj: { value: viewProjMat },
    uExtent:   { value: extent },
    uFloorY:   { value: floorY },
    uTime:     { value: 0 },
    uRain:     { value: 0 },
    uReady:    { value: 0 },
    uLightAmp: { value: 0 },
  };
  const waterMesh = new THREE.Mesh(
    groundGeo,
    new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: waterUniforms,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  waterMesh.renderOrder = 2;
  waterMesh.frustumCulled = false;
  postScene.add(waterMesh);

  // --- PASS 2D: Depth-Occluded 3D Wind-Tilted Storm Rain Streaks (renderOrder 3) ---
  const rainCount = isMobile ? 560 : 1040;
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
    rMet[i * 4]     = 15.0 + hash1(s + 4.1) * 8.5;
    rMet[i * 4 + 1] = 0.30 + hash1(s + 5.9) * 0.36;
    rMet[i * 4 + 2] = 0.008 + hash1(s + 7.3) * 0.009;
    rMet[i * 4 + 3] = 0.22 + hash1(s + 9.1) * 0.28;
  }
  rainGeo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(rOff, 3));
  rainGeo.setAttribute("aMeta", new THREE.InstancedBufferAttribute(rMet, 4));
  rainGeo.instanceCount = rainCount;

  const rainUniforms = {
    uTime:        { value: 0 },
    uBoxSize:     { value: new THREE.Vector3(24.0, 18.0, 24.0) },
    uWindVel:     { value: new THREE.Vector3(2.15, 0.0, 1.45) },
    uRain:        { value: 0 },
    uLightAmp:    { value: 0 },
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
  rainMesh.renderOrder = 3;
  rainMesh.frustumCulled = false;
  postScene.add(rainMesh);

  // Viaduct Overhead Pipe Drips + Concrete Micro-Splashes
  const dripParticles = dripsCfg.map((d, i) => ({
    origin: d.pos,
    phase: hash1(i * 19.7 + 2.3),
    period: 1.35 + hash1(i * 31.1) * 1.25,
  }));
  const splashCount = isMobile ? 60 : 105;
  const splashes = [];
  for (let i = 0; i < splashCount; i++) {
    const s = i * 13.7 + 5.1;
    const ang = hash1(s) * Math.PI * 2;
    const rad = 2.4 + Math.sqrt(hash1(s + 2.1)) * 13.5;
    splashes.push({
      x: Math.sin(ang) * rad,
      z: -Math.cos(ang) * rad,
      phase: hash1(s + 4.3),
      period: 0.40 + hash1(s + 6.7) * 0.52,
    });
  }

  // Thunderstorm Cloud Lightning state machine (natural single & double/triple flicker bursts!)
  let nextStrikeIn = 2.6; // first flash arrives shortly after Rain turns ON so user sees it right away!
  let strikeAge = 99.0;
  let strikeDur = 0.55;
  let strikeSeed = 1.0;
  let strikeMulti = 1;
  let lightAmp = 0.0;
  let boltAmp = 0.0;
  let rngState = 204977;

  function rand() {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return (rngState & 0xffffff) / 0x1000000;
  }

  function triggerLightning(camera) {
    // Bias ~65% of strikes within the forward storm hemisphere where the user is looking so they catch it!
    let az;
    if (camera && rand() < 0.65) {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
      const camAz = Math.atan2(fwd.x, -fwd.z);
      az = camAz + (rand() - 0.5) * 1.25;
    } else {
      az = (rand() - 0.5) * Math.PI * 2.0;
    }
    const el = 0.24 + rand() * 0.34; // upper brooding clouds (~14 to 33 deg elevation)
    const ce = Math.cos(el);
    lightDirVec.set(Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce).normalize();

    strikeAge = 0.0;
    strikeSeed = 1.0 + rand() * 90.0;
    strikeMulti = rand() < 0.58 ? 2 : 1; // realistic double-flicker sheet lightning!
    strikeDur = strikeMulti === 2 ? 0.62 : 0.40;
    nextStrikeIn = 6.5 + rand() * 8.5;

    if (onLightning) {
      // Pass 3D sky strike position (~65m away) & natural acoustic delay (0.45s..1.45s) for rolling 3D thunder!
      const pos = [lightDirVec.x * 65, lightDirVec.y * 65, lightDirVec.z * 65];
      onLightning(pos, 0.45 + rand() * 1.0, strikeMulti === 2 ? 1.0 : 0.72);
    }
  }

  function update(dt, t, camera, { rain, redFlicker, pushGlow }) {
    if (assetsReady && assetsFade < 1.0) assetsFade = Math.min(1.0, assetsFade + dt * 2.5);

    // Update storm lightning
    if (rain > 0.35) {
      nextStrikeIn -= dt;
      if (nextStrikeIn <= 0) triggerLightning(camera);
    } else {
      nextStrikeIn = Math.min(nextStrikeIn, 2.2);
    }

    if (strikeAge < strikeDur) {
      strikeAge += dt;
      // Sharp primary strike -> brief dim -> optional secondary re-strike -> soft cloud afterglow fade!
      const p1 = Math.exp(-Math.pow((strikeAge - 0.045) / 0.055, 2.0));
      const p2 = strikeMulti >= 2 ? 0.88 * Math.exp(-Math.pow((strikeAge - 0.21) / 0.065, 2.0)) : 0.0;
      const tail = Math.exp(-strikeAge * 5.2) * 0.35;
      lightAmp = Math.min(1.0, (p1 + p2 + tail) * rain);
      // Forked bolt is super crisp & brief right at the peak of the primary or secondary flash
      const b1 = Math.exp(-Math.pow((strikeAge - 0.038) / 0.022, 2.0));
      const b2 = strikeMulti >= 2 ? 0.85 * Math.exp(-Math.pow((strikeAge - 0.20) / 0.024, 2.0)) : 0.0;
      boltAmp = Math.min(1.0, (b1 + b2) * rain);
    } else {
      lightAmp = 0.0;
      boltAmp = 0.0;
    }

    blitUniforms.uRain.value = rain;
    blitUniforms.uTime.value = t;
    blitUniforms.uLightAmp.value = lightAmp;
    blitUniforms.uBoltAmp.value = boltAmp;
    blitUniforms.uLightSeed.value = strikeSeed;

    waterUniforms.uTime.value = t;
    waterUniforms.uRain.value = rain;
    waterUniforms.uReady.value = assetsFade;
    waterUniforms.uLightAmp.value = lightAmp;

    rainUniforms.uTime.value = t;
    rainUniforms.uRain.value = rain;
    rainUniforms.uLightAmp.value = lightAmp;
    rainUniforms.uRedFlicker.value = redFlicker;
    rainMesh.visible = rain > 0.01;

    if (rain > 0.02 && pushGlow) {
      const fBoost = 1.0 + 0.45 * lightAmp;
      for (let i = 0; i < dripParticles.length; i++) {
        const dp = dripParticles[i];
        const u = ((t / dp.period) + dp.phase) % 1.0;
        const [ox, oy, oz] = dp.origin;
        const dropT = u * 1.15;
        const y = oy - 0.5 * 9.8 * dropT * dropT;
        if (y > floorY + 0.05) {
          const vy = -9.8 * dropT;
          pushGlow(ox, y, oz, 0, vy, 0, 0.020, 0.14 + Math.abs(vy) * 0.020, 0.46 * rain * fBoost, 0.74, 0.81, 0.88, 0.0);
        } else if (u < 0.85) {
          const spA = Math.max(0, 1.0 - Math.abs(floorY - y) * 1.6) * 0.38 * rain * fBoost;
          pushGlow(ox, floorY + 0.05, oz, 0, 0, 0, 0.20, 0.10, spA, 0.74, 0.81, 0.88, 1.0);
        }
      }
      for (let i = 0; i < splashes.length; i++) {
        const sp = splashes[i];
        const u = ((t / sp.period) + sp.phase) % 1.0;
        if (u > 0.26) continue;
        const k = u / 0.26;
        const a = Math.sin(k * Math.PI) * 0.28 * rain * fBoost;
        const sz = 0.05 + k * 0.11;
        pushGlow(sp.x, floorY + 0.04 + k * 0.04, sp.z, 0, 0, 0, sz, sz * 0.45, a, 0.74, 0.81, 0.88, 1.0);
      }
    }
  }

  function renderPostPass(renderer, camera, sceneTexture) {
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    viewProjMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    blitUniforms.uSceneTex.value = sceneTexture;
    blitUniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
    blitUniforms.uCamWorld.value.copy(camera.matrixWorld);
    waterUniforms.uSceneTex.value = sceneTexture;
    renderer.render(postScene, camera);
  }

  return {
    root,
    postScene,
    update,
    renderPostPass,
    get lightAmp() { return lightAmp; },
    get rainCount() { return rainCount; },
  };
}
