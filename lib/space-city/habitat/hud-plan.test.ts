import { describe, expect, it } from 'vitest';
import { PLAN, PLAN_COLOURS, makePlanRaster, planColour, planXY, scaleBar } from './hud-plan';
import { PARK, PATHS, insideOutline, surfaceAt, type Surface } from './park';

const at = (u: number, v: number) => {
  const px = [0, 0, 0, 0];
  planColour(u, v, px);
  return px;
};
const solid = (c: readonly number[]) => [...c, 255];

/** Which of the map's colours a pixel is nearest to. */
function nearest(px: number[]) {
  let best = '';
  let bestD = Infinity;
  for (const [name, c] of Object.entries(PLAN_COLOURS)) {
    const d = (px[0] - c[0]) ** 2 + (px[1] - c[1]) ** 2 + (px[2] - c[2]) ** 2;
    if (d < bestD) [best, bestD] = [name, d];
  }
  return best;
}

describe('the plan on the visitor’s map', () => {
  it('covers the whole hilltop and 5 m beyond, a metre to the cell', () => {
    expect(PLAN).toMatchObject({ cellM: 1, u0: -140, v0: -14, cols: 280, rows: 240 });
    for (let u = -150; u <= 150; u += 2) {
      for (let v = -30; v <= 240; v += 2) {
        if (insideOutline(u, v) < 0) continue;
        const [x, y] = planXY(u, v);
        expect(x).toBeGreaterThanOrEqual(5);
        expect(x).toBeLessThanOrEqual(PLAN.cols - 5);
        expect(y).toBeGreaterThanOrEqual(5);
        expect(y).toBeLessThanOrEqual(PLAN.rows - 5);
      }
    }
  });

  it('has down-valley at the top and spinward to the right', () => {
    const [x0, y0] = planXY(PARK.spawn.u, PARK.spawn.v);
    expect(planXY(PARK.spawn.u, PARK.spawn.v - 5)[1]).toBeLessThan(y0);
    expect(planXY(PARK.spawn.u + 5, PARK.spawn.v)[0]).toBeGreaterThan(x0);
    // The promenade runs along the top of the picture, the rock is in its lower half.
    expect(y0).toBeLessThan(20);
    expect(planXY(PARK.massif.u, PARK.massif.v)[1]).toBeGreaterThan(PLAN.rows / 2);
  });

  it('paints stone, lawn, rock and water in their own colours', () => {
    expect(at(PARK.spawn.u, PARK.spawn.v)).toEqual(solid(PLAN_COLOURS.paving));
    expect(at(30, 9.5)).toEqual(solid(PLAN_COLOURS.planting));
    expect(at(-90, 150)).toEqual(solid(PLAN_COLOURS.lawn));
    expect(at(24, 160)).toEqual(solid(PLAN_COLOURS.rock));
    expect(at(PARK.pond.u, PARK.pond.v)).toEqual(solid(PLAN_COLOURS.deep));
    expect(at(PARK.pavilion.u, PARK.pavilion.v)).toEqual(solid(PLAN_COLOURS.paving));
  });

  it('draws the paths in the stuff they are made of, and the bridge over the water', () => {
    const made = { paved: PLAN_COLOURS.paving, gravel: PLAN_COLOURS.gravel, steps: PLAN_COLOURS.steps };
    for (const path of PATHS) {
      const a = path.points[1];
      const b = path.points[2];
      expect(at((a.u + b.u) / 2, (a.v + b.v) / 2), path.name).toEqual(solid(made[path.kind]));
    }
    const br = PARK.bridge;
    expect(at((br.u0 + br.u1) / 2, br.v)).toEqual(solid(PLAN_COLOURS.deck));
    expect(nearest(at((br.u0 + br.u1) / 2, br.v - br.halfWidth - 2))).toMatch(/shallows|deep/);
  });

  it('is clear beyond the bank, and fades towards it', () => {
    expect(at(0, -40)).toEqual([0, 0, 0, 0]);
    expect(at(200, 100)).toEqual([0, 0, 0, 0]);
    const near = at(0, PARK.outline.v - PARK.outline.halfV - 1)[3];
    const far = at(0, PARK.outline.v - PARK.outline.halfV - 4)[3];
    expect(near).toBeGreaterThan(far);
    expect(near).toBeLessThan(255);
    expect(far).toBeGreaterThan(0);
  });

  it('agrees with the plan about what the ground is, all over the hilltop', () => {
    const shown: Record<Surface, string[]> = {
      paving: ['paving', 'deck', 'rail'],
      planting: ['planting'],
      lawn: ['lawn'],
      gravel: ['gravel'],
      steps: ['steps'],
      rock: ['rock'],
      // Water is the pond, the stream, the white of the fall, or under the bridge's deck.
      water: ['shallows', 'deep', 'stream', 'fall', 'deck'],
      bank: ['bank']
    };
    let checked = 0;
    let agreed = 0;
    for (let u = -132; u <= 132; u += 2.3) {
      for (let v = -6; v <= 218; v += 2.3) {
        if (insideOutline(u, v) < 1.5) continue;
        checked++;
        if (shown[surfaceAt(u, v)].includes(nearest(at(u, v)))) agreed++;
      }
    }
    expect(checked).toBeGreaterThan(9000);
    // What is left is cells on an edge, which take a share of each side, and the terrace the rock path crosses.
    expect(agreed / checked).toBeGreaterThan(0.97);
  });

  it('lights the rock from down the valley: faces towards the Sun bright, their backs dark', () => {
    const lit = [0, 0, 0, 0];
    const dark = [0, 0, 0, 0];
    planColour(24, 160, lit, 0, { gu: 0, gv: 1.2, contour: false });
    planColour(24, 160, dark, 0, { gu: 0, gv: -1.2, contour: false });
    expect(lit[0]).toBeGreaterThan(PLAN_COLOURS.rock[0] + 20);
    expect(dark[0]).toBeLessThan(PLAN_COLOURS.rock[0] - 40);
  });

  it('makes the whole picture in slices, the same as in one go', () => {
    const whole = makePlanRaster();
    expect(whole.work(Infinity)).toBe(true);
    // A clock that says a millisecond has gone by every time it is asked: every slice is one row.
    let t = 0;
    const sliced = makePlanRaster(() => t++);
    let slices = 0;
    while (!sliced.work(0.5)) slices++;
    expect(slices).toBe(PLAN.rows * 2 + 1);
    expect(sliced.done).toBe(true);
    expect(Buffer.from(sliced.data.buffer).equals(Buffer.from(whole.data.buffer))).toBe(true);

    // The hilltop is solid; what is clear is beyond the bank.
    let solidCells = 0;
    for (let i = 3; i < whole.data.length; i += 4) if (whole.data[i] === 255) solidCells++;
    const { halfU, halfV, corner } = PARK.outline;
    const area = 4 * halfU * halfV - (4 - Math.PI) * corner * corner;
    expect(solidCells / area).toBeGreaterThan(0.97);
    expect(solidCells / area).toBeLessThan(1.01);
    expect(whole.data[3]).toBe(0);
  });

  it('picks a round length for the scale bar', () => {
    expect(scaleBar(0.7, 48).metres).toBe(50);
    expect(scaleBar(0.7, 48).px).toBeCloseTo(35, 9);
    expect(scaleBar(0.37, 48).metres).toBe(100);
    expect(scaleBar(2, 48)).toEqual({ metres: 20, px: 40 });
    expect(scaleBar(8, 48).metres).toBe(5);
  });
});
