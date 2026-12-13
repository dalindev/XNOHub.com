import * as THREE from 'three';
import { toPark, upAt } from './frame';
import type { Quality } from './light';
import { PARK } from './park';
import { PORTAL } from './shell';

// The pond's mirror image. Still water shows the far bank upside down: the
// rock, the fall, the trees, whatever anyone builds there. The cylinder's own
// light (scene.environment) knows none of that, so once a frame in which the
// pond is in view the park is drawn a second time, smaller, from the eye's
// mirror image under the water, and the pond looks its reflections up in that
// picture (./water-pond).
//
// The pond follows the hull, so it is not quite flat (it curls up 27 cm at
// its ends); for the mirror it is taken as the plane that touches it in the
// middle, lifted a little to split the difference.

/** The picture's size as a fraction of the film's, by quality: none at low. */
const MIRROR_SCALE: Record<Quality, number> = { low: 0, medium: 0.4, high: 0.5 };
/** The picture takes in this much more than the eye's own view each way, so a ripple can look past the edge of the screen. */
const WIDEN = 1.14;
/**
 * The picture is drawn afresh at most this often (s), unless the eye has
 * moved or turned further than below since the last one. Drawing the park
 * again costs the CPU about 2 ms (the GPU 0.15 ms); between pictures the old
 * one still serves, since the pond looks each reflection up by where it is in
 * the park, not by where it was on the screen. At 24 a second the fall's
 * image in the water moves as smoothly as film.
 */
const MIN_INTERVAL_S = 1 / 24;
const MOVED_M = 0.25;
/** cos 2.5°: turned further than this, the old picture's edge would show. */
const TURNED_COS = 0.99905;
/** The mirror plane above the water's level at the pond's middle (m). */
const PLANE_LIFT_M = 0.06;
/** What is under the water is cut away this far below the plane (m), so the bank's foot leaves no crack. */
const CUT_BELOW_M = 0.1;

export function makeMirror(quality: Quality) {
  const scale = MIRROR_SCALE[quality];
  const up = upAt(PARK.pond.u);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(up, toPark(PARK.pond.u, PARK.pond.v, PARK.waterH + PLANE_LIFT_M));
  const cut = new THREE.Plane(up.clone(), plane.constant + CUT_BELOW_M);
  // A point's mirror image: x − 2 (n·x + d) n.
  const n = plane.normal;
  const d = plane.constant;
  const reflect = new THREE.Matrix4().set(
    1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, -2 * d * n.x,
    -2 * n.x * n.y, 1 - 2 * n.y * n.y, -2 * n.y * n.z, -2 * d * n.y,
    -2 * n.x * n.z, -2 * n.y * n.z, 1 - 2 * n.z * n.z, -2 * d * n.z,
    0, 0, 0, 1
  );
  // Mirroring turns a right hand into a left one; the camera's "up" is turned over to undo that, or every face would be drawn inside out.
  const flip = new THREE.Matrix4().makeScale(1, -1, 1);
  const half = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  const target =
    scale > 0
      ? new THREE.WebGLRenderTarget(4, 4, {
          type: THREE.HalfFloatType,
          // The same as the film, so every material's shader serves both and cut-out leaves are cut out here too.
          samples: 4,
          depthBuffer: true,
          stencilBuffer: false,
          generateMipmaps: true,
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter
        })
      : null;
  if (target) target.texture.name = 'pond-mirror';

  const camera = new THREE.PerspectiveCamera();
  camera.name = 'pond-mirror-eye';
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;

  const uniforms = {
    tWaterMirror: { value: target ? target.texture : null },
    uWaterMirrorMatrix: { value: new THREE.Matrix4() },
    uWaterMirrorPlane: { value: new THREE.Vector4(n.x, n.y, n.z, d) },
    uWaterMirrorEast: { value: new THREE.Vector3().crossVectors(up, new THREE.Vector3(0, 0, 1)).normalize() },
    uWaterMirrorLens: { value: new THREE.Vector2(0.003, 0) }
  };

  const size = new THREE.Vector2();
  const inView = new THREE.Plane();
  const corner = new THREE.Vector4();
  const eyeAt = new THREE.Vector3();
  const lastAt = new THREE.Vector3();
  const lastLook = new THREE.Vector3();
  const look = new THREE.Vector3();
  const lastProjection = new THREE.Matrix4();
  let lastTime = -Infinity;
  let busy = false;

  return {
    uniforms,
    /** True while the mirror's own picture is being drawn. */
    get busy() {
      return busy;
    },
    /**
     * Draw the picture for `eye`, with `hide` (the pond itself) out of it, if the last one is out of date at `time`
     * (s). Called from inside the park's own draw, just before the pond is drawn.
     */
    render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.PerspectiveCamera, hide: THREE.Object3D, time: number) {
      if (!target || busy) return;
      // Nothing to mirror from under the water.
      if (plane.distanceToPoint(eyeAt.setFromMatrixPosition(eye.matrixWorld)) < 0.05) {
        uniforms.uWaterMirrorLens.value.y = 0;
        lastTime = -Infinity;
        return;
      }
      const film = renderer.getRenderTarget();
      if (film) size.set(film.width, film.height);
      else renderer.getDrawingBufferSize(size);
      const w = Math.max(4, Math.round(size.x * scale));
      const h = Math.max(4, Math.round(size.y * scale));
      look.set(0, 0, -1).transformDirection(eye.matrixWorld);
      const fresh =
        time - lastTime < MIN_INTERVAL_S &&
        time >= lastTime &&
        eyeAt.distanceTo(lastAt) < MOVED_M &&
        look.dot(lastLook) > TURNED_COS &&
        eye.projectionMatrix.equals(lastProjection) &&
        target.width === w &&
        target.height === h;
      if (fresh) return;
      lastTime = time;
      lastAt.copy(eyeAt);
      lastLook.copy(look);
      lastProjection.copy(eye.projectionMatrix);
      if (target.width !== w || target.height !== h) target.setSize(w, h);

      camera.matrixWorld.copy(reflect).multiply(eye.matrixWorld).multiply(flip);
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      camera.near = eye.near;
      camera.far = eye.far;
      const reversed = eye.reversedDepth;
      (camera as unknown as { _reversedDepth: boolean })._reversedDepth = reversed;
      const p = camera.projectionMatrix.copy(eye.projectionMatrix);
      const e = p.elements;
      e[0] /= WIDEN;
      e[5] /= WIDEN;
      uniforms.uWaterMirrorMatrix.value.copy(half).multiply(p).multiply(camera.matrixWorldInverse);
      uniforms.uWaterMirrorLens.value.set(2 / (e[5] * h), 1);

      // The near side of what is drawn is tilted to lie in the water's plane (Lengyel's oblique frustum), so nothing
      // under the water gets between the mirrored eye and the park. q is the far corner of the view on the plane's side.
      inView.copy(cut).applyMatrix4(camera.matrixWorldInverse);
      const c = inView.normal;
      const cw = inView.constant;
      if (reversed) {
        // Depth runs 1 (near) to 0 (far): the third row becomes (fourth row − a·plane).
        corner.set((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, e[10] / e[14]);
        const a = 1 / (c.x * corner.x + c.y * corner.y + c.z * corner.z + cw * corner.w);
        e[2] = -a * c.x;
        e[6] = -a * c.y;
        e[10] = -1 - a * c.z;
        e[14] = -a * cw;
      } else {
        corner.set((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
        const a = 2 / (c.x * corner.x + c.y * corner.y + c.z * corner.z + cw * corner.w);
        e[2] = a * c.x;
        e[6] = a * c.y;
        e[10] = a * c.z + 1;
        e[14] = a * cw;
      }
      camera.projectionMatrixInverse.copy(p).invert();

      // The window panes look the view of space up by the film's own pixels, which are not this picture's: here they
      // show plain sky. And no Sun's disc: its glitter is the sunlight's own highlight.
      const space = PORTAL.space.value;
      const disc = PORTAL.sunDisc.value;
      PORTAL.space.value = null;
      PORTAL.sunDisc.value = 0;
      const xr = renderer.xr.enabled;
      const shadows = renderer.shadowMap.autoUpdate;
      const shown = hide.visible;
      busy = true;
      hide.visible = false;
      renderer.xr.enabled = false;
      // The shadows drawn for the eye serve its mirror image too.
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target);
      renderer.state.buffers.depth.setMask(true);
      if (!renderer.autoClear) renderer.clear();
      try {
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(film);
        renderer.xr.enabled = xr;
        renderer.shadowMap.autoUpdate = shadows;
        hide.visible = shown;
        PORTAL.space.value = space;
        PORTAL.sunDisc.value = disc;
        busy = false;
      }
    },
    dispose() {
      target?.dispose();
    }
  };
}

export type Mirror = ReturnType<typeof makeMirror>;
