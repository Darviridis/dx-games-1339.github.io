/* Combat and fleet rules as pure functions (spec sections 6, 8, 9). No DOM, no three.js, no hidden state,
   no randomness: every random number is passed in, so the simulation stays reproducible and testable.
   "roll" = a number in [0, 100) ; "u" = a number in [0, 1). */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const D = () => STS.data, R = () => STS.data.rules;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  // ---------- Accuracy (8.4 to 8.7) ----------
  /** Distance-based hit probability in percent. dist = D, prefRange = R. */
  function distanceAccuracy(dist, prefRange) {
    const a = R().distanceAccuracy, x = dist / prefRange;
    if (x <= a.fullFrac) return 100;
    if (x > a.zeroFrac) return a.floor;
    return 100 - a.slope * (x - a.fullFrac);
  }
  /** Visibility-based hit probability in percent. */
  const visibilityAccuracy = (visibility, preferredVisibility) => 100 * Math.min(1, visibility / preferredVisibility);
  /** Final hit probability in percent: the lower of the two. */
  const hitChance = (dist, visibility, weapon) =>
    Math.min(distanceAccuracy(dist, weapon.preferredRange), visibilityAccuracy(visibility, weapon.preferredVisibility));
  /** Default #11: a weapon cannot fire beyond its maximum effective range. */
  const inRange = (dist, weapon) => dist <= weapon.maxRange;
  /** Hit or miss for a roll in [0, 100). */
  const rollHits = (chancePercent, roll) => roll < chancePercent;

  // ---------- Aiming (8.2) ----------
  /** Aiming time in seconds: base x (1 +- variation). u = 0 gives the shortest, u close to 1 the longest.
      timeMultiplier covers debuffs such as Reactor Bloom's +25%. */
  const aimTime = (weapon, u, timeMultiplier = 1) =>
    weapon.aimTime * (1 - weapon.aimVariation + 2 * weapon.aimVariation * u) * timeMultiplier;

  // ---------- Visibility (8.8) ----------
  /** Strength (as a decimal) of one weapon's debuff, `age` seconds after its last shot. */
  function debuffStrength(amount, age) {
    const { hold, decay } = R().visibilityDebuff;
    if (age < 0) return 0;
    if (age <= hold) return amount;
    if (age >= hold + decay) return 0;
    return amount * (1 - (age - hold) / decay);
  }
  /** V = V0 x product(1 + Di). debuffs: [{ amount, firedAt }], ONE ENTRY PER SHOT. Every shot adds its own stack:
      ten Small Cannon shots in a row give ten stacks (1.2^10), and each one holds, decays and expires on its own clock.
      multipliers: other factors such as Reactor Bloom (1.5) or environment (default #13). */
  function visibility(base, debuffs, now, multipliers = []) {
    let v = base;
    for (const d of debuffs) v *= 1 + debuffStrength(d.amount, now - d.firedAt);
    for (const m of multipliers) v *= m;
    return v;
  }
  /** Add the stack for a shot fired at `now`. Returns a new list; nothing is merged or refreshed. */
  const addShotDebuff = (debuffs, weapon, now) => debuffs.concat({ amount: weapon.visibilityIncrease, firedAt: now });
  /** Drop stacks that have fully expired (30 s after their shot), so the list stays short. */
  const pruneDebuffs = (debuffs, now) => {
    const { hold, decay } = R().visibilityDebuff;
    return debuffs.filter(d => now - d.firedAt < hold + decay);
  };

  // ---------- Shields (8.9) ----------
  const degradationPenalty = deflections => { const t = R().shield.degradation; return t[Math.min(deflections, t.length - 1)]; };
  const distancePenalty = (dist, prefRange) => {
    const s = R().shield;
    return s.distancePenaltyMax * Math.max(0, 1 - dist / (s.distancePenaltyRangeFrac * prefRange));
  };
  /** Percent chance that a shot penetrates the shield. */
  function penetrationChance(impact, strength, deflections, dist, prefRange) {
    const s = R().shield;
    const p = s.base + s.slope * (impact / strength - 1) + degradationPenalty(deflections);
    return Math.min(s.maxPercent, Math.max(s.minPercent, p) + distancePenalty(dist, prefRange));
  }
  /** Integrity lost by the shield when a projectile reaches it. */
  const shieldIntegrityLoss = (impact, strength, penetrated) =>
    impact * (penetrated ? R().shield.penetrateLossFactor : R().shield.deflectLossFactor) * (impact / strength);

  /** New shield state for a craft: { strength, max, integrity, deflections }. */
  const newShieldState = def => ({ strength: def.strength, max: def.integrity, integrity: def.integrity, deflections: 0 });

  /** Resolve one projectile against a shield. Returns { result, chance, shield } and never changes its input.
      result: 'bypass' (shield already depleted), 'deflected' or 'penetrated'. */
  function resolveShieldHit(shield, shot) {
    const { impact, dist, prefRange, roll } = shot;
    if (shield.integrity <= 0) return { result: 'bypass', chance: 100, shield: { ...shield } };
    const chance = penetrationChance(impact, shield.strength, shield.deflections, dist, prefRange);
    const penetrated = roll < chance;
    const loss = shieldIntegrityLoss(impact, shield.strength, penetrated);
    return {
      result: penetrated ? 'penetrated' : 'deflected', chance,
      // A deflection that takes the last integrity still counts; the shield is depleted for later shots.
      shield: { ...shield, integrity: Math.max(0, shield.integrity - loss), deflections: shield.deflections + (penetrated ? 0 : 1) }
    };
  }
  /** Regeneration over one step. sinceLastHit = seconds without any incoming hit at the START of the step.
      Only integrity regenerates: the deflection counter is untouched. */
  function stepShieldRegen(shield, sinceLastHit, dt) {
    const s = R().shield;
    const active = clamp(sinceLastHit + dt - s.regenDelay, 0, dt);   // part of this step past the 30 s wait
    return { ...shield, integrity: Math.min(shield.max, shield.integrity + active * s.regenRate) };
  }

  // ---------- Hit location (8.10.8) ----------
  // A hit that gets past the shield first lands on one PART of the craft's composition (the hull, the reactor, later more). Each part owns an
  // interval of a number line; its length is its size, times the weapon's aim multiplier for that part. One roll picks the interval.
  const isNum = x => typeof x === 'number' && Number.isFinite(x);
  /** Parts of a hull: [{ id: 'hull', size }, ...internals]; a new array, hull first. */
  const buildComposition = hullDef => [{ id: 'hull', size: hullDef.composition.hull }].concat(hullDef.composition.internals.map(p => ({ id: p.id, size: p.size })));
  /** { ok, errors }: not empty, hull first, unique ids, sizes finite and above 0. */
  function validateComposition(parts) {
    const errors = [];
    if (!Array.isArray(parts) || !parts.length) return { ok: false, errors: ['The composition is empty.'] };
    if (parts[0].id !== 'hull') errors.push('The first part must be the hull.');
    const seen = new Set();
    for (const p of parts) {
      if (seen.has(p.id)) errors.push('Duplicate part: ' + p.id); seen.add(p.id);
      if (!isNum(p.size) || !(p.size > 0)) errors.push('Part ' + p.id + ' needs a finite size above 0.');
    }
    return { ok: !errors.length, errors };
  }
  /** Intervals of the parts: { total, intervals: [{ id, size, effective, from (exclusive), to (inclusive) }] }.
      aim = { partId: multiplier } of the weapon (optional); a key for a part the craft does not have is ignored; a multiplier must be finite and above 0. */
  function hitIntervals(parts, aim) {
    for (const k of Object.keys(aim || {})) if (!isNum(aim[k]) || !(aim[k] > 0)) throw new Error('Invalid aim multiplier for ' + k + ': ' + aim[k]);
    let upper = 0;
    const intervals = parts.map(p => {
      const effective = p.size * (aim && p.id in aim ? aim[p.id] : 1), from = upper; upper += effective;
      return { id: p.id, size: p.size, effective, from, to: upper };
    });
    return { total: upper, intervals };
  }
  /** Chance of each part in percent: [{ id, chance }], adding up to 100. */
  const hitLocationChances = (parts, aim) => { const h = hitIntervals(parts, aim); return h.intervals.map(i => ({ id: i.id, chance: 100 * i.effective / h.total })); };
  /** Which part a roll u in [0, 1) hits: roll = total x (1 - u) is in (0, total], a boundary belongs to the lower part. */
  function resolveHitLocation(parts, aim, u) {
    const h = hitIntervals(parts, aim), roll = h.total * (1 - u);
    const hit = h.intervals.find(i => roll > i.from && roll <= i.to) || h.intervals[h.intervals.length - 1];
    return { component: hit.id, roll, total: h.total, chance: 100 * hit.effective / h.total };
  }
  /** What a hit on a part does (data: rules.componentOutcomes): { kind: 'table' } or { kind: 'always', outcome }. Throws for an unknown part. */
  function componentOutcome(componentId) {
    const row = R().componentOutcomes[componentId];
    if (!row) throw new Error('No outcome defined for part: ' + componentId);
    return row;
  }

  // ---------- Hull (8.10) ----------
  // Hull integrity is static: nothing here reduces it. It only sets how likely each outcome of a HULL hit is.
  /** Impact ratio = weapon impact / hull integrity (both nominal). A hull with no integrity counts as an infinite ratio. */
  const impactRatio = (weaponImpact, hullIntegrity) => hullIntegrity > 0 ? weaponImpact / hullIntegrity : Infinity;

  /** Chances in percent { ratio, damaged, disabled, destroyed } for a penetrating HULL hit (8.10.4): straight lines between the rows of
      rules.hullOutcome, the last row above it. The three always add up to 100. */
  function hullOutcomeChances(weaponImpact, hullIntegrity) {
    const rows = R().hullOutcome, ratio = impactRatio(weaponImpact, hullIntegrity), last = rows[rows.length - 1];
    const pick = r => ({ ratio, damaged: r.damaged, disabled: r.disabled, destroyed: r.destroyed });
    if (!(ratio > rows[0].ratio)) return pick(rows[0]);
    if (ratio >= last.ratio) return pick(last);
    let i = 1; while (ratio > rows[i].ratio) i++;
    const lo = rows[i - 1], hi = rows[i], t = (ratio - lo.ratio) / (hi.ratio - lo.ratio), mix = k => lo[k] + (hi[k] - lo[k]) * t;
    return { ratio, damaged: mix('damaged'), disabled: mix('disabled'), destroyed: mix('destroyed') };
  }

  /** Resolve a penetrating hit with one random number u in [0, 1) (8.10.4). Returns { outcome, chances }.
      outcome: 'damaged' | 'disabled' | 'destroyed'. Every hull hit is an independent roll, whatever the craft's condition. */
  function resolveHullHit(weaponImpact, hullIntegrity, u) {
    const c = hullOutcomeChances(weaponImpact, hullIntegrity);
    const outcome = u < c.damaged / 100 ? 'damaged' : u < (c.damaged + c.disabled) / 100 ? 'disabled' : 'destroyed';
    return { outcome, chances: c };
  }

  const directSpeed = (hull, diagonal) => diagonal / hull.crossingTime;
  const jumpSpeed = diagonal => R().movement.jumpSpeedFrac * diagonal;
  const jumpRange = (hull, diagonal) => hull.jump.rangeFrac * diagonal;
  const directTime = (hull, dist, diagonal) => dist / directSpeed(hull, diagonal);
  const jumpTime = (hull, dist, diagonal) => hull.jump.prepTime + dist / jumpSpeed(diagonal);
  /** Jump is used when the destination is in range and strictly faster; otherwise direct movement. */
  function chooseMovement(hull, dist, diagonal) {
    const td = directTime(hull, dist, diagonal), tj = jumpTime(hull, dist, diagonal);
    const jump = dist <= jumpRange(hull, diagonal) && tj < td;
    return { mode: jump ? 'jump' : 'direct', directTime: td, jumpTime: tj };
  }
  /** Distance (as a share of the diagonal) above which jumping is faster. */
  const jumpCrossoverFrac = hull => hull.jump.prepTime / (hull.crossingTime - 1 / R().movement.jumpSpeedFrac);

  // ---------- Fleet building (4, 5, 6) ----------
  /** craft = { hull: 'firefly', equipment: ['small_cannon', 'small_shield'] } */
  function validateCraft(craft) {
    const errors = [], hull = D().hulls[craft.hull];
    if (!hull) return { ok: false, errors: ['Unknown hull: ' + craft.hull], slotsUsed: 0, cost: 0 };
    let slotsUsed = 0, cost = hull.cost, shields = 0;
    for (const id of craft.equipment || []) {
      const e = D().equipment[id];
      if (!e) { errors.push('Unknown equipment: ' + id); continue; }
      slotsUsed += e.slots; cost += e.cost;
      if (e.type === 'shield') shields++;
    }
    if (slotsUsed > hull.slots) errors.push(hull.name + ' has ' + hull.slots + ' slots but the equipment needs ' + slotsUsed + '.');
    if (shields > R().maxShieldsPerCraft) errors.push('A craft can carry at most ' + R().maxShieldsPerCraft + ' shield.');
    return { ok: !errors.length, errors, slotsUsed, cost };
  }
  function validateFleet(crafts, budget = R().budget) {
    const errors = [];
    let cost = 0;
    if (crafts.length > R().maxFleet) errors.push('A fleet holds at most ' + R().maxFleet + ' craft.');
    crafts.forEach((c, i) => { const v = validateCraft(c); cost += v.cost; v.errors.forEach(e => errors.push('Craft ' + (i + 1) + ': ' + e)); });
    if (cost > budget) errors.push('The fleet costs ' + cost + ' points; the budget is ' + budget + '.');
    return { ok: !errors.length, errors, cost, remaining: budget - cost };
  }

  STS.rules = {
    distanceAccuracy, visibilityAccuracy, hitChance, inRange, rollHits, aimTime,
    debuffStrength, visibility, addShotDebuff, pruneDebuffs,
    degradationPenalty, distancePenalty, penetrationChance, shieldIntegrityLoss, newShieldState, resolveShieldHit, stepShieldRegen,
    buildComposition, validateComposition, hitIntervals, hitLocationChances, resolveHitLocation, componentOutcome,
    impactRatio, hullOutcomeChances, resolveHullHit,
    directSpeed, jumpSpeed, jumpRange, directTime, jumpTime, chooseMovement, jumpCrossoverFrac,
    validateCraft, validateFleet
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
