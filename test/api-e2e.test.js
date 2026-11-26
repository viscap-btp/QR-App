#!/usr/bin/env node
/**
 * End-to-end API tests against a running backend (npm run dev, then npm run test:api).
 * Covers the server side of mandatory tests 1-12 from the project brief.
 * BASE env var overrides the URL (default http://localhost:4004).
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');

const BASE = process.env.BASE || 'http://localhost:4004';
const auth = (u) => 'Basic ' + Buffer.from(`${u}:${u}`).toString('base64');
let passed = 0;
let failed = 0;

async function call(user, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(user ? { authorization: auth(user) } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* binary */ }
  const value = json && typeof json.value === 'string' ? (() => { try { return JSON.parse(json.value); } catch (e) { return json.value; } })() : json && json.value;
  return { status: res.status, json, value, text, res };
}
const action = (user, name, body) => call(user, 'POST', `/odata/v4/qr/${name}`, body);
const fn = (user, name, args) => call(user, 'GET', `/odata/v4/qr/${name}(${Object.entries(args || {}).map(([k, v]) => `${k}=${typeof v === 'string' ? `'${encodeURIComponent(v)}'` : v}`).join(',')})`);

async function test(name, f) {
  try {
    await f();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n      ${e.message}`);
  }
}

// a tiny valid PDF
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

(async () => {
  console.log(`QR API end-to-end tests against ${BASE}\n`);
  let newQr;

  await test('Generate QR (desktop) returns unique id + stable URL', async () => {
    const r = await action('admin', 'generateQR', { category: 'MACHINE', data: JSON.stringify({ name: 'Test Ultrasound', manufacturer: 'Acme', serialNumber: 'SN-T-' + Date.now() }) });
    assert.strictEqual(r.status, 200, r.text);
    newQr = r.value.qr;
    assert.match(newQr.qrId, /^QR-EQP-\d+$/);
    assert.ok(newQr.url.endsWith('/qr/' + newQr.qrId));
    assert.strictEqual(newQr.status, 'Active');
  });

  await test('Viewer cannot generate QR codes (403)', async () => {
    const r = await action('viewer', 'generateQR', { category: 'MACHINE', data: '{"name":"x"}' });
    assert.strictEqual(r.status, 403);
  });

  await test('Test 1/2: QR URL from any device redirects to the same record', async () => {
    const r = await fetch(`${BASE}/qr/${newQr.qrId}`, { redirect: 'manual' });
    assert.strictEqual(r.status, 302);
    assert.ok(r.headers.get('location').includes(`#/qr/${newQr.qrId}`));
    const res = await action('tech', 'resolveQR', { raw: newQr.url, method: 'camera', device: 'Android test' });
    assert.strictEqual(res.value.qrId, newQr.qrId);
    assert.strictEqual(res.value.code, 'OK');
  });

  await test('Resolve by equipment ID, serial number and lower-case qrId', async () => {
    for (const raw of ['EQP-10001', 'SN-MRI-77821', 'qr-eqp-10001']) {
      const r = await action('viewer', 'resolveQR', { raw, method: 'manual' });
      assert.strictEqual(r.value.qrId, 'QR-EQP-10001', raw);
    }
  });

  await test('Test 9: invalid and unknown QR give meaningful codes', async () => {
    const a = await action('tech', 'resolveQR', { raw: 'https://evil.example.com/x', method: 'camera' });
    assert.strictEqual(a.value.code, 'INVALID');
    const b = await action('tech', 'resolveQR', { raw: 'QR-EQP-99999', method: 'camera' });
    assert.strictEqual(b.value.code, 'UNKNOWN');
  });

  await test('Test 11a: repeated scans within 5 s are counted once', async () => {
    const before = (await fn('admin', 'snapshot', { qrId: 'QR-EQP-10002' })).value.qr.scanCount;
    await action('tech', 'resolveQR', { raw: 'QR-EQP-10002', method: 'webcam' });
    const second = await action('tech', 'resolveQR', { raw: 'QR-EQP-10002', method: 'webcam' });
    assert.strictEqual(second.value.duplicateScan, true);
    const after = (await fn('admin', 'snapshot', { qrId: 'QR-EQP-10002' })).value.qr.scanCount;
    assert.strictEqual(after, before + 1);
  });

  const subId = crypto.randomUUID();
  await test('Test 4: submit information, re-read, it is stored against the QR', async () => {
    const payload = { clientSubmissionId: subId, qrId: 'QR-EQP-10001', submissionType: 'Inspection', baseVersion: 1, source: 'online',
      fields: [{ name: 'condition', label: 'Condition', value: 'Good' }], inspection: { inspectionDate: '2026-11-20', condition: 'Good', technician: 'tech', nextInspectionDate: '2027-05-20' }, remarks: 'All OK' };
    const r = await action('tech', 'submit', { payload: JSON.stringify(payload) });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.value.result, 'Created');
    const snap = (await fn('viewer', 'snapshot', { qrId: 'QR-EQP-10001' })).value;
    assert.ok(snap.submissions.some((s) => s.clientSubmissionId === subId && s.fields.length === 1));
    assert.ok(snap.inspections.some((i) => i.submission_ID === r.value.ID));
  });

  await test('Test 11b: replaying the same submission is idempotent (no duplicate)', async () => {
    const payload = { clientSubmissionId: subId, qrId: 'QR-EQP-10001', submissionType: 'Inspection' };
    const r = await action('tech', 'submit', { payload: JSON.stringify(payload) });
    assert.strictEqual(r.value.result, 'Duplicate');
    const subs = (await call('admin', 'GET', `/odata/v4/qr/Submissions?$filter=clientSubmissionId eq '${subId}'`)).json.value;
    assert.strictEqual(subs.length, 1);
  });

  let docId;
  const clientDocId = crypto.randomUUID();
  await test('Test 5: upload PDF linked to submission, download it as another user', async () => {
    const r = await action('tech', 'uploadDocument', { qrId: 'QR-EQP-10001', clientDocumentId: clientDocId, clientSubmissionId: subId, fileName: 'inspection.pdf', mimeType: 'application/pdf', docType: 'Report', contentBase64: PDF.toString('base64') });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.value.linkedSubmission, true);
    docId = r.value.ID;
    const dl = await fetch(`${BASE}/odata/v4/qr/Documents(${docId})/content`, { headers: { authorization: auth('viewer') } });
    assert.strictEqual(dl.status, 200);
    const buf = Buffer.from(await dl.arrayBuffer());
    assert.ok(buf.equals(PDF), 'downloaded bytes differ');
  });

  await test('Document upload replay is idempotent', async () => {
    const r = await action('tech', 'uploadDocument', { qrId: 'QR-EQP-10001', clientDocumentId: clientDocId, fileName: 'inspection.pdf', mimeType: 'application/pdf', contentBase64: PDF.toString('base64') });
    assert.strictEqual(r.value.result, 'Duplicate');
  });

  await test('Upload validation: disallowed type and spoofed content are rejected', async () => {
    const a = await action('tech', 'uploadDocument', { qrId: 'QR-EQP-10001', clientDocumentId: crypto.randomUUID(), fileName: 'x.exe', contentBase64: 'TVqQAAMAAAAEAAAA' });
    assert.strictEqual(a.status, 415);
    const b = await action('tech', 'uploadDocument', { qrId: 'QR-EQP-10001', clientDocumentId: crypto.randomUUID(), fileName: 'fake.pdf', contentBase64: Buffer.from('MZ not a pdf').toString('base64') });
    assert.strictEqual(b.status, 415);
  });

  await test('Test 10: inactive QR can be viewed but blocks submissions/uploads', async () => {
    const r = await action('tech', 'resolveQR', { raw: 'QR-EQP-10003', method: 'camera' });
    assert.strictEqual(r.value.code, 'INACTIVE');
    assert.strictEqual(r.value.canSubmit, false);
    const s = await action('tech', 'submit', { payload: JSON.stringify({ clientSubmissionId: crypto.randomUUID(), qrId: 'QR-EQP-10003' }) });
    assert.strictEqual(s.status, 422);
  });

  await test('Test 6/8: offline submission replays later and is flagged when the QR changed meanwhile', async () => {
    const cur = (await fn('admin', 'snapshot', { qrId: 'QR-EQP-10002' })).value.qr.version;
    await action('admin', 'updateMaster', { qrId: 'QR-EQP-10002', baseVersion: cur, data: JSON.stringify({ location: 'Block B' }) });
    const r = await action('tech', 'submit', { payload: JSON.stringify({ clientSubmissionId: crypto.randomUUID(), qrId: 'QR-EQP-10002', source: 'offline', baseVersion: cur, submissionType: 'General', remarks: 'captured offline' }) });
    assert.strictEqual(r.value.result, 'Created');
    assert.strictEqual(r.value.conflict, true);
  });

  await test('Test 12: two admins editing the same record -> second gets 409 conflict', async () => {
    const v = (await fn('admin', 'snapshot', { qrId: 'QR-EQP-10001' })).value.qr.version;
    const a = await action('admin', 'updateMaster', { qrId: 'QR-EQP-10001', baseVersion: v, data: JSON.stringify({ location: 'Room 1' }) });
    assert.strictEqual(a.status, 200, a.text);
    const b = await action('admin', 'updateMaster', { qrId: 'QR-EQP-10001', baseVersion: v, data: JSON.stringify({ location: 'Room 2' }) });
    assert.strictEqual(b.status, 409);
  });

  await test('Offline generation: reserved id registers once, replay is idempotent', async () => {
    const res = await action('admin', 'reserveIds', { category: 'EQUIP', count: 1 });
    const id = res.value[0].qrId;
    const data = JSON.stringify({ name: 'Offline Defibrillator', reservedQrId: id });
    const a = await action('admin', 'generateQR', { category: 'EQUIP', data });
    assert.strictEqual(a.value.qr.qrId, id);
    assert.strictEqual(a.value.qr.status, 'Active');
    const b = await action('admin', 'generateQR', { category: 'EQUIP', data });
    assert.strictEqual(b.value.result, 'Duplicate');
  });

  await test('Offline scan events replay idempotently', async () => {
    const ev = [{ id: crypto.randomUUID(), qrId: 'QR-EQP-10001', scannedAt: new Date().toISOString(), method: 'camera' }];
    const a = await action('tech', 'syncScans', { events: JSON.stringify(ev) });
    assert.strictEqual(a.value.results[0].result, 'Created');
    const b = await action('tech', 'syncScans', { events: JSON.stringify(ev) });
    assert.strictEqual(b.value.results[0].result, 'Duplicate');
  });

  await test('Bulk generation creates many, reports bad rows without aborting', async () => {
    const rows = [{ name: 'Bulk A', serialNumber: 'B-1' }, { name: '' }, { name: 'Bulk C', purchaseDate: 45000 }];
    const r = await action('admin', 'bulkGenerate', { category: 'MACHINE', rows: JSON.stringify(rows) });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.value.created.length, 2);
    assert.strictEqual(r.value.errors.length, 1);
  });

  await test('Lifecycle: invalid transition rejected, deactivate + reactivate audited', async () => {
    const bad = await action('admin', 'changeStatus', { qrId: 'QR-EQP-10002', status: 'Generated', reason: 'test' });
    assert.strictEqual(bad.status, 422);
    assert.strictEqual((await action('admin', 'changeStatus', { qrId: 'QR-EQP-10002', status: 'Inactive', reason: 'repair' })).status, 200);
    assert.strictEqual((await action('admin', 'changeStatus', { qrId: 'QR-EQP-10002', status: 'Active', reason: 'back' })).status, 200);
    const snap = (await fn('admin', 'snapshot', { qrId: 'QR-EQP-10002' })).value;
    assert.ok(snap.statusHistory.filter((h) => h.action === 'StatusChange').length >= 2);
  });

  await test('Regenerate keeps the same identity and URL path', async () => {
    const r = await action('admin', 'regenerate', { qrId: 'QR-EQP-10001', reason: 'label damaged' });
    assert.strictEqual(r.value.qr.qrId, 'QR-EQP-10001');
    assert.ok(r.value.qr.printVersion >= 2);
    assert.ok(r.value.qr.url.endsWith('/qr/QR-EQP-10001'));
  });

  await test('Public endpoint exposes only whitelisted fields, no login', async () => {
    const r = await call(null, 'GET', `/odata/v4/public/publicInfo(qrId='QR-EQP-10001')`);
    assert.strictEqual(r.status, 200);
    assert.ok(!('serialNumber' in r.value) && !('warrantyInfo' in r.value));
    const anon = await call(null, 'GET', `/odata/v4/qr/QRCodes`);
    assert.strictEqual(anon.status, 401);
  });

  await test('Dashboard and analytics respond', async () => {
    const d = await fn('viewer', 'dashboard');
    assert.ok(d.value.total > 0);
    const a = await fn('viewer', 'analytics', { days: 7 });
    assert.strictEqual(a.value.series.length, 7);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
