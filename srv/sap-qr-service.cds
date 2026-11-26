using {qr.db as db} from '../db/sap-qr-schema';

/**
 * SAP Standard QR approach
 *  - Generation : SAP Forms Service by Adobe (REST API) renders a PDF label with a QR barcode
 *  - Scanning   : sap.ndc.BarcodeScanner in the UI; scans are recorded here
 *  - Storage    : SAP HANA Cloud via CAP, consumed by the UI with sap.ui.model.odata.v4.ODataModel
 */
@path    : '/odata/v4/sapqr'
@requires: 'authenticated-user'
service SapQrService {

  @(restrict: [
    {grant: 'READ', to: ['Viewer', 'Technician', 'Admin']},
    {grant: ['DELETE'], to: ['Technician', 'Admin']}
  ])
  entity Codes as projection on db.SapQrCode;

  /** Render a QR label through SAP Forms Service by Adobe and store it in HANA. Returns the new Codes ID. */
  @(requires: ['Technician', 'Admin'])
  action   renderLabel(content: LargeString, caption: String, size: String, ecc: String) returns String;

  /** Record a scan made with sap.ndc.BarcodeScanner. Returns JSON { found, ID, scanCount }. */
  action   recordScan(content: LargeString) returns String;

  /** Is the Forms service configured? JSON { configured, mode, message } */
  function formsServiceStatus() returns String;
}
