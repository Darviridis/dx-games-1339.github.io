/* Core: global namespace, tiny DOM helper, screen registry and hash router.
   Hash routes (#/menu, #/coming/demo) work on GitHub Pages without server config. */
(function () {
  'use strict';

  const STS = window.STS = Object.assign(window.STS || {}, { version: '1.0.0 (step 16)', screens: {}, ui: {}, state: { match: null } });   // merge: data and rules scripts may have created it first
  /** Forget everything about the match being set up or played: the configuration, the lobby (fleets under construction), the launched fleets, the deployment and the battle.
      keepMatch = true keeps only the match configuration (the configuration screen refills from it when the player steps back). Called when the menu is reached (every exit
      from a match, and the end of one), when the lobby is left backwards, and when a new configuration is confirmed, so a new match never resumes an old one. */
  STS.resetSession = keepMatch => {
    const S = STS.state;
    S.lobby = null; S.fleets = null; S.deployment = null; S.battle = null; S.aiSeed = null;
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

  /** Show a graphics notice in a battlefield stage while the browser has taken the graphics context away (it comes back by itself most of the time).
      const n = STS.ui.graphicsNotice(stage, text);  n.lost() adds the message, n.restored() removes it. */
  STS.ui.graphicsNotice = (stage, text) => {
    let note = null;
    return {
      lost() { if (!note) { note = STS.ui.h('p', { class: 'bf-error', role: 'alert' }, text); stage.append(note); } },
      restored() { if (note) { note.remove(); note = null; } }
    };
  };

  function route() {
    const { name, params } = parse();
    const screen = STS.screens[name];
    if (!screen) { STS.navigate('/menu'); return; }          // unknown route: back to the menu
    if (current && current.screen.unmount) {
      try { current.screen.unmount(); } catch (e) { report(e, 'unmount ' + current.name); }   // a failing cleanup must not trap the player on the old screen
    }
    current = null;
    const app = document.getElementById('app');
    app.replaceChildren();
    const el = STS.ui.h('section', { class: 'screen ' + (screen.className || '') });
    app.append(el);
    current = { name, screen };                              // set before mounting: a screen that fails half way is still cleaned up by its unmount
    let title;
    try { title = screen.mount(el, params) || screen.title; }
    catch (e) {
      report(e, 'mount ' + name);
      el.className = 'screen screen-error';
      el.replaceChildren(
        STS.ui.h('h1', null, 'This screen could not be opened'),
        STS.ui.h('p', { role: 'alert' }, STS.guard ? STS.guard.describe(e) : String(e)),
        STS.ui.h('p', null, STS.ui.h('a', { class: 'btn btn-primary', href: '#/menu' }, 'Back to menu')));
      title = 'Error';
    }
    document.title = (title ? title + ' | ' : '') + 'Space Tactical Simulator';
    const heading = el.querySelector('h1');                  // move focus so keyboard and screen-reader users land on the new screen
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    window.scrollTo(0, 0);
  }
  const report = (e, source) => { if (STS.guard) STS.guard.report(e, source); else if (window.console) console.error(e); };

  STS.start = () => { addEventListener('hashchange', route); route(); };
})();
