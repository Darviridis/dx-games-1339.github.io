/* Combat effects, part 2a (step 12): marks on a craft that was hit, ported from the reference arena (scaling_arena_v12, "DAMAGE: decals, holes, rays, smoke", 3311-3416).
   Driven by effects.js, which hands over the ray of a hit through the hull; nothing here decides gameplay. Needs three.js r128.
     decals   a black scorch disc and a hot disc that cools (cream -> the weapon's heat colour -> black over `heatTime`) at every entry and exit point
     holes    a glowing hole with three crossed light rays along the shot line (entry and exit), for a craft that is left Damaged or Disabled
     smoke    grey smoke from the latest exit hole of a Damaged or Disabled craft, and a short burst of smoke from every exit hole (the weapon's exit smoke settings)
     rays     random penetration rays from the centre of an explosion through a craft that the small danger zone left Damaged (reference dangerZoneRays)
   const dmg = STS.view.createDamageFx(kit)   kit = { T, M (fxMath), look, ships, spawn, Kat, Kp, smokeRand, rndVec, hullContactFx, hullExitFx }
   dmg.marks(s, rb, dLocal, wp, opts)   decals at both ends of the ray rb (fxMath.rayBoxes result in the craft's frame), the exit smoker; opts.holes also adds the glowing holes and the hull smoke
   dmg.zoneRays(s, C, count)            penetration rays from the world point C through craft s            dmg.setMarksVisible(s, bool)   (the hull is dissolving into a ball of light)
   dmg.step(dt, now)   dmg.clear(s) / dmg.reset()   dmg.stats()   dmg.dispose()
   Ship fields used: s.dmg (made here), s.hAlpha (1 = hull solid; holes follow it), s.fxCond (the drawn condition, set by destructionFx). */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};

  function createDamageFx(kit) {
    const T = kit.T, V3 = T.Vector3, M = kit.M, D = STS.data.view.destruction, BL = STS.data.view.bloom, WFX = STS.data.view.weaponFx, ships = kit.ships, spawn = kit.spawn, Kat = kit.Kat, Kp = kit.Kp;
    const owned = [], own = o => { owned.push(o); return o; };
    const Z = new V3(0, 0, 1), HOT = new T.Color(0xfff2dc), BLACK = new T.Color(0), GLOW = new T.Color(D.holeGlow);
    const ORANGE_GLARE = new T.Color('#ffb25c'), BLUE = new T.Color(BL.color), BLUE_GLARE = new T.Color(BL.color).lerp(new T.Color(1, 1, 1), 0.35);      // the damage ray in the colour of a Reactor Bloom (orange: GLOW / #ffb25c)
    const _hc = new T.Color(), _hc2 = new T.Color(), _gc = new T.Color();
    const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _e = new V3(), _pl = new V3(), _nl = new V3(), _dl = new V3();
    const toWorld = (s, vL, out) => out.copy(vL).applyQuaternion(s.group.quaternion).add(s.group.position);
    const rotN = (s, n, out) => out.copy(n).applyQuaternion(s.group.quaternion);
    const su = s => s.Rb / STS.data.view.destruction.refShip;               // reference lengths are for a craft of radius refShip

    // ---- textures and shared resources (reference heatTex / discTex / rayTex) ----
    const radial = stops => {
      const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      for (const [o, a] of stops) r.addColorStop(o, 'rgba(255,255,255,' + a + ')'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return own(new T.CanvasTexture(c));
    };
    // Created on first use (step 16): a battle where nothing is ever hit on the hull never pays for them, and the renderer starts sooner.
    let _heat = null, _disc = null, _ray = null;
    const heatTex = () => _heat || (_heat = radial([[0, 1], [0.7, 0.9], [1, 0]]));
    const discTex = () => _disc || (_disc = radial([[0, 1], [0.88, 1], [1, 0]]));
    const rayTex = () => _ray || (_ray = (() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 128;
      const g = c.getContext('2d'), im = g.createImageData(64, 128);
      for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x++) {
        const u = Math.abs(x / 63 * 2 - 1), v = y / 127, a = Math.pow(Math.max(0, 1 - u * u), 2.2) * Math.pow(1 - v, 1.5) * Math.min(1, v * 40 + 0.2), i = (y * 64 + x) * 4;
        im.data[i] = im.data[i + 1] = im.data[i + 2] = 255; im.data[i + 3] = Math.round(a * 255);
      }
      g.putImageData(im, 0, 0); return own(new T.CanvasTexture(c));
    })());
    const planeGeo = own(new T.PlaneGeometry(1, 1));
    let _black = null;
    const blackMat = () => _black || (_black = own(new T.MeshBasicMaterial({ map: discTex(), color: 0x000000, transparent: true, opacity: 0.92, depthWrite: false })));   // every scorch mark looks the same: one material
    let marksCount = 0, holesCount = 0;

    const of = s => s.dmg || (s.dmg = { decals: [], holes: [], exitSmokers: [], smoker: null });
    const place = (mesh, s, pL, nL, off) => { mesh.position.copy(pL).addScaledVector(nL, off); mesh.quaternion.setFromUnitVectors(Z, nL); s.group.add(mesh); };
    const heatColor = (k, base) => (k < 0.3 ? _hc.copy(HOT).lerp(_hc2.set(base), k / 0.3) : _hc.set(base).lerp(BLACK, (k - 0.3) / 0.7));

    // ---- decals: scorch disc plus a hot disc that cools ----
    function disposeDecal(s, d) { s.group.remove(d.black); if (d.heat) { s.group.remove(d.heat); d.heat.material.dispose(); } }
    function addDecals(s, pL, nL, bi, ax, rBlack, rHeat, wp) {
      const st = of(s), off = 0.012 * (1 + s.OD / 20), boxes = s.spec.boxes;
      const rb = M.faceCap(boxes, s.OD, bi, ax, rBlack), rh = M.faceCap(boxes, s.OD, bi, ax, rHeat);
      const bm = new T.Mesh(planeGeo, blackMat()); bm.scale.set(rb * 2, rb * 2, 1); bm.renderOrder = 3; place(bm, s, pL, nL, off);
      const hm = new T.Mesh(planeGeo, new T.MeshBasicMaterial({ map: heatTex(), color: 0xfff2dc, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
      hm.scale.set(rh * 2, rh * 2, 1); hm.renderOrder = 4; place(hm, s, pL, nL, off * 2);
      st.decals.push({ black: bm, heat: hm, age: 0, base: wp.heat, time: wp.heatTime }); marksCount++;
      while (st.decals.length > D.maxDecals) disposeDecal(s, st.decals.shift());
    }
    function stepDecals(s, dt) {
      for (const d of s.dmg.decals) {
        if (!d.heat) continue;
        d.age += dt; const k = d.age / d.time;
        if (k >= 1) { s.group.remove(d.heat); d.heat.material.dispose(); d.heat = null; } else d.heat.material.color.copy(heatColor(k, d.base));
      }
    }

    // ---- holes: an inner glow spot and three crossed light rays along the shot line; lengths scale with the craft, with a floor by the camera distance ----
    function disposeHole(s, h) { s.group.remove(h.g); h.geo.dispose(); h.mat.dispose(); h.glare.material.dispose(); }
    function addHole(s, pL, nL, dirL, kind, wp, blue) {
      const st = of(s), k = Kat(toWorld(s, pL, _a), wp), sc = su(s), ofs = 0.02 * (1 + s.OD / 20), In = kind === 'In';
      const g = new T.Group(); g.position.copy(pL).addScaledVector(nL, ofs); g.quaternion.setFromUnitVectors(Z, dirL);
      const L = Math.max((In ? 2.5 : 6) * sc, 2 * k), w0 = Math.max((In ? 0.35 : 0.45) * sc, 0.3 * k) / 2, w1 = w0 * (In ? 2.5 : 3.6);
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(new Float32Array([-w0, 0, 0, w0, 0, 0, w1, 0, L, -w1, 0, L]), 3).setUsage(T.DynamicDrawUsage));
      geo.setAttribute('uv', new T.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)); geo.setIndex([0, 1, 2, 0, 2, 3]);
      const mat = new T.MeshBasicMaterial({ map: rayTex(), color: 0xffffff, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
      for (let i = 0; i < 3; i++) { const m = new T.Mesh(geo, mat); m.rotation.z = i * Math.PI / 3; m.frustumCulled = false; m.renderOrder = 5; g.add(m); }   // three planes around the axis: the shaft reads from any side
      const glare = new T.Sprite(new T.SpriteMaterial({ map: kit.look.soft, color: blue ? BLUE_GLARE : 0xffb25c, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
      const gs = Math.max(0.5 * sc, 0.7 * k); glare.scale.setScalar(gs); glare.renderOrder = 6; g.add(glare); s.group.add(g);
      st.holes.push({ g, geo, mat, glare, bright: In ? 0.6 : 1.1, pulse: 1, ph: Math.random() * 6.28, blue: !!blue, L, w0, w1, gs, gk: 1 }); holesCount++;
      while (st.holes.length > D.maxHoles) disposeHole(s, st.holes.shift());
    }
    function stepHoles(s, dt, now) {
      const ha = s.hAlpha === undefined ? 1 : s.hAlpha;
      for (const h of s.dmg.holes) {
        h.pulse *= Math.pow(0.25, dt);
        if (h.blue && s.rx) {                                                  // the blue ray grows with the bloom (demo: length 0.25 + 0.75 L, width 0.3 + 0.7 L, brighter), from the damage ray's size at the start
          const Lv = s.rx.lvl, S = BL.start, lk = (0.25 + 0.75 * Lv) / (0.25 + 0.75 * S), wk = (0.3 + 0.7 * Lv) / (0.3 + 0.7 * S);
          const p = h.geo.attributes.position, a = h.w0 * wk, b = h.w1 * wk, l = h.L * lk;
          p.setXYZ(0, -a, 0, 0); p.setXYZ(1, a, 0, 0); p.setXYZ(2, b, 0, l); p.setXYZ(3, -b, 0, l); p.needsUpdate = true;
          h.glare.scale.setScalar(h.gs * (1 + 3 * (Lv - S) / (1 - S))); h.gk = 1 + (Lv - S) / (1 - S);
        }
        const fl = 1 - 0.25 * (0.5 + 0.5 * Math.sin(now * 11 + h.ph) * Math.sin(now * 4.3 + h.ph * 2)), a = h.bright * h.gk * fl * (1 + 1.2 * h.pulse) * ha;
        _gc.copy(h.blue ? BLUE : GLOW).multiplyScalar(a * 0.55); h.mat.color.copy(_gc); h.glare.material.color.copy(h.blue ? BLUE_GLARE : ORANGE_GLARE).multiplyScalar(Math.min(1.5, a * 0.5));
      }
    }

    // ---- smoke: the latest exit hole of a Damaged or Disabled craft smokes all the time; every exit hole smokes for a while (the weapon's own exit smoke) ----
    function stepSmoke(s, dt) {
      const st = s.dmg, HS = D.hullSmoke;
      if (s.rx) return;                                                       // a Reactor Bloom: no hull smoke
      if ((s.fxCond === 'damaged' || s.fxCond === 'disabled') && st.smoker && s.group.visible) {
        const e = st.smoker; e.acc += HS.rate * dt * kit.rmK();
        if (e.acc > 40) e.acc = 40;                                           // a long frame never floods the pool
        const nW = rotN(s, e.nL, _b).clone(), pW = toWorld(s, e.pL, _c).clone(), sc = su(s), k = Kp(pW, e.wp), size = Math.max(0.5 * sc, 0.6 * k);
        while (e.acc >= 1) {
          e.acc -= 1;
          const v = kit.rndVec().multiplyScalar(0.25 * sc); if (v.dot(nW) < 0) v.addScaledVector(nW, -2 * v.dot(nW)); v.addScaledVector(nW, 0.8 * sc * (0.55 + Math.random() * 0.9)); v.multiplyScalar(HS.speed);
          const col = kit.smokeRand('#5c6168', null, HS.colRand);
          spawn(pW.clone().addScaledVector(nW, 0.05 * sc).addScaledVector(kit.rndVec(), 0.06 * sc), v, size * 0.4, size * 2.5 * (0.74 + 0.53 * Math.random()), 5 * (0.7 + 0.3 * Math.random()), col[0], false, 0.35, 0.8, 0.35 * sc, col[1]);
        }
      }
      for (let i = st.exitSmokers.length - 1; i >= 0; i--) {
        const e = st.exitSmokers[i]; e.age += dt;
        if (e.age >= e.dur) { st.exitSmokers.splice(i, 1); continue; }
        if (!s.group.visible) continue;
        e.acc = Math.min(40, e.acc + e.rate * (1 - e.age / e.dur) * dt * kit.rmK());
        const nW = rotN(s, e.nL, _b).clone(), pW = toWorld(s, e.pL, _c).clone(), k = Kp(pW, e.wp), size = e.wp.exitSmokeSize * k;
        while (e.acc >= 1) {
          e.acc -= 1;
          const v = kit.rndVec().multiplyScalar(0.35 * k); if (v.dot(nW) < 0) v.addScaledVector(nW, -2 * v.dot(nW)); v.addScaledVector(nW, k * (0.55 + Math.random() * 0.9)); v.multiplyScalar(e.wp.exitSpeed === undefined ? 1 : e.wp.exitSpeed);
          const col = kit.smokeRand(e.wp.exitColor, null, e.wp.exitColRand), mo = kit.profFor(v, e.wp, 'exit', k);
          spawn(pW.clone().addScaledVector(nW, 0.05).addScaledVector(kit.rndVec(), 0.1 * k), v, size * 0.4, size * 1.9 * (0.74 + 0.53 * Math.random()), e.life * (0.7 + 0.3 * Math.random()), col[0], false, e.op, e.drag, e.lift * k, col[1], 0, 0, mo[0], 0, 0, 0, 0, undefined, mo[1]);
        }
      }
    }

    // ---- the public entry: the marks of one ray through the hull ----
    /** rb = fxMath.rayBoxes result in the craft's frame, dL = the ray direction in that frame, wp = the weapon look; opts.holes: glowing holes and hull smoke (a craft left Damaged / Disabled);
        opts.blue: the shot that triggered a Reactor Bloom: the same holes and rays along the shot line, in the bloom's blue (they are made for every such shot, with or without opts.holes; no hull smoke). */
    function marks(s, rb, dL, wp, opts) {
      if (!s || !rb) return;
      const st = of(s);
      _pl.set(rb.pIn.x, rb.pIn.y, rb.pIn.z); _nl.set(rb.nIn.x, rb.nIn.y, rb.nIn.z);
      let k = Kat(toWorld(s, _pl, _a), wp);
      addDecals(s, _pl.clone(), _nl.clone(), rb.bIn, rb.aIn, wp.dmgSize * k, wp.heatSize * k, wp);
      const ray = !!(opts && (opts.holes || opts.blue)), blue = !!(opts && opts.blue);
      if (ray) addHole(s, _pl.clone(), _nl.clone(), _dl.copy(dL).negate().clone(), 'In', wp, blue);
      _pl.set(rb.pOut.x, rb.pOut.y, rb.pOut.z); _nl.set(rb.nOut.x, rb.nOut.y, rb.nOut.z);
      k = Kat(toWorld(s, _pl, _a), wp);
      addDecals(s, _pl.clone(), _nl.clone(), rb.bOut, rb.aOut, wp.dmgSize * k, wp.heatSize * k, wp);
      st.exitSmokers.push({ pL: _pl.clone(), nL: _nl.clone(), age: 0, acc: 0, wp, rate: wp.exitRate, dur: wp.exitDur, life: wp.exitLife, op: wp.exitOpacity, drag: wp.exitDrag, lift: wp.exitLift });
      if (ray) { addHole(s, _pl.clone(), _nl.clone(), _dl.copy(dL).clone(), 'Out', wp, blue); if (!blue) st.smoker = { pL: _pl.clone(), nL: _nl.clone(), acc: 0, wp }; }
    }

    /** Penetration rays from the centre C (a world point) through craft s: entry and exit fx, scorch marks, glowing holes and smoke (reference dangerZoneRays). */
    function zoneRays(s, C, count) {
      if (!s || s.d.removed) return;
      const wp = WFX.medium_cannon, boxes = s.spec.boxes;
      for (let i = 0; i < count; i++) {
        let rb = null, dW = null, lo = null, ld = null;
        for (let tries = 0; tries < 10 && !rb; tries++) {
          const b = boxes[Math.floor(Math.random() * boxes.length)];
          _a.set(b.c.x + (Math.random() * 2 - 1) * b.h.x * 0.9, b.c.y + (Math.random() * 2 - 1) * b.h.y * 0.9, b.c.z + (Math.random() * 2 - 1) * b.h.z * 0.9);
          toWorld(s, _a, _b); dW = _b.clone().sub(C); if (dW.lengthSq() < 1e-6) continue; dW.normalize();
          const r = M.shipRayWorld(s.group.position, s.group.rotation.y, { x: C.x, y: C.y, z: C.z }, { x: dW.x, y: dW.y, z: dW.z });
          lo = r.o; ld = r.d; rb = M.rayBoxes(boxes, lo, ld);
        }
        if (!rb) continue;
        _pl.set(rb.pIn.x, rb.pIn.y, rb.pIn.z); _nl.set(rb.nIn.x, rb.nIn.y, rb.nIn.z);
        toWorld(s, _pl, _c); rotN(s, _nl, _d);
        kit.hullContactFx(_c.clone(), _d.clone(), wp, Kat(_c, wp));
        _pl.set(rb.pOut.x, rb.pOut.y, rb.pOut.z); _nl.set(rb.nOut.x, rb.nOut.y, rb.nOut.z);
        toWorld(s, _pl, _c); rotN(s, _nl, _d);
        const kOut = Kat(_c, wp), rh = M.faceCap(boxes, s.OD, rb.bOut, rb.aOut, wp.heatSize * kOut);
        kit.hullExitFx(_c.clone(), _d.clone(), dW.clone(), wp, kOut, rh);
        marks(s, rb, _e.set(ld.x, ld.y, ld.z), wp, { holes: true });
      }
    }

    function setMarksVisible(s, v) {
      if (!s.dmg) return;
      for (const d of s.dmg.decals) { d.black.visible = v; if (d.heat) d.heat.visible = v; }
      for (const h of s.dmg.holes) h.g.visible = v;
    }
    function clear(s) {
      const st = s.dmg; if (!st) return;
      for (const d of st.decals) disposeDecal(s, d);
      for (const h of st.holes) disposeHole(s, h);
      st.decals.length = 0; st.holes.length = 0; st.exitSmokers.length = 0; st.smoker = null; s.dmg = null; s.hAlpha = 1;
    }
    function step(dt, now) {
      for (const s of ships.values()) { if (!s.dmg) continue; stepDecals(s, dt); stepHoles(s, dt, now); stepSmoke(s, dt); }
    }
    const reset = () => { for (const s of ships.values()) clear(s); marksCount = 0; holesCount = 0; };
    const stats = () => { let d = 0, h = 0; for (const s of ships.values()) if (s.dmg) { d += s.dmg.decals.length; h += s.dmg.holes.length; } return { decals: d, holes: h, marksMade: marksCount, holesMade: holesCount }; };
    function dispose() { reset(); for (const o of owned) o.dispose(); }

    return { marks, zoneRays, setMarksVisible, step, clear, reset, stats, dispose, get rayTex() { return rayTex(); }, planeGeo, get heatTex() { return heatTex(); }, get discTex() { return discTex(); }, of, texturesMade: () => (_heat ? 1 : 0) + (_disc ? 1 : 0) + (_ray ? 1 : 0) };
  }

  STS.view.createDamageFx = createDamageFx;
})(typeof globalThis !== 'undefined' ? globalThis : window);
