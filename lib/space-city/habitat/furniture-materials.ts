import * as THREE from 'three';
import { HAB_NOISE_GLSL } from './glsl';
import { patchMaterial } from './shading';

// The five materials of what is built in the park: painted and bare metal,
// pale stone, warm timber, clear glass, and the printed face of a sign. Each
// is one of three's own materials (for its lighting, its shadows and the
// reflection of the cylinder), with the surface itself worked out in the
// shader from what every vertex carries (see Mesher in ./furniture-kit):
//   color     the piece's tint
//   uv        metres along the piece and across it
//   furnAux   x: which finish of the material, y: a random number for the piece
// Nothing here is a picture: joints, grain and brushing are drawn from the
// metres, so they are as sharp as the screen from any distance and fade to
// their average far away.

const VERTEX_PARS = /* glsl */ `
  attribute vec2 furnAux;
  varying vec2 vFurnAux;
  varying vec2 vFurnUv;
`;

const VERTEX_END = /* glsl */ `
  vFurnAux = furnAux;
  vFurnUv = uv;
`;

const FRAGMENT_PARS =
  /* glsl */ `
  varying vec2 vFurnAux;
  varying vec2 vFurnUv;
` +
  HAB_NOISE_GLSL +
  /* glsl */ `
  // A surface whose height (metres) varies from fragment to fragment: the normal it would have.
  vec3 furnBump(vec3 n, float height, float strength) {
    vec3 sx = dFdx(vHabView);
    vec3 sy = dFdy(vHabView);
    vec3 r1 = cross(sy, n);
    vec3 r2 = cross(n, sx);
    float det = dot(sx, r1);
    vec3 grad = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
    return normalize(abs(det) * n - strength * grad);
  }
  // How much of this fragment a joint covers: joints every 'size' metres along x, each 'halfWidth' either side
  // of its line. Far away, where a joint is thinner than a pixel, it fades and never flickers.
  float furnJoint(float x, float size, float halfWidth) {
    float d = abs(fract(x / size + 0.5) - 0.5) * size;
    float w = fwidth(x) * 0.75 + 1e-5;
    return (1.0 - smoothstep(halfWidth - w, halfWidth + w, d)) * clamp(halfWidth / w, 0.0, 1.0);
  }
  // 1 close to the eye, 0 beyond 'far' metres: for detail too fine to draw at a distance.
  float furnNear(float near, float far) {
    return 1.0 - smoothstep(near, far, length(vHabView));
  }
`;

// ── Metalwork ──────────────────────────────────────────────────────────────

/** Finishes of the metalwork: satin white paint on steel, brushed stainless steel, dark anodised aluminium, and the opal diffuser of a lamp. */
export const METAL = { white: 0, brushed: 1, dark: 2, opal: 3 } as const;

/** Tints (scene-linear) for the metalwork's finishes. */
export const METAL_TINT = {
  white: [0.8, 0.8, 0.78],
  brushed: [0.66, 0.67, 0.68],
  dark: [0.105, 0.1, 0.095],
  opal: [0.86, 0.86, 0.82]
} as const;

function metalMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 });
  material.name = 'furniture-metal';
  return patchMaterial(material, {
    key: 'furniture-metal',
    vertexPars: VERTEX_PARS,
    vertexEnd: VERTEX_END,
    fragmentPars:
      FRAGMENT_PARS +
      /* glsl */ `
      // The brushing of stainless steel: fine lines along the piece, as a height in metres.
      float furnBrush() {
        return habNoise2(vec2(vFurnUv.x * 5.0, vFurnUv.y * 260.0) + vFurnAux.y * 71.0);
      }
    `,
    fragmentAlbedo: /* glsl */ `
      {
        float furnKind = floor(vFurnAux.x + 0.5);
        vec3 furnAt = habUnrolled(vHabWorld);
        if (furnKind < 0.5) {
          // Paint is never quite even: a breath of mottling, and dust settled where the faces look up.
          diffuseColor.rgb *= 0.965 + 0.07 * habNoise3(furnAt * 2.3);
        } else if (furnKind < 1.5) {
          diffuseColor.rgb *= 0.93 + 0.14 * mix(0.5, furnBrush(), furnNear(3.0, 9.0));
        }
      }
    `,
    fragmentSurface: /* glsl */ `
      {
        float furnKind = floor(vFurnAux.x + 0.5);
        if (furnKind < 0.5) {
          metalnessFactor = 0.0;
          roughnessFactor = 0.46 + 0.1 * habNoise3(habUnrolled(vHabWorld) * 9.0);
        } else if (furnKind < 1.5) {
          metalnessFactor = 1.0;
          roughnessFactor = 0.3 + 0.16 * mix(0.5, furnBrush(), furnNear(3.0, 9.0));
        } else if (furnKind < 2.5) {
          metalnessFactor = 0.82;
          roughnessFactor = 0.44;
        } else {
          metalnessFactor = 0.0;
          roughnessFactor = 0.34;
        }
      }
    `
  });
}

// ── Stone ──────────────────────────────────────────────────────────────────

/**
 * Finishes of the stone: honed blocks; walling in courses 24 cm high; riven
 * slabs and treads; copings and kerbs in 1.5 m lengths; the soil in a
 * planter; and the clipped box growing in it (drawn with the stone, as one
 * more surface of the planter, so the promenade's shrubs cost no draw of
 * their own).
 */
export const STONE = { honed: 0, ashlar: 1, riven: 2, lengths: 3, soil: 4, leaves: 5 } as const;

/** Tints (scene-linear): the pale stone everything is built of, a greyer one for what is trodden on, and soil. */
export const STONE_TINT = {
  pale: [0.6, 0.575, 0.53],
  wall: [0.56, 0.535, 0.49],
  tread: [0.5, 0.485, 0.455],
  soil: [0.085, 0.062, 0.042]
} as const;

/** Box leaves in the sun (scene-linear): a deep, slightly blue green. */
export const LEAF_TINT = [0.075, 0.13, 0.045] as const;

function stoneMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  material.name = 'furniture-stone';
  // A slab laid flush with the ground it is set in (the bridge's ends, a tread on a level stretch) must win over
  // the ground and not flicker with it.
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -2;
  return patchMaterial(material, {
    key: 'furniture-stone',
    vertexPars: VERTEX_PARS,
    vertexEnd: VERTEX_END,
    fragmentPars:
      FRAGMENT_PARS +
      /* glsl */ `
      // x: how much of a joint is here, y: this stone's own random number, z: the surface's height (m).
      vec3 furnStone(float kind, vec3 at) {
        float joint = 0.0;
        float id = vFurnAux.y;
        if (kind > 0.5 && kind < 1.5) {
          // Courses 24 cm high, stones 72 cm long, each course half a stone on from the one below.
          float course = floor(vFurnUv.y / 0.24);
          float along = vFurnUv.x + course * 0.36 + habHash1(vec2(course, 3.0)) * 0.12;
          joint = max(furnJoint(vFurnUv.y, 0.24, 0.003), furnJoint(along, 0.72, 0.003));
          id = habHash1(vec2(floor(along / 0.72), course));
        } else if (kind > 2.5 && kind < 3.5) {
          joint = furnJoint(vFurnUv.x, 1.5, 0.0025);
          id = habHash1(vec2(floor(vFurnUv.x / 1.5 + 0.5), 9.0));
        }
        float near = furnNear(6.0, 26.0);
        float height = 0.0;
        if (kind > 1.5 && kind < 2.5) {
          // Riven stone: split along its bed, never flat.
          height = (habFbm3(at * 5.5 + id * 19.0) * 0.006 + habNoise3(at * 31.0) * 0.0012) * near;
        } else if (kind > 4.5) {
          // Clipped box: leaves 2 cm long, each tipped its own way, and the hollows between the clumps.
          height = (habNoise3(at * 46.0) * 0.006 + habNoise3(at * 13.0) * 0.008) * furnNear(4.0, 30.0);
        } else if (kind > 3.5) {
          height = habFbm3(at * 14.0) * 0.012 * near;
        } else {
          height = habNoise3(at * 46.0) * 0.00035 * near;
        }
        return vec3(joint, id, height - joint * 0.004 * near);
      }
    `,
    fragmentAlbedo: /* glsl */ `
      {
        float furnKind = floor(vFurnAux.x + 0.5);
        vec3 furnAt = habUnrolled(vHabWorld);
        vec3 furnS = furnStone(furnKind, furnAt);
        if (furnKind < 3.5) {
          // Each stone its own shade; within it soft clouds, then the speckle of its crystals, seen only close to.
          float furnCloud = habFbm3(furnAt * 1.3 + furnS.y * 23.0);
          float furnSpeck = habNoise3(furnAt * 190.0) * furnNear(2.5, 9.0);
          diffuseColor.rgb *= (0.9 + 0.2 * furnS.y) * (0.86 + 0.28 * furnCloud) * (1.0 - 0.12 * furnSpeck);
          // Warmer and cooler stones in the same wall.
          diffuseColor.rgb *= mix(vec3(1.03, 1.0, 0.95), vec3(0.97, 1.0, 1.04), habHash1(vec2(furnS.y * 91.0, 2.0)));
          diffuseColor.rgb *= 1.0 - 0.6 * furnS.x;
        } else if (furnKind > 4.5) {
          // Leaf by leaf lighter and darker, yellower where new growth catches the light, dark in the hollows.
          float furnLeaf = habNoise3(furnAt * 46.0);
          float furnClump = habNoise3(furnAt * 13.0);
          diffuseColor.rgb *= (0.55 + 0.75 * furnLeaf) * (0.6 + 0.6 * furnClump);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(1.25, 1.18, 0.7), smoothstep(0.62, 0.9, furnLeaf) * 0.6);
        } else {
          diffuseColor.rgb *= 0.7 + 0.6 * habFbm3(furnAt * 9.0);
        }
      }
    `,
    fragmentSurface: /* glsl */ `
      {
        float furnKind = floor(vFurnAux.x + 0.5);
        // Honed stone has a dull sheen; riven stone and soil have none; box leaves are waxy.
        roughnessFactor = furnKind < 0.5 ? 0.62 : furnKind < 1.5 ? 0.78 : furnKind > 2.5 && furnKind < 3.5 ? 0.66 : furnKind > 4.5 ? 0.58 : 0.9;
      }
    `,
    fragmentNormal: /* glsl */ `
      {
        float furnKind = floor(vFurnAux.x + 0.5);
        normal = furnBump(normal, furnStone(furnKind, habUnrolled(vHabWorld)).z, 1.0);
      }
    `
  });
}

// ── Timber ─────────────────────────────────────────────────────────────────

/** Tints (scene-linear) for the timber: oiled hardwood on seats and rails, a paler one overhead. */
export const TIMBER_TINT = {
  seat: [0.4, 0.235, 0.115],
  rail: [0.36, 0.21, 0.105],
  fin: [0.47, 0.31, 0.17]
} as const;

function timberMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
  material.name = 'furniture-timber';
  return patchMaterial(material, {
    key: 'furniture-timber',
    vertexPars: VERTEX_PARS,
    vertexEnd: VERTEX_END,
    fragmentPars:
      FRAGMENT_PARS +
      /* glsl */ `
      // x: the grain's figure (0 to 1, long streaks along the piece), y: its dark late-wood lines.
      vec2 furnGrain() {
        vec2 g = vec2(vFurnUv.x * 1.7, vFurnUv.y * 34.0) + vFurnAux.y * vec2(37.0, 91.0);
        float figure = habFbm2(g);
        // Growth rings cut through at a slant: bands that wander with the figure.
        float bands = fract(vFurnUv.y * 22.0 + figure * 5.0 + vFurnAux.y * 7.0);
        float w = fwidth(vFurnUv.y) * 22.0 + 1e-4;
        float line = smoothstep(0.5 - w, 0.5 + w, bands) * (1.0 - smoothstep(0.72 - w, 0.72 + w, bands)) * clamp(0.22 / w, 0.0, 1.0);
        return vec2(figure, line);
      }
    `,
    fragmentAlbedo: /* glsl */ `
      {
        vec2 furnG = furnGrain();
        // Board by board a different shade, as cut from different logs.
        float furnBoard = habHash1(vec2(vFurnAux.y * 173.0, 5.0));
        diffuseColor.rgb *= (0.8 + 0.4 * furnBoard) * (0.82 + 0.36 * furnG.x) * (1.0 - 0.26 * furnG.y);
        diffuseColor.rgb *= mix(vec3(1.06, 1.0, 0.9), vec3(0.95, 1.0, 1.08), furnBoard * 0.6 + furnG.x * 0.4);
      }
    `,
    fragmentSurface: /* glsl */ `
      {
        vec2 furnG = furnGrain();
        roughnessFactor = 0.5 + 0.2 * furnG.x + 0.12 * furnG.y;
      }
    `,
    fragmentNormal: /* glsl */ `
      {
        vec2 furnG = furnGrain();
        normal = furnBump(normal, (furnG.x * 0.0009 - furnG.y * 0.0005) * furnNear(2.0, 7.0), 1.0);
      }
    `
  });
}

// ── Glass ──────────────────────────────────────────────────────────────────

/** Finishes of the glass: a pane's face, and its polished edge. */
export const GLASS = { face: 0, edge: 1 } as const;

function glassMaterial() {
  // Clear toughened glass, 21.5 mm in a balustrade and 17.5 mm overhead. What is seen of it is what it reflects
  // (4% of the world behind the eye head on, all of it at a glance) and the little it holds back of what is
  // behind it; so it is drawn as its reflection alone, laid over the scene.
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.035, metalness: 0, transparent: true, depthWrite: false });
  material.name = 'furniture-glass';
  return patchMaterial(material, {
    key: 'furniture-glass',
    vertexPars: VERTEX_PARS,
    vertexEnd: VERTEX_END,
    fragmentPars: FRAGMENT_PARS,
    fragmentFinal: /* glsl */ `
      {
        float furnFacing = abs(dot(geometryNormal, geometryViewDir));
        float furnFresnel = 0.04 + 0.96 * pow(1.0 - furnFacing, 5.0);
        if (vFurnAux.x > 0.5) {
          // A polished edge: the light caught inside the pane comes out here, a pale green from all the glass it has
          // crossed, with what is behind still half seen through it.
          vec3 furnEdge = totalDiffuse * vec3(0.5, 0.78, 0.7) + totalSpecular * 1.6;
          gl_FragColor = vec4(furnEdge / 0.6, 0.6);
        } else {
          // Both faces of the pane reflect: almost twice one face's share. The glass keeps back a tenth of the light
          // through it, and dust on it scatters a little sunlight.
          float furnBack = 2.0 * furnFresnel / (1.0 + furnFresnel);
          float furnAlpha = clamp(0.1 + 0.9 * furnBack, 0.0, 1.0);
          vec3 furnSeen = totalSpecular * (2.0 / (1.0 + furnFresnel)) + totalDiffuse * 0.035;
          gl_FragColor = vec4(furnSeen / furnAlpha, furnAlpha);
        }
      }
    `
  });
}

// ── The sign's face ────────────────────────────────────────────────────────

function signMaterial(map: THREE.Texture | null) {
  // A print behind glass: its own colours, with the sheen of the glass over them.
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.16, metalness: 0 });
  material.name = 'furniture-sign';
  return patchMaterial(material, { key: 'furniture-sign' });
}

export interface FurnitureMaterials {
  metal: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  timber: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  sign: THREE.MeshStandardMaterial;
  dispose(): void;
}

export function makeFurnitureMaterials(signMap: THREE.Texture | null): FurnitureMaterials {
  const metal = metalMaterial();
  const stone = stoneMaterial();
  const timber = timberMaterial();
  const glass = glassMaterial();
  const sign = signMaterial(signMap);
  return {
    metal,
    stone,
    timber,
    glass,
    sign,
    dispose() {
      for (const m of [metal, stone, timber, glass, sign]) m.dispose();
    }
  };
}
