import * as THREE from 'three';
import { TOWERS, valleyPlan } from './far-plan';
import { treeStands, type HouseRecord, type TreeRecord } from './far-paint';
import { PARK_ANCHOR, matrixAt } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import type { Quality } from './light';
import { patchMaterial } from './shading';

// The town at the foot of the hill as real things: every house the painter
// (./far-paint) put within 1.5 km of the park stands on its own painted
// footprint, at its own height and with its own roof, and the trees round
// about stand as crowns. From the promenade, 40 m up, the streets below are
// seen at a slant out to kilometres, and only real walls and crowns give them
// depth: rooftops against the fields, trees against the roofs. Their shadows
// on the ground are the painter's, which knew them.

/** How far the houses are sunk into the floor, so a wall never shows a gap where the hull curves under it (m). */
const SINK_M = 0.4;
/** Roof overhang past the walls, each side (m). */
const EAVES_M = 0.35;
/** A tower's crown: the top storeys set back on every side (m), and how tall they are as a share of the tower. */
const TOWER_SETBACK_M = 3.2;
const TOWER_CROWN = 0.16;

/** Kinds of wall, as the shader draws them. */
export const FACADE = { punched: 0, terrace: 1, shed: 2, curtain: 3 } as const;

export interface HouseLook {
  /** Wall colour (linear). */
  wall: [number, number, number];
  /** Roof colour (linear): the painter's own, so the roof seen from afar is the one painted. */
  roof: [number, number, number];
  /** Storey height and window bay (m), the facade kind, and a number 0 to 1 for small differences. */
  storey: number;
  bay: number;
  facade: number;
  seed: number;
}

const fract = (x: number) => x - Math.floor(x);

/** The painter's roof colours (see shellRoofTint in ./far-paint): clay, old tile, slate, brown tile, grey; or a flat roof's. */
export function roofTint(seed: number, pitched: boolean): [number, number, number] {
  const k = fract(seed * 91.7);
  let c: [number, number, number];
  if (pitched) {
    c = k < 0.34 ? [0.4, 0.17, 0.1] : k < 0.55 ? [0.3, 0.12, 0.08] : k < 0.78 ? [0.17, 0.18, 0.2] : k < 0.9 ? [0.22, 0.16, 0.11] : [0.3, 0.3, 0.29];
  } else {
    c = k < 0.3 ? [0.55, 0.55, 0.53] : k < 0.5 ? [0.36, 0.36, 0.36] : k < 0.68 ? [0.17, 0.26, 0.11] : k < 0.84 ? [0.24, 0.23, 0.22] : [0.62, 0.6, 0.55];
  }
  const f = 0.85 + 0.3 * fract(seed * 57.3);
  return [c[0] * f, c[1] * f, c[2] * f];
}

/** Render, limewash, stone, two bricks, timber, concrete: albedos as measured off real walls. */
const WALLS: readonly [number, number, number][] = [
  [0.52, 0.5, 0.45],
  [0.6, 0.57, 0.5],
  [0.44, 0.39, 0.31],
  [0.3, 0.15, 0.1],
  [0.37, 0.23, 0.15],
  [0.32, 0.25, 0.18],
  [0.4, 0.4, 0.39]
];

/** How a house looks: from its size and the painter's seed, the same every time. */
export function houseLook(h: HouseRecord): HouseLook {
  const pitched = h.roof > 1.5;
  const tall = h.eave > 14;
  const shed = !pitched && h.eave >= 7 && h.eave < 14 && Math.min(h.halfX, h.halfZ) > 9;
  // Flats are rendered or of brick; terraces mostly brick; sheds clad in grey.
  const pick = fract(h.seed * 31.1);
  const wall = shed ? WALLS[6] : tall ? WALLS[pick < 0.45 ? 0 : pick < 0.65 ? 1 : pick < 0.85 ? 3 : 6] : WALLS[Math.floor(pick * 6) % 6];
  const tone = 0.9 + 0.2 * fract(h.seed * 13.7);
  return {
    wall: [wall[0] * tone, wall[1] * tone, wall[2] * tone],
    roof: roofTint(h.seed, pitched),
    storey: tall ? 3.2 : 3.0,
    bay: shed ? 6 : tall ? 3.4 : 2.6 + 0.8 * fract(h.seed * 5.3),
    facade: shed ? FACADE.shed : pitched ? FACADE.terrace : FACADE.punched,
    seed: fract(h.seed * 7.7)
  };
}

/** A box on the ground, without its underside: x and z from −0.5 to 0.5, y from 0 to 1. */
function boxGeometry() {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  // BoxGeometry's faces are +x, −x, +y, −y, +z, −z, six indices each: drop −y.
  const index = Array.from(geo.getIndex()!.array);
  index.splice(18, 6);
  geo.setIndex(index);
  return geo;
}

/** A gable roof: ridge along x at y = 1, eaves at y = 0 along z = ±0.5. */
function gableGeometry() {
  const p = [
    // The two slopes.
    -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0, -0.5, 1, 0,
    0.5, 0, -0.5, -0.5, 0, -0.5, -0.5, 1, 0, 0.5, 1, 0,
    // The gable ends.
    0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 1, 0,
    -0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 1, 0
  ];
  const index = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 12, 13];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setIndex(index);
  return flat(geo);
}

/** A hipped roof: a ridge half the length along x at y = 1, sloping down on all four sides. */
function hipGeometry() {
  const p = [
    -0.5, 0, 0.5, 0.5, 0, 0.5, 0.25, 1, 0, -0.5, 0, 0.5, 0.25, 1, 0, -0.25, 1, 0,
    0.5, 0, -0.5, -0.5, 0, -0.5, -0.25, 1, 0, 0.5, 0, -0.5, -0.25, 1, 0, 0.25, 1, 0,
    0.5, 0, 0.5, 0.5, 0, -0.5, 0.25, 1, 0,
    -0.5, 0, -0.5, -0.5, 0, 0.5, -0.25, 1, 0
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  return flat(geo);
}

/** Faceted normals: one per triangle, from its corners. */
function flat(geo: THREE.BufferGeometry) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  return g;
}

/** A quad for a tree's crown: x from −1 to 1, y from 0 to 1. The shader turns it to the eye and sizes it. */
function cardGeometry() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

// The walls' look: storeys and bays of windows, drawn where the wall is near enough for a window to be wider than a
// couple of pixels; further off they fade into the wall's mean colour, so they never shimmer.
const WALL_VERTEX_PARS = /* glsl */ `
  attribute vec3 farRoof;
  attribute vec4 farLook;
  varying vec3 vFarLocal;
  varying vec3 vFarFace;
  varying vec3 vFarRoof;
  varying vec4 vFarLook;
  varying float vFarHeight;
`;

const WALL_VERTEX = /* glsl */ `
  {
    vec3 farScale = vec3(1.0);
    #ifdef USE_INSTANCING
      farScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    #endif
    vFarLocal = vec3(position.x * farScale.x, position.y * farScale.y - ${SINK_M.toFixed(2)}, position.z * farScale.z);
    vFarFace = normal;
    vFarHeight = farScale.y - ${SINK_M.toFixed(2)};
    vFarRoof = farRoof;
    vFarLook = farLook;
  }
`;

const WALL_FRAGMENT_PARS = /* glsl */ `
  ${HAB_NOISE_GLSL}
  varying vec3 vFarLocal;
  varying vec3 vFarFace;
  varying vec3 vFarRoof;
  varying vec4 vFarLook;
  varying float vFarHeight;
  float vFarGlass;
  // How much of a pixel a band from a to b (in units of x) covers, given the pixel's width w in the same units.
  float farBand(float x, float a, float b, float w) {
    return clamp((min(x - a, b - x)) / max(w, 1e-4) + 0.5, 0.0, 1.0);
  }
`;

const WALL_ALBEDO = /* glsl */ `
  vFarGlass = 0.0;
  if (vFarFace.y > 0.5) {
    // A flat roof: the painter's colour, a parapet round it, the odd vent.
    diffuseColor.rgb = vFarRoof * (0.9 + 0.2 * habNoise2(vFarLocal.xz * 0.4 + vFarLook.w * 40.0));
  } else {
    float across = abs(vFarFace.x) > 0.5 ? vFarLocal.z : vFarLocal.x;
    float up = vFarLocal.y;
    float storey = vFarLook.x;
    float bay = vFarLook.y;
    float facade = vFarLook.z;
    vec2 cell = vec2(across / bay + 0.5, up / storey);
    vec2 f = fract(cell);
    vec2 w = fwidth(cell);
    float glass = 0.0;
    if (facade > 2.5) {
      // A curtain wall: glass from floor to floor, mullions every bay, a spandrel band at each floor.
      glass = (1.0 - farBand(f.x, -0.04, 0.04, w.x) - farBand(f.x, 0.96, 1.04, w.x)) * farBand(f.y, 0.12, 0.96, w.y);
    } else if (facade > 1.5) {
      // A shed: a band of high windows under the eaves.
      glass = farBand(up, vFarHeight - 2.2, vFarHeight - 0.9, w.y * storey) * farBand(f.x, 0.08, 0.92, w.x);
    } else {
      glass = farBand(f.x, 0.24, 0.76, w.x) * farBand(f.y, 0.3, 0.82, w.y);
      // Some bays are blank, or are doors on the ground floor.
      float h = habHash1(floor(cell) + vFarLook.w * 97.0);
      glass *= step(0.12, h);
      if (cell.y < 1.0) glass = h < 0.35 ? farBand(f.x, 0.3, 0.7, w.x) * farBand(f.y, 0.0, 0.72, w.y) : glass;
    }
    // Far off a window is less than a pixel: show the wall's mean instead of a flicker.
    float far = smoothstep(0.25, 0.6, max(w.x, w.y));
    glass = mix(glass, facade > 2.5 ? 0.72 : facade > 1.5 ? 0.06 : 0.26, far);
    // None below the ground, nor in the last half metre under the eaves.
    glass *= step(0.0, up) * step(up, vFarHeight - 0.5);
    vec3 pane = facade > 2.5 ? vec3(0.08, 0.1, 0.12) : vec3(0.035, 0.04, 0.045);
    diffuseColor.rgb = mix(diffuseColor.rgb, pane, glass);
    if (facade < 1.5) {
      // Flats: a pale coping along the top, and a band at every floor.
      float band = farBand(f.y, -0.04, 0.04, w.y) + farBand(f.y, 0.96, 1.04, w.y);
      diffuseColor.rgb *= 1.0 - 0.18 * band * (1.0 - far);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.6, 0.56), farBand(up, vFarHeight - 0.7, vFarHeight + 1.0, fwidth(up)));
    }
    // A plinth, and the grime and shade where the wall meets the ground.
    diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, 1.6, up));
    vFarGlass = glass;
  }
`;

const WALL_SURFACE = /* glsl */ `
  roughnessFactor = mix(roughnessFactor, vFarLook.z > 2.5 ? 0.08 : 0.16, vFarGlass);
`;

const ROOF_FRAGMENT_PARS = /* glsl */ `
  ${HAB_NOISE_GLSL}
`;

const ROOF_ALBEDO = /* glsl */ `
  // Weathering: no two stretches of roof quite the same.
  diffuseColor.rgb *= 0.86 + 0.18 * habNoise2(vHabWorld.xz * 0.35);
`;

// A tree's crown, drawn on a card that turns about the tree's own upright to face the eye. The crown is the same
// ellipsoid the painter shaded the ground under (radius r across, `deep` from its middle to its top), lit as a lumpy
// ball, with the trunk below it.
const TREE_VERTEX_PARS = /* glsl */ `
  attribute vec4 farTree;
  varying vec2 vFarAt;
  varying vec4 vFarCrown;
  varying vec3 vFarRight;
  varying vec3 vFarUp;
  varying vec3 vFarToEye;
  varying float vFarSeed;
`;

const TREE_VERTEX = /* glsl */ `
  {
    float r = farTree.x;
    float tall = farTree.y;
    float deep = min(0.42 * tall, 1.15 * r);
    vec3 base = vec3(0.0);
    mat3 turn = mat3(1.0);
    #ifdef USE_INSTANCING
      base = instanceMatrix[3].xyz;
      turn = mat3(instanceMatrix);
    #endif
    // The eye, in the tree's own frame (y up): turn the card to it about y.
    vec3 eye = transpose(turn) * (cameraPosition - base);
    vec2 flatEye = normalize(eye.xz + vec2(1e-4, 0.0));
    float level = length(eye.xz);
    float tanUp = eye.y / max(level, 1e-3);
    // Seen from above, the crown's outline on an upright card is taller than the crown: stretch it to stay round.
    float half_ = sqrt(deep * deep + r * r * min(tanUp * tanUp, 4.0));
    float middle = tall - deep;
    float top = middle + half_ * 1.08;
    vec3 right = vec3(flatEye.y, 0.0, -flatEye.x);
    vFarAt = vec2(position.x * r * 1.08, mix(-0.6, top, position.y));
    transformed = right * vFarAt.x + vec3(0.0, vFarAt.y, 0.0);
    vFarCrown = vec4(r, middle, half_, 0.1 + 0.035 * r);
    vFarRight = turn * right;
    vec3 toEye = normalize(eye);
    vFarToEye = turn * toEye;
    vFarUp = turn * normalize(vec3(0.0, 1.0, 0.0) - toEye * toEye.y);
    vFarSeed = farTree.w;
  }
`;

const TREE_FRAGMENT_PARS = /* glsl */ `
  ${HAB_NOISE_GLSL}
  uniform vec3 uFarSun;
  varying vec2 vFarAt;
  varying vec4 vFarCrown;
  varying vec3 vFarRight;
  varying vec3 vFarUp;
  varying vec3 vFarToEye;
  varying float vFarSeed;
  vec3 vFarNormal;
  float vFarLeaf;
`;

const TREE_ALBEDO = /* glsl */ `
  {
    vec2 d = vec2(vFarAt.x / vFarCrown.x, (vFarAt.y - vFarCrown.y) / vFarCrown.z);
    float px = length(fwidth(d));
    // Clumps of leaves: the outline and the light broken into lumps a fifth of the crown across, fading out where a
    // lump would be under two pixels.
    float fine = 1.0 - smoothstep(0.12, 0.35, px);
    vec2 q = d * 2.6 + vFarSeed * 31.0;
    float lumps = (habNoise2(q) - 0.5) * 0.34 + (habNoise2(q * 2.3 + 7.1) - 0.5) * 0.18 * fine;
    float edge = length(d) + lumps * (0.55 + 0.45 * fine);
    float crown = 1.0 - smoothstep(1.0 - 0.5 * px - 0.02, 1.0 + 0.5 * px + 0.02, edge);
    float trunkHalf = vFarCrown.w;
    float trunk = farBandT(vFarAt.x, -trunkHalf, trunkHalf, fwidth(vFarAt.x)) * step(vFarAt.y, vFarCrown.y);
    diffuseColor.a = max(crown, trunk);
    float z = sqrt(max(1.0 - dot(d, d), 0.0));
    vec3 n = normalize(vFarRight * d.x + vFarUp * d.y + vFarToEye * (z + 0.25));
    // Lumps tilt the leaves towards and away from the light.
    n = normalize(n + (vFarRight * (habNoise2(q * 1.7 + 3.0) - 0.5) + vFarUp * (habNoise2(q * 1.7 + 9.0) - 0.5)) * 0.9 * fine);
    if (crown < 0.5 && trunk > 0.5) {
      n = normalize(vFarRight * clamp(vFarAt.x / trunkHalf, -1.0, 1.0) + vFarToEye);
      diffuseColor.rgb = vec3(0.07, 0.055, 0.04);
      vFarLeaf = 0.0;
    } else {
      // Deeper in the crown and lower down, the leaves are in their own shade.
      diffuseColor.rgb *= (0.62 + 0.38 * smoothstep(-1.0, 0.8, d.y)) * (0.8 + 0.4 * habNoise2(q * 3.1 + 1.3));
      vFarLeaf = 1.0;
    }
    vFarNormal = n;
  }
`;

const TREE_NORMAL = /* glsl */ `
  normal = normalize((viewMatrix * vec4(vFarNormal, 0.0)).xyz);
`;

const TREE_EMISSIVE = /* glsl */ `
  // Light through the leaves, seen against the sun.
  {
    vec3 toSun = uAirSuns[0];
    float behind = pow(max(dot(-vFarToEye, toSun), 0.0), 4.0);
    totalEmissiveRadiance += diffuseColor.rgb * uFarSun * behind * 0.12 * vFarLeaf;
  }
`;

const TREE_BAND = /* glsl */ `
  float farBandT(float x, float a, float b, float w) {
    return clamp((min(x - a, b - x)) / max(w, 1e-4) + 0.5, 0.0, 1.0);
  }
`;

/** Every tree that stands as a real crown: its place in the park's unrolled frame and its look. */
export function standingTrees(trees: readonly TreeRecord[], quality: Quality) {
  // At low quality, a third of them; at medium, two in three.
  const keep = quality === 'high' ? 1 : quality === 'medium' ? 0.67 : 0.34;
  return trees.filter((t, i) => treeStands(t.x, t.z, t.hue) && fract(i * 0.6180339) < keep);
}

export function makeFarTown(quality: Quality, sunLight: THREE.Color) {
  const group = new THREE.Group();
  group.name = 'far-town';
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const wallMaterial = patchMaterial(new THREE.MeshStandardMaterial({ name: 'habitat-far-walls', roughness: 0.88, metalness: 0 }), {
    key: 'far-walls',
    vertexPars: WALL_VERTEX_PARS,
    vertexTransform: WALL_VERTEX,
    fragmentPars: WALL_FRAGMENT_PARS,
    fragmentAlbedo: WALL_ALBEDO,
    fragmentSurface: WALL_SURFACE
  });
  const roofMaterial = patchMaterial(new THREE.MeshStandardMaterial({ name: 'habitat-far-roofs', roughness: 0.8, metalness: 0 }), {
    key: 'far-roofs',
    fragmentPars: ROOF_FRAGMENT_PARS,
    fragmentAlbedo: ROOF_ALBEDO
  });
  const treeMaterial = patchMaterial(
    new THREE.MeshStandardMaterial({ name: 'habitat-far-trees', roughness: 0.92, metalness: 0, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide }),
    {
      key: 'far-trees',
      uniforms: { uFarSun: { value: sunLight } },
      vertexPars: TREE_VERTEX_PARS,
      vertexTransform: TREE_VERTEX,
      fragmentPars: TREE_FRAGMENT_PARS + TREE_BAND,
      fragmentAlbedo: TREE_ALBEDO,
      fragmentNormal: TREE_NORMAL,
      fragmentEmissive: TREE_EMISSIVE
    }
  );
  materials.push(wallMaterial, roofMaterial, treeMaterial);

  const turnOf = valleyPlan(0).towns.map((t) => t.turn);
  const scale = new THREE.Vector3();
  const colour = new THREE.Color();

  // Stand-ins, never drawn, so that the town's shader programs are made with all the park's others before its first
  // frame rather than in the middle of the walk; the real meshes take their place once the painter has read back
  // where the houses and trees stand.
  const standIn = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.InstancedMesh(geometry, material, 1);
    // Coloured per instance like the real ones: that is part of what a program is made for.
    mesh.setColorAt(0, colour.setRGB(0, 0, 0));
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  const standIns = [standIn(boxGeometry(), wallMaterial), standIn(gableGeometry(), roofMaterial), standIn(cardGeometry(), treeMaterial)];
  const dropStandIns = () => {
    for (const mesh of standIns.splice(0)) {
      group.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
    }
  };

  /** Stand the houses and trees the painter read back. */
  function build(houses: readonly HouseRecord[], trees: readonly TreeRecord[]) {
    dropStandIns();
    // The towers on the square at the end of the mall: glass, with their top storeys set back.
    const blocks: (HouseRecord & { look: HouseLook; base: number })[] = houses.map((h) => ({ ...h, look: houseLook(h), base: 0 }));
    TOWERS.forEach((t, i) => {
      const record: HouseRecord = { x: t.x, z: t.z, halfX: t.half, halfZ: t.half, eave: t.height * (1 - TOWER_CROWN), rise: 0, roof: 1, town: 0, seed: 0.31 + i * 0.17 };
      const look: HouseLook = { wall: [0.36, 0.38, 0.4], roof: [0.32, 0.33, 0.34], storey: 3.8, bay: 1.6, facade: FACADE.curtain, seed: i * 0.3 };
      blocks.push({ ...record, look, base: 0 });
      blocks.push({ ...record, halfX: t.half - TOWER_SETBACK_M, halfZ: t.half - TOWER_SETBACK_M, eave: t.height * TOWER_CROWN, look, base: t.height * (1 - TOWER_CROWN) });
    });

    const walls = new THREE.InstancedMesh(boxGeometry(), wallMaterial, blocks.length);
    walls.name = 'far-walls';
    const roofs = blocks.filter((b) => b.roof > 1.5 && b.rise > 0.2);
    const gables = roofs.filter((b) => b.roof < 3.5);
    const hips = roofs.filter((b) => b.roof >= 3.5);
    const gableMesh = new THREE.InstancedMesh(gableGeometry(), roofMaterial, Math.max(gables.length, 1));
    const hipMesh = new THREE.InstancedMesh(hipGeometry(), roofMaterial, Math.max(hips.length, 1));
    gableMesh.name = 'far-gables';
    hipMesh.name = 'far-hips';
    gableMesh.count = gables.length;
    hipMesh.count = hips.length;

    const roofAttr = new Float32Array(blocks.length * 3);
    const lookAttr = new Float32Array(blocks.length * 4);
    const m = new THREE.Matrix4();
    blocks.forEach((b, i) => {
      const u = b.x - PARK_ANCHOR.sM;
      const v = b.z - PARK_ANCHOR.zM;
      const yaw = -(turnOf[b.town] ?? 0);
      walls.setMatrixAt(i, matrixAt(u, v, b.base - SINK_M, yaw, scale.set(2 * b.halfX, b.eave + SINK_M, 2 * b.halfZ), m));
      walls.setColorAt(i, colour.setRGB(b.look.wall[0], b.look.wall[1], b.look.wall[2]));
      roofAttr.set(b.look.roof, i * 3);
      lookAttr.set([b.look.storey, b.look.bay, b.look.facade, b.look.seed], i * 4);
    });
    walls.geometry.setAttribute('farRoof', new THREE.InstancedBufferAttribute(roofAttr, 3));
    walls.geometry.setAttribute('farLook', new THREE.InstancedBufferAttribute(lookAttr, 4));

    const placeRoof = (mesh: THREE.InstancedMesh, list: typeof roofs) => {
      list.forEach((b, i) => {
        const u = b.x - PARK_ANCHOR.sM;
        const v = b.z - PARK_ANCHOR.zM;
        // Kind 2 has its ridge along the town's x, kind 3 along its z; a hipped roof's ridge runs the long way.
        const alongZ = b.roof > 2.5 && b.roof < 3.5 ? true : b.roof >= 3.5 ? b.halfZ > b.halfX : false;
        const yaw = -(turnOf[b.town] ?? 0) + (alongZ ? Math.PI / 2 : 0);
        const length = 2 * (alongZ ? b.halfZ : b.halfX) + 2 * EAVES_M;
        const width = 2 * (alongZ ? b.halfX : b.halfZ) + 2 * EAVES_M;
        mesh.setMatrixAt(i, matrixAt(u, v, b.eave - 0.05, yaw, scale.set(length, b.rise, width), m));
        const c = b.look.roof;
        mesh.setColorAt(i, colour.setRGB(c[0], c[1], c[2]));
      });
    };
    placeRoof(gableMesh, gables);
    placeRoof(hipMesh, hips);

    const standing = standingTrees(trees, quality);
    const crowns = new THREE.InstancedMesh(cardGeometry(), treeMaterial, Math.max(standing.length, 1));
    crowns.name = 'far-trees';
    crowns.count = standing.length;
    const treeAttr = new Float32Array(Math.max(standing.length, 1) * 4);
    standing.forEach((t, i) => {
      crowns.setMatrixAt(i, matrixAt(t.x - PARK_ANCHOR.sM, t.z - PARK_ANCHOR.zM, 0, 0, 1, m));
      // The painter's greens (see shellCrowns), a little lighter: these are seen from the side, in the light.
      const k = t.hue / 15;
      colour.setRGB(0.036 + 0.049 * k, 0.075 + 0.05 * k, 0.024 + 0.008 * k).multiplyScalar(1.25);
      crowns.setColorAt(i, colour);
      treeAttr.set([t.radius, t.height, k, fract(t.x * 0.137 + t.z * 0.071)], i * 4);
    });
    crowns.geometry.setAttribute('farTree', new THREE.InstancedBufferAttribute(treeAttr, 4));

    for (const mesh of [walls, gableMesh, hipMesh, crowns]) {
      // They spread over kilometres round the eye: one bounding sphere would always be in view.
      mesh.frustumCulled = false;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      geometries.push(mesh.geometry);
      group.add(mesh);
    }
    return { houses: blocks.length, trees: standing.length };
  }

  return {
    group,
    build,
    dispose() {
      dropStandIns();
      for (const g of geometries) g.dispose();
      for (const mat of materials) mat.dispose();
    }
  };
}

export type FarTown = ReturnType<typeof makeFarTown>;
