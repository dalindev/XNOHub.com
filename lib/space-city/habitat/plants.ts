import * as THREE from 'three';
import { matrixAt } from './frame';
import { makeLeafAtlas } from './plants-atlas';
import { makeGrass } from './plants-grass';
import { makeLowBatch } from './plants-low';
import { makePlantMaterials } from './plants-material';
import { TREE_VARIANTS, plantBlockers, plantTrees, type TreeKind } from './plants-place';
import { growTree, type TreeModel } from './plants-tree';
import type { HabitatContext, HabitatFrame, HabitatModule } from './world';

// What grows in the park: trees, hedges, shrubs, flowers, reeds, ferns, moss
// and grass. The plans are ./plants-place (trees, hedges) and ./plants-under
// (everything low); one material draws them all (./plants-material), with one
// atlas of leaves (./plants-atlas).
//
// The trees are one batch: every tree is an instance of one of a dozen grown
// shapes (./plants-tree), each kept in four versions. Which version a tree
// shows goes by how far off it is, and trees out of view are not drawn at
// all, in the picture or in either shadow map, so the whole wood is one draw.
// The low planting and the hedge are a second batch (./plants-low), and the
// grass near the eye two instanced draws (./plants-grass).

/**
 * A tree shows its full version nearer than the first distance (m, for a
 * tree of its model's own size), its middle one out to the second, its far
 * one to the third and its furthest beyond; it changes back a little later
 * than it changed, so a tree at a line does not flicker between two.
 */
const LOD_M = { high: [30, 72, 130], medium: [22, 60, 110], low: [0, 0, 80] } as const;
const LOD_SLACK = 1.1;
const LEVELS = 4;

const KINDS: TreeKind[] = ['shade', 'light', 'cherry', 'pine'];

export function makePlants(ctx: HabitatContext): HabitatModule {
  const group = new THREE.Group();
  group.name = 'habitat-plants';

  const atlas = makeLeafAtlas(ctx.quality === 'low' ? 256 : 512);
  const materials = makePlantMaterials(atlas, ctx.sunDir);

  // The trees.
  const spots = plantTrees();
  const models = new Map<string, TreeModel>();
  for (const kind of KINDS) for (let v = 0; v < TREE_VARIANTS[kind]; v++) models.set(`${kind}:${v}`, growTree(kind, v));
  let vertexRoom = 0;
  let indexRoom = 0;
  for (const m of models.values()) {
    for (const lod of m.lods) {
      vertexRoom += lod.vertices;
      indexRoom += lod.indices;
    }
  }
  const batch = new THREE.BatchedMesh(spots.length, vertexRoom, indexRoom, materials.batched);
  batch.name = 'trees';
  batch.customDepthMaterial = materials.batchedDepth;
  batch.castShadow = true;
  batch.receiveShadow = true;
  // The batch spans the park; its trees are culled one by one.
  batch.frustumCulled = false;
  batch.sortObjects = false;
  const shapes = new Map<string, number[]>();
  for (const [key, m] of models) {
    shapes.set(
      key,
      m.lods.map((lod) => {
        const geo = lod.toGeometry();
        const id = batch.addGeometry(geo);
        geo.dispose();
        return id;
      })
    );
  }

  const count = spots.length;
  /** Each tree's middle (unrolled u, v, h), the size it is drawn at against its model's, and its four shapes. */
  const where = new Float32Array(count * 4);
  const shapeOf = new Int32Array(count * LEVELS);
  const showing = new Int8Array(count).fill(LEVELS - 1);
  const matrix = new THREE.Matrix4();
  const colour = new THREE.Color();
  spots.forEach((t, i) => {
    const model = models.get(`${t.kind}:${t.variant}`)!;
    const ids = shapes.get(`${t.kind}:${t.variant}`)!;
    const scale = t.height / model.height;
    const id = batch.addInstance(ids[LEVELS - 1]);
    batch.setMatrixAt(id, matrixAt(t.u, t.v, t.h, t.yaw, scale, matrix));
    // No two trees quite the same green: a little warmer or cooler, lighter or darker.
    const shade = 0.9 + 0.2 * ((((t.u * 12.9898 + t.v * 78.233) % 1) + 1) % 1);
    batch.setColorAt(id, colour.setRGB(shade * (1 + 0.07 * t.tint), shade * (1 + 0.02 * t.tint), shade * (1 - 0.1 * t.tint)));
    where.set([t.u, t.v, t.h + t.height * 0.55, scale], i * 4);
    shapeOf.set(ids, i * LEVELS);
  });
  group.add(batch);

  const low = makeLowBatch(materials.batched, materials.batchedDepth);
  group.add(low.batch);

  const grass = makeGrass(ctx.quality);
  group.add(grass.object);

  const lines = LOD_M[ctx.quality];

  return {
    name: 'plants',
    object: group,
    blockers: plantBlockers(),
    update(frame: HabitatFrame) {
      for (let i = 0; i < count; i++) {
        const k = i * 4;
        // A small tree is as far off, to the eye, as a big one further away.
        const far = Math.hypot(where[k] - frame.u, where[k + 1] - frame.v, where[k + 2] - frame.h) / where[k + 3];
        const now = showing[i];
        let next = now;
        while (next < LEVELS - 1 && far > lines[next] * LOD_SLACK) next++;
        while (next > 0 && far < lines[next - 1]) next--;
        if (next !== now) {
          showing[i] = next;
          batch.setGeometryIdAt(i, shapeOf[i * LEVELS + next]);
        }
      }
      low.update(frame.u, frame.v, frame.h);
      grass.update(frame.camera, frame.u, frame.v, frame.h);
    },
    dispose() {
      batch.dispose();
      low.dispose();
      grass.dispose();
      materials.dispose();
      atlas.dispose();
    }
  };
}
