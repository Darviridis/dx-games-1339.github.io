/* Loads the simulation (no screens, no three.js) into Node and returns the STS namespace.
   Same order as sts/index.html. load({ balance }) applies a balance file (the JSON of the Game Balance screen) the way the browser does:
   it is offered to balance.js as the stored file, so it is validated first and a bad file stops the run with the reason.
   One balance per process (Node caches modules). */
'use strict';
const path = require('path');
const SRC = path.join(__dirname, '..', 'sts', 'js');

function load(opts) {
  const o = opts || {};
  if (globalThis.STS && globalThis.STS.runner) {
    if (o.balance) throw new Error('The simulation is already loaded; one balance file per process.');
    return globalThis.STS;
  }
  if (o.balance) {
    const text = JSON.stringify(o.balance);
    globalThis.localStorage = { getItem: k => k === 'sts.balance' ? text : null, setItem() {}, removeItem() {} };
  }
  const req = f => require(path.join(SRC, f));
  req('data/catalog.js'); req('data/maps.js'); req('data/balance.js');
  if (o.balance && STS.balance.loadError) throw new Error('The balance file was refused: ' + STS.balance.loadError);
  for (const f of ['sim/rules.js', 'sim/match.js', 'sim/fleet.js', 'sim/mapdef.js', 'view/shipModel.js', 'sim/deploy.js', 'sim/ai.js', 'sim/world.js', 'sim/weapons.js',
    'sim/environment.js', 'sim/damage.js', 'sim/commands.js', 'sim/behaviour.js', 'sim/observe.js', 'sim/clock.js', 'sim/runner.js']) req(f);
  delete globalThis.localStorage;
  return globalThis.STS;
}
module.exports = { load };
