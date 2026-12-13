import { describe, expect, it } from 'vitest';
import { PARK, PATHS, boundaryBlockers, groundAt, inStream, insideOutline, insideWater, massifAt, pathAt, surfaceAt, terrainAt, waterDepthAt } from './park';
import { WALK, indexBlockers, newWalker, stepWalker, type WalkGround, type Walker } from './walker';

const ground: WalkGround = { heightAt: groundAt, waterDepthAt, blockersNear: indexBlockers(boundaryBlockers()) };

/** Walk from where the walker stands towards (u, v), steering straight at it; true if it gets within a metre in time. */
function walkTo(w: Walker, u: number, v: number, seconds: number) {
  const DT = 1 / 30;
  for (let t = 0; t < seconds; t += DT) {
    const du = u - w.u;
    const dv = v - w.v;
    if (Math.hypot(du, dv) < 1) return true;
    // Yaw 0 looks along −v, and a positive yaw turns left towards −u.
    w.yaw = Math.atan2(-du, -dv);
    stepWalker(w, { forward: 1, strafe: 0, run: false, jump: false }, ground, DT);
  }
  return false;
}

describe('the park’s plan', () => {
  it('puts the arriving visitor on the promenade’s paving, 40 m above the valley floor', () => {
    const { u, v } = PARK.spawn;
    expect(surfaceAt(u, v)).toBe('paving');
    expect(groundAt(u, v)).toBe(PARK.plateauH);
    expect(insideOutline(u, v)).toBeGreaterThan(5);
  });

  it('keeps the promenade and the planting strip dead level', () => {
    for (let u = -118; u <= 118; u += 7) for (let v = -8; v <= 12.5; v += 1.5) expect(terrainAt(u, v)).toBeCloseTo(PARK.plateauH, 6);
  });

  it('has no break in the ground anywhere on the lawn or at the shore (3 cm over 1 cm at most)', () => {
    let worst = 0;
    for (let u = -130; u <= 130; u += 2.3) {
      for (let v = 14; v <= 215; v += 2.3) {
        if (insideOutline(u, v) < 2 || surfaceAt(u, v) !== 'lawn') continue;
        worst = Math.max(worst, Math.abs(terrainAt(u + 0.01, v) - terrainAt(u, v)), Math.abs(terrainAt(u, v + 0.01) - terrainAt(u, v)));
        if (worst > 0.03) throw new Error(`a break of ${worst.toFixed(2)} m at ${u.toFixed(1)}, ${v.toFixed(1)}`);
      }
    }
    expect(worst).toBeLessThan(0.03);
  });

  it('holds the pond below its banks, 1.5 m deep in the middle and ankle-deep at the edge', () => {
    const { pond } = PARK;
    expect(waterDepthAt(pond.u, pond.v)).toBeCloseTo(1.56, 2);
    let shallow = 0;
    for (let a = 0; a < Math.PI * 2; a += 0.2) {
      // Step out from the middle until the water ends.
      let r = 5;
      while (insideWater(pond.u + Math.cos(a) * r, pond.v + Math.sin(a) * r) > 0 && r < 80) r += 0.25;
      const u = pond.u + Math.cos(a) * (r - 0.5);
      const v = pond.v + Math.sin(a) * (r - 0.5);
      if (insideWater(u, v) > 0) shallow = Math.max(shallow, waterDepthAt(u, v));
    }
    expect(shallow).toBeLessThan(0.35);
  });

  it('drops the waterfall 15 m from its lip to the plunge pool', () => {
    const { lip } = PARK.stream;
    expect(lip.h - PARK.waterH).toBeCloseTo(15, 6);
    expect(inStream(lip.u, lip.v)).toBeCloseTo(1, 3);
    expect(terrainAt(lip.u, lip.v)).toBeCloseTo(lip.h, 1);
    // A couple of metres out from the lip the pool is open water.
    expect(insideWater(lip.u, lip.v - 3)).toBeGreaterThan(0);
  });

  it('raises the rock 20 m or more above the lawn, with its summit behind the fall', () => {
    let top = 0;
    let at = [0, 0];
    for (let u = -60; u <= 90; u += 1) for (let v = 110; v <= 200; v += 1) if (massifAt(u, v) > top) [top, at] = [massifAt(u, v), [u, v]];
    expect(top).toBeGreaterThan(20);
    expect(top).toBeLessThan(32);
    expect(at[1]).toBeGreaterThan(PARK.stream.lip.v);
  });

  it('fences the whole hilltop, so nobody walks off it', () => {
    const w = newWalker(PARK.spawn.u, PARK.spawn.v, ground);
    walkTo(w, PARK.spawn.u, -60, 30);
    expect(insideOutline(w.u, w.v)).toBeGreaterThan(0);
    expect(w.h).toBeCloseTo(PARK.plateauH, 2);
  });

  for (const path of PATHS) {
    it(`lets a visitor walk the ${path.name} from end to end`, () => {
      const first = path.points[0];
      const w = newWalker(first.u, first.v, ground);
      for (const p of path.points.slice(1)) {
        const far = Math.hypot(p.u - w.u, p.v - w.v);
        expect(walkTo(w, p.u, p.v, far / WALK.walkMs + 12), `${path.name} towards ${p.u}, ${p.v}, stuck at ${w.u.toFixed(1)}, ${w.v.toFixed(1)}, ${w.h.toFixed(1)}`).toBe(true);
        expect(pathAt(w.u, w.v, 0.6)).not.toBeNull();
      }
    });
  }

  it('lets a visitor walk the rock path back down again', () => {
    const rock = PATHS.find((p) => p.name === 'rock path')!;
    const pts = [...rock.points].reverse();
    const w = newWalker(pts[0].u, pts[0].v, ground);
    for (const p of pts.slice(1)) expect(walkTo(w, p.u, p.v, Math.hypot(p.u - w.u, p.v - w.v) / WALK.walkMs + 12), `towards ${p.u}, ${p.v}`).toBe(true);
  });

  it('carries the bridge dry across the neck between the pools', () => {
    const b = PARK.bridge;
    expect(insideWater((b.u0 + b.u1) / 2, b.v)).toBeGreaterThan(0);
    expect(waterDepthAt((b.u0 + b.u1) / 2, b.v)).toBe(0);
    expect(groundAt((b.u0 + b.u1) / 2, b.v)).toBe(b.deckH);
    expect(b.deckH - PARK.waterH).toBeCloseTo(0.75, 6);
  });

  it('stops a visitor wading into the pond past the knee', () => {
    const { pond } = PARK;
    const w = newWalker(pond.u, pond.v - pond.b - 8, ground);
    walkTo(w, pond.u, pond.v, 40);
    expect(waterDepthAt(w.u, w.v)).toBeLessThanOrEqual(WALK.wadeM + 0.05);
  });
});
