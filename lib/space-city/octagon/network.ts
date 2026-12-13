import { REGIONS, WORLD } from './world';

export const STEP = (2 * Math.PI) / REGIONS.length;
export const RAIL_RADIUS = WORLD.seaRadius - 0.68;
export const RAIL_Z = 32;
export const THEMES = [
  '港湾都市 · 瀑布列车',
  '悬崖聚落 · 峡谷电车',
  '冰川山城 · 高山雪场',
  '雨林树冠 · 云雾栈道',
  '浅海浮城 · 帆船港',
  '航天船坞 · 轴心升降梯',
  '农业梯田 · 山村集市',
  '暗夜湖城 · 天文台'
];
export type Trip = { from: number; to: number; air: boolean };
export const indexAt = (angle: number) =>
  ((Math.round(angle / STEP) % 8) + 8) % 8;
export function route({ from, to, air }: Trip) {
  const hops = ((to - from + 12) % 8) - 4;
  const duration = Math.max(1, Math.abs(hops)) * (air ? 6 : 12);
  return {
    hops,
    duration,
    sample(elapsed: number) {
      const t = Math.min(1, Math.max(0, elapsed / duration));
      const blend = t * t * (3 - 2 * t);
      const lift = air ? Math.sin(t * Math.PI) ** 2 : 0;
      return {
        angle: (from + hops * blend) * STEP,
        radius: RAIL_RADIUS - 8 * lift - (air ? 0.08 : 0),
        z: RAIL_Z - 24 * lift - (air ? 0.12 : 0),
        done: t === 1
      };
    }
  };
}
