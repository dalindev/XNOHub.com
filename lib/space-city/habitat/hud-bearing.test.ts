import { describe, expect, it } from 'vitest';
import { BEARINGS, SUN_HEADING, bearingName, compassMarks, easeHeading, headingFigures, headingOf, headingTo, turnTo, wrap360 } from './hud-bearing';
import { PARK } from './park';

const D2R = Math.PI / 180;

describe('the compass of a turning cylinder', () => {
  it('counts headings clockwise from down-valley, against the walker’s yaw', () => {
    // Yaw 0 looks down the valley; a positive yaw turns left, towards −u, which is anti-spinward.
    expect(headingOf(0)).toBe(0);
    expect(headingOf(90 * D2R)).toBeCloseTo(270, 9);
    expect(headingOf(-90 * D2R)).toBeCloseTo(90, 9);
    expect(headingOf(Math.PI)).toBeCloseTo(180, 9);
    expect(headingOf(-Math.PI)).toBeCloseTo(180, 9);
    // The visitor arrives facing 28.6° to spinward of down-valley.
    expect(headingOf(PARK.spawn.yaw)).toBeCloseTo(28.65, 2);
  });

  it('keeps every heading between 0 and 360', () => {
    for (const d of [-720, -360.5, -1e-15, 0, 359.999, 360, 1085]) {
      expect(wrap360(d)).toBeGreaterThanOrEqual(0);
      expect(wrap360(d)).toBeLessThan(360);
    }
    expect(wrap360(-90)).toBe(270);
  });

  it('names the four fixed directions in the cylinder’s own terms', () => {
    expect(bearingName(0)).toBe('Down-valley (sunward)');
    expect(bearingName(90)).toBe('Spinward');
    expect(bearingName(180)).toBe('Up-valley');
    expect(bearingName(270)).toBe('Anti-spinward');
    expect(BEARINGS.map((b) => b.heading)).toEqual([0, 90, 180, 270]);
  });

  it('holds a direction’s name for 22.5° either side of it, and names the pair in between', () => {
    expect(bearingName(22)).toBe('Down-valley (sunward)');
    expect(bearingName(338)).toBe('Down-valley (sunward)');
    expect(bearingName(359.9)).toBe('Down-valley (sunward)');
    expect(bearingName(23)).toBe('Down-valley, to spinward');
    expect(bearingName(67)).toBe('Down-valley, to spinward');
    expect(bearingName(68)).toBe('Spinward');
    expect(bearingName(135)).toBe('Up-valley, to spinward');
    expect(bearingName(225)).toBe('Up-valley, to anti-spinward');
    expect(bearingName(315)).toBe('Down-valley, to anti-spinward');
    expect(bearingName(-45)).toBe('Down-valley, to anti-spinward');
  });

  it('reads a heading as three figures', () => {
    expect(headingFigures(4.4)).toBe('004°');
    expect(headingFigures(270)).toBe('270°');
    expect(headingFigures(359.6)).toBe('000°');
    expect(headingFigures(-90)).toBe('270°');
  });

  it('turns the short way round', () => {
    expect(turnTo(350, 10)).toBe(20);
    expect(turnTo(10, 350)).toBe(-20);
    expect(turnTo(0, 180)).toBe(-180);
    expect(turnTo(90, 90)).toBe(0);
  });

  it('points from one place in the park to another', () => {
    const { spawn, pond, pavilion } = PARK;
    // The pond is straight up the valley from where the visitor arrives; the pavilion up it and to spinward.
    expect(headingTo(spawn.u, spawn.v, pond.u, pond.v)).toBeCloseTo(180, 6);
    const toPavilion = headingTo(spawn.u, spawn.v, pavilion.u, pavilion.v);
    expect(toPavilion).toBeGreaterThan(90);
    expect(toPavilion).toBeLessThan(180);
    expect(headingTo(0, 0, 10, 0)).toBeCloseTo(90, 9);
    expect(headingTo(0, 0, -10, 0)).toBeCloseTo(270, 9);
    expect(headingTo(0, 0, 0, -10)).toBeCloseTo(0, 9);
  });

  it('puts the park’s sun a little to spinward of down-valley', () => {
    expect(SUN_HEADING).toBeGreaterThan(5);
    expect(SUN_HEADING).toBeLessThan(8);
    expect(bearingName(SUN_HEADING)).toBe('Down-valley (sunward)');
  });

  it('marks the strip every 15°, with a name every quarter turn, and runs it past both ends', () => {
    const marks = compassMarks(90);
    expect(marks[0].deg).toBe(-90);
    expect(marks[marks.length - 1].deg).toBe(450);
    expect(marks).toHaveLength(37);
    const named = marks.filter((m) => m.size === 'bearing');
    expect(named.map((m) => m.deg)).toEqual([-90, 0, 90, 180, 270, 360, 450]);
    expect(named.map((m) => m.label)).toEqual(['Anti-spinward', 'Down-valley', 'Spinward', 'Up-valley', 'Anti-spinward', 'Down-valley', 'Spinward']);
    expect(marks.filter((m) => m.size === 'half').map((m) => wrap360(m.deg))).toEqual([315, 45, 135, 225, 315, 45]);
  });

  it('eases a heading across the 360° seam without going the long way', () => {
    let h = 350;
    for (let i = 0; i < 6; i++) {
      const next = easeHeading(h, 10, 1 / 60, 0.09);
      expect(turnTo(h, next)).toBeGreaterThan(0);
      expect(turnTo(next, 10)).toBeGreaterThanOrEqual(0);
      h = next;
    }
    // After a quarter of a second (the gap between two reports) it is within 7 % of the way there.
    h = 350;
    for (let i = 0; i < 15; i++) h = easeHeading(h, 10, 1 / 60, 0.09);
    expect(Math.abs(turnTo(h, 10))).toBeLessThan(20 * 0.07);
    expect(easeHeading(120, 300, 0.016, 0)).toBe(300);
  });
});
