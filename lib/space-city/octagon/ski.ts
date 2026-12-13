import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import * as THREE from 'three';
import { SNOWFIELD, WORLD, worldPoint } from './world';

// Run coordinates are metres across the piste and downhill.
export const runLength = SNOWFIELD.length * 1000;
const slope = -Math.atan(SNOWFIELD.grade);
export function skiPoint(
  x: number,
  d: number,
  h = 0,
  out = new THREE.Vector3()
) {
  return out.set(
    ...worldPoint(
      0,
      SNOWFIELD.u + x * 0.001,
      SNOWFIELD.z - d * 0.001,
      SNOWFIELD.top + (0.22 + h - d * SNOWFIELD.grade) * 0.001
    )
  );
}
export function skiPose(x: number, d: number, yaw = 0, pitch = 0) {
  const eye = skiPoint(x, d, 1.62);
  const up = new THREE.Vector3(-eye.x, -eye.y, 0).normalize();
  const aim = new THREE.Vector3(0, 0, -0.065)
    .applyAxisAngle(new THREE.Vector3(up.y, -up.x, 0), slope + 0.086 + pitch)
    .applyAxisAngle(up, -yaw)
    .add(eye);
  return { eye, up, aim };
}

export type SkiState = { x: number; distance: number; speed: number };
export function skiStep(
  p: SkiState,
  dt: number,
  thrust: number,
  turn: number,
  boost: boolean
) {
  const limit = boost ? 22 : 15;
  const accel = thrust < 0 ? -10 : thrust > 0 ? 5 : p.speed > 0 ? 2 : 0;
  p.speed = THREE.MathUtils.clamp(
    p.speed + (accel - 2 * (p.speed / limit) ** 2) * dt,
    0,
    limit
  );
  p.x = THREE.MathUtils.clamp(p.x + turn * p.speed * 0.52 * dt, -25, 25);
  p.distance = Math.min(runLength, p.distance + p.speed * dt);
  if (p.distance >= runLength) p.speed = 0;
}

export function buildSnowfield() {
  const group = new THREE.Group();
  const snow = new THREE.PlaneGeometry(0.18, 1.28, 36, 128);
  const attr = snow.getAttribute('position');
  for (let i = 0; i < attr.count; i++) {
    const p = skiPoint(attr.getX(i) * 1000, 600 + attr.getY(i) * 1000);
    attr.setXYZ(i, p.x, p.y, p.z);
  }
  snow.computeVertexNormals();
  const snowMat = new THREE.MeshStandardMaterial({
    color: 0xe5f1ff,
    roughness: 0.86
  });
  snowMat.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <color_fragment>',
      `
 #include <color_fragment>
 float side=abs(snowUV.x-.5)*180.;
 float track=1.-smoothstep(29.,33.,side);
 float grain=fract(sin(dot(floor(snowUV*vec2(4000.,18000.)),vec2(12.9898,78.233)))*43758.5);
 float grooves=sin(snowUV.x*13700.)*(1.-smoothstep(.00008,.0005,fwidth(snowUV.x)));
 diffuseColor.rgb*=.92+.065*track+.036*(grain-.5)+.04*grooves*track;
 `
    );
    s.vertexShader =
      'varying vec2 snowUV;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nsnowUV=uv;'
      );
    s.fragmentShader = 'varying vec2 snowUV;\n' + s.fragmentShader;
  };
  const surface = new THREE.Mesh(snow, snowMat);
  surface.receiveShadow = true;
  group.add(surface);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.78 });
  const box = new THREE.BoxGeometry(),
    cone = new THREE.ConeGeometry(0.5, 1, 7);
  const staticParts = new THREE.InstancedMesh(box, material, 450);
  const firs = new THREE.InstancedMesh(cone, material, 2600);
  const moving = new THREE.InstancedMesh(
    new RoundedBoxGeometry(1, 1, 1, 1, 0.26),
    material,
    560
  );
  for (const mesh of [staticParts, firs, moving]) {
    mesh.count = 0;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  moving.frustumCulled = false;
  const pose = new THREE.Object3D(),
    color = new THREE.Color();
  const y = new THREE.Vector3(0, 1, 0);
  function store(mesh: THREE.InstancedMesh, tint: number) {
    pose.updateMatrix();
    const i = mesh.count++;
    mesh.setMatrixAt(i, pose.matrix);
    mesh.setColorAt(i, color.setHex(tint));
  }
  function part(
    x: number,
    d: number,
    h: number,
    w: number,
    tall: number,
    deep: number,
    tint: number,
    mesh: THREE.InstancedMesh = staticParts,
    tilt = 0,
    turn = 0,
    lean = 0
  ) {
    skiPoint(x, d, h, pose.position);
    pose.scale.set(w * 0.001, tall * 0.001, deep * 0.001);
    pose.rotation.set(
      tilt,
      turn,
      (SNOWFIELD.u + x * 0.001) / WORLD.seaRadius + lean,
      'ZXY'
    );
    store(mesh, tint);
  }
  function beam(a: THREE.Vector3, b: THREE.Vector3, width: number) {
    const v = b.clone().sub(a);
    pose.position.lerpVectors(a, b, 0.5);
    pose.scale.set(width * 0.001, v.length(), width * 0.001);
    pose.quaternion.setFromUnitVectors(y, v.normalize());
    store(staticParts, 0x333e48);
  }
  let seed = 783;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 390; i++) {
      const x = sign * ((sign < 0 ? 48 : 34) + random() ** 1.45 * 40);
      const d = random() * 1260 - 25;
      const h = 4 + random() * 12;
      for (let j = 0; j < 3; j++)
        part(
          x,
          d,
          h * (0.29 + j * 0.24),
          h * (0.52 - j * 0.098),
          h * 0.74,
          h * (0.52 - j * 0.098),
          j === 2 ? 0xc2dcdf : j === 1 ? 0x27514b : 0x143e3c,
          firs
        );
    }
    for (let d = 0; d <= runLength; d += 30) {
      part(sign * 29, d, 1.3, 0.14, 2.8, 0.14, 0x314756);
      part(sign * 29, d, 2.1, 0.22, 0.75, 0.22, sign > 0 ? 0xf34327 : 0x138cbf);
    }
  }
  for (let d = 0; d <= runLength; d += 100) {
    part(-37, d, 7.7, 0.7, 15.8, 0.7, 0x40515a);
    part(-37, d, 15, 10, 0.58, 0.75, 0x485c6a);
    if (d)
      for (const x of [-41, -33])
        beam(skiPoint(x, d - 100, 15), skiPoint(x, d, 15), 0.12);
  }
  for (const d of [-8, runLength + 8]) {
    part(-37, d, 7, 19, 15, 16, 0x435969);
    part(-37, d, 15.6, 23, 1, 19, 0xcedee6);
    part(-37, d, 10, 19.2, 3, 16.2, 0x163544);
  }
  const jackets = [0xf64d20, 0xffbd24, 0x198dbe, 0x993353, 0x16b398];
  function update(seconds: number) {
    moving.count = 0;
    for (let i = 0; i < 22; i++) {
      const phase = (seconds * 5 + (i * runLength) / 11) % (runLength * 2);
      const x = phase < runLength ? -33 : -41,
        d = Math.min(phase, runLength * 2 - phase);
      part(x, d, 13.75, 0.14, 2.5, 0.14, 0x324458, moving);
      part(x, d, 11.45, 2.8, 2.55, 3.2, 0xc83726, moving);
      part(x, d, 11.85, 2.89, 1.35, 3.25, 0x183449, moving);
      part(x, d, 12.64, 3, 0.19, 3.35, 0xeaf2ef, moving);
    }
    for (let i = 0; i < 46; i++) {
      const d =
        (((i < 3 ? i * 7 : i * 137) + 14 + seconds * (7 + (i % 6))) % 1250) - 6;
      const wave = d * 0.076 + i * 1.49;
      const x =
        (i < 3 ? [-7, 3, 0][i] : (((i * 3) % 5) - 2) * 8) + Math.sin(wave) * 4;
      const yaw = -Math.atan(Math.cos(wave) * 0.304),
        lean = 0.24 * Math.sin(wave);
      const offset = Math.sin(lean) * -0.45;
      for (const side of [-1, 1]) {
        part(
          x + side * 0.175,
          d,
          0.067,
          0.109,
          0.068,
          1.85,
          0x19233c,
          moving,
          slope,
          yaw
        );
        part(
          x + side * 0.145,
          d,
          0.43,
          0.177,
          0.78,
          0.22,
          0x192434,
          moving,
          -0.14,
          yaw,
          lean
        );
        part(
          x + offset + side * 0.295,
          d + 0.12,
          1,
          0.14,
          0.56,
          0.16,
          jackets[i % 5],
          moving,
          0.47,
          yaw,
          lean + side * 0.28
        );
        part(
          x + side * 0.48,
          d - 0.1,
          0.54,
          0.03,
          1.15,
          0.03,
          0x222839,
          moving,
          -0.45,
          yaw
        );
      }
      part(
        x + offset,
        d + 0.024,
        1.05,
        0.49,
        0.65,
        0.32,
        jackets[i % 5],
        moving,
        -0.34,
        yaw,
        lean
      );
      part(
        x + offset * 1.9,
        d + 0.16,
        1.48,
        0.305,
        0.31,
        0.325,
        0x232d39,
        moving,
        0,
        yaw
      );
    }
    moving.instanceMatrix.needsUpdate = true;
    // Instance colours have a fixed order throughout the loop.
  }
  update(0);
  return {
    group,
    update,
    dispose() {
      for (const mesh of [staticParts, firs, moving]) mesh.dispose();
      moving.geometry.dispose();
      box.dispose();
      cone.dispose();
      material.dispose();
      snow.dispose();
      snowMat.dispose();
    }
  };
}
