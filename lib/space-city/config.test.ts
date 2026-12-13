import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SPACE_CITY, STRIP_ARC, beginCityVisit, cityTimeMs, landCentre, spaceCityPoseAt, windowCentre } from './config';
import { EARTH_RADIUS_KM } from '@/lib/geo';

const T0 = Date.UTC(2026, 11, 8, 12, 0, 0);
const SUN = new THREE.Vector3(0.6, 0.39, -0.7).normalize();

describe('the space city’s size, spin and orbit', () => {
  it('turns at 0.473 rpm, 8 km across, for Earth-like weight at the hull', () => {
    expect(SPACE_CITY.radiusM * 2).toBe(8000);
    expect(SPACE_CITY.lengthM).toBe(24000);
    expect(SPACE_CITY.gravityG).toBeGreaterThan(0.95);
    expect(SPACE_CITY.gravityG).toBeLessThan(1.05);
  });

  it('lays three land strips and three windows round the hull, 60° each', () => {
    expect(STRIP_ARC * 6).toBeCloseTo(2 * Math.PI, 12);
    expect(landCentre(0)).toBe(0);
    expect(windowCentre(0) - landCentre(0)).toBeCloseTo(STRIP_ARC, 12);
    expect(landCentre(1) - windowCentre(0)).toBeCloseTo(STRIP_ARC, 12);
    expect(windowCentre(2) + STRIP_ARC).toBeCloseTo(2 * Math.PI, 12);
  });

  it('keeps the city 1,200 km up and out of the Earth’s shadow all the way round', () => {
    for (let k = 0; k < 48; k++) {
      const pose = spaceCityPoseAt(T0 + (k * SPACE_CITY.periodS * 1000) / 48, SUN);
      expect((pose.pos.length() - 1) * EARTH_RADIUS_KM).toBeCloseTo(SPACE_CITY.altitudeKm, 6);
      // The shadow is a cylinder one Earth radius wide behind the Earth: stay 100 km clear of it.
      const along = pose.pos.dot(SUN);
      const off = pose.pos.clone().addScaledVector(SUN, -along).length();
      if (along < 0) expect((off - 1) * EARTH_RADIUS_KM).toBeGreaterThan(100);
    }
  });

  it('is over morning ground at time 0 (the Sun 30° up below it) and over night half an orbit on', () => {
    const day = spaceCityPoseAt(0, SUN);
    expect(THREE.MathUtils.radToDeg(Math.asin(day.up.dot(SUN)))).toBeCloseTo(30, 6);
    const night = spaceCityPoseAt((SPACE_CITY.periodS * 1000) / 2, SUN);
    expect(THREE.MathUtils.radToDeg(Math.asin(night.up.dot(SUN)))).toBeCloseTo(-30, 6);
  });

  it('gives right-handed, square frames: the orbit’s, and the hull’s with its axis away from the Sun', () => {
    const pose = spaceCityPoseAt(T0 + 1234_000, SUN);
    for (const [x, y, z] of [[pose.side, pose.up, pose.fwd], [pose.hullX, pose.hullY, pose.hullZ]]) {
      expect(x.length()).toBeCloseTo(1, 9);
      expect(y.length()).toBeCloseTo(1, 9);
      expect(z.length()).toBeCloseTo(1, 9);
      expect(new THREE.Vector3().crossVectors(x, y).distanceTo(z)).toBeLessThan(1e-9);
    }
    expect(pose.hullZ.dot(SUN)).toBeCloseTo(-1, 9);
    // The Earth is never nearer the axis than 60°: it goes round the windows, not past the end caps.
    for (let k = 0; k < 24; k++) {
      const p = spaceCityPoseAt((k * SPACE_CITY.periodS * 1000) / 24, SUN);
      expect(Math.abs(p.up.dot(p.hullZ))).toBeLessThan(0.5 + 1e-9);
    }
  });

  it('travels the way `fwd` points, once round in 109 minutes at 7.26 km/s', () => {
    const a = spaceCityPoseAt(T0, SUN);
    const at = a.pos.clone();
    const fwd = a.fwd.clone();
    const b = spaceCityPoseAt(T0 + 1000, SUN);
    const moved = b.pos.clone().sub(at);
    expect(moved.clone().normalize().dot(fwd)).toBeGreaterThan(0.999999);
    expect(moved.length() * EARTH_RADIUS_KM).toBeCloseTo(b.speedKms, 2);
    expect(b.speedKms).toBeCloseTo(7.26, 2);
    // Kepler: T = 2π √(a³ / GM), GM = 398,600 km³/s².
    expect(2 * Math.PI * Math.sqrt((EARTH_RADIUS_KM + SPACE_CITY.altitudeKm) ** 3 / 398600.4)).toBeCloseTo(SPACE_CITY.periodS, -1);
    expect(spaceCityPoseAt(T0 + SPACE_CITY.periodS * 1000, SUN).pos.distanceTo(at)).toBeLessThan(1e-6);
  });

  it('turns the hull steadily, once in 126.85 s, and keeps the angle within one turn', () => {
    const turnMs = 60_000 / SPACE_CITY.spinRpm;
    const wrap = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const p0 = spaceCityPoseAt(T0).spinRad;
    const p1 = spaceCityPoseAt(T0 + 10_000).spinRad;
    expect(wrap(p1 - p0)).toBeCloseTo((10_000 / turnMs) * 2 * Math.PI, 6);
    expect(turnMs / 1000).toBeCloseTo(126.85, 2);
    for (const t of [T0, T0 + 77_777, T0 + 9e9, -5_000]) {
      const a = spaceCityPoseAt(t).spinRad;
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(2 * Math.PI);
    }
  });

  it('finds the city an eighth of an orbit short of its sunniest point when a visit begins, the ground below in daylight', () => {
    beginCityVisit(T0);
    const t = cityTimeMs(T0);
    expect(t).toBeCloseTo((-SPACE_CITY.periodS * 1000) / 8, 6);
    // The Sun is 20.7° up at the ground below, and climbing.
    expect(THREE.MathUtils.radToDeg(Math.asin(spaceCityPoseAt(t, SUN).up.dot(SUN)))).toBeCloseTo(20.7, 1);
    expect(spaceCityPoseAt(t + 60_000, SUN).up.dot(SUN)).toBeGreaterThan(spaceCityPoseAt(t, SUN).up.dot(SUN));
    // From there its clock runs with the sim's.
    expect(cityTimeMs(T0 + 60_000) - t).toBe(60_000);
    // The next visit starts over.
    beginCityVisit(T0 + 3_600_000);
    expect(cityTimeMs(T0 + 3_600_000)).toBeCloseTo(t, 6);
  });

  it('still has a pose when the Sun stands over a pole', () => {
    const pose = spaceCityPoseAt(T0, new THREE.Vector3(0, 1, 0));
    expect(Number.isFinite(pose.pos.x + pose.pos.y + pose.pos.z)).toBe(true);
    expect(pose.hullX.length()).toBeCloseTo(1, 9);
  });
});
