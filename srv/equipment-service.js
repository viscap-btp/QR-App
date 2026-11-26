'use strict';
const cds = require('@sap/cds');

/** Admin master data: every write is audited */
class EquipmentService extends cds.ApplicationService {
  async init() {
    const { AuditLog } = cds.entities('qr.db');
    this.after(['CREATE', 'UPDATE', 'DELETE'], '*', async (result, req) => {
      if (req.target && /AuditLog|AccessLog/.test(req.target.name)) return;
      const key = (result && (result.ID || result.code || result.userId)) || (req.data && (req.data.ID || req.data.code || req.data.userId)) || '';
      await INSERT.into(AuditLog).entries({ entity: req.target.name.split('.').pop(), entityKey: String(key), action: req.event, user: req.user.id, details: JSON.stringify(req.data || {}).slice(0, 4000) });
    });
    this.before('DELETE', 'Equipment', async (req) => {
      const { QRCode } = cds.entities('qr.db');
      const ID = req.data.ID;
      const linked = await SELECT.one.from(QRCode).columns('qrId').where({ equipment_ID: ID });
      if (linked) req.reject(409, `Equipment is linked to ${linked.qrId}; archive or reassign the QR first`);
    });
    this.before('DELETE', 'Categories', async (req) => {
      const { QRCode } = cds.entities('qr.db');
      const used = await SELECT.one.from(QRCode).columns('qrId').where({ category_code: req.data.code });
      if (used) req.reject(409, 'Category is in use; deactivate it instead');
    });
    return super.init();
  }
}

/** Unauthenticated read of whitelisted fields for public categories */
class PublicService extends cds.ApplicationService {
  async init() {
    const { QRCode, QRCategory, Equipment, Product, QRAccessLog } = cds.entities('qr.db');
    this.on('publicInfo', async (req) => {
      const qrId = String(req.data.qrId || '').toUpperCase();
      if (!/^QR-[A-Z0-9]{2,10}-[A-Z0-9]{3,20}$/.test(qrId)) return req.reject(400, 'Invalid QR identifier');
      const qr = await SELECT.one.from(QRCode).columns('qrId', 'status', 'category_code', 'equipment_ID', 'product_ID').where({ qrId });
      await INSERT.into(QRAccessLog).entries({ qr_qrId: qr ? qrId : null, qrRaw: qrId, user: 'anonymous', action: 'PublicView', result: qr ? 'OK' : 'UNKNOWN' });
      if (!qr) return req.reject(404, 'Unknown QR code');
      const cat = await SELECT.one.from(QRCategory).columns('name', 'isPublic').where({ code: qr.category_code });
      if (!cat || !cat.isPublic || qr.status !== 'Active') {
        return JSON.stringify({ qrId, restricted: true, message: 'Sign in to view this record.' });
      }
      const item = qr.equipment_ID
        ? await SELECT.one.from(Equipment).columns('name', 'manufacturer', 'model', 'department', 'location').where({ ID: qr.equipment_ID })
        : await SELECT.one.from(Product).columns('name', 'manufacturer', 'model', 'department', 'location').where({ ID: qr.product_ID });
      // Whitelist only — no serial numbers, warranty, documents or history for anonymous users
      return JSON.stringify({ qrId, restricted: false, status: qr.status, category: cat.name, ...(item || {}) });
    });
    return super.init();
  }
}

module.exports = { EquipmentService, PublicService };
