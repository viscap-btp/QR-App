#!/usr/bin/env node
/**
 * Copies the third-party browser libraries into webapp/lib so they are served
 * same-origin and precached by the service worker (needed for offline use).
 * Run after `npm install`:  npm run vendor
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'app', 'qr-app', 'webapp', 'lib');
fs.mkdirSync(out, { recursive: true });

const files = [
  ['node_modules/qrcode-generator/dist/qrcode.js', 'qrcode.js'], // QR generation (MIT)
  ['node_modules/@zxing/library/umd/index.min.js', 'zxing.min.js'], // QR decoding (Apache-2.0)
  ['node_modules/jszip/dist/jszip.min.js', 'jszip.min.js'], // bulk ZIP download (MIT/GPLv3 dual)
  ['node_modules/xlsx/dist/xlsx.full.min.js', 'xlsx.full.min.js'], // Excel import (Apache-2.0)
  ['node_modules/zxing-wasm/dist/iife/reader/index.js', 'zxing-wasm-reader.js'], // zxing-cpp WebAssembly reader (MIT) - dense QR codes
  ['node_modules/zxing-wasm/dist/reader/zxing_reader.wasm', 'zxing_reader.wasm'] // its engine, served locally (no CDN)
];

for (const [src, dst] of files) {
  const from = path.join(root, src);
  if (!fs.existsSync(from)) {
    console.error(`Missing ${src} — run npm install first`);
    process.exitCode = 1;
    continue;
  }
  fs.copyFileSync(from, path.join(out, dst));
  console.log(`vendored ${dst}`);
}
