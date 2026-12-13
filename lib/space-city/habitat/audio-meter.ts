// Numbers about a stretch of sound, for checking the park's mix without ears:
// how loud it is (RMS and peak, in dB below full scale) and where its power
// lies (below 250 Hz, 250 Hz to 4 kHz, above 4 kHz, and octave by octave).
// Plain arrays in, numbers out: the same in a test as in a browser's probe.

/** What silence reads as (dB): a number, where the logarithm of nothing would be minus infinity. */
export const SILENT_DB = -200;

export function db(x: number) {
  return x > 0 ? Math.max(SILENT_DB, 20 * Math.log10(x)) : SILENT_DB;
}

/** A second-order Butterworth section (RBJ's cookbook), lowpass or highpass, run over `x` in place. */
function section(x: Float32Array, rate: number, hz: number, high: boolean) {
  const w = (2 * Math.PI * Math.min(hz, rate * 0.45)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const b1 = (high ? -(1 + cos) : 1 - cos) / a0;
  const b0 = Math.abs(b1) / 2;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = b0 * x0 + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    x[i] = y0;
  }
}

export function rms(x: Float32Array) {
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, x.length));
}

/** The RMS of `x` between `lo` and `hi` Hz (0 or Infinity for an open end), through fourth-order filters. */
export function bandRms(x: Float32Array, rate: number, lo: number, hi: number) {
  const y = Float32Array.from(x);
  if (lo > 0) {
    section(y, rate, lo, true);
    section(y, rate, lo, true);
  }
  if (hi < rate / 2) {
    section(y, rate, hi, false);
    section(y, rate, hi, false);
  }
  return rms(y);
}

export interface Levels {
  rmsDb: number;
  peakDb: number;
  lowDb: number;
  midDb: number;
  highDb: number;
  anyNaN: boolean;
}

/** Levels of a sound of one or more channels, each the power mean of its channels. */
export function levels(channels: readonly Float32Array[], rate: number): Levels {
  let peak = 0;
  let anyNaN = false;
  const power = [0, 0, 0, 0];
  for (const x of channels) {
    for (let i = 0; i < x.length; i++) {
      const s = x[i];
      if (s !== s) anyNaN = true;
      else if (Math.abs(s) > peak) peak = Math.abs(s);
    }
    power[0] += rms(x) ** 2;
    power[1] += bandRms(x, rate, 0, 250) ** 2;
    power[2] += bandRms(x, rate, 250, 4000) ** 2;
    power[3] += bandRms(x, rate, 4000, Infinity) ** 2;
  }
  const n = Math.max(1, channels.length);
  const level = (p: number) => db(Math.sqrt(p / n));
  return { rmsDb: level(power[0]), peakDb: db(peak), lowDb: level(power[1]), midDb: level(power[2]), highDb: level(power[3]), anyNaN };
}

/** The centres of the octave bands `octaves` reads (Hz): 63 Hz to 8 kHz. */
export const OCTAVES = [63, 125, 250, 500, 1000, 2000, 4000, 8000] as const;

/** The level in each octave band (dB), and the spectrum's centre of power on a log scale of pitch (Hz). */
export function octaves(x: Float32Array, rate: number) {
  const bands = OCTAVES.map((f) => bandRms(x, rate, f / Math.SQRT2, f * Math.SQRT2) ** 2);
  const total = bands.reduce((a, b) => a + b, 0);
  const centre = total > 0 ? Math.exp(bands.reduce((s, p, i) => s + p * Math.log(OCTAVES[i]), 0) / total) : 0;
  return { bandsDb: bands.map((p) => Math.round(db(Math.sqrt(p)) * 10) / 10), centreHz: Math.round(centre) };
}
