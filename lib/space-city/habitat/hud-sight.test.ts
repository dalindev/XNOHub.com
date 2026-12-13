import { describe, expect, it } from 'vitest';
import { hullName, sightAlong, sightFromHull } from './hud-sight';
import { PARK, groundAt } from './park';
import { WALK } from './walker';

const D2R = Math.PI / 180;
/** The line of sight of someone standing at (u, v), facing `yawDeg` and looking up by `pitchDeg`. */
const look = (u: number, v: number, yawDeg: number, pitchDeg: number) => sightAlong(u, v, groundAt(u, v) + WALK.eyeM, yawDeg * D2R, pitchDeg * D2R);

describe('what the visitor is looking at', () => {
  it('sees the far cap 18 km off, level down the valley from the rail', () => {
    const s = look(0, -7.5, 0, 0);
    expect(s.what).toBe('Far cap');
    expect(s.metres).toBeCloseTo(17992.5, 0);
  });

  it('sees the near window 3.5 km off from where the visitor arrives', () => {
    // The arrival view: 30° to spinward of down-valley, 6° up.
    const s = look(PARK.spawn.u, PARK.spawn.v, -30, 6);
    expect(s.what).toBe('Spinward window');
    expect(s.metres).toBeGreaterThan(3450);
    expect(s.metres).toBeLessThan(3600);
  });

  it('sees the window overhead, 8 km up, from the lawn', () => {
    const s = look(-6, 30, 180, 80);
    expect(s.what).toBe('Overhead window');
    expect(s.metres).toBeGreaterThan(7800);
    expect(s.metres).toBeLessThan(8100);
  });

  it('sees the valley floor 240 m off, looking 10° down over the rail', () => {
    const s = look(0, -8.3, 0, -10);
    expect(s.what).toBe('Valley floor');
    expect(s.metres).toBeGreaterThan(236);
    expect(s.metres).toBeLessThan(244);
  });

  it('sees the planted bank below the rim, looking steeply down over the rail', () => {
    const s = look(0, -8.3, 0, -60);
    expect(s.what).toBe('Planted bank');
    expect(s.metres).toBeGreaterThan(8);
    expect(s.metres).toBeLessThan(14);
  });

  it('sees the lawn at one’s feet, an eye’s height away', () => {
    const s = look(30, 34, 180, -80);
    expect(s.what).toBe('Lawn');
    expect(s.metres).toBeGreaterThan(1.6);
    expect(s.metres).toBeLessThan(1.8);
  });

  it('sees the rock, not the cap behind it, looking into the park from the promenade', () => {
    const s = look(0, 2, 180, 4);
    expect(s.what).toBe('Rock');
    expect(s.metres).toBeGreaterThan(90);
    expect(s.metres).toBeLessThan(170);
  });

  it('meets the pond at its surface, not at its bed', () => {
    const s = look(-6, 52, 180, -5);
    expect(s.what).toBe('Pond');
    // The eye is about 2 m above the water: at 5° down that is 22 m off. The bed, 1.5 m lower, would be 40 m off.
    expect(s.metres).toBeGreaterThan(18);
    expect(s.metres).toBeLessThan(27);
  });

  it('sees the waterfall from the slab bridge, 18 m away', () => {
    const b = PARK.bridge;
    const s = look(PARK.stream.lip.u, b.v, 180, 20);
    expect(s.what).toBe('Waterfall');
    expect(s.metres).toBeGreaterThan(17);
    expect(s.metres).toBeLessThan(19.5);
    // Lower, the same line meets the plunge pool; a step to one side, the rock beside the fall.
    expect(look(PARK.stream.lip.u, b.v, 180, -15).what).toBe('Plunge pool');
    expect(look(PARK.stream.lip.u + 5, b.v, 180, 20).what).toBe('Rock');
  });

  it('names the bridge’s deck and the promenade’s paving when they are looked at', () => {
    const b = PARK.bridge;
    expect(look(b.u0 + 2, b.v, -90, -15).what).toBe('Slab bridge');
    expect(look(0, 0, 90, -10).what).toBe('Promenade');
  });

  it('names the parts of the hull', () => {
    expect(hullName({ part: 'land', strip: 0, z: 0 })).toBe('Valley floor');
    expect(hullName({ part: 'land', strip: 1, z: 0 })).toBe('Spinward valley');
    expect(hullName({ part: 'land', strip: 2, z: 0 })).toBe('Anti-spinward valley');
    expect(hullName({ part: 'window', strip: 0, z: 0 })).toBe('Spinward window');
    expect(hullName({ part: 'window', strip: 1, z: 0 })).toBe('Overhead window');
    expect(hullName({ part: 'window', strip: 2, z: 0 })).toBe('Anti-spinward window');
    expect(hullName({ part: 'cap', strip: 0, z: -12000 })).toBe('Far cap');
    expect(hullName({ part: 'cap', strip: 0, z: 12000 })).toBe('Near cap');
  });

  it('makes do with the hull alone when the pitch of the view is not known', () => {
    expect(sightFromHull('window', 3530, -0.5)).toEqual({ what: 'Window', metres: 3530 });
    expect(sightFromHull('cap', 17990, 0.2)).toEqual({ what: 'Far cap', metres: 17990 });
    expect(sightFromHull('cap', 6100, Math.PI - 0.3)).toEqual({ what: 'Near cap', metres: 6100 });
    expect(sightFromHull('land', 2400, 0)).toEqual({ what: 'Valley floor', metres: 2400 });
    // A short line to the hull has gone through the hilltop: no figure for it.
    expect(sightFromHull('land', 83, 0)).toEqual({ what: 'Valley floor', metres: null });
  });
});
