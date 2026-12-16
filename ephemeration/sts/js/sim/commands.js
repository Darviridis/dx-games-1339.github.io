/* Commands, authority and cover points (step 10; spec 7). Pure: no DOM, no three.js, no Math.random, no Date.
   Adds functions to STS.sim; behaviour.js uses them when a craft thinks.

   A command is { id, issuerId, team, authority, kind, payload, issuedTick, issuedAt, expiresTick, expiresAt }.
     kind 'target'   payload { targetId }          issued by Highlight Target and Highlight Aggression
     kind 'cover'    payload { x, y, r, areaId? }  issued by Highlight Cover (r > 0: an asteroid field, r = 0: a plain map point)
     kind 'move'     payload { x, y }              no craft issues it yet; followers already understand it (a future command option)
   Rules (decisions in docs/PLAN.md, step 10):
     - Commands are per team: only allies see them. A craft never obeys its own command.
     - One live command per issuer and kind: a new one replaces the old one (the issuer's latest word counts).
     - A command lives rules.commandLifetime (180 s) = 1800 ticks: it is available while tick < expiresTick, so it is gone exactly 180 s after issue.
     - The command a follower uses is the applicable one of the highest authority (lowest number); lower ones stay as fallback.
       An issuer that is later Damaged, Disabled or destroyed keeps its commands until they expire. Ties in authority go to battle order.
     - A target command is applicable only while its target is a living enemy of the follower; a destroyed target makes it
       inapplicable (not expired), so the next one in authority order takes over. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const sim = STS.sim = STS.sim || {};
  const A = () => STS.data.rules.autonomy;
  const TWO_PI = Math.PI * 2;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /** Lifetime in whole ticks. */
  const lifetimeTicks = world => Math.round(STS.data.rules.commandLifetime / world.dt);

  // ---------- cover points (default #18) ----------
  /** The cover points of the map: every asteroid area, as { id, x, y, r }. Gas clouds are not cover. A map without asteroids has none. */
  function coverPoints(world) {
    const map = STS.data.maps && STS.data.maps.byId[world.mapId];
    return map ? map.areas.filter(a => a.type === 'asteroids').map(a => ({ id: a.id, x: a.x, y: a.y, r: a.r })) : [];
  }
  /** The cover point closest to (x, y), measured to its edge (0 inside it); ties go to the first in map order. null when there is none. */
  function nearestCover(world, x, y) {
    let best = null, bd = Infinity;
    for (const p of coverPoints(world)) { const d = Math.max(0, Math.hypot(p.x - x, p.y - y) - p.r); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  /** Where a craft at (x, y) goes for a cover payload { x, y, r }. r = 0: that point. r > 0: the point on the line from the craft to the cover
      centre at coverDepth x r from the centre, or the craft's own position when it is already that deep inside. Always inside the map. */
  function coverDestination(world, x, y, payload) {
    const px = clamp(payload.x, 0, world.width), py = clamp(payload.y, 0, world.height);
    if (!(payload.r > 0)) return { x: px, y: py };
    const depth = A().coverDepth * payload.r, d = Math.hypot(x - px, y - py);
    if (d <= depth) return { x, y };
    return { x: clamp(px + (x - px) / d * depth, 0, world.width), y: clamp(py + (y - py) / d * depth, 0, world.height) };
  }
  /** A random point within nearRadiusFrac x D of (x, y), kept inside the map (default #10). Draws two numbers: angle, then radius. */
  function randomNear(world, x, y) {
    const angle = TWO_PI * world.random(), r = A().nearRadiusFrac * world.diagonal * Math.sqrt(world.random());
    return { x: clamp(x + Math.cos(angle) * r, 0, world.width), y: clamp(y + Math.sin(angle) * r, 0, world.height) };
  }

  // ---------- commands ----------
  /** Issue a command for the issuer's team. Replaces the issuer's live command of the same kind. Returns the command. */
  function issueCommand(world, issuer, kind, payload) {
    world.commands = world.commands.filter(c => !(c.issuerId === issuer.id && c.kind === kind));
    const cmd = {
      id: 'cm' + (++world.commandCount), issuerId: issuer.id, team: issuer.team, authority: issuer.authority, kind, payload,
      issuedTick: world.tick, issuedAt: world.time, expiresTick: world.tick + lifetimeTicks(world), expiresAt: (world.tick + lifetimeTicks(world)) * world.dt
    };
    world.commands.push(cmd);
    world.events.emit('CommandIssued', { commandId: cmd.id, issuerId: issuer.id, team: issuer.team, authority: issuer.authority, kind, payload, expiresAt: cmd.expiresAt });
    return cmd;
  }
  /** Remove the commands that have run out (called once per tick before the craft think). */
  function expireCommands(world) {
    if (!world.commands.length) return;
    const kept = [];
    for (const c of world.commands) {
      if (world.tick >= c.expiresTick) world.events.emit('CommandExpired', { commandId: c.id, issuerId: c.issuerId, kind: c.kind });
      else kept.push(c);
    }
    if (kept.length !== world.commands.length) world.commands = kept;
  }
  /** Is this command usable by `craft` right now? Same team, not its own, and (target commands) the target is a living enemy. */
  function applicable(world, craft, cmd) {
    if (cmd.team !== craft.team || cmd.issuerId === craft.id) return false;
    if (cmd.kind === 'target') { const t = world.byId.get(cmd.payload.targetId); return !!t && t.team !== craft.team && t.condition !== 'destroyed'; }
    return true;
  }
  /** Every applicable live command of the given kinds, best first: highest authority (lowest number), then battle order of the issuer. */
  function availableCommands(world, craft, kinds) {
    const order = id => world.crafts.indexOf(world.byId.get(id));
    return world.commands.filter(c => kinds.includes(c.kind) && world.tick < c.expiresTick && applicable(world, craft, c))
      .sort((a, b) => a.authority - b.authority || order(a.issuerId) - order(b.issuerId) || a.issuedTick - b.issuedTick);
  }
  /** The command a craft configured to respond to commands follows: the first available one, or null (the craft stands idle). */
  const commandFor = (world, craft, kinds) => availableCommands(world, craft, kinds)[0] || null;

  Object.assign(sim, { coverPoints, nearestCover, coverDestination, randomNear, issueCommand, expireCommands, availableCommands, commandFor });
})(typeof globalThis !== 'undefined' ? globalThis : window);
