import { seeded } from './noise';

// The clouds' surfaces, as one small block of noise that repeats seamlessly
// in all three directions. The shader reads it at two sizes: once a tile
// every 1.6 km for the billows (domes 100 to 400 m across, each with smaller
// ones on it, as a cauliflower has) and once every 320 m for the small
// bubbles on the billows and the frayed edges of the base, 20 to 80 m.
//
//   R  billows: Worley's cellular noise, turned over so each cell is a dome
//      and the creases between cells are sharp, in three sizes, the 200 m
//      domes leading, with a little of Perlin's smooth noise so the domes are
//      not all perfectly round;
//   G  detail: the same cells weighted towards the small ones, read from the
//      other half of the block so it does not line up with R.
//
// 64³ texels, two bytes each (half a megabyte); made in some 60 ms.

/** Texels along each side of the block. */
export const NOISE_SIZE = 64;

function lattice(x: number, y: number, z: number, seed: number) {
  let h = (Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1) ^ Math.imul(seed, 0x85ebca6b)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/**
 * Worley's noise over a block of `size`³ texels with `cells`³ cells, one
 * point scattered in each: per texel, 1 at a point falling to 0 a cell's
 * width from it, as a dome (1 − d²), so the creases where cells meet are
 * sharp and the tops round. It wraps round, so the block tiles.
 */
export function worleyBlock(size: number, cells: number, seed: number) {
  const random = seeded(seed);
  const step = size / cells;
  const points = new Float32Array(cells * cells * cells * 3);
  for (let i = 0; i < cells * cells * cells; i++) {
    const x = i % cells;
    const y = Math.floor(i / cells) % cells;
    const z = Math.floor(i / (cells * cells));
    points[i * 3] = (x + random()) * step;
    points[i * 3 + 1] = (y + random()) * step;
    points[i * 3 + 2] = (z + random()) * step;
  }
  const out = new Float32Array(size * size * size);
  const near = new Float32Array(27 * 3);
  for (let cz = 0; cz < cells; cz++) {
    for (let cy = 0; cy < cells; cy++) {
      for (let cx = 0; cx < cells; cx++) {
        // The points of this cell and its 26 neighbours, those across the block's edge moved to lie beside it.
        let n = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = cx + dx;
              const ny = cy + dy;
              const nz = cz + dz;
              const wx = (nx + cells) % cells;
              const wy = (ny + cells) % cells;
              const wz = (nz + cells) % cells;
              const j = ((wz * cells + wy) * cells + wx) * 3;
              near[n++] = points[j] + (nx - wx) * step;
              near[n++] = points[j + 1] + (ny - wy) * step;
              near[n++] = points[j + 2] + (nz - wz) * step;
            }
          }
        }
        for (let k = 0; k < step; k++) {
          const iz = cz * step + k;
          for (let j = 0; j < step; j++) {
            const iy = cy * step + j;
            for (let i = 0; i < step; i++) {
              const ix = cx * step + i;
              let best = Infinity;
              for (let m = 0; m < 81; m += 3) {
                const ex = near[m] - ix - 0.5;
                const ey = near[m + 1] - iy - 0.5;
                const ez = near[m + 2] - iz - 0.5;
                const d = ex * ex + ey * ey + ez * ez;
                if (d < best) best = d;
              }
              out[(iz * size + iy) * size + ix] = 1 - Math.min(1, best / (step * step));
            }
          }
        }
      }
    }
  }
  return out;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Perlin's gradient noise over a block of `size`³ texels with `cells`³ lattice cells, wrapping round: about −1 to 1. */
export function perlinBlock(size: number, cells: number, seed: number) {
  const step = size / cells;
  // Twelve edge directions of a cube, as ./noise uses.
  const grad = new Int8Array(cells * cells * cells * 3);
  const dirs = [1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1];
  for (let i = 0; i < cells * cells * cells; i++) {
    const x = i % cells;
    const y = Math.floor(i / cells) % cells;
    const z = Math.floor(i / (cells * cells));
    const k = (lattice(x, y, z, seed) % 12) * 3;
    grad[i * 3] = dirs[k];
    grad[i * 3 + 1] = dirs[k + 1];
    grad[i * 3 + 2] = dirs[k + 2];
  }
  const g = (x: number, y: number, z: number, fx: number, fy: number, fz: number) => {
    const j = (((z % cells) * cells + (y % cells)) * cells + (x % cells)) * 3;
    return grad[j] * fx + grad[j + 1] * fy + grad[j + 2] * fz;
  };
  const out = new Float32Array(size * size * size);
  for (let z = 0; z < size; z++) {
    const pz = (z + 0.5) / step;
    const z0 = Math.floor(pz);
    const fz = pz - z0;
    const wz = fade(fz);
    for (let y = 0; y < size; y++) {
      const py = (y + 0.5) / step;
      const y0 = Math.floor(py);
      const fy = py - y0;
      const wy = fade(fy);
      for (let x = 0; x < size; x++) {
        const px = (x + 0.5) / step;
        const x0 = Math.floor(px);
        const fx = px - x0;
        const wx = fade(fx);
        const a = g(x0, y0, z0, fx, fy, fz) + wx * (g(x0 + 1, y0, z0, fx - 1, fy, fz) - g(x0, y0, z0, fx, fy, fz));
        const b = g(x0, y0 + 1, z0, fx, fy - 1, fz) + wx * (g(x0 + 1, y0 + 1, z0, fx - 1, fy - 1, fz) - g(x0, y0 + 1, z0, fx, fy - 1, fz));
        const c = g(x0, y0, z0 + 1, fx, fy, fz - 1) + wx * (g(x0 + 1, y0, z0 + 1, fx - 1, fy, fz - 1) - g(x0, y0, z0 + 1, fx, fy, fz - 1));
        const d = g(x0, y0 + 1, z0 + 1, fx, fy - 1, fz - 1) + wx * (g(x0 + 1, y0 + 1, z0 + 1, fx - 1, fy - 1, fz - 1) - g(x0, y0 + 1, z0 + 1, fx, fy - 1, fz - 1));
        const ab = a + wy * (b - a);
        const cd = c + wy * (d - c);
        out[(z * size + y) * size + x] = ab + wz * (cd - ab);
      }
    }
  }
  return out;
}

/** Stretch values so the 1st and 99th percentiles fill 0 to 255. */
function toBytes(values: Float32Array, out: Uint8Array, channel: number, channels: number) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const bins = new Uint32Array(1024);
  const k = 1023 / Math.max(hi - lo, 1e-9);
  for (const v of values) bins[Math.floor((v - lo) * k)]++;
  const cut = values.length * 0.01;
  let a = 0;
  let b = 1023;
  for (let sum = 0; sum + bins[a] < cut; a++) sum += bins[a];
  for (let sum = 0; sum + bins[b] < cut; b--) sum += bins[b];
  const from = lo + a / k;
  const span = Math.max((b - a) / k, 1e-9);
  for (let i = 0; i < values.length; i++) {
    out[i * channels + channel] = Math.max(0, Math.min(255, Math.round(((values[i] - from) / span) * 255)));
  }
}

/** The clouds' block of noise: RG bytes, NOISE_SIZE³, x fastest. */
export function makeCloudNoise(size = NOISE_SIZE, seed = 0xc10d) {
  const w4 = worleyBlock(size, 4, seed);
  const w8 = worleyBlock(size, 8, seed + 1);
  const w16 = worleyBlock(size, 16, seed + 2);
  const p4 = perlinBlock(size, 4, seed + 3);
  const p8 = perlinBlock(size, 8, seed + 4);
  const n = size * size * size;
  const billows = new Float32Array(n);
  const detail = new Float32Array(n);
  const half = size / 2;
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (z * size + y) * size + x;
        const perlin = 0.5 + 0.35 * (p4[i] + 0.5 * p8[i]);
        // Turrets on turrets: the middle size leads, as on a cumulus a few hundred metres across.
        billows[i] = 0.3 * w4[i] + 0.38 * w8[i] + 0.3 * w16[i] + 0.12 * perlin;
        // Half a block along each axis away: the same cells, nowhere near the same place.
        const j = (((z + half) % size) * size + ((y + half) % size)) * size + ((x + half) % size);
        detail[i] = 0.25 * w4[j] + 0.4 * w8[j] + 0.35 * w16[j];
      }
    }
  }
  const data = new Uint8Array(n * 2);
  toBytes(billows, data, 0, 2);
  toBytes(detail, data, 1, 2);
  return data;
}
