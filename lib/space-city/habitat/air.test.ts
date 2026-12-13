import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AIR, BEAM_HALF_M, airAlong, beamStretch, setAir } from './air';
import { FLOOR_R } from './frame';
import { SUN_DIR, SUN_STRENGTH } from './light';

const EYE = new THREE.Vector3(0, 41.7, 0);
const UP = new THREE.Vector3(0, 1, 0);
const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const light = () => {
  setAir(SUN_DIR, new THREE.Color(SUN_STRENGTH, SUN_STRENGTH, SUN_STRENGTH), { ambient: new THREE.Color(0.1, 0.12, 0.16) });
};

describe('the park’s air', () => {
  it('turns the black beyond the window overhead into a deep blue sky, a tenth as bright as a sunlit white wall', () => {
    light();
    const sky = airAlong(EYE, UP, 2 * FLOOR_R - 41.7);
    expect(sky.b).toBeGreaterThan(3 * sky.r);
    expect(sky.b).toBeGreaterThan(1.8 * sky.g);
    const white = SUN_STRENGTH / Math.PI;
    expect(luminance(sky) / white).toBeGreaterThan(0.05);
    expect(luminance(sky) / white).toBeLessThan(0.12);
  });

  it('shines overhead with all three beams in the middle of the cylinder and with the valley’s own near the ground', () => {
    light();
    const far = 2 * FLOOR_R - 41.7;
    const own = beamStretch(EYE, UP, far, AIR.suns.value[0]);
    expect(own[0]).toBe(0);
    expect(own[1]).toBeCloseTo(far, 6);
    for (const sun of AIR.suns.value.slice(1)) {
      const [from, to] = beamStretch(EYE, UP, far, sun);
      // The other beams cross the line of sight at 50° and 70° (the suns stand 10° to spinward), centred on the axis.
      const across = Math.abs(sun.x) / Math.hypot(sun.x, sun.y);
      expect(to - from).toBeCloseTo((2 * BEAM_HALF_M) / across, 6);
      expect(to - from).toBeGreaterThan(4000);
      expect(to - from).toBeLessThan(5300);
      expect((from + to) / 2).toBeCloseTo(FLOOR_R - 41.7, 6);
    }
  });

  it('lights the air along the valley floor with the valley’s own beam only', () => {
    light();
    const along = new THREE.Vector3(0, 0, -1);
    expect(beamStretch(EYE, along, 18_000, AIR.suns.value[0])).toEqual([0, 18_000]);
    for (const sun of AIR.suns.value.slice(1)) {
      const [from, to] = beamStretch(EYE, along, 18_000, sun);
      expect(to).toBeLessThanOrEqual(from);
    }
    // A line that leaves the beam is lit only as far as its edge: here 1.3 km out towards the spinward window.
    const [from, to] = beamStretch(EYE, new THREE.Vector3(1, 0, 0), 3000, AIR.suns.value[0]);
    expect(from).toBe(0);
    expect(to).toBeGreaterThan(1000);
    expect(to).toBeLessThan(1600);
  });

  it('fades the far end of the valley, 18 km off, into pale blue haze but leaves it showing', () => {
    light();
    const far = airAlong(EYE, new THREE.Vector3(0, 0, -1), 18_000, new THREE.Color(0.2, 0.2, 0.2));
    const haze = airAlong(EYE, new THREE.Vector3(0, 0, -1), 18_000);
    // More than half of the red still comes through, less of the blue; the haze added is bluer than it is red.
    expect(far.r - haze.r).toBeGreaterThan(0.2 * 0.6);
    expect(far.b - haze.b).toBeLessThan(0.2 * 0.6);
    expect(haze.b).toBeGreaterThan(1.5 * haze.r);
    // Brighter than the sky overhead, as the Earth's horizon is.
    expect(luminance(haze)).toBeGreaterThan(luminance(airAlong(EYE, UP, 2 * FLOOR_R - 41.7)));
  });

  it('glows round the sun and leaves a thing at arm’s length untouched', () => {
    light();
    const at = airAlong(EYE, SUN_DIR, 12_000);
    // The same height in the sky, but up the valley, with the sun behind.
    const away = airAlong(EYE, new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, -SUN_DIR.z), 6_000);
    expect(luminance(at)).toBeGreaterThan(4 * luminance(away));
    const near = airAlong(EYE, UP, 0.7, new THREE.Color(0.5, 0.4, 0.3));
    expect(near.r).toBeCloseTo(0.5, 4);
    expect(near.b).toBeCloseTo(0.3, 4);
  });
});
