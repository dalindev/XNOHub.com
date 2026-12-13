import { SPACE_CITY } from '@/lib/space-city/config';
import { SPIN_RAD_S, gravityAt } from './frame';

// Numbers as the display writes them: short, with their units, and steady in
// width so that a figure that changes four times a second does not make the
// line it sits in jump about.

/** Standard gravity (m/s²): what "1 g" means. */
const G0 = 9.80665;

/** A distance at a glance, two figures or so: "3.4 m", "54 m", "3.5 km", "18 km". */
export function formatDistance(metres: number): string {
  const m = Math.max(0, metres);
  if (m < 9.95) return `${m.toFixed(1)} m`;
  if (m < 999.5) return `${Math.round(m)} m`;
  const km = m / 1000;
  return km < 9.95 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** A height above the valley floor to the decimetre, so that a stair's riser shows: "40.0 m". */
export const formatHeight = (metres: number) => `${metres.toFixed(1)} m`;

/** A whole number with its thousands marked: "1,200". */
export function formatThousands(n: number): string {
  const digits = String(Math.abs(Math.round(n)));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return Math.round(n) < 0 ? `−${grouped}` : grouped;
}

/** A place on the Earth below, to a tenth of a degree (11 km): "12.3°N 45.6°W". */
export function formatLatLon(lat: number, lon: number): string {
  // Round first: −0.04° is "0.0°N", not "0.0°S".
  const la = Math.round(lat * 10) / 10;
  const lo = Math.round(((((lon + 180) % 360) + 360) % 360 - 180) * 10) / 10;
  return `${Math.abs(la).toFixed(1)}°${la >= 0 ? 'N' : 'S'} ${Math.abs(lo).toFixed(1)}°${lo >= 0 ? 'E' : 'W'}`;
}

/** The city's own figures, from its real sizes: the pull on the ground, the time of one turn, the height of its orbit. */
export const CITY_FACTS = {
  /** 0.99 g on the valley floor, 3,960 m from the axis. */
  gravityG: gravityAt(0) / G0,
  /** One turn of the hull: 127 s. */
  turnS: (2 * Math.PI) / SPIN_RAD_S,
  /** 1,200 km above the Earth. */
  altitudeKm: SPACE_CITY.altitudeKm
} as const;

export interface CityNow {
  altKm: number;
  speedKms: number;
  lat: number;
  lon: number;
}

/**
 * The figures that do not change (gravity, the turn, the height of the orbit),
 * then, when the city's place in its orbit is known, how fast it goes over
 * the ground and what is below it.
 */
export function cityFigures(city: CityNow | null): { fixed: string[]; moving: string[] } {
  const fixed = [
    `${CITY_FACTS.gravityG.toFixed(2)} g`,
    `one turn in ${Math.round(CITY_FACTS.turnS)} s`,
    `${formatThousands(city?.altKm ?? CITY_FACTS.altitudeKm)} km up`
  ];
  const moving = city ? [`${city.speedKms.toFixed(2)} km/s`, `over ${formatLatLon(city.lat, city.lon)}`] : [];
  return { fixed, moving };
}
