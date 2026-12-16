/* Simulation clock (step 7). Pure: it never reads real time itself. The view hands it the real seconds since the last frame and
   it answers how many fixed ticks to run. Whatever the frame sizes, the same total real time gives the same total ticks, and
   the world only ever advances by whole ticks, so batching never changes a result. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.sim = STS.sim || {};
  const EPS = 1e-9;

  /** createClock(cfg?) with cfg defaulting to STS.data.rules.sim.
      advance(realSeconds) -> whole ticks to run now. setScale(s) / setPaused(b) / reset(). alpha() = share of a tick already elapsed. */
  function createClock(cfg) {
    const c = cfg || STS.data.rules.sim;
    let scale = c.defaultScale, paused = false, acc = 0, dropped = 0;   // acc counts ticks (fractional)
    return {
      get scale() { return scale; }, get paused() { return paused; }, get dropped() { return dropped; },
      /** Only scales from the catalog list are accepted. Returns true when the scale changed or was already set. */
      setScale(s) { if (!c.timeScales.includes(s)) return false; scale = s; return true; },
      setPaused(p) { paused = !!p; },
      reset() { acc = 0; dropped = 0; },
      /** Real seconds since the previous call -> ticks to run. Paused gives none and keeps nothing (so resuming never bursts). */
      advance(realSeconds) {
        if (paused || !(realSeconds > 0)) return 0;
        const real = Math.min(realSeconds, c.maxFrameSeconds);
        acc += real * scale / c.tick;
        let steps = Math.floor(acc + EPS);
        acc -= steps;
        if (acc < 0) acc = 0;                                           // float dust from the epsilon
        if (steps > c.maxStepsPerFrame) { dropped += steps - c.maxStepsPerFrame; steps = c.maxStepsPerFrame; }
        return steps;
      },
      /** Share (0 to 1) of the next tick that has already elapsed; the view uses it to interpolate between the last two ticks. */
      alpha() { return Math.min(1, Math.max(0, acc)); }
    };
  }

  STS.sim.createClock = createClock;
})(typeof globalThis !== 'undefined' ? globalThis : window);
