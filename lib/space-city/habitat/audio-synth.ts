import { seeded } from './noise';

// The park's raw sound, made once as plain sample arrays from seeded numbers
// (no recordings): noise to shape into water and wind, crackle to break noise
// into grit and leaves, the stream's babble, the lapping at the pond's edge,
// slow wobbles for the fall's surges, and the short tail of echoes that the
// trees and the ground give back. Every buffer loops without a click: what
// spills past the end is wrapped round to the start, and a filter is run once
// round the loop to settle before the pass that is kept.

/**
 * Gaussian-like noise with an RMS of `rms`: each sample the sum of the four bytes of one draw of ./noise's seeded()
 * generator (mulberry32, inlined here: a few million samples are made at once). It never passes ±3.5 times `rms`.
 */
export function noise(n: number, seed: number, rms = 0.25): Float32Array {
  const out = new Float32Array(n);
  // Four bytes, each 0 to 255: their sum has a mean of 510 and a spread of √(4 × (256² − 1) / 12).
  const k = rms / Math.sqrt((4 * (256 * 256 - 1)) / 12);
  let a = seed >>> 0;
  for (let i = 0; i < n; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    t = (t ^ (t >>> 14)) >>> 0;
    out[i] = ((t & 255) + ((t >>> 8) & 255) + ((t >>> 16) & 255) + (t >>> 24) - 510) * k;
  }
  return out;
}

/**
 * A smooth random wobble, ±1 at its extremes, that loops over `n` samples: whole cycles only, from one a loop up to
 * `top`, each weaker than the last as 1/k^tilt. A drifting line with a little flutter on it, for slow changes in level.
 */
export function wobble(n: number, top: number, tilt: number, seed: number): Float32Array {
  const rand = seeded(seed);
  // Worked out at 16 points a cycle of its fastest part, then joined up smoothly (Catmull-Rom).
  const m = Math.max(64, top * 16);
  const c = new Float64Array(m);
  for (let k = 1; k <= top; k++) {
    const a = k ** -tilt;
    const ph = rand() * Math.PI * 2;
    for (let i = 0; i < m; i++) c[i] += a * Math.sin((2 * Math.PI * k * i) / m + ph);
  }
  let peak = 1e-9;
  for (let i = 0; i < m; i++) peak = Math.max(peak, Math.abs(c[i]));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / n) * m;
    const j = Math.floor(x);
    const f = x - j;
    const p0 = c[(j - 1 + m) % m];
    const p1 = c[j % m];
    const p2 = c[(j + 1) % m];
    const p3 = c[(j + 2) % m];
    const y = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
    out[i] = y / peak;
  }
  return out;
}

/**
 * Crackle, for breaking noise into grains: `n` samples of short soft clicks (raised cosines `width` seconds wide) at
 * `perSecond` on average, most faint and a few strong, wrapped round so the loop is seamless. Scaled to an RMS of 1,
 * so noise gated by it keeps about the same power, with the tallest grains rounded off (to some five times that): a
 * crunch, not a spike.
 */
export function crackle(n: number, rate: number, perSecond: number, width: number, seed: number): Float32Array {
  const rand = seeded(seed);
  const out = new Float32Array(n);
  const count = Math.round((n / rate) * perSecond);
  const w = Math.max(2, Math.round(width * rate));
  for (let c = 0; c < count; c++) {
    const at = Math.floor(rand() * n);
    const a = rand() ** 3;
    for (let i = 0; i < w; i++) out[(at + i) % n] += a * 0.5 * (1 - Math.cos((2 * Math.PI * (i + 0.5)) / w));
  }
  normalise(out, 1);
  for (let i = 0; i < n; i++) out[i] = 3.5 * Math.tanh(out[i] / 3.5);
  normalise(out, 1);
  return out;
}

/** A one-pole lowpass round a loop, in place: one pass to settle, one kept, so the end runs on into the start. */
function lowpassLoop(x: Float32Array, rate: number, hz: number) {
  const a = Math.exp((-2 * Math.PI * hz) / rate);
  let y = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < x.length; i++) {
      y = x[i] * (1 - a) + y * a;
      if (pass === 1) x[i] = y;
    }
  }
}

/** Scale in place to an RMS of `rms`. */
function normalise(x: Float32Array, rms: number) {
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
  const k = rms / Math.sqrt(Math.max(sum / x.length, 1e-12));
  for (let i = 0; i < x.length; i++) x[i] *= k;
}

/** Round off, in place, the few peaks of a sound of RMS 1 that stand more than about 4 times above it (12 dB). */
function soften(x: Float32Array) {
  for (let i = 0; i < x.length; i++) x[i] = 4 * Math.tanh(x[i] / 4);
}

/**
 * One bubble ringing (Minnaert's resonance): a tone that dies away in a few milliseconds and rises in pitch as it does
 * (as the bubble nears the surface), added in at sample `at` and wrapped round the loop. Damping after van den Doel:
 * d = 0.13 f + 0.0072 f^1.5 per second.
 */
function bubble(out: Float32Array, rate: number, at: number, hz: number, amp: number, rise: number) {
  const d = 0.13 * hz + 0.0072 * hz ** 1.5;
  const len = Math.min(out.length, Math.ceil((5 / d) * rate));
  const decay = Math.exp(-d / rate);
  let a = amp;
  let phase = 0;
  let step = (2 * Math.PI * hz) / rate;
  const grow = (step * rise * d) / rate;
  for (let i = 0; i < len; i++) {
    // A soft start (a quarter of a cycle), so the bubble does not click.
    const on = i < 6 ? i / 6 : 1;
    out[(at + i) % out.length] += a * on * Math.sin(phase);
    phase += step;
    step += grow;
    a *= decay;
  }
}

/**
 * The stream: water running over stones, heard as many small bubbles ringing, in bursts as the water tumbles, over a
 * soft rush. `seconds` long at `rate`, RMS 0.25.
 */
export function babble(rate: number, seconds: number, seed: number): Float32Array {
  const rand = seeded(seed);
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n);
  // Tumbles: some 14 a second, each a burst of a few bubbles over 20 to 90 ms.
  const tumbles = Math.round(seconds * 14);
  for (let b = 0; b < tumbles; b++) {
    const at = rand() * n;
    const count = 1 + Math.floor(rand() ** 2 * 14);
    const spread = (0.02 + rand() * 0.07) * rate;
    // Each tumble has its own size of bubble, so its pitches cluster.
    const centre = Math.log(380) + rand() ** 1.4 * (Math.log(2300) - Math.log(380));
    for (let k = 0; k < count; k++) {
      const hz = Math.exp(centre + (rand() - 0.5) * 0.5);
      const amp = (0.25 + 0.75 * rand()) * (hz / 800) ** -0.5;
      bubble(out, rate, Math.floor(at + rand() * spread), hz, amp, 0.1);
    }
  }
  // The rush under it: noise, dark, at about a quarter of the bubbles' power.
  const rush = noise(n, seed + 1, 1);
  lowpassLoop(rush, rate, 520);
  lowpassLoop(rush, rate, 900);
  normalise(rush, 1);
  normalise(out, 1);
  for (let i = 0; i < n; i++) out[i] = out[i] * 0.9 + rush[i] * 0.45;
  normalise(out, 1);
  soften(out);
  normalise(out, 0.25);
  return out;
}

/**
 * Lapping at the pond's edge: wavelets slapping softly on the bank every second or so (now and then a second one just
 * after), each a short swell of dark noise with a bubble or two after it, over a faint wash. RMS 0.25.
 */
export function lapping(rate: number, seconds: number, seed: number): Float32Array {
  const rand = seeded(seed);
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n);
  const grain = noise(n, seed + 7, 1);
  lowpassLoop(grain, rate, 1400);
  let t = rand() * 0.5;
  while (t < seconds) {
    const laps = rand() < 0.3 ? 2 : 1;
    for (let l = 0; l < laps; l++) {
      const at = Math.floor((t + l * (0.16 + rand() * 0.14)) * rate);
      const amp = (0.5 + 0.5 * rand()) * (l === 0 ? 1 : 0.55);
      const rise = (0.02 + rand() * 0.035) * rate;
      const fall = (0.06 + rand() * 0.1) * rate;
      const len = Math.ceil(rise + fall * 5);
      // Darker or brighter slaps: a second, slower pole on some of them.
      const dark = rand();
      let y = 0;
      const a = Math.exp((-2 * Math.PI * (380 + dark * 700)) / rate);
      for (let i = 0; i < len; i++) {
        const env = i < rise ? 0.5 - 0.5 * Math.cos((Math.PI * i) / rise) : Math.exp(-(i - rise) / fall);
        const j = (at + i) % n;
        y = grain[j] * (1 - a) + y * a;
        out[j] += amp * env * y * 6;
      }
      if (rand() < 0.7) bubble(out, rate, at + Math.floor(rise + rand() * 0.1 * rate), 500 + rand() * 900, amp * 0.25, 0.1);
    }
    t += 0.45 + rand() * 1.6;
  }
  const wash = noise(n, seed + 9, 1);
  lowpassLoop(wash, rate, 260);
  lowpassLoop(wash, rate, 260);
  normalise(wash, 1);
  normalise(out, 1);
  for (let i = 0; i < n; i++) out[i] += wash[i] * 0.12;
  normalise(out, 1);
  soften(out);
  normalise(out, 0.25);
  return out;
}

/**
 * The echoes the park gives back: a pair of decaying noise tails (one an ear) `seconds` long, after a 12 ms gap,
 * dying away in about 1.1 s at low pitch and much sooner at high (leaves and grass soak up the treble), each scaled to
 * unit energy so a send's gain is the echo's level.
 */
export function echoes(rate: number, seconds: number, seed: number): [Float32Array, Float32Array] {
  const n = Math.round(rate * seconds);
  const gap = Math.round(0.012 * rate);
  const RT60 = 1.1;
  const fall = Math.exp(-6.91 / (RT60 * rate));
  const make = (s: number) => {
    const out = noise(n, s, 1);
    let y = 0;
    let env = 1;
    let a = 0;
    for (let i = 0; i < n; i++) {
      if (i < gap) {
        out[i] = 0;
        continue;
      }
      // The tail darkens as it goes: 9 kHz at first, 1.5 kHz after a second (worked out every 64 samples).
      if (((i - gap) & 63) === 0) a = Math.exp((-2 * Math.PI * (1500 + 7500 * Math.exp(-(i - gap) / rate / 0.25))) / rate);
      y = out[i] * (1 - a) + y * a;
      out[i] = y * env;
      env *= fall;
    }
    let sum = 0;
    for (let i = 0; i < n; i++) sum += out[i] * out[i];
    const k = 1 / Math.sqrt(Math.max(sum, 1e-12));
    for (let i = 0; i < n; i++) out[i] *= k;
    return out;
  };
  return [make(seed), make(seed + 1)];
}
