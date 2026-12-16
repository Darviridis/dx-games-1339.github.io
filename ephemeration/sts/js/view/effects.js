/* Combat effects, part 1 (step 11): ported from the reference arena (scaling_arena_v12), driven only by simulation events (spec 8.1: the picture shows what the
   simulation decided). Needs three.js r128 (T). Nothing here decides gameplay and nothing is read from the reference at run time.
   Contents: pooled particles (two instanced pools, fixed size), pooled flash lights, pooled projectiles (core, halo, ribbon, launch smoke, muzzle flash and
   ring), the shield sphere of every craft with a shield (ripple shader, flashes, particles), and entry / exit fx where a shot gets into or out of a hull.
   Weapon looks: Small Cannon = reference "Cannon 1", Medium Cannon = reference "Cannon 2" (STS.data.view.weaponFx). Effects scale with the distance to the camera (fxMath.kappa).

   const fx = STS.view.createEffects({ T, scene, camera, look, ships (Map id -> ship of shipLook), reducedMotion() });
   fx.event(ev)        queue a simulation event (ShotFired, ProjectileRedirected, ProjectileArrived, ShieldHit, ComponentHit, and from step 12 ConditionChanged and CraftExploded; others are ignored). It is played when the effect clock
                       (the interpolated simulation time, so a paused battle freezes it) reaches the event's time, so an impact is never ahead of its projectile
   fx.frame(now, dt)   advance: now = the effect clock (simulated seconds), dt = simulated seconds since the last call (0 while paused)
   fx.reset()          drop everything (Restart)      fx.forget(ship) a ship is being removed      fx.lensActive() the lens post pass has work (step 12)      fx.stats()      counts for tests and the stats line      fx.dispose()
   Craft data read from the ships (shipLook's d): x, y, heading, shield { up, frac }, removed, state. A projectile flies from the muzzle to the point the simulation
   gives (`to` = its own miss point), or, for a hit, to a point inside the target's hull that follows the craft; a shot at a shielded craft waits at the sphere until the
   simulation says what the shield did (absorbed: it ends there; penetrated or bypassed: it goes on to the hull). */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};

  const POOL_CAP = 6000, POOL_STRIDE = 31, LIT_N = 12, PROJ_CAP = 64, RIB_CAP = 160, LIGHTS = 4, SPRITES = 64;

  function createEffects(ctx) {
    const T = ctx.T, scene = ctx.scene, camera = ctx.camera, look = ctx.look, ships = ctx.ships, V3 = T.Vector3;
    const M = STS.view.fxMath, VIEW = STS.data.view, SH = VIEW.shield, WFX = VIEW.weaponFx, HOVER = VIEW.hover, LOGD = look.LOGD;
    const UP = new V3(0, 1, 0), ZERO = new V3();
    const clamp = M.clamp, eOut = k => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
    const rm = () => !!(ctx.reducedMotion && ctx.reducedMotion());
    const soft = look.soft;
    const rndVec = () => { const v = new V3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1); return v.lengthSq() > 1e-4 ? v.normalize() : v.set(0, 1, 0); };
    const rndF = r => 1 + r * (Math.random() * 2 - 1);
    const Kat = (pos, wp) => M.kappa(camera.position.distanceTo(pos), false, wp ? wp.kMax : 0, wp && wp.kOverride > 0 ? { auto: false, fixed: wp.kOverride } : undefined);
    const Kp = (pos, wp) => M.kappa(camera.position.distanceTo(pos), true, wp ? wp.kMax : 0, wp && wp.kOverride > 0 ? { auto: false, fixed: wp.kOverride } : undefined);
    let poolLimit = POOL_CAP;                                               // particles that may be alive at once; the quality governor (perf.js) lowers it, see setQuality
    const owned = [];                                                       // geometries and materials to free
    const own = o => { owned.push(o); return o; };

    // ================================================================ particles (reference ParticlePool)
    const _pc = new T.Color();
    class ParticlePool {
      constructor(additive, order) {
        this.n = 0; this.d = new Float32Array(POOL_CAP * POOL_STRIDE);
        const quad = new T.PlaneGeometry(1, 1), g = this.geo = new T.InstancedBufferGeometry();
        g.setIndex(quad.index); g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv);
        this.aPos = new T.InstancedBufferAttribute(new Float32Array(POOL_CAP * 3), 3).setUsage(T.DynamicDrawUsage);
        this.aSize = new T.InstancedBufferAttribute(new Float32Array(POOL_CAP), 1).setUsage(T.DynamicDrawUsage);
        this.aCol = new T.InstancedBufferAttribute(new Float32Array(POOL_CAP * 4), 4).setUsage(T.DynamicDrawUsage);
        g.setAttribute('aPos', this.aPos); g.setAttribute('aSize', this.aSize); g.setAttribute('aCol', this.aCol); g.instanceCount = 0;
        this.mat = new T.ShaderMaterial({
          uniforms: { uMap: { value: soft }, uLP: { value: Array.from({ length: LIT_N }, () => new T.Vector4()) }, uLC: { value: Array.from({ length: LIT_N }, () => new T.Vector4()) }, uN: { value: 0 }, uGain: { value: 0 } },
          transparent: true, depthWrite: false, extensions: { fragDepth: true }, blending: additive ? T.AdditiveBlending : T.NormalBlending,
          vertexShader: LOGD.V1 + `attribute vec3 aPos; attribute float aSize; attribute vec4 aCol; varying vec2 vUv; varying vec4 vCol;
uniform vec4 uLP[` + LIT_N + `]; uniform vec4 uLC[` + LIT_N + `]; uniform float uN; uniform float uGain;
void main() { vUv = uv;
  vec3 lit = vec3(0.0);      // flashes and shot lights brighten (and tint) the puff: falloff is squared, measured from the puff's surface
  for (int i = 0; i < ` + LIT_N + `; i++) { if (float(i) >= uN) break; float d = max(0.0, distance(aPos, uLP[i].xyz) - 0.5 * aSize); float f = clamp(1.0 - d / uLP[i].w, 0.0, 1.0); lit += uLC[i].rgb * f * f; }
  vCol = vec4(aCol.rgb + lit * uGain * (0.25 + 0.75 * aCol.rgb), aCol.a); vec4 mv = modelViewMatrix * vec4(aPos, 1.0); mv.xy += position.xy * aSize; gl_Position = projectionMatrix * mv;
` + LOGD.V2 + '}',
          fragmentShader: LOGD.F1 + `uniform sampler2D uMap; varying vec2 vUv; varying vec4 vCol;
void main() {
` + LOGD.F2 + `float a = texture2D(uMap, vUv).a * vCol.a; if (a < 0.002) discard; gl_FragColor = vec4(vCol.rgb, a); }`
        });
        this.mesh = new T.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = order; scene.add(this.mesh);
        quad.dispose();
      }
      add(pos, vel, s0, s1, life, c0, op, drag, rise, c1, delay, fi, stopT, hold, fo, fr, fa, fp, mo) {
        if (this.n >= poolLimit) return;
        const d = this.d, o = this.n++ * POOL_STRIDE;
        d[o] = pos.x; d[o + 1] = pos.y; d[o + 2] = pos.z; d[o + 3] = vel.x; d[o + 4] = vel.y; d[o + 5] = vel.z;
        d[o + 6] = s0; d[o + 7] = s1; d[o + 8] = life; d[o + 9] = -(delay || 0); d[o + 10] = op; d[o + 11] = drag || 0; d[o + 12] = rise || 0;
        _pc.set(c0); d[o + 13] = _pc.r; d[o + 14] = _pc.g; d[o + 15] = _pc.b;
        _pc.set(c1 || c0); d[o + 16] = _pc.r; d[o + 17] = _pc.g; d[o + 18] = _pc.b; d[o + 19] = fi || 0; d[o + 20] = stopT || 0; d[o + 21] = hold || 0;
        d[o + 22] = fo || 0; d[o + 23] = fr || 0; d[o + 24] = fa || 0; d[o + 25] = fp === undefined ? Math.random() * 6.2832 : fp;
        d[o + 26] = mo ? mo.t1 : 0; d[o + 27] = mo ? mo.vT : 0; d[o + 28] = mo ? mo.acc : 0; d[o + 29] = mo ? mo.cap : 0; d[o + 30] = Math.hypot(vel.x, vel.y, vel.z);
      }
      advance(dt) {
        const d = this.d; let n = this.n;
        for (let i = n - 1; i >= 0; i--) {
          const o = i * POOL_STRIDE;
          d[o + 9] += dt;
          if (d[o + 9] >= d[o + 8]) { n--; if (i !== n) d.copyWithin(o, n * POOL_STRIDE, (n + 1) * POOL_STRIDE); continue; }
          if (d[o + 9] < 0) continue;
          if (d[o + 20] > 0) {   // speed profile: the velocity stays the launch velocity, the position moves by the distance the profile covers in this step
            const v0 = d[o + 30], t1 = d[o + 9], t0 = Math.max(0, t1 - dt);
            const f = v0 > 1e-6 ? (M.profDist(t1, d[o + 20], d[o + 26], v0, d[o + 27], d[o + 28], d[o + 29]) - M.profDist(t0, d[o + 20], d[o + 26], v0, d[o + 27], d[o + 28], d[o + 29])) / v0 : 0;
            d[o] += d[o + 3] * f; d[o + 1] += d[o + 4] * f; d[o + 2] += d[o + 5] * f; continue;
          }
          d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
          const damp = Math.max(0, 1 - d[o + 11] * dt);
          d[o + 3] *= damp; d[o + 4] *= damp; d[o + 5] *= damp; d[o + 4] += d[o + 12] * dt;
        }
        this.n = n;
      }
      pack() {
        const d = this.d, n = this.n;
        this.mesh.visible = n > 0; this.geo.instanceCount = n;
        if (!n) return;
        const pa = this.aPos.array, sa = this.aSize.array, ca = this.aCol.array;
        for (let i = 0; i < n; i++) {
          const o = i * POOL_STRIDE, age = d[o + 9];
          pa[i * 3] = d[o]; pa[i * 3 + 1] = d[o + 1]; pa[i * 3 + 2] = d[o + 2];
          if (age < 0) { sa[i] = 0; ca[i * 4 + 3] = 0; continue; }
          const k = age / d[o + 8];
          sa[i] = d[o + 6] + (d[o + 7] - d[o + 6]) * k;
          ca[i * 4] = d[o + 13] + (d[o + 16] - d[o + 13]) * k; ca[i * 4 + 1] = d[o + 14] + (d[o + 17] - d[o + 14]) * k; ca[i * 4 + 2] = d[o + 15] + (d[o + 18] - d[o + 15]) * k;
          ca[i * 4 + 3] = d[o + 10] * (1 - (d[o + 21] > 0 ? Math.max(0, (k - d[o + 21]) / (1 - d[o + 21])) : k)) * (d[o + 19] ? d[o + 22] + (1 - d[o + 22]) * Math.min(1, k / d[o + 19]) : 1)
            * (d[o + 23] ? 1 - d[o + 24] * (0.5 - 0.5 * Math.sin(6.2832 * d[o + 23] * age + d[o + 25])) : 1);
        }
        this.aPos.needsUpdate = this.aSize.needsUpdate = this.aCol.needsUpdate = true;
        this.aPos.updateRange.count = n * 3; this.aSize.updateRange.count = n; this.aCol.updateRange.count = n * 4;
      }
      dispose() { scene.remove(this.mesh); this.geo.dispose(); this.mat.dispose(); }
    }
    const poolNormal = new ParticlePool(false, 1), poolAdd = new ParticlePool(true, 2);
    const spawn = (pos, vel, s0, s1, life, color, additive, op, drag, rise, c1, delay, fi, stopT, hold, fo, fr, fa, fp, mo) =>
      (additive ? poolAdd : poolNormal).add(pos, vel, s0, s1, life, color, op, drag, rise, c1, delay, fi, stopT, hold, fo, fr, fa, fp, mo);
    const rmK = () => (rm() ? 0.5 : 1);                                       // reduced motion: half the particles and flashes

    // ================================================================ pooled flash lights (reference fxLight / launchLight / contactLight)
    // Created before any ship material, because adding a light later recompiles every lit material.
    const flashes = Array.from({ length: LIGHTS }, () => {
      const light = new T.PointLight(0xffffff, 0, 10, 2); scene.add(light);
      return { light, on: false, t: 0, dur: 1, amt: 0, curve: 1, exp: false };
    });
    let flashNext = 0;
    /** One flash: curve form amt x (1 - t / dur) ^ curve (launch and contact, reference tick), or exp = the impact flash that decays as 0.002 ^ t. */
    function flashLight(pos, color, amt, distance, dur, curve, exp) {
      let f = flashes.find(x => !x.on);
      if (!f) { f = flashes[flashNext]; flashNext = (flashNext + 1) % LIGHTS; }
      f.on = true; f.t = 0; f.dur = Math.max(0.02, dur); f.amt = amt * rmK(); f.curve = curve || 1; f.exp = !!exp;
      f.light.position.copy(pos); f.light.color.set(color); f.light.distance = Math.max(1, distance); f.light.intensity = f.amt;
    }
    function stepLights(dt) {
      for (const f of flashes) {
        if (!f.on) continue;
        f.t += dt;
        const I = f.exp ? f.amt * Math.pow(0.002, f.t) : f.t < f.dur ? f.amt * Math.pow(1 - f.t / f.dur, f.curve) : 0;
        f.light.intensity = I; if (I < 0.01 || (!f.exp && f.t >= f.dur)) { f.on = false; f.light.intensity = 0; }
      }
    }
    const lc = [];                                                            // smoke lighting: flashes and lit shots brighten the puffs (reference updateSmokeLights)
    const _slc = new T.Color();
    function updateSmokeLights(now) {
      const u = poolNormal.mat.uniforms; let n = 0;
      lc.length = 0;
      if (poolNormal.n > 0) {
        for (const f of flashes) { const s = f.light.intensity / 6; if (!f.on || s < 0.02) continue; lc.push([f.light.position.x, f.light.position.y, f.light.position.z, Math.max(2, f.light.distance || 30), f.light.color.r, f.light.color.g, f.light.color.b, Math.min(s, 4)]); }
        for (const v of projs) {
          if (!v.active || v.dead || !(v.wp.plLight > 0)) continue;
          const wp = v.wp, fl = wp.plFlicker > 0 ? 1 - wp.plFlicker * (0.5 - 0.5 * Math.sin(6.2832 * wp.plFlickerRate * now + v.plPh)) : 1;
          _slc.set(wp.plColor); lc.push([v.pos.x, v.pos.y, v.pos.z, Math.max(1, wp.plRadius * v.k), _slc.r, _slc.g, _slc.b, wp.plLight * fl]);
        }
        if (lc.length > LIT_N) { lc.sort((a, b) => b[7] * b[3] - a[7] * a[3]); lc.length = LIT_N; }
      }
      for (; n < lc.length; n++) { const e = lc[n]; u.uLP.value[n].set(e[0], e[1], e[2], e[3]); u.uLC.value[n].set(e[4] * e[7], e[5] * e[7], e[6] * e[7], 0); }
      u.uN.value = lc.length; u.uGain.value = 1;
    }

    // ================================================================ smoke and bursts (reference 3646-3718, 3446-3454)
    const _srA = new T.Color(), _srB = new T.Color(), _srH = { h: 0, s: 0, l: 0 };
    function smokeRand(c0, c1, r) {                                           // random smoke tint; the same offsets move the start and the end colour
      _srA.set(c0); if (c1) _srB.set(c1);
      if (!(r > 0)) return [_srA, c1 ? _srB : undefined];
      const tL = Math.random() * 2 - 1, tS = Math.random() * 2 - 1, tH = Math.random() * 2 - 1;
      for (const c of c1 ? [_srA, _srB] : [_srA]) {
        c.getHSL(_srH);
        c.setHSL((_srH.h + r * 0.25 * tH + 1) % 1, Math.min(1, Math.max(0, _srH.s * (1 + r * tS) + r * 0.6 * Math.max(0, tS))), Math.min(1, Math.max(0, _srH.l * (1 + r * tL))));
      }
      return [_srA, c1 ? _srB : undefined];
    }
    function launchCone(dir, spread) { const perp = rndVec(); perp.addScaledVector(dir, -perp.dot(dir)).normalize(); const a = spread * Math.PI / 180 * Math.random(); return dir.clone().multiplyScalar(Math.cos(a)).addScaledVector(perp, Math.sin(a)); }
    function launchSmokePuff(at, dir, wp, k) {
      const [sc0, sc1] = smokeRand(wp.lnSmokeColor, wp.lnSmokeColor2, wp.lnSmokeColRand);
      const vm = Math.max(1, wp.vRef), v0 = Math.max(1, vm * wp.lnSmokeSpeed * rndF(wp.lnSmokeRandSpeed)), sz = wp.lnSmokeSize * k * rndF(wp.lnSmokeRandSize), fade = Math.max(0.1, wp.lnSmokeFade * rndF(wp.lnSmokeRandLife));
      const pos = at.clone().addScaledVector(rndVec(), wp.lnSmokeRandPos * k), vel = launchCone(dir, wp.lnSmokeSpread).multiplyScalar(v0), grow = sz * wp.lnSmokeGrow * rndF(wp.lnSmokeRandSize);
      const pl = M.motionPlan(v0, wp.lnSmokeDist * rndF(wp.lnSmokeRandDist), M.motOf(wp, 'lnSmoke')), Tt = pl.T;       // reaches the target distance after T (default: brakes to a stop), then spreads and fades
      spawn(pos, vel, sz * 0.4, grow, Tt + fade, sc0, false, wp.lnSmokeOpacity, 0, 0, sc1, 0, 0.05, Tt, Tt / (Tt + fade), 0, 0, 0, undefined, pl.mo);
    }
    function emitBurst(pW, dirW, k, cnt, spd, life, size, color, bright, spreadDeg) {
      const tint = new T.Color(color), white = new T.Color(1, 1, 1), spread = spreadDeg * Math.PI / 180;
      for (let i = 0; i < Math.round(cnt * rmK()); i++) {
        const perp = rndVec(); perp.addScaledVector(dirW, -perp.dot(dirW)).normalize();
        const ang = spread * Math.random();
        const v = dirW.clone().multiplyScalar(Math.cos(ang)).addScaledVector(perp, Math.sin(ang)).multiplyScalar(spd * (0.55 + 0.45 * Math.random()));
        spawn(pW.clone().addScaledVector(dirW, 0.03).addScaledVector(rndVec(), 0.1 * k), v, size, size * 0.3, life * (0.6 + 0.4 * Math.random()), tint.clone().lerp(white, Math.random() * 0.5), true, bright, 0.5, 0);
      }
    }
    function profFor(v, wp, P, k) {                                           // emitters without a target: distance 0 = plain drag / lift motion
      const D = wp[P + 'Dist'] || 0; if (!(D > 0)) return [0, undefined];
      const pl = M.motionPlan(Math.max(1e-3, v.length()), D * k, M.motOf(wp, P)); return [pl.T, pl.mo];
    }

    // ================================================================ hull hits: entry and exit (reference 3417-3477)
    function contactFlash(pW, nW, wp, k) {                                    // the weapon's own contact light (ctFlash, 0 = off)
      if (!(wp.ctFlash > 0)) return;
      const fp = pW.clone().addScaledVector(nW, wp.ctFlashOffset * k);
      flashLight(fp, wp.ctFlashColor, wp.ctFlash * 6, wp.ctFlashSize * k, wp.ctFlashTime, wp.ctFlashCurve, false);
      if (wp.ctFlashDisc > 0) { const d = wp.ctFlashDisc * k, dur = Math.max(0.02, wp.ctFlashTime); spawn(fp, ZERO, d * 0.5, d, dur, wp.ctFlashColor, true, 1, 0, 0); spawn(fp, ZERO, d * 0.25, d * 0.5, dur * 0.7, '#fff2dc', true, 1, 0, 0); }
    }
    function hullContactFx(pW, nW, wp, k) {                                   // contact smoke, a flash disc and a light flash
      const kp = Kp(pW, wp), sizeP = wp.contactSize * kp, size = wp.contactSize * k, n = Math.round(wp.contactCount * rmK());
      for (let i = 0; i < n; i++) {
        const v = rndVec().multiplyScalar(wp.contactSpread * kp); if (v.dot(nW) < 0) v.addScaledVector(nW, -2 * v.dot(nW));
        v.addScaledVector(nW, wp.contactForce * kp * (0.4 + Math.random() * 1.2));
        const cc = smokeRand(wp.contactColor, null, wp.contactColRand), cm = profFor(v, wp, 'contact', kp);
        spawn(pW.clone().addScaledVector(nW, 0.05 * kp), v, sizeP * 0.4, sizeP * 1.8 * (0.72 + Math.random() * 0.56), wp.contactLife * (0.67 + Math.random() * 0.67), cc[0], false, 0.5, wp.contactDrag, wp.contactLift * kp, cc[1], 0, 0, cm[0], 0, 0, 0, 0, undefined, cm[1]);
      }
      spawn(pW.clone().addScaledVector(nW, 0.08 * k), ZERO, size, size * 3.4, 0.2, '#fff3d6', true, 1, 0, 0);
      flashLight(pW.clone().addScaledVector(nW, 0.7 * k), wp.tint, wp.contactFlash * 6, 10 * k, 0.9, 1, true);
      contactFlash(pW, nW, wp, k);
    }
    function hullExitFx(pW, nW, dirW, wp, k, rh) {                            // two spark bursts and an exit flash
      const kp = Kp(pW, wp);
      emitBurst(pW, dirW, kp, wp.b1Count, wp.b1Speed * kp, wp.b1Life, wp.b1Size * kp, wp.tint, wp.b1Bright, wp.b1Spread);
      emitBurst(pW, dirW, kp, wp.b2Count, wp.b2Speed * kp, wp.b2Life, wp.b2Size * kp, wp.b2, wp.b2Bright, wp.b2Spread);
      const d4 = 2 * rh * wp.exitFlash;
      spawn(pW.clone().addScaledVector(nW, 0.06 * k), ZERO, d4 * 0.6, d4, 1.5, wp.heat, true, 1, 0, 0);
      spawn(pW.clone().addScaledVector(nW, 0.06 * k), ZERO, d4 * 0.3, d4 * 0.55, 0.6, '#fff2dc', true, 1, 0, 0);
    }

    /** Shot through a rock (environmentFx): the weapon's own contact fx where it enters, spark bursts where it leaves (reference astImpact). Points and normals in world space. */
    function rockImpact(weaponKey, E, nE, X, nX, dir, withContact, withExit) {
      const wp = WFX[weaponKey] || WFX.small_cannon;
      if (withContact && E) hullContactFx(E.clone(), nE.clone(), wp, Kat(E, wp));
      if (withExit && X) { const k = Kat(X, wp); hullExitFx(X.clone(), nX.clone(), dir.clone(), wp, k, wp.heatSize * k * 0.5); }
    }

    // ================================================================ projectiles (reference 3478-3781, event driven)
    const coreGeo = own(new T.CylinderGeometry(1, 1, 1, 16, 1));
    const projs = [], byProj = new Map();                                     // pooled slots; projectile id -> slot
    for (let i = 0; i < PROJ_CAP; i++) {
      const core = new T.Mesh(coreGeo, new T.MeshBasicMaterial({ color: 0xffffff })); core.renderOrder = 20; core.visible = false; scene.add(core);
      const halo = new T.Sprite(new T.SpriteMaterial({ map: soft, color: 0xffffff, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0.6 })); halo.renderOrder = 19; halo.visible = false; scene.add(halo);
      const rb = look.makeRibbon(RIB_CAP);
      projs.push({ active: false, dead: false, id: '', wp: null, core, halo, rb, rpos: new Float32Array(RIB_CAP * 3), rt: new Float32Array(RIB_CAP), rhead: 0, rn: 0, rclock: 0, rlast: -1, rlive: false,
        S: new V3(), E: new V3(), dir: new V3(), pos: new V3(), kPt: new V3(), aim: new V3(), hasAim: false, k: 1, plPh: 0, col: new T.Color() });
    }
    let projNext = 0;
    const shipCentre = (s, out) => out.set(s.group.position.x, HOVER + s.cy, s.group.position.z);
    const toWorld = (s, vL, out) => out.copy(vL).applyQuaternion(s.group.quaternion).add(s.group.position);
    const rotN = (s, n, out) => out.copy(n).applyQuaternion(s.group.quaternion);
    const to3 = (p, y) => new V3(p.x, y, -p.y);

    /** ShotFired: take a free slot (the oldest when the pool is full), place the shot at the muzzle and play the launch effects. */
    function startShot(ev) {
      const sh = ships.get(ev.shooterId), tg = ships.get(ev.targetId); if (!sh) return;
      const wkey = M.weaponKey(ev.weaponType), wp = WFX[wkey];
      let v = projs.find(x => !x.active);
      if (!v) { v = projs[projNext]; projNext = (projNext + 1) % PROJ_CAP; byProj.delete(v.id); }
      v.active = true; v.dead = false; v.id = ev.projectileId; v.wp = wp; v.wkey = wkey; byProj.set(v.id, v);
      v.shooterId = ev.shooterId; v.targetId = ev.targetId; v.hit = !!ev.hit; v.wide = !!ev.hugeMiss; v.redirected = false;
      v.t0 = ev.time; v.t1 = ev.arrivesAt; v.arrived = false; v.released = false; v.absorbed = false; v.endF = 1.45;
      v.col.set(sh.col); v.plPh = Math.random() * 6.2832;
      const h = sh.d.heading, fwd = 0.4 * sh.OD;
      v.S.set(ev.from.x + Math.cos(h) * fwd, HOVER + sh.cy, -(ev.from.y + Math.sin(h) * fwd));
      v.to2 = ev.to;
      if (v.hit && tg) { const b = tg.spec.boxes; v.aim.copy(M.aimPoint(b, Math.random(), Math.random(), Math.random(), Math.random())); v.hasAim = true; toWorld(tg, v.aim, v.E); }
      else { v.hasAim = false; v.E.set(ev.to.x, HOVER + (tg ? tg.cy : sh.cy), -ev.to.y); }
      v.dir.copy(v.E).sub(v.S); v.len = Math.max(1, v.dir.length()); v.dir.multiplyScalar(1 / v.len);
      v.speed = v.len / Math.max(1e-3, v.t1 - v.t0);                          // visual speed: the shot covers its path in the simulated flight time
      v.kPt.copy(v.S).addScaledVector(v.dir, v.len * 0.5); v.k = Kat(v.kPt, wp);
      v.pos.copy(v.S); v.rn = 0; v.rhead = 0; v.rclock = 0; v.rlast = -1; v.rlive = true;
      shown.shots++; v.core.visible = v.halo.visible = true; v.rb.mesh.visible = true;
      v.core.material.color.set(wp.core); v.halo.material.color.set(wp.halo).lerp(v.col, 0.2); v.halo.material.opacity = wp.haloOpacity;
      launchFx(v);
    }
    function launchFx(v) {                                                    // muzzle: smoke cloud, a flash (light and disc) and a ring that marks the launcher
      const wp = v.wp, at = v.S, dir = v.dir, k = Kat(at, wp), kp = Kp(at, wp);
      for (let i = 0, n = Math.round(wp.lnSmokeCount * rmK()); i < n; i++) launchSmokePuff(at, dir, wp, kp);
      if (wp.lnFlash > 0) {
        const fp = at.clone().addScaledVector(dir, wp.lnFlashOffset * k), dur = Math.max(0.02, wp.lnFlashTime);
        flashLight(fp, wp.lnFlashColor, wp.lnFlash * 6, wp.lnFlashSize * k, dur, wp.lnFlashCurve, false);
        if (wp.lnFlashDisc > 0) { const d = wp.lnFlashDisc * k; spawn(fp, ZERO, d * 0.5, d, dur, wp.lnFlashColor, true, 1, 0, 0); spawn(fp, ZERO, d * 0.25, d * 0.5, dur * 0.7, '#fff2dc', true, 1, 0, 0); }
      }
      spawn(at, ZERO, 0.9 * k * wp.muzzle, 1.1 * k * wp.muzzle, 1, wp.tint, true, 0.5, 0, 0);
    }
    function endShot(v) { v.dead = true; v.core.visible = v.halo.visible = false; v.rlive = false; }
    function freeSlot(v) { v.active = false; v.rb.geo.setDrawRange(0, 0); v.rb.mesh.visible = false; v.core.visible = v.halo.visible = false; byProj.delete(v.id); }

    const _C = new V3(), _tmp = new V3(), _loO = new V3(), _loD = new V3(), _qi = new T.Quaternion();
    const shieldUp = s => !!(s && s.d.shield && s.d.shield.up && !s.d.removed);
    /** Distance along the shot's line to the front of the target's shield sphere, or null. */
    function sphereFront(v, tg) {
      if (!tg || !shieldUp(tg)) return null;
      shipCentre(tg, _C);
      return M.raySphere(v.S, v.dir, _C, M.shieldRadius(tg.OD, tg.Rb, SH));
    }
    function stepProjectile(v, now, dt) {
      const wp = v.wp, tg = ships.get(v.targetId);
      if (!v.dead) {
        if (v.hit && v.hasAim && tg && !v.redirected) {                       // the end point follows the craft
          toWorld(tg, v.aim, v.E);
          v.dir.copy(v.E).sub(v.S); v.len = Math.max(1, v.dir.length()); v.dir.multiplyScalar(1 / v.len);
        }
        let f = M.flightFraction(now, v.t0, v.t1);
        if (v.hit) {
          f = Math.min(f, 1);
          if (!v.released) { const tf = sphereFront(v, tg); if (tf !== null && f * v.len > tf) f = tf / v.len; }     // wait at the shield until the simulation says what it did
        } else if (f >= v.endF) endShot(v);
        if (f < 0) f = 0;
        if (!v.dead) v.pos.copy(v.S).addScaledVector(v.dir, f * v.len);
        if (!v.dead && v.hit && v.arrived && v.released && now >= v.t1) endShot(v);                      // reached the hull: the entry fx took over
        if (!v.dead && now > v.t1 + 4) endShot(v);                                                         // safety net: nothing ever outlives its flight by long
      }
      v.k = Kat(v.kPt, wp);
      const k = v.k;
      if (!v.dead) {
        v.core.position.copy(v.pos).addScaledVector(v.dir, -0.5 * wp.coreLen * k);
        v.core.quaternion.setFromUnitVectors(UP, v.dir);
        v.core.scale.set(wp.coreRadius * k, wp.coreLen * k, wp.coreRadius * k);
        v.halo.position.copy(v.core.position).addScaledVector(v.dir, wp.haloOffset * k); v.halo.scale.setScalar(wp.haloSize * k);
      }
      return stepRibbon(v, dt);
    }
    function stepRibbon(v, dt) {                                              // reference updateProjRibbon, in a fixed ring buffer
      v.rclock += dt;
      const wp = v.wp, k = v.k, fade = wp.ribFade, px = v.rpos, pt = v.rt;
      const tx = v.pos.x - v.dir.x * wp.ribTail * k, ty = v.pos.y - v.dir.y * wp.ribTail * k, tz = v.pos.z - v.dir.z * wp.ribTail * k;
      if (v.rlive && v.rclock - v.rlast >= Math.max(0.03, fade / 120)) {
        if (v.rn >= RIB_CAP) { v.rhead = (v.rhead + 1) % RIB_CAP; v.rn--; }
        const j = (v.rhead + v.rn) % RIB_CAP; px[j * 3] = tx; px[j * 3 + 1] = ty; px[j * 3 + 2] = tz; pt[j] = v.rclock; v.rn++; v.rlast = v.rclock;
      }
      const lim = wp.ribL * M.viewWidth(camera.position.distanceTo(v.kPt));
      while (v.rn > 0) {
        const o = v.rhead, age = v.rclock - pt[o], far = v.rlive && Math.hypot(px[o * 3] - tx, px[o * 3 + 1] - ty, px[o * 3 + 2] - tz) > lim;
        if (age > fade || far) { v.rhead = (v.rhead + 1) % RIB_CAP; v.rn--; } else break;
      }
      const n = v.rn + (v.rlive ? 1 : 0);
      if (n < 2) { v.rb.geo.setDrawRange(0, 0); return !v.rlive && v.rn === 0; }
      const w = wp.ribWidth * k, col = _colRib.set(wp.halo).lerp(_white, 0.5), cur = _tmp, prv = _tb, nxt = _tc;
      for (let i = 0; i < n; i++) {
        const live = i < v.rn, idx = (v.rhead + i) % RIB_CAP;
        if (live) cur.set(px[idx * 3], px[idx * 3 + 1], px[idx * 3 + 2]); else cur.set(tx, ty, tz);
        const age = live ? v.rclock - pt[idx] : 0, kk = Math.min(1, age / fade), u = i / (n - 1);
        const ip = (v.rhead + Math.max(0, i - 1)) % RIB_CAP, inx = (v.rhead + i + 1) % RIB_CAP;
        if (i > 0) prv.set(px[ip * 3], px[ip * 3 + 1], px[ip * 3 + 2]); else prv.copy(cur);
        if (i + 1 < v.rn) nxt.set(px[inx * 3], px[inx * 3 + 1], px[inx * 3 + 2]); else nxt.set(tx, ty, tz);
        look.ribVert(v.rb, i, cur, prv, nxt, 0.5 * w * (wp.ribTaper + (1 - wp.ribTaper) * u), col, wp.ribOpacity * Math.pow(1 - kk, wp.ribCurve));
      }
      look.ribFinish(v.rb, n); return false;
    }
    const _colRib = new T.Color(), _white = new T.Color(1, 1, 1), _tb = new V3(), _tc = new V3();

    // ================================================================ shields (reference 2955-3085)
    const shieldGeo = own(new T.SphereGeometry(1, 32, 24));
    const SHIELD_V = LOGD.V1 + `uniform vec4 uRipD[4]; uniform vec4 uRipS[4]; uniform float uRipR[4]; varying vec3 vDir; varying vec3 vN; varying vec3 vV;
void main() {
  vec3 nrm = normalize(position), pos = position;
  for (int i = 0; i < 4; i++) {                                   // distortion wave: the surface swells and ripples around every fresh hit
    if (uRipS[i].x <= 0.0) continue;
    float age = uRipD[i].w, a = acos(clamp(dot(nrm, uRipD[i].xyz), -1.0, 1.0)), d = a - age * uRipR[i];
    pos += nrm * sin(d * 9.0) * exp(-d * d * 9.0) * (1.0 - smoothstep(1.45, 1.6, a)) * pow(1.0 - age, 1.5) * uRipS[i].y;
  }
  vDir = nrm; vec4 mv = modelViewMatrix * vec4(pos, 1.0); vN = normalize(normalMatrix * nrm); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv;
` + LOGD.V2 + '}';
    const SHIELD_F = LOGD.F1 + `uniform vec4 uRipD[4]; uniform vec4 uRipS[4]; uniform float uRipR[4]; uniform vec3 uRipC[4]; uniform vec3 uCol; uniform float uOp; uniform float uRingOp; varying vec3 vDir; varying vec3 vN; varying vec3 vV;
void main() {
` + LOGD.F2 + `
  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
  vec3 col = uCol * uOp * (0.25 + 0.95 * f);                      // faint body, brighter towards the rim
  for (int i = 0; i < 4; i++) {
    if (uRipS[i].x <= 0.0) continue;
    float age = uRipD[i].w, a = acos(clamp(dot(normalize(vDir), uRipD[i].xyz), -1.0, 1.0)), d = a - age * uRipR[i], fade = pow(1.0 - age, 1.5);
    float ring = exp(-pow(d * uRipS[i].w, 2.0)) * fade * (1.0 - smoothstep(1.45, 1.6, a)), spot = exp(-pow(a * uRipS[i].z, 2.0)) * pow(1.0 - age, 3.0);
    col += uRipC[i] * uRingOp * uRipS[i].x * (1.1 * ring + 1.4 * spot);     // travelling ring plus a glow where the shot landed
  }
  gl_FragColor = vec4(col, 1.0);
}`;
    const shields = new Map();                                                // craft id -> { ship, mesh, mat, u, lvl, phase, alpha, rip [], fl [] }
    const spritePool = [], spriteFree = [];
    for (let i = 0; i < SPRITES; i++) {
      const spr = new T.Sprite(new T.SpriteMaterial({ map: soft, color: 0xffffff, transparent: true, blending: T.AdditiveBlending, depthWrite: false, depthTest: false, opacity: 0, fog: false }));
      spr.renderOrder = 13; spr.visible = false; spritePool.push(spr); spriteFree.push(spr);
    }
    const _sA = new T.Color(), _sB = new T.Color(), _sF = new T.Color();
    function makeShield(s) {
      const u = { uRipD: { value: Array.from({ length: 4 }, () => new T.Vector4(0, 1, 0, 1)) }, uRipS: { value: Array.from({ length: 4 }, () => new T.Vector4()) }, uRipR: { value: [1.5708, 1.5708, 1.5708, 1.5708] },
        uRingOp: { value: SH.ringOpacity }, uRipC: { value: Array.from({ length: 4 }, () => new T.Color()) }, uCol: { value: new T.Color(SH.color) }, uOp: { value: SH.opacity } };
      const mat = new T.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, extensions: { fragDepth: true }, vertexShader: SHIELD_V, fragmentShader: SHIELD_F });
      const mesh = new T.Mesh(shieldGeo, mat); mesh.position.set(0, s.cy, 0); mesh.renderOrder = 4; mesh.frustumCulled = false; mesh.visible = false;
      mesh.scale.setScalar(M.shieldRadius(s.OD, s.Rb, SH)); mesh.raycast = () => {}; s.group.add(mesh);
      const e = { ship: s, mesh, mat, u, lvl: 0, phase: Math.random() * 6.2832, alpha: s.d.shield && s.d.shield.up ? 1 : 0, rip: [], fl: [] };
      shields.set(s.d.id, e); return e;
    }
    function freeShield(e) {
      for (const f of e.fl) releaseSprite(f.spr);
      e.fl.length = 0; if (e.mesh.parent) e.mesh.parent.remove(e.mesh); e.mat.dispose();
    }
    function takeSprite() { return spriteFree.pop() || null; }
    function releaseSprite(spr) { spr.visible = false; spr.material.opacity = 0; if (spr.parent) spr.parent.remove(spr); spriteFree.push(spr); }
    function addFlash(e, color, loc, size, dur, delay, curve) {
      const spr = takeSprite(); if (!spr) return;
      spr.material.color.set(color); spr.position.copy(loc); spr.visible = false; e.ship.group.add(spr);
      e.fl.push({ spr, t: -delay, dur, size, curve });
    }
    /** A shot reaches a shield sphere. outcome 'absorb' (blue flash) or 'pen' (the shot got through: three flashes); P = the point on the sphere (world), power = the weapon's strength. */
    function shieldHit(e, P, power, outcome, wp, result) {
      const tg = e.ship, pen = outcome === 'pen', k = Kat(P, wp), R = M.shieldRadius(tg.OD, tg.Rb, SH);
      const cen = shipCentre(tg, new V3()), n = P.clone().sub(cen).normalize(), rx = M.shieldReaction(power, tg.Rb, SH);
      e.lvl = 1;                                                              // the sphere dims and recovers slowly
      const dl = n.clone().applyQuaternion(_qi.copy(tg.group.quaternion).invert());
      const pf = M.ringFactor(result, power, SH);
      if (pf > 0) {                                                           // ring reaction by outcome
        e.rip.push({ d: dl, age: 0, life: Math.max(0.2, SH.waveTime * pf), reach: pf * 1.5708, inten: 1, amp: Math.min(0.6 * rx.str / R, 0.3) * (0.4 + 0.6 * pf), zs: R / rx.glow, ws: R / rx.ringW, pen });
        if (e.rip.length > 4) e.rip.shift();
      }
      const pe = pen ? Math.max(power, 2.5) : power, fxF = SH.scaleOn ? clamp(pe * SH.scaleRef / tg.Rb, SH.scaleMin, 1) : 1;
      const at = new V3(0, tg.cy, 0), strength = 0.4 + 0.3 * pe, REFU = 10;
      if (!pen) {
        const dur = Math.max(0.05, SH.flashTime), fl = dl.clone().multiplyScalar(R * 0.995).add(at), fsz = Math.max(SH.flashSize * REFU * strength * fxF, 1.5 * k);
        addFlash(e, new T.Color(SH.flashColor).multiplyScalar(SH.flashBright), fl, fsz, dur, 0, 2);
        addFlash(e, new T.Color(SH.flashColor).lerp(_white, 0.7).multiplyScalar(SH.flashBright * 0.8), fl.clone(), fsz * 0.45, dur * 0.7, 0, 2);
      } else for (let i = 1; i <= 3; i++) {                                   // three differently spawned flashes
        const p = 'pf' + i, delay = Math.max(0, SH[p + 'Delay'] + SH[p + 'RandDelay'] * (Math.random() * 2 - 1)), dur = Math.max(0.05, SH[p + 'Time'] * rndF(SH[p + 'RandTime']));
        const tan = rndVec(); tan.addScaledVector(dl, -tan.dot(dl)).normalize();
        const loc = dl.clone().multiplyScalar(R * 0.995 + SH[p + 'Offset'] * tg.Rb).addScaledVector(tan, SH[p + 'RandPos'] * tg.Rb * Math.random()).add(at);
        const disc = SH[p + 'Disc'] * REFU * strength * fxF * rndF(SH[p + 'RandSize']);
        if (disc > 0) { addFlash(e, SH[p + 'Color'], loc, disc, dur, delay, SH[p + 'Curve']); addFlash(e, '#fff2dc', loc.clone(), disc * 0.5, dur * 0.7, delay, SH[p + 'Curve']); }
      }
      if (pen || power >= SH.strong) {                                        // strong hit: glowing particles spread over the shield
        const cnt = Math.round((pen ? Math.max(1, Math.round(SH.ppCount * (0.5 + power / 6))) : Math.round(SH.pCount * clamp(power / Math.max(0.1, SH.strong), 1, 2.5))) * rmK());
        const sc = Math.max(Kp(P, wp), 0.12 * tg.Rb) * rx.fx, base = pen ? SH.ppColor : SH.pColor;
        const c0 = new T.Color(base).lerp(_white, 0.35), c1 = new T.Color(base).multiplyScalar(0.35), life0 = pen ? SH.ppLife : SH.pLife, drift = pen ? SH.ppDrift : 1, drag = pen ? SH.ppDrag : 0.9;
        for (let i = 0; i < cnt; i++) {
          const t = rndVec(); t.addScaledVector(n, -t.dot(n)).normalize();
          const v = t.multiplyScalar(SH.pSpeed * sc * drift * (0.4 + 0.9 * Math.random())).addScaledVector(n, SH.pSpeed * sc * drift * (pen ? 0.8 : 0.35) * Math.random());
          const sz = (pen ? SH.ppSize : SH.pSize) * sc * (0.6 + 0.8 * Math.random());
          spawn(P.clone().addScaledVector(n, 0.02 * R), v, sz, sz * 0.3, life0 * (0.6 + 0.8 * Math.random()), c0, true, 0.9, drag, 0, c1, 0, 0, 0, pen ? 0.2 : 0);
        }
      }
      if (pen) {                                                              // a second group of bigger particles with a halo, flickering
        const cnt = Math.round(Math.max(1, Math.round(SH.rpCount * (0.5 + power / 6))) * rmK()), sc = Math.max(Kp(P, wp), 0.12 * tg.Rb) * rx.fx;
        const col = new T.Color(SH.rpColor), r0 = col.clone().lerp(_white, 0.25), r1 = col.clone().multiplyScalar(0.4);
        for (let i = 0; i < cnt; i++) {
          const t = rndVec(); t.addScaledVector(n, -t.dot(n)).normalize();
          const v = t.multiplyScalar(SH.pSpeed * sc * SH.ppDrift * (0.3 + 0.8 * Math.random())).addScaledVector(n, SH.pSpeed * sc * SH.ppDrift * 0.8 * Math.random());
          const sz = SH.rpSize * sc * (0.7 + 0.6 * Math.random()), life = SH.rpLife * (0.6 + 0.8 * Math.random()), ph = Math.random() * 6.2832, pos = P.clone().addScaledVector(n, 0.02 * R);
          spawn(pos, v, sz, sz * 0.5, life, r0, true, 1, SH.ppDrag, 0, r1, 0, 0, 0, 0.2, 0, SH.rpFlicker, SH.rpFlickerAmt, ph);
          if (SH.rpHalo > 0) spawn(pos, v.clone(), sz * SH.rpHalo, sz * SH.rpHalo * 0.5, life, r0, true, SH.rpHaloOp, SH.ppDrag, 0, r1, 0, 0, 0, 0.2, 0, SH.rpFlicker, SH.rpFlickerAmt, ph);
        }
      }
    }
    let shClock = 0;
    function stepShields(dt) {
      shClock += dt;
      _sA.set(SH.pf1Color); _sB.set(SH.pf2Color); _sF.set(SH.flashColor);
      for (const [id, e] of shields) if (ships.get(id) !== e.ship) { freeShield(e); shields.delete(id); }
      for (const s of ships.values()) {
        if (!s.d.shield) continue;
        const e = shields.get(s.d.id) || makeShield(s), sd = s.d.shield, gone = s.d.removed || s.d.state === 'destroyed';
        if (gone) { e.alpha = 0; e.rip.length = 0; } else e.alpha = clamp(e.alpha + (sd.up ? 1 / 0.6 : -1 / 0.7) * dt, 0, 1);
        e.lvl = Math.max(0, e.lvl - dt / Math.max(0.1, SH.recover));
        for (let i = e.rip.length - 1; i >= 0; i--) { e.rip[i].age += dt; if (e.rip[i].age >= e.rip[i].life) e.rip.splice(i, 1); }
        for (let i = e.fl.length - 1; i >= 0; i--) {
          const f = e.fl[i]; f.t += dt;
          if (f.t >= f.dur || gone) { releaseSprite(f.spr); e.fl.splice(i, 1); continue; }
          if (f.t < 0) { f.spr.visible = false; continue; }
          const k01 = f.t / f.dur; f.spr.visible = true; f.spr.material.opacity = Math.pow(1 - k01, f.curve); f.spr.scale.setScalar(f.size * (0.5 + eOut(k01)));
        }
        const show = e.alpha > 0.003 || e.rip.length > 0; e.mesh.visible = show; if (!show) continue;
        const u = e.u, frac = clamp(sd.frac, 0, 1);
        u.uOp.value = SH.opacity * (1 + SH.pulse * Math.sin(shClock * 6.2832 / Math.max(0.2, SH.pulseTime) + e.phase)) * (1 - SH.hitDrop * e.lvl) * (0.45 + 0.55 * frac) * e.alpha;   // breathing, the hit dip, and less body as the shield wears down
        u.uCol.value.set(SH.color); u.uRingOp.value = Math.max(0, SH.ringOpacity);
        for (let i = 0; i < 4; i++) {
          const r = e.rip[i]; if (!r) { u.uRipS.value[i].set(0, 0, 0, 0); continue; }
          u.uRipR.value[i] = r.reach; u.uRipD.value[i].set(r.d.x, r.d.y, r.d.z, r.age / r.life); u.uRipS.value[i].set(r.inten, r.amp, r.zs, r.ws);
          if (r.pen) u.uRipC.value[i].copy(_sA).lerp(_sB, r.age / r.life); else u.uRipC.value[i].copy(_sF);
        }
      }
    }

    // ================================================================ events
    // ================================================================ destruction and damage (step 12): damageFx.js (marks, holes, smoke) and destructionFx.js (blasts, wreckage, bloom, lens)
    const kit = { T, M, scene, camera, look, ships, spawn, flashLight, Kat, Kp, smokeRand, rndVec, rm, rmK, profFor, hullContactFx, hullExitFx, lensPass: ctx.lensPass || null };
    const dmg = STS.view.createDamageFx(kit), dst = STS.view.createDestructionFx(kit, dmg);
    const pending = []; let head = 0, shown = { shots: 0, shield: 0, hull: 0 };
    const _P = new V3(), _nW = new V3(), _pW = new V3(), _lo = new V3(), _ld = new V3(), _dW = new V3(), _nL = new V3();
    /** The point where a shot meets the target's shield sphere (world), by the shot's own line; falls back to the line from the shooter. */
    function sphereHitPoint(v, tg, shooterId, out) {
      let S = null, dir = null;
      if (v) { S = v.S; dir = v.dir; }
      else { const sh = ships.get(shooterId); if (!sh) return false; S = _tmp.set(sh.group.position.x, HOVER + sh.cy, sh.group.position.z); dir = _dW.copy(shipCentre(tg, _C)).sub(S).normalize(); }
      shipCentre(tg, _C);
      const t = M.raySphere(S, dir, _C, M.shieldRadius(tg.OD, tg.Rb, SH));
      if (t === null) { out.copy(_C).addScaledVector(dir, -M.shieldRadius(tg.OD, tg.Rb, SH)); return true; }
      out.copy(S).addScaledVector(dir, t); return true;
    }
    function playShield(ev, fxd, v) {
      const tg = ships.get(ev.targetId), e = tg && tg.d.shield ? (shields.get(tg.d.id) || makeShield(tg)) : null;
      if (v) { if (fxd.mode === 'absorb') { v.absorbed = true; endShot(v); } else v.released = true; }
      if (!e || fxd.mode === 'none') return;                                  // a bypass (empty shield) shows nothing on the sphere
      const wp = WFX[fxd.weapon];
      if (!sphereHitPoint(v, tg, ev.shooterId, _P)) return;
      shieldHit(e, _P.clone(), wp.power || 0, fxd.mode, wp, fxd.result); shown.shield++;
    }
    function playHull(ev, fxd, v) {
      const tg = ships.get(ev.targetId); if (!tg || tg.d.removed) return;
      const wp = v ? v.wp : WFX.small_cannon;      // a shot whose visual is gone (pool overflow) gets the small cannon look
      let S, dir;
      if (v) { S = v.S; dir = v.dir; } else { const sh = ships.get(ev.shooterId); if (!sh) return; S = _tmp.set(sh.group.position.x, HOVER + sh.cy, sh.group.position.z); dir = _dW.copy(tg.group.position).setY(HOVER + tg.cy).sub(S).normalize(); }
      _qi.copy(tg.group.quaternion).invert();
      _lo.copy(S).sub(tg.group.position).applyQuaternion(_qi); _ld.copy(dir).applyQuaternion(_qi);
      let rb = M.rayBoxes(tg.spec.boxes, _lo, _ld);
      if (!rb) { _ld.set(-_lo.x, tg.cy - _lo.y, -_lo.z).normalize(); rb = M.rayBoxes(tg.spec.boxes, _lo, _ld); if (rb) { _dW.copy(_ld).applyQuaternion(tg.group.quaternion); dir = _dW; } }
      const trigger = ev.outcome === 'reactor_bloom';                          // this shot started a Reactor Bloom
      if (!rb) { if (trigger) dst.reactorHit(tg); return; }
      const dW = dir.clone();
      toWorld(tg, _nL.set(rb.pIn.x, rb.pIn.y, rb.pIn.z), _pW); rotN(tg, _lo.set(rb.nIn.x, rb.nIn.y, rb.nIn.z), _nW);
      const kIn = Kat(_pW, wp); hullContactFx(_pW.clone(), _nW.clone(), wp, kIn);
      toWorld(tg, _nL.set(rb.pOut.x, rb.pOut.y, rb.pOut.z), _pW); rotN(tg, _lo.set(rb.nOut.x, rb.nOut.y, rb.nOut.z), _nW);
      const kOut = Kat(_pW, wp), rh = M.faceCap(tg.spec.boxes, tg.OD, rb.bOut, rb.aOut, wp.heatSize * kOut);
      hullExitFx(_pW.clone(), _nW.clone(), dW, wp, kOut, rh);
      if (fxd.marks) dmg.marks(tg, rb, _ld, wp, { holes: fxd.holes || (!fxd.reactor && ev.outcome === null && (tg.fxCond === 'damaged' || tg.fxCond === 'disabled')), blue: trigger });   // scorch marks; glowing holes and smoke on a craft left Damaged / Disabled; the shot that starts a bloom leaves the same ray in blue
      if (trigger) dst.reactorHit(tg);                                                                                                                                    // starts the bloom (if the condition event has not yet) and flashes the reactor
      if (v) v.released = true; shown.hull++;
    }
    function play(ev) {
      const fxd = M.effectFor(ev); if (!fxd) return;
      const v = byProj.get(ev.projectileId) || null;
      switch (fxd.kind) {
        case 'shot': startShot(ev); break;
        case 'redirect': if (v) {                                             // the shot restarts from where it is and ends at the new miss point
          const tg = ships.get(ev.targetId);
          v.hit = false; v.wide = true; v.redirected = true; v.released = true; v.S.set(ev.from.x, v.pos.y, -ev.from.y); v.t0 = ev.time; v.t1 = ev.arrivesAt;
          v.E.set(ev.to.x, HOVER + (tg ? tg.cy : 0), -ev.to.y); v.dir.copy(v.E).sub(v.S); v.len = Math.max(1, v.dir.length()); v.dir.multiplyScalar(1 / v.len);
          v.speed = v.len / Math.max(1e-3, v.t1 - v.t0); v.endF = 1.45;
        } break;
        case 'arrive': if (v) v.arrived = true; break;
        case 'shield': playShield(ev, fxd, v); break;
        case 'hull': playHull(ev, fxd, v); break;
        case 'condition': dst.condition(ev); break;
        case 'explode': dst.explode(ev); break;
        default: break;
      }
    }
    /** After a batch of events: a shot that arrived and was never released by a shield or hull event (target gone, or it jumped) just ends where it is. */
    function settle() { for (const v of projs) if (v.active && !v.dead && v.arrived && v.hit && !v.released) v.released = true; }

    function frame(now, dt) {
      dt = Math.max(0, Math.min(dt, 2));
      while (head < pending.length && pending[head].time <= now + 1e-9) play(pending[head++]);
      if (head > 64 && head >= pending.length) { pending.length = 0; head = 0; }
      settle();
      const n = dt > 0 ? Math.ceil(dt / 0.1) : 0, sub = n ? dt / n : 0;
      for (let i = 0; i < n; i++) { poolNormal.advance(sub); poolAdd.advance(sub); }
      stepShields(dt); stepLights(dt); dmg.step(dt, now); dst.step(dt, now);
      for (const v of projs) { if (!v.active) continue; if (stepProjectile(v, now, dt) && v.dead) freeSlot(v); }
      poolNormal.pack(); poolAdd.pack(); updateSmokeLights(now);
    }
    function event(ev) { if (M.effectFor(ev)) { dst.queued(ev); pending.push(ev); } }
    function reset() {
      pending.length = 0; head = 0; poolNormal.n = 0; poolAdd.n = 0;
      for (const v of projs) if (v.active) freeSlot(v);
      byProj.clear(); for (const f of flashes) { f.on = false; f.light.intensity = 0; }
      for (const e of shields.values()) { for (const f of e.fl) releaseSprite(f.spr); e.fl.length = 0; e.rip.length = 0; e.lvl = 0; }
      dmg.reset(); dst.reset();
      shown = { shots: 0, shield: 0, hull: 0 };
    }
    const stats = () => ({ projectiles: projs.reduce((a, v) => a + (v.active ? 1 : 0), 0), particles: poolNormal.n + poolAdd.n, shields: shields.size, lights: flashes.filter(f => f.on).length, queued: pending.length - head, played: Object.assign({}, shown), damage: dmg.stats(), destruction: dst.stats() });
    function dispose() {
      dst.dispose(); dmg.dispose();
      poolNormal.dispose(); poolAdd.dispose();
      for (const f of flashes) scene.remove(f.light);
      for (const v of projs) { scene.remove(v.core, v.halo); v.core.material.dispose(); v.halo.material.dispose(); v.rb.geo.dispose(); v.rb.mat.dispose(); look.root.remove(v.rb.mesh); }
      for (const e of shields.values()) freeShield(e);
      shields.clear(); for (const spr of spritePool) { if (spr.parent) spr.parent.remove(spr); spr.material.dispose(); }
      for (const o of owned) o.dispose();
    }
    /** Share (0 to 1) of the particle pools that may be used (step 16). Particles already alive are kept; new ones are refused above the limit. Never below 200. */
    function setQuality(share) { poolLimit = Math.max(200, Math.min(POOL_CAP, Math.floor(POOL_CAP * share))); }
    return { event, frame, reset, stats, rockImpact, setQuality, dispose, forget: dst.forget, lensActive: dst.lensActive, kappa: (pos, particle) => M.kappa(camera.position.distanceTo(pos), !!particle) };
  }

  STS.view.createEffects = createEffects;
})(typeof globalThis !== 'undefined' ? globalThis : window);
