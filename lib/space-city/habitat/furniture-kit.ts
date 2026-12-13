import * as THREE from 'three';
import { bendGeometry } from './frame';
import { noise3 } from './noise';

// Tools for building what stands in the park. Everything of one material is
// drawn into one Mesher and leaves it as a single geometry, so a whole
// promenade of benches is one draw.
//
// Shapes are drawn flat: x = u (along the promenade), y = h (up), z = v (into
// the park), in metres, as if the ground did not curve. The finished geometry
// is then bent onto the hull once (see bendGeometry in ./frame). Across a
// bench the bend is a hair; along 240 m of rail it is 1.8 m, which is why
// nothing long is ever drawn as one straight piece.
//
// Every vertex carries, besides its place and normal: a tint, a pair of
// surface coordinates in metres (along the piece and across it: the grain of
// a plank, the courses of a wall) and two numbers for the material's shader
// (which of its finishes, and a random number that makes one piece differ
// from the next).

export type Rgb = readonly [number, number, number];
export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];

/** A point of a profile swept along the ground: `d` metres to the left of the line (inside a counter-clockwise outline), `h` up. */
export interface ProfilePoint {
  d: number;
  h: number;
  /** The face that starts here is a rounded arris: it takes its neighbours' normals. */
  soft?: boolean;
  /** The finish of the face that starts here (the Mesher's own if left out). */
  kind?: number;
}

/** A point of a line along the ground, with the height the profile is measured from. */
export interface GroundPoint {
  u: number;
  v: number;
  h: number;
}

const FIRST = 16384;

/** Faces of a box, for leaving some out: bits 0 to 5 are −x, +x, −y, +y, −z, +z. */
export const FACE = { xLo: 1, xHi: 2, yLo: 4, yHi: 8, zLo: 16, zHi: 32 } as const;

export class Mesher {
  /** Where what is drawn next goes: its own coordinates to the flat park's. Turns and shifts only. */
  readonly matrix = new THREE.Matrix4();
  tint: Rgb = [1, 1, 1];
  /** Which of the material's finishes. */
  kind = 0;
  /** 0 to 1: makes one piece differ from the next (grain, mottling). */
  seed = 0;

  private position = new Float32Array(FIRST * 3);
  private normal = new Float32Array(FIRST * 3);
  private colour = new Float32Array(FIRST * 3);
  private uv = new Float32Array(FIRST * 2);
  private aux = new Float32Array(FIRST * 2);
  private index = new Uint32Array(FIRST * 6);
  private nv = 0;
  private ni = 0;

  get vertexCount() {
    return this.nv;
  }

  get triangleCount() {
    return this.ni / 3;
  }

  /** Stand what follows at (u, v), h metres up, turned `yaw` about its own vertical (as placeAt does). */
  place(u: number, v: number, h: number, yaw = 0) {
    this.matrix.makeRotationY(yaw).setPosition(u, h, v);
    return this;
  }

  /** What follows is drawn in the flat park's own coordinates. */
  home() {
    this.matrix.identity();
    return this;
  }

  /** What follows is drawn through this matrix (turns and shifts only). */
  setMatrix(m: THREE.Matrix4) {
    this.matrix.copy(m);
    return this;
  }

  /** Set the tint, the finish and the random number in one go. */
  look(tint: Rgb, kind = 0, seed = 0) {
    this.tint = tint;
    this.kind = kind;
    this.seed = seed;
    return this;
  }

  private room(vertices: number, indices: number) {
    if (this.nv + vertices > this.position.length / 3) {
      const size = Math.max(this.nv + vertices, (this.position.length / 3) * 2);
      const wider = (old: Float32Array, n: number) => {
        const next = new Float32Array(size * n);
        next.set(old.subarray(0, this.nv * n));
        return next;
      };
      this.position = wider(this.position, 3);
      this.normal = wider(this.normal, 3);
      this.colour = wider(this.colour, 3);
      this.uv = wider(this.uv, 2);
      this.aux = wider(this.aux, 2);
    }
    if (this.ni + indices > this.index.length) {
      const next = new Uint32Array(Math.max(this.ni + indices, this.index.length * 2));
      next.set(this.index.subarray(0, this.ni));
      this.index = next;
    }
  }

  /** One vertex, in the shape's own coordinates. Returns its number. */
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, s = 0, t = 0, kind = this.kind) {
    this.room(1, 0);
    const e = this.matrix.elements;
    const k = this.nv * 3;
    this.position[k] = e[0] * x + e[4] * y + e[8] * z + e[12];
    this.position[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    this.position[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    this.normal[k] = e[0] * nx + e[4] * ny + e[8] * nz;
    this.normal[k + 1] = e[1] * nx + e[5] * ny + e[9] * nz;
    this.normal[k + 2] = e[2] * nx + e[6] * ny + e[10] * nz;
    this.colour[k] = this.tint[0];
    this.colour[k + 1] = this.tint[1];
    this.colour[k + 2] = this.tint[2];
    this.uv[this.nv * 2] = s;
    this.uv[this.nv * 2 + 1] = t;
    this.aux[this.nv * 2] = kind;
    this.aux[this.nv * 2 + 1] = this.seed;
    return this.nv++;
  }

  tri(a: number, b: number, c: number) {
    this.room(0, 3);
    this.index[this.ni++] = a;
    this.index[this.ni++] = b;
    this.index[this.ni++] = c;
  }

  /** Two triangles for a, b, c, d going round counter-clockwise as seen from outside. */
  quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** A flat four-sided face from its corners, counter-clockwise as seen from outside. Surface coordinates run along a to b and a to d. */
  face(a: Vec3, b: Vec3, c: Vec3, d: Vec3, s0 = 0, t0 = 0) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vy = d[1] - a[1];
    const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const lu = Math.hypot(ux, uy, uz);
    const lv = Math.hypot(vx, vy, vz);
    const i = this.vertex(a[0], a[1], a[2], nx, ny, nz, s0, t0);
    this.vertex(b[0], b[1], b[2], nx, ny, nz, s0 + lu, t0);
    this.vertex(c[0], c[1], c[2], nx, ny, nz, s0 + lu, t0 + lv);
    this.vertex(d[0], d[1], d[2], nx, ny, nz, s0, t0 + lv);
    this.quad(i, i + 1, i + 2, i + 3);
  }

  /** A flat four-sided face whose front looks towards `out`, whichever way round its corners are given. */
  faceTowards(a: Vec3, b: Vec3, c: Vec3, d: Vec3, out: Vec3, s0 = 0, t0 = 0) {
    const nx = (b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]);
    const ny = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]);
    const nz = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    if (nx * out[0] + ny * out[1] + nz * out[2] >= 0) this.face(a, b, c, d, s0, t0);
    else this.face(a, d, c, b, t0, s0);
  }

  /**
   * A rounded lump, `rx` by `ry` by `rz` about (cx, cy, cz), its surface
   * pushed in and out by `rough` (a fraction of its size) with repeatable
   * noise: a clipped shrub. Its foot (below `cut` metres from its middle) is
   * flattened, where it sits in its soil.
   */
  lump(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, rough: number, seed: number, rings = 10, cut = -Infinity) {
    const segments = rings * 2;
    const grid: number[][] = [];
    const pos: [number, number, number][] = [];
    for (let i = 0; i <= rings; i++) {
      const th = (i / rings) * Math.PI;
      const row: number[] = [];
      for (let j = 0; j <= segments; j++) {
        const ph = (j / segments) * Math.PI * 2;
        const dx = Math.sin(th) * Math.cos(ph);
        const dy = Math.cos(th);
        const dz = Math.sin(th) * Math.sin(ph);
        // The seam shares its noise with the start, so the lump closes.
        const jj = j % segments;
        const ax = Math.sin(th) * Math.cos((jj / segments) * Math.PI * 2);
        const az = Math.sin(th) * Math.sin((jj / segments) * Math.PI * 2);
        const k = 1 + rough * (noise3(ax * 2.1, dy * 2.1, az * 2.1, seed) + 0.5 * noise3(ax * 4.7, dy * 4.7, az * 4.7, seed + 1));
        const y = Math.max(cut, dy * ry * k);
        row.push(pos.length);
        pos.push([cx + dx * rx * k, cy + y, cz + dz * rz * k]);
      }
      grid.push(row);
    }
    const at = (i: number, j: number) => pos[grid[Math.max(0, Math.min(rings, i))][((j % segments) + segments) % segments]];
    const first = this.nv;
    for (let i = 0; i <= rings; i++) {
      for (let j = 0; j <= segments; j++) {
        const p = pos[grid[i][j]];
        // The normal from the neighbours round about (at the poles, straight out).
        const a = at(i - 1, j);
        const b = at(i + 1, j);
        const c = at(i, j - 1);
        const d = at(i, j + 1);
        let nx = (b[1] - a[1]) * (d[2] - c[2]) - (b[2] - a[2]) * (d[1] - c[1]);
        let ny = (b[2] - a[2]) * (d[0] - c[0]) - (b[0] - a[0]) * (d[2] - c[2]);
        let nz = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
        let len = Math.hypot(nx, ny, nz);
        if (len < 1e-9 || i === 0 || i === rings) {
          nx = p[0] - cx;
          ny = p[1] - cy;
          nz = p[2] - cz;
          len = Math.hypot(nx, ny, nz) || 1;
        }
        // Outward: away from the middle.
        const sign = nx * (p[0] - cx) + ny * (p[1] - cy) + nz * (p[2] - cz) < 0 ? -1 : 1;
        if (p[1] - cy <= cut + 1e-6) this.vertex(p[0], p[1], p[2], 0, -1, 0, p[0], p[2]);
        else this.vertex(p[0], p[1], p[2], (sign * nx) / len, (sign * ny) / len, (sign * nz) / len, p[0], p[2]);
      }
    }
    const row = segments + 1;
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segments; j++) {
        const a = first + i * row + j;
        // From the top down, round the way that faces out.
        this.quad(a, a + 1, a + row + 1, a + row);
      }
    }
  }

  /**
   * A box centred on (cx, cy, cz), `sx` by `sy` by `sz`, its edges eased by
   * `bevel` metres: the eased strip takes the normals of the faces it joins,
   * so it shades as a rounded arris and catches the light. `grain` is the
   * axis the surface coordinates run along (the longest by default);
   * `without` leaves faces out (FACE bits) where they cannot be seen.
   */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, bevel = 0, grain?: 0 | 1 | 2, without = 0) {
    const half = [sx / 2, sy / 2, sz / 2];
    const centre = [cx, cy, cz];
    const g = grain ?? (sx >= sy && sx >= sz ? 0 : sz >= sy ? 2 : 1);
    const r = Math.min(bevel, half[0] * 0.49, half[1] * 0.49, half[2] * 0.49);
    // corner[a][s][i][j]: the vertex of face (axis a, side s) at the low or high end of the two other axes.
    const corner: number[][][][] = [];
    const base = this.nv;
    const local: number[][] = [];
    const p = [0, 0, 0];
    const n = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3;
      const c = (a + 2) % 3;
      corner.push([]);
      for (let s = 0; s < 2; s++) {
        const sign = s === 0 ? -1 : 1;
        const made: number[][] = [[], []];
        n[a] = sign;
        n[b] = 0;
        n[c] = 0;
        // Across the grain the coordinate runs round the piece, so two faces never show the same figure.
        const other = a === g ? b : 3 - a - g;
        const turn = (a * 2 + s) * 0.37;
        for (let i = 0; i < 2; i++) {
          for (let j = 0; j < 2; j++) {
            p[a] = centre[a] + sign * half[a];
            p[b] = centre[b] + (i === 0 ? -1 : 1) * (half[b] - r);
            p[c] = centre[c] + (j === 0 ? -1 : 1) * (half[c] - r);
            made[i][j] = this.vertex(p[0], p[1], p[2], n[0], n[1], n[2], p[g], p[other] + turn);
            local[made[i][j] - base] = [p[0], p[1], p[2]];
          }
        }
        corner[a].push(made);
        if (without & (1 << (a * 2 + s))) continue;
        if (sign > 0) this.quad(made[0][0], made[1][0], made[1][1], made[0][1]);
        else this.quad(made[0][0], made[0][1], made[1][1], made[1][0]);
      }
    }
    if (r <= 0) return;
    const outward = (i0: number, i1: number, i2: number, ox: number, oy: number, oz: number) => {
      const a = local[i0 - base];
      const b = local[i1 - base];
      const c = local[i2 - base];
      const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return nx * ox + ny * oy + nz * oz > 0;
    };
    const gone = (a: number, s: number) => (without & (1 << (a * 2 + s))) !== 0;
    // The twelve arrises: along axis e, between the faces of the two other axes.
    for (let e = 0; e < 3; e++) {
      const b = (e + 1) % 3;
      const c = (e + 2) % 3;
      for (let sb = 0; sb < 2; sb++) {
        for (let sc = 0; sc < 2; sc++) {
          if (gone(b, sb) || gone(c, sc)) continue;
          // Face b's own two other axes are (c, e); face c's are (e, b).
          const p1 = corner[b][sb][sc][0];
          const p2 = corner[b][sb][sc][1];
          const q1 = corner[c][sc][0][sb];
          const q2 = corner[c][sc][1][sb];
          const o = [0, 0, 0];
          o[b] = sb === 0 ? -1 : 1;
          o[c] = sc === 0 ? -1 : 1;
          if (outward(p1, p2, q2, o[0], o[1], o[2])) this.quad(p1, p2, q2, q1);
          else this.quad(p1, q1, q2, p2);
        }
      }
    }
    // The eight corners.
    for (let sa = 0; sa < 2; sa++) {
      for (let sb = 0; sb < 2; sb++) {
        for (let sc = 0; sc < 2; sc++) {
          if (gone(0, sa) || gone(1, sb) || gone(2, sc)) continue;
          const i0 = corner[0][sa][sb][sc];
          const i1 = corner[1][sb][sc][sa];
          const i2 = corner[2][sc][sa][sb];
          if (outward(i0, i1, i2, sa === 0 ? -1 : 1, sb === 0 ? -1 : 1, sc === 0 ? -1 : 1)) this.tri(i0, i1, i2);
          else this.tri(i0, i2, i1);
        }
      }
    }
  }

  /**
   * A bar swept along a line: `depth` across it in the line's own plane and
   * `width` along `side` (the plane's normal, unit length), both as functions
   * of the way along (0 to 1), with eased arrises. For the ribs.
   */
  ribbon(path: readonly Vec3[], side: Vec3, depth: (t: number) => number, width: (t: number) => number, bevel: number, caps = true) {
    const count = path.length;
    const along: number[] = [0];
    for (let i = 1; i < count; i++) along.push(along[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]));
    const total = along[count - 1] || 1;
    const rings: number[] = [];
    for (let i = 0; i < count; i++) {
      const a = path[Math.max(0, i - 1)];
      const b = path[Math.min(count - 1, i + 1)];
      let tx = b[0] - a[0];
      let ty = b[1] - a[1];
      let tz = b[2] - a[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      // In the line's plane, square to it.
      const nx = ty * side[2] - tz * side[1];
      const ny = tz * side[0] - tx * side[2];
      const nz = tx * side[1] - ty * side[0];
      const t = along[i] / total;
      const d = depth(t) / 2;
      const w = width(t) / 2;
      const c = Math.min(bevel, d * 0.45, w * 0.45);
      // Eight points round the section, each with the normal of the flat face it bounds.
      const ring: [number, number, number, number][] = [
        [d, -w + c, 1, 0], [d, w - c, 1, 0], [d - c, w, 0, 1], [-d + c, w, 0, 1],
        [-d, w - c, -1, 0], [-d, -w + c, -1, 0], [-d + c, -w, 0, -1], [d - c, -w, 0, -1]
      ];
      let round = 0;
      for (let k = 0; k < 8; k++) {
        const [pn, ps, fn, fs] = ring[k];
        const prev = ring[(k + 7) % 8];
        round += Math.hypot(pn - prev[0], ps - prev[1]);
        rings.push(
          this.vertex(
            path[i][0] + nx * pn + side[0] * ps, path[i][1] + ny * pn + side[1] * ps, path[i][2] + nz * pn + side[2] * ps,
            nx * fn + side[0] * fs, ny * fn + side[1] * fs, nz * fn + side[2] * fs,
            along[i], round
          )
        );
      }
      if (caps && (i === 0 || i === count - 1)) {
        const sign = i === 0 ? -1 : 1;
        const first = this.nv;
        for (let k = 0; k < 8; k++) {
          const [pn, ps] = ring[k];
          this.vertex(path[i][0] + nx * pn + side[0] * ps, path[i][1] + ny * pn + side[1] * ps, path[i][2] + nz * pn + side[2] * ps, tx * sign, ty * sign, tz * sign, pn, ps);
        }
        for (let k = 1; k < 7; k++) {
          if (i === 0) this.tri(first, first + k, first + k + 1);
          else this.tri(first, first + k + 1, first + k);
        }
      }
    }
    for (let i = 0; i + 1 < count; i++) {
      for (let k = 0; k < 8; k++) {
        const a = rings[i * 8 + k];
        const b = rings[i * 8 + ((k + 1) % 8)];
        const c = rings[(i + 1) * 8 + ((k + 1) % 8)];
        const d = rings[(i + 1) * 8 + k];
        this.quad(a, d, c, b);
      }
    }
  }

  /** A round bar along a line, `sides` flats round it, shaded smooth. `closed` joins its end to its start (a ring). */
  tube(path: readonly Vec3[], radius: number | ((t: number) => number), sides = 8, closed = false, caps = true) {
    const count = path.length;
    const along: number[] = [0];
    for (let i = 1; i < count; i++) along.push(along[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]));
    const total = along[count - 1] || 1;
    const rings: number[] = [];
    // A frame carried along the line, so the bar does not twist where the line turns.
    let ax = 0;
    let ay = 0;
    let az = 0;
    for (let i = 0; i < count; i++) {
      const a = path[closed ? (i + count - 1) % count : Math.max(0, i - 1)];
      const b = path[closed ? (i + 1) % count : Math.min(count - 1, i + 1)];
      let tx = b[0] - a[0];
      let ty = b[1] - a[1];
      let tz = b[2] - a[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      if (i === 0) {
        // Start square to the line, as near to level as may be.
        const upright = Math.abs(ty) > 0.9;
        const rx = upright ? 1 : 0;
        const ry = upright ? 0 : 1;
        ax = ry * tz;
        ay = -rx * tz;
        az = rx * ty - ry * tx;
      }
      // Take out whatever of the frame now lies along the line.
      const dot = ax * tx + ay * ty + az * tz;
      ax -= dot * tx;
      ay -= dot * ty;
      az -= dot * tz;
      const al = Math.hypot(ax, ay, az) || 1;
      ax /= al;
      ay /= al;
      az /= al;
      const bx = ty * az - tz * ay;
      const by = tz * ax - tx * az;
      const bz = tx * ay - ty * ax;
      const t = along[i] / total;
      const r = typeof radius === 'number' ? radius : radius(t);
      for (let k = 0; k <= sides; k++) {
        const angle = (k / sides) * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const ox = ax * c + bx * s;
        const oy = ay * c + by * s;
        const oz = az * c + bz * s;
        rings.push(this.vertex(path[i][0] + ox * r, path[i][1] + oy * r, path[i][2] + oz * r, ox, oy, oz, along[i], (k / sides) * 2 * Math.PI * r));
      }
      if (caps && !closed && (i === 0 || i === count - 1)) {
        const sign = i === 0 ? -1 : 1;
        const first = this.nv;
        for (let k = 0; k < sides; k++) {
          const angle = (k / sides) * Math.PI * 2;
          const c = Math.cos(angle);
          const s = Math.sin(angle);
          this.vertex(path[i][0] + (ax * c + bx * s) * r, path[i][1] + (ay * c + by * s) * r, path[i][2] + (az * c + bz * s) * r, tx * sign, ty * sign, tz * sign, c * r, s * r);
        }
        for (let k = 1; k + 1 < sides; k++) {
          if (i === 0) this.tri(first, first + k + 1, first + k);
          else this.tri(first, first + k, first + k + 1);
        }
      }
    }
    const row = sides + 1;
    const spans = closed ? count : count - 1;
    for (let i = 0; i < spans; i++) {
      const j = (i + 1) % count;
      for (let k = 0; k < sides; k++) {
        this.quad(rings[i * row + k], rings[i * row + k + 1], rings[j * row + k + 1], rings[j * row + k]);
      }
    }
  }

  /**
   * A shape turned on a lathe about the vertical through (cx, cz): `profile`
   * is its outline from the bottom up as [radius, height] pairs. Where the
   * outline turns by less than 40° it is shaded smooth; sharper turns stay
   * as edges.
   */
  lathe(profile: readonly Vec2[], sides = 16, cx = 0, cz = 0) {
    const bands = profile.length - 1;
    const normals: [number, number][] = [];
    for (let j = 0; j < bands; j++) {
      const dr = profile[j + 1][0] - profile[j][0];
      const dy = profile[j + 1][1] - profile[j][1];
      const len = Math.hypot(dr, dy) || 1;
      normals.push([dy / len, -dr / len]);
    }
    const blend = (a: [number, number], b: [number, number] | undefined): [number, number] => {
      if (!b || a[0] * b[0] + a[1] * b[1] < 0.766) return a;
      const len = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
      return [(a[0] + b[0]) / len, (a[1] + b[1]) / len];
    };
    let run = 0;
    for (let j = 0; j < bands; j++) {
      const lo = blend(normals[j], normals[j - 1]);
      const hi = blend(normals[j], normals[j + 1]);
      const length = Math.hypot(profile[j + 1][0] - profile[j][0], profile[j + 1][1] - profile[j][1]);
      const first = this.nv;
      for (let k = 0; k <= sides; k++) {
        const angle = (k / sides) * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const round = (k / sides) * 2 * Math.PI * Math.max(profile[j][0], profile[j + 1][0]);
        this.vertex(cx + profile[j][0] * c, profile[j][1], cz + profile[j][0] * s, lo[0] * c, lo[1], lo[0] * s, run, round);
        this.vertex(cx + profile[j + 1][0] * c, profile[j + 1][1], cz + profile[j + 1][0] * s, hi[0] * c, hi[1], hi[0] * s, run + length, round);
      }
      for (let k = 0; k < sides; k++) {
        const a = first + k * 2;
        this.quad(a, a + 1, a + 3, a + 2);
      }
      run += length;
    }
  }

  /**
   * An upright slab with a plan of any convex outline ([x, z] pairs), from
   * `y0` up to `y1`, its top edge eased by `bevel`. Corners sharper than 40°
   * stay as edges; gentler ones (a rounded end) shade smooth.
   */
  prism(outline: readonly Vec2[], y0: number, y1: number, bevel = 0, top = true) {
    const count = outline.length;
    let area = 0;
    for (let i = 0; i < count; i++) {
      const a = outline[i];
      const b = outline[(i + 1) % count];
      area += a[0] * b[1] - b[0] * a[1];
    }
    // Round the plan with x to the right and z up: counter-clockwise, so "out" is to the right of travel.
    const pts = area >= 0 ? outline : [...outline].reverse();
    const out: [number, number][] = [];
    for (let i = 0; i < count; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % count];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      out.push([(b[1] - a[1]) / len, -(b[0] - a[0]) / len]);
    }
    const r = Math.max(0, Math.min(bevel, (y1 - y0) * 0.45));
    // Each corner's normal for the edge before it and the edge after it, and the way in for the eased top.
    const before: [number, number][] = [];
    const after: [number, number][] = [];
    const inward: [number, number][] = [];
    for (let i = 0; i < count; i++) {
      const p = out[(i + count - 1) % count];
      const q = out[i];
      const dot = p[0] * q[0] + p[1] * q[1];
      const len = Math.hypot(p[0] + q[0], p[1] + q[1]) || 1;
      const mid: [number, number] = [(p[0] + q[0]) / len, (p[1] + q[1]) / len];
      const smooth = dot > 0.766;
      before.push(smooth ? mid : p);
      after.push(smooth ? mid : q);
      // Moving both edges in by r moves the corner by r / cos(half the turn) along the bisector.
      const k = r / Math.max(0.3, Math.sqrt((1 + dot) / 2));
      inward.push([-mid[0] * k, -mid[1] * k]);
    }
    let run = 0;
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const a = pts[i];
      const b = pts[j];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const na = after[i];
      const nb = before[j];
      const base = this.vertex(a[0], y0, a[1], na[0], 0, na[1], run, y0);
      this.vertex(b[0], y0, b[1], nb[0], 0, nb[1], run + len, y0);
      this.vertex(b[0], y1 - r, b[1], nb[0], 0, nb[1], run + len, y1 - r);
      this.vertex(a[0], y1 - r, a[1], na[0], 0, na[1], run, y1 - r);
      // Counter-clockwise in plan is clockwise from above in a frame whose z comes towards the eye: wind to face out.
      this.quad(base, base + 3, base + 2, base + 1);
      if (r > 0 && top) {
        const e = this.vertex(a[0] + inward[i][0], y1, a[1] + inward[i][1], 0, 1, 0, run, y1);
        this.vertex(b[0] + inward[j][0], y1, b[1] + inward[j][1], 0, 1, 0, run + len, y1);
        this.quad(base + 3, e, e + 1, base + 2);
      }
      run += len;
    }
    if (!top) return;
    const first = this.nv;
    for (let i = 0; i < count; i++) this.vertex(pts[i][0] + inward[i][0], y1, pts[i][1] + inward[i][1], 0, 1, 0, pts[i][0], pts[i][1]);
    for (let i = 1; i + 1 < count; i++) this.tri(first, first + i + 1, first + i);
  }

  /**
   * A profile carried along a line on the ground, in the flat park's own
   * coordinates: kerbs, copings, walls, shoes. Corners are mitred. `closed`
   * joins the end to the start. The profile is listed so that each face's
   * outside is to the right of the way it is listed (up the inner face, out
   * across the top, down the outer face, for a line with the park on its left).
   */
  sweep(line: readonly GroundPoint[], profile: readonly ProfilePoint[], closed = false) {
    const count = line.length;
    const faces = profile.length - 1;
    // Each face's normal in the plane square to the line, as (towards the left, up).
    const flat: [number, number][] = [];
    for (let j = 0; j < faces; j++) {
      const dd = profile[j + 1].d - profile[j].d;
      const dh = profile[j + 1].h - profile[j].h;
      const len = Math.hypot(dd, dh) || 1;
      flat.push([dh / len, -dd / len]);
    }
    const starts: [number, number][] = [];
    const ends: [number, number][] = [];
    for (let j = 0; j < faces; j++) {
      const soft = profile[j].soft === true;
      starts.push(soft && j > 0 ? flat[j - 1] : flat[j]);
      ends.push(soft && j + 1 < faces ? flat[j + 1] : flat[j]);
    }
    // The way to the left at each point, lengthened at corners so the profile keeps its width (a mitre).
    const left: [number, number][] = [];
    const along: number[] = [0];
    for (let i = 0; i < count; i++) {
      const a = line[closed ? (i + count - 1) % count : Math.max(0, i - 1)];
      const p = line[i];
      const b = line[closed ? (i + 1) % count : Math.min(count - 1, i + 1)];
      let ax = p.u - a.u;
      let az = p.v - a.v;
      let bx = b.u - p.u;
      let bz = b.v - p.v;
      const al = Math.hypot(ax, az);
      const bl = Math.hypot(bx, bz);
      if (al < 1e-9) {
        ax = bx;
        az = bz;
      } else {
        ax /= al;
        az /= al;
      }
      if (bl < 1e-9) {
        bx = ax;
        bz = az;
      } else {
        bx /= bl;
        bz /= bl;
      }
      if (al < 1e-9) {
        ax = bx;
        az = bz;
      }
      const mx = -(az + bz);
      const mz = ax + bx;
      const ml = Math.hypot(mx, mz) || 1;
      const cos = Math.max(0.5, Math.sqrt((1 + ax * bx + az * bz) / 2));
      left.push([mx / ml / cos, mz / ml / cos]);
      if (i > 0) along.push(along[i - 1] + Math.hypot(p.u - line[i - 1].u, p.v - line[i - 1].v));
    }
    const spans = closed ? count : count - 1;
    let round = 0;
    for (let j = 0; j < faces; j++) {
      const p0 = profile[j];
      const p1 = profile[j + 1];
      const kind = p0.kind ?? this.kind;
      const width = Math.hypot(p1.d - p0.d, p1.h - p0.h);
      const first = this.nv;
      for (let i = 0; i < count; i++) {
        const [lx, lz] = left[i];
        const unit = Math.hypot(lx, lz);
        const g = line[i];
        this.vertex(g.u + lx * p0.d, g.h + p0.h, g.v + lz * p0.d, (lx / unit) * starts[j][0], starts[j][1], (lz / unit) * starts[j][0], along[i], round, kind);
        this.vertex(g.u + lx * p1.d, g.h + p1.h, g.v + lz * p1.d, (lx / unit) * ends[j][0], ends[j][1], (lz / unit) * ends[j][0], along[i], round + width, kind);
      }
      for (let i = 0; i < spans; i++) {
        const a = first + i * 2;
        const b = first + ((i + 1) % count) * 2;
        this.quad(a, b, b + 1, a + 1);
      }
      round += width;
    }
  }

  /**
   * A pane of glass: a sheet `thick` metres through, given by its four
   * corners (counter-clockwise from the side it mostly faces). Its two faces
   * are drawn in the Mesher's tint with finish 0; its polished edges with
   * finish 1, where the light caught inside the glass comes out.
   */
  pane(a: Vec3, b: Vec3, c: Vec3, d: Vec3, thick: number) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vy = d[1] - a[1];
    const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx = (nx / len) * (thick / 2);
    ny = (ny / len) * (thick / 2);
    nz = (nz / len) * (thick / 2);
    const front = [a, b, c, d].map((p): Vec3 => [p[0] + nx, p[1] + ny, p[2] + nz]);
    const back = [a, b, c, d].map((p): Vec3 => [p[0] - nx, p[1] - ny, p[2] - nz]);
    const kind = this.kind;
    this.kind = 0;
    this.face(front[0], front[1], front[2], front[3]);
    this.face(back[1], back[0], back[3], back[2]);
    this.kind = 1;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.face(front[i], back[i], back[j], front[j]);
    }
    this.kind = kind;
  }

  /** The finished geometry, bent onto the hull. */
  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.position.slice(0, this.nv * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.normal.slice(0, this.nv * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colour.slice(0, this.nv * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, this.nv * 2), 2));
    geo.setAttribute('furnAux', new THREE.BufferAttribute(this.aux.slice(0, this.nv * 2), 2));
    geo.setIndex(new THREE.BufferAttribute(this.index.slice(0, this.ni), 1));
    return bendGeometry(geo);
  }
}

/** A smooth line through `points` (Catmull-Rom, centripetal), as `n` + 1 points evenly spaced along it. */
export function spline(points: readonly Vec3[], n: number): Vec3[] {
  const dense: Vec3[] = [];
  const count = points.length;
  const knot = (a: Vec3, b: Vec3) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])) || 1e-6;
  for (let i = 0; i + 1 < count; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(count - 1, i + 2)];
    const t0 = 0;
    const t1 = t0 + (i === 0 ? knot(p1, p2) : knot(p0, p1));
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + (i + 2 >= count ? knot(p1, p2) : knot(p2, p3));
    const STEPS = 24;
    for (let s = 0; s < STEPS || (i + 2 === count && s === STEPS); s++) {
      const t = t1 + ((t2 - t1) * s) / STEPS;
      const out: [number, number, number] = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        // With an end point doubled, mirror its neighbour through it so the curve leaves straight.
        const q0 = i === 0 ? 2 * p1[k] - p2[k] : p0[k];
        const q3 = i + 2 >= count ? 2 * p2[k] - p1[k] : p3[k];
        const a1 = (q0 * (t1 - t)) / (t1 - t0) + (p1[k] * (t - t0)) / (t1 - t0);
        const a2 = (p1[k] * (t2 - t)) / (t2 - t1) + (p2[k] * (t - t1)) / (t2 - t1);
        const a3 = (p2[k] * (t3 - t)) / (t3 - t2) + (q3 * (t - t2)) / (t3 - t2);
        const b1 = (a1 * (t2 - t)) / (t2 - t0) + (a2 * (t - t0)) / (t2 - t0);
        const b2 = (a2 * (t3 - t)) / (t3 - t1) + (a3 * (t - t1)) / (t3 - t1);
        out[k] = (b1 * (t2 - t)) / (t2 - t1) + (b2 * (t - t1)) / (t2 - t1);
      }
      dense.push(out);
    }
  }
  return resample(dense, n);
}

/** `n` + 1 points evenly spaced along a line of points. */
export function resample(points: readonly Vec3[], n: number): Vec3[] {
  const along: number[] = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]));
  const total = along[along.length - 1];
  const out: Vec3[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const want = (total * i) / n;
    while (k + 2 < points.length && along[k + 1] < want) k++;
    const span = along[k + 1] - along[k] || 1;
    const f = Math.max(0, Math.min(1, (want - along[k]) / span));
    const a = points[k];
    const b = points[k + 1];
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
  }
  return out;
}

/** The plan of a rectangle `sx` by `sz` with corners of radius `r`, each in `steps` flats: for prism(). */
export function roundedPlan(sx: number, sz: number, r: number, steps = 4): Vec2[] {
  const out: Vec2[] = [];
  const hx = sx / 2 - r;
  const hz = sz / 2 - r;
  const corners: [number, number, number][] = [[hx, hz, 0], [-hx, hz, Math.PI / 2], [-hx, -hz, Math.PI], [hx, -hz, (3 * Math.PI) / 2]];
  for (const [cx, cz, from] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = from + (i / steps) * (Math.PI / 2);
      out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  return out;
}

/** One Mesher per material of what is built: everything of one material ends up as one geometry. */
export interface Kit {
  metal: Mesher;
  stone: Mesher;
  timber: Mesher;
  glass: Mesher;
  sign: Mesher;
}

export const KIT_PARTS = ['metal', 'stone', 'timber', 'glass', 'sign'] as const;

export function makeKit(): Kit {
  return { metal: new Mesher(), stone: new Mesher(), timber: new Mesher(), glass: new Mesher(), sign: new Mesher() };
}

/** Stand what every Mesher of the kit draws next at (u, v), h metres up, turned `yaw` (as placeAt). */
export function placeKit(kit: Kit, u: number, v: number, h: number, yaw = 0) {
  for (const part of KIT_PARTS) kit[part].place(u, v, h, yaw);
}

/** Draw what follows through this matrix, in every Mesher of the kit. */
export function matrixKit(kit: Kit, m: THREE.Matrix4) {
  for (const part of KIT_PARTS) kit[part].setMatrix(m);
}

/** Draw what follows in the flat park's own coordinates, in every Mesher of the kit. */
export function homeKit(kit: Kit) {
  for (const part of KIT_PARTS) kit[part].home();
}
