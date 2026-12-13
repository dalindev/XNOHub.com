import * as THREE from 'three';
import { BLOCK, QUAY, DISTRICTS } from './plan';
import { WORLD, elevation, riverAcross, worldPoint } from './world';

// Kilometres in the same curving parcel grid as the city. x is a bank setback.
export const CENTRE = DISTRICTS[1].centre;
export const LANDING = { x: QUAY + 4 * BLOCK, z: CENTRE - 0.115 };
export const GREEN = { x: QUAY + 3.5 * BLOCK, z: CENTRE + BLOCK / 2 };
export const EYE = 0.0017;
export const DECK = 0.011;
export const bounds = {
  left: QUAY + BLOCK,
  right: QUAY + 5 * BLOCK,
  start: CENTRE - 4 * BLOCK,
  end: CENTRE + 4 * BLOCK
};
export type Walker = { x: number; z: number };
const gridDistance = (v: number) => Math.abs(v - BLOCK * Math.round(v / BLOCK));
// One address list drives both rendered objects and their collision footprints.
function avenueLayout() {
  const rows = [];
  for (let row = 0; row < 8; row++) {
    const items = [];
    for (let col = 1; col <= 5; col++)
      for (const side of [-1, 1]) {
        for (let n = 0; n < 12; n++) {
          const x = QUAY + col * BLOCK + side * 0.009;
          const z = bounds.start + row * BLOCK + 0.021 + n * 0.018;
          const lamp = n % 3 === 0;
          items.push({
            x,
            z,
            side,
            col,
            lamp,
            radius: lamp ? 0.00052 : 0.00065
          });
        }
      }
    // Plant an irregular double row along the cross-shaped promenade.
    // Keep a clear centre line through each of its four approaches.
    if (row === 4) {
      for (let col = 2; col <= 4; col++) {
        const cx = QUAY + (col + 0.5) * BLOCK;
        for (const side of [-1, 1])
          for (const sign of [-1, 1]) {
            for (let n = 0; n < 6; n++) {
              const along = 0.024 + n * 0.014;
              const offset = 0.013 + 0.004 * Math.cos(n * 0.9 + side + col);
              for (const [dx, dz] of [
                [along, offset],
                [offset, along]
              ]) {
                items.push({
                  x: cx + sign * dx,
                  z: CENTRE + BLOCK / 2 + side * dz,
                  side,
                  col,
                  lamp: false,
                  radius: 0.00065
                });
              }
            }
          }
      }
    }
    rows.push(items);
  }
  return rows;
}
const fixturesByRow = avenueLayout();
export const avenueFixtures = fixturesByRow.flat();
const verge = 0.017;
// The civic green occupies the three unbuilt parcels east of the market.
export function onStreet(x: number, z: number) {
  if (
    x < bounds.left - verge ||
    x > bounds.right + verge ||
    z < bounds.start - verge ||
    z > bounds.end + verge
  )
    return false;
  const green =
    z >= CENTRE &&
    z <= CENTRE + BLOCK &&
    x >= QUAY + 2 * BLOCK &&
    x <= bounds.right;
  if (
    !green &&
    Math.min(gridDistance(x - QUAY), gridDistance(z - CENTRE)) > 0.018
  )
    return false;
  const row = fixturesByRow[Math.floor((z - bounds.start) / BLOCK)];
  if (row)
    for (const item of row) {
      if (
        Math.abs(item.x - x) < item.radius &&
        Math.abs(item.z - z) < item.radius
      )
        return false;
    }
  return true;
}
export function stepWalker(p: Walker, dx: number, dz: number) {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.0005));
  for (let i = 0; i < steps; i++) {
    if (onStreet(p.x + dx / steps, p.z)) p.x += dx / steps;
    if (onStreet(p.x, p.z + dz / steps)) p.z += dz / steps;
  }
}

export function streetPoint(x: number, z: number, lift = 0) {
  const u = riverAcross(0, z) + x;
  return new THREE.Vector3(
    ...worldPoint(0, u, z, elevation(0, u, z) + DECK + lift)
  );
}

export function walkPose(p: Walker, yaw = 0, pitch = 0.035) {
  const eye = streetPoint(p.x, p.z, EYE);
  const up = new THREE.Vector3(-eye.x, -eye.y, 0).normalize();
  const tangent = streetPoint(p.x, p.z - 0.002, EYE)
    .sub(eye)
    .normalize();
  const right = tangent.clone().cross(up).normalize();
  tangent.applyAxisAngle(right, pitch).applyAxisAngle(up, -yaw);
  return { eye, aim: eye.clone().addScaledVector(tangent, 0.05), up };
}

// Each address owns a block of the north/south and east/west streets.
// Shared edge samples keep neighbouring tiles aligned even on curved ground.
export const tiles = Array.from({ length: 45 }, (_, i) => {
  const col = i % 5,
    row = Math.floor(i / 5);
  const x = bounds.left + col * BLOCK,
    z = bounds.start + row * BLOCK;
  return { x, z, col, row, centre: streetPoint(x + BLOCK / 2, z + BLOCK / 2) };
});

// One texel per metre, anchored to the parcel grid so the same baked
// contact shadows work across tile edges. Allocated only near the deck.
const maskWidth = 1024,
  maskHeight = 2048;
const maskLeft = bounds.left - 0.032,
  maskStart = bounds.start - 0.064;
export function contactMask() {
  const data = new Uint8Array(maskWidth * maskHeight);
  for (const fixture of avenueFixtures) {
    const x = Math.round((fixture.x - maskLeft) * 1000),
      z = Math.round((fixture.z - maskStart) * 1000);
    const radius = fixture.lamp ? 2 : 7;
    for (let j = -radius; j <= radius; j++)
      for (let i = -radius; i <= radius; i++) {
        const d2 = i * i + j * j;
        if (d2 > radius * radius) continue;
        const weight =
          0.38 * Math.exp(-d2 / 1.25) +
          (fixture.lamp ? 0.09 : 0.32) * Math.exp(-d2 / 12);
        const index = (z + j) * maskWidth + x + i;
        data[index] = Math.min(255, data[index] + weight * 255);
      }
  }
  const texture = new THREE.DataTexture(
    data,
    maskWidth,
    maskHeight,
    THREE.RedFormat
  );
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function streetTile(tile: (typeof tiles)[number]) {
  const positions: number[] = [],
    colours: number[] = [],
    indices: number[] = [];
  const contactUV: number[] = [];
  const { x, z, col, row } = tile;
  function strip(
    along: boolean,
    a: number,
    b: number,
    side: number,
    width: number,
    lift: number,
    colour: number
  ) {
    const c = new THREE.Color(colour);
    const n = Math.ceil((b - a) / 0.012);
    for (let i = 0; i <= n; i++) {
      const s = a + ((b - a) * i) / n;
      const k = positions.length / 3;
      for (const edge of [-1, 1]) {
        const t = side + (edge * width) / 2;
        const u = x + (along ? t : s),
          v = z + (along ? s : t);
        positions.push(...streetPoint(u, v, lift).toArray());
        contactUV.push(
          ((u - maskLeft) * 1000 + 0.5) / maskWidth,
          ((v - maskStart) * 1000 + 0.5) / maskHeight
        );
        colours.push(c.r, c.g, c.b);
      }
      if (i) {
        if (along) indices.push(k - 2, k, k - 1, k, k + 1, k - 1);
        else indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
      }
    }
  }
  // A continuous public apron under the pedestrian lanes and plaza edges.
  if (row < 8 && col < 4) {
    for (let i = 0; i < 12; i++) {
      const verge = i === 0 || i === 11;
      strip(
        true,
        0,
        BLOCK,
        (i + 0.5) * 0.02,
        0.02,
        -0.00008,
        verge ? 0x598151 : 0x507550
      );
    }
  }
  for (const along of [true, false]) {
    if (along ? row === 8 : col === 4) continue;
    strip(along, 0, BLOCK, 0, 0.014, along ? 0 : 0.000025, 0x444f5b);
    for (const sign of [-1, 1]) {
      strip(
        along,
        0.008,
        BLOCK - 0.008,
        sign * 0.014,
        0.007,
        0.000085,
        0x8a9b9f
      );
      strip(
        along,
        0.008,
        BLOCK - 0.008,
        sign * 0.0055,
        0.003,
        0.00012,
        0xbec5c4
      );
      strip(
        along,
        0.008,
        BLOCK - 0.008,
        sign * 0.0037,
        0.00012,
        0.00005,
        0xa3efff
      );
    }
    for (let i = 0; i < 22; i++)
      strip(
        along,
        0.012 + i * 0.01,
        0.016 + i * 0.01,
        0,
        0.00015,
        0.00006,
        0xffde97
      );
    for (const s of [0.009, BLOCK - 0.013])
      for (let i = 0; i < 8; i++)
        strip(
          along,
          s,
          s + 0.003,
          (i - 3.5) * 0.0009,
          0.0005,
          0.00007,
          0xd8e0dd
        );
  }
  // The greenway crosses three contiguous parcels. Keep paths flush with the
  // common deck and leave the existing street crossings in charge at each end.
  if (row === 4 && col >= 1 && col < 4) {
    strip(false, 0.018, BLOCK - 0.018, BLOCK / 2, 0.008, 0.00012, 0xc7bba5);
    strip(true, 0.018, BLOCK - 0.018, BLOCK / 2, 0.006, 0.0001, 0xbcb7a9);
    strip(
      true,
      BLOCK / 2 - 0.014,
      BLOCK / 2 + 0.014,
      BLOCK / 2,
      0.028,
      0.00015,
      0xd9d3c3
    );
  }

  // Wrap the deck in a continuous planted shoulder, coping and sloped
  // retaining wall. Miter each corner using the same distance on both axes.
  function perimeter(
    along: boolean,
    sign: number,
    first: boolean,
    last: boolean
  ) {
    const profile = [
      [0, -0.00008, 0x598151],
      [0.018, -0.00008, 0x598151],
      [0.018, 0, 0xb3b9ae],
      [0.019, 0, 0xb3b9ae],
      [0.019, -0.0014, 0x405263],
      [0.021, -0.0014, 0x64875a],
      [0.027, -0.006, 0x507448],
      [0.029, -DECK - 0.003, 0x384c52]
    ];
    for (let j = 1; j < profile.length; j++) {
      const tint = new THREE.Color(profile[j][2]);
      for (let i = 0; i <= 20; i++) {
        const k = positions.length / 3;
        for (const [offset, lift] of [profile[j - 1], profile[j]]) {
          const a = first ? -offset : 0,
            b = BLOCK + (last ? offset : 0);
          const s = a + ((b - a) * i) / 20;
          const t = offset * sign;
          contactUV.push(0, 0);
          positions.push(
            ...streetPoint(
              x + (along ? t : s),
              z + (along ? s : t),
              lift
            ).toArray()
          );
          colours.push(tint.r, tint.g, tint.b);
        }
        if (i) {
          if (along === sign > 0)
            indices.push(k - 2, k, k - 1, k, k + 1, k - 1);
          else indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
        }
      }
    }
  }
  if (row < 8 && (col === 0 || col === 4))
    perimeter(true, col === 0 ? -1 : 1, row === 0, row === 7);
  if (col < 4 && (row === 0 || row === 8))
    perimeter(false, row === 0 ? -1 : 1, col === 0, col === 3);
  // Fill the outer corners.
  strip(true, -0.007, 0.007, 0, 0.014, -0.00005, 0x444f5b);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(contactUV, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function advanceJump(
  state: { height: number; velocity: number },
  jump: boolean,
  dt: number
) {
  if (jump && state.height === 0) state.velocity = 0.0048;
  const gravity = 0.00981;
  state.height = Math.max(
    0,
    state.height + state.velocity * dt - 0.5 * gravity * dt * dt
  );
  state.velocity = state.height > 0 ? state.velocity - gravity * dt : 0;
}

export function streetAltitude(point: THREE.Vector3) {
  return WORLD.seaRadius - Math.hypot(point.x, point.y);
}
