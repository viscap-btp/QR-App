#!/usr/bin/env node
/**
 * Rewrites the PRECACHE list in webapp/sw.js from the files that exist in webapp/
 * so every screen, library and the .wasm engine work offline. Run: npm run sw
 * Bump VERSION in sw.js for each release (or pass --version x.y.z).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const web = path.join(__dirname, '..', 'app', 'qr-app', 'webapp');
const skip = new Set(['sw.js', 'xs-app.json']);
const files = [];
(function walk(dir, rel) {
  for (const f of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, f);
    const r = rel ? rel + '/' + f : f;
    if (fs.statSync(abs).isDirectory()) walk(abs, r);
    else if (!skip.has(r)) files.push(r);
  }
})(web, '');
const swPath = path.join(web, 'sw.js');
let sw = fs.readFileSync(swPath, 'utf8');
sw = sw.replace(/var PRECACHE = \[[\s\S]*?\];/, 'var PRECACHE = ' + JSON.stringify(files, null, 2) + ';');
const v = process.argv.indexOf('--version');
if (v > 0) sw = sw.replace(/var VERSION = "[^"]*";/, `var VERSION = "qr-app-v${process.argv[v + 1]}";`);
fs.writeFileSync(swPath, sw);
console.log(`sw.js: ${files.length} files precached`);
