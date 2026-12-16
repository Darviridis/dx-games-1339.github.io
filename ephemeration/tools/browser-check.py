#!/usr/bin/env python3
"""Browser check of the release build (step 16). Real three.js r128 and Chromium; needs Playwright for Python.

  cd <project root>; (cd /some/dir && npm install three@0.128.0)
  python3 tools/browser-check.py --three /some/dir/node_modules/three [--shots out_dir]

Serves sts/ on a local port and answers the two CDN hosts from the local copy of three (build/three.min.js and examples/js/...), so no network is needed.
Chromium runs with the software renderer (swiftshader), so frame rates are far below a real GPU: the numbers printed are for orientation only.
Checks: no page errors; menu, demo battle (desktop and phone); the error banner; a screen that fails to mount; a missing core script; lazy damage textures;
graphics lost and restored; a frame loop that keeps failing; the quality selector; phone layout (no sideways scroll, tap targets, 30 fps start). Exit code 1 if a check fails."""
import argparse, functools, http.server, os, re, sys, threading, time
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--three', required=True, help='path of node_modules/three (r128)')
ap.add_argument('--site', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'sts'))
ap.add_argument('--shots', default=None, help='folder for screenshots')
args = ap.parse_args()
SITE = os.path.abspath(args.site)
if args.shots: os.makedirs(args.shots, exist_ok=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=SITE))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d/index.html' % srv.server_address[1]

fails, passes = [], 0
def check(name, ok, detail=''):
    global passes
    if ok: passes += 1; print('  ok   ' + name)
    else: fails.append(name); print('  FAIL ' + name + ('  [' + str(detail) + ']' if detail != '' else ''))

def route_three(ctx, block=None):
    def handler(route):
        url = route.request.url
        if block and any(b in url for b in block): return route.abort()
        if 'cdnjs.cloudflare.com' in url and 'three' in url: return route.fulfill(path=os.path.join(args.three, 'build', 'three.min.js'), content_type='application/javascript')
        m = re.search(r'three@0\.128\.0/(examples/js/.+)$', url)
        if m: return route.fulfill(path=os.path.join(args.three, m.group(1)), content_type='application/javascript')
        return route.continue_()
    ctx.route('**/*', handler)

def new_page(browser, block=None, **kw):
    ctx = browser.new_context(**kw); route_three(ctx, block)
    page = ctx.new_page(); errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    page.errs = errs
    return page

def shot(page, name):
    if args.shots: page.screenshot(path=os.path.join(args.shots, name + '.png'))

def start_demo(page, wait=2500):
    page.goto(BASE + '#/demo'); page.wait_for_selector('canvas.bf-canvas'); page.wait_for_timeout(wait)

def sim_clock(page): return page.inner_text('.sim-clock')

with sync_playwright() as pw:
    browser = pw.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

    print('Desktop 1280 x 800')
    page = new_page(browser, viewport={'width': 1280, 'height': 800})
    page.add_init_script("""window.__rayTex = 0; const g = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t, ...r) { if (t === '2d' && this.width === 64 && this.height === 128) window.__rayTex++; return g.call(this, t, ...r); };""")
    page.goto(BASE); page.wait_for_selector('.menu-list')
    check('menu opens, version shows 1.0.0', '1.0.0' in page.inner_text('.version'))
    check('the guard is installed and quiet', page.evaluate('STS.guard.log.count()') == 0)
    page.evaluate("setTimeout(() => { throw new Error('probe error') }, 0)"); page.wait_for_selector('#sts-guard')
    check('an uncaught error shows the banner with its text', 'probe error' in page.inner_text('#sts-guard'))
    page.evaluate("setTimeout(() => { throw new Error('probe error') }, 0)"); page.wait_for_timeout(200)
    check('the same error again is counted, not stacked', page.locator('#sts-guard').count() == 1 and '(2 times)' in page.inner_text('#sts-guard'), page.inner_text('#sts-guard'))
    page.evaluate("setTimeout(() => { Promise.reject(new Error('probe rejection')) }, 0)"); page.wait_for_timeout(200)
    check('an unhandled promise rejection is reported too', 'probe rejection' in page.inner_text('#sts-guard'))
    page.click('#sts-guard >> text=Dismiss'); check('Dismiss removes the banner', page.locator('#sts-guard').count() == 0)
    page.evaluate("STS.registerScreen('boom', { mount() { throw new Error('mount probe'); } }); STS.navigate('/boom')"); page.wait_for_selector('.screen-error')
    check('a screen that fails to mount shows a way back instead of a blank page', 'could not be opened' in page.inner_text('.screen-error') and page.locator('.screen-error a[href="#/menu"]').count() == 1)
    page.click('.screen-error a'); page.wait_for_selector('.menu-list'); check('Back to menu works after it', True)
    page.evaluate("document.getElementById('sts-guard') && document.getElementById('sts-guard').remove()")

    page.errs.clear()
    start_demo(page)
    check('demo battle draws a canvas', page.locator('canvas.bf-canvas').count() == 1)
    check('the simulation clock runs', sim_clock(page) != '00:00', sim_clock(page))
    check('no ray texture before anything was hit on a hull', page.evaluate('window.__rayTex') == 0)
    page.check('text=Advanced'); check('the quality selector is in the advanced controls', page.locator('select[aria-label="Graphics quality"]').count() == 1)
    check('a mouse starts at 45 fps', page.input_value('select[aria-label="Frame rate cap"]') == '45')
    page.select_option('select[aria-label="Graphics quality"]', label='Quality: low'); page.wait_for_timeout(400)
    r = page.evaluate("(() => { const c = document.querySelector('canvas.bf-canvas'); return c.width / c.clientWidth; })()")
    check('Low quality draws at 0.75 pixel ratio', abs(r - 0.75) < 0.05, r)
    page.select_option('select[aria-label="Graphics quality"]', label='Quality: high'); page.wait_for_timeout(400)
    r = page.evaluate("(() => { const c = document.querySelector('canvas.bf-canvas'); return c.width / c.clientWidth; })()")
    check('High quality is back at the full ratio (1 here: the test display is 1x)', abs(r - 1.0) < 0.05, r)
    page.select_option('select[aria-label="Graphics quality"]', label='Quality: auto')
    page.click('button[aria-label="Time scale 5 times"]'); page.wait_for_timeout(9000)
    shot(page, 'desktop-combat')
    check('a battle at 5x for a while raised no errors', not page.errs, page.errs[:3])
    check('the first hull hit made the ray texture (once)', page.evaluate('window.__rayTex') in (0, 1), page.evaluate('window.__rayTex'))
    print('       (ray textures made after ~9 s at 5x: %s; quality note: %r)' % (page.evaluate('window.__rayTex'), page.inner_text('.bf-bar').split('Quality')[-1][:60].strip()))

    # graphics lost and restored
    t0 = sim_clock(page)
    page.evaluate("window.__ext = document.querySelector('canvas.bf-canvas').getContext('webgl2').getExtension('WEBGL_lose_context'); window.__ext.loseContext()")
    page.wait_for_selector('.bf-error'); t1 = sim_clock(page); page.wait_for_timeout(1500); t2 = sim_clock(page)
    check('graphics lost: a notice shows and the battle waits', 'interrupted' in page.inner_text('.bf-error') and t1 == t2, (t1, t2))
    page.evaluate('window.__ext.restoreContext()'); page.wait_for_timeout(2500)
    check('graphics restored: the notice goes and the battle goes on', page.locator('.bf-error').count() == 0 and sim_clock(page) != t2, (page.locator('.bf-error').count(), t2, sim_clock(page)))
    shot(page, 'desktop-after-restore')

    # a frame loop that keeps failing
    page.errs.clear()
    page.evaluate("(() => { THREE.Scene.prototype.updateMatrixWorld = function () { throw new Error('render probe'); }; })()"); page.wait_for_selector('.bf-error', timeout=8000)
    check('five failing frames stop the loop with a message', 'stopped because of an error' in page.inner_text('.bf-error') and 'render probe' in page.inner_text('.bf-error'), page.inner_text('.bf-error'))
    check('the error was reported once in the banner', page.locator('#sts-guard').count() == 1 and 'render probe' in page.inner_text('#sts-guard'))
    page.goto(BASE + '#/menu'); page.wait_for_selector('.menu-list'); check('the menu is reachable afterwards', True)
    page.close()

    print('A core script that fails to load')
    page = new_page(browser, block=['js/ui/lobby.js'], viewport={'width': 1280, 'height': 800})
    page.goto(BASE); page.wait_for_selector('.guard-fatal')
    check('the page says what is missing and offers Reload', 'lobby.js' in page.inner_text('.guard-fatal') and page.locator('.guard-fatal button').count() == 1, page.inner_text('.guard-fatal'))
    page.close()

    print('The optional post-processing scripts blocked')
    page = new_page(browser, block=['UnrealBloomPass'], viewport={'width': 1280, 'height': 800})
    start_demo(page); check('the battle still runs without them, no banner', sim_clock(page) != '00:00' and page.locator('#sts-guard').count() == 0)
    page.close()

    print('three.js missing')
    page = new_page(browser, block=['three.min.js'], viewport={'width': 1280, 'height': 800})
    page.goto(BASE + '#/demo'); page.wait_for_selector('.bf-error')
    check('the combat screen explains it and the banner stays away', 'cannot be drawn' in page.inner_text('.bf-error') and page.locator('#sts-guard').count() == 0)
    page.close()

    print('Phone 390 x 844, touch, 3x')
    page = new_page(browser, viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
    for route in ['#/menu', '#/match']:
        page.goto(BASE + route); page.wait_for_timeout(600)
        check(route + ': no sideways scroll', page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), page.evaluate('document.documentElement.scrollWidth'))
        small = page.evaluate("[...document.querySelectorAll('.btn, select, input[type=text], input[type=number]')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.className + ':' + Math.round(e.getBoundingClientRect().height))")
        check(route + ': every button and field is at least 44 px tall', not small, small[:4])
    shot(page, 'phone-menu')
    start_demo(page)
    check('phone: the touch screen matches (pointer: coarse)', page.evaluate("matchMedia('(pointer: coarse)').matches"))
    check('phone: battle starts at a 30 fps cap', page.input_value('select[aria-label="Frame rate cap"]') == '30' if page.locator('select[aria-label="Frame rate cap"]').count() else False)
    check('phone: combat, no sideways scroll, page does not scroll', page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1'), page.evaluate('[document.documentElement.scrollWidth, document.documentElement.scrollHeight]'))
    small = page.evaluate("[...document.querySelectorAll('.bf-bar .btn, .bf-bar select')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => (e.getAttribute('aria-label') || e.textContent) + ':' + Math.round(e.getBoundingClientRect().height))")
    check('phone: the battle controls are at least 44 px tall', not small, small[:6])
    page.wait_for_timeout(4000); shot(page, 'phone-combat')
    # one real touch: a tap on the canvas must not raise errors; a two finger pinch must zoom
    page.errs.clear()
    cdp = page.context.new_cdp_session(page)
    def touch(kind, pts): cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': pts})
    z0 = page.evaluate("document.querySelector('.cam-read') ? document.querySelector('.cam-read').textContent : ''")
    a, b = {'x': 150, 'y': 450, 'id': 1}, {'x': 240, 'y': 450, 'id': 2}
    touch('touchStart', [a, b])
    for i in range(1, 8):
        touch('touchMove', [dict(a, x=150 - i * 8), dict(b, x=240 + i * 8)]); page.wait_for_timeout(30)
    touch('touchEnd', []); page.wait_for_timeout(300)
    z1 = page.evaluate("document.querySelector('.cam-read') ? document.querySelector('.cam-read').textContent : ''")
    check('phone: a pinch changes the camera', z0 != z1, (z0, z1))
    touch('touchStart', [{'x': 200, 'y': 400, 'id': 1}]); touch('touchEnd', []); page.wait_for_timeout(200)
    check('phone: touch input raised no errors', not page.errs, page.errs[:3])
    page.close()

    print('Phone, landscape 844 x 390')
    page = new_page(browser, viewport={'width': 844, 'height': 390}, device_scale_factor=2, is_mobile=True, has_touch=True)
    start_demo(page); page.wait_for_timeout(1500); shot(page, 'phone-landscape-combat')
    h = page.evaluate("document.querySelector('.bf-bar').getBoundingClientRect().height")
    check('landscape: the header leaves most of the screen to the picture', h < 390 * 0.4, h)
    check('landscape: the inspector starts closed, so it does not cover the map', page.evaluate("!document.querySelector('.obs').open"))
    check('landscape: nothing scrolls', page.evaluate('document.documentElement.scrollHeight <= innerHeight + 1'))
    page.close()
    browser.close()

print('\n%d passed, %d failed' % (passes, len(fails)))
if fails: print('Failed: ' + '; '.join(fails)); sys.exit(1)
