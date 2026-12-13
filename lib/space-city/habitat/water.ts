import * as THREE from 'three';
import { HAB } from './shading';
import { makeFall } from './water-fall';
import { makeMirror } from './water-mirror';
import { makeMist } from './water-mist';
import { makePond } from './water-pond';
import { fallFoot } from './water-plan';
import { makeStream } from './water-stream';
import type { HabitatContext, HabitatFrame, HabitatModule } from './world';

// The park's water, on the plan in ./water-plan: the pond and the plunge pool
// (./water-pond) with the park mirrored in them (./water-mirror), the stream
// down the rock (./water-stream), the fall from its lip (./water-fall), and
// the mist and spray at its foot (./water-mist).
//
// Draw calls: the pools two, the stream, the fall and its mist one each, and
// the fall's shadow. The mirror draws the park once more, at half size, up to
// 24 times a second while the pond is in view: about 2 ms of the CPU's time
// and 0.15 ms of the GPU's each time, under 1 ms a frame on average. Each of
// the water's own draws takes under 0.07 ms of the GPU's time.

export function makeWater(ctx: HabitatContext): HabitatModule {
  const group = new THREE.Group();
  group.name = 'habitat-water';

  const foot = fallFoot();
  /** What every water shader reads: the park's clock and wind, and where the fall comes down (u, v, half its width, 1). */
  const shared = {
    uWaterTime: HAB.time,
    uWaterWind: HAB.wind,
    uWaterFall: { value: new THREE.Vector4(foot.u, foot.v, foot.halfU, 1) }
  };

  const mirror = makeMirror(ctx.quality);
  const pond = makePond(shared, mirror.uniforms);
  const stream = makeStream(ctx.quality, shared);
  const fall = makeFall(ctx.quality, shared, ctx);
  const mist = makeMist(ctx.quality, shared, ctx);
  group.add(pond.object, stream.object, fall.object, mist.object);

  // The mirror image is made for the visitor's own eye only, just before the pond is first drawn in a frame.
  let eye: THREE.PerspectiveCamera | null = null;
  let time = 0;
  pond.under.onBeforeRender = (renderer, scene, camera) => {
    if (eye && camera === eye && scene instanceof THREE.Scene) mirror.render(renderer, scene, eye, pond.object, time);
  };

  return {
    name: 'water',
    object: group,
    update(frame: HabitatFrame) {
      eye = frame.camera;
      time = frame.time;
    },
    dispose() {
      pond.dispose();
      mirror.dispose();
      stream.dispose();
      fall.dispose();
      mist.dispose();
    }
  };
}
