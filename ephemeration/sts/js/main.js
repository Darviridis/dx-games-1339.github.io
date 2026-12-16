/* Entry point: start the router once every screen has registered. */
if (STS.guard.failed) { /* a script did not load: the guard already replaced the page with the reason */ }
else if (!STS.start) STS.guard.fatal('The game files did not all load (js/core/app.js is missing). Check the connection and reload the page.');
else {
  try { STS.start(); }
  catch (e) { STS.guard.fatal('The game failed to start: ' + STS.guard.describe(e)); }
}
