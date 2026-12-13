import { FLOOR_R } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import { BED } from './water-plan';

/** Unrolled (u, v, h) to the park frame, as ./frame's toPark does it. */
export const WATER_PARK_GLSL = /* glsl */ `
  vec3 waterToPark(vec3 uvh) {
    float a = uvh.x / ${FLOOR_R.toFixed(1)};
    float r = ${FLOOR_R.toFixed(1)} - uvh.z;
    return vec3(r * sin(a), ${FLOOR_R.toFixed(1)} - r * cos(a), uvh.y);
  }
`;

// GLSL shared by the water's shaders (./water-pond, ./water-stream,
// ./water-fall): noise that comes with its own slope, the layers of ripple the
// wind raises, the rings and froth round the foot of the fall. Everything is
// named water…; it expects the uniforms in WATER_UNIFORMS_GLSL to be bound.

/** Each of three's shaders is given these: the park's clock and wind, and where the fall lands. */
export const WATER_UNIFORMS_GLSL = /* glsl */ `
  uniform float uWaterTime;
  uniform vec2 uWaterWind;
  // Where the fall lands: u, v of the middle of the line, half that line's length along u (m), and 1.
  uniform vec4 uWaterFall;
`;

export const WATER_NOISE_GLSL = /* glsl */ `
  ${HAB_NOISE_GLSL}
  // Smooth noise with its slope: x is the value (0 to 1), yz its gradient. A fifth-order fade, so the slope has no creases.
  vec3 waterNoiseD(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 dw = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    float a = habHash1(i);
    float b = habHash1(i + vec2(1.0, 0.0));
    float c = habHash1(i + vec2(0.0, 1.0));
    float d = habHash1(i + vec2(1.0, 1.0));
    float k1 = b - a;
    float k2 = c - a;
    float k4 = a - b - c + d;
    return vec3(a + k1 * w.x + k2 * w.y + k4 * w.x * w.y, dw.x * (k1 + k4 * w.y), dw.y * (k2 + k4 * w.x));
  }
  // One layer of ripples: a pattern of humps \`size\` metres across, turned by \`turn\` (cos, sin) and carried along at
  // \`drift\` (m/s), whose slopes have an r.m.s. of \`steep\` each way. What a pixel \`foot\` metres across can show is
  // added to \`slope\`; what is too fine to draw goes to \`fine\` as a mean square slope, to blur the highlight instead of
  // shimmering.
  void waterLayer(vec2 place, float size, vec2 turn, vec2 drift, float steep, float foot, inout vec2 slope, inout float fine) {
    float seen = smoothstep(1.2, 4.0, size / foot);
    if (seen > 0.0) {
      vec2 q = place - drift * uWaterTime;
      q = vec2(turn.x * q.x - turn.y * q.y, turn.y * q.x + turn.x * q.y) / size;
      vec2 g = waterNoiseD(q).yz;
      slope += vec2(turn.x * g.x + turn.y * g.y, turn.x * g.y - turn.y * g.x) * (steep * 2.4 * seen);
    }
    fine += steep * steep * (1.0 - seen * seen);
  }
`;

export const WATER_POND_GLSL = /* glsl */ `
  // The pond's own ripples: four sizes from a metre down to a few centimetres, a few centimetres high in all. \`open\`
  // is how exposed the place is to the wind (0 under the upwind bank).
  void waterRipples(vec2 place, float open, float foot, out vec2 slope, out float fine) {
    slope = vec2(0.0);
    fine = 0.0;
    float speed = max(length(uWaterWind), 0.05);
    vec2 down = uWaterWind / speed;
    vec2 left = vec2(-down.y, down.x);
    // Cat's paws: gusts cross the pond as patches of ruffled water with glassy lanes between them.
    float gust = habNoise2((place - uWaterWind * uWaterTime * 0.85) / 12.0) * 0.6 + habNoise2((place - uWaterWind * uWaterTime * 1.15) / 4.3 + 7.3) * 0.4;
    float ruffle = mix(0.14, 1.0, smoothstep(0.36, 0.66, gust)) * mix(0.1, 1.0, open);
    waterLayer(place, 1.15, vec2(0.966, 0.259), down * 0.8, 0.011 * (0.45 + 0.55 * ruffle), foot, slope, fine);
    waterLayer(place, 0.38, vec2(0.819, -0.574), (down * 0.91 + left * 0.42) * 0.55, 0.024 * ruffle, foot, slope, fine);
    waterLayer(place, 0.13, vec2(0.5, 0.866), (down * 0.87 - left * 0.5) * 0.36, 0.036 * ruffle, foot, slope, fine);
    waterLayer(place, 0.047, vec2(-0.342, 0.94), down * 0.22, 0.046 * ruffle, foot, slope, fine);
  }
  // Metres from the line the fall lands along, and the unit vector away from it.
  float waterFromFall(vec2 place, out vec2 away) {
    vec2 rel = place - uWaterFall.xy;
    rel.x -= clamp(rel.x, -uWaterFall.z, uWaterFall.z);
    float r = length(rel);
    away = rel / max(r, 0.05);
    return r;
  }
  // What the fall does to the pool: rings 0.7 m apart running out at 1.1 m/s and dying away over a few metres, and a
  // boil where it lands.
  void waterRings(vec2 place, float foot, inout vec2 slope, inout float fine) {
    vec2 away;
    float r = waterFromFall(place, away);
    if (r > 24.0) return;
    float reach = exp(-r / 5.5) / (1.0 + 0.3 * r) * uWaterFall.w;
    float wobble = habNoise2(place * 0.45 + uWaterTime * 0.13) * 5.0;
    float seen = smoothstep(1.2, 4.0, 0.35 / foot);
    float steep = 0.24 * reach * smoothstep(0.2, 1.4, r);
    slope += away * (cos(8.98 * r - 9.9 * uWaterTime + wobble) * steep * seen);
    fine += 0.5 * steep * steep * (1.0 - seen * seen);
    float churn = exp(-r / 1.9) * uWaterFall.w;
    waterLayer(place, 0.31, vec2(0.6, 0.8), vec2(0.9, 0.35), 0.2 * churn, foot, slope, fine);
    waterLayer(place, 0.24, vec2(0.8, -0.6), vec2(-0.7, -0.55), 0.2 * churn, foot, slope, fine);
    waterLayer(place, 0.1, vec2(0.28, 0.96), vec2(0.3, -0.8), 0.24 * churn, foot, slope, fine);
  }
  // Froth is a lace: bubbles gather along the lines where the cells of upwelling water meet, bent by the eddies, with
  // holes from a hand to half a metre across. The lace itself gathers into rafts a couple of metres across with open
  // water between them, so the white is never an even sheet.
  float waterFroth(vec2 p) {
    float swirl = habFbm2(p * 0.9);
    float lace = mix(habCells(p * 2.3 + swirl * 1.6).x, habCells(p * 5.1 - swirl * 2.3).x, 0.35);
    float rafts = habNoise2(p * 0.42 + swirl * 0.8);
    return swirl * 0.3 + lace * 0.75 + (rafts - 0.5) * 0.55 - 0.06;
  }
  // White water on the pool, 0 to 1: solid where the fall churns it, breaking into patches that ride outwards and thin
  // away, and a broken line of froth where the swell works against a rock bank. \`inside\` is metres from the edge.
  float waterFoam(vec2 place, float inside, float rock) {
    vec2 away;
    float r = waterFromFall(place, away);
    float foam = 0.0;
    if (r < 20.0) {
      // Two copies of the pattern, each carried outwards for nine seconds and swapped for a fresh one while the other shows.
      float cycle = uWaterTime * 0.11;
      float ph0 = fract(cycle);
      float ph1 = fract(cycle + 0.5);
      float run = 3.4 / (1.0 + 0.12 * r);
      float n0 = waterFroth(place - away * ((ph0 - 0.5) * run) + floor(cycle) * 3.71);
      float n1 = waterFroth(place - away * ((ph1 - 0.5) * run) + floor(cycle + 0.5) * 5.13 + 17.0);
      float n = mix(n1, n0, 1.0 - abs(2.0 * ph0 - 1.0));
      float thin = mix(0.12, 1.0, smoothstep(0.8, 10.0, r));
      foam = smoothstep(thin, thin + 0.13, n) * (1.0 - smoothstep(9.0, 20.0, r));
      foam = max(foam, 1.0 - smoothstep(0.5, 1.9, r + (n - 0.5) * 1.3));
      foam *= uWaterFall.w;
    }
    float lap = (1.0 - smoothstep(0.02, 0.24, inside)) * rock * (0.3 + 0.7 * exp(-r / 9.0));
    foam = max(foam, lap * smoothstep(0.32, 0.6, habNoise2(place * 1.9 + vec2(0.0, uWaterTime * 0.4))));
    return clamp(foam, 0.0, 1.0);
  }
  // The bed's depth \`wet\` metres in from the edge (the same curve the land is shaped by), and what is left of white
  // light after \`path\` metres of the pond's water: red goes first, green last.
  float waterDepth(float wet) {
    return ${BED.depthM.toFixed(3)} * smoothstep(0.0, ${BED.reachM.toFixed(1)}, wet);
  }
  vec3 waterThrough(float path) {
    return exp(-vec3(0.6, 0.16, 0.23) * path);
  }
  // Light pooled on the bed by the ripples above it: a fine net of bright lines a hand or two across, about 1 on average.
  float waterCaustic(vec2 p) {
    vec2 a = p / 0.17 + vec2(uWaterTime * 0.21, uWaterTime * 0.13);
    vec2 b = p / 0.12 - vec2(uWaterTime * 0.17, -uWaterTime * 0.09) + 3.7;
    float d = abs(habNoise2(a) - habNoise2(b + habNoise2(a * 0.6) * 0.7));
    return 0.72 + 1.5 * exp(-d * d * 150.0);
  }
`;
