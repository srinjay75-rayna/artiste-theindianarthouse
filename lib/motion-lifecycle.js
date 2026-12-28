// One recoverable loop per scene. Background time never advances its clock.
export function startMotionLoop({ draw, rest = () => {}, recover = () => {}, canvas }) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = null, last = null, alive = performance.now(), disposed = false, lost = false;
  const listeners = [];
  const listen = (target, name, handler) => {
    target.addEventListener(name, handler);
    listeners.push(() => target.removeEventListener(name, handler));
  };
  const playing = () => {
    const nav = document.querySelector('.site-navbar');
    return !document.hidden && !lost && nav?.dataset.paused !== 'true' &&
      (!motion.matches || nav?.dataset.playReduced === 'true');
  };
  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    last = null;
  }
  function tick(now) {
    frame = null;
    if (disposed || !playing()) return;
    const dt = last === null ? 0 : Math.min(.05, (now - last) / 1000);
    last = now;
    alive = performance.now();
    // Schedule first so a transient rendering error cannot kill the loop.
    frame = requestAnimationFrame(tick);
    draw(now, dt);
  }
  function restart() {
    stop();
    if (disposed || document.hidden || lost) return;
    alive = performance.now();
    if (playing()) frame = requestAnimationFrame(tick);
    else rest();
  }
  function resume() {
    try {
      if (!document.hidden && !lost) recover();
    } finally { restart(); }
  }
  listen(document, 'visibilitychange', resume);
  listen(document, 'resume', resume);
  listen(window, 'pageshow', resume);
  listen(window, 'pagehide', stop);
  listen(window, 'focus', resume);
  listen(motion, 'change', restart);
  const observer = new MutationObserver(restart);
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-paused', 'data-play-reduced'] });
  if (canvas) {
    const onLost = event => { event.preventDefault(); lost = true; stop(); };
    const onRestored = () => { lost = false; resume(); };
    listen(canvas, 'webglcontextlost', onLost);
    listen(canvas, 'webglcontextrestored', onRestored);
  }
  // Some installed browsers resume timers without delivering a fresh frame.
  const watchdog = window.setInterval(() => {
    if (playing() && performance.now() - alive > 2000) resume();
  }, 2000);
  restart();
  return () => {
    disposed = true;
    stop();
    window.clearInterval(watchdog);
    observer.disconnect();
    listeners.forEach(remove => remove());
  };
}
