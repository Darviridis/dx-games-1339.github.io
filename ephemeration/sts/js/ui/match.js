/* Match Configuration screen (spec 3.3): battlefield, opponent, budget. Validation lives in STS.matchConfig (js/sim/match.js).
   Continue stores the result in STS.state.match and goes to #/lobby. */
(function () {
  'use strict';
  const { h } = STS.ui;
  const fmt = n => n.toLocaleString('en-US');

  /** A radio group of cards: real <input type="radio"> inside <label>, so keyboard (arrows) and screen readers work natively. */
  function choiceGroup(legend, name, options, selectedId, onChange) {
    const fs = h('fieldset', { class: 'field' }, h('legend', null, legend));
    const grid = h('div', { class: 'choices' });
    for (const o of options) {
      const input = h('input', { type: 'radio', name, value: o.id, id: name + '-' + o.id, checked: o.id === selectedId, onchange: () => onChange(o.id) });
      grid.append(h('label', { class: 'choice', for: input.id }, input,
        h('span', { class: 'choice-body' }, h('span', { class: 'choice-title' }, o.title), o.meta ? h('span', { class: 'choice-meta' }, o.meta) : null, h('span', { class: 'choice-hint' }, o.hint))));
    }
    fs.append(grid);
    return fs;
  }

  STS.registerScreen('match', {
    title: 'Match configuration',
    className: 'config',
    mount(el) {
      const D = STS.data, MC = STS.matchConfig, lim = D.rules.matchBudget;
      const cfg = MC.configFromMatch(STS.state.match);       // refilled when coming back from the lobby
      let touched = false;

      const summary = h('p', { class: 'summary' });
      const errorBox = h('p', { class: 'error', id: 'budget-error', hidden: true });
      const budget = h('input', {
        type: 'number', id: 'budget', name: 'budget', inputmode: 'numeric', min: lim.min, max: lim.max, step: lim.step,
        value: cfg.budget, required: true, 'aria-describedby': 'budget-hint budget-error',
        oninput: () => { cfg.budget = budget.value; if (touched) showBudget(); else refresh(); },
        onchange: () => { touched = true; showBudget(); }
      });

      function showBudget() {
        const r = MC.validateBudget(cfg.budget);
        errorBox.hidden = r.ok;
        errorBox.textContent = r.ok ? '' : r.error;
        budget.setAttribute('aria-invalid', r.ok ? 'false' : 'true');
        refresh();
        return r.ok;
      }

      function refresh() {
        const v = MC.validateMatchConfig(cfg);
        if (!v.ok) { summary.textContent = 'Fix the budget to continue.'; return; }
        const map = D.maps.byId[cfg.mapId];
        summary.textContent = map.name + ' (' + fmt(map.width) + ' x ' + fmt(map.height) + '), ' +
          v.match.players.map(p => p.name).join(' vs ') + ', ' + fmt(v.match.players[0].budget) + ' points each.';
      }

      const maps = choiceGroup('Battlefield', 'map', D.maps.list.map(m => ({
        id: m.id, title: m.name, meta: fmt(m.width) + ' x ' + fmt(m.height) + ' units', hint: m.description
      })), cfg.mapId, id => { cfg.mapId = id; previewLink.href = '#/battlefield/' + id; refresh(); });

      const opponents = choiceGroup('Opponent', 'opponent', Object.values(D.opponents).map(o => ({
        id: o.id, title: o.label, hint: o.hint
      })), cfg.opponent, id => { cfg.opponent = id; refresh(); });

      const reset = h('button', { type: 'button', class: 'btn btn-link', onclick: () => { budget.value = cfg.budget = D.rules.budget; touched = true; showBudget(); budget.focus(); } },
        'Reset to ' + fmt(D.rules.budget));

      const budgetField = h('div', { class: 'field' },
        h('label', { for: 'budget', class: 'label' }, 'Budget per player (points)'),
        h('div', { class: 'budget-row' }, budget, reset),
        h('p', { class: 'hint', id: 'budget-hint' }, 'Between ' + fmt(lim.min) + ' and ' + fmt(lim.max) + '. Every player gets the same amount to spend on hulls and equipment.'),
        errorBox);

      const previewLink = h('a', { class: 'btn btn-link', href: '#/battlefield/' + cfg.mapId }, 'Preview this map');

      const form = h('form', {
        class: 'config-form', novalidate: true,
        onsubmit: e => {
          e.preventDefault();
          touched = true;
          const v = MC.validateMatchConfig(cfg);
          showBudget();
          if (!v.ok) { if (v.errors.budget) budget.focus(); return; }
          STS.resetSession(true);                          // a confirmed configuration always starts a fresh lobby
          STS.state.match = v.match;
          STS.navigate('/lobby');
        }
      }, maps, opponents, budgetField, summary,
      h('div', { class: 'actions' },
        h('button', { type: 'submit', class: 'btn btn-primary' }, 'Continue to fleet lobby'),
        h('a', { class: 'btn btn-link', href: '#/menu' }, 'Back to menu'),
        previewLink));

      el.append(h('h1', null, 'Match configuration'),
        h('p', { class: 'lead' }, 'Choose where to fight, who you face and how many points each side can spend.'),
        form);
      refresh();
      return 'Match configuration';
    }
  });
})();
