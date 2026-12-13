import * as THREE from 'three';
import { placeAt } from './frame';
import { inAir } from './shading';
import { SKY_STOPS } from './skyline';
import { WALK, type Walker } from './walker';

const ease = (x: number) => x * x * (3 - 2 * x);

/** A glazed, open-front passenger gondola. Its heading is independent of the passenger's gaze. */
export function makeAirTaxi(scene: THREE.Scene) {
  const cabin = new THREE.Group();
  const geometry = new THREE.BoxGeometry();
  const shell = inAir(new THREE.MeshStandardMaterial({ color: 0xc3cfd2, roughness: 0.35 }));
  const trim = inAir(new THREE.MeshBasicMaterial({ color: 0x76dcff }));
  function panel(x: number, y: number, z: number, w: number, h: number, l: number, material: THREE.Material = shell) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, l);
    cabin.add(mesh);
  }
  panel(0, -0.18, 0, 4.8, 0.3, 6);
  for (const side of [-1, 1]) {
    panel(side * 2.28, 0.38, 0, 0.16, 0.76, 5.9);
    panel(side * 2.28, 0.79, 0, 0.18, 0.05, 5.9, trim);
    panel(side * 2.28, 1.55, -2.8, 0.11, 3.1, 0.16);
  }
  panel(0, 3.1, -2.8, 4.64, 0.12, 0.2);
  cabin.visible = false;
  scene.add(cabin);
  let flight: { u: number; v: number; h: number; elapsed: number; duration: number; stop: number; yaw: number } | null = null;
  let deck = -1;
  return {
    get destination() { return flight ? SKY_STOPS[flight.stop].name : null; },
    get deck() { return deck; },
    board(w: Walker, stop: number) {
      if (flight || !SKY_STOPS[stop]) return;
      const target = SKY_STOPS[stop];
      if (Math.hypot(target.u - w.u, target.v - w.v) < 2) return;
      const yaw = Math.atan2(w.u - target.u, w.v - target.v);
      flight = { u: w.u, v: w.v, h: w.h, elapsed: 0, duration: 18 + Math.hypot(target.u - w.u, target.v - w.v) / 180, stop, yaw };
      w.yaw = yaw;
      w.pitch = -0.12;
      w.du = w.dv = w.dh = 0;
      w.grounded = false;
      deck = -1;
      cabin.visible = true;
    },
    advance(w: Walker, dt: number) {
      if (!flight) return false;
      flight.elapsed += dt;
      const t = Math.min(1, flight.elapsed / flight.duration);
      const target = SKY_STOPS[flight.stop];
      const travel = ease(THREE.MathUtils.clamp((t - 0.22) / 0.56, 0, 1));
      w.u = THREE.MathUtils.lerp(flight.u, target.u, travel);
      w.v = THREE.MathUtils.lerp(flight.v, target.v, travel);
      const cruise = 920;
      w.h = t < 0.22 ? THREE.MathUtils.lerp(flight.h, cruise, ease(t / 0.22))
        : THREE.MathUtils.lerp(cruise, target.h, ease(THREE.MathUtils.clamp((t - 0.78) / 0.22, 0, 1)));
      w.eyeH = w.h + WALK.eyeM;
      placeAt(cabin, w.u, w.v, w.h, flight.yaw);
      if (t === 1) {
        deck = flight.stop === 1 || flight.stop === 2 ? flight.stop : -1;
        w.grounded = true;
        cabin.visible = false;
        flight = null;
      }
      return true;
    },
    dispose() {
      scene.remove(cabin);
      geometry.dispose();
      shell.dispose();
      trim.dispose();
    }
  };
}
