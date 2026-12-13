import { expect, it } from 'vitest';
import { INITIAL_CLIMATE, stepClimate, type Climate } from './climate';

const total = (s: Climate) => s.sea + s.river + s.soil + s.snow + s.cloud + s.vapour;

it('keeps the same water budget through rain, freezing, thaw and clear weather', () => {
  let state = { ...INITIAL_CLIMATE };
  for (const command of ['降雨', '降雪', '晴'] as const) {
    state = stepClimate(state, command, 24);
    expect(total(state)).toBeCloseTo(total(INITIAL_CLIMATE), 9);
    for (const store of [state.cloud, state.sea, state.river, state.snow, state.vapour, state.soil]) expect(store).toBeGreaterThanOrEqual(0);
    if (command === '降雪') expect(state.snow).toBeGreaterThan(0);
    if (command === '晴') expect(state.snow).toBe(0);
  }
});

it('waits for the cold front to reach freezing and cannot precipitate from empty stores', () => {
  expect(stepClimate(INITIAL_CLIMATE, '降雪', 0.1).snow).toBe(0);
  const dry = { ...INITIAL_CLIMATE, sea: 0, vapour: 0, cloud: 0, river: 0, soil: 0 };
  expect(stepClimate(dry, '降雪', 6).precipitation).toBe(0);
});
