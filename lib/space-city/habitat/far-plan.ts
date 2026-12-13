import { HALF_LENGTH_M, PARK_ANCHOR, STRIP_HALF_M } from './frame';
import { seeded } from './noise';
import { PARK } from './park';

// The plan of the three valleys: where each one's river runs and widens into
// lakes, where its railway and its road follow it, where the towns and the
// landmarks stand. Everything finer (streets, houses, fields, woods, single
// trees) is worked out from these by the painter (./far-paint) on the graphics
// card, so this file holds only what must be known as numbers: a few hundred
// of them, the same on every machine.
//
// A place in a valley is (x, z): x metres across from its centre line, positive
// spinward, and z metres along the hull from its middle, positive towards the
// cap with the docking hub. Valley 0 is the park's: the hilltop stands at
// x = 1,270, z = 6,106, at the edge of the town, with the river passing between
// it and the window.

/** Samples along a valley in the table of its river, railway and road: one every 11.7 m. */
export const LONG_N = 2048;
export const LONG_STEP_M = (2 * HALF_LENGTH_M) / LONG_N;
export const TOWNS_PER_VALLEY = 10;
export const CROSS_PER_VALLEY = 16;
export const MARKS_PER_VALLEY = 4;

/** Half a river's width away from its lakes (m): 42 m bank to bank. */
const RIVER_HALF_M = 21;

/** Unrolled park coordinates → valley 0's own. */
export const toValley = (u: number, v: number) => ({ x: u + PARK_ANCHOR.sM, z: v + PARK_ANCHOR.zM });

/** The park's hilltop in valley 0: its middle, its half sizes and the radius of its corners (m). */
export const HILL = {
  x: PARK_ANCHOR.sM + PARK.outline.u,
  z: PARK_ANCHOR.zM + PARK.outline.v,
  halfX: PARK.outline.halfU,
  halfZ: PARK.outline.halfV,
  corner: PARK.outline.corner
} as const;

/** The home town's grid: blocks 92.5 m by 128 m, one column of them centred on the park's own axis. */
const HOME_PITCH = { x: 92.5, z: 128 } as const;

/**
 * The mall: a column of the home town's blocks kept open as lawns, pools and
 * tree rows, 80 m wide, running 1.5 km straight down the valley from the foot
 * of the hill to the tower square. It carries the park's axis out into the city.
 */
export const MALL = {
  x: HILL.x,
  z0: 4350,
  z1: 4350 + 12 * HOME_PITCH.z,
  /** Which of the home town's block columns it is, and its first and last rows. */
  column: 0,
  row0: 0,
  row1: 11
} as const;

/** The round forecourt at the head of the mall, under the promenade (m). */
export const FOOT_PLAZA = { x: HILL.x, z: MALL.z1 + 4, r: 21 } as const;

/** The square the mall ends in, and its three towers: the only buildings taller than the hill (m). */
export const TOWER_SQUARE = { x: HILL.x, z: 4250, r: 95 } as const;
export const TOWERS = [
  { x: HILL.x, z: 4212, half: 13, height: 118 },
  { x: HILL.x - 62, z: 4272, half: 11, height: 78 },
  { x: HILL.x + 64, z: 4266, half: 11, height: 62 }
] as const;

export const MARK = { stadium: 1, towers: 2, glass: 3 } as const;

export interface Town {
  /** Its middle, and how far it reaches across and along the valley (m). */
  x: number;
  z: number;
  rx: number;
  rz: number;
  /** How its street grid is turned from the valley's own lines (radians). */
  turn: number;
  /** How dense its middle is: 1 a city of courtyard blocks, 0.4 a village of houses and gardens. */
  core: number;
  /** A corner of one block, and the blocks' size street to street (m). */
  originX: number;
  originZ: number;
  pitchX: number;
  pitchZ: number;
}

export interface Mark {
  x: number;
  z: number;
  kind: number;
  /** Its radius (m). */
  size: number;
}

export interface ValleyPlan {
  /** Per sample along the valley, four numbers: the river's centre and half width, the railway's and the road's centre (m). */
  long: Float32Array;
  towns: Town[];
  /** Roads across the valley, by their z (m). */
  cross: number[];
  marks: Mark[];
}

type Points = readonly (readonly [number, number])[];

/** A smooth line through `points` (each [z, x], z ascending): its x at z. */
export function through(points: Points, z: number) {
  const n = points.length;
  if (z <= points[0][0]) return points[0][1];
  if (z >= points[n - 1][0]) return points[n - 1][1];
  let i = 0;
  while (z > points[i + 1][0]) i++;
  const [z0, x0] = points[i];
  const [z1, x1] = points[i + 1];
  // The slope at a point is that of the line between its neighbours.
  const slope = (k: number) => {
    const a = points[Math.max(0, k - 1)];
    const b = points[Math.min(n - 1, k + 1)];
    return (b[1] - a[1]) / (b[0] - a[0]);
  };
  const d = z1 - z0;
  const t = (z - z0) / d;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * x0 + (t3 - 2 * t2 + t) * slope(i) * d + (-2 * t3 + 3 * t2) * x1 + (t3 - t2) * slope(i + 1) * d;
}

interface Lake {
  z: number;
  /** Its length along the valley, and half its width at the widest (m). */
  length: number;
  half: number;
}

interface Drawn {
  river: Points;
  rail: Points;
  road: Points;
  lakes: Lake[];
  towns: Town[];
  cross: number[];
  marks: Mark[];
  /** Where the river's small meanders are held back, to keep a drawn bend as drawn: [z0, z1]. */
  calm?: readonly [number, number];
}

const town = (x: number, z: number, rx: number, rz: number, turn: number, core: number, pitchX: number, pitchZ: number, originX = x, originZ = z): Town => ({
  x,
  z,
  rx,
  rz,
  turn,
  core,
  originX,
  originZ,
  pitchX,
  pitchZ
});

/**
 * Valley 0, drawn by hand round the park. The river comes down the middle of
 * the valley, swings out to pass between the hill and the window, then cuts
 * back across the mall 950 m below the promenade and widens into a lake 3 km
 * down. The home town lies below the hill, densest where the mall crosses the
 * river; its streets, the valley road and the railway all share one grid.
 */
const HOME: Drawn = {
  river: [
    [-12000, -200], [-10500, 0], [-9000, 350], [-7500, -100], [-6000, -500], [-4500, 0], [-3200, 400], [-2000, -150], [-800, -450],
    [200, 100], [1200, 350], [2100, -100], [2700, -250], [3300, -150], [3900, 150], [4400, 600], [4750, 980], [5050, 1270],
    [5350, 1500], [5700, 1730], [6100, 1790], [6500, 1760], [6900, 1500], [7400, 700], [8200, -150], [9200, 250], [10500, -350], [12000, 300]
  ],
  // Both run down a street line of the home town's grid where they pass through it.
  rail: [
    [-12000, -500], [-8000, -700], [-5000, -400], [-2000, -800], [1000, -600], [2700, -900], [4000, -300], [4700, 150],
    [5000, 206.25], [5100, 206.25], [5700, 206.25], [6300, 206.25], [6400, 206.25], [6900, 150], [9000, -200], [12000, -500]
  ],
  road: [
    [-12000, 500], [-9000, 200], [-6000, 600], [-3000, 300], [0, 700], [2000, 500], [3500, 600], [4000, 740],
    [4250, 761.25], [4350, 761.25], [5000, 761.25], [5700, 761.25], [6350, 761.25], [6450, 761.25], [7000, 800], [9000, 900], [12000, 800]
  ],
  lakes: [{ z: 2800, length: 1500, half: 250 }, { z: -8300, length: 1100, half: 180 }],
  towns: [
    town(900, 5050, 950, 1250, 0, 1, HOME_PITCH.x, HOME_PITCH.z, MALL.x - HOME_PITCH.x / 2, MALL.z0),
    town(150, 9350, 520, 700, 0.35, 0.5, 86, 118),
    town(430, 1250, 800, 950, -0.2, 0.85, 96, 124),
    town(-350, -1750, 520, 600, 0.6, 0.42, 84, 112),
    town(150, -4400, 900, 1100, 0.12, 0.95, 94, 130),
    town(-250, -7200, 560, 700, -0.45, 0.5, 88, 120),
    town(200, -10300, 700, 850, 0.25, 0.7, 92, 126),
    town(-800, 7600, 420, 480, -0.3, 0.35, 82, 110),
    town(-1250, 3900, 380, 450, 0.5, 0.33, 82, 108),
    town(1300, -2600, 400, 500, -0.15, 0.36, 84, 112)
  ],
  cross: [-10500, -8900, -7400, -5800, -4300, -2700, -1100, 400, 1900, 3700, 6720, 7950, 9400, 10900],
  marks: [
    { x: TOWER_SQUARE.x, z: TOWER_SQUARE.z, kind: MARK.towers, size: TOWER_SQUARE.r },
    { x: 330, z: 4950, kind: MARK.stadium, size: 105 },
    { x: -1000, z: 7150, kind: MARK.glass, size: 330 },
    { x: 1150, z: 2500, kind: MARK.glass, size: 300 }
  ],
  calm: [4000, 7600]
};

/** One of the two valleys overhead, laid out from a seed: the same kinds of thing, in other places. */
function drawn(strip: number): Drawn {
  const rand = seeded(7001 + strip * 977);
  const span = (a: number, b: number) => a + (b - a) * rand();
  const line = (around: number, wander: number, every: number): Points => {
    const pts: [number, number][] = [];
    let x = around + span(-wander, wander);
    for (let z = -HALF_LENGTH_M; z < HALF_LENGTH_M; z += every + span(-0.2, 0.2) * every) {
      // Each bend remembers half of the last, so the line wanders without jumping.
      x = around + 0.5 * (x - around) + span(-wander, wander);
      pts.push([z, x]);
    }
    pts.push([HALF_LENGTH_M, around + span(-wander, wander)]);
    return pts;
  };
  const side = strip === 1 ? 1 : -1;
  const river = line(0, 520, 1350);
  const riverAt = (z: number) => through(river, z);

  const towns: Town[] = [];
  let z = -HALF_LENGTH_M + span(1500, 2400);
  while (z < HALF_LENGTH_M - 1400 && towns.length < TOWNS_PER_VALLEY - 3) {
    const core = span(0.4, 1);
    const rx = 420 + 520 * core + span(-60, 60);
    towns.push(town(riverAt(z) + span(-260, 260), z, rx, rx * span(1.1, 1.4), rand() < 0.3 ? 0 : span(-0.6, 0.6), core, span(84, 100), span(110, 132)));
    z += span(2700, 3800);
  }
  // Villages off to the sides, away from the towns along the river.
  for (let i = 0; i < 3; i++) {
    const vz = span(-9500, 9500);
    const vx = (i % 2 === 0 ? 1 : -1) * span(1050, 1500);
    if (towns.every((t) => Math.hypot((vx - t.x) / (t.rx + 500), (vz - t.z) / (t.rz + 500)) > 1)) towns.push(town(vx, vz, span(330, 430), span(380, 500), span(-0.5, 0.5), span(0.3, 0.4), span(80, 88), span(104, 114)));
  }

  const cross: number[] = [];
  for (let c = -HALF_LENGTH_M + span(900, 1500); c < HALF_LENGTH_M - 900 && cross.length < CROSS_PER_VALLEY; c += span(1250, 1850)) cross.push(c);

  const biggest = towns.reduce((a, b) => (b.core > a.core ? b : a));
  const marks: Mark[] = [
    { x: biggest.x + span(-80, 80), z: biggest.z + span(-80, 80), kind: MARK.towers, size: TOWER_SQUARE.r },
    { x: biggest.x - side * (biggest.rx * 0.62), z: biggest.z + span(-200, 200), kind: MARK.stadium, size: 105 }
  ];
  for (let tries = 0; tries < 12 && marks.length < MARKS_PER_VALLEY; tries++) {
    const gx = span(-1500, 1500);
    const gz = span(-10000, 10000);
    const clearOfTowns = towns.every((t) => Math.hypot((gx - t.x) / (t.rx + 420), (gz - t.z) / (t.rz + 420)) > 1);
    if (clearOfTowns && Math.abs(gx - riverAt(gz)) > 520) marks.push({ x: gx, z: gz, kind: MARK.glass, size: span(260, 360) });
  }

  return {
    river,
    rail: line(-side * 780, 190, 2600),
    road: line(side * 700, 170, 2300),
    lakes: [{ z: span(-9000, -2500), length: span(1000, 1700), half: span(170, 280) }, { z: span(2500, 9000), length: span(900, 1500), half: span(150, 240) }],
    towns,
    cross,
    marks
  };
}

const smooth01 = (t: number) => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

function tabulate(d: Drawn, strip: number): ValleyPlan {
  const long = new Float32Array((LONG_N + 1) * 4);
  // Small meanders on top of the drawn line: two wavelengths, 30 m and 12 m to each side.
  const phase = strip * 2.1;
  for (let i = 0; i <= LONG_N; i++) {
    const z = -HALF_LENGTH_M + i * LONG_STEP_M;
    const calm = d.calm ? 1 - 0.8 * smooth01((z - d.calm[0]) / 300) * smooth01((d.calm[1] - z) / 300) : 1;
    const meander = (30 * Math.sin(z / 148 + phase) + 12 * Math.sin(z / 61 + 1.7 * phase)) * calm;
    let half = RIVER_HALF_M + 3 * Math.sin(z / 233 + phase);
    for (const lake of d.lakes) {
      const t = Math.abs(z - lake.z) / (lake.length / 2);
      if (t < 1) half += (lake.half - RIVER_HALF_M) * Math.cos((t * Math.PI) / 2) ** 2;
    }
    long[i * 4] = through(d.river, z) + meander;
    long[i * 4 + 1] = half;
    long[i * 4 + 2] = through(d.rail, z);
    long[i * 4 + 3] = through(d.road, z);
  }
  return { long, towns: d.towns, cross: d.cross, marks: d.marks };
}

const plans: (ValleyPlan | undefined)[] = [];

/** The plan of valley `strip` (0, 1 or 2). Worked out once. */
export function valleyPlan(strip: number): ValleyPlan {
  return (plans[strip] ??= tabulate(strip === 0 ? HOME : drawn(strip), strip));
}

/** One of the valley-long lines at z, read from its table as the painter reads it: 0 river centre, 1 river half width, 2 railway, 3 road. */
export function longAt(strip: number, z: number, which: 0 | 1 | 2 | 3) {
  const { long } = valleyPlan(strip);
  const f = Math.max(0, Math.min(LONG_N - 1e-6, (z + HALF_LENGTH_M) / LONG_STEP_M));
  const i = Math.floor(f);
  return long[i * 4 + which] + (long[(i + 1) * 4 + which] - long[i * 4 + which]) * (f - i);
}

/** The river in valley `strip` at z: its centre line and half its width (m). */
export const riverAt = (strip: number, z: number) => ({ x: longAt(strip, z, 0), half: longAt(strip, z, 1) });

/** Metres from (x, z) to the nearest bank of the river (negative on the water), taking the river as straight over a few metres. */
export function riverDistance(strip: number, x: number, z: number) {
  const slope = (longAt(strip, z + 6, 0) - longAt(strip, z, 0)) / 6;
  return Math.abs(x - longAt(strip, z, 0)) / Math.hypot(1, slope) - longAt(strip, z, 1);
}

/** Metres outside the hilltop's outline (negative on it), for a place in valley 0. */
export function hillDistance(x: number, z: number) {
  const qx = Math.abs(x - HILL.x) - (HILL.halfX - HILL.corner);
  const qz = Math.abs(z - HILL.z) - (HILL.halfZ - HILL.corner);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - HILL.corner;
}

/** The tables as the painter's shaders take them: all three valleys, one after another. */
export function planTables() {
  const long = new Float32Array((LONG_N + 1) * 3 * 4);
  const townA = new Float32Array(3 * TOWNS_PER_VALLEY * 4);
  const townB = new Float32Array(3 * TOWNS_PER_VALLEY * 4);
  const townC = new Float32Array(3 * TOWNS_PER_VALLEY * 4);
  // A cross road that is not there lies far off the end of the hull.
  const cross = new Float32Array(3 * CROSS_PER_VALLEY).fill(1e6);
  const marks = new Float32Array(3 * MARKS_PER_VALLEY * 4);
  for (let s = 0; s < 3; s++) {
    const plan = valleyPlan(s);
    long.set(plan.long, s * (LONG_N + 1) * 4);
    plan.towns.slice(0, TOWNS_PER_VALLEY).forEach((t, i) => {
      const k = (s * TOWNS_PER_VALLEY + i) * 4;
      townA.set([t.x, t.z, t.rx, t.rz], k);
      townB.set([Math.cos(t.turn), Math.sin(t.turn), t.core, 0], k);
      townC.set([t.originX, t.originZ, t.pitchX, t.pitchZ], k);
    });
    plan.cross.slice(0, CROSS_PER_VALLEY).forEach((z, i) => (cross[s * CROSS_PER_VALLEY + i] = z));
    plan.marks.slice(0, MARKS_PER_VALLEY).forEach((m, i) => marks.set([m.x, m.z, m.kind, m.size], (s * MARKS_PER_VALLEY + i) * 4));
  }
  return { long, townA, townB, townC, cross, marks };
}

/** Half a valley's width and length (m), under the names the far land uses. */
export const VALLEY = { halfWidth: STRIP_HALF_M, halfLength: HALF_LENGTH_M } as const;
