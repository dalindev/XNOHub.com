import * as THREE from 'three';
import { AIR } from './air';
import { toPark } from './frame';
import type { Quality } from './light';
import { smoothstep } from './noise';
import { terrainAt } from './park';
import { patchMaterial } from './shading';
import { WATER_NOISE_GLSL, WATER_UNIFORMS_GLSL } from './water-glsl';
import { FALL, STREAM, fallPath, fallThread, streamDepth, streamPoint, streamSpeed, type FallState, type Place } from './water-plan';

// The stream on the rock: from its spring (56.4 m up) down its 1.8 m channel
// to the lip of the fall (52.2 m), 25.6 m at one in six. Shallow fast water:
// 9 cm deep, running at 1.7 m/s and gathering to the fall's 2.5 m/s over the
// lip. One ribbon over the channel's bed, a little wider than the channel so
// it meets the banks where the plan says the water stands against them
// (faded out there, from the plan's own heights, not the depth buffer).
//
// It is clear: what it adds is the sky and the sun in its surface and the
// white of its riffles; what it takes away is a little of the bed's light.
// Drawn in one pass: added light, and the bed behind dimmed by how much of it
// the surface sends back (its Fresnel) and the water takes.
//
// The pattern on it is pinned to the water, as on the fall: flow lines that
// travel at the water's speed, and standing waves that stay where the stones
// under them are.

/** Rows along the stream, by quality. */
const ROWS: Record<Quality, number> = { low: 90, medium: 140, high: 200 };
/** Where the columns run, in metres across from the channel's middle line: closer together at the banks. */
const COLUMNS_M = [-1.3, -1.14, -1.02, -0.95, -0.88, -0.78, -0.55, -0.25, 0, 0.25, 0.55, 0.78, 0.88, 0.95, 1.02, 1.14, 1.3];
/** The ribbon starts this far up past the spring (as a fraction of the stream's length), to round off its head. */
const HEAD = -0.035;
/** Rows of the tongue that carries the water over the lip, and how long it lasts (s) before the fall takes over. */
const TONGUE_ROWS = 6;
const TONGUE_S = 0.16;
/** Pulled this much towards the eye for the depth test (m), as the pond is: the bank's own few centimetres of error would cut the edge into teeth. */
const LIFT_M = 0.03;

interface StreamMesh {
  position: Float32Array;
  normal: Float32Array;
  /** Metres down the stream, metres across it, seconds from the spring, fraction of the way to the lip. */
  flow: Float32Array;
  /** The way the water runs (park frame, unit length), and its speed (m/s). */
  way: Float32Array;
  /** Depth of water over the plan's ground (m): negative where the bank stands above it. */
  wet: Float32Array;
  index: Uint32Array;
}

const meshes = new Map<Quality, StreamMesh>();

function streamMesh(quality: Quality): StreamMesh {
  const kept = meshes.get(quality);
  if (kept) return kept;
  const rows = ROWS[quality];
  const all = rows + TONGUE_ROWS;
  const cols = COLUMNS_M.length;
  const n = (all + 1) * cols;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const flow = new Float32Array(n * 4);
  const way = new Float32Array(n * 4);
  const wet = new Float32Array(n);
  const mid: Place = { u: 0, v: 0, h: 0 };
  const next: Place = { u: 0, v: 0, h: 0 };
  const at: FallState = { u: 0, v: 0, h: 0, du: 0, dv: 0, dh: 0 };
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  let s = 0;
  let secs = 0;
  for (let r = 0; r <= rows; r++) {
    const t = HEAD + ((1 - HEAD) * r) / rows;
    streamPoint(t, mid);
    streamPoint(t + 0.002, next);
    const step = Math.hypot(next.u - mid.u, next.v - mid.v);
    const surface = mid.h + streamDepth(t);
    // Over its last couple of metres the water's front swings square to the cliff, to leave the lip along it as the fall.
    const square = smoothstep(0.9, 1, t);
    const acrossU = STREAM.acrossU + (1 - STREAM.acrossU) * square;
    const acrossV = STREAM.acrossV * (1 - square);
    const norm = Math.hypot(acrossU, acrossV);
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const u = mid.u + (acrossU / norm) * COLUMNS_M[c];
      const v = mid.v + (acrossV / norm) * COLUMNS_M[c];
      toPark(u, v, surface, p);
      position.set([p.x, p.y, p.z], i * 3);
      // The water runs along the middle line, falling with the bed.
      toPark(u + (next.u - mid.u), v + (next.v - mid.v), surface + next.h - mid.h, q);
      way.set([...q.sub(p).normalize().toArray(), streamSpeed(t)], i * 4);
      flow.set([s, COLUMNS_M[c], secs, t], i * 4);
      wet[i] = surface - terrainAt(u, v);
    }
    if (r < rows) {
      const ahead = (step / 0.002) * ((1 - HEAD) / rows);
      s += ahead;
      secs += ahead / streamSpeed(t);
    }
  }
  // The tongue: the same water, carried on over the lip along the fall's own path until the fall takes it over.
  for (let k = 1; k <= TONGUE_ROWS; k++) {
    const r = rows + k;
    const tau = TONGUE_S * Math.pow(k / TONGUE_ROWS, 1.3);
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const across = COLUMNS_M[c] / FALL.halfWidthM;
      const { from, launch } = fallThread(Math.max(-1, Math.min(1, across)), -FALL.launch.dv);
      fallPath(tau, from, launch, at);
      const beyond = Math.sign(across) * Math.max(0, Math.abs(COLUMNS_M[c]) - FALL.halfWidthM);
      toPark(at.u + beyond, at.v, at.h, p);
      position.set([p.x, p.y, p.z], i * 3);
      toPark(at.u + beyond + at.du * 0.01, at.v + at.dv * 0.01, at.h + at.dh * 0.01, q);
      way.set([...q.sub(p).normalize().toArray(), Math.hypot(at.du, at.dv, at.dh)], i * 4);
      flow.set([s + Math.hypot(at.v - FALL.lip.v, at.h - from.h), COLUMNS_M[c], secs + tau, 1 + tau], i * 4);
      wet[i] = Math.abs(across) <= 1 ? FALL.depthM : -0.05;
    }
  }
  // The surface's own tilt (one in six along the stream, and over the lip): across times down the stream.
  for (let r = 0; r <= all; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const left = r * cols + Math.max(0, c - 1);
      const right = r * cols + Math.min(cols - 1, c + 1);
      a.fromArray(position, right * 3).sub(b.fromArray(position, left * 3));
      b.fromArray(way, i * 4);
      const up = a.cross(b).normalize();
      // Up off the bed, and out from the cliff over the lip.
      if (up.y - 0.3 * up.z < 0) up.negate();
      normal.set(up.toArray(), i * 3);
    }
  }
  const index = new Uint32Array(all * (cols - 1) * 6);
  let k = 0;
  for (let r = 0; r < all; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i0 = r * cols + c;
      const i1 = i0 + 1;
      const i2 = i0 + cols;
      const i3 = i2 + 1;
      // Facing up.
      a.fromArray(position, i1 * 3).sub(p.fromArray(position, i0 * 3));
      b.fromArray(position, i2 * 3).sub(p);
      const upward = a.cross(b).dot(q.fromArray(normal, i0 * 3)) > 0;
      index.set(upward ? [i0, i1, i2, i1, i3, i2] : [i0, i2, i1, i1, i2, i3], k);
      k += 6;
    }
  }
  const mesh = { position, normal, flow, way, wet, index };
  meshes.set(quality, mesh);
  return mesh;
}

const VERTEX_PARS = /* glsl */ `
  attribute vec4 aStreamFlow;
  attribute vec4 aStreamWay;
  attribute float aStreamWet;
  varying vec4 vStreamFlow;
  varying vec4 vStreamWay;
  varying float vStreamWet;
  varying vec3 vStreamUp;
`;

const VERTEX_END = /* glsl */ `
  vStreamFlow = aStreamFlow;
  vStreamWay = aStreamWay;
  vStreamWet = aStreamWet;
  vStreamUp = normal;
  {
    // Pulled towards the eye along the line of sight, 3 cm off the bed as seen, but never more than 25 cm along it: a
    // surface seen edge-on or from below must not come out in front of the rock that should hide it.
    float streamAbove = abs(dot(normalize(normalMatrix * normal), -mvPosition.xyz));
    float streamLift = min(${LIFT_M.toFixed(3)} / max(streamAbove, 0.3), 0.25 / max(length(mvPosition.xyz), 0.5));
    gl_Position = projectionMatrix * vec4(mvPosition.xyz * (1.0 - streamLift), 1.0);
  }
`;

const FRAGMENT_PARS = /* glsl */ `
  ${WATER_UNIFORMS_GLSL}
  ${WATER_NOISE_GLSL}
  uniform vec3 uAirRayleigh;
  uniform float uAirMie;
  varying vec4 vStreamFlow;
  varying vec4 vStreamWay;
  varying float vStreamWet;
  varying vec3 vStreamUp;
  // One layer of the stream's surface: humps \`across\` by \`along\` metres, at \`place\` (m across, m along the water),
  // whose slopes have an r.m.s. of \`steep\`. As waterLayer() does for the pond: what a pixel \`foot\` metres across
  // cannot show goes to \`fine\`.
  void waterStreamLayer(vec2 place, vec2 size, float steep, float foot, inout vec2 slope, inout float fine) {
    float seen = smoothstep(1.2, 4.0, min(size.x, size.y) / foot);
    if (seen > 0.0) slope += waterNoiseD(place / size).yz / size * min(size.x, size.y) * (steep * 2.4 * seen);
    fine += steep * steep * (1.0 - seen * seen);
  }
`;

// Where on the stream this pixel is, how its surface lies, how much of it is white.
const FRAGMENT_ALBEDO = /* glsl */ `
  float streamS = vStreamFlow.x;
  float streamA = vStreamFlow.y;
  float streamT = vStreamFlow.w;
  float streamSpeed = vStreamWay.w;
  // Metres of water that have gone by: a pattern at (across, this) travels with the water.
  float streamGone = (uWaterTime - vStreamFlow.z) * streamSpeed;
  float streamFoot = max(length(dFdx(vStreamFlow.xy)), length(dFdy(vStreamFlow.xy)));
  float streamSoft = max(fwidth(vStreamWet), 0.002);
  float streamCover = smoothstep(-0.5 * streamSoft, 0.5 * streamSoft + 0.004, vStreamWet);
  if (streamCover < 0.004) discard;
  // Only the tongue over the lip is ever seen from below. On the rock an underside could show only where the water
  // runs out over an edge that the rock's own mesh rounds off, so it is left out there.
  if (!gl_FrontFacing && streamT < 0.999) discard;
  vec2 streamSlope = vec2(0.0);
  float streamFine = 0.0;
  // Flow lines, drawn out along the water.
  waterStreamLayer(vec2(streamA, streamGone), vec2(0.2, 0.75), 0.07, streamFoot, streamSlope, streamFine);
  waterStreamLayer(vec2(streamA + 3.1, streamGone * 1.1 + 7.7), vec2(0.07, 0.22), 0.09, streamFoot, streamSlope, streamFine);
  // Standing waves over the stones of the bed: they stay put while the water runs through them.
  float streamRiffle = smoothstep(0.42, 0.78, habNoise2(vec2(streamS / 1.9, streamA / 0.8 + 5.0)));
  float streamCrest = sin(streamS * 21.0 + 5.0 * habNoise2(vec2(streamS * 0.9, streamA * 2.6)) + uWaterTime * 1.3);
  streamSlope.y += streamCrest * 0.22 * streamRiffle * smoothstep(1.2, 4.0, 0.3 / streamFoot);
  streamFine += 0.02 * streamRiffle * (1.0 - smoothstep(1.2, 4.0, 0.3 / streamFoot));
  waterStreamLayer(vec2(streamA * 1.3, streamGone * 0.3 + streamS * 0.7), vec2(0.12, 0.12), 0.12 * streamRiffle, streamFoot, streamSlope, streamFine);
  // White water: where the standing waves break, the spring's boil, a lace along the banks; none on the glassy tongue over the lip.
  float streamFroth = habNoise2(vec2(streamA / 0.07, streamGone / 0.4)) * 0.6 + habNoise2(vec2(streamA / 0.03, streamGone / 0.16) + 9.0) * 0.4;
  float streamFoam = smoothstep(0.58, 0.86, streamFroth) * smoothstep(0.25, 0.9, streamRiffle);
  streamFoam = max(streamFoam, (1.0 - smoothstep(0.0, 0.05, streamT)) * smoothstep(0.45, 0.7, streamFroth));
  streamFoam = max(streamFoam, (1.0 - smoothstep(0.002, 0.014, vStreamWet)) * smoothstep(0.6, 0.8, streamFroth) * 0.6);
  streamFoam *= 1.0 - smoothstep(0.95, 0.985, streamT);
  // Close to, the white is a froth of bubbles a centimetre or two across, not a solid sheet; further off than a few
  // metres the bubbles are finer than a pixel and only their average shows.
  float streamBubbles = habNoise2(vec2(streamA / 0.012, streamGone / 0.025) + 3.0);
  streamFoam *= mix(0.8, 0.45 + 0.6 * streamBubbles, 1.0 - smoothstep(0.004, 0.012, streamFoot));
  // The tongue over the lip is seen from below too.
  vec3 streamUp = normalize(vStreamUp) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 streamWay = normalize(vStreamWay.xyz - streamUp * dot(vStreamWay.xyz, streamUp));
  vec3 streamAcross = cross(streamWay, streamUp);
  vec3 streamNormal = normalize(streamUp - streamAcross * streamSlope.x - streamWay * streamSlope.y);
  vec3 streamToEye = normalize(cameraPosition - vHabWorld);
  float streamMirrored = 0.02 + 0.98 * pow(1.0 - clamp(dot(streamNormal, streamToEye) + 0.6 * sqrt(streamFine), 0.0, 1.0), 5.0);
  diffuseColor = vec4(vec3(0.86, 0.89, 0.9) * streamFoam, 1.0);
`;

const FRAGMENT_SURFACE = /* glsl */ `
  roughnessFactor = mix(clamp(pow(7.6e-6 + 2.0 * streamFine, 0.25), 0.05, 1.0), 0.8, streamFoam);
`;

const FRAGMENT_NORMAL = /* glsl */ `
  normal = normalize(mat3(viewMatrix) * streamNormal);
`;

// What it adds (its reflection and its froth's light), and how much of the bed's light it holds back: what its surface
// sends back, and a little that nine centimetres of water take.
const FRAGMENT_FINAL = /* glsl */ `
  {
    vec3 streamAdds = (min(reflectedLight.directSpecular, vec3(36.0)) + reflectedLight.indirectSpecular) * (1.0 - streamFoam);
    streamAdds += reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
    float streamHolds = mix(streamMirrored + 0.16 * smoothstep(0.0, 0.06, vStreamWet), 1.0, streamFoam) * streamCover;
    gl_FragColor = vec4(streamAdds * streamCover * exp(-(uAirRayleigh + uAirMie) * length(vHabView)), streamHolds);
  }
`;

export function makeStream(quality: Quality, shared: Record<string, THREE.IUniform>) {
  const mesh = streamMesh(quality);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normal, 3));
  geo.setAttribute('aStreamFlow', new THREE.BufferAttribute(mesh.flow, 4));
  geo.setAttribute('aStreamWay', new THREE.BufferAttribute(mesh.way, 4));
  geo.setAttribute('aStreamWet', new THREE.BufferAttribute(mesh.wet, 1));
  geo.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const material = patchMaterial(
    new THREE.MeshStandardMaterial({
      name: 'stream',
      color: 0xffffff,
      roughness: 0.06,
      metalness: 0,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor
    }),
    {
      key: 'stream',
      air: false,
      uniforms: { ...shared, uAirRayleigh: AIR.rayleigh, uAirMie: AIR.mie },
      vertexPars: VERTEX_PARS,
      vertexEnd: VERTEX_END,
      fragmentPars: FRAGMENT_PARS,
      fragmentAlbedo: FRAGMENT_ALBEDO,
      fragmentSurface: FRAGMENT_SURFACE,
      fragmentNormal: FRAGMENT_NORMAL,
      fragmentFinal: FRAGMENT_FINAL
    }
  );
  const object = new THREE.Mesh(geo, material);
  object.name = 'stream';
  object.receiveShadow = true;
  return {
    object,
    dispose() {
      geo.dispose();
      material.dispose();
    }
  };
}
