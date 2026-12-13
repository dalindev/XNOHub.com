'use client';

import { Canvas, useFrame } from '@react-three/fiber';
import Link from 'next/link';
import {
  CloudSun,
  Sun,
  Orbit,
  Octagon,
  Map as MapIcon,
  Navigation,
  TrainFront,
  Ship,
  EyeOff,
  Eye
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  isPedestrian,
  destinationFrom,
  destinations,
  type Destination
} from '@/lib/space-city/octagon/views';
import {
  INITIAL_CLIMATE,
  stepClimate,
  type Climate
} from '@/lib/space-city/octagon/climate';
import { GREEN, LANDING } from '@/lib/space-city/octagon/streets';
import { RiceValley } from './rice-valley';
import { Snowfield } from './atlas-ski';
import { StreetWalker } from './atlas-walk';
import { AtlasMap } from './atlas-map';
import { RingLine, Interpark, Locator, type Fix } from './atlas-network';
import { REGIONS, WORLD } from '@/lib/space-city/octagon/world';
import { indexAt, type Trip } from '@/lib/space-city/octagon/network';
import { FreeFlight } from './atlas-fly';
import { AtlasCamera } from './atlas-camera';
import { AtlasEarth } from './atlas-earth';
import AtlasStars from './atlas-stars';
import { AtlasHull } from './atlas-hull';
import { AtlasLandscape } from './atlas-landscape';
import { TidalFalls } from './tidal-falls';
import { TidalHarbour } from './tidal-harbour';
import { FjordExpress } from './fjord-express';
import { AtlasSun, SOLAR_PRESETS, type SolarMode } from './atlas-sun';
import { LocalWeather, WEATHER, type WeatherMode } from './atlas-weather';
import styles from './world-atlas.module.css';

const rates = [0.1, 1, 5, 10, 20, 50, 100];
function CatchmentClock({
  command,
  report
}: {
  command: WeatherMode;
  report: (s: Climate) => void;
}) {
  const state = useRef({ ...INITIAL_CLIMATE });
  const elapsed = useRef(0);
  useFrame((_, delta) => {
    elapsed.current += Math.min(delta, 0.2);
    if (elapsed.current < 0.5) return;
    state.current = stepClimate(
      state.current,
      command,
      (elapsed.current * 24) / 180
    );
    elapsed.current = 0;
    report(state.current);
  });
  return null;
}

function useDestination(initial?: string) {
  const [landed, setLanded] = useState(false);
  const [id, setId] = useState(() => destinationFrom(initial));
  useEffect(() => {
    const sync = () => {
      const next = destinationFrom(
        new URLSearchParams(location.search).get('view')
      );
      if (next !== id) {
        setLanded(false);
        setId(next);
      }
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [id]);
  const travel = useCallback((next: Destination, replace = false) => {
    const url = new URL(location.href);
    if (destinationFrom(url.searchParams.get('view')) === next) return;
    url.searchParams.set('view', next);
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
    setLanded(false);
    setId(next);
  }, []);
  const land = useCallback(() => setLanded(true), []);
  return { id, travel, landed, land };
}

export default function WorldAtlas({ initialView }: { initialView?: string }) {
  const { id, travel, landed, land } = useDestination(initialView);
  const [map, setMap] = useState(false);
  const [trip, setTrip] = useState<Trip>({ from: 0, to: 1, air: false });
  const [remaining, setRemaining] = useState(12);
  const [fix, locate] = useState<Fix>({
    angle: 0,
    radius: WORLD.seaRadius,
    z: 0
  });
  const track = useCallback(
    (next: Fix) => {
      locate((prev) =>
        map || indexAt(prev.angle) !== indexAt(next.angle) ? next : prev
      );
    },
    [map]
  );
  const metro = id === 'metro';
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (
        e.code === 'KeyM' &&
        !e.repeat &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      )
        setMap((m) => !m);
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  function board(next: Trip) {
    setMap(false);
    setTrip(next);
    travel('metro');
  }
  const flying = id === 'fly';
  const [speed, setSpeed] = useState(6000);
  const riding = (metro && !trip.air) || id === 'arrival' || id === 'train';
  const [sun, setSun] = useState<SolarMode>('午后');
  const [weather, setWeather] = useState<WeatherMode>('晴');
  const [hidden, hide] = useState(false);
  const [climate, setClimate] = useState(INITIAL_CLIMATE);
  const phase: WeatherMode =
    climate.precipitation < 0.01
      ? '晴'
      : climate.temperature <= 0
        ? '降雪'
        : '降雨';
  const arrive = useCallback(() => travel('harbour', true), [travel]);
  return (
    <main className={styles.atlas}>
      <Canvas
        shadows={{ type: THREE.PCFShadowMap }}
        dpr={[1, 1.5]}
        camera={{ near: 0.001, far: 550, fov: 59 }}
      >
        <color attach="background" args={['#030812']} />
        <RingLine />
        <Locator report={track} />
        {metro && (
          <Interpark
            key={trip.from + '-' + trip.to + '-' + trip.air}
            trip={trip}
            report={setRemaining}
          />
        )}
        <AtlasStars />
        <AtlasEarth />
        <fogExp2 attach="fog" args={['#819cab', 0.023]} />
        <AtlasSun mode={sun} overcast={weather !== '晴'} />
        <CatchmentClock command={weather} report={setClimate} />
        <LocalWeather weather={phase} />
        <RiceValley />
        <TidalFalls river={climate.river} />
        <TidalHarbour riding={id === 'arrival'} arrival={arrive} />
        <FjordExpress riding={id === 'train'} />
        <AtlasLandscape snow={climate.snow} />
        <AtlasHull signal={WEATHER[weather].signal} />
        <AtlasCamera id={id} land={land} />
        {flying && <FreeFlight speed={speed} setSpeed={setSpeed} />}
        {id === 'ski' ? (
          <Snowfield active={landed} />
        ) : (
          isPedestrian(id) &&
          landed && <StreetWalker origin={id === 'green' ? GREEN : LANDING} />
        )}
      </Canvas>
      {(flying || riding || (isPedestrian(id) && landed)) && (
        <div
          className={styles.pad}
          data-flying={flying}
          hidden={hidden}
          aria-label="移动控制"
        >
          {Object.entries({
            KeyW: '↑',
            KeyA: '←',
            KeyS: '↓',
            KeyD: '→',
            ...(flying
              ? { KeyE: '上升', KeyQ: '下降' }
              : { Space: id === 'ski' ? '重来' : riding ? '起坐' : '跳跃' }),
            ShiftLeft: '加速'
          }).map(([code, label]) => (
            <button type="button" data-motion={code} key={code}>
              {label}
            </button>
          ))}
        </div>
      )}
      {!hidden && (
        <div className={styles.overlay}>
          <header>
            <div className={styles.brand}>
              <Octagon size={30} />
              <div>
                <small>OCTANT　/　0{indexAt(fix.angle) + 1}</small>
                <h1>{REGIONS[indexAt(fix.angle)].name}</h1>
              </div>
            </div>
            <div className={styles.panel}>
              <label>
                <Sun />
                <select
                  aria-label="光照"
                  value={sun}
                  onChange={(e) => setSun(e.target.value as SolarMode)}
                >
                  {['自动', ...Object.keys(SOLAR_PRESETS)].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label>
                <CloudSun />
                <select
                  aria-label="气象中枢"
                  value={weather}
                  onChange={(e) => setWeather(e.target.value as WeatherMode)}
                >
                  {Object.keys(WEATHER).map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <Link href="/?city=park" prefetch={false} title="旧版圆筒空间站">
                经典公园
              </Link>
              <Link href="/" aria-label="返回地球">
                <Orbit />
              </Link>
            </div>
          </header>
          <footer>
            <div className={styles.reading}>
              <span>
                {flying ? (
                  <select
                    className={styles.rate}
                    aria-label="飞行倍速"
                    value={speed}
                    onChange={(e) => {
                      setSpeed(Number(e.target.value));
                      e.target.blur();
                    }}
                  >
                    {!rates.includes(speed / 60) && (
                      <option value={speed}>自定 · {speed} m/s</option>
                    )}
                    {rates.map((n) => (
                      <option key={n} value={n * 60}>
                        {n}× · {n * 60} m/s
                      </option>
                    ))}
                  </select>
                ) : (
                  '八面世界　120 × 80 km'
                )}
              </span>
              <span>
                {metro
                  ? remaining
                    ? (trip.air ? '穿梭机' : '环线列车') +
                      ' → ' +
                      REGIONS[trip.to].name +
                      ' · ' +
                      remaining +
                      ' 秒'
                    : '已到站 · M 换乘 · 选自由飞行离站'
                  : flying
                    ? 'WASD 飞行 · 拖动转向 · E 升 Q 降 · 滚轮调速 · Shift 加速'
                    : id === 'ski'
                      ? landed
                        ? 'W 起滑 · S 刹车 · A/D 转向 · Shift 加速 · 空格重来'
                        : '飞往雪岭…'
                      : isPedestrian(id)
                        ? landed
                          ? 'WASD 移动 · 拖动转向 · 空格跳跃 · Shift 加速'
                          : '飞往中心城区…'
                        : id === 'arrival'
                          ? '进港 · WASD 行走 · F 起身/坐下 · 拖动环视'
                          : id === 'train'
                            ? 'WASD 行走 · F 起身/坐下 · 拖动环视 · 双击回正'
                            : '拖动环视 · 滚轮或双指缩放'}
              </span>
              <span>
                {id === 'ski' ? '城区 ' : ''}
                {climate.temperature.toFixed(1)} °C　{phase}　积雪{' '}
                {climate.snow.toFixed(1)} mm
              </span>
            </div>
            <nav className={styles.panel} aria-label="目的地">
              {(Object.keys(destinations) as Destination[]).map((key) => (
                <button
                  key={key}
                  data-view={key}
                  aria-pressed={key === id}
                  onClick={() => (key === 'metro' ? setMap(true) : travel(key))}
                >
                  {key === 'metro' ? (
                    <MapIcon />
                  ) : key === 'fly' ? (
                    <Navigation />
                  ) : key === 'train' ? (
                    <TrainFront />
                  ) : key === 'arrival' ? (
                    <Ship />
                  ) : null}
                  {key === 'walk' && id === 'walk' && landed
                    ? '街道步行'
                    : destinations[key]}
                </button>
              ))}
            </nav>
          </footer>
        </div>
      )}
      {map && <AtlasMap fix={fix} close={() => setMap(false)} board={board} />}
      <button
        className={styles.toggle}
        onClick={() => hide(!hidden)}
        aria-label={hidden ? '显示界面' : '隐藏界面'}
      >
        {hidden ? <Eye /> : <EyeOff />}
      </button>
    </main>
  );
}
