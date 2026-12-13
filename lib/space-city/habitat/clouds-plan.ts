import { DataUtils } from 'three';
import { ANCHOR_ANGLE, FLOOR_R, PARK_ANCHOR } from './frame';
import { noise3, seeded } from './noise';

// Where the cylinder's clouds are, and their shapes, worked out once on the
// CPU and handed to the shader (./clouds-glsl) as a map.
//
// They are fair-weather cumulus, as on a summer afternoon over farmland, and
// for the same reason: the sunlit valley floors warm the air on them, bubbles
// of it (thermals) rise, cool as they go, and at about a kilometre the water
// in them condenses. That height is the same for every bubble that left the
// same ground, so the clouds have flat bases at one level; above it the
// bubbles push on up into the air above and roll over, which is the
// cauliflower top. Over the windows the air, cooled by the glass, sinks: no
// thermals and no clouds there. O'Neill's Island Three studies expected just
// this: cumulus at about a kilometre. Spin gravity is 0.7 g up there, which
// the clouds do not show.
//
// The deck is a shell round the spin axis: bases 1,000 to 1,300 m above the
// floor, tops up to 1.1 km above them. Over our valley it is a ceiling of
// cloud seen from below; over the two others, 6 to 7 km away across the axis,
// the same clouds are seen from above, their sunlit tops towards us.
//
// The map is laid out in the cylinder's own terms: three strips, one per
// valley, 60° of angle across (measured in metres at MAP.radius, 1,150 m up)
// and MAP.period along the axis, where it repeats. It drifts along the axis
// with the wind; the end caps' fade is the shader's, fixed to the hull.

/** The cloud deck (m above the floor; hull z from the middle of the cylinder). */
export const DECK = {
  /** The lowest and highest a cloud's flat base sits: the air's dampness, and so its condensation level, changes over kilometres. */
  baseLow: 1000,
  baseHigh: 1300,
  /** The most a cloud stands above its base: the odd one building towards congestus. Most are 150 to 700 m. */
  tallest: 1100,
  /** The shells the shader is drawn on: just under the lowest base, and just over the highest top. */
  rBase: FLOOR_R - 980,
  rTop: FLOOR_R - 2420,
  /** Clouds thin out over the last kilometre before each end cap, where the air meets the wall, and are gone 1 km from it. */
  fadeFrom: 10_000,
  end: 11_000,
  /** The wind up there (m/s), along the axis towards the near cap: it carries the whole field. */
  wind: 4
} as const;

/**
 * The map the shader reads: three valleys side by side, four half floats a
 * texel (a byte would put the domes' heights in 4 m steps, which show as
 * terraces): metres inside a cloud's outline (R), the height of its column
 * (G), the cloud's number (B), metres of clear air to the nearest outline (A).
 */
export const MAP = {
  /** Texels across one valley (11.5 m each) and along the whole map (24 m each). */
  across: 256,
  along: 1024,
  /** The map repeats along the axis every this many metres: longer than the 22 km of deck, so no cloud is ever seen twice. */
  period: 24_576,
  /** Across a valley, map metres are metres at this radius: 1,150 m up, the middle of the cloud bases. */
  radius: FLOOR_R - 1150,
  /** Clear air is not measured further than this (m). */
  clearMax: 4000
} as const;

/** Half a land strip's width at the map's radius (m): 30° of angle. */
export const VALLEY_HALF = (Math.PI / 6) * MAP.radius;
/** No cloud comes nearer the window strips than this (map m), and they thin out over the next 600 m in. */
export const EDGE_CLEAR = 220;
const EDGE_THIN = 600;

/** How much of a valley's sky the cloud outlines cover, on average: 15 % once the billows have eaten their edges. */
export const COVER = 0.185;
/** How long a cloud lives, from first wisp to gone (s): fair-weather cumulus last some 15 to 30 minutes. */
export const LIFE_S = 1500;

export interface CloudLobe {
  s: number;
  v: number;
  r: number;
  thick: number;
}

export interface Cloud {
  valley: number;
  /** Across the valley from its centre line (map m, spinward positive) and along the map (m). */
  s: number;
  v: number;
  /** Radius of its outline at the base and height of its top above the base (m). */
  r: number;
  thick: number;
  /** Its own number, 0 to 1: where it is in its life, and how far its base sits off the valley's. */
  id: number;
  lobes: CloudLobe[];
}

/** Along the map, wrapped into 0 to period (m). */
export const wrapAlong = (v: number) => ((v % MAP.period) + MAP.period) % MAP.period;
/** The shortest way from b to a along the map, either way round (m). */
const alongGap = (a: number, b: number) => {
  const d = wrapAlong(a - b);
  return d > MAP.period / 2 ? d - MAP.period : d;
};

/** Smooth noise that repeats along the map: 3D noise read round a circle, so its two ends meet. */
function periodicNoise(s: number, v: number, wavelength: number, seed: number) {
  const ring = MAP.period / (2 * Math.PI * wavelength);
  const a = (2 * Math.PI * v) / MAP.period;
  return noise3(s / wavelength, ring * Math.cos(a), ring * Math.sin(a), seed);
}

/**
 * How likely a cloud is to start here (0 to 1). Thermals bunch where the
 * ground warms best and leave long clear stretches where it does not
 * (fields against woods and lakes, kilometres across); in a steady wind they
 * line up in loose streets along it; and they thin out towards the windows.
 */
function chance(valley: number, s: number, v: number) {
  const bunch = periodicNoise(s, v, 6500, 11 + valley) + 0.45 * periodicNoise(s, v, 2600, 23 + valley);
  const street = 0.72 + 0.28 * Math.cos((2 * Math.PI * s) / 1400 + 1.7 * valley + 0.8 * periodicNoise(s, v, 3000, 31 + valley));
  const edge = Math.min(1, Math.max(0, (VALLEY_HALF - EDGE_CLEAR - Math.abs(s)) / EDGE_THIN));
  return Math.min(1, Math.max(0.03, 0.45 + 1.15 * bunch)) * street * (0.25 + 0.75 * edge);
}

/** The clouds of one valley: humilis mostly, some mediocris, the odd taller one. Seeded, so the sky is the same on every load. */
export function planValley(valley: number, seed = 0x5c1d): Cloud[] {
  const random = seeded(seed * 31 + valley * 7919);
  const clouds: Cloud[] = [];
  const budget = COVER * 2 * VALLEY_HALF * MAP.period;
  let covered = 0;
  for (let tries = 0; tries < 40_000 && covered < budget; tries++) {
    // Diameters 180 m to 1.5 km, the small ones far commoner.
    const d = 180 + 1320 * random() ** 3;
    const r = d / 2;
    // The whole cloud, lobes and their wobble (up to 1.25 r), stays clear of the window strips.
    const room = VALLEY_HALF - EDGE_CLEAR - 1.25 * r;
    const s = (random() * 2 - 1) * room;
    const v = random() * MAP.period;
    if (room <= 0 || random() > chance(valley, s, v)) continue;
    // Clear air between neighbours: a thermal draws in the air round it, which then sinks between.
    if (clouds.some((c) => Math.hypot(c.s - s, alongGap(c.v, v)) < 0.9 * (c.r + r) + 80)) continue;
    // Humilis are wider than tall; mediocris about as tall as wide; one in fifteen of the big ones builds higher still.
    const aspect = d < 450 ? 0.35 + 0.3 * random() : 0.55 + 0.4 * random();
    let thick = Math.min(900, Math.max(110, d * aspect));
    if (d > 650 && random() < 0.07) thick = Math.min(DECK.tallest, d * (1 + 0.4 * random()));
    const cloud: Cloud = { valley, s, v, r, thick, id: random(), lobes: [{ s, v, r: 0.78 * r, thick }] };
    // Turrets: the bubbles that rose beside the first, each a dome of its own.
    const turrets = d > 650 ? 2 + Math.floor(random() * 4) : d > 320 ? 1 + Math.floor(random() * 3) : Math.floor(random() * 2);
    for (let i = 0; i < turrets; i++) {
      const a = random() * 2 * Math.PI;
      const lr = r * (0.32 + 0.3 * random());
      const off = Math.min(r * (0.3 + 0.35 * random()), 1.12 * r - lr);
      cloud.lobes.push({ s: s + off * Math.cos(a), v: wrapAlong(v + off * Math.sin(a)), r: lr, thick: thick * (0.5 + 0.45 * random()) });
    }
    clouds.push(cloud);
    covered += Math.PI * r * r * 0.95;
  }
  return clouds;
}

export interface CloudMap {
  /** RGBA half floats: inside (R), column height (G), the cloud's number (B), clear distance (A); see MAP. */
  data: Uint16Array;
  width: number;
  height: number;
  clouds: Cloud[];
  /** Of the land's sky, the share inside a cloud's outline. */
  cover: number;
}

const BIG = 1e12;

/**
 * Squared distances along one line of samples `step` metres apart to the
 * nearest sample where `f` is 0 (Felzenszwalb and Huttenlocher's exact
 * method), and which sample that is.
 */
function edtLine(f: Float64Array, n: number, step: number, out: Float64Array, from: Int32Array, v: Int32Array, z: Float64Array) {
  const s2 = step * step;
  // Where the parabola of sample q overtakes that of sample p (in samples).
  const meet = (q: number, p: number) => (f[q] + q * q * s2 - (f[p] + p * p * s2)) / (2 * s2 * (q - p));
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = meet(q, v[k]);
    while (s <= z[k]) {
      k--;
      s = meet(q, v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const d = (q - v[k]) * step;
    out[q] = d * d + f[v[k]];
    from[q] = v[k];
  }
}

/**
 * Distance (m) from every texel of one valley's strip to the nearest texel
 * where `inside` is (or is not, with `invert`) set, and that texel's index.
 * Along the map the strip wraps round; across it does not.
 */
function distances(inside: Uint8Array, invert: boolean, out: Float32Array, nearest: Int32Array) {
  const W = MAP.across;
  const H = MAP.along;
  const ds = (2 * VALLEY_HALF) / W;
  const dv = MAP.period / H;
  const n = Math.max(3 * H, W);
  const f = new Float64Array(n);
  const g = new Float64Array(n);
  const from = new Int32Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const col = new Float64Array(W * H);
  const colFrom = new Int32Array(W * H);
  // Along the map first, three times round so the nearest may lie across the seam.
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < 3 * H; y++) f[y] = (inside[(y % H) * W + x] === 1) !== invert ? 0 : BIG;
    edtLine(f, 3 * H, dv, g, from, v, z);
    for (let y = 0; y < H; y++) {
      col[y * W + x] = g[y + H];
      colFrom[y * W + x] = from[y + H] % H;
    }
  }
  // Then across.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) f[x] = col[y * W + x];
    edtLine(f, W, ds, g, from, v, z);
    for (let x = 0; x < W; x++) {
      out[y * W + x] = Math.sqrt(Math.min(g[x], BIG));
      nearest[y * W + x] = colFrom[y * W + from[x]] * W + from[x];
    }
  }
}

/**
 * The map: each valley's clouds drawn as lobes (domes with wobbly outlines),
 * then for every texel how far it is inside an outline or out of one.
 */
export function makeCloudMap(seed = 0x5c1d): CloudMap {
  const W = MAP.across;
  const H = MAP.along;
  const ds = (2 * VALLEY_HALF) / W;
  const dv = MAP.period / H;
  const data = new Uint16Array(3 * W * H * 4);
  const half = DataUtils.toHalfFloat;
  const clouds: Cloud[] = [];
  const inside = new Uint8Array(W * H);
  const height = new Float32Array(W * H);
  const id = new Float32Array(W * H);
  const din = new Float32Array(W * H);
  const dout = new Float32Array(W * H);
  const nearest = new Int32Array(W * H);
  let insideCount = 0;
  for (let valley = 0; valley < 3; valley++) {
    const planned = planValley(valley, seed);
    clouds.push(...planned);
    inside.fill(0);
    height.fill(0);
    id.fill(0);
    planned.forEach((cloud, ci) => {
      for (let li = 0; li < cloud.lobes.length; li++) {
        const lobe = cloud.lobes[li];
        const reach = lobe.r * 1.25;
        const x0 = Math.max(0, Math.floor((lobe.s - reach + VALLEY_HALF) / ds));
        const x1 = Math.min(W - 1, Math.ceil((lobe.s + reach + VALLEY_HALF) / ds));
        const y0 = Math.floor((lobe.v - reach) / dv);
        const y1 = Math.ceil((lobe.v + reach) / dv);
        const wobbleSeed = 1000 + ci * 17 + li;
        for (let yy = y0; yy <= y1; yy++) {
          const y = ((yy % H) + H) % H;
          const ov = alongGap((y + 0.5) * dv, lobe.v);
          for (let x = x0; x <= x1; x++) {
            const os = (x + 0.5) * ds - VALLEY_HALF - lobe.s;
            const dist = Math.hypot(os, ov);
            if (dist > reach) continue;
            // The outline wobbles by a fifth either way over a hundred metres or so: no cloud is a disc.
            const wobble = 1 + 0.2 * noise3(os / 130, ov / 130, wobbleSeed * 0.37, seed);
            const x2 = dist / (lobe.r * wobble);
            if (x2 >= 1) continue;
            const i = y * W + x;
            inside[i] = 1;
            // A dome over each lobe, steep at the sides and broad on top; where lobes overlap the higher wins.
            const h = lobe.thick * Math.pow(1 - x2 * x2, 0.42);
            if (h > height[i]) height[i] = h;
            id[i] = cloud.id;
          }
        }
      }
    });
    distances(inside, false, dout, nearest);
    // The clear air round a cloud takes its number too, so the shader's filtering never mixes a cloud with nothing.
    for (let i = 0; i < W * H; i++) if (!inside[i]) id[i] = id[nearest[i]];
    distances(inside, true, din, nearest);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const o = (y * 3 * W + valley * W + x) * 4;
        insideCount += inside[i];
        // Half a texel either side of the edge, so the filtered difference of the two crosses zero on the outline itself.
        data[o] = half(inside[i] ? Math.max(0, din[i] - 0.5 * ds) : 0);
        data[o + 1] = half(height[i]);
        data[o + 2] = half(id[i]);
        // Half floats round towards zero: the shader strides this far through clear air and must not land in a cloud.
        data[o + 3] = half(inside[i] ? 0 : Math.min(MAP.clearMax, Math.max(0, dout[i] - 0.5 * ds)));
      }
    }
  }
  return { data, width: 3 * W, height: H, clouds, cover: insideCount / (3 * W * H) };
}

/** How far through its life a cloud is (0 to 1) at time `t` (s): each runs on its own clock, a little faster or slower. */
export function cloudAge(id: number, t: number) {
  const x = id + t / (LIFE_S * (0.8 + 0.4 * ((id * 7.31) % 1)));
  return x - Math.floor(x);
}

/** How much of a cloud there is at `age`: it grows over its first fifth, stands, and melts away over its last third. */
export function cloudGrowth(age: number) {
  const s = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return s(0, 0.2, age) * (1 - s(0.68, 1, age));
}

/** The height of a cloud's flat base (m above the floor) in `valley`, `vm` metres along the map, for the cloud numbered `id`. */
export function cloudBase(valley: number, vm: number, id: number) {
  const a = (2 * Math.PI * vm) / MAP.period;
  const own = ((id * 5.17) % 1) - 0.5;
  return 0.5 * (DECK.baseLow + DECK.baseHigh) + 105 * Math.sin(2 * a + 2.1 * valley + 0.5) + 85 * own;
}

/** How much the clouds are let be near the end caps (1 in the middle of the deck, 0 within a kilometre of a cap), for park z. */
export function capFade(zPark: number) {
  const z = Math.abs(zPark + PARK_ANCHOR.zM);
  const t = Math.max(0, Math.min(1, (z - DECK.fadeFrom) / (DECK.end - DECK.fadeFrom)));
  return 1 - t * t * (3 - 2 * t);
}

export interface DeckPlace {
  /** Which valley the point is over (0 to 2), or −1 over a window. */
  valley: number;
  /** Across the valley from its centre line (map m) and along the map (m, wrapped). */
  s: number;
  vm: number;
  /** From the spin axis (m) and above the floor (m). */
  r: number;
  h: number;
}

/** Where a point of the park frame is on the map, `drift` metres of wind later. The shader's cloudsPlace() does the same. */
export function deckPlace(x: number, y: number, z: number, drift = 0, out: DeckPlace = { valley: 0, s: 0, vm: 0, r: 0, h: 0 }): DeckPlace {
  const qx = x;
  const qy = FLOOR_R - y;
  out.r = Math.hypot(qx, qy);
  out.h = FLOOR_R - out.r;
  const a = Math.atan2(qx, qy) + ANCHOR_ANGLE;
  const sector = Math.floor(a / ((2 * Math.PI) / 3) + 0.5);
  const w = a - (sector * 2 * Math.PI) / 3;
  out.valley = Math.abs(w) <= Math.PI / 6 ? (((sector % 3) + 3) % 3) : -1;
  out.s = w * MAP.radius;
  out.vm = wrapAlong(z - drift);
  return out;
}

/** The map's texel under a place, unfiltered (null over a window). */
export function mapTexel(map: CloudMap, place: DeckPlace) {
  if (place.valley < 0) return null;
  const x = Math.min(MAP.across - 1, Math.max(0, Math.floor(((place.s + VALLEY_HALF) / (2 * VALLEY_HALF)) * MAP.across)));
  const y = Math.min(MAP.along - 1, Math.floor((place.vm / MAP.period) * MAP.along));
  const o = (y * map.width + place.valley * MAP.across + x) * 4;
  const value = DataUtils.fromHalfFloat;
  return { inside: value(map.data[o]), height: value(map.data[o + 1]), id: value(map.data[o + 2]), clear: value(map.data[o + 3]) };
}

/**
 * Where a line of sight from `o` along the unit vector `d` (park frame) runs
 * through the deck, nearest first: one stretch [from, to] (m) if it never gets
 * above the highest tops, two if it does (the deck overhead, then the deck
 * over the far side, beyond the axis), none if it misses. Cut off at the
 * deck's ends. The shader's two shells draw the same stretches.
 */
export function deckCrossings(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }) {
  const ox = o.x;
  const oy = o.y - FLOOR_R;
  const a = d.x * d.x + d.y * d.y;
  const out: [number, number][] = [];
  if (a < 1e-12) return out;
  const b = ox * d.x + oy * d.y;
  const c = ox * ox + oy * oy;
  const roots = (r: number) => {
    const disc = b * b - a * (c - r * r);
    if (disc <= 0) return null;
    const q = Math.sqrt(disc);
    return [(-b - q) / a, (-b + q) / a] as const;
  };
  const base = roots(DECK.rBase);
  if (!base) return out;
  const top = roots(DECK.rTop);
  const stretches: [number, number][] = top ? [[base[0], top[0]], [top[1], base[1]]] : [[base[0], base[1]]];
  // The deck ends 11 km either side of the middle (hull z): the line leaves it there.
  const zHull = o.z + PARK_ANCHOR.zM;
  const end = Math.abs(d.z) > 1e-9 ? (Math.sign(d.z) * DECK.end - zHull) / d.z : Infinity;
  for (const [from, to] of stretches) {
    const f = Math.max(from, 0);
    const t = Math.min(to, end);
    if (t > f) out.push([f, t]);
  }
  return out;
}
