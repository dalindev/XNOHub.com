import { BEAM_HALF_M } from './air';
import { ANCHOR_ANGLE, FLOOR_R, PARK_ANCHOR } from './frame';
import { DECK, EDGE_CLEAR, LIFE_S, MAP } from './clouds-plan';
import { NOISE_SIZE } from './clouds-noise';
import type { Quality } from './light';
import { HAB_FRAGMENT_PARS, HAB_VERTEX_PARS } from './shading';

// The clouds' shaders. Two shells round the spin axis are drawn: one just
// under the lowest cloud base, seen from outside (every line of sight that
// meets the deck enters it there first), for the deck between the eye and the
// axis; and one just over the highest tops, seen from inside, for the deck
// beyond the axis, over the far valleys. Each pixel works out exactly where
// its line of sight runs through its stretch of the deck and marches through
// it, front to back: in long strides through clear air (the map says how far
// it is to the nearest cloud), closing in on a cloud's surface, then in short
// steps inside it, each lit by the sun of the valley under it through the
// cloud between it and that sun, and by the sky and the ground. The stretch
// beyond the axis has a shell of its own so that anything in between (a
// balloon near the axis) stands in front of the far clouds and behind the
// near ones.
//
// A third shader draws the clouds' shadows on the land, on a sheet laid just
// over the valley floors.

const F = (n: number) => n.toFixed(6);

/** The billows repeat every this many metres, the small bubbles every this many. */
export const SHAPE_M = 1600;
export const DETAIL_M = 320;
/** How thick a cloud is (1/m at full density): you see some 17 m into one, as in a real cumulus. */
export const SIGMA = 0.06;

export interface CloudQuality {
  /** Most steps along one stretch of deck: clear-air strides, closing in, and steps in cloud together. */
  steps: number;
  /** Steps inside a cloud are at most this many metres close by, growing by `grow` per metre of distance, to `most`. */
  fine: number;
  grow: number;
  most: number;
  /** Where the light march looks towards the sun from each step (m): the edges of its stretches. */
  taps: readonly number[];
  /** Read the small bubbles on the billows, where a pixel is small enough to show them. */
  detail: boolean;
}

export const CLOUD_QUALITY: Record<Quality, CloudQuality> = {
  high: { steps: 160, fine: 12, grow: 0.004, most: 60, taps: [0, 15, 45, 100, 200, 380, 650], detail: true },
  medium: { steps: 110, fine: 18, grow: 0.007, most: 90, taps: [0, 30, 110, 280, 600], detail: true },
  low: { steps: 64, fine: 30, grow: 0.012, most: 140, taps: [0, 60, 250, 600], detail: false }
};

/** The light march towards a second beam's sun (m): coarser, as only the outer half of a valley's clouds see one. */
const SIDE_TAPS = [0, 40, 160, 500];

/** The shadows on the land: left to the things they fall on nearer than this (m), which stand above the sheet. */
export const SHADOW_NEAR = 1500;

export const CLOUDS_VERTEX = /* glsl */ `
  ${HAB_VERTEX_PARS}
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vHabWorld = world.xyz;
    vec4 mv = viewMatrix * world;
    vHabView = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

/** GLSL the clouds and their shadows share: the uniforms, the map, and the shape of a cloud. */
function cloudsCommon(detail: boolean) {
  return /* glsl */ `
  ${HAB_FRAGMENT_PARS}
  uniform sampler2D uCloudsMap;
  uniform highp sampler3D uCloudsNoise;
  // The map's drift along the axis (m), the clock (s), the billows' and the bubbles' offsets (m).
  uniform float uCloudsDrift;
  uniform float uCloudsTime;
  uniform vec3 uCloudsShape;
  uniform vec3 uCloudsDetail;
  // Sunlight at the clouds; the light from above them and from the valley floor under them (radiance).
  uniform vec3 uCloudsSun;
  uniform vec3 uCloudsSky;
  uniform vec3 uCloudsGround;
  // How wide a pixel is (radians), to blur the noise where it would shimmer.
  uniform float uCloudsPixel;
  // How much of the land's light a cloud's shadow takes away: the sun's share of it.
  uniform float uCloudsShadow;

  // Where p is over the map. Returns the map there (metres inside the outline of the cloud, the height of its
  // column, its number, metres of clear air to the nearest outline) and in place: the valley (−1 over a window),
  // the distance from the axis, and how far along the map.
  vec4 cloudsMap(vec3 p, out vec3 place) {
    vec2 q = vec2(p.x, ${F(FLOOR_R)} - p.y);
    float r = length(q);
    float a = atan(q.x, q.y) + ${F(ANCHOR_ANGLE)};
    float sector = floor(a * ${F(3 / (2 * Math.PI))} + 0.5);
    float w = a - sector * ${F((2 * Math.PI) / 3)};
    float vm = p.z - uCloudsDrift;
    float edge = abs(w) - ${F(Math.PI / 6)};
    if (edge > 0.0) {
      place = vec3(-1.0, r, vm);
      return vec4(0.0, 0.0, 0.0, edge * r + ${F(EDGE_CLEAR)});
    }
    float valley = mod(sector, 3.0);
    place = vec3(valley, r, vm);
    return textureLod(uCloudsMap, vec2((valley + 0.5 + w * ${F(3 / Math.PI)}) / 3.0, vm * ${F(1 / MAP.period)}), 0.0);
  }

  // How much of a cloud there is now (0 to 1): each grows, stands and melts away on its own clock.
  float cloudsGrowth(float id) {
    float age = fract(id + uCloudsTime / (${F(LIFE_S)} * (0.8 + 0.4 * fract(id * 7.31))));
    return smoothstep(0.0, 0.2, age) * (1.0 - smoothstep(0.68, 1.0, age));
  }

  // The height of a cloud's flat base above the floor (m): the valley's condensation level, and the cloud's own.
  float cloudsBase(float valley, float vm, float id) {
    float a = vm * ${F((2 * Math.PI) / MAP.period)};
    return ${F(0.5 * (DECK.baseLow + DECK.baseHigh))} + 105.0 * sin(2.0 * a + 2.1 * valley + 0.5) + 85.0 * (fract(id * 5.17) - 0.5);
  }

  // How far inside a cloud p is (m; less than 0 outside, where it may make the way out up to four times what it is);
  // how far up its column (0 at the base, 1 at the top); and how thick the cloud is there, of its thickest (dense).
  float cloudsField(vec3 p, vec4 m, vec3 place, float detail, vec2 lod, out float height, out float dense) {
    height = 0.0;
    dense = 0.0;
    if (place.x < 0.0) return -m.a;
    // Gone a kilometre from the end caps.
    float grow = cloudsGrowth(m.b) * (1.0 - smoothstep(${F(DECK.fadeFrom)}, ${F(DECK.end)}, abs(p.z + ${F(PARK_ANCHOR.zM)})));
    // A cloud grows from its middle outwards and upwards, and melts back the same way.
    float column = m.g * (0.25 + 0.75 * grow);
    float up = ${F(FLOOR_R)} - place.y - cloudsBase(place.x, place.z, m.b);
    // The sides bulge out over the base: its outline lies some 50 m inside the widest, reached 110 m up.
    float inside = m.r - m.a - (1.0 - grow) * (60.0 + 0.9 * m.g) - 0.5 * max(0.0, 110.0 - up);
    // Metres inside the smooth shape: the outline, the dome over it, and the flat base, which is sharp.
    float shape = min(inside, min(column - up, up * 4.0));
    if (shape <= 0.0) return shape;
    height = clamp(up / max(column, 1.0), 0.0, 1.0);
    // The billows eat into that shape, the more the taller the cloud is there: domes with creases between.
    float billow = textureLod(uCloudsNoise, (p + uCloudsShape) * ${F(1 / SHAPE_M)}, lod.x).r;
    float carve = clamp(0.4 * m.g, 25.0, 220.0) * (1.0 - billow);
    ${
      detail
        ? `if (detail > 0.0) {
      // Small bubbles on the billows, more of them towards the top, where the cloud is still rising.
      float fine = textureLod(uCloudsNoise, (p + uCloudsDetail) * ${F(1 / DETAIL_M)}, lod.y).g;
      carve += (28.0 + 30.0 * height) * detail * (1.0 - fine);
    }`
        : ''
    }
    // The middle of the base is left flat; towards its edge the billows eat in from the side as well.
    carve *= mix(1.0, smoothstep(0.0, 45.0, up), smoothstep(40.0, 120.0, inside));
    // A rising bubble condenses more water the higher it gets over the base, so a cumulus is thin just over it (a
    // soft grey floor; a small one is thin all through) and thick a couple of hundred metres up (hard, bright tops);
    // and lumpier inside than out.
    dense = mix(0.3, 1.0, smoothstep(0.0, 220.0, up)) * (0.7 + 0.3 * billow);
    return shape - carve;
  }

  // A cloud's edge is sharp: from clear air to its full thickness in some 10 m (or a pixel, far off).
  float cloudsDensity(float inside, float edge) {
    return clamp(inside / edge, 0.0, 1.0);
  }

  // Where a line from o (outside the deck) along d first runs through the deck, t0 to t1 (m along it): in through the
  // bases' shell, out through the tops' or back out through the bases', cut off at the deck's ends; false if it misses.
  bool cloudsCross(vec3 o, vec3 d, out float t0, out float t1) {
    vec2 c = vec2(o.x, o.y - ${F(FLOOR_R)});
    float a = dot(d.xy, d.xy);
    float b = dot(c, d.xy);
    float k = dot(c, c);
    float underBase = b * b - a * (k - ${F(DECK.rBase * DECK.rBase)});
    if (a < 1e-8 || underBase <= 0.0) return false;
    float underTop = b * b - a * (k - ${F(DECK.rTop * DECK.rTop)});
    t0 = max((-b - sqrt(underBase)) / a, 0.0);
    t1 = underTop > 0.0 ? (-b - sqrt(underTop)) / a : (-b + sqrt(underBase)) / a;
    // The deck ends 11 km either side of the middle.
    if (abs(d.z) > 1e-6) t1 = min(t1, (sign(d.z) * ${F(DECK.end)} - o.z - ${F(PARK_ANCHOR.zM)}) / d.z);
    return t1 > t0;
  }
`;
}

/** GLSL: a light march, the optical depth from p towards `sun` through the taps of `array`. */
function shadeGlsl(name: string, array: string, taps: readonly number[], detail: boolean) {
  return /* glsl */ `float ${name}(vec3 p, vec3 sun, vec2 lod, float detail) {
    float tau = 0.0;
    for (int j = 0; j < ${taps.length - 1}; j++) {
      vec3 at = p + sun * (0.5 * (${array}[j] + ${array}[j + 1]));
      vec3 place;
      vec4 m = cloudsMap(at, place);
      if (m.a > 0.0) continue;
      float height;
      float dense;
      float inside = cloudsField(at, m, place, ${detail ? 'j < 2 ? detail : 0.0' : '0.0'}, lod + float(j) * 0.4, height, dense);
      tau += cloudsDensity(inside, 10.0) * dense * (${array}[j + 1] - ${array}[j]);
    }
    return tau * ${F(SIGMA)};
  }`;
}

/** The fragment shader for one shell: `far` for the deck beyond the axis. */
export function cloudsFragment(quality: Quality, far: boolean) {
  const q = CLOUD_QUALITY[quality];
  return /* glsl */ `
  ${cloudsCommon(q.detail)}

  const float CLOUDS_TAPS[${q.taps.length}] = float[](${q.taps.map(F).join(', ')});
  const float CLOUDS_SIDE_TAPS[${SIDE_TAPS.length}] = float[](${SIDE_TAPS.map(F).join(', ')});

  // Optical depth from p towards the sun, out to ${q.taps[q.taps.length - 1]} m: the cloud's own shadow. The first
  // two taps, within ${q.taps[2]} m, see the small bubbles too, so each is lit on its sunward side and shaded on the other.
  ${shadeGlsl('cloudsShade', 'CLOUDS_TAPS', q.taps, q.detail)}

  // The same towards the sun of a beam that only crosses this valley's sky on its way to another (below), more coarsely.
  ${shadeGlsl('cloudsShadeSide', 'CLOUDS_SIDE_TAPS', SIDE_TAPS, false)}

  float cloudsPhase(float mu, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (12.566371 * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
  }

  // What a bit of cloud sends towards the eye of a sun's light, per unit of the sun and of its scattering. Sunlight
  // straight through the cloud between it and the sun, mostly forwards (the silver lining round a cloud in front of
  // the sun) and a little back. And sunlight that has wandered: a cloud's droplets scatter it hundreds of times before
  // it gets out, so it comes out every way alike, in octaves (after Wrenninge): what has scattered a few times is
  // bright near the sunlit surface and gone a few tens of metres in; what has scattered many times reaches deep, and a
  // thick cloud still lets some of it through (diffusion: 1 / (1 + 0.75 (1 − g) τ)), the grey of a base or of a side
  // away from the sun, never black.
  float cloudsSunlit(float tau, float mu) {
    float direct = exp(-tau) * mix(cloudsPhase(mu, -0.2), cloudsPhase(mu, 0.82), 0.75);
    float spread = 0.2 * (0.5 * exp(-0.4 * tau) + 0.25 * exp(-0.1 * tau) + 0.25 / (1.0 + 0.06 * tau));
    return direct + spread;
  }

  // The light from all round: a base sees the valley floor under it and little sky, a top the sky over it.
  vec3 cloudsAround(float height) {
    return uCloudsSky * (0.3 + 0.7 * height) + uCloudsGround * (1.0 - height) * 0.8;
  }

  // How far p is inside the beam of sunlight along \`sun\`: a slab through the spin axis as wide as the window it
  // came in by, sharp-edged (the window's frame), as the air's own light (./air) has it.
  float cloudsBeam(vec3 p, vec3 sun) {
    vec2 across = normalize(vec2(sun.y, -sun.x));
    float off = abs(dot(p.xy - vec2(0.0, ${F(FLOOR_R)}), across));
    return 1.0 - smoothstep(${F(BEAM_HALF_M - 30)}, ${F(BEAM_HALF_M)}, off);
  }

  void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vHabWorld - cameraPosition);
    // The line of sight's distance from the axis: |o + t d| over the cross-section, a quadratic in t.
    vec2 o = vec2(ro.x, ro.y - ${F(FLOOR_R)});
    float a = dot(rd.xy, rd.xy);
    if (a < 1e-8) discard;
    float b = dot(o, rd.xy);
    float c = dot(o, o);
    float underBase = b * b - a * (c - ${F(DECK.rBase * DECK.rBase)});
    float underTop = b * b - a * (c - ${F(DECK.rTop * DECK.rTop)});
    if (underBase <= 0.0) discard;
    ${
      far
        ? `if (underTop <= 0.0) discard;
    float t0 = (-b + sqrt(underTop)) / a;
    float t1 = (-b + sqrt(underBase)) / a;`
        : `float t0 = (-b - sqrt(underBase)) / a;
    float t1 = underTop > 0.0 ? (-b - sqrt(underTop)) / a : (-b + sqrt(underBase)) / a;`
    }
    // The deck ends 11 km either side of the middle.
    if (abs(rd.z) > 1e-6) t1 = min(t1, (sign(rd.z) * ${F(DECK.end)} - ro.z - ${F(PARK_ANCHOR.zM)}) / rd.z);
    t0 = max(t0, 0.0);
    if (t1 <= t0) discard;

    float through = 1.0;
    vec3 seen = vec3(0.0);
    float weighed = 0.0;
    float weights = 0.0;
    float t = t0;
    // Steps taken since the line of sight went into the cloud it is in.
    float run = 0.0;
    for (int i = 0; i < ${q.steps}; i++) {
      if (t >= t1 || through < 0.01) break;
      vec3 p = ro + rd * t;
      vec3 place;
      vec4 m = cloudsMap(p, place);
      float clear = m.a - 30.0;
      if (clear > 0.0) {
        // Clear air: stride to the nearest cloud's outline. The map's metres are measured 1,150 m up; nearer the axis a
        // metre of map is less than a metre, so the stride is cut to match.
        t += max(clear * min(1.0, (place.y - 150.0) * ${F(1 / MAP.radius)}), 10.0);
        run = 0.0;
        continue;
      }
      float dt = min(${F(q.fine)} + t * ${F(q.grow)}, ${F(q.most)});
      // A pixel's width there (m): no finer is worth finding, and the noise is blurred to it.
      float px = t * uCloudsPixel;
      float least = max(1.5, px);
      vec2 lod = max(log2(vec2(px) * vec2(${F(NOISE_SIZE / SHAPE_M)}, ${F(NOISE_SIZE / DETAIL_M)})), 0.0);
      // The small bubbles, while a pixel is smaller than they are.
      float detail = 1.0 - smoothstep(6.0, 16.0, px);
      float height;
      float dense;
      float inside = cloudsField(p, m, place, detail, lod, height, dense);
      if (inside <= 0.0) {
        // Near a cloud but outside it: close in on its surface, a quarter of the way at a time, so every pixel finds
        // the edge at the same place and edges are clean.
        t += clamp(-0.25 * inside, least, dt);
        run = 0.0;
        continue;
      }
      // In it: short steps at its surface, where nearly all the light it sends comes from, then longer and longer ones.
      float step = min(dt, least * exp2(0.75 * run));
      run += 1.0;
      float density = cloudsDensity(inside, max(10.0, 1.5 * px)) * dense;
      // Each valley has its own sun, through the window across the axis from it.
      vec3 sun = place.x < 0.5 ? uAirSuns[0] : place.x < 1.5 ? uAirSuns[1] : uAirSuns[2];
      float sunlit = cloudsSunlit(cloudsShade(p, sun, lod, detail), dot(rd, sun));
      // And the beam that lights the next valley round comes in through the window beside this one, crossing the
      // outer half of this valley's sky on its way across: a cloud there is lit from low on that side as well.
      for (int k = 0; k < 3; k++) {
        if (abs(float(k) - place.x) < 0.5) continue;
        float beam = cloudsBeam(p, uAirSuns[k]);
        if (beam > 0.0) sunlit += beam * cloudsSunlit(cloudsShadeSide(p, uAirSuns[k], lod, 0.0), dot(rd, uAirSuns[k]));
      }
      vec3 lit = uCloudsSun * sunlit + cloudsAround(height);
      float stepThrough = exp(-density * ${F(SIGMA)} * step);
      float took = through * (1.0 - stepThrough);
      seen += lit * took;
      weighed += t * took;
      weights += took;
      through *= stepThrough;
      t += step;
    }
    float alpha = 1.0 - through;
    if (alpha < 0.003) discard;
    vec3 colour = seen / alpha;
    // The air between the eye and the cloud, as far off as the light it sends on average comes from.
    gl_FragColor = vec4(habAir(colour, rd, weighed / max(weights, 1e-6)), through < 0.01 ? 1.0 : alpha);
  }
`;
}

/**
 * The fragment shader for the shadows: on a sheet just over the valley
 * floors, how much of its sun the cloud deck takes from each point of the
 * land. Drawn over the land as the air in front of it, as opaque as the
 * shadow is deep, so the land darkens and the air between it and the eye does
 * not.
 */
export const CLOUDS_SHADOW_FRAGMENT = /* glsl */ `
  ${cloudsCommon(false)}

  void main() {
    vec3 ground = vHabWorld;
    vec3 toward = ground - cameraPosition;
    float dist = length(toward);
    vec3 rd = toward / dist;
    float far = smoothstep(${F(SHADOW_NEAR)}, ${F(SHADOW_NEAR * 1.8)}, dist);
    if (far <= 0.0) discard;
    vec3 place;
    vec4 m = cloudsMap(ground, place);
    if (place.x < 0.0) discard;
    vec3 sun = place.x < 0.5 ? uAirSuns[0] : place.x < 1.5 ? uAirSuns[1] : uAirSuns[2];
    float t0;
    float t1;
    if (!cloudsCross(ground, sun, t0, t1)) discard;
    // Towards the sun through the deck: striding through clear air, closing in on a cloud, then a few steps in it
    // (a cumulus is opaque within some 50 m).
    float tau = 0.0;
    float t = t0;
    for (int i = 0; i < 48; i++) {
      if (t >= t1 || tau > 4.0) break;
      vec3 p = ground + sun * t;
      vec3 at;
      vec4 here = cloudsMap(p, at);
      float clear = here.a - 30.0;
      if (clear > 0.0) {
        t += max(clear * min(1.0, (at.y - 150.0) * ${F(1 / MAP.radius)}), 20.0);
        continue;
      }
      float height;
      float dense;
      float inside = cloudsField(p, here, at, 0.0, vec2(1.0, 0.0), height, dense);
      if (inside <= 0.0) {
        t += clamp(-0.25 * inside, 6.0, 60.0);
        continue;
      }
      tau += cloudsDensity(inside, 20.0) * dense * 25.0 * ${F(SIGMA)};
      t += 25.0;
    }
    float alpha = (1.0 - exp(-tau)) * uCloudsShadow * far;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(habAir(vec3(0.0), rd, dist), alpha);
  }
`;
