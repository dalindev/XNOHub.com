import * as THREE from 'three';
import { matrixKit, placeKit, spline, type Kit, type Vec3 } from './furniture-kit';
import { LEAF_TINT, METAL, METAL_TINT, STONE, STONE_TINT, TIMBER_TINT } from './furniture-materials';
import { BENCH, BIN, BOLLARD, LAMP, PLANTER, STELE } from './furniture-plan';
import { seeded } from './noise';

// The promenade's furnishings, each drawn about its own foot: x along it, y up,
// z through it, its front (where a sitter looks, where a sign is read from)
// towards −z. placeKit stands it in the park at its spot and turn.
//
// One family throughout: oiled hardwood where a hand or a body touches,
// brushed stainless steel for what is held and kicked, satin white for what
// stands tall (the lamps, like the canopy's ribs), pale honed stone for what
// is heavy.

export interface Detail {
  /** Flats round a round bar or a turned piece. */
  round: number;
  /** Rings of a clipped shrub, top to bottom. */
  lump: number;
}

const piece = new THREE.Matrix4();
const tip = new THREE.Matrix4();

/** Draw what follows at (u, v, h) turned `yaw`, then shifted to (x, y, z) of the piece and tipped `pitch` about its own x. */
function tipped(kit: Kit, u: number, v: number, h: number, yaw: number, x: number, y: number, z: number, pitch: number) {
  piece.makeRotationY(yaw).setPosition(u, h, v);
  tip.makeRotationX(pitch).setPosition(x, y, z);
  matrixKit(kit, piece.multiply(tip));
}

/**
 * A bench with a back (2.2 m by 0.62 m): five seat slats and three back slats
 * of hardwood on three bent frames of brushed steel. The seat's front edge is
 * 0.45 m up and falls 2 cm towards the back; the back leans 16°.
 */
export function backedBench(kit: Kit, u: number, v: number, h: number, yaw: number, seed: number) {
  const { length, backH } = BENCH.backed;
  const random = seeded(seed);
  placeKit(kit, u, v, h, yaw);
  const { metal, timber } = kit;
  metal.look(METAL_TINT.brushed, METAL.brushed, random());
  // Each frame is one flat bar, 50 mm by 16 mm, from the front foot up under the seat and on up the back.
  const frame: Vec3[] = [[0, 0, -0.235], [0, 0.2, -0.248], [0, 0.372, -0.238], [0, 0.4, -0.17], [0, 0.402, 0.1], [0, 0.44, 0.19], [0, 0.6, 0.232], [0, backH - 0.03, 0.272]];
  for (const x of [-(length / 2 - 0.14), 0, length / 2 - 0.14]) {
    const path = spline(frame.map(([, y, z]): Vec3 => [x, y, z]), 14);
    metal.ribbon(path, [1, 0, 0], () => 0.05, () => 0.016, 0.004);
    // The rear leg, straight down from under the seat.
    metal.ribbon([[x, 0, 0.19], [x, 0.4, 0.15]], [1, 0, 0], () => 0.045, () => 0.016, 0.004);
  }
  // A rail under the seat ties the frames.
  metal.box(0, 0.36, -0.02, length - 0.24, 0.03, 0.03, 0.006);
  // The seat: five slats, 88 mm by 35 mm, 12 mm apart.
  for (let k = 0; k < 5; k++) {
    const z = -0.265 + k * 0.1;
    const top = BENCH.seatH - (k / 4) * 0.02;
    timber.look(TIMBER_TINT.seat, 0, random());
    timber.box(0, top - 0.0175, z, length, 0.035, 0.088, 0.007, 0);
  }
  // The back: three slats on the frames' sloping arms, the top one finishing just under the frames' ends.
  for (let k = 0; k < 3; k++) {
    const y = 0.53 + k * 0.105;
    const z = 0.19 + ((y - 0.44) / (backH - 0.44)) * 0.08 - 0.03;
    tipped(kit, u, v, h, yaw, 0, y, z, 0.28);
    timber.look(TIMBER_TINT.seat, 0, random());
    timber.box(0, 0, 0, length, 0.09, 0.03, 0.007, 0);
  }
}

/**
 * A long bench without a back (3 m by 0.56 m), sat on from either side: six
 * hardwood slats on two blocks of pale honed stone.
 */
export function backlessBench(kit: Kit, u: number, v: number, h: number, yaw: number, seed: number) {
  const { length, depth } = BENCH.backless;
  const random = seeded(seed);
  placeKit(kit, u, v, h, yaw);
  const { stone, timber, metal } = kit;
  const seat = 0.045;
  const under = BENCH.seatH - seat;
  for (const x of [-(length / 2 - 0.42), length / 2 - 0.42]) {
    stone.look(STONE_TINT.pale, STONE.honed, random());
    stone.box(x, (under - 0.012) / 2 - 0.02, 0, 0.36, under - 0.012 + 0.04, depth - 0.06, 0.012);
    // A brushed steel bearer between stone and timber.
    metal.look(METAL_TINT.brushed, METAL.brushed, random());
    metal.box(x, under - 0.006, 0, 0.3, 0.012, depth - 0.1, 0.002);
  }
  for (let k = 0; k < 6; k++) {
    const z = -depth / 2 + 0.045 + k * 0.094;
    timber.look(TIMBER_TINT.seat, 0, random());
    timber.box(0, under + seat / 2, z, length, seat, 0.084, 0.008, 0);
  }
}

/**
 * A lamp standard 4.5 m high: a tapered white post and, at its head, a ring
 * 0.84 m across whose underside is the opal diffuser of the light. Unlit by
 * day; the ring is what makes it a lamp.
 */
export function lamp(kit: Kit, u: number, v: number, h: number, detail: Detail) {
  placeKit(kit, u, v, h, 0);
  const { metal } = kit;
  const H = LAMP.height;
  const r = LAMP.postR;
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.3);
  metal.lathe([[0.125, 0], [0.125, 0.06], [0.11, 0.075]], detail.round * 2);
  metal.look(METAL_TINT.white, METAL.white, 0.5);
  metal.lathe([[0.11, 0.075], [r + 0.012, 0.12], [r, 0.2], [r * 0.74, H - 0.16], [r * 0.62, H - 0.05], [0.03, H - 0.005], [0, H]], detail.round * 2);
  // The ring, held by two arms.
  const ringR = 0.42;
  const ringH = H - 0.24;
  const ring: Vec3[] = [];
  const n = Math.round(detail.round * 2.5);
  const sides = Math.max(6, detail.round - 4);
  for (let k = 0; k < n; k++) ring.push([Math.cos((k / n) * Math.PI * 2) * ringR, ringH, Math.sin((k / n) * Math.PI * 2) * ringR]);
  metal.tube(ring, 0.032, sides, true);
  metal.look(METAL_TINT.opal, METAL.opal, 0.5);
  const diffuser = ring.map(([x, , z]): Vec3 => [x, ringH - 0.024, z]);
  metal.tube(diffuser, 0.021, sides, true);
  metal.look(METAL_TINT.white, METAL.white, 0.5);
  for (const side of [-1, 1]) metal.box(side * (ringR / 2 + 0.02), ringH + 0.012, 0, ringR - 0.06, 0.022, 0.03, 0.006);
}

/**
 * A planter of pale stone, 3.6 m by 0.9 m and 0.5 m high, its walls 7 cm
 * thick, filled with soil and three clipped box shrubs.
 */
export function planter(kit: Kit, u: number, v: number, h: number, yaw: number, seed: number, detail: Detail) {
  const { length, width, h: height } = PLANTER;
  const random = seeded(seed);
  placeKit(kit, u, v, h, yaw);
  const { stone } = kit;
  const wall = 0.07;
  stone.look(STONE_TINT.pale, STONE.honed, random());
  for (const side of [-1, 1]) {
    stone.box(0, height / 2 - 0.02, side * (width / 2 - wall / 2), length, height + 0.04, wall, 0.012, 0);
    stone.box(side * (length / 2 - wall / 2), height / 2 - 0.02, 0, wall, height + 0.04, width - 2 * wall + 0.004, 0.012, 2);
  }
  stone.look(STONE_TINT.soil, STONE.soil, random());
  stone.box(0, height - 0.1, 0, length - 2 * wall + 0.01, 0.04, width - 2 * wall + 0.01, 0);
  stone.look(LEAF_TINT, STONE.leaves, random());
  const count = 3;
  for (let k = 0; k < count; k++) {
    const x = (k - (count - 1) / 2) * 1.12 + (random() - 0.5) * 0.12;
    const r = 0.42 + random() * 0.08;
    stone.lump(x, height + 0.02, (random() - 0.5) * 0.06, r * 1.25, 0.34 + random() * 0.06, 0.37, 0.07, Math.floor(seed * 3 + k), detail.lump, -0.1);
  }
}

/** A litter bin, 0.48 m across and 0.92 m high: brushed steel, with a dark lid. */
export function bin(kit: Kit, u: number, v: number, h: number, detail: Detail) {
  placeKit(kit, u, v, h, 0);
  const { metal } = kit;
  const R = BIN.r;
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.7);
  metal.lathe([[R - 0.03, 0], [R - 0.006, 0.02], [R, 0.05], [R, BIN.h - 0.12], [R - 0.004, BIN.h - 0.11]], detail.round * 2);
  metal.look(METAL_TINT.dark, METAL.dark, 0.2);
  metal.lathe([[R + 0.006, BIN.h - 0.11], [R + 0.006, BIN.h - 0.07], [R - 0.03, BIN.h - 0.03], [0.12, BIN.h - 0.006], [0, BIN.h]], detail.round * 2);
}

/**
 * An information stele, 0.62 m by 2.05 m and 13 cm thick: dark anodised
 * aluminium, a printed map of the park behind glass on both faces.
 */
export function stele(kit: Kit, u: number, v: number, h: number, yaw: number) {
  placeKit(kit, u, v, h, yaw);
  const { metal, sign } = kit;
  const { width, thick, h: height } = STELE;
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.4);
  metal.box(0, 0.02, 0, width + 0.04, 0.04, thick + 0.04, 0.006);
  metal.look(METAL_TINT.dark, METAL.dark, 0.6);
  metal.box(0, 0.04 + (height - 0.04) / 2, 0, width, height - 0.04, thick, 0.012);
  // The printed faces, 0.54 m by 1.6 m, read from in front (−z) and from behind.
  const x = 0.27;
  const y0 = 0.36;
  const y1 = 1.96;
  const z = thick / 2 + 0.0008;
  for (const side of [-1, 1]) {
    // The print's left edge is on the reader's left, whichever face they stand at.
    const first = sign.vertex(-side * x, y0, side * z, 0, 0, side, 0, 0);
    sign.vertex(side * x, y0, side * z, 0, 0, side, 1, 0);
    sign.vertex(side * x, y1, side * z, 0, 0, side, 1, 1);
    sign.vertex(-side * x, y1, side * z, 0, 0, side, 0, 1);
    sign.quad(first, first + 1, first + 2, first + 3);
  }
}

/** A bollard 0.86 m high and 11 cm across, brushed steel with a band of opal light near its top. */
export function bollard(kit: Kit, u: number, v: number, h: number, detail: Detail) {
  placeKit(kit, u, v, h, 0);
  const { metal } = kit;
  const R = BOLLARD.r;
  const H = BOLLARD.h;
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.1);
  metal.lathe([[R + 0.012, 0], [R + 0.012, 0.012], [R, 0.02], [R, H - 0.2]], detail.round);
  metal.look(METAL_TINT.opal, METAL.opal, 0.1);
  metal.lathe([[R - 0.006, H - 0.2], [R - 0.006, H - 0.08]], detail.round);
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.1);
  metal.lathe([[R, H - 0.08], [R, H - 0.02], [R - 0.012, H - 0.002], [0, H]], detail.round);
}

/**
 * A viewing telescope at the rail: a white pedestal 1.1 m high and a pair of
 * dark tubes on a yoke at a grown-up's eye, looking out down the valley (−z),
 * tipped a little down towards its floor.
 */
export function telescope(kit: Kit, u: number, v: number, h: number, yaw: number, detail: Detail) {
  placeKit(kit, u, v, h, yaw);
  const { metal } = kit;
  metal.look(METAL_TINT.white, METAL.white, 0.2);
  metal.lathe([[0.2, 0], [0.2, 0.03], [0.16, 0.05], [0.08, 0.1], [0.06, 1.0], [0.072, 1.04], [0.072, 1.1], [0, 1.1]], detail.round * 2);
  metal.look(METAL_TINT.dark, METAL.dark, 0.2);
  metal.box(0, 1.16, 0, 0.05, 0.14, 0.07, 0.01);
  tipped(kit, u, v, h, yaw, 0, 1.3, 0, -0.08);
  metal.look(METAL_TINT.dark, METAL.dark, 0.3);
  for (const side of [-1, 1]) {
    metal.tube([[side * 0.075, 0, 0.17], [side * 0.075, 0, 0.05], [side * 0.075, 0, -0.18], [side * 0.075, 0, -0.24]], (t) => (t < 0.45 ? 0.045 : 0.045 + (t - 0.45) * 0.04), detail.round * 2);
    metal.tube([[side * 0.075, 0, 0.17], [side * 0.075, 0, 0.215]], 0.028, detail.round);
  }
  metal.look(METAL_TINT.brushed, METAL.brushed, 0.6);
  metal.box(0, 0, -0.02, 0.1, 0.07, 0.26, 0.012);
  metal.box(0, -0.06, 0, 0.06, 0.06, 0.07, 0.01);
}
