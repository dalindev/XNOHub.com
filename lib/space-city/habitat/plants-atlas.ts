import * as THREE from 'three';
import { seeded } from './noise';
import { TILES } from './plants-build';

// The leaves. Every card of foliage in the park shows one picture from this
// atlas: sixteen sprays, clumps and fronds, each drawn here on a canvas from a
// seed, growing up from the middle of its tile's bottom edge.
//
//    0  1   zelkova boughs (1.7 m)          2  3   birch twigs, drawn rising, hung by their card (1.2 m)
//    4  5   cherry blossom (0.72 m)         6  7   pine shoots with their tufts of needles (0.7 m)
//    8      clipped hedge, small leaves     9      azalea, leaves and flowers (0.45 m)
//   10      lavender in flower (0.6 m)     11      fountain grass with plumes (0.9 m)
//   12      reedmace, 1.1 m by 2.2 m       13      iris in flower (0.7 m)
//   14      a fern frond, 0.3 m by 0.75 m  15      white cosmos (0.6 m)
//
// Colours are as painted (sRGB); the texture is marked so, and the shader gets
// them as light. Where a picture is clear, its pixels still hold the leaves'
// average colour, so nothing dark creeps in at the edges when it is drawn small.
//
// The smaller copies of the atlas, which the graphics card reads for leaves
// far away, are made here and not by the card: averaging a spray's cover thins
// it (a quarter-covered pixel is under the cut and vanishes), so each smaller
// copy's cover is stretched until as much of the picture passes the cut as at
// full size. A crown is then as full at 200 m as it is at 5.

type Rgb = readonly [number, number, number];
type Ctx = CanvasRenderingContext2D;

const css = (c: Rgb, k = 1, a = 1) => `rgba(${Math.round(Math.min(255, c[0] * k))},${Math.round(Math.min(255, c[1] * k))},${Math.round(Math.min(255, c[2] * k))},${a})`;
const blend = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const WOOD: Rgb = [84, 62, 46];

/**
 * A leaf from (x, y) pointing along `angle`: `len` long and `wid` wide,
 * widest `belly` of the way along (0.5 is an even oval), with `teeth` saw
 * teeth a side. Its two halves are a shade apart, as a leaf folded on its
 * midrib is, with the rib and a few veins drawn lighter.
 */
function leaf(ctx: Ctx, x: number, y: number, angle: number, len: number, wid: number, colour: Rgb, belly = 0.42, teeth = 0, veins = 4) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const N = 12;
  const k = Math.log(0.5) / Math.log(belly);
  const half = (t: number) => {
    const w = (wid / 2) * Math.pow(Math.sin(Math.PI * Math.pow(t, k)), 0.85);
    return teeth ? w * (1 + 0.16 * (((t * teeth) % 1) - 0.5)) : w;
  };
  const grad = ctx.createLinearGradient(0, 0, len, 0);
  grad.addColorStop(0, css(colour, 0.8));
  grad.addColorStop(0.55, css(colour, 1));
  grad.addColorStop(1, css(colour, 1.12));
  for (const side of [1, -1]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let i = 1; i < N; i++) ctx.lineTo((i / N) * len, side * half(i / N));
    ctx.lineTo(len, 0);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    if (side < 0) {
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fill();
    }
  }
  ctx.strokeStyle = css(colour, 1.45, 0.75);
  ctx.lineWidth = Math.max(0.7, len * 0.022);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(len * 0.96, 0);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.5, len * 0.012);
  ctx.strokeStyle = css(colour, 1.3, 0.5);
  for (let i = 1; i <= veins; i++) {
    const t = i / (veins + 1.4);
    for (const side of [1, -1]) {
      ctx.beginPath();
      ctx.moveTo(t * len, 0);
      ctx.lineTo((t + 0.16) * len, side * half(Math.min(0.98, t + 0.16)) * 0.92);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** A curved blade from (x0, y0) to (x1, y1), bowed sideways by `bow`, `w` wide at its foot and pointed: grass, iris, reed. */
function blade(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, bow: number, w: number, from: Rgb, to: Rgb) {
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l = Math.hypot(dx, dy) || 1;
  const nx = -dy / l;
  const ny = dx / l;
  const cx = mx + nx * bow;
  const cy = my + ny * bow;
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, css(from, 0.78));
  grad.addColorStop(0.35, css(from));
  grad.addColorStop(1, css(to));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(x0 - (nx * w) / 2, y0 - (ny * w) / 2);
  ctx.quadraticCurveTo(cx - nx * w * 0.42, cy - ny * w * 0.42, x1, y1);
  ctx.quadraticCurveTo(cx + nx * w * 0.42, cy + ny * w * 0.42, x0 + (nx * w) / 2, y0 + (ny * w) / 2);
  ctx.closePath();
  ctx.fill();
}

function stroke(ctx: Ctx, pts: number[], width: number, colour: string) {
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.stroke();
}

function dot(ctx: Ctx, x: number, y: number, r: number, colour: string) {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

type Draw = (ctx: Ctx, S: number, rand: () => number) => void;

/** A twig that runs from (x, y) along `angle`, bending a little, with leaves by turns on either side: calls `each` for every leaf's foot. */
function twig(ctx: Ctx, rand: () => number, x: number, y: number, angle: number, len: number, width: number, every: number, each: (x: number, y: number, angle: number, t: number, side: number) => void, wood: Rgb = WOOD) {
  const steps = Math.max(2, Math.round(len / every));
  const pts = [x, y];
  const feet: [number, number, number, number][] = [];
  let a = angle;
  for (let i = 1; i <= steps; i++) {
    a += (rand() - 0.5) * 0.16;
    x += Math.cos(a) * (len / steps);
    y += Math.sin(a) * (len / steps);
    pts.push(x, y);
    feet.push([x, y, a, i / steps]);
  }
  stroke(ctx, pts, width, css(wood));
  feet.forEach(([fx, fy, fa, t], i) => each(fx, fy, fa, t, i % 2 ? 1 : -1));
  return { x, y, angle: a };
}

const UPWARD = -Math.PI / 2;

/** Zelkova: a bough of three limbs in a fan, each with side shoots in a herringbone and small saw-edged leaves in two ranks along them. */
const zelkova: Draw = (ctx, S, rand) => {
  const GREEN: Rgb = [76, 120, 50];
  const tone = (): Rgb => {
    const r = rand();
    return r < 0.3 ? blend(GREEN, [116, 152, 62], rand()) : r < 0.55 ? blend(GREEN, [56, 98, 46], rand()) : GREEN;
  };
  // Leaves 7 to 9 cm long on a 1.7 m card.
  const leafOn = (x: number, y: number, a: number, side: number) => leaf(ctx, x, y, a + side * (0.7 + rand() * 0.5), S * (0.04 + rand() * 0.016), S * (0.021 + rand() * 0.008), tone(), 0.4, 7, 3);
  const shoot = (x: number, y: number, a: number, len: number) =>
    twig(ctx, rand, x, y, a, len, S * 0.004, S * 0.03, (fx, fy, fa, _t, side) => {
      leafOn(fx, fy, fa, side);
      if (rand() < 0.3) leafOn(fx, fy, fa, -side);
    });
  const limb = (x: number, y: number, a: number, len: number, w: number) =>
    twig(ctx, rand, x, y, a, len, w, S * 0.046, (fx, fy, fa, t, side) => {
      // Shoots shorten towards the limb's tip: each limb is a fan of its own.
      shoot(fx, fy, fa + side * (0.62 + rand() * 0.5), S * (0.2 - 0.11 * t) * (0.75 + rand() * 0.5));
      if (rand() < 0.4) leafOn(fx, fy, fa, -side);
    });
  const lean = (rand() - 0.5) * 0.2;
  const first = rand() < 0.5 ? 1 : -1;
  limb(S * 0.5, S * 0.985, UPWARD + lean, S * 0.84, S * 0.011);
  limb(S * 0.5, S * 0.93, UPWARD + lean + first * (0.52 + rand() * 0.12), S * 0.5, S * 0.007);
  limb(S * 0.5, S * 0.84, UPWARD + lean - first * (0.5 + rand() * 0.14), S * 0.47, S * 0.007);
};

/** Birch: thin dark twigs fanning from one point, with small pointed leaves on stalks, well apart, so the sky shows through. */
const birch: Draw = (ctx, S, rand) => {
  const GREEN: Rgb = [102, 146, 58];
  const tone = (): Rgb => {
    const r = rand();
    return r < 0.3 ? blend(GREEN, [140, 170, 66], rand()) : r < 0.4 ? blend(GREEN, [178, 178, 70], rand() * 0.8) : r < 0.62 ? blend(GREEN, [76, 118, 52], rand()) : GREEN;
  };
  const DARK: Rgb = [58, 42, 36];
  const strands = 9 + Math.floor(rand() * 3);
  for (let i = 0; i < strands; i++) {
    const a = UPWARD + ((i + 0.5) / strands - 0.5) * 0.86 + (rand() - 0.5) * 0.1;
    // Longest in the middle, and no two the same: the card has no straight bottom edge when it hangs.
    const len = S * (0.5 + 0.42 * rand()) * (1 - 0.25 * Math.abs((i + 0.5) / strands - 0.5));
    twig(ctx, rand, S / 2 + (rand() - 0.5) * S * 0.04, S * 0.985, a, len, S * 0.005, S * 0.042, (x, y, ta, t, side) => {
      if (t < 0.12) return;
      const out = ta + side * (0.9 + rand() * 0.5);
      // A stalk, then the leaf hanging on along the twig's way. Leaves 5 cm long on a 1.2 m card.
      const sx = x + Math.cos(out) * S * 0.018;
      const sy = y + Math.sin(out) * S * 0.018;
      stroke(ctx, [x, y, sx, sy], S * 0.003, css(DARK));
      leaf(ctx, sx, sy, ta + side * (0.35 + rand() * 0.5), S * (0.046 + rand() * 0.016), S * (0.034 + rand() * 0.01), tone(), 0.34, 9, 3);
      if (rand() < 0.3) leaf(ctx, x, y, ta - side * (0.5 + rand() * 0.6), S * (0.042 + rand() * 0.012), S * (0.03 + rand() * 0.008), tone(), 0.34, 9, 3);
    }, DARK);
  }
};

/** A cherry flower, 3 to 4 cm across: five notched petals, palest at the rim and pink at the heart, seen any way round. */
function cherryFlower(ctx: Ctx, rand: () => number, x: number, y: number, r: number) {
  const PETAL: Rgb = [226, 190, 204];
  const turn = rand() * Math.PI * 2;
  const tint = rand();
  // Seen from the side a flower is an oval.
  const squash = 0.55 + rand() * 0.45;
  const tilt = rand() * Math.PI;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(1, squash);
  for (let i = 0; i < 5; i++) {
    const a = turn + (i / 5) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    ctx.save();
    ctx.rotate(a);
    const grad = ctx.createLinearGradient(0, 0, r, 0);
    grad.addColorStop(0, css(blend([212, 130, 162], PETAL, tint * 0.5)));
    grad.addColorStop(0.45, css(blend(PETAL, [236, 214, 222], tint)));
    grad.addColorStop(1, css(blend(PETAL, [242, 226, 232], tint)));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(r * 0.3, -r * 0.6, r * 0.95, -r * 0.55, r, -r * 0.1);
    ctx.lineTo(r * 0.86, 0);
    ctx.lineTo(r, r * 0.1);
    ctx.bezierCurveTo(r * 0.95, r * 0.55, r * 0.3, r * 0.6, 0, 0);
    ctx.fill();
    ctx.restore();
  }
  dot(ctx, 0, 0, r * 0.2, css([196, 96, 128]));
  ctx.restore();
  for (let i = 0; i < 4; i++) {
    const a = rand() * Math.PI * 2;
    dot(ctx, x + Math.cos(a) * r * 0.26, y + Math.sin(a) * r * 0.26 * squash, Math.max(0.6, r * 0.05), css([226, 200, 120]));
  }
}

/**
 * Cherry in flower: a spray 0.72 m long. Thin dark twigs fan from its foot,
 * and along them hang clusters of three to five flowers on short stalks, a
 * hand's breadth apart, so the spray is a lace of blossom with sky through
 * it, not a sheet: a crown of such sprays reads as a cloud. A few bronze
 * young leaves.
 */
const cherry: Draw = (ctx, S, rand) => {
  const BARK: Rgb = [62, 44, 42];
  const umbels: [number, number][] = [];
  const twigs = 5 + Math.floor(rand() * 2);
  for (let i = 0; i < twigs; i++) {
    const a = UPWARD + ((i + 0.5) / twigs - 0.5) * 1.5 + (rand() - 0.5) * 0.2;
    const len = S * (0.5 + rand() * 0.4) * (1 - 0.3 * Math.abs((i + 0.5) / twigs - 0.5));
    twig(ctx, rand, S / 2 + (rand() - 0.5) * S * 0.03, S * 0.985, a, len, S * 0.007, S * 0.075, (x, y, ta, t, side) => {
      if (t < 0.18) return;
      // A spur off the twig carries the cluster.
      const out = ta + side * (0.7 + rand() * 0.6);
      const sx = x + Math.cos(out) * S * 0.03;
      const sy = y + Math.sin(out) * S * 0.03;
      stroke(ctx, [x, y, sx, sy], S * 0.004, css(BARK));
      umbels.push([sx, sy]);
      if (rand() < 0.1) leaf(ctx, x, y, ta - side * 0.8, S * 0.07, S * 0.03, [128, 100, 64], 0.42, 9, 3);
    }, BARK);
  }
  // Buds, deeper pink, among the open flowers.
  for (let i = 0; i < 26; i++) {
    const [x, y] = umbels[Math.floor(rand() * umbels.length)];
    dot(ctx, x + (rand() - 0.5) * S * 0.07, y + (rand() - 0.5) * S * 0.07, S * 0.007, css([214, 128, 156]));
  }
  for (const [x, y] of umbels) {
    const n = 3 + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      const a = rand() * Math.PI * 2;
      const d = S * (0.012 + rand() * 0.03);
      const fx = x + Math.cos(a) * d;
      const fy = y + Math.sin(a) * d;
      stroke(ctx, [x, y, fx, fy], S * 0.0025, css([120, 96, 70]));
      cherryFlower(ctx, rand, fx, fy, S * (0.022 + rand() * 0.008));
    }
  }
};

/** Pine: a brown shoot forking into tufts of long needles, each tuft a brush round its bud. */
const pine: Draw = (ctx, S, rand) => {
  const DARK: Rgb = [38, 68, 42];
  const LIGHT: Rgb = [78, 112, 56];
  const tuft = (x: number, y: number, a: number) => {
    const n = 60;
    ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      // Thickest forwards along the shoot, thinning to the sides and a few swept back.
      const off = (rand() + rand() + rand() - 1.5) * 1.5;
      const len = S * (0.15 + rand() * 0.075) * (1 - 0.25 * Math.abs(off) / 2.2);
      const ex = x + Math.cos(a + off) * len;
      const ey = y + Math.sin(a + off) * len;
      const grad = ctx.createLinearGradient(x, y, ex, ey);
      const c = blend(DARK, LIGHT, rand() * rand());
      grad.addColorStop(0, css(c, 0.75));
      grad.addColorStop(1, css(blend(c, LIGHT, 0.5), 1.1));
      ctx.strokeStyle = grad;
      ctx.lineWidth = S * (0.0055 + rand() * 0.002);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }
    dot(ctx, x, y, S * 0.012, css([122, 96, 62]));
  };
  const tips: [number, number, number][] = [];
  const end = twig(ctx, rand, S / 2, S * 0.985, UPWARD + (rand() - 0.5) * 0.2, S * 0.52, S * 0.016, S * 0.11, (x, y, a, t, side) => {
    if (t < 0.3) return;
    const e = twig(ctx, rand, x, y, a + side * (0.75 + rand() * 0.4), S * (0.2 + rand() * 0.1), S * 0.01, S * 0.1, () => {}, [96, 70, 50]);
    tips.push([e.x, e.y, e.angle]);
  }, [96, 70, 50]);
  tips.push([end.x, end.y, end.angle]);
  // From the back forwards, so the nearer tufts lie over the further.
  tips.sort((p, q) => p[1] - q[1]);
  for (const [x, y, a] of tips) tuft(x, y, a);
};

/** A clipped hedge's leaves: small, glossy, crowded into a round tuft with no gap in the middle. */
const hedge: Draw = (ctx, S, rand) => {
  const DARK: Rgb = [38, 70, 34];
  const LIGHT: Rgb = [74, 112, 48];
  const n = 150;
  for (let i = 0; i < n; i++) {
    // The later, the lighter and the nearer the eye: new growth on top.
    const f = i / n;
    const ang = rand() * Math.PI * 2;
    const far = Math.sqrt(rand()) * S * 0.4;
    const x = S / 2 + Math.cos(ang) * far;
    const y = S / 2 + Math.sin(ang) * far;
    const c = blend(DARK, LIGHT, f * f * (0.5 + rand() * 0.5));
    const len = S * (0.1 + rand() * 0.035);
    const a = rand() * Math.PI * 2;
    leaf(ctx, x, y, a, len, len * 0.52, c, 0.5, 0, 0);
    // The shine of a waxy leaf.
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    stroke(ctx, [len * 0.25, -len * 0.09, len * 0.7, -len * 0.07], len * 0.05, css(c, 1.5, 0.35));
    ctx.restore();
  }
};

/** Azalea: whorls of mid-green leaves and open pink flowers. */
const azalea: Draw = (ctx, S, rand) => {
  const DARK: Rgb = [46, 84, 40];
  const LIGHT: Rgb = [86, 124, 52];
  const flowers: [number, number][] = [];
  for (let i = 0; i < 90; i++) {
    const f = i / 90;
    const ang = rand() * Math.PI * 2;
    const far = Math.sqrt(rand()) * S * 0.4;
    const x = S / 2 + Math.cos(ang) * far;
    const y = S / 2 + Math.sin(ang) * far;
    const len = S * (0.13 + rand() * 0.05);
    leaf(ctx, x, y, rand() * Math.PI * 2, len, len * 0.4, blend(DARK, LIGHT, f * (0.4 + rand() * 0.6)), 0.55, 0, 2);
    if (rand() < 0.06) flowers.push([x, y]);
  }
  for (const [x, y] of flowers) {
    const PINK: Rgb = blend([196, 82, 122], [214, 120, 150], rand());
    const r = S * (0.07 + rand() * 0.02);
    const turn = rand() * Math.PI * 2;
    for (let i = 0; i < 5; i++) {
      const a = turn + (i / 5) * Math.PI * 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      const grad = ctx.createLinearGradient(0, 0, r, 0);
      grad.addColorStop(0, css(PINK, 0.8));
      grad.addColorStop(1, css(blend(PINK, [240, 150, 190], 0.6)));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(r * 0.55, 0, r * 0.5, r * 0.36, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    dot(ctx, x, y, r * 0.14, css([150, 40, 90]));
  }
};

/** Lavender: a grey-green mound with a head of flower spikes standing out of it. */
const lavender: Draw = (ctx, S, rand) => {
  const GREY: Rgb = [118, 140, 108];
  const foot = (): [number, number] => [S / 2 + (rand() - 0.5) * S * 0.16, S * 0.985];
  for (let i = 0; i < 70; i++) {
    const [x, y] = foot();
    const a = UPWARD + (rand() - 0.5) * 2.1;
    const len = S * (0.2 + rand() * 0.26);
    blade(ctx, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, (rand() - 0.5) * S * 0.05, S * 0.014, blend(GREY, [88, 116, 84], rand()), GREY);
  }
  const spikes: [number, number, number][] = [];
  for (let i = 0; i < 44; i++) {
    const [x, y] = foot();
    const a = UPWARD + (rand() - 0.5) * 1.15;
    const len = S * (0.52 + rand() * 0.4);
    const ex = x + Math.cos(a) * len;
    const ey = y + Math.sin(a) * len;
    stroke(ctx, [x, y, (x + ex) / 2 + (rand() - 0.5) * S * 0.03, (y + ey) / 2, ex, ey], S * 0.005, css([112, 134, 96]));
    spikes.push([ex, ey, a]);
  }
  for (const [x, y, a] of spikes) {
    const VIOLET: Rgb = blend([100, 90, 140], [136, 122, 170], rand());
    const len = S * (0.1 + rand() * 0.06);
    for (let k = 0; k < 9; k++) {
      const t = k / 9;
      const w = S * 0.014 * (1 - 0.5 * t);
      for (const side of [1, -1]) {
        dot(ctx, x - Math.cos(a) * len * (1 - t) + Math.cos(a + Math.PI / 2) * w * side * 0.6, y - Math.sin(a) * len * (1 - t) + Math.sin(a + Math.PI / 2) * w * side * 0.6, w, css(VIOLET, 0.85 + rand() * 0.3));
      }
    }
  }
};

/** Fountain grass: a spray of arching blades, green to straw, and soft buff plumes. */
const fountain: Draw = (ctx, S, rand) => {
  const GREEN: Rgb = [98, 132, 62];
  const STRAW: Rgb = [156, 148, 92];
  const plumes: [number, number, number][] = [];
  for (let i = 0; i < 110; i++) {
    const x = S / 2 + (rand() - 0.5) * S * 0.1;
    const spread = (rand() - 0.5) * 2;
    const ex = S / 2 + spread * S * 0.47;
    const ey = S * (0.05 + 0.6 * Math.abs(spread) ** 1.6 + rand() * 0.16);
    blade(ctx, x, S * 0.985, ex, ey, -spread * S * 0.18, S * 0.012, blend(GREEN, [70, 104, 52], rand()), blend(GREEN, STRAW, 0.3 + rand() * 0.7));
    if (rand() < 0.11 && Math.abs(spread) < 0.75) plumes.push([ex, ey, Math.atan2(ey - S, ex - S / 2)]);
  }
  for (const [x, y, a] of plumes) {
    const BUFF: Rgb = [178, 162, 134];
    for (let k = 0; k < 46; k++) {
      const t = rand();
      const px = x - Math.cos(a) * t * S * 0.13;
      const py = y - Math.sin(a) * t * S * 0.13;
      const out = a + (rand() < 0.5 ? 1 : -1) * (0.5 + rand() * 0.5);
      const l = S * 0.022 * (0.4 + Math.sin(Math.PI * t));
      stroke(ctx, [px, py, px + Math.cos(out) * l, py + Math.sin(out) * l], S * 0.004, css(BUFF, 0.85 + rand() * 0.3, 0.9));
    }
  }
};

/** Reedmace: tall stems with long strap leaves, some carrying a brown head. The tile is twice as tall as wide on its card. */
const reed: Draw = (ctx, S, rand) => {
  const GREEN: Rgb = [90, 124, 58];
  const TAN: Rgb = [156, 146, 88];
  for (let i = 0; i < 13; i++) {
    const x = S * (0.26 + rand() * 0.48);
    const top = S * (0.04 + rand() * 0.34);
    const lean = (rand() - 0.5) * S * 0.16;
    for (let k = 0; k < 3; k++) {
      const out = (rand() - 0.5) * S * 0.5;
      blade(ctx, x + (rand() - 0.5) * S * 0.02, S * 0.985, x + lean + out, top + S * (0.05 + rand() * 0.28) + Math.abs(out) * 0.5, -out * 0.3, S * 0.03, blend(GREEN, [66, 100, 50], rand()), blend(GREEN, TAN, rand() * 0.8));
    }
    if (rand() < 0.5) {
      stroke(ctx, [x, S * 0.985, x + lean * 0.5, (S + top) / 2, x + lean, top], S * 0.012, css([118, 138, 70]));
      // The head: a velvet-brown cylinder 15 cm long under a bare spike.
      stroke(ctx, [x + lean, top + S * 0.03, x + lean, top + S * 0.1], S * 0.034, css([92, 62, 42]));
      stroke(ctx, [x + lean - S * 0.006, top + S * 0.035, x + lean - S * 0.006, top + S * 0.095], S * 0.008, css([128, 92, 64], 1, 0.7));
    }
  }
};

/** Iris: a fan of sword leaves and three flowers, violet-blue with a yellow flash on each fall. */
const iris: Draw = (ctx, S, rand) => {
  const GREEN: Rgb = [78, 124, 82];
  for (let i = 0; i < 16; i++) {
    const x = S / 2 + (rand() - 0.5) * S * 0.14;
    const a = UPWARD + (rand() - 0.5) * 1.0;
    const len = S * (0.42 + rand() * 0.34);
    blade(ctx, x, S * 0.985, x + Math.cos(a) * len, S * 0.985 + Math.sin(a) * len, (rand() - 0.5) * S * 0.08, S * 0.04, blend(GREEN, [60, 100, 70], rand()), blend(GREEN, [120, 150, 96], rand()));
  }
  for (let i = 0; i < 3; i++) {
    const x = S / 2 + (rand() - 0.5) * S * 0.1;
    const fx = S * (0.24 + i * 0.26 + (rand() - 0.5) * 0.08);
    const fy = S * (0.1 + rand() * 0.2);
    stroke(ctx, [x, S * 0.985, (x + fx) / 2, (S + fy) / 2, fx, fy], S * 0.012, css([96, 138, 84]));
    const BLUE: Rgb = blend([86, 70, 188], [112, 86, 206], rand());
    const r = S * 0.085;
    // Three falls hanging, three standards upright.
    for (const [a, long, tone] of [[Math.PI / 2 - 0.9, 1, 0.85], [Math.PI / 2 + 0.9, 1, 0.85], [Math.PI / 2, 1.1, 0.95], [UPWARD - 0.45, 0.85, 1.25], [UPWARD + 0.45, 0.85, 1.25], [UPWARD, 0.95, 1.4]] as const) {
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(a);
      ctx.fillStyle = css(BLUE, tone);
      ctx.beginPath();
      ctx.ellipse(r * long * 0.55, 0, r * long * 0.55, r * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      if (tone < 1) {
        ctx.fillStyle = css([240, 214, 96]);
        ctx.beginPath();
        ctx.ellipse(r * 0.3, 0, r * 0.2, r * 0.07, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
};

/** A fern frond: a rib with two dozen pairs of toothed leaflets, longest a third of the way up. Narrow on its card: 0.3 m by 0.75 m. */
const fern: Draw = (ctx, S, rand) => {
  const GREEN: Rgb = [68, 124, 48];
  const pairs = 26;
  const bend = (rand() - 0.5) * 0.1;
  let x = S / 2;
  let y = S * 0.985;
  const rib = [x, y];
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    y -= (S * 0.95) / pairs;
    x += bend * S * 0.04 * t;
    rib.push(x, y);
    if (i < 2) continue;
    const reach = S * 0.46 * Math.pow(Math.sin(Math.PI * Math.pow(0.08 + 0.92 * t, 0.62)), 0.9);
    const c = blend(GREEN, [98, 150, 58], t * 0.6 + rand() * 0.3);
    for (const side of [1, -1]) {
      // Leaflets stand out from the rib and a little forwards; the tile is squeezed sideways, so they are drawn wide.
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, 0.4);
      leaf(ctx, 0, 0, side > 0 ? -0.22 : Math.PI + 0.22, reach, S * 0.075, c, 0.3, 7, 0);
      ctx.restore();
    }
  }
  stroke(ctx, rib, S * 0.016, css([104, 132, 62]));
};

/** Cosmos: feathery foliage and wide white flowers with yellow eyes on thin stems. */
const cosmos: Draw = (ctx, S, rand) => {
  const GREEN: Rgb = [82, 128, 62];
  for (let i = 0; i < 120; i++) {
    const x = S / 2 + (rand() - 0.5) * S * 0.2;
    const a = UPWARD + (rand() - 0.5) * 1.9;
    const len = S * (0.18 + rand() * 0.36);
    blade(ctx, x, S * 0.985, x + Math.cos(a) * len, S * 0.985 + Math.sin(a) * len, (rand() - 0.5) * S * 0.08, S * 0.008, blend(GREEN, [60, 104, 54], rand()), blend(GREEN, [120, 160, 80], rand()));
  }
  const heads: [number, number][] = [];
  for (let i = 0; i < 15; i++) {
    const x = S / 2 + (rand() - 0.5) * S * 0.14;
    const fx = S * (0.1 + rand() * 0.8);
    const fy = S * (0.07 + rand() * 0.36);
    stroke(ctx, [x, S * 0.985, (x + fx) / 2 + (rand() - 0.5) * S * 0.05, (S + fy) / 2, fx, fy], S * 0.005, css([96, 138, 70]));
    heads.push([fx, fy]);
  }
  for (const [x, y] of heads) {
    const r = S * (0.05 + rand() * 0.018);
    const turn = rand() * Math.PI;
    const squash = 0.55 + rand() * 0.45;
    for (let i = 0; i < 8; i++) {
      const a = turn + (i / 8) * Math.PI * 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, squash);
      ctx.rotate(a);
      ctx.fillStyle = css([244, 242, 234], 0.9 + rand() * 0.1);
      ctx.beginPath();
      ctx.ellipse(r * 0.58, 0, r * 0.46, r * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    dot(ctx, x, y, r * 0.2, css([232, 190, 62]));
  }
};

const DRAWINGS: Draw[] = [zelkova, zelkova, birch, birch, cherry, cherry, pine, pine, hedge, azalea, lavender, fountain, reed, iris, fern, cosmos];

/** The atlas's pixels, painted once per page and kept: a remount only uploads them again. */
const painted = new Map<number, Uint8Array>();

function paint(tilePx: number) {
  const had = painted.get(tilePx);
  if (had) return had;
  const size = tilePx * TILES;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  DRAWINGS.forEach((draw, i) => {
    const x = (i % TILES) * tilePx;
    const y = Math.floor(i / TILES) * tilePx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, tilePx, tilePx);
    ctx.clip();
    ctx.translate(x, y);
    draw(ctx, tilePx, seeded(7001 + i * 131));
    ctx.restore();
  });
  const data = new Uint8Array(ctx.getImageData(0, 0, size, size).data.buffer);
  // Give every clear pixel its tile's average leaf colour, so that drawn small (averaged with its neighbours) a spray keeps its colour to the edge.
  for (let i = 0; i < DRAWINGS.length; i++) {
    const x0 = (i % TILES) * tilePx;
    const y0 = Math.floor(i / TILES) * tilePx;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let y = y0; y < y0 + tilePx; y += 2) {
      for (let x = x0; x < x0 + tilePx; x += 2) {
        const k = (y * size + x) * 4;
        if (data[k + 3] < 250) continue;
        r += data[k];
        g += data[k + 1];
        b += data[k + 2];
        n++;
      }
    }
    if (!n) continue;
    r = Math.round(r / n);
    g = Math.round(g / n);
    b = Math.round(b / n);
    for (let y = y0; y < y0 + tilePx; y++) {
      for (let x = x0; x < x0 + tilePx; x++) {
        const k = (y * size + x) * 4;
        if (data[k + 3] > 20) continue;
        data[k] = r;
        data[k + 1] = g;
        data[k + 2] = b;
      }
    }
  }
  painted.set(tilePx, data);
  return data;
}

interface Level {
  data: Uint8Array;
  width: number;
  height: number;
}

/** The cover at which the shader cuts a picture out, of 255 (see ./plants-material). */
const CUT = 127.5;
/** No smaller copy is made of the atlas once a picture is this few pixels across. */
const LEAST_TILE_PX = 2;

const TO_LIGHT = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const FROM_LIGHT = Uint8Array.from({ length: 1025 }, (_, i) => {
  const c = i / 1024;
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
});

const chains = new Map<number, Level[]>();

/** The atlas at full size and each size below it, down to pictures LEAST_TILE_PX across, each keeping its pictures' cover. */
function levelsOf(tilePx: number): Level[] {
  const had = chains.get(tilePx);
  if (had) return had;
  const base = paint(tilePx);
  let size = tilePx * TILES;
  const levels: Level[] = [{ data: base, width: size, height: size }];

  // How much of each picture passes the cut at full size.
  const share = new Float32Array(TILES * TILES);
  for (let t = 0; t < share.length; t++) {
    const x0 = (t % TILES) * tilePx;
    const y0 = Math.floor(t / TILES) * tilePx;
    let n = 0;
    for (let y = y0; y < y0 + tilePx; y++) for (let x = x0; x < x0 + tilePx; x++) if (base[(y * size + x) * 4 + 3] >= CUT) n++;
    share[t] = n / (tilePx * tilePx);
  }

  let from = base;
  // Cover as averaged, before it is stretched: each size is averaged from the true cover of the one above.
  let cover = new Float32Array(size * size);
  for (let i = 0; i < cover.length; i++) cover[i] = base[i * 4 + 3];
  const bins = new Uint32Array(256);
  for (let tile = tilePx >> 1; tile >= LEAST_TILE_PX; tile >>= 1) {
    const half = size >> 1;
    const data = new Uint8Array(half * half * 4);
    const next = new Float32Array(half * half);
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        const i0 = y * 2 * size + x * 2;
        const i1 = i0 + 1;
        const i2 = i0 + size;
        const i3 = i2 + 1;
        // Colour is averaged as light, the leafier pixels counting for more.
        const w0 = cover[i0] + 2;
        const w1 = cover[i1] + 2;
        const w2 = cover[i2] + 2;
        const w3 = cover[i3] + 2;
        const w = (w0 + w1 + w2 + w3) / 1024;
        const k = (y * half + x) * 4;
        for (let c = 0; c < 3; c++) {
          const light = TO_LIGHT[from[i0 * 4 + c]] * w0 + TO_LIGHT[from[i1 * 4 + c]] * w1 + TO_LIGHT[from[i2 * 4 + c]] * w2 + TO_LIGHT[from[i3 * 4 + c]] * w3;
          data[k + c] = FROM_LIGHT[Math.min(1024, Math.round(light / w))];
        }
        next[y * half + x] = (cover[i0] + cover[i1] + cover[i2] + cover[i3]) / 4;
      }
    }
    for (let t = 0; t < share.length; t++) {
      const x0 = (t % TILES) * tile;
      const y0 = Math.floor(t / TILES) * tile;
      bins.fill(0);
      for (let y = y0; y < y0 + tile; y++) for (let x = x0; x < x0 + tile; x++) bins[Math.min(255, Math.round(next[y * half + x]))]++;
      // Down from the fullest pixels until this picture's share of them is counted in: the cover of the last is to become the cut.
      const want = share[t] * tile * tile;
      let level = 255;
      let seen = bins[255];
      while (level > 8 && seen < want) seen += bins[--level];
      const stretch = Math.max(0.7, Math.min(8, CUT / level));
      for (let y = y0; y < y0 + tile; y++) {
        for (let x = x0; x < x0 + tile; x++) data[(y * half + x) * 4 + 3] = Math.min(255, Math.round(next[y * half + x] * stretch));
      }
    }
    levels.push({ data, width: half, height: half });
    from = data;
    cover = next;
    size = half;
  }
  chains.set(tilePx, levels);
  return levels;
}

/** The leaf atlas as a texture: `tilePx` pixels to a tile (512 for the best quality), sixteen tiles. */
export function makeLeafAtlas(tilePx: number) {
  const levels = levelsOf(tilePx);
  const size = tilePx * TILES;
  const texture = new THREE.DataTexture(levels[0].data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = 'habitat-leaves';
  texture.colorSpace = THREE.SRGBColorSpace;
  // Its own smaller copies (see the top of this file), not the graphics card's.
  texture.mipmaps = levels;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}
