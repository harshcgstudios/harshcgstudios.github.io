// Clean Procedural 3D Spatial Arctic Blizzard Audio Engine v5.0 (pure Web Audio HRTF)
// Cinematic howling Arctic wind (dual stereo resonant wolf-howl sweeps + deep gale bed +
// windblown snow sleet hiss) + 3D crackling neon hum + 3D wire sparks + 3D steam vents.
import * as THREE from "three";

export function createBlizzardAudio(fxConfig) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const steamList = emitters.filter((e) => e.kind === "steam" && (e.id.includes("hero") || (e.dist || 20) < 15));

  let ctx = null, masterGain = null;
  let windGain = null, windLP = null;
  let howl1A = null, howl1B = null, howl1Gain = null, howl1Pan = null;
  let howl2A = null, howl2B = null, howl2Gain = null, howl2Pan = null;
  let sleetFilt = null, sleetGain = null;
  let neonBuzzGain = null;
  let steamNodes = [], noiseBuf = null, enabled = false;
  const camPos = new THREE.Vector3(), camFwd = new THREE.Vector3(), camUp = new THREE.Vector3();

  function buildNoiseBuffer(audioCtx) {
    // 8-second stereo pink/brown-weighted noise buffer to avoid any audible loop seams
    const len = audioCtx.sampleRate * 8;
    const buf = audioCtx.createBuffer(2, len, audioCtx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, brown = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.0990460;
        b1 = 0.96300 * b1 + w * 0.2965164;
        b2 = 0.57000 * b2 + w * 1.0526913;
        const pink = (b0 + b1 + b2 + w * 0.1848) * 0.18;
        brown = (brown + 0.024 * w) / 1.024;
        d[i] = Math.max(-1, Math.min(1, pink * 0.72 + brown * 1.35 + w * 0.14));
      }
    }
    return buf;
  }

  function initGraph() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    noiseBuf = buildNoiseBuffer(ctx);
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    masterGain.connect(ctx.destination);

    // 1. Deep Arctic blizzard gale sub-bed
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf; windSrc.loop = true;
    windLP = ctx.createBiquadFilter();
    windLP.type = "lowpass"; windLP.frequency.value = 320; windLP.Q.value = 1.4;
    windGain = ctx.createGain(); windGain.gain.value = 0.28;
    windSrc.connect(windLP); windLP.connect(windGain); windGain.connect(masterGain);
    windSrc.start(0, 0.0);

    // 2. Primary Deep Howling Wind (dual-cascaded high-Q resonant bandpass -> authentic moaning wolf-howl!)
    const h1Src = ctx.createBufferSource();
    h1Src.buffer = noiseBuf; h1Src.loop = true;
    howl1A = ctx.createBiquadFilter();
    howl1A.type = "bandpass"; howl1A.frequency.value = 340; howl1A.Q.value = 15.0;
    howl1B = ctx.createBiquadFilter();
    howl1B.type = "bandpass"; howl1B.frequency.value = 340; howl1B.Q.value = 11.0;
    howl1Gain = ctx.createGain(); howl1Gain.gain.value = 0.22;
    howl1Pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    h1Src.connect(howl1A); howl1A.connect(howl1B); howl1B.connect(howl1Gain);
    if (howl1Pan) { howl1Gain.connect(howl1Pan); howl1Pan.connect(masterGain); }
    else { howl1Gain.connect(masterGain); }
    h1Src.start(0, 1.7);

    // 3. Secondary High Eerie Gantry/Wire Howl (counter-sweeping stereo harmonic wind whistle!)
    const h2Src = ctx.createBufferSource();
    h2Src.buffer = noiseBuf; h2Src.loop = true;
    howl2A = ctx.createBiquadFilter();
    howl2A.type = "bandpass"; howl2A.frequency.value = 690; howl2A.Q.value = 19.0;
    howl2B = ctx.createBiquadFilter();
    howl2B.type = "bandpass"; howl2B.frequency.value = 690; howl2B.Q.value = 13.0;
    howl2Gain = ctx.createGain(); howl2Gain.gain.value = 0.14;
    howl2Pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    h2Src.connect(howl2A); howl2A.connect(howl2B); howl2B.connect(howl2Gain);
    if (howl2Pan) { howl2Gain.connect(howl2Pan); howl2Pan.connect(masterGain); }
    else { howl2Gain.connect(masterGain); }
    h2Src.start(0, 4.3);

    // 4. Windblown dry snow / sleet rush (surges on gust peaks)
    const slSrc = ctx.createBufferSource();
    slSrc.buffer = noiseBuf; slSrc.loop = true;
    sleetFilt = ctx.createBiquadFilter();
    sleetFilt.type = "bandpass"; sleetFilt.frequency.value = 2800; sleetFilt.Q.value = 0.9;
    sleetGain = ctx.createGain(); sleetGain.gain.value = 0.04;
    slSrc.connect(sleetFilt); sleetFilt.connect(sleetGain); sleetGain.connect(masterGain);
    slSrc.start(0, 2.9);

    // 5. 3D HRTF pressurized hot winter steam vents
    steamNodes = steamList.map((em) => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf; src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.frequency.value = 1350; bp.Q.value = 1.1;
      const g = ctx.createGain(); g.gain.value = em.id.includes("hero") ? 0.13 : 0.07;
      const panner = ctx.createPanner();
      panner.panningModel = "HRTF"; panner.distanceModel = "inverse";
      panner.refDistance = 3.5; panner.maxDistance = 36; panner.rolloffFactor = 1.3;
      panner.positionX.value = em.pos[0]; panner.positionY.value = em.pos[1]; panner.positionZ.value = em.pos[2];
      src.connect(bp); bp.connect(g); g.connect(panner); panner.connect(masterGain);
      src.start(0, Math.random() * 5.0);
      return { g, base: em.id.includes("hero") ? 0.13 : 0.07 };
    });

    // 6. 3D HRTF high-voltage neon electrical hum/crackle near right viaduct sign
    const humOsc = ctx.createOscillator();
    humOsc.type = "sawtooth"; humOsc.frequency.value = 100;
    const humBP = ctx.createBiquadFilter();
    humBP.type = "bandpass"; humBP.frequency.value = 220; humBP.Q.value = 2.5;
    neonBuzzGain = ctx.createGain(); neonBuzzGain.gain.value = 0.020;
    const humPan = ctx.createPanner();
    humPan.panningModel = "HRTF"; humPan.refDistance = 4.0; humPan.maxDistance = 28;
    humPan.positionX.value = 12.04; humPan.positionY.value = 2.51; humPan.positionZ.value = 3.82;
    humOsc.connect(humBP); humBP.connect(neonBuzzGain); neonBuzzGain.connect(humPan); humPan.connect(masterGain);
    humOsc.start();
  }

  function triggerSpark(pos, intensity = 1.0) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass"; hp.frequency.value = 2600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.18 * Math.min(1.4, intensity), now + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.15);
    const pan = ctx.createPanner();
    pan.panningModel = "HRTF"; pan.refDistance = 4.5; pan.maxDistance = 42;
    pan.positionX.value = pos[0]; pan.positionY.value = pos[1]; pan.positionZ.value = pos[2];
    src.connect(hp); hp.connect(g); g.connect(pan); pan.connect(masterGain);
    src.start(now, Math.random() * 4.0, 0.17);
  }

  function update(dt, simTime, camera, { blizzard = 1.0, fxEnabled = true, redFlicker = 1.0 } = {}) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    camera.getWorldPosition(camPos);
    camera.getWorldDirection(camFwd);
    camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const L = ctx.listener;
    if (L.positionX) {
      L.positionX.setTargetAtTime(camPos.x, now, 0.03);
      L.positionY.setTargetAtTime(camPos.y, now, 0.03);
      L.positionZ.setTargetAtTime(camPos.z, now, 0.03);
      L.forwardX.setTargetAtTime(camFwd.x, now, 0.03);
      L.forwardY.setTargetAtTime(camFwd.y, now, 0.03);
      L.forwardZ.setTargetAtTime(camFwd.z, now, 0.03);
      L.upX.setTargetAtTime(camUp.x, now, 0.03);
      L.upY.setTargetAtTime(camUp.y, now, 0.03);
      L.upZ.setTargetAtTime(camUp.z, now, 0.03);
    }

    // Multi-frequency organic Arctic gale & howling pitch phrases (long rising/falling swells!)
    const gale = 0.58 + 0.28 * Math.sin(simTime * 0.37) + 0.14 * Math.sin(simTime * 0.91 + 1.2);
    const windAmt = 0.35 + 0.65 * Math.max(0, blizzard);

    // Deep gale rumble bed
    windGain.gain.setTargetAtTime(0.28 * windAmt * gale, now, 0.14);
    windLP.frequency.setTargetAtTime(240 + 230 * gale, now, 0.16);

    // Primary low-mid howling wind phrase (rises eerily from ~250 Hz -> ~560 Hz & fades slowly)
    const p1 = 0.5 + 0.5 * Math.sin(simTime * 0.54 + 0.4 * Math.sin(simTime * 0.19));
    const swell1 = Math.pow(Math.max(0, 0.5 + 0.5 * Math.sin(simTime * 0.41 + 0.8)), 1.6);
    const f1 = 245 + 315 * Math.pow(p1, 1.35);
    howl1A.frequency.setTargetAtTime(f1, now, 0.12);
    howl1B.frequency.setTargetAtTime(f1 * 1.015, now, 0.12);
    howl1A.Q.setTargetAtTime(12.0 + 11.0 * swell1, now, 0.15);
    howl1Gain.gain.setTargetAtTime(windAmt * (0.08 + 0.34 * swell1), now, 0.14);
    if (howl1Pan) howl1Pan.pan.setTargetAtTime(0.55 * Math.sin(simTime * 0.23), now, 0.2);

    // Secondary high ghostly gantry howl (sweeps ~520 Hz -> ~1020 Hz on counter-phase gusts)
    const p2 = 0.5 + 0.5 * Math.sin(simTime * 0.71 + 2.3 + 0.35 * Math.sin(simTime * 0.29));
    const swell2 = Math.pow(Math.max(0, 0.5 + 0.5 * Math.sin(simTime * 0.33 + 3.1)), 2.0);
    const f2 = 520 + 490 * Math.pow(p2, 1.25);
    howl2A.frequency.setTargetAtTime(f2, now, 0.11);
    howl2B.frequency.setTargetAtTime(f2 * 0.99, now, 0.11);
    howl2A.Q.setTargetAtTime(16.0 + 12.0 * swell2, now, 0.15);
    howl2Gain.gain.setTargetAtTime(windAmt * (0.03 + 0.24 * swell2), now, 0.14);
    if (howl2Pan) howl2Pan.pan.setTargetAtTime(-0.62 * Math.sin(simTime * 0.27 + 1.1), now, 0.2);

    // Windblown icy snow-sleet rush swelling on gusts
    const sleetSwell = Math.max(0, gale - 0.42);
    sleetFilt.frequency.setTargetAtTime(2100 + 2200 * sleetSwell, now, 0.14);
    sleetGain.gain.setTargetAtTime(windAmt * (0.025 + 0.085 * sleetSwell), now, 0.14);

    if (neonBuzzGain) {
      const buzz = fxEnabled ? (0.014 + Math.abs(1.0 - redFlicker) * 0.07) : 0.0;
      neonBuzzGain.gain.setTargetAtTime(buzz, now, 0.04);
    }
    for (const sn of steamNodes) sn.g.gain.setTargetAtTime(fxEnabled ? sn.base : 0.0, now, 0.1);
  }

  async function setEnabled(v) {
    enabled = Boolean(v);
    if (enabled) {
      initGraph();
      if (ctx.state === "suspended") await ctx.resume();
      masterGain.gain.setTargetAtTime(0.90, ctx.currentTime, 0.18);
    } else if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.14);
    }
  }

  return {
    get enabled() { return enabled; },
    setEnabled, update, triggerSpark,
  };
}
