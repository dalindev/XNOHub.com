import { cellRandom, fbm2, seeded } from './noise';
import { PARK, insideOutline, insideWater, rockAt, terrainAt } from './park';
import { inVista, mayPlant, plantTrees, slopeAt, trunkRadius, type Planting, type TreeSpot } from './plants-place';

// What grows under the trees: the plan of the park's low planting, as plain
// numbers in unrolled coordinates (./park), the same on every machine.
//
//   - the planting strip behind the promenade, in front of its clipped hedge:
//     drifts of lavender, cosmos and fountain grass, and azaleas clipped into
//     mounds, set out in rows, the tallest at the back, nothing over a metre;
//   - azaleas and ferns at the feet of the groves and the belt;
//   - reedmace standing in the pond's shallows and irises at its edge, in runs
//     with gaps, leaving the near shore open where the axis walk arrives;
//   - ferns and cushions of moss in the wet ground round the plunge pool and
//     along the stream above the fall;
//   - rough shrubs on the bank below the rim.
//
// ./plants-low turns the plan into plants.

export type LowKind = 'shrub' | 'lavender' | 'cosmos' | 'fountain' | 'reed' | 'iris' | 'fern' | 'moss' | 'rough';

export interface LowSpec {
  /** Real height (m): the least, and the range above it. */
  tall: readonly [number, number];
  /** How wide a plant is, for its height. */
  wide: number;
  /** The rule of place it keeps (whyNot in ./plants-place). */
  sort: Planting;
  /** How many shapes of it are made (./plants-low). */
  variants: number;
  /** It is drawn no further off than this (m): it is a few pixels across by then. */
  seen: number;
}

export const LOW: Record<LowKind, LowSpec> = {
  // Kurume azaleas clipped to mounds: 0.6 to 0.95 m tall, half as wide again.
  shrub: { tall: [0.6, 0.35], wide: 1.5, sort: 'low', variants: 3, seen: 240 },
  // English lavender in flower, planted close so the plants run together: 0.45 to 0.6 m.
  lavender: { tall: [0.45, 0.15], wide: 1.6, sort: 'low', variants: 2, seen: 110 },
  // White cosmos, 0.65 to 0.9 m.
  cosmos: { tall: [0.65, 0.25], wide: 0.9, sort: 'low', variants: 2, seen: 110 },
  // Fountain grass, arching: 0.6 to 0.85 m.
  fountain: { tall: [0.6, 0.25], wide: 1.25, sort: 'low', variants: 2, seen: 140 },
  // Reedmace standing in the shallows, 1.5 to 2.2 m, in beds of clumps 0.6 to 0.9 m across.
  reed: { tall: [1.5, 0.7], wide: 0.4, sort: 'reed', variants: 2, seen: 300 },
  // Japanese water iris at the water's edge, 0.6 to 0.8 m.
  iris: { tall: [0.6, 0.2], wide: 0.8, sort: 'reed', variants: 2, seen: 170 },
  // Shuttlecock ferns in the spray of the fall: 0.55 to 0.9 m.
  fern: { tall: [0.55, 0.35], wide: 1.5, sort: 'fern', variants: 2, seen: 120 },
  // Cushions of moss on the wet rock: 8 to 18 cm high, five times as wide.
  moss: { tall: [0.08, 0.1], wide: 5, sort: 'fern', variants: 2, seen: 90 },
  // Rough shrubs on the bank below the rim, 1 to 1.8 m: seen only from the rim, from no further than the promenade's length.
  rough: { tall: [1, 0.8], wide: 1.4, sort: 'bank', variants: 2, seen: 240 }
};

export interface LowSpot {
  kind: LowKind;
  u: number;
  v: number;
  /** The ground at its foot (m above the valley floor). */
  h: number;
  yaw: number;
  /** How tall it stands (m). */
  tall: number;
  variant: number;
}

/** How near two low plants may stand, as a share of the sum of their half-widths: they grow into each other a little. */
const MINGLE = 0.72;
/** A low plant keeps this far from a trunk's bark (m). */
const TRUNK_CLEAR = 0.35;
/** The near shore is left open where the axis walk arrives at the pond (u from, u to, v below): the first view of the water and the fall. */
const SHORE_VIEW = { u0: -24, u1: 14, v1: 66 } as const;
/** The rows of the planting strip, back to front (v, m): in front of the hedge, behind the promenade's edge. */
const STRIP_ROWS = [10.9, 9.55, 8.2, 6.95] as const;
/** The strip's themes, back row first; the middle 36 m either side of the axis is lavender only, a quiet foreground. */
const THEMES: readonly (readonly LowKind[])[] = [
  ['shrub', 'shrub', 'lavender', 'lavender'],
  ['fountain', 'fountain', 'cosmos', 'lavender'],
  ['cosmos', 'cosmos', 'lavender', 'lavender'],
  ['shrub', 'fountain', 'fountain', 'lavender']
];
/** Planting distance along a row for each kind (m). */
const SPACING: Partial<Record<LowKind, number>> = { shrub: 1.25, lavender: 0.66, cosmos: 0.58, fountain: 0.9 };
/** The hedge's gaps to step through (u, m): the way from them to the promenade is kept clear, 1.4 m either side. */
const STEP_THROUGH = [-62, -31, 31, 62] as const;

/** Is (u, v) a place where this low plant may grow? The rules of place, and the extra ones of the low planting. */
export function mayGrow(kind: LowKind, u: number, v: number): boolean {
  const spec = LOW[kind];
  if (!mayPlant(spec.sort, u, v)) return false;
  // Nothing over a metre in the view up the axis walk.
  if (spec.tall[0] + spec.tall[1] > 1 && inVista(u, v)) return false;
  const wet = insideWater(u, v);
  // Reedmace stands in the water; irises at its edge, their feet dry or barely wet.
  if (kind === 'reed' && (wet < 0.25 || wet > 1.3)) return false;
  if (kind === 'iris' && (wet < -0.8 || wet > 0.15)) return false;
  if ((kind === 'reed' || kind === 'iris') && u > SHORE_VIEW.u0 && u < SHORE_VIEW.u1 && v < SHORE_VIEW.v1) return false;
  // Nothing out of the plunge pool: its edge is rock, and the fall's.
  if ((kind === 'reed' || kind === 'iris') && Math.hypot(u - PARK.plunge.u, v - PARK.plunge.v) < PARK.plunge.r + 3) return false;
  if (kind === 'fern' && slopeAt(u, v) > 1.25) return false;
  if (kind === 'moss' && slopeAt(u, v) > 0.95) return false;
  return true;
}

/** Discs already planted, filed by 2 m squares, for spacing. */
class Taken {
  private cells = new Map<number, number[]>();
  private key = (i: number, j: number) => (i + 1000) * 4096 + (j + 1000);
  add(u: number, v: number, r: number) {
    const k = this.key(Math.floor(u / 2), Math.floor(v / 2));
    const list = this.cells.get(k);
    if (list) list.push(u, v, r);
    else this.cells.set(k, [u, v, r]);
  }
  /** Is a disc of radius r at (u, v) clear of every disc filed, each shrunk to `share` of its own and this one's radii? */
  clear(u: number, v: number, r: number, share: number, reach = 3) {
    const i0 = Math.floor((u - reach) / 2);
    const i1 = Math.floor((u + reach) / 2);
    const j0 = Math.floor((v - reach) / 2);
    const j1 = Math.floor((v + reach) / 2);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const list = this.cells.get(this.key(i, j));
        if (!list) continue;
        for (let k = 0; k < list.length; k += 3) if (Math.hypot(list[k] - u, list[k + 1] - v) < (list[k + 2] + r) * share) return false;
      }
    }
    return true;
  }
}

function makeLow(): LowSpot[] {
  const rand = seeded(4471);
  const spots: LowSpot[] = [];
  const taken = new Taken();
  const trunks = new Taken();
  for (const t of plantTrees()) trunks.add(t.u, t.v, trunkRadius(t.kind, t.height, t.variant) + TRUNK_CLEAR);

  /** Plant one if the rules, the trunks and the neighbours allow; `tall` defaults to a seeded height in the kind's range. */
  const put = (kind: LowKind, u: number, v: number, tall?: number) => {
    const spec = LOW[kind];
    const t = tall ?? spec.tall[0] + rand() * spec.tall[1];
    const r = (t * spec.wide) / 2;
    if (!mayGrow(kind, u, v)) return false;
    if (!trunks.clear(u, v, r * 0.5, 1)) return false;
    if (!taken.clear(u, v, r, kind === 'moss' ? 1 : MINGLE)) return false;
    taken.add(u, v, r);
    spots.push({ kind, u, v, h: terrainAt(u, v), yaw: rand() * Math.PI * 2, tall: t, variant: Math.floor(rand() * spec.variants) });
    return true;
  };

  // The planting strip: bays 7 to 12 m long along it, each planted in rows to a theme.
  for (let u0 = -PARK.promenade.halfU + 1.5; u0 < PARK.promenade.halfU - 1.5; ) {
    const len = 7 + rand() * 5;
    const mid = u0 + len / 2;
    const theme = Math.abs(mid) < 18 ? (['lavender', 'lavender', 'lavender', 'lavender'] as const) : THEMES[Math.floor(cellRandom(Math.round(mid), 3, 17) * THEMES.length)];
    STRIP_ROWS.forEach((rowV, row) => {
      const kind = theme[row];
      const step = SPACING[kind] ?? 1;
      // Rows are staggered, so the plants of one stand between those of the next.
      for (let u = u0 + step * (row % 2 ? 0.5 : 0.15); u < Math.min(u0 + len, PARK.promenade.halfU - 1.5); u += step * (0.88 + rand() * 0.24)) {
        if (STEP_THROUGH.some((g) => Math.abs(u - g) < 1.4)) continue;
        put(kind, u + (rand() - 0.5) * 0.2, rowV + (rand() - 0.5) * 0.35);
      }
    });
    u0 += len;
  }

  // At the feet of the groves and the belt: azaleas on the lawn side, ferns in the shade.
  const feet = (t: TreeSpot, shrubs: number, ferns: number) => {
    for (let k = 0; k < shrubs; k++) {
      const a = rand() * Math.PI * 2;
      const d = trunkRadius(t.kind, t.height, t.variant) + 1.2 + rand() * 1.8;
      put('shrub', t.u + Math.cos(a) * d, t.v + Math.sin(a) * d);
    }
    for (let k = 0; k < ferns; k++) {
      const a = rand() * Math.PI * 2;
      const d = 0.9 + rand() * 2.2;
      put('fern', t.u + Math.cos(a) * d, t.v + Math.sin(a) * d);
    }
  };
  for (const t of plantTrees()) {
    const r = cellRandom(Math.round(t.u * 7), Math.round(t.v * 7), 29);
    if (t.group === 'grove') feet(t, r < 0.55 ? 1 + Math.floor(rand() * 3) : 0, t.kind === 'light' && r > 0.35 ? 2 + Math.floor(rand() * 3) : 0);
    else if (t.group === 'belt') feet(t, r < 0.4 ? 1 + Math.floor(rand() * 2) : 0, r > 0.65 ? 2 : 0);
  }

  // The pond's margin: round from its middle to the shore every metre and a half; runs of reeds in the water, of irises at the edge.
  const { pond, plunge } = PARK;
  const toPlunge = Math.atan2(plunge.v - pond.v, plunge.u - pond.u);
  for (let a = 0, n = 0; a < Math.PI * 2; n++) {
    let lo = 0;
    let hi = 90;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      if (insideWater(pond.u + Math.cos(a) * mid, pond.v + Math.sin(a) * mid) > 0) lo = mid;
      else hi = mid;
    }
    const step = 1.45 / Math.max(lo, 10);
    // Round the neck to the plunge pool the bridge crosses: rock and paving, nothing grows.
    let off = Math.abs(a - toPlunge);
    off = Math.min(off, Math.PI * 2 - off);
    if (off > 0.32) {
      const drift = fbm2(n / 9, 0.5, 2, 77);
      const cu = Math.cos(a);
      const cv = Math.sin(a);
      // Along the shore (s, m), either side of the line out from the middle.
      const along = (s: number) => s + (rand() - 0.5) * 0.25;
      if (drift > 0) {
        // A bed of reedmace two clumps deep, standing in 0.35 to 1.2 m of water.
        for (let k = 0; k < 4; k++) {
          const d = lo - 0.35 - (k % 2) * 0.5 - rand() * 0.35;
          const s = along((k - 1.5) * 0.48);
          put('reed', pond.u + cu * d - cv * s, pond.v + cv * d + cu * s);
        }
      } else if (drift > -0.3) {
        for (let k = 0; k < 2; k++) {
          const d = lo + 0.05 + rand() * 0.6;
          const s = along((k - 0.5) * 1.2);
          put('iris', pond.u + cu * d - cv * s, pond.v + cv * d + cu * s);
        }
      }
    }
    a += step;
  }

  // The fall: ferns in the wet ground round the plunge pool and along the stream, moss on the rock among them.
  const { spring, lip } = PARK.stream;
  const su = lip.u - spring.u;
  const sv = lip.v - spring.v;
  for (let u = -18; u <= 28; u += 1.3) {
    for (let v = 104; v <= 152; v += 1.3) {
      const pu = u + (cellRandom(Math.round(u * 3), Math.round(v * 3), 41) - 0.5) * 1.1;
      const pv = v + (cellRandom(Math.round(u * 3), Math.round(v * 3), 43) - 0.5) * 1.1;
      // The fall's own face is bare.
      if (Math.abs(pu - lip.u) < 6.5 && pv > 120 && pv < lip.v + 1.5) continue;
      const t = Math.max(0, Math.min(1, ((pu - spring.u) * su + (pv - spring.v) * sv) / (su * su + sv * sv)));
      const fromStream = Math.hypot(pu - (spring.u + su * t), pv - (spring.v + sv * t));
      const fromPool = Math.hypot(pu - plunge.u, pv - plunge.v) - plunge.r;
      // How wet the ground is: spray round the pool, seepage along the stream.
      const wet = Math.max(1 - Math.max(0, fromPool) / 9, 1 - Math.max(0, fromStream - 1) / 3.5);
      if (wet <= 0 || cellRandom(Math.round(pu * 5), Math.round(pv * 5), 47) > wet * 0.95) continue;
      const onRock = rockAt(pu, pv) > 0.35;
      if (onRock && cellRandom(Math.round(pu * 5), Math.round(pv * 5), 53) < 0.6) {
        put('moss', pu, pv);
        if (rand() < 0.5) put('moss', pu + (rand() - 0.5) * 0.9, pv + (rand() - 0.5) * 0.9);
      } else put('fern', pu, pv);
    }
  }

  // The bank below the rim: rough shrubs between the bank's young trees. Under the promenade, where the visitor looks
  // down on it, they stand down the whole slope, 2.5 to 38 m out from the rim, massed in drifts 10 to 25 m across with
  // rough grass between, as a bank is planted rather than dotted evenly over; elsewhere sparse, near its top.
  const o = PARK.outline;
  const bankTrees = new Taken();
  for (const t of plantTrees()) if (t.bank) bankTrees.add(t.u, t.v, 1.6);
  const rim = o.v - o.halfV;
  for (let u = -(o.halfU - o.corner); u <= o.halfU - o.corner; u += 2.5) {
    for (let out = 2.5; out < 38; out += 2.9) {
      const pu = u + (cellRandom(Math.round(u * 3), Math.round(out * 3), 67) - 0.5) * 2;
      const pv = rim - out - (cellRandom(Math.round(u * 3), Math.round(out * 3), 71) - 0.5) * 2.4;
      const drift = fbm2(pu / 17, pv / 13, 2, 83) + (cellRandom(Math.round(u * 3), Math.round(out * 3), 73) - 0.5) * 0.25;
      if (drift > 0.1 && bankTrees.clear(pu, pv, 0.8, 1)) put('rough', pu, pv);
    }
  }
  for (let a = 0, k = 0; a < Math.PI * 2; k++) {
    const du = Math.cos(a);
    const dv = Math.sin(a);
    const out = 2.5 + rand() * 6.5;
    let lo = 0;
    let hi = 260;
    for (let j = 0; j < 20; j++) {
      const mid = (lo + hi) / 2;
      if (insideOutline(o.u + du * mid, o.v + dv * mid) > -out) lo = mid;
      else hi = mid;
    }
    const pu = o.u + du * lo;
    const pv = o.v + dv * lo;
    // The front's straight run is planted above.
    const front = pv < rim && Math.abs(pu - o.u) < o.halfU - o.corner;
    if (!front && bankTrees.clear(pu, pv, 0.8, 1)) put('rough', pu, pv);
    a += (pv < 4 ? 3.2 : 7.5 + cellRandom(k, 5, 61) * 5) / lo;
  }

  return spots;
}

let low: LowSpot[] | null = null;

/** Every low plant of the park. The same list each time. */
export function plantLow(): readonly LowSpot[] {
  low ??= makeLow();
  return low;
}
