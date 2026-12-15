/* Core: global namespace, tiny DOM helper, screen registry and hash router.
   Hash routes (#/menu, #/coming/demo) work on GitHub Pages without server config. */
(function () {
  'use strict';

  const STS = window.STS = Object.assign(window.STS || {}, { version: '0.8.1 (step 8b)', screens: {}, ui: {}, state: { match: null } });   // merge: data and rules scripts may have created it first
  /** Forget everything about the match being set up or played: the configuration, the lobby (fleets under construction), the launched fleets, the deployment and the battle.
      keepMatch = true keeps only the match configuration (the configuration screen refills from it when the player steps back). Called when the menu is reached (every exit
      from a match, and the end of one), when the lobby is left backwards, and when a new configuration is confirmed, so a new match never resumes an old one. */
  STS.resetSession = keepMatch => {
    const S = STS.state;
    S.lobby = null; S.fleets = null; S.deployment = null; S.battle = null;
    if (!keepMatch) S.match = null;
  };

  let current = null;                       // { name, screen } currently mounted

  /** h('div', {class:'x', onclick: fn}, 'text', childNode) -> HTMLElement */
  STS.ui.h = function (tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  };

  /** A screen is { title, mount(el, params), unmount?() }. */
  STS.registerScreen = (name, screen) => { STS.screens[name] = screen; };

  STS.navigate = path => {
    if (location.hash === '#' + path) route();   // same route: re-mount instead of ignoring the click
    else location.hash = path;
  };

  function parse() {
    const [name, ...params] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    return { name: name || 'menu', params };
  }

  function route() {
    const { name, params } = parse();
    const screen = STS.screens[name];
    if (!screen) { STS.navigate('/menu'); return; }          // unknown route: back to the menu
    if (current && current.screen.unmount) current.screen.unmount();
    const app = document.getElementById('app');
    app.replaceChildren();
    const el = STS.ui.h('section', { class: 'screen ' + (screen.className || '') });
    app.append(el);
    const title = screen.mount(el, params) || screen.title;
    document.title = (title ? title + ' | ' : '') + 'Space Tactical Simulator';
    const heading = el.querySelector('h1');                  // move focus so keyboard and screen-reader users land on the new screen
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    current = { name, screen };
    window.scrollTo(0, 0);
  }

  STS.start = () => { addEventListener('hashchange', route); route(); };
})();
