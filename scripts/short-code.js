'use strict';
/**
 * Short "copy-paste" code for each tab: only what is needed to GENERATE, SCAN and STORE a QR code.
 * Shown at the top of every tab in the app (before the complete source files) and in docs/QR_APPROACHES.md.
 * Each entry: { title, path, where, code }.
 */
module.exports = {
  // ------------------------------------------------------------------ SAP standard
  'sap.generation': [
    {
      title: 'Backend: render the QR label with SAP Forms Service by Adobe and store it',
      path: 'srv/sap-qr-service.js',
      where: 'CAP service handler (backend). Needs the "Forms Service by Adobe API" (adsrestapi) instance bound to qr-srv.',
      code: `const cds = require('@sap/cds');
const fs = require('fs');

module.exports = class SapQrService extends cds.ApplicationService { init() {

  this.on('renderLabel', async (req) => {
    const text = req.data.content;
    const ads = JSON.parse(process.env.VCAP_SERVICES).adsrestapi[0].credentials;

    // 1. OAuth token (client credentials of the Forms service binding)
    const basic = Buffer.from(ads.uaa.clientid + ':' + ads.uaa.clientsecret).toString('base64');
    const token = await (await fetch(ads.uaa.url + '/oauth/token?grant_type=client_credentials',
      { method: 'POST', headers: { Authorization: 'Basic ' + basic } })).json();

    // 2. Template (with a QRCode barcode field) + data -> PDF
    const xml = '<form1><Label><QRText>' + text.replace(/[<&>]/g, c => '&#' + c.charCodeAt(0) + ';') + '</QRText></Label></form1>';
    const res = await fetch(ads.uri + '/v1/adsRender/pdf?TraceLevel=0', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        xdpTemplate: fs.readFileSync(__dirname + '/forms/QRLabel.xdp').toString('base64'),
        xmlData: Buffer.from(xml).toString('base64'),
        formType: 'print', formLocale: 'en_US', taggedPdf: 1, embedFont: 0
      })
    });
    if (!res.ok) return req.reject(502, 'Forms service: ' + await res.text());
    const pdf = Buffer.from((await res.json()).fileContent, 'base64');

    // 3. Store in SAP HANA Cloud
    const ID = cds.utils.uuid();
    await INSERT.into('qr.db.SapQrCode').entries({ ID, content: text, pdf, fileName: 'qr-label.pdf' });
    return ID;
  });

  return super.init();
}};`
    },
    {
      title: 'Frontend: call the action and show the PDF',
      path: 'webapp/controller/SapApproach.controller.js',
      where: 'Inside the controller, e.g. the press handler of the "Render" button. Model "sapQr" = OData V4 model for /odata/v4/sapqr/.',
      code: `onRender: function () {
  var oModel = this.getOwnerComponent().getModel("sapQr");
  var oAction = oModel.bindContext("/renderLabel(...)");
  oAction.setParameter("content", this.byId("sapGenContent").getValue());
  oAction.execute().then(function () {
    var id = oAction.getBoundContext().getObject().value;           // ID of the stored label
    window.open(oModel.getServiceUrl() + "Codes(" + id + ")/pdf");    // the PDF with the QR code
  }, function (err) {
    sap.m.MessageBox.error(err.message);
  });
}`
    }
  ],

  'sap.scanning': [
    {
      title: 'Scan with the SAPUI5 BarcodeScanner',
      path: 'webapp/controller/SapApproach.controller.js',
      where: 'Any controller. manifest.json > sap.ui5 > dependencies > libs: "sap.ndc": {}',
      code: `onScan: function () {
  sap.ui.require(["sap/ndc/BarcodeScanner"], function (BarcodeScanner) {
    BarcodeScanner.scan(
      function (result) {
        if (!result.cancelled) {
          sap.m.MessageToast.show("QR content: " + result.text);
        }
      },
      function (error) { sap.m.MessageBox.error("Scan failed: " + error); }
    );
  });
}`
    },
    {
      title: 'Or as a button in the view (no controller code for opening the scanner)',
      path: 'webapp/view/SapApproach.view.xml',
      where: 'Add xmlns:ndc="sap.ndc" to the <mvc:View> tag.',
      code: `<ndc:BarcodeScannerButton scanSuccess=".onScanSuccess" dialogTitle="Scan QR code"/>

// controller
onScanSuccess: function (e) {
  if (!e.getParameter("cancelled")) {
    sap.m.MessageToast.show("QR content: " + e.getParameter("text"));
  }
}`
    }
  ],

  'sap.storage': [
    {
      title: 'Table in SAP HANA Cloud',
      path: 'db/sap-qr-schema.cds',
      where: 'CDS data model. Deployed to HANA Cloud (HDI container qr-db) by the MTA.',
      code: `namespace qr.db;
using { cuid, managed } from '@sap/cds/common';

entity SapQrCode : cuid, managed {
  content     : LargeString not null;   // the text inside the QR code
  @Core.MediaType: 'application/pdf'
  pdf         : LargeBinary;            // label rendered by SAP Forms Service
  fileName    : String(100);
  scanCount   : Integer default 0;
}`
    },
    {
      title: 'OData V4 service',
      path: 'srv/sap-qr-service.cds',
      where: 'CAP service definition.',
      code: `using { qr.db as db } from '../db/sap-qr-schema';

@path: '/odata/v4/sapqr'
service SapQrService @(requires: 'authenticated-user') {
  entity Codes as projection on db.SapQrCode;
  action renderLabel(content: LargeString) returns String;
}`
    },
    {
      title: 'List the stored codes in the UI',
      path: 'webapp/view/SapApproach.view.xml',
      where: 'Any view; model "sapQr" is the OData V4 model.',
      code: `<List items="{ path: 'sapQr>/Codes', parameters: { $orderby: 'createdAt desc' } }">
  <StandardListItem title="{sapQr>content}" description="{sapQr>createdAt}"/>
</List>`
    }
  ],

  // ------------------------------------------------------------------ Non-SAP
  'nonsap.generation': [
    {
      title: 'Generate a QR image in the browser (qrcode-generator)',
      path: 'webapp/controller/QRStudio.controller.js',
      where: 'index.html loads lib/qrcode.js (npm install qrcode-generator, copy node_modules/qrcode-generator/dist/qrcode.js to webapp/lib).',
      code: `onGenerate: function () {
  var text = this.byId("fText").getValue();
  qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];   // Hindi, emoji, ... work

  var qr = qrcode(0, "M");   // 0 = QR version (size) chosen from the data, "M" = 15% error correction
  qr.addData(text);
  qr.make();

  // 8 px per module, 4 modules margin -> bigger data gives a bigger image automatically
  this.byId("qrImage").setSrc(qr.createDataURL(8, 4));
}`
    }
  ],

  'nonsap.scanning': [
    {
      title: 'Scan a QR code from an image (zxing-wasm)',
      path: 'webapp/controller/QRStudio.controller.js',
      where: 'index.html loads lib/zxing-wasm-reader.js (npm install zxing-wasm). Bind to a sap.ui.unified.FileUploader "change" event.',
      code: `onImageSelected: function (e) {
  var file = e.getParameter("files")[0];
  ZXingWASM.readBarcodes(file, { formats: ["QRCode"] }).then(function (results) {
    if (results.length) {
      sap.m.MessageToast.show("QR content: " + results[0].text);
    } else {
      sap.m.MessageBox.warning("No QR code found");
    }
  });
}`
    },
    {
      title: 'Scan with the camera (same library, frame by frame)',
      path: 'webapp/controller/QRStudio.controller.js',
      where: 'Needs HTTPS (or localhost). video = a <video> element on the page.',
      code: `startCamera: function (video) {
  navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).then(function (stream) {
    video.srcObject = stream;
    video.play();
    var canvas = document.createElement("canvas");
    var timer = setInterval(function () {
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      var img = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      ZXingWASM.readBarcodes(img, { formats: ["QRCode"] }).then(function (r) {
        if (r.length) {
          clearInterval(timer);
          stream.getTracks().forEach(function (t) { t.stop(); });
          sap.m.MessageToast.show("QR content: " + r[0].text);
        }
      });
    }, 300);
  });
}`
    }
  ],

  'nonsap.storage': [
    {
      title: 'Store and read QR codes in the browser (IndexedDB, works offline)',
      path: 'webapp/nonsap/NonSapStore.js',
      where: 'Small helper module; call saveCode(text) after generating or scanning, listCodes() to show them.',
      code: `function openDb() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open("qr-nonsap", 1);
    req.onupgradeneeded = function () { req.result.createObjectStore("codes", { keyPath: "id" }); };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}

function saveCode(text) {
  return openDb().then(function (db) {
    db.transaction("codes", "readwrite").objectStore("codes")
      .put({ id: crypto.randomUUID(), content: text, createdAt: new Date().toISOString() });
  });
}

function listCodes() {
  return openDb().then(function (db) {
    return new Promise(function (resolve) {
      var req = db.transaction("codes").objectStore("codes").getAll();
      req.onsuccess = function () { resolve(req.result); };
    });
  });
}`
    }
  ],

  // ------------------------------------------------------------------ Old approach (first version)
  'old.generation': [
    {
      title: 'Frontend: ask the backend for a new QR id, draw the image in the browser',
      path: 'webapp/controller/Generate.controller.js',
      where: 'Press handler of the Generate button. Api = qr/app/service/Api, QRGenerator = qr/app/qr/QRGenerator (uses qrcode-generator).',
      code: `onGenerate: function () {
  var data = { name: "Ventilator V60", serialNumber: "SN-1001", location: "ICU-7" };
  var that = this;
  Api.action("generateQR", { category: "EQUIP", data: JSON.stringify(data) }).then(function (snap) {
    var q = snap.qr;   // { qrId: "QR-MEQ-20001", url: ".../qr/QR-MEQ-20001", label: ... } — already stored in HANA
    that.byId("qrImage").setSrc(QRGenerator.toPngDataUrl(q.url, { size: 420, caption: q.qrId }));
  });
}`
    },
    {
      title: 'Backend: create the permanent QR identity',
      path: 'srv/qr-service.js',
      where: 'CAP handler for action generateQR (shortened; the real file also creates the equipment and history rows).',
      code: `this.on('generateQR', async (req) => {
  const cat = await SELECT.one.from('qr.db.QRCategory').where({ code: req.data.category });
  const data = JSON.parse(req.data.data);
  const qrId = 'QR-' + cat.prefix + '-' + cat.nextSequence;            // e.g. QR-MEQ-20001
  await UPDATE('qr.db.QRCategory', cat.code).with({ nextSequence: cat.nextSequence + 1 });
  const url = 'https://' + req.headers.host + '/qr/' + qrId;           // what is encoded in the QR image
  await INSERT.into('qr.db.QRCode').entries({ qrId, category_code: cat.code, url, label: data.name, status: 'Active' });
  return JSON.stringify({ qr: { qrId, url, label: data.name } });
});`
    }
  ],

  'old.scanning': [
    {
      title: 'Scan with the app camera scanner and look the code up in HANA',
      path: 'webapp/controller/Scan.controller.js',
      where: 'QRScanner = qr/app/qr/QRScanner (ZXing / zxing-wasm / BarcodeDetector). video = the <video> element in Scan.view.xml.',
      code: `onStartCamera: function () {
  var that = this;
  var video = document.getElementById(this.byId("videoHost").getId()).querySelector("video");
  QRScanner.start(video, null, function (text) {          // null = default (rear) camera
    QRScanner.stop();
    Api.action("resolveQR", { raw: text, method: "camera", device: navigator.userAgent, offline: false })
      .then(function (r) {
        if (r.found) { that.navTo("detail", { qrId: r.qrId }); }   // scan is logged in HANA
        else { sap.m.MessageBox.warning(r.message); }
      });
  });
},

onImageSelected: function (e) {                            // scan from a picture
  QRScanner.decodeFile(e.getParameter("files")[0]).then(function (text) {
    sap.m.MessageToast.show("QR content: " + text);
  });
}`
    }
  ],

  'old.storage': [
    {
      title: 'Table in SAP HANA Cloud',
      path: 'db/schema.cds',
      where: 'CDS data model (shortened).',
      code: `entity QRCode : managed {
  key qrId          : String(40);       // QR-EQP-10001 — permanent, never reused
      category      : Association to QRCategory;
      status        : String(20) default 'Active';
      url           : String(300);      // encoded in the QR image
      label         : String(150);
      equipment     : Association to Equipment;
      scanCount     : Integer default 0;
      lastScannedAt : Timestamp;
      scans         : Composition of many QRScanHistory on scans.qr = $self;
}`
    },
    {
      title: 'Read the stored codes',
      path: 'webapp/controller/QRList.controller.js',
      where: 'Api.read = GET on the OData V4 service /odata/v4/qr/.',
      code: `Api.read("QRCodes?$select=qrId,label,status,scanCount&$orderby=createdAt desc&$top=50")
  .then(function (rows) {
    oModel.setProperty("/codes", rows);   // bind a List / Table to /codes
  });`
    }
  ]
};
