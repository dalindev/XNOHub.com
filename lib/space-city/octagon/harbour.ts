import * as THREE from 'three';
import { onBridge } from './bridge';
import {
  elevation,
  harbourBank,
  riverAcross,
  WORLD,
  worldPoint
} from './world';

export const PORT_Z = 20.6;
export const PORT_U = harbourBank(PORT_Z);
export const portPoint = (u: number, z: number, h: number) =>
  new THREE.Vector3(...worldPoint(0, u, z, h));

export function harbourLine() {
  const points = [
    onBridge(2.57, 0.004, 0.032),
    onBridge(2.78, 0.004, 0.04),
    onBridge(3.15, -0.01, 0.22)
  ];
  for (let z = -16; z <= 15; z += 0.5) {
    const u = riverAcross(0, z) + 3.8;
    points.push(portPoint(u, z, elevation(0, u, z) + 0.105));
  }
  for (let z = 15.25; z < PORT_Z; z += 0.25) {
    const t = THREE.MathUtils.smoothstep(z, 15, 18.7);
    const u = THREE.MathUtils.lerp(
      riverAcross(0, z) + 3.8,
      harbourBank(z) + 0.4,
      t
    );
    const h =
      elevation(0, u, z) +
      THREE.MathUtils.lerp(
        0.105,
        0.013,
        THREE.MathUtils.smoothstep(z, 18, 20.4)
      );
    points.push(portPoint(u, z, h));
  }
  points.push(
    portPoint(PORT_U + 0.4, PORT_Z, elevation(0, PORT_U + 0.4, PORT_Z) + 0.013)
  );
  return new THREE.CatmullRomCurve3(points);
}

export function makeHarbour() {
  const root = new THREE.Group();
  const box = new THREE.BoxGeometry(),
    cylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
  const crownMesh = new THREE.IcosahedronGeometry(0.5, 1);
  const hullMesh = new THREE.SphereGeometry(0.5, 20, 10);
  const pieces = new Map<
    THREE.BufferGeometry,
    { matrix: THREE.Matrix4; colour: number }[]
  >();
  const pose = new THREE.Object3D(),
    up = new THREE.Vector3(0, 1, 0);
  const pearl = 0xe4dfce,
    glass = 0x32657a,
    steel = 0x57727e,
    gold = 0xbf9260;
  function save(g: THREE.BufferGeometry, colour: number) {
    pose.updateMatrix();
    const list = pieces.get(g) ?? [];
    list.push({ matrix: pose.matrix.clone(), colour });
    pieces.set(g, list);
  }
  function part(
    u: number,
    z: number,
    h: number,
    w: number,
    d: number,
    height: number,
    colour: number,
    g: THREE.BufferGeometry = box,
    yaw = 0
  ) {
    pose.position.copy(portPoint(u, z, h));
    pose.rotation.set(0, yaw, u / WORLD.seaRadius, 'ZXY');
    pose.scale.set(w, height, d);
    save(g, colour);
  }
  function strut(
    a: THREE.Vector3,
    b: THREE.Vector3,
    w: number,
    d: number,
    colour: number
  ) {
    const dir = b.clone().sub(a);
    pose.position.copy(a).lerp(b, 0.5);
    pose.quaternion.setFromUnitVectors(up, dir.clone().normalize());
    pose.scale.set(w, dir.length(), d);
    save(box, colour);
  }
  // A long quay faces west across the basin. The arched concourse carries three overlapping shell roofs.
  part(PORT_U - 0.17, PORT_Z, 0, 0.72, 1.24, 0.075, steel);
  part(PORT_U - 0.17, PORT_Z, 0.039, 0.72, 1.24, 0.009, pearl);
  for (let hall = 0; hall < 3; hall++) {
    const z = PORT_Z + (hall - 1) * 0.3,
      length = 0.39;
    const width = hall === 1 ? 0.44 : 0.34;
    const crown = hall === 1 ? 0.22 : 0.13;
    const rib = (i: number, edge: number) => {
      const a = (Math.PI * i) / 28;
      const sweep = (hall === 1 ? 0.075 : 0.048) * edge * Math.sin(a) ** 2;
      return portPoint(
        PORT_U - 0.14 + width * 0.5 * Math.cos(a) + sweep,
        z + edge * (length / 2 + 0.075 * Math.sin(a) ** 2),
        0.086 + crown * Math.sin(a) ** 0.84 + 0.078 * edge * Math.sin(a)
      );
    };
    const verts: number[] = [],
      indices: number[] = [];
    for (let i = 0; i <= 28; i++) {
      verts.push(...rib(i, -1).toArray(), ...rib(i, 1).toArray());
      if (i && (i < 13 || i > 16)) {
        const k = 2 * i;
        indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
      }
      if (i % 4 === 0) strut(rib(i, -1), rib(i, 1), 0.0035, 0.0035, steel);
      if (i)
        for (const edge of [-1, 1])
          strut(rib(i - 1, edge), rib(i, edge), 0.006, 0.006, pearl);
    }
    const roof = new THREE.BufferGeometry();
    roof.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    roof.setIndex(indices);
    roof.computeVertexNormals();
    const shell = new THREE.Mesh(
      roof,
      new THREE.MeshStandardMaterial({
        color: pearl,
        side: THREE.DoubleSide,
        roughness: 0.4
      })
    );
    shell.castShadow = true;
    root.add(shell);
    part(PORT_U - 0.14, z, 0.087, width * 0.96, length * 0.96, 0.086, glass);
    for (let i = 0; i < 15; i++)
      part(
        PORT_U - 0.14 - width * 0.43,
        z + (i - 7) * 0.024,
        0.081,
        0.006,
        0.003,
        0.074,
        pearl
      );
  }
  // Passenger piers, gangways and sheltered berths.
  for (let i = 0; i < 5; i++) {
    const z = PORT_Z + (i - 2) * 0.205;
    part(PORT_U - 0.64, z, 0.019, 0.26, 0.033, 0.018, pearl);
    part(PORT_U - 0.68, z - 0.041, 0.008, 0.15, 0.032, 0.021, steel, hullMesh);
    part(PORT_U - 0.67, z - 0.041, 0.021, 0.116, 0.026, 0.023, pearl, hullMesh);
    part(PORT_U - 0.68, z - 0.041, 0.026, 0.09, 0.027, 0.012, glass, hullMesh);
    for (const side of [-1, 1])
      part(
        PORT_U - 0.68,
        z - 0.041 + side * 0.011,
        0.005,
        0.139,
        0.009,
        0.015,
        pearl,
        hullMesh
      );
  }
  // A curved outer mole protects the entrance; its signal mast marks the navigable gap.
  let prev = portPoint(PORT_U - 0.24, PORT_Z - 0.87, 0.009);
  for (let i = 1; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 0.72;
    const next = portPoint(
      PORT_U - 0.24 - 0.91 * Math.sin(a),
      PORT_Z - 0.87 + 0.87 * (1 - Math.cos(a)),
      0.009
    );
    strut(prev, next, 0.036, 0.027, steel);
    prev = next;
  }
  const beaconU = PORT_U - 0.24 - 0.91 * Math.sin(Math.PI * 0.72),
    beaconZ = prev.z;
  part(beaconU, beaconZ, 0.044, 0.026, 0.026, 0.076, pearl, cylinder);
  part(beaconU, beaconZ, 0.085, 0.034, 0.034, 0.008, gold, cylinder);
  // A stepped shoreline street of terraces, workshops and ferry hotels, with gaps to the water.
  for (let row = 0; row < 4; row++)
    for (let lot = 0; lot < 28; lot++) {
      if ((lot + 2 * row) % 8 === 0) continue;
      const z = PORT_Z + (lot - 13.5) * 0.124;
      const u = harbourBank(z) + 0.58 + row * 0.145;
      const h = elevation(0, u, z),
        high =
          0.022 +
          0.11 *
            Math.exp(-((lot - 15) ** 2) / 38) *
            (0.55 + 0.45 * Math.cos(row * 5 + lot) ** 2);
      if (row === 0 && lot % 4 === 1) continue;
      const w = 0.038 + 0.025 * (0.5 + 0.5 * Math.sin(lot * 3 + row));
      part(
        u,
        z,
        h + high / 2 - 0.004,
        w,
        0.078,
        high + 0.008,
        row === 0 ? pearl : glass
      );
      part(u, z, h + high, w + 0.005, 0.081, 0.003, pearl);
      if (row === 0 || lot % 3 === 0) {
        part(
          u + w * 0.28,
          z + 0.009,
          h + high * 1.16,
          w * 0.63,
          0.053,
          high * 0.32,
          glass
        );
      } else {
        part(
          u + w * 0.57,
          z - 0.012,
          h + high * 0.35,
          w * 0.54,
          0.06,
          high * 0.7,
          pearl
        );
      }
    }
  // Grove clusters occupy wet margins and slopes, with an open corridor for the line and the quays.
  let seed = 7421;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let grove = 0; grove < 410; grove++) {
    const z0 = 15 + random() * 12;
    const u0 = harbourBank(z0) + 0.05 + random() * 4.6;
    for (let tree = 0; tree < 19; tree++) {
      const z = z0 + (random() - 0.5) * 0.35,
        u = u0 + (random() - 0.5) * 0.26;
      const bank = u - harbourBank(z),
        h = elevation(0, u, z);
      if (
        h < 0.01 ||
        (Math.abs(z - PORT_Z) < 1.8 && bank < 1.18) ||
        Math.abs(bank - 0.4) < 0.065
      )
        continue;
      const tall = 0.009 + random() * 0.023;
      part(
        u,
        z,
        h + tall * 0.48,
        tall * 0.72,
        tall * 0.64,
        tall,
        [0x3c6957, 0x4f765c, 0x62805b, 0x516f54][tree % 4],
        crownMesh
      );
    }
  }
  // Arcades and tree-lined pedestrian terraces connect the passenger halls with the shoreline.
  for (let row = 0; row < 4; row++) {
    let prev: THREE.Vector3 | undefined;
    for (let i = 0; i <= 140; i++) {
      const z = PORT_Z - 1.75 + i * 0.025,
        u = harbourBank(z) + 0.51 + row * 0.145,
        h = elevation(0, u, z);
      const p = portPoint(u, z, h + 0.002);
      if (prev) strut(prev, p, 0.013, 0.003, 0x8e9892);
      prev = p;
      part(u + 0.013, z, h + 0.009, 0.012, 0.011, 0.019, 0x597960, crownMesh);
    }
  }
  const rail = harbourLine();
  for (let i = 0; i < 420; i++) {
    const a = rail.getPointAt(i / 420),
      b = rail.getPointAt((i + 1) / 420);
    strut(a, b, 0.016, 0.012, steel);
    if (i % 2 === 0) {
      const u = Math.atan2(a.x, -a.y) * WORLD.seaRadius;
      strut(
        portPoint(u, a.z, elevation(0, u, a.z) - 0.012),
        a,
        0.016,
        0.017,
        pearl
      );
    }
  }
  const end = rail.getPointAt(1);
  strut(end, portPoint(PORT_U + 0.16, PORT_Z, 0.052), 0.036, 0.014, pearl);
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.58,
    metalness: 0.16
  });
  for (const [g, list] of pieces) {
    const mesh = new THREE.InstancedMesh(g, mat, list.length);
    list.forEach((item, i) => {
      mesh.setMatrixAt(i, item.matrix);
      mesh.setColorAt(i, new THREE.Color(item.colour));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
  return {
    root,
    rail,
    dispose() {
      root.traverse((o) => {
        if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) {
          o.geometry.dispose();
          o.material.dispose();
        }
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
      box.dispose();
      cylinder.dispose();
      crownMesh.dispose();
      hullMesh.dispose();
      mat.dispose();
    }
  };
}
