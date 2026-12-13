import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SPACE_CITY } from '@/lib/space-city/config';
import {
  ANCHOR_ANGLE,
  FLOOR_R,
  PARK_ANCHOR,
  STRIP_HALF_M,
  bendGeometry,
  coriolisDrift,
  gravityAt,
  hullAlong,
  matrixAt,
  parkToHull,
  parkToScene,
  placeAt,
  toPark,
  toUnrolled,
  upAt
} from './frame';

const D2R = Math.PI / 180;
const axisDistance = (p: THREE.Vector3) => Math.hypot(p.x, p.y - FLOOR_R);

describe('the park frame on the inside of the hull', () => {
  it('has its origin on the ground, with up towards the axis 3,960 m overhead', () => {
    expect(toPark(0, 0, 0).length()).toBe(0);
    expect(upAt(0).distanceTo(new THREE.Vector3(0, 1, 0))).toBe(0);
    expect(FLOOR_R).toBe(3960);
    expect(axisDistance(toPark(500, -200, 0))).toBeCloseTo(FLOOR_R, 9);
    expect(axisDistance(toPark(-900, 40, 25))).toBeCloseTo(FLOOR_R - 25, 9);
  });

  it('goes to unrolled coordinates and back, all the way round', () => {
    for (const [u, v, h] of [[0, 0, 0], [120, -340, 1.7], [-2500, 800, 30], [6000, -9000, 400], [-11000, 0, 3900]]) {
      const back = toUnrolled(toPark(u, v, h));
      expect(back.u).toBeCloseTo(u, 6);
      expect(back.v).toBeCloseTo(v, 9);
      expect(back.h).toBeCloseTo(h, 6);
    }
  });

  it('keeps true distances on the ground: 100 m along the ground is 100 m of arc', () => {
    const a = toPark(0, 0, 0);
    const b = toPark(100, 0, 0);
    // The chord is shorter than the arc by 2.7 mm over 100 m.
    expect(100 - a.distanceTo(b)).toBeGreaterThan(0.002);
    expect(100 - a.distanceTo(b)).toBeLessThan(0.003);
    expect(toPark(0, 100, 0).distanceTo(a)).toBeCloseTo(100, 9);
  });

  it('curls the ground up: 1.3 m at 100 m, 80 m at the window 800 m away, and overhead at the far side', () => {
    expect(toPark(100, 0, 0).y).toBeCloseTo(1.26, 2);
    const toWindow = STRIP_HALF_M - PARK_ANCHOR.sM;
    expect(toWindow).toBeCloseTo(803.5, 0);
    expect(toPark(toWindow, 0, 0).y).toBeCloseTo(81.2, 0);
    expect(toPark(Math.PI * FLOOR_R, 0, 0).y).toBeCloseTo(2 * FLOOR_R, 6);
  });

  it('stands things upright: their own +Y points at the axis', () => {
    const post = placeAt(new THREE.Object3D(), 700, -50, 2, 1.1);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(post.quaternion);
    expect(up.distanceTo(upAt(700))).toBeLessThan(1e-12);
    expect(post.position.distanceTo(toPark(700, -50, 2))).toBe(0);
    const m = matrixAt(700, -50, 2, 1.1, 3);
    const top = new THREE.Vector3(0, 1, 0).applyMatrix4(m);
    expect(top.distanceTo(toPark(700, -50, 5))).toBeLessThan(1e-9);
  });

  it('bends a flat drawing onto the hull, normals and all', () => {
    const lawn = new THREE.PlaneGeometry(400, 300, 8, 6).rotateX(-Math.PI / 2);
    bendGeometry(lawn);
    const pos = lawn.getAttribute('position');
    const nor = lawn.getAttribute('normal');
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      n.fromBufferAttribute(nor, i);
      // Vertices are kept as 32-bit floats: good to a few micrometres this near the origin.
      expect(axisDistance(p)).toBeCloseTo(FLOOR_R, 4);
      expect(n.distanceTo(upAt(toUnrolled(p).u))).toBeLessThan(1e-6);
    }
    expect(lawn.boundingBox!.max.y).toBeCloseTo(toPark(200, 0, 0).y, 3);
  });
});

describe('spin gravity', () => {
  it('is 0.99 g on the ground and fades towards the axis', () => {
    expect(gravityAt(0) / 9.80665).toBeGreaterThan(0.985);
    expect(gravityAt(0) / 9.80665).toBeLessThan(0.995);
    expect(gravityAt(FLOOR_R)).toBe(0);
    expect(gravityAt(20) / gravityAt(0)).toBeCloseTo(1 - 20 / FLOOR_R, 12);
  });

  it('lets falling water land against the spin: 0.6 m for a 12 m fall', () => {
    expect(coriolisDrift(12)).toBeGreaterThan(0.55);
    expect(coriolisDrift(12)).toBeLessThan(0.68);
    expect(coriolisDrift(1)).toBeLessThan(0.02);
  });
});

describe('the park on the hull', () => {
  it('sits on land strip 0, 1,270 m spinward of its centre line, 6 km from the middle', () => {
    const m = parkToHull();
    const origin = new THREE.Vector3().applyMatrix4(m);
    expect(Math.hypot(origin.x, origin.y)).toBeCloseTo(FLOOR_R, 6);
    expect(origin.z).toBe(PARK_ANCHOR.zM);
    expect(Math.atan2(origin.x, -origin.y)).toBeCloseTo(ANCHOR_ANGLE, 12);
    expect(ANCHOR_ANGLE / D2R).toBeCloseTo(18.4, 1);
    // Up in the park is towards the hull's axis.
    const up = new THREE.Vector3(0, 1, 0).transformDirection(m);
    expect(up.dot(new THREE.Vector3(-origin.x, -origin.y, 0).normalize())).toBeCloseTo(1, 12);
    // Spinward: the way a point of the hull moves when the hull turns by +angle about its Z.
    const spinward = new THREE.Vector3(1, 0, 0).transformDirection(m);
    const moved = origin.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), 1e-6).sub(origin).normalize();
    expect(spinward.dot(moved)).toBeCloseTo(1, 6);
  });

  it('puts a point of the park in the scene 520 km up, a metre a metre', () => {
    const pos = new THREE.Vector3(0, 1 + SPACE_CITY.altitudeKm / 6371, 0);
    const up = new THREE.Vector3(0, 1, 0);
    const fwd = new THREE.Vector3(0, 0, 1);
    const side = new THREE.Vector3().crossVectors(up, fwd);
    const m = parkToScene(pos, side, up, fwd, 0.7);
    const a = new THREE.Vector3(0, 1.7, 0).applyMatrix4(m);
    const b = new THREE.Vector3(3, 1.7, 4).applyMatrix4(m);
    expect(a.distanceTo(b) * 6_371_000).toBeCloseTo(5, 6);
    // Never farther from the hull's centre than the corner of the cylinder.
    expect(a.distanceTo(pos) * 6_371_000).toBeLessThan(Math.hypot(FLOOR_R, 12_000));
    expect(a.distanceTo(pos) * 6_371_000).toBeGreaterThan(FLOOR_R - 2);
  });
});

describe('what a line of sight meets', () => {
  const eye = new THREE.Vector3(0, 1.7, 0);
  const look = (elevDeg: number, towardsSpin: number, alongAxis = 0) => {
    const e = elevDeg * D2R;
    const flat = new THREE.Vector3(towardsSpin, 0, alongAxis).normalize().multiplyScalar(Math.cos(e));
    return hullAlong(eye, new THREE.Vector3(flat.x, Math.sin(e), flat.z));
  };

  it('finds the window 800 m spinward low in the sky, land above it, then the window overhead', () => {
    // Round the hull, a point α away appears α/2 above the level: the near window spans 5.8° to 35.8°.
    expect(look(3, 1).part).toBe('land');
    expect(look(3, 1).strip).toBe(0);
    expect(look(20, 1)).toMatchObject({ part: 'window', strip: 0 });
    expect(look(50, 1)).toMatchObject({ part: 'land', strip: 1 });
    expect(look(80, 1)).toMatchObject({ part: 'window', strip: 1 });
    expect(look(90, 1).dist).toBeCloseTo(2 * FLOOR_R - 1.7, 3);
    // Against the spin: our own strip to 24°, then the far window, then land again.
    expect(look(10, -1)).toMatchObject({ part: 'land', strip: 0 });
    expect(look(40, -1)).toMatchObject({ part: 'window', strip: 2 });
    expect(look(70, -1)).toMatchObject({ part: 'land', strip: 2 });
  });

  it('meets the end caps along the valley: 6 km behind, 18 km ahead', () => {
    const ahead = look(2, 0, -1);
    expect(ahead.part).toBe('cap');
    expect(ahead.dist).toBeGreaterThan(18_000);
    expect(ahead.dist).toBeLessThan(18_020);
    const behind = look(2, 0, 1);
    expect(behind.part).toBe('cap');
    expect(behind.dist).toBeCloseTo(6000 / Math.cos(2 * D2R), 0);
  });
});
