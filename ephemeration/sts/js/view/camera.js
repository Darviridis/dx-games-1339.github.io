/* Camera rig (step 8b): the reference arena's camera, on a THREE.PerspectiveCamera. Visual only.
   Views (reference "VIEWS" and camera sections):
     tactical  the camera looks at a focus point from `dist` away, `tilt` degrees above the horizon (90 = straight down) and `yaw` around.
               It can follow a ship. Drag = rotate and tilt (reference), W A S D = slide, wheel = distance.
     engage    frames the shooting pair (shooter and target); variants A to E; drag = orbit offset, wheel = zoom.
     free      free flight: drag looks around, W A S D Q E fly.
     top / angled   whole-map views: a tactical camera pulled back until the four map corners fit.
   Coordinates: three space (x, y up, z); a map point (x, y) is three (x, 0, -y). yaw 0 looks along -z (map north).
   rig = STS.view.createCameraRig(THREE, camera, env), env = { map() -> {width, height} | null, size() -> {w, h}, followPos(id) -> Vector3 | null,
   pair() -> { s: { c, r, od }, t: { c, r, od } } | null }. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};
  const DEG = Math.PI / 180;

  function createCameraRig(T, camera, env) {
    const C = STS.data.view.camera, HOVER = STS.data.view.hover, V3 = T.Vector3, UP = new V3(0, 1, 0);
    const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
    let mode = 'tactical', yaw = 0, pitch = -C.tactical.tilt * DEG, followId = null, variant = C.engageDefault, userMoved = false;
    const tac = { focus: new V3(), dist: C.tactical.dist, tilt: C.tactical.tilt * DEG };
    const eng = { pos: new V3(), look: new V3(), focus: new V3(), init: false, mul: 1, dyaw: 0, dpitch: 0, t: 0 };
    const _v = new V3(), _w = new V3();

    const fwd = () => { const cp = Math.cos(pitch); return new V3(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp); };
    function applyFov() { camera.fov = C.fov[mode]; camera.updateProjectionMatrix(); }
    function applyLook() { camera.rotation.set(pitch, yaw, 0, 'YXZ'); }
    const mapSize = () => env.map() || { width: 4000, height: 3000 };

    function clampFocus() {
      const m = mapSize(), px = m.width * C.padding, pz = m.height * C.padding;
      tac.focus.x = clamp(tac.focus.x, -px, m.width + px); tac.focus.z = clamp(tac.focus.z, -(m.height + pz), pz); tac.focus.y = HOVER;
    }
    function placeTactical() {
      if (followId) { const p = env.followPos(followId); if (p) tac.focus.copy(p); else followId = null; }
      clampFocus();
      pitch = -tac.tilt; applyLook(); camera.position.copy(tac.focus).addScaledVector(fwd(), -tac.dist);
    }

    // ---- engagement camera: frames shooter and target (reference stepEngage) ----
    function stepEngage(dt) {
      const pr = env.pair(), V = C.engage[variant] || C.engage[C.engageDefault], vf = camera.fov * DEG, hf = 2 * Math.atan(Math.tan(vf / 2) * camera.aspect);
      const focus = new V3(), axis = new V3(0, 0, 1); let d, pitchD = V.pitch, yawD = V.yaw;
      if (pr) {
        const S = pr.s.c, Tg = pr.t.c, D = Math.max(1, S.distanceTo(Tg) - pr.t.r), Obar = (pr.s.od + pr.t.od) / 2, Osm = Math.min(pr.s.od, pr.t.od);
        axis.copy(Tg).sub(S).setY(0); if (axis.lengthSq() < 1e-6) axis.set(0, 0, 1); axis.normalize();
        if (D > 80 * Osm - Obar) { focus.copy(Tg); d = Math.max(100, 9 * pr.t.od) / (2 * Math.tan(hf / 2)); pitchD = 30; yawD = 65; }   // extreme range: frame the target
        else { focus.copy(S).lerp(Tg, V.bias); d = 1.25 * (D + Obar) / (2 * Math.tan(hf / 2)) * (V.dm || 1); }
      } else {
        const m = mapSize(); focus.set(m.width / 2, HOVER, -m.height / 2); d = Math.max(m.width, m.height) * 0.6;
      }
      eng.t += dt; d *= eng.mul;
      const yawRel = (yawD + (V.sway ? 12 * Math.sin(eng.t * 1.5 * DEG * 10) : 0)) * DEG + eng.dyaw, p = clamp(pitchD * DEG + eng.dpitch, 5 * DEG, 85 * DEG);
      const h = new V3(-axis.x, 0, -axis.z).applyAxisAngle(UP, yawRel);
      const want = focus.clone().addScaledVector(h, Math.cos(p) * d).addScaledVector(UP, Math.max(Math.sin(p) * d, 0.12 * d));
      want.y = Math.max(want.y, 1);
      if (!eng.init) { eng.pos.copy(want); eng.look.copy(focus); eng.init = true; }
      const zoomOut = want.distanceTo(focus) > eng.pos.distanceTo(eng.look), tau = zoomOut ? 0.35 : 1.6, a = 1 - Math.exp(-dt / tau), a2 = 1 - Math.exp(-dt / 0.7);
      eng.pos.lerp(want, a); eng.look.lerp(focus, a2); eng.focus.copy(eng.look);
      const dir = eng.look.clone().sub(eng.pos).normalize(); yaw = Math.atan2(-dir.x, -dir.z); pitch = Math.asin(dir.y); applyLook(); camera.position.copy(eng.pos);
    }

    // ---- fitting a whole map ----
    function fits(pts) {
      camera.updateMatrixWorld(true);
      for (const q of pts) {
        const c = q.clone().applyMatrix4(camera.matrixWorldInverse); if (c.z > -0.5) return false;
        const n = c.applyMatrix4(camera.projectionMatrix); if (Math.abs(n.x) > C.fitMargin || Math.abs(n.y) > C.fitMargin) return false;
      }
      return true;
    }
    function fitMap(tiltDeg) {
      const m = mapSize(), corners = [new V3(0, 0, 0), new V3(m.width, 0, 0), new V3(m.width, 0, -m.height), new V3(0, 0, -m.height)];
      mode = 'tactical'; followId = null; applyFov();
      tac.focus.set(m.width / 2, HOVER, -m.height / 2); tac.tilt = tiltDeg * DEG; yaw = 0;
      let dist = 60; tac.dist = dist; placeTactical();
      for (let i = 0; i < 200; i++) { if (fits(corners)) break; dist *= 1.04; tac.dist = dist; placeTactical(); }
      tac.maxFit = dist;
    }

    return {
      get mode() { return mode; }, get userMoved() { return userMoved; }, get variant() { return variant; },
      get yaw() { return yaw; }, get tilt() { return tac.tilt; }, get dist() { return mode === 'tactical' ? tac.dist : camera.position.distanceTo(mode === 'engage' ? eng.focus : tac.focus); },
      get focus() { return mode === 'engage' ? eng.focus : tac.focus; },
      get following() { return followId; },
      /** 'tactical' | 'engage' | 'free' | 'top' | 'angled' */
      setView(v) {
        userMoved = false;
        if (v === 'top' || v === 'angled') { fitMap(C.presets[v].tilt); return; }
        if (v === 'engage') { mode = 'engage'; eng.init = false; eng.mul = 1; eng.dyaw = eng.dpitch = 0; followId = null; applyFov(); return; }
        if (v === 'free') {
          const wasMode = mode; mode = 'free'; applyFov();
          if (wasMode === 'free') return;                       // keep the camera where it is; the other views leave it where they put it
          const d = fwd(); yaw = Math.atan2(-d.x, -d.z); pitch = Math.asin(clamp(d.y, -1, 1)); applyLook(); followId = null; return;
        }
        // tactical: keep the focus the camera is looking at, tilt 45 degrees like the reference
        const was = mode; mode = 'tactical'; applyFov();
        if (was === 'engage') tac.focus.copy(eng.focus); else if (was === 'free') { const d = fwd(), k = d.y < -0.01 ? (HOVER - camera.position.y) / d.y : -1; if (k > 0) tac.focus.copy(camera.position).addScaledVector(d, k); }
        tac.tilt = C.tactical.tilt * DEG; tac.dist = clamp(tac.dist, C.tactical.min, C.tactical.max); placeTactical();
      },
      setVariant(k) { if (C.engage[k]) { variant = k; eng.init = false; } },
      follow(id) { followId = id || null; if (followId && mode !== 'tactical') this.setView('tactical'); if (!followId) userMoved = true; if (mode === 'tactical') placeTactical(); },
      /** Make the focus the given three-space point (tactical). */
      lookAt(x, z) { tac.focus.set(x, HOVER, z); followId = null; if (mode === 'tactical') placeTactical(); },
      /** Move the focus by map units (tactical). */
      panBy(dx, dy) { if (mode !== 'tactical') return; followId = null; tac.focus.x += dx; tac.focus.z -= dy; userMoved = true; placeTactical(); },
      /** One drag step in screen pixels: rotate and tilt (reference). */
      orbitBy(dxPx, dyPx) {
        userMoved = true;
        if (mode === 'engage') { eng.dyaw -= dxPx * C.dragSpeed; eng.dpitch = clamp(eng.dpitch + dyPx * C.dragSpeed, -0.5, 0.9); }
        else if (mode === 'tactical') { yaw -= dxPx * C.dragSpeed; tac.tilt = clamp(tac.tilt + dyPx * C.dragSpeed, 0, 90 * DEG); placeTactical(); }
        else { yaw -= dxPx * C.dragSpeed; pitch = clamp(pitch - dyPx * C.dragSpeed, -1.5, 1.5); applyLook(); }
      },
      /** Multiply the distance (mul < 1 = closer). `dolly` is the free-flight distance for the same step. */
      zoomBy(mul, dolly) {
        userMoved = true;
        if (mode === 'engage') eng.mul = clamp(eng.mul * mul, 0.25, 4);
        else if (mode === 'tactical') { tac.dist = clamp(tac.dist * mul, C.tactical.min, C.tactical.max); placeTactical(); }
        else camera.position.addScaledVector(fwd(), dolly !== undefined ? dolly : (1 - mul) * Math.max(10, camera.position.y));
      },
      resetTilt() { if (mode === 'tactical') { tac.tilt = C.tactical.tilt * DEG; yaw = 0; placeTactical(); } },
      /** Per frame: keys is a Set of KeyboardEvent.code values. Returns true while the camera is moving by itself or by keys. */
      update(dt, keys) {
        const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
        const s = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0), u = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
        const fast = keys.has('ShiftLeft') || keys.has('ShiftRight');
        if (mode === 'engage') { stepEngage(dt); if (f) { eng.mul = clamp(eng.mul * Math.exp(-f * dt * 0.9), 0.25, 4); userMoved = true; } return true; }
        if (mode === 'tactical') {
          if (f || s) {
            followId = null; userMoved = true;
            const d = tac.dist * C.slide * (fast ? 3 : 1) * dt;
            tac.focus.x += (-Math.sin(yaw) * f + Math.cos(yaw) * s) * d; tac.focus.z += (-Math.cos(yaw) * f - Math.sin(yaw) * s) * d;
          }
          placeTactical(); return !!(f || s) || !!followId;
        }
        if (f || s || u) {
          userMoved = true;
          const v = 9 * Math.max(1, Math.abs(camera.position.y) / 6) * (fast ? 4 : 1);
          camera.position.addScaledVector(fwd(), f * v * dt).addScaledVector(_v.set(Math.cos(yaw), 0, -Math.sin(yaw)), s * v * dt).addScaledVector(UP, u * v * dt);
          camera.position.y = Math.max(0.5, camera.position.y); return true;
        }
        return false;
      },
      /** The point of the ground plane the camera looks at (used for the effect scale). */
      centre() { return mode === 'engage' ? eng.focus : mode === 'tactical' ? tac.focus : (() => { const d = fwd(); const k = d.y < -0.02 ? (HOVER - camera.position.y) / d.y : 500; return _w.copy(camera.position).addScaledVector(d, k); })(); },
      /** The camera as the header shows it: position in three space, yaw and pitch in radians (see cameraPose.js for the displayed form). Valid in every view. */
      pose() { return { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw, pitch }; },
      /** Put the camera at a pose { position: { x, y, z }, yaw, pitch } (radians) in free flight (the other views would take it away again). */
      setPose(p) {
        mode = 'free'; followId = null; userMoved = true; applyFov();
        yaw = p.yaw; pitch = clamp(p.pitch, -Math.PI / 2, Math.PI / 2); camera.position.set(p.position.x, Math.max(0.5, p.position.y), p.position.z); applyLook();
      },
      refresh() { applyFov(); if (mode === 'tactical') placeTactical(); else if (mode === 'free') applyLook(); },
      init() { const m = mapSize(); tac.focus.set(m.width / 2, HOVER, -m.height / 2); applyFov(); placeTactical(); }
    };
  }

  STS.view.createCameraRig = createCameraRig;
})(typeof globalThis !== 'undefined' ? globalThis : window);
