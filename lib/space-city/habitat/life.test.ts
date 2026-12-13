import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FLOOR_R, STRIP_HALF_M, gravityAt } from './frame';
import { BALLOON, BALLOONS, VALLEY_BALLOONS, balloonAt, type BalloonPose } from './life-balloons';
import { BUZZARD, FLOCK_RATE, SWALLOW, SWALLOW_SKY, buzzardAt, crownBelow, makeFlock, newPose, outsideSky, skyField, stepFlock } from './life-flight';
import { BUTTERFLY, DRAGONFLY, butterflyAt, dragonflyAt, makeButterflies, makeDragonflies, newBugPose, pondShore } from './life-insects';
import { balloonGeometry, birdGeometry, duckGeometry, insectGeometry, koiGeometry } from './life-shapes';
import { DUCK, KOI, KOI_HAUNTS, SCHOOL_RATE, depthAt, makeSchool, pondField, stepSchool } from './life-swim';
import { PARK, insideOutline, insideWater, rockAt, terrainAt } from './park';

const G = gravityAt(PARK.plateauH);

describe('swallows', () => {
  it('stay over the hilltop, 6 to 30 m up and clear of the crowns, at 8 to 12 m/s', () => {
    const field = skyField();
    const flock = makeFlock(20, 1);
    let lowest = Infinity;
    let highest = -Infinity;
    let overCrowns = Infinity;
    let lowOverWater = 0;
    let seen = 0;
    for (let step = 0; step < 100 * FLOCK_RATE; step++) {
      stepFlock(flock);
      if (step % 5) continue;
      for (const b of flock.birds) {
        const up = b.h - terrainAt(b.u, b.v);
        const wet = insideWater(b.u, b.v);
        lowest = Math.min(lowest, up);
        highest = Math.max(highest, up);
        overCrowns = Math.min(overCrowns, b.h - crownBelow(field, b.u, b.v));
        if (up < 12 && wet > 10) lowOverWater++;
        seen++;
        expect(insideOutline(b.u, b.v)).toBeGreaterThan(10);
        expect(outsideSky(b.u, b.v)).toBeLessThan(25);
        expect(b.speed).toBeGreaterThanOrEqual(SWALLOW.slowest);
        expect(b.speed).toBeLessThanOrEqual(SWALLOW.fastest);
      }
    }
    expect(lowest).toBeGreaterThan(SWALLOW_SKY.low - 0.5);
    expect(highest).toBeLessThan(SWALLOW_SKY.high + 1);
    // Never through a crown.
    expect(overCrowns).toBeGreaterThan(1);
    // Down low over the open water, where they are seen from the shore, a fair part of the time.
    expect(lowOverWater / seen).toBeGreaterThan(0.02);
  });

  it('never fly over the rock', () => {
    const flock = makeFlock(16, 5);
    for (let step = 0; step < 80 * FLOCK_RATE; step++) {
      stepFlock(flock);
      for (const b of flock.birds) expect(rockAt(b.u, b.v)).toBeLessThan(1.5);
    }
  });

  it('bank into their turns as a real bird does: tan(bank) = speed × turn rate / g', () => {
    const flock = makeFlock(12, 2);
    let turning = 0;
    for (let step = 0; step < 60 * FLOCK_RATE; step++) {
      stepFlock(flock);
      for (const b of flock.birds) {
        expect(Math.tan(b.bank)).toBeCloseTo((b.speed * b.turn) / G, 3);
        if (Math.abs(b.bank) > 0.5) turning++;
      }
    }
    expect(turning).toBeGreaterThan(0);
  });

  it('beat their wings about five times a second and glide between', () => {
    const flock = makeFlock(10, 3);
    let gliding = 0;
    let beating = 0;
    const b = flock.birds[0];
    const start = b.beat;
    for (let step = 0; step < 20 * FLOCK_RATE; step++) {
      stepFlock(flock);
      for (const x of flock.birds) {
        if (x.flap < 0.1) gliding++;
        if (x.flap > 0.9) beating++;
      }
    }
    const beats = (b.beat - start) / (2 * Math.PI) / 20;
    expect(beats).toBeGreaterThan(4.4);
    expect(beats).toBeLessThan(5.6);
    expect(gliding).toBeGreaterThan(0);
    expect(beating).toBeGreaterThan(gliding);
  });

  it('fly the same way every time from the same seed', () => {
    const a = makeFlock(8, 9);
    const b = makeFlock(8, 9);
    for (let step = 0; step < 300; step++) {
      stepFlock(a);
      stepFlock(b);
    }
    expect(a.birds.map((x) => [x.u, x.v, x.h])).toEqual(b.birds.map((x) => [x.u, x.v, x.h]));
  });
});

describe('buzzards', () => {
  it('circle 60 to 120 m over the top of the rock, over the rock', () => {
    const field = skyField();
    const pose = newPose();
    expect(field.rockTop).toBeGreaterThan(58);
    for (let i = 0; i < 2; i++) {
      for (let t = 0; t < 3600; t += 3.7) {
        buzzardAt(i, t, field, pose);
        expect(pose.h - field.rockTop).toBeGreaterThanOrEqual(BUZZARD.above[0]);
        expect(pose.h - field.rockTop).toBeLessThanOrEqual(BUZZARD.above[1]);
        expect(Math.hypot(pose.u - PARK.massif.u, pose.v - PARK.massif.v)).toBeLessThan(80);
      }
    }
  });
});

describe('koi and ducks', () => {
  it('keep the koi in water over half a metre deep, 10 to 50 cm under the surface', () => {
    const school = makeSchool(32, 3, 3);
    let wet = Infinity;
    let koiWater = Infinity;
    let duckWater = Infinity;
    let shallowest = Infinity;
    let deepest = -Infinity;
    let fastest = 0;
    for (let step = 0; step < 240 * SCHOOL_RATE; step++) {
      stepSchool(school);
      if (step % 4) continue;
      for (const f of school.fish) {
        wet = Math.min(wet, insideWater(f.u, f.v));
        const water = PARK.waterH - terrainAt(f.u, f.v);
        if (f.kind === 'koi') {
          koiWater = Math.min(koiWater, water);
          shallowest = Math.min(shallowest, f.depth);
          deepest = Math.max(deepest, f.depth);
          fastest = Math.max(fastest, f.speed);
        } else {
          duckWater = Math.min(duckWater, water);
        }
      }
    }
    expect(wet).toBeGreaterThan(0);
    expect(koiWater).toBeGreaterThan(KOI.shallowest);
    expect(shallowest).toBeGreaterThanOrEqual(KOI.top - 1e-9);
    expect(deepest).toBeLessThanOrEqual(KOI.bottom + 1e-9);
    expect(fastest).toBeLessThan(0.75);
    expect(duckWater).toBeGreaterThan(DUCK.shallowest - 0.02);
  });

  it('keep a few koi by the bridge and in the plunge pool, facing into the current', () => {
    const school = makeSchool(32, 0, 3);
    const keepers = school.fish.filter((f) => f.haunt);
    expect(keepers.length).toBeGreaterThanOrEqual(4);
    for (let step = 0; step < 200 * SCHOOL_RATE; step++) stepSchool(school);
    for (const f of keepers) {
      expect(Math.hypot(f.u - f.haunt!.u, f.v - f.haunt!.v)).toBeLessThan(3);
    }
    // In the plunge pool or within a few metres of the bridge.
    for (const spot of KOI_HAUNTS) expect(Math.abs(spot.v - PARK.bridge.v)).toBeLessThan(8);
  });

  it('come in loose groups and lengths of 30 to 70 cm', () => {
    const school = makeSchool(32, 3, 3);
    const groups = new Set(school.fish.filter((f) => f.kind === 'koi' && f.group >= 0).map((f) => f.group));
    expect(groups.size).toBeGreaterThanOrEqual(3);
    for (const f of school.fish.filter((x) => x.kind === 'koi')) {
      expect(f.size).toBeGreaterThanOrEqual(KOI.shortest);
      expect(f.size).toBeLessThanOrEqual(KOI.longest);
    }
  });

  it('read the pond the same as the plan does', () => {
    const field = pondField();
    for (const [u, v] of [[-6, 84], [4, 118], [1.5, 105.4], [30, 70], [-40, 80]]) {
      const plan = insideWater(u, v) > 0 ? PARK.waterH - terrainAt(u, v) : 0;
      expect(Math.max(0, depthAt(field, u, v))).toBeCloseTo(plan, 1);
    }
  });
});

describe('insects', () => {
  it('keep butterflies 0.5 to 2 m over the planting strip and the edge of the lawn', () => {
    const field = skyField();
    const ground = (u: number, v: number) => {
      const i = (u - field.u0) / field.step;
      const j = (v - field.v0) / field.step;
      const i0 = Math.floor(i);
      const j0 = Math.floor(j);
      const k = j0 * field.nu + i0;
      const a = field.ground[k] + (field.ground[k + 1] - field.ground[k]) * (i - i0);
      const b = field.ground[k + field.nu] + (field.ground[k + field.nu + 1] - field.ground[k + field.nu]) * (i - i0);
      return a + (b - a) * (j - j0);
    };
    const pose = newBugPose();
    let lowest = Infinity;
    let highest = -Infinity;
    let nearest = Infinity;
    let furthest = -Infinity;
    let inside = Infinity;
    for (const b of makeButterflies(36)) {
      for (let t = 0; t < 600; t += 0.37) {
        butterflyAt(b, t, ground, pose);
        const up = pose.h - terrainAt(pose.u, pose.v);
        lowest = Math.min(lowest, up);
        highest = Math.max(highest, up);
        nearest = Math.min(nearest, pose.v);
        furthest = Math.max(furthest, pose.v);
        inside = Math.min(inside, insideOutline(pose.u, pose.v));
      }
    }
    expect(lowest).toBeGreaterThan(BUTTERFLY.low - 0.05);
    expect(highest).toBeLessThan(BUTTERFLY.high + 0.05);
    expect(nearest).toBeGreaterThan(PARK.promenade.v1);
    expect(furthest).toBeLessThan(21);
    expect(inside).toBeGreaterThan(5);
  });

  it('keep dragonflies over the water by the shore, hovering 0.3 to 1.2 m up and darting at 6 m/s or more', () => {
    const shore = pondShore();
    const pose = newBugPose();
    const b = PARK.bridge;
    let fastest = 0;
    let inmost = -Infinity;
    let outmost = Infinity;
    let lowest = Infinity;
    let highest = -Infinity;
    let onBridge = 0;
    for (const d of makeDragonflies(12)) {
      let lastU = 0;
      let lastV = 0;
      for (let t = 0; t < 300; t += 0.05) {
        dragonflyAt(d, t, pose, shore);
        const wet = insideWater(pose.u, pose.v);
        inmost = Math.max(inmost, wet);
        outmost = Math.min(outmost, wet);
        lowest = Math.min(lowest, pose.h - PARK.waterH);
        highest = Math.max(highest, pose.h - PARK.waterH);
        if (t > 0) fastest = Math.max(fastest, Math.hypot(pose.u - lastU, pose.v - lastV) / 0.05);
        lastU = pose.u;
        lastV = pose.v;
        if (pose.u > b.u0 - 2 && pose.u < b.u1 + 2 && Math.abs(pose.v - b.v) < b.halfWidth + 2) onBridge++;
      }
    }
    expect(outmost).toBeGreaterThan(0.4);
    expect(inmost).toBeLessThan(7);
    expect(lowest).toBeGreaterThan(DRAGONFLY.low - 0.05);
    expect(highest).toBeLessThan(DRAGONFLY.high + 0.05);
    // Clear of the bridge.
    expect(onBridge).toBe(0);
    expect(fastest).toBeGreaterThan(DRAGONFLY.dart);
    expect(fastest).toBeLessThan(20);
  });
});

describe('balloons', () => {
  it('drift 150 to 900 m over valley 0, 1.5 to 9 km down it, over its land', () => {
    const pose: BalloonPose = { u: 0, v: 0, h: 0, yaw: 0 };
    // Valley 0's land runs from 1,270 m spinward of its middle to 2,073 m beyond it either way.
    const middle = -1270;
    for (const b of BALLOONS.slice(0, VALLEY_BALLOONS)) {
      for (let t = 0; t < 4 * 3600; t += 30) {
        balloonAt(b, t, 1.6, 0.7, pose);
        expect(pose.h).toBeGreaterThanOrEqual(150);
        expect(pose.h).toBeLessThanOrEqual(900);
        expect(-pose.v).toBeGreaterThanOrEqual(1500);
        expect(-pose.v).toBeLessThanOrEqual(9000);
        expect(Math.abs(pose.u - middle)).toBeLessThan(STRIP_HALF_M - 200);
      }
    }
  });

  it('float one or two more within a kilometre and a half of the axis, over the other valleys', () => {
    const pose: BalloonPose = { u: 0, v: 0, h: 0, yaw: 0 };
    const high = BALLOONS.slice(VALLEY_BALLOONS);
    expect(high.length).toBeGreaterThanOrEqual(1);
    for (const b of high) {
      balloonAt(b, 1000, 1.6, 0.7, pose);
      expect(FLOOR_R - pose.h).toBeLessThan(1500);
      // Not over valley 0: more than a valley's width round the cylinder from it.
      expect(Math.abs(pose.u + 1270)).toBeGreaterThan(2 * STRIP_HALF_M);
    }
  });
});

describe('shapes', () => {
  const size = (geo: THREE.BufferGeometry, keep: (i: number) => boolean) => {
    const p = geo.getAttribute('position');
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) if (keep(i)) box.expandByPoint(v.fromBufferAttribute(p, i));
    return box.getSize(new THREE.Vector3());
  };

  it('build a swallow 32 cm across and 19 cm long, a buzzard 1.2 m across', () => {
    const geo = birdGeometry();
    const kind = geo.getAttribute('aLifeWing');
    const swallow = size(geo, (i) => kind.getZ(i) === 0);
    const buzzard = size(geo, (i) => kind.getZ(i) === 1);
    expect(swallow.x).toBeCloseTo(SWALLOW.span, 2);
    expect(swallow.z).toBeGreaterThan(0.18);
    expect(swallow.z).toBeLessThan(0.23);
    expect(buzzard.x).toBeCloseTo(BUZZARD.span, 2);
    expect(buzzard.z).toBeCloseTo(BUZZARD.length, 1);
  });

  it('build a koi a unit long, a mallard 58 cm long, insects 5 cm and 7 cm, a balloon 18 m across', () => {
    expect(size(koiGeometry(), () => true).z).toBeCloseTo(1, 2);
    expect(size(duckGeometry(), () => true).z).toBeCloseTo(DUCK.length, 1);
    const bugs = insectGeometry();
    const kind = bugs.getAttribute('aLifeKind');
    expect(size(bugs, (i) => kind.getX(i) === 0).x).toBeCloseTo(BUTTERFLY.span, 2);
    expect(size(bugs, (i) => kind.getX(i) === 1).z).toBeCloseTo(DRAGONFLY.length, 2);
    const balloon = size(balloonGeometry(), () => true);
    expect(balloon.x).toBeGreaterThan(BALLOON.width);
    expect(balloon.x).toBeLessThan(BALLOON.width * 1.04);
    expect(balloon.y).toBeCloseTo(BALLOON.height + BALLOON.mouth, 1);
  });

  it('keep everything at the high setting under 60,000 triangles', () => {
    const tris = (geo: THREE.BufferGeometry) => (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
    const total = tris(birdGeometry()) * 22 + tris(koiGeometry()) * 32 + tris(duckGeometry()) * 3 + tris(insectGeometry()) * 48 + tris(balloonGeometry()) * 7;
    expect(total).toBeLessThan(60000);
  });
});
