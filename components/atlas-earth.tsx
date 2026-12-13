'use client';

import { useFrame, useLoader } from '@react-three/fiber';
import { memo, useRef } from 'react';
import * as THREE from 'three';

// A distant sky object with a fixed angular diameter. It never joins the local
// world transform, and its depth hides catalogue stars behind the limb.
export const AtlasEarth = memo(function AtlasEarth() {
  const group = useRef<THREE.Group>(null);
  const [surface, clouds] = useLoader(THREE.TextureLoader, [
    '/earth/base-2k.jpg',
    '/earth/clouds-fill-1k.jpg'
  ]);
  surface.colorSpace = THREE.SRGBColorSpace;
  useFrame(({ camera }) => {
    group.current?.position.copy(camera.position);
  });
  return (
    <group ref={group}>
      <mesh position={[-68, 98, -420]} rotation={[0.15, -1.7, -0.36]}>
        <sphereGeometry args={[74, 96, 64]} />
        <shaderMaterial
          uniforms={{
            surfaceMap: { value: surface },
            cloudMap: { value: clouds }
          }}
          vertexShader={`
 varying vec2 coord;
 varying vec3 n,eye;
 void main(){
 coord=uv;
 n=mat3(modelMatrix)*normal;
 vec4 world=modelMatrix*vec4(position,1.);
 eye=cameraPosition-world.xyz;
 gl_Position=projectionMatrix*viewMatrix*world;
 }`}
          fragmentShader={`
 uniform sampler2D surfaceMap,cloudMap;
 varying vec2 coord;
 varying vec3 n,eye;
 void main(){
 vec3 normalDir=normalize(n);
 float sun=dot(normalDir,normalize(vec3(.78,.48,.25)));
 float rim=pow(1.-max(0.,dot(normalDir,normalize(eye))),3.);
 vec3 albedo=texture2D(surfaceMap,coord).rgb;
 float clouds=texture2D(cloudMap,coord).r;
 vec3 planet=mix(albedo,vec3(.85,.91,1.),clouds*.88);
 planet=(planet+vec3(.008,.04,.105))*(.035+1.7*smoothstep(-.15,.87,sun));
 planet+=vec3(.11,.46,1.)*rim*(.22+1.8*smoothstep(-.6,.5,sun));
 gl_FragColor=vec4(planet,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 }`}
        />
      </mesh>
    </group>
  );
});
