import * as THREE from 'three';

// The one vertex layout of everything that grows in the park, and a mesh that
// is filled a vertex at a time. Trees, hedges, flowers and ferns are all made
// of two things: tubes of wood, and flat cards that carry a picture of a spray
// of leaves from the atlas (./plants-atlas). One material draws both
// (./plants-material); what a vertex is, it says in `look`.
//
//   position, normal   metres, in the plant's own frame (y up) or the park frame
//   uv                 leaves: a place in the atlas. Wood: x once round the limb (0 to 1), y metres along it
//   wind               x  sway with the whole plant (m per m/s of wind)
//                      y  sway with its branch (m per m/s)
//                      z  flutter of its own (m per m/s)
//                      w  phase, 0 to 1: one number per branch, so a branch moves as one
//   look               x  kind of bark, or of leaf (BARK, LEAF below)
//                      y  how open to the sky: 1 on the outside of a crown, towards 0 deep inside it
//                      z  leaves: a shift of colour, -1 (older, darker) to 1 (younger, yellower). Wood: the limb's radius (m)
//                      w  1 for a leaf card, 0 for wood

export const BARK = { zelkova: 0, birch: 1, cherry: 2, pine: 3, stem: 4, heart: 5, moss: 6, clipped: 7 } as const;
/** Leaves that let the light through green, petals that let it through pale, and needles that hardly let it through. */
export const LEAF = { green: 0, petal: 1, needle: 2 } as const;

export type V3 = [number, number, number];

export const v3 = {
  add: (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  sub: (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: V3) => Math.hypot(a[0], a[1], a[2]),
  norm: (a: V3): V3 => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
  },
  lerp: (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  /** Any unit vector square to `a` (unit length). */
  square: (a: V3): V3 => v3.norm(Math.abs(a[1]) < 0.9 ? v3.cross(a, [0, 1, 0]) : v3.cross(a, [1, 0, 0])),
  /** `a` turned by `angle` about the unit vector `axis`. */
  turn: (a: V3, axis: V3, angle: number): V3 => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const d = v3.dot(a, axis) * (1 - c);
    const x = v3.cross(axis, a);
    return [a[0] * c + x[0] * s + axis[0] * d, a[1] * c + x[1] * s + axis[1] * d, a[2] * c + x[2] * s + axis[2] * d];
  }
};

export class PlantMesh {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  wind: Float32Array;
  look: Float32Array;
  index: Uint32Array;
  vertices = 0;
  indices = 0;

  constructor(vertexRoom = 2048, indexRoom = 4096) {
    this.position = new Float32Array(vertexRoom * 3);
    this.normal = new Float32Array(vertexRoom * 3);
    this.uv = new Float32Array(vertexRoom * 2);
    this.wind = new Float32Array(vertexRoom * 4);
    this.look = new Float32Array(vertexRoom * 4);
    this.index = new Uint32Array(indexRoom);
  }

  get triangles() {
    return this.indices / 3;
  }

  /** Make room for `more` vertices and `moreIndices` indices. */
  reserve(more: number, moreIndices: number) {
    const need = this.vertices + more;
    if (need * 3 > this.position.length) {
      const room = Math.max(need, Math.ceil((this.position.length / 3) * 1.6));
      const fit = (old: Float32Array, size: number) => {
        const next = new Float32Array(room * size);
        next.set(old.subarray(0, this.vertices * size));
        return next;
      };
      this.position = fit(this.position, 3);
      this.normal = fit(this.normal, 3);
      this.uv = fit(this.uv, 2);
      this.wind = fit(this.wind, 4);
      this.look = fit(this.look, 4);
    }
    const needIndices = this.indices + moreIndices;
    if (needIndices > this.index.length) {
      const next = new Uint32Array(Math.max(needIndices, Math.ceil(this.index.length * 1.6)));
      next.set(this.index.subarray(0, this.indices));
      this.index = next;
    }
  }

  /** Add a vertex; returns its number. `w` is its wind (4 numbers), `l` its look (4 numbers). */
  vertex(p: V3, n: V3, s: number, t: number, w: readonly number[], l: readonly number[]) {
    this.reserve(1, 0);
    const i = this.vertices++;
    this.position.set(p, i * 3);
    this.normal.set(n, i * 3);
    this.uv[i * 2] = s;
    this.uv[i * 2 + 1] = t;
    this.wind.set(w, i * 4);
    this.look.set(l, i * 4);
    return i;
  }

  triangle(a: number, b: number, c: number) {
    this.reserve(0, 3);
    this.index[this.indices++] = a;
    this.index[this.indices++] = b;
    this.index[this.indices++] = c;
  }

  /** Two triangles on four vertices given round the edge. */
  quad(a: number, b: number, c: number, d: number) {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  /**
   * Add another mesh, moved by `matrix`. Its phase is shifted by `phase`, so
   * copies of one plant do not move as one; its leaves' colour by `hue`; and
   * its openness to the sky is scaled by `open`.
   */
  append(src: PlantMesh, matrix: THREE.Matrix4, phase = 0, hue = 0, open = 1) {
    this.reserve(src.vertices, src.indices);
    const e = matrix.elements;
    const base = this.vertices;
    // Plants are turned and evenly scaled, never sheared: the matrix's own 3 by 3 turns the normals, to be made unit length after.
    const scale = Math.hypot(e[0], e[1], e[2]) || 1;
    for (let i = 0; i < src.vertices; i++) {
      const x = src.position[i * 3];
      const y = src.position[i * 3 + 1];
      const z = src.position[i * 3 + 2];
      const k = (base + i) * 3;
      this.position[k] = e[0] * x + e[4] * y + e[8] * z + e[12];
      this.position[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      this.position[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const nx = src.normal[i * 3];
      const ny = src.normal[i * 3 + 1];
      const nz = src.normal[i * 3 + 2];
      this.normal[k] = (e[0] * nx + e[4] * ny + e[8] * nz) / scale;
      this.normal[k + 1] = (e[1] * nx + e[5] * ny + e[9] * nz) / scale;
      this.normal[k + 2] = (e[2] * nx + e[6] * ny + e[10] * nz) / scale;
      const q = (base + i) * 4;
      // A bigger copy sways further.
      this.wind[q] = src.wind[i * 4] * scale;
      this.wind[q + 1] = src.wind[i * 4 + 1] * scale;
      this.wind[q + 2] = src.wind[i * 4 + 2] * scale;
      this.wind[q + 3] = (src.wind[i * 4 + 3] + phase) % 1;
      const leaf = src.look[i * 4 + 3] > 0.5;
      this.look[q] = src.look[i * 4];
      this.look[q + 1] = src.look[i * 4 + 1] * open;
      this.look[q + 2] = leaf ? Math.max(-1, Math.min(1, src.look[i * 4 + 2] + hue)) : src.look[i * 4 + 2] * scale;
      this.look[q + 3] = src.look[i * 4 + 3];
    }
    this.uv.set(src.uv.subarray(0, src.vertices * 2), base * 2);
    for (let i = 0; i < src.indices; i++) this.index[this.indices + i] = src.index[i] + base;
    this.vertices += src.vertices;
    this.indices += src.indices;
  }

  toGeometry() {
    const geo = new THREE.BufferGeometry();
    const n = this.vertices;
    geo.setAttribute('position', new THREE.BufferAttribute(this.position.slice(0, n * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.normal.slice(0, n * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    geo.setAttribute('plantsWind', new THREE.BufferAttribute(this.wind.slice(0, n * 4), 4));
    geo.setAttribute('plantsLook', new THREE.BufferAttribute(this.look.slice(0, n * 4), 4));
    geo.setIndex(new THREE.BufferAttribute(n > 65535 ? this.index.slice(0, this.indices) : new Uint16Array(this.index.subarray(0, this.indices)), 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

export interface TubeNode {
  p: V3;
  /** Radius (m). */
  r: number;
  /** Metres along the limb from where it starts. */
  along: number;
  /** Sway with the whole plant and with the branch, here (see the layout above). */
  sway: number;
  flex: number;
}

/**
 * A limb: a tube of `sides` faces round the line through `nodes`. Its rings
 * are carried along the line without twisting, so the bark does not spiral.
 */
export function addTube(mesh: PlantMesh, nodes: readonly TubeNode[], sides: number, bark: number, phase: number, open = 1) {
  if (nodes.length < 2) return;
  let normal: V3 | null = null;
  const first = mesh.vertices;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[Math.max(0, i - 1)].p;
    const b = nodes[Math.min(nodes.length - 1, i + 1)].p;
    const t = v3.norm(v3.sub(b, a));
    normal = normal ? v3.norm(v3.sub(normal, v3.scale(t, v3.dot(normal, t)))) : v3.square(t);
    const across = v3.cross(t, normal);
    const node = nodes[i];
    for (let k = 0; k <= sides; k++) {
      const ang = (k / sides) * Math.PI * 2;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const n: V3 = [normal[0] * c + across[0] * s, normal[1] * c + across[1] * s, normal[2] * c + across[2] * s];
      mesh.vertex(v3.add(node.p, n, node.r), n, k / sides, node.along, [node.sway, node.flex, 0, phase], [bark, open, node.r, 0]);
    }
  }
  const ring = sides + 1;
  for (let i = 0; i + 1 < nodes.length; i++) {
    for (let k = 0; k < sides; k++) {
      const a = first + i * ring + k;
      mesh.quad(a, a + 1, a + ring + 1, a + ring);
    }
  }
}

export interface Card {
  /** Where the spray is attached: the middle of the card's bottom edge. */
  at: V3;
  /** Unit vectors: along the spray from its foot, and across it. */
  dir: V3;
  side: V3;
  length: number;
  width: number;
  /** Which picture of the atlas. */
  tile: number;
  /** The normal it is lit by: part its own, part the crown's. */
  normal: V3;
  sway: number;
  flex: number;
  /** Flutter at its free end (m per m/s). */
  flutter: number;
  phase: number;
  leaf: number;
  open: number;
  hue: number;
  /** Shown mirrored. */
  flip: boolean;
  /**
   * How far its middle line stands out of the plane of its edges, as a share
   * of half its width: a spray is a shallow ridge or trough, not a sheet, and
   * so is never seen as a line when looked at edge on. 0 or absent for flat.
   */
  fold?: number;
  /**
   * Standing on the ground (a reed, a fern frond), not on a branch: its foot
   * keeps still and only its free end moves, by `flex` and `flutter`.
   */
  rooted?: boolean;
}

/** The atlas is a square of TILES by TILES pictures; a card shows one, inset by a margin so its neighbours never bleed in. */
export const TILES = 4;
const TILE_INSET = 0.012;

/** The four corners of a tile in the atlas: [u0, v0, u1, v1], with v0 at the foot of the picture. */
export function tileUv(tile: number): [number, number, number, number] {
  const col = tile % TILES;
  const row = Math.floor(tile / TILES);
  return [(col + TILE_INSET) / TILES, (row + 1 - TILE_INSET) / TILES, (col + 1 - TILE_INSET) / TILES, (row + TILE_INSET) / TILES];
}

/**
 * A card carrying one picture of the atlas. `grow` scales it about its middle
 * (for the far versions of a tree); `flat` leaves out its fold, for cards too
 * far off for the fold to be seen.
 */
export function addCard(mesh: PlantMesh, card: Card, grow = 1, flat = false) {
  const [u0, v0, u1, v1] = tileUv(card.tile);
  const ua = card.flip ? u1 : u0;
  const ub = card.flip ? u0 : u1;
  const length = card.length * grow;
  const half = (card.width * grow) / 2;
  const foot = v3.add(card.at, card.dir, (card.length - length) / 2);
  const tip = v3.add(foot, card.dir, length);
  const look = [card.leaf, card.open, card.hue, 1];
  const still = card.rooted ? [0, 0, 0, card.phase] : [card.sway, card.flex, card.flutter * 0.25, card.phase];
  const free = [card.sway, card.flex, card.flutter, card.phase];
  const a = mesh.vertex(v3.add(foot, card.side, -half), card.normal, ua, v0, still, look);
  const b = mesh.vertex(v3.add(foot, card.side, half), card.normal, ub, v0, still, look);
  const c = mesh.vertex(v3.add(tip, card.side, half), card.normal, ub, v1, free, look);
  const d = mesh.vertex(v3.add(tip, card.side, -half), card.normal, ua, v1, free, look);
  if (flat || !card.fold) {
    mesh.quad(a, b, c, d);
    return;
  }
  // The card's own face, whatever normal it is lit by.
  const face = v3.cross(card.side, card.dir);
  const rise = card.fold * half;
  const um = (ua + ub) / 2;
  const m0 = mesh.vertex(v3.add(foot, face, rise), card.normal, um, v0, still, look);
  const m1 = mesh.vertex(v3.add(tip, face, rise), card.normal, um, v1, free, look);
  mesh.quad(a, m0, m1, d);
  mesh.quad(m0, b, c, m1);
}

/**
 * A closed lump, for the dark heart of a shrub or a moss cushion, so that
 * nothing shows through between its leaves: a dome of `rings` by `sides` over
 * an oval of radii (rx, ry, rz) standing on `at`, drawn as `bark` (BARK.heart
 * or BARK.moss).
 */
export function addDome(mesh: PlantMesh, at: V3, rx: number, ry: number, rz: number, sides: number, rings: number, bark: number, open: number) {
  const first = mesh.vertices;
  for (let j = 0; j <= rings; j++) {
    const lat = (j / rings) * (Math.PI / 2);
    const y = Math.sin(lat);
    const ring = Math.cos(lat);
    for (let k = 0; k <= sides; k++) {
      const ang = (k / sides) * Math.PI * 2;
      const x = Math.cos(ang) * ring;
      const z = Math.sin(ang) * ring;
      const n = v3.norm([x / rx, y / ry, z / rz]);
      mesh.vertex([at[0] + x * rx, at[1] + y * ry, at[2] + z * rz], n, k / sides, y * ry, [0, 0, 0, 0], [bark, open * (0.5 + 0.5 * y), Math.max(rx, rz), 0]);
    }
  }
  const row = sides + 1;
  for (let j = 0; j < rings; j++) {
    for (let k = 0; k < sides; k++) {
      const a = first + j * row + k;
      mesh.quad(a, a + row, a + row + 1, a + 1);
    }
  }
}
