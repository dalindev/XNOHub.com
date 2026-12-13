import * as THREE from 'three';
import { STRIP_ARC, landCentre } from '@/lib/space-city/config';
import { AIR_UNIFORMS, airAlong } from './air';
import { CLOSE, NEAR, type Painted } from './far-paint';
import { ANCHOR_ANGLE, FLOOR_R, HALF_LENGTH_M, PARK_ANCHOR, STRIP_HALF_M, hullAlong, toPark } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import { HAB, HAB_FRAGMENT_PARS, HAB_VERTEX_PARS } from './shading';

// The floors of the three valleys: the inside of the hull where it is land.
// The shape is the plain cylinder; what is on it comes from the painter's
// pictures (./far-paint), lit here by each valley's own sun and by the rest of
// the cylinder, with water and glass that mirror what is overhead.

const F = (n: number) => n.toFixed(4);

/** What the land of the valleys sends back on average, for anything that only needs its tone (reflections, the light it throws up). */
export const LAND_TONE = new THREE.Color(0.125, 0.155, 0.075);

/**
 * One geometry for three strips of the hull whose centre lines are at
 * `centre(i)`, `drop` metres below the valley floors: `across` squares over a
 * strip's 60°, `along` over its 24 km. Each vertex carries where it is on its
 * strip (`place`: metres across from the centre line, metres along from the
 * middle of the hull) and which strip it is.
 */
export function stripsGeometry(centre: (i: number) => number, drop: number, across: number, along: number) {
  const count = 3 * (across + 1) * (along + 1);
  const position = new Float32Array(count * 3);
  const place = new Float32Array(count * 2);
  const strip = new Float32Array(count);
  const index: number[] = [];
  const p = new THREE.Vector3();
  let n = 0;
  for (let s = 0; s < 3; s++) {
    const base = n;
    for (let j = 0; j <= along; j++) {
      const z = -HALF_LENGTH_M + (j / along) * 2 * HALF_LENGTH_M;
      for (let i = 0; i <= across; i++) {
        const turn = (i / across - 0.5) * STRIP_ARC;
        toPark((centre(s) + turn - ANCHOR_ANGLE) * FLOOR_R, z - PARK_ANCHOR.zM, -drop, p);
        position.set([p.x, p.y, p.z], n * 3);
        place.set([turn * FLOOR_R, z], n * 2);
        strip[n] = s;
        n++;
      }
    }
    for (let j = 0; j < along; j++) {
      for (let i = 0; i < across; i++) {
        const a = base + j * (across + 1) + i;
        const b = a + 1;
        const c = a + across + 1;
        index.push(a, c, b, b, c, c + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('place', new THREE.BufferAttribute(place, 2));
  geo.setAttribute('strip', new THREE.BufferAttribute(strip, 1));
  geo.setIndex(index);
  return geo;
}

/** The vertex stage every strip of the hull shares. */
export const STRIP_VERTEX = /* glsl */ `
  ${HAB_VERTEX_PARS}
  attribute vec2 place;
  attribute float strip;
  varying vec2 vPlace;
  varying float vStrip;
  void main() {
    vPlace = place;
    vStrip = strip;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vHabView = mvPosition.xyz;
    vHabWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

/**
 * GLSL: shellSeen(from, dir) is what a line of sight inside the cylinder
 * meets, coarsely (sunlit land, the dark of a window, a cap) with the air in
 * front of it. Cheap enough for every mirror: water, glass, wet stone. Needs
 * habAir() and the uniform uShellLandLit (the lit land's average radiance).
 */
export const SHELL_SEEN_GLSL = /* glsl */ `
  uniform vec3 uShellLandLit;
  vec3 shellSeen(vec3 from, vec3 dir) {
    vec2 oc = vec2(from.x, from.y - ${F(FLOOR_R)});
    float a = max(dot(dir.xy, dir.xy), 1.0e-6);
    float b = dot(oc, dir.xy);
    float c = dot(oc, oc) - ${F(FLOOR_R * FLOOR_R)};
    float t = (-b + sqrt(max(b * b - a * c, 0.0))) / a;
    float toCap = abs(dir.z) > 1.0e-5 ? ((dir.z > 0.0 ? ${F(HALF_LENGTH_M - PARK_ANCHOR.zM)} : ${F(-HALF_LENGTH_M - PARK_ANCHOR.zM)}) - from.z) / dir.z : 1.0e9;
    vec3 colour;
    float dist;
    if (toCap < t) {
      // The sunlit cap behind the park, the shaded one down the valley.
      colour = uShellLandLit * (dir.z > 0.0 ? 1.5 : 0.3);
      dist = toCap + 1500.0;
    } else {
      vec3 hit = from + dir * t;
      float round = atan(hit.x, ${F(FLOOR_R)} - hit.y) + ${F(ANCHOR_ANGLE)};
      // Land lies within 30° of each valley's centre line; between them the windows show black space.
      colour = uShellLandLit * smoothstep(-0.1, 0.1, cos(3.0 * round));
      dist = t;
    }
    return habAir(colour, dir, dist);
  }
`;

const landFragment = /* glsl */ `
  ${HAB_FRAGMENT_PARS}
  ${HAB_NOISE_GLSL}
  ${SHELL_SEEN_GLSL}
  varying vec2 vPlace;
  varying float vStrip;
  uniform vec3 uSun;
  uniform vec3 uSky;
  uniform vec3 uShellFill;
  uniform sampler2D tShellFarA;
  uniform sampler2D tShellFarB;
  uniform sampler2D tShellNearA;
  uniform sampler2D tShellNearB;
  uniform sampler2D tShellCloseA;
  uniform sampler2D tShellCloseB;
  // Where the near and the close pictures lie in valley 0: x0, z0, 1 / width, 1 / depth.
  uniform vec4 uShellNear;
  uniform vec4 uShellClose;
  uniform float uShellPainted;
  uniform float uShellTime;
  void main() {
    vec2 q = vPlace;
    int which = int(vStrip + 0.5);
    vec2 qx = dFdx(q);
    vec2 qy = dFdy(q);

    // The whole valley's picture, then the finer ones where there are any.
    vec2 farScale = vec2(${(1 / (6 * STRIP_HALF_M)).toFixed(9)}, ${(1 / (2 * HALF_LENGTH_M)).toFixed(9)});
    vec2 uvFar = vec2((clamp((q.x + ${F(STRIP_HALF_M)}) / ${F(2 * STRIP_HALF_M)}, 0.0006, 0.9994) + float(which)) / 3.0, (q.y + ${F(HALF_LENGTH_M)}) * farScale.y);
    vec4 a = textureGrad(tShellFarA, uvFar, qx * farScale, qy * farScale);
    vec4 b = textureGrad(tShellFarB, uvFar, qx * farScale, qy * farScale);
    if (which == 0) {
      vec2 uvNear = (q - uShellNear.xy) * uShellNear.zw;
      vec2 inNear = min(uvNear, 1.0 - uvNear);
      float near = smoothstep(0.0, 0.03, min(inNear.x, inNear.y));
      if (near > 0.0) {
        a = mix(a, textureGrad(tShellNearA, uvNear, qx * uShellNear.zw, qy * uShellNear.zw), near);
        b = mix(b, textureGrad(tShellNearB, uvNear, qx * uShellNear.zw, qy * uShellNear.zw), near);
        vec2 uvClose = (q - uShellClose.xy) * uShellClose.zw;
        vec2 inClose = min(uvClose, 1.0 - uvClose);
        float close = smoothstep(0.0, 0.08, min(inClose.x, inClose.y));
        if (close > 0.0) {
          a = mix(a, textureGrad(tShellCloseA, uvClose, qx * uShellClose.zw, qy * uShellClose.zw), close);
          b = mix(b, textureGrad(tShellCloseB, uvClose, qx * uShellClose.zw, qy * uShellClose.zw), close);
        }
      }
    }
    // Until the painter has been (a moment after the first frame, longer the first time a browser meets its program),
    // a plain countryside of woods and fields of a few hundred metres, so the valleys never stand empty; the pictures
    // fade in over it.
    if (uShellPainted < 1.0) {
      float span = length(qx) + length(qy);
      float woods = smoothstep(0.5, 0.62, habFbm2(q / 700.0 + float(which) * 31.0));
      float tone = mix(habNoise2(q / 150.0 + 7.0), 0.5, smoothstep(20.0, 60.0, span));
      vec3 country = mix(mix(vec3(0.11, 0.16, 0.06), vec3(0.2, 0.19, 0.1), tone), vec3(0.05, 0.08, 0.035), woods);
      a = mix(vec4(country, 0.5), a, uShellPainted);
      b = mix(vec4(0.0, 0.0, 0.0, 1.0), b, uShellPainted);
    }

    // Lit by this valley's own sun and by everything else in the cylinder; the ground faces the axis.
    vec3 up = vec3(normalize(vec2(-vHabWorld.x, ${F(FLOOR_R)} - vHabWorld.y)), 0.0);
    vec3 sunDir = which == 0 ? uAirSuns[0] : which == 1 ? uAirSuns[1] : uAirSuns[2];
    float ndl = max(dot(up, sunDir), 0.0);
    float direct = a.a * 2.0;
    vec3 ambient = (uSky + uShellFill) * b.a;
    vec3 lit = a.rgb * (uSun * ndl * direct + ambient) * 0.3183;

    vec3 dir = normalize((vec4(vHabView, 0.0) * viewMatrix).xyz);
    float dist = length(vHabView);
    float shine = max(b.r, b.g);
    if (shine > 0.02) {
      // Water and glass mirror the cylinder overhead. Ripples tilt the mirror; far off, a pixel holds so many that they even out.
      float foot = length(qx) + length(qy);
      vec3 spinward = vec3(up.y, -up.x, 0.0);
      vec2 drift = uShellTime * vec2(0.35, 0.12);
      vec2 ripple = vec2(habNoise2(q * 0.55 + drift), habNoise2(q * 0.55 + 41.3 - drift.yx)) - 0.5;
      ripple += 0.5 * (vec2(habNoise2(q * 2.3 - drift * 2.0), habNoise2(q * 2.3 + 17.9 + drift.yx * 2.0)) - 0.5);
      ripple *= b.r * 0.11 / (1.0 + 0.6 * foot);
      vec3 n = normalize(up + spinward * ripple.x + vec3(0.0, 0.0, ripple.y));
      vec3 r = reflect(dir, n);
      r = normalize(r + up * max(0.03 - dot(r, up), 0.0));
      // Far off, the ripples a pixel holds tilt every way and hide one another: less of the grazing mirror survives.
      float fresnel = (0.02 + 0.98 * pow(1.0 - max(dot(-dir, n), 0.0), 5.0)) * (1.0 - 0.6 * smoothstep(2.0, 10.0, foot));
      // What the water mirrors, held below white: a mile of river picking up the glow round the sun is a bright line,
      // not a crack of lightning.
      vec3 mirrored = min(shellSeen(vHabWorld, r), vec3(0.35));
      // The sun's own glitter: tight close by, a broad sheen where the pixel averages many ripples.
      float tight = mix(900.0, 90.0, clamp(foot * 0.35, 0.0, 1.0));
      // Far off, a pixel's ripples face every way: the sun's glitter spreads into a faint sheen, not a line of light.
      float glint = pow(max(dot(r, sunDir), 0.0), tight) * (tight + 2.0) * 0.012 * clamp(direct, 0.0, 1.0) * mix(1.0, 0.025, clamp(foot * 0.3, 0.0, 1.0));
      vec3 mirror = mirrored * fresnel + uSun * glint;
      lit = mix(lit, lit * (1.0 - fresnel) + mirror, b.r);
      lit += (1.0 - b.r) * b.g * mirror * 0.7;
    }
    gl_FragColor = vec4(habAir(lit, dir, dist), 1.0);
  }
`;

/**
 * The light a level patch of the valley floor gets from everything but its
 * sun's own beam and three's sky light: the valleys overhead, the lit air, the
 * caps. Three's own materials get this from the park's environment picture;
 * the land's shader, which lights itself, is given the same so the two agree
 * where they meet at the foot of the hill.
 */
export function fillLight(sunLight: THREE.Color, skyLight: THREE.Color) {
  const land = landLit(sunLight, skyLight);
  const from = toPark(0, 0, 2);
  const dir = new THREE.Vector3();
  const sum = [0, 0, 0];
  // Evenly over the hemisphere, weighted by the cosine: rings of equal weight.
  const RINGS = 12;
  const SPOKES = 24;
  for (let i = 0; i < RINGS; i++) {
    const sinUp = Math.sqrt((i + 0.5) / RINGS);
    const cosUp = Math.sqrt(1 - sinUp * sinUp);
    for (let k = 0; k < SPOKES; k++) {
      const a = ((k + 0.5) / SPOKES) * 2 * Math.PI;
      dir.set(cosUp * Math.cos(a), sinUp, cosUp * Math.sin(a));
      const hit = hullAlong(from, dir);
      const tone = hit.part === 'land' ? 1 : hit.part === 'cap' ? (hit.z > 0 ? 1.5 : 0.3) : 0;
      const got = throughAir([land.r * tone, land.g * tone, land.b * tone], from, dir, hit.dist);
      for (let c = 0; c < 3; c++) sum[c] += got[c];
    }
  }
  const k = Math.PI / (RINGS * SPOKES);
  return new THREE.Color(sum[0] * k, sum[1] * k, sum[2] * k);
}

/** The radiance of sunlit land, on average: its tone under a sun 32° up and the sky. */
export function landLit(sunLight: THREE.Color, skyLight: THREE.Color) {
  const ndl = 0.53;
  return new THREE.Color(
    (LAND_TONE.r * (sunLight.r * ndl + skyLight.r)) / Math.PI,
    (LAND_TONE.g * (sunLight.g * ndl + skyLight.g)) / Math.PI,
    (LAND_TONE.b * (sunLight.b * ndl + skyLight.b)) / Math.PI
  );
}

const behind = new THREE.Color();
const seen = new THREE.Color();

/** habAir() of ./air, as numbers: a colour seen from `from` through `dist` metres of the park's air along `dir`. */
export function throughAir(colour: readonly number[], from: THREE.Vector3, dir: THREE.Vector3, dist: number) {
  airAlong(from, dir, dist, behind.setRGB(colour[0], colour[1], colour[2]), seen);
  return [seen.r, seen.g, seen.b];
}

/** Squares across a valley's 4.1 km (21.6 m each: the floor stays within 15 mm of the true curve) and along its 24 km. */
const ACROSS = 192;
const ALONG = 24;
/** How long the painted valleys take to fade in over the plain ones (s), unless they come within the park's first moments. */
const PAINT_FADE_S = 1.2;
const PAINT_UNSEEN_S = 0.5;

export function makeFarLand(sunLight: THREE.Color, skyLight: THREE.Color) {
  const geometry = stripsGeometry(landCentre, 0, ACROSS, ALONG);
  const uniforms = {
    ...AIR_UNIFORMS,
    uSun: { value: sunLight },
    uSky: { value: skyLight },
    uShellFill: { value: fillLight(sunLight, skyLight) },
    uShellLandLit: { value: landLit(sunLight, skyLight) },
    tShellFarA: { value: null as THREE.Texture | null },
    tShellFarB: { value: null as THREE.Texture | null },
    tShellNearA: { value: null as THREE.Texture | null },
    tShellNearB: { value: null as THREE.Texture | null },
    tShellCloseA: { value: null as THREE.Texture | null },
    tShellCloseB: { value: null as THREE.Texture | null },
    uShellNear: { value: new THREE.Vector4(NEAR.x0, NEAR.z0, 1 / NEAR.width, 1 / NEAR.depth) },
    uShellClose: { value: new THREE.Vector4(CLOSE.x0, CLOSE.z0, 1 / CLOSE.width, 1 / CLOSE.depth) },
    uShellPainted: { value: 0 },
    uShellTime: HAB.time
  };
  const material = new THREE.ShaderMaterial({ name: 'habitat-land', vertexShader: STRIP_VERTEX, fragmentShader: landFragment, uniforms });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'land';
  // The eye is inside it: always in view.
  mesh.frustumCulled = false;
  let shown = false;
  // How long the plain countryside has been on screen (s).
  let plain = 0;
  return {
    mesh,
    uniforms,
    /**
     * Show the painter's pictures: at once if they come with the park's first frames, else fading in over the plain
     * countryside the visitor has been looking at.
     */
    show(painted: Painted) {
      uniforms.tShellFarA.value = painted.farA;
      uniforms.tShellFarB.value = painted.farB;
      uniforms.tShellNearA.value = painted.nearA;
      uniforms.tShellNearB.value = painted.nearB;
      uniforms.tShellCloseA.value = painted.closeA;
      uniforms.tShellCloseB.value = painted.closeB;
      shown = true;
      if (plain < PAINT_UNSEEN_S) uniforms.uShellPainted.value = 1;
    },
    update(dt: number) {
      if (!shown) plain += dt;
      else if (uniforms.uShellPainted.value < 1) uniforms.uShellPainted.value = Math.min(1, uniforms.uShellPainted.value + dt / PAINT_FADE_S);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    }
  };
}

export type FarLand = ReturnType<typeof makeFarLand>;
