'use client';

import React, { useRef, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { useFrame } from '@react-three/fiber';
import { spaceWeather, auroraDrive, AURORA_W, AURORA_H } from '@/lib/space-weather';
import { settings } from '@/lib/settings';
import { world } from '@/lib/world';
import { KM } from '@/lib/geo';

// The aurora, where NOAA's OVATION model says it is right now. Brightness
// follows the forecast chance of visible aurora; the ovals sit over the real
// geomagnetic poles and only show on the night side.
//
// Drawn as a stack of thin shells from 92 to 320 km up, so from orbit it reads
// as standing 3D curtains of light that rise, curl, brighten and dissolve
// organically as solar-wind gusts sweep the magnetosphere.
//
// Unlike periodic wave rings, real auroral curtains are irregular, sinuous
// plasma filaments (modeled here with anisotropic domain-warped ridged noise)
// that twist into hooks and folds along the oval, surge upward in height
// during gusts, and shift colour with altitude and electron energy:
//   92–108 km  nitrogen (N2 / N2+) pink-magenta & electric blue lower rim
//  108–170 km  atomic oxygen 557.7 nm emerald green shifting to aqua-cyan
//  170–240 km  violet / purple transition & sunlit N2+ near the terminator
//  220–320 km  atomic oxygen 630.0 nm crimson-red crowns on tall surging rays

const SHELLS_KM = [92, 108, 128, 158, 200, 255, 320];
const CARRIER = 2; // the 128 km shell: carries combined light only when looking nearly straight down
const CAP_DEG = 58; // each polar cap reaches this far from its pole

// Smooth 3D value noise sampled from a repeatable 64^3 texture (fast per-pixel).
const NOISE_SIZE = 64;
const PIXEL_NOISE = /* glsl */ `
  uniform highp sampler3D uNoise;
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return textureLod(uNoise, (i + f + 0.5) / ${NOISE_SIZE}.0, 0.0).r;
  }
`;

// Arithmetic 3D noise for the low-vertex-count vertex shader.
const VERTEX_NOISE = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
                   mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
                   mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
`;

/** Repeatable 64^3 random noise volume shared across all aurora pixels. */
function noiseBlock() {
  const data = new Uint8Array(NOISE_SIZE ** 3);
  let a = 0x2f6e2b1;
  for (let i = 0; i < data.length; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    data[i] = ((t ^ (t >>> 14)) >>> 0) >>> 24;
  }
  const block = new THREE.Data3DTexture(data, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  block.format = THREE.RedFormat;
  block.type = THREE.UnsignedByteType;
  block.minFilter = block.magFilter = THREE.LinearFilter;
  block.wrapS = block.wrapT = block.wrapR = THREE.RepeatWrapping;
  block.unpackAlignment = 1;
  block.needsUpdate = true;
  return block;
}

// Wrap animation clock so shader floats stay well-conditioned over long sessions.
const CLOCK_WRAP = 64_000;

const vertex = /* glsl */ `
  uniform float uTime;
  uniform float uActivity;
  uniform float uGust;
  uniform vec3 uSunDir;
  attribute float aShell;
  varying vec3 vDir;
  varying float vShell;
  varying vec2 vMapUv;
  varying vec4 vBroad; // x: dynamic height wave, y: oval breathing, z: lively sector, w: patch breakup
  varying float vMidnight; // 0..1 anti-solar magnetotail injection bias
  ${VERTEX_NOISE}

  // Rotate around Earth's spin axis so patterns drift along the auroral oval.
  vec3 spin(vec3 v, float a) {
    float c = cos(a), s = sin(a);
    return vec3(c * v.x + s * v.z, v.y, c * v.z - s * v.x);
  }

  void main() {
    vec3 d = normalize(position);
    vShell = aShell;

    // Cull day-side vertices and non-carrier shells only when looking nearly straight down
    // (steep > 0.80), so 3D curtain height & parallax remain visible from oblique top-down angles.
    float steep = abs(dot(normalize(cameraPosition - position), d));
    bool carrier = abs(aShell - ${(CARRIER / (SHELLS_KM.length - 1)).toFixed(3)}) < 0.05;
    if ((steep > 0.80 && !carrier) || dot(d, uSunDir) > 0.1) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float t = uTime;
    // Magnetotail / midnight-sector alignment: strongest opposite the Sun.
    vec2 eqPos = vec2(d.x, d.z);
    vec2 eqAntiSun = vec2(-uSunDir.x, -uSunDir.z);
    float eqLen = length(eqPos) * length(eqAntiSun);
    float antiDot = eqLen > 1e-4 ? dot(eqPos, eqAntiSun) / eqLen : 0.0;
    vMidnight = smoothstep(-0.25, 0.85, antiDot);

    // Dynamic height surge: upper shells physically rise and fall with traveling
    // solar-wind waves so tall rays visibly stretch higher during gusts.
    float heightWave = noise(spin(d, -t * 0.04) * 4.5 + vec3(0.0, t * 0.08, 3.0));
    float heightBoost = smoothstep(0.2, 1.0, aShell) * (heightWave * 0.5 + uGust * 0.45 + uActivity * 0.25 + vMidnight * 0.2);
    vec3 displaced = position + d * (heightBoost * ${(45 * KM).toFixed(6)});
    vDir = displaced;

    // NOAA OVATION grid: 360x181, 1 deg/cell, centred on 180W and 90S.
    vMapUv = vec2(uv.x - 0.5 + 0.5 / ${AURORA_W}.0, (degrees(asin(clamp(d.y, -1.0, 1.0))) + 90.5) / ${AURORA_H}.0);
    vBroad = vec4(
      heightWave,
      0.88 + 0.12 * sin(t * 0.7 + noise(d * 3.0) * 6.28318530718),
      noise(spin(d, t * 0.025) * 2.8 + vec3(0.0, t * 0.015, 0.0)),
      noise(spin(d, -t * 0.018) * 5.5 + vec3(2.0, t * 0.045, 1.0))
    );
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

// Dev only: __xno.gust(1) holds a solar-wind gust on, __xno.gust(null) hands it back to chance.
let forcedGust: number | null = null;
if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined') {
  const w = window as unknown as { __xno?: Record<string, unknown> };
  w.__xno = { ...(w.__xno ?? {}), gust: (v: number | null) => (forcedGust = v) };
}

/** Smooth wandering value in [0, 1], changing roughly once per unit of x. */
function drift(x: number, seed: number) {
  const at = (i: number) => {
    const v = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const i = Math.floor(x), f = x - i;
  return THREE.MathUtils.lerp(at(i), at(i + 1), f * f * (3 - 2 * f));
}

const fragment = /* glsl */ `
  uniform sampler2D uMap; // NOAA OVATION chance of aurora, percent / 255
  uniform vec3 uSunDir;
  uniform float uTime;     // seconds, accelerated by solar-wind speed & gusts
  uniform float uActivity; // 0 calm .. 1 storm
  uniform float uGust;     // 0..1 live solar-wind gust envelope
  uniform float uOpacity;
  uniform vec4 uSurge;     // xy: westward surge (lon rad, strength), zw: eastward omega wave (lon rad, strength)
  uniform vec3 uHue;       // x: cyan/blue shift, y: crimson/violet shift, z: magenta lower-edge boost
  varying vec3 vDir;
  varying float vShell;
  varying vec2 vMapUv;
  varying vec4 vBroad;
  varying float vMidnight;
  ${PIXEL_NOISE}

  const float TAU = 6.28318530718;
  // Real atmospheric emission palette:
  const vec3 GREEN   = vec3(0.18, 0.96, 0.44); // atomic oxygen 557.7 nm (108–170 km)
  const vec3 CYAN    = vec3(0.10, 0.86, 0.84); // O 557.7 nm + N2+ 427.8 nm energetic blend
  const vec3 BLUE    = vec3(0.20, 0.46, 0.96); // nitrogen ions 427.8 nm (lower curtain)
  const vec3 MAGENTA = vec3(0.96, 0.22, 0.62); // molecular nitrogen N2 1st positive (92–108 km rim)
  const vec3 VIOLET  = vec3(0.56, 0.26, 0.96); // sunlit N2+ & upper-curtain energetic transition
  const vec3 CRIMSON = vec3(0.96, 0.14, 0.28); // atomic oxygen 630.0 nm (200–320 km tall rays)
  const vec3 CORAL   = vec3(0.96, 0.42, 0.20); // intense storm red + green overlap

  // Shared per-fragment state computed in main() and evaluated across altitude shells in lightAt().
  float ribbonCore, ribbonHalo, veilGlow, lively, tall, sunlit, surge, colorShift, curtainReach, rayShimmer;

  // Emission at normalized altitude s (0 = 92 km bottom fringe, 1 = 320 km top rays).
  vec3 lightAt(float s) {
    // Dynamic vertical curtain ceiling: quiet curtains stay compact; gusting curtains shoot tall.
    float heightMask = smoothstep(curtainReach + 0.18, curtainReach - 0.24, s);
    float top = smoothstep(0.45, 0.98, s);
    float mid = smoothstep(0.12, 0.42, s) * (1.0 - smoothstep(0.58, 0.92, s));

    // Energetic precipitating electrons reach below 100 km during active folds/gusts,
    // lighting a crisp pink-magenta & electric-blue rim along the lower edge of the filament.
    float lowerEdge = (1.0 - smoothstep(0.0, 0.22, s)) * clamp(0.16 + lively * 0.46 + surge * 0.38 + uHue.z * 0.28, 0.0, 0.92);

    // Lower green/magenta curtains are crisp glowing silk filaments; upper 630 nm red light
    // has a long radiative lifetime (~110 s) so it spreads into taller, softer feathered plumes.
    float filament = mix(ribbonCore, ribbonHalo, top * 0.85);
    float intensity = veilGlow * (1.0 - 0.45 * top) + filament * (1.0 + lowerEdge * 0.35);

    // Balanced altitude luminosity profile: sheer emerald core at 110–155 km, fading smoothly
    // upward while allowing tall crimson/violet rays to glow without overwhelming the core.
    float baseWeight = mix(0.65, 0.95, smoothstep(0.0, 0.2, s)) * mix(1.0, 0.28, smoothstep(0.22, 1.0, s));
    float upperBoost = mix(0.48, 1.8, tall);
    float weight = baseWeight * mix(1.0, upperBoost, top) * (1.0 + lowerEdge * 0.28) * heightMask;

    // Multi-color altitude & solar-wind energy gradient:
    // 1. Lower/mid curtain shifts smoothly between emerald green, aqua-cyan, and electric blue.
    float cyanMix = clamp(uHue.x * 0.46 + colorShift * 0.36 + surge * 0.22, 0.0, 0.72);
    vec3 lowCol = mix(GREEN, mix(CYAN, BLUE, 0.3 + 0.3 * surge), cyanMix * (0.35 + 0.65 * mid));

    // 2. Mid-to-upper transition passes through rich violet/purple into deep crimson-red crowns.
    vec3 upperCrown = mix(CRIMSON, CORAL, clamp(surge * 0.32 + uActivity * 0.22, 0.0, 0.5));
    vec3 violetBand = mix(VIOLET, upperCrown, smoothstep(0.58, 0.95, s));
    float upperColorMix = smoothstep(0.35, 0.88, s) * clamp(0.5 + 0.38 * tall + 0.32 * uHue.y + 0.2 * surge, 0.0, 1.0);
    vec3 col = mix(lowCol, violetBand, upperColorMix);

    // 3. Flashing magenta/pink nitrogen lower border along active folding edges.
    vec3 fringeCol = mix(MAGENTA, BLUE, 0.22 * (1.0 - colorShift));
    col = mix(col, fringeCol, lowerEdge * 0.78);

    // 4. Sunlit violet-blue tops near the day-night terminator.
    col = mix(col, VIOLET, top * sunlit * 0.65);

    // Subtle silky vertical ray shimmer in the main & upper curtain.
    float rayMod = mix(1.0, rayShimmer, 0.3 + 0.7 * smoothstep(0.1, 0.7, s));
    return col * weight * intensity * rayMod;
  }

  void main() {
    vec3 d = normalize(vDir);
    float t = uTime;

    // Keep separate 3D shells visible up to steep oblique angles (0.52..0.76) so looking down
    // still shows true 3D curtain parallax; merge into the carrier only when nearly straight down.
    float steep = abs(dot(normalize(cameraPosition - vDir), d));
    float merged = smoothstep(0.52, 0.76, steep);
    bool carrier = abs(vShell - ${(CARRIER / (SHELLS_KM.length - 1)).toFixed(3)}) < 0.05;
    if (merged >= 1.0 && !carrier) discard;

    float sunUp = dot(d, uSunDir);
    float night = 1.0 - smoothstep(-0.2, 0.04, sunUp);
    if (night <= 0.0) discard;

    float p = texture2D(uMap, vMapUv).r * 2.55; // 0..1 forecast probability
    if (p < 0.012) discard;
    float base = 1.0 - exp(-p * 2.2);
    sunlit = smoothstep(-0.32, -0.06, sunUp);

    // Organic dual traveling solar-wind substorm waves (westward surge + eastward omega wave),
    // broken up by spatial noise so they behave like real plasma fronts rather than hard pulses.
    float lon = atan(d.z, d.x);
    float jitter = (vBroad.w - 0.5) * 0.6;
    float awayW = abs(mod(lon - uSurge.x + jitter + 3.14159265, TAU) - 3.14159265);
    float awayE = abs(mod(lon - uSurge.z - jitter + 3.14159265, TAU) - 3.14159265);
    float frontW = uSurge.y * exp(-awayW * awayW / 0.48);
    float frontE = uSurge.w * exp(-awayE * awayE / 0.62);
    surge = clamp((frontW + frontE * 0.65) * (0.55 + 0.45 * vMidnight), 0.0, 1.0);

    // Lively stretches: energized by Kp/Bz activity, midnight magnetotail bias, and passing gusts.
    lively = smoothstep(0.36, 0.74, vBroad.z + (uActivity - 0.3) * 0.42 + vMidnight * 0.14 + uGust * 0.18);
    lively = clamp(max(lively, surge * 0.9), 0.0, 1.0);

    // Dynamic curtain height: surges tall in lively/gusting sectors, drops lower in quiet regions.
    tall = clamp(vBroad.x * 0.7 + lively * 0.42 + surge * 0.45 + uActivity * 0.32 - 0.14, 0.0, 1.0);
    curtainReach = clamp(0.4 + tall * 0.62, 0.36, 1.04);

    // Isotropic 3D coordinates (no d.y polar-circle stretching) so curtains form delicate,
    // organic plasma wisps and ribbons rather than concentric circular rings.
    float flowSpeed = 0.04 + 0.08 * lively + 0.08 * uGust;
    float w1 = noise(d * 3.8 + vec3(cos(t * 0.06) * 0.25, t * flowSpeed * 0.35, sin(t * 0.06) * 0.25)) - 0.5;
    float w2 = noise(d * 7.5 + vec3(w1 * 1.1 - t * flowSpeed * 0.45, t * flowSpeed * 0.3, -w1 * 1.0 + t * flowSpeed * 0.35)) - 0.5;

    // Primary organic plasma curtain at a refined, delicate orbital scale.
    vec3 warp1 = vec3(w1 * 1.35 + w2 * 0.55, w1 * 1.2 + w2 * 0.5, w2 * 1.0 - w1 * 0.8);
    float n1 = noise(d * 4.8 + warp1 + vec3(t * 0.025, 0.0, -t * 0.035));
    float r1 = clamp(1.0 - abs(n1 * 2.0 - 1.0), 0.0, 1.0);

    // Secondary finer wispy tendrils that drift softly in and out during gusts.
    vec3 warp2 = vec3(w2 * 1.5 - t * 0.045, w1 * 1.3 + t * 0.025, -w1 * 1.1 + t * 0.035);
    float n2 = noise(d * 8.2 + warp2 + vec3(3.1, 1.7, 5.4));
    float r2 = clamp(1.0 - abs(n2 * 2.0 - 1.0), 0.0, 1.0);

    // Break curtains organically along their length so they fade in & out like real plasma veils.
    float patchMask = smoothstep(0.16, 0.82, vBroad.w + 0.25 * lively + 0.2 * surge);
    float resolved = clamp(1.0 - length(fwidth(d)) * 24.0, 0.25, 1.0);
    float sharpness = mix(1.8, 2.8, resolved);

    ribbonCore = (pow(r1, sharpness) + pow(r2, sharpness + 0.6) * (0.24 + 0.46 * lively)) * patchMask;
    ribbonHalo = (pow(r1, 1.35) * 0.6 + pow(r2, 1.6) * 0.28 * (0.24 + 0.46 * lively)) * patchMask;

    // Spatial color-shift wave so different curtains & folds glow different hues simultaneously.
    colorShift = clamp(0.5 + w1 * 1.2 + w2 * 0.7 + 0.25 * sin(lon * 2.2 + t * 0.12), 0.0, 1.0);

    // Gentle silky vertical ray shimmer drifting slowly along the curtain.
    float shimmerNoise = noise(d * 18.0 + vec3(t * 0.22, -t * 0.1, -t * 0.18) + vec3(w1 * 0.45, 0.0, w2 * 0.45));
    rayShimmer = mix(1.0, 0.84 + 0.32 * shimmerNoise, (0.3 + 0.7 * lively) * resolved);

    // Subtle diffuse auroral veil beneath the filaments so dark Earth and city lights stay clear.
    veilGlow = (0.14 + 0.08 * lively) * (0.6 + 0.4 * r1);

    // Overall intensity modulated by midnight bias and gentle gust lift.
    float lit = base * night * uOpacity * (0.9 + 0.22 * vMidnight + lively * (0.32 + 0.48 * uActivity) + 0.48 * surge) * vBroad.y;

    vec3 light = lightAt(vShell) * (1.0 - merged);
    if (carrier && merged > 0.0) {
      vec3 all = vec3(0.0);
      for (int i = 0; i < ${SHELLS_KM.length}; i++) all += lightAt(float(i) / ${SHELLS_KM.length - 1}.0);
      light += all * merged;
    }

    // Hue-preserving soft-knee luminance ceiling applied to the actual RGB output:
    // keeps curtains sheer, luminous and richly saturated even during severe storms.
    vec3 outCol = light * lit;
    float peak = max(outCol.r, max(outCol.g, outCol.b));
    float cap = mix(0.20, 0.66, merged);
    float compressed = cap * (1.0 - exp(-peak / cap));
    outCol *= compressed / max(peak, 1e-4);
    gl_FragColor = vec4(outCol, 1.0);
  }
`;

function buildShells() {
  const parts: THREE.BufferGeometry[] = [];
  const cap = THREE.MathUtils.degToRad(CAP_DEG);
  SHELLS_KM.forEach((km, i) => {
    const r = 1 + km * KM;
    for (const thetaStart of [0, Math.PI - cap]) {
      const g = new THREE.SphereGeometry(r, 144, 28, 0, Math.PI * 2, thetaStart, cap);
      g.deleteAttribute('normal');
      g.setAttribute('aShell', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(i / (SHELLS_KM.length - 1)), 1));
      parts.push(g);
    }
  });
  return mergeGeometries(parts);
}

export const Aurora: React.FC = () => {
  const { mesh, material, texture, noise } = useMemo(() => {
    const noise = noiseBlock();
    const texture = new THREE.DataTexture(new Uint8Array(AURORA_W * AURORA_H), AURORA_W, AURORA_H, THREE.RedFormat, THREE.UnsignedByteType);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.needsUpdate = true;
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        uMap: { value: texture },
        uNoise: { value: noise },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uTime: { value: 0 },
        uActivity: { value: 0.25 },
        uGust: { value: 0 },
        uSurge: { value: new THREE.Vector4(0, 0, Math.PI, 0) },
        uHue: { value: new THREE.Vector3(0.25, 0.25, 0.25) },
        uOpacity: { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    const mesh = new THREE.Mesh(buildShells(), material);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    return { mesh, material, texture, noise };
  }, []);

  useEffect(() => {
    const apply = () => {
      const { aurora } = spaceWeather.get();
      if (!aurora) return;
      (texture.image.data as Uint8Array).set(aurora);
      texture.needsUpdate = true;
    };
    apply();
    return spaceWeather.subscribe(apply);
  }, [texture]);

  useEffect(
    () => () => {
      mesh.geometry.dispose();
      material.dispose();
      texture.dispose();
      noise.dispose();
    },
    [mesh, material, texture, noise]
  );

  const clock = useRef(Math.random() * 1000);
  // Schedule brief 1.5–2.5 s solar-wind gusts every ~30–45 s (first one ~10–18 s after load).
  const gustWindow = useRef({ start: -1, duration: 2.0 });

  useFrame((_, delta) => {
    const on = settings.get().aurora && spaceWeather.get().aurora !== null;
    const u = material.uniforms;
    u.uOpacity.value = THREE.MathUtils.damp(u.uOpacity.value, on ? 0.3 : 0, 3, delta);
    mesh.visible = u.uOpacity.value > 0.002;
    if (!mesh.visible) return;

    const drive = auroraDrive(spaceWeather.get());
    const dt = Math.min(delta, 0.1);
    clock.current += dt;
    const now = clock.current;

    // Calm most of the time; every ~30–45 s a brief 1.5–2.5 s solar-wind gust sweeps through.
    const gw = gustWindow.current;
    if (gw.start < 0) {
      gw.start = now + 10 + Math.random() * 8;
    } else if (now > gw.start + gw.duration) {
      gw.start = now + 30 + Math.random() * 15;
      gw.duration = 1.5 + Math.random() * 1.0;
    }
    const inGust = now >= gw.start && now <= gw.start + gw.duration;
    const pulse = inGust ? Math.pow(Math.sin(((now - gw.start) / gw.duration) * Math.PI), 0.85) : 0;
    const targetGust = forcedGust ?? pulse;
    u.uGust.value = THREE.MathUtils.damp(u.uGust.value, targetGust, 6, dt);

    // Serene slow drift most of the time, briefly accelerating during the 1.5–2.5 s gust.
    const gust = u.uGust.value;
    u.uTime.value = (u.uTime.value + dt * drive.pace * (0.22 + 2.0 * gust)) % CLOCK_WRAP;
    u.uActivity.value = THREE.MathUtils.damp(u.uActivity.value, Math.min(1, drive.activity + 0.45 * gust), 3, dt);

    // Dual counter-propagating organic substorm fronts around the oval:
    // Westward Traveling Surge + Eastward omega-band ripple.
    const s = u.uSurge.value as THREE.Vector4;
    const westLon = (s.x - dt * (0.02 + 0.35 * gust) * drive.pace + Math.PI * 2) % (Math.PI * 2);
    const eastLon = (s.z + dt * (0.012 + 0.2 * gust) * drive.pace) % (Math.PI * 2);
    const westAmp = Math.min(1, 0.12 + 0.85 * gust);
    const eastAmp = Math.min(1, 0.08 + 0.65 * gust);
    s.set(westLon, westAmp, eastLon, eastAmp);

    // Continuously evolving multi-color spectrum (cyan/blue, crimson/violet, magenta edge).
    u.uHue.value.set(
      THREE.MathUtils.smoothstep(drift(now / 19, 2) + 0.22 * drive.activity + 0.18 * gust, 0.28, 0.82),
      THREE.MathUtils.smoothstep(drift(now / 23, 3) + 0.28 * drive.activity + 0.22 * gust, 0.25, 0.8),
      THREE.MathUtils.smoothstep(drift(now / 15, 5) + 0.22 * drive.activity + 0.28 * gust, 0.28, 0.78)
    );
    u.uSunDir.value.copy(world.sunDirection);
  });

  return <primitive object={mesh} />;
};
