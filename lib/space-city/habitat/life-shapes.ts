import * as THREE from 'three';
import { BALLOON } from './life-balloons';

// The shapes of the park's creatures, built in code at their real sizes (m),
// each facing +Z with +Y up (a koi is built one unit long and scaled to its
// length). Bodies are lofts of oval rings; wings and fins are flat sheets
// drawn from both sides. Extra attributes tell the shaders (./life-look)
// which part a vertex is: what flaps, what bends, which colour goes where.

type Vec3 = [number, number, number];

/** Gathers vertices, their attributes and triangles into one geometry. */
class Mesher {
  readonly pos: number[] = [];
  readonly idx: number[] = [];
  readonly extra: Record<string, { size: number; data: number[] }> = {};

  constructor(attrs: Record<string, number>) {
    for (const [name, size] of Object.entries(attrs)) this.extra[name] = { size, data: [] };
  }

  vertex(p: Vec3, values: Record<string, number[]>) {
    this.pos.push(p[0], p[1], p[2]);
    for (const [name, a] of Object.entries(this.extra)) {
      const v = values[name];
      for (let i = 0; i < a.size; i++) a.data.push(v?.[i] ?? 0);
    }
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number) {
    // a b across the front edge, c d across the back.
    this.idx.push(a, c, b, b, c, d);
  }

  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    for (const [name, a] of Object.entries(this.extra)) geo.setAttribute(name, new THREE.Float32BufferAttribute(a.data, a.size));
    geo.setIndex(this.idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}

/** One ring of a loft: along the body (z), its half-width and half-height, and the height of its middle. */
type Ring = [z: number, rx: number, ry: number, cy: number];

/**
 * A closed body: rings from the front back, `sides` vertices round each, a
 * point at each end. `values(ring, angle)` gives each vertex its attributes;
 * `ring` counts from 0 at the front tip to rings.length + 1 at the back tip.
 */
function loft(m: Mesher, front: Vec3, rings: Ring[], back: Vec3, sides: number, values: (ring: number, angle: number, p: Vec3) => Record<string, number[]>) {
  const f = m.vertex(front, values(0, Math.PI / 2, front));
  const ids: number[][] = [];
  rings.forEach(([z, rx, ry, cy], r) => {
    const row: number[] = [];
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * 2 * Math.PI;
      const p: Vec3 = [rx * Math.cos(a), cy + ry * Math.sin(a), z];
      row.push(m.vertex(p, values(r + 1, a, p)));
    }
    ids.push(row);
  });
  const b = m.vertex(back, values(rings.length + 1, Math.PI / 2, back));
  for (let j = 0; j < sides; j++) {
    const j1 = (j + 1) % sides;
    m.tri(f, ids[0][j], ids[0][j1]);
    for (let r = 0; r + 1 < ids.length; r++) m.quad(ids[r][j], ids[r][j1], ids[r + 1][j], ids[r + 1][j1]);
    m.tri(ids[ids.length - 1][j], b, ids[ids.length - 1][j1]);
  }
}

/** A flat sheet across sections of a wing or fin: each section a pair of points, the sheet drawn between them. */
function sheet(m: Mesher, sections: [Vec3, Vec3][], values: (section: number, edge: number, p: Vec3) => Record<string, number[]>) {
  const ids = sections.map((s, i) => [m.vertex(s[0], values(i, 0, s[0])), m.vertex(s[1], values(i, 1, s[1]))]);
  for (let i = 0; i + 1 < ids.length; i++) m.quad(ids[i][0], ids[i][1], ids[i + 1][0], ids[i + 1][1]);
}

const mix = (a: Vec3, b: Vec3, t: number): number[] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Colours are scene-linear albedo.
const SWALLOW_BACK: Vec3 = [0.016, 0.022, 0.052];
const SWALLOW_BELLY: Vec3 = [0.6, 0.5, 0.38];
const SWALLOW_THROAT: Vec3 = [0.34, 0.075, 0.03];
const SWALLOW_WING: Vec3 = [0.022, 0.027, 0.048];
const BUZZARD_BACK: Vec3 = [0.085, 0.052, 0.028];
const BUZZARD_BREAST: Vec3 = [0.3, 0.23, 0.15];
const BUZZARD_COVERTS: Vec3 = [0.42, 0.36, 0.28];
const BUZZARD_DARK: Vec3 = [0.045, 0.034, 0.025];
const BUZZARD_FLIGHT: Vec3 = [0.3, 0.27, 0.23];

/**
 * The park's two birds in one geometry, told apart by `aLifeWing.z` (0 a
 * swallow, 1 a buzzard): each instance draws only its own. `aLifeWing.x` is 1
 * on the wings, which beat about the body's long axis and bend at the wrist,
 * `aLifeWing.y` metres out.
 */
export function birdGeometry() {
  const m = new Mesher({ color: 3, aLifeWing: 3 });
  const swallow = (c: number[], wing = 0) => ({ color: c, aLifeWing: [wing, 0.055, 0] });
  const buzzard = (c: number[], wing = 0) => ({ color: c, aLifeWing: [wing, 0.27, 1] });

  // The swallow: 19 cm from bill to the tips of its tail streamers, 32 cm across the wings.
  loft(
    m,
    [0, 0.004, 0.086],
    [
      [0.079, 0.0026, 0.0022, 0.004],
      [0.071, 0.0078, 0.0072, 0.005],
      [0.061, 0.0105, 0.0096, 0.005],
      [0.047, 0.0116, 0.0106, 0.003],
      [0.029, 0.0145, 0.0135, 0],
      [0.007, 0.0145, 0.013, 0],
      [-0.017, 0.012, 0.0105, 0.001],
      [-0.04, 0.008, 0.007, 0.002],
      [-0.057, 0.0045, 0.0035, 0.003]
    ],
    [0, 0.003, -0.066],
    8,
    (ring, a, p) => {
      const up = Math.sin(a);
      if (ring <= 1) return swallow([0.01, 0.01, 0.01]);
      // Chestnut forehead and throat, buff underneath, the rest glossy blue-black.
      if ((p[2] > 0.045 && up < 0.2) || (p[2] > 0.066 && up > 0.3)) return swallow(SWALLOW_THROAT);
      return swallow(up > -0.2 ? SWALLOW_BACK : SWALLOW_BELLY);
    }
  );
  // The tail: a short forked block and the two long outer streamers.
  const tail = (x: number, z: number): Vec3 => [x, 0.003, z];
  const t0 = m.vertex(tail(-0.009, -0.054), swallow(SWALLOW_BACK));
  const t1 = m.vertex(tail(0.009, -0.054), swallow(SWALLOW_BACK));
  const t2 = m.vertex(tail(0.012, -0.079), swallow(SWALLOW_WING));
  const t3 = m.vertex(tail(0, -0.071), swallow(SWALLOW_WING));
  const t4 = m.vertex(tail(-0.012, -0.079), swallow(SWALLOW_WING));
  m.tri(t0, t1, t3);
  m.tri(t1, t2, t3);
  m.tri(t0, t3, t4);
  for (const side of [-1, 1]) {
    sheet(
      m,
      [
        [tail(side * 0.004, -0.056), tail(side * 0.009, -0.058)],
        [tail(side * 0.013, -0.084), tail(side * 0.018, -0.086)],
        [tail(side * 0.0265, -0.126), tail(side * 0.0285, -0.127)]
      ],
      () => swallow(SWALLOW_WING)
    );
    // The wings: long, narrow and swept, from the shoulder to a sharp tip.
    const w = (x: number, z: number): Vec3 => [side * x, 0.006, z];
    sheet(
      m,
      [
        [w(0.008, 0.027), w(0.008, -0.01)],
        [w(0.055, 0.024), w(0.055, -0.018)],
        [w(0.1, 0.01), w(0.1, -0.026)],
        [w(0.135, -0.01), w(0.135, -0.034)],
        [w(0.159, -0.042), w(0.159, -0.046)]
      ],
      (_s, edge) => swallow(edge ? [0.03, 0.033, 0.05] : SWALLOW_WING, 1)
    );
  }

  // The buzzard: 52 cm long, 1.2 m across broad wings with fingered tips.
  loft(
    m,
    [0, -0.004, 0.258],
    [
      [0.246, 0.008, 0.01, 0],
      [0.226, 0.026, 0.028, 0.004],
      [0.196, 0.034, 0.034, 0.004],
      [0.16, 0.042, 0.04, 0],
      [0.1, 0.058, 0.055, -0.004],
      [0.03, 0.062, 0.056, -0.004],
      [-0.04, 0.052, 0.045, 0],
      [-0.1, 0.034, 0.03, 0.004],
      [-0.15, 0.02, 0.015, 0.006]
    ],
    [0, 0.006, -0.165],
    8,
    (ring, a) => {
      if (ring <= 1) return buzzard([0.03, 0.03, 0.03]);
      return buzzard(Math.sin(a) > 0 ? BUZZARD_BACK : BUZZARD_BREAST);
    }
  );
  const fan = (x: number, z: number): Vec3 => [x, 0.004, z];
  const f0 = m.vertex(fan(-0.025, -0.14), buzzard(BUZZARD_FLIGHT));
  const f1 = m.vertex(fan(0.025, -0.14), buzzard(BUZZARD_FLIGHT));
  const f2 = m.vertex(fan(0.07, -0.262), buzzard(BUZZARD_FLIGHT));
  const f3 = m.vertex(fan(0, -0.275), buzzard(BUZZARD_DARK));
  const f4 = m.vertex(fan(-0.07, -0.262), buzzard(BUZZARD_FLIGHT));
  m.tri(f0, f1, f2);
  m.tri(f0, f2, f3);
  m.tri(f0, f3, f4);
  for (const side of [-1, 1]) {
    const w = (x: number, z: number): Vec3 => [side * x, 0.02, z];
    // Pale coverts along the front, a dark patch at the wrist, dark trailing edge.
    const front: Vec3[] = [BUZZARD_BACK, BUZZARD_COVERTS, BUZZARD_DARK, BUZZARD_COVERTS, BUZZARD_FLIGHT];
    sheet(
      m,
      [
        [w(0.04, 0.09), w(0.04, -0.1)],
        [w(0.17, 0.1), w(0.17, -0.12)],
        [w(0.27, 0.095), w(0.27, -0.125)],
        [w(0.42, 0.07), w(0.42, -0.11)],
        [w(0.5, 0.05), w(0.5, -0.085)]
      ],
      (s, edge) => buzzard(edge ? (s === 0 ? BUZZARD_BACK : BUZZARD_DARK) : front[s], 1)
    );
    // Five separated primaries, the middle ones longest.
    for (let j = 0; j < 5; j++) {
      const z = 0.05 - (j + 0.5) * 0.027;
      const reach = 0.6 - 0.012 * Math.abs(j - 2);
      sheet(
        m,
        [
          [w(0.495, z + 0.012), w(0.495, z - 0.012)],
          [w(reach, z - 0.03 - 0.008 * j + 0.004), w(reach, z - 0.03 - 0.008 * j - 0.004)]
        ],
        () => buzzard(BUZZARD_DARK, 1)
      );
    }
  }
  return m.build();
}

/** The profile of a koi a unit long: along it from the snout (0) to the tail fin's root, half-width, half-height, height of the middle. */
const KOI_RINGS: [s: number, rx: number, ry: number, cy: number][] = [
  [0.015, 0.018, 0.016, -0.004],
  [0.04, 0.036, 0.036, -0.002],
  [0.08, 0.054, 0.056, 0],
  [0.14, 0.07, 0.078, 0.004],
  [0.22, 0.082, 0.094, 0.008],
  [0.3, 0.088, 0.1, 0.01],
  [0.38, 0.087, 0.098, 0.01],
  [0.46, 0.081, 0.09, 0.008],
  [0.54, 0.071, 0.078, 0.006],
  [0.62, 0.057, 0.062, 0.004],
  [0.7, 0.041, 0.046, 0.003],
  [0.77, 0.027, 0.032, 0.002],
  [0.82, 0.018, 0.024, 0.002]
];

/**
 * A koi one unit long, snout at z = +0.5, tail fin's tips at −0.5. Each
 * vertex carries `aLifeBody`: how far along (0 snout, 1 tail tip), across (−1
 * to 1), up (−1 to 1), and 1 on a fin: what the shader bends and paints by.
 */
export function koiGeometry() {
  const m = new Mesher({ aLifeBody: 4 });
  const z = (s: number) => 0.5 - s;
  loft(
    m,
    [0, -0.005, z(0)],
    KOI_RINGS.map(([s, rx, ry, cy]) => [z(s), rx, ry, cy] as Ring),
    [0, 0.002, z(0.84)],
    12,
    (ring, a, p) => ({ aLifeBody: [0.5 - p[2], ring === 0 || ring > KOI_RINGS.length ? 0 : Math.cos(a), ring === 0 || ring > KOI_RINGS.length ? 0 : Math.sin(a), 0] })
  );
  const fin = (s: number, x: number, y: number, up: number) => m.vertex([x, y, z(s)], { aLifeBody: [s, 0, up, 1] });
  // The tail fin: forked, its lobes reaching to s = 1, the fork's notch to 0.91.
  const rows = [1, 0.5, 0, -0.5, -1];
  const cols = 4;
  const ids = rows.map((r) => {
    const end = Math.abs(r) === 1 ? 1 : Math.abs(r) === 0.5 ? 0.965 : 0.91;
    const out: number[] = [];
    for (let c = 0; c < cols; c++) {
      const s = 0.8 + ((end - 0.8) * c) / (cols - 1);
      const half = 0.02 + 0.092 * Math.pow((s - 0.8) / 0.2, 0.8);
      out.push(fin(s, 0, 0.002 + r * half, r));
    }
    return out;
  });
  for (let r = 0; r + 1 < rows.length; r++) for (let c = 0; c + 1 < cols; c++) m.quad(ids[r][c], ids[r + 1][c], ids[r][c + 1], ids[r + 1][c + 1]);
  // The dorsal fin along the back.
  const back = (s: number) => {
    const k = KOI_RINGS.findIndex(([rs]) => rs >= s);
    const [s1, , ry1, cy1] = KOI_RINGS[k];
    const [s0, , ry0, cy0] = KOI_RINGS[Math.max(0, k - 1)];
    const f = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
    return cy0 + ry0 + (cy1 + ry1 - cy0 - ry0) * f - 0.004;
  };
  const dorsal: [number, number][] = [
    [0.28, 0.05],
    [0.4, 0.052],
    [0.52, 0.04],
    [0.64, 0.016]
  ];
  for (let i = 0; i + 1 < dorsal.length; i++) {
    const [sa, ha] = dorsal[i];
    const [sb, hb] = dorsal[i + 1];
    m.quad(fin(sa, 0, back(sa), 1), fin(sb, 0, back(sb), 1), fin(sa, 0, back(sa) + ha, 1), fin(sb, 0, back(sb) + hb, 1));
  }
  // Pectoral fins behind the head and small pelvic fins under the belly, splayed out and back.
  for (const side of [-1, 1]) {
    m.quad(
      fin(0.19, side * 0.058, -0.058, -1),
      fin(0.25, side * 0.058, -0.064, -1),
      fin(0.27, side * 0.135, -0.088, -1),
      fin(0.33, side * 0.128, -0.096, -1)
    );
    m.quad(fin(0.49, side * 0.045, -0.072, -1), fin(0.53, side * 0.042, -0.074, -1), fin(0.54, side * 0.082, -0.094, -1), fin(0.58, side * 0.077, -0.096, -1));
  }
  return m.build();
}

// Mallard colours, drake and duck.
const DRAKE = {
  head: [0.012, 0.1, 0.035] as Vec3,
  collar: [0.78, 0.78, 0.76] as Vec3,
  breast: [0.2, 0.075, 0.035] as Vec3,
  flank: [0.42, 0.42, 0.4] as Vec3,
  back: [0.2, 0.18, 0.15] as Vec3,
  tail: [0.02, 0.02, 0.022] as Vec3,
  bill: [0.62, 0.52, 0.08] as Vec3
};
const HEN = {
  head: [0.3, 0.21, 0.13] as Vec3,
  body: [0.27, 0.18, 0.1] as Vec3,
  back: [0.16, 0.11, 0.06] as Vec3,
  bill: [0.42, 0.2, 0.05] as Vec3
};

/**
 * A mallard 58 cm long, floating with its waterline at y = 0. `aLifeDrake`
 * and `aLifeHen` are its colours as drake and as duck: the shader picks one.
 */
export function duckGeometry() {
  const m = new Mesher({ aLifeDrake: 3, aLifeHen: 3 });
  const paint = (drake: Vec3, hen: Vec3) => ({ aLifeDrake: drake, aLifeHen: hen });
  loft(
    m,
    [0, 0.055, 0.2],
    [
      [0.16, 0.075, 0.07, 0.05],
      [0.1, 0.11, 0.085, 0.04],
      [0.03, 0.128, 0.088, 0.035],
      [-0.06, 0.13, 0.085, 0.035],
      [-0.15, 0.11, 0.075, 0.04],
      [-0.22, 0.07, 0.05, 0.055],
      [-0.27, 0.025, 0.02, 0.07]
    ],
    [0, 0.075, -0.3],
    10,
    (_r, a, p) => {
      const top = Math.sin(a) > 0.55;
      if (p[2] < -0.2) return paint(DRAKE.tail, HEN.back);
      if (p[2] > 0.07 && p[1] < 0.1) return paint(DRAKE.breast, HEN.body);
      return paint(top ? DRAKE.back : DRAKE.flank, top ? HEN.back : HEN.body);
    }
  );
  // Neck, with the drake's white collar at its foot.
  loft(
    m,
    [0, 0.215, 0.2],
    [
      [0.183, 0.026, 0.027, 0.19],
      [0.168, 0.028, 0.028, 0.15],
      [0.15, 0.03, 0.03, 0.11]
    ],
    [0, 0.09, 0.14],
    8,
    (r) => (r >= 3 ? paint(DRAKE.collar, HEN.body) : paint(DRAKE.head, HEN.head))
  );
  // Head and bill.
  loft(
    m,
    [0, 0.232, 0.258],
    [
      [0.245, 0.024, 0.026, 0.232],
      [0.222, 0.032, 0.036, 0.236],
      [0.195, 0.032, 0.036, 0.234],
      [0.17, 0.024, 0.026, 0.228]
    ],
    [0, 0.226, 0.152],
    8,
    () => paint(DRAKE.head, HEN.head)
  );
  loft(
    m,
    [0, 0.218, 0.314],
    [
      [0.305, 0.015, 0.004, 0.219],
      [0.275, 0.018, 0.006, 0.222],
      [0.252, 0.018, 0.008, 0.226]
    ],
    [0, 0.228, 0.246],
    6,
    () => paint(DRAKE.bill, HEN.bill)
  );
  return m.build();
}

/**
 * The park's insects in one geometry, told apart by `aLifeKind` (0 a
 * butterfly 5 cm across, 1 a dragonfly 7 cm long). `aLifePart` is: which side
 * (−1, 0 the body, 1), fore (1) or hind (0) wing, and how far out along the
 * wing (0 to 1). The uv runs over the insect's cell of the wing atlas
 * (./life-look): the body down its left edge, the forewing in its top half,
 * the hindwing in the bottom half.
 */
export function insectGeometry() {
  const m = new Mesher({ uv: 2, aLifePart: 3, aLifeKind: 1 });
  const kinds: { body: Ring[]; front: number; back: number; fore: Vec3[]; hind: Vec3[] }[] = [
    {
      body: [
        [0.009, 0.0016, 0.0016, 0],
        [0.005, 0.0024, 0.0024, 0],
        [0, 0.0022, 0.0022, 0],
        [-0.006, 0.0018, 0.0018, 0],
        [-0.011, 0.001, 0.001, 0]
      ],
      front: 0.011,
      back: -0.013,
      // Root front, root back, tip back, tip front (x out, z along).
      fore: [[0.0015, 0, 0.007], [0.0015, 0, -0.002], [0.024, 0, -0.012], [0.027, 0, 0.004]],
      hind: [[0.0015, 0, 0.0005], [0.0015, 0, -0.012], [0.016, 0, -0.018], [0.021, 0, -0.003]]
    },
    {
      body: [
        [0.016, 0.0029, 0.0027, 0],
        [0.01, 0.0036, 0.0036, 0],
        [0.003, 0.0032, 0.0032, 0],
        [-0.004, 0.0017, 0.0017, 0],
        [-0.02, 0.0015, 0.0015, 0],
        [-0.04, 0.0014, 0.0014, 0],
        [-0.052, 0.0016, 0.0016, 0]
      ],
      front: 0.019,
      back: -0.055,
      fore: [[0.002, 0, 0.0095], [0.002, 0, 0.0045], [0.047, 0, 0], [0.047, 0, 0.008]],
      hind: [[0.002, 0, 0.0035], [0.002, 0, -0.004], [0.045, 0, -0.005], [0.045, 0, 0.002]]
    }
  ];
  kinds.forEach((k, kind) => {
    const length = k.front - k.back;
    loft(m, [0, 0.0012, k.front], k.body.map(([z, rx, ry]) => [z, rx, ry, 0.0012] as Ring), [0, 0.0012, k.back], 5, (_r, _a, p) => ({
      uv: [0.04, 1 - (k.front - p[2]) / length],
      aLifePart: [0, 0, 0],
      aLifeKind: [kind]
    }));
    for (const side of [-1, 1]) {
      for (const [fore, q] of [[1, k.fore], [0, k.hind]] as const) {
        const top = fore ? 1 : 0.5;
        const v = (p: Vec3, across: number, out: number): Record<string, number[]> => ({
          uv: [0.1 + 0.9 * out, top - 0.5 + 0.5 * across],
          aLifePart: [side, fore, out],
          aLifeKind: [kind]
        });
        const at = (p: Vec3): Vec3 => [side * p[0], 0.0016, p[2]];
        const a = m.vertex(at(q[0]), v(q[0], 0.98, 0));
        const b = m.vertex(at(q[1]), v(q[1], 0.02, 0));
        const c = m.vertex(at(q[2]), v(q[2], 0.02, 1));
        const d = m.vertex(at(q[3]), v(q[3], 0.98, 1));
        m.quad(a, b, d, c);
      }
    }
  });
  return m.build();
}

/** The envelope's profile: height over the mouth (m) and radius. */
const ENVELOPE: [number, number][] = [
  [0, 2.4],
  [1.2, 3.25],
  [3, 4.95],
  [5.5, 6.9],
  [8, 8.2],
  [10.5, 8.85],
  [13, 9],
  [15.5, 8.62],
  [17.8, 7.5],
  [19.8, 5.75],
  [21.3, 3.6],
  [22.2, 1.6],
  [22.5, 0]
];
export const GORES = 24;

/**
 * A hot-air balloon standing on its basket's floor: the envelope 18 m across
 * and 22.5 m tall in 24 gores that bulge a little between their load tapes,
 * its mouth 4.2 m over the basket. `aLifeGore` is which gore and how far
 * across it (gore + 0 to 1), how far up the envelope (0 the mouth, 1 the
 * crown), and what the part is (0 envelope, 1 basket, 2 burner, 3 the mouth's
 * dark inside).
 */
export function balloonGeometry() {
  const m = new Mesher({ aLifeGore: 3 });
  const base = BALLOON.mouth;
  const across = [0, 0.5, 1];
  const columns: number[][] = [];
  // Each gore has its own vertices, so that at the tapes the surface creases: the shading shows the gores.
  for (let g = 0; g < GORES; g++) {
    for (const f of across) {
      const a = ((g + f) / GORES) * 2 * Math.PI;
      // A gore bulges out between its tapes, most in the middle of its width.
      const bulge = 1 + 0.03 * Math.sin(Math.PI * f);
      columns.push(ENVELOPE.map(([y, r]) => m.vertex([r * bulge * Math.cos(a), base + y, r * bulge * Math.sin(a)], { aLifeGore: [g + f, y / BALLOON.height, 0] })));
    }
  }
  for (let g = 0; g < GORES; g++) {
    for (let k = 0; k < 2; k++) {
      const c0 = columns[g * 3 + k];
      const c1 = columns[g * 3 + k + 1];
      for (let i = 0; i + 1 < ENVELOPE.length; i++) m.quad(c0[i], c1[i], c0[i + 1], c1[i + 1]);
    }
  }
  // The mouth's skirt and the dark inside seen through it.
  const mouth: number[] = [];
  const skirt: number[] = [];
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * 2 * Math.PI;
    mouth.push(m.vertex([2.4 * Math.cos(a), base, 2.4 * Math.sin(a)], { aLifeGore: [k, 0, 3] }));
    skirt.push(m.vertex([2.3 * Math.cos(a), base - 1.1, 2.3 * Math.sin(a)], { aLifeGore: [k, -0.05, 0] }));
  }
  const centre = m.vertex([0, base + 0.6, 0], { aLifeGore: [0, 0, 3] });
  for (let k = 0; k < 24; k++) {
    const k1 = (k + 1) % 24;
    m.tri(centre, mouth[k], mouth[k1]);
    m.quad(skirt[k], skirt[k1], mouth[k], mouth[k1]);
  }
  // The basket, 1.3 m square and 1.1 m deep, and the burner's frame over it.
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, part: number) => {
    const v = (x: number, y: number, z: number) => m.vertex([x, y, z], { aLifeGore: [0, 0, part] });
    const c = [v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1), v(x0, y1, z0), v(x1, y1, z0), v(x1, y1, z1), v(x0, y1, z1)];
    const faces = [
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
      [4, 5, 6, 7],
      [3, 2, 1, 0]
    ];
    for (const [a, b, cc, d] of faces) {
      m.tri(c[a], c[cc], c[b]);
      m.tri(c[a], c[d], c[cc]);
    }
  };
  box(-0.65, 0.65, 0, BALLOON.basket, -0.65, 0.65, 1);
  box(-0.4, 0.4, 2.7, 3.2, -0.4, 0.4, 2);
  return m.build();
}
