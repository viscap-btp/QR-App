'use strict';
const cds = require('@sap/cds');
const { submit, syncScans } = require('./sync-service');
const { uploadDocument } = require('./document-service');
const { TRANSITIONS, ALLOWED_STATUS, qrUrl, parseRaw, json, parseJson, userOf } = require('./lib/util');

const SCAN_DEDUP_MS = 5000; // same user + same QR within 5s counts as one scan

const EQUIP_FIELDS = ['name', 'manufacturer', 'model', 'serialNumber', 'description', 'location', 'department', 'purchaseDate', 'installationDate', 'warrantyUntil', 'warrantyInfo'];
const PRODUCT_FIELDS = ['name', 'manufacturer', 'model', 'serialNumber', 'description', 'location', 'department', 'purchaseDate', 'warrantyInfo'];
const DATE_FIELDS = ['purchaseDate', 'installationDate', 'warrantyUntil'];

function pick(src, fields) {
  const o = {};
  for (const f of fields) {
    if (src[f] === undefined || src[f] === '') continue;
    let v = src[f];
    if (DATE_FIELDS.includes(f)) v = normDate(v);
    else v = String(v).slice(0, f === 'description' ? 1000 : 500);
    if (v !== null) o[f] = v;
  }
  return o;
}

function normDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    // Excel serial date
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return isNaN(d) ? null : d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
}

module.exports = class QRService extends cds.ApplicationService {
  async init() {
    const db = cds.entities('qr.db');
    const { QRCode, QRCategory, Equipment, Product, QRScanHistory, QRSubmission, QRSubmissionField, QRDocument, QRInspection, QRMaintenance, QRStatusHistory, QRAccessLog, QRSyncLog, AuditLog } = db;

    // ------------------------------------------------------------ helpers
    const nextQrId = async (cat) => {
      // optimistic sequence increment with retry (safe under concurrency)
      for (let i = 0; i < 10; i++) {
        const c = await SELECT.one.from(QRCategory).columns('nextSequence', 'prefix').where({ code: cat.code });
        const seq = c.nextSequence || 1;
        const n = await UPDATE(QRCategory).set({ nextSequence: seq + 1 }).where({ code: cat.code, nextSequence: seq });
        if (n === 1) return { qrId: `QR-${c.prefix}-${seq}`, itemId: `${c.prefix}-${seq}` };
      }
      throw new Error('Could not allocate a QR sequence, please retry');
    };

    const createOne = async (req, cat, data) => {
      const user = userOf(req);
      let qrId, itemId, reserved = null;
      if (data.reservedQrId) {
        // registration of an identifier reserved earlier and used for offline generation
        reserved = await SELECT.one.from(QRCode).where({ qrId: String(data.reservedQrId).toUpperCase() });
        if (!reserved) throw Object.assign(new Error(`Reserved QR ${data.reservedQrId} not found`), { code: 404 });
        if (reserved.category_code !== cat.code) throw Object.assign(new Error(`Reserved QR ${reserved.qrId} belongs to category ${reserved.category_code}`), { code: 400 });
        if (reserved.status !== 'Generated' || reserved.equipment_ID || reserved.product_ID) {
          // replay of an already completed registration -> idempotent success
          throw Object.assign(new Error('ALREADY_REGISTERED'), { code: 200, qrId: reserved.qrId });
        }
        qrId = reserved.qrId;
        itemId = qrId.replace(/^QR-/, '');
      } else {
        ({ qrId, itemId } = await nextQrId(cat));
        if (await SELECT.one.from(QRCode).columns('qrId').where({ qrId })) throw Object.assign(new Error(`Duplicate QR identifier ${qrId}`), { code: 409 });
      }

      const isProduct = cat.itemType === 'Product';
      let equipment_ID = null;
      let product_ID = null;
      let name = data.name;
      if (isProduct) {
        const productId = (data.productId || itemId).trim();
        const exists = await SELECT.one.from(Product).columns('ID').where({ productId });
        if (exists) {
          const taken = await SELECT.one.from(QRCode).columns('qrId').where({ product_ID: exists.ID, status: { '!=': 'Archived' } });
          if (taken) throw Object.assign(new Error(`Product ${productId} already has ${taken.qrId}`), { code: 409 });
          product_ID = exists.ID;
        } else {
          if (!name) throw Object.assign(new Error('Name is required'), { code: 400 });
          product_ID = cds.utils.uuid();
          await INSERT.into(Product).entries({ ID: product_ID, productId, ...pick(data, PRODUCT_FIELDS) });
        }
      } else {
        const equipmentId = (data.equipmentId || itemId).trim();
        const exists = await SELECT.one.from(Equipment).columns('ID', 'name').where({ equipmentId });
        if (exists) {
          const taken = await SELECT.one.from(QRCode).columns('qrId').where({ equipment_ID: exists.ID, status: { '!=': 'Archived' } });
          if (taken) throw Object.assign(new Error(`Equipment ${equipmentId} already has ${taken.qrId}`), { code: 409 });
          equipment_ID = exists.ID;
          name = name || exists.name;
        } else {
          if (!name) throw Object.assign(new Error('Name is required'), { code: 400 });
          equipment_ID = cds.utils.uuid();
          await INSERT.into(Equipment).entries({ ID: equipment_ID, equipmentId, ...pick(data, EQUIP_FIELDS) });
        }
      }
      const status = data.registerNow === false ? 'PendingRegistration' : 'Active';
      const custom = data.customFields && typeof data.customFields === 'object' ? json(data.customFields) : '{}';
      const row = {
        status,
        itemType: isProduct ? 'Product' : 'Equipment',
        equipment_ID,
        product_ID,
        label: `${name} - ${isProduct ? data.productId || itemId : data.equipmentId || itemId}`.slice(0, 150),
        customFields: custom
      };
      if (reserved) await UPDATE(QRCode, qrId).with(row);
      else await INSERT.into(QRCode).entries({ qrId, category_code: cat.code, url: qrUrl(qrId, req), ...row });
      await INSERT.into(QRStatusHistory).entries({ qr_qrId: qrId, action: reserved ? 'Registered' : 'Generated', fromStatus: reserved ? 'Generated' : null, toStatus: status, changedBy: user, details: `Category ${cat.code}${reserved ? ' (offline generation)' : ''}` });
      await INSERT.into(AuditLog).entries({ entity: 'QRCode', entityKey: qrId, action: 'Generate', user, details: json({ category: cat.code }) });
      return qrId;
    };

    const loadCategory = async (req, code) => {
      const cat = await SELECT.one.from(QRCategory).where({ code });
      if (!cat || !cat.active) return req.reject(400, `Unknown or inactive category ${code}`);
      return cat;
    };

    const buildSnapshot = async (qrId) => {
      const qr = await SELECT.one.from(QRCode).where({ qrId });
      if (!qr) return null;
      const [category, equipment, product, scans, submissions, documents, inspections, maintenance, statusHistory] = await Promise.all([
        SELECT.one.from(QRCategory).where({ code: qr.category_code }),
        qr.equipment_ID ? SELECT.one.from(Equipment).where({ ID: qr.equipment_ID }) : null,
        qr.product_ID ? SELECT.one.from(Product).where({ ID: qr.product_ID }) : null,
        SELECT.from(QRScanHistory).where({ qr_qrId: qrId }).orderBy('scannedAt desc').limit(50),
        SELECT.from(QRSubmission).where({ qr_qrId: qrId }).orderBy('receivedAt desc').limit(100),
        SELECT.from(QRDocument).columns('ID', 'clientDocumentId', 'fileName', 'mimeType', 'size', 'docType', 'uploadedBy', 'uploadedAt', 'source', 'submission_ID').where({ qr_qrId: qrId }).orderBy('uploadedAt desc'),
        SELECT.from(QRInspection).where({ qr_qrId: qrId }).orderBy('createdAt desc'),
        SELECT.from(QRMaintenance).where({ qr_qrId: qrId }).orderBy('createdAt desc'),
        SELECT.from(QRStatusHistory).where({ qr_qrId: qrId }).orderBy('changedAt desc')
      ]);
      const subIds = submissions.map((s) => s.ID);
      const fields = subIds.length ? await SELECT.from(QRSubmissionField).where({ submission_ID: { in: subIds } }) : [];
      for (const s of submissions) s.fields = fields.filter((f) => f.submission_ID === s.ID);
      let custom = {};
      try {
        custom = JSON.parse(qr.customFields || '{}');
      } catch (e) {
        /* ignore */
      }
      return { qr: { ...qr, customFields: custom }, category, item: equipment || product || null, scans, submissions, documents, inspections, maintenance, statusHistory, snapshotAt: new Date().toISOString() };
    };

    // ------------------------------------------------------------ generation
    this.on('generateQR', async (req) => {
      const cat = await loadCategory(req, req.data.category);
      const data = parseJson(req.data.data, req, 'data');
      try {
        const qrId = await createOne(req, cat, data);
        return json(await buildSnapshot(qrId));
      } catch (e) {
        if (e.message === 'ALREADY_REGISTERED') return json({ ...(await buildSnapshot(e.qrId)), result: 'Duplicate' });
        return req.reject(e.code && Number.isInteger(e.code) ? e.code : 500, e.message);
      }
    });

    this.on('reserveIds', async (req) => {
      const cat = await loadCategory(req, req.data.category);
      const count = Math.min(Math.max(req.data.count || 10, 1), 200);
      const out = [];
      for (let i = 0; i < count; i++) {
        const { qrId } = await nextQrId(cat);
        await INSERT.into(QRCode).entries({ qrId, category_code: cat.code, status: 'Generated', url: qrUrl(qrId, req), itemType: cat.itemType, label: `${qrId} (reserved)`, customFields: '{}' });
        await INSERT.into(QRStatusHistory).entries({ qr_qrId: qrId, action: 'Reserved', toStatus: 'Generated', changedBy: userOf(req), details: 'Reserved for offline generation' });
        out.push({ qrId, url: qrUrl(qrId, req) });
      }
      return json(out);
    });

    this.on('bulkGenerate', async (req) => {
      const cat = await loadCategory(req, req.data.category);
      const rows = parseJson(req.data.rows, req, 'rows');
      if (!Array.isArray(rows) || !rows.length) return req.reject(400, 'rows must be a non-empty array');
      if (rows.length > 1000) return req.reject(400, 'Maximum 1000 rows per bulk run');
      const created = [];
      const errors = [];
      for (let i = 0; i < rows.length; i++) {
        // rows are validated before any write, so one bad row does not affect the others
        const row = rows[i] || {};
        if (!row.name && !row.equipmentId && !row.productId) {
          errors.push({ row: i + 1, message: 'Name is required' });
          continue;
        }
        try {
          const qrId = await createOne(req, cat, row);
          const qr = await SELECT.one.from(QRCode).columns('qrId', 'url', 'label', 'status').where({ qrId });
          created.push(qr || { qrId });
        } catch (e) {
          errors.push({ row: i + 1, message: e.message });
        }
      }
      return json({ created, errors });
    });

    // ------------------------------------------------------------ scanning
    this.on('resolveQR', async (req) => {
      const user = userOf(req);
      const { raw, method, device, offline } = req.data;
      const parsed = parseRaw(raw);
      const log = (qrId, result) => INSERT.into(QRAccessLog).entries({ qr_qrId: qrId || null, qrRaw: String(raw || '').slice(0, 300), user, action: 'Resolve', result });

      if (parsed.kind === 'invalid') {
        await log(null, 'INVALID');
        return json({ found: false, code: 'INVALID', message: 'This is not a valid QR code for this system.' });
      }

      let qr = null;
      if (parsed.kind === 'qrId') {
        qr = await SELECT.one.from(QRCode).where({ qrId: parsed.value });
      } else {
        const v = parsed.value;
        const eq = await SELECT.one.from(Equipment).columns('ID').where({ equipmentId: v }).or({ serialNumber: v });
        if (eq) qr = await SELECT.one.from(QRCode).where({ equipment_ID: eq.ID, status: { '!=': 'Archived' } });
        if (!qr) {
          const pr = await SELECT.one.from(Product).columns('ID').where({ productId: v }).or({ serialNumber: v });
          if (pr) qr = await SELECT.one.from(QRCode).where({ product_ID: pr.ID, status: { '!=': 'Archived' } });
        }
        if (!qr) {
          const up = String(v).toUpperCase();
          qr = await SELECT.one.from(QRCode).where({ qrId: up });
        }
      }
      if (!qr) {
        await log(null, 'UNKNOWN');
        return json({ found: false, code: 'UNKNOWN', message: `No QR record found for "${parsed.value}".` });
      }

      // duplicate-scan protection
      const recent = await SELECT.one.from(QRScanHistory).columns('scannedAt').where({ qr_qrId: qr.qrId, scannedBy: user }).orderBy('scannedAt desc');
      const isDuplicate = recent && Date.now() - new Date(recent.scannedAt).getTime() < SCAN_DEDUP_MS;
      const resultCode = qr.status === 'Active' ? 'OK' : qr.status.toUpperCase();
      if (!isDuplicate) {
        await INSERT.into(QRScanHistory).entries({ qr_qrId: qr.qrId, scannedBy: user, method: (method || 'manual').slice(0, 20), device: (device || '').slice(0, 300), offline: !!offline, result: resultCode });
        await UPDATE(QRCode, qr.qrId).with({ scanCount: { '+=': 1 }, lastScannedAt: new Date().toISOString() });
      }
      await log(qr.qrId, resultCode);
      const roles = { admin: req.user.is('Admin'), tech: req.user.is('Technician') };
      return json({
        found: true,
        code: resultCode,
        qrId: qr.qrId,
        status: qr.status,
        duplicateScan: !!isDuplicate,
        canSubmit: qr.status === 'Active' && (roles.admin || roles.tech),
        message: qr.status === 'Active' ? 'OK' : `QR ${qr.qrId} is ${qr.status}. Viewing only; submissions are blocked.`
      });
    });

    this.on('snapshot', async (req) => {
      const s = await buildSnapshot(String(req.data.qrId || '').toUpperCase());
      if (!s) return req.reject(404, `QR ${req.data.qrId} not found`);
      await INSERT.into(QRAccessLog).entries({ qr_qrId: s.qr.qrId, user: userOf(req), action: 'View', result: 'OK' });
      return json(s);
    });

    this.on('offlineIndex', async () => {
      const rows = await SELECT.from(QRCode).columns((q) => {
        q.qrId, q.status, q.label, q.version, q.category_code, q.itemType;
        q.equipment((e) => {
          e.equipmentId, e.serialNumber, e.name;
        });
        q.product((p) => {
          p.productId, p.serialNumber, p.name;
        });
      });
      return json(rows);
    });

    // ------------------------------------------------------------ submissions / documents / sync
    this.on('submit', submit);
    this.on('uploadDocument', uploadDocument);
    this.on('syncScans', syncScans);

    // ------------------------------------------------------------ lifecycle
    this.on('changeStatus', async (req) => {
      const { qrId, status, reason } = req.data;
      if (!ALLOWED_STATUS.includes(status)) return req.reject(400, `Invalid status ${status}`);
      const qr = await SELECT.one.from(QRCode).columns('qrId', 'status', 'version').where({ qrId });
      if (!qr) return req.reject(404, `QR ${qrId} not found`);
      if (qr.status === status) return json({ qrId, status, unchanged: true });
      if (!(TRANSITIONS[qr.status] || []).includes(status)) return req.reject(422, `Transition ${qr.status} -> ${status} is not allowed`);
      if (!reason || reason.trim().length < 3) return req.reject(400, 'A reason is required for status changes');
      await UPDATE(QRCode, qrId).with({ status, version: { '+=': 1 } });
      await INSERT.into(QRStatusHistory).entries({ qr_qrId: qrId, action: 'StatusChange', fromStatus: qr.status, toStatus: status, reason, changedBy: userOf(req) });
      await INSERT.into(AuditLog).entries({ entity: 'QRCode', entityKey: qrId, action: 'StatusChange', user: userOf(req), details: json({ from: qr.status, to: status, reason }) });
      return json({ qrId, status, version: qr.version + 1 });
    });

    this.on('reassign', async (req) => {
      const { qrId, equipmentId, productId, reason } = req.data;
      if (!reason || reason.trim().length < 3) return req.reject(400, 'A reason is required for reassignment');
      const qr = await SELECT.one.from(QRCode).where({ qrId });
      if (!qr) return req.reject(404, `QR ${qrId} not found`);
      if (qr.status === 'Archived') return req.reject(422, 'Archived QR codes cannot be reassigned');
      let target = null;
      let upd = {};
      if (equipmentId) {
        target = await SELECT.one.from(Equipment).columns('ID', 'name').where({ equipmentId });
        if (!target) return req.reject(404, `Equipment ${equipmentId} not found`);
        upd = { equipment_ID: target.ID, product_ID: null, itemType: 'Equipment' };
      } else if (productId) {
        target = await SELECT.one.from(Product).columns('ID', 'name').where({ productId });
        if (!target) return req.reject(404, `Product ${productId} not found`);
        upd = { product_ID: target.ID, equipment_ID: null, itemType: 'Product' };
      } else return req.reject(400, 'equipmentId or productId is required');
      const link = upd.equipment_ID ? { equipment_ID: upd.equipment_ID } : { product_ID: upd.product_ID };
      const taken = await SELECT.one.from(QRCode).columns('qrId').where({ ...link, qrId: { '!=': qrId }, status: { '!=': 'Archived' } });
      if (taken) return req.reject(409, `Target is already linked to ${taken.qrId}`);
      await UPDATE(QRCode, qrId).with({ ...upd, label: `${target.name} - ${equipmentId || productId}`, version: { '+=': 1 } });
      await INSERT.into(QRStatusHistory).entries({ qr_qrId: qrId, action: 'Reassign', fromStatus: qr.status, toStatus: qr.status, reason, details: `-> ${equipmentId || productId}`, changedBy: userOf(req) });
      await INSERT.into(AuditLog).entries({ entity: 'QRCode', entityKey: qrId, action: 'Reassign', user: userOf(req), details: json({ from: qr.equipment_ID || qr.product_ID, to: equipmentId || productId, reason }) });
      return json(await buildSnapshot(qrId));
    });

    this.on('regenerate', async (req) => {
      const { qrId, reason } = req.data;
      if (!reason || reason.trim().length < 3) return req.reject(400, 'A reason is required for regeneration');
      const qr = await SELECT.one.from(QRCode).columns('qrId', 'status', 'printVersion').where({ qrId });
      if (!qr) return req.reject(404, `QR ${qrId} not found`);
      if (qr.status === 'Archived') return req.reject(422, 'Archived QR codes cannot be regenerated');
      // Same identity, same URL path: a reprinted label always resolves to the same record
      await UPDATE(QRCode, qrId).with({ printVersion: (qr.printVersion || 1) + 1, url: qrUrl(qrId, req) });
      await INSERT.into(QRStatusHistory).entries({ qr_qrId: qrId, action: 'Regenerate', fromStatus: qr.status, toStatus: qr.status, reason, details: `print v${(qr.printVersion || 1) + 1}`, changedBy: userOf(req) });
      return json(await buildSnapshot(qrId));
    });

    this.on('updateMaster', async (req) => {
      const { qrId, baseVersion } = req.data;
      const data = parseJson(req.data.data, req, 'data');
      const qr = await SELECT.one.from(QRCode).where({ qrId });
      if (!qr) return req.reject(404, `QR ${qrId} not found`);
      // atomic compare-and-set on version
      const n = await UPDATE(QRCode).set({ version: { '+=': 1 }, ...(data.customFields ? { customFields: json(data.customFields) } : {}) }).where({ qrId, version: baseVersion });
      if (n !== 1) {
        const cur = await SELECT.one.from(QRCode).columns('version', 'modifiedBy', 'modifiedAt').where({ qrId });
        return req.reject(409, `Conflict: ${qrId} was changed by ${cur.modifiedBy || 'another user'} (your version ${baseVersion}, current ${cur.version}). Reload and re-apply your changes.`);
      }
      if (qr.equipment_ID) await UPDATE(Equipment, qr.equipment_ID).with(pick(data, EQUIP_FIELDS));
      if (qr.product_ID) await UPDATE(Product, qr.product_ID).with(pick(data, PRODUCT_FIELDS));
      await INSERT.into(AuditLog).entries({ entity: 'QRCode', entityKey: qrId, action: 'UpdateMaster', user: userOf(req), details: json(data) });
      return json(await buildSnapshot(qrId));
    });

    // ------------------------------------------------------------ dashboards
    this.on('dashboard', async () => {
      const count = async (entity, where) => {
        const q = SELECT.one.from(entity).columns('count(1) as n');
        if (where) q.where(where);
        const r = await q;
        return (r && r.n) || 0;
      };
      const byStatus = await SELECT.from(QRCode).columns('status', 'count(1) as n').groupBy('status');
      const st = Object.fromEntries(byStatus.map((r) => [r.status, r.n]));
      const withSubs = await SELECT.from(QRSubmission).columns('qr_qrId').groupBy('qr_qrId');
      const withDocs = await SELECT.from(QRDocument).columns('qr_qrId').groupBy('qr_qrId');
      const subSet = new Set(withSubs.map((r) => r.qr_qrId));
      const activeIds = await SELECT.from(QRCode).columns('qrId').where({ status: 'Active' });
      return json({
        total: await count(QRCode),
        active: st.Active || 0,
        inactive: st.Inactive || 0,
        archived: st.Archived || 0,
        pendingRegistration: (st.PendingRegistration || 0) + (st.Generated || 0),
        scanned: await count(QRCode, { scanCount: { '>': 0 } }),
        pendingInformation: activeIds.filter((r) => !subSet.has(r.qrId)).length,
        withDocuments: withDocs.length,
        conflicts: await count(QRSubmission, { conflict: true }),
        byStatus,
        recentGenerated: await SELECT.from(QRCode).columns('qrId', 'label', 'status', 'createdAt').orderBy('createdAt desc').limit(8),
        recentScanned: await SELECT.from(QRCode).columns('qrId', 'label', 'status', 'lastScannedAt', 'scanCount').where({ lastScannedAt: { '!=': null } }).orderBy('lastScannedAt desc').limit(8)
      });
    });

    this.on('analytics', async (req) => {
      const days = Math.min(Math.max(req.data.days || 30, 1), 365);
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const scans = await SELECT.from(QRScanHistory).columns('scannedAt', 'offline', 'method').where({ scannedAt: { '>=': since } });
      const gens = await SELECT.from(QRCode).columns('createdAt').where({ createdAt: { '>=': since } });
      const subs = await SELECT.from(QRSubmission).columns('source', 'conflict');
      const bucket = (rows, key) => {
        const m = {};
        for (const r of rows) {
          const d = String(r[key] || '').slice(0, 10);
          if (d) m[d] = (m[d] || 0) + 1;
        }
        return m;
      };
      const scanByDay = bucket(scans, 'scannedAt');
      const genByDay = bucket(gens, 'createdAt');
      const series = [];
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
        series.push({ date: d, scans: scanByDay[d] || 0, generated: genByDay[d] || 0 });
      }
      const methods = {};
      for (const s of scans) methods[s.method || 'unknown'] = (methods[s.method || 'unknown'] || 0) + 1;
      return json({
        days,
        series,
        methods: Object.entries(methods).map(([method, n]) => ({ method, n })),
        mostScanned: await SELECT.from(QRCode).columns('qrId', 'label', 'scanCount').where({ scanCount: { '>': 0 } }).orderBy('scanCount desc').limit(10),
        neverScanned: await SELECT.from(QRCode).columns('qrId', 'label', 'status', 'createdAt').where({ scanCount: 0 }).limit(200),
        submissions: {
          online: subs.filter((s) => s.source !== 'offline').length,
          offline: subs.filter((s) => s.source === 'offline').length,
          conflicts: subs.filter((s) => s.conflict).length
        },
        syncFailures: await SELECT.from(QRSyncLog).where({ result: 'Rejected' }).orderBy('at desc').limit(100)
      });
    });

    this.on('me', (req) =>
      json({ id: req.user.id, isAdmin: req.user.is('Admin'), isTechnician: req.user.is('Technician'), isViewer: req.user.is('Viewer') })
    );

    // Master-data UPDATE via OData PATCH on QRCodes bumps the optimistic version as well
    this.before('UPDATE', 'QRCodes', (req) => {
      delete req.data.qrId;
      delete req.data.scanCount;
      if (req.data.status) return req.reject(400, 'Use the changeStatus action to change status');
    });

    return super.init();
  }
};
