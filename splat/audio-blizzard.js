// Clean Procedural 3D Spatial Arctic Blizzard Audio Engine v4.0 (pure Web Audio HRTF)
// Howling Arctic blizzard wind + 3D crackling neon hum + 3D overhead wire sparks + 3D pressurized steam vents.
import * as THREE from "three";

export function createBlizzardAudio(fxConfig) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const steamList = emitters.filter((e) => e.kind === "steam" && (e.id.includes("hero") || (e.dist || 20) < 15));

  let ctx = null, masterGain = null, windGain = null, whistleGain = null, whistleFilt = null;
  let neonBuzzGain = null;
  let steamNodes = [], noiseBuf = null, enabled = false;
  const camPos = new THREE.Vector3(), camFwd = new THREE.Vector3(), camUp = new THREE.Vector3();

  function buildNoiseBuffer(audioCtx) {
    const len = audioCtx.sampleRate * 4;
    const buf = audioCtx.createBuffer(2, len, audioCtx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.03 * w) / 1.03;
        d[i] = w * 0.55 + last * 2.2;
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

    // 1. Deep Arctic blizzard storm wind bed
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf; windSrc.loop = true;
    const windLP = ctx.createBiquadFilter();
    windLP.type = "lowpass"; windLP.frequency.value = 340; windLP.Q.value = 1.2;
    windGain = ctx.createGain(); windGain.gain.value = 0.26;
    windSrc.connect(windLP); windLP.connect(windGain); windGain.connect(masterGain);
    windSrc.start();

    // 2. Howling Arctic wind whistle
    const whSrc = ctx.createBufferSource();
    whSrc.buffer = noiseBuf; whSrc.loop = true;
    whistleFilt = ctx.createBiquadFilter();
    whistleFilt.type = "bandpass"; whistleFilt.frequency.value = 520; whistleFilt.Q.value = 6.5;
    whistleGain = ctx.createGain(); whistleGain.gain.value = 0.07;
    whSrc.connect(whistleFilt); whistleFilt.connect(whistleGain); whistleGain.connect(masterGain);
    whSrc.start();

    // 3. 3D HRTF pressurized hot winter steam vents
    steamNodes = steamList.map((em) => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf; src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.frequency.value = 1350; bp.Q.value = 1.1;
      const g = ctx.createGain(); g.gain.value = em.id.includes("hero") ? 0.14 : 0.08;
      const panner = ctx.createPanner();
      panner.panningModel = "HRTF"; panner.distanceModel = "inverse";
      panner.refDistance = 3.5; panner.maxDistance = 36; panner.rolloffFactor = 1.3;
      panner.positionX.value = em.pos[0]; panner.positionY.value = em.pos[1]; panner.positionZ.value = em.pos[2];
      src.connect(bp); bp.connect(g); g.connect(panner); panner.connect(masterGain);
      src.start(0, Math.random() * 2.5);
      return { g, base: em.id.includes("hero") ? 0.14 : 0.08 };
    });

    // 4. 3D HRTF high-voltage neon electrical hum/crackle near right viaduct sign
    const humOsc = ctx.createOscillator();
    humOsc.type = "sawtooth"; humOsc.frequency.value = 100;
    const humBP = ctx.createBiquadFilter();
    humBP.type = "bandpass"; humBP.frequency.value = 220; humBP.Q.value = 2.5;
    neonBuzzGain = ctx.createGain(); neonBuzzGain.gain.value = 0.022;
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
    src.start(now, Math.random() * 2.0, 0.17);
  }

  function update(dt, simTime, camera, { blizzard = 1.0, fxEnabled = true, redFlicker = 1.0 } = {}) {
    if (!ctx || !enabled) return;
    camera.getWorldPosition(camPos);
    camera.getWorldDirection(camFwd);
    camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const L = ctx.listener;
    if (L.positionX) {
      L.positionX.setTargetAtTime(camPos.x, ctx.currentTime, 0.03);
      L.positionY.setTargetAtTime(camPos.y, ctx.currentTime, 0.03);
      L.positionZ.setTargetAtTime(camPos.z, ctx.currentTime, 0.03);
      L.forwardX.setTargetAtTime(camFwd.x, ctx.currentTime, 0.03);
      L.forwardY.setTargetAtTime(camFwd.y, ctx.currentTime, 0.03);
      L.forwardZ.setTargetAtTime(camFwd.z, ctx.currentTime, 0.03);
      L.upX.setTargetAtTime(camUp.x, ctx.currentTime, 0.03);
      L.upY.setTargetAtTime(camUp.y, ctx.currentTime, 0.03);
      L.upZ.setTargetAtTime(camUp.z, ctx.currentTime, 0.03);
    }
    const gust = 0.65 + 0.35 * Math.sin(simTime * 0.52) + 0.18 * Math.sin(simTime * 1.31);
    windGain.gain.setTargetAtTime((0.12 + 0.22 * blizzard) * gust, ctx.currentTime, 0.1);
    whistleFilt.frequency.setTargetAtTime(380 + 260 * Math.max(0, gust - 0.3), ctx.currentTime, 0.12);
    whistleGain.gain.setTargetAtTime(0.075 * blizzard * Math.max(0.2, gust - 0.25), ctx.currentTime, 0.12);
    if (neonBuzzGain) {
      const buzz = fxEnabled ? (0.016 + Math.abs(1.0 - redFlicker) * 0.08) : 0.0;
      neonBuzzGain.gain.setTargetAtTime(buzz, ctx.currentTime, 0.04);
    }
    for (const sn of steamNodes) sn.g.gain.setTargetAtTime(fxEnabled ? sn.base : 0.0, ctx.currentTime, 0.1);
  }

  async function setEnabled(v) {
    enabled = Boolean(v);
    if (enabled) {
      initGraph();
      if (ctx.state === "suspended") await ctx.resume();
      masterGain.gain.setTargetAtTime(0.85, ctx.currentTime, 0.15);
    } else if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.12);
    }
  }

  return {
    get enabled() { return enabled; },
    setEnabled, update, triggerSpark,
  };
}
