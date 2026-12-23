// Procedural 3D Spatial Blade Runner Blue-Hour Dusk Audio Engine v2.2 (Web Audio HRTF)
// Twilight night-city ambience + 3D HRTF steam vents & sparks + subtle Vangelis CS-80 background score.
import * as THREE from "three";
import { createAmbientScore } from "./ambient-music.js?v=1.0";

export function createBluehourAudio(fxConfig) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const steamList = emitters.filter((e) => e.kind === "steam" && (e.id.includes("hero") || (e.dist || 20) < 15));

  let ctx = null, masterGain = null, rainGain = null, spinnerGain = null, spinnerOsc = null;
  let score = null, steamNodes = [], noiseBuf = null, enabled = false, musicEnabled = true;
  const camPos = new THREE.Vector3(), camFwd = new THREE.Vector3(), camUp = new THREE.Vector3();

  function buildNoiseBuffer(audioCtx) {
    const len = audioCtx.sampleRate * 6;
    const buf = audioCtx.createBuffer(2, len, audioCtx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.032 * w) / 1.032;
        d[i] = w * 0.34 + last * 2.1;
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

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 3.0;
    comp.connect(masterGain);

    // Subtle Vangelis CS-80 ambient background music
    score = createAmbientScore(ctx, comp, "bluehour");
    score.setMusicEnabled(musicEnabled);

    // Soft twilight city air & rain drizzle
    const rainSrc = ctx.createBufferSource(); rainSrc.buffer = noiseBuf; rainSrc.loop = true;
    const rainLP = ctx.createBiquadFilter(); rainLP.type = "lowpass"; rainLP.frequency.value = 1150;
    rainGain = ctx.createGain(); rainGain.gain.value = 0.095;
    rainSrc.connect(rainLP); rainLP.connect(rainGain); rainGain.connect(comp);
    rainSrc.start();

    // Distant cyberpunk spinner hum
    spinnerOsc = ctx.createOscillator(); spinnerOsc.type = "sawtooth"; spinnerOsc.frequency.value = 84;
    const spLP = ctx.createBiquadFilter(); spLP.type = "lowpass"; spLP.frequency.value = 165;
    spinnerGain = ctx.createGain(); spinnerGain.gain.value = 0.022;
    spinnerOsc.connect(spLP); spLP.connect(spinnerGain); spinnerGain.connect(comp);
    spinnerOsc.start();

    // 3D HRTF pressurized twilight steam vents
    steamNodes = steamList.map((em) => {
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1220; bp.Q.value = 1.15;
      const g = ctx.createGain(); g.gain.value = em.id.includes("hero") ? 0.11 : 0.06;
      const pan = ctx.createPanner();
      pan.panningModel = "HRTF"; pan.distanceModel = "inverse";
      pan.refDistance = 3.5; pan.maxDistance = 36; pan.rolloffFactor = 1.3;
      pan.positionX.value = em.pos[0]; pan.positionY.value = em.pos[1]; pan.positionZ.value = em.pos[2];
      src.connect(bp); bp.connect(g); g.connect(pan); pan.connect(comp);
      src.start(0, Math.random() * 3.5);
      return { g, base: em.id.includes("hero") ? 0.11 : 0.06 };
    });
  }

  function triggerSpark(pos, intensity = 1.0) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.15 * Math.min(1.3, intensity), now + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.14);
    const pan = ctx.createPanner();
    pan.panningModel = "HRTF"; pan.refDistance = 4.5; pan.maxDistance = 42;
    pan.positionX.value = pos[0]; pan.positionY.value = pos[1]; pan.positionZ.value = pos[2];
    src.connect(hp); hp.connect(g); g.connect(pan); pan.connect(masterGain);
    src.start(now, Math.random() * 3.0, 0.16);
  }

  function update(dt, simTime, camera, { dusk = 1.0, fxEnabled = true } = {}) {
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
    if (score) score.update(dt, simTime);
    const amb = Math.max(0.5, dusk);
    rainGain.gain.setTargetAtTime(0.092 * amb, now, 0.15);
    const spWave = 0.5 + 0.5 * Math.sin(simTime * 0.22);
    spinnerOsc.frequency.setTargetAtTime(72 + 14 * spWave, now, 0.2);
    spinnerGain.gain.setTargetAtTime((0.010 + 0.022 * spWave) * amb, now, 0.2);
    for (const sn of steamNodes) sn.g.gain.setTargetAtTime(fxEnabled ? sn.base : 0.0, now, 0.15);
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
      masterGain.gain.setTargetAtTime(0.90, ctx.currentTime, 0.30);
      if (score) score.setMusicEnabled(musicEnabled);
    } else if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.20);
    }
  }

  function triggerThunder(pos, delaySec = 0.55, intensity = 1.0) {
    if (!ctx || !enabled) return;
    const t0 = ctx.currentTime + Math.max(0.05, delaySec);
    const amp = Math.min(1.25, Math.max(0.35, intensity));

    // Distant Blade Runner 3D HRTF thunderclap: crisp mid crack + deep rolling sub-bass sky rumble!
    const pan = ctx.createPanner();
    pan.panningModel = "HRTF"; pan.distanceModel = "inverse";
    pan.refDistance = 18.0; pan.maxDistance = 140.0; pan.rolloffFactor = 0.55;
    pan.positionX.value = pos[0]; pan.positionY.value = pos[1]; pan.positionZ.value = pos[2];
    pan.connect(masterGain);

    // 1. Initial distant bolt snap
    const crack = ctx.createBufferSource(); crack.buffer = noiseBuf;
    const cBP = ctx.createBiquadFilter(); cBP.type = "bandpass"; cBP.frequency.value = 620; cBP.Q.value = 0.7;
    const cG = ctx.createGain();
    cG.gain.setValueAtTime(0.0001, t0);
    cG.gain.exponentialRampToValueAtTime(0.24 * amp, t0 + 0.025);
    cG.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.42);
    crack.connect(cBP); cBP.connect(cG); cG.connect(pan);
    crack.start(t0, Math.random() * 2.5, 0.48);

    // 2. Deep cinematic rolling thunder boom across the skyline
    const boom = ctx.createBufferSource(); boom.buffer = noiseBuf; boom.loop = true;
    const bLP = ctx.createBiquadFilter(); bLP.type = "lowpass";
    bLP.frequency.setValueAtTime(190, t0);
    bLP.frequency.exponentialRampToValueAtTime(62, t0 + 3.4);
    const bG = ctx.createGain();
    bG.gain.setValueAtTime(0.0001, t0);
    bG.gain.exponentialRampToValueAtTime(0.46 * amp, t0 + 0.14);
    bG.gain.exponentialRampToValueAtTime(0.22 * amp, t0 + 0.85);
    bG.gain.exponentialRampToValueAtTime(0.28 * amp, t0 + 1.35);
    bG.gain.exponentialRampToValueAtTime(0.0008, t0 + 3.8);
    boom.connect(bLP); bLP.connect(bG); bG.connect(pan);
    boom.start(t0, Math.random() * 2.0, 3.9);
  }

  return {
    get enabled() { return enabled; },
    get musicEnabled() { return musicEnabled; },
    setEnabled, setMusicEnabled, update, triggerSpark, triggerThunder,
  };
}
