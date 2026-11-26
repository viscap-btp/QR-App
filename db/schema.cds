namespace qr.db;

using {
  cuid,
  managed
} from '@sap/cds/common';

/**
 * QR identity is the central business reference.
 * Every QR-related entity carries the qr association (foreign key = qrId),
 * so qrId appears directly on every row (qr_qrId column).
 */

type QRStatus : String(30) enum {
  Generated;
  PendingRegistration;
  Active;
  Inactive;
  Expired;
  Archived;
}

type Role     : String(20) enum {
  Admin;
  Technician;
  Viewer;
}

// ---------------------------------------------------------------- master data

entity QRCategory : managed {
  key code         : String(20);
      name         : String(100) not null;
      prefix       : String(10) not null; // e.g. EQP, PRD, AST
      itemType     : String(20) default 'Equipment'; // Equipment | Product
      description  : String(255);
      isPublic     : Boolean default false; // public fields visible without login
      active       : Boolean default true;
      nextSequence : Integer default 10001; // used to build QR-<prefix>-<seq>
}

entity Equipment : cuid, managed {
  equipmentId      : String(40) not null @assert.unique;
  name             : String(150) not null;
  manufacturer     : String(100);
  model            : String(100);
  serialNumber     : String(100);
  description      : String(1000);
  location         : String(150);
  department       : String(100);
  purchaseDate     : Date;
  installationDate : Date;
  warrantyUntil    : Date;
  warrantyInfo     : String(500);
}

entity Product : cuid, managed {
  productId    : String(40) not null @assert.unique;
  name         : String(150) not null;
  manufacturer : String(100);
  model        : String(100);
  serialNumber : String(100);
  description  : String(1000);
  location     : String(150);
  department   : String(100);
  purchaseDate : Date;
  warrantyInfo : String(500);
}

entity User : managed {
  key userId : String(100);
      name   : String(150);
      email  : String(150);
      role   : Role default 'Viewer';
      active : Boolean default true;
}

// ---------------------------------------------------------------- QR identity

entity QRCode : managed {
  key qrId          : String(40); // QR-EQP-10001 — permanent, never reused
      category      : Association to QRCategory not null;
      status        : QRStatus default 'Active';
      url           : String(300); // stable resolve URL encoded into the image
      itemType      : String(20); // Equipment | Product
      equipment     : Association to Equipment; // QR identity != equipment identity
      product       : Association to Product;
      label         : String(150); // printable text under the code
      printVersion  : Integer default 1; // incremented on controlled regeneration
      version       : Integer default 1; // optimistic lock for master-data edits
      scanCount     : Integer default 0;
      lastScannedAt : Timestamp;
      expiresAt     : Date;
      customFields  : LargeString; // JSON: { "Room": "B-12", ... }
      scans         : Composition of many QRScanHistory
                        on scans.qr = $self;
      submissions   : Composition of many QRSubmission
                        on submissions.qr = $self;
      documents     : Composition of many QRDocument
                        on documents.qr = $self;
      inspections   : Composition of many QRInspection
                        on inspections.qr = $self;
      maintenance   : Composition of many QRMaintenance
                        on maintenance.qr = $self;
      statusHistory : Composition of many QRStatusHistory
                        on statusHistory.qr = $self;
}

entity QRScanHistory : cuid {
  qr        : Association to QRCode not null;
  scannedAt : Timestamp @cds.on.insert: $now;
  scannedBy : String(100);
  method    : String(20); // camera | webcam | image | manual | url | sap-scanner
  device    : String(300);
  offline   : Boolean default false;
  result    : String(30); // OK | INACTIVE | ARCHIVED ...
}

entity QRSubmission : cuid {
  clientSubmissionId : String(64) not null @assert.unique; // idempotency key
  qr                 : Association to QRCode not null;
  submissionType     : String(30) default 'General'; // General | Inspection | Maintenance
  submittedAt        : Timestamp;
  receivedAt         : Timestamp @cds.on.insert: $now;
  submittedBy        : String(100);
  source             : String(10) default 'online'; // online | offline
  deviceId           : String(64);
  baseVersion        : Integer; // QRCode.version the client saw
  conflict           : Boolean default false; // QR changed after client snapshot
  conflictNote       : String(500);
  remarks            : String(2000);
  fields             : Composition of many QRSubmissionField
                         on fields.submission = $self;
  documents          : Association to many QRDocument
                         on documents.submission = $self;
}

entity QRSubmissionField : cuid {
  submission : Association to QRSubmission not null;
  name       : String(100) not null;
  label      : String(150);
  value      : String(2000);
  dataType   : String(20) default 'string';
}

entity QRDocument : cuid {
  clientDocumentId : String(64) not null @assert.unique; // idempotency key
  qr               : Association to QRCode not null;
  submission       : Association to QRSubmission;
  fileName         : String(255) not null;
  @Core.IsMediaType
  mimeType         : String(100);
  size             : Integer;
  docType          : String(40) default 'Other'; // Report | Image | Certificate | Other
  @Core.MediaType: mimeType
  @Core.ContentDisposition.Filename: fileName
  content          : LargeBinary;
  uploadedBy       : String(100);
  uploadedAt       : Timestamp @cds.on.insert: $now;
  source           : String(10) default 'online';
}

entity QRInspection : cuid {
  qr                 : Association to QRCode not null;
  submission         : Association to QRSubmission;
  inspectionDate     : Date;
  condition          : String(40); // Good | Fair | Poor | Out of Service
  technician         : String(100);
  remarks            : String(2000);
  nextInspectionDate : Date;
  createdAt          : Timestamp @cds.on.insert: $now;
}

entity QRMaintenance : cuid {
  qr              : Association to QRCode not null;
  submission      : Association to QRSubmission;
  maintenanceDate : Date;
  status          : String(40); // Not Required | Scheduled | In Progress | Completed
  technician      : String(100);
  remarks         : String(2000);
  createdAt       : Timestamp @cds.on.insert: $now;
}

entity QRStatusHistory : cuid {
  qr         : Association to QRCode not null;
  action     : String(30); // Generated | StatusChange | Reassign | Regenerate
  fromStatus : String(30);
  toStatus   : String(30);
  reason     : String(500);
  details    : String(1000);
  changedBy  : String(100);
  changedAt  : Timestamp @cds.on.insert: $now;
}

entity QRSyncLog : cuid {
  clientId   : String(64);
  qrId       : String(40);
  entityType : String(30); // Submission | Document | Scan
  result     : String(20); // Created | Duplicate | Rejected | Conflict
  message    : String(500);
  deviceId   : String(64);
  user       : String(100);
  at         : Timestamp @cds.on.insert: $now;
}

entity QRAccessLog : cuid {
  qr     : Association to QRCode;
  qrRaw  : String(300); // what was scanned (also for unknown codes)
  user   : String(100);
  action : String(30); // Resolve | View | Download | PublicView
  result : String(30);
  at     : Timestamp @cds.on.insert: $now;
}

entity AuditLog : cuid {
  entity    : String(60);
  entityKey : String(100);
  action    : String(30);
  user      : String(100);
  details   : LargeString;
  at        : Timestamp @cds.on.insert: $now;
}

