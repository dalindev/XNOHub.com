import * as THREE from 'three';
import { FLOOR_R, matrixAt } from './frame';
import { noise2, seeded } from './noise';
import { PARK } from './park';
import { BARK, LEAF, PlantMesh, addCard, v3, type Card, type V3 } from './plants-build';
import { hedgeRuns, type HedgeRun } from './plants-place';
import { LOW, plantLow, type LowKind, type LowSpot } from './plants-under';

// The low planting as meshes (the plan is ./plants-under): a few shapes of
// each plant, grown here at their kind's middle height and drawn as copies in
// one batch, each copy turned, scaled to its own height and tinted; and the
// clipped hedge, built along its line and bent onto the hull.
//
//   azalea     a clipped mound: a dark heart and 46 sprays of leaves and flowers round it
//   lavender, cosmos, fountain grass, iris, reedmace
//              clumps of upright cards crossing at the middle, rooted: their tops move in the wind
//   fern       eight fronds springing out of a crown like a shuttlecock
//   moss       a low lumpy cushion
//   rough      a bank shrub: three lumps of small glossy leaves
//   hedge      a box with a rounded top, cut a little narrower at the top than the foot, its faces
//              painted as crowded small leaves (./plants-material) and fringed with sprays

/** The atlas's pictures (./plants-atlas). */
const TILE = { hedge: 8, azalea: 9, lavender: 10, fountain: 11, reed: 12, iris: 13, fern: 14, cosmos: 15 } as const;

const UP: V3 = [0, 1, 0];

/** A card from its foot along `dir`, its face turned as near `face` as it can be, lit by `normal`. */
function cardOf(at: V3, dir: V3, face: V3, length: number, width: number, tile: number, o: Partial<Card> & { normal: V3; phase: number }): Card {
  let f = v3.sub(face, v3.scale(dir, v3.dot(face, dir)));
  f = v3.len(f) < 1e-3 ? v3.square(dir) : v3.norm(f);
  return {
    at,
    dir,
    side: v3.cross(dir, f),
    length,
    width,
    tile,
    sway: 0,
    flex: 0,
    flutter: 0,
    leaf: LEAF.green,
    open: 1,
    hue: 0,
    flip: false,
    ...o
  };
}

const MIDDLE = (kind: LowKind) => LOW[kind].tall[0] + LOW[kind].tall[1] / 2;

interface Clump {
  tile: number;
  cards: number;
  /** The card's size (m): height, width. */
  tall: number;
  wide: number;
  /** The most a card leans from upright (radians), and how far apart the cards' feet are (m). */
  lean: number;
  spread: number;
  leaf: number;
  /** Sway of its top (m per m/s of wind), and flutter. */
  flex: number;
  flutter: number;
  fold: number;
  /** How far its light comes from straight up rather than off the card's face: a clump is lit as a mound. */
  up: number;
}

/** Upright cards crossing at the middle, every way round: a clump of flowers, grass, reeds or irises. Far off, one card fewer and flat. */
function clump(mesh: PlantMesh, rand: () => number, c: Clump, far: boolean) {
  const turn = rand() * Math.PI;
  const cards = far ? Math.max(2, c.cards - 1) : c.cards;
  for (let i = 0; i < cards; i++) {
    const a = turn + (i / cards) * Math.PI + (rand() - 0.5) * 0.35;
    const face: V3 = [Math.cos(a), 0, Math.sin(a)];
    const across: V3 = [-Math.sin(a), 0, Math.cos(a)];
    const tilt = (rand() - 0.5) * 2 * c.lean;
    const dir = v3.norm([across[0] * Math.sin(tilt), Math.cos(tilt), across[2] * Math.sin(tilt)]);
    const foot: V3 = [(rand() - 0.5) * c.spread, -0.03, (rand() - 0.5) * c.spread];
    const size = 0.88 + rand() * 0.24;
    const normal = v3.norm(v3.add(v3.scale(UP, c.up), face, (1 - c.up) * (rand() < 0.5 ? 1 : -1)));
    addCard(mesh, cardOf(foot, dir, face, c.tall * size, c.wide * size, c.tile, {
      normal,
      flex: c.flex,
      flutter: c.flutter,
      phase: rand(),
      leaf: c.leaf,
      hue: (rand() - 0.5) * 0.8,
      flip: rand() < 0.5,
      fold: far ? 0 : c.fold * (0.6 + rand() * 0.8),
      rooted: true,
      open: 0.85 + rand() * 0.15
    }));
  }
}

/** A closed lumpy dome over an oval (radii rx, ry, rz) standing on `at`: a shrub's dark heart, or a cushion of moss. */
function lump(mesh: PlantMesh, at: V3, rx: number, ry: number, rz: number, sides: number, rings: number, bark: number, open: number, seed: number) {
  const first = mesh.vertices;
  for (let j = 0; j <= rings; j++) {
    const lat = (j / rings) * (Math.PI / 2);
    const y = Math.sin(lat);
    const ring = Math.cos(lat);
    for (let k = 0; k <= sides; k++) {
      const ang = (k / sides) * Math.PI * 2;
      // Lumps, the same at the seam (k = sides) as at its start.
      const bump = 1 + 0.16 * noise2(Math.cos(ang) * 1.3 + seed, Math.sin(ang) * 1.3 + y * 1.7, 5) * (j < rings ? 1 : 0);
      const x = Math.cos(ang) * ring * bump;
      const z = Math.sin(ang) * ring * bump;
      const n = v3.norm([x / rx, y / ry, z / rz]);
      mesh.vertex([at[0] + x * rx, at[1] + y * ry * bump - 0.02, at[2] + z * rz], n, (k / sides) * Math.PI * (rx + rz), y * ry, [0, 0, 0, 0], [bark, open * (0.55 + 0.45 * y), Math.max(rx, rz), 0]);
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

/** Sprays laid over a dome of radii (rx, ry, rz), each lit by the dome's own normal: a clipped shrub's leafy skin. */
function skin(mesh: PlantMesh, rand: () => number, at: V3, rx: number, ry: number, rz: number, n: number, o: { tile: number; size: number; leaf: number; fold: number; flutter: number }) {
  for (let i = 0; i < n; i++) {
    // Over the whole dome down to its foot, a little thicker towards the top, where it is most seen.
    const y = 0.02 + 0.98 * Math.pow(rand(), 0.8);
    const ang = rand() * Math.PI * 2;
    const ring = Math.sqrt(1 - y * y);
    const p: V3 = [at[0] + Math.cos(ang) * ring * rx, at[1] + y * ry, at[2] + Math.sin(ang) * ring * rz];
    const normal = v3.norm([(p[0] - at[0]) / (rx * rx), (p[1] - at[1]) / (ry * ry), (p[2] - at[2]) / (rz * rz)]);
    const face = v3.norm(v3.add(normal, [(rand() - 0.5) * 1.2, (rand() - 0.5) * 1.2, (rand() - 0.5) * 1.2]));
    const spin = rand() * Math.PI * 2;
    let dir = v3.turn(v3.square(face), face, spin);
    dir = v3.norm(dir);
    const size = o.size * (0.8 + rand() * 0.4);
    // Centred on the skin, a little inside it.
    const centre = v3.add(p, normal, -0.03);
    addCard(mesh, cardOf(v3.add(centre, dir, -size / 2), dir, face, size, size, o.tile, {
      normal,
      flutter: o.flutter,
      phase: rand(),
      leaf: o.leaf,
      hue: (rand() - 0.5) * 0.9,
      flip: rand() < 0.5,
      fold: o.fold,
      open: 0.6 + 0.4 * y
    }));
  }
}

function shrub(rand: () => number, far: boolean) {
  const mesh = new PlantMesh(1024, 2048);
  const h = MIDDLE('shrub');
  const r = (h * LOW.shrub.wide) / 2;
  const rz = r * (0.85 + rand() * 0.15);
  lump(mesh, [0, 0, 0], r * 0.82, h * 0.84, rz * 0.82, far ? 7 : 10, far ? 3 : 4, BARK.heart, 0.7, rand() * 10);
  skin(mesh, rand, [0, 0, 0], r, h, rz, far ? 18 : 40, { tile: TILE.azalea, size: far ? 0.5 : 0.4, leaf: LEAF.green, fold: 0, flutter: 0.002 });
  return mesh;
}

function rough(rand: () => number, far: boolean) {
  const mesh = new PlantMesh(1024, 2048);
  const h = MIDDLE('rough');
  // Two lumps, one smaller and lower to the side: seen from the promenade above, or far off.
  for (const [x, z, k] of [[0, 0, 1], [0.55, 0.3, 0.72]] as const) {
    const r = ((h * LOW.rough.wide) / 2) * k * (0.9 + rand() * 0.2);
    const at: V3 = [x * h, 0, z * h];
    lump(mesh, at, r * 0.84, h * k * 0.84, r * 0.8, 8, 3, BARK.heart, 0.65, rand() * 10);
    skin(mesh, rand, at, r, h * k, r * 0.95, Math.round((far ? 12 : 26) * k), { tile: TILE.hedge, size: far ? 0.75 : 0.58, leaf: LEAF.needle, fold: 0, flutter: 0.003 });
  }
  return mesh;
}

function fern(rand: () => number, far: boolean) {
  const mesh = new PlantMesh(256, 512);
  const h = MIDDLE('fern');
  const fronds = far ? 5 : 8;
  const turn = rand() * Math.PI * 2;
  for (let i = 0; i < fronds; i++) {
    const a = turn + (i / fronds) * Math.PI * 2 + (rand() - 0.5) * 0.4;
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    // The inner fronds stand up, the outer ones arch out.
    const tilt = (i % 2 ? 50 : 30) + rand() * 14;
    const t = (tilt * Math.PI) / 180;
    const dir = v3.norm([out[0] * Math.sin(t), Math.cos(t), out[2] * Math.sin(t)]);
    const length = h / Math.cos(t * 0.8);
    addCard(mesh, cardOf([out[0] * 0.04, -0.02, out[2] * 0.04], dir, v3.add(UP, out, -0.4), length, length * 0.42, TILE.fern, {
      normal: v3.norm(v3.add(UP, out, 0.5)),
      flex: 0.03,
      flutter: 0.004,
      phase: rand(),
      hue: (rand() - 0.5) * 0.8,
      flip: rand() < 0.5,
      fold: far ? 0 : 0.35,
      rooted: true
    }));
  }
  return mesh;
}

function moss(rand: () => number, far: boolean) {
  const mesh = new PlantMesh(128, 256);
  const h = MIDDLE('moss');
  const r = (h * LOW.moss.wide) / 2;
  lump(mesh, [0, 0, 0], r, h, r * (0.7 + rand() * 0.3), far ? 7 : 11, far ? 2 : 3, BARK.moss, 1, rand() * 10);
  return mesh;
}

const CLUMPS: Partial<Record<LowKind, (h: number) => Clump>> = {
  // The tile's mound fills its lower half and the flower spikes stand out of it.
  lavender: (h) => ({ tile: TILE.lavender, cards: 5, tall: h * 1.15, wide: h * 1.9, lean: 0.14, spread: 0.16, leaf: LEAF.needle, flex: 0.012, flutter: 0.004, fold: 0.25, up: 0.75 }),
  cosmos: (h) => ({ tile: TILE.cosmos, cards: 3, tall: h * 1.05, wide: h * 1.05, lean: 0.15, spread: 0.1, leaf: LEAF.petal, flex: 0.03, flutter: 0.01, fold: 0.2, up: 0.65 }),
  fountain: (h) => ({ tile: TILE.fountain, cards: 4, tall: h * 1.08, wide: h * 1.3, lean: 0.1, spread: 0.08, leaf: LEAF.green, flex: 0.025, flutter: 0.008, fold: 0.3, up: 0.7 }),
  // The reed's picture is of a clump twice as tall as it is wide.
  reed: (h) => ({ tile: TILE.reed, cards: 3, tall: h * 1.05, wide: h * 0.55, lean: 0.07, spread: 0.3, leaf: LEAF.green, flex: 0.035, flutter: 0.006, fold: 0.15, up: 0.55 }),
  iris: (h) => ({ tile: TILE.iris, cards: 3, tall: h * 1.08, wide: h * 0.95, lean: 0.1, spread: 0.12, leaf: LEAF.green, flex: 0.015, flutter: 0.005, fold: 0.2, up: 0.6 })
};

/** One of the shapes of a low plant, grown at its kind's middle height: its near version, or its far one. */
function growLow(kind: LowKind, variant: number, far: boolean): PlantMesh {
  const rand = seeded(7919 + variant * 613 + kind.length * 37 + kind.charCodeAt(0) * 3);
  const make = CLUMPS[kind];
  if (make) {
    const mesh = new PlantMesh(256, 512);
    clump(mesh, rand, make(MIDDLE(kind)), far);
    return mesh;
  }
  if (kind === 'shrub') return shrub(rand, far);
  if (kind === 'rough') return rough(rand, far);
  if (kind === 'fern') return fern(rand, far);
  return moss(rand, far);
}

/** A low plant shows its near version nearer than this (m), its far one beyond; it changes back a little nearer, so it does not flicker at the line. */
const LOW_NEAR_M = 30;
const LOW_SLACK_M = 3;

/** The clipped hedge's cross-section, its foot first: (across, up) with the outward normal, over the hedge's own size. */
function hedgeSection(width: number, height: number) {
  const foot = width / 2;
  // Cut 4 cm narrower each side at the top than at the foot, so light reaches its lower leaves; the top corners rounded.
  const top = foot - 0.04;
  const r = 0.13;
  const pts: [number, number, number, number][] = [];
  const side = Math.atan2(foot - top, height - r);
  for (const s of [-1, 1]) {
    const ring: [number, number, number, number][] = [];
    ring.push([s * foot, -0.06, s * Math.cos(side), Math.sin(side)]);
    ring.push([s * (foot - (foot - top) * 0.5), (height - r) * 0.5, s * Math.cos(side), Math.sin(side)]);
    for (let k = 0; k <= 3; k++) {
      const a = side + (k / 3) * (Math.PI / 2 - side);
      ring.push([s * (top - r + Math.cos(a) * r), height - r + Math.sin(a) * r, s * Math.cos(a), Math.sin(a)]);
    }
    if (s < 0) pts.push(...ring);
    else pts.push(...ring.reverse());
  }
  return pts;
}

/** A point and a normal of the hedge's surface, drawn flat (x = u, y = h, z = v), bent onto the hull. */
function bent(u: number, h: number, v: number, n: V3): { p: V3; n: V3 } {
  const a = u / FLOOR_R;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const r = FLOOR_R - h;
  return { p: [r * Math.sin(a), FLOOR_R - r * Math.cos(a), v], n: [n[0] * c - n[1] * s, n[0] * s + n[1] * c, n[2]] };
}

/** One run of the hedge, in the park frame. */
function hedgeMesh(run: HedgeRun, rand: () => number) {
  const mesh = new PlantMesh(4096, 8192);
  const section = hedgeSection(run.width, run.height);
  const base = PARK.plateauH;
  const len = run.u1 - run.u0;
  const steps = Math.max(1, Math.ceil(len / 0.8));
  // Arc length round the section, for the leaves' pattern.
  const round: number[] = [0];
  for (let i = 1; i < section.length; i++) round.push(round[i - 1] + Math.hypot(section[i][0] - section[i - 1][0], section[i][1] - section[i - 1][1]));
  const first = mesh.vertices;
  for (let i = 0; i <= steps; i++) {
    const u = run.u0 + (len * i) / steps;
    section.forEach(([x, y, nx, ny], k) => {
      // x runs across the hedge, which lies along u: across is v.
      const q = bent(u, base + y, run.v + x, [0, ny, nx]);
      mesh.vertex(q.p, q.n, u, round[k], [0, 0, 0, 0], [BARK.clipped, 0.75 + 0.25 * ny, 0.3, 0]);
    });
  }
  const ring = section.length;
  for (let i = 0; i < steps; i++) {
    for (let k = 0; k + 1 < ring; k++) {
      const a = first + i * ring + k;
      mesh.quad(a, a + ring, a + ring + 1, a + 1);
    }
  }
  // The two clipped ends.
  for (const [u, out] of [[run.u0, -1], [run.u1, 1]] as const) {
    const start = mesh.vertices;
    for (const [x, y] of section) {
      const q = bent(u, base + y, run.v + x, [out, 0, 0]);
      mesh.vertex(q.p, q.n, run.v + x, y, [0, 0, 0, 0], [BARK.clipped, 0.8, 0.3, 0]);
    }
    for (let k = 1; k + 1 < ring; k++) {
      if (out > 0) mesh.triangle(start, start + k, start + k + 1);
      else mesh.triangle(start, start + k + 1, start + k);
    }
  }
  // A fringe of sprays standing out of its faces and top, so its edge is leafy against the sky and the lawn.
  const sprays = Math.round(len * 22);
  const total = round[round.length - 1];
  for (let i = 0; i < sprays; i++) {
    const u = run.u0 + 0.06 + rand() * (len - 0.12);
    // Anywhere round the section above the foot.
    const at = 0.12 + rand() * (total - 0.24);
    let k = 0;
    while (k + 2 < round.length && round[k + 1] < at) k++;
    const f = (at - round[k]) / Math.max(1e-6, round[k + 1] - round[k]);
    const a = section[k];
    const b = section[k + 1];
    const x = a[0] + (b[0] - a[0]) * f;
    const y = a[1] + (b[1] - a[1]) * f;
    if (y < 0.1) continue;
    const nx = a[2] + (b[2] - a[2]) * f;
    const ny = a[3] + (b[3] - a[3]) * f;
    const q = bent(u, base + y, run.v + x, v3.norm([0, ny, nx]));
    const face = v3.norm(v3.add(q.n, [(rand() - 0.5) * 1.4, (rand() - 0.5) * 1.4, (rand() - 0.5) * 1.4]));
    const dir = v3.norm(v3.turn(v3.square(face), face, rand() * Math.PI * 2));
    const size = 0.24 + rand() * 0.12;
    const centre = v3.add(q.p, q.n, 0.015);
    addCard(mesh, cardOf(v3.add(centre, dir, -size / 2), dir, face, size, size, TILE.hedge, {
      normal: q.n,
      flutter: 0.0015,
      phase: rand(),
      leaf: LEAF.needle,
      hue: (rand() - 0.5) * 0.7,
      flip: rand() < 0.5,
      open: 0.85 + 0.15 * ny
    }));
  }
  return mesh;
}

export interface LowBatch {
  batch: THREE.BatchedMesh;
  /** Each plant's place (u, v, h) and how far off it is still drawn (m). */
  update(u: number, v: number, h: number): void;
  dispose(): void;
}

/** The shapes of the low plants and the hedge's runs, grown once and kept: the park is built again each time it opens. */
let grown: { shapes: Map<string, PlantMesh>; hedges: PlantMesh[] } | null = null;

function growAll() {
  if (grown) return grown;
  const shapes = new Map<string, PlantMesh>();
  for (const kind of Object.keys(LOW) as LowKind[]) {
    for (let v = 0; v < LOW[kind].variants; v++) {
      shapes.set(`${kind}:${v}:0`, growLow(kind, v, false));
      shapes.set(`${kind}:${v}:1`, growLow(kind, v, true));
    }
  }
  const rand = seeded(9157);
  grown = { shapes, hedges: hedgeRuns().map((r) => hedgeMesh(r, rand)) };
  return grown;
}

/** Every low plant and the hedge, as one batch drawn with `material` (./plants-material). */
export function makeLowBatch(material: THREE.Material, depth: THREE.Material): LowBatch {
  const spots: readonly LowSpot[] = plantLow();
  const { shapes, hedges } = growAll();
  const rand = seeded(9161);

  let vertexRoom = 0;
  let indexRoom = 0;
  for (const m of [...shapes.values(), ...hedges]) {
    vertexRoom += m.vertices;
    indexRoom += m.indices;
  }
  const batch = new THREE.BatchedMesh(spots.length + hedges.length, vertexRoom, indexRoom, material);
  batch.name = 'low plants';
  batch.customDepthMaterial = depth;
  batch.castShadow = true;
  batch.receiveShadow = true;
  // The batch spans the park; its plants are culled one by one.
  batch.frustumCulled = false;
  batch.sortObjects = false;

  const ids = new Map<string, number>();
  const add = (mesh: PlantMesh) => {
    const geo = mesh.toGeometry();
    const id = batch.addGeometry(geo);
    geo.dispose();
    return id;
  };
  for (const [key, mesh] of shapes) ids.set(key, add(mesh));

  const matrix = new THREE.Matrix4();
  const colour = new THREE.Color();
  const where = new Float32Array(spots.length * 4);
  /** Each plant's near and far shapes. */
  const shapeOf = new Int32Array(spots.length * 2);
  spots.forEach((s, i) => {
    const near = ids.get(`${s.kind}:${s.variant}:0`)!;
    const far = ids.get(`${s.kind}:${s.variant}:1`)!;
    shapeOf[i * 2] = near;
    shapeOf[i * 2 + 1] = far;
    const id = batch.addInstance(far);
    batch.setMatrixAt(id, matrixAt(s.u, s.v, s.h, s.yaw, s.tall / MIDDLE(s.kind), matrix));
    // A shade lighter or darker, warmer or cooler, plant to plant.
    const k = 0.9 + 0.2 * rand();
    const warm = (rand() - 0.5) * 0.12;
    batch.setColorAt(id, colour.setRGB(k * (1 + warm), k, k * (1 - warm)));
    where.set([s.u, s.v, s.h, LOW[s.kind].seen], i * 4);
  });
  matrix.identity();
  for (const mesh of hedges) {
    const id = batch.addInstance(add(mesh));
    batch.setMatrixAt(id, matrix);
    batch.setColorAt(id, colour.setRGB(1, 1, 1));
  }
  const shown = new Uint8Array(spots.length).fill(1);
  /** 0 near, 1 far. */
  const version = new Uint8Array(spots.length).fill(1);

  return {
    batch,
    update(u, v, h) {
      for (let i = 0; i < spots.length; i++) {
        const k = i * 4;
        const d = Math.hypot(where[k] - u, where[k + 1] - v, where[k + 2] - h);
        const seen = d < where[k + 3] ? 1 : 0;
        if (seen !== shown[i]) {
          shown[i] = seen;
          batch.setVisibleAt(i, seen === 1);
        }
        const next = version[i] ? (d < LOW_NEAR_M - LOW_SLACK_M ? 0 : 1) : d > LOW_NEAR_M ? 1 : 0;
        if (seen && next !== version[i]) {
          version[i] = next;
          batch.setGeometryIdAt(i, shapeOf[i * 2 + next]);
        }
      }
    },
    dispose() {
      batch.dispose();
    }
  };
}
