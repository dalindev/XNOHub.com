import { describe, expect, it } from 'vitest';
import { LANDMARKS, PLACE, placeAt } from './hud-place';
import { PARK, PATHS, inStream, insideWater, surfaceAt } from './park';

describe('the names of places in the park', () => {
  it('puts the arriving visitor on the promenade', () => {
    expect(placeAt(PARK.spawn.u, PARK.spawn.v)).toBe('Promenade');
    expect(placeAt(-110, -8)).toBe('Promenade');
    expect(placeAt(110, 5.9)).toBe('Promenade');
  });

  it('names the strip of planting behind the promenade, and the walks that cross it', () => {
    expect(placeAt(30, 9)).toBe('Planting strip');
    expect(placeAt(0, 9)).toBe('Axis walk');
    expect(placeAt(92, 9)).toBe('East walk');
    expect(placeAt(-96, 9)).toBe('West walk');
  });

  it('names each path along its whole length by the plan’s own name for it', () => {
    for (const path of PATHS) {
      const title = path.name.charAt(0).toUpperCase() + path.name.slice(1);
      let onIt = 0;
      let legs = 0;
      for (let i = 0; i + 1 < path.points.length; i++) {
        const a = path.points[i];
        const b = path.points[i + 1];
        const name = placeAt((a.u + b.u) / 2, (a.v + b.v) / 2);
        // A path may run over the bridge or across the pavilion's terrace; otherwise it is itself.
        expect([title, 'Slab bridge', 'Pavilion terrace'], `${path.name}, leg ${i}`).toContain(name);
        legs++;
        if (name === title) onIt++;
      }
      expect(onIt / legs, path.name).toBeGreaterThan(0.6);
    }
  });

  it('knows the slab bridge from the water under it', () => {
    const b = PARK.bridge;
    const mid = (b.u0 + b.u1) / 2;
    expect(insideWater(mid, b.v)).toBeGreaterThan(0);
    expect(placeAt(mid, b.v)).toBe('Slab bridge');
    expect(placeAt(mid, b.v + b.halfWidth - 0.05)).toBe('Slab bridge');
    expect(placeAt(mid, b.v - b.halfWidth - 1)).toBe('Pond');
  });

  it('names the pavilion’s terrace, the pond, the plunge pool and the stream', () => {
    const { pavilion, pond, plunge } = PARK;
    expect(placeAt(pavilion.u, pavilion.v)).toBe('Pavilion terrace');
    expect(placeAt(pavilion.u + pavilion.r - 0.2, pavilion.v)).toBe('Pavilion terrace');
    expect(placeAt(pond.u, pond.v)).toBe('Pond');
    expect(placeAt(plunge.u, plunge.v + 4)).toBe('Plunge pool');
    // A point in the stream's channel two metres above the lip of the fall.
    expect(inStream(5.6, 129.6)).toBeGreaterThanOrEqual(0);
    expect(placeAt(5.6, 129.6)).toBe('Stream');
  });

  it('tells the rock from the lawn, and the pond’s bank from the rest of the lawn', () => {
    expect(placeAt(24, 160)).toBe('Rock massif');
    expect(placeAt(-90, 150)).toBe('Lawn');
    expect(placeAt(60, 30)).toBe('Lawn');
    // Out of the pond towards the promenade, two metres past the water's edge.
    let v = PARK.pond.v;
    while (insideWater(PARK.pond.u, v) > -2) v -= 0.25;
    expect(placeAt(PARK.pond.u, v)).toBe('Pond bank');
  });

  it('agrees with the plan about what is underfoot', () => {
    const expected: Record<string, string[]> = {
      Promenade: ['paving'],
      'Planting strip': ['planting'],
      Lawn: ['lawn'],
      'Pond bank': ['lawn'],
      'Rock massif': ['rock'],
      Pond: ['water'],
      'Plunge pool': ['water'],
      Stream: ['water'],
      'Planted bank': ['bank']
    };
    let checked = 0;
    for (let u = -150; u <= 150; u += 3.7) {
      for (let v = -20; v <= 230; v += 3.7) {
        const allowed = expected[placeAt(u, v)];
        if (!allowed) continue;
        expect(allowed, `${placeAt(u, v)} at ${u.toFixed(1)}, ${v.toFixed(1)}`).toContain(surfaceAt(u, v));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(4000);
  });

  it('calls the ground beyond the rail the planted bank', () => {
    expect(placeAt(0, -40)).toBe('Planted bank');
    expect(placeAt(160, 100)).toBe('Planted bank');
  });

  it('marks the waterfall, the pavilion and the arrival point for the compass', () => {
    expect(LANDMARKS.map((l) => l.name)).toEqual(['Waterfall', 'Pavilion', 'Arrival point']);
    expect(LANDMARKS[0]).toMatchObject({ u: PARK.stream.lip.u, v: PARK.stream.lip.v });
    expect(LANDMARKS[2]).toMatchObject({ u: PARK.spawn.u, v: PARK.spawn.v });
  });

  it('gives the place its name and real sizes', () => {
    expect(PLACE.name).toBe('Canopy Park');
    expect(PLACE.about).toBe('A hilltop 270 m by 230 m, 40 m above the valley floor');
  });
});
