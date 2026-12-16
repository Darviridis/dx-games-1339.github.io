/* The AI opponent (step 15, spec 1.3 and 13 item 7): a random but legal fleet for a budget, with coherent orders, and its automatic deployment.
   Pure and seeded: no DOM, no three.js, no Math.random, no Date. The same seed, budget and map always give the same fleet and the same positions.
   Loaded after deploy.js (it uses deploy's placement rules). Tunable numbers are in STS.data.deploy.ai.

   buildFleet(seed, budget, { mapId? })  -> roster [{ id: 'ai1', hull, equipment, config }] (array order = authority, 1 first)
     - Always legal: slots and shields respected, at most rules.maxFleet craft, never more than the budget. Any budget that pays for one hull gets at least one craft.
     - Every craft carries at least one weapon unless it cannot pay for one (then it is a bare hull, as a last resort).
     - Spending: it aims at deploy.ai.spendTarget of the budget (equipment is added to its craft first, then more craft are bought).
     - Orders are random, then made coherent: a craft only \"responds to commands\" when another craft of the fleet can give that kind of command
       (a target for targeting; a cover point, on a map that has cover, for movement), Take Cover is only used where cover exists, a "Fire at hit chance X"
       threshold is only chosen when the craft's weakest weapon can reach it (bestChance), and the craft
       with the highest authority always gives commands and decides for itself (spec 7: without a commander a team of followers never moves), and at most deploy.ai.maxFollowerShare of the craft wait for commands.
   deployFleet(map, playerIndex, roster, seed) -> placements [{ id, hull, x, y, heading }] in roster order, valid (STS.deploy.validatePlacements).
     Craft take the points of an even grid in the player's zone in random order, each moved a little by deploy.ai.deployJitter; heading faces the enemy zone. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const D = () => STS.data, A = () => STS.data.deploy.ai, R = () => STS.rules;
  const pick = (r, list) => list[Math.min(list.length - 1, Math.floor(r() * list.length))];
  const cost = c => R().validateCraft(c).cost;

  function weighted(r, list, weightOf) {
    const total = list.reduce((s, x) => s + weightOf(x), 0);
    let roll = r() * total;
    for (const x of list) { roll -= weightOf(x); if (roll < 0) return x; }
    return list[list.length - 1];
  }
  const eqList = type => Object.values(D().equipment).filter(e => e.type === type).sort((a, b) => a.cost - b.cost || a.id.localeCompare(b.id));   // fixed order: the seed alone decides
  const hullIds = () => Object.keys(D().hulls).sort();
  const hasCover = mapId => { const m = D().maps && D().maps.byId[mapId]; return !!(m && m.areas.some(a => a.type === 'asteroids')); };

  /** Equipment for one hull within `eb` points: a weapon first, maybe a shield, then maybe more weapons. [] when no weapon fits. */
  function loadout(r, hullId, eb) {
    const hull = D().hulls[hullId], out = [];
    let free = hull.slots;
    const fit = list => list.filter(e => e.slots <= free && e.cost <= eb);
    const take = e => { out.push(e.id); free -= e.slots; eb -= e.cost; };
    const w = fit(eqList('weapon'));
    if (!w.length) return out;
    take(pick(r, w));
    if (r() < A().shieldChance) { const s = fit(eqList('shield')); if (s.length) take(pick(r, s)); }
    while (free > 0 && r() < A().extraWeaponChance) { const o = fit(eqList('weapon')); if (!o.length) break; take(pick(r, o)); }
    return out;
  }

  /** The best hit chance (percent) this equipment can ever have: at point blank range (distance accuracy 100) against the least visible hull. The Medium Cannon
      reaches only 29.4 % against a Firefly, so "Fire at hit chance 40" would never let it shoot one. 100 when the craft has no weapon (nothing to fire). */
  function bestChance(equipment) {
    const vis = Math.min(...Object.values(D().hulls).map(h => h.visibility)), ws = equipment.map(e => D().equipment[e]).filter(e => e.type === 'weapon');
    return ws.length ? Math.min(...ws.map(w => R().visibilityAccuracy(vis, w.preferredVisibility))) : 100;
  }

  /** Random orders for one craft (the list of legal options comes from STS.data.behaviour). A hit chance threshold is only used when its weapons can reach it. */
  function orders(r, cover, equipment) {
    const B = D().behaviour, T = A().fireThreshold;
    const cap = Math.min(T.max, Math.floor(A().thresholdReach * bestChance(equipment || []) / T.step) * T.step), steps = Math.floor((cap - T.min) / T.step) + 1;
    const firing = pick(r, steps >= 1 ? B.firing : B.firing.filter(f => f !== 'fire_at_hit_chance')), draw = r();                  // draws are made in a fixed order (the seed decides)
    return Object.assign(STS.fleet.defaultConfig(), {
      targeting: pick(r, B.targeting), firing, fireThreshold: T.min + Math.floor(draw * Math.max(1, steps)) * T.step,
      movement: pick(r, B.movement.filter(m => cover || m !== 'take_cover')),
      commands: pick(r, B.commands.filter(c => cover || c !== 'highlight_cover')),
      jumps: r() < A().jumpChance
    });
  }

  /** Make the orders of a fleet coherent (see the header). Changes the crafts' configs in place; returns the fleet. */
  function cohere(r, crafts, cover) {
    const B = D().behaviour, giving = (c, kinds) => kinds.includes(c.config.commands);
    if (crafts.length && crafts[0].config.commands === 'none') crafts[0].config.commands = pick(r, B.commands.filter(c => c !== 'none' && (cover || c !== 'highlight_cover')));
    if (crafts.length) {                                          // the commander decides for itself; followers that wait for a command from a follower would wait for ever
      const c = crafts[0].config;
      if (c.targeting === 'respond_to_commands') c.targeting = pick(r, B.targeting.filter(t => t !== 'respond_to_commands'));
      if (c.movement === 'respond_to_commands') c.movement = pick(r, B.movement.filter(m => m !== 'respond_to_commands' && (cover || m !== 'take_cover')));
    }
    for (const kind of ['targeting', 'movement']) {               // keep the followers few: the lowest authority stay followers, the rest decide for themselves
      const allowed = Math.floor(A().maxFollowerShare * crafts.length);
      let seen = 0;
      for (let i = crafts.length - 1; i >= 0; i--) {
        const c = crafts[i].config;
        if (c[kind] !== 'respond_to_commands') continue;
        if (++seen > allowed) c[kind] = pick(r, B[kind].filter(m => m !== 'respond_to_commands' && (cover || m !== 'take_cover')));
      }
    }
    crafts.forEach((c, i) => {
      const others = crafts.filter((_, j) => j !== i);
      const canTarget = others.some(o => giving(o, ['highlight_target', 'highlight_aggression'])), canMove = cover && others.some(o => giving(o, ['highlight_cover']));
      if (c.config.targeting === 'respond_to_commands' && !canTarget) c.config.targeting = pick(r, B.targeting.filter(t => t !== 'respond_to_commands'));
      if (c.config.movement === 'respond_to_commands' && !canMove) c.config.movement = pick(r, B.movement.filter(m => m !== 'respond_to_commands' && (cover || m !== 'take_cover')));
    });
    return crafts;
  }

  function buildFleet(seed, budget, opts) {
    const r = STS.mapdef.rng(seed >>> 0), cover = hasCover(opts && opts.mapId), maxN = D().rules.maxFleet, crafts = [];
    const hulls = hullIds().sort((a, b) => D().hulls[a].cost - D().hulls[b].cost), weapons = eqList('weapon');
    const unitCost = h => D().hulls[h].cost + Math.min(...weapons.filter(w => w.slots <= D().hulls[h].slots).map(w => w.cost));   // a hull with its cheapest weapon
    const cheapest = Math.min(...hulls.map(unitCost));
    let spent = 0;
    const add = (hullId, equipment) => { const c = { id: A().idPrefix + (crafts.length + 1), hull: hullId, equipment, config: null }; crafts.push(c); spent += cost(c); };   // orders come last, when the equipment is final

    // 1. buy a planned number of craft, each within its share of what is left
    const most = Math.max(1, Math.min(maxN, Math.floor(budget / cheapest))), S = A().countShare;
    const want = Math.max(1, Math.min(most, Math.round(most * (S[0] + (S[1] - S[0]) * r()))));
    for (let i = 0; i < want; i++) {
      const left = budget - spent, reserve = (want - i - 1) * cheapest;
      const allow = Math.max(0, Math.min(left - reserve, left / (want - i) * (0.7 + 0.6 * r())));
      let ok = hulls.filter(h => unitCost(h) <= allow);
      if (!ok.length) ok = hulls.filter(h => unitCost(h) <= left);
      if (!ok.length) { if (crafts.length) break; ok = hulls.filter(h => D().hulls[h].cost <= left); if (!ok.length) break; }      // a bare hull only as the very first craft (better than no fleet); later the loop stops
      const hull = weighted(r, ok, h => A().hullWeights[h] || 1), hc = D().hulls[hull].cost;
      add(hull, loadout(r, hull, Math.max(0, Math.min(left - hc, Math.max(allow, unitCost(hull)) - hc))));   // equipment within this craft's share, never over what is left
    }
    // 2. spend what is left: extra equipment in free slots, then more craft
    const target = A().spendTarget * budget;
    for (let guard = 0; guard < 200 && spent < target; guard++) {
      const left = budget - spent, options = [];
      crafts.forEach((c, i) => {
        const v = R().validateCraft(c), free = D().hulls[c.hull].slots - v.slotsUsed, hasShield = c.equipment.some(e => D().equipment[e].type === 'shield');
        for (const e of Object.values(D().equipment)) if (e.slots <= free && e.cost <= left && !(e.type === 'shield' && hasShield) && (e.type === 'weapon' || c.equipment.some(q => D().equipment[q].type === 'weapon'))) options.push({ i, id: e.id });
      });
      if (options.length) { const o = pick(r, options.sort((a, b) => a.i - b.i || a.id.localeCompare(b.id))); crafts[o.i].equipment = crafts[o.i].equipment.concat(o.id); spent += D().equipment[o.id].cost; continue; }
      const h = hulls.filter(x => crafts.length < maxN && unitCost(x) <= left);
      if (!h.length) break;
      const hull = weighted(r, h, x => A().hullWeights[x] || 1);
      add(hull, loadout(r, hull, left - D().hulls[hull].cost));
    }
    crafts.forEach(c => { c.config = orders(r, cover, c.equipment); });
    return cohere(r, crafts, cover);
  }

  /** Placements for a roster in the zone of player `playerIndex` (see the header). Falls back to the plain default layout if the random one cannot be made valid. */
  function deployFleet(map, playerIndex, roster, seed) {
    const r = STS.mapdef.rng((seed >>> 0) ^ 0x5bd1e995), zone = STS.deploy.zoneOf(map, playerIndex), heading = STS.mapdef.startHeading(map, playerIndex), n = roster.length;
    if (!n) return [];
    const pts = STS.mapdef.layoutInZone(zone, n), order = pts.map((_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }          // Fisher-Yates
    const spacing = Math.sqrt(zone.w * zone.h / n), jit = A().deployJitter * spacing, placed = [];
    for (let i = 0; i < n; i++) {
      const c = roster[i], p = pts[order[i]], want = { x: p.x + (r() * 2 - 1) * jit, y: p.y + (r() * 2 - 1) * jit };
      const spot = STS.deploy.resolvePosition(zone, placed, c, want) || STS.deploy.resolvePosition(zone, placed, c, p);
      if (!spot) return STS.deploy.defaultLayout(map, playerIndex, roster);
      placed.push({ id: c.id, hull: c.hull, x: spot.x, y: spot.y, heading });
    }
    return STS.deploy.validatePlacements(zone, placed).ok ? placed : STS.deploy.defaultLayout(map, playerIndex, roster);
  }

  STS.ai = { buildFleet, deployFleet, loadout, orders, cohere, bestChance };
})(typeof globalThis !== 'undefined' ? globalThis : window);
