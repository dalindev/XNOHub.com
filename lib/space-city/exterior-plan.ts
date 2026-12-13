import * as THREE from 'three';
import { SPACE_CITY, STRIP_ARC, landCentre, windowCentre } from './config';
import { ANCHOR_ANGLE, FLOOR_R, HALF_LENGTH_M, PARK_ANCHOR, STRIP_HALF_M } from './habitat/frame';
import { SUN_DIR } from './habitat/light';
import { seeded } from './habitat/noise';

// The city seen from outside, worked out in the hull's own frame: metres, the
// spin axis along +Z (away from the Sun), land strip 0's centre line at −Y, an
// angle a round the axis putting a point at (r sin a, −r cos a) (see
// landCentre in ./config). Everything here is pure arithmetic, so the shapes
// and the light can be tested without a screen.

/** The outer face of the hull over the land (m). */
export const HULL_R = SPACE_CITY.radiusM;
/** The window glass lies at the hull's inner face, flush with the valley floors (m). */
export const GLASS_R = FLOOR_R;
/** Half the cylinder's length (m). */
export const HALF_L = HALF_LENGTH_M;
/** Half a valley's width along its floor (m): 2,074. */
export const VALLEY_HALF_M = STRIP_HALF_M;

/** Ring frames stand out of the hull every 400 m along it, 28 m tall and 14 m wide. */
export const RING_PITCH_M = 400;
export const RING_RISE_M = 28;
export const RING_WIDTH_M = 14;
/** The rings between the end collars: z = −11,600 … 11,600, 59 of them. */
export const RING_COUNT = 2 * Math.floor((HALF_L - 300) / RING_PITCH_M) + 1;

/** The end collars: heavy rings round each end, 4,140 m out and 320 m wide. */
export const COLLAR_R = 4140;
export const COLLAR_WIDTH_M = 320;
/** The end caps bulge 700 m beyond the ends of the cylinder: domes of 11.8 km radius. */
export const DOME_SAG_M = 700;
export const DOME_RADIUS_M = (HULL_R * HULL_R + DOME_SAG_M * DOME_SAG_M) / (2 * DOME_SAG_M);

/** The window's frame: mullions every 99.7 m round (42 to a window), 3 m wide, the full 40 m deep. */
export const MULLIONS_PER_WINDOW = 42;
export const MULLION_PITCH_M = (HULL_R * STRIP_ARC) / MULLIONS_PER_WINDOW;

/** Mirrors: aluminised film, 88 % of the sunlight sent on. */
export const MIRROR_REFLECTANCE = 0.88;
/** The hinge line stands this far from the axis (m), clear of the end collar all along its 4 km. */
export const HINGE_R = 4230;
/** As wide as the window's chord (m): 4,000. */
export const MIRROR_WIDTH_M = 2 * HULL_R * Math.sin(STRIP_ARC / 2);

/** The despun hub on the +Z axis: its bearing on the dome's crown, a spindle 2.9 km long. */
export const HUB_BASE_Z = HALF_L + DOME_SAG_M;
export const HUB_TIP_Z = HUB_BASE_Z + 2900;
/** The ring of berths, 650 m round the spindle, 1.7 km out from the dome. */
export const BERTH_Z = HUB_BASE_Z + 1700;
export const BERTH_R = 650;

const Z = new THREE.Vector3(0, 0, 1);
/** Sunlight's direction of travel in the hull frame: along +Z, away from the Sun. */
export const SUNLIGHT = new THREE.Vector3(0, 0, 1);

/** Wrap an angle into 0 … 2π. */
export const wrapAngle = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

/** The angle round the axis (0 … 2π) of a point in the hull frame. */
export const angleOf = (x: number, y: number) => wrapAngle(Math.atan2(x, -y));

/** What lies at angle `a`: a land strip or a window, and which (see landCentre and windowCentre). */
export function stripAt(a: number): { part: 'land' | 'window'; strip: number } {
  const sector = Math.floor(wrapAngle(a + STRIP_ARC / 2) / STRIP_ARC) % 6;
  return { part: sector % 2 === 0 ? 'land' : 'window', strip: sector >> 1 };
}

/**
 * The direction sunlight travels in valley `i`, in the hull frame: the park's
 * own (−SUN_DIR, 32° up at the head of the valley) turned onto the hull at the
 * park's place, and on round by the valley's own angle. About (0.078, −0.533,
 * 0.843) for valley 0.
 */
export function valleyLight(i: number, out = new THREE.Vector3()) {
  return out.copy(SUN_DIR).negate().applyAxisAngle(Z, ANCHOR_ANGLE + landCentre(i));
}

/** One mirror: a flat rectangle of film in the hull frame. */
export interface Petal {
  /** The valley it lights, and the window it stands outside (the one opposite). */
  valley: number;
  window: number;
  /** Where its light goes: along this, inside (unit). */
  light: THREE.Vector3;
  /** The reflecting face's normal (unit): towards the Sun and the hull. */
  normal: THREE.Vector3;
  /** The middle of the hinge, on the +Z end ring, and of the far edge, out towards the Sun (m). */
  hinge: THREE.Vector3;
  tip: THREE.Vector3;
  /** Unit directions in the film: from hinge to tip, and across. */
  along: THREE.Vector3;
  across: THREE.Vector3;
  /** Metres. */
  length: number;
  width: number;
  /** Hinge −across, hinge +across, tip +across, tip −across. */
  corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
}

/**
 * The mirror for valley `i`, derived rather than guessed.
 *
 * A flat mirror turns sunlight s into d when its normal lies along d − s: here
 * 16° off the axis, so the mirror is a long petal opening towards the Sun. Its
 * centre line is wherever light that lands on the valley's centre line was
 * turned: the plane through that line holding d, met at the hinge circle on the
 * +Z end and at the far edge by the ray that lands at the valley's sunward end.
 * Light from near the hinge goes on into the +Z end cap's inside. Its width is
 * the window's chord.
 *
 * The beam keeps the 8° slant the valley's light has across the hull, so it
 * crosses the window 17° off its middle: about 1.1 km of its width falls on the
 * hull beside the window, and light for the sunward 12 km of the valley has to
 * cross the plane of the sunward end cap. Both are as the geometry has it.
 */
export function petalFor(i: number): Petal {
  const light = valleyLight(i);
  const normal = light.clone().sub(SUNLIGHT).normalize();
  const c = landCentre(i);
  const fx = FLOOR_R * Math.sin(c);
  const fy = -FLOOR_R * Math.cos(c);
  // The beam's heading across the hull, and back from the valley's centre line to the hinge circle (the far root).
  const hl = Math.hypot(light.x, light.y);
  const hx = light.x / hl;
  const hy = light.y / hl;
  const fh = fx * hx + fy * hy;
  const t = fh + Math.sqrt(fh * fh - (fx * fx + fy * fy) + HINGE_R * HINGE_R);
  const hinge = new THREE.Vector3(fx - t * hx, fy - t * hy, HALF_L);
  // The far edge: where the light that lands on the centre line at the valley's sunward end left the film.
  const end = new THREE.Vector3(fx, fy, -HALF_L);
  const back = normal.dot(end.clone().sub(hinge)) / normal.dot(light);
  const tip = end.addScaledVector(light, -back);
  const across = new THREE.Vector3().crossVectors(normal, Z).normalize();
  const along = tip.clone().sub(hinge).normalize();
  const width = MIRROR_WIDTH_M;
  const half = across.clone().multiplyScalar(width / 2);
  return {
    valley: i,
    window: (i + 1) % 3,
    light,
    normal,
    hinge,
    tip,
    along,
    across,
    length: tip.distanceTo(hinge),
    width,
    corners: [hinge.clone().sub(half), hinge.clone().add(half), tip.clone().add(half), tip.clone().sub(half)]
  };
}

/** The three petals, worked out once. */
export const PETALS: readonly Petal[] = [0, 1, 2].map(petalFor);

/** A ray turned by a flat mirror of unit normal `n`. */
export const reflectOff = (dir: THREE.Vector3, n: THREE.Vector3, out = new THREE.Vector3()) =>
  out.copy(dir).addScaledVector(n, -2 * dir.dot(n));

/** Where a ray from outside first lands on the inside of the hull, past the window it entered by. */
export interface InsideHit {
  /** 'land' or 'window' on the far wall, or one of the end caps' insides. */
  part: 'land' | 'window' | 'cap+' | 'cap-';
  strip: number;
  angle: number;
  z: number;
  point: THREE.Vector3;
}

/** The far side of the valley floors' cylinder from `origin` along `dir` (unit), or the end cap met first. */
export function insideAlong(origin: THREE.Vector3, dir: THREE.Vector3): InsideHit | null {
  const a = dir.x * dir.x + dir.y * dir.y;
  if (a < 1e-12) return null;
  const b = origin.x * dir.x + origin.y * dir.y;
  const c = origin.x * origin.x + origin.y * origin.y - FLOOR_R * FLOOR_R;
  const disc = b * b - a * c;
  if (disc < 0) return null;
  const tFar = (-b + Math.sqrt(disc)) / a;
  if (tFar <= 0) return null;
  const zFar = origin.z + dir.z * tFar;
  if (Math.abs(zFar) > HALF_L + 1e-6) {
    // Beyond an end: inside that end cap if the ray was going that way, otherwise it never came in.
    if (Math.sign(zFar) !== Math.sign(dir.z)) return null;
    const zc = Math.sign(dir.z) * HALF_L;
    const tc = (zc - origin.z) / dir.z;
    const point = origin.clone().addScaledVector(dir, tc);
    // Still outside the hull where it crosses the end: it went past.
    if (Math.hypot(point.x, point.y) > FLOOR_R) return null;
    return { part: dir.z > 0 ? 'cap+' : 'cap-', strip: 0, angle: angleOf(point.x, point.y), z: zc, point };
  }
  const point = origin.clone().addScaledVector(dir, tFar);
  const angle = angleOf(point.x, point.y);
  const { part, strip } = stripAt(angle);
  return { part, strip, angle, z: zFar, point };
}

/** Is `p` in petal `k`'s beam, that is, does light reach it off that mirror (the hull aside)? */
export function inBeam(p: THREE.Vector3, petal: Petal) {
  const t = petal.normal.dot(p.clone().sub(petal.hinge)) / petal.normal.dot(petal.light);
  if (t <= 0) return false;
  const x = p.clone().addScaledVector(petal.light, -t).sub(petal.hinge);
  const u = x.dot(petal.along);
  const v = x.dot(petal.across);
  return u >= 0 && u <= petal.length && Math.abs(v) <= petal.width / 2;
}

/** How far the sunward dome stands out at `r` metres from the axis (z of its face, negative). */
export const sunwardFaceZ = (r: number) =>
  r <= HULL_R ? -HALF_L - (Math.sqrt(DOME_RADIUS_M * DOME_RADIUS_M - r * r) - (DOME_RADIUS_M - DOME_SAG_M)) : -HALF_L - 60;

/** Is `p` in the hull's own shadow? The Sun is exactly along −Z, so the shadow is the hull's outline drawn back to +∞. */
export function inHullShadow(p: THREE.Vector3) {
  const r = Math.hypot(p.x, p.y);
  return r < COLLAR_R && p.z > sunwardFaceZ(r) + 2;
}

/** A river down each valley: its centre line (m across from the valley's centre line) at `z`. */
export interface RiverPlan {
  amp1: number;
  wave1: number;
  phase1: number;
  amp2: number;
  wave2: number;
  phase2: number;
  phaseW: number;
}

/** One river per valley, each with its own bends: 2.6 km and 0.75 km waves, never nearer the valley's side than 1 km. */
export const RIVERS: readonly RiverPlan[] = [0, 1, 2].map((k) => {
  const rand = seeded(9100 + k * 31);
  return {
    amp1: 560 + 160 * rand(),
    wave1: 4600 + 1400 * rand(),
    phase1: rand() * 2 * Math.PI,
    amp2: 160 + 80 * rand(),
    wave2: 1300 + 500 * rand(),
    phase2: rand() * 2 * Math.PI,
    phaseW: rand() * 2 * Math.PI
  };
});

export const riverAt = (k: number, z: number) => {
  const r = RIVERS[k];
  return r.amp1 * Math.sin((z * 2 * Math.PI) / r.wave1 + r.phase1) + r.amp2 * Math.sin((z * 2 * Math.PI) / r.wave2 + r.phase2);
};

/** Half the river's width (m): 20 to 44, the river 40 to 90 m across. */
export const riverHalfWidth = (k: number, z: number) => 32 + 12 * Math.sin((z * 2 * Math.PI) / 4100 + RIVERS[k].phaseW);

/** Lakes on each river: two to a valley, 360 to 640 m across and 0.8 to 1.4 km long. */
export interface Lake {
  valley: number;
  z: number;
  halfS: number;
  halfZ: number;
}

export const LAKES: readonly Lake[] = [0, 1, 2].flatMap((k) => {
  const rand = seeded(5200 + k * 13);
  const z0 = -8000 + 5000 * rand();
  const z1 = 2000 + 6000 * rand();
  return [z0, z1].map((z) => ({ valley: k, z, halfS: 180 + 140 * rand(), halfZ: 400 + 300 * rand() }));
});

/** Towns: four to a valley, each 220 to 480 m in radius, clear of the river, the valley's sides, each other and the park. */
export interface Town {
  valley: number;
  s: number;
  z: number;
  r: number;
}

/** The park: 1,270 m to spinward of valley 0's centre line, 6 km towards the +Z end. */
const PARK_S = PARK_ANCHOR.sM;
const PARK_Z = PARK_ANCHOR.zM;

export function townRulesHold(t: Town, others: readonly Town[]) {
  if (Math.abs(t.s) + t.r > VALLEY_HALF_M - 250) return false;
  if (Math.abs(t.z) + t.r > HALF_L - 500) return false;
  // Clear of the river all along the town's length.
  for (let dz = -t.r; dz <= t.r; dz += t.r / 4) {
    if (Math.abs(t.s - riverAt(t.valley, t.z + dz)) < t.r + riverHalfWidth(t.valley, t.z + dz) + 80) return false;
  }
  for (const l of LAKES) {
    if (l.valley === t.valley && Math.abs(l.z - t.z) < l.halfZ + t.r + 150 && Math.abs(riverAt(l.valley, l.z) - t.s) < l.halfS + t.r + 150) return false;
  }
  if (t.valley === 0 && Math.hypot(t.s - PARK_S, t.z - PARK_Z) < t.r + 700) return false;
  return others.every((o) => o.valley !== t.valley || Math.abs(o.z - t.z) > o.r + t.r + 1500);
}

export const TOWNS: readonly Town[] = (() => {
  const towns: Town[] = [];
  for (let k = 0; k < 3; k++) {
    const rand = seeded(7300 + k * 57);
    let placed = 0;
    for (let tries = 0; tries < 400 && placed < 4; tries++) {
      const t = { valley: k, s: (rand() * 2 - 1) * 1750, z: (rand() * 2 - 1) * 11000, r: 220 + 260 * rand() };
      if (townRulesHold(t, towns)) {
        towns.push(t);
        placed++;
      }
    }
    // Rules too tight for this seed: a quiet valley rather than a town in the river. Pad so the shader's table stays square.
    while (placed < 4) {
      towns.push({ valley: k, s: 0, z: 0, r: 0 });
      placed++;
    }
  }
  return towns;
})();

/** Every window strip's centre line, for building: the same as windowCentre. */
export const WINDOW_CENTRES = [0, 1, 2].map(windowCentre);
