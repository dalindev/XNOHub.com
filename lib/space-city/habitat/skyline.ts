import * as THREE from 'three';
import { matrixAt, placeAt } from './frame';
import { groundAt } from './park';
import { inAir, patchMaterial } from './shading';
import type { HabitatModule } from './world';

export const SKY_STOPS = [
  { name: 'Canopy Promenade', u: 0, v: 6, h: groundAt(0, 6) },
  { name: 'Meridian Spire', u: -610, v: -1660, h: 460 },
  { name: 'Earth Observatory', u: 655, v: -2630, h: 620 },
  { name: 'Cascade Walk', u: 46, v: 101, h: groundAt(46, 101) }
];

export function makeSkyline(): HabitatModule {
  const object = new THREE.Group();
  const box = new THREE.BoxGeometry();
  const taper = new THREE.CylinderGeometry(0.39, 0.5, 1, 8);
  const disc = new THREE.CylinderGeometry(0.5, 0.5, 1, 40);
  const arch = new THREE.TorusGeometry(1, 0.035, 8, 48, Math.PI);
  const pearl = inAir(new THREE.MeshStandardMaterial({ color: 0xe4e4d9, roughness: 0.48 }));
  const glass = inAir(new THREE.MeshStandardMaterial({ color: 0x305d73, metalness: 0.48, roughness: 0.23 }));
  const facade = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x6895a8, metalness: 0.24, roughness: 0.3 }), {
    key: 'meridian-facade',
    vertexPars: 'varying vec2 vBay;',
    vertexEnd: 'vBay = vec2(uv.x * 48.0, uv.y * length(instanceMatrix[1].xyz) / 4.2);',
    fragmentPars: 'varying vec2 vBay;',
    fragmentAlbedo: `
      vec2 aa = max(fwidth(vBay), vec2(0.001));
      vec2 edge = abs(fract(vBay) - 0.5);
      vec2 pane = 1.0 - smoothstep(vec2(0.43) - aa, vec2(0.48) + aa, edge);
      float glazing = pane.x * pane.y;
      diffuseColor.rgb = mix(vec3(0.58, 0.65, 0.65), diffuseColor.rgb, glazing);
    `,
    fragmentEmissive: `
      float room = fract(sin(dot(floor(vBay), vec2(37.1, 91.3))) * 4375.5);
      totalEmissiveRadiance += glazing * mix(vec3(0.018, 0.045, 0.06),
        vec3(0.57, 0.35, 0.16), step(0.79, room)) * (1.0 - smoothstep(0.28, 1.4, max(aa.x, aa.y)));
    `
  });
  const light = inAir(new THREE.MeshBasicMaterial({ color: new THREE.Color(0x88eaff).multiplyScalar(2) }));
  const garden = inAir(new THREE.MeshStandardMaterial({ color: 0x497153 }));
  const groups = new Map<THREE.BufferGeometry, Map<THREE.Material, THREE.Matrix4[]>>();
  function part(geo: THREE.BufferGeometry, mat: THREE.Material, u: number, v: number, h: number, x: number, y: number, z: number, yaw = 0) {
    const byMaterial = groups.get(geo) ?? new Map<THREE.Material, THREE.Matrix4[]>();
    groups.set(geo, byMaterial);
    const list = byMaterial.get(mat) ?? [];
    byMaterial.set(mat, list);
    list.push(matrixAt(u, v, h, yaw, new THREE.Vector3(x, y, z)));
  }
  // Paired districts step back from the park, leaving the centre and Earthward sightline open.
  for (let district = 0; district < 9; district++) {
    const v = 1260 - district * 760;
    for (let j = 0; j < 5; j++) {
      const u = j < 3 ? -550 - j * 370 : 420 + (j - 3) * 235;
      const z = v + Math.sin(district * 5 + j) * 225;
      const height = 140 + 330 * (0.5 + 0.5 * Math.cos(district * 1.73 + j * 3.1));
      const width = 80 + 36 * Math.sin(j + district);
      for (let tier = 0; tier < 4; tier++) {
        const w = width * (1 - tier * 0.14);
        const top = height * (tier + 1) / 4;
        const offset = u + tier * 5;
        part(taper, facade, offset, z, top - height / 8, w, height / 4, w * 1.38, tier * 0.11);
        part(taper, pearl, offset, z, top, w * 1.17, 7, w * 1.54, tier * 0.11);
        part(taper, garden, offset, z, top + 4, w * 1.11, 2, w * 1.46, tier * 0.11);
        part(box, pearl, offset, z - w * 0.52, top - height / 8, 5, height / 4, 6);
      }
      part(taper, light, u + 15, z, height + 16, 3, 32, 3);
    }
  }
  // Elevated twin guideways with a two-way stream of articulated trains.
  const railU = -265;
  for (const lane of [-8, 8]) {
    part(box, pearl, railU + lane, -1850, 83, 8, 5, 6800);
    part(box, light, railU + lane + 4, -1850, 84, 1, 1, 6800);
  }
  for (let z = -5220; z <= 1550; z += 135) {
    part(taper, pearl, railU, z, 40, 9, 80, 14);
    part(box, pearl, railU, z, 80, 26, 4, 12);
  }
  // Tall paired arches mark the transfer halls along the railway.
  for (const z of [540, -440, -1620, -2720, -4400]) {
    for (const offset of [-38, -19, 0, 19, 38]) {
      const rise = 124 + 24 * Math.cos(offset / 38 * Math.PI / 2);
      part(arch, pearl, railU, z + offset, 1, 103, rise, 95);
    }
    part(box, glass, railU, z, 76, 68, 9, 108);
    part(box, light, railU, z, 72, 70, 2, 110);
  }
  for (const s of SKY_STOPS.slice(1, 3)) {
    part(taper, facade, s.u, s.v, s.h / 2, 76, s.h, 76);
    part(disc, pearl, s.u, s.v, s.h - 5, 118, 10, 118);
    part(disc, light, s.u, s.v, s.h - 9, 120, 2, 120);
    // Split crescent crowns frame the view from the open deck.
    for (const side of [-1, 1]) {
      for (let i = 0; i < 15; i++) {
        const a = side * (0.45 + i * 0.15);
        part(box, pearl, s.u + 50 * Math.sin(a), s.v + 50 * Math.cos(a), s.h + 9, 2, 18, 2);
        part(box, glass, s.u + 50 * Math.sin(a), s.v + 50 * Math.cos(a), s.h + 18, 10, 3, 9, a);
      }
    }
  }
  for (const [geo, byMaterial] of groups) for (const [mat, matrices] of byMaterial) {
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    object.add(mesh);
  }
  const hull = new THREE.SphereGeometry(1, 16, 10);
  const cars = new THREE.InstancedMesh(hull, pearl, 32);
  const windows = new THREE.InstancedMesh(hull, glass, 32);
  const ferries = new THREE.InstancedMesh(hull, glass, 16);
  const pods = new THREE.InstancedMesh(hull, pearl, 32);
  const lamps = new THREE.InstancedMesh(hull, light, 32);
  for (const fleet of [ferries, pods, lamps]) fleet.frustumCulled = false;
  cars.frustumCulled = windows.frustumCulled = false;
  object.add(cars, windows, ferries, pods, lamps);
  const pose = new THREE.Object3D();
  return {
    name: 'skyline', object,
    update({ time }) {
      for (let i = 0; i < 32; i++) {
        const train = Math.floor(i / 4);
        const direction = train % 2 ? -1 : 1;
        const z = -5150 + ((time * 76 + train * 853) % 6500) + (i % 4) * 26;
        placeAt(pose, railU + direction * 8, direction > 0 ? z : -3650 - z, 90);
        pose.scale.set(3.8, 3.7, 13.4);
        pose.updateMatrix();
        cars.setMatrixAt(i, pose.matrix);
        pose.position.y += 1.3;
        pose.scale.set(3.9, 2.2, 11.8);
        pose.updateMatrix();
        windows.setMatrixAt(i, pose.matrix);
      }
      cars.instanceMatrix.needsUpdate = windows.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < 16; i++) {
        const direction = i % 2 ? -1 : 1;
        const z = direction * (((time * 64 + i * 403) % 6200) - 3100) - 1200;
        const u = direction * 150 + 38 * Math.sin(z / 510);
        const altitude = 175 + 58 * (i % 3);
        const yaw = Math.atan(38 / 510 * Math.cos(z / 510)) + (direction < 0 ? Math.PI : 0);
        placeAt(pose, u, z, altitude, yaw);
        pose.scale.set(6.4, 3.1, 14);
        pose.updateMatrix();
        ferries.setMatrixAt(i, pose.matrix);
        for (let side = 0; side < 2; side++) {
          placeAt(pose, u, z, altitude, yaw);
          pose.translateX(side ? 5.8 : -5.8).translateY(-1.8);
          pose.scale.set(2.2, 1.7, 11);
          pose.updateMatrix();
          pods.setMatrixAt(2 * i + side, pose.matrix);
          pose.translateZ(-10);
          pose.scale.set(1.5, 1, 2.4);
          pose.updateMatrix();
          lamps.setMatrixAt(2 * i + side, pose.matrix);
        }
      }
      for (const fleet of [ferries, pods, lamps]) fleet.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const child of object.children) if (child instanceof THREE.InstancedMesh) child.dispose();
      for (const resource of [box, taper, disc, arch, hull, pearl, glass, facade, light, garden]) resource.dispose();
    }
  };
}
