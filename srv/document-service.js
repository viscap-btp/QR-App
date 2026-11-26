'use strict';
/**
 * QR-linked document storage.
 * Files are validated (extension, declared MIME, magic bytes, size) and stored as
 * LargeBinary on QRDocument, always referencing the QR identity.
 * Idempotent on clientDocumentId so offline replays never create duplicates.
 * For large volumes swap storeContent() for an Object Store / DMS adapter (see docs/LIMITATIONS.md).
 */
const cds = require('@sap/cds');
const { json, userOf, isUniqueViolation, ID_SAFE } = require('./lib/util');

const MIME_BY_EXT = {
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png']
};

/** Magic-byte signatures: the declared extension must match the real content */
function sniff(buf) {
  if (buf.length < 4) return null;
  const hex = buf.subarray(0, 8).toString('hex');
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (hex.startsWith('89504e47')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (hex.startsWith('504b0304')) return 'ooxml'; // docx/xlsx (zip)
  if (hex.startsWith('d0cf11e0')) return 'ole'; // doc/xls
  return null;
}

function contentMatchesExt(kind, ext) {
  if (!kind) return false;
  if (kind === 'pdf') return ext === 'pdf';
  if (kind === 'png') return ext === 'png';
  if (kind === 'jpg') return ext === 'jpg' || ext === 'jpeg';
  if (kind === 'ooxml') return ext === 'docx' || ext === 'xlsx';
  if (kind === 'ole') return ext === 'doc' || ext === 'xls';
  return false;
}

async function uploadDocument(req) {
  const { QRCode, QRDocument, QRSubmission, QRSyncLog, AuditLog } = cds.entities('qr.db');
  const d = req.data;
  const user = userOf(req);
  const cfg = cds.env.qr || {};
  const maxBytes = (cfg.maxFileSizeMB || 20) * 1024 * 1024;
  const allowed = cfg.allowedExtensions || Object.keys(MIME_BY_EXT);

  if (!d.clientDocumentId || !ID_SAFE.test(d.clientDocumentId)) return req.reject(400, 'clientDocumentId is required');
  if (!d.qrId) return req.reject(400, 'qrId is required');
  if (!d.fileName || /[\\/]/.test(d.fileName) || d.fileName.length > 255) return req.reject(400, 'Invalid file name');

  // Idempotency first: a replay of an already-stored document is a success
  const existing = await SELECT.one.from(QRDocument).columns('ID', 'qr_qrId').where({ clientDocumentId: d.clientDocumentId });
  if (existing) {
    await INSERT.into(QRSyncLog).entries({ clientId: d.clientDocumentId, qrId: d.qrId, entityType: 'Document', result: 'Duplicate', user });
    return json({ result: 'Duplicate', ID: existing.ID, qrId: existing.qr_qrId });
  }

  const qr = await SELECT.one.from(QRCode).columns('qrId', 'status').where({ qrId: d.qrId });
  if (!qr) return req.reject(404, `QR ${d.qrId} not found`);
  if (qr.status !== 'Active') {
    await INSERT.into(QRSyncLog).entries({ clientId: d.clientDocumentId, qrId: d.qrId, entityType: 'Document', result: 'Rejected', message: `QR is ${qr.status}`, user });
    return req.reject(422, `QR ${d.qrId} is ${qr.status}; uploads are not allowed`);
  }

  const ext = (d.fileName.split('.').pop() || '').toLowerCase();
  if (!allowed.includes(ext) || !MIME_BY_EXT[ext]) return req.reject(415, `File type .${ext} is not allowed`);
  const mime = MIME_BY_EXT[ext][0];

  if (!d.contentBase64) return req.reject(400, 'File content is empty');
  const approx = Math.floor((d.contentBase64.length * 3) / 4);
  if (approx > maxBytes) return req.reject(413, `File exceeds ${cfg.maxFileSizeMB || 20} MB`);
  const buf = Buffer.from(d.contentBase64, 'base64');
  if (!buf.length) return req.reject(400, 'File content is empty');
  if (buf.length > maxBytes) return req.reject(413, `File exceeds ${cfg.maxFileSizeMB || 20} MB`);
  if (!contentMatchesExt(sniff(buf), ext)) return req.reject(415, 'File content does not match its extension');

  let submissionId = null;
  if (d.clientSubmissionId) {
    const sub = await SELECT.one.from(QRSubmission).columns('ID', 'qr_qrId').where({ clientSubmissionId: d.clientSubmissionId });
    if (sub && sub.qr_qrId === d.qrId) submissionId = sub.ID;
  }

  const ID = cds.utils.uuid();
  try {
    await INSERT.into(QRDocument).entries({
      ID,
      clientDocumentId: d.clientDocumentId,
      qr_qrId: d.qrId,
      submission_ID: submissionId,
      fileName: d.fileName,
      mimeType: mime,
      size: buf.length,
      docType: d.docType || (mime.startsWith('image/') ? 'Image' : 'Other'),
      content: buf,
      uploadedBy: user,
      source: d.source === 'offline' ? 'offline' : 'online'
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await SELECT.one.from(QRDocument).columns('ID').where({ clientDocumentId: d.clientDocumentId });
      if (again) return json({ result: 'Duplicate', ID: again.ID, qrId: d.qrId });
    }
    throw e;
  }
  await INSERT.into(QRSyncLog).entries({ clientId: d.clientDocumentId, qrId: d.qrId, entityType: 'Document', result: 'Created', user });
  await INSERT.into(AuditLog).entries({ entity: 'QRDocument', entityKey: ID, action: 'Upload', user, details: json({ qrId: d.qrId, fileName: d.fileName, size: buf.length }) });
  return json({ result: 'Created', ID, qrId: d.qrId, size: buf.length, linkedSubmission: !!submissionId });
}

module.exports = { uploadDocument, sniff, MIME_BY_EXT };
