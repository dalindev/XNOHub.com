import { makeDirector, type Director } from './audio-director';
import { TAPS, buildParkSound, prepareSound, soundBank, type ParkSound, type TapName } from './audio-graph';
import { db, levels, octaves, rms } from './audio-meter';
import type { StepKind } from './audio-plan';
import { PARK, groundAt } from './park';
import { HAB } from './shading';

// The park's sound: the fall, the stream, lapping at the pond's edge, the
// wind in the leaves, birds, and the visitor's own footsteps, all made on the
// spot with Web Audio (no recordings; see ./audio-graph for how, and
// ./audio-director for when). A quiet mix: the fall at its loudest, on the
// slab bridge, peaks below −12 dBFS, and on the promenade the park is a soft
// bed of air and leaves near −35 dBFS with the fall a faint hush under it.
// Where Web Audio is missing it does nothing.

/** What the sound is made from, each frame. */
export interface AudioFrame {
  /** Seconds since the last frame. */
  dt: number;
  /** Where the visitor's feet are, unrolled (m), and which way they face (radians, 0 down the valley, positive to the left). */
  u: number;
  v: number;
  h: number;
  yaw: number;
  /** Speed over the ground (m/s), whether the feet are on it, and the distance walked on it so far (m). */
  speed: number;
  grounded: boolean;
  walked: number;
}

export interface HabitatAudio {
  /** Call from a click, a key or a touch: browsers let sound start only then. Safe to call again. */
  resume(): void;
  update(frame: AudioFrame): void;
  setMuted(muted: boolean): void;
  readonly muted: boolean;
  /**
   * For tests in a browser, without speakers: make `seconds` of the sound a visitor standing as `frame` says would
   * hear, and return numbers about it (levels, peaks) to check.
   */
  probe?(seconds: number, frame: Partial<AudioFrame>): Promise<unknown>;
  /** Whether sound is playing: not started yet (waiting for a click), held while the page is hidden, or unavailable. */
  readonly state?: AudioState;
  dispose(): void;
}

export type AudioState = 'waiting' | 'running' | 'suspended' | 'closed' | 'unavailable';

/** What a probe returns: levels in dBFS (−200 for silence), of the mix and of each part alone, and the footsteps heard. */
export interface AudioProbe {
  rmsDb: number;
  peakDb: number;
  lowDb: number;
  midDb: number;
  highDb: number;
  leftDb: number;
  rightDb: number;
  anyNaN: boolean;
  steps: number;
  lastStep: StepKind | null;
  /** Each part alone (mono, before it is placed round the head), RMS dBFS. */
  parts: Record<Exclude<TapName, 'left' | 'right'>, number>;
  /** The footsteps alone, octave by octave (63 Hz to 8 kHz, dB), and their centre of power (Hz). */
  stepBandsDb: number[];
  stepCentreHz: number;
  muted: boolean;
  /** How long the offline context took to render it (ms): the graph's own cost, about a tenth of real time. */
  renderMs: number;
}

/** The probe's sample rate (Hz) and its frame rate for the visitor's simulated walk (1/s). */
const PROBE_RATE = 48000;
const PROBE_FPS = 60;

function liveContext(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function offlineContext(): (new (channels: number, length: number, rate: number) => OfflineAudioContext) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { OfflineAudioContext?: new (channels: number, length: number, rate: number) => OfflineAudioContext };
  return w.OfflineAudioContext ?? null;
}

const round = (x: number) => Math.round(x * 10) / 10;

export function makeHabitatAudio(): HabitatAudio {
  let muted = false;
  let ctx: AudioContext | null = null;
  let sound: ParkSound | null = null;
  let director: Director | null = null;
  let broken = false;
  let disposed = false;

  // The raw sound is made a piece at a time in idle moments, so that the first click finds it ready.
  const idle = typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function';
  let waiting = 0;
  const later = (fn: () => void) => (idle ? window.requestIdleCallback(fn, { timeout: 1500 }) : window.setTimeout(fn, 30));
  const prepare = () => {
    waiting = 0;
    if (!disposed && prepareSound()) waiting = later(prepare);
  };
  if (liveContext()) waiting = later(prepare);

  // Nothing plays while the page is out of sight.
  const onVisibility = () => {
    if (!ctx || ctx.state === 'closed') return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else ctx.resume().catch(() => {});
  };

  const close = () => {
    if (waiting) {
      if (idle) window.cancelIdleCallback(waiting);
      else window.clearTimeout(waiting);
      waiting = 0;
    }
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    sound?.stop();
    ctx?.close().catch(() => {});
    ctx = null;
    sound = null;
    director = null;
  };

  // Made on the visitor's first click or key: the context, the graph (once), then the sound faded up over 2 s.
  const open = () => {
    const Live = liveContext();
    if (!Live) {
      broken = true;
      return;
    }
    try {
      const c = new Live({ latencyHint: 'interactive' });
      ctx = c;
      const s = buildParkSound(c, soundBank());
      sound = s;
      s.out.connect(c.destination);
      director = makeDirector(s);
      const now = c.currentTime;
      s.mute(muted, now, true);
      s.start(now);
      s.fadeIn(now);
      document.addEventListener('visibilitychange', onVisibility);
      if (document.hidden) c.suspend().catch(() => {});
    } catch (e) {
      console.warn('habitat: the park will be silent; Web Audio failed', e);
      broken = true;
      close();
    }
  };

  return {
    resume() {
      if (disposed || broken) return;
      if (!ctx) open();
      if (ctx && ctx.state === 'suspended' && !document.hidden) ctx.resume().catch(() => {});
    },

    update(frame: AudioFrame) {
      if (!ctx || !director || ctx.state !== 'running') return;
      try {
        director.update(frame, ctx.currentTime, HAB.time.value, HAB.wind.value.x, HAB.wind.value.y);
      } catch (e) {
        console.warn('habitat: the park\'s sound stopped', e);
        broken = true;
        close();
      }
    },

    setMuted(m: boolean) {
      muted = m;
      if (ctx && sound) sound.mute(m, ctx.currentTime);
    },

    get muted() {
      return muted;
    },

    get state(): AudioState {
      if (broken || !liveContext()) return 'unavailable';
      if (!ctx) return disposed ? 'closed' : 'waiting';
      return ctx.state === 'running' ? 'running' : ctx.state === 'closed' ? 'closed' : 'suspended';
    },

    async probe(seconds: number, frame: Partial<AudioFrame>): Promise<AudioProbe | null> {
      const Offline = offlineContext();
      if (!Offline) return null;
      const length = Math.max(1, Math.round(seconds * PROBE_RATE));
      const off = new Offline(TAPS.length, length, PROBE_RATE);
      const taps = off.createChannelMerger(TAPS.length);
      taps.connect(off.destination);
      const s = buildParkSound(off, soundBank(), { taps });
      const d = makeDirector(s);
      s.mute(muted, 0, true);
      s.fade.gain.value = 1;
      s.start(0);

      // The visitor stands as given, or walks straight ahead at `speed`.
      const u = frame.u ?? PARK.spawn.u;
      const v = frame.v ?? PARK.spawn.v;
      const f: AudioFrame = {
        dt: 1 / PROBE_FPS,
        u,
        v,
        h: frame.h ?? groundAt(u, v),
        yaw: frame.yaw ?? 0,
        speed: frame.speed ?? 0,
        grounded: frame.grounded ?? true,
        walked: frame.walked ?? 0
      };
      const t0 = HAB.time.value;
      for (let i = 0; i * f.dt < seconds; i++) {
        const t = i * f.dt;
        d.update(f, t, t0 + t, HAB.wind.value.x, HAB.wind.value.y);
        if (f.speed > 0) {
          f.u -= Math.sin(f.yaw) * f.speed * f.dt;
          f.v -= Math.cos(f.yaw) * f.speed * f.dt;
          f.walked += f.speed * f.dt;
          if (frame.h === undefined) f.h = groundAt(f.u, f.v);
        }
      }
      const began = performance.now();
      const out = await off.startRendering();
      const renderMs = Math.round(performance.now() - began);
      const ch = (name: TapName) => out.getChannelData(TAPS.indexOf(name));
      const mix = levels([ch('left'), ch('right')], PROBE_RATE);
      let anyNaN = mix.anyNaN;
      const parts = {} as AudioProbe['parts'];
      for (const name of TAPS) {
        if (name === 'left' || name === 'right') continue;
        const x = ch(name);
        for (let i = 0; i < x.length && !anyNaN; i++) if (x[i] !== x[i]) anyNaN = true;
        parts[name] = round(db(rms(x)));
      }
      const spectrum = octaves(ch('steps'), PROBE_RATE);
      return {
        rmsDb: round(mix.rmsDb),
        peakDb: round(mix.peakDb),
        lowDb: round(mix.lowDb),
        midDb: round(mix.midDb),
        highDb: round(mix.highDb),
        leftDb: round(db(rms(ch('left')))),
        rightDb: round(db(rms(ch('right')))),
        anyNaN,
        steps: d.steps,
        lastStep: d.lastStep,
        parts,
        stepBandsDb: spectrum.bandsDb,
        stepCentreHz: spectrum.centreHz,
        muted,
        renderMs
      };
    },

    dispose() {
      disposed = true;
      close();
    }
  };
}
