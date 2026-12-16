/* The headless balancing runner (step 15). Plays whole battles with no screen and counts what happened, so the economy and the rules can be tuned with numbers.
   Pure and seeded (no DOM, no three.js, no Math.random, no Date; a test stubs both to throw during a run). The Node command line is tools/balance.js.
   Loaded after observe.js. It builds battles through the same code the game uses (STS.ai, STS.deploy.buildBattle) and runs them with
   STS.sim.createWorld(battle, seed, { autonomy: true }) + STS.sim.step, draining the event queue every tick and deciding the result with STS.sim.outcome.

     runBattle(battle, seed, { maxSeconds })  -> one result (see below)
     makeBattle(mapId, budget, rosters, seed) -> battle data for two AI players; rosters = [roster for player 1, roster for player 2]
     batch(spec, hooks?)                      -> { spec, results, summary }: many matches of two sides. spec = { mapId, budget, matches, seed, maxSeconds,
                                                  sides: [side, side], swapSides }; a side is 'ai' (a new AI fleet every match), a roster (the same fleet every match)
                                                  or a function (seed, i) -> roster. swapSides (default true when both sides are fixed rosters) alternates which side
                                                  starts in the first deployment zone, so the map cannot favour one of them.
     parseFleet(text)                         -> a roster from text such as "7 firefly small_cannon small_shield ; 2 mole medium_cannon small_cannon small_shield"
     summarize(results), analyse(results, keys), wilson(wins, n), mixSeed(...parts), describeFleet(roster)

   A result: { seed, mapId, winner (team 0 | 1 | null), reason ('eliminated' | 'stalemate' | 'timeout'), time (simulated seconds), ticks,
               teams: [{ player, craft, cost, alive, armed, destroyed, valueLeft, shots, hits, byHull: { <hull>: { start, alive } },
                         shieldHits { deflected, penetrated, bypass }, hullHits, reactorHits, outcomes { damaged, disabled, destroyed, reactor_bloom } }],
               counts: { explosions, blooms, jumps, commands } }
   teams[t].shots / hits are the shots that team fired and how many of them were on target; shieldHits, hullHits, reactorHits and outcomes are what happened to that team's craft. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const sim = () => STS.sim, D = () => STS.data, R = () => STS.rules;
  const DEFAULT_MAX_SECONDS = 3600;

  /** A 32-bit number from several numbers (so the seed of match i, side k and so on never repeats and neighbours are unrelated). */
  function mixSeed(...parts) {
    let h = 0x9E3779B9;
    for (const p of parts) { h = Math.imul(h ^ (p >>> 0), 0x85EBCA6B); h ^= h >>> 13; h = Math.imul(h, 0xC2B2AE35); h ^= h >>> 16; }
    return h >>> 0;
  }

  const rosterCost = roster => roster.reduce((s, c) => s + R().validateCraft(c).cost, 0);
  const costOf = c => R().validateCraft(c).cost;

  /** Battle data for two AI players with the given rosters (array order = authority), placed by the AI in their zones. Same shape as STS.state.battle. */
  function makeBattle(mapId, budget, rosters, seed) {
    const map = D().maps.byId[mapId];
    if (!map) throw new Error('Unknown map: ' + mapId);
    const match = { mapId, players: [{ id: 'p1', name: 'Side 1', kind: 'ai', budget }, { id: 'p2', name: 'Side 2', kind: 'ai', budget }] };
    const r = { p1: rosters[0], p2: rosters[1] }, placements = {};
    match.players.forEach((p, i) => { placements[p.id] = STS.ai.deployFleet(map, i, r[p.id], mixSeed(seed, 100 + i)); });
    return STS.deploy.buildBattle(match, map, { stage: 'done', ready: { p1: true, p2: true }, rosters: r, placements });
  }

  /** Play one battle to its end (or to maxSeconds of simulated time). Always autonomous; the event queue is drained every tick. */
  function runBattle(battle, seed, opts) {
    const maxSeconds = opts && opts.maxSeconds > 0 ? opts.maxSeconds : DEFAULT_MAX_SECONDS;
    const world = sim().createWorld(battle, seed >>> 0, { autonomy: true }), teamCount = battle.players.length;
    const teams = battle.players.map((p, t) => ({
      player: p.id, craft: 0, cost: 0, alive: 0, armed: 0, destroyed: 0, valueLeft: 0, shots: 0, hits: 0, byHull: {},
      shieldHits: { deflected: 0, penetrated: 0, bypass: 0 }, hullHits: 0, reactorHits: 0, outcomes: { damaged: 0, disabled: 0, destroyed: 0, reactor_bloom: 0 }
    }));
    const value = new Map();
    for (const c of battle.crafts) {
      const t = teams[c.team], v = costOf(c);
      value.set(c.id, v); t.craft++; t.cost += v;
      (t.byHull[c.hull] = t.byHull[c.hull] || { start: 0, alive: 0 }).start++;
    }
    const counts = { explosions: 0, blooms: 0, jumps: 0, commands: 0 };
    const teamOf = id => { const c = world.byId.get(id); return c ? c.team : -1; };
    function tally(ev) {
      switch (ev.type) {
        case 'ShotFired': { const t = teams[teamOf(ev.shooterId)]; if (t) { t.shots++; if (ev.hit && !ev.hugeMiss) t.hits++; } break; }
        case 'ShieldHit': { const t = teams[teamOf(ev.targetId)]; if (t && t.shieldHits[ev.result] !== undefined) t.shieldHits[ev.result]++; break; }
        case 'ComponentHit': { const t = teams[teamOf(ev.targetId)]; if (t) { if (ev.component === 'reactor') t.reactorHits++; else t.hullHits++; if (ev.outcome && t.outcomes[ev.outcome] !== undefined) t.outcomes[ev.outcome]++; } break; }
        case 'CraftExploded': counts.explosions++; if (ev.kind === 'bloom') counts.blooms++; break;
        case 'JumpStarted': counts.jumps++; break;
        case 'CommandIssued': counts.commands++; break;
        default: break;
      }
    }
    const maxTicks = Math.ceil(maxSeconds / world.dt - 1e-9);
    let out = null;
    while (world.tick < maxTicks) {
      sim().step(world);
      for (const ev of world.events.drain()) tally(ev);
      out = sim().outcome(world);
      if (out) break;
    }
    for (const c of world.crafts) {
      const t = teams[c.team];
      if (c.condition === 'destroyed') { t.destroyed++; continue; }
      t.alive++; t.valueLeft += value.get(c.id); t.byHull[c.hull].alive++;
      if (c.systems.weapons && c.weapons.length) t.armed++;
    }
    return {
      seed: seed >>> 0, mapId: battle.mapId, winner: out ? out.winner : null, reason: out ? out.reason : 'timeout',
      time: world.tick * world.dt, ticks: world.tick, teams, counts
    };
  }

  // ---------- text fleets ----------
  /** "7 firefly small_cannon small_shield ; 2 mole medium_cannon small_cannon small_shield targeting=closest movement=charge": groups split by ';',
      each "N hull equipment... [key=value...]". Keys: targeting, firing, threshold, movement, commands, jumps. Returns { ok, roster?, errors }. */
  function parseFleet(text, idPrefix) {
    const errors = [], roster = [], prefix = idPrefix || 'f';
    String(text || '').split(';').map(g => g.trim()).filter(Boolean).forEach((group, gi) => {
      const tok = group.split(/[\s,]+/).filter(Boolean);
      let n = 1;
      if (/^\d+$/.test(tok[0])) n = parseInt(tok.shift(), 10);
      const hull = tok.shift(), eq = [], cfg = {};
      if (!hull || !D().hulls[hull]) { errors.push('Group ' + (gi + 1) + ': unknown hull "' + hull + '".'); return; }
      for (const t of tok) {
        const m = /^(\w+)=(.+)$/.exec(t);
        if (!m) { if (D().equipment[t]) eq.push(t); else errors.push('Group ' + (gi + 1) + ': unknown equipment "' + t + '".'); continue; }
        const key = m[1] === 'threshold' ? 'fireThreshold' : m[1], val = key === 'fireThreshold' ? Number(m[2]) : key === 'jumps' ? m[2] === 'true' : m[2];
        if (!['targeting', 'firing', 'fireThreshold', 'movement', 'commands', 'jumps'].includes(key)) { errors.push('Group ' + (gi + 1) + ': unknown setting "' + m[1] + '".'); continue; }
        if (['targeting', 'firing', 'movement', 'commands'].includes(key) && !D().behaviour[key].includes(val)) { errors.push('Group ' + (gi + 1) + ': "' + val + '" is not a ' + key + ' option.'); continue; }
        cfg[key] = val;
      }
      if (!(n >= 1 && n <= D().rules.maxFleet)) { errors.push('Group ' + (gi + 1) + ': the count must be 1 to ' + D().rules.maxFleet + '.'); return; }
      for (let i = 0; i < n; i++) roster.push({ id: prefix + (roster.length + 1), hull, equipment: eq.slice(), config: Object.assign(STS.fleet.defaultConfig(), cfg) });
    });
    if (!roster.length && !errors.length) errors.push('The fleet is empty.');
    if (roster.length > D().rules.maxFleet) errors.push('A fleet holds at most ' + D().rules.maxFleet + ' craft.');
    roster.forEach((c, i) => { const v = R().validateCraft(c); v.errors.forEach(e => errors.push('Craft ' + (i + 1) + ': ' + e)); });
    return errors.length ? { ok: false, errors } : { ok: true, roster, errors };
  }
  /** "7 x firefly (small_cannon + small_shield), 2 x mole (...)": runs of identical craft in order. */
  function describeFleet(roster) {
    const runs = [];
    for (const c of roster) {
      const k = c.hull + ' (' + (c.equipment.join(' + ') || 'bare') + ')', last = runs[runs.length - 1];
      if (last && last.k === k) last.n++; else runs.push({ k, n: 1 });
    }
    return runs.map(r => r.n + ' x ' + r.k).join(', ');
  }

  // ---------- batches ----------
  /** Wilson score interval for `wins` out of n (95% by default). [lo, hi] in 0..1; [0, 1] when n = 0. */
  function wilson(wins, n, z) {
    if (!n) return [0, 1];
    z = z || 1.96;
    const p = wins / n, z2 = z * z, d = 1 + z2 / n, c = p + z2 / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n));
    return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
  }
  const mean = xs => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
  const quantile = (sorted, q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;

  /** Run spec.matches battles. Match i uses seeds derived from spec.seed and i only, so any single match can be replayed. */
  function batch(spec, hooks) {
    const matches = spec.matches | 0, base = spec.seed >>> 0, budget = spec.budget || D().rules.budget, mapId = spec.mapId || D().maps.defaultId;
    const sides = spec.sides || ['ai', 'ai'], fixed = s => s !== 'ai' && typeof s !== 'function';
    const swap = spec.swapSides !== undefined ? !!spec.swapSides : (fixed(sides[0]) && fixed(sides[1]));
    const results = [];
    for (let i = 0; i < matches; i++) {
      const flip = swap && i % 2 === 1, rosters = sides.map((s, k) => s === 'ai' ? STS.ai.buildFleet(mixSeed(base, i, 1 + k), budget, { mapId }) : typeof s === 'function' ? s(mixSeed(base, i, 1 + k), i) : s);
      const order = flip ? [1, 0] : [0, 1];                         // order[team] = which side plays that team
      const battle = makeBattle(mapId, budget, [rosters[order[0]], rosters[order[1]]], mixSeed(base, i, 50));
      const res = runBattle(battle, mixSeed(base, i, 99), { maxSeconds: spec.maxSeconds });
      const sideOfTeam = order, teamOfSide = [order.indexOf(0), order.indexOf(1)];
      res.match = i; res.sideOfTeam = sideOfTeam;
      res.winnerSide = res.winner === null ? null : sideOfTeam[res.winner];
      res.sides = [res.teams[teamOfSide[0]], res.teams[teamOfSide[1]]];
      res.rosters = rosters;
      results.push(res);
      if (hooks && hooks.onMatch) hooks.onMatch(res, i);
    }
    return { spec: { mapId, budget, matches, seed: base, maxSeconds: spec.maxSeconds || DEFAULT_MAX_SECONDS, swapSides: swap }, results, summary: summarize(results) };
  }

  /** Totals for a list of results. Sides are the two entries of `sides` (A, B); teams are the two deployment zones (0 first). */
  function summarize(results) {
    const n = results.length, count = f => results.filter(f).length;
    const a = count(r => r.winnerSide === 0), b = count(r => r.winnerSide === 1), t0 = count(r => r.winner === 0), t1 = count(r => r.winner === 1);
    const draws = count(r => r.winner === null && r.reason === 'eliminated'), stale = count(r => r.reason === 'stalemate'), timeouts = count(r => r.reason === 'timeout');
    const undecided = n - a - b, times = results.map(r => r.time).sort((x, y) => x - y);
    const score = (w, l) => n ? (w + 0.5 * (n - w - l)) / n : 0;
    const side = k => {
      const rows = results.map(r => r.sides[k]), per = f => mean(rows.map(f));
      const hulls = {};
      for (const r of rows) for (const h of Object.keys(r.byHull)) { const o = hulls[h] = hulls[h] || { start: 0, alive: 0 }; o.start += r.byHull[h].start; o.alive += r.byHull[h].alive; }
      for (const h of Object.keys(hulls)) { hulls[h].start /= n || 1; hulls[h].alive /= n || 1; }
      return {
        craft: per(x => x.craft), cost: per(x => x.cost), alive: per(x => x.alive), armed: per(x => x.armed), valueLeft: per(x => x.valueLeft),
        shots: per(x => x.shots), hitRate: (() => { const s = rows.reduce((q, x) => q + x.shots, 0); return s ? rows.reduce((q, x) => q + x.hits, 0) / s : 0; })(),
        reactorHits: per(x => x.reactorHits), hullHits: per(x => x.hullHits), byHull: hulls,
        shieldHits: { deflected: per(x => x.shieldHits.deflected), penetrated: per(x => x.shieldHits.penetrated), bypass: per(x => x.shieldHits.bypass) },
        outcomes: { damaged: per(x => x.outcomes.damaged), disabled: per(x => x.outcomes.disabled), destroyed: per(x => x.outcomes.destroyed), reactor_bloom: per(x => x.outcomes.reactor_bloom) }
      };
    };
    return {
      matches: n, a, b, draws, stalemates: stale, timeouts, undecided,
      scoreA: score(a, b), ciA: wilson(a + 0.5 * (n - a - b), n), team0: t0, team1: t1, scoreTeam0: score(t0, t1), ciTeam0: wilson(t0 + 0.5 * (n - t0 - t1), n),
      time: { mean: mean(times), median: quantile(times, 0.5), p10: quantile(times, 0.1), p90: quantile(times, 0.9), min: times[0] || 0, max: times[times.length - 1] || 0 },
      sideA: n ? side(0) : null, sideB: n ? side(1) : null,
      counts: { explosions: mean(results.map(r => r.counts.explosions)), blooms: mean(results.map(r => r.counts.blooms)), jumps: mean(results.map(r => r.counts.jumps)), commands: mean(results.map(r => r.counts.commands)) }
    };
  }

  /** What predicts winning? For every side of every decided match one sample (feature value, score 1 / 0.5 / 0); the samples are cut into `buckets`
      equal-width groups per feature. Features: fleet size, points spent, share of points in each hull, share of craft with a shield, and the share
      of weapons that are of each type. Draws count 0.5. Returns [{ feature, buckets: [{ lo, hi, n, score }] }]. */
  function analyse(results, buckets) {
    const K = buckets || 3, rows = [];
    for (const r of results) for (let k = 0; k < 2; k++) {
      const roster = r.rosters[k], cost = rosterCost(roster), won = r.winnerSide === null ? (r.reason === 'timeout' ? null : 0.5) : (r.winnerSide === k ? 1 : 0);
      if (won === null) continue;
      const f = { 'craft count': roster.length, 'points spent': cost, 'share of craft with a shield': roster.filter(c => c.equipment.some(e => D().equipment[e].type === 'shield')).length / (roster.length || 1) };
      for (const h of Object.keys(D().hulls)) f['points in ' + h + ' hulls'] = roster.filter(c => c.hull === h).reduce((s, c) => s + D().hulls[h].cost, 0) / (cost || 1);
      const weapons = roster.flatMap(c => c.equipment).filter(e => D().equipment[e].type === 'weapon');
      for (const w of Object.keys(D().weapons)) f['share of weapons: ' + w] = weapons.filter(e => e === w).length / (weapons.length || 1);
      rows.push({ f, won });
    }
    const out = [];
    for (const feature of rows.length ? Object.keys(rows[0].f) : []) {
      const vals = rows.map(x => x.f[feature]), lo = Math.min(...vals), hi = Math.max(...vals);
      if (hi - lo < 1e-9) continue;
      const bs = Array.from({ length: K }, (_, i) => ({ lo: lo + (hi - lo) * i / K, hi: lo + (hi - lo) * (i + 1) / K, n: 0, wins: 0 }));
      for (const x of rows) { const i = Math.min(K - 1, Math.floor((x.f[feature] - lo) / (hi - lo) * K)); bs[i].n++; bs[i].wins += x.won; }
      out.push({ feature, buckets: bs.map(b => ({ lo: b.lo, hi: b.hi, n: b.n, score: b.n ? b.wins / b.n : null })) });
    }
    return out;
  }

  STS.runner = { runBattle, makeBattle, batch, summarize, analyse, wilson, mixSeed, parseFleet, describeFleet, rosterCost, DEFAULT_MAX_SECONDS };
})(typeof globalThis !== 'undefined' ? globalThis : window);
