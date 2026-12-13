import { describe, expect, it } from 'vitest';
import { NOTE_GAP, PERCHES, SPECIES, nextSong, repertoire, type Species } from './audio-birds';
import { seeded } from './noise';
import { insideOutline, terrainAt } from './park';

const ALL = Object.keys(SPECIES) as Species[];

/** The range each species sings in (Hz), with room for vibrato and a song's transposition. */
const RANGE: Record<Species, [number, number]> = {
  robin: [1800, 9500],
  blackbird: [900, 8500],
  warbler: [2000, 6500],
  wren: [2500, 9500],
  pigeon: [300, 700]
};

describe('the birds’ songs', () => {
  it('are the same songs every time, as many as each species knows', () => {
    for (const s of ALL) {
      const songs = repertoire(s);
      expect(songs).toHaveLength(SPECIES[s].songs);
      expect(repertoire(s)).toBe(songs);
    }
  });

  it('differ from one another within a repertoire', () => {
    for (const s of ALL) {
      const songs = repertoire(s);
      const firsts = new Set(songs.map((song) => Math.round(song.notes[0].f0)));
      expect(firsts.size).toBeGreaterThan(songs.length / 2);
    }
  });

  it('are phrases of half a second to four seconds, of notes that never overlap', () => {
    for (const s of ALL) {
      for (const song of repertoire(s)) {
        expect(song.length).toBeGreaterThan(0.5);
        expect(song.length).toBeLessThan(4);
        song.notes.forEach((n, i) => {
          expect(n.dur).toBeGreaterThanOrEqual(0.012);
          expect(n.amp).toBeGreaterThan(0);
          expect(n.amp).toBeLessThanOrEqual(1);
          if (i > 0) expect(n.t).toBeGreaterThanOrEqual(song.notes[i - 1].t + song.notes[i - 1].dur + NOTE_GAP - 1e-9);
        });
      }
    }
  });

  it('keep each species to its own pitch: thin and high for the robin and wren, low and hollow for the pigeon', () => {
    for (const s of ALL) {
      const [lo, hi] = RANGE[s];
      for (const song of repertoire(s)) {
        for (const n of song.notes) {
          for (const f of [n.f0, n.f1, n.fm || n.f0]) {
            expect(f * (1 - n.vibDepth)).toBeGreaterThan(lo);
            expect(f * (1 + n.vibDepth)).toBeLessThan(hi);
          }
        }
      }
    }
  });

  it('fall in a warbler’s song and stay level in a wren’s trill', () => {
    for (const song of repertoire('warbler')) {
      const n = song.notes;
      expect(n[n.length - 1].f0).toBeLessThan(n[0].f0);
    }
    const trills = repertoire('wren').flatMap((song) => song.notes.slice(1).filter((n, i) => n.f0 === song.notes[i].f0));
    expect(trills.length).toBeGreaterThan(20);
  });
});

describe('where and when birds sing', () => {
  it('sing from places on the hilltop, above the ground', () => {
    for (const p of PERCHES) {
      expect(insideOutline(p.u, p.v)).toBeGreaterThan(0);
      expect(p.h).toBeGreaterThan(terrainAt(p.u, p.v) + 1);
      expect(p.h).toBeLessThan(terrainAt(p.u, p.v) + 16);
    }
    expect(new Set(PERCHES.map((p) => p.species)).size).toBe(ALL.length);
  });

  it('sing in bouts: the species’ gap between songs, then a long silence', () => {
    const rand = seeded(5);
    const within = nextSong('blackbird', 3, 2, rand);
    expect(within.left).toBe(2);
    expect(within.wait).toBeGreaterThanOrEqual(2 + SPECIES.blackbird.gap[0]);
    expect(within.wait).toBeLessThanOrEqual(2 + SPECIES.blackbird.gap[1]);
    const end = nextSong('blackbird', 1, 2, rand);
    expect(end.wait).toBeGreaterThanOrEqual(2 + SPECIES.blackbird.rest[0]);
    expect(end.left).toBeGreaterThanOrEqual(SPECIES.blackbird.bout[0]);
    expect(end.left).toBeLessThanOrEqual(SPECIES.blackbird.bout[1]);
  });

  it('sing sparsely: one to four songs a minute from each bird, over an hour', () => {
    for (const s of ALL) {
      const rand = seeded(9);
      let t = 0;
      let left = SPECIES[s].bout[0];
      let songs = 0;
      const length = repertoire(s)[0].length;
      while (t < 3600) {
        songs++;
        const n = nextSong(s, left, length, rand);
        t += n.wait;
        left = n.left;
      }
      const perMinute = songs / 60;
      expect(perMinute).toBeGreaterThan(s === 'pigeon' ? 0.5 : 1);
      expect(perMinute).toBeLessThan(s === 'pigeon' ? 6 : 4);
    }
  });
});
