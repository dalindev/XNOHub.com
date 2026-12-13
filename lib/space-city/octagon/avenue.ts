import * as THREE from 'three';

// The crown, forks and leaf sprays use one local metre-scale template.
// Matrix columns place the template on the curved kilometre-scale deck.
type Plant = { root: THREE.Vector3; matrix: THREE.Matrix4; tint: THREE.Color };
const up = new THREE.Vector3(0, 1, 0);
export function avenuePlant(
  root: THREE.Vector3,
  height: number,
  bearing: number
): Plant {
  const normal = new THREE.Vector3(-root.x, -root.y, 0).normalize();
  const orientation = new THREE.Quaternion()
    .setFromUnitVectors(up, normal)
    .multiply(new THREE.Quaternion().setFromAxisAngle(up, bearing));
  const width = 0.001 * (0.94 + 0.14 * Math.sin(bearing * 2.8));
  return {
    root,
    matrix: new THREE.Matrix4().compose(
      root,
      orientation,
      new THREE.Vector3(width, height / 6, width)
    ),
    tint: new THREE.Color().setHSL(
      0.245 + 0.066 * Math.cos(bearing),
      0.35,
      0.8 + 0.08 * Math.sin(bearing)
    )
  };
}

function geometry() {
  const positions: number[] = [],
    colours: number[] = [];
  const cores: THREE.Matrix4[] = [];
  let seed = 187;
  const random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const bark = new THREE.Color(0x675341);
  function triangle(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    color: THREE.Color
  ) {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let i = 0; i < 3; i++) colours.push(color.r, color.g, color.b);
  }
  function limb(a: THREE.Vector3, b: THREE.Vector3, width: number) {
    const q = new THREE.Quaternion().setFromUnitVectors(
      up,
      b.clone().sub(a).normalize()
    );
    const radial = (i: number) =>
      new THREE.Vector3(
        Math.cos((i * Math.PI) / 3),
        0,
        Math.sin((i * Math.PI) / 3)
      ).applyQuaternion(q);
    for (let i = 0; i < 6; i++) {
      const l = radial(i),
        r = radial(i + 1);
      const p = a.clone().addScaledVector(l, width),
        q0 = a.clone().addScaledVector(r, width);
      const v = b.clone().addScaledVector(l, width * 0.44),
        w = b.clone().addScaledVector(r, width * 0.44);
      triangle(p, v, w, bark);
      triangle(p, w, q0, bark);
    }
  }
  for (let i = 0; i < 12; i++) {
    const angle = i * 2.39996;
    const y = 5.1 + i * 0.32;
    const spread = 2.05 - 0.013 * i * i;
    const base = new THREE.Vector3(0, 2.5 + i * 0.25, 0);
    const centre = new THREE.Vector3(
      Math.cos(angle) * spread,
      y,
      Math.sin(angle) * spread
    );
    const fork = base.clone().lerp(centre, 0.56);
    fork.y -= 0.32;
    limb(base, fork, 0.13);
    limb(fork, centre, 0.074);
    const core = new THREE.Matrix4()
      .makeScale(1.15, 1.27, 1.07)
      .setPosition(centre);
    cores.push(core);
    for (let j = 0; j < 6; j++) {
      const tip = centre
        .clone()
        .add(
          new THREE.Vector3(random() - 0.5, random() - 0.35, random() - 0.5)
            .normalize()
            .multiplyScalar(1.04)
        );
      limb(centre, tip, 0.034);
      for (let k = 0; k < 48; k++) {
        const p = tip
          .clone()
          .add(
            new THREE.Vector3(
              random() - 0.5,
              random() - 0.5,
              random() - 0.5
            ).multiplyScalar(1.43)
          );
        const a = random() * Math.PI * 2;
        const axis = new THREE.Vector3(
          Math.cos(a),
          random() - 0.42,
          Math.sin(a)
        ).multiplyScalar(0.13 + random() * 0.19);
        const side = new THREE.Vector3(
          -axis.z * 0.43,
          random() * 0.13,
          axis.x * 0.43
        );
        const v = p.clone().add(axis),
          w = p.clone().sub(axis);
        const l = p.clone().add(side),
          r = p.clone().sub(side);
        const color = new THREE.Color().setHSL(
          0.23 + random() * 0.085,
          0.37 + random() * 0.28,
          0.21 + random() * 0.19 + (p.y - 5) * 0.025
        );
        triangle(l, v, r, color);
        triangle(l, r, w, color);
      }
    }
  }
  const detail = new THREE.BufferGeometry();
  detail.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3)
  );
  detail.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  detail.computeVertexNormals();
  return { cores, detail };
}

export function avenueLayer(plants: Plant[]) {
  const { cores, detail } = geometry();
  const proxy = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: 0x507947, roughness: 0.95 }),
    plants.length * cores.length
  );
  const m = new THREE.Matrix4();
  for (const [i, plant] of plants.entries()) {
    cores.forEach((core, j) => {
      proxy.setMatrixAt(
        i * cores.length + j,
        m.multiplyMatrices(plant.matrix, core)
      );
      proxy.setColorAt(i * cores.length + j, plant.tint);
    });
  }
  proxy.castShadow = proxy.receiveShadow = true;
  // Let the fine foliage take over gradually as we approach a crown.
  proxy.material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
    #include <begin_vertex>
    float cameraRange=distance(cameraPosition,instanceMatrix[3].xyz);
    transformed*=mix(.46,1.,smoothstep(.055,.116,cameraRange));
   `
    );
  };
  const leaves = new THREE.InstancedMesh(
    detail,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      side: THREE.DoubleSide
    }),
    plants.length
  );
  // Prepare the same shader variant at altitude as at street level.
  if (plants.length) leaves.setColorAt(0, plants[0].tint);
  leaves.count = 0;
  leaves.frustumCulled = false;
  leaves.castShadow = leaves.receiveShadow = true;
  const last = new THREE.Vector3(Infinity, 0, 0);
  function update(eye: THREE.Vector3) {
    if (last.distanceToSquared(eye) < 0.002 ** 2) return;
    last.copy(eye);
    let count = 0;
    for (const p of plants) {
      if (p.root.distanceToSquared(eye) > 0.119 ** 2) continue;
      leaves.setMatrixAt(count, p.matrix);
      leaves.setColorAt(count, p.tint);
      count++;
    }
    leaves.count = count;
    leaves.visible = count > 0;
    leaves.instanceMatrix.clearUpdateRanges();
    if (count) leaves.instanceMatrix.addUpdateRange(0, count * 16);
    leaves.instanceMatrix.needsUpdate = true;
    if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  }
  return {
    proxy,
    leaves,
    update,
    dispose() {
      for (const mesh of [proxy, leaves]) {
        mesh.dispose();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    }
  };
}
