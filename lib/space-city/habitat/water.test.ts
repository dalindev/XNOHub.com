import { describe, expect, it } from 'vitest';
import { FLOOR_R, SPIN_RAD_S, coriolisDrift, gravityAt } from './frame';
import { PARK, inStream, insideWater, terrainAt } from './park';
import {
  BED,
  FALL,
  FALL_SINK_M,
  STREAM,
  WATER_MAP,
  bedDepth,
  fallFoot,
  fallLanding,
  fallPath,
  fallSheets,
  fallThread,
  fallTime,
  sprayAt,
  streamDepth,
  streamPoint,
  streamSpeed,
  waterMap
} from './water-plan';

describe('the waterfall’s path', () => {
  it('starts at the lip with the speed it was given', () => {
    const p = fallPath(0);
    expect(p.u).toBeCloseTo(FALL.lip.u, 9);
    expect(p.v).toBeCloseTo(FALL.lip.v, 9);
    expect(p.h).toBeCloseTo(FALL.lip.h, 9);
    expect(p.du).toBeCloseTo(FALL.launch.du, 9);
    expect(p.dv).toBeCloseTo(FALL.launch.dv, 9);
    expect(p.dh).toBeCloseTo(FALL.launch.dh, 9);
  });

  it('drops water from rest 15 m in 1.77 s, arriving at 17 m/s', () => {
    const still = { du: 0, dv: 0, dh: 0 };
    const t = fallTime(FALL.poolH, FALL.lip, still);
    // Spin gravity is a little weaker at the lip than on the hull floor, so the fall takes a touch longer than √(2h/g).
    const g = gravityAt(FALL.lip.h - FALL.dropM / 2);
    expect(t).toBeCloseTo(Math.sqrt((2 * FALL.dropM) / g), 2);
    expect(t).toBeGreaterThan(1.74);
    expect(t).toBeLessThan(1.8);
    const end = fallPath(t, FALL.lip, still);
    expect(end.h).toBeCloseTo(FALL.poolH, 6);
    expect(Math.hypot(end.du, end.dv, end.dh)).toBeGreaterThan(16.6);
    expect(Math.hypot(end.du, end.dv, end.dh)).toBeLessThan(17.4);
  });

  it('drifts against the spin as it falls: 0.87 m over the 15 m, three quarters of it in the last half', () => {
    const still = { du: 0, dv: 0, dh: 0 };
    const t = fallTime(FALL.poolH, FALL.lip, still);
    const end = fallPath(t, FALL.lip, still);
    const drift = FALL.lip.u - end.u;
    expect(drift).toBeGreaterThan(0.8);
    expect(drift).toBeLessThan(0.95);
    // The plain formula takes gravity as the floor's all the way down: within 4 cm of the exact path.
    expect(Math.abs(drift - coriolisDrift(FALL.dropM))).toBeLessThan(0.04);
    expect(end.v).toBe(FALL.lip.v);
    // It grows as the cube of the time: an eighth of it by half way through.
    const half = fallPath(t / 2, FALL.lip, still);
    expect((FALL.lip.u - half.u) / drift).toBeCloseTo(1 / 8, 2);
  });

  it('agrees with the turning frame’s own forces over a short step', () => {
    // Coriolis on water falling at dh pushes it along −u at 2·spin·|dh|; centrifugal force is gravity.
    const a = fallPath(0.8);
    const b = fallPath(0.801);
    const along = (b.du - a.du) / 0.001;
    const down = (b.dh - a.dh) / 0.001;
    // u is measured on the hull floor, so a speed up at the water's height is that much more of it.
    const onFloor = FLOOR_R / (FLOOR_R - a.h);
    expect(along).toBeCloseTo(2 * (SPIN_RAD_S + a.du / FLOOR_R) * a.dh * onFloor, 3);
    expect(down).toBeCloseTo(-gravityAt(a.h), 1);
  });

  it('lands the middle of the fall in open water, clear of the cliff and of the bridge', () => {
    const land = fallLanding();
    expect(land.t).toBeGreaterThan(1.6);
    expect(land.t).toBeLessThan(1.8);
    expect(insideWater(land.u, land.v)).toBeGreaterThan(2);
    const out = FALL.lip.v - land.v;
    expect(out).toBeGreaterThan(3.5);
    expect(out).toBeLessThan(5);
    expect(land.v - (PARK.bridge.v + PARK.bridge.halfWidth)).toBeGreaterThan(8);
    expect(FALL.lip.u - land.u).toBeGreaterThan(0.75);
  });

  it('keeps every thread of the fall over the pool, the slow back of it clear of the rock face', () => {
    for (const across of [-1, -0.5, 0, 0.5, 1]) {
      for (const speed of [FALL.slowMs, FALL.fastMs]) {
        const { from, launch } = fallThread(across, speed);
        const t = fallTime(FALL.poolH, from, launch);
        const end = fallPath(t, from, launch);
        expect(insideWater(end.u, end.v), `across ${across} at ${speed} m/s`).toBeGreaterThan(1);
        // A metre and a half down, the water is already out past the foot of the wall.
        const early = fallPath(fallTime(from.h - 1.5, from, launch), from, launch);
        expect(insideWater(early.u, early.v)).toBeGreaterThan(0.3);
      }
    }
  });

  it('widens on the way down: the sides leave outwards', () => {
    const left = fallThread(-1, 2);
    const right = fallThread(1, 2);
    const t = fallTime(FALL.poolH, left.from, left.launch);
    const width = fallPath(t, right.from, right.launch).u - fallPath(t, left.from, left.launch).u;
    expect(width).toBeGreaterThan(2 * FALL.halfWidthM + 0.6);
    expect(width).toBeLessThan(2 * FALL.halfWidthM + 1.4);
  });
});

describe('the waterfall’s layers', () => {
  const sheets = fallSheets();

  it('are the same every time', () => {
    expect(fallSheets()).toEqual(sheets);
    expect(fallSheets(3).length).toBe(sheets.length - 3);
  });

  it('run back to front, slow water behind fast, within the lip’s width', () => {
    expect(sheets[0].speed).toBe(FALL.slowMs);
    expect(sheets[sheets.length - 1].speed).toBe(FALL.fastMs);
    for (const s of sheets) {
      expect(s.speed).toBeGreaterThanOrEqual(FALL.slowMs);
      expect(s.speed).toBeLessThanOrEqual(FALL.fastMs);
      expect(s.from).toBeLessThan(s.to);
      expect(s.from).toBeGreaterThanOrEqual(-1.1);
      expect(s.to).toBeLessThanOrEqual(1.1);
      expect(s.density).toBeGreaterThan(0);
      expect(s.density).toBeLessThanOrEqual(1);
    }
    expect(sheets.filter((s) => s.kind === 1)).toHaveLength(6);
  });

  it('fall clear of the rock all the way down and into open water', () => {
    for (const s of sheets) {
      for (const across of [s.from, (s.from + s.to) / 2, s.to]) {
        const { from, launch } = fallThread(across, s.speed, undefined, undefined, s.spread);
        const end = fallTime(FALL.poolH - FALL_SINK_M, from, launch);
        for (let k = 1; k <= 40; k++) {
          const p = fallPath((end * k) / 40, from, launch);
          // Below the first few centimetres, where it still slides off the lip, and above the pool, the water is in the air.
          if (from.h - p.h > 0.3 && p.h > FALL.poolH) expect(p.h - terrainAt(p.u, p.v), `layer at ${across}, ${p.h.toFixed(2)} m up`).toBeGreaterThan(0.05);
        }
        const land = fallPath(fallTime(FALL.poolH, from, launch), from, launch);
        expect(insideWater(land.u, land.v)).toBeGreaterThan(1);
      }
    }
  });

  it('land on a patch 3 m across and 2 m deep, drifted against the spin', () => {
    const foot = fallFoot(sheets);
    expect(foot.halfU * 2).toBeGreaterThan(2.4);
    expect(foot.halfU * 2).toBeLessThan(3.6);
    expect(foot.halfV * 2).toBeGreaterThan(1);
    expect(foot.halfV * 2).toBeLessThan(2.5);
    expect(FALL.lip.u - foot.u).toBeGreaterThan(0.7);
    expect(FALL.lip.u - foot.u).toBeLessThan(1.1);
    expect(insideWater(foot.u, foot.v)).toBeGreaterThan(2.5);
    const land = fallLanding();
    expect(Math.abs(land.u - foot.u)).toBeLessThan(foot.halfU);
    expect(Math.abs(land.v - foot.v)).toBeLessThan(foot.halfV);
  });
});

describe('the spray', () => {
  const foot = fallFoot();

  it('soaks the foot of the fall and nothing 10 m away', () => {
    expect(sprayAt(foot.u, foot.v, FALL.poolH)).toBeGreaterThan(0.95);
    expect(sprayAt(foot.u - 10, foot.v, FALL.poolH)).toBe(0);
    expect(sprayAt(foot.u, foot.v - 10, FALL.poolH)).toBe(0);
    expect(sprayAt(foot.u, foot.v, FALL.poolH + 25)).toBe(0);
  });

  it('thins away from the foot, and reaches less far up the fall', () => {
    let last = Infinity;
    for (let d = 0; d <= 10; d += 0.5) {
      const here = sprayAt(foot.u, foot.v - d, FALL.poolH + 0.5);
      expect(here).toBeLessThanOrEqual(last + 1e-9);
      last = here;
    }
    expect(sprayAt(FALL.lip.u + 3, FALL.lip.v - 0.5, FALL.lip.h - 1)).toBeLessThan(sprayAt(foot.u + 3, foot.v, FALL.poolH + 1));
  });
});

describe('the stream’s water', () => {
  it('is a film at the spring, 9 cm deep in its run and 7 cm over the lip', () => {
    expect(streamDepth(0)).toBeLessThan(0.03);
    expect(streamDepth(0.5)).toBeCloseTo(0.09, 6);
    expect(streamDepth(1)).toBeCloseTo(FALL.depthM, 6);
  });

  it('gathers speed down its bed and leaves the lip as fast as the fall is launched', () => {
    let last = 0;
    for (let t = 0; t <= 1; t += 0.05) {
      expect(streamSpeed(t)).toBeGreaterThanOrEqual(last);
      last = streamSpeed(t);
    }
    expect(streamSpeed(1)).toBeCloseTo(-FALL.launch.dv, 6);
    expect(streamSpeed(0.4)).toBeGreaterThan(1.5);
  });
});

describe('the stream’s line', () => {
  it('runs down the middle of the channel the park cuts, from the spring to the lip', () => {
    for (let t = 0.02; t < 1; t += 0.049) {
      const p = streamPoint(t);
      expect(inStream(p.u, p.v)).toBeCloseTo(t, 6);
      expect(terrainAt(p.u, p.v)).toBeCloseTo(p.h, 2);
      // And the channel is its full width there.
      for (const side of [-1, 1]) {
        const w = side * (STREAM.halfWidthM - 0.05);
        expect(inStream(p.u + STREAM.acrossU * w, p.v + STREAM.acrossV * w)).toBeGreaterThanOrEqual(0);
      }
    }
    const end = streamPoint(1);
    expect(end.u).toBeCloseTo(PARK.stream.lip.u, 9);
    expect(end.v).toBeCloseTo(PARK.stream.lip.v, 9);
    expect(end.h).toBeCloseTo(PARK.stream.lip.h, 9);
  });

  it('falls one in six: 4.2 m over 25.6 m', () => {
    expect(streamPoint(0).h - streamPoint(1).h).toBeCloseTo(4.2, 6);
    expect(STREAM.lengthM).toBeGreaterThan(25);
    expect(STREAM.lengthM).toBeLessThan(26);
    expect(Math.hypot(STREAM.acrossU, STREAM.acrossV)).toBeCloseTo(1, 9);
  });
});

describe('the pond’s map', () => {
  const map = waterMap();
  const sample = (u: number, v: number) => {
    const i = Math.floor((u - WATER_MAP.u0) / WATER_MAP.cell);
    const j = Math.floor((v - WATER_MAP.v0) / WATER_MAP.cell);
    const k = (j * map.nu + i) * 4;
    return { wet: map.data[k], open: map.data[k + 1], rock: map.data[k + 2], dist: map.data[k + 3] };
  };

  it('covers the pond and the plunge pool with room to spare', () => {
    const { u0, v0, cell, nu, nv } = WATER_MAP;
    for (let i = 0; i < nu; i++) {
      for (const j of [0, nv - 1]) expect(insideWater(u0 + (i + 0.5) * cell, v0 + (j + 0.5) * cell)).toBeLessThan(-1);
    }
    for (let j = 0; j < nv; j++) {
      for (const i of [0, nu - 1]) expect(insideWater(u0 + (i + 0.5) * cell, v0 + (j + 0.5) * cell)).toBeLessThan(-1);
    }
  });

  it('holds the plan’s own shore distance at the middle of each square', () => {
    for (const [u, v] of [[-6, 84], [4, 118], [30.1, 70.3], [-40.2, 95.6], [-6, 58.4], [4, 110.2], [60, 60]]) {
      const i = Math.floor((u - WATER_MAP.u0) / WATER_MAP.cell);
      const j = Math.floor((v - WATER_MAP.v0) / WATER_MAP.cell);
      const mid = insideWater(WATER_MAP.u0 + (i + 0.5) * WATER_MAP.cell, WATER_MAP.v0 + (j + 0.5) * WATER_MAP.cell);
      expect(sample(u, v).wet).toBeCloseTo(Math.max(-6, mid), 5);
    }
  });

  it('gives the bed’s depth from the shore distance, as the land is shaped', () => {
    expect(bedDepth(0)).toBe(0);
    expect(bedDepth(BED.reachM)).toBe(BED.depthM);
    let wetPlaces = 0;
    for (let u = -66; u <= 54; u += 3.7) {
      for (let v = 48; v <= 128; v += 3.7) {
        const wet = insideWater(u, v);
        if (wet <= 0) continue;
        wetPlaces++;
        expect(bedDepth(wet)).toBeCloseTo(PARK.waterH - terrainAt(u, v), 6);
      }
    }
    expect(wetPlaces).toBeGreaterThan(200);
  });

  it('measures true metres from the water’s edge, near it', () => {
    // Walk out from the middle of the pond along a few bearings to the edge, then step back in by a known distance.
    const { pond } = PARK;
    for (const a of [0.3, 1.4, 2.6, 3.9, 5.2]) {
      let r = 5;
      while (insideWater(pond.u + Math.cos(a) * r, pond.v + Math.sin(a) * r) > 0) r += 0.01;
      const eu = pond.u + Math.cos(a) * r;
      const ev = pond.v + Math.sin(a) * r;
      // The nearest any point of the edge comes to a spot a little way in along the same line.
      const iu = pond.u + Math.cos(a) * (r - 1.5);
      const iv = pond.v + Math.sin(a) * (r - 1.5);
      let nearest = Math.hypot(eu - iu, ev - iv);
      for (let b = a - 0.3; b <= a + 0.3; b += 0.002) {
        let q = r - 6;
        while (insideWater(pond.u + Math.cos(b) * q, pond.v + Math.sin(b) * q) > 0) q += 0.02;
        nearest = Math.min(nearest, Math.hypot(pond.u + Math.cos(b) * q - iu, pond.v + Math.sin(b) * q - iv));
      }
      expect(Math.abs(sample(iu, iv).dist - nearest)).toBeLessThan(0.15);
    }
  });

  it('is calm under the upwind bank and ruffled at the far side', () => {
    // The wind blows along (1.6, 0.7): from the south-west shore towards the north-east one.
    const { pond } = PARK;
    const wu = 1.6 / Math.hypot(1.6, 0.7);
    const wv = 0.7 / Math.hypot(1.6, 0.7);
    const along = (s: number) => sample(pond.u + wu * s, pond.v + wv * s).open;
    let upwind = 0;
    while (insideWater(pond.u - wu * (upwind + 0.1), pond.v - wv * (upwind + 0.1)) > 0) upwind += 0.1;
    let downwind = 0;
    while (insideWater(pond.u + wu * (downwind + 0.1), pond.v + wv * (downwind + 0.1)) > 0) downwind += 0.1;
    expect(along(-(upwind - 2))).toBeLessThan(0.12);
    expect(along(0)).toBeGreaterThan(0.7);
    expect(along(downwind - 2)).toBeGreaterThan(0.95);
    for (let k = 0; k < map.nu * map.nv; k++) {
      expect(map.data[k * 4 + 1]).toBeGreaterThanOrEqual(0);
      expect(map.data[k * 4 + 1]).toBeLessThanOrEqual(1);
    }
  });

  it('knows the plunge pool’s back wall is rock and the pond’s south shore is lawn', () => {
    expect(sample(4, 126.4).rock).toBeGreaterThan(0.8);
    let south = 0;
    while (insideWater(PARK.pond.u, PARK.pond.v - south - 0.1) > 0) south += 0.1;
    expect(sample(PARK.pond.u, PARK.pond.v - south + 0.4).rock).toBeLessThan(0.1);
  });

  it('is made once', () => {
    expect(waterMap()).toBe(map);
  });
});
