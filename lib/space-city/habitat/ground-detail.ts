import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { HAB_NOISE_GLSL } from './glsl';
import type { Quality } from './light';

// What the ground is made of, close to: five small pictures that repeat
// without a seam, drawn once by the graphics card when the park opens.
//
//   noise    two layered noises: the unevenness of everything, at any scale
//   turf     mown grass from above: blades 3 mm wide and a couple of centimetres long
//   stone    sawn granite: crystals a few millimetres across
//   pebble   packed stones: gravel bound in resin, or cobbles, by how large it is drawn
//   mulch    chips of bark
//
// Each holds, per texel: a tone (red), a second number of its own (green: a
// blade's or a stone's random number, or the second noise) and which way its
// surface leans (blue, alpha: a normal's x and y). Being pictures, they are
// filtered by the card as they recede: far off each is its own mean tone and
// lies flat, so nothing sparkles.

export type GroundTileName = 'noise' | 'turf' | 'stone' | 'pebble' | 'mulch';

/** How large each picture is on the ground where it is used at its own scale (m). */
export const TILE_M: Record<GroundTileName, number> = { noise: 1, turf: 1.28, stone: 1, pebble: 0.64, mulch: 1.28 };

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Noise that repeats every \`period\` cells, so a picture has no seam.
const TILE_GLSL = /* glsl */ `
  varying vec2 vUv;
  uniform float uSeed;
  ${HAB_NOISE_GLSL}
  float tileHash(vec2 cell, float period, float seed) {
    return habHash1(mod(cell, period) + seed * 37.0);
  }
  vec2 tileHash2(vec2 cell, float period, float seed) {
    return habHash2(mod(cell, period) + seed * 37.0);
  }
  // Smooth noise, about -0.7 to 0.7, features one cell across.
  float tileNoise(vec2 p, float period, float seed) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = dot(tileHash2(i, period, seed) * 2.0 - 1.0, f);
    float b = dot(tileHash2(i + vec2(1.0, 0.0), period, seed) * 2.0 - 1.0, f - vec2(1.0, 0.0));
    float c = dot(tileHash2(i + vec2(0.0, 1.0), period, seed) * 2.0 - 1.0, f - vec2(0.0, 1.0));
    float d = dot(tileHash2(i + vec2(1.0, 1.0), period, seed) * 2.0 - 1.0, f - vec2(1.0, 1.0));
    return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
  }
  // Layers of it, each twice as fine: about -0.6 to 0.6.
  float tileFbm(vec2 uv, float cells, float seed, int octaves, float gain) {
    float sum = 0.0;
    float amp = 1.0;
    float norm = 0.0;
    for (int o = 0; o < octaves; o++) {
      sum += tileNoise(uv * cells, cells, seed + float(o) * 5.0) * amp;
      norm += amp;
      amp *= gain;
      cells *= 2.0;
    }
    return sum / norm;
  }
`;

// Each drawing writes tone, its second number, and a height (blue) that the second pass turns into a lean.

const NOISE_FRAGMENT = /* glsl */ `
  ${TILE_GLSL}
  uniform int uOctaves;
  void main() {
    float a = tileFbm(vUv, 4.0, 1.0, uOctaves, 0.55);
    float b = tileFbm(vUv, 4.0, 2.0, uOctaves, 0.55);
    float tone = clamp(0.5 + a * 1.35, 0.0, 1.0);
    gl_FragColor = vec4(tone, clamp(0.5 + b * 1.35, 0.0, 1.0), tone, 1.0);
  }
`;

// Short strokes lying over one another: blades of grass (thin, tapering, lighter at the cut tip) or chips of bark
// (blunt, each at its own level). The loops' limits are uniforms so that the shader compiler leaves them as loops.
const STROKES_FRAGMENT = /* glsl */ `
  ${TILE_GLSL}
  uniform float uCells;
  uniform int uReach;
  uniform int uPerCell;
  uniform vec2 uLength;
  uniform vec2 uWidth;
  uniform float uLay;
  uniform float uSpread;
  uniform float uLift;
  uniform vec2 uTone;
  void main() {
    vec2 p = vUv * uCells;
    vec2 cell = floor(p);
    float top = 0.0;
    float tone = uTone.x;
    float own = 0.5;
    for (int y = -uReach; y <= uReach; y++) {
      for (int x = -uReach; x <= uReach; x++) {
        vec2 c = cell + vec2(float(x), float(y));
        for (int k = 0; k < uPerCell; k++) {
          float fk = float(k) * 3.0;
          vec2 r = tileHash2(c, uCells, uSeed + fk);
          vec2 r2 = tileHash2(c, uCells, uSeed + fk + 1.0);
          float turn = uLay + (r2.x - 0.5) * 2.0 * uSpread;
          vec2 dir = vec2(cos(turn), sin(turn));
          float len = mix(uLength.x, uLength.y, r2.y);
          vec2 d = p - (c + r);
          float t = clamp(dot(d, dir) / len, 0.0, 1.0);
          float off = length(d - dir * len * t);
          float w = mix(uWidth.x, uWidth.y, t);
          if (off > w) continue;
          vec2 r3 = tileHash2(c, uCells, uSeed + fk + 2.0);
          float rounded = 1.0 - (off * off) / (w * w);
          // The higher stroke hides the lower: a stroke's height is partly its own level, partly how far along it this is.
          float z = (0.08 + 0.92 * mix(r3.x, t, uLift)) * (0.7 + 0.3 * rounded);
          if (z > top) {
            top = z;
            tone = mix(uTone.x, 1.0, r3.y) * mix(1.0, 0.55 + 0.45 * t, uLift) * (0.75 + 0.25 * rounded);
            own = r3.y;
          }
        }
      }
    }
    gl_FragColor = vec4(tone, own, top, 1.0);
  }
`;

// Granite: crystals 3 to 4 mm across in three kinds (pale feldspar, grey quartz, black mica), clouded on the
// scale of a hand, the sawn face roughened by flame so each crystal stands a little proud or shy.
const STONE_FRAGMENT = /* glsl */ `
  ${TILE_GLSL}
  uniform float uCells;
  void main() {
    vec2 p = vUv * uCells;
    vec2 i = floor(p);
    vec2 f = fract(p);
    float near = 8.0;
    vec2 id = vec2(0.0);
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        float d = length(g + 0.15 + 0.7 * tileHash2(i + g, uCells, uSeed) - f);
        if (d < near) {
          near = d;
          id = i + g;
        }
      }
    }
    float kind = tileHash(id, uCells, uSeed + 1.0);
    float shade = tileHash(id, uCells, uSeed + 2.0);
    float crystal = kind < 0.14 ? 0.16 + 0.14 * shade : kind < 0.5 ? 0.46 + 0.16 * shade : 0.64 + 0.2 * shade;
    float cloud = tileFbm(vUv, 6.0, 4.0, 4, 0.5);
    float grain = tileNoise(vUv * 512.0, 512.0, 6.0);
    float tone = crystal * (1.0 + 0.25 * cloud) + 0.05 * grain;
    float height = 0.5 + 0.3 * (shade - 0.5) + 0.25 * grain + 0.2 * tileNoise(vUv * 96.0, 96.0, 8.0);
    gl_FragColor = vec4(tone, clamp(0.5 + cloud * 1.2, 0.0, 1.0), height, 1.0);
  }
`;

// Stones packed side by side: each a rounded dome of its own tone, a dark gap between.
const PEBBLE_FRAGMENT = /* glsl */ `
  ${TILE_GLSL}
  uniform float uCells;
  void main() {
    vec2 p = vUv * uCells;
    vec2 i = floor(p);
    vec2 f = fract(p);
    float f1 = 8.0;
    float f2 = 8.0;
    vec2 id = vec2(0.0);
    for (int y = -2; y <= 2; y++) {
      for (int x = -2; x <= 2; x++) {
        vec2 g = vec2(float(x), float(y));
        float d = length(g + tileHash2(i + g, uCells, uSeed) - f);
        if (d < f1) {
          f2 = f1;
          f1 = d;
          id = i + g;
        } else if (d < f2) {
          f2 = d;
        }
      }
    }
    float body = smoothstep(0.03, 0.2, f2 - f1);
    float level = tileHash(id, uCells, uSeed + 1.0);
    float shade = tileHash(id, uCells, uSeed + 2.0);
    float dome = body * (1.0 - 0.8 * f1 * f1) * (0.55 + 0.45 * level);
    float speck = tileNoise(p * 5.0, uCells * 5.0, 3.0);
    float tone = mix(0.16, 0.38 + 0.62 * shade, body) * (1.0 + 0.2 * speck);
    gl_FragColor = vec4(tone, tileHash(id, uCells, uSeed + 4.0), dome, 1.0);
  }
`;

// The second pass: which way the surface leans, from the heights round about. \`uRelief\` is how tall the tallest
// thing in the picture is, as a fraction of the picture's width.
const LEAN_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tDrawn;
  uniform float uTexel;
  uniform float uRelief;
  void main() {
    vec4 drawn = texture2D(tDrawn, vUv);
    float east = texture2D(tDrawn, vUv + vec2(uTexel, 0.0)).b - texture2D(tDrawn, vUv - vec2(uTexel, 0.0)).b;
    float north = texture2D(tDrawn, vUv + vec2(0.0, uTexel)).b - texture2D(tDrawn, vUv - vec2(0.0, uTexel)).b;
    vec3 normal = normalize(vec3(-vec2(east, north) * (0.5 * uRelief / uTexel), 1.0));
    gl_FragColor = vec4(drawn.r, drawn.g, normal.xy * (127.0 / 255.0) + 128.0 / 255.0);
  }
`;

interface Recipe {
  fragment: string;
  /** Texels across, at high quality. */
  size: number;
  /** The tallest thing in the picture, as a fraction of the picture's width. */
  relief: number;
  uniforms: Record<string, number | THREE.Vector2>;
}

const RECIPES: Record<GroundTileName, Recipe> = {
  noise: { fragment: NOISE_FRAGMENT, size: 512, relief: 0.02, uniforms: { uSeed: 1, uOctaves: 6 } },
  // Blades 8 to 24 mm long as seen from above, 3.2 mm wide at the foot, most lying within 70 degrees of one way, four
  // to every 8 mm square: a sward too dense to see the soil through.
  turf: {
    fragment: STROKES_FRAGMENT,
    size: 1024,
    relief: 0.006,
    uniforms: { uSeed: 3, uCells: 160, uReach: 3, uPerCell: 4, uLength: new THREE.Vector2(1, 3), uWidth: new THREE.Vector2(0.2, 0.07), uLay: 1.5708, uSpread: 1.25, uLift: 0.5, uTone: new THREE.Vector2(0.42, 0) }
  },
  stone: { fragment: STONE_FRAGMENT, size: 1024, relief: 0.0005, uniforms: { uSeed: 5, uCells: 288 } },
  // Stones 5 to 9 mm across where the picture is 64 cm wide.
  pebble: { fragment: PEBBLE_FRAGMENT, size: 1024, relief: 0.007, uniforms: { uSeed: 7, uCells: 90 } },
  // Chips 3 to 7 cm long and 1.5 cm wide, every way up.
  mulch: {
    fragment: STROKES_FRAGMENT,
    size: 1024,
    relief: 0.008,
    uniforms: { uSeed: 9, uCells: 36, uReach: 2, uPerCell: 3, uLength: new THREE.Vector2(0.8, 1.9), uWidth: new THREE.Vector2(0.24, 0.2), uLay: 0, uSpread: 3.1416, uLift: 0.12, uTone: new THREE.Vector2(0.22, 0) }
  }
};

const NAMES = Object.keys(RECIPES) as GroundTileName[];

export interface GroundTiles {
  textures: Record<GroundTileName, THREE.Texture>;
  /** Draw them. Until then they are blank, and the ground is plain. */
  bake(gl: THREE.WebGLRenderer): void;
  dispose(): void;
}

export function makeGroundTiles(quality: Quality): GroundTiles {
  const shrink = quality === 'low' ? 2 : 1;
  const targets = {} as Record<GroundTileName, THREE.WebGLRenderTarget>;
  const textures = {} as Record<GroundTileName, THREE.Texture>;
  for (const name of NAMES) {
    const size = RECIPES[name].size / shrink;
    const target = new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      // Most ground is seen at a low angle: without this it blurs a few metres from the feet.
      anisotropy: quality === 'high' ? 16 : quality === 'medium' ? 8 : 4
    });
    target.texture.name = `ground-${name}`;
    targets[name] = target;
    textures[name] = target.texture;
  }

  return {
    textures,
    bake(gl) {
      const was = gl.getRenderTarget();
      const quad = new FullScreenQuad();
      // Heights are kept finer than one part in 256 between the passes where the card can, or slopes come out in steps.
      const fine = gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float');
      const lean = new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: LEAN_FRAGMENT,
        uniforms: { tDrawn: { value: null }, uTexel: { value: 1 }, uRelief: { value: 1 } },
        depthTest: false,
        depthWrite: false
      });
      for (const name of NAMES) {
        const recipe = RECIPES[name];
        const size = targets[name].width;
        const drawn = new THREE.WebGLRenderTarget(size, size, {
          type: fine ? THREE.HalfFloatType : THREE.UnsignedByteType,
          depthBuffer: false,
          minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter,
          wrapS: THREE.RepeatWrapping,
          wrapT: THREE.RepeatWrapping
        });
        const draw = new THREE.ShaderMaterial({
          vertexShader: VERTEX,
          fragmentShader: recipe.fragment,
          uniforms: Object.fromEntries(Object.entries(recipe.uniforms).map(([key, value]) => [key, { value }])),
          depthTest: false,
          depthWrite: false
        });
        quad.material = draw;
        gl.setRenderTarget(drawn);
        quad.render(gl);
        lean.uniforms.tDrawn.value = drawn.texture;
        lean.uniforms.uTexel.value = 1 / size;
        lean.uniforms.uRelief.value = recipe.relief;
        quad.material = lean;
        gl.setRenderTarget(targets[name]);
        quad.render(gl);
        draw.dispose();
        drawn.dispose();
      }
      gl.setRenderTarget(was);
      lean.dispose();
      quad.dispose();
    },
    dispose() {
      for (const name of NAMES) targets[name].dispose();
    }
  };
}
