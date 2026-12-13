import { cellRandom, fbm2, seeded } from './noise';
import { PARK, PATHS, inStream, insideOutline, insideWater, pathAt, rockAt, terrainAt } from './park';
import type { Blocker } from './walker';

// Where things grow. The park is planted as a landscape garden is: avenues of
// big shade trees down the east and west walks, birch groves framing an open
// lawn, a belt of mixed trees round the back and sides, cherries on the pond
// loop, pines on the rock's ledges and at the water's edge, and below all of
// it hedges, shrubs, flower drifts, reeds and ferns.
//
// Nothing here draws: these are the rules of place and the plan made from
// them, as plain numbers in the park's unrolled coordinates (./park), the
// same on every machine. ./plants turns the plan into trees.

export type TreeKind = 'shade' | 'light' | 'cherry' | 'pine';

/** How many different trees of each kind are grown (./plants-tree); a planting picks among them. */
export const TREE_VARIANTS: Record<TreeKind, number> = { shade: 3, light: 3, cherry: 3, pine: 3 };

/**
 * What is being planted, as far as the rules of place go: a tree; a pine
 * (which alone may stand on rock); something low, under a metre (hedge, shrub,
 * flowers); a reed or iris of the water's margin; a fern or moss; and the
 * rough shrubs and small trees of the bank below the rim.
 */
export type Planting = 'tree' | 'pine' | 'low' | 'reed' | 'fern' | 'bank';

export const RULES = {
  /** A trunk keeps this far from a path's edge (m). */
  pathClear: 1.6,
  /** And from the water's edge. */
  shoreClear: 1.5,
  /** Ground with more rock than this over it (m) carries no tree but a pine. */
  rockDepth: 0.35,
  /** The steepest ledge a pine stands on, rise over run: 30 degrees. */
  ledgeSlope: Math.tan(Math.PI / 6),
  /** Trees keep this far inside the hilltop's edge. */
  edgeClear: 3,
  /** And this far from the middle of the pavilion. */
  pavilionClear: 7,
  /** Nothing over a metre tall stands this near the axis walk's centre line: the view from the promenade up to the fall. */
  vistaClear: 9
} as const;

const AXIS = PATHS.find((p) => p.name === 'axis walk')!;

/** Distance from (u, v) to a line through `points`. */
function toLine(points: readonly { u: number; v: number }[], u: number, v: number) {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const su = b.u - a.u;
    const sv = b.v - a.v;
    const t = Math.max(0, Math.min(1, ((u - a.u) * su + (v - a.v) * sv) / (su * su + sv * sv)));
    best = Math.min(best, Math.hypot(u - (a.u + su * t), v - (a.v + sv * t)));
  }
  return best;
}

/** Is (u, v) in the open view up the axis walk, where nothing over a metre tall may stand? */
export const inVista = (u: number, v: number) => toLine(AXIS.points, u, v) < RULES.vistaClear;

/** How steep the ground is at (u, v): rise over run. */
export function slopeAt(u: number, v: number) {
  const D = 0.6;
  return Math.hypot(terrainAt(u + D, v) - terrainAt(u - D, v), terrainAt(u, v + D) - terrainAt(u, v - D)) / (2 * D);
}

function byBridge(u: number, v: number, margin: number) {
  const b = PARK.bridge;
  return u > b.u0 - margin && u < b.u1 + margin && Math.abs(v - b.v) < b.halfWidth + margin;
}

/** Why nothing of this sort may be planted at (u, v); null if it may. */
export function whyNot(sort: Planting, u: number, v: number): string | null {
  const inside = insideOutline(u, v);
  if (sort === 'bank') {
    // Below the rim: past the retaining wall, on the planted slope, above the valley floor.
    if (inside > -1.5) return 'not on the bank';
    return terrainAt(u, v) > 0.5 ? null : 'on the valley floor';
  }
  const wet = insideWater(u, v);
  const pv = PARK.pavilion;
  const fromPavilion = Math.hypot(u - pv.u, v - pv.v);
  if (sort === 'reed') {
    if (wet < -0.9 || wet > 1.4) return 'not at the margin';
    if (byBridge(u, v, 1)) return 'under the bridge';
    if (pathAt(u, v, 0.3)) return 'on a path';
    return null;
  }
  if (sort === 'fern') {
    if (inside < 1.5) return 'off the hilltop';
    if (wet > -0.15) return 'in the water';
    if (byBridge(u, v, 0.6)) return 'under the bridge';
    if (inStream(u, v) >= 0) return 'in the stream';
    if (pathAt(u, v, 0.25)) return 'on a path';
    if (fromPavilion < pv.r + 0.3) return 'on the pavilion terrace';
    return null;
  }
  if (sort === 'low') {
    if (inside < 1.2) return 'off the hilltop';
    if (v < PARK.promenade.v1 + 0.25) return 'on the promenade';
    if (pathAt(u, v, 0.35)) return 'on a path';
    if (wet > -0.4) return 'in the water';
    if (inStream(u, v) >= 0) return 'in the stream';
    if (byBridge(u, v, 0.6)) return 'under the bridge';
    if (fromPavilion < pv.r + 0.5) return 'on the pavilion terrace';
    return rockAt(u, v) > RULES.rockDepth ? 'on rock' : null;
  }
  if (inside <= RULES.edgeClear) return 'off the hilltop';
  if (v < PARK.promenade.v1) return 'on the promenade';
  if (inVista(u, v)) return 'in the view up the axis walk';
  if (pathAt(u, v, RULES.pathClear)) return 'by a path';
  if (wet > -RULES.shoreClear) return 'in or by the water';
  if (inStream(u, v) >= 0) return 'in the stream';
  if (fromPavilion < RULES.pavilionClear) return 'by the pavilion';
  if (byBridge(u, v, 1.5)) return 'under the bridge';
  if (rockAt(u, v) > RULES.rockDepth) {
    if (sort !== 'pine') return 'on rock';
    if (slopeAt(u, v) >= RULES.ledgeSlope) return 'on a rock face';
  }
  return null;
}

export const mayPlant = (sort: Planting, u: number, v: number) => whyNot(sort, u, v) === null;

/** Which part of the plan a tree belongs to: what grows at its feet goes by it (./plants-under). */
export type TreeGroup = 'avenue' | 'strip' | 'grove' | 'belt' | 'pond' | 'rock' | 'bank';

export interface TreeSpot {
  kind: TreeKind;
  group: TreeGroup;
  u: number;
  v: number;
  /** The ground at its foot (m above the valley floor). */
  h: number;
  yaw: number;
  /** How tall it stands (m). */
  height: number;
  /** Which of its kind's shapes (see TREE_VARIANTS). */
  variant: number;
  /** A lean of its leaves' colour, -1 to 1. */
  tint: number;
  /** On the bank below the rim, out of reach. */
  bank: boolean;
}

/** Real heights (m): the least, and the range above it. */
const HEIGHT: Record<TreeKind, [number, number]> = { shade: [14, 4], light: [9, 3], cherry: [5, 2], pine: [6, 4] };
/** Half the room a tree of each kind wants from its neighbours (m): two trees stand no nearer than the sum of theirs. */
const ROOM: Record<TreeKind, number> = { shade: 4.6, light: 1.9, cherry: 2.9, pine: 2.5 };

function makeTrees(): TreeSpot[] {
  const rand = seeded(20260);
  const spots: TreeSpot[] = [];

  const roomFor = (kind: TreeKind, u: number, v: number, scale = 1) => spots.every((s) => Math.hypot(s.u - u, s.v - v) >= (ROOM[kind] * scale + ROOM[s.kind] * (s.bank ? 0.4 : 1)));

  /** Plant at (u, v), or within `near` metres of it, if the rules and the neighbours allow. */
  const plant = (kind: TreeKind, u: number, v: number, o: { near?: number; height?: number; sort?: Planting; group?: TreeGroup } = {}) => {
    const sort = o.sort ?? (kind === 'pine' ? 'pine' : 'tree');
    const bank = sort === 'bank';
    for (let attempt = 0; attempt < (o.near ? 8 : 1); attempt++) {
      const a = rand() * Math.PI * 2;
      const d = attempt ? Math.sqrt(rand()) * (o.near ?? 0) : 0;
      const pu = u + Math.cos(a) * d;
      const pv = v + Math.sin(a) * d;
      if (!mayPlant(sort, pu, pv) || !roomFor(kind, pu, pv, bank ? 0.4 : 1)) continue;
      const [least, range] = HEIGHT[kind];
      spots.push({
        kind,
        group: o.group ?? (bank ? 'bank' : 'grove'),
        u: pu,
        v: pv,
        h: terrainAt(pu, pv),
        yaw: rand() * Math.PI * 2,
        height: o.height ?? least + rand() * range,
        variant: Math.floor(rand() * TREE_VARIANTS[kind]),
        tint: rand() * 2 - 1,
        bank
      });
      return true;
    }
    return false;
  };

  // Avenues: zelkovas in pairs down the east and west walks, 11.5 m apart, their trunks 3.2 m off the paving.
  for (const name of ['east walk', 'west walk']) {
    const pts = [...PATHS.find((p) => p.name === name)!.points].reverse();
    let carried = 5;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const len = Math.hypot(b.u - a.u, b.v - a.v);
      const du = (b.u - a.u) / len;
      const dv = (b.v - a.v) / len;
      for (; carried < len; carried += 11.5) {
        for (const side of [1, -1]) plant('shade', a.u + du * carried - dv * side * 4.7, a.v + dv * carried + du * side * 4.7, { near: 0.5, group: 'avenue' });
      }
      carried -= len;
    }
  }

  // The planting strip behind the promenade: big crowns where the promenade's canopy leaves the sky open (its ribs
  // run from 33 to 101 m either side of the axis and lean out over the walk 7 m up, so under them only birches, whose
  // crowns reach 3 m), with wide gaps of sky between, and birches in twos.
  for (const side of [1, -1]) {
    plant('shade', side * 22.5, 10.6, { near: 0.5, group: 'strip' });
    plant('shade', side * 117, 11.5, { near: 1, group: 'strip' });
    for (const [u, v] of [[40.5, 10.9], [44, 9.4], [55.5, 10.4], [58.5, 9.2], [72, 10.6], [75.5, 9.4], [107, 9.8]]) plant('light', side * u, v, { near: 0.5, group: 'strip' });
  }

  // Groves framing the lawn, either side of the view up to the fall: birches close together, a zelkova or two behind.
  const grove = (cu: number, cv: number, ru: number, rv: number, birches: number, others: [TreeKind, number, number][]) => {
    for (const [kind, du, dv] of others) plant(kind, cu + du, cv + dv, { near: 2.5 });
    for (let i = 0, tries = 0; i < birches && tries < birches * 12; tries++) {
      const a = rand() * Math.PI * 2;
      const d = Math.sqrt(rand());
      if (plant('light', cu + Math.cos(a) * d * ru, cv + Math.sin(a) * d * rv)) i++;
    }
  };
  grove(-41, 29, 15, 10, 10, [['shade', -11, 9], ['shade', 12, 12]]);
  grove(39, 28, 14, 10, 9, [['shade', 13, 10], ['shade', -9, 13]]);
  grove(-86, 104, 12, 14, 7, [['shade', -6, 10], ['pine', 8, -8]]);
  grove(88, 100, 12, 13, 6, [['shade', 7, 9], ['pine', -8, -9]]);

  // The belt round the sides and back: a zigzag of mixed trees 6 and 13 m in from the edge.
  const o = PARK.outline;
  let n = 0;
  for (let a = -0.6; a < Math.PI + 0.6; ) {
    const du = Math.cos(a);
    const dv = Math.sin(a);
    const inset = 6 + 7.5 * (n % 2) + rand() * 2;
    // Out from the middle of the hilltop until the edge is `inset` away.
    let lo = 0;
    let hi = 200;
    for (let k = 0; k < 20; k++) {
      const mid = (lo + hi) / 2;
      if (insideOutline(o.u + du * mid, o.v + dv * mid) > inset) lo = mid;
      else hi = mid;
    }
    const pick = cellRandom(n, 7, 3);
    const kind: TreeKind = pick < 0.36 ? 'shade' : pick < 0.76 ? 'light' : 'pine';
    if (o.v + dv * lo > 21) plant(kind, o.u + du * lo, o.v + dv * lo, { near: 2, group: 'belt' });
    n++;
    a += 11.5 / lo;
  }

  // Cherries round the pond loop, on the water side where the bank is wide enough, in loose runs with gaps.
  const loop = PATHS.find((p) => p.name === 'pond loop')!.points;
  let carried = 2;
  let station = 0;
  for (let i = 0; i + 1 < loop.length; i++) {
    const a = loop[i];
    const b = loop[i + 1];
    const len = Math.hypot(b.u - a.u, b.v - a.v);
    const du = (b.u - a.u) / len;
    const dv = (b.v - a.v) / len;
    for (; carried < len; carried += 8.2, station++) {
      const u = a.u + du * carried;
      const v = a.v + dv * carried;
      // Open at the head of the axis walk, where the pond and the fall are first seen.
      if (v < 62 && Math.abs(u + 2) < 20) continue;
      if (fbm2(station / 3.1, 0.5, 2, 41) < -0.22) continue;
      const off = 3.3 + rand() * 1.4;
      // Which side of the path the water is on.
      const water = insideWater(u + dv * 3, v - du * 3) > insideWater(u - dv * 3, v + du * 3) ? 1 : -1;
      if (!plant('cherry', u + dv * off * water, v - du * off * water, { near: 0.7, group: 'pond' })) plant('cherry', u - dv * off * water, v + du * off * water, { near: 0.7, group: 'pond' });
      else if (rand() < 0.3) plant('cherry', u - dv * (off + 1) * water, v + du * (off + 1) * water, { near: 1, group: 'pond' });
    }
    carried -= len;
  }

  // Pines at the pond's edge, leaning over the water: out from the pond's middle to the shore, then 2.3 m up the bank.
  for (const deg of [8, 52, 118, 158, 196, 232, 318, 346]) {
    const a = (deg * Math.PI) / 180;
    let lo = 0;
    let hi = 80;
    for (let k = 0; k < 20; k++) {
      const mid = (lo + hi) / 2;
      if (insideWater(PARK.pond.u + Math.cos(a) * mid, PARK.pond.v + Math.sin(a) * mid) > -2.3) lo = mid;
      else hi = mid;
    }
    plant('pine', PARK.pond.u + Math.cos(a) * hi, PARK.pond.v + Math.sin(a) * hi, { near: 1.6, height: 7 + rand() * 3, group: 'pond' });
  }

  // Pines on the rock: wherever a ledge is level enough, wide of the fall and the stream, a few round the pavilion.
  const { spring, lip } = PARK.stream;
  const m = PARK.massif;
  const ledges: [number, number, number][] = [];
  for (let u = m.u - m.a - 6; u <= m.u + m.a + 6; u += 3.5) {
    for (let v = m.v - m.b - 10; v <= m.v + m.b + 6; v += 3.5) {
      const pu = u + (cellRandom(Math.round(u * 2), Math.round(v * 2), 5) - 0.5) * 3;
      const pv = v + (cellRandom(Math.round(u * 2), Math.round(v * 2), 6) - 0.5) * 3;
      if (rockAt(pu, pv) < 0.8 || slopeAt(pu, pv) > 0.42 || !mayPlant('pine', pu, pv)) continue;
      // Clear of the fall's face and of the stream above it.
      if (Math.abs(pu - lip.u) < 7 && pv < lip.v + 8) continue;
      if (toLine([spring, lip], pu, pv) < 3.5) continue;
      // The rock's sunward faces first: they are what is seen from the park.
      ledges.push([pu, pv, cellRandom(Math.round(pu * 3), Math.round(pv * 3), 9) + (pv < m.v ? 0.5 : 0)]);
    }
  }
  ledges.sort((p, q) => q[2] - p[2]);
  let onRock = 0;
  for (const [u, v] of ledges) {
    if (onRock >= 17) break;
    if (spots.some((s) => s.kind === 'pine' && Math.hypot(s.u - u, s.v - v) < 8.5)) continue;
    if (plant('pine', u, v, { height: 6 + rand() * 2.6, group: 'rock' })) onRock++;
  }

  // The bank below the rim: young birches and pines among rough shrubs, their tops below the promenade.
  let k = 0;
  for (let a = 0; a < Math.PI * 2; k++) {
    const du = Math.cos(a);
    const dv = Math.sin(a);
    const out = 3.5 + rand() * 5.5;
    let lo = 0;
    let hi = 260;
    for (let j = 0; j < 20; j++) {
      const mid = (lo + hi) / 2;
      if (insideOutline(o.u + du * mid, o.v + dv * mid) > -out) lo = mid;
      else hi = mid;
    }
    const front = o.v + dv * lo < 4;
    if (front) {
      // Under the promenade, where they are looked down on, they are spread down the slope, taller where it is lower, their tops a metre under the rim.
      const down = 4 + rand() * 20;
      const pu = o.u + du * (lo + down - out);
      const pv = o.v + dv * (lo + down - out);
      plant(cellRandom(k, 3, 11) < 0.62 ? 'light' : 'pine', pu, pv, { sort: 'bank', height: Math.min(3.5 + rand() * 3, PARK.plateauH - 1 - terrainAt(pu, pv)) });
    } else plant(cellRandom(k, 3, 11) < 0.62 ? 'light' : 'pine', o.u + du * lo, o.v + dv * lo, { sort: 'bank', height: 3.2 + rand() * 2 });
    // Close together under the promenade, where they are looked down on; far apart round the rest.
    a += (front ? 9 : 30) / lo;
  }

  return spots;
}

let trees: TreeSpot[] | null = null;

/** Every tree of the park. The same list each time. */
export function plantTrees(): readonly TreeSpot[] {
  trees ??= makeTrees();
  return trees;
}

/** The birch that is a clump of three stems from one root (see ./plants-tree). */
export const CLUMP_VARIANT = 2;

/** A trunk's radius at chest height for a tree this tall (m): what a visitor walks round. A clump of birch stems is walked round as one. */
export function trunkRadius(kind: TreeKind, height: number, variant = 0) {
  if (kind === 'light' && variant === CLUMP_VARIANT) return 0.03 * height;
  return { shade: 0.021, light: 0.012, cherry: 0.032, pine: 0.022 }[kind] * height;
}

export interface HedgeRun {
  /** A straight clipped hedge along the promenade's planting strip, from u0 to u1 at v (m). */
  u0: number;
  u1: number;
  v: number;
  width: number;
  height: number;
}

/** The hedge's middle line, its size, and how far its ends stand back from a path's edge. */
export const HEDGE = { v: 12.3, width: 0.85, height: 0.72, endClear: 0.7 } as const;

let hedges: HedgeRun[] | null = null;

/**
 * The clipped hedge between the planting strip and the lawn: one line the
 * width of the promenade, opened wherever a walk comes through and, every
 * 30 m or so, by a gap to step through.
 */
export function hedgeRuns(): readonly HedgeRun[] {
  if (hedges) return hedges;
  const gaps: [number, number][] = [];
  for (const path of PATHS) {
    // A walk that crosses the hedge's line opens it: its width and a little more.
    for (let i = 0; i + 1 < path.points.length; i++) {
      const a = path.points[i];
      const b = path.points[i + 1];
      if ((a.v - HEDGE.v) * (b.v - HEDGE.v) > 0) continue;
      const u = a.u + ((b.u - a.u) * (HEDGE.v - a.v)) / (b.v - a.v || 1);
      gaps.push([u - path.width / 2 - HEDGE.endClear, u + path.width / 2 + HEDGE.endClear]);
    }
  }
  for (const u of [-62, -31, 31, 62]) gaps.push([u - 1.3, u + 1.3]);
  gaps.sort((p, q) => p[0] - q[0]);
  const runs: HedgeRun[] = [];
  let from = -116.5;
  for (const [g0, g1] of [...gaps, [116.5, Infinity] as [number, number]]) {
    if (g0 - from > 1.5) runs.push({ u0: from, u1: g0, v: HEDGE.v, width: HEDGE.width, height: HEDGE.height });
    from = Math.max(from, g1);
  }
  hedges = runs;
  return runs;
}

/** What the walker walks round: every trunk on the hilltop, and the hedges (which stand 0.72 m: too high to step over). */
export function plantBlockers(): Blocker[] {
  const posts: Blocker[] = plantTrees()
    .filter((t) => !t.bank)
    .map((t) => ({ kind: 'post', u: t.u, v: t.v, r: trunkRadius(t.kind, t.height, t.variant) }));
  const boxes: Blocker[] = hedgeRuns().map((r) => ({
    kind: 'box',
    u: (r.u0 + r.u1) / 2,
    v: r.v,
    halfU: (r.u1 - r.u0) / 2,
    halfV: r.width / 2,
    yaw: 0,
    top: PARK.plateauH + r.height
  }));
  return [...posts, ...boxes];
}
