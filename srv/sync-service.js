'use strict';
/**
 * Idempotent intake for submissions and scan events (online or replayed from the offline queue).
 * - clientSubmissionId (client-generated UUID) is the idempotency key: replays return 'Duplicate'.
 * - baseVersion vs QRCode.version detects that the QR changed after the client took its snapshot;
 *   the submission is still stored (append-only history, never overwritten) but flagged conflict=true.
 */
const cds = require('@sap/cds');
const { json, parseJson, userOf, isUniqueViolation, ID_SAFE } = require('./lib/util');

const MAX_FIELDS = 100;

async function submit(req) {
  const { QRCode, QRSubmission, QRSubmissionField, QRInspection, QRMaintenance, QRSyncLog, AuditLog } = cds.entities('qr.db');
  const p = parseJson(req.data.payload, req, 'payload');
  const user = userOf(req);

  if (!p.clientSubmissionId || !ID_SAFE.test(p.clientSubmissionId)) return req.reject(400, 'clientSubmissionId is required');
  if (!p.qrId) return req.reject(400, 'qrId is required');

  const dup = await SELECT.one.from(QRSubmission).columns('ID', 'conflict').where({ clientSubmissionId: p.clientSubmissionId });
  if (dup) {
    await INSERT.into(QRSyncLog).entries({ clientId: p.clientSubmissionId, qrId: p.qrId, entityType: 'Submission', result: 'Duplicate', deviceId: p.deviceId, user });
    return json({ result: 'Duplicate', ID: dup.ID, conflict: !!dup.conflict });
  }

  const qr = await SELECT.one.from(QRCode).columns('qrId', 'status', 'version').where({ qrId: p.qrId });
  if (!qr) return req.reject(404, `QR ${p.qrId} not found`);
  if (qr.status !== 'Active') {
    await INSERT.into(QRSyncLog).entries({ clientId: p.clientSubmissionId, qrId: p.qrId, entityType: 'Submission', result: 'Rejected', message: `QR is ${qr.status}`, deviceId: p.deviceId, user });
    return req.reject(422, `QR ${p.qrId} is ${qr.status}; submissions are not allowed`);
  }

  const fields = Array.isArray(p.fields) ? p.fields.slice(0, MAX_FIELDS) : [];
  const baseVersion = Number.isInteger(p.baseVersion) ? p.baseVersion : null;
  const conflict = baseVersion !== null && baseVersion < qr.version;
  const ID = cds.utils.uuid();
  const type = ['General', 'Inspection', 'Maintenance'].includes(p.submissionType) ? p.submissionType : 'General';

  try {
    await INSERT.into(QRSubmission).entries({
      ID,
      clientSubmissionId: p.clientSubmissionId,
      qr_qrId: p.qrId,
      submissionType: type,
      submittedAt: p.submittedAt || new Date().toISOString(),
      submittedBy: user,
      source: p.source === 'offline' ? 'offline' : 'online',
      deviceId: (p.deviceId || '').slice(0, 64),
      baseVersion,
      conflict,
      conflictNote: conflict ? `QR record changed (v${baseVersion} -> v${qr.version}) after this data was captured` : null,
      remarks: (p.remarks || '').slice(0, 2000)
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await SELECT.one.from(QRSubmission).columns('ID').where({ clientSubmissionId: p.clientSubmissionId });
      if (again) return json({ result: 'Duplicate', ID: again.ID });
    }
    throw e;
  }

  if (fields.length) {
    await INSERT.into(QRSubmissionField).entries(
      fields
        .filter((f) => f && f.name)
        .map((f) => ({
          submission_ID: ID,
          name: String(f.name).slice(0, 100),
          label: f.label ? String(f.label).slice(0, 150) : null,
          value: f.value === undefined || f.value === null ? null : String(f.value).slice(0, 2000),
          dataType: f.dataType || 'string'
        }))
    );
  }

  const ins = p.inspection;
  if (ins && (ins.inspectionDate || ins.condition)) {
    await INSERT.into(QRInspection).entries({
      qr_qrId: p.qrId,
      submission_ID: ID,
      inspectionDate: ins.inspectionDate || null,
      condition: ins.condition || null,
      technician: ins.technician || user,
      remarks: ins.remarks || null,
      nextInspectionDate: ins.nextInspectionDate || null
    });
  }
  const mt = p.maintenance;
  if (mt && (mt.status || mt.maintenanceDate)) {
    await INSERT.into(QRMaintenance).entries({
      qr_qrId: p.qrId,
      submission_ID: ID,
      maintenanceDate: mt.maintenanceDate || null,
      status: mt.status || null,
      technician: mt.technician || user,
      remarks: mt.remarks || null
    });
  }

  await INSERT.into(QRSyncLog).entries({ clientId: p.clientSubmissionId, qrId: p.qrId, entityType: 'Submission', result: conflict ? 'Conflict' : 'Created', deviceId: p.deviceId, user });
  await INSERT.into(AuditLog).entries({ entity: 'QRSubmission', entityKey: ID, action: 'Create', user, details: json({ qrId: p.qrId, source: p.source, conflict }) });
  return json({ result: 'Created', ID, conflict, currentVersion: qr.version });
}

/** Replay of scans captured offline. Event IDs are client UUIDs, so replays are ignored. */
async function syncScans(req) {
  const { QRCode, QRScanHistory } = cds.entities('qr.db');
  const events = parseJson(req.data.events, req, 'events');
  if (!Array.isArray(events)) return req.reject(400, 'events must be an array');
  const user = userOf(req);
  const out = [];
  for (const ev of events.slice(0, 500)) {
    if (!ev || !ev.id || !/^[0-9a-f-]{36}$/i.test(ev.id) || !ev.qrId) {
      out.push({ id: ev && ev.id, result: 'Rejected' });
      continue;
    }
    const seen = await SELECT.one.from(QRScanHistory).columns('ID').where({ ID: ev.id });
    if (seen) {
      out.push({ id: ev.id, result: 'Duplicate' });
      continue;
    }
    const qr = await SELECT.one.from(QRCode).columns('qrId', 'lastScannedAt').where({ qrId: ev.qrId });
    if (!qr) {
      out.push({ id: ev.id, result: 'Rejected' });
      continue;
    }
    await INSERT.into(QRScanHistory).entries({
      ID: ev.id,
      qr_qrId: ev.qrId,
      scannedAt: ev.scannedAt || new Date().toISOString(),
      scannedBy: user,
      method: (ev.method || 'camera').slice(0, 20),
      device: (ev.device || '').slice(0, 300),
      offline: true,
      result: 'OK'
    });
    const upd = { scanCount: { '+=': 1 } };
    if (!qr.lastScannedAt || (ev.scannedAt && ev.scannedAt > qr.lastScannedAt)) upd.lastScannedAt = ev.scannedAt;
    await UPDATE(QRCode, ev.qrId).with(upd);
    out.push({ id: ev.id, result: 'Created' });
  }
  return json({ results: out });
}

module.exports = { submit, syncScans };
