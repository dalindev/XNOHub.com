import { cellRandom, smoothstep } from './noise';
import { PARK, insideOutline, insideWater, type Surface } from './park';
import { WALK } from './walker';

// Where the park's sounds come from and how they reach a visitor's ears, as
// plain numbers: the places of the fall, the stream and the shore; how a sound
// fades and dulls with distance; where it lies round the head; the wind's
// gusts; and when, and on what, each footstep falls. ./audio-graph makes the
// sound and ./audio-director plays it; nothing here touches Web Audio.

export interface Spot {
  u: number;
  v: number;
  h: number;
}

/** The ears are at the eye's height above the soles (m). */
export const EAR_M = WALK.eyeM;

/**
 * The fall, heard as two sources. Most of its sound is made where the water strikes the plunge pool: it leaves the
 * lip at 2.5 m/s straight out from the cliff (./water-plan) and drops 15 m in about 1.75 s, so it lands some 4.3 m
 * out from the foot of the rock. The falling sheet itself adds spray and hiss from halfway up.
 */
export const FALL_POOL: Spot = { u: 4, v: 123.3, h: PARK.waterH + 0.3 };
export const FALL_SHEET: Spot = { u: 4, v: 126, h: 45 };

export const HEARING = {
  /** The fall sounds the same within this distance (m): seen that close it is a wall of water, not a point. */
  fallNearM: 8,
  /** The quietest the fall gets anywhere in the park (dB, against its level within 8 m): a faint hush. */
  fallFloorDb: -36,
  /** The stream is a line of sound 25 m long: steady within 1.5 m, 3 dB per doubling out to 12 m, then 6 dB. */
  streamNearM: 1.5,
  streamFarM: 12,
  /** Beyond this distance (m) the lawn and the leaves take a little more, this much a metre (dB), as well as the 6 dB per doubling. */
  excessFromM: 20,
  excessDbPerM: 0.03,
  /** Lapping is heard within this distance of the water's edge (m), fully within the first. */
  lapNearM: 1,
  lapFarM: 6
} as const;

/**
 * How loud a source is `d` metres away, as a gain against its level close to: steady within `near` (an extended
 * source seen close), falling 3 dB per doubling out to `far` (a line of sound, such as a stream), then 6 dB per
 * doubling, with a little more lost to the ground and leaves beyond 20 m.
 */
export function spreadGain(d: number, near: number, far: number) {
  const r = Math.max(d, near);
  const f = Math.max(far, near);
  let g = r <= f ? Math.sqrt(near / r) : Math.sqrt(near / f) * (f / r);
  if (d > HEARING.excessFromM) g *= 10 ** ((-HEARING.excessDbPerM * (d - HEARING.excessFromM)) / 20);
  return g;
}

/** The fall's gain at `d` metres: 6 dB per doubling beyond 8 m, never below its faint floor. */
export function fallGain(d: number) {
  const g = spreadGain(d, HEARING.fallNearM, HEARING.fallNearM);
  const floor = 10 ** (HEARING.fallFloorDb / 20);
  return Math.sqrt(g * g + floor * floor);
}

/** The stream's gain at `d` metres from the nearest of its water. */
export function streamGain(d: number) {
  return spreadGain(d, HEARING.streamNearM, HEARING.streamFarM);
}

/** A bird's gain at `d` metres, against its level 1 m away. */
export function birdGain(d: number) {
  return spreadGain(d, 1, 1);
}

/**
 * The air's own loss of treble, as the cutoff of a gentle lowpass (Hz): air at 20 °C and half saturated takes about
 * 0.1 dB a metre at 8 kHz and 0.03 at 4 kHz, rising nearly as the square of the pitch, so the cutoff falls as about
 * the 0.6 power of distance: 8 kHz at 30 m, 3.4 kHz at 125 m.
 */
export function airCutoff(d: number) {
  return Math.min(18000, Math.max(1200, 8000 * (30 / Math.max(d, 1)) ** 0.59));
}

/**
 * Where a sound at (du, dv, dh) from the ears (unrolled metres) lies round the head of a visitor facing `yaw`: x to
 * the right, y up, z behind (Web Audio's own frame for a listener facing −z), written to `out`.
 */
export function toHead(du: number, dv: number, dh: number, yaw: number, out: Float64Array | number[]) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  out[0] = du * c - dv * s;
  out[1] = dh;
  out[2] = du * s + dv * c;
  return out;
}

/**
 * How much of the pool's roar the crag hides, 0 to 1: from above and behind the lip the falling water and the pool
 * are out of sight round the rock's edge, and heard only as it bends round.
 */
export function fallHidden(u: number, v: number, earH: number) {
  const lip = PARK.stream.lip;
  return smoothstep(0, 6, v - lip.v) * smoothstep(-1, 3, earH - lip.h) * (1 - smoothstep(14, 24, Math.abs(u - lip.u)));
}

/**
 * How much of the stream the crag hides, 0 to 1: it runs in a channel cut into the top of the rock, so from below the
 * lip and in front of it (the bridge, the plunge pool) its water is out of sight.
 */
export function streamHidden(u: number, v: number, earH: number) {
  const lip = PARK.stream.lip;
  return smoothstep(0, 6, lip.v - v) * smoothstep(0, 4, lip.h - earH) * (1 - smoothstep(14, 24, Math.abs(u - lip.u)));
}

/** The nearest point of the stream's water to (u, v), on the same wandering centre line ./park cuts, just above its bed. */
export function nearestStream(u: number, v: number, out: Spot) {
  const { spring, lip } = PARK.stream;
  const su = lip.u - spring.u;
  const sv = lip.v - spring.v;
  const t = Math.max(0, Math.min(1, ((u - spring.u) * su + (v - spring.v) * sv) / (su * su + sv * sv)));
  const sway = Math.sin(t * Math.PI * 2.5) * 1.1 * Math.sin(t * Math.PI);
  const len = Math.hypot(su, sv);
  out.u = spring.u + su * t + (-sv / len) * sway;
  out.v = spring.v + sv * t + (su / len) * sway;
  out.h = spring.h + (lip.h - spring.h) * t + 0.1;
  return out;
}

/**
 * How far (u, v) is from the water's edge (m: positive on land, negative in the water), with the nearest point of the
 * edge written to `out`, at the water's level.
 */
export function nearestShore(u: number, v: number, out: Spot) {
  const E = 0.5;
  const inside = insideWater(u, v);
  const gu = (insideWater(u + E, v) - insideWater(u - E, v)) / (2 * E);
  const gv = (insideWater(u, v + E) - insideWater(u, v - E)) / (2 * E);
  const g = Math.hypot(gu, gv) || 1;
  // Inside grows into the water, so the edge lies down its slope by `inside`.
  out.u = u - (gu / g) * inside;
  out.v = v - (gv / g) * inside;
  out.h = PARK.waterH + 0.05;
  return -inside;
}

/** The lapping's gain at `shore` metres from the water's edge (negative in the water). */
export function lapGain(shore: number) {
  return 1 - smoothstep(HEARING.lapNearM, HEARING.lapFarM, shore);
}

/** The birch groves (./plants-place): centre and half-widths (m). */
const GROVES = [
  { u: -41, v: 29, ru: 18, rv: 13 },
  { u: 39, v: 28, ru: 17, rv: 13 },
  { u: -86, v: 104, ru: 15, rv: 17 },
  { u: 88, v: 100, ru: 15, rv: 16 }
] as const;

/**
 * How much moving leaf is near (u, v), 0 to 1: in the planting strip, in a grove, or at the lawn's edge where the
 * belt of trees round the back and sides begins; a little everywhere from the trees further off.
 */
export function leafiness(u: number, v: number, surface: Surface) {
  if (surface === 'planting') return 1;
  // The strip runs along the promenade's inner edge, v 6 to 13.
  const strip = 1 - smoothstep(0, 12, Math.max(PARK.promenade.v1 - v, v - PARK.stripV, 0));
  let grove = 0;
  for (const g of GROVES) grove = Math.max(grove, 1 - smoothstep(0.8, 1.7, Math.hypot((u - g.u) / g.ru, (v - g.v) / g.rv)));
  // The belt stands round the back and sides; along the rim there is the glass rail and the view instead.
  const belt = (1 - smoothstep(6, 28, insideOutline(u, v))) * smoothstep(20, 40, v);
  const m = PARK.massif;
  const pines = 0.45 * (1 - smoothstep(0.7, 1.1, Math.hypot((u - m.u) / m.a, (v - m.v) / m.b)));
  return Math.min(1, Math.max(0.15, strip, grove, belt, pines));
}

/**
 * The gust at (u, v) at time `t` (s), 0.1 to 1: the same bands of faster air some 60 m apart, drifting down the wind,
 * that sway the park's trees (./plants-material), so the leaves are heard to stir as they are seen to.
 */
export function gustAt(u: number, v: number, t: number, windU: number, windV: number) {
  const speed = Math.hypot(windU, windV);
  const du = speed > 1e-3 ? windU / speed : 1;
  const dv = speed > 1e-3 ? windV / speed : 0;
  const along = u * du + v * dv;
  const across = -u * dv + v * du;
  return 0.55 + 0.45 * Math.sin(along * 0.1 - t * 0.5 + 1.3 * Math.sin(across * 0.045 + t * 0.11));
}

/** The wind's slower breathing, 0 to 1: three long swells that never line up the same way twice. */
export function breathAt(t: number) {
  return 0.5 + 0.5 * (0.5 * Math.sin(t * 0.071 + 1.3) + 0.3 * Math.sin(t * 0.173 + 4.1) + 0.2 * Math.sin(t * 0.029 + 2.2));
}

/** How hard the air moves round the visitor, 0.25 to 1: the passing gusts, and the slower breathing under them. */
export function windAt(u: number, v: number, t: number, windU: number, windV: number) {
  return 0.25 + 0.75 * (0.65 * gustAt(u, v, t, windU, windV) + 0.35 * breathAt(t));
}

/** One footstep for every half stride: two to a 1.5 m stride (m). */
export const STEP_M = WALK.strideM / 2;
/** The first footstep falls this far into a walk (m): where the view's bob is lowest (./walker viewSway). */
export const STEP_PHASE_M = STEP_M / 2;

/** The number of the last footstep at or before `walked` metres (−1 before the first). Even numbers are the right foot. */
export function footfall(walked: number) {
  return Math.floor((walked - STEP_PHASE_M) / STEP_M);
}

export type StepKind = 'stone' | 'gravel' | 'grass' | 'rock' | 'wade';

/** What a footstep sounds of, on a surface, with water this deep (m) over it. On a bridge over the water it is stone. */
export function stepKind(surface: Surface, depth: number): StepKind {
  if (depth > 0.02) return 'wade';
  switch (surface) {
    case 'paving':
    case 'steps':
    case 'water':
      return 'stone';
    case 'gravel':
      return 'gravel';
    case 'rock':
      return 'rock';
    default:
      return 'grass';
  }
}

/**
 * One footstep, as the sizes of its parts. The heel's knock: a sine falling from `knockHz` to `knockEndHz`; under it a
 * thump of dark noise (lowpass at `thudHz`); the sole's contact: a click of band-passed noise at `tapHz`, and the
 * ball of the foot's softer one `toeDelay` later; and the surface's own texture: band-passed noise at `gritHz` that
 * swells over `gritAttack` and dies over `gritDecay`, broken into grains by `crackle` (0 smooth, 1 all grains), its
 * band gliding to `slide` times its pitch (a slosh). Levels are relative; decays are in seconds.
 */
export interface StepTone {
  knock: number;
  knockHz: number;
  knockEndHz: number;
  knockDecay: number;
  thud: number;
  thudHz: number;
  thudDecay: number;
  tap: number;
  tapHz: number;
  tapQ: number;
  tapDecay: number;
  toe: number;
  toeDelay: number;
  grit: number;
  gritHz: number;
  gritQ: number;
  gritAttack: number;
  gritDecay: number;
  crackle: number;
  slide: number;
}

/** Each surface's footstep, walking in ordinary soft-soled shoes. */
export const STEP_TONES: Readonly<Record<StepKind, Readonly<StepTone>>> = {
  // Sawn stone: a dry tap and a low thud, heel then toe.
  stone: {
    knock: 0.7, knockHz: 105, knockEndHz: 62, knockDecay: 0.05,
    thud: 0.8, thudHz: 230, thudDecay: 0.045,
    tap: 0.6, tapHz: 2500, tapQ: 1.3, tapDecay: 0.016, toe: 0.55, toeDelay: 0.1,
    grit: 0.06, gritHz: 4800, gritQ: 0.8, gritAttack: 0.004, gritDecay: 0.05, crackle: 0.6, slide: 1
  },
  // Bound gravel: a crunch, the stones grinding under the sole for a sixth of a second.
  gravel: {
    knock: 0.25, knockHz: 85, knockEndHz: 55, knockDecay: 0.04,
    thud: 0.45, thudHz: 170, thudDecay: 0.06,
    tap: 0.15, tapHz: 1800, tapQ: 0.9, tapDecay: 0.012, toe: 0.6, toeDelay: 0.12,
    grit: 0.8, gritHz: 2900, gritQ: 0.55, gritAttack: 0.014, gritDecay: 0.16, crackle: 0.92, slide: 0.88
  },
  // Lawn: a soft thump and a brush of grass, no click.
  grass: {
    knock: 0.3, knockHz: 75, knockEndHz: 50, knockDecay: 0.05,
    thud: 0.85, thudHz: 135, thudDecay: 0.085,
    tap: 0.03, tapHz: 1100, tapQ: 0.7, tapDecay: 0.02, toe: 0, toeDelay: 0.1,
    grit: 0.28, gritHz: 2300, gritQ: 0.7, gritAttack: 0.035, gritDecay: 0.13, crackle: 0.3, slide: 1.12
  },
  // Natural rock: harder and brighter than sawn stone, with a little grit under the sole.
  rock: {
    knock: 0.55, knockHz: 120, knockEndHz: 72, knockDecay: 0.035,
    thud: 0.65, thudHz: 280, thudDecay: 0.035,
    tap: 0.85, tapHz: 3400, tapQ: 1.8, tapDecay: 0.011, toe: 0.7, toeDelay: 0.085,
    grit: 0.14, gritHz: 5200, gritQ: 0.8, gritAttack: 0.004, gritDecay: 0.06, crackle: 0.85, slide: 1
  },
  // Wading: a slosh, the water's note falling as the leg pushes through, and a little splash.
  wade: {
    knock: 0, knockHz: 70, knockEndHz: 50, knockDecay: 0.04,
    thud: 0.35, thudHz: 120, thudDecay: 0.12,
    tap: 0.3, tapHz: 2300, tapQ: 0.6, tapDecay: 0.08, toe: 0, toeDelay: 0.1,
    grit: 1, gritHz: 1050, gritQ: 1.4, gritAttack: 0.05, gritDecay: 0.3, crackle: 0.15, slide: 0.45
  }
};

/** A footstep's own small difference, −0.5 to 0.5, the same every time for the same step and part. */
const jitter = (index: number, part: number) => cellRandom(index, part, 0x57e9) - 0.5;

/** Steps are softer below this speed (m/s), and louder and brighter running, from a brisk walk up to a run. */
const SLOW_MS = 1.2;
const BRISK_MS = 2.2;

/**
 * The footstep numbered `index` (./footfall) on `kind` at `speed` m/s, written to `out`: the surface's own step, each
 * one a little different (seeded by its number), softer when strolling, louder and brighter running (a runner lands
 * harder, heel and toe close together). In the planting or on the bank the ground is soil and litter: more crackle.
 */
export function stepTone(kind: StepKind, index: number, speed: number, litter: boolean, out: StepTone) {
  Object.assign(out, STEP_TONES[kind]);
  const run = Math.max(0, Math.min(1, (speed - BRISK_MS) / (WALK.runMs - BRISK_MS)));
  const soft = speed < SLOW_MS ? 0.55 + 0.45 * Math.max(0, speed / SLOW_MS) : 1;
  const level = 10 ** ((jitter(index, 1) * 3) / 20) * soft * (1 + 0.9 * run);
  out.knock *= level;
  out.thud *= level * (1 + 0.3 * run);
  out.tap *= level * 10 ** ((jitter(index, 2) * 3) / 20);
  out.grit *= level * (1 + 0.4 * run);
  out.knockHz *= 1 + jitter(index, 3) * 0.16;
  out.thudHz *= 1 + jitter(index, 4) * 0.2;
  out.tapHz *= (1 + jitter(index, 5) * 0.24) * (1 + 0.35 * run);
  out.gritHz *= (1 + jitter(index, 6) * 0.24) * (1 + 0.2 * run);
  const decay = (1 + jitter(index, 7) * 0.3) * (1 - 0.2 * run);
  out.knockDecay *= decay;
  out.thudDecay *= decay;
  out.tapDecay *= decay;
  out.gritDecay *= decay;
  out.toeDelay *= (1 + jitter(index, 8) * 0.3) * (1 - 0.45 * run);
  if (litter && kind === 'grass') {
    out.crackle = 0.6;
    out.thudHz *= 0.85;
  }
  return out;
}

/**
 * Landing on `kind` after `air` seconds off the ground, written to `out`: both feet at once, heavier and longer the
 * further the fall (a standing jump is some 0.6 s in the air).
 */
export function landingTone(kind: StepKind, air: number, out: StepTone) {
  Object.assign(out, STEP_TONES[kind]);
  const k = Math.max(0.5, Math.min(1.6, air / 0.6));
  out.knock *= 1.8 * k;
  out.thud *= 2 * k;
  out.tap *= 1.2 * k;
  out.grit *= 1.3 * k;
  out.knockHz *= 0.85;
  out.thudHz *= 0.85;
  out.knockDecay *= 1.5;
  out.thudDecay *= 1.6;
  out.gritDecay *= 1.3;
  out.toe = 0;
  return out;
}
