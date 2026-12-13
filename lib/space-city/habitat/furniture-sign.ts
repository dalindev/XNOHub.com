import * as THREE from 'three';
import { PARK, PATHS } from './park';

// The printed face of the park's information steles: its name, a map of the
// hilltop drawn from the park's own plan (./park), and where things are. The
// reader stands on the promenade facing into the park, so the map is drawn
// that way up: into the park (+v) at the top, −u on the right.

/** The print, in pixels: 0.54 m by 1.6 m at 950 pixels to the metre. */
const SIZE = { w: 512, h: 1518 };

const INK = '#e9eef0';
const DIM = '#9fb2bd';
const AMBER = '#f2a54a';

export function makeSignTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE.w;
  canvas.height = SIZE.h;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const font = (weight: number, px: number) => `${weight} ${px}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;

  // Deep blue enamel, a little lighter towards the top.
  const ground = g.createLinearGradient(0, 0, 0, SIZE.h);
  ground.addColorStop(0, '#173a52');
  ground.addColorStop(1, '#0c2233');
  g.fillStyle = ground;
  g.fillRect(0, 0, SIZE.w, SIZE.h);

  // The emblem: a ring round a dot, the city seen end on.
  g.strokeStyle = INK;
  g.lineWidth = 7;
  g.beginPath();
  g.arc(SIZE.w / 2, 118, 46, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = INK;
  g.beginPath();
  g.arc(SIZE.w / 2, 118, 12, 0, Math.PI * 2);
  g.fill();

  g.textAlign = 'center';
  g.fillStyle = INK;
  g.font = font(600, 50);
  g.fillText('CANOPY PARK', SIZE.w / 2, 232);
  g.fillStyle = DIM;
  g.font = font(400, 26);
  g.fillText('Valley one  ·  hilltop 40 m', SIZE.w / 2, 274);

  // The map: the hilltop, 270 m by 230 m, as wide as the print allows.
  const o = PARK.outline;
  const margin = 36;
  const scale = (SIZE.w - margin * 2) / (o.halfU * 2);
  const top = 320;
  const x = (u: number) => SIZE.w / 2 - (u - o.u) * scale;
  const y = (v: number) => top + (o.v + o.halfV - v) * scale;
  g.fillStyle = '#1d4636';
  g.strokeStyle = '#d8d2c4';
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(x(o.u + o.halfU), y(o.v + o.halfV), o.halfU * 2 * scale, o.halfV * 2 * scale, o.corner * scale);
  g.fill();
  g.stroke();
  // The promenade along the bottom edge.
  g.fillStyle = '#b9b2a3';
  g.fillRect(x(o.u + o.halfU) + 2, y(PARK.promenade.v1), o.halfU * 2 * scale - 4, (PARK.promenade.v1 - PARK.promenade.v0) * scale - 2);
  // The rock, the pond and the pool under the fall.
  const m = PARK.massif;
  g.fillStyle = '#6f6a60';
  g.beginPath();
  g.ellipse(x(m.u), y(m.v), m.a * scale, m.b * scale, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#3f86b8';
  g.beginPath();
  g.ellipse(x(PARK.pond.u), y(PARK.pond.v), PARK.pond.a * scale, PARK.pond.b * scale, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(x(PARK.plunge.u), y(PARK.plunge.v), PARK.plunge.r * scale, 0, Math.PI * 2);
  g.fill();
  // The paths, as they are laid.
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const path of PATHS) {
    g.strokeStyle = path.kind === 'steps' ? '#e6c68e' : '#e8e2d4';
    g.lineWidth = Math.max(2.5, path.width * scale * 1.2);
    g.setLineDash(path.kind === 'steps' ? [6, 5] : []);
    g.beginPath();
    path.points.forEach((p, i) => (i === 0 ? g.moveTo(x(p.u), y(p.v)) : g.lineTo(x(p.u), y(p.v))));
    g.stroke();
  }
  g.setLineDash([]);
  // The bridge, the pavilion, the fall.
  const b = PARK.bridge;
  g.strokeStyle = INK;
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(x(b.u0), y(b.v));
  g.lineTo(x(b.u1), y(b.v));
  g.stroke();
  const pv = PARK.pavilion;
  g.fillStyle = INK;
  g.beginPath();
  g.arc(x(pv.u), y(pv.v), pv.r * scale * 1.3, 0, Math.PI * 2);
  g.fill();
  const lip = PARK.stream.lip;
  g.fillStyle = '#9fd3f0';
  g.beginPath();
  g.arc(x(lip.u), y(lip.v), 6, 0, Math.PI * 2);
  g.fill();
  // You are here: the middle of the promenade.
  g.fillStyle = AMBER;
  g.beginPath();
  g.arc(x(0), y(2), 11, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = AMBER;
  g.lineWidth = 3;
  g.beginPath();
  g.arc(x(0), y(2), 20, 0, Math.PI * 2);
  g.stroke();
  const mapBottom = y(o.v - o.halfV);

  // Where things are, from here.
  const rows: [string, string][] = [
    ['Pond', '90 m'],
    ['Waterfall  ·  15 m', '130 m'],
    ['Slab bridge', '115 m'],
    ['Rock path', '160 m'],
    ['Pavilion  ·  53 m', '190 m'],
    ['Summit  ·  62 m', '210 m']
  ];
  g.font = font(500, 31);
  let row = mapBottom + 66;
  for (const [what, far] of rows) {
    g.textAlign = 'left';
    g.fillStyle = INK;
    g.fillText(what, margin, row);
    g.textAlign = 'right';
    g.fillStyle = DIM;
    g.fillText(far, SIZE.w - margin, row);
    g.fillStyle = 'rgba(233, 238, 240, 0.18)';
    g.fillRect(margin, row + 16, SIZE.w - margin * 2, 2);
    row += 62;
  }
  g.fillStyle = AMBER;
  g.fillRect(margin, row + 4, 120, 6);
  g.textAlign = 'left';
  g.fillStyle = DIM;
  g.font = font(400, 24);
  g.fillText('You are here: the promenade', margin, row + 52);
  g.fillText('Spin 0.47 turns a minute  ·  0.99 g', margin, row + 88);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.name = 'furniture-sign';
  return texture;
}
