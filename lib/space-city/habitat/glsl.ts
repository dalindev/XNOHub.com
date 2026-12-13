// Shared GLSL for the park's shaders: repeatable noise, and a way to paint a
// surface from three sides so a pattern does not stretch on a cliff. Add
// HAB_NOISE_GLSL to a shader once (patchMaterial's fragmentPars or vertexPars);
// everything in it is named hab…, so a module's own functions should carry the
// module's name to keep clear of it.

export const HAB_NOISE_GLSL = /* glsl */ `
  float habHash1(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float habHash3(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  vec2 habHash2(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xx + q.yz) * q.zy);
  }
  // Smooth noise, 0 to 1, features one unit across.
  float habNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(habHash1(i), habHash1(i + vec2(1.0, 0.0)), f.x), mix(habHash1(i + vec2(0.0, 1.0)), habHash1(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float habNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = mix(mix(habHash3(i), habHash3(i + vec3(1.0, 0.0, 0.0)), f.x), mix(habHash3(i + vec3(0.0, 1.0, 0.0)), habHash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y);
    float b = mix(mix(habHash3(i + vec3(0.0, 0.0, 1.0)), habHash3(i + vec3(1.0, 0.0, 1.0)), f.x), mix(habHash3(i + vec3(0.0, 1.0, 1.0)), habHash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y);
    return mix(a, b, f.z);
  }
  // Layers of noise, each twice as fine and half as strong: 0 to 1.
  float habFbm2(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      sum += habNoise2(p) * amp;
      p = p * 2.03 + 17.1;
      amp *= 0.5;
    }
    return sum / 0.9375;
  }
  float habFbm3(vec3 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      sum += habNoise3(p) * amp;
      p = p * 2.03 + 17.1;
      amp *= 0.5;
    }
    return sum / 0.9375;
  }
  // Distance to the nearest of a scatter of points, one per unit cell (x), and that cell's own random number (y).
  vec2 habCells(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    float best = 8.0;
    float id = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        vec2 o = habHash2(i + g);
        float d = length(g + o - f);
        if (d < best) {
          best = d;
          id = habHash1(i + g + 7.7);
        }
      }
    }
    return vec2(best, id);
  }
  // How much each of the three axes shows on a surface with this normal: weights that sum to 1.
  vec3 habTriplanar(vec3 normal, float sharpness) {
    vec3 w = pow(abs(normal), vec3(sharpness));
    return w / (w.x + w.y + w.z);
  }
`;
