/* Battlefield maps (spec 3.3, 9). Pure data: no DOM, no three.js, no logic. Loaded after catalog.js.

   MAP FORMAT
     id, name, description
     width, height     size in map units
     deployDepthFrac   default #7: each player deploys in a strip this share of the long side, on opposite short edges
     areas             logical areas (spec 9.1). They change visibility only; they never block movement, targeting or shots.

   COORDINATES
     Map units. Origin = bottom-left corner, x to the right, y up. x runs 0..width, y runs 0..height.
     Headings are radians counter-clockwise from +x (0 = east, PI/2 = north).

   AREA FORMAT  (circles for now)
     id      unique inside the map
     type    a key of areaTypes below
     x, y, r centre and radius; the centre must lie inside the map
     count   optional, asteroids only: number of rocks drawn
     puffs   optional, gas only: number of cloud puffs drawn
     seed    optional: seeds the scatter so a map always looks the same
     intensity optional, gas only: 0..1 (default 1), how dense the cloud is. Scales the visibility cut (rules.environment.gas) and the look.
   The visibility numbers of each type (default #13) are in catalog.js rules.environment; sim/environment.js applies them. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const freeze = o => { for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v); return Object.freeze(o); };

  // Look of each area type. rock = rock size range in map units.
  const areaTypes = {
    asteroids: { name: 'Asteroid field', color: '#8b8174', outline: '#c2b59b', rock: { min: 2, max: 16 } },
    gas: { name: 'Gas cloud', color: '#4fa89a', outline: '#7fd6c8' }
  };

  const list = [
    {
      id: 'open_space', name: 'Open Space', width: 4000, height: 3000, deployDepthFrac: 0.2, areas: [],
      description: 'Empty space with nowhere to hide. Diagonal 5,000: Firefly 16.7 u/s, Mole 8.3 u/s.'
    },
    {
      id: 'close_quarters', name: 'Close Quarters', width: 3000, height: 2000, deployDepthFrac: 0.2, areas: [],
      description: 'A smaller field. Fleets start closer and every craft moves slower in absolute terms.'
    },
    {
      id: 'asteroid_field', name: 'Asteroid Field', width: 4000, height: 3000, deployDepthFrac: 0.2,
      description: 'Three asteroid fields and two gas clouds between the fleets. They change visibility, not movement or shots.',
      areas: [
        { id: 'rocks-west', type: 'asteroids', x: 1450, y: 1050, r: 520, count: 170, seed: 11 },
        { id: 'rocks-east', type: 'asteroids', x: 2550, y: 1950, r: 560, count: 190, seed: 12 },
        { id: 'rocks-north', type: 'asteroids', x: 1150, y: 2350, r: 340, count: 90, seed: 13 },
        { id: 'cloud-centre', type: 'gas', x: 2000, y: 1500, r: 430, puffs: 26, seed: 21, intensity: 0.8 },
        { id: 'cloud-south', type: 'gas', x: 2850, y: 800, r: 300, puffs: 18, seed: 22, intensity: 0.5 }
      ]
    }
  ];

  // The demo's own map (Launch Demo): 2000 x 2000, deployment strips 400 wide on the left and right edges. Not in `list`, so the match configuration never offers it;
  // it is in `byId` so the combat screen and the battlefield find it like any other map.
  const demo = {
    id: 'demo_arena', name: 'Demo Arena', width: 2000, height: 2000, deployDepthFrac: 0.2,
    description: 'The demo map: a small square field with two asteroid fields and a gas cloud between the fleets.',
    areas: [
      { id: 'rocks-north', type: 'asteroids', x: 1000, y: 620, r: 230, count: 70, seed: 31 },
      { id: 'rocks-south', type: 'asteroids', x: 1000, y: 1400, r: 210, count: 60, seed: 32 },
      { id: 'cloud-centre', type: 'gas', x: 1000, y: 1010, r: 230, puffs: 14, seed: 41, intensity: 0.7 }
    ]
  };
  const maps = { list, demo, byId: Object.fromEntries(list.concat([demo]).map(m => [m.id, m])), defaultId: 'open_space', demoId: demo.id, areaTypes };

  // STS.data is frozen by catalog.js, so publish a new frozen object that also carries the maps.
  STS.data = Object.freeze(Object.assign({}, STS.data, { maps: freeze(maps) }));
})(typeof globalThis !== 'undefined' ? globalThis : window);
