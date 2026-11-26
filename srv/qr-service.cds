using {qr.db as db} from '../db/schema';

/**
 * Main QR-centric service. Every action takes or returns a qrId.
 * Roles: Admin (everything), Technician (scan/submit/upload), Viewer (scan/read).
 */
@path    : '/odata/v4/qr'
@requires: 'authenticated-user'
service QRService {

  @readonly
  entity Categories      as projection on db.QRCategory;

  @(restrict: [
    {grant: 'READ', to: ['Viewer', 'Technician', 'Admin']},
    {grant: ['UPDATE'], to: 'Admin'}
  ])
  entity QRCodes         as projection on db.QRCode;

  @readonly
  entity Equipment       as projection on db.Equipment;

  @readonly
  entity Products        as projection on db.Product;

  @readonly
  entity ScanHistory     as projection on db.QRScanHistory;

  @readonly
  entity Submissions     as projection on db.QRSubmission;

  @readonly
  entity SubmissionFields as projection on db.QRSubmissionField;

  @readonly
  entity Documents       as projection on db.QRDocument;

  @readonly
  entity Inspections     as projection on db.QRInspection;

  @readonly
  entity Maintenance     as projection on db.QRMaintenance;

  @readonly
  entity StatusHistory   as projection on db.QRStatusHistory;

  @readonly
  entity SyncLog         as projection on db.QRSyncLog;

  // ---------------------------------------------------------- generation
  /** data = JSON of equipment/product fields; returns JSON of the new QR record */
  @(requires: 'Admin')
  action   generateQR(category: String, data: LargeString)                          returns LargeString;

  /** rows = JSON array of equipment/product rows (from Excel); returns JSON summary */
  @(requires: 'Admin')
  action   bulkGenerate(category: String, rows: LargeString)                        returns LargeString;

  /** Reserve identifiers (status Generated) so a device can generate QR codes while offline */
  @(requires: 'Admin')
  action   reserveIds(category: String, count: Integer)                              returns LargeString;

  // ---------------------------------------------------------- scanning
  /** raw = anything scanned/typed: URL, qrId, equipmentId, productId, serial number */
  action   resolveQR(raw: String, method: String, device: String, offline: Boolean) returns LargeString;

  /** Full record (QR + item + history + document metadata) for the detail page and offline cache */
  function snapshot(qrId: String)                                                    returns LargeString;

  /** Lightweight list of all QR records the user may cache for offline search */
  function offlineIndex()                                                            returns LargeString;

  // ---------------------------------------------------------- submissions & documents (idempotent)
  @(requires: ['Technician', 'Admin'])
  action   submit(payload: LargeString)                                              returns LargeString;

  @(requires: ['Technician', 'Admin'])
  action   uploadDocument(qrId: String, clientDocumentId: String, clientSubmissionId: String,
                          fileName: String, mimeType: String, docType: String,
                          contentBase64: LargeString, source: String)               returns LargeString;

  /** Batch replay of offline scan events */
  action   syncScans(events: LargeString)                                            returns LargeString;

  // ---------------------------------------------------------- lifecycle (Admin)
  @(requires: 'Admin')
  action   changeStatus(qrId: String, status: String, reason: String)                returns LargeString;

  @(requires: 'Admin')
  action   reassign(qrId: String, equipmentId: String, productId: String, reason: String) returns LargeString;

  @(requires: 'Admin')
  action   regenerate(qrId: String, reason: String)                                  returns LargeString;

  /** Master-data edit with optimistic locking (baseVersion) — conflict => HTTP 409 */
  @(requires: 'Admin')
  action   updateMaster(qrId: String, baseVersion: Integer, data: LargeString)       returns LargeString;

  // ---------------------------------------------------------- dashboards
  function dashboard()                                                               returns LargeString;
  function analytics(days: Integer)                                                  returns LargeString;
  function me()                                                                      returns LargeString;
}
