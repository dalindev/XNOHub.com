import { describe, expect, it } from 'vitest';
import { ROCK_CUT_M, cutFor, groundMesh, type GroundMesh } from './ground-mesh';
import { PLAN, WALK_STRETCHES, groundPlan, readPlan } from './ground-plan';
import { seeded } from './noise';
import { PARK, PATHS, groundAt, insideOutline, insideWater, rockAt, terrainAt, waterDepthAt } from './park';
import { WALK } from './walker';

/** The height of the mesh at (u, v), from the triangle that holds it; NaN where there is none. */
function meshHeight(mesh: GroundMesh) {
  const CELL = 1;
  const cells = new Map<number, [number, number][]>();
  const key = (i: number, j: number) => i * 100003 + j;
  mesh.pieces.forEach((piece, p) => {
    const { position: pos, index } = piece;
    for (let t = 0; t < index.length; t += 3) {
      const us = [pos[index[t] * 3], pos[index[t + 1] * 3], pos[index[t + 2] * 3]];
      const vs = [pos[index[t] * 3 + 2], pos[index[t + 1] * 3 + 2], pos[index[t + 2] * 3 + 2]];
      for (let i = Math.floor(Math.min(...us) / CELL); i <= Math.floor(Math.max(...us) / CELL); i++) {
        for (let j = Math.floor(Math.min(...vs) / CELL); j <= Math.floor(Math.max(...vs) / CELL); j++) {
          const list = cells.get(key(i, j)) ?? [];
          list.push([p, t]);
          cells.set(key(i, j), list);
        }
      }
    }
  });
  return (u: number, v: number) => {
    for (const [p, t] of cells.get(key(Math.floor(u / CELL), Math.floor(v / CELL))) ?? []) {
      const { position: pos, index } = mesh.pieces[p];
      const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
      const d = (pos[b + 2] - pos[c + 2]) * (pos[a] - pos[c]) + (pos[c] - pos[b]) * (pos[a + 2] - pos[c + 2]);
      if (Math.abs(d) < 1e-12) continue;
      const wa = ((pos[b + 2] - pos[c + 2]) * (u - pos[c]) + (pos[c] - pos[b]) * (v - pos[c + 2])) / d;
      const wb = ((pos[c + 2] - pos[a + 2]) * (u - pos[c]) + (pos[a] - pos[c]) * (v - pos[c + 2])) / d;
      const wc = 1 - wa - wb;
      if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
      return wa * pos[a + 1] + wb * pos[b + 1] + wc * pos[c + 1];
    }
    return NaN;
  };
}

describe('the ground', () => {
  const mesh = groundMesh('high');
  const heightAt = meshHeight(mesh);

  it('stands within 3 cm of the plan wherever people walk', () => {
    const rand = seeded(41);
    const o = PARK.outline;
    let tried = 0;
    let worst = 0;
    while (tried < 12000) {
      const u = o.u + (rand() * 2 - 1) * o.halfU;
      const v = o.v + (rand() * 2 - 1) * o.halfV;
      // Inside the rail and the parapet, not under the rock's own surface, not on a bridge, not out of one's depth.
      if (insideOutline(u, v) < 0.5 || rockAt(u, v) > 0.2 || groundAt(u, v) !== terrainAt(u, v) || waterDepthAt(u, v) > WALK.wadeM) continue;
      tried++;
      const off = Math.abs(heightAt(u, v) - terrainAt(u, v));
      worst = Math.max(worst, off);
      expect(off, `at u ${u.toFixed(2)}, v ${v.toFixed(2)}`).toBeLessThan(0.03);
    }
    expect(worst).toBeGreaterThan(0);
  });

  it('covers the hilltop and its banks without a hole', () => {
    const rand = seeded(7);
    for (let n = 0; n < 4000; n++) {
      const u = (rand() * 2 - 1) * 200;
      const v = -80 + rand() * 368;
      if (rockAt(u, v) > ROCK_CUT_M || terrainAt(u, v) < 0.3) continue;
      expect(heightAt(u, v), `at u ${u.toFixed(2)}, v ${v.toFixed(2)}`).not.toBeNaN();
    }
  });

  it('sinks out of sight where the rock stands deep over it', () => {
    let sunk = 0;
    for (const { position: pos } of mesh.pieces) {
      for (let k = 0; k < pos.length; k += 3) {
        const rock = rockAt(pos[k], pos[k + 2]);
        if (rock <= ROCK_CUT_M + 0.1) continue;
        // No more than ROCK_CUT_M above the hilltop's own ground: well under the rock's surface, whatever its shape.
        expect(pos[k + 1]).toBeLessThan(terrainAt(pos[k], pos[k + 2]) - rock + ROCK_CUT_M + 0.01);
        sunk++;
      }
    }
    expect(sunk).toBeGreaterThan(0);
  });

  it('keeps under the rock wherever the rock is drawn', () => {
    for (const { position: pos } of mesh.pieces) {
      for (let k = 0; k < pos.length; k += 3) {
        if (rockAt(pos[k], pos[k + 2]) <= 0.2) continue;
        expect(pos[k + 1]).toBeLessThanOrEqual(terrainAt(pos[k], pos[k + 2]) + 0.005);
      }
    }
  });

  it('meets the water at the water level, on the line of the shore', () => {
    const rand = seeded(3);
    let found = 0;
    for (let n = 0; n < 3000 && found < 200; n++) {
      const a = rand() * Math.PI * 2;
      // Along a ray out from the pond's middle, find its edge.
      let lo = 0;
      let hi = 80;
      for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2;
        if (insideWater(PARK.pond.u + Math.cos(a) * mid, PARK.pond.v + Math.sin(a) * mid) > 0) lo = mid;
        else hi = mid;
      }
      const u = PARK.pond.u + Math.cos(a) * lo;
      const v = PARK.pond.v + Math.sin(a) * lo;
      if (rockAt(u, v) > 0.02 || groundAt(u, v) !== terrainAt(u, v)) continue;
      found++;
      expect(Math.abs(heightAt(u, v) - PARK.waterH)).toBeLessThan(0.02);
    }
    expect(found).toBeGreaterThan(100);
  });
});

describe('the plan of the ground', () => {
  const plan = groundPlan();

  it('holds the distance to the paved walks and the gravel to within a few centimetres', () => {
    const rand = seeded(11);
    const exact = (u: number, v: number, kind: 'paved' | 'gravel') => {
      let best = Infinity;
      for (const path of PATHS) {
        if (path.kind !== kind) continue;
        for (let i = 0; i + 1 < path.points.length; i++) {
          const a = path.points[i];
          const b = path.points[i + 1];
          const su = b.u - a.u;
          const sv = b.v - a.v;
          const t = Math.max(0, Math.min(1, ((u - a.u) * su + (v - a.v) * sv) / (su * su + sv * sv)));
          best = Math.min(best, Math.hypot(u - a.u - su * t, v - a.v - sv * t) - path.width / 2);
        }
      }
      return best;
    };
    for (let n = 0; n < 3000; n++) {
      const u = PLAN.u0 + 2 + rand() * (PLAN.width * PLAN.texelM - 4);
      const v = PLAN.v0 + 2 + rand() * (PLAN.height * PLAN.texelM - 4);
      const [paved, gravel] = readPlan(plan, u, v);
      const p = exact(u, v, 'paved');
      const g = exact(u, v, 'gravel');
      // Only near the edges, where it is drawn from: on a path's centre line the distance turns back on itself, and
      // between two texels either side of it is a quarter of a metre out.
      if (Math.abs(p) < 1) expect(Math.abs(paved - p), `paved at ${u.toFixed(2)}, ${v.toFixed(2)}`).toBeLessThan(0.05);
      if (Math.abs(g) < 1) expect(Math.abs(gravel - g), `gravel at ${u.toFixed(2)}, ${v.toFixed(2)}`).toBeLessThan(0.05);
    }
  });

  it('holds the water and the rock where the park has them', () => {
    const rand = seeded(5);
    for (let n = 0; n < 3000; n++) {
      const u = -60 + rand() * 120;
      const v = 40 + rand() * 120;
      const [, , wet, rock] = readPlan(plan, u, v);
      const w = insideWater(u, v);
      if (Math.abs(w) > 0.3 && Math.abs(w) < 10) expect(Math.sign(wet)).toBe(Math.sign(w));
      const r = rockAt(u, v);
      if (r > 0.3) expect(rock).toBeLessThan(0);
      if (r === 0 && rockAt(u + 0.6, v) === 0 && rockAt(u - 0.6, v) === 0 && rockAt(u, v + 0.6) === 0 && rockAt(u, v - 0.6) === 0) {
        expect(rock).toBeGreaterThan(0);
      }
    }
  });

  it('lays the walks end to end, each stretch starting where the last one stopped', () => {
    for (let i = 1; i < WALK_STRETCHES.length; i++) {
      const s = WALK_STRETCHES[i];
      if (s.start === 0) continue;
      const p = WALK_STRETCHES[i - 1];
      expect(p.u + p.du * p.length).toBeCloseTo(s.u, 6);
      expect(p.v + p.dv * p.length).toBeCloseTo(s.v, 6);
      expect(p.start + p.length).toBeCloseTo(s.start, 6);
    }
  });
});

describe('cutting a square in two', () => {
  it('never cuts across a line', () => {
    // a and d on either side: the cut runs from b to c.
    expect(cutFor(1, 1, 1, -1)).toBe(false);
    // b and c on either side: from a to d.
    expect(cutFor(1, 1, -1, 1)).toBe(true);
  });

  it('runs along a line two corners were moved onto', () => {
    expect(cutFor(1, 0, 0, -1)).toBe(false);
    expect(cutFor(0, 1, -1, 0)).toBe(true);
  });

  it('leaves the choice open where the line says nothing', () => {
    expect(cutFor(1, 1, 1, 1)).toBeNull();
  });
});
