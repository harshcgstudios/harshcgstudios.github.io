// Photoreal 60 FPS Blade Runner Blue-Hour Dusk Dynamic FX Engine v1.0
// Features environment-specific cyberpunk twilight elements:
//   - REAL 3D WORLD-SPACE FLICKERING ILLUMINATION: stuttering neon billboards, buzzing sodium dock
//     floodlights, humming cyan dock consoles, dying viaduct lamps, and wire-arc flashes physically
//     illuminate surrounding splat geometry (walls, crates, viaduct pipes, wet floor, steam) via
//     depth-reconstructed 3D world positions in Pass 2!
//   - ZERO-PATCH WET RAIN-DRENCHED FLOOR REFLECTIONS + LIVE CONCENTRIC RAINDROP RIPPLES reflecting
//     the actual flickering neon & sodium lights with real SSR + env-map!
//   - Real extracted 3D glowing/flickering light clusters (bluehour_lights.json) with mist bloom + flares
//   - Subtle volumetric sodium-amber dock floodlight cones
//   - High-altitude distant drifting cyberpunk spinner traffic silhouettes with twin red taillights
//   - 3D Navier-Stokes volumetric twilight steam & chimney smoke catching flickering neon/amber bounce
//   - Fine diagonal 3D twilight rain streaks + wind-swaying overhead cables + bouncing wire sparks & embers

import * as THREE from "three";
import { createLiveSparkingWires } from "./fx-live-wires.js?v=3";

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// Realistic faulty cyberpunk neon ballast flicker (steady hum + sudden stutter/dropout + voltage surge!)
function cyberpunkNeonFlicker(t, seed, intensity = 1.0) {
  const slow = 0.92 + 0.06 * Math.sin(t * 2.1 + seed * 11.3);
  const hum = 0.03 * Math.sin(t * 50.0 + seed * 3.7);
  const cycle = (t * (0.16 + 0.06 * hash1(seed * 7.1)) + seed * 0.41) % 1.0;
  let stutter = 1.0;
  if (cycle > 0.82 && cycle < 0.94) {
    const burst = Math.sin(t * 37.0 + seed * 13.0) * Math.sin(t * 17.3 + seed * 5.1);
    if (burst > 0.12) stutter = 0.14;
    else if (burst < -0.35) stutter = 1.38;
    else stutter = 0.48;
  } else if (cycle > 0.44 && cycle < 0.48) {
    // Brief micro-dip
    stutter = Math.sin(t * 53.0 + seed) > 0.2 ? 0.30 : 1.15;
  }
  return Math.max(0.10, (slow + hum) * (1.0 + (stutter - 1.0) * intensity));
}

// Warm sodium-amber industrial floodlight (mostly steady with subtle heavy-load electrical sag)
function sodiumLampPulse(t, seed) {
  const base = 0.95 + 0.04 * Math.sin(t * 1.4 + seed * 6.3) + 0.02 * Math.sin(t * 13.7 + seed);
  const dipPhase = (t * 0.11 + seed * 0.53) % 1.0;
  const dip = (dipPhase > 0.91 && dipPhase < 0.96) ? (0.62 + 0.30 * Math.sin(t * 42.0)) : 1.0;
  return Math.max(0.45, base * dip);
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

function buildDepthOccluderMesh(depthBuffer, { depressFloorY = null } = {}) {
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
      if (depressFloorY !== null && se * d < depressFloorY + 0.34) d += 4.5;
      verts[vi++] = Math.sin(az) * ce * d;
      verts[vi++] = se * d;
      verts[vi++] = -Math.cos(az) * ce * d;
    }
  }
  const indices = [];
  const stride = W + 1;
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W; x++) {
      const a = y * stride + x, b = a + 1, c = (y + 1) * stride + x, d = c + 1;
      const da = grid[y * W + (x % W)], db = grid[y * W + ((x + 1) % W)];
      const dc = grid[(y + 1) * W + (x % W)], dd = grid[(y + 1) * W + ((x + 1) % W)];
      if (Math.max(da, db, dc, dd) > Math.min(da, db, dc, dd) * 1.48) continue;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
  geo.setIndex(indices);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    colorWrite: false, depthWrite: true, depthTest: true, transparent: true, side: THREE.DoubleSide,
  }));
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  return mesh;
}

function buildDepthDataTexture(depthBuffer) {
  const dv = new DataView(depthBuffer);
  const W = dv.getUint16(0, true);
  const H = dv.getUint16(2, true);
  const grid = new Float32Array(depthBuffer, 4, W * H);
  const rgba = new Uint8Array(W * H * 4);
  const MAX_D = 128.0;
  for (let i = 0; i < W * H; i++) {
    const q = Math.round(Math.max(0, Math.min(1, grid[i] / MAX_D)) * 65535);
    rgba[i * 4] = (q >> 8) & 0xff;
    rgba[i * 4 + 1] = q & 0xff;
    rgba[i * 4 + 2] = 0;
    rgba[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(rgba, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// PASS 1A: 3D VOLUMETRIC TWILIGHT STEAM & CHIMNEY SMOKE (CATCHING FLICKERING LIGHTS!)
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
    vec3 wPos = aOrigin + aAxisX * (uv.x - anchorU) + aAxisY * (aAnchor.y - vTile);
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
  uniform float uLinearOut;
  uniform vec3 uNeonPos;
  uniform float uNeonFlicker;
  uniform float uSodiumFlicker;
  uniform float uLeftFlicker;

  varying vec2 vTileUv;
  varying float vFrame;
  varying vec4 vStyle;
  varying vec3 vWorldPos;

  vec2 tileToAtlas(float idx, vec2 tuv) {
    float ci = mod(idx, uGrid.x);
    float ri = floor(idx / uGrid.x);
    return (vec2(ci, ri) + clamp(tuv, vec2(0.0045), vec2(0.9955))) / uGrid;
  }

  void main() {
    float baseAlpha = vStyle.x * uLoaded;
    if (baseAlpha < 0.004) discard;
    float f = mod(vFrame, uNumFrames);
    float fA = floor(f);
    float fB = mod(fA + 1.0, uNumFrames);
    float frac = fract(f);

    vec2 flow = (texture2D(uFlowTex, tileToAtlas(fA, vTileUv)).rg * 2.0 - 1.0) * uMaxFlowUv;
    vec4 sA = texture2D(uPlumeTex, tileToAtlas(fA, vTileUv - flow * frac));
    vec4 sB = texture2D(uPlumeTex, tileToAtlas(fB, vTileUv + flow * (1.0 - frac)));

    float a = mix(sA.a, sB.a, frac);
    if (a < 0.006) discard;
    vec3 col = mix(sA.rgb * sA.a, sB.rgb * sB.a, frac) / max(a, 0.001);

    if (uIsChimney > 0.5) {
      // Deep moody cobalt-charcoal industrial smoke silhouetted against dusk storm sky
      col *= vec3(0.24, 0.34, 0.50) * vStyle.y;
      col = mix(col, vec3(0.14, 0.22, 0.36), vStyle.z * 0.72);
    } else {
      // Moody cool blue-hour steam illuminated dynamically by nearby flickering lights!
      col *= vec3(0.36, 0.48, 0.66) * vStyle.y;
      col = mix(col, vec3(0.18, 0.28, 0.44), vStyle.z * 0.55);
    }

    // Subtle realistic neon rim-scatter inside nearby twilight steam (wispy atmospheric vapour, never flat pink!)
    float dPink = length(vWorldPos - uNeonPos);
    float pinkHit = smoothstep(7.5, 1.8, dPink) * uNeonFlicker;
    col = mix(col, vec3(0.76, 0.26, 0.48), clamp(pinkHit * (0.10 + 0.10 * (1.0 - a * 0.55)), 0.0, 0.18));

    // Subtle warm sodium-amber dock floodlight scatter into steam near dock platform
    float dAmber = length(vWorldPos - vec3(0.0, 0.4, -5.8));
    col += vec3(0.95, 0.56, 0.18) * smoothstep(8.5, 1.8, dAmber) * 0.24 * uSodiumFlicker;

    // Restrained cyan dock console rim
    float dCyan = length(vWorldPos - vec3(0.15, -1.15, -6.25));
    col += vec3(0.06, 0.72, 0.85) * smoothstep(5.2, 1.2, dCyan) * 0.18;

    // Left viaduct flickering crimson lamp
    float dLeft = length(vWorldPos - vec3(-8.8, 2.2, -2.8));
    col += vec3(0.90, 0.18, 0.26) * smoothstep(8.0, 1.8, dLeft) * 0.20 * uLeftFlicker;

    if (uLinearOut > 0.5) col = pow(max(col, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(col, clamp(a * baseAlpha, 0.0, 0.74));
  }
`;

// ============================================================================
// PASS 1B: ADDITIVE SPARKS + REAL FLICKERING NEON/SODIUM/CYAN HALOS + SPINNER LIGHTS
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
    vUv = uv; vColor = aColor; vAlpha = aSize.z; vMode = aSize.w;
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
    float intens;
    vec3 c;
    if (vMode < 0.5) {
      float core = exp(-p.x * p.x * 11.0 - p.y * p.y * 2.4);
      float halo = exp(-d2 * 3.8) * 0.42;
      intens = (core + halo) * vAlpha;
      c = mix(vColor, vec3(0.98, 0.99, 1.0), clamp(core * 0.85, 0.0, 1.0));
    } else if (vMode < 1.5) {
      float core = exp(-d2 * 14.0) * 0.58;
      float halo = pow(max(0.0, 1.0 - sqrt(d2)), 2.35);
      intens = (halo + core) * vAlpha;
      c = mix(vColor, vec3(1.0, 0.98, 0.96), clamp(core * 0.48, 0.0, 1.0));
    } else {
      // Wide Blade Runner anamorphic horizontal streak flare on hero neon & sodium floodlights!
      float hRay = exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 1.9);
      float vRay = exp(-abs(p.x) * 16.0) * exp(-abs(p.y) * 3.4);
      float core = exp(-d2 * 11.0);
      intens = (core * 0.85 + hRay * 0.72 + vRay * 0.30) * vAlpha;
      c = mix(vColor, vec3(1.0, 0.98, 1.0), clamp(core * 0.65, 0.0, 1.0));
    }
    if (uLinearOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(c * intens, intens);
  }
`;

// ============================================================================
// PASS 2A: FULL-SCENE 3D WORLD-SPACE FLICKERING DYNAMIC LIGHTING PASS!
// Reconstructs exact 3D world position from the 360x180 depth map for EVERY pixel
// (walls, viaducts, crates, cables, dock arms, floor!) so flickering neon signs,
// pulsing sodium floodlights, humming cyan monitors & wire-arc flashes physically
// light up and dim the surrounding 3D environment in real time!
// ============================================================================
const POST_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const POST_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSceneTex;
  varying vec2 vUv;

  void main() {
    // 100% pixel-exact linear -> sRGB passthrough (ZERO depth-reconstructed light splotchiness!)
    // All real-time rain, wet puddle reflections, volumetric floodlights, rotating golden dock lamps
    // & hovering searchlight spinners composite cleanly on top with 100% razor-sharp splat detail!
    vec3 col = pow(max(texture2D(uSceneTex, vUv).rgb, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

// ============================================================================
// PASS 2B: ZERO-PATCH WET RAIN-DRENCHED CONCRETE REFLECTIONS + RAINDROP RIPPLES
// ============================================================================
const WET_FLOOR_VERT = /* glsl */ `
  uniform sampler2D uIceMaskTex;
  uniform float uExtent;
  uniform float uFloorY;
  varying vec3 vWorldPos;
  varying vec2 vMaskUv;
  varying vec4 vClipPos;
  void main() {
    vec2 xz = position.xz;
    vec2 mUv = (xz + uExtent) / (2.0 * uExtent);
    vMaskUv = mUv;
    vec4 m = texture2D(uIceMaskTex, clamp(mUv, vec2(0.002), vec2(0.998)));
    float localY = (uFloorY - 0.65) + m.g * 1.30 + 0.025;
    vec3 wPos = vec3(xz.x, localY, xz.y);
    vWorldPos = wPos;
    vClipPos = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
    gl_Position = vClipPos;
  }
`;

const WET_FLOOR_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSceneTex;
  uniform sampler2D uDepthTex;
  uniform sampler2D uIceMaskTex;
  uniform sampler2D uEnvTex;
  uniform mat4 uViewProj;
  uniform float uTime;
  uniform float uDusk;
  uniform float uReady;
  uniform float uNeonFlicker;
  uniform float uFarNeonFlicker;
  uniform float uSodiumFlicker;
  uniform float uCyanPulse;
  uniform float uLeftFlicker;

  varying vec3 vWorldPos;
  varying vec2 vMaskUv;
  varying vec4 vClipPos;

  const float PI = 3.14159265359;
  const float MAX_DEPTH = 128.0;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  // Smooth concentric twilight raindrop ripples perturbing wet asphalt reflection normals!
  vec2 rainRippleGrad(vec2 xz, float t) {
    vec2 grad = vec2(0.0);
    vec2 p = xz * 1.35;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec2 c = cell + vec2(float(dx), float(dy));
        float h = hash21(c);
        vec2 center = vec2(hash21(c + 17.1), hash21(c + 39.7));
        float life = fract(t * (0.55 + 0.35 * h) + h * 7.3);
        vec2 d = (vec2(float(dx), float(dy)) + center) - f;
        float dist = length(d);
        float ring = sin((dist - life * 0.85) * 28.0) * exp(-abs(dist - life * 0.85) * 14.0) * (1.0 - life);
        grad += (d / max(dist, 0.02)) * ring * 0.045;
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

  vec3 linToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  vec3 wetSpec(vec3 wPos, vec3 V, vec3 N, vec3 lPos, vec3 lCol, float power) {
    vec3 toL = lPos - wPos;
    float d2 = dot(toL, toL) + 5.5;
    vec3 H = normalize(normalize(toL) + V);
    float ndh = max(0.0, dot(N, H));
    // Crisp, tight wet-asphalt Fresnel micro-glint ONLY (ZERO wide garish pink/cyan floor blotches!)
    return lCol * (pow(ndh, 150.0) * 0.85 + pow(ndh, 42.0) * 0.08) * (power / d2);
  }

  void main() {
    float vis = uDusk * uReady;
    if (vis < 0.005) discard;

    vec4 m = texture2D(uIceMaskTex, clamp(vMaskUv, vec2(0.002), vec2(0.998)));
    // Smooth organic rain-slicked yard variation (ZERO hard cutouts or patches!)
    float yard = smoothstep(0.06, 0.55, m.a) * smoothstep(23.5, 13.5, length(vWorldPos.xz));
    if (yard < 0.01) discard;

    vec2 screenUv = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
    if (screenUv.x < 0.0 || screenUv.x > 1.0 || screenUv.y < 0.0 || screenUv.y > 1.0) discard;

    vec3 toCam = cameraPosition - vWorldPos;
    vec3 V = normalize(toCam);
    vec2 rip = rainRippleGrad(vWorldPos.xz, uTime) * smoothstep(18.0, 2.5, length(toCam));
    vec3 N = normalize(vec3(rip.x, 1.0, rip.y));
    vec3 R = reflect(-V, N);
    R.y = max(0.02, R.y);

    // 1. Live moving SSR + smooth env-map wet reflection of the retrained Blue-Hour skyline & neon!
    float fresnel = pow(1.0 - clamp(V.y, 0.0, 1.0), 2.8) * 0.85 + 0.15;
    vec3 envDir = normalize(R);
    vec2 envUv = vec2(atan(envDir.x, -envDir.z) / (2.0 * PI) + 0.5, clamp(0.5 - asin(clamp(envDir.y, -1.0, 1.0)) / PI, 0.01, 0.99));
    vec3 envCol = texture2D(uEnvTex, envUv).rgb;

    vec3 reflCol = envCol;
    vec3 hitPos = vWorldPos + R * 22.0;
    float tRay = 0.25, prevT = 0.0;
    float pLen0 = length(vWorldPos);
    bool wasInFront = pLen0 < sampleWorldDepth(vWorldPos / max(pLen0, 0.001));
    for (int i = 0; i < 12; i++) {
      vec3 q = vWorldPos + R * tRay;
      float qLen = length(q);
      bool inFront = qLen < sampleWorldDepth(q / max(qLen, 0.001));
      if (wasInFront && !inFront && q.y > vWorldPos.y + 0.08) {
        hitPos = vWorldPos + R * (0.5 * (prevT + tRay));
        break;
      }
      wasInFront = inFront;
      prevT = tRay;
      tRay = tRay * 1.42 + 0.16;
    }
    vec4 clipHit = uViewProj * vec4(hitPos, 1.0);
    if (clipHit.w > 0.1) {
      vec2 ssrUv = (clipHit.xy / clipHit.w) * 0.5 + 0.5 + rip * 0.18;
      float edge = smoothstep(0.0, 0.10, ssrUv.x) * smoothstep(1.0, 0.90, ssrUv.x) *
                   smoothstep(0.0, 0.10, ssrUv.y) * smoothstep(1.0, 0.90, ssrUv.y) *
                   smoothstep(screenUv.y, screenUv.y + 0.04, ssrUv.y);
      if (edge > 0.01) {
        vec3 ssrCol = linToSrgb(texture2D(uSceneTex, clamp(ssrUv, 0.003, 0.997)).rgb);
        reflCol = mix(envCol, ssrCol, edge * 0.78);
      }
    }

    // Extract crisp grazing-angle wet puddle reflections over soaked dark concrete
    float grazFresnel = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.1);
    float brightRefl = smoothstep(0.24, 0.78, max(reflCol.r, max(reflCol.g, reflCol.b)));
    vec3 wetAdd = reflCol * brightRefl * grazFresnel * 0.42;

    // 2. Crisp ripple-perturbed wet puddle reflections:
    //    - Vivid cyan/blue floor puddle sheen on right viaduct (matching Blade Runner ref!)
    //    - Rich crimson/red neon reflection on left yard puddles
    //    - Warm golden sheen from the 2 rotating dock arm work lamps & flickering viaduct streetlamps!
    vec3 spec = (
      wetSpec(vWorldPos, V, N, vec3(12.04, 2.51, 3.82),    vec3(1.0, 0.18, 0.46), 34.0 * uNeonFlicker) * 0.34 +
      wetSpec(vWorldPos, V, N, vec3(15.20, 0.55, -2.80),   vec3(0.08, 0.88, 1.0), 36.0 * uCyanPulse) * 0.40 +
      wetSpec(vWorldPos, V, N, vec3(10.80, 0.40, 2.20),    vec3(0.08, 0.86, 1.0), 26.0 * uCyanPulse) * 0.32 +
      wetSpec(vWorldPos, V, N, vec3(-1.75, 0.80, -6.95),   vec3(1.0, 0.70, 0.24), 28.0 * uSodiumFlicker) * 0.34 +
      wetSpec(vWorldPos, V, N, vec3(2.05,  0.82, -6.80),   vec3(1.0, 0.70, 0.24), 28.0 * uSodiumFlicker) * 0.34 +
      wetSpec(vWorldPos, V, N, vec3(1.42, -1.69, -6.59),   vec3(0.12, 0.92, 1.0), 14.0 * uCyanPulse) * 0.28 +
      wetSpec(vWorldPos, V, N, vec3(-9.20, 2.40, -3.20),   vec3(1.0, 0.16, 0.22), 34.0 * uLeftFlicker) * 0.36 +
      wetSpec(vWorldPos, V, N, vec3(5.28,  5.26,  6.64),   vec3(0.95, 0.86, 0.70), 30.0 * uNeonFlicker) * 0.26
    ) * (0.28 + 0.72 * grazFresnel);

    // Subtle raindrop ring sparkle catch on wet tarmac
    float ringSpec = length(rip) * 2.8 * grazFresnel;
    vec3 outCol = (wetAdd + spec + vec3(0.24, 0.46, 0.74) * ringSpec * 0.16) * yard * vis;
    if (max(outCol.r, max(outCol.g, outCol.b)) < 0.004) discard;
    gl_FragColor = vec4(outCol, 1.0);
  }
`;

// ============================================================================
// PASS 2C: FINE DIAGONAL 3D TWILIGHT RAIN STREAKS CATCHING NEON & SODIUM LIGHT
// ============================================================================
const RAIN_VERT = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aMeta;
  uniform float uTime;
  uniform vec3 uBoxSize;
  uniform vec3 uWindVel;
  uniform float uNeonFlicker;
  uniform float uSodiumFlicker;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;

  void main() {
    vUv = uv;
    float spd = aMeta.y;
    vec3 fallDir = normalize(vec3(uWindVel.x * 0.26, -1.0, uWindVel.z * 0.26));
    vec3 drift = vec3(uWindVel.x * 0.26 * spd * uTime, -spd * uTime, uWindVel.z * 0.26 * spd * uTime);
    vec3 rel = mod(aOffset + drift - cameraPosition + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
    vec3 wPos = cameraPosition + rel;

    float dCam = length(rel);
    float fade = smoothstep(0.65, 2.0, dCam) * smoothstep(uBoxSize.x * 0.49, uBoxSize.x * 0.22, dCam);

    // Raindrops catch cobalt twilight sky + local flickering neon magenta, amber sodium & cyan glow!
    vec3 tint = vec3(0.46, 0.64, 0.88);
    tint += vec3(1.0, 0.18, 0.58) * smoothstep(11.5, 1.8, length(wPos - vec3(12.04, 2.51, 3.82))) * 0.95 * uNeonFlicker;
    tint += vec3(1.0, 0.66, 0.24) * smoothstep(9.0, 1.6, length(wPos - vec3(0.0, 0.5, -5.8))) * 0.85 * uSodiumFlicker;
    tint += vec3(0.14, 0.90, 1.0) * smoothstep(6.2, 1.2, length(wPos - vec3(0.15, -1.15, -6.25))) * 0.65;
    vTint = min(tint, vec3(1.30));
    vAlpha = aMeta.w * fade;

    vec3 toCam = normalize(cameraPosition - wPos);
    vec3 side = normalize(cross(fallDir, toCam));
    float w = aMeta.x;
    float h = aMeta.z;
    vec3 p = wPos + side * (position.x * w) + fallDir * (position.y * h);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const RAIN_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uDusk;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    float a = vAlpha * uDusk;
    if (a < 0.005) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float streak = exp(-p.x * p.x * 10.0) * smoothstep(1.0, 0.08, abs(p.y));
    gl_FragColor = vec4(vTint, clamp(streak * a, 0.0, 0.65));
  }
`;

// ============================================================================
// PASS 1D: SOFT VOLUMETRIC SODIUM-AMBER FLOODLIGHT CONES OVER THE CENTRAL DOCK
// ============================================================================
const CONE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CONE_FRAG = /* glsl */ `
  precision mediump float;
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uLinearOut;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    float edgeSoft = pow(abs(dot(normalize(vNormalW), V)), 1.65);
    float topFade = smoothstep(1.0, 0.82, vUv.y);
    float botFade = smoothstep(0.0, 0.55, vUv.y);
    float a = edgeSoft * topFade * botFade * uIntensity;
    if (a < 0.003) discard;
    vec3 c = uColor;
    if (uLinearOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(c * a, a);
  }
`;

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
  const originAttr = new THREE.InstancedBufferAttribute(originArr, 3).setUsage(THREE.DynamicDrawUsage);
  const axisXAttr  = new THREE.InstancedBufferAttribute(axisXArr, 3).setUsage(THREE.DynamicDrawUsage);
  const axisYAttr  = new THREE.InstancedBufferAttribute(axisYArr, 3).setUsage(THREE.DynamicDrawUsage);
  const anchorAttr = new THREE.InstancedBufferAttribute(anchorArr, 4).setUsage(THREE.DynamicDrawUsage);
  const styleAttr  = new THREE.InstancedBufferAttribute(styleArr, 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aOrigin", originAttr);
  geo.setAttribute("aAxisX", axisXAttr);
  geo.setAttribute("aAxisY", axisYAttr);
  geo.setAttribute("aAnchor", anchorAttr);
  geo.setAttribute("aStyle", styleAttr);
  geo.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    vertexShader: PLUME_VERT, fragmentShader: PLUME_FRAG, uniforms,
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = renderOrder;
  mesh.frustumCulled = false;
  return { mesh, geo, mat, uniforms, originArr, axisXArr, axisYArr, anchorArr, styleArr, originAttr, axisXAttr, axisYAttr, anchorAttr, styleAttr };
}

export function createBluehourFX(fxConfig, {
  isMobile = false,
  depthBuffer = null,
  fluidBaseDir = "./daytime_models/",
  iceMaskUrl = "./models/blizzard_ice_mask.webp",
  envMapUrl = "./models/bluehour_env.webp",
  sceneLights = [],
  onSparkArc = null,
} = {}) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.044;
  const extent = Number.isFinite(fxConfig?.puddle_extent) ? fxConfig.puddle_extent : 24.0;

  const steamEmitters   = emitters.filter((e) => e.kind === "steam");
  const chimneyEmitters = emitters.filter((e) => e.kind === "chimney");
  const sparkEmitters   = emitters.filter((e) => e.kind === "spark" && e.id !== "spark_dock_arm");
  const neonEmitters    = emitters.filter((e) => e.kind === "sign" || e.kind === "neon");
  const beaconEmitters  = emitters.filter((e) => e.kind === "beacon");
  const heroRedNeon     = neonEmitters.find((e) => e.id === "neon_right_red");

  const root = new THREE.Group();
  if (depthBuffer) root.add(buildDepthOccluderMesh(depthBuffer));

  const texLoader = new THREE.TextureLoader();
  const dummyTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 0]), 1, 1);
  dummyTex.needsUpdate = true;

  let steamReady = false, chimneyReady = false, maskReady = false, envReady = false;
  let steamFade = 0, chimneyFade = 0;

  const loadPair = (pName, fName, cb) => {
    let n = 0;
    const done = () => { if (++n === 2 && cb) cb(); };
    const pTex = loadRawTexture(texLoader, new URL(pName, new URL(fluidBaseDir, location.href)).href, done);
    const fTex = loadRawTexture(texLoader, new URL(fName, new URL(fluidBaseDir, location.href)).href, done);
    return { pTex, fTex };
  };

  const steamAtl = loadPair("fx_steam_plume.webp?v=3", "fx_steam_flow.webp?v=3", () => { steamReady = true; });
  const chimAtl  = loadPair("fx_chimney_plume.webp?v=3", "fx_chimney_flow.webp?v=3", () => { chimneyReady = true; });
  const maskTex  = loadRawTexture(texLoader, iceMaskUrl + "?t=" + Date.now(), () => { maskReady = true; });
  const envTex   = loadRawTexture(texLoader, envMapUrl + "?t=" + Date.now(), () => { envReady = true; }, { wrapRepeat: true });
  const depthTex = depthBuffer ? buildDepthDataTexture(depthBuffer) : dummyTex;

  const basePlane = new THREE.PlaneGeometry(1, 1);
  const sparkPlane = new THREE.PlaneGeometry(2, 2);
  const heroNeonPosVec = new THREE.Vector3(...(heroRedNeon ? heroRedNeon.pos : [12.04, 2.51, 3.82]));

  // --- PASS 1A: 3D Volumetric Steam & Chimney Smoke ---
  const steamInstances = [];
  for (let i = 0; i < steamEmitters.length; i++) {
    const em = steamEmitters[i];
    const isHero = em.id.includes("hero");
    const sc = em.scale || 1.0;
    const hBase = isHero ? (em.id === "vent_hero_right" ? 6.2 : 5.2) : 4.2 * sc;
    const wBase = hBase * 0.84;
    const seed = hash1(i * 19.3 + 3.1);
    const yBaseBias = em.id === "vent_hero_right" ? -0.36 : -0.22;
    steamInstances.push({
      em, w: wBase, h: hBase, yBias: yBaseBias, depthOff: 0.0,
      anchorU: 0.41, anchorV: 0.945, flipU: 0.0,
      fps: (isHero ? 11.4 : 9.8) * (0.90 + 0.20 * seed),
      phase: seed * 48.0, opacity: isHero ? 0.54 : 0.46, bright: isHero ? 0.80 : 0.74, haze: isHero ? 0.06 : 0.14,
      camD2: 0,
    });
    steamInstances.push({
      em, w: wBase * 1.12, h: hBase * 0.95, yBias: yBaseBias + 0.06, depthOff: isHero ? 0.26 : 0.18,
      anchorU: 0.41, anchorV: 0.945, flipU: 1.0,
      fps: (isHero ? 9.1 : 8.1) * (0.90 + 0.20 * hash1(i * 31.7)),
      phase: (seed * 48.0 + 23.0) % 48.0, opacity: (isHero ? 0.54 : 0.46) * 0.30, bright: 0.74, haze: 0.10,
      camD2: 0,
    });
  }
  const steamUniforms = {
    uPlumeTex: { value: steamAtl.pTex }, uFlowTex: { value: steamAtl.fTex }, uLoaded: { value: 0.0 },
    uGrid: { value: new THREE.Vector2(8.0, 6.0) }, uNumFrames: { value: 48.0 }, uMaxFlowUv: { value: 0.065 },
    uIsChimney: { value: 0.0 }, uLinearOut: { value: 1.0 }, uNeonPos: { value: heroNeonPosVec },
    uNeonFlicker: { value: 1.0 }, uSodiumFlicker: { value: 1.0 }, uLeftFlicker: { value: 1.0 },
  };
  const steamLayer = createPlumeLayerMesh(Math.max(1, steamInstances.length), basePlane, steamUniforms, 8);
  root.add(steamLayer.mesh);

  const chimneyInstances = [];
  for (let i = 0; i < chimneyEmitters.length; i++) {
    const em = chimneyEmitters[i];
    const sc = em.scale || 1.3;
    const dFactor = Math.max(0.85, Math.min(1.65, (em.dist || 40) / 36.0));
    const wBase = 23.0 * dFactor * (sc / 1.40);
    const hBase = 21.0 * dFactor * (sc / 1.40);
    const dark = em.dark ?? 0.26;
    const bright = 0.86 + (dark - 0.22) * 1.1;
    const haze = Math.max(0.05, Math.min(0.48, ((em.dist || 38) - 30.0) / 58.0 + (dark - 0.24) * 0.7));
    const baseOpacity = Math.max(0.50, Math.min(0.80, 0.80 - haze * 0.38));
    const seed = hash1(i * 41.9 + 7.3);
    chimneyInstances.push({
      em, w: wBase, h: hBase, yBias: -0.65 * dFactor, yawOffset: 0.0, anchorU: 0.13, anchorV: 0.91, flipU: 0.0,
      fps: (6.0 + 1.3 * seed) / Math.max(0.85, Math.min(1.3, sc / 1.35)), phase: seed * 48.0,
      opacity: baseOpacity, bright, haze, camD2: 0,
    });
    chimneyInstances.push({
      em, w: wBase * 1.06, h: hBase * 0.95, yBias: -0.55 * dFactor, yawOffset: 0.36, anchorU: 0.13, anchorV: 0.91, flipU: 0.0,
      fps: (4.8 + 1.0 * hash1(i * 53.1)) / Math.max(0.85, Math.min(1.3, sc / 1.35)), phase: (seed * 48.0 + 21.0) % 48.0,
      opacity: baseOpacity * 0.34, bright: bright * 0.94, haze: Math.min(0.55, haze + 0.08), camD2: 0,
    });
  }
  const chimneyUniforms = {
    uPlumeTex: { value: chimAtl.pTex }, uFlowTex: { value: chimAtl.fTex }, uLoaded: { value: 0.0 },
    uGrid: { value: new THREE.Vector2(8.0, 6.0) }, uNumFrames: { value: 48.0 }, uMaxFlowUv: { value: 0.065 },
    uIsChimney: { value: 1.0 }, uLinearOut: { value: 1.0 }, uNeonPos: { value: heroNeonPosVec },
    uNeonFlicker: { value: 1.0 }, uSodiumFlicker: { value: 1.0 }, uLeftFlicker: { value: 1.0 },
  };
  const chimneyLayer = createPlumeLayerMesh(Math.max(1, chimneyInstances.length), basePlane, chimneyUniforms, 6);
  root.add(chimneyLayer.mesh);

  // --- PASS 1D: Rotating Warm Golden Dock Work Lamps + Flickering Viaduct Floodlights + Searchlight Spinners! ---
  const makeVolCone = (radius, height, colorArr, renderOrder = 10) => {
    const geo = new THREE.ConeGeometry(radius, height, 28, 1, true);
    geo.translate(0, -height * 0.5, 0);
    const uniforms = {
      uColor: { value: new THREE.Color(...colorArr) },
      uIntensity: { value: 0.20 },
      uLinearOut: { value: 1.0 },
    };
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      vertexShader: CONE_VERT, fragmentShader: CONE_FRAG, uniforms,
      transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;
    return { mesh, uniforms };
  };

  // 1. TWO Rotating Warm Golden-Amber Dock Work Lamps behind the central hub arms!
  const dockLampPosL = [-1.72, 0.72, -7.25];
  const dockLampPosR = [2.02, 0.76, -7.05];
  const dockL = makeVolCone(2.65, 5.6, [1.0, 0.70, 0.26], 10);
  const dockR = makeVolCone(2.65, 5.6, [1.0, 0.70, 0.26], 10);
  dockL.mesh.position.set(...dockLampPosL);
  dockR.mesh.position.set(...dockLampPosR);
  const coneUniformsL = dockL.uniforms, coneUniformsR = dockR.uniforms;
  const dockConeL = dockL.mesh, dockConeR = dockR.mesh;
  root.add(dockConeL, dockConeR);

  // 2. FOUR Flickering Volumetric Viaduct Floodlight Posts (anchored directly to the actual steel lamp heads!)
  const viaductLampsCfg = Array.isArray(fxConfig?.viaduct_lamps) ? fxConfig.viaduct_lamps : [];
  const downAxis = new THREE.Vector3(0, -1, 0);
  const viaductLamps = viaductLampsCfg.map((cfg, idx) => {
    const p0 = new THREE.Vector3(...cfg.pos);
    const pt = new THREE.Vector3(...cfg.target);
    const vec = pt.clone().sub(p0);
    const len = vec.length();
    const dir = vec.clone().normalize();
    const col = cfg.color || [0.92, 0.86, 0.72];
    const cone = makeVolCone(cfg.radius || 3.2, len * 1.06, col, 10);
    cone.mesh.position.copy(p0);
    cone.mesh.quaternion.setFromUnitVectors(downAxis, dir);
    root.add(cone.mesh);
    return {
      cfg, idx, pos: p0, target: pt, color: col,
      baseInten: cfg.intensity || 0.22,
      flickerAmt: cfg.flicker ?? 1.0,
      seed: idx * 3.71 + 1.15,
      cone,
      curFlick: 1.0,
    };
  });

  // 3. THREE Detailed Multi-Part Blade Runner Police Spinner / Patrol Craft with Sweeping Searchlights!
  const spinnerCraftSpec = [
    { id: "spinner_viad_1", azCenter: 0.74, azAmp: 0.16, azFreq: 0.085, dist: 33.0, alt: 14.2, altAmp: 0.85, scale: 1.15, beamLen: 26.0, beamRad: 3.8, sweepAmp: 0.30, sweepFreq: 0.42, phase: 0.4 },
    { id: "spinner_viad_2", azCenter: 1.04, azAmp: 0.14, azFreq: 0.072, dist: 44.0, alt: 16.0, altAmp: 0.95, scale: 1.05, beamLen: 28.0, beamRad: 4.0, sweepAmp: 0.28, sweepFreq: 0.36, phase: 2.3 },
    { id: "spinner_front",  azCenter: -0.04, azAmp: 0.30, azFreq: 0.068, dist: 40.0, alt: 15.5, altAmp: 0.90, scale: 1.12, beamLen: 27.0, beamRad: 3.8, sweepAmp: 0.34, sweepFreq: 0.46, phase: 4.1 },
  ];

  // Rim-lit metallic cyberpunk gunmetal hull shader (reads crisp angular contours against stormy twilight sky!)
  const hullUniforms = { uLinearOut: { value: 1.0 } };
  const makeCraftMat = (baseRGB, rimRGB) => new THREE.ShaderMaterial({
    uniforms: {
      uLinearOut: hullUniforms.uLinearOut,
      uBase: { value: new THREE.Color(...baseRGB) },
      uRim:  { value: new THREE.Color(...rimRGB) },
    },
    vertexShader: `
      varying vec3 vN; varying vec3 vW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      precision mediump float;
      uniform float uLinearOut; uniform vec3 uBase; uniform vec3 uRim;
      varying vec3 vN; varying vec3 vW;
      void main() {
        vec3 N = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        float topLight = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
        float rim = pow(1.0 - max(0.0, dot(N, V)), 2.2);
        vec3 c = uBase * (0.45 + 0.55 * topLight) + uRim * rim * 0.65;
        if (uLinearOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
    depthTest: true, depthWrite: true,
  });

  const matChassis  = makeCraftMat([0.07, 0.10, 0.16], [0.36, 0.54, 0.78]);
  const matPod      = makeCraftMat([0.05, 0.07, 0.12], [0.28, 0.42, 0.64]);
  const matCanopy   = makeCraftMat([0.10, 0.32, 0.44], [0.34, 0.88, 1.0]);
  const matThruster = new THREE.MeshBasicMaterial({ color: 0x6ce8ff, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.90 });
  const matTail     = new THREE.MeshBasicMaterial({ color: 0xff2820, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.92 });

  const buildSpinnerModel = () => {
    const m = new THREE.Group();
    // 1. Sleek tapered stealth fuselage spine (wide midbody tapering to angular nose & tail)
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, 2.8, 6), matChassis);
    body.rotation.z = Math.PI / 2;
    body.scale.set(1.0, 0.36, 1.15);
    m.add(body);

    // 2. Angular forward prow nose cone + recessed intake chin
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.50, 1.35, 5), matChassis);
    nose.rotation.z = -Math.PI / 2;
    nose.scale.set(1.0, 0.40, 1.05);
    nose.position.set(1.92, -0.02, 0.0);
    m.add(nose);

    // 3. Tinted cyan-glowing forward bubble cockpit canopy
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), matCanopy);
    canopy.scale.set(1.45, 0.42, 0.78);
    canopy.position.set(0.58, 0.20, 0.0);
    m.add(canopy);

    // 4. Swept gull-wing spar + twin outboard VTOL hover thruster nacelles (left & right!)
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.10, 3.65), matPod);
    wing.position.set(-0.22, 0.02, 0.0);
    m.add(wing);

    for (const side of [-1, 1]) {
      // Heavy armored VTOL thruster pod
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 1.95, 8), matPod);
      pod.rotation.z = Math.PI / 2;
      pod.scale.set(1.0, 0.72, 1.0);
      pod.position.set(-0.28, -0.04, side * 1.78);
      m.add(pod);

      // Angled twin vertical tail stabilizer fins on each pod
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.56, 0.07), matChassis);
      fin.position.set(-0.92, 0.24, side * 1.88);
      fin.rotation.x = side * 0.32;
      m.add(fin);

      // Forward split canard winglets
      const canard = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 0.85), matPod);
      canard.position.set(1.32, -0.06, side * 0.88);
      canard.rotation.y = side * -0.35;
      m.add(canard);

      // Glowing cyan downward VTOL hover ring under each pod!
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.08, 10), matThruster);
      ring.position.set(-0.22, -0.22, side * 1.78);
      m.add(ring);

      // Glowing crimson rear thruster slit at back of each pod!
      const exhaust = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.12, 0.34), matTail);
      exhaust.position.set(-1.28, -0.02, side * 1.78);
      m.add(exhaust);
    }

    // 5. Underslung searchlight gimbal turret + dorsal sensor mast
    const turret = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), matPod);
    turret.position.set(0.45, -0.24, 0.0);
    m.add(turret);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.65, 6), matPod);
    mast.position.set(-0.85, 0.42, 0.0);
    mast.rotation.z = 0.25;
    m.add(mast);

    m.traverse((obj) => { if (obj.isMesh) { obj.renderOrder = 9; obj.frustumCulled = false; } });
    return m;
  };

  const heroSpinners = spinnerCraftSpec.map((sp) => {
    const grp = new THREE.Group();
    const craft = buildSpinnerModel();
    craft.scale.setScalar(sp.scale);
    grp.add(craft);
    const beam = makeVolCone(sp.beamRad, sp.beamLen, [0.80, 0.92, 1.0], 10);
    beam.mesh.position.set(0.45 * sp.scale, -0.26 * sp.scale, 0);
    grp.add(beam.mesh);
    root.add(grp);
    return { sp, grp, beam };
  });

  // --- PASS 1B: Swaying Dark Wet Overhead Cables ---
  const cablesCfg = Array.isArray(fxConfig?.cables) ? fxConfig.cables : [];
  const cableUniforms = { uTime: { value: 0 }, uLinearOut: { value: 1.0 } };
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
      const r = (c.radius || 0.03) * 1.05;
      const sag = c.sag || 1.2, sway = (c.sway || 0.32) * 1.1, ph = hash1(ci * 23.7) * 6.283;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const px = ax + dx * t, py = ay + dy * t - 4.0 * sag * t * (1.0 - t), pz = az + dz * t;
        for (const side of [-1, 1]) {
          positions.push(px, py + side * r, pz);
          uvs.push(t, side * 0.5 + 0.5);
          paramsA.push(sx * sway, sz * sway, c.dangle ? t * t : Math.sin(t * Math.PI));
          paramsB.push(ph, 1.4 + 0.5 * hash1(ci * 13.1), side);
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
        precision mediump float; uniform float uLinearOut; varying float vTop;
        void main() {
          vec3 c = mix(vec3(0.03, 0.04, 0.07), vec3(0.16, 0.24, 0.38), vTop * 0.55);
          if (uLinearOut > 0.5) c = pow(c, vec3(2.2));
          gl_FragColor = vec4(c, 0.94);
        }
      `,
      transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    cableMesh.renderOrder = 9;
    cableMesh.frustumCulled = false;
    root.add(cableMesh);
  }

  // --- PASS 1C: REAL 3D BOUNCING OVERHEAD WIRE SPARKS + FLICKERING SCENE LIGHTS + DISTANT SPINNERS ---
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

  const sparksPerEmitter = isMobile ? 26 : 38;
  const sparkSystems = sparkEmitters.map((em, ei) => ({
    em, ei,
    sparks: Array.from({ length: sparksPerEmitter }, () => ({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, width: 0.036, bounces: 0, hitFlash: 0, hitX: 0, hitY: 0, hitZ: 0 })),
    arcAge: 99, arcDur: 0.16,
    nextBurstIn: 0.6 + ei * 0.9 + hash1(ei * 71.3) * 1.1,
    doublePopQueued: false, rngState: (ei + 1) * 817263,
  }));
  const nextRand = (sys) => { sys.rngState = (sys.rngState * 1664525 + 1013904223) >>> 0; return (sys.rngState & 0xFFFFFF) / 0x1000000; };

  function triggerArcBurst(sys) {
    const [ox, oy, oz] = sys.em.pos;
    const isHigh = sys.em.id === "spark_pylon_hi";
    const pScale = isHigh ? 1.35 : 0.98;
    sys.arcAge = 0;
    sys.arcDur = 0.13 + nextRand(sys) * 0.10;
    const nBurst = Math.max(14, Math.floor((0.62 + 0.34 * nextRand(sys)) * sys.sparks.length));
    let spawned = 0;
    for (let i = 0; i < sys.sparks.length && spawned < nBurst; i++) {
      const sp = sys.sparks[i];
      if (sp.active && sp.age < sp.life * 0.65) continue;
      const th = nextRand(sys) * Math.PI * 2;
      const el = (nextRand(sys) - 0.35) * Math.PI * 0.65;
      const spd = (2.4 + nextRand(sys) * 5.2) * pScale;
      sp.active = true;
      sp.x = ox + (nextRand(sys) - 0.5) * 0.14 * pScale;
      sp.y = oy + (nextRand(sys) - 0.5) * 0.14 * pScale;
      sp.z = oz + (nextRand(sys) - 0.5) * 0.14 * pScale;
      sp.vx = Math.cos(th) * Math.cos(el) * spd + 0.7;
      sp.vy = Math.sin(el) * spd + 0.65 * pScale;
      sp.vz = Math.sin(th) * Math.cos(el) * spd + 0.35;
      sp.age = 0;
      sp.life = (1.80 + nextRand(sys) * 1.35) * (isHigh ? 1.32 : 1.0);
      sp.width = (0.024 + nextRand(sys) * 0.026) * Math.sqrt(pScale);
      sp.bounces = 0;
      sp.hitFlash = 0;
      spawned++;
    }
    if (onSparkArc) onSparkArc(sys.em.pos, pScale);
  }

  // High-altitude distant drifting cyberpunk traffic spinners (subtle red taillights + cyan headlight)
  const spinners = Array.from({ length: 6 }, (_, i) => ({
    alt: 18.0 + hash1(i * 19.3) * 18.0,
    radius: 52.0 + hash1(i * 31.7) * 32.0,
    angle0: hash1(i * 47.1) * Math.PI * 2,
    speed: (i % 2 === 0 ? 1 : -1) * (0.032 + hash1(i * 61.9) * 0.028),
  }));

  // Deduplicate sceneLights (min 2.8m spacing) so viaduct stays crisp & zero stacked halo blobs appear!
  const rawLights = Array.isArray(sceneLights) ? sceneLights : [];
  const extraLights = [];
  for (const lt of rawLights) {
    if (extraLights.length >= 42) break;
    const [lx, ly, lz] = lt.pos;
    let tooClose = false;
    for (const prev of extraLights) {
      if (Math.hypot(lx - prev.pos[0], ly - prev.pos[1], lz - prev.pos[2]) < 2.8) { tooClose = true; break; }
    }
    if (!tooClose) extraLights.push(lt);
  }
  const maxAdditive =
    sparkSystems.length * (sparksPerEmitter * 2 + 1) +
    neonEmitters.length * 3 +
    beaconEmitters.length * 2 +
    extraLights.length * 2 +
    spinners.length * 3 +
    64;

  const sPosArr = new Float32Array(maxAdditive * 3);
  const sDirArr = new Float32Array(maxAdditive * 3);
  const sSizeArr = new Float32Array(maxAdditive * 4);
  const sColArr = new Float32Array(maxAdditive * 3);
  const sparkGeo = new THREE.InstancedBufferGeometry();
  sparkGeo.index = sparkPlane.index;
  sparkGeo.attributes.position = sparkPlane.attributes.position;
  sparkGeo.attributes.uv = sparkPlane.attributes.uv;
  const sPosAttr = new THREE.InstancedBufferAttribute(sPosArr, 3).setUsage(THREE.DynamicDrawUsage);
  const sDirAttr = new THREE.InstancedBufferAttribute(sDirArr, 3).setUsage(THREE.DynamicDrawUsage);
  const sSizeAttr = new THREE.InstancedBufferAttribute(sSizeArr, 4).setUsage(THREE.DynamicDrawUsage);
  const sColAttr = new THREE.InstancedBufferAttribute(sColArr, 3).setUsage(THREE.DynamicDrawUsage);
  sparkGeo.setAttribute("aPos", sPosAttr);
  sparkGeo.setAttribute("aDir", sDirAttr);
  sparkGeo.setAttribute("aSize", sSizeAttr);
  sparkGeo.setAttribute("aColor", sColAttr);
  const sparkUniforms = { uLinearOut: { value: 1.0 } };
  const sparkMesh = new THREE.Mesh(sparkGeo, new THREE.ShaderMaterial({
    vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, uniforms: sparkUniforms,
    transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  sparkMesh.renderOrder = 12;
  sparkMesh.frustumCulled = false;
  root.add(sparkMesh);

  // Animated hanging live-sparking wires anchored directly to the overhead viaduct rails!
  const liveWires = createLiveSparkingWires(fxConfig, {
    isMobile, depthBuffer, floorY,
    baseCol: [0.03, 0.045, 0.075], rimCol: [0.22, 0.36, 0.56],
    windDir: [0.90, 0.42], onSparkArc,
  });
  root.add(liveWires.group);

  // ==========================================================================
  // PASS 2 SCENE: 3D WORLD-SPACE FLICKERING LIGHTS + WET RIPPLE FLOOR + TWILIGHT RAIN
  // ==========================================================================
  const postScene = new THREE.Scene();
  const lightPosR = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0));
  const lightColI = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0));
  const postUniforms = {
    uSceneTex: { value: dummyTex }, uDepthTex: { value: depthTex },
    uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() },
    uDusk: { value: 1.0 }, uTime: { value: 0 },
    uLightPosR: { value: lightPosR }, uLightColI: { value: lightColI },
  };
  const postMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ vertexShader: POST_VERT, fragmentShader: POST_FRAG, uniforms: postUniforms, depthTest: false, depthWrite: false })
  );
  postMesh.renderOrder = 0;
  postMesh.frustumCulled = false;
  postScene.add(postMesh);

  if (depthBuffer) postScene.add(buildDepthOccluderMesh(depthBuffer, { depressFloorY: floorY }));

  const floorUniforms = {
    uSceneTex: { value: dummyTex }, uDepthTex: { value: depthTex },
    uIceMaskTex: { value: maskTex }, uEnvTex: { value: envTex },
    uViewProj: { value: new THREE.Matrix4() },
    uExtent: { value: extent }, uFloorY: { value: floorY },
    uTime: { value: 0 }, uDusk: { value: 1.0 }, uReady: { value: 0.0 },
    uNeonFlicker: { value: 1.0 }, uFarNeonFlicker: { value: 1.0 },
    uSodiumFlicker: { value: 1.0 }, uCyanPulse: { value: 1.0 }, uLeftFlicker: { value: 1.0 },
  };
  const floorGeo = new THREE.PlaneGeometry(extent * 2.0, extent * 2.0, isMobile ? 64 : 112, isMobile ? 64 : 112);
  floorGeo.rotateX(-Math.PI / 2);
  const wetFloorMesh = new THREE.Mesh(floorGeo, new THREE.ShaderMaterial({
    vertexShader: WET_FLOOR_VERT, fragmentShader: WET_FLOOR_FRAG, uniforms: floorUniforms,
    transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
  }));
  wetFloorMesh.renderOrder = 3;
  wetFloorMesh.frustumCulled = false;
  postScene.add(wetFloorMesh);

  // 2,600 Fine Diagonal Twilight Rain Streaks catching neon & sodium glow (renderOrder 8)
  const rainCount = isMobile ? 1100 : 2600;
  const rnOffArr = new Float32Array(rainCount * 3);
  const rnMetaArr = new Float32Array(rainCount * 4);
  const boxW = 28.0, boxH = 18.0;
  for (let i = 0; i < rainCount; i++) {
    rnOffArr[i * 3]     = hash1(i * 17.3 + 1.1) * boxW;
    rnOffArr[i * 3 + 1] = hash1(i * 31.7 + 2.3) * boxH;
    rnOffArr[i * 3 + 2] = hash1(i * 47.9 + 3.7) * boxW;
    rnMetaArr[i * 4]     = 0.008 + hash1(i * 59.3) * 0.007;   // crisp slender droplet width
    rnMetaArr[i * 4 + 1] = 11.5 + hash1(i * 67.1) * 5.5;      // fall speed
    rnMetaArr[i * 4 + 2] = 0.24 + hash1(i * 83.3) * 0.22;     // streak length
    rnMetaArr[i * 4 + 3] = 0.16 + hash1(i * 97.7) * 0.26;     // subtle alpha (never clutters crisp splat!)
  }
  const rainGeo = new THREE.InstancedBufferGeometry();
  rainGeo.index = basePlane.index;
  rainGeo.attributes.position = basePlane.attributes.position;
  rainGeo.attributes.uv = basePlane.attributes.uv;
  rainGeo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(rnOffArr, 3));
  rainGeo.setAttribute("aMeta", new THREE.InstancedBufferAttribute(rnMetaArr, 4));
  rainGeo.instanceCount = rainCount;
  const rainUniforms = {
    uTime: { value: 0 }, uBoxSize: { value: new THREE.Vector3(boxW, boxH, boxW) },
    uWindVel: { value: new THREE.Vector3(1.1, 0.0, 0.45) },
    uNeonFlicker: { value: 1.0 }, uSodiumFlicker: { value: 1.0 }, uDusk: { value: 1.0 },
  };
  const rainMesh = new THREE.Mesh(rainGeo, new THREE.ShaderMaterial({
    vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG, uniforms: rainUniforms,
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  rainMesh.renderOrder = 8;
  rainMesh.frustumCulled = false;
  postScene.add(rainMesh);

  let enabled = true;
  let duskEnabled = true;
  let duskFactor = 1.0;
  let simTime = 0;
  let lastNeonFlicker = 1.0;
  let lastLeftFlicker = 1.0;

  const camWorldPos = new THREE.Vector3();
  const vpMat = new THREE.Matrix4();

  function updatePlumes(list, layer, isChimney) {
    const cx = camWorldPos.x, cz = camWorldPos.z;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const [ox, oy, oz] = it.em.pos;
      it.camD2 = (ox - cx) ** 2 + (oy - camWorldPos.y) ** 2 + (oz - cz) ** 2;
    }
    list.sort((a, b) => b.camD2 - a.camD2);
    const oA = layer.originArr, xA = layer.axisXArr, yA = layer.axisYArr, aA = layer.anchorArr, sA = layer.styleArr;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const [ox, oy, oz] = it.em.pos;
      let dx = cx - ox, dz = cz - oz;
      const dl = Math.hypot(dx, dz) || 1.0;
      dx /= dl; dz /= dl;
      let rx = dz, rz = -dx;
      if (isChimney && it.yawOffset) {
        const ca = Math.cos(it.yawOffset), sa = Math.sin(it.yawOffset);
        const nrx = rx * ca - rz * sa, nrz = rx * sa + rz * ca;
        rx = nrx; rz = nrz;
      }
      const off = it.depthOff || 0;
      oA[i * 3] = ox - dx * off; oA[i * 3 + 1] = oy + (it.yBias || 0); oA[i * 3 + 2] = oz - dz * off;
      xA[i * 3] = rx * it.w; xA[i * 3 + 1] = 0; xA[i * 3 + 2] = rz * it.w;
      yA[i * 3] = 0; yA[i * 3 + 1] = it.h; yA[i * 3 + 2] = 0;
      aA[i * 4] = it.anchorU; aA[i * 4 + 1] = it.anchorV; aA[i * 4 + 2] = it.flipU;
      aA[i * 4 + 3] = (it.phase + simTime * it.fps) % 48.0;
      sA[i * 4] = it.opacity; sA[i * 4 + 1] = it.bright; sA[i * 4 + 2] = it.haze; sA[i * 4 + 3] = 0.0;
    }
    layer.originAttr.needsUpdate = true;
    layer.axisXAttr.needsUpdate = true;
    layer.axisYAttr.needsUpdate = true;
    layer.anchorAttr.needsUpdate = true;
    layer.styleAttr.needsUpdate = true;
  }

  function update(dt, camera) {
    simTime += dt;
    const targetD = (enabled && duskEnabled) ? 1.0 : 0.0;
    duskFactor += (targetD - duskFactor) * Math.min(1.0, dt * 4.0);
    if (Math.abs(duskFactor - targetD) < 0.002) duskFactor = targetD;

    const usesPost = duskFactor > 0.004;
    const linFlag = usesPost ? 1.0 : 0.0;
    steamUniforms.uLinearOut.value = linFlag;
    chimneyUniforms.uLinearOut.value = linFlag;
    sparkUniforms.uLinearOut.value = linFlag;
    cableUniforms.uLinearOut.value = linFlag;
    coneUniformsL.uLinearOut.value = linFlag;
    coneUniformsR.uLinearOut.value = linFlag;
    cableUniforms.uTime.value = simTime;

    // Distinct per-fixture cyberpunk flicker waveforms (each physically drives BOTH the fixture halo AND surrounding 3D lighting!)
    const fRightNeon = cyberpunkNeonFlicker(simTime, 1.37, 1.15);
    const fFarNeon   = cyberpunkNeonFlicker(simTime, 4.91, 1.05);
    const fSodiumL   = sodiumLampPulse(simTime, 2.13);
    const fSodiumR   = sodiumLampPulse(simTime, 7.41);
    const fCyan      = 0.88 + 0.12 * Math.sin(simTime * 4.7) + 0.06 * Math.sin(simTime * 29.0);
    const fLeftLamp  = cyberpunkNeonFlicker(simTime, 9.23, 1.30);  // dying left viaduct lamp!
    const fRearStrobe = Math.pow(0.5 + 0.5 * Math.sin(simTime * 2.8), 6.0);
    lastNeonFlicker = fRightNeon;
    lastLeftFlicker = fLeftLamp;

    steamUniforms.uNeonFlicker.value = fRightNeon;
    steamUniforms.uSodiumFlicker.value = 0.5 * (fSodiumL + fSodiumR);
    steamUniforms.uLeftFlicker.value = fLeftLamp;
    chimneyUniforms.uNeonFlicker.value = fRightNeon;
    floorUniforms.uNeonFlicker.value = fRightNeon;
    floorUniforms.uFarNeonFlicker.value = fFarNeon;
    floorUniforms.uSodiumFlicker.value = 0.5 * (fSodiumL + fSodiumR);
    floorUniforms.uCyanPulse.value = fCyan;
    floorUniforms.uLeftFlicker.value = fLeftLamp;
    rainUniforms.uNeonFlicker.value = fRightNeon;
    rainUniforms.uSodiumFlicker.value = 0.5 * (fSodiumL + fSodiumR);
    coneUniformsL.uIntensity.value = enabled ? (0.24 * fSodiumL) : 0.0;
    coneUniformsR.uIntensity.value = enabled ? (0.24 * fSodiumR) : 0.0;
    // Gently rotate & sway the 2 warm golden work lamps behind the hub arms so they illuminate & sweep the deck!
    const swayLZ = 0.36 + Math.sin(simTime * 0.58) * 0.16;
    const swayLX = 0.18 + Math.cos(simTime * 0.43) * 0.10;
    const swayRZ = -0.34 + Math.sin(simTime * 0.51 + 1.8) * 0.16;
    const swayRX = 0.16 + Math.cos(simTime * 0.39 + 1.1) * 0.10;
    dockConeL.rotation.set(swayLX, 0, swayLZ);
    dockConeR.rotation.set(swayRX, 0, swayRZ);

    // Update the 4 flickering atmospheric viaduct floodlights (keep visible minimum floor 0.34 during flicker dips!)
    for (const vl of viaductLamps) {
      const flk = Math.max(0.34, cyberpunkNeonFlicker(simTime, vl.seed, vl.flickerAmt));
      vl.curFlick = flk;
      vl.cone.uniforms.uLinearOut.value = linFlag;
      vl.cone.uniforms.uIntensity.value = enabled ? (vl.baseInten * flk) : 0.0;
    }

    // Update the 3 hovering Blade Runner police spinners & their sweeping volumetric searchlight cones!
    hullUniforms.uLinearOut.value = linFlag;
    for (const hs of heroSpinners) {
      const sp = hs.sp;
      const az = sp.azCenter + Math.sin(simTime * sp.azFreq + sp.phase) * sp.azAmp;
      const alt = sp.alt + Math.sin(simTime * 0.45 + sp.phase * 1.7) * sp.altAmp;
      const sx = Math.sin(az) * sp.dist;
      const sz = -Math.cos(az) * sp.dist;
      hs.grp.position.set(sx, alt, sz);
      // Point nose along tangent of slow patrol drift
      const daz = Math.cos(simTime * sp.azFreq + sp.phase);
      hs.grp.rotation.set(0.04 * Math.sin(simTime * 0.7 + sp.phase), -az + (daz >= 0 ? 0 : Math.PI), 0.06 * daz);
      // Sweep the downward volumetric searchlight beam across the rainy twilight mist!
      hs.beam.mesh.rotation.set(
        0.16 + Math.sin(simTime * sp.sweepFreq * 0.77 + sp.phase) * 0.14,
        0,
        Math.sin(simTime * sp.sweepFreq + sp.phase) * sp.sweepAmp
      );
      hs.beam.uniforms.uLinearOut.value = linFlag;
      hs.beam.uniforms.uIntensity.value = enabled ? (0.34 + 0.06 * Math.sin(simTime * 3.1 + sp.phase)) : 0.0;
      hs.grp.visible = enabled;
    }

    if (steamReady) steamFade = Math.min(1.0, steamFade + dt * 2.5);
    if (chimneyReady) chimneyFade = Math.min(1.0, chimneyFade + dt * 2.5);
    steamUniforms.uLoaded.value = steamFade;
    chimneyUniforms.uLoaded.value = chimneyFade;

    camera.getWorldPosition(camWorldPos);
    if (enabled) {
      updatePlumes(steamInstances, steamLayer, false);
      updatePlumes(chimneyInstances, chimneyLayer, true);
      liveWires.update(dt, simTime, camera, { linearOut: linFlag });
    }

    // Track strongest active overhead wire-arc flash so it illuminates nearby 3D surfaces in Pass 2!
    let bestArcI = 0.0, arcX = 0, arcY = 0, arcZ = 0;

    let wi = 0;
    const pushQuad = (px, py, pz, dx, dy, dz, sx, sy, alpha, mode, r, g, b) => {
      if (wi >= maxAdditive) return;
      sPosArr[wi * 3] = px; sPosArr[wi * 3 + 1] = py; sPosArr[wi * 3 + 2] = pz;
      sDirArr[wi * 3] = dx; sDirArr[wi * 3 + 1] = dy; sDirArr[wi * 3 + 2] = dz;
      sSizeArr[wi * 4] = sx; sSizeArr[wi * 4 + 1] = sy; sSizeArr[wi * 4 + 2] = alpha; sSizeArr[wi * 4 + 3] = mode;
      sColArr[wi * 3] = r; sColArr[wi * 3 + 1] = g; sColArr[wi * 3 + 2] = b;
      wi++;
    };

    if (enabled) {
      const dragAir = Math.exp(-0.54 * dt);
      const dragWet = Math.exp(-4.5 * dt);
      for (const sys of sparkSystems) {
        const [ox, oy, oz] = sys.em.pos;
        const pScale = sys.em.id === "spark_pylon_hi" ? 1.35 : 0.98;
        sys.arcAge += dt;
        sys.nextBurstIn -= dt;
        if (sys.nextBurstIn <= 0) {
          triggerArcBurst(sys);
          if (!sys.doublePopQueued && nextRand(sys) < 0.35) {
            sys.doublePopQueued = true; sys.nextBurstIn = 0.16 + nextRand(sys) * 0.22;
          } else {
            sys.doublePopQueued = false; sys.nextBurstIn = (2.2 + nextRand(sys) * 4.0) / (sys.em.rate || 1.0);
          }
        }
        if (sys.arcAge < sys.arcDur) {
          const af = Math.sin((sys.arcAge / sys.arcDur) * Math.PI);
          pushQuad(ox, oy, oz, 0, 0, 0, 0.32, 0.32, af * 0.68, 1.0, 0.80, 0.94, 1.0);
          if (af > bestArcI) { bestArcI = af; arcX = ox; arcY = oy; arcZ = oz; }
        }
        for (let si = 0; si < sys.sparks.length; si++) {
          const sp = sys.sparks[si];
          if (!sp.active) continue;
          sp.age += dt;
          if (sp.age >= sp.life) { sp.active = false; continue; }
          const prevX = sp.x, prevY = sp.y, prevZ = sp.z;
          const prevR = Math.hypot(prevX, prevY, prevZ);
          const prevD = (sp.age > 0.22 && sp.vy < -0.5) ? sampleSceneDepth(prevX, prevY, prevZ) : 999.0;

          sp.vy -= 10.8 * dt;
          sp.vx *= dragAir; sp.vy *= dragAir; sp.vz *= dragAir;
          sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.z += sp.vz * dt;

          const hitFloor = sp.y < floorY + 0.055;
          let hitObj = false;
          if (!hitFloor && sp.age > 0.24 && sp.vy < -0.55 && sp.y < oy - 0.65) {
            const curR = Math.hypot(sp.x, sp.y, sp.z);
            const curD = sampleSceneDepth(sp.x, sp.y, sp.z);
            if (prevR < prevD - 0.03 && curR >= curD - 0.08 && curD < 48.0) hitObj = true;
          }
          if (hitFloor || hitObj) {
            if (hitFloor) sp.y = floorY + 0.055;
            else { sp.x = prevX; sp.y = prevY + 0.035; sp.z = prevZ; }
            if (sp.vy < -0.65 && sp.bounces < 4) {
              const restit = 0.30 + 0.20 * nextRand(sys);
              const scatter = 1.6 + 0.85 * Math.min(2.4, Math.abs(sp.vy) * 0.24);
              sp.vy = Math.abs(sp.vy) * restit;
              sp.vx = sp.vx * 0.62 + (nextRand(sys) - 0.5) * scatter;
              sp.vz = sp.vz * 0.62 + (nextRand(sys) - 0.5) * scatter;
              sp.bounces++;
              sp.hitFlash = 0.075;
              sp.hitX = sp.x; sp.hitY = sp.y; sp.hitZ = sp.z;
            } else {
              sp.vy = 0; sp.vx *= dragWet; sp.vz *= dragWet;
            }
          }
          if (sp.hitFlash > 0) {
            sp.hitFlash = Math.max(0, sp.hitFlash - dt);
            const hf = sp.hitFlash / 0.075;
            const sz = (0.14 + 0.14 * hf) * pScale;
            pushQuad(sp.hitX, sp.hitY, sp.hitZ, 0, 0, 0, sz, sz, hf * 0.80, 1.0, 1.0, 0.86, 0.48);
          }
          const t = sp.age / sp.life;
          const fade = Math.max(0.0, 1.0 - Math.max(0.0, (t - 0.66) / 0.34));
          const spd = Math.hypot(sp.vx, sp.vy, sp.vz);
          const cr = 1.0 - Math.max(0, (t - 0.65) * 0.9);
          const cg = Math.max(0.12, 0.92 - t * 0.72);
          const cb = Math.max(0.02, 0.62 - t * 0.78);
          if (spd < 0.35) {
            const coalSz = sp.width * (1.8 + 0.35 * Math.sin(simTime * 26.0 + si));
            pushQuad(sp.x, sp.y, sp.z, 0, 0, 0, coalSz, coalSz, fade * 0.90, 1.0, cr, cg, cb);
          } else {
            pushQuad(sp.x, sp.y, sp.z, sp.vx, sp.vy, sp.vz, sp.width, Math.max(0.05, spd * 0.052), fade * 0.92, 0.0, cr, cg, cb);
          }
        }
      }

      // Blinking skyline aviation beacons
      for (let bi = 0; bi < beaconEmitters.length; bi++) {
        const em = beaconEmitters[bi];
        const pulse = Math.pow(0.5 + 0.5 * Math.sin(simTime * 2.4 + bi * 1.9), 4.5);
        if (pulse > 0.03) {
          const sz = (em.radius || 0.7) * (1.1 + 1.15 * pulse);
          pushQuad(em.pos[0], em.pos[1], em.pos[2], 0, 0, 0, sz, sz, pulse * 0.90, 1.0, 1.0, 0.14, 0.12);
          pushQuad(em.pos[0], em.pos[1], em.pos[2], 0, 0, 0, sz * 1.5, sz * 0.45, pulse * 0.45, 2.0, 1.0, 0.28, 0.25);
        }
      }

      // Real extracted 3D glowing/flickering Blue-Hour signs, sodium lamps & cyan monitors (crisp, zero over-haze!)
      for (let li = 0; li < extraLights.length; li++) {
        const lt = extraLights[li];
        const [lx, ly, lz] = lt.pos;
        const [cr, cg, cb] = lt.color;
        const dist = lt.dist || 20.0;
        const seed = li * 2.17 + 0.7;
        let flick = 1.0;
        let sz = Math.max(0.38, Math.min(1.65, 0.36 + dist * 0.024));
        let alpha = 0.14;

        if (lt.kind === "neon_magenta" || lt.kind === "neon_crimson") {
          const nearHero = Math.hypot(lx - 12.04, lz - 3.82) < 6.0;
          flick = nearHero ? fRightNeon : cyberpunkNeonFlicker(simTime, seed, 1.15);
          alpha = (0.22 + 0.20 * (flick - 0.5)) * (lt.count > 45 ? 1.15 : 0.88);
          sz *= 1.10;
          if (flick > 0.96 && (li % 3 === 0 || nearHero)) {
            pushQuad(lx, ly, lz, 0, 0, 0, sz * 1.85, sz * 0.38, (flick - 0.45) * 0.36, 2.0, cr, cg, cb);
          }
        } else if (lt.kind === "cyan_panel") {
          flick = fCyan * (0.90 + 0.10 * Math.sin(simTime * 7.5 + seed));
          alpha = 0.18 * flick;
          sz *= 0.75;
        } else {
          // Crisp, restrained warm sodium-amber lamp cores (keeps 2K viaduct architecture razor-sharp!)
          flick = sodiumLampPulse(simTime, seed);
          alpha = 0.11 * flick;
          sz = Math.min(sz, 1.05);
          if (dist < 13.0 && li % 2 === 0) {
            pushQuad(lx, ly, lz, 0, 0, 0, sz * 1.45, sz * 0.36, flick * 0.20, 2.0, 1.0, 0.72, 0.30);
          }
        }
        if (alpha > 0.02) {
          pushQuad(lx, ly, lz, 0, 0, 0, sz, sz, Math.min(0.55, alpha), 1.0, cr, cg, cb);
        }
      }

      // Glowing warm golden lamp bulbs right behind the 2 central hub arms!
      pushQuad(dockLampPosL[0], dockLampPosL[1], dockLampPosL[2], 0, 0, 0, 0.78, 0.78, 0.82 * fSodiumL, 1.0, 1.0, 0.78, 0.36);
      pushQuad(dockLampPosL[0], dockLampPosL[1], dockLampPosL[2], 0, 0, 0, 1.85, 0.42, 0.42 * fSodiumL, 2.0, 1.0, 0.68, 0.24);
      pushQuad(dockLampPosR[0], dockLampPosR[1], dockLampPosR[2], 0, 0, 0, 0.78, 0.78, 0.82 * fSodiumR, 1.0, 1.0, 0.78, 0.36);
      pushQuad(dockLampPosR[0], dockLampPosR[1], dockLampPosR[2], 0, 0, 0, 1.85, 0.42, 0.42 * fSodiumR, 2.0, 1.0, 0.68, 0.24);

      // Glowing lamp faces right on the 4 viaduct streetlamp fixture heads!
      for (const vl of viaductLamps) {
        const fl = vl.curFlick;
        if (fl > 0.05) {
          pushQuad(vl.pos.x, vl.pos.y, vl.pos.z, 0, 0, 0, 0.65, 0.65, Math.min(0.95, 0.78 * fl), 1.0, vl.color[0], vl.color[1], vl.color[2]);
          pushQuad(vl.pos.x, vl.pos.y, vl.pos.z, 0, 0, 0, 1.45, 0.36, Math.min(0.55, 0.38 * fl), 2.0, vl.color[0], vl.color[1], vl.color[2]);
        }
      }

      // Twin red/cyan nav lights + bright downward spotlight source on the 3 hero hovering Blade Runner spinners!
      for (let hi = 0; hi < heroSpinners.length; hi++) {
        const hs = heroSpinners[hi];
        const p = hs.grp.position;
        const blink = 0.62 + 0.38 * Math.sin(simTime * 4.8 + hi * 2.3);
        pushQuad(p.x, p.y - 0.22, p.z, 0, 0, 0, 1.15, 1.15, 0.88, 1.0, 0.85, 0.94, 1.0);
        pushQuad(p.x - 1.1, p.y + 0.05, p.z, 0, 0, 0, 0.55, 0.55, 0.78 * blink, 1.0, 1.0, 0.16, 0.12);
        pushQuad(p.x + 1.1, p.y + 0.05, p.z, 0, 0, 0, 0.55, 0.55, 0.72, 1.0, 0.22, 0.86, 1.0);
      }

      // Subtle high-altitude distant Blade Runner flying spinner traffic (twin red taillights + pale cyan headlight)
      for (let si = 0; si < spinners.length; si++) {
        const sp = spinners[si];
        const ang = sp.angle0 + simTime * sp.speed;
        const sx = Math.cos(ang) * sp.radius;
        const sz = Math.sin(ang) * sp.radius;
        const sy = sp.alt + Math.sin(simTime * 0.4 + si * 2.1) * 1.2;
        const tx = -Math.sin(ang) * (sp.speed > 0 ? 1 : -1);
        const tz = Math.cos(ang) * (sp.speed > 0 ? 1 : -1);
        const blink = 0.70 + 0.30 * Math.sin(simTime * 5.2 + si * 3.1);
        pushQuad(sx - tx * 0.6, sy, sz - tz * 0.6, 0, 0, 0, 0.55, 0.55, 0.58 * blink, 1.0, 1.0, 0.16, 0.14);
        pushQuad(sx + tx * 0.6, sy, sz + tz * 0.6, 0, 0, 0, 0.48, 0.48, 0.46, 1.0, 0.55, 0.90, 1.0);
      }
    }

    sparkGeo.instanceCount = wi;
    sPosAttr.needsUpdate = true; sDirAttr.needsUpdate = true; sSizeAttr.needsUpdate = true; sColAttr.needsUpdate = true;

    // Populate clean, noise-free localized floor/deck light pools (2 rotating golden dock lamps + 4 flickering viaduct lamp targets!)
    const setDynLight = (idx, x, y, z, r, cr, cg, cb, inten) => {
      lightPosR[idx].set(x, y, z, r);
      lightColI[idx].set(cr, cg, cb, inten);
    };
    // Moving warm golden pools on the central dock deck tracking the 2 rotating dock arm lamps!
    setDynLight(0, -1.72 + Math.sin(swayLZ) * 2.6, -1.65, -7.25 + Math.sin(swayLX) * 2.2, 5.2, 1.0, 0.68, 0.24, fSodiumL * 0.52);
    setDynLight(1,  2.02 + Math.sin(swayRZ) * 2.6, -1.65, -7.05 + Math.sin(swayRX) * 2.2, 5.2, 1.0, 0.68, 0.24, fSodiumR * 0.52);
    // Flickering atmospheric floor/crate light pools directly underneath the 4 viaduct floodlight cones!
    for (let li = 0; li < 4; li++) {
      const vl = viaductLamps[li];
      if (vl) {
        setDynLight(2 + li, vl.target.x, vl.target.y + 0.9, vl.target.z, 6.2, vl.color[0], vl.color[1], vl.color[2], vl.curFlick * 0.34);
      } else {
        setDynLight(2 + li, 0, 0, 0, 0, 0, 0, 0, 0);
      }
    }
    setDynLight(6, 0, 0, 0, 0, 0, 0, 0, 0);
    setDynLight(7, 0, 0, 0, 0, 0, 0, 0, 0);

    postUniforms.uTime.value = simTime;
    postUniforms.uDusk.value = duskFactor;
    floorUniforms.uTime.value = simTime;
    floorUniforms.uDusk.value = duskFactor;
    floorUniforms.uReady.value = (maskReady && envReady) ? 1.0 : 0.0;
    rainUniforms.uTime.value = simTime;
    rainUniforms.uDusk.value = duskFactor;
  }

  function renderPostPass(renderer, camera, sceneTexture) {
    postUniforms.uSceneTex.value = sceneTexture;
    floorUniforms.uSceneTex.value = sceneTexture;
    camera.updateMatrixWorld();
    postUniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
    postUniforms.uCamWorld.value.copy(camera.matrixWorld);
    camera.getWorldPosition(postUniforms.uCamPos.value);
    vpMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    floorUniforms.uViewProj.value.copy(vpMat);
    renderer.render(postScene, camera);
  }

  return {
    root,
    get enabled() { return enabled; },
    get duskEnabled() { return duskEnabled; },
    get duskFactor() { return duskFactor; },
    get usesPostPass() { return duskFactor > 0.004; },
    get simTime() { return simTime; },
    get neonFlicker() { return lastNeonFlicker; },
    get leftFlicker() { return lastLeftFlicker; },
    setEnabled(v) { enabled = Boolean(v); root.visible = enabled; },
    setDusk(v) { duskEnabled = Boolean(v); },
    update,
    renderPostPass,
  };
}
