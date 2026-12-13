import * as THREE from 'three';
import { METRE } from '@/lib/chase-camera';
import {
  buildFilm,
  buildHub,
  buildHubLamps,
  buildHubMembers,
  buildHullLamps,
  buildHullSolid,
  buildPetalMembers,
  buildWindowFaces
} from './exterior-build';
import {
  BEAM_FRAGMENT,
  BEAM_VERTEX,
  EXT_SUN,
  FILM_FRAGMENT,
  FILM_VERTEX,
  LAMP_FRAGMENT,
  LAMP_VERTEX,
  STRUCTURE_FRAGMENT,
  STRUCTURE_VERTEX,
  WINDOW_FRAGMENT,
  WINDOW_VERTEX
} from './exterior-glsl';

// The space city from outside, at true size: a cylinder 8 km across and 24 km
// long, and three mirrors 70 km long opening from its +Z end towards the Sun,
// so that the whole is a flower some 70 km long and 48 km across, the Sun at
// its heart. Built in metres in the hull's own frame (see ./exterior-plan);
// the caller places `root` (at the city, turned to its axes, scaled to metres)
// and turns `rotatingHull` with the spin. The hub at the +Z end is despun: it
// does not turn with the hull, so ships can dock with it.
//
// Its side runs parallel to the sunlight, so the hull is lit by the Earth and
// by the mirrors' beams where they pass the windows; the sunward dome, all
// solar cells, is in full Sun and the far one in shade. Through the windows the
// valleys on the far side are seen under their own suns.

export interface SpaceCityExterior {
  root: THREE.Group;
  rotatingHull: THREE.Group;
  despunHub: THREE.Group;
  /**
   * Each frame, once `root` and `rotatingHull` are placed: the camera, the size of a pixel at the centre of the
   * view (radians), the way up from the Earth at the city, the way to the Sun (both unit, scene frame) and the
   * time in seconds (for the lamps).
   */
  update: (camera: THREE.Camera, pixelRad: number, up: THREE.Vector3, sun: THREE.Vector3, timeS: number) => void;
  dispose: () => void;
}

/** What the shaders need from one frame of reference: the eye and the Earth in its metres, and its turn into the scene. */
interface FrameUniforms {
  uExtCam: { value: THREE.Vector3 };
  uExtEarthKm: { value: THREE.Vector3 };
  uExtEarthDir: { value: THREE.Vector3 };
  uExtToWorld: { value: THREE.Matrix3 };
}

const frameUniforms = (): FrameUniforms => ({
  uExtCam: { value: new THREE.Vector3() },
  uExtEarthKm: { value: new THREE.Vector3() },
  uExtEarthDir: { value: new THREE.Vector3() },
  uExtToWorld: { value: new THREE.Matrix3() }
});

/** The Earth's day side lights the city with about a fifth of the Sun's strength: albedo 0.3 over the third of the sky it fills. */
const EARTHSHINE = EXT_SUN * 0.3 * 0.71;

const inverse = new THREE.Matrix4();
const turn = new THREE.Matrix3();

function placeFrame(u: FrameUniforms, matrixWorld: THREE.Matrix4, eye: THREE.Vector3) {
  inverse.copy(matrixWorld).invert();
  u.uExtCam.value.copy(eye).applyMatrix4(inverse);
  u.uExtEarthKm.value.set(0, 0, 0).applyMatrix4(inverse).multiplyScalar(0.001);
  u.uExtEarthDir.value.copy(u.uExtEarthKm.value).normalize();
  // The frame's own turn, without the scale from metres to Earth radii.
  u.uExtToWorld.value.copy(turn.setFromMatrix4(matrixWorld).multiplyScalar(1 / METRE));
}

export function buildSpaceCityExterior(): SpaceCityExterior {
  const root = new THREE.Group();
  root.name = 'space-city-exterior';
  const rotatingHull = new THREE.Group();
  rotatingHull.name = 'space-city-hull';
  const despunHub = new THREE.Group();
  despunHub.name = 'space-city-hub';
  root.add(rotatingHull, despunHub);

  const shared = {
    uExtSunWorld: { value: new THREE.Vector3(1, 0, 0) },
    uExtEarthLight: { value: new THREE.Vector3() },
    uExtPixel: { value: 0.0015 },
    uExtTime: { value: 0 }
  };
  const hullFrame = frameUniforms();
  const hubFrame = frameUniforms();
  const hullUniforms = { ...shared, ...hullFrame };
  const hubUniforms = { ...shared, ...hubFrame };
  const despun = { EXT_NO_PETALS: '' };

  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, name: string, parent: THREE.Group, order = 0) => {
    const m = new THREE.Mesh(geometry, material);
    m.name = name;
    m.renderOrder = order;
    // Instanced quads have no true bounds; the rest are always partly in view when the city is.
    m.frustumCulled = !(geometry instanceof THREE.InstancedBufferGeometry);
    geometries.push(geometry);
    if (!materials.includes(material)) materials.push(material);
    parent.add(m);
    return m;
  };
  const shader = (params: THREE.ShaderMaterialParameters) => new THREE.ShaderMaterial(params);

  const structure = shader({ uniforms: hullUniforms, vertexShader: STRUCTURE_VERTEX, fragmentShader: STRUCTURE_FRAGMENT });
  const hubStructure = shader({ uniforms: hubUniforms, defines: despun, vertexShader: STRUCTURE_VERTEX, fragmentShader: STRUCTURE_FRAGMENT });
  // Windows draw after the solid parts: where they look through to space, what is behind shows through.
  const windows = shader({
    uniforms: hullUniforms,
    vertexShader: WINDOW_VERTEX,
    fragmentShader: WINDOW_FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: true
  });
  const film = shader({ uniforms: hullUniforms, vertexShader: FILM_VERTEX, fragmentShader: FILM_FRAGMENT, side: THREE.DoubleSide });
  const beamParams = {
    vertexShader: BEAM_VERTEX,
    fragmentShader: BEAM_FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide
  };
  const beams = shader({ ...beamParams, uniforms: hullUniforms });
  const hubBeams = shader({ ...beamParams, uniforms: hubUniforms, defines: despun });
  const lampParams = {
    vertexShader: LAMP_VERTEX,
    fragmentShader: LAMP_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  };
  const lamps = shader({ ...lampParams, uniforms: hullUniforms });
  const hubLamps = shader({ ...lampParams, uniforms: hubUniforms, defines: despun });

  mesh(buildHullSolid(), structure, 'hull', rotatingHull);
  mesh(buildFilm(), film, 'mirrors', rotatingHull);
  mesh(buildWindowFaces(), windows, 'windows', rotatingHull, 1);
  mesh(buildPetalMembers(), beams, 'mirror-structure', rotatingHull, 2);
  mesh(buildHullLamps(), lamps, 'hull-lamps', rotatingHull, 3);
  const hub = buildHub();
  mesh(hub.geometry, hubStructure, 'hub', despunHub);
  mesh(buildHubMembers(), hubBeams, 'hub-structure', despunHub, 2);
  mesh(buildHubLamps(hub.ships), hubLamps, 'hub-lamps', despunHub, 3);

  const update = (camera: THREE.Camera, pixelRad: number, up: THREE.Vector3, sun: THREE.Vector3, timeS: number) => {
    root.updateMatrixWorld(true);
    placeFrame(hullFrame, rotatingHull.matrixWorld, camera.position);
    placeFrame(hubFrame, despunHub.matrixWorld, camera.position);
    shared.uExtSunWorld.value.copy(sun);
    // The share of the Earth's disc in daylight, seen from the city.
    const lit = THREE.MathUtils.clamp(0.5 + 0.5 * up.dot(sun), 0, 1);
    shared.uExtEarthLight.value.set(0.82, 0.9, 1).multiplyScalar(EARTHSHINE * lit);
    shared.uExtPixel.value = pixelRad;
    shared.uExtTime.value = timeS;
  };

  const dispose = () => {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  };

  return { root, rotatingHull, despunHub, update, dispose };
}
