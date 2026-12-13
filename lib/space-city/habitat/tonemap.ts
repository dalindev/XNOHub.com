// The film's tone curve: three's ACES filmic (r187, tonemapping_pars_fragment),
// and its inverse.
//
// The park is rendered in scene-linear light and tone mapped once, at the end.
// The view of space through the windows comes from the main scene, which is
// already a finished picture (tone mapped, with shaders that write display
// colours straight out). To put it behind the park's air and bloom it is taken
// back through the curve to the light that would have made it, so the one tone
// map at the end returns it as it was.

type Rgb = [number, number, number];

// Column-major, as GLSL's mat3 takes them.
const IN = [0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777];
const OUT = [1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602];
const IN_INV = [1.764741, -0.147028, -0.036337, -0.675778, 1.160252, -0.162436, -0.088963, -0.013224, 1.198773];
const OUT_INV = [0.643038, 0.059269, 0.005962, 0.311187, 0.931436, 0.063929, 0.045775, 0.009295, 0.930118];
/** three's ACES is made brighter by this, for a bright room. */
const PRE = 0.6;
/** The curve tops out at 1.0165; above this the inverse runs away. */
const TOP = 0.985;

const mul = (m: number[], [r, g, b]: Rgb): Rgb => [
  m[0] * r + m[3] * g + m[6] * b,
  m[1] * r + m[4] * g + m[7] * b,
  m[2] * r + m[5] * g + m[8] * b
];
const fit = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const unfit = (y: number) => {
  const a = 1 - 0.983729 * y;
  const b = 0.0245786 - 0.432951 * y;
  const c = -(0.000090537 + 0.238081 * y);
  return (-b + Math.sqrt(Math.max(b * b - 4 * a * c, 0))) / (2 * a);
};
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Scene-linear light → display-linear colour (0 to 1), at `exposure`. */
export function aces(rgb: Rgb, exposure = 1): Rgb {
  const v = mul(IN, [(rgb[0] * exposure) / PRE, (rgb[1] * exposure) / PRE, (rgb[2] * exposure) / PRE]);
  return mul(OUT, [fit(v[0]), fit(v[1]), fit(v[2])]).map(clamp01) as Rgb;
}

/** Display-linear colour → the scene-linear light that tone maps to it at exposure 1. */
export function acesInverse(display: Rgb): Rgb {
  const y = mul(OUT_INV, display).map((x) => Math.max(0, Math.min(TOP, x)));
  return mul(IN_INV, [unfit(y[0]), unfit(y[1]), unfit(y[2])]).map((x) => Math.max(0, x) * PRE) as Rgb;
}

const mat3 = (m: number[]) => `mat3(${m.map((x) => x.toFixed(6)).join(', ')})`;

/** GLSL: habAces(), habAcesInverse(), and the sRGB transfer both ways. */
export const TONEMAP_GLSL = /* glsl */ `
  vec3 habFit(vec3 v) {
    return (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  }
  vec3 habAces(vec3 c) {
    return clamp(${mat3(OUT)} * habFit(${mat3(IN)} * (c / ${PRE.toFixed(1)})), 0.0, 1.0);
  }
  vec3 habAcesInverse(vec3 d) {
    vec3 y = clamp(${mat3(OUT_INV)} * d, 0.0, ${TOP.toFixed(3)});
    vec3 a = 1.0 - 0.983729 * y;
    vec3 b = 0.0245786 - 0.4329510 * y;
    vec3 c = -(0.000090537 + 0.238081 * y);
    vec3 v = (-b + sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
    return max(${mat3(IN_INV)} * v, 0.0) * ${PRE.toFixed(1)};
  }
  vec3 habToLinear(vec3 s) {
    return mix(s / 12.92, pow((s + 0.055) / 1.055, vec3(2.4)), step(0.04045, s));
  }
  vec3 habToSrgb(vec3 l) {
    return mix(l * 12.92, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, l));
  }
`;
