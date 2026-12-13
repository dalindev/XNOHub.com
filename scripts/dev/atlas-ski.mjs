import { openPark, sleep } from './habitat-browser.mjs';
import assert from 'node:assert/strict';
const b = await openPark({
  url: 'http://localhost:3000/space-city?view=ski',
  ready: "!!document.querySelector('canvas[data-skier]')"
});
const read = () =>
  b.evaluate("JSON.parse(document.querySelector('canvas').dataset.skier)");
try {
  await sleep(350);
  await b.screenshot('video/out/octagon/ski.png');
  await b.key('KeyW', true);
  await b.key('KeyD', true);
  await sleep(2100);
  await b.key('KeyD', false);
  await b.key('KeyW', false);
  const p = await read();
  console.log(p, b.logs.slice(-3));
  assert.ok(p[0] > 0 && p[1] > 0 && p[2] > 0);
  await b.key('KeyS', true);
  await sleep(2000);
  await b.key('KeyS', false);
  assert.equal((await read())[2], 0);
  await b.key('Space', true);
  await sleep(300);
  await b.key('Space', false);
  assert.deepEqual(await read(), [0, 0, 0]);
} finally {
  await b.close();
}
