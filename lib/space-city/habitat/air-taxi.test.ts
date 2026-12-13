import { Scene } from 'three';
import { expect, it } from 'vitest';
import { makeAirTaxi } from './air-taxi';
import { SKY_STOPS } from './skyline';
import { newWalker, WALK } from './walker';

it('lands a passenger on each sky deck and returns them to walking height in the park', () => {
  const scene = new Scene();
  const taxi = makeAirTaxi(scene);
  const w = newWalker(0, 6, { heightAt: () => SKY_STOPS[0].h, blockersNear: () => [] });
  for (const stop of [1, 2, 3, 0]) {
    const target = SKY_STOPS[stop];
    taxi.board(w, stop);
    taxi.board(w, (stop + 1) % SKY_STOPS.length);
    expect(taxi.destination).toBe(target.name);
    for (let frame = 0; frame < 3600 && taxi.destination; frame++) taxi.advance(w, 1 / 60);
    expect(w.u).toBeCloseTo(target.u);
    expect(w.v).toBeCloseTo(target.v);
    expect(w.eyeH).toBeCloseTo(target.h + WALK.eyeM);
    expect(w.grounded).toBe(true);
    expect(taxi.deck).toBe(stop === 1 || stop === 2 ? stop : -1);
  }
  taxi.dispose();
  expect(scene.children).toHaveLength(0);
});
