import * as THREE from 'three';
import { toPark } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import type { Quality } from './light';
import { patchMaterial } from './shading';
import { WATER_UNIFORMS_GLSL } from './water-glsl';
import { FALL, FALL_SINK_M, fallPath, fallSheets, fallThread, fallTime, type FallState } from './water-plan';

// The waterfall: 15 m of falling water from the lip of the rock, where the
// stream leaves it 1.8 m wide and 7 cm deep at 2.5 m/s, to the plunge pool,
// which it reaches 1.73 s later at 17 m/s. It is drawn as the layers of
// ./water-plan's fallSheets(), each a ribbon that follows the exact path of
// its water (fallPath: the parabola of spin gravity, and the 0.9 m drift
// against the spin by the foot), so the fall leans very slightly to −u.
//
// What is painted on a ribbon is pinned to the water, not to the ribbon: a
// point of it shows the water that left the lip t seconds ago, so a pattern
// drawn on that water falls with it at the right speed and is drawn out as the
// water speeds up, the way the streaks of a real fall lengthen. Lower down
// only the thickest of it holds together: the sheet opens into ropes and
// veils with the rock showing between them. It is glassy for its first few
// tens of centimetres and white once it has taken in air.
//
// Lit by three's own light (the sun stands in front of the fall, so it is
// front-lit and bright), with its shadow cast on the rock behind it.

/** Rows down each layer, by quality: closer together near the lip, where the water turns from running to falling. */
const ROWS: Record<Quality, number> = { low: 14, medium: 22, high: 30 };
/** Ropes of water, by quality. */
const ROPES: Record<Quality, number> = { low: 3, medium: 5, high: 6 };
/** Columns across a sheet or veil, and across a rope. */
const SHEET_COLUMNS = 12;
const ROPE_COLUMNS = 2;
/** How tightly the rows crowd towards the lip: row r of R is at (r / R)^this of the fall's time. */
const ROW_CROWDING = 1.55;

interface FallMesh {
  position: Float32Array;
  normal: Float32Array;
  /** Per corner: across its layer (0 to 1), seconds since the lip, seconds to below the pool's surface, the layer's seed. */
  shape: Float32Array;
  /** Per corner: the layer's density, where it comes apart, its kind, metres across the lip from the middle. */
  style: Float32Array;
  index: Uint32Array;
}

// A few thousand points of the fall's path: worked out once per quality and kept for a remount.
const meshes = new Map<Quality, FallMesh>();

function fallMesh(quality: Quality): FallMesh {
  const kept = meshes.get(quality);
  if (kept) return kept;
  const sheets = fallSheets(ROPES[quality]);
  const rows = ROWS[quality];
  let corners = 0;
  let quads = 0;
  for (const s of sheets) {
    const cols = s.kind === 1 ? ROPE_COLUMNS : SHEET_COLUMNS;
    corners += (cols + 1) * (rows + 1);
    quads += cols * rows;
  }
  const position = new Float32Array(corners * 3);
  const normal = new Float32Array(corners * 3);
  const along = new Float32Array(corners * 3);
  const shape = new Float32Array(corners * 4);
  const style = new Float32Array(corners * 4);
  const index = new Uint32Array(quads * 6);
  const at: FallState = { u: 0, v: 0, h: 0, du: 0, dv: 0, dh: 0 };
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const n = new THREE.Vector3();
  let first = 0;
  let k = 0;
  for (const s of sheets) {
    const cols = s.kind === 1 ? ROPE_COLUMNS : SHEET_COLUMNS;
    const id = (c: number, r: number) => first + c * (rows + 1) + r;
    for (let c = 0; c <= cols; c++) {
      const across = s.from + ((s.to - s.from) * c) / cols;
      const { from, launch } = fallThread(across, s.speed, undefined, undefined, s.spread);
      const end = fallTime(FALL.poolH - FALL_SINK_M, from, launch);
      for (let r = 0; r <= rows; r++) {
        const t = end * Math.pow(r / rows, ROW_CROWDING);
        fallPath(t, from, launch, at);
        toPark(at.u, at.v, at.h, p);
        toPark(at.u + at.du * 0.01, at.v + at.dv * 0.01, at.h + at.dh * 0.01, q);
        const i = id(c, r);
        position.set([p.x, p.y, p.z], i * 3);
        along.set(q.sub(p).normalize().toArray(), i * 3);
        shape.set([c / cols, t, end, s.seed], i * 4);
        style.set([s.density, s.breakAt, s.kind, across * FALL.halfWidthM], i * 4);
      }
    }
    // The layer's face: across it from the next column to the last, down it along the water's own way.
    for (let c = 0; c <= cols; c++) {
      for (let r = 0; r <= rows; r++) {
        const i = id(c, r);
        a.fromArray(position, id(Math.min(cols, c + 1), r) * 3).sub(b.fromArray(position, id(Math.max(0, c - 1), r) * 3));
        n.crossVectors(a, b.fromArray(along, i * 3)).normalize();
        // Facing out from the cliff (−v) once it falls, and up while it still runs over the lip.
        if (n.y * 0.3 - n.z < 0) n.negate();
        normal.set(n.toArray(), i * 3);
      }
    }
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const i0 = id(c, r);
        const i1 = id(c + 1, r);
        const i2 = id(c, r + 1);
        const i3 = id(c + 1, r + 1);
        // Wound so that the face looking out from the cliff is the front one.
        a.fromArray(position, i1 * 3).sub(p.fromArray(position, i0 * 3));
        b.fromArray(position, i2 * 3).sub(p);
        const out = a.cross(b).dot(n.fromArray(normal, i0 * 3)) > 0;
        index.set(out ? [i0, i1, i2, i1, i3, i2] : [i0, i2, i1, i1, i2, i3], k);
        k += 6;
      }
    }
    first += (cols + 1) * (rows + 1);
  }
  const mesh = { position, normal, shape, style, index };
  meshes.set(quality, mesh);
  return mesh;
}

const VERTEX_PARS = /* glsl */ `
  ${WATER_UNIFORMS_GLSL}
  ${HAB_NOISE_GLSL}
  attribute vec4 aFallShape;
  attribute vec4 aFallStyle;
  varying vec4 vFallShape;
  varying vec4 vFallStyle;
`;

// The falling water sways: a kink put in it at the lip travels down with it, growing as the sheet thins, to a
// couple of hands either way at the foot.
const VERTEX_TRANSFORM = /* glsl */ `
  vFallShape = aFallShape;
  vFallStyle = aFallStyle;
  {
    float fallF = aFallShape.y / aFallShape.z;
    float fallLeft = uWaterTime - aFallShape.y;
    float fallSeed = aFallShape.w * 17.0 + aFallStyle.w * 0.7;
    vec2 fallKink = vec2(habNoise2(vec2(fallLeft * 1.6, fallSeed)), habNoise2(vec2(fallLeft * 2.1 + 5.3, fallSeed + 9.1))) - 0.5;
    transformed.xz += fallKink * vec2(0.42, 0.32) * fallF * fallF;
  }
`;

const FRAGMENT_PARS = /* glsl */ `
  ${WATER_UNIFORMS_GLSL}
  ${HAB_NOISE_GLSL}
  uniform vec3 uFallSun;
  uniform vec3 uFallSunLight;
  varying vec4 vFallShape;
  varying vec4 vFallStyle;
  // How much of the layer is water here (0 to 1), how far it has taken in air (0 glassy to 1 white), how thick it is
  // (thick white water is bright, a thin veil grey), and a height for its relief. The pattern is pinned to the water
  // that left the lip at uWaterTime - t.
  float waterFallCover(vec4 shape, vec4 style, out float aerated, out float thick, out float relief) {
    float t = shape.y;
    float f = clamp(t / shape.z, 0.0, 1.0);
    float seed = shape.w;
    float kind = style.z;
    float left = uWaterTime - t;
    // The streaks wander from side to side a little as the sheet works.
    float across = style.w + (habNoise2(vec2(left * 1.3, seed * 9.0 + style.w * 1.7)) - 0.5) * 0.45 * f;
    // Striations a few centimetres across, drawn out down the fall; clumps, fingers, and surges that come and go.
    float streak = habNoise2(vec2(across * 24.0 + seed * 53.0, left * 2.2));
    float fine = habNoise2(vec2(across * 8.0 + seed * 41.0, left * 9.0));
    float mid = habNoise2(vec2(across * 2.8 + seed * 23.0, left * 3.0));
    float big = habNoise2(vec2(across * 0.9 + seed * 7.0, left * 0.8));
    float n = streak * 0.24 + fine * 0.3 + mid * 0.28 + big * 0.18;
    relief = streak * 0.55 + fine * 0.45;
    // Whole at the top; lower down only the thickest of it holds together. Veils come apart sooner.
    float broken = smoothstep(style.y * 0.35, 1.0, f);
    float cut = mix(0.32, 0.6, broken) + (kind > 1.5 ? 0.07 : 0.0);
    thick = smoothstep(cut - 0.09, cut + 0.07, n);
    float veil = 0.42 * (1.0 - 0.75 * broken) * smoothstep(cut - 0.26, cut - 0.04, n);
    float cover = mix(veil, 1.0, thick);
    // A rope is round, thickest along its middle; a sheet frays at its sides, raggedly, more so as it falls.
    float x = abs(2.0 * shape.x - 1.0);
    float ragged = (fine - 0.5) * 0.5 + (mid - 0.5) * 0.4;
    float side = kind > 0.5 && kind < 1.5 ? 1.0 - x * x : 1.0 - smoothstep(0.62 - 0.32 * f + ragged, 1.0 + 0.5 * ragged, x);
    cover *= clamp(side, 0.0, 1.0) * style.x;
    // The stream's own surface carries the water over the lip (./water-stream); the fall takes over from it, glassy
    // at first, white once the water has fallen a metre and a half.
    aerated = smoothstep(0.06, 0.36, t);
    cover = mix(1.0, cover, smoothstep(0.1, 0.35, t)) * smoothstep(0.05, 0.15, t);
    // It thins into the spray at the foot.
    return cover * (1.0 - 0.45 * smoothstep(0.86, 1.0, f));
  }
`;

const FRAGMENT_ALBEDO = /* glsl */ `
  float waterAerated;
  float waterThick;
  float waterRelief;
  float waterCover = waterFallCover(vFallShape, vFallStyle, waterAerated, waterThick, waterRelief);
  if (waterCover < 0.004) discard;
  // Glassy water shows the green of its depth; white water is a froth of bubbles and drops, nearly white where it is
  // thick, greyer where it is a thin veil with the rock behind it.
  diffuseColor.rgb = mix(vec3(0.14, 0.22, 0.21), mix(vec3(0.6, 0.66, 0.67), vec3(0.92, 0.94, 0.95), waterThick), waterAerated);
  diffuseColor.a = waterCover * mix(0.32, 1.0, waterAerated);
`;

const FRAGMENT_SURFACE = /* glsl */ `
  roughnessFactor = mix(0.12, 0.72, waterAerated);
`;

// Relief from the pattern itself, a few centimetres, by the screen-space slope of its height (as three's own bump map).
const FRAGMENT_NORMAL = /* glsl */ `
  {
    float fallBump = waterRelief * mix(0.02, 0.035, waterAerated);
    vec3 fallSx = dFdx(-vViewPosition);
    vec3 fallSy = dFdy(-vViewPosition);
    vec3 fallR1 = cross(fallSy, normal);
    vec3 fallR2 = cross(normal, fallSx);
    float fallDet = dot(fallSx, fallR1) * faceDirection;
    vec3 fallGrad = sign(fallDet) * (dFdx(fallBump) * fallR1 + dFdy(fallBump) * fallR2);
    normal = normalize(abs(fallDet) * normal - fallGrad);
  }
`;

// White water lets a good part of the light through: seen from the cliff's side, with the sun beyond it, it glows.
const FRAGMENT_FINAL = /* glsl */ `
  {
    vec3 fallFace = normalize(vNormal) * faceDirection;
    float fallThrough = max(0.0, -dot(fallFace, normalize(mat3(viewMatrix) * uFallSun)));
    gl_FragColor.rgb += diffuseColor.rgb * uFallSunLight * (0.3183 * 0.45 * waterAerated * fallThrough);
  }
`;

// The shadow it casts: only where the water is thick.
const DEPTH_ALBEDO = /* glsl */ `
  float waterAerated;
  float waterThick;
  float waterRelief;
  if (waterFallCover(vFallShape, vFallStyle, waterAerated, waterThick, waterRelief) * mix(0.5, 1.0, waterAerated) < 0.45) discard;
`;

export interface FallLight {
  sunDir: THREE.Vector3;
  sunLight: THREE.Color;
}

export function makeFall(quality: Quality, shared: Record<string, THREE.IUniform>, light: FallLight) {
  const mesh = fallMesh(quality);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normal, 3));
  geo.setAttribute('aFallShape', new THREE.BufferAttribute(mesh.shape, 4));
  geo.setAttribute('aFallStyle', new THREE.BufferAttribute(mesh.style, 4));
  geo.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  // Room for the sway.
  if (geo.boundingSphere) geo.boundingSphere.radius += 0.5;

  const common = { uniforms: shared, vertexPars: VERTEX_PARS, vertexTransform: VERTEX_TRANSFORM, fragmentPars: FRAGMENT_PARS };
  const material = patchMaterial(
    new THREE.MeshStandardMaterial({
      name: 'waterfall',
      color: 0xffffff,
      roughness: 0.6,
      metalness: 0,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false
    }),
    {
      key: 'waterfall',
      ...common,
      uniforms: { ...shared, uFallSun: { value: light.sunDir }, uFallSunLight: { value: light.sunLight } },
      fragmentAlbedo: FRAGMENT_ALBEDO,
      fragmentSurface: FRAGMENT_SURFACE,
      fragmentNormal: FRAGMENT_NORMAL,
      fragmentFinal: FRAGMENT_FINAL
    }
  );
  const depth = patchMaterial(new THREE.MeshDepthMaterial({ name: 'waterfall-depth', side: THREE.DoubleSide }), {
    key: 'waterfall-depth',
    ...common,
    fragmentAlbedo: DEPTH_ALBEDO,
    air: false
  });

  const object = new THREE.Mesh(geo, material);
  object.name = 'waterfall';
  object.customDepthMaterial = depth;
  object.castShadow = quality !== 'low';
  object.receiveShadow = true;
  // After the pools, whose surfaces hide the falling water's last few centimetres.
  object.renderOrder = 1;
  return {
    object,
    dispose() {
      geo.dispose();
      material.dispose();
      depth.dispose();
    }
  };
}
