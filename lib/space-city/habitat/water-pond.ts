import * as THREE from 'three';
import { AIR } from './air';
import { toPark, upAt } from './frame';
import { PARK, insideWater } from './park';
import { patchMaterial } from './shading';
import { WATER_NOISE_GLSL, WATER_POND_GLSL, WATER_UNIFORMS_GLSL } from './water-glsl';
import { WATER_MAP, waterMap } from './water-plan';

// The still water: the pond and the plunge pool, one sheet at the water's
// level. It is drawn twice over the ground that is already there:
//
//   1. "under": what the water takes out of the light coming up from the bed.
//      Each colour is multiplied by what survives the trip down and back up
//      (red goes within a metre, green last), so the shallows are clear, the
//      middle is deep green-blue, and whatever stands in the water is seen
//      through it. The same pass darkens a hand's width of wet bank.
//   2. "surface": what the water adds. The mirror image of the park (./water-mirror,
//      or the cylinder's own light where there is none), the sun's glitter,
//      the light scattered back out of the water's body, froth.
//
// Depth cannot be read while the park is drawn, so everything by the shore
// (the edge itself, the depth, the wet line) comes from the pond's map
// (./water-plan), not from what is behind the pixel.

/** The sheet is cut from squares this size (m); it reaches a few metres past the water's edge, where it is clear. */
const SHEET_STEP_M = 2;
const SHEET_MARGIN_M = 2.6;
/**
 * The sheet is drawn as if this much higher (m), by pulling it towards the
 * eye: ground that stands a centimetre or two proud of the plan just inside
 * the water's edge would otherwise cut the waterline into teeth.
 */
const LIFT_M = 0.035;

export interface PondUniforms {
  [name: string]: THREE.IUniform;
}

function sheetGeometry() {
  const { u0, v0, cell, nu, nv } = WATER_MAP;
  const S = SHEET_STEP_M;
  const cu = Math.floor((nu * cell) / S);
  const cv = Math.floor((nv * cell) / S);
  const position: number[] = [];
  const normal: number[] = [];
  const place: number[] = [];
  const index: number[] = [];
  const id = new Int32Array((cu + 1) * (cv + 1)).fill(-1);
  const near = new Uint8Array((cu + 1) * (cv + 1));
  for (let j = 0; j <= cv; j++) for (let i = 0; i <= cu; i++) near[j * (cu + 1) + i] = insideWater(u0 + i * S, v0 + j * S) > -SHEET_MARGIN_M ? 1 : 0;
  const p = new THREE.Vector3();
  const up = new THREE.Vector3();
  for (let j = 0; j < cv; j++) {
    for (let i = 0; i < cu; i++) {
      const a = j * (cu + 1) + i;
      if (!(near[a] || near[a + 1] || near[a + cu + 1] || near[a + cu + 2])) continue;
      const corner = [0, 0, 0, 0];
      for (let c = 0; c < 4; c++) {
        const k = a + (c & 1) + (c >> 1) * (cu + 1);
        if (id[k] < 0) {
          id[k] = position.length / 3;
          const u = u0 + (i + (c & 1)) * S;
          const v = v0 + (j + (c >> 1)) * S;
          toPark(u, v, PARK.waterH, p);
          upAt(u, up);
          position.push(p.x, p.y, p.z);
          normal.push(up.x, up.y, up.z);
          place.push(u, v);
        }
        corner[c] = id[k];
      }
      index.push(corner[0], corner[2], corner[1], corner[1], corner[2], corner[3]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute('aWaterPlace', new THREE.Float32BufferAttribute(place, 2));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

function mapTexture() {
  const map = waterMap();
  const half = new Uint16Array(map.data.length);
  for (let k = 0; k < half.length; k++) half[k] = THREE.DataUtils.toHalfFloat(map.data[k]);
  const tex = new THREE.DataTexture(half, map.nu, map.nv, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.name = 'pond-map';
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const VERTEX_PARS = /* glsl */ `
  attribute vec2 aWaterPlace;
  varying vec2 vWaterPlace;
  varying vec3 vWaterUp;
`;

const VERTEX_END = /* glsl */ `
  vWaterPlace = aWaterPlace;
  vWaterUp = normal;
  {
    // Pulled towards the eye along the line of sight: the same pixel, a few centimetres higher for the depth test.
    float waterAbove = dot(normalize(normalMatrix * normal), -mvPosition.xyz);
    float waterLift = clamp(${LIFT_M.toFixed(3)} / max(waterAbove, 0.3), 0.0, 0.1);
    gl_Position = projectionMatrix * vec4(mvPosition.xyz * (1.0 - waterLift), 1.0);
  }
`;

const FRAGMENT_PARS = /* glsl */ `
  ${WATER_UNIFORMS_GLSL}
  uniform sampler2D tWaterMap;
  uniform vec4 uWaterMapBox;
  varying vec2 vWaterPlace;
  varying vec3 vWaterUp;
  ${WATER_NOISE_GLSL}
  ${WATER_POND_GLSL}
`;

// Shared by both passes, at the top of main(): where on the pond this pixel is, how the surface lies there, how much of
// the bed's light gets out.
const POND_STATE = /* glsl */ `
  vec4 waterMapAt = texture2D(tWaterMap, (vWaterPlace - uWaterMapBox.xy) * uWaterMapBox.zw);
  float waterFoot = max(length(dFdx(vWaterPlace)), length(dFdy(vWaterPlace)));
  // The edge laps a centimetre or two up the bank and back, and is drawn a pixel soft.
  float waterLap = 0.022 * sin(uWaterTime * 1.1 + 6.0 * habNoise2(vWaterPlace * 0.21)) * (0.4 + 0.6 * waterMapAt.g);
  float waterEdge = waterMapAt.a + waterLap;
  float waterSoft = max(fwidth(waterMapAt.a), 0.006);
  float waterCover = smoothstep(-0.6 * waterSoft, 0.6 * waterSoft, waterEdge);
  vec2 waterSlope;
  float waterFine;
  waterRipples(vWaterPlace, waterMapAt.g, waterFoot, waterSlope, waterFine);
  waterRings(vWaterPlace, waterFoot, waterSlope, waterFine);
  // Ripples die out in the last hand's width of water, where it is a film on the bank.
  waterSlope *= smoothstep(0.0, 0.25, waterEdge);
  float waterFroth01 = waterFoam(vWaterPlace, waterEdge, waterMapAt.b) * waterCover;
  vec3 waterUp = normalize(vWaterUp);
  vec3 waterEast = normalize(cross(waterUp, vec3(0.0, 0.0, 1.0)));
  vec3 waterToEye = normalize(cameraPosition - vHabWorld);
  vec3 waterNormal = normalize(waterUp - waterEast * waterSlope.x - vec3(0.0, 0.0, 1.0) * waterSlope.y);
  float waterFacing = max(dot(waterUp, waterToEye), 0.0);
  // How much is mirrored (Fresnel, water's 2 % head on): ripples too fine to see keep even a grazing view from being a perfect mirror.
  float waterGraze = 1.0 - clamp(dot(waterNormal, waterToEye) + 0.6 * sqrt(waterFine), 0.0, 1.0);
  float waterMirrored = 0.02 + 0.98 * pow(waterGraze, 5.0);
  // The light's way through the water to the bed and back: down along the refracted sun, up along the refracted line of sight.
  float waterDeep = waterDepth(max(waterMapAt.r, 0.0));
  float waterPath = waterDeep * (1.0 / sqrt(1.0 - (1.0 - waterFacing * waterFacing) * 0.5625) + 1.3);
  vec3 waterClear = waterThrough(waterPath);
`;

const UNDER_ALBEDO = /* glsl */ `
  ${POND_STATE}
  // A wet bank is darker than a dry one: a hand's width above the waterline, fading out; not on rock, which the fall wets anyway.
  float waterBank = (1.0 - smoothstep(0.0, 0.3, -waterEdge)) * (1.0 - waterMapAt.b) * 0.38;
  if (waterCover + waterBank < 0.004) discard;
  vec3 waterKeeps = vec3(0.76, 0.75, 0.72) * waterClear * (1.0 - waterMirrored) * (1.0 - waterFroth01);
  diffuseColor = vec4(mix(mix(vec3(1.0), vec3(0.7, 0.67, 0.62), waterBank), waterKeeps, waterCover), 1.0);
`;

const SURFACE_PARS = /* glsl */ `
  uniform vec3 uAirRayleigh;
  uniform float uAirMie;
  uniform sampler2D tWaterMirror;
  uniform mat4 uWaterMirrorMatrix;
  // The plane the mirror image was made in: its unit normal (up) and offset, park frame.
  uniform vec4 uWaterMirrorPlane;
  // Along +u on that plane.
  uniform vec3 uWaterMirrorEast;
  // x: the angle one pixel of the picture spans (radians); y: 1 when there is a picture.
  uniform vec2 uWaterMirrorLens;
  // The park mirrored in the pond, for a surface tilted by \`slope\` with a mean square slope of \`fine\` too small to
  // see: rgb, and in a how much of it the picture holds. The picture is of a flat pond; ripples push the line of
  // sight about on it, and fine ripples smear it along the line of sight, the way lights stand as columns on water.
  vec4 waterMirrorAt(vec3 toEye, vec2 slope, float fine) {
    vec3 up = uWaterMirrorPlane.xyz;
    vec3 dir = -toEye;
    float fall = dot(up, dir);
    if (uWaterMirrorLens.y < 0.5 || fall > -1e-4) return vec4(0.0);
    vec3 at = cameraPosition - dir * ((dot(up, cameraPosition) + uWaterMirrorPlane.w) / fall);
    vec2 ahead = normalize(vec2(dot(dir, uWaterMirrorEast), dir.z) + 1e-5);
    float spread = sqrt(fine);
    float lod = log2(max(1.0, 0.9 * spread / uWaterMirrorLens.x));
    vec3 sum = vec3(0.0);
    float total = 0.0;
    float held = 0.0;
    for (int i = 0; i < 5; i++) {
      float g = (float(i) - 2.0) * 0.6;
      vec2 s = slope + ahead * (g * spread);
      vec3 n = normalize(up - uWaterMirrorEast * s.x - vec3(0.0, 0.0, 1.0) * s.y);
      vec3 r = reflect(dir, n);
      // Never down into the water: a ripple's far side is hidden by the next one.
      r += up * max(0.0, 0.02 - dot(r, up));
      vec4 clip = uWaterMirrorMatrix * vec4(at + r * 40.0, 1.0);
      vec2 uv = clip.xy / max(clip.w, 1e-4);
      float w = exp(-0.5 * g * g);
      vec2 inside = smoothstep(vec2(0.0), vec2(0.04), uv) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - uv);
      sum += textureLod(tWaterMirror, clamp(uv, 0.002, 0.998), lod).rgb * w;
      held += w * inside.x * inside.y * step(1e-3, clip.w);
      total += w;
    }
    return vec4(sum / total, held / total);
  }
`;

const SURFACE_ALBEDO = /* glsl */ `
  ${POND_STATE}
  if (waterCover < 0.004) discard;
  // The water's own colour: what its body scatters back, more where it is deep, milky where the fall has beaten air into it.
  vec2 waterAway;
  float waterFallR = waterFromFall(vWaterPlace, waterAway);
  float waterMurk = 1.0 - exp(-0.5 * waterPath);
  vec3 waterBody = (vec3(0.009, 0.04, 0.035) + vec3(0.05, 0.13, 0.125) * exp(-waterFallR / 3.2) * uWaterFall.w) * waterMurk;
  // Sunlight gathered into bright lines on the bed, where it is shallow enough to see them and the surface is ruffled.
  vec2 waterBedAt = vWaterPlace - normalize(vec2(dot(waterToEye, waterEast), waterToEye.z) + 1e-5) * waterDeep * 0.6;
  float waterLines = (waterCaustic(waterBedAt) - 1.0) * smoothstep(0.02, 0.2, waterDeep) * (1.0 - smoothstep(0.5, 1.1, waterDeep)) * (1.0 - smoothstep(0.02, 0.09, waterFoot));
  vec3 waterBedLight = vec3(0.13, 0.125, 0.11) * max(waterLines, -0.3) * waterClear * clamp(length(waterSlope) * 14.0 + 0.3, 0.0, 1.0);
  vec3 waterWhite = vec3(0.84, 0.87, 0.87) * (0.8 + 0.2 * habNoise2(vWaterPlace * 9.0 + uWaterTime * 0.3));
  diffuseColor.rgb = mix((waterBody + waterBedLight) * (1.0 - waterMirrored), waterWhite, waterFroth01);
`;

const SURFACE_SURFACE = /* glsl */ `
  // Ripples too fine to draw widen the sun's glitter instead: roughness from their mean square slope.
  roughnessFactor = mix(clamp(pow(7.6e-6 + 2.0 * waterFine, 0.25), 0.05, 1.0), 0.8, waterFroth01);
`;

const SURFACE_NORMAL = /* glsl */ `
  normal = normalize(mat3(viewMatrix) * waterNormal);
`;

const SURFACE_FINAL = /* glsl */ `
  {
    vec3 waterGlint = min(reflectedLight.directSpecular, vec3(36.0));
    vec3 waterSky = reflectedLight.indirectSpecular;
    vec4 waterSeen = waterMirrorAt(waterToEye, waterSlope, waterFine);
    waterSky = mix(waterSky, waterSeen.rgb * waterMirrored, waterSeen.a);
    vec3 waterLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + waterGlint + waterSky * (1.0 - waterFroth01);
    // Added to what is already there, so only the air's dimming applies: its own glow is in the picture already.
    gl_FragColor = vec4(waterLight * waterCover * exp(-(uAirRayleigh + uAirMie) * length(vHabView)), 1.0);
  }
`;

export function makePond(shared: PondUniforms, mirror: PondUniforms) {
  const group = new THREE.Group();
  group.name = 'pond';
  const geo = sheetGeometry();
  const map = mapTexture();
  const { u0, v0, cell, nu, nv } = WATER_MAP;
  const uniforms: PondUniforms = {
    ...shared,
    tWaterMap: { value: map },
    uWaterMapBox: { value: new THREE.Vector4(u0, v0, 1 / (nu * cell), 1 / (nv * cell)) }
  };

  // What the water takes away: the picture so far, times a colour.
  const underMat = patchMaterial(
    new THREE.MeshBasicMaterial({
      name: 'pond-under',
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor
    }),
    { key: 'pond-under', air: false, uniforms, vertexPars: VERTEX_PARS, vertexEnd: VERTEX_END, fragmentPars: FRAGMENT_PARS, fragmentAlbedo: UNDER_ALBEDO }
  );
  const under = new THREE.Mesh(geo, underMat);
  under.name = 'pond-under';
  under.renderOrder = -3;

  // What it adds.
  const surfaceMat = patchMaterial(
    new THREE.MeshPhysicalMaterial({
      name: 'pond-surface',
      color: 0xffffff,
      roughness: 0.06,
      metalness: 0,
      ior: 1.333,
      transparent: true,
      depthWrite: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor
    }),
    {
      key: 'pond-surface',
      air: false,
      uniforms: { ...uniforms, ...mirror, uAirRayleigh: AIR.rayleigh, uAirMie: AIR.mie },
      vertexPars: VERTEX_PARS,
      vertexEnd: VERTEX_END,
      fragmentPars: FRAGMENT_PARS + SURFACE_PARS,
      fragmentAlbedo: SURFACE_ALBEDO,
      fragmentSurface: SURFACE_SURFACE,
      fragmentNormal: SURFACE_NORMAL,
      fragmentFinal: SURFACE_FINAL
    }
  );
  const surface = new THREE.Mesh(geo, surfaceMat);
  surface.name = 'pond-surface';
  surface.renderOrder = -2;
  surface.receiveShadow = true;

  group.add(under, surface);
  return {
    object: group,
    under,
    surface,
    dispose() {
      geo.dispose();
      map.dispose();
      underMat.dispose();
      surfaceMat.dispose();
    }
  };
}

export type Pond = ReturnType<typeof makePond>;
