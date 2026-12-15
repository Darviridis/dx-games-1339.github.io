/* Behaviour layer (step 10; spec 7, 8.2 and 9.2). Pure: no DOM, no three.js, no Math.random, no Date. All randomness comes from world.random().
   Adds functions to STS.sim; world.js calls initBehaviour from createWorld and stepBehaviour / stepJump from step().
   Only worlds created with { autonomy: true } think (createWorld(battle, seed, { autonomy: true })); the earlier steps' tests drive craft by hand.

   THINKING CYCLES (spec 7, default #14)
     Every craft has its own cycle of rules.thinkCycle (15 s = 150 ticks). Its first thinking tick is 1 + a random offset of 0..149 ticks (one draw per
     craft at world creation, in battle order); after that exactly every 150 ticks, whatever the craft is doing. At a thinking tick a craft that can think:
       1. selects a target for each of its weapons (default #3: every weapon picks for itself, with the craft's targeting criterion),
       2. selects a movement task (a destination) and starts it, as a direct move or a jump,
       3. decides whether to issue a command.
     Then it executes until its next cycle; nothing is re-evaluated in between (a lost target is only dropped by weapons.js and waits for the next cycle).
     A craft that cannot think: destroyed, or with engines and weapons both off (Damaged, Disabled), or in the middle of a jump (its cycle clock keeps
     running, so it thinks at its first cycle after landing). A burning craft (bloom) thinks like any other.
   Draws at a thinking tick, in this order: per weapon (random targeting: 1 draw); the movement task (random: 2 draws: x, y; charge by an unarmed craft
   with random targeting: 1); the command (Highlight Cover without cover points: 2 draws: angle, radius); starting a jump (2 draws for every shot of
   that craft that is still in flight at it and would have hit: angle, distance). */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const sim = STS.sim = STS.sim || {};
  const EPS = 1e-9;
  const TWO_PI = Math.PI * 2;
  const A = () => STS.data.rules.autonomy;
  const cycleTicks = world => Math.round(STS.data.rules.thinkCycle / world.dt);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  /** A craft can think when it is not destroyed and at least its engines or its weapons work (reads the flags, never the condition names). */
  const canThink = c => c.condition !== 'destroyed' && (c.systems.engines || c.systems.weapons);

  /** Called by createWorld for each craft, in battle order: the random offset of its thinking cycle (one draw). */
  function initBehaviour(world, craft) {
    const offset = Math.floor(world.random() * cycleTicks(world));          // 0 .. cycle - 1 ticks
    craft.think = { offsetTicks: offset, nextTick: offset + 1 };            // first thinking tick: 1 + offset (0.1 s to 15 s)
  }

  // ---------- targeting (spec 7: Targeting) ----------
  const enemiesOf = (world, c) => world.crafts.filter(e => e.team !== c.team && e.condition !== 'destroyed');   // a damaged enemy stays a valid target (8.10.7)

  /** The enemy a weapon (or, with w = null, a craft without weapons) picks with the craft's targeting criterion, or null.
      random: a random living enemy. closest: the nearest. highest_hit_chance: the best odds from shotOdds, ties by distance, then battle order
      (an unarmed craft cannot shoot: it takes the closest). respond_to_commands: the target of the best applicable target command. */
  function pickTarget(world, c, w, mode) {
    const foes = enemiesOf(world, c);
    if (mode === 'respond_to_commands') { const cmd = sim.commandFor(world, c, ['target']); return cmd ? world.byId.get(cmd.payload.targetId) : null; }
    if (!foes.length) return null;
    if (mode === 'random') return foes[Math.min(foes.length - 1, Math.floor(world.random() * foes.length))];
    let best = null, bc = -Infinity, bd = Infinity;
    for (const e of foes) {
      const d = dist(c, e), chance = mode === 'highest_hit_chance' && w ? sim.shotOdds(world, c, w, e).chance : 0;
      if (mode === 'closest' || mode === 'highest_hit_chance') {
        if (chance > bc + EPS || (Math.abs(chance - bc) <= EPS && d < bd - EPS)) { best = e; bc = chance; bd = d; }
      }
    }
    return best;
  }

  // ---------- jump (spec 9.2) ----------
  /** In-flight shots at a craft that is starting to jump become huge misses: they leave from where they are and end far from the craft. */
  function redirectShots(world, c) {
    const m = STS.data.rules.projectile.hugeMiss;
    for (const p of world.projectiles) {
      if (p.targetId !== c.id || !p.hit) continue;
      const here = sim.projectilePosition(p, world.time), angle = TWO_PI * world.random(), r = m.min + (m.max - m.min) * world.random();
      p.hit = false; p.huge = true; p.from = here; p.firedAt = world.time;
      p.to = { x: c.x + Math.cos(angle) * r, y: c.y + Math.sin(angle) * r };
      p.arrivesAt = world.time + Math.max(world.dt, Math.hypot(p.to.x - here.x, p.to.y - here.y) / p.speed);
      world.events.emit('ProjectileRedirected', { projectileId: p.id, targetId: c.id, from: p.from, to: p.to, arrivesAt: p.arrivesAt });
    }
  }
  /** Start a jump to `dest`. The craft stops at once (like a Damaged craft does), drops every target and aim, and idles for the preparation time;
      then it flies straight to the destination at the jump speed with no acceleration. Shots at it are huge misses from now on. */
  function beginJump(world, c, dest, d) {
    const hull = STS.data.hulls[c.hull], prep = Math.round(hull.jump.prepTime / world.dt);
    if (c.dest) { c.dest = null; world.events.emit('MoveCancelled', { craftId: c.id, reason: 'jump' }); }
    c.speed = 0; c.vx = 0; c.vy = 0;
    sim.disarm(c);
    c.heading = Math.atan2(dest.y - c.y, dest.x - c.x);
    c.jump = { phase: 'prep', from: { x: c.x, y: c.y }, to: { x: dest.x, y: dest.y }, dist: d, speed: STS.rules.jumpSpeed(world.diagonal),
      startedTick: world.tick, startedAt: world.time, flightTick: world.tick + prep, flightAt: (world.tick + prep) * world.dt };
    redirectShots(world, c);
    world.events.emit('JumpStarted', { craftId: c.id, from: c.jump.from, to: c.jump.to, dist: d, prepTime: prep * world.dt, flightAt: c.jump.flightAt });
  }
  /** One tick of a jump for one craft (world.js moveCraft calls it for craft with c.jump). Preparation: the craft stays where it is. At the tick
      the preparation is over the phase turns to 'flight'; from the next tick on the craft moves jump speed x dt per tick, and lands exactly on the destination. */
  function stepJump(world, c) {
    const j = c.jump;
    if (j.phase === 'prep') {
      if (world.tick >= j.flightTick) { j.phase = 'flight'; c.speed = j.speed; c.vx = j.speed * Math.cos(c.heading); c.vy = j.speed * Math.sin(c.heading); world.events.emit('JumpFlightStarted', { craftId: c.id, from: j.from, to: j.to }); }
      return;
    }
    const dx = j.to.x - c.x, dy = j.to.y - c.y, d = Math.hypot(dx, dy), s = j.speed * world.dt;
    if (s >= d - EPS) {
      c.x = j.to.x; c.y = j.to.y; c.speed = 0; c.vx = 0; c.vy = 0; c.jump = null; c.task = null;
      world.events.emit('JumpEnded', { craftId: c.id, x: c.x, y: c.y, cancelled: false });
    } else { c.x += dx / d * s; c.y += dy / d * s; }
  }
  /** A craft that is set to Damaged, Disabled or Destroyed in the middle of a jump stops where it is and the jump is over (called by setCondition). */
  function cancelJump(world, c) {
    if (!c.jump) return;
    c.jump = null; c.task = null;
    world.events.emit('JumpEnded', { craftId: c.id, x: c.x, y: c.y, cancelled: true });
  }

  // ---------- movement tasks ----------
  /** Stop in the shortest way: aim at the point where braking ends, or just drop a destination of a craft that is not moving. */
  function halt(world, c) {
    if (!c.systems.engines || (!c.dest && c.speed <= EPS)) return;
    if (c.speed <= EPS) { c.dest = null; world.events.emit('MoveCancelled', { craftId: c.id, reason: 'idle' }); return; }
    const stop = c.speed * c.speed / (2 * c.accel);
    sim.orderMove(world, c.id, clamp(c.x + Math.cos(c.heading) * stop, 0, world.width), clamp(c.y + Math.sin(c.heading) * stop, 0, world.height));
  }
  /** Head for `dest` the fast way (9.2): a jump when chooseMovement says so, the craft is intact and its orders allow jumps (orders.jumps !== false), otherwise direct movement.
      Returns 'jump', 'direct' or 'idle' (already there, or the engines are off). */
  function startMovement(world, c, dest) {
    if (!c.systems.engines) return 'idle';
    const d = Math.hypot(dest.x - c.x, dest.y - c.y);
    if (d <= 1e-6) { halt(world, c); return 'idle'; }
    if (STS.rules.chooseMovement(STS.data.hulls[c.hull], d, world.diagonal).mode === 'jump' && c.condition === 'intact' && c.orders.jumps !== false) { beginJump(world, c, dest, d); return 'jump'; }
    return sim.orderMove(world, c.id, dest.x, dest.y).ok ? 'direct' : 'idle';
  }

  /** The craft's own target for Charge: the target of its shortest-range weapon that has one, else of any weapon; unarmed craft pick one themselves. */
  function chargeTarget(world, c) {
    if (!c.weapons.length) return pickTarget(world, c, null, c.orders.targeting);
    let best = null, br = Infinity;
    for (const w of c.weapons) { const r = STS.data.weapons[w.type].preferredRange; if (w.target && r < br) { br = r; best = w.target; } }
    return best ? world.byId.get(best) : null;
  }
  const standoffOf = c => c.weapons.length ? A().chargeStandoff * Math.min(...c.weapons.map(w => STS.data.weapons[w.type].preferredRange)) : A().unarmedStandoff;

  /** The destination of the craft's movement task, or null (stand idle). */
  function movementDestination(world, c) {
    switch (c.orders.movement) {
      case 'random': return { x: world.random() * world.width, y: world.random() * world.height };
      case 'charge': {
        const t = chargeTarget(world, c); if (!t) return null;
        const d = dist(c, t), stand = standoffOf(c);
        if (d <= stand) return null;                                            // already close enough
        const k = (d - stand) / d;
        return { x: c.x + (t.x - c.x) * k, y: c.y + (t.y - c.y) * k };
      }
      case 'take_cover': { const cover = sim.nearestCover(world, c.x, c.y); return cover ? sim.coverDestination(world, c.x, c.y, cover) : null; }
      case 'respond_to_commands': {
        const cmd = sim.commandFor(world, c, ['cover', 'move']); if (!cmd) return null;
        return cmd.kind === 'cover' ? sim.coverDestination(world, c.x, c.y, cmd.payload) : { x: clamp(cmd.payload.x, 0, world.width), y: clamp(cmd.payload.y, 0, world.height) };
      }
      default: return null;
    }
  }

  // ---------- commands to allies ----------
  /** Step 3 of a thinking cycle. Returns the command issued, or null. */
  function issueOwnCommand(world, c) {
    switch (c.orders.commands) {
      case 'highlight_target': {                                                // the enemy it has just selected (first weapon that has a target)
        const w = c.weapons.find(x => x.target); return w ? sim.issueCommand(world, c, 'target', { targetId: w.target }) : null;
      }
      case 'highlight_cover': {                                                 // the cover point closest to itself; none: a random point near itself (default #10)
        const cover = sim.nearestCover(world, c.x, c.y);
        return sim.issueCommand(world, c, 'cover', cover ? { x: cover.x, y: cover.y, r: cover.r, areaId: cover.id } : Object.assign(sim.randomNear(world, c.x, c.y), { r: 0 }));
      }
      case 'highlight_aggression': {                                            // the closest enemy that has a weapon aimed at this craft
        let best = null, bd = Infinity;
        for (const e of enemiesOf(world, c)) { if (!e.weapons.some(w => w.target === c.id)) continue; const d = dist(c, e); if (d < bd - EPS) { bd = d; best = e; } }
        return best ? sim.issueCommand(world, c, 'target', { targetId: best.id }) : null;
      }
      default: return null;
    }
  }

  // ---------- the thinking cycle ----------
  function think(world, c) {
    const targets = [];
    c.weapons.forEach((w, i) => {                                               // 1. targets, one choice per weapon
      let t = c.systems.weapons ? pickTarget(world, c, w, c.orders.targeting) : null;
      if (t && !sim.assignTarget(world, c.id, i, t.id).ok) t = null;
      if (!t) sim.clearTarget(world, c.id, i);
      targets.push(t ? t.id : null);
    });
    const dest = movementDestination(world, c);                                 // 2. movement
    let how = 'idle';
    if (dest) how = startMovement(world, c, dest); else halt(world, c);
    const cmd = issueOwnCommand(world, c);                                      // 3. command
    c.task = { thinkTick: world.tick, targets, move: dest && how !== 'idle' ? { how, x: dest.x, y: dest.y } : null, command: cmd ? cmd.id : null };
    world.events.emit('TasksSelected', { craftId: c.id, targets, move: c.task.move, command: c.task.command });
  }

  /** Once per tick, before movement: expire commands, then every craft whose cycle starts now thinks, in battle order. */
  function stepBehaviour(world) {
    sim.expireCommands(world);
    const cycle = cycleTicks(world);
    for (const c of world.crafts) {
      if (!c.think || world.tick < c.think.nextTick) continue;
      c.think.nextTick += cycle;                                                // the clock runs whether or not the craft thinks
      if (canThink(c) && !c.jump) think(world, c);
    }
  }

  Object.assign(sim, { initBehaviour, stepBehaviour, stepJump, cancelJump, pickTarget, startMovement, halt, movementDestination, canThink, think });
})(typeof globalThis !== 'undefined' ? globalThis : window);
