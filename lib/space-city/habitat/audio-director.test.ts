import { describe, expect, it } from 'vitest';
import type { AudioFrame } from './audio';
import { makeDirector } from './audio-director';
import type { ParkSound } from './audio-graph';
import { PARK } from './park';

// The director drives a stand-in for the Web Audio graph that only notes what it is told, so the timing of steps and
// songs and the placing of sounds can be checked without a browser.

interface Param {
  value: number;
  /** Every time an envelope was started (setValueAtTime to 0), and the last target eased towards. */
  starts: number[];
  target: number;
  setValueAtTime(v: number, t: number): Param;
  linearRampToValueAtTime(v: number, t: number): Param;
  exponentialRampToValueAtTime(v: number, t: number): Param;
  setTargetAtTime(v: number, t: number, tau: number): Param;
  cancelScheduledValues(t: number): Param;
}

function param(): Param {
  const p: Param = {
    value: 0,
    starts: [],
    target: NaN,
    setValueAtTime(v, t) {
      if (v === 0) p.starts.push(t);
      return p;
    },
    linearRampToValueAtTime: () => p,
    exponentialRampToValueAtTime: () => p,
    setTargetAtTime(v) {
      p.target = v;
      return p;
    },
    cancelScheduledValues: () => p
  };
  return p;
}

const emitter = () => ({
  input: {},
  air: { frequency: param() },
  gain: { gain: param() },
  pan: { positionX: param(), positionY: param(), positionZ: param() },
  wet: { gain: param() },
  sent: new Float64Array(6).fill(-1e9)
});

function fakeSound() {
  const foot = () => ({
    knock: { frequency: param() },
    knockEnv: { gain: param() },
    thudTone: { frequency: param() },
    thudEnv: { gain: param() },
    tapTone: { frequency: param(), Q: param() },
    tapEnv: { gain: param() },
    gritTone: { frequency: param(), Q: param() },
    gritEnv: { gain: param() },
    gritGate: { gain: param() },
    gritDepth: { gain: param() }
  });
  const voice = (coo: boolean) => ({
    coo,
    osc: { frequency: param() },
    vib: { frequency: param() },
    vibDepth: { gain: param() },
    am: { frequency: param() },
    amDepth: { gain: param() },
    amStage: { gain: param() },
    env: { gain: param() },
    em: emitter(),
    busyUntil: -1,
    perch: -1
  });
  return {
    fallPool: emitter(),
    fallSheet: emitter(),
    stream: emitter(),
    lap: emitter(),
    wind: { wash: { gain: param() }, washTone: { frequency: param() }, rustle: { gain: param() }, sent: new Float64Array(3).fill(-1e9) },
    feet: [foot(), foot()],
    voices: [voice(false), voice(false), voice(false), voice(true)]
  };
}

const FPS = 60;

/** Run a director for `seconds` with a visitor moving as `step` says each frame; returns the stand-in graph. */
function run(seconds: number, frame: Partial<AudioFrame>, step?: (f: AudioFrame, t: number) => void) {
  const sound = fakeSound();
  const director = makeDirector(sound as unknown as ParkSound);
  const f: AudioFrame = { dt: 1 / FPS, u: PARK.spawn.u, v: PARK.spawn.v, h: PARK.plateauH, yaw: 0, speed: 0, grounded: true, walked: 0, ...frame };
  for (let i = 0; i < seconds * FPS; i++) {
    const t = i / FPS;
    director.update(f, t, t, 1.6, 0.7);
    step?.(f, t);
  }
  return { sound, director };
}

/** Walk along the promenade towards −u at `speed`. */
const walk = (speed: number) => (f: AudioFrame) => {
  f.speed = speed;
  f.u -= speed / FPS;
  f.walked += speed / FPS;
};

describe('the footsteps', () => {
  it('fall twice to each 1.5 m stride, right foot then left, evenly at a walk', () => {
    const { sound, director } = run(6, { u: -10, v: 1 }, walk(1.6));
    // 9.6 m walked: the first step at 0.375 m, then one every 0.75 m.
    expect(director.steps).toBe(13);
    expect(director.lastStep).toBe('stone');
    const right = sound.feet[0].thudEnv.gain.starts;
    const left = sound.feet[1].thudEnv.gain.starts;
    expect(right).toHaveLength(7);
    expect(left).toHaveLength(6);
    const all = [...right, ...left].sort((a, b) => a - b);
    for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeCloseTo(0.75 / 1.6, 1);
    expect(right[0]).toBeLessThan(left[0]);
  });

  it('comes three times as often running as walking', () => {
    const { director } = run(3, { u: 0, v: 1 }, walk(4.6));
    expect(director.steps).toBe(18);
  });

  it('is silent standing still, and in the air', () => {
    expect(run(5, {}).director.steps).toBe(0);
    const { director } = run(2, { grounded: false }, (f) => {
      f.u -= 1.6 / FPS;
    });
    expect(director.steps).toBe(0);
  });

  it('lands with a thud on both feet after a fall, and not after a stumble', () => {
    const fall = run(2, { grounded: false }, (f, t) => {
      f.grounded = t > 0.6;
    });
    expect(fall.director.steps).toBe(1);
    expect(fall.sound.feet[0].thudEnv.gain.starts.length + fall.sound.feet[1].thudEnv.gain.starts.length).toBe(2);
    const stumble = run(2, { grounded: false }, (f, t) => {
      f.grounded = t > 0.05;
    });
    expect(stumble.director.steps).toBe(0);
  });

  it('starts counting from where the visitor is when the sound starts, not from the walk’s beginning', () => {
    expect(run(1, { walked: 120 }).director.steps).toBe(0);
  });
});

describe('the sources', () => {
  it('sets the fall more than 20 dB louder on the slab bridge than on the promenade', () => {
    const bridge = run(0.5, { u: 4, v: PARK.bridge.v, h: PARK.bridge.deckH, yaw: Math.PI }).sound.fallPool.gain.gain.target;
    const promenade = run(0.5, {}).sound.fallPool.gain.gain.target;
    expect(20 * Math.log10(bridge / promenade)).toBeGreaterThan(20);
  });

  it('places the fall ahead on the bridge facing it, and on the left after a quarter turn left', () => {
    const ahead = run(0.2, { u: 4, v: PARK.bridge.v, h: PARK.bridge.deckH, yaw: Math.PI }).sound.fallPool;
    expect(ahead.pan.positionZ.target).toBeLessThan(-10);
    expect(Math.abs(ahead.pan.positionX.target)).toBeLessThan(0.1);
    const left = run(0.2, { u: 4, v: PARK.bridge.v, h: PARK.bridge.deckH, yaw: Math.PI / 2 }).sound.fallPool;
    expect(left.pan.positionX.target).toBeLessThan(-10);
  });

  it('laps only near the water', () => {
    expect(run(0.5, {}).sound.lap.gain.gain.target).toBe(0);
    expect(run(0.5, { u: -6, v: 59.5, h: PARK.waterH + 0.2 }).sound.lap.gain.gain.target).toBeGreaterThan(0.5);
  });

  it('has a bird sing within three seconds of arriving, and only a few in the first minute', () => {
    const { sound } = run(3, {});
    expect(sound.voices.some((v) => v.busyUntil > 0)).toBe(true);
    const minute = run(60, {});
    const notes = minute.sound.voices.reduce((n, v) => n + v.env.gain.starts.length, 0);
    expect(notes).toBeGreaterThan(10);
    const songs = minute.sound.voices.filter((v) => v.perch >= 0).length;
    expect(songs).toBeGreaterThan(0);
  });
});
