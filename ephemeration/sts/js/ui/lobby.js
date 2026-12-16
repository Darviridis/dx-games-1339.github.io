/* Fleet Lobby screen (spec 3.4): buy hulls, equip them, set orders, order the roster (authority), review, hand over, launch.
   All rules live in STS.fleet (js/sim/fleet.js). This file only draws and wires. Each human player builds in turn; the other
   player's roster is never drawn while someone else is building. */
(function () {
  'use strict';
  const { h } = STS.ui;
  const F = () => STS.fleet, D = () => STS.data, R = () => STS.rules;
  const fmt = n => n.toLocaleString('en-US');
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  let uid = 0;

  STS.registerScreen('lobby', {
    title: 'Fleet lobby',
    className: 'lobby',
    mount(el) {
      const match = STS.state.match;
      if (!match) { STS.navigate('/match'); return; }                       // nothing configured yet
      let lobby = STS.state.lobby;
      if (!lobby || lobby.key !== JSON.stringify(match)) lobby = STS.state.lobby = F().createLobby(match);   // same match keeps its fleets

      const status = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
      const root = h('div', { class: 'lobby-root' });
      el.append(h('h1', null, 'Fleet lobby'), status, root);

      const announce = msg => { status.textContent = ''; setTimeout(() => { status.textContent = msg; }, 30); };
      const player = () => match.players.find(p => p.id === lobby.humans[lobby.active]);
      const crafts = () => lobby.rosters[player().id];
      const setCrafts = c => { lobby.rosters[player().id] = c; };
      const budget = () => player().budget;
      const hullOf = c => D().hulls[c.hull];
      const eqName = id => D().equipment[id].name;
      const slotsUsed = c => R().validateCraft(c).slotsUsed;
      const hasWeapon = c => c.equipment.some(id => D().equipment[id].type === 'weapon');
      const craftCost = c => R().validateCraft(c).cost;

      /** A button that stays focusable when it cannot act: the reason is shown and read out (aria-disabled, not disabled). */
      function act(label, o) {
        const rid = o.reason ? 'why' + (++uid) : null;
        const b = h('button', {
          type: 'button', class: 'btn ' + (o.cls || ''), 'data-fk': o.fk, 'aria-label': o.aria,
          'aria-disabled': o.reason ? 'true' : null, 'aria-describedby': rid,
          onclick: () => { if (o.reason) announce(o.reason); else o.onclick(); }
        }, label);
        return h('div', { class: 'act' }, b, o.reason ? h('span', { class: 'reason', id: rid }, o.reason) : null);
      }

      /** Redraw the current stage. fk = data-fk of the element to focus afterwards; 'stage' = the stage heading. */
      function render(fk) {
        const stage = lobby.stage === 'handoff' ? handoff() : lobby.stage === 'review' ? review() : build();
        root.replaceChildren(stage);
        if (!fk) return;
        const target = (fk !== 'stage' && root.querySelector('[data-fk="' + fk + '"]')) || root.querySelector('[data-stage]');
        if (target) target.focus({ preventScroll: fk !== 'stage' });
      }
      const go = (stage, fk, msg) => { lobby.stage = stage; if (msg) announce(msg); render(fk || 'stage'); };

      // ---------------------------------------------------------------- build
      function budgetBar() {
        const s = F().fleetState(crafts(), budget());
        const pct = Math.min(100, Math.round(s.cost / budget() * 100));
        return h('div', { class: 'budgetbar' },
          h('p', null, h('strong', null, fmt(s.remaining)), ' points left of ' + fmt(budget()) + ' \u00b7 ' + s.count + ' of ' + s.max + ' craft'),
          h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: 'width:' + pct + '%' })));
      }

      const stat = (k, v) => h('div', null, h('dt', null, k), h('dd', null, v));

      function shipyard() {
        return h('section', { class: 'panel', 'aria-labelledby': 'h-yard' },
          h('h2', { id: 'h-yard' }, 'Shipyard'),
          h('ul', { class: 'cards' }, Object.values(D().hulls).map(hull => {
            const can = F().canBuyHull(crafts(), hull.id, budget());
            return h('li', { class: 'card' },
              h('h3', null, hull.name),
              h('dl', { class: 'stats' }, stat('Cost', fmt(hull.cost) + ' pts'), stat('Slots', hull.slots), stat('Integrity', hull.integrity), stat('Visibility', fmt(hull.visibility))),
              act('Buy ' + hull.name, {
                cls: 'btn-primary', fk: 'buy-' + hull.id, reason: can.ok ? null : can.reason,
                onclick: () => {
                  const r = F().buyHull(crafts(), hull.id, budget(), 'c' + lobby.nextId);
                  if (!r.ok) { announce(r.reason); return; }
                  lobby.nextId++; setCrafts(r.crafts); lobby.selected = r.craft.id;
                  announce('Bought ' + hull.name + ' as craft ' + r.crafts.length + '. ' + fmt(F().fleetState(r.crafts, budget()).remaining) + ' points left.');
                  render('buy-' + hull.id);
                }
              }));
          })));
      }

      function roster() {
        const list = crafts();
        return h('section', { class: 'panel', 'aria-labelledby': 'h-roster' },
          h('h2', { id: 'h-roster' }, 'Roster (' + list.length + ' of ' + D().rules.maxFleet + ')'),
          h('p', { class: 'hint' }, 'Order matters. The left-most craft has the highest authority when allies give conflicting commands.'),
          list.length
            ? h('ol', { class: 'roster' }, list.map((c, i) => {
                const sel = c.id === lobby.selected;
                return h('li', null, h('button', {
                  type: 'button', class: 'roster-item' + (sel ? ' sel' : ''), 'aria-pressed': sel ? 'true' : 'false', 'data-fk': 'r-' + c.id,
                  onclick: () => { lobby.selected = c.id; render('r-' + c.id); }
                },
                h('span', { class: 'rank' }, '#' + F().authorityRank(i)),
                h('span', { class: 'rname' }, hullOf(c).name),
                h('span', { class: 'rmeta' }, fmt(craftCost(c)) + ' pts'),
                h('span', { class: 'rmeta' }, c.equipment.length ? c.equipment.map(eqName).join(', ') : 'No equipment'),
                i === 0 ? h('span', { class: 'tag' }, 'Highest authority') : null,
                hasWeapon(c) ? null : h('span', { class: 'tag warn' }, 'No weapon')));
              }))
            : h('p', { class: 'empty' }, 'No craft yet. Buy a hull in the shipyard to begin.'));
      }

      function behaviourControls(c) {
        const info = D().behaviour.labels;
        const select = cat => {
          const id = 'sel-' + cat, hint = h('p', { class: 'hint', id: id + '-hint' }, info[cat].options[c.config[cat]].hint);
          const sel = h('select', {
            id, 'data-fk': id, 'aria-describedby': id + '-hint',
            onchange: () => {
              const r = F().setBehaviour(crafts(), c.id, { [cat]: sel.value });
              if (!r.ok) return;
              setCrafts(r.crafts);
              hint.textContent = info[cat].options[sel.value].hint;
              if (cat === 'firing') thrRow.hidden = sel.value !== 'fire_at_hit_chance';
              announce(info[cat].title + ' set to ' + info[cat].options[sel.value].label + '.');
            }
          }, D().behaviour[cat].map(o => h('option', { value: o, selected: o === c.config[cat] }, info[cat].options[o].label)));
          return [h('label', { for: id, class: 'label' }, info[cat].title), sel, hint];
        };

        // The X of "Fire at Hit Chance X": only shown for that criterion; an invalid entry is not saved.
        const err = h('p', { class: 'error', id: 'thr-error', hidden: true });
        const thr = h('input', {
          type: 'number', id: 'thr', 'data-fk': 'thr', inputmode: 'numeric', min: D().behaviour.fireThreshold.min, max: D().behaviour.fireThreshold.max, step: 1,
          value: c.config.fireThreshold, 'aria-describedby': 'thr-hint thr-error',
          onchange: () => {
            const p = F().parseThreshold(thr.value);
            if (p.ok) {
              setCrafts(F().setBehaviour(crafts(), c.id, { fireThreshold: p.value }).crafts);
              err.hidden = true; thr.setAttribute('aria-invalid', 'false'); announce('Fires at ' + p.value + ' percent hit chance or better.');
            } else {
              const kept = crafts().find(x => x.id === c.id).config.fireThreshold;
              err.textContent = p.error + ' Keeping ' + kept + '%.'; err.hidden = false; thr.setAttribute('aria-invalid', 'true');
            }
          }
        });
        const thrRow = h('div', { class: 'thr', hidden: c.config.firing !== 'fire_at_hit_chance' },
          h('label', { for: 'thr', class: 'label' }, 'Fire when hit chance reaches (%)'), thr,
          h('p', { class: 'hint', id: 'thr-hint' }, 'Whole percent, ' + D().behaviour.fireThreshold.min + ' to ' + D().behaviour.fireThreshold.max + '. Below it the craft aims and waits.'), err);

        // Allow jumps: a per-craft on / off switch (default off). Off = the craft always moves directly.
        const jumpInfo = D().behaviour.jumpsLabel, jumpHint = h('p', { class: 'hint', id: 'jumps-hint' }, jumpInfo.hint);
        const jumpBox = h('input', {
          type: 'checkbox', id: 'jumps', 'data-fk': 'jumps', 'aria-describedby': 'jumps-hint', checked: c.config.jumps === true,
          onchange: () => {
            const r = F().setBehaviour(crafts(), c.id, { jumps: jumpBox.checked });
            if (!r.ok) { jumpBox.checked = c.config.jumps === true; return; }
            setCrafts(r.crafts); announce('Jumps ' + (jumpBox.checked ? 'allowed' : 'disabled') + ' for this craft.');
          }
        });
        const jumpRow = h('div', { class: 'jumps' }, h('label', { for: 'jumps', class: 'label check' }, jumpBox, ' ' + jumpInfo.title), jumpHint);
        return h('fieldset', { class: 'orders' }, h('legend', null, 'Orders'),
          select('targeting'), select('firing'), thrRow, select('movement'), jumpRow, select('commands'));
      }

      function equipmentControls(c, i) {
        const hull = hullOf(c), used = slotsUsed(c);
        const cells = Array.from({ length: hull.slots }, (_, k) => h('span', { class: 'cell' + (k < used ? ' full' : '') }));
        const detail = e => e.type === 'weapon'
          ? 'Impact ' + e.impact + ', best range ' + fmt(e.preferredRange) + ', max ' + fmt(e.maxRange)
          : 'Strength ' + e.strength + ', integrity ' + e.integrity;
        return h('div', { class: 'equip' },
          h('h3', null, 'Equipment'),
          h('p', { class: 'slots' }, h('span', { class: 'cells', 'aria-hidden': 'true' }, cells), used + ' of ' + plural(hull.slots, 'slot') + ' used'),
          c.equipment.length
            ? h('ul', { class: 'installed' }, c.equipment.map((id, k) => h('li', null, h('span', null, eqName(id) + ' (' + plural(D().equipment[id].slots, 'slot') + ', ' + D().equipment[id].cost + ' pts)'),
                h('button', {
                  type: 'button', class: 'btn btn-sm', 'data-fk': 'rm-' + k, 'aria-label': 'Remove ' + eqName(id) + ' from craft ' + (i + 1),
                  onclick: () => { setCrafts(F().removeEquipment(crafts(), c.id, k).crafts); announce(eqName(id) + ' removed and refunded.'); render('add-' + id); }
                }, 'Remove'))))
            : h('p', { class: 'empty' }, 'Nothing installed.'),
          h('ul', { class: 'cards small' }, Object.values(D().equipment).map(e => {
            const can = F().canAddEquipment(crafts(), c.id, e.id, budget());
            return h('li', { class: 'card' }, h('h4', null, e.name),
              h('p', { class: 'rmeta' }, plural(e.slots, 'slot') + ' \u00b7 ' + e.cost + ' pts'), h('p', { class: 'rmeta' }, detail(e)),
              act('Add ' + e.name, {
                cls: 'btn-sm', fk: 'add-' + e.id, aria: 'Add ' + e.name + ' to craft ' + (i + 1), reason: can.ok ? null : can.reason,
                onclick: () => { setCrafts(F().addEquipment(crafts(), c.id, e.id, budget()).crafts); announce(e.name + ' added.'); render('add-' + e.id); }
              }));
          })));
      }

      function editor() {
        const list = crafts(), i = list.findIndex(c => c.id === lobby.selected);
        if (i < 0) return h('section', { class: 'panel editor', 'aria-labelledby': 'h-edit' }, h('h2', { id: 'h-edit' }, 'Craft settings'),
          h('p', { class: 'empty' }, list.length ? 'Select a craft in the roster to equip it and set its orders.' : 'Buy a hull to equip it and set its orders.'));
        const c = list[i], move = (d, fk) => {
          const r = F().moveCraft(crafts(), c.id, d);
          if (!r.ok) return;
          setCrafts(r.crafts); announce('Craft moved to position ' + (r.index + 1) + '.'); render(fk);
        };
        const L = F().moveCraft(list, c.id, -1), Rr = F().moveCraft(list, c.id, 1);
        return h('section', { class: 'panel editor', 'aria-labelledby': 'h-edit' },
          h('h2', { id: 'h-edit' }, 'Craft ' + F().authorityRank(i) + ': ' + hullOf(c).name),
          h('p', { class: 'hint' }, 'Authority rank ' + F().authorityRank(i) + (i === 0 ? ' (highest). ' : '. ') + fmt(craftCost(c)) + ' points.'),
          equipmentControls(c, i),
          behaviourControls(c),
          h('div', { class: 'row-actions' },
            act('Move left', { cls: 'btn-sm', fk: 'mv-l', aria: 'Move craft ' + (i + 1) + ' left, more authority', reason: L.ok ? null : L.reason, onclick: () => move(-1, 'mv-l') }),
            act('Move right', { cls: 'btn-sm', fk: 'mv-r', aria: 'Move craft ' + (i + 1) + ' right, less authority', reason: Rr.ok ? null : Rr.reason, onclick: () => move(1, 'mv-r') }),
            act('Copy craft', {
              cls: 'btn-sm', fk: 'copy', reason: (() => { const x = F().cloneCraft(list, c.id, budget(), 'probe'); return x.ok ? null : x.reason; })(),
              onclick: () => { const r = F().cloneCraft(crafts(), c.id, budget(), 'c' + lobby.nextId); if (!r.ok) return; lobby.nextId++; setCrafts(r.crafts); lobby.selected = r.craft.id; announce('Craft copied.'); render('copy'); }
            }),
            act('Sell craft', {
              cls: 'btn-sm btn-danger', fk: 'sell',
              onclick: () => {
                const r = F().sellCraft(crafts(), c.id); setCrafts(r.crafts);
                const next = r.crafts[Math.min(r.index, r.crafts.length - 1)];
                lobby.selected = next ? next.id : null; announce('Craft sold. Full refund.');
                render(next ? 'r-' + next.id : 'buy-' + c.hull);
              }
            })));
      }

      function build() {
        const p = player(), ok = F().canLaunch(crafts(), budget());
        return h('div', null,
          h('h2', { 'data-stage': true, tabindex: '-1', class: 'stage' }, p.name + ': build your fleet'),
          budgetBar(),
          h('div', { class: 'lobby-grid' }, h('div', { class: 'col' }, shipyard(), roster()), editor()),
          h('div', { class: 'actions' },
            act('Review fleet', { cls: 'btn-primary', fk: 'review', reason: ok.ok ? null : ok.errors[0], onclick: () => go('review', 'stage', 'Reviewing ' + p.name + "'s fleet.") }),
            lobby.active === 0 ? h('a', { class: 'btn btn-link', href: '#/match', onclick: () => STS.resetSession(true) }, 'Back to match configuration') : null,
            h('a', { class: 'btn btn-link', href: '#/menu' }, 'Exit to main menu')));
      }

      // ---------------------------------------------------------------- review
      const label = (cat, o) => D().behaviour.labels[cat].options[o].label;
      function review() {
        const p = player(), list = crafts(), s = F().fleetState(list, budget()), ok = F().canLaunch(list, budget()), warns = F().fleetWarnings(list);
        const last = lobby.active >= lobby.humans.length - 1;
        const nextName = last ? null : match.players.find(x => x.id === lobby.humans[lobby.active + 1]).name;
        const aiOpp = match.players.find(x => x.kind === 'ai');
        const firing = c => c.config.firing === 'fire_at_hit_chance' ? 'Fire at hit chance \u2265 ' + c.config.fireThreshold + '%' : label('firing', c.config.firing);
        const row = (c, i) => h('tr', null,
          h('th', { scope: 'row' }, '#' + F().authorityRank(i)), h('td', null, hullOf(c).name),
          h('td', null, c.equipment.length ? c.equipment.map(eqName).join(', ') : 'None'), h('td', { class: 'num' }, fmt(craftCost(c))),
          h('td', null, label('targeting', c.config.targeting)), h('td', null, firing(c)), h('td', null, label('movement', c.config.movement) + (c.config.jumps === true ? ' (jumps)' : '')), h('td', null, label('commands', c.config.commands)));
        return h('div', null,
          h('h2', { 'data-stage': true, tabindex: '-1', class: 'stage' }, 'Review ' + p.name + "'s fleet"),
          h('p', null, plural(s.count, 'craft') + ', ' + fmt(s.cost) + ' of ' + fmt(budget()) + ' points spent, ' + fmt(s.remaining) + ' left.'),
          h('div', { class: 'table-wrap' }, h('table', { class: 'review' },
            h('caption', { class: 'sr-only' }, p.name + "'s fleet in command order, highest authority first"),
            h('thead', null, h('tr', null, ['Rank', 'Hull', 'Equipment', 'Cost', 'Targeting', 'Firing', 'Movement', 'Commands'].map(x => h('th', { scope: 'col' }, x)))),
            h('tbody', null, list.map(row)))),
          ok.ok ? null : h('div', { class: 'error' }, ok.errors.map(e => h('p', null, e))),
          warns.length ? h('div', { class: 'warnings' }, h('h3', null, 'Worth a second look'), h('ul', null, warns.map(w => h('li', null, w.text)))) : null,
          !last ? h('p', { class: 'hint' }, 'Confirming locks this fleet and hides it. ' + nextName + ' then builds their own fleet.')
                : aiOpp ? h('p', { class: 'hint' }, 'The ' + aiOpp.name + ' builds its own fleet automatically before deployment.') : null,
          h('div', { class: 'actions' },
            act(last ? 'Launch match' : 'Confirm fleet and hand over to ' + nextName, {
              cls: 'btn-primary', fk: 'confirm', reason: ok.ok ? null : ok.errors[0],
              onclick: () => {
                const r = F().confirmFleet(lobby);
                if (!r.done) { Object.assign(lobby, r.lobby); announce(p.name + "'s fleet is locked in."); render('stage'); return; }
                STS.state.fleets = Object.fromEntries(match.players.map(x => [x.id, JSON.parse(JSON.stringify(lobby.rosters[x.id]))]));
                STS.navigate('/deploy');
              }
            }),
            h('button', { type: 'button', class: 'btn btn-link', 'data-fk': 'back-edit', onclick: () => go('build', 'review', 'Back to editing.') }, 'Continue editing'),
            h('a', { class: 'btn btn-link', href: '#/menu' }, 'Exit to main menu')));
      }

      // ---------------------------------------------------------------- handoff (hides the finished fleet)
      function handoff() {
        const prev = player(), nextName = match.players.find(x => x.id === lobby.humans[lobby.active + 1]).name;
        return h('div', { class: 'handoff' },
          h('h2', { 'data-stage': true, tabindex: '-1', class: 'stage' }, 'Pass the device to ' + nextName),
          h('p', null, prev.name + "'s fleet is locked in and hidden. " + nextName + ' now builds their own fleet with ' + fmt(match.players.find(x => x.id === lobby.humans[lobby.active + 1]).budget) + ' points.'),
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn btn-primary', 'data-fk': 'start-next', onclick: () => { Object.assign(lobby, F().startNextPlayer(lobby)); announce(nextName + ' is building.'); render('stage'); } }, 'I am ' + nextName + ': start building'),
            h('a', { class: 'btn btn-link', href: '#/menu' }, 'Exit to main menu')));
      }

      render();
      return 'Fleet lobby';
    }
  });
})();
