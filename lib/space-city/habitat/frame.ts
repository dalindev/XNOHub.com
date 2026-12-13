import * as THREE from 'three';
import { SPACE_CITY, STRIP_ARC, landCentre } from '@/lib/space-city/config';
import { METRE } from '@/lib/chase-camera';

// Inside the habitat everything is in metres, in the "park frame": the origin
// is a point on the ground (the hull's inner face) where the visitor walks,
// +Y is up (towards the spin axis, 3,960 m overhead), +Z runs along the
// cylinder and +X along the ground the way the hull turns ("spinward").
//
// The ground is the inside of a cylinder, so places are also given unrolled:
// u metres spinward along the ground, v metres along the axis, h metres above
// the ground. Flat plans are drawn in (u, v, h) and bent onto the hull here.
// Across a 300 m park the ground curls up by under 3 m; by the nearest window,
// 800 m away, it has risen 80 m, and it goes on up and over the top.

/** Radius of the ground: the hull's inner face (m). */
export const FLOOR_R = SPACE_CITY.radiusM - SPACE_CITY.hullDepthM;
/** How fast the hull turns (rad/s): once in 127 s. */
export const SPIN_RAD_S = (SPACE_CITY.spinRpm * 2 * Math.PI) / 60;
/** Half the width of a land strip, measured along the ground (m). */
export const STRIP_HALF_M = (FLOOR_R * STRIP_ARC) / 2;
/** Half the cylinder's length (m). */
export const HALF_LENGTH_M = SPACE_CITY.lengthM / 2;

/**
 * Where the park frame's origin is on the hull: on land strip 0, `sM` metres
 * spinward of its centre line and `zM` metres along the axis from the middle.
 * That leaves the nearest window 800 m away on the spinward side, the end cap
 * with the docking hub 6 km behind and 18 km of valley ahead (towards −Z).
 */
export const PARK_ANCHOR = { strip: 0, sM: 1270, zM: 6000 } as const;

/** The anchor's angle round the axis (see landCentre in ../config). */
export const ANCHOR_ANGLE = landCentre(PARK_ANCHOR.strip) + PARK_ANCHOR.sM / FLOOR_R;

export interface Unrolled {
  /** Metres spinward along the ground from the park frame's origin. */
  u: number;
  /** Metres along the cylinder's axis. */
  v: number;
  /** Metres above the ground (the hull's inner face). */
  h: number;
}

const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);
const q = new THREE.Quaternion();
const s3 = new THREE.Vector3();

/** Unrolled (u, v, h) → a point in the park frame. */
export function toPark(u: number, v: number, h: number, out = new THREE.Vector3()) {
  const a = u / FLOOR_R;
  const r = FLOOR_R - h;
  return out.set(r * Math.sin(a), FLOOR_R - r * Math.cos(a), v);
}

/** A point in the park frame → unrolled. */
export function toUnrolled(p: THREE.Vector3, out: Unrolled = { u: 0, v: 0, h: 0 }) {
  const dy = FLOOR_R - p.y;
  out.u = Math.atan2(p.x, dy) * FLOOR_R;
  out.v = p.z;
  out.h = FLOOR_R - Math.hypot(p.x, dy);
  return out;
}

/** "Up" at u: towards the spin axis. */
export function upAt(u: number, out = new THREE.Vector3()) {
  const a = u / FLOOR_R;
  return out.set(-Math.sin(a), Math.cos(a), 0);
}

/** The turn that stands a thing upright at u: about the cylinder's axis, by u / R. */
export function uprightAt(u: number, out = new THREE.Quaternion()) {
  return out.setFromAxisAngle(Z, u / FLOOR_R);
}

/** Stand an object on the hull at (u, v), h metres up, turned `yaw` about its own vertical. */
export function placeAt(obj: THREE.Object3D, u: number, v: number, h = 0, yaw = 0) {
  toPark(u, v, h, obj.position);
  uprightAt(u, obj.quaternion);
  if (yaw) obj.quaternion.multiply(q.setFromAxisAngle(Y, yaw));
  return obj;
}

/** The same as a matrix, for instanced meshes. */
export function matrixAt(u: number, v: number, h: number, yaw: number, scale: THREE.Vector3 | number, out = new THREE.Matrix4()) {
  const turn = uprightAt(u, new THREE.Quaternion());
  if (yaw) turn.multiply(q.setFromAxisAngle(Y, yaw));
  if (typeof scale === 'number') s3.setScalar(scale);
  else s3.copy(scale);
  return out.compose(toPark(u, v, h), turn, s3);
}

/**
 * Bend a geometry drawn flat, with x = u, y = h, z = v, onto the hull, in
 * place. Normals and tangents turn with it. A long thing (a path, a wall, the
 * water of a pond) drawn this way follows the ground's curve exactly.
 */
export function bendGeometry<T extends THREE.BufferGeometry>(geo: T): T {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const tan = geo.getAttribute('tangent') as THREE.BufferAttribute | undefined;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i);
    const a = u / FLOOR_R;
    const c = Math.cos(a);
    const s = Math.sin(a);
    toPark(u, pos.getZ(i), pos.getY(i), p);
    pos.setXYZ(i, p.x, p.y, p.z);
    for (const attr of [nor, tan]) {
      if (!attr) continue;
      const x = attr.getX(i);
      const y = attr.getY(i);
      attr.setXY(i, x * c - y * s, x * s + y * c);
    }
  }
  pos.needsUpdate = true;
  if (nor) nor.needsUpdate = true;
  if (tan) tan.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/** The pull towards the ground h metres up (m/s²): spin gravity fades towards the axis. 9.72 on the ground, 0.99 g. */
export const gravityAt = (h: number) => SPIN_RAD_S * SPIN_RAD_S * (FLOOR_R - h);

/**
 * How far against the spin (−u) a thing dropped from rest lands, after
 * falling `dropM` metres: it keeps the slower sideways speed it had higher
 * up while the ground runs on under it. 0.6 m for a 12 m waterfall.
 */
export function coriolisDrift(dropM: number) {
  const g = gravityAt(0);
  const t = Math.sqrt((2 * dropM) / g);
  return (SPIN_RAD_S * g * t * t * t) / 3;
}

/** Park frame (metres) → the hull's own frame (metres; the axis along Z, strip 0's centre line at −Y). */
export function parkToHull(out = new THREE.Matrix4()) {
  const turn = new THREE.Matrix4().makeRotationZ(ANCHOR_ANGLE);
  return out
    .makeTranslation(0, 0, PARK_ANCHOR.zM)
    .multiply(turn)
    .multiply(new THREE.Matrix4().makeTranslation(0, -FLOOR_R, 0));
}

const basis = new THREE.Matrix4();
const turned = new THREE.Matrix4();
const hull = parkToHull();

/**
 * Park frame (metres) → the scene (Earth radii), for a hull at `pos` whose
 * own axes are `hullX`, `hullY`, `hullZ` (see spaceCityPoseAt), turned
 * `spinRad` about hullZ: where the outside world is, seen from a point in the
 * park. With `scale` 1 it keeps metres, for turning directions only.
 */
export function parkToScene(
  pos: THREE.Vector3,
  hullX: THREE.Vector3,
  hullY: THREE.Vector3,
  hullZ: THREE.Vector3,
  spinRad: number,
  out = new THREE.Matrix4(),
  scale = METRE
) {
  basis.makeBasis(hullX, hullY, hullZ);
  basis.scale(s3.setScalar(scale));
  basis.setPosition(pos);
  return out.copy(basis).multiply(turned.makeRotationZ(spinRad)).multiply(hull);
}

export type HullPart = 'land' | 'window' | 'cap';

export interface HullHit {
  /** Metres along the ray to the hull. */
  dist: number;
  part: HullPart;
  /** Which of the three land or window strips (0 for a cap). */
  strip: number;
  /** Angle round the axis, 0 to 2π (see landCentre). */
  angle: number;
  /** Along the axis from the middle of the cylinder (m). */
  z: number;
}

/**
 * What a line of sight from `origin` along `dir` (park frame, `dir` of unit
 * length) meets first: a land strip, a window, or an end cap (taken as flat).
 */
export function hullAlong(origin: THREE.Vector3, dir: THREE.Vector3): HullHit {
  // The wall: (x)² + (y − R)² = R² about the axis x = 0, y = R.
  const ox = origin.x;
  const oy = origin.y - FLOOR_R;
  const a = dir.x * dir.x + dir.y * dir.y;
  let dist = Infinity;
  if (a > 1e-12) {
    const b = ox * dir.x + oy * dir.y;
    const c = ox * ox + oy * oy - FLOOR_R * FLOOR_R;
    const disc = b * b - a * c;
    if (disc >= 0) dist = (-b + Math.sqrt(disc)) / a;
  }
  const zHull = origin.z + PARK_ANCHOR.zM;
  const zAt = zHull + dir.z * dist;
  if (!(Math.abs(zAt) <= HALF_LENGTH_M)) {
    const toCap = ((dir.z > 0 ? HALF_LENGTH_M : -HALF_LENGTH_M) - zHull) / dir.z;
    const x = ox + dir.x * toCap;
    const y = oy + dir.y * toCap;
    return { dist: toCap, part: 'cap', strip: 0, angle: wrap(Math.atan2(x, -y) + ANCHOR_ANGLE), z: Math.sign(dir.z) * HALF_LENGTH_M };
  }
  const angle = wrap(Math.atan2(ox + dir.x * dist, -(oy + dir.y * dist)) + ANCHOR_ANGLE);
  // Strips are 60° wide, land centred on 0°, 120°, 240°: six sectors starting half a strip back.
  const sector = Math.floor(wrap(angle + STRIP_ARC / 2) / STRIP_ARC) % 6;
  return { dist, part: sector % 2 === 0 ? 'land' : 'window', strip: sector >> 1, angle, z: zAt };
}

const wrap = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
