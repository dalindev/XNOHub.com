import * as THREE from 'three';
import { HAB_NOISE_GLSL } from './glsl';
import { HAB, patchMaterial, type Patch } from './shading';

// One material for everything that grows (see ./plants-build for what its
// vertices carry). Wood is lit as any rough solid, its bark painted from
// noise wrapped round the limb. Leaves are cards cut out by the atlas's
// picture; they are lit as a crown is, not as flat cards are:
//
//   - by a normal that is mostly the crown's, so a tree shades as one mass;
//   - with sunlight wrapped a little past the edge of the lit side;
//   - with light coming through them, yellow-green, wherever the sun is on
//     the far side of the card from the eye; three's own shadow still falls
//     on that, so only the leaves the sun reaches glow;
//   - with a little sunlight handed on from leaf to leaf inside the crown,
//     which no shadow map knows of, so its shaded heart is green, not black;
//   - darker deep inside the crown, where less sky is seen.
//
// Everything sways in the park's wind (HAB.wind, HAB.time): the whole plant,
// each branch with a beat of its own, each spray of leaves fluttering. The
// same movement is in the depth material, so shadows move with their trees.

const VERTEX_PARS = /* glsl */ `
  attribute vec4 plantsWind;
  attribute vec4 plantsLook;
  uniform float uPlantsTime;
  uniform vec2 uPlantsWind;
  uniform vec3 uPlantsSun;
  varying vec2 vPlantsUv;
  varying vec4 vPlantsLook;
  // How far the wind moves a point (park frame, m). at: where the plant stands; w: its sway (see ./plants-build); p: the point itself.
  vec3 plantsSway(vec3 at, vec4 w, vec3 p) {
    float speed = length(uPlantsWind);
    vec2 dir = uPlantsWind / max(speed, 1e-3);
    float t = uPlantsTime;
    float along = dot(at.xz, dir);
    float across = dot(at.xz, vec2(-dir.y, dir.x));
    // Gusts: bands of faster air some 60 m apart, drifting down the wind and never quite straight.
    float gust = 0.55 + 0.45 * sin(along * 0.1 - t * 0.5 + 1.3 * sin(across * 0.045 + t * 0.11));
    float ph = w.w * 6.2831853 + along * 0.37 + across * 0.23;
    vec3 wind3 = vec3(dir.x, 0.0, dir.y);
    vec3 side3 = vec3(-dir.y, 0.0, dir.x);
    // The whole plant leans with the gust and rocks slowly.
    vec3 d = wind3 * (w.x * speed * (0.6 * gust + 0.3 * sin(t * 0.83 + ph * 0.31)));
    d += side3 * (w.x * speed * 0.22 * sin(t * 0.61 + ph * 0.47));
    // Each branch nods to its own beat.
    float nod = sin(t * 1.9 + ph) + 0.5 * sin(t * 3.1 + ph * 1.7);
    d += (wind3 * 0.7 + vec3(0.0, 0.45, 0.0)) * (w.y * speed * gust * nod);
    d += side3 * (w.y * speed * gust * 0.5 * sin(t * 2.4 + ph * 2.1));
    // Leaves flutter.
    vec3 flutter = vec3(sin(t * 7.3 + ph * 5.0 + p.y * 9.0), sin(t * 6.1 + ph * 3.7 + p.x * 9.0), sin(t * 8.7 + ph * 4.3 + p.z * 9.0));
    d += flutter * (w.z * speed * (0.4 + 0.6 * gust));
    return d;
  }
`;

const VERTEX_TRANSFORM = /* glsl */ `
  {
    #ifdef USE_BATCHING
      // A tree of the batch: its matrix is a turn and an even scale, so its transpose over the scale squared takes the sway into its own frame.
      mat3 plantsTurn = mat3(batchingMatrix);
      vec3 plantsMove = plantsSway(batchingMatrix[3].xyz, plantsWind, position);
      transformed += (plantsMove * plantsTurn) / dot(plantsTurn[0], plantsTurn[0]);
    #else
      transformed += plantsSway(position, plantsWind, position);
    #endif
  }
`;

const VERTEX_END = /* glsl */ `
  vPlantsUv = uv;
  vPlantsLook = plantsLook;
  #ifdef USE_BATCHING
    vHabWorld = (modelMatrix * batchingMatrix * vec4(transformed, 1.0)).xyz;
  #endif
`;

// After three has worked out where a point's shadow is looked up. A card of leaves is not shadowed by itself, nor by
// the sprays a hand's breadth round it: the shadow map is far too coarse to say which leaf of a spray shades which, and
// its guesses show as a dark speckle over every card the sun reaches at a slant. So a leaf's shadow is looked up 0.35 m
// nearer the sun (the same texel of the map, a little in front): only what stands further sunward than that shades it.
const SHADOW_LIFT = /* glsl */ `
  #if defined( USE_SHADOWMAP ) && NUM_SUN_LIGHT_SHADOWS > 0
    if (plantsLook.w > 0.5) vSunShadowWorldPosition.xyz += uPlantsSun * 0.35;
  #endif
`;

// The cut-out, shared by the picture and its shadow: a pixel is leaf where the atlas's cover is over a half. The atlas's
// smaller copies keep each picture's share of leaf (see ./plants-atlas), so the same cut serves at every distance.
const CUTOUT = /* glsl */ `
  uniform sampler2D uPlantsAtlas;
  varying vec2 vPlantsUv;
  varying vec4 vPlantsLook;
`;

const FRAGMENT_PARS = /* glsl */ `
  ${CUTOUT}
  uniform float uPlantsScatter;
  ${HAB_NOISE_GLSL}
  // Set for each pixel in main(), read by the lighting.
  float plantsLeaf;
  float plantsUvRate;
  float plantsGloss;
  vec3 plantsThrough;
  vec2 plantsSlope;
  // The card's own face, towards the eye (view space), whatever normal it is lit by.
  vec3 plantsFace;

  // Bark at a point on a limb, in metres round a cylinder (q.xy) and along it (q.z): colour, and in w how far the surface stands out (m).
  vec4 plantsBark(float kind, vec3 q, float along, float radius) {
    vec3 colour;
    float height = 0.0;
    if (kind < 0.5) {
      // Zelkova: smooth grey, flaking in rounded scales that show orange-brown under them.
      float grain = habFbm3(q * vec3(9.0, 9.0, 2.2));
      float scales = smoothstep(0.56, 0.62, habNoise3(q * vec3(7.0, 7.0, 3.4) + 3.7));
      colour = mix(vec3(0.15, 0.135, 0.12), vec3(0.27, 0.25, 0.225), grain);
      colour = mix(colour, vec3(0.3, 0.19, 0.11) * (0.7 + 0.6 * grain), scales * 0.85);
      height = grain * 0.004 - scales * 0.004;
    } else if (kind < 1.5) {
      // Birch: chalk-white paper with dark dashes across it; black and rough at the foot and where a branch was shed.
      float paper = habFbm3(q * vec3(5.0, 5.0, 14.0));
      float dashes = smoothstep(0.66, 0.74, habNoise3(vec3(q.xy * 6.0, q.z * 55.0)));
      float scars = smoothstep(0.7, 0.76, habNoise3(q * vec3(3.2, 3.2, 1.6) + 11.0));
      float rough = max(scars, 1.0 - smoothstep(0.25, 1.3, along + 0.5 * paper));
      colour = mix(vec3(0.62, 0.6, 0.55), vec3(0.8, 0.79, 0.74), paper);
      colour = mix(colour, vec3(0.09, 0.08, 0.07), dashes * 0.8);
      colour = mix(colour, vec3(0.06, 0.055, 0.05) * (0.6 + paper), rough);
      // Its twigs are dark red-brown, not white.
      colour = mix(vec3(0.1, 0.06, 0.05), colour, smoothstep(0.012, 0.035, radius));
      height = rough * (habNoise3(q * vec3(22.0, 22.0, 7.0)) - 0.5) * 0.012 - dashes * 0.0015;
    } else if (kind < 2.5) {
      // Cherry: dark and satin, ringed with paler dashes.
      float grain = habFbm3(q * vec3(6.0, 6.0, 9.0));
      float rings = smoothstep(0.62, 0.72, habNoise3(vec3(q.xy * 7.0, q.z * 70.0)));
      colour = mix(vec3(0.07, 0.048, 0.042), vec3(0.14, 0.095, 0.08), grain);
      colour = mix(colour, vec3(0.3, 0.21, 0.15), rings * 0.7);
      height = rings * 0.002 + grain * 0.002;
    } else if (kind < 3.5) {
      // Pine: thick red-grey plates with deep dark cracks between them.
      float cell = abs(habNoise3(q * vec3(11.0, 11.0, 3.6)) - 0.5) * 2.0;
      float cut = abs(habNoise3(q * vec3(5.0, 5.0, 9.0) + 5.0) - 0.5) * 2.0;
      float crack = 1.0 - smoothstep(0.0, 0.22, min(cell, cut * 1.6));
      float plate = habFbm3(q * vec3(14.0, 14.0, 6.0));
      colour = mix(vec3(0.2, 0.125, 0.09), vec3(0.34, 0.26, 0.21), plate);
      colour = mix(colour, vec3(0.035, 0.028, 0.024), crack);
      height = plate * 0.004 - crack * 0.014;
    } else if (kind < 4.5) {
      // The stems of shrubs.
      colour = vec3(0.16, 0.11, 0.08) * (0.7 + 0.6 * habNoise3(q * 30.0));
    } else if (kind < 5.5) {
      // The heart of a shrub, seen between its leaves: leaves in shade, not a hole.
      colour = vec3(0.035, 0.075, 0.025) * (0.6 + 0.8 * habNoise3(q * 12.0));
    } else if (kind < 6.5) {
      // Moss: velvet, yellow-green on its crowns.
      float nap = habFbm3(q * 38.0);
      colour = mix(vec3(0.04, 0.085, 0.018), vec3(0.13, 0.21, 0.04), nap);
      height = nap * 0.008;
    } else {
      // A clipped hedge's face (q in metres along and round it): leaves 3 cm long crowded edge to edge, the new growth
      // paler in drifts, dark hollows between. Where a leaf is under a pixel, the face is drawn as their average.
      vec2 cell = habCells(q.xy * 30.0);
      float drift = habFbm2(q.xy * 2.6);
      float leafy = smoothstep(0.78, 0.22, cell.x);
      vec3 leaf = mix(vec3(0.06, 0.13, 0.03), vec3(0.15, 0.25, 0.055), clamp(cell.y * 0.6 + drift * 0.55 - 0.1, 0.0, 1.0));
      vec3 hollow = vec3(0.02, 0.045, 0.014);
      float fine = 1.0 - smoothstep(0.2, 0.8, plantsUvRate * 30.0);
      colour = mix(mix(hollow, leaf, 0.8), mix(hollow, leaf, leafy), fine);
      height = (leafy * 0.007 + drift * 0.03) * fine;
    }
    return vec4(colour, height);
  }
`;

const FRAGMENT_ALBEDO = /* glsl */ `
  // The atlas is read for every pixel, wood too, so nothing is looked up inside a branch; likewise how fast the uv runs.
  vec4 plantsTex = texture2D(uPlantsAtlas, vPlantsUv);
  plantsUvRate = length(fwidth(vPlantsUv));
  // An edge one pixel wide at the cut, whatever the picture's size on screen: the film's four samples smooth it.
  float plantsAlpha = clamp((plantsTex.a - 0.5) / max(fwidth(plantsTex.a), 1e-3) + 0.5, 0.0, 1.0);
  plantsLeaf = step(0.5, vPlantsLook.w);
  plantsSlope = vec2(0.0);
  vec3 plantsColour = plantsTex.rgb;
  if (plantsLeaf > 0.5) {
    float hue = vPlantsLook.z;
    if (vPlantsLook.x < 0.5) {
      // Leaves: younger and yellower one way, older and darker the other.
      plantsColour *= mix(vec3(1.0), vec3(1.3, 1.13, 0.6), max(hue, 0.0) * 0.5) * (1.0 - 0.3 * max(-hue, 0.0));
      plantsThrough = plantsColour * vec3(1.15, 1.35, 0.5) * 1.2;
      plantsGloss = 0.4;
    } else if (vPlantsLook.x < 1.5) {
      // Petals: paler or pinker, and almost as bright from behind as in front; thin, so the light goes on through them.
      plantsColour *= 1.0 + 0.07 * hue;
      plantsThrough = plantsColour * vec3(1.0, 0.94, 0.97) * 1.35;
      plantsGloss = 0.0;
    } else {
      // Needles: dark, glossy, letting little through.
      plantsColour *= mix(vec3(1.0), vec3(1.2, 1.1, 0.7), max(hue, 0.0) * 0.5) * (1.0 - 0.25 * max(-hue, 0.0));
      plantsThrough = plantsColour * vec3(1.0, 1.15, 0.55) * 0.6;
      plantsGloss = 1.0;
    }
    float open = 0.5 + 0.5 * vPlantsLook.y;
    plantsColour *= open;
    plantsThrough *= open;
  } else {
    plantsAlpha = 1.0;
    float radius = vPlantsLook.z;
    float pace = 0.004;
    vec3 q;
    vec3 qBeside;
    vec3 qAbove;
    if (vPlantsLook.x > 6.5) {
      // A hedge's face: its uv is metres along and round it.
      q = vec3(vPlantsUv, 0.0);
      qBeside = q + vec3(pace, 0.0, 0.0);
      qAbove = q + vec3(0.0, pace, 0.0);
    } else {
      // A limb: once round it, and metres along.
      float ang = vPlantsUv.x * 6.2831853;
      float turned = ang + pace / max(radius, 0.02);
      q = vec3(cos(ang) * radius, sin(ang) * radius, vPlantsUv.y);
      qBeside = vec3(cos(turned) * radius, sin(turned) * radius, vPlantsUv.y);
      qAbove = q + vec3(0.0, 0.0, pace);
    }
    vec4 bark = plantsBark(vPlantsLook.x, q, vPlantsUv.y, radius);
    // The slope of the bark, from two more looks a few millimetres round and along.
    float beside = plantsBark(vPlantsLook.x, qBeside, vPlantsUv.y, radius).w;
    float above = plantsBark(vPlantsLook.x, qAbove, vPlantsUv.y + pace, radius).w;
    plantsSlope = vec2(beside - bark.w, above - bark.w) / pace;
    plantsColour = bark.rgb * (0.55 + 0.45 * vPlantsLook.y);
    plantsThrough = vec3(0.0);
    plantsGloss = 1.0;
  }
  if (plantsAlpha <= 0.0) discard;
  diffuseColor = vec4(plantsColour, plantsAlpha);
`;

const FRAGMENT_SURFACE = /* glsl */ `
  roughnessFactor = plantsLeaf > 0.5 ? (vPlantsLook.x > 1.5 ? 0.5 : 0.62) : 0.9;
`;

const FRAGMENT_NORMAL = /* glsl */ `
  {
    // How the limb's surface runs on screen, for tilting its normal by the bark's slope.
    vec3 px = dFdx(vViewPosition);
    vec3 py = dFdy(vViewPosition);
    vec2 ux = dFdx(vPlantsUv);
    vec2 uy = dFdy(vPlantsUv);
    plantsFace = normalize(cross(px, py));
    if (plantsLeaf > 0.5) {
      // A card is lit the same from both sides: by the crown's normal, not its own face.
      normal = normalize(vNormal);
    } else {
      vec3 pyPerp = cross(normal, py);
      vec3 pxPerp = cross(px, normal);
      vec3 across = pyPerp * ux.x + pxPerp * uy.x;
      vec3 along = pyPerp * ux.y + pxPerp * uy.y;
      float most = max(dot(across, across), dot(along, along));
      if (most > 0.0) {
        float k = inversesqrt(most);
        normal = normalize(normal - (across * plantsSlope.x + along * plantsSlope.y) * k * 0.9);
      }
    }
  }
`;

// In place of three's own direct lighting: the same for wood, a crown's for leaves.
const LIGHTING = /* glsl */ `
  void plantsDirect(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
    if (plantsLeaf < 0.5) {
      RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      return;
    }
    float nl = dot(geometryNormal, directLight.direction);
    // Is the sun on the far side of this card? Then what the eye sees is the light that comes through it.
    float behind = saturate(-dot(plantsFace, directLight.direction) * 1.6);
    // Sunlight reaches a little way round a crown, handed on from leaf to leaf.
    float lit = saturate((nl + 0.35) / 1.35) * (1.0 - 0.6 * behind);
    reflectedLight.directDiffuse += directLight.color * lit * BRDF_Lambert(material.diffuseContribution);
    reflectedLight.directSpecular += directLight.color * saturate(nl) * (1.0 - behind) * plantsGloss * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, material);
    reflectedLight.directDiffuse += directLight.color * (0.12 + 0.88 * behind) * RECIPROCAL_PI * plantsThrough;
  }
  #undef RE_Direct
  #define RE_Direct plantsDirect
`;

const FRAGMENT_EMISSIVE = /* glsl */ `
  #if NUM_SUN_LIGHTS > 0
    if (plantsLeaf > 0.5) {
      // Sunlight handed about inside the crown, most on its sunny side: the shadow map makes the heart of a crown black, which it never is.
      float plantsSunny = 0.5 + 0.5 * dot(normal, sunLights[0].direction);
      totalEmissiveRadiance += sunLights[0].color * plantsThrough * (RECIPROCAL_PI * uPlantsScatter * (0.25 + 0.75 * plantsSunny * plantsSunny));
    }
  #endif
`;

const DEPTH_ALBEDO = /* glsl */ `
  // Read outside the test, so the picture is never looked up inside a branch.
  float plantsShown = texture2D(uPlantsAtlas, vPlantsUv).a;
  if (vPlantsLook.w > 0.5 && plantsShown < 0.5) discard;
`;

type Stage = 'vertexShader' | 'fragmentShader';

/** Put code after more of three's chunks than ./shading knows, once patchMaterial has done its own: [stage, chunk, code]. */
export function patchAlso<M extends THREE.Material>(material: M, patch: Patch, extra: readonly (readonly [Stage, string, string])[]): M {
  patchMaterial(material, patch);
  const first = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    first.call(material, shader, renderer);
    for (const [stage, anchor, code] of extra) {
      const at = `#include <${anchor}>`;
      if (shader[stage].includes(at)) shader[stage] = shader[stage].replace(at, `${at}\n${code}`);
      else console.warn(`habitat plants: no <${anchor}> for ${patch.key}`);
    }
  };
  return material;
}

export interface PlantMaterials {
  /** For trees in a batch, and for plantings merged into one mesh. Each with the depth material that casts its shadow. */
  batched: THREE.MeshStandardMaterial;
  batchedDepth: THREE.MeshDepthMaterial;
  merged: THREE.MeshStandardMaterial;
  mergedDepth: THREE.MeshDepthMaterial;
  dispose(): void;
}

export function makePlantMaterials(atlas: THREE.Texture, sunDir: THREE.Vector3): PlantMaterials {
  const uniforms = {
    uPlantsAtlas: { value: atlas },
    /** How much of the sunlight on a crown is handed on to its shaded leaves. */
    uPlantsScatter: { value: 0.28 },
    uPlantsTime: HAB.time,
    uPlantsWind: HAB.wind,
    uPlantsSun: { value: sunDir }
  };
  const lit = () =>
    patchAlso(
      new THREE.MeshStandardMaterial({ name: 'habitat-plants', side: THREE.DoubleSide, alphaToCoverage: true, roughness: 0.7, metalness: 0 }),
      {
        key: 'plants',
        uniforms,
        vertexPars: VERTEX_PARS,
        vertexTransform: VERTEX_TRANSFORM,
        vertexEnd: VERTEX_END,
        fragmentPars: FRAGMENT_PARS,
        fragmentAlbedo: FRAGMENT_ALBEDO,
        fragmentSurface: FRAGMENT_SURFACE,
        fragmentNormal: FRAGMENT_NORMAL,
        fragmentEmissive: FRAGMENT_EMISSIVE
      },
      [
        ['fragmentShader', 'lights_physical_pars_fragment', LIGHTING],
        ['vertexShader', 'shadowmap_vertex', SHADOW_LIFT]
      ]
    );
  const depth = () =>
    patchMaterial(new THREE.MeshDepthMaterial({ name: 'habitat-plants-depth', side: THREE.DoubleSide }), {
      key: 'plants-depth',
      uniforms,
      vertexPars: VERTEX_PARS,
      vertexTransform: VERTEX_TRANSFORM,
      vertexEnd: VERTEX_END,
      fragmentPars: CUTOUT,
      fragmentAlbedo: DEPTH_ALBEDO,
      air: false
    });
  // Two of each: three keeps one program per material, and a batch's differs from a plain mesh's.
  const all = { batched: lit(), batchedDepth: depth(), merged: lit(), mergedDepth: depth() };
  return {
    ...all,
    dispose() {
      for (const m of Object.values(all)) m.dispose();
    }
  };
}
