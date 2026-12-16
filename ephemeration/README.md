# Space Tactical Simulator

A tactical space combat game that runs in the browser. Build a fleet within a points budget, set each craft's orders, deploy the fleet on a map, then watch the two sides fight on their own. Plain HTML, CSS and JavaScript: no build step, no install. The 3D view uses [three.js](https://threejs.org/) r128, loaded from a CDN.

## Play

- **Online:** once GitHub Pages is set up (see below) the game is at `https://<your-user>.github.io/<repository>/`.
- **Locally:** open `sts/index.html` in a browser (it works from `file://`), or serve the folder: `npm run serve` and open <http://localhost:8080>.
- The first screen is the menu. **Launch Demo** starts a ready-made battle at once. **Launch Match** takes you through match setup, building each fleet, deploying it, and the battle. **Game Balance** downloads, uploads or resets the numbers the game runs on.

A browser with WebGL is needed for the 3D view (any current Chrome, Edge, Firefox or Safari; phones and tablets included). Without WebGL, or if three.js cannot be loaded, the screens that need it say so, and fleet building and placement still work with their fields and buttons.

### Controls

| | Mouse and keyboard | Touch |
|---|---|---|
| Look around | drag; Shift-drag or right-drag slides the map | drag |
| Zoom | mouse wheel, `+` / `-`, `0` fits the whole map | pinch |
| Fly (free camera) | `W A S D` (slide), `Q E` | |
| Select a craft | click it, or choose it in the inspector list | tap it |
| Deployment | drag a craft; with one selected the arrow keys move it (Shift: five times as far) | drag a craft; drag empty space to pan |
| Battle | Pause, time scale 0.5x to 5x, Restart, camera views, inspector and combat log | same |

The **Advanced** box in the battle header adds the frame rate cap, the graphics quality, the camera position fields (and a saved start pose for each map) and live battle statistics.

## Performance

The battle asks for 45 frames a second (30 on a touch screen, to spare battery). If the average frame time stays well above that for about two seconds, the **quality governor** (`sts/js/view/perf.js`, numbers in `view.perf` of `js/data/catalog.js`) lowers the quality by one level: lower drawing resolution, fewer particles, lens distortion off from "low". It never raises the quality by itself; **Advanced > Quality** pins a level or goes back to automatic. Damage textures are built when first needed, and the particle pools, projectile slots, wreckage and blast counts are fixed at start, so a long battle does not grow in memory.

## When something goes wrong

- An uncaught error, a rejected promise or a screen that fails to open shows a banner or an error screen with **Back to menu** and **Reload**; nothing fails silently (`STS.guard.log.entries()` in the browser console lists them).
- If the browser takes the graphics away (a GPU reset, a phone switching apps), the battle pauses with a notice and continues when the graphics return.
- If drawing itself keeps failing, the battle stops with the error text instead of spinning.
- If a game script cannot be loaded, the page says which one.

## Project layout

```
sts/        the game (this folder is what GitHub Pages serves)
  index.html, tests.html, css/, favicon.svg
  js/core   namespace, router, error guard        js/data  frozen game data (hulls, weapons, maps, balance)
  js/sim    the simulation: pure, seeded, no DOM  js/view  three.js drawing and effects
  js/ui     the screens                           js/tests the test suite
tools/      test.js (npm test), balance.js (headless battles), load.js, browser-check.py
docs/       documentation.md (the game design spec), PLAN.md (decisions and step history), balance/, reference/
HANDOFF.md  notes for whoever continues the work
```

The simulation never touches the DOM, three.js, `Math.random` or the clock; every roll comes from the seeded world, so a battle with the same seed always plays out the same way. The drawing only reads the world and its events.

## Tests and tools

- `npm test` runs the 650+ tests in Node (about 2 seconds). The same file runs in the browser at `sts/tests.html`.
- `node tools/balance.js --help` simulates many battles without drawing (AI against AI, fleet against fleet, price checks) and can apply a Game Balance file.
- `python3 tools/browser-check.py --three <path to node_modules/three>` drives real Chromium through the menu, a battle, the error paths, lost graphics and a phone-sized touch screen. It needs Playwright for Python and `npm install three@0.128.0` somewhere; it answers the CDN requests from that local copy.

## Publish on GitHub Pages

1. Push the repository to GitHub (the branch must be `main`, or edit `.github/workflows/pages.yml`).
2. In the repository: **Settings > Pages > Build and deployment > Source: GitHub Actions**.
3. Push to `main`. The workflow in `.github/workflows/pages.yml` runs `npm test` and, if it passes, publishes the `sts/` folder. The address appears in the workflow run and under Settings > Pages.

All paths in the game are relative, so it works from a project address (`/<repository>/`) as well as from a custom domain. `sts/.nojekyll` is there so Pages serves the files as they are. The three.js files come from `cdnjs.cloudflare.com` and `cdn.jsdelivr.net`; to run without internet, copy `three.min.js` and the post-processing scripts (`examples/js/...` of the `three@0.128.0` package) into `sts/` and change the script tags in `sts/index.html`.

## Known limits

The open design questions and findings are listed in `HANDOFF.md` ("Known open findings") and in the spec's section 13. Two worth knowing: about 3% to 7% of AI-against-AI fights end at the one-hour cap because a craft that only follows commands can lose its commander and then idles for ever; and the Medium Cannon can never reach a hit chance above 29.4% against a Firefly. The Glossary and 3D Testing Scene menu entries are placeholders.

## License

No license file is included. Add one before making the repository public.
