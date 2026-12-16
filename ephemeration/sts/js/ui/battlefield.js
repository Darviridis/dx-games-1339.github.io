/* Battlefield preview screen (#/battlefield or #/battlefield/<mapId>): shows a map with ships so the renderer can be tried out.
   Step 6 reuses the renderer for deployment. Ships come from the launched fleets if there are any, otherwise from a sample fleet. */
(function () {
  'use strict';
  const { h } = STS.ui;
  const fmt = n => n.toLocaleString('en-US');
  let bf = null;                                    // the live renderer, freed in unmount

  /** Ships for a preview: the launched fleets (in roster order) or n sample craft per side, placed in the deployment zones. */
  function previewShips(map, source) {
    const zones = STS.mapdef.deploymentZones(map), match = STS.state.match, fleets = STS.state.fleets, out = [];
    zones.forEach((zone, team) => {
      let hulls;
      if (source === 'fleets' && fleets && match && match.players[team] && fleets[match.players[team].id] && fleets[match.players[team].id].length)
        hulls = fleets[match.players[team].id].map(c => c.hull);
      else { const n = source === 'fleets' ? 5 : Number(source); hulls = Array.from({ length: n }, (_, i) => i % 3 === 2 ? 'mole' : 'firefly'); }
      STS.mapdef.layoutInZone(zone, hulls.length).forEach((p, i) =>
        out.push({ id: 't' + team + '-' + i, hull: hulls[i], team, x: p.x, y: p.y, heading: STS.mapdef.startHeading(map, team), label: (match && match.players[team] ? match.players[team].name : 'Player ' + (team + 1)) + ', ' + STS.data.hulls[hulls[i]].name + ' #' + (i + 1) }));
    });
    return out;
  }

  STS.registerScreen('battlefield', {
    title: 'Battlefield preview',
    className: 'battle',
    mount(el, params) {
      const D = STS.data, m0 = STS.state.match, hasFleets = !!STS.state.fleets;
      const startId = (params && params[0] && D.maps.byId[params[0]]) ? params[0] : (m0 && D.maps.byId[m0.mapId] ? m0.mapId : D.maps.defaultId);
      const backHref = hasFleets ? '#/deploy' : '#/menu';
      const bar = h('div', { class: 'bf-bar' });
      const stage = h('div', { class: 'bf' });
      el.append(bar, stage);

      if (!STS.view.webglAvailable() || !window.THREE) {
        bar.append(h('h1', null, 'Battlefield preview'), h('a', { class: 'btn btn-link', href: backHref }, hasFleets ? 'Back' : 'Back to menu'));
        stage.append(h('p', { class: 'bf-error', role: 'alert' }, !window.THREE
          ? 'The 3D library (three.js) could not be loaded. Check your internet connection and reload the page.'
          : 'This browser cannot draw the battlefield because WebGL is not available. Try another browser or enable hardware acceleration.'));
        return 'Battlefield preview';
      }

      let map = D.maps.byId[startId], source = hasFleets ? 'fleets' : '10';
      const status = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
      const readout = h('p', { class: 'bf-readout' });
      const selected = h('p', { class: 'bf-selected' }, 'Click a ship to select it.');
      const scaleLine = h('span', { class: 'scale-line' }), scaleText = h('span');
      const help = h('p', { id: 'bf-help', class: 'sr-only' }, 'Drag to rotate and tilt the view, Shift-drag or right-drag to pan. Mouse wheel or pinch to zoom. W A S D slide the view, plus and minus zoom, 0 fits the whole map. Click a ship to select it, Escape clears the selection.');

      const gfx = STS.ui.graphicsNotice(stage, 'The graphics were interrupted by the browser. The view returns by itself; if it does not, reload the page.');
      bf = STS.view.createBattlefield(stage, {
        onViewChange(s) {
          readout.textContent = 'Zoom ' + (s.zoom < 1 ? s.zoom.toFixed(2) : s.zoom.toFixed(1)) + ' px per unit \u00b7 distance ' + Math.round(s.distance) + ' \u00b7 ' + s.ships + ' ships';
          scaleLine.style.width = Math.round(s.scaleBar.px) + 'px'; scaleText.textContent = fmt(s.scaleBar.units) + ' units';
        },
        onSelect(d) { selected.textContent = d ? 'Selected: ' + d.label + ' at (' + Math.round(d.x) + ', ' + Math.round(d.y) + ')' : 'Click a ship to select it.'; },
        onContextLost: gfx.lost, onContextRestored: gfx.restored,
        onFatal(e) { stage.append(h('p', { class: 'bf-error', role: 'alert' }, 'Drawing stopped because of an error (' + STS.guard.describe(e) + '). Reload the page to continue.')); }
      });
      bf.canvas.setAttribute('aria-describedby', 'bf-help');

      const load = () => { bf.setMap(map); bf.setShips(previewShips(map, source)); bf.select(null); };

      // ---- controls
      const sel = (id, label, options, value, onchange) => h('div', { class: 'ctl' }, h('label', { for: id }, label),
        h('select', { id, onchange: e => onchange(e.target.value) }, options.map(o => h('option', { value: o[0], selected: o[0] === value }, o[1]))));
      const check = (label, key, on) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: on, onchange: e => bf.setOptions({ [key]: e.target.checked }) }), label);
      const tilt = h('button', { type: 'button', class: 'btn btn-sm', 'aria-pressed': 'false', onclick: () => { const on = !bf.options.tilt; bf.setOptions({ tilt: on }); tilt.setAttribute('aria-pressed', String(on)); status.textContent = on ? 'Tilted view.' : 'Top-down view.'; } }, 'Tilted view');

      const countOpts = (hasFleets ? [['fleets', 'My fleets']] : []).concat([['2', '2 per side'], ['5', '5 per side'], ['10', '10 per side']]);
      const controls = h('div', { class: 'bf-controls-body' },
        sel('bf-map', 'Map', D.maps.list.map(m => [m.id, m.name]), map.id, v => { map = D.maps.byId[v]; load(); status.textContent = map.name + ' loaded.'; }),
        sel('bf-count', 'Ships', countOpts, source, v => { source = v; bf.setShips(previewShips(map, source)); bf.select(null); }),
        h('div', { class: 'ctl-row' },
          h('button', { type: 'button', class: 'btn btn-sm', onclick: () => bf.zoomBy(1 / D.view.camera.keyZoom) }, 'Zoom in'),
          h('button', { type: 'button', class: 'btn btn-sm', onclick: () => bf.zoomBy(D.view.camera.keyZoom) }, 'Zoom out'),
          h('button', { type: 'button', class: 'btn btn-sm', onclick: () => bf.fit() }, 'Fit map'),
          tilt),
        h('div', { class: 'ctl-row' }, check('Grid', 'showGrid', true), check('Deployment zones', 'showZones', true), check('Area boundaries', 'showAreas', false)));
      bar.append(
        h('h1', null, 'Battlefield preview'),
        h('a', { class: 'btn btn-link', href: backHref }, hasFleets ? 'Back' : 'Back to menu'),
        h('details', { class: 'bf-controls', open: window.innerWidth > 700 }, h('summary', null, 'Controls'), controls));
      stage.append(help, status,
        h('div', { class: 'bf-hud' }, h('div', { class: 'scale' }, scaleLine, scaleText), readout, selected));

      load();
      return 'Battlefield preview';
    },
    unmount() { if (bf) { bf.dispose(); bf = null; } }
  });
})();
