import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Quality } from './light';
import { noise3, seeded, smoothstep } from './noise';
import { PARK, groundAt, inStream, insideWater, pathAt, terrainAt } from './park';
import type { RockColumns } from './rock-field';
import { creased } from './rock-mesh';
import type { Blocker } from './walker';

// The loose stone: blocks fallen from the crag lying at its foot, a few
// boulders set in groups along the pond's shore as a garden would set them,
// a line of stepping stones down to the water, and pebbles round the plunge
// pool. All are drawn from a handful of shapes, each placed, turned and
// sized by a seeded hand, and merged into one mesh that the massif's
// material paints: a block's beds tilt with the block.
//
// Placement is plain numbers (tested in ./rock.test): nothing on a path, on
// the bridge or the pavilion's terrace, and nothing taller than a shin in the
// line of sight from the axis walk to the fall.

export type LooseKind = 'talus' | 'shore' | 'step' | 'pebble';

export interface LooseStone {
  kind: LooseKind;
  /** Which of the shapes. */
  shape: number;
  /** Where its middle stands, unrolled (m); `h` is its bottom. */
  u: number;
  v: number;
  h: number;
  /** Turned about up, then tipped about its own long and short axes (radians). */
  yaw: number;
  tipX: number;
  tipZ: number;
  /** Half its length, height and width (m). */
  size: [number, number, number];
  /** Where in the beds it was cut from: a plan offset and a rock height (m). */
  bed: [number, number, number];
}

/** Boulders and blocks: how many shapes, and how finely each is made (an icosphere's subdivisions). */
const BLOCK_SHAPES = 6;
const PEBBLE_SHAPES = 4;
/** How many stones of each kind at high quality; fewer at lower. */
const COUNTS = { talus: 190, shore: 22, pebble: 520 } as const;
const SCALE: Record<Quality, number> = { low: 0.4, medium: 0.7, high: 1 };

/** The line of sight from the end of the axis walk to the foot of the fall, kept clear of anything above a shin. */
const SIGHT = { u0: -3, v0: 50.5, u1: 4, v1: 126.5, clear: 7.5, shin: 0.45 } as const;

/** Metres from (u, v) to the sight line from the axis walk to the fall. */
export function toSightLine(u: number, v: number) {
  const { u0, v0, u1, v1 } = SIGHT;
  const su = u1 - u0;
  const sv = v1 - v0;
  const t = Math.max(0, Math.min(1, ((u - u0) * su + (v - v0) * sv) / (su * su + sv * sv)));
  return Math.hypot(u - (u0 + su * t), v - (v0 + sv * t));
}

/** Is a stone of plan radius `r` clear of every path, the bridge, the pavilion's terrace and the promenade's strip? */
export function clearOfWays(u: number, v: number, r: number) {
  if (v < PARK.stripV + 3 + r) return false;
  if (pathAt(u, v, r + 0.45)) return false;
  const b = PARK.bridge;
  if (u > b.u0 - r - 1 && u < b.u1 + r + 1 && Math.abs(v - b.v) < b.halfWidth + r + 0.8) return false;
  const pv = PARK.pavilion;
  if (Math.hypot(u - pv.u, v - pv.v) < pv.r + r + 0.6) return false;
  return true;
}

/** The lowest the land gets under a stone's footprint (m): it is sunk below that, so no stone floats on a slope. */
function lowestUnder(u: number, v: number, r: number) {
  let lo = terrainAt(u, v);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    lo = Math.min(lo, terrainAt(u + Math.cos(a) * r, v + Math.sin(a) * r));
  }
  return lo;
}

/** Plan points along a column grid, read bilinearly. */
function gridReader(columns: RockColumns, grid: Float32Array) {
  const { u0, v0, nu, nv } = columns;
  const { cell } = columns.spec;
  return (u: number, v: number) => {
    const x = Math.max(0, Math.min(nu - 1.001, (u - u0) / cell));
    const y = Math.max(0, Math.min(nv - 1.001, (v - v0) / cell));
    const i = x | 0;
    const j = y | 0;
    const fx = x - i;
    const fy = y - j;
    const c = j * nu + i;
    return (grid[c] * (1 - fx) + grid[c + 1] * fx) * (1 - fy) + (grid[c + nu] * (1 - fx) + grid[c + nu + 1] * fx) * fy;
  };
}

/** Where the loose stone lies. Pure numbers: the same every time for a quality. */
export function placeLooseStone(columns: RockColumns, quality: Quality): LooseStone[] {
  const out: LooseStone[] = [];
  const rnd = seeded(4410);
  const scale = SCALE[quality];
  const land = gridReader(columns, columns.land);
  const outside = gridReader(columns, columns.outside);
  const { u0, v0, nu, nv } = columns;
  const { cell } = columns.spec;
  const u1 = u0 + (nu - 1) * cell;
  const v1 = v0 + (nv - 1) * cell;
  const bed = (): [number, number, number] => [rnd() * 90 - 45, 1 + rnd() * 18, rnd() * 90 - 45];
  const taken: { u: number; v: number; r: number }[] = [];
  const free = (u: number, v: number, r: number) => taken.every((t) => Math.hypot(t.u - u, t.v - v) > t.r + r + 0.05);

  // Talus: blocks at the foot of the steep faces, most of them small, a few the size of a car.
  const talusWanted = Math.round(COUNTS.talus * scale);
  for (let tries = 0; tries < talusWanted * 40 && out.length < talusWanted; tries++) {
    const u = u0 + 2 + rnd() * (u1 - u0 - 4);
    const v = v0 + 2 + rnd() * (v1 - v0 - 4);
    // Just off the rock, or on its thin edge.
    const off = outside(u, v);
    if (off > 2.4) continue;
    const here = land(u, v);
    // A face above: the land 2.5 m away stands well over this spot in some direction.
    let rise = 0;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      rise = Math.max(rise, land(u + Math.cos(a) * 2.6, v + Math.sin(a) * 2.6) - here);
    }
    if (rise < 1.6) continue;
    // Only where a block would come to rest: the foot of the face or a ledge, not partway down an inclined face.
    const lean = Math.max(Math.abs(land(u + 0.6, v) - land(u - 0.6, v)), Math.abs(land(u, v + 0.6) - land(u, v - 0.6))) / 1.2;
    if (lean > 0.35) continue;
    const big = rnd() ** 3;
    const half = 0.18 + 1.25 * big;
    const hy = half * (0.45 + 0.25 * rnd());
    const r = half * 0.95;
    if (here - terrainAt(u, v) > 0.3 || insideWater(u, v) > -0.4 - r || inStream(u, v) >= 0) continue;
    if (!clearOfWays(u, v, r) || !free(u, v, r)) continue;
    if (hy * 1.4 > SIGHT.shin && toSightLine(u, v) < SIGHT.clear + r) continue;
    taken.push({ u, v, r });
    const sink = hy * (0.25 + 0.2 * rnd());
    out.push({
      kind: 'talus',
      shape: Math.floor(rnd() * BLOCK_SHAPES),
      u,
      v,
      h: lowestUnder(u, v, r * 0.8) - sink,
      yaw: rnd() * Math.PI * 2,
      tipX: (rnd() - 0.5) * 0.5,
      tipZ: (rnd() - 0.5) * 0.5,
      size: [half, hy, half * (0.6 + 0.35 * rnd())],
      bed: bed()
    });
  }

  // Boulders on the pond's shore, in twos and threes, half in the water.
  const { pond } = PARK;
  const sites: { u: number; v: number }[] = [];
  for (let k = 0; k < 64 && sites.length < Math.round(9 * scale); k++) {
    const a = rnd() * Math.PI * 2;
    // Out from the pond's middle to its edge.
    let lo = 0;
    let hi = 70;
    for (let s = 0; s < 22; s++) {
      const mid = (lo + hi) / 2;
      if (insideWater(pond.u + Math.cos(a) * mid, pond.v + Math.sin(a) * mid) > 0) lo = mid;
      else hi = mid;
    }
    const u = pond.u + Math.cos(a) * lo;
    const v = pond.v + Math.sin(a) * lo;
    if (Math.hypot(u - PARK.plunge.u, v - PARK.plunge.v) < PARK.plunge.r + 6) continue;
    if (toSightLine(u, v) < SIGHT.clear + 3 || !clearOfWays(u, v, 1.6)) continue;
    if (sites.some((s) => Math.hypot(s.u - u, s.v - v) < 14)) continue;
    sites.push({ u, v });
    const group = 1 + Math.floor(rnd() * 3);
    for (let g = 0; g < group; g++) {
      const half = g === 0 ? 0.65 + 0.55 * rnd() : 0.3 + 0.35 * rnd();
      const hy = half * (0.5 + 0.2 * rnd());
      const ga = rnd() * Math.PI * 2;
      const gu = u + Math.cos(ga) * (g === 0 ? 0 : half + 0.9);
      const gv = v + Math.sin(ga) * (g === 0 ? 0 : half + 0.9);
      if (!clearOfWays(gu, gv, half) || !free(gu, gv, half * 0.9)) continue;
      taken.push({ u: gu, v: gv, r: half * 0.9 });
      out.push({
        kind: 'shore',
        shape: Math.floor(rnd() * BLOCK_SHAPES),
        u: gu,
        v: gv,
        h: lowestUnder(gu, gv, half * 0.7) - hy * 0.35,
        yaw: rnd() * Math.PI * 2,
        tipX: (rnd() - 0.5) * 0.3,
        tipZ: (rnd() - 0.5) * 0.3,
        size: [half, hy, half * (0.65 + 0.3 * rnd())],
        bed: bed()
      });
    }
  }

  // Stepping stones from the pond loop down into the shallows on the south-east shore, a stride apart.
  const from = { u: 24, v: 54.2 };
  const dir = { u: pond.u + 14 - from.u, v: pond.v - from.v };
  const len = Math.hypot(dir.u, dir.v);
  dir.u /= len;
  dir.v /= len;
  let s = 0.4;
  for (let n = 0; n < 12; n++, s += 0.72 + 0.08 * rnd()) {
    const side = (rnd() - 0.5) * 0.3 + Math.sin(n * 1.3) * 0.18;
    const u = from.u + dir.u * s - dir.v * side;
    const v = from.v + dir.v * s + dir.u * side;
    if (pathAt(u, v, 0.35)) continue;
    const wet = insideWater(u, v);
    // Into the water as far as it is ankle deep.
    if (wet > 0 && PARK.waterH - terrainAt(u, v) > 0.2) break;
    const half = 0.3 + 0.06 * rnd();
    const top = wet > 0 ? PARK.waterH + 0.07 : groundAt(u, v) + 0.045;
    const hy = 0.11;
    taken.push({ u, v, r: half });
    out.push({ kind: 'step', shape: Math.floor(rnd() * BLOCK_SHAPES), u, v, h: top - 2 * hy, yaw: rnd() * Math.PI, tipX: 0, tipZ: 0, size: [half, hy, half * 0.8], bed: bed() });
  }

  // Pebbles round the plunge pool's edge, from just under the water to a metre or so up the bank.
  const { plunge } = PARK;
  const pebbles = Math.round(COUNTS.pebble * scale);
  let placed = 0;
  for (let tries = 0; tries < pebbles * 30 && placed < pebbles; tries++) {
    const a = rnd() * Math.PI * 2;
    const d = plunge.r - 3 + rnd() * 7;
    const u = plunge.u + Math.cos(a) * d;
    const v = plunge.v + Math.sin(a) * d;
    const wet = insideWater(u, v);
    if (wet > 0.7 || wet < -1.6) continue;
    const g = terrainAt(u, v);
    // Not on the steep rock behind the pool, nor on the bridge or a path.
    if (Math.abs(terrainAt(u + 0.4, v) - g) > 0.3 || Math.abs(terrainAt(u, v + 0.4) - g) > 0.3) continue;
    if (!clearOfWays(u, v, 0.1) || toSightLine(u, v) < 1.5) continue;
    const half = 0.035 + 0.16 * rnd() ** 2.2;
    placed++;
    out.push({
      kind: 'pebble',
      shape: Math.floor(rnd() * PEBBLE_SHAPES),
      u,
      v,
      h: g - half * (0.25 + 0.3 * rnd()),
      yaw: rnd() * Math.PI * 2,
      tipX: (rnd() - 0.5) * 0.4,
      tipZ: (rnd() - 0.5) * 0.4,
      size: [half, half * (0.45 + 0.25 * rnd()), half * (0.6 + 0.3 * rnd())],
      bed: bed()
    });
  }
  return out;
}

/** The solid ones for the walker: anything knee high or more. Pebbles and stepping stones are walked over. */
export function looseBlockers(stones: readonly LooseStone[]): Blocker[] {
  const out: Blocker[] = [];
  for (const s of stones) {
    if (s.kind === 'pebble' || s.kind === 'step') continue;
    const top = s.h + s.size[1] * 2;
    if (top - groundAt(s.u, s.v) < 0.35) continue;
    out.push({ kind: 'post', u: s.u, v: s.v, r: Math.max(s.size[0], s.size[2]) * 0.85, top });
  }
  return out;
}

interface Shape {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  /** Its lowest point (y), on the unit scale. */
  bottom: number;
}

/**
 * A block of sandstone on the unit scale: a rounded box, roughened, with a
 * few faces broken off flat where it split along a joint or a bed.
 */
function blockShape(seed: number, detail: number): Shape {
  const rnd = seeded(seed);
  const ico = mergeVertices(new THREE.IcosahedronGeometry(1, detail));
  const pos = ico.getAttribute('position') as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  const power = 3 + 2.5 * rnd();
  const cuts: { n: THREE.Vector3; at: number }[] = [];
  for (let k = 0, n = 2 + Math.floor(rnd() * 3); k < n; k++) {
    const a = rnd() * Math.PI * 2;
    const up = rnd() < 0.4 ? 0.6 + 0.4 * rnd() : (rnd() - 0.5) * 0.6;
    const nrm = new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize();
    cuts.push({ n: nrm, at: 0.62 + 0.25 * rnd() });
  }
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).normalize();
    // A rounded box: the superellipsoid's radius in this direction.
    const r = (Math.abs(p.x) ** power + Math.abs(p.y) ** power + Math.abs(p.z) ** power) ** (-1 / power);
    p.multiplyScalar(r * (1 + 0.1 * (noise3(p.x * 1.7 + seed, p.y * 1.7, p.z * 1.7) - 0.5) + 0.04 * (noise3(p.x * 5 + seed, p.y * 5, p.z * 5) - 0.5)));
    for (const c of cuts) {
      const d = p.dot(c.n) - c.at;
      if (d > 0) p.addScaledVector(c.n, -d * 0.97);
    }
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  let bottom = Infinity;
  for (let i = 0; i < pos.count; i++) bottom = Math.min(bottom, pos.getY(i));
  const skin = creased(pos.array as Float32Array, (ico.getIndex() as THREE.BufferAttribute).array as Uint32Array, 0.8);
  ico.dispose();
  return { ...skin, bottom };
}

/** A water-worn pebble: a squashed, smooth, slightly lumpy ball. */
function pebbleShape(seed: number, detail: number): Shape {
  const ico = mergeVertices(new THREE.IcosahedronGeometry(1, detail));
  const pos = ico.getAttribute('position') as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    p.multiplyScalar(1 + 0.16 * (noise3(p.x * 1.3 + seed, p.y * 1.3, p.z * 1.3) - 0.5));
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  ico.computeVertexNormals();
  const index = (ico.getIndex() as THREE.BufferAttribute).array;
  const out = {
    position: new Float32Array(pos.array as Float32Array),
    normal: new Float32Array((ico.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array),
    index: new Uint32Array(index),
    bottom: -1
  };
  ico.dispose();
  return out;
}

export interface LooseBuild {
  /** Unrolled (u, h, v) before bending: the caller bends. */
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  place: Float32Array;
  /** Height above the stone's own bottom over its height, 0 to 1: for the shade where it meets the ground. */
  rise: Float32Array;
  /** How many corners each stone has, in the order given. */
  counts: Uint32Array;
}

/** Every stone as one mesh: each shape turned, sized and set in place. */
export function looseGeometry(stones: readonly LooseStone[], quality: Quality): LooseBuild {
  // Big blocks are an icosphere split twice (320 triangles), small ones once (80); pebbles 80 or, under 9 cm, 20.
  const fine = quality === 'low' ? 1 : 2;
  const blocks = Array.from({ length: BLOCK_SHAPES }, (_, k) => blockShape(610 + k * 37, fine));
  const smallBlocks = Array.from({ length: BLOCK_SHAPES }, (_, k) => blockShape(610 + k * 37, 1));
  const pebbles = Array.from({ length: PEBBLE_SHAPES }, (_, k) => pebbleShape(820 + k * 13, 1));
  const grit = Array.from({ length: PEBBLE_SHAPES }, (_, k) => pebbleShape(820 + k * 13, 0));
  const pick = (s: LooseStone) =>
    s.kind === 'pebble' ? (s.size[0] < 0.09 ? grit : pebbles)[s.shape] : s.size[0] < 0.45 ? smallBlocks[s.shape] : blocks[s.shape];
  let points = 0;
  let corners = 0;
  for (const s of stones) {
    const shape = pick(s);
    points += shape.position.length / 3;
    corners += shape.index.length;
  }
  const position = new Float32Array(points * 3);
  const normal = new Float32Array(points * 3);
  const place = new Float32Array(points * 3);
  const rise = new Float32Array(points);
  const index = new Uint32Array(corners);
  const counts = new Uint32Array(stones.length);
  const m = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  let at = 0;
  let ci = 0;
  for (let i = 0; i < stones.length; i++) {
    const s = stones[i];
    const shape = pick(s);
    const [sx, sy, sz] = s.size;
    q.setFromEuler(e.set(s.tipX, s.yaw, s.tipZ, 'YXZ'));
    // The shape's bottom rests at h.
    m.compose(p.set(s.u, s.h - shape.bottom * sy, s.v), q, n.set(sx, sy, sz));
    nm.getNormalMatrix(m);
    const count = shape.position.length / 3;
    counts[i] = count;
    for (let k = 0; k < count; k++) {
      p.fromArray(shape.position, k * 3);
      const ly = p.y;
      place[(at + k) * 3] = p.x * sx + s.bed[0];
      place[(at + k) * 3 + 1] = p.y * sy + s.bed[1];
      place[(at + k) * 3 + 2] = p.z * sz + s.bed[2];
      rise[at + k] = smoothstep(shape.bottom, shape.bottom + 0.9, ly);
      p.applyMatrix4(m);
      p.toArray(position, (at + k) * 3);
      n.fromArray(shape.normal, k * 3).applyMatrix3(nm).normalize();
      n.toArray(normal, (at + k) * 3);
    }
    for (let k = 0; k < shape.index.length; k++) index[ci + k] = shape.index[k] + at;
    at += count;
    ci += shape.index.length;
  }
  return { position, normal, index, place, rise, counts };
}
