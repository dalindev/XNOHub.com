import * as THREE from 'three';
import { FLOOR_R } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import type { GroundTileName } from './ground-detail';
import { PLAN, WALK_STRETCHES } from './ground-plan';
import { PARK } from './park';
import { patchMaterial } from './shading';

// What the ground looks like, worked out for every pixel from the park's plan
// (./ground-plan: how far each point is from the walks, the gravel, the water
// and the rock) and five small pictures of what it is made of (./ground-detail).
// The plan is read between its texels as distances, so every edge (a slab's
// joint, the line of a kerb, the shore) is as sharp as the screen and is
// filtered to the size of the pixel, never sampled: nothing crawls or sparkles
// as it recedes. Real sizes throughout:
//
//   promenade   sawn granite in random-length courses 0.45 to 0.75 m deep, slabs 0.7 to 1.7 m long, 8 mm joints;
//               a soldier course 0.6 m wide along the rim; two dark bands 1.5 m wide where the benches and lamps
//               stand (v −6 and v 4.85); a kerb 0.4 m wide against the planting
//   walks       the same granite in courses across the walk, 0.2 m edging along both sides, mitred at the bends
//   gravel      resin-bound, stones 5 to 9 mm, a steel edging strip 10 mm wide along both sides
//   planting    bark mulch, chips 3 to 7 cm
//   lawn        mown in stripes 1.4 m wide (a ride-on mower's roller), clover in patches, worn by the paths,
//               darker and lusher within 5 m of the water, long and unmown at the foot of the rock
//   pond        pebbles 2 to 3 cm from 0.3 m above the waterline to about a metre in, then silt
//   rim wall    ashlar 5 m high under the rim, blocks 0.7 to 1.7 m long in courses 0.45 to 0.75 m high
//   bank        rough grass on the 1 in 1.8 slope down to the valley floor, straw-coloured in drifts

/** The pictures the ground's material reads, by name, and the plan as a texture. */
export type GroundMaps = Record<GroundTileName, THREE.Texture> & { plan: THREE.Texture };

const f = (x: number) => x.toFixed(4);
const O = PARK.outline;
const WALKS = WALK_STRETCHES.length;
/** The foot of the wall under the rim: 5 m down, half a metre out, where the bank's slope begins (see shape() in ./park). */
const WALL_FOOT_H = PARK.plateauH - 5 - 0.5 * 0.55;

const PARS = /* glsl */ `
  uniform sampler2D groundPlanMap;
  uniform sampler2D groundNoiseMap;
  uniform sampler2D groundTurfMap;
  uniform sampler2D groundStoneMap;
  uniform sampler2D groundPebbleMap;
  uniform sampler2D groundMulchMap;
  // Each straight stretch of the paved walks: where it starts and which way it runs (u, v, du, dv); its length, how far
  // along its walk it starts, half its width, and which of its ends are the walk's own (1 start, 2 end); the lines its
  // ends are cut along, as the directions square to them (start, end).
  uniform vec4 groundWalkA[${WALKS}];
  uniform vec4 groundWalkB[${WALKS}];
  uniform vec4 groundWalkC[${WALKS}];
  ${HAB_NOISE_GLSL}

  struct GroundAt {
    vec2 p;
    float h;
    vec2 dx;
    vec2 dy;
    float dist;
    // The line of sight along the ground (unit, u and v), and how flat it runs (1 level, 0 straight down).
    vec2 look;
    float graze;
    // Noise at four sizes: tone, a second tone, and the lean of its surface. n1 2.9 m, n2 13 m, n3 61 m, nf 0.83 m across.
    vec4 n1;
    vec4 n2;
    vec4 n3;
    vec4 nf;
    // Fades for detail by distance: millimetres (gone by 35 m) and the size of a slab (gone by 160 m).
    float near;
    float mid;
  };

  struct GroundLook {
    vec3 colour;
    float rough;
    vec2 tilt;
  };

  void groundAdd(inout GroundLook sum, GroundLook look, float w) {
    sum.colour += look.colour * w;
    sum.rough += look.rough * w;
    sum.tilt += look.tilt * w;
  }

  vec2 groundLean(vec4 t) {
    return t.ba * 2.00787 - 1.00787;
  }

  // One of the pictures, \`size\` metres across, filtered for this pixel whatever branch it is read in.
  vec4 groundTile(sampler2D map, vec2 p, float size, vec2 dx, vec2 dy) {
    vec4 t = textureGrad(map, p / size, dx / size, dy / size);
    return vec4(t.rg, groundLean(t));
  }

  // The same picture turned (cs: the cosine and sine of the turn) and shifted, with its lean turned back.
  vec4 groundTileTurned(sampler2D map, vec2 p, float size, vec2 cs, vec2 shift, vec2 dx, vec2 dy) {
    mat2 r = mat2(cs.x, cs.y, -cs.y, cs.x);
    vec4 t = textureGrad(map, r * p / size + shift, r * dx / size, r * dy / size);
    return vec4(t.rg, transpose(r) * groundLean(t));
  }

  // 0 to 1 across an edge at d = 0, over the footprint w of the pixel.
  float groundStep(float d, float w) {
    return clamp(0.5 + d / max(w, 1e-5), 0.0, 1.0);
  }

  // How much of a pixel w across, d from the middle of a line hw either side of it, the line covers.
  float groundLine(float d, float hw, float w) {
    d = abs(d);
    w = max(w, 1e-5);
    return clamp((min(d + 0.5 * w, hw) - max(d - 0.5 * w, -hw)) / w, 0.0, 1.0);
  }

  // Metres to the nearest multiple of \`step\`.
  float groundToGrid(float x, float step) {
    return abs(fract(x / step + 0.5) - 0.5) * step;
  }

  // Stripes one unit apart: the share of a pixel w wide at x that lies on the second half of a stripe.
  float groundSquareSum(float x) {
    return floor(x) * 0.5 + max(fract(x) - 0.5, 0.0);
  }
  float groundStripes(float x, float w) {
    w = max(w, 1e-4);
    return (groundSquareSum(x + 0.5 * w) - groundSquareSum(x - 0.5 * w)) / w;
  }

  // Metres inside the hilltop's outline (./park insideOutline), and the way out of it.
  vec2 groundCorner(vec2 p) {
    return abs(p - vec2(${f(O.u)}, ${f(O.v)})) - vec2(${f(O.halfU - O.corner)}, ${f(O.halfV - O.corner)});
  }
  float groundInside(vec2 p) {
    vec2 q = groundCorner(p);
    return ${f(O.corner)} - (length(max(q, 0.0)) + min(max(q.x, q.y), 0.0));
  }
  vec2 groundOutward(vec2 p) {
    vec2 q = groundCorner(p);
    vec2 s = sign(p - vec2(${f(O.u)}, ${f(O.v)}));
    if (q.x > 0.0 && q.y > 0.0) return normalize(q) * s;
    return q.x > q.y ? vec2(s.x, 0.0) : vec2(0.0, s.y);
  }
  // Metres along the rim, mirrored about the hilltop's middle: where along it a stone of the rim is.
  float groundRound(vec2 p) {
    vec2 q = groundCorner(p);
    if (q.x > 0.0 && q.y > 0.0) return ${f(O.halfV - O.corner)} + ${f(O.corner)} * atan(q.y, q.x);
    if (q.x > q.y) return q.y + ${f(O.halfV - O.corner)};
    return ${f(O.halfV - O.corner + (O.corner * Math.PI) / 2)} - q.x;
  }

  // Slabs in courses. \`across\` runs across the courses, which repeat 0.6, 0.45, 0.75 m deep; \`along\` runs along
  // them, a joint falling once in every 1.2 m, up to 0.25 m either side of the mark, so slabs are 0.7 to 1.7 m
  // long; each course starts about half a slab on from the last, so no joint runs on across two. Returns the metres
  // to the nearest joint across and along, and the course's and the slab's numbers.
  float groundJoint(float cell, float course, float seed) {
    return cell * 1.2 + (habHash1(vec2(cell + seed * 7.13, course * 1.37 + seed)) - 0.5) * 0.5;
  }
  vec4 groundBond(float along, float across, float seed) {
    float period = floor(across / 1.8);
    float fb = across - period * 1.8;
    float k = fb < 0.6 ? 0.0 : (fb < 1.05 ? 1.0 : 2.0);
    float lo = k < 0.5 ? 0.0 : (k < 1.5 ? 0.6 : 1.05);
    float hi = k < 0.5 ? 0.6 : (k < 1.5 ? 1.05 : 1.8);
    float course = period * 3.0 + k;
    float x = along + course * 0.6 + (habHash1(vec2(course, seed * 3.1)) - 0.5) * 0.4;
    float cell = floor(x / 1.2);
    float jm = groundJoint(cell, course, seed);
    float jn = groundJoint(cell + 1.0, course, seed);
    float slab = cell;
    float a = jm;
    float b = jn;
    if (x < jm) {
      slab = cell - 1.0;
      a = groundJoint(cell - 1.0, course, seed);
      b = jm;
    } else if (x >= jn) {
      slab = cell + 1.0;
      a = jn;
      b = groundJoint(cell + 2.0, course, seed);
    }
    return vec4(min(fb - lo, hi - fb), min(x - a, b - x), course, slab);
  }

  // The stretch of the paved walks (u, v) is on: x across it from one edge, y along its walk from the start, its
  // number (-1 for none), and how far inside its ends (m: at a bend, from the mitre; negative past the walk's end).
  vec4 groundWalkAt(vec2 p, out float off) {
    vec4 found = vec4(0.0, 0.0, -1.0, -1.0);
    float best = 1e9;
    off = 1e9;
    for (int i = 0; i < ${WALKS}; i++) {
      vec4 a = groundWalkA[i];
      vec4 b = groundWalkB[i];
      vec4 c = groundWalkC[i];
      vec2 rel = p - a.xy;
      float across = dot(rel, vec2(-a.w, a.z));
      float side = abs(across) - b.z;
      if (side > 1.0) continue;
      float within = min(dot(rel, c.xy), -dot(rel - a.zw * b.x, c.zw));
      float score = max(side, -within);
      if (score < best) {
        best = score;
        off = side;
        found = vec4(across + b.z, dot(rel, a.zw) + b.y, float(i), within);
      }
    }
    return found;
  }

  // Sawn granite: one slab \`id\`, its crystals read from the stone picture at its own place in it (uv, with uv's
  // change across the pixel), darkened by \`joint\` (the joint's share of the pixel) and by \`grime\` beside it.
  GroundLook groundGranite(GroundAt g, vec2 uv, vec2 dx, vec2 dy, vec2 id, float joint, float grime, vec3 stone, float rough) {
    float r1 = habHash1(id * vec2(1.0, 7.31) + 0.17);
    float r2 = habHash1(id * vec2(3.7, 1.13) + 5.3);
    float r3 = habHash1(id * vec2(0.71, 2.9) + 9.1);
    vec4 grain = groundTile(groundStoneMap, uv + vec2(r1, r2) * 31.0, 1.0, dx, dy);
    vec3 c = stone * (0.6 + 0.75 * grain.x) * (0.95 + 0.1 * r1);
    // One quarry, but no two slabs quite the same: a little warmer or cooler, and now and then one from another batch.
    c *= mix(vec3(1.02, 1.0, 0.97), vec3(0.98, 0.997, 1.02), r2);
    c *= r3 < 0.05 ? 0.88 : 1.0;
    c *= 1.0 - 0.3 * grime;
    c = mix(c, vec3(0.075, 0.07, 0.062), joint);
    GroundLook look;
    look.colour = c;
    look.rough = mix(rough + 0.12 * (r2 - 0.5), 0.95, joint);
    // Each slab bedded a fraction of a degree off level, so they catch the low sun one by one.
    look.tilt = (vec2(r1, r3) - 0.5) * 0.014 * g.mid + grain.zw * 0.5 * g.near;
    return look;
  }

  // Joints of 8 mm, and grime two fingers wide beside them; far off, their average over the slabs.
  const float GROUND_JOINT = 0.004;
  vec2 groundJoints(float a, float wa, float b, float wb, float spacing) {
    float joint = max(groundLine(a, GROUND_JOINT, wa), groundLine(b, GROUND_JOINT, wb));
    float grime = max(groundLine(a, 0.02, wa), groundLine(b, 0.02, wb));
    float far = smoothstep(0.15, 0.6, max(wa, wb));
    return mix(vec2(joint, grime), vec2(2.0 * GROUND_JOINT, 0.04) / spacing, far);
  }

  const vec3 GROUND_GRANITE = vec3(0.37, 0.355, 0.33);
  const vec3 GROUND_DARK = vec3(0.12, 0.118, 0.114);
  const vec3 GROUND_KERB = vec3(0.28, 0.272, 0.256);

  GroundLook groundPromenade(GroundAt g) {
    float v = g.p.y;
    float wu = abs(g.dx.x) + abs(g.dy.x);
    float wv = abs(g.dx.y) + abs(g.dy.y);
    vec2 jg;
    vec2 id;
    vec3 stone = GROUND_GRANITE;
    float rough = 0.5;
    if (v > 5.6) {
      // The kerb against the planting: blocks 0.4 m deep and a metre long.
      jg = groundJoints(groundToGrid(g.p.x, 1.0), wu, v - 5.6, wv, 0.7);
      id = vec2(floor(g.p.x), 91.0);
      stone = GROUND_KERB;
      rough = 0.62;
    } else if (v > 4.1 || (v > -6.75 && v < -5.25)) {
      // The dark bands where the benches, lamps and planters stand: slabs 0.75 m square, each course half a slab on.
      float b0 = v > 0.0 ? 4.1 : -6.75;
      float course = floor((v - b0) / 0.75);
      float x = g.p.x + course * 0.375;
      jg = groundJoints(groundToGrid(v - b0, 0.75), wv, groundToGrid(x, 0.75), wu, 0.75);
      id = vec2(floor(x / 0.75), course + b0 * 10.0);
      stone = GROUND_DARK;
      rough = 0.42;
    } else {
      vec4 bond = groundBond(g.p.x, v + 8.4, 1.0);
      float edge = min(bond.x, min(abs(v + 6.75), min(abs(v + 5.25), abs(v - 4.1))));
      jg = groundJoints(edge, wv, bond.y, wu, 0.8);
      id = bond.zw;
      // The middle of the walk is polished a little by feet.
      rough -= 0.1 * (1.0 - smoothstep(1.5, 4.5, abs(v + 0.5)));
    }
    GroundLook look = groundGranite(g, g.p, g.dx, g.dy, id, jg.x, jg.y, stone, rough);
    // Wear and grime in drifts a few metres across.
    look.colour *= 0.94 + 0.12 * g.n2.x;
    return look;
  }

  // The course along the rim: slabs 0.6 m across it and 0.3 m along it, set on edge like a soldier course.
  GroundLook groundRimCourse(GroundAt g, float inside, float s, float ws, float wi) {
    vec2 jg = groundJoints(groundToGrid(s, 0.3), ws, inside - 0.6, wi, 0.4);
    GroundLook look = groundGranite(g, g.p, g.dx, g.dy, vec2(floor(s / 0.3), 57.0), jg.x, jg.y, GROUND_KERB, 0.65);
    return look;
  }

  GroundLook groundWalk(GroundAt g, vec4 at) {
    int i = int(at.z + 0.5);
    vec4 a = groundWalkA[i];
    vec4 b = groundWalkB[i];
    vec2 side = vec2(-a.w, a.z);
    float wx = abs(dot(g.dx, side)) + abs(dot(g.dy, side));
    float wy = abs(dot(g.dx, a.zw)) + abs(dot(g.dy, a.zw));
    float width = 2.0 * b.z;
    float edge = min(at.x, width - at.x);
    vec2 jg;
    vec2 id;
    vec3 stone = GROUND_GRANITE;
    float rough = 0.52;
    if (edge < 0.2) {
      // Edging 0.2 m wide in lengths of 0.9 m.
      jg = groundJoints(edge - 0.2, wx, groundToGrid(at.y, 0.9), wy, 0.5);
      id = vec2(floor(at.y / 0.9), at.x < b.z ? 11.0 : 12.0) + at.z * 31.0;
      stone = GROUND_KERB;
      rough = 0.7;
    } else {
      vec4 bond = groundBond(at.x - 0.2, at.y, 3.0 + at.z);
      jg = groundJoints(min(bond.x, edge - 0.2), wy, bond.y, wx, 0.8);
      id = bond.zw + at.z * 17.0;
    }
    // Where two stretches meet the slabs are cut along the mitre, and the walk ends in a joint where it meets the promenade.
    float wm = wx + wy;
    jg = max(jg, vec2(groundLine(at.w, GROUND_JOINT, wm), groundLine(at.w, 0.02, wm)) * (1.0 - smoothstep(0.15, 0.6, wm)));
    return groundGranite(g, g.p, g.dx, g.dy, id, jg.x, jg.y, stone, rough);
  }

  GroundLook groundGravel(GroundAt g, float off, float woff) {
    vec4 a = groundTile(groundPebbleMap, g.p, 0.64, g.dx, g.dy);
    vec4 b = groundTileTurned(groundPebbleMap, g.p, 0.53, vec2(0.6, 0.8), vec2(0.21, 0.57), g.dx, g.dy);
    vec4 t = mix(a, b, smoothstep(0.35, 0.65, g.n1.y));
    // Golden flint, grey granite and a few brown stones, bound in clear resin.
    vec3 stone = t.y < 0.35 ? vec3(0.42, 0.4, 0.37) : (t.y < 0.82 ? vec3(0.5, 0.41, 0.28) : vec3(0.36, 0.28, 0.19));
    vec3 c = stone * (0.22 + 0.9 * t.x) * (0.9 + 0.2 * g.n2.y);
    // Drifts of fine dust and patches where the resin has worn and the stones show paler.
    c *= 0.88 + 0.24 * smoothstep(0.25, 0.75, g.n1.x * 0.6 + g.nf.y * 0.4);
    // Fine dirt gathers along the edging.
    c *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.06, -off));
    GroundLook look;
    look.colour = c;
    look.rough = mix(0.82, 0.5, smoothstep(0.35, 0.7, t.x));
    look.tilt = t.zw * 0.8 * g.near;
    // The steel edging: 10 mm of dark, weathered steel flush with the gravel.
    float steel = groundLine(off + 0.005, 0.005, woff);
    look.colour = mix(look.colour, vec3(0.05, 0.038, 0.03), steel);
    look.rough = mix(look.rough, 0.45, steel);
    return look;
  }

  GroundLook groundMulch(GroundAt g) {
    vec4 a = groundTile(groundMulchMap, g.p, 1.28, g.dx, g.dy);
    vec4 b = groundTileTurned(groundMulchMap, g.p, 1.07, vec2(-0.6, 0.8), vec2(0.5, 0.25), g.dx, g.dy);
    vec4 t = mix(a, b, smoothstep(0.35, 0.65, g.n1.x));
    vec3 chip = mix(vec3(0.14, 0.085, 0.048), vec3(0.085, 0.056, 0.036), t.y);
    vec3 c = mix(vec3(0.02, 0.014, 0.01), chip, smoothstep(0.18, 0.55, t.x)) * (0.75 + 0.5 * t.x);
    c *= 0.85 + 0.3 * g.n2.x;
    // Older mulch weathers grey; fresh chips are redder.
    c = mix(c, vec3(dot(c, vec3(0.4, 0.4, 0.2))) * vec3(1.0, 0.95, 0.88), smoothstep(0.55, 0.8, g.n1.y) * 0.5);
    GroundLook look;
    look.colour = c;
    look.rough = 0.9;
    look.tilt = t.zw * g.near + groundLean(g.n1) * 0.05 * g.mid;
    return look;
  }

  // The pond's bed, and the pebbles of its margin above the water (wet: metres inside the water's edge).
  GroundLook groundBed(GroundAt g, float wet) {
    vec4 t = groundTile(groundPebbleMap, g.p, 2.2, g.dx, g.dy);
    vec3 silt = vec3(0.085, 0.074, 0.05) * (0.8 + 0.4 * g.n1.x);
    silt = mix(silt, vec3(0.045, 0.07, 0.032), smoothstep(0.5, 0.8, g.n2.y) * 0.6);
    vec3 stones = mix(vec3(0.05, 0.045, 0.036), vec3(0.34, 0.31, 0.26) * mix(vec3(1.0), vec3(1.1, 0.95, 0.8), t.y), smoothstep(0.2, 0.9, t.x));
    float pebbly = (1.0 - smoothstep(0.3, 1.2, wet + 0.6 * (g.n1.y - 0.5))) * smoothstep(0.3, 0.45, t.x);
    GroundLook look;
    look.colour = mix(silt, stones, pebbly);
    look.rough = mix(0.85, 0.6, pebbly);
    look.tilt = t.zw * pebbly * g.near + groundLean(g.n1) * 0.06 * g.mid;
    return look;
  }

  // Stony soil where the rock runs under the lawn: small stones half buried, a little moss.
  GroundLook groundSoil(GroundAt g) {
    vec4 t = groundTile(groundPebbleMap, g.p, 1.6, g.dx, g.dy);
    vec3 soil = vec3(0.08, 0.064, 0.045) * (0.8 + 0.4 * g.nf.x);
    vec3 stone = vec3(0.3, 0.28, 0.25) * (0.45 + 0.6 * t.x);
    float stones = smoothstep(0.45, 0.7, t.x) * smoothstep(0.3, 0.6, g.n1.x);
    vec3 c = mix(soil, stone, stones);
    c = mix(c, vec3(0.05, 0.075, 0.024), smoothstep(0.45, 0.75, g.n1.y) * 0.6);
    GroundLook look;
    look.colour = c;
    look.rough = 0.9;
    look.tilt = t.zw * stones * g.near + groundLean(g.nf) * 0.15 * g.near;
    return look;
  }

  // Mown grass. \`turf\` is the picture read at its own size already; \`worn\` beside a path, \`damp\` by the water,
  // \`rough\` towards the foot of the rock, where the mower does not go.
  GroundLook groundLawn(GroundAt g, vec4 turf, float worn, float damp, float rough) {
    vec4 b = groundTileTurned(groundTurfMap, g.p, 0.97, vec2(0.8, 0.6), vec2(0.37, 0.71), g.dx, g.dy);
    float m = smoothstep(0.3, 0.7, g.n1.x);
    float tone = mix(turf.x, b.x, m);
    vec2 lean = mix(turf.zw, b.zw, m);
    // The sward: shade between the blades, a little yellow at the cut tips, tufts and thinner places a few
    // centimetres across.
    vec3 c = vec3(0.105, 0.186, 0.036) * (0.8 + 0.32 * smoothstep(0.35, 1.0, tone));
    c *= mix(vec3(1.0), vec3(1.08, 1.0, 0.82), smoothstep(0.75, 1.0, tone));
    c *= 0.86 + 0.28 * g.nf.x;
    // Seen low across the lawn, the sides of the blades hide the shade between them: lighter, a little yellower.
    c *= mix(vec3(1.0), vec3(1.16, 1.12, 0.98), pow(g.graze, 6.0));
    // Drifts a little drier and yellower, others lusher, from a metre to tens of metres across.
    float dry = smoothstep(0.45, 0.85, g.n3.x * 0.7 + g.n2.x * 0.3);
    c *= mix(vec3(1.0), vec3(1.3, 1.1, 0.9), dry * 0.55);
    c *= mix(1.0, 0.84, smoothstep(0.5, 0.8, g.n2.y));
    // White clover in patches: a darker, slightly bluer green, its round leaves smoother than the blades.
    float clover = smoothstep(0.64, 0.72, g.n1.x * 0.8 + g.nf.y * 0.2);
    c = mix(c, vec3(0.08, 0.165, 0.045) * (0.75 + 0.4 * tone), clover * 0.45);
    // Stripes: the grass laid one way, then the other, by the mower's roller; light where it lies away from the eye.
    float x = (g.p.x + 0.2 * (g.n2.x - 0.5)) / 2.8;
    float w = (abs(g.dx.x) + abs(g.dy.x) + 0.06) / 2.8;
    float lay = (groundStripes(x, w) * 2.0 - 1.0) * (1.0 - rough);
    float facing = lay * g.look.y * g.graze;
    c *= 1.0 + 0.13 * facing;
    // Worn beside the paths: thinner, yellower, soil showing through in places.
    c = mix(c, vec3(0.15, 0.16, 0.07) * (0.7 + 0.6 * tone), worn * 0.55);
    float bare = worn * 0.6 * smoothstep(0.6, 0.78, g.n1.y * 0.7 + g.nf.x * 0.3);
    c = mix(c, vec3(0.1, 0.075, 0.048) * (0.7 + 0.5 * g.nf.y), bare);
    // Damp by the water: darker and richer.
    c *= mix(vec3(1.0), vec3(0.78, 0.88, 0.78), damp);
    // Long grass going to seed at the rock's foot.
    c = mix(c, mix(vec3(0.07, 0.1, 0.035), vec3(0.24, 0.23, 0.12), tone) * (0.8 + 0.4 * g.n1.y), rough * 0.75);
    GroundLook look;
    look.colour = c;
    look.rough = 0.9 - 0.07 * max(facing, 0.0);
    look.tilt = lean * (0.5 + rough) * (1.0 - 0.5 * clover) * g.near + groundLean(g.n1) * 0.25 * g.mid + groundLean(g.nf) * 0.1 * rough * g.near;
    return look;
  }

  // Rough grass on the bank below the rim: blades twice as long as the lawn's, tussocks, drifts of straw.
  GroundLook groundBank(GroundAt g) {
    vec4 a = groundTile(groundTurfMap, g.p, 2.9, g.dx, g.dy);
    vec4 b = groundTileTurned(groundTurfMap, g.p, 2.2, vec2(0.28, 0.96), vec2(0.5, 0.1), g.dx, g.dy);
    float m = smoothstep(0.3, 0.7, g.n1.x);
    float tone = mix(a.x, b.x, m);
    vec3 green = mix(vec3(0.03, 0.055, 0.016), vec3(0.1, 0.18, 0.045), tone);
    vec3 straw = mix(vec3(0.08, 0.068, 0.035), vec3(0.3, 0.26, 0.13), tone);
    float dry = smoothstep(0.4, 0.75, g.n2.x * 0.6 + g.n3.y * 0.4);
    vec3 c = mix(green, straw, dry * 0.6);
    // Darker, bluer patches of clover and vetch; brighter young grass.
    c = mix(c, vec3(0.04, 0.085, 0.035) * (0.6 + 0.8 * tone), smoothstep(0.6, 0.8, g.n2.y) * 0.7);
    c *= mix(vec3(1.0), vec3(1.15, 1.2, 0.9), smoothstep(0.55, 0.85, g.n3.x) * 0.6);
    // Tussocks half a metre across, dark between, and clumps within them.
    c *= 0.62 + 0.75 * smoothstep(0.2, 0.8, g.n1.y);
    c *= 0.7 + 0.6 * smoothstep(0.25, 0.75, g.nf.y);
    GroundLook look;
    look.colour = c;
    look.rough = 0.95;
    look.tilt = mix(a.zw, b.zw, m) * g.near + groundLean(g.n1) * 0.4 * g.mid + groundLean(g.nf) * 0.3 * g.near;
    return look;
  }

  // The wall under the rim: ashlar in courses from the top, the same granite as the kerbs; damp and green at its foot.
  GroundLook groundWall(GroundAt g, float s, float ws, float wh, vec2 dx, vec2 dy) {
    float down = ${f(PARK.plateauH)} - g.h;
    vec4 bond = groundBond(s, down, 5.0);
    vec2 jg = groundJoints(bond.x, wh, bond.y, ws, 0.8);
    GroundLook look = groundGranite(g, vec2(s, g.h), dx, dy, bond.zw + 300.0, jg.x, jg.y, GROUND_KERB, 0.75);
    float foot = 1.0 - smoothstep(0.0, 0.6, g.h - ${f(WALL_FOOT_H)} + 0.3 * (g.nf.x - 0.5));
    look.colour *= mix(vec3(1.0), vec3(0.5, 0.56, 0.42), foot);
    return look;
  }
`;

const ALBEDO = /* glsl */ `
  vec3 grUhv = habUnrolled(vHabWorld);
  GroundAt grAt;
  grAt.p = grUhv.xz;
  grAt.h = grUhv.y;
  grAt.dx = dFdx(grAt.p);
  grAt.dy = dFdy(grAt.p);
  grAt.dist = length(vHabView);
  float grA = grAt.p.x / ${f(FLOOR_R)};
  vec3 grSight = normalize(vHabWorld - cameraPosition);
  vec2 grFlat = vec2(dot(grSight, vec3(cos(grA), sin(grA), 0.0)), grSight.z);
  grAt.graze = clamp(length(grFlat), 0.0, 1.0);
  grAt.look = grFlat / max(length(grFlat), 1e-4);
  // Each size of noise turned its own way, so that no trace of the lattice it was drawn on lines up with the
  // paths, the stripes or another size; the leans are turned back.
  mat2 grR1 = mat2(0.866, 0.5, -0.5, 0.866);
  mat2 grR2 = mat2(0.423, -0.906, 0.906, 0.423);
  mat2 grRf = mat2(0.97, 0.243, -0.243, 0.97);
  grAt.n1 = texture2D(groundNoiseMap, grR1 * grAt.p / 2.9);
  grAt.n1.ba = (transpose(grR1) * groundLean(grAt.n1) + 1.00787) / 2.00787;
  grAt.n2 = texture2D(groundNoiseMap, grR2 * grAt.p / 13.0 + 0.31);
  grAt.n3 = texture2D(groundNoiseMap, grR1 * grAt.p / 61.0 + 0.67);
  grAt.nf = texture2D(groundNoiseMap, grRf * grAt.p / 0.83 + 0.13);
  grAt.nf.ba = (transpose(grRf) * groundLean(grAt.nf) + 1.00787) / 2.00787;
  grAt.near = 1.0 - smoothstep(8.0, 35.0, grAt.dist);
  grAt.mid = 1.0 - smoothstep(40.0, 160.0, grAt.dist);

  // The plan: outside the walks, outside the gravel, inside the water, outside the rock (m).
  vec4 grPlan = texture2D(groundPlanMap, (grAt.p - vec2(${f(PLAN.u0)}, ${f(PLAN.v0)})) * vec2(${f(1 / (PLAN.width * PLAN.texelM))}, ${f(1 / (PLAN.height * PLAN.texelM))}));
  vec4 grW = fwidth(grPlan);
  float grInside = groundInside(grAt.p);
  float grWi = fwidth(grInside);
  float grS = groundRound(grAt.p);
  float grWs = fwidth(grS);
  float grWh = fwidth(grAt.h);
  vec2 grWallDx = vec2(dFdx(grS), dFdx(grAt.h));
  vec2 grWallDy = vec2(dFdy(grS), dFdy(grAt.h));
  float grWv = abs(grAt.dx.y) + abs(grAt.dy.y);
  // The lawn's blades, read here because they also break the edges where grass meets anything else.
  vec4 grTurf = groundTile(groundTurfMap, grAt.p, 1.28, grAt.dx, grAt.dy);
  float grFuzz = 0.035 * grTurf.x + 0.03 * (grAt.nf.x - 0.5);

  GroundLook grLook = GroundLook(vec3(0.0), 0.0, vec2(0.0));
  float grWall = 0.0;
  if (grInside < 0.0) {
    // Off the hilltop: the wall under the rim, then the bank, with grass against the wall's foot.
    grWall = groundStep(grInside + 0.5, grWi) * groundStep(grAt.h - ${f(WALL_FOOT_H)} - 0.06 * grAt.nf.y, grWh + 0.01);
    if (grWall > 0.002) groundAdd(grLook, groundWall(grAt, grS, grWs, grWh, grWallDx, grWallDy), grWall);
    if (grWall < 0.998) groundAdd(grLook, groundBank(grAt), 1.0 - grWall);
  } else {
    // Layer by layer from the top: each takes its share of what the layers above it left.
    float left = 1.0;
    float share;
    float wet = grPlan.z;
    share = groundStep(wet, grW.z);
    if (share > 0.002) groundAdd(grLook, groundBed(grAt, wet), share);
    left -= share;
    share = left * groundStep(0.6 - grInside, grWi);
    if (share > 0.002) groundAdd(grLook, groundRimCourse(grAt, grInside, grS, grWs, grWi), share);
    left -= share;
    share = left * groundStep(${f(PARK.promenade.v1)} - grAt.p.y, grWv);
    if (share > 0.002) groundAdd(grLook, groundPromenade(grAt), share);
    left -= share;
    share = left * groundStep(0.002 - grPlan.y - 0.5 * max(grFuzz, 0.0), grW.y);
    if (share > 0.002) groundAdd(grLook, groundGravel(grAt, grPlan.y, grW.y), share);
    left -= share;
    if (grPlan.x < 0.6 && left > 0.002) {
      float off;
      vec4 at = groundWalkAt(grAt.p, off);
      int i = int(max(at.z, 0.0) + 0.5);
      float wEnd = abs(dot(grAt.dx, groundWalkA[i].zw)) + abs(dot(grAt.dy, groundWalkA[i].zw));
      share = at.z < 0.0 ? 0.0 : left * groundStep(-off - grFuzz, grW.x) * groundStep(at.w, wEnd);
      if (share > 0.002) groundAdd(grLook, groundWalk(grAt, at), share);
      left -= share;
    }
    // The pebbles of the pond's margin, from 0.3 m above the waterline.
    share = left * groundStep(wet + 0.3 + 0.15 * (grAt.nf.y - 0.5), grW.z + 0.04);
    if (share > 0.002) groundAdd(grLook, groundBed(grAt, wet), share);
    left -= share;
    // Stony soil where the rock runs in under the lawn.
    share = left * groundStep(-grPlan.w + 0.15 * (grAt.n1.x - 0.5) - grFuzz, grW.w + 0.05);
    if (share > 0.002) groundAdd(grLook, groundSoil(grAt), share);
    left -= share;
    share = left * groundStep(${f(PARK.stripV)} - grAt.p.y - grFuzz * 1.5, grWv);
    if (share > 0.002) groundAdd(grLook, groundMulch(grAt), share);
    left -= share;
    if (left > 0.002) {
      float path = min(grPlan.x, grPlan.y);
      float worn = (1.0 - smoothstep(0.0, 0.8, path + 0.5 * (grAt.n1.y - 0.5))) * step(${f(PARK.stripV)}, grAt.p.y);
      float damp = 1.0 - smoothstep(0.0, 5.0, -wet + 1.5 * (grAt.n2.x - 0.5));
      float rough = 1.0 - smoothstep(0.2, 1.6, grPlan.w + 0.8 * (grAt.n1.y - 0.5));
      groundAdd(grLook, groundLawn(grAt, grTurf, worn, damp, rough), left);
    }
  }
  diffuseColor.rgb = grLook.colour;
`;

const SURFACE = /* glsl */ `
  roughnessFactor = clamp(grLook.rough, 0.04, 1.0);
`;

// The lean worked out above is in the ground's own axes (u, v, up): turned here to the eye's. On the wall under the
// rim the mesh's normals are rounded over at the rim; it is given its true face instead.
const NORMAL = /* glsl */ `
  {
    vec3 grTU = normalize((viewMatrix * vec4(cos(grA), sin(grA), 0.0, 0.0)).xyz);
    vec3 grTV = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    vec3 grN = normal;
    if (grWall > 0.0) {
      vec2 grO = groundOutward(grAt.p);
      grN = normalize(mix(grN, normalize(grO.x * grTU + grO.y * grTV), grWall));
    }
    vec3 grT = grTU - grN * dot(grN, grTU);
    if (dot(grT, grT) < 0.04) grT = cross(grTV, grN);
    grT = normalize(grT);
    vec3 grB = cross(grT, grN);
    vec2 grLean = grLook.tilt;
    normal = normalize(grT * grLean.x + grB * grLean.y + grN * sqrt(max(1.0 - dot(grLean, grLean), 0.04)));
  }
`;

/** Each stretch of the paved walks for the shader (see groundWalkA, B, C above). */
function walkUniforms() {
  const a: THREE.Vector4[] = [];
  const b: THREE.Vector4[] = [];
  const c: THREE.Vector4[] = [];
  WALK_STRETCHES.forEach((s, i) => {
    const prev = s.start > 0 ? WALK_STRETCHES[i - 1] : undefined;
    const next = WALK_STRETCHES[i + 1]?.start > 0 ? WALK_STRETCHES[i + 1] : undefined;
    // At a bend the ends are cut along the line halfway between the two stretches' directions.
    const mitre = (o: typeof s | undefined) => {
      if (!o) return [s.du, s.dv];
      const mu = s.du + o.du;
      const mv = s.dv + o.dv;
      const len = Math.hypot(mu, mv);
      return [mu / len, mv / len];
    };
    const [su, sv] = mitre(prev);
    const [eu, ev] = mitre(next);
    a.push(new THREE.Vector4(s.u, s.v, s.du, s.dv));
    b.push(new THREE.Vector4(s.length, s.start, s.half, (prev ? 0 : 1) + (next ? 0 : 2)));
    c.push(new THREE.Vector4(su, sv, eu, ev));
  });
  return { groundWalkA: { value: a }, groundWalkB: { value: b }, groundWalkC: { value: c } };
}

/** The ground's material: three's standard one, its colour, roughness and normal worked out from the plan. */
export function makeGroundMaterial(maps: GroundMaps) {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  material.name = 'ground';
  return patchMaterial(material, {
    key: 'ground',
    uniforms: {
      groundPlanMap: { value: maps.plan },
      groundNoiseMap: { value: maps.noise },
      groundTurfMap: { value: maps.turf },
      groundStoneMap: { value: maps.stone },
      groundPebbleMap: { value: maps.pebble },
      groundMulchMap: { value: maps.mulch },
      ...walkUniforms()
    },
    fragmentPars: PARS,
    fragmentAlbedo: ALBEDO,
    fragmentSurface: SURFACE,
    fragmentNormal: NORMAL
  });
}
