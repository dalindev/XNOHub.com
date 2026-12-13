'use client';
import { useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { HAB_NOISE_GLSL } from '@/lib/space-city/habitat/glsl';
import { BANDS, terrainBand } from '@/lib/space-city/octagon/terrain';
import { DISTRICTS } from '@/lib/space-city/octagon/plan';
import {
  contactMask,
  tiles,
  streetTile,
  streetPoint
} from '@/lib/space-city/octagon/streets';
import { riverDistrict } from '@/lib/space-city/octagon/districts';
import { WORLD } from '@/lib/space-city/octagon/world';

function surface() {
  const snow = { value: 0 },
    time = { value: 0 };
  const material = new THREE.MeshStandardMaterial();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSnow = snow;
    shader.uniforms.waveTime = time;
    shader.vertexShader =
      'attribute float shore; varying vec4 terrain;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nterrain=vec4(position,shore);'
      );
    shader.fragmentShader =
      HAB_NOISE_GLSL +
      '\nvarying vec4 terrain; uniform float uSnow,waveTime;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
 vec2 p=terrain.xz;
 float h=${WORLD.seaRadius.toFixed(2)}-length(terrain.xy);
 float clouds=habFbm2(p*3.);
 float grain=habNoise2(p*190.);
 float land=smoothstep(-.012,.022,terrain.w+.09*(clouds-.5));
 vec3 N=normalize(vNormal*mat3(viewMatrix));
 float slope=1.-abs(dot(N.xy,normalize(terrain.xy)));
 float crag=smoothstep(.05,.38,slope+.24*(clouds-.5));
 vec3 meadow=mix(vec3(.018,.07,.052),vec3(.14,.235,.087),smoothstep(.26,.88,clouds));
 vec3 rock=mix(vec3(.075,.093,.11),vec3(.38,.33,.28),clouds);
 vec3 ground=mix(meadow,rock,max(crag,smoothstep(1.55,2.8,h)));
 float ice=smoothstep(2.85,3.55,h+1.45*(clouds-.5)-1.1*slope);
 ground=mix(ground,vec3(.81,.89,.97),max(ice,uSnow));
 ground*=.78+.4*grain;
 vec3 water=mix(vec3(.008,.075,.138),vec3(.025,.40,.42),smoothstep(-.62,.12,terrain.w+.25*clouds));
 float ripple=sin(p.y*137.+p.x*48.+waveTime*1.1+2.3*sin(p.x*17.+p.y*9.));
 water*=1.+.07*ripple*(1.-smoothstep(.015,.09,length(fwidth(p))));
 water+=smoothstep(-.065,0.,terrain.w)*.15;
 diffuseColor.rgb=mix(water,ground,land);
 `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor=mix(.22+.15*grain,.88,land);'
        );
  };
  return {
    material,
    tick(dt: number) {
      time.value += Math.min(dt, 0.15);
    },
    weather(amount: number) {
      snow.value = 1 - Math.exp(-amount / 2.4);
    }
  };
}
// Base terrain and district silhouettes remain visible at all distances.
// Promote nearby zones separately and retire their GPU buffers on departure.
function createLandscape() {
  const group = new THREE.Group();
  const ground = surface();
  const terrain = Array.from({ length: BANDS }, (_, index) => {
    const mesh = new THREE.Mesh(terrainBand(0, index), ground.material);
    mesh.receiveShadow = mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  });
  const districts = DISTRICTS.map((district) => {
    const base = riverDistrict(0, district, false);
    group.add(base.mesh);
    return {
      district,
      base,
      centre: streetPoint(0, district.centre),
      near: null as ReturnType<typeof riverDistrict> | null
    };
  });
  const pavement = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.81
  });
  // Screen-door fade hides tile boundaries without transparent depth sorting.
  const contact = { value: null as THREE.DataTexture | null };
  pavement.onBeforeCompile = (shader) => {
    shader.uniforms.contactMap = contact;
    shader.vertexShader =
      'varying vec3 vStreet;varying vec2 contactUV;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvStreet=position;contactUV=uv;'
      );
    shader.fragmentShader =
      HAB_NOISE_GLSL +
      '\nuniform sampler2D contactMap;varying vec3 vStreet;varying vec2 contactUV;\n' +
      shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
 #include <color_fragment>
 float dist=length(vViewPosition);
 vec2 metres=vStreet.xz*1000.;
 float closeUp=1.-smoothstep(.035,.13,dist);
 float grain=habNoise2(metres*37.)-.5;
 float streetWear=habNoise2(metres*.42)-.5;
 float turf=step(diffuseColor.r*1.6,diffuseColor.g);
 float paving=step(.20,diffuseColor.r)*(1.-turf);
 vec2 tile=metres/vec2(1.6,.8);
 vec2 seam=min(fract(tile),1.-fract(tile));
 vec2 line=1.-smoothstep(vec2(.004),.008+fwidth(tile),seam);
 float joint=max(line.x,line.y)*(1.-smoothstep(.003,.028,dist));
 diffuseColor.rgb*=1.+closeUp*(grain*.31+streetWear*.21+(.5-habNoise2(metres*4.))*turf*.7)-paving*.3*joint;
 diffuseColor.rgb*=1.-texture2D(contactMap,contactUV).r;
 float coverage=1.-smoothstep(.25,.405,dist);
 if(coverage<fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))) discard;
 `
    );
  };
  const streets = new Map<(typeof tiles)[number], THREE.Mesh>();
  function release(mesh: THREE.Mesh) {
    group.remove(mesh);
    mesh.geometry.dispose();
  }
  let pavementPrepared = false;
  function stream(
    eye: THREE.Vector3,
    prepare: (object: THREE.Object3D) => void
  ) {
    for (const zone of districts) {
      const d = eye.distanceTo(zone.centre);
      if (!zone.near && d < 10.8) {
        zone.near = riverDistrict(0, zone.district, true);
        // Give the GPU time to compile the canopy and facade programs during descent.
        if (d >= 9.5) prepare(zone.near.mesh);
        group.add(zone.near.mesh);
        zone.near.mesh.visible = false;
      } else if (zone.near && d > 11.5) {
        group.remove(zone.near.mesh);
        zone.near.dispose();
        zone.near = null;
        zone.base.mesh.visible = true;
      }
      if (zone.near && d < 9.5) {
        zone.near.mesh.visible = true;
        zone.base.mesh.visible = false;
        if (zone.district.use === 'centre' && !pavementPrepared && d < 6) {
          pavementPrepared = true;
          // The pavement uses the same material for every tile. Precompile just
          // once with the existing position/normal layout, before street entry.
          const sample = new THREE.Mesh(terrain[0].geometry, pavement);
          sample.receiveShadow = true;
          prepare(sample);
        }
      }
      zone.near?.update?.(eye);
    }
    let next: (typeof tiles)[number] | undefined;
    let nearest = 0.62;
    for (const tile of tiles) {
      const d = tile.centre.distanceTo(eye);
      const current = streets.get(tile);
      if (current && d > 0.78) {
        release(current);
        streets.delete(tile);
      }
      if (!current && d < nearest) {
        next = tile;
        nearest = d;
      }
    }
    // At most one new street tile per frame, ordered by distance.
    if (next) {
      contact.value ??= contactMask();
      const mesh = new THREE.Mesh(streetTile(next), pavement);
      mesh.receiveShadow = true;
      group.add(mesh);
      streets.set(next, mesh);
    } else if (streets.size === 0 && contact.value) {
      contact.value.dispose();
      contact.value = null;
    }
  }
  return {
    group,
    ground,
    stream,
    stats: () => ({
      tiles: streets.size,
      detailed: districts.filter((z) => z.near).length
    }),
    dispose() {
      for (const mesh of terrain) mesh.geometry.dispose();
      for (const zone of districts) {
        zone.base.dispose();
        zone.near?.dispose();
      }
      for (const mesh of streets.values()) release(mesh);
      streets.clear();
      contact.value?.dispose();
      pavement.dispose();
      ground.material.dispose();
    }
  };
}

export function AtlasLandscape({ snow }: { snow: number }) {
  const scene = useMemo(() => createLandscape(), []);
  useFrame(({ camera, gl, scene: world }, dt) => {
    scene.ground.tick(dt);
    scene.stream(camera.position, (object) => {
      void gl.compileAsync(object, camera, world);
    });
    if (
      process.env.NODE_ENV === 'development' &&
      gl.info.render.frame % 4 === 0
    ) {
      gl.domElement.dataset.atlas = JSON.stringify({
        ...scene.stats(),
        frame: gl.info.render.frame,
        eye: camera.position.toArray(),
        orientation: camera.quaternion.toArray(),
        geometries: gl.info.memory.geometries
      });
    }
  });
  useEffect(() => scene.ground.weather(snow), [snow, scene]);
  useEffect(() => () => scene.dispose(), [scene]);
  return <primitive object={scene.group} />;
}
