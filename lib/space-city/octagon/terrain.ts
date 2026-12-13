import * as THREE from 'three';
import {
  channelWidth,
  elevation,
  FALLS_Z,
  HALF_ARC,
  riverAcross,
  WORLD,
  worldPoint
} from './world';

function samples(start: number, span: number, steps: number) {
  return Array.from(
    { length: steps + 1 },
    (_, i) => start + (span * i) / steps
  );
}

export const BANDS = 12;
export function terrainBand(face: number, band: number) {
  const span = WORLD.length / BANDS;
  const start = band * span - WORLD.length / 2;
  const us = samples(-HALF_ARC, 2 * HALF_ARC, 208);
  const zs = samples(start, span, 60);
  if (face === 0) {
    if (start <= FALLS_Z && FALLS_Z < start + span) {
      us.push(...samples(riverAcross(0, FALLS_Z) - 0.94, 1.88, 90));
      zs.push(
        ...samples(FALLS_Z - 1.6, 3.2, 128),
        ...samples(FALLS_Z, 0.028, 8)
      );
    }
    if (start >= 10 && start < 30) {
      us.push(...samples(3.7, 2.7, 24));
      zs.push(
        ...samples(16, 8, 48).filter((z) => z > start && z < start + span)
      );
    }
    us.sort((a, b) => a - b);
    zs.sort((a, b) => a - b);
  }
  // Keep extra samples local, with identical edge polylines across bands.
  for (const values of [zs, us])
    for (let i = values.length - 1; i > 0; i--)
      if (values[i] - values[i - 1] < 1e-7) values.splice(i, 1);
  const nx = us.length - 1;
  const count = us.length * zs.length;
  const p = new Float32Array(count * 3),
    shore = new Float32Array(count);
  const indices = new Uint32Array(nx * (zs.length - 1) * 6);
  let cursor = 0;

  for (let j = 0; j < zs.length; j++) {
    const z = zs[j];
    for (let i = 0; i <= nx; i++) {
      const u = us[i];
      const h = elevation(face, u, z);
      const d = j * us.length + i;
      p.set(worldPoint(face, u, z, Math.max(0, h)), 3 * d);
      const local = face === 0 && Math.abs(z - FALLS_Z) < 1.6;
      const width = local
        ? channelWidth(z) +
          0.385 * Math.max(0, (Math.abs(z - FALLS_Z) - 1.1) / 0.5)
        : 0.45;
      // Interpolate a signed distance across triangles instead of quantising a wet/dry flag.
      const river =
        Math.abs(u - riverAcross(face, z)) -
        width *
          (local
            ? 1
            : 0.78 + 0.18 * Math.sin(z * 0.89) + 0.1 * Math.cos(z * 2.2));
      shore[d] = Math.min(h * 8, Math.max(river, z - 18));
      if (i && j) {
        indices[cursor++] = d - nx - 2;
        indices[cursor++] = d - 1;
        indices[cursor++] = d;
        indices[cursor++] = d - nx - 2;
        indices[cursor++] = d;
        indices[cursor++] = d - nx - 1;
      }
    }
  }
  const stride = (2 * HALF_ARC) / 208;
  for (const row of [0, zs.length - 1]) {
    let left = 0;
    for (let i = 1; i <= nx; i++) {
      const cell = (us[i] + HALF_ARC) / stride;
      if (Math.abs(cell - Math.round(cell)) > 1e-6) continue;
      const base = row * us.length;
      for (let k = left + 1; k < i; k++) {
        const t = (us[k] - us[left]) / stride;
        for (let axis = 0; axis < 3; axis++)
          p[(base + k) * 3 + axis] = THREE.MathUtils.lerp(
            p[(base + left) * 3 + axis],
            p[(base + i) * 3 + axis],
            t
          );
        shore[base + k] = THREE.MathUtils.lerp(
          shore[base + left],
          shore[base + i],
          t
        );
      }
      left = i;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('shore', new THREE.BufferAttribute(shore, 1));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.computeVertexNormals();
  return g;
}
