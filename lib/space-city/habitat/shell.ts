import * as THREE from 'three';
import { makeFarCaps } from './far-caps';
import { makePortCap } from './port-cap';
import { makeFarGlass } from './far-glass';
import { makeFarLand } from './far-land';
import { paintLand, type Painted } from './far-paint';
import { makeFarTown } from './far-town';
import type { HabitatContext, HabitatModule } from './world';

// The cylinder itself, seen from inside: everything beyond the hilltop. Three
// valleys of land 4.1 km wide and 24 km long (./far-land, painted from their
// plan by ./far-paint), the town at the foot of the hill standing as real
// houses and trees (./far-town), three windows of glass and the structure
// that holds them (./far-glass), the terraced far cap and the glazed near port.
//
// The windows are where the two scenes meet. The view out (the Earth, the
// black of space) is the main scene, drawn first from the same eye into its
// own picture; a window pane looks that picture up at its own pixel, so the
// Earth moves behind the frames exactly as it would, and then the park's air,
// bloom and exposure are applied to it like everything else.

/** What the window panes show: written each frame by the renderer (./render). */
export const PORTAL = {
  /** The picture of space, as displayed (sRGB, tone mapped), or null for a black sky. */
  space: { value: null as THREE.Texture | null },
  /** The size of the picture being drawn into (pixels). */
  film: { value: new THREE.Vector2(1, 1) },
  /** How bright the Sun's disc is, as a multiple of the sunlight's strength. */
  sunDisc: { value: 80 }
};

export function makeShell(ctx: HabitatContext): HabitatModule {
  const group = new THREE.Group();
  group.name = 'habitat-shell';

  const land = makeFarLand(ctx.sunLight, ctx.skyLight);
  const fill = land.uniforms.uShellFill.value;
  const glass = makeFarGlass(ctx.sunLight, ctx.skyLight, fill, land.uniforms.uShellLandLit.value, PORTAL);
  const caps = makeFarCaps(ctx.sunLight, ctx.skyLight, fill);
  const port = makePortCap(PORTAL);
  const town = makeFarTown(ctx.quality, ctx.sunLight);
  group.add(land.mesh, glass.panes, glass.frame, caps.mesh, port.mesh, town.group);

  let painted: Painted | null = null;
  let started = false;
  let alive = true;

  return {
    name: 'shell',
    object: group,
    prepare(gl) {
      if (started) return;
      started = true;
      // The valleys show as plain countryside until they are painted, a moment after the first frame (longer the first
      // time a browser meets the painter's program); the town stands once the painter has said where.
      paintLand(gl, ctx.quality, ctx.sunDir, () => alive)
        .then((done) => {
          if (!done) return;
          if (!alive) {
            done.dispose();
            return;
          }
          painted = done;
          land.show(done);
          town.build(done.houses, done.trees);
        })
        .catch((e) => console.error('habitat: painting the valleys failed', e));
    },
    update(frame) {
      glass.update();
      land.update(frame.dt);
    },
    dispose() {
      alive = false;
      land.dispose();
      glass.dispose();
      caps.dispose();
      port.dispose();
      town.dispose();
      painted?.dispose();
    }
  };
}
