// Run against the existing dev server with node scripts/dev/atlas-walk.mjs.
import assert from 'node:assert/strict';
import { Vector3, Quaternion } from 'three';
import { openPark, sleep } from './habitat-browser.mjs';

const start = Date.now();
const b = await openPark({
  url: 'http://localhost:3000/space-city',
  ready: "!!document.querySelector('canvas[data-atlas]')"
});
const state = () =>
  b.evaluate("JSON.parse(document.querySelector('canvas').dataset.atlas)");
const select = (id) =>
  b.evaluate("document.querySelector('[data-view=" + id + "]').click()");
async function waitFor(condition) {
  for (let i = 0; i < 240; i++) {
    if (await condition()) return;
    await sleep(125);
  }
  throw Error('Timed out waiting for the atlas');
}
const frames = async () => {
  const spans = await b.evaluate('window.atlasSpans.splice(0)');
  spans.sort((a, b) => a - b);
  return {
    count: spans.length,
    median: spans[Math.floor(spans.length / 2)],
    p95: spans[Math.floor(spans.length * 0.95)],
    max: spans.at(-1)
  };
};
try {
  const home = await state();
  console.log('Ready in ms', Date.now() - start, home);
  assert.equal(home.tiles, 0);
  await b.evaluate(
    'window.atlasSpans=[];requestAnimationFrame(function measure(t){if(window.lastAtlas)window.atlasSpans.push(t-window.lastAtlas);window.lastAtlas=t;requestAnimationFrame(measure)})'
  );
  await select('walk');
  await waitFor(() => b.evaluate("!!document.querySelector('[data-motion]')"));
  await sleep(500);
  const landed = await state();
  console.log('Landing', landed, 'Frame intervals (ms)', await frames());
  assert.ok(landed.tiles > 0 && landed.detailed === 1);
  await b.screenshot('video/out/octagon/street-landing.png');
  // Express the new viewing ray in the original camera frame so local
  // gravity and the slope of the street cannot skew the axis checks.
  const initial = new Quaternion().fromArray(landed.orientation).invert();
  async function mouse(type, x, y, buttons) {
    await b.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      buttons,
      button: 'left'
    });
  }
  await mouse('mousePressed', 640, 360, 1);
  for (const [x, y, dx, dy] of [
    [745, 360, 1, 0],
    [535, 360, -1, 0],
    [640, 255, 0, 1],
    [640, 465, 0, -1],
    [640, 360, 0, 0]
  ]) {
    await mouse('mouseMoved', x, y, 1);
    await waitFor(async () => {
      const ray = new Vector3(0, 0, -1)
        .applyQuaternion(
          new Quaternion().fromArray((await state()).orientation)
        )
        .applyQuaternion(initial);
      const matches = (component, sign) =>
        sign ? component * sign > 0.25 : Math.abs(component) < 0.02;
      return matches(ray.x, dx) && matches(ray.y, dy);
    });
  }
  await mouse('mouseReleased', 640, 360, 0);
  console.log('Mouse look passed on both axes');
  await b.key('KeyW', true);
  await b.key('ShiftLeft', true);
  await sleep(2200);
  await b.key('KeyW', false);
  await b.key('ShiftLeft', false);
  await sleep(300);
  const moved = await state();
  assert.ok(landed.eye[2] - moved.eye[2] > 0.006, 'forward motion');
  await b.key('Space', true);
  await b.key('Space', false);
  await sleep(520);
  const radius = (s) => Math.hypot(...s.eye.slice(0, 2));
  const peak = await state();
  await sleep(1050);
  const down = await state();
  assert.ok(radius(moved) - radius(peak) > 0.00055, 'jump');
  assert.ok(Math.abs(radius(moved) - radius(down)) < 0.00002, 'landing');
  console.log(
    'Walked metres',
    (landed.eye[2] - moved.eye[2]) * 1000,
    'Jump sample metres',
    (radius(moved) - radius(peak)) * 1000,
    await frames()
  );
  await select('basin');
  await waitFor(
    async () => Math.abs((await state()).eye[2] - home.eye[2]) < 0.00001
  );
  const back = await state();
  console.log('Return', back, await frames());
  assert.equal(back.tiles, 0);
  assert.equal(back.detailed, home.detailed);
  assert.ok(back.geometries <= home.geometries, 'near geometry retained');
  assert.ok(
    !b.logs.some((l) =>
      /shader error|uncaught|exception|context lost/i.test(l)
    ),
    b.logs.join('\n')
  );
} finally {
  await b.close();
}
