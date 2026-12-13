import type { Quality } from './light';
import { PARK, insideOutline, insideWater, pathAt, rockAt, terrainAt } from './park';

// The shape of the hilltop's ground, as triangles. It is the park's plan
// (./park) and nothing else: every corner stands on terrainAt(), and the
// squares are as small as they must be for the rest to stay within a
// centimetre or two of it, so feet neither float nor sink. Where the lawn
// rolls they are a metre across; on the dead-level promenade, eight; along the
// water's edge, the rock's foot and the hilltop's rim, 25 cm, and there the
// corners are moved onto the line itself, so the shore, the foot of the rock
// and the rim are drawn as clean lines and not as the zigzag of a grid.
//
// No three.js here: numbers in, numbers out, so it is tested as numbers.

/** The mesh's reach in unrolled metres: the hilltop, and its banks down to the valley floor all round. */
export const GROUND_BOX = { u0: -208, u1: 208, v0: -84, v1: 292 } as const;
/** The largest square (m). Every other is this halved some number of times. */
const ROOT_M = 8;
/** How wide the retaining wall under the hilltop's edge is in plan (m): the 5 m drop in shape(), ./park. */
const WALL_M = 0.5;
/** Squares are the finest this far either side of the rim and of the wall's foot (m), and of the water's edge. */
const EDGE_BAND_M = 0.5;
const SHORE_BAND_M = 0.75;
/** A square whose four corners all carry more rock than this is the rock's to draw (m). */
export const ROCK_CUT_M = 0.6;
/** Rock deeper than this is hidden under the rock's own surface (m). */
export const ROCK_COVER_M = 0.2;
/** Where the rock begins: its foot is the line where it has risen this far out of the lawn (m). */
export const ROCK_FOOT_M = 0.02;
/** Squares that are part rock and part not are no larger than this (m); squares deep in the rock, which are thrown away, this. */
const ROCK_EDGE_M = 0.5;
const ROCK_HEART_M = 2;
/** The hilltop has rock only inside this box (m): the massif, the pavilion's shelf, the banks that carry the paths. */
export const ROCK_BOX = { u0: -64, u1: 88, v0: 88, v1: 204 } as const;
/** Where the pond is deeper than a visitor can wade, this far in from its edge (m), the bed need not be so exact. */
const DEEP_M = 3.5;
/** Ground lower than this is the valley floor, which the hull draws (m); there the mesh dives under it. */
const FLOOR_M = 0.02;
const DIVE_M = -1.5;
/** The mesh is cut into pieces this size (m), so that what is behind the eye is not drawn. */
const PIECE_M = { u: 104, v: 94 } as const;

export interface GroundDetail {
  /** The finest square (m): ROOT_M halved a whole number of times. */
  finestM: number;
  /** How far the mesh may stand off the plan where people walk (m), measured at the middle of a square and of its sides. */
  toleranceM: number;
  /** The same for the banks, at their top; it loosens down the slope, which nobody comes near. */
  bankToleranceM: number;
}

export const GROUND_DETAIL: Record<Quality, GroundDetail> = {
  low: { finestM: 0.5, toleranceM: 0.02, bankToleranceM: 0.3 },
  medium: { finestM: 0.5, toleranceM: 0.015, bankToleranceM: 0.2 },
  high: { finestM: 0.25, toleranceM: 0.012, bankToleranceM: 0.12 }
};

export interface GroundPiece {
  /** Corners as (u, h, v): drawn flat, to be bent onto the hull (see bendGeometry in ./frame). */
  position: Float32Array;
  /** Unit normals in the same axes. */
  normal: Float32Array;
  index: Uint32Array;
}

export interface GroundMesh {
  pieces: GroundPiece[];
  vertices: number;
  triangles: number;
}

/** Central difference of a plan function, for moving a corner square onto one of its level lines. */
function slopeOf(f: (u: number, v: number) => number, u: number, v: number): [number, number] {
  const E = 1e-3;
  return [(f(u + E, v) - f(u - E, v)) / (2 * E), (f(u, v + E) - f(u, v - E)) / (2 * E)];
}

const SIDES = [1, 0, -1, 0, 0, 1, 0, -1];

/**
 * Which way to cut a square with corners a, b (a's neighbour along u), c (along v) and d (opposite a) into two
 * triangles, given which side of a line each corner is on (0: on it). True cuts from a to d, false from b to c,
 * null if the line does not say: a cut never crosses the line, and runs along it where two corners are on it.
 */
export function cutFor(a: number, b: number, c: number, d: number): boolean | null {
  if (a * d < 0) return false;
  if (b * c < 0) return true;
  if (b === 0 && c === 0 && (a !== 0 || d !== 0)) return false;
  if (a === 0 && d === 0 && (b !== 0 || c !== 0)) return true;
  return null;
}

export function buildGround(detail: GroundDetail): GroundMesh {
  const s = detail.finestM;
  const levels = Math.round(Math.log2(ROOT_M / s));
  const rootsU = (GROUND_BOX.u1 - GROUND_BOX.u0) / ROOT_M;
  const rootsV = (GROUND_BOX.v1 - GROUND_BOX.v0) / ROOT_M;
  // The finest squares' corners: a lattice over the whole box. Only the corners that are used are ever worked out.
  const NU = (rootsU << levels) + 1;
  const NV = (rootsV << levels) + 1;
  const uOf = (i: number) => GROUND_BOX.u0 + i * s;
  const vOf = (j: number) => GROUND_BOX.v0 + j * s;

  const heights = new Float32Array(NU * NV).fill(NaN);
  const heightAt = (i: number, j: number) => {
    const k = j * NU + i;
    let h = heights[k];
    if (h !== h) {
      h = terrainAt(uOf(i), vOf(j));
      heights[k] = h;
    }
    return h;
  };

  const ri0 = Math.round((ROCK_BOX.u0 - GROUND_BOX.u0) / s);
  const ri1 = Math.round((ROCK_BOX.u1 - GROUND_BOX.u0) / s);
  const rj0 = Math.round((ROCK_BOX.v0 - GROUND_BOX.v0) / s);
  const rj1 = Math.round((ROCK_BOX.v1 - GROUND_BOX.v0) / s);
  const rw = ri1 - ri0 + 1;
  const rocks = new Float32Array(rw * (rj1 - rj0 + 1)).fill(NaN);
  const rockOn = (i: number, j: number) => {
    if (i < ri0 || i > ri1 || j < rj0 || j > rj1) return 0;
    const k = (j - rj0) * rw + (i - ri0);
    let r = rocks[k];
    if (r !== r) {
      r = rockAt(uOf(i), vOf(j));
      rocks[k] = r;
    }
    return r;
  };

  // Which squares are divided in four, size by size from the largest.
  const widths: number[] = [];
  const divided: Uint8Array[] = [];
  for (let l = 0; l < levels; l++) {
    widths.push(rootsU << l);
    divided.push(new Uint8Array((rootsU << l) * (rootsV << l)));
  }
  const todo: number[] = [];
  const divide = (level: number, i: number, j: number) => {
    const k = j * widths[level] + i;
    if (divided[level][k]) return;
    divided[level][k] = 1;
    // A square's neighbours may be twice its size and no more, so the seams between sizes can be closed: the
    // neighbours of this one must exist at its own size.
    if (level > 0) {
      if (i > 0) divide(level - 1, (i - 1) >> 1, j >> 1);
      if (i < widths[level] - 1) divide(level - 1, (i + 1) >> 1, j >> 1);
      if (j > 0) divide(level - 1, i >> 1, (j - 1) >> 1);
      if (j < (rootsV << level) - 1) divide(level - 1, i >> 1, (j + 1) >> 1);
    }
    if (level + 1 < levels) {
      for (let c = 0; c < 4; c++) todo.push(level + 1, 2 * i + (c & 1), 2 * j + (c >> 1));
    }
  };

  const sample = new Float64Array(9);
  const rock = new Float64Array(9);
  /** Must this square be divided? */
  const wants = (level: number, i: number, j: number) => {
    const n = 1 << (levels - level);
    const half = n >> 1;
    const i0 = i * n;
    const j0 = j * n;
    const size = n * s;
    const reach = size * Math.SQRT1_2;
    const uc = uOf(i0 + half);
    const vc = vOf(j0 + half);
    const inside = insideOutline(uc, vc);
    // The rim, the wall under it and the water's edge: the finest squares, whose corners are then put on the edge.
    if (inside > -WALL_M - EDGE_BAND_M - reach && inside < EDGE_BAND_M + reach) return true;
    let wet = -Infinity;
    if (inside > 0) {
      wet = insideWater(uc, vc);
      // insideWater() is metres only roughly: it changes by up to 1.6 for a metre across the ground.
      if (Math.abs(wet) < SHORE_BAND_M + 1.6 * reach) return true;
    }

    // Nine places: the corners, the middles of the sides, the centre, row by row.
    const rocky = i0 + n >= ri0 && i0 <= ri1 && j0 + n >= rj0 && j0 <= rj1;
    if (rocky) {
      let cut = 0;
      let risen = 0;
      for (let k = 0; k < 9; k++) {
        rock[k] = rockOn(i0 + (k % 3) * half, j0 + Math.floor(k / 3) * half);
        if (rock[k] > ROCK_CUT_M) cut++;
        if (rock[k] > ROCK_FOOT_M) risen++;
      }
      // All rock: not drawn here, so only fine enough to be sure of that. The rock's foot runs through: the
      // finest, so the corners can be put on it. Part of it the rock's to draw: fine, to follow where that ends.
      if (cut === 9) return size > ROCK_HEART_M;
      if (risen > 0 && risen < 9) return true;
      if (cut > 0 && size > ROCK_EDGE_M) return true;
    }
    let top = -Infinity;
    for (let k = 0; k < 9; k++) {
      sample[k] = heightAt(i0 + (k % 3) * half, j0 + Math.floor(k / 3) * half);
      top = Math.max(top, sample[k]);
    }
    if (top <= FLOOR_M) return false;

    let tolerance = detail.toleranceM;
    let least = s;
    if (inside < -reach) {
      tolerance = detail.bankToleranceM * (1 - inside / 32);
      least = 1;
    } else if (wet - 1.6 * reach > DEEP_M) {
      tolerance = 0.04;
      least = 1;
    }
    if (size <= least) return false;

    // How far the true ground is from a flat square's, at the middle of each side and (for the better of the
    // two ways of cutting the square into triangles) at the centre. Places under the rock do not count.
    const seen = (k: number) => !rocky || rock[k] <= ROCK_COVER_M;
    let off = 0;
    if (seen(1)) off = Math.max(off, Math.abs(sample[1] - (sample[0] + sample[2]) / 2));
    if (seen(3)) off = Math.max(off, Math.abs(sample[3] - (sample[0] + sample[6]) / 2));
    if (seen(5)) off = Math.max(off, Math.abs(sample[5] - (sample[2] + sample[8]) / 2));
    if (seen(7)) off = Math.max(off, Math.abs(sample[7] - (sample[6] + sample[8]) / 2));
    if (seen(4)) off = Math.max(off, Math.min(Math.abs(sample[4] - (sample[0] + sample[8]) / 2), Math.abs(sample[4] - (sample[2] + sample[6]) / 2)));
    if (off > tolerance) return true;
    // A large square is looked at in its quarters too, so nothing narrow slips between the nine.
    if (size >= 2 && n >= 4) {
      const q = n >> 2;
      for (let c = 0; c < 4; c++) {
        const a = c & 1;
        const b = c >> 1;
        const qi = i0 + (a ? 3 : 1) * q;
        const qj = j0 + (b ? 3 : 1) * q;
        if (rocky && rockOn(qi, qj) > ROCK_FOOT_M) return true;
        const flat =
          (sample[0] * (a ? 1 : 3) * (b ? 1 : 3) + sample[2] * (a ? 3 : 1) * (b ? 1 : 3) + sample[6] * (a ? 1 : 3) * (b ? 3 : 1) + sample[8] * (a ? 3 : 1) * (b ? 3 : 1)) /
          16;
        if (Math.abs(heightAt(qi, qj) - flat) > tolerance) return true;
      }
    }
    return false;
  };

  for (let j = 0; j < rootsV; j++) for (let i = 0; i < rootsU; i++) todo.push(0, i, j);
  while (todo.length) {
    const j = todo.pop()!;
    const i = todo.pop()!;
    const level = todo.pop()!;
    if (wants(level, i, j)) divide(level, i, j);
  }

  /** Call `visit` for every square that is not divided. */
  const eachLeaf = (visit: (level: number, i: number, j: number) => void) => {
    const down = (level: number, i: number, j: number) => {
      if (level < levels && divided[level][j * widths[level] + i]) {
        for (let c = 0; c < 4; c++) down(level + 1, 2 * i + (c & 1), 2 * j + (c >> 1));
      } else {
        visit(level, i, j);
      }
    };
    for (let j = 0; j < rootsV; j++) for (let i = 0; i < rootsU; i++) down(0, i, j);
  };

  // The corners of the finest squares are the ones that may be moved onto a line.
  const fine = new Uint8Array(NU * NV);
  eachLeaf((level, i, j) => {
    if (level < levels) return;
    fine[j * NU + i] = fine[j * NU + i + 1] = fine[(j + 1) * NU + i] = fine[(j + 1) * NU + i + 1] = 1;
  });

  // Corners, each made once. Close to the rim, the wall's foot, the water's edge or the rock's foot a corner is
  // moved onto it: no further than half a square, so no triangle is turned over.
  const SNAP = s * 0.51;
  const ids = new Int32Array(NU * NV).fill(-1);
  const position: number[] = [];
  /** Corners on the hilltop's rim: their normal is the hilltop's, not the wall's below. */
  const rim: number[] = [];
  /** Lattice corners that were moved onto the rock's foot. */
  const footed = new Uint8Array(NU * NV);
  const vertexOf = (i: number, j: number) => {
    const k = j * NU + i;
    if (ids[k] >= 0) return ids[k];
    let u = uOf(i);
    let v = vOf(j);
    let h = NaN;
    /** How much rock stands on the ground where the corner ends up (m). */
    let r = rockOn(i, j);
    const id = position.length / 3;
    const inside = fine[k] ? insideOutline(u, v) : Infinity;
    const line = Math.abs(inside) <= SNAP ? 0 : Math.abs(inside + WALL_M) <= SNAP ? -WALL_M : NaN;
    if (line === line) {
      const [gu, gv] = slopeOf(insideOutline, u, v);
      const g = Math.hypot(gu, gv) || 1;
      u -= ((inside - line) * gu) / g;
      v -= ((inside - line) * gv) / g;
      if (line === 0) {
        // The rim belongs to the hilltop: its height is the ground's just inside it.
        h = terrainAt(u + (1e-6 * gu) / g, v + (1e-6 * gv) / g);
        rim.push(id);
      } else {
        h = terrainAt(u, v);
      }
    } else if (fine[k] && inside > 0) {
      let wet = insideWater(u, v);
      if (Math.abs(wet) < 2 * SNAP) {
        let pu = u;
        let pv = v;
        for (let step = 0; step < 3; step++) {
          const [gu, gv] = slopeOf(insideWater, pu, pv);
          const g2 = gu * gu + gv * gv || 1;
          pu -= (wet * gu) / g2;
          pv -= (wet * gv) / g2;
          wet = insideWater(pu, pv);
        }
        if (Math.hypot(pu - u, pv - v) <= SNAP && Math.abs(wet) < 1e-4) {
          u = pu;
          v = pv;
          h = PARK.waterH;
          r = 0;
        }
      }
      if (h !== h && i > ri0 && i < ri1 && j > rj0 && j < rj1) {
        // The rock's foot: where it crosses one of the four lattice lines from here, if this is the nearer end
        // of that line (so each crossing moves one corner, and its far end stays).
        const here = r > ROCK_FOOT_M;
        let nearest = 1;
        for (let e = 0; e < 8; e += 2) {
          if (rockOn(i + SIDES[e], j + SIDES[e + 1]) > ROCK_FOOT_M === here) continue;
          let lo = 0;
          let hi = 1;
          for (let step = 0; step < 6 && lo < 0.5; step++) {
            const mid = (lo + hi) / 2;
            if (rockAt(uOf(i) + SIDES[e] * s * mid, vOf(j) + SIDES[e + 1] * s * mid) > ROCK_FOOT_M === here) lo = mid;
            else hi = mid;
          }
          if (lo < 0.5 && hi < nearest) {
            nearest = hi;
            u = uOf(i) + SIDES[e] * s * hi;
            v = vOf(j) + SIDES[e + 1] * s * hi;
          }
        }
        if (nearest < 1) {
          h = terrainAt(u, v);
          r = ROCK_FOOT_M;
          footed[k] = 1;
        }
      }
    }
    if (h !== h) h = heightAt(i, j);
    // The ground carries at most ROCK_CUT_M of rock: deeper in, it stays that far above the lawn, under the
    // rock's own surface whatever shape that takes. But not under a gravel or paved path carried over the rock
    // (the pond loop rides a bank up to 0.75 m high by the bridge): that is walked on, at the plan's height.
    if (r > ROCK_CUT_M + 0.1) {
      const on = pathAt(u, v, 0.05);
      if (!on || on.path.kind === 'steps') h -= r - ROCK_CUT_M;
    }
    if (h <= FLOOR_M) h = DIVE_M;
    position.push(u, h, v);
    ids[k] = id;
    return id;
  };

  const index: number[] = [];
  /** -1, 0 or 1: which side of a level line of `f` a corner is on, 0 for a corner that was moved onto it. */
  const sideOf = (f: (u: number, v: number) => number, id: number, line: number) => {
    const d = f(position[id * 3], position[id * 3 + 2]) - line;
    return d > 2e-4 ? 1 : d < -2e-4 ? -1 : 0;
  };
  eachLeaf((level, i, j) => {
    const n = 1 << (levels - level);
    const i0 = i * n;
    const j0 = j * n;
    const i1 = i0 + n;
    const j1 = j0 + n;
    if (rockOn(i0, j0) > ROCK_CUT_M && rockOn(i1, j0) > ROCK_CUT_M && rockOn(i0, j1) > ROCK_CUT_M && rockOn(i1, j1) > ROCK_CUT_M) {
      // The rock's, unless a path of gravel or paving runs over it here: that is laid on the bank that carries it.
      const on = pathAt(uOf(i0 + n / 2), vOf(j0 + n / 2), 0);
      if (!on || on.path.kind === 'steps') return;
    }
    const h00 = heightAt(i0, j0);
    const h10 = heightAt(i1, j0);
    const h01 = heightAt(i0, j1);
    const h11 = heightAt(i1, j1);
    if (Math.max(h00, h10, h01, h11) <= FLOOR_M) return;
    const a = vertexOf(i0, j0);
    const b = vertexOf(i1, j0);
    const c = vertexOf(i0, j1);
    const d = vertexOf(i1, j1);

    // Is the square next door divided? Then the middle of the shared side is a corner of its squares, and of this one's triangles.
    const finer = (ni: number, nj: number) =>
      level < levels && ni >= 0 && nj >= 0 && ni < widths[level] && nj < (rootsV << level) && divided[level][nj * widths[level] + ni] === 1;
    const west = finer(i - 1, j);
    const east = finer(i + 1, j);
    const south = finer(i, j - 1);
    const north = finer(i, j + 1);
    if (west || east || south || north) {
      const half = n >> 1;
      const m = vertexOf(i0 + half, j0 + half);
      const ring = [a];
      if (west) ring.push(vertexOf(i0, j0 + half));
      ring.push(c);
      if (north) ring.push(vertexOf(i0 + half, j1));
      ring.push(d);
      if (east) ring.push(vertexOf(i1, j0 + half));
      ring.push(b);
      if (south) ring.push(vertexOf(i0 + half, j0));
      for (let k = 0; k < ring.length; k++) index.push(m, ring[k], ring[(k + 1) % ring.length]);
      return;
    }

    // Two triangles. The cut runs from a to d, or from b to c: along a line the corners were moved onto, never
    // across one; otherwise whichever lies closer to the true ground.
    let cut: boolean | null = null;
    if (n === 1) {
      const inside = insideOutline(uOf(i0) + s / 2, vOf(j0) + s / 2);
      const onRim = Math.abs(inside) < 1.5 * s;
      const onWall = !onRim && Math.abs(inside + WALL_M) < 1.5 * s;
      if (onRim || onWall || inside > 0) {
        const f = onRim || onWall ? insideOutline : insideWater;
        const line = onWall ? -WALL_M : 0;
        cut = cutFor(sideOf(f, a, line), sideOf(f, b, line), sideOf(f, c, line), sideOf(f, d, line));
      }
      if (cut === null && i0 >= ri0 && i1 <= ri1 && j0 >= rj0 && j1 <= rj1) {
        const sideOfRock = (li: number, lj: number) => (footed[lj * NU + li] ? 0 : rockOn(li, lj) > ROCK_FOOT_M ? 1 : -1);
        cut = cutFor(sideOfRock(i0, j0), sideOfRock(i1, j0), sideOfRock(i0, j1), sideOfRock(i1, j1));
      }
      if (cut === null) cut = Math.abs(h00 - h11) < Math.abs(h10 - h01);
    } else {
      const hc = heightAt(i0 + n / 2, j0 + n / 2);
      cut = Math.abs((h00 + h11) / 2 - hc) <= Math.abs((h10 + h01) / 2 - hc);
    }
    if (cut) index.push(a, c, d, a, d, b);
    else index.push(a, c, b, b, c, d);
  });

  // Normals: each corner's is the mean of its triangles', weighted by their size.
  const count = position.length / 3;
  const normal = new Float32Array(count * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3;
    const b = index[t + 1] * 3;
    const c = index[t + 2] * 3;
    const e1u = position[b] - position[a];
    const e1h = position[b + 1] - position[a + 1];
    const e1v = position[b + 2] - position[a + 2];
    const e2u = position[c] - position[a];
    const e2h = position[c + 1] - position[a + 1];
    const e2v = position[c + 2] - position[a + 2];
    const nu = e1h * e2v - e1v * e2h;
    const nh = e1v * e2u - e1u * e2v;
    const nv = e1u * e2h - e1h * e2u;
    for (const k of [a, b, c]) {
      normal[k] += nu;
      normal[k + 1] += nh;
      normal[k + 2] += nv;
    }
  }
  for (const id of rim) normal.set([0, 1, 0], id * 3);
  for (let k = 0; k < normal.length; k += 3) {
    const len = Math.hypot(normal[k], normal[k + 1], normal[k + 2]) || 1;
    normal[k] /= len;
    normal[k + 1] /= len;
    normal[k + 2] /= len;
  }

  // Cut into pieces by where each triangle's middle is.
  const acrossU = Math.ceil((GROUND_BOX.u1 - GROUND_BOX.u0) / PIECE_M.u);
  const acrossV = Math.ceil((GROUND_BOX.v1 - GROUND_BOX.v0) / PIECE_M.v);
  const bins: number[][] = Array.from({ length: acrossU * acrossV }, () => []);
  for (let t = 0; t < index.length; t += 3) {
    const mu = (position[index[t] * 3] + position[index[t + 1] * 3] + position[index[t + 2] * 3]) / 3;
    const mv = (position[index[t] * 3 + 2] + position[index[t + 1] * 3 + 2] + position[index[t + 2] * 3 + 2]) / 3;
    const pu = Math.min(acrossU - 1, Math.max(0, Math.floor((mu - GROUND_BOX.u0) / PIECE_M.u)));
    const pv = Math.min(acrossV - 1, Math.max(0, Math.floor((mv - GROUND_BOX.v0) / PIECE_M.v)));
    bins[pv * acrossU + pu].push(index[t], index[t + 1], index[t + 2]);
  }
  const local = new Int32Array(count);
  const pieces: GroundPiece[] = [];
  for (const bin of bins) {
    if (!bin.length) continue;
    local.fill(-1);
    const pos: number[] = [];
    const nor: number[] = [];
    const idx = new Uint32Array(bin.length);
    for (let k = 0; k < bin.length; k++) {
      const g = bin[k];
      if (local[g] < 0) {
        local[g] = pos.length / 3;
        pos.push(position[g * 3], position[g * 3 + 1], position[g * 3 + 2]);
        nor.push(normal[g * 3], normal[g * 3 + 1], normal[g * 3 + 2]);
      }
      idx[k] = local[g];
    }
    pieces.push({ position: new Float32Array(pos), normal: new Float32Array(nor), index: idx });
  }
  return { pieces, vertices: count, triangles: index.length / 3 };
}

// Shaping the ground takes a few hundred thousand looks at the plan: done once per page for each quality, kept for a remount.
const built = new Map<Quality, GroundMesh>();

export function groundMesh(quality: Quality): GroundMesh {
  let mesh = built.get(quality);
  if (!mesh) {
    mesh = buildGround(GROUND_DETAIL[quality]);
    built.set(quality, mesh);
  }
  return mesh;
}
