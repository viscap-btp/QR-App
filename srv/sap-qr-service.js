'use strict';
/**
 * SAP Standard QR approach — service implementation.
 * Generation via SAP Forms Service by Adobe, storage in SAP HANA Cloud (entity SapQrCode).
 */
const cds = require('@sap/cds');
const forms = require('./sap-forms-client');

const MAX_CONTENT = 2953; // largest QR payload (bytes) at ECC L

module.exports = class SapQrService extends cds.ApplicationService {
  async init() {
    const { SapQrCode, AuditLog } = cds.entities('qr.db');

    this.on('formsServiceStatus', () => JSON.stringify(forms.status()));

    this.on('renderLabel', async (req) => {
      const content = String(req.data.content || '');
      const ecc = ['L', 'M', 'Q', 'H'].includes(req.data.ecc) ? req.data.ecc : 'M';
      const size = ['auto', 's', 'm', 'l'].includes(req.data.size) ? req.data.size : 'auto';
      const caption = String(req.data.caption || '').slice(0, 80);
      if (!content.trim()) return req.reject(400, 'Enter the content for the QR code');
      if (Buffer.byteLength(content, 'utf8') > MAX_CONTENT) return req.reject(400, `Content is larger than ${MAX_CONTENT} bytes`);

      let out;
      try {
        out = await forms.renderQrLabel(content, caption, size, ecc);
      } catch (e) {
        return req.reject(Number.isInteger(e.code) ? e.code : 502, e.message);
      }
      const ID = cds.utils.uuid();
      await INSERT.into(SapQrCode).entries({
        ID,
        content,
        caption,
        contentLength: out.layout.bytes,
        qrVersion: out.layout.version,
        sizeClass: out.layout.sizeClass,
        ecc,
        labelSizeMm: out.layout.qrMm,
        renderedBy: 'SAP Forms Service by Adobe',
        mimeType: 'application/pdf',
        pdf: out.pdf,
        fileName: `qr-label-${ID.slice(0, 8)}.pdf`
      });
      await INSERT.into(AuditLog).entries({ entity: 'SapQrCode', entityKey: ID, action: 'RenderLabel', user: req.user.id, details: JSON.stringify(out.layout) });
      return ID;
    });

    this.on('recordScan', async (req) => {
      const content = String(req.data.content || '');
      if (!content) return req.reject(400, 'Empty scan');
      const hit = await SELECT.one.from(SapQrCode).columns('ID', 'scanCount').where({ content }).orderBy('createdAt desc');
      if (!hit) return JSON.stringify({ found: false });
      await UPDATE(SapQrCode, hit.ID).with({ scanCount: { '+=': 1 }, lastScannedAt: new Date().toISOString() });
      return JSON.stringify({ found: true, ID: hit.ID, scanCount: (hit.scanCount || 0) + 1 });
    });

    // no direct creates/updates through OData: codes are only created by renderLabel
    this.before(['CREATE', 'UPDATE'], 'Codes', (req) => req.reject(405, 'Use the renderLabel action to create SAP QR labels'));

    return super.init();
  }
};
