/* Step 14: pure observer logic (win detection, combat log text). Reads the world, never changes it. */
(function () {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;
  const STS = root.STS = root.STS || {}, sim = STS.sim = STS.sim || {};

  /** null while undecided, else { winner: team | null (draw), reason: 'eliminated' | 'stalemate' }. */
  sim.outcome = function (world) {
    // shots and Reactor Blooms still under way can change the result
    if (world.projectiles.length || world.crafts.some(c => c.condition === 'bloom' || (c.bloom && c.bloom.consumed && !c.bloom.exploded))) return null;
    const alive = world.crafts.filter(c => c.condition !== 'destroyed');
    const teams = [...new Set(alive.map(c => c.team))];
    if (teams.length < 2) return { winner: teams.length ? teams[0] : null, reason: 'eliminated' };
    if (!alive.some(c => c.systems.weapons && c.weapons.length)) return { winner: null, reason: 'stalemate' };
    return null;
  };

  /** One combat log line for a simulation event, or null when the event is not logged. */
  sim.logLine = function (ev) {
    switch (ev.type) {
      case 'ShieldHit': return ev.shooterId + ' \u2192 ' + ev.targetId + ': shield ' + ev.result;
      case 'ComponentHit': return ev.shooterId + ' \u2192 ' + ev.targetId + ': ' + ev.component + ' hit' + (ev.outcome ? ', ' + ev.outcome.replace('_', ' ') : '');
      case 'ConditionChanged': return ev.craftId + (ev.cause === 'consumed' ? ' consumed by its reactor' : ' is now ' + ev.to);
      case 'CraftExploded': return ev.craftId + (ev.kind === 'bloom' ? ' reactor explosion' : ' explodes') + (ev.removed.length ? ', removes ' + ev.removed.join(', ') : '');
      case 'JumpStarted': return ev.craftId + ' starts a jump';
      case 'CommandIssued': return ev.issuerId + ' issues ' + String(ev.kind).replace(/_/g, ' ');
      default: return null;
    }
  };
})();
