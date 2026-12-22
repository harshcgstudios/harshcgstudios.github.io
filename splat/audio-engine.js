// Procedural 3D Spatial Web Audio Engine (HRTF) for Cyber-Dock 360°
// ZERO external audio file downloads! Pure Web Audio API synthesis:
//  - Camera-synced 3D HRTF AudioListener (head orientation + walking distance attenuation)
//  - 3D positional pressurized steam hiss at hero exhaust pipes
//  - 3D positional high-voltage wire spark snaps & crackles synced to live visual arcs
//  - Stereo multi-band rain patter on wet concrete + distant rolling storm thunder
//  - 3D positional patrolling Blade Runner Spinner turbine hum gliding overhead
//  - Subtle Blade Runner night sub-atmosphere pad + 3D neon transformer buzz

import * as THREE from "three";

function createNoiseBuffer(ctx, seconds = 3.0, color = "white") {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let lastBrown = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (color === "pink") {
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.095;
        b6 = w * 0.115926;
      } else if (color === "brown") {
        lastBrown = (lastBrown + 0.025 * w) / 1.025;
        out[i] = lastBrown * 2.8;
      } else {
        out[i] = w * 0.6;
      }
    }
    // Crossfade end -> start over 256 samples for 100% click-free infinite loop
    const fade = 256;
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      out[i] = out[i] * k + out[len - fade + i] * (1 - k);
    }
  }
  return buf;
}

function makePanner(ctx, pos, { refDistance = 4.0, maxDistance = 90.0, rolloffFactor = 1.2 } = {}) {
  const p = ctx.createPanner();
  p.panningModel = "HRTF";
  p.distanceModel = "inverse";
  p.refDistance = refDistance;
  p.maxDistance = maxDistance;
  p.rolloffFactor = rolloffFactor;
  if (p.positionX) {
    p.positionX.value = pos[0];
    p.positionY.value = pos[1];
    p.positionZ.value = pos[2];
  } else if (p.setPosition) {
    p.setPosition(pos[0], pos[1], pos[2]);
  }
  return p;
}

function setPannerPos(p, x, y, z, t) {
  if (p.positionX) {
    p.positionX.setTargetAtTime(x, t, 0.04);
    p.positionY.setTargetAtTime(y, t, 0.04);
    p.positionZ.setTargetAtTime(z, t, 0.04);
  } else if (p.setPosition) {
    p.setPosition(x, y, z);
  }
}

export function createSpatialAudio(fxConfig) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const findPos = (id, fb) => {
    const e = emitters.find((x) => x.id === id);
    return e ? e.pos : fb;
  };
  const heroRightPos = findPos("vent_hero_right", [10.856, -2.03, 1.447]);
  const heroLeftPos  = findPos("vent_hero_left",  [-6.405, -1.349, -2.665]);
  const redNeonPos   = findPos("neon_right_red",  [12.038, 2.513, 3.817]);

  let ctx = null;
  let masterGain = null;
  let whiteBuf = null;
  let pinkBuf = null;
  let brownBuf = null;

  let rainBodyGain = null;
  let rainPatterGain = null;
  let windGain = null;
  let windFilter = null;
  let nightPadGain = null;
  let nightFilter = null;
  let neonHumGain = null;
  let shipGain = null;
  let shipPanner = null;
  let steamGains = [];

  let active = false;
  let thunderCooldown = 9.0;

  const camPos = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const camUp  = new THREE.Vector3();
  const camQuat = new THREE.Quaternion();

  function init() {
    if (ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0001;
    masterGain.connect(ctx.destination);

    whiteBuf = createNoiseBuffer(ctx, 3.0, "white");
    pinkBuf  = createNoiseBuffer(ctx, 3.5, "pink");
    brownBuf = createNoiseBuffer(ctx, 4.0, "brown");

    const startLoop = (buf, rate = 1.0) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = rate;
      src.start();
      return src;
    };

    // 1. Ambient industrial wind & distant megacity bed
    const windSrc = startLoop(brownBuf, 0.9);
    windFilter = ctx.createBiquadFilter();
    windFilter.type = "bandpass";
    windFilter.frequency.value = 190;
    windFilter.Q.value = 1.2;
    windGain = ctx.createGain();
    windGain.gain.value = 0.14;
    windSrc.connect(windFilter).connect(windGain).connect(masterGain);

    // 2. Stereo Rain on Concrete (body wash) + High-Frequency Rain Patter on Metal
    const rainBodySrc = startLoop(pinkBuf, 1.0);
    const rainBodyFlt = ctx.createBiquadFilter();
    rainBodyFlt.type = "bandpass";
    rainBodyFlt.frequency.value = 1050;
    rainBodyFlt.Q.value = 0.55;
    rainBodyGain = ctx.createGain();
    rainBodyGain.gain.value = 0.0001;
    rainBodySrc.connect(rainBodyFlt).connect(rainBodyGain).connect(masterGain);

    const rainPatSrc = startLoop(whiteBuf, 1.15);
    const rainPatHp = ctx.createBiquadFilter();
    rainPatHp.type = "highpass";
    rainPatHp.frequency.value = 3200;
    const rainPatLp = ctx.createBiquadFilter();
    rainPatLp.type = "lowpass";
    rainPatLp.frequency.value = 8200;
    rainPatterGain = ctx.createGain();
    rainPatterGain.gain.value = 0.0001;
    rainPatSrc.connect(rainPatHp).connect(rainPatLp).connect(rainPatterGain).connect(masterGain);

    // 3. 3D Positional Pressurized Steam Vents (HRTF binaural!)
    const steamSpecs = [
      { pos: heroRightPos, freq: 1550, q: 1.4, gain: 0.24 },
      { pos: heroLeftPos,  freq: 1320, q: 1.2, gain: 0.20 },
    ];
    steamGains = steamSpecs.map((sp, i) => {
      const src = startLoop(pinkBuf, 1.05 + i * 0.12);
      const flt = ctx.createBiquadFilter();
      flt.type = "bandpass";
      flt.frequency.value = sp.freq;
      flt.Q.value = sp.q;
      const g = ctx.createGain();
      g.gain.value = sp.gain;
      const panner = makePanner(ctx, sp.pos, { refDistance: 3.4, maxDistance: 45, rolloffFactor: 1.35 });
      src.connect(flt).connect(g).connect(panner).connect(masterGain);
      return g;
    });

    // 4. Subtle Blade Runner Night Analog Sub-Pad (warm heavily-filtered Vangelis C2 + G2 drone!)
    nightFilter = ctx.createBiquadFilter();
    nightFilter.type = "lowpass";
    nightFilter.frequency.value = 210;
    nightFilter.Q.value = 2.4;
    nightPadGain = ctx.createGain();
    nightPadGain.gain.value = 0.0001;
    nightFilter.connect(nightPadGain).connect(masterGain);

    [65.41, 65.72, 98.0, 130.81].forEach((hz, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx < 2 ? "sawtooth" : "triangle";
      osc.frequency.value = hz;
      const og = ctx.createGain();
      og.gain.value = idx < 2 ? 0.14 : 0.08;
      osc.connect(og).connect(nightFilter);
      osc.start();
    });

    // 5. 3D Positional Red Neon Sign Transformer Buzz
    const neonOsc = ctx.createOscillator();
    neonOsc.type = "sawtooth";
    neonOsc.frequency.value = 120;
    const neonFlt = ctx.createBiquadFilter();
    neonFlt.type = "bandpass";
    neonFlt.frequency.value = 240;
    neonFlt.Q.value = 4.5;
    neonHumGain = ctx.createGain();
    neonHumGain.gain.value = 0.0001;
    const neonPanner = makePanner(ctx, redNeonPos, { refDistance: 2.5, maxDistance: 22, rolloffFactor: 1.6 });
    neonOsc.connect(neonFlt).connect(neonHumGain).connect(neonPanner).connect(masterGain);
    neonOsc.start();

    // 6. 3D Positional Patrolling Spinner Low Turbine Drone (tracks closest ship in 3D!)
    shipPanner = makePanner(ctx, [34, 20, 0], { refDistance: 12.0, maxDistance: 120, rolloffFactor: 1.1 });
    const shipFlt = ctx.createBiquadFilter();
    shipFlt.type = "lowpass";
    shipFlt.frequency.value = 240;
    shipFlt.Q.value = 1.6;
    shipGain = ctx.createGain();
    shipGain.gain.value = 0.0001;
    shipFlt.connect(shipGain).connect(shipPanner).connect(masterGain);

    [76.0, 114.2].forEach((hz, i) => {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = hz;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 0.24 : 0.12;
      osc.connect(g).connect(shipFlt);
      osc.start();
    });
    const shipJet = startLoop(brownBuf, 0.75);
    const shipJetG = ctx.createGain();
    shipJetG.gain.value = 0.28;
    shipJet.connect(shipJetG).connect(shipFlt);
  }

  function triggerThunder() {
    if (!ctx || !active || !brownBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = brownBuf;
    src.playbackRate.value = 0.42 + Math.random() * 0.20;
    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.setValueAtTime(145, now);
    flt.frequency.exponentialRampToValueAtTime(48, now + 3.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 3.8);
    src.connect(flt).connect(g).connect(masterGain);
    src.start(now);
    src.stop(now + 4.0);
  }

  // Trigger instant 3D positional high-voltage spark snap + sizzle at exact wire junction coordinates!
  function triggerSpark(pos, intensity = 1.0) {
    if (!ctx || !active || !whiteBuf) return;
    const now = ctx.currentTime;
    const panner = makePanner(ctx, pos, { refDistance: 4.5, maxDistance: 55, rolloffFactor: 1.3 });
    panner.connect(masterGain);

    // Primary sharp electrical snap + brief metallic crackle tail
    const src = ctx.createBufferSource();
    src.buffer = whiteBuf;
    src.playbackRate.value = 1.2 + Math.random() * 0.4;
    const hp = ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.setValueAtTime(3600 + Math.random() * 1400, now);
    hp.Q.value = 1.1;

    const g = ctx.createGain();
    const peak = Math.min(0.45, 0.26 * intensity);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.006);
    g.gain.exponentialRampToValueAtTime(peak * 0.18, now + 0.055);
    g.gain.linearRampToValueAtTime(peak * 0.42, now + 0.085);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    src.connect(hp).connect(g).connect(panner);
    src.start(now, Math.random() * 1.5, 0.28);
    src.onended = () => {
      try { src.disconnect(); hp.disconnect(); g.disconnect(); panner.disconnect(); } catch {}
    };
  }

  async function setEnabled(on) {
    if (on) {
      init();
      if (!ctx) return false;
      if (ctx.state === "suspended") {
        try { await ctx.resume(); } catch { return false; }
      }
      active = true;
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(0.62, now, 0.22);
      return true;
    } else {
      active = false;
      if (ctx && masterGain) {
        const now = ctx.currentTime;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(0.0001, now, 0.12);
      }
      return false;
    }
  }

  function update(dt, t, camera, { rain = 0, night = 0, redFlicker = 1, closestShipPos = null, fxEnabled = true } = {}) {
    if (!ctx || !active) return;
    const now = ctx.currentTime;

    // 1. Sync 3D AudioListener pose directly to Three.js camera!
    if (camera) {
      camera.getWorldPosition(camPos);
      camera.getWorldQuaternion(camQuat);
      camFwd.set(0, 0, -1).applyQuaternion(camQuat);
      camUp.set(0, 1, 0).applyQuaternion(camQuat);
      const L = ctx.listener;
      if (L.positionX) {
        L.positionX.setTargetAtTime(camPos.x, now, 0.02);
        L.positionY.setTargetAtTime(camPos.y, now, 0.02);
        L.positionZ.setTargetAtTime(camPos.z, now, 0.02);
        L.forwardX.setTargetAtTime(camFwd.x, now, 0.02);
        L.forwardY.setTargetAtTime(camFwd.y, now, 0.02);
        L.forwardZ.setTargetAtTime(camFwd.z, now, 0.02);
        L.upX.setTargetAtTime(camUp.x, now, 0.02);
        L.upY.setTargetAtTime(camUp.y, now, 0.02);
        L.upZ.setTargetAtTime(camUp.z, now, 0.02);
      } else if (L.setPosition) {
        L.setPosition(camPos.x, camPos.y, camPos.z);
        L.setOrientation(camFwd.x, camFwd.y, camFwd.z, camUp.x, camUp.y, camUp.z);
      }
    }

    const fxMul = fxEnabled ? 1.0 : 0.0;
    // Dynamic wind gusts
    const gust = 0.72 + 0.28 * Math.sin(t * 0.34) + 0.15 * Math.cos(t * 0.77);
    windFilter.frequency.setTargetAtTime(175 + 95 * rain + 60 * gust, now, 0.15);
    windGain.gain.setTargetAtTime((0.12 + 0.08 * rain) * gust * fxMul, now, 0.15);

    // Rain wash & delicate metal roof patter
    rainBodyGain.gain.setTargetAtTime(0.32 * rain * fxMul, now, 0.18);
    rainPatterGain.gain.setTargetAtTime(0.085 * rain * fxMul, now, 0.18);

    // Occasional soft distant rolling thunder during rain
    if (rain > 0.45 && fxEnabled) {
      thunderCooldown -= dt;
      if (thunderCooldown <= 0) {
        triggerThunder();
        thunderCooldown = 16.0 + Math.random() * 14.0;
      }
    }

    // Blade Runner midnight synth pad + neon ballast hum
    nightPadGain.gain.setTargetAtTime(0.11 * night * fxMul, now, 0.25);
    nightFilter.frequency.setTargetAtTime(175 + 85 * (0.5 + 0.5 * Math.sin(t * 0.21)), now, 0.2);
    neonHumGain.gain.setTargetAtTime((0.02 + 0.04 * night) * redFlicker * fxMul, now, 0.05);

    // Steam vents fade down if FX toggled off
    for (let i = 0; i < steamGains.length; i++) {
      steamGains[i].gain.setTargetAtTime((i === 0 ? 0.26 : 0.21) * fxMul, now, 0.15);
    }

    // Patrolling distant Spinner turbine drone glides overhead in 3D during Night Blade Runner!
    const shipAmp = night * fxMul;
    shipGain.gain.setTargetAtTime(0.34 * shipAmp, now, 0.2);
    if (closestShipPos && shipPanner) {
      setPannerPos(shipPanner, closestShipPos.x, closestShipPos.y, closestShipPos.z, now);
    }
  }

  return {
    get enabled() { return active; },
    setEnabled,
    update,
    triggerSpark,
  };
}
