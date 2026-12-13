import * as THREE from 'three';
import { skiPose } from './ski';
import { GREEN, LANDING, walkPose } from './streets';
import { onBridge } from './bridge';
import { PORT_U, PORT_Z, portPoint } from './harbour';
import {
  PADDIES,
  FALLS_Z,
  fallsSurface,
  riverAcross,
  WORLD,
  elevation
} from './world';

export const destinations = {
  metro: '园区地图',
  basin: '群岛全景',
  fly: '自由飞行',
  walk: '降落步行',
  green: '中央绿廊',
  farm: '星穗水田',
  ski: '雪岭滑雪场',
  hull: '八面城',
  ridge: '山脊',
  falls: '瀑布',
  fjord: '峡湾',
  district: '街区',
  city: '城区',
  harbour: '潮汐港',
  stars: '观星',
  train: '乘车',
  arrival: '进港'
} as const;
export type Destination = keyof typeof destinations;
export type Stationary = Exclude<Destination, 'train' | 'arrival' | 'metro'>;

export function isPedestrian(
  id: Destination | null
): id is 'walk' | 'green' | 'ski' {
  return id === 'walk' || id === 'green' || id === 'ski';
}

export function destinationFrom(value?: string | null): Destination {
  return value && Object.hasOwn(destinations, value)
    ? (value as Destination)
    : 'basin';
}

export function viewpoint(id: Stationary) {
  const at = portPoint;
  const u = riverAcross(0, -8);
  const waterfall = riverAcross(0, FALLS_Z);
  const shot = (eye: THREE.Vector3, aim: THREE.Vector3) => ({ eye, aim });
  switch (id) {
    case 'farm':
      return shot(
        at(PADDIES.u - 0.16, PADDIES.z - 0.05, PADDIES.h + 0.0045),
        at(PADDIES.u + 0.08, PADDIES.z - 0.234, PADDIES.h + 0.046)
      );
    case 'ski':
      return skiPose(0, 0);
    case 'green':
      return walkPose(GREEN);
    case 'walk':
      return walkPose(LANDING);
    case 'fly':
    case 'basin':
      return shot(at(4.2, 23.9, 2.55), at(1.5, 9, 2.45));
    case 'hull':
      return shot(new THREE.Vector3(88, 56, 137), new THREE.Vector3());
    case 'harbour':
      return shot(
        at(PORT_U - 1.72, PORT_Z - 1.32, 0.71),
        at(PORT_U - 0.05, PORT_Z, 0.075)
      );
    case 'fjord':
      return shot(onBridge(-1.04, 0.41, 0.91), onBridge(0.22, -0.12, 0));
    case 'district':
      return shot(at(u + 0.6, -6.85, 1.52), at(u + 1.94, -8, 0.83));
    case 'falls':
      return shot(
        at(waterfall + 0.18, FALLS_Z + 0.26, fallsSurface(FALLS_Z) + 0.095),
        at(waterfall, FALLS_Z + 0.022, fallsSurface(FALLS_Z) - 0.042)
      );
    case 'city':
      return shot(
        at(u + 1.32, -7.64, elevation(0, u + 1.32, -7.64) + 0.067),
        at(u + 2.04, -8, 0.91)
      );
    case 'ridge':
      return shot(at(5.5, -10, elevation(0, 5.5, -10) + 1.1), at(0, -3, 1.6));
    case 'stars':
      return shot(at(1, 24, 0.45), at(-1.4, 10, 6.7));
  }
}

/** The local vertical always points at the spin axis inside the hull. */
export function vertical(p: THREE.Vector3, out = new THREE.Vector3()) {
  if (
    Math.hypot(p.x, p.y) > WORLD.apothem + 2 ||
    Math.abs(p.z) > WORLD.length / 2
  )
    return out.set(0, 1, 0);
  return out.set(-p.x, -p.y, 0).normalize();
}
