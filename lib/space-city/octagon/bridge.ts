import * as THREE from 'three';
import { elevation, FALLS_Z, riverAcross, WORLD, worldPoint } from './world';

export const BRIDGE = {
  length: 5.6,
  z: FALLS_Z + 0.52,
  altitude: 1.56,
  span: 1.4
};
const centre = riverAcross(0, BRIDGE.z);
const origin = new THREE.Vector3(
  ...worldPoint(0, centre, BRIDGE.z, BRIDGE.altitude)
);
const roll = centre / WORLD.seaRadius;
const forward = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 0, 1),
  roll
);
const inverse = forward.clone().invert();

export function onBridge(
  x: number,
  y: number,
  z: number,
  out = new THREE.Vector3()
) {
  return out.set(x, y, z).applyQuaternion(forward).add(origin);
}

function ground(x: number, z: number) {
  // Convert a point on the straight deck to the curved valley floor below.
  const u =
    centre + Math.atan2(x, WORLD.seaRadius - BRIDGE.altitude) * WORLD.seaRadius;
  const p = new THREE.Vector3(
    ...worldPoint(0, u, BRIDGE.z + z, elevation(0, u, BRIDGE.z + z))
  );
  return p.sub(origin).applyQuaternion(inverse);
}

export function bridgeWorks() {
  const root = new THREE.Group();
  root.position.copy(origin);
  root.quaternion.copy(forward);
  const box = new THREE.BoxGeometry(),
    round = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  const groups = new Map<
    THREE.BufferGeometry,
    { m: THREE.Matrix4; c: THREE.Color }[]
  >();
  const pose = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  function part(
    g: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    colour: number,
    yaw = 0
  ) {
    pose.position.set(x, y, z);
    pose.scale.set(w, h, d);
    pose.rotation.set(0, yaw, 0);
    pose.updateMatrix();
    record(g, colour);
  }
  function record(g: THREE.BufferGeometry, colour: number) {
    const list = groups.get(g) ?? [];
    list.push({ m: pose.matrix.clone(), c: new THREE.Color(colour) });
    groups.set(g, list);
  }
  function beam(
    a: number[],
    b: number[],
    width: number,
    depth: number,
    colour: number
  ) {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    pose.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    pose.scale.set(width, dir.length(), depth);
    pose.quaternion.setFromUnitVectors(up, dir.normalize());
    pose.updateMatrix();
    record(box, colour);
  }
  const ivory = 0xd5d8d1,
    steel = 0x557182,
    glass = 0x436c7e;
  part(box, 0, -0.014, 0, BRIDGE.length, 0.028, 0.045, steel);
  part(box, 0, 0, 0, BRIDGE.length, 0.005, 0.052, ivory);
  for (const side of [-1, 1]) {
    part(
      box,
      0,
      0.004,
      -0.019 + side * 0.002,
      BRIDGE.length,
      0.003,
      0.001,
      steel
    );
    part(box, 0, 0.003, side * 0.024, BRIDGE.length, 0.004, 0.002, 0x77c7ce);
    const x = (side * BRIDGE.span) / 2;
    const foot = ground(x, 0).y;
    for (const flank of [-1, 1]) {
      beam(
        [x, foot - 0.04, flank * 0.115],
        [x, 0.32, flank * 0.022],
        0.041,
        0.034,
        ivory
      );
      for (let i = 1; i <= 10; i++)
        for (const fan of [-1, 1]) {
          beam(
            [x, 0.17 + i * 0.014, flank * 0.026],
            [x + fan * i * 0.067, 0.005, flank * 0.024],
            0.0027,
            0.0027,
            0xc5c9bd
          );
        }
    }
    for (let i = 0; i < 7; i++) {
      const px = side * (1.49 + i * 0.205);
      const base = ground(px, 0).y - 0.035;
      part(round, px, base / 2, 0, 0.036, -base, 0.048, ivory);
      part(box, px, -0.025, 0, 0.065, 0.018, 0.063, steel);
    }
    // The west terminal is a compact interchange; the east apron opens onto hillside housing.
    const station = side * 2.57;
    part(box, station, 0.004, 0.012, 0.36, 0.008, 0.054, ivory);
    const lobby = ground(station, 0.052);
    part(box, station, lobby.y / 2, 0.052, 0.048, -lobby.y, 0.032, glass);
    part(box, station, lobby.y + 0.012, 0.084, 0.097, 0.025, 0.092, ivory);
    part(box, station, 0.006, 0.036, 0.36, 0.012, 0.05, ivory);
    for (let i = 0; i < 9; i++) {
      const px = station + (i - 4) * 0.035;
      part(box, px, 0.028, 0.053, 0.004, 0.041, 0.004, steel);
      part(box, px, 0.05, 0.036, 0.033, 0.006, 0.062, ivory);
    }
    let seed = side < 0 ? 97 : 153;
    const random = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    // Streets follow the same contour as their lots. One clear cross street joins the terraces.
    for (let row = 0; row < 5; row++) {
      for (let i = 0; i < 14; i++) {
        const street = (x: number) =>
          ground(
            x,
            0.105 + row * 0.103 + 0.07 * Math.sin(x * 4)
          ).addScaledVector(up, 0.002);
        const a = street(station - 0.44 + i * 0.063),
          b = street(station - 0.44 + (i + 1) * 0.063);
        const dir = b.clone().sub(a);
        pose.position.copy(a).lerp(b, 0.5);
        pose.quaternion.setFromUnitVectors(
          new THREE.Vector3(1, 0, 0),
          dir.clone().normalize()
        );
        pose.scale.set(dir.length() + 0.002, 0.002, 0.012);
        pose.updateMatrix();
        record(box, 0x7a8586);
      }
      const avenue = ground(
        station,
        0.105 + row * 0.103 + 0.07 * Math.sin(station * 4)
      );
      part(
        box,
        avenue.x,
        avenue.y + 0.003,
        avenue.z,
        0.016,
        0.004,
        0.107,
        0x85949a
      );
    }
    const podiumPalette = [0xe3dcd0, 0xb5bdb6, 0xd3c8b8];
    for (let row = 0; row < 5; row++)
      for (let lot = 0; lot < 10; lot++) {
        if (random() < 0.18) continue;
        const px = station + (lot - 4.5) * 0.083 + random() * 0.02;
        const z = 0.15 + row * 0.103 + 0.07 * Math.sin(px * 4);
        const p = ground(px, z);
        const dense = side < 0 && row < 3;
        const height = (dense ? 0.075 : 0.018) * (0.75 + random() * 1.7);
        const width = 0.022 + random() * 0.022;
        const yaw = 0.2 * Math.cos(px * 4);
        const podium = podiumPalette[(row + lot) % podiumPalette.length];
        part(
          box,
          p.x,
          p.y + 0.004,
          p.z,
          width * 1.3,
          0.012,
          width * 1.48,
          podium,
          yaw
        );
        part(
          box,
          p.x,
          p.y + height / 2,
          p.z,
          width,
          height,
          width * 1.23,
          dense ? glass : podium,
          yaw
        );
        part(
          box,
          p.x,
          p.y + height,
          p.z,
          width * 1.14,
          0.003,
          width * 1.4,
          ivory,
          yaw
        );
        if (dense)
          part(
            box,
            p.x,
            p.y + height * 1.13,
            p.z,
            width * 0.64,
            height * 0.26,
            width * 0.86,
            steel,
            yaw
          );
        if (!dense) {
          part(
            box,
            p.x + width * 0.45,
            p.y + height * 0.26,
            p.z,
            width * 0.6,
            height * 0.52,
            width * 1.04,
            glass,
            yaw
          );
          part(
            box,
            p.x + width * 0.45,
            p.y + height * 0.52,
            p.z,
            width * 0.67,
            0.002,
            width * 1.12,
            0x70856a,
            yaw
          );
        }
      }
  }
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.6,
    metalness: 0.17
  });
  for (const [g, items] of groups) {
    const mesh = new THREE.InstancedMesh(g, material, items.length);
    items.forEach(({ m, c }, i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
  return {
    root,
    dispose() {
      root.children.forEach((child) => {
        if (child instanceof THREE.InstancedMesh) child.dispose();
      });
      box.dispose();
      round.dispose();
      material.dispose();
    }
  };
}
