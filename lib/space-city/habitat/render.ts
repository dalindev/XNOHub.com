import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { GlowPass, filmSamples } from '@/lib/film';
import { SUN_DIR } from './light';
import { PORTAL } from './shell';
import { TONEMAP_GLSL } from './tonemap';

// How a frame of the park is made. Two scenes at two scales are drawn from
// the same eye:
//
//   1. the main scene (Earth radii): the Earth, the Sun, the sky, into the
//      "space" picture, finished as the app shows it;
//   2. the park (metres) into the "film", in scene-linear light with room
//      above white. Its window panes look the space picture up (./shell).
//
// Then, on the film: soft shadow where things meet (ambient occlusion, from
// its depth), the glow of what is brighter than white, shafts of sunlight
// where near things stand in front of the bright air round the sun, and one
// last pass that exposes, tone maps, grades and puts it on the canvas.
//
// Where the browser cannot make the film (no float colour buffers that
// multisample), the park is drawn straight to the canvas with three's own
// tone mapping, and the windows are black.

export const FILM = {
  /** How the film is exposed: sunlit grass and stone sit in the middle of the range. */
  exposure: 0.62,
  bloom: { strength: 0.22, radius: 0.72, threshold: 1.6, knee: 0.9, maxHeight: 720 },
  /** Ambient occlusion: how far a thing shades its surroundings (m), and how strongly. */
  ao: { radius: 1.4, strength: 0.85 },
  /** Shafts of sunlight: how strong, and the size of their picture against the film's (they are soft). */
  shafts: { strength: 0, scale: 0.25 },
  /**
   * The eye getting used to the light: how much of the way it goes (0 not at all, 1 all the way) towards seeing the
   * picture's mean brightness as `key` (scene-linear), never by more than `range` stops either way, settling at
   * `rate` (1/s). Under the trees it opens up a little; looking into the glow round the sun it closes down.
   */
  adapt: { strength: 0, key: 0.3, range: 1, rate: 1.4 },
  /** The grade, in display colours: an S-curve, saturation, and darker corners. */
  contrast: 0.22,
  saturation: 1.06,
  vignette: 0.42
};

/** The eye's light meter's grid. */
const METER_W = 32;
const METER_H = 18;

const finishVertex = /* glsl */ `
  precision highp float;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  attribute vec3 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// How far off a pixel of the film is (m), from its depth: uDepth is (near, far, 1 for a reversed buffer).
const DISTANCE_GLSL = /* glsl */ `
  uniform sampler2D tDepth;
  uniform vec3 uDepth;
  float habDistance(vec2 uv) {
    float d = texture2D(tDepth, uv).r;
    return uDepth.z > 0.5
      ? uDepth.x * uDepth.y / (d * (uDepth.y - uDepth.x) + uDepth.x)
      : uDepth.x * uDepth.y / max(uDepth.y - d * (uDepth.y - uDepth.x), 1e-6);
  }
`;

// Shafts of sunlight, as the eye sees them in hazy air (after Mitchell, GPU Gems 3, ch. 13): first, what lights them,
// the bright air and hull far off round the sun, with everything near (trees, rock, the canopy) cut out of it ...
const shaftLightFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tFilm;
  uniform vec2 uSun;
  uniform float uAspect;
  uniform vec2 uTexel;
  varying vec2 vUv;
  ${DISTANCE_GLSL}
  vec3 tap(vec2 uv) {
    // What is near stands in the light; only what is a few hundred metres off and more lets it through.
    return texture2D(tFilm, uv).rgb * smoothstep(120.0, 900.0, habDistance(uv));
  }
  void main() {
    // Four taps: this picture is a quarter of the film's size, and must not flicker as the eye moves.
    vec3 c = 0.25 * (tap(vUv + uTexel * vec2(-0.5, -0.5)) + tap(vUv + uTexel * vec2(0.5, -0.5))
      + tap(vUv + uTexel * vec2(-0.5, 0.5)) + tap(vUv + uTexel * vec2(0.5, 0.5)));
    // Shafts come from the bright core of the glow round the sun, not from every bright thing on the screen.
    vec2 off = (vUv - uSun) * vec2(uAspect, 1.0);
    float glow = exp(-dot(off, off) * 9.0);
    float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor = vec4(min(c, vec3(8.0)) * glow * smoothstep(0.4, 1.4, y), 1.0);
  }
`;

// The eye's light meter: the film's brightness (as a log, so a bright patch does not swamp the rest) on a small
// grid, weighted to the middle of the view where the eye looks most ...
const meterFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tFilm;
  uniform vec2 uTexel;
  varying vec2 vUv;
  float level(vec2 uv) {
    return dot(texture2D(tFilm, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
  }
  void main() {
    float y = 0.25 * (level(vUv + uTexel * vec2(-0.25, -0.25)) + level(vUv + uTexel * vec2(0.25, -0.25))
      + level(vUv + uTexel * vec2(-0.25, 0.25)) + level(vUv + uTexel * vec2(0.25, 0.25)));
    vec2 off = vUv - 0.5;
    float w = exp(-dot(off, off) * 4.0);
    gl_FragColor = vec4(w * log2(clamp(y, 1e-4, 4000.0)), w, 0.0, 1.0);
  }
`;

// ... and its reading, moved on from the last one by this frame's share of the way.
const adaptFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tMeter;
  uniform sampler2D tBefore;
  uniform float uShare;
  varying vec2 vUv;
  void main() {
    vec2 sum = vec2(0.0);
    for (int y = 0; y < ${METER_H}; y++) {
      for (int x = 0; x < ${METER_W}; x++) {
        sum += texture2D(tMeter, (vec2(float(x), float(y)) + 0.5) / vec2(${METER_W}.0, ${METER_H}.0)).rg;
      }
    }
    float now = sum.x / max(sum.y, 1e-6);
    float before = texture2D(tBefore, vec2(0.5)).r;
    gl_FragColor = vec4(mix(before, now, uShare), 0.0, 0.0, 1.0);
  }
`;

// ... then that light smeared out along the lines from the sun, twice: a long reach, then a short one to smooth it.
// Each tap weighs less the nearer it is to the sun, so the shafts fade as they reach out from it.
const shaftSmearFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tLight;
  uniform vec2 uSun;
  uniform float uReach;
  uniform float uDecay;
  uniform float uJitter;
  varying vec2 vUv;
  void main() {
    vec2 step = (uSun - vUv) * uReach / 48.0;
    // The long reach starts each pixel's walk a little along, by a fixed pattern, so its taps do not show as bands;
    // the short one, without, smooths that pattern away.
    float jitter = uJitter * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec2 uv = vUv + step * jitter;
    vec3 sum = vec3(0.0);
    float weight = 1.0;
    for (int i = 0; i < 48; i++) {
      sum += texture2D(tLight, uv).rgb * weight;
      weight *= uDecay;
      uv += step;
    }
    gl_FragColor = vec4(sum / 48.0, 1.0);
  }
`;

const finishFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tFilm;
  uniform sampler2D tGlow;
  uniform sampler2D tAo;
  uniform sampler2D tShafts;
  uniform sampler2D tAdapted;
  uniform float uGlow;
  uniform float uAo;
  uniform float uShafts;
  // How the eye has got used to the light: strength, key, range (see FILM.adapt).
  uniform vec3 uAdapt;
  uniform float uExposure;
  uniform float uContrast;
  uniform float uSaturation;
  uniform float uVignette;
  varying vec2 vUv;
  ${DISTANCE_GLSL}
  ${TONEMAP_GLSL}
  void main() {
    vec3 c = clamp(texture2D(tFilm, vUv).rgb, 0.0, 4000.0);
    float dist = habDistance(vUv);
    // Things shade their surroundings only close by: far off, the depth is too coarse to tell and the shading too small to see.
    c *= mix(1.0, texture2D(tAo, vUv).r, uAo * (1.0 - smoothstep(70.0, 160.0, dist)));
    c += uGlow * texture2D(tGlow, vUv).rgb;
    c += uShafts * texture2D(tShafts, vUv).rgb;
    vec2 q = vUv - 0.5;
    c *= 1.0 - uVignette * dot(q, q);
    float used = uAdapt.x > 0.0 ? exp2(clamp(uAdapt.x * (log2(uAdapt.y) - texture2D(tAdapted, vec2(0.5)).r), -uAdapt.z, uAdapt.z)) : 1.0;
    c = habToSrgb(habAces(c * uExposure * used));
    c -= uContrast * c * (1.0 - c) * (1.0 - 2.0 * c);
    float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = clamp(y + uSaturation * (c - y), 0.0, 1.0);
    c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
    gl_FragColor = vec4(c, 1.0);
  }
`;

export interface FilmShot {
  /** The main scene and its camera, already standing at the park's eye; null for a black sky. */
  outerScene: THREE.Scene | null;
  outerCamera: THREE.Camera | null;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Seconds since the last shot, for the eye's adapting; none, or over a second, and it adapts at once. */
  dt?: number;
}


export function makeHabitatFilm(gl: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, scene: THREE.Scene) {
  const most = filmSamples(gl);
  const size = new THREE.Vector2();
  const buffer = new THREE.Vector2();
  const settings = {
    exposure: FILM.exposure,
    bloom: FILM.bloom.strength,
    ao: FILM.ao.strength,
    contrast: FILM.contrast,
    saturation: FILM.saturation,
    vignette: FILM.vignette,
    shafts: FILM.shafts.strength,
    adapt: FILM.adapt.strength,
    /** Film pixels per drawing-buffer pixel. */
    scale: 1,
    /** Draw the view out of the windows. */
    outer: true
  };

  if (most === 0) {
    console.warn('habitat: no float film here; drawing straight to the canvas');
    return {
      path: 'direct' as const,
      settings,
      size,
      render(shot: FilmShot) {
        PORTAL.space.value = null;
        PORTAL.film.value.copy(gl.getDrawingBufferSize(buffer));
        const prev = gl.toneMappingExposure;
        gl.toneMappingExposure = settings.exposure;
        gl.setRenderTarget(null);
        gl.render(shot.scene, shot.camera);
        gl.toneMappingExposure = prev;
      },
      dispose() {}
    };
  }

  // The picture of space: what the canvas would show (see the note on XR targets in components/camera-look).
  const space = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.SRGBColorSpace,
    samples: most,
    depthBuffer: true,
    stencilBuffer: false,
    resolveDepthBuffer: false,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType)
  });
  (space as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
  space.texture.name = 'habitat-space';

  // The film: linear light, and its depth kept for the ambient occlusion.
  const filmDepth = new THREE.DepthTexture(1, 1, THREE.FloatType);
  const film = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: most,
    depthBuffer: true,
    stencilBuffer: false,
    resolveDepthBuffer: true,
    depthTexture: filmDepth
  });
  film.texture.name = 'habitat-film';

  const bloom = new GlowPass(new THREE.Vector2(1, 1), FILM.bloom.strength, FILM.bloom.radius, FILM.bloom.threshold);
  (bloom.highPassUniforms as Record<string, THREE.IUniform>).smoothWidth.value = FILM.bloom.knee;

  const ao = new GTAOPass(scene, camera, 1, 1, { depthTexture: filmDepth });
  ao.output = GTAOPass.OUTPUT.Off;
  ao.updateGtaoMaterial({ radius: FILM.ao.radius, distanceExponent: 1.4, thickness: 1.6, distanceFallOff: 1, scale: 1.15, samples: 12 });
  ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });

  // The shafts' two small pictures, and the passes that make them.
  const shaftTarget = () =>
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false });
  const shaftLight = shaftTarget();
  const shaftSmear = shaftTarget();
  const sunOnScreen = new THREE.Vector2();
  const depth = { value: new THREE.Vector3(camera.near, camera.far, gl.capabilities.reversedDepthBuffer ? 1 : 0) };
  const sun = { value: sunOnScreen };
  const lightMaterial = new THREE.RawShaderMaterial({
    name: 'habitat-shaft-light',
    vertexShader: finishVertex,
    fragmentShader: shaftLightFragment,
    uniforms: { tFilm: { value: film.texture }, tDepth: { value: filmDepth }, uDepth: depth, uSun: sun, uAspect: { value: 1 }, uTexel: { value: new THREE.Vector2() } },
    depthTest: false,
    depthWrite: false
  });
  const smearMaterial = new THREE.RawShaderMaterial({
    name: 'habitat-shaft-smear',
    vertexShader: finishVertex,
    fragmentShader: shaftSmearFragment,
    uniforms: { tLight: { value: shaftLight.texture }, uSun: sun, uReach: { value: 1 }, uDecay: { value: 1 }, uJitter: { value: 1 } },
    depthTest: false,
    depthWrite: false
  });
  const shaftQuad = new FullScreenQuad(lightMaterial);
  const sunAt = new THREE.Vector3();
  const facing = new THREE.Vector3();

  /** Draw the shafts for `eye`; how strongly they show (0 when the sun is behind or far off the screen). */
  const drawShafts = (eye: THREE.PerspectiveCamera) => {
    eye.getWorldDirection(facing);
    if (facing.dot(SUN_DIR) <= 0.05) return 0;
    sunAt.copy(SUN_DIR).multiplyScalar(10_000).add(eye.position).project(eye);
    sunOnScreen.set(sunAt.x * 0.5 + 0.5, sunAt.y * 0.5 + 0.5);
    // Fade out as the sun leaves the screen: the lines from it then run in from outside the picture.
    const outside = Math.max(Math.abs(sunAt.x), Math.abs(sunAt.y)) - 1;
    const shown = 1 - THREE.MathUtils.smoothstep(outside, 0, 0.5);
    if (shown <= 0) return 0;
    lightMaterial.uniforms.uAspect.value = eye.aspect;
    lightMaterial.uniforms.uTexel.value.set(1 / size.x, 1 / size.y);
    shaftQuad.material = lightMaterial;
    gl.setRenderTarget(shaftLight);
    shaftQuad.render(gl);
    shaftQuad.material = smearMaterial;
    const m = smearMaterial.uniforms;
    m.tLight.value = shaftLight.texture;
    m.uReach.value = 0.85;
    m.uDecay.value = 0.985;
    m.uJitter.value = 1;
    gl.setRenderTarget(shaftSmear);
    shaftQuad.render(gl);
    m.tLight.value = shaftSmear.texture;
    m.uReach.value = 0.08;
    m.uDecay.value = 1;
    m.uJitter.value = 0;
    gl.setRenderTarget(shaftLight);
    shaftQuad.render(gl);
    return shown;
  };

  // The eye's light meter, and its reading kept from frame to frame in two one-pixel pictures, read and written in turn.
  const meter = new THREE.WebGLRenderTarget(METER_W, METER_H, { type: THREE.FloatType, depthBuffer: false, stencilBuffer: false });
  const reading = [0, 1].map(
    () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false, stencilBuffer: false })
  );
  const meterMaterial = new THREE.RawShaderMaterial({
    name: 'habitat-meter',
    vertexShader: finishVertex,
    fragmentShader: meterFragment,
    uniforms: { tFilm: { value: film.texture }, uTexel: { value: new THREE.Vector2(1 / METER_W, 1 / METER_H) } },
    depthTest: false,
    depthWrite: false
  });
  const adaptMaterial = new THREE.RawShaderMaterial({
    name: 'habitat-adapt',
    vertexShader: finishVertex,
    fragmentShader: adaptFragment,
    uniforms: { tMeter: { value: meter.texture }, tBefore: { value: reading[0].texture }, uShare: { value: 1 } },
    depthTest: false,
    depthWrite: false
  });
  let latest = 0;
  let metered = false;
  /** Read the light of this frame's film, and move the eye's reading on towards it. */
  const meterLight = (dt: number | undefined) => {
    shaftQuad.material = meterMaterial;
    gl.setRenderTarget(meter);
    shaftQuad.render(gl);
    const share = !metered || dt === undefined || dt > 1 ? 1 : 1 - Math.exp(-FILM.adapt.rate * Math.max(0, dt));
    adaptMaterial.uniforms.tBefore.value = reading[latest].texture;
    adaptMaterial.uniforms.uShare.value = share;
    latest = 1 - latest;
    shaftQuad.material = adaptMaterial;
    gl.setRenderTarget(reading[latest]);
    shaftQuad.render(gl);
    metered = true;
    return reading[latest].texture;
  };

  const finish = new THREE.RawShaderMaterial({
    name: 'habitat-finish',
    vertexShader: finishVertex,
    fragmentShader: finishFragment,
    uniforms: {
      tFilm: { value: film.texture },
      tGlow: { value: bloom.glow },
      tAo: { value: ao.gtaoMap },
      tShafts: { value: shaftLight.texture },
      tAdapted: { value: reading[0].texture },
      tDepth: { value: filmDepth },
      uDepth: depth,
      uGlow: { value: 1 },
      uAo: { value: 1 },
      uShafts: { value: 0 },
      uAdapt: { value: new THREE.Vector3(0, FILM.adapt.key, FILM.adapt.range) },
      uExposure: { value: 1 },
      uContrast: { value: 0 },
      uSaturation: { value: 1 },
      uVignette: { value: 0 }
    },
    depthTest: false,
    depthWrite: false
  });
  const quad = new FullScreenQuad(finish);

  const fit = () => {
    gl.getDrawingBufferSize(buffer);
    const w = Math.max(1, Math.round(buffer.x * settings.scale));
    const h = Math.max(1, Math.round(buffer.y * settings.scale));
    if (w === size.x && h === size.y) return;
    size.set(w, h);
    space.setSize(w, h);
    film.setSize(w, h);
    const k = Math.min(1, FILM.bloom.maxHeight / h);
    bloom.setSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    ao.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
    const sw = Math.max(1, Math.round(w * FILM.shafts.scale));
    const sh = Math.max(1, Math.round(h * FILM.shafts.scale));
    shaftLight.setSize(sw, sh);
    shaftSmear.setSize(sw, sh);
    PORTAL.film.value.set(w, h);
  };

  return {
    path: 'film' as const,
    settings,
    size,
    targets: { space, film },
    render(shot: FilmShot) {
      if (gl.getContext().isContextLost()) return;
      fit();
      const autoClear = gl.autoClear;
      gl.autoClear = true;
      if (settings.outer && shot.outerScene && shot.outerCamera) {
        gl.setRenderTarget(space);
        gl.render(shot.outerScene, shot.outerCamera);
        PORTAL.space.value = space.texture;
      } else {
        PORTAL.space.value = null;
      }
      gl.setRenderTarget(film);
      gl.render(shot.scene, shot.camera);
      if (settings.ao > 0) ao.render(gl, film, film, 0, false);
      if (settings.bloom > 0) {
        bloom.strength = settings.bloom;
        bloom.render(gl, null, film);
      }
      depth.value.set(shot.camera.near, shot.camera.far, gl.capabilities.reversedDepthBuffer ? 1 : 0);
      const u = finish.uniforms;
      u.uShafts.value = settings.shafts > 0 ? settings.shafts * drawShafts(shot.camera) : 0;
      if (settings.adapt > 0) u.tAdapted.value = meterLight(shot.dt);
      else metered = false;
      u.uAdapt.value.set(settings.adapt, FILM.adapt.key, FILM.adapt.range);
      u.uGlow.value = settings.bloom > 0 ? 1 : 0;
      u.uAo.value = settings.ao;
      u.uExposure.value = settings.exposure;
      u.uContrast.value = settings.contrast;
      u.uSaturation.value = settings.saturation;
      u.uVignette.value = settings.vignette;
      gl.setRenderTarget(null);
      quad.render(gl);
      gl.autoClear = autoClear;
    },
    dispose() {
      PORTAL.space.value = null;
      space.dispose();
      film.dispose();
      bloom.dispose();
      ao.dispose();
      shaftLight.dispose();
      shaftSmear.dispose();
      meter.dispose();
      reading.forEach((t) => t.dispose());
      meterMaterial.dispose();
      adaptMaterial.dispose();
      lightMaterial.dispose();
      smearMaterial.dispose();
      shaftQuad.dispose();
      finish.dispose();
      quad.dispose();
    }
  };
}

export type HabitatFilm = ReturnType<typeof makeHabitatFilm>;
