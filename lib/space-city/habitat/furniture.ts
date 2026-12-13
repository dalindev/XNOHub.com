import * as THREE from 'three';
import { drawBridge, drawCanopies, drawFurnishings, drawPavilion, drawRim, drawRockSteps, type BuildDetail } from './furniture-build';
import { KIT_PARTS, makeKit, type Kit } from './furniture-kit';
import { makeFurnitureMaterials } from './furniture-materials';
import { furnitureBlockers } from './furniture-plan';
import { makeSignTexture } from './furniture-sign';
import type { Quality } from './light';
import type { HabitatContext, HabitatModule } from './world';

// What is built in the park: the glass rail along the promenade's rim and the
// stone parapet round the rest of the hilltop, the two canopies over the
// promenade, its benches, lamps, planters, bins, steles, bollards and
// telescopes, the slab bridge in front of the fall, the steps of the rock path
// and the pavilion on its terrace.
//
// Everything of one material in one part of the park is one mesh: the
// promenade (with the rim round the hilltop) and the park beyond it, each in
// up to five materials, so the whole of it is at most nine draws, and looking
// out down the valley the park behind is not drawn at all.

/** How finely round and curved things are drawn at each quality. */
const DETAIL: Record<Quality, BuildDetail> = {
  high: { round: 12, lump: 8, arc: 44 },
  medium: { round: 8, lump: 6, arc: 30 },
  low: { round: 6, lump: 5, arc: 22 }
};

type Part = (typeof KIT_PARTS)[number];

interface Baked {
  attributes: [string, Float32Array, number][];
  index: Uint32Array;
}

type Area = 'promenade' | 'park';

/** The two halves of what is built, and what each is drawn from. */
const AREAS: Record<Area, (kit: Kit, detail: BuildDetail, quality: Quality) => void> = {
  promenade: (kit, detail, quality) => {
    drawRim(kit, detail);
    drawCanopies(kit, detail, quality);
    drawFurnishings(kit, detail);
  },
  park: (kit, detail) => {
    drawBridge(kit, detail);
    drawRockSteps(kit, detail);
    drawPavilion(kit, detail);
  }
};

// Drawing it all is a fraction of a second of work: done once per page and quality, kept for a remount.
const baked = new Map<Quality, Record<Area, Partial<Record<Part, Baked>>>>();

function bakeAll(quality: Quality) {
  const done = baked.get(quality);
  if (done) return done;
  const out = {} as Record<Area, Partial<Record<Part, Baked>>>;
  for (const area of Object.keys(AREAS) as Area[]) {
    const kit = makeKit();
    AREAS[area](kit, DETAIL[quality], quality);
    out[area] = {};
    for (const part of KIT_PARTS) {
      if (kit[part].vertexCount === 0) continue;
      const geo = kit[part].build();
      out[area][part] = {
        attributes: Object.entries(geo.attributes).map(([name, attr]) => [name, (attr as THREE.BufferAttribute).array as Float32Array, attr.itemSize]),
        index: geo.getIndex()!.array as Uint32Array
      };
    }
  }
  baked.set(quality, out);
  return out;
}

function geometryOf(b: Baked) {
  const geo = new THREE.BufferGeometry();
  for (const [name, array, size] of b.attributes) geo.setAttribute(name, new THREE.BufferAttribute(array, size));
  geo.setIndex(new THREE.BufferAttribute(b.index, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function makeFurniture(ctx: HabitatContext): HabitatModule {
  const group = new THREE.Group();
  group.name = 'habitat-furniture';

  const signMap = makeSignTexture();
  const materials = makeFurnitureMaterials(signMap);
  const geometries: THREE.BufferGeometry[] = [];
  const parts = bakeAll(ctx.quality);
  for (const area of Object.keys(parts) as Area[]) {
    for (const part of KIT_PARTS) {
      const b = parts[area][part];
      if (!b) continue;
      const geo = geometryOf(b);
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, materials[part]);
      mesh.name = `furniture-${area}-${part}`;
      // Glass lets the sunlight through: it throws no shadow, but its glints go out in the shade. A sign's print lies
      // on its stele, whose shadow is its own.
      mesh.castShadow = part !== 'glass' && part !== 'sign';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  return {
    name: 'furniture',
    object: group,
    blockers: furnitureBlockers(),
    dispose() {
      for (const geo of geometries) geo.dispose();
      materials.dispose();
      signMap?.dispose();
    }
  };
}
