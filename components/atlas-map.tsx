'use client';
import { useState, useEffect, useRef } from 'react';
import { Plane, TrainFront, X } from 'lucide-react';
import { REGIONS, WORLD } from '@/lib/space-city/octagon/world';
import {
  STEP,
  indexAt,
  THEMES,
  RAIL_RADIUS,
  route,
  type Trip
} from '@/lib/space-city/octagon/network';
import type { Fix } from './atlas-network';
import styles from './world-atlas.module.css';

const point = (a: number, r: number) => [
  240 + Math.sin(a) * r,
  240 + Math.cos(a) * r
];
export function AtlasMap({
  fix,
  close,
  board
}: {
  fix: Fix;
  close: () => void;
  board: (trip: Trip) => void;
}) {
  const from = indexAt(fix.angle);
  const [to, choose] = useState((from + 1) % 8);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const trip = { from, to, air: false };
  const { hops, duration } = route(trip);
  const start = point(from * STEP, 145);
  const end = point(to * STEP, 145);
  const marker = point(
    fix.angle,
    Math.min(166, (145 * fix.radius) / RAIL_RADIUS)
  );
  return (
    <dialog
      ref={dialog}
      className={styles.map}
      onCancel={close}
      aria-label="八面园区总图"
    >
      <header>
        <div>
          <small>OCTANT　/　TRANSIT</small>
          <h2>八面园区总图</h2>
        </div>
        <button aria-label="关闭地图" onClick={close}>
          <X />
        </button>
      </header>
      <div className={styles.mapBody}>
        <svg viewBox="0 0 480 480" aria-label="沿旋转轴观察的园区截面">
          <circle
            cx="240"
            cy="240"
            r="145"
            fill="none"
            stroke="#50778b"
            strokeWidth="3"
          />
          {[45, 90, 120].map((r) => (
            <circle
              key={r}
              cx="240"
              cy="240"
              r={r}
              fill="none"
              stroke="#2f495c"
              strokeDasharray="3 5"
            />
          ))}
          {REGIONS.map(({ name, water }, i) => {
            const a = i * STEP;
            const [x, y] = point(a, 202),
              [sx, sy] = point(a, 145);
            return (
              <g
                key={name}
                data-region={i}
                role="button"
                aria-label={name}
                tabIndex={0}
                onClick={() => choose(i)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    choose(i);
                  }
                }}
              >
                <polygon
                  points={[
                    point(a - 0.5 * STEP, 180),
                    point(a + 0.5 * STEP, 180),
                    point(a + 0.5 * STEP, 126),
                    point(a - 0.5 * STEP, 126)
                  ].join(' ')}
                  fill={i === to ? '#226674' : i === 0 ? water : '#142c40'}
                  stroke={i === to ? '#8af3f9' : '#385469'}
                />
                <line
                  x1="240"
                  y1="240"
                  x2={sx}
                  y2={sy}
                  stroke="#507080"
                  strokeDasharray="2 7"
                />
                <circle
                  cx={sx}
                  cy={sy}
                  r="12"
                  fill={i === to ? '#b7f6ff' : '#112031'}
                  stroke="#95c2d8"
                />
                <text
                  x={sx}
                  y={sy + 4}
                  fontSize="12"
                  textAnchor="middle"
                  fill={i === to ? '#002331' : 'white'}
                >
                  {i + 1}
                </text>
                <text
                  x={x}
                  y={y + 5}
                  textAnchor="middle"
                  fill={i === to ? '#92f4ff' : '#d6e8f0'}
                  fontSize="16"
                >
                  {name}
                </text>
              </g>
            );
          })}
          {hops !== 0 && (
            <path
              d={`M${start} A145 145 0 0 ${hops > 0 ? 0 : 1} ${end}`}
              fill="none"
              pointerEvents="none"
              stroke="#8df4ff"
              strokeWidth="3"
              strokeDasharray="6 4"
            />
          )}
          <text
            x="240"
            y="245"
            textAnchor="middle"
            fill="#94afbf"
            fontSize="14"
          >
            中轴
          </text>
          <circle
            cx={marker[0]}
            cy={marker[1]}
            r="6"
            fill="#ffb24b"
            stroke="white"
            strokeWidth="2"
            pointerEvents="none"
          />
        </svg>
        <section>
          <small>●　当前位置 · 轴向 {fix.z.toFixed(1)} km</small>
          <p>就近上车　{REGIONS[from].name}</p>
          <h2>
            0{to + 1}　{REGIONS[to].name}
          </h2>
          <p>{THEMES[to]}</p>
          <p>
            {to ? '玻璃区 · 环线已通，地景规划中' : '首个开放园区 · 可步行探索'}
          </p>
          <p>
            {hops
              ? `环线 ${Math.abs(hops)} 站 · ${(Math.abs(hops) * STEP * RAIL_RADIUS).toFixed(1)} km`
              : '已在本区，请选择其他站'}
          </p>
          <button disabled={!hops} onClick={() => board(trip)}>
            <TrainFront />
            环线列车 · {duration} 秒
          </button>
          <button
            disabled={!hops}
            onClick={() => board({ ...trip, air: true })}
          >
            <Plane />
            空中穿梭机 · {duration / 2} 秒
          </button>
          <p>点选园区换站 · 行程时间已压缩</p>
        </section>
      </div>
    </dialog>
  );
}
