// A headless browser on the space city's park (/dev/habitat on the running dev
// server), for the scripts that look at it or walk in it. One of a few slots
// locked in video/out, shared with habitat-shots.mjs, so several people or
// agents can use the park at once without swamping the GPU.
//
//   const park = await openPark({ width: 1280, height: 720 });
//   await park.evaluate('window.__xno.habitat.state()');
//   await park.screenshot('video/out/x.png');
//   await park.close();
import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const slotDir = (i) => resolve(`video/out/.habitat-shots.lock${i ? `.${i}` : ''}`);
/** The port a browser running in this profile listens on, from the file it writes there (0 if none). */
const portOf = (profile) => readFile(resolve(profile, 'DevToolsActivePort'), 'utf8').then((t) => Number(t.split('\n')[0]) || 0, () => 0);
/** Ask the browser on a port to close, through its own debugging socket. */
async function closeBrowser(port) {
  try {
    const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(v.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
    await sleep(1500);
    ws.close();
  } catch {}
}

/** Wait for a free slot (SHOTS_AT_ONCE of them, default 3) and take it. */
async function takeSlot() {
  const slots = Math.max(1, Number(process.env.SHOTS_AT_ONCE ?? 3));
  await mkdir(resolve('video/out'), { recursive: true });
  for (let waited = 0; ; waited += 500) {
    for (let i = 0; i < slots; i++) {
      try {
        await mkdir(slotDir(i));
        return { slot: i, slots };
      } catch {
        // Left behind by a run that died: older than five minutes.
        const age = Date.now() - (await stat(slotDir(i)).then((s) => s.mtimeMs, () => Date.now()));
        if (age > 300_000) await rm(slotDir(i), { recursive: true, force: true });
      }
    }
    if (waited > 900_000) throw new Error('no free slot for the park after fifteen minutes');
    await sleep(500);
  }
}

/**
 * Open the park in a headless browser and wait until it has drawn a few frames.
 * `url` defaults to the dev page at quality SHOT_Q (high); `beforeNavigate(send)`
 * runs once the page's debugging session is open and before it is loaded.
 * `freshProfile` starts the browser with an empty profile of its own (no cached
 * shaders or files: a first visit), removed again on close.
 */
export async function openPark({ width = 1280, height = 720, url, beforeNavigate, ready, freshProfile = false } = {}) {
  const { slot, slots } = await takeSlot();
  const lock = slotDir(slot);
  let chrome = null;
  let ws = null;
  const profile = resolve(freshProfile ? `video/out/.habitat-fresh-profile-${process.pid}` : `video/out/.habitat-shots-profile${slot ? `-${slot}` : ''}`);
  const close = async () => {
    try { ws?.close(); } catch {}
    // The whole tree, and gone before the slot is given up, so the next run in it starts clean.
    if (chrome && chrome.exitCode === null) {
      const gone = new Promise((r) => { chrome.once('exit', r); setTimeout(r, 8000); });
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' });
      else chrome.kill();
      await gone;
    }
    if (freshProfile) await rm(profile, { recursive: true, force: true }).catch(() => {});
    await rm(lock, { recursive: true, force: true });
  };
  try {
    // A profile per slot: two browsers cannot share one, and one left open there by a run that died is closed first.
    const stale = await portOf(profile);
    if (stale) await closeBrowser(stale);
    await rm(resolve(profile, 'DevToolsActivePort'), { force: true });
    const browser = process.env.CHROME_PATH ?? {
      darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      win32: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      linux: '/usr/bin/google-chrome'
    }[process.platform];
    const angle = { darwin: ['--use-angle=metal'], win32: ['--use-angle=d3d11'] }[process.platform] ?? [];
    chrome = spawn(browser, [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
      '--no-first-run', ...angle, `--window-size=${width},${height}`, 'about:blank'
    ], { stdio: 'ignore', env: { ...process.env, __COMPAT_LAYER: undefined } });

    let target;
    for (let i = 0; i < 200 && !target; i++) {
      await sleep(200);
      if (chrome.exitCode !== null) break;
      const port = await portOf(profile);
      if (!port) continue;
      try {
        target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
      } catch {}
    }
    if (!target) throw new Error(`the browser did not start${chrome.exitCode !== null ? ` (it quit with code ${chrome.exitCode})` : ''}`);
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const pending = new Map();
    const logs = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
        logs.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
      }
      if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
    };
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      // The page reloaded under it (the dev server rebuilt something): say so rather than hand back nothing.
      if (r.error) throw new Error(`the page went away: ${r.error.message}`);
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
      return r.result?.result?.value;
    };
    const screenshot = async (path) => {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      await mkdir(dirname(resolve(path)), { recursive: true });
      await writeFile(resolve(path), Buffer.from(shot.result.data, 'base64'));
    };
    /** A key held down or let go, as the page sees a real one (code as in KeyboardEvent.code). */
    const key = (code, down) => send('Input.dispatchKeyEvent', {
      type: down ? 'rawKeyDown' : 'keyUp',
      code,
      key: { ShiftLeft: 'Shift', Space: ' ' }[code] ?? code.replace(/^Key/, '').toLowerCase(),
      windowsVirtualKeyCode: { KeyW: 87, KeyA: 65, KeyS: 83, KeyD: 68, ShiftLeft: 16, Space: 32 }[code] ?? 0
    });
    /** How many other runs share the GPU right now. */
    const sharing = async () => {
      let n = 0;
      for (let i = 0; i < slots; i++) if (i !== slot) n += await stat(slotDir(i)).then(() => 1, () => 0);
      return n;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // For a script to be in the page from its first moment (Page.addScriptToEvaluateOnNewDocument), say.
    if (beforeNavigate) await beforeNavigate(send);
    await send('Page.navigate', { url: url ?? `http://localhost:3000/dev/habitat?q=${process.env.SHOT_Q ?? 'high'}` });
    await send('Page.bringToFront');

    /** Up when the park has drawn a few frames; again after the page reloads. */
    const waitUp = async () => {
      for (let i = 0; i < 480; i++) {
        await sleep(250);
        if (await evaluate(ready ?? '(window.__xno?.habitat?.state().frames ?? 0) > 5').catch(() => false)) return;
      }
      throw new Error('the park did not come up in two minutes');
    };
    await waitUp();
    return { evaluate, send, screenshot, key, sharing, waitUp, logs, close };
  } catch (e) {
    await close();
    throw e;
  }
}
