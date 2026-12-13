import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FLOOR_R, HALF_LENGTH_M, PARK_ANCHOR, STRIP_HALF_M } from './frame';
import { CROSS_PER_VALLEY, FOOT_PLAZA, HILL, LONG_N, LONG_STEP_M, MALL, MARKS_PER_VALLEY, TOWERS, TOWER_SQUARE, TOWNS_PER_VALLEY, planTables } from './far-plan';
import type { Quality } from './light';

// The painter of the valley floors. The land of the three valleys is a picture
// of 300 square kilometres that must hold up from 90 m away (the streets at
// the foot of the hill) to 22 km (the far end), so it is not drawn by hand or
// stored: it is worked out from the plan (./far-plan) by one shader, once, into
// pictures of three sizes that the land's own shader then looks up (./far-land):
//
//   far    each whole valley at about 4 m by 6 m to the texel
//   near   valley 0 within about 1.5 km of the hill, at 0.6 m by 0.8 m
//   close  the 820 m round the hill, at 0.4 m
//
// Each is two pictures: the colour of what is there seen from above, with how
// much sunlight reaches it (its own tilt, and what shades it); and what kind of
// thing it is (water, something glossy, tree canopy) with how open it is to the
// sky. Shadows are cast by marching a height picture towards the sun, which
// never moves, so they are exact for all time.
//
// The same shader also fills two tables that are read back: every tree (one
// cell of 7 m each, all three valleys) and every house near the hill, so that
// the real crowns and buildings (./far-town) stand exactly on their painted
// footprints and shadows.

/** A tree cell's side (m), and how many cross and run along a valley. */
export const TREE_CELL_M = 7;
export const TREE_CELLS = { x: Math.ceil((2 * STRIP_HALF_M) / TREE_CELL_M), z: Math.ceil((2 * HALF_LENGTH_M) / TREE_CELL_M) } as const;
/** The tallest thing the height picture holds (m). */
const HEIGHT_MAX_M = 128;
/** Valley 0 near the hill: the part painted finely, where houses and trees also stand as real things (x0, z0, then size, m). */
export const NEAR = { x0: -240, z0: 4080, width: 2316, depth: 3240 } as const;
export const CLOSE = { x0: HILL.x - 410, z0: HILL.z - 410, width: 820, depth: 820 } as const;
/** Every tree within `all` metres of the hill's middle stands as a real crown, and every second one out to `some`. */
export const STAND = { all: 650, some: 1500 } as const;
/** The house table's grid (m): finer than the narrowest house. */
const HOUSE_STEP_M = 3;

export interface HouseRecord {
  /** Its middle, in valley 0's own measure (m). */
  x: number;
  z: number;
  /** Half its size along its town's own two street directions (m). */
  halfX: number;
  halfZ: number;
  /** Wall height and the roof's rise above it (m). */
  eave: number;
  rise: number;
  /** 1 flat, 2 a ridge along the town's x, 3 along its z, 4 hipped. */
  roof: number;
  /** Which town (an index into valley 0's list), for its turn. */
  town: number;
  /** 0 to 1: picks its colours. */
  seed: number;
}

export interface TreeRecord {
  x: number;
  z: number;
  /** The crown's radius and the tree's whole height (m). */
  radius: number;
  height: number;
  /** 0 to 15: picks its green. */
  hue: number;
}

const F = (n: number) => n.toFixed(4);

/** GLSL: the sun at x metres across a valley, in the valley's own axes there (spinward, up, along). The same in every valley. */
export const SHELL_SUN_GLSL = /* glsl */ `
  uniform vec3 uShellSunDir;
  vec3 shellSunAt(float x) {
    float turn = (${F(PARK_ANCHOR.sM)} - x) / ${F(FLOOR_R)};
    float c = cos(turn);
    float s = sin(turn);
    return vec3(uShellSunDir.x * c - uShellSunDir.y * s, uShellSunDir.x * s + uShellSunDir.y * c, uShellSunDir.z);
  }
`;

const PLAN_GLSL = /* glsl */ `
  const float SHELL_HALF = ${F(STRIP_HALF_M)};
  const float SHELL_LEN = ${F(HALF_LENGTH_M)};
  const float SHELL_STEP = ${LONG_STEP_M.toFixed(6)};
  const int SHELL_LONG_N = ${LONG_N};
  const float SHELL_CELL = ${F(TREE_CELL_M)};
  const ivec2 SHELL_CELLS = ivec2(${TREE_CELLS.x}, ${TREE_CELLS.z});
  const float SHELL_HMAX = ${F(HEIGHT_MAX_M)};
  // Half a street: 3.6 m of carriageway and a 2.9 m pavement.
  const float SHELL_STREET = 6.5;
  const float SHELL_PAVE = 2.9;
  const int SHELL_TOWNS = ${TOWNS_PER_VALLEY};
  const int SHELL_CROSS = ${CROSS_PER_VALLEY};
  const int SHELL_MARKS = ${MARKS_PER_VALLEY};

  uniform sampler2D tShellLong;
  uniform sampler2D tShellTrees;
  uniform vec4 uShellTownA[${3 * TOWNS_PER_VALLEY}];
  uniform vec4 uShellTownB[${3 * TOWNS_PER_VALLEY}];
  uniform vec4 uShellTownC[${3 * TOWNS_PER_VALLEY}];
  uniform float uShellCross[${3 * CROSS_PER_VALLEY}];
  uniform vec4 uShellMarks[${3 * MARKS_PER_VALLEY}];
  uniform vec4 uShellTowers[3];
  uniform vec4 uShellHill;
  uniform vec4 uShellMall;
  uniform vec3 uShellFoot;
  uniform float uShellTexel;
  uniform float uShellStand;
  uniform vec3 uShellStandAt;
  ${SHELL_SUN_GLSL}

  struct ShellSpot {
    vec3 albedo;
    // How the surface's own tilt changes the sunlight on it: 1 for level ground.
    float direct;
    // Metres to the top of what stands here.
    float top;
    float water;
    float gloss;
    // 1 on a painted crown, 0.5 on ground under a crown that stands as a real one.
    float canopy;
    // The chance that a tree cell here holds a tree, what kind (0 garden, 1 street and park, 2 forest, 3 orchard), and how far to move it onto its row.
    float trees;
    float treeKind;
    vec2 treeSnap;
    // 1 on a street that is carried across the river.
    float lane;
    // The house here: its middle (valley) and half size (its town's axes); wall height, roof rise, roof kind, town.
    vec4 houseA;
    vec4 houseB;
    float houseSeed;
  };

  uint shellMix(uint h) {
    h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
    h = (h ^ (h >> 12u)) * 0x297a2d39u;
    return h ^ (h >> 15u);
  }
  // A repeatable number from 0 up to 1 for a whole-number cell: whole-number arithmetic, so the same on every card.
  float shellRand(ivec2 c, int salt) {
    uint h = (uint(c.x) * 0x27d4eb2du) ^ (uint(c.y) * 0x165667b1u) ^ (uint(salt) * 0x9e3779b1u);
    return float(shellMix(h) >> 8u) * (1.0 / 16777216.0);
  }
  float shellNoise(vec2 p, int salt) {
    vec2 i = floor(p);
    vec2 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    ivec2 c = ivec2(i);
    return mix(mix(shellRand(c, salt), shellRand(c + ivec2(1, 0), salt), f.x), mix(shellRand(c + ivec2(0, 1), salt), shellRand(c + ivec2(1, 1), salt), f.x), f.y);
  }
  float shellFbm(vec2 p, int salt) {
    return 0.55 * shellNoise(p, salt) + 0.3 * shellNoise(p * 2.07 + 13.1, salt + 1) + 0.15 * shellNoise(p * 4.3 + 5.7, salt + 2);
  }

  // The valley-long lines at z: the river's centre and half width, the railway's and the road's centre.
  vec4 shellLong(int strip, float z) {
    float f = clamp((z + SHELL_LEN) / SHELL_STEP, 0.0, float(SHELL_LONG_N) - 0.001);
    int i = int(f);
    return mix(texelFetch(tShellLong, ivec2(i, strip), 0), texelFetch(tShellLong, ivec2(i + 1, strip), 0), f - float(i));
  }

  // Metres outside the park's hilltop (valley 0 only).
  float shellHill(int strip, vec2 p) {
    if (strip != 0) return 1.0e5;
    vec2 d = abs(p - uShellHill.xy) - (uShellHill.zw - ${F(HILL.corner)});
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - ${F(HILL.corner)};
  }

  // Metres outside the nearest landmark's ground, and which.
  float shellMark(int strip, vec2 p, out vec4 which) {
    float best = 1.0e5;
    which = vec4(0.0);
    for (int i = 0; i < SHELL_MARKS; i++) {
      vec4 m = uShellMarks[strip * SHELL_MARKS + i];
      if (m.z < 0.5) continue;
      float d = length(p - m.xy) - m.w;
      if (d < best) {
        best = d;
        which = m;
      }
    }
    return best;
  }

  // The town whose ground this is, if any: e is 1 at its middle, 0 at its edge.
  int shellTown(int strip, vec2 p, out float e) {
    int best = -1;
    e = -9.0;
    for (int i = 0; i < SHELL_TOWNS; i++) {
      vec4 a = uShellTownA[strip * SHELL_TOWNS + i];
      if (a.z <= 0.0) continue;
      float d = 1.0 - length((p - a.xy) / a.zw);
      if (d > e) {
        e = d;
        best = strip * SHELL_TOWNS + i;
      }
    }
    return best;
  }

  vec3 shellRoofTint(float seed, bool pitched) {
    float k = fract(seed * 91.7);
    vec3 c;
    if (pitched) {
      // Clay tile, old tile, slate, brown tile, weathered grey.
      c = k < 0.34 ? vec3(0.4, 0.17, 0.1) : k < 0.55 ? vec3(0.3, 0.12, 0.08) : k < 0.78 ? vec3(0.17, 0.18, 0.2) : k < 0.9 ? vec3(0.22, 0.16, 0.11) : vec3(0.3, 0.3, 0.29);
    } else {
      // Pale membrane, grey felt, planted, dark gravel, stone chippings.
      c = k < 0.3 ? vec3(0.55, 0.55, 0.53) : k < 0.5 ? vec3(0.36, 0.36, 0.36) : k < 0.68 ? vec3(0.17, 0.26, 0.11) : k < 0.84 ? vec3(0.24, 0.23, 0.22) : vec3(0.62, 0.6, 0.55);
    }
    return c * (0.85 + 0.3 * fract(seed * 57.3));
  }

  // A roof from above. r is the place on it from its middle and ext its half size, in its town's own axes; sun is the sun in those axes (x, up, z).
  void shellRoof(vec2 r, vec2 ext, float eave, float rise, float kind, float seed, vec3 sun, float fine, inout ShellSpot s) {
    vec2 inEdge = ext - abs(r);
    float inMin = min(inEdge.x, inEdge.y);
    vec3 n = vec3(0.0, 1.0, 0.0);
    float up = 0.0;
    if (kind > 3.5) {
      float run = min(ext.x, ext.y);
      up = min(inMin / run, 1.0);
      n = inEdge.x < inEdge.y ? vec3(sign(r.x) * rise, run, 0.0) : vec3(0.0, run, sign(r.y) * rise);
    } else if (kind > 2.5) {
      up = inEdge.x / ext.x;
      n = vec3(sign(r.x) * rise, ext.x, 0.0);
    } else if (kind > 1.5) {
      up = inEdge.y / ext.y;
      n = vec3(0.0, ext.y, sign(r.y) * rise);
    }
    bool pitched = kind > 1.5;
    vec3 c = shellRoofTint(seed, pitched);
    float gloss = 0.0;
    if (pitched) {
      c *= 0.88 + 0.24 * shellNoise(r * 0.6 + seed * 40.0, 61);
      // The ridge tiles and the gutters, where a texel is fine enough to hold them.
      c *= 1.0 + 0.2 * fine * (1.0 - smoothstep(0.0, 0.06, 1.0 - up)) - 0.25 * fine * (1.0 - smoothstep(0.0, 0.3, inMin));
    } else {
      // A parapet round a flat roof; on some, rows of solar panels or a plant room.
      c = mix(c, vec3(0.5, 0.49, 0.47), fine * (1.0 - smoothstep(0.45, 0.8, inMin)));
      float what = fract(seed * 23.9);
      if (what < 0.3 && inMin > 2.2) {
        float rowAt = fract(r.y / 3.4);
        float panel = step(0.22, rowAt) * step(rowAt, 0.86) * step(abs(fract(r.x / 9.0) - 0.5), 0.44);
        c = mix(c, vec3(0.025, 0.035, 0.06), panel);
        gloss = 0.85 * panel;
      } else if (what > 0.82 && all(lessThan(abs(r - 0.3 * ext), vec2(0.22) * ext))) {
        c = vec3(0.33, 0.33, 0.34);
        eave += 2.6;
      }
    }
    s.albedo = c;
    s.direct = clamp(dot(normalize(n), sun) / max(sun.y, 0.05), 0.0, 2.0);
    s.top = eave + rise * up;
    s.gloss = gloss;
    s.canopy = 0.0;
    s.water = 0.0;
    s.trees = 0.0;
  }

  // A car parked by a kerb: along metres down the street, off metres out from the kerb. Its colour and whether one is here.
  bool shellCar(float along, float off, ivec2 id, float chance, out vec3 colour) {
    float k = floor(along / 5.7);
    float r = shellRand(id + ivec2(int(k), 0), 77);
    float c = fract(r * 37.0);
    colour = c < 0.3 ? vec3(0.55, 0.56, 0.57) : c < 0.5 ? vec3(0.05, 0.05, 0.06) : c < 0.68 ? vec3(0.3, 0.31, 0.33) : c < 0.8 ? vec3(0.33, 0.05, 0.04) : c < 0.9 ? vec3(0.05, 0.1, 0.24) : vec3(0.5, 0.45, 0.3);
    vec2 d = abs(vec2(off - 1.05, along - (k + 0.5) * 5.7)) - vec2(0.88, 2.1);
    return r < chance && max(d.x, d.y) < 0.0;
  }

  const int SHELL_PARK = 0;
  const int SHELL_PERIM = 1;
  const int SHELL_TERR = 2;
  const int SHELL_DET = 3;
  const int SHELL_BIG = 4;
  const int SHELL_PLAZA = 5;
  const int SHELL_MALL = 6;

  // A town block and what stands on it. False where the town has not built: a block is all town or all country.
  bool shellBlock(int strip, int town, vec2 p, vec3 sun, vec4 lean, float crossZ, float fine, float finer, inout ShellSpot s) {
    vec4 ta = uShellTownA[town];
    vec4 tb = uShellTownB[town];
    vec4 tc = uShellTownC[town];
    mat2 turn = mat2(tb.x, -tb.y, tb.y, tb.x);
    mat2 back = transpose(turn);
    vec2 q = turn * (p - tc.xy);
    vec2 pitch = tc.zw;
    vec2 bi = floor(q / pitch);
    ivec2 b = ivec2(bi);
    vec2 mid = (bi + 0.5) * pitch;
    vec2 f = q - mid;
    vec2 midV = tc.xy + back * mid;
    float eb = 1.0 - length((midV - ta.xy) / ta.zw) + 0.3 * (shellNoise(midV / 240.0, 31 + town) - 0.5);
    if (eb <= 0.0) return false;
    if (shellHill(strip, midV) < 150.0) return false;
    vec4 mk;
    if (shellMark(strip, midV, mk) < 58.0) return false;
    vec4 lm = shellLong(strip, midV.y);
    if (abs(midV.x - lm.x) - lm.y < -55.0) return false;
    if (SHELL_HALF - abs(midV.x) < 110.0) return false;

    float dense = clamp(eb * 1.9, 0.0, 1.0) * tb.z;
    int salt = 11 + town * 7;
    float r0 = shellRand(b, salt);
    vec2 H = 0.5 * pitch - SHELL_STREET;
    vec2 g = abs(f) - H;
    float outside = max(g.x, g.y);
    vec2 sunT = turn * sun.xz;
    vec3 sunHere = vec3(sunT.x, sun.y, sunT.y);
    vec3 lawn = vec3(0.115, 0.19, 0.06) * (0.84 + 0.32 * shellNoise(p / 9.0, 62));
    vec3 paving = vec3(0.4, 0.39, 0.37) * (0.94 + 0.12 * shellNoise(p / 3.0, 63));
    vec3 asphalt = vec3(0.085, 0.087, 0.092) * (0.85 + 0.3 * shellNoise(p / 14.0, 64));

    if (outside > 0.0) {
      // The street: pavement against the block, then the carriageway out to the middle.
      bool alongZ = g.x > g.y;
      float along = alongZ ? f.y : f.x;
      float line = alongZ ? float(b.x) + step(0.0, f.x) : float(b.y) + step(0.0, f.y);
      bool corner = g.x > 0.0 && g.y > 0.0;
      s.albedo = asphalt;
      s.lane = mod(line, 3.0) < 0.5 && !corner ? 1.0 : 0.0;
      if (!corner) {
        if (outside < SHELL_PAVE) {
          s.albedo = paving * (1.0 - 0.3 * fine * smoothstep(SHELL_PAVE - 0.3, SHELL_PAVE - 0.1, outside));
          float reach = alongZ ? H.y : H.x;
          if (outside > 0.9 && outside < 2.3 && abs(along) < reach - 5.0 && dense > 0.22) {
            s.trees = 0.8;
            s.treeKind = 1.0;
            vec2 toRow = alongZ ? vec2(sign(f.x), 0.0) : vec2(0.0, sign(f.y));
            s.treeSnap = back * (toRow * (1.6 - outside));
          }
        } else {
          // Dashes down the middle, and cars along the kerb.
          float dash = finer * step(SHELL_STREET - 0.09, outside) * step(fract(along / 9.0), 0.34);
          s.albedo = mix(s.albedo, vec3(0.55), dash);
          vec3 car;
          if (fine > 0.0 && shellCar(along, outside - SHELL_PAVE - 0.1, b * 4 + ivec2(alongZ ? 0 : 2, f.x + f.y > 0.0 ? 1 : 0), 0.18 + 0.35 * dense, car)) {
            s.albedo = mix(s.albedo, car, fine);
            s.top = 1.4 * fine;
            s.gloss = 0.5 * fine;
          }
        }
      } else if (max(g.x, g.y) < SHELL_PAVE) {
        s.albedo = paving;
      }
      return true;
    }

    bool longZ = H.y >= H.x;
    vec2 fl = longZ ? f : f.yx;
    vec2 Hl = longZ ? H : H.yx;
    int kind = r0 < 0.07 ? SHELL_PARK : dense > 0.62 ? (r0 < 0.12 ? SHELL_PLAZA : SHELL_PERIM) : dense > 0.3 ? (r0 < 0.15 ? SHELL_BIG : SHELL_TERR) : (r0 < 0.11 ? SHELL_BIG : SHELL_DET);
    if (town == int(uShellMall.x) && b.x == int(uShellMall.y) && b.y >= int(uShellMall.z) && b.y <= int(uShellMall.w)) kind = SHELL_MALL;

    s.albedo = lawn;
    vec2 c = vec2(0.0);
    vec2 ext = vec2(0.0);
    float eave = 0.0;
    float rise = 0.0;
    float roof = 0.0;
    float seed = 0.0;
    bool ridgeAlong = true;

    if (kind == SHELL_PARK) {
      s.trees = 0.3;
      s.treeKind = 1.0;
      // A walk round it and two across.
      float round_ = abs(outside + 7.0) - 1.3;
      float diag = min(abs(f.x * H.y - f.y * H.x), abs(f.x * H.y + f.y * H.x)) / length(H) - 1.2;
      if (min(round_, diag) < 0.0) {
        s.albedo = vec3(0.42, 0.37, 0.28) * (0.9 + 0.2 * shellNoise(p / 2.0, 65));
        s.trees = 0.0;
      }
      if (r0 < 0.03 && length(f / (H * 0.42)) < 1.0) {
        s.albedo = vec3(0.03, 0.06, 0.05);
        s.water = 1.0;
        s.trees = 0.0;
      }
    } else if (kind == SHELL_PLAZA) {
      vec2 slab = floor(p / 5.0);
      s.albedo = vec3(0.44, 0.42, 0.38) * (0.9 + 0.14 * shellRand(ivec2(slab), 66));
      float ring = length(f);
      if (ring < 6.5) {
        s.albedo = vec3(0.04, 0.08, 0.08);
        s.water = 1.0;
      } else if (ring < 7.6) {
        s.albedo = vec3(0.55, 0.53, 0.5);
        s.top = 0.6;
      } else if (outside > -9.0 && outside < -3.0) {
        s.trees = 0.55;
        s.treeKind = 1.0;
      }
    } else if (kind == SHELL_MALL) {
      // Lawns either side of a stone walk, a long basin in every second block, and a double row of trees down each edge.
      float ax = abs(f.x);
      bool basin = mod(float(b.y), 2.0) > 0.5;
      float pool = max(ax - 8.0, abs(f.y) - (H.y - 16.0));
      if (basin && pool < 0.0) {
        s.albedo = vec3(0.03, 0.07, 0.075);
        s.water = 1.0;
      } else if (basin && pool < 1.2) {
        s.albedo = vec3(0.56, 0.54, 0.5);
        s.top = 0.45;
      } else if (basin ? (ax > 10.5 && ax < 15.5) || (pool < 5.5 && ax < 15.5) : ax < 5.0) {
        s.albedo = vec3(0.5, 0.47, 0.4) * (0.93 + 0.1 * shellRand(ivec2(floor(p / 2.5)), 67));
      } else if (ax > H.x - 13.5 && ax < H.x - 1.5) {
        s.albedo = vec3(0.4, 0.36, 0.28);
        s.trees = 0.96;
        s.treeKind = 1.0;
        float row = ax > H.x - 7.5 ? H.x - 4.5 : H.x - 10.5;
        s.treeSnap = back * vec2(sign(f.x) * (row - ax), 0.0);
      }
    } else if (kind == SHELL_PERIM) {
      // Buildings round a courtyard, four to twelve storeys.
      float band = 14.0;
      if (abs(fl.y) > Hl.y - band) {
        float n = max(1.0, floor(2.0 * Hl.x / 26.0 + 0.5));
        float w = 2.0 * Hl.x / n;
        float i = clamp(floor((fl.x + Hl.x) / w), 0.0, n - 1.0);
        float sd = step(0.0, fl.y);
        c = vec2(-Hl.x + (i + 0.5) * w, (sd * 2.0 - 1.0) * (Hl.y - 0.5 * band));
        ext = vec2(0.5 * w, 0.5 * band);
        seed = shellRand(b * 31 + ivec2(int(i), int(sd)), salt + 1);
      } else if (abs(fl.x) > Hl.x - band) {
        float span = 2.0 * (Hl.y - band);
        float n = max(1.0, floor(span / 26.0 + 0.5));
        float w = span / n;
        float i = clamp(floor((fl.y + Hl.y - band) / w), 0.0, n - 1.0);
        float sd = step(0.0, fl.x);
        c = vec2((sd * 2.0 - 1.0) * (Hl.x - 0.5 * band), -(Hl.y - band) + (i + 0.5) * w);
        ext = vec2(0.5 * band, 0.5 * w);
        seed = shellRand(b * 31 + ivec2(int(i) + 16, int(sd)), salt + 1);
      } else {
        // The courtyard: half garden, half paved.
        s.albedo = mix(lawn, paving, step(0.5, shellNoise(p / 11.0, salt + 3)));
        s.trees = 0.22;
        s.treeKind = 0.0;
      }
      if (ext.x > 0.0) {
        if (seed > 0.07) {
          float floors = 4.0 + floor(fract(seed * 7.31) * (1.6 + 7.4 * smoothstep(0.62, 1.0, dense)));
          eave = min(floors, 12.0) * 3.2 + 0.6;
          roof = 1.0;
        } else {
          ext = vec2(0.0);
          s.albedo = paving;
        }
      }
    } else if (kind == SHELL_TERR) {
      // Two terraces of houses back to back, their gardens between them.
      float n = max(1.0, floor(2.0 * Hl.y / 7.6 + 0.5));
      float w = 2.0 * Hl.y / n;
      float i = clamp(floor((fl.y + Hl.y) / w), 0.0, n - 1.0);
      float sd = step(0.0, fl.x);
      float rowSeed = shellRand(b * 31 + ivec2(40, int(sd)), salt + 2);
      float depth = 9.5 + 2.0 * rowSeed;
      seed = shellRand(b * 31 + ivec2(int(i) + 48, int(sd)), salt + 1);
      c = vec2((sd * 2.0 - 1.0) * (Hl.x - 2.5 - 0.5 * depth), -Hl.y + (i + 0.5) * w);
      ext = vec2(0.5 * depth, 0.5 * w);
      float inFront = Hl.x - abs(fl.x);
      if (seed > 0.08) {
        eave = (2.0 + floor(rowSeed * 1.99)) * 3.0 + 0.4;
        rise = 0.5 * depth * 0.62;
        roof = 2.0;
        // One row, one roof: the houses of a terrace differ only a little.
        seed = fract(rowSeed + 0.06 * seed);
      } else {
        ext = vec2(0.0);
      }
      if (inFront < 2.5) {
        s.albedo = mix(lawn, paving, 0.6);
      } else if (inFront > 2.5 + depth + 1.0) {
        s.trees = 0.26;
        s.treeKind = 0.0;
        // Hedges between the gardens.
        float hedge = abs(fract((fl.y + Hl.y) / w) - 0.5);
        s.albedo = mix(s.albedo, vec3(0.05, 0.09, 0.035), fine * step(0.44, hedge));
      }
    } else if (kind == SHELL_DET) {
      // Houses standing alone in their gardens.
      float n = max(1.0, floor(2.0 * Hl.y / 19.0 + 0.5));
      float w = 2.0 * Hl.y / n;
      float i = clamp(floor((fl.y + Hl.y) / w), 0.0, n - 1.0);
      float sd = step(0.0, fl.x);
      seed = shellRand(b * 31 + ivec2(int(i) + 80, int(sd)), salt + 1);
      float s2 = fract(seed * 13.7);
      float s3 = fract(seed * 41.3);
      ext = vec2(4.0 + 1.6 * s2, 4.6 + 1.8 * s3);
      c = vec2((sd * 2.0 - 1.0) * (Hl.x - 5.5 - ext.x), -Hl.y + (i + 0.5) * w + (fract(seed * 5.3) - 0.5) * max(w - 2.0 * ext.y - 3.0, 0.0));
      s.trees = 0.3;
      s.treeKind = 0.0;
      if (seed > 0.12) {
        eave = fract(seed * 3.3) < 0.55 ? 3.3 : 6.1;
        rise = 2.0 + 1.2 * s2;
        ridgeAlong = fract(seed * 17.0) < 0.6;
        roof = fract(seed * 9.1) < 0.3 ? 4.0 : 2.0;
        // The drive, from the street to the house.
        float inFront = Hl.x - abs(fl.x);
        if (inFront < 5.5 && abs(fl.y - (c.y + ext.y - 1.6)) < 1.5) {
          s.albedo = paving * 0.8;
          s.trees = 0.0;
        }
      } else {
        ext = vec2(0.0);
      }
    } else {
      // One big shed (a school, a market, a works) and its yard.
      seed = shellRand(b, salt + 5);
      ext = Hl * vec2(0.5 + 0.2 * fract(seed * 3.1), 0.42 + 0.2 * fract(seed * 7.7));
      c = (Hl - ext - 3.0) * vec2(fract(seed * 11.0) < 0.5 ? -1.0 : 1.0, fract(seed * 23.0) < 0.5 ? -1.0 : 1.0);
      eave = 7.0 + 6.0 * fract(seed * 5.9);
      roof = 1.0;
      s.albedo = asphalt * 1.25;
      s.trees = 0.05;
      s.treeKind = 1.0;
      // Cars in rows across the yard.
      vec3 car;
      float bay = floor((fl.y + Hl.y) / 8.0);
      if (fine > 0.0 && shellCar(fl.x + Hl.x, mod(fl.y + Hl.y, 8.0) - 0.6, b * 4 + ivec2(int(bay) * 64, 9), 0.4, car)) {
        s.albedo = mix(s.albedo, car, fine);
        s.gloss = 0.5 * fine;
      }
    }

    if (ext.x > 0.0) {
      vec2 ct = longZ ? c : c.yx;
      vec2 cV = tc.xy + back * (mid + ct);
      float reach = length(ext);
      vec4 lc = shellLong(strip, cV.y);
      vec4 mk2;
      bool clear = abs(cV.x - lc.x) * lean.x - lc.y > reach + 8.0
        && abs(cV.x - lc.z) * lean.z > reach + 8.0
        && abs(cV.x - lc.w) * lean.w > min(ext.x, ext.y) + 7.0
        && abs(cV.y - crossZ) > reach + 6.0
        && SHELL_HALF - abs(cV.x) > reach + 36.0
        && shellHill(strip, cV) > reach + 112.0
        && shellMark(strip, cV, mk2) > reach + 4.0;
      vec2 r = fl - c;
      if (clear && all(lessThan(abs(r), ext))) {
        bool ridgeZ = ridgeAlong == longZ;
        float roofT = roof > 3.5 || roof < 1.5 ? roof : ridgeZ ? 3.0 : 2.0;
        vec2 rt = longZ ? r : r.yx;
        vec2 extT = longZ ? ext : ext.yx;
        shellRoof(rt, extT, eave, rise, roofT, seed, sunHere, fine, s);
        s.houseA = vec4(cV, extT);
        s.houseB = vec4(eave, rise, roofT, float(town));
        s.houseSeed = seed;
      }
    }
    return true;
  }

  // Farmland, meadow and woods outside the towns.
  void shellCountry(int strip, vec2 p, float e, float river, float fine, inout ShellSpot s) {
    int salt = strip * 101;
    float woods = shellFbm(p / 820.0, salt + 40) + 0.16 * smoothstep(1500.0, 2000.0, abs(p.x)) + 0.3 * smoothstep(10700.0, 11800.0, abs(p.y)) - 0.25 * smoothstep(-0.6, 0.1, e);
    float ragged = woods + 0.07 * (shellNoise(p / 55.0, salt + 41) - 0.5);
    if (ragged > 0.6) {
      s.albedo = vec3(0.04, 0.07, 0.03);
      s.trees = 0.93;
      s.treeKind = 2.0;
      return;
    }
    vec3 meadow = vec3(0.13, 0.19, 0.07) * (0.8 + 0.4 * shellFbm(p / 37.0, salt + 42));
    if (ragged > 0.555 || river < 46.0) {
      s.albedo = meadow;
      s.trees = river < 46.0 ? 0.3 : 0.14;
      s.treeKind = 1.0;
      return;
    }
    // Fields, in rows across the valley: each row has its own depth, each field its own width.
    const float ROW = 230.0;
    float k = floor(p.y / ROW);
    if (p.y < (k + 0.34 * shellRand(ivec2(int(k), 7), salt + 50)) * ROW) k -= 1.0;
    float z0 = (k + 0.34 * shellRand(ivec2(int(k), 7), salt + 50)) * ROW;
    float z1 = (k + 1.0 + 0.34 * shellRand(ivec2(int(k) + 1, 7), salt + 50)) * ROW;
    float w = mix(140.0, 330.0, shellRand(ivec2(int(k), 9), salt + 51));
    float xr = (p.x + w * shellRand(ivec2(int(k), 11), salt + 52)) / w;
    float col = floor(xr);
    vec2 inField = vec2((xr - col) * w, p.y - z0);
    vec2 size = vec2(w, z1 - z0);
    vec2 toEdge = min(inField, size - inField);
    float edge = min(toEdge.x, toEdge.y);
    ivec2 id = ivec2(int(col), int(k));
    float crop = shellRand(id, salt + 53);
    float tone = shellRand(id, salt + 54);
    vec3 c = crop < 0.22 ? vec3(0.14, 0.22, 0.07)
      : crop < 0.4 ? vec3(0.36, 0.31, 0.14)
      : crop < 0.52 ? vec3(0.2, 0.15, 0.1)
      : crop < 0.66 ? vec3(0.2, 0.3, 0.09)
      : crop < 0.76 ? vec3(0.08, 0.15, 0.05)
      : crop < 0.84 ? vec3(0.42, 0.4, 0.08)
      : crop < 0.92 ? vec3(0.12, 0.19, 0.07)
      : vec3(0.17, 0.2, 0.09);
    c *= (0.85 + 0.3 * tone) * (0.88 + 0.24 * shellFbm(p / 70.0, salt + 55));
    // The lines of the drill or the plough, along the field's longer side.
    float rows = size.x > size.y ? inField.y : inField.x;
    c *= 1.0 + 0.07 * fine * sin(rows * 1.7);
    s.albedo = c;
    if (crop >= 0.84 && crop < 0.92 && edge > 6.0) {
      s.trees = 1.0;
      s.treeKind = 3.0;
    }
    if (edge < 2.4) {
      // What divides the fields: a hedge with trees, a farm track, or a strip of rough grass.
      float kindOf = shellRand(id + ivec2(toEdge.x < toEdge.y ? 300 : 700, 0), salt + 56);
      if (kindOf < 0.5) {
        s.albedo = vec3(0.05, 0.09, 0.035);
        s.trees = 0.5;
        s.treeKind = 1.0;
      } else if (kindOf < 0.75) {
        s.albedo = vec3(0.33, 0.28, 0.2);
      } else {
        s.albedo = meadow;
      }
    }
  }

  // What is at p in valley strip, before any tree crowns.
  ShellSpot shellSpot(int strip, vec2 p) {
    ShellSpot s;
    s.albedo = vec3(0.1, 0.16, 0.06);
    s.direct = 1.0;
    s.top = 0.0;
    s.water = 0.0;
    s.gloss = 0.0;
    s.canopy = 0.0;
    s.trees = 0.0;
    s.treeKind = 0.0;
    s.treeSnap = vec2(0.0);
    s.lane = 0.0;
    s.houseA = vec4(0.0);
    s.houseB = vec4(0.0);
    s.houseSeed = 0.0;
    // Detail a metre across, and detail a hand across: each only where a texel is small enough to hold it.
    float fine = 1.0 - smoothstep(0.7, 2.0, uShellTexel);
    float finer = 1.0 - smoothstep(0.3, 0.8, uShellTexel);
    int salt = strip * 101;
    vec3 sun = shellSunAt(p.x);

    // The lines that run the valley's length.
    vec4 lng = shellLong(strip, p.y);
    vec4 slope = (shellLong(strip, p.y + 6.0) - lng) / 6.0;
    vec4 lean = inversesqrt(1.0 + slope * slope);
    float lake = smoothstep(40.0, 120.0, lng.y);
    float river = abs(p.x - lng.x) * lean.x - lng.y + (shellNoise(p / 38.0, salt + 3) - 0.5) * mix(5.0, 26.0, lake);
    float rail = abs(p.x - lng.z) * lean.z;
    float road = abs(p.x - lng.w) * lean.w;
    float crossing = 1.0e5;
    float crossZ = 1.0e6;
    for (int i = 0; i < SHELL_CROSS; i++) {
      float cz = uShellCross[strip * SHELL_CROSS + i];
      if (abs(p.y - cz) < crossing) {
        crossing = abs(p.y - cz);
        crossZ = cz;
      }
    }
    float sill = SHELL_HALF - abs(p.x);
    float hill = shellHill(strip, p);
    vec4 mk;
    float mark = shellMark(strip, p, mk);

    float e;
    int town = shellTown(strip, p, e);
    bool built = false;
    if (town >= 0 && e > -0.4) built = shellBlock(strip, town, p, sun, lean, crossZ, fine, finer, s);
    if (!built) shellCountry(strip, p, e, river, fine, s);

    vec3 asphalt = vec3(0.09, 0.092, 0.097) * (0.85 + 0.3 * shellNoise(p / 14.0, 64));
    // The valley road: a street through the towns, a highway with verges between them.
    if (road < (built ? SHELL_STREET : 9.5)) {
      s.top = 0.0;
      s.direct = 1.0;
      s.gloss = 0.0;
      s.trees = 0.0;
      s.houseB = vec4(0.0);
      if (road < 3.7) {
        s.albedo = asphalt;
        s.albedo = mix(s.albedo, vec3(0.6), finer * step(road, 0.1) * step(fract(p.y / 12.0), 0.4));
        s.albedo = mix(s.albedo, vec3(0.5), finer * step(3.4, road) * step(road, 3.55));
      } else if (built) {
        s.albedo = vec3(0.4, 0.39, 0.37);
      } else if (road < 4.9) {
        s.albedo = vec3(0.3, 0.27, 0.22);
      } else {
        s.albedo = vec3(0.12, 0.18, 0.065);
        if (road > 6.8) {
          s.trees = 0.36;
          s.treeKind = 1.0;
        }
      }
      s.lane = road < 5.0 ? 1.0 : s.lane;
    }
    if (crossing < 8.5 && !built) {
      s.top = 0.0;
      s.direct = 1.0;
      s.trees = 0.0;
      s.albedo = crossing < 3.3 ? asphalt : crossing < 4.4 ? vec3(0.3, 0.27, 0.22) : vec3(0.12, 0.18, 0.065);
      if (crossing > 6.0) {
        s.trees = 0.22;
        s.treeKind = 1.0;
      }
      s.lane = crossing < 4.4 ? 1.0 : s.lane;
    }
    // The railway: two tracks on ballast.
    if (rail < 6.2) {
      s.top = 0.0;
      s.direct = 1.0;
      s.trees = 0.0;
      s.gloss = 0.0;
      s.houseB = vec4(0.0);
      if (rail < 4.3) {
        s.albedo = vec3(0.27, 0.245, 0.22) * (0.88 + 0.24 * shellNoise(p / 4.0, 68));
        float track = abs(abs(rail - 2.1) - 0.72);
        s.albedo = mix(s.albedo, vec3(0.16, 0.13, 0.11), fine * 0.6 * step(abs(rail - 2.1), 1.3) * step(fract(p.y / 0.65), 0.4) * finer);
        s.albedo = mix(s.albedo, vec3(0.3, 0.3, 0.32), finer * step(track, 0.07));
        s.gloss = 0.6 * finer * step(track, 0.07);
      } else {
        s.albedo = vec3(0.11, 0.15, 0.06);
      }
      s.lane = rail < 4.3 ? 1.0 : s.lane;
    }

    // The mall's own crossing of the river: a broad stone bridge on its axis.
    if (strip == 0 && abs(p.x - ${F(MALL.x)}) < 9.0 && p.y > ${F(MALL.z0)} && p.y < ${F(MALL.z1)} && river < 6.0) {
      s.lane = 1.0;
      s.albedo = vec3(0.5, 0.47, 0.4);
      s.trees = 0.0;
    }
    // The river, its lakes and its banks. A lane that crosses becomes a bridge deck, 4.5 m over the water.
    if (river < 0.0) {
      s.trees = 0.0;
      s.houseB = vec4(0.0);
      s.direct = 1.0;
      if (s.lane > 0.5) {
        s.top = 4.5;
        s.water = 0.0;
      } else {
        s.albedo = mix(vec3(0.075, 0.09, 0.06), vec3(0.016, 0.036, 0.036), smoothstep(0.0, 14.0, -river));
        s.water = 1.0;
        s.top = 0.0;
        s.gloss = 0.0;
        s.canopy = 0.0;
      }
    } else if (river < 16.0 && s.lane < 0.5 && s.houseB.x <= 0.0) {
      s.top = 0.0;
      if (built) {
        // A quay: a stone walk above the water, then a strip of grass and trees.
        if (river < 5.5) {
          s.albedo = vec3(0.46, 0.44, 0.4) * (0.93 + 0.1 * shellRand(ivec2(floor(p / 2.0)), 69));
          s.trees = 0.0;
        } else {
          s.albedo = vec3(0.115, 0.19, 0.06);
          s.trees = river > 7.0 && river < 11.0 ? 0.6 : 0.0;
          s.treeKind = 1.0;
        }
      } else {
        // Mud and reeds at the water's edge, then rough grass and willows.
        s.albedo = mix(vec3(0.16, 0.14, 0.09), vec3(0.09, 0.14, 0.05), smoothstep(0.5, 4.0, river));
        s.trees = river > 3.0 ? 0.5 : 0.0;
        s.treeKind = 1.0;
      }
    }

    // The edge of the land above the glass: a wall, a paved walk behind it, a line of trees.
    if (sill < 36.0) {
      s.top = 0.0;
      s.direct = 1.0;
      s.water = 0.0;
      s.gloss = 0.0;
      s.houseB = vec4(0.0);
      s.trees = 0.0;
      if (sill < 2.2) {
        s.albedo = vec3(0.6, 0.6, 0.58);
        s.top = 1.2;
      } else if (sill < 15.0) {
        s.albedo = vec3(0.47, 0.45, 0.41) * (0.93 + 0.1 * shellRand(ivec2(floor(p / 3.0)), 70));
      } else {
        s.albedo = vec3(0.115, 0.19, 0.06) * (0.85 + 0.3 * shellNoise(p / 9.0, 62));
        if (sill > 19.0 && sill < 26.0) {
          s.trees = 0.85;
          s.treeKind = 1.0;
          s.treeSnap = vec2(sign(p.x) * (sill - 22.5), 0.0);
        }
      }
    }

    // Round the foot of the park's hill: its planted bank comes down to a ring walk, with lawns and trees outside it.
    if (hill < 112.0) {
      s.top = 0.0;
      s.direct = 1.0;
      s.water = 0.0;
      s.gloss = 0.0;
      s.houseB = vec4(0.0);
      s.albedo = vec3(0.1, 0.17, 0.06) * (0.84 + 0.32 * shellNoise(p / 9.0, 62));
      s.trees = hill > 70.0 && hill < 84.0 ? 0.42 : hill > 94.0 ? 0.2 : 0.0;
      s.treeKind = 1.0;
      s.treeSnap = vec2(0.0);
      if (hill > 86.0 && hill < 91.5) {
        s.albedo = vec3(0.46, 0.42, 0.34) * (0.93 + 0.1 * shellNoise(p / 1.5, 65));
        s.trees = 0.0;
      }
      float foot = length(p - uShellFoot.xy);
      if (foot < uShellFoot.z) {
        s.albedo = vec3(0.5, 0.47, 0.4) * (0.92 + 0.12 * shellRand(ivec2(floor(p / 2.5)), 67));
        s.trees = 0.0;
        if (foot < 6.0) {
          s.albedo = vec3(0.03, 0.07, 0.075);
          s.water = 1.0;
        } else if (foot < 7.0) {
          s.albedo = vec3(0.56, 0.54, 0.5);
          s.top = 0.5;
        }
      }
    }

    // The landmarks. Glasshouses fill a rectangle within their ground; the rest of it stays as it was.
    vec2 fromMark = p - mk.xy;
    if (mark < 0.0 && (mk.z < 2.5 || (abs(fromMark.x) < 0.74 * mk.w && abs(fromMark.y) < 0.62 * mk.w))) {
      vec2 d = fromMark;
      s.houseB = vec4(0.0);
      s.trees = 0.0;
      s.water = 0.0;
      s.direct = 1.0;
      s.gloss = 0.0;
      s.top = 0.0;
      if (mk.z < 1.5) {
        // A stadium: a white ring of roof over the stands, the pitch open in the middle.
        float k = length(d / vec2(0.78, 1.0)) / mk.w;
        if (k < 0.5) {
          bool pitch = abs(d.x) < 34.0 && abs(d.y) < 52.5;
          s.albedo = pitch ? vec3(0.1, 0.22, 0.06) * (1.0 + 0.12 * step(0.5, fract(d.y / 11.0))) : vec3(0.36, 0.2, 0.14);
          s.albedo = mix(s.albedo, vec3(0.6), fine * step(abs(max(abs(d.x) - 34.0, abs(d.y) - 52.5)), 0.2));
        } else if (k < 0.9) {
          float rib = step(0.9, fract(atan(d.y, d.x) * 7.64));
          s.albedo = vec3(0.7, 0.71, 0.72) * (1.0 - 0.18 * rib);
          s.top = mix(14.0, 27.0, smoothstep(0.5, 0.9, k));
          s.gloss = 0.25;
        } else {
          s.albedo = vec3(0.42, 0.41, 0.39);
          s.trees = k > 0.95 ? 0.3 : 0.0;
          s.treeKind = 1.0;
        }
      } else if (mk.z < 2.5) {
        // The tower square: rings of paving, a basin in the middle, three towers.
        float ring = length(d);
        s.albedo = vec3(0.46, 0.44, 0.4) * (0.9 + 0.12 * step(0.5, fract(ring / 12.0))) * (0.95 + 0.08 * shellNoise(p / 3.0, 63));
        if (ring > mk.w - 13.0 && ring < mk.w - 5.0) {
          s.trees = 0.5;
          s.treeKind = 1.0;
        }
        if (length(d - vec2(0.0, 44.0)) < 10.0) {
          s.albedo = vec3(0.03, 0.07, 0.075);
          s.water = 1.0;
        }
        vec2 shift = mk.xy - vec2(${F(TOWER_SQUARE.x)}, ${F(TOWER_SQUARE.z)});
        for (int i = 0; i < 3; i++) {
          vec4 t = uShellTowers[i];
          vec2 r = abs(p - t.xy - shift);
          if (max(r.x, r.y) < t.z) {
            float inEdge = t.z - max(r.x, r.y);
            s.albedo = inEdge < 1.2 ? vec3(0.5, 0.52, 0.54) : vec3(0.2, 0.21, 0.23);
            s.top = t.w;
            s.water = 0.0;
            s.trees = 0.0;
            s.gloss = 0.3;
          }
        }
      } else {
        // Glasshouses: long roofs in rows, with yards between the bays.
        float bay = abs(mod(d.x + 500.0, 96.0) - 48.0);
        float row = fract(d.y / 13.0);
        if (bay < 44.0 && row > 0.1 && row < 0.9 && max(abs(d.x) - 0.74 * mk.w, abs(d.y) - 0.62 * mk.w) < -10.0) {
          s.albedo = vec3(0.4, 0.45, 0.44) * (0.9 + 0.2 * step(0.5, row));
          s.top = 3.2 + 2.4 * (1.0 - abs(row - 0.5) * 2.5);
          s.gloss = 0.35;
        } else {
          s.albedo = vec3(0.36, 0.34, 0.3);
        }
      }
    }
    return s;
  }

  // The crowns of the trees over p, from the tree table: the highest one shows.
  void shellCrowns(int strip, vec2 p, vec3 sun, inout ShellSpot s) {
    vec2 corner = vec2(-SHELL_HALF, -SHELL_LEN);
    ivec2 c0 = ivec2(floor((p - corner) / SHELL_CELL));
    float best = s.top;
    for (int k = 0; k < 9; k++) {
      {
        ivec2 c = c0 + ivec2(k % 3 - 1, k / 3 - 1);
        if (c.x < 0 || c.y < 0 || c.x >= SHELL_CELLS.x || c.y >= SHELL_CELLS.y) continue;
        vec4 v = texelFetch(tShellTrees, c + ivec2(strip * SHELL_CELLS.x, 0), 0);
        float code = floor(v.r * 255.0 + 0.5);
        if (code < 16.0) continue;
        float size = floor(code / 16.0);
        float hue = code - size * 16.0;
        float radius = 1.5 + size * 0.32;
        float tall = v.g * 32.0;
        vec2 t = corner + (vec2(c) + v.ba * 1.5 - 0.25) * SHELL_CELL;
        vec2 d = (p - t) / radius;
        float d2 = dot(d, d);
        if (d2 >= 1.0) continue;
        float lift = sqrt(1.0 - d2);
        // Half the crown's height: the crown is a ball squashed or stretched to fit its tree.
        float deep = min(0.42 * tall, 1.15 * radius);
        float top = tall - deep * (1.0 - lift);
        if (top <= best) continue;
        best = top;
        s.top = top;
        float away = distance(t, uShellStandAt.xy);
        if (uShellStand > 0.5 && strip == 0 && (away < uShellStandAt.z || (away < uShellStandAt.z * ${F(STAND.some / STAND.all)} && mod(hue, 2.0) < 0.5))) {
          // Its real crown is drawn over this ground (./far-town): here, only what it shades.
          s.canopy = 0.5;
        } else {
          vec3 n = normalize(vec3(d.x / radius, lift / deep, d.y / radius));
          vec3 leaf = mix(vec3(0.036, 0.075, 0.024), vec3(0.085, 0.125, 0.032), hue / 15.0);
          leaf *= 0.8 + 0.4 * shellNoise(p * 0.8, 71);
          s.albedo = leaf * (0.55 + 0.45 * lift);
          s.direct = clamp(dot(n, sun) / max(sun.y, 0.05), 0.0, 2.0);
          s.canopy = 1.0;
          s.gloss = 0.0;
          s.water = 0.0;
        }
      }
    }
  }
`;

const quadVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const planFragment = /* glsl */ `
  layout(location = 0) out highp vec4 shellOutA;
  layout(location = 1) out highp vec4 shellOutB;
  varying vec2 vUv;
  uniform int uShellStrip;
  // 0 paints; 1 fills the tree table; 2, 3, 4 fill the house table's three pictures.
  uniform int uShellMode;
  uniform vec4 uShellRect;
  uniform vec2 uShellJitter;
  uniform float uShellWeight;
  ${PLAN_GLSL}
  void main() {
    shellOutB = vec4(0.0);
    // One call of shellSpot for every mode: the compiler writes a function out in full wherever it is called.
    ivec2 cell = ivec2(gl_FragCoord.xy) - ivec2(uShellStrip * SHELL_CELLS.x, 0);
    int salt = uShellStrip * 101;
    vec2 at = 0.15 + 0.7 * vec2(shellRand(cell, 201 + salt), shellRand(cell, 202 + salt));
    vec2 p = uShellMode == 1 ? vec2(-SHELL_HALF, -SHELL_LEN) + (vec2(cell) + at) * SHELL_CELL : uShellRect.xy + vUv * uShellRect.zw + uShellJitter;
    ShellSpot spot = shellSpot(uShellStrip, p);
    if (uShellMode == 1) {
      // One texel, one tree cell: is there a tree in it, how big, and exactly where.
      if (spot.treeKind > 2.5) at = vec2(0.5);
      at += spot.treeSnap / SHELL_CELL;
      float h1 = shellRand(cell, 203 + salt);
      float h2 = shellRand(cell, 204 + salt);
      float kind = spot.treeKind;
      float radius = kind < 0.5 ? 1.8 + 2.0 * h1 : kind < 1.5 ? 2.6 + 2.6 * h1 : kind < 2.5 ? 3.5 + 2.6 * h1 : 2.0 + 0.6 * h1;
      float tall = kind < 0.5 ? 4.5 + 4.0 * h2 : kind < 1.5 ? 8.0 + 6.0 * h2 : kind < 2.5 ? 13.0 + 10.0 * h2 : 4.0 + 1.5 * h2;
      float size = clamp(floor((radius - 1.5) / 0.32 + 0.5), 1.0, 15.0);
      float hue = floor(shellRand(cell, 205 + salt) * 15.99);
      bool there = shellRand(cell, 206 + salt) < spot.trees;
      shellOutA = there ? vec4((size * 16.0 + hue) / 255.0, tall / 32.0, (at + 0.25) / 1.5) : vec4(0.0);
      return;
    }
    if (uShellMode >= 2) {
      vec4 o = vec4(0.0);
      vec2 q16 = floor((spot.houseA.xy - uShellRect.xy) * 16.0 + 0.5);
      if (spot.houseB.x > 0.0 && q16.x >= 0.0 && q16.y >= 0.0 && q16.x < 65536.0 && q16.y < 65536.0) {
        if (uShellMode == 2) {
          vec2 hi = floor(q16 / 256.0);
          o = vec4(hi.x, q16.x - hi.x * 256.0, hi.y, q16.y - hi.y * 256.0) / 255.0;
        } else if (uShellMode == 3) {
          o = vec4(min(floor(spot.houseA.zw * 8.0 + 0.5), 255.0), min(floor(spot.houseB.x * 4.0 + 0.5), 255.0), min(floor(spot.houseB.y * 16.0 + 0.5), 255.0)) / 255.0;
        } else {
          o = vec4(spot.houseB.z, spot.houseB.w, floor(spot.houseSeed * 255.0), 255.0) / 255.0;
        }
      }
      shellOutA = o;
      return;
    }
    shellCrowns(uShellStrip, p, shellSunAt(p.x), spot);
    shellOutA = vec4(spot.albedo, clamp(spot.direct, 0.0, 2.0) * 0.5) * uShellWeight;
    shellOutB = vec4(spot.water, spot.gloss, spot.canopy, min(spot.top / SHELL_HMAX, 1.0)) * uShellWeight;
  }
`;

// Shadows and openness to the sky, from the height picture the plan pass left behind.
const shadeFragment = /* glsl */ `
  layout(location = 0) out highp vec4 shellOutA;
  layout(location = 1) out highp vec4 shellOutB;
  varying vec2 vUv;
  uniform sampler2D tShellA0;
  uniform sampler2D tShellB0;
  // The part of the valley this picture covers (x0, z0, width, depth, m), and where that part sits in the texture (u0, v0, width, height).
  uniform vec4 uShellRect;
  uniform vec4 uShellPart;
  // Metres to a texel, across and along.
  uniform vec2 uShellTexels;
  uniform int uShellSteps;
  uniform int uShellRoundN;
  ${SHELL_SUN_GLSL}
  const float SHELL_HMAX = ${F(HEIGHT_MAX_M)};
  float shellTopAt(vec2 p) {
    vec2 uv = uShellPart.xy + (p - uShellRect.xy) / uShellRect.zw * uShellPart.zw;
    // Held half a texel inside this valley's own part of the picture.
    vec2 texel = 0.5 / vec2(textureSize(tShellB0, 0));
    return textureLod(tShellB0, clamp(uv, uShellPart.xy + texel, uShellPart.xy + uShellPart.zw - texel), 0.0).a * SHELL_HMAX;
  }
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    vec4 a = texelFetch(tShellA0, at, 0);
    vec4 b = texelFetch(tShellB0, at, 0);
    vec2 p = uShellRect.xy + vUv * uShellRect.zw;
    vec3 sun = shellSunAt(p.x);
    vec2 toSun = normalize(sun.xz);
    float climb = sun.y / length(sun.xz);
    float texel = max(uShellTexels.x, uShellTexels.y);
    // Ground under a real crown is shaded as ground; everything else at its own height.
    float under = 1.0 - clamp(abs(b.b - 0.5) * 2.0, 0.0, 1.0);
    float h0 = b.a * SHELL_HMAX * (1.0 - under) + 0.25;
    float shade = 0.0;
    float along = 1.2 * texel;
    for (int i = 0; i < uShellSteps; i++) {
      float over = shellTopAt(p + toSun * along) - (h0 + along * climb);
      shade = max(shade, clamp(over / (0.3 + 0.35 * texel + 0.02 * along), 0.0, 1.0));
      along += max(texel, 0.055 * along);
    }
    // How much of the sky the things standing round about hide.
    float hidden = 0.0;
    float r1 = max(2.5, 1.5 * texel);
    float r2 = max(7.0, 3.5 * texel);
    for (int k = 0; k < uShellRoundN; k++) {
      float a = float(k) * 0.7853982;
      vec2 round_ = vec2(cos(a), sin(a));
      hidden += clamp((shellTopAt(p + round_ * r1) - h0) / (1.3 * r1), 0.0, 1.0);
      hidden += clamp((shellTopAt(p + round_ * r2) - h0) / (1.3 * r2), 0.0, 1.0);
    }
    shellOutA = vec4(a.rgb, a.a * (1.0 - shade));
    shellOutB = vec4(b.r, b.g, clamp(b.b * 2.0 - 1.0, 0.0, 1.0), 1.0 - 0.6 * hidden / 16.0);
  }
`;

interface Sizes {
  /** One valley in the far picture, the near and the close pictures (texels). */
  far: readonly [number, number];
  near: number;
  close: number;
  /** Plan samples averaged into each texel. */
  samples: number;
}

const SIZES: Record<Quality, Sizes> = {
  high: { far: [1024, 4096], near: 4096, close: 2048, samples: 4 },
  medium: { far: [512, 2048], near: 2048, close: 1024, samples: 4 },
  low: { far: [256, 1024], near: 1024, close: 512, samples: 1 }
};

/** Where in a texel each of four samples is taken: a turned square, so edges along either axis are smoothed. */
const JITTER = [[0.125, 0.375], [-0.375, 0.125], [-0.125, -0.375], [0.375, -0.125]] as const;

export interface Painted {
  /** Colour with sunlight, and kind with openness: the far picture holds the three valleys side by side. */
  farA: THREE.Texture;
  farB: THREE.Texture;
  nearA: THREE.Texture;
  nearB: THREE.Texture;
  closeA: THREE.Texture;
  closeB: THREE.Texture;
  houses: HouseRecord[];
  trees: TreeRecord[];
  /** How long the painting held the page up (ms). */
  ms: number;
  dispose(): void;
}

// The tables read back from the card are the same every time: kept for a remount.
let records: { houses: HouseRecord[]; trees: TreeRecord[] } | null = null;

/** Does a tree at (x, z) in valley 0 with this hue stand as a real crown? The painter leaves its ground bare of a painted one. */
export function treeStands(x: number, z: number, hue: number) {
  const away = Math.hypot(x - HILL.x, z - HILL.z);
  return away < STAND.all || (away < STAND.some && hue % 2 === 0);
}

/** The house table's three pictures (RGBA bytes, texel for texel) → the houses, each once however many texels it covers. */
export function readHouses(centre: Uint8Array, size: Uint8Array, look: Uint8Array): HouseRecord[] {
  const seen = new Set<number>();
  const houses: HouseRecord[] = [];
  for (let k = 0; k < centre.length; k += 4) {
    if (look[k + 3] === 0) continue;
    const x16 = centre[k] * 256 + centre[k + 1];
    const z16 = centre[k + 2] * 256 + centre[k + 3];
    const key = x16 * 65536 + z16;
    if (seen.has(key)) continue;
    seen.add(key);
    houses.push({
      x: NEAR.x0 + x16 / 16,
      z: NEAR.z0 + z16 / 16,
      halfX: size[k] / 8,
      halfZ: size[k + 1] / 8,
      eave: size[k + 2] / 4,
      rise: size[k + 3] / 16,
      roof: look[k],
      town: look[k + 1],
      seed: look[k + 2] / 255
    });
  }
  return houses;
}

/** A piece of the tree table (RGBA bytes, `width` cells across, starting at cell (i0, j0)) → its trees. */
export function readTrees(cells: Uint8Array, width: number, i0: number, j0: number): TreeRecord[] {
  const trees: TreeRecord[] = [];
  for (let k = 0; k < cells.length; k += 4) {
    const code = cells[k];
    if (code < 16) continue;
    const n = k / 4;
    const i = i0 + (n % width);
    const j = j0 + Math.floor(n / width);
    trees.push({
      x: -STRIP_HALF_M + (i + (cells[k + 2] / 255) * 1.5 - 0.25) * TREE_CELL_M,
      z: -HALF_LENGTH_M + (j + (cells[k + 3] / 255) * 1.5 - 0.25) * TREE_CELL_M,
      radius: 1.5 + (code >> 4) * 0.32,
      height: (cells[k + 1] / 255) * 32,
      hue: code & 15
    });
  }
  return trees;
}

/**
 * Paint the valleys, with the renderer (from the module's prepare()). `sunDir`
 * is the park's sun (park frame). The plan's program is large: the first time
 * a browser meets it, Direct3D's compiler takes as long as 15 s over it, so it
 * is compiled in the background while the page goes on drawing, and only then
 * is the painting done (about 150 ms). Resolves to null if `alive()` has
 * turned false by then.
 */
export async function paintLand(gl: THREE.WebGLRenderer, quality: Quality, sunDir: THREE.Vector3, alive: () => boolean): Promise<Painted | null> {
  const sizes = SIZES[quality];
  const tables = planTables();
  const anisotropy = gl.capabilities.getMaxAnisotropy();

  const longTex = new THREE.DataTexture(tables.long, LONG_N + 1, 3, THREE.RGBAFormat, THREE.FloatType);
  longTex.minFilter = longTex.magFilter = THREE.NearestFilter;
  longTex.needsUpdate = true;

  const target = (width: number, height: number, kind: 'table' | 'work' | 'kept') => {
    const t = new THREE.WebGLRenderTarget(width, height, {
      // Two pictures each, tables too: Direct3D compiles a shader once for each number of pictures it draws into.
      count: 2,
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: kind === 'kept',
      minFilter: kind === 'table' ? THREE.NearestFilter : kind === 'kept' ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
      magFilter: kind === 'table' ? THREE.NearestFilter : THREE.LinearFilter
    });
    // The colours are kept as the eye spaces them, so the dark ones do not band; the card turns them back to light when read.
    if (kind !== 'table') t.textures[0].colorSpace = THREE.SRGBColorSpace;
    if (kind === 'kept') for (const tex of t.textures) tex.anisotropy = anisotropy;
    return t;
  };

  const shared = {
    tShellLong: { value: longTex },
    uShellTownA: { value: tables.townA },
    uShellTownB: { value: tables.townB },
    uShellTownC: { value: tables.townC },
    uShellCross: { value: tables.cross },
    uShellMarks: { value: tables.marks },
    uShellTowers: { value: TOWERS.flatMap((t) => [t.x, t.z, t.half, t.height]) },
    uShellHill: { value: new THREE.Vector4(HILL.x, HILL.z, HILL.halfX, HILL.halfZ) },
    uShellMall: { value: new THREE.Vector4(0, MALL.column, MALL.row0, MALL.row1) },
    uShellFoot: { value: new THREE.Vector3(FOOT_PLAZA.x, FOOT_PLAZA.z, FOOT_PLAZA.r) },
    uShellSunDir: { value: sunDir.clone() },
    uShellStandAt: { value: new THREE.Vector3(HILL.x, HILL.z, STAND.all) }
  };
  const plan = new THREE.ShaderMaterial({
    name: 'habitat-land-plan',
    glslVersion: THREE.GLSL3,
    vertexShader: quadVertex,
    fragmentShader: planFragment,
    uniforms: {
      ...shared,
      tShellTrees: { value: null as THREE.Texture | null },
      uShellStrip: { value: 0 },
      uShellMode: { value: 0 },
      uShellRect: { value: new THREE.Vector4() },
      uShellJitter: { value: new THREE.Vector2() },
      uShellWeight: { value: 1 },
      uShellTexel: { value: 1 },
      uShellStand: { value: 0 }
    },
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending
  });
  const shade = new THREE.ShaderMaterial({
    name: 'habitat-land-shade',
    glslVersion: THREE.GLSL3,
    vertexShader: quadVertex,
    fragmentShader: shadeFragment,
    uniforms: {
      uShellSunDir: shared.uShellSunDir,
      tShellA0: { value: null as THREE.Texture | null },
      tShellB0: { value: null as THREE.Texture | null },
      uShellRect: { value: new THREE.Vector4() },
      uShellPart: { value: new THREE.Vector4() },
      uShellTexels: { value: new THREE.Vector2() },
      uShellSteps: { value: 32 },
      uShellRoundN: { value: 8 }
    },
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending
  });

  // Both programs are made for a target like the ones they draw into, then waited for.
  const probe = target(1, 1, 'work');
  const square = new THREE.PlaneGeometry(2, 2);
  const both = new THREE.Group().add(new THREE.Mesh(square, plan), new THREE.Mesh(square, shade));
  const held = gl.getRenderTarget();
  gl.setRenderTarget(probe);
  const made = gl.compileAsync(both, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
  gl.setRenderTarget(held);
  await made;
  probe.dispose();
  square.dispose();
  if (!alive()) {
    longTex.dispose();
    plan.dispose();
    shade.dispose();
    return null;
  }

  const started = performance.now();
  const quad = new FullScreenQuad(plan);
  const was = { target: gl.getRenderTarget(), autoClear: gl.autoClear, colour: gl.getClearColor(new THREE.Color()), alpha: gl.getClearAlpha() };
  gl.autoClear = false;
  gl.setClearColor(0x000000, 0);

  const draw = (to: THREE.WebGLRenderTarget, material: THREE.ShaderMaterial, x = 0, y = 0, w = to.width, h = to.height) => {
    to.viewport.set(x, y, w, h);
    to.scissor.set(x, y, w, h);
    to.scissorTest = true;
    quad.material = material;
    gl.setRenderTarget(to);
    quad.render(gl);
  };
  const wipe = (to: THREE.WebGLRenderTarget) => {
    to.viewport.set(0, 0, to.width, to.height);
    to.scissor.set(0, 0, to.width, to.height);
    to.scissorTest = false;
    gl.setRenderTarget(to);
    gl.clear(true, false, false);
  };
  const u = plan.uniforms;
  const valley = new THREE.Vector4(-STRIP_HALF_M, -HALF_LENGTH_M, 2 * STRIP_HALF_M, 2 * HALF_LENGTH_M);

  // 1. Every tree in the three valleys.
  const treeTable = target(3 * TREE_CELLS.x, TREE_CELLS.z, 'table');
  u.uShellMode.value = 1;
  u.uShellTexel.value = 0.5;
  for (let s = 0; s < 3; s++) {
    u.uShellStrip.value = s;
    draw(treeTable, plan, s * TREE_CELLS.x, 0, TREE_CELLS.x, TREE_CELLS.z);
  }

  // 2. The houses and trees near the hill, read back to stand as real things.
  if (!records) {
    const i0 = Math.floor((NEAR.x0 + STRIP_HALF_M) / TREE_CELL_M);
    const j0 = Math.floor((NEAR.z0 + HALF_LENGTH_M) / TREE_CELL_M);
    const iw = Math.min(TREE_CELLS.x, Math.ceil((NEAR.x0 + NEAR.width + STRIP_HALF_M) / TREE_CELL_M)) - i0;
    const jh = Math.min(TREE_CELLS.z, Math.ceil((NEAR.z0 + NEAR.depth + HALF_LENGTH_M) / TREE_CELL_M)) - j0;
    const cells = new Uint8Array(iw * jh * 4);
    gl.readRenderTargetPixels(treeTable, i0, j0, iw, jh, cells);

    const hw = Math.ceil(NEAR.width / HOUSE_STEP_M);
    const hh = Math.ceil(NEAR.depth / HOUSE_STEP_M);
    const houseTable = target(hw, hh, 'table');
    u.uShellStrip.value = 0;
    u.uShellRect.value.set(NEAR.x0, NEAR.z0, hw * HOUSE_STEP_M, hh * HOUSE_STEP_M);
    u.uShellJitter.value.set(0, 0);
    const pictures = [2, 3, 4].map((mode) => {
      u.uShellMode.value = mode;
      draw(houseTable, plan);
      const bytes = new Uint8Array(hw * hh * 4);
      gl.readRenderTargetPixels(houseTable, 0, 0, hw, hh, bytes);
      return bytes;
    });
    houseTable.dispose();
    records = { houses: readHouses(pictures[0], pictures[1], pictures[2]), trees: readTrees(cells, iw, i0, j0) };
  }

  // 3. The pictures: the plan, several samples to a texel, then the shadows over it.
  u.uShellMode.value = 0;
  u.tShellTrees.value = treeTable.texture;
  plan.blending = THREE.CustomBlending;
  plan.blendEquation = THREE.AddEquation;
  plan.blendSrc = plan.blendSrcAlpha = THREE.OneFactor;
  plan.blendDst = plan.blendDstAlpha = THREE.OneFactor;
  u.uShellWeight.value = 1 / sizes.samples;

  const paint = (width: number, height: number, parts: { strip: number; rect: THREE.Vector4; x: number; w: number }[], stand: boolean, steps: number) => {
    const work = target(width, height, 'work');
    const kept = target(width, height, 'kept');
    wipe(work);
    u.uShellStand.value = stand ? 1 : 0;
    for (const part of parts) {
      const texelX = part.rect.z / part.w;
      const texelZ = part.rect.w / height;
      u.uShellStrip.value = part.strip;
      u.uShellRect.value.copy(part.rect);
      u.uShellTexel.value = Math.max(texelX, texelZ);
      for (let k = 0; k < sizes.samples; k++) {
        const j = sizes.samples > 1 ? JITTER[k] : [0, 0];
        u.uShellJitter.value.set(j[0] * texelX, j[1] * texelZ);
        draw(work, plan, part.x, 0, part.w, height);
      }
    }
    shade.uniforms.tShellA0.value = work.textures[0];
    shade.uniforms.tShellB0.value = work.textures[1];
    shade.uniforms.uShellSteps.value = steps;
    for (const part of parts) {
      shade.uniforms.uShellRect.value.copy(part.rect);
      shade.uniforms.uShellPart.value.set(part.x / width, 0, part.w / width, 1);
      shade.uniforms.uShellTexels.value.set(part.rect.z / part.w, part.rect.w / height);
      draw(kept, shade, part.x, 0, part.w, height);
    }
    work.dispose();
    return kept;
  };

  const [fw, fh] = sizes.far;
  const far = paint(3 * fw, fh, [0, 1, 2].map((strip) => ({ strip, rect: valley, x: strip * fw, w: fw })), false, 26);
  const near = paint(sizes.near, sizes.near, [{ strip: 0, rect: new THREE.Vector4(NEAR.x0, NEAR.z0, NEAR.width, NEAR.depth), x: 0, w: sizes.near }], true, 64);
  const close = paint(sizes.close, sizes.close, [{ strip: 0, rect: new THREE.Vector4(CLOSE.x0, CLOSE.z0, CLOSE.width, CLOSE.depth), x: 0, w: sizes.close }], true, 72);

  gl.setRenderTarget(was.target);
  gl.autoClear = was.autoClear;
  gl.setClearColor(was.colour, was.alpha);
  treeTable.dispose();
  longTex.dispose();
  plan.dispose();
  shade.dispose();
  quad.dispose();

  return {
    farA: far.textures[0],
    farB: far.textures[1],
    nearA: near.textures[0],
    nearB: near.textures[1],
    closeA: close.textures[0],
    closeB: close.textures[1],
    houses: records.houses,
    trees: records.trees,
    ms: performance.now() - started,
    dispose() {
      far.dispose();
      near.dispose();
      close.dispose();
    }
  };
}
