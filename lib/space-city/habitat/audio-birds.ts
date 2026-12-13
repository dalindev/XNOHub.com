import { seeded } from './noise';
import { terrainAt } from './park';

// The park's birds: five made-up species, each with a small repertoire of
// songs built from whistled notes (a tone gliding through two or three
// pitches, with a vibrato or a trill on it, swelling and fading), shaped
// after real songs: a robin's thin, wandering warble from the planting, a
// blackbird's low fluting from the treetops, a warbler's soft falling cascade
// from the groves, a wren's quick trills from the rock, and a wood pigeon's
// hoots from the belt of trees at the back. Each sings from its own place, in
// bouts of a few songs with long silences between. Plain numbers, seeded:
// ./audio-graph sings them and ./audio-director decides when.

export type Species = 'robin' | 'blackbird' | 'warbler' | 'wren' | 'pigeon';

type Rand = () => number;

/** One note: times in seconds from the start of its song, pitches in Hz. */
export interface Note {
  t: number;
  dur: number;
  /** Pitch at the start, at the turn 45% of the way through (0 for none: a straight glide), and at the end. */
  f0: number;
  fm: number;
  f1: number;
  /** Vibrato or trill: its rate (Hz) and depth (a fraction of the pitch). */
  vib: number;
  vibDepth: number;
  /** A flutter in loudness: its rate (Hz) and depth (0 to 1). */
  am: number;
  amDepth: number;
  /** Peak loudness (0 to 1), and the swell and the fade as fractions of the note. */
  amp: number;
  attack: number;
  release: number;
}

export interface Song {
  notes: readonly Note[];
  /** From the first note's start to the last one's end (s). */
  length: number;
}

export interface SpeciesHabits {
  /** Which voice sings it: a pure whistle, or the pigeon's hollow hoot. */
  voice: 'song' | 'coo';
  /** Its loudness 1 m away, as a gain (a blackbird's full song is some 85 dB there). */
  level: number;
  /** Seconds between songs in a bout, songs in a bout, and seconds of silence between bouts. */
  gap: readonly [number, number];
  bout: readonly [number, number];
  rest: readonly [number, number];
  /** How many different songs it knows. */
  songs: number;
}

export const SPECIES: Readonly<Record<Species, SpeciesHabits>> = {
  robin: { voice: 'song', level: 0.5, gap: [2.5, 5], bout: [2, 5], rest: [40, 110], songs: 12 },
  blackbird: { voice: 'song', level: 0.75, gap: [3, 7], bout: [3, 6], rest: [45, 120], songs: 10 },
  warbler: { voice: 'song', level: 0.32, gap: [4, 9], bout: [2, 5], rest: [35, 100], songs: 8 },
  wren: { voice: 'song', level: 0.7, gap: [5, 10], bout: [2, 4], rest: [50, 130], songs: 8 },
  pigeon: { voice: 'coo', level: 0.5, gap: [0.8, 1.4], bout: [3, 5], rest: [70, 160], songs: 3 }
};

const between = (rand: Rand, a: number, b: number) => a + (b - a) * rand();
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

function note(t: number, dur: number, f0: number, fm: number, f1: number, amp: number, more: Partial<Note> = {}): Note {
  return { t, dur, f0, fm, f1, vib: 0, vibDepth: 0, am: 0, amDepth: 0, amp, attack: 0.2, release: 0.4, ...more };
}

/** The shortest silence between two notes on one voice (s): its loudness must reach nothing before it swells again. */
export const NOTE_GAP = 0.006;

function finish(notes: Note[]): Song {
  for (let i = 1; i < notes.length; i++) {
    const end = notes[i - 1].t + notes[i - 1].dur + NOTE_GAP;
    if (notes[i].t < end) notes[i] = { ...notes[i], t: end };
  }
  const last = notes[notes.length - 1];
  return { notes, length: last.t + last.dur };
}

/** A robin's song: thin and wandering, 2.6 to 8 kHz, drawn-out whistles, quick slurs, short trills and high ticks. */
function robin(rand: Rand): Song {
  const notes: Note[] = [];
  const count = 7 + Math.floor(rand() * 8);
  let pitch = between(rand, 3200, 4800);
  let t = 0;
  for (let i = 0; i < count; i++) {
    // Fuller in its middle, thinning out at the end.
    const shape = 0.6 + 0.4 * Math.sin((Math.PI * (i + 0.5)) / count);
    const kind = rand();
    if (kind < 0.35) {
      const dur = between(rand, 0.09, 0.22);
      const f0 = pitch * between(rand, 0.9, 1.15);
      notes.push(note(t, dur, f0, 0, f0 * between(rand, 0.92, 1.08), shape * between(rand, 0.65, 1), { vib: between(rand, 6, 11), vibDepth: between(rand, 0.008, 0.02), attack: 0.25, release: 0.35 }));
      t += dur + between(rand, 0.03, 0.09);
    } else if (kind < 0.65) {
      const dur = between(rand, 0.03, 0.07);
      const up = rand() < 0.5;
      const f0 = pitch * (up ? 0.78 : 1.3);
      notes.push(note(t, dur, f0, 0, f0 * (up ? between(rand, 1.5, 1.85) : between(rand, 0.52, 0.66)), shape * between(rand, 0.5, 0.85), { attack: 0.15 }));
      t += dur + between(rand, 0.02, 0.06);
    } else if (kind < 0.85) {
      const dur = between(rand, 0.12, 0.28);
      const f0 = pitch * between(rand, 1, 1.35);
      notes.push(note(t, dur, f0, 0, f0 * between(rand, 0.86, 1), shape * between(rand, 0.45, 0.72), { vib: between(rand, 32, 55), vibDepth: between(rand, 0.05, 0.1), attack: 0.15, release: 0.3 }));
      t += dur + between(rand, 0.04, 0.1);
    } else {
      const f0 = between(rand, 6400, 8000);
      const ticks = rand() < 0.5 ? 1 : 2;
      for (let k = 0; k < ticks; k++) {
        notes.push(note(t, 0.02, f0, 0, f0 * 0.82, shape * 0.38, { attack: 0.25, release: 0.5 }));
        t += 0.055;
      }
      t += 0.03;
    }
    pitch = clamp(pitch * between(rand, 0.76, 1.3), 2600, 6000);
  }
  return finish(notes);
}

/** A blackbird's song: three to five low, fluted notes (1.2 to 3.2 kHz) arching and falling, often with a quiet, squeaky flourish at the end. */
function blackbird(rand: Rand): Song {
  const notes: Note[] = [];
  const fluted = 3 + Math.floor(rand() * 3);
  let pitch = between(rand, 1500, 2100);
  let t = 0;
  for (let i = 0; i < fluted; i++) {
    const dur = between(rand, 0.14, 0.32);
    const f0 = pitch * between(rand, 0.92, 1.05);
    const arch = rand() < 0.6 ? f0 * between(rand, 1.12, 1.3) : 0;
    notes.push(note(t, dur, f0, arch, f0 * between(rand, 0.82, 1), between(rand, 0.7, 1), { vib: between(rand, 4, 7), vibDepth: 0.006, attack: 0.22, release: 0.42 }));
    t += dur + between(rand, 0.04, 0.12);
    pitch = clamp(pitch * between(rand, 0.85, 1.25), 1200, 3200);
  }
  if (rand() < 0.75) {
    t += between(rand, 0.02, 0.08);
    const n = 4 + Math.floor(rand() * 6);
    let f = between(rand, 4200, 6200);
    for (let i = 0; i < n; i++) {
      const dur = between(rand, 0.02, 0.05);
      notes.push(note(t, dur, f, 0, clamp(f * between(rand, 0.7, 1.3), 3500, 8000), between(rand, 0.18, 0.35), { attack: 0.15 }));
      t += dur + between(rand, 0.008, 0.03);
      f = clamp(f * between(rand, 0.85, 1.15), 3800, 7500);
    }
  }
  return finish(notes);
}

/** A warbler's song: a soft cascade of ten to fifteen slurred notes falling from about 5 kHz, swelling then fading, sometimes with a flourish. */
function warbler(rand: Rand): Song {
  const notes: Note[] = [];
  const n = 10 + Math.floor(rand() * 6);
  let f = between(rand, 4600, 5200);
  const fall = between(rand, 0.955, 0.975);
  let t = 0;
  for (let i = 0; i < n; i++) {
    const dur = between(rand, 0.055, 0.09);
    const x = i / (n - 1);
    const amp = 0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, 0.25 + x * 0.9));
    notes.push(note(t, dur, f * 1.08, 0, f * 0.8, amp, { attack: 0.2, release: 0.45 }));
    t += dur + between(rand, 0.025, 0.05);
    f *= fall;
  }
  if (rand() < 0.6) {
    for (let i = 0; i < 2; i++) {
      notes.push(note(t, 0.05, f * 0.9, 0, f * 1.25, 0.5, { attack: 0.2 }));
      t += 0.05 + 0.03;
    }
  }
  return finish(notes);
}

/** A wren's song: quick trills of identical falling notes (5 to 7 kHz, a dozen a second and more) between short warbles. */
function wren(rand: Rand): Song {
  const notes: Note[] = [];
  const groups = 3 + Math.floor(rand() * 3);
  let t = 0;
  for (let g = 0; g < groups; g++) {
    if (rand() < 0.55) {
      const n = 7 + Math.floor(rand() * 8);
      const f0 = between(rand, 5000, 7200);
      const ratio = between(rand, 0.62, 0.8);
      const dur = between(rand, 0.022, 0.032);
      const gap = between(rand, 0.012, 0.02);
      const amp = between(rand, 0.6, 0.9);
      for (let k = 0; k < n; k++) {
        notes.push(note(t, dur, f0, 0, f0 * ratio, amp, { attack: 0.1 }));
        t += dur + gap;
      }
    } else {
      const n = 3 + Math.floor(rand() * 4);
      for (let k = 0; k < n; k++) {
        const dur = between(rand, 0.04, 0.08);
        const f0 = between(rand, 4000, 7000);
        notes.push(note(t, dur, f0, 0, f0 * between(rand, 0.7, 1.3), between(rand, 0.5, 0.85), { attack: 0.15 }));
        t += dur + between(rand, 0.015, 0.035);
      }
    }
    t += between(rand, 0.03, 0.08);
  }
  return finish(notes);
}

/** A wood pigeon's song: five soft hollow hoots, about 500 Hz, the second long and stressed: coo-COO-coo, coo-coo. */
function pigeon(rand: Rand): Song {
  const notes: Note[] = [];
  const base = between(rand, 440, 520);
  const tempo = between(rand, 0.92, 1.08);
  const durs = [0.32, 0.55, 0.3, 0.26, 0.4];
  const gaps = [0.1, 0.1, 0.42, 0.1, 0];
  const pitch = [0.98, 1.06, 0.97, 1, 0.95];
  const amps = [0.55, 1, 0.7, 0.6, 0.7];
  let t = 0;
  for (let i = 0; i < 5; i++) {
    const f = base * pitch[i];
    notes.push(note(t, durs[i] * tempo, f * 0.94, f, f * 0.9, amps[i], { am: between(rand, 18, 26), amDepth: 0.15, attack: 0.3, release: 0.45 }));
    t += (durs[i] + gaps[i]) * tempo;
  }
  return finish(notes);
}

const SINGERS: Record<Species, (rand: Rand) => Song> = { robin, blackbird, warbler, wren, pigeon };

const known = new Map<Species, readonly Song[]>();

/** The songs a species knows: the same every time (seeded), made on first asking. */
export function repertoire(species: Species): readonly Song[] {
  let songs = known.get(species);
  if (!songs) {
    const rand = seeded(0xb1d5 + species.length * 977 + species.charCodeAt(0) * 31);
    songs = Array.from({ length: SPECIES[species].songs }, () => SINGERS[species](rand));
    known.set(species, songs);
  }
  return songs;
}

/** Where a bird sings from: a spot in the park (unrolled m) and its own seed for when, and which songs. */
export interface Perch {
  species: Species;
  u: number;
  v: number;
  h: number;
  seed: number;
}

const perch = (species: Species, u: number, v: number, up: number, seed: number): Perch => ({ species, u, v, h: terrainAt(u, v) + up, seed });

/**
 * The park's singers: robins low in the planting strip's shrubs (one near where visitors arrive), blackbirds and
 * warblers in the birch groves' crowns, wrens among the ferns and pines on the rock (one by the fall), and wood
 * pigeons high in the belt of trees at the back and in the east avenue.
 */
export const PERCHES: readonly Perch[] = [
  perch('robin', -24, 10, 2.2, 11),
  perch('robin', 58, 11, 2.5, 12),
  perch('blackbird', -41, 31, 11, 13),
  perch('blackbird', 86, 98, 12, 14),
  perch('warbler', 39, 26, 8, 15),
  perch('warbler', -84, 108, 9, 16),
  perch('wren', 30, 138, 1.5, 17),
  perch('wren', -20, 150, 2, 18),
  perch('pigeon', -55, 200, 14, 19),
  perch('pigeon', 100, 40, 13, 20)
];

/** The first song heard after arriving comes from this perch, this many seconds in (the robin by the promenade). */
export const FIRST_SINGER = { perch: 0, at: 2.5 } as const;

export interface NextSong {
  /** Seconds from this song's start to the next one's. */
  wait: number;
  /** Songs left in the bout, counting the next. */
  left: number;
}

/**
 * After a song `length` s long, how long until the bird's next one starts, and how many songs are left in its bout
 * (written to `out`): the species' gap within a bout; at the bout's end, a long silence and a new bout.
 */
export function nextSong(species: Species, left: number, length: number, rand: Rand, out: NextSong = { wait: 0, left: 0 }) {
  const s = SPECIES[species];
  if (left > 1) {
    out.wait = length + between(rand, s.gap[0], s.gap[1]);
    out.left = left - 1;
  } else {
    out.left = s.bout[0] + Math.floor(rand() * (s.bout[1] - s.bout[0] + 1));
    out.wait = length + between(rand, s.rest[0], s.rest[1]);
  }
  return out;
}
