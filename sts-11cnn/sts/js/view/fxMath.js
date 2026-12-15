/* Effect maths (step 11): the pure, three.js-free part of the combat effects, ported from the reference arena (scaling_arena_v12). No DOM, no THREE,
   so it runs in Node and is tested there. Vectors are plain { x, y, z } objects in the ship frame (+Z nose, +Y up) unless said otherwise.
     kappa(dist, particle)          the effect scale at a camera distance (reference kFormula): effects (Kat) and particles / smoke (Kp)
     profDist / motionPlan / motOf  the particle speed profile (reference 2693-2716): distance flown after t seconds, and the plan for a target distance
     shieldMul / shieldRadius       shield sphere radius by craft size (reference shieldMul / shieldR)
     ringFactor(result, power)      how far a shield ring runs towards the equator (0 = no ring, 1 = the equator): absorbed hits show no ring below
                                    ringNone, ringMid below ringFull, else the equator; penetrations always ringPen
     rayBoxes(boxes, o, d)          a ray through the hull cuboids (reference shipRay): entry and exit points, faces and boxes, or null
     raySphere(o, d, c, r)          distance along the ray to the front of a sphere, or null
     faceCap(...)                   the largest mark that fits on a face (reference faceCap)
     weaponKey(type)                the weaponFx entry of a weapon type
     effectFor(ev)                  what an event looks like: the mapping from simulation events to effect descriptors (nothing is drawn here) */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  // ---------------------------------------------------------------- kappa (reference 2830-2865)
  /** The effect scale at distance `dist` from the camera. particle = false: effects (halos, cores, ribbons, flashes); true: particles and smoke.
      cap > 0 limits the result (a weapon's kMax). auto = false: the fixed value. */
  function kappa(dist, particle, cap, cfg) {
    const K = cfg || STS.data.view.kappa;
    const pw = particle ? K.powerP : K.power, ref = particle ? K.refP : K.ref, mn = particle ? K.minP : K.min, mx = particle ? K.maxP : K.max;
    const lo = Math.max(0.01, Math.min(mn, mx)), hi = Math.max(lo, mx);
    const k = K.auto ? clamp(Math.pow(Math.max(K.minDist || 5, dist) / Math.max(1e-3, ref), pw), lo, hi) : Math.max(0.01, K.fixed);
    return cap > 0 ? Math.min(k, cap) : k;
  }
  /** Reference Lview: the width of the reference view at distance d (limits the length of a projectile ribbon). */
  const viewWidth = d => 2 * Math.max(5, d) * Math.tan(45 * Math.PI / 360) * (16 / 9);

  // ---------------------------------------------------------------- particle speed profile (reference 2693-2716)
  /** Distance flown after t seconds. A puff keeps v0 for the first t1 seconds, then eases to the speed vT so it arrives at the target distance at time T;
      after T the speed changes by `a` (negative: slows to a stop; positive: speeds up to `cap`). */
  function profDist(t, T, t1, v0, vT, a, cap) {
    if (t <= t1) return v0 * t;
    const tau = T - t1; let S = v0 * t1;
    if (t <= T) { const x = t - t1, q = 1 - x / tau; return S + vT * x + (v0 - vT) * tau / 3 * (1 - q * q * q); }
    S += vT * tau + (v0 - vT) * tau / 3;
    const x = t - T;
    if (a < 0) { const xs = vT / -a; return S + (x <= xs ? vT * x + a * x * x / 2 : vT * xs / 2); }
    if (a > 0 && cap > vT) { const xc = (cap - vT) / a; return S + (x <= xc ? vT * x + a * x * x / 2 : vT * xc + a * xc * xc / 2 + cap * (x - xc)); }
    return S + vT * x + a * x * x / 2;
  }
  const nz = (v, d) => (v === undefined || v === null ? d : v);
  const motOf = (wp, P) => ({ f: Math.max(0, nz(wp[P + 'VT'], 0)), h: Math.min(0.95, Math.max(0, nz(wp[P + 'Hold'], 0))), a: nz(wp[P + 'Acc'], 0), cap: Math.max(0, nz(wp[P + 'Cap'], 0)) });
  const motG = m => m.h + 3 * (1 - m.h) / (1 + 2 * m.f);                       // phase A lasts G x D / v0
  function motionPlan(v0, D, m) { const T = motG(m) * D / v0; return { T, mo: { t1: m.h * D / v0, vT: m.f * v0, acc: m.a * v0, cap: m.cap * v0 } }; }

  // ---------------------------------------------------------------- shields (reference 2961-2966)
  /** Shield radius as a multiple of the craft radius, by class diameter: radSmallMul at radSmallSize and below, radMidMul at radMidSize, radBigMul at radBigSize and above. */
  function shieldMul(sz, SH) {
    SH = SH || STS.data.view.shield;
    if (sz <= SH.radSmallSize) return SH.radSmallMul;
    if (sz >= SH.radBigSize) return SH.radBigMul;
    if (sz <= SH.radMidSize) return SH.radSmallMul + (SH.radMidMul - SH.radSmallMul) * (sz - SH.radSmallSize) / Math.max(1e-6, SH.radMidSize - SH.radSmallSize);
    return SH.radMidMul + (SH.radBigMul - SH.radMidMul) * (sz - SH.radMidSize) / Math.max(1e-6, SH.radBigSize - SH.radMidSize);
  }
  const shieldRadius = (OD, Rb, SH) => shieldMul(OD, SH) * Rb;
  /** Part of the way from the hit to the equator that a shield ring travels (0 = no ring). result: 'deflected' | 'penetrated' | 'bypass' (a bypass shows nothing). */
  function ringFactor(result, power, SH) {
    SH = SH || STS.data.view.shield;
    if (result === 'penetrated') return SH.ringPen;
    if (result !== 'deflected') return 0;
    return power < SH.ringNone ? 0 : power < SH.ringFull ? SH.ringMid : 1;
  }
  /** Reaction strength and sizes of a shield hit (reference shieldHit): wave strength, impact glow width, ring thickness, and the size factor for a weak shot on a big craft. */
  function shieldReaction(power, Rb, SH) {
    SH = SH || STS.data.view.shield;
    const fx = SH.scaleOn ? clamp(power * SH.scaleRef / Rb, SH.scaleMin, 1) : 1;
    const str = clamp(0.5 + 0.25 * power, 0.6, 2.4) * SH.wave * fx, sf = 0.4 + 0.3 * power;
    return { fx, str, glow: Math.max(0.5, 5 * sf * fx), ringW: Math.max(0.3, 2.4 * sf * fx) };
  }

  // ---------------------------------------------------------------- rays through the hull (reference shipRay 3149-3171)
  /** A ray (origin o, direction d, both in the ship frame) through the cuboids { c, h } (centre, half sizes). Returns null when it misses every box. */
  function rayBoxes(boxes, o, d) {
    const keys = ['x', 'y', 'z'], hits = [];
    boxes.forEach((b, i) => {
      let tmin = -Infinity, tmax = Infinity, ax = 0, oax = 0, ok = true;
      for (let k = 0; k < 3; k++) {
        const kk = keys[k], oc = o[kk] - b.c[kk], hk = b.h[kk];
        if (Math.abs(d[kk]) < 1e-9) { if (Math.abs(oc) > hk) { ok = false; break; } continue; }
        let a = (-hk - oc) / d[kk], c = (hk - oc) / d[kk]; if (a > c) { const t = a; a = c; c = t; }
        if (a > tmin) { tmin = a; ax = k; } if (c < tmax) { tmax = c; oax = k; }
      }
      if (ok && tmax >= tmin && tmax > 0) hits.push({ tIn: Math.max(tmin, 0), tOut: tmax, ax, oax, i });
    });
    if (!hits.length) return null;
    hits.sort((a, b) => a.tIn - b.tIn);
    let last = hits[0]; for (const h of hits) if (h.tOut > last.tOut) last = h;
    const f = hits[0], nIn = { x: 0, y: 0, z: 0 }, nOut = { x: 0, y: 0, z: 0 };
    nIn[keys[f.ax]] = -Math.sign(d[keys[f.ax]]) || 1; nOut[keys[last.oax]] = Math.sign(d[keys[last.oax]]) || 1;
    const at = t => ({ x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t });
    return { tIn: f.tIn, tOut: last.tOut, pIn: at(f.tIn), pOut: at(last.tOut), nIn, nOut, aIn: f.ax, aOut: last.oax, bIn: f.i, bOut: last.i };
  }
  /** Distance along the ray (o, unit d) to the front of the sphere (centre c, radius r), or null when it never gets there (or the origin is already inside). */
  function raySphere(o, d, c, r) {
    const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z, b = ox * d.x + oy * d.y + oz * d.z, q = ox * ox + oy * oy + oz * oz - r * r;
    if (q <= 0) return null;
    const disc = b * b - q; if (disc < 0) return null;
    const t = -b - Math.sqrt(disc); return t < 0 ? null : t;
  }
  /** Hull marks never exceed 15 % of the craft diameter nor the face they sit on (reference faceCap). */
  function faceCap(boxes, OD, bi, ax, r) {
    const h = boxes[bi].h, dims = ['x', 'y', 'z'].filter((_, i) => i !== ax).map(k => h[k] * 2);
    return Math.min(r, 0.15 * OD, 0.45 * Math.min(...dims));
  }
  /** A point inside a box picked by the roll u in [0, 1): boxes are chosen by volume (reference pickAimBox); r1..r3 in [0, 1) place the point inside the middle 60 % of the box. */
  function aimPoint(boxes, u, r1, r2, r3) {
    let tot = 0; for (const b of boxes) tot += b.h.x * b.h.y * b.h.z;
    let r = u * tot, pick = boxes[0]; for (const b of boxes) { r -= b.h.x * b.h.y * b.h.z; if (r <= 0) { pick = b; break; } }
    return { x: pick.c.x + (r1 * 2 - 1) * pick.h.x * 0.6, y: pick.c.y + (r2 * 2 - 1) * pick.h.y * 0.6, z: pick.c.z + (r3 * 2 - 1) * pick.h.z * 0.6 };
  }
  /** How far along a shot's flight it is at time t (0 at firedAt, 1 at arrivesAt; past 1 for a shot that flies on after a miss). */
  const flightFraction = (t, firedAt, arrivesAt) => (arrivesAt > firedAt ? (t - firedAt) / (arrivesAt - firedAt) : 1);

  // ---------------------------------------------------------------- events to effects
  const WEAPON_KEYS = { small_cannon: 'small_cannon', medium_cannon: 'medium_cannon' };
  const weaponKey = type => WEAPON_KEYS[type] || 'small_cannon';
  /** What an event looks like. Returns null for events with no effect in step 11 (condition changes, explosions: step 12). Pure: nothing is drawn.
      ShotFired       a projectile with launch fx; a miss that is a huge miss flies wide of the craft (the simulation's own miss point)
      ProjectileRedirected   the shot restarts from where it is and ends at the new miss point
      ProjectileArrived      the shot has reached its end (a miss flies on a little; a hit waits for its shield and hull events)
      ShieldHit       absorbed: a flash (and a ring by the weapon's power) at the sphere, the shot ends there; penetrated: the shot goes on, with the penetration flashes;
                      bypass (depleted shield): nothing on the sphere, the shot goes on
      ComponentHit    entry fx where the shot enters the hull and exit fx where it leaves (also with outcome null: a craft already burning), hull or reactor */
  function effectFor(ev) {
    switch (ev.type) {
      case 'ShotFired': return { kind: 'shot', id: ev.projectileId, weapon: weaponKey(ev.weaponType), hit: !!ev.hit, wide: !!ev.hugeMiss };
      case 'ProjectileRedirected': return { kind: 'redirect', id: ev.projectileId };
      case 'ProjectileArrived': return { kind: 'arrive', id: ev.projectileId, hit: !!ev.hit };
      case 'ShieldHit': {
        const mode = ev.result === 'deflected' ? 'absorb' : ev.result === 'penetrated' ? 'pen' : 'none';
        return { kind: 'shield', id: ev.projectileId, targetId: ev.targetId, mode, weapon: weaponKey(ev.weaponType), result: ev.result, depleted: !!ev.depleted, integrity: ev.integrity, max: ev.max };
      }
      case 'ComponentHit': return { kind: 'hull', id: ev.projectileId, targetId: ev.targetId, component: ev.component, entry: true, exit: true, visualOnly: ev.outcome === null };
      default: return null;
    }
  }

  STS.view.fxMath = { kappa, viewWidth, profDist, motOf, motG, motionPlan, shieldMul, shieldRadius, ringFactor, shieldReaction, rayBoxes, raySphere, faceCap, aimPoint, flightFraction, weaponKey, effectFor, clamp };
})(typeof globalThis !== 'undefined' ? globalThis : window);
