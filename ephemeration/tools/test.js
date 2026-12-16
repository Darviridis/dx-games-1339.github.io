#!/usr/bin/env node
/* Runs the whole test suite in Node (the same file the browser runs in sts/tests.html, plus the checks that need Node: the command line tool and the release files).
   Prints the failures and exits with 1 if there are any. Used by `npm test` and by the GitHub Pages workflow. */
'use strict';
const path = require('path');
const sts = path.join(__dirname, '..', 'sts', 'js');
require(path.join(sts, 'data', 'catalog.js'));
require(path.join(sts, 'sim', 'rules.js'));
require(path.join(sts, 'tests', 'tests.js'));
const results = globalThis.STS.tests.run();
const real = results.filter(r => !r.note), failed = real.filter(r => !r.ok);
for (const f of failed) console.error('FAIL [' + f.group + '] ' + f.name + (f.detail ? '\n     ' + f.detail : ''));
console.log(real.length + ' tests, ' + failed.length + ' failed');
process.exit(failed.length ? 1 : 0);
