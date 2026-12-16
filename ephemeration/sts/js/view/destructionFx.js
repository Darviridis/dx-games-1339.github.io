/* Combat effects, part 2b (step 12): destruction, ported from the reference arena (scaling_arena_v12): "DESTRUCTION" blasts, wreckage, thrown pieces and the lens
   distortion pass (3958-4124, 4944-5243), danger zones and disintegration (5244-5489) and the Reactor Bloom (4057 on, 5529-5695). Driven by effects.js from simulation
   events only; nothing here decides gameplay and the reference's own distance tests and craft behaviour are not used. Needs three.js r128.
     blast        a craft destroyed by a hull hit (CraftExploded kind 'explosion'): white flash, a fireball that cools, stretched sparks, flat shock ring, a light, three
                  distortion spheres, static burning wreckage (one piece per cuboid plus 20 %) and a few small glowing pieces thrown out that slow to a stop with a trail
     zone rings   a flat ring runs out to the small and the large danger zone radius that the simulation put in the event (explosions of both kinds)
     rays         a craft the explosion left Damaged gets random penetration rays from the blast centre (damageFx.zoneRays)
     bloom        a Reactor Bloom (ConditionChanged to bloom). Phase 1 (rules.reactorBloom.active, 8 s): the craft is still a craft (it moves, fires, can be shot at); the shot that triggered
                  the bloom left a BLUE damage ray (damageFx.marks opts.blue: the same hole and ray as the orange ones, along the shot line); a blue light flickers on the craft.
                  Phase 2: ConditionChanged bloom -> destroyed with cause 'consumed' = the craft is ELIMINATED (the simulation stops it, it no longer fires, it is no target; no ordinary
                  explosion): the hull, frozen where it stopped (s.fxGhost: no beacon, label, trail or picking), turns white-hot and dissolves into a ball of light (4 s) and charges (1.5 s).
                  Phase 3: CraftExploded kind 'bloom' = the reactor explosion: the ball swells and fades with the blue flash, a blue flat ring and the one big distortion shock wave
                  (no fireball, no sparks, no wreckage). Phases follow rules.reactorBloom (fuse 13.5 = 8 + 4 + 1.5; active 8)
     disintegrate craft the bloom's small zone removed (CraftExploded.removed): a glowing front sweeps through the hull, blocky cells drop out, pieces and dust drift away, then it is gone
     lens         up to 40 distortion spheres in a screen-space pass (needs the post-processing scripts; without them a faint fresnel shell grows and fades instead)
   const dst = STS.view.createDestructionFx(kit, dmg)      kit as in damageFx plus { scene, camera, lensPass (or null), rm, flashes }
   dst.queued(ev)   a CraftExploded event just arrived (before it is played): craft it removes stay drawn until the dissolve is done
   dst.condition(ev) / dst.explode(ev) / dst.reactorHit(s)   the played events (the raw simulation events)      dst.lensActive() -> bool (the post pass has work)
   dst.step(dt, now)   dst.reset()   dst.forget(s)   dst.stats()   dst.dispose()
   Ship fields written here (read by shipLook): s.fxCond (drawn condition, null = use d.state), s.fxCondPrev, s.fxHold (stay drawn although d.removed), s.fxGone (hidden for good),
   s.fxGhost (a craft the reactor has consumed: only its dissolving hull is drawn), s.hAlpha, s.rx (bloom), s.fxDis (disintegration). */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};

  const BLAST_CAP = 8, WRECK_CAP = 24, SPK_MAX = 110, LENS_MAX = 40, PIECES_CAP = 2400, RIB_POOL = 48, BALL_CAP = 8;

  function createDestructionFx(kit, dmg) {
    const T = kit.T, V3 = T.Vector3, M = kit.M, scene = kit.scene, camera = kit.camera, look = kit.look, ships = kit.ships, spawn = kit.spawn, Kat = kit.Kat;
    const D = STS.data.view.destruction, B = STS.data.view.bloom, HOVER = STS.data.view.hover, LOGD = look.LOGD, soft = look.soft;
    const clamp = M.clamp, sstep = M.sstep, eOut = M.eOut, rm = kit.rm;
    const owned = [], own = o => { owned.push(o); return o; };
    const randDir = () => { const z = Math.random() * 2 - 1, a = Math.random() * 6.2832, r = Math.sqrt(1 - z * z); return new V3(r * Math.cos(a), z, r * Math.sin(a)); };
    const rndVec = kit.rndVec, smokeRand = kit.smokeRand;
    const toWorld = (s, vL, out) => out.copy(vL).applyQuaternion(s.group.quaternion).add(s.group.position);
    const rotN = (s, n, out) => out.copy(n).applyQuaternion(s.group.quaternion);
    const shipCentre = (s, out) => out.set(s.group.position.x, HOVER + s.cy, s.group.position.z);
    const su = s => s.Rb / D.refShip;
    /** Explosion scale of a craft (visual only; the danger zones come from the simulation): destruction.explosionScale x the factor of the craft's hull size class. */
    const xs = s => D.explosionScale * (D.classScale[s.spec.className] !== undefined ? D.classScale[s.spec.className] : 1);
    const HOT = new T.Color(0xfff2dc), EMBER = new T.Color(0xff3a08), WHITE = new T.Color(1, 1, 1), BLUE = new T.Color(B.color);
    const _wc = new T.Color(), _c1 = new V3(), _c2 = new V3(), _c3 = new V3(), _c4 = new V3(), _z = new V3(0, 0, 1);
    const fuse = () => STS.data.rules.reactorBloom.fuse;
    let clockT = 0;                                                            // the effect clock of this module: simulated seconds, frozen while the battle is paused

    // ---- shared resources ----
    const unitBox = own(new T.BoxGeometry(1, 1, 1)), unitEdges = own(new T.EdgesGeometry(unitBox)), ringGeo = own(new T.PlaneGeometry(2, 2)), planeGeo = dmg.planeGeo;
    // The blast light and the bloom light are made up front, like the flash lights: adding a light later recompiles every lit material.
    const blastLight = new T.PointLight(0xfff0c8, 0, 60, 1.6); scene.add(blastLight);
    const rxLight = new T.PointLight(0x7fd8ff, 0, 14, 2); scene.add(rxLight);

    function makeGlow(color) {
      const sp = new T.Sprite(new T.SpriteMaterial({ map: soft, color, transparent: true, blending: T.AdditiveBlending, depthWrite: false, depthTest: false, opacity: 0 }));
      sp.visible = false; sp.renderOrder = 5; scene.add(sp); return sp;
    }
    function makeRing(billboard) {                                             // an expanding, thinning shock ring on a plane (facing the screen or flat)
      const mat = new T.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: !billboard, side: T.DoubleSide, blending: T.AdditiveBlending, extensions: { fragDepth: true },
        uniforms: { uR: { value: 0 }, uW: { value: 0.1 }, uA: { value: 0 }, uColor: { value: new T.Color() } },
        vertexShader: LOGD.V1 + 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n' + LOGD.V2 + '}',
        fragmentShader: LOGD.F1 + `uniform float uR, uW, uA; uniform vec3 uColor; varying vec2 vUv;
void main() {
` + LOGD.F2 + `  float d = length(vUv), a = smoothstep(uW, 0.0, abs(d - uR)); a *= a;
  float lead = smoothstep(uR - uW * 2.0, uR, d);
  gl_FragColor = vec4(uColor * a * (0.3 + 0.7 * lead) * uA, 1.0);
}` });
      const m = new T.Mesh(ringGeo, mat); m.visible = false; m.renderOrder = 4; m.frustumCulled = false; scene.add(m);
      return { m, mat, billboard };
    }

    // ================================================================ blasts (reference makeBlastFx / igniteBlast / stepBlasts)
    const blasts = [], blastFree = [];
    function makeBlastFx() {
      const sparkPos = new Float32Array(SPK_MAX * 6), sparkCol = new Float32Array(SPK_MAX * 6), geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(sparkPos, 3).setUsage(T.DynamicDrawUsage)); geo.setAttribute('color', new T.BufferAttribute(sparkCol, 3).setUsage(T.DynamicDrawUsage)); geo.setDrawRange(0, 0);
      const lines = new T.LineSegments(geo, new T.LineBasicMaterial({ vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
      lines.frustumCulled = false; lines.visible = false; scene.add(lines);
      return { core: makeGlow(0xffffff), glow: makeGlow(0xff8a2a), rings: [makeRing(true), makeRing(false), makeRing(false), makeRing(false)], sparkPos, sparkCol, geo, lines,
        t: 0, R: 1, C: new V3(), ship: null, sparks: [], debris: [], lenses: [], lightI: 0, lightC: new T.Color(), rxMax: 0, zone: null };
    }
    function releaseBlast(b) {
      b.core.visible = b.glow.visible = false; for (const r of b.rings) r.m.visible = false; b.lines.visible = false;
      b.sparks.length = 0; b.debris.length = 0; b.lenses = []; b.ship = null; b.zone = null; blastFree.push(b);
    }
    const lensCfg = (i, b) => {
      const L = D.lens[i];
      return { main: i === 0, on: L.on, offset: L.offset, radius: L.radius, strength: L.strength, time: i === 0 && b && b.rxMax > 0 ? B.lensTime : L.time, delay: L.delay };
    };

    /** The blast of craft s at world point C with radius R (rxMax > 0: the end of a Reactor Bloom, the hull is already gone: no fireball, no wreckage, the ball does the rest).
        zone = { small, large, bloom } are the danger zone radii of the event. */
    function igniteBlast(s, C, R, rxMax, zone) {
      if (blasts.length >= BLAST_CAP) releaseBlast(blasts.shift());
      const b = blastFree.pop() || makeBlastFx(), bu = R / D.refRadius, rmk = rm() ? 0.5 : 1;
      b.t = 0; b.R = R; b.C.copy(C); b.ship = s; b.sparks.length = 0; b.debris.length = 0; b.rxMax = rxMax || 0; b.zone = zone || null;
      if (!b.rxMax) {
        const w = spawnWreck(s); spawnFlyers(s, C);
        if (w) for (let i = 0; i < w.centres.length; i++) b.debris.push({ pos: w.centres[i], size: w.sizes[i], acc: 0 });
        // fireball: three layers that cool from cream to orange to ember, billowing outwards and slowing down
        const out = (k, sp) => randDir().multiplyScalar(sp * R * (0.5 + 0.5 * Math.random()) * k);
        for (let i = 0, n = Math.round(14 * rmk); i < n; i++) spawn(C.clone().addScaledVector(randDir(), 0.25 * R * Math.random()), out(1, 0.7), 0.7 * R, 1.9 * R, 0.45 + 0.3 * Math.random(), '#fffbe8', true, 0.95, 3, 0.6 * bu, '#ffa238');
        for (let i = 0, n = Math.round(34 * rmk); i < n; i++) spawn(C.clone().addScaledVector(randDir(), 0.5 * R * Math.random()), out(1, 2.3), 0.45 * R, (1.0 + 0.5 * Math.random()) * R, 0.8 + 0.7 * Math.random(), '#ffbe45', true, 0.75, 2.2, 1.2 * bu, '#c0360a');
        for (let i = 0, n = Math.round(18 * rmk); i < n; i++) spawn(C.clone().addScaledVector(randDir(), 0.7 * R * Math.random()), out(1, 2.6), 0.4 * R, 1.1 * R, 1.0 + 0.8 * Math.random(), '#ff5a14', true, 0.5, 1.5, 2 * bu, '#2e0b02', 0.05 * Math.random(), 0.1);
        // sparks: fast, stretched, pulled down; some leave a short glowing trail
        for (let i = 0, n = Math.round(80 * rmk); i < n; i++) b.sparks.push({ p: C.clone().addScaledVector(randDir(), 0.2 * R), v: randDir().multiplyScalar(R * (3 + 7 * Math.random())), age: 0, life: 0.6 + 1.1 * Math.random(), trail: i % 3 === 0, acc: 0 });
        b.sparks.forEach(sk => { sk.v.y += R * 1.5; });
        b.lines.visible = true;
      }
      for (const f of [b.core, b.glow]) { f.visible = true; f.position.copy(C); }
      for (const r of b.rings) { r.m.visible = false; r.m.position.copy(C); }
      // distortion spheres: the main one sits at the centre; each extra one starts at a random point inside the main cuboid (scaled by its offset)
      const mb = s.spec.boxes.reduce((a, c) => (c.h.x * c.h.y * c.h.z > a.h.x * a.h.y * a.h.z ? c : a));
      b.lenses = [0, 1, 2].map(i => {
        const c = lensCfg(i, b), ctr = C.clone();
        if (i > 0 && c.on && !b.rxMax) { ctr.set(mb.c.x + (Math.random() * 2 - 1) * mb.h.x * c.offset, mb.c.y + (Math.random() * 2 - 1) * mb.h.y * c.offset, mb.c.z + (Math.random() * 2 - 1) * mb.h.z * c.offset); toWorld(s, ctr, ctr); }
        else if (i > 0 && b.rxMax > 0) c.on = false;                           // a reactor explosion has the one big shock wave
        return { center: ctr, t: -c.delay, on: c.on && !rm() };
      });
      blasts.push(b);
    }

    const sparkTrailPos = new V3();
    function stepBlasts(dt) {
      let best = null, bestW = 0;
      const ringsEnd = Math.max(D.rings[0].delay + D.rings[0].time, D.rings[1].delay + D.rings[1].time);
      for (let bi = blasts.length - 1; bi >= 0; bi--) {
        const b = blasts[bi], t = b.t += dt, R = b.R, C = b.C, bu = R / D.refRadius, su_ = b.ship ? su(b.ship) : bu;
        // light: a hard flash that drops quickly into a lower, flickering fire glow (one shared light follows the strongest blast)
        const bl = M.blastLight(t, D.light); b.lightI = bl.intensity; b.lightC.setRGB(bl.r, bl.g, bl.b);
        if (b.lightI * bu > bestW) { bestW = b.lightI * bu; best = b; }
        // flash sprites
        b.core.visible = t < 0.25; b.core.material.opacity = Math.pow(Math.max(0, 1 - t / 0.22), 2); b.core.scale.setScalar(R * (1.5 + 3.5 * eOut(t / 0.18)));
        b.glow.visible = t < 0.6; b.glow.material.opacity = 0.7 * Math.pow(Math.max(0, 1 - t / 0.55), 2); b.glow.scale.setScalar(R * (3 + 5 * eOut(t / 0.5)));
        // shock rings: 0 faces the screen, 1 lies flat (the reactor explosion's flat ring takes the bloom colour and ends at a multiple of the ball's max radius)
        for (let ri = 0; ri < 2; ri++) {
          const r = b.rings[ri], cfg = D.rings[ri], rxr = ri === 1 && b.rxMax > 0, st = M.ringState(t, cfg, R);
          r.m.visible = st.on; if (!st.on) continue;
          r.m.scale.setScalar(rxr ? B.ringRadius * b.rxMax / 0.96 : st.scale);
          if (r.billboard) r.m.quaternion.copy(camera.quaternion); else r.m.rotation.set(-Math.PI / 2, 0, 0);
          const u = r.mat.uniforms; u.uR.value = st.uR; u.uW.value = st.uW; u.uA.value = st.uA; u.uColor.value.set(rxr ? B.color : cfg.color);
        }
        // the real danger zones (radii from the simulation's event): a flat ring runs out to each
        if (b.zone) for (let zi = 0; zi < 2; zi++) {
          const r = b.rings[2 + zi], z = zi ? D.zoneRings.large : D.zoneRings.small, st = M.zoneRing(t, zi ? b.zone.large : b.zone.small, z);
          r.m.visible = st.on; if (!st.on) continue;
          r.m.scale.setScalar(st.scale); r.m.rotation.set(-Math.PI / 2, 0, 0);
          const u = r.mat.uniforms; u.uR.value = st.uR; u.uW.value = st.uW; u.uA.value = st.uA; u.uColor.value.set(b.zone.bloom ? B.color : D.zoneRings.color);
        }
        // sparks
        let n = 0;
        for (const sk of b.sparks) {
          sk.age += dt; const k = sk.age / sk.life; if (k >= 1 || n >= SPK_MAX) continue;
          sk.v.y -= 5 * bu * dt; sk.v.multiplyScalar(Math.max(0, 1 - 0.9 * dt)); sk.p.addScaledVector(sk.v, dt);
          const sp = Math.max(sk.v.length(), 1e-3), len = Math.min(0.09 * sp, 2.5 * bu) / sp, i = n++ * 6, f = Math.pow(1 - k, 1.2);
          _wc.setRGB(1, 0.92 - 0.55 * k, 0.6 - 0.55 * k).multiplyScalar(f);
          b.sparkPos[i] = sk.p.x; b.sparkPos[i + 1] = sk.p.y; b.sparkPos[i + 2] = sk.p.z;
          b.sparkPos[i + 3] = sk.p.x - sk.v.x * len; b.sparkPos[i + 4] = sk.p.y - sk.v.y * len; b.sparkPos[i + 5] = sk.p.z - sk.v.z * len;
          b.sparkCol[i] = _wc.r; b.sparkCol[i + 1] = _wc.g; b.sparkCol[i + 2] = _wc.b; b.sparkCol[i + 3] = _wc.r * 0.12; b.sparkCol[i + 4] = _wc.g * 0.12; b.sparkCol[i + 5] = _wc.b * 0.12;
          if (sk.trail && k < 0.7) { sk.acc += dt * 26; if (sk.acc > 6) sk.acc = 6; while (sk.acc >= 1) { sk.acc -= 1; spawn(sk.p, randDir().multiplyScalar(0.4 * bu), 0.22 * bu, 0.06 * bu, 0.3 + 0.25 * Math.random(), '#ffd780', true, 0.7, 2, 0, '#ff4a10'); } }
        }
        b.geo.setDrawRange(0, n * 2); b.geo.attributes.position.needsUpdate = b.geo.attributes.color.needsUpdate = true;
        // the wreck burns: embers rise from each piece for a moment (big wrecks emit less per piece, so the total stays reasonable)
        if (t < 1.8 && dt > 0) {
          const share = Math.min(1, 10 / Math.max(1, b.debris.length));
          for (const d of b.debris) {
            d.acc += dt * 22 * share * (0.5 + d.size / su_) * (1 - t / 1.8); if (d.acc > 6) d.acc = 6;
            while (d.acc >= 1) { d.acc -= 1; sparkTrailPos.copy(d.pos).addScaledVector(randDir(), d.size * 0.8); spawn(sparkTrailPos, randDir().multiplyScalar(0.6 * su_), 0.45 * d.size + 0.2 * su_, 0.1 * su_, 0.5 + 0.4 * Math.random(), '#ffd27a', true, 0.8, 1.5, 0, '#ff4a10'); }
          }
        }
        b.lenses.forEach((l, i) => { if (l.on) { l.t += dt; if (l.t >= lensCfg(i, b).time) l.on = false; } });
        if (t > 7 && t > ringsEnd && (!b.zone || t > Math.max(D.zoneRings.small.time, D.zoneRings.large.time)) && !b.lenses.some(l => l.on)) { releaseBlast(b); blasts.splice(bi, 1); }
      }
      if (best) { blastLight.position.copy(best.C); blastLight.position.y += 0.4 * best.R; blastLight.color.copy(best.lightC); blastLight.intensity = best.lightI; blastLight.distance = 60 * Math.max(1, best.R / D.refRadius); }
      else blastLight.intensity = 0;
    }

    // ================================================================ static wreckage (reference spawnWreck / stepWreck)
    // One merged mesh (vertex colours: hull pieces and engine pieces), one merged edge set and one glow sprite per piece, so a wreck costs about a dozen draw calls.
    const wrecks = [];
    function disposeWreck(w) {
      scene.remove(w.group); w.geo.dispose(); w.egeo.dispose(); w.mat.dispose(); w.edgeMat.dispose(); w.haloMat.dispose();
    }
    function spawnWreck(s) {
      const W = D.wreck, sp = s.spec, src = sp.boxes.map(b => ({ c: b.c, h: b.h, kind: 'hull' })).concat([{ c: sp.thr.c, h: sp.thr.h, kind: 'engine' }]);
      const pieces = M.planWreck(src, Math.random, W.spread, W.extra, HOVER);
      const group = new T.Group(); group.position.copy(s.group.position); group.quaternion.copy(s.group.quaternion); scene.add(group); group.updateMatrixWorld(true);   // frozen where the craft exploded
      const hullCol = s.tint.clone().multiplyScalar(0.5), engCol = new T.Color(0x3e4756).multiplyScalar(0.5);
      const pa = unitBox.attributes.position, na = unitBox.attributes.normal, ia = unitBox.index, ea = unitEdges.attributes.position;
      const nv = pa.count, pos = new Float32Array(pieces.length * nv * 3), nor = new Float32Array(pieces.length * nv * 3), col = new Float32Array(pieces.length * nv * 3), idx = new Uint16Array(pieces.length * ia.count);
      const epos = new Float32Array(pieces.length * ea.count * 3);
      const m4 = new T.Matrix4(), nm = new T.Matrix3(), v = new V3(), centres = [], sizes = [], halos = [], haloMat = new T.SpriteMaterial({ map: soft, color: 0xff7a2a, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0 });
      pieces.forEach((pc, pi) => {
        m4.compose(new V3(pc.p.x, pc.p.y, pc.p.z), new T.Quaternion(pc.q.x, pc.q.y, pc.q.z, pc.q.w), new V3(pc.h.x * 2, pc.h.y * 2, pc.h.z * 2)); nm.getNormalMatrix(m4);
        const c = pc.kind === 'engine' ? engCol : hullCol;
        for (let i = 0; i < nv; i++) {
          v.set(pa.getX(i), pa.getY(i), pa.getZ(i)).applyMatrix4(m4); pos.set([v.x, v.y, v.z], (pi * nv + i) * 3);
          v.set(na.getX(i), na.getY(i), na.getZ(i)).applyMatrix3(nm).normalize(); nor.set([v.x, v.y, v.z], (pi * nv + i) * 3);
          col.set([c.r, c.g, c.b], (pi * nv + i) * 3);
        }
        for (let i = 0; i < ia.count; i++) idx[pi * ia.count + i] = ia.getX(i) + pi * nv;
        for (let i = 0; i < ea.count; i++) { v.set(ea.getX(i), ea.getY(i), ea.getZ(i)).applyMatrix4(m4); epos.set([v.x, v.y, v.z], (pi * ea.count + i) * 3); }
        v.set(pc.p.x, pc.p.y, pc.p.z).applyMatrix4(group.matrixWorld); centres.push(v.clone()); sizes.push(Math.cbrt(pc.h.x * pc.h.y * pc.h.z));
        const halo = new T.Sprite(haloMat); halo.position.set(pc.p.x, pc.p.y, pc.p.z); group.add(halo); halos.push({ sp: halo, hsz: Math.max(pc.h.x, pc.h.y, pc.h.z) * 2, hk: 0.65 + 0.7 * Math.random() });
      });
      const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('normal', new T.BufferAttribute(nor, 3)); geo.setAttribute('color', new T.BufferAttribute(col, 3)); geo.setIndex(new T.BufferAttribute(idx, 1));
      const egeo = new T.BufferGeometry(); egeo.setAttribute('position', new T.BufferAttribute(epos, 3));
      const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.25, emissive: 0xff5a14, emissiveIntensity: 1 });
      const edgeMat = new T.LineBasicMaterial({ color: 0xff8a3a, transparent: true, blending: T.AdditiveBlending, depthWrite: false });
      const mesh = new T.Mesh(geo, mat), edges = new T.LineSegments(egeo, edgeMat); mesh.frustumCulled = edges.frustumCulled = false; group.add(mesh, edges);
      const w = { group, geo, egeo, mat, edgeMat, haloMat, halos, centres, sizes, t: 0, owner: s };
      wrecks.push(w); while (wrecks.length > WRECK_CAP) disposeWreck(wrecks.shift());
      stepWreck(w, 0);
      return w;
    }
    function stepWreck(w, dt) {
      w.t += dt;
      const WK = D.wreck, heat = M.wreckHeat(w.t, WK.cool, WK.resting), h = Math.min(1.4, heat);
      _wc.copy(EMBER).lerp(HOT, clamp((h - 0.35) / 0.9, 0, 1));                               // hotter = whiter
      w.mat.emissive.copy(_wc); w.mat.emissiveIntensity = WK.heat * h * 1.8;
      w.edgeMat.color.copy(_wc); w.edgeMat.opacity = Math.min(1, h * 1.2) * Math.min(1, WK.heat);
      w.haloMat.color.copy(_wc); w.haloMat.opacity = Math.min(1, h * 0.9) * Math.min(1, WK.heat);
      for (const o of w.halos) o.sp.scale.setScalar(o.hsz * (2 + 1.6 * Math.min(1.4, heat * o.hk)) * WK.halo);
    }

    // ================================================================ thrown pieces (reference spawnFlyers / stepFlyers)
    const flyerSets = [], ribPool = [], ribAll = [], _fcol = new T.Color();
    function takeRibbon() {
      let r = ribPool.pop(); if (r) return r;
      if (ribAll.length >= RIB_POOL) return null;
      r = look.makeRibbon(200); ribAll.push(r); return r;
    }
    function giveRibbon(r) { r.geo.setDrawRange(0, 0); r.mesh.visible = false; ribPool.push(r); }
    function disposeFlyerSet(fs) {
      for (const f of fs.items) if (f.rb) giveRibbon(f.rb);
      scene.remove(fs.group); fs.mat.dispose(); fs.haloMat.dispose();
    }
    function spawnFlyers(s, C) {
      const F = D.flyers; if (!F.on) return;
      const plan = M.flyerPlan(F, s.Rb * xs(s), Math.random); if (!plan.length) return;
      const group = new T.Group(); scene.add(group);
      const mat = new T.MeshStandardMaterial({ color: s.tint.clone().multiplyScalar(0.5), roughness: 0.8, metalness: 0.25, emissive: 0xff5a14, emissiveIntensity: 1 });
      const haloMat = new T.SpriteMaterial({ map: soft, color: 0xff7a2a, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0 });
      const items = [];
      for (const p of plan) {
        const mesh = new T.Mesh(unitBox, mat); mesh.scale.setScalar(p.hs * 2); mesh.position.copy(C); group.add(mesh);
        const halo = new T.Sprite(haloMat); halo.position.copy(C); group.add(halo);
        const dir = randDir(); if (C.y + dir.y * p.v * F.stop * p.stopK / 3 < p.hs * 2) dir.y = Math.abs(dir.y);   // a piece that would end up under the floor is thrown upwards instead
        items.push({ mesh, halo, hs: p.hs, dir, v0: p.v, T: F.stop * p.stopK, t: 0, C: C.clone(), rb: takeRibbon(), S: [], last: -1e9, hk: 0.8 + 0.4 * Math.random(), su: su(s) });
      }
      const fs = { group, mat, haloMat, items, owner: s }; flyerSets.push(fs);
      while (flyerSets.length > WRECK_CAP) disposeFlyerSet(flyerSets.shift());
    }
    function stepFlyers(dt) {
      const F = D.flyers, WK = D.wreck;
      for (const fs of flyerSets) {
        let mh = 0;
        for (const f of fs.items) {
          const fade = F.trail, interval = Math.max(0.03, fade / 198), moving = f.t < f.T;
          f.t += dt;
          f.mesh.position.copy(f.C).addScaledVector(f.dir, M.flyerDist(f.t, f.v0, f.T)); f.halo.position.copy(f.mesh.position);
          const heat = 0.3 + 0.7 * Math.exp(-3 * f.t / WK.cool), h = Math.min(1.4, heat * f.hk * 1.2); mh = Math.max(mh, h);
          f.halo.scale.setScalar(f.hs * 2 * (2.4 + 1.8 * h) * WK.halo);
          const S = f.S, r = f.rb; if (!r) continue;
          if (moving && f.t - f.last >= interval) { S.push({ p: f.mesh.position.clone(), t: f.t }); f.last = f.t; }
          if (!moving && S.length && S[S.length - 1].t < f.T) S.push({ p: f.mesh.position.clone(), t: f.T });   // close the trail exactly at the stop point
          while (S.length && (f.t - S[0].t > fade || S.length > 198)) S.shift();
          const n = S.length + (moving ? 1 : 0);
          if (n < 2) { r.geo.setDrawRange(0, 0); if (!moving && !S.length) { giveRibbon(r); f.rb = null; } continue; }   // trail gone: the piece stays where it stopped, still glowing
          r.mesh.visible = true;
          _wc.copy(EMBER).lerp(HOT, clamp((h - 0.35) / 0.9, 0, 1));
          for (let i = 0; i < n; i++) {
            const sm = i < S.length ? S[i] : null, p = sm ? sm.p : f.mesh.position, kk = Math.min(1, (sm ? f.t - sm.t : 0) / fade);
            const a = sm ? S[Math.max(0, i - 1)].p : S[S.length - 1].p, b = i + 1 < S.length ? S[i + 1].p : f.mesh.position;
            _fcol.copy(_wc).lerp(EMBER, kk * 0.8);
            look.ribVert(r, i, p, a, b, 0.5 * F.trailWidth * f.su * (1 - 0.5 * kk), _fcol, 0.9 * Math.pow(1 - kk, 1.5));
          }
          look.ribFinish(r, n);
        }
        // the pieces of one blast share their glow: the hottest one sets it
        const h = Math.min(1, mh);
        _wc.copy(EMBER).lerp(HOT, clamp((mh - 0.35) / 0.9, 0, 1));
        fs.mat.emissive.copy(_wc); fs.mat.emissiveIntensity = WK.heat * mh * 1.8; fs.haloMat.color.copy(_wc); fs.haloMat.opacity = h * 0.9 * Math.min(1, WK.heat);
      }
    }

    // ================================================================ lens (distortion) spheres (reference updateLens / lensSlot)
    const lensShells = [];
    function lensShell(i) {
      return lensShells[i] || (lensShells[i] = (() => {
        const m = new T.Mesh(own(new T.SphereGeometry(1, 32, 20)), own(new T.ShaderMaterial({
          transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, uniforms: { uA: { value: 0 } }, extensions: { fragDepth: true },
          vertexShader: LOGD.V1 + 'varying vec3 vN, vV; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv;\n' + LOGD.V2 + '}',
          fragmentShader: LOGD.F1 + 'uniform float uA; varying vec3 vN, vV; void main() {\n' + LOGD.F2 + 'float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0); gl_FragColor = vec4(vec3(1.0, 0.85, 0.65) * f * uA, 1.0); }' })));
        m.visible = false; scene.add(m); return m;
      })());
    }
    const lensPass = kit.lensPass || null, _lc = new V3();
    let lensLive = false;
    function lensSlot(i, center, R, k, strength) {
      const D_ = camera.position.distanceTo(center); _lc.copy(center).project(camera);
      const str = M.lensStrength(k, strength, D_, R, _lc.z < 1);
      if (!lensPass) { const shell = lensShell(i); shell.position.copy(center); shell.visible = true; shell.scale.setScalar(R); shell.material.uniforms.uA.value = 0.5 * Math.pow(1 - k, 1.6) * strength; return false; }
      const u = lensPass.uniforms, ang = Math.asin(Math.min(0.995, R / Math.max(D_, 1e-3)));
      u.uC.value[i].set(_lc.x * 0.5 + 0.5, _lc.y * 0.5 + 0.5);
      u.uR.value[i] = Math.tan(ang) * camera.projectionMatrix.elements[5] * 0.5;           // in screen heights
      u.uK.value[i] = str;
      return true;
    }
    function updateLens() {
      const u = lensPass ? lensPass.uniforms : null;
      for (const m of lensShells) if (m) m.visible = false;
      if (u) for (let i = 0; i < LENS_MAX; i++) u.uK.value[i] = 0;
      let slot = 0, any = false;
      for (const b of blasts) for (let i = 0; i < 3 && slot < LENS_MAX; i++) {
        const l = b.lenses[i]; if (!l || !l.on || l.t < 0) continue;                       // not started yet (start delay) or finished
        const c = lensCfg(i, b), k = Math.min(1, l.t / c.time), R = M.lensRadius(k, b.R, c, b.rxMax, B);
        if (lensSlot(slot++, l.center, R, k, c.strength)) any = true;
      }
      if (u) { u.uAspect.value = camera.aspect; u.uCount.value = slot; lensPass.enabled = any; }
      lensLive = any && !!u;
    }

    // ================================================================ per-craft material helpers
    /** An own copy of the shared edge material for this craft (the edges fade or dissolve with the hull; the shared one serves every other craft). */
    function ownEdges(s) {
      if (s.edgeOwn) return s.edgeOwn;
      s.edgeOwn = look.edgeMat.clone(); for (const m of s.meshes) { const e = m.children[0]; if (e) e.material = s.edgeOwn; }
      return s.edgeOwn;
    }
    function restoreEdges(s) {
      if (!s.edgeOwn) return;
      for (const m of s.meshes) { const e = m.children[0]; if (e) e.material = look.edgeMat; }
      s.edgeOwn.dispose(); s.edgeOwn = null;
    }
    /** 1 = solid, 0 = gone. While the ball forms the hull is drawn additively, so over the white ball it merges into the light. */
    function setHullFade(s, h, add) {
      const t = h < 0.999 || !!add, bl = add ? T.AdditiveBlending : T.NormalBlending;
      for (const m of [s.hullMat, s.thrMat, s.plateMat]) { if (m.transparent !== t || m.blending !== bl) { m.transparent = t; m.blending = bl; m.needsUpdate = true; } m.opacity = h; m.depthWrite = !t; }
      const em = ownEdges(s); if (em.blending !== bl) { em.blending = bl; em.needsUpdate = true; } em.opacity = 0.45 * h * h;
      s.hAlpha = h;
    }

    // ================================================================ disintegration (reference 5291-5489): a glowing front sweeps through the object, cells drop out, pieces and dust drift away
    const DIS_HEAD = 'uniform float uDis, uDisMin, uDisMax, uDisFreq, uDisSeed, uDisEdge, uDisTime, uDisGlow, uDisShare; uniform vec3 uDisAxis, uDisCol; varying vec3 vDisP;\n'
      + 'float disH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }\n';
    const DIS_CUT = `#include <clipping_planes_fragment>
float disG = 0.0;
if (uDis > 0.0) {
  float dn = 0.7 * disH(floor(vDisP * uDisFreq + uDisSeed)) + 0.3 * disH(floor(vDisP * uDisFreq * 3.0 + uDisSeed));
  float da = clamp((dot(vDisP, uDisAxis) - uDisMin) / max(uDisMax - uDisMin, 1e-4), 0.0, 1.0);
  float dv = da * 0.5 + dn * 0.5, dp = uDis * 1.3;
  if (dv < dp - 0.18) discard;
  disG = 1.0 - clamp((dv - (dp - 0.18)) / 0.18, 0.0, 1.0);
}`;
    /** Adds the dissolve to a material that may already have its own shader patch (the highlight line). */
    function patchDissolve(mat, U, dbl) {
      const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
      mat.onBeforeCompile = (sh, r) => {
        if (prev) prev(sh, r);
        Object.assign(sh.uniforms, U);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vDisP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDisP = transformed;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + DIS_HEAD).replace('#include <clipping_planes_fragment>', DIS_CUT)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
float disGc = disH(floor(vDisP * uDisFreq + uDisSeed) + vec3(3.1, 7.7, 1.3));
float disGl = step(1.0 - uDisShare, disGc) * (0.6 + 0.4 * sin(uDisTime * 7.0 + disGc * 40.0)) * smoothstep(0.0, 0.2, uDis);
totalEmissiveRadiance += uDisCol * (disG * uDisEdge + disGl * uDisGlow);`);
      };
      mat.customProgramCacheKey = () => key + '|dissolve';
      if (dbl) mat.side = T.DoubleSide;                                       // the hollowed-out inside shows its back faces
      mat.needsUpdate = true;
    }
    function makeDisU(axis, mn, mx, freq) {
      return { uDis: { value: 0 }, uDisMin: { value: mn }, uDisMax: { value: mx }, uDisFreq: { value: freq }, uDisSeed: { value: Math.random() * 50 }, uDisEdge: { value: B.disEdge }, uDisTime: { value: 0 }, uDisGlow: { value: B.disGlow },
        uDisShare: { value: B.disGlowShare }, uDisAxis: { value: axis.clone() }, uDisCol: { value: new T.Color(B.color).lerp(WHITE, 0.35) } };
    }
    // flying pieces: one shared instanced cube mesh (made at the first disintegration); every piece tumbles, drifts outward and shrinks to nothing (a puff of dust where it ends)
    let PCS = null;
    function pieces() {
      if (PCS) return PCS;
      const geo = new T.BoxGeometry(1, 1, 1), ga = new T.InstancedBufferAttribute(new Float32Array(PIECES_CAP), 1).setUsage(T.DynamicDrawUsage); geo.setAttribute('aGlow', ga);
      const glowC = { value: new T.Color() }, mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.15 });
      mat.onBeforeCompile = sh => {                                           // per-piece blue emission (aGlow)
        sh.uniforms.uGlowC = glowC;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGl;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGl = aGlow;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uGlowC;\nvarying float vGl;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlowC * vGl;');
      };
      const mesh = new T.InstancedMesh(geo, mat, PIECES_CAP); mesh.instanceMatrix.setUsage(T.DynamicDrawUsage); mesh.setColorAt(0, new T.Color()); mesh.instanceColor.setUsage(T.DynamicDrawUsage); mesh.count = 0; mesh.frustumCulled = false; scene.add(mesh);
      PCS = { cap: PIECES_CAP, n: 0, gl: new Float32Array(PIECES_CAP), pos: new Float32Array(PIECES_CAP * 3), vel: new Float32Array(PIECES_CAP * 3), ang: new Float32Array(PIECES_CAP * 3), spin: new Float32Array(PIECES_CAP * 3),
        sz: new Float32Array(PIECES_CAP), age: new Float32Array(PIECES_CAP), life: new Float32Array(PIECES_CAP), col: new Float32Array(PIECES_CAP * 3), geo, ga, glowC, mat, mesh };
      return PCS;
    }
    const _pe = new T.Euler(), _pq = new T.Quaternion(), _pm = new T.Matrix4(), _pp = new V3(), _ps = new V3(), _pv = new V3();
    function addPiece(pos, vel, size, life, col, glow) {
      const P = pieces(); if (P.n >= P.cap) return; const i = P.n++;
      P.pos[i * 3] = pos.x; P.pos[i * 3 + 1] = pos.y; P.pos[i * 3 + 2] = pos.z; P.vel[i * 3] = vel.x; P.vel[i * 3 + 1] = vel.y; P.vel[i * 3 + 2] = vel.z;
      for (let k = 0; k < 3; k++) { P.ang[i * 3 + k] = Math.random() * 6.28; P.spin[i * 3 + k] = (Math.random() * 2 - 1) * 3; }
      P.gl[i] = glow ? 1 + Math.random() * 6.28 : 0; P.sz[i] = size; P.age[i] = 0; P.life[i] = life; P.col[i * 3] = col.r; P.col[i * 3 + 1] = col.g; P.col[i * 3 + 2] = col.b;
    }
    function stepPieces(dt) {
      const P = PCS; if (!P) return; const m = P.mesh; let n = P.n;
      for (let i = n - 1; i >= 0; i--) {
        P.age[i] += dt;
        if (P.age[i] >= P.life[i]) {                                          // a piece ends as a puff of dust
          _pp.set(P.pos[i * 3], P.pos[i * 3 + 1], P.pos[i * 3 + 2]);
          if (Math.random() < 0.6) { const c = smokeRand('#8f949a', '#6f747a', B.disDustColRand); spawn(_pp, _ps.set(P.vel[i * 3], P.vel[i * 3 + 1], P.vel[i * 3 + 2]).multiplyScalar(0.3), P.sz[i] * 0.8, P.sz[i] * 3.2, 1.6 + Math.random(), c[0], false, 0.35, 1.2, 0.01, c[1]); }
          n--; if (i !== n) for (const [arr, w] of [[P.pos, 3], [P.vel, 3], [P.ang, 3], [P.spin, 3], [P.col, 3], [P.sz, 1], [P.age, 1], [P.life, 1], [P.gl, 1]]) for (let k = 0; k < w; k++) arr[i * w + k] = arr[n * w + k];
          continue;
        }
        const dm = Math.exp(-0.7 * dt);
        for (let k = 0; k < 3; k++) { P.vel[i * 3 + k] *= dm; P.pos[i * 3 + k] += P.vel[i * 3 + k] * dt; P.ang[i * 3 + k] += P.spin[i * 3 + k] * dt; }
      }
      P.n = n; m.count = n; if (!n) return;
      const ca = m.instanceColor.array, ga = P.ga.array; P.glowC.value.set(B.color).lerp(WHITE, 0.35);
      for (let i = 0; i < n; i++) {
        const u = P.age[i] / P.life[i], sc = P.sz[i] * (1 - sstep(0.5, 1, u));
        ga[i] = P.gl[i] > 0 ? B.disGlow * (0.75 + 0.25 * Math.sin(P.age[i] * 9 + P.gl[i])) * (1 - sstep(0.6, 1, u)) : 0;
        _pe.set(P.ang[i * 3], P.ang[i * 3 + 1], P.ang[i * 3 + 2]); _pq.setFromEuler(_pe); _pp.set(P.pos[i * 3], P.pos[i * 3 + 1], P.pos[i * 3 + 2]); _ps.set(sc, sc * 0.8, sc * 1.2);
        m.setMatrixAt(i, _pm.compose(_pp, _pq, _ps)); ca[i * 3] = P.col[i * 3]; ca[i * 3 + 1] = P.col[i * 3 + 1]; ca[i * 3 + 2] = P.col[i * 3 + 2];
      }
      m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; P.ga.needsUpdate = true;
    }
    // one running disintegration: emits pieces, dust and sparks at the sweep front
    const disList = [];
    function startDis(o) { o.t = -(o.delay || 0); o.pDone = o.dDone = o.sDone = o.hDone = 0; o.nHalo = Math.floor((o.baseHalo || 0) * clamp(B.disGlowShare / 0.18, 0, 4) * (B.disGlow > 0 ? 1 : 0) + Math.random()); disList.push(o); }
    const _dsd = new V3(), _hcol = new T.Color(), _bcol = new T.Color();
    function stepDis(dt) {
      for (let i = disList.length - 1; i >= 0; i--) {
        const o = disList[i]; o.t += dt; if (o.t < 0) continue;
        const u = Math.min(1, o.t / o.T), k0 = Kat(o.at); o.U.uDis.value = u;
        o.U.uDisEdge.value = B.disEdge; o.U.uDisTime.value = o.t; o.U.uDisGlow.value = B.disGlow; o.U.uDisShare.value = B.disGlowShare;
        _hcol.set(B.color).lerp(WHITE, 0.3); _bcol.set(B.color);
        const cum = sstep(0, 1, u), pAcc = o.nPieces * cum, dAcc = o.nDust * cum, sAcc = o.nPieces * 2.5 * cum, hAcc = o.nHalo * u, hop = Math.min(1, 0.3 * B.disGlow);
        const front = () => clamp(2 * (1.3 * u - 0.09) - Math.random(), 0, 1);
        let guard = 600;
        while ((o.pDone < pAcc || o.dDone < dAcc || o.sDone < sAcc || o.hDone < hAcc) && guard-- > 0) {
          let did = false;
          if (o.pDone < pAcc) {
            o.pDone++; did = true; const p = o.sample(front());
            _dsd.copy(p).sub(o.C); if (_dsd.lengthSq() < 1e-6) _dsd.copy(rndVec()); _dsd.normalize().multiplyScalar(0.6).addScaledVector(rndVec(), 0.55);
            const vel = _dsd.clone().multiplyScalar(B.disSpeed * o.R * (0.5 + Math.random())), size = Math.max(o.pieceSize * (0.5 + Math.random()), 0.05 * k0), life = 2.2 + Math.random() * 2.2, glow = Math.random() < B.disGlowShare && B.disGlow > 0;
            addPiece(p, vel, size, life, glow ? new T.Color(o.col).lerp(_bcol, 0.45) : o.col, glow);
            if (glow) spawn(p, vel.clone(), Math.max(size * 8, 0.35 * k0), 0.05, life * 0.85, _hcol, true, hop, 0.7, 0, '#ffffff', 0, 0.15, 0, 0, 0, 3, 0.35);   // a halo riding on the glowing piece
            spawn(p, new V3(), o.pieceSize * 2.2, o.pieceSize * 0.4, 0.4, B.color, true, 0.9, 0, 0, '#ffffff');
          }
          if (o.dDone < dAcc) {
            o.dDone++; did = true; const p = o.sample(front()), dc = smokeRand(o.dustCol, '#5f646a', B.disDustColRand);
            _dsd.copy(p).sub(o.C); if (_dsd.lengthSq() < 1e-6) _dsd.copy(rndVec()); _dsd.normalize().multiplyScalar(0.5).addScaledVector(rndVec(), 0.7).multiplyScalar(B.disSpeed * o.R * (0.2 + 0.6 * Math.random()));
            spawn(p, _dsd.clone(), Math.max(o.R * 0.04, 0.12 * k0), Math.max(o.R * (0.25 + 0.3 * Math.random()), 0.5 * k0), 2.2 + Math.random() * 2.8, dc[0], false, 0.5, 0.9, 0.02, dc[1]);
          }
          if (o.sDone < sAcc) {
            o.sDone++; did = true; const p = o.sample(front()); _dsd.copy(rndVec()).multiplyScalar(B.disSpeed * o.R * (0.4 + Math.random()));
            spawn(p, _dsd.clone(), Math.max(o.pieceSize * 0.7, 0.08 * k0), 0.02, 0.3 + Math.random() * 0.4, B.color, true, 1, 1.5, 0, '#ffffff');
          }
          if (o.hDone < hAcc) {                                                // glowing parts still attached: a pulsing halo on a random spot ahead of the front
            o.hDone++; did = true; const fr = front(), p = o.sample(fr + Math.random() * (1 - fr)), hs = Math.max(o.haloSize * (0.6 + 0.8 * Math.random()), 0.3 * k0);
            spawn(p, new V3(), hs, hs * 0.5, 0.6 + 0.8 * Math.random(), _hcol, true, hop, 0, 0, '#ffffff', 0, 0.4, 0, 0, 0, 0, 0);
          }
          if (!did) break;
        }
        if (o.onStep) o.onStep(u);
        if (u >= 1) { if (o.onEnd) o.onEnd(); disList.splice(i, 1); }
      }
    }
    /** The craft the bloom's small zone removed (the simulation says which): it dissolves from a random side over B.disFade seconds and is then gone for good. */
    function vanishShip(s, C) {
      if (!s || s.fxDis || s.fxGone) return;
      clearBloom(s);
      s.fxCond = s.fxCondPrev || 'intact'; s.fxHold = true; look.place(s);       // drawn as it was before the removal, until it is gone
      s.beacon.visible = false; s.label.visible = false;
      const parts = s.spec.boxes.concat([s.spec.thr]), axis = randDir(); axis.y *= 0.3; axis.normalize();
      let mn = 1e9, mx = -1e9;
      for (const b of parts) for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) { const d = axis.x * (b.c.x + sx * b.h.x) + axis.y * (b.c.y + sy * b.h.y) + axis.z * (b.c.z + sz * b.h.z); mn = Math.min(mn, d); mx = Math.max(mx, d); }
      const U = makeDisU(axis, mn, mx, clamp(B.disCells, 2, 24) / (2 * s.Rb)), em = ownEdges(s);
      for (const [m, dbl] of [[s.hullMat, true], [s.thrMat, true], [s.plateMat, false], [em, false]]) patchDissolve(m, U, dbl);
      const col = s.hullMat.color.clone().multiplyScalar(0.8), vol = parts.reduce((t, b) => t + b.h.x * b.h.y * b.h.z, 0);
      s.fxDis = { U };
      startDis({ U, T: Math.max(0.1, B.disFade), R: s.Rb, C: C.clone(), at: shipCentre(s, new V3()), col, dustCol: '#8d949c', pieceSize: s.Rb * 0.05, nPieces: Math.round(170 * B.disPieces), nDust: Math.round(240 * B.disDust), baseHalo: 36, haloSize: s.Rb * 0.22,
        sample: da => {
          let pt = null;
          for (let t = 0; t < 14; t++) {
            let r = Math.random() * vol, b = parts[0]; for (const q of parts) { r -= q.h.x * q.h.y * q.h.z; if (r <= 0) { b = q; break; } }       // boxes picked by volume
            const lp = new V3(b.c.x + (Math.random() * 2 - 1) * b.h.x, b.c.y + (Math.random() * 2 - 1) * b.h.y, b.c.z + (Math.random() * 2 - 1) * b.h.z); pt = lp;
            if (Math.abs((lp.dot(axis) - mn) / (mx - mn) - da) < 0.1) break;
          }
          return toWorld(s, pt, new V3());
        },
        onStep: u => { if (u > 0.15) dmg.setMarksVisible(s, false); },
        onEnd: () => { s.fxGone = true; look.place(s); } });
    }
    function restoreDissolve(s) {
      if (!s.fxDis) return;
      s.fxDis.U.uDis.value = 0; s.fxDis = null;                              // the patch stays on the materials; with uDis = 0 it draws nothing different
      s.beacon.visible = true; s.label.visible = !!s.d.label;
    }

    // ================================================================ Reactor Bloom (reference 5529-5695)
    const RX_HALOS = [[2.6, 0.9, 0.5], [4.6, 0.5, 0.25], [8, 0.26, 0.1]];      // [size x ball radius, brightness, whiteness]
    const ballGeo = own(new T.SphereGeometry(1, 40, 28)), ballPool = []; let ballsMade = 0;
    function makeBall() {
      const mat = new T.ShaderMaterial({
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, extensions: { fragDepth: true },
        uniforms: { uColor: { value: new T.Color(B.color) }, uAlpha: { value: 0 }, uTime: { value: 0 }, uBlue: { value: 0 }, uSoft: { value: 0 }, uFade: { value: 1 } },
        vertexShader: LOGD.V1 + `varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vP = position; vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv;
` + LOGD.V2 + '}',
        fragmentShader: LOGD.F1 + `uniform vec3 uColor; uniform float uAlpha, uTime, uBlue, uSoft, uFade; varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main() {
` + LOGD.F2 + `  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float body = pow(1.0 - f, mix(1.3, 2.4, uSoft) * mix(0.35, 1.0, uFade));
  float plasma = (sin(vP.x * 5.0 + uTime * 0.5) + sin(vP.y * 6.0 - uTime * 0.4) + sin(vP.z * 5.5 + uTime * 0.6)) / 3.0;
  vec3 col = mix(mix(vec3(2.0), uColor * 1.9, uBlue), uColor * 1.6, smoothstep(0.0, 0.95, f)) * (1.0 + 0.12 * plasma);
  gl_FragColor = vec4(col, body * uAlpha);
}` });
      const mesh = new T.Mesh(ballGeo, mat); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 5; scene.add(mesh);
      const halos = RX_HALOS.map(() => { const sp = new T.Sprite(new T.SpriteMaterial({ map: soft, color: 0xffffff, transparent: true, blending: T.AdditiveBlending, depthWrite: false, depthTest: false })); sp.visible = false; sp.renderOrder = 6; scene.add(sp); return sp; });
      return { mesh, mat, halos };
    }
    function takeBall() { let b = ballPool.pop(); if (b) return b; if (ballsMade >= BALL_CAP) return null; ballsMade++; return makeBall(); }
    function giveBall(b) { b.mesh.visible = false; for (const h of b.halos) h.visible = false; b.mat.uniforms.uAlpha.value = 0; ballPool.push(b); }

    function midLocal(s) {                                                    // the middle of the hull (where the reactor is), in the craft's frame
      if (s.rxMid) return s.rxMid;
      const lo = new V3(1e9, 1e9, 1e9), hi = new V3(-1e9, -1e9, -1e9);
      for (const b of s.spec.boxes) { lo.min(_c1.set(b.c.x - b.h.x, b.c.y - b.h.y, b.c.z - b.h.z)); hi.max(_c1.set(b.c.x + b.h.x, b.c.y + b.h.y, b.c.z + b.h.z)); }
      return (s.rxMid = lo.add(hi).multiplyScalar(0.5));
    }
    function startBloom(s) {
      if (s.rx || s.fxGone || s.fxDis) return null;
      const ball = takeBall();
      s.rx = { t: 0, lvl: B.start, c: 0, ball, anchor: midLocal(s).clone(), acc: 0, ex: null, lk: 1, flashL: 0, lD: 14, lI: 0, bp: new V3(), done: false, consumed: false, P: M.bloomPhases(fuse(), B, STS.data.rules.reactorBloom.active), marksVis: true };
      toWorld(s, s.rx.anchor, s.rx.bp);
      return s.rx;
    }
    function clearBloom(s) {
      const R = s.rx; if (!R) return;
      if (R.ball) giveBall(R.ball);
      if (s.fxGhost) { s.beacon.visible = true; s.label.visible = !!s.d.label; }
      s.rx = null; s.fxGhost = false; setHullFade(s, 1, false);
      for (const m of [s.hullMat, s.thrMat]) { m.emissive.setRGB(0, 0, 0); m.emissiveIntensity = 1; }
      for (const m of s.meshes) m.visible = true;
      dmg.setMarksVisible(s, true); s.hAlpha = 1; restoreEdges(s);
      look.place(s);
    }

    /** The shot that triggers the bloom (ComponentHit reactor_bloom) has just been played: the bloom starts (if the condition event has not started it yet) and the reactor flashes.
        Its blue ray is NOT made here: it is the ordinary damage ray of that shot (damageFx.marks with opts.blue), along the shot line through the hull. */
    function reactorHit(s) {
      if (!s || s.fxGone || s.d.removed || s.fxDis) return;
      const R = s.rx || startBloom(s); if (!R || R.consumed) return;
      const c = shipCentre(s, new V3()), k = Kat(c);
      kit.flashLight(c, B.color, 3.5, Math.max(12, 8 * k), 0.8, 1, true);
    }

    const _rp = new V3(), _rv = new V3();
    function stepBloom(s, dt) {
      const R = s.rx; if (!R || R.done) return;
      R.t += dt;
      // The craft is a craft for the first phase only: the ball does not start to form (C stays 0) until the simulation has eliminated the craft (condition(): R.consumed)
      const sU = su(s), st = M.bloomState(R.consumed ? Math.min(R.t, R.P.total) : Math.min(R.t, R.P.bloom), R.P, B, s.Rb * xs(s), sU * xs(s)), L = st.L, C = st.C, h = st.hull;
      R.lvl = L; R.c = C;
      const fl = 1 - B.flicker * L * (0.5 + 0.5 * Math.sin(R.t * 15) * Math.sin(R.t * 5.7));
      const bp = toWorld(s, R.anchor, R.bp);                                  // the ball forms on the craft's middle, where the eliminated craft stopped
      // hull: heats up (white-hot) and dissolves into the light
      _wc.set(B.color).lerp(HOT, 0.8 * C); const em = Math.pow(C, 1.4) * 1.3 * B.glowBright;
      for (const m of [s.hullMat, s.thrMat]) { m.emissive.setRGB(Math.min(1, _wc.r * em), Math.min(1, _wc.g * em), Math.min(1, _wc.b * em)); m.emissiveIntensity = 1.4; }
      if (C > 0 || s.hAlpha < 0.999) { setHullFade(s, h, C > 0); for (const m of s.meshes) m.visible = h > 0.002; }
      const vis = h > 0.5; if (vis !== R.marksVis) { R.marksVis = vis; dmg.setMarksVisible(s, vis); }
      // the ball of light
      let ballR = st.ballR, ballA = st.ballA, haloK = 1, blue = 0, lD = 14;
      const U = R.ball ? R.ball.mat.uniforms : null;
      if (R.ex) {                                                             // after the fuse: the ball swells and fades
        const ex = R.ex; ex.t += dt;
        const eb = M.explosionBall(ex.t, ex.r0, ex.maxR, B);
        ballR = eb.r; ballA *= eb.fade; haloK = eb.haloK; blue = eb.blue; lD = eb.reach; R.lk = eb.fade; R.flashL = eb.flash;
        if (U) { U.uFade.value = eb.fade; U.uSoft.value = eb.soft; }
        if (eb.done) R.done = true;
      } else if (U) { U.uSoft.value = 0; U.uFade.value = 1; }
      R.r = ballR;
      if (U) {
        U.uColor.value.set(B.color); U.uAlpha.value = ballA; U.uBlue.value = blue; U.uTime.value = R.t;
        const v = !R.done && C > 0 && ballA > 0.002; R.ball.mesh.visible = v; R.ball.mesh.position.copy(bp); R.ball.mesh.scale.setScalar(Math.max(0.01, ballR));
        R.ball.halos.forEach((sp, i) => {
          const [size, br, wh] = RX_HALOS[i];
          sp.visible = !R.done && C > 0 && haloK > 0.002; sp.position.copy(bp); sp.scale.setScalar(Math.max(0.01, ballR * size));
          sp.material.color.set(B.color).lerp(WHITE, wh * (1 - blue * 0.6)).multiplyScalar(br * B.haloBright * sstep(0, 0.6, C) * haloK);
        });
      }
      if (C > 0.02 && B.inRate > 0 && !R.ex && dt > 0) {                      // energy streams in from around the ball and spirals into it
        R.acc = Math.min(60, R.acc + B.inRate * sstep(0, 0.5, C) * dt * kit.rmK());
        while (R.acc >= 1) {
          R.acc -= 1;
          const dir = rndVec(), d = ballR * (1.4 + Math.random() * 2.4) + 0.6 * sU, sp = (3 + Math.random() * 3) * sU, swirl = _rv.crossVectors(dir, rndVec()).normalize().multiplyScalar(sp * 0.5);
          spawn(bp.clone().addScaledVector(dir, d), dir.clone().multiplyScalar(-sp).add(swirl), 0.22 * sU, 0.05 * sU, Math.max(0.15, (d - ballR * 0.85) / sp), B.color, true, 0.85, 0, 0);
        }
      }
      R.lI = B.light * L * L * fl * (1 + 2 * C) * R.lk + R.flashL;            // blue light cast on the craft, then the flash of the explosion
      R.lD = lD * sU;
      if (R.done && R.ball) { giveBall(R.ball); R.ball = null; }              // the explosion is over: the ball goes back to the pool (it holds only BALL_CAP of them)
    }
    function stepBlooms(dt) {                                                 // one shared light follows the strongest bloom
      let best = null;
      for (const s of ships.values()) { if (!s.rx) continue; stepBloom(s, dt); const R = s.rx; if (R && !R.done && (!best || R.lI > best.lI)) best = R; }
      if (best) { rxLight.color.set(B.color); rxLight.position.copy(best.bp); rxLight.intensity = best.lI; rxLight.distance = best.lD; } else rxLight.intensity = 0;
    }

    // ================================================================ the played events
    /** A CraftExploded event has just arrived (it is played a moment later, on the effect clock): a craft it removes stays drawn until its dissolve has run. */
    function queued(ev) {
      if (ev.type !== 'CraftExploded') return;
      for (const id of ev.removed || []) { const s = ships.get(id); if (s) s.fxHold = true; }
    }
    function condition(ev) {
      const s = ships.get(ev.craftId); if (!s) return;
      if (ev.to === 'bloom') { startBloom(s); s.fxCond = 'bloom'; }
      else if (ev.to === 'destroyed' && ev.cause === 'consumed') {            // the reactor has consumed the craft: it is ELIMINATED (the simulation has stopped it, it does not fire and is no target);
        const R = s.rx || startBloom(s);                                       // no ordinary explosion: its hull heats up and dissolves into the ball of light where it stopped (the ghost)
        if (R) R.consumed = true, R.t = R.P.bloom;                             // the consumption phase starts exactly now, whatever the effect clock has run up to
        s.fxGhost = true; s.beacon.visible = false; s.label.visible = false;
        s.fxCond = 'bloom';                                                    // keeps the plain hull look (not the dead look of a destroyed craft)
      }
      else if (ev.to === 'destroyed') { s.fxCondPrev = s.fxCond || ev.from; s.fxCond = 'destroyed'; }
      else s.fxCond = ev.to;
      look.place(s);
    }
    function explode(ev) {
      const bloom = ev.kind === 'bloom', s = ships.get(ev.craftId), zone = { small: ev.smallRadius, large: ev.largeRadius, bloom };   // the raw simulation event: its kind says which explosion it is
      let C = new V3(ev.x, HOVER, -ev.y);
      if (s) {
        if (bloom) {                                                          // the fuse is over: the ball swells (the hull is long gone), the blue blast with its shock wave goes off
          let R = s.rx; if (!R) R = startBloom(s);
          if (R && !R.ex) {
            toWorld(s, R.anchor, R.bp); C = R.bp.clone();
            const st = M.bloomState(R.P.total, R.P, B, s.Rb * xs(s), su(s) * xs(s)), maxR = Math.max(B.blastRadius * su(s) * xs(s), st.ballR * 1.5);
            R.ex = { t: 0, r0: st.ballR, maxR };
            igniteBlast(s, C, Math.max(D.size * s.Rb, D.kappaFloor * Kat(C)) * xs(s), maxR, zone);
          } else igniteBlast(s, C, Math.max(D.size * s.Rb, D.kappaFloor * Kat(C)) * xs(s), B.blastRadius * su(s) * xs(s), zone);
          s.fxGone = true; look.place(s);
        } else {
          shipCentre(s, C); clearBloom(s);
          s.fxGone = true; look.place(s);                                      // the hull is replaced by the wreckage
          igniteBlast(s, C, Math.max(D.size * s.Rb, D.kappaFloor * Kat(C)) * xs(s), 0, zone);
        }
      }
      for (const id of ev.damaged) dmg.zoneRays(ships.get(id), C, D.zoneRays);
      for (const id of ev.removed) vanishShip(ships.get(id), C);
    }

    function step(dt, now) {
      clockT += dt;
      stepBlasts(dt);
      for (const w of wrecks) stepWreck(w, dt);
      stepFlyers(dt); stepBlooms(dt);
      stepDis(dt); stepPieces(dt);
      updateLens();
    }
    function resetShip(s) {
      clearBloom(s); restoreDissolve(s); restoreEdges(s);
      s.fxCond = null; s.fxCondPrev = null; s.fxHold = false; s.fxGone = false; s.fxGhost = false; s.hAlpha = 1; s.rxMid = null;
      for (const m of s.meshes) m.visible = true;
      s.hullMat.emissive.setRGB(0, 0, 0); s.thrMat.emissive.setRGB(0, 0, 0);
    }
    function reset() {
      for (const b of blasts) releaseBlast(b); blasts.length = 0;
      for (const w of wrecks) disposeWreck(w); wrecks.length = 0;
      for (const fs of flyerSets) disposeFlyerSet(fs); flyerSets.length = 0;
      disList.length = 0; if (PCS) { PCS.n = 0; PCS.mesh.count = 0; }
      for (const s of ships.values()) { resetShip(s); look.place(s); }
      blastLight.intensity = 0; rxLight.intensity = 0; updateLens(); if (lensPass) lensPass.enabled = false; lensLive = false; clockT = 0;
    }
    function forget(s) { dmg.clear(s); resetShip(s); }
    const lensActive = () => lensLive;
    const stats = () => ({ blasts: blasts.length, wrecks: wrecks.length, flyers: flyerSets.reduce((a, f) => a + f.items.length, 0), pieces: PCS ? PCS.n : 0, blooms: [...ships.values()].filter(s => s.rx && !s.rx.done).length,
      dissolving: disList.length, lenses: blasts.reduce((a, b) => a + b.lenses.filter(l => l.on).length, 0) });
    function dispose() {
      reset();
      for (const b of [...blastFree]) { for (const f of [b.core, b.glow]) { scene.remove(f); f.material.dispose(); } for (const r of b.rings) { scene.remove(r.m); r.mat.dispose(); } scene.remove(b.lines); b.geo.dispose(); b.lines.material.dispose(); }
      for (const b of ballPool) { scene.remove(b.mesh, ...b.halos); b.mat.dispose(); for (const h of b.halos) h.material.dispose(); }
      for (const r of ribAll) { look.root.remove(r.mesh); r.geo.dispose(); r.mat.dispose(); }
      for (const m of lensShells) if (m) scene.remove(m);
      if (PCS) { scene.remove(PCS.mesh); PCS.geo.dispose(); PCS.mat.dispose(); }
      scene.remove(blastLight, rxLight);
      for (const o of owned) o.dispose();
    }
    return { queued, condition, explode, reactorHit, step, reset, forget, lensActive, stats, dispose };
  }

  STS.view.createDestructionFx = createDestructionFx;
})(typeof globalThis !== 'undefined' ? globalThis : window);
