import { elevation, riverAcross } from './world';

export const DISTRICTS = [
  { centre: -36, use: 'headwaters' },
  { centre: -8, use: 'centre' },
  { centre: 12, use: 'port' }
] as const;

export type District = (typeof DISTRICTS)[number];
export const BLOCK = 0.24;
export const QUAY = 1.12;
export const CORE_ROWS = 10;
export const CORE_COLUMNS = 6;

// A parcel's identity is independent of traversal order, so streaming a new
// district never rearranges the ones already built.
function variation(x: number, y: number) {
  let seed = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  seed = Math.imul(seed ^ (seed >>> 13), 1274126177);
  return ((seed ^ (seed >>> 16)) >>> 0) / 4294967296;
}

export function neighbourhoods(face: number, district: District) {
  const parcels = [];
  const radius =
    district.use === 'centre' ? 4.7 : district.use === 'port' ? 3.1 : 2.65;
  for (let row = -15; row < 25; row++) {
    const z = district.centre + (row + 0.5 - CORE_ROWS / 2) * BLOCK;
    for (let col = -17; col < 10; col++) {
      if (row >= 0 && row < CORE_ROWS && col >= 0 && col < CORE_COLUMNS)
        continue;
      const offset = QUAY + (col + 0.5) * BLOCK;
      const bank = Math.abs(offset);
      if (bank < 0.85 || bank > 3.46) continue;
      const seed = variation(col, row + district.centre * 100);
      const node = offset < 0 ? -1.5 : 2.86;
      const d = Math.hypot(
        (offset - node) * 1.4,
        z - district.centre + (offset < 0 ? 1.15 : 0)
      );
      const density = 1 - d / radius;
      if (
        density < 0.05 + seed * 0.16 ||
        (offset < 0 && district.use === 'headwaters')
      )
        continue;
      const u = riverAcross(face, z) + offset;
      const h = elevation(face, u, z);
      if (
        h < 0.06 ||
        Math.abs(elevation(face, u + 0.1, z) - elevation(face, u - 0.1, z)) >
          0.052 ||
        Math.abs(elevation(face, u, z + 0.1) - elevation(face, u, z - 0.1)) >
          0.052
      )
        continue;
      const green = row === 5 || (col % 4 === 0 && seed < 0.32);
      const hub = density > 0.72 && district.use !== 'headwaters';
      const height =
        (0.017 + density * density * (hub ? 0.46 : 0.13)) *
        (0.45 + seed * 0.78);
      parcels.push({ offset, z, seed, green, height, hub });
    }
  }
  return parcels;
}
