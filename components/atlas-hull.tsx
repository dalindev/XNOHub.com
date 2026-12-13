'use client';
import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { WORLD } from '@/lib/space-city/octagon/world';

const half = WORLD.length / 2;
const radius = WORLD.apothem;
const corner = radius / Math.cos(Math.PI / 8);
const width = 2 * radius * Math.tan(Math.PI / 8);
const faces = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);

// Batch the longitudinal spars, transverse frames and end-cap spokes by finish.
function framework() {
  const metal: THREE.Matrix4[] = [],
    light: THREE.Matrix4[] = [];
  for (const angle of faces) {
    const rot = new THREE.Matrix4().makeRotationZ(angle);
    function bar(
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      lit = false
    ) {
      (lit ? light : metal).push(
        rot
          .clone()
          .multiply(new THREE.Matrix4().makeTranslation(x, y, z))
          .scale(new THREE.Vector3(w, h, d))
      );
    }
    bar(width / 2, -radius, 0, 0.48, 0.6, WORLD.length);
    bar(width / 2, -radius + 0.31, 0, 0.12, 0.035, WORLD.length, true);
    bar(0, -radius, 0, 0.12, 0.18, WORLD.length);
    for (let z = -half; z <= half; z += 12) {
      const end = Math.abs(z) === half;
      bar(0, -radius, z, width, end ? 1.2 : 0.32, end ? 1 : 0.19);
      for (const sign of [-1, 1]) {
        bar(sign * (width / 2 - 2), -radius + 0.2, z, 4, 0.12, 0.38, true);
        bar(0, -radius, z + sign * 0.46, width, 0.1, 0.07);
      }
      if (end) {
        bar(0, -radius / 2, z, 0.19, radius, 0.26);
        bar(0, -radius * 0.58, z, width * 0.58, 0.15, 0.2);
        bar(0, -4, z, 3.4, 0.21, 0.6, true);
      }
      bar(0, -1.62, z, 0.92, 0.65, 0.96);
      for (let j = -4; j <= 4; j++) {
        if (Math.abs(z + j * 0.36) > half) continue;
        bar(0, -1.59, z + j * 0.36, 1.33, 0.6, 0.12, j === 0);
      }
    }
  }
  return { metal, light };
}

function Beams({
  matrices,
  signal
}: {
  matrices: THREE.Matrix4[];
  signal?: string;
}) {
  return (
    <instancedMesh
      args={[undefined, undefined, matrices.length]}
      ref={(mesh) => {
        if (mesh && !mesh.userData.ready) {
          matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
          mesh.instanceMatrix.needsUpdate = true;
          mesh.userData.ready = true;
        }
      }}
    >
      <boxGeometry />
      {signal ? (
        <meshBasicMaterial color={signal} fog={false} />
      ) : (
        <meshStandardMaterial
          color="#8b9ba8"
          metalness={0.28}
          roughness={0.45}
          fog={false}
        />
      )}
    </instancedMesh>
  );
}
// Pressurised command ring around the spine, with four axial transfer tunnels.
function CommandRing({ signal }: { signal: string }) {
  const shape = useMemo(() => {
    const octagon = new THREE.Shape();
    for (let i = 0; i <= 8; i++) {
      const a = (i * Math.PI) / 4;
      if (i === 0) octagon.moveTo(4, 0);
      else octagon.lineTo(4 * Math.cos(a), 4 * Math.sin(a));
    }
    const hole = (x: number, y: number, r: number) => {
      const cut = new THREE.Path();
      cut.absarc(x, y, r, 0, Math.PI * 2, true);
      octagon.holes.push(cut);
    };
    hole(0, 0, WORLD.coreRadius);
    for (let i = 0; i < 4; i++)
      hole(
        2.6 * Math.cos((i * Math.PI) / 2),
        2.6 * Math.sin((i * Math.PI) / 2),
        0.61
      );
    return octagon;
  }, []);
  return (
    <group>
      <mesh position-z={-0.7}>
        <extrudeGeometry args={[shape, { depth: 1.4, bevelEnabled: false }]} />
        <meshStandardMaterial color="#456077" fog={false} />
      </mesh>
      {[-0.71, 0.71].map((z) => (
        <group key={z} position-z={z}>
          <mesh>
            <ringGeometry args={[3.56, 3.72, 8]} />
            <meshBasicMaterial
              color={signal}
              side={THREE.DoubleSide}
              fog={false}
            />
          </mesh>
          {[0, 1, 2, 3].map((i) => (
            <group key={i} rotation-z={(i * Math.PI) / 2}>
              <mesh position-x={2.6}>
                <ringGeometry args={[0.61, 0.76, 16]} />
                <meshBasicMaterial
                  color="#ffbb74"
                  side={THREE.DoubleSide}
                  fog={false}
                />
              </mesh>
            </group>
          ))}
        </group>
      ))}
    </group>
  );
}

export const AtlasHull = memo(function AtlasHull({
  signal
}: {
  signal: string;
}) {
  const structure = useMemo(() => framework(), []);
  return (
    <>
      <Beams matrices={structure.metal} />
      <Beams matrices={structure.light} signal={signal} />
      {faces.map((angle) => (
        <group rotation-z={angle} key={angle}>
          <mesh position-y={-radius} rotation-x={Math.PI / 2}>
            <planeGeometry args={[width, WORLD.length]} />
            {angle === 0 ? (
              <meshStandardMaterial
                color="#263d50"
                side={THREE.DoubleSide}
                fog={false}
              />
            ) : (
              <meshBasicMaterial
                color="#5285a4"
                transparent
                opacity={0.065}
                depthWrite={false}
                side={THREE.DoubleSide}
                forceSinglePass
                fog={false}
              />
            )}
          </mesh>
        </group>
      ))}
      <mesh rotation={[Math.PI / 2, Math.PI / 8, 0]}>
        <cylinderGeometry
          args={[WORLD.coreRadius, WORLD.coreRadius, WORLD.length, 8]}
        />
        <meshStandardMaterial color="#576b81" fog={false} />
      </mesh>
      {[-half, half].map((z) => (
        <group key={z} position-z={z} rotation-z={Math.PI / 8}>
          <mesh>
            <ringGeometry args={[4, corner, 8]} />
            <meshBasicMaterial
              color="#6baacf"
              transparent
              opacity={0.1}
              depthWrite={false}
              side={THREE.DoubleSide}
              forceSinglePass
              fog={false}
            />
          </mesh>
          <CommandRing signal={signal} />
        </group>
      ))}
    </>
  );
});
