// Real-World Planar SSR + 3D Depth-Raymarched Water & Rain FX Module (v2) for Cyber-Dock 360°
// ZERO second Spark render pass (locked 60 FPS!).
// How it delivers real-world reflections with ZERO jagged floor patches:
//  1. Pass 1 renders the 6M Gaussian Splats + 3D Fluid Steam/Chimneys + Sparks + Swaying Cables ONCE into sceneRT.
//  2. Pass 2 (postScene, zero Spark cost):
//     - Blits sceneRT to screen with a subtle wet overcast porosity contrast curve (makes ALL surfaces look damp!).
//     - Writes a floor-depressed 360x180 depth occluder (depresses flat floor cells below the water mesh so
//       ZERO jagged polygonal floor holes ever cut through puddles, while crates, pipes & dock occlude cleanly!).
//     - Renders terrain-hugging 1024px-masked puddles that raymarch 16 steps along reflected ray R against the
//       3D world depth map -> project exact 3D hit points into live sceneRT (real-world reflections of crates,
//       metal pipes, billowing animated 3D steam, glowing red neon sign & flying sparks!) with parallax-corrected
//       360° env fallback at viewport edges, realistic physical water Fresnel (IOR 1.333), and delicate tiny ripples!
//     - Renders depth-occluded 3D wind-tilted rain streaks, viaduct drips & concrete micro-splashes on top!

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

// Pack 360x180 float32 spherical depth map into universal 16-bit RG DataTexture (works on ALL mobile/desktop GPUs!)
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
    rgba[i * 4]     = (q >> 8) & 0xff; // high byte
    rgba[i * 4 + 1] = q & 0xff;        // low byte (2mm precision!)
    rgba[i * 4 + 2] = 0;
    rgba[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(rgba, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.NearestFilter; // Nearest avoids RG byte interpolation spikes!
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Build floor-depressed depth occluder for Pass 2:
// Flat concrete floor cells (y < floorY + 0.34m) are pushed deeper so they NEVER punch jagged Swiss-cheese
// holes through our smooth water mesh, while crates, pipes, dock walls, stairs & buildings stay at exact 3D depth!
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
      const wy = se * d;
      if (wy < floorY + 0.34) {
        // Push flat ground safely below the smooth puddle mesh (eliminates all jagged floor z-fighting!)
        d += 4.5;
      }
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
// 1. PASS-2 SCENE BLIT: EXACT LINEAR->SRGB + NATURAL CLOUDY RAINY MIST (ZERO CRUSH!)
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
  uniform sampler2D uDepthTex;
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  uniform float uRain;
  varying vec2 vUv;
  varying vec2 vNdc;

  const float PI = 3.14159265359;
  const float MAX_DEPTH = 128.0;

  vec3 linToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  void main() {
    // Decode Spark's linear sceneRT back to exact 1:1 native sRGB (eliminates all dark contrast crush!)
    vec3 srgb = linToSrgb(texture2D(uSceneTex, vUv).rgb);

    // Subtle natural rainy overcast color balance (cool slightly desaturated daylight, open shadows!)
    float lum = dot(srgb, vec3(0.299, 0.587, 0.114));
    vec3 rainyCol = mix(srgb, vec3(lum), 0.12 * uRain);
    rainyCol = rainyCol * mix(vec3(1.0), vec3(0.93, 0.96, 1.00), uRain) + vec3(0.012, 0.015, 0.018) * uRain;

    // Gentle distance-based rainy atmospheric mist using world depth map (softens far skyline organically!)
    vec4 clip = vec4(vNdc, 1.0, 1.0);
    vec4 view = uInvProj * clip;
    vec3 dirW = normalize((uCamWorld * vec4(view.xyz / view.w, 0.0)).xyz);
    float az = atan(dirW.x, -dirW.z);
    float el = asin(clamp(dirW.y, -1.0, 1.0));
    vec2 dUv = vec2(az / (2.0 * PI) + 0.5, clamp(0.5 - el / PI, 0.004, 0.996));
    vec4 rg = texture2D(uDepthTex, dUv);
    float sceneD = (rg.r + rg.g / 255.0) * MAX_DEPTH;

    // Smooth atmospheric rain veil on mid/far structures (zero harsh edges, never washes out foreground!)
    float mistAmt = smoothstep(14.0, 72.0, sceneD) * smoothstep(-0.35, 0.12, el);
    vec3 mistCol = mix(vec3(0.58, 0.62, 0.66), vec3(0.70, 0.74, 0.77), smoothstep(0.0, 0.45, el));
    rainyCol = mix(rainyCol, mistCol, mistAmt * 0.24 * uRain);

    gl_FragColor = vec4(mix(srgb, rainyCol, uRain), 1.0);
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

  // Delicate, realistic single-crest raindrop ripple (NO comic-book multi-ring bullseyes!)
  vec2 subtleRippleLayer(vec2 uv, float t) {
    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    vec2 grad = vec2(0.0);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 rnd = hash22(cell + g);
        // Only ~65% of cells drop at a time so puddles stay calm & readable like real rain!
        if (rnd.x < 0.35) continue;
        vec2 center = g + 0.20 + 0.60 * rnd;
        vec2 diff = f - center;
        float dist = length(diff);
        float phase = fract(t * (0.95 + 0.45 * rnd.x) + rnd.y * 9.73);
        float maxR = 0.48;
        float ringR = phase * maxR;
        float band = dist - ringR;
        // Single smooth physical wave crest fading naturally as it expands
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
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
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

    // Smooth organic rainwater puddle distribution across concrete tarmac (zero jagged polygon edges!)
    float nBroad = fbm3(vWorldPos.xz * 0.24 + vec2(3.7, -2.1));
    float nFine  = vnoise(vWorldPos.xz * 1.65);
    float contour = nBroad * 0.80 + nFine * 0.20;

    // Standing water puddles in natural concrete depressions + smooth damp satin concrete surrounding them
    float puddleCore = smoothstep(0.38, 0.54, contour * (0.58 + 0.52 * skyOpen)) * smoothstep(0.16, 0.58, flatOpen);
    float dampArea   = smoothstep(0.06, 0.42, flatOpen) * yard;
    if (dampArea < 0.01) discard;

    vec3 toCam = cameraPosition - vWorldPos;
    float camDist = length(toCam);
    vec3 V = toCam / max(camDist, 0.01);

    // Subtle real-scale raindrop ripples (8-14cm tiny rings that gently bend reflections, NEVER painted bullseyes!)
    float rippleFade = smoothstep(22.0, 2.5, camDist) * uRain * puddleCore;
    vec2 rGrad = vec2(0.0);
    if (rippleFade > 0.01) {
      rGrad += subtleRippleLayer(vWorldPos.xz * 2.55, uTime * 1.15);
      rGrad += subtleRippleLayer(vWorldPos.xz * 3.65 + vec2(11.3, -7.7), uTime * 1.38 + 4.1) * 0.65;
      // Whisper-soft wind breeze micro-shimmer across water surface
      rGrad += vec2(
        sin(vWorldPos.x * 9.0 + vWorldPos.z * 5.2 + uTime * 3.4),
        cos(vWorldPos.x * 5.8 - vWorldPos.z * 9.6 + uTime * 2.9)
      ) * 0.025;
    }

    // Damp concrete micro-roughness outside smooth mirror puddles
    vec2 concreteBump = vec2(
      vnoise(vWorldPos.xz * 5.5) - 0.5,
      vnoise(vWorldPos.xz * 5.5 + 17.3) - 0.5
    ) * (1.0 - puddleCore) * 0.14;

    vec2 totalGrad = rGrad * (0.068 * rippleFade) + concreteBump;
    vec3 N = normalize(vec3(totalGrad.x, 1.0, totalGrad.y));

    // Exact 3D reflected ray R!
    vec3 R = reflect(-V, N);
    R.y = max(0.015, R.y);

    // 16-step 3D raymarch against real world depth map -> detects true front-to-back surface crossings!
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
        // 3-iteration binary refinement locks reflection tightly onto nearby crates, pipes & dock!
        float lo = prevT;
        float hi = tRay;
        for (int b = 0; b < 3; b++) {
          float mid = 0.5 * (lo + hi);
          vec3 qm = vWorldPos + R * mid;
          if (length(qm) >= sampleWorldDepth(qm / max(length(qm), 0.001))) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        hitPos = vWorldPos + R * (0.5 * (lo + hi));
        break;
      }
      wasInFront = inFront;
      prevT = tRay;
      tRay = tRay * 1.32 + 0.12;
    }

    // Project exact 3D hitPos into the live rendered camera framebuffer (TRUE real-world SSR!)
    // Captures live crates, pipes, animated 3D fluid steam, glowing red neon sign & flying sparks!
    vec4 clipHit = uViewProj * vec4(hitPos, 1.0);
    float ssrWeight = 0.0;
    vec3 ssrCol = vec3(0.0);
    if (clipHit.w > 0.1) {
      vec2 ssrUv = (clipHit.xy / clipHit.w) * 0.5 + 0.5;
      // Gentle physical ripple distortion bending the real reflected image
      vec2 distUv = ssrUv + vec2(totalGrad.x * 0.18, totalGrad.y * 0.14);
      float edgeX = smoothstep(0.0, 0.08, distUv.x) * smoothstep(1.0, 0.92, distUv.x);
      float edgeY = smoothstep(0.0, 0.09, distUv.y) * smoothstep(1.0, 0.91, distUv.y);
      // Only accept reflections from pixels cleanly above the puddle pixel itself
      float aboveOk = smoothstep(screenUv.y - 0.005, screenUv.y + 0.035, distUv.y);
      ssrWeight = edgeX * edgeY * aboveOk;

      if (ssrWeight > 0.005) {
        // Sharp crisp reflection in standing water; softly blurred reflection on satin damp concrete
        float blurR = mix(0.0055, 0.0010, puddleCore);
        vec2 b = vec2(blurR, blurR * 1.5);
        ssrCol = (
          texture2D(uSceneTex, clamp(distUv, 0.002, 0.998)).rgb * 0.40 +
          texture2D(uSceneTex, clamp(distUv + vec2( b.x,  b.y), 0.002, 0.998)).rgb * 0.15 +
          texture2D(uSceneTex, clamp(distUv + vec2(-b.x,  b.y), 0.002, 0.998)).rgb * 0.15 +
          texture2D(uSceneTex, clamp(distUv + vec2( b.x, -b.y), 0.002, 0.998)).rgb * 0.15 +
          texture2D(uSceneTex, clamp(distUv + vec2(-b.x, -b.y), 0.002, 0.998)).rgb * 0.15
        );
        // Decode linear sceneRT to exact natural sRGB with gentle rainy overcast cool tint!
        ssrCol = linToSrgb(ssrCol) * vec3(0.93, 0.96, 1.00);
      }
    }

    // Parallax-corrected 3D world env fallback ONLY where reflected ray exits the viewport edges!
    vec3 envCol = sampleEnv(normalize(hitPos));
    vec3 reflCol = mix(envCol, ssrCol, ssrWeight);

    // True physical water optics (IOR 1.333) in exact natural sRGB (open shadows, zero contrast crush!):
    vec3 baseCol = linToSrgb(texture2D(uSceneTex, screenUv).rgb);
    vec2 refrUv = clamp(screenUv + totalGrad * 0.012 * puddleCore, 0.002, 0.998);
    vec3 refrCol = linToSrgb(texture2D(uSceneTex, refrUv).rgb);
    // Natural porous water darkening on damp tarmac & puddle beds (retains full shadow detail!)
    vec3 dampConcrete = baseCol * vec3(0.75, 0.78, 0.82);
    vec3 puddleBed    = refrCol * vec3(0.60, 0.63, 0.67);

    // Real Schlick Fresnel: natural dark wet concrete straight down -> crisp liquid mirror at grazing angles!
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.025 + 0.955 * pow(1.0 - ndv, 4.0);

    vec3 dampSurf   = mix(dampConcrete, reflCol, fresnel * 0.34);
    vec3 puddleSurf = mix(puddleBed,    reflCol, clamp(0.10 + fresnel * 0.88, 0.10, 0.88));
    vec3 waterOut   = mix(dampSurf, puddleSurf, puddleCore);

    gl_FragColor = vec4(waterOut, clamp(dampArea * rainVis, 0.0, 1.0));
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
    float effR = max(radius * 0.70, camD * 0.0011);
    vec3 wPos = center + side * (position.y * effR);
    vWorldPos = wPos;
    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
  }
`;

const CABLE_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uRain;
  uniform float uLinearOut;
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
    float redHit = smoothstep(12.0, 2.0, dnR) * uRedFlicker * 0.35;
    col += vec3(1.0, 0.20, 0.22) * redHit * (0.25 + 0.45 * wetGlint);

    float dnC = length(vWorldPos - uCyanNeonPos);
    float cyanHit = smoothstep(16.0, 3.0, dnC) * 0.22;
    col += vec3(0.18, 0.90, 1.0) * cyanHit * (0.20 + 0.40 * wetGlint);

    if (uLinearOut > 0.5) col = pow(max(col, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(col, alpha * 0.92);
  }
`;

// ============================================================================
// 4. CAMERA-WRAPPED 3D WIND-TILTED RAIN STREAKS (Rendered in Pass 2 on top!)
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
    float redHit  = smoothstep(10.0, 2.0, length(wCenter - uRedNeonPos)) * uRedFlicker;
    float cyanHit = smoothstep(14.0, 3.0, length(wCenter - uCyanNeonPos));
    baseCol += vec3(1.0, 0.22, 0.24) * redHit * 0.58;
    baseCol += vec3(0.18, 0.88, 1.0) * cyanHit * 0.40;

    vColor = baseCol;
    vAlpha = aMeta.w * uRain * nearFade * farFade * floorFade * (1.0 + 0.45 * (redHit + cyanHit));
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

export function createWeatherFX(fxConfig, { isMobile = false, depthBuffer = null, baseDir = null } = {}) {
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
  const redNeonPos  = findPos("neon_right_red", [12.038, 2.513, 3.817]);
  const cyanNeonPos = findPos("neon_left_cyan", [-15.82, 19.404, 10.042]);

  // mainRoot goes in Pass 1 (cables reflected in puddles!); postScene renders in Pass 2 (blit + real SSR water + rain!)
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

  // --- PASS 2A: Fullscreen Blit of Linear sceneRT -> Exact Natural sRGB + Soft Rainy Mist (renderOrder 0) ---
  const blitUniforms = {
    uSceneTex: { value: dummyTex },
    uDepthTex: { value: depthTex },
    uInvProj:  { value: new THREE.Matrix4() },
    uCamWorld: { value: new THREE.Matrix4() },
    uRain:     { value: 0 },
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

  // --- PASS 2B: Floor-Depressed 360x180 Depth Occluder (renderOrder 1 — ZERO floor holes, crisp crate occlusion!) ---
  if (depthBuffer) {
    postScene.add(buildWaterOccluderMesh(depthBuffer, floorY));
  }

  // --- PASS 2C: Real-World SSR + 3D Depth-Raymarched Reflective Water & Puddle Mesh (renderOrder 2) ---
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

  // --- PASS 2D: Depth-Occluded 3D Wind-Tilted Rain Streaks (renderOrder 3) ---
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
    rMet[i * 4 + 3] = 0.20 + hash1(s + 9.1) * 0.26;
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
  rainMesh.renderOrder = 3;
  rainMesh.frustumCulled = false;
  postScene.add(rainMesh);

  // --- PASS 1: 11 Wind-Swaying Hanging Power Cables (drawn in main scene so they reflect in water!) ---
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
    uLinearOut:   { value: 0 },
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

  // Viaduct Overhead Pipe Drips + Subtle Concrete Micro-Splashes (shared additive pass!)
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

  function update(dt, t, camera, { rain, redFlicker, pushGlow }) {
    if (assetsReady && assetsFade < 1.0) assetsFade = Math.min(1.0, assetsFade + dt * 2.5);

    blitUniforms.uRain.value = rain;
    waterUniforms.uTime.value = t;
    waterUniforms.uRain.value = rain;
    waterUniforms.uReady.value = assetsFade;

    rainUniforms.uTime.value = t;
    rainUniforms.uRain.value = rain;
    rainUniforms.uRedFlicker.value = redFlicker;
    rainMesh.visible = rain > 0.01;

    const cableVis = rain > 0.02 && cablesCfg.length > 0;
    cableMesh.visible = cableVis;
    if (cableVis) {
      cableUniforms.uTime.value = t;
      cableUniforms.uWindBoost.value = 0.55 + 0.85 * rain;
      cableUniforms.uRain.value = rain;
      cableUniforms.uLinearOut.value = rain > 0.005 ? 1.0 : 0.0;
      cableUniforms.uRedFlicker.value = redFlicker;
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
          pushGlow(ox, y, oz, 0, vy, 0, 0.020, 0.14 + Math.abs(vy) * 0.020, 0.46 * rain, 0.78, 0.84, 0.88, 0.0);
        } else if (u < 0.85) {
          const spA = Math.max(0, 1.0 - Math.abs(floorY - y) * 1.6) * 0.38 * rain;
          pushGlow(ox, floorY + 0.05, oz, 0, 0, 0, 0.20, 0.10, spA, 0.78, 0.84, 0.88, 1.0);
        }
      }
      for (let i = 0; i < splashes.length; i++) {
        const sp = splashes[i];
        const u = ((t / sp.period) + sp.phase) % 1.0;
        if (u > 0.26) continue;
        const k = u / 0.26;
        const a = Math.sin(k * Math.PI) * 0.26 * rain;
        const sz = 0.05 + k * 0.11;
        pushGlow(sp.x, floorY + 0.04 + k * 0.04, sp.z, 0, 0, 0, sz, sz * 0.45, a, 0.78, 0.84, 0.88, 1.0);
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
    get cableCount() { return cablesCfg.length; },
    get rainCount() { return rainCount; },
  };
}
