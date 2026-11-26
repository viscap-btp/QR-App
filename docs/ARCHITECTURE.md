# QR Equipment Manager — Architecture (Phase 1 deliverables)

Diagrams are Mermaid; they render on GitHub, in VS Code (Markdown Preview Mermaid) and in SAP Business Application Studio.

---

## 0. Why the QR identity is the central reference

A QR code is the one thing that is **physically attached** to the machine and that **every device can read without integration**. Making it the primary key of the business model gives:

| Property | How the design achieves it |
|---|---|
| **Permanent** | `QRCode.qrId` (e.g. `QR-EQP-10001`) is the primary key, never reused, never regenerated. Archived is a terminal state. |
| **Device-independent** | The QR only contains a stable URL `https://<host>/qr/<qrId>`. Any camera (in-app, phone camera app, webcam, image file) yields the same id. |
| **Decoupled from equipment** | `QRCode → Equipment/Product` is an association, not the key. A label can be reassigned (audited) without losing its history; equipment can be replaced without reprinting. |
| **Single history** | Scans, submissions, documents, inspections, maintenance, status changes all carry `qr_qrId`. One query returns the full life of the asset. |
| **Offline-safe** | Ids are allocated by the server (or reserved in blocks for offline use), so two offline devices can never create the same id. |
| **No sensitive data in the code** | The image holds only the URL; everything else is fetched after authentication and authorization. |

---

## 1. QR-centric architecture

```
                       ┌──────────────── QR identity (qrId) ────────────────┐
  Generate ─► Print ─► │  Scan ─► Validate ─► Identify ─► Detail page        │ ─► Submit info / upload docs
                       │        (any device, online or offline)              │      (append-only history)
                       └─────────────────────────────────────────────────────┘
```

Every module starts from, or returns to, a `qrId`:

| Module | Entry point | Writes against |
|---|---|---|
| Dashboard | KPIs per QR status | — |
| Generate / Bulk | category → `qrId` | `QRCode`, `QRStatusHistory` |
| Scan (camera, webcam, image, manual, SAP scanner, URL) | raw text → `qrId` | `QRScanHistory`, `QRAccessLog` |
| QR Detail (central page, route `/qr/{qrId}`) | `qrId` | — |
| Submissions | `qrId` | `QRSubmission`, `QRSubmissionField`, `QRInspection`, `QRMaintenance` |
| Documents | `qrId` (+ optional submission) | `QRDocument` |
| Lifecycle | `qrId` | `QRCode.status`, `QRStatusHistory`, `AuditLog` |
| Offline / Sync | outbox keyed by client UUID, grouped by `qrId` | all of the above, idempotently |
| Analytics | aggregates per `qrId` | — |

## 2. System architecture

```mermaid
flowchart LR
  subgraph Devices["Any device (desktop, laptop webcam, Android, iPhone)"]
    UI["SAPUI5 / Fiori app\nXML views + JSONModel"]
    SW["Service Worker\napp shell + UI5 runtime cache"]
    IDB[("IndexedDB\nrecords · index · outbox · files")]
    LIBS["Vendored libs\nqrcode-generator · ZXing · JSZip · SheetJS"]
    UI --- SW
    UI --- IDB
    UI --- LIBS
  end
  CAM["Camera / webcam\n(MediaDevices API)"] --> UI
  PHONE["Phone camera app"] -->|opens https://host/qr/QR-…| AR

  subgraph BTP["SAP BTP Cloud Foundry"]
    AR["Standalone Approuter\nXSUAA login, routing"]
    H5[("HTML5 Application Repository\nqrapp.zip (UI)")]
    DEST["Destination service\nsrv-api"]
    AR --> H5
    AR -.-> DEST
    SRV["CAP Node.js\nQRService · EquipmentService · PublicService"]
    UAA["XSUAA\nAdmin / Technician / Viewer"]
    DB[("SAP HANA Cloud\nHDI container")]
    AR --> SRV
    AR -.-> UAA
    SRV --> DB
  end
  UI -->|OData V4 / JSON| AR
```

Local development replaces Approuter/XSUAA/HANA with CAP mocked users and SQLite; the UI is served by CAP from `app/`. All UI → backend URLs are app-relative (`odata/v4/...`), so the same build runs locally, behind the standalone approuter (`/qrapp/odata/...`) and in SAP Build Work Zone. Deployment details: [`DEPLOY_BTP.md`](DEPLOY_BTP.md).

## 3. Database ER diagram

```mermaid
erDiagram
  QRCategory ||--o{ QRCode : classifies
  Equipment  |o--o{ QRCode : "linked to (0..1 active)"
  Product    |o--o{ QRCode : "linked to (0..1 active)"
  QRCode ||--o{ QRScanHistory : scans
  QRCode ||--o{ QRSubmission : submissions
  QRSubmission ||--o{ QRSubmissionField : fields
  QRCode ||--o{ QRDocument : documents
  QRSubmission |o--o{ QRDocument : attachments
  QRCode ||--o{ QRInspection : inspections
  QRCode ||--o{ QRMaintenance : maintenance
  QRSubmission |o--o{ QRInspection : creates
  QRSubmission |o--o{ QRMaintenance : creates
  QRCode ||--o{ QRStatusHistory : lifecycle
  QRCode |o--o{ QRAccessLog : access
  QRCode |o--o{ QRSyncLog : "sync (by qrId)"
  User ||--o{ AuditLog : "acts (by user id)"

  QRCode {
    string qrId PK "QR-EQP-10001"
    string category_code FK
    string status "Generated|PendingRegistration|Active|Inactive|Expired|Archived"
    string url "stable resolve URL"
    uuid equipment_ID FK
    uuid product_ID FK
    int printVersion "label reprints"
    int version "optimistic lock"
    int scanCount
    timestamp lastScannedAt
    string customFields "JSON"
  }
  QRSubmission {
    uuid ID PK
    string clientSubmissionId UK "idempotency key"
    string qr_qrId FK
    string submissionType
    string source "online|offline"
    int baseVersion
    bool conflict
  }
  QRDocument {
    uuid ID PK
    string clientDocumentId UK "idempotency key"
    string qr_qrId FK
    uuid submission_ID FK
    string fileName
    binary content
  }
```

Relationship notes

* **QRCode ↔ Equipment/Product** — separate identities. A non-archived QR points to at most one item and an item has at most one non-archived QR (enforced in `createOne` and `reassign`).
* **Compositions** (scans, submissions, documents, inspections, maintenance, status history) belong to the QR; they all carry `qr_qrId`.
* **QRSubmission** is append-only. Inspections/maintenance rows reference the submission that produced them; documents may reference a submission or only the QR.
* **QRSyncLog / QRAccessLog / AuditLog** are technical logs (sync outcomes, every resolve/view incl. unknown codes, every create/change).
* **User** documents intended roles; authorization is enforced by the identity provider (XSUAA role collections / mocked users).

## 4. QR code generation workflow

```mermaid
sequenceDiagram
  actor A as Admin
  participant UI as Generate view
  participant S as QRService.generateQR
  participant DB as DB
  A->>UI: category + item data
  UI->>S: generateQR(category, data)
  S->>DB: atomic sequence increment (compare-and-set on nextSequence)
  S->>DB: create/link Equipment|Product (reject if already linked)
  S->>DB: insert QRCode {qrId, url=/qr/qrId, status}
  S->>DB: QRStatusHistory "Generated", AuditLog
  S-->>UI: snapshot
  UI->>UI: render PNG/SVG locally (qrcode-generator), caption = qrId
  A->>UI: download PNG/SVG · print label · share secure URL
```

* **Bulk:** Excel/CSV → client-side parse (SheetJS) → preview → `bulkGenerate` (≤ 1000 rows, invalid rows reported, valid rows created) → ZIP of PNGs (JSZip) / label sheet.
* **Offline generation:** while online the admin reserves N ids (`reserveIds` → status *Generated*). Offline, the next reserved id is used, the label can be printed immediately, and a `register` operation is queued; on sync `generateQR({reservedQrId})` links the item. Replays return *Duplicate*.
* **Regeneration** = new `printVersion` of the same `qrId`; old and new labels resolve to the same record.

## 5. Multi-device scanning workflow

```mermaid
flowchart TD
  A1[Mobile camera\nZXing via getUserMedia] --> R
  A2[Laptop/USB webcam\ncamera picker] --> R
  A3[Uploaded image\nBarcodeDetector → ZXing fallback] --> R
  A4[Manual search\nqrId / equipment / product / serial / URL] --> R
  A5[SAP sap.ndc.BarcodeScanner\noptional] --> R
  A6[Phone camera app\nopens /qr/qrId → redirect] --> R
  R[Duplicate guard 3 s] --> P{Parse locally}
  P -- invalid --> E1[“Not a valid QR for this system”]
  P -- ok --> O{Online?}
  O -- yes --> S[resolveQR on server\nvalidate · identify · log scan · status check]
  O -- no --> L[IndexedDB records / index\nqueue scan event]
  S --> D{found?}
  L --> D
  D -- unknown --> E2[Unknown / not available offline]
  D -- found --> DP[QR Detail page\nview-only if Inactive/Archived]
```

Handled cases: invalid code, foreign URL, unknown id, inactive/archived/expired (view-only), duplicate frames and repeated scans (client 3 s + server 5 s de-duplication), network errors (offline path), no camera, permission denied, camera busy, insecure context (HTTP on a phone).

## 6. QR → information submission workflow

1. Technician opens the QR (any scan channel). `canSubmit` = status *Active* AND role Technician/Admin.
2. Form fields come from `model/formConfig.json` (Inspection / Maintenance / General; add types or fields without code changes).
3. On *Submit* the client creates `clientSubmissionId` (UUID), stores the submission and every attachment in the **IndexedDB outbox first**, then triggers sync.
4. Server `submit` is idempotent on `clientSubmissionId`, rejects non-active QRs (422), stores generic fields in `QRSubmissionField`, and creates `QRInspection` / `QRMaintenance` rows from targeted fields.
5. If the QR's `version` moved on since the client's snapshot (`baseVersion`), the submission is still stored but flagged `conflict=true` (nothing is overwritten).

## 7. QR → document storage workflow

1. Files are validated on the client (extension, size) and queued with their own `clientDocumentId`; the blob is kept in IndexedDB.
2. SyncManager uploads FIFO (after the owning submission), showing progress (XHR upload events).
3. Server validates extension whitelist, size, and **magic bytes** (PDF/PNG/JPG/OOXML/OLE) so a renamed `.exe` is refused; stores the binary on `QRDocument.content`, linked to QR (+ submission).
4. Download/preview via OData media stream `Documents(ID)/content`; opened documents are cached locally for later offline viewing.

## 8. Offline architecture

| Layer | Technology | Content |
|---|---|---|
| App shell | Service Worker (precache, stale-while-revalidate) | all views, controllers, i18n, vendored libs |
| UI5 runtime | Service Worker (cache-first, versioned CDN URL) | UI5 modules, themes, icon font loaded while online |
| Data | IndexedDB `records` | full QR snapshots (detail page offline) |
| Search | IndexedDB `index` | light list of all QRs (qrId, equipment id, product id, serial) |
| Writes | IndexedDB `outbox` + `files` | submissions, documents (blobs), scans, offline registrations |
| Generation | IndexedDB `reserved` | QR ids reserved for offline generation |

Records are cached whenever a QR is opened online, or in bulk via *Offline Synchronization → Download all QR records* / *QR List → Make available offline*. Never-downloaded QRs show "not available offline".

## 9. Synchronization architecture

```mermaid
stateDiagram-v2
  [*] --> pending: write (online or offline)
  pending --> syncing: online / interval / app visible / manual
  syncing --> [*]: server Created or Duplicate → delete local item
  syncing --> pending: network error (stop) · 5xx/408/429 (exponential backoff) · 401/403 (re-login)
  syncing --> failed: other 4xx (e.g. QR deactivated meanwhile)
  failed --> pending: user Retry
  failed --> [*]: user Discard (explicit, confirmed)
```

* Triggers: `online` event, every 30 s (after `/health` ping), tab becomes visible, app start, manual button.
* Ordering: FIFO by `createdAt`; documents wait for their submission; items for an offline-generated QR wait for its registration.
* Idempotency keys: `clientSubmissionId`, `clientDocumentId`, scan event UUID, reserved `qrId`.
* Conflict detection: append-only submissions are flagged (`baseVersion < version`); master-data edits use compare-and-set on `version` → HTTP 409 with a *Reload* option.
* Pending data is deleted **only** after server confirmation or an explicit user discard.

## 10. SAP standard vs third-party libraries

| Need | SAP standard option | Verdict | Used |
|---|---|---|---|
| QR **generation** | No SAPUI5 control generates QR images (sap.ndc only scans) | Not available | **qrcode-generator** (MIT, ~50 KB, no deps, PNG + SVG, works offline) |
| Mobile camera scanning | `sap.ndc.BarcodeScanner` — best in SAP Mobile Start / native containers; in browsers it opens its own dialog and has limited camera selection | Offered as an option, not primary | **ZXing (@zxing/library)** as primary: same engine on Android, iOS Safari and desktop |
| Desktop webcam with camera picker, start/stop | Not covered by sap.ndc | Not available | ZXing + `navigator.mediaDevices` |
| Decode from uploaded image | Not covered | Not available | Native `BarcodeDetector` when present, ZXing fallback |
| Dense / any-size QR **decoding** (QR Studio camera, all image uploads) | sap.ndc uses zxing-cpp natively but is not usable as a library | Not available as API | **zxing-wasm** (zxing-cpp compiled to WebAssembly, MIT); engine file `lib/zxing_reader.wasm` served locally, no CDN; reads up to version 40; falls back to BarcodeDetector → ZXing JS |
| Any-data payloads (Wi-Fi, vCard, mailto, tel, SMSTO, geo, JSON) | — | — | own helper `util/QrContent.js` using the standard formats phone cameras understand |
| Excel import | `sap.ui.export` exports only | Not available for import | **SheetJS (xlsx)** |
| Bulk ZIP download | — | — | **JSZip** |
| Charts | `sap.viz` (SAPUI5 only, heavy) | Avoided so the app runs on OpenUI5 too and fully offline | small built-in SVG charts (`util/Charts.js`) |
| UI | sap.m, sap.f, sap.tnt, sap.uxap, sap.ui.layout, sap.ui.unified | Used everywhere | — |
| Offline | SAP has no browser offline store for UI5 freestyle apps | — | IndexedDB + Service Worker (web standards) |

All third-party libraries are vendored into `webapp/lib` (same origin → cached → offline).

## 11. Project folder structure

```
qr-medical-equipment/
├── package.json · .cdsrc.json · mta.yaml · xs-security.json · .gitignore
├── db/
│   ├── schema.cds                     15 entities around QRCode
│   └── data/                          seed CSVs (categories, equipment, QR codes, users)
├── srv/
│   ├── qr-service.cds / .js           generation, resolve, snapshot, lifecycle, dashboard, analytics
│   ├── equipment-service.cds / .js    Admin master data + PublicService
│   ├── document-service.js            upload validation & storage (idempotent)
│   ├── sync-service.js                submissions & scan replay (idempotent, conflict flag)
│   ├── server.js                      /qr/:id redirect, headers, URL back-fill
│   └── lib/util.js                    parsing, transitions, helpers
├── app/qr-app/
│   ├── ui5.yaml · package.json        UI5 tooling (ui5 serve)
│   ├── ui5-deploy.yaml                build for the HTML5 repo → dist/qrapp.zip
│   └── webapp/
│       ├── index.html · manifest.json · Component.js · sw.js · pwa.webmanifest
│       ├── xs-app.json                routes inside the HTML5 repo app (odata → srv-api)
│       ├── view/ controller/ fragment/   12 screens (incl. QR Studio) + login + submission dialog
│       ├── qr/        QRGenerator (size analysis, UTF-8) · QRScanner (zxing-wasm + ZXing JS) · LabelPrinter
│       ├── offline/   LocalDB (IndexedDB)
│       ├── sync/      SyncManager (outbox)
│       ├── service/   Api (HTTP) · QRDataService (offline-first facade)
│       ├── model/     formConfig.json (extensible forms)
│       ├── util/      formatter · QrUtil · Charts · QrContent (any-data payloads)
│       ├── lib/       vendored qrcode · zxing · zxing-wasm (+ .wasm) · jszip · xlsx
│       ├── css/ i18n/ img/
├── approuter/                         standalone approuter: xs-app.json + package.json
├── scripts/vendor-libs.js
├── test/api-e2e.test.js · test/ui/ui_test.py
└── docs/ARCHITECTURE.md · docs/DEPLOY_BTP.md · docs/LIMITATIONS.md
```

## 12. Development roadmap (status in this delivery)

| Phase | Scope | Status |
|---|---|---|
| 1 | Requirements, QR-centric architecture | ✅ this document |
| 2 | Project setup, UI5 environment | ✅ CAP + UI5 tooling, SW, PWA manifest |
| 3 | CAP backend & DB | ✅ 15 entities, 3 services, seed data |
| 4 | Generation & registration | ✅ single, bulk, offline (reserved ids), PNG/SVG, labels, share |
| 5 | Scanning (mobile, webcam, image, manual, SAP scanner, URL) | ✅ (live camera not testable in CI — see LIMITATIONS) |
| 6 | Detail page & association | ✅ |
| 7 | Submissions | ✅ configurable forms, history, conflict flag |
| 8 | Documents | ✅ validation, progress, retry, preview, download |
| 9 | Offline & IndexedDB | ✅ |
| 10 | Sync & conflicts | ✅ outbox, backoff, idempotency, 409 handling |
| 11 | Lifecycle & authorization | ✅ transitions, reassign, regenerate, roles, public view |
| 12 | Analytics & reports | ✅ trends, top/never scanned, channels, online/offline, failures, CSV export |
| 13 | Testing | ✅ 21 API tests + 22 browser checks (scope in LIMITATIONS) |
| 15 | QR Studio (any-data generation, size by data, universal scanner) | ✅ |
| 14 | BTP deployment (HTML5 Application Repository) | ⚠️ `mbt build` produces the .mtar; UI build verified behind a real `@sap/approuter` locally; not yet deployed to a BTP subaccount |

Suggested next increments: object-store document storage, delta sync for very large fleets, non-guessable QR ids for public codes, OPA5 UI tests, ZPL thermal-printer output, full i18n.

## 13. QR Studio — generic QR generation and scanning

```mermaid
flowchart LR
  F[Form: text · link · Wi-Fi · contact · e-mail · phone · SMS · location · JSON] --> B[QrContent.build → standard payload]
  B --> A[QRGenerator.analyse → bytes, version 1-40, grid, capacity %]
  A --> S{Size}
  S -- Auto --> P1[pixels per module 10 / 7 / 5 / 4 by version]
  S -- S/M/L/XL --> P2[256 / 384 / 512 / 1024 px]
  P1 --> G[qrcode-generator → PNG / SVG / print]
  P2 --> G
  C[Camera HD frames every 200 ms / image file] --> W[zxing-wasm readBarcodes]
  W -- not available --> J[BarcodeDetector → ZXing JS]
  W --> D[QrContent.detect → type + fields + real version]
  J --> D
  D --> R[Result: copy · save · open link (confirm) · open QR record · edit in generator]
```

* Entirely client-side: no backend call, no new tables; works offline (service worker caches the libraries and the `.wasm` engine).
* QR capacity (byte mode, version 40): L 2953 · M 2331 · Q 1663 · H 1273 bytes — larger input is rejected with a clear message.
* History: last 30 items in the browser's localStorage on that device only; Wi-Fi payloads (passwords) are never stored.
