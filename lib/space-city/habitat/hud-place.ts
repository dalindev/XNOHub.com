import { PARK, inStream, insideOutline, insideWater, pathAt, rockAt } from './park';

// Where the visitor is, in words, read off the park's plan (./park): the same
// plan the ground is built from, so the name on the display is the name of
// what is underfoot.

/** What the place is called on the display: the name on the park's own steles (./furniture-sign), so the two agree. */
export const PLACE = {
  name: 'Canopy Park',
  city: 'O’Neill Space City',
  /** One line of real sizes, from the plan: the hilltop's outline and its height above the valley floor. */
  about: `A hilltop ${PARK.outline.halfU * 2} m by ${PARK.outline.halfV * 2} m, ${PARK.plateauH} m above the valley floor`
} as const;

/** A path's own name from the plan, as a title: "pond loop" → "Pond loop". */
const titled = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** How far off a path's edge still counts as walking it (m): half a stride. */
const PATH_REACH_M = 0.4;
/** Lawn within this of the water's edge is the pond's bank (m). */
const BANK_M = 5;

/**
 * The name of the place at (u, v), unrolled metres. It follows the plan's own
 * order of what lies over what (see surfaceAt), with two things the plan has
 * no surface for: the slab bridge, which is a deck over water, and the
 * pavilion's terrace, which the rock path runs across.
 */
export function placeAt(u: number, v: number): string {
  if (insideOutline(u, v) < 0) return 'Planted bank';

  const b = PARK.bridge;
  if (u >= b.u0 && u <= b.u1 && Math.abs(v - b.v) <= b.halfWidth) return 'Slab bridge';
  const pv = PARK.pavilion;
  if (Math.hypot(u - pv.u, v - pv.v) <= pv.r) return 'Pavilion terrace';

  const wet = insideWater(u, v);
  if (wet > 0) {
    const { plunge } = PARK;
    return Math.hypot(u - plunge.u, v - plunge.v) <= plunge.r ? 'Plunge pool' : 'Pond';
  }
  if (v <= PARK.promenade.v1) return 'Promenade';
  const on = pathAt(u, v, PATH_REACH_M);
  if (on) return titled(on.path.name);
  if (v <= PARK.stripV) return 'Planting strip';
  if (inStream(u, v) >= 0) return 'Stream';
  if (rockAt(u, v) > 0.35) return 'Rock massif';
  return -wet < BANK_M ? 'Pond bank' : 'Lawn';
}

export interface Landmark {
  id: 'fall' | 'pavilion' | 'arrival';
  name: string;
  u: number;
  v: number;
}

/** The places marked on the compass: the lip of the fall, the pavilion on the rock, and where the visitor came in. */
export const LANDMARKS: readonly Landmark[] = [
  { id: 'fall', name: 'Waterfall', u: PARK.stream.lip.u, v: PARK.stream.lip.v },
  { id: 'pavilion', name: 'Pavilion', u: PARK.pavilion.u, v: PARK.pavilion.v },
  { id: 'arrival', name: 'Arrival point', u: PARK.spawn.u, v: PARK.spawn.v }
];
