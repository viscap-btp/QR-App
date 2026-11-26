using {qr.db as db} from '../db/schema';

/**
 * Administration of master data. QR identity is managed in QRService;
 * this service only maintains the things a QR can point to, plus categories and users.
 */
@path    : '/odata/v4/admin'
@requires: 'Admin'
service EquipmentService {
  entity Equipment  as projection on db.Equipment;
  entity Products   as projection on db.Product;
  entity Categories as projection on db.QRCategory;
  entity Users      as projection on db.User;

  @readonly
  entity AuditLog   as projection on db.AuditLog;

  @readonly
  entity AccessLog  as projection on db.QRAccessLog;
}

/**
 * Unauthenticated, read-only view for publicly scannable QR codes.
 * Only categories flagged isPublic expose a restricted field set.
 */
@path    : '/odata/v4/public'
@requires: 'any'
service PublicService {
  function publicInfo(qrId: String) returns LargeString;
}
