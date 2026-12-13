import * as THREE from 'three';
import { homeKit, matrixKit, spline, type Kit, type ProfilePoint, type Rgb, type Vec3 } from './furniture-kit';
import { METAL, METAL_TINT, STONE, STONE_TINT, TIMBER_TINT } from './furniture-materials';
import {
  BRIDGE,
  CANOPY,
  PAVILION,
  RAIL_HEIGHT,
  STEPS,
  TREAD_LINES,
  WALL_HEIGHT,
  glassLine,
  pavilionBenches,
  pavilionColumns,
  pavilionRails,
  promenadeFurnishings,
  rockPathSteps,
  treadTop,
  wallLine,
  type LinePoint,
  type Tread
} from './furniture-plan';
import { backedBench, backlessBench, bin, bollard, lamp, planter, stele, telescope, type Detail } from './furniture-pieces';
import { seeded } from './noise';
import { PARK, groundAt, terrainAt } from './park';

// The big pieces of what is built, drawn into a kit of Meshers (one per
// material) in the flat park's coordinates: the rim's rail and wall, the two
// canopies over the promenade, its furnishings, the slab bridge, the steps of
// the rock path and the pavilion. Where things stand comes from
// ./furniture-plan; here is only what they look like.

export interface BuildDetail extends Detail {
  /** Points along a curved rib (the canopy's, the pavilion's arms). */
  arc: number;
}

/** Clear toughened glass: the faintest green of its iron, seen through 21.5 mm of it. */
const GLASS_TINT: Rgb = [0.9, 0.97, 0.95];
/** A pane of the balustrade (m): its thickness, the gap left between two, its foot above the ground and its top below the handrail's (in the rail's slot). */
const PANE = { thick: 0.0215, gap: 0.012, foot: 0.1, below: 0.038 };
/** The handrail: a slotted brushed steel tube 48 mm across, its top at RAIL_HEIGHT. */
const HANDRAIL_R = 0.024;
/** The stone kerb the glass stands in: its half width and height (m). */
const KERB = { half: 0.16, h: 0.12 };

const tmp = new THREE.Matrix4();

// ── The rim ────────────────────────────────────────────────────────────────

/** The kerb the glass stands in, eased along both top edges: from the park side up, across and down the far side. */
const KERB_PROFILE: ProfilePoint[] = [
  { d: KERB.half, h: -0.03 },
  { d: KERB.half, h: KERB.h - 0.02 },
  { d: KERB.half - 0.02, h: KERB.h, soft: true },
  { d: -KERB.half + 0.02, h: KERB.h },
  { d: -KERB.half, h: KERB.h - 0.02, soft: true },
  { d: -KERB.half, h: 0.02 }
];

/** The brushed steel caps of the glazing channel, either side of the glass on the kerb's top. */
const CHANNEL_PROFILE: ProfilePoint[] = [
  { d: 0.036, h: KERB.h - 0.004 },
  { d: 0.036, h: KERB.h + 0.006 },
  { d: 0.03, h: KERB.h + 0.012, soft: true },
  { d: -0.03, h: KERB.h + 0.012 },
  { d: -0.036, h: KERB.h + 0.006, soft: true },
  { d: -0.036, h: KERB.h - 0.004 }
];

/**
 * The edge stone all round the hilltop: a band 0.56 m wide from the rail's
 * line out over the top of the retaining wall, with a 25 cm fascia down its
 * face, so the hilltop ends in one clean pale line.
 */
const EDGE_PROFILE: ProfilePoint[] = [
  { d: 0.02, h: -0.06 },
  { d: 0.02, h: 0.025 },
  { d: -0.54, h: 0.025, soft: true },
  { d: -0.56, h: 0.005 },
  { d: -0.56, h: -0.26 },
  { d: -0.49, h: -0.26 }
];

/** The parapet: walling in courses, under a coping 0.45 m wide with its arrises eased; its top 0.96 m up. */
const WALL_PROFILE: ProfilePoint[] = [
  { d: 0.19, h: -0.25, kind: STONE.ashlar },
  { d: 0.19, h: WALL_HEIGHT - 0.1, kind: STONE.lengths },
  { d: 0.228, h: WALL_HEIGHT - 0.1, kind: STONE.lengths },
  { d: 0.228, h: WALL_HEIGHT - 0.022, kind: STONE.lengths, soft: true },
  { d: 0.206, h: WALL_HEIGHT, kind: STONE.lengths },
  { d: -0.206, h: WALL_HEIGHT, kind: STONE.lengths, soft: true },
  { d: -0.228, h: WALL_HEIGHT - 0.022, kind: STONE.lengths },
  { d: -0.228, h: WALL_HEIGHT - 0.1, kind: STONE.lengths },
  { d: -0.19, h: WALL_HEIGHT - 0.1, kind: STONE.ashlar },
  { d: -0.19, h: 0.01, kind: STONE.ashlar }
];

/** A run of frameless glass along a line: kerb, panes, channel caps and handrail. The panes' tops are level at `top`. */
function glassRun(kit: Kit, line: readonly LinePoint[], top: number, detail: Detail, kerb = true) {
  const { stone, metal, glass } = kit;
  if (kerb) {
    stone.look(STONE_TINT.pale, STONE.lengths, 0.37);
    stone.sweep(line, KERB_PROFILE);
    metal.look(METAL_TINT.brushed, METAL.brushed, 0.2);
    metal.sweep(line, CHANNEL_PROFILE);
  }
  glass.look(GLASS_TINT, 0, 0);
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i];
    const b = line[i + 1];
    const len = Math.hypot(b.u - a.u, b.v - a.v);
    if (len < PANE.gap * 2) continue;
    const du = ((b.u - a.u) / len) * (PANE.gap / 2);
    const dv = ((b.v - a.v) / len) * (PANE.gap / 2);
    const a0: Vec3 = [a.u + du, a.h + PANE.foot, a.v + dv];
    const b0: Vec3 = [b.u - du, b.h + PANE.foot, b.v - dv];
    glass.pane(a0, b0, [b0[0], top - PANE.below, b0[2]], [a0[0], top - PANE.below, a0[2]], PANE.thick);
  }
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.55);
  metal.tube(
    line.map((p): Vec3 => [p.u, top - HANDRAIL_R, p.v]),
    HANDRAIL_R,
    detail.round
  );
}

/** The glass rail along the promenade's rim, the parapet round the rest of the hilltop, and the edge stone under both. */
export function drawRim(kit: Kit, detail: Detail) {
  homeKit(kit);
  const P = PARK.plateauH;
  const front = glassLine();
  const back = wallLine();
  const { stone } = kit;

  stone.look(STONE_TINT.pale, STONE.lengths, 0.61);
  stone.sweep([...front, ...back.slice(1, -1)], EDGE_PROFILE, true);

  glassRun(kit, front, P + RAIL_HEIGHT, detail);

  stone.look(STONE_TINT.wall, STONE.lengths, 0.13);
  stone.sweep(back, WALL_PROFILE);

  // Where the rail meets the wall, a pier: the wall's end and the rail's both stop against it.
  for (const p of [front[0], front[front.length - 1]]) {
    stone.look(STONE_TINT.wall, STONE.ashlar, 0.83);
    stone.box(p.u, P + 0.52, p.v, 0.5, 1.08, 0.5, 0.012, 1);
    stone.look(STONE_TINT.pale, STONE.honed, 0.29);
    stone.box(p.u, P + 1.1, p.v, 0.58, 0.08, 0.58, 0.018);
  }
}

// ── The canopies ───────────────────────────────────────────────────────────

/** The rib's outer chord: 0.34 m deep and 0.22 m wide at its foot, 0.12 m by 0.12 m at its lip. */
const ribDepth = (t: number) => 0.12 + 0.22 * (1 - t) ** 1.6;
const ribWidth = (t: number) => 0.12 + 0.1 * (1 - t) ** 1.4;
/** Its inner chord, slighter. */
const chordDepth = (t: number) => 0.11 + 0.06 * (1 - t);
const chordWidth = (t: number) => 0.1 + 0.035 * (1 - t);
/** The purlins: white tubes 70 mm across, on the ribs' backs, about every 1.6 m round the arch. */
const PURLIN_R = 0.035;
const PURLIN_STEP = 1.6;
/** Timber fins under the glass: 16 cm deep, 4 cm thick, every 0.36 m round the arch. */
const FIN = { depth: 0.16, thick: 0.04, step: 0.36 };
/** The glass of the canopy's roof: 17.5 mm laminated, in panes half a bay long. */
const ROOF_GLASS = 0.0175;

interface Arch {
  /** Points along the outer chord, (v, h above the paving), with the way along and out at each, and how far round (0 to 1). */
  v: number[];
  h: number[];
  tv: number[];
  th: number[];
  t: number[];
  /** Metres round the arch to each point. */
  s: number[];
}

function archOf(points: readonly (readonly [number, number])[], n: number): Arch {
  const path = spline(points.map(([v, h]): Vec3 => [0, h, v]), n);
  const arch: Arch = { v: [], h: [], tv: [], th: [], t: [], s: [] };
  let s = 0;
  path.forEach((p, i) => {
    if (i > 0) s += Math.hypot(p[1] - path[i - 1][1], p[2] - path[i - 1][2]);
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const len = Math.hypot(b[1] - a[1], b[2] - a[2]) || 1;
    arch.v.push(p[2]);
    arch.h.push(p[1]);
    arch.tv.push((b[2] - a[2]) / len);
    arch.th.push((b[1] - a[1]) / len);
    arch.s.push(s);
  });
  arch.t = arch.s.map((x) => x / s);
  return arch;
}

/** The point `s` metres round an arch: (v, h), the way out (away from the arch's inside) and how far round (0 to 1). */
function archAt(arch: Arch, s: number) {
  const last = arch.s.length - 1;
  let i = 0;
  while (i + 1 < last && arch.s[i + 1] < s) i++;
  const f = Math.max(0, Math.min(1, (s - arch.s[i]) / (arch.s[i + 1] - arch.s[i] || 1)));
  const tv = arch.tv[i] + (arch.tv[i + 1] - arch.tv[i]) * f;
  const th = arch.th[i] + (arch.th[i + 1] - arch.th[i]) * f;
  const len = Math.hypot(tv, th) || 1;
  return {
    v: arch.v[i] + (arch.v[i + 1] - arch.v[i]) * f,
    h: arch.h[i] + (arch.h[i + 1] - arch.h[i]) * f,
    // Out is the way along turned a right angle: up over the crest, towards the park at the foot.
    ov: th / len,
    oh: -tv / len,
    t: arch.t[i] + (arch.t[i + 1] - arch.t[i]) * f
  };
}

/**
 * The two canopies: white ribs every 6 m springing from stone plinths on the
 * park side and arching 7.15 m up over the promenade to a lip above the rail;
 * purlins on their backs; a glass roof from the knee to the lip; and timber
 * fins under the glass that throw a ladder of shade across the walk.
 */
export function drawCanopies(kit: Kit, detail: BuildDetail, quality: 'low' | 'medium' | 'high') {
  homeKit(kit);
  const P = PARK.plateauH;
  const { metal, stone, timber, glass } = kit;
  const random = seeded(77);
  const outer = CANOPY.outer.map(([v, h], i): [number, number] => (i === 0 ? [v, 0.44] : [v, h]));
  const arch = archOf(outer, detail.arc);
  const total = arch.s[arch.s.length - 1];
  // The glass starts at the knee: the point of the arch nearest the plan's fourth.
  const knee = CANOPY.outer[3];
  let sKnee = 0;
  let best = Infinity;
  for (let i = 0; i < arch.s.length; i++) {
    const d = Math.hypot(arch.v[i] - knee[0], arch.h[i] - knee[1]);
    if (d < best) {
      best = d;
      sKnee = arch.s[i];
    }
  }
  const purlins = Math.max(2, Math.round((total - sKnee) / PURLIN_STEP));
  const stations = Array.from({ length: purlins + 1 }, (_, k) => archAt(arch, sKnee + ((total - 0.05 - sKnee) * k) / purlins));

  for (const ribs of CANOPY.ribs) {
    for (const u of ribs) {
      metal.look(METAL_TINT.white, METAL.white, random());
      metal.ribbon(spline(outer.map(([v, h]): Vec3 => [u, P + h, v]), detail.arc), [1, 0, 0], ribDepth, ribWidth, 0.022);
      metal.ribbon(spline(CANOPY.inner.map(([v, h]): Vec3 => [u, P + h, v]), Math.round(detail.arc * 0.7)), [1, 0, 0], chordDepth, chordWidth, 0.018);
      const { alongU, alongV, h } = CANOPY.plinth;
      stone.look(STONE_TINT.pale, STONE.honed, random());
      stone.box(u, P + h / 2 - 0.02, CANOPY.baseV, alongU, h + 0.04, alongV, 0.018);
      metal.look(METAL_TINT.brushed, METAL.brushed, random());
      metal.box(u, P + h + 0.012, CANOPY.baseV, alongU - 0.12, 0.024, alongV - 0.2, 0.004);
    }
    const u0 = ribs[0];
    const u1 = ribs[ribs.length - 1];

    // Purlins along the canopy's length, riding on the ribs' backs.
    metal.look(METAL_TINT.white, METAL.white, 0.5);
    for (const st of stations) {
      const lift = ribDepth(st.t) / 2 + PURLIN_R;
      const line: Vec3[] = [];
      line.push([u0 - 0.2, P + st.h + st.oh * lift, st.v + st.ov * lift]);
      for (const u of ribs) line.push([u, P + st.h + st.oh * lift, st.v + st.ov * lift]);
      line.push([u1 + 0.2, P + st.h + st.oh * lift, st.v + st.ov * lift]);
      metal.tube(line, PURLIN_R, Math.max(6, detail.round - 4));
    }

    // The glass, on the purlins: each bay in two panes along the promenade, one per purlin spacing round the arch.
    glass.look(GLASS_TINT, 0, 0);
    for (let k = 0; k + 1 < stations.length; k++) {
      const a = stations[k];
      const b = stations[k + 1];
      const la = ribDepth(a.t) / 2 + PURLIN_R * 2 + ROOF_GLASS / 2;
      const lb = ribDepth(b.t) / 2 + PURLIN_R * 2 + ROOF_GLASS / 2;
      const ha = P + a.h + a.oh * la;
      const va = a.v + a.ov * la;
      const hb = P + b.h + b.oh * lb;
      const vb = b.v + b.ov * lb;
      const edges = [u0 - 0.2, ...ribs.slice(1, -1).flatMap((u, i) => [(u + ribs[i]) / 2, u]), (u1 + ribs[ribs.length - 2]) / 2, u1 + 0.2];
      for (let j = 0; j + 1 < edges.length; j++) {
        const x0 = edges[j] + 0.004;
        const x1 = edges[j + 1] - 0.004;
        glass.pane([x0, ha, va - 0.004 * Math.sign(va - vb)], [x1, ha, va - 0.004 * Math.sign(va - vb)], [x1, hb, vb], [x0, hb, vb], ROOF_GLASS);
      }
    }

    // Timber fins between the ribs, square to the glass.
    const fins = Math.floor((total - 0.3 - sKnee) / FIN.step);
    const finStep = quality === 'low' ? 2 : 1;
    for (let k = 0; k <= fins; k += finStep) {
      const st = archAt(arch, sKnee + 0.15 + k * FIN.step);
      const lift = ribDepth(st.t) / 2 - FIN.depth / 2 + 0.03;
      const angle = Math.atan2(st.ov, st.oh);
      for (let j = 0; j + 1 < ribs.length; j++) {
        const a = ribs[j] + ribWidth(st.t) / 2 + 0.01;
        const b = ribs[j + 1] - ribWidth(st.t) / 2 - 0.01;
        tmp.makeRotationX(angle).setPosition((a + b) / 2, P + st.h + st.oh * lift, st.v + st.ov * lift);
        timber.setMatrix(tmp);
        timber.look(TIMBER_TINT.fin, 0, random());
        timber.box(0, 0, 0, b - a, FIN.depth, FIN.thick, 0, 0);
      }
    }
    timber.home();
  }
}

// ── The promenade's furnishings ────────────────────────────────────────────

/** The lowest ground under a round foot of radius r at (u, v): a thing stood there sinks in a little and never floats. */
function footAt(u: number, v: number, r: number) {
  let h = groundAt(u, v);
  for (let k = 0; k < 6; k++) h = Math.min(h, groundAt(u + Math.cos((k * Math.PI) / 3) * r, v + Math.sin((k * Math.PI) / 3) * r));
  return h;
}

export function drawFurnishings(kit: Kit, detail: Detail) {
  const f = promenadeFurnishings();
  f.benches.forEach((b, i) => (b.backed ? backedBench : backlessBench)(kit, b.u, b.v, groundAt(b.u, b.v), b.yaw, 1000 + i));
  for (const l of f.lamps) lamp(kit, l.u, l.v, footAt(l.u, l.v, 0.12), detail);
  f.planters.forEach((p, i) => planter(kit, p.u, p.v, groundAt(p.u, p.v), p.yaw, 2000 + i, detail));
  for (const b of f.bins) bin(kit, b.u, b.v, footAt(b.u, b.v, 0.24), detail);
  for (const s of f.steles) stele(kit, s.u, s.v, footAt(s.u, s.v, 0.3), s.yaw);
  for (const b of f.bollards) bollard(kit, b.u, b.v, footAt(b.u, b.v, 0.07) - 0.01, detail);
  for (const t of f.telescopes) telescope(kit, t.u, t.v, groundAt(t.u, t.v), t.yaw, detail);
  homeKit(kit);
}

// ── The slab bridge ────────────────────────────────────────────────────────

/**
 * The bridge in front of the fall: twelve riven slabs 2.17 m by 3 m and 20 cm
 * thick, their tops at the deck's height, on stone piers under every other
 * joint; a brushed steel rail along each side.
 */
export function drawBridge(kit: Kit, detail: Detail) {
  homeKit(kit);
  const b = PARK.bridge;
  const { stone, metal } = kit;
  const random = seeded(311);
  const span = (b.u1 - b.u0) / BRIDGE.slabs;
  const top = b.deckH;
  const width = b.halfWidth * 2;
  for (let k = 0; k < BRIDGE.slabs; k++) {
    const u0 = b.u0 + k * span + 0.005;
    const u1 = b.u0 + (k + 1) * span - 0.005;
    stone.look(STONE_TINT.tread, STONE.riven, random());
    stone.box((u0 + u1) / 2, top - BRIDGE.thick / 2, b.v, u1 - u0, BRIDGE.thick, width, 0.012, 0);
  }
  // Piers where the slabs cross water; where they lie on the banks the ground carries them.
  for (let k = 0; k <= BRIDGE.slabs; k += BRIDGE.pierEvery) {
    const u = b.u0 + k * span;
    let bed = Infinity;
    for (const dv of [-1.2, 0, 1.2]) for (const du of [-0.25, 0.25]) bed = Math.min(bed, terrainAt(u + du, b.v + dv));
    const under = top - BRIDGE.thick;
    if (bed > under - 0.06) continue;
    stone.look(STONE_TINT.wall, STONE.ashlar, random());
    const foot = bed - 0.3;
    stone.box(u, (foot + under) / 2, b.v, 0.5, under - foot, width - 0.4, 0.02, 1);
  }
  // The rails: posts at every joint, a handrail on top and two rails between.
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.4);
  for (const side of [-1, 1]) {
    const v = b.v + side * (b.halfWidth - BRIDGE.railInset);
    for (let k = 0; k <= BRIDGE.slabs; k++) {
      const u = b.u0 + k * span + (k === 0 ? 0.05 : k === BRIDGE.slabs ? -0.05 : 0);
      metal.box(u, top + (BRIDGE.railH - 0.03) / 2, v, 0.05, BRIDGE.railH - 0.03, 0.016, 0.004, 1);
    }
    // A point at every joint, so the bars follow the hull's curve.
    const along = (h: number) => Array.from({ length: BRIDGE.slabs + 1 }, (_, k): Vec3 => [b.u0 + 0.02 + ((b.u1 - b.u0 - 0.04) * k) / BRIDGE.slabs, top + h, v]);
    metal.tube(along(BRIDGE.railH - 0.021), 0.021, detail.round);
    for (const h of [0.36, 0.7]) metal.tube(along(h), 0.008, Math.max(5, detail.round / 2));
  }
}

// ── The steps of the rock path ─────────────────────────────────────────────

/** The joint left between two treads (m): half of it is taken off each end of every tread that does not run on into the next. */
const TREAD_JOINT = 0.01;

function treadPoint(t: Tread, along: number, across: number, trim = [0, 0]): Vec3 {
  const [a, b, c, d] = t.corners;
  const nu = a[0] + (b[0] - a[0]) * across;
  const nv = a[1] + (b[1] - a[1]) * across;
  const fu = d[0] + (c[0] - d[0]) * across;
  const fv = d[1] + (c[1] - d[1]) * across;
  const len = Math.hypot(fu - nu, fv - nv) || 1;
  // Ends pulled in by `trim` metres (near, far), as a fraction of the tread's going there.
  const f = trim[0] / len + (1 - (trim[0] + trim[1]) / len) * along;
  return [nu + (fu - nu) * f, treadTop(t, along, across), nv + (fv - nv) * f];
}

/**
 * One stone of the path: its top as the plan gives it (level along the path,
 * following the ground across it), its sides 24 cm deep into the ground.
 * `ends` says which of its ends show (the slab over the stream is drawn in
 * pieces that share their ends).
 */
function tread(kit: Kit, t: Tread, seed: number, near: boolean, far: boolean) {
  const { stone } = kit;
  stone.look(STONE_TINT.tread, STONE.riven, seed);
  const lines = TREAD_LINES - 1;
  const down = STEPS.thick;
  // A nosing is eased 12 mm, so the edge of each step catches the light.
  const EASE = 0.012;
  const joint = TREAD_JOINT / 2;
  const end = [near ? joint : 0, far ? joint : 0];
  const flat = [near ? joint + EASE : 0, far ? joint + EASE : 0];
  const [a, b, c, d] = t.corners;
  const along: Vec3 = [(d[0] + c[0] - a[0] - b[0]) / 2, 0, (d[1] + c[1] - a[1] - b[1]) / 2];
  const across: Vec3 = [(b[0] + c[0] - a[0] - d[0]) / 2, 0, (b[1] + c[1] - a[1] - d[1]) / 2];
  const lift = (p: Vec3, dy: number): Vec3 => [p[0], p[1] + dy, p[2]];
  const P = (at: number, f: number, trim: number[]) => treadPoint(t, at, f, trim);
  for (let k = 0; k < lines; k++) {
    const f0 = k / lines;
    const f1 = (k + 1) / lines;
    stone.faceTowards(P(0, f0, flat), P(0, f1, flat), P(1, f1, flat), P(1, f0, flat), [0, 1, 0]);
    for (const [at, show, sign] of [[0, near, -1], [1, far, 1]] as const) {
      if (!show) continue;
      const out: Vec3 = [along[0] * sign, 0, along[2] * sign];
      stone.faceTowards(P(at, f0, flat), P(at, f1, flat), lift(P(at, f1, end), -EASE), lift(P(at, f0, end), -EASE), [out[0], 1, out[2]]);
      stone.faceTowards(lift(P(at, f0, end), -EASE), lift(P(at, f1, end), -EASE), lift(P(at, f1, end), -down), lift(P(at, f0, end), -down), out);
    }
  }
  for (const [f, sign] of [[0, -1], [1, 1]] as const) {
    stone.faceTowards(P(0, f, end), P(1, f, end), lift(P(1, f, end), -down), lift(P(0, f, end), -down), [across[0] * sign, 0, across[2] * sign]);
  }
}

/** The rock path: its stone treads, the slab over the stream, and its handrails where the land falls away. */
export function drawRockSteps(kit: Kit, detail: Detail) {
  homeKit(kit);
  const { treads, rails } = rockPathSteps();
  const random = seeded(911);
  const slabSeed = random();
  treads.forEach((t, i) => {
    if (t.overStream) {
      const prev = treads[i - 1];
      const next = treads[i + 1];
      tread(kit, t, slabSeed, !prev?.overStream, !next?.overStream);
    } else tread(kit, t, random(), true, true);
  });
  const { metal } = kit;
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.8);
  for (const run of rails) {
    for (const p of run) metal.tube([[p.u, groundAt(p.u, p.v) - 0.15, p.v], [p.u, p.h - 0.02, p.v]], 0.022, Math.max(6, detail.round - 2));
    metal.tube(run.map((p): Vec3 => [p.u, p.h, p.v]), 0.024, detail.round);
  }
}

// ── The pavilion ───────────────────────────────────────────────────────────

/** The pavilion's column-and-arm: 0.26 m deep at its foot, 0.12 m where it meets the eye's ring. */
const armDepth = (t: number) => 0.12 + 0.14 * (1 - t) ** 1.3;
const armWidth = (t: number) => 0.1 + 0.1 * (1 - t) ** 1.3;
/** The roof's shell, top to soffit (m). */
const ROOF_THICK = 0.13;

/**
 * The pavilion on the rock terrace: ten white columns in a ring 10 m across,
 * each forking into an arm that carries the roof in to its open eye and one
 * that carries the eaves; a shallow roof, white above and timber below; two
 * benches at the back under the rock; glass where the terrace's edge falls
 * away.
 */
export function drawPavilion(kit: Kit, detail: BuildDetail) {
  homeKit(kit);
  const pv = PARK.pavilion;
  const H = pv.h;
  const { metal, stone, timber } = kit;
  const random = seeded(523);
  for (const c of pavilionColumns()) {
    const ca = Math.cos(c.bearing);
    const sa = Math.sin(c.bearing);
    const at = ([r, h]: readonly [number, number]): Vec3 => [pv.u + ca * r, H + h, pv.v + sa * r];
    const side: Vec3 = [-sa, 0, ca];
    metal.look(METAL_TINT.white, METAL.white, random());
    metal.ribbon(spline(PAVILION.inner.map(at), detail.arc), side, armDepth, armWidth, 0.02);
    metal.ribbon(spline(PAVILION.outer.map(at), Math.round(detail.arc / 3)), side, (t) => 0.15 - 0.05 * t, (t) => 0.13 - 0.03 * t, 0.016);
    // Its plinth, turned square to the ring.
    tmp.makeRotationY(-c.bearing).setPosition(c.u, H, c.v);
    matrixKit(kit, tmp);
    stone.look(STONE_TINT.pale, STONE.honed, random());
    stone.box(0, 0.2, 0, 0.46, 0.44, 0.4, 0.016);
    metal.look(METAL_TINT.brushed, METAL.brushed, random());
    metal.box(0, 0.43, 0, 0.32, 0.02, 0.26, 0.004);
    homeKit(kit);
  }
  // The roof: a shallow cone rising to its open eye, white above, hardwood boards below.
  const sides = detail.round * 4;
  const roof = PAVILION.roof;
  metal.look(METAL_TINT.white, METAL.white, 0.4);
  metal.lathe(roof.map(([r, h]): [number, number] => [r, H + h]), sides, pv.u, pv.v);
  const eaves = roof[0];
  const eye = roof[roof.length - 1];
  metal.lathe([[eaves[0], H + eaves[1] - ROOF_THICK], [eaves[0], H + eaves[1]]], sides, pv.u, pv.v);
  metal.lathe([[eye[0], H + eye[1]], [eye[0], H + eye[1] - ROOF_THICK]], sides, pv.u, pv.v);
  timber.look(TIMBER_TINT.fin, 0, 0.47);
  timber.lathe([...roof].reverse().map(([r, h]): [number, number] => [r, H + h - ROOF_THICK]), sides, pv.u, pv.v);
  // The ring beam round the eye, where the arms meet.
  metal.look(METAL_TINT.white, METAL.white, 0.6);
  const ring: Vec3[] = [];
  const end = PAVILION.inner[PAVILION.inner.length - 1];
  for (let k = 0; k < sides; k++) ring.push([pv.u + Math.cos((k / sides) * Math.PI * 2) * end[0], H + end[1], pv.v + Math.sin((k / sides) * Math.PI * 2) * end[0]]);
  metal.tube(ring, 0.075, detail.round, true);

  pavilionBenches().forEach((s, i) => backedBench(kit, s.u, s.v, groundAt(s.u, s.v), s.yaw, 4000 + i));
  homeKit(kit);
  for (const run of pavilionRails()) glassRun(kit, run, H + RAIL_HEIGHT, detail);
}
