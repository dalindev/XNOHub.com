import { describe, expect, it } from 'vitest';
import { SILENT_DB, bandRms, db, levels, octaves, rms } from './audio-meter';
import { babble, crackle, echoes, lapping, noise, wobble } from './audio-synth';

const RATE = 48000;

/** The largest step between neighbouring samples anywhere in a loop, and the step across its seam. */
function steps(x: Float32Array) {
  let most = 0;
  let mean = 0;
  for (let i = 1; i < x.length; i++) {
    const d = Math.abs(x[i] - x[i - 1]);
    most = Math.max(most, d);
    mean += d / x.length;
  }
  return { most, mean, seam: Math.abs(x[0] - x[x.length - 1]) };
}

describe('the raw sound', () => {
  it('makes the same noise for the same seed, at the RMS asked, never past 3.5 times it', () => {
    const a = noise(48000, 3);
    expect(noise(48000, 3)).toEqual(a);
    expect(noise(48000, 4)).not.toEqual(a);
    expect(rms(a)).toBeCloseTo(0.25, 2);
    let peak = 0;
    for (const s of a) peak = Math.max(peak, Math.abs(s));
    expect(peak).toBeLessThanOrEqual(0.25 * 3.5);
  });

  it('wobbles smoothly between −1 and 1 and loops without a step', () => {
    const w = wobble(8000 * 6, 18, 0.85, 1);
    let lo = 0;
    let hi = 0;
    for (const s of w) {
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    expect(hi).toBeLessThanOrEqual(1.02);
    expect(lo).toBeGreaterThanOrEqual(-1.02);
    expect(Math.max(hi, -lo)).toBeGreaterThan(0.97);
    const s = steps(w);
    expect(s.most).toBeLessThan(0.01);
    expect(s.seam).toBeLessThan(s.most * 1.5);
  });

  it('crackles with an RMS of 1, its tallest grains rounded off', () => {
    const c = crackle(RATE * 2, RATE, 420, 0.0006, 7);
    expect(rms(c)).toBeCloseTo(1, 3);
    let peak = 0;
    for (const s of c) peak = Math.max(peak, s);
    expect(peak).toBeLessThan(6);
    expect(Math.min(...c.slice(0, 1000))).toBeGreaterThanOrEqual(0);
  });

  it('makes the stream and the lapping at RMS 0.25, with no slap or bubble standing out alone, and loops them without a click', () => {
    for (const x of [babble(24000, 3, 1), lapping(24000, 5, 2)]) {
      expect(rms(x)).toBeCloseTo(0.25, 3);
      let peak = 0;
      for (const s of x) {
        expect(Number.isFinite(s)).toBe(true);
        peak = Math.max(peak, Math.abs(s));
      }
      // Crest under 20 dB: lapping is soft slaps and pauses, and a brook bubbles in bursts, but no one slap is a bang.
      expect(db(peak / 0.25)).toBeLessThan(20);
      const s = steps(x);
      expect(s.seam).toBeLessThan(s.most);
      expect(s.seam).toBeLessThan(s.mean * 8);
    }
  });

  it('gives back a short, darkening tail of echoes, different in each ear', () => {
    const [l, r] = echoes(RATE, 1.6, 4);
    let energy = 0;
    for (const s of l) energy += s * s;
    expect(energy).toBeCloseTo(1, 6);
    expect(Math.max(...l.slice(0, Math.round(0.011 * RATE)).map(Math.abs))).toBe(0);
    const early = rms(l.slice(Math.round(0.012 * RATE), Math.round(0.3 * RATE)));
    const late = rms(l.slice(Math.round(1.2 * RATE)));
    expect(db(late) - db(early)).toBeLessThan(-40);
    let together = 0;
    for (let i = 0; i < l.length; i++) together += l[i] * r[i];
    expect(Math.abs(together)).toBeLessThan(0.1);
  });
});

describe('the meter', () => {
  const tone = (hz: number, amp: number, seconds = 1) => Float32Array.from({ length: RATE * seconds }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / RATE));

  it('reads a sine at half of full scale as −9 dB RMS and −6 dB peak', () => {
    const l = levels([tone(1000, 0.5)], RATE);
    expect(l.rmsDb).toBeCloseTo(-9.03, 1);
    expect(l.peakDb).toBeCloseTo(-6.02, 1);
    expect(l.anyNaN).toBe(false);
  });

  it('puts a tone in its own band: 100 Hz low, 1 kHz in the middle, 8 kHz high', () => {
    for (const [hz, band] of [[100, 'lowDb'], [1000, 'midDb'], [8000, 'highDb']] as const) {
      const l = levels([tone(hz, 0.5)], RATE);
      expect(l[band]).toBeCloseTo(-9, 0);
      for (const other of ['lowDb', 'midDb', 'highDb'] as const) if (other !== band) expect(l[other]).toBeLessThan(-30);
    }
  });

  it('reads silence as −200 dB and finds a NaN', () => {
    const quiet = new Float32Array(1000);
    expect(levels([quiet], RATE).rmsDb).toBe(SILENT_DB);
    quiet[500] = NaN;
    expect(levels([quiet], RATE).anyNaN).toBe(true);
  });

  it('finds a spectrum’s centre between its octaves', () => {
    expect(octaves(tone(500, 0.5), RATE).centreHz).toBeGreaterThan(400);
    expect(octaves(tone(500, 0.5), RATE).centreHz).toBeLessThan(620);
    const mixed = Float32Array.from(tone(125, 0.5), (s, i) => s + 0.5 * Math.sin((2 * Math.PI * 4000 * i) / RATE));
    const c = octaves(mixed, RATE).centreHz;
    expect(c).toBeGreaterThan(500);
    expect(c).toBeLessThan(1000);
    expect(bandRms(tone(4000, 0.5), RATE, 0, 250)).toBeLessThan(0.001);
  });
});
