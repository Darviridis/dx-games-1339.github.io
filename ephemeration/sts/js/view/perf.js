/* Quality governor (step 16). Pure: it never reads the clock, it is told how long each frame took. No three.js, no DOM, so it runs in Node and is tested there.

   const g = STS.view.createGovernor(cfg?)         cfg defaults to STS.data.view.perf (levels, window, slowFactor, ...)
   g.sample(intervalMs, wantedMs) -> new level | null    one drawn frame: the time since the previous drawn frame, and the interval the frame rate cap asks for.
                                                         Returns the new level when this sample made it drop, otherwise null. Only in 'auto' mode.
   g.level / g.mode / g.settings()                 the current level (0 = best), 'auto' or a fixed level, and its levels[] entry { name, pixelRatio, fx, lens }
   g.setMode('auto' | 0..n-1) -> level             'auto' starts again from level 0; a number pins that level and the governor stops watching
   g.reset()                                       start counting again (a new battle) without changing mode or level
   Rule: the average interval of a full window above wanted * slowFactor drops one level. After a drop (and at the start) `warmupFrames` frames are ignored, so
   the new level is measured on its own. The level never rises by itself; the player can choose High again. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};

  function createGovernor(cfg) {
    const c = cfg || STS.data.view.perf, top = c.levels.length - 1;
    let level = 0, mode = 'auto', warm = c.warmupFrames, sum = 0, n = 0;
    const api = {
      get level() { return level; },
      get mode() { return mode; },
      settings: () => c.levels[level],
      reset() { warm = c.warmupFrames; sum = 0; n = 0; },
      setMode(m) {
        if (m === 'auto') { mode = 'auto'; level = 0; }
        else {
          const k = Math.round(+m);
          if (!(k >= 0 && k <= top)) return level;                       // not a level: keep what is set
          mode = k; level = k;
        }
        api.reset();
        return level;
      },
      sample(intervalMs, wantedMs) {
        if (mode !== 'auto' || !(intervalMs > 0) || !(wantedMs > 0)) return null;
        if (intervalMs > c.spikeMs) return null;                         // a stall of the browser, not of this page
        if (warm > 0) { warm--; return null; }
        sum += intervalMs; n++;
        if (n < c.windowFrames) return null;
        const avg = sum / n; sum = 0; n = 0;
        if (avg > wantedMs * c.slowFactor && level < top) { level++; warm = c.warmupFrames; return level; }
        return null;
      }
    };
    return api;
  }

  STS.view.createGovernor = createGovernor;
})(typeof globalThis !== 'undefined' ? globalThis : window);
