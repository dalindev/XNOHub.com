import * as THREE from 'three';
import { EARTH_RADIUS_KM, KM, unitToLatLon } from '@/lib/geo';
import { METRE } from '@/lib/chase-camera';

// The space city: an O'Neill cylinder (the "Island Three" design), 8 km across
// and 24 km long, 1,200 km up: above the air's drag and the crowded shells of
// satellites (the Starlinks pass 650 km below).
//   - Three valleys of land run its length, with three strips of window between them.
//   - Three mirrors outside the windows turn sunlight in onto the valley opposite.
//   - It turns once in 127 s (0.473 rpm), which presses people to the ground with 0.99 g.

/** How the city is seen: on foot in its park, or from outside. */
export type SpaceCityCam = 'walk' | 'exterior';

export interface SpaceCityInfo {
  altKm: number;
  speedKms: number;
  spinRpm: number;
  gravityG: number;
  diameterKm: number;
  lengthKm: number;
  lat: number;
  lon: number;
  cam: SpaceCityCam;
}

export const SPACE_CITY = {
  /** Orbital altitude above mean Earth radius (km). */
  altitudeKm: 1200,
  /** One orbit at 1,200 km (s): 109 minutes, from Kepler's third law. */
  periodS: 6556,
  /** How far the orbit's plane is turned from the line between day and night (radians): 30°. */
  orbitTiltRad: Math.PI / 6,
  /** Colossal O'Neill Cylinder radius (metres) — 8 km diameter! */
  radiusM: 4000,
  /** Colossal O'Neill Cylinder length (metres) — 24 km long! */
  lengthM: 24000,
  /** Rotation rate (RPM) — ~0.473 RPM at 4 km radius produces ~1.0 g Earth gravity! */
  spinRpm: 0.473,
  /** Centripetal acceleration at the inner hull: omega^2 * R / 9.80665 (≈ 1.0 g). */
  get gravityG() {
    const omega = (this.spinRpm * 2 * Math.PI) / 60;
    return (omega * omega * this.radiusM) / 9.80665;
  },
  /** The hull's structure and soil: the ground people stand on is this far inside the outer radius (metres). */
  hullDepthM: 40,
  /** Scene-unit scale: 1 local unit = 1 metre. */
  scale: METRE
} as const;

/** Land and window strips alternate round the hull, three of each, 60° wide. */
export const STRIP_ARC = Math.PI / 3;

/**
 * The angle round the spin axis of land strip `i`'s centre line (i = 0, 1, 2), measured from the hull's local −Y
 * ("down" for someone standing on strip 0) towards +X, the way the hull turns. A point at angle a, r metres from
 * the axis, is (r sin a, −r cos a, z) in hull-local metres: the angle THREE.CylinderGeometry uses once its axis is
 * turned onto Z. The outside of the hull and the inside both take their strips from here.
 */
export const landCentre = (i: number) => (i * 2 * Math.PI) / 3;

/** The centre line of the window strip that follows land strip `i` the way the hull turns. */
export const windowCentre = (i: number) => landCentre(i) + STRIP_ARC;

export interface SpaceCityPose {
  /** The hull's centre, scene frame (Earth radii). */
  pos: THREE.Vector3;
  /** The orbit's own directions there: away from the Earth, the way the city travels, and the orbit's normal (30° from the Sun). */
  up: THREE.Vector3;
  fwd: THREE.Vector3;
  side: THREE.Vector3;
  /** The hull's own axes in the scene, before its spin: Z is the spin axis, pointing away from the Sun. */
  hullX: THREE.Vector3;
  hullY: THREE.Vector3;
  hullZ: THREE.Vector3;
  /** How far the hull has turned about hullZ (radians, 0 to 2π): the ground under strip 0 moves towards hull +X. */
  spinRad: number;
  altKm: number;
  speedKms: number;
  lat: number;
  lon: number;
}

const TAU = 2 * Math.PI;
const NORTH = new THREE.Vector3(0, 1, 0);
const NOON = new THREE.Vector3(1, 0, 0);
const sun = new THREE.Vector3();
const near = new THREE.Vector3();
const far90 = new THREE.Vector3();
const pose: SpaceCityPose = {
  pos: new THREE.Vector3(),
  up: new THREE.Vector3(),
  fwd: new THREE.Vector3(),
  side: new THREE.Vector3(),
  hullX: new THREE.Vector3(),
  hullY: new THREE.Vector3(),
  hullZ: new THREE.Vector3(),
  spinRad: 0,
  altKm: SPACE_CITY.altitudeKm,
  speedKms: (TAU * (EARTH_RADIUS_KM + SPACE_CITY.altitudeKm)) / SPACE_CITY.periodS,
  lat: 0,
  lon: 0
};

/**
 * Where the city is at `timeMs`, and how it is turned.
 *
 * Its orbit never enters the Earth's shadow, so its mirrors always have the
 * Sun: the plane of the orbit faces the Sun but for 30° (a sun-synchronous
 * orbit some two hours of local time from the line between day and night;
 * anything under 32° clears the shadow at this height). Half of each orbit
 * the Earth below is in morning light, the other half it is night down there
 * with a lit rim.
 *
 * The spin axis points at the Sun, held there as a gyroscope holds. From
 * inside, the Earth wheels once round the windows with every turn of the hull,
 * and drifts up and down the valley by 30° as the city goes round its orbit.
 *
 * `timeMs` 0 is the point of the orbit nearest the Sun. Returns one shared
 * object, overwritten by the next call.
 */
export function spaceCityPoseAt(timeMs: number, sunDir: THREE.Vector3 = NOON): SpaceCityPose {
  const { pos, up, fwd, side, hullX, hullY, hullZ } = pose;
  const r = 1 + SPACE_CITY.altitudeKm * KM;
  const tSec = timeMs / 1000;
  const theta = ((((tSec % SPACE_CITY.periodS) + SPACE_CITY.periodS) % SPACE_CITY.periodS) / SPACE_CITY.periodS) * TAU;

  // The hull: its axis away from the Sun, hullX and hullY square to it.
  sun.copy(sunDir).normalize();
  hullX.crossVectors(NORTH, sun);
  if (hullX.lengthSq() < 1e-8) hullX.set(0, 0, 1).cross(sun);
  hullX.normalize();
  hullY.crossVectors(hullX, sun); // −(sun × hullX)
  hullZ.copy(sun).negate();

  // The orbit's normal, 30° from the Sun; `near` is the direction in its plane nearest the Sun, `far90` a quarter turn on.
  const tilt = SPACE_CITY.orbitTiltRad;
  side.copy(sun).multiplyScalar(Math.cos(tilt)).addScaledVector(hullX, Math.sin(tilt));
  near.copy(sun).addScaledVector(side, -Math.cos(tilt)).normalize();
  far90.crossVectors(side, near);

  const c = Math.cos(theta);
  const s = Math.sin(theta);
  up.copy(near).multiplyScalar(c).addScaledVector(far90, s);
  fwd.copy(near).multiplyScalar(-s).addScaledVector(far90, c);
  pos.copy(up).multiplyScalar(r);

  const turnS = 60 / SPACE_CITY.spinRpm;
  pose.spinRad = ((((tSec % turnS) + turnS) % turnS) / turnS) * TAU;
  const ll = unitToLatLon(pos);
  pose.lat = ll.lat;
  pose.lon = ll.lon;
  return pose;
}

/** How far before the point of its orbit nearest the Sun a visit finds the city (s): an eighth of an orbit, 45°. */
const VISIT_LEAD_S = SPACE_CITY.periodS / 8;
let visitZeroMs: number | null = null;

/**
 * Start a visit at `simMs` on the sim clock. The city is our own invention, so where it is on its orbit at any
 * moment is ours to say, and a visit finds it coming up to the middle of the morning side: the Earth below is in
 * daylight then and stays so for the next half hour or more. From there the clock runs as the sim's does.
 */
export function beginCityVisit(simMs: number) {
  visitZeroMs = simMs + VISIT_LEAD_S * 1000;
}

/** The city's own time for spaceCityPoseAt (ms since it last passed the point nearest the Sun) at `simMs` on the sim clock. */
export function cityTimeMs(simMs: number) {
  if (visitZeroMs === null) beginCityVisit(simMs);
  return simMs - (visitZeroMs as number);
}
