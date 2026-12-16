/* Game balance file (download / upload / switch). Pure apart from the small browser block at the end. Loaded right after maps.js, before any module that reads STS.data.

   WHAT A BALANCE FILE IS
     One JSON document { format: 'sts-balance', version: 1, name, sections } holding the tunable numbers of the game in three sections:
       combat       hulls (without their 3D model), weapons, shields, rules (everything in rules except rules.projectile)
       effects      view.kappa (effect scale vs. camera distance: the K exponents), shield, destruction, bloom, environment, trail, highlight
       projectiles  rules.projectile (shot speed and miss spreads) and view.weaponFx (colours, halo, ribbon, launch / contact / exit effects of each weapon)
     `equipment` is not stored: it is rebuilt from weapons and shields. Hull ids, 3D models and the map list are not part of the balance.

   RULES OF A FILE
     - Partial files are fine: a value that is missing keeps the default. A key the game does not know is an ERROR (typo protection), so is a value of the wrong type,
       an array of another length, a non-finite number, a negative number where the default is not negative, a fraction where the game needs a whole number.
     - The file is checked as a whole before anything changes; the first 25 problems are reported with their path.

   HOW IT SWITCHES
     STS.data is deeply frozen and other modules capture parts of it when they load, so a balance is applied BEFORE they load: the chosen file is kept in the browser's local
     storage (key sts.balance) and balance.js applies it on every page load. Choosing another balance therefore stores it and reloads the page (the balance screen is
     reachable from the main menu only, where no match is running).

   STS.balance = { FORMAT, VERSION, SECTIONS, defaults (the built-in values as a plain object), exportFile(data, name), validate(file), build(file) -> new data, diff(file), active,
                   store(file), clearStored(), loadError } */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const FORMAT = 'sts-balance', VERSION = 1, KEY = 'sts.balance';

  /** Which parts of STS.data each section holds. Paths are 'a.b'; a trailing { skip: [...] } lists keys left out (at any depth under that path, matched by name at that level). */
  const SECTIONS = {
    combat: [{ path: 'hulls', skip: ['model'] }, { path: 'weapons' }, { path: 'shields' }, { path: 'rules', skip: ['projectile'] }],
    effects: [{ path: 'view.kappa' }, { path: 'view.shield' }, { path: 'view.destruction' }, { path: 'view.bloom' }, { path: 'view.environment' }, { path: 'view.trail' }, { path: 'view.highlight' }],
    projectiles: [{ path: 'rules.projectile' }, { path: 'view.weaponFx' }]
  };
  /** Numbers that must stay whole (counts and slots), matched against the full path. */
  const INTEGER = /(^|\.)(slots|cost|N|count|Count|cells|Cells|pieces|Pieces|puffs|pool|sprites|maxFleet|maxShieldsPerCraft|maxStepsPerFrame|zoneRays|maxDecals|maxHoles)$/;
  /** Never editable: ids and names of things the game looks up by key. */
  const LOCKED = /(^|\.)(id|type)$/;

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const clone = v => JSON.parse(JSON.stringify(v));
  const getPath = (o, p) => p.split('.').reduce((a, k) => (a === undefined || a === null ? undefined : a[k]), o);
  function setPath(o, p, v) { const ks = p.split('.'), last = ks.pop(); let a = o; for (const k of ks) a = a[k] || (a[k] = {}); a[last] = v; }

  /** A plain, editable copy of the part of `data` that a section path covers, without the skipped keys. */
  function pick(data, spec) {
    const v = getPath(data, spec.path); if (v === undefined) return undefined;
    const c = clone(v), skip = spec.skip || [];
    const strip = o => { if (isObj(o)) { for (const k of Object.keys(o)) { if (skip.includes(k)) delete o[k]; else strip(o[k]); } } else if (Array.isArray(o)) o.forEach(strip); };
    strip(c); return c;
  }
  /** Section object { <path>: value } for a data object. Paths are stored as nested objects, so { rules: {...}, hulls: {...} } inside "combat". */
  function sectionOf(data, name) {
    const out = {};
    for (const spec of SECTIONS[name]) { const v = pick(data, spec); if (v !== undefined) setPath(out, spec.path.startsWith('view.') ? spec.path : spec.path, v); }
    return out;
  }

  function exportFile(data, name) {
    const sections = {}; for (const s of Object.keys(SECTIONS)) sections[s] = sectionOf(data, s);
    return { format: FORMAT, version: VERSION, name: String(name || 'Custom balance'), sections };
  }

  /** Compare `patch` with `base` recursively; push problems; leave `out` with the accepted values. */
  function walk(base, patch, path, problems, leaves) {
    if (problems.length >= 25) return;
    if (isObj(base)) {
      if (!isObj(patch)) { problems.push(path + ': expected an object'); return; }
      for (const k of Object.keys(patch)) {
        if (!(k in base)) problems.push(path + '.' + k + ': unknown setting');
        else walk(base[k], patch[k], path + '.' + k, problems, leaves);
      }
    } else if (Array.isArray(base)) {
      if (!Array.isArray(patch)) { problems.push(path + ': expected a list'); return; }
      if (patch.length !== base.length) { problems.push(path + ': expected ' + base.length + ' entries, found ' + patch.length); return; }
      patch.forEach((v, i) => walk(base[i], v, path + '[' + i + ']', problems, leaves));
    } else if (typeof base === 'number') {
      if (typeof patch !== 'number' || !isFinite(patch)) { problems.push(path + ': expected a finite number'); return; }
      if (base >= 0 && patch < 0) problems.push(path + ': must not be negative');
      else if (Number.isInteger(base) && INTEGER.test(path) && !Number.isInteger(patch)) problems.push(path + ': must be a whole number');
      else if (LOCKED.test(path) && patch !== base) problems.push(path + ': cannot be changed');
      else leaves.push([path, base, patch]);
    } else if (typeof base === 'string') {
      if (typeof patch !== 'string') { problems.push(path + ': expected text'); return; }
      if (LOCKED.test(path) && patch !== base) { problems.push(path + ': cannot be changed'); return; }
      if (/^#[0-9a-fA-F]{6}$/.test(base) && !/^#[0-9a-fA-F]{6}$/.test(patch)) { problems.push(path + ': expected a colour like #ff8800'); return; }
      leaves.push([path, base, patch]);
    } else if (typeof base === 'boolean') {
      if (typeof patch !== 'boolean') problems.push(path + ': expected true or false'); else leaves.push([path, base, patch]);
    } else problems.push(path + ': cannot be set');
  }

  /** Check a parsed file against the built-in defaults. Returns { ok, errors[], changed: n, bySection: { combat: n, ... }, name }. */
  function validate(file) {
    const errors = [], leaves = [];
    if (!isObj(file)) return { ok: false, errors: ['The file is not a balance file (expected a JSON object).'], changed: 0, bySection: {} };
    if (file.format !== FORMAT) errors.push('format: expected "' + FORMAT + '"');
    if (file.version !== VERSION) errors.push('version: this game reads version ' + VERSION + ' (the file has ' + file.version + ')');
    if (file.name !== undefined && (typeof file.name !== 'string' || file.name.length > 60)) errors.push('name: expected text of at most 60 characters');
    if (!isObj(file.sections)) errors.push('sections: expected an object');
    else for (const s of Object.keys(file.sections)) {
      if (!SECTIONS[s]) { errors.push('sections.' + s + ': unknown section (known: ' + Object.keys(SECTIONS).join(', ') + ')'); continue; }
      walk(defaultsFile.sections[s], file.sections[s], s, errors, leaves);
    }
    const bySection = {}; let changed = 0;
    for (const [p, a, b] of leaves) if (a !== b) { changed++; const s = p.split(/[.\[]/)[0]; bySection[s] = (bySection[s] || 0) + 1; }
    return { ok: errors.length === 0, errors, changed, bySection, name: typeof file.name === 'string' ? file.name : 'Custom balance' };
  }

  /** The data object a valid file gives: a deep copy of `base` with the file's values, equipment rebuilt, deeply frozen. Throws on an invalid file. */
  function build(file, base) {
    const v = validate(file); if (!v.ok) throw new Error('Invalid balance file: ' + v.errors.join('; '));
    const data = clone(base || defaultsData);
    for (const s of Object.keys(file.sections || {})) mergeInto(data, file.sections[s]);
    data.equipment = Object.assign({}, data.weapons, data.shields);
    return freeze(data);
  }
  function mergeInto(target, patch) { for (const k of Object.keys(patch)) { if (isObj(patch[k]) && isObj(target[k])) mergeInto(target[k], patch[k]); else target[k] = clone(patch[k]); } }
  function freeze(o) { for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v); return Object.freeze(o); }

  // ------------------------------------------------------------ defaults and start-up
  // Maps are not balance, but they sit on STS.data too (added by maps.js): build() keeps whatever `base` holds apart from the three sections.
  const baseData = STS.data;                                   // frozen, built in
  const defaultsData = baseData ? clone(baseData) : null;
  const defaultsFile = defaultsData ? exportFile(defaultsData, 'Default balance') : null;
  const api = { FORMAT, VERSION, SECTIONS, KEY, validate, build, exportFile, loadError: null, active: null, defaults: defaultsFile };
  api.diff = file => validate(file);
  /** Tell the user's browser to keep this file as the balance for the next load. Returns false when storage is not available. */
  api.store = file => { try { root.localStorage.setItem(KEY, JSON.stringify(file)); return true; } catch (e) { return false; } };
  api.clearStored = () => { try { root.localStorage.removeItem(KEY); return true; } catch (e) { return false; } };
  STS.balance = api;

  if (baseData) {
    let raw = null; try { raw = root.localStorage && root.localStorage.getItem(KEY); } catch (e) { raw = null; }
    if (raw) {
      try {
        const file = JSON.parse(raw), v = validate(file);
        if (!v.ok) throw new Error(v.errors[0]);
        // functions and non-balance keys (maps) of the current STS.data are kept: only the three sections are replaced
        const next = build(file, clone(baseData));
        STS.data = next; api.active = { name: v.name, changed: v.changed };
      } catch (e) { api.loadError = String(e.message || e); try { root.localStorage.removeItem(KEY); } catch (e2) { /* nothing */ } }
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
