import { fbm2, ridged2, smoothstep } from './noise';
import type { Blocker } from './walker';

// The plan of the park: one hilltop of the city, 270 m by 230 m, standing
// 40 m above the valley floor. Everything that is built (ground, rock, water,
// trees, benches) and everything that walks takes its shape from the
// functions here, so what is seen is what is stood on.
//
// Unrolled coordinates (see ./frame), origin in the middle of the promenade:
//   u  along the promenade, positive spinward: towards the near window and the low sun
//   v  positive into the park; negative is out over the rim, down the 18 km of valley
//   h  metres above the hull floor (the valley floor)
//
//        v = 221  ─────────── back of the hilltop ───────────
//                        rock massif, summit 62 m
//                   stair path ╱ spring ╲ pavilion (53 m)
//        v = 127           waterfall lip (52.2 m)
//                          plunge pool ── slab bridge
//        v = 84              P O N D  (water at 37.2 m)
//                    loop path round the pond
//        v = 14  ─────────────── lawn ───────────────
//        v = 6   planting strip, benches
//        v = −9  ═══ promenade ═══ glass rail at the rim ═══   (u from −118 to 118)

export const PARK = {
  /** The hilltop's height above the valley floor (m). */
  plateauH: 40,
  /** The pond's surface (m above the hull floor). */
  waterH: 37.2,
  /** The hilltop's outline: a rounded rectangle. */
  outline: { u: 0, v: 106, halfU: 135, halfV: 115, corner: 14 },
  /** The promenade: stone paving along the rim. */
  promenade: { v0: -9, v1: 6, halfU: 118 },
  /** The planting strip between promenade and lawn ends here. */
  stripV: 13,
  /** Where a visitor arrives: on the promenade, facing out over the valley and a little towards the sun. */
  spawn: { u: -6, v: -1.5, yaw: -0.5 },
  pond: { u: -6, v: 84, a: 46, b: 27 },
  /** The pool the waterfall drops into, opening into the pond. */
  plunge: { u: 4, v: 118, r: 9 },
  massif: { u: 14, v: 156, a: 58, b: 38, height: 25 },
  /** The stream on the massif: from its spring to the lip of the fall, with the bed's height at each end. */
  stream: { spring: { u: 18, v: 149, h: 56.4 }, lip: { u: 4, v: 127.6, h: 52.2 }, halfWidth: 0.9 },
  /** The pavilion's terrace on the massif's sunward shoulder. */
  pavilion: { u: 50, v: 150, h: 53, r: 6.5 },
  /** The slab bridge across the neck between pond and plunge pool, in front of the fall. */
  bridge: { u0: -9, u1: 17, v: 110.2, halfWidth: 1.5, deckH: 37.95 }
} as const;

export type PathKind = 'paved' | 'gravel' | 'steps';

export interface ParkPath {
  name: string;
  kind: PathKind;
  /** Full width (m). */
  width: number;
  /** Centre line. `h` fixes the path's height there (cut into, or built up on, the ground); without it the path lies on the ground. */
  points: readonly { u: number; v: number; h?: number }[];
}

const W = PARK.waterH;

export const PATHS: readonly ParkPath[] = [
  {
    name: 'axis walk',
    kind: 'paved',
    width: 4,
    points: [{ u: 0, v: 6 }, { u: 0, v: 30 }, { u: -3, v: 50.5 }]
  },
  {
    name: 'pond loop',
    kind: 'gravel',
    width: 3,
    points: [
      { u: -3, v: 50.5 }, { u: 26, v: 52 }, { u: 45, v: 64 }, { u: 51, v: 84 }, { u: 46, v: 101 },
      { u: 36, v: 109.5, h: W + 0.75 }, { u: 22, v: 110.2, h: W + 0.75 }, { u: -14, v: 110.2, h: W + 0.75 }, { u: -30, v: 111, h: W + 0.75 },
      { u: -47, v: 104 }, { u: -60, v: 90 }, { u: -61, v: 74 }, { u: -46, v: 58 }, { u: -24, v: 51 }, { u: -3, v: 50.5 }
    ]
  },
  {
    name: 'rock path',
    kind: 'steps',
    width: 2.2,
    points: [
      { u: 46, v: 101 }, { u: 55, v: 114, h: 41 }, { u: 63, v: 129, h: 46 }, { u: 59, v: 143, h: 51 }, { u: 50, v: 150, h: 53 },
      { u: 38, v: 150.5, h: 53.6 }, { u: 25, v: 144, h: 54.2 }, { u: 13.2, v: 140.5, h: 54.7 }, { u: 1, v: 141.5, h: 54.2 },
      { u: -13, v: 137, h: 51 }, { u: -25, v: 127, h: 45 }, { u: -31, v: 117.5, h: 40.2 }, { u: -30, v: 111, h: W + 0.75 }
    ]
  },
  {
    name: 'east walk',
    kind: 'paved',
    width: 3,
    points: [{ u: 51, v: 84 }, { u: 74, v: 62 }, { u: 90, v: 34 }, { u: 92, v: 6 }]
  },
  {
    name: 'west walk',
    kind: 'paved',
    width: 3,
    points: [{ u: -61, v: 74 }, { u: -82, v: 56 }, { u: -95, v: 32 }, { u: -96, v: 6 }]
  }
];

/** Metres inside the hilltop's outline (negative outside). */
export function insideOutline(u: number, v: number) {
  const o = PARK.outline;
  const qu = Math.abs(u - o.u) - (o.halfU - o.corner);
  const qv = Math.abs(v - o.v) - (o.halfV - o.corner);
  return o.corner - (Math.hypot(Math.max(qu, 0), Math.max(qv, 0)) + Math.min(Math.max(qu, qv), 0));
}

/** A wobbly closed outline round a centre: how far inside it (m, roughly; negative outside). */
function insideBlob(u: number, v: number, cu: number, cv: number, a: number, b: number, w2: number, w3: number, w5: number, p2: number, p3: number, p5: number) {
  const du = u - cu;
  const dv = v - cv;
  const dist = Math.hypot(du, dv);
  if (dist < 1e-9) return Math.min(a, b);
  const th = Math.atan2(dv, du);
  const edge = 1 + w2 * Math.cos(2 * th + p2) + w3 * Math.cos(3 * th + p3) + w5 * Math.cos(5 * th + p5);
  // The outline's distance from the centre in this direction, for an oval a by b.
  const reach = 1 / Math.hypot(du / dist / a, dv / dist / b);
  return edge * reach - dist;
}

/** Metres inside the water's edge (negative on land): the pond and the plunge pool, joined. */
export function insideWater(u: number, v: number) {
  const { pond, plunge } = PARK;
  const main = insideBlob(u, v, pond.u, pond.v, pond.a, pond.b, 0.12, 0.09, 0.05, -0.5, 1.2, 0.4);
  const pool = plunge.r - Math.hypot(u - plunge.u, v - plunge.v);
  // A soft join where the two meet.
  const k = 3;
  const hi = Math.max(main, pool);
  const lo = Math.min(main, pool);
  return hi + (k * Math.max(0, 1 - (hi - lo) / k) ** 2) / 4;
}

/** Strata: ground rising in benches `step` metres high, each mostly a gently sloping ledge, then a steep riser. */
function benched(x: number, step: number) {
  const k = Math.floor(x / step);
  const f = x / step - k;
  const LEDGE = 0.72;
  return step * (k + (f < LEDGE ? (0.22 * f) / LEDGE : 0.22 + 0.78 * smoothstep(LEDGE, 1, f)));
}

/** The rock massif's height above the ground round it (m), before paths and water are cut into it. */
export function massifAt(u: number, v: number) {
  const m = PARK.massif;
  const main = insideBlob(u, v, m.u, m.v, m.a, m.b, 0.1, 0.07, 0.04, 0.7, -1.0, 2.1);
  // As a fraction of the way from the foot (0) to the heart (1).
  const reach = main + Math.hypot(u - m.u, v - m.v);
  let e = Math.max(0, main / Math.max(reach, 1e-6));
  // The crag the waterfall comes over stands forward of the main mass, right above the plunge pool.
  const crag = 1 - Math.hypot((u - 3) / 21, (v - 135) / 17);
  e = Math.max(e, crag * 0.74);
  if (e <= 0) return 0;
  // Steep at the foot, broad on top.
  const body = 1 - (1 - e) ** 3.2;
  const crests = 0.6 + 0.4 * ridged2(u / 27, v / 27, 4, 11);
  const lumps = 2.2 * fbm2(u / 8.5, v / 8.5, 3, 23) * body;
  const summit = 3.5 * Math.exp(-((u - 24) ** 2 + (v - 160) ** 2) / (2 * 13 * 13));
  const raw = m.height * body * crests + lumps + summit * body;
  // Benches fade in from the foot, so the rock meets the lawn without a 2.6 m wall all round.
  const cut = smoothstep(0.02, 0.2, e);
  return Math.max(0, raw + (benched(raw, 2.6) - raw) * cut);
}

interface Nearest {
  /** Distance outside the path's edge (m); negative on the path. */
  off: number;
  /** The path's fixed height at the nearest point, or undefined where it lies on the ground. */
  h: number | undefined;
  /** How firmly that height holds: 1 between two fixed points, fading to 0 towards a point that lies on the ground. */
  fixed: number;
  path: ParkPath;
}

/** The nearest of the given paths to (u, v), counting only those within `reach` metres. */
function nearestPath(u: number, v: number, reach: number, paths: readonly ParkPath[] = PATHS): Nearest | null {
  let best: Nearest | null = null;
  for (const path of paths) {
    const pts = path.points;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const su = b.u - a.u;
      const sv = b.v - a.v;
      const t = Math.max(0, Math.min(1, ((u - a.u) * su + (v - a.v) * sv) / (su * su + sv * sv)));
      const off = Math.hypot(u - (a.u + su * t), v - (a.v + sv * t)) - path.width / 2;
      if (off > reach || (best && off >= best.off)) continue;
      // Between a point with a fixed height and one without, the path runs out onto the ground.
      const h = a.h !== undefined && b.h !== undefined ? a.h + (b.h - a.h) * t : (a.h ?? b.h);
      const fixed = a.h !== undefined && b.h !== undefined ? 1 : a.h !== undefined ? 1 - t : b.h !== undefined ? t : 0;
      best = { off, h, fixed, path };
    }
  }
  return best;
}

/** How far (u, v) is outside the nearest path's edge (m, negative on the path), and which path. */
export function pathAt(u: number, v: number, reach = 0): { off: number; path: ParkPath } | null {
  const n = nearestPath(u, v, reach);
  return n ? { off: n.off, path: n.path } : null;
}

/** The stream's bed height if (u, v) is in or beside its channel, with how far outside the channel's edge. */
function streamAt(u: number, v: number) {
  const { spring, lip, halfWidth } = PARK.stream;
  const su = lip.u - spring.u;
  const sv = lip.v - spring.v;
  const t = Math.max(0, Math.min(1, ((u - spring.u) * su + (v - spring.v) * sv) / (su * su + sv * sv)));
  // The channel wanders a little on its way down.
  const sway = Math.sin(t * Math.PI * 2.5) * 1.1 * Math.sin(t * Math.PI);
  const len = Math.hypot(su, sv);
  const cu = spring.u + su * t + (-sv / len) * sway;
  const cv = spring.v + sv * t + (su / len) * sway;
  return { off: Math.hypot(u - cu, v - cv) - halfWidth, h: spring.h + (lip.h - spring.h) * t, t };
}

/** Is (u, v) in the stream's water, and how far down it (0 at the spring, 1 at the lip). */
export function inStream(u: number, v: number) {
  const s = streamAt(u, v);
  return s.off <= 0 ? s.t : -1;
}

/** The stretches of path that hold a fixed height, with the box each can reach (its width and widest shoulder). */
const FIXED_RUNS = PATHS.flatMap((path) =>
  path.points.slice(1).flatMap((b, i) => {
    const a = path.points[i];
    if (a.h === undefined && b.h === undefined) return [];
    const reach = path.width / 2 + 14;
    return [{ a, b, half: path.width / 2, u0: Math.min(a.u, b.u) - reach, u1: Math.max(a.u, b.u) + reach, v0: Math.min(a.v, b.v) - reach, v1: Math.max(a.v, b.v) + reach }];
  })
);

/**
 * The shape of the land (m above the hull floor). With `built` false it is
 * the hilltop alone: promenade level, lawn and pond bed. With it true the
 * rock, the paths cut into it and the stream are added.
 */
function shape(u: number, v: number, built: boolean) {
  const P = PARK.plateauH;
  const inside = insideOutline(u, v);
  if (inside < 0) {
    // Off the hilltop: a retaining wall's height straight down, then a planted bank to the valley floor.
    const out = -inside;
    const bank = P - 5 * smoothstep(0, 0.5, out) - out * 0.55 + 1.6 * fbm2(u / 31, v / 31, 3, 5) * smoothstep(2, 25, out);
    return Math.max(0, bank);
  }

  const wet = insideWater(u, v);
  if (wet > 0) return W - 1.56 * smoothstep(0, 9, wet);

  // The lawn dips from the promenade's level to a low bank at the water's edge.
  const shore = -wet;
  let h = W + 0.12 + (P - W - 0.12) * smoothstep(0, 40, shore);
  if (v <= PARK.stripV) h = P;
  else h += 0.14 * fbm2(u / 17, v / 17, 3, 3) * smoothstep(PARK.stripV, PARK.stripV + 8, v) * smoothstep(1, 7, shore);

  if (built) {
    h += massifAt(u, v);

    // The pavilion's terrace: a level shelf built out of the rock.
    const pv = PARK.pavilion;
    const onShelf = 1 - smoothstep(pv.r, pv.r + 3.5, Math.hypot(u - pv.u, v - pv.v));
    h += (pv.h - h) * onShelf;

    // Paths with a fixed height are cut into whatever is there, or carried over it on a bank of rock. Where
    // several come together their heights are blended, so the ground has no break at a junction.
    let sum = 0;
    let total = 0;
    let most = 0;
    for (const run of FIXED_RUNS) {
      if (u < run.u0 || u > run.u1 || v < run.v0 || v > run.v1) continue;
      const { a, b } = run;
      const su = b.u - a.u;
      const sv = b.v - a.v;
      const t = Math.max(0, Math.min(1, ((u - a.u) * su + (v - a.v) * sv) / (su * su + sv * sv)));
      const off = Math.max(0, Math.hypot(u - (a.u + su * t), v - (a.v + sv * t)) - run.half);
      const ph = a.h !== undefined && b.h !== undefined ? a.h + (b.h - a.h) * t : (a.h ?? b.h ?? h);
      // Towards an end that lies on the ground the path runs out onto it.
      const held = a.h !== undefined && b.h !== undefined ? 1 : a.h !== undefined ? 1 - t : t;
      // A cut has a short batter; a bank is wide enough to stand (two across for one up).
      const shoulder = 2.6 + 2 * Math.min(5.5, Math.max(0, ph - h));
      if (off >= shoulder) continue;
      const w = (1 - smoothstep(0, shoulder, off)) * smoothstep(0, 0.35, held);
      sum += w * w * ph;
      total += w * w;
      most = Math.max(most, w);
    }
    if (total > 0) h += (sum / total - h) * most;

    // The stream's channel, cut after the paths so it runs under the slab that crosses it.
    const s = streamAt(u, v);
    if (s.off < 1.4) h += (s.h - h) * (1 - smoothstep(0, 1.4, Math.max(0, s.off)));
  }

  // Inside the edge a kerb's width: level with the promenade, where the rail and the hedges stand.
  h += (P - h) * (1 - smoothstep(0, 1.2, inside)) * (h < P ? 1 : 0);

  // Land meets water at the water's level, so the ground has no break at the shore: the bank, and the rock
  // behind the plunge pool, rise from the waterline within half a metre.
  return W + (h - W) * smoothstep(0, 0.5, shore);
}

/**
 * The shape of the land itself (m above the hull floor): hilltop, lawn,
 * pond bed, rock, with the paths and the stream cut in. Bridges are not land;
 * see groundAt for what is walked on.
 */
export function terrainAt(u: number, v: number) {
  return shape(u, v, true);
}

/** How much rock stands on the hilltop's own ground at (u, v) (m): the massif and the banks that carry the paths. */
export function rockAt(u: number, v: number) {
  return shape(u, v, true) - shape(u, v, false);
}

/** Is (u, v) on the slab bridge in front of the fall, or on the slab that carries the rock path over the stream? */
function deckAt(u: number, v: number): number | undefined {
  const b = PARK.bridge;
  if (u >= b.u0 && u <= b.u1 && Math.abs(v - b.v) <= b.halfWidth) return b.deckH;
  const s = streamAt(u, v);
  if (s.off < 0.6) {
    const near = nearestPath(u, v, 0);
    if (near && near.h !== undefined && near.path.kind === 'steps') return near.h;
  }
  return undefined;
}

/** What a visitor stands on at (u, v): the land, or a bridge over it (m above the hull floor). */
export function groundAt(u: number, v: number) {
  return deckAt(u, v) ?? terrainAt(u, v);
}

/** Depth of water at (u, v) for someone on foot (m): 0 on land and on the bridges. */
export function waterDepthAt(u: number, v: number) {
  if (insideWater(u, v) <= 0 || deckAt(u, v) !== undefined) return 0;
  return Math.max(0, W - terrainAt(u, v));
}

export type Surface = 'paving' | 'planting' | 'lawn' | 'gravel' | 'steps' | 'rock' | 'water' | 'bank';

/** What the ground is made of at (u, v), for its look, for footsteps, and for what may be planted there. */
export function surfaceAt(u: number, v: number): Surface {
  if (insideOutline(u, v) < 0) return 'bank';
  if (insideWater(u, v) > 0) return 'water';
  const p = PARK.promenade;
  if (v <= p.v1) return 'paving';
  const on = nearestPath(u, v, 0);
  if (on) return on.path.kind === 'paved' ? 'paving' : on.path.kind;
  if (v <= PARK.stripV) return 'planting';
  if (inStream(u, v) >= 0) return 'water';
  const pv = PARK.pavilion;
  if (Math.hypot(u - pv.u, v - pv.v) <= pv.r) return 'paving';
  return rockAt(u, v) > 0.35 ? 'rock' : 'lawn';
}

/**
 * The park's own fences, for the walker: the glass rail along the rim and
 * the low wall round the rest of the hilltop, as short straight pieces
 * following the outline half a metre inside it.
 */
export function boundaryBlockers(): Blocker[] {
  const o = PARK.outline;
  const INSET = 0.5;
  const hu = o.halfU - INSET;
  const hv = o.halfV - INSET;
  const r = o.corner - INSET;
  const pts: [number, number][] = [];
  const corner = (cu: number, cv: number, from: number) => {
    for (let i = 0; i <= 8; i++) {
      const a = from + (i / 8) * (Math.PI / 2);
      pts.push([o.u + cu + Math.cos(a) * r, o.v + cv + Math.sin(a) * r]);
    }
  };
  corner(hu - r, hv - r, 0);
  corner(-(hu - r), hv - r, Math.PI / 2);
  corner(-(hu - r), -(hv - r), Math.PI);
  corner(hu - r, -(hv - r), (3 * Math.PI) / 2);
  const walls: Blocker[] = [];
  for (let i = 0; i < pts.length; i++) {
    const [u0, v0] = pts[i];
    const [u1, v1] = pts[(i + 1) % pts.length];
    walls.push({ kind: 'wall', u0, v0, u1, v1, r: 0.12 });
  }
  return walls;
}
