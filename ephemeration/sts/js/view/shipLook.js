/* Ship look (step 8b): what a ship looks like in the reference arena, ported from scaling_arena_v11. Visual only.
   A ship is a group of hull cuboids (lit standard material tinted towards the team colour, thin edge lines), a thruster box with an engine plate and
   glow, a ring beacon and a name label that keep their screen size, an engine trail (camera-facing ribbon), and the highlight sweep: a light line that
   runs from head to tail over every hull every few seconds (it is drawn again, see-through, over the hull, and gets a pixel floor so small craft show it).
   Ship frame: +Z nose, +Y up, origin at the lowest point of the hull; the group sits at (x, hover, -y) and turns about Y.
   const look = STS.view.createShipLook({ T, scene, camera, viewHeight() -> px, teamColor(i) -> css colour });
   look.make(d) -> s   look.place(s)   look.edgeMat (the shared edge material)   look.remove(s)   look.step(dt, ships)   look.setLabels(bool)   look.dispose()
   look.makeRibbon(cap) / ribVert / ribFinish and look.LOGD (the logarithmic-depth shader chunks) are shared with the combat effects (effects.js, step 11).
   d = { id, hull, team, x, y, heading, speed?, maxSpeed?, label?, state?, shield? } (see battlefield.js; shield = { up, frac } is read by effects.js).
   d.state ('intact' | 'damaged' | 'disabled' | 'bloom' | 'destroyed', default intact) is the plain step 9 marking of a craft's condition: hull colour,
   beacon and label colour, engine glow off when the engines are off. d.engines (default true) says whether they are: a craft in a Reactor Bloom keeps
   moving, so its engines follow the flag. Damaged and Disabled look alike for now. Step 12 (effects.js) sets s.fxCond (the condition it has played: overrides d.state except for a jump), s.fxHold, s.fxGone. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};

  const LOGD_V1 = '#include <common>\n#include <logdepthbuf_pars_vertex>\n', LOGD_V2 = '#include <logdepthbuf_vertex>\n';
  const LOGD_F1 = '#include <common>\n#include <logdepthbuf_pars_fragment>\n', LOGD_F2 = '#include <logdepthbuf_fragment>\n';

  function createShipLook(ctx) {
    const T = ctx.T, scene = ctx.scene, camera = ctx.camera, V3 = T.Vector3;
    const VIEW = STS.data.view, HL = VIEW.highlight, TRAIL = VIEW.trail, HOVER = VIEW.hover;
    const sstep = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
    const root3 = new T.Group(); scene.add(root3);
    let labelsOn = true, hlClock = 0, fxTime = 0;

    // ---- shared resources ----
    const radial = stops => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      for (const [o, a] of stops) r.addColorStop(o, 'rgba(255,255,255,' + a + ')'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c); };
    const soft = radial([[0, 1], [0.4, 0.45], [1, 0]]);
    const ringTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.arc(32, 32, 24, 0, Math.PI * 2); g.stroke(); return new T.CanvasTexture(c); })();
    const unitBox = new T.BoxGeometry(1, 1, 1), unitEdges = new T.EdgesGeometry(unitBox), planeGeo = new T.PlaneGeometry(1, 1);
    const edgeMat = new T.LineBasicMaterial({ color: 0xa6bbd6, transparent: true, opacity: 0.45 });
    const engineColor = new T.Color(TRAIL.engineColor);

    function textSprite(w, h, color, size) {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const t = new T.CanvasTexture(c), m = new T.SpriteMaterial({ map: t, transparent: true, depthTest: false, sizeAttenuation: false, fog: false });
      const sp = new T.Sprite(m); sp.renderOrder = 10; sp.userData = { c, t, w, h, color, size };
      return sp;
    }
    function setText(sp, text) {
      const { c, t, w, h, color, size } = sp.userData, g = c.getContext('2d');
      g.clearRect(0, 0, w, h); g.font = '600 ' + size + 'px system-ui, sans-serif'; g.textBaseline = 'middle'; g.fillStyle = color; g.fillText(text, 4, h / 2); t.needsUpdate = true;
    }

    // ---- highlight shader (reference patchHighlight / makeXrayMat): a plane across the ship's local z axis, so it follows the silhouette by itself ----
    function patchHighlight(mat, u) {
      mat.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, u);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uHlInv; varying vec3 vHlPos;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHlPos = (uHlInv * modelMatrix * vec4(transformed, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uHlStr, uHlC, uHlW, uHlT, uHlRim; uniform vec3 uHlCol; varying vec3 vHlPos;')
          .replace('#include <aomap_fragment>', `#include <aomap_fragment>
float hlK = 0.0;
if (uHlStr > 0.0) {
  float dz = vHlPos.z - uHlC;
  float core = exp(-pow(max(dz, 0.0) / uHlW, 2.0) * 1.5);
  float tail = dz < 0.0 ? 0.45 * exp(-(-dz) / uHlT * 3.0) : 0.0;
  float line = (dz >= 0.0 ? core : max(exp(-pow(dz / uHlW, 2.0) * 1.5), tail));
  hlK = line;
  float rim = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.0);
  reflectedLight.indirectDiffuse += uHlCol * uHlStr * line * (0.55 + uHlRim * rim * 1.6);
}`);
      };
    }
    const hlUniforms = () => ({ uHlInv: { value: new T.Matrix4() }, uHlStr: { value: 0 }, uHlC: { value: 0 }, uHlW: { value: 1 }, uHlT: { value: 1 }, uHlRim: { value: 1 }, uHlCol: { value: new T.Color() } });
    function makeXrayMat(u) {
      return new T.ShaderMaterial({
        uniforms: Object.assign({ uXFill: { value: 0 }, uXLine: { value: 1 }, uXEnv: { value: 0 } }, u), transparent: true, blending: T.AdditiveBlending, depthTest: false, depthWrite: false,
        vertexShader: `uniform mat4 uHlInv; varying vec3 vHlPos; varying vec3 vXN; varying vec3 vXV;
void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vHlPos = (uHlInv * wp).xyz; vec4 mv = viewMatrix * wp; vXN = normalize(normalMatrix * normal); vXV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uXFill, uXLine, uXEnv, uHlStr, uHlC, uHlW, uHlT, uHlRim; uniform vec3 uHlCol; varying vec3 vHlPos; varying vec3 vXN; varying vec3 vXV;
void main() {
  float dz = vHlPos.z - uHlC;
  float core = exp(-pow(max(dz, 0.0) / uHlW, 2.0) * 1.5);
  float tail = dz < 0.0 ? 0.45 * exp(-(-dz) / uHlT * 3.0) : 0.0;
  float line = dz >= 0.0 ? core : max(exp(-pow(dz / uHlW, 2.0) * 1.5), tail);
  float rim = pow(1.0 - clamp(dot(normalize(vXN), normalize(vXV)), 0.0, 1.0), 2.0);
  float k = uXEnv * uXFill * (0.45 + uHlRim * rim * 1.2) + uHlStr * uXLine * line * (0.55 + uHlRim * rim * 1.6);
  gl_FragColor = vec4(uHlCol * k, 1.0);
}` });
    }

    // ---- ribbons (reference makeRibbon / ribVert): camera-facing strips, used for the engine trails ----
    function makeRibbon(cap) {
      const pos = new Float32Array(cap * 6), col = new Float32Array(cap * 6), alp = new Float32Array(cap * 2), acr = new Float32Array(cap * 2);
      for (let i = 0; i < cap; i++) { acr[2 * i] = 0; acr[2 * i + 1] = 1; }
      const idx = new Uint16Array((cap - 1) * 6);
      for (let i = 0; i < cap - 1; i++) idx.set([2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2], i * 6);
      const geo = new T.BufferGeometry();
      const attrs = { position: new T.BufferAttribute(pos, 3), aColor: new T.BufferAttribute(col, 3), aAlpha: new T.BufferAttribute(alp, 1) };
      for (const k in attrs) { attrs[k].setUsage(T.DynamicDrawUsage); geo.setAttribute(k, attrs[k]); }
      geo.setAttribute('aAcross', new T.BufferAttribute(acr, 1)); geo.setIndex(new T.BufferAttribute(idx, 1)); geo.setDrawRange(0, 0);
      const mat = new T.ShaderMaterial({
        transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, extensions: { fragDepth: true },
        vertexShader: LOGD_V1 + `attribute vec3 aColor; attribute float aAlpha; attribute float aAcross; varying vec3 vC; varying float vA; varying float vX;
void main() { vC = aColor; vA = aAlpha; vX = aAcross; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
` + LOGD_V2 + '}',
        fragmentShader: LOGD_F1 + `varying vec3 vC; varying float vA; varying float vX;
void main() {
` + LOGD_F2 + 'float f = 1.0 - abs(vX * 2.0 - 1.0); f = f * f * (3.0 - 2.0 * f); gl_FragColor = vec4(vC, f * vA); }'
      });
      const mesh = new T.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 2; root3.add(mesh);
      return { mesh, geo, mat, attrs, pos, col, alp, cap };
    }
    const _ta = new V3(), _tb = new V3(), _tc = new V3();
    function ribVert(r, i, p, prev, next, w, c, a) {            // writes vertex pair i: centre p, tangent hint, half width w, colour c, alpha a
      _ta.copy(next).sub(prev); if (_ta.lengthSq() < 1e-10) _ta.set(0, 0, 1);
      _tb.crossVectors(_ta, _tc.copy(camera.position).sub(p)); if (_tb.lengthSq() < 1e-12) _tb.set(1, 0, 0);
      _tb.normalize().multiplyScalar(w);
      for (let j = 0; j < 2; j++) {
        const q = 2 * i + j, sg = j ? 1 : -1;
        r.pos[q * 3] = p.x + sg * _tb.x; r.pos[q * 3 + 1] = p.y + sg * _tb.y; r.pos[q * 3 + 2] = p.z + sg * _tb.z;
        r.col[q * 3] = c.r; r.col[q * 3 + 1] = c.g; r.col[q * 3 + 2] = c.b; r.alp[q] = a;
      }
    }
    function ribFinish(r, n) { for (const q in r.attrs) r.attrs[q].needsUpdate = true; r.geo.setDrawRange(0, Math.max(0, (n - 1) * 6)); }

    const toWorld = (s, vL) => vL.clone().applyQuaternion(s.group.quaternion).add(s.group.position);

    // ---- one ship ----
    function make(d) {
      const spec = STS.shipModel.shipSpec(d.hull), col = ctx.teamColor(d.team || 0);
      const s = { d, spec, col, boxes: spec.boxes, thr: spec.thr, cy: spec.cy, Rb: spec.radius, OD: spec.diameter, group: new T.Group(), meshes: [], xray: [], ready: false };
      const tint = new T.Color(0x70829c).lerp(new T.Color(col), 0.22); s.tint = tint; s.stateShown = null;
      s.hullMat = new T.MeshStandardMaterial({ color: tint, roughness: 0.55, metalness: 0.3 });
      s.hlU = hlUniforms(); patchHighlight(s.hullMat, s.hlU);
      s.hlZ0 = -1e9; s.hlZ1 = 1e9;
      for (const b of s.boxes.concat([s.thr])) { s.hlZ0 = Math.max(s.hlZ0, b.c.z + b.h.z); s.hlZ1 = Math.min(s.hlZ1, b.c.z - b.h.z); }   // head (+z) and tail (-z)
      for (const b of s.boxes) {
        const m = new T.Mesh(unitBox, s.hullMat); m.scale.set(b.h.x * 2, b.h.y * 2, b.h.z * 2); m.position.set(b.c.x, b.c.y, b.c.z);
        m.add(new T.LineSegments(unitEdges, edgeMat)); m.userData.ship = s; s.group.add(m); s.meshes.push(m);
      }
      const t = s.thr, rearZ = t.c.z - t.h.z;
      s.engLocal = new V3(t.c.x, t.c.y, rearZ);
      s.plateMat = new T.MeshBasicMaterial({ color: 0xcff1ff, side: T.DoubleSide });
      s.plate = new T.Mesh(planeGeo, s.plateMat); s.plate.scale.set(t.h.x * 2 * 0.8, t.h.y * 2 * 0.8, 1); s.plate.position.set(t.c.x, t.c.y, rearZ - 0.01 * spec.diameter / 6); s.group.add(s.plate);
      s.thrMat = new T.MeshStandardMaterial({ color: 0x3e4756, roughness: 0.5, metalness: 0.4 }); patchHighlight(s.thrMat, s.hlU);
      const tbox = new T.Mesh(unitBox, s.thrMat); tbox.scale.set(t.h.x * 2, t.h.y * 2, t.h.z * 2); tbox.position.set(t.c.x, t.c.y, t.c.z); s.group.add(tbox);
      s.xrayMat = makeXrayMat(s.hlU);
      for (const m of s.meshes.concat([tbox])) { const x = new T.Mesh(unitBox, s.xrayMat); x.position.copy(m.position); x.scale.copy(m.scale); x.visible = false; x.renderOrder = 5; x.raycast = () => {}; s.group.add(x); s.xray.push(x); }
      s.engW = Math.max(t.h.x, t.h.y) * 2;
      s.glow = new T.Sprite(new T.SpriteMaterial({ map: soft, color: 0x9fe6ff, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0.85 }));
      s.glow.scale.setScalar(s.engW * 2.6); s.glow.position.set(t.c.x, t.c.y, rearZ - s.engW * 0.25); s.group.add(s.glow);
      s.beacon = new T.Sprite(new T.SpriteMaterial({ map: ringTex, color: col, transparent: true, depthTest: false, sizeAttenuation: false, fog: false }));
      s.beacon.scale.set(VIEW.beacon, VIEW.beacon, 1); s.beacon.renderOrder = 9; s.beacon.position.set(0, s.cy, 0); s.group.add(s.beacon);
      s.label = textSprite(360, 48, col, 24); s.label.scale.set(VIEW.labelScale[0], VIEW.labelScale[1], 1); s.label.center.set(-0.09, 0.5); s.label.position.set(0, s.cy, 0); s.group.add(s.label);
      s.label.visible = labelsOn && !!d.label; if (d.label) setText(s.label, d.label);
      root3.add(s.group);
      s.ribbon = { rb: makeRibbon(400), S: [], t: 0, last: 0, emitting: false, head: new V3() };
      s.hlGlow = new T.Sprite(new T.SpriteMaterial({ map: soft, color: 0xffffff, transparent: true, blending: T.AdditiveBlending, depthWrite: false, depthTest: false, opacity: 0, fog: false }));
      s.hlGlow.visible = false; s.hlGlow.renderOrder = 12; root3.add(s.hlGlow);
      place(s);
      return s;
    }
    // ---- condition marking (step 9, plain on purpose) ----
    const STATE_LOOK = {
      intact:    { hull: null,     emissive: 0x000000, ring: null,      text: null,      engine: true },
      damaged:   { dead: true, hull: 0x454a53, emissive: 0x000000, ring: '#8d939e', text: '#8d939e', engine: false },
      disabled:  { dead: true, hull: 0x3d424a, emissive: 0x000000, ring: '#7c828d', text: '#7c828d', engine: false },
      bloom:     { hull: null,     emissive: 0x000000, ring: '#ff8a3d', text: '#ff8a3d', engine: null },     // engine: follows d.engines; glow, rays and ball are real effects (step 12)
      destroyed: { dead: true, hull: 0x1b1d21, emissive: 0x000000, ring: '#7a3535', text: '#9a4a4a', engine: false },
      jump:      { hull: null,     emissive: 0x1a1040, ring: '#b48cff', text: '#b48cff', engine: null }      // step 10: preparing or flying a jump (an intact craft); plain marking until the real effect
    };
    function applyState(s) {
      const shownState = s.d.state === 'jump' ? 'jump' : (s.fxCond || s.d.state), st = STATE_LOOK[shownState] ? shownState : 'intact', L = STATE_LOOK[st], engine = L.engine === null ? s.d.engines !== false : L.engine, shown = st + (engine ? '' : '-noengine');
      if (s.stateShown === shown) return;
      s.stateShown = shown;
      s.hullMat.color.copy(L.hull === null ? s.tint : _tmp.set(L.hull)); if (!s.rx) s.hullMat.emissive.set(L.emissive);
      s.thrMat.color.set(L.dead ? 0x23262b : 0x3e4756);
      s.beacon.material.color.set(L.ring || s.col); s.label.userData.color = L.text || s.col;
      s.glow.visible = engine; s.plate.visible = engine;
      if (s.d.label) setText(s.label, s.d.label);
    }
    const _tmp = new T.Color();
    function place(s) {
      const d = s.d;
      applyState(s);
      s.group.visible = !s.fxGone && (!d.removed || !!s.fxHold); s.ribbon.rb.mesh.visible = s.group.visible && !s.fxGhost;   // fxGhost: a craft the reactor has consumed, only its dissolving hull is left      // removed by a Reactor Bloom (8.10.9): drawn until its dissolve is done (fxHold); a blast replaces an exploded hull (fxGone)
      s.group.position.set(d.x, HOVER, -d.y); s.group.rotation.y = d.heading + Math.PI / 2;         // the model's nose is +z
      s.group.updateMatrixWorld(true);
    }
    function relabel(s) { s.label.visible = labelsOn && !!s.d.label && !s.fxGhost; if (s.d.label) setText(s.label, s.d.label); }
    function remove(s) {
      root3.remove(s.group, s.hlGlow, s.ribbon.rb.mesh);
      s.ribbon.rb.geo.dispose(); s.ribbon.rb.mat.dispose();
      for (const m of [s.hullMat, s.thrMat, s.xrayMat, s.plateMat, s.glow.material, s.beacon.material, s.hlGlow.material]) m.dispose();
      s.label.material.map.dispose(); s.label.material.dispose();
    }

    // ---- per frame: highlight sweep, trails, engine glow ----
    function stepHighlight(dt, ships) {
      if (!ctx.reducedMotion || !ctx.reducedMotion()) hlClock += dt;
      const cyc = Math.max(HL.interval, HL.dur), p = (hlClock % cyc) / HL.dur, active = HL.on && p < 1 && !(ctx.reducedMotion && ctx.reducedMotion());
      const pxK = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, ctx.viewHeight());
      for (const s of ships) {
        const u = s.hlU;
        if (!active || s.d.removed || s.fxGone || !s.group.visible) { u.uHlStr.value = 0; s.hlGlow.visible = false; for (const x of s.xray) x.visible = false; continue; }
        const px = pxK * camera.position.distanceTo(s.group.position);                         // a small craft is a few pixels wide: floors in screen pixels
        const L = s.hlZ0 - s.hlZ1, w = Math.max(HL.width * L, HL.minPx * px, 0.01), tr = Math.max(HL.trail * L, HL.minPx * px * 2, 0.01), tot = L + w * 3 + tr, c = s.hlZ0 + w * 3 - p * tot;
        s.group.updateMatrixWorld(true); u.uHlInv.value.copy(s.group.matrixWorld).invert();
        u.uHlC.value = c; u.uHlW.value = w; u.uHlT.value = tr; u.uHlRim.value = HL.rim; u.uHlCol.value.set(HL.color); u.uHlStr.value = HL.strength;
        const xu = s.xrayMat.uniforms, vis = HL.xray > 0 || HL.xrayLine > 0; xu.uXFill.value = HL.xray; xu.uXLine.value = HL.xrayLine; xu.uXEnv.value = sstep(0, 0.1, p) * (1 - sstep(0.9, 1, p));
        for (const x of s.xray) x.visible = vis;
        // a soft additive glow riding the line, as wide as the craft's cross-section there (never smaller than bloomMinPx)
        const zc = Math.min(s.hlZ0, Math.max(s.hlZ1, c)), out = Math.max(c - s.hlZ0, s.hlZ1 - c, 0), env = Math.max(0, 1 - out / (w * 2));
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
        for (const b of s.boxes.concat([s.thr])) if (zc >= b.c.z - b.h.z - w && zc <= b.c.z + b.h.z + w) { x0 = Math.min(x0, b.c.x - b.h.x); x1 = Math.max(x1, b.c.x + b.h.x); y0 = Math.min(y0, b.c.y - b.h.y); y1 = Math.max(y1, b.c.y + b.h.y); }
        if (x0 > x1) { x0 = x1 = 0; y0 = y1 = s.cy; }
        const g = s.hlGlow, ext = Math.max(x1 - x0, y1 - y0, 0.01), size = Math.max(ext * HL.bloomSize, HL.bloomMinPx * px);
        g.position.copy(toWorld(s, new V3((x0 + x1) / 2, (y0 + y1) / 2, zc))); g.scale.setScalar(size);
        g.material.color.set(HL.color).multiplyScalar(Math.max(1, HL.bloom)); g.material.opacity = Math.min(1, HL.bloom) * env; g.visible = HL.bloom > 0 && env > 0.001;
      }
    }
    const _col = new T.Color();
    function stepTrails(dt, ships) {
      const pxK = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, ctx.viewHeight());
      for (const s of ships) {
        const Tr = s.ribbon, r = Tr.rb, S = Tr.S; Tr.t += dt;
        const v = s.d.speed || 0, maxV = s.d.maxSpeed || Math.max(v, 1), emit = TRAIL.on && v > 0.01;
        const head = s.engLocal.clone().applyQuaternion(s.group.quaternion).add(s.group.position);
        const power = Math.min(1, v / Math.max(0.2, 0.3 * maxV));
        if (emit && !Tr.emitting) { S.push({ p: head.clone(), t: Tr.t, a: 0 }); Tr.last = Tr.t; }
        else if (!emit && Tr.emitting) S.push({ p: Tr.head.clone(), t: Tr.t, a: 0 });
        else if (emit && Tr.t - Tr.last >= Math.max(0.02, TRAIL.life / 396)) { S.push({ p: head.clone(), t: Tr.t, a: power }); Tr.last = Tr.t; }
        Tr.emitting = emit; Tr.head.copy(head);
        while (S.length && (Tr.t - S[0].t > TRAIL.life || S.length > 396)) S.shift();
        const n = S.length + (emit ? 1 : 0);
        if (!TRAIL.on || n < 2) { r.geo.setDrawRange(0, 0); continue; }
        _col.set(TRAIL.color === 'ship' ? s.col : engineColor).multiplyScalar(TRAIL.bright);
        const half = 0.4 * s.engW * 1.6 * TRAIL.width;
        for (let i = 0; i < n; i++) {
          const sm = i < S.length ? S[i] : null, p = sm ? sm.p : head, k = sm ? Math.min(1, (Tr.t - sm.t) / TRAIL.life) : 0;
          const prev = i > 0 ? S[i - 1].p : p, next = i + 1 < S.length ? S[i + 1].p : emit ? head : p;
          const w = Math.max(half * (1 + (TRAIL.tail - 1) * k), 0.5 * TRAIL.minPx * pxK * camera.position.distanceTo(p));
          ribVert(r, i, p, prev, next, w, _col, 0.8 * (sm ? sm.a : power) * Math.pow(1 - k, TRAIL.fade));
        }
        ribFinish(r, n);
      }
      for (const s of ships) s.glow.material.opacity = 0.85 * (0.85 + 0.15 * Math.sin(fxTime * 20 + s.d.id.length * 1.7 + s.d.x));
    }
    /** dt = visual seconds since the last call (simulated seconds in a battle, so a paused battle freezes the trails). */
    function step(dt, ships) { fxTime += dt; stepHighlight(dt, ships); stepTrails(dt, ships); }

    function dispose() {
      for (const o of [soft, ringTex, unitBox, unitEdges, planeGeo, edgeMat]) o.dispose();
      scene.remove(root3);
    }

    return { make, place, relabel, remove, step, dispose, edgeMat, textSprite, setText, soft, ringTex, setLabels(on) { labelsOn = !!on; }, root: root3, makeRibbon, ribVert, ribFinish, LOGD: { V1: LOGD_V1, V2: LOGD_V2, F1: LOGD_F1, F2: LOGD_F2 } };
  }

  STS.view.createShipLook = createShipLook;
})(typeof globalThis !== 'undefined' ? globalThis : window);
