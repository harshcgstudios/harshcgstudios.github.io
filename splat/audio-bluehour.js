// Procedural 3D Spatial Blade Runner Blue-Hour Dusk Audio Engine v1.0 (pure Web Audio HRTF)
// Twilight rainfall + deep Vangelis-style industrial sub-drone + 3D HRTF stuttering neon ballast buzz
// synced 1:1 to real light flickers + distant flying spinner pass-by + 3D steam vents + wire sparks.
import * as THREE from "three";

export function createBluehourAudio(fxConfig) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const steamList = emitters.filter((e) => e.kind === "steam" && (e.id.includes("hero") || (e.dist || 20) < 15));

  let ctx = null, masterGain = null, rainGain = null, droneGain = null;
  let neonRightBuzz = null, neonLeftBuzz = null, spinnerGain = null, spinnerOsc = null;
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
        last = (last + 0.04 * w) / 1.04;
        d[i] = w * 0.62 + last * 1.8;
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

    // 1. Soft twilight rain patter bed
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = noiseBuf; rainSrc.loop = true;
    const rainBP = ctx.createBiquadFilter();
    rainBP.type = "bandpass"; rainBP.frequency.value = 1850; rainBP.Q.value = 0.65;
    rainGain = ctx.createGain(); rainGain.gain.value = 0.14;
    rainSrc.connect(rainBP); rainBP.connect(rainGain); rainGain.connect(masterGain);
    rainSrc.start();

    // 2. Deep cyberpunk megacity twilight sub-hum drone (52 Hz + 78 Hz warm pad)
    const d1 = ctx.createOscillator(); d1.type = "sine"; d1.frequency.value = 52;
    const d2 = ctx.createOscillator(); d2.type = "triangle"; d2.frequency.value = 78.2;
    const dLP = ctx.createBiquadFilter(); dLP.type = "lowpass"; dLP.frequency.value = 140;
    droneGain = ctx.createGain(); droneGain.gain.value = 0.11;
    d1.connect(dLP); d2.connect(dLP); dLP.connect(droneGain); droneGain.connect(masterGain);
    d1.start(); d2.start();

    // 3. 3D HRTF flickering right viaduct neon ballast buzz
    const makeNeonBuzz = (pos, freq) => {
      const osc = ctx.createOscillator(); osc.type = "sawtooth"; osc.frequency.value = freq;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = freq * 2.4; bp.Q.value = 3.2;
      const g = ctx.createGain(); g.gain.value = 0.02;
      const pan = ctx.createPanner();
      pan.panningModel = "HRTF"; pan.refDistance = 4.0; pan.maxDistance = 30;
      pan.positionX.value = pos[0]; pan.positionY.value = pos[1]; pan.positionZ.value = pos[2];
      osc.connect(bp); bp.connect(g); g.connect(pan); pan.connect(masterGain);
      osc.start();
      return g;
    };
    neonRightBuzz = makeNeonBuzz([12.04, 2.51, 3.82], 100);
    neonLeftBuzz  = makeNeonBuzz([-9.2, 2.35, -2.6], 120);

    // 4. Subtle distant high-altitude cyberpunk spinner turbine drone
    spinnerOsc = ctx.createOscillator(); spinnerOsc.type = "sawtooth"; spinnerOsc.frequency.value = 84;
    const spLP = ctx.createBiquadFilter(); spLP.type = "lowpass"; spLP.frequency.value = 185;
    spinnerGain = ctx.createGain(); spinnerGain.gain.value = 0.018;
    spinnerOsc.connect(spLP); spLP.connect(spinnerGain); spinnerGain.connect(masterGain);
    spinnerOsc.start();

    // 5. 3D HRTF pressurized twilight steam vents
    steamNodes = steamList.map((em) => {
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1280; bp.Q.value = 1.1;
      const g = ctx.createGain(); g.gain.value = em.id.includes("hero") ? 0.13 : 0.07;
      const pan = ctx.createPanner();
      pan.panningModel = "HRTF"; pan.distanceModel = "inverse";
      pan.refDistance = 3.5; pan.maxDistance = 36; pan.rolloffFactor = 1.3;
      pan.positionX.value = em.pos[0]; pan.positionY.value = em.pos[1]; pan.positionZ.value = em.pos[2];
      src.connect(bp); bp.connect(g); g.connect(pan); pan.connect(masterGain);
      src.start(0, Math.random() * 2.5);
      return { g, base: em.id.includes("hero") ? 0.13 : 0.07 };
    });
  }

  function triggerSpark(pos, intensity = 1.0) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2500;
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

  function update(dt, simTime, camera, { dusk = 1.0, fxEnabled = true, neonFlicker = 1.0, leftFlicker = 1.0 } = {}) {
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
    rainGain.gain.setTargetAtTime(0.14 * dusk, ctx.currentTime, 0.12);
    droneGain.gain.setTargetAtTime(0.10 * dusk, ctx.currentTime, 0.15);

    // Sync electrical buzz spikes 1:1 with the flickering neon signs!
    const rBuzz = fxEnabled ? (0.015 + Math.abs(1.0 - neonFlicker) * 0.11) * dusk : 0.0;
    const lBuzz = fxEnabled ? (0.012 + Math.abs(1.0 - leftFlicker) * 0.12) * dusk : 0.0;
    neonRightBuzz.gain.setTargetAtTime(rBuzz, ctx.currentTime, 0.025);
    neonLeftBuzz.gain.setTargetAtTime(lBuzz, ctx.currentTime, 0.025);

    const spWave = 0.5 + 0.5 * Math.sin(simTime * 0.28);
    spinnerOsc.frequency.setTargetAtTime(76 + 16 * spWave, ctx.currentTime, 0.15);
    spinnerGain.gain.setTargetAtTime((0.008 + 0.022 * spWave) * dusk, ctx.currentTime, 0.15);

    for (const sn of steamNodes) sn.g.gain.setTargetAtTime(fxEnabled ? sn.base : 0.0, ctx.currentTime, 0.1);
  }

  async function setEnabled(v) {
    enabled = Boolean(v);
    if (enabled) {
      initGraph();
      if (ctx.state === "suspended") await ctx.resume();
      masterGain.gain.setTargetAtTime(0.86, ctx.currentTime, 0.15);
    } else if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.12);
    }
  }

  return {
    get enabled() { return enabled; },
    setEnabled, update, triggerSpark,
  };
}
