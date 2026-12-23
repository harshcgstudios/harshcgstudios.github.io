// Procedural Blade Runner CS-80 Ambient Score + 3D Spatial Audio Engine v2.0 (Web Audio API)
// Lush Vangelis-inspired detuned CS-80 brass pads, slow pitch-gliding noir synth lead,
// 5.5s Lexicon-style stereo cathedral reverb, stereo tape delay, deep sub-bass,
// plus subtle twilight night-city ambience, 3D steam vents & overhead wire sparks.
import * as THREE from "three";

const MIDI_TO_HZ = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Rich Blade Runner noir chord progression in C minor / Lydian twilight (each chord holds ~9.5s)
const CHORD_PROGRESSION = [
  { root: 36, notes: [48, 55, 58, 62, 63] }, // Cm9
  { root: 32, notes: [44, 51, 55, 60, 62] }, // Abmaj7#11
  { root: 29, notes: [41, 48, 51, 55, 56] }, // Fm9
  { root: 31, notes: [43, 50, 53, 60, 62] }, // Gm7sus4
  { root: 39, notes: [51, 58, 62, 65, 67] }, // Ebmaj9
  { root: 37, notes: [49, 56, 60, 65, 67] }, // Dbmaj7#11 (classic noir swell)
];

// Melancholic C-minor / Dorian CS-80 lead phrases (sparse, haunting, lyrical)
const LEAD_MOTIFS = [
  [67, 70, 72, 74, 70],       // G4 - Bb4 - C5 - D5 - Bb4
  [75, 74, 72, 67],           // Eb5 - D5 - C5 - G4
  [65, 67, 70, 67, 63],       // F4 - G4 - Bb4 - G4 - Eb4
  [72, 74, 75, 79, 74],       // C5 - D5 - Eb5 - G5 - D5
  [70, 67, 65, 62, 60],       // Bb4 - G4 - F4 - D4 - C4
];

export function createBluehourAudio(fxConfig) {
  const emitters = Array.isArray(fxConfig?.emitters) ? fxConfig.emitters : [];
  const steamList = emitters.filter((e) => e.kind === "steam" && (e.id.includes("hero") || (e.dist || 20) < 15));

  let ctx = null, masterGain = null, musicBus = null, reverbSend = null, delayL = null, delayR = null;
  let padVoices = [], padFilter = null, padGain = null;
  let subOsc = null, subGain = null;
  let rainGain = null, spinnerGain = null, spinnerOsc = null;
  let steamNodes = [], noiseBuf = null, enabled = false;

  let chordIdx = 0, chordTimer = 0.0;
  let leadTimer = 2.6, motifIdx = 0, motifStep = 0, lastLeadHz = MIDI_TO_HZ(67);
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
        d[i] = w * 0.32 + last * 2.1;
      }
    }
    return buf;
  }

  // Lush 5.5-second warm stereo Lexicon-224-style cathedral reverb impulse response
  function buildCathedralReverbIR(audioCtx) {
    const sr = audioCtx.sampleRate;
    const dur = 5.4;
    const len = Math.floor(sr * dur);
    const buf = audioCtx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Soft pre-delay attack (~28ms) + silky exponential decay
        const attack = Math.min(1.0, i / (sr * 0.028));
        const decay = Math.pow(1.0 - t, 2.75) * Math.exp(-t * 2.1);
        const w = Math.random() * 2 - 1;
        // Progressively darken tail so reverb sounds warm & analog like Lexicon 224!
        const coef = 0.24 - 0.16 * t;
        lp += coef * (w - lp);
        d[i] = lp * attack * decay * 0.85;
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

    // Master gentle safety compressor so lush stacked pads + reverb never clip
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 3.2;
    comp.attack.value = 0.02; comp.release.value = 0.25;
    comp.connect(masterGain);

    musicBus = ctx.createGain();
    musicBus.gain.value = 0.82;
    musicBus.connect(comp);

    // Huge 5.5s Lexicon-style stereo cathedral reverb
    const convolver = ctx.createConvolver();
    convolver.buffer = buildCathedralReverbIR(ctx);
    const revHP = ctx.createBiquadFilter(); revHP.type = "highpass"; revHP.frequency.value = 130;
    const revLP = ctx.createBiquadFilter(); revLP.type = "lowpass"; revLP.frequency.value = 3400;
    const revWet = ctx.createGain(); revWet.gain.value = 0.68;
    reverbSend = ctx.createGain(); reverbSend.gain.value = 1.0;
    reverbSend.connect(convolver);
    convolver.connect(revHP); revHP.connect(revLP); revLP.connect(revWet); revWet.connect(musicBus);

    // Warm stereo ping-pong tape echo (for floating CS-80 brass lead notes!)
    delayL = ctx.createDelay(1.5); delayL.delayTime.value = 0.44;
    delayR = ctx.createDelay(1.5); delayR.delayTime.value = 0.66;
    const dLP = ctx.createBiquadFilter(); dLP.type = "lowpass"; dLP.frequency.value = 1900;
    const fbL = ctx.createGain(); fbL.gain.value = 0.42;
    const fbR = ctx.createGain(); fbR.gain.value = 0.38;
    const panL = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const panR = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const dWet = ctx.createGain(); dWet.gain.value = 0.32;
    delayL.connect(dLP); dLP.connect(fbL); fbL.connect(delayR);
    delayR.connect(fbR); fbR.connect(delayL);
    if (panL && panR) {
      panL.pan.value = -0.65; panR.pan.value = 0.65;
      delayL.connect(panL); panL.connect(dWet);
      delayR.connect(panR); panR.connect(dWet);
    } else {
      delayL.connect(dWet); delayR.connect(dWet);
    }
    dWet.connect(musicBus);
    dWet.connect(reverbSend);

    // 1. Lush Detuned Yamaha CS-80 Analog Pad Choir (5 notes x 2 detuned sawtooth voices = 10 oscillators!)
    padFilter = ctx.createBiquadFilter();
    padFilter.type = "lowpass";
    padFilter.frequency.value = 520;
    padFilter.Q.value = 2.4;

    const padWarm = ctx.createBiquadFilter();
    padWarm.type = "lowshelf"; padWarm.frequency.value = 240; padWarm.gain.value = 3.5;

    padGain = ctx.createGain();
    padGain.gain.value = 0.14;
    padFilter.connect(padWarm);
    padWarm.connect(padGain);
    padGain.connect(musicBus);
    padGain.connect(reverbSend);

    const firstChord = CHORD_PROGRESSION[0];
    padVoices = firstChord.notes.map((midi, ni) => {
      const hz = MIDI_TO_HZ(midi);
      const oA = ctx.createOscillator(); oA.type = "sawtooth"; oA.frequency.value = hz; oA.detune.value = -7.5;
      const oB = ctx.createOscillator(); oB.type = "sawtooth"; oB.frequency.value = hz; oB.detune.value = +7.5;
      const vG = ctx.createGain(); vG.gain.value = ni === 0 ? 0.24 : 0.16;
      const vPan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      oA.connect(vG); oB.connect(vG);
      if (vPan) {
        vPan.pan.value = ((ni / 4) * 2 - 1) * 0.55;
        vG.connect(vPan); vPan.connect(padFilter);
      } else {
        vG.connect(padFilter);
      }
      oA.start(); oB.start();
      return { oA, oB };
    });

    // 2. Deep Warm Analog Sub-Bass Pedal (glides smoothly along chord roots)
    subOsc = ctx.createOscillator(); subOsc.type = "sine"; subOsc.frequency.value = MIDI_TO_HZ(firstChord.root);
    const subTri = ctx.createOscillator(); subTri.type = "triangle"; subTri.frequency.value = MIDI_TO_HZ(firstChord.root + 12);
    const subLP = ctx.createBiquadFilter(); subLP.type = "lowpass"; subLP.frequency.value = 145;
    subGain = ctx.createGain(); subGain.gain.value = 0.22;
    subOsc.connect(subLP); subTri.connect(subLP); subLP.connect(subGain); subGain.connect(musicBus);
    subOsc.start(); subTri.start();
    subOsc._tri = subTri;

    // 3. Soft Distant Night-City Twilight Air & Drizzle (kept delicate underneath the score!)
    const rainSrc = ctx.createBufferSource(); rainSrc.buffer = noiseBuf; rainSrc.loop = true;
    const rainLP = ctx.createBiquadFilter(); rainLP.type = "lowpass"; rainLP.frequency.value = 620;
    rainGain = ctx.createGain(); rainGain.gain.value = 0.045;
    rainSrc.connect(rainLP); rainLP.connect(rainGain); rainGain.connect(comp);
    rainSrc.start();

    // 4. Subtle distant high-altitude cyberpunk spinner turbine hum
    spinnerOsc = ctx.createOscillator(); spinnerOsc.type = "sawtooth"; spinnerOsc.frequency.value = 84;
    const spLP = ctx.createBiquadFilter(); spLP.type = "lowpass"; spLP.frequency.value = 160;
    spinnerGain = ctx.createGain(); spinnerGain.gain.value = 0.014;
    spinnerOsc.connect(spLP); spLP.connect(spinnerGain); spinnerGain.connect(comp);
    spinnerOsc.start();

    // 5. Gentle 3D HRTF pressurized twilight steam vents (balanced subtly with music)
    steamNodes = steamList.map((em) => {
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1150; bp.Q.value = 1.2;
      const g = ctx.createGain(); g.gain.value = em.id.includes("hero") ? 0.055 : 0.032;
      const pan = ctx.createPanner();
      pan.panningModel = "HRTF"; pan.distanceModel = "inverse";
      pan.refDistance = 3.5; pan.maxDistance = 34; pan.rolloffFactor = 1.4;
      pan.positionX.value = em.pos[0]; pan.positionY.value = em.pos[1]; pan.positionZ.value = em.pos[2];
      src.connect(bp); bp.connect(g); g.connect(pan); pan.connect(comp);
      src.start(0, Math.random() * 3.5);
      return { g, base: em.id.includes("hero") ? 0.055 : 0.032 };
    });
  }

  // Trigger a single soulful, pitch-gliding Vangelis CS-80 brass swell note bathed in reverb & delay!
  function playCS80LeadNote(midi) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const targetHz = MIDI_TO_HZ(midi);
    const dur = 3.8 + Math.random() * 2.4;

    const o1 = ctx.createOscillator(); o1.type = "sawtooth";
    const o2 = ctx.createOscillator(); o2.type = "sawtooth";
    // Classic CS-80 expressive glide from previous note (or subtle pitch scoop)
    const startHz = lastLeadHz * 0.25 + targetHz * 0.75;
    o1.frequency.setValueAtTime(startHz, now);
    o1.frequency.exponentialRampToValueAtTime(targetHz, now + 0.24);
    o2.frequency.setValueAtTime(startHz, now);
    o2.frequency.exponentialRampToValueAtTime(targetHz, now + 0.24);
    o1.detune.value = -6.0;
    o2.detune.value = +6.5;
    lastLeadHz = targetHz;

    // Delayed analog vibrato (like finger pressure on the CS-80 aftertouch!)
    const vib = ctx.createOscillator(); vib.type = "sine"; vib.frequency.value = 4.7;
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(0.0, now);
    vibDepth.gain.linearRampToValueAtTime(0.0, now + 0.55);
    vibDepth.gain.linearRampToValueAtTime(11.0, now + 1.6);
    vib.connect(vibDepth);
    vibDepth.connect(o1.detune);
    vibDepth.connect(o2.detune);

    // Classic CS-80 resonant brass filter swell (opens warmly, then mellows)
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 3.2;
    lp.frequency.setValueAtTime(360, now);
    lp.frequency.exponentialRampToValueAtTime(2150, now + 1.05);
    lp.frequency.exponentialRampToValueAtTime(640, now + dur);

    // Slow lush amplitude swell envelope
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.095, now + 0.95);
    env.gain.exponentialRampToValueAtTime(0.055, now + dur * 0.65);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    o1.connect(lp); o2.connect(lp); lp.connect(env);
    if (pan) {
      pan.pan.value = (Math.random() - 0.5) * 0.65;
      env.connect(pan);
      pan.connect(musicBus);
      pan.connect(reverbSend);
      pan.connect(delayL);
    } else {
      env.connect(musicBus);
      env.connect(reverbSend);
      env.connect(delayL);
    }

    o1.start(now); o2.start(now); vib.start(now);
    o1.stop(now + dur + 0.08); o2.stop(now + dur + 0.08); vib.stop(now + dur + 0.08);
  }

  function advanceChord(now) {
    chordIdx = (chordIdx + 1) % CHORD_PROGRESSION.length;
    const ch = CHORD_PROGRESSION[chordIdx];
    const glide = 1.15;
    for (let i = 0; i < padVoices.length; i++) {
      const hz = MIDI_TO_HZ(ch.notes[i]);
      padVoices[i].oA.frequency.setTargetAtTime(hz, now, glide);
      padVoices[i].oB.frequency.setTargetAtTime(hz, now, glide);
    }
    const rHz = MIDI_TO_HZ(ch.root);
    subOsc.frequency.setTargetAtTime(rHz, now, 0.9);
    subOsc._tri.frequency.setTargetAtTime(rHz * 2.0, now, 0.9);
  }

  function triggerSpark(pos, intensity = 1.0) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.10 * Math.min(1.3, intensity), now + 0.007);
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

    // Slow breathing CS-80 pad filter sweep (opens emotionally during chord swells!)
    const breath = 0.5 + 0.5 * Math.sin(simTime * 0.24 + 0.4 * Math.sin(simTime * 0.09));
    padFilter.frequency.setTargetAtTime(340 + 1080 * Math.pow(breath, 1.45), now, 0.25);
    padGain.gain.setTargetAtTime(0.11 + 0.065 * breath, now, 0.25);

    // Advance slow noir chord progression every ~9.5s
    chordTimer += dt;
    if (chordTimer >= 9.5) {
      chordTimer = 0.0;
      advanceChord(now);
    }

    // Sparse, emotional CS-80 brass melody notes drifting across the city
    leadTimer -= dt;
    if (leadTimer <= 0) {
      const motif = LEAD_MOTIFS[motifIdx];
      playCS80LeadNote(motif[motifStep]);
      motifStep++;
      if (motifStep >= motif.length) {
        motifStep = 0;
        motifIdx = (motifIdx + 1) % LEAD_MOTIFS.length;
        leadTimer = 6.2 + Math.random() * 3.8; // Reflective cinematic pause between phrases
      } else {
        leadTimer = 2.8 + Math.random() * 1.9;
      }
    }

    const amb = Math.max(0.5, dusk);
    rainGain.gain.setTargetAtTime(0.042 * amb, now, 0.15);

    const spWave = 0.5 + 0.5 * Math.sin(simTime * 0.22);
    spinnerOsc.frequency.setTargetAtTime(72 + 14 * spWave, now, 0.2);
    spinnerGain.gain.setTargetAtTime((0.006 + 0.015 * spWave) * amb, now, 0.2);

    for (const sn of steamNodes) sn.g.gain.setTargetAtTime(fxEnabled ? sn.base : 0.0, now, 0.15);
  }

  async function setEnabled(v) {
    enabled = Boolean(v);
    if (enabled) {
      initGraph();
      if (ctx.state === "suspended") await ctx.resume();
      masterGain.gain.setTargetAtTime(0.92, ctx.currentTime, 0.35);
    } else if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.22);
    }
  }

  return {
    get enabled() { return enabled; },
    setEnabled, update, triggerSpark,
  };
}
