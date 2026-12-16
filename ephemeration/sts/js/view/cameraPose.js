/* Camera pose (pure, no THREE, no DOM): the camera position and angles as the combat header shows and takes them, and the saved start pose.
   A pose is { x, y, h, heading, pitch }: x and y are the map coordinates under the camera, h its height above the plane (three y), heading the compass
   direction it looks in in degrees (0 = north = +y of the map, 90 = east = +x, clockwise, 0 to 360), pitch the angle above the horizon in degrees
   (0 = level, -90 = straight down, +90 = straight up). The rig works in three space: position (x, h, -y), yaw in radians (0 looks along -z, counter-clockwise
   positive), so heading = -yaw. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  STS.view = STS.view || {};
  const DEG = 180 / Math.PI;
  const LIMITS = { h: { min: 0.5, max: 20000 }, pitch: { min: -90, max: 90 }, xy: 100000 };
  const norm360 = d => ((d % 360) + 360) % 360;
  const round = (v, n) => { const k = Math.pow(10, n); return Math.round(v * k) / k; };

  /** From the rig: position { x, y, z } (three space), yaw and pitch in radians. */
  function toPose(position, yaw, pitch) {
    return { x: position.x, y: -position.z, h: position.y, heading: norm360(-yaw * DEG), pitch: pitch * DEG };
  }
  /** To the rig: { position: { x, y, z }, yaw, pitch } (radians). */
  function fromPose(p) { return { position: { x: p.x, y: p.h, z: -p.y }, yaw: -p.heading / DEG, pitch: p.pitch / DEG }; }
  /** Check values typed into the fields (numbers or numeric text). Returns { ok, pose, errors: { field: text } }; the heading is brought into 0 to 360. */
  function validate(raw) {
    const errors = {}, out = {}, num = (k, label) => {
      const t = raw && raw[k], v = typeof t === 'string' ? (t.trim() === '' ? NaN : Number(t.replace(',', '.'))) : t;
      if (typeof v !== 'number' || !isFinite(v)) { errors[k] = label + ' must be a number.'; return; }
      out[k] = v;
    };
    num('x', 'x'); num('y', 'y'); num('h', 'Height'); num('heading', 'Heading'); num('pitch', 'Pitch');
    if (!errors.x && Math.abs(out.x) > LIMITS.xy) errors.x = 'x must be between -' + LIMITS.xy + ' and ' + LIMITS.xy + '.';
    if (!errors.y && Math.abs(out.y) > LIMITS.xy) errors.y = 'y must be between -' + LIMITS.xy + ' and ' + LIMITS.xy + '.';
    if (!errors.h && (out.h < LIMITS.h.min || out.h > LIMITS.h.max)) errors.h = 'Height must be between ' + LIMITS.h.min + ' and ' + LIMITS.h.max + '.';
    if (!errors.pitch && (out.pitch < LIMITS.pitch.min || out.pitch > LIMITS.pitch.max)) errors.pitch = 'Pitch must be between -90 and 90.';
    if (Object.keys(errors).length) return { ok: false, errors };
    out.heading = norm360(out.heading);
    return { ok: true, pose: out, errors: {} };
  }
  /** The readout: 'x 1000, y 200, height 340, heading 90°, pitch -45°'. */
  function format(p) {
    return 'x ' + round(p.x, 0) + ', y ' + round(p.y, 0) + ', height ' + round(p.h, 1) + ', heading ' + round(p.heading, 0) + '\u00b0, pitch ' + round(p.pitch, 0) + '\u00b0';
  }
  /** The text fields' values for a pose (rounded to what the readout shows). */
  const fields = p => ({ x: String(round(p.x, 1)), y: String(round(p.y, 1)), h: String(round(p.h, 1)), heading: String(round(p.heading, 1)), pitch: String(round(p.pitch, 1)) });

  // ---- saved start pose, one per map; storage can fail (private mode): then the pose lives for the page only ----
  const KEY = mapId => 'sts.cameraStart.' + mapId, mem = {};
  function loadStart(mapId, storage) {
    try { const raw = (storage || root.localStorage).getItem(KEY(mapId)); if (raw) { const v = validate(JSON.parse(raw)); if (v.ok) return v.pose; } } catch (e) { /* no storage */ }
    return mem[mapId] || null;
  }
  function saveStart(mapId, pose, storage) {
    mem[mapId] = Object.assign({}, pose);
    try { (storage || root.localStorage).setItem(KEY(mapId), JSON.stringify(pose)); return true; } catch (e) { return false; }
  }
  function clearStart(mapId, storage) { delete mem[mapId]; try { (storage || root.localStorage).removeItem(KEY(mapId)); } catch (e) { /* no storage */ } }

  STS.view.cameraPose = { toPose, fromPose, validate, format, fields, loadStart, saveStart, clearStart, LIMITS, norm360 };
})(typeof globalThis !== 'undefined' ? globalThis : window);
