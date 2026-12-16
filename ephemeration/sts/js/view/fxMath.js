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
     effectFor(ev)                  what an event looks like: the mapping from simulation events to effect descriptors (nothing is drawn here)
   Step 12 (destruction, pure): sstep / eOut, bloomPhases / bloomState / explosionBall (the Reactor Bloom clock), blastLight, ringState / zoneRing (shock rings),
     wreckHeat / planWreck / flyerDist / flyerPlan (wreckage and flying pieces), lensRadius / lensStrength (the distortion spheres), shipRayWorld (a world ray in a craft's frame) */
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


  // ---------------------------------------------------------------- step 12: destruction (reference 3958-4124, 4944-5243, 5529-5695)
  const sstep = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const eOut = k => 1 - Math.pow(1 - clamp(k, 0, 1), 3);

  /** The three phases of a Reactor Bloom scaled so that they add up to the fuse (the data has 8 + 4 + 1.5 = 13.5 s = rules.reactorBloom.fuse, scale 1).
      active = the simulation's rules.reactorBloom.active: the moment the reactor consumes the craft (elimination); the phase after it (consume + charge) is split by the data's ratio.
      Without `active` all three are scaled by the same factor. */
  function bloomPhases(fuse, B, active) {
    B = B || STS.data.view.bloom;
    if (active > 0 && active < fuse) { const rest = fuse - active, sum = B.consumeTime + B.chargeTime; return { bloom: active, consume: rest * B.consumeTime / sum, charge: rest * B.chargeTime / sum, total: fuse }; }
    const sum = B.bloomTime + B.consumeTime + B.chargeTime, f = fuse / sum;
    return { bloom: B.bloomTime * f, consume: B.consumeTime * f, charge: B.chargeTime * f, total: fuse };
  }
  /** The bloom at time t after it started (reference stepBloom, before the explosion): k build-up 0..1, L intensity (starts at B.start and keeps climbing), C consumption 0..1
      (begins when the build-up is done, which is when the simulation eliminates the craft), hull = how much of the hull is left (1 solid, 0 gone), hold = seconds the formed ball has held, ballR its radius (craft radius Rb,
      su = Rb / refShip), ballA its opacity, exploding = the fuse is over. */
  function bloomState(t, P, B, Rb, su) {
    const k = clamp(t / P.bloom, 0, 1), L = B.start + (1 - B.start) * Math.pow(k, 1.5), C = clamp((t - P.bloom) / P.consume, 0, 1);
    const hull = Math.pow(1 - sstep(0, 1, Math.min(1, C / B.hullGone)), 1.6), hold = Math.max(0, Math.min(t, P.total) - P.bloom - P.consume);
    const ballR = B.ballSize * Rb * (0.8 * C + 0.2 * sstep(0, 1, C)) + B.ballGrow * su * hold * sstep(0, 2, hold);
    return { k, L, C, hull, hold, ballR, ballA: sstep(0.1, 0.7, C), exploding: t >= P.total };
  }
  /** The ball after the fuse, t seconds into the explosion: radius (only grows, from r0 to maxR), opacity factor, halo factor, blueness, softness, the flash light and its reach, done. */
  function explosionBall(t, r0, maxR, B) {
    const u = Math.min(1, t / B.blastTime), eo = 1 - Math.pow(1 - u, 3), fu = sstep(0, 1, (t - B.blastTime * 0.35) / B.fadeTime), fade = 1 - fu;
    return { u, r: r0 + (maxR - r0) * (eo * eo * (3 - 2 * eo)), fade, haloK: fade * (1 + 1.2 * sstep(0, 0.2, u) * (1 - u)), blue: 0.85 * sstep(0, 0.5, u), soft: sstep(0, 0.4, u),
      flash: 70 * sstep(0, 0.25, t) * Math.pow(Math.max(0, 1 - t / 1.3), 2), reach: 14 + 56 * sstep(0, 0.4, t), done: fu >= 1 };
  }
  /** The light of a blast t seconds after it went off: a hard flash that drops into a flickering fire glow that cools from white-yellow to deep red. intensity is for destruction.light = 1. */
  function blastLight(t, light) {
    const li = (0.6 * Math.exp(-t * 9) + 0.4 * Math.exp(-t * 1.6)) * (0.85 + 0.15 * Math.sin(t * 47) * Math.sin(t * 31 + 1)), c = eOut(t / 2);
    return { intensity: light * 14 * li, r: 1, g: 0.94 - 0.5 * c, b: 0.78 - 0.68 * c };
  }
  /** A shock ring t seconds after the blast: cfg { on, size, time, delay, width, bright }, R the blast radius. scale: the plane's half size (the ring peaks at 0.96 of it). */
  function ringState(t, cfg, R) {
    const k = (t - cfg.delay) / cfg.time, on = !!cfg.on && k >= 0 && k < 1;
    if (!on) return { on: false };
    return { on: true, scale: R * cfg.size, uR: 0.96 * eOut(k), uW: 0.012 + cfg.width * (1 - k) * (1 - 0.6 * k), uA: cfg.bright * Math.pow(1 - k, 1.6) };
  }
  /** The ring that runs out to a danger zone radius (from the simulation's event): t seconds after the blast, zone { time, width, bright }. */
  function zoneRing(t, radius, zone) {
    const k = t / zone.time; if (!(k >= 0 && k < 1)) return { on: false };
    return { on: true, scale: radius / 0.96, uR: 0.96 * eOut(k), uW: 0.01 + zone.width * (1 - k), uA: zone.bright * Math.pow(1 - k, 1.4) };
  }
  /** How hot a wreck piece is t seconds after the blast: 1 = white hot, settling at `resting` (reference WRECK_RES) with the cooling time `cool`. */
  const wreckHeat = (t, cool, resting) => resting + (1 - resting) * Math.exp(-3 * t / cool);
  /** A quaternion for a uniformly random orientation (Shoemake) from three numbers in [0, 1). */
  function randomQuat(a, b, c) {
    const u1 = a, u2 = b * 2 * Math.PI, u3 = c * 2 * Math.PI;
    return { x: Math.sqrt(1 - u1) * Math.sin(u2), y: Math.sqrt(1 - u1) * Math.cos(u2), z: Math.sqrt(u1) * Math.sin(u3), w: Math.sqrt(u1) * Math.cos(u3) };
  }
  /** Half extents of the bounding box of a box with half sizes h turned by q. */
  function rotatedHalf(h, q) {
    const { x, y, z, w } = q, m = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)];
    return { x: Math.abs(m[0]) * h.x + Math.abs(m[3]) * h.y + Math.abs(m[6]) * h.z, y: Math.abs(m[1]) * h.x + Math.abs(m[4]) * h.y + Math.abs(m[7]) * h.z, z: Math.abs(m[2]) * h.x + Math.abs(m[5]) * h.y + Math.abs(m[8]) * h.z };
  }
  /** Static wreckage (reference spawnWreck): one piece per source cuboid ({ c, h, kind }) and 20 % more (rounded up), made by splitting pieces in halves along their longest side
      (bigger pieces are picked more often), each ending up 50 to 100 % of its size, placed once at a random orientation inside a box `spread` times the craft's own, never inside
      each other (60 tries, then an overlap is accepted), never below the floor (hover = the height of the craft's origin over the battle plane). rnd() gives numbers in [0, 1).
      Returns pieces { h, kind, q, hb, p } in the craft's frame, biggest first. */
  function planWreck(src, rnd, spread, extra, hover) {
    const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const b of src) for (const k of ['x', 'y', 'z']) { lo[k] = Math.min(lo[k], b.c[k] - b.h[k]); hi[k] = Math.max(hi[k], b.c[k] + b.h[k]); }
    const ctr = {}, half = {}; for (const k of ['x', 'y', 'z']) { ctr[k] = (lo[k] + hi[k]) / 2; half[k] = (hi[k] - lo[k]) / 2 * spread; }
    const vol = p => p.h.x * p.h.y * p.h.z, pieces = src.map(b => ({ h: { x: b.h.x, y: b.h.y, z: b.h.z }, kind: b.kind || 'hull' })), total = Math.ceil(src.length * (extra || 1.2));
    while (pieces.length < total) {
      let r = rnd() * pieces.reduce((a, p) => a + vol(p), 0), pick = pieces[pieces.length - 1];
      for (const p of pieces) { r -= vol(p); if (r <= 0) { pick = p; break; } }
      const ax = pick.h.x >= pick.h.y && pick.h.x >= pick.h.z ? 'x' : pick.h.y >= pick.h.z ? 'y' : 'z';
      pick.h[ax] *= 0.5; pieces.push({ h: { x: pick.h.x, y: pick.h.y, z: pick.h.z }, kind: pick.kind });
    }
    for (const p of pieces) { const m = 0.5 + 0.5 * rnd(); p.h.x *= m; p.h.y *= m; p.h.z *= m; }
    pieces.sort((a, b) => vol(b) - vol(a));
    const placed = [];
    for (const pc of pieces) {
      pc.q = randomQuat(rnd(), rnd(), rnd()); pc.hb = rotatedHalf(pc.h, pc.q);
      const floorY = pc.hb.y - hover + 0.02;
      const at = () => ({ x: ctr.x + (rnd() * 2 - 1) * half.x, y: Math.max(floorY, ctr.y + (rnd() * 2 - 1) * half.y), z: ctr.z + (rnd() * 2 - 1) * half.z });
      let pos = null;
      for (let tries = 0; tries < 60 && !pos; tries++) { const q = at(); if (!placed.some(o => Math.abs(o.p.x - q.x) < o.hb.x + pc.hb.x && Math.abs(o.p.y - q.y) < o.hb.y + pc.hb.y && Math.abs(o.p.z - q.z) < o.hb.z + pc.hb.z)) pos = q; }
      pc.p = pos || at(); placed.push(pc);
    }
    return pieces;
  }
  /** Distance a thrown piece has flown after t seconds: its speed falls with (1 - t / T)^2, so it starts fast and eases to a full stop after T seconds (v0 T / 3 in all). */
  function flyerDist(t, v0, T) { const k = Math.min(1, t / T); return v0 * T / 3 * (1 - Math.pow(1 - k, 3)); }
  /** The thrown pieces of one blast (reference spawnFlyers): how many and each piece's size, speed and stop time. rnd() in [0, 1); Rb = craft radius. jitter(r) is in [1 / sqrt(r), sqrt(r)]. */
  function flyerPlan(F, Rb, rnd) {
    const jitter = r => Math.pow(r, rnd() - 0.5), n = F.count + Math.floor(rnd() * (F.countRand + 1)), su = Rb / STS.data.view.destruction.refShip, v0 = F.speed * STS.data.view.destruction.refSpeed * su;
    const base = Math.max(0.03, Rb * F.size), out = [];
    for (let i = 0; i < n; i++) out.push({ hs: base * jitter(F.sizeRand), v: v0 * jitter(F.speedRand), stopK: 1 + rnd() * (F.stopRand - 1) });
    return out;
  }
  /** The distortion sphere i of a blast, k = 0..1 through its life: its radius in world units (grows fast, ease out). Bloom blasts: the main sphere ends at lensRadius x the ball's max radius. */
  function lensRadius(k, R, cfg, bloomMax, B) {
    if (bloomMax > 0 && cfg.main) return R * 0.12 + (B.lensRadius * bloomMax - R * 0.12) * eOut(k);
    return R * (0.12 + (cfg.radius - 0.12) * eOut(k));
  }
  /** How strongly a lens bends the picture: full at the start, gone at the end; none when the camera is inside the sphere (D / R < 1) or the centre is behind the camera. */
  const lensStrength = (k, strength, D, R, inFront, fadePow) => strength * Math.pow(1 - clamp(k, 0, 1), fadePow || 1.6) * sstep(1.0, 1.4, D / Math.max(1e-6, R)) * (inFront ? 1 : 0);
  /** A world ray (origin o, unit direction d) in a craft's own frame: the craft sits at pos and is turned about the vertical axis by yaw (three.js rotation.y). */
  function shipRayWorld(pos, yaw, o, d) {
    const c = Math.cos(yaw), s = Math.sin(yaw), rot = v => ({ x: c * v.x - s * v.z, y: v.y, z: s * v.x + c * v.z });   // inverse of rotation about Y by yaw
    return { o: rot({ x: o.x - pos.x, y: o.y - pos.y, z: o.z - pos.z }), d: rot(d) };
  }

  // ---------------------------------------------------------------- events to effects
  const WEAPON_KEYS = { small_cannon: 'small_cannon', medium_cannon: 'medium_cannon' };
  const weaponKey = type => WEAPON_KEYS[type] || 'small_cannon';
  /** What an event looks like. Returns null for events with no effect. Pure: nothing is drawn.
      ShotFired       a projectile with launch fx; a miss that is a huge miss flies wide of the craft (the simulation's own miss point)
      ProjectileRedirected   the shot restarts from where it is and ends at the new miss point
      ProjectileArrived      the shot has reached its end (a miss flies on a little; a hit waits for its shield and hull events)
      ShieldHit       absorbed: a flash (and a ring by the weapon's power) at the sphere, the shot ends there; penetrated: the shot goes on, with the penetration flashes;
                      bypass (depleted shield): nothing on the sphere, the shot goes on
      ComponentHit    entry fx where the shot enters the hull and exit fx where it leaves (also with outcome null: a craft already burning), hull or reactor;
                      step 12: scorch and heat marks at both points (not for a craft that is destroyed by the hit), glowing holes with smoke when the hit leaves the craft Damaged or
                      Disabled (hull), the blue ray of the shot that starts a Reactor Bloom (the damage ray in blue)
      ConditionChanged  the craft's drawn condition (grey hull for Damaged / Disabled, the bloom for `bloom`, the blast for `destroyed`: see CraftExploded); bloom -> destroyed with
                      cause 'consumed' is the reactor eliminating the craft (its hull dissolves into the ball, no blast)
      CraftExploded   the blast of a destroyed craft with its wreckage and thrown pieces (kind 'explosion'), or the explosion of a Reactor Bloom's ball (kind 'bloom': blue, no wreckage);
                      craft in `damaged` get penetration rays through their hull; craft in `removed` disintegrate; the zone radii give the danger zone rings */
  function effectFor(ev) {
    switch (ev.type) {
      case 'ShotFired': return { kind: 'shot', id: ev.projectileId, weapon: weaponKey(ev.weaponType), hit: !!ev.hit, wide: !!ev.hugeMiss };
      case 'ProjectileRedirected': return { kind: 'redirect', id: ev.projectileId };
      case 'ProjectileArrived': return { kind: 'arrive', id: ev.projectileId, hit: !!ev.hit };
      case 'ShieldHit': {
        const mode = ev.result === 'deflected' ? 'absorb' : ev.result === 'penetrated' ? 'pen' : 'none';
        return { kind: 'shield', id: ev.projectileId, targetId: ev.targetId, mode, weapon: weaponKey(ev.weaponType), result: ev.result, depleted: !!ev.depleted, integrity: ev.integrity, max: ev.max };
      }
      case 'ComponentHit': return { kind: 'hull', id: ev.projectileId, targetId: ev.targetId, component: ev.component, entry: true, exit: true, visualOnly: ev.outcome === null,
        reactor: ev.component === 'reactor', outcome: ev.outcome, marks: ev.outcome !== 'destroyed', holes: ev.component === 'hull' && (ev.outcome === 'damaged' || ev.outcome === 'disabled') };
      case 'ConditionChanged': return { kind: 'condition', craftId: ev.craftId, from: ev.from, to: ev.to, cause: ev.cause || null };
      case 'CraftExploded': return { kind: 'explode', craftId: ev.craftId, bloom: ev.kind === 'bloom', x: ev.x, y: ev.y, smallRadius: ev.smallRadius, largeRadius: ev.largeRadius, damaged: ev.damaged || [], removed: ev.removed || [] };
      default: return null;
    }
  }

  STS.view.fxMath = { kappa, viewWidth, profDist, motOf, motG, motionPlan, shieldMul, shieldRadius, ringFactor, shieldReaction, rayBoxes, raySphere, faceCap, aimPoint, flightFraction, weaponKey, effectFor, clamp,
    sstep, eOut, bloomPhases, bloomState, explosionBall, blastLight, ringState, zoneRing, wreckHeat, randomQuat, rotatedHalf, planWreck, flyerDist, flyerPlan, lensRadius, lensStrength, shipRayWorld };
})(typeof globalThis !== 'undefined' ? globalThis : window);
