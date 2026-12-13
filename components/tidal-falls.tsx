'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { HAB_NOISE_GLSL } from '@/lib/space-city/habitat/glsl';
import { channelWidth, elevation, FALLS_Z, fallsSurface, riverAcross, worldPoint, WORLD } from '@/lib/space-city/octagon/world';

function ribbon() {
  const rows = [...Array.from({length: 201}, (_, i) => FALLS_Z - 1.35 + 2.7 * i / 200),
    ...Array.from({length: 17}, (_, i) => FALLS_Z + 0.028 * i / 16)].sort((a,b) => a-b);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j < rows.length; j++) {
    const z = rows[j];
    for (let i = 0; i <= 20; i++) {
      const x = i / 10 - 1;
      const u = riverAcross(0,z) + x * channelWidth(z);
      pos.push(...worldPoint(0,u,z,fallsSurface(z) + 0.001));
      uv.push(x,z-FALLS_Z);
      if (j && i) {
        const k = j * 21 + i;
        idx.push(k-22,k-1,k,k-22,k,k-21);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function banks() {
  const root = new THREE.Group();
  let seed = 729;
  const random = () => ((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296);
  const make = (geometry: THREE.BufferGeometry, count: number) => {
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ roughness: 0.88, flatShading: true }), count);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };
  const basalt = make(new THREE.IcosahedronGeometry(1,0), 390);
  const crowns = make(new THREE.ConeGeometry(1,1,7), 1300);
  const upper = make(new THREE.ConeGeometry(1,1,7), crowns.count);
  const pose = new THREE.Object3D(), colour = new THREE.Color();
  for (let i=0; i<basalt.count + crowns.count; i++) {
    const rock = i < basalt.count;
    const z = FALLS_Z + (random() - (rock ? 0.22 : 0.45)) * (rock ? 0.23 : 1.7);
    const side = random() > 0.5 ? 1 : -1;
    const u = riverAcross(0,z) + side * (channelWidth(z) + (rock ? 0.006 + random() * 0.106 : 0.08 + random()*0.59));
    const h = elevation(0,u,z);
    const height = rock ? 0.009 + random() * 0.033 : 0.014 + random()*0.026;
    const radius = rock ? 0.005 + random()*0.009 : height * 0.23;
    pose.position.fromArray(worldPoint(0,u,z,h + height * (rock ? 0.04 : 0.32)));
    pose.rotation.set(rock ? (random()-0.5)*0.6 : 0,random()*Math.PI,u / WORLD.seaRadius,'ZXY');
    pose.scale.set(radius,height,radius);
    pose.updateMatrix();
    if (rock) {
      basalt.setMatrixAt(i,pose.matrix);
      basalt.setColorAt(i,colour.setHSL(0.54,0.09,0.22+random()*0.19));
    } else {
      const k = i-basalt.count;
      crowns.setMatrixAt(k,pose.matrix);
      crowns.setColorAt(k,colour.setHSL(0.40,0.26,0.15+random()*0.12));
      pose.position.fromArray(worldPoint(0,u,z,h + height * 0.67));
      pose.scale.multiplyScalar(0.71);
      pose.updateMatrix();
      upper.setMatrixAt(k,pose.matrix);
      upper.setColorAt(k,colour.offsetHSL(0,0,0.035));
    }
  }
  return root;
}

export function TidalFalls({ river }: { river: number }) {
  const geometry = useMemo(() => ribbon(), []);
  const shore = useMemo(() => banks(), []);
  useEffect(() => () => {
    shore.traverse(part => {
      if (part instanceof THREE.InstancedMesh) {
        part.geometry.dispose();
        part.material.dispose();
        part.dispose();
      }
    });
    geometry.dispose();
  }, [shore, geometry]);
  const shader = useRef<THREE.MeshStandardMaterial>(null);
  const spray = useMemo(() => {
    const data = new Float32Array(72 * 3);
    for (let i=0; i<72; i++) {
      const z = FALLS_Z + 0.03 + (i * 0.618 % 1) * 0.028;
      const u = riverAcross(0,z) + Math.sin(i*2.4) * 0.06;
      data.set(worldPoint(0,u,z,fallsSurface(z) + 0.006), i*3);
    }
    return data;
  }, []);
  const water = useMemo(() => ({ time: { value: 0 }, flow: { value: 0.5 } }), []);
  useFrame((_, dt) => {
    const state = shader.current?.userData.water;
    if (!state) return;
    state.flow.value = Math.min(1, river / 4);
    state.time.value += Math.min(dt, 0.15) * (0.55 + state.flow.value);
  });
  return <>
    <primitive object={shore} />
    <points frustumCulled={false}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[spray,3]} /></bufferGeometry>
      <shaderMaterial transparent depthWrite={false} uniforms={water}
        vertexShader={`uniform float time, flow; varying float fade;
          void main() {
            float phase=fract(time*.19+fract(position.x*673.));
            vec3 p=position+vec3(.008*phase,.035*phase,.019*phase);
            vec4 mv=modelViewMatrix*vec4(p,1.);
            gl_Position=projectionMatrix*mv;
            gl_PointSize=clamp((5.+12.*phase)/max(.12,-mv.z),1.,70.);
            fade=sin(phase*3.14159)*(.055+.13*flow);
          }`}
        fragmentShader={`varying float fade;
          void main(){float r=length(gl_PointCoord-.5)*2.;
            gl_FragColor=vec4(.66,.78,.79,fade*(1.-smoothstep(.1,1.,r)));}`} />
    </points>
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial ref={shader} userData={{water}} color="#237e85" roughness={0.26} side={THREE.DoubleSide}
        onBeforeCompile={s => {
          Object.assign(s.uniforms, water);
          s.vertexShader = 'varying vec2 vStream;\n'+s.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vStream = uv;');
          s.fragmentShader = HAB_NOISE_GLSL+'\nuniform float time, flow; varying vec2 vStream;\n'+s.fragmentShader.replace('#include <color_fragment>', `
            #include <color_fragment>
            float x=vStream.x, z=vStream.y;
            float eddy=habFbm2(vec2(x*4.,z*53.-time*.24));
            float wave=sin(z*660.-time*2.9+eddy*14.);
            float ripple=smoothstep(.78,.99,wave)*eddy;
            float chute=smoothstep(-.015,.003,z)*(1.-smoothstep(.029,.054,z));
            float streak=habFbm2(vec2(x*61.+eddy,z*142.-time*2.4));
            float impact=exp(-max(0.,z-.028)*19.)*smoothstep(.015,.032,z);
            float foam=chute*(.38+.63*streak)+impact*(.23+.64*eddy);
            foam+=.14*ripple*smoothstep(.6,1.,abs(x));
            diffuseColor.rgb=mix(diffuseColor.rgb*(.72+.37*eddy+.035*wave),vec3(.69,.86,.86),clamp(foam*(.82+.42*flow),0.,1.));`);
        }} />
    </mesh>
  </>;
}
