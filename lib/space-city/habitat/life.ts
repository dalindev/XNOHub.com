import * as THREE from 'three';
import { FLOOR_R, toPark } from './frame';
import { BALLOONS, balloonAt, type BalloonPose } from './life-balloons';
import { FLOCK_RATE, buzzardAt, flyUntil, groundBelow, makeFlock, newPose, skyField, swallowPose, type BirdPose } from './life-flight';
import { DRAGONFLY_CELL, butterflyAt, dragonflyAt, makeButterflies, makeDragonflies, newBugPose, pondShore, type BugPose } from './life-insects';
import { BALLOON_SCHEMES, balloonMaterial, birdMaterial, duckMaterial, insectMaterial, koiMaterial, wingAtlas } from './life-look';
import { balloonGeometry, birdGeometry, duckGeometry, insectGeometry, koiGeometry } from './life-shapes';
import { SCHOOL_RATE, makeSchool, pondField, swimUntil } from './life-swim';
import { PARK, groundAt } from './park';
import { HAB } from './shading';
import type { HabitatContext, HabitatFrame, HabitatModule } from './world';

// What lives in the park, at its real sizes: swallows hawking over the lawn
// and the pond and a pair of buzzards circling high over the rock
// (./life-flight), koi in the pond and mallards on it (./life-swim),
// butterflies over the flowers and dragonflies along the shore
// (./life-insects), and hot-air balloons far down the valley and up by the
// axis, which show how big the valley is (./life-balloons).
//
// Each kind is one instanced mesh: five draw calls, about 35,000 triangles.
// Every frame a few hundred numbers are written (where each creature is, how
// it holds itself, the beat of its wings or tail) and the shaders
// (./life-look) do the rest. Nothing here stops the walker.

const COUNTS = {
  high: { swallows: 20, koi: 32, ducks: 3, butterflies: 36, dragonflies: 12, balloons: 7 },
  medium: { swallows: 16, koi: 24, ducks: 3, butterflies: 24, dragonflies: 8, balloons: 7 },
  low: { swallows: 12, koi: 16, ducks: 2, butterflies: 12, dragonflies: 5, balloons: 5 }
} as const;

const BUZZARDS = 2;
/**
 * The most simulated time (s) the flock and the school catch up in one frame.
 * After a stall (a hidden tab, the park still opening) they carry on from
 * where they were instead of running minutes of steps in one frame.
 */
const CATCH_UP_S = 0.5;
/** Koi patterns (see ./life-look): kohaku, sanke, orange, platinum, gold, showa, flecked orange; how many of each in a hundred. */
const KOI_MIX = [28, 16, 20, 12, 8, 6, 10];

export type LifeKind = 'swallow' | 'buzzard' | 'koi' | 'duck' | 'butterfly' | 'dragonfly' | 'balloon';

/** A creature held in place for a close look: unrolled metres (`h` over the valley floor, or `above` the ground there) and degrees. */
export interface LifePin {
  u: number;
  v: number;
  h?: number;
  above?: number;
  heading?: number;
  climb?: number;
  bank?: number;
}

// Scratch for writing matrices: nothing is made while the park runs.
const P = new THREE.Vector3();
const E = new THREE.Vector3();
const U = new THREE.Vector3();
const F = new THREE.Vector3();
const Y = new THREE.Vector3();
const X = new THREE.Vector3();
const T = new THREE.Vector3();

/**
 * Write instance `i`'s matrix: at (u, v, h), flying along `heading` (from +u
 * towards +v), its path `climb` above the level, rolled `bank` towards a
 * larger heading, its own +Z along its path and +Y up, scaled `scale`.
 */
function place(m: Float32Array, i: number, u: number, v: number, h: number, heading: number, climb: number, bank: number, scale: number) {
  const a = u / FLOOR_R;
  E.set(Math.cos(a), Math.sin(a), 0);
  U.set(-Math.sin(a), Math.cos(a), 0);
  toPark(u, v, h, P);
  const cp = Math.cos(heading);
  const sp = Math.sin(heading);
  const cg = Math.cos(climb);
  const sg = Math.sin(climb);
  // Level, the way it goes: along +u turned towards +v (the axis).
  const lx = cp * E.x;
  const ly = cp * E.y;
  const lz = sp;
  F.set(cg * lx + sg * U.x, cg * ly + sg * U.y, cg * lz);
  Y.set(-sg * lx + cg * U.x, -sg * ly + cg * U.y, -sg * lz);
  // The side a turn to a larger heading goes towards.
  T.set(-sp * E.x, -sp * E.y, cp);
  Y.multiplyScalar(Math.cos(bank)).addScaledVector(T, Math.sin(bank));
  X.crossVectors(Y, F);
  const o = i * 16;
  m[o] = X.x * scale;
  m[o + 1] = X.y * scale;
  m[o + 2] = X.z * scale;
  m[o + 3] = 0;
  m[o + 4] = Y.x * scale;
  m[o + 5] = Y.y * scale;
  m[o + 6] = Y.z * scale;
  m[o + 7] = 0;
  m[o + 8] = F.x * scale;
  m[o + 9] = F.y * scale;
  m[o + 10] = F.z * scale;
  m[o + 11] = 0;
  m[o + 12] = P.x;
  m[o + 13] = P.y;
  m[o + 14] = P.z;
  m[o + 15] = 1;
}

const TAU = 2 * Math.PI;
const wrapBeat = (b: number) => ((b % TAU) + TAU) % TAU;

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, count: number, name: string) {
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // They move all over the park every frame: cheaper to draw them all than to keep their bounds.
  mesh.frustumCulled = false;
  return mesh;
}

function perInstance(geo: THREE.BufferGeometry, name: string, count: number, size: number, dynamic = true) {
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
  if (dynamic) attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute(name, attr);
  return attr;
}

export function makeLife(ctx: HabitatContext): HabitatModule {
  const group = new THREE.Group();
  group.name = 'habitat-life';
  const n = COUNTS[ctx.quality];

  const sky = skyField();
  const pond = pondField();
  const shore = pondShore();
  const ground = (u: number, v: number) => groundBelow(sky, u, v);
  let flock = makeFlock(n.swallows, 1, sky);
  let school = makeSchool(n.koi, n.ducks, 3, pond);
  const butterflies = makeButterflies(n.butterflies, 7);
  const dragonflies = makeDragonflies(n.dragonflies, 11, shore);
  const balloons = BALLOONS.slice(0, n.balloons);

  // Birds: the swallows first, then the buzzards.
  const birdGeo = birdGeometry();
  const birdMat = birdMaterial();
  const nBirds = n.swallows + BUZZARDS;
  const fly = perInstance(birdGeo, 'aLifeFly', nBirds, 4);
  const birds = instanced(birdGeo, birdMat, nBirds, 'life-birds');

  // Koi.
  const koiGeo = koiGeometry();
  const koiMat = koiMaterial();
  const swim = perInstance(koiGeo, 'aLifeSwim', n.koi, 4);
  const look = perInstance(koiGeo, 'aLifeKoi', n.koi, 4, false);
  const koi = instanced(koiGeo, koiMat, n.koi, 'life-koi');
  koi.receiveShadow = true;
  {
    const total = KOI_MIX.reduce((a, b) => a + b, 0);
    for (let i = 0; i < n.koi; i++) {
      // Deal the patterns out in proportion, then shuffle them by each fish's number.
      const at = ((i * 0.618034) % 1) * total;
      let pattern = 0;
      let acc = KOI_MIX[0];
      while (acc <= at && pattern < KOI_MIX.length - 1) acc += KOI_MIX[++pattern];
      look.setXYZW(i, pattern, school.fish[i].seed * 0.137, 0, 0);
    }
  }

  // Ducks: the first a hen, then her drake, then a lone drake.
  const duckGeo = duckGeometry();
  const duckMat = duckMaterial();
  const hen = perInstance(duckGeo, 'aLifeDuck', Math.max(1, n.ducks), 1, false);
  for (let i = 0; i < n.ducks; i++) hen.setX(i, i === 0 ? 1 : 0);
  const ducks = instanced(duckGeo, duckMat, Math.max(1, n.ducks), 'life-ducks');
  ducks.count = n.ducks;
  ducks.receiveShadow = true;

  // Insects: butterflies, then dragonflies.
  const atlas = typeof document !== 'undefined' ? wingAtlas() : null;
  const bugGeo = insectGeometry();
  const bugMat = insectMaterial(atlas);
  const nBugs = n.butterflies + n.dragonflies;
  const bug = perInstance(bugGeo, 'aLifeBug', nBugs, 4);
  const bugs = instanced(bugGeo, bugMat, nBugs, 'life-insects');
  bugs.receiveShadow = true;

  // Balloons.
  const balloonGeo = balloonGeometry();
  const balloonMat = balloonMaterial();
  const colourA = perInstance(balloonGeo, 'aLifeColourA', balloons.length, 3, false);
  const colourB = perInstance(balloonGeo, 'aLifeColourB', balloons.length, 3, false);
  const scheme = perInstance(balloonGeo, 'aLifeScheme', balloons.length, 1, false);
  const c = new THREE.Color();
  balloons.forEach((b, i) => {
    const [a, bb] = BALLOON_SCHEMES[b.scheme % BALLOON_SCHEMES.length];
    c.set(a);
    colourA.setXYZ(i, c.r, c.g, c.b);
    c.set(bb);
    colourB.setXYZ(i, c.r, c.g, c.b);
    scheme.setX(i, b.scheme);
  });
  const lofts = instanced(balloonGeo, balloonMat, balloons.length, 'life-balloons');

  group.add(birds, koi, ducks, bugs, lofts);

  // The creatures' own clock: the park's, unless held or moved on for a look (see userData.lifeDev).
  const clock = { held: null as number | null, ahead: 0 };
  const pins = new Map<string, LifePin>();
  const bird: BirdPose = newPose();
  const bugAt: BugPose = newBugPose();
  const loft: BalloonPose = { u: 0, v: 0, h: 0, yaw: 0 };
  const deg = Math.PI / 180;

  /** A pinned creature's place, written over `pose`'s. */
  const pinned = (kind: LifeKind, i: number, pose: { u: number; v: number; h: number; heading: number; climb?: number; bank?: number }) => {
    const p = pins.size ? pins.get(`${kind}:${i}`) : undefined;
    if (!p) return;
    pose.u = p.u;
    pose.v = p.v;
    pose.h = p.h ?? groundAt(p.u, p.v) + (p.above ?? 0);
    if (p.heading !== undefined) pose.heading = p.heading * deg;
    if (p.climb !== undefined && pose.climb !== undefined) pose.climb = p.climb * deg;
    if (p.bank !== undefined && pose.bank !== undefined) pose.bank = p.bank * deg;
  };

  let shown = -1;
  const swimmer = { u: 0, v: 0, h: 0, heading: 0 };
  const lofted = { u: 0, v: 0, h: 0, heading: 0 };
  const update = (frame: HabitatFrame) => {
    const t = clock.held ?? frame.time + clock.ahead;
    if (t === shown && !pins.size) return;
    shown = t;

    // Swallows: run the flock up to now, and draw each a step behind, between its last two steps.
    if (t < flock.time - 1e-6) flock = makeFlock(n.swallows, 1, sky);
    if (t - flock.time > CATCH_UP_S) flock.time = t - CATCH_UP_S;
    flyUntil(flock, t);
    const alpha = Math.min(1, Math.max(0, (t - flock.time) * FLOCK_RATE));
    const bm = birds.instanceMatrix.array as Float32Array;
    const fa = fly.array as Float32Array;
    for (let i = 0; i < flock.birds.length; i++) {
      swallowPose(flock.birds[i], alpha, bird);
      pinned('swallow', i, bird);
      place(bm, i, bird.u, bird.v, bird.h, bird.heading, bird.climb, bird.bank, 1);
      fa[i * 4] = wrapBeat(bird.beat);
      fa[i * 4 + 1] = bird.flap;
      fa[i * 4 + 2] = 0;
      fa[i * 4 + 3] = Math.min(1, Math.max(0, -bird.climb * 2.5)) * (1 - bird.flap);
    }
    for (let k = 0; k < BUZZARDS; k++) {
      const i = n.swallows + k;
      buzzardAt(k, t, sky, bird);
      pinned('buzzard', k, bird);
      place(bm, i, bird.u, bird.v, bird.h, bird.heading, bird.climb, bird.bank, 1);
      fa[i * 4] = wrapBeat(bird.beat);
      fa[i * 4 + 1] = bird.flap;
      fa[i * 4 + 2] = 1;
      fa[i * 4 + 3] = 0;
    }
    birds.instanceMatrix.needsUpdate = true;
    fly.needsUpdate = true;

    // The pond.
    if (t < school.time - 1e-6) school = makeSchool(n.koi, n.ducks, 3, pond);
    if (t - school.time > CATCH_UP_S) school.time = t - CATCH_UP_S;
    swimUntil(school, t);
    const beta = Math.min(1, Math.max(0, (t - school.time) * SCHOOL_RATE));
    const km = koi.instanceMatrix.array as Float32Array;
    const dm = ducks.instanceMatrix.array as Float32Array;
    const sw = swim.array as Float32Array;
    let d = 0;
    for (let i = 0; i < school.fish.length; i++) {
      const f = school.fish[i];
      const w = f.was;
      swimmer.u = w.u + (f.u - w.u) * beta;
      swimmer.v = w.v + (f.v - w.v) * beta;
      swimmer.heading = w.heading + (f.heading - w.heading) * beta;
      if (f.kind === 'koi') {
        swimmer.h = PARK.waterH - (w.depth + (f.depth - w.depth) * beta);
        pinned('koi', i, swimmer);
        place(km, i, swimmer.u, swimmer.v, swimmer.h, swimmer.heading, 0, 0, f.size);
        sw[i * 4] = wrapBeat(f.beat);
        sw[i * 4 + 1] = f.sweep;
        sw[i * 4 + 2] = Math.max(-0.6, Math.min(0.6, f.turn * 0.55));
        sw[i * 4 + 3] = f.bed;
      } else {
        // Riding the water's small waves, nodding a little as it paddles.
        swimmer.h = PARK.waterH + 0.006 * Math.sin(t * 2.1 + f.seed);
        pinned('duck', d, swimmer);
        place(dm, d, swimmer.u, swimmer.v, swimmer.h, swimmer.heading, 0.025 * Math.sin(f.beat), 0.02 * Math.sin(t * 1.7 + f.seed), 1);
        d++;
      }
    }
    koi.instanceMatrix.needsUpdate = true;
    swim.needsUpdate = true;
    ducks.instanceMatrix.needsUpdate = true;

    // Insects.
    const im = bugs.instanceMatrix.array as Float32Array;
    const ba = bug.array as Float32Array;
    for (let i = 0; i < butterflies.length; i++) {
      butterflyAt(butterflies[i], t, ground, bugAt);
      pinned('butterfly', i, bugAt);
      place(im, i, bugAt.u, bugAt.v, bugAt.h, bugAt.heading, bugAt.climb, 0, 1);
      ba[i * 4] = wrapBeat(bugAt.beat);
      ba[i * 4 + 1] = bugAt.flap;
      ba[i * 4 + 2] = 0;
      ba[i * 4 + 3] = butterflies[i].species;
    }
    for (let k = 0; k < dragonflies.length; k++) {
      const i = n.butterflies + k;
      dragonflyAt(dragonflies[k], t, bugAt, shore);
      pinned('dragonfly', k, bugAt);
      place(im, i, bugAt.u, bugAt.v, bugAt.h, bugAt.heading, bugAt.climb, 0, 1);
      ba[i * 4] = wrapBeat(bugAt.beat);
      ba[i * 4 + 1] = 1;
      ba[i * 4 + 2] = 1;
      ba[i * 4 + 3] = DRAGONFLY_CELL + (dragonflies[k].species % 2);
    }
    bugs.instanceMatrix.needsUpdate = true;
    bug.needsUpdate = true;

    // Balloons, riding the park's wind.
    const lm = lofts.instanceMatrix.array as Float32Array;
    const wind = HAB.wind.value;
    for (let i = 0; i < balloons.length; i++) {
      balloonAt(balloons[i], t, wind.x, wind.y, loft);
      lofted.u = loft.u;
      lofted.v = loft.v;
      lofted.h = loft.h;
      lofted.heading = loft.yaw;
      pinned('balloon', i, lofted);
      place(lm, i, lofted.u, lofted.v, lofted.h, lofted.heading, 0, 0, 1);
    }
    lofts.instanceMatrix.needsUpdate = true;
  };

  if (process.env.NODE_ENV === 'development') {
    /** Run the flock and the school all the way to `t`: a look at a later moment sees what would really be there. */
    const settle = (t: number) => {
      if (t < flock.time - 1e-6) flock = makeFlock(n.swallows, 1, sky);
      if (t < school.time - 1e-6) school = makeSchool(n.koi, n.ducks, 3, pond);
      flyUntil(flock, t);
      swimUntil(school, t);
    };
    // For close looks while building the park (scripts/dev/habitat-shots.mjs, SHOT_EVAL): find this module with
    // window.__xno.habitat.run.habitat.modules.find((m) => m.name === 'life').object.userData.lifeDev
    group.userData.lifeDev = {
      /** Hold the creatures' clock at `t` seconds, or let it run again (null). */
      hold(t: number | null) {
        clock.held = t;
        if (t !== null) settle(t);
        return t;
      },
      /** Move the clock on by `seconds`. */
      skip(seconds: number) {
        settle(Math.max(shown, 0) + seconds);
        clock.ahead += seconds;
        return clock.ahead;
      },
      /** Hold creature `index` of a kind where it can be looked at (null lets it go). */
      pin(kind: LifeKind, index: number, at: LifePin | null) {
        if (at) pins.set(`${kind}:${index}`, at);
        else pins.delete(`${kind}:${index}`);
        return pins.size;
      },
      /** Where things are now. */
      where() {
        return {
          time: shown,
          swallows: flock.birds.slice(0, 4).map((b) => [b.u, b.v, b.h].map((x) => +x.toFixed(1))),
          koi: school.fish.slice(0, 6).map((f) => [f.u, f.v, f.depth].map((x) => +x.toFixed(2)))
        };
      }
    };
  }

  // A creature gone wrong must not stop the park: say so once, and leave them where they are.
  let broken = false;

  return {
    name: 'life',
    object: group,
    update(frame: HabitatFrame) {
      if (broken) return;
      try {
        update(frame);
      } catch (e) {
        broken = true;
        console.error('habitat: what lives there stopped', e);
      }
    },
    dispose() {
      for (const mesh of [birds, koi, ducks, bugs, lofts]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        mesh.dispose();
      }
      atlas?.dispose();
      delete group.userData.lifeDev;
    }
  };
}
