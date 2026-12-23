// Procedural 3D Spatial Mars Red Dust Storm Audio Engine v2.0 (pure Web Audio HRTF)
// Arid Martian desert wind + proximity Geiger clicks + subtle Martian Phrygian desert sci-fi score.
import * as THREE from "three";
import { createAmbientScore } from "./ambient-music.js?v=1.0";

export function createOrangeAudio(fxConfig) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const steamList = emitters.filter((e) => e.kind === "steam" && (e.id.includes("hero") || (e.dist || 20) < 15));

  let ctx = null, masterGain = null, windGain = null, windBP = null, rumbleGain = null;
  let score = null, steamNodes = [], noiseBuf = null, clickBuf = null, enabled = false, musicEnabled = true;
  let geigerTimer = 0.15;
  const camPos = new THREE.Vector3(), camFwd = new THREE.Vector3(), camUp = new THREE.Vector3();

  function buildNoiseBuffer(audioCtx) {
    const len = audioCtx.sampleRate * 4;
    const buf = audioCtx.createBuffer(2, len, audioCtx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.025 * w) / 1.025;
        d[i] = w * 0.45 + last * 2.5;
      }
    }
    return buf;
  }

  // Ultra-short crisp Geiger-Muller tube ionization click impulse (~1.8 ms)
  function buildGeigerClickBuffer(audioCtx) {
    const len = Math.max(64, Math.floor(audioCtx.sampleRate * 0.0022));
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (len * 0.18));
      d[i] = (i < 4 ? 1.0 : (Math.random() * 2 - 1)) * env;
    }
    return buf;
  }

  function initGraph() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    noiseBuf = buildNoiseBuffer(ctx);
    clickBuf = buildGeigerClickBuffer(ctx);
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    masterGain.connect(ctx.destination);

    // Subtle Martian Phrygian desert sci-fi background score
    score = createAmbientScore(ctx, masterGain, "orange");
    score.setMusicEnabled(musicEnabled);

    // 1. Arid howling desert radiation dust wind
    const windSrc = ctx.createBufferSource(); windSrc.buffer = noiseBuf; windSrc.loop = true;
    windBP = ctx.createBiquadFilter(); windBP.type = "bandpass"; windBP.frequency.value = 420; windBP.Q.value = 1.6;
    windGain = ctx.createGain(); windGain.gain.value = 0.24;
    windSrc.connect(windBP); windBP.connect(windGain); windGain.connect(masterGain);
    windSrc.start();

    // 2. Deep arid thermal/furnace atmospheric sub-rumble
    const rSrc = ctx.createBufferSource(); rSrc.buffer = noiseBuf; rSrc.loop = true;
    const rLP = ctx.createBiquadFilter(); rLP.type = "lowpass"; rLP.frequency.value = 120;
    rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0.22;
    rSrc.connect(rLP); rLP.connect(rumbleGain); rumbleGain.connect(masterGain);
    rSrc.start();

    // 3. 3D HRTF pressurized dry steam vents
    steamNodes = steamList.map((em) => {
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1520; bp.Q.value = 1.25;
      const g = ctx.createGain(); g.gain.value = em.id.includes("hero") ? 0.12 : 0.07;
      const pan = ctx.createPanner();
      pan.panningModel = "HRTF"; pan.distanceModel = "inverse";
      pan.refDistance = 3.5; pan.maxDistance = 36; pan.rolloffFactor = 1.3;
      pan.positionX.value = em.pos[0]; pan.positionY.value = em.pos[1]; pan.positionZ.value = em.pos[2];
      src.connect(bp); bp.connect(g); g.connect(pan); pan.connect(masterGain);
      src.start(0, Math.random() * 2.5);
      return { g, base: em.id.includes("hero") ? 0.12 : 0.07 };
    });
  }

  function triggerGeigerClick(intensity = 1.0) {
    if (!ctx || !enabled || !clickBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = clickBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "bandpass";
    hp.frequency.value = 3400 + Math.random() * 1400; hp.Q.value = 1.8;
    const g = ctx.createGain();
    g.gain.value = (0.045 + Math.random() * 0.045) * intensity;
    src.connect(hp); hp.connect(g); g.connect(masterGain);
    src.start(now);
  }

  function triggerSpark(pos, intensity = 1.0) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2600;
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

  function update(dt, simTime, camera, { rad = 1.0, fxEnabled = true, hotVents = [] } = {}) {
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

    if (score) score.update(dt, simTime);
    const gust = 0.65 + 0.35 * Math.sin(simTime * 0.44) + 0.18 * Math.sin(simTime * 1.17);
    windGain.gain.setTargetAtTime((0.12 + 0.22 * rad) * gust, ctx.currentTime, 0.12);
    windBP.frequency.setTargetAtTime(320 + 240 * gust, ctx.currentTime, 0.15);
    rumbleGain.gain.setTargetAtTime(0.18 * rad, ctx.currentTime, 0.15);

    // Subtle procedural Poisson Geiger counter ticks (speeds up slightly near scorching vents/dock!)
    if (fxEnabled && rad > 0.1) {
      let proximity = 0.0;
      for (const v of hotVents) {
        const d = camPos.distanceTo(v);
        proximity = Math.max(proximity, Math.max(0, 1.0 - d / 11.0));
      }
      geigerTimer -= dt;
      if (geigerTimer <= 0) {
        triggerGeigerClick(rad * (0.75 + 0.55 * proximity));
        // Occasional quick double-tick burst like a real Geiger-Muller counter
        const rate = 2.6 + proximity * 6.5;
        geigerTimer = (-Math.log(Math.max(1e-4, Math.random())) / rate);
      }
    }

    for (const sn of steamNodes) sn.g.gain.setTargetAtTime(fxEnabled ? sn.base : 0.0, ctx.currentTime, 0.1);
  }

  function setMusicEnabled(v) {
    musicEnabled = Boolean(v);
    if (score) score.setMusicEnabled(musicEnabled);
  }

  async function setEnabled(v) {
    enabled = Boolean(v);
    if (enabled) {
      initGraph();
      if (ctx.state === "suspended") await ctx.resume();
      masterGain.gain.setTargetAtTime(0.86, ctx.currentTime, 0.15);
      if (score) score.setMusicEnabled(musicEnabled);
    } else if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.12);
    }
  }

  return {
    get enabled() { return enabled; },
    get musicEnabled() { return musicEnabled; },
    setEnabled, setMusicEnabled, update, triggerSpark,
  };
}
