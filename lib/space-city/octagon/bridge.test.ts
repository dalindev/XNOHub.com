import { expect, it } from 'vitest';
import { BRIDGE, onBridge } from './bridge';
import { elevation, WORLD } from './world';

it('keeps the full crossing above the curved valley floor on both approaches', () => {
  for (let i = 0; i <= 120; i++) {
    const p = onBridge((i / 120 - 0.5) * BRIDGE.length, 0, 0);
    const across = Math.atan2(p.x, -p.y) * WORLD.seaRadius;
    const clearance =
      WORLD.seaRadius - Math.hypot(p.x, p.y) - elevation(0, across, p.z);
    expect(clearance).toBeGreaterThan(0.028);
  }
});
