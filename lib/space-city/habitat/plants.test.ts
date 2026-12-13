import { describe, expect, it } from 'vitest';
import { PARK, PATHS, insideOutline, insideWater, pathAt, rockAt, terrainAt } from './park';
import { lawnEdge } from './plants-grass';
import { HEDGE, RULES, hedgeRuns, inVista, plantBlockers, plantTrees, slopeAt, trunkRadius, whyNot, type TreeKind } from './plants-place';
import { growTree } from './plants-tree';
import { LOW, mayGrow, plantLow } from './plants-under';

const trees = plantTrees();
const onHill = trees.filter((t) => !t.bank);
const low = plantLow();

describe('the trees', () => {
  it('number between 140 and 230, of all four kinds', () => {
    expect(trees.length).toBeGreaterThanOrEqual(140);
    expect(trees.length).toBeLessThanOrEqual(230);
    for (const kind of ['shade', 'light', 'cherry', 'pine'] as TreeKind[]) expect(trees.filter((t) => t.kind === kind).length).toBeGreaterThan(10);
  });

  it('stand at their kinds’ real heights', () => {
    const range: Record<TreeKind, [number, number]> = { shade: [14, 18], light: [9, 12], cherry: [5, 7], pine: [6, 10] };
    for (const t of onHill) {
      expect(t.height).toBeGreaterThanOrEqual(range[t.kind][0]);
      expect(t.height).toBeLessThanOrEqual(range[t.kind][1]);
    }
  });

  it('stand on the ground', () => {
    for (const t of trees) expect(Math.abs(t.h - terrainAt(t.u, t.v))).toBeLessThan(1e-9);
  });

  it('stand at least 3 m inside the hilltop’s edge, but for the bank’s, which stand below the rim', () => {
    for (const t of onHill) expect(insideOutline(t.u, t.v)).toBeGreaterThan(RULES.edgeClear);
    for (const t of trees.filter((s) => s.bank)) {
      expect(insideOutline(t.u, t.v)).toBeLessThan(-1.5);
      expect(t.h + t.height).toBeLessThan(PARK.plateauH + 1);
    }
  });

  it('keep 1.6 m from every path’s edge', () => {
    for (const t of onHill) expect(pathAt(t.u, t.v, RULES.pathClear)).toBeNull();
  });

  it('keep out of the water and 1.5 m back from its edge', () => {
    for (const t of trees) expect(insideWater(t.u, t.v)).toBeLessThan(-RULES.shoreClear);
  });

  it('stand on rock only if they are pines, and then on ledges flatter than 30 degrees', () => {
    for (const t of onHill.filter((s) => rockAt(s.u, s.v) > RULES.rockDepth)) {
      expect(t.kind).toBe('pine');
      expect(slopeAt(t.u, t.v)).toBeLessThan(Math.tan(Math.PI / 6));
    }
  });

  it('keep 7 m from the pavilion’s middle and out from under the bridge', () => {
    const b = PARK.bridge;
    for (const t of trees) {
      expect(Math.hypot(t.u - PARK.pavilion.u, t.v - PARK.pavilion.v)).toBeGreaterThan(7);
      expect(t.u > b.u0 - 1.5 && t.u < b.u1 + 1.5 && Math.abs(t.v - b.v) < b.halfWidth + 1.5).toBe(false);
    }
  });

  it('leave the promenade and the view up the axis walk open (the bank’s stand below the rim, their tops under the rail)', () => {
    for (const t of onHill) {
      expect(t.v).toBeGreaterThan(PARK.promenade.v1);
      expect(inVista(t.u, t.v)).toBe(false);
    }
  });

  it('keep the room their crowns need from one another', () => {
    for (let i = 0; i < onHill.length; i++) {
      for (let j = i + 1; j < onHill.length; j++) {
        expect(Math.hypot(onHill[i].u - onHill[j].u, onHill[i].v - onHill[j].v)).toBeGreaterThan(3);
      }
    }
  });

  it('are grown to their kinds’ proportions, each version lighter than the one before', () => {
    for (const [kind, top, crown] of [['shade', [14.5, 18], [6, 12]], ['light', [9, 12.5], [1.5, 4]], ['cherry', [5, 7.5], [4, 8]], ['pine', [6, 10.5], [3, 6.5]]] as const) {
      const m = growTree(kind, 0);
      expect(m.height).toBeGreaterThan(top[0]);
      expect(m.height).toBeLessThan(top[1]);
      expect(m.crownR).toBeGreaterThan(crown[0]);
      expect(m.crownR).toBeLessThan(crown[1]);
      for (let i = 1; i < m.lods.length; i++) expect(m.lods[i].triangles).toBeLessThan(m.lods[i - 1].triangles);
    }
  });
});

describe('the rules of place', () => {
  it('turn a tree away from a path, the water, the rock face and the promenade', () => {
    expect(whyNot('tree', 0, 20)).not.toBeNull();
    expect(whyNot('tree', PARK.pond.u, PARK.pond.v)).not.toBeNull();
    expect(whyNot('tree', 14, 150)).not.toBeNull();
    expect(whyNot('tree', 40, 0)).not.toBeNull();
    expect(whyNot('tree', -40, 30)).toBeNull();
  });

  it('let reeds grow only at the water’s margin', () => {
    expect(whyNot('reed', -40, 30)).not.toBeNull();
    expect(whyNot('reed', PARK.pond.u, PARK.pond.v)).not.toBeNull();
  });
});

describe('the hedge and the blockers', () => {
  it('leaves every walk that crosses its line open', () => {
    for (const r of hedgeRuns()) {
      for (let u = r.u0; u <= r.u1; u += 0.25) expect(pathAt(u, HEDGE.v, 0.5)).toBeNull();
    }
  });

  it('stands in the planting strip, below a metre', () => {
    for (const r of hedgeRuns()) {
      expect(r.v - r.width / 2).toBeGreaterThan(PARK.promenade.v1);
      expect(r.v + r.width / 2).toBeLessThan(PARK.stripV);
      expect(r.height).toBeLessThan(1);
    }
  });

  it('are a post per trunk on the hilltop at its own radius, and a box per run of hedge', () => {
    const blockers = plantBlockers();
    const posts = blockers.filter((b) => b.kind === 'post');
    expect(posts.length).toBe(onHill.length);
    onHill.forEach((t, i) => {
      const p = posts[i];
      expect(p.kind === 'post' && p.u === t.u && p.v === t.v && p.r === trunkRadius(t.kind, t.height, t.variant)).toBe(true);
    });
    expect(blockers.filter((b) => b.kind === 'box').length).toBe(hedgeRuns().length);
    for (const p of posts) expect(p.kind === 'post' && p.r > 0.08 && p.r < 0.6).toBe(true);
  });
});

describe('the low planting', () => {
  it('keeps its rules of place', () => {
    for (const s of low) expect(mayGrow(s.kind, s.u, s.v)).toBe(true);
  });

  it('grows to its kinds’ real heights, on the ground', () => {
    for (const s of low) {
      const [least, range] = LOW[s.kind].tall;
      expect(s.tall).toBeGreaterThanOrEqual(least);
      expect(s.tall).toBeLessThanOrEqual(least + range);
      expect(Math.abs(s.h - terrainAt(s.u, s.v))).toBeLessThan(1e-9);
    }
  });

  it('keeps off the paths and out of the view up the axis walk if over a metre', () => {
    for (const s of low.filter((x) => x.kind !== 'reed' && x.kind !== 'iris')) expect(pathAt(s.u, s.v, 0.25)).toBeNull();
    for (const s of low.filter((x) => x.tall > 1)) expect(inVista(s.u, s.v)).toBe(false);
  });

  it('stands reeds in the shallows and irises at the edge', () => {
    for (const s of low.filter((x) => x.kind === 'reed')) expect(insideWater(s.u, s.v)).toBeGreaterThan(0.2);
    for (const s of low.filter((x) => x.kind === 'iris')) expect(Math.abs(insideWater(s.u, s.v))).toBeLessThan(0.85);
  });

  it('plants every kind, the planting strip most', () => {
    for (const kind of Object.keys(LOW)) expect(low.some((s) => s.kind === kind)).toBe(true);
    const strip = low.filter((s) => s.v > PARK.promenade.v1 && s.v < PARK.stripV && insideOutline(s.u, s.v) > 0);
    expect(strip.length).toBeGreaterThan(400);
    for (const s of strip) expect(s.tall).toBeLessThan(1);
  });
});

describe('the lawn’s edge for the grass', () => {
  it('is inside the lawn in the open and off it on paths, in water, in the planting strip and on rock', () => {
    expect(lawnEdge(-40, 40)).toBeGreaterThan(1);
    expect(lawnEdge(0, 20)).toBeLessThan(0);
    expect(lawnEdge(PARK.pond.u, PARK.pond.v)).toBeLessThan(0);
    expect(lawnEdge(30, 9)).toBeLessThan(0);
    expect(lawnEdge(14, 156)).toBeLessThan(0);
    expect(lawnEdge(PATHS[0].points[1].u, PATHS[0].points[1].v)).toBeLessThan(0);
  });
});
