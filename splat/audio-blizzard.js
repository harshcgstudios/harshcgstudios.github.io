// Pure Eerie Howling Arctic Blizzard Audio Engine v6.1 (Web Audio API)
// Desolate, haunting howling snow-wind (zero rain/sleet/steam hiss) + subtle mysterious icy ambient score.
import * as THREE from "three";
import { createAmbientScore } from "./ambient-music.js?v=1.0";

export function createBlizzardAudio(_fxConfig) {
  let ctx = null, masterGain = null, score = null;
  let subGain = null, subLP = null;
  let howl1A = null, howl1B = null, howl1LP = null, howl1Gain = null, howl1Pan = null;
  let howl2A = null, howl2B = null, howl2LP = null, howl2Gain = null, howl2Pan = null;
  let hollowFilt = null, hollowGain = null, hollowPan = null;
  let noiseBuf = null, enabled = false, musicEnabled = true;

  function buildSmoothBrownBuffer(audioCtx) {
    // 10-second ultra-smooth stereo brown noise (zero bright high-frequency hiss!)
    const len = audioCtx.sampleRate * 10;
    const buf = audioCtx.createBuffer(2, len, audioCtx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b1 = (b1 + 0.018 * w) / 1.018;
        b2 = (b2 + 0.045 * b1) / 1.045;
        d[i] = Math.max(-1, Math.min(1, b2 * 3.8));
      }
      // Crossfade last 0.25s with first 0.25s for 100% seamless loop
      const fade = Math.floor(audioCtx.sampleRate * 0.25);
      for (let i = 0; i < fade; i++) {
        const t = i / fade;
        d[len - fade + i] = d[len - fade + i] * (1 - t) + d[i] * t;
      }
    }
    return buf;
  }

  function initGraph() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    noiseBuf = buildSmoothBrownBuffer(ctx);
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    masterGain.connect(ctx.destination);

    // Subtle mysterious frozen Arctic crystalline background music
    score = createAmbientScore(ctx, masterGain, "blizzard");
    score.setMusicEnabled(musicEnabled);

    // Master warmth lowpass: guarantees ZERO rain-like high-frequency hiss ever reaches the speakers
    const masterWarmLP = ctx.createBiquadFilter();
    masterWarmLP.type = "lowpass";
    masterWarmLP.frequency.value = 920;
    masterWarmLP.Q.value = 0.7;
    masterWarmLP.connect(masterGain);

    // 1. Deep desolate frozen expanse wind bed (strictly sub-240 Hz warm air movement)
    const subSrc = ctx.createBufferSource();
    subSrc.buffer = noiseBuf; subSrc.loop = true;
    subLP = ctx.createBiquadFilter();
    subLP.type = "lowpass"; subLP.frequency.value = 185; subLP.Q.value = 1.1;
    subGain = ctx.createGain(); subGain.gain.value = 0.28;
    subSrc.connect(subLP); subLP.connect(subGain); subGain.connect(masterWarmLP);
    subSrc.start(0, 0.0);

    // 2. Primary Eerie Low Wolf-Howl Wind (205 - 395 Hz, cascaded high-Q resonant sweep)
    const h1Src = ctx.createBufferSource();
    h1Src.buffer = noiseBuf; h1Src.loop = true;
    howl1A = ctx.createBiquadFilter();
    howl1A.type = "bandpass"; howl1A.frequency.value = 275; howl1A.Q.value = 24.0;
    howl1B = ctx.createBiquadFilter();
    howl1B.type = "bandpass"; howl1B.frequency.value = 277; howl1B.Q.value = 18.0;
    howl1LP = ctx.createBiquadFilter();
    howl1LP.type = "lowpass"; howl1LP.frequency.value = 680;
    howl1Gain = ctx.createGain(); howl1Gain.gain.value = 0.42;
    howl1Pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    h1Src.connect(howl1A); howl1A.connect(howl1B); howl1B.connect(howl1LP); howl1LP.connect(howl1Gain);
    if (howl1Pan) { howl1Gain.connect(howl1Pan); howl1Pan.connect(masterWarmLP); }
    else { howl1Gain.connect(masterWarmLP); }
    h1Src.start(0, 2.1);

    // 3. Secondary Ghostly High Arctic Howl (370 - 680 Hz, lonely sweeping upper moan)
    const h2Src = ctx.createBufferSource();
    h2Src.buffer = noiseBuf; h2Src.loop = true;
    howl2A = ctx.createBiquadFilter();
    howl2A.type = "bandpass"; howl2A.frequency.value = 480; howl2A.Q.value = 28.0;
    howl2B = ctx.createBiquadFilter();
    howl2B.type = "bandpass"; howl2B.frequency.value = 478; howl2B.Q.value = 20.0;
    howl2LP = ctx.createBiquadFilter();
    howl2LP.type = "lowpass"; howl2LP.frequency.value = 840;
    howl2Gain = ctx.createGain(); howl2Gain.gain.value = 0.28;
    howl2Pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    h2Src.connect(howl2A); howl2A.connect(howl2B); howl2B.connect(howl2LP); howl2LP.connect(howl2Gain);
    if (howl2Pan) { howl2Gain.connect(howl2Pan); howl2Pan.connect(masterWarmLP); }
    else { howl2Gain.connect(masterWarmLP); }
    h2Src.start(0, 5.4);

    // 4. Hollow Desolate Steel-Tower Resonance (135 - 215 Hz eerie deep winter moan)
    const holSrc = ctx.createBufferSource();
    holSrc.buffer = noiseBuf; holSrc.loop = true;
    hollowFilt = ctx.createBiquadFilter();
    hollowFilt.type = "bandpass"; hollowFilt.frequency.value = 165; hollowFilt.Q.value = 16.0;
    hollowGain = ctx.createGain(); hollowGain.gain.value = 0.24;
    hollowPan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    holSrc.connect(hollowFilt); hollowFilt.connect(hollowGain);
    if (hollowPan) { hollowGain.connect(hollowPan); hollowPan.connect(masterWarmLP); }
    else { hollowGain.connect(masterWarmLP); }
    holSrc.start(0, 7.6);
  }

  // Intentionally silent in Blizzard so nothing breaks the pure eerie howling atmosphere
  function triggerSpark() {}

  function update(dt, simTime, _camera, { blizzard = 1.0 } = {}) {
    if (!ctx || !enabled) return;
    if (score) score.update(dt, simTime);
    const now = ctx.currentTime;
    const windAmt = 0.45 + 0.55 * Math.max(0, blizzard);

    // Slow, haunting, irregular Arctic breath cycles (7 - 12 second lonely swells)
    const bedSwell = 0.55 + 0.30 * Math.sin(simTime * 0.26) + 0.15 * Math.sin(simTime * 0.61 + 1.4);
    subGain.gain.setTargetAtTime(0.26 * windAmt * bedSwell, now, 0.22);
    subLP.frequency.setTargetAtTime(145 + 95 * bedSwell, now, 0.22);

    // Primary eerie wolf-howl: rises smoothly in pitch as the gust peaks, then drops into a hollow sigh
    const wave1 = 0.5 + 0.5 * Math.sin(simTime * 0.38 + 0.55 * Math.sin(simTime * 0.14));
    const swell1 = Math.pow(Math.max(0, 0.5 + 0.5 * Math.sin(simTime * 0.31 + 0.6)), 1.7);
    const f1 = 205 + 195 * Math.pow(wave1, 1.3);
    howl1A.frequency.setTargetAtTime(f1, now, 0.18);
    howl1B.frequency.setTargetAtTime(f1 * 1.01, now, 0.18);
    howl1A.Q.setTargetAtTime(20.0 + 14.0 * swell1, now, 0.20);
    howl1Gain.gain.setTargetAtTime(windAmt * (0.14 + 0.56 * swell1), now, 0.20);
    if (howl1Pan) howl1Pan.pan.setTargetAtTime(0.62 * Math.sin(simTime * 0.17), now, 0.25);

    // Secondary ghostly upper howl: counter-sweeps from the opposite side in haunting minor intervals
    const wave2 = 0.5 + 0.5 * Math.sin(simTime * 0.47 + 2.4 + 0.45 * Math.sin(simTime * 0.19));
    const swell2 = Math.pow(Math.max(0, 0.5 + 0.5 * Math.sin(simTime * 0.24 + 3.2)), 2.2);
    const f2 = 365 + 315 * Math.pow(wave2, 1.25);
    howl2A.frequency.setTargetAtTime(f2, now, 0.16);
    howl2B.frequency.setTargetAtTime(f2 * 0.992, now, 0.16);
    howl2A.Q.setTargetAtTime(24.0 + 16.0 * swell2, now, 0.20);
    howl2Gain.gain.setTargetAtTime(windAmt * (0.04 + 0.42 * swell2), now, 0.20);
    if (howl2Pan) howl2Pan.pan.setTargetAtTime(-0.68 * Math.sin(simTime * 0.21 + 0.9), now, 0.25);

    // Deep hollow structural moan during strong gusts
    const holWave = 0.5 + 0.5 * Math.sin(simTime * 0.22 + 1.8);
    hollowFilt.frequency.setTargetAtTime(132 + 78 * holWave, now, 0.24);
    hollowGain.gain.setTargetAtTime(windAmt * (0.10 + 0.30 * Math.pow(holWave, 1.8)), now, 0.24);
    if (hollowPan) hollowPan.pan.setTargetAtTime(0.45 * Math.cos(simTime * 0.13), now, 0.3);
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
      masterGain.gain.setTargetAtTime(0.95, ctx.currentTime, 0.25);
      if (score) score.setMusicEnabled(musicEnabled);
    } else if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.18);
    }
  }

  return {
    get enabled() { return enabled; },
    get musicEnabled() { return musicEnabled; },
    setEnabled, setMusicEnabled, update, triggerSpark,
  };
}
