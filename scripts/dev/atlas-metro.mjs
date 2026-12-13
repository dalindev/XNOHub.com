import { Vector3, Quaternion } from 'three';
import assert from 'node:assert/strict';
import { openPark, sleep } from './habitat-browser.mjs';
const b = await openPark({
  url: 'http://localhost:3000/space-city?view=train',
  ready: "!!document.querySelector('canvas[data-passenger]')"
});
const click = async (selector) => {
  await b.evaluate("document.querySelector('" + selector + "').click()");
  await sleep(450);
};
const shot = (n) => b.screenshot('video/out/octagon/' + n + '.png');
const region = async (n) =>
  b.evaluate(
    'document.querySelector(\'[data-region="' +
      n +
      "\"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))"
  );
const read = () => b.evaluate('document.body.innerText');
async function checkGravity() {
  const { eye, orientation } = await b.evaluate(
    "JSON.parse(document.querySelector('canvas').dataset.atlas)"
  );
  const right = new Vector3(1, 0, 0).applyQuaternion(
    new Quaternion().fromArray(orientation)
  );
  assert.ok(
    Math.abs(right.dot(new Vector3(-eye[0], -eye[1], 0).normalize())) < 1e-5,
    'local gravity alignment'
  );
}
try {
  await sleep(600);
  await b.key('KeyM', true);
  await b.key('KeyM', false);
  await sleep(500);
  await shot('metro-map');
  await click('dialog section button');
  await sleep(4200);
  await checkGravity();
  await shot('metro-ride');
  console.log(await read());
  await sleep(8700);
  assert.ok((await read()).includes('已到站'));
  assert.ok((await read()).includes('赤壁峡谷'));
  await shot('metro-platform');
  await click('[data-view=metro]');
  await region(2);
  await sleep(350);
  await click('dialog section button:last-of-type');
  await sleep(2500);
  await checkGravity();
  await shot('metro-air');
  await sleep(4300);
  assert.ok((await read()).includes('白冠雪岭'));
  await click('[data-view=fly]');
  await checkGravity();
  assert.equal(
    await b.evaluate(
      "document.querySelector('select[aria-label=飞行倍速]').value"
    ),
    '6000'
  );
  console.log(await read(), b.logs.slice(-3));
} finally {
  await b.close();
}
