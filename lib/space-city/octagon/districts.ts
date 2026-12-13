import * as THREE from 'three';
import { avenueLayer, avenuePlant } from './avenue';
import { DECK, avenueFixtures } from './streets';
import { elevation, riverAcross, WORLD, worldPoint } from './world';

import {
  type District,
  BLOCK,
  QUAY,
  CORE_COLUMNS,
  CORE_ROWS,
  neighbourhoods
} from './plan';

/** Parcels follow the river. The same block coordinates reserve streets, public land and buildings. */
export function riverDistrict(
  face: number,
  district: District,
  detail: boolean
) {
  const pieces: { matrix: THREE.Matrix4; colour: number }[] = [];
  const trees: THREE.Matrix4[] = [];
  const avenue: ReturnType<typeof avenuePlant>[] = [];
  const pose = new THREE.Object3D();
  const glass = 0x547889,
    stone = 0xd9d4c6,
    shade = 0x69808a,
    garden = 0x72926b;
  const floor = (setback: number, z: number, lift = 0) => {
    const u = riverAcross(face, z) + setback;
    return new THREE.Vector3(
      ...worldPoint(face, u, z, elevation(face, u, z) + lift)
    );
  };
  function store(colour: number) {
    pose.updateMatrix();
    pieces.push({ matrix: pose.matrix.clone(), colour });
  }
  function volume(
    setback: number,
    z: number,
    base: number,
    w: number,
    h: number,
    d: number,
    colour: number
  ) {
    const u = riverAcross(face, z) + setback;
    pose.position.copy(floor(setback, z, base + h / 2));
    pose.rotation.set(0, 0, (face * Math.PI) / 4 + u / WORLD.seaRadius);
    pose.scale.set(w, h, d);
    store(colour);
  }
  function road(
    a: THREE.Vector3,
    b: THREE.Vector3,
    width: number,
    colour: number
  ) {
    if (!detail) return;
    const delta = b.clone().sub(a);
    pose.position.copy(a).lerp(b, 0.5);
    const tangent = delta.clone().normalize();
    const normal = new THREE.Vector3(
      -pose.position.x,
      -pose.position.y,
      0
    ).normalize();
    const cross = normal.clone().cross(tangent).normalize();
    pose.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(
        cross,
        tangent.clone().cross(cross),
        tangent
      )
    );
    pose.scale.set(width, 0.003, delta.length() + 0.001);
    store(colour);
  }
  {
    const bank = QUAY,
      spacing = BLOCK,
      depth = BLOCK,
      rows = CORE_ROWS,
      cols = CORE_COLUMNS;
    // Link both banks through the civic greenway and continue to the railway.
    if (district.use !== 'headwaters') {
      for (let i = 0; i < 54; i++) {
        const deck = (n: number) => {
          const x = -2.8 + n * 0.12;
          const z = district.centre;
          const river = elevation(face, riverAcross(face, z), z);
          return new THREE.Vector3(
            ...worldPoint(
              face,
              riverAcross(face, z) + x,
              z,
              Math.max(
                river + (district.use === 'centre' ? 0.082 : 0.105),
                elevation(face, riverAcross(face, z) + x, z) + 0.008
              )
            )
          );
        };
        road(deck(i), deck(i + 1), 0.034, stone);
      }
    }
    for (const lot of neighbourhoods(face, district)) {
      const { offset: x, z, height: h, seed } = lot;
      const r = BLOCK / 2;
      road(
        floor(x - r, z - r, 0.005),
        floor(x - r, z + r, 0.005),
        0.015,
        0x717d83
      );
      road(
        floor(x - r, z - r, 0.005),
        floor(x + r, z - r, 0.005),
        0.015,
        0x838b8a
      );
      if (lot.green) continue;
      const colour = seed < 0.28 ? 0x517780 : seed < 0.62 ? 0xb8c3be : 0x728d9e;
      volume(x, z, -0.016, 0.175, 0.028, 0.17, stone);
      if (!detail) {
        volume(
          x,
          z,
          0.012,
          lot.hub ? 0.095 : 0.11,
          h,
          lot.hub ? 0.095 : 0.125,
          colour
        );
        continue;
      }
      if (lot.hub) {
        // A stepped crown and offset service spine distinguish the transit hubs.
        for (let level = 0; level < 4; level++) {
          const w = 0.118 - level * 0.017;
          volume(
            x + level * 0.005,
            z,
            0.012 + level * h * 0.25,
            w,
            h * 0.25,
            w,
            colour
          );
          volume(
            x + level * 0.005,
            z,
            0.012 + (level + 1) * h * 0.25,
            w + 0.004,
            0.004,
            w + 0.004,
            stone
          );
        }
        volume(x - 0.045, z - 0.025, 0.012, 0.025, h * 0.8, 0.046, shade);
        if (seed > 0.76)
          volume(x + 0.014, z, h + 0.016, 0.007, 0.087, 0.007, stone);
      } else {
        const wings = seed > 0.52 ? 3 : 2;
        for (let i = 0; i < wings; i++) {
          const dz = (i - (wings - 1) / 2) * 0.054;
          const rise = h * (1 - i * 0.2);
          volume(x, z + dz, 0.012, 0.122 - seed * 0.035, rise, 0.037, colour);
          volume(
            x,
            z + dz,
            0.012 + rise,
            0.125 - seed * 0.035,
            0.003,
            0.04,
            i === 0 ? garden : stone
          );
        }
      }
    }
    const roadLift = district.use === 'centre' ? DECK - 0.002 : 0.004;
    if (detail && district.use === 'centre') {
      // Avenue planting and wayfinding lights share the road elevation.
      for (const { x, z, col, side, lamp } of avenueFixtures) {
        if (lamp) {
          volume(x, z, DECK - 0.001, 0.00028, 0.009, 0.00028, 0x344957);
          volume(
            x - side * 0.00135,
            z,
            DECK + 0.008,
            0.003,
            0.00022,
            0.00038,
            0xc7f8ff
          );
        } else {
          const rise = 0.006 + 0.002 * Math.sin(71 * z + col);
          volume(x, z, DECK - 0.001, 0.00042, rise, 0.00042, 0x645543);
          avenue.push(
            avenuePlant(floor(x, z, DECK), rise, z * 83 + side * col)
          );
        }
      }
    }
    const start = district.centre - (rows * depth) / 2;
    for (let col = 0; col <= cols; col++) {
      const offset = bank + col * spacing;
      for (let row = 0; row < rows * 3; row++) {
        const z = start + (row * depth) / 3;
        road(
          floor(offset, z, roadLift),
          floor(offset, z + depth / 3, roadLift),
          col === 0 ? 0.024 : 0.014,
          col === 0 ? 0xafab96 : 0x727c81
        );
      }
    }
    for (let row = 0; row <= rows; row++)
      for (let col = 0; col < cols; col++) {
        const z = start + row * depth;
        road(
          floor(bank + col * spacing, z, roadLift),
          floor(bank + (col + 1) * spacing, z, roadLift),
          row === 5 ? 0.024 : 0.012,
          0x768189
        );
      }
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        const z = start + (row + 0.5) * depth;
        const offset = bank + (col + 0.5) * spacing;
        const seed =
          ((row * 31 + col * 53 + Math.abs(district.centre) * 7) % 17) / 16;
        for (
          let n = 0;
          detail &&
          !(district.use === 'centre' && col > 0 && row > 0 && row < 9) &&
          n < 7;
          n++
        ) {
          const tz = z + (n - 3) * 0.029;
          const tu = offset - 0.098 + 0.004 * Math.sin(n * 8 + row);
          pose.position.copy(
            floor(tu, tz, district.use === 'centre' ? DECK + 0.004 : 0.006)
          );
          pose.rotation.set(
            0,
            n * 2.3,
            (face * Math.PI) / 4 +
              (riverAcross(face, tz) + tu) / WORLD.seaRadius
          );
          pose.scale.set(0.004 + seed * 0.002, 0.007 + seed * 0.003, 0.005);
          pose.updateMatrix();
          trees.push(pose.matrix.clone());
        }
        // A transverse green corridor protects the view to the ridge; a market faces the water.
        if (row === 5 || (col === 0 && row % 3 === 0)) {
          volume(offset, z, -0.008, 0.15, 0.012, 0.16, garden);
          if (row === 5 && col === 1) {
            volume(offset, z, 0.004, 0.068, 0.008, 0.034, glass);
            volume(offset, z, 0.012, 0.085, 0.004, 0.045, stone);
          }
          continue;
        }
        const dense =
          district.use === 'centre' && col >= 2 && Math.abs(row - 5) <= 3;
        const warehouse = district.use === 'port' && col < 3;
        const base = 0.009 + seed * 0.006;
        if (warehouse) {
          volume(offset, z, 0, 0.135, base * 1.4, 0.135, stone);
          for (let bay = 0; bay < 3; bay++)
            volume(
              offset + bay * 0.036 - 0.036,
              z,
              base * 1.4,
              0.033,
              0.004,
              0.14,
              shade
            );
        } else if (dense) {
          const height = (1 - Math.abs(row - 5) * 0.13) * (0.11 + seed * 0.15);
          volume(offset, z, -0.012, 0.13, base + 0.012, 0.14, stone);
          const shape = (row + 2 * col) % 3;
          if (shape === 0) {
            for (let wing = 0; wing < 2; wing++) {
              const h = height * (1 - wing * 0.32);
              volume(
                offset + (wing - 0.5) * 0.055,
                z,
                base,
                0.039,
                h,
                0.073,
                glass
              );
              volume(
                offset + (wing - 0.5) * 0.055,
                z,
                base + h,
                0.042,
                0.004,
                0.076,
                stone
              );
            }
            volume(offset, z, base + height * 0.52, 0.056, 0.012, 0.025, shade);
          } else if (shape === 1) {
            for (let tier = 0; tier < 4; tier++) {
              const w = 0.103 - tier * 0.016;
              volume(
                offset + tier * 0.005,
                z,
                base + (tier * height) / 4,
                w,
                height / 4,
                0.092 - tier * 0.009,
                glass
              );
              volume(
                offset + tier * 0.005,
                z,
                base + ((tier + 1) * height) / 4,
                w + 0.005,
                0.003,
                0.097 - tier * 0.009,
                garden
              );
            }
          } else {
            volume(offset, z, base, 0.055, height, 0.082, glass);
            volume(offset + 0.031, z, base, 0.011, height * 1.09, 0.049, stone);
            volume(offset, z, base + height, 0.047, 0.016, 0.06, shade);
          }
        } else {
          // Two wings frame a courtyard; the upper floors step back from the river.
          const h = base * (district.use === 'headwaters' ? 1.25 : 2.1);
          volume(offset - 0.035, z, 0, 0.038, h, 0.125, stone);
          volume(
            offset + 0.019,
            z + 0.042,
            0,
            0.075,
            h * 0.76,
            0.04,
            seed > 0.5 ? 0xbba28a : 0xc3cabc
          );
          volume(offset - 0.035, z, h, 0.032, h * 0.38, 0.076, glass);
          volume(offset + 0.02, z - 0.015, 0, 0.059, 0.002, 0.054, garden);
        }
      }
  }
  const surface = new THREE.MeshStandardMaterial({
    roughness: 0.58,
    metalness: 0.13
  });
  // Resolve floors at street distance and fade the grid away at the scale of the whole hull.
  surface.onBeforeCompile = (s) => {
    s.vertexShader =
      'varying vec2 vFacade; varying float vWall,vBlock;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      vec3 metres=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz))*1000.;
      vBlock=fract(dot(instanceMatrix[3].xz,vec2(73.15,29.73)));
      vFacade=uv*vec2(abs(normal.z)>.5?metres.x:metres.z,metres.y)/vec2(3.,3.8);
      vWall=step(abs(normal.y),.1)*step(7.,metres.y);
    `
      );
    s.fragmentShader =
      'varying vec2 vFacade; varying float vWall,vBlock;\n' +
      s.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      vec2 px=fwidth(vFacade);
      vec2 edge=abs(fract(vFacade)-.5);
      vec2 pane=1.-smoothstep(vec2(.32)-px*.4,vec2(.45)+px*.4,edge);
      float detail=vWall*(1.-smoothstep(.3,1.6,max(px.x,px.y)));
      float viewHeight=(normalize(vViewPosition)*mat3(viewMatrix)).y;
      vec3 reflection=mix(vec3(.035,.081,.105),vec3(.39,.64,.78),smoothstep(-.42,.23,-viewHeight));
      // Stable room groups and floor bands break up the regular window grid.
      vec2 room=floor(vFacade/vec2(3.,1.));
      float blind=fract(dot(room,vec2(.733,.317))+vBlock);
      float band=smoothstep(.27,.40,edge.y);
      float fresnel=pow(1.-abs(dot(normalize(vViewPosition),normalize(vNormal))),3.);
      vec3 glazing=mix(diffuseColor.rgb*.32,reflection,.29+.22*vBlock+.28*fresnel);
      glazing*=.68+.34*blind;
      glazing=mix(glazing,vec3(.065,.097,.115),band*.65);
      glazing+=vec3(.13,.17,.18)*smoothstep(.74,.96,blind)*step(.61,fract(vFacade.y));
      diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.12,.16,.18),glazing,pane.x*pane.y),detail);
      float lit=step(.92,blind)*(1.-band);
      totalEmissiveRadiance+=detail*lit*pane.x*pane.y*vec3(.43,.25,.095);
    `
      );
  };
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(),
    surface,
    pieces.length
  );
  const colour = new THREE.Color();
  pieces.forEach((p, i) => {
    mesh.setMatrixAt(i, p.matrix);
    mesh.setColorAt(i, colour.setHex(p.colour));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  const canopy = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: 0x598168, roughness: 0.96 }),
    trees.length
  );
  trees.forEach((m, i) => canopy.setMatrixAt(i, m));
  canopy.castShadow = true;
  mesh.add(canopy);
  const grove = avenue.length ? avenueLayer(avenue) : null;
  if (grove) mesh.add(grove.proxy, grove.leaves);
  return {
    mesh,
    update: grove?.update,
    dispose() {
      grove?.dispose();
      for (const part of [mesh, canopy]) {
        part.dispose();
        part.material.dispose();
        part.geometry.dispose();
      }
    }
  };
}
