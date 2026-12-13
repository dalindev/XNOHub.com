import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { landCentre, windowCentre } from './config';
import { FLOOR_R } from './habitat/frame';
import {
  COLLAR_R,
  HALF_L,
  HULL_R,
  LAKES,
  PETALS,
  RIVERS,
  SUNLIGHT,
  TOWNS,
  VALLEY_HALF_M,
  angleOf,
  inBeam,
  inHullShadow,
  insideAlong,
  reflectOff,
  riverAt,
  riverHalfWidth,
  stripAt,
  sunwardFaceZ,
  townRulesHold,
  valleyLight
} from './exterior-plan';

const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const along = (k: number, f: number) => PETALS[k].hinge.clone().lerp(PETALS[k].tip, f);

describe('the light each valley gets', () => {
  it('runs down onto valley 0 at 32° and on towards the +Z end', () => {
    const d = valleyLight(0);
    expect(d.x).toBeCloseTo(0.078, 3);
    expect(d.y).toBeCloseTo(-0.533, 3);
    expect(d.z).toBeCloseTo(0.843, 3);
    expect(THREE.MathUtils.radToDeg(Math.asin(-d.y))).toBeCloseTo(32.2, 1);
  });

  it('is the same light turned 120° for each next valley', () => {
    const turned = valleyLight(0).applyAxisAngle(new THREE.Vector3(0, 0, 1), landCentre(1));
    expect(valleyLight(1).distanceTo(turned)).toBeLessThan(1e-12);
  });
});

describe('the mirrors', () => {
  it('each turn sunlight into their own valley’s light, standing 16° off the axis', () => {
    for (const p of PETALS) {
      expect(reflectOff(SUNLIGHT, p.normal).distanceTo(p.light)).toBeLessThan(1e-12);
      expect(p.normal.z).toBeLessThan(0);
      expect(THREE.MathUtils.radToDeg(Math.asin(-p.normal.z))).toBeCloseTo(16.3, 0);
      expect(p.along.dot(p.normal)).toBeCloseTo(0, 12);
      expect(p.across.dot(p.normal)).toBeCloseTo(0, 12);
      expect(p.across.dot(p.along)).toBeCloseTo(0, 12);
      expect(p.across.z).toBeCloseTo(0, 12);
    }
  });

  it('send a ray from the middle of the film onto the middle of the valley within a few metres, along its light', () => {
    for (const p of PETALS) {
      const mid = p.corners.reduce((sum, c) => sum.add(c), new THREE.Vector3()).multiplyScalar(0.25);
      const ray = reflectOff(SUNLIGHT, p.normal);
      expect(ray.angleTo(p.light)).toBeLessThan(1e-9);
      const hit = insideAlong(mid, ray);
      expect(hit?.part).toBe('land');
      expect(hit?.strip).toBe(p.valley);
      expect(Math.abs(wrapPi((hit?.angle ?? 0) - landCentre(p.valley))) * FLOOR_R).toBeLessThan(3);
      expect(Math.abs(hit?.z ?? Infinity)).toBeLessThan(HALF_L);
    }
  });

  it('light the whole centre line of the valley, from its sunward end to the inside of the +Z end cap', () => {
    for (const p of PETALS) {
      const tipHit = insideAlong(p.tip, p.light);
      expect(tipHit?.z).toBeCloseTo(-HALF_L, 6);
      // The first 800 m of film, by the hinge, throws its light just past the end of the hull.
      expect(insideAlong(along(p.valley, 0.005), p.light)).toBeNull();
      let reachedCap = false;
      for (let f = 0.02; f <= 1; f += 0.01) {
        const hit = insideAlong(along(p.valley, f), p.light);
        expect(hit).not.toBeNull();
        if (hit?.part === 'cap+') {
          reachedCap = true;
          expect(Math.hypot(hit.point.x, hit.point.y)).toBeLessThan(FLOOR_R);
        } else {
          expect(hit?.part).toBe('land');
          expect(Math.abs(wrapPi((hit?.angle ?? 0) - landCentre(p.valley))) * FLOOR_R).toBeLessThan(3);
        }
      }
      expect(reachedCap).toBe(true);
    }
  });

  it('are about 70 km long and 4 km wide, the tips 55 km sunward and some 20 km out from the axis', () => {
    for (const p of PETALS) {
      expect(p.length / 1000).toBeGreaterThan(68);
      expect(p.length / 1000).toBeLessThan(72);
      expect(p.width).toBeCloseTo(4000, 6);
      expect(p.tip.z / 1000).toBeGreaterThan(-58);
      expect(p.tip.z / 1000).toBeLessThan(-52);
      const out = Math.hypot(p.tip.x, p.tip.y) / 1000;
      expect(out).toBeGreaterThan(19);
      expect(out).toBeLessThan(25);
    }
  });

  it('hinge on the +Z end ring outside their window, clear of the collar and the hull everywhere', () => {
    for (const p of PETALS) {
      expect(p.hinge.z).toBe(HALF_L);
      expect(angleOf(p.hinge.x, p.hinge.y)).toBeGreaterThan(windowCentre(p.window) - Math.PI / 6);
      expect(angleOf(p.hinge.x, p.hinge.y)).toBeLessThan(windowCentre(p.window) + Math.PI / 6);
      for (let i = 0; i <= 20; i++) {
        for (let j = 0; j <= 20; j++) {
          const q = p.corners[0].clone().lerp(p.corners[1], i / 20);
          q.add(p.tip.clone().sub(p.hinge).multiplyScalar(j / 20));
          expect(Math.hypot(q.x, q.y)).toBeGreaterThan(COLLAR_R + 20);
        }
      }
    }
  });

  it('are one shape turned by a third of a turn', () => {
    const turn = new THREE.Matrix4().makeRotationZ(landCentre(1));
    for (let c = 0; c < 4; c++) {
      expect(PETALS[0].corners[c].clone().applyMatrix4(turn).distanceTo(PETALS[1].corners[c])).toBeLessThan(1e-6);
    }
  });

  it('stand in full sunlight, out of the hull’s shadow and each other’s', () => {
    for (const p of PETALS) {
      for (const c of p.corners) expect(inHullShadow(c)).toBe(false);
    }
  });
});

describe('the light round the hull', () => {
  it('leaves the hull’s side and the hub in shadow and the sunward dome in the Sun', () => {
    expect(inHullShadow(new THREE.Vector3(0, -HULL_R - 10, 0))).toBe(true);
    expect(inHullShadow(new THREE.Vector3(0, 0, HALF_L + 2000))).toBe(true);
    expect(inHullShadow(new THREE.Vector3(1000, 0, sunwardFaceZ(1000)))).toBe(false);
    expect(inHullShadow(new THREE.Vector3(0, 0, -HALF_L - 2000))).toBe(false);
  });

  it('throws each mirror’s beam onto its valley, and some of it onto the hull beside the window', () => {
    const p = PETALS[0];
    expect(inBeam(new THREE.Vector3(0, -FLOOR_R, 0), p)).toBe(true);
    expect(inBeam(new THREE.Vector3(0, -FLOOR_R, 9000), p)).toBe(true);
    // The land strip on the far side of the window from the valley's light, 1.1 km wide beside the window's edge.
    const a = windowCentre(p.window) + Math.PI / 6 + 0.1;
    const nearWindow = new THREE.Vector3(HULL_R * Math.sin(a), -HULL_R * Math.cos(a), 0);
    expect(stripAt(a).part).toBe('land');
    expect(inBeam(nearWindow, p)).toBe(true);
    // Not the other side of the hull.
    expect(inBeam(new THREE.Vector3(0, HULL_R, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), windowCentre(1) - Math.PI), PETALS[2])).toBe(false);
  });

  it('names the strips as the inside does: land centred on landCentre, windows on windowCentre', () => {
    for (let i = 0; i < 3; i++) {
      expect(stripAt(landCentre(i))).toEqual({ part: 'land', strip: i });
      expect(stripAt(windowCentre(i))).toEqual({ part: 'window', strip: i });
      expect(stripAt(landCentre(i) + Math.PI / 6 - 1e-6).part).toBe('land');
      expect(stripAt(landCentre(i) + Math.PI / 6 + 1e-6).part).toBe('window');
    }
  });
});

describe('the land seen through the windows', () => {
  it('keeps each river at least 1 km from the valley’s sides', () => {
    expect(RIVERS).toHaveLength(3);
    for (let k = 0; k < 3; k++) {
      for (let z = -HALF_L; z <= HALF_L; z += 25) {
        expect(Math.abs(riverAt(k, z)) + riverHalfWidth(k, z)).toBeLessThan(VALLEY_HALF_M - 1000);
        expect(riverHalfWidth(k, z)).toBeGreaterThanOrEqual(20);
        expect(riverHalfWidth(k, z)).toBeLessThanOrEqual(44);
      }
    }
  });

  it('places four towns in every valley, clear of the river, the lakes, each other and the park', () => {
    for (let k = 0; k < 3; k++) {
      const towns = TOWNS.filter((t) => t.valley === k);
      expect(towns).toHaveLength(4);
      for (const t of towns) {
        expect(t.r).toBeGreaterThanOrEqual(220);
        expect(townRulesHold(t, TOWNS.filter((o) => o !== t))).toBe(true);
      }
    }
    expect(LAKES).toHaveLength(6);
  });
});
