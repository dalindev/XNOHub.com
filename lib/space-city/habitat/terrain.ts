import * as THREE from 'three';
import { bendGeometry } from './frame';
import { makeGroundTiles } from './ground-detail';
import { groundMesh } from './ground-mesh';
import { groundPlan } from './ground-plan';
import { makeGroundMaterial } from './ground-shader';
import type { Quality } from './light';
import type { HabitatContext, HabitatModule } from './world';

// The hilltop's ground: its shape (./ground-mesh), every corner standing on
// the park's plan (./park) to within a centimetre or two where people walk,
// in squares from 8 m on the level promenade down to 25 cm along the shore,
// the rim and the rock's foot; and what it is made of (./ground-shader),
// worked out for every pixel from the plan's distances (./ground-plan) and
// five small pictures drawn by the graphics card (./ground-detail). It
// reaches past the hilltop's edge, down the wall under the rim and the bank
// below it to the valley floor, where the hull (./shell) takes over. Where the
// rock stands more than 60 cm deep the rock (./rock) draws the ground instead.

interface BentPiece {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
}

// Pure work, done once per page and kept for a remount: the pieces bent onto the hull, and the plan as half floats.
const bent = new Map<Quality, BentPiece[]>();
let planHalves: Uint16Array | null = null;

function bentPieces(quality: Quality): BentPiece[] {
  let pieces = bent.get(quality);
  if (!pieces) {
    pieces = groundMesh(quality).pieces.map((piece) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(piece.position), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(piece.normal), 3));
      bendGeometry(geo);
      return {
        position: geo.getAttribute('position').array as Float32Array,
        normal: geo.getAttribute('normal').array as Float32Array,
        index: piece.index
      };
    });
    bent.set(quality, pieces);
  }
  return pieces;
}

/** The plan as a texture: four distances (m) a texel, read between texels by the card, as half floats so any card can. */
function planTexture() {
  const plan = groundPlan();
  if (!planHalves) {
    planHalves = new Uint16Array(plan.data.length);
    for (let k = 0; k < plan.data.length; k++) planHalves[k] = THREE.DataUtils.toHalfFloat(plan.data[k]);
  }
  const texture = new THREE.DataTexture(planHalves, plan.width, plan.height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.name = 'ground-plan';
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function makeTerrain(ctx: HabitatContext): HabitatModule {
  const group = new THREE.Group();
  group.name = 'habitat-terrain';

  const tiles = makeGroundTiles(ctx.quality);
  const plan = planTexture();
  const material = makeGroundMaterial({ ...tiles.textures, plan });

  const geometries = bentPieces(ctx.quality).map((piece, i) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(piece.position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(piece.normal, 3));
    geo.setIndex(new THREE.BufferAttribute(piece.index, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `ground-${i}`;
    // It shades nothing worth a shadow: the sun is 32 degrees up and the lawn dips gently. Things on it cast onto it.
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    return geo;
  });

  return {
    name: 'terrain',
    object: group,
    prepare(gl) {
      tiles.bake(gl);
    },
    dispose() {
      for (const geo of geometries) geo.dispose();
      material.dispose();
      plan.dispose();
      tiles.dispose();
    }
  };
}
