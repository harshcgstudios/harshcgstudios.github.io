// Photoreal 60 FPS BR2049 Radioactive Orange Dust Dynamic FX Engine v1.0
// Features environment-specific scorching radioactive wasteland elements:
//   - REAL-TIME GPU THERMAL HEAT SHIMMER & CONVECTION REFRACTION: depth-aware rising thermal air
//     waves warp distant towers, scorching horizon & rising exhaust columns in real time while
//     keeping close-up foreground metal crates & cables razor-sharp!
//   - VOLUMETRIC DIAGONAL GOLDEN-AMBER GOD-RAYS slicing down through the dust haze with 3D parallax
//   - REAL 3D WORLD-SPACE DYNAMIC LIGHTING from pulsing crimson hazard beacons, stark emerald-cyan
//     dock consoles, scorching thermal vents & overhead wire-arc flashes!
//   - 260 rolling ochre desert dust wind sheets + 3,400 swirling irradiated fallout motes & hot embers
//   - Real extracted 3D glowing lights (orange_lights.json) + scorched 3D Navier-Stokes steam/smoke
//   - Overhead wire sparks with real 3D ground/crate bounce physics + glowing settled embers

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
// PASS 1A: SCORCHED OCHRE/AMBER 3D VOLUMETRIC STEAM & BURNT-UMBER SMOKE PLUMES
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
  uniform float uHazardPulse;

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
      // Dark scorched burnt-umber industrial soot melting into luminous orange dust haze
      col *= vec3(0.58, 0.34, 0.16) * vStyle.y;
      col = mix(col, vec3(0.84, 0.52, 0.22), vStyle.z * 0.78);
    } else {
      // Naturally exposed warm ochre exhaust steam (never blown-out yellow!)
      col *= vec3(0.76, 0.56, 0.36) * vStyle.y;
      col = mix(col, vec3(0.72, 0.44, 0.18), vStyle.z * 0.55);
    }

    // Stark emerald-cyan dock console spill on nearby dock steam
    float dCyan = length(vWorldPos - vec3(0.15, -1.15, -6.25));
    col += vec3(0.06, 0.65, 0.54) * smoothstep(5.8, 1.2, dCyan) * 0.24;

    // Subtle crimson hazard warning pulse on right viaduct steam
    float dRed = length(vWorldPos - vec3(12.04, 2.51, 3.82));
    col += vec3(0.95, 0.20, 0.08) * smoothstep(8.2, 1.5, dRed) * 0.22 * uHazardPulse;

    if (uLinearOut > 0.5) col = pow(max(col, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(col, clamp(a * baseAlpha, 0.0, 0.88));
  }
`;

// ============================================================================
// PASS 1D: VOLUMETRIC DIAGONAL GOLDEN-AMBER RADIOACTIVE GOD-RAY SHAFTS
// ============================================================================
const GODRAY_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GODRAY_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSeed;
  uniform float uLinearOut;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    float xDist = abs(vUv.x - 0.5) * 2.0;
    float edgeX = pow(max(0.0, 1.0 - xDist), 2.4);
    float edgeY = smoothstep(0.0, 0.38, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
    // Subtle drifting dust-shadow bands passing across the golden sunbeams
    float band = 0.72 + 0.28 * sin(vUv.x * 11.0 + uTime * 0.32 + uSeed) * cos(vUv.y * 5.0 - uTime * 0.22);
    float a = edgeX * edgeY * band * uIntensity;
    if (a < 0.002) discard;
    vec3 col = mix(vec3(1.0, 0.54, 0.14), vec3(1.0, 0.82, 0.44), vUv.y);
    if (uLinearOut > 0.5) col = pow(max(col, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(col * a, a);
  }
`;

// ============================================================================
// PASS 1B: ADDITIVE SPARKS + RADIOACTIVE HAZARD BEACONS + EMERALD CONSOLE HALOS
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
      c = mix(vColor, vec3(1.0, 0.98, 0.90), clamp(core * 0.85, 0.0, 1.0));
    } else if (vMode < 1.5) {
      float core = exp(-d2 * 15.0) * 0.55;
      float halo = pow(max(0.0, 1.0 - sqrt(d2)), 2.3);
      intens = (halo + core) * vAlpha;
      c = mix(vColor, vec3(1.0, 0.94, 0.82), clamp(core * 0.42, 0.0, 1.0));
    } else {
      float hRay = exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.1);
      float core = exp(-d2 * 12.0);
      intens = (core * 0.85 + hRay * 0.65) * vAlpha;
      c = mix(vColor, vec3(1.0, 0.96, 0.88), clamp(core * 0.60, 0.0, 1.0));
    }
    if (uLinearOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));
    gl_FragColor = vec4(c * intens, intens);
  }
`;

// ============================================================================
// PASS 2A: REAL-TIME GPU THERMAL HEAT SHIMMER + RADIOACTIVE CONVECTION REFRACTION
//          + 3D DEPTH-RECONSTRUCTED DYNAMIC HAZARD/CONSOLE/ARC LIGHTING!
// ============================================================================
const ORANGE_POST_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const ORANGE_POST_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSceneTex;
  uniform sampler2D uDepthTex;
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  uniform vec3 uCamPos;
  uniform float uFloorY;
  uniform float uTime;
  uniform float uRad;      // 0..1 smooth radioactive + heat-shimmer toggle
  uniform float uShimmer;  // 0..1 heat-shimmer strength
  uniform vec4 uLightPosR[6];
  uniform vec4 uLightColI[6];
  uniform vec3 uHotVents[3];

  varying vec2 vUv;

  const float PI = 3.14159265359;
  const float MAX_DEPTH = 128.0;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.53);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float sampleOriginDepth(vec3 dirFromOrigin) {
    vec3 d = normalize(dirFromOrigin);
    float az = atan(d.x, -d.z);
    float el = asin(clamp(d.y, -1.0, 1.0));
    vec2 uv = vec2(az / (2.0 * PI) + 0.5, clamp(0.5 - el / PI, 0.004, 0.996));
    vec4 rg = texture2D(uDepthTex, uv);
    return (rg.r + rg.g / 255.0) * MAX_DEPTH;
  }

  void reconstructWorldPos(vec3 rayO, vec3 rayD, out vec3 wPos, out float dCam, out float dOrig) {
    float t = sampleOriginDepth(rayD);
    for (int i = 0; i < 3; i++) {
      vec3 p = rayO + rayD * t;
      float pLen = length(p);
      float dMap = sampleOriginDepth(p / max(pLen, 0.001));
      t = max(0.35, t + (dMap - pLen) * 0.85);
    }
    wPos = rayO + rayD * t;
    dCam = t;
    dOrig = length(wPos);
  }

  vec3 linToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  void main() {
    vec4 ndc = vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
    vec4 viewP = uInvProj * ndc;
    vec3 viewDir = normalize(viewP.xyz / viewP.w);
    vec3 rayD = normalize((uCamWorld * vec4(viewDir, 0.0)).xyz);

    vec3 wPos;
    float dCam, dOrig;
    reconstructWorldPos(uCamPos, rayD, wPos, dCam, dOrig);

    // 1. REAL-TIME RISING THERMAL HEAT SHIMMER REFRACTION!
    // Strongest across mid-to-far scorching skyline, hot yard horizon, and rising exhaust vent plumes;
    // gentle/near-zero on close foreground crates (<4m) so close-up metal textures stay tack-sharp!
    vec2 sampleUv = vUv;
    float ventHeat = 0.0;
    if (uRad * uShimmer > 0.005) {
      float farWeight = smoothstep(4.2, 22.0, dCam);
      float horizBand = exp(-abs(rayD.y - 0.02) * 3.2) * 0.72 + 0.28;
      float groundBake = smoothstep(uFloorY + 6.5, uFloorY + 0.2, wPos.y) * smoothstep(3.0, 10.0, dCam) * 0.55;

      // Intense localized rising heat plumes directly above the 3 scorching exhaust vents
      for (int vi = 0; vi < 3; vi++) {
        vec3 vp = uHotVents[vi];
        vec3 toV = vp - uCamPos;
        float projT = dot(toV, rayD);
        if (projT > 1.0 && projT < dCam + 3.0) {
          vec3 closest = uCamPos + rayD * projT;
          float rXZ = length(closest.xz - vp.xz);
          float hAbove = closest.y - vp.y;
          if (hAbove > -0.6 && hAbove < 8.5) {
            float colMask = smoothstep(2.6, 0.35, rXZ) * smoothstep(-0.6, 0.5, hAbove) * smoothstep(8.5, 1.5, hAbove);
            ventHeat = max(ventHeat, colMask);
          }
        }
      }

      float heatAmt = clamp(farWeight * horizBand * 0.68 + groundBake * 0.7 + ventHeat * 0.95, 0.0, 1.25) * uRad * uShimmer;

      // Multi-octave upward-convecting thermal refraction waves (realistic telephoto desert heat haze!)
      vec2 q1 = vec2(vUv.x * 24.0 + rayD.x * 4.5, vUv.y * 16.0 - uTime * 2.60);
      vec2 q2 = vec2(vUv.x * 52.0 - uTime * 0.7,  vUv.y * 38.0 - uTime * 5.20);
      float nx = (vnoise(q1) - 0.5) * 1.05 + (vnoise(q2) - 0.5) * 0.45;
      float ny = (vnoise(q1 + vec2(19.3, 7.1)) - 0.5) * 0.80 + (vnoise(q2 + vec2(11.7, 3.3)) - 0.5) * 0.40;
      float ventWave = sin(vUv.y * 85.0 - uTime * 13.5 + vUv.x * 20.0) * ventHeat * 0.22;

      vec2 disp = vec2(nx + ventWave, ny * 0.68) * (0.0028 * heatAmt);
      float edgeSafe = smoothstep(0.0, 0.03, vUv.x) * smoothstep(1.0, 0.97, vUv.x) *
                       smoothstep(0.0, 0.03, vUv.y) * smoothstep(1.0, 0.97, vUv.y);
      sampleUv = clamp(vUv + disp * edgeSafe, vec2(0.002), vec2(0.998));
    }

    vec3 col = linToSrgb(texture2D(uSceneTex, sampleUv).rgb);

    if (uRad > 0.005) {
      // Preserve exact deep Roger Deakins BR2049 splat grade — NO washed-out sky overlay!
      // Subtle localized 3D dynamic lighting (pulsing crimson beacons, emerald dock consoles & wire arcs!)
      if (dOrig < 86.0) {
        vec3 addLight = vec3(0.0);
        float albedoLift = clamp(dot(col, vec3(0.40, 0.35, 0.25)) + 0.12, 0.12, 0.85);
        for (int i = 0; i < 6; i++) {
          vec3 lPos = uLightPosR[i].xyz;
          float rad = uLightPosR[i].w;
          float inten = uLightColI[i].w;
          if (rad <= 0.1 || inten <= 0.002) continue;
          float d = length(lPos - wPos);
          if (d < rad) {
            float att = smoothstep(rad, rad * 0.08, d);
            addLight += uLightColI[i].rgb * (att * att * inten * (0.45 + 0.50 * albedoLift));
          }
        }
        col += addLight * uRad;
      }

      // Ultra-subtle radioactive film micro-scintillation (rare warm ion-grain flicks)
      float tQuant = floor(uTime * 16.0);
      float ion = hash21(floor(vUv * vec2(420.0, 240.0)) + vec2(tQuant * 13.7, tQuant * 7.3));
      float ionSpark = step(0.99965, ion) * 0.26;
      col += vec3(1.0, 0.72, 0.34) * ionSpark * uRad;
    }

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

// ============================================================================
// PASS 2B: SWIRLING WIND-BLOWN OCHRE RADIOACTIVE DESERT DUST SHEETS
// ============================================================================
const DUST_SHEET_VERT = /* glsl */ `
  attribute vec3 aBase;
  attribute vec4 aInfo;
  uniform float uTime;
  uniform vec2 uWindXZ;
  uniform float uExtent;
  uniform float uFloorY;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    vUv = uv;
    vec2 travel = uWindXZ * (uTime * aInfo.z);
    vec2 xz = mod(aBase.xz + travel + uExtent, uExtent * 2.0) - uExtent;
    float h = uFloorY + 0.35 + aBase.y + sin(uTime * 1.1 + aInfo.w) * 0.18;
    vec3 wCenter = vec3(xz.x, h, xz.y);

    float dCam = length(wCenter - cameraPosition);
    float edgeFade = smoothstep(uExtent, uExtent * 0.52, max(abs(xz.x), abs(xz.y)));
    float gust = 0.50 + 0.50 * sin(uTime * 0.72 + aInfo.w * 2.1);
    vAlpha = edgeFade * smoothstep(1.2, 3.2, dCam) * smoothstep(26.0, 10.5, dCam) * gust * 0.22;

    // Warm radioactive copper-amber dust sheet catching sunlight & emerald console glow near dock
    vec3 tint = vec3(0.92, 0.52, 0.18);
    float dCyan = length(wCenter - vec3(0.15, -1.15, -6.25));
    tint = mix(tint, vec3(0.18, 0.82, 0.70), smoothstep(6.5, 1.4, dCyan) * 0.45);
    vTint = tint;

    vec3 windDir = normalize(vec3(uWindXZ.x, 0.0, uWindXZ.y));
    vec3 upDir = vec3(0.0, 1.0, 0.0);
    vec3 p = wCenter + windDir * (position.x * aInfo.x) + upDir * (position.y * aInfo.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const DUST_SHEET_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uRad;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    float a = vAlpha * uRad;
    if (a < 0.004) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float wisp = exp(-p.x * p.x * 2.4 - p.y * p.y * 4.6);
    float swirl = 0.68 + 0.32 * sin(vUv.x * 14.0 + vUv.y * 6.0);
    gl_FragColor = vec4(vTint, clamp(wisp * swirl * a, 0.0, 0.36));
  }
`;

// ============================================================================
// PASS 2C: 3,400 3D IRRADIATED FALLOUT MOTES & RISING THERMAL EMBER FLECKS
// ============================================================================
const FALLOUT_VERT = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aMeta; // x=size, y=updraft/fall speed, z=phase, w=alpha (negative = hot rising ember!)
  uniform float uTime;
  uniform vec3 uBoxSize;
  uniform vec3 uWindVel;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;
  varying float vHot;

  void main() {
    vUv = uv;
    float isEmber = step(0.0, -aMeta.w);
    vHot = isEmber;
    float ph = aMeta.z;
    float vertVel = isEmber > 0.5 ? (0.45 + aMeta.y * 0.65) : (-0.35 - aMeta.y * 0.42);
    vec3 gust = uWindVel * (0.75 + 0.38 * sin(uTime * 0.55 + ph * 0.45));
    vec3 drift = vec3(
      gust.x * uTime + sin(uTime * 1.4 + ph) * 0.85,
      vertVel * uTime + cos(uTime * 1.1 + ph * 1.7) * 0.32,
      gust.z * uTime + cos(uTime * 1.2 + ph * 1.3) * 0.85
    );
    vec3 rel = mod(aOffset + drift - cameraPosition + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
    vec3 worldPos = cameraPosition + rel;

    float dCam = length(rel);
    float fade = smoothstep(0.55, 1.8, dCam) * smoothstep(uBoxSize.x * 0.49, uBoxSize.x * 0.22, dCam);

    vec3 tint = isEmber > 0.5
      ? mix(vec3(1.0, 0.45, 0.08), vec3(1.0, 0.86, 0.36), 0.5 + 0.5 * sin(uTime * 8.0 + ph * 5.0))
      : vec3(0.96, 0.64, 0.28);

    // Motes near central dock monitors catch eerie emerald-cyan glow
    float dCyan = length(worldPos - vec3(0.15, -1.15, -6.25));
    tint += vec3(0.12, 0.88, 0.72) * smoothstep(5.8, 1.2, dCyan) * 0.60;
    vTint = min(tint, vec3(1.35));
    vAlpha = abs(aMeta.w) * fade;

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    float sz = aMeta.x * (0.85 + 0.30 * smoothstep(4.5, 1.2, dCam));
    vec3 p = worldPos + camRight * (position.x * sz * 1.25) + camUp * (position.y * sz * 0.85);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const FALLOUT_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uRad;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;
  varying float vHot;
  void main() {
    float a = vAlpha * uRad;
    if (a < 0.006) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float disc = vHot > 0.5
      ? (exp(-r2 * 6.0) + exp(-r2 * 2.2) * 0.45)
      : (exp(-r2 * 3.4) * smoothstep(1.0, 0.20, r2));
    gl_FragColor = vec4(vTint, clamp(disc * a, 0.0, 0.92));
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

export function createOrangeFX(fxConfig, {
  isMobile = false,
  depthBuffer = null,
  fluidBaseDir = "./daytime_models/",
  sceneLights = [],
  onSparkArc = null,
} = {}) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.044;
  const extent = Number.isFinite(fxConfig?.puddle_extent) ? fxConfig.puddle_extent : 24.0;

  const steamEmitters   = emitters.filter((e) => e.kind === "steam");
  const chimneyEmitters = emitters.filter((e) => e.kind === "chimney");
  const sparkEmitters   = emitters.filter((e) => e.kind === "spark" && e.id !== "spark_dock_arm");
  const beaconEmitters  = emitters.filter((e) => e.kind === "beacon");

  const root = new THREE.Group();
  if (depthBuffer) root.add(buildDepthOccluderMesh(depthBuffer));

  const texLoader = new THREE.TextureLoader();
  const dummyTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 0]), 1, 1);
  dummyTex.needsUpdate = true;

  let steamReady = false, chimneyReady = false;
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
  const depthTex = depthBuffer ? buildDepthDataTexture(depthBuffer) : dummyTex;

  const basePlane = new THREE.PlaneGeometry(1, 1);
  const sparkPlane = new THREE.PlaneGeometry(2, 2);

  // --- PASS 1A: 3D Volumetric Scorched Amber Steam & Burnt-Umber Chimney Smoke ---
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
      fps: (isHero ? 12.2 : 10.6) * (0.90 + 0.20 * seed),
      phase: seed * 48.0, opacity: isHero ? 0.68 : 0.56, bright: isHero ? 0.92 : 0.85, haze: isHero ? 0.12 : 0.22,
      camD2: 0,
    });
    steamInstances.push({
      em, w: wBase * 1.12, h: hBase * 0.95, yBias: yBaseBias + 0.06, depthOff: isHero ? 0.26 : 0.18,
      anchorU: 0.41, anchorV: 0.945, flipU: 1.0,
      fps: (isHero ? 9.8 : 8.6) * (0.90 + 0.20 * hash1(i * 31.7)),
      phase: (seed * 48.0 + 23.0) % 48.0, opacity: (isHero ? 0.68 : 0.56) * 0.34, bright: 0.86, haze: 0.18,
      camD2: 0,
    });
  }
  const steamUniforms = {
    uPlumeTex: { value: steamAtl.pTex }, uFlowTex: { value: steamAtl.fTex }, uLoaded: { value: 0.0 },
    uGrid: { value: new THREE.Vector2(8.0, 6.0) }, uNumFrames: { value: 48.0 }, uMaxFlowUv: { value: 0.065 },
    uIsChimney: { value: 0.0 }, uLinearOut: { value: 1.0 }, uHazardPulse: { value: 0.5 },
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
    const bright = 0.85 + (dark - 0.22) * 1.1;
    const haze = Math.max(0.18, Math.min(0.65, ((em.dist || 38) - 24.0) / 52.0 + (dark - 0.24) * 0.6));
    const baseOpacity = Math.max(0.45, Math.min(0.76, 0.76 - haze * 0.32));
    const seed = hash1(i * 41.9 + 7.3);
    chimneyInstances.push({
      em, w: wBase, h: hBase, yBias: -0.65 * dFactor, yawOffset: 0.0, anchorU: 0.13, anchorV: 0.91, flipU: 0.0,
      fps: (6.4 + 1.4 * seed) / Math.max(0.85, Math.min(1.3, sc / 1.35)), phase: seed * 48.0,
      opacity: baseOpacity, bright, haze, camD2: 0,
    });
    chimneyInstances.push({
      em, w: wBase * 1.06, h: hBase * 0.95, yBias: -0.55 * dFactor, yawOffset: 0.36, anchorU: 0.13, anchorV: 0.91, flipU: 0.0,
      fps: (5.2 + 1.1 * hash1(i * 53.1)) / Math.max(0.85, Math.min(1.3, sc / 1.35)), phase: (seed * 48.0 + 21.0) % 48.0,
      opacity: baseOpacity * 0.34, bright: bright * 0.94, haze: Math.min(0.72, haze + 0.08), camD2: 0,
    });
  }
  const chimneyUniforms = {
    uPlumeTex: { value: chimAtl.pTex }, uFlowTex: { value: chimAtl.fTex }, uLoaded: { value: 0.0 },
    uGrid: { value: new THREE.Vector2(8.0, 6.0) }, uNumFrames: { value: 48.0 }, uMaxFlowUv: { value: 0.065 },
    uIsChimney: { value: 1.0 }, uLinearOut: { value: 1.0 }, uHazardPulse: { value: 0.5 },
  };
  const chimneyLayer = createPlumeLayerMesh(Math.max(1, chimneyInstances.length), basePlane, chimneyUniforms, 6);
  root.add(chimneyLayer.mesh);

  // --- PASS 1D: Subtle Volumetric Diagonal Golden-Amber God-Rays (never blows out the rich orange sky!) ---
  const godRayUniformsList = [];
  const raySpecs = [
    { pos: [ 6.5, 11.5, -24.0], w: 12.0, h: 36.0, rotY: -0.22, rotZ: -0.52, inten: 0.045, seed: 1.1 },
    { pos: [14.0, 12.0, -20.0], w: 14.0, h: 38.0, rotY: -0.45, rotZ: -0.54, inten: 0.050, seed: 3.7 },
    { pos: [-2.0, 10.5, -26.0], w: 10.5, h: 34.0, rotY:  0.10, rotZ: -0.50, inten: 0.038, seed: 6.4 },
    { pos: [19.5, 11.0,  -9.0], w: 11.5, h: 34.0, rotY: -0.95, rotZ: -0.52, inten: 0.040, seed: 9.2 },
  ];
  for (const rs of raySpecs) {
    const u = { uTime: { value: 0 }, uIntensity: { value: rs.inten }, uSeed: { value: rs.seed }, uLinearOut: { value: 1.0 } };
    godRayUniformsList.push({ u, base: rs.inten });
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(rs.w, rs.h),
      new THREE.ShaderMaterial({
        vertexShader: GODRAY_VERT, fragmentShader: GODRAY_FRAG, uniforms: u,
        transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })
    );
    mesh.position.set(...rs.pos);
    mesh.rotation.set(0, rs.rotY, rs.rotZ);
    mesh.renderOrder = 7;
    mesh.frustumCulled = false;
    root.add(mesh);
  }

  // --- PASS 1B: Dust-Lashed Swaying Overhead Cables ---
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
      const r = (c.radius || 0.03) * 1.08;
      const sag = c.sag || 1.2, sway = (c.sway || 0.35) * 1.45, ph = hash1(ci * 23.7) * 6.283;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const px = ax + dx * t, py = ay + dy * t - 4.0 * sag * t * (1.0 - t), pz = az + dz * t;
        for (const side of [-1, 1]) {
          positions.push(px, py + side * r, pz);
          uvs.push(t, side * 0.5 + 0.5);
          paramsA.push(sx * sway, sz * sway, c.dangle ? t * t : Math.sin(t * Math.PI));
          paramsB.push(ph, 1.9 + 0.7 * hash1(ci * 13.1), side);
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
          float g = sin(uTime * aPhase.y + aPhase.x) + 0.45 * sin(uTime * 3.1 + aPhase.x * 1.7);
          vec3 p = position;
          p.x += aSway.x * aSway.z * g; p.z += aSway.y * aSway.z * g;
          vTop = step(0.0, aPhase.z);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        precision mediump float; uniform float uLinearOut; varying float vTop;
        void main() {
          vec3 c = mix(vec3(0.10, 0.06, 0.03), vec3(0.55, 0.34, 0.14), vTop * 0.55);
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

  // --- PASS 1C: REAL 3D BOUNCING OVERHEAD WIRE SPARKS + PULSING RADIOACTIVE BEACONS & CONSOLES ---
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
    nextBurstIn: 0.9 + ei * 0.95 + hash1(ei * 71.3) * 1.2,
    doublePopQueued: false, rngState: (ei + 1) * 716253,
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
      sp.vx = Math.cos(th) * Math.cos(el) * spd + 1.6;
      sp.vy = Math.sin(el) * spd + 0.65 * pScale;
      sp.vz = Math.sin(th) * Math.cos(el) * spd + 0.65;
      sp.age = 0;
      sp.life = (1.80 + nextRand(sys) * 1.35) * (isHigh ? 1.32 : 1.0);
      sp.width = (0.024 + nextRand(sys) * 0.026) * Math.sqrt(pScale);
      sp.bounces = 0;
      sp.hitFlash = 0;
      spawned++;
    }
    if (onSparkArc) onSparkArc(sys.em.pos, pScale);
  }

  // Deduplicate sceneLights (min 3.2m spacing, skip diffuse hot_amber blobs!) so ZERO stacked yellow patches appear!
  const rawLights = Array.isArray(sceneLights) ? sceneLights : [];
  const extraLights = [];
  for (const lt of rawLights) {
    if (lt.kind === "hot_amber") continue;
    if (extraLights.length >= 26) break;
    const [lx, ly, lz] = lt.pos;
    let tooClose = false;
    for (const prev of extraLights) {
      if (Math.hypot(lx - prev.pos[0], ly - prev.pos[1], lz - prev.pos[2]) < 3.2) { tooClose = true; break; }
    }
    if (!tooClose) extraLights.push(lt);
  }
  const maxAdditive =
    sparkSystems.length * (sparksPerEmitter * 2 + 1) +
    beaconEmitters.length * 2 +
    extraLights.length * 2 +
    16;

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

  // ==========================================================================
  // PASS 2 SCENE: GPU HEAT SHIMMER + DYNAMIC BEACONS + DUST SHEETS + FALLOUT MOTES
  // ==========================================================================
  const postScene = new THREE.Scene();
  const lightPosR = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 0, 0));
  const lightColI = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 0, 0));
  const heroRightSteam = steamEmitters.find((e) => e.id === "vent_hero_right");
  const heroLeftSteam  = steamEmitters.find((e) => e.id === "vent_hero_left");
  const hotVents = [
    new THREE.Vector3(...(heroRightSteam ? heroRightSteam.pos : [11.8, -1.6, 4.1])),
    new THREE.Vector3(...(heroLeftSteam  ? heroLeftSteam.pos  : [-7.5, -1.4, -10.2])),
    new THREE.Vector3(0.2, -1.2, -5.8),
  ];

  const postUniforms = {
    uSceneTex: { value: dummyTex }, uDepthTex: { value: depthTex },
    uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() }, uFloorY: { value: floorY },
    uTime: { value: 0 }, uRad: { value: 1.0 }, uShimmer: { value: 1.0 },
    uLightPosR: { value: lightPosR }, uLightColI: { value: lightColI },
    uHotVents: { value: hotVents },
  };
  const postMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ vertexShader: ORANGE_POST_VERT, fragmentShader: ORANGE_POST_FRAG, uniforms: postUniforms, depthTest: false, depthWrite: false })
  );
  postMesh.renderOrder = 0;
  postMesh.frustumCulled = false;
  postScene.add(postMesh);

  if (depthBuffer) postScene.add(buildDepthOccluderMesh(depthBuffer, { depressFloorY: floorY }));

  // 260 Swirling Wind-Blown Ochre Desert Dust Sheets (renderOrder 5)
  const dustCount = isMobile ? 120 : 260;
  const dBaseArr = new Float32Array(dustCount * 3);
  const dInfoArr = new Float32Array(dustCount * 4);
  for (let i = 0; i < dustCount; i++) {
    dBaseArr[i * 3]     = (hash1(i * 11.3 + 1.0) - 0.5) * extent * 1.9;
    dBaseArr[i * 3 + 1] = hash1(i * 19.7 + 2.0) * 1.15;
    dBaseArr[i * 3 + 2] = (hash1(i * 29.1 + 3.0) - 0.5) * extent * 1.9;
    dInfoArr[i * 4]     = 1.8 + hash1(i * 37.3) * 3.2;
    dInfoArr[i * 4 + 1] = 0.40 + hash1(i * 43.9) * 0.65;
    dInfoArr[i * 4 + 2] = 2.6 + hash1(i * 53.7) * 3.0;
    dInfoArr[i * 4 + 3] = hash1(i * 61.1) * 6.283;
  }
  const dustGeo = new THREE.InstancedBufferGeometry();
  dustGeo.index = basePlane.index;
  dustGeo.attributes.position = basePlane.attributes.position;
  dustGeo.attributes.uv = basePlane.attributes.uv;
  dustGeo.setAttribute("aBase", new THREE.InstancedBufferAttribute(dBaseArr, 3));
  dustGeo.setAttribute("aInfo", new THREE.InstancedBufferAttribute(dInfoArr, 4));
  dustGeo.instanceCount = dustCount;
  const dustUniforms = {
    uTime: { value: 0 }, uWindXZ: { value: new THREE.Vector2(0.88, 0.47) },
    uExtent: { value: extent * 0.92 }, uFloorY: { value: floorY }, uRad: { value: 1.0 },
  };
  const dustMesh = new THREE.Mesh(dustGeo, new THREE.ShaderMaterial({
    vertexShader: DUST_SHEET_VERT, fragmentShader: DUST_SHEET_FRAG, uniforms: dustUniforms,
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  dustMesh.renderOrder = 5;
  dustMesh.frustumCulled = false;
  postScene.add(dustMesh);

  // 3,400 Camera-Wrapped 3D Irradiated Fallout Dust Motes & Hot Rising Ember Flecks (renderOrder 8)
  const fallCount = isMobile ? 1500 : 3400;
  const flOffArr = new Float32Array(fallCount * 3);
  const flMetaArr = new Float32Array(fallCount * 4);
  const boxW = 30.0, boxH = 18.0;
  for (let i = 0; i < fallCount; i++) {
    flOffArr[i * 3]     = hash1(i * 17.3 + 1.1) * boxW;
    flOffArr[i * 3 + 1] = hash1(i * 31.7 + 2.3) * boxH;
    flOffArr[i * 3 + 2] = hash1(i * 47.9 + 3.7) * boxW;
    const isHotEmber = hash1(i * 73.9) > 0.86;
    flMetaArr[i * 4]     = isHotEmber ? (0.018 + hash1(i * 59.3) * 0.022) : (0.016 + hash1(i * 59.3) * 0.028);
    flMetaArr[i * 4 + 1] = 0.6 + hash1(i * 67.1) * 1.4;
    flMetaArr[i * 4 + 2] = hash1(i * 83.3) * 6.283;
    const a = isHotEmber ? (0.55 + hash1(i * 97.7) * 0.35) : (0.24 + hash1(i * 97.7) * 0.34);
    flMetaArr[i * 4 + 3] = isHotEmber ? -a : a; // negative encodes glowing rising ember!
  }
  const fallGeo = new THREE.InstancedBufferGeometry();
  fallGeo.index = basePlane.index;
  fallGeo.attributes.position = basePlane.attributes.position;
  fallGeo.attributes.uv = basePlane.attributes.uv;
  fallGeo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(flOffArr, 3));
  fallGeo.setAttribute("aMeta", new THREE.InstancedBufferAttribute(flMetaArr, 4));
  fallGeo.instanceCount = fallCount;
  const fallUniforms = {
    uTime: { value: 0 }, uBoxSize: { value: new THREE.Vector3(boxW, boxH, boxW) },
    uWindVel: { value: new THREE.Vector3(2.8, 0.0, 1.45) }, uRad: { value: 1.0 },
  };
  const fallMesh = new THREE.Mesh(fallGeo, new THREE.ShaderMaterial({
    vertexShader: FALLOUT_VERT, fragmentShader: FALLOUT_FRAG, uniforms: fallUniforms,
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  fallMesh.renderOrder = 8;
  fallMesh.frustumCulled = false;
  postScene.add(fallMesh);

  let enabled = true;
  let radEnabled = true;
  let radFactor = 1.0;
  let simTime = 0;

  const camWorldPos = new THREE.Vector3();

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
    const targetR = (enabled && radEnabled) ? 1.0 : 0.0;
    radFactor += (targetR - radFactor) * Math.min(1.0, dt * 4.0);
    if (Math.abs(radFactor - targetR) < 0.002) radFactor = targetR;

    const usesPost = radFactor > 0.004;
    const linFlag = usesPost ? 1.0 : 0.0;
    steamUniforms.uLinearOut.value = linFlag;
    chimneyUniforms.uLinearOut.value = linFlag;
    sparkUniforms.uLinearOut.value = linFlag;
    cableUniforms.uLinearOut.value = linFlag;
    cableUniforms.uTime.value = simTime;
    for (const gr of godRayUniformsList) {
      gr.u.uLinearOut.value = linFlag;
      gr.u.uTime.value = simTime;
      gr.u.uIntensity.value = enabled ? gr.base * radFactor : 0.0;
    }

    const hazardPulse = Math.pow(0.5 + 0.5 * Math.sin(simTime * 2.2), 3.5);
    const hazardPulse2 = Math.pow(0.5 + 0.5 * Math.sin(simTime * 2.2 + 2.4), 3.5);
    const cyanPulse = 0.86 + 0.14 * Math.sin(simTime * 3.8);
    const heatPulse = 0.72 + 0.28 * Math.sin(simTime * 1.7);

    steamUniforms.uHazardPulse.value = hazardPulse;
    chimneyUniforms.uHazardPulse.value = hazardPulse;

    if (steamReady) steamFade = Math.min(1.0, steamFade + dt * 2.5);
    if (chimneyReady) chimneyFade = Math.min(1.0, chimneyFade + dt * 2.5);
    steamUniforms.uLoaded.value = steamFade;
    chimneyUniforms.uLoaded.value = chimneyFade;

    camera.getWorldPosition(camWorldPos);
    if (enabled) {
      updatePlumes(steamInstances, steamLayer, false);
      updatePlumes(chimneyInstances, chimneyLayer, true);
    }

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
      const dragDust = Math.exp(-4.0 * dt);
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
            sys.doublePopQueued = false; sys.nextBurstIn = (2.6 + nextRand(sys) * 4.4) / (sys.em.rate || 1.0);
          }
        }
        if (sys.arcAge < sys.arcDur) {
          const af = Math.sin((sys.arcAge / sys.arcDur) * Math.PI);
          pushQuad(ox, oy, oz, 0, 0, 0, 1.0, 1.0, af * 0.82, 1.0, 1.0, 0.82, 0.45);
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
              sp.vy = 0; sp.vx *= dragDust; sp.vz *= dragDust;
            }
          }
          if (sp.hitFlash > 0) {
            sp.hitFlash = Math.max(0, sp.hitFlash - dt);
            const hf = sp.hitFlash / 0.075;
            const sz = (0.14 + 0.14 * hf) * pScale;
            pushQuad(sp.hitX, sp.hitY, sp.hitZ, 0, 0, 0, sz, sz, hf * 0.78, 1.0, 1.0, 0.82, 0.42);
          }
          const t = sp.age / sp.life;
          const fade = Math.max(0.0, 1.0 - Math.max(0.0, (t - 0.66) / 0.34));
          const spd = Math.hypot(sp.vx, sp.vy, sp.vz);
          const cr = 1.0;
          const cg = Math.max(0.14, 0.86 - t * 0.68);
          const cb = Math.max(0.02, 0.46 - t * 0.62);
          if (spd < 0.35) {
            const coalSz = sp.width * (1.9 + 0.35 * Math.sin(simTime * 24.0 + si));
            pushQuad(sp.x, sp.y, sp.z, 0, 0, 0, coalSz, coalSz, fade * 0.90, 1.0, cr, cg, cb);
          } else {
            pushQuad(sp.x, sp.y, sp.z, sp.vx, sp.vy, sp.vz, sp.width, Math.max(0.05, spd * 0.052), fade * 0.92, 0.0, cr, cg, cb);
          }
        }
      }

      // Pulsing crimson radioactive hazard beacons piercing the orange dust skyline
      for (let bi = 0; bi < beaconEmitters.length; bi++) {
        const em = beaconEmitters[bi];
        const pulse = Math.pow(0.5 + 0.5 * Math.sin(simTime * 2.2 + bi * 1.8), 3.8);
        if (pulse > 0.03) {
          const sz = (em.radius || 0.75) * (1.2 + 1.3 * pulse);
          pushQuad(em.pos[0], em.pos[1], em.pos[2], 0, 0, 0, sz, sz, pulse * 0.92, 1.0, 1.0, 0.14, 0.08);
          pushQuad(em.pos[0], em.pos[1], em.pos[2], 0, 0, 0, sz * 1.4, sz * 0.42, pulse * 0.42, 2.0, 1.0, 0.25, 0.12);
        }
      }

      // Crisp deduplicated emerald-cyan consoles & crimson hazard lights (zero over-bright stacked blobs!)
      for (let li = 0; li < extraLights.length; li++) {
        const lt = extraLights[li];
        const [lx, ly, lz] = lt.pos;
        const [cr, cg, cb] = lt.color;
        const dist = lt.dist || 20.0;
        const seed = li * 2.31 + 0.5;
        let sz = Math.max(0.36, Math.min(1.45, 0.36 + dist * 0.020));
        let alpha = 0.16;

        if (lt.kind === "cyan_console") {
          const flick = cyanPulse * (0.92 + 0.08 * Math.sin(simTime * 19.0 + seed));
          alpha = 0.20 * flick;
          sz *= 0.72;
        } else {
          const p = Math.pow(0.5 + 0.5 * Math.sin(simTime * 2.2 + seed), 3.8);
          alpha = 0.10 + 0.34 * p;
          if (p > 0.62) {
            pushQuad(lx, ly, lz, 0, 0, 0, sz * 1.45, sz * 0.34, p * 0.26, 2.0, 1.0, 0.16, 0.10);
          }
        }
        if (alpha > 0.02) {
          pushQuad(lx, ly, lz, 0, 0, 0, sz, sz, Math.min(0.46, alpha), 1.0, cr, cg, cb);
        }
      }
    }

    sparkGeo.instanceCount = wi;
    sPosAttr.needsUpdate = true; sDirAttr.needsUpdate = true; sSizeAttr.needsUpdate = true; sColAttr.needsUpdate = true;

    // 6 Real 3D Dynamic Radioactive Environment Lights for Pass 2 world illumination!
    const setDyn = (idx, x, y, z, r, cr, cg, cb, inten) => {
      lightPosR[idx].set(x, y, z, r);
      lightColI[idx].set(cr, cg, cb, inten);
    };
    setDyn(0, 12.04, 2.51, 3.82,   16.0, 1.0, 0.16, 0.06, hazardPulse * 0.42);      // Right viaduct crimson radiation beacon
    setDyn(1, -8.5,  2.60, -2.5,   15.0, 1.0, 0.16, 0.06, hazardPulse2 * 0.40);     // Left viaduct crimson radiation beacon
    setDyn(2, 0.15, -1.15, -6.25,   8.0, 0.08, 0.88, 0.72, (cyanPulse - 0.55) * 0.55); // Stark emerald-cyan dock terminals
    setDyn(3, hotVents[0].x, hotVents[0].y + 1.0, hotVents[0].z, 10.5, 1.0, 0.46, 0.10, heatPulse * 0.26); // Hot vent thermal glow
    setDyn(4, hotVents[1].x, hotVents[1].y + 1.0, hotVents[1].z, 10.5, 1.0, 0.46, 0.10, heatPulse * 0.24); // Left vent thermal glow
    setDyn(5, arcX,  arcY,  arcZ,  14.5, 1.0, 0.82, 0.44, bestArcI * 0.85);         // Live overhead wire-arc flash!

    postUniforms.uTime.value = simTime;
    postUniforms.uRad.value = radFactor;
    dustUniforms.uTime.value = simTime;
    dustUniforms.uRad.value = radFactor;
    fallUniforms.uTime.value = simTime;
    fallUniforms.uRad.value = radFactor;
  }

  function renderPostPass(renderer, camera, sceneTexture) {
    postUniforms.uSceneTex.value = sceneTexture;
    camera.updateMatrixWorld();
    postUniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
    postUniforms.uCamWorld.value.copy(camera.matrixWorld);
    camera.getWorldPosition(postUniforms.uCamPos.value);
    renderer.render(postScene, camera);
  }

  return {
    root,
    get enabled() { return enabled; },
    get radEnabled() { return radEnabled; },
    get radFactor() { return radFactor; },
    get usesPostPass() { return radFactor > 0.004; },
    get simTime() { return simTime; },
    get hotVents() { return hotVents; },
    setEnabled(v) { enabled = Boolean(v); root.visible = enabled; },
    setRad(v) { radEnabled = Boolean(v); },
    update,
    renderPostPass,
  };
}
