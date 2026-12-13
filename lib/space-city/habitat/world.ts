import * as THREE from 'three';
import { parkToScene, toPark, uprightAt } from './frame';
import { makeFurniture } from './furniture';
import { makeLife } from './life';
import { makeLights, SUN_DIR, SUN_STRENGTH, type Quality } from './light';
import { PARK, boundaryBlockers, groundAt, waterDepthAt } from './park';
import { makePlants } from './plants';
import { makeRock } from './rock';
import { HAB } from './shading';
import { PORTAL, makeShell } from './shell';
import { makeSkyline } from './skyline';
import { makeTerrain } from './terrain';
import { makeWater } from './water';
import { indexBlockers, viewSway, type Blocker, type WalkGround, type Walker } from './walker';

// The park as a scene of its own, in metres (see ./frame), put together from
// modules: the ground, the cylinder round it, and whatever stands in the park.
// It has its own camera; the main scene, in Earth radii, is drawn from a
// matching eye for the view out of the windows (./render).

export interface HabitatFrame {
  /** Seconds since the last frame, and since the park was opened. */
  dt: number;
  time: number;
  camera: THREE.PerspectiveCamera;
  /** The eye, unrolled (m). */
  u: number;
  v: number;
  h: number;
}

export interface HabitatModule {
  name: string;
  object: THREE.Object3D;
  /** Solid things the visitor walks round. */
  blockers?: Blocker[];
  /**
   * Once, before the first frame, with the renderer: for anything that must be drawn to be made (baked textures),
   * or fetched (models). A promise keeps the park from opening until it settles (or a time limit passes).
   */
  prepare?(gl: THREE.WebGLRenderer): void | Promise<void>;
  update?(frame: HabitatFrame): void;
  dispose(): void;
}

export interface HabitatContext {
  quality: Quality;
  /** The sunlight at the park and the light of the sky, as colours with their strength, for shaders that light themselves. */
  sunLight: THREE.Color;
  skyLight: THREE.Color;
  /** Towards the park's sun (park frame, unit length). It does not move. */
  sunDir: THREE.Vector3;
}

export type ModuleFactory = (ctx: HabitatContext) => HabitatModule;

/** The longest the park waits for its modules to bake or fetch what they need before it opens anyway (ms). */
const PREPARE_MAX_MS = 20_000;

/** What the park is made of, in drawing order, each with what to call it while it is being made. */
const PARTS: [string, ModuleFactory][] = [
  ['the cylinder', makeShell],
  ['the skyline', makeSkyline],
  ['the ground', makeTerrain],
  ['the rock', makeRock],
  ['the water', makeWater],
  ['the planting', makePlants],
  ['what is built', makeFurniture],
  ['what lives there', makeLife]
];

/**
 * The park with nothing in it yet: its scene, its eye and its light. `addNext`
 * then makes one part at a time (each can take a second of work), so whoever
 * is opening the park can let the page draw in between; `makeHabitat` makes
 * them all at once. `extra` parts are made after the park's own: a new one is
 * tried out that way before it joins them (see app/dev/habitat-lab).
 */
export function openHabitat(quality: Quality = 'high', extra: readonly (readonly [string, ModuleFactory])[] = []) {
  const parts = [...PARTS, ...extra];
  const scene = new THREE.Scene();
  scene.name = 'habitat';
  // 12 cm to 40 km: the depth buffer is a reversed float one (see ./render).
  const camera = new THREE.PerspectiveCamera(62, 1, 0.12, 40000);
  camera.name = 'habitat-eye';

  const lights = makeLights(quality);
  scene.add(lights.sun, lights.sky);
  const ctx: HabitatContext = {
    quality,
    sunLight: lights.colour.clone().multiplyScalar(SUN_STRENGTH),
    skyLight: lights.sky.color.clone().multiplyScalar(lights.sky.intensity),
    sunDir: SUN_DIR
  };

  const modules: HabitatModule[] = [];
  let made = 0;
  // Until everything stands, only the park's edge stops the walker.
  const ground: WalkGround = { heightAt: groundAt, waterDepthAt, blockersNear: indexBlockers(boundaryBlockers()) };

  const frame: HabitatFrame = { dt: 0, time: 0, camera, u: 0, v: 0, h: 0 };
  let environment: THREE.WebGLRenderTarget | null = null;
  const sway: [number, number] = [0, 0];
  const turn = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  return {
    scene,
    camera,
    lights,
    ground,
    modules,
    quality,
    /** How many parts the park is made of, and what the next one to make is called (null when all are made). */
    parts: parts.length,
    get pending(): string | null {
      return made < parts.length ? parts[made][0] : null;
    },
    /** Make the next part. False once there is nothing left to make. */
    addNext() {
      if (made >= parts.length) return false;
      const [name, make] = parts[made++];
      // One part failing to build must not take the park with it.
      try {
        const m = make(ctx);
        modules.push(m);
        scene.add(m.object);
      } catch (e) {
        console.error(`habitat: ${name} failed`, e);
      }
      if (made === parts.length) {
        ground.blockersNear = indexBlockers([...boundaryBlockers(), ...modules.flatMap((m) => m.blockers ?? [])]);
      }
      return true;
    },
    /** Put the eye where the walker's is, looking where they look. */
    placeEye(w: Walker) {
      viewSway(w, sway);
      const u = w.u + Math.cos(w.yaw) * sway[0];
      const v = w.v - Math.sin(w.yaw) * sway[0];
      const h = w.eyeH + sway[1];
      toPark(u, v, h, camera.position);
      uprightAt(u, camera.quaternion).multiply(turn.setFromEuler(euler.set(w.pitch, w.yaw, 0)));
      camera.updateMatrixWorld();
      frame.u = u;
      frame.v = v;
      frame.h = h;
    },
    /**
     * Once, with the renderer: let the modules bake or fetch what they need
     * (waiting up to `maxMs` for those that answer with a promise), then take a
     * picture all round of the cylinder as seen from the park (its land, its
     * sky, no Sun: the sun's own light does that) for everything in the park
     * to be lit by and to reflect. Taken last, so it has the painted valleys.
     */
    async prepare(gl: THREE.WebGLRenderer, maxMs = PREPARE_MAX_MS) {
      const waits: Promise<void>[] = [];
      for (const m of modules) {
        try {
          const p = m.prepare?.(gl);
          if (p) waits.push(p.catch((e) => console.error(`habitat: preparing ${m.name} failed`, e)));
        } catch (e) {
          console.error(`habitat: preparing ${m.name} failed`, e);
        }
      }
      if (waits.length) {
        let timer = 0;
        const late = new Promise<void>((done) => (timer = window.setTimeout(done, maxMs)));
        await Promise.race([Promise.all(waits), late]);
        window.clearTimeout(timer);
      }
      const shown = modules.map((m) => m.object.visible);
      const was = { space: PORTAL.space.value, disc: PORTAL.sunDisc.value };
      for (const m of modules) m.object.visible = m.name === 'shell';
      PORTAL.space.value = null;
      PORTAL.sunDisc.value = 0;
      for (const m of modules) m.update?.(frame);
      const pmrem = new THREE.PMREMGenerator(gl);
      const at = toPark(PARK.pond.u, PARK.pond.v - 30, PARK.plateauH + 2);
      environment?.dispose();
      environment = pmrem.fromScene(scene, 0, 1, 40000, { size: 256, position: at });
      pmrem.dispose();
      scene.environment = environment.texture;
      modules.forEach((m, i) => (m.object.visible = shown[i]));
      PORTAL.space.value = was.space;
      PORTAL.sunDisc.value = was.disc;
    },
    update(dt: number) {
      frame.dt = dt;
      frame.time += dt;
      HAB.time.value = frame.time;
      for (const m of modules) m.update?.(frame);
    },
    dispose() {
      for (const m of modules) {
        scene.remove(m.object);
        m.dispose();
      }
      scene.remove(lights.sun, lights.sky);
      lights.dispose();
      scene.environment = null;
      environment?.dispose();
      environment = null;
    }
  };
}

export type Habitat = ReturnType<typeof openHabitat>;

/** The whole park, made in one go. */
export function makeHabitat(quality: Quality = 'high', extra: readonly (readonly [string, ModuleFactory])[] = []): Habitat {
  const habitat = openHabitat(quality, extra);
  while (habitat.addNext());
  return habitat;
}

const toScene = new THREE.Matrix4();
const turnOnly = new THREE.Matrix4();
const q = new THREE.Quaternion();

/**
 * Stand the main scene's camera at the park's eye: the same place on the hull,
 * the same direction, the same lens, for a hull at `pos` with axes `hullX`,
 * `hullY`, `hullZ` turned `spinRad` (see spaceCityPoseAt). The two pictures
 * then line up pixel for pixel.
 */
export function matchOuterCamera(
  outer: THREE.PerspectiveCamera,
  eye: THREE.PerspectiveCamera,
  pos: THREE.Vector3,
  hullX: THREE.Vector3,
  hullY: THREE.Vector3,
  hullZ: THREE.Vector3,
  spinRad: number
) {
  parkToScene(pos, hullX, hullY, hullZ, spinRad, toScene);
  outer.position.copy(eye.position).applyMatrix4(toScene);
  outer.quaternion.setFromRotationMatrix(turnOnly.extractRotation(toScene)).multiply(q.copy(eye.quaternion));
  if (outer.fov !== eye.fov || outer.aspect !== eye.aspect) {
    outer.fov = eye.fov;
    outer.aspect = eye.aspect;
    outer.updateProjectionMatrix();
  }
  outer.updateMatrixWorld();
}
