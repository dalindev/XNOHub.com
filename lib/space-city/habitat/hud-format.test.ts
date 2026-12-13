import { describe, expect, it } from 'vitest';
import { CITY_FACTS, cityFigures, formatDistance, formatHeight, formatLatLon, formatThousands } from './hud-format';

describe('numbers on the visitor’s display', () => {
  it('writes a distance in metres up to a kilometre, then in kilometres, to two figures or so', () => {
    expect(formatDistance(3.44)).toBe('3.4 m');
    expect(formatDistance(9.96)).toBe('10 m');
    expect(formatDistance(54.2)).toBe('54 m');
    expect(formatDistance(999.4)).toBe('999 m');
    expect(formatDistance(999.6)).toBe('1.0 km');
    expect(formatDistance(3530)).toBe('3.5 km');
    expect(formatDistance(9960)).toBe('10 km');
    expect(formatDistance(18000)).toBe('18 km');
    expect(formatDistance(-5)).toBe('0.0 m');
  });

  it('writes a height to the decimetre', () => {
    expect(formatHeight(40)).toBe('40.0 m');
    expect(formatHeight(54.24)).toBe('54.2 m');
  });

  it('marks the thousands', () => {
    expect(formatThousands(7)).toBe('7');
    expect(formatThousands(1200)).toBe('1,200');
    expect(formatThousands(999.6)).toBe('1,000');
    expect(formatThousands(1234567)).toBe('1,234,567');
    expect(formatThousands(-4321)).toBe('−4,321');
  });

  it('writes a place on the Earth to a tenth of a degree, with its hemispheres', () => {
    expect(formatLatLon(12.34, -45.56)).toBe('12.3°N 45.6°W');
    expect(formatLatLon(-33.87, 151.21)).toBe('33.9°S 151.2°E');
    expect(formatLatLon(-0.04, 0.04)).toBe('0.0°N 0.0°E');
    expect(formatLatLon(10, 190)).toBe('10.0°N 170.0°W');
  });

  it('takes the city’s figures from its real sizes: 0.99 g, one turn in 127 s, 1,200 km up', () => {
    expect(CITY_FACTS.gravityG).toBeGreaterThan(0.985);
    expect(CITY_FACTS.gravityG).toBeLessThan(0.995);
    expect(CITY_FACTS.turnS).toBeGreaterThan(126.5);
    expect(CITY_FACTS.turnS).toBeLessThan(127.5);
    expect(cityFigures(null)).toEqual({ fixed: ['0.99 g', 'one turn in 127 s', '1,200 km up'], moving: [] });
  });

  it('adds the ground speed and the place below when the city’s orbit is known', () => {
    const now = cityFigures({ altKm: 1200, speedKms: 7.2563, lat: 12.34, lon: -45.56 });
    expect(now.fixed).toEqual(['0.99 g', 'one turn in 127 s', '1,200 km up']);
    expect(now.moving).toEqual(['7.26 km/s', 'over 12.3°N 45.6°W']);
  });
});
