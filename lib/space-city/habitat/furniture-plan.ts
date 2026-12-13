import { PARK, PATHS, groundAt, inStream, terrainAt } from './park';
import type { Blocker } from './walker';

// Where everything that is built in the park stands: the rail and the wall
// round the hilltop, the two canopies, the promenade's furnishings, the slab
// bridge, the steps of the rock path and the pavilion. Numbers only (no
// three.js), so the layout can be tested and the walker's blockers are made
// from the very places the shapes are drawn at.
//
// All in the park's unrolled coordinates (u along the promenade, v into the
// park, h above the valley floor; see ./park), in metres, at real sizes.

export interface Spot {
  u: number;
  v: number;
  /** Turn about "up", as placeAt's: 0 faces the valley (−v), π faces the park. */
  yaw: number;
}

export interface LinePoint {
  u: number;
  v: number;
  h: number;
}

const P = PARK.plateauH;

// ── The rim ────────────────────────────────────────────────────────────────

/** The rail and the wall stand this far inside the hilltop's outline (m): where the park's own fences stop the walker. */
export const RIM_INSET = 0.5;
/** The top of the handrail above the paving (m). */
export const RAIL_HEIGHT = 1.15;
/** The parapet round the rest of the hilltop: its top above the ground (m), with its coping. */
export const WALL_HEIGHT = 0.96;
/** Flats to a quarter-circle corner of the rim (the corner's radius is 13.5 m, so each is a 1.32 m pane). */
const CORNER_STEPS = 16;

function cornerArc(cu: number, cv: number, r: number, from: number, out: LinePoint[], skipFirst: boolean) {
  for (let i = skipFirst ? 1 : 0; i <= CORNER_STEPS; i++) {
    const a = from + (i / CORNER_STEPS) * (Math.PI / 2);
    out.push({ u: cu + Math.cos(a) * r, v: cv + Math.sin(a) * r, h: P });
  }
}

function straight(u0: number, v0: number, u1: number, v1: number, pieces: number, out: LinePoint[]) {
  for (let i = 1; i <= pieces; i++) out.push({ u: u0 + ((u1 - u0) * i) / pieces, v: v0 + ((v1 - v0) * i) / pieces, h: P });
}

/**
 * The line of the glass rail: from the west end of the promenade, round its
 * corner, along the rim and round the east corner, with the park on the left.
 * Each stretch between two points is one pane (1.49 m on the straight).
 */
export function glassLine(): LinePoint[] {
  const o = PARK.outline;
  const hu = o.halfU - RIM_INSET;
  const r = o.corner - RIM_INSET;
  const front = o.v - o.halfV + RIM_INSET;
  const line: LinePoint[] = [];
  cornerArc(o.u - (hu - r), front + r, r, Math.PI, line, false);
  straight(o.u - (hu - r), front, o.u + (hu - r), front, 162, line);
  cornerArc(o.u + (hu - r), front + r, r, (3 * Math.PI) / 2, line, true);
  return line;
}

/** The line of the parapet: on from the glass rail's east end, up the side, round the back and down the west side to its other end. */
export function wallLine(): LinePoint[] {
  const o = PARK.outline;
  const hu = o.halfU - RIM_INSET;
  const hv = o.halfV - RIM_INSET;
  const r = o.corner - RIM_INSET;
  const v0 = o.v - hv + r;
  const v1 = o.v + hv - r;
  const line: LinePoint[] = [{ u: o.u + hu, v: v0, h: P }];
  straight(o.u + hu, v0, o.u + hu, v1, 101, line);
  cornerArc(o.u + (hu - r), v1, r, 0, line, true);
  straight(o.u + (hu - r), o.v + hv, o.u - (hu - r), o.v + hv, 121, line);
  cornerArc(o.u - (hu - r), v1, r, Math.PI / 2, line, true);
  straight(o.u - hu, v1, o.u - hu, v0, 101, line);
  return line;
}

// ── The canopies ───────────────────────────────────────────────────────────

/** Ribs every 6 m, sprung from the park side of the promenade. */
export const CANOPY = {
  /** Between ribs (m). */
  bay: 6,
  /** Where each rib meets the paving. */
  baseV: 5.15,
  /**
   * The ribs' places along the promenade, one list per canopy. They leave the
   * middle 68 m open to the sky, and are set so the east and west walks come
   * in at the middle of a bay.
   */
  ribs: [
    Array.from({ length: 12 }, (_, k) => -99 + 6 * k),
    Array.from({ length: 12 }, (_, k) => 35 + 6 * k)
  ] as readonly (readonly number[])[],
  /**
   * A rib's outer chord, as (v, h above the paving): up from its plinth,
   * over the walk 7.15 m up, and down to a lip 5.25 m above the rail. The Sun
   * stands still 32° up at the head of the valley, so only a low lip on the
   * valley side throws shade on the walk at all: this one's falls 1 m short of the promenade's middle.
   */
  outer: [[5.15, 0.5], [5.42, 2.3], [5.3, 4.3], [4.35, 5.95], [2.2, 6.85], [-1.2, 7.15], [-5.2, 6.55], [-9.2, 5.25]] as readonly (readonly [number, number])[],
  /** Its inner chord: leaves the stem 1.5 m up, runs under the knee and joins the arm again past the crest. */
  inner: [[5.22, 1.45], [4.82, 3.2], [3.55, 4.75], [1.5, 5.85], [-1.2, 6.45], [-3.9, 6.74]] as readonly (readonly [number, number])[],
  /** The plinth each rib stands on: along the promenade, across it, and its height (m). */
  plinth: { alongU: 0.5, alongV: 0.86, h: 0.42 }
} as const;

// ── The promenade's furnishings ────────────────────────────────────────────

export const BENCH = {
  /** The seat's top above the paving (m). */
  seatH: 0.45,
  backed: { length: 2.2, depth: 0.62, backH: 0.84 },
  backless: { length: 3, depth: 0.56 }
} as const;

export const LAMP = { height: 4.5, postR: 0.075 } as const;
export const PLANTER = { length: 3.6, width: 0.9, h: 0.5 } as const;
export const BIN = { r: 0.24, h: 0.92 } as const;
export const STELE = { width: 0.62, thick: 0.13, h: 2.05 } as const;
export const BOLLARD = { r: 0.055, h: 0.86 } as const;

/** The strip of furnishings between the walk along the rail and the main walk, and the line of benches on the park side. */
const RIM_STRIP_V = -6;
const PARK_STRIP_V = 4.85;

export interface BenchSpot extends Spot {
  backed: boolean;
}

export interface Furnishings {
  benches: BenchSpot[];
  lamps: Spot[];
  planters: Spot[];
  bins: Spot[];
  steles: Spot[];
  bollards: Spot[];
  telescopes: Spot[];
}

let furnishings: Furnishings | null = null;

/** Everything that stands on the promenade and along the axis walk. Nothing stands within 2.2 m of the axis (u = 0). */
export function promenadeFurnishings(): Furnishings {
  if (furnishings) return furnishings;
  const benches: BenchSpot[] = [];
  const lamps: Spot[] = [];
  const planters: Spot[] = [];
  const bins: Spot[] = [];
  const steles: Spot[] = [];
  const bollards: Spot[] = [];
  const telescopes: Spot[] = [];
  const VIEW = 0;
  const TO_PARK = Math.PI;

  // The rim strip: long backless benches and planters by turns, a lamp every 18 m where the sky is open.
  for (const side of [-1, 1]) {
    benches.push({ u: side * 5, v: RIM_STRIP_V, yaw: VIEW, backed: false });
    lamps.push({ u: side * 9, v: RIM_STRIP_V, yaw: 0 });
    planters.push({ u: side * 13, v: RIM_STRIP_V, yaw: 0 });
    benches.push({ u: side * 18.5, v: RIM_STRIP_V, yaw: VIEW, backed: false });
    bins.push({ u: side * 21.3, v: RIM_STRIP_V, yaw: 0 });
    planters.push({ u: side * 24, v: RIM_STRIP_V, yaw: 0 });
    lamps.push({ u: side * 27, v: RIM_STRIP_V, yaw: 0 });
  }
  CANOPY.ribs.forEach((ribs, c) => {
    const side = c === 0 ? -1 : 1;
    // Under a canopy: at the middle of each bay, counted from the open middle outwards.
    const inner = side < 0 ? ribs[ribs.length - 1] : ribs[0];
    for (let k = 0; k < ribs.length - 1; k++) {
      const u = inner + side * (CANOPY.bay / 2 + k * CANOPY.bay);
      if (k % 2 === 0) benches.push({ u, v: RIM_STRIP_V, yaw: VIEW, backed: false });
      else planters.push({ u, v: RIM_STRIP_V, yaw: 0 });
      if (k % 4 === 3) bins.push({ u: u + side * 2.5, v: RIM_STRIP_V, yaw: 0 });
    }
    // Past its outer end: the last of the promenade, open again.
    const outer = side < 0 ? ribs[0] : ribs[ribs.length - 1];
    planters.push({ u: outer + side * 4.6, v: RIM_STRIP_V, yaw: 0 });
    lamps.push({ u: outer + side * 9, v: RIM_STRIP_V, yaw: 0 });
    benches.push({ u: outer + side * 13, v: RIM_STRIP_V, yaw: VIEW, backed: false });
    lamps.push({ u: outer + side * 23, v: RIM_STRIP_V, yaw: 0 });

    // The park side under the canopy: benches with backs between the ribs, most looking out, some looking into the park.
    const walk = side < 0 ? -96 : 92;
    for (let k = 0; k < ribs.length - 1; k++) {
      const u = inner + side * (CANOPY.bay / 2 + k * CANOPY.bay);
      // The bay a walk comes in through is left clear.
      if (Math.abs(u - walk) < 1) continue;
      if (k % 3 === 2) bins.push({ u: u - side * 2.1, v: PARK_STRIP_V + 0.3, yaw: 0 });
      else benches.push({ u, v: PARK_STRIP_V, yaw: k % 3 === 0 ? VIEW : TO_PARK, backed: true });
    }
    steles.push({ u: walk + side * 2.1, v: 4.5, yaw: VIEW });
    for (const edge of [-1, 1]) bollards.push({ u: walk + edge * 1.8, v: PARK.promenade.v1 + 0.3, yaw: 0 });
  });

  // The park side of the open middle, either side of the axis walk.
  for (const side of [-1, 1]) {
    steles.push({ u: side * 3.05, v: 5.2, yaw: VIEW });
    benches.push({ u: side * 6.6, v: PARK_STRIP_V, yaw: VIEW, backed: true });
    bins.push({ u: side * 9.9, v: PARK_STRIP_V + 0.3, yaw: 0 });
    benches.push({ u: side * 13.2, v: PARK_STRIP_V, yaw: TO_PARK, backed: true });
    benches.push({ u: side * 19.8, v: PARK_STRIP_V, yaw: VIEW, backed: true });
    benches.push({ u: side * 26.4, v: PARK_STRIP_V, yaw: TO_PARK, backed: true });
  }

  // Low lights either side of the axis walk, every 6 m, just off its paving.
  const axis = PATHS.find((p) => p.name === 'axis walk');
  if (axis) {
    for (let k = 0; k < 7; k++) {
      const v = PARK.promenade.v1 + 0.4 + k * 6;
      const centre = v <= axis.points[1].v ? axis.points[1].u : axis.points[1].u + ((axis.points[2].u - axis.points[1].u) * (v - axis.points[1].v)) / (axis.points[2].v - axis.points[1].v);
      for (const side of [-1, 1]) bollards.push({ u: centre + side * (axis.width / 2 + 0.3), v, yaw: 0 });
    }
  }

  // Two viewers at the rail: one beside the axis, one a short walk west.
  telescopes.push({ u: 3, v: -7.72, yaw: -0.25 }, { u: -15.5, v: -7.72, yaw: 0.3 });

  furnishings = { benches, lamps, planters, bins, steles, bollards, telescopes };
  return furnishings;
}

// ── The slab bridge ────────────────────────────────────────────────────────

export const BRIDGE = {
  /** Slabs along the deck: twelve, 2.17 m by 3 m, 0.2 m thick. */
  slabs: 12,
  thick: 0.2,
  /** Piers under every other joint. */
  pierEvery: 2,
  /** The handrails stand this far in from the deck's edges (m), their tops 1.05 m above it. */
  railInset: 0.1,
  railH: 1.05
} as const;

// ── The steps of the rock path ─────────────────────────────────────────────

export const STEPS = {
  /** Treads are this wide (m): the path's level floor is 2.2 m, and its corners are rounded off inside that. */
  width: 1.9,
  /** The stone's thickness (m): what shows of it is its nosing. */
  thick: 0.24,
  /** A tread's top is level along the path; the ground under it is a ramp. No tread may span more rise than this (m), so none is more than 7 cm from the ramp. */
  maxRise: 0.11,
  /** No point of a tread's top may be further than this from the ground the walker's feet follow (m): the 7 cm asked for, less a hair. */
  keep: 0.068,
  /** Treads sit this far proud of the middle of their rise (m), so a level one clears the ground it lies on. */
  lift: 0.012,
  /** Where the path turns on a slope the ground falls across it, and a tread tilts with it: by this much at most, edge to edge (m). */
  maxTilt: 0.5,
  /** The goings a tread may have (m), longest first: long flags on the level, a steep flight's shallow treads at the other end. */
  goings: [1.2, 0.9, 0.7, 0.55, 0.45, 0.38, 0.32, 0.27, 0.23, 0.2, 0.17, 0.145, 0.125, 0.105],
  /** Handrail: its height above the treads, and how far out from the path's centre line it stands (m). */
  railH: 0.95,
  railOff: 0.86,
  /** A side gets a handrail where the land has fallen this much (m) five metres out from the centre line. */
  railDrop: 1
} as const;

/** A tread's top is given along this many lines across it, evenly spaced from its left edge to its right. */
export const TREAD_LINES = 5;

export interface Tread {
  /** The four corners in plan, (u, v): the near end's left and right, then the far end's right and left ("near" and "far" along the path). */
  corners: [[number, number], [number, number], [number, number], [number, number]];
  /**
   * The top's height above the valley floor (m) on each of TREAD_LINES lines
   * across it, left to right, at its near end and at its far end. A step is
   * level along the path (near and far the same); across it the stone follows
   * the ground, which falls a few centimetres where the path turns on a
   * slope. The slab over the stream has the path's own gentle fall along it.
   */
  near: number[];
  far: number[];
  /** Where it starts along the path, and its going (m). */
  s: number;
  going: number;
  /** Part of the one slab that carries the path across the stream. */
  overStream: boolean;
}

/** The height of a tread's top (m above the valley floor) at `along` (0 at its near end to 1 at its far end) and `across` (0 at its left edge to 1 at its right). */
export function treadTop(tread: Tread, along: number, across: number): number {
  const x = Math.max(0, Math.min(1, across)) * (TREAD_LINES - 1);
  const k = Math.min(TREAD_LINES - 2, Math.floor(x));
  const f = x - k;
  const near = tread.near[k] + (tread.near[k + 1] - tread.near[k]) * f;
  const far = tread.far[k] + (tread.far[k + 1] - tread.far[k]) * f;
  return near + (far - near) * Math.max(0, Math.min(1, along));
}

export interface RockSteps {
  treads: Tread[];
  /** Handrails: each a run of post tops, the rail running straight from one to the next. */
  rails: LinePoint[][];
  /** The path's length (m). */
  length: number;
}

interface Centre {
  u: number;
  v: number;
  /** The way along, unit length. */
  tu: number;
  tv: number;
}

/** A path's centre line with its corners rounded (each cut back `cut` metres), as points `step` metres apart. */
export function roundedLine(points: readonly { u: number; v: number }[], cut: number, step: number): Centre[] {
  const dense: [number, number][] = [[points[0].u, points[0].v]];
  for (let i = 1; i + 1 < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const c = points[i + 1];
    const la = Math.hypot(a.u - b.u, a.v - b.v);
    const lc = Math.hypot(c.u - b.u, c.v - b.v);
    const k = Math.min(cut, la * 0.45, lc * 0.45);
    const p: [number, number] = [b.u + ((a.u - b.u) / la) * k, b.v + ((a.v - b.v) / la) * k];
    const q: [number, number] = [b.u + ((c.u - b.u) / lc) * k, b.v + ((c.v - b.v) / lc) * k];
    for (let j = 0; j <= 10; j++) {
      const t = j / 10;
      dense.push([(1 - t) * (1 - t) * p[0] + 2 * (1 - t) * t * b.u + t * t * q[0], (1 - t) * (1 - t) * p[1] + 2 * (1 - t) * t * b.v + t * t * q[1]]);
    }
  }
  const last = points[points.length - 1];
  dense.push([last.u, last.v]);
  const along: number[] = [0];
  for (let i = 1; i < dense.length; i++) along.push(along[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const total = along[along.length - 1];
  const n = Math.max(1, Math.round(total / step));
  const out: Centre[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const want = (total * i) / n;
    while (k + 2 < dense.length && along[k + 1] < want) k++;
    const span = along[k + 1] - along[k] || 1;
    const f = Math.max(0, Math.min(1, (want - along[k]) / span));
    out.push({ u: dense[k][0] + (dense[k + 1][0] - dense[k][0]) * f, v: dense[k][1] + (dense[k + 1][1] - dense[k][1]) * f, tu: 0, tv: 0 });
  }
  for (let i = 0; i <= n; i++) {
    const a = out[Math.max(0, i - 1)];
    const b = out[Math.min(n, i + 1)];
    const len = Math.hypot(b.u - a.u, b.v - a.v) || 1;
    out[i].tu = (b.u - a.u) / len;
    out[i].tv = (b.v - a.v) / len;
  }
  return out;
}

/** A tread's ends are checked against the ground at this many places across (every 12 cm). */
const ACROSS_CHECKS = 16;
/** The centre line's spacing (m): fine enough that a 12 cm going is still several samples of ground. */
const LINE_STEP = 0.05;
/** The path's corners are cut back this far (m): the rounded line then stays 17 cm or less from the plan's, and a tread's ends stay on the path's level floor. */
const CORNER_CUT = 0.9;

let rockSteps: RockSteps | null = null;

/**
 * The rock path as stone treads: long flags where it is level, steps where it
 * climbs, each with a level top that is nowhere more than 7 cm from the ramp
 * the walker's feet follow (groundAt); one slab where the path crosses the
 * stream; and a handrail on the side the land falls away from.
 */
export function rockPathSteps(): RockSteps {
  if (rockSteps) return rockSteps;
  const path = PATHS.find((p) => p.name === 'rock path');
  if (!path) return (rockSteps = { treads: [], rails: [], length: 0 });
  const line = roundedLine(path.points, CORNER_CUT, LINE_STEP);
  const count = line.length;
  const length = (count - 1) * LINE_STEP;
  const at = (s: number) => {
    const x = Math.max(0, Math.min(count - 1, s / LINE_STEP));
    const i = Math.min(count - 2, Math.floor(x));
    const f = x - i;
    const a = line[i];
    const b = line[i + 1];
    const tu = a.tu + (b.tu - a.tu) * f;
    const tv = a.tv + (b.tv - a.tv) * f;
    const len = Math.hypot(tu, tv) || 1;
    return { u: a.u + (b.u - a.u) * f, v: a.v + (b.v - a.v) * f, tu: tu / len, tv: tv / len };
  };
  /** The point `off` metres to the left of the centre line at s. */
  const beside = (s: number, off: number): [number, number] => {
    const c = at(s);
    return [c.u - c.tv * off, c.v + c.tu * off];
  };
  const half = STEPS.width / 2;
  // The ground along five lines (the left edge to the right edge), read once: every tread is fitted to these
  // numbers. Where a deck carries the path (over the stream) the ground stood on is not the land.
  const LINES = TREAD_LINES;
  const OFFS = Array.from({ length: LINES }, (_, k) => half - (STEPS.width * k) / (LINES - 1));
  const profile = new Float64Array(count * LINES);
  const decked: [number, number][] = OFFS.map(() => [Infinity, -Infinity]);
  for (let i = 0; i < count; i++) {
    const c = line[i];
    for (let k = 0; k < LINES; k++) {
      const u = c.u - c.tv * OFFS[k];
      const v = c.v + c.tu * OFFS[k];
      const g = groundAt(u, v);
      profile[i * LINES + k] = g;
      if (Math.abs(g - terrainAt(u, v)) > 1e-4) {
        decked[k][0] = Math.min(decked[k][0], i * LINE_STEP);
        decked[k][1] = Math.max(decked[k][1], i * LINE_STEP);
      }
    }
  }
  const groundOn = (k: number, sAt: number) => {
    const x = Math.max(0, Math.min(count - 1, sAt / LINE_STEP));
    const i = Math.min(count - 2, Math.floor(x));
    return profile[i * LINES + k] + (profile[(i + 1) * LINES + k] - profile[i * LINES + k]) * (x - i);
  };
  // The ground's lowest and highest along each line from s0 to s1.
  const lo = OFFS.map(() => 0);
  const hi = OFFS.map(() => 0);
  const span = (s0: number, s1: number) => {
    for (let k = 0; k < LINES; k++) {
      lo[k] = Math.min(groundOn(k, s0), groundOn(k, s1));
      hi[k] = Math.max(groundOn(k, s0), groundOn(k, s1));
    }
    for (let i = Math.floor(s0 / LINE_STEP) + 1; i * LINE_STEP < s1; i++) {
      for (let k = 0; k < LINES; k++) {
        lo[k] = Math.min(lo[k], profile[i * LINES + k]);
        hi[k] = Math.max(hi[k], profile[i * LINES + k]);
      }
    }
  };
  // Does a tread from s0 to s1 keep to the ground? Along each line its top is level, at the middle of the
  // ground's rise there; it may not rise more than a tread can, nor twist more than a stone would be laid.
  const fits = (s0: number, s1: number) => {
    span(s0, s1);
    for (let k = 0; k < LINES; k++) if (hi[k] - lo[k] > STEPS.maxRise) return false;
    for (let k = 0; k + 1 < LINES; k++) if (Math.abs(lo[k] + hi[k] - lo[k + 1] - hi[k + 1]) / 2 > STEPS.maxTilt / (LINES - 1)) return false;
    return true;
  };

  // The five lines say nothing of the ground between them (the edge of the path's floor, the foot of a bank): a
  // tread is laid only if its two ends, where it is furthest from the ramp, keep to the ground all the way across.
  const keeps = (tread: Tread) => {
    const [a, b, c, d] = tread.corners;
    for (let j = 0; j <= ACROSS_CHECKS; j++) {
      const f = j / ACROSS_CHECKS;
      if (Math.abs(treadTop(tread, 0, f) - groundAt(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)) > STEPS.keep) return false;
      if (Math.abs(treadTop(tread, 1, f) - groundAt(d[0] + (c[0] - d[0]) * f, d[1] + (c[1] - d[1]) * f)) > STEPS.keep) return false;
    }
    return true;
  };
  const lay = (s0: number, going: number): Tread | null => {
    if (!fits(s0, s0 + going)) return null;
    const tops = lo.map((low, k) => (low + hi[k]) / 2 + STEPS.lift);
    const tread: Tread = { corners: [beside(s0, half), beside(s0, -half), beside(s0 + going, -half), beside(s0 + going, half)], near: tops, far: tops, s: s0, going, overStream: false };
    return keeps(tread) ? tread : null;
  };

  // The stream crosses the path on the skew, so the slab over it is skewed too: each of its ends runs from where
  // the deck starts on one edge of the path to where it starts on the other. Treads stop short of it and start
  // again past it; the two wedges left between are the stream's own banks.
  const crossed = decked.every((d) => d[1] > d[0]);
  const INSET = 0.1;
  const slab0 = crossed ? Math.min(...decked.map((d) => d[0])) - 0.05 : Infinity;
  const slab1 = crossed ? Math.max(...decked.map((d) => d[1])) + 0.05 : Infinity;

  // The path's first and last 1.6 m lie on the gravel of the pond loop it leaves and rejoins.
  const START = 1.6;
  const end = length - 1.6;
  const shortest = STEPS.goings[STEPS.goings.length - 1];
  const treads: Tread[] = [];
  let s = START;
  while (s < end - 1e-6) {
    if (crossed && s >= slab0 - 1e-6 && s < slab1) {
      // One slab, drawn in pieces that follow the path's edges round its bend and its gentle fall.
      const PIECES = 8;
      const from = decked.map((d) => d[0] + INSET);
      const to = decked.map((d) => d[1] - INSET);
      const tops = (f: number) => OFFS.map((_, k) => groundOn(k, from[k] + (to[k] - from[k]) * f) + STEPS.lift);
      const edge = (k: number, f: number) => beside(from[k] + (to[k] - from[k]) * f, OFFS[k]);
      for (let k = 0; k < PIECES; k++) {
        const a = k / PIECES;
        const b = (k + 1) / PIECES;
        treads.push({
          corners: [edge(0, a), edge(LINES - 1, a), edge(LINES - 1, b), edge(0, b)],
          near: tops(a),
          far: tops(b),
          s: slab0 + (slab1 - slab0) * a,
          going: (slab1 - slab0) / PIECES,
          overStream: true
        });
      }
      s = slab1;
      continue;
    }
    // A run of treads stops where the slab over the stream starts, and where the path ends.
    const limit = s < slab0 ? Math.min(slab0, end) : end;
    let tread: Tread | null = null;
    for (const g of STEPS.goings) {
      const going = Math.min(g, limit - s);
      // Never leave a sliver before the limit: take it in if the rise allows, or share the last stretch between two treads.
      const left = limit - (s + going);
      tread = left > 1e-6 && left < shortest ? (lay(s, limit - s) ?? lay(s, (limit - s) / 2)) : lay(s, going);
      if (tread) break;
    }
    if (!tread) {
      // No tread, however short, keeps to the ground here (the stream's banks, where the land steps up to its
      // bed): the rock is left bare for a pace.
      s += shortest;
      continue;
    }
    treads.push(tread);
    s += tread.going;
  }

  // The handrail. Most of the way the path is cut into the rock; on the two long climbs it rides a bank, and there
  // the side the land falls away from more gets a rail. Never both sides: the other is left open to step off.
  const RAIL_STEP = 0.5;
  const stations = Math.floor((end - START) / RAIL_STEP);
  const fall: [number[], number[]] = [[], []];
  const m = PARK.massif;
  for (let i = 0; i <= stations; i++) {
    const sAt = START + i * RAIL_STEP;
    const c = at(sAt);
    const here = groundAt(c.u, c.v);
    [1, -1].forEach((side, k) => {
      const [u, v] = beside(sAt, 5 * side);
      // The side facing away from the heart of the rock wins a tie.
      const away = (u - c.u) * (c.u - m.u) + (v - c.v) * (c.v - m.v) > 0 ? 0.05 : 0;
      fall[k].push(here - terrainAt(u, v) + away);
    });
  }
  const needs: boolean[] = [];
  for (let i = 0; i <= stations; i++) needs.push(Math.max(fall[0][i], fall[1][i]) > STEPS.railDrop);
  // Close gaps shorter than 6 m; a run that ends within 6 m of an end of the path goes on to it.
  const GAP = Math.round(6 / RAIL_STEP);
  for (let i = 0; i <= stations; i++) {
    if (needs[i]) continue;
    let j = i;
    while (j <= stations && !needs[j]) j++;
    if (j - i < GAP && (i > 0 || j <= stations) && needs.some((n) => n)) for (let k = i; k < j; k++) needs[k] = true;
    i = j;
  }
  const rails: LinePoint[][] = [];
  for (let i = 0; i <= stations; i++) {
    if (!needs[i]) continue;
    let j = i;
    while (j <= stations && needs[j]) j++;
    // Shorter than 6 m is not worth a rail.
    if (j - i >= GAP) {
      let left = 0;
      let right = 0;
      for (let k = i; k < j; k++) {
        left += Math.max(0, fall[0][k]);
        right += Math.max(0, fall[1][k]);
      }
      const side = left >= right ? 1 : -1;
      const s0 = START + i * RAIL_STEP + 0.15;
      const s1 = START + (j - 1) * RAIL_STEP - 0.15;
      // A post every 1.25 m or so, evenly along the run.
      const posts = Math.max(1, Math.round((s1 - s0) / 1.25));
      const run: LinePoint[] = [];
      for (let k = 0; k <= posts; k++) {
        const [u, v] = beside(s0 + ((s1 - s0) * k) / posts, STEPS.railOff * side);
        run.push({ u, v, h: groundAt(u, v) + STEPS.railH });
      }
      rails.push(run);
    }
    i = j;
  }

  rockSteps = { treads, rails, length };
  return rockSteps;
}

// ── The pavilion ───────────────────────────────────────────────────────────

export const PAVILION = {
  /** Ten columns in a ring of this radius (m), on a terrace of radius 6.5 m. */
  columns: 10,
  ringR: 5,
  /** The first column's bearing from the pavilion's centre (radians, from +u towards +v): set so the rock path comes in and goes out through the middle of a bay. */
  firstAt: (-19.9 * Math.PI) / 180,
  /** The roof, as (metres from the centre, metres above the terrace) from the eaves to the open eye in the middle. */
  roof: [[6.45, 3.28], [5.6, 3.62], [4.6, 3.98], [3.4, 4.38], [2.2, 4.72], [1.35, 4.9]] as readonly (readonly [number, number])[],
  /** A column's stem and the arm that carries the roof in to the eye; and the arm that carries the eaves. */
  inner: [[5, 0.42], [5.12, 1.6], [5.02, 2.7], [4.45, 3.5], [3.4, 4.08], [2.2, 4.46], [1.42, 4.68]] as readonly (readonly [number, number])[],
  outer: [[5.07, 2.15], [5.42, 2.82], [5.9, 3.14], [6.38, 3.16]] as readonly (readonly [number, number])[],
  /** Benches at the back, under the rock: their bearings, and how far out they stand (m). */
  benchAt: [(70.1 * Math.PI) / 180, (106.1 * Math.PI) / 180] as readonly number[],
  benchR: 4.2,
  /** Glass rails where the ground falls away, as runs of bearings (degrees) at this radius (m). */
  railR: 6.2,
  rails: [[-19.9, 38.1], [-73.9, -55.9]] as readonly (readonly [number, number])[]
} as const;

/** A pavilion column's place: its bearing, and where it stands. */
export function pavilionColumns() {
  const pv = PARK.pavilion;
  return Array.from({ length: PAVILION.columns }, (_, k) => {
    const bearing = PAVILION.firstAt + (k * 2 * Math.PI) / PAVILION.columns;
    return { bearing, u: pv.u + Math.cos(bearing) * PAVILION.ringR, v: pv.v + Math.sin(bearing) * PAVILION.ringR };
  });
}

/**
 * The pavilion's glass rails as lines of points on the terrace's edge, about
 * 1.2 m apart, each standing on the ground as it is there. A run that ends at
 * the way in turns back to the column beside it.
 */
export function pavilionRails(): LinePoint[][] {
  const pv = PARK.pavilion;
  const point = (r: number, degrees: number): LinePoint => {
    const a = (degrees * Math.PI) / 180;
    const u = pv.u + Math.cos(a) * r;
    const v = pv.v + Math.sin(a) * r;
    return { u, v, h: Math.min(pv.h, terrainAt(u, v)) };
  };
  return PAVILION.rails.map(([from, to], k) => {
    const panes = Math.max(1, Math.round((((to - from) * Math.PI) / 180) * PAVILION.railR / 1.2));
    const run: LinePoint[] = [];
    if (k === 0) run.push(point(PAVILION.ringR + 0.3, from));
    for (let i = 0; i <= panes; i++) run.push(point(PAVILION.railR, from + ((to - from) * i) / panes));
    if (k === 1) run.push(point(PAVILION.ringR + 0.3, to));
    return run;
  });
}

/** A bench in the pavilion: where it stands and which way it faces (towards the middle, and the valley beyond). */
export function pavilionBenches(): Spot[] {
  const pv = PARK.pavilion;
  return PAVILION.benchAt.map((bearing) => ({
    u: pv.u + Math.cos(bearing) * PAVILION.benchR,
    v: pv.v + Math.sin(bearing) * PAVILION.benchR,
    // A bench at yaw 0 faces −v; this one faces the centre.
    yaw: Math.atan2(Math.cos(bearing), Math.sin(bearing))
  }));
}

// ── What the walker bumps into ─────────────────────────────────────────────

const boxOf = (s: Spot, halfU: number, halfV: number): Blocker => ({ kind: 'box', u: s.u, v: s.v, halfU, halfV, yaw: s.yaw });
const postOf = (s: { u: number; v: number }, r: number): Blocker => ({ kind: 'post', u: s.u, v: s.v, r });

function wallsAlong(line: readonly { u: number; v: number }[], r: number, out: Blocker[]) {
  for (let i = 0; i + 1 < line.length; i++) out.push({ kind: 'wall', u0: line[i].u, v0: line[i].v, u1: line[i + 1].u, v1: line[i + 1].v, r });
}

/**
 * Everything solid that is built, for the walker. The rim's rail and wall are
 * the park's own (boundaryBlockers in ./park), drawn where those stand.
 */
export function furnitureBlockers(): Blocker[] {
  const out: Blocker[] = [];
  const f = promenadeFurnishings();
  for (const b of f.benches) out.push(boxOf(b, (b.backed ? BENCH.backed.length : BENCH.backless.length) / 2, (b.backed ? BENCH.backed.depth : BENCH.backless.depth) / 2));
  for (const l of f.lamps) out.push(postOf(l, 0.11));
  for (const p of f.planters) out.push(boxOf(p, PLANTER.length / 2, PLANTER.width / 2));
  for (const b of f.bins) out.push(postOf(b, BIN.r));
  for (const s of f.steles) out.push(boxOf(s, STELE.width / 2, STELE.thick / 2));
  for (const b of f.bollards) out.push(postOf(b, BOLLARD.r + 0.02));
  for (const t of f.telescopes) out.push(postOf(t, 0.2));

  for (const ribs of CANOPY.ribs) {
    for (const u of ribs) out.push({ kind: 'box', u, v: CANOPY.baseV, halfU: CANOPY.plinth.alongU / 2, halfV: CANOPY.plinth.alongV / 2, yaw: 0 });
  }

  const b = PARK.bridge;
  for (const side of [-1, 1]) {
    const v = b.v + side * (b.halfWidth - BRIDGE.railInset);
    out.push({ kind: 'wall', u0: b.u0, v0: v, u1: b.u1, v1: v, r: 0.04 });
  }

  for (const run of rockPathSteps().rails) wallsAlong(run, 0.04, out);

  for (const c of pavilionColumns()) out.push(postOf(c, 0.2));
  for (const s of pavilionBenches()) out.push(boxOf(s, BENCH.backed.length / 2, BENCH.backed.depth / 2));
  for (const run of pavilionRails()) wallsAlong(run, 0.05, out);

  return out;
}
