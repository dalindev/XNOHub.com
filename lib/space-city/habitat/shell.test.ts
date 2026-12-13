import { describe, expect, it } from 'vitest';
import { CAP, capFoot, capHeight, capPoint } from './far-caps';
import { GIRDER, RIB, SILL, frameGeometry } from './far-glass';
import { NEAR, STAND, readHouses, readTrees, treeStands, type HouseRecord, type TreeRecord } from './far-paint';
import { FOOT_PLAZA, HILL, LONG_N, MALL, TOWERS, TOWER_SQUARE, VALLEY, hillDistance, planTables, riverAt, riverDistance, through, valleyPlan } from './far-plan';
import { FACADE, houseLook, roofTint, standingTrees } from './far-town';
import { ANCHOR_ANGLE, FLOOR_R, HALF_LENGTH_M, PARK_ANCHOR, STRIP_HALF_M } from './frame';

describe('the end caps', () => {
  it('climb from the valley floor at their foot to the hub, never falling back', () => {
    expect(capHeight(0)).toBe(0);
    expect(capHeight(1)).toBe(1);
    let last = 0;
    for (let i = 1; i <= 2000; i++) {
      const h = capHeight(i / 2000);
      expect(h).toBeGreaterThanOrEqual(last - 1e-12);
      last = h;
    }
  });

  it('rise in terraces: a shelf is far gentler than the face above it', () => {
    const slope = (x: number) => (capHeight(x + 1e-4) - capHeight(x - 1e-4)) / 2e-4;
    for (let k = 0; k < CAP.terraces - 1; k++) {
      const shelf = slope((k + 0.3) / CAP.terraces);
      const face = slope((k + 0.81) / CAP.terraces);
      expect(face).toBeGreaterThan(3 * shelf);
    }
  });

  it('reach furthest into the cylinder in line with a valley and least in line with a window', () => {
    for (const valley of [0, 1, 2]) expect(capFoot((valley * 2 * Math.PI) / 3)).toBeCloseTo(CAP.footLand, 6);
    for (const window of [0, 1, 2]) expect(capFoot(Math.PI / 3 + (window * 2 * Math.PI) / 3)).toBeCloseTo(CAP.footWindow, 6);
  });

  it('stand 6 km behind the park and 18 km down the valley, from the hull to the hub', () => {
    const near = capPoint(1, 0, ANCHOR_ANGLE, 0);
    expect(near.x).toBeCloseTo(0, 6);
    expect(near.y).toBeCloseTo(0, 6);
    expect(near.z).toBeCloseTo(HALF_LENGTH_M - PARK_ANCHOR.zM, 6);
    expect(capPoint(-1, 0, 0, 0).z).toBeCloseTo(-HALF_LENGTH_M - PARK_ANCHOR.zM, 6);
    for (const phi of [0, 1, 2.5, 4]) {
      const foot = capPoint(1, 0, phi, 0);
      const hub = capPoint(-1, 0, phi, 1);
      expect(Math.hypot(foot.x, FLOOR_R - foot.y)).toBeCloseTo(FLOOR_R, 3);
      expect(Math.hypot(hub.x, FLOOR_R - hub.y)).toBeCloseTo(CAP.hubR, 3);
    }
  });
});

describe('the windows', () => {
  const geo = frameGeometry();
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');

  it('hold 49 ring ribs, 7 girders and 2 sills each, every piece three flat faces', () => {
    const ribs = (2 * HALF_LENGTH_M) / RIB.every - 1;
    const quads = 3 * (ribs * 32 * 3 + (GIRDER.bays - 1) * 3 + 2 * 3);
    expect(ribs).toBe(49);
    expect(pos.count).toBe(quads * 6);
  });

  it('turn every face of the structure towards its own normal', () => {
    let wrong = 0;
    for (let t = 0; t < pos.count; t += 3) {
      const e1 = [pos.getX(t + 1) - pos.getX(t), pos.getY(t + 1) - pos.getY(t), pos.getZ(t + 1) - pos.getZ(t)];
      const e2 = [pos.getX(t + 2) - pos.getX(t), pos.getY(t + 2) - pos.getY(t), pos.getZ(t + 2) - pos.getZ(t)];
      const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      if (c[0] * nrm.getX(t) + c[1] * nrm.getY(t) + c[2] * nrm.getZ(t) < 0) wrong++;
    }
    expect(wrong).toBe(0);
  });

  it('keep the structure between the glass and 34 m inside it, within the hull', () => {
    const deepest = Math.max(RIB.depth, GIRDER.depth, SILL.height);
    for (let i = 0; i < pos.count; i++) {
      const inside = FLOOR_R - Math.hypot(pos.getX(i), FLOOR_R - pos.getY(i));
      expect(inside).toBeGreaterThan(-0.01);
      expect(inside).toBeLessThan(deepest + 0.01);
      expect(Math.abs(pos.getZ(i) + PARK_ANCHOR.zM)).toBeLessThanOrEqual(HALF_LENGTH_M + 0.01);
    }
  });
});

describe('the valleys’ plan', () => {
  it('draws a smooth line through its points and holds it level past the ends', () => {
    const points = [[-100, 5], [0, 20], [80, -10]] as const;
    for (const [z, x] of points) expect(through(points, z)).toBeCloseTo(x, 9);
    expect(through(points, -500)).toBe(5);
    expect(through(points, 900)).toBe(-10);
  });

  it('keeps every river inside its valley, from cap to cap', () => {
    for (const strip of [0, 1, 2]) {
      for (let z = -HALF_LENGTH_M; z <= HALF_LENGTH_M; z += 50) {
        const river = riverAt(strip, z);
        expect(river.half).toBeGreaterThan(0);
        expect(Math.abs(river.x) + river.half).toBeLessThan(STRIP_HALF_M);
        expect(riverDistance(strip, river.x, z)).toBeCloseTo(-river.half, 6);
      }
    }
  });

  it('is the same every time it is drawn, and different in each valley', () => {
    expect(valleyPlan(1)).toBe(valleyPlan(1));
    expect(valleyPlan(1).towns.length).toBeGreaterThan(0);
    expect(valleyPlan(1).towns[0].x).not.toBe(valleyPlan(2).towns[0].x);
    expect(VALLEY.halfWidth).toBe(STRIP_HALF_M);
  });

  it('measures from the hilltop’s outline: negative on it, the distance off it outside', () => {
    expect(hillDistance(HILL.x, HILL.z)).toBeCloseTo(-Math.min(HILL.halfX, HILL.halfZ), 9);
    expect(hillDistance(HILL.x + HILL.halfX, HILL.z)).toBeCloseTo(0, 9);
    expect(hillDistance(HILL.x - HILL.halfX - 64, HILL.z)).toBeCloseTo(64, 9);
    expect(hillDistance(HILL.x, HILL.z + HILL.halfZ + 10)).toBeCloseTo(10, 9);
  });

  it('runs the mall from the tower square to a forecourt off the foot of the hill', () => {
    expect(MALL.z0).toBeGreaterThan(TOWER_SQUARE.z);
    expect(MALL.z0 - TOWER_SQUARE.z).toBeLessThan(TOWER_SQUARE.r + 10);
    expect(hillDistance(FOOT_PLAZA.x, FOOT_PLAZA.z) - FOOT_PLAZA.r).toBeGreaterThan(0);
    for (const t of TOWERS) expect(Math.hypot(t.x - TOWER_SQUARE.x, t.z - TOWER_SQUARE.z)).toBeLessThan(TOWER_SQUARE.r);
  });

  it('packs all three valleys’ tables for the painter', () => {
    const tables = planTables();
    expect(tables.long.length).toBe((LONG_N + 1) * 3 * 4);
    expect(tables.long.slice(0, 8)).toEqual(valleyPlan(0).long.slice(0, 8));
    expect(tables.long.slice((LONG_N + 1) * 8, (LONG_N + 1) * 8 + 8)).toEqual(valleyPlan(2).long.slice(0, 8));
  });
});

describe('the painter’s tables', () => {
  it('give each house once, however many texels it covers, and skip empty ones', () => {
    const centre = new Uint8Array([1, 2, 3, 4, 1, 2, 3, 4, 9, 9, 9, 9]);
    const size = new Uint8Array([40, 48, 36, 32, 40, 48, 36, 32, 0, 0, 0, 0]);
    const look = new Uint8Array([2, 1, 51, 255, 2, 1, 51, 255, 0, 0, 0, 0]);
    const houses = readHouses(centre, size, look);
    expect(houses).toHaveLength(1);
    const h = houses[0];
    expect(h.x).toBeCloseTo(NEAR.x0 + (1 * 256 + 2) / 16, 9);
    expect(h.z).toBeCloseTo(NEAR.z0 + (3 * 256 + 4) / 16, 9);
    expect([h.halfX, h.halfZ, h.eave, h.rise, h.roof, h.town]).toEqual([5, 6, 9, 2, 2, 1]);
    expect(h.seed).toBeCloseTo(0.2, 9);
  });

  it('give a tree for every cell coded 16 or more, with its size and green', () => {
    const cells = new Uint8Array([0, 0, 0, 0, 16 * 3 + 7, 255, 0, 255]);
    const trees = readTrees(cells, 2, 10, 20);
    expect(trees).toHaveLength(1);
    const t = trees[0];
    expect(t.radius).toBeCloseTo(1.5 + 3 * 0.32, 9);
    expect(t.height).toBeCloseTo(32, 9);
    expect(t.hue).toBe(7);
    expect(t.x).toBeCloseTo(-STRIP_HALF_M + (11 - 0.25) * 7, 9);
    expect(t.z).toBeCloseTo(-HALF_LENGTH_M + (20 + 1.5 - 0.25) * 7, 9);
  });

  it('stand every tree near the hill as a crown, every second one further out, none beyond', () => {
    expect(treeStands(HILL.x + STAND.all - 1, HILL.z, 3)).toBe(true);
    expect(treeStands(HILL.x + STAND.all + 1, HILL.z, 4)).toBe(true);
    expect(treeStands(HILL.x + STAND.all + 1, HILL.z, 5)).toBe(false);
    expect(treeStands(HILL.x, HILL.z - STAND.some - 1, 4)).toBe(false);
  });
});

describe('the town at the foot of the hill', () => {
  const house = (o: Partial<HouseRecord>): HouseRecord => ({ x: 0, z: 0, halfX: 5, halfZ: 6, eave: 6, rise: 2, roof: 2, town: 0, seed: 0.4, ...o });

  it('dresses a house by its kind: terraces under pitched roofs, sheds and flats under flat ones', () => {
    expect(houseLook(house({})).facade).toBe(FACADE.terrace);
    const shed = houseLook(house({ roof: 1, eave: 9, halfX: 12, halfZ: 20 }));
    expect(shed.facade).toBe(FACADE.shed);
    expect(shed.bay).toBe(6);
    const flats = houseLook(house({ roof: 1, eave: 22 }));
    expect(flats.facade).toBe(FACADE.punched);
    expect(flats.storey).toBeCloseTo(3.2, 9);
  });

  it('colours roofs and walls from the seed alone, within real albedos', () => {
    for (let i = 0; i < 200; i++) {
      const seed = i / 200;
      expect(roofTint(seed, true)).toEqual(roofTint(seed, true));
      const look = houseLook(house({ seed, roof: i % 2 ? 1 : 3 }));
      for (const c of [...look.wall, ...look.roof]) {
        expect(c).toBeGreaterThan(0.05);
        expect(c).toBeLessThan(0.8);
      }
    }
  });

  it('stands a third of the crowns at low quality and all of them at high', () => {
    const trees: TreeRecord[] = [];
    for (let i = 0; i < 3000; i++) trees.push({ x: HILL.x + (i % 60) * 5, z: HILL.z + 200 + Math.floor(i / 60) * 5, radius: 3, height: 10, hue: i % 16 });
    expect(standingTrees(trees, 'high')).toHaveLength(3000);
    const low = standingTrees(trees, 'low').length / 3000;
    expect(low).toBeGreaterThan(0.3);
    expect(low).toBeLessThan(0.38);
  });
});
