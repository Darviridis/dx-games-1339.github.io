/* Combat screen (steps 7 to 10): builds the simulation world from STS.state.battle, runs it from the animation frame through the clock,
   and draws it with the step 5 renderer. The view only reads the world and listens to its events; it never decides an outcome.
   Weapons aim, fire and launch projectiles (step 8); hits count (step 9): shields wear down, a hit past the shield lands on the hull or the
   reactor (8.10.8): a reactor hit starts a Reactor Bloom, a hull hit leaves the craft Damaged, Disabled or Destroyed. Until the real effects
   (steps 11 and 12) a craft's condition is shown plainly: hull and ring colour, and a label such as "p1-c1  S72  BLOOM 9" (shield integrity,
   condition).    Step 10: the craft decide for themselves (the world is created with { autonomy: true }): thinking cycles, targeting, movement, jumps and
   commands all happen in the simulation; the battle starts by itself. A craft in a jump is labelled "JUMP" (preparation seconds, then FLIGHT) and
   gets a violet ring. Step 11: the projectiles, shields and hull hits are real three.js effects (js/view/effects.js), fed with every simulation event through
   bf.fx.event(ev); step 12 adds the destruction effects (blasts, wreckage, the Reactor Bloom ball with its blue reactor ray, holes and smoke, disintegration, lens distortion): ConditionChanged and CraftExploded go to the same bf.fx.event, and the old 2D cues are gone.
   Step 14: observer HUD (follow camera, craft inspector, combat log, end overlay). */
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
    else if (c.condition === 'bloom') t += '  BLOOM ' + Math.max(0, Math.ceil((c.bloom.consumeTick - world.tick) * world.dt - 1e-9));          // seconds until the reactor consumes the craft
    else if (c.condition === 'destroyed') t += c.bloom && c.bloom.consumed && !c.bloom.exploded ? '  CONSUMED, BALL ' + Math.max(0, Math.ceil((c.bloom.explodesTick - world.tick) * world.dt - 1e-9)) : '  DESTROYED';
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

      const fpsSel = h('select', { 'aria-label': 'Frame rate cap', onchange: e => { if (bf) bf.setMaxFps(+e.target.value); } },
        [[30, '30 fps'], [45, '45 fps'], [60, '60 fps'], [0, 'No fps cap']].map(v => h('option', { value: v[0] }, v[1])));
      const PERF = STS.data.view.perf, coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      const startFps = coarse ? PERF.touchFps : PERF.desktopFps;       // a phone or tablet starts at 30 frames a second (battery, heat)
      fpsSel.value = String(startFps);
      const qualSel = h('select', { 'aria-label': 'Graphics quality', onchange: e => { if (!bf) return; const v = e.target.value, info = bf.setQuality(v === 'auto' ? 'auto' : +v); announce('Graphics quality: ' + (info.auto ? 'automatic' : info.name) + '.'); } },
        [['auto', 'Quality: auto']].concat(PERF.levels.slice(0, 3).map((l, i) => [String(i), 'Quality: ' + l.name.toLowerCase()])).map(v => h('option', { value: v[0] }, v[1])));
      const qualNote = h('span', { class: 'sim-stats', role: 'status' }, '');
      const advBox = h('input', { type: 'checkbox', onchange: () => showAdvanced() });
      const advLabel = h('label', { class: 'chk' }, advBox, 'Advanced');
      const showAdvanced = () => { for (const x of [statsOut, camPanel, fpsSel, qualSel, qualNote]) x.style.display = advBox.checked ? '' : 'none'; };

      // ---------- camera readout and start pose (header) ----------
      // The summary shows where the camera is (updated about 10 times a second); the panel takes a position and angles, moves the camera there, and saves a start pose
      // per map (used when the battle opens and on Restart). Heading: compass degrees, 0 = north (up the map), 90 = east. Pitch: 0 = level, -90 = straight down.
      const CP = STS.view.cameraPose, camFields = {};
      const camRead = h('span', { class: 'cam-read' }, 'not drawn yet');
      const camInfo = h('p', { class: 'hint cam-info' }, '');
      const camMsg = h('p', { class: 'hint cam-msg', role: 'status', 'aria-live': 'polite' }, '');
      const camStartInfo = h('p', { class: 'hint cam-start' }, '');
      const camField = (key, label, hint) => {
        camFields[key] = h('input', { type: 'text', inputmode: 'decimal', id: 'cam-' + key, size: 7, autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'cam-help' });
        return h('div', { class: 'ctl' }, h('label', { for: 'cam-' + key, title: hint }, label), camFields[key]);
      };
      const showStart = () => { const s = CP.loadStart(map.id); camStartInfo.textContent = s ? 'Start pose for this map: ' + CP.format(s) + '.' : 'No start pose saved for this map: the battle opens with the whole map in view.'; };
      const typed = () => CP.validate(Object.fromEntries(Object.keys(camFields).map(k => [k, camFields[k].value])));
      const fillFields = pose => { const f = CP.fields(pose); for (const k of Object.keys(camFields)) { camFields[k].value = f[k]; camFields[k].removeAttribute('aria-invalid'); } };
      const say = msg => { camMsg.textContent = ''; setTimeout(() => { camMsg.textContent = msg; }, 30); };
      const camGo = () => {
        const v = typed();
        for (const k of Object.keys(camFields)) { if (v.errors[k]) camFields[k].setAttribute('aria-invalid', 'true'); else camFields[k].removeAttribute('aria-invalid'); }
        if (!v.ok) { const k = Object.keys(v.errors)[0]; say(v.errors[k]); camFields[k].focus(); return; }
        if (bf && bf.setCameraPose(v.pose)) { viewSel.value = bf.view; say('Camera moved. It is in free flight now.'); }
      };
      const camBtn = (label, fn, cls) => h('button', { type: 'button', class: 'btn btn-sm ' + (cls || ''), onclick: fn }, label);
      const camPanel = h('details', { class: 'cam-panel' },
        h('summary', null, h('span', { class: 'cam-title' }, 'Camera'), ' ', camRead),
        h('div', { class: 'cam-body' },
          h('div', { class: 'cam-fields' }, camField('x', 'x', 'Map x under the camera'), camField('y', 'y', 'Map y under the camera (up the map = larger)'), camField('h', 'Height', 'Height above the battle plane (0.5 to 20,000)'),
            camField('heading', 'Heading \u00b0', 'Compass heading: 0 = north (up the map), 90 = east'), camField('pitch', 'Pitch \u00b0', 'Angle above the horizon: 0 = level, -90 = straight down')),
          h('div', { class: 'cam-actions' },
            camBtn('Go to', camGo, 'btn-primary'),
            camBtn('Read current', () => { if (bf) { fillFields(bf.cameraPose()); say('Fields filled from the current camera.'); } }),
            camBtn('Save current as start', () => { if (!bf) return; const p = bf.cameraPose(); const ok = CP.saveStart(map.id, p); showStart(); say(ok ? 'Start pose saved for this map.' : 'Start pose kept for this visit only (the browser would not store it).'); }),
            camBtn('Clear start', () => { CP.clearStart(map.id); showStart(); if (bf) { bf.setView('top'); viewSel.value = bf.view; } say('Start pose cleared. The whole map is in view.'); })),
          h('p', { class: 'hint', id: 'cam-help' }, 'Heading 0 looks up the map (north), 90 looks east. Pitch 0 is level and -90 straight down. Go to puts the camera there in free flight (W A S D Q E fly, drag looks around). Save current as start keeps the camera as it is now as the opening view of every battle on this map.'),
          camInfo, camStartInfo, camMsg));
      showStart();
      camPanel.addEventListener('toggle', () => { if (camPanel.open && bf) fillFields(bf.cameraPose()); });
      let lastCam = 0, shownCam = '';
      function updateCamera(force) {
        const t = performance.now(); if (!force && t - lastCam < 100) return; lastCam = t;
        const p = bf.cameraPose(), label = (views.find(v => v[0] === bf.view) || [0, bf.view])[1];
        const txt = label + ': ' + CP.format(p);
        if (txt !== shownCam) { shownCam = txt; camRead.textContent = txt; camInfo.textContent = 'Looks at x ' + Math.round(p.focus.x) + ', y ' + Math.round(p.focus.y) + ' from ' + Math.round(p.dist) + ' away, field of view ' + Math.round(p.fov) + '\u00b0.'; }
      }
      const applyStart = () => { const s = CP.loadStart(map.id); if (s && bf.setCameraPose(s)) viewSel.value = bf.view; };
      function syncControls() {
        pauseBtn.textContent = clock.paused ? 'Resume' : 'Pause';
        scaleBtns.forEach((btn, i) => btn.setAttribute('aria-pressed', rules.timeScales[i] === clock.scale ? 'true' : 'false'));
      }

      const stage = h('div', { class: 'bf' });

      // ---------- observer HUD (step 14) ----------
      let picked = '', followOn = false, endAt = null, ended = false, lastInfo = 0;
      const nameOf = team => { const p = b.players.find(x => x.team === team); return p ? p.name : 'Team ' + team; };
      const craftSel = h('select', { 'aria-label': 'Inspect craft', onchange: e => choose(e.target.value) },
        h('option', { value: '' }, 'Choose a craft'), world.crafts.map(c => h('option', { value: c.id }, c.id + ' ' + c.hull + ', ' + nameOf(c.team))));
      const followBtn = h('button', { type: 'button', class: 'btn btn-sm', 'aria-pressed': 'false', onclick: () => setFollow(!followOn) }, 'Follow');
      const info = h('div', { class: 'obs-info' }, 'Click a craft or choose one.');
      const log = h('ol', { class: 'obs-log', tabindex: '0', 'aria-label': 'Combat log, newest first' });
      const hud = h('details', { class: 'obs' }, h('summary', null, 'Inspector and log'), h('div', { class: 'obs-body' }, craftSel, followBtn, info, log));
      hud.open = window.innerWidth > 700 && window.innerHeight > 520;      // closed on phones, also held sideways (it would cover the map)
      const over = h('div', { class: 'obs-end', role: 'dialog', 'aria-labelledby': 'obs-end-title' });
      over.hidden = true;
      function setFollow(on) {
        followOn = !!(on && picked && bf);
        followBtn.setAttribute('aria-pressed', String(followOn));
        if (bf) { bf.follow(followOn ? picked : null); viewSel.value = bf.view; }
      }
      function choose(id) {
        picked = id || ''; craftSel.value = picked;
        if (followOn) setFollow(true);
        lastInfo = 0; inspect();
      }
      function inspect() {
        const t = performance.now(); if (t - lastInfo < 200) return; lastInfo = t;
        if (followOn && bf.stats().following !== picked) { followOn = false; followBtn.setAttribute('aria-pressed', 'false'); }
        const c = world.byId.get(picked);
        if (!c) { info.textContent = 'Click a craft or choose one.'; return; }
        const on = Object.keys(c.systems).filter(k => c.systems[k] && (k !== 'shield' || c.shield));
        const rows = [c.id + ' \u00b7 ' + c.hull + ' \u00b7 ' + nameOf(c.team), 'State: ' + c.condition + (c.jump ? ', jumping' : ''), 'Systems on: ' + (on.join(', ') || 'none'),
          c.shield ? 'Shield: integrity ' + Math.round(c.shield.integrity) + ' of ' + Math.round(c.shield.max) : 'Shield: none'];
        for (const w of c.weapons) {
          const tg = w.target && world.byId.get(w.target), o = tg && SIM.shotOdds(world, c, w, tg);
          rows.push(w.type.replace('_', ' ') + ': ' + w.state + (o ? ' at ' + tg.id + ', hit chance ' + Math.round(o.chance * 1) + '%' + (o.inRange ? '' : ' (out of range)') : ''));
        }
        info.replaceChildren(...rows.map(r => h('div', null, r)));
      }
      function logEvent(ev) {
        const line = SIM.logLine(ev); if (!line) return;
        log.prepend(h('li', null, fmtTime(ev.time) + ' ' + line));
        while (log.childElementCount > 100) log.lastChild.remove();
      }
      function checkEnd() {
        if (ended) return;
        const r = SIM.outcome(world);
        if (!r) { endAt = null; return; }
        if (endAt === null) endAt = world.time + 3;                 // let the last effects play
        if (world.time < endAt) return;
        ended = true;
        const title = r.winner === null ? 'Draw' : nameOf(r.winner) + ' wins';
        const why = r.reason === 'stalemate' ? 'No surviving craft can fire.' : r.winner === null ? 'No craft survived.' : 'No enemy craft survived.';
        const watch = h('button', { type: 'button', class: 'btn', onclick: () => { over.hidden = true; pauseBtn.focus(); } }, 'Keep watching');
        over.replaceChildren(h('h2', { id: 'obs-end-title' }, title), h('p', null, why + ' Battle time ' + fmtTime(endAt - 3) + '.'),
          h('ul', null, b.players.map(p => h('li', null, p.name + ': ' + world.alive(p.team).length + ' of ' + world.crafts.filter(c => c.team === p.team).length + ' craft left'))),
          h('a', { class: 'btn btn-primary', href: '#/menu' }, 'Back to menu'), h('button', { type: 'button', class: 'btn', onclick: restart }, 'Restart'), watch);
        over.hidden = false; watch.focus(); announce(title + '. ' + why);
      }
      function resetHud() { ended = false; endAt = null; over.hidden = true; log.replaceChildren(); setFollow(false); lastInfo = 0; }
      el.append(
        h('div', { class: 'bf-bar' },
          h('h1', null, 'Combat'),
          clockOut,
          h('div', { class: 'sim-controls' },
            pauseBtn,
            h('div', { class: 'sim-scales', role: 'group', 'aria-label': 'Time scale' }, scaleBtns),
            restartBtn, viewSel, advLabel, fpsSel, qualSel, qualNote, statsOut),
          camPanel,
          h('p', { class: 'bf-sub' }, map.name + '. Seed ' + seedValue + '. The craft decide for themselves: they choose targets, movements, jumps and commands every 15 seconds, each on its own clock. Hits count: shields wear down and hulls end up Damaged, in a Reactor Bloom countdown or Destroyed.'),
          b.demo ? null : h('a', { class: 'btn btn-link', href: '#/deploy' }, 'Back to deployment'),
          h('a', { class: 'btn btn-link', href: '#/menu' }, 'Back to menu')),
        stage, live);
      stage.append(hud, over);
      syncControls();
      showAdvanced();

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
      const CONDITION_TEXT = { damaged: 'is damaged: engines and weapons are off, the shield still works', disabled: 'is disabled: all systems are off, the shield too', bloom: 'has a reactor bloom: it is consumed in ' + STS.data.rules.reactorBloom.active + ' seconds and the explosion follows ' + (STS.data.rules.reactorBloom.fuse - STS.data.rules.reactorBloom.active) + ' seconds later', destroyed: 'is destroyed' };
      function handleEvents() {
        const said = [];
        for (const ev of world.events.drain()) {
          logEvent(ev);
          bf.fx.event(ev);                                        // the effects play it when their clock reaches its time (step 11)
          if (ev.type === 'ShotFired') { lastPair = { shooter: ev.shooterId, target: ev.targetId }; tally.shots++; if (ev.hit) tally.rolledHits++; if (ev.hugeMiss) tally.huge++; }
          else if (ev.type === 'ShieldHit') tally[ev.result]++;
          else if (ev.type === 'ComponentHit') {
            tally[ev.component]++;
            if (ev.outcome === null) tally.burning++; else if (ev.outcome === 'reactor_bloom') tally.bloom++; else tally[ev.outcome]++;
          }
          else if (ev.type === 'CraftExploded') {
            const bloom = ev.kind === 'bloom';
            tally.explosions++; if (bloom) tally.reactorExplosions++;
            tally.blastDamaged += ev.damaged.length; tally.removed += ev.removed.length;
            if (bloom) tally.rocks += bf.removeRocks(ev.x, ev.y, ev.smallRadius, ev.time);
            const what = [];
            if (ev.removed.length) what.push('removed: ' + ev.removed.join(', '));
            if (ev.damaged.length) what.push('damaged: ' + ev.damaged.join(', '));
            if (ev.affected.length) what.push('easier to see and slower to aim: ' + ev.affected.join(', '));
            if (bloom || what.length) said.push((bloom ? 'Reactor explosion at ' : 'Explosion at ') + ev.craftId + (what.length ? '; ' + what.join('; ') : '') + '.');
          }
          else if (ev.type === 'ConditionChanged') {
            if (ev.to === 'destroyed') tally.lost++;
            // a removal and blast damage are told by the explosion message; a craft the reactor consumes is told here (the explosion of its ball comes later)
            if (ev.cause === 'consumed') said.push(ev.craftId + ' is consumed by its reactor and eliminated; its ball of light explodes in ' + (STS.data.rules.reactorBloom.fuse - STS.data.rules.reactorBloom.active) + ' seconds.');
            else if (!(ev.to === 'destroyed' && world.byId.get(ev.craftId).removed)) said.push(ev.craftId + ' ' + CONDITION_TEXT[ev.to] + '.');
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
        updateCamera();
        inspect();
        checkEnd();
        const st = statsText();
        if (st !== shownStats) { shownStats = st; statsOut.textContent = st; }
      }
      function restart() {
        world = SIM.createWorld(b, seedValue, { autonomy: true });       // same seed, same start
        clock.reset(); drawn.clear(); labels.clear(); shownSecond = -1; tally = newTally();
        bf.restoreRocks(); bf.fx.reset(); applyStart();
        bf.setShips(world.crafts.map(shipData));
        world.events.drain();
        resetHud();
        clockOut.textContent = fmtTime(0);
        announce('Restarted from the beginning with the same seed.');
      }

      let lastPair = null;                           // the latest shooter/target pair, framed by the engagement view
      const gfx = STS.ui.graphicsNotice(stage, 'The graphics were interrupted by the browser. The battle is paused and continues when they return; if it does not, reload the page.');
      bf = STS.view.createBattlefield(stage, {
        getPair: () => lastPair,
        onSelect: s => { if (s) choose(s.id); },
        onFrame() { frame(); bf.setFxTime(world.time - world.dt * (1 - clock.alpha())); },
        maxFps: startFps,
        onContextLost: gfx.lost, onContextRestored() { gfx.restored(); announce('The graphics are back. The battle continues.'); },
        onQuality(q) { qualNote.textContent = 'Quality lowered to ' + q.name.toLowerCase() + ' to keep the battle smooth.'; announce('Graphics quality lowered to ' + q.name.toLowerCase() + ' to keep the battle smooth.'); },
        onFatal(e) {
          stage.append(h('p', { class: 'bf-error', role: 'alert' }, 'The battle stopped because of an error (' + STS.guard.describe(e) + '). Go back to the menu or reload the page.'));
          [pauseBtn, restartBtn, ...scaleBtns].forEach(x => x.setAttribute('aria-disabled', 'true'));
        }
      });
      bf.canvas.setAttribute('aria-label', 'Battlefield with the running battle');
      bf.setMap(map);
      applyStart();                                  // the saved start pose of this map, if there is one
      bf.setShips(world.crafts.map(shipData));
      world.events.drain();
      stop = () => { world = null; };
      return 'Combat';
    },
    unmount() { if (stop) { stop(); stop = null; } if (bf) { bf.dispose(); bf = null; } }
  });
})();
