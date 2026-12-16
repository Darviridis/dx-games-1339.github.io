/* Deployment as pure functions (spec 3.5). No DOM, no three.js, no randomness. Loaded after fleet.js, mapdef.js and shipModel.js.
   Placement: { id, hull, x, y, heading }  (craft id from the roster, map units, heading in radians, 0 = east).
   Footprint of a craft = the radius of its model (STS.shipModel.shipSpec). A craft must lie completely inside its player's deployment
   zone and may not overlap another craft of the same player (touching is fine). Asteroid and gas areas never block placement.
   A deployment is a plain object; every function returns a new one and never changes its input. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const D = () => STS.data;
  const EPS = 1e-9;
  const radiusOf = hull => STS.shipModel.shipSpec(hull).radius;
  const roundPt = p => ({ x: Math.round(p.x), y: Math.round(p.y) });
  const zoneOf = (map, playerIndex) => STS.mapdef.deploymentZones(map)[playerIndex];

  /** Move a point so a circle of radius r around it lies inside the zone. A zone too small for the circle centres it. */
  function clampToZone(zone, p, r) {
    const fit = (v, lo, size) => size < 2 * r ? lo + size / 2 : Math.min(lo + size - r, Math.max(lo + r, v));
    return { x: fit(p.x, zone.x, zone.w), y: fit(p.y, zone.y, zone.h) };
  }
  const circlesOverlap = (a, ra, b, rb) => Math.hypot(a.x - b.x, a.y - b.y) < ra + rb - EPS;
  const insideZone = (zone, p, r) => p.x - r >= zone.x - EPS && p.x + r <= zone.x + zone.w + EPS && p.y - r >= zone.y - EPS && p.y + r <= zone.y + zone.h + EPS;

  /** Check a list of placements against a zone. errors: [{ id, text }]. */
  function validatePlacements(zone, placements) {
    const errors = [], seen = new Set();
    placements.forEach((p, i) => {
      if (seen.has(p.id)) errors.push({ id: p.id, text: 'Craft ' + (i + 1) + ' appears twice.' }); seen.add(p.id);
      if (!insideZone(zone, p, radiusOf(p.hull))) errors.push({ id: p.id, text: 'Craft ' + (i + 1) + ' is not completely inside the deployment zone.' });
      for (let j = i + 1; j < placements.length; j++) {
        const q = placements[j];
        if (circlesOverlap(p, radiusOf(p.hull), q, radiusOf(q.hull))) errors.push({ id: p.id, text: 'Craft ' + (i + 1) + ' overlaps craft ' + (j + 1) + '.' });
      }
    });
    return { ok: !errors.length, errors };
  }

  /** The valid whole-unit point nearest to p (positions are whole map units), or null. Rounding alone can leave a circle 0.1 outside the zone
      or touching a neighbour, so the points around p are tried (rounded, floor, ceiling) and the closest valid one wins. */
  function wholeSpot(zone, others, craft, p) {
    const r = radiusOf(craft.hull), opts = v => [...new Set([Math.round(v), Math.floor(v), Math.ceil(v)])];
    let best = null, bestD = Infinity;
    for (const x of opts(p.x)) for (const y of opts(p.y)) {
      const q = { x, y };
      if (!insideZone(zone, q, r) || others.some(o => circlesOverlap(q, r, o, radiusOf(o.hull)))) continue;
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < bestD) { best = q; bestD = d; }
    }
    return best;
  }

  /** The nearest valid spot for a craft that should go to `desired`: clamp into the zone, push out of overlaps, round to whole units.
      Returns { x, y } or null when there is no room there (the caller keeps the old position). `others` are the other craft of the player. */
  function resolvePosition(zone, others, craft, desired) {
    const r = radiusOf(craft.hull);
    let p = clampToZone(zone, desired, r);
    for (let pass = 0; pass < 24; pass++) {
      let moved = false;
      for (const o of others) {
        const ro = radiusOf(o.hull), need = r + ro;
        const dx = p.x - o.x, dy = p.y - o.y, d = Math.hypot(dx, dy);
        if (d < need - EPS) {
          const ux = d > EPS ? dx / d : 1, uy = d > EPS ? dy / d : 0;          // straight away from the other craft (east if exactly on top of it)
          p = clampToZone(zone, { x: o.x + ux * (need + 0.01), y: o.y + uy * (need + 0.01) }, r);
          moved = true;
        }
      }
      if (!moved) return wholeSpot(zone, others, craft, p);
    }
    return null;
  }

  /** Heading from a point towards the centre of a zone. */
  const headingToZone = (zone, p) => Math.atan2(zone.y + zone.h / 2 - p.y, zone.x + zone.w / 2 - p.x);

  /** Default layout for a roster: evenly spaced inside the player's zone, facing the enemy, in roster order (top row first). */
  function defaultLayout(map, playerIndex, crafts) {
    const zone = zoneOf(map, playerIndex), pts = STS.mapdef.layoutInZone(zone, crafts.length), heading = STS.mapdef.startHeading(map, playerIndex);
    // layoutInZone fills from the bottom row; mirror it so craft #1 (highest authority) starts at the top of the zone
    return crafts.map((c, i) => Object.assign({ id: c.id, hull: c.hull, heading }, roundPt({ x: pts[i].x, y: zone.y + zone.h - (pts[i].y - zone.y) })));
  }

  /** The step 6 stand-in fleet for an AI opponent (kept as the fallback when STS.ai is not loaded; the AI of step 15 replaced it): the template craft the budget pays for, in order. When the equipped craft no longer
      fits, the bare hull is tried before stopping, so any legal budget (at least one hull) gets at least one craft. */
  function placeholderFleet(budget) {
    const T = D().deploy.aiPlaceholder, out = [], limit = Math.min(T.maxCount, D().rules.maxFleet);
    let spent = 0;
    for (const t of T.craft) {
      if (out.length >= limit) break;
      const make = equipment => ({ id: 'a' + (out.length + 1), hull: t.hull, equipment: equipment.slice(), config: STS.fleet.defaultConfig() });
      const pick = [make(t.equipment), make([])].find(c => spent + STS.rules.validateCraft(c).cost <= budget);
      if (!pick) break;
      spent += STS.rules.validateCraft(pick).cost; out.push(pick);
    }
    return out;
  }

  // ---------- deployment flow ----------
  /** A 32-bit number from text (the default AI seed when the caller gives none: the same match always gets the same AI fleet). */
  const hashText = text => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };

  /** Start a deployment. Every human places their own fleet in turn; an AI player gets its own fleet (STS.ai, step 15) and is placed automatically.
      opts.seed (a 32-bit number) decides the AI fleets and positions; the deploy screen passes a fresh one per match. Without it the seed comes from the match itself.
      An AI player whose roster was passed in `fleets` keeps it (it is placed by the AI too). Without STS.ai loaded the step 6 placeholder fleet is the fallback. */
  function createDeployment(match, fleets, map, opts) {
    const rosters = {}, placements = {}, ready = {}, key = JSON.stringify({ match, fleets });
    const seed = opts && opts.seed != null ? opts.seed >>> 0 : hashText(key);
    match.players.forEach((p, i) => {
      const given = fleets[p.id] && fleets[p.id].length ? fleets[p.id] : null, ai = p.kind === 'ai' && STS.ai, pseed = (seed + Math.imul(i + 1, 0x9E3779B1)) >>> 0;
      const roster = given || (p.kind === 'ai' ? (STS.ai ? STS.ai.buildFleet(pseed, p.budget, { mapId: map.id }) : placeholderFleet(p.budget)) : []);
      rosters[p.id] = JSON.parse(JSON.stringify(roster));
      placements[p.id] = ai ? STS.ai.deployFleet(map, i, roster, pseed) : defaultLayout(map, i, roster);
      ready[p.id] = p.kind === 'ai';                            // the AI is always ready
    });
    return {
      key, seed, mapId: map.id,
      humans: match.players.filter(p => p.kind === 'human').map(p => p.id),
      active: 0, stage: 'place',                                // 'place' | 'handoff' | 'done'
      selected: null, rosters, placements, ready,
      players: match.players.map(p => ({ id: p.id, name: p.name, kind: p.kind, budget: p.budget }))
    };
  }
  const activeId = dep => dep.humans[dep.active];
  const playerIndex = (dep, id) => dep.players.findIndex(p => p.id === id);
  const placementIndex = (dep, pid, craftId) => dep.placements[pid].findIndex(p => p.id === craftId);
  const withPlacements = (dep, pid, list) => Object.assign({}, dep, { placements: Object.assign({}, dep.placements, { [pid]: list }) });

  /** Move one craft towards `desired`. Returns { ok, dep, placement } or { ok: false, dep, reason } (nothing changes). Only before READY. */
  function movePlacement(dep, pid, craftId, desired, map) {
    const i = dep.stage === 'place' && pid === activeId(dep) ? placementIndex(dep, pid, craftId) : -1;
    if (i < 0) return { ok: false, dep, reason: 'That craft cannot be moved now.' };
    const list = dep.placements[pid], cur = list[i];
    const spot = resolvePosition(zoneOf(map, playerIndex(dep, pid)), list.filter((_, k) => k !== i), cur, desired);
    if (!spot) return { ok: false, dep, reason: 'There is no room for the craft there.' };
    const placement = Object.assign({}, cur, spot);
    return { ok: true, dep: withPlacements(dep, pid, list.map((p, k) => k === i ? placement : p)), placement };
  }
  /** Move one craft by dx, dy map units (the keyboard and the arrow buttons). */
  function nudgePlacement(dep, pid, craftId, dx, dy, map) {
    const i = placementIndex(dep, pid, craftId);
    if (i < 0) return { ok: false, dep, reason: 'Unknown craft.' };
    const cur = dep.placements[pid][i];
    return movePlacement(dep, pid, craftId, { x: cur.x + dx, y: cur.y + dy }, map);
  }
  /** Turn one craft to face the enemy zone. */
  function faceEnemy(dep, pid, craftId, map) {
    const i = placementIndex(dep, pid, craftId);
    if (i < 0 || dep.stage !== 'place' || pid !== activeId(dep)) return { ok: false, dep, reason: 'That craft cannot be turned now.' };
    const idx = playerIndex(dep, pid), enemy = zoneOf(map, 1 - idx), cur = dep.placements[pid][i];
    const placement = Object.assign({}, cur, { heading: headingToZone(enemy, cur) });
    return { ok: true, dep: withPlacements(dep, pid, dep.placements[pid].map((p, k) => k === i ? placement : p)), placement };
  }
  /** Back to the default layout for the active player. */
  function resetLayout(dep, pid, map) {
    if (dep.stage !== 'place' || pid !== activeId(dep)) return dep;
    return withPlacements(dep, pid, defaultLayout(map, playerIndex(dep, pid), dep.rosters[pid]));
  }
  const select = (dep, craftId) => Object.assign({}, dep, { selected: craftId });

  /** Can the active player press READY? */
  function canReady(dep, map) {
    if (dep.stage !== 'place') return { ok: false, errors: ['Nobody is deploying now.'] };
    const pid = activeId(dep), v = validatePlacements(zoneOf(map, playerIndex(dep, pid)), dep.placements[pid]);
    const errors = v.errors.map(e => e.text);
    if (!dep.placements[pid].length) errors.push('There is nothing to deploy.');
    return { ok: !errors.length, errors };
  }
  /** READY: lock the active player's positions. done = nobody is left to deploy and combat can start. */
  function markReady(dep, map) {
    const can = canReady(dep, map);
    if (!can.ok) return { ok: false, done: false, dep, errors: can.errors };
    const pid = activeId(dep), ready = Object.assign({}, dep.ready, { [pid]: true });
    if (dep.active < dep.humans.length - 1) return { ok: true, done: false, dep: Object.assign({}, dep, { ready, stage: 'handoff', selected: null }) };
    return { ok: true, done: true, dep: Object.assign({}, dep, { ready, stage: 'done', selected: null }) };
  }
  /** The next human takes the device. */
  function startNextPlayer(dep) {
    if (dep.stage !== 'handoff' || dep.active >= dep.humans.length - 1) return dep;
    return Object.assign({}, dep, { stage: 'place', active: dep.active + 1, selected: null });
  }

  /** The data combat starts from (step 7 reads it from STS.state.battle). null until everybody is ready.
      crafts keep roster order per player; authority 1 = highest. Craft ids are unique across the match ("p1-c3"). */
  function buildBattle(match, map, dep) {
    if (dep.stage !== 'done' || match.players.some(p => !dep.ready[p.id])) return null;
    const crafts = [];
    match.players.forEach((p, team) => dep.placements[p.id].forEach((pl, i) => {
      const src = dep.rosters[p.id].find(c => c.id === pl.id);
      crafts.push({
        id: p.id + '-' + pl.id, craftId: pl.id, owner: p.id, team, rosterIndex: i, authority: i + 1,
        hull: src.hull, equipment: src.equipment.slice(), config: Object.assign({}, src.config),
        x: pl.x, y: pl.y, heading: pl.heading, placeholder: p.kind === 'ai' && /^a\d+$/.test(pl.id)   // only the step 6 stand-in fleet (ids a1, a2, ...) counts as a placeholder
      });
    }));
    return {
      mapId: map.id, width: map.width, height: map.height, diagonal: Math.hypot(map.width, map.height),
      players: match.players.map((p, team) => ({ id: p.id, name: p.name, kind: p.kind, budget: p.budget, team })),
      crafts
    };
  }

  STS.deploy = {
    radiusOf, zoneOf, clampToZone, circlesOverlap, insideZone, validatePlacements, resolvePosition, headingToZone, defaultLayout, placeholderFleet, hashText,
    createDeployment, activeId, movePlacement, nudgePlacement, faceEnemy, resetLayout, select, canReady, markReady, startNextPlayer, buildBattle
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
