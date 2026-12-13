import { gravityAt } from './frame';

// A visitor on foot. Everything here is in unrolled coordinates (u spinward
// along the ground, v along the cylinder, h above the hull's inner face, all
// metres; see ./frame), where the ground is flat and "down" is always −h, so
// walking is plain flat-world physics. No three.js: it is tested as numbers.
//
// Sizes and speeds are a real adult's: eyes 1.68 m up, a 1.6 m/s walk
// (5.8 km/h), a 4.6 m/s run, a standing jump that lifts the feet 0.45 m.

export const WALK = {
  /** Eye height above the soles (m). */
  eyeM: 1.68,
  /** The body's radius for bumping into things (m). */
  radiusM: 0.3,
  walkMs: 1.6,
  runMs: 4.6,
  /** A standing jump raises the feet this far (m). */
  jumpM: 0.45,
  /** The highest kerb or stair riser taken in stride (m). */
  stepM: 0.36,
  /** The steepest ground walked up or stood on: rise over run (1 is 45°). */
  maxSlope: 1.05,
  /** Water deeper than this is not waded into (m). */
  wadeM: 0.45,
  /** How fast walking speed is gained and lost on the ground, and in the air (1/s). */
  groundGrip: 11,
  airGrip: 1.2,
  /** One full stride, left and right foot (m), for the sway of the view. */
  strideM: 1.5
} as const;

/** A solid thing to walk round. Its `top`, if given, is its height above the hull floor: feet above that pass over it. */
export type Blocker =
  | { kind: 'post'; u: number; v: number; r: number; top?: number }
  | { kind: 'wall'; u0: number; v0: number; u1: number; v1: number; r: number; top?: number }
  | { kind: 'box'; u: number; v: number; halfU: number; halfV: number; /** The same turn about "up" as placeAt's. */ yaw: number; top?: number };

export interface WalkGround {
  /** Height of the walkable ground at (u, v), metres above the hull floor. */
  heightAt(u: number, v: number): number;
  /** Depth of standing water there (m); 0 or less on dry ground. */
  waterDepthAt?(u: number, v: number): number;
  /** The solid things within `reach` metres of (u, v); returning more than that is fine. */
  blockersNear(u: number, v: number, reach: number): readonly Blocker[];
}

export interface WalkInput {
  /** −1 (back) to 1 (forward). */
  forward: number;
  /** −1 (left) to 1 (right). */
  strafe: number;
  run: boolean;
  /** Held: one jump per press. */
  jump: boolean;
}

export interface Walker {
  u: number;
  v: number;
  /** The soles' height above the hull floor (m). */
  h: number;
  /** Velocity (m/s). */
  du: number;
  dv: number;
  dh: number;
  grounded: boolean;
  /** Facing, radians about "up": 0 looks along −v, positive turns left (towards −u). */
  yaw: number;
  /** Looking up (positive) or down, radians. */
  pitch: number;
  /** Distance walked on the ground (m): drives the sway of the view and the footsteps. */
  walked: number;
  /** The eye's height above the hull floor, smoothed over steps and landings (m). */
  eyeH: number;
  /** Was the jump key down last step. */
  jumpHeld: boolean;
}

export function newWalker(u: number, v: number, ground: WalkGround, yaw = 0): Walker {
  const h = ground.heightAt(u, v);
  return { u, v, h, du: 0, dv: 0, dh: 0, grounded: true, yaw, pitch: 0, walked: 0, eyeH: h + WALK.eyeM, jumpHeld: false };
}

/** Turn the view by a mouse or touch movement; pitch stops just short of straight up and down. */
export function lookBy(w: Walker, dYaw: number, dPitch: number) {
  w.yaw = wrapAngle(w.yaw + dYaw);
  w.pitch = Math.max(-1.5, Math.min(1.5, w.pitch + dPitch));
}

const wrapAngle = (a: number) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));

/** The steepness of the ground from (u, v) towards (du, dv) (unit length), over a 0.4 m pace. */
function slopeAlong(g: WalkGround, u: number, v: number, du: number, dv: number) {
  const PACE = 0.4;
  return (g.heightAt(u + du * PACE, v + dv * PACE) - g.heightAt(u, v)) / PACE;
}

/** Push the point (u, v) out of every solid thing it overlaps. Returns [u, v]. */
export function clearOfBlockers(g: WalkGround, u: number, v: number, feetH: number, out: [number, number] = [0, 0]) {
  const R = WALK.radiusM;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const b of g.blockersNear(u, v, R + 0.5)) {
      if (b.top !== undefined && feetH >= b.top - 0.02) continue;
      if (b.kind === 'post') {
        const du = u - b.u;
        const dv = v - b.v;
        const d = Math.hypot(du, dv);
        const min = b.r + R;
        if (d < min) {
          // Dead centre has no way out of its own: take +u.
          const k = d > 1e-6 ? min / d : 0;
          u = d > 1e-6 ? b.u + du * k : b.u + min;
          v = d > 1e-6 ? b.v + dv * k : b.v;
          moved = true;
        }
      } else if (b.kind === 'wall') {
        const wu = b.u1 - b.u0;
        const wv = b.v1 - b.v0;
        const len2 = wu * wu + wv * wv;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((u - b.u0) * wu + (v - b.v0) * wv) / len2)) : 0;
        const cu = b.u0 + wu * t;
        const cv = b.v0 + wv * t;
        const du = u - cu;
        const dv = v - cv;
        const d = Math.hypot(du, dv);
        const min = b.r + R;
        if (d < min) {
          if (d > 1e-6) {
            u = cu + (du * min) / d;
            v = cv + (dv * min) / d;
          } else {
            // On the wall's line: step off square to it.
            const len = Math.sqrt(len2) || 1;
            u = cu + (-wv / len) * min;
            v = cv + (wu / len) * min;
          }
          moved = true;
        }
      } else {
        // Into the box's own axes.
        const c = Math.cos(b.yaw);
        const s = Math.sin(b.yaw);
        const lu = (u - b.u) * c - (v - b.v) * s;
        const lv = (u - b.u) * s + (v - b.v) * c;
        const nu = Math.max(-b.halfU, Math.min(b.halfU, lu));
        const nv = Math.max(-b.halfV, Math.min(b.halfV, lv));
        let pu = lu - nu;
        let pv = lv - nv;
        const d = Math.hypot(pu, pv);
        if (d >= R) continue;
        if (d > 1e-6) {
          pu = nu + (pu * R) / d;
          pv = nv + (pv * R) / d;
        } else {
          // Inside the box: out through the nearest face.
          const toU = b.halfU - Math.abs(lu);
          const toV = b.halfV - Math.abs(lv);
          pu = toU < toV ? Math.sign(lu || 1) * (b.halfU + R) : lu;
          pv = toU < toV ? lv : Math.sign(lv || 1) * (b.halfV + R);
        }
        u = b.u + pu * c + pv * s;
        v = b.v - pu * s + pv * c;
        moved = true;
      }
    }
    if (!moved) break;
  }
  out[0] = u;
  out[1] = v;
  return out;
}

const spot: [number, number] = [0, 0];

/** May the walker, standing at (u, v), take the ground at (nu, nv)? Not up a wall or a cliff, nor into deep water. */
function canStandAt(g: WalkGround, u: number, v: number, nu: number, nv: number) {
  const du = nu - u;
  const dv = nv - v;
  const d = Math.hypot(du, dv);
  if (d < 1e-9) return true;
  if (g.waterDepthAt && g.waterDepthAt(nu, nv) > WALK.wadeM && g.waterDepthAt(nu, nv) > g.waterDepthAt(u, v)) return false;
  const rise = g.heightAt(nu, nv) - g.heightAt(u, v);
  // A kerb or a stair is a short jump in height; a wall or a cliff keeps rising over a whole pace.
  if (rise > WALK.stepM) return false;
  return slopeAlong(g, u, v, du / d, dv / d) <= Math.max(WALK.maxSlope, WALK.stepM / 0.4);
}

/**
 * Advance the walker by `dt` seconds. Long frames are taken in steps of at
 * most 1/60 s, so a slow frame cannot carry anyone through a wall.
 */
export function stepWalker(w: Walker, input: WalkInput, g: WalkGround, dt: number) {
  let left = Math.min(Math.max(dt, 0), 0.25);
  while (left > 1e-6) {
    const step = Math.min(left, 1 / 60);
    advance(w, input, g, step);
    left -= step;
  }
  // The eye follows the feet at once in the air, and eases over steps and landings on the ground.
  const eye = w.h + WALK.eyeM;
  const ease = w.grounded ? 1 - Math.exp(-14 * dt) : 1;
  w.eyeH += (eye - w.eyeH) * ease;
  if (Math.abs(eye - w.eyeH) > 0.6) w.eyeH = eye + Math.sign(w.eyeH - eye) * 0.6;
}

function advance(w: Walker, input: WalkInput, g: WalkGround, dt: number) {
  // The speed asked for, along the view's heading.
  let f = input.forward;
  let s = input.strafe;
  const n = Math.hypot(f, s);
  if (n > 1) {
    f /= n;
    s /= n;
  }
  const wet = g.waterDepthAt ? Math.max(0, g.waterDepthAt(w.u, w.v)) : 0;
  const top = (input.run ? WALK.runMs : WALK.walkMs) * (1 - 0.5 * Math.min(1, wet / WALK.wadeM));
  const sin = Math.sin(w.yaw);
  const cos = Math.cos(w.yaw);
  const wishU = (-sin * f + cos * s) * top;
  const wishV = (-cos * f - sin * s) * top;
  const grip = 1 - Math.exp(-(w.grounded ? WALK.groundGrip : WALK.airGrip) * dt);
  w.du += (wishU - w.du) * grip;
  w.dv += (wishV - w.dv) * grip;

  if (w.grounded && input.jump && !w.jumpHeld) {
    w.dh = Math.sqrt(2 * gravityAt(w.h) * WALK.jumpM);
    w.grounded = false;
  }
  w.jumpHeld = input.jump;

  // Sideways first: round solid things, and not up walls.
  let nu = w.u + w.du * dt;
  let nv = w.v + w.dv * dt;
  clearOfBlockers(g, nu, nv, w.h, spot);
  nu = spot[0];
  nv = spot[1];

  if (w.grounded) {
    if (!canStandAt(g, w.u, w.v, nu, nv)) {
      // A bank, a rock face or deep water ahead: keep the part of the step that runs along it (the ground's
      // level line, which is the water's edge too), or failing that the part along one axis.
      const E = 0.4;
      const gu = g.heightAt(w.u + E, w.v) - g.heightAt(w.u - E, w.v);
      const gv = g.heightAt(w.u, w.v + E) - g.heightAt(w.u, w.v - E);
      const steep = Math.hypot(gu, gv);
      const along = steep > 1e-6 ? ((nu - w.u) * -gv + (nv - w.v) * gu) / steep : 0;
      const su = w.u + (-gv / (steep || 1)) * along;
      const sv = w.v + (gu / (steep || 1)) * along;
      if (steep > 1e-6 && canStandAt(g, w.u, w.v, su, sv)) {
        nu = su;
        nv = sv;
      } else if (canStandAt(g, w.u, w.v, nu, w.v)) nv = w.v;
      else if (canStandAt(g, w.u, w.v, w.u, nv)) nu = w.u;
      else {
        nu = w.u;
        nv = w.v;
      }
    }
    const floor = g.heightAt(nu, nv);
    if (floor < w.h - WALK.stepM) {
      // Walked off an edge.
      w.grounded = false;
      w.dh = 0;
    } else {
      w.h = floor;
    }
  } else {
    // The mean of the speed before and after: an exact parabola under a steady pull.
    const rising = w.dh;
    w.dh -= gravityAt(w.h) * dt;
    const nh = w.h + (rising + w.dh) * 0.5 * dt;
    // In the air a rock face stops you; a ledge lower than a stair riser does not.
    if (g.heightAt(nu, nv) > Math.max(w.h, nh) + WALK.stepM) {
      nu = w.u;
      nv = w.v;
    }
    const floor = g.heightAt(nu, nv);
    if (nh <= floor) {
      // Down: landed. Still rising: brushing up a bank, feet kept on it.
      w.h = floor;
      if (w.dh <= 0) {
        w.dh = 0;
        w.grounded = true;
      }
    } else {
      w.h = nh;
    }
  }

  const gone = Math.hypot(nu - w.u, nv - w.v);
  // What was actually covered is the speed: a wall takes away the part of it that went into the wall.
  const over = gone / dt / WALK.runMs;
  w.du = (nu - w.u) / dt / Math.max(1, over);
  w.dv = (nv - w.v) / dt / Math.max(1, over);
  if (w.grounded) w.walked += Math.min(gone, WALK.runMs * dt);
  w.u = nu;
  w.v = nv;

  // Too steep to stand on: slide down it. Steep means steep both above and below the feet: the lip of a
  // ledge, with level ground behind, is a place to stand.
  if (w.grounded) {
    const E = 0.25;
    const here = g.heightAt(w.u, w.v);
    const gu = g.heightAt(w.u + E, w.v) - g.heightAt(w.u - E, w.v);
    const gv = g.heightAt(w.u, w.v + E) - g.heightAt(w.u, w.v - E);
    const len = Math.hypot(gu, gv);
    if (len > 1e-6) {
      const nu2 = gu / len;
      const nv2 = gv / len;
      const above = (g.heightAt(w.u + nu2 * E, w.v + nv2 * E) - here) / E;
      const below = (here - g.heightAt(w.u - nu2 * E, w.v - nv2 * E)) / E;
      if (Math.min(above, below) > WALK.maxSlope * 1.25) {
        const slide = 3 * dt;
        clearOfBlockers(g, w.u - nu2 * slide, w.v - nv2 * slide, w.h, spot);
        const lower = g.heightAt(spot[0], spot[1]);
        if (lower <= w.h && w.h - lower < WALK.stepM) {
          w.u = spot[0];
          w.v = spot[1];
          w.h = lower;
        }
      }
    }
  }
}

/** The sway of the view from walking: [sideways, up] metres, for the camera. */
export function viewSway(w: Walker, out: [number, number] = [0, 0]) {
  const speed = Math.hypot(w.du, w.dv);
  const amount = w.grounded ? Math.min(1, speed / WALK.runMs) : 0;
  const phase = (w.walked / WALK.strideM) * 2 * Math.PI;
  out[0] = Math.sin(phase) * 0.018 * amount;
  out[1] = Math.abs(Math.cos(phase)) * 0.034 * amount - 0.017 * amount;
  return out;
}

/** A grid over the blockers, so each step looks only at the ones nearby. */
export function indexBlockers(all: readonly Blocker[], cellM = 6) {
  const cells = new Map<number, Blocker[]>();
  const key = (i: number, j: number) => i * 73856093 + j * 19349663;
  const put = (b: Blocker, u0: number, v0: number, u1: number, v1: number) => {
    for (let i = Math.floor(u0 / cellM); i <= Math.floor(u1 / cellM); i++) {
      for (let j = Math.floor(v0 / cellM); j <= Math.floor(v1 / cellM); j++) {
        const k = key(i, j);
        const list = cells.get(k);
        if (list) list.push(b);
        else cells.set(k, [b]);
      }
    }
  };
  for (const b of all) {
    if (b.kind === 'post') put(b, b.u - b.r, b.v - b.r, b.u + b.r, b.v + b.r);
    else if (b.kind === 'wall') put(b, Math.min(b.u0, b.u1) - b.r, Math.min(b.v0, b.v1) - b.r, Math.max(b.u0, b.u1) + b.r, Math.max(b.v0, b.v1) + b.r);
    else {
      const reach = Math.hypot(b.halfU, b.halfV);
      put(b, b.u - reach, b.v - reach, b.u + reach, b.v + reach);
    }
  }
  const found: Blocker[] = [];
  return (u: number, v: number, reach: number): readonly Blocker[] => {
    found.length = 0;
    for (let i = Math.floor((u - reach) / cellM); i <= Math.floor((u + reach) / cellM); i++) {
      for (let j = Math.floor((v - reach) / cellM); j <= Math.floor((v + reach) / cellM); j++) {
        const list = cells.get(key(i, j));
        if (!list) continue;
        for (const b of list) if (!found.includes(b)) found.push(b);
      }
    }
    return found;
  };
}
