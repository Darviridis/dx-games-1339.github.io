/* Error guard (step 16). Loaded first, before anything else, so a failure anywhere still reaches the player as a plain message instead of a silent dead page.
   It never changes game behaviour: it listens for uncaught errors, unhandled promise rejections and scripts that fail to load, keeps a short log, and shows one
   dismissible banner (role="alert") with the way out: Back to menu, Reload.

   STS.guard.describe(x) -> string        one line of text for anything that was thrown (an Error, a string, an object with a message, anything else)
   STS.guard.isBenign(text) -> bool       browser noise that is not worth a banner (ResizeObserver loop notices, the opaque "Script error." of other origins)
   STS.guard.createLog(max?)              { add(text, source, nowMs) -> true when it is new (false: the same text again within `quiet` ms, only counted), entries(), count(), clear() }
   STS.guard.report(err, source)          log it, show the banner (a repeat only raises the counter in the banner)
   STS.guard.fatal(message)               replace the whole page with the message (the game cannot start at all) and set STS.guard.failed (main.js then does not start the router)
   STS.guard.install(win?)                attach the listeners (done once, at the end of this file, in a browser)
   STS.guard.log                          the log of this page visit (tests and bug reports: STS.guard.log.entries())
   STS.guard.expectedOptional(url) -> bool  a script that the game can do without (the post-processing examples of three.js) */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const MAX_TEXT = 300, QUIET_MS = 5000;

  function describe(x) {
    let text;
    if (x == null) text = 'Unknown error';
    else if (typeof x === 'string') text = x;
    else if (typeof x === 'object' && typeof x.message === 'string') text = (x.name && x.name !== 'Error' ? x.name + ': ' : '') + x.message;
    else { try { text = String(x); } catch (e) { text = 'Unknown error'; } }
    text = text.replace(/\s+/g, ' ').trim() || 'Unknown error';
    return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT - 1) + '\u2026' : text;
  }

  const BENIGN = [/^ResizeObserver loop/i, /^Script error\.?$/i];
  const isBenign = text => BENIGN.some(r => r.test(String(text || '').trim()));

  /** A short log that merges bursts: the same text inside `quiet` ms is counted on its entry, not added again. */
  function createLog(max, quiet) {
    const keep = max || 20, gap = quiet === undefined ? QUIET_MS : quiet, list = [];
    return {
      add(text, source, now) {
        const t = now === undefined ? Date.now() : now;
        const last = list[list.length - 1];
        if (last && last.text === text && t - last.at < gap) { last.repeats++; last.at = t; return false; }
        list.push({ text, source: source || '', at: t, repeats: 1 });
        while (list.length > keep) list.shift();
        return true;
      },
      entries: () => list.map(e => Object.assign({}, e)),
      count: () => list.reduce((n, e) => n + e.repeats, 0),
      clear() { list.length = 0; }
    };
  }

  const log = createLog(20);
  const optionalPattern = /three@[\d.]+\/examples\/js\//;
  const expectedOptional = url => optionalPattern.test(String(url || ''));

  // ------------------------------------------------------------ the banner (browser only)
  let banner = null, bannerText = null;
  function el(tag, attrs, text) {
    const e = document.createElement(tag);
    for (const k of Object.keys(attrs || {})) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }
  function showBanner(text, repeats) {
    if (typeof document === 'undefined' || !document.body) return;
    const shown = 'Something went wrong: ' + text + (repeats > 1 ? ' (' + repeats + ' times)' : '');
    if (banner && banner.isConnected) { bannerText.textContent = shown; return; }
    banner = el('div', { id: 'sts-guard', role: 'alert', class: 'guard-banner' });
    bannerText = el('p', { class: 'guard-text' }, shown);
    const row = el('div', { class: 'guard-actions' });
    const menu = el('a', { class: 'btn btn-sm', href: '#/menu' }, 'Back to menu');
    const reload = el('button', { type: 'button', class: 'btn btn-sm' }, 'Reload');
    const close = el('button', { type: 'button', class: 'btn btn-sm btn-link' }, 'Dismiss');
    reload.addEventListener('click', () => root.location.reload());
    close.addEventListener('click', () => { banner.remove(); banner = null; });
    menu.addEventListener('click', () => { if (banner) { banner.remove(); banner = null; } });
    row.append(menu, reload, close);
    banner.append(bannerText, row);
    document.body.append(banner);
  }

  function report(err, source) {
    const text = describe(err);
    if (isBenign(text)) return;
    const isNew = log.add(text, source);
    if (root.console && root.console.error && isNew) root.console.error('[sts' + (source ? ' ' + source : '') + ']', err);
    const last = log.entries().pop();
    showBanner(text, last ? last.repeats : 1);
  }

  function fatal(message) {
    guard.failed = true;
    log.add(describe(message), 'fatal');
    if (typeof document === 'undefined') return;
    const app = document.getElementById('app') || document.body;
    const box = el('section', { class: 'screen guard-fatal', role: 'alert' });
    box.append(el('h1', {}, 'The game could not start'), el('p', {}, describe(message)));
    const reload = el('button', { type: 'button', class: 'btn btn-primary' }, 'Reload');
    reload.addEventListener('click', () => root.location.reload());
    box.append(reload);
    app.replaceChildren(box);
  }

  function install(win) {
    const w = win || root;
    if (!w.addEventListener || w.__stsGuard) return;
    w.__stsGuard = true;
    w.addEventListener('error', ev => {
      const t = ev.target;
      if (t && t !== w && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {     // a resource that did not load (capture phase: these events do not bubble)
        const url = t.src || t.href || '';
        if (expectedOptional(url)) { if (w.console) w.console.warn('Optional script not loaded:', url); return; }
        if (/three(\.min)?\.js/.test(url)) { log.add('three.js did not load', 'script'); return; }   // the screens that need it say so themselves
        const name = String(url).split('/').slice(-2).join('/');
        fatal('Part of the game could not be loaded (' + name + '). Check the connection and reload the page.');
        return;
      }
      report(ev.error || ev.message, 'error');
    }, true);
    w.addEventListener('unhandledrejection', ev => report(ev.reason, 'promise'));
  }

  const guard = STS.guard = { describe, isBenign, createLog, report, fatal, install, log, expectedOptional, failed: false };
  if (typeof window !== 'undefined' && root === window) install(window);
})(typeof globalThis !== 'undefined' ? globalThis : window);
