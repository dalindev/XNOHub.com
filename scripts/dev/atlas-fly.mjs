import { openPark, sleep } from './habitat-browser.mjs';
import assert from 'node:assert/strict';
import { Vector3, Quaternion } from 'three';

const b = await openPark({
  url: 'http://localhost:3000/space-city?view=city',
  ready: "!!document.querySelector('canvas[data-atlas]')"
});
const read = () =>
  b.evaluate("JSON.parse(document.querySelector('canvas').dataset.atlas)");
const select = async (id) => {
  await b.evaluate("document.querySelector('[data-view=" + id + "]').click()");
  await sleep(550);
};
const hold = async (code) => {
  await b.key(code, true);
  await sleep(850);
  await b.key(code, false);
  await sleep(450);
  return read();
};
const distance = (a, b) =>
  new Vector3().fromArray(b.eye).distanceTo(new Vector3().fromArray(a.eye));
try {
  await sleep(600);
  const city = await read();
  await select('fly');
  const initial = await read();
  console.log(city, initial);
  assert.ok(distance(city, initial) < 0.00001);
  assert.ok(
    new Quaternion()
      .fromArray(city.orientation)
      .angleTo(new Quaternion().fromArray(initial.orientation)) < 0.001
  );
  const up = await hold('KeyE');
  assert.ok(
    Math.hypot(...initial.eye.slice(0, 2)) - Math.hypot(...up.eye.slice(0, 2)) >
      2.5
  );
  const ahead = await hold('KeyW');
  assert.ok(distance(ahead, up) > 0.02);
  await b.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: 520,
    y: 380,
    deltaX: 0,
    deltaY: -120
  });
  await sleep(250);
  assert.ok(
    await b.evaluate(
      "document.querySelector('select[aria-label=飞行倍速]').value==='8000'"
    )
  );
  for (const [type, x, buttons] of [
    ['mousePressed', 480, 1],
    ['mouseMoved', 710, 1],
    ['mouseReleased', 710, 0]
  ]) {
    await b.send('Input.dispatchMouseEvent', {
      type,
      x,
      y: 380,
      buttons,
      button: 'left'
    });
  }
  await sleep(400);
  const turned = await read();
  assert.ok(
    new Quaternion()
      .fromArray(ahead.orientation)
      .angleTo(new Quaternion().fromArray(turned.orientation)) > 0.5
  );
  const upAxis = new Vector3(-turned.eye[0], -turned.eye[1], 0).normalize();
  const right = new Vector3(1, 0, 0).applyQuaternion(
    new Quaternion().fromArray(turned.orientation)
  );
  assert.ok(Math.abs(right.dot(upAxis)) < 1e-5, 'banked horizon');
  await b.screenshot('video/out/octagon/flight.png');
  await select('city');
  await sleep(2000);
  assert.ok(distance(await read(), city) < 0.0001);
  await select('train');
  await select('fly');
  const detached = await read();
  await sleep(600);
  assert.ok(distance(detached, await read()) < 0.00001);
  console.log(
    'Flight controls, camera handoff and return passed',
    b.logs.slice(-3)
  );
} finally {
  await b.close();
}
