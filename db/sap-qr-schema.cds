namespace qr.db;

using {
  cuid,
  managed
} from '@sap/cds/common';

/**
 * QR codes produced by the SAP Standard approach (SAP Forms Service by Adobe)
 * and stored in SAP HANA Cloud. Non-SAP codes live in the browser (IndexedDB) instead.
 */
entity SapQrCode : cuid, managed {
  content       : LargeString not null; // the data encoded in the QR code
  caption       : String(80);
  contentLength : Integer;                // UTF-8 bytes
  qrVersion     : Integer;                // 1..40, chosen from the data size
  sizeClass     : String(12);             // Small | Medium | Large | Very large
  ecc           : String(1) default 'M';  // L | M | Q | H
  labelSizeMm   : Integer;                // printed QR width in mm
  renderedBy    : String(40);             // SAP Forms Service by Adobe
  @Core.IsMediaType
  mimeType      : String(60) default 'application/pdf';
  @Core.MediaType: mimeType
  @Core.ContentDisposition.Filename: fileName
  pdf           : LargeBinary;            // label PDF returned by the Forms service
  fileName      : String(120);
  scanCount     : Integer default 0;
  lastScannedAt : Timestamp;
}
