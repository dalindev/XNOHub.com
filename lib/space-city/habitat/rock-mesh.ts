import { FIELD_FAR, type RockField } from './rock-field';
import { bedAt } from './rock-strata';

// The rock's skin: the surface where the solid of ./rock-field goes from rock
// to air, as triangles. Each small box of the grid that the surface passes
// through gets one corner of the mesh; corners of neighbouring boxes are
// joined ("dual contouring"). On level ground that gives a plain grid, one
// corner per column; on a cliff the same size of triangle runs up the face,
// and a face may lean out over the ground, which a height grid cannot do.
//
// A corner is put where the planes of the surface that cross its box meet:
// on the lip of a ledge (the level top and the upright face), on the edge of
// a bed that stands proud. Where the surface is one smooth sheet they meet
// nowhere in particular, and the corner stays in the middle of the crossings.
// So ledges and beds keep sharp edges, and normals are then smoothed only
// across edges that are not sharp.

export interface RockSkin {
  /** Each corner unrolled: u, h, v (m). */
  position: Float32Array;
  /** Unit normals, in the same axes. */
  normal: Float32Array;
  index: Uint32Array;
}

// The twelve edges of a box, as pairs of its corners: a corner's number has bit 0 for +u, bit 1 for +v, bit 2 for up.
const EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
/** How strongly a corner is held to the middle of its crossings, against the planes' pull. */
const HOLD = 0.05;
/** Edges sharper than this stay sharp in the shading: cos 42°. */
const CREASE_COS = 0.743;
/** Ground whose four corners in a square differ by less than this times the square's side is skinned as a plain grid. */
const GENTLE_SLOPE = 1;

/**
 * Skin the solid. `displace`, if given, may move the corners (u, h, v, in place) before the normals are worked out:
 * it must move two corners at the same place the same way, or the skin would open along its creases.
 */
export function skinField(field: RockField, displace?: (position: Float32Array) => void): RockSkin {
  const { columns, k0, count, offset, value } = field;
  const { nu, nv, u0, v0, top, base, stand, outU, outV } = columns;
  const { cell, dz } = columns.spec;

  // The boxes: one stack per square of four columns, from under the lowest stored level to the highest.
  const boxK0 = new Int32Array(nu * nv);
  const boxCount = new Int32Array(nu * nv);
  const boxOffset = new Int32Array(nu * nv);
  let boxes = 0;
  for (let j = 0; j < nv - 1; j++) {
    for (let i = 0; i < nu - 1; i++) {
      const c = j * nu + i;
      if (!count[c] || !count[c + 1] || !count[c + nu] || !count[c + nu + 1]) continue;
      const lo = Math.min(k0[c], k0[c + 1], k0[c + nu], k0[c + nu + 1]) - 1;
      const hi = Math.max(k0[c] + count[c], k0[c + 1] + count[c + 1], k0[c + nu] + count[c + nu], k0[c + nu + 1] + count[c + nu + 1]) - 1;
      boxK0[c] = lo;
      boxCount[c] = hi - lo + 1;
      boxOffset[c] = boxes;
      boxes += boxCount[c];
    }
  }
  const corner = new Int32Array(boxes).fill(-1);
  const at = (c: number, k: number) => {
    const r = k - k0[c];
    return r < 0 ? FIELD_FAR : r >= count[c] ? -FIELD_FAR : value[offset[c] + r];
  };
  /** The lesser of the land's two slopes at a column, one to each side: the slope of the ledge a lip or a foot belongs to. */
  const gentler = (c: number, step: number) => {
    const ahead = top[c + step] - top[c];
    const behind = top[c] - top[c - step];
    return (Math.abs(ahead) < Math.abs(behind) ? ahead : behind) / cell;
  };

  // Most of the rock is ground that a height grid does serve: one sheet, no steeper than a path. There a whole stack of
  // boxes shares one corner, in the middle of its square, and the skin is a plain grid with no slivers where the
  // ground passes from one level of boxes to the next.
  const sheets = new Uint8Array(nu * nv);
  const cross = new Float32Array(nu * nv);
  for (let c = 0; c < nu * nv; c++) {
    if (!count[c]) continue;
    let changes = 0;
    let rock = true;
    for (let r = 0; r <= count[c]; r++) {
      const here = r < count[c] && value[offset[c] + r] > 0;
      if (here === rock) continue;
      rock = here;
      if (++changes > 1) break;
      const h1 = (k0[c] + r) * dz;
      const below = r > 0 ? value[offset[c] + r - 1] : FIELD_FAR;
      const above = r < count[c] ? value[offset[c] + r] : -FIELD_FAR;
      cross[c] = top[c] >= h1 - dz && top[c] <= h1 ? top[c] : h1 - dz + (below / (below - above)) * dz;
    }
    sheets[c] = changes;
  }
  const shared = new Int32Array(nu * nv).fill(-1);
  const isGentle = (c: number) => {
    if (sheets[c] !== 1 || sheets[c + 1] !== 1 || sheets[c + nu] !== 1 || sheets[c + nu + 1] !== 1) return false;
    const lo = Math.min(cross[c], cross[c + 1], cross[c + nu], cross[c + nu + 1]);
    const hi = Math.max(cross[c], cross[c + 1], cross[c + nu], cross[c + nu + 1]);
    return hi - lo <= GENTLE_SLOPE * cell;
  };

  // The height in the middle of a square of gentle ground: a cubic through the four columns either way, which follows
  // the curve of a ledge's lip or a path's batter where the mean of the four corners would cut under it by a few
  // centimetres. Next to a drop the outer columns say nothing about this square, and the mean is used.
  const W0 = -1 / 16;
  const W1 = 9 / 16;
  const centreOf = (c: number) => {
    const mean = (cross[c] + cross[c + 1] + cross[c + nu] + cross[c + nu + 1]) / 4;
    let sum = 0;
    for (let y = -1; y <= 2; y++) {
      const wy = y === -1 || y === 2 ? W0 : W1;
      for (let x = -1; x <= 2; x++) {
        const t = top[c + y * nu + x];
        if (Math.abs(t - mean) > 0.6 * cell + 0.25) return mean;
        sum += wy * (x === -1 || x === 2 ? W0 : W1) * (y >= 0 && y <= 1 && x >= 0 && x <= 1 ? cross[c + y * nu + x] : t);
      }
    }
    return sum;
  };

  // Room for every corner there could be; cut to size at the end.
  let position = new Float32Array(1 << 16);
  let points = 0;
  const put = (x: number, y: number, z: number) => {
    if (points * 3 + 3 > position.length) {
      const more = new Float32Array(position.length * 2);
      more.set(position);
      position = more;
    }
    position[points * 3] = x;
    position[points * 3 + 1] = y;
    position[points * 3 + 2] = z;
    return points++;
  };
  const d = new Float64Array(8);
  const col = new Int32Array(8);
  for (let j = 1; j < nv - 2; j++) {
    for (let i = 1; i < nu - 2; i++) {
      const c = j * nu + i;
      if (!boxCount[c]) continue;
      for (let q = 0; q < 8; q++) col[q] = c + (q & 1) + ((q >> 1) & 1) * nu;
      const t00 = top[c];
      const t10 = top[c + 1];
      const t01 = top[c + nu];
      const t11 = top[c + nu + 1];
      const gentle = isGentle(c);
      for (let b = 0; b < boxCount[c]; b++) {
        const k = boxK0[c] + b;
        let inside = 0;
        for (let q = 0; q < 8; q++) {
          d[q] = at(col[q], k + (q >> 2));
          if (d[q] > 0) inside++;
        }
        if (inside === 0 || inside === 8) continue;
        if (gentle) {
          if (shared[c] < 0) shared[c] = put(u0 + (i + 0.5) * cell, centreOf(c), v0 + (j + 0.5) * cell);
          corner[boxOffset[c] + b] = shared[c];
          continue;
        }
        const h0 = k * dz;
        // The planes that cross the box: a point and a normal for each cut edge, summed for the least-squares meeting point.
        let mx = 0;
        let my = 0;
        let mz = 0;
        let cuts = 0;
        let axx = HOLD;
        let ayy = HOLD;
        let azz = HOLD;
        let axy = 0;
        let axz = 0;
        let ayz = 0;
        let bx = 0;
        let by = 0;
        let bz = 0;
        for (let e = 0; e < 24; e += 2) {
          const a = EDGES[e];
          const q = EDGES[e + 1];
          const rockA = d[a] > 0;
          if (rockA === d[q] > 0) continue;
          let px = (a & 1) * cell;
          let pz = ((a >> 1) & 1) * cell;
          let py = (a >> 2) * dz;
          let nx = 0;
          let ny = 0;
          let nz = 0;
          if (e >= 16) {
            // Upright edge.
            const cq = col[a];
            const tp = top[cq] - h0;
            if (rockA && tp >= 0 && tp <= dz) {
              // The land's own top. On a place to stand it lies as the ledge does, whatever drops away beside it.
              py = tp;
              if (stand[cq] > 0.5) {
                nx = -gentler(cq, 1);
                nz = -gentler(cq, nu);
              } else {
                nx = -(a & 2 ? t11 - t01 : t10 - t00) / cell;
                nz = -(a & 1 ? t11 - t10 : t01 - t00) / cell;
              }
              ny = 1;
            } else {
              // The top or the underside of a bed that stands out from its neighbour: level, at the parting if there is one here.
              const z = h0 - base[cq];
              const parting = bedAt(z + dz).z0 - z;
              py = parting > 0 && parting <= dz ? parting : (d[a] / (d[a] - d[q])) * dz;
              ny = rockA ? 1 : -1;
            }
          } else {
            const alongU = e < 8;
            const ca = col[a];
            const cb = col[q];
            const h = h0 + (a >> 2) * dz;
            const pa = top[ca] - h;
            const pb = top[cb] - h;
            let t: number;
            if (pa > 0 === rockA && pb > 0 !== rockA && pa !== pb) {
              // The land's own face, as it is between these two columns.
              t = pa / (pa - pb);
              const fx = alongU ? t : a & 1;
              const fy = alongU ? (a >> 1) & 1 : t;
              nx = -((t10 - t00) * (1 - fy) + (t11 - t01) * fy) / cell;
              nz = -((t01 - t00) * (1 - fx) + (t11 - t10) * fx) / cell;
              ny = 1;
            } else {
              // A worked face: upright, looking the way the land falls; or, across that, the side of a joint.
              t = d[a] / (d[a] - d[q]);
              const cn = t < 0.5 ? ca : cb;
              const way = rockA ? 1 : -1;
              const along = alongU ? outU[cn] : outV[cn];
              if (along * way > 0.3) {
                nx = outU[cn];
                nz = outV[cn];
              } else if (alongU) nx = way;
              else nz = way;
            }
            if (alongU) px = t * cell;
            else pz = t * cell;
          }
          const len = Math.hypot(nx, ny, nz);
          nx /= len;
          ny /= len;
          nz /= len;
          mx += px;
          my += py;
          mz += pz;
          cuts++;
          const w = nx * px + ny * py + nz * pz;
          axx += nx * nx;
          ayy += ny * ny;
          azz += nz * nz;
          axy += nx * ny;
          axz += nx * nz;
          ayz += ny * nz;
          bx += nx * w;
          by += ny * w;
          bz += nz * w;
        }
        mx /= cuts;
        my /= cuts;
        mz /= cuts;
        // Solve (A + hold) x = b + hold·m, about the middle m.
        bx -= (axx - HOLD) * mx + axy * my + axz * mz;
        by -= axy * mx + (ayy - HOLD) * my + ayz * mz;
        bz -= axz * mx + ayz * my + (azz - HOLD) * mz;
        const c00 = ayy * azz - ayz * ayz;
        const c01 = axz * ayz - axy * azz;
        const c02 = axy * ayz - axz * ayy;
        const det = axx * c00 + axy * c01 + axz * c02;
        let x = mx;
        let y = my;
        let z = mz;
        if (det > 1e-9) {
          x += (c00 * bx + c01 * by + c02 * bz) / det;
          y += (c01 * bx + (axx * azz - axz * axz) * by + (axy * axz - axx * ayz) * bz) / det;
          z += (c02 * bx + (axy * axz - axx * ayz) * by + (axx * ayy - axy * axy) * bz) / det;
        }
        // A corner belongs in its own box.
        x = x < 0 ? 0 : x > cell ? cell : x;
        y = y < 0 ? 0 : y > dz ? dz : y;
        z = z < 0 ? 0 : z > cell ? cell : z;
        corner[boxOffset[c] + b] = put(u0 + i * cell + x, h0 + y, v0 + j * cell + z);
      }
    }
  }

  const cornerOf = (i: number, j: number, k: number) => {
    if (i < 0 || j < 0 || i >= nu - 1 || j >= nv - 1) return -1;
    const c = j * nu + i;
    const b = k - boxK0[c];
    return b < 0 || b >= boxCount[c] ? -1 : corner[boxOffset[c] + b];
  };

  // A face for every edge of the grid that passes from rock to air: the four boxes round the edge give its corners.
  let index = new Uint32Array(1 << 17);
  let corners = 0;
  const tri = (a: number, b: number, c: number) => {
    if (a === b || b === c || a === c) return;
    if (corners + 3 > index.length) {
      const more = new Uint32Array(index.length * 2);
      more.set(index);
      index = more;
    }
    index[corners++] = a;
    index[corners++] = b;
    index[corners++] = c;
  };
  const p = position;
  const face = (a: number, b: number, c: number, e: number, axis: number, up: boolean) => {
    if (a < 0 || b < 0 || c < 0 || e < 0) return;
    // Which way the four go round is settled by where the rock is: the face looks from rock to air.
    const ax = p[c * 3] - p[a * 3];
    const ay = p[c * 3 + 1] - p[a * 3 + 1];
    const az = p[c * 3 + 2] - p[a * 3 + 2];
    const bx = p[e * 3] - p[b * 3];
    const by = p[e * 3 + 1] - p[b * 3 + 1];
    const bz = p[e * 3 + 2] - p[b * 3 + 2];
    const n = axis === 0 ? ay * bz - az * by : axis === 1 ? az * bx - ax * bz : ax * by - ay * bx;
    if (n > 0 !== up) {
      const swap = b;
      b = e;
      e = swap;
    }
    // Split along the shorter diagonal. Where stacks share a corner a face may have shrunk to a triangle, or to nothing.
    if (ax * ax + ay * ay + az * az <= bx * bx + by * by + bz * bz) {
      tri(a, b, c);
      tri(a, c, e);
    } else {
      tri(a, b, e);
      tri(b, c, e);
    }
  };
  for (let j = 0; j < nv - 1; j++) {
    for (let i = 0; i < nu - 1; i++) {
      const c = j * nu + i;
      for (let b = 0; b < boxCount[c]; b++) {
        if (corner[boxOffset[c] + b] < 0) continue;
        const k = boxK0[c] + b;
        const here = at(c, k) > 0;
        if (here !== at(c + 1, k) > 0) face(cornerOf(i, j - 1, k - 1), cornerOf(i, j, k - 1), cornerOf(i, j, k), cornerOf(i, j - 1, k), 0, here);
        if (here !== at(c + nu, k) > 0) face(cornerOf(i - 1, j, k - 1), cornerOf(i, j, k - 1), cornerOf(i, j, k), cornerOf(i - 1, j, k), 2, here);
        if (here !== at(c, k + 1) > 0) face(cornerOf(i - 1, j - 1, k), cornerOf(i, j - 1, k), cornerOf(i, j, k), cornerOf(i - 1, j, k), 1, here);
      }
    }
  }

  const placed = position.subarray(0, points * 3);
  displace?.(placed);
  return creased(placed, index.subarray(0, corners), CREASE_COS);
}

/**
 * Normals for a mesh whose sharp edges are meant: at each corner of each
 * triangle, the mean of the triangles round that point that lie within the
 * crease angle of it (cosine `limit`), weighted by size. A point on a sharp
 * edge becomes two or three, one for each side.
 */
export function creased(position: Float32Array, index: Uint32Array, limit: number): RockSkin {
  const points = position.length / 3;
  const tris = index.length / 3;
  // Each triangle's normal, with its area as length, and of unit length.
  const sized = new Float32Array(tris * 3);
  const unit = new Float32Array(tris * 3);
  for (let t = 0; t < tris; t++) {
    const a = index[t * 3] * 3;
    const b = index[t * 3 + 1] * 3;
    const c = index[t * 3 + 2] * 3;
    const ux = position[b] - position[a];
    const uy = position[b + 1] - position[a + 1];
    const uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a];
    const vy = position[c + 1] - position[a + 1];
    const vz = position[c + 2] - position[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    sized[t * 3] = nx;
    sized[t * 3 + 1] = ny;
    sized[t * 3 + 2] = nz;
    unit[t * 3] = nx / len;
    unit[t * 3 + 1] = ny / len;
    unit[t * 3 + 2] = nz / len;
  }
  // The triangles round each point.
  const start = new Uint32Array(points + 1);
  for (let k = 0; k < index.length; k++) start[index[k] + 1]++;
  for (let q = 0; q < points; q++) start[q + 1] += start[q];
  const fill = start.slice(0, points);
  const round = new Uint32Array(index.length);
  for (let k = 0; k < index.length; k++) round[fill[index[k]]++] = k;

  // At most one new point for each corner of each triangle.
  const outPosition = new Float32Array(index.length * 3);
  const outNormal = new Float32Array(index.length * 3);
  const outIndex = new Uint32Array(index.length);
  let made = 0;
  for (let q = 0; q < points; q++) {
    const first = made;
    for (let s = start[q]; s < start[q + 1]; s++) {
      const t = ((round[s] / 3) | 0) * 3;
      const tx = unit[t];
      const ty = unit[t + 1];
      const tz = unit[t + 2];
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (let o = start[q]; o < start[q + 1]; o++) {
        const w = ((round[o] / 3) | 0) * 3;
        if (tx * unit[w] + ty * unit[w + 1] + tz * unit[w + 2] < limit) continue;
        nx += sized[w];
        ny += sized[w + 1];
        nz += sized[w + 2];
      }
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      // One of this point's sides already made?
      let side = -1;
      for (let m = first; m < made; m++) {
        if (outNormal[m * 3] * nx + outNormal[m * 3 + 1] * ny + outNormal[m * 3 + 2] * nz > 0.9995) {
          side = m;
          break;
        }
      }
      if (side < 0) {
        side = made++;
        outPosition[side * 3] = position[q * 3];
        outPosition[side * 3 + 1] = position[q * 3 + 1];
        outPosition[side * 3 + 2] = position[q * 3 + 2];
        outNormal[side * 3] = nx;
        outNormal[side * 3 + 1] = ny;
        outNormal[side * 3 + 2] = nz;
      }
      outIndex[round[s]] = side;
    }
  }
  return { position: outPosition.slice(0, made * 3), normal: outNormal.slice(0, made * 3), index: outIndex };
}
