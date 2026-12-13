import { openPark, sleep } from './habitat-browser.mjs';
import { Quaternion, Vector3 } from 'three';
import assert from 'node:assert/strict';

const b = await openPark({
  url: 'http://localhost:3000/space-city?view=train',
  ready: "!!document.querySelector('canvas[data-atlas]')"
});
const state = () =>
  b.evaluate("JSON.parse(document.querySelector('canvas').dataset.atlas)");
// Compare the gaze in the rotating passenger frame, not against distant stars.
const gaze = ({ eye, orientation }) =>
  new Quaternion()
    .setFromAxisAngle(new Vector3(0, 0, 1), -Math.atan2(eye[0], -eye[1]))
    .multiply(new Quaternion().fromArray(orientation));
const shot = (n) => b.screenshot('video/out/octagon/' + n + '.png');
const select = async (id) => {
  await b.evaluate("document.querySelector('[data-view=" + id + "]').click()");
  await sleep(900);
};
async function drag(dx, dy) {
  const send = (type, x, y, buttons) =>
    b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons });
  await send('mousePressed', 640 - dx / 2, 360 - dy / 2, 1);
  await send('mouseMoved', 640 + dx / 2, 360 + dy / 2, 1);
  await send('mouseReleased', 640 + dx / 2, 360 + dy / 2, 0);
  await sleep(250);
}
try {
  await sleep(650);
  const start = await state();
  await shot('train-window');
  await drag(320, -65);
  const right = await state();
  const local = new Vector3(0, 0, -1)
    .applyQuaternion(new Quaternion().fromArray(right.orientation))
    .applyQuaternion(new Quaternion().fromArray(start.orientation).invert());
  assert.ok(local.x > 0.7 && local.y > 0.1);
  await shot('train-aisle');
  await sleep(1000);
  const held = await state();
  assert.ok(Math.abs(held.eye[0] - right.eye[0]) > 0.04);
  assert.ok(gaze(right).angleTo(gaze(held)) < 0.001);
  await drag(725, 65);
  await shot('train-rear');
  await drag(-1045, 0);
  const reset = await state();
  assert.ok(gaze(start).angleTo(gaze(reset)) < 0.01);
  const seat = () =>
    b.evaluate(
      "document.querySelector('canvas').dataset.passenger.split(',').map(Number)"
    );
  const hold = async (code, ms) => {
    await b.key(code, true);
    await sleep(ms);
    await b.key(code, false);
    await sleep(120);
  };
  await hold('Space', 40);
  await sleep(350);
  assert.ok((await seat())[1] > 3);
  await drag(320, 0);
  await hold('KeyD', 1000);
  assert.ok(Math.abs((await seat())[2]) < 0.45);
  await hold('KeyW', 2050);
  assert.ok((await seat())[0] > 3.4);
  await shot('train-standing');
  await hold('KeyD', 940);
  assert.ok((await seat())[2] > 1);
  await hold('Space', 40);
  await sleep(2100);
  assert.ok((await seat())[1] < 2.8 && (await seat())[2] > 1);
  await select('arrival');
  await shot('train-port');
  await select('green');
  await sleep(600);
  await shot('green-after-ride');
  assert.ok(await b.evaluate("!!document.querySelector('[data-motion]')"));
  console.log(
    'Moving car, look direction, full turn and exit passed',
    b.logs.slice(-3)
  );
  assert.ok(
    !b.logs.some((l) => /shader error|uncaught|exception|context lost/i.test(l))
  );
} finally {
  await b.close();
}
