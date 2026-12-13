import * as THREE from 'three';
import { FLOOR_R } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import { PARK } from './park';
import { HAB, patchMaterial } from './shading';

// How the park's creatures are drawn: three's own lit materials, seen through
// the park's air (./shading), with their movement done in the vertex shader
// from a few numbers per creature written each frame (./life): the beat of a
// wing or a tail, how hard, how far a body bends into a turn. Colours are
// scene-linear albedo.

/**
 * three turns a vertex's normal for lighting before the vertex may be moved,
 * so a shader that bends or flaps a part turns the normal again itself.
 */
const renormal = (n: string) => /* glsl */ `
  #ifndef FLAT_SHADED
  {
    vec3 lifeN = ${n};
    #ifdef USE_INSTANCING
      mat3 lifeIm = mat3(instanceMatrix);
      lifeN /= vec3(dot(lifeIm[0], lifeIm[0]), dot(lifeIm[1], lifeIm[1]), dot(lifeIm[2], lifeIm[2]));
      lifeN = lifeIm * lifeN;
    #endif
    vNormal = normalize(normalMatrix * lifeN);
  }
  #endif
`;

const TURN_GLSL = /* glsl */ `
  vec2 lifeTurn(vec2 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  }
`;

/**
 * Swallows and buzzards. Per instance `aLifeFly`: the wing stroke's phase, how
 * much the wings beat (0 held out in a glide, 1 beating), which bird, and how
 * far the wings are swept back. The wings beat about the body's long axis,
 * the hand leading the arm, and fold back on the upstroke.
 */
export function birdMaterial() {
  return patchMaterial(new THREE.MeshStandardMaterial({ name: 'life-birds', vertexColors: true, roughness: 0.55, metalness: 0, side: THREE.DoubleSide }), {
    key: 'life-birds',
    vertexPars: /* glsl */ `
      attribute vec4 aLifeFly;
      attribute vec3 aLifeWing;
      ${TURN_GLSL}
    `,
    vertexTransform: /* glsl */ `
      if (abs(aLifeWing.z - aLifeFly.z) > 0.5) {
        // The other bird's half of the shape: folded away to nothing.
        transformed = vec3(0.0);
      } else if (aLifeWing.x > 0.5) {
        float lifeSide = transformed.x < 0.0 ? -1.0 : 1.0;
        float lifeWrist = aLifeWing.y;
        float lifeStroke = sin(aLifeFly.x);
        // The arm swings 40° either way of a slight dihedral; the hand leads it by a little.
        float lifeArm = 0.09 + aLifeFly.y * 0.7 * lifeStroke;
        float lifeHand = lifeArm + aLifeFly.y * (0.38 * sin(aLifeFly.x + 0.5) - 0.08) - 0.05 * aLifeFly.w;
        vec2 lifeP = vec2(abs(transformed.x), transformed.y);
        vec2 lifeNo = vec2(objectNormal.x * lifeSide, objectNormal.y);
        if (lifeP.x <= lifeWrist) {
          lifeP = lifeTurn(lifeP, lifeArm);
          lifeNo = lifeTurn(lifeNo, lifeArm);
        } else {
          lifeP = lifeTurn(vec2(lifeWrist, 0.0), lifeArm) + lifeTurn(vec2(lifeP.x - lifeWrist, lifeP.y), lifeHand);
          lifeNo = lifeTurn(lifeNo, lifeHand);
        }
        // On the upstroke the hand folds back; in a fast glide both wings are swept.
        float lifeFold = aLifeFly.y * max(0.0, cos(aLifeFly.x)) * 0.55 + aLifeFly.w * 0.35;
        transformed.z -= max(0.0, abs(transformed.x) - lifeWrist) * lifeFold;
        transformed.x = lifeSide * lifeP.x;
        transformed.y = lifeP.y;
        ${renormal('vec3(lifeNo.x * lifeSide, lifeNo.y, objectNormal.z)')}
      }
    `
  });
}

const KOI_GLSL = /* glsl */ `
  varying vec4 vLifeBody;
  varying vec4 vLifeKoi;
  varying float vLifeBed;
  uniform float uLifeTime;
  ${HAB_NOISE_GLSL}
  // Sunlight gathered by the ripples overhead into a moving net of bright lines a hand or so across, about 1 on average.
  float lifeCaustic(vec2 p) {
    vec2 a = p / 0.17 + vec2(uLifeTime * 0.21, uLifeTime * 0.13);
    vec2 b = p / 0.12 - vec2(uLifeTime * 0.17, -uLifeTime * 0.09) + 3.7;
    float line = 1.0 - abs(habNoise2(a) + habNoise2(b) - 1.0);
    return 0.45 + 2.2 * pow(line, 7.0);
  }
  // A koi's colours at a place on its body: along (0 snout, 1 tail), across, up, on a fin; and how metallic.
  vec3 lifeKoiColour(vec4 b, vec4 k, out float metal) {
    float s = b.x;
    float up = b.z;
    float fin = b.w;
    int pattern = int(k.x + 0.5);
    vec3 white = vec3(0.88, 0.86, 0.81);
    vec3 red = vec3(0.82, 0.07, 0.018);
    vec3 orange = vec3(0.96, 0.36, 0.03);
    vec3 gold = vec3(0.96, 0.67, 0.17);
    vec3 black = vec3(0.02, 0.02, 0.024);
    // Patches lie over the back, broken by the fish's own noise; flecks are smaller.
    vec2 q = vec2(s * 5.2, b.y * 1.5 + up * 0.6) + k.y * 7.31;
    float blot = habNoise2(q) * 0.65 + habNoise2(q * 2.3 + 4.1) * 0.35;
    float back = smoothstep(-0.45, 0.15, up) * step(0.03, s) * (1.0 - step(0.86, s));
    float fleck = habNoise2(vec2(s * 15.0, b.y * 5.0 + up * 2.0) + k.y * 3.7);
    metal = 0.0;
    vec3 c;
    if (pattern == 0) {
      // Kohaku: red on white.
      c = mix(white, red, smoothstep(0.49, 0.55, blot) * back);
    } else if (pattern == 1) {
      // Sanke: red on white, flecked with black.
      c = mix(white, red, smoothstep(0.52, 0.58, blot) * back);
      c = mix(c, black, smoothstep(0.7, 0.74, fleck) * back * step(0.16, s));
    } else if (pattern == 2) {
      c = orange;
    } else if (pattern == 3) {
      // Platinum: white, with a metallic sheen.
      c = white;
      metal = 0.5;
    } else if (pattern == 4) {
      c = gold;
      metal = 0.6;
    } else if (pattern == 5) {
      // Showa: black, with red and white.
      c = mix(black, red, smoothstep(0.5, 0.56, blot) * back);
      c = mix(c, white, smoothstep(0.56, 0.6, fleck) * (1.0 - 0.6 * back));
    } else {
      // Orange, flecked with black.
      c = mix(orange, black, smoothstep(0.68, 0.73, fleck) * back);
    }
    // A red cap on the head of a few kohaku (tancho).
    if (pattern == 0 && fract(k.y * 0.37) < 0.25) c = mix(c, red, 1.0 - smoothstep(0.035, 0.05, length(vec2(s - 0.09, (up - 0.75) * 0.1))));
    // Paler underneath.
    c = mix(c, white, smoothstep(-0.35, -0.85, up) * (1.0 - fin) * 0.75);
    // Fins are thin: paler and softer than the body.
    c = mix(c, mix(c, white, 0.4), fin);
    // Scales: a faint net, rows offset.
    vec2 sc = vec2(s * 46.0, (b.y * 0.5 + up) * 9.0);
    sc.x += 0.5 * mod(floor(sc.y), 2.0);
    c *= 1.0 - 0.1 * smoothstep(0.34, 0.5, length(fract(sc) - 0.5)) * (1.0 - fin) * step(0.1, s);
    // The eyes, a little behind the snout and above the middle of each side.
    float eye = 1.0 - smoothstep(0.7, 1.0, length(vec2((s - 0.075) / 0.014, (up - 0.4) / 0.22)));
    c = mix(c, vec3(0.012), eye * step(0.4, abs(b.y)) * (1.0 - fin));
    return c;
  }
`;

/**
 * Koi. Per vertex `aLifeBody` (see koiGeometry); per instance `aLifeSwim`:
 * the tail beat's phase, how hard, how much the body curves into a turn, and
 * the depth of water under the fish; `aLifeKoi`: its pattern and its own
 * number. They are drawn before the pond's surface and seen through it: the
 * pond's own pass then dims them for the full depth down to the bed and back,
 * so here they are dimmed for their own depth only, and given back most of
 * the rest.
 */
export function koiMaterial() {
  return patchMaterial(new THREE.MeshStandardMaterial({ name: 'life-koi', roughness: 0.34, metalness: 0, side: THREE.DoubleSide }), {
    key: 'life-koi',
    vertexPars: /* glsl */ `
      attribute vec4 aLifeBody;
      attribute vec4 aLifeSwim;
      attribute vec4 aLifeKoi;
      varying vec4 vLifeBody;
      varying vec4 vLifeKoi;
      varying float vLifeBed;
    `,
    vertexTransform: /* glsl */ `
      {
        float s = aLifeBody.x;
        // A wave runs down the body a body length long, swinging the tail most and the head hardly at all.
        float lifeEnv = 0.018 + 0.12 * s * s;
        float lifeK = 6.2832 / 1.05;
        float lifePh = lifeK * s - aLifeSwim.x;
        float lifeWave = aLifeSwim.y * lifeEnv * sin(lifePh);
        float lifeDWave = aLifeSwim.y * (0.24 * s * sin(lifePh) + lifeEnv * lifeK * cos(lifePh));
        // Turning, the body curls into the turn about its front third.
        float lifeC = s - 0.32;
        transformed.x += lifeWave - aLifeSwim.z * lifeC * lifeC;
        float lifeA = atan(-(lifeDWave - 2.0 * aLifeSwim.z * lifeC));
        float lifeCa = cos(lifeA);
        float lifeSa = sin(lifeA);
        ${renormal('vec3(objectNormal.x * lifeCa + objectNormal.z * lifeSa, objectNormal.y, -objectNormal.x * lifeSa + objectNormal.z * lifeCa)')}
        vLifeBody = aLifeBody;
        vLifeKoi = aLifeKoi;
        vLifeBed = aLifeSwim.w;
      }
    `,
    uniforms: { uLifeTime: HAB.time },
    fragmentPars: KOI_GLSL,
    fragmentAlbedo: /* glsl */ `
      float lifeMetal = 0.0;
      diffuseColor.rgb = lifeKoiColour(vLifeBody, vLifeKoi, lifeMetal);
      // The ripples' light plays over the back; the belly is in the fish's own shade.
      diffuseColor.rgb *= mix(1.0, lifeCaustic(habUnrolled(vHabWorld).xz), smoothstep(-0.3, 0.5, vLifeBody.z) * 0.85);
    `,
    fragmentSurface: /* glsl */ `
      metalnessFactor = lifeMetal;
      roughnessFactor = mix(roughnessFactor, 0.24, lifeMetal);
    `,
    fragmentFinal: /* glsl */ `
      {
        vec3 lifeAt = habUnrolled(vHabWorld);
        float lifeUnder = max(0.0, ${PARK.waterH.toFixed(3)} - lifeAt.y);
        vec3 lifeUp = vec3(normalize(vec2(-vHabWorld.x, ${FLOOR_R.toFixed(1)} - vHabWorld.y)), 0.0);
        float lifeFacing = max(dot(lifeUp, normalize(cameraPosition - vHabWorld)), 0.0);
        // Through its own depth of water: darker the deeper, the red going first.
        vec3 lifeKeep = exp(-lifeUnder * vec3(1.45, 1.2, 1.1));
        // The pond's pass takes out the light lost on the way to the bed and back (its own coefficients, per metre).
        float lifePath = vLifeBed * (inversesqrt(max(1.0 - (1.0 - lifeFacing * lifeFacing) * 0.5625, 0.05)) + 1.3);
        vec3 lifeBack = min(exp(vec3(0.6, 0.16, 0.23) * lifePath * 0.85), vec3(6.0));
        gl_FragColor.rgb *= lifeKeep * lifeBack;
      }
    `
  });
}

/**
 * Mallards. Per vertex their colours as drake and as duck; per instance
 * `aLifeDuck`: 1 for a duck (the brown hen), 0 for a drake.
 */
export function duckMaterial() {
  return patchMaterial(new THREE.MeshStandardMaterial({ name: 'life-ducks', roughness: 0.7, metalness: 0, side: THREE.DoubleSide }), {
    key: 'life-ducks',
    vertexPars: /* glsl */ `
      attribute vec3 aLifeDrake;
      attribute vec3 aLifeHen;
      attribute float aLifeDuck;
      varying vec3 vLifePlumage;
      varying float vLifeHen;
      varying vec3 vLifeLocal;
    `,
    vertexTransform: /* glsl */ `
      vLifePlumage = mix(aLifeDrake, aLifeHen, aLifeDuck);
      vLifeHen = aLifeDuck;
      vLifeLocal = position;
    `,
    fragmentPars: /* glsl */ `
      varying vec3 vLifePlumage;
      varying float vLifeHen;
      varying vec3 vLifeLocal;
      ${HAB_NOISE_GLSL}
    `,
    fragmentAlbedo: /* glsl */ `
      // A duck's brown is mottled, feather by feather.
      float lifeMottle = habNoise2(vLifeLocal.xz * 70.0 + vLifeLocal.y * 40.0);
      diffuseColor.rgb = vLifePlumage * mix(1.0, 0.65 + 0.7 * lifeMottle, vLifeHen);
    `
  });
}

/**
 * Butterflies and dragonflies: the wing atlas cut out by its alpha, a cell
 * per kind. Per instance `aLifeBug`: the wing stroke's phase, how much the
 * wings beat, which insect (0 butterfly, 1 dragonfly), and its atlas cell.
 * Beyond 30 m an insect shrinks away to nothing by 40 m: smaller than a pixel,
 * it would only sparkle.
 */
export function insectMaterial(atlas: THREE.Texture | null) {
  return patchMaterial(
    new THREE.MeshStandardMaterial({ name: 'life-insects', map: atlas, roughness: 0.62, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.5, alphaToCoverage: true }),
    {
      key: 'life-insects',
      vertexPars: /* glsl */ `
        attribute vec4 aLifeBug;
        attribute vec3 aLifePart;
        attribute float aLifeKind;
        varying float vLifeMembrane;
        varying float vLifeSolid;
        ${TURN_GLSL}
      `,
      vertexTransform: /* glsl */ `
        {
          vec3 lifeAt = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float lifeFade = 1.0 - smoothstep(30.0, 40.0, distance(lifeAt, cameraPosition));
          vLifeMembrane = 0.0;
          // The body is a few pixels across, where the atlas's thin strip for it has been averaged away: it is solid.
          vLifeSolid = aLifePart.x == 0.0 ? 1.0 : 0.0;
          if (abs(aLifeKind - aLifeBug.z) > 0.5 || lifeFade <= 0.0) {
            transformed = vec3(0.0);
          } else {
            if (aLifePart.x != 0.0) {
              float lifeSide = aLifePart.x;
              float lifeDragon = aLifeBug.z;
              // A dragonfly's hind wings beat a quarter of a stroke behind its fore wings.
              float lifePhase = aLifeBug.x + (1.0 - aLifePart.y) * 1.7 * lifeDragon;
              // A butterfly's wings clap from 80° up to 15° down, or lie open in a glide; a dragonfly's hardly move.
              float lifeAngle = mix(mix(0.17, 0.56 + 0.84 * sin(lifePhase), aLifeBug.y), 0.1 + 0.26 * sin(lifePhase), lifeDragon);
              vec2 lifeP = lifeTurn(vec2(abs(transformed.x), transformed.y - 0.0016), lifeAngle);
              transformed.x = lifeSide * lifeP.x;
              transformed.y = lifeP.y + 0.0016;
              vec2 lifeNo = lifeTurn(vec2(objectNormal.x * lifeSide, objectNormal.y), lifeAngle);
              ${renormal('vec3(lifeNo.x * lifeSide, lifeNo.y, objectNormal.z)')}
              vLifeMembrane = lifeDragon;
            }
            transformed *= lifeFade;
          }
          #ifdef USE_MAP
            vMapUv = vec2((mod(aLifeBug.w, 4.0) + uv.x) / 4.0, (floor(aLifeBug.w / 4.0) + uv.y) / 2.0);
          #endif
        }
      `,
      fragmentPars: /* glsl */ `
        varying float vLifeMembrane;
        varying float vLifeSolid;
      `,
      fragmentAlbedo: /* glsl */ `
        #ifdef USE_MAP
        {
          // Each mip level down, a wing's edge is averaged with the clear around it and its alpha
          // sinks under the cut: lift it a quarter per level, or an insect a few metres off would
          // thin to a speck and a dragonfly's wings vanish.
          vec2 lifeTexel = vMapUv * vec2(512.0, 256.0);
          vec2 lifeDx = dFdx(lifeTexel);
          vec2 lifeDy = dFdy(lifeTexel);
          float lifeMip = max(0.0, 0.5 * log2(max(dot(lifeDx, lifeDx), dot(lifeDy, lifeDy))));
          diffuseColor.a *= 1.0 + 0.25 * lifeMip;
        }
        #endif
        diffuseColor.a = max(diffuseColor.a, vLifeSolid);
      `,
      fragmentFinal: /* glsl */ `
        #ifdef USE_MAP
          // A dragonfly's wing is clear but for its veins: it covers a third of each pixel it is drawn on.
          if (vLifeMembrane > 0.5 && texture2D(map, vMapUv).a < 0.8) gl_FragColor.a = 0.32;
        #endif
      `
    }
  );
}

/** The balloons' colours: two each, with the pattern they are sewn in (see the shader). */
export const BALLOON_SCHEMES: [THREE.ColorRepresentation, THREE.ColorRepresentation][] = [
  ['#b3121a', '#f0e6c8'],
  ['#14286e', '#f2b51c'],
  ['#145a2c', '#efe9d6'],
  ['#f2651a', '#f7d23a'],
  ['#5a1a60', '#f2f0ec'],
  ['#2f78c8', '#f4f4f2'],
  ['#0d6a72', '#f39a1c']
];

/**
 * Balloons. Per vertex `aLifeGore` (see balloonGeometry); per instance its two
 * colours and its pattern. Nylon lets light through: with the sun behind it
 * an envelope glows like a lantern.
 */
export function balloonMaterial() {
  return patchMaterial(new THREE.MeshStandardMaterial({ name: 'life-balloons', roughness: 0.6, metalness: 0, side: THREE.DoubleSide }), {
    key: 'life-balloons',
    vertexPars: /* glsl */ `
      attribute vec3 aLifeGore;
      attribute vec3 aLifeColourA;
      attribute vec3 aLifeColourB;
      attribute float aLifeScheme;
      varying vec3 vLifeGore;
      varying vec3 vLifeA;
      varying vec3 vLifeB;
      varying float vLifeScheme;
    `,
    vertexTransform: /* glsl */ `
      vLifeGore = aLifeGore;
      vLifeA = aLifeColourA;
      vLifeB = aLifeColourB;
      vLifeScheme = aLifeScheme;
    `,
    fragmentPars: /* glsl */ `
      varying vec3 vLifeGore;
      varying vec3 vLifeA;
      varying vec3 vLifeB;
      varying float vLifeScheme;
      vec3 lifeBalloonColour() {
        float part = vLifeGore.z;
        if (part > 2.5) return vec3(0.025, 0.02, 0.018);
        if (part > 1.5) return vec3(0.05, 0.05, 0.055);
        if (part > 0.5) return vec3(0.28, 0.18, 0.09);
        float gore = floor(vLifeGore.x);
        float up = vLifeGore.y;
        int scheme = int(vLifeScheme + 0.5);
        float b;
        if (scheme == 0) b = mod(gore, 2.0);
        else if (scheme == 1) b = step(abs(up - 0.52 + abs(fract(vLifeGore.x * 0.5) - 0.5) * 0.14), 0.05);
        else if (scheme == 2) b = step(1.5, mod(gore, 4.0));
        else if (scheme == 3) b = mod(floor(up * 7.0), 2.0);
        else if (scheme == 4) b = max(mod(gore, 2.0), step(0.8, up));
        else if (scheme == 5) b = step(0.5, fract(up * 3.0 + vLifeGore.x / 8.0));
        else b = max(step(0.64, up), step(up, 0.2));
        // The skirt under the mouth is scorched dark by the burner.
        return mix(vLifeA, vLifeB, b) * (up < 0.0 ? 0.3 : 1.0);
      }
    `,
    fragmentAlbedo: /* glsl */ `
      diffuseColor.rgb = lifeBalloonColour();
    `,
    fragmentFinal: /* glsl */ `
      if (vLifeGore.z < 0.5) {
        vec3 lifeView = normalize(vHabWorld - cameraPosition);
        float lifeLantern = pow(max(dot(lifeView, uAirSuns[0]), 0.0), 4.0);
        gl_FragColor.rgb += diffuseColor.rgb * uAirLight * (0.01 + 0.06 * lifeLantern);
      }
    `
  });
}

type Ctx = CanvasRenderingContext2D;

/** Wing outlines in the wing's own square: along it from the root (0) to the tip (1), across from the hind edge (0) to the front (1). */
const FOREWING: [number, number][] = [[0, 0.92], [0.45, 0.98], [0.85, 0.93], [1, 0.8], [0.97, 0.55], [0.86, 0.22], [0.7, 0.05], [0.3, 0.04], [0.03, 0.2]];
const HINDWING: [number, number][] = [[0, 0.98], [0.5, 0.97], [0.9, 0.85], [1, 0.6], [0.92, 0.3], [0.7, 0.08], [0.4, 0.02], [0.12, 0.2], [0, 0.45]];
const DRAGON_FORE: [number, number][] = [[0, 0.82], [0.5, 0.95], [0.95, 0.9], [1, 0.6], [0.95, 0.28], [0.5, 0.12], [0, 0.18]];
const DRAGON_HIND: [number, number][] = [[0, 0.95], [0.5, 0.95], [0.95, 0.85], [1, 0.55], [0.93, 0.2], [0.4, 0.06], [0.1, 0.04], [0, 0.3]];

const CELL_PX = 128;

/**
 * The insects' wings, painted: a 512 × 256 atlas of eight 128 px cells, one
 * per kind: cabbage white, brimstone, red admiral, peacock, common blue,
 * painted lady, then two dragonflies (an emperor and a darter).
 */
export function wingAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = CELL_PX * 4;
  canvas.height = CELL_PX * 2;
  const g = canvas.getContext('2d');
  if (!g) return null;
  for (let cell = 0; cell < 8; cell++) paintCell(g, cell);
  const tex = new THREE.CanvasTexture(canvas);
  tex.name = 'life-wings';
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function paintCell(g: Ctx, cell: number) {
  const cx = (cell % 4) * CELL_PX;
  // Texture rows count up from the bottom; the canvas's from the top.
  const cy = (1 - Math.floor(cell / 4)) * CELL_PX;
  // A point in a cell's own square (U along, V up) to the canvas.
  const at = (U: number, V: number): [number, number] => [cx + U * CELL_PX, cy + (1 - V) * CELL_PX];
  const fore = (s: number, c: number) => at(0.1 + 0.9 * s, 0.5 + 0.5 * c);
  const hind = (s: number, c: number) => at(0.1 + 0.9 * s, 0.5 * c);
  const dragon = cell >= 6;

  const shape = (to: (s: number, c: number) => [number, number], outline: [number, number][]) => {
    g.beginPath();
    const pts = outline.map(([s, c]) => to(s, c));
    g.moveTo((pts[0][0] + pts[pts.length - 1][0]) / 2, (pts[0][1] + pts[pts.length - 1][1]) / 2);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const n = pts[(i + 1) % pts.length];
      g.quadraticCurveTo(p[0], p[1], (p[0] + n[0]) / 2, (p[1] + n[1]) / 2);
    }
    g.closePath();
  };
  const spot = (to: (s: number, c: number) => [number, number], s: number, c: number, r: number, colour: string) => {
    const [x, y] = to(s, c);
    g.fillStyle = colour;
    g.beginPath();
    g.ellipse(x, y, r * CELL_PX * 0.9, r * CELL_PX * 0.5, 0, 0, 2 * Math.PI);
    g.fill();
  };
  const band = (to: (s: number, c: number) => [number, number], pts: [number, number][], width: number, colour: string) => {
    g.strokeStyle = colour;
    g.lineWidth = width * CELL_PX;
    g.lineCap = 'round';
    g.beginPath();
    pts.forEach(([s, c], i) => {
      const [x, y] = to(s, c);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    g.stroke();
  };
  const wing = (to: (s: number, c: number) => [number, number], outline: [number, number][], base: string, pattern: () => void) => {
    g.save();
    shape(to, outline);
    g.fillStyle = base;
    g.fill();
    g.clip();
    pattern();
    g.restore();
  };

  // The body, down the cell's left edge: head at the top.
  const bodyTop = at(0, 1);
  const grad = g.createLinearGradient(0, bodyTop[1], 0, bodyTop[1] + CELL_PX);
  if (cell === 6) {
    grad.addColorStop(0, '#2f7f8a');
    grad.addColorStop(0.3, '#4f9a3a');
    grad.addColorStop(0.42, '#3d7fd0');
    grad.addColorStop(1, '#2a5fa8');
  } else if (cell === 7) {
    grad.addColorStop(0, '#7a3a20');
    grad.addColorStop(0.35, '#6a4022');
    grad.addColorStop(0.45, '#c2361c');
    grad.addColorStop(1, '#a32a16');
  } else {
    grad.addColorStop(0, '#2a221c');
    grad.addColorStop(0.4, '#3a3026');
    grad.addColorStop(1, '#1e1814');
  }
  g.fillStyle = grad;
  g.fillRect(cx, cy, CELL_PX * 0.08, CELL_PX);
  if (dragon) {
    // Rings on the abdomen.
    g.fillStyle = 'rgba(10, 10, 10, 0.6)';
    for (let k = 0; k < 8; k++) g.fillRect(cx, cy + CELL_PX * (0.45 + k * 0.07), CELL_PX * 0.08, 2);
  }

  if (dragon) {
    const membrane = cell === 6 ? 'rgba(214, 226, 230, 0.7)' : 'rgba(226, 214, 190, 0.7)';
    for (const [to, outline] of [[fore, DRAGON_FORE], [hind, DRAGON_HIND]] as const) {
      // Clear membrane at 70 % alpha (the shader thins it to a third), opaque veins and a dark stigma.
      g.save();
      shape(to, outline);
      g.fillStyle = membrane;
      g.fill();
      g.clip();
      g.strokeStyle = 'rgba(40, 36, 30, 1)';
      g.lineWidth = 1.2;
      for (let k = 1; k < 6; k++) band(to, [[0, k / 6], [1, 0.55 + (k / 6 - 0.5) * 0.6]], 0.008, 'rgba(40, 36, 30, 1)');
      for (let k = 1; k < 10; k++) band(to, [[k / 10, 0.05], [k / 10 + 0.03, 0.95]], 0.006, 'rgba(50, 46, 40, 1)');
      band(to, [[0, 0.92], [1, 0.85]], 0.02, 'rgba(30, 26, 20, 1)');
      if (cell === 7) spot(to, 0.06, 0.5, 0.06, 'rgba(200, 130, 40, 1)');
      spot(to, 0.86, 0.86, 0.035, 'rgba(60, 40, 20, 1)');
      g.restore();
    }
    return;
  }

  if (cell === 0) {
    // Cabbage white: cream, a grey-black tip to the forewing and a spot or two.
    wing(fore, FOREWING, '#f1efe2', () => {
      spot(fore, 0.95, 0.78, 0.17, '#3a3a38');
      spot(fore, 0.6, 0.42, 0.045, '#2c2c2a');
      spot(fore, 0.62, 0.18, 0.035, '#2c2c2a');
      spot(fore, 0, 0.5, 0.22, 'rgba(120, 120, 110, 0.35)');
    });
    wing(hind, HINDWING, '#f2eed8', () => spot(hind, 0, 0.6, 0.25, 'rgba(225, 215, 140, 0.6)'));
  } else if (cell === 1) {
    // Brimstone: sulphur yellow with a small orange spot on each wing.
    wing(fore, FOREWING, '#ecd848', () => spot(fore, 0.55, 0.55, 0.035, '#e08a20'));
    wing(hind, HINDWING, '#e6d44a', () => spot(hind, 0.5, 0.55, 0.04, '#e08a20'));
  } else if (cell === 2) {
    // Red admiral: near black, a red band across the forewing, white spots by its tip, red along the hindwing's edge.
    wing(fore, FOREWING, '#1c1612', () => {
      band(fore, [[0.42, 0.95], [0.62, 0.5], [0.72, 0.08]], 0.11, '#d2401c');
      spot(fore, 0.86, 0.82, 0.045, '#f2f0ea');
      spot(fore, 0.93, 0.62, 0.03, '#f2f0ea');
      spot(fore, 0.78, 0.68, 0.025, '#f2f0ea');
    });
    wing(hind, HINDWING, '#1c1612', () => band(hind, [[0.98, 0.78], [0.86, 0.3], [0.55, 0.06]], 0.09, '#d2401c'));
  } else if (cell === 3) {
    // Peacock: rust red, a big eye on each wing.
    wing(fore, FOREWING, '#8e2a12', () => {
      spot(fore, 0.86, 0.72, 0.16, '#e8c444');
      spot(fore, 0.86, 0.72, 0.11, '#3a58a8');
      spot(fore, 0.86, 0.72, 0.06, '#140e0a');
      spot(fore, 0.45, 0.88, 0.08, '#140e0a');
    });
    wing(hind, HINDWING, '#7e2410', () => {
      spot(hind, 0.75, 0.6, 0.17, '#101014');
      spot(hind, 0.75, 0.6, 0.11, '#4a64b4');
      spot(hind, 0.72, 0.62, 0.04, '#d8dce8');
    });
  } else if (cell === 4) {
    // Common blue: violet-blue with a dark rim and a white fringe.
    for (const [to, outline] of [[fore, FOREWING], [hind, HINDWING]] as const) {
      wing(to, outline, '#f4f4f0', () => {
        g.save();
        g.translate(...to(0.1, 0.5));
        g.scale(0.92, 0.88);
        g.translate(-to(0.1, 0.5)[0], -to(0.1, 0.5)[1]);
        shape(to, outline);
        g.fillStyle = '#2a2a3a';
        g.fill();
        g.translate(...to(0.1, 0.5));
        g.scale(0.94, 0.94);
        g.translate(-to(0.1, 0.5)[0], -to(0.1, 0.5)[1]);
        shape(to, outline);
        g.fillStyle = '#5c7ee2';
        g.fill();
        g.restore();
      });
    }
  } else {
    // Painted lady: salmon orange, a black tip with white spots, rows of black spots.
    wing(fore, FOREWING, '#e08a46', () => {
      spot(fore, 0.95, 0.75, 0.2, '#1a1410');
      spot(fore, 0.9, 0.82, 0.035, '#f4f0e8');
      spot(fore, 0.82, 0.66, 0.03, '#f4f0e8');
      spot(fore, 0.95, 0.6, 0.025, '#f4f0e8');
      band(fore, [[0.45, 0.7], [0.55, 0.35]], 0.05, '#1a1410');
    });
    wing(hind, HINDWING, '#de8644', () => {
      for (let k = 0; k < 4; k++) spot(hind, 0.82 - k * 0.12, 0.66 - k * 0.14, 0.03, '#1a1410');
    });
  }
}
