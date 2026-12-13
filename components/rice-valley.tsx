'use client';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { PADDIES, WORLD, worldPoint } from '@/lib/space-city/octagon/world';
import { HAB_NOISE_GLSL } from '@/lib/space-city/habitat/glsl';

function valley() {
  const root = new THREE.Group();
  root.position.set(...worldPoint(0, PADDIES.u, PADDIES.z, PADDIES.h));
  root.scale.setScalar(0.001);
  root.rotation.set(0, -Math.PI / 2, PADDIES.u / WORLD.seaRadius, 'ZYX');
  const material = new THREE.MeshStandardMaterial({ roughness: 0.74 });
  const box = new THREE.BoxGeometry();
  const blocks = new THREE.InstancedMesh(box, material, 3600);
  const canopy = new THREE.MeshStandardMaterial({ roughness: 1 });
  canopy.onBeforeCompile = (s) => {
    s.vertexShader =
      'varying vec3 leafPos;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
 leafPos=(instanceMatrix*vec4(position,1.)).xyz;`
      );
    s.fragmentShader =
      HAB_NOISE_GLSL +
      '\nvarying vec3 leafPos;\n' +
      s.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
 vec2 uvLeaf=leafPos.xy+leafPos.z*vec2(.68,.46);
 float clump=habFbm2(uvLeaf*2.3);
 float speck=.5*(habNoise2(uvLeaf*17.)+habNoise2(leafPos.yz*15.));
 diffuseColor.rgb*=.25+.93*clump*clump+.67*speck;
 `
      );
  };
  const trees = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.5, 1),
    canopy,
    3600
  );
  const cars = new THREE.InstancedMesh(box, material, 128);
  const clock = { value: 0 };
  const viewer = { value: new THREE.Vector3() };
  const water = new THREE.MeshStandardMaterial({ roughness: 0.29 });
  water.onBeforeCompile = (s) => {
    s.uniforms.clock = clock;
    s.uniforms.viewer = viewer;
    s.vertexShader =
      'varying vec2 field; varying vec2 plot;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
 field=(instanceMatrix*vec4(position,1.)).xz;
 plot=uv;`
      );
    s.fragmentShader =
      HAB_NOISE_GLSL +
      '\nvarying vec2 field; varying vec2 plot; uniform float clock; uniform vec3 viewer;\n' +
      s.fragmentShader.replace(
        '#include <color_fragment>',
        `
 #include <color_fragment>

 float edge=min(min(plot.x,1.-plot.x)*80.,min(plot.y,1.-plot.y)*50.);
 float ripples=habNoise2(field*vec2(2.2,12.)+clock*.52);
 float patches=habNoise2(field*.17);
 float glint=pow(1.-abs(dot(normalize(vNormal),normalize(vViewPosition))),4.);
 vec2 rows=field*vec2(1.65,1.98)+.08*patches;
 float grain=habNoise2(field*4.);
 float thin=1.-smoothstep(.14,.62,fwidth(rows.x));
 float plants=(1.-smoothstep(.05,.18,abs(fract(rows.x)-.5)))*(.42+.58*grain);
 float cover=mix(.14,plants,thin);
 vec3 pond=mix(vec3(.026,.086,.065),vec3(.18,.34,.46),glint)*(.64+patches*.43+ripples*.32);
 // Intersect the reflected eye ray with the viaduct, avoiding a second scene pass.
 float dz=field.y-viewer.z;
 float t=(-25.-field.y)/(abs(dz)<.001?.001:dz);
 float x=field.x+t*(field.x-viewer.x);
 float h=t*(viewer.y-.32)+(ripples-.5)*1.1;
 float deck=1.-smoothstep(.72,1.22,abs(h-12.6));
 float pier=(1.-smoothstep(.95,1.5,abs(mod(x+20.,40.)-20.)))*step(h,12.);
 float train=(1.-smoothstep(1.5,2.,abs(h-15.3)))*step(abs(x-407.*sin(clock*.064-.5)),60.);
 float mask=step(0.,t)*step(abs(x),500.)*step(0.,h);
 pond*=1.-.66*max(max(pier,deck),train)*mask*glint;
 vec3 leaf=diffuseColor.rgb*(.65+.56*patches+.35*grain);
 float ripe=step(.18,diffuseColor.r);
 diffuseColor.rgb=mix(pond,leaf,min(1.,cover+ripe*.68));
 diffuseColor.rgb*=.68+.32*smoothstep(0.,1.4,edge);
 `
      );
  };
  const beds = new THREE.InstancedMesh(
    new THREE.PlaneGeometry().rotateX(-Math.PI / 2),
    water,
    144
  );
  // A crossed clump in the foreground. Beyond it the shader carries the rows.
  const blades = new THREE.BufferGeometry();
  const vertices: number[] = [];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4,
      x = Math.cos(a),
      z = Math.sin(a);
    const height = 0.24 + 0.18 * Math.abs(Math.sin(i * 1.56));
    vertices.push(
      -z * 0.022,
      0,
      x * 0.022,
      z * 0.022,
      0,
      -x * 0.022,
      x * 0.14,
      height,
      z * 0.14
    );
  }
  blades.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(vertices, 3)
  );
  blades.computeVertexNormals();
  const leafMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  const sprouts = new THREE.InstancedMesh(blades, leafMat, 18000);
  const meshes = [blocks, trees, cars, beds, sprouts];
  for (const mesh of meshes) {
    mesh.count = 0;
    mesh.receiveShadow = true;
    mesh.castShadow = mesh !== beds && mesh !== sprouts;
    root.add(mesh);
  }
  const pose = new THREE.Object3D(),
    colour = new THREE.Color();
  const rise = (z: number) =>
    0.32 + (z * z) / (2000 * (WORLD.seaRadius - PADDIES.h));
  function add(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: number,
    m: THREE.InstancedMesh = blocks,
    yaw = 0
  ) {
    pose.position.set(x, y + rise(z), z);
    pose.scale.set(w, h, d);
    pose.rotation.set(-z / (1000 * (WORLD.seaRadius - PADDIES.h)), yaw, 0);
    pose.updateMatrix();
    m.setMatrixAt(m.count, pose.matrix);
    m.setColorAt(m.count++, colour.setHex(c));
  }
  let seed = 718;
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const hues = [0x6e9e2d, 0x97ad37, 0x497830, 0x589033, 0x9cba51, 0xd4ae50];
  for (let i = -6; i < 6; i++)
    for (let j = -6; j < 6; j++) {
      const x = i * 80 + 40,
        z = j * 50 + 25;
      add(x, 0, z, 79.7, 1, 49.7, hues[Math.floor(rand() * 6)], beds);
      add(x, 0.04, z - 25, 80, 0.48, 1.3, 0x728337);
      add(x - 40, 0.04, z, 1.1, 0.48, 50, 0x75883b);
    }
  function grove(x: number, z: number) {
    const h = 3 + rand() * 9;
    add(x, h * 0.32, z, 0.36, h * 0.8, 0.36, 0x594031);
    for (let k = 0; k < 6; k++) {
      const r = rand() * 6.28;
      add(
        x + Math.cos(r) * h * 0.18,
        h * (0.6 + rand() * 0.4),
        z + Math.sin(r) * h * 0.18,
        h * 0.52,
        h * 0.56,
        h * 0.49,
        [0x214a36, 0x477637, 0x577d36, 0x799448][k % 4],
        trees,
        r
      );
    }
  }
  for (let i = 0; i < 320; i++) {
    const z = [-254, -201, -54, 1, 252][i % 5];
    const x = rand() * 950 - 475;
    if (z < -100 || Math.abs(x) > 126) grove(x, z + rand() * 5);
  }
  for (let i = 0; i < 45; i++) {
    const x = -445 + i * 20,
      z = -214 - rand() * 37,
      h = 4 + rand() * 7;
    add(x, h / 2, z, 14, h, 11, 0xecdcc1);
    add(x, h, z, 16, 0.8, 13, 0x2a3d4b);
    add(x, h * 0.65, z + 5.55, 11, 1.8, 0.25, 0x253548);
    add(x, h * 0.48, z + 6.4, 13, 0.32, 2, 0xaf774e);
  }
  for (let i = -132; i < 0; i++)
    for (let j = 251; j < 317; j++) {
      const x = (i + 0.5) / 1.65,
        z = (j + 0.5) / 1.98;
      for (const dx of [0, -80]) {
        if (
          Math.abs((x + dx) % 80) < 0.8 ||
          Math.abs(x + dx + 80) < 0.8 ||
          Math.abs(z - 50) < 1 ||
          Math.abs(z - 100) < 1 ||
          Math.abs(z - 150) < 1
        )
          continue;
        const size = 0.65 + rand() * 0.6;
        add(
          x + dx,
          0.015,
          z + rand() * 0.075,
          size,
          size,
          size,
          [0x84b435, 0x95bc42, 0x71962e][j % 3],
          sprouts,
          rand() * 6.28
        );
      }
    }
  for (let i = 0; i < 8; i++) grove(-80 + rand() * 2, 142 + i * 3);
  for (const sign of [-1, 1]) {
    const x = sign * 468;
    add(x, 6, -25, 49, 13, 19, 0x616e6d);
    add(x, 13, -25, 57, 1, 23, 0xced4c3);
    add(x, 18, -25, 57, 1, 23, 0x39616a);
    for (let k = -2; k <= 2; k++) add(x + k * 12, 15, -16, 1, 5, 1, 0xece1cb);
  }
  // Elevated farm shuttle, with terminal platforms at the ends.
  for (let i = -12; i <= 12; i++) {
    const x = i * 40;
    add(x, 6, -25, 1.8, 12, 2.8, 0xb8b6a3);
    add(x, 11.6, -25, 5, 1.6, 6, 0x73818a);
    add(x, 12.6, -25, 40, 1.4, 6, 0xd4d5c3);
    add(x, 12.8, -21.92, 40, 0.26, 0.18, 0x43525b);
    add(x, 13.35, -25, 40, 0.28, 3, 0x374650);
  }
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 17.3;
    add(x, 15.2, -25, 17, 3.3, 3.3, 0xdbe7e4, cars);
    add(x, 15.6, -25, 17, 1.5, 3.4, 0x163242, cars);
    add(x, 14.55, -25, 17, 0.23, 3.44, 0xe45f27, cars);
    for (let n = -4; n <= 4; n++)
      add(x + n * 1.8, 15.6, -23.28, 0.12, 1.55, 0.08, 0x42606c, cars);
  }
  for (const m of meshes)
    if (m.count > m.instanceMatrix.count)
      throw Error('Valley instance capacity exceeded');
  return {
    root,
    step(dt: number, eye: THREE.Vector3) {
      root.worldToLocal(viewer.value.copy(eye));
      clock.value += Math.min(dt, 0.1);
      cars.position.x = 407 * Math.sin(clock.value * 0.064 - 0.5);
    },
    dispose() {
      for (const m of meshes) m.dispose();
      for (const geo of new Set(meshes.map((m) => m.geometry))) geo.dispose();
      canopy.dispose();
      leafMat.dispose();
      material.dispose();
      water.dispose();
    }
  };
}

const centre = new THREE.Vector3(
  ...worldPoint(0, PADDIES.u, PADDIES.z, PADDIES.h)
);
export function RiceValley() {
  const [near, setNear] = useState(false);
  useFrame(({ camera }) => {
    const distance = camera.position.distanceToSquared(centre);
    if (!near && distance < 100) setNear(true);
    if (near && distance > 144) setNear(false);
  });
  return near ? <Plots /> : null;
}
function Plots() {
  const site = useMemo(() => valley(), []);
  useEffect(() => () => site.dispose(), [site]);
  useFrame(({ camera }, dt) => {
    site.step(dt, camera.position);
  });
  return <primitive object={site.root} />;
}
