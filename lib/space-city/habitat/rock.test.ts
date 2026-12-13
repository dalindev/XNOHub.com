import { describe, expect, it } from 'vitest';
import { PARK, PATHS, groundAt, insideWater, pathAt, rockAt, terrainAt } from './park';
import { roughen, wetnessAt } from './rock';
import { ROCK_SPEC, TREAD_DROP_M, liftFor, sampleColumns, sampleField } from './rock-field';
import { clearOfWays, looseBlockers, placeLooseStone, toSightLine } from './rock-loose';
import { skinField, type RockSkin } from './rock-mesh';
import { BEDS, bedAt } from './rock-strata';

// The massif's skin is worked out once at the quality the park is judged at (about a second) and asked where it is.
const columns = sampleColumns(ROCK_SPEC.high);
const skin = skinField(sampleField(columns), roughen(columns));
const stones = placeLooseStone(columns, 'high');

/** The skin's triangles by 1 m square of the plan, for finding the heights it has over a point. */
function planIndex(s: RockSkin) {
  const buckets = new Map<number, number[]>();
  const key = (i: number, j: number) => (i + 1000) * 4000 + (j + 1000);
  const p = s.position;
  for (let t = 0; t < s.index.length; t += 3) {
    const a = s.index[t] * 3;
    const b = s.index[t + 1] * 3;
    const c = s.index[t + 2] * 3;
    const i0 = Math.floor(Math.min(p[a], p[b], p[c]));
    const i1 = Math.floor(Math.max(p[a], p[b], p[c]));
    const j0 = Math.floor(Math.min(p[a + 2], p[b + 2], p[c + 2]));
    const j1 = Math.floor(Math.max(p[a + 2], p[b + 2], p[c + 2]));
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = key(i, j);
        const list = buckets.get(k);
        if (list) list.push(t);
        else buckets.set(k, [t]);
      }
    }
  }
  /** Every height at which the skin passes over (u, v). */
  return (u: number, v: number) => {
    const out: number[] = [];
    for (const t of buckets.get(key(Math.floor(u), Math.floor(v))) ?? []) {
      const a = s.index[t] * 3;
      const b = s.index[t + 1] * 3;
      const c = s.index[t + 2] * 3;
      const x1 = p[b] - p[a];
      const z1 = p[b + 2] - p[a + 2];
      const x2 = p[c] - p[a];
      const z2 = p[c + 2] - p[a + 2];
      const det = x1 * z2 - x2 * z1;
      if (Math.abs(det) < 1e-9) continue;
      const px = u - p[a];
      const pz = v - p[a + 2];
      const wb = (px * z2 - x2 * pz) / det;
      const wc = (x1 * pz - px * z1) / det;
      if (wb < -1e-6 || wc < -1e-6 || wb + wc > 1 + 1e-6) continue;
      out.push(p[a + 1] + wb * (p[b + 1] - p[a + 1]) + wc * (p[c + 1] - p[a + 1]));
    }
    return out;
  };
}
const heightsAt = planIndex(skin);
/** The skin's height over (u, v) nearest the land there, as metres above (positive) or below the land. */
const offLand = (u: number, v: number) => {
  const land = terrainAt(u, v);
  let best = Infinity;
  for (const h of heightsAt(u, v)) if (Math.abs(h - land) < Math.abs(best)) best = h - land;
  return best;
};
/** The land's steepest rise over run within `r` metres of (u, v). */
const steepest = (u: number, v: number, r: number) => {
  let most = 0;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    for (const d of [r / 2, r]) {
      const x = u + Math.cos(a) * d;
      const y = v + Math.sin(a) * d;
      most = Math.max(most, Math.abs(terrainAt(x + 0.15, y) - terrainAt(x - 0.15, y)) / 0.3, Math.abs(terrainAt(x, y + 0.15) - terrainAt(x, y - 0.15)) / 0.3);
    }
  }
  return most;
};

describe('the massif', () => {
  it('lies within 6 cm of the land wherever a visitor can stand on it', () => {
    const path = PATHS.find((p) => p.name === 'rock path');
    const samples: [number, number][] = [];
    // Along the rock path, every half metre of its centre line.
    if (path) {
      for (let i = 0; i + 1 < path.points.length; i++) {
        const a = path.points[i];
        const b = path.points[i + 1];
        const n = Math.ceil(Math.hypot(b.u - a.u, b.v - a.v) / 0.5);
        for (let k = 0; k < n; k++) samples.push([a.u + ((b.u - a.u) * k) / n, a.v + ((b.v - a.v) * k) / n]);
      }
    }
    // The pavilion's terrace, and the level ledges: no steeper than 40° anywhere within 60 cm.
    const pv = PARK.pavilion;
    for (let k = 0; k < 60; k++) samples.push([pv.u + Math.cos(k * 2.4) * Math.sqrt(k / 60) * pv.r, pv.v + Math.sin(k * 2.4) * Math.sqrt(k / 60) * pv.r]);
    for (let u = -40; u < 75; u += 1.7) {
      for (let v = 120; v < 195; v += 1.3) samples.push([u, v]);
    }
    let checked = 0;
    const off: string[] = [];
    for (const [u, v] of samples) {
      // Thinner rock than this is still drawn over by the ground, which the rock stands 4 to 8 cm proud of.
      if (rockAt(u, v) < 0.75 || insideWater(u, v) > -0.5 || groundAt(u, v) !== terrainAt(u, v)) continue;
      if (steepest(u, v, 0.6) > 0.84) continue;
      checked++;
      const d = offLand(u, v);
      if (!(Math.abs(d) <= 0.06)) off.push(`(${u.toFixed(1)}, ${v.toFixed(1)}) ${d.toFixed(3)}`);
    }
    expect(checked).toBeGreaterThan(1000);
    // The plan's land has a few kinks finer than the 44 cm grid (a 25 cm notch within half a metre): a mesh can only
    // cut across those, by a centimetre or two more.
    expect(off.length / checked).toBeLessThan(0.01);
    expect(off.filter((o) => Math.abs(Number(o.split(' ').pop())) > 0.075)).toEqual([]);
  });

  it('covers the plan’s rock wherever it is more than 20 cm thick', () => {
    const bare: string[] = [];
    let checked = 0;
    for (let u = -60; u < 85; u += 2.3) {
      for (let v = 90; v < 200; v += 1.9) {
        const r = rockAt(u, v);
        if (r < 0.2 || steepest(u, v, 0.5) > 1) continue;
        checked++;
        const d = Math.abs(offLand(u, v));
        if (!(d < 0.12)) bare.push(`(${u.toFixed(1)}, ${v.toFixed(1)}) ${d.toFixed(3)}`);
      }
    }
    expect(checked).toBeGreaterThan(500);
    // No holes anywhere; only across the plan's few notches narrower than the grid does the skin pass a little high.
    expect(bare.filter((b) => !(Number(b.split(' ').pop()) < 0.3))).toEqual([]);
    expect(bare.length / checked).toBeLessThan(0.005);
  });

  it('stands 4 to 8 cm proud of the land where the ground is still drawn over thin rock', () => {
    // Clear of the rock path, whose treads the rock is kept under.
    expect(liftFor(0.3, 0)).toBeGreaterThanOrEqual(0.04);
    expect(liftFor(0.55, 0)).toBeLessThanOrEqual(0.08);
    const wrong: string[] = [];
    for (let u = -60; u < 85; u += 1.1) {
      for (let v = 90; v < 200; v += 1.3) {
        const r = rockAt(u, v);
        if (r < 0.25 || r > 0.55 || steepest(u, v, 0.6) > 0.5) continue;
        if (pathAt(u, v, 0.6)?.path.kind === 'steps') continue;
        const d = offLand(u, v);
        if (d > -TREAD_DROP_M && (d < 0.03 || d > 0.085)) wrong.push(`(${u.toFixed(1)}, ${v.toFixed(1)}) ${d.toFixed(3)}`);
      }
    }
    expect(wrong.length).toBeLessThan(3);
  });

  it('stacks its beds without gaps, each bed found at its own heights', () => {
    for (let k = 1; k < BEDS.length; k++) expect(BEDS[k].z0).toBeCloseTo(BEDS[k - 1].z1, 9);
    for (const bed of BEDS) expect(bedAt((bed.z0 + bed.z1) / 2)).toBe(bed);
  });
});

describe('the loose stone', () => {
  it('lies off every path, the bridge and the terrace', () => {
    for (const s of stones) if (s.kind !== 'step') expect(clearOfWays(s.u, s.v, Math.max(s.size[0], s.size[2]) * 0.8), `${s.kind} at ${s.u}, ${s.v}`).toBe(true);
  });

  it('keeps the view from the axis walk to the fall clear of anything above a shin', () => {
    for (const s of stones) {
      if (s.h + 2 * s.size[1] - terrainAt(s.u, s.v) > 0.45) expect(toSightLine(s.u, s.v)).toBeGreaterThan(7.5);
    }
  });

  it('sets every stone into the ground, and the stepping stones a few centimetres proud of it', () => {
    let steps = 0;
    for (const s of stones) {
      if (s.kind === 'step') {
        steps++;
        const under = Math.max(groundAt(s.u, s.v), insideWater(s.u, s.v) > 0 ? PARK.waterH : -Infinity);
        const top = s.h + 2 * s.size[1];
        expect(top - under).toBeGreaterThan(0.02);
        expect(top - under).toBeLessThan(0.09);
      } else expect(s.h).toBeLessThan(terrainAt(s.u, s.v));
    }
    expect(steps).toBeGreaterThan(5);
  });

  it('gives the walker a post for every stone knee high or more', () => {
    const tall = stones.filter((s) => s.kind !== 'pebble' && s.kind !== 'step' && s.h + 2 * s.size[1] - groundAt(s.u, s.v) >= 0.35);
    expect(looseBlockers(stones).length).toBe(tall.length);
    expect(tall.length).toBeGreaterThan(20);
  });
});

describe('the wet rock', () => {
  it('is wet on the face behind the fall and dry on the summit', () => {
    expect(wetnessAt(PARK.stream.lip.u, 45, PARK.stream.lip.v - 0.6, 6, 6)).toBeGreaterThan(0.7);
    expect(wetnessAt(24, 62, 160, 20, 30)).toBeLessThan(0.05);
    expect(wetnessAt(-20, PARK.waterH + 0.1, 112, 20, 0.2)).toBeGreaterThan(0.8);
  });
});
