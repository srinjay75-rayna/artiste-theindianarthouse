import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../lib/motion-lifecycle.js', import.meta.url), 'utf8');
const { startMotionLoop } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('motion survives suspension, dropped frames and context loss without duplicate loops', () => {
  const names = ['window', 'document', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const originals = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const window = new EventTarget(), document = new EventTarget(), canvas = new EventTarget();
  const frames = new Map(), timers = new Map();
  let now = 0, id = 0, draws = 0, recoveries = 0, delta;
  document.hidden = false;
  window.setInterval = callback => { timers.set(++id, callback); return id; };
  window.clearInterval = key => timers.delete(key);
  const mocks = { window, document, performance: { now: () => now },
    requestAnimationFrame: callback => { frames.set(++id, callback); return id; },
    cancelAnimationFrame: key => frames.delete(key),
  };
  names.forEach(name => Object.defineProperty(globalThis, name, { configurable: true, value: mocks[name] }));
  const step = ms => {
    now += ms;
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(callback => callback(now));
  };
  let stop;
  try {
    stop = startMotionLoop({ canvas, draw: (_now, dt) => { draws++; delta = dt; }, recover: () => recoveries++ });
    step(16);
    assert.equal(draws, 1);
    document.hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    step(3600000);
    assert.equal(draws, 1, 'No work while backgrounded for an hour');
    document.hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('focus'));
    assert.equal(frames.size, 1, 'Repeated resume signals create only one loop');
    step(16);
    assert.equal(delta, 0, 'No hour-long jump on return');
    assert.equal(draws, 2);
    frames.clear(); // Browser dropped a pending frame while suspending.
    now += 4000;
    timers.forEach(callback => callback());
    step(16);
    assert.equal(draws, 3, 'Watchdog recovers a silently stalled loop');
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    step(16);
    assert.equal(draws, 3);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    step(16);
    assert.equal(draws, 4);
    document.hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    now += 4000;
    timers.forEach(callback => callback());
    assert.equal(frames.size, 0, 'Watchdog leaves background scenes suspended');
    document.hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    step(16);
    assert.equal(draws, 5, 'Returning to the page resumes the scene');
    assert.ok(recoveries >= 5);
    stop();
    const recovered = recoveries;
    window.dispatchEvent(new Event('focus'));
    assert.equal(recoveries, recovered);
    assert.equal(frames.size, 0);
    assert.equal(timers.size, 0);
  } finally {
    stop?.();
    names.forEach((name, index) => originals[index] ? Object.defineProperty(globalThis, name, originals[index]) : delete globalThis[name]);
  }
});
