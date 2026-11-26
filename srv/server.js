'use strict';
/**
 * Custom bootstrap:
 *  - /qr/:qrId  -> the stable URL encoded inside every printed QR code.
 *                  Redirects into the Fiori app's detail route, so a phone's native camera works too.
 *  - /           -> app launch page
 *  - Back-fills QR URLs for seeded records.
 */
const cds = require('@sap/cds');
const { qrUrl } = require('./lib/util');

// Where the Fiori app lives. Locally CAP serves it from app/qr-app/webapp; on SAP BTP it is in the
// HTML5 Application Repository behind the approuter (QR_APP_PATH=/qrapp/index.html, set in mta.yaml).
const APP = process.env.QR_APP_PATH || '/qr-app/webapp/index.html';
const LOCAL_APP_PREFIX = '/qr-app/webapp';

cds.on('bootstrap', (app) => {
  // The UI calls the backend with app-relative URLs (needed for the HTML5 repo). Locally the app sits
  // under /qr-app/webapp/: CAP itself redirects /qr-app/webapp/odata/... to /odata/...; health is mapped here.
  app.get(LOCAL_APP_PREFIX + '/health', (_req, res) => res.json({ status: 'UP', time: new Date().toISOString() }));
  // The Fiori app handles sign-in itself. Suppress the browser's native Basic-auth popup for app
  // requests (it would block the page), keep it for direct API calls from tools like curl/Postman.
  app.use((req, res, next) => {
    if (req.get('x-requested-with') === 'XMLHttpRequest') {
      const set = res.setHeader.bind(res);
      res.setHeader = (name, value) => (String(name).toLowerCase() === 'www-authenticate' ? res : set(name, value));
    }
    // basic hardening headers (clickjacking / MIME sniffing)
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.get('/qr/:qrId', (req, res) => {
    const id = String(req.params.qrId || '').toUpperCase();
    if (!/^QR-[A-Z0-9]{2,10}-[A-Z0-9]{3,20}$/.test(id)) return res.status(400).send('Invalid QR code');
    res.redirect(302, `${APP}#/qr/${encodeURIComponent(id)}?src=url`);
  });
  app.get('/', (_req, res) => res.redirect(APP));
  app.get('/health', (_req, res) => res.json({ status: 'UP', time: new Date().toISOString() }));
});

cds.on('served', async () => {
  try {
    const { QRCode } = cds.entities('qr.db');
    const missing = await SELECT.from(QRCode).columns('qrId').where({ url: null });
    for (const r of missing) await UPDATE(QRCode, r.qrId).with({ url: qrUrl(r.qrId) });
  } catch (e) {
    cds.log('qr').warn('URL back-fill skipped:', e.message);
  }
});

module.exports = cds.server;
