import * as THREE from 'three';
import { STRIP_ARC, landCentre, windowCentre } from './config';
import {
  BERTH_R,
  BERTH_Z,
  COLLAR_R,
  COLLAR_WIDTH_M,
  DOME_RADIUS_M,
  DOME_SAG_M,
  HALF_L,
  HUB_BASE_Z,
  HUB_TIP_Z,
  HULL_R,
  PETALS,
  RING_COUNT,
  RING_PITCH_M,
  RING_RISE_M,
  RING_WIDTH_M,
  type Petal
} from './exterior-plan';

// The city's shapes, in metres in the hull's frame (see ./exterior-plan).
// Solid structure is merged into one geometry per frame of reference, each
// vertex carrying its albedo and its surface (specular strength, pattern); the
// slender members and the lamps are instanced quads that their shaders turn
// to face the eye.

/** Surface patterns the structure shader knows (see STRUCTURE_FRAGMENT). */
export const PATTERN = { plain: 0, plating: 1, solar: 2, skin: 3, radiator: 4 } as const;

type Rgb = readonly [number, number, number];

/**
 * Linear albedos: painted white structure, bare metal, and radiators in the
 * white ceramic coat the ISS's use, so that a low orbit's earthshine and the
 * mirrors' spill do not heat what they are there to cool.
 */
const WHITE: Rgb = [0.6, 0.6, 0.61];
const PLATING: Rgb = [0.5, 0.505, 0.52];
const GIRDER: Rgb = [0.42, 0.43, 0.45];
const COLLAR: Rgb = [0.36, 0.37, 0.39];
const SOLAR: Rgb = [0.03, 0.035, 0.07];
const RADIATOR: Rgb = [0.68, 0.69, 0.7];
const STEEL: Rgb = [0.55, 0.54, 0.52];
const DARK: Rgb = [0.12, 0.12, 0.13];

const pointAt = (a: number, r: number, z: number, out = new THREE.Vector3()) => out.set(r * Math.sin(a), -r * Math.cos(a), z);

/** One merged geometry built face by face. */
class Solid {
  private pos: number[] = [];
  private nor: number[] = [];
  private alb: number[] = [];
  private surf: number[] = [];
  private idx: number[] = [];
  private readonly p = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly nm = new THREE.Matrix3();

  get vertexCount() {
    return this.pos.length / 3;
  }

  vertex(p: THREE.Vector3, n: THREE.Vector3, albedo: Rgb, spec: number, pattern: number) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.alb.push(albedo[0], albedo[1], albedo[2]);
    this.surf.push(spec, pattern);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }

  /** A grid of rows × cols vertices from `at(i, j)` (point and normal), wound to face along the normals. */
  grid(rows: number, cols: number, at: (i: number, j: number, p: THREE.Vector3, n: THREE.Vector3) => void, albedo: Rgb, spec: number, pattern: number, m?: THREE.Matrix4) {
    const base = this.vertexCount;
    if (m) this.nm.getNormalMatrix(m);
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        at(i, j, this.p, this.n);
        if (m) {
          this.p.applyMatrix4(m);
          this.n.applyMatrix3(this.nm).normalize();
        }
        this.vertex(this.p, this.n, albedo, spec, pattern);
      }
    }
    // Wind each cell so its face points along the normal of its first corner.
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const v = (k: number) => new THREE.Vector3(this.pos[k * 3], this.pos[k * 3 + 1], this.pos[k * 3 + 2]);
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = base + i * cols + j;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        const pa = v(a);
        e1.copy(v(b)).sub(pa);
        e2.copy(v(c)).sub(pa);
        if (e1.lengthSq() < 1e-9) e1.copy(v(d)).sub(pa);
        const na = new THREE.Vector3(this.nor[a * 3], this.nor[a * 3 + 1], this.nor[a * 3 + 2]);
        if (e1.cross(e2).dot(na) >= 0) {
          this.tri(a, b, c);
          this.tri(b, d, c);
        } else {
          this.tri(a, c, b);
          this.tri(b, c, d);
        }
      }
    }
  }

  /** A flat four-sided face (a, b, c, d in turn round it), facing `facing`. */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, facing: THREE.Vector3, albedo: Rgb, spec: number, pattern: number) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize();
    const flip = n.dot(facing) < 0;
    if (flip) n.negate();
    const i = this.vertex(a, n, albedo, spec, pattern);
    this.vertex(b, n, albedo, spec, pattern);
    this.vertex(c, n, albedo, spec, pattern);
    this.vertex(d, n, albedo, spec, pattern);
    if (flip) {
      this.tri(i, i + 2, i + 1);
      this.tri(i, i + 3, i + 2);
    } else {
      this.tri(i, i + 1, i + 2);
      this.tri(i, i + 2, i + 3);
    }
  }

  /** A box: its centre and three half-extent axes, square to each other. */
  box(c: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3, az: THREE.Vector3, albedo: Rgb, spec = 0.08, pattern = 0) {
    const axes = [ax, ay, az];
    for (let k = 0; k < 3; k++) {
      const a = axes[k];
      const u = axes[(k + 1) % 3];
      const v = axes[(k + 2) % 3];
      for (const s of [1, -1]) {
        const mid = c.clone().addScaledVector(a, s);
        const at = (su: number, sv: number) => mid.clone().addScaledVector(u, su).addScaledVector(v, sv);
        this.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), a.clone().multiplyScalar(s), albedo, spec, pattern);
      }
    }
  }

  /** A surface of revolution about Z through the profile points (r, z), normals pointing `out` (+1 away from the axis side the profile faces). */
  lathe(profile: [number, number][], segments: number, albedo: Rgb, spec: number, pattern: number, out: 1 | -1, a0 = 0, a1 = 2 * Math.PI, m?: THREE.Matrix4) {
    const tangents = profile.map((_, i) => {
      const prev = profile[Math.max(0, i - 1)];
      const next = profile[Math.min(profile.length - 1, i + 1)];
      return [next[0] - prev[0], next[1] - prev[1]];
    });
    this.grid(
      profile.length,
      segments + 1,
      (i, j, p, n) => {
        const a = a0 + ((a1 - a0) * j) / segments;
        const [r, z] = profile[i];
        const [tr, tz] = tangents[i];
        // The profile's normal in the (r, z) plane, turned outward.
        const len = Math.hypot(tr, tz) || 1;
        const nr = (tz / len) * out;
        const nz = (-tr / len) * out;
        pointAt(a, r, z, p);
        n.set(nr * Math.sin(a), -nr * Math.cos(a), nz);
      },
      albedo,
      spec,
      pattern,
      m
    );
  }

  /** A ring of box section round the axis: outer face and both sides (its inner face lies against the hull). */
  ring(z0: number, z1: number, r0: number, r1: number, segments: number, albedo: Rgb, spec: number, pattern: number, inner = false) {
    this.lathe([[r1, z0], [r1, z1]], segments, albedo, spec, pattern, 1);
    this.grid(2, segments + 1, (i, j, p, n) => {
      pointAt((2 * Math.PI * j) / segments, i === 0 ? r0 : r1, z0, p);
      n.set(0, 0, -1);
    }, albedo, spec, pattern);
    this.grid(2, segments + 1, (i, j, p, n) => {
      pointAt((2 * Math.PI * j) / segments, i === 0 ? r0 : r1, z1, p);
      n.set(0, 0, 1);
    }, albedo, spec, pattern);
    if (inner) this.lathe([[r0, z1], [r0, z0]], segments, albedo, spec, pattern, 1);
  }

  /** A round tube from a to b. */
  tube(a: THREE.Vector3, b: THREE.Vector3, radius: number, sides: number, albedo: Rgb, spec = 0.1, pattern = 0) {
    const axis = new THREE.Vector3().subVectors(b, a);
    const len = axis.length();
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), axis, Math.abs(axis.z) > 0.99 * len ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1));
    // lookAt points −Z along the axis: build along −Z then move to a.
    m.setPosition(a);
    this.lathe([[radius, 0], [radius, -len]], sides, albedo, spec, pattern, -1, 0, 2 * Math.PI, m);
    this.lathe([[0, -len], [radius, -len]], sides, albedo, spec, pattern, 1, 0, 2 * Math.PI, m);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('albedo', new THREE.Float32BufferAttribute(this.alb, 3));
    g.setAttribute('surface', new THREE.Float32BufferAttribute(this.surf, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** The dome over an end, `sign` −1 for the sunward one: its height above the end plane at r. */
const domeRise = (r: number) => Math.sqrt(DOME_RADIUS_M * DOME_RADIUS_M - r * r) - (DOME_RADIUS_M - DOME_SAG_M);

/** Segments round the hull: 240 keeps the rings' straight runs within 0.35 m of true. */
const ROUND = 240;

/** The turning hull's solid structure: land plating, ring frames, girders, radiator fins, end collars and domes. */
export function buildHullSolid() {
  const s = new Solid();
  const half = STRIP_ARC / 2;
  // Plating over the three land strips.
  for (let i = 0; i < 3; i++) {
    const c = landCentre(i);
    s.grid(13, 65, (iz, ia, p, n) => {
      const a = c - half + (2 * half * ia) / 64;
      pointAt(a, HULL_R, -HALF_L + (2 * HALF_L * iz) / 12, p);
      n.set(Math.sin(a), -Math.cos(a), 0);
    }, PLATING, 0.06, PATTERN.plating);
  }
  // Ring frames every 400 m, all the way round: over the windows they are the frame's main transoms.
  for (let k = 0; k < RING_COUNT; k++) {
    const z = (k - (RING_COUNT - 1) / 2) * RING_PITCH_M;
    s.ring(z - RING_WIDTH_M / 2, z + RING_WIDTH_M / 2, HULL_R - 2, HULL_R + RING_RISE_M, ROUND, WHITE, 0.1, PATTERN.plain);
  }
  // End collars and domes.
  for (const sign of [-1, 1]) {
    const zIn = sign * (HALF_L - COLLAR_WIDTH_M + 60);
    const zOut = sign * (HALF_L + 60);
    s.ring(Math.min(zIn, zOut), Math.max(zIn, zOut), HULL_R - 10, COLLAR_R, ROUND, COLLAR, 0.08, PATTERN.skin);
    // Three bands round the collar's face, 30 m proud.
    for (const t of [0.2, 0.5, 0.8]) {
      const zc = zIn + (zOut - zIn) * t;
      s.ring(zc - 12, zc + 12, COLLAR_R - 5, COLLAR_R + 30, ROUND, GIRDER, 0.1, PATTERN.plain);
    }
    const profile: [number, number][] = [];
    for (let i = 0; i <= 24; i++) {
      const r = HULL_R * (1 - (i / 24) ** 1.3);
      profile.push([r, sign * (HALF_L + domeRise(r))]);
    }
    s.lathe(profile, 160, sign < 0 ? SOLAR : WHITE, sign < 0 ? 0.4 : 0.06, sign < 0 ? PATTERN.solar : PATTERN.skin, sign < 0 ? -1 : 1);
  }
  // Girders along the hull: heavy ones edging each window, lighter ones down the land.
  const z = new THREE.Vector3(0, 0, HALF_L - COLLAR_WIDTH_M + 60);
  const girder = (a: number, halfWidth: number, rise: number, albedo: Rgb) => {
    const radial = new THREE.Vector3(Math.sin(a), -Math.cos(a), 0);
    const tangent = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    s.box(radial.clone().multiplyScalar(HULL_R + rise / 2 - 3), tangent.multiplyScalar(halfWidth), radial.multiplyScalar(rise / 2 + 3), z, albedo);
  };
  for (let i = 0; i < 3; i++) {
    girder(windowCentre(i) - half, 26, 40, GIRDER);
    girder(windowCentre(i) + half, 26, 40, GIRDER);
    for (const off of [-12, 12]) girder(landCentre(i) + THREE.MathUtils.degToRad(off), 12, 22, GIRDER);
  }
  // Radiator fins standing out from the land, edge-on to the Sun: 400 m long, 45 m tall, in rows between the girders.
  for (let i = 0; i < 3; i++) {
    for (const deg of [-22, -4, 4, 22]) {
      const a = landCentre(i) + THREE.MathUtils.degToRad(deg);
      const radial = new THREE.Vector3(Math.sin(a), -Math.cos(a), 0);
      const tangent = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
      for (let k = 0; k < 22; k++) {
        const zc = -HALF_L + 1000 + k * 1050 + (deg > 0 ? 300 : 0);
        if (Math.abs(zc) > HALF_L - 700) continue;
        s.box(radial.clone().multiplyScalar(HULL_R + 22).setZ(zc), tangent.clone().multiplyScalar(1.5), radial.clone().multiplyScalar(23), new THREE.Vector3(0, 0, 200), RADIATOR, 0.25, PATTERN.radiator);
      }
    }
  }
  return s.build();
}

/** The window strips' outer face: their shader looks down through it. Each vertex knows its window's centre line. */
export function buildWindowFaces() {
  const positions: number[] = [];
  const normals: number[] = [];
  const centres: number[] = [];
  const index: number[] = [];
  const half = STRIP_ARC / 2;
  const across = 48;
  const along = 12;
  for (let i = 0; i < 3; i++) {
    const c = windowCentre(i);
    const base = positions.length / 3;
    for (let iz = 0; iz <= along; iz++) {
      for (let ia = 0; ia <= across; ia++) {
        const a = c - half + (2 * half * ia) / across;
        positions.push(HULL_R * Math.sin(a), -HULL_R * Math.cos(a), -HALF_L + (2 * HALF_L * iz) / along);
        normals.push(Math.sin(a), -Math.cos(a), 0);
        centres.push(c);
      }
    }
    for (let iz = 0; iz < along; iz++) {
      for (let ia = 0; ia < across; ia++) {
        const a = base + iz * (across + 1) + ia;
        const b = a + across + 1;
        // Outward: increasing angle then increasing z is counter-clockwise seen from outside.
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('centre', new THREE.Float32BufferAttribute(centres, 1));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** The three mirrors' film: one quad each, carrying its place in metres (along, across) and its along direction. */
export function buildFilm() {
  const positions: number[] = [];
  const normals: number[] = [];
  const places: number[] = [];
  const alongs: number[] = [];
  const index: number[] = [];
  for (const p of PETALS) {
    const base = positions.length / 3;
    const place = [
      [0, -p.width / 2],
      [0, p.width / 2],
      [p.length, p.width / 2],
      [p.length, -p.width / 2]
    ];
    p.corners.forEach((c, k) => {
      positions.push(c.x, c.y, c.z);
      normals.push(p.normal.x, p.normal.y, p.normal.z);
      places.push(place[k][0], place[k][1]);
      alongs.push(p.along.x, p.along.y, p.along.z);
    });
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('place', new THREE.Float32BufferAttribute(places, 2));
  g.setAttribute('alongDir', new THREE.Float32BufferAttribute(alongs, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Slender members for the beam shader: each a straight piece with a half-width (m), a kind (0 round, 1 lattice) and where along its member it starts. */
export class Members {
  private start: number[] = [];
  private end: number[] = [];
  private tint: number[] = [];
  private size: number[] = [];

  get count() {
    return this.start.length / 3;
  }

  /** A member from a to b, cut into pieces no longer than `piece` metres so its width is kept close to the eye. */
  add(a: THREE.Vector3, b: THREE.Vector3, halfWidth: number, kind: 0 | 1, tint: Rgb, piece = 2000) {
    const len = a.distanceTo(b);
    const n = Math.max(1, Math.ceil(len / piece));
    for (let i = 0; i < n; i++) {
      const p = a.clone().lerp(b, i / n);
      const q = a.clone().lerp(b, (i + 1) / n);
      this.start.push(p.x, p.y, p.z);
      this.end.push(q.x, q.y, q.z);
      this.tint.push(tint[0], tint[1], tint[2]);
      this.size.push(halfWidth, kind, (len * i) / n);
    }
  }

  build() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0], 3));
    g.setAttribute('corner', new THREE.Float32BufferAttribute([0, -1, 1, -1, 0, 1, 1, 1], 2));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    g.setAttribute('startPoint', new THREE.InstancedBufferAttribute(new Float32Array(this.start), 3));
    g.setAttribute('endPoint', new THREE.InstancedBufferAttribute(new Float32Array(this.end), 3));
    g.setAttribute('tint', new THREE.InstancedBufferAttribute(new Float32Array(this.tint), 3));
    g.setAttribute('size', new THREE.InstancedBufferAttribute(new Float32Array(this.size), 3));
    g.instanceCount = this.count;
    return g;
  }
}

const TRUSS: Rgb = [0.5, 0.5, 0.52];
const CABLE: Rgb = [0.42, 0.42, 0.44];

/**
 * What holds a 70 km film flat: a spine truss 120 m deep down its middle and
 * 70 m trusses along its edges and ends, all behind the film; battens across
 * every 2.5 km; three masts 5 km tall standing off its back, stayed to the
 * spine and the edges like the pylons of a cable-stayed bridge; heavy struts
 * from the +Z collar to the hinge; stays from the sunward collar to the film
 * where it passes the hull's end; and cables tying the three tips together.
 */
export function addPetalStructure(m: Members, p: Petal) {
  const at = (u: number, v: number, behind: number) =>
    p.hinge.clone().addScaledVector(p.along, u).addScaledVector(p.across, v).addScaledVector(p.normal, -behind);
  const L = p.length;
  const W = p.width / 2;
  m.add(at(0, 0, 70), at(L, 0, 70), 60, 1, TRUSS);
  // The edge and end trusses run just outside the film, in its plane: in the Sun, and casting no shadow on it.
  for (const side of [-1, 1]) m.add(at(0, side * (W + 40), 0), at(L + 40, side * (W + 40), 0), 35, 1, TRUSS);
  m.add(at(-50, -W - 40, 0), at(-50, W + 40, 0), 45, 1, TRUSS);
  m.add(at(L + 40, -W - 40, 0), at(L + 40, W + 40, 0), 30, 1, TRUSS);
  for (let u = 2500; u < L - 500; u += 2500) m.add(at(u, -W, 30), at(u, W, 30), 5, 0, TRUSS);
  const masts = [0.25, 0.5, 0.75].map((t) => t * L);
  const tops = masts.map((u) => at(u, 0, 5000));
  masts.forEach((u, i) => {
    m.add(at(u, 0, 70), tops[i], 40, 1, TRUSS);
    for (const du of [-16000, -8000, 8000, 16000]) {
      const v = u + du;
      if (v > 0 && v < L) m.add(tops[i], at(v, 0, 70), 1.5, 0, CABLE);
    }
    for (const side of [-1, 1]) m.add(tops[i], at(u, side * (W + 40), 0), 1.5, 0, CABLE);
  });
  // The top cable, mast to mast, down to the hinge and the tip.
  const chain = [at(0, 0, 70), ...tops, at(L, 0, 70)];
  for (let i = 0; i < chain.length - 1; i++) m.add(chain[i], chain[i + 1], 2, 0, CABLE);
  // Struts from the +Z collar out to the hinge line.
  for (const v of [-1800, -900, 0, 900, 1800]) {
    const h = at(0, v, 0);
    const a = Math.atan2(h.x, -h.y);
    m.add(pointAt(a, COLLAR_R - 20, HALF_L - 120), h, 12, 0, TRUSS, 4000);
  }
  // Stays from the sunward collar to the film where it passes the hull's sunward end.
  const uEnd = (-HALF_L - p.hinge.z) / p.along.z;
  for (const v of [-W - 40, 0, W + 40]) {
    const f = at(uEnd, v, v === 0 ? 70 : 0);
    const a = Math.atan2(f.x, -f.y);
    m.add(pointAt(a, COLLAR_R - 20, -HALF_L + 60), f, 3, 0, CABLE);
  }
}

/** All three petals' structure and the cables between their tips. */
export function buildPetalMembers() {
  const m = new Members();
  for (const p of PETALS) addPetalStructure(m, p);
  for (let k = 0; k < 3; k++) {
    const a = PETALS[k].tip.clone().addScaledVector(PETALS[k].normal, -40);
    const b = PETALS[(k + 1) % 3].tip.clone().addScaledVector(PETALS[(k + 1) % 3].normal, -40);
    m.add(a, b, 2, 0, CABLE);
  }
  return m.build();
}

/** Lamps: a point, a colour (scene-linear, already as bright as it shows), and blinking (period s, phase s, share of the period lit, glow size m). */
export class Lamps {
  private point: number[] = [];
  private colour: number[] = [];
  private blink: number[] = [];

  add(p: THREE.Vector3, colour: Rgb, period: number, phase: number, duty: number, size: number) {
    this.point.push(p.x, p.y, p.z);
    this.colour.push(colour[0], colour[1], colour[2]);
    this.blink.push(period, phase, duty, size);
  }

  build() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
    g.setAttribute('corner', new THREE.Float32BufferAttribute([-1, -1, 1, -1, -1, 1, 1, 1], 2));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    g.setAttribute('lampPoint', new THREE.InstancedBufferAttribute(new Float32Array(this.point), 3));
    g.setAttribute('lampColour', new THREE.InstancedBufferAttribute(new Float32Array(this.colour), 3));
    g.setAttribute('lampBlink', new THREE.InstancedBufferAttribute(new Float32Array(this.blink), 4));
    g.instanceCount = this.point.length / 3;
    return g;
  }
}

const RED: Rgb = [9, 0.5, 0.25];
const GREEN: Rgb = [0.3, 7, 1.2];
const STROBE: Rgb = [24, 24, 26];
const FLOOD: Rgb = [7, 5.4, 3.8];

/** Navigation lights on the turning hull, sparingly: red beacons round both collars, a strobe on each mirror's tip and red at its corners. */
export function buildHullLamps() {
  const l = new Lamps();
  for (const sign of [-1, 1]) {
    for (let k = 0; k < 6; k++) {
      l.add(pointAt((k * Math.PI) / 3 + Math.PI / 6, COLLAR_R + 34, sign * (HALF_L - 100)), RED, 2.4, k * 0.4 + (sign > 0 ? 1.2 : 0), 0.45, 9);
    }
  }
  PETALS.forEach((p, k) => {
    l.add(p.tip, STROBE, 1.7, k * 0.55, 0.06, 14);
    for (const c of [p.corners[2], p.corners[3]]) l.add(c, RED, 3, k * 0.9, 0.6, 10);
    for (const c of [p.corners[0], p.corners[1]]) l.add(c, RED, 3, k * 0.9 + 1.5, 0.6, 8);
  });
  return l.build();
}

/**
 * The despun hub on the +Z axis: a bearing on the dome's crown, a spindle
 * 2.9 km long of modules 280 m across, a ring of twelve berths 1.3 km across,
 * a pair of radiators edge-on to the Sun, two dish antennas, and ships at
 * their berths: three 120 m by 9 m Starship-class ships and two 40 m tenders,
 * specks against an 8 km dome, as they are.
 */
export function buildHub() {
  const s = new Solid();
  // Bearing, sunk into the dome's crown.
  s.lathe([[0, HUB_BASE_Z + 160], [300, HUB_BASE_Z + 160], [380, HUB_BASE_Z + 60], [380, HUB_BASE_Z - 120]], 96, COLLAR, 0.1, PATTERN.skin, 1);
  // Spindle and its modules.
  const axis = (z: number) => new THREE.Vector3(0, 0, z);
  s.tube(axis(HUB_BASE_Z + 150), axis(HUB_TIP_Z), 110, 48, WHITE, 0.08);
  for (let k = 0; k < 5; k++) {
    const z0 = HUB_BASE_Z + 300 + k * 480;
    s.lathe([[110, z0], [140, z0 + 20], [140, z0 + 260], [110, z0 + 280]], 48, k % 2 ? STEEL : WHITE, 0.1, PATTERN.skin, 1);
  }
  // The berth ring and its spokes.
  s.ring(BERTH_Z - 45, BERTH_Z + 45, BERTH_R - 40, BERTH_R + 40, 96, WHITE, 0.1, PATTERN.skin, true);
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3;
    const radial = new THREE.Vector3(Math.sin(a), -Math.cos(a), 0);
    const tangent = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    s.box(radial.clone().multiplyScalar((BERTH_R - 40 + 110) / 2).setZ(BERTH_Z), radial.clone().multiplyScalar((BERTH_R - 150) / 2), tangent.multiplyScalar(14), new THREE.Vector3(0, 0, 14), STEEL);
  }
  // Twelve berths: an arm out from the ring with a docking collar at its end.
  const ships: { a: number; length: number; radius: number }[] = [];
  for (let k = 0; k < 12; k++) {
    const a = (k * Math.PI) / 6 + Math.PI / 12;
    const radial = new THREE.Vector3(Math.sin(a), -Math.cos(a), 0);
    const tangent = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    s.box(radial.clone().multiplyScalar(BERTH_R + 75).setZ(BERTH_Z), radial.clone().multiplyScalar(35), tangent.multiplyScalar(10), new THREE.Vector3(0, 0, 10), STEEL);
    if (k % 4 === 0) ships.push({ a, length: 120, radius: 4.5 });
    if (k % 4 === 2 && k !== 10) ships.push({ a, length: 40, radius: 3 });
  }
  // Ships at their berths, noses towards +Z.
  for (const ship of ships) {
    const base = pointAt(ship.a, BERTH_R + 118, BERTH_Z - ship.length * 0.3);
    const top = base.clone().setZ(base.z + ship.length * 0.82);
    s.tube(base, top, ship.radius, 16, STEEL, 0.5);
    s.tube(top, top.clone().setZ(top.z + ship.length * 0.18), ship.radius * 0.55, 16, STEEL, 0.5);
  }
  // Radiators, edge-on to the Sun: 800 m along the spindle, 420 m out from it.
  for (const a of [Math.PI / 2, (3 * Math.PI) / 2]) {
    const radial = new THREE.Vector3(Math.sin(a), -Math.cos(a), 0);
    const tangent = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    s.box(radial.clone().multiplyScalar(360).setZ(BERTH_Z - 800), radial.clone().multiplyScalar(210), tangent.multiplyScalar(2), new THREE.Vector3(0, 0, 400), RADIATOR, 0.25, PATTERN.radiator);
  }
  // Dish antennas, 60 m across, on the spindle near its tip, looking out to either side.
  for (const a of [0, Math.PI]) {
    const m = new THREE.Matrix4().makeRotationY(Math.PI / 2).premultiply(new THREE.Matrix4().makeRotationZ(a));
    m.setPosition(pointAt(a + Math.PI / 2, 260, HUB_TIP_Z - 300));
    const profile: [number, number][] = [];
    for (let i = 0; i <= 8; i++) {
      const r = (30 * i) / 8;
      profile.push([r, (r * r) / (4 * 28)]);
    }
    s.lathe(profile, 32, WHITE, 0.15, PATTERN.plain, -1, 0, 2 * Math.PI, m);
    s.lathe(profile.slice().reverse(), 32, DARK, 0.05, PATTERN.plain, -1, 0, 2 * Math.PI, m);
  }
  return { geometry: s.build(), ships };
}

/** The hub's slender members: antenna booms and the mast at the spindle's tip. */
export function buildHubMembers() {
  const m = new Members();
  for (const a of [0, Math.PI]) {
    m.add(pointAt(a + Math.PI / 2, 110, HUB_TIP_Z - 300), pointAt(a + Math.PI / 2, 250, HUB_TIP_Z - 300), 4, 0, TRUSS);
  }
  m.add(new THREE.Vector3(0, 0, HUB_TIP_Z), new THREE.Vector3(0, 0, HUB_TIP_Z + 600), 6, 1, TRUSS);
  for (let k = 0; k < 3; k++) {
    const a = (k * 2 * Math.PI) / 3;
    m.add(new THREE.Vector3(0, 0, HUB_TIP_Z + 600), pointAt(a, 110, HUB_TIP_Z - 200), 0.8, 0, CABLE);
  }
  return m.build();
}

/** The hub's lamps: floodlit berths, red and green on the ring, a strobe on the mast, and the docked ships' own lights. */
export function buildHubLamps(ships: { a: number; length: number; radius: number }[]) {
  const l = new Lamps();
  for (let k = 0; k < 12; k++) {
    const a = (k * Math.PI) / 6 + Math.PI / 12;
    l.add(pointAt(a, BERTH_R + 112, BERTH_Z + 20), FLOOD, 1, 0, 1, 14);
  }
  for (let k = 0; k < 6; k++) l.add(pointAt((k * Math.PI) / 3, BERTH_R + 45, BERTH_Z + 50), k % 2 ? GREEN : RED, 1, 0, 1, 8);
  l.add(new THREE.Vector3(0, 0, HUB_TIP_Z + 610), STROBE, 1.3, 0, 0.07, 16);
  l.add(new THREE.Vector3(0, 0, HUB_BASE_Z + 170), RED, 2, 0.6, 0.5, 10);
  ships.forEach((ship, i) => {
    const base = pointAt(ship.a, BERTH_R + 118, BERTH_Z - ship.length * 0.3);
    const side = new THREE.Vector3(Math.cos(ship.a), Math.sin(ship.a), 0).multiplyScalar(ship.radius + 1);
    l.add(base.clone().add(side).setZ(base.z + ship.length * 0.6), RED, 1, 0, 1, 3);
    l.add(base.clone().sub(side).setZ(base.z + ship.length * 0.6), GREEN, 1, 0, 1, 3);
    l.add(base.clone().setZ(base.z + ship.length + 2), STROBE, 1.1, i * 0.3, 0.08, 4);
  });
  return l.build();
}
