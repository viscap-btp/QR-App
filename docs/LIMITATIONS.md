# Limitations and drawbacks

An honest list of what this delivery does **not** do, or does with trade-offs. Read this before using the app in production.

## A. What was and was not tested

| Area | Tested | Not tested |
|---|---|---|
| Backend (CAP + SQLite) | 21 automated end-to-end API tests (`npm run test:api`), all passing: generation, roles, resolve, invalid/unknown/inactive QR, scan de-duplication, idempotent submissions/uploads/scans, PDF upload + download by another user, file spoofing, conflict flag, 409 on concurrent edit, offline registration, bulk, lifecycle, regenerate, public endpoint | SAP HANA Cloud at runtime (only `cds build --production` HANA artifact generation was verified) |
| UI | 22 checks in headless Chrome against **OpenUI5 1.120.51** served locally: login, all 11 screens, QR image upload → decode → record, manual search by serial, generation, download-for-offline, offline open from IndexedDB, offline submission with PDF, survival across refresh, automatic sync on reconnect with server verification, viewer read-only | The **SAPUI5 CDN** build referenced in `index.html` (the build machine could not reach ui5.sap.com; OpenUI5 and SAPUI5 share these libraries, but test once on the real CDN) |
| Offline reload | Service worker served app shell + UI5 runtime with the network off (Chrome) | Safari/iOS, Firefox |
| Camera scanning | Live camera tested in Chrome with a **simulated webcam** (video file as camera): main Scan page (ZXing JS) opened the record; QR Studio camera (zxing-wasm, HD) read a 1500-byte version-32 code | Real Android/iPhone cameras, focus/lighting, front/back switching and USB webcams must still be tested on devices |
| QR Studio | 24 browser checks + 5 behind the approuter: auto size by data, S–XL, capacity limit, ECC switch, Unicode/emoji, round-trip of text/link/Wi-Fi/vCard/e-mail/phone/geo/JSON/app link, version 32 and version 40 images, history, Wi-Fi not stored, offline generate + decode | Very glossy, curved or damaged real labels |
| Label printing | Print page generation | Physical label printers / label sizes |
| BTP | `mbt build` produces a valid `.mtar` (CAP srv, HANA deployer, HTML5 content with `qrapp.zip`, approuter, destinations). The built HTML5 app was run behind a real `@sap/approuter` 23 locally: welcome page, app-relative OData calls, printed-link redirect `/qr/<id>`, CSRF token on POST, service worker under `/qrapp/`, offline reload | **Not deployed to a BTP subaccount**: XSUAA login, role collections, HANA Cloud runtime, the HTML5 repo runtime service and SAP Build Work Zone were not exercised. Do the first deployment in a dev space and run the smoke test in `docs/DEPLOY_BTP.md` §5 |

Locally the approuter could not enforce CSRF (it does so only on authenticated routes); the token handling was verified to send tokens, not to recover from a rejected token.

## B. Scanning

1. **Camera needs HTTPS.** Browsers allow camera access only on `https://` or `localhost`. Opening the app on a phone via `http://192.168.x.x:4004` will **not** allow in-app camera scanning. Workarounds: deploy to BTP (HTTPS), use a tunnel with HTTPS, use the phone's own camera app (it opens the QR URL), or use *Upload QR Image*.
2. ZXing is a JavaScript decoder: slower than native scanners on low-end phones, and weak with tiny, damaged, glossy or poorly lit labels. Print labels at least ~2 cm wide.
3. Front/rear camera choice depends on the browser exposing `facingMode`; some desktop browsers show generic camera names until permission is granted.
4. `sap.ndc.BarcodeScanner` is offered as an option only; its behaviour differs between SAP mobile containers and plain browsers.
5. The phone camera-app route (`/qr/<id>`) requires sign-in through the browser; it does not open a native app.

## C. Offline

1. **First use must be online** (sign-in, UI5 runtime, data). Only QR records that were opened or explicitly downloaded are available offline; others show "not available offline".
2. The UI5 runtime cache contains only modules loaded while online. Library preloads cover the standard controls, but visit each screen once online after an update to be safe.
3. **iOS / Safari can evict IndexedDB** for sites not used for ~7 days unless installed to the home screen; any browser may evict under storage pressure. `navigator.storage.persist()` is requested but not guaranteed. Clearing browser data **deletes pending, unsynchronized work**.
4. No Background Sync: synchronization runs while the app is open (on reconnect, every 30 s, when the tab becomes visible, or manually). Safari does not support Background Sync at all.
5. Offline generation needs identifiers **reserved in advance** per category; lifecycle changes (status, reassign, regenerate, master-data edit), bulk generation, analytics and administration are **online-only** by design.
6. Server documents can be viewed offline only if they were opened on that device before.
7. Offline role checks use the roles cached at last sign-in; the server re-checks during sync and rejects (marks *failed*) anything the user is no longer allowed to do.
8. Timestamps of offline work come from the device clock (wrong clocks give wrong "captured at" times; the server also stores its own receive time).

## D. Synchronization & conflicts

1. Submissions are **append-only**: concurrent offline submissions never overwrite each other, but there is **no merge** — submissions made against an older record version are only *flagged* as conflicts for human review.
2. Master-data edits use optimistic locking (version check, HTTP 409 + reload). There is no field-level merge dialog.
3. Uploads are not chunked or resumable: a failed 20 MB upload restarts from zero; files travel base64-encoded inside JSON (+33 % size, held in server memory).
4. `offlineIndex` downloads the full QR list in one call — fine for thousands of QR codes, not for hundreds of thousands (needs delta sync / paging).

## E. Security

1. **Sequential identifiers are guessable** (`QR-EQP-10001, 10002 …`). The public endpoint (no login, categories flagged *Public view*) can therefore be enumerated. Keep *Public view* off for sensitive categories, or switch to random/signed identifiers before publishing codes publicly. There is **no rate limiting**.
2. Local development uses CAP **mocked users with Basic auth**; credentials are kept base64-encoded in `localStorage`. This is for development only — on BTP the app automatically switches to the Approuter/XSUAA session (`authMode: "auto"`).
3. Uploaded files are checked by extension, size and magic bytes only — **no antivirus scanning**, no content disarm. Office files are downloaded, not rendered.
4. Logs (`QRAccessLog`, `QRScanHistory`, `AuditLog`) grow with every scan; there is no retention/purge job. Audit entries are normal table rows (not tamper-proof).
5. SheetJS (`xlsx` 0.18.5, the last version on npm) has published vulnerabilities (prototype pollution, ReDoS) when parsing crafted files. Import is admin-only and runs in the browser, but replace it with the current build from cdn.sheetjs.com for production.
6. No CSP header is set (UI5 from CDN + inline bootstrap make a strict CSP a separate task). Basic hardening headers are set by `srv/server.js`.

## F. Data & storage

1. Documents are stored as `LargeBinary` in the database. Simple and transactional, but HANA Cloud storage is expensive and backups grow. For volume, move content to SAP Object Store / Document Management Service (`srv/document-service.js` is the single place to change).
2. In SAP Build Work Zone the app URL is long and tenant-specific, so printed QR codes always point to the **standalone approuter** (`QR_BASE_URL`); scanning opens the app there, not inside the Work Zone shell.
3. The QR image contains the base URL at generation time (`QR_BASE_URL`, or the request host). **Set the final domain before printing labels**; if the domain changes later, old labels need a redirect from the old domain. Seed records use `http://localhost:4004`.
4. Analytics aggregate in Node.js after reading rows — fine for typical hospital fleets, slow for millions of scan rows (move to CDS views / HANA calculations).
5. Bulk generation: max 1000 rows per run and 10 MB file; a single large request may hit Approuter/gateway timeouts on BTP — import in chunks.

## G. QR Studio

1. Version-40 codes (up to ~2.3 KB) are hard for phone cameras in practice: they need a large, sharp print (the screen shows the minimum print width) and good light. Keep printed codes small (Auto shows the size class).
2. The scanner shows scanned **Wi-Fi passwords** on screen (that is the purpose of a Wi-Fi code); they are not stored in history.
3. Links from unknown QR codes are only opened after a confirmation showing the full address — but the app cannot tell if a site is malicious.
4. vCard parsing reads the common fields (name, company, title, phone, e-mail, website, address); exotic vCard properties are shown only in the raw content.
5. Non-SAP storage lives in the browser's IndexedDB (`qr-nonsap`) on one device; it is lost when browser data is cleared (use Export/Import as a backup) and is not synchronized or audited.
6. zxing-wasm needs WebAssembly (all current browsers). Where it is blocked (very old browsers, strict CSP without `wasm-unsafe-eval`), scanning falls back to the JavaScript engine, which cannot read very dense codes.
7. The app bundle grew by ~1 MB (the `.wasm` engine); first load after deployment takes slightly longer, afterwards it is cached.

## G2. SAP vs Non-SAP approach (full comparison in the app: menu "Comparison", and in `docs/QR_APPROACHES.md`)

1. **SAP generation needs internet and the backend**: SAP Forms Service by Adobe is a cloud REST service, so the SAP page shows an offline message instead of generating. The Non-SAP generator works fully offline.
2. The XFA label template (`srv/forms/QRLabel.xdp`) and the REST call were tested **against a local mock of the Forms Service API**, not against a real `adsrestapi` instance. Test one render on your subaccount after binding the service; adjust the template in Adobe LiveCycle Designer if your Forms Service rejects it.
3. The Forms Service is a **paid** BTP service (consumption-based per rendered document request); the Non-SAP libraries are free (MIT / Apache-2.0).
4. `sap.ndc.BarcodeScanner` is **SAPUI5-only** (not in OpenUI5) and uses a ZXing-C++ engine bundled in SAPUI5; it reads normal labels well but offers fewer options (no image-file scan API, no engine choice). It works offline once SAPUI5 is cached.
5. SAP storage (HANA Cloud) needs a connection; scans recorded on the SAP page while offline are not queued. Non-SAP storage works offline but stays on the device.
6. Scanning with real phone cameras was not tested here (only a simulated camera and image files in Chrome).
7. The service worker caches SAPUI5 from the CDN in CORS mode. If a corporate proxy strips CORS headers, those files are not cached and the app needs a connection to start.

## H. Functional gaps / trade-offs

1. Charts are lightweight custom SVG (not `sap.viz`): no drill-down, zoom or chart export.
2. Label printing uses the browser print dialog (A4 grid). No direct ZPL/thermal-printer integration, no label template designer.
3. Only English UI texts; i18n is partial (navigation/titles in `i18n.properties`, most labels inline).
4. Accessibility (screen readers, contrast) not formally audited; standard UI5 controls provide the baseline.
5. Users/roles screen documents intended roles only; real role assignment happens in the BTP cockpit (role collections).
6. No notifications/e-mails (e.g. inspection due), no scheduling of inspections, no integration with SAP S/4HANA Plant Maintenance or SAP Asset Performance Management.
7. No multi-tenancy, no organisational authorization (e.g. technicians limited to their department) — every authenticated user sees all QR records.
8. Regulatory: not validated for GxP / 21 CFR Part 11 (no electronic signatures, no validated audit trail). Use as an operational tool, not as the system of record for regulated maintenance evidence without validation.
9. No automated UI test suite in UI5 terms (OPA5 / wdi5); the included Playwright script is a smoke test.
