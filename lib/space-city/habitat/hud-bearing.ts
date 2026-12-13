import { SUN_DIR } from './light';

// Which way is which inside a turning cylinder, for the visitor's compass.
//
// There is no north in here. The directions that stay put are the cylinder's
// own: along its axis, down the valley (towards the Sun's end, 18 km off) or
// up it (towards the near cap, 6 km behind the park); and round it, spinward
// (the way the hull turns) or against. The compass counts a heading as a
// ship's does, in degrees clockwise seen from above: 0 down-valley, 90
// spinward, 180 up-valley, 270 anti-spinward. A walker's yaw has the same
// zero and runs the other way (positive turns left, in radians).

const DEG = 180 / Math.PI;

/** Any number of degrees as 0 up to (not including) 360. */
export const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;

/** The heading (degrees clockwise from down-valley, 0 to 360) of a walker's yaw (radians, positive to the left). */
export const headingOf = (yaw: number) => wrap360(-yaw * DEG);

/** The turn from one heading to another by the short way round: −180 to 180, positive clockwise. */
export const turnTo = (from: number, to: number) => wrap360(to - from + 180) - 180;

/** The heading of the straight line from (u, v) to (toU, toV), unrolled metres: spinward is +u, down-valley −v. */
export const headingTo = (u: number, v: number, toU: number, toV: number) => wrap360(Math.atan2(toU - u, v - toV) * DEG);

/** The heading the park's sun stands on: 6° to spinward of down-valley, where it always is (see ./light). */
export const SUN_HEADING = headingTo(0, 0, SUN_DIR.x, SUN_DIR.z);

/** The four fixed directions, a quarter turn apart, clockwise from down-valley. */
export const BEARINGS = [
  { heading: 0, name: 'Down-valley (sunward)', short: 'Down-valley' },
  { heading: 90, name: 'Spinward', short: 'Spinward' },
  { heading: 180, name: 'Up-valley', short: 'Up-valley' },
  { heading: 270, name: 'Anti-spinward', short: 'Anti-spinward' }
] as const;

/** Halfway between two of them: along the valley first, as it is the longer view. */
const BETWEEN = ['Down-valley, to spinward', 'Up-valley, to spinward', 'Up-valley, to anti-spinward', 'Down-valley, to anti-spinward'] as const;

/** The way faced, in words: one of the four directions within 22.5° of it, or the pair it lies between. */
export function bearingName(heading: number): string {
  const eighth = Math.round(wrap360(heading) / 45) % 8;
  return eighth % 2 === 0 ? BEARINGS[eighth / 2].name : BETWEEN[(eighth - 1) / 2];
}

/** A heading as three figures, the way a compass card is read: "004°", "270°". */
export const headingFigures = (heading: number) => `${String(Math.round(wrap360(heading)) % 360).padStart(3, '0')}°`;

export interface CompassMark {
  /** Where on the strip, degrees: outside 0 to 360 the strip repeats itself, so that it has no ends. */
  deg: number;
  /** A named direction, the point halfway between two, or a plain tick. */
  size: 'bearing' | 'half' | 'tick';
  label?: string;
}

/** A tick every this many degrees. */
export const COMPASS_TICK_DEG = 15;

/**
 * The marks of the compass strip: a tick every 15°, a longer one every 45°,
 * and a named one every 90°. The strip runs `reachDeg` past both ends of the
 * turn, so a window that wide either side of any heading always has marks in it.
 */
export function compassMarks(reachDeg = 90): CompassMark[] {
  const marks: CompassMark[] = [];
  for (let deg = -reachDeg; deg <= 360 + reachDeg; deg += COMPASS_TICK_DEG) {
    const at = wrap360(deg);
    if (at % 90 === 0) marks.push({ deg, size: 'bearing', label: BEARINGS[at / 90].short });
    else marks.push({ deg, size: at % 45 === 0 ? 'half' : 'tick' });
  }
  return marks;
}

/**
 * A heading eased towards another by the short way round: `tau` seconds close
 * 63 % of the gap. The walk reports where the visitor faces four times a
 * second; this is what turns those into a strip that glides.
 */
export function easeHeading(from: number, to: number, dt: number, tau: number) {
  if (tau <= 0) return wrap360(to);
  return wrap360(from + turnTo(from, to) * (1 - Math.exp(-Math.max(0, dt) / tau)));
}
