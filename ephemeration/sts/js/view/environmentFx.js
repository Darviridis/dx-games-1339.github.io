/* Environment looks (step 13): the rocks of asteroid fields (heat glow, scorch, visual impulse, disintegration of rocks a Reactor Bloom removes) and gas clouds drifting with the wind.
   Visual only. The logical areas and their visibility numbers are in sim/environment.js; this file never changes a rule. Reference: scaling_arena_v12.html (asteroid fields,
   gas clouds). Pushing of rocks by ships is NOT done (not in the spec).

   const env = STS.view.createEnvironmentFx({ T, group, soft, hover, rock-sets are given later })
   env.setMap(areas, rockSets, gasList)  after buildMap: the instanced rock sets { mesh, saved, rocks[{x,y,size,gone}] } and the gas puff lists
   env.event(ev)         queue a simulation event (ShotFired, CraftExploded); played when the effect clock reaches its time
   env.dissolve(rocks, at)   start the disintegration of rocks (already marked gone by the battlefield) when the clock reaches `at`
   env.frame(now, dt)    advance on the effect clock (simulated seconds); the gas keeps drifting with real time outside a battle (now = null)
   env.reset()           forget every running effect (a restart); the battlefield restores the rocks
   Fixed-size pool of flash/dust sprites (no new lights, no per-hit allocation of meshes). */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};

  function createEnvironmentFx(ctx) {
    const T = ctx.T, V3 = T.Vector3, DATA = STS.data, E = DATA.view.environment, RK = E.rocks, GS = E.gas, HOVER = ctx.hover;
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const pending = []; let head = 0;
    let sets = [], gas = [], act = new Map();                    // act: rock -> its running state
    const HOT = new T.Color(RK.heat.color);

    // ---- sprite pool (flashes and dust)
    const pool = [];
    for (let i = 0; i < RK.sprites; i++) {
      const spr = new T.Sprite(new T.SpriteMaterial({ map: ctx.soft, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0 }));
      spr.visible = false; spr.renderOrder = 6; ctx.group.add(spr);
      pool.push({ spr, t: 0, dur: 1, s0: 1, s1: 1, op: 1, v: new V3(), drag: 0, on: false });
    }
    const HL = RK.halo, halos = [];                                  // red halos of hot rocks: a fixed pool, a sprite per hot rock while it glows
    for (let i = 0; i < HL.pool; i++) {
      const spr = new T.Sprite(new T.SpriteMaterial({ map: ctx.soft, color: HL.lo, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0 }));
      spr.visible = false; spr.renderOrder = 5; ctx.group.add(spr); halos.push({ spr, on: false });
    }
    const haloLo = new T.Color(HL.lo), haloHi = new T.Color(HL.hi);
    function takeHalo(a) { if (a.halo) return; for (const h of halos) if (!h.on) { h.on = true; a.halo = h; h.spr.visible = true; return; } }
    function giveHalo(a) { if (a.halo) { a.halo.on = false; a.halo.spr.visible = false; a.halo = null; } }
    let cursor = 0;
    function sprite(pos, vel, s0, s1, dur, color, additive, op, drag) {
      const p = pool[cursor]; cursor = (cursor + 1) % pool.length;          // the oldest is reused when the pool is full
      p.on = true; p.t = 0; p.dur = Math.max(0.05, dur); p.s0 = s0; p.s1 = s1; p.op = op; p.drag = drag || 0; p.v.copy(vel);
      p.spr.position.copy(pos); p.spr.material.color.set(color); p.spr.material.blending = additive ? T.AdditiveBlending : T.NormalBlending; p.spr.material.needsUpdate = true;
      p.spr.material.opacity = op; p.spr.scale.set(s0, s0, 1); p.spr.visible = true;
    }
    function stepSprites(dt) {
      for (const p of pool) {
        if (!p.on) continue;
        p.t += dt; const k = p.t / p.dur;
        if (k >= 1) { p.on = false; p.spr.visible = false; continue; }
        p.spr.position.addScaledVector(p.v, dt); p.v.multiplyScalar(Math.exp(-p.drag * dt));
        const s = p.s0 + (p.s1 - p.s0) * k; p.spr.scale.set(s, s, 1); p.spr.material.opacity = p.op * (1 - k) * (1 - k);
      }
    }

    // ---- rocks
    const rockPos = (set, i, out) => out.set(set.saved[i * 16 + 12], set.saved[i * 16 + 13], set.saved[i * 16 + 14]);
    const tmp = new V3(), tmp2 = new V3();
    function state(set, r) {
      let a = act.get(r);
      if (!a) { a = { set, r, i: set.rocks.indexOf(r), h: 0, h0: 0, hT: 1e9, peak: 1, off: new V3(), vel: new V3(), dis: -1, delay: 0, gone: false }; act.set(r, a); }
      return a;
    }
    function heat(set, r, peak) {
      const a = state(set, r); if (a.dis >= 0) return;
      takeHalo(a); a.h0 = a.h; a.hT = 0; a.peak = Math.max(a.peak * (a.h > 0.05 ? 1 : 0), peak, 0.3);
      const m = set.mesh, c = RK.scorch, col = new T.Color(); m.getColorAt(a.i, col);          // scorch: every hit darkens the rock a little, down to a limit
      col.setScalar(Math.max(c.min, col.r * (1 - c.step))); m.setColorAt(a.i, col); m.instanceColor.needsUpdate = true;
    }
    function scorch(set, r) { const i = set.rocks.indexOf(r), c = RK.scorch, col = new T.Color(); set.mesh.getColorAt(i, col); col.setScalar(Math.max(c.min, col.r * (1 - c.step))); set.mesh.setColorAt(i, col); set.mesh.instanceColor.needsUpdate = true; }
    function flash(r, E3, size) {
      const H = RK.heat; tmp.copy(E3);
      sprite(tmp, tmp2.set(0, 0, 0), H.flashSize * Math.max(0.6, size / 6), H.flashSize * Math.max(0.6, size / 6) * 2.2, H.flashTime, H.flash, true, 1, 0);
    }
    function impulse(set, r, cx, cy, radius, speed) {
      const a = state(set, r); if (a.dis >= 0) return;
      const dx = r.x - cx, dy = r.y - cy, d = Math.hypot(dx, dy) || 1, f = 1 - clamp(d / radius, 0, 1);
      const v = speed * (0.25 + 0.75 * f) / Math.max(1, Math.sqrt(r.size / 4));            // big rocks barely move
      a.vel.x += dx / d * v; a.vel.z += -dy / d * v; a.vel.y += (Math.random() * 2 - 1) * v * 0.15;
    }
    function startDis(a) {
      const D = RK.dissolve; a.dis = 0; a.h0 = 1; a.h = 1; a.hT = 1e9;
      rockPos(a.set, a.i, tmp);
      for (let k = 0; k < D.dust; k++) {
        const v = new V3((Math.random() * 2 - 1), (Math.random() * 2 - 1) * 0.5, (Math.random() * 2 - 1)).multiplyScalar(D.dustSpeed * (0.4 + Math.random()));
        sprite(tmp.clone().add(a.off), v, a.r.size * 0.7, a.r.size * (1.6 + Math.random()), D.dustLife * (0.6 + 0.4 * Math.random()), k % 2 ? '#8b8174' : '#ffb25a', k % 2 === 0, 0.55, 1.2);
      }
      sprite(tmp.clone().add(a.off), tmp2.set(0, 0, 0), a.r.size * 1.6, a.r.size * 3.4, 0.5, RK.heat.flash, true, 0.9, 0);
    }
    function write(a) {
      const set = a.set, m = set.mesh, arr = m.instanceMatrix.array, sv = set.saved, o = a.i * 16;
      let s = 1; if (a.dis >= 0) s = 1 - sstep(0.35, 1, a.dis / RK.dissolve.time);
      if (s <= 0.002) { arr.fill(0, o, o + 15); a.gone = true; }
      else {
        for (let k = 0; k < 12; k++) arr[o + k] = sv[o + k] * s;
        arr[o + 12] = sv[o + 12] + a.off.x; arr[o + 13] = sv[o + 13] + a.off.y; arr[o + 14] = sv[o + 14] + a.off.z; arr[o + 15] = 1;
      }
      m.instanceMatrix.needsUpdate = true;
      const att = m.geometry.attributes.aHeat; att.array[a.i] = a.h; att.needsUpdate = true;
      if (a.halo) {                                                                       // red halo: grows and brightens with the heat, from dark red to orange-red
        const hh = Math.min(1.4, a.h), sp = a.halo.spr;
        if (a.gone || hh < 0.01) { giveHalo(a); return; }
        sp.material.color.copy(haloLo).lerp(haloHi, clamp((hh - 0.35) / 0.9, 0, 1)); sp.material.opacity = Math.min(1, hh * 0.9) * HL.glow;
        sp.scale.setScalar(a.r.size * 1.3 * (2 + 1.6 * hh) * HL.size * s); sp.position.set(sv[o + 12] + a.off.x, sv[o + 13] + a.off.y, sv[o + 14] + a.off.z);
      }
    }
    function stepRocks(dt) {
      const P = RK.impulse, H = RK.heat, D = RK.dissolve;
      for (const [r, a] of act) {
        if (a.dis >= 0) {                                   // disintegrating: glows hot, shrinks and drifts, jitters
          a.dis += dt; a.h = Math.min(1.5, D.glow) * (1 - sstep(0.7, 1, a.dis / D.time)); a.off.addScaledVector(a.vel, dt); a.vel.multiplyScalar(Math.exp(-0.8 * dt));
          write(a); if (a.gone) { giveHalo(a); act.delete(r); a.set.mesh.geometry.attributes.aHeat.array[a.i] = 0; }
          continue;
        }
        if (a.hT < 1e9) {                                   // heat: quick rise, then a squared fade (reference law)
          a.hT += dt;
          a.h = a.hT < H.rise ? a.h0 + (1 - a.h0) * a.hT / H.rise : Math.pow(Math.max(0, 1 - (a.hT - H.rise) / H.fade), H.curve);
          a.h = Math.pow(a.h, 1) * a.peak; if (a.hT >= H.rise + H.fade) { a.h = 0; a.hT = 1e9; a.peak = 1; giveHalo(a); }
        }
        const still = a.vel.lengthSq() < 1e-4 && a.off.lengthSq() < 1e-4;
        if (!still) {                                       // visual impulse: a damped spring brings the rock home (a rubber band, like the reference)
          a.vel.addScaledVector(a.off, -P.spring * dt).multiplyScalar(Math.exp(-P.damping * dt)); a.off.addScaledVector(a.vel, dt);
          if (a.vel.lengthSq() < 1e-5 && a.off.lengthSq() < 1e-5) { a.vel.set(0, 0, 0); a.off.set(0, 0, 0); }
        }
        write(a);
        if (a.hT >= 1e9 && a.h === 0 && a.vel.lengthSq() === 0 && a.off.lengthSq() === 0) { giveHalo(a); act.delete(r); }
      }
    }

    // ---- gas
    function respawn(g, i, pre) {
      const P = g.puffs[i], R = g.r, ang = GS.windDir * Math.PI / 180, wx = Math.cos(ang), wy = Math.sin(ang);
      const l = (g.rnd() * 2 - 1) * R * 0.98, chord = Math.sqrt(Math.max(0, R * R - l * l));
      P.x = -wx * chord - wy * l; P.y = -wy * chord + wx * l;               // on the upwind edge of the circle (area frame, map axes)
      P.travel = Math.max(R * 0.2, 2 * chord * (0.5 + g.rnd() * 0.9)); P.dist = 0; P.spd = 0.8 + 0.4 * g.rnd(); P.op = 0.7 + 0.3 * g.rnd();
      if (pre) { const d = g.rnd() * P.travel; P.x += wx * d; P.y += wy * d; P.dist = d; }
    }
    function stepGas(dt) {
      const ang = GS.windDir * Math.PI / 180, wx = Math.cos(ang), wy = Math.sin(ang), ws = Math.max(0, GS.windSpeed);
      for (const g of gas) for (let i = 0; i < g.puffs.length; i++) {
        const P = g.puffs[i];
        if (dt > 0) { const st = ws * P.spd * dt; P.x += wx * st; P.y += wy * st; P.dist += st; if (P.dist >= P.travel) respawn(g, i, false); }
        const p = Math.min(1, P.dist / P.travel), env = sstep(0, 0.18, p) * (1 - sstep(0.55, 1, p));
        P.mesh.position.set(g.x + P.x, P.h, -(g.y + P.y));
        const sz = P.size * (0.85 + 0.4 * p); P.mesh.scale.set(sz, sz, 1);
        P.mesh.material.opacity = GS.opacity * g.intensity * P.op * env * (P.veil ? 0.6 : 1);
      }
    }

    function setMap(rockSets, gasAreas) {
      for (const a of act.values()) { /* the meshes are being thrown away with the map */ }
      for (const h of halos) { h.on = false; h.spr.visible = false; } act.clear(); pending.length = 0; head = 0; sets = rockSets;
      for (const p of pool) { p.on = false; p.spr.visible = false; }
      gas = gasAreas;
      for (const g of gas) { for (let i = 0; i < g.puffs.length; i++) respawn(g, i, true); }
      stepGas(0);
    }

    // ---- events
    function shot(ev) {                                       // the shot flies on (asteroids never stop a shot): a rock on its line gets the weapon's contact fx where the shot enters, exit sparks where it leaves
      const fx = ev.from.x, fy = ev.from.y, sx = ev.to.x - fx, sy = ev.to.y - fy, len2 = sx * sx + sy * sy || 1, len = Math.sqrt(len2), flight = Math.max(1e-3, ev.arrivesAt - ev.time), dx = sx / len, dy = sy / len;
      const C = RK.classes, wkey = STS.view.fxMath.weaponKey(ev.weaponType);
      for (const set of sets) set.rocks.forEach((r, i) => {
        if (r.gone) return;
        const u = clamp(((r.x - fx) * sx + (r.y - fy) * sy) / len2, 0, 1), px = fx + sx * u, py = fy + sy * u, rad = r.size * 0.8, dd = Math.hypot(r.x - px, r.y - py);
        const ry = set.saved[i * 16 + 13];
        if (dd > rad || Math.abs(ry - HOVER) > rad + 1) return;
        const dz = ry - HOVER, half = Math.sqrt(Math.max(0, rad * rad - dd * dd - dz * dz)), uE = clamp(u - half / len, 0, 1), uX = clamp(u + half / len, 0, 1);
        const E = { x: fx + sx * uE, y: fy + sy * uE }, X = { x: fx + sx * uX, y: fy + sy * uX };
        const nrm = P => { const nx = P.x - r.x, ny = P.y - r.y, nz = HOVER - ry, l = Math.hypot(nx, ny, nz) || 1; return new V3(nx / l, nz / l, -ny / l); };    // outward normal in world axes
        const cls = r.size < C.small ? 0 : r.size < C.medium ? 1 : 2;
        pending.push({ time: ev.time + flight * uE, kind: 'enter', set, r, cls, wkey, E: new V3(E.x, HOVER, -E.y), nE: nrm(E), size: r.size });
        if (uX > uE) pending.push({ time: ev.time + flight * uX, kind: 'leave', set, r, cls, wkey, X: new V3(X.x, HOVER, -X.y), nX: nrm(X), dir: new V3(dx, 0, -dy) });
      });
      pending.sort((a, b) => a.time - b.time);
    }
    function blast(ev) {
      const P = RK.impulse;
      for (const set of sets) set.rocks.forEach(r => {
        if (r.gone) return;
        const d = Math.hypot(r.x - ev.x, r.y - ev.y);
        if (d - r.size <= ev.smallRadius) { if (ev.kind !== 'bloom') heat(set, r, 1); }
        if (d - r.size <= ev.largeRadius) impulse(set, r, ev.x, ev.y, ev.largeRadius, P.speed);
      });
    }
    function event(ev) {
      if (!sets.length) return;
      if (ev.type === 'ShotFired') shot(ev);
      else if (ev.type === 'CraftExploded') { pending.push({ time: ev.time, kind: 'blast', ev }); pending.sort((a, b) => a.time - b.time); }
    }
    function dissolve(rocks, at) { pending.push({ time: at, kind: 'dis', rocks }); pending.sort((a, b) => a.time - b.time); }
    function play(p) {
      if (p.kind === 'enter') {
        if (p.r.gone && !act.has(p.r)) return;
        if (p.cls < 2) { heat(p.set, p.r, 1); flash(p.r, p.E, p.size); }                      // small and medium rocks glow and flash (large ones only darken)
        else { const st = state(p.set, p.r); if (st.dis < 0) scorch(p.set, p.r); }
        ctx.impact(p.wkey, p.E, p.nE, null, null, null, true, false);                          // the weapon's contact smoke, flash disc and light
      }
      else if (p.kind === 'leave') { if (p.r.gone && !act.has(p.r)) return; if (p.cls >= 1) ctx.impact(p.wkey, null, null, p.X, p.nX, p.dir, false, true); }
      else if (p.kind === 'blast') blast(p.ev);
      else if (p.kind === 'dis') for (const r of p.rocks) { const a = state(r.set, r.r); if (a.dis < 0) { startDis(a); const dx = r.r.x - r.cx, dy = r.r.y - r.cy, d = Math.hypot(dx, dy) || 1; a.vel.set(dx / d * 1.5, 0.4, -dy / d * 1.5); } }
    }

    function frame(now, dt) {
      if (now !== null) while (head < pending.length && pending[head].time <= now + 1e-9) play(pending[head++]);
      if (head > 64 && head >= pending.length) { pending.length = 0; head = 0; }
      stepRocks(dt); stepSprites(dt); stepGas(dt);
    }
    function reset() { for (const h of halos) { h.on = false; h.spr.visible = false; } act.clear(); pending.length = 0; head = 0; for (const p of pool) { p.on = false; p.spr.visible = false; } }
    function busy() { return act.size + pending.length - head; }
    function dispose() { for (const p of pool) { ctx.group.remove(p.spr); p.spr.material.dispose(); } for (const h of halos) { ctx.group.remove(h.spr); h.spr.material.dispose(); } }
    return { setMap, event, dissolve, frame, reset, busy, dispose };
  }

  /** Make a rock material glow per instance: the geometry carries an `aHeat` attribute (0..1+); heat adds an orange-to-yellow emissive. */
  function rockHeatPatch(T, material) {
    const H = STS.data.view.environment.rocks.heat, hot = new T.Color(H.color), flash = new T.Color(H.flash);
    material.onBeforeCompile = sh => {
      sh.uniforms.uHot = { value: hot }; sh.uniforms.uFlash = { value: flash };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aHeat; varying float vHeat;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeat = aHeat;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHeat; uniform vec3 uHot; uniform vec3 uFlash;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += mix(uHot, uFlash, clamp(vHeat - 0.8, 0.0, 1.0)) * min(vHeat, 1.6) * 1.8;');
    };
    return material;
  }
  STS.view.createEnvironmentFx = createEnvironmentFx;
  STS.view.rockHeatPatch = rockHeatPatch;
})(typeof globalThis !== 'undefined' ? globalThis : window);
