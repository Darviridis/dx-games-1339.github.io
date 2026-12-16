/* Main menu (spec 3.1): Launch Match, Launch Demo, Glossary, 3D Testing Scene. */
(function () {
  'use strict';
  const { h } = STS.ui;

  // Static, trusted markup: an orbit, a ship leading its shot, and the launcher (the idea behind the demo scene).
  const EMBLEM = `
<svg class="emblem" viewBox="0 0 400 400" role="img" aria-label="A ship on a circular orbit and a launcher aiming ahead of it">
  <defs>
    <linearGradient id="trail" x1="0" x2="1"><stop offset="0" stop-color="#4fb8ff" stop-opacity="0"/><stop offset="1" stop-color="#4fb8ff" stop-opacity=".8"/></linearGradient>
  </defs>
  <circle cx="200" cy="200" r="120" fill="none" stroke="#2a3240" stroke-width="1.5"/>
  <circle cx="200" cy="200" r="60" fill="none" stroke="#1a212b" stroke-width="1.5" stroke-dasharray="3 7"/>
  <path d="M 52 338 L 306 163" stroke="#ffa63d" stroke-width="2" stroke-dasharray="10 8" fill="none"/>
  <circle cx="52" cy="338" r="15" fill="none" stroke="#ffa63d" stroke-width="3"/>
  <circle cx="52" cy="338" r="8" fill="none" stroke="#ffa63d" stroke-width="3"/>
  <g transform="translate(313 159) rotate(70)">
    <rect x="-70" y="-3" width="58" height="6" fill="url(#trail)"/>
    <rect x="-12" y="-7" width="24" height="14" rx="2" fill="#70829c" stroke="#a6bbd6" stroke-opacity=".6"/>
    <circle cx="-13" cy="0" r="4" fill="#4fb8ff"/>
  </g>
</svg>`;

  STS.registerScreen('menu', {
    title: '',
    className: 'menu',
    mount(el) {
      STS.resetSession();                                         // reaching the menu ends any match: nothing of it is kept
      const item = (label, hint, href, primary) =>
        h('li', null, h('a', { class: 'btn' + (primary ? ' btn-primary' : ''), href }, label, h('small', null, hint)));

      const copy = h('div', null,
        h('h1', null, 'Space Tactical Simulator'),
        h('p', { class: 'lead' }, 'Build a fleet, set its orders, deploy it, then watch it fight on its own.'),
        h('ul', { class: 'menu-list' },
          item('Launch Match', 'Build and deploy a fleet', '#/match', true),
          item('Launch Demo', 'A ready-made battle on a small map', '#/demo'),
          item('Game Balance', STS.balance && STS.balance.active ? 'Custom: ' + STS.balance.active.name : 'Download, upload or reset the balance', '#/balance'),
          item('Glossary', 'Coming soon', '#/coming/glossary'),
          item('3D Testing Scene', 'Coming soon', '#/coming/test3d')),
        h('p', { class: 'version' }, 'Version ' + STS.version));

      const art = h('div'); art.innerHTML = EMBLEM;
      el.append(copy, art.firstElementChild);
    }
  });
})();
