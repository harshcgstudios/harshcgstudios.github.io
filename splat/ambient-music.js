// Subtle Procedural Cinematic Background Music Engine v1.0 (pure Web Audio API)
// Provides 5 distinct, ultra-low atmospheric underscores designed to sit gently beneath
// each world's 3D spatial soundscape:
//   - bluehour : Vangelis CS-80 noir pads + sparse soulful pitch-gliding brass lead
//   - orange   : Martian Phrygian desert drone + hollow alien duduk/flute swells (Mars)
//   - blizzard : Mysterious Arctic crystalline glass-harmonics & desolate frozen pad
//   - rain     : Melancholic rainy-night noir felt-piano / dark pad swells
//   - day      : Subtle post-industrial open-fifth horizon atmosphere

const MIDI_TO_HZ = (m) => 440 * Math.pow(2, (m - 69) / 12);

const THEMES = {
  bluehour: {
    busGain: 0.25,
    chordDur: 9.5,
    padWave: "sawtooth",
    detune: 7.0,
    padLpBase: 320,
    padLpSweep: 880,
    padQ: 2.2,
    padVol: 0.13,
    subVol: 0.14,
    leadWave: "sawtooth",
    leadVol: 0.052,
    leadAttack: 1.0,
    leadDur: [3.6, 5.8],
    leadGap: [3.2, 6.2],
    leadLpPeak: 1650,
    leadGlide: 0.24,
    leadVib: 10.0,
    chords: [
      { root: 36, notes: [48, 55, 58, 62, 63] }, // Cm9
      { root: 32, notes: [44, 51, 55, 60, 62] }, // Abmaj7#11
      { root: 29, notes: [41, 48, 51, 55, 56] }, // Fm9
      { root: 31, notes: [43, 50, 53, 60, 62] }, // Gm7sus4
      { root: 39, notes: [51, 58, 62, 65, 67] }, // Ebmaj9
      { root: 37, notes: [49, 56, 60, 65, 67] }, // Dbmaj7#11
    ],
    motifs: [
      [67, 70, 72, 74, 70],
      [75, 74, 72, 67],
      [65, 67, 70, 67, 63],
      [72, 74, 75, 79, 74],
    ],
  },
  orange: {
    // Mars: Deep Phrygian alien desert brass/drone + airy hollow duduk-like swells
    busGain: 0.22,
    chordDur: 11.0,
    padWave: "sawtooth",
    detune: 5.5,
    padLpBase: 240,
    padLpSweep: 520,
    padQ: 2.8,
    padVol: 0.12,
    subVol: 0.16,
    leadWave: "triangle",
    leadVol: 0.068,
    leadAttack: 1.35,
    leadDur: [4.2, 6.8],
    leadGap: [4.0, 7.5],
    leadLpPeak: 1150,
    leadGlide: 0.38,
    leadVib: 14.0,
    chords: [
      { root: 38, notes: [50, 57, 63, 65, 69] }, // D Phrygian (D-A-Eb-F-A)
      { root: 39, notes: [51, 58, 62, 67, 70] }, // Eb Lydian Mars swell
      { root: 36, notes: [48, 55, 62, 63, 67] }, // Cm9 arid drift
      { root: 38, notes: [50, 57, 62, 65, 69] }, // Dm open wasteland
    ],
    motifs: [
      [62, 63, 65, 69, 63], // D4 - Eb4 - F4 - A4 - Eb4 (classic Martian Phrygian!)
      [69, 67, 65, 63, 62], // A4 - G4 - F4 - Eb4 - D4
      [65, 63, 62, 57],     // F4 - Eb4 - D4 - A3
      [74, 75, 74, 69, 63], // D5 - Eb5 - D5 - A4 - Eb4
    ],
  },
  blizzard: {
    // Frozen Blizzard: Mysterious desolate Arctic crystalline glass harmonics (zero harshness/hiss!)
    busGain: 0.21,
    chordDur: 11.5,
    padWave: "triangle",
    detune: 4.5,
    padLpBase: 360,
    padLpSweep: 620,
    padQ: 1.6,
    padVol: 0.12,
    subVol: 0.12,
    leadWave: "sine",
    leadVol: 0.056,
    leadAttack: 0.65,
    leadDur: [4.5, 7.2],
    leadGap: [3.8, 7.2],
    leadLpPeak: 2100,
    leadGlide: 0.10,
    leadVib: 6.0,
    chords: [
      { root: 30, notes: [42, 49, 54, 57, 61] }, // F#m9 glacial
      { root: 26, notes: [38, 45, 50, 56, 61] }, // Dmaj7#11 mysterious frost
      { root: 35, notes: [47, 54, 59, 61, 66] }, // Bm9 cold expanse
      { root: 37, notes: [49, 56, 61, 64, 68] }, // C#m7 suspended
    ],
    motifs: [
      [73, 76, 78, 73, 69], // C#5 - E5 - F#5 - C#5 - A4 (mysterious ice chime)
      [80, 78, 73, 71],     // G#5 - F#5 - C#5 - B4
      [69, 71, 73, 78],     // A4 - B4 - C#5 - F#5
      [78, 76, 73, 71, 66], // F#5 - E5 - C#5 - B4 - F#4
    ],
  },
  rain: {
    // Thunderstorm Rain: Soft melancholic rainy-night noir felt-piano / warm Rhodes chords
    busGain: 0.20,
    chordDur: 9.0,
    padWave: "triangle",
    detune: 4.0,
    padLpBase: 280,
    padLpSweep: 540,
    padQ: 1.4,
    padVol: 0.13,
    subVol: 0.12,
    leadWave: "sine",
    leadVol: 0.062,
    leadAttack: 0.09,
    leadDur: [3.2, 5.2],
    leadGap: [2.8, 5.6],
    leadLpPeak: 1450,
    leadGlide: 0.02,
    leadVib: 3.5,
    chords: [
      { root: 33, notes: [45, 52, 55, 59, 60] }, // Am9
      { root: 29, notes: [41, 48, 52, 57, 60] }, // Fmaj7
      { root: 38, notes: [50, 57, 60, 64, 65] }, // Dm9
      { root: 28, notes: [40, 47, 50, 55, 59] }, // Em7
    ],
    motifs: [
      [64, 67, 69, 67, 64], // E4 - G4 - A4 - G4 - E4
      [72, 71, 69, 64],     // C5 - B4 - A4 - E4
      [62, 64, 67, 64, 60], // D4 - E4 - G4 - E4 - C4
      [69, 71, 72, 67],     // A4 - B4 - C5 - G4
    ],
  },
  day: {
    // Daytime Industrial: Understated warm post-industrial open-fifth horizon underscore
    busGain: 0.18,
    chordDur: 11.5,
    padWave: "triangle",
    detune: 3.5,
    padLpBase: 260,
    padLpSweep: 460,
    padQ: 1.2,
    padVol: 0.12,
    subVol: 0.11,
    leadWave: "sine",
    leadVol: 0.044,
    leadAttack: 0.85,
    leadDur: [3.8, 6.0],
    leadGap: [4.8, 8.5],
    leadLpPeak: 1200,
    leadGlide: 0.14,
    leadVib: 4.0,
    chords: [
      { root: 31, notes: [43, 50, 55, 57, 62] }, // Gsus2 open horizon
      { root: 28, notes: [40, 47, 52, 54, 59] }, // Esus2 industrial mist
      { root: 36, notes: [48, 55, 59, 62, 67] }, // Cmaj9 warm salvage
      { root: 38, notes: [50, 57, 62, 64, 69] }, // Dsus2 calm sky
    ],
    motifs: [
      [62, 67, 69, 67],
      [71, 69, 67, 62],
      [64, 67, 71, 69],
    ],
  },
};

function buildReverbIR(ctx, dur = 4.8) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const att = Math.min(1.0, i / (sr * 0.03));
      const dec = Math.pow(1.0 - t, 2.7) * Math.exp(-t * 2.2);
      const w = Math.random() * 2 - 1;
      const coef = 0.22 - 0.14 * t;
      lp += coef * (w - lp);
      d[i] = lp * att * dec * 0.82;
    }
  }
  return buf;
}

export function createAmbientScore(ctx, destination, initialTheme = "bluehour") {
  let themeKey = THEMES[initialTheme] ? initialTheme : "bluehour";
  let theme = THEMES[themeKey];
  let musicEnabled = true;

  const musicBus = ctx.createGain();
  musicBus.gain.value = theme.busGain;
  musicBus.connect(destination);

  // Lush warm stereo cathedral reverb
  const conv = ctx.createConvolver();
  conv.buffer = buildReverbIR(ctx, 5.0);
  const rHP = ctx.createBiquadFilter(); rHP.type = "highpass"; rHP.frequency.value = 120;
  const rLP = ctx.createBiquadFilter(); rLP.type = "lowpass"; rLP.frequency.value = 3100;
  const rWet = ctx.createGain(); rWet.gain.value = 0.66;
  const revSend = ctx.createGain(); revSend.gain.value = 1.0;
  revSend.connect(conv); conv.connect(rHP); rHP.connect(rLP); rLP.connect(rWet); rWet.connect(musicBus);

  // Warm stereo ping-pong tape delay for floating sparse melodies
  const delL = ctx.createDelay(1.5); delL.delayTime.value = 0.44;
  const delR = ctx.createDelay(1.5); delR.delayTime.value = 0.66;
  const dLP = ctx.createBiquadFilter(); dLP.type = "lowpass"; dLP.frequency.value = 1750;
  const fbL = ctx.createGain(); fbL.gain.value = 0.38;
  const fbR = ctx.createGain(); fbR.gain.value = 0.34;
  const dWet = ctx.createGain(); dWet.gain.value = 0.28;
  delL.connect(dLP); dLP.connect(fbL); fbL.connect(delR);
  delR.connect(fbR); fbR.connect(delL);
  if (ctx.createStereoPanner) {
    const pL = ctx.createStereoPanner(); pL.pan.value = -0.62;
    const pR = ctx.createStereoPanner(); pR.pan.value = 0.62;
    delL.connect(pL); pL.connect(dWet);
    delR.connect(pR); pR.connect(dWet);
  } else {
    delL.connect(dWet); delR.connect(dWet);
  }
  dWet.connect(musicBus);
  dWet.connect(revSend);

  // Detuned 5-note pad choir (10 oscillators)
  const padFilter = ctx.createBiquadFilter();
  padFilter.type = "lowpass";
  padFilter.frequency.value = theme.padLpBase + 160;
  padFilter.Q.value = theme.padQ;
  const padWarm = ctx.createBiquadFilter();
  padWarm.type = "lowshelf"; padWarm.frequency.value = 240; padWarm.gain.value = 3.0;
  const padGain = ctx.createGain();
  padGain.gain.value = theme.padVol;
  padFilter.connect(padWarm); padWarm.connect(padGain);
  padGain.connect(musicBus); padGain.connect(revSend);

  const firstChord = theme.chords[0];
  const padVoices = firstChord.notes.map((m, i) => {
    const hz = MIDI_TO_HZ(m);
    const oA = ctx.createOscillator(); oA.type = theme.padWave; oA.frequency.value = hz; oA.detune.value = -theme.detune;
    const oB = ctx.createOscillator(); oB.type = theme.padWave; oB.frequency.value = hz; oB.detune.value = +theme.detune;
    const g = ctx.createGain(); g.gain.value = i === 0 ? 0.22 : 0.15;
    oA.connect(g); oB.connect(g);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(); p.pan.value = ((i / 4) * 2 - 1) * 0.52;
      g.connect(p); p.connect(padFilter);
    } else {
      g.connect(padFilter);
    }
    oA.start(); oB.start();
    return { oA, oB };
  });

  // Warm sub-bass pedal following chord roots
  const subOsc = ctx.createOscillator(); subOsc.type = "sine"; subOsc.frequency.value = MIDI_TO_HZ(firstChord.root);
  const subTri = ctx.createOscillator(); subTri.type = "triangle"; subTri.frequency.value = MIDI_TO_HZ(firstChord.root + 12);
  const subLP = ctx.createBiquadFilter(); subLP.type = "lowpass"; subLP.frequency.value = 140;
  const subGain = ctx.createGain(); subGain.gain.value = theme.subVol;
  subOsc.connect(subLP); subTri.connect(subLP); subLP.connect(subGain); subGain.connect(musicBus);
  subOsc.start(); subTri.start();

  let chordIdx = 0, chordTimer = 0.0;
  let leadTimer = 2.8, motifIdx = 0, motifStep = 0;
  let lastLeadHz = MIDI_TO_HZ(theme.motifs[0][0]);

  function applyChord(now, ch, glide = 1.2) {
    for (let i = 0; i < padVoices.length; i++) {
      const hz = MIDI_TO_HZ(ch.notes[i % ch.notes.length]);
      padVoices[i].oA.frequency.setTargetAtTime(hz, now, glide);
      padVoices[i].oB.frequency.setTargetAtTime(hz, now, glide);
    }
    const rHz = MIDI_TO_HZ(ch.root);
    subOsc.frequency.setTargetAtTime(rHz, now, 0.9);
    subTri.frequency.setTargetAtTime(rHz * 2.0, now, 0.9);
  }

  function playLeadNote(midi) {
    if (!musicEnabled) return;
    const now = ctx.currentTime;
    const targetHz = MIDI_TO_HZ(midi);
    const dur = theme.leadDur[0] + Math.random() * (theme.leadDur[1] - theme.leadDur[0]);

    const o1 = ctx.createOscillator(); o1.type = theme.leadWave;
    const o2 = ctx.createOscillator(); o2.type = theme.leadWave;
    const startHz = theme.leadGlide > 0.05 ? (lastLeadHz * 0.25 + targetHz * 0.75) : targetHz;
    o1.frequency.setValueAtTime(startHz, now);
    o1.frequency.exponentialRampToValueAtTime(targetHz, now + Math.max(0.01, theme.leadGlide));
    o2.frequency.setValueAtTime(startHz, now);
    o2.frequency.exponentialRampToValueAtTime(targetHz, now + Math.max(0.01, theme.leadGlide));
    o1.detune.value = -5.0;
    o2.detune.value = +5.5;
    lastLeadHz = targetHz;

    const vib = ctx.createOscillator(); vib.type = "sine"; vib.frequency.value = 4.6;
    const vibG = ctx.createGain();
    vibG.gain.setValueAtTime(0.0, now);
    vibG.gain.linearRampToValueAtTime(0.0, now + 0.55);
    vibG.gain.linearRampToValueAtTime(theme.leadVib, now + 1.6);
    vib.connect(vibG); vibG.connect(o1.detune); vibG.connect(o2.detune);

    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 2.4;
    lp.frequency.setValueAtTime(320, now);
    lp.frequency.exponentialRampToValueAtTime(theme.leadLpPeak, now + Math.max(0.12, theme.leadAttack));
    lp.frequency.exponentialRampToValueAtTime(480, now + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(theme.leadVol, now + theme.leadAttack);
    env.gain.exponentialRampToValueAtTime(theme.leadVol * 0.52, now + dur * 0.62);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    o1.connect(lp); o2.connect(lp); lp.connect(env);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(); p.pan.value = (Math.random() - 0.5) * 0.65;
      env.connect(p); p.connect(musicBus); p.connect(revSend); p.connect(delL);
    } else {
      env.connect(musicBus); env.connect(revSend); env.connect(delL);
    }
    o1.start(now); o2.start(now); vib.start(now);
    o1.stop(now + dur + 0.1); o2.stop(now + dur + 0.1); vib.stop(now + dur + 0.1);
  }

  function setTheme(nextKey) {
    if (!THEMES[nextKey] || nextKey === themeKey) return;
    themeKey = nextKey;
    theme = THEMES[themeKey];
    const now = ctx.currentTime;
    chordIdx = 0; chordTimer = 0.0; motifIdx = 0; motifStep = 0; leadTimer = 2.4;
    for (const v of padVoices) {
      v.oA.type = theme.padWave; v.oB.type = theme.padWave;
      v.oA.detune.setTargetAtTime(-theme.detune, now, 0.4);
      v.oB.detune.setTargetAtTime(+theme.detune, now, 0.4);
    }
    padFilter.Q.setTargetAtTime(theme.padQ, now, 0.5);
    subGain.gain.setTargetAtTime(theme.subVol, now, 0.5);
    musicBus.gain.setTargetAtTime(musicEnabled ? theme.busGain : 0.0, now, 0.45);
    applyChord(now, theme.chords[0], 0.9);
  }

  function setMusicEnabled(v) {
    musicEnabled = Boolean(v);
    musicBus.gain.setTargetAtTime(musicEnabled ? theme.busGain : 0.0, ctx.currentTime, 0.32);
  }

  function update(dt, simTime) {
    const now = ctx.currentTime;
    const breath = 0.5 + 0.5 * Math.sin(simTime * 0.23 + 0.4 * Math.sin(simTime * 0.09));
    padFilter.frequency.setTargetAtTime(theme.padLpBase + theme.padLpSweep * Math.pow(breath, 1.4), now, 0.25);
    padGain.gain.setTargetAtTime(theme.padVol * (0.78 + 0.35 * breath), now, 0.25);

    chordTimer += dt;
    if (chordTimer >= theme.chordDur) {
      chordTimer = 0.0;
      chordIdx = (chordIdx + 1) % theme.chords.length;
      applyChord(now, theme.chords[chordIdx], 1.2);
    }

    if (musicEnabled) {
      leadTimer -= dt;
      if (leadTimer <= 0) {
        const motif = theme.motifs[motifIdx % theme.motifs.length];
        playLeadNote(motif[motifStep]);
        motifStep++;
        if (motifStep >= motif.length) {
          motifStep = 0;
          motifIdx = (motifIdx + 1) % theme.motifs.length;
          leadTimer = theme.leadGap[1] + Math.random() * 3.2;
        } else {
          leadTimer = theme.leadGap[0] + Math.random() * (theme.leadGap[1] - theme.leadGap[0]) * 0.6;
        }
      }
    }
  }

  return {
    get musicEnabled() { return musicEnabled; },
    setMusicEnabled,
    setTheme,
    update,
  };
}
