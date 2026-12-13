import { describe, expect, it } from 'vitest';
import { gravityAt } from './frame';
import {
  WALK,
  clearOfBlockers,
  indexBlockers,
  lookBy,
  newWalker,
  stepWalker,
  viewSway,
  type Blocker,
  type WalkGround,
  type WalkInput,
  type Walker
} from './walker';

const DT = 1 / 60;
const STILL: WalkInput = { forward: 0, strafe: 0, run: false, jump: false };
const AHEAD: WalkInput = { ...STILL, forward: 1 };

function ground(heightAt: (u: number, v: number) => number = () => 0, blockers: Blocker[] = [], water?: (u: number, v: number) => number): WalkGround {
  return { heightAt, waterDepthAt: water, blockersNear: indexBlockers(blockers) };
}

/** Run for `seconds` at 60 steps a second; `each` sees the walker after every step. */
function run(w: Walker, input: WalkInput, g: WalkGround, seconds: number, each?: (w: Walker) => void) {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    stepWalker(w, input, g, DT);
    each?.(w);
  }
  return w;
}

const speed = (w: Walker) => Math.hypot(w.du, w.dv);

describe('walking on level ground', () => {
  it('walks at 1.6 m/s and runs at 4.6 m/s, along −v when facing ahead', () => {
    const g = ground();
    const w = run(newWalker(0, 0, g), AHEAD, g, 5);
    expect(speed(w)).toBeCloseTo(WALK.walkMs, 3);
    expect(w.u).toBeCloseTo(0, 9);
    expect(w.v).toBeLessThan(-7.5);
    expect(w.v).toBeGreaterThan(-8);
    expect(w.walked).toBeCloseTo(-w.v, 6);
    run(w, { ...AHEAD, run: true }, g, 2);
    expect(speed(w)).toBeCloseTo(WALK.runMs, 3);
  });

  it('is no faster on a diagonal, and stops within a pace when the keys are let go', () => {
    const g = ground();
    const w = run(newWalker(0, 0, g), { ...AHEAD, strafe: 1 }, g, 3);
    expect(speed(w)).toBeCloseTo(WALK.walkMs, 3);
    expect(w.u).toBeGreaterThan(3);
    const at = Math.hypot(w.u, w.v);
    run(w, STILL, g, 1);
    expect(speed(w)).toBeLessThan(0.001);
    expect(Math.hypot(w.u, w.v) - at).toBeLessThan(0.2);
  });

  it('turns left with positive yaw: a quarter turn faces −u', () => {
    const g = ground();
    const w = newWalker(0, 0, g, Math.PI / 2);
    run(w, AHEAD, g, 2);
    expect(w.u).toBeLessThan(-2.5);
    expect(Math.abs(w.v)).toBeLessThan(1e-9);
  });

  it('keeps the look within a little short of straight up and down, and the heading within a turn', () => {
    const w = newWalker(0, 0, ground());
    lookBy(w, 7, 9);
    expect(w.pitch).toBe(1.5);
    expect(w.yaw).toBeCloseTo(7 - 2 * Math.PI, 12);
    lookBy(w, 0, -20);
    expect(w.pitch).toBe(-1.5);
  });
});

describe('solid things', () => {
  it('stops at a wall and slides along it', () => {
    const g = ground(() => 0, [{ kind: 'wall', u0: -20, v0: -5, u1: 20, v1: -5, r: 0.1 }]);
    const w = run(newWalker(0, 0, g, 0.5), AHEAD, g, 10);
    expect(w.v).toBeCloseTo(-5 + 0.1 + WALK.radiusM, 6);
    expect(w.u).toBeLessThan(-5);
    expect(Math.abs(w.dv)).toBeLessThan(1e-6);
  });

  it('walks round a post without touching it', () => {
    const post = { kind: 'post' as const, u: 0, v: -3, r: 0.4 };
    const g = ground(() => 0, [post]);
    let nearest = Infinity;
    const w = run(newWalker(0.05, 0, g), AHEAD, g, 8, (x) => (nearest = Math.min(nearest, Math.hypot(x.u - post.u, x.v - post.v))));
    expect(nearest).toBeGreaterThan(post.r + WALK.radiusM - 1e-9);
    expect(w.v).toBeLessThan(-6);
  });

  it('is pushed out of a turned box by the nearest way, and passes over one lower than the feet', () => {
    const bench: Blocker = { kind: 'box', u: 10, v: 10, halfU: 1, halfV: 0.25, yaw: Math.PI / 2, top: 0.45 };
    const g = ground(() => 0, [bench]);
    // Turned a quarter, the bench's long side lies along v: a point 0.1 m off its middle leaves sideways, along u.
    const [u, v] = clearOfBlockers(g, 10.1, 10.4, 0);
    expect(u).toBeCloseTo(10 + 0.25 + WALK.radiusM, 9);
    expect(v).toBeCloseTo(10.4, 9);
    // Just beyond its end, 1 m along v from the middle: pushed off the end.
    const end = clearOfBlockers(g, 10, 11.1, 0);
    expect(end[1]).toBeCloseTo(11 + WALK.radiusM, 9);
    expect(clearOfBlockers(g, 10.1, 10.4, 0.5)).toEqual([10.1, 10.4]);
  });

  it('looks only at what is near', () => {
    const near = indexBlockers([
      { kind: 'post', u: 0, v: 0, r: 0.5 },
      { kind: 'post', u: 200, v: 0, r: 0.5 },
      { kind: 'wall', u0: -50, v0: 30, u1: 50, v1: 30, r: 0.2 }
    ]);
    expect(near(1, 1, 1).length).toBe(1);
    expect(near(30, 29, 2).length).toBe(1);
    expect(near(100, 100, 2).length).toBe(0);
  });
});

describe('steps, slopes and edges', () => {
  it('takes a kerb in stride but stops at a wall of earth', () => {
    const kerb = ground((_, v) => (v < -2 ? 0.3 : 0));
    const a = run(newWalker(0, 0, kerb), AHEAD, kerb, 3);
    expect(a.h).toBe(0.3);
    expect(a.v).toBeLessThan(-4);
    const bank = ground((_, v) => (v < -2 ? 1 : 0));
    const b = run(newWalker(0, 0, bank), AHEAD, bank, 4);
    expect(b.h).toBe(0);
    expect(b.v).toBeGreaterThan(-2);
    expect(b.v).toBeLessThan(-1.5);
  });

  it('climbs a flight of stairs: ten 15 cm risers on 35 cm treads', () => {
    const stairs = ground((_, v) => 0.15 * Math.max(0, Math.min(10, Math.ceil((-v - 2) / 0.35))));
    const w = run(newWalker(0, 0, stairs), AHEAD, stairs, 6);
    expect(w.h).toBeCloseTo(1.5, 9);
    expect(w.grounded).toBe(true);
    // And back down without leaving the ground.
    w.yaw = Math.PI;
    let flew = false;
    run(w, AHEAD, stairs, 6, (x) => (flew ||= !x.grounded));
    expect(w.h).toBe(0);
    expect(flew).toBe(false);
  });

  it('does not walk up a rock face: it slides along its foot', () => {
    const face = ground((_, v) => Math.max(0, (-v - 3) * 3));
    const w = run(newWalker(0, 0, face, Math.PI / 4), AHEAD, face, 6);
    expect(w.h).toBeLessThan(0.3);
    expect(w.v).toBeGreaterThan(-3.2);
    expect(w.u).toBeLessThan(-4);
  });

  it('walks off a ledge, falls for as long as a 3 m drop takes at 0.99 g, and lands', () => {
    const ledge = ground((_, v) => (v > -2 ? 3 : 0));
    const w = newWalker(0, 0, ledge);
    let inAir = 0;
    run(w, AHEAD, ledge, 4, (x) => (inAir += x.grounded ? 0 : DT));
    expect(w.h).toBe(0);
    expect(w.grounded).toBe(true);
    expect(inAir).toBeGreaterThan(Math.sqrt(6 / gravityAt(0)) - 2 * DT);
    expect(inAir).toBeLessThan(Math.sqrt(6 / gravityAt(0)) + 2 * DT);
  });

  it('stands on the lip of a ledge, but slides down a slope too steep to stand on', () => {
    const lip = ground((u) => (u < 0 ? 0 : 3));
    const a = run(newWalker(0.1, 0, lip), STILL, lip, 2);
    expect(a.u).toBe(0.1);
    expect(a.h).toBe(3);
    const scree = ground((u) => 2 * Math.max(0, Math.min(5, u)));
    const b = run(newWalker(3, 0, scree), STILL, scree, 4);
    expect(b.u).toBeLessThan(0.5);
    expect(b.h).toBeLessThan(1);
  });

  it('jumps 0.45 m, once per press', () => {
    const g = ground();
    const w = newWalker(0, 0, g);
    let top = 0;
    let takeoffs = 0;
    let was = true;
    run(w, { ...STILL, jump: true }, g, 3, (x) => {
      top = Math.max(top, x.h);
      if (was && !x.grounded) takeoffs++;
      was = x.grounded;
    });
    expect(top).toBeCloseTo(WALK.jumpM, 2);
    expect(takeoffs).toBe(1);
    run(w, STILL, g, 0.1);
    run(w, { ...STILL, jump: true }, g, 0.1);
    expect(w.grounded).toBe(false);
  });
});

describe('water', () => {
  // A pond bed that goes down 20 cm for every metre past v = −2; the water is level with the bank.
  const depth = (_: number, v: number) => Math.max(0, Math.min(2, (-v - 2) * 0.2));
  const pond = ground((u, v) => -depth(u, v), [], depth);

  it('wades in to knee depth and no farther, slowing as it deepens', () => {
    const w = newWalker(0, 0, pond);
    let slowest = Infinity;
    run(w, AHEAD, pond, 3, (x) => x.v < -3 && (slowest = Math.min(slowest, speed(x))));
    expect(slowest).toBeLessThan(1.45);
    run(w, AHEAD, pond, 8);
    expect(depth(w.u, w.v)).toBeLessThanOrEqual(WALK.wadeM + 1e-9);
    expect(depth(w.u, w.v)).toBeGreaterThan(WALK.wadeM - 0.02);
    expect(speed(w)).toBeLessThan(1e-6);
    // Turning round, it walks back out.
    w.yaw = Math.PI;
    run(w, AHEAD, pond, 4);
    expect(depth(w.u, w.v)).toBe(0);
  });
});

describe('the eye', () => {
  it('rides 1.68 m above the soles, easing over a kerb instead of jumping', () => {
    const kerb = ground((_, v) => (v < -2 ? 0.3 : 0));
    const w = newWalker(0, 0, kerb);
    expect(w.eyeH).toBe(WALK.eyeM);
    let jolt = 0;
    let last = w.eyeH;
    run(w, AHEAD, kerb, 3, (x) => {
      jolt = Math.max(jolt, Math.abs(x.eyeH - last));
      last = x.eyeH;
    });
    expect(jolt).toBeLessThan(0.08);
    expect(w.eyeH).toBeCloseTo(0.3 + WALK.eyeM, 4);
  });

  it('sways a couple of centimetres with each stride, and not at all standing still', () => {
    const g = ground();
    const w = newWalker(0, 0, g);
    expect(viewSway(w)).toEqual([0, 0]);
    let widest = 0;
    run(w, AHEAD, g, 4, (x) => (widest = Math.max(widest, Math.abs(viewSway(x)[0]))));
    expect(widest).toBeGreaterThan(0.004);
    expect(widest).toBeLessThan(0.02);
  });
});
