import { gravityAt } from './frame';
import { noise2, seeded, smoothstep } from './noise';
import { PARK, insideOutline, terrainAt } from './park';
import { plantTrees } from './plants-place';

// The park's birds. Swallows hawk for insects over the lawn and the pond: a
// score of birds in three loose parties, each flying its own line at 8 to 12 m/s,
// banking into its turns, beating its wings five times a second with short
// glides between, sweeping low over the open water and the open lawn and
// lifting over the trees.
// High over the rock a pair of buzzards circle in the air rising off its
// sunlit face, hardly moving a wing.
//
// The swallows are a small simulation stepped at a fixed rate from a seeded
// start, so where they are is a function of time alone and the same on every
// machine; the buzzards' circles are worked out from the time directly.

/** Spin gravity at the hilltop (m/s²): what a bird banks against. */
const G = gravityAt(PARK.plateauH);

/** A barn swallow: length and wingspan (m), its speeds (m/s), wing beats a second. */
export const SWALLOW = { length: 0.19, span: 0.32, slowest: 8, fastest: 12, beatHz: 5 } as const;

/** A common buzzard: length and wingspan (m), soaring speed (m/s), wing beats a second, and how high it circles over the top of the rock (m). */
export const BUZZARD = { length: 0.52, span: 1.2, speed: 9.5, beatHz: 2.8, above: [60, 120] } as const;

/**
 * The air the swallows keep to (unrolled m): a rounded box over the lawn and
 * the pond, short of the rim and of the rock behind the pond. They fly no
 * lower than `low` over the ground and `overTrees` over a crown, and no higher
 * than `high` over the ground.
 */
export const SWALLOW_SKY = { u: -4, v: 60, halfU: 96, halfV: 42, corner: 30, low: 6, overTrees: 4, high: 30 } as const;

/**
 * How steeply the least height rises towards a tree (m a metre): 27°, which a
 * swallow at cruise climbs with room to spare, so it is up before the crown.
 */
const FLOOR_SLOPE = 0.5;

/** The fastest a swallow turns (rad/s): a 4 m circle at 9 m/s, banked at 64°. */
const TURN_MAX = 2.3;

/** Steps a second of the flock's simulation. */
export const FLOCK_RATE = 30;

/** What is under the birds, on a grid of `step` metre squares: the ground, the trees and the lowest a swallow flies. */
export interface SkyField {
  u0: number;
  v0: number;
  step: number;
  nu: number;
  nv: number;
  /** The ground, rock included (m above the valley floor). */
  ground: Float32Array;
  /** The top of the trees, or the ground where none stands. */
  crown: Float32Array;
  /** The lowest a swallow flies: clear of the ground and the crowns, rising to them no steeper than FLOOR_SLOPE. */
  floor: Float32Array;
  /** The top of the rock (m above the valley floor). */
  rockTop: number;
}

const SKY_GRID = { u0: -150, u1: 150, v0: -24, v1: 240, step: 4 };

/** A crown's reach from its trunk (m) for a tree `height` tall: a zelkova of 16 m spreads about 6 m. */
const crownReach = (height: number) => 0.3 * height + 1.2;

// 5,000 points of the park's ground and its 225 trees: done once per page, kept for a remount.
let skyCache: SkyField | null = null;

export function skyField(): SkyField {
  if (skyCache) return skyCache;
  const { u0, v0, step } = SKY_GRID;
  const nu = Math.round((SKY_GRID.u1 - u0) / step) + 1;
  const nv = Math.round((SKY_GRID.v1 - v0) / step) + 1;
  const ground = new Float32Array(nu * nv);
  let rockTop = 0;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u = u0 + i * step;
      const v = v0 + j * step;
      const h = terrainAt(u, v);
      ground[j * nu + i] = h;
      if (insideOutline(u, v) > 0) rockTop = Math.max(rockTop, h);
    }
  }
  // The crowns, stamped on the squares they cover (with half a square to spare).
  const crown = ground.slice();
  for (const tree of plantTrees()) {
    const reach = crownReach(tree.height) + step * 0.5;
    const top = tree.h + tree.height;
    const i0 = Math.max(0, Math.floor((tree.u - reach - u0) / step));
    const i1 = Math.min(nu - 1, Math.ceil((tree.u + reach - u0) / step));
    const j0 = Math.max(0, Math.floor((tree.v - reach - v0) / step));
    const j1 = Math.min(nv - 1, Math.ceil((tree.v + reach - v0) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (Math.hypot(u0 + i * step - tree.u, v0 + j * step - tree.v) > reach) continue;
        const k = j * nu + i;
        crown[k] = Math.max(crown[k], top);
      }
    }
  }
  // The least height: room over the ground and the crowns, then spread out so it rises gently to them.
  const floor = new Float32Array(nu * nv);
  for (let k = 0; k < floor.length; k++) floor[k] = Math.max(ground[k] + SWALLOW_SKY.low, crown[k] + SWALLOW_SKY.overTrees);
  const fall = FLOOR_SLOPE * step;
  const fallDiagonal = fall * Math.SQRT2;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      let f = floor[k];
      if (i > 0) f = Math.max(f, floor[k - 1] - fall);
      if (j > 0) {
        f = Math.max(f, floor[k - nu] - fall);
        if (i > 0) f = Math.max(f, floor[k - nu - 1] - fallDiagonal);
        if (i < nu - 1) f = Math.max(f, floor[k - nu + 1] - fallDiagonal);
      }
      floor[k] = f;
    }
  }
  for (let j = nv - 1; j >= 0; j--) {
    for (let i = nu - 1; i >= 0; i--) {
      const k = j * nu + i;
      let f = floor[k];
      if (i < nu - 1) f = Math.max(f, floor[k + 1] - fall);
      if (j < nv - 1) {
        f = Math.max(f, floor[k + nu] - fall);
        if (i < nu - 1) f = Math.max(f, floor[k + nu + 1] - fallDiagonal);
        if (i > 0) f = Math.max(f, floor[k + nu - 1] - fallDiagonal);
      }
      floor[k] = f;
    }
  }
  skyCache = { u0, v0, step, nu, nv, ground, crown, floor, rockTop };
  return skyCache;
}

function sampleGrid(f: SkyField, data: Float32Array, u: number, v: number) {
  const x = Math.min(f.nu - 1.001, Math.max(0, (u - f.u0) / f.step));
  const y = Math.min(f.nv - 1.001, Math.max(0, (v - f.v0) / f.step));
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const k = j * f.nu + i;
  const a = data[k] + (data[k + 1] - data[k]) * fx;
  const b = data[k + f.nu] + (data[k + f.nu + 1] - data[k + f.nu]) * fx;
  return a + (b - a) * fy;
}

/** The ground under (u, v), rock included (m above the valley floor). */
export const groundBelow = (f: SkyField, u: number, v: number) => sampleGrid(f, f.ground, u, v);
/** The top of the trees over (u, v), or the ground. */
export const crownBelow = (f: SkyField, u: number, v: number) => sampleGrid(f, f.crown, u, v);
/** The lowest a swallow flies at (u, v) (m above the valley floor). */
export const floorBelow = (f: SkyField, u: number, v: number) => sampleGrid(f, f.floor, u, v);

/** How far (u, v) is outside the swallows' airspace (m; negative inside). */
export function outsideSky(u: number, v: number) {
  const s = SWALLOW_SKY;
  const qu = Math.abs(u - s.u) - (s.halfU - s.corner);
  const qv = Math.abs(v - s.v) - (s.halfV - s.corner);
  return Math.hypot(Math.max(qu, 0), Math.max(qv, 0)) + Math.min(Math.max(qu, qv), 0) - s.corner;
}

/** Where a bird is and how it holds itself: everything needed to draw it. */
export interface BirdPose {
  u: number;
  v: number;
  h: number;
  /** Direction of flight along the ground: radians from +u towards +v. */
  heading: number;
  /** The flight path's angle above the level (rad). */
  climb: number;
  /** Roll, positive into a turn towards a larger heading (rad). */
  bank: number;
  /** The wing stroke's phase (rad), and how much the wings beat (0 gliding, 1 flapping). */
  beat: number;
  flap: number;
}

export const newPose = (): BirdPose => ({ u: 0, v: 0, h: 0, heading: 0, climb: 0, bank: 0, beat: 0, flap: 0 });

export interface Swallow {
  u: number;
  v: number;
  h: number;
  /** Radians from +u towards +v; never wrapped, so it can be drawn between steps. */
  heading: number;
  climb: number;
  speed: number;
  /** How fast the heading turns (rad/s). */
  turn: number;
  bank: number;
  beat: number;
  flap: number;
  beatHz: number;
  /** The bird's own number for its noise. */
  seed: number;
  /** The same at the step before. */
  was: { u: number; v: number; h: number; heading: number; climb: number; bank: number };
}

export interface Flock {
  birds: Swallow[];
  /** Seconds simulated. */
  time: number;
  field: SkyField;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** The turn (rad, −π to π) from heading `from` to direction `to`. */
const turnTo = (from: number, to: number) => {
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
};

/** A flock of `count` swallows spread over the middle of their airspace. */
export function makeFlock(count: number, seed = 1, field = skyField()): Flock {
  const rand = seeded(seed);
  const birds: Swallow[] = [];
  for (let i = 0; i < count; i++) {
    const u = SWALLOW_SKY.u + (rand() - 0.5) * SWALLOW_SKY.halfU * 1.1;
    const v = SWALLOW_SKY.v + (rand() - 0.5) * SWALLOW_SKY.halfV * 1.1;
    const h = floorBelow(field, u, v) + 2 + rand() * 6;
    const heading = rand() * 2 * Math.PI;
    birds.push({
      u,
      v,
      h,
      heading,
      climb: 0,
      speed: 9 + rand() * 2,
      turn: 0,
      bank: 0,
      beat: rand() * 2 * Math.PI,
      flap: 1,
      beatHz: SWALLOW.beatHz * (0.9 + 0.2 * rand()),
      seed: 10 + i * 37.3 + rand() * 7,
      was: { u, v, h, heading, climb: 0, bank: 0 }
    });
  }
  return { birds, time: 0, field };
}

/**
 * Swallows hawk in loose parties over their feeding ground rather than one
 * tight flock: three, each keeping within 40 to 80 m of its own middle, so
 * there are birds over most of the lawn and the pond at once.
 */
const PARTIES = 3;
const partyU = new Float64Array(PARTIES);
const partyV = new Float64Array(PARTIES);
const partyN = new Float64Array(PARTIES);

/** One step of the flock's flight, `dt` seconds. */
export function stepFlock(flock: Flock, dt = 1 / FLOCK_RATE) {
  const { birds, field } = flock;
  const t = flock.time;
  // The middle of each party: a bird that strays far from its own comes back.
  partyU.fill(0);
  partyV.fill(0);
  partyN.fill(0);
  for (let i = 0; i < birds.length; i++) {
    const p = i % PARTIES;
    partyU[p] += birds[i].u;
    partyV[p] += birds[i].v;
    partyN[p]++;
  }

  for (let i = 0; i < birds.length; i++) {
    const b = birds[i];
    const party = i % PARTIES;
    const mu = partyU[party] / partyN[party];
    const mv = partyV[party] / partyN[party];
    const w = b.was;
    w.u = b.u;
    w.v = b.v;
    w.h = b.h;
    w.heading = b.heading;
    w.climb = b.climb;
    w.bank = b.bank;
    const s = b.seed;
    const ch = Math.cos(b.heading);
    const sh = Math.sin(b.heading);

    // Its own line: a wandering wish to turn, and now and then a snap turn after an insect.
    let want = 1.2 * noise2(t * 0.42, s);
    const snap = noise2(t * 1.7, s + 31.7);
    want += Math.sign(snap) * 2.2 * smoothstep(0.32, 0.55, Math.abs(snap));
    // Back over the lawn when the line ahead runs out of the airspace; back to the others when straying.
    const reach = b.speed * 2.2;
    const home = smoothstep(-16, 4, outsideSky(b.u + ch * reach, b.v + sh * reach));
    const stray = smoothstep(40, 80, Math.hypot(b.u - mu, b.v - mv)) * (1 - home);
    const toSky = clamp(2.6 * turnTo(b.heading, Math.atan2(SWALLOW_SKY.v - b.v, SWALLOW_SKY.u - b.u)), -2.2, 2.2);
    const toFlock = clamp(1.6 * turnTo(b.heading, Math.atan2(mv - b.v, mu - b.u)), -1.3, 1.3);
    want = want * (1 - home) * (1 - 0.7 * stray) + toSky * home + toFlock * stray;
    // Room: turn away from a bird close by and not behind.
    for (let k = 0; k < birds.length; k++) {
      if (k === i) continue;
      const o = birds[k];
      const du = o.u - b.u;
      const dv = o.v - b.v;
      const dh = o.h - b.h;
      const d2 = du * du + dv * dv + dh * dh;
      if (d2 > 16 || du * ch + dv * sh < -1) continue;
      const side = -sh * du + ch * dv;
      want -= (side >= 0 ? 1 : -1) * 1.8 * (1 - Math.sqrt(d2) / 4);
    }
    want = clamp(want, -TURN_MAX, TURN_MAX);
    // A bird rolls into a turn in about a third of a second.
    b.turn += (want - b.turn) * Math.min(1, dt * 3.5);

    // Height: between the floor and 30 m over the ground, wandering, and mostly in the lower part of
    // that, where the insects are. The floor is felt a second and two seconds ahead, so the bird is up
    // before a tree.
    const near = b.speed * 1.1;
    const far = b.speed * 2.2;
    const floor = Math.max(floorBelow(field, b.u, b.v), floorBelow(field, b.u + ch * near, b.v + sh * near), floorBelow(field, b.u + ch * far, b.v + sh * far) - 3);
    const top = Math.max(floor + 3, Math.min(groundBelow(field, b.u, b.v), groundBelow(field, b.u + ch * near, b.v + sh * near)) + SWALLOW_SKY.high);
    const aimAt = clamp(0.5 + 0.85 * noise2(t * 0.075, s + 7.1), 0, 1);
    const aim = floor + 1 + (top - floor - 2) * aimAt * aimAt;
    let wantClimb = clamp((aim - b.h) * 0.09, -0.42, 0.4);
    if (b.h < floor + 0.6) wantClimb = 0.6;
    else if (b.h > top - 0.6) wantClimb = Math.min(wantClimb, -0.2);
    b.climb += (wantClimb - b.climb) * Math.min(1, dt * 2.6);

    // Speed: a dive gains it, a climb spends it, and it settles back to the bird's cruise.
    const cruise = 9.7 + 1.5 * noise2(t * 0.23, s + 3.3);
    b.speed = clamp(b.speed + (-G * Math.sin(b.climb) * 0.5 + (cruise - b.speed) * 0.8) * dt, SWALLOW.slowest, SWALLOW.fastest);
    // And banks for its turn: tan(bank) = speed × turn rate / g.
    b.bank = Math.atan((b.speed * b.turn) / G);

    // Wings: beating in a climb and when slow, held out in a dive and for half a second now and then.
    const climbing = b.climb > 0.06 || b.speed < 8.8;
    const gliding = b.climb < -0.1 || noise2(t * 0.9, s + 11.3) > 0.24;
    b.flap += ((climbing || !gliding ? 1 : 0) - b.flap) * Math.min(1, dt * 7);
    b.beat += 2 * Math.PI * b.beatHz * dt;

    const cc = Math.cos(b.climb);
    b.u += ch * cc * b.speed * dt;
    b.v += sh * cc * b.speed * dt;
    b.h += Math.sin(b.climb) * b.speed * dt;
    b.heading += b.turn * dt;
  }
  flock.time += dt;
}

/** Run the flock on until `time` (s), a whole number of steps. */
export function flyUntil(flock: Flock, time: number, maxSteps = Infinity) {
  const dt = 1 / FLOCK_RATE;
  let n = 0;
  while (flock.time + dt <= time && n++ < maxSteps) stepFlock(flock, dt);
}

/** A swallow drawn `alpha` of the way from its last step to its next. */
export function swallowPose(b: Swallow, alpha: number, out: BirdPose): BirdPose {
  const w = b.was;
  out.u = w.u + (b.u - w.u) * alpha;
  out.v = w.v + (b.v - w.v) * alpha;
  out.h = w.h + (b.h - w.h) * alpha;
  out.heading = w.heading + (b.heading - w.heading) * alpha;
  out.climb = w.climb + (b.climb - w.climb) * alpha;
  out.bank = w.bank + (b.bank - w.bank) * alpha;
  out.beat = b.beat - 2 * Math.PI * b.beatHz * (1 - alpha) / FLOCK_RATE;
  out.flap = b.flap;
  return out;
}

/**
 * Buzzard `i` (0 or 1) at time `t` (s): circling in the rising air over the
 * rock, the pair going the same way round at different radii, climbing and
 * sliding down again between 60 and 120 m over its top over ten minutes, with
 * a few slow wing beats every quarter of a minute or so.
 */
export function buzzardAt(i: number, t: number, field: SkyField, out: BirdPose): BirdPose {
  const m = PARK.massif;
  // The thermal wanders slowly over the rock.
  const cu = m.u + 4 + 16 * Math.sin(t * 0.0021 + 1.3 + i * 0.2);
  const cv = m.v - 4 + 12 * Math.sin(t * 0.0017 + 0.4);
  const r0 = 36 + 11 * i;
  const turn = BUZZARD.speed / r0;
  const a = turn * t + i * 2.6;
  const r = r0 + 4 * Math.sin(t * 0.013 + i * 2.1);
  out.u = cu + r * Math.cos(a);
  out.v = cv + r * Math.sin(a);
  const [lo, hi] = BUZZARD.above;
  const rise = t * 0.0105 + i * 1.9;
  const span = hi - lo - 14;
  out.h = field.rockTop + lo + 7 + span * (0.5 - 0.5 * Math.cos(rise)) + 3 * Math.sin(t * 0.05 + i);
  out.heading = a + Math.PI / 2;
  out.climb = Math.atan((span * 0.5 * 0.0105 * Math.sin(rise) + 0.15 * Math.cos(t * 0.05 + i)) / BUZZARD.speed);
  out.bank = Math.atan((BUZZARD.speed * turn) / G);
  out.beat = 2 * Math.PI * BUZZARD.beatHz * t + i * 1.7;
  out.flap = smoothstep(0.88, 0.97, Math.sin(t * 0.37 + i * 4.1));
  return out;
}
