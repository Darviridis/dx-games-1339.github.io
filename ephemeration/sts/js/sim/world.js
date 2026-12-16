/* Simulation core (step 7): the world state, the event bus, one fixed step, and direct movement with acceleration (spec 9.2).
   Pure: no DOM, no three.js, no Math.random, no Date. All randomness comes from world.rng (a seeded stream, STS.mapdef.rng).
   The view only listens to events and reads state; it never decides outcomes (spec 8.1).
   Coordinates: map units, origin bottom-left, y up; heading in radians counter-clockwise from +x. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const sim = STS.sim = STS.sim || {};
  const EPS = 1e-9;                                   // arrival tolerance, map units

  /** Every event type, in one place. Steps 8 and 9 added ShotFired, ShieldHit, ComponentHit and so on here. */
  const events = Object.freeze({
    WorldCreated: 'WorldCreated',                     // { seed, crafts }
    MoveOrdered: 'MoveOrdered',                       // { craftId, x, y }
    DestinationReached: 'DestinationReached',         // { craftId, x, y }
    MoveCancelled: 'MoveCancelled',                   // { craftId, reason: 'immobilized' }
    ConditionChanged: 'ConditionChanged',             // { craftId, from, to }
    AimStarted: 'AimStarted',                         // { shooterId, weaponId, targetId, aimTime }
    ShotFired: 'ShotFired',                           // { projectileId, shooterId, weaponId, weaponType, targetId, hit, chance, visibility, dist, from, to, arrivesAt }
    ProjectileArrived: 'ProjectileArrived',           // { projectileId, shooterId, weaponId, targetId, hit, x, y, targetAlive }
    TargetLost: 'TargetLost',                         // { shooterId, weaponId, targetId }: the target was destroyed
    ShieldHit: 'ShieldHit',                           // { projectileId, shooterId, targetId, weaponType, result, chance, loss, integrity, max, deflections, depleted }
    ComponentHit: 'ComponentHit',                     // { projectileId, targetId, shooterId, weaponId, component ('hull'|'reactor'), roll, total, chance, outcome ('damaged'|'disabled'|'destroyed'|'reactor_bloom'|null), chances|null, targetCondition }  (outcome null: craft already in Reactor Bloom, visual only)
    CraftExploded: 'CraftExploded',                   // { craftId, kind ('explosion'|'bloom'), x, y, smallRadius, largeRadius, damaged: [craftId], removed: [craftId], affected: [craftId] }
    TasksSelected: 'TasksSelected',                   // step 10: { craftId, targets: [targetId|null per weapon], move: { how ('direct'|'jump'), x, y }|null, command: commandId|null }
    CommandIssued: 'CommandIssued',                   // { commandId, issuerId, team, authority, kind ('target'|'cover'|'move'), payload, expiresAt }
    CommandExpired: 'CommandExpired',                 // { commandId, issuerId, kind }
    JumpStarted: 'JumpStarted',                       // { craftId, from, to, dist, prepTime, flightAt }: the craft stops, drops its targets and idles
    JumpFlightStarted: 'JumpFlightStarted',           // { craftId, from, to }: preparation over, the craft starts to move at jump speed
    JumpEnded: 'JumpEnded',                           // { craftId, x, y, cancelled }: landed (cancelled: a Damaged, Disabled or destroyed craft stopped where it was)
    ProjectileRedirected: 'ProjectileRedirected'      // { projectileId, targetId, from, to, arrivesAt }: a shot in flight at a craft that started to jump becomes a huge miss
  });
  const eventTypes = new Set(Object.values(events));
  /** Condition order: a craft only ever gets worse (spec 8.10.5): intact < damaged < disabled < bloom < destroyed. A Disabled craft can go into bloom, never back. */
  const CONDITION_RANK = Object.freeze({ intact: 0, damaged: 1, disabled: 2, bloom: 3, destroyed: 4 });

  /** Event bus. emit() calls the listeners at once and also appends to a queue; drain() hands the queue to the view and empties it. */
  function createEventBus(world) {
    const listeners = new Map();
    let queue = [];
    return {
      emit(type, data) {
        if (!eventTypes.has(type)) throw new Error('Unknown event type: ' + type);
        const ev = Object.assign({ type, tick: world.tick, time: world.time }, data);
        queue.push(ev);
        for (const fn of listeners.get(type) || []) fn(ev);
        return ev;
      },
      /** Returns an unsubscribe function. */
      on(type, fn) {
        if (!eventTypes.has(type)) throw new Error('Unknown event type: ' + type);
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
        return () => { const l = listeners.get(type), i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
      },
      drain() { const q = queue; queue = []; return q; },
      get pending() { return queue.length; }
    };
  }

  function makeCraft(src, world) {
    const hull = STS.data.hulls[src.hull], eq = (src.equipment || []).map(id => STS.data.equipment[id]);
    const shieldDef = eq.find(e => e && e.type === 'shield');
    return {
      id: src.id, craftId: src.craftId, owner: src.owner, team: src.team, authority: src.authority, placeholder: !!src.placeholder,
      hull: src.hull, integrity: hull.integrity, baseVisibility: hull.visibility,
      x: src.x, y: src.y, heading: src.heading, prevX: src.x, prevY: src.y,
      speed: 0, vx: 0, vy: 0,
      maxSpeed: STS.rules.directSpeed(hull, world.diagonal),
      accel: STS.data.rules.movement.accelFrac * world.diagonal,
      dest: null,                                    // { x, y } or null
      condition: 'intact',
      shieldId: shieldDef ? shieldDef.id : null,
      shield: shieldDef ? STS.rules.newShieldState(shieldDef) : null,
      weapons: eq.filter(e => e && e.type === 'weapon').map((e, i) => ({
        id: src.id + '-w' + i, type: e.id, state: 'idle', target: null, aimRemaining: 0, cooldown: 0
      })),
      debuffs: [],
      composition: STS.rules.buildComposition(hull),  // the parts a hit can land on (8.10.8): hull first, then the reactor
      radius: STS.shipModel.shipSpec(src.hull).radius, // model radius: a danger zone that touches the craft reaches it (8.10.9)
      removed: false,                                 // true once a Reactor Bloom's small zone has removed the craft (it is also 'destroyed')
      // Which systems work. Set only by setCondition; everything that asks "can this craft move / fire / deflect" reads these flags, not the condition name.
      systems: { engines: true, weapons: true, shield: true },
      lastHitTick: null,                             // tick of the last hit that reached the craft (shield regeneration waits 30 s after it)
      bloom: null,                                   // { startedTick, consumeTick, explodesTick, startedAt, consumesAt, explodesAt, consumed, exploded } from a Reactor Bloom's start until its explosion
      bloomEndsAt: null,                             // simulated time at which the countdown ends (= bloom.explodesAt)
      blast: [],                                     // marks left by nearby explosions: { at, visUntil, aimUntil }
      orders: Object.assign({}, src.config),
      think: null,                                   // step 10: { offsetTicks, nextTick } (only in a world created with { autonomy: true })
      task: null,                                    // step 10: what the craft chose at its last thinking cycle
      jump: null                                     // step 10: { phase ('prep'|'flight'), from, to, dist, speed, startedTick, flightTick, ... } while jumping
    };
  }

  /** Build the world from STS.state.battle. Crafts keep the battle's order everywhere (this is what makes runs reproducible). */
  function createWorld(battle, seed, opts) {
    const world = {
      seed, tick: 0, time: 0, dt: STS.data.rules.sim.tick,
      mapId: battle.mapId, width: battle.width, height: battle.height, diagonal: battle.diagonal,
      players: battle.players.map(p => Object.assign({}, p)),
      crafts: [], byId: new Map(),
      projectiles: [], projectileCount: 0,
      rng: STS.mapdef.rng(seed),
      events: null,
      autonomy: !!(opts && opts.autonomy),            // step 10: craft think for themselves (thinking cycles, targeting, movement, commands)
      commands: [], commandCount: 0
    };
    world.random = () => world.rng();
    world.events = createEventBus(world);
    /** Crafts that are not destroyed; of one team when given (step 14's win detection). */
    world.alive = team => world.crafts.filter(c => c.condition !== 'destroyed' && (team === undefined || c.team === team));
    for (const src of battle.crafts) { const c = makeCraft(src, world); world.crafts.push(c); world.byId.set(c.id, c); }
    if (world.autonomy) for (const c of world.crafts) sim.initBehaviour(world, c);   // one draw per craft, in battle order: the offset of its thinking cycle
    world.events.emit('WorldCreated', { seed, crafts: world.crafts.length });
    return world;
  }

  const insideMap = (world, x, y) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= world.width && y >= 0 && y <= world.height;

  /** Give a craft a destination. Returns { ok, reason? }; invalid orders change nothing.
      The craft turns at once to face the destination (default: instant turning) and, if it was already moving, keeps its speed only up to
      what still lets it stop exactly on the new destination (so a new order never causes an overshoot). */
  function orderMove(world, craftId, x, y) {
    const c = world.byId.get(craftId);
    if (!c) return { ok: false, reason: 'unknown craft' };
    if (c.jump) return { ok: false, reason: 'it is jumping' };
    if (!c.systems.engines) return { ok: false, reason: 'its engines are off (craft is ' + c.condition + ')' };
    if (!insideMap(world, x, y)) return { ok: false, reason: 'destination is outside the map' };
    const dx = x - c.x, dy = y - c.y, d = Math.hypot(dx, dy);
    c.dest = { x, y };
    if (d > EPS) {
      c.heading = Math.atan2(dy, dx);
      c.speed = Math.min(c.speed, Math.sqrt(2 * c.accel * d));
    } else c.speed = 0;
    c.vx = c.speed * Math.cos(c.heading); c.vy = c.speed * Math.sin(c.heading);
    world.events.emit('MoveOrdered', { craftId, x, y });
    return { ok: true };
  }

  /** The one way a condition changes. A craft only gets worse (intact, damaged, disabled, bloom, destroyed). Returns true when the condition changed.
      What it does to the systems (spec 8.10.5):
        damaged    engines and weapons off (the shield keeps working); the craft stops, forgets its destination and its targets
        disabled   engines, weapons and shield off, likewise stops and disarms
        bloom      NO system changes: no disarm, no stop, the destination stays; it only starts the 13.5 s countdown. After rules.reactorBloom.active (8 s) damage.js stepBloom
                   consumes the craft (setCondition destroyed, cause 'consumed'); the ball explodes when the 13.5 s are over
        destroyed  everything off, stops, disarms (a craft destroyed in mid-flight, also a craft the reactor consumes, loses its destination)
      A craft that was already Damaged or Disabled keeps its systems off when it goes into bloom: bloom gives nothing back. */
  function setCondition(world, craftId, condition, extra) {
    const c = world.byId.get(craftId);
    if (!c || !(condition in CONDITION_RANK) || CONDITION_RANK[condition] <= CONDITION_RANK[c.condition]) return false;
    const from = c.condition;
    c.condition = condition;
    world.events.emit('ConditionChanged', Object.assign({ craftId, from, to: condition }, extra || null));   // extra: { cause: 'consumed' } for a craft the reactor has consumed
    if (condition === 'bloom') {                                               // the countdown is counted in whole ticks: exactly rules.reactorBloom.fuse seconds
      const ticks = Math.round(STS.data.rules.reactorBloom.fuse / world.dt);
      const act = Math.min(ticks, Math.round(STS.data.rules.reactorBloom.active / world.dt));     // the craft is consumed this many ticks after the hit
      c.bloom = { startedTick: world.tick, consumeTick: world.tick + act, explodesTick: world.tick + ticks, startedAt: world.time, consumesAt: (world.tick + act) * world.dt, explodesAt: (world.tick + ticks) * world.dt, consumed: false, exploded: false };
      c.bloomEndsAt = c.bloom.explodesAt;
      return true;                                                             // nothing else changes: the craft keeps flying, firing and deflecting until it is consumed
    }
    if (condition === 'disabled' || condition === 'destroyed') c.systems.shield = false;
    c.systems.engines = false; c.systems.weapons = false;                      // damaged, disabled, destroyed
    if (c.dest) { c.dest = null; world.events.emit('MoveCancelled', { craftId, reason: 'immobilized' }); }
    c.speed = 0; c.vx = 0; c.vy = 0;
    sim.disarm(c);
    sim.cancelJump(world, c);                                                  // a craft that gets worse in the middle of a jump stops where it is
    return true;
  }

  /** One tick of direct movement for one craft (spec 9.2, default #11).
      Speed follows a constant acceleration up to the direct speed and brakes in time to stop exactly on the destination:
      the new speed is the highest one that still leaves enough distance to stop after this tick's move. */
  function moveCraft(world, c) {
    c.prevX = c.x; c.prevY = c.y;
    if (c.jump) return sim.stepJump(world, c);        // step 10: a jumping craft idles, then flies straight at jump speed (behaviour.js)
    if (!c.dest || !c.systems.engines) return;
    const dx = c.dest.x - c.x, dy = c.dest.y - c.y, d = Math.hypot(dx, dy);
    const a = c.accel, dt = world.dt, v = c.speed;
    if (d <= EPS) return arrive(world, c);
    // largest end-of-tick speed vn with vn^2 / (2a) + (v + vn) dt / 2 <= d: the craft can still stop after moving
    const brake = (-a * dt + Math.sqrt(Math.max(0, a * a * dt * dt - 4 * a * dt * v + 8 * a * d))) / 2;
    const vn = Math.max(0, v - a * dt, Math.min(c.maxSpeed, v + a * dt, brake));
    const s = (v + vn) * dt / 2;                      // exact distance for a constant acceleration over the tick
    if (s >= d - EPS) return arrive(world, c);
    c.x += dx / d * s; c.y += dy / d * s;
    c.speed = vn; c.vx = vn * dx / d; c.vy = vn * dy / d;
  }
  function arrive(world, c) {
    c.x = c.dest.x; c.y = c.dest.y;
    c.speed = 0; c.vx = 0; c.vy = 0;
    const at = c.dest; c.dest = null;
    world.events.emit('DestinationReached', { craftId: c.id, x: at.x, y: at.y });
  }

  /** Advance exactly one tick. Crafts are processed in battle order.
      Order: behaviour (step 10, autonomous worlds only), movement, shield regeneration (state at the start of the tick, so a hit this tick interrupts it), arrivals (shield and hull
      outcomes), Reactor Bloom countdowns (an exploding craft does not fire in its last tick), then weapons. */
  function step(world) {
    world.tick++;
    world.time = world.tick * world.dt;               // from the count, so no rounding drift builds up
    if (world.autonomy) sim.stepBehaviour(world);     // step 10: commands expire, craft whose thinking cycle starts now choose their tasks
    for (const c of world.crafts) moveCraft(world, c);
    sim.stepShields(world);
    sim.stepProjectiles(world);                       // arrivals first, so a shot fired this tick is never processed in the tick it leaves
    sim.stepBloom(world);
    sim.stepWeapons(world);
  }

  /** Text copy of everything that decides the future (not the RNG, which hides its state), for comparing runs. */
  const snapshot = world => JSON.stringify({ tick: world.tick, time: world.time, crafts: world.crafts, projectiles: world.projectiles });

  sim.events = events;
  sim.conditions = CONDITION_RANK;
  sim.createWorld = createWorld;
  sim.orderMove = orderMove;
  sim.setCondition = setCondition;
  sim.step = step;
  sim.snapshot = snapshot;
})(typeof globalThis !== 'undefined' ? globalThis : window);
