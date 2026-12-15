/* Combat screen (steps 7 to 10): builds the simulation world from STS.state.battle, runs it from the animation frame through the clock,
   and draws it with the step 5 renderer. The view only reads the world and listens to its events; it never decides an outcome.
   Weapons aim, fire and launch projectiles (step 8); hits count (step 9): shields wear down, a hit past the shield lands on the hull or the
   reactor (8.10.8): a reactor hit starts a Reactor Bloom, a hull hit leaves the craft Damaged, Disabled or Destroyed. Until the real effects
   (steps 11 and 12) a craft's condition is shown plainly: hull and ring colour, and a label such as "p1-c1  S72  BLOOM 9" (shield integrity,
   condition). Short cues on the 2D overlay: a blue line through the craft for every reactor hit, a ring for a hull hit on a burning craft.
   Step 10: the craft decide for themselves (the world is created with { autonomy: true }): thinking cycles, targeting, movement, jumps and
   commands all happen in the simulation; the battle starts by itself. A craft in a jump is labelled "JUMP" (preparation seconds, then FLIGHT) and
   gets a violet ring. Step 11: the projectiles, shields and hull hits are real three.js effects (js/view/effects.js), fed with every simulation event through
   bf.fx.event(ev); the 2D overlay now only carries the two temporary hit cues (blue reactor line, ring on a burning craft: step 12 replaces them).
   The observer HUD (inspector, log, end overlay) is step 14. */
(function () {
  'use strict';
  const { h } = STS.ui;
  let bf = null, stop = null;                     // the live renderer and a cleanup function, both released in unmount
  let seedFor = null, seedValue = 0;              // one seed per battle, so Restart (and coming back to this screen) replays the same run

  /** Plain label of a craft: its id, the integrity of its shield, and its condition (the Reactor Bloom countdown in whole seconds). */
  function labelOf(world, c) {
    let t = c.id;
    if (c.shield) t += '  S' + Math.round(c.shield.integrity);
    if (c.condition === 'damaged') t += '  DAMAGED';
    else if (c.condition === 'disabled') t += '  DISABLED';
    else if (c.condition === 'bloom') t += '  BLOOM ' + Math.max(0, Math.ceil((c.bloom.explodesTick - world.tick) * world.dt - 1e-9));
    else if (c.condition === 'destroyed') t += '  DESTROYED';
    if (c.jump) t += c.jump.phase === 'prep' ? '  JUMP ' + Math.max(0, Math.ceil((c.jump.flightTick - world.tick) * world.dt - 1e-9)) : '  JUMP >>';
    return t;
  }
  /** What the renderer needs of a craft's shield: is the sphere shown (the system is on, there is integrity left, the craft is not destroyed) and how full it is. */
  const shieldOf = c => (c.shield ? { up: !!(c.systems.shield && c.shield.integrity > 0 && c.condition !== 'destroyed'), frac: c.shield.max > 0 ? c.shield.integrity / c.shield.max : 0 } : null);
  const fmtTime = t => { const s = Math.floor(t); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  const scaleLabel = s => s + '×';

  STS.registerScreen('combat', {
    title: 'Combat',
    className: 'battle combat',
    mount(el) {
      const b = STS.state.battle;
      if (!b) { STS.navigate('/deploy'); return; }                 // nothing deployed yet
      if (seedFor !== b) { seedFor = b; seedValue = (Date.now() ^ Math.floor(performance.now() * 1000)) >>> 0; }
      const SIM = STS.sim, rules = STS.data.rules.sim, map = STS.data.maps.byId[b.mapId];
      let world = SIM.createWorld(b, seedValue, { autonomy: true });
      const clock = SIM.createClock();

      // ---------- controls ----------
      const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
      const announce = msg => { live.textContent = ''; setTimeout(() => { live.textContent = msg; }, 30); };
      const clockOut = h('span', { class: 'sim-clock', role: 'timer', 'aria-label': 'Simulated time' }, '00:00');
      const pauseBtn = h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { clock.setPaused(!clock.paused); syncControls(); announce(clock.paused ? 'Paused.' : 'Running.'); } }, 'Pause');
      const scaleBtns = rules.timeScales.map(s => h('button', {
        type: 'button', class: 'btn btn-sm', 'aria-label': 'Time scale ' + s + ' times', 'aria-pressed': 'false',
        onclick: () => { clock.setScale(s); syncControls(); announce('Time scale ' + scaleLabel(s) + '.'); }
      }, scaleLabel(s)));
      const restartBtn = h('button', { type: 'button', class: 'btn btn-sm', onclick: restart }, 'Restart');
      const views = [['top', 'Whole map'], ['angled', 'Whole map, angled'], ['tactical', 'Tactical'], ['engage', 'Engagement'], ['free', 'Free flight']];
      const viewSel = h('select', { 'aria-label': 'Camera view', onchange: e => { if (bf) bf.setView(e.target.value); announce(views.find(v => v[0] === e.target.value)[1] + ' view.'); } },
        views.map(v => h('option', { value: v[0] }, v[1])));
      const statsOut = h('span', { class: 'sim-stats' }, '');
      function syncControls() {
        pauseBtn.textContent = clock.paused ? 'Resume' : 'Pause';
        scaleBtns.forEach((btn, i) => btn.setAttribute('aria-pressed', rules.timeScales[i] === clock.scale ? 'true' : 'false'));
      }

      const stage = h('div', { class: 'bf' });
      el.append(
        h('div', { class: 'bf-bar' },
          h('h1', null, 'Combat'),
          clockOut,
          h('div', { class: 'sim-controls' },
            pauseBtn,
            h('div', { class: 'sim-scales', role: 'group', 'aria-label': 'Time scale' }, scaleBtns),
            restartBtn, viewSel, statsOut),
          h('p', { class: 'bf-sub' }, map.name + '. Seed ' + seedValue + '. The craft decide for themselves: they choose targets, movements, jumps and commands every 15 seconds, each on its own clock. Hits count: shields wear down and hulls end up Damaged, in a Reactor Bloom countdown or Destroyed.'),
          b.demo ? null : h('a', { class: 'btn btn-link', href: '#/deploy' }, 'Back to deployment'),
          h('a', { class: 'btn btn-link', href: '#/menu' }, 'Back to menu')),
        stage, live);
      syncControls();

      if (!(STS.view.webglAvailable() && window.THREE)) {
        stage.append(h('p', { class: 'bf-error', role: 'alert' }, 'The battle cannot be drawn here (three.js or WebGL is missing).'));
        [pauseBtn, restartBtn, ...scaleBtns].forEach(x => x.setAttribute('aria-disabled', 'true'));
        return 'Combat';
      }

      // ---------- drawing ----------
      const drawn = new Map();                      // id -> "x,y,heading" last sent to the renderer, so a paused world costs nothing
      let lastNow = null, shownSecond = -1, shownStats = '';
      const newTally = () => ({ shots: 0, rolledHits: 0, deflected: 0, penetrated: 0, bypass: 0, hull: 0, reactor: 0, damaged: 0, disabled: 0, destroyed: 0, bloom: 0, burning: 0, explosions: 0, reactorExplosions: 0, blastDamaged: 0, removed: 0, rocks: 0, lost: 0, thoughts: 0, commands: 0, jumps: 0, landings: 0, huge: 0 });
      let tally = newTally();
      const labels = new Map();                  // id -> label last sent to the renderer (a label is redrawn only when its text changes)
      const fx = h('canvas', { class: 'bf-fx', 'aria-hidden': 'true' }), proj = new THREE.Vector3();
      let fxDirty = false;
      const cues = [], CUE_MS = 700;             // short-lived hit cues (real time, so they stay readable at any time scale): { craftId, kind, angle, t0 }
      /** The two temporary hit cues, positioned through the battlefield camera. (Projectiles are real effects since step 11.) */
      function drawFx() {
        if (!fxDirty && !cues.length) return;
        const w = stage.clientWidth, hh = stage.clientHeight, dpr = window.devicePixelRatio || 1;
        if (fx.width !== Math.round(w * dpr) || fx.height !== Math.round(hh * dpr)) { fx.width = Math.round(w * dpr); fx.height = Math.round(hh * dpr); }
        const ctx = fx.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, hh);
        fxDirty = cues.length > 0;
        const cam = bf.three.camera;
        const toPx = pos => { proj.set(pos.x, STS.data.view.hover, -pos.y).project(cam); return [(proj.x * 0.5 + 0.5) * w, (-proj.y * 0.5 + 0.5) * hh]; };
        // Hit cues. Reactor hit: a blue line through the craft (#7fd8ff, the reference arena's reactor penetration ray; also for the hit that starts the bloom).
        // Hull hit on a craft that is already burning: a brief expanding ring. Placeholders for the real effects of step 12.
        const tNow = performance.now();
        for (let i = cues.length - 1; i >= 0; i--) {
          const cue = cues[i], age = (tNow - cue.t0) / CUE_MS, c = world.byId.get(cue.craftId);
          if (age >= 1 || !c) { cues.splice(i, 1); continue; }
          const a = clock.alpha(), [cx, cy] = toPx({ x: c.prevX + (c.x - c.prevX) * a, y: c.prevY + (c.y - c.prevY) * a });
          ctx.globalAlpha = 1 - age;
          if (cue.kind === 'reactor') {
            const L = 26, ux = Math.cos(cue.angle) * L, uy = Math.sin(cue.angle) * L;
            ctx.strokeStyle = '#7fd8ff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(cx - ux, cy - uy); ctx.lineTo(cx + ux, cy + uy); ctx.stroke();
            ctx.fillStyle = '#d8f4ff'; ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
          } else {
            ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, 8 + 20 * age, 0, Math.PI * 2); ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      }

      const shipData = c => { const label = labelOf(world, c); labels.set(c.id, label); return { id: c.id, hull: c.hull, team: c.team, x: c.x, y: c.y, heading: c.heading, speed: c.speed, state: c.jump ? 'jump' : c.condition, engines: c.systems.engines, removed: c.removed, shield: shieldOf(c), label }; };
      function sync(full) {
        const a = clock.alpha();
        for (const c of world.crafts) {
          const x = c.prevX + (c.x - c.prevX) * a, y = c.prevY + (c.y - c.prevY) * a, label = labelOf(world, c), key = x + ',' + y + ',' + c.heading + ',' + c.condition + ',' + c.removed + ',' + (c.jump ? c.jump.phase : '') + ',' + (c.shield ? (c.systems.shield ? 1 : 0) + ':' + Math.round(c.shield.integrity * 4) : '') + ',' + label;
          if (!full && drawn.get(c.id) === key) continue;
          drawn.set(c.id, key);
          const patch = { x, y, heading: c.heading, speed: c.speed, state: c.jump ? 'jump' : c.condition, engines: c.systems.engines, removed: c.removed, shield: shieldOf(c) };
          if (labels.get(c.id) !== label) { labels.set(c.id, label); patch.label = label; }
          bf.updateShip(c.id, patch);
        }
      }
      const CONDITION_TEXT = { damaged: 'is damaged: engines and weapons are off, the shield still works', disabled: 'is disabled: all systems are off, the shield too', bloom: 'has a reactor bloom, explosion in ' + STS.data.rules.reactorBloom.fuse + ' seconds', destroyed: 'is destroyed' };
      function handleEvents() {
        const said = [];
        for (const ev of world.events.drain()) {
          bf.fx.event(ev);                                        // the effects play it when their clock reaches its time (step 11)
          if (ev.type === 'ShotFired') { lastPair = { shooter: ev.shooterId, target: ev.targetId }; tally.shots++; if (ev.hit) tally.rolledHits++; if (ev.hugeMiss) tally.huge++; }
          else if (ev.type === 'ShieldHit') tally[ev.result]++;
          else if (ev.type === 'ComponentHit') {
            tally[ev.component]++;
            if (ev.outcome === null) tally.burning++; else if (ev.outcome === 'reactor_bloom') tally.bloom++; else tally[ev.outcome]++;
            if (ev.component === 'reactor') cues.push({ craftId: ev.targetId, kind: 'reactor', angle: (ev.roll * 2.399963) % Math.PI, t0: performance.now() });
            else if (ev.targetCondition === 'bloom') cues.push({ craftId: ev.targetId, kind: 'hull', angle: 0, t0: performance.now() });
          }
          else if (ev.type === 'CraftExploded') {
            const bloom = ev.kind === 'bloom';
            tally.explosions++; if (bloom) tally.reactorExplosions++;
            tally.blastDamaged += ev.damaged.length; tally.removed += ev.removed.length;
            if (bloom) tally.rocks += bf.removeRocks(ev.x, ev.y, ev.smallRadius);
            const what = [];
            if (ev.removed.length) what.push('removed: ' + ev.removed.join(', '));
            if (ev.damaged.length) what.push('damaged: ' + ev.damaged.join(', '));
            if (ev.affected.length) what.push('easier to see and slower to aim: ' + ev.affected.join(', '));
            if (bloom || what.length) said.push((bloom ? 'Reactor explosion at ' : 'Explosion at ') + ev.craftId + (what.length ? '; ' + what.join('; ') : '') + '.');
          }
          else if (ev.type === 'ConditionChanged') {
            if (ev.to === 'destroyed') tally.lost++;
            // the end of a bloom, a removal and blast damage are told by the explosion message
            if (!(ev.to === 'destroyed' && (ev.from === 'bloom' || world.byId.get(ev.craftId).removed))) said.push(ev.craftId + ' ' + CONDITION_TEXT[ev.to] + '.');
          }
          else if (ev.type === 'TasksSelected') tally.thoughts++;
          else if (ev.type === 'CommandIssued') tally.commands++;
          else if (ev.type === 'JumpStarted') { tally.jumps++; said.push(ev.craftId + ' starts a jump: it stops and cannot aim or fire for ' + Math.round(ev.prepTime) + ' seconds, and every shot at it misses.'); }
          else if (ev.type === 'JumpEnded') { if (!ev.cancelled) { tally.landings++; said.push(ev.craftId + ' has landed from its jump.'); } }
        }
        if (said.length) announce(said.slice(0, 4).join(' ') + (said.length > 4 ? ' And ' + (said.length - 4) + ' more events.' : ''));
      }
      const statsText = () => 'Shots ' + tally.shots + ' \u00b7 rolled hits ' + tally.rolledHits + ' \u00b7 in flight ' + world.projectiles.length +
        ' \u00b7 shields: ' + tally.deflected + ' deflected, ' + tally.penetrated + ' penetrated, ' + tally.bypass + ' bypassed' +
        ' \u00b7 hits: ' + tally.hull + ' hull, ' + tally.reactor + ' reactor' +
        ' \u00b7 outcomes: ' + tally.damaged + ' damaged, ' + tally.disabled + ' disabled, ' + tally.destroyed + ' destroyed, ' + tally.bloom + ' bloom' +
        ' \u00b7 explosions ' + tally.explosions + ' (' + tally.reactorExplosions + ' reactor): ' + tally.blastDamaged + ' damaged, ' + tally.removed + ' removed, ' + tally.rocks + ' rocks gone' +
        ' \u00b7 craft lost ' + tally.lost +
        ' \u00b7 decisions ' + tally.thoughts + ', commands ' + tally.commands + ', jumps ' + tally.jumps + ' (' + tally.landings + ' landed, ' + tally.huge + ' huge misses)';
      function frame() {
        const now = performance.now(), dt = lastNow === null ? 0 : (now - lastNow) / 1000;
        lastNow = now;
        const n = clock.advance(dt);
        for (let i = 0; i < n; i++) SIM.step(world);
        handleEvents();
        const sec = Math.floor(world.time);
        if (sec !== shownSecond) { shownSecond = sec; clockOut.textContent = fmtTime(world.time); }
        sync(false);
        drawFx();
        const st = statsText();
        if (st !== shownStats) { shownStats = st; statsOut.textContent = st; }
      }
      function restart() {
        world = SIM.createWorld(b, seedValue, { autonomy: true });       // same seed, same start
        clock.reset(); drawn.clear(); labels.clear(); shownSecond = -1; tally = newTally(); cues.length = 0; fxDirty = true;
        bf.restoreRocks(); bf.fx.reset();
        bf.setShips(world.crafts.map(shipData));
        world.events.drain();
        clockOut.textContent = fmtTime(0);
        announce('Restarted from the beginning with the same seed.');
      }

      let lastPair = null;                           // the latest shooter/target pair, framed by the engagement view
      bf = STS.view.createBattlefield(stage, {
        getPair: () => lastPair,
        onFrame() { frame(); bf.setFxTime(world.time - world.dt * (1 - clock.alpha())); },
        onContextLost() { stage.append(h('p', { class: 'bf-error', role: 'alert' }, 'The graphics context was lost. Reload the page to continue.')); }
      });
      bf.canvas.setAttribute('aria-label', 'Battlefield with the running battle');
      stage.append(fx);
      bf.setMap(map);
      bf.setShips(world.crafts.map(shipData));
      world.events.drain();
      stop = () => { world = null; };
      return 'Combat';
    },
    unmount() { if (stop) { stop(); stop = null; } if (bf) { bf.dispose(); bf = null; } }
  });
})();
