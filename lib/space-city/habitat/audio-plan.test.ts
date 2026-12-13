import { describe, expect, it } from 'vitest';
import {
  EAR_M,
  FALL_POOL,
  STEP_M,
  STEP_TONES,
  airCutoff,
  birdGain,
  fallGain,
  fallHidden,
  footfall,
  gustAt,
  lapGain,
  leafiness,
  nearestShore,
  nearestStream,
  spreadGain,
  stepKind,
  stepTone,
  streamHidden,
  toHead,
  windAt,
  type StepTone
} from './audio-plan';
import { PARK, inStream, insideWater, surfaceAt } from './park';

const dB = (g: number) => 20 * Math.log10(g);
const distance = (u: number, v: number, h: number, s: { u: number; v: number; h: number }) => Math.hypot(s.u - u, s.v - v, s.h - h);

describe('how sound fades with distance', () => {
  it('holds the fall steady within 8 m, then loses 6 dB for each doubling', () => {
    expect(fallGain(3)).toBeCloseTo(fallGain(8), 6);
    expect(dB(fallGain(16)) - dB(fallGain(32))).toBeCloseTo(6.02, 0);
    expect(dB(fallGain(8)) - dB(fallGain(16))).toBeCloseTo(6.02, 1);
  });

  it('never lets the fall drop below a faint hush, 36 dB down', () => {
    expect(dB(fallGain(5000))).toBeCloseTo(-36, 1);
    expect(dB(fallGain(250))).toBeGreaterThan(-36);
  });

  it('hears the fall at least 20 dB louder on the slab bridge than on the promenade', () => {
    const ear = (u: number, v: number, h: number) => fallGain(distance(u, v, h + EAR_M, FALL_POOL));
    const bridge = ear(4, PARK.bridge.v, PARK.bridge.deckH);
    const promenade = ear(PARK.spawn.u, PARK.spawn.v, PARK.plateauH);
    expect(dB(bridge) - dB(promenade)).toBeGreaterThan(20);
    expect(dB(bridge)).toBeGreaterThan(-6);
  });

  it('makes a stream a line of sound: 3 dB a doubling near it, 6 dB far off', () => {
    expect(dB(spreadGain(3, 1.5, 12)) - dB(spreadGain(6, 1.5, 12))).toBeCloseTo(3.01, 1);
    expect(dB(spreadGain(13, 1.5, 12)) - dB(spreadGain(26, 1.5, 12))).toBeGreaterThan(5.9);
  });

  it('gives a bird its full level a metre away and loses a little more than the spreading beyond 20 m', () => {
    expect(birdGain(1)).toBeCloseTo(1, 6);
    expect(dB(birdGain(10))).toBeCloseTo(-20, 1);
    expect(dB(birdGain(100))).toBeLessThan(-40 - 2);
  });

  it('dulls a sound with distance as the air takes the treble: 8 kHz at 30 m, about 3.4 kHz at 125 m', () => {
    expect(airCutoff(30)).toBeCloseTo(8000, -1);
    expect(airCutoff(125)).toBeGreaterThan(3000);
    expect(airCutoff(125)).toBeLessThan(3800);
    expect(airCutoff(2)).toBe(18000);
    for (let d = 1; d < 400; d *= 1.5) expect(airCutoff(d * 1.5)).toBeLessThanOrEqual(airCutoff(d));
  });
});

describe('where a sound lies round the head', () => {
  const at = [0, 0, 0];
  it('puts what is ahead in front, whichever way the visitor faces', () => {
    // Facing down the valley (−v), a sound 10 m down it is ahead.
    toHead(0, -10, 0, 0, at);
    expect(at[0]).toBeCloseTo(0, 9);
    expect(at[2]).toBeCloseTo(-10, 9);
    // Facing into the park (+v), the fall is ahead.
    toHead(0, 13, 0, Math.PI, at);
    expect(at[0]).toBeCloseTo(0, 9);
    expect(at[2]).toBeCloseTo(-13, 9);
  });

  it('puts the fall on the left after a quarter turn to the left on the bridge, and on the right after one to the right', () => {
    toHead(FALL_POOL.u - 4, FALL_POOL.v - PARK.bridge.v, 0, Math.PI / 2, at);
    expect(at[0]).toBeLessThan(-10);
    expect(Math.abs(at[2])).toBeLessThan(1e-6);
    toHead(FALL_POOL.u - 4, FALL_POOL.v - PARK.bridge.v, 0, -Math.PI / 2, at);
    expect(at[0]).toBeGreaterThan(10);
  });

  it('keeps height as height and distance as distance', () => {
    toHead(3, -4, 12, 0.7, at);
    expect(at[1]).toBe(12);
    expect(Math.hypot(at[0], at[2])).toBeCloseTo(5, 9);
  });
});

describe('the water and the rock', () => {
  it('finds the stream on its own water', () => {
    const spot = { u: 0, v: 0, h: 0 };
    for (const [u, v] of [[20, 140], [0, 130], [12, 150], [-5, 160]]) {
      nearestStream(u, v, spot);
      expect(inStream(spot.u, spot.v)).toBeGreaterThanOrEqual(0);
    }
  });

  it('finds the pond’s edge: the distance to it, positive on land, and a point on it', () => {
    const spot = { u: 0, v: 0, h: 0 };
    const onLand = nearestShore(-6, 55, spot);
    expect(onLand).toBeGreaterThan(3);
    expect(Math.abs(insideWater(spot.u, spot.v))).toBeLessThan(0.3);
    expect(nearestShore(-6, 84, spot)).toBeLessThan(-5);
    expect(spot.h).toBeCloseTo(PARK.waterH + 0.05, 6);
  });

  it('laps fully at the water’s edge and not at all 6 m from it', () => {
    expect(lapGain(0.5)).toBe(1);
    expect(lapGain(6)).toBe(0);
    expect(lapGain(3)).toBeGreaterThan(0);
    expect(lapGain(3)).toBeLessThan(1);
  });

  it('hides the pool behind the crag only from above and behind the lip, and the stream only from below it', () => {
    const lip = PARK.stream.lip;
    expect(fallHidden(4, PARK.bridge.v, PARK.bridge.deckH + EAR_M)).toBe(0);
    expect(fallHidden(PARK.spawn.u, PARK.spawn.v, PARK.plateauH + EAR_M)).toBe(0);
    expect(fallHidden(lip.u + 2, lip.v + 10, lip.h + 3 + EAR_M)).toBeGreaterThan(0.9);
    expect(streamHidden(4, PARK.bridge.v, PARK.bridge.deckH + EAR_M)).toBeGreaterThan(0.9);
    expect(streamHidden(lip.u + 2, lip.v + 10, lip.h + 3 + EAR_M)).toBe(0);
  });
});

describe('the wind', () => {
  it('rustles most in the planting strip and in the groves, and a little everywhere', () => {
    expect(leafiness(-30, 9, 'planting')).toBe(1);
    expect(leafiness(-41, 29, surfaceAt(-41, 29))).toBeGreaterThan(0.9);
    const open = leafiness(-20, 70, surfaceAt(-20, 70));
    expect(open).toBeGreaterThanOrEqual(0.15);
    expect(open).toBeLessThan(0.5);
    expect(leafiness(PARK.spawn.u, PARK.spawn.v, 'paving')).toBeGreaterThan(open);
  });

  it('gusts between 0.1 and 1, and blows between a quarter and full strength', () => {
    let lo = 1;
    let hi = 0;
    for (let t = 0; t < 600; t += 0.37) {
      const g = gustAt(-6, 30, t, 1.6, 0.7);
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
      const w = windAt(-6, 30, t, 1.6, 0.7);
      expect(w).toBeGreaterThanOrEqual(0.25 - 1e-9);
      expect(w).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(lo).toBeLessThan(0.2);
    expect(hi).toBeGreaterThan(0.9);
  });
});

describe('footsteps', () => {
  it('falls twice to each 1.5 m stride, the first where the view’s bob is lowest', () => {
    expect(STEP_M).toBe(0.75);
    expect(footfall(0)).toBe(-1);
    expect(footfall(0.374)).toBe(-1);
    expect(footfall(0.375)).toBe(0);
    expect(footfall(1.124)).toBe(0);
    expect(footfall(1.125)).toBe(1);
    expect(footfall(0.375 + 1.5 * 10)).toBe(20);
  });

  it('sounds of what is underfoot', () => {
    expect(stepKind('paving', 0)).toBe('stone');
    expect(stepKind('steps', 0)).toBe('stone');
    expect(stepKind('gravel', 0)).toBe('gravel');
    expect(stepKind('lawn', 0)).toBe('grass');
    expect(stepKind('planting', 0)).toBe('grass');
    expect(stepKind('bank', 0)).toBe('grass');
    expect(stepKind('rock', 0)).toBe('rock');
    // On the slab bridge the plan says water, but there is no water on the slab.
    expect(stepKind('water', 0)).toBe('stone');
    expect(stepKind('water', 0.3)).toBe('wade');
    expect(stepKind('lawn', 0.1)).toBe('wade');
  });

  it('gives each surface its own sound: stone clicks, gravel crunches, grass is soft and dark, rock is hard and bright, water sloshes', () => {
    const t = STEP_TONES;
    expect(t.rock.tapHz).toBeGreaterThan(t.stone.tapHz);
    expect(t.rock.tap).toBeGreaterThan(t.stone.tap);
    expect(t.gravel.crackle).toBeGreaterThan(0.8);
    expect(t.gravel.grit).toBeGreaterThan(t.stone.grit * 5);
    expect(t.grass.tap).toBeLessThan(0.1);
    expect(t.grass.thudHz).toBeLessThan(t.stone.thudHz);
    expect(t.wade.slide).toBeLessThan(0.6);
    expect(t.wade.gritDecay).toBeGreaterThan(t.gravel.gritDecay);
  });

  it('varies each step a little, the same way every time, and is louder and brighter running', () => {
    const a = stepTone('stone', 7, 1.6, false, {} as StepTone);
    const again = stepTone('stone', 7, 1.6, false, {} as StepTone);
    const b = stepTone('stone', 8, 1.6, false, {} as StepTone);
    expect(again).toEqual(a);
    expect(b.tapHz).not.toBe(a.tapHz);
    expect(Math.abs(dB(b.thud) - dB(a.thud))).toBeLessThan(3.1);
    const run = stepTone('stone', 7, 4.6, false, {} as StepTone);
    expect(dB(run.thud) - dB(a.thud)).toBeGreaterThan(5);
    expect(run.tapHz).toBeGreaterThan(a.tapHz * 1.3);
    expect(run.toeDelay).toBeLessThan(a.toeDelay);
    const stroll = stepTone('stone', 7, 0.6, false, {} as StepTone);
    expect(stroll.thud).toBeLessThan(a.thud);
  });
});
