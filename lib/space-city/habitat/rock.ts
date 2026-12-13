import * as THREE from 'three';
import { bendGeometry } from './frame';
import type { Quality } from './light';
import { noise3, smoothstep } from './noise';
import { PARK, insideWater } from './park';
import { FIELD_FAR, ROCK_SPEC, sampleColumns, sampleField, type RockColumns, type RockField } from './rock-field';
import { looseBlockers, looseGeometry, placeLooseStone } from './rock-loose';
import { skinField } from './rock-mesh';
import { makeRockMaterial, makeRockTextures } from './rock-material';
import type { Blocker } from './walker';
import type { HabitatContext, HabitatModule } from './world';

// The rock of the park: the massif behind the pond, a crag of bedded
// sandstone 25 m high with the waterfall coming over its front, and the
// loose stone at its foot and round the water. The solid is worked out in
// ./rock-field, skinned in ./rock-mesh and painted by ./rock-material; here
// each corner of the skin is told where it is in the beds, how wet it is and
// how much sky it sees, and the whole is bent onto the hull.

export interface RockBuild {
  /** Park frame (m), bent onto the hull. */
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  /** Per corner: plan u, rock height above the lawn, plan v (m). */
  place: Float32Array;
  /** Per corner, 0 to 1. */
  wet: Float32Array;
  shade: Float32Array;
}

/** Signed metres inside the rock at an unrolled point, read from the field (positive inside). */
export function fieldProbe(field: RockField) {
  const { columns, k0, count, offset, value } = field;
  const { u0, v0, nu, nv, top } = columns;
  const { cell, dz } = columns.spec;
  return (u: number, h: number, v: number) => {
    const i = Math.round((u - u0) / cell);
    const j = Math.round((v - v0) / cell);
    if (i < 0 || j < 0 || i >= nu || j >= nv) return -FIELD_FAR;
    const c = j * nu + i;
    if (!count[c]) return Math.max(-FIELD_FAR, Math.min(FIELD_FAR, top[c] - h));
    const x = h / dz - k0[c];
    if (x <= 0) return FIELD_FAR;
    if (x >= count[c] - 1) return -FIELD_FAR;
    const k = Math.floor(x);
    const t = x - k;
    return value[offset[c] + k] * (1 - t) + value[offset[c] + k + 1] * t;
  };
}

/** Bilinear read of one of the columns' grids at (u, v). */
function columnReader(columns: RockColumns) {
  const { u0, v0, nu, nv } = columns;
  const { cell } = columns.spec;
  return (grid: Float32Array, u: number, v: number) => {
    let x = (u - u0) / cell;
    let y = (v - v0) / cell;
    x = x < 0 ? 0 : x > nu - 1.001 ? nu - 1.001 : x;
    y = y < 0 ? 0 : y > nv - 1.001 ? nv - 1.001 : y;
    const i = x | 0;
    const j = y | 0;
    const fx = x - i;
    const fy = y - j;
    const c = j * nu + i;
    return (grid[c] * (1 - fx) + grid[c + 1] * fx) * (1 - fy) + (grid[c + nu] * (1 - fx) + grid[c + nu + 1] * fx) * fy;
  };
}

/** How wet the rock is at an unrolled point: the stream's banks, the fall's face and spray, the pools' edges, the spring. */
export function wetnessAt(u: number, h: number, v: number, toStream: number, toWater: number) {
  const { stream, plunge, waterH } = PARK;
  const { lip, spring } = stream;
  let wet = 1 - smoothstep(0.1, 0.9, toStream);
  // The face the fall runs down and the rock it splashes, wettest in the middle and low down.
  const fromFall = Math.hypot(u - (lip.u - 0.3), v - (lip.v - 0.6));
  if (h < lip.h + 0.4) wet = Math.max(wet, (1 - smoothstep(2.2, 6.5, fromFall)) * (0.75 + 0.25 * (1 - smoothstep(waterH, lip.h, h))));
  // Spray over the plunge pool, and a tide line a hand or two above any water.
  const fromPool = Math.hypot(u - plunge.u, v - plunge.v);
  wet = Math.max(wet, 0.55 * (1 - smoothstep(plunge.r - 1, plunge.r + 5, fromPool)) * (1 - smoothstep(waterH + 0.5, waterH + 4, h)));
  wet = Math.max(wet, (1 - smoothstep(0.3, 2.2, toWater)) * (1 - smoothstep(waterH + 0.15, waterH + 0.9, h)));
  wet = Math.max(wet, 1 - smoothstep(0.8, 2.4, Math.hypot(u - spring.u, v - spring.v)));
  return Math.min(1, wet);
}

/**
 * The sky test, done the cheap way the field allows: step out along the
 * normal and see how close the rock still is. The field is the distance
 * sideways to the nearest face, never less than the true distance, so a crack
 * or the back of a ledge shows and open rock never reads as shut in.
 */
const SKY_STEPS_M = [0.12, 0.35, 0.8, 1.6];
const SKY_WEIGHTS = [0.32, 0.3, 0.24, 0.14];
/** An overhang: rock this far straight above a corner (m), a hand's width out from its face. */
const ROOF_M = 1.4;

function dress(position: Float32Array, normal: Float32Array, field: RockField) {
  const points = position.length / 3;
  const { columns } = field;
  const read = columnReader(columns);
  const probe = fieldProbe(field);
  const { u0, v0, nu, nv } = columns;
  const { cell } = columns.spec;
  const place = new Float32Array(points * 3);
  const wet = new Float32Array(points);
  const shade = new Float32Array(points);
  for (let p = 0; p < points; p++) {
    const u = position[p * 3];
    const h = position[p * 3 + 1];
    const v = position[p * 3 + 2];
    place[p * 3] = u;
    place[p * 3 + 1] = h - read(columns.base, u, v);
    place[p * 3 + 2] = v;
    wet[p] = wetnessAt(u, h, v, read(columns.toStream, u, v), read(columns.toWater, u, v));
    // Ground with nothing steep near it sees the whole sky; only round faces is the test worth its time.
    const ci = Math.max(0, Math.min(nu - 1, Math.round((u - u0) / cell)));
    const cj = Math.max(0, Math.min(nv - 1, Math.round((v - v0) / cell)));
    if (field.plain[cj * nu + ci]) {
      shade[p] = 1;
      continue;
    }
    const nx = normal[p * 3];
    const ny = normal[p * 3 + 1];
    const nz = normal[p * 3 + 2];
    let shut = 0;
    for (let s = 0; s < SKY_STEPS_M.length; s++) {
      const d = SKY_STEPS_M[s];
      const free = Math.max(0, -probe(u + nx * d, h + ny * d, v + nz * d));
      shut += SKY_WEIGHTS[s] * Math.max(0, Math.min(1, (d - free) / d));
    }
    const roof = probe(u + nx * 0.12, h + ROOF_M, v + nz * 0.12);
    shut = Math.min(1, shut * 1.6 + 0.45 * Math.max(0, Math.min(1, 0.5 + roof / 0.4)));
    shade[p] = 1 - shut;
  }
  return { place, wet, shade };
}

export interface RockWork {
  massif: RockBuild;
  loose: RockBuild;
  blockers: Blocker[];
}

/** The last relief on the faces (m): swells a metre or so across and knobs a hand across, out and in. */
const SWELL_M = 0.13;
const KNOB_M = 0.05;

/**
 * Faces too steep to stand on are not left as the planes the grid cuts: each corner is moved out or in along the
 * way the face looks, by a few centimetres of noise. Ground that can be stood on is not touched, nor the fall's lip.
 */
export function roughen(columns: RockColumns) {
  const read = columnReader(columns);
  const { lip } = PARK.stream;
  return (position: Float32Array) => {
    for (let p = 0; p < position.length; p += 3) {
      const u = position[p];
      const h = position[p + 1];
      const v = position[p + 2];
      const w = smoothstep(1.2, 2.2, read(columns.steep, u, v)) * smoothstep(1.5, 3, Math.hypot(u - lip.u, v - lip.v));
      if (w <= 0) continue;
      const d = (noise3(u / 1.1, h / 0.8, v / 1.1, 71) - 0.5) * 2 * SWELL_M + (noise3(u / 0.31, h / 0.27, v / 0.31, 72) - 0.5) * 2 * KNOB_M;
      const ou = read(columns.outU, u, v);
      const ov = read(columns.outV, u, v);
      const len = Math.hypot(ou, ov) || 1;
      position[p] = u + (ou / len) * d * w;
      position[p + 2] = v + (ov / len) * d * w;
    }
  };
}

const cache: Partial<Record<Quality, RockWork>> = {};

/** Bend unrolled arrays onto the hull, in place. */
function bend(position: Float32Array, normal: Float32Array) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  bendGeometry(geo);
  geo.dispose();
}

/**
 * The massif's skin and the loose stone for a quality, worked out once per
 * page (about a second at high) and bent onto the hull, so a second mount
 * reuses them.
 */
export function buildRock(quality: Quality): RockWork {
  const done = cache[quality];
  if (done) return done;
  const columns = sampleColumns(ROCK_SPEC[quality]);
  const field = sampleField(columns);
  const skin = skinField(field, roughen(columns));
  const { place, wet, shade } = dress(skin.position, skin.normal, field);
  bend(skin.position, skin.normal);
  const massif: RockBuild = { position: skin.position, normal: skin.normal, index: skin.index, place, wet, shade };

  const stones = placeLooseStone(columns, quality);
  const built = looseGeometry(stones, quality);
  const read = columnReader(columns);
  const looseWet = new Float32Array(built.rise.length);
  const looseShade = new Float32Array(built.rise.length);
  const { u0, v0, nu, nv } = columns;
  const { cell } = columns.spec;
  let at = 0;
  stones.forEach((s, i) => {
    // How far the stone is from the stream and from open water, taken once at its middle.
    const inBox = s.u > u0 && s.u < u0 + (nu - 1) * cell && s.v > v0 && s.v < v0 + (nv - 1) * cell;
    const toStream = inBox ? read(columns.toStream, s.u, s.v) : 99;
    const toWater = Math.max(0, -insideWater(s.u, s.v));
    const count = built.counts[i];
    for (let k = at; k < at + count; k++) {
      looseWet[k] = wetnessAt(built.position[k * 3], built.position[k * 3 + 1], built.position[k * 3 + 2], toStream, toWater);
      // Dark where it sits in the ground; a pebble is too small to shade itself.
      looseShade[k] = s.kind === 'pebble' ? 0.85 + 0.15 * built.rise[k] : 0.4 + 0.6 * built.rise[k];
    }
    at += count;
  });
  bend(built.position, built.normal);
  const loose: RockBuild = { position: built.position, normal: built.normal, index: built.index, place: built.place, wet: looseWet, shade: looseShade };

  const work: RockWork = { massif, loose, blockers: looseBlockers(stones) };
  cache[quality] = work;
  return work;
}

function rockGeometry(b: RockBuild) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(b.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(b.normal, 3));
  geo.setAttribute('rockPlace', new THREE.BufferAttribute(b.place, 3));
  geo.setAttribute('rockWet', new THREE.BufferAttribute(b.wet, 1));
  geo.setAttribute('rockShade', new THREE.BufferAttribute(b.shade, 1));
  geo.setIndex(new THREE.BufferAttribute(b.index, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function makeRock(ctx: HabitatContext): HabitatModule {
  const group = new THREE.Group();
  group.name = 'habitat-rock';

  const textures = makeRockTextures(ctx.quality);
  const material = makeRockMaterial(textures);

  const work = buildRock(ctx.quality);
  const massifGeo = rockGeometry(work.massif);
  const massif = new THREE.Mesh(massifGeo, material);
  massif.name = 'rock-massif';
  massif.castShadow = true;
  massif.receiveShadow = true;
  group.add(massif);

  const looseGeo = rockGeometry(work.loose);
  const loose = new THREE.Mesh(looseGeo, material);
  loose.name = 'rock-loose';
  loose.castShadow = true;
  loose.receiveShadow = true;
  group.add(loose);

  return {
    name: 'rock',
    object: group,
    blockers: work.blockers,
    dispose() {
      massifGeo.dispose();
      looseGeo.dispose();
      material.dispose();
      textures.dispose();
    }
  };
}
