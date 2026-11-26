#!/usr/bin/env node
/**
 * Generates the SAP vs Non-SAP documentation from the REAL source files:
 *   app/qr-app/webapp/model/codeSamples.json  -> shown inside the app (Implementation panels)
 *   app/qr-app/webapp/model/comparison.json   -> Comparison page
 *   docs/QR_APPROACHES.md                     -> same content as a document
 * Run after changing any listed file:  npm run docs
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WEB = 'app/qr-app/webapp/';
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const lang = (p) => (/\.(js)$/.test(p) ? 'javascript' : /\.(xml|xdp)$/.test(p) ? 'xml' : /\.json$/.test(p) ? 'json' : /\.cds$/.test(p) ? 'cds' : /\.ya?ml$/.test(p) ? 'yaml' : /\.html$/.test(p) ? 'html' : 'text');
const file = (p, where) => ({ path: p, where, lang: lang(p), code: read(p) });
const excerpt = (p, where, code) => ({ path: p, where, lang: lang(p), code });

const manifest = JSON.parse(read(WEB + 'manifest.json'));
const manifestExcerpt = JSON.stringify({
  'sap.app': { dataSources: { sapQrService: manifest['sap.app'].dataSources.sapQrService } },
  'sap.ui5': { dependencies: { libs: { 'sap.ndc': manifest['sap.ui5'].dependencies.libs['sap.ndc'] } } }
}, null, 2);
const COMPONENT = file(WEB + 'Component.js', 'webapp/Component.js. applyAuthHeaders() creates the standard OData V4 model "sapQr" for /odata/v4/sapqr (with the sign-in headers in local development).');
const mta = read('mta.yaml');
const mtaFormsExcerpt = [
  '# mta.yaml — module qr-srv: bind the Forms service',
  'modules:',
  '  - name: qr-srv',
  '    requires:',
  '      - name: qr-forms-adobe',
  '',
  '# mta.yaml — resources: the Forms Service by Adobe API instance',
  mta.slice(mta.indexOf('  # SAP Forms Service by Adobe API'), mta.indexOf('  - name: qr-html5-repo-host')).trimEnd()
].join('\n');
const mtaDbExcerpt = [
  '# mta.yaml — SAP HANA Cloud HDI container + deployer (already part of the project)',
  mta.slice(mta.indexOf('  # ------------------------------------------------------------------ database (HANA Cloud HDI)'), mta.indexOf('  # ------------------------------------------------------------------ UI build')).trimEnd(),
  '',
  'resources:',
  mta.slice(mta.indexOf('  - name: qr-db\n    type: com.sap.xs.hdi-container'), mta.indexOf('  - name: qr-uaa')).trimEnd()
].join('\n');
const cdsrc = JSON.parse(read('package.json')).cds;
const pkgCdsExcerpt = JSON.stringify({ cds: { requires: { db: cdsrc.requires.db, '[production]': { db: cdsrc.requires['[production]'].db } } } }, null, 2);

const SAP_PAGE = [
  file(WEB + 'view/SapApproach.view.xml', 'SAP page (shared by the three SAP tabs). New file.'),
  file(WEB + 'controller/SapApproach.controller.js', 'Controller of the SAP page (shared by the three SAP tabs). New file.')
];
const NONSAP_PAGE = [
  file(WEB + 'view/QRStudio.view.xml', 'Non-SAP page (shared by the three Non-SAP tabs).'),
  file(WEB + 'controller/QRStudio.controller.js', 'Controller of the Non-SAP page (shared by the three Non-SAP tabs).')
];
const DOCS_UI = file(WEB + 'util/CodeDocs.js', 'Renders these implementation panels from model/codeSamples.json. New file.');

const sections = {
  'sap.generation': {
    approach: 'SAP Standard',
    title: 'QR Code Generation — SAP Forms Service by Adobe',
    mode: 'online',
    offline: 'Online only. Needs the CAP backend and SAP Forms Service by Adobe on SAP BTP; does not work offline.',
    libraries: [
      { name: 'SAP Forms Service by Adobe', what: 'Renders PDF forms from Adobe XDP templates. The template contains an XFA barcode field of type QRCode, so the QR image is produced by SAP.', license: 'SAP BTP service (paid, billed in document blocks)', where: 'BTP services "Forms Service by Adobe" (plan default) and "Forms Service by Adobe API" (adsrestapi, plan standard)' },
      { name: 'SAP Cloud Application Programming Model', version: '@sap/cds 10', what: 'Backend action renderLabel: sizes the QR by data, calls the Forms service with OAuth 2.0 client credentials, stores the PDF.', license: 'SAP Developer License' },
      { name: 'SAPUI5 OData V4 model', version: 'sap.ui.model.odata.v4.ODataModel (SAPUI5 1.120)', what: 'Calls the renderLabel action from the UI (handles CSRF tokens and batching).', license: 'SAP' }
    ],
    install: [
      '# Prerequisites: SAP BTP subaccount (Cloud Foundry), cf CLI v8 + MultiApps plugin, mbt, Node.js 22.12+',
      '# 1. BTP cockpit > Entitlements: add "Forms Service by Adobe" (plan default) and "Forms Service by Adobe API" (plan standard)',
      '# 2. BTP cockpit > Instances and Subscriptions: create "Forms Service by Adobe" (plan default)',
      '# 3. Install and deploy - mta.yaml creates qr-forms-adobe (adsrestapi, standard) and binds it to qr-srv',
      'npm install',
      'npm run build:btp',
      'npm run deploy:btp',
      '',
      '# Local development against your real Forms service',
      'cf create-service-key qr-forms-adobe local-key',
      'cf service-key qr-forms-adobe local-key            # copy the JSON part',
      "ADS_CREDENTIALS='<paste JSON>' npm run dev          # PowerShell: $env:ADS_CREDENTIALS='<JSON>'; npm run dev",
      '',
      '# Local development without BTP: mock that validates the request and returns a placeholder PDF',
      'node test/mock-forms-service.js                      # terminal 1',
      'ADS_CREDENTIALS=\'{"uri":"http://localhost:4005","uaa":{"url":"http://localhost:4005","clientid":"qr","clientsecret":"secret"}}\' npm run dev   # terminal 2'
    ],
    steps: [
      'The user enters the content; SapApproach.controller.js calls sap/SapQrGeneration.js, which executes the OData V4 action renderLabel.',
      'srv/sap-qr-service.js validates the input; srv/sap-forms-client.js picks the QR version (1-40) and the printed size in mm from the number of bytes.',
      'The client fills the placeholders of srv/forms/QRLabel.xdp (size, module width, error correction) and base64-encodes template and XML data.',
      'It gets an OAuth 2.0 token (client credentials from the service binding) and POSTs to {uri}/v1/adsRender/pdf.',
      'The PDF returned by SAP Forms Service is stored in SAP HANA Cloud (entity SapQrCode, column pdf) and shown in the app from Codes(ID)/pdf.'
    ],
    files: [
      file('db/sap-qr-schema.cds', 'New file in db/. CAP loads every .cds file in db/.'),
      file('srv/forms/QRLabel.xdp', 'New folder srv/forms/. Adobe XDP template with the QR barcode field (editable in Adobe LiveCycle Designer).'),
      file('srv/sap-forms-client.js', 'New file in srv/. REST client for SAP Forms Service by Adobe.'),
      file('srv/sap-qr-service.cds', 'New file in srv/. Service definition /odata/v4/sapqr.'),
      file('srv/sap-qr-service.js', 'New file in srv/ (same name as the .cds file, so CAP uses it as the implementation).'),
      file(WEB + 'sap/SapQrGeneration.js', 'New folder webapp/sap/. UI side of SAP generation.'),
      file(WEB + 'fragment/sap/Generation.fragment.xml', 'New folder webapp/fragment/sap/. UI of the Generation tab.'),
      excerpt(WEB + 'manifest.json', 'Merge these entries into webapp/manifest.json (data source and sap.ndc library).', manifestExcerpt),
      COMPONENT,
      excerpt('mta.yaml', 'Add to mta.yaml (binding of the Forms service to the CAP module).', mtaFormsExcerpt),
      file('test/mock-forms-service.js', 'Optional: local stand-in for the Forms service (development and tests only).'),
      ...SAP_PAGE,
      DOCS_UI
    ]
  },

  'sap.scanning': {
    approach: 'SAP Standard',
    title: 'QR Code Scanning — sap.ndc.BarcodeScanner',
    mode: 'partial',
    offline: 'Scanning works offline once SAPUI5, sap.ndc and its zxing_reader.wasm were loaded online (cached by the service worker). Recording the scan in SAP HANA Cloud needs a connection.',
    libraries: [
      { name: 'sap.ndc.BarcodeScanner', version: 'SAPUI5 1.120 (library sap.ndc)', what: 'SAP standard scanner API. In browsers it opens SAP\'s scan dialog (live camera, image from gallery, manual input) and decodes with the zxing-cpp WebAssembly build shipped inside SAPUI5 (sap/ndc/thirdparty/zxingcpp). In SAP mobile containers and the Zebra Enterprise Browser it uses the device scanner.', license: 'SAP (part of SAPUI5; not in OpenUI5)' },
      { name: 'sap.ndc.BarcodeScannerButton', what: 'Standard button control that starts the same scan and fires scanSuccess / scanFail.', license: 'SAP' }
    ],
    install: [
      '# sap.ndc is part of the SAPUI5 distribution (not OpenUI5). webapp/index.html already loads SAPUI5:',
      '#   https://ui5.sap.com/1.120.51/resources/sap-ui-core.js',
      '# webapp/manifest.json > sap.ui5 > dependencies > libs:  "sap.ndc": { "lazy": true }',
      '',
      '# Local UI development with UI5 Tooling (ui5.yaml uses framework SAPUI5 incl. sap.ndc)',
      'cd app/qr-app',
      'npm install',
      'npm run serve',
      '',
      '# Camera access needs HTTPS (SAP BTP) or http://localhost'
    ],
    steps: [
      'The SAP page loads the sap.ndc library on demand (sap/ui/core/Lib.load).',
      'The user presses "Scan QR code" (or the standard BarcodeScannerButton); sap/SapQrScanning.js calls BarcodeScanner.scan().',
      'SAP\'s dialog opens the camera (or an image / manual input) and returns { text, format, cancelled }.',
      'The text is sent to the action recordScan; if it matches a label stored in SAP HANA Cloud, its scan counter is increased.'
    ],
    files: [
      file(WEB + 'sap/SapQrScanning.js', 'New file in webapp/sap/. Wrapper around sap.ndc.BarcodeScanner.'),
      file(WEB + 'fragment/sap/Scanning.fragment.xml', 'New file in webapp/fragment/sap/. UI of the Scanning tab with the standard BarcodeScannerButton.'),
      file('srv/sap-qr-service.js', 'Backend action recordScan (same file as for generation).'),
      excerpt(WEB + 'manifest.json', 'Merge into webapp/manifest.json.', manifestExcerpt),
      file('app/qr-app/ui5.yaml', 'UI5 Tooling config: framework SAPUI5 incl. sap.ndc for local serving.'),
      ...SAP_PAGE
    ]
  },

  'sap.storage': {
    approach: 'SAP Standard',
    title: 'QR Code Storage — SAP HANA Cloud via SAP CAP',
    mode: 'online',
    offline: 'Online only. Data is stored centrally in SAP HANA Cloud; there is no SAP standard offline store for browser SAPUI5 apps (SAP Mobile Services offline OData is only for native / MDK apps).',
    libraries: [
      { name: 'SAP HANA Cloud', what: 'Central database; table QR_DB_SAPQRCODE holds content, size metadata, scan count and the PDF (BLOB).', license: 'SAP BTP service (paid)', where: 'HDI container qr-db (plan hdi-shared)' },
      { name: 'SAP CAP + CDS', version: '@sap/cds 10, @cap-js/hana', what: 'Entity SapQrCode, OData V4 service /odata/v4/sapqr/Codes with media download Codes(ID)/pdf, role checks.', license: 'SAP Developer License' },
      { name: 'SAPUI5 OData V4 model', what: 'The Storage tab table is bound directly to /Codes (sorting, paging, delete).', license: 'SAP' }
    ],
    install: [
      '# Local (SQLite instead of HANA)',
      'npm install',
      'npm run dev                     # creates db/qr.sqlite and starts CAP on http://localhost:4004',
      '',
      '# SAP BTP (HANA Cloud instance must be running and mapped to the space)',
      'npm run build:btp',
      'npm run deploy:btp',
      '',
      '# Look at the data: HANA Cloud Central > Database Explorer > + > HDI Container > qr-db > Tables > QR_DB_SAPQRCODE'
    ],
    steps: [
      'db/sap-qr-schema.cds defines the entity; cds deploy creates the table (SQLite locally, HANA HDI on BTP).',
      'srv/sap-qr-service.cds exposes it as Codes; only renderLabel may create rows, Technician/Admin may delete.',
      'The Storage tab binds a table to sapQr>/Codes; sap/SapQrStorage.js downloads PDFs and deletes rows through the model.'
    ],
    files: [
      file('db/sap-qr-schema.cds', 'New file in db/.'),
      file('srv/sap-qr-service.cds', 'New file in srv/.'),
      file('srv/sap-qr-service.js', 'New file in srv/.'),
      file(WEB + 'sap/SapQrStorage.js', 'New file in webapp/sap/.'),
      file(WEB + 'fragment/sap/Storage.fragment.xml', 'New file in webapp/fragment/sap/. Table bound to the OData V4 model.'),
      COMPONENT,
      excerpt('package.json', 'Database settings in package.json (SQLite locally, HANA in production).', pkgCdsExcerpt),
      excerpt('mta.yaml', 'HANA parts of mta.yaml.', mtaDbExcerpt),
      ...SAP_PAGE
    ]
  },

  'nonsap.generation': {
    approach: 'Non-SAP',
    title: 'QR Code Generation — qrcode-generator',
    mode: 'offline',
    offline: 'Works fully offline after the first load: the library is part of the app and precached by the service worker. No backend or SAP service needed.',
    libraries: [
      { name: 'qrcode-generator', version: '2.0.4', what: 'Pure JavaScript QR encoder (versions 1-40, error correction L/M/Q/H). The app draws PNG via canvas and SVG from its module matrix and switches it to UTF-8.', license: 'MIT' },
      { name: 'QrContent (own helper)', what: 'Builds standard payloads phone cameras understand: text, URL, WIFI:, vCard 3.0, mailto:, tel:, SMSTO:, geo:, JSON.', license: 'project code' }
    ],
    install: [
      'npm install --save-dev qrcode-generator@2.0.4',
      'npm run vendor                  # copies node_modules/qrcode-generator/dist/qrcode.js to app/qr-app/webapp/lib/qrcode.js',
      '',
      '# webapp/index.html, before the SAPUI5 bootstrap:',
      '#   <script src="lib/qrcode.js"></script>',
      '# webapp/sw.js: keep "lib/qrcode.js" in PRECACHE for offline use'
    ],
    steps: [
      'The form fields are turned into a payload string (util/QrContent.js).',
      'qr/QRGenerator.js analyses the payload: UTF-8 bytes, smallest QR version that fits, grid size, capacity used, minimum print size.',
      'Auto size: pixels per module 10 / 7 / 5 / 4 for small / medium / large / very large codes; or fixed S 256, M 384, L 512, XL 1024 px.',
      'The QR is drawn on a canvas (PNG) or as SVG path; "Test scan" decodes the image again with the scanner to prove it is readable.'
    ],
    files: [
      file(WEB + 'qr/QRGenerator.js', 'webapp/qr/. Generation logic.'),
      file(WEB + 'util/QrContent.js', 'webapp/util/. Payload formats.'),
      file('scripts/vendor-libs.js', 'scripts/. Copies the libraries into webapp/lib (run with npm run vendor).'),
      file(WEB + 'index.html', 'webapp/index.html. Loads the vendored libraries before SAPUI5.'),
      file(WEB + 'sw.js', 'webapp/sw.js. Service worker that makes the Non-SAP approach work offline.'),
      ...NONSAP_PAGE,
      DOCS_UI
    ]
  },

  'nonsap.scanning': {
    approach: 'Non-SAP',
    title: 'QR Code Scanning — zxing-wasm + ZXing JS',
    mode: 'offline',
    offline: 'Works fully offline after the first load (scripts and the .wasm engine are precached). Camera needs HTTPS or localhost.',
    libraries: [
      { name: 'zxing-wasm', version: '3.1.7', what: 'zxing-cpp compiled to WebAssembly. Reads every QR size up to version 40 from camera frames and images. Engine file lib/zxing_reader.wasm is served by the app itself (no CDN).', license: 'MIT' },
      { name: '@zxing/library', version: '0.23.0', what: 'ZXing JavaScript port; fallback when WebAssembly is unavailable.', license: 'Apache-2.0' },
      { name: 'BarcodeDetector', what: 'Browser built-in detector (Chrome/Edge on Android, macOS, ChromeOS); used as an image fallback.', license: 'web standard' },
      { name: 'MediaDevices.getUserMedia', what: 'Browser camera API (rear/front, HD).', license: 'web standard' }
    ],
    install: [
      'npm install --save-dev zxing-wasm@3.1.7 @zxing/library@0.23.0',
      'npm run vendor                  # lib/zxing-wasm-reader.js, lib/zxing_reader.wasm, lib/zxing.min.js',
      '',
      '# webapp/index.html, before the SAPUI5 bootstrap:',
      '#   <script src="lib/zxing.min.js"></script>',
      '#   <script src="lib/zxing-wasm-reader.js"></script>',
      '# webapp/sw.js: keep the three files in PRECACHE for offline use'
    ],
    steps: [
      'qr/QRScanner.js opens the camera with getUserMedia (HD 1920x1080 when selected).',
      'Every 200 ms a frame is drawn to a canvas and decoded by zxing-wasm (readBarcodes, QR only, tryHarder).',
      'Images are decoded with zxing-wasm, then BarcodeDetector, then ZXing JS as fallbacks.',
      'The text is decoded as UTF-8; util/QrContent.js recognises its type (link, Wi-Fi, contact, ...) and the real QR version is shown.'
    ],
    files: [
      file(WEB + 'qr/QRScanner.js', 'webapp/qr/. Camera + image scanning.'),
      file(WEB + 'util/QrContent.js', 'webapp/util/. Recognises the scanned payload type.'),
      file('scripts/vendor-libs.js', 'scripts/. Vendoring of the scanner libraries.'),
      file(WEB + 'index.html', 'webapp/index.html.'),
      ...NONSAP_PAGE
    ]
  },

  'nonsap.storage': {
    approach: 'Non-SAP',
    title: 'QR Code Storage — browser IndexedDB',
    mode: 'offline',
    offline: 'Works fully offline: data lives in this browser on this device (database "qr-nonsap"). It is not shared with other devices or users.',
    libraries: [
      { name: 'IndexedDB', what: 'Browser database (W3C standard). Stores content, metadata and the PNG image as a Blob; export/import as JSON for backup or moving to another device.', license: 'web standard (built into every browser)' },
      { name: 'StorageManager', what: 'navigator.storage.estimate() shows how much space is used.', license: 'web standard' }
    ],
    install: [
      '# Nothing to install - IndexedDB is built into the browser.',
      '# Copy nonsap/NonSapStore.js into webapp/nonsap/ and require it as "qr/app/nonsap/NonSapStore".'
    ],
    steps: [
      'Scanned codes are saved automatically; generated codes when you press Save, PNG, SVG or Print.',
      'Wi-Fi codes are never stored because they contain passwords.',
      'The Storage tab lists the codes with thumbnails; open, download, delete, export or import them.'
    ],
    files: [
      file(WEB + 'nonsap/NonSapStore.js', 'New folder webapp/nonsap/. IndexedDB storage.'),
      ...NONSAP_PAGE
    ]
  }
};

const comparison = {
  offline: [
    { capability: 'QR generation', sap: 'No - needs SAP Forms Service and backend', sapState: 'Error', nonsap: 'Yes - fully on the device', nonsapState: 'Success' },
    { capability: 'QR scanning', sap: 'Yes, after SAPUI5 + sap.ndc were loaded online once', sapState: 'Warning', nonsap: 'Yes - libraries precached', nonsapState: 'Success' },
    { capability: 'Recording a scan', sap: 'No - SAP HANA Cloud needs a connection', sapState: 'Error', nonsap: 'Yes - saved in the browser', nonsapState: 'Success' },
    { capability: 'QR storage', sap: 'No - central SAP HANA Cloud only', sapState: 'Error', nonsap: 'Yes - IndexedDB on the device', nonsapState: 'Success' },
    { capability: 'First start of the app', sap: 'Needs internet (SAPUI5 CDN, sign-in)', sapState: 'Error', nonsap: 'Needs internet once (SAPUI5 CDN, app files)', nonsapState: 'Warning' }
  ],
  rows: [
    { aspect: 'Generation technology', sap: 'SAP Forms Service by Adobe renders a PDF label from an XDP template with a QR barcode field (server side, on SAP BTP).', nonsap: 'qrcode-generator draws PNG / SVG in the browser.' },
    { aspect: 'Scanning technology', sap: 'sap.ndc.BarcodeScanner: SAP scan dialog, zxing-cpp WebAssembly inside SAPUI5; device scanner in SAP mobile containers / Zebra Enterprise Browser.', nonsap: 'zxing-wasm (zxing-cpp WebAssembly) + ZXing JS + BarcodeDetector with the app\'s own camera view (HD, camera choice).' },
    { aspect: 'Storage', sap: 'SAP HANA Cloud via SAP CAP, OData V4 (central, multi-user).', nonsap: 'Browser IndexedDB (per device, per browser profile).' },
    { aspect: 'Size by data', sap: 'Yes: backend chooses QR version 1-40 and printed size in mm.', nonsap: 'Yes: version 1-40, pixels per module, S-XL presets, live capacity meter.' },
    { aspect: 'Output', sap: 'Print-ready PDF label (vector), stored centrally.', nonsap: 'PNG, SVG, browser print sheet.' },
    { aspect: 'Internet / backend dependencies', sap: 'CAP backend, SAP HANA Cloud, SAP Forms Service by Adobe, XSUAA sign-in, SAPUI5 CDN.', nonsap: 'Only the first load of the app; nothing afterwards. No backend needed.' },
    { aspect: 'SAP BTP / SAP system integration', sap: 'Native: data in HANA, role-based access (XSUAA), audit log, OData service other apps or SAP S/4HANA can consume; standard SAP print/forms tooling.', nonsap: 'None by itself: codes stay on the device; export/import JSON or build your own sync.' },
    { aspect: 'Browser and device compatibility', sap: 'SAPUI5-supported browsers; camera needs getUserMedia + HTTPS; also SAP mobile containers and Zebra devices (laser scanner).', nonsap: 'Any current browser with WebAssembly (JS fallback otherwise); camera needs getUserMedia + HTTPS; IndexedDB everywhere.' },
    { aspect: 'Security', sap: 'Server-side authorization, central data with backups and encryption at rest, audit trail. QR content passes through the Forms service.', nonsap: 'Nothing leaves the device. But no central access control and no audit trail; anyone using the browser profile can read the stored codes.' },
    { aspect: 'Maintenance', sap: 'SAP-managed services and SAPUI5 upgrades; the XDP template is maintained in Adobe LiveCycle Designer.', nonsap: 'You track updates of the open-source libraries (qrcode-generator, zxing-wasm, ZXing JS) yourself.' },
    { aspect: 'Scalability', sap: 'Central and multi-user; HANA scales to millions of rows. Forms service throughput and cost grow per rendered document.', nonsap: 'Per device; limited by the browser storage quota; no sharing between devices or users.' },
    { aspect: 'Licensing and cost', sap: 'Paid SAP BTP services: Forms Service by Adobe (document blocks), SAP HANA Cloud, Cloud Foundry runtime. SAPUI5 under SAP license.', nonsap: 'Free: qrcode-generator (MIT), zxing-wasm (MIT), ZXing JS (Apache-2.0); IndexedDB built in.' },
    { aspect: 'Local development and testing', sap: 'SQLite + a mock Forms service locally; real QR rendering only with the BTP service.', nonsap: 'Completely local, no services needed.' }
  ],
  sapLimits: [
    'Generation needs a paid SAP Forms Service by Adobe subscription and a connection; nothing can be generated offline.',
    'SAPUI5 has no standard control that draws a QR code in the browser; the QR image only exists inside the PDF from the Forms service.',
    'The XDP template is hand-written XFA; it was validated against a local mock, not rendered by a real Forms service here. Check the first label on your subaccount and adjust it in Adobe LiveCycle Designer if needed.',
    'Storage is online only: browser SAPUI5 apps have no SAP standard offline store.',
    'sap.ndc is part of SAPUI5 only (not OpenUI5); its browser scanning needs HTTPS and is loaded from the SAPUI5 CDN, so it works offline only after it was used online once.',
    'Each rendered label costs a Forms service document; bulk label runs scale cost linearly.',
    'Every label is a PDF (several KB in HANA); very large volumes need a retention or archiving rule.'
  ],
  nonsapLimits: [
    'Data stays in one browser on one device: no sharing, no central backup, lost when browser data is cleared (Safari may evict after 7 days without use unless installed to the home screen).',
    'No server-side access control or audit trail for codes kept in the browser.',
    'You maintain the open-source libraries yourself (security fixes, browser changes).',
    'Very large QR codes (versions 30-40) need a big, sharp print and good light; phones often struggle with them.',
    'Without WebAssembly (very old browsers, strict CSP) scanning falls back to ZXing JS, which cannot read very dense codes.',
    'No integration with SAP systems unless you add your own sync to a backend.'
  ],
  recommendation: [
    'Use the SAP Standard approach when labels must be central, auditable, role-controlled and integrated with SAP BTP / SAP S/4HANA, and the devices are online.',
    'Use the Non-SAP approach when users must generate and scan without a connection, for quick ad-hoc codes, or when no paid SAP services are available.',
    'Combined in practice: scan with either engine on the device, generate official labels centrally with SAP Forms Service, and keep the master data in SAP HANA Cloud.'
  ]
};

// ---------------------------------------------------------------- Old approach (first version, already working on BTP)
const OLD_INSTALL = [
  '# Already part of this project — nothing extra to install or to buy.',
  'npm install                      # CAP backend (@sap/cds) + dev tools',
  'cd app/qr-app && npm install     # UI tooling; webapp/lib already contains qrcode.js and the ZXing engines',
  '# Deploy (same MTA as the rest of the app):',
  'npm run build:btp && npm run deploy:btp'
];
Object.assign(sections, {
  'old.generation': {
    approach: 'Old',
    title: 'QR Code Generation — CAP backend id + qrcode-generator image',
    mode: 'partial',
    offline: 'Online: the backend creates the QR id in SAP HANA Cloud. Offline: uses ids reserved earlier and syncs later. The image is always drawn in the browser.',
    libraries: [
      { name: 'SAP CAP', version: '@sap/cds 10', what: 'Action generateQR creates the permanent QR id and the item in SAP HANA Cloud.', license: 'SAP' },
      { name: 'qrcode-generator', version: '2.0.4', what: 'Draws the QR image (PNG / SVG / print) in the browser.', license: 'MIT', where: 'webapp/lib/qrcode.js via webapp/qr/QRGenerator.js' }
    ],
    install: OLD_INSTALL,
    steps: [
      'Open Old Approach > QR Code Generation > "Open Generate QR screen".',
      'Choose a category, enter the item details, click Generate.',
      'The QR id is stored in SAP HANA Cloud; download PNG / SVG or print the label.'
    ],
    files: [
      file(WEB + 'controller/Generate.controller.js', 'Generate screen controller.'),
      file(WEB + 'qr/QRGenerator.js', 'QR image generation (wrapper around qrcode-generator).'),
      file(WEB + 'service/QRDataService.js', 'Calls generateQR online, uses reserved ids offline.')
    ]
  },
  'old.scanning': {
    approach: 'Old',
    title: 'QR Code Scanning — app camera scanner (ZXing) + lookup in HANA',
    mode: 'partial',
    offline: 'Scanning works offline; the lookup uses data cached on the device and the scan is synced to SAP HANA Cloud later.',
    libraries: [
      { name: 'zxing-wasm / @zxing/library / BarcodeDetector', what: 'Decodes the QR code from the camera or an image.', license: 'MIT / Apache-2.0', where: 'webapp/qr/QRScanner.js' },
      { name: 'SAP CAP', what: 'Action resolveQR finds the QR record and logs the scan.', license: 'SAP' }
    ],
    install: OLD_INSTALL,
    steps: [
      'Open Old Approach > QR Code Scanning > "Open Scan QR screen".',
      'Start the camera (or upload a QR image).',
      'The item detail page opens; the scan is stored in the scan history.'
    ],
    files: [
      file(WEB + 'controller/Scan.controller.js', 'Scan screen controller.'),
      file(WEB + 'qr/QRScanner.js', 'Camera and image decoding.')
    ]
  },
  'old.storage': {
    approach: 'Old',
    title: 'QR Code Storage — SAP HANA Cloud (QRCode table)',
    mode: 'partial',
    offline: 'Central storage in SAP HANA Cloud (online). Records already viewed are cached in the browser for offline use.',
    libraries: [
      { name: 'SAP HANA Cloud + SAP CAP', what: 'QRCode, Equipment, scan history and submissions tables; OData V4 service /odata/v4/qr.', license: 'SAP' }
    ],
    install: OLD_INSTALL,
    steps: [
      'Open Old Approach > QR Code Storage > "Open QR code list".',
      'Search, filter and open any stored code.'
    ],
    files: [
      excerpt('db/schema.cds', 'Data model (complete file).', read('db/schema.cds')),
      file('srv/qr-service.cds', 'OData V4 service definition.')
    ]
  }
});

// short copy-paste code shown first in every tab
const SHORT = require('./short-code');
Object.keys(sections).forEach((k) => { sections[k].short = SHORT[k] || []; });

fs.writeFileSync(path.join(ROOT, WEB, 'model/codeSamples.json'), JSON.stringify(sections));
fs.writeFileSync(path.join(ROOT, WEB, 'model/comparison.json'), JSON.stringify(comparison, null, 1));

// ---------------------------------------------------------------- markdown document
const md = [];
const fence = (l, c) => '```' + l + '\n' + c.replace(/\n+$/, '') + '\n```';
md.push('# QR Codes: SAP Standard vs Non-SAP approach', '');
md.push('Generated by `scripts/gen-approach-docs.js` from the real source files — the code below is exactly the code in this project. In the app: menu **SAP Approach**, **Non-SAP Approach**, **Comparison**.', '');
md.push('Contents: [1. SAP Standard](#1-sap-standard-approach) · [2. Non-SAP](#2-non-sap-approach) · [3. Comparison](#3-comparison-limitations--drawbacks) · [4. Old approach](#4-old-approach-first-version-already-working-on-sap-btp) · [Run it](#how-to-run-both-approaches)', '');
const chapter = (num, name, keys) => {
  md.push(`## ${num}. ${name}`, '');
  keys.forEach((k, i) => {
    const s = sections[k];
    md.push(`### ${num}.${i + 1} ${s.title}`, '');
    md.push(`> **Offline:** ${s.offline}`, '');
    md.push('**Libraries and services**', '');
    s.libraries.forEach((l) => md.push(`- **${l.name}${l.version ? ' ' + l.version : ''}** — ${l.what}${l.license ? ' *License:* ' + l.license + '.' : ''}${l.where ? ' *Where:* ' + l.where + '.' : ''}`));
    md.push('', '**Installation**', '', fence('bash', s.install.join('\n')), '');
    md.push('**Step by step**', '');
    s.steps.forEach((st, j) => md.push(`${j + 1}. ${st}`));
    if (s.short && s.short.length) {
      md.push('', '**Short code (generate / scan / store only)**', '');
      s.short.forEach((c) => md.push(`##### ${c.title} — \`${c.path}\``, '', `*${c.where}*`, '', fence(lang(c.path), c.code), ''));
    }
    md.push('', '**Complete source files**', '');
    s.files.forEach((f) => {
      md.push(`#### \`${f.path}\``, '', `*${f.where}*`, '', fence(f.lang, f.code), '');
    });
  });
};
chapter(1, 'SAP Standard approach', ['sap.generation', 'sap.scanning', 'sap.storage']);
chapter(2, 'Non-SAP approach', ['nonsap.generation', 'nonsap.scanning', 'nonsap.storage']);
md.push('## 3. Comparison, limitations & drawbacks', '', '### What works offline after deployment', '');
md.push('| Capability | SAP Standard | Non-SAP |', '|---|---|---|');
comparison.offline.forEach((r) => md.push(`| ${r.capability} | ${r.sap} | ${r.nonsap} |`));
md.push('', '### Side by side', '', '| Aspect | SAP Standard | Non-SAP |', '|---|---|---|');
comparison.rows.forEach((r) => md.push(`| ${r.aspect} | ${r.sap} | ${r.nonsap} |`));
md.push('', '### SAP Standard — limitations and drawbacks', '');
comparison.sapLimits.forEach((l) => md.push('- ' + l));
md.push('', '### Non-SAP — limitations and drawbacks', '');
comparison.nonsapLimits.forEach((l) => md.push('- ' + l));
md.push('', '### Which one to choose', '');
comparison.recommendation.forEach((l) => md.push('- ' + l));
md.push('');
chapter(4, 'Old approach (first version, already working on SAP BTP)', ['old.generation', 'old.scanning', 'old.storage']);
md.push('', '## How to run both approaches', '', fence('bash', [
  '# Non-SAP approach only (no backend, no SAP services):',
  'npm install && npm run dev',
  '# open http://localhost:4004 > "Continue without sign-in (Non-SAP only)" > Non-SAP Approach',
  '',
  '# SAP approach locally (SQLite + mock Forms service):',
  'node test/mock-forms-service.js',
  'ADS_CREDENTIALS=\'{"uri":"http://localhost:4005","uaa":{"url":"http://localhost:4005","clientid":"qr","clientsecret":"secret"}}\' npm run dev',
  '# open http://localhost:4004, sign in as tech / tech > SAP Approach',
  '',
  '# Both on SAP BTP:',
  'npm run build:btp && npm run deploy:btp'
].join('\n')), '');
fs.writeFileSync(path.join(ROOT, 'docs/QR_APPROACHES.md'), md.join('\n'));
const kb = (p) => Math.round(fs.statSync(path.join(ROOT, p)).size / 1024);
console.log(`codeSamples.json ${kb(WEB + 'model/codeSamples.json')} KB, comparison.json ${kb(WEB + 'model/comparison.json')} KB, docs/QR_APPROACHES.md ${kb('docs/QR_APPROACHES.md')} KB`);
