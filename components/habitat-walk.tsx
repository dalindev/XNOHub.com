'use client';

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { EYE_LOOK, world } from '@/lib/world';
import { simNowMs } from '@/lib/sim-clock';
import { cityTimeMs, spaceCityPoseAt } from '@/lib/space-city/config';
import { makeAirTaxi } from '@/lib/space-city/habitat/air-taxi';
import { SKY_STOPS } from '@/lib/space-city/habitat/skyline';
import { makeHabitatAudio, type AudioFrame, type HabitatAudio } from '@/lib/space-city/habitat/audio';
import { SPIN_RAD_S, hullAlong } from '@/lib/space-city/habitat/frame';
import { makeWalkControls, type WalkControls } from '@/lib/space-city/habitat/input';
import type { Quality } from '@/lib/space-city/habitat/light';
import { PARK } from '@/lib/space-city/habitat/park';
import { makeHabitatFilm, type HabitatFilm } from '@/lib/space-city/habitat/render';
import { PORTAL } from '@/lib/space-city/habitat/shell';
import { lookBy, newWalker, stepWalker, type Walker } from '@/lib/space-city/habitat/walker';
import { matchOuterCamera, openHabitat, type Habitat, type ModuleFactory } from '@/lib/space-city/habitat/world';

// On foot in the space city's park. While mounted this draws every frame (it
// takes over R3F's render, like the Starship view's camera look, and must not
// be mounted together with it): the main scene from the visitor's eye for the
// view out of the windows, then the park over it (lib/space-city/habitat/render).
//
// The walker is stepped, and both cameras placed, before the other components'
// frame work (priority −1), so the Earth's tiles and the sky follow the eye
// without a frame's lag.
//
// Opening the park is seconds of work (a million triangles of ground, rock and
// trees are made on the spot, and some forty shader programs). It is done a
// part at a time with the page left to draw in between, and `onProgress` says
// how far along it is; nothing is drawn until it stands.

export interface HabitatInfo {
  /** Where the visitor stands, unrolled (m), and which way they face (radians, 0 down the valley). */
  u: number;
  v: number;
  h: number;
  yaw: number;
  destination?: string | null;
  /** Walking speed (m/s). */
  speed: number;
  /** Is the mouse taken or a finger down. */
  engaged: boolean;
  /** What the line of sight meets, and how far off (m). */
  sees: 'land' | 'window' | 'cap';
  seesM: number;
}

/** The walk as it is this frame, for displays that follow the view (a compass, a plan): see readWalkNow. */
export interface HabitatLive {
  /** Where the visitor stands, unrolled (m). */
  u: number;
  v: number;
  /** Facing, and looking up or down (radians, as the walker's: yaw 0 down the valley, positive to the left). */
  yaw: number;
  pitch: number;
  /** The eye's height above the valley floor (m). */
  eyeH: number;
  /** The touch stick, as the controls report it (page px), or null when no thumb is on it. */
  stick: { x: number; y: number; dx: number; dy: number } | null;
  /** Is the sound off (M), and is the visitor looking closer (right button, Z, the trigger). */
  muted: boolean;
  zoom: boolean;
}

export interface HabitatStart {
  u: number;
  v: number;
  yaw: number;
  pitch?: number;
}

interface Props {
  quality?: Quality;
  start?: HabitatStart;
  onInfo?: (info: HabitatInfo) => void;
  /** While the park is being opened: how far along (0 to 1) and what is being made ("the rock"); (1, null) when it stands. */
  onProgress?: (done: number, making: string | null) => void;
  /** The park stands and has drawn its first frames. */
  onReady?: () => void;
  /** Parts beyond the park's own, made after them: for trying a new one out (see app/dev/habitat-lab). Read once. */
  parts?: readonly (readonly [string, ModuleFactory])[];
}

interface Runtime {
  taxi: ReturnType<typeof makeAirTaxi>;
  habitat: Habitat;
  film: HabitatFilm;
  controls: WalkControls;
  audio: HabitatAudio;
  walker: Walker;
  /** How far the hull has turned (radians); null until the first frame reads the clock. */
  spin: number | null;
  /** Dev: hold the hull's turn and the orbit still at these. */
  hold: { spin: number | null; timeMs: number | null };
  /** The lens when not looking closer (degrees, vertical). */
  fov: number;
  lastInfo: number;
  frames: number;
}

/** The walk now open, if any: only one is open at a time. */
let openWalk: Runtime | null = null;
const now: HabitatLive = { u: 0, v: 0, yaw: 0, pitch: 0, eyeH: 0, stick: null, muted: false, zoom: false };

/**
 * The walk as it is this frame, or null when no park is open. One object, written over at each call: cheap enough to
 * ask every frame from a display's own loop, without React.
 */
export function readWalkNow(): HabitatLive | null {
  if (!openWalk) return null;
  const w = openWalk.walker;
  now.u = w.u;
  now.v = w.v;
  now.yaw = w.yaw;
  now.pitch = w.pitch;
  now.eyeH = w.eyeH;
  now.stick = openWalk.controls.stick;
  now.muted = openWalk.audio.muted;
  now.zoom = openWalk.controls.zoom;
  return now;
}

/** Turn the open walk's sound off or on (as M does); with no argument, the other way from now. Says what it is now. */
export function setWalkMuted(muted?: boolean): boolean {
  if (!openWalk) return false;
  const audio = openWalk.audio;
  audio.resume();
  audio.setMuted(muted ?? !audio.muted);
  return audio.muted;
}

const look: [number, number] = [0, 0];
const gaze = new THREE.Vector3();
const sound: AudioFrame = { dt: 0, u: 0, v: 0, h: 0, yaw: 0, speed: 0, grounded: true, walked: 0 };

/** The longest the first frame waits for its shader programs (ms): after that it makes do, with a stall. */
const PRECOMPILE_MAX_MS = 12_000;
/** Frames drawn before the park is said to stand: the first ones send its geometry and textures to the GPU. */
const SETTLE_FRAMES = 3;
/** Looking closer: the lens it narrows to (degrees, vertical; about 3.5 times), and how fast (1/s). */
const ZOOM_FOV = 17;
const ZOOM_RATE = 9;

/** Let the page draw once before going on. */
const breathe = () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done, 0)));

/**
 * Have the park's shader programs made before the first frame asks for them: in the background where the browser
 * can (KHR_parallel_shader_compile), so the page goes on drawing meanwhile.
 */
async function precompile(gl: THREE.WebGLRenderer, film: HabitatFilm, habitat: Habitat) {
  try {
    // A program is made for where it draws: the park's go to the film, in linear light.
    if (film.path === 'film') gl.setRenderTarget(film.targets.film);
    const made = gl.compileAsync(habitat.scene, habitat.camera);
    gl.setRenderTarget(null);
    await Promise.race([made, new Promise((done) => setTimeout(done, PRECOMPILE_MAX_MS))]);
  } catch (e) {
    console.warn('habitat: could not make the shaders ahead of the first frame', e);
    gl.setRenderTarget(null);
  }
}

export function HabitatWalk({ quality = 'high', start, onInfo, onProgress, onReady, parts }: Props) {
  const gl = useThree((s) => s.gl);
  const outerScene = useThree((s) => s.scene);
  const outerCamera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const run = useRef<Runtime | null>(null);
  const info = useRef(onInfo);
  const progress = useRef(onProgress);
  const ready = useRef(onReady);
  useEffect(() => {
    info.current = onInfo;
    progress.current = onProgress;
    ready.current = onReady;
    // A hot reload of any of the park's files makes this module afresh while the walk already open runs on: tell the
    // new copy which walk is open, so readWalkNow keeps answering.
    if (run.current) openWalk = run.current;
  });

  useEffect(() => {
    let live = true;
    const undo: (() => void)[] = [];
    const habitat = openHabitat(quality, parts);
    undo.push(() => habitat.dispose());

    // The eye sees no stars from a sunlit park, and the Sun's own glare is the film's to make.
    world.look = { on: true, starGain: 0, magLimit: 3.5, sunDisc: 1, sunGlare: 0, skyDither: 0 };
    const autoReset = gl.info.autoReset;
    gl.info.autoReset = false;
    const was = { fov: outerCamera.fov, aspect: outerCamera.aspect, shadows: gl.shadowMap.enabled, shadowType: gl.shadowMap.type };
    // The park's sun casts shadows; nothing in the main scene does, so its materials are not touched by this.
    gl.shadowMap.enabled = quality !== 'low';
    gl.shadowMap.type = THREE.PCFShadowMap;
    undo.push(() => {
      world.look = { ...EYE_LOOK };
      gl.info.autoReset = autoReset;
      gl.shadowMap.enabled = was.shadows;
      gl.shadowMap.type = was.shadowType;
      outerCamera.fov = was.fov;
      outerCamera.aspect = was.aspect;
      outerCamera.updateProjectionMatrix();
    });

    const w = window as unknown as { __xno?: Record<string, unknown> };
    const open = async () => {
      // Its parts, then its light and film, then its shaders.
      const steps = habitat.parts + 2;
      for (let i = 0; i < habitat.parts; i++) {
        progress.current?.(i / steps, habitat.pending);
        await breathe();
        if (!live) return;
        habitat.addNext();
      }
      progress.current?.(habitat.parts / steps, 'the light');
      await breathe();
      if (!live) return;
      const film = makeHabitatFilm(gl, habitat.camera, habitat.scene);
      undo.push(() => film.dispose());
      // Baked textures, painted valleys and fetched models: those that take a while are waited for.
      await habitat.prepare(gl);
      if (!live) return;
      progress.current?.((habitat.parts + 1) / steps, 'the shaders');
      await breathe();
      if (!live) return;
      await precompile(gl, film, habitat);
      if (!live) return;

      const controls = makeWalkControls(gl.domElement);
      undo.push(() => controls.dispose());
      // Sound may start only from the visitor's own click, key or touch; M turns it off and on.
      const audio = makeHabitatAudio();
      const wake = () => audio.resume();
      const key = (e: KeyboardEvent) => {
        audio.resume();
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && /^Digit[1-4]$/.test(e.code)) {
          const active = run.current;
          if (active) active.taxi.board(active.walker, Number(e.code.slice(-1)) - 1);
        }
        if (e.code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) audio.setMuted(!audio.muted);
      };
      gl.domElement.addEventListener('pointerdown', wake);
      window.addEventListener('keydown', key);
      undo.push(() => {
        gl.domElement.removeEventListener('pointerdown', wake);
        window.removeEventListener('keydown', key);
        audio.dispose();
      });
      const at = start ?? PARK.spawn;
      const walker = newWalker(at.u, at.v, habitat.ground, at.yaw);
      walker.pitch = start?.pitch ?? 0;
      const taxi = makeAirTaxi(habitat.scene);
      undo.push(() => taxi.dispose());
      const r: Runtime = {
        taxi,
        habitat,
        film,
        controls,
        audio,
        walker,
        spin: null,
        hold: { spin: null, timeMs: null },
        fov: habitat.camera.fov,
        lastInfo: 0,
        frames: 0
      };
      run.current = r;
      openWalk = r;
      undo.push(() => {
        run.current = null;
        if (openWalk === r) openWalk = null;
        if (w.__xno) delete w.__xno.habitat;
      });
      if (process.env.NODE_ENV !== 'development') return;
      w.__xno = {
        ...(w.__xno ?? {}),
        habitat: {
          run: r,
          portal: PORTAL,
          audio,
          state: () => ({
            path: film.path,
            size: film.size.toArray(),
            frames: r.frames,
            walker: { u: walker.u, v: walker.v, h: walker.h, yaw: walker.yaw, pitch: walker.pitch },
            calls: gl.info.render.calls,
            triangles: gl.info.render.triangles,
            programs: gl.info.programs?.length ?? 0
          }),
          /** Stand somewhere else, looking some way; angles in degrees. */
          go: (o: { u?: number; v?: number; yaw?: number; pitch?: number; fov?: number }) => {
            if (o.u !== undefined) walker.u = o.u;
            if (o.v !== undefined) walker.v = o.v;
            if (o.u !== undefined || o.v !== undefined) {
              walker.h = habitat.ground.heightAt(walker.u, walker.v);
              walker.eyeH = walker.h + 1.68;
              walker.du = walker.dv = walker.dh = 0;
              walker.grounded = true;
            }
            if (o.yaw !== undefined) walker.yaw = (o.yaw * Math.PI) / 180;
            if (o.pitch !== undefined) walker.pitch = (o.pitch * Math.PI) / 180;
            if (o.fov !== undefined) {
              r.fov = o.fov;
              habitat.camera.fov = o.fov;
              habitat.camera.updateProjectionMatrix();
            }
          },
          /** Film settings, and `spin` (degrees) / `timeMs` to hold the hull and the orbit still (null lets them run). */
          set: (o: Partial<HabitatFilm['settings']> & { spin?: number | null; timeMs?: number | null; sunDisc?: number }) => {
            const { spin, timeMs, sunDisc, ...rest } = o;
            Object.assign(film.settings, rest);
            if (spin !== undefined) r.hold.spin = spin === null ? null : (spin * Math.PI) / 180;
            if (timeMs !== undefined) r.hold.timeMs = timeMs;
            if (sunDisc !== undefined) PORTAL.sunDisc.value = sunDisc;
            return { ...film.settings, hold: r.hold };
          }
        }
      };
    };
    open().catch((e) => console.error('habitat: the park could not be opened', e));

    return () => {
      live = false;
      // Last made, first undone.
      for (let i = undo.length - 1; i >= 0; i--) undo[i]();
    };
    // `start` is where the visit begins, and `parts` what the park is made of: read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, outerCamera, quality]);

  // Walk, then stand both cameras at the eye.
  useFrame((_, delta) => {
    const r = run.current;
    if (!r) return;
    const dt = Math.min(delta, 0.1);
    const { habitat, walker, controls } = r;
    const eye = habitat.camera;
    controls.takeLook(look);
    // Looking closer slows the turn with the lens, so the view under the mouse moves as before.
    const fine = eye.fov / r.fov;
    lookBy(walker, look[0] * fine, look[1] * fine);
    if (!r.taxi.advance(walker, dt)) {
      const station = SKY_STOPS[r.taxi.deck];
      if (station) {
        stepWalker(walker, controls.input, { heightAt: () => station.h, blockersNear: () => [] }, dt);
        const radius = Math.hypot(walker.u - station.u, walker.v - station.v);
        if (radius > 45) {
          walker.u = station.u + (walker.u - station.u) * 45 / radius;
          walker.v = station.v + (walker.v - station.v) * 45 / radius;
        }
      } else stepWalker(walker, controls.input, habitat.ground, dt);
    }

    const aspect = size.width / Math.max(1, size.height);
    const fov = THREE.MathUtils.lerp(eye.fov, controls.zoom ? ZOOM_FOV : r.fov, 1 - Math.exp(-ZOOM_RATE * dt));
    const lens = Math.abs(fov - (controls.zoom ? ZOOM_FOV : r.fov)) < 0.02 ? (controls.zoom ? ZOOM_FOV : r.fov) : fov;
    if (eye.aspect !== aspect || eye.fov !== lens) {
      eye.aspect = aspect;
      eye.fov = lens;
      eye.updateProjectionMatrix();
    }
    habitat.placeEye(walker);
    habitat.update(dt);
    sound.dt = dt;
    sound.u = walker.u;
    sound.v = walker.v;
    sound.h = walker.h;
    sound.yaw = walker.yaw;
    sound.speed = Math.hypot(walker.du, walker.dv);
    sound.grounded = walker.grounded;
    sound.walked = walker.walked;
    r.audio.update(sound);

    // The hull turns in real time whatever the sim clock's speed: a time warp must not whirl the ground.
    const pose = spaceCityPoseAt(r.hold.timeMs ?? cityTimeMs(simNowMs()), world.sunDirection);
    r.spin = r.hold.spin ?? (r.spin === null ? pose.spinRad : r.spin + SPIN_RAD_S * dt);
    matchOuterCamera(outerCamera, habitat.camera, pose.pos, pose.hullX, pose.hullY, pose.hullZ, r.spin);

    r.frames++;
    if (r.frames === SETTLE_FRAMES) {
      progress.current?.(1, null);
      ready.current?.();
    }
    r.lastInfo += dt;
    if (info.current && r.lastInfo > 0.25) {
      r.lastInfo = 0;
      habitat.camera.getWorldDirection(gaze);
      const hit = hullAlong(habitat.camera.position, gaze);
      info.current({
        u: walker.u,
        v: walker.v,
        h: walker.h,
        yaw: walker.yaw,
        speed: Math.hypot(walker.du, walker.dv),
        destination: r.taxi.destination,
        engaged: controls.engaged,
        sees: hit.part,
        seesM: hit.dist
      });
    }
  }, -1);

  // Draw. A priority above 0 is what stops R3F drawing the main scene to the canvas itself.
  useFrame((_, delta) => {
    const r = run.current;
    if (!r) return;
    gl.info.reset();
    r.film.render({ outerScene, outerCamera, scene: r.habitat.scene, camera: r.habitat.camera, dt: delta });
  }, 1);

  return null;
}

export default HabitatWalk;
