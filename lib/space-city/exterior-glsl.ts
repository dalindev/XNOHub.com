import { STRIP_ARC, landCentre } from './config';
import { FLOOR_R, PARK_ANCHOR } from './habitat/frame';
import {
  COLLAR_R,
  DOME_RADIUS_M,
  DOME_SAG_M,
  GLASS_R,
  HALF_L,
  HULL_R,
  LAKES,
  MIRROR_REFLECTANCE,
  MULLION_PITCH_M,
  PETALS,
  RING_PITCH_M,
  RIVERS,
  TOWNS,
  riverAt
} from './exterior-plan';

// The shaders of the city's outside. They work in the frame of the thing they
// draw, in metres (the hull's own, turning with it, or the despun hub's), and
// write scene-linear light for three's tone mapping, as its own materials do.
// The main scene has no shadow maps and no environment map, so the light is
// worked out here: the Sun along −Z, kept off whatever the hull or a mirror
// stands in front of; the three mirrors' beams, each a slab of sunlight; the
// Earth's glow; and, through the windows, the valleys under their own suns.

const f = (n: number) => {
  const s = n.toPrecision(9);
  return s.includes('.') || s.includes('e') ? s : `${s}.0`;
};
const v3 = (x: number, y: number, z: number) => `vec3(${f(x)}, ${f(y)}, ${f(z)})`;
const vecs = (list: { x: number; y: number; z: number }[]) => list.map((p) => v3(p.x, p.y, p.z)).join(', ');

/** The Sun's irradiance in three's units: the main scene's sunlight (a white directional light of 2). */
export const EXT_SUN = 2;
/** The main scene's ambient light (0.1, white): the city's shade sits in key with everything else drawn there. */
const EXT_AMBIENT = 0.1;
/** Glass panes: two faces and a little absorption (fraction let through). */
const GLASS_T = 0.88;

const towns = TOWNS.map((t) => `vec4(${f(t.s)}, ${f(t.z)}, ${f(t.r)}, ${f((t.s * 0.013 + t.z * 0.0071) % 97)})`).join(', ');
const lakes = LAKES.map((l) => `vec4(${f(l.z)}, ${f(l.halfS)}, ${f(l.halfZ)}, ${f(riverAt(l.valley, l.z))})`).join(', ');
const riverA = RIVERS.map((r) => `vec4(${f(r.amp1)}, ${f((2 * Math.PI) / r.wave1)}, ${f(r.phase1)}, ${f(r.amp2)})`).join(', ');
const riverB = RIVERS.map((r) => `vec4(${f((2 * Math.PI) / r.wave2)}, ${f(r.phase2)}, ${f(r.phaseW)}, 0.0)`).join(', ');

/** Uniforms, constants, noise, filtered patterns and the light. Petal light is left out with EXT_NO_PETALS (the despun hub, in the hull's shadow and out of every beam). */
export const EXT_COMMON = /* glsl */ `
#define EXT_PI 3.14159265
#define EXT_TAU 6.28318531
#define EXT_HULL_R ${f(HULL_R)}
#define EXT_FLOOR_R ${f(FLOOR_R)}
#define EXT_GLASS_R ${f(GLASS_R)}
#define EXT_HALF_L ${f(HALF_L)}
#define EXT_STRIP ${f(STRIP_ARC)}
#define EXT_COLLAR_R ${f(COLLAR_R)}
#define EXT_DOME_RC ${f(DOME_RADIUS_M)}
#define EXT_DOME_SAG ${f(DOME_SAG_M)}
#define EXT_MULLION ${f(MULLION_PITCH_M)}
#define EXT_RING_PITCH ${f(RING_PITCH_M)}
#define EXT_SUN ${f(EXT_SUN)}
#define EXT_AMBIENT ${f(EXT_AMBIENT)}
#define EXT_REFLECTANCE ${f(MIRROR_REFLECTANCE)}
#define EXT_GLASS_T ${f(GLASS_T)}
#define EXT_PETAL_LEN ${f(PETALS[0].length)}
#define EXT_PETAL_W ${f(PETALS[0].width)}

uniform vec3 uExtCam;
uniform vec3 uExtEarthKm;
uniform vec3 uExtEarthDir;
uniform mat3 uExtToWorld;
uniform vec3 uExtSunWorld;
uniform vec3 uExtEarthLight;
uniform float uExtPixel;
uniform float uExtTime;

const vec3 EXT_PETAL_H[3] = vec3[3](${vecs(PETALS.map((p) => p.hinge))});
const vec3 EXT_PETAL_N[3] = vec3[3](${vecs(PETALS.map((p) => p.normal))});
const vec3 EXT_PETAL_D[3] = vec3[3](${vecs(PETALS.map((p) => p.light))});
const vec3 EXT_PETAL_U[3] = vec3[3](${vecs(PETALS.map((p) => p.along))});
const vec3 EXT_PETAL_V[3] = vec3[3](${vecs(PETALS.map((p) => p.across))});

float extHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float extHash3(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float extNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 q = fract(p);
  vec2 u = q * q * (3.0 - 2.0 * q);
  return mix(mix(extHash(i), extHash(i + vec2(1.0, 0.0)), u.x), mix(extHash(i + vec2(0.0, 1.0)), extHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float extNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 q = fract(p);
  vec3 u = q * q * (3.0 - 2.0 * q);
  float a = mix(extHash3(i), extHash3(i + vec3(1.0, 0.0, 0.0)), u.x);
  float b = mix(extHash3(i + vec3(0.0, 1.0, 0.0)), extHash3(i + vec3(1.0, 1.0, 0.0)), u.x);
  float c = mix(extHash3(i + vec3(0.0, 0.0, 1.0)), extHash3(i + vec3(1.0, 0.0, 1.0)), u.x);
  float d = mix(extHash3(i + vec3(0.0, 1.0, 1.0)), extHash3(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}

float extFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * extNoise(p);
    p = p * 2.03 + 17.1;
    a *= 0.5;
  }
  return s / 0.9375;
}

float extFbm3(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * extNoise3(p);
    p = p * 2.07 + 11.3;
    a *= 0.5;
  }
  return s / 0.96875;
}

float extAngle(vec2 xy) {
  float a = atan(xy.x, -xy.y);
  return a < 0.0 ? a + EXT_TAU : a;
}

// Stripes \`w\` wide every \`pitch\`, centred on its multiples, averaged over a footprint \`fp\` (all metres): what share of it they cover.
float extPulseInt(float y, float pitch, float w) {
  float c = floor(y / pitch);
  return c * w + min(y - c * pitch, w);
}
float extPulse(float x, float pitch, float w, float fp) {
  float y = x + 0.5 * w;
  fp = max(fp, 0.05);
  return clamp((extPulseInt(y + 0.5 * fp, pitch, w) - extPulseInt(y - 0.5 * fp, pitch, w)) / fp, 0.0, 1.0);
}

// The sunward face of the hull at r metres from the axis: the dome, then the collar round its rim.
float extSunwardZ(float r) {
  return r <= EXT_HULL_R ? -EXT_HALF_L - (sqrt(EXT_DOME_RC * EXT_DOME_RC - r * r) - (EXT_DOME_RC - EXT_DOME_SAG)) : -EXT_HALF_L - 60.0;
}

// Sunlight reaching p: the Sun is exactly along −Z, so the hull's shadow is its outline drawn back along +Z; the mirrors shade what is behind them.
float extSunSeen(vec3 p) {
  float r = length(p.xy);
  if (r < EXT_COLLAR_R && p.z > extSunwardZ(r) + 2.0) return 0.0;
#ifndef EXT_NO_PETALS
  for (int k = 0; k < 3; k++) {
    vec3 n = EXT_PETAL_N[k];
    float t = dot(n, EXT_PETAL_H[k] - p) / -n.z;
    if (t > 3.0) {
      vec3 x = p - vec3(0.0, 0.0, t) - EXT_PETAL_H[k];
      float u = dot(x, EXT_PETAL_U[k]);
      if (u > 0.0 && u < EXT_PETAL_LEN && abs(dot(x, EXT_PETAL_V[k])) < 0.5 * EXT_PETAL_W) return 0.0;
    }
  }
#endif
  return 1.0;
}

#ifndef EXT_NO_PETALS
// Light off mirror k reaching p: on the film's lit side, inside its outline, and not through the hull.
float extBeamSeen(vec3 p, int k) {
  vec3 n = EXT_PETAL_N[k];
  vec3 d = EXT_PETAL_D[k];
  float t = dot(n, p - EXT_PETAL_H[k]) / dot(n, d);
  // Not the film itself: its own light leaves it.
  if (t <= 2.0) return 0.0;
  vec3 x = p - t * d - EXT_PETAL_H[k];
  if (dot(x, EXT_PETAL_U[k]) < 0.0 || dot(x, EXT_PETAL_U[k]) > EXT_PETAL_LEN || abs(dot(x, EXT_PETAL_V[k])) > 0.5 * EXT_PETAL_W) return 0.0;
  vec2 o = p.xy;
  vec2 w = -d.xy;
  float a = dot(w, w);
  float b = dot(o, w);
  float c = dot(o, o) - (EXT_HULL_R - 1.0) * (EXT_HULL_R - 1.0);
  float disc = b * b - a * c;
  if (disc > 0.0) {
    float t1 = (-b - sqrt(disc)) / a;
    if (t1 > 0.0 && t1 < t && abs(p.z - d.z * t1) < EXT_HALF_L) return 0.0;
  }
  return 1.0;
}
#endif

// The Earth's glow on a face: it fills a third of the sky below the city, so even a face turned side-on gets some.
vec3 extEarthLit(vec3 n) {
  return uExtEarthLight * clamp(0.62 * dot(n, uExtEarthDir) + 0.38, 0.0, 1.0);
}

float extSpecular(vec3 n, vec3 v, vec3 l, float gloss) {
  vec3 h = normalize(v + l);
  return (gloss + 8.0) / (8.0 * EXT_PI) * pow(max(dot(n, h), 0.0), gloss);
}

// A surface at p (metres, this frame), facing n, seen from direction v (towards the eye): radiance.
vec3 extShade(vec3 p, vec3 n, vec3 v, vec3 albedo, float spec, float gloss) {
  vec3 e = extEarthLit(n) + vec3(EXT_AMBIENT);
  vec3 s = vec3(0.0);
  float nl = -n.z;
  if (nl > 0.0) {
    float seen = extSunSeen(p) * nl * EXT_SUN;
    e += vec3(seen);
    s += vec3(seen * spec * extSpecular(n, v, vec3(0.0, 0.0, -1.0), gloss));
  }
#ifndef EXT_NO_PETALS
  for (int k = 0; k < 3; k++) {
    vec3 l = -EXT_PETAL_D[k];
    float bl = dot(n, l);
    if (bl > 0.0) {
      float seen = extBeamSeen(p, k) * bl * EXT_SUN * EXT_REFLECTANCE;
      e += vec3(seen);
      s += vec3(seen * spec * extSpecular(n, v, l, gloss));
    }
  }
#endif
  return albedo * e / EXT_PI + s;
}

// The Earth (6,371 km, at the scene's centre) along a ray from p: its light, and in .a whether the ray met it.
vec4 extEarth(vec3 p, vec3 dir) {
  vec3 o = p * 0.001 - uExtEarthKm;
  float b = dot(o, dir);
  float oo = dot(o, o);
  float c = oo - 6371.0 * 6371.0;
  float disc = b * b - c;
  if (b > 0.0) return vec4(0.0);
  // The air's glow round the disc: the ray's closest approach, km above the ground.
  float above = sqrt(max(oo - b * b, 0.0)) - 6371.0;
  vec3 glow = vec3(0.0);
  if (above > 0.0 && above < 120.0) {
    vec3 nw = uExtToWorld * normalize(o - dir * b);
    float lit = smoothstep(-0.25, 0.3, dot(nw, uExtSunWorld));
    glow = vec3(0.05, 0.11, 0.30) * exp(-above / 9.0) * lit;
  }
  if (disc < 0.0) return vec4(glow, 0.0);
  float t = -b - sqrt(disc);
  vec3 n = normalize(o + dir * t);
  vec3 nw = uExtToWorld * n;
  float mu = dot(nw, uExtSunWorld);
  float land = smoothstep(0.53, 0.57, extFbm3(nw * 2.3 + 4.0));
  float cloud = smoothstep(0.5, 0.78, extFbm3(nw * vec3(9.0, 14.0, 9.0) + 1.7));
  vec3 alb = mix(vec3(0.018, 0.035, 0.075), vec3(0.10, 0.11, 0.06), land);
  alb = mix(alb, vec3(0.62, 0.64, 0.66), cloud * 0.9);
  alb = mix(alb, vec3(0.70, 0.74, 0.78), smoothstep(0.88, 0.93, abs(nw.y)));
  vec3 col = alb * EXT_SUN * max(mu, 0.0) / EXT_PI;
  // Blue air over the day side, thicker towards the limb.
  float view = clamp(dot(n, -dir), 0.0, 1.0);
  col += vec3(0.020, 0.045, 0.110) * smoothstep(-0.15, 0.25, mu) * (0.35 + 0.65 * pow(1.0 - view, 3.0));
  return vec4(col + glow, 1.0);
}
`;

const park = PARK_ANCHOR;

/** The inside, seen through the windows: the valleys, the air, the end caps. Needs EXT_COMMON. */
export const EXT_INSIDE = /* glsl */ `
#define EXT_IN_SUN ${f(EXT_SUN * MIRROR_REFLECTANCE * GLASS_T)}
const vec3 EXT_IN_SKY = vec3(0.11, 0.13, 0.17) * EXT_IN_SUN;
// Land is coloured as the satellite pictures the scene's Earth is drawn from, so the valleys sit in key with the Earth below.
#define EXT_LAND_GAIN 1.5
#define EXT_CLOUD_R ${f(FLOOR_R - 1100)}
const vec4 EXT_TOWNS[12] = vec4[12](${towns});
const vec4 EXT_LAKES[6] = vec4[6](${lakes});
const vec4 EXT_RIVER_A[3] = vec4[3](${riverA});
const vec4 EXT_RIVER_B[3] = vec4[3](${riverB});
const vec3 EXT_CROP_MEAN = vec3(0.098, 0.118, 0.038);

float extRiverS(int k, float z) {
  vec4 a = EXT_RIVER_A[k];
  return a.x * sin(z * a.y + a.z) + a.w * sin(z * EXT_RIVER_B[k].x + EXT_RIVER_B[k].y);
}

float extRiverHalf(int k, float z) {
  return 32.0 + 12.0 * sin(z * ${f((2 * Math.PI) / 4100)} + EXT_RIVER_B[k].z);
}

vec3 extCrop(float h) {
  if (h < 0.22) return vec3(0.055, 0.095, 0.028);
  if (h < 0.40) return vec3(0.080, 0.120, 0.035);
  if (h < 0.55) return vec3(0.070, 0.130, 0.025);
  if (h < 0.70) return vec3(0.200, 0.165, 0.072);
  if (h < 0.82) return vec3(0.085, 0.062, 0.042);
  if (h < 0.93) return vec3(0.050, 0.075, 0.030);
  return vec3(0.290, 0.250, 0.040);
}

// What covers valley k at q (metres across from its centre line, metres along the hull), averaged over a footprint fp (m).
vec3 extLandAlbedo(int k, vec2 q, float fp, out float water) {
  float fk = float(k);
  float detail = 1.0 - smoothstep(70.0, 280.0, fp);
  float fine = 1.0 - smoothstep(8.0, 50.0, fp);

  // Fields, 130 to 310 m: blocks of 400 by 620 m cut into two or three across and two to four along.
  vec2 blk = vec2(400.0, 620.0);
  vec2 bq = q / blk;
  vec2 bi = floor(bq);
  float hb = extHash(bi + fk * 17.0);
  vec2 n = vec2(hb < 0.4 ? 2.0 : 3.0, 2.0 + floor(extHash(bi.yx + fk * 29.0 + 3.0) * 2.99));
  vec2 fq = fract(bq) * n;
  vec2 fi = floor(fq);
  vec3 crop = extCrop(extHash(bi * 5.0 + fi + fk * 41.0)) * (0.85 + 0.3 * extHash(bi * 3.0 + fi + 7.0));
  crop *= 1.0 + 0.12 * fine * (extNoise(q / 9.0) - 0.5);
  vec2 cell = blk / n;
  vec2 inF = fract(fq) * cell;
  vec2 e = min(inF, cell - inF);
  float hedge = max(1.0 - smoothstep(1.5, 1.5 + fp, e.x), 1.0 - smoothstep(1.5, 1.5 + fp, e.y));
  vec3 region = EXT_CROP_MEAN * (0.8 + 0.4 * extNoise(q / 1800.0 + fk * 7.0));
  vec3 alb = mix(region * 0.93, mix(crop, vec3(0.03, 0.05, 0.02), hedge * 0.75), detail);

  // Woods: up the valley's sides and along the river.
  float rs = extRiverS(k, q.y);
  float fn = extFbm(q / 1400.0 + fk * 13.0);
  fn += 0.24 * smoothstep(1250.0, 2000.0, abs(q.x));
  fn += 0.2 * (1.0 - smoothstep(50.0, 170.0, abs(q.x - rs)));
  float fe = 0.015 + fp / 3000.0;
  float forest = smoothstep(0.63 - fe, 0.63 + fe, fn);
  vec3 woods = vec3(0.026, 0.050, 0.021) * (0.85 + 0.3 * fine * extNoise(q / 14.0));
  alb = mix(alb, woods, forest);

  // Towns: streets every 90 by 70 m, roofs of slate, tile and white render, here and there a square of green.
  for (int i = 0; i < 4; i++) {
    vec4 t = EXT_TOWNS[k * 4 + i];
    if (t.z <= 0.0) continue;
    float r = length(q - t.xy) / t.z;
    if (r > 1.4) continue;
    float edge = 0.06 + fp / t.z;
    float m = 1.0 - smoothstep(0.78 - edge, 1.0 + 0.5 * edge, r + 0.2 * (extNoise(q / 110.0 + t.w) - 0.5));
    vec2 g = q / vec2(90.0, 70.0) + t.w;
    vec2 gi = floor(g);
    float hr = extHash(gi + t.w);
    vec2 gf = fract(g) * vec2(90.0, 70.0);
    vec2 ge = min(gf, vec2(90.0, 70.0) - gf);
    float street = max(1.0 - smoothstep(5.0, 5.0 + fp, ge.x), 1.0 - smoothstep(5.0, 5.0 + fp, ge.y));
    vec3 roofs = hr < 0.12 ? vec3(0.05, 0.09, 0.035) : hr < 0.5 ? vec3(0.30, 0.29, 0.27) : hr < 0.8 ? vec3(0.27, 0.13, 0.085) : vec3(0.48, 0.47, 0.45);
    vec3 town = mix(vec3(0.21, 0.19, 0.17), mix(roofs, vec3(0.12), street * 0.8), 1.0 - smoothstep(30.0, 140.0, fp));
    alb = mix(alb, town, m);
  }

  // The park on its hilltop: lawn, the rock behind it.
  if (k == 0) {
    vec2 d = (q - vec2(${f(park.sM)}, ${f(park.zM + 95)})) / vec2(120.0, 108.0);
    float pm = 1.0 - smoothstep(0.9, 1.0 + fp / 110.0, length(d));
    alb = mix(alb, vec3(0.085, 0.14, 0.04), pm);
    float rock = 1.0 - smoothstep(0.8, 1.0 + fp / 45.0, length((q - vec2(${f(park.sM + 14)}, ${f(park.zM + 156)})) / vec2(48.0, 36.0)));
    alb = mix(alb, vec3(0.24, 0.23, 0.21), rock);
  }

  // Water: the river, its lakes, and the park's pond.
  float wd = extRiverHalf(k, q.y) - abs(q.x - rs);
  for (int i = 0; i < 2; i++) {
    vec4 l = EXT_LAKES[k * 2 + i];
    vec2 d = vec2((q.x - l.w) / l.y, (q.y - l.x) / l.z);
    wd = max(wd, (1.0 - length(d)) * min(l.y, l.z) + 40.0 * (extNoise(q / 95.0 + float(i) * 3.0) - 0.5));
  }
  if (k == 0) wd = max(wd, (1.0 - length((q - vec2(${f(park.sM - 6)}, ${f(park.zM + 84)})) / vec2(46.0, 27.0))) * 27.0);
  water = clamp(wd / max(fp, 1.0) + 0.5, 0.0, 1.0);
  return alb * EXT_LAND_GAIN;
}

// Fair-weather cumulus 1.1 km above the floors, over a fifth of the sky, drifting at 3 m/s: their cover at x on their shell.
float extCloud(vec3 x, float fp) {
  vec3 q = vec3(x.xy, x.z + uExtTime * 3.0) / 650.0;
  float n = extFbm3(q) + 0.12 * (extNoise3(q * 0.21 + 7.0) - 0.5);
  float soft = 0.05 + fp / 1800.0;
  return smoothstep(0.64 - soft, 0.64 + soft, n);
}

// Valley k's floor at point x (this frame), q its place on the valley: lit by its own sun and by the rest of the cylinder.
vec3 extLandLit(int k, vec3 x, vec2 q, vec3 dir, float fp) {
  float water = 0.0;
  vec3 alb = extLandAlbedo(k, q, fp, water);
  vec3 n = vec3(-x.xy / EXT_FLOOR_R, 0.0);
  vec3 l = -EXT_PETAL_D[k];
  vec3 e = EXT_IN_SUN * max(dot(n, l), 0.0) + EXT_IN_SKY;
  vec3 land = alb * e / EXT_PI;
  if (water <= 0.0) return land;
  float cosV = clamp(-dot(n, dir), 0.0, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  float g = max(dot(reflect(dir, n), l), 0.0);
  vec3 wet = vec3(0.006, 0.010, 0.012) * e / EXT_PI + fres * vec3(0.03, 0.045, 0.07);
  wet += EXT_IN_SUN * fres * (pow(g, 700.0) * 3.0 * (1.0 - smoothstep(4.0, 30.0, fp)) + pow(g, 40.0) * 0.05);
  return mix(land, wet, water);
}

// The end caps' insides: terraces rising in rings to the hub. The +Z one takes the mirrors' light square on; the far one only the sky's.
vec3 extCapLit(vec3 x, bool sunlit, float fp) {
  float r = length(x.xy);
  float band = extPulse(r, 160.0, 48.0, fp);
  vec3 alb = mix(vec3(0.07, 0.10, 0.04), vec3(0.22, 0.21, 0.19), band);
  alb *= 0.85 + 0.3 * extNoise(vec2(r / 300.0, extAngle(x.xy) * 6.0));
  vec3 e = EXT_IN_SKY + (sunlit ? vec3(EXT_IN_SUN * 0.8 * 0.843) : vec3(0.0));
  return alb * e / EXT_PI;
}

// Sunlit air along a ray of \`len\` metres inside: what it adds, and in \`trans\` what it lets through. Sea-level air, a little haze; each beam lights a share of it.
vec3 extAir(vec3 dir, float len, out vec3 trans) {
  vec3 beta = vec3(5.8e-6, 13.5e-6, 33.1e-6);
  float mie = 6.0e-6;
  trans = exp(-(beta + mie) * len);
  vec3 sc = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    float mu = dot(EXT_PETAL_D[k], -dir);
    float pr = 0.0597 * (1.0 + mu * mu);
    float pm = 0.0796 * 0.51 / pow(1.49 - 1.4 * mu, 1.5);
    sc += (beta * pr + mie * pm) / (beta + mie);
  }
  return EXT_IN_SUN * sc * 0.4 * (1.0 - trans);
}

// The share of rays at this slant that pass a window's frame: mullions every 99.7 m (3 m wide, 40 m deep), transoms every 400 m (10 m, 40 m deep) and every 50 m (2 m, 12 m deep).
float extFrameOpen(vec3 dir, vec3 radial) {
  float cosI = max(abs(dot(dir, radial)), 1e-3);
  vec3 tangent = vec3(-radial.y, radial.x, 0.0);
  float slantS = abs(dot(dir, tangent)) / cosI;
  float slantZ = abs(dir.z) / cosI;
  float m = clamp((3.0 + 40.0 * slantS) / EXT_MULLION, 0.0, 1.0);
  float t1 = clamp((10.0 + 40.0 * slantZ) / EXT_RING_PITCH, 0.0, 1.0);
  float t2 = clamp((1.0 + 6.0 * slantZ) / 50.0, 0.0, 1.0);
  return (1.0 - m) * (1.0 - t1) * (1.0 - t2);
}

// What is seen past the glass at g (on the inner face) along dir, d0 metres from the eye: light (premultiplied) and how opaque it is.
// Another window on the far side shows space: the scene behind shows through, dimmed by the air and that window's frame.
vec4 extThrough(vec3 g, vec3 dir, float d0) {
  vec2 o = g.xy;
  vec2 w = dir.xy;
  float a = dot(w, w);
  float tHit = a > 1e-8 ? max(-2.0 * dot(o, w) / a, 0.0) : 1e9;
  int part = 0;
  if (abs(g.z + dir.z * tHit) > EXT_HALF_L) {
    tHit = (sign(dir.z) * EXT_HALF_L - g.z) / dir.z;
    part = dir.z > 0.0 ? 2 : 3;
  }
  vec3 x = g + dir * tHit;
  vec3 trans = vec3(1.0);
  vec3 air = extAir(dir, tHit, trans);
  float fp = (d0 + tHit) * uExtPixel;
  vec4 seen;
  vec3 n = vec3(-x.xy / EXT_FLOOR_R, 0.0);
  float cosI = max(dot(n, -dir), 0.03);
  float ang = extAngle(x.xy);
  float sector = mod(floor((ang + 0.5 * EXT_STRIP) / EXT_STRIP), 6.0);
  if (part > 0) {
    seen = vec4(extCapLit(x, part == 2, fp / max(abs(dir.z), 0.05)) * trans + air, 1.0);
  } else if (mod(sector, 2.0) < 0.5) {
    int k = int(sector * 0.5 + 0.1);
    float rel = ang - float(k) * ${f(landCentre(1))};
    rel = rel > EXT_PI ? rel - EXT_TAU : rel;
    seen = vec4(extLandLit(k, x, vec2(rel * EXT_FLOOR_R, x.z), dir, fp / cosI) * trans + air, 1.0);
  } else {
    float open = extFrameOpen(dir, -n);
    float through = open * EXT_GLASS_T * dot(trans, vec3(0.3333));
    seen = vec4(air + (1.0 - open) * vec3(0.45) * EXT_IN_SKY / EXT_PI, 1.0 - through);
  }
  // Clouds: where the ray crosses their shell, the far crossing first, then the near.
  float b = dot(o, w);
  float c = dot(o, o) - EXT_CLOUD_R * EXT_CLOUD_R;
  float disc = b * b - a * c;
  if (a > 1e-8 && disc > 0.0 && b < 0.0) {
    float root = sqrt(disc);
    vec3 cloudLit = vec3(0.72) * (EXT_IN_SUN * 0.7 + EXT_IN_SKY) / EXT_PI;
    for (int i = 0; i < 2; i++) {
      float t = (-b + (i == 0 ? root : -root)) / a;
      if (t > tHit) continue;
      vec3 y = g + dir * t;
      if (abs(y.z) > EXT_HALF_L) continue;
      float cover = extCloud(y, (d0 + t) * uExtPixel / max(abs(dot(normalize(y.xy), dir.xy)), 0.1));
      vec3 haze = exp(-vec3(1.2e-5, 2.0e-5, 3.9e-5) * t);
      seen = vec4(mix(seen.rgb, cloudLit * mix(0.75, 1.0, cover) * haze + air * (1.0 - haze), cover), mix(seen.a, 1.0, cover));
    }
  }
  return seen;
}

// The hull as a mirror sees it: windows onto the valleys, plating, the sunward dome. Black where the ray misses.
vec3 extHullSeen(vec3 p, vec3 dir, float d0) {
  vec2 o = p.xy;
  vec2 w = dir.xy;
  float a = dot(w, w);
  float b = dot(o, w);
  float c = dot(o, o) - EXT_HULL_R * EXT_HULL_R;
  float disc = b * b - a * c;
  if (a > 1e-8 && disc > 0.0 && b < 0.0) {
    float t = (-b - sqrt(disc)) / a;
    vec3 h = p + dir * t;
    if (abs(h.z) < EXT_HALF_L) {
      vec3 n = vec3(h.xy / EXT_HULL_R, 0.0);
      float sector = mod(floor((extAngle(h.xy) + 0.5 * EXT_STRIP) / EXT_STRIP), 6.0);
      if (mod(sector, 2.0) > 0.5) {
        float cg = dot(h.xy, w);
        float tg = (-cg - sqrt(max(cg * cg - a * (dot(h.xy, h.xy) - EXT_GLASS_R * EXT_GLASS_R), 0.0))) / a;
        vec4 th = extThrough(h + dir * tg, dir, d0 + t);
        float open = extFrameOpen(dir, n);
        return mix(extShade(h, n, -dir, vec3(0.55), 0.1, 20.0), th.rgb * EXT_GLASS_T, open);
      }
      return extShade(h, n, -dir, vec3(0.5), 0.08, 30.0);
    }
  }
  if (dir.z < 0.0 && p.z > -EXT_HALF_L) {
    float t = (-EXT_HALF_L - 350.0 - p.z) / dir.z;
    vec3 h = p + dir * t;
    if (dot(h.xy, h.xy) < EXT_HULL_R * EXT_HULL_R) return extShade(h, vec3(0.0, 0.0, -1.0), -dir, vec3(0.03, 0.035, 0.07), 0.3, 60.0);
  }
  return vec3(0.0);
}
`;

/** Shaders for solid structure: plating, ring frames, girders, domes, the hub. Per vertex: albedo, and in `surface` (specular, pattern). */
export const STRUCTURE_VERTEX = /* glsl */ `
attribute vec3 albedo;
attribute vec2 surface;
varying vec3 vLocal;
varying vec3 vNormalL;
varying vec3 vAlbedo;
varying vec2 vSurface;
void main() {
  vLocal = position;
  vNormalL = normal;
  vAlbedo = albedo;
  vSurface = surface;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const STRUCTURE_FRAGMENT = /* glsl */ `
${EXT_COMMON}
varying vec3 vLocal;
varying vec3 vNormalL;
varying vec3 vAlbedo;
varying vec2 vSurface;
void main() {
  vec3 toEye = uExtCam - vLocal;
  float dist = length(toEye);
  vec3 v = toEye / dist;
  vec3 n = normalize(vNormalL);
  if (!gl_FrontFacing) n = -n;
  vec3 alb = vAlbedo;
  float spec = vSurface.x;
  float gloss = 30.0;
  int pattern = int(vSurface.y + 0.5);
  if (pattern == 1) {
    // Hull plating over the land: plates 25 m round by 50 m along in panels of 100 by 200 m, each panel its own shade.
    float a = extAngle(vLocal.xy);
    float rel = a - ${f(landCentre(1))} * floor(a / ${f(landCentre(1))} + 0.5);
    vec2 q = vec2(rel * EXT_HULL_R, vLocal.z);
    vec2 fw = max(fwidth(q), vec2(0.05));
    float far = smoothstep(40.0, 160.0, max(fw.x, fw.y));
    vec2 panel = floor(q / vec2(100.0, 200.0));
    float tone = (extHash(panel) - 0.5) * 0.16 * (1.0 - far);
    float hatch = step(0.98, extHash(panel + 13.7)) * (1.0 - far) * 0.45;
    float seam = max(extPulse(q.x, 25.0, 0.8, fw.x), extPulse(q.y, 50.0, 0.8, fw.y));
    float joint = max(extPulse(q.x, 100.0, 2.5, fw.x), extPulse(q.y, 200.0, 2.5, fw.y));
    alb *= (1.0 + tone - 0.35 * hatch) * (1.0 - 0.3 * seam - 0.35 * joint);
    spec *= 1.0 - 0.5 * joint;
  } else if (pattern == 2) {
    // The sunward dome: solar cells under glass in rings 200 m deep, each ring cut into a whole number of
    // panels about 120 m round (so the joints run straight out from the centre), walkways between, and a
    // spoke of structure every 30°. Footprints come from the surface itself: an arc's own derivative
    // jumps where the angle wraps and grows with the angle times the step in radius.
    float r = length(vLocal.xy);
    float a = extAngle(vLocal.xy);
    float fwr = max(fwidth(r), 0.05);
    float fwa = max(length(fwidth(vLocal.xy)), 0.05);
    float ring = floor(r / 200.0);
    float pitch = EXT_TAU / max(floor(EXT_TAU * (ring + 0.5) * 200.0 / 120.0 + 0.5), 6.0);
    float arc = a * r;
    float walk = max(extPulse(r, 200.0, 8.0, fwr), extPulse(arc, pitch * r, 4.0, fwa));
    float spoke = extPulse(arc, ${f(Math.PI / 6)} * r, 36.0, fwa);
    float grid = max(extPulse(r, 20.0, 0.6, fwr), extPulse(arc, pitch * r / 12.0, 0.4, fwa));
    float cellTone = 0.9 + 0.2 * extHash(vec2(floor(a / pitch), ring)) * (1.0 - smoothstep(60.0, 200.0, fwa));
    alb = mix(vec3(0.016, 0.022, 0.055) * cellTone, vec3(0.35, 0.36, 0.38), walk * 0.8 + grid * 0.3);
    alb = mix(alb, vec3(0.55), spoke);
    // Glass over the cells: a small, hard glint of the Sun where the dome's curve sends it to the eye.
    spec = mix(0.04, 0.05, max(walk, spoke));
    gloss = mix(6000.0, 20.0, max(walk, spoke));
  } else if (pattern == 3) {
    // Domes in shade and the hub's skin: plates about 60 m by 40 m, in rows round the axis on faces that
    // look along it and in rings along it on the rest, a whole number of plates to a row.
    float r = max(length(vLocal.xy), 1.0);
    float a = extAngle(vLocal.xy);
    float fwa = max(length(fwidth(vLocal)), 0.05);
    bool cap = abs(n.z) > 0.7;
    float row = cap ? r : vLocal.z;
    float rowIndex = floor(row / 60.0);
    float rowR = cap ? (rowIndex + 0.5) * 60.0 : r;
    float pitch = EXT_TAU / max(floor(EXT_TAU * rowR / 40.0 + 0.5), 6.0);
    float seam = max(extPulse(row, 60.0, 1.0, fwa), extPulse(a * r, pitch * r, 1.0, fwa));
    float tone = (extHash(vec2(floor(a / pitch), rowIndex)) - 0.5) * 0.14 * (1.0 - smoothstep(40.0, 160.0, fwa));
    alb *= (1.0 + tone) * (1.0 - 0.3 * seam);
  } else if (pattern == 4) {
    // Radiator fins: white-coated panels, ribbed with darker heat pipes every 2 m.
    float rib = extPulse(vLocal.z, 2.0, 0.3, length(fwidth(vLocal)));
    alb *= 1.0 - 0.3 * rib;
    gloss = 12.0;
  }
  vec3 col = extShade(vLocal, n, v, alb, spec, gloss);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The window strips: drawn on the hull's outer face, they look down through the frame's cells, the glass and the air to the far side. */
export const WINDOW_VERTEX = /* glsl */ `
attribute float centre;
varying vec3 vLocal;
varying float vCentre;
void main() {
  vLocal = position;
  vCentre = centre;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const WINDOW_FRAGMENT = /* glsl */ `
${EXT_COMMON}
${EXT_INSIDE}
varying vec3 vLocal;
varying float vCentre;

vec2 extOnWindow(vec3 p, vec2 cs) {
  vec2 pr = vec2(p.x * cs.x + p.y * cs.y, -p.x * cs.y + p.y * cs.x);
  return vec2(atan(pr.x, -pr.y) * EXT_HULL_R, p.z);
}

void main() {
  vec3 p = vLocal;
  vec3 toP = p - uExtCam;
  float d0 = length(toP);
  vec3 dir = toP / d0;
  vec3 radial = vec3(p.xy / length(p.xy), 0.0);
  vec2 cs = vec2(cos(vCentre), sin(vCentre));
  vec2 fq = extOnWindow(p, cs);
  vec2 fw = max(fwidth(fq), vec2(0.05));

  // Down through the frame's cells to the glass, 40 m below the outer face.
  vec2 o = p.xy;
  vec2 w = dir.xy;
  float a = dot(w, w);
  float b = dot(o, w);
  float c = dot(o, o) - EXT_GLASS_R * EXT_GLASS_R;
  float disc = b * b - a * c;
  float tG = disc > 0.0 && b < 0.0 ? (-b - sqrt(disc)) / a : -1.0;
  vec3 g = p + dir * max(tG, 0.0);
  vec2 dq = extOnWindow(g, cs) - fq;

  // The walls of the cells, and their sides as seen down the cell, averaged over the pixel.
  float mull = extPulse(fq.x + 0.5 * dq.x, EXT_MULLION, 3.0 + abs(dq.x), fw.x);
  float transom = extPulse(fq.y + 0.5 * dq.y, EXT_RING_PITCH, 10.0 + abs(dq.y), fw.y);
  float slat = extPulse(fq.y + 0.075 * dq.y, 50.0, 1.0 + 0.15 * abs(dq.y), fw.y);
  float frame = tG < 0.0 ? 1.0 : 1.0 - (1.0 - mull) * (1.0 - transom) * (1.0 - slat);

  // The frame: white structure, its tops facing out, its sides lit by whatever comes down the cells.
  vec3 tangent = vec3(-radial.y, radial.x, 0.0);
  float sideS = abs(dq.x) / (abs(dq.x) + 3.0);
  float sideZ = abs(dq.y) / (abs(dq.y) + 10.0);
  vec3 nFrame = normalize(radial - tangent * sign(dq.x) * sideS * mull - vec3(0.0, 0.0, sign(dq.y)) * sideZ * max(transom, slat));
  vec3 frameCol = extShade(p, nFrame, -dir, vec3(0.4, 0.4, 0.42), 0.12, 24.0) * (1.0 - 0.35 * max(sideS * mull, sideZ * transom));

  // The glass: a faint reflection of what is outside, the rest let through.
  vec3 ng = vec3(g.xy / EXT_GLASS_R, 0.0);
  float cosG = clamp(-dot(dir, ng), 0.0, 1.0);
  float fres = 0.04 + 0.96 * pow(1.0 - cosG, 5.0);
  vec3 r = reflect(dir, ng);
  vec4 earth = extEarth(g, r);
  float sunAng = length(r.xy) / max(-r.z, 1e-4);
  vec3 refl = earth.rgb + (r.z < 0.0 ? vec3(300.0 * (1.0 - smoothstep(0.004, 0.006, sunAng)) + 3.0 * exp(-sunAng * sunAng / 0.0004)) : vec3(0.0));
  vec4 inside = extThrough(g, dir, d0 + max(tG, 0.0));
  vec3 glass = fres * refl + (1.0 - fres) * EXT_GLASS_T * inside.rgb;
  float glassA = 1.0 - (1.0 - fres) * EXT_GLASS_T * (1.0 - inside.a);

  vec3 col = mix(glass, frameCol, frame);
  float alpha = mix(glassA, 1.0, frame);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The mirrors' film: the face that turns the light shows what it reflects; the back is black, for shedding heat. */
export const FILM_VERTEX = /* glsl */ `
attribute vec2 place;
attribute vec3 alongDir;
varying vec3 vLocal;
varying vec3 vNormalL;
varying vec3 vAlong;
varying vec2 vPlace;
void main() {
  vLocal = position;
  vNormalL = normal;
  vAlong = alongDir;
  vPlace = place;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const FILM_FRAGMENT = /* glsl */ `
${EXT_COMMON}
${EXT_INSIDE}
varying vec3 vLocal;
varying vec3 vNormalL;
varying vec3 vAlong;
varying vec2 vPlace;
void main() {
  vec3 toP = vLocal - uExtCam;
  float d0 = length(toP);
  vec3 dir = toP / d0;
  vec3 n = normalize(vNormalL);
  vec2 fw = max(fwidth(vPlace), vec2(0.05));
  // Gores of film 50 m wide joined along the petal, and a seam across every 500 m.
  float seam = max(extPulse(vPlace.y, 50.0, 0.6, fw.y), extPulse(vPlace.x, 500.0, 1.2, fw.x));
  vec3 col;
  if (dot(dir, n) < 0.0) {
    // A stretched film is never quite flat: slopes of a few thousandths of a radian, over hundreds of metres.
    vec3 across = cross(n, vAlong);
    vec2 slope = (vec2(extNoise(vPlace / 900.0), extNoise(vPlace / 900.0 + 11.3)) - 0.5) * 0.005
      + (vec2(extNoise(vPlace / 260.0 + 5.1), extNoise(vPlace / 260.0 + 2.7)) - 0.5) * 0.0025;
    vec3 np = normalize(n + vAlong * slope.x + across * slope.y);
    vec3 r = reflect(dir, np);
    float sunAng = length(r.xy) / max(-r.z, 1e-4);
    vec3 seen = r.z < 0.0 ? vec3(400.0 * (1.0 - smoothstep(0.0042, 0.0058, sunAng)) + 6.0 * exp(-sunAng * sunAng / 0.00015)) : vec3(0.0);
    vec4 earth = extEarth(vLocal, r);
    seen += earth.rgb;
    if (earth.a < 0.5) seen += extHullSeen(vLocal, r, d0);
    col = seen * EXT_REFLECTANCE * (1.0 - 0.6 * seam);
    // Dust and the seams scatter a little sunlight back.
    col += extShade(vLocal, n, -dir, vec3(0.012 + 0.2 * seam), 0.0, 1.0);
  } else {
    // The back: black chromium for shedding heat, dark grey, the seams' tape lighter.
    n = -n;
    col = extShade(vLocal, n, -dir, vec3(0.14 + 0.25 * seam), 0.06, 12.0);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Slender members: struts, trusses, cables. Each is a ribbon turned to face
 * the eye, never drawn thinner than 1.5 pixels; a member thinner than that is
 * drawn faint in proportion, so a 3 m cable 50 km off is a fine grey thread
 * rather than a flicker of dots. `kind` 1 is a lattice truss (its chords and
 * the zigzag between them), 0 a plain round member.
 */
export const BEAM_VERTEX = /* glsl */ `
${EXT_COMMON}
attribute vec2 corner;
attribute vec3 startPoint;
attribute vec3 endPoint;
attribute vec3 tint;
attribute vec2 size;
varying vec3 vLocal;
varying vec3 vSide;
varying vec3 vAxis;
varying vec3 vTint;
varying vec2 vAcross;
varying float vCover;
varying float vKind;
varying float vHalf;
void main() {
  vec3 p = mix(startPoint, endPoint, corner.x);
  vec3 axis = normalize(endPoint - startPoint);
  vec3 toEye = uExtCam - p;
  float dist = length(toEye);
  vec3 side = normalize(cross(axis, toEye));
  float halfW = max(size.x, dist * uExtPixel * 0.75);
  vCover = size.x / halfW;
  vHalf = halfW;
  vLocal = p + side * halfW * corner.y;
  vSide = side;
  vAxis = axis;
  vTint = tint;
  vKind = size.y;
  vAcross = vec2(corner.y, corner.x * length(endPoint - startPoint));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vLocal, 1.0);
}
`;

export const BEAM_FRAGMENT = /* glsl */ `
${EXT_COMMON}
varying vec3 vLocal;
varying vec3 vSide;
varying vec3 vAxis;
varying vec3 vTint;
varying vec2 vAcross;
varying float vCover;
varying float vKind;
varying float vHalf;
void main() {
  float x = vAcross.x;
  float alpha;
  if (vKind < 0.5) {
    // A round member: solid across its true width, or faint across the 1.5 pixels it is drawn over.
    alpha = vCover >= 1.0 ? clamp((1.0 - abs(x)) / max(fwidth(x), 1e-4), 0.0, 1.0) : min(vCover * 1.25 * (1.0 - pow(abs(x), 4.0)), 1.0);
  } else {
    // A lattice truss as deep as the ribbon: two chords and a zigzag of struts, a bay as long as the truss is deep.
    float xm = x * vHalf;
    float depth = vCover * vHalf;
    float fwx = max(fwidth(xm), 0.05);
    float chord = 1.0 - smoothstep(depth * 0.06, depth * 0.06 + fwx, depth - abs(xm));
    float bay = 2.0 * depth;
    float zig = (abs(fract(vAcross.y / bay) * 2.0 - 1.0) * 2.0 - 1.0) * depth;
    float strut = 1.0 - smoothstep(depth * 0.04, depth * 0.04 + fwx * 1.5, abs(xm - zig) * 0.7);
    float lattice = max(chord, strut) * step(abs(xm), depth + fwx);
    // Too small to make out: its average density.
    float resolved = smoothstep(3.0, 10.0, depth / fwx);
    alpha = vCover >= 1.0 ? mix(0.3, lattice, resolved) : vCover * 0.35;
  }
  if (alpha < 0.004) discard;
  vec3 toEye = normalize(uExtCam - vLocal);
  vec3 view = normalize(toEye - vAxis * dot(toEye, vAxis));
  float s = clamp(x, -0.98, 0.98);
  vec3 n = normalize(vSide * s + view * sqrt(1.0 - s * s));
  vec3 col = extShade(vLocal, n, toEye, vTint, 0.15, 20.0);
  gl_FragColor = vec4(col * alpha, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Lamps: navigation lights and floodlights, a glow at least 3 pixels across (its core about one), blinking where they should. */
export const LAMP_VERTEX = /* glsl */ `
${EXT_COMMON}
attribute vec2 corner;
attribute vec3 lampPoint;
attribute vec3 lampColour;
attribute vec4 lampBlink;
varying vec2 vCorner;
varying vec3 vColour;
void main() {
  vec4 mv = modelViewMatrix * vec4(lampPoint, 1.0);
  float dist = length(uExtCam - lampPoint);
  float sizeM = max(lampBlink.w, dist * uExtPixel * 1.7);
  // Brightness kept as the glow grows past the lamp's own size, so a far lamp is a small bright point.
  float fade = lampBlink.w / sizeM;
  float on = 1.0;
  if (lampBlink.z < 1.0) {
    float t = fract((uExtTime + lampBlink.y) / lampBlink.x);
    on = smoothstep(0.0, 0.02, t) * (1.0 - smoothstep(lampBlink.z, lampBlink.z + 0.02, t));
  }
  vColour = lampColour * on * mix(1.0, 0.35, 1.0 - fade);
  vCorner = corner;
  // The model-view matrix carries the city's scale (a metre is METRE scene units): metres to view space.
  float scale = length(modelViewMatrix[0].xyz);
  mv.xy += corner * sizeM * scale;
  gl_Position = projectionMatrix * mv;
}
`;

export const LAMP_FRAGMENT = /* glsl */ `
varying vec2 vCorner;
varying vec3 vColour;
void main() {
  float r2 = dot(vCorner, vCorner);
  float glow = exp(-r2 * 7.0) + 0.15 * exp(-r2 * 1.5);
  if (glow < 0.01) discard;
  gl_FragColor = vec4(vColour * glow, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
