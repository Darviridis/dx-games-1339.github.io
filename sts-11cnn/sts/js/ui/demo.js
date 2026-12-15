/* Demo screen (menu: Launch Demo): builds a random demo battle (STS.demo.createBattle) and goes straight to the combat screen.
   The route replaces itself in the history, so "back" from the combat screen does not start another demo. */
(function () {
  'use strict';
  STS.registerScreen('demo', {
    title: 'Demo',
    className: 'demo',
    mount() {
      STS.resetSession();
      STS.state.battle = STS.demo.createBattle((Date.now() ^ Math.floor(performance.now() * 1000)) >>> 0);   // a new random start every time
      location.replace(location.pathname + location.search + '#/combat');
    }
  });
})();
