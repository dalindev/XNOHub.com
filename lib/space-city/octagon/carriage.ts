import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// Metres inside the car. +X runs along the track, -Z faces the falls.
export const windowSeat = new THREE.Vector3(0.08, 2.69, -1.52);

export const ROW_PITCH = 3.2;
export function canStand(x: number, z: number) {
  if (Math.abs(x) > 15.17 || Math.abs(z) > 2.3) return false;
  for (let i = -4; i <= 4; i++) {
    const dx = x - i * ROW_PITCH;
    if (dx > -0.77 && dx < 0.55 && Math.abs(z) > 0.55 && Math.abs(z) < 2.02)
      return false;
    if (Math.hypot(dx - 1.6, Math.abs(z) - 0.91) < 0.29) return false;
  }
  return true;
}
export function passenger(valleySide: boolean) {
  const eye = windowSeat.clone();
  if (valleySide) eye.z *= -1;
  const targets: THREE.Vector3[] = [];
  let seated = true;
  function advance(
    yaw: number,
    forward: number,
    strafe: number,
    speed: number,
    dt: number,
    toggle: boolean
  ) {
    if (!targets.length && (toggle || (seated && (forward || strafe)))) {
      if (seated) {
        targets.push(new THREE.Vector3(eye.x + 0.7, 3.12, eye.z));
      } else {
        // Enter a row from the open space in front, never through its back.
        const x =
          THREE.MathUtils.clamp(Math.round((eye.x - 0.78) / ROW_PITCH), -4, 4) *
          ROW_PITCH;
        const z = (eye.z > 0 ? 1 : -1) * Math.abs(windowSeat.z);
        if (Math.abs(eye.z) <= 0.55 || Math.abs(eye.z) >= 2.02) {
          targets.push(new THREE.Vector3(x + 0.78, 3.12, eye.z));
        } else {
          const gap = Math.floor((eye.x - 0.55) / ROW_PITCH) * ROW_PITCH + 0.78;
          // Keep to this side of the grab pole until we reach the aisle.
          const beyondPole = eye.x > gap + 0.82 && Math.abs(eye.z) < 1.2;
          const openX = THREE.MathUtils.clamp(
            gap + (beyondPole ? 1.36 : 0),
            -14,
            14
          );
          targets.push(new THREE.Vector3(openX, 3.12, eye.z));
          if (Math.abs(openX - x - 0.78) > 0.001) {
            targets.push(
              new THREE.Vector3(openX, 3.12, 0),
              new THREE.Vector3(x + 0.78, 3.12, 0)
            );
          }
        }
        targets.push(
          new THREE.Vector3(x + 0.78, 3.12, z),
          new THREE.Vector3(x + windowSeat.x, windowSeat.y, z)
        );
      }
      seated = !seated;
    }
    if (targets.length) {
      const target = targets[0];
      const d = eye.distanceTo(target);
      if (d <= dt * 2.3) {
        eye.copy(target);
        targets.shift();
      } else eye.lerp(target, (dt * 2.3) / d);
    } else if (!seated) {
      const stride = (speed * dt) / Math.max(1, Math.hypot(forward, strafe));
      const dx = (Math.sin(yaw) * forward + Math.cos(yaw) * strafe) * stride;
      const dz = (-Math.cos(yaw) * forward + Math.sin(yaw) * strafe) * stride;
      if (canStand(eye.x + dx, eye.z)) eye.x += dx;
      if (canStand(eye.x, eye.z + dz)) eye.z += dz;
    }
  }
  return { eye, advance };
}

export function buildCarriage() {
  const root = new THREE.Group();
  root.scale.setScalar(0.001);
  const shell = 0xc8d4d7,
    trim = 0x203442,
    bronze = 0xc79561,
    cushion = 0x155365;
  const batches = {
    panel: new THREE.BoxGeometry(),
    soft: new RoundedBoxGeometry(1, 1, 1, 2, 0.12),
    pole: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
    light: new THREE.BoxGeometry(),
    glass: new THREE.PlaneGeometry()
  };
  type Kind = keyof typeof batches;
  const parts = new Map<
    Kind,
    { matrix: THREE.Matrix4; color: THREE.Color }[]
  >();
  const pose = new THREE.Object3D();
  function part(
    kind: Kind,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tilt = 0
  ) {
    pose.position.set(x, y, z);
    pose.rotation.set(0, 0, tilt);
    pose.scale.set(w, h, d);
    pose.updateMatrix();
    const list = parts.get(kind) ?? [];
    list.push({ matrix: pose.matrix.clone(), color: new THREE.Color(color) });
    parts.set(kind, list);
  }
  part('panel', 0x495661, 0, 1.41, 0, 31.6, 0.08, 5.44);
  part('panel', 0xcad4d5, 0, 4.58, 0, 31.6, 0.26, 5.48);
  part('panel', 0x283642, 0, 1.455, 0, 31.5, 0.01, 1.54);
  for (const side of [-1, 1]) {
    const wall = side * 2.68;
    part('panel', trim, 0, 1.78, wall, 31.6, 0.75, 0.16);
    part('panel', bronze, 0, 2.165, wall, 31.6, 0.055, 0.34);
    part('panel', shell, 0, 4.31, wall, 31.6, 0.32, 0.18);
    part('glass', 0x8bc7e2, 0, 3.16, wall, 31.6, 2.04, 1);
    part('panel', trim, 0, 4.33, side * 1.8, 31.6, 0.25, 0.64);
    part('light', 0xffeed2, 0, 4.19, side * 1.8, 31.6, 0.04, 0.19);
    part('light', 0x8af3fc, 0, 1.48, side * 0.78, 31.5, 0.013, 0.036);
    part('panel', trim, 0, 3.75, side * 0.91, 31.6, 0.065, 0.065);
    for (let i = -4; i <= 4; i++) {
      const x = i * ROW_PITCH;
      for (const sign of [-1, 1]) {
        part('panel', trim, x + sign * 1.51, 3.17, wall, 0.075, 2.1, 0.23);
      }
      part('panel', shell, x + 1.6, 3.14, wall, 0.14, 2.16, 0.29);
      part('pole', bronze, x + 1.6, 2.94, side * 0.91, 0.058, 3, 0.058);
      part('soft', 0x263844, x + 1.6, 2.96, side * 0.91, 0.074, 0.55, 0.074);
      // Paired seats on cantilevered bases with a clear centre aisle.
      for (const z of [1.04, 1.52]) {
        const az = side * z;
        const back = x - 0.36;
        part('panel', trim, x - 0.06, 1.67, az, 0.43, 0.42, 0.29);
        part('soft', cushion, x, 1.91, az, 0.57, 0.17, 0.46);
        if (i === 0) {
          // A low-backed observation bench leaves the rear view clear.
          part('soft', trim, back, 2.13, az, 0.16, 0.69, 0.48, 0.11);
          part('soft', cushion, back + 0.084, 2.15, az, 0.11, 0.6, 0.45, 0.11);
        } else {
          part('soft', trim, back, 2.31, az, 0.16, 1.03, 0.48, 0.11);
          part('soft', cushion, back + 0.086, 2.33, az, 0.1, 0.88, 0.45, 0.11);
          part('soft', 0x387487, back + 0.08, 2.71, az, 0.17, 0.27, 0.43, 0.08);
          part(
            'soft',
            0x61777c,
            back - 0.117,
            2.47,
            az,
            0.028,
            0.31,
            0.39,
            0.11
          );
          part(
            'light',
            0x8ae7ee,
            back - 0.145,
            2.58,
            az,
            0.009,
            0.014,
            0.16,
            0.11
          );
        }
        part(
          'soft',
          bronze,
          x - 0.05,
          2.11,
          az + side * 0.237,
          0.52,
          0.061,
          0.043
        );
      }
    }
    part('panel', shell, side * 15.68, 2.95, 0, 0.22, 3.05, 5.45);
    part('panel', trim, side * 15.55, 2.7, 0, 0.06, 2.5, 1.64);
    for (const sign of [-1, 1]) {
      part('panel', 0x627d88, side * 15.51, 2.67, sign * 0.4, 0.06, 2.41, 0.76);
      part('panel', 0x162b39, side * 15.46, 2.96, sign * 0.4, 0.06, 1.15, 0.6);
    }
    part('light', 0x86fbeb, side * 15.46, 4.07, 0, 0.08, 0.08, 1.6);
  }
  const meshes: THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>[] =
    [];
  for (const [kind, list] of parts) {
    const material =
      kind === 'glass'
        ? new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: 0.085,
            side: THREE.DoubleSide,
            depthWrite: false,
            forceSinglePass: true
          })
        : kind === 'light'
          ? new THREE.MeshBasicMaterial()
          : new THREE.MeshStandardMaterial({
              roughness: 0.68,
              metalness: 0.09,
              emissive: 0x10191d
            });
    // Fresnel tint and a faint virtual ceiling strip. No reflection camera.
    if (kind === 'glass') {
      material.onBeforeCompile = (shader) => {
        shader.vertexShader =
          'varying vec3 paneView, carUp;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            '#include <project_vertex>\npaneView=mvPosition.xyz;carUp=normalize(modelViewMatrix[1].xyz);'
          );
        shader.fragmentShader =
          'varying vec3 paneView, carUp;\n' +
          shader.fragmentShader.replace(
            '#include <color_fragment>',
            `
          #include <color_fragment>
          vec3 ray=normalize(paneView);
          vec3 N=normalize(cross(dFdx(paneView),dFdy(paneView)));
          float rim=pow(1.-abs(dot(N,ray)),3.);
          float glint=1.-smoothstep(.012,.035,abs(dot(ray,carUp)-.44*abs(dot(N,ray))));
          diffuseColor.a=.044+.28*rim+.055*glint;
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.98,1.,1.),glint);
        `
          );
      };
    }
    const mesh = new THREE.InstancedMesh(batches[kind], material, list.length);
    list.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color);
    });
    root.add(mesh);
    meshes.push(mesh);
  }
  return {
    root,
    dispose() {
      for (const mesh of meshes) {
        mesh.dispose();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    }
  };
}
