# QR Equipment Manager

QR-centric medical equipment & product management — **SAP CAP (Node.js) + SAPUI5/Fiori**, offline-first.

Every operation starts from, or updates, one permanent QR identity (`QR-EQP-10001`). Generate a code on a desktop, print it, scan it with a phone (online or offline), submit inspection data and upload documents, and see everything again from any other device.

## QR codes: SAP vs Non-SAP (start here)

The app opens on four menu entries:

| Menu | Route | What it shows |
|---|---|---|
| **SAP Approach** | `#/` | Generation with **SAP Forms Service by Adobe** (PDF label with a QR barcode), scanning with **`sap.ndc.BarcodeScanner`**, storage in **SAP HANA Cloud** via CAP OData V4 |
| **Non-SAP Approach** | `#/nonsap` | Generation with **qrcode-generator**, scanning with **zxing-wasm** (+ `@zxing/library` / BarcodeDetector), storage in the browser's **IndexedDB** |
| **Comparison** | `#/compare` | Offline matrix, internet/backend dependencies, BTP integration, browsers/devices, security, maintenance, scalability, licensing, limitations of both |
| **Old Approach** | `#/old` | The first version, already working on BTP: QR id stored in **SAP HANA Cloud** by CAP, image drawn by **qrcode-generator**, scanning with the app's **ZXing** camera scanner. Buttons open its Generate, Scan and QR list screens. No paid SAP service needed |

Every tab starts with the **short code** needed to generate, scan or store a QR code (copy button, file path). Below it, collapsed, are the libraries, installation commands, steps and the **complete source files** (with exact paths) — the code shown in the app is read from the real files at build time (`npm run docs`). The same content is in [`docs/QR_APPROACHES.md`](docs/QR_APPROACHES.md).

**Run each approach on its own**

```bash
# Non-SAP only — no backend, no login, works offline
cd app/qr-app && npm install && npx ui5 serve --port 8080
# open http://localhost:8080/index.html  →  "Continue without sign-in (Non-SAP only)"

# SAP approach locally (CAP + mock of the Forms Service REST API)
npm install
npm run mock:forms                       # terminal 1: mock on :4005
ADS_CREDENTIALS='{"uri":"http://localhost:4005","uaa":{"url":"http://localhost:4005","clientid":"qr","clientsecret":"secret"}}' npx cds watch   # terminal 2
# open http://localhost:4004/qr-app/webapp/index.html, sign in as tech/tech
```

On BTP the SAP approach uses the real Forms Service binding `qr-forms-adobe` (see [`docs/DEPLOY_BTP.md`](docs/DEPLOY_BTP.md)). The other earlier screens (Bulk, Analytics, Admin, …) are hidden from the menu but still work by URL.

* Architecture & Phase-1 deliverables (diagrams, ER model, workflows, library comparison, roadmap): [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
* **Limitations and drawbacks** — read before production use: [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md)

## Features

| Module | Highlights |
|---|---|
| QR Dashboard | totals, active/inactive, scanned, pending registration, pending information, with documents, pending offline sync, recent generated/scanned, quick actions, status chart |
| Generate QR | category-based ids, item master data, custom fields, PNG/SVG download, label print, secure share link, **offline generation** via reserved ids |
| Bulk generation | Excel template, Excel/CSV import with preview, up to 1000 per run, ZIP of PNGs, label sheets |
| Scan QR | mobile rear/front camera, laptop/USB webcam with camera picker, start/stop, QR image upload, manual search (QR id, equipment id, product id, serial, URL), optional SAP `sap.ndc.BarcodeScanner`, phone camera app via stable URL |
| **QR Studio** (`#/studio`) | generate a QR code from **any data** (text incl. Unicode, link, Wi-Fi, contact card, e-mail, phone, SMS, location, JSON); QR version 1–40 and image size chosen automatically from the data size (or S/M/L/XL), error-correction L/M/Q/H, colours, caption, live capacity meter, minimum print size, PNG/SVG/print, built-in "Test scan"; scan **any** QR code (camera in HD or image) with type detection, real QR version, safe link opening and history on the device — all open source, fully offline |
| QR Detail (`#/qr/{qrId}`) | QR info & image, equipment/product info, custom fields, latest inspection/maintenance, submissions, documents, scan/lifecycle/inspection/maintenance history |
| Submissions | configurable forms (`model/formConfig.json`), append-only history, attachments, conflict flag |
| Documents | PDF/DOC/DOCX/XLS/XLSX/JPG/JPEG/PNG, size limits, magic-byte validation, upload progress, retry, preview, download |
| Offline | Service Worker + IndexedDB: cached records, offline search, scanning, submissions, document blobs, local scan history |
| Sync | outbox with client UUIDs, idempotent server, FIFO, exponential backoff, failed-item retry/discard, conflict detection |
| Lifecycle | Generated → Pending Registration → Active ↔ Inactive / Expired → Archived, reassign (audited), regenerate (same identity) |
| Analytics | scans/generation trend, most scanned, never scanned, scan channels, online vs offline, sync failures, CSV export |
| Security | roles Admin / Technician / Viewer, server-side validation, audit & access logs, whitelisted public view |

## Run locally

Prerequisites: Node.js 22.12+ (or 24), npm.

```bash
npm install
npm run dev          # creates db/qr.sqlite with seed data and starts CAP on http://localhost:4004
```

Open **http://localhost:4004** (redirects to the app). Demo users:

| User / password | Role |
|---|---|
| `admin` / `admin` | Administrator (everything) |
| `tech` / `tech` | Technician (scan, submit, upload) |
| `viewer` / `viewer` | Viewer (scan, read) |

Seed QR codes: `QR-EQP-10001` (MRI, active), `QR-EQP-10002` (CT, active), `QR-EQP-10003` (ventilator, **inactive**), `QR-MEQ-20001` (monitor, pending registration).

The vendored browser libraries are already in `app/qr-app/webapp/lib`. To refresh them: `npm run vendor`.

### Scan from a phone during development

Camera access needs HTTPS. Either use the phone's normal camera app on a printed label (it opens `http://<your-pc-ip>:4004/qr/<id>` — set `QR_BASE_URL=http://<your-pc-ip>:4004` **before generating** the labels), or expose the server via an HTTPS tunnel, or deploy to BTP.

```bash
QR_BASE_URL=http://192.168.1.20:4004 npm start
```

### Standalone UI development (optional)

```bash
cd app/qr-app && npm install && npm run serve   # UI5 tooling on :8080, proxies /odata to :4004
```

## Tests

```bash
npm run dev            # terminal 1
npm run test:api       # terminal 2 — 21 end-to-end API tests
```

`test/ui/ui_test.py` is the Playwright smoke test used during development (Python + Chrome, routes the UI5 CDN to a local `ui5 serve`); see its header.

## Configuration

| Where | Setting |
|---|---|
| `package.json → cds.qr` | `baseUrl`, `maxFileSizeMB`, `allowedExtensions` (server) |
| env `QR_BASE_URL` | base URL encoded in new QR codes (overrides `cds.qr.baseUrl`) |
| `webapp/manifest.json → sap.ui5.config` | `authMode` (`auto` = Basic on localhost, SSO elsewhere), client file size, sync interval |
| `webapp/model/formConfig.json` | submission types and fields |
| `webapp/sw.js → VERSION` | bump on every UI release so devices refresh the cached shell |

## Deploy to SAP BTP (HTML5 Application Repository)

The UI is deployed to the **HTML5 Application Repository**, the CAP backend and HANA Cloud database as Cloud Foundry modules, all in one MTA:

```bash
npm i -g mbt && cf install-plugin multiapps     # once
npm run build:btp                               # -> mta_archives/qr-medical-equipment_1.0.0.mtar
cf login -a https://api.cf.<region>.hana.ondemand.com
npm run deploy:btp
```

Then assign the role collections `QR_Administrator`, `QR_Technician`, `QR_Viewer`, and open the `qr-approuter` URL (the app runs at `/qrapp/index.html`). It also appears under Cockpit → HTML5 Applications and can be added to SAP Build Work Zone.

Full step-by-step guide with entitlements, settings and troubleshooting: [`docs/DEPLOY_BTP.md`](docs/DEPLOY_BTP.md).

## Project structure

See [ARCHITECTURE §11](docs/ARCHITECTURE.md#11-project-folder-structure).
