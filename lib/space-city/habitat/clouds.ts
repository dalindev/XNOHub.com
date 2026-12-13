import * as THREE from 'three';
import { AIR, AIR_UNIFORMS } from './air';
import { CLOUDS_SHADOW_FRAGMENT, CLOUDS_VERTEX, DETAIL_M, SHAPE_M, cloudsFragment } from './clouds-glsl';
import { NOISE_SIZE, makeCloudNoise } from './clouds-noise';
import { DECK, MAP, makeCloudMap } from './clouds-plan';
import { ANCHOR_ANGLE, FLOOR_R, HALF_LENGTH_M, PARK_ANCHOR } from './frame';
import { PORTAL } from './shell';
import type { HabitatContext, HabitatFrame, HabitatModule } from './world';

// Fair-weather cumulus a kilometre above the three valleys, drawn as real
// volumes of cloud (see ./clouds-plan for where they are, ./clouds-glsl for
// how they are drawn), and their shadows on the land. From the park: their
// flat grey-blue bases overhead and their sunlit tops, a line of them down the
// valley thinning into the haze 18 km off, and, looking up past the axis, the
// clouds over the other two valleys 6 to 7 km away, seen from above, each
// with its shadow on the fields a couple of kilometres down the valley from it.
//
// They ride a wind of 4 m/s along the valley, and each grows, stands and
// melts away over twenty minutes or so; their billows turn over slowly.

/** How fast the billows and their small bubbles change, besides being carried by the wind (m/s, park frame). */
const TURN = { shape: [0.35, 0.22, -0.3], detail: [0.9, 0.55, -0.8] } as const;
/** Sunlight at the clouds comes through some 2.8 km less air than at the park: a little whiter (see ./light). */
const LESS_AIR_M = 2800;
/** What the valley floor sends back, on average: grass, fields and woods (as the far land's tone). */
const GROUND = new THREE.Color(0.125, 0.155, 0.075);
/**
 * How much of the land's light a cloud's shadow takes: the sun is nine
 * tenths of it, but the shaded ground still sees the sky and the cloud's own
 * bright base over it.
 */
const SHADOW_DEPTH = 0.68;
/** The shadows' sheet lies this far over the floor (m): above the fields and water, under the houses and trees. */
const SHEET_H = 0.5;

/** A cylinder of unit radius and length about +Z, its faces outward, open at both ends. */
function shellGeometry(around: number) {
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= around; i++) {
    const a = (i / around) * 2 * Math.PI;
    position.push(Math.cos(a), Math.sin(a), -0.5, Math.cos(a), Math.sin(a), 0.5);
  }
  for (let i = 0; i < around; i++) {
    const a = 2 * i;
    index.push(a, a + 2, a + 3, a, a + 3, a + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setIndex(index);
  return geo;
}

/**
 * The three land strips of a cylinder of unit radius and length about +Z,
 * their faces outward (so seen from inside with BackSide). `around` facets a
 * strip: 64 keep a sheet just over the floor within 0.13 m of the true curve.
 */
function landGeometry(around: number) {
  const position: number[] = [];
  const index: number[] = [];
  for (let k = 0; k < 3; k++) {
    // The park-frame angle round the axis of valley k's centre line (0 at the park, spinward positive).
    const centre = -ANCHOR_ANGLE + (k * 2 * Math.PI) / 3;
    const first = position.length / 3;
    for (let i = 0; i <= around; i++) {
      const theta = centre + (i / around - 0.5) * (Math.PI / 3);
      position.push(Math.sin(theta), -Math.cos(theta), -0.5, Math.sin(theta), -Math.cos(theta), 0.5);
    }
    for (let i = 0; i < around; i++) {
      const a = first + 2 * i;
      index.push(a, a + 2, a + 3, a, a + 3, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setIndex(index);
  return geo;
}

const wrap = (x: number, period: number) => ((x % period) + period) % period;

export function makeClouds(ctx: HabitatContext): HabitatModule {
  const started = performance.now();
  const group = new THREE.Group();
  group.name = 'habitat-clouds';

  const map = makeCloudMap();
  const mapTexture = new THREE.DataTexture(map.data, map.width, map.height, THREE.RGBAFormat, THREE.HalfFloatType);
  mapTexture.name = 'clouds-map';
  mapTexture.wrapS = THREE.ClampToEdgeWrapping;
  mapTexture.wrapT = THREE.RepeatWrapping;
  mapTexture.magFilter = THREE.LinearFilter;
  mapTexture.minFilter = THREE.LinearFilter;
  mapTexture.generateMipmaps = false;
  mapTexture.needsUpdate = true;

  const noise = makeCloudNoise();
  const noiseTexture = new THREE.Data3DTexture(noise, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  noiseTexture.name = 'clouds-noise';
  noiseTexture.format = THREE.RGFormat;
  noiseTexture.type = THREE.UnsignedByteType;
  noiseTexture.wrapS = THREE.RepeatWrapping;
  noiseTexture.wrapT = THREE.RepeatWrapping;
  noiseTexture.wrapR = THREE.RepeatWrapping;
  noiseTexture.magFilter = THREE.LinearFilter;
  noiseTexture.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTexture.generateMipmaps = true;
  noiseTexture.unpackAlignment = 1;
  noiseTexture.needsUpdate = true;

  const ray = AIR.rayleigh.value;
  const mie = AIR.mie.value;
  const sun = ctx.sunLight.clone();
  sun.r *= Math.exp((ray.x + mie) * LESS_AIR_M);
  sun.g *= Math.exp((ray.y + mie) * LESS_AIR_M);
  sun.b *= Math.exp((ray.z + mie) * LESS_AIR_M);
  // The valley floor in its sun and the sky, as radiance; a cloud's base sees it over the whole of the sky below.
  const floor = GROUND.clone().multiply(ctx.sunLight.clone().multiplyScalar(0.53).add(ctx.skyLight)).multiplyScalar(0.85 / Math.PI);

  const uniforms = {
    ...AIR_UNIFORMS,
    uCloudsMap: { value: mapTexture },
    uCloudsNoise: { value: noiseTexture },
    uCloudsDrift: { value: 0 },
    uCloudsTime: { value: 0 },
    uCloudsShape: { value: new THREE.Vector3() },
    uCloudsDetail: { value: new THREE.Vector3() },
    uCloudsSun: { value: sun },
    uCloudsSky: { value: ctx.skyLight.clone().multiplyScalar(0.55) },
    uCloudsGround: { value: floor },
    uCloudsPixel: { value: 0.0016 },
    uCloudsShadow: { value: SHADOW_DEPTH }
  };

  const geometry = shellGeometry(256);
  const length = 2 * DECK.end;
  const shells = ([['near', DECK.rBase, false], ['far', DECK.rTop, true]] as const).map(([name, radius, far]) => {
    const material = new THREE.ShaderMaterial({
      name: `habitat-clouds-${name}`,
      vertexShader: CLOUDS_VERTEX,
      fragmentShader: cloudsFragment(ctx.quality, far),
      uniforms,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      // The near shell is seen from outside, where lines of sight enter the deck; the far one from inside, where they
      // come out of the clear middle into the deck beyond the axis.
      side: far ? THREE.BackSide : THREE.FrontSide
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `clouds-${name}`;
    mesh.position.set(0, FLOOR_R, -PARK_ANCHOR.zM);
    mesh.scale.set(radius, radius, length);
    // Always in view somewhere; and drawn before anything else that lets light through (glass, water, mist), the far
    // deck first.
    mesh.frustumCulled = false;
    mesh.renderOrder = far ? -11 : -10;
    group.add(mesh);
    return mesh;
  });

  // The shadows, on a sheet over the three valley floors the whole length of the hull, drawn before the clouds.
  const sheetGeometry = landGeometry(64);
  const sheetMaterial = new THREE.ShaderMaterial({
    name: 'habitat-clouds-shadow',
    vertexShader: CLOUDS_VERTEX,
    fragmentShader: CLOUDS_SHADOW_FRAGMENT,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide
  });
  const sheet = new THREE.Mesh(sheetGeometry, sheetMaterial);
  sheet.name = 'clouds-shadow';
  sheet.position.set(0, FLOOR_R, -PARK_ANCHOR.zM);
  sheet.scale.set(FLOOR_R - SHEET_H, FLOOR_R - SHEET_H, 2 * HALF_LENGTH_M);
  sheet.frustumCulled = false;
  sheet.renderOrder = -12;
  group.add(sheet);

  const tan = { fov: -1, value: 0 };
  const ms = performance.now() - started;
  console.warn(`habitat clouds: made in ${ms.toFixed(0)} ms, ${map.clouds.length} clouds over ${(map.cover * 100).toFixed(1)} % of the land`);

  return {
    name: 'clouds',
    object: group,
    update(frame: HabitatFrame) {
      const t = frame.time;
      const drift = DECK.wind * t;
      uniforms.uCloudsDrift.value = wrap(drift, MAP.period);
      uniforms.uCloudsTime.value = t;
      const [a, b, c] = TURN.shape;
      uniforms.uCloudsShape.value.set(wrap(a * t, SHAPE_M), wrap(b * t, SHAPE_M), wrap(c * t - drift, SHAPE_M));
      const [d, e, f] = TURN.detail;
      uniforms.uCloudsDetail.value.set(wrap(d * t, DETAIL_M), wrap(e * t, DETAIL_M), wrap(f * t - drift, DETAIL_M));
      if (frame.camera.fov !== tan.fov) {
        tan.fov = frame.camera.fov;
        tan.value = 2 * Math.tan(THREE.MathUtils.degToRad(tan.fov) / 2);
      }
      uniforms.uCloudsPixel.value = tan.value / Math.max(1, PORTAL.film.value.y);
    },
    dispose() {
      for (const mesh of shells) (mesh.material as THREE.Material).dispose();
      geometry.dispose();
      sheetMaterial.dispose();
      sheetGeometry.dispose();
      mapTexture.dispose();
      noiseTexture.dispose();
    }
  };
}
