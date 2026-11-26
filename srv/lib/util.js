'use strict';
const cds = require('@sap/cds');

const QR_ID_PATTERN = /^QR-[A-Z0-9]{2,10}-[A-Z0-9]{3,20}$/;
const ALLOWED_STATUS = ['Generated', 'PendingRegistration', 'Active', 'Inactive', 'Expired', 'Archived'];

/** Allowed lifecycle transitions (from -> [to]) */
const TRANSITIONS = {
  Generated: ['PendingRegistration', 'Active', 'Inactive', 'Archived'],
  PendingRegistration: ['Active', 'Inactive', 'Archived'],
  Active: ['Inactive', 'Expired', 'Archived'],
  Inactive: ['Active', 'Archived'],
  Expired: ['Active', 'Archived'],
  Archived: [] // terminal: archived QR identities are never reused
};

function baseUrl(req) {
  const fromEnv = process.env.QR_BASE_URL || (cds.env.qr && cds.env.qr.baseUrl);
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const h = req && req.http && req.http.req;
  if (h) return `${h.protocol}://${h.get('host')}`;
  return 'http://localhost:4004';
}

function qrUrl(qrId, req) {
  return `${baseUrl(req)}/qr/${encodeURIComponent(qrId)}`;
}

/**
 * Extract a QR identifier candidate from anything that was scanned or typed.
 * Returns { kind: 'qrId' | 'lookup' | 'invalid', value }
 */
function parseRaw(raw) {
  if (raw === undefined || raw === null) return { kind: 'invalid', value: '' };
  const s = String(raw).trim();
  if (!s || s.length > 500) return { kind: 'invalid', value: s };
  // URL form .../qr/QR-EQP-10001 (also hash routes #/qr/QR-...)
  const m = s.match(/\/qr\/([A-Za-z0-9\-_.%]+)/);
  if (m) {
    const id = decodeURIComponent(m[1]).toUpperCase();
    return QR_ID_PATTERN.test(id) ? { kind: 'qrId', value: id } : { kind: 'invalid', value: id };
  }
  if (/^https?:\/\//i.test(s)) return { kind: 'invalid', value: s }; // foreign URL
  const up = s.toUpperCase();
  if (up.startsWith('QR-')) {
    return QR_ID_PATTERN.test(up) ? { kind: 'qrId', value: up } : { kind: 'invalid', value: up };
  }
  if (/^[A-Za-z0-9\-_./ ]{2,100}$/.test(s)) return { kind: 'lookup', value: s };
  return { kind: 'invalid', value: s };
}

function json(o) {
  return JSON.stringify(o);
}

function parseJson(str, req, what) {
  if (str === undefined || str === null || str === '') return {};
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch (e) {
    return req.reject(400, `Invalid JSON in ${what}`);
  }
}

function userOf(req) {
  return (req.user && req.user.id) || 'anonymous';
}

function isUniqueViolation(e) {
  const msg = String((e && (e.message || e.code)) || '');
  return /UNIQUE|unique constraint|SQLITE_CONSTRAINT|ENTITY_ALREADY_EXISTS|301/i.test(msg);
}

const ID_SAFE = /^[A-Za-z0-9\-_]{8,64}$/;

module.exports = {
  QR_ID_PATTERN,
  ALLOWED_STATUS,
  TRANSITIONS,
  ID_SAFE,
  baseUrl,
  qrUrl,
  parseRaw,
  json,
  parseJson,
  userOf,
  isUniqueViolation
};
