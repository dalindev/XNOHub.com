import type { AudioFrame } from './audio';
import { FIRST_SINGER, PERCHES, SPECIES, nextSong, repertoire, type NextSong } from './audio-birds';
import { MIX, aim, blow, playSong, playStep, type ParkSound, type Voice } from './audio-graph';
import {
  EAR_M,
  FALL_POOL,
  FALL_SHEET,
  STEP_M,
  STEP_PHASE_M,
  STEP_TONES,
  airCutoff,
  birdGain,
  fallGain,
  fallHidden,
  footfall,
  landingTone,
  lapGain,
  leafiness,
  nearestShore,
  nearestStream,
  stepKind,
  stepTone,
  streamGain,
  streamHidden,
  toHead,
  windAt,
  type Spot,
  type StepKind,
  type StepTone
} from './audio-plan';
import { seeded } from './noise';
import { surfaceAt, waterDepthAt } from './park';

// What the park's sound does from moment to moment: each frame it turns the
// visitor's place, facing and walking into the graph's parameters (where the
// fall, the stream, the lapping and each singing bird lie round the head, how
// loud and how dull), and schedules what is due a little ahead on the
// context's own clock: footsteps as the feet land, and birdsong. The live
// sound and the offline probe both run one of these.

/** How far ahead of the context's clock songs are scheduled (s): more than a slow frame. */
const LOOKAHEAD_S = 0.15;
/** A footstep is heard this long after the frame that saw it (s): time to be sure it is not in the past. */
const STEP_LEAD_S = 0.012;
/** Off the ground longer than this (s) is a landing, not a stumble down a kerb. */
const LANDING_AIR_S = 0.12;
/** The surroundings (surface, leaves, shore) are looked at again after this long (s) or this far (m). */
const LOOK_S = 0.12;
const LOOK_M = 0.4;

/** The echoes' share of a sound heard `d` m away, against 10 m: the direct sound fades faster than the echoes do. */
const wetAt = (d: number) => Math.sqrt(Math.min(1.5, 10 / Math.max(d, 1)));

export interface Director {
  /** Bring the sound up to date with `f` at context time `now`; `windT` is the park's clock and wind (./shading HAB). */
  update(f: AudioFrame, now: number, windT: number, windU: number, windV: number): void;
  /** Footsteps (and landings) played so far, and on what the last one fell. */
  readonly steps: number;
  readonly lastStep: StepKind | null;
}

export function makeDirector(sound: ParkSound): Director {
  const rel = new Float64Array(3);
  const spot: Spot = { u: 0, v: 0, h: 0 };
  const shoreAt: Spot = { u: 0, v: 0, h: 0 };
  const tone: StepTone = { ...STEP_TONES.stone };

  let begun = false;
  let lastFoot = 0;
  let wasGrounded = true;
  let air = 0;
  let steps = 0;
  let lastKind: StepKind | null = null;

  let lookT = -1e9;
  let lookU = 1e9;
  let lookV = 1e9;
  let surface = surfaceAt(0, 0);
  let depth = 0;
  let leaves = 0.3;
  let shore = 99;
  let windNext = -1e9;

  // Each perch's next song (context s), songs left in its bout, and its own seeded numbers.
  const next = new Float64Array(PERCHES.length);
  const left = new Int32Array(PERCHES.length);
  const rands = PERCHES.map((p) => seeded(p.seed));
  const after: NextSong = { wait: 0, left: 0 };
  PERCHES.forEach((p, i) => {
    const habits = SPECIES[p.species];
    left[i] = habits.bout[0] + Math.floor(rands[i]() * (habits.bout[1] - habits.bout[0] + 1));
    next[i] = i === FIRST_SINGER.perch ? FIRST_SINGER.at : 6 + rands[i]() * 50;
  });

  const look = (f: AudioFrame, now: number) => {
    lookT = now;
    lookU = f.u;
    lookV = f.v;
    surface = surfaceAt(f.u, f.v);
    depth = waterDepthAt(f.u, f.v);
    leaves = leafiness(f.u, f.v, surface);
    // Standing in the water the lapping is round the legs; on a bridge over it, it is at the nearest bank.
    const edge = Math.abs(nearestShore(f.u, f.v, shoreAt));
    shore = depth > 0.02 ? -1 : edge;
  };

  const step = (f: AudioFrame, at: number, landing: boolean, foot: number) => {
    const s = surfaceAt(f.u, f.v);
    const kind = stepKind(s, waterDepthAt(f.u, f.v));
    if (landing) landingTone(kind, air, tone);
    else stepTone(kind, foot, f.speed, s === 'planting' || s === 'bank', tone);
    playStep(sound.feet[foot & 1], tone, at, 1);
    if (landing) playStep(sound.feet[(foot + 1) & 1], tone, at + 0.014, 0.8);
    lastKind = kind;
    steps++;
  };

  const placeVoice = (v: Voice, f: AudioFrame, earH: number, now: number, snap: boolean) => {
    const p = PERCHES[v.perch];
    toHead(p.u - f.u, p.v - f.v, p.h - earH, f.yaw, rel);
    const d = Math.hypot(rel[0], rel[1], rel[2]);
    aim(v.em, rel[0], rel[1], rel[2], birdGain(d), airCutoff(d), MIX.birdWet * wetAt(d), now, snap);
  };

  const voices = sound.voices;
  const freeVoice = (coo: boolean, now: number) => {
    for (let i = 0; i < voices.length; i++) if (voices[i].coo === coo && voices[i].busyUntil < now) return voices[i];
    return null;
  };

  const update = (f: AudioFrame, now: number, windT: number, windU: number, windV: number) => {
    const earH = f.h + EAR_M;
    if (!begun) {
      begun = true;
      lastFoot = footfall(f.walked);
      wasGrounded = f.grounded;
    }
    if (now - lookT > LOOK_S || Math.abs(f.u - lookU) + Math.abs(f.v - lookV) > LOOK_M) look(f, now);

    // Footsteps: one each time the walk passes a footfall, timed from when it did; a landing after a fall.
    if (f.grounded) {
      const k = footfall(f.walked);
      if (!wasGrounded && air > LANDING_AIR_S) {
        step(f, now + STEP_LEAD_S, true, k);
        lastFoot = k;
      } else if (k > lastFoot) {
        lastFoot = k;
        const ago = Math.min(0.03, Math.max(0, (f.walked - (STEP_PHASE_M + k * STEP_M)) / Math.max(f.speed, 0.3)));
        step(f, Math.max(now + 0.004, now + STEP_LEAD_S - ago), false, k);
      }
      air = 0;
    } else air += f.dt;
    wasGrounded = f.grounded;

    // The fall: the pool's roar (hidden by the crag from above and behind the lip) and the sheet's hiss.
    const hidden = fallHidden(f.u, f.v, earH);
    toHead(FALL_POOL.u - f.u, FALL_POOL.v - f.v, FALL_POOL.h - earH, f.yaw, rel);
    let d = Math.hypot(rel[0], rel[1], rel[2]);
    aim(sound.fallPool, rel[0], rel[1], rel[2], fallGain(d) * (1 - 0.68 * hidden), airCutoff(d) * (1 - 0.6 * hidden), MIX.fallWet * wetAt(d), now);
    toHead(FALL_SHEET.u - f.u, FALL_SHEET.v - f.v, FALL_SHEET.h - earH, f.yaw, rel);
    d = Math.hypot(rel[0], rel[1], rel[2]);
    aim(sound.fallSheet, rel[0], rel[1], rel[2], fallGain(d), airCutoff(d), 0, now);

    // The stream, from the nearest of its water (out of sight, and duller, from below the lip).
    const under = streamHidden(f.u, f.v, earH);
    nearestStream(f.u, f.v, spot);
    toHead(spot.u - f.u, spot.v - f.v, spot.h - earH, f.yaw, rel);
    d = Math.hypot(rel[0], rel[1], rel[2]);
    aim(sound.stream, rel[0], rel[1], rel[2], streamGain(d) * (1 - 0.6 * under), airCutoff(d) * (1 - 0.5 * under), MIX.streamWet * wetAt(d), now);

    // Lapping at the nearest edge, or round the shins (just ahead, below the ears) when wading.
    if (depth > 0.02) {
      rel[0] = 0;
      rel[1] = 0.3 - EAR_M;
      rel[2] = -0.3;
    } else toHead(shoreAt.u - f.u, shoreAt.v - f.v, shoreAt.h - earH, f.yaw, rel);
    d = Math.hypot(rel[0], rel[1], rel[2]);
    aim(sound.lap, rel[0], rel[1], rel[2], lapGain(shore), airCutoff(d), 0, now);

    // The wind changes slowly: ten times a second is plenty.
    if (now >= windNext) {
      windNext = now + 0.1;
      blow(sound, windAt(f.u, f.v, windT, windU, windV), leaves, now);
    }

    // Birds: each perch sings when its time comes and a voice is free (birds take turns, as real ones do).
    for (let i = 0; i < PERCHES.length; i++) {
      if (next[i] > now + LOOKAHEAD_S) continue;
      const p = PERCHES[i];
      const habits = SPECIES[p.species];
      const voice = freeVoice(habits.voice === 'coo', now);
      if (!voice) {
        next[i] += 1.5 + rands[i]() * 3;
        continue;
      }
      const songs = repertoire(p.species);
      const song = songs[Math.floor(rands[i]() * songs.length)];
      const pitch = 1 + (rands[i]() - 0.5) * 0.05;
      const tempo = 1 + (rands[i]() - 0.5) * 0.08;
      const at = Math.max(next[i], now + 0.03);
      voice.perch = i;
      placeVoice(voice, f, earH, now, true);
      playSong(voice, song, at, pitch, tempo, habits.level);
      nextSong(p.species, left[i], song.length * tempo, rands[i], after);
      next[i] = at + after.wait;
      left[i] = after.left;
    }
    // A singing bird stays where it is as the visitor moves and turns.
    for (let i = 0; i < voices.length; i++) if (voices[i].perch >= 0 && voices[i].busyUntil + 2 > now) placeVoice(voices[i], f, earH, now, false);
  };

  return {
    update,
    get steps() {
      return steps;
    },
    get lastStep() {
      return lastKind;
    }
  };
}
