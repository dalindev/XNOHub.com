import * as THREE from 'three';
import { FLOOR_R, hullAlong, toPark, toUnrolled, type HullHit, type Unrolled } from './frame';
import { placeAt } from './hud-place';
import { PARK, groundAt, insideOutline, insideWater } from './park';

// What the visitor is looking at, and how far off it is.
//
// The walk reports what the line of sight meets on the hull (a valley, a
// window, an end cap), as if the park were not there. With the pitch of the
// view as well, the line can be followed over the park's own ground first:
// the lawn at one's feet, the pond, the rock across it, the fall. Trees and
// benches are not in the plan and are seen through.

export interface Sight {
  /** What the line of sight meets. */
  what: string;
  /** How far off (m); null where no honest figure can be given. */
  metres: number | null;
}

/** The three valleys by where they are seen from the park: underfoot, and up the wall to either side. */
const VALLEYS = ['Valley floor', 'Spinward valley', 'Anti-spinward valley'] as const;
/** The three windows: the near one 800 m to spinward, the one overhead, the one beyond the valley's other side. */
const WINDOWS = ['Spinward window', 'Overhead window', 'Anti-spinward window'] as const;

/** A hit on the hull, in words. */
export function hullName(hit: Pick<HullHit, 'part' | 'strip' | 'z'>): string {
  if (hit.part === 'cap') return hit.z < 0 ? 'Far cap' : 'Near cap';
  return (hit.part === 'window' ? WINDOWS : VALLEYS)[hit.strip];
}

/** Under this, a line to the hull has most likely gone through the hilltop first, and its length says nothing (m). */
const THROUGH_THE_HILL_M = 300;

/**
 * The line of sight from what the walk alone reports: which part of the hull,
 * how far, and which way the visitor faces. It cannot tell this valley from
 * the two overhead, nor see the park in the way.
 */
export function sightFromHull(sees: 'land' | 'window' | 'cap', seesM: number, yaw: number): Sight {
  if (sees === 'cap') return { what: Math.cos(yaw) > 0 ? 'Far cap' : 'Near cap', metres: seesM };
  if (sees === 'window') return { what: 'Window', metres: seesM };
  return { what: 'Valley floor', metres: seesM < THROUGH_THE_HILL_M ? null : seesM };
}

/** No point of the hilltop is farther than this from another (m): past it the line has left the park. */
const REACH_M = 420;
/** Nothing in the plan stands higher than this above the valley floor (m): the rock's summit is about 62 m. */
const CEILING_M = PARK.plateauH + PARK.massif.height + 12;
/** Ground this low is the valley floor itself, the hull's (m). */
const FLOOR_M = 0.5;

const eye = new THREE.Vector3();
const dir = new THREE.Vector3();
const point = new THREE.Vector3();
const at: Unrolled = { u: 0, v: 0, h: 0 };

/** The top of what is seen at (u, v): the ground or a bridge's deck, or the water lying over the pond's bed. */
function seenHeight(u: number, v: number) {
  const ground = groundAt(u, v);
  return ground < PARK.waterH && insideWater(u, v) > 0 ? PARK.waterH : ground;
}

/** How far the point `s` metres along the line of sight is above what is seen there (negative: inside it). Leaves the point in `at`. */
function clearance(s: number) {
  toUnrolled(point.copy(eye).addScaledVector(dir, s), at);
  return at.h - seenHeight(at.u, at.v);
}

/** The name of what the line of sight has met at (u, v), h metres up. */
function groundName(u: number, v: number, h: number): string {
  if (insideOutline(u, v) < 0) return 'Planted bank';
  // The fall: a sheet of water 1.8 m wide down the rock face under the stream's lip, pushed 0.6 m anti-spinward as it drops.
  const { lip } = PARK.stream;
  if (Math.abs(u - lip.u + 0.3) <= 1.8 && v >= lip.v - 1.6 && v <= lip.v + 0.4 && h > PARK.waterH + 0.2 && h < lip.h + 0.3) return 'Waterfall';
  // From a distance rock is rock and lawn is lawn, whichever part of them it is; the rest go by their own names.
  const place = placeAt(u, v);
  if (place === 'Rock massif') return 'Rock';
  if (place === 'Pond bank') return 'Lawn';
  if (place === 'Planting strip') return 'Planting';
  return place;
}

/**
 * What the line of sight meets, for an eye at (u, v), `eyeH` metres above the
 * valley floor, facing `yaw` and looking up by `pitch` (radians, as the
 * walker's): the park's own ground or water if the line reaches it, else the
 * hull.
 */
export function sightAlong(u: number, v: number, eyeH: number, yaw: number, pitch: number): Sight {
  toPark(u, v, eyeH, eye);
  // The view's forward in the walker's own upright frame, then turned with the ground's curve at u.
  const cp = Math.cos(pitch);
  const x = -Math.sin(yaw) * cp;
  const y = Math.sin(pitch);
  const a = u / FLOOR_R;
  dir.set(x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), -Math.cos(yaw) * cp);

  // Along the line in steps that lengthen with distance (0.5 m near, 8 m at the far side of the park); a
  // crossing is then closed in on by halving, to a millimetre.
  let before = 0;
  let lastH = eyeH;
  for (let s = 0.5; s <= REACH_M; s += Math.max(0.5, s * 0.02)) {
    if (clearance(s) <= 0) {
      // Down on the valley floor beyond the hilltop's bank: that is the hull's to name.
      if (insideOutline(at.u, at.v) < 0 && seenHeight(at.u, at.v) <= FLOOR_M) break;
      let lo = before;
      let hi = s;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (clearance(mid) <= 0) hi = mid;
        else lo = mid;
      }
      clearance(hi);
      return { what: groundName(at.u, at.v, at.h), metres: hi };
    }
    // Over the top of everything and still climbing: only the hull is left.
    if (at.h > CEILING_M && at.h > lastH) break;
    lastH = at.h;
    before = s;
  }

  const hit = hullAlong(eye, dir);
  return { what: hullName(hit), metres: hit.dist };
}
