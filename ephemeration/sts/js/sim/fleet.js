/* Fleet building and lobby flow as pure functions (spec 3.4, 4, 5, 6, 7). No DOM, no three.js, no randomness.
   A craft is { id, hull, equipment: [equipmentId...], config: { targeting, firing, fireThreshold, movement, commands, jumps } }. jumps is a boolean (a new craft has it off: the data default is false; a missing value in older data still counts as true).
   A fleet is an array of crafts; the array order IS the command authority (index 0 = highest, spec 7).
   Every function returns new arrays/objects and never changes its input. Loaded after rules.js. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const D = () => STS.data, R = () => STS.rules, B = () => STS.data.behaviour;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const fmt = n => n.toLocaleString('en-US');
  const CONFIG_KEYS = ['targeting', 'firing', 'fireThreshold', 'movement', 'commands', 'jumps'];

  const defaultConfig = () => Object.assign({}, B().defaults);
  const authorityRank = index => index + 1;                      // 1 = highest authority
  const findIndex = (crafts, id) => crafts.findIndex(c => c.id === id);
  const replaceAt = (crafts, i, craft) => crafts.map((c, j) => j === i ? craft : c);
  const fleetCost = crafts => crafts.reduce((sum, c) => sum + R().validateCraft(c).cost, 0);

  /** Points spent, points left and craft count for one roster. */
  function fleetState(crafts, budget) {
    const cost = fleetCost(crafts);
    return { cost, remaining: budget - cost, count: crafts.length, max: D().rules.maxFleet };
  }

  // ---------- Hulls ----------
  function canBuyHull(crafts, hullId, budget) {
    if (!has(D().hulls, hullId)) return { ok: false, reason: 'Unknown hull.' };
    const hull = D().hulls[hullId], s = fleetState(crafts, budget);
    if (s.count >= s.max) return { ok: false, reason: 'The fleet is full (' + s.max + ' craft).' };
    if (hull.cost > s.remaining) return { ok: false, reason: 'Not enough points: ' + hull.name + ' costs ' + fmt(hull.cost) + ', ' + fmt(s.remaining) + ' left.' };
    return { ok: true };
  }

  /** Buy a hull. The new craft goes to the end of the roster (lowest authority). `id` is supplied by the caller. */
  function buyHull(crafts, hullId, budget, id) {
    const can = canBuyHull(crafts, hullId, budget);
    if (!can.ok) return { ok: false, reason: can.reason, crafts };
    if (crafts.some(c => c.id === id)) return { ok: false, reason: 'Duplicate craft id.', crafts };
    const craft = { id, hull: hullId, equipment: [], config: defaultConfig() };
    return { ok: true, crafts: crafts.concat([craft]), craft };
  }

  /** Remove a craft; its hull and equipment are refunded in full (the lobby is just editing). */
  function sellCraft(crafts, id) {
    const i = findIndex(crafts, id);
    if (i < 0) return { ok: false, reason: 'Unknown craft.', crafts };
    return { ok: true, crafts: crafts.filter(c => c.id !== id), index: i };
  }

  /** Copy a craft (hull, equipment, orders) and put the copy right behind the original. */
  function cloneCraft(crafts, id, budget, newId) {
    const i = findIndex(crafts, id);
    if (i < 0) return { ok: false, reason: 'Unknown craft.', crafts };
    const src = crafts[i], cost = R().validateCraft(src).cost, s = fleetState(crafts, budget);
    if (s.count >= s.max) return { ok: false, reason: 'The fleet is full (' + s.max + ' craft).', crafts };
    if (cost > s.remaining) return { ok: false, reason: 'Not enough points: a copy costs ' + fmt(cost) + ', ' + fmt(s.remaining) + ' left.', crafts };
    if (crafts.some(c => c.id === newId)) return { ok: false, reason: 'Duplicate craft id.', crafts };
    const copy = { id: newId, hull: src.hull, equipment: src.equipment.slice(), config: Object.assign({}, src.config) };
    return { ok: true, crafts: crafts.slice(0, i + 1).concat([copy], crafts.slice(i + 1)), craft: copy };
  }

  /** Move a craft by delta places (-1 = left = more authority). */
  function moveCraft(crafts, id, delta) {
    const i = findIndex(crafts, id);
    if (i < 0) return { ok: false, reason: 'Unknown craft.', crafts };
    const j = i + delta;
    if (j < 0) return { ok: false, reason: 'Already the highest authority.', crafts };
    if (j >= crafts.length) return { ok: false, reason: 'Already the lowest authority.', crafts };
    const out = crafts.slice(); out.splice(i, 1); out.splice(j, 0, crafts[i]);
    return { ok: true, crafts: out, index: j };
  }

  // ---------- Equipment ----------
  function canAddEquipment(crafts, craftId, equipId, budget) {
    const i = findIndex(crafts, craftId);
    if (i < 0) return { ok: false, reason: 'Unknown craft.' };
    if (!has(D().equipment, equipId)) return { ok: false, reason: 'Unknown equipment.' };
    const craft = crafts[i], hull = D().hulls[craft.hull], e = D().equipment[equipId], v = R().validateCraft(craft);
    const maxShields = D().rules.maxShieldsPerCraft;
    if (e.type === 'shield' && craft.equipment.filter(id => D().equipment[id].type === 'shield').length >= maxShields)
      return { ok: false, reason: 'A craft can carry at most ' + maxShields + ' shield' + (maxShields > 1 ? 's' : '') + '.' };
    const free = hull.slots - v.slotsUsed;
    if (e.slots > free) return { ok: false, reason: e.name + ' needs ' + e.slots + ' slot' + (e.slots > 1 ? 's' : '') + ', ' + free + ' free.' };
    const left = budget - fleetCost(crafts);
    if (e.cost > left) return { ok: false, reason: 'Not enough points: ' + e.name + ' costs ' + fmt(e.cost) + ', ' + fmt(left) + ' left.' };
    return { ok: true };
  }

  function addEquipment(crafts, craftId, equipId, budget) {
    const can = canAddEquipment(crafts, craftId, equipId, budget);
    if (!can.ok) return { ok: false, reason: can.reason, crafts };
    const i = findIndex(crafts, craftId);
    return { ok: true, crafts: replaceAt(crafts, i, Object.assign({}, crafts[i], { equipment: crafts[i].equipment.concat([equipId]) })) };
  }

  /** Remove the equipment at `slotIndex` of the craft's equipment list (refunded in full). */
  function removeEquipment(crafts, craftId, slotIndex) {
    const i = findIndex(crafts, craftId);
    if (i < 0) return { ok: false, reason: 'Unknown craft.', crafts };
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= crafts[i].equipment.length) return { ok: false, reason: 'Nothing to remove there.', crafts };
    return { ok: true, crafts: replaceAt(crafts, i, Object.assign({}, crafts[i], { equipment: crafts[i].equipment.filter((_, k) => k !== slotIndex) })) };
  }

  // ---------- Orders (spec 7) ----------
  /** Parse the X of "Fire at Hit Chance X" from a number or text: a whole percent inside the limits. */
  function parseThreshold(input) {
    const { min, max } = B().fireThreshold;
    const text = typeof input === 'number' ? (Number.isFinite(input) ? String(input) : 'x') : String(input == null ? '' : input).trim();
    if (text === '') return { ok: false, error: 'Enter a hit chance from ' + min + ' to ' + max + '.' };
    if (!/^\d+$/.test(text)) return { ok: false, error: 'Use a whole number, for example 60.' };
    const value = Number(text);
    if (value < min || value > max) return { ok: false, error: 'The hit chance must be from ' + min + ' to ' + max + '.' };
    return { ok: true, value };
  }

  function validateBehaviour(cfg) {
    const errors = {};
    cfg = cfg || {};
    for (const k of ['targeting', 'firing', 'movement', 'commands']) if (!B()[k].includes(cfg[k])) errors[k] = 'Unknown option.';
    if (!Number.isInteger(cfg.fireThreshold) || !parseThreshold(cfg.fireThreshold).ok) errors.fireThreshold = parseThreshold(cfg.fireThreshold).error || 'Invalid hit chance.';
    if (cfg.jumps !== undefined && typeof cfg.jumps !== 'boolean') errors.jumps = 'Jumps must be on or off.';
    return { ok: !Object.keys(errors).length, errors };
  }

  /** Change some of a craft's orders. Unknown keys are ignored; invalid values are refused and nothing changes. */
  function setBehaviour(crafts, craftId, patch) {
    const i = findIndex(crafts, craftId);
    if (i < 0) return { ok: false, errors: { craft: 'Unknown craft.' }, crafts };
    const clean = {};
    for (const k of CONFIG_KEYS) if (patch && has(patch, k)) clean[k] = patch[k];
    const config = Object.assign({}, crafts[i].config, clean), v = validateBehaviour(config);
    if (!v.ok) return { ok: false, errors: v.errors, crafts };
    return { ok: true, crafts: replaceAt(crafts, i, Object.assign({}, crafts[i], { config })) };
  }

  // ---------- Review ----------
  const hasWeapon = c => c.equipment.some(id => D().equipment[id].type === 'weapon');

  /** Things worth a second look. They never block launching. [{ craftId, text }] */
  function fleetWarnings(crafts) {
    const out = [];
    const allyDoes = (self, kinds) => crafts.some(o => o.id !== self.id && kinds.includes(o.config.commands));
    crafts.forEach((c, i) => {
      const n = 'Craft ' + authorityRank(i) + ' (' + D().hulls[c.hull].name + ')';
      if (!hasWeapon(c)) out.push({ craftId: c.id, text: n + ' has no weapon, so it cannot attack.' });
      if (c.config.targeting === 'respond_to_commands' && !allyDoes(c, ['highlight_target', 'highlight_aggression']))
        out.push({ craftId: c.id, text: n + ' responds to target commands, but no other craft gives them. It will have no target.' });
      if (c.config.movement === 'respond_to_commands' && !allyDoes(c, ['highlight_cover']))
        out.push({ craftId: c.id, text: n + ' responds to movement commands, but no other craft gives them. It will stand idle.' });
    });
    return out;
  }

  /** Can this roster be confirmed? At least one craft, inside budget, every craft valid. */
  function canLaunch(crafts, budget) {
    const errors = [];
    if (!crafts.length) errors.push('Buy at least one craft.');
    const v = R().validateFleet(crafts, budget);
    v.errors.forEach(e => errors.push(e));
    crafts.forEach((c, i) => { if (!validateBehaviour(c.config).ok) errors.push('Craft ' + authorityRank(i) + ' has invalid orders.'); });
    return { ok: !errors.length, errors };
  }

  // ---------- Lobby flow: each human builds in turn, the device is handed over, the last one launches ----------
  /** Fresh lobby for a match. Every player has a separate roster; only human players use the lobby (the AI builds its own fleet). */
  function createLobby(match) {
    return {
      key: JSON.stringify(match),
      humans: match.players.filter(p => p.kind === 'human').map(p => p.id),
      stage: 'build',                    // 'build' | 'review' | 'handoff'
      active: 0,                         // index into humans
      selected: null,                    // selected craft id
      nextId: 1,
      rosters: Object.fromEntries(match.players.map(p => [p.id, []]))
    };
  }
  /** The active human confirms their reviewed fleet. done = everyone has confirmed and the match can launch. */
  function confirmFleet(lobby) {
    if (lobby.active < lobby.humans.length - 1) return { done: false, lobby: Object.assign({}, lobby, { stage: 'handoff', selected: null }) };
    return { done: true, lobby };
  }
  /** The next human takes the device. */
  function startNextPlayer(lobby) {
    if (lobby.stage !== 'handoff' || lobby.active >= lobby.humans.length - 1) return lobby;
    return Object.assign({}, lobby, { stage: 'build', active: lobby.active + 1, selected: null });
  }

  STS.fleet = {
    defaultConfig, authorityRank, fleetCost, fleetState,
    canBuyHull, buyHull, sellCraft, cloneCraft, moveCraft,
    canAddEquipment, addEquipment, removeEquipment,
    parseThreshold, validateBehaviour, setBehaviour,
    fleetWarnings, canLaunch, createLobby, confirmFleet, startNextPlayer
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
