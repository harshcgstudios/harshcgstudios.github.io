// Real-time 3D Gaussian Splat FX Engine for Cyber-Dock 360°
// Renders curling volumetric steam, heavy skyline chimney plumes, intermittent
// high-voltage wire arcs + gravity-bouncing incandescent spark streaks, flickering
// neon halos, rooftop aviation beacons, and drifting industrial dust motes as
// NATIVE Spark dynamic Gaussian splats (globally depth-sorted with all 6M scene splats!).

import * as THREE from "three";
import { PackedSplats, SplatMesh, setPackedSplat } from "@sparkjsdev/spark";

const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// Deterministic fast hash for repeatable rich per-particle variation
function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// Smooth 3D divergence-free-like trigonometric curl turbulence (zero allocation)
function curlTurbulence(x, y, z, t, freq, out) {
  const fx = x * freq, fy = y * freq, fz = z * freq;
  const t1 = t * 0.65, t2 = t * 0.43;
  out[0] = Math.sin(fy * 1.13 + t1) * Math.cos(fz * 0.91 - t2) + 0.5 * Math.cos(fy * 2.17 - t2 * 1.3 + fz * 1.4);
  out[1] = Math.cos(fx * 1.07 - t2) * Math.sin(fz * 1.19 + t1) * 0.45;
  out[2] = Math.sin(fx * 0.97 + t1 * 0.85) * Math.cos(fy * 1.27 + t2) + 0.5 * Math.sin(fx * 2.03 + fy * 1.6 - t1);
}

// Align local +Z axis to unit vector (ux, uy, uz) without allocations -> writes [qx, qy, qz, qw]
function quatFromZAxis(ux, uy, uz, outQ) {
  // Shortest-arc quaternion from (0, 0, 1) to (ux, uy, uz)
  if (uz < -0.9999) {
    outQ[0] = 1; outQ[1] = 0; outQ[2] = 0; outQ[3] = 0;
    return;
  }
  const s = Math.sqrt((1 + uz) * 2);
  const invS = 1 / Math.max(s, 1e-6);
  outQ[0] = -uy * invS;
  outQ[1] = ux * invS;
  outQ[2] = 0;
  outQ[3] = s * 0.5;
}

// Aged fluorescent/neon tube realistic voltage hum + occasional brief flicker dip
function neonFlicker(t, seed) {
  const s1 = Math.sin(t * 2.3 + seed * 11.7);
  const s2 = Math.sin(t * 17.9 + seed * 5.3);
  const s3 = Math.sin(t * 43.1 + seed * 2.9);
  // Occasional brief ballast stutter window every ~7-11s
  const burstPhase = (t * 0.13 + seed * 0.37) % 1.0;
  let glitch = 1.0;
  if (burstPhase > 0.88 && burstPhase < 0.95) {
    glitch = (s2 * s3 > 0.15) ? 0.28 : 1.12;
  }
  return Math.max(0.18, (0.86 + 0.08 * s1 + 0.04 * s2) * glitch);
}

export function createCyberDockFX(fxConfig, { isMobile = false } = {}) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const floorY = Number.isFinite(fxConfig?.floor_y) ? fxConfig.floor_y : -3.04;

  const steamEmitters = emitters.filter((e) => e.kind === "steam");
  const chimneyEmitters = emitters.filter((e) => e.kind === "chimney");
  const sparkEmitters = emitters.filter((e) => e.kind === "spark");
  const neonEmitters = emitters.filter((e) => e.kind === "neon");
  const beaconEmitters = emitters.filter((e) => e.kind === "beacon");

  // Locate hero red neon position for real red bounce light on nearby right steam vent
  const heroRedNeon = neonEmitters.find((e) => e.id === "neon_right_red");

  const density = isMobile ? 0.65 : 1.0;

  // --- 1. Steam vent particles (continuous curling pressurized vapor) ---
  const steamParticles = [];
  for (let ei = 0; ei < steamEmitters.length; ei++) {
    const em = steamEmitters[ei];
    const isHero = em.id.includes("hero");
    const count = Math.round((isHero ? 145 : 85) * density);
    const sc = em.scale || 1.0;
    const lifeBase = isHero ? 4.4 : 3.8;
    const tint = em.tint || [0.86, 0.88, 0.86];
    for (let i = 0; i < count; i++) {
      const seed = ei * 1000 + i * 1.37;
      steamParticles.push({
        em,
        seed,
        phase: (i + hash1(seed) * 0.85) / count,
        life: lifeBase * (0.78 + 0.44 * hash1(seed + 3.1)),
        sc: sc * (0.75 + 0.55 * hash1(seed + 7.7)),
        riseSpd: (isHero ? 1.55 : 1.25) * (0.82 + 0.36 * hash1(seed + 11.3)),
        windSpd: (isHero ? 0.52 : 0.42) * (0.7 + 0.6 * hash1(seed + 19.1)),
        latOffX: (hash1(seed + 23.4) - 0.5) * 0.24 * sc,
        latOffZ: (hash1(seed + 29.8) - 0.5) * 0.24 * sc,
        shadeBias: hash1(seed + 37.2),
        tint,
        redBounce: !!em.redBounce,
      });
    }
  }

  // --- 2. Tall skyline smokestack plumes (heavy slow dark charcoal-grey billows) ---
  const chimneyParticles = [];
  for (let ei = 0; ei < chimneyEmitters.length; ei++) {
    const em = chimneyEmitters[ei];
    const count = Math.round(115 * density);
    const sc = em.scale || 1.25;
    const dScale = Math.max(0.85, Math.min(2.2, (em.dist || 40) / 36));
    const dark = em.dark ?? 0.26;
    const lifeBase = 14.5 * (0.85 + 0.25 * sc);
    for (let i = 0; i < count; i++) {
      const seed = 20000 + ei * 1000 + i * 1.73;
      chimneyParticles.push({
        em,
        seed,
        phase: (i + hash1(seed) * 0.9) / count,
        life: lifeBase * (0.80 + 0.40 * hash1(seed + 5.1)),
        baseR: 0.72 * sc * dScale * (0.78 + 0.48 * hash1(seed + 9.2)),
        riseSpd: (0.78 + 0.42 * hash1(seed + 13.7)) * sc * dScale * 0.82,
        windSpd: (1.55 + 0.85 * hash1(seed + 17.9)) * sc * dScale * 0.95,
        dark,
        shadeBias: hash1(seed + 31.4),
        offX: (hash1(seed + 41.2) - 0.5) * 0.6 * sc,
        offZ: (hash1(seed + 47.6) - 0.5) * 0.6 * sc,
      });
    }
  }

  // --- 3. Real physics intermittent wire sparks + electrical arc bursts ---
  const sparksPerEmitter = Math.round(32 * density);
  const sparkSystems = sparkEmitters.map((em, ei) => {
    const sparks = [];
    for (let i = 0; i < sparksPerEmitter; i++) {
      sparks.push({
        active: false,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        age: 0, life: 1,
        size: 0.016,
        bounced: false,
      });
    }
    // Stagger initial burst times so the first wire pops ~0.9s after load!
    return {
      em,
      ei,
      sparks,
      arcAge: 99,
      arcDur: 0.16,
      smokeAge: 99,
      nextBurstIn: 0.9 + ei * 0.75 + hash1(ei * 71.3) * 1.2,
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
    const pScale = isSmall ? 0.55 : isHigh ? 1.35 : 1.0;
    const [ox, oy, oz] = em.pos;

    sys.arcAge = 0;
    sys.arcDur = 0.11 + nextRand(sys) * 0.09;
    sys.smokeAge = 0;

    // Emit a crisp spray of 18..32 incandescent molten sparks
    const nBurst = Math.max(10, Math.floor((0.6 + 0.4 * nextRand(sys)) * sys.sparks.length));
    let spawned = 0;
    for (let i = 0; i < sys.sparks.length && spawned < nBurst; i++) {
      const sp = sys.sparks[i];
      if (sp.active && sp.age < sp.life * 0.7) continue;
      const theta = nextRand(sys) * Math.PI * 2;
      const elev = (nextRand(sys) - 0.32) * Math.PI * 0.65;
      const spd = (2.4 + nextRand(sys) * 5.2) * pScale;
      const ce = Math.cos(elev);
      sp.active = true;
      sp.x = ox + (nextRand(sys) - 0.5) * 0.14 * pScale;
      sp.y = oy + (nextRand(sys) - 0.5) * 0.10 * pScale;
      sp.z = oz + (nextRand(sys) - 0.5) * 0.14 * pScale;
      sp.vx = Math.cos(theta) * ce * spd;
      sp.vy = Math.sin(elev) * spd + 0.8 * pScale;
      sp.vz = Math.sin(theta) * ce * spd;
      sp.age = 0;
      sp.life = (0.55 + nextRand(sys) * 1.15) * (isHigh ? 1.3 : 1.0);
      sp.size = (0.011 + nextRand(sys) * 0.011) * pScale;
      sp.bounced = false;
      spawned++;
    }

    // 38% chance of an authentic quick second short-circuit crackle (bzzt-bzzt!)
    if (!sys.doublePopQueued && nextRand(sys) < 0.38) {
      sys.doublePopQueued = true;
      sys.nextBurstIn = 0.18 + nextRand(sys) * 0.22;
    } else {
      sys.doublePopQueued = false;
      const rate = em.rate || 1.0;
      sys.nextBurstIn = (2.2 + nextRand(sys) * 4.2) / rate;
    }
  }

  // --- 4. Subtle low-lying dock/yard mist + drifting industrial soot/dust motes ---
  const mistCount = Math.round(52 * density);
  const mistParticles = [];
  for (let i = 0; i < mistCount; i++) {
    const seed = 50000 + i * 3.17;
    const ang = hash1(seed) * Math.PI * 2;
    const rad = 4.2 + hash1(seed + 2.1) * 13.5;
    mistParticles.push({
      seed,
      phase: hash1(seed + 4.3),
      life: 10.0 + hash1(seed + 6.7) * 7.0,
      bx: Math.sin(ang) * rad,
      by: floorY + 0.55 + hash1(seed + 8.9) * 1.35,
      bz: -Math.cos(ang) * rad,
      wx: Math.cos(ang),
      wz: Math.sin(ang),
      radius: 1.05 + hash1(seed + 11.1) * 1.35,
    });
  }

  const moteCount = Math.round(130 * density);
  const motes = [];
  for (let i = 0; i < moteCount; i++) {
    const seed = 70000 + i * 4.91;
    const ang = hash1(seed) * Math.PI * 2;
    const rad = 2.8 + hash1(seed + 1.9) * 18.0;
    const isEmber = hash1(seed + 9.7) > 0.86;
    motes.push({
      seed,
      phase: hash1(seed + 3.1),
      life: 9.0 + hash1(seed + 5.7) * 8.0,
      bx: Math.sin(ang) * rad,
      by: floorY + 0.8 + hash1(seed + 7.3) * 8.5,
      bz: -Math.cos(ang) * rad,
      wx: Math.cos(ang),
      wz: Math.sin(ang),
      isEmber,
      size: isEmber ? (0.016 + hash1(seed + 12.1) * 0.016) : (0.014 + hash1(seed + 12.1) * 0.022),
    });
  }

  // Exact upper bound of dynamic FX splats
  const maxSplats =
    steamParticles.length +
    chimneyParticles.length +
    sparkSystems.length * (sparksPerEmitter + 6) +
    neonEmitters.length * 4 +
    beaconEmitters.length * 2 +
    mistParticles.length +
    motes.length +
    32;

  const packedSplats = new PackedSplats({ maxSplats });
  packedSplats.ensureSplats(maxSplats);
  const mesh = new SplatMesh({ packedSplats });
  mesh.frustumCulled = false;

  // Reusable scratch arrays (zero per-frame heap allocations!)
  const curl = [0, 0, 0];
  const qTmp = [0, 0, 0, 1];
  let enabled = true;
  let simTime = 0;

  // Pre-warm spark physics a little so initial frame feels alive
  function update(dtRaw) {
    if (!enabled) return;
    const dt = Math.min(0.05, Math.max(0.001, dtRaw));
    simTime += dt;
    const t = simTime;

    const arr = packedSplats.ensureSplats(maxSplats);
    let idx = 0;

    // Hero red neon flicker value (shared with nearby hero right steam vent!)
    const heroRedFlick = heroRedNeon ? neonFlicker(t, 1.37) : 1.0;

    // 1. PRESSURIZED GROUND STEAM VENTS (curling fluid wisps)
    for (let i = 0; i < steamParticles.length; i++) {
      const p = steamParticles[i];
      const age = ((t / p.life) + p.phase) % 1.0;
      const em = p.em;
      const [ox, oy, oz] = em.pos;
      const [wx, , wz] = em.wind;
      const elT = age * p.life;

      // Buoyant rise decelerating gently + wind drift accelerating with altitude
      const rise = p.riseSpd * (elT - 0.045 * elT * elT);
      const drift = p.windSpd * elT * (0.35 + 0.85 * age);

      // Base position before curl
      let x = ox + p.latOffX * (1 + age * 2.2) + wx * drift;
      let y = oy + Math.max(0, rise);
      let z = oz + p.latOffZ * (1 + age * 2.2) + wz * drift;

      // Apply smooth 3D curl eddies (tight at nozzle, wider swirls higher up)
      curlTurbulence(x, y, z, t + p.seed * 0.01, 0.55, curl);
      const eddyAmp = (0.14 + 0.78 * age) * p.sc;
      x += curl[0] * eddyAmp;
      y += curl[1] * eddyAmp * 0.5;
      z += curl[2] * eddyAmp;

      // Smooth fade in right out of pipe nozzle, long airy dissipation at top
      const fadeIn = smoothstep(0.0, 0.08, age);
      const fadeOut = 1.0 - smoothstep(0.32, 1.0, age);
      const opacity = fadeIn * fadeOut * 0.145;
      if (opacity < 0.004) continue;

      // Soft anisotropic expansion stretched gently along velocity/curl direction
      const rad = (0.16 + 0.82 * Math.pow(age, 0.78)) * p.sc;
      const vx = wx * p.windSpd + curl[0] * 0.7;
      const vy = p.riseSpd * (1 - 0.15 * age) + curl[1] * 0.3;
      const vz = wz * p.windSpd + curl[2] * 0.7;
      const vn = Math.hypot(vx, vy, vz) || 1;
      quatFromZAxis(vx / vn, vy / vn, vz / vn, qTmp);

      // Overcast industrial daylight shading: brighter upper wisps, cooler slate core
      const light = 0.74 + 0.24 * p.shadeBias + 0.10 * age;
      let r = p.tint[0] * light;
      let g = p.tint[1] * light;
      let b = p.tint[2] * light;

      // Warm crimson neon bounce light on foreground right steam rising past the vertical red sign!
      if (p.redBounce && heroRedNeon) {
        const dxn = x - heroRedNeon.pos[0];
        const dyn = y - heroRedNeon.pos[1];
        const dzn = z - heroRedNeon.pos[2];
        const dn = Math.hypot(dxn, dyn, dzn);
        const bounce = smoothstep(5.8, 1.4, dn) * 0.48 * heroRedFlick;
        r = r * (1 - bounce) + 1.0 * bounce;
        g = g * (1 - bounce) + 0.34 * bounce;
        b = b * (1 - bounce) + 0.28 * bounce;
      }

      setPackedSplat(
        arr, idx++,
        x, y, z,
        rad * 0.92, rad * 0.86, rad * 1.28,
        qTmp[0], qTmp[1], qTmp[2], qTmp[3],
        opacity,
        Math.min(1, r), Math.min(1, g), Math.min(1, b)
      );
    }

    // 2. TALL SKYLINE RED-AND-WHITE SMOKESTACK PLUMES (heavy brooding dark charcoal billows)
    for (let i = 0; i < chimneyParticles.length; i++) {
      const p = chimneyParticles[i];
      const age = ((t / p.life) + p.phase) % 1.0;
      const em = p.em;
      const [ox, oy, oz] = em.pos;
      const [wx, , wz] = em.wind;
      const elT = age * p.life;

      // Rises out of chimney lip then bends steadily into horizontal downwind plume
      const rise = p.riseSpd * elT * (1.0 - 0.32 * age);
      const drift = p.windSpd * elT * (0.28 + 0.92 * Math.pow(age, 1.15));

      let x = ox + p.offX + wx * drift;
      let y = oy + rise;
      let z = oz + p.offZ + wz * drift;

      curlTurbulence(x, y, z, t * 0.45 + p.seed * 0.01, 0.14, curl);
      const eddy = (0.45 + 2.8 * age) * p.baseR * 0.55;
      x += curl[0] * eddy;
      y += curl[1] * eddy * 0.65;
      z += curl[2] * eddy;

      const fadeIn = smoothstep(0.0, 0.06, age);
      const fadeOut = 1.0 - smoothstep(0.42, 1.0, age);
      const opacity = fadeIn * fadeOut * 0.18;
      if (opacity < 0.004) continue;

      const rad = p.baseR * (0.85 + 3.4 * Math.pow(age, 0.82));
      const vx = wx * p.windSpd * (0.4 + age) + curl[0] * 0.5;
      const vy = p.riseSpd * (1 - 0.65 * age);
      const vz = wz * p.windSpd * (0.4 + age) + curl[2] * 0.5;
      const vn = Math.hypot(vx, vy, vz) || 1;
      quatFromZAxis(vx / vn, vy / vn, vz / vn, qTmp);

      // Darker sooty core near rim, brightening slightly toward overcast ash-grey sky as it disperses
      const baseL = p.dark + 0.24 * age + 0.10 * p.shadeBias;
      setPackedSplat(
        arr, idx++,
        x, y, z,
        rad * 0.95, rad * 0.88, rad * 1.38,
        qTmp[0], qTmp[1], qTmp[2], qTmp[3],
        opacity,
        Math.min(0.76, baseL * 0.98),
        Math.min(0.77, baseL * 1.00),
        Math.min(0.78, baseL * 1.01)
      );
    }

    // 3. INTERMITTENT ELECTRICAL WIRE ARCS + GRAVITY-BOUNCING SPARK STREAKS
    for (let si = 0; si < sparkSystems.length; si++) {
      const sys = sparkSystems[si];
      sys.nextBurstIn -= dt;
      if (sys.nextBurstIn <= 0) triggerArcBurst(sys);

      const [ox, oy, oz] = sys.em.pos;
      const isSmall = sys.em.id === "spark_dock_arm";
      const pScale = isSmall ? 0.55 : sys.em.id === "spark_pylon_hi" ? 1.35 : 1.0;

      // Active electric blue-white arc core + soft corona flash right on the wire wrap!
      if (sys.arcAge < sys.arcDur) {
        sys.arcAge += dt;
        const k = 1.0 - sys.arcAge / sys.arcDur;
        const jitter = 0.65 + 0.35 * Math.abs(Math.sin(t * 140 + si * 7));
        const flash = k * jitter;
        const jx = (Math.sin(t * 210 + si) * 0.06) * pScale;
        const jy = (Math.cos(t * 185 + si) * 0.06) * pScale;

        // Blinding blue-white electrical arc center
        setPackedSplat(
          arr, idx++,
          ox + jx, oy + jy, oz,
          0.11 * pScale * (0.7 + 0.5 * flash), 0.11 * pScale * (0.7 + 0.5 * flash), 0.11 * pScale,
          0, 0, 0, 1,
          Math.min(0.95, 0.85 * flash),
          0.86, 0.96, 1.0
        );
        // Soft electric-cyan atmospheric bloom illuminating surrounding pipe/cables
        setPackedSplat(
          arr, idx++,
          ox, oy, oz,
          1.15 * pScale, 1.15 * pScale, 1.15 * pScale,
          0, 0, 0, 1,
          0.22 * flash,
          0.42, 0.78, 1.0
        );
      }

      // Brief dark-warm charred smoke puff curling up after each electrical pop
      if (sys.smokeAge < 2.2) {
        sys.smokeAge += dt;
        const sa = sys.smokeAge / 2.2;
        const sop = smoothstep(0, 0.12, sa) * (1 - smoothstep(0.25, 1, sa)) * 0.14;
        if (sop > 0.005) {
          const sr = (0.16 + 0.55 * sa) * pScale;
          setPackedSplat(
            arr, idx++,
            ox + sys.em.wind[0] * sa * 0.7, oy + 0.1 + sa * 1.45, oz + sys.em.wind[2] * sa * 0.7,
            sr, sr * 1.15, sr,
            0, 0, 0, 1,
            sop,
            0.52, 0.53, 0.55
          );
        }
      }

      // Advance & render velocity-stretched molten golden spark streaks with REAL floor bounce!
      const drag = Math.exp(-1.15 * dt);
      for (let j = 0; j < sys.sparks.length; j++) {
        const sp = sys.sparks[j];
        if (!sp.active) continue;
        sp.age += dt;
        if (sp.age >= sp.life) {
          sp.active = false;
          continue;
        }
        sp.vy -= 9.8 * dt;
        sp.vx *= drag;
        sp.vy *= drag;
        sp.vz *= drag;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.z += sp.vz * dt;

        // Concrete yard floor bounce!
        if (sp.y < floorY + 0.05) {
          sp.y = floorY + 0.05;
          if (sp.vy < -0.5) {
            sp.vy = -sp.vy * 0.34;
            sp.vx *= 0.62;
            sp.vz *= 0.62;
            sp.bounced = true;
          } else {
            sp.vy = 0;
            sp.vx *= 0.45;
            sp.vz *= 0.45;
          }
        }

        const u = sp.age / sp.life;
        const spd = Math.hypot(sp.vx, sp.vy, sp.vz);
        const invSpd = spd > 1e-4 ? 1 / spd : 0;
        if (invSpd > 0) {
          quatFromZAxis(sp.vx * invSpd, sp.vy * invSpd, sp.vz * invSpd, qTmp);
        } else {
          qTmp[0] = 0; qTmp[1] = 0; qTmp[2] = 0; qTmp[3] = 1;
        }

        // Blackbody cooling ramp: blinding white-gold -> hot amber -> molten orange -> ember red
        let cr, cg, cb;
        if (u < 0.25) {
          const k = u / 0.25;
          cr = 1.0; cg = 0.98 - 0.16 * k; cb = 0.88 - 0.58 * k;
        } else if (u < 0.65) {
          const k = (u - 0.25) / 0.40;
          cr = 1.0; cg = 0.82 - 0.46 * k; cb = 0.30 - 0.24 * k;
        } else {
          const k = (u - 0.65) / 0.35;
          cr = 1.0 - 0.38 * k; cg = 0.36 - 0.28 * k; cb = 0.06 - 0.05 * k;
        }

        const alpha = (1.0 - smoothstep(0.55, 1.0, u)) * 0.94;
        const len = Math.max(sp.size * 1.4, sp.size + spd * 0.024);
        setPackedSplat(
          arr, idx++,
          sp.x, sp.y, sp.z,
          sp.size, sp.size, len,
          qTmp[0], qTmp[1], qTmp[2], qTmp[3],
          alpha,
          cr, cg, cb
        );
      }
    }

    // 4. LIVING NEON SIGN BALLAST FLICKER HALOS (subtle authentic atmospheric bloom)
    for (let i = 0; i < neonEmitters.length; i++) {
      const em = neonEmitters[i];
      const [ox, oy, oz] = em.pos;
      const flick = em.id === "neon_right_red" ? heroRedFlick : neonFlicker(t, i * 2.17 + 0.8);
      const col = em.color || [1.0, 0.25, 0.2];
      const sz = em.size || 1.3;

      // Soft vertically elongated glow hugging the neon sign
      setPackedSplat(
        arr, idx++,
        ox, oy, oz,
        sz * 0.72, sz * 1.65, sz * 0.72,
        0, 0, 0, 1,
        0.095 * flick,
        col[0], col[1], col[2]
      );
      // Tighter bright core flicker on strong pulses
      setPackedSplat(
        arr, idx++,
        ox, oy, oz,
        sz * 0.32, sz * 0.95, sz * 0.32,
        0, 0, 0, 1,
        0.065 * flick,
        Math.min(1, col[0] + 0.15), Math.min(1, col[1] + 0.15), Math.min(1, col[2] + 0.15)
      );
    }

    // 5. TALL SKYLINE AIRCRAFT WARNING BEACONS (synchronized slow red aviation pulse)
    for (let i = 0; i < beaconEmitters.length; i++) {
      const em = beaconEmitters[i];
      const [ox, oy, oz] = em.pos;
      const cycle = ((t * 0.38) + i * 0.19) % 1.0;
      // Crisp aviation strobe: sharp flash over 0..0.16, soft glow tail 0.16..0.38, dark pause 0.38..1.0
      let pulse = 0.04;
      if (cycle < 0.14) pulse = smoothstep(0.0, 0.05, cycle);
      else if (cycle < 0.38) pulse = 1.0 - smoothstep(0.14, 0.38, cycle);
      const sz = (em.size || 0.9) * (0.75 + 0.35 * pulse);

      // Hot crimson core
      setPackedSplat(
        arr, idx++,
        ox, oy, oz,
        sz * 0.38, sz * 0.38, sz * 0.38,
        0, 0, 0, 1,
        0.85 * pulse,
        1.0, 0.18, 0.12
      );
      // Soft wide red sky-haze bloom
      setPackedSplat(
        arr, idx++,
        ox, oy, oz,
        sz * 1.85, sz * 1.85, sz * 1.85,
        0, 0, 0, 1,
        0.16 * pulse,
        1.0, 0.10, 0.06
      );
    }

    // 6. ULTRA-SUBTLE LOW GROUND VAPOR DRIFTING AROUND YARD & CENTRAL DOCK CABLES
    for (let i = 0; i < mistParticles.length; i++) {
      const m = mistParticles[i];
      const age = ((t / m.life) + m.phase) % 1.0;
      const drift = (age - 0.5) * 4.5;
      const x = m.bx + m.wx * drift;
      const y = m.by + Math.sin(t * 0.35 + m.seed) * 0.28 + age * 0.45;
      const z = m.bz + m.wz * drift;
      const alpha = smoothstep(0, 0.25, age) * (1 - smoothstep(0.55, 1, age)) * 0.032;
      if (alpha < 0.004) continue;
      setPackedSplat(
        arr, idx++,
        x, y, z,
        m.radius * 1.45, m.radius * 0.52, m.radius * 1.45,
        0, 0, 0, 1,
        alpha,
        0.74, 0.76, 0.75
      );
    }

    // 7. AMBIENT WIND-CARRIED DUST & TINY WARM EMBER MOTES (instant subtle 3D parallax life!)
    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      const age = ((t / m.life) + m.phase) % 1.0;
      const drift = (age - 0.5) * 6.0;
      const x = m.bx + m.wx * drift + Math.sin(t * 0.7 + m.seed) * 0.35;
      const y = m.by + Math.cos(t * 0.55 + m.seed * 1.3) * 0.45 + (m.isEmber ? age * 1.8 : 0);
      const z = m.bz + m.wz * drift + Math.cos(t * 0.65 + m.seed) * 0.35;
      const fade = smoothstep(0, 0.15, age) * (1 - smoothstep(0.75, 1, age));
      const alpha = fade * (m.isEmber ? 0.55 : 0.22);
      if (alpha < 0.005) continue;
      if (m.isEmber) {
        const glow = 0.75 + 0.25 * Math.sin(t * 9.0 + m.seed);
        setPackedSplat(arr, idx++, x, y, z, m.size, m.size, m.size, 0, 0, 0, 1, alpha * glow, 1.0, 0.48, 0.14);
      } else {
        setPackedSplat(arr, idx++, x, y, z, m.size, m.size, m.size, 0, 0, 0, 1, alpha, 0.72, 0.74, 0.72);
      }
    }

    packedSplats.numSplats = idx;
    packedSplats.needsUpdate = true;
    mesh.numSplats = idx;
    mesh.updateVersion();
  }

  // Run one initial frame so mesh starts populated cleanly
  update(0.016);

  return {
    mesh,
    update,
    get enabled() { return enabled; },
    setEnabled(v) {
      enabled = !!v;
      mesh.visible = enabled;
    },
    get maxSplats() { return maxSplats; },
  };
}
