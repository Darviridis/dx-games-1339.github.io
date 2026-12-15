/* Map definition logic as pure functions (spec 3.5, 9.1). No DOM, no three.js. Loaded after maps.js.
   Coordinates: map units, origin bottom-left, x right, y up (see js/data/maps.js). */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const M = () => STS.data.maps;
  const num = v => typeof v === 'number' && Number.isFinite(v);

  /** Seeded random numbers in [0, 1). The same seed always gives the same sequence. */
  function rng(seed) {
    let a = seed | 0;
    return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }

  /** Check a map against the format. Returns { ok, errors: [text] }. */
  function validateMap(map) {
    const errors = [];
    if (!map || typeof map !== 'object') return { ok: false, errors: ['The map is missing.'] };
    if (typeof map.id !== 'string' || !map.id) errors.push('A map needs an id.');
    if (typeof map.name !== 'string' || !map.name) errors.push('A map needs a name.');
    if (!num(map.width) || map.width <= 0 || !num(map.height) || map.height <= 0) errors.push('Width and height must be positive numbers.');
    if (!num(map.deployDepthFrac) || map.deployDepthFrac < 0.05 || map.deployDepthFrac > 0.4) errors.push('deployDepthFrac must be between 0.05 and 0.4.');
    if (!Array.isArray(map.areas)) { errors.push('areas must be a list.'); return { ok: false, errors }; }
    const seen = new Set();
    map.areas.forEach((a, i) => {
      const n = 'Area ' + (i + 1) + (a && a.id ? ' (' + a.id + ')' : '');
      if (!a || typeof a !== 'object') { errors.push(n + ' is not an object.'); return; }
      if (typeof a.id !== 'string' || !a.id) errors.push(n + ' needs an id.'); else if (seen.has(a.id)) errors.push(n + ' repeats an id.'); else seen.add(a.id);
      if (!Object.prototype.hasOwnProperty.call(M().areaTypes, a.type)) errors.push(n + ' has an unknown type.');
      if (!num(a.x) || !num(a.y) || !num(a.r) || a.r <= 0) errors.push(n + ' needs x, y and a positive r.');
      else if (num(map.width) && num(map.height) && (a.x < 0 || a.x > map.width || a.y < 0 || a.y > map.height)) errors.push(n + ' has its centre outside the map.');
      for (const k of ['count', 'puffs', 'seed']) if (a[k] !== undefined && (!Number.isInteger(a[k]) || a[k] < 0)) errors.push(n + ': ' + k + ' must be a whole number from 0.');
    });
    return { ok: !errors.length, errors };
  }

  /** The areas that contain the point (x, y), edge included. Used by the visibility rules in step 13. */
  function areasAt(map, x, y) {
    return map.areas.filter(a => Math.hypot(x - a.x, y - a.y) <= a.r);
  }

  /** Default #7: the two deployment zones sit on opposite short edges. Rectangles { player, x, y, w, h } with (x, y) the bottom-left corner.
      Player 0 gets the left (or bottom) edge. The first version has two factions. */
  function deploymentZones(map) {
    if (map.width >= map.height) {
      const w = map.width * map.deployDepthFrac;
      return [{ player: 0, x: 0, y: 0, w, h: map.height }, { player: 1, x: map.width - w, y: 0, w, h: map.height }];
    }
    const h = map.height * map.deployDepthFrac;
    return [{ player: 0, x: 0, y: 0, w: map.width, h }, { player: 1, x: 0, y: map.height - h, w: map.width, h }];
  }

  /** n evenly spaced points inside a zone rectangle (cell centres of a grid that matches the zone's shape). */
  function layoutInZone(zone, n) {
    if (n <= 0) return [];
    const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * zone.w / zone.h)))), rows = Math.ceil(n / cols), out = [];
    for (let i = 0; i < n; i++) {
      const c = i % cols, r = Math.floor(i / cols);
      out.push({ x: zone.x + zone.w * (c + 0.5) / cols, y: zone.y + zone.h * (r + 0.5) / rows });
    }
    return out;
  }

  /** The direction a zone's craft face at the start: towards the other zone. Radians, 0 = east. */
  const startHeading = (map, player) => map.width >= map.height ? (player === 0 ? 0 : Math.PI) : (player === 0 ? Math.PI / 2 : -Math.PI / 2);

  STS.mapdef = { rng, validateMap, areasAt, deploymentZones, layoutInZone, startHeading };
})(typeof globalThis !== 'undefined' ? globalThis : window);
