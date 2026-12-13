import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { AIR, setAir } from './air';
import { hullAlong, toPark } from './frame';
import { PARK } from './park';

// Daylight in the park. An O'Neill cylinder is lit by mirrors outside its
// windows: each valley gets the Sun's image through the window opposite it,
// and the mirrors are held still, so it is always the same hour. Here that
// hour is mid-afternoon: the Sun stands 32° up at the head of the valley, a
// little to spinward, lighting the face of the rock and the waterfall and
// throwing long shadows up the lawn.
//
// Light is in three's units: a white matte surface square to the sun sends
// back SUN_STRENGTH / π. The film is exposed for that (see ./render).

/** Towards the park's sun, park frame. Its line from the promenade leaves through the window overhead, 12 km down the valley. */
export const SUN_DIR = new THREE.Vector3(0.094, 0.53, -0.843).normalize();
/** The sunlight's strength before the air takes its share. */
export const SUN_STRENGTH = 5.2;
/** The Sun's radius in the sky (radians): 0.267°. */
export const SUN_RADIUS = 0.00466;

export type Quality = 'low' | 'medium' | 'high';

/** Sunlight left after `metres` of the park's air: the blue is scattered out first, so the light is warm. */
export function sunlightAfter(metres: number, out = new THREE.Color()) {
  const r = AIR.rayleigh.value;
  const m = AIR.mie.value;
  return out.setRGB(Math.exp(-(r.x + m) * metres), Math.exp(-(r.y + m) * metres), Math.exp(-(r.z + m) * metres));
}

export function makeLights(quality: Quality) {
  setAir(SUN_DIR, new THREE.Color(SUN_STRENGTH, SUN_STRENGTH, SUN_STRENGTH), {
    // Light off the valleys overhead and the air's own second bounce: a little, greyer than the sky.
    ambient: new THREE.Color(0.1, 0.12, 0.16)
  });
  // How much air the sunlight crosses on its way from the window to the park.
  const eye = toPark(PARK.spawn.u, PARK.spawn.v, PARK.plateauH + 1.7);
  const beam = hullAlong(eye, SUN_DIR);
  const colour = sunlightAfter(beam.dist);

  const sun = new SunLight(colour, SUN_STRENGTH);
  sun.name = 'habitat-sun';
  sun.position.copy(SUN_DIR);
  sun.castShadow = quality !== 'low';
  sun.shadow.mapSize.setScalar(quality === 'high' ? 4096 : 2048);
  // Shadows are drawn out to here from the eye (m); two cascades share it.
  sun.shadow.camera.far = 220;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;

  // A little fill on top of the light the cylinder itself gives (the park's environment, see ./world):
  // blue from the air overhead, green-brown off the ground.
  const sky = new THREE.HemisphereLight(0xa9c3f2, 0x5a5540, 0.45);
  sky.name = 'habitat-sky';

  return {
    sun,
    sky,
    /** The sunlight's colour at the park, without its strength. */
    colour,
    beam,
    dispose() {
      sun.dispose();
      sky.dispose();
    }
  };
}
