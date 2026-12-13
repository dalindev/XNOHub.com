import type { Song } from './audio-birds';
import type { StepTone } from './audio-plan';
import { babble, crackle, echoes, lapping, noise, wobble } from './audio-synth';

// The park's sound as a Web Audio graph, built the same way for the live
// context and for an offline one (a probe), so what is measured is what is
// heard. Every node is made once: the fall, the stream and the lapping are
// looping noise and textures shaped by filters and placed round the head;
// the wind is a stereo bed; birds and footsteps are a few voices that are
// played again and again by moving their parameters (nothing is made per
// note or per step). ./audio-director decides what they do and when.
//
//   fall ×2, stream, lapping ─ air (lowpass) ─ distance ─ panner ─┐
//   bird voices ×4 ─ envelope ─ air ─ distance ─ panner ──────────┤
//   wind and leaves (stereo), footsteps ×2 (left, right) ──────────┼─ mix ─ limiter ─ trim ─ fade ─ mute ─ out
//   sends from the air filters and the footsteps ─ echoes ─────────┘

/** The rate most of the raw sound is made at (Hz); a context at another rate resamples it. */
export const BANK_RATE = 48000;
/** The water's textures hold nothing above 6 kHz: made at half the rate, in half the time. */
const WATER_RATE = 24000;
/** The rate of the slow wobbles that drive the fall's surges (Hz): the lowest every browser takes. */
const WOBBLE_RATE = 8000;
/** The wobbles are stored four times faster than they are played (a quarter of the samples to make). */
const WOBBLE_SLOW = 0.25;

/**
 * Levels of each source (linear gains), set against the probes (./audio probe): the fall within 8 m, the stream within
 * 1.5 m, the lapping at the water's edge, the wind's two layers at full strength, the footsteps and birds' scale, and
 * the echoes' sends. The whole mix is quiet: the fall peaks below −12 dBFS on the bridge and the promenade's
 * ambience sits near −35 dBFS RMS.
 */
export const MIX = {
  fall: 0.44,
  fallSheet: 0.3,
  stream: 0.09,
  lap: 0.025,
  wash: 0.58,
  rustle: 0.11,
  steps: 0.45,
  birds: 0.8,
  /** Echo sends: the fall's, the stream's, each bird's (at 10 m) and the footsteps'. */
  fallWet: 0.1,
  streamWet: 0.06,
  birdWet: 0.22,
  stepWet: 0.05
} as const;

export interface SoundBank {
  /** Four noises of different lengths (so that no two loops line up), at BANK_RATE. */
  noise: Float32Array[];
  /** The stream and the lapping, at WATER_RATE. */
  babble: Float32Array;
  lap: Float32Array;
  /** Sharp, sparse grains for gravel and grit; soft, dense ones for leaves; at BANK_RATE. */
  grit: Float32Array;
  leaves: Float32Array;
  /** The fall's slow surges (rumble, body, hiss), at WOBBLE_RATE, played at a quarter speed. */
  surge: Float32Array[];
}

const bank: Partial<SoundBank> & { noise: Float32Array[]; surge: Float32Array[] } = { noise: [], surge: [] };

/** How the raw sound is made, a piece at a time: each piece 1 to 25 ms of work, some 80 ms in all. */
const PIECES: (() => void)[] = [
  ...[5.3, 6.7, 7.9, 4.3].map((s, i) => () => void bank.noise.push(noise(Math.round(s * BANK_RATE), 0x5eed + i * 101))),
  () => (bank.babble = babble(WATER_RATE, 6.1, 0xb0b)),
  () => (bank.lap = lapping(WATER_RATE, 9.7, 0x1a9)),
  () => (bank.grit = crackle(Math.round(2.3 * BANK_RATE), BANK_RATE, 420, 0.0006, 0x6e1)),
  () => (bank.leaves = crackle(Math.round(3.1 * BANK_RATE), BANK_RATE, 1400, 0.0022, 0x1eaf)),
  // Played at a quarter speed: 23, 29 and 19 s loops, changing up to 3 times a second.
  ...[23, 29, 19].map((s, i) => () => void bank.surge.push(wobble(s * WOBBLE_RATE * WOBBLE_SLOW, s * 3, 0.85, 0x5a6e + i * 7))),
  () => void echoesFor(BANK_RATE)
];
let made = 0;

/**
 * Make the next piece of the park's raw sound, for an idle moment before the first click needs it. False once it is
 * all made.
 */
export function prepareSound() {
  if (made < PIECES.length) PIECES[made++]();
  return made < PIECES.length;
}

/** The raw sound, made once a page and shared by every context, live or offline: what is not made yet is made now. */
export function soundBank(): SoundBank {
  while (prepareSound());
  return bank as SoundBank;
}

const tails = new Map<number, [Float32Array, Float32Array]>();

/** The echoes' tail at `rate` (a convolver takes only its own context's rate), made once for each rate. */
function echoesFor(rate: number) {
  let t = tails.get(rate);
  if (!t) {
    t = echoes(rate, 1.3, 0xec0);
    tails.set(rate, t);
  }
  return t;
}

/** A source placed round the head: what feeds it, its air (treble lost with distance), its distance gain, its panner, and its echo send. */
export interface Emitter {
  input: GainNode;
  air: BiquadFilterNode;
  gain: GainNode;
  pan: PannerNode;
  wet: GainNode | null;
  /** The last position (x, y, z), gain, cutoff and send given, so that changes too small to hear are not sent. */
  sent: Float64Array;
}

/** A bird's voice: a whistle (or the pigeon's hoot) with vibrato and a flutter, an envelope, placed as an emitter. */
export interface Voice {
  coo: boolean;
  osc: OscillatorNode;
  vib: OscillatorNode;
  vibDepth: GainNode;
  am: OscillatorNode;
  amDepth: GainNode;
  amStage: GainNode;
  env: GainNode;
  em: Emitter;
  /** When its song ends (context seconds), and the perch it sings for (−1: none yet). */
  busyUntil: number;
  perch: number;
}

/** One foot: a knock, a thud, a tap and a texture, each an envelope on its own shaping of the same noise. */
export interface Foot {
  knock: OscillatorNode;
  knockEnv: GainNode;
  thudTone: BiquadFilterNode;
  thudEnv: GainNode;
  tapTone: BiquadFilterNode;
  tapEnv: GainNode;
  gritTone: BiquadFilterNode;
  gritEnv: GainNode;
  gritGate: GainNode;
  gritDepth: GainNode;
}

export interface ParkSound {
  ctx: BaseAudioContext;
  out: GainNode;
  /** The fade's gain: 0 until fadeIn, or set to 1 at once for a probe. */
  fade: GainNode;
  fallPool: Emitter;
  fallSheet: Emitter;
  stream: Emitter;
  lap: Emitter;
  wind: { wash: GainNode; washTone: BiquadFilterNode; rustle: GainNode; sent: Float64Array };
  /** Right foot first (even footsteps), then left. */
  feet: Foot[];
  voices: Voice[];
  start(when: number): void;
  /** Bring the sound up from nothing over 2 s. */
  fadeIn(when: number): void;
  /** Turn the sound off or on over 0.15 s (at once with `now`). */
  mute(muted: boolean, when: number, now?: boolean): void;
  /** Stop every source (the context is the caller's to close). */
  stop(): void;
}

/** Where the probe's taps go: the mix's left and right, then each part alone (mono, before its panner). */
export const TAPS = ['left', 'right', 'fall', 'stream', 'lap', 'wind', 'birds', 'steps'] as const;
export type TapName = (typeof TAPS)[number];
const tap = (name: TapName) => TAPS.indexOf(name);

/** Ease time for things that follow the visitor (s): quick enough to keep up with a turn of the head. */
const EASE_S = 0.04;
/** The fade's shape: the square of the time, slow to start, so the sound seems to come up evenly. */
const FADE = Float32Array.from({ length: 64 }, (_, i) => (i / 63) ** 2);
const FADE_S = 2;
const MUTE_S = 0.15;

function filter(ctx: BaseAudioContext, type: BiquadFilterType, hz: number, q: number) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = hz;
  f.Q.value = q;
  return f;
}

function gain(ctx: BaseAudioContext, value: number) {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
}

function bufferOf(ctx: BaseAudioContext, data: Float32Array, rate: number) {
  const b = ctx.createBuffer(1, data.length, rate);
  b.getChannelData(0).set(data);
  return b;
}

function panner(ctx: BaseAudioContext, model: PanningModelType) {
  const p = ctx.createPanner();
  p.panningModel = model;
  // Distance is ours to apply (./audio-plan): the panner only places the sound round the head.
  p.distanceModel = 'inverse';
  p.refDistance = 1;
  p.rolloffFactor = 0;
  if ('positionX' in p) {
    p.positionX.value = 0;
    p.positionY.value = 0;
    p.positionZ.value = -10;
  } else (p as PannerNode).setPosition(0, 0, -10);
  return p;
}

function emitter(ctx: BaseAudioContext, model: PanningModelType, to: AudioNode, echo: AudioNode | null, taps: ChannelMergerNode | null, tapName: TapName) {
  const input = gain(ctx, 1);
  const air = filter(ctx, 'lowpass', 18000, 0.6);
  const g = gain(ctx, 0);
  const pan = panner(ctx, model);
  input.connect(air);
  air.connect(g);
  g.connect(pan);
  pan.connect(to);
  let wet: GainNode | null = null;
  if (echo) {
    wet = gain(ctx, 0);
    air.connect(wet);
    wet.connect(echo);
  }
  if (taps) g.connect(taps, 0, tap(tapName));
  return { input, air, gain: g, pan, wet, sent: new Float64Array(6).fill(-1e9) } satisfies Emitter;
}

const moved = (a: number, b: number) => Math.abs(a - b) > 0.012 * Math.max(Math.abs(b), 1e-5);

/**
 * Place an emitter: where it lies round the head (m: x right, y up, z behind), its gain, its treble cutoff (Hz) and
 * its echo send, eased from `now` (or at once with `snap`, for a voice moving to a new perch while silent). A change
 * too small to hear is not sent.
 */
export function aim(e: Emitter, x: number, y: number, z: number, level: number, cutoff: number, wet: number, now: number, snap = false) {
  const s = e.sent;
  const ease = snap ? 0.002 : EASE_S;
  const tol = 0.01 + 0.004 * Math.hypot(x, y, z);
  if (Math.abs(x - s[0]) > tol || Math.abs(y - s[1]) > tol || Math.abs(z - s[2]) > tol) {
    const p = e.pan;
    if ('positionX' in p) {
      p.positionX.setTargetAtTime(x, now, ease);
      p.positionY.setTargetAtTime(y, now, ease);
      p.positionZ.setTargetAtTime(z, now, ease);
    } else (p as PannerNode).setPosition(x, y, z);
    s[0] = x;
    s[1] = y;
    s[2] = z;
  }
  if (moved(level, s[3])) {
    e.gain.gain.setTargetAtTime(level, now, ease * 2);
    s[3] = level;
  }
  if (moved(cutoff, s[4])) {
    e.air.frequency.setTargetAtTime(cutoff, now, ease * 2);
    s[4] = cutoff;
  }
  if (e.wet && moved(wet, s[5])) {
    e.wet.gain.setTargetAtTime(wet, now, ease * 2);
    s[5] = wet;
  }
}

/**
 * Set the wind: `strength` 0.25 to 1 (./audio-plan windAt) and how much moving leaf is near, 0 to 1. The low wash of
 * air brightens a little in a gust; the leaves rustle more than in proportion. Eased over half a second.
 */
export function blow(sound: ParkSound, strength: number, leaves: number, now: number) {
  const w = sound.wind;
  const wash = MIX.wash * (0.35 + 0.65 * strength);
  const tone = 150 + 280 * strength;
  const rustle = MIX.rustle * strength ** 1.6 * (0.5 + 0.7 * leaves);
  if (moved(wash, w.sent[0])) {
    w.wash.gain.setTargetAtTime(wash, now, 0.5);
    w.sent[0] = wash;
  }
  if (moved(tone, w.sent[1])) {
    w.washTone.frequency.setTargetAtTime(tone, now, 0.5);
    w.sent[1] = tone;
  }
  if (moved(rustle, w.sent[2])) {
    w.rustle.gain.setTargetAtTime(rustle, now, 0.5);
    w.sent[2] = rustle;
  }
}

/** A short swell and a dying fall on a gain: up over `attack`, then down to almost nothing over about `decay` s. */
function burst(p: AudioParam, t: number, peak: number, attack: number, decay: number) {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + attack);
  p.setTargetAtTime(0, t + attack, decay / 4);
}

/** Play a footstep on one foot at context time `at`, `level` its overall gain. */
export function playStep(f: Foot, s: StepTone, at: number, level: number) {
  const k = level * MIX.steps;
  if (s.knock > 0) {
    f.knock.frequency.setValueAtTime(s.knockHz, at);
    f.knock.frequency.exponentialRampToValueAtTime(s.knockEndHz, at + s.knockDecay);
    burst(f.knockEnv.gain, at, s.knock * k * 0.06, 0.002, s.knockDecay);
  }
  f.thudTone.frequency.setValueAtTime(s.thudHz, at);
  burst(f.thudEnv.gain, at, s.thud * k * 1.6, 0.003, s.thudDecay);
  if (s.tap > 0) {
    f.tapTone.frequency.setValueAtTime(s.tapHz, at);
    f.tapTone.Q.setValueAtTime(s.tapQ, at);
    burst(f.tapEnv.gain, at, s.tap * k * 1.5, 0.0008, s.tapDecay);
    if (s.toe > 0) burst(f.tapEnv.gain, at + s.toeDelay, s.tap * s.toe * k * 1.5, 0.0008, s.tapDecay * 0.8);
  }
  if (s.grit > 0) {
    const end = at + s.gritAttack + s.gritDecay;
    f.gritTone.frequency.setValueAtTime(s.gritHz, at);
    f.gritTone.frequency.exponentialRampToValueAtTime(s.gritHz * s.slide, end);
    f.gritTone.Q.setValueAtTime(s.gritQ, at);
    f.gritDepth.gain.setValueAtTime(s.crackle, at);
    f.gritGate.gain.setValueAtTime(1 - s.crackle, at);
    burst(f.gritEnv.gain, at + 0.003, s.grit * k * 0.7, s.gritAttack, s.gritDecay);
  }
}

/** Sing a song on a voice from context time `at`, transposed by `pitch`, slowed by `tempo`, `level` its peak gain. */
export function playSong(v: Voice, song: Song, at: number, pitch: number, tempo: number, level: number) {
  const f = v.osc.frequency;
  const g = v.env.gain;
  const notes = song.notes;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const t = at + n.t * tempo;
    const d = n.dur * tempo;
    const f0 = n.f0 * pitch;
    f.setValueAtTime(f0, t);
    if (n.fm > 0) {
      f.linearRampToValueAtTime(n.fm * pitch, t + d * 0.45);
      f.linearRampToValueAtTime(n.f1 * pitch, t + d);
    } else f.exponentialRampToValueAtTime(n.f1 * pitch, t + d);
    v.vib.frequency.setValueAtTime(Math.max(0.5, n.vib), t);
    v.vibDepth.gain.setValueAtTime(n.vibDepth * f0, t);
    v.am.frequency.setValueAtTime(Math.max(0.5, n.am), t);
    v.amDepth.gain.setValueAtTime(n.amDepth * 0.5, t);
    v.amStage.gain.setValueAtTime(1 - n.amDepth * 0.5, t);
    const peak = n.amp * level * MIX.birds;
    const a = Math.max(0.004, d * n.attack);
    const r = Math.max(0.006, d * n.release);
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(peak, t + a);
    g.linearRampToValueAtTime(peak * 0.85, t + Math.max(a, d - r));
    g.linearRampToValueAtTime(0, t + d);
  }
  v.busyUntil = at + song.length * tempo;
}

export interface BuildOptions {
  /** The probe's merger: the mix and each part are written to its inputs as TAPS lists them. */
  taps?: ChannelMergerNode | null;
}

/** Build the park's sound in `ctx`. Its `out` is left for the caller to connect. */
export function buildParkSound(ctx: BaseAudioContext, raw: SoundBank, options: BuildOptions = {}): ParkSound {
  const taps = options.taps ?? null;
  const sources: AudioScheduledSourceNode[] = [];
  const offsets: number[] = [];
  const loop = (data: Float32Array, rate: number, offset = 0, playbackRate = 1) => {
    const s = ctx.createBufferSource();
    s.buffer = bufferOf(ctx, data, rate);
    s.loop = true;
    s.playbackRate.value = playbackRate;
    sources.push(s);
    offsets.push(offset);
    return s;
  };
  const osc = (type: OscillatorType, hz: number) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    sources.push(o);
    offsets.push(0);
    return o;
  };
  const r = BANK_RATE;

  // The master: a gentle limiter that only the loudest moments reach, then the fade and the mute.
  const mix = gain(ctx, 1);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  // The compressor lifts everything by a fixed make-up gain worked out from its curve (some 5 dB with these
  // settings): taken back here, so that it only ever turns the loudest moments down.
  const trim = gain(ctx, 0.56);
  const fade = gain(ctx, 0);
  const mute = gain(ctx, 1);
  mix.connect(limiter);
  limiter.connect(trim);
  trim.connect(fade);
  fade.connect(mute);
  if (taps) {
    const split = ctx.createChannelSplitter(2);
    mute.connect(split);
    split.connect(taps, 0, tap('left'));
    split.connect(taps, 1, tap('right'));
  }

  // Echoes off the trees and the ground: a short, darkening tail, one for each ear.
  const echo = ctx.createConvolver();
  echo.normalize = false;
  const ir = echoesFor(ctx.sampleRate);
  const tail = ctx.createBuffer(2, ir[0].length, ctx.sampleRate);
  tail.getChannelData(0).set(ir[0]);
  tail.getChannelData(1).set(ir[1]);
  echo.buffer = tail;
  const echoIn = gain(ctx, 1);
  echoIn.connect(echo);
  echo.connect(mix);

  // The fall: noise split into a rumble, a broad body and a hiss, each surging slowly on its own; the hiss broken
  // into droplets, and under it all the churn of bubbles in the plunge pool (the stream's babble, a fourth lower).
  const surge = raw.surge.map((s) => loop(s, WOBBLE_RATE, 0, WOBBLE_SLOW));
  const splash = loop(raw.leaves, r, 0.9, 0.85);
  const fallBand = (src: AudioNode, type: BiquadFilterType, hz: number, q: number, level: number, wobbleOf: number, depth: number, grain: number, to: AudioNode) => {
    const f = filter(ctx, type, hz, q);
    const g = gain(ctx, level);
    const d = gain(ctx, level * depth);
    src.connect(f);
    surge[wobbleOf].connect(d);
    d.connect(g.gain);
    if (grain > 0) {
      const gate = gain(ctx, 1 - grain);
      const k = gain(ctx, grain);
      f.connect(gate);
      splash.connect(k);
      k.connect(gate.gain);
      gate.connect(g);
    } else f.connect(g);
    g.connect(to);
  };
  const fallPool = emitter(ctx, 'HRTF', mix, echoIn, taps, 'fall');
  const pool = loop(raw.noise[0], r);
  fallBand(pool, 'lowpass', 160, 0.7, 1.5 * MIX.fall, 0, 0.35, 0, fallPool.input);
  fallBand(pool, 'bandpass', 750, 0.6, MIX.fall, 1, 0.22, 0.2, fallPool.input);
  fallBand(pool, 'highpass', 2800, 0.7, 0.32 * MIX.fall, 2, 0.28, 0.55, fallPool.input);
  const churn = loop(raw.babble, WATER_RATE, 2.3, 0.75);
  const churnTone = filter(ctx, 'highpass', 180, 0.7);
  const churnLevel = gain(ctx, 0.2 * MIX.fall);
  churn.connect(churnTone);
  churnTone.connect(churnLevel);
  churnLevel.connect(fallPool.input);
  const fallSheet = emitter(ctx, 'HRTF', mix, null, taps, 'fall');
  const sheet = loop(raw.noise[1], r, 1.3);
  fallBand(sheet, 'bandpass', 1300, 0.7, 0.6 * MIX.fallSheet, 1, 0.3, 0.3, fallSheet.input);
  fallBand(sheet, 'highpass', 3200, 0.7, 0.45 * MIX.fallSheet, 2, 0.35, 0.6, fallSheet.input);

  // The stream and the lapping: their own textures, placed. Each is played twice at once, at different speeds and
  // from different points, so that the bubbling and the slaps never fall into the same rhythm twice (one loop of
  // 6.1 or 9.7 s, heard alone, would repeat noticeably to someone standing by the water).
  const twice = (data: Float32Array, rates: readonly [number, number], at: number, level: number, to: AudioNode) => {
    for (const [i, rate] of rates.entries()) {
      const g = gain(ctx, level * Math.SQRT1_2);
      loop(data, WATER_RATE, i * at, rate).connect(g);
      g.connect(to);
    }
  };
  const stream = emitter(ctx, 'HRTF', mix, echoIn, taps, 'stream');
  const brookTone = filter(ctx, 'highpass', 120, 0.7);
  brookTone.connect(stream.input);
  twice(raw.babble, [1, 0.91], 3.1, MIX.stream, brookTone);
  const lap = emitter(ctx, 'equalpower', mix, null, taps, 'lap');
  twice(raw.lap, [1, 0.87], 4.4, MIX.lap, lap.input);

  // The wind: a low wash of air, and leaves rustling, each a different noise in each ear.
  const windBus = gain(ctx, 1);
  windBus.connect(mix);
  if (taps) windBus.connect(taps, 0, tap('wind'));
  const washPair = ctx.createChannelMerger(2);
  loop(raw.noise[2], r, 0.7).connect(washPair, 0, 0);
  loop(raw.noise[3], r, 2.2).connect(washPair, 0, 1);
  const washTone = filter(ctx, 'lowpass', 300, 0.5);
  const washLow = filter(ctx, 'highpass', 35, 0.7);
  const wash = gain(ctx, 0);
  washPair.connect(washTone);
  washTone.connect(washLow);
  washLow.connect(wash);
  wash.connect(windBus);
  const leafPair = ctx.createChannelMerger(2);
  const leafEar = (n: Float32Array, offset: number, leafOffset: number, ear: number) => {
    const g = gain(ctx, 0.3);
    const d = gain(ctx, 0.7);
    loop(n, r, offset).connect(g);
    loop(raw.leaves, r, leafOffset).connect(d);
    d.connect(g.gain);
    g.connect(leafPair, 0, ear);
  };
  leafEar(raw.noise[1], 3.1, 0, 0);
  leafEar(raw.noise[0], 2.4, 1.7, 1);
  const leafTone = filter(ctx, 'bandpass', 3200, 0.45);
  const leafShelf = ctx.createBiquadFilter();
  leafShelf.type = 'highshelf';
  leafShelf.frequency.value = 6000;
  leafShelf.gain.value = -9;
  const rustle = gain(ctx, 0);
  leafPair.connect(leafTone);
  leafTone.connect(leafShelf);
  leafShelf.connect(rustle);
  rustle.connect(windBus);

  // Footsteps: two feet sharing one noise and one crackle, a little apart left and right, right below the ears.
  const stepBus = gain(ctx, 1);
  stepBus.connect(mix);
  const stepWet = gain(ctx, MIX.stepWet);
  stepBus.connect(stepWet);
  stepWet.connect(echoIn);
  if (taps) stepBus.connect(taps, 0, tap('steps'));
  const stepNoise = loop(raw.noise[2], r, 4.4);
  const grit = loop(raw.grit, r);
  const feet = [0.12, -0.12].map((side) => {
    const pan = ctx.createStereoPanner();
    pan.pan.value = side;
    pan.connect(stepBus);
    const knock = osc('sine', 80);
    const knockEnv = gain(ctx, 0);
    knock.connect(knockEnv);
    knockEnv.connect(pan);
    const thudTone = filter(ctx, 'lowpass', 200, 0.9);
    const thudEnv = gain(ctx, 0);
    stepNoise.connect(thudTone);
    thudTone.connect(thudEnv);
    thudEnv.connect(pan);
    const tapTone = filter(ctx, 'bandpass', 2500, 1.3);
    const tapEnv = gain(ctx, 0);
    stepNoise.connect(tapTone);
    tapTone.connect(tapEnv);
    tapEnv.connect(pan);
    const gritTone = filter(ctx, 'bandpass', 3000, 0.6);
    const gritEnv = gain(ctx, 0);
    const gritGate = gain(ctx, 1);
    const gritDepth = gain(ctx, 0);
    stepNoise.connect(gritTone);
    gritTone.connect(gritEnv);
    gritEnv.connect(gritGate);
    grit.connect(gritDepth);
    gritDepth.connect(gritGate.gain);
    gritGate.connect(pan);
    return { knock, knockEnv, thudTone, thudEnv, tapTone, tapEnv, gritTone, gritEnv, gritGate, gritDepth } satisfies Foot;
  });

  // Birds: three whistling voices and the pigeon's.
  const birdBus = gain(ctx, 1);
  birdBus.connect(mix);
  const hoot = ctx.createPeriodicWave(new Float32Array([0, 1, 0.35, 0.12, 0.05]), new Float32Array(5), { disableNormalization: false });
  const voices = [false, false, false, true].map((coo) => {
    const em = emitter(ctx, 'HRTF', birdBus, echoIn, taps, 'birds');
    const o = osc('sine', 3000);
    if (coo) o.setPeriodicWave(hoot);
    const vib = osc('sine', 6);
    const vibDepth = gain(ctx, 0);
    vib.connect(vibDepth);
    vibDepth.connect(o.frequency);
    const am = osc('sine', 20);
    const amDepth = gain(ctx, 0);
    const amStage = gain(ctx, 1);
    am.connect(amDepth);
    amDepth.connect(amStage.gain);
    const env = gain(ctx, 0);
    if (coo) {
      const soft = filter(ctx, 'lowpass', 1100, 0.6);
      o.connect(soft);
      soft.connect(amStage);
    } else o.connect(amStage);
    amStage.connect(env);
    env.connect(em.input);
    return { coo, osc: o, vib, vibDepth, am, amDepth, amStage, env, em, busyUntil: -1, perch: -1 } satisfies Voice;
  });

  return {
    ctx,
    out: mute,
    fade,
    fallPool,
    fallSheet,
    stream,
    lap,
    wind: { wash, washTone, rustle, sent: new Float64Array(3).fill(-1e9) },
    feet,
    voices,
    start(when: number) {
      sources.forEach((s, i) => {
        if (s instanceof AudioBufferSourceNode) s.start(when, offsets[i]);
        else s.start(when);
      });
    },
    fadeIn(when: number) {
      fade.gain.cancelScheduledValues(when);
      fade.gain.setValueAtTime(0, when);
      fade.gain.setValueCurveAtTime(FADE, when + 0.02, FADE_S);
    },
    mute(muted: boolean, when: number, now = false) {
      const g = mute.gain;
      g.cancelScheduledValues(when);
      if (now) {
        g.setValueAtTime(muted ? 0 : 1, when);
        return;
      }
      g.setValueAtTime(g.value, when);
      g.linearRampToValueAtTime(muted ? 0 : 1, when + MUTE_S);
    },
    stop() {
      for (const s of sources) {
        try {
          s.stop();
        } catch {
          // Never started: nothing to stop.
        }
      }
      mix.disconnect();
    }
  };
}
