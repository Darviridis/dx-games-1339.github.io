/* Environments (spec 9.4-9.7, step 13, default #13). Pure: no DOM, no three.js, no random numbers.
   Asteroid fields and gas clouds are circles in map units (data/maps.js). A craft whose centre is inside one gets a visibility multiplier (numbers in
   catalog.js rules.environment). The multipliers of all areas it is inside stack by multiplication. Nothing here moves a craft, blocks a shot or removes an area. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const sim = STS.sim = STS.sim || {};

  const clamp01 = v => Math.min(1, Math.max(0, v));
  const mapOf = world => STS.data.maps && STS.data.maps.byId[world.mapId];

  /** The multiplier one area gives to anything inside it. */
  function areaMultiplier(area) {
    const E = STS.data.rules.environment;
    if (area.type === 'asteroids') return E.asteroids.visibility;
    if (area.type === 'gas') return 1 - clamp01(area.intensity === undefined ? 1 : area.intensity) * E.gas.maxReduction;
    return 1;
  }
  /** Is the point inside the area (edge included)? */
  const insideArea = (area, x, y) => Math.hypot(x - area.x, y - area.y) <= area.r;

  /** Areas of the world's map that contain the point, in map order. */
  function areasAt(world, x, y) {
    const map = mapOf(world);
    return map ? map.areas.filter(a => insideArea(a, x, y)) : [];
  }
  /** Visibility multipliers of the areas a craft is in (one number per area, map order). [] in open space. */
  const environmentVisibility = (world, craft) => areasAt(world, craft.x, craft.y).map(areaMultiplier);

  Object.assign(sim, { areaMultiplier, insideArea, areasAt, environmentVisibility });
})(typeof globalThis !== 'undefined' ? globalThis : window);
