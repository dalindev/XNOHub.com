import { expect, it } from 'vitest';
import * as THREE from 'three';
import {
  LANDING,
  GREEN,
  onStreet,
  bounds,
  avenueFixtures,
  streetPoint,
  DECK,
  EYE,
  advanceJump,
  stepWalker,
  streetAltitude,
  walkPose,
  streetTile,
  tiles,
  CENTRE
} from './streets';
import { streetFlight } from './flight';
import { viewpoint, vertical } from './views';
import { elevation, riverAcross, WORLD } from './world';
import { terrainBand, BANDS } from './terrain';

it('walks through intersections, blocks shortcuts through lots and lands at eye height', () => {
  const p = { ...LANDING };
  stepWalker(p, 0.24, 0);
  expect(p.x - LANDING.x).toBeLessThan(0.019);
  stepWalker(p, 0, CENTRE - p.z);
  stepWalker(p, -0.24, 0);
  expect(p.x).toBeLessThan(LANDING.x - 0.22);
  const { eye } = walkPose(p);
  expect(
    streetAltitude(eye) - elevation(0, riverAcross(0, p.z) + p.x, p.z)
  ).toBeCloseTo(DECK + EYE, 8);
  const jump = { height: 0, velocity: 0 };
  for (let i = 0; i < 30; i++) advanceJump(jump, i === 0 || i === 20, 1 / 60);
  expect(jump.height).toBeCloseTo(0.001174, 5);
  for (let i = 0; i < 60; i++) advanceJump(jump, false, 1 / 60);
  expect(jump.height).toBe(0);
});

it('approaches the pedestrian deck continuously with a level, stationary handoff', () => {
  const shot = viewpoint('basin'),
    end = walkPose(LANDING);
  const q = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().lookAt(shot.eye, shot.aim, vertical(shot.eye))
  );
  const path = streetFlight(shot.eye, q, end, true);
  const eye = shot.eye.clone();
  const rotation = q.clone();
  const previous = eye.clone();
  for (let i = 0; i <= 600; i++) {
    path.sample(i / 600, eye, rotation);
    const u = Math.atan2(eye.x, -eye.y) * WORLD.seaRadius;
    expect(streetAltitude(eye)).toBeGreaterThan(
      Math.max(0, elevation(0, u, eye.z))
    );
    if (i === 600) expect(previous.distanceTo(eye)).toBeLessThan(0.00001);
    previous.copy(eye);
  }
  expect(eye.distanceTo(end.eye)).toBeLessThan(1e-8);
  expect(
    new THREE.Vector3(0, 0, -1)
      .applyQuaternion(rotation)
      .angleTo(end.aim.sub(end.eye))
  ).toBeLessThan(1e-6);
});

it('keeps deck geometry below the walker and the centre stripe above the asphalt', () => {
  const tile = tiles.find((t) => t.row === 3 && t.col === 3)!;
  const g = streetTile(tile);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  const { eye, up } = walkPose(LANDING);
  const hits = new THREE.Raycaster(eye, up.negate()).intersectObject(m);
  // The closest face is the painted centre stripe, 6 cm above the asphalt.
  expect(hits[0]?.distance).toBeCloseTo(EYE - 0.00006, 5);
  expect(hits.some((hit) => Math.abs(hit.distance - EYE) < 0.000005)).toBe(
    true
  );
  g.dispose();
  m.material.dispose();
});

it('limits dense sampling to local bands without opening seams', () => {
  let total = 0;
  let edge: THREE.Vector3[] = [];
  for (let i = 0; i < BANDS; i++) {
    const g = terrainBand(0, i);
    const pos = g.getAttribute('position');
    const start = -WORLD.length / 2 + (i * WORLD.length) / BANDS;
    const next: THREE.Vector3[] = [],
      current: THREE.Vector3[] = [];
    for (let j = 0; j < pos.count; j++) {
      if (pos.getZ(j) === start)
        current.push(new THREE.Vector3().fromBufferAttribute(pos, j));
      if (pos.getZ(j) === start + WORLD.length / BANDS)
        next.push(new THREE.Vector3().fromBufferAttribute(pos, j));
    }
    if (i) {
      const [coarse, dense] =
        edge.length <= current.length ? [edge, current] : [current, edge];
      let k = 1;
      for (const point of dense) {
        while (
          k < coarse.length - 1 &&
          Math.atan2(coarse[k].x, -coarse[k].y) < Math.atan2(point.x, -point.y)
        )
          k++;
        const segment = new THREE.Line3(coarse[k - 1], coarse[k]);
        expect(
          segment
            .closestPointToPoint(point, true, new THREE.Vector3())
            .distanceTo(point)
        ).toBeLessThan(0.000005);
      }
    }
    edge = next;
    total += pos.count;
    g.dispose();
  }
  expect(total).toBeLessThan(235000);
});

it('opens the full three-block greenway while keeping the market and fixtures solid', () => {
  const p = { ...GREEN };
  stepWalker(p, -0.35, 0);
  expect(p.x).toBeCloseTo(GREEN.x - 0.35);
  stepWalker(p, 0.75, 0);
  expect(p.x).toBeCloseTo(bounds.right + 0.017, 3);
  expect(onStreet(bounds.left + 0.12, GREEN.z)).toBe(false);
  expect(avenueFixtures).toHaveLength(960 + 144);
  for (const fixture of avenueFixtures) {
    expect(onStreet(fixture.x, fixture.z)).toBe(false);
    expect(onStreet(fixture.x + 0.002, fixture.z)).toBe(true);
  }
});
it('supports the outer paths and takes the retaining slopes below ground on every edge', () => {
  for (const tile of tiles) {
    const { col, row, x, z } = tile;
    if (col === 4 && row === 8) continue;
    const probes = [];
    if ((col === 0 || col === 4) && row < 8)
      probes.push([x + (col === 0 ? -0.009 : 0.009), z + 0.12]);
    if ((row === 0 || row === 8) && col < 4)
      probes.push([x + 0.12, z + (row === 0 ? -0.009 : 0.009)]);
    if (!probes.length) continue;
    const g = streetTile(tile);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    for (const [u, v] of probes) {
      const eye = streetPoint(u, v, EYE);
      const down = new THREE.Vector3(eye.x, eye.y, 0).normalize();
      const hits = new THREE.Raycaster(eye, down).intersectObject(mesh);
      expect(hits[0]?.distance).toBeCloseTo(EYE + 0.00008, 4);
    }
    const pos = g.getAttribute('position');
    let buried = 0;
    for (let i = 0; i < pos.count; i++) {
      const point = new THREE.Vector3().fromBufferAttribute(pos, i);
      const u = Math.atan2(point.x, -point.y) * WORLD.seaRadius;
      if (streetAltitude(point) < elevation(0, u, point.z) - 0.002) buried++;
    }
    expect(buried).toBeGreaterThanOrEqual(21);
    mesh.material.dispose();
    g.dispose();
  }
});
