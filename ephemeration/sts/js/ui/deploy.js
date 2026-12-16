/* Match Deployment screen (spec 3.5): each human places their own craft inside their deployment zone, then presses READY.
   All rules live in STS.deploy (js/sim/deploy.js); this file draws and wires. The other player's craft are never drawn while someone deploys.
   Works without the 3D view too (positions can be typed or nudged), so a missing WebGL never blocks a match. */
(function () {
  'use strict';
  const { h } = STS.ui;
  const DP = () => STS.deploy, D = () => STS.data;
  const fmt = n => n.toLocaleString('en-US');
  let bf = null;                                                // the live renderer, freed in unmount and on every stage change
  let uid = 0;

  STS.registerScreen('deploy', {
    title: 'Deployment',
    className: 'battle deploy',
    mount(el) {
      const match = STS.state.match, fleets = STS.state.fleets;
      if (!match || !fleets) { STS.navigate(match ? '/lobby' : '/match'); return; }          // nothing launched yet
      const map = D().maps.byId[match.mapId];
      const key = JSON.stringify({ match, fleets });
      let dep = STS.state.deployment;
      // One AI seed per match (new random each match; kept when the player steps back from combat so the AI fleet is the same one, and cannot be re-rolled by going back).
      const S = STS.state;
      if (!S.aiSeed || S.aiSeed.key !== key) S.aiSeed = { key, seed: (Date.now() ^ Math.floor(performance.now() * 1000)) >>> 0 };
      if (!dep || dep.key !== key || dep.stage === 'done') { dep = STS.state.deployment = DP().createDeployment(match, fleets, map, { seed: S.aiSeed.seed }); STS.state.battle = null; }   // fresh start; a half-finished deployment resumes

      const root = h('div', { class: 'deploy-root' });
      const status = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
      el.append(root, status);
      const announce = msg => { status.textContent = ''; setTimeout(() => { status.textContent = msg; }, 30); };

      let step = D().deploy.defaultStep, panel = null, pendingFk = null;
      const pid = () => DP().activeId(dep);
      const playerIdx = () => match.players.findIndex(p => p.id === pid());
      const player = () => match.players[playerIdx()];
      const placements = () => dep.placements[pid()];
      const place = id => placements().find(p => p.id === id);
      const craftOf = id => dep.rosters[pid()].find(c => c.id === id);
      const rank = id => placements().findIndex(p => p.id === id) + 1;
      const hullName = id => D().hulls[craftOf(id).hull].name;
      const commit = d => { dep = STS.state.deployment = d; };
      const destroyBf = () => { if (bf) { bf.dispose(); bf = null; } };

      /** A button that stays focusable when it cannot act: the reason is shown and read out. */
      function act(label, o) {
        const rid = o.reason ? 'why' + (++uid) : null;
        return h('div', { class: 'act' },
          h('button', { type: 'button', class: 'btn ' + (o.cls || ''), 'data-fk': o.fk, 'aria-disabled': o.reason ? 'true' : null, 'aria-describedby': rid, 'aria-label': o.aria,
            onclick: () => { if (o.reason) announce(o.reason); else o.onclick(); } }, label),
          o.reason ? h('span', { class: 'reason', id: rid }, o.reason) : null);
      }

      // ------------------------------------------------------------ moving craft (shared by mouse, touch, keyboard, buttons and typed positions)
      let xIn = null, yIn = null, posText = null, msgEl = null;
      function showPos() {
        const p = dep.selected && place(dep.selected);
        if (!p) return;
        if (xIn) xIn.value = p.x; if (yIn) yIn.value = p.y;
        if (posText) posText.textContent = 'Position (' + p.x + ', ' + p.y + ')';
        if (msgEl) { msgEl.hidden = true; msgEl.textContent = ''; }          // a note about an earlier typed position no longer applies
      }
      function move(id, desired, how) {
        const r = DP().movePlacement(dep, pid(), id, desired, map);
        if (!r.ok) { announce(r.reason); return null; }
        commit(r.dep);
        if (bf) bf.updateShip(id, { x: r.placement.x, y: r.placement.y });
        showPos();
        if (how === 'announce') announce('Craft ' + rank(id) + ' at ' + r.placement.x + ', ' + r.placement.y + '.');
        return r.placement;
      }
      const nudge = (id, dx, dy, big) => { const f = (big ? 5 : 1) * step, p = place(id); if (p) move(id, { x: p.x + dx * f, y: p.y + dy * f }, 'announce'); };

      // ------------------------------------------------------------ the side panel
      function orderLine(c) {
        const L = D().behaviour.labels, o = id => L[id].options[c.config[id]].label;
        return [['Targeting', o('targeting')], ['Firing', c.config.firing === 'fire_at_hit_chance' ? 'Fire at hit chance \u2265 ' + c.config.fireThreshold + '%' : o('firing')], ['Movement', o('movement')], ['Commands', o('commands')]];
      }

      function renderPanel(fk) {
        if (!panel) return;
        const list = placements(), sel = dep.selected && place(dep.selected), can = DP().canReady(dep, map), others = match.players.filter(p => p.id !== pid());
        xIn = yIn = posText = msgEl = null;
        const roster = h('ol', { class: 'dep-list' }, list.map((p, i) => h('li', null, h('button', {
          type: 'button', class: 'dep-item' + (p.id === dep.selected ? ' sel' : ''), 'aria-pressed': p.id === dep.selected ? 'true' : 'false', 'data-fk': 'li-' + p.id,
          onclick: () => { pendingFk = 'li-' + p.id; chooseCraft(p.id); }
        }, h('span', { class: 'rank' }, '#' + (i + 1)), h('span', { class: 'rname' }, hullName(p.id)),
        h('span', { class: 'rmeta' }, craftOf(p.id).equipment.length ? craftOf(p.id).equipment.map(id => D().equipment[id].name).join(', ') : 'No equipment')))));

        let detail;
        if (sel) {
          const c = craftOf(sel.id), n = rank(sel.id);
          xIn = h('input', { type: 'number', id: 'pos-x', step: 1, value: sel.x, 'aria-describedby': 'pos-msg', onchange: () => typed() });
          yIn = h('input', { type: 'number', id: 'pos-y', step: 1, value: sel.y, 'aria-describedby': 'pos-msg', onchange: () => typed() });
          posText = h('p', { class: 'hint', id: 'pos-text' }, 'Position (' + sel.x + ', ' + sel.y + ')');
          const msg = msgEl = h('p', { class: 'error', id: 'pos-msg', hidden: true });
          function typed() {
            const px = xIn.value.trim(), py = yIn.value.trim(), cur = place(sel.id);
            if (!/^-?\d+$/.test(px) || !/^-?\d+$/.test(py)) { msg.textContent = 'Enter whole numbers for X and Y.'; msg.hidden = false; xIn.value = cur.x; yIn.value = cur.y; return; }
            const got = move(sel.id, { x: Number(px), y: Number(py) }, null);
            if (!got) { msg.textContent = 'There is no room for the craft there.'; msg.hidden = false; showPos(); return; }
            msg.hidden = got.x === Number(px) && got.y === Number(py);
            msg.textContent = msg.hidden ? '' : 'Moved to the nearest free spot: ' + got.x + ', ' + got.y + '.';
            announce('Craft ' + n + ' at ' + got.x + ', ' + got.y + '.');
          }
          const dirBtn = (label, dx, dy) => h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'n-' + label, 'aria-label': 'Move ' + label.toLowerCase() + ' ' + step + ' units', onclick: () => nudge(sel.id, dx, dy, false) }, label);
          detail = h('section', { class: 'dep-detail', 'aria-labelledby': 'dep-h' },
            h('h3', { id: 'dep-h' }, 'Craft ' + n + ': ' + hullName(sel.id)),
            h('dl', { class: 'orders' }, [['Equipment', c.equipment.length ? c.equipment.map(id => D().equipment[id].name).join(', ') : 'None']].concat(orderLine(c)).map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))),
            posText,
            h('div', { class: 'xy' }, h('label', { for: 'pos-x' }, 'X'), xIn, h('label', { for: 'pos-y' }, 'Y'), yIn),
            msg,
            h('div', { class: 'nudge', role: 'group', 'aria-label': 'Move the selected craft' },
              h('span'), dirBtn('Up', 0, 1), h('span'), dirBtn('Left', -1, 0), h('span'), dirBtn('Right', 1, 0), h('span'), dirBtn('Down', 0, -1), h('span')),
            h('div', { class: 'ctl' }, h('label', { for: 'step' }, 'Step (map units)'),
              h('select', { id: 'step', 'data-fk': 'step', onchange: e => { step = Number(e.target.value); renderPanel('step'); } }, D().deploy.nudgeSteps.map(v => h('option', { value: v, selected: v === step }, String(v))))),
            act('Face the enemy', { cls: 'btn-sm', fk: 'face', onclick: () => {
              const r = DP().faceEnemy(dep, pid(), sel.id, map);
              if (!r.ok) { announce(r.reason); return; }
              commit(r.dep); if (bf) bf.updateShip(sel.id, { heading: r.placement.heading }); announce('Craft ' + n + ' now faces the enemy.');
            } }));
        } else detail = h('p', { class: 'empty' }, 'Select a craft on the map or in the list to move it.');

        panel.replaceChildren(
          h('h2', null, 'Your craft (' + list.length + ')'),
          h('p', { class: 'hint' }, 'Drag a craft on the map, or use the position fields and buttons. On the map, arrow keys move the selected craft and W A S D pan the view.'),
          roster, detail,
          h('div', { class: 'dep-actions' },
            act('Reset layout', { cls: 'btn-sm', fk: 'reset', onclick: () => {
              commit(DP().resetLayout(dep, pid(), map));
              if (bf) bf.setShips(placements().map(shipData)); announce('Layout reset.'); renderPanel('reset');
            } }),
            can.ok ? null : h('div', { class: 'error' }, can.errors.map(e => h('p', null, e))),
            others.some(p => p.kind === 'ai') ? h('p', { class: 'hint' }, 'The ' + others.find(p => p.kind === 'ai').name + ' deploys automatically.') : null,
            act('READY: lock my positions', { cls: 'btn-primary', fk: 'ready', reason: can.ok ? null : can.errors[0], onclick: ready })));
        if (fk) { const t = panel.querySelector('[data-fk="' + fk + '"]'); if (t) t.focus({ preventScroll: true }); }
      }

      function chooseCraft(id) {
        if (bf) bf.select(id);                                   // the renderer reports back through onSelect
        else onSelect({ id });
      }
      function onSelect(d) {
        commit(DP().select(dep, d ? d.id : null));
        const fk = pendingFk; pendingFk = null;
        renderPanel(fk);
      }

      function ready() {
        const r = DP().markReady(dep, map);
        if (!r.ok) { announce(r.errors[0]); return; }
        commit(r.dep);
        if (r.done) { STS.state.battle = DP().buildBattle(match, map, dep); STS.navigate('/combat'); return; }
        announce(player().name + "'s fleet is locked in.");
        show(true);
      }

      // ------------------------------------------------------------ stages
      const shipData = p => ({ id: p.id, hull: p.hull, team: playerIdx(), x: p.x, y: p.y, heading: p.heading });

      function renderPlace() {
        const stage = h('div', { class: 'bf' });
        panel = h('aside', { class: 'deploy-panel', 'aria-label': 'Your craft' });
        const zoomBtn = (label, f) => h('button', { type: 'button', class: 'btn btn-sm', onclick: () => bf && (f === 0 ? bf.fit() : bf.zoomBy(f)) }, label);
        root.append(
          h('div', { class: 'bf-bar' },
            h('h1', { 'data-stage': true, tabindex: '-1' }, 'Deployment: ' + player().name),
            h('p', { class: 'bf-sub' }, 'Place your craft inside your highlighted zone, then press READY.'),
            h('div', { class: 'ctl-row' }, zoomBtn('Zoom in', 1 / D().view.camera.keyZoom), zoomBtn('Zoom out', D().view.camera.keyZoom), zoomBtn('Fit map', 0)),
            h('a', { class: 'btn btn-link', href: '#/menu' }, 'Exit to main menu')),
          h('div', { class: 'deploy-main' }, stage, panel));

        if (STS.view.webglAvailable() && window.THREE) {
          const gfx = STS.ui.graphicsNotice(stage, 'The graphics were interrupted by the browser. The map returns by itself; meanwhile you can still place craft with the fields and buttons.');
          bf = STS.view.createBattlefield(stage, {
            onSelect,
            onContextLost: gfx.lost, onContextRestored: gfx.restored,
            onFatal(e) { stage.append(h('p', { class: 'bf-error', role: 'alert' }, 'Drawing stopped because of an error (' + STS.guard.describe(e) + '). You can still place craft with the fields and buttons, or reload the page.')); }
          });
          bf.canvas.setAttribute('aria-label', 'Deployment map for ' + player().name);
          bf.canvas.setAttribute('aria-describedby', 'dep-help');
          stage.append(h('p', { id: 'dep-help', class: 'sr-only' }, 'Drag a craft to move it. Drag empty space to pan, mouse wheel or pinch to zoom. With a craft selected, arrow keys move it by the chosen step and shift moves it five times as far. W A S D pan, plus and minus zoom, 0 fits the map.'));
          bf.setMap(map);
          bf.setOptions({ showGrid: true, showZones: true });
          bf.setActiveZone(playerIdx());
          bf.setShips(placements().map(shipData));
          bf.setPlacement({
            canGrab: () => true,
            onDrag: (id, desired) => { const p = move(id, desired, null); return p ? { x: p.x, y: p.y } : null; },
            onDrop: id => { const p = place(id); announce('Craft ' + rank(id) + ' placed at ' + p.x + ', ' + p.y + '.'); },
            onNudge: nudge
          });
          if (dep.selected) bf.select(dep.selected);
        } else {
          stage.append(h('p', { class: 'bf-error', role: 'alert' }, !window.THREE ? 'The 3D library (three.js) could not be loaded, so the map cannot be shown. You can still place craft with the position fields and buttons.' : 'This browser cannot draw the map (WebGL is not available). You can still place craft with the position fields and buttons.'));
        }
        renderPanel();
      }

      function renderHandoff() {
        const next = match.players.find(p => p.id === dep.humans[dep.active + 1]), prev = player();
        root.append(h('div', { class: 'deploy-handoff' },
          h('h1', { 'data-stage': true, tabindex: '-1' }, 'Deployment'),
          h('h2', null, 'Pass the device to ' + next.name),
          h('p', null, prev.name + "'s craft are in place and hidden. " + next.name + ' now places their own fleet.'),
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn btn-primary', 'data-fk': 'start-next', onclick: () => { commit(DP().startNextPlayer(dep)); announce(next.name + ' is deploying.'); show(true); } }, 'I am ' + next.name + ': start deploying'),
            h('a', { class: 'btn btn-link', href: '#/menu' }, 'Exit to main menu'))));
      }

      function show(moveFocus) {
        destroyBf(); panel = null;
        root.replaceChildren();
        if (dep.stage === 'handoff') renderHandoff(); else renderPlace();
        if (moveFocus) { const t = root.querySelector('[data-stage]'); if (t) t.focus(); }
      }

      show(false);
      return 'Deployment';
    },
    unmount() { if (bf) { bf.dispose(); bf = null; } }
  });
})();
