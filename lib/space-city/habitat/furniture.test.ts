import { describe, expect, it } from 'vitest';
import {
  CANOPY,
  PAVILION,
  RIM_INSET,
  STEPS,
  furnitureBlockers,
  glassLine,
  pavilionColumns,
  promenadeFurnishings,
  rockPathSteps,
  treadTop,
  wallLine
} from './furniture-plan';
import { PARK, PATHS, boundaryBlockers, groundAt, inStream, insideOutline } from './park';
import type { Blocker } from './walker';

/** How far (u, v) is from the segment a to b (m). */
function toSegment(u: number, v: number, u0: number, v0: number, u1: number, v1: number) {
  const su = u1 - u0;
  const sv = v1 - v0;
  const t = Math.max(0, Math.min(1, ((u - u0) * su + (v - v0) * sv) / (su * su + sv * sv || 1)));
  return Math.hypot(u - (u0 + su * t), v - (v0 + sv * t));
}

/** A blocker's reach in plan, as a box along the park's axes (everything on the promenade is square to it). */
function extent(b: Blocker) {
  if (b.kind === 'post') return { u0: b.u - b.r, u1: b.u + b.r, v0: b.v - b.r, v1: b.v + b.r };
  if (b.kind === 'wall') return { u0: Math.min(b.u0, b.u1) - b.r, u1: Math.max(b.u0, b.u1) + b.r, v0: Math.min(b.v0, b.v1) - b.r, v1: Math.max(b.v0, b.v1) + b.r };
  const c = Math.abs(Math.cos(b.yaw));
  const s = Math.abs(Math.sin(b.yaw));
  const hu = b.halfU * c + b.halfV * s;
  const hv = b.halfU * s + b.halfV * c;
  return { u0: b.u - hu, u1: b.u + hu, v0: b.v - hv, v1: b.v + hv };
}

const onPromenade = (b: Blocker) => (b.kind === 'wall' ? Math.max(b.v0, b.v1) : b.v) <= PARK.promenade.v1 + 0.5;

describe('what is built round the park’s rim', () => {
  it('runs the glass rail half a metre inside the hilltop’s edge, in panes no wider than 1.5 m', () => {
    const line = glassLine();
    for (const p of line) {
      expect(insideOutline(p.u, p.v)).toBeCloseTo(RIM_INSET, 2);
      expect(p.v).toBeLessThanOrEqual(PARK.promenade.v1);
      expect(p.h).toBe(PARK.plateauH);
    }
    for (let i = 0; i + 1 < line.length; i++) expect(Math.hypot(line[i + 1].u - line[i].u, line[i + 1].v - line[i].v)).toBeLessThan(1.5);
  });

  it('closes the hilltop with the rail and the parapet together, end to end', () => {
    const glass = glassLine();
    const wall = wallLine();
    expect(Math.hypot(glass[glass.length - 1].u - wall[0].u, glass[glass.length - 1].v - wall[0].v)).toBeLessThan(1e-9);
    expect(Math.hypot(wall[wall.length - 1].u - glass[0].u, wall[wall.length - 1].v - glass[0].v)).toBeLessThan(1e-9);
    for (const p of wall) expect(insideOutline(p.u, p.v)).toBeCloseTo(RIM_INSET, 2);
  });

  it('stands the rail and the parapet where the park’s own fences stop the walker', () => {
    const fences = boundaryBlockers().filter((b): b is Extract<Blocker, { kind: 'wall' }> => b.kind === 'wall');
    for (const p of [...glassLine(), ...wallLine()]) {
      const near = Math.min(...fences.map((f) => toSegment(p.u, p.v, f.u0, f.v0, f.u1, f.v1)));
      expect(near).toBeLessThan(0.07);
    }
  });
});

describe('the promenade’s furnishings', () => {
  const blockers = furnitureBlockers().filter(onPromenade);

  it('leave the promenade’s main walk, 10 m wide, clear from end to end', () => {
    for (const b of blockers) {
      const e = extent(b);
      const inWalk = e.v1 > -5.5 && e.v0 < 4.4;
      expect(inWalk, `${b.kind} at ${JSON.stringify(e)}`).toBe(false);
    }
  });

  it('keep 2.2 m clear either side of the axis walk’s line, from the rail to the lawn', () => {
    const f = promenadeFurnishings();
    const all = [...f.benches, ...f.lamps, ...f.planters, ...f.bins, ...f.steles, ...f.telescopes];
    for (const s of all) expect(Math.abs(s.u)).toBeGreaterThanOrEqual(2.2);
    for (const b of f.bollards) if (b.v < PARK.stripV) expect(Math.abs(b.u)).toBeGreaterThanOrEqual(2.2);
  });

  it('never stand one in another, nor on a rib’s plinth', () => {
    const boxes = blockers.filter((b) => b.kind !== 'wall').map(extent);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.u0 < b.u1 && b.u0 < a.u1 && a.v0 < b.v1 && b.v0 < a.v1;
        expect(overlap, `${JSON.stringify(a)} and ${JSON.stringify(b)}`).toBe(false);
      }
    }
  });

  it('springs a canopy rib every 6 m, and leaves the middle of the promenade open to the sky', () => {
    for (const ribs of CANOPY.ribs) {
      for (let i = 0; i + 1 < ribs.length; i++) expect(ribs[i + 1] - ribs[i]).toBe(CANOPY.bay);
      for (const u of ribs) expect(Math.abs(u)).toBeGreaterThan(30);
    }
  });
});

describe('the steps of the rock path', () => {
  const { treads } = rockPathSteps();

  it('lay every tread within 7 cm of the ground the walker’s feet follow', () => {
    expect(treads.length).toBeGreaterThan(100);
    for (const t of treads) {
      const [a, b, c, d] = t.corners;
      for (let i = 0; i <= 4; i++) {
        for (let j = 0; j <= 4; j++) {
          const along = i / 4;
          const across = j / 4;
          const u = a[0] + (b[0] - a[0]) * across + ((d[0] + (c[0] - d[0]) * across) - (a[0] + (b[0] - a[0]) * across)) * along;
          const v = a[1] + (b[1] - a[1]) * across + ((d[1] + (c[1] - d[1]) * across) - (a[1] + (b[1] - a[1]) * across)) * along;
          expect(Math.abs(treadTop(t, along, across) - groundAt(u, v))).toBeLessThanOrEqual(0.07);
        }
      }
    }
  });

  it('carry the path over the stream on one slab', () => {
    const slab = treads.filter((t) => t.overStream);
    expect(slab.length).toBeGreaterThan(0);
    const wet = slab.some((t) => {
      const [a, , c] = t.corners;
      return inStream((a[0] + c[0]) / 2, (a[1] + c[1]) / 2) >= 0;
    });
    expect(wet).toBe(true);
  });

  it('never ask more than a stair’s rise of one tread over the next', () => {
    let touching = 0;
    for (let i = 0; i + 1 < treads.length; i++) {
      // Where the rock is left bare for a pace (the stream's banks) two treads do not meet.
      if (Math.abs(treads[i + 1].s - (treads[i].s + treads[i].going)) > 1e-6) continue;
      touching++;
      const rise = Math.abs(treadTop(treads[i + 1], 0, 0.5) - treadTop(treads[i], 1, 0.5));
      expect(rise).toBeLessThan(0.36);
    }
    expect(touching).toBeGreaterThan(treads.length * 0.9);
  });

  it('keep its treads on the path’s 2.2 m floor', () => {
    const path = PATHS.find((p) => p.name === 'rock path');
    expect(path).toBeDefined();
    expect(STEPS.width).toBeLessThan(path!.width);
  });
});

describe('the pavilion', () => {
  it('lets the rock path in and out through the middle of a bay of its columns', () => {
    const pv = PARK.pavilion;
    const path = PATHS.find((p) => p.name === 'rock path')!;
    const k = path.points.findIndex((p) => p.u === pv.u && p.v === pv.v);
    const columns = pavilionColumns().map((c) => c.bearing);
    for (const p of [path.points[k - 1], path.points[k + 1]]) {
      const bearing = Math.atan2(p.v - pv.v, p.u - pv.u);
      const nearest = Math.min(...columns.map((c) => Math.abs(Math.atan2(Math.sin(c - bearing), Math.cos(c - bearing)))));
      expect(nearest).toBeGreaterThan(((360 / PAVILION.columns / 2) * Math.PI) / 180 - 0.05);
    }
  });
});
