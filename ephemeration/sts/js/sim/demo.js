/* The demo (menu: Launch Demo): a pre-defined match start on the 2000 x 2000 Demo Arena with random craft positions and random craft loadouts.
   Pure and seeded (no DOM, no Math.random, no Date): the same seed always gives the same start, so a demo can be replayed and tested.
   Loaded after deploy.js. createBattle(seed) returns the same battle object that STS.deploy.buildBattle gives (STS.state.battle), plus demo: true and demoSeed.
     Two AI players, "Alpha" (team 0, left strip) and "Bravo" (team 1, right strip), each with the standard budget (1,000).
     Fleet: 4 to 7 craft (more fit when the roll favours cheap loadouts); every craft is a Firefly (about 2 in 3) or a Mole with a random legal loadout:
     at least one weapon, at most one shield, nothing above the slot count; the fleet never costs more than the budget.
     Orders: random targeting, firing (with a threshold 20 to 80), movement and command-listening mode; jumps are off (the new default).
     Positions: random inside the player's deployment strip, never overlapping a team mate, always fully inside the strip (resolvePosition); heading faces the enemy strip. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const D = () => STS.data;
  const pick = (r, list) => list[Math.floor(r() * list.length) % list.length];

  /** A random legal loadout for the hull: 1 to all slots, at least one weapon, at most one shield. */
  function loadout(r, hullId) {
    const hull = D().hulls[hullId], eq = D().equipment, weapons = Object.keys(D().weapons), shields = Object.keys(D().shields), out = [];
    let free = hull.slots;
    const fits = id => eq[id].slots <= free;
    const w = weapons.filter(fits); out.push(pick(r, w)); free -= eq[out[0]].slots;           // the first slot always takes a weapon (a Firefly's cheapest weapon fits in 1 slot)
    if (r() < 0.65) { const s = shields.filter(fits); if (s.length) { const id = pick(r, s); out.push(id); free -= eq[id].slots; } }
    while (free > 0 && r() < 0.8) { const o = weapons.filter(fits); if (!o.length) break; const id = pick(r, o); out.push(id); free -= eq[id].slots; }
    return out;
  }
  function orders(r) {
    const B = D().behaviour;
    return Object.assign(STS.fleet.defaultConfig(), { targeting: pick(r, B.targeting), firing: pick(r, B.firing), fireThreshold: 20 + Math.floor(r() * 13) * 5, movement: pick(r, B.movement), commands: pick(r, B.commands), jumps: false });
  }
  /** A roster of 4 to 7 random craft within `budget`. */
  function roster(r, budget) {
    const want = 4 + Math.floor(r() * 4), crafts = []; let spent = 0;
    for (let i = 0; i < want * 3 && crafts.length < want; i++) {
      const hull = r() < 0.65 ? 'firefly' : 'mole', c = { id: 'c' + (crafts.length + 1), hull, equipment: loadout(r, hull), config: orders(r) }, cost = STS.rules.validateCraft(c).cost;
      if (spent + cost > budget) continue;                                                // too expensive: roll another craft
      crafts.push(c); spent += cost;
    }
    return crafts;
  }
  /** Random non-overlapping spots in the strip of player `idx`. A craft that finds no room after many tries is left out (never happens with these sizes). */
  function place(r, map, idx, crafts) {
    const zone = STS.mapdef.deploymentZones(map)[idx], heading = STS.mapdef.startHeading(map, idx), placed = [];
    for (const c of crafts) {
      for (let t = 0; t < 60; t++) {
        const spot = STS.deploy.resolvePosition(zone, placed, c, { x: zone.x + r() * zone.w, y: zone.y + r() * zone.h });
        if (spot) { placed.push({ id: c.id, hull: c.hull, x: spot.x, y: spot.y, heading }); break; }
      }
    }
    return placed;
  }
  function createBattle(seed) {
    const r = STS.mapdef.rng(seed >>> 0), map = D().maps.demo, budget = D().rules.budget;
    const match = { mapId: map.id, players: [{ id: 'p1', name: 'Alpha', kind: 'ai', budget }, { id: 'p2', name: 'Bravo', kind: 'ai', budget }] };
    const rosters = {}, placements = {};
    match.players.forEach((p, i) => { rosters[p.id] = roster(r, budget); placements[p.id] = place(r, map, i, rosters[p.id]); rosters[p.id] = rosters[p.id].filter(c => placements[p.id].some(q => q.id === c.id)); });
    const battle = STS.deploy.buildBattle(match, map, { stage: 'done', ready: { p1: true, p2: true }, rosters, placements });
    return Object.assign(battle, { demo: true, demoSeed: seed >>> 0 });
  }
  STS.demo = { createBattle, loadout, orders, roster, place };
})(typeof globalThis !== 'undefined' ? globalThis : window);
