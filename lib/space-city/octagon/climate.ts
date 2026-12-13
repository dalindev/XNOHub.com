/** A representative catchment, with all water stores expressed as mm over the same area.
 * One mm over a square kilometre is 1000 cubic metres. The sea store is the active
 * surface reservoir, rather than the full ocean depth. Temperatures are degrees Celsius.
 */
export const INITIAL_CLIMATE = { temperature: 7, vapour: 7, cloud: 1.5, soil: 4, snow: 0, river: 0.7, sea: 60, precipitation: 0 };
export type Climate = typeof INITIAL_CLIMATE;
export type WeatherCommand = '晴' | '降雨' | '降雪';

export function stepClimate(state: Climate, command: WeatherCommand, hours: number): Climate {
  if (!Number.isFinite(hours) || hours <= 0) return state;
  const s = { ...state };
  const target = command === '降雪' ? -5 : command === '降雨' ? 8 : 14;
  // Substeps keep transfers bounded, even when the presentation clock runs quickly.
  let remaining = hours;
  while (remaining > 1e-8) {
    const dt = Math.min(remaining, 1 / 12);
    remaining -= dt;
    s.temperature += (target - s.temperature) * (1 - Math.exp(-dt / 1.25));
    const evaporated = Math.min(s.sea, (command === '晴' ? 0.22 : 0.07) * dt);
    s.sea -= evaporated;
    s.vapour += evaporated;
    const condensed = Math.min(s.vapour, command === '晴' ? 0 : 1.25 * dt);
    s.vapour -= condensed;
    s.cloud += condensed;
    const dispersed = command === '晴' ? Math.min(s.cloud, 0.8 * dt) : 0;
    s.cloud -= dispersed;
    s.vapour += dispersed;
    const precip = Math.min(s.cloud, (command === '晴' ? 0 : 1.8) * dt);
    s.precipitation = precip / dt;
    s.cloud -= precip;
    if (s.temperature <= 0) s.snow += precip;
    else s.soil += precip;
    const melt = Math.min(s.snow, Math.max(0, s.temperature) * 0.14 * dt);
    s.snow -= melt;
    s.soil += melt;
    const runoff = s.soil * (1 - Math.exp(-dt / 7));
    s.soil -= runoff;
    s.river += runoff;
    const discharge = s.river * (1 - Math.exp(-dt / 3));
    s.river -= discharge;
    s.sea += discharge;
  }
  return s;
}
