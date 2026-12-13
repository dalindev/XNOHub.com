import { seeded } from './noise';
import { BARK, LEAF, PlantMesh, addCard, addTube, v3, type Card, type TubeNode, type V3 } from './plants-build';
import { CLUMP_VARIANT, type TreeKind } from './plants-place';

// The park's trees, grown from a seed: a trunk and its limbs as tubes of wood,
// and the foliage as cards carrying sprays of leaves (./plants-build). Four
// kinds, each with the proportions of a real tree:
//
//   shade    Japanese zelkova: a clear bole, then a vase of rising limbs under a broad dome. 14 to 18 m
//   light    silver birch: one slender white leader, short rising branches, hanging twigs. 9 to 12 m
//   cherry   Yoshino cherry in flower: a short trunk and a low, wide umbrella. 5 to 7 m
//   pine     a garden pine, trained: a leaning, winding trunk with level pads of needles. 6 to 10 m
//
// Each is modelled at its own natural height and scaled a little when planted.
// Four versions are made of every tree: all its leaves and twigs for close
// by, half the cards (each larger) for the middle distance, a quarter for far,
// an eighth (and only the trunk and its main limbs) for the far side of the park.
//
// How many cards: enough that a line of sight through the crown crosses six
// to ten of them, lying every way, each a quarter to a third leaf. That is
// what makes a crown read as a mass with a little sky in it, not as cards.

export interface TreeModel {
  kind: TreeKind;
  /** Near, middle, far and furthest versions. */
  lods: PlantMesh[];
  /** As modelled (m): its height, the trunk's radius at chest height, and how far the crown reaches from the trunk. */
  height: number;
  trunkR: number;
  crownR: number;
}

interface Limb {
  nodes: TubeNode[];
  /** 0 the trunk, 1 a limb off it, and so on. */
  level: number;
  phase: number;
}

interface Skeleton {
  limbs: Limb[];
  cards: Card[];
  bark: number;
  height: number;
  trunkR: number;
}

interface Grow {
  from: V3;
  dir: V3;
  length: number;
  r0: number;
  r1: number;
  steps: number;
  /** How much its line wanders, as a sideways push per step. */
  wander: number;
  /** A push on its direction over its whole length, which may change along it (t from 0 to 1). */
  pull?: (t: number) => V3;
  level: number;
  phase: number;
  /** Its sway as a branch at its foot and at its tip (m per m/s). */
  flex0: number;
  flex1: number;
  /** The whole tree's sway at height y (m per m/s). */
  sway: (y: number) => number;
  /** Thins evenly (1) or keeps its thickness and thins late (less than 1). */
  taper?: number;
}

const UP: V3 = [0, 1, 0];
const rad = (deg: number) => (deg * Math.PI) / 180;

function growLimb(rand: () => number, g: Grow): Limb {
  const nodes: TubeNode[] = [];
  let p = g.from;
  let d = v3.norm(g.dir);
  const step = g.length / g.steps;
  for (let i = 0; i <= g.steps; i++) {
    const t = i / g.steps;
    const r = g.r0 + (g.r1 - g.r0) * Math.pow(t, g.taper ?? 1);
    nodes.push({ p, r, along: i * step, sway: g.sway(p[1]), flex: g.flex0 + (g.flex1 - g.flex0) * t });
    if (i === g.steps) break;
    const pull = g.pull ? g.pull(t) : ([0, 0, 0] as V3);
    d = v3.norm([
      d[0] + (rand() - 0.5) * 2 * g.wander + pull[0] / g.steps,
      d[1] + (rand() - 0.5) * 2 * g.wander + pull[1] / g.steps,
      d[2] + (rand() - 0.5) * 2 * g.wander + pull[2] / g.steps
    ]);
    p = v3.add(p, d, step);
  }
  return { nodes, level: g.level, phase: g.phase };
}

/** A limb at t (0 its foot, 1 its tip): the point, the way it runs, its radius and its sway. */
function along(limb: Limb, t: number) {
  const n = limb.nodes;
  const f = Math.max(0, Math.min(1, t)) * (n.length - 1);
  const i = Math.min(n.length - 2, Math.floor(f));
  const k = f - i;
  const a = n[i];
  const b = n[i + 1];
  return {
    p: v3.lerp(a.p, b.p, k),
    d: v3.norm(v3.sub(b.p, a.p)),
    r: a.r + (b.r - a.r) * k,
    flex: a.flex + (b.flex - a.flex) * k,
    sway: a.sway + (b.sway - a.sway) * k
  };
}

/** A direction `angle` off `axis`, rolled about it by `roll` from the side nearest `towards`. */
function offAxis(axis: V3, towards: V3, angle: number, roll: number): V3 {
  let side = v3.sub(towards, v3.scale(axis, v3.dot(towards, axis)));
  side = v3.len(side) < 1e-4 ? v3.square(axis) : v3.norm(side);
  side = v3.turn(side, axis, roll);
  return v3.norm(v3.add(v3.scale(axis, Math.cos(angle)), side, Math.sin(angle)));
}

/** Away from the trunk's line, level. */
function outward(p: V3): V3 {
  const l = Math.hypot(p[0], p[2]);
  return l > 1e-4 ? [p[0] / l, 0, p[2] / l] : [1, 0, 0];
}

const jitter = (rand: () => number, amount: number): V3 => [(rand() - 0.5) * 2 * amount, (rand() - 0.5) * 2 * amount, (rand() - 0.5) * 2 * amount];

/** The swelling of a trunk where it meets the ground. */
function flare(trunk: Limb, by: number, over: number) {
  for (const n of trunk.nodes) n.r *= 1 + by * Math.exp(-Math.max(0, n.p[1]) / over);
}

interface Spray {
  at: V3;
  /** The way the twig it is on runs. */
  twig: V3;
  sway: number;
  flex: number;
  phase: number;
}

/**
 * A spray of leaves on a twig, as a card. `lie` is how the card is laid:
 * 0 flat with its face to the sky, 1 on edge with its face out of the crown;
 * `droop` pulls its far end down (1 hangs it straight).
 */
function sprayCard(rand: () => number, s: Spray, centre: V3, o: { size: number; aspect: number; tiles: readonly number[]; lie: number; droop: number; flutter: number; leaf: number; fold?: number }): Card {
  const out = v3.norm(v3.sub(s.at, centre));
  const normal = v3.norm(v3.add(v3.add(v3.scale(UP, 1 - o.lie), out, o.lie), jitter(rand, 0.45)));
  const want = v3.norm(v3.add(v3.add(v3.add(s.twig, out, 0.35), [0, -o.droop * 2.2, 0]), jitter(rand, 0.3)));
  let dir = v3.sub(want, v3.scale(normal, v3.dot(want, normal)));
  dir = v3.len(dir) < 0.05 ? v3.square(normal) : v3.norm(dir);
  const size = o.size * (0.82 + rand() * 0.36);
  return {
    at: s.at,
    dir,
    side: v3.cross(dir, normal),
    length: size,
    width: size * o.aspect,
    tile: o.tiles[Math.floor(rand() * o.tiles.length)],
    normal,
    sway: s.sway,
    flex: s.flex,
    flutter: o.flutter,
    phase: (s.phase + rand() * 0.06) % 1,
    leaf: o.leaf,
    open: 1,
    hue: (rand() - 0.5) * 0.9,
    flip: rand() < 0.5,
    fold: (o.fold ?? 0) * (0.7 + rand() * 0.6)
  };
}

/** Light a crown as one rounded mass: each card's normal leans to the crown's own, and cards deep inside are shaded. */
function roundCrown(cards: Card[], own = 0.42) {
  if (!cards.length) return;
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const c of cards) {
    for (let k = 0; k < 3; k++) {
      const m = c.at[k] + c.dir[k] * c.length * 0.5;
      lo[k] = Math.min(lo[k], m);
      hi[k] = Math.max(hi[k], m);
    }
  }
  const centre: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const radii: V3 = [(hi[0] - lo[0]) / 2 + 0.3, (hi[1] - lo[1]) / 2 + 0.3, (hi[2] - lo[2]) / 2 + 0.3];
  for (const c of cards) {
    const m = v3.add(c.at, c.dir, c.length * 0.5);
    const q: V3 = [(m[0] - centre[0]) / radii[0], (m[1] - centre[1]) / radii[1], (m[2] - centre[2]) / radii[2]];
    const depth = Math.min(1, v3.len(q));
    const crown = v3.norm([q[0] / radii[0], q[1] / radii[1], q[2] / radii[2]]);
    const facing = v3.dot(c.normal, crown) >= 0 ? c.normal : v3.scale(c.normal, -1);
    c.normal = v3.norm(v3.add(v3.scale(crown, 1 - own), facing, own));
    // Deep in the crown and under it, less of the sky is seen.
    const inside = Math.max(0, Math.min(1, (depth - 0.25) / 0.65));
    const under = Math.max(0, Math.min(1, (q[1] + 1.1) / 1.2));
    c.open = (0.3 + 0.7 * inside * inside * (3 - 2 * inside)) * (0.72 + 0.28 * under);
  }
}

function shuffle<T>(list: T[], rand: () => number) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// The pictures of the atlas (./plants-atlas): two of each tree's sprays.
const TILE = { zelkova: [0, 1], birch: [2, 3], cherry: [4, 5], pine: [6, 7] } as const;

/** Japanese zelkova, 15 to 17.5 m: a clear bole of 3 to 4 m, five or six limbs rising in a vase, a dome 13 m across. */
function growShade(seed: number): Skeleton {
  const rand = seeded(seed);
  const height = 15 + rand() * 2.5;
  const forkY = 3 + rand() * 0.9;
  const trunkR = 0.31 + rand() * 0.06;
  const sway = (y: number) => 0.022 * (Math.max(0, y) / height) ** 2;
  const limbs: Limb[] = [];
  const sprays: Spray[] = [];

  const lean = jitter(rand, 0.03);
  const trunk = growLimb(rand, { from: [0, -0.6, 0], dir: [lean[0], 1, lean[2]], length: forkY + 0.9, r0: trunkR * 1.04, r1: trunkR * 0.86, steps: 6, wander: 0.012, level: 0, phase: rand(), flex0: 0, flex1: 0, sway });
  flare(trunk, 0.55, 0.38);
  limbs.push(trunk);

  const count = 5 + (rand() < 0.55 ? 1 : 0);
  const turn = rand() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    // The last is the leader, nearly upright; the rest lean out, the lowest furthest.
    const leader = i === count - 1;
    const az = turn + (i / (count - 1)) * Math.PI * 2 + (rand() - 0.5) * 0.5;
    const tilt = leader ? rad(5 + rand() * 9) : rad(25 + rand() * 13);
    const foot = along(trunk, leader ? 1 : 0.78 + rand() * 0.2);
    const dir: V3 = [Math.sin(tilt) * Math.cos(az), Math.cos(tilt), Math.sin(tilt) * Math.sin(az)];
    const length = (height - foot.p[1]) * (leader ? 0.86 : 0.8 + rand() * 0.12);
    const out: V3 = [Math.cos(az), 0, Math.sin(az)];
    const phase = rand();
    const scaffold = growLimb(rand, {
      from: v3.add(foot.p, dir, -foot.r * 0.6),
      dir,
      length,
      r0: foot.r * (leader ? 0.6 : 0.5 + rand() * 0.08),
      r1: 0.028,
      steps: 7,
      wander: 0.05,
      // Up at first, then arching out over the lawn.
      pull: (t) => v3.scale(out, leader ? 0.1 : 0.2 + 0.55 * t),
      level: 1,
      phase,
      flex0: 0,
      flex1: 0.011,
      sway,
      taper: 0.8
    });
    limbs.push(scaffold);

    const seconds = leader ? 5 : 6;
    for (let j = 0; j < seconds; j++) {
      const t = 0.26 + ((j + rand() * 0.6) / seconds) * 0.7;
      const at = along(scaffold, t);
      const roll = rad([78, -78, 28, -28, 130, -130][j % 6] + (rand() - 0.5) * 36);
      const sdir = offAxis(at.d, outward(at.p), rad(40 + rand() * 16), roll);
      const slen = length * (0.5 - 0.24 * t) * (0.85 + rand() * 0.3);
      const sout = outward(v3.add(at.p, sdir, slen));
      const second = growLimb(rand, {
        from: at.p,
        dir: sdir,
        length: slen,
        r0: Math.max(0.02, at.r * 0.52),
        r1: 0.012,
        steps: 4,
        wander: 0.09,
        pull: () => [sout[0] * 0.3, 0.22, sout[2] * 0.3],
        level: 2,
        phase,
        flex0: at.flex,
        flex1: at.flex + 0.012,
        sway
      });
      limbs.push(second);
      twigs(second, 3 + (rand() < 0.5 ? 1 : 0), 0.28);
      // Boughs on the limb itself, inside the shell the twigs make: the crown has a heart.
      for (const f of [0.35, 0.7]) {
        const q = along(second, f + (rand() - 0.5) * 0.2);
        sprays.push({ at: q.p, twig: q.d, sway: q.sway, flex: q.flex, phase });
      }
    }
    // The limb's own far end carries twigs too.
    twigs(scaffold, 4, 0.62);
  }

  function twigs(parent: Limb, n: number, from: number) {
    for (let k = 0; k <= n; k++) {
      const tip = k === n;
      const t = tip ? 1 : from + ((k + rand() * 0.7) / n) * (0.97 - from);
      const at = along(parent, t);
      const dir = tip ? at.d : offAxis(at.d, UP, rad(32 + rand() * 22), rad((k % 2 ? 90 : -90) + (rand() - 0.5) * 70));
      const out = outward(at.p);
      const twig = growLimb(rand, {
        from: at.p,
        dir,
        length: 0.8 + rand() * 0.8,
        r0: Math.min(at.r * 0.7, 0.016),
        r1: 0.006,
        steps: 1,
        wander: 0.1,
        pull: () => [out[0] * 0.25, -0.18, out[2] * 0.25],
        level: 3,
        phase: parent.phase,
        flex0: at.flex,
        flex1: at.flex + 0.012,
        sway
      });
      limbs.push(twig);
      for (const f of [0.4, 1]) {
        const q = along(twig, f);
        sprays.push({ at: q.p, twig: q.d, sway: q.sway, flex: q.flex, phase: parent.phase });
      }
    }
  }

  const centre: V3 = [0, forkY + (height - forkY) * 0.55, 0];
  const cards: Card[] = [];
  for (const s of sprays) {
    // Boughs 1.7 m long, lying every way between flat to the sky and on edge facing out, so the crown is as full from below as from the side.
    cards.push(sprayCard(rand, s, centre, { size: 1.7, aspect: 1, tiles: TILE.zelkova, lie: rand(), droop: 0.1, flutter: 0.006, leaf: LEAF.green, fold: 0.38 }));
    if (rand() < 0.45) cards.push(sprayCard(rand, s, centre, { size: 1.55, aspect: 1, tiles: TILE.zelkova, lie: rand(), droop: 0.25, flutter: 0.006, leaf: LEAF.green, fold: 0.38 }));
  }
  roundCrown(cards);
  return { limbs, cards: shuffle(cards, rand), bark: BARK.zelkova, height, trunkR };
}

/** Silver birch, 9.5 to 12 m: a white leader 25 cm through, branches rising at half a right angle, twigs hanging. `stems` of them from one root. */
function growLight(seed: number, stems = 1): Skeleton {
  const rand = seeded(seed);
  const limbs: Limb[] = [];
  const cards: Card[] = [];
  let tallest = 0;
  let thickest = 0;
  const turn = rand() * Math.PI * 2;
  for (let s = 0; s < stems; s++) {
    const height = (9.5 + rand() * 2.5) * (stems > 1 ? 0.86 + rand() * 0.14 : 1);
    const trunkR = (0.115 + rand() * 0.03) * (stems > 1 ? 0.82 : 1);
    tallest = Math.max(tallest, height);
    thickest = Math.max(thickest, trunkR);
    const sway = (y: number) => 0.034 * (Math.max(0, y) / height) ** 2;
    // Stems of a clump lean apart from the root.
    const az = turn + (s / stems) * Math.PI * 2;
    const apart = stems > 1 ? rad(7 + rand() * 6) : rad(rand() * 3);
    const dir: V3 = [Math.sin(apart) * Math.cos(az), Math.cos(apart), Math.sin(apart) * Math.sin(az)];
    const from: V3 = stems > 1 ? [Math.cos(az) * 0.16, -0.5, Math.sin(az) * 0.16] : [0, -0.5, 0];
    const trunk = growLimb(rand, { from, dir, length: height + 0.5, r0: trunkR * 1.05, r1: 0.012, steps: 11, wander: 0.022, pull: () => [0, 0.35, 0], level: 0, phase: rand(), flex0: 0, flex1: 0.01, sway });
    flare(trunk, 0.4, 0.3);
    limbs.push(trunk);

    const top = trunk.nodes[trunk.nodes.length - 1].p;
    const centre: V3 = [top[0] * 0.6, height * 0.6, top[2] * 0.6];
    const own: Card[] = [];
    const branches = stems > 1 ? 17 : 24;
    for (let i = 0; i < branches; i++) {
      // From a fifth of the way up to just under the top, round and round the stem.
      const f = (i + rand() * 0.8) / branches;
      const at = along(trunk, 0.2 + f * 0.77);
      const round = turn + i * 2.39996 + (rand() - 0.5) * 0.5;
      const tilt = rad(64 - 34 * f + (rand() - 0.5) * 14);
      const bdir: V3 = [Math.sin(tilt) * Math.cos(round), Math.cos(tilt), Math.sin(tilt) * Math.sin(round)];
      // Longest a third of the way up the crown, short at the top.
      const reach = Math.max(0.55, 2.7 * (1 - ((f - 0.3) / 0.75) ** 2)) * (0.8 + rand() * 0.4) * (stems > 1 ? 0.85 : 1);
      const phase = rand();
      const branch = growLimb(rand, {
        from: at.p,
        dir: bdir,
        length: reach,
        r0: Math.min(0.042, Math.max(0.012, at.r * 0.4)),
        r1: 0.005,
        steps: 4,
        wander: 0.07,
        // Rising, then bowed over by its own hanging twigs.
        pull: (t) => [0, t < 0.45 ? 0.3 : -1.1, 0],
        level: 1,
        phase,
        flex0: at.flex,
        flex1: at.flex + 0.03,
        sway
      });
      limbs.push(branch);
      const places = Math.max(2, Math.round(reach / 0.45));
      for (let k = 0; k < places; k++) {
        const q = along(branch, 0.3 + (0.7 * (k + rand() * 0.5)) / places);
        const spray: Spray = { at: q.p, twig: q.d, sway: q.sway, flex: q.flex, phase };
        // Curtains of leaves hanging from the branch, facing any way round.
        own.push(hanging(spray, centre));
        if (rand() < 0.6) own.push(hanging(spray, centre));
      }
    }
    // The leader's own tip.
    for (let k = 0; k < 5; k++) {
      const q = along(trunk, 0.9 + 0.1 * rand());
      own.push(sprayCard(rand, { at: q.p, twig: q.d, sway: q.sway, flex: 0.02, phase: trunk.phase }, centre, { size: 0.9, aspect: 1, tiles: TILE.birch, lie: 1, droop: 0, flutter: 0.011, leaf: LEAF.green, fold: 0.3 }));
    }
    roundCrown(own, 0.5);
    cards.push(...own);
  }

  function hanging(s: Spray, centre: V3): Card {
    const card = sprayCard(rand, s, centre, { size: 1.2, aspect: 1, tiles: TILE.birch, lie: 1, droop: 1, flutter: 0.011, leaf: LEAF.green, fold: rand() < 0.5 ? 0.4 : -0.4 });
    // On edge, but turned any way about the plumb line: a curtain, not a shell.
    const spin = rand() * Math.PI * 2;
    card.normal = v3.turn(card.normal, UP, spin);
    card.dir = v3.norm([card.dir[0] * 0.35, -1, card.dir[2] * 0.35]);
    card.normal = v3.norm(v3.sub(card.normal, v3.scale(card.dir, v3.dot(card.normal, card.dir))));
    card.side = v3.cross(card.dir, card.normal);
    return card;
  }

  return { limbs, cards: shuffle(cards, rand), bark: BARK.birch, height: tallest, trunkR: thickest };
}

/** Yoshino cherry in flower, 5.5 to 7 m: a trunk forking under 2 m, a flat-topped crown wider than it is tall. */
function growCherry(seed: number): Skeleton {
  const rand = seeded(seed);
  const height = 5.5 + rand() * 1.5;
  const forkY = 1.35 + rand() * 0.45;
  const trunkR = 0.17 + rand() * 0.05;
  const sway = (y: number) => 0.01 * (Math.max(0, y) / height) ** 2;
  const limbs: Limb[] = [];
  const sprays: Spray[] = [];

  const lean = jitter(rand, 0.1);
  const trunk = growLimb(rand, { from: [0, -0.5, 0], dir: [lean[0], 1, lean[2]], length: forkY + 0.6, r0: trunkR * 1.05, r1: trunkR * 0.9, steps: 5, wander: 0.03, level: 0, phase: rand(), flex0: 0, flex1: 0, sway });
  flare(trunk, 0.5, 0.25);
  limbs.push(trunk);

  const count = 4 + (rand() < 0.5 ? 1 : 0);
  const turn = rand() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const az = turn + (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.6;
    const tilt = rad(46 + rand() * 18);
    const foot = along(trunk, 0.72 + rand() * 0.28);
    const dir: V3 = [Math.sin(tilt) * Math.cos(az), Math.cos(tilt), Math.sin(tilt) * Math.sin(az)];
    const length = (height - forkY) * (1.02 + rand() * 0.22);
    const phase = rand();
    const scaffold = growLimb(rand, {
      from: v3.add(foot.p, dir, -foot.r * 0.5),
      dir,
      length,
      r0: foot.r * (0.5 + rand() * 0.1),
      r1: 0.018,
      steps: 6,
      wander: 0.08,
      // Spreading first, then rising to carry the flat top.
      pull: (t) => [0, 0.5 - 0.35 * t, 0],
      level: 1,
      phase,
      flex0: 0,
      flex1: 0.008,
      sway,
      taper: 0.85
    });
    limbs.push(scaffold);
    blossom(scaffold, 0.4, 6);

    for (let j = 0; j < 5; j++) {
      const t = 0.28 + ((j + rand() * 0.6) / 5) * 0.68;
      const at = along(scaffold, t);
      const sdir = offAxis(at.d, UP, rad(36 + rand() * 20), rad([70, -70, 15, -110, 110][j] + (rand() - 0.5) * 40));
      const second = growLimb(rand, {
        from: at.p,
        dir: sdir,
        length: length * (0.56 - 0.3 * t) * (0.8 + rand() * 0.4),
        r0: Math.max(0.014, at.r * 0.55),
        r1: 0.008,
        steps: 3,
        wander: 0.1,
        pull: () => [0, 0.25, 0],
        level: 2,
        phase,
        flex0: at.flex,
        flex1: at.flex + 0.012,
        sway
      });
      limbs.push(second);
      blossom(second, 0.12, 5);
      for (let k = 0; k < 2; k++) {
        const q = along(second, 0.35 + k * 0.35 + rand() * 0.2);
        const twig = growLimb(rand, {
          from: q.p,
          dir: offAxis(q.d, UP, rad(35 + rand() * 25), rad((k ? 95 : -95) + (rand() - 0.5) * 60)),
          length: 0.7 + rand() * 0.6,
          r0: Math.min(0.012, q.r * 0.7),
          r1: 0.004,
          steps: 2,
          wander: 0.1,
          level: 3,
          phase,
          flex0: q.flex,
          flex1: q.flex + 0.01,
          sway
        });
        limbs.push(twig);
        blossom(twig, 0.25, 3);
      }
    }
  }

  function blossom(limb: Limb, from: number, n: number) {
    for (let k = 0; k < n; k++) {
      const q = along(limb, from + ((k + 0.5 + (rand() - 0.5) * 0.6) / n) * (1 - from));
      sprays.push({ at: q.p, twig: q.d, sway: q.sway, flex: q.flex, phase: limb.phase });
    }
  }

  const centre: V3 = [0, forkY + (height - forkY) * 0.45, 0];
  const cards: Card[] = [];
  for (const s of sprays) {
    // Flowers stand all round the wood, in sprays 0.6 to 0.75 m long facing every way: a cloud of lace, not of sheets.
    cards.push(sprayCard(rand, s, centre, { size: 0.8, aspect: 1, tiles: TILE.cherry, lie: rand(), droop: 0.05, flutter: 0.004, leaf: LEAF.petal, fold: 0.32 }));
    if (rand() < 0.85) cards.push(sprayCard(rand, s, centre, { size: 0.74, aspect: 1, tiles: TILE.cherry, lie: rand(), droop: 0.15, flutter: 0.004, leaf: LEAF.petal, fold: 0.32 }));
    if (rand() < 0.4) cards.push(sprayCard(rand, s, centre, { size: 0.66, aspect: 1, tiles: TILE.cherry, lie: rand(), droop: 0.3, flutter: 0.004, leaf: LEAF.petal, fold: 0.32 }));
  }
  roundCrown(cards, 0.5);
  // Petals are not shaded by their neighbours as leaves are: light goes on through them.
  for (const c of cards) c.open = 0.55 + 0.45 * c.open;
  return { limbs, cards: shuffle(cards, rand), bark: BARK.cherry, height, trunkR };
}

/** A garden pine, 6.5 to 9.5 m, trained as they are in Japan: the trunk leans and winds, and each level branch ends in a flat pad of needles. */
function growPine(seed: number): Skeleton {
  const rand = seeded(seed);
  const height = 6.5 + rand() * 3;
  const trunkR = 0.16 + rand() * 0.05;
  const sway = (y: number) => 0.011 * (Math.max(0, y) / height) ** 2;
  const limbs: Limb[] = [];
  const cards: Card[] = [];

  // The trunk sets off leaning one way and is brought back the other: an S.
  const leanAz = rand() * Math.PI * 2;
  const lean = rad(14 + rand() * 12);
  const way: V3 = [Math.cos(leanAz), 0, Math.sin(leanAz)];
  const trunk = growLimb(rand, {
    from: [0, -0.6, 0],
    dir: [Math.sin(lean) * way[0], Math.cos(lean), Math.sin(lean) * way[2]],
    length: (height + 0.6) * 1.08,
    r0: trunkR * 1.05,
    r1: 0.035,
    steps: 11,
    wander: 0.045,
    pull: (t) => v3.add(v3.scale(way, t < 0.4 ? -1.5 : t < 0.75 ? 1.1 : -0.4), [0, 0.5, 0]),
    level: 0,
    phase: rand(),
    flex0: 0,
    flex1: 0.004,
    sway,
    taper: 0.9
  });
  flare(trunk, 0.45, 0.3);
  limbs.push(trunk);

  const pad = (at: V3, radius: number, s: { sway: number; flex: number; phase: number }) => {
    const thick = radius * 0.3;
    const n = Math.max(6, Math.round(15 * radius * radius));
    for (let i = 0; i < n; i++) {
      // Sprays radiate from the middle of the pad; those at the rim tip outwards, so the pad has an edge from the side.
      const ang = rand() * Math.PI * 2;
      const far = Math.sqrt(rand());
      const out: V3 = [Math.cos(ang), 0, Math.sin(ang)];
      const size = 0.62 + rand() * 0.2;
      const foot = v3.add(v3.add(at, out, Math.max(0, far * radius - size * 0.55)), [0, (rand() - 0.35) * thick, 0]);
      const tip = rad(8 + 50 * far * far + rand() * 14);
      const normal = v3.norm([out[0] * Math.sin(tip), Math.cos(tip), out[2] * Math.sin(tip)]);
      let dir = v3.norm(v3.add(out, jitter(rand, 0.35)));
      dir = v3.norm(v3.sub(dir, v3.scale(normal, v3.dot(dir, normal))));
      cards.push({
        at: foot,
        dir,
        side: v3.cross(dir, normal),
        length: size,
        width: size,
        tile: TILE.pine[Math.floor(rand() * 2)],
        // Lit as a low dome.
        normal: v3.norm([out[0] * far * 0.75, 0.8, out[2] * far * 0.75]),
        sway: s.sway,
        flex: s.flex,
        flutter: 0.003,
        phase: s.phase,
        leaf: LEAF.needle,
        open: 0.62 + 0.38 * far,
        hue: (rand() - 0.5) * 0.8,
        flip: rand() < 0.5
      });
    }
    // Candles standing in the pad, so it is not a sheet seen edge on.
    for (let i = 0; i < Math.max(2, Math.round(n / 4)); i++) {
      const ang = rand() * Math.PI * 2;
      const far = Math.sqrt(rand()) * 0.75;
      const face: V3 = [Math.cos(ang + 1.3), 0.15, Math.sin(ang + 1.3)];
      const dir = v3.norm([Math.cos(ang) * 0.35, 1, Math.sin(ang) * 0.35]);
      const normal = v3.norm(v3.sub(face, v3.scale(dir, v3.dot(face, dir))));
      const size = 0.5 + rand() * 0.16;
      cards.push({
        at: v3.add(v3.add(at, [Math.cos(ang), 0, Math.sin(ang)], far * radius), [0, -thick * 0.6, 0]),
        dir,
        side: v3.cross(dir, normal),
        length: size,
        width: size,
        tile: TILE.pine[Math.floor(rand() * 2)],
        normal: v3.norm([Math.cos(ang) * far * 0.6, 0.85, Math.sin(ang) * far * 0.6]),
        sway: s.sway,
        flex: s.flex,
        flutter: 0.003,
        phase: s.phase,
        leaf: LEAF.needle,
        open: 0.7,
        hue: (rand() - 0.5) * 0.8,
        flip: rand() < 0.5
      });
    }
  };

  const branches = 8 + Math.floor(rand() * 3);
  const turn = rand() * Math.PI * 2;
  for (let i = 0; i < branches; i++) {
    const f = (i + rand() * 0.5) / branches;
    const at = along(trunk, 0.3 + f * 0.62);
    const round = turn + i * 2.39996 + (rand() - 0.5) * 0.7;
    const tilt = rad(96 - 16 * f + (rand() - 0.5) * 10);
    const dir: V3 = [Math.sin(tilt) * Math.cos(round), Math.cos(tilt), Math.sin(tilt) * Math.sin(round)];
    const reach = (3.1 - 1.9 * f) * (0.8 + rand() * 0.4) * (height / 8);
    const phase = rand();
    const branch = growLimb(rand, {
      from: at.p,
      dir,
      length: reach,
      r0: Math.min(0.06, Math.max(0.02, at.r * 0.42)),
      r1: 0.016,
      steps: 4,
      wander: 0.11,
      // Level, with the tip turned up to the light.
      pull: (t) => [0, t > 0.5 ? 0.5 : 0, 0],
      level: 1,
      phase,
      flex0: at.flex,
      flex1: at.flex + 0.01,
      sway
    });
    limbs.push(branch);
    const end = along(branch, 1);
    pad(v3.add(end.p, [0, 0.12, 0]), 0.5 + reach * 0.27, { sway: end.sway, flex: end.flex, phase });
    for (let k = 0; k < 2; k++) {
      if (reach < 1.4 && k) break;
      const q = along(branch, 0.42 + k * 0.3 + rand() * 0.1);
      const side = growLimb(rand, {
        from: q.p,
        // Splayed in the branch's own level plane.
        dir: offAxis(q.d, UP, rad(48 + rand() * 20), rad((k ? 90 : -90) + (rand() - 0.5) * 30)),
        length: reach * (0.34 + rand() * 0.14),
        r0: Math.min(0.03, q.r * 0.6),
        r1: 0.012,
        steps: 2,
        wander: 0.1,
        pull: () => [0, 0.3, 0],
        level: 2,
        phase,
        flex0: q.flex,
        flex1: q.flex + 0.008,
        sway
      });
      limbs.push(side);
      const tip = along(side, 1);
      pad(v3.add(tip.p, [0, 0.1, 0]), 0.42 + reach * 0.15, { sway: tip.sway, flex: tip.flex, phase });
    }
  }
  // The crown: one broad pad over the top of the trunk.
  const top = along(trunk, 1);
  pad(v3.add(top.p, [0, 0.05, 0]), 1.05 + rand() * 0.3, { sway: top.sway, flex: 0.006, phase: trunk.phase });

  let tallest = 0;
  for (const c of cards) tallest = Math.max(tallest, c.at[1] + c.dir[1] * c.length);
  return { limbs, cards: shuffle(cards, rand), bark: BARK.pine, height: tallest, trunkR };
}

/** Every `keep`-th node of a limb, with its ends. */
function thinned(nodes: TubeNode[], keep: number) {
  if (keep <= 1) return nodes;
  return nodes.filter((_, i) => i % keep === 0 || i === nodes.length - 1);
}

/** Faces round a limb of this radius, for the near, middle and far versions. */
function sidesFor(r: number, lod: number) {
  if (lod === 0) return r > 0.2 ? 10 : r > 0.07 ? 7 : r > 0.025 ? 5 : 3;
  if (lod === 1) return r > 0.2 ? 7 : r > 0.07 ? 5 : 3;
  if (lod === 2) return r > 0.2 ? 5 : 3;
  return 3;
}

function meshOf(sk: Skeleton, lod: number) {
  const mesh = new PlantMesh(4096, 8192);
  // Far off, the twigs are thinner than a pixel and the leaves' own pictures carry them.
  const deepest = [3, 2, 1, 1][lod];
  for (const limb of sk.limbs) {
    if (limb.level > deepest) continue;
    const nodes = thinned(limb.nodes, [1, 2, 2, 3][lod]);
    addTube(mesh, nodes, sidesFor(limb.nodes[0].r, lod), sk.bark, limb.phase, limb.level === 0 ? 1 : 0.8);
  }
  // The same cards in the same order: the middle version is every other one, each a third larger, and so on. Far off they are flat.
  const every = 1 << lod;
  const grow = [1, 1.36, 1.9, 2.6][lod];
  for (let i = 0; i < sk.cards.length; i += every) addCard(mesh, sk.cards[i], grow, lod >= 2);
  return mesh;
}

const grown = new Map<string, TreeModel>();

/** One of the park's trees, by kind and number. Grown once and kept. */
export function growTree(kind: TreeKind, variant: number): TreeModel {
  const key = `${kind}:${variant}`;
  const had = grown.get(key);
  if (had) return had;
  const seed = 1009 * (variant + 1) + { shade: 11, light: 23, cherry: 37, pine: 53 }[kind];
  // One birch is a clump of three stems.
  const sk = kind === 'shade' ? growShade(seed) : kind === 'light' ? growLight(seed, variant === CLUMP_VARIANT ? 3 : 1) : kind === 'cherry' ? growCherry(seed) : growPine(seed);
  // Measured, not hoped for: the top of the highest spray, and the furthest reach of any from the trunk's line.
  let crownR = 0;
  let height = 0;
  for (const c of sk.cards) {
    crownR = Math.max(crownR, Math.hypot(c.at[0] + c.dir[0] * c.length, c.at[2] + c.dir[2] * c.length));
    height = Math.max(height, c.at[1], c.at[1] + c.dir[1] * c.length);
  }
  const model: TreeModel = { kind, lods: [meshOf(sk, 0), meshOf(sk, 1), meshOf(sk, 2), meshOf(sk, 3)], height, trunkR: sk.trunkR, crownR };
  grown.set(key, model);
  return model;
}
