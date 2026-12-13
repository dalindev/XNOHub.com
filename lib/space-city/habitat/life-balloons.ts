import { ANCHOR_ANGLE, FLOOR_R } from './frame';
import { landCentre } from '@/lib/space-city/config';

// Hot-air balloons in the valley: the thing that tells the eye how big it is.
// Five drift between 1.5 and 9 km down valley 0, 150 to 900 m over its floor,
// over the near middle and up its anti-spinward side (on the spinward side the
// land runs only 800 m out to the window); two more float near the spin axis
// over the other two valleys, 4 km overhead.
//
// In a spinning habitat a balloon drifting spinward gets heavier and one
// drifting anti-spinward lighter; that is left out. They ride the park's wind,
// and like real balloonists change height to find a wind that brings them back,
// so each swings slowly to and fro along it instead of leaving the valley.

/** A balloon of about 3,000 m³ (m): the envelope's widest and its height, and the basket under it. */
export const BALLOON = { width: 18, height: 22.5, mouth: 4.2, basket: 1.1 } as const;

export interface BalloonPlan {
  /** Where it is at the start (unrolled m: along the ground from the park, along the axis, over the floor below it). */
  u: number;
  v: number;
  h: number;
  /** Seconds for one swing with the wind and back, and for one rise and fall of `rise` metres. */
  swing: number;
  bob: number;
  rise: number;
  /** How fast it turns about its own axis (rad/s): balloons turn slowly as they go. */
  spin: number;
  /** Its colours: two of them and a pattern (see ./life-look). */
  scheme: number;
}

/** Unrolled u of the middle of land strip `i`, from the park. */
const stripU = (i: number) => {
  let a = landCentre(i) - ANCHOR_ANGLE;
  if (a > Math.PI) a -= 2 * Math.PI;
  return a * FLOOR_R;
};

export const BALLOONS: readonly BalloonPlan[] = [
  { u: 140, v: -1750, h: 270, swing: 1500, bob: 410, rise: 30, spin: 0.011, scheme: 0 },
  { u: -620, v: -2900, h: 480, swing: 1900, bob: 530, rise: 45, spin: -0.007, scheme: 1 },
  { u: 90, v: -4300, h: 690, swing: 1700, bob: 470, rise: 40, spin: 0.009, scheme: 2 },
  { u: -1650, v: -6100, h: 820, swing: 2300, bob: 600, rise: 50, spin: -0.006, scheme: 3 },
  { u: -2550, v: -8500, h: 380, swing: 2100, bob: 350, rise: 35, spin: 0.008, scheme: 4 },
  // Near the axis, over the other valleys, 800 m to a kilometre from it.
  { u: stripU(1) + 420, v: -2300, h: FLOOR_R - 880, swing: 2600, bob: 700, rise: 60, spin: 0.005, scheme: 5 },
  { u: stripU(2) - 350, v: 1600, h: FLOOR_R - 1020, swing: 2400, bob: 640, rise: 60, spin: -0.005, scheme: 6 }
];

/** How many balloons fly over valley 0 itself; the rest are over the other two. */
export const VALLEY_BALLOONS = 5;

export interface BalloonPose {
  u: number;
  v: number;
  h: number;
  /** Turn about its own upright (rad). */
  yaw: number;
}

/** Balloon `b` at time `t` (s), in a wind of `windU`, `windV` m/s along the ground. */
export function balloonAt(b: BalloonPlan, t: number, windU: number, windV: number, out: BalloonPose): BalloonPose {
  // With the wind, then back: a swing whose speed is the wind's at its fastest.
  const reach = (b.swing / (2 * Math.PI)) * Math.sin((2 * Math.PI * t) / b.swing);
  out.u = b.u + windU * reach;
  out.v = b.v + windV * reach;
  out.h = b.h + b.rise * Math.sin((2 * Math.PI * t) / b.bob + b.u * 0.001);
  out.yaw = b.spin * t + b.v * 0.01;
  return out;
}
