import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { inAir } from './shading';

// The park's models: made in Blender by the scripts in scripts/blender/park
// (see scripts/blender/lib/xno.py for how they are drawn), served from
// public/models/space-city/park as Draco-compressed glTF with WebP images.
//
// A module fetches its models when it is made and waits for them in its
// prepare() (the park opens once they are in, see ./world). Each model is
// fetched and decoded once per page: a second visit to the park takes it from
// memory.
//
// Models stand on their origin with +Y up and their front towards +Z; placeAt
// (./frame) at yaw 0 then faces them into the park (+v).

/** Where the models are served from. */
export const MODELS_URL = '/models/space-city/park/';
/** three's own Draco decoder, copied from three/examples/jsm/libs/draco/gltf. */
const DRACO_URL = '/draco/';

let loader: GLTFLoader | null = null;
let draco: DRACOLoader | null = null;
const fetched = new Map<string, Promise<GLTF>>();

function gltfLoader() {
  if (!loader) {
    draco = new DRACOLoader();
    draco.setDecoderPath(DRACO_URL);
    loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
  }
  return loader;
}

/** Fetch a model by name (probe-bench → /models/space-city/park/probe-bench.glb). Later calls share the first. */
export function loadModel(name: string): Promise<GLTF> {
  let p = fetched.get(name);
  if (!p) {
    p = gltfLoader().loadAsync(`${MODELS_URL}${name}.glb`);
    // A failed fetch is not kept: the next visit tries again.
    p.catch(() => fetched.delete(name));
    fetched.set(name, p);
  }
  return p;
}

const inPark = new WeakSet<THREE.Material>();

/**
 * Make a model's meshes ready for the park: every material seen through the park's air (once each, however many
 * meshes share it), shadows cast and taken as asked. Returns `root`.
 */
export function intoPark<T extends THREE.Object3D>(root: T, opts: { castShadow?: boolean; receiveShadow?: boolean } = {}): T {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (inPark.has(m)) continue;
      inPark.add(m);
      inAir(m);
    }
  });
  return root;
}

/**
 * The model's levels of detail as one THREE.LOD: children named <part>_LOD0, _LOD1, … are shown from the distances
 * given (metres from the eye, one per level, the first 0). Anything without the suffix is always drawn. A copy: the
 * model itself is left as it is, so one fetch can be placed many times.
 */
export function withLods(model: THREE.Object3D, distances: readonly number[]): THREE.Object3D {
  const root = new THREE.Group();
  const levels = new Map<string, THREE.Object3D[]>();
  for (const child of model.children) {
    const m = child.name.match(/^(.*)_LOD(\d+)$/);
    if (!m) {
      root.add(child.clone());
      continue;
    }
    const list = levels.get(m[1]) ?? [];
    list[Number(m[2])] = child;
    levels.set(m[1], list);
  }
  for (const [name, list] of levels) {
    const lod = new THREE.LOD();
    lod.name = name;
    list.forEach((level, i) => level && lod.addLevel(level.clone(), distances[Math.min(i, distances.length - 1)] ?? i * 50));
    root.add(lod);
  }
  return root;
}

/** The first mesh in a model with this name (or any, without a name): for instancing it. */
export function meshOf(model: THREE.Object3D, name?: string): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  model.traverse((o) => {
    if (!found && (o as THREE.Mesh).isMesh && (!name || o.name === name)) found = o as THREE.Mesh;
  });
  return found;
}

/**
 * One draw for many copies of a model's mesh: an InstancedMesh sharing its geometry and material, one matrix each
 * (build them with matrixAt, ./frame). The mesh's own transform within the model is kept.
 */
export function instancesOf(mesh: THREE.Mesh, matrices: readonly THREE.Matrix4[]): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, matrices.length);
  inst.name = mesh.name;
  const local = new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale);
  const m = new THREE.Matrix4();
  matrices.forEach((mat, i) => inst.setMatrixAt(i, m.multiplyMatrices(mat, local)));
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = mesh.castShadow;
  inst.receiveShadow = mesh.receiveShadow;
  inst.computeBoundingSphere();
  return inst;
}

/** Free a model's GPU memory (geometries, materials, textures). The fetched model stays in memory for the next visit. */
export function releaseModel(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const v of Object.values(m)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
      m.dispose();
    }
  });
}
