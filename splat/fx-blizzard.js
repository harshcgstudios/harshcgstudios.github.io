// Clean Photoreal 60 FPS Dynamic Frozen Industrial Blizzard FX Engine v4.0
// ZERO fake 2D screen overlays · ZERO fake fires · ZERO hub sparks · ZERO patchy/specky floor artifacts!
//
// Pass 1 (inside Spark scene -> HalfFloat sceneRT, linear-encoded):
//   - High-res 360x180 invisible depth occluder (renderOrder 1)
//   - 6 HD 3D Navier-Stokes skyline chimney smoke plumes (renderOrder 6)
//   - 6 HD 3D Navier-Stokes pressurized hot winter steam vents (naturally Arctic-graded) (renderOrder 8)
//   - 11 wind-whipped swaying frosted overhead cables (renderOrder 9)
//   - Subtle overhead viaduct wire sparks (NO dock-hub sparks!) +
//     animated volumetric shimmer/glow/crackle/blinking halos anchored directly onto the REAL 3D
//     screens, billboards, tower windows, and beacons already inside the retrained splat! (renderOrder 12)
//
// Pass 2 (post sceneRT blit -> screen, exact linToSrgb decode):
//   - Clean full-screen linToSrgb blit (renderOrder 0)
//   - Floor-depressed 360x180 depth occluder (renderOrder 1)
//   - Ultra-clean, smooth, ZERO-patch dynamic light bounce onto the snow from real crackling/pulsing
//     neon signs, cyan dock consoles, and warning strobes + soft subtle grazing-angle SSR sheen (renderOrder 3)
//   - 220 subtle low-altitude 3D ground spindrift snow wisps (renderOrder 5)
//   - 4,200 multi-layer swirling 3D blizzard snowflakes catching real 3D pink/amber/cyan light (renderOrder 8)

import * as THREE from "three";

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function neonCrackle(t, seed) {
  const s1 = Math.sin(t * 2.2 + seed * 11.7);
  const s2 = Math.sin(t * 19.3 + seed * 5.3);
  const s3 = Math.sin(t * 43.7 + seed * 2.9);
  const burstPhase = (t * 0.14 + seed * 0.37) % 1.0;
  let glitch = 1.0;
  if (burstPhase > 0.89 && burstPhase < 0.95) {
    glitch = (s2 * s3 > 0.14) ? 0.25 : 1.24;
  }
  return Math.max(0.22, (0.92 + 0.05 * s1 + 0.04 * s2) * glitch);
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
      const a = y * stride + x;
      const b = a + 1;
      const c = (y + 1) * stride + x;
      const d = c + 1;
      const da = grid[y * W + (x % W)];
      const db = grid[y * W + ((x + 1) % W)];
      const dc = grid[(y + 1) * W + (x % W)];
      const dd = grid[(y + 1) * W + ((x + 1) % W)];
      if (Math.max(da, db, dc, dd) > Math.min(da, db, dc, dd) * 1.48) continue;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
  geo.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({
    colorWrite: false, depthWrite: true, depthTest: true, transparent: true, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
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
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// PASS 1A: OPTICAL-FLOW WARPED 3D FLUID WINTER STEAM & CHIMNEY SMOKE
// (Naturally Arctic-graded — blends seamlessly into the cold dusty blizzard dusk!)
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
  uniform vec3 uRedNeonPos;
  uniform float uRedFlicker;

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
      // Soft moody slate-grey industrial chimney smoke integrated into the Arctic blizzard mist
      col *= vec3(0.46, 0.53, 0.64) * vStyle.y;
      col = mix(col, vec3(0.36, 0.45, 0.57), vStyle.z * 0.72);
    } else {
      // Naturally exposed cold winter steam (never clipped glowing pure white!)
      col *= vec3(0.62, 0.70, 0.80) * vStyle.y;
      col = mix(col, vec3(0.40, 0.49, 0.60), vStyle.z * 0.52);
    }

    // Subtle real pink-crimson neon scatter inside the right steam plume near the neon sign
    if (vStyle.w > 0.5) {
      float dn = length(vWorldPos - uRedNeonPos);
      float redHit = smoothstep(8.2, 1.4, dn) * uRedFlicker;
      col = mix(col, vec3(0.95, 0.24, 0.44), clamp(redHit * (0.34 + 0.36 * (1.0 - a * 0.45)), 0.0, 0.62));
    }
    // Subtle cyan console bounce on nearby dock steam
    float dCyan = length(vWorldPos - vec3(0.15, -1.15, -6.25));
    col += vec3(0.08, 0.62, 0.74) * smoothstep(6.5, 1.4, dCyan) * 0.26;

    if (uLinearOut > 0.5) col = pow(max(col, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(col, clamp(a * baseAlpha, 0.0, 0.90));
  }
`;

// ============================================================================
// PASS 1B: ADDITIVE OVERHEAD WIRE SPARKS + REAL 3D SCREEN/SIGN SHIMMER HALOS & BLINKING CITY LIGHTS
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
      // Soft atmospheric blizzard mist glow halo + crisp glowing core (real scene signs/windows/beacons!)
      float core = exp(-d2 * 16.0) * 0.55;
      float halo = pow(max(0.0, 1.0 - sqrt(d2)), 2.5);
      intens = (halo + core) * vAlpha;
      c = mix(vColor, vec3(1.0, 0.98, 0.96), clamp(core * 0.45, 0.0, 1.0));
    } else {
      // Subtle anamorphic 4-point cinematic star-sparkle glint on bright glowing signs & beacons!
      float hRay = exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.4);
      float vRay = exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 2.4);
      float core = exp(-d2 * 12.0);
      intens = (core * 0.85 + (hRay + vRay * 0.55) * 0.65) * vAlpha;
      c = mix(vColor, vec3(1.0, 0.98, 1.0), clamp(core * 0.65, 0.0, 1.0));
    }
    if (uLinearOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(c * intens, intens);
  }
`;

// ============================================================================
// PASS 2A: CLEAN FULLSCREEN BLIT (exact linToSrgb)
// ============================================================================
const BLIT_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const BLIT_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSceneTex;
  varying vec2 vUv;
  void main() {
    vec3 c = pow(max(texture2D(uSceneTex, vUv).rgb, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  }
`;

// ============================================================================
// PASS 2B: SILKY ZERO-PATCH DYNAMIC SNOW LIGHT BOUNCE + SOFT GRAZING GLAZED-ICE SHEEN
// (NO patchy puddle mask cutouts! NO noisy floor speckles!)
// ============================================================================
const SNOW_FLOOR_VERT = /* glsl */ `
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

const SNOW_FLOOR_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSceneTex;
  uniform sampler2D uDepthTex;
  uniform sampler2D uIceMaskTex;
  uniform sampler2D uEnvTex;
  uniform mat4 uViewProj;
  uniform float uTime;
  uniform float uBlizzard;
  uniform float uReady;
  uniform float uRedFlicker;
  uniform float uCyanPulse;
  uniform float uStrobeBlink;

  varying vec3 vWorldPos;
  varying vec2 vMaskUv;
  varying vec4 vClipPos;

  const float PI = 3.14159265359;
  const float MAX_DEPTH = 128.0;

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

  vec3 smoothLightPool(vec3 wPos, vec3 lPos, vec3 lCol, float radius, float strength) {
    float dist = length(lPos - wPos);
    float att = smoothstep(radius, radius * 0.08, dist);
    return lCol * (att * att * strength);
  }

  vec3 softGlazeSpec(vec3 wPos, vec3 V, vec3 lPos, vec3 lCol, float power) {
    vec3 toL = lPos - wPos;
    float d2 = dot(toL, toL) + 4.0;
    vec3 H = normalize(normalize(toL) + V);
    float ndh = max(0.0, H.y);
    return lCol * (pow(ndh, 24.0) * 0.85 + pow(ndh, 6.0) * 0.25) * (power / d2);
  }

  void main() {
    float vis = uBlizzard * uReady;
    if (vis < 0.005) discard;

    // Use ONLY smooth radial yard falloff (NEVER patchy puddle masks!)
    vec4 m = texture2D(uIceMaskTex, clamp(vMaskUv, vec2(0.002), vec2(0.998)));
    float yard = smoothstep(0.05, 0.55, m.a) * smoothstep(23.5, 14.0, length(vWorldPos.xz));
    if (yard < 0.01) discard;

    vec2 screenUv = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
    if (screenUv.x < 0.0 || screenUv.x > 1.0 || screenUv.y < 0.0 || screenUv.y > 1.0) discard;

    vec3 baseCol = linToSrgb(texture2D(uSceneTex, screenUv).rgb);
    vec3 toCam = cameraPosition - vWorldPos;
    vec3 V = normalize(toCam);
    vec3 N = vec3(0.0, 1.0, 0.0);
    vec3 R = reflect(-V, N);
    R.y = max(0.02, R.y);

    // 1. Soft, silky, view-dependent Fresnel SSR sheen ONLY on bright reflections at grazing angles (zero dark patches!)
    vec3 reflAdd = vec3(0.0);
    float fresnel = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.6);
    if (fresnel > 0.06) {
      vec3 hitPos = vWorldPos + R * 24.0;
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
        vec2 ssrUv = (clipHit.xy / clipHit.w) * 0.5 + 0.5;
        float edge = smoothstep(0.0, 0.10, ssrUv.x) * smoothstep(1.0, 0.90, ssrUv.x) *
                     smoothstep(0.0, 0.10, ssrUv.y) * smoothstep(1.0, 0.90, ssrUv.y) *
                     smoothstep(screenUv.y, screenUv.y + 0.05, ssrUv.y);
        if (edge > 0.01) {
          vec2 b = vec2(0.005, 0.008);
          vec3 ssrCol = linToSrgb(
            texture2D(uSceneTex, clamp(ssrUv, 0.003, 0.997)).rgb * 0.40 +
            texture2D(uSceneTex, clamp(ssrUv + vec2( b.x,  b.y), 0.003, 0.997)).rgb * 0.15 +
            texture2D(uSceneTex, clamp(ssrUv + vec2(-b.x,  b.y), 0.003, 0.997)).rgb * 0.15 +
            texture2D(uSceneTex, clamp(ssrUv + vec2( b.x, -b.y), 0.003, 0.997)).rgb * 0.15 +
            texture2D(uSceneTex, clamp(ssrUv + vec2(-b.x, -b.y), 0.003, 0.997)).rgb * 0.15
          );
          // Only lift bright emissive/sky sheen smoothly over packed snow — NEVER darken or patch!
          float brightPass = smoothstep(0.38, 0.85, max(ssrCol.r, max(ssrCol.g, ssrCol.b)));
          reflAdd = ssrCol * brightPass * fresnel * edge * 0.34;
        }
      }
    }

    // 2. Smooth dynamic colored light pools & soft sliding specular sheen from real crackling scene signs & strobes!
    float pinkDelta = max(0.0, uRedFlicker - 0.55);
    vec3 dynLight =
      smoothLightPool(vWorldPos, vec3(12.04, 2.51, 3.82),   vec3(1.0, 0.18, 0.48), 16.0, 0.18 * pinkDelta) +
      smoothLightPool(vWorldPos, vec3(20.03, 3.41, -13.72), vec3(1.0, 0.22, 0.52), 18.0, 0.16 * pinkDelta) +
      smoothLightPool(vWorldPos, vec3(0.15, -1.15, -6.25),  vec3(0.12, 0.90, 1.0),  7.5, 0.14 * uCyanPulse) +
      smoothLightPool(vWorldPos, vec3(-7.2, 2.6, 4.5),      vec3(1.0, 0.26, 0.14), 12.0, 0.18 * uStrobeBlink) +
      softGlazeSpec(vWorldPos, V, vec3(12.04, 2.51, 3.82),  vec3(1.0, 0.22, 0.48), 42.0 * uRedFlicker) * 0.22 +
      softGlazeSpec(vWorldPos, V, vec3(20.03, 3.41, -13.72),vec3(1.0, 0.24, 0.52), 36.0 * uRedFlicker) * 0.20 +
      softGlazeSpec(vWorldPos, V, vec3(0.15, -1.15, -6.25), vec3(0.16, 0.94, 1.0), 18.0 * uCyanPulse) * 0.18;

    float snowCatch = clamp(dot(baseCol, vec3(0.33, 0.38, 0.42)), 0.15, 1.0);
    vec3 addCol = (reflAdd + dynLight * snowCatch) * yard * vis;
    float a = clamp(max(addCol.r, max(addCol.g, addCol.b)) * 1.4, 0.0, 0.65);
    if (a < 0.004) discard;
    // Pure additive blend over the crisp retrained snow — ZERO seam, ZERO dark patches, ZERO speckles!
    gl_FragColor = vec4(addCol, 1.0);
  }
`;

// ============================================================================
// PASS 2C: CAMERA-WRAPPED 3D SWIRLING BLIZZARD SNOWFLAKES CATCHING NEON LIGHT
// ============================================================================
const SNOW_VERT = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aMeta;
  uniform float uTime;
  uniform vec3 uBoxSize;
  uniform vec3 uWindVel;
  uniform float uRedFlicker;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;

  void main() {
    vUv = uv;
    float fallSpd = aMeta.y;
    float ph = aMeta.z;
    vec3 gust = uWindVel * (0.80 + 0.34 * sin(uTime * 0.68 + ph * 0.4));
    vec3 drift = vec3(
      gust.x * uTime + sin(uTime * 1.9 + ph) * 0.68 + cos(uTime * 0.85 + ph * 1.7) * 0.45,
      -fallSpd * uTime + sin(uTime * 1.3 + ph * 2.1) * 0.18,
      gust.z * uTime + cos(uTime * 1.6 + ph * 1.3) * 0.68
    );
    vec3 rel = mod(aOffset + drift - cameraPosition + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
    vec3 worldPos = cameraPosition + rel;

    float dCam = length(rel);
    float fade = smoothstep(0.45, 1.6, dCam) * smoothstep(uBoxSize.x * 0.49, uBoxSize.x * 0.22, dCam);

    vec3 tint = vec3(0.78, 0.86, 0.96);
    float dPink1 = length(worldPos - vec3(12.04, 2.51, 3.82));
    tint += vec3(1.0, 0.20, 0.48) * smoothstep(11.5, 1.8, dPink1) * 0.90 * uRedFlicker;
    float dPink2 = length(worldPos - vec3(20.03, 3.41, -13.72));
    tint += vec3(1.0, 0.22, 0.52) * smoothstep(13.0, 2.5, dPink2) * 0.75 * uRedFlicker;
    float dCyan = length(worldPos - vec3(0.15, -1.15, -6.25));
    tint += vec3(0.16, 0.90, 1.0) * smoothstep(6.0, 1.2, dCyan) * 0.62;
    vTint = min(tint, vec3(1.22));
    vAlpha = aMeta.w * fade;

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    float sz = aMeta.x * (0.85 + 0.32 * smoothstep(5.0, 1.2, dCam));
    vec3 p = worldPos + camRight * (position.x * sz * 1.18) + camUp * (position.y * sz * 0.92);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const SNOW_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uBlizzard;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    float a = vAlpha * uBlizzard;
    if (a < 0.006) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float disc = exp(-r2 * 3.5) * smoothstep(1.0, 0.24, r2);
    gl_FragColor = vec4(vTint, clamp(disc * a, 0.0, 0.90));
  }
`;

// ============================================================================
// PASS 2D: SUBTLE LOW-ALTITUDE 3D BLOWING SNOW SPINDRIFT WISPS
// ============================================================================
const DRIFT_VERT = /* glsl */ `
  attribute vec3 aBase;
  attribute vec4 aInfo;
  uniform float uTime;
  uniform vec2 uWindXZ;
  uniform float uExtent;
  uniform float uFloorY;
  uniform float uRedFlicker;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    vUv = uv;
    vec2 travel = uWindXZ * (uTime * aInfo.z);
    vec2 xz = mod(aBase.xz + travel + uExtent, uExtent * 2.0) - uExtent;
    float h = uFloorY + 0.22 + aBase.y + sin(uTime * 1.5 + aInfo.w) * 0.08;
    vec3 wCenter = vec3(xz.x, h, xz.y);

    float dCam = length(wCenter - cameraPosition);
    float edgeFade = smoothstep(uExtent, uExtent * 0.55, max(abs(xz.x), abs(xz.y)));
    float gust = 0.55 + 0.45 * sin(uTime * 0.90 + aInfo.w * 2.3);
    vAlpha = edgeFade * smoothstep(1.0, 2.8, dCam) * smoothstep(25.0, 11.0, dCam) * gust * 0.18;

    vec3 tint = vec3(0.74, 0.84, 0.95);
    float dPink = length(wCenter - vec3(12.04, 2.51, 3.82));
    tint += vec3(0.90, 0.20, 0.48) * smoothstep(13.0, 3.0, dPink) * 0.65 * uRedFlicker;
    vTint = tint;

    vec3 windDir = normalize(vec3(uWindXZ.x, 0.0, uWindXZ.y));
    vec3 upDir = vec3(0.0, 1.0, 0.0);
    vec3 p = wCenter + windDir * (position.x * aInfo.x) + upDir * (position.y * aInfo.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const DRIFT_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uBlizzard;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    float a = vAlpha * uBlizzard;
    if (a < 0.004) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float wisp = exp(-p.x * p.x * 2.6 - p.y * p.y * 5.2);
    float streak = 0.68 + 0.32 * sin(vUv.x * 16.0 + vUv.y * 5.0);
    gl_FragColor = vec4(vTint, clamp(wisp * streak * a, 0.0, 0.34));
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

export function createBlizzardFX(fxConfig, {
  isMobile = false,
  depthBuffer = null,
  fluidBaseDir = "./daytime_models/",
  iceMaskUrl = "./models/blizzard_ice_mask.webp",
  envMapUrl = "./models/blizzard_env.webp",
  blizzardLights = [],
  onSparkArc = null,
} = {}) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.044;
  const extent = Number.isFinite(fxConfig?.puddle_extent) ? fxConfig.puddle_extent : 24.0;

  const steamEmitters   = emitters.filter((e) => e.kind === "steam");
  const chimneyEmitters = emitters.filter((e) => e.kind === "chimney");
  // Keep ONLY overhead viaduct/pylon wire sparks — remove spark_dock_arm on the central hub!
  const sparkEmitters   = emitters.filter((e) => e.kind === "spark" && e.id !== "spark_dock_arm");
  const neonEmitters    = emitters.filter((e) => e.kind === "sign" || e.kind === "neon");
  const beaconEmitters  = emitters.filter((e) => e.kind === "beacon");
  const heroRedNeon     = neonEmitters.find((e) => e.id === "neon_right_red");

  const root = new THREE.Group();
  if (depthBuffer) root.add(buildDepthOccluderMesh(depthBuffer));

  const texLoader = new THREE.TextureLoader();
  const dummyTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 0]), 1, 1);
  dummyTex.needsUpdate = true;

  let steamReady = false, chimneyReady = false, iceMaskReady = false, envReady = false;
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
  const iceMaskTex = loadRawTexture(texLoader, iceMaskUrl + "?t=" + Date.now(), () => { iceMaskReady = true; });
  const envTex     = loadRawTexture(texLoader, envMapUrl + "?t=" + Date.now(), () => { envReady = true; }, { wrapRepeat: true });
  const depthTex   = depthBuffer ? buildDepthDataTexture(depthBuffer) : dummyTex;

  const basePlane = new THREE.PlaneGeometry(1, 1);
  const sparkPlane = new THREE.PlaneGeometry(2, 2);
  const heroNeonPosVec = new THREE.Vector3(...(heroRedNeon ? heroRedNeon.pos : [12.04, 2.51, 3.82]));

  // --- PASS 1A: 3D Volumetric Winter Steam Vents (renderOrder 8) ---
  const steamInstances = [];
  for (let i = 0; i < steamEmitters.length; i++) {
    const em = steamEmitters[i];
    const isHero = em.id.includes("hero");
    const sc = em.scale || 1.0;
    const hBase = isHero ? (em.id === "vent_hero_right" ? 6.4 : 5.4) : 4.4 * sc;
    const wBase = hBase * 0.84;
    const seed = hash1(i * 19.3 + 3.1);
    const yBaseBias = em.id === "vent_hero_right" ? -0.36 : -0.22;
    steamInstances.push({
      em, w: wBase, h: hBase, yBias: yBaseBias, depthOff: 0.0,
      anchorU: 0.41, anchorV: 0.945, flipU: 0.0,
      fps: (isHero ? 11.8 : 10.2) * (0.90 + 0.20 * seed),
      phase: seed * 48.0, opacity: isHero ? 0.78 : 0.66, bright: isHero ? 0.90 : 0.85, haze: isHero ? 0.06 : 0.14,
      redBounce: em.redBounce ? 1.0 : 0.0, camD2: 0,
    });
    steamInstances.push({
      em, w: wBase * 1.12, h: hBase * 0.95, yBias: yBaseBias + 0.06, depthOff: isHero ? 0.26 : 0.18,
      anchorU: 0.41, anchorV: 0.945, flipU: 1.0,
      fps: (isHero ? 9.4 : 8.4) * (0.90 + 0.20 * hash1(i * 31.7)),
      phase: (seed * 48.0 + 23.0) % 48.0, opacity: (isHero ? 0.78 : 0.66) * 0.34, bright: 0.84, haze: 0.10,
      redBounce: em.redBounce ? 1.0 : 0.0, camD2: 0,
    });
  }
  const steamUniforms = {
    uPlumeTex: { value: steamAtl.pTex }, uFlowTex: { value: steamAtl.fTex }, uLoaded: { value: 0.0 },
    uGrid: { value: new THREE.Vector2(8.0, 6.0) }, uNumFrames: { value: 48.0 }, uMaxFlowUv: { value: 0.065 },
    uIsChimney: { value: 0.0 }, uLinearOut: { value: 1.0 }, uRedNeonPos: { value: heroNeonPosVec },
    uRedFlicker: { value: 1.0 },
  };
  const steamLayer = createPlumeLayerMesh(Math.max(1, steamInstances.length), basePlane, steamUniforms, 8);
  root.add(steamLayer.mesh);

  // --- PASS 1A: 3D Volumetric Arctic Chimney Smoke (renderOrder 6) ---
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
    const baseOpacity = Math.max(0.54, Math.min(0.82, 0.82 - haze * 0.38));
    const seed = hash1(i * 41.9 + 7.3);
    chimneyInstances.push({
      em, w: wBase, h: hBase, yBias: -0.65 * dFactor, yawOffset: 0.0, anchorU: 0.13, anchorV: 0.91, flipU: 0.0,
      fps: (6.2 + 1.4 * seed) / Math.max(0.85, Math.min(1.3, sc / 1.35)), phase: seed * 48.0,
      opacity: baseOpacity, bright, haze, camD2: 0,
    });
    chimneyInstances.push({
      em, w: wBase * 1.06, h: hBase * 0.95, yBias: -0.55 * dFactor, yawOffset: 0.36, anchorU: 0.13, anchorV: 0.91, flipU: 0.0,
      fps: (5.0 + 1.1 * hash1(i * 53.1)) / Math.max(0.85, Math.min(1.3, sc / 1.35)), phase: (seed * 48.0 + 21.0) % 48.0,
      opacity: baseOpacity * 0.34, bright: bright * 0.94, haze: Math.min(0.55, haze + 0.08), camD2: 0,
    });
  }
  const chimneyUniforms = {
    uPlumeTex: { value: chimAtl.pTex }, uFlowTex: { value: chimAtl.fTex }, uLoaded: { value: 0.0 },
    uGrid: { value: new THREE.Vector2(8.0, 6.0) }, uNumFrames: { value: 48.0 }, uMaxFlowUv: { value: 0.065 },
    uIsChimney: { value: 1.0 }, uLinearOut: { value: 1.0 }, uRedNeonPos: { value: heroNeonPosVec },
    uRedFlicker: { value: 1.0 },
  };
  const chimneyLayer = createPlumeLayerMesh(Math.max(1, chimneyInstances.length), basePlane, chimneyUniforms, 6);
  root.add(chimneyLayer.mesh);

  // --- PASS 1B: Wind-Whipped Swaying Frosted Overhead Cables (renderOrder 9) ---
  const cablesCfg = Array.isArray(fxConfig?.cables) ? fxConfig.cables : [];
  const cableUniforms = { uTime: { value: 0 }, uLinearOut: { value: 1.0 } };
  if (cablesCfg.length > 0) {
    const segs = 12;
    const positions = [], uvs = [], paramsA = [], paramsB = [], indices = [];
    let vBase = 0;
    for (let ci = 0; ci < cablesCfg.length; ci++) {
      const c = cablesCfg[ci];
      const ax = c.a[0], ay = c.a[1], az = c.a[2];
      const bx = c.b[0], by = c.b[1], bz = c.b[2];
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const horizLen = Math.hypot(dx, dz) + 1e-4;
      const sx = -dz / horizLen, sz = dx / horizLen;
      const r = (c.radius || 0.03) * 1.15;
      const sag = c.sag || 1.2, sway = (c.sway || 0.35) * 1.5, ph = hash1(ci * 23.7) * 6.283;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const px = ax + dx * t, py = ay + dy * t - 4.0 * sag * t * (1.0 - t), pz = az + dz * t;
        for (const side of [-1, 1]) {
          positions.push(px, py + side * r, pz);
          uvs.push(t, side * 0.5 + 0.5);
          paramsA.push(sx * sway, sz * sway, c.dangle ? t * t : Math.sin(t * Math.PI));
          paramsB.push(ph, 1.8 + 0.6 * hash1(ci * 13.1), side);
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
    const cMat = new THREE.ShaderMaterial({
      uniforms: cableUniforms,
      vertexShader: `
        attribute vec3 aSway; attribute vec3 aPhase; uniform float uTime; varying float vFrost;
        void main() {
          float g = sin(uTime * aPhase.y + aPhase.x) + 0.4 * sin(uTime * 2.9 + aPhase.x * 1.7);
          vec3 p = position;
          p.x += aSway.x * aSway.z * g;
          p.z += aSway.y * aSway.z * g;
          vFrost = step(0.0, aPhase.z);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        precision mediump float; uniform float uLinearOut; varying float vFrost;
        void main() {
          vec3 c = mix(vec3(0.06, 0.08, 0.12), vec3(0.45, 0.56, 0.70), vFrost * 0.55);
          if (uLinearOut > 0.5) c = pow(c, vec3(2.2));
          gl_FragColor = vec4(c, 0.94);
        }
      `,
      transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const cableMesh = new THREE.Mesh(cGeo, cMat);
    cableMesh.renderOrder = 9;
    cableMesh.frustumCulled = false;
    root.add(cableMesh);
  }

  // --- PASS 1C: OVERHEAD WIRE SPARKS WITH REAL 3D DEPTH-MAP & GROUND BOUNCE PHYSICS (renderOrder 12) ---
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
    arcAge: 99, arcDur: 0.15,
    nextBurstIn: 0.8 + ei * 0.85 + hash1(ei * 71.3) * 1.2,
    doublePopQueued: false, rngState: (ei + 1) * 918273,
  }));
  const nextRand = (sys) => { sys.rngState = (sys.rngState * 1664525 + 1013904223) >>> 0; return (sys.rngState & 0xFFFFFF) / 0x1000000; };

  function triggerArcBurst(sys) {
    const [ox, oy, oz] = sys.em.pos;
    const isHigh = sys.em.id === "spark_pylon_hi";
    const pScale = isHigh ? 1.35 : 0.98;
    sys.arcAge = 0;
    sys.arcDur = 0.12 + nextRand(sys) * 0.10;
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
      sp.vx = Math.cos(th) * Math.cos(el) * spd + 1.4;
      sp.vy = Math.sin(el) * spd + 0.65 * pScale;
      sp.vz = Math.sin(th) * Math.cos(el) * spd + 0.55;
      sp.age = 0;
      sp.life = (1.80 + nextRand(sys) * 1.35) * (isHigh ? 1.32 : 1.0);
      sp.width = (0.024 + nextRand(sys) * 0.026) * Math.sqrt(pScale);
      sp.bounces = 0;
      sp.hitFlash = 0;
      spawned++;
    }
    if (onSparkArc) onSparkArc(sys.em.pos, pScale);
  }

  const extraLights = Array.isArray(blizzardLights) ? blizzardLights.slice(0, 96) : [];
  const maxAdditive =
    sparkSystems.length * (sparksPerEmitter * 2 + 1) +
    neonEmitters.length * 3 +
    beaconEmitters.length * 2 +
    extraLights.length * 2 +
    12;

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
  const sparkMat = new THREE.ShaderMaterial({
    vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, uniforms: sparkUniforms,
    transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const sparkMesh = new THREE.Mesh(sparkGeo, sparkMat);
  sparkMesh.renderOrder = 12;
  sparkMesh.frustumCulled = false;
  root.add(sparkMesh);

  // ==========================================================================
  // PASS 2 SCENE: BLIT + SILKY SNOW LIGHT BOUNCE + SPINDRIFT + 3D SNOWFLAKES
  // ==========================================================================
  const postScene = new THREE.Scene();
  const blitUniforms = { uSceneTex: { value: dummyTex } };
  const blitMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ vertexShader: BLIT_VERT, fragmentShader: BLIT_FRAG, uniforms: blitUniforms, depthTest: false, depthWrite: false })
  );
  blitMesh.renderOrder = 0;
  blitMesh.frustumCulled = false;
  postScene.add(blitMesh);

  if (depthBuffer) {
    postScene.add(buildDepthOccluderMesh(depthBuffer, { depressFloorY: floorY }));
  }

  const floorUniforms = {
    uSceneTex: { value: dummyTex }, uDepthTex: { value: depthTex },
    uIceMaskTex: { value: iceMaskTex }, uEnvTex: { value: envTex },
    uViewProj: { value: new THREE.Matrix4() },
    uExtent: { value: extent }, uFloorY: { value: floorY },
    uTime: { value: 0 }, uBlizzard: { value: 1.0 }, uReady: { value: 0.0 },
    uRedFlicker: { value: 1.0 }, uCyanPulse: { value: 1.0 }, uStrobeBlink: { value: 0.0 },
  };
  const floorGeo = new THREE.PlaneGeometry(extent * 2.0, extent * 2.0, isMobile ? 64 : 112, isMobile ? 64 : 112);
  floorGeo.rotateX(-Math.PI / 2);
  const snowFloorMesh = new THREE.Mesh(
    floorGeo,
    new THREE.ShaderMaterial({
      vertexShader: SNOW_FLOOR_VERT, fragmentShader: SNOW_FLOOR_FRAG, uniforms: floorUniforms,
      transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
    })
  );
  snowFloorMesh.renderOrder = 3;
  snowFloorMesh.frustumCulled = false;
  postScene.add(snowFloorMesh);

  // 220 Subtle Low-Altitude Blowing Ground Spindrift Wisps (renderOrder 5)
  const driftCount = isMobile ? 100 : 220;
  const dBaseArr = new Float32Array(driftCount * 3);
  const dInfoArr = new Float32Array(driftCount * 4);
  for (let i = 0; i < driftCount; i++) {
    dBaseArr[i * 3]     = (hash1(i * 11.3 + 1.0) - 0.5) * extent * 1.9;
    dBaseArr[i * 3 + 1] = hash1(i * 19.7 + 2.0) * 0.45;
    dBaseArr[i * 3 + 2] = (hash1(i * 29.1 + 3.0) - 0.5) * extent * 1.9;
    dInfoArr[i * 4]     = 1.4 + hash1(i * 37.3) * 2.6;
    dInfoArr[i * 4 + 1] = 0.24 + hash1(i * 43.9) * 0.40;
    dInfoArr[i * 4 + 2] = 2.8 + hash1(i * 53.7) * 3.2;
    dInfoArr[i * 4 + 3] = hash1(i * 61.1) * 6.283;
  }
  const driftGeo = new THREE.InstancedBufferGeometry();
  driftGeo.index = basePlane.index;
  driftGeo.attributes.position = basePlane.attributes.position;
  driftGeo.attributes.uv = basePlane.attributes.uv;
  driftGeo.setAttribute("aBase", new THREE.InstancedBufferAttribute(dBaseArr, 3));
  driftGeo.setAttribute("aInfo", new THREE.InstancedBufferAttribute(dInfoArr, 4));
  driftGeo.instanceCount = driftCount;
  const driftUniforms = {
    uTime: { value: 0 }, uWindXZ: { value: new THREE.Vector2(0.86, 0.51) },
    uExtent: { value: extent * 0.92 }, uFloorY: { value: floorY },
    uRedFlicker: { value: 1.0 }, uBlizzard: { value: 1.0 },
  };
  const driftMesh = new THREE.Mesh(
    driftGeo,
    new THREE.ShaderMaterial({
      vertexShader: DRIFT_VERT, fragmentShader: DRIFT_FRAG, uniforms: driftUniforms,
      transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  driftMesh.renderOrder = 5;
  driftMesh.frustumCulled = false;
  postScene.add(driftMesh);

  // 4,200 Swirling 3D Blizzard Snowflakes (renderOrder 8)
  const snowCount = isMobile ? 1800 : 4200;
  const snOffArr = new Float32Array(snowCount * 3);
  const snMetaArr = new Float32Array(snowCount * 4);
  const boxW = 30.0, boxH = 18.0;
  for (let i = 0; i < snowCount; i++) {
    snOffArr[i * 3]     = hash1(i * 17.3 + 1.1) * boxW;
    snOffArr[i * 3 + 1] = hash1(i * 31.7 + 2.3) * boxH;
    snOffArr[i * 3 + 2] = hash1(i * 47.9 + 3.7) * boxW;
    const isNearFlake = hash1(i * 71.1) > 0.78;
    snMetaArr[i * 4]     = isNearFlake ? (0.040 + hash1(i * 59.3) * 0.040) : (0.016 + hash1(i * 59.3) * 0.022);
    snMetaArr[i * 4 + 1] = 1.5 + hash1(i * 67.1) * 2.1;
    snMetaArr[i * 4 + 2] = hash1(i * 83.3) * 6.283;
    snMetaArr[i * 4 + 3] = isNearFlake ? (0.44 + hash1(i * 97.7) * 0.34) : (0.34 + hash1(i * 97.7) * 0.40);
  }
  const snowGeo = new THREE.InstancedBufferGeometry();
  snowGeo.index = basePlane.index;
  snowGeo.attributes.position = basePlane.attributes.position;
  snowGeo.attributes.uv = basePlane.attributes.uv;
  snowGeo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(snOffArr, 3));
  snowGeo.setAttribute("aMeta", new THREE.InstancedBufferAttribute(snMetaArr, 4));
  snowGeo.instanceCount = snowCount;
  const snowUniforms = {
    uTime: { value: 0 }, uBoxSize: { value: new THREE.Vector3(boxW, boxH, boxW) },
    uWindVel: { value: new THREE.Vector3(3.4, 0.0, 1.95) },
    uRedFlicker: { value: 1.0 }, uBlizzard: { value: 1.0 },
  };
  const snowMesh = new THREE.Mesh(
    snowGeo,
    new THREE.ShaderMaterial({
      vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, uniforms: snowUniforms,
      transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  snowMesh.renderOrder = 8;
  snowMesh.frustumCulled = false;
  postScene.add(snowMesh);

  let enabled = true;
  let blizzardEnabled = true;
  let blizzardFactor = 1.0;
  let simTime = 0;
  let lastRedFlicker = 1.0;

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
      oA[i * 3]     = ox - dx * off;
      oA[i * 3 + 1] = oy + (it.yBias || 0);
      oA[i * 3 + 2] = oz - dz * off;
      xA[i * 3]     = rx * it.w; xA[i * 3 + 1] = 0; xA[i * 3 + 2] = rz * it.w;
      yA[i * 3]     = 0; yA[i * 3 + 1] = it.h; yA[i * 3 + 2] = 0;
      aA[i * 4]     = it.anchorU; aA[i * 4 + 1] = it.anchorV; aA[i * 4 + 2] = it.flipU;
      aA[i * 4 + 3] = (it.phase + simTime * it.fps) % 48.0;
      sA[i * 4]     = it.opacity; sA[i * 4 + 1] = it.bright; sA[i * 4 + 2] = it.haze; sA[i * 4 + 3] = it.redBounce || 0.0;
    }
    layer.originAttr.needsUpdate = true;
    layer.axisXAttr.needsUpdate = true;
    layer.axisYAttr.needsUpdate = true;
    layer.anchorAttr.needsUpdate = true;
    layer.styleAttr.needsUpdate = true;
  }

  function update(dt, camera) {
    simTime += dt;
    const targetB = (enabled && blizzardEnabled) ? 1.0 : 0.0;
    blizzardFactor += (targetB - blizzardFactor) * Math.min(1.0, dt * 4.0);
    if (Math.abs(blizzardFactor - targetB) < 0.002) blizzardFactor = targetB;

    const usesPost = blizzardFactor > 0.004;
    const linFlag = usesPost ? 1.0 : 0.0;
    steamUniforms.uLinearOut.value = linFlag;
    chimneyUniforms.uLinearOut.value = linFlag;
    sparkUniforms.uLinearOut.value = linFlag;
    cableUniforms.uLinearOut.value = linFlag;
    cableUniforms.uTime.value = simTime;

    lastRedFlicker = neonCrackle(simTime, 1.37);
    const cyanPulse = 0.85 + 0.15 * Math.sin(simTime * 3.1);
    const strobeBlink = Math.pow(0.5 + 0.5 * Math.sin(simTime * 3.0), 7.0);

    steamUniforms.uRedFlicker.value = lastRedFlicker;
    chimneyUniforms.uRedFlicker.value = lastRedFlicker;
    floorUniforms.uRedFlicker.value = lastRedFlicker;
    floorUniforms.uCyanPulse.value = cyanPulse;
    floorUniforms.uStrobeBlink.value = strobeBlink;
    snowUniforms.uRedFlicker.value = lastRedFlicker;
    driftUniforms.uRedFlicker.value = lastRedFlicker;

    if (steamReady) steamFade = Math.min(1.0, steamFade + dt * 2.5);
    if (chimneyReady) chimneyFade = Math.min(1.0, chimneyFade + dt * 2.5);
    steamUniforms.uLoaded.value = steamFade;
    chimneyUniforms.uLoaded.value = chimneyFade;

    camera.getWorldPosition(camWorldPos);
    if (enabled) {
      updatePlumes(steamInstances, steamLayer, false);
      updatePlumes(chimneyInstances, chimneyLayer, true);
    }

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
      // 1. Overhead viaduct wire sparks with real 3D ground, snow & crate bounce physics!
      const dragAir = Math.exp(-0.54 * dt);
      const dragSnow = Math.exp(-4.2 * dt);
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
            sys.doublePopQueued = false; sys.nextBurstIn = (2.4 + nextRand(sys) * 4.2) / (sys.em.rate || 1.0);
          }
        }
        if (sys.arcAge < sys.arcDur) {
          const af = Math.sin((sys.arcAge / sys.arcDur) * Math.PI);
          pushQuad(ox, oy, oz, 0, 0, 0, 0.90, 0.90, af * 0.78, 1.0, 0.72, 0.90, 1.0);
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
              const restit = 0.30 + 0.20 * nextRand(sys);
              const scatter = 1.6 + 0.85 * Math.min(2.4, Math.abs(sp.vy) * 0.24);
              sp.vy = Math.abs(sp.vy) * restit;
              sp.vx = sp.vx * 0.62 + (nextRand(sys) - 0.5) * scatter;
              sp.vz = sp.vz * 0.62 + (nextRand(sys) - 0.5) * scatter;
              sp.bounces++;
              sp.hitFlash = 0.075;
              sp.hitX = sp.x; sp.hitY = sp.y; sp.hitZ = sp.z;
            } else {
              sp.vy = 0;
              sp.vx *= dragSnow;
              sp.vz *= dragSnow;
            }
          }

          if (sp.hitFlash > 0) {
            sp.hitFlash = Math.max(0, sp.hitFlash - dt);
            const hf = sp.hitFlash / 0.075;
            const sz = (0.14 + 0.14 * hf) * pScale;
            pushQuad(sp.hitX, sp.hitY, sp.hitZ, 0, 0, 0, sz, sz, hf * 0.78, 1.0, 1.0, 0.86, 0.48);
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

      // 2. Blinking aviation beacons on skyline dishes/pylons
      for (let bi = 0; bi < beaconEmitters.length; bi++) {
        const em = beaconEmitters[bi];
        const pulse = Math.pow(0.5 + 0.5 * Math.sin(simTime * 2.5 + bi * 1.9), 4.5);
        const sz = (em.size || 0.95) * (1.1 + 0.6 * pulse);
        pushQuad(em.pos[0], em.pos[1], em.pos[2], 0, 0, 0, sz, sz, 0.25 + 0.75 * pulse, 2.0, 1.0, 0.14, 0.10);
      }
      // Left corridor blinking industrial warning strobe
      pushQuad(-7.2, 2.6, 4.5, 0, 0, 0, 1.1 + strobeBlink * 0.8, 1.1 + strobeBlink * 0.8, 0.12 + 0.72 * strobeBlink, 2.0, 1.0, 0.26, 0.14);

      // 3. Animate the REAL 3D signs, screens & windows already inside the retrained splat
      //    (soft atmospheric mist glow + occasional subtle star-sparkle shimmer + natural flicker/blink!)
      for (let li = 0; li < extraLights.length; li++) {
        const lt = extraLights[li];
        const sd = hash1(li * 17.3 + 5.1);
        const sd2 = hash1(li * 31.7 + 9.4);
        const [lx, ly, lz] = lt.pos;
        const [cr, cg, cb] = lt.color;
        const distSc = Math.max(0.65, Math.min(3.2, (lt.dist || 20.0) / 14.0));
        if (lt.kind === "neon_pink") {
          const fl = neonCrackle(simTime, li * 1.7 + 2.3);
          const sz = (1.05 + Math.min(1.6, Math.sqrt(lt.count || 30) * 0.09)) * distSc;
          // Soft blizzard mist halo pulsing with the real pink neon sign
          pushQuad(lx, ly, lz, 0, 0, 0, sz, sz * 1.35, 0.24 * fl, 1.0, Math.min(1.0, cr * 1.15), cg * 0.72, cb * 0.92);
          // Occasional subtle anamorphic sparkle glint when the neon surges
          if (fl > 1.05 || sd > 0.65) {
            const spk = Math.pow(0.5 + 0.5 * Math.sin(simTime * (4.2 + sd2 * 3.5) + sd * 9.0), 6.0);
            pushQuad(lx, ly, lz, 0, 0, 0, sz * 0.7, sz * 0.7, (0.14 + 0.34 * spk) * fl, 2.0, 1.0, 0.55, 0.78);
          }
        } else if (lt.kind === "cyan_panel") {
          const hum = 0.82 + 0.18 * Math.sin(simTime * (3.0 + sd * 4.5) + sd2 * 6.28);
          const sz = (0.72 + Math.min(1.15, Math.sqrt(lt.count || 20) * 0.075)) * distSc;
          pushQuad(lx, ly, lz, 0, 0, 0, sz, sz, 0.24 * hum, 1.0, cr * 0.65, Math.min(1.0, cg * 1.1), 1.0);
          const spk = Math.pow(0.5 + 0.5 * Math.sin(simTime * (2.8 + sd * 2.4) + sd2 * 6.28), 8.0);
          pushQuad(lx, ly, lz, 0, 0, 0, sz * 0.55, sz * 0.55, 0.24 * spk, 2.0, 0.55, 0.98, 1.0);
        } else {
          let inten = 0.20;
          let sz = (0.64 + Math.min(1.10, Math.sqrt(lt.count || 20) * 0.07)) * distSc;
          let mode = 1.0;
          if (sd > 0.74) {
            const rate = 1.4 + sd2 * 2.6;
            const blink = Math.pow(0.5 + 0.5 * Math.sin(simTime * rate + sd * 12.0), 5.5);
            inten = 0.12 + 0.72 * blink;
            sz *= (0.85 + 0.55 * blink);
            mode = 2.0;
          } else if (sd > 0.42) {
            inten = 0.20 * neonCrackle(simTime * 0.72, li * 2.9);
          } else {
            inten = 0.18 + 0.08 * Math.sin(simTime * (0.85 + sd2 * 1.2) + sd * 6.28);
          }
          pushQuad(lx, ly, lz, 0, 0, 0, sz, sz, inten, mode, 1.0, Math.max(0.52, cg * 1.05), Math.min(0.32, cb * 0.85));
        }
      }
    }
    sparkGeo.instanceCount = wi;
    sPosAttr.needsUpdate = true; sDirAttr.needsUpdate = true; sSizeAttr.needsUpdate = true; sColAttr.needsUpdate = true;

    floorUniforms.uTime.value = simTime;
    floorUniforms.uBlizzard.value = blizzardFactor;
    floorUniforms.uReady.value = (iceMaskReady && envReady) ? 1.0 : (iceMaskReady ? 0.85 : 0.0);
    snowUniforms.uTime.value = simTime;
    snowUniforms.uBlizzard.value = blizzardFactor;
    driftUniforms.uTime.value = simTime;
    driftUniforms.uBlizzard.value = blizzardFactor;
  }

  function renderBlizzardPass(renderer, camera, sceneTexture) {
    blitUniforms.uSceneTex.value = sceneTexture;
    floorUniforms.uSceneTex.value = sceneTexture;
    vpMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    floorUniforms.uViewProj.value.copy(vpMat);
    renderer.render(postScene, camera);
  }

  return {
    root,
    update,
    renderBlizzardPass,
    get enabled() { return enabled; },
    get blizzardEnabled() { return blizzardEnabled; },
    get blizzardFactor() { return blizzardFactor; },
    get redFlicker() { return lastRedFlicker; },
    get simTime() { return simTime; },
    get usesPostPass() { return blizzardFactor > 0.004; },
    setEnabled(v) { enabled = Boolean(v); root.visible = enabled; },
    setBlizzard(v) { blizzardEnabled = Boolean(v); },
  };
}
