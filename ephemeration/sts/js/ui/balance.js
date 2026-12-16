/* Game balance screen (#/balance): download the balance the game is running now, upload a file to switch to it, or go back to the built-in values.
   The rules of the file and the way it is applied are in js/data/balance.js (a switch stores the file and reloads the page). Reached from the main menu only. */
(function () {
  'use strict';
  const { h } = STS.ui;
  const MAX_BYTES = 2 * 1024 * 1024;
  const fileName = name => 'sts-balance-' + (String(name).replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) || 'custom') + '.json';

  function save(obj, name) {                                          // a JSON file through a temporary link
    const url = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2) + '\n'], { type: 'application/json' }));
    const a = h('a', { href: url, download: fileName(name) }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  STS.registerScreen('balance', {
    title: 'Game balance',
    className: 'stub balance',
    mount(el) {
      const B = STS.balance, act = B.active;
      const status = h('p', { class: 'lead' }, act ? 'Running a custom balance: ' + act.name + ' (' + act.changed + ' values differ from the built-in ones).' : 'Running the built-in balance.');
      const warn = B.loadError ? h('p', { class: 'bal-error', role: 'alert' }, 'The stored balance could not be used and was removed (' + B.loadError + '). The built-in balance is running.') : null;
      const live = h('div', { class: 'bal-result', 'aria-live': 'polite' });

      const nameIn = h('input', { type: 'text', maxlength: '60', value: act ? act.name : 'My balance', 'aria-label': 'Name of the balance file' });
      const dl = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => save(B.exportFile(STS.data, nameIn.value || 'Custom balance'), nameIn.value) }, 'Download current balance', h('small', null, 'Combat stats, effect scaling, projectiles'));
      const dlDef = h('button', { type: 'button', class: 'btn', onclick: () => save(B.defaults, 'default') }, 'Download built-in balance', h('small', null, 'A template to edit'));

      let pending = null;
      const use = h('button', { type: 'button', class: 'btn btn-primary', hidden: true, onclick: () => {
        if (!B.store(pending)) { live.replaceChildren(h('p', { class: 'bal-error', role: 'alert' }, 'This browser does not let the game keep the file (local storage is blocked), so the balance cannot be switched.')); return; }
        location.hash = '#/menu'; location.reload();                  // the new balance is read when the scripts load
      } }, 'Use this balance (reloads the game)');
      const input = h('input', { type: 'file', accept: 'application/json,.json', 'aria-label': 'Balance file to upload', onchange: () => {
        pending = null; use.hidden = true; live.replaceChildren();
        const f = input.files && input.files[0]; if (!f) return;
        if (f.size > MAX_BYTES) { live.append(h('p', { class: 'bal-error', role: 'alert' }, 'The file is too large (limit 2 MB).')); return; }
        const rd = new FileReader();
        rd.onerror = () => live.append(h('p', { class: 'bal-error', role: 'alert' }, 'The file could not be read.'));
        rd.onload = () => {
          let file; try { file = JSON.parse(String(rd.result)); } catch (e) { live.append(h('p', { class: 'bal-error', role: 'alert' }, 'The file is not valid JSON: ' + e.message)); return; }
          const v = B.validate(file);
          if (!v.ok) { live.append(h('p', { class: 'bal-error', role: 'alert' }, 'This balance cannot be used (' + v.errors.length + (v.errors.length >= 25 ? '+' : '') + ' problems). Nothing was changed.'), h('ul', null, v.errors.map(m => h('li', null, m)))); return; }
          pending = file; use.hidden = false;
          const parts = Object.entries(v.bySection).map(([k, n]) => k + ': ' + n).join(', ');
          live.append(h('p', null, 'Valid balance "' + v.name + '": ' + v.changed + ' values differ from the built-in ones' + (parts ? ' (' + parts + ')' : '') + '.'));
        };
        rd.readAsText(f);
      } });

      const reset = h('button', { type: 'button', class: 'btn', disabled: !act, onclick: () => { B.clearStored(); location.hash = '#/menu'; location.reload(); } }, 'Back to the built-in balance', h('small', null, 'Reloads the game'));

      el.append(h('h1', null, 'Game balance'), status, warn,
        h('p', null, 'A balance file holds the combat stats of hulls, weapons and shields and the rules, how effects scale with the camera distance, and the look of projectiles. Download it, edit the numbers, upload it to play with them. Values that are missing from a file keep their built-in value.'),
        h('div', { class: 'bal-row' }, h('label', null, 'File name ', nameIn), dl, dlDef),
        h('div', { class: 'bal-row' }, h('label', null, 'Upload a balance ', input)),
        live, h('div', { class: 'bal-row' }, use, reset),
        h('a', { class: 'btn btn-link', href: '#/menu' }, 'Back to menu'));
      return 'Game balance';
    }
  });
})();
