/** Regional coordinates are kilometres. Along runs down the spin axis, across follows sea level. */
export const WORLD = {
  length: 120,
  apothem: 40,
  seaRadius: 39.5,
  coreRadius: 1.35
} as const;
// Graded sites in regional kilometres.
export const PADDIES = { u: 1.8, z: -28, h: 1.36 };
export const SNOWFIELD = { u: 7, z: -24, length: 1.2, grade: 0.26, top: 4.82 };
export const HALF_ARC = (WORLD.seaRadius * Math.PI) / 8;
export const REGIONS = [
  {
    name: '潮汐群岛',
    relief: 1.8,
    land: '#547e68',
    peak: '#b5b29a',
    water: '#228698',
    phase: 0
  },
  {
    name: '赤壁峡谷',
    relief: 2.6,
    land: '#a35a41',
    peak: '#d6a379',
    water: '#397c79',
    phase: 1.4
  },
  {
    name: '白冠雪岭',
    relief: 4.1,
    land: '#556b77',
    peak: '#edf4f6',
    water: '#387598',
    phase: 2.5
  },
  {
    name: '雾林盆地',
    relief: 2.2,
    land: '#346758',
    peak: '#8ca38b',
    water: '#386f78',
    phase: 3.7
  },
  {
    name: '金砂内海',
    relief: 1.4,
    land: '#c6a16d',
    peak: '#edcf95',
    water: '#35879a',
    phase: 4.4
  },
  {
    name: '黑岩群岛',
    relief: 2.9,
    land: '#4a5555',
    peak: '#949185',
    water: '#33748a',
    phase: 5.1
  },
  {
    name: '翡翠梯田',
    relief: 1.7,
    land: '#648952',
    peak: '#b7ba87',
    water: '#4c9491',
    phase: 6.2
  },
  {
    name: '极光湖区',
    relief: 2.3,
    land: '#627582',
    peak: '#d0dce2',
    water: '#44748e',
    phase: 7.1
  }
] as const;

export function riverAcross(face: number, along: number) {
  return (
    2.8 * Math.sin(along * 0.108 + REGIONS[face].phase) +
    1.2 * Math.sin(along * 0.23)
  );
}

export const FALLS_Z = -17.8;
/** Depth below the upstream shelf, in km. The river drops 86 m over the lip. */
export function fallsDrop(z: number) {
  const t = Math.min(1, Math.max(0, (z - FALLS_Z) / 0.028));
  return 0.086 * t * t;
}

export function fallsSurface(z: number) {
  return 0.025 * (18 - z) + 0.086 - fallsDrop(z);
}

export function channelWidth(z: number) {
  return 0.065 + 0.094 * Math.exp(-((z - FALLS_Z - 0.16) ** 2) / 0.014);
}

/** East bank of the tidal basin. Its headland turns the railway away from the water before the harbour. */
export function harbourBank(z: number) {
  return (
    4.65 -
    1.75 * Math.exp(-((z - 17) ** 2) / 1.8) +
    0.22 * Math.sin((z - 20) * 0.8)
  );
}

// Keep the river and the railway clear of the mountain belt.
function mountainBelt(u: number, z: number, bank: number) {
  const edge = Math.min(1, Math.max(0, (bank - 4.65) / 2.5));
  if (!edge) return 0;
  const x = u + 0.68 * Math.sin(z * 0.86) + 0.27 * Math.cos(u * 1.65 + z);
  const belt =
    Math.exp(-((bank - 8.6) ** 2) / 12) +
    0.42 * Math.exp(-((bank - 13.3) ** 2) / 3);
  const spine =
    1 - Math.abs(Math.sin(x * 1.19 + 0.47 * z + 0.55 * Math.sin(1.6 * z)));
  const folds = 1 - Math.abs(Math.sin(x * 3.8 - z * 2.6 + Math.sin(z * 4)));
  const mass =
    0.63 +
    0.31 * Math.cos(z * 0.62 + u * 0.41) +
    0.19 * Math.sin(x * 1.4 - z * 0.72);
  return (
    edge *
    edge *
    belt *
    (mass * (1.35 + spine * 1.18) +
      folds * 0.37 +
      0.1 * Math.sin(11 * x + 4 * z))
  );
}

/** A watershed descends axially from the highlands into an estuary. Paired ridges screen the urban basin. */
export function elevation(face: number, across: number, along: number) {
  const { relief, phase } = REGIONS[face];
  const bank = Math.abs(across - riverAcross(face, along));
  const ridge = Math.exp(-((bank - 8.5) ** 2) / 11);
  const saddle = 0.58 + 0.42 * Math.sin(along * 0.13 + phase) ** 2;
  const coast = Math.max(0, Math.min(1, (along - 13) / 18));
  const islands =
    0.65 *
      Math.sin(across * 0.52 + phase + 1.8 * Math.sin(along * 0.17)) *
      Math.cos(along * 0.41 + Math.sin(across * 0.31)) +
    0.35 * Math.sin(along * 0.18 - across * 0.76 + phase);
  const divide =
    Math.exp(-((along + 22) ** 2) / 10) + Math.exp(-((along - 3) ** 2) / 7);
  const gorge = 1 - Math.exp(-(bank ** 2) / 3);
  const ground =
    (1 - coast) *
      (0.025 * (18 - along) +
        relief * (ridge * saddle + 0.52 * divide * gorge) +
        Math.min(bank, 3) * 0.065) +
    coast * (-0.43 + islands * 0.72);
  const margin = Math.min(1, Math.max(0, (HALF_ARC - Math.abs(across)) / 1.8));
  const shelf =
    face === 0
      ? (0.086 - fallsDrop(along)) * Math.exp((-bank * bank) / 1.5)
      : 0;
  let base = (ground + shelf) * margin + (1 - margin) * 0.1;
  if (face === 0 && along > 15 && along < 30) {
    const blend = Math.min(1, (along - 15) / 2, (30 - along) / 3) * margin;
    const east = across - harbourBank(along);
    const west = -5.1 - across + 0.48 * Math.sin(along * 0.68);
    const inlet = Math.max(0, 1 - (along - 15) / 5);
    const delta =
      inlet *
      (0.06 +
        0.095 * Math.cos(across * 1.3 + along * 0.44) +
        0.055 * Math.sin(across * 3.3 - along));
    const bankHeight = Math.max(east, west) * 0.095;
    const headland =
      0.62 * Math.exp(-((east - 0.8) ** 2) / 0.7 - (along - 17) ** 2 / 1.1);
    const island =
      0.45 *
      Math.exp(-((across + 2.4) ** 2) / 0.52 - (along - 22.3) ** 2 / 2.1);
    base +=
      blend * (Math.max(-0.18, bankHeight) + delta + headland + island - base);
  }
  if (face === 0) {
    const basin = Math.min(1, Math.max(0, (along - 13) / 4));
    const offset = bank + (Math.abs(across) - bank) * basin;
    base += mountainBelt(across, along, offset) * margin * (1 - 0.72 * coast);
    // Grade the irrigation basin below the water line, feathering the cut into the hills.
    const edge = Math.max(
      Math.abs(across - PADDIES.u) - 0.55,
      Math.abs(along - PADDIES.z) - 0.76
    );
    if (edge < 0.36) {
      const f = Math.max(0, edge / 0.36);
      base += (PADDIES.h - base) * (1 - f * f * (3 - 2 * f));
    }
    const cross = Math.abs(across - SNOWFIELD.u);
    const down = SNOWFIELD.z - along;
    const distance = Math.max(
      cross - 0.28,
      -down - 0.25,
      down - SNOWFIELD.length - 0.25
    );
    if (distance < 0.64) {
      const t = Math.max(0, distance / 0.64);
      const snow = SNOWFIELD.top - down * SNOWFIELD.grade;
      base += (snow - base) * (1 - t * t * (3 - 2 * t));
    }
  }
  if (face !== 0 || Math.abs(along - FALLS_Z) >= 1.6 || bank >= 0.75)
    return base;
  const weight = Math.min(
    1,
    (1.6 - Math.abs(along - FALLS_Z)) / 0.5,
    (0.75 - bank) / 0.35
  );
  const shore = bank - channelWidth(along);
  const bed = fallsSurface(along) + Math.max(-0.007, shore * 0.65);
  return base + (bed - base) * weight;
}

export function worldPoint(
  face: number,
  across: number,
  along: number,
  altitude: number
): [number, number, number] {
  const angle = (face * Math.PI) / 4 + across / WORLD.seaRadius;
  const r = WORLD.seaRadius - altitude;
  return [r * Math.sin(angle), -r * Math.cos(angle), along];
}
