// The changes and lead lines use diatonic scale degrees. Each melody character
// is an eighth-note slot; a dot lets the preceding note ring.
const scores = [
  // tonic, bars, beats/bar, harmony, two alternate four-bar melodies
  [53, 64, 4, '32543210', '7..54.2.4...2.1.2..45.7.8...7.4.', '9...8.7.4..21...5.4.2..14.......'], // Afterglow
  [54, 48, 4, '51325134', '2...1.0.1.....2.4..6..5.4.2..1..', '5....79.8...5.4.2..46...5.......'], // Slow Motion
  [50, 72, 3, '04523014', '2.4.7.6.4...5.7.9.8.4...', '7.5.4.2..10.1.2.3.4..56.'], // 南风
  [48, 72, 4, '55142534', '.5..7.9.8.7...4..3.2.1..4..1.2..', '.4.2.6..5.4..2....3.4.5.4..1..4.'], // Night Train
  [51, 48, 4, '35042140', '7.....5.4.......2...1.0.1...4...', '5...7...9.....8.7..5....4.......'], // 月白
  [57, 56, 4, '03142514', '2..4.5..7...4.2..13.5.7.6..8.4..', '4.2..46.5..2.0..3.5..7..8.6..4..'], // Soft Bloom
  [56, 80, 4, '53245314', '5.5..2..7.7..4..6.6..4..8..7.4..', '.9..8.7...5..4.2.4..5.7.8..7.6..'], // Orbit
];
const rate = 44100;
const tau = Math.PI * 2;
const { sin, exp } = Math;
const scale = [0, 2, 4, 5, 7, 9, 11];

function header(frames) {
  const data = new DataView(new ArrayBuffer(44));
  function tag(offset, word) {
    for (let i = 0; i < word.length; i++) data.setUint8(offset + i, word.charCodeAt(i));
  }
  tag(0, 'RIFF');
  data.setUint32(4, 36 + frames * 4, true);
  tag(8, 'WAVEfmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 2, true);
  data.setUint32(24, rate, true);
  data.setUint32(28, rate * 4, true);
  data.setUint16(32, 4, true);
  data.setUint16(34, 16, true);
  tag(36, 'data');
  data.setUint32(40, frames * 4, true);
  return data;
}

// Synthesize one sample per instrument. Pitch, voicing, stereo position and
// envelopes are then performed by a sampler, not recomputed oscillators.
function instruments(random) {
  function sample(length, midi, wave) {
    const pcm = new Float32Array(Math.round(rate * length));
    const hz = 440 * 2 ** ((midi - 69) / 12);
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate;
      pcm[i] = wave(t * tau * hz, t) * Math.min(1, i / 60);
    }
    return { midi, pcm };
  }
  const keys = sample(4, 60, (x, t) =>
    (1 - exp(-190 * t)) * exp(-1.3 * t) * (
      .47 * sin(x) + .36 * sin(x * 1.0018) +
      exp(-2.6 * t) * (.24 * sin(2.003 * x) + .1 * sin(3.01 * x) + .09 * sin(5.24 * x))));
  const pad = sample(6, 60, (x, t) =>
    (1 - exp(-3.3 * t)) * (.45 * sin(.997 * x) + .4 * sin(1.004 * x) + .15 * sin(2.01 * x) + .08 * sin(3 * x)));
  const pluck = sample(2, 69, (x, t) =>
    exp(-3 * t) * (.72 * sin(x + exp(-8 * t) * 1.4 * sin(2 * x)) + .23 * sin(2.002 * x) + .14 * sin(3.006 * x)));
  const bass = sample(3, 36, (x, t) =>
    (1 - exp(-95 * t)) * exp(-.77 * t) * (.9 * sin(x) + .25 * sin(2 * x) + .09 * sin(3 * x)));
  const kick = sample(.65, 48, (_, t) =>
    exp(-9.6 * t) * sin(tau * (48 * t + 2.4 * (1 - exp(-60 * t)))));
  let low = 0;
  const snare = sample(.36, 48, (_, t) => {
    low += (random() * 2 - 1 - low) * .55;
    return (.8 * low + .26 * sin(tau * 184 * t)) * exp(-16 * t);
  });
  let last = 0;
  const hat = sample(.17, 48, (_, t) => {
    const noise = random();
    const click = noise - last;
    last = noise;
    return click * exp(-32 * t);
  });
  return { keys, pad, pluck, bass, kick, snare, hat };
}

function compose(seed, duration) {
  const [tonic, bars, beats, changes, lineA, lineB] = scores[seed];
  let state = seed + 11;
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  const note = degree => tonic + scale[degree % 7] + 12 * Math.floor(degree / 7);
  const frames = duration * rate;
  const bar = Math.ceil(frames / bars);
  const beat = bar / beats;
  const parts = [header(frames)];
  const { keys, pad, pluck, bass, kick, snare, hat } = instruments(random);
  const left = new Float32Array(bar * 2);
  const right = new Float32Array(bar * 2);

  function play(sound, pitch, at, length, gain, pan = 0) {
    const { pcm, midi } = sound;
    const step = 2 ** ((pitch - midi) / 12);
    const offset = Math.round(at * beat);
    const size = Math.min(Math.floor((pcm.length - 1) / step), Math.ceil(length * beat));
    const release = Math.min(size * .4, rate * (sound === pad ? .8 : .09));
    const gl = gain * (1 - pan), gr = gain * (1 + pan);
    for (let i = 0, p = 0; i < size; i++, p += step) {
      const j = p | 0;
      const v = (pcm[j] + (pcm[j + 1] - pcm[j]) * (p - j)) * Math.min(1, (size - i) / release);
      left[offset + i] += v * gl;
      right[offset + i] += v * gr;
    }
  }

  // Dotted stereo tape echoes and two short, diffuse room reflections.
  const echoL = new Float32Array(Math.round(beat * .75));
  const echoR = new Float32Array(Math.round(beat * 1.25));
  const roomL = new Float32Array(1759), roomR = new Float32Array(2281);
  let el = 0, er = 0, rl = 0, rr = 0, lpL = 0, lpR = 0, subL = 0, subR = 0;
  const ambience = seed === 4 ? .31 : .17;
  const pcm = new Int16Array(bar * 2);
  const swing = [.04, .1, 0, .065, 0, .08, 0][seed];
  const level = [.85, .68, .54, 1, 0, .76, .97][seed];
  const solo = [pluck, keys, pluck, keys, keys, keys, pluck][seed];
  const sustain = [.81, .6, 0, .53, 1.06, .72, .63][seed];
  for (let b = 0; b < bars; b++) {
    const final = b === bars - 1;
    const root = final ? (seed === 1 || seed === 3 || seed === 6 ? 5 : 0) : +changes[b % 8];
    const bassNote = note(root) < 55 ? note(root) - 12 : note(root) - 24;
    const middle = b >= bars / 2 && b < bars / 2 + 4;
    const full = b >= 4 && b < bars - 4 && !middle;
    const drums = level * (full ? 1 : 0);
    const energy = .82 + .16 * sin(tau * (b + 1) / 16);
    const chord = [0, 2, 4, 6].map(index => note(root + index)).map(n => n > 69 ? n - 12 : n).sort((a, b) => a - b);
    for (const [i, pitch] of chord.entries()) {
      const pan = (i - 1.5) * .18;
      play(seed === 2 ? pluck : keys, pitch, i * .026, beats, .145 * energy, pan);
      if (i && sustain) play(pad, pitch, 0, beats + .75, .08 * sustain, -pan * 1.75);
    }
    play(bass, bassNote, 0, full ? 1.8 : beats, full ? .22 : .15);
    if (full && seed !== 4) {
      play(bass, bassNote + (b % 4 === 2 ? 7 : 0), beats - 1.5, 1.35, .17);
    }
    const response = b % 8 >= 4;
    const line = (b % 16 < 8) !== response ? lineA : lineB;
    const reverse = (b + seed) % 16 >= 8;
    for (let i = 0; i < beats * 2 && !final; i++) {
      const at = i / 2 + (i % 2 ? swing : 0);
      const degree = line[(b % 4) * beats * 2 + i];
      if (degree !== '.' && !middle && (!response || b >= bars / 2)) {
        const pitch = note(+degree) + 12;
        play(solo, pitch, at, 1.9, .183 * energy, .13);
        if (response) play(keys, pitch - 12, at + .025, 1.55, .072, -.28);
      }
      if ((full && response) || middle || seed === 2 || seed === 6) {
        const index = [0, 2, 1, 3, 2, 1, 2, 3][reverse ? 7 - i : i];
        if (seed !== 4 || i % 2 === 0) play(pluck, chord[index] + (i % 4 ? 12 : 0), at, 1.1,
          (.048 + random() * .03) * (middle ? 1.5 : 1), i % 2 ? -.44 : .38);
      }
      if (!drums) continue;
      if (i === 0 || (seed === 6 && !(i % 2)) || (beats === 4 && i === (b % 2 ? 5 : 4))) {
        play(kick, 48, at, 1, .38 * drums);
      }
      if (i === 2 || i === 6) play(snare, 47, at + .022, .58, .22 * drums, -.12);
      play(hat, 48 + random() * 3, at, .3, drums * ((i % 2 ? .085 : .038) + .02 * random()), .31);
    }

    const size = Math.min(bar, frames - b * bar);
    for (let i = 0; i < size; i++) {
      const pos = b * bar + i;
      const gain = 39700 * Math.min(1, pos / 2400, (frames - pos) / (rate * 2.6));
      lpL += .29 * (echoL[el] - lpL);
      lpR += .29 * (echoR[er] - lpR);
      const l = left[i] + ambience * lpL + .12 * roomL[rl];
      const r = right[i] + ambience * lpR + .12 * roomR[rr];
      // Keep the low end centered and out of the long echoes.
      subL += .021 * (left[i] - subL);
      subR += .021 * (right[i] - subR);
      echoL[el] = right[i] - subR + .37 * lpR;
      echoR[er] = left[i] - subL + .37 * lpL;
      roomL[rl] = right[i] + .53 * roomL[rl];
      roomR[rr] = left[i] + .57 * roomR[rr];
      if (++el === echoL.length) el = 0;
      if (++er === echoR.length) er = 0;
      if (++rl === roomL.length) rl = 0;
      if (++rr === roomR.length) rr = 0;
      pcm[i * 2] = gain * l / (1 + .6 * l * l);
      pcm[i * 2 + 1] = gain * r / (1 + .6 * r * r);
    }
    // Snapshot each bar, retaining only two bars of floating-point mix buffers.
    parts.push(new Blob([pcm.subarray(0, size * 2)]));
    left.copyWithin(0, bar).fill(0, bar);
    right.copyWithin(0, bar).fill(0, bar);
  }
  return new Blob(parts, { type: 'audio/wav' });
}

self.onmessage = ({ data }) => self.postMessage(compose(data.seed, data.duration));
