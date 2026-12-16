/* Match configuration as pure functions (spec 3.3). No DOM, no three.js. Loaded after catalog.js and maps.js.
   Form input  : { mapId, opponent, budget }   (budget may be a number or the raw text of a field)
   Match state : { mapId, players: [{ id, name, kind, budget }] }   N players; the first version builds two. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const D = () => STS.data, fmt = n => n.toLocaleString('en-US');

  /** Diagonal of a map: the D that all movement speeds and jump ranges are derived from. */
  const mapDiagonal = map => Math.hypot(map.width, map.height);

  /** Default form values. */
  const defaultConfig = () => ({ mapId: D().maps.defaultId, opponent: 'human', budget: D().rules.budget });

  /** Validate a budget given as a number or as text. Whole points only, inside the configured limits. */
  function validateBudget(input) {
    const { min, max } = D().rules.matchBudget;
    const text = typeof input === 'number' ? (Number.isFinite(input) ? String(input) : 'x') : String(input == null ? '' : input).trim();
    if (text === '') return { ok: false, error: 'Enter a budget between ' + fmt(min) + ' and ' + fmt(max) + ' points.' };
    if (!/^\d+$/.test(text)) return { ok: false, error: 'Use whole numbers only, for example 1000.' };
    const value = Number(text);
    if (value < min) return { ok: false, error: 'The budget must be at least ' + fmt(min) + ' points (one Firefly hull).' };
    if (value > max) return { ok: false, error: 'The budget can be at most ' + fmt(max) + ' points.' };
    return { ok: true, value };
  }

  /** Validate the whole form. Returns { ok, errors: {mapId?, opponent?, budget?}, match } ; match only when ok. */
  function validateMatchConfig(cfg) {
    cfg = cfg || {};
    const errors = {};
    const map = D().maps.byId[cfg.mapId];
    const opp = Object.prototype.hasOwnProperty.call(D().opponents, cfg.opponent) ? D().opponents[cfg.opponent] : null;
    if (!map) errors.mapId = 'Choose a battlefield.';
    if (!opp) errors.opponent = 'Choose an opponent.';
    const b = validateBudget(cfg.budget);
    if (!b.ok) errors.budget = b.error;
    if (Object.keys(errors).length) return { ok: false, errors, match: null };
    return { ok: true, errors, match: buildMatch(map, opp, b.value) };
  }

  /** The stored match state. Every player gets the same budget; players are a list so more can be added later. */
  function buildMatch(map, opp, budget) {
    return {
      mapId: map.id,
      opponent: opp.id,
      players: [
        { id: 'p1', name: 'Player 1', kind: 'human', budget },
        { id: 'p2', name: opp.name, kind: opp.kind, budget }
      ]
    };
  }

  /** Form values that reproduce a stored match (used to refill the screen when the player comes back). */
  const configFromMatch = m => m ? { mapId: m.mapId, opponent: m.opponent, budget: m.players[0].budget } : defaultConfig();

  STS.matchConfig = { mapDiagonal, defaultConfig, validateBudget, validateMatchConfig, configFromMatch };
})(typeof globalThis !== 'undefined' ? globalThis : window);
