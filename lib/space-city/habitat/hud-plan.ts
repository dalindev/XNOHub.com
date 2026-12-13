import { SUN_DIR } from './light';
import { smoothstep } from './noise';
import { PARK, inStream, insideOutline, insideWater, pathAt, rockAt, terrainAt, type PathKind } from './park';

// The park's plan as a small picture, for the visitor's map: one cell to the
// metre, read off the same functions the ground is built from (./park), so
// the map cannot disagree with the place. It is drawn as it is seen from
// above with down-valley at the top: spinward (+u) is then to the right, as
// it is for a visitor who faces down the valley on arriving.
//
// Edges are not stair-stepped: the plan gives distances to the water's edge,
// to a path's edge and to the hilltop's outline, and a cell on an edge takes a
// share of each side.

/** How far past the hilltop's outline the picture reaches, for the bank falling away (m). */
const MARGIN_M = 5;

const o = PARK.outline;

/** The picture's frame: its top-left corner in unrolled metres, and its size in cells. */
export const PLAN = {
  /** Metres to a cell. */
  cellM: 1,
  /** The left edge is anti-spinward, the top edge down-valley. */
  u0: o.u - o.halfU - MARGIN_M,
  v0: o.v - o.halfV - MARGIN_M,
  cols: 2 * (o.halfU + MARGIN_M),
  rows: 2 * (o.halfV + MARGIN_M)
} as const;

/** Where (u, v) is in the picture, in cells from its top-left corner. */
export function planXY(u: number, v: number, out: [number, number] = [0, 0]) {
  out[0] = (u - PLAN.u0) / PLAN.cellM;
  out[1] = (v - PLAN.v0) / PLAN.cellM;
  return out;
}

type RGB = readonly [number, number, number];

/** The map's colours (sRGB, 0 to 255): quiet ones, to sit on a dark glass panel. */
export const PLAN_COLOURS = {
  lawn: [88, 126, 78],
  planting: [56, 92, 64],
  paving: [208, 201, 186],
  gravel: [186, 168, 132],
  steps: [214, 198, 166],
  rock: [132, 128, 122],
  shallows: [92, 158, 190],
  deep: [38, 92, 138],
  stream: [128, 192, 218],
  deck: [236, 229, 212],
  rail: [228, 234, 238],
  fall: [246, 251, 255],
  bank: [40, 64, 46]
} as const satisfies Record<string, RGB>;

const PATH_COLOUR: Record<PathKind, RGB> = { paved: PLAN_COLOURS.paving, gravel: PLAN_COLOURS.gravel, steps: PLAN_COLOURS.steps };

/** How the ground lies at a cell, for shading it: its slope (rise over run) towards +u and +v, and whether a 5 m contour runs through. */
export interface Relief {
  gu: number;
  gv: number;
  contour: boolean;
}

const FLAT: Relief = { gu: 0, gv: 0, contour: false };

/** The share of a cell covered by something whose edge is `off` metres away (negative: the cell's middle is inside it). */
const cover = (off: number) => Math.max(0, Math.min(1, 0.5 - off / PLAN.cellM));

const c: [number, number, number] = [0, 0, 0];
const water: [number, number, number] = [0, 0, 0];
/** Lay a colour over what is there, covering `share` of the cell. */
const lay = (colour: RGB, share: number) => {
  if (share <= 0) return;
  c[0] += (colour[0] - c[0]) * share;
  c[1] += (colour[1] - c[1]) * share;
  c[2] += (colour[2] - c[2]) * share;
};

/** Towards the park's sun, as (u, h, v): 32° up at the head of the valley, a little to spinward. */
const SUN = [SUN_DIR.x, SUN_DIR.y, SUN_DIR.z] as const;

/**
 * The colour of the plan at (u, v), written to `out` at `at` as four bytes
 * (red, green, blue, opacity). Layers go on from the bottom up in the order
 * the plan itself has them (see surfaceAt), with the pavilion's terrace and
 * the bridge's deck, which the plan has no surface for, on top.
 */
export function planColour(u: number, v: number, out: Uint8ClampedArray | number[], at = 0, relief: Relief = FLAT) {
  const inside = insideOutline(u, v);
  if (inside <= -MARGIN_M) {
    out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0;
    return;
  }
  const onTop = cover(-inside);
  let alpha = 1;
  if (onTop <= 0) {
    // Off the hilltop: the planted bank, fading out as it drops away.
    c[0] = PLAN_COLOURS.bank[0];
    c[1] = PLAN_COLOURS.bank[1];
    c[2] = PLAN_COLOURS.bank[2];
    alpha = 0.6 * (1 - smoothstep(0, MARGIN_M, -inside));
  } else {
    // Lawn or rock, lit by the park's own sun: slopes that face down-valley are bright, the backs of the rock dark.
    c[0] = PLAN_COLOURS.lawn[0];
    c[1] = PLAN_COLOURS.lawn[1];
    c[2] = PLAN_COLOURS.lawn[2];
    const rock = v > PARK.stripV ? smoothstep(0.2, 0.5, rockAt(u, v)) : 0;
    lay(PLAN_COLOURS.rock, rock);
    const facing = (SUN[1] - SUN[0] * relief.gu - SUN[2] * relief.gv) / Math.hypot(relief.gu, relief.gv, 1) / SUN[1];
    const lit = (0.58 + 0.42 * Math.max(0, Math.min(2.1, facing))) * (relief.contour ? 1 - 0.2 * rock : 1);
    c[0] *= lit;
    c[1] *= lit;
    c[2] *= lit;

    lay(PLAN_COLOURS.planting, cover(v - PARK.stripV));
    lay(PLAN_COLOURS.paving, cover(v - PARK.promenade.v1));
    if (inStream(u, v) >= 0) lay(PLAN_COLOURS.stream, 1);
    const path = pathAt(u, v, PLAN.cellM);
    if (path) lay(PATH_COLOUR[path.path.kind], cover(path.off));
    const pv = PARK.pavilion;
    lay(PLAN_COLOURS.paving, cover(Math.hypot(u - pv.u, v - pv.v) - pv.r));

    const wet = insideWater(u, v);
    if (wet > -PLAN.cellM) {
      // Deeper blue towards the middle, as the bed falls away over the first 9 m from the edge.
      const depth = smoothstep(0, 9, wet);
      const sh = PLAN_COLOURS.shallows;
      const dp = PLAN_COLOURS.deep;
      water[0] = sh[0] + (dp[0] - sh[0]) * depth;
      water[1] = sh[1] + (dp[1] - sh[1]) * depth;
      water[2] = sh[2] + (dp[2] - sh[2]) * depth;
      lay(water, cover(-wet));
    }
    // The fall: white water from the lip down the face to the pool, 2 m wide.
    const { lip } = PARK.stream;
    lay(PLAN_COLOURS.fall, cover(Math.max(Math.abs(u - lip.u) - 1, lip.v - 3 - v, v - lip.v)));
    const b = PARK.bridge;
    lay(PLAN_COLOURS.deck, cover(Math.max(b.u0 - u, u - b.u1, Math.abs(v - b.v) - b.halfWidth)));
    // The rail round the rim: a pale line just inside the outline.
    lay(PLAN_COLOURS.rail, 0.7 * cover(Math.abs(inside - 0.6) - 0.35));

    if (onTop < 1) {
      // On the outline itself: part hilltop, part bank.
      const k = 1 - onTop;
      c[0] += (PLAN_COLOURS.bank[0] - c[0]) * k;
      c[1] += (PLAN_COLOURS.bank[1] - c[1]) * k;
      c[2] += (PLAN_COLOURS.bank[2] - c[2]) * k;
      alpha = onTop + 0.6 * k;
    }
  }
  out[at] = Math.round(c[0]);
  out[at + 1] = Math.round(c[1]);
  out[at + 2] = Math.round(c[2]);
  out[at + 3] = Math.round(alpha * 255);
}

export interface PlanRaster {
  cols: number;
  rows: number;
  /** Four bytes a cell (red, green, blue, opacity), row by row from the down-valley edge. */
  data: Uint8ClampedArray<ArrayBuffer>;
  done: boolean;
  /** Do up to `budgetMs` of the drawing (at least one row); true once all of it is done. */
  work(budgetMs: number): boolean;
}

/** Contours on the rock are this far apart in height (m). */
const CONTOUR_M = 5;

/**
 * The whole picture, made a slice at a time so that it never holds up a
 * frame: about 0.3 s of work in all. `now` is the clock the slices are timed
 * by (milliseconds).
 */
export function makePlanRaster(now: () => number = () => performance.now()): PlanRaster {
  const { cols, rows, cellM, u0, v0 } = PLAN;
  const data = new Uint8ClampedArray(cols * rows * 4);
  // Heights at the cells' middles, with one more cell all round for the slopes at the edge.
  const wide = cols + 2;
  const heights = new Float32Array(wide * (rows + 2));
  const relief: Relief = { gu: 0, gv: 0, contour: false };
  const level = (h: number) => Math.floor(h / CONTOUR_M);
  let row = 0;

  const heightRow = (j: number) => {
    const v = v0 + (j - 0.5) * cellM;
    for (let i = 0; i < wide; i++) {
      const u = u0 + (i - 0.5) * cellM;
      // Off the hilltop nothing is shaded: the wall's 5 m drop would only draw a hard line round it.
      heights[j * wide + i] = insideOutline(u, v) > 0 ? terrainAt(u, v) : PARK.plateauH;
    }
  };
  const colourRow = (j: number) => {
    const v = v0 + (j + 0.5) * cellM;
    for (let i = 0; i < cols; i++) {
      const k = (j + 1) * wide + i + 1;
      const h = heights[k];
      relief.gu = (heights[k + 1] - heights[k - 1]) / (2 * cellM);
      relief.gv = (heights[k + wide] - heights[k - wide]) / (2 * cellM);
      relief.contour = level(h) !== level(heights[k + 1]) || level(h) !== level(heights[k + wide]);
      planColour(u0 + (i + 0.5) * cellM, v, data, (j * cols + i) * 4, relief);
    }
  };

  const raster: PlanRaster = {
    cols,
    rows,
    data,
    done: false,
    work(budgetMs: number) {
      const until = now() + budgetMs;
      while (!raster.done) {
        if (row < rows + 2) heightRow(row);
        else colourRow(row - rows - 2);
        row++;
        raster.done = row >= rows + 2 + rows;
        if (now() >= until) break;
      }
      return raster.done;
    }
  };
  return raster;
}

let shared: PlanRaster | null = null;

/** The one picture of the plan, shared by every display that asks: the park is the same park each time. */
export const planRaster = () => (shared ??= makePlanRaster());

/** The longest round length (m) whose bar fits in `maxPx` at `pxPerM` pixels to the metre. */
export function scaleBar(pxPerM: number, maxPx: number) {
  const metres = [200, 100, 50, 20, 10].find((m) => m * pxPerM <= maxPx) ?? 5;
  return { metres, px: metres * pxPerM };
}
