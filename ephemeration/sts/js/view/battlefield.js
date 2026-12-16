/* Battlefield renderer (step 5, replaced in step 8b by the reference arena's scene): black scene on a perspective camera (camera.js), a floor with a border and
   three fading grids, deployment zones, asteroid and gas areas, and ships drawn the reference way (shipLook.js: cuboid hulls, ring beacons, labels, engine
   trails, highlight sweep). Visual only: nothing here decides gameplay. Needs three.js r128 (global THREE); post-processing (bloom, later the lens pass)
   is used only when the examples scripts are loaded. Coordinates are map units (see js/data/maps.js); map (x, y) becomes three (x, 0, -y).

   const bf = STS.view.createBattlefield(containerEl, { onViewChange(stats), onSelect(ship|null), onContextLost(), onFrame(), getPair() });
   bf.removeRocks(x, y, radius) / restoreRocks()   rocks destroyed by a Reactor Bloom (also: updateShip(id, { removed }) hides a removed craft)
   bf.setMap(map)                          draws a map and fits the view (whole map from above, or angled when options.tilt is on)
   bf.setShips([{ id, hull, team, x, y, heading, speed?, maxSpeed?, label?, state?, engines?, shield? }])   adds, updates and removes ships by id; shield = { up, frac } (sphere shown, integrity share) or null for a craft without one
   bf.updateShip(id, { x, y, heading, speed, state?, label?, shield? })   state ('intact' | 'damaged' | 'disabled' | 'bloom' | 'destroyed' | 'jump') marks the condition, engines (false) switches the engine glow off; label is redrawn only when given
   bf.setOptions({ showGrid, showAreas, showZones, showLabels, tilt, bloom, live })
   bf.cameraPose() -> { x, y, h, heading, pitch, mode, dist, fov, focus }   bf.setCameraPose({ x, y, h, heading, pitch }) -> bool   (header readout and start pose)
   bf.setView('tactical' | 'engage' | 'free' | 'top' | 'angled')   bf.view   bf.follow(id | null)   bf.setVariant('A'..'E')
   bf.setFxTime(seconds | null)            the clock of trails and the highlight sweep: simulated time in a battle (pauses with it); null = real time
   bf.setActiveZone(playerIndex | null)
   bf.setPlacement({ canGrab(id), onDrag(id, {x,y}) -> {x,y}|null, onDrop(id), onNudge(id, dx, dy, big) } | null)
                                           placement mode: dragging a grabbable ship moves it, dragging empty space pans, arrow keys nudge the selected ship
   bf.getShip(id)   bf.zoomBy(factor) (factor < 1 zooms in)   bf.fit()   bf.panBy(dx, dy)   bf.select(id)   bf.stats()   bf.dispose()
   bf.kappa(at?, particle?)               the effect scale at a map point {x, y} (view centre when omitted): by that point's own distance to the camera (step 11)
   bf.fx                                  the combat effects (js/view/effects.js): fx.event(simulation event), fx.reset(), fx.stats(); driven by setFxTime
   getPair() -> { shooter: id, target: id } | null     which two ships the engagement camera frames
   Step 16: onContextLost() / onContextRestored() (the browser took the graphics away and gave them back: drawing and the battle wait meanwhile), onFatal(error) (the frame
   loop failed five frames in a row and stopped), onQuality({ level, name, mode, auto }) (the governor lowered the quality); bf.setQuality('auto' | level) and bf.quality()
   bf.three = { scene, camera, renderer, composer, bloomPass }  for the effects of later steps */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};
  const DEG = Math.PI / 180;

  STS.view.webglAvailable = () => {
    try { const c = document.createElement('canvas'); return !!(root.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl'))); }
    catch (e) { return false; }
  };

  const LENS_MAX = 40;
  /** The distortion pass of the reference arena (lens spheres bend the picture towards their centre); null when ShaderPass is missing. */
  function makeLensPass(T) {
    try {
      const pass = new T.ShaderPass({
        uniforms: { tDiffuse: { value: null }, uC: { value: Array.from({ length: LENS_MAX }, () => new T.Vector2(0.5, 0.5)) }, uR: { value: new Array(LENS_MAX).fill(0) }, uK: { value: new Array(LENS_MAX).fill(0) }, uAspect: { value: 1 }, uCount: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `
uniform sampler2D tDiffuse; uniform vec2 uC[${LENS_MAX}]; uniform float uR[${LENS_MAX}]; uniform float uK[${LENS_MAX}]; uniform float uAspect; uniform float uCount; varying vec2 vUv;
void main() {
  vec2 off = vec2(0.0);
  for (int i = 0; i < ${LENS_MAX}; i++) {
    if (float(i) >= uCount) break;
    if (uK[i] <= 0.0) continue;
    vec2 p = (vUv - uC[i]) * vec2(uAspect, 1.0);
    float d = length(p) / max(uR[i], 1e-4);
    if (d >= 1.0) continue;
    float z = sqrt(1.0 - d * d);
    vec2 dir = p / max(length(p), 1e-5);
    float prof = d * d * (1.0 - 0.55 * z);
    off += -dir * uK[i] * uR[i] * 0.5 * prof / vec2(uAspect, 1.0);
  }
  gl_FragColor = texture2D(tDiffuse, vUv + off);
}` });
      pass.enabled = false; return pass;
    } catch (e) { return null; }
  }

  function createBattlefield(container, opts) {
    const T = root.THREE;
    if (!T) throw new Error('three.js is not loaded');
    opts = opts || {};
    const DATA = STS.data, VIEW = DATA.view, C = VIEW.camera, HOVER = VIEW.hover, V3 = T.Vector3;
    const teamColor = i => DATA.teamColors[i % DATA.teamColors.length];
    const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
    const reducedMotion = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);

    // ---------------------------------------------------------------- renderer, scene, camera
    const renderer = new T.WebGLRenderer({ antialias: (root.devicePixelRatio || 1) < 2, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    renderer.setClearColor(0x000000, 1);
    renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, C.pixelRatioMax));
    const canvas = renderer.domElement;
    canvas.className = 'bf-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', 'Battlefield view');
    container.append(canvas);

    const scene = new T.Scene();
    scene.background = new T.Color(0x000000);
    const camera = new T.PerspectiveCamera(C.fov.tactical, 1, C.near, C.far);
    scene.add(new T.AmbientLight(VIEW.light.ambient[0], VIEW.light.ambient[1]));
    const sun = new T.DirectionalLight(VIEW.light.sun[0], VIEW.light.sun[1]); sun.position.set(...VIEW.light.sunAt); scene.add(sun);

    // post-processing is optional: the examples scripts may be blocked or missing
    let composer = null, bloomPass = null, lensPass = null;
    try {
      if (T.EffectComposer && T.RenderPass && T.UnrealBloomPass) {
        composer = new T.EffectComposer(renderer); composer.setPixelRatio(renderer.getPixelRatio()); composer.addPass(new T.RenderPass(scene, camera));
        if (T.ShaderPass) lensPass = makeLensPass(T);                    // screen-space lens for the blasts' distortion spheres (step 12): enabled only while one lives
        if (lensPass) composer.addPass(lensPass);
        bloomPass = new T.UnrealBloomPass(new T.Vector2(1, 1), 0.9, 0.6, 0.7); composer.addPass(bloomPass);
      }
    } catch (e) { composer = null; bloomPass = null; lensPass = null; if (root.console) console.warn('Post-processing unavailable:', e); }

    // ---------------------------------------------------------------- quality (step 16): the governor lowers the drawing resolution and the particle budget when frames are slow
    const gov = STS.view.createGovernor();
    let lensAllowed = true;
    function applyQuality() {
      const q = gov.settings();
      renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, C.pixelRatioMax, q.pixelRatio));     // three resizes the canvas itself
      if (composer) composer.setPixelRatio(renderer.getPixelRatio());
      lensAllowed = q.lens;
      if (fxRef) fxRef.setQuality(q.fx);
    }
    let fxRef = null;                                              // set once the effects exist (a few lines below)

    // ---------------------------------------------------------------- view state
    let W = 1, H = 1, map = null, alive = true, raf = 0, viewChanged = true, autoFit = true, fxTime = null, lastFx = 0, lastNow = 0;
    const options = { showGrid: true, showAreas: false, showZones: true, showLabels: true, tilt: false, bloom: false, live: true };
    const keys = new Set();
    const ships = new Map();                                       // id -> ship of shipLook
    let selectedId = null;
    const changed = () => { viewChanged = true; };
    const invalidate = () => {};                                   // kept for callers: the scene is drawn every frame

    const look = STS.view.createShipLook({ T, scene, camera, viewHeight: () => H, teamColor, reducedMotion });
    const fx = fxRef = STS.view.createEffects({ T, scene, camera, look, ships, reducedMotion, lensPass });   // combat effects (step 11): projectiles, shields, hit fx; created before any ship so the flash lights exist from the start
    const envGroup = new T.Group(); scene.add(envGroup);          // flash and dust sprites of the environment looks (step 13); not part of the map layers, so a map rebuild keeps them
    const env = STS.view.createEnvironmentFx({ T, group: envGroup, soft: look.soft, hover: HOVER, impact: (...a) => fx.rockImpact(...a) });
    const fxApi = Object.assign({}, fx, { event(ev) { fx.event(ev); env.event(ev); }, reset() { fx.reset(); env.reset(); } });   // the combat effects plus the environment looks, one entry point
    const rig = STS.view.createCameraRig(T, camera, {
      map: () => map, size: () => ({ w: W, h: H }),
      followPos: id => { const s = ships.get(id); return s ? s.group.position.clone().setY(HOVER) : null; },
      pair() {
        const pr = opts.getPair && opts.getPair(); if (!pr) return null;
        const a = ships.get(pr.shooter), b = ships.get(pr.target); if (!a || !b) return null;
        const pack = s => ({ c: s.group.position.clone().setY(HOVER + s.cy), r: s.Rb, od: s.OD });
        return { s: pack(a), t: pack(b) };
      }
    });

    const ray = new T.Raycaster(), ndc = new T.Vector2(), plane = new T.Plane(new V3(0, 1, 0), -HOVER), hit = new V3();
    /** The map point under a screen pixel (relative to the canvas) at the height ships float at, or null. */
    function groundAt(px, py) {
      ndc.set(px / W * 2 - 1, -(py / H) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      return ray.ray.intersectPlane(plane, hit) ? { x: hit.x, y: -hit.z } : null;
    }

    function resize() {
      const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
      if (w === W && h === H) return;
      W = w; H = h;
      renderer.setSize(W, H, false); if (composer) composer.setSize(W, H);
      camera.aspect = W / H; camera.updateProjectionMatrix();
      if (autoFit && map && rig.mode === 'tactical') fit(); else rig.refresh();
      changed();
    }

    function fit() { if (!map) return; rig.setView(options.tilt ? 'angled' : 'top'); autoFit = true; changed(); }
    function userView() { autoFit = false; changed(); }

    // ---------------------------------------------------------------- shared visual resources
    const owned = [];                                              // geometries, materials, textures to free at the end
    const own = o => { owned.push(o); return o; };
    function freeGroup(g) {
      g.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) for (const m of (Array.isArray(o.material) ? o.material : [o.material])) if (m.map !== look.soft) m.dispose();
        if (o.isInstancedMesh) o.dispose();
      });
      g.clear();
    }

    // ---------------------------------------------------------------- map layers
    const mapRoot = new T.Group(); scene.add(mapRoot);
    let zoneParts = {};                                           // player index -> { fill, outline }
    const layers = { floor: new T.Group(), grid: new T.Group(), zones: new T.Group(), outlines: new T.Group(), env: new T.Group(), frame: new T.Group(), labels: new T.Group() };
    for (const g of Object.values(layers)) mapRoot.add(g);
    let grids = [], axisLabels = [], rockSets = [], gasLists = [];                // rockSets: { mesh, saved matrices, rocks [{ x, y, size }] } per instanced mesh

    const lineMat = (color, opacity) => new T.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
    const loop = (pts, mat) => new T.LineLoop(new T.BufferGeometry().setFromPoints(pts.map(p => new V3(p[0], p[2] || 0, -p[1]))), mat);

    function buildMap(m) {
      for (const g of Object.values(layers)) freeGroup(g);
      zoneParts = {}; grids = []; axisLabels = []; rockSets = []; gasLists = [];
      const Wd = m.width, Ht = m.height, R = STS.mapdef.rng;

      // floor and border (reference)
      const floor = new T.Mesh(new T.PlaneGeometry(Wd, Ht), new T.MeshBasicMaterial({ color: VIEW.floor, depthWrite: false }));
      floor.renderOrder = -1; floor.rotation.x = -Math.PI / 2; floor.position.set(Wd / 2, -0.05, -Ht / 2); layers.floor.add(floor);
      layers.frame.add(loop([[0, 0, 0.02], [Wd, 0, 0.02], [Wd, Ht, 0.02], [0, Ht, 0.02]], new T.LineBasicMaterial({ color: VIEW.border, transparent: true })));

      // grids at three scales that fade out with the camera height (reference)
      for (const gd of VIEW.grids) {
        const p = [];
        for (let x = 0; x <= Wd; x += gd.step) p.push(x, 0, 0, x, 0, -Ht);
        for (let y = 0; y <= Ht; y += gd.step) p.push(0, 0, -y, Wd, 0, -y);
        const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
        const l = new T.LineSegments(geo, new T.LineBasicMaterial({ color: gd.color, transparent: true, opacity: gd.opacity, depthWrite: false }));
        l.userData = { base: gd.opacity, fade: gd.fade }; layers.grid.add(l); grids.push(l);
      }
      // axis labels every 1000 units
      const step = VIEW.axisLabels;
      for (let x = 0; x <= Wd; x += step) { const s = look.textSprite(128, 32, '#9fb3d6', 20); look.setText(s, String(x)); s.scale.set(0.1, 0.025, 1); s.center.set(0, 1); s.position.set(x, 0, 0); layers.labels.add(s); axisLabels.push(s); }
      for (let y = step; y <= Ht; y += step) { const s = look.textSprite(128, 32, '#9fb3d6', 20); look.setText(s, String(y)); s.scale.set(0.1, 0.025, 1); s.center.set(1.05, 0.5); s.position.set(0, 0, -y); layers.labels.add(s); axisLabels.push(s); }

      // deployment zones
      for (const z of STS.mapdef.deploymentZones(m)) {
        const col = teamColor(z.player);
        const fill = new T.Mesh(new T.PlaneGeometry(z.w, z.h), new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.07, depthWrite: false }));
        fill.rotation.x = -Math.PI / 2; fill.position.set(z.x + z.w / 2, 0.1, -(z.y + z.h / 2));
        const outline = loop([[z.x, z.y, 0.15], [z.x + z.w, z.y, 0.15], [z.x + z.w, z.y + z.h, 0.15], [z.x, z.y + z.h, 0.15]], lineMat(col, 0.45));
        layers.zones.add(fill, outline);
        zoneParts[z.player] = { fill, outline };
      }

      // areas: the looks (rocks, gas) are always drawn; the logical boundary is a separate toggle
      for (const a of m.areas) {
        const type = DATA.maps.areaTypes[a.type], rnd = R(a.seed !== undefined ? a.seed : 1);
        if (a.type === 'asteroids') {
          const n = a.count !== undefined ? a.count : Math.round(Math.PI * a.r * a.r / 6000);
          if (n > 0) {
            // Three irregular rock shapes (a perturbed icosahedron each); rocks are shared out between them and then vary by size, squash and spin.
            const variants = [0, 1, 2].map(v => {
              const geo = new T.IcosahedronGeometry(1, 1), pos = geo.attributes.position, jitter = R(7 + v * 101 + (a.seed || 0)), seen = {};
              for (let i = 0; i < pos.count; i++) {               // the same corner always moves the same way, so faces stay joined
                const k = pos.getX(i).toFixed(3) + pos.getY(i).toFixed(3) + pos.getZ(i).toFixed(3);
                if (!seen[k]) seen[k] = 0.72 + 0.5 * jitter();
                pos.setXYZ(i, pos.getX(i) * seen[k], pos.getY(i) * seen[k], pos.getZ(i) * seen[k]);
              }
              geo.computeVertexNormals();
              const count = Math.floor(n / 3) + (v < n % 3 ? 1 : 0);
              if (!count) return null;
              geo.setAttribute('aHeat', new T.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(T.DynamicDrawUsage));     // heat glow per rock (environmentFx)
              const inst = new T.InstancedMesh(geo, STS.view.rockHeatPatch(T, new T.MeshStandardMaterial({ color: type.color, roughness: 0.95, metalness: 0.05, flatShading: true })), count);
              for (let i = 0; i < count; i++) inst.setColorAt(i, new T.Color(1, 1, 1));                  // per-rock tint: scorch marks darken it
              inst.instanceMatrix.setUsage(T.DynamicDrawUsage);
              return inst;
            }).filter(Boolean);
            const m4 = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), sc = new V3(), pos = new V3();
            variants.forEach(inst => {
              const rocks = [];
              for (let i = 0; i < inst.count; i++) {
                const ang = rnd() * Math.PI * 2, rad = Math.sqrt(rnd()) * a.r, size = type.rock.min + (type.rock.max - type.rock.min) * Math.pow(rnd(), 2.2);
                pos.set(a.x + Math.cos(ang) * rad, HOVER + (rnd() - 0.5) * 16, -(a.y + Math.sin(ang) * rad));
                e.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28); q.setFromEuler(e);
                sc.set(size, size * (0.6 + 0.5 * rnd()), size * (0.7 + 0.5 * rnd()));
                inst.setMatrixAt(i, m4.compose(pos, q, sc));
                rocks.push({ x: pos.x, y: -pos.z, size });
              }
              rockSets.push({ mesh: inst, saved: inst.instanceMatrix.array.slice(), rocks });
              inst.instanceMatrix.needsUpdate = true;
              inst.frustumCulled = false;                           // three.js r128 culls an instanced mesh by its first instance only
              layers.env.add(inst);
            });
          }
        } else if (a.type === 'gas') {
          // Soft puffs (billboards) that drift along the shared wind (environmentFx): most below the craft level, a thin veil above it. Intensity thins or thickens the cloud.
          const G = DATA.view.environment.gas, n = Math.round((a.puffs !== undefined ? a.puffs : 20) * G.countMul), puffs = [];
          for (let i = 0; i < n; i++) {
            const veil = rnd() < G.veil, size = a.r * (G.sizeMin + (G.sizeMax - G.sizeMin) * rnd());
            const mesh = new T.Sprite(new T.SpriteMaterial({ map: look.soft, color: G.color, transparent: true, opacity: 0, depthWrite: false }));
            mesh.renderOrder = 2; layers.env.add(mesh);
            puffs.push({ mesh, size, veil, h: veil ? HOVER + 5 + rnd() * 4 : 0.5 + rnd() * (HOVER - 1.5), x: 0, y: 0, dist: 0, travel: 1, spd: 1, op: 1 });
          }
          gasLists.push({ x: a.x, y: a.y, r: a.r, intensity: a.intensity === undefined ? 1 : a.intensity, rnd, puffs });
        }
        const pts = []; for (let i = 0; i < 96; i++) pts.push([a.x + a.r * Math.cos(i / 96 * 6.2832), a.y + a.r * Math.sin(i / 96 * 6.2832), 0.3]);
        layers.outlines.add(loop(pts, lineMat(type.outline, 0.7)));
      }
      env.setMap(rockSets, gasLists);
      applyOptions();
    }

    /** Remove for good every rock inside the zone (map units; height is visual only and ignored). Returns how many went. 8.10.9
        The rocks are marked gone at once (the count and a Restart depend on it); they are DRAWN until the effect clock reaches `at` (the explosion's time), then they
        disintegrate (environmentFx). Without `at` (null) they just vanish. */
    function removeRocks(x, y, radius, at) {
      let n = 0; const list = [];
      for (const set of rockSets) set.rocks.forEach((r, i) => {
        if (r.gone || !STS.sim.insideZone({ x, y }, radius, r.x, r.y, r.size)) return;
        r.gone = true; n++;
        if (at === undefined || at === null) { set.mesh.instanceMatrix.array.fill(0, i * 16, i * 16 + 15); set.mesh.instanceMatrix.needsUpdate = true; }
        else list.push({ set, r, cx: x, cy: y });
      });
      if (list.length) env.dissolve(list, at);
      return n;
    }
    function restoreRocks() {
      env.reset();
      for (const set of rockSets) {
        set.mesh.instanceMatrix.array.set(set.saved); set.mesh.instanceMatrix.needsUpdate = true; for (const r of set.rocks) r.gone = false;
        set.mesh.geometry.attributes.aHeat.array.fill(0); set.mesh.geometry.attributes.aHeat.needsUpdate = true;
        for (let i = 0; i < set.mesh.count; i++) set.mesh.setColorAt(i, new T.Color(1, 1, 1)); set.mesh.instanceColor.needsUpdate = true;
      }
    }

    /** Brighten one player's deployment zone and dim the others (null = all equal). */
    function setActiveZone(idx) {
      for (const [k, z] of Object.entries(zoneParts)) {
        const on = idx === null || idx === undefined ? null : Number(k) === idx;
        z.fill.material.opacity = on === null ? 0.07 : on ? 0.17 : 0.04;
        z.outline.material.opacity = on === null ? 0.45 : on ? 0.95 : 0.3;
      }
    }

    function applyOptions() {
      layers.grid.visible = options.showGrid; layers.labels.visible = options.showGrid; layers.zones.visible = options.showZones; layers.outlines.visible = options.showAreas;
      look.setLabels(options.showLabels); for (const s of ships.values()) look.relabel(s);
    }

    // ---------------------------------------------------------------- ships
    const selSprite = new T.Sprite(new T.SpriteMaterial({ map: look.ringTex, color: 0xffffff, transparent: true, depthTest: false, sizeAttenuation: false, fog: false }));
    selSprite.scale.set(VIEW.beacon * 1.6, VIEW.beacon * 1.6, 1); selSprite.renderOrder = 11; selSprite.visible = false; scene.add(selSprite);

    function addShip(d) { const s = look.make(Object.assign({ heading: 0, team: 0 }, d)); ships.set(s.d.id, s); }
    function removeShip(id) { const s = ships.get(id); fx.forget(s); look.remove(s); ships.delete(id); if (selectedId === id) select(null); }
    function setShips(list) {
      const keep = new Set(list.map(d => d.id));
      for (const id of [...ships.keys()]) if (!keep.has(id)) removeShip(id);
      for (const d of list) {
        const s = ships.get(d.id);
        if (s && (s.d.hull !== d.hull || s.d.team !== (d.team || 0))) { removeShip(d.id); addShip(d); }
        else if (s) { Object.assign(s.d, d); look.place(s); look.relabel(s); }
        else addShip(d);
      }
      changed();
    }
    function updateShip(id, patch) { const s = ships.get(id); if (!s) return; Object.assign(s.d, patch); look.place(s); if ('label' in patch) look.relabel(s); }   // a label is redrawn only when the patch carries one

    function select(id) {
      selectedId = id && ships.has(id) ? id : null;
      if (opts.onSelect) opts.onSelect(selectedId ? Object.assign({}, ships.get(selectedId).d) : null);
    }
    const _p = new V3();
    function pick(px, py, minPx) {
      ndc.set(px / W * 2 - 1, -(py / H) * 2 + 1); ray.setFromCamera(ndc, camera);
      const meshes = []; for (const s of ships.values()) if (s.group.visible && !s.fxGhost) meshes.push(...s.meshes);
      const h = ray.intersectObjects(meshes)[0];
      if (h) return h.object.userData.ship.d.id;
      let best = null, bd = minPx || 18;                         // otherwise the ship whose centre is nearest on screen, within a few pixels
      for (const s of ships.values()) {
        if (!s.group.visible || s.fxGhost) continue;
        _p.copy(s.group.position).setY(HOVER + s.cy).project(camera); if (_p.z > 1) continue;
        const d = Math.hypot((_p.x - ndc.x) * W / 2, (_p.y - ndc.y) * H / 2);
        if (d < bd) { bd = d; best = s.d.id; }
      }
      return best;
    }

    // ---------------------------------------------------------------- input: drag, wheel, pinch, keyboard
    const pointers = new Map();
    let drag = null, pinch = null, placement = null, grab = null;
    function setPlacement(cfg) { placement = cfg || null; grab = null; canvas.classList.toggle('placing', !!placement); }
    const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    /** Pan so the map point under `from` ends up under `to` (tactical views). */
    function panScreen(from, to) {
      const g0 = groundAt(from.x, from.y), g1 = groundAt(to.x, to.y);
      if (g0 && g1) { rig.panBy(g0.x - g1.x, g0.y - g1.y); userView(); }
    }

    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button > 2) return;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or already-ended pointer: dragging still works inside the canvas */ }
      canvas.focus({ preventScroll: true });
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) {
        drag = { start: local(e), last: local(e), moved: false, pan: e.button !== 0 || e.shiftKey };
        if (placement && e.button === 0) {                         // placement mode: pressing on a grabbable ship picks it up instead of panning
          const id = pick(drag.start.x, drag.start.y, e.pointerType === 'touch' ? 26 : 18), g = id && groundAt(drag.start.x, drag.start.y);
          if (id && g && placement.canGrab(id)) { const sd = ships.get(id).d; grab = { id, off: { x: sd.x - g.x, y: sd.y - g.y }, moved: false }; select(id); }
        }
      } else if (pointers.size === 2) { grab = null; const [a, b] = [...pointers.values()]; pinch = { d: dist2(a, b), mid: mid(a, b) }; if (drag) drag.moved = true; }
    });
    canvas.addEventListener('pointermove', e => {
      if (!pointers.has(e.pointerId)) return;
      const p = local(e); pointers.set(e.pointerId, p);
      if (grab && pointers.size === 1) {
        if (!grab.moved && dist2(p, drag.start) > 3) { grab.moved = true; canvas.classList.add('dragging'); }
        if (grab.moved) {
          const g = groundAt(p.x, p.y), res = g && placement.onDrag(grab.id, { x: g.x + grab.off.x, y: g.y + grab.off.y });
          if (res) updateShip(grab.id, res);                       // the callback decides where the ship may be; null = stay where it is
        }
        return;
      }
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()], m = mid(a, b), d = dist2(a, b);
        if (pinch.d > 0 && d > 0) { panScreen(pinch.mid, m); rig.zoomBy(pinch.d / d); userView(); }
        pinch = { d, mid: m };
      } else if (pointers.size === 1 && drag) {
        if (!drag.moved && dist2(p, drag.start) > 5) { drag.moved = true; canvas.classList.add('dragging'); }
        if (drag.moved) {
          if (placement || drag.pan) panScreen(drag.last, p);        // placing, or Shift / right button: slide the map under the pointer
          else { rig.orbitBy(p.x - drag.last.x, p.y - drag.last.y); userView(); }   // reference: drag rotates and tilts
          drag.last = p;
        }
      }
    });
    const endPointer = e => {
      if (!pointers.has(e.pointerId)) return;
      const wasClick = drag && !drag.moved && pointers.size === 1 && e.type === 'pointerup' && !grab && e.button === 0;
      if (grab) { if (grab.moved && placement && placement.onDrop) placement.onDrop(grab.id); grab = null; }
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (wasClick) select(pick(drag.start.x, drag.start.y));
      if (pointers.size === 1) { drag = { start: [...pointers.values()][0], last: [...pointers.values()][0], moved: true, pan: true }; }   // a finger stays down after a pinch: keep panning, never click
      else if (pointers.size === 0) { drag = null; canvas.classList.remove('dragging'); }
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      rig.zoomBy(Math.exp(e.deltaY * unit * C.wheelSensitivity), -e.deltaY * unit * 0.004 * Math.max(1, camera.position.y / 4)); userView();
    }, { passive: false });
    const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    canvas.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (placement && selectedId && placement.canGrab(selectedId)) {   // placement mode: arrow keys move the selected craft (W A S D still slide the view)
        const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.code];
        if (dir) { placement.onNudge(selectedId, dir[0], dir[1], e.shiftKey); e.preventDefault(); return; }
      }
      if (MOVE_KEYS.has(e.code)) { keys.add(e.code); e.preventDefault(); return; }
      const k = e.key.toLowerCase();
      if (k === '+' || k === '=') rig.zoomBy(1 / C.keyZoom);
      else if (k === '-' || k === '_') rig.zoomBy(C.keyZoom);
      else if (k === '0' || k === 'home') fit();
      else if (k === 'r') rig.resetTilt();
      else if (k === 'escape') { select(null); rig.follow(null); }
      else return;
      userView(); e.preventDefault();
    });
    canvas.addEventListener('keyup', e => keys.delete(e.code));
    canvas.addEventListener('blur', () => keys.clear());
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (!alive) return; contextLost = true; if (opts.onContextLost) opts.onContextLost(); });
    canvas.addEventListener('webglcontextrestored', () => { if (!alive) return; contextLost = false; lastNow = 0; lastDrawn = 0; changed(); gov.reset(); applyQuality(); if (opts.onContextRestored) opts.onContextRestored(); });

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(container); else root.addEventListener('resize', resize);

    // ---------------------------------------------------------------- public API
    function setMap(m) {
      const v = STS.mapdef.validateMap(m);
      if (!v.ok) throw new Error('Invalid map: ' + v.errors.join(' '));
      map = m; buildMap(m); fit();
    }
    function setOptions(o) {
      const tiltBefore = options.tilt;
      Object.assign(options, o); applyOptions();
      if (o.tilt !== undefined && !!o.tilt !== !!tiltBefore) fit();
      changed();
    }
    const unitsPerPx = () => 2 * rig.dist * Math.tan(camera.fov * DEG / 2) / H;
    function stats() {
      const upp = unitsPerPx(), zoom = 1 / upp;
      let bar = 1; for (const u of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]) if (u * zoom <= 170) bar = u;
      const f = rig.focus;
      return { view: rig.mode, distance: rig.dist, zoom, cx: f.x, cy: -f.z, tilt: options.tilt, tiltDegrees: rig.tilt / DEG, yaw: rig.yaw / DEG, ships: ships.size, scaleBar: { units: bar, px: bar * zoom }, variant: rig.variant, following: rig.following };
    }

    /** The effect scale at a map point {x, y} (the view centre when omitted): every effect scales with ITS OWN distance to the camera (reference v12 Kat / Kp).
        particle = true: the particle and smoke scale (smaller range). */
    function kappa(at, particle) {
      const pos = at ? new V3(at.x, HOVER, -at.y) : rig.centre();
      return STS.view.fxMath.kappa(camera.position.distanceTo(pos), !!particle);
    }

    let maxFps = opts.maxFps === undefined ? 45 : opts.maxFps, due = 0;   // frame rate cap; 0 = no cap
    let contextLost = false, failures = 0, lastDrawn = 0;
    /** One animation frame. A frame that throws is reported and skipped; five in a row stop the loop (the error would only repeat) and call onFatal. */
    function frame(nowMs) {
      if (!alive) return;
      raf = requestAnimationFrame(frame);
      if (contextLost) { lastNow = 0; lastDrawn = 0; return; }       // nothing can be drawn, so the battle waits too (onFrame is not called)
      if (maxFps) { if (nowMs < due - 1) return; due = Math.max(due + 1000 / maxFps, nowMs); }
      if (lastDrawn) { const to = gov.sample(nowMs - lastDrawn, 1000 / (maxFps || 60)); if (to !== null) { applyQuality(); if (opts.onQuality) opts.onQuality(qualityInfo()); } }
      lastDrawn = nowMs;
      try { draw(nowMs); failures = 0; }
      catch (e) {
        failures++;
        if (STS.guard) STS.guard.report(e, 'frame');
        if (failures >= 5) { alive = false; cancelAnimationFrame(raf); if (opts.onFatal) opts.onFatal(e); }
      }
    }
    function draw(nowMs) {
      const dt = lastNow ? Math.min(0.1, (nowMs - lastNow) / 1000) : 0; lastNow = nowMs;
      if (opts.onFrame) opts.onFrame();                            // the battle advances here and moves the ships
      rig.update(dt, keys);
      let vdt = dt;
      if (fxTime !== null) { vdt = Math.max(0, fxTime - lastFx); lastFx = fxTime; }
      look.step(vdt, ships.values());
      env.frame(fxTime, vdt);                                      // rocks and gas (gas keeps drifting in real time outside a battle)
      if (fxTime !== null) fx.frame(fxTime, vdt);                  // effects run on the effect clock (simulated time), so a paused battle freezes them
      // grids fade out as the camera climbs; labels keep their screen size
      const alt = camera.position.y, kf = Math.tan(camera.fov * DEG / 2) / Math.tan(Math.PI / 8);
      for (const g of grids) { const f = g.userData.fade, k = f ? 1 - clamp((alt - f[0]) / (f[1] - f[0]), 0, 1) : 1; g.material.opacity = g.userData.base * k; g.visible = k > 0.02; }
      for (const a of axisLabels) a.scale.set(0.1 * kf, 0.025 * kf, 1);
      const sel = ships.get(selectedId);
      if (sel && sel.group.visible && !sel.fxGhost) { selSprite.visible = true; selSprite.position.set(sel.group.position.x, HOVER + sel.cy, sel.group.position.z); } else selSprite.visible = false;
      const lensOn = !!(lensPass && composer && lensAllowed && fx.lensActive()), bloomOn = !!(composer && bloomPass && options.bloom);
      if (lensOn || bloomOn) { if (bloomPass) bloomPass.enabled = bloomOn; if (lensPass) lensPass.enabled = lensOn; composer.render(); } else renderer.render(scene, camera);
      if (viewChanged || rig.userMoved) { viewChanged = false; if (opts.onViewChange) opts.onViewChange(stats()); }
    }

    const qualityInfo = () => ({ level: gov.level, name: gov.settings().name, mode: gov.mode, auto: gov.mode === 'auto' });
    function setQuality(m) { gov.setMode(m); applyQuality(); return qualityInfo(); }

    function dispose() {
      alive = false; cancelAnimationFrame(raf);
      if (ro) ro.disconnect(); else root.removeEventListener('resize', resize);
      fx.dispose(); env.dispose(); scene.remove(envGroup);
      for (const s of [...ships.values()]) look.remove(s);
      ships.clear(); look.dispose();
      for (const g of Object.values(layers)) freeGroup(g);
      for (const o of owned) if (o.dispose) o.dispose();
      selSprite.material.dispose();
      if (composer) { try { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); } catch (e) { /* nothing to free */ } }
      renderer.dispose();
      if (renderer.forceContextLoss) renderer.forceContextLoss();
      canvas.remove();
    }

    resize(); rig.init();
    raf = requestAnimationFrame(frame);

    return {
      canvas, three: { scene, camera, renderer, composer, bloomPass },
      /** The rocks still drawn: [{ x, y, size }] in map units (tests and tools). */
      rocks: () => rockSets.flatMap(set => set.rocks.filter(r => !r.gone).map(r => ({ x: r.x, y: r.y, size: r.size }))),
      setMap, setShips, updateShip, removeRocks, restoreRocks, setOptions, fit, select, stats, dispose, setActiveZone, setPlacement, groundAt, pick, invalidate,
      zoomBy: (f, at) => { rig.zoomBy(f); userView(); },
      panBy: (dx, dy) => { rig.panBy(dx, dy); userView(); },
      setMaxFps(n) { maxFps = n; due = 0; gov.reset(); },
      setQuality, quality: qualityInfo,
      setView(v) { rig.setView(v); autoFit = v === 'top' || v === 'angled'; changed(); },
      get view() { return rig.mode === 'tactical' && autoFit ? (options.tilt ? 'angled' : 'top') : rig.mode; },
      follow(id) { rig.follow(id); userView(); },
      setVariant(k) { rig.setVariant(k); },
      /** The camera now: { x, y, h, heading, pitch } (see cameraPose.js), plus mode, distance to its focus, field of view and the focus point on the map. */
      cameraPose() {
        const r = rig.pose(), p = STS.view.cameraPose.toPose(r, r.yaw, r.pitch), c = rig.centre();      // the ground point in view (in free flight: where the view axis meets the plane)
        return Object.assign(p, { mode: rig.mode, dist: camera.position.distanceTo(c), fov: camera.fov, focus: { x: c.x, y: -c.z } });
      },
      /** Move the camera to a pose { x, y, h, heading, pitch }: free flight from there. Returns false when the pose is not valid. */
      setCameraPose(pose) {
        const v = STS.view.cameraPose.validate(pose); if (!v.ok) return false;
        rig.setPose(STS.view.cameraPose.fromPose(v.pose)); autoFit = false; changed(); return true;
      },
      setFxTime(t) { fxTime = t === null || t === undefined ? null : t; if (fxTime !== null && lastFx > fxTime) lastFx = fxTime; },
      kappa, fx: fxApi,
      getShip: id => ships.has(id) ? Object.assign({}, ships.get(id).d) : null,
      get options() { return Object.assign({}, options); },
      get hasPostFx() { return !!composer; }
    };
  }

  STS.view.createBattlefield = createBattlefield;
})(typeof globalThis !== 'undefined' ? globalThis : window);
