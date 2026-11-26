# Deploying to SAP BTP (Cloud Foundry) with the HTML5 Application Repository

The whole project ships as **one MTA archive** (`.mtar`). One `cf deploy` creates everything:

| MTA module / resource | What it becomes on BTP |
|---|---|
| `qrapp` (type `html5`) | builds the SAPUI5 app → `qrapp.zip` |
| `qr-app-content` (`com.sap.application.content`) | uploads `qrapp.zip` into the **HTML5 Application Repository** (`html5-apps-repo`, plan `app-host`) |
| `qr-approuter` (`approuter.nodejs`) | standalone approuter: XSUAA login, serves the UI from the HTML5 repo (`html5-apps-repo`, plan `app-runtime`), routes `/odata` and `/qr/<id>` to CAP |
| `qr-srv` (`nodejs`) | CAP backend (OData V4) |
| `qr-db-deployer` (`hdb`) | creates tables + seed data in an **SAP HANA Cloud** HDI container |
| `qr-destination-service` + `qr-destination-content` | destination `srv-api` + HTML5 repo/XSUAA destinations, so the app also runs in **SAP Build Work Zone** (managed approuter) |
| `qr-uaa` (`xsuaa`) | login + roles Admin / Technician / Viewer from `xs-security.json` |

```
Browser / phone ──► qr-approuter ──► /qrapp/*      ──► HTML5 Application Repository (qrapp.zip)
                        │            /qrapp/odata/* ──► destination srv-api ──► qr-srv (CAP) ──► HANA Cloud
                        │            /qr/<id>       ──► qr-srv ──302──► /qrapp/index.html#/qr/<id>
                        └── XSUAA login
```

## 1. Prerequisites (once per subaccount)

1. **Cloud Foundry environment** enabled and a space created.
2. **Entitlements** in the subaccount (Cockpit → Entitlements):
   * SAP HANA Cloud (`hana-cloud`, plan `hana` or `hana-free`) **and** SAP HANA Schemas & HDI Containers (`hana`, plan `hdi-shared`)
   * HTML5 Application Repository Service (`html5-apps-repo`, plans `app-host` and `app-runtime`)
   * Authorization & Trust Management (`xsuaa`, plan `application`)
   * Destination Service (`destination`, plan `lite`)
   * Cloud Foundry Runtime memory: ≥ 1.5 GB
   * *(SAP approach, QR generation)* **SAP Forms Service by Adobe** (`adsrestapi`, plan `standard`). The MTA creates the instance `qr-forms-adobe` and binds it to `qr-srv`; the resource is marked `optional`, so deployment still succeeds without the entitlement — the SAP page then shows "Forms Service not configured" while scanning, storage and the whole Non-SAP approach keep working. After adding the entitlement later, redeploy or run `cf create-service adsrestapi standard qr-forms-adobe && cf bind-service qr-srv qr-forms-adobe && cf restage qr-srv`.
3. A **SAP HANA Cloud instance** in the space (or shared to it) that is **running** — HANA Cloud free/trial instances stop every night; start it before deploying.
4. Tools on your machine (or use SAP Business Application Studio, where they are pre-installed):
   ```bash
   node -v                      # 22.12+ or 24
   npm i -g mbt                 # MTA Build Tool
   # cf CLI v8: https://github.com/cloudfoundry/cli
   cf install-plugin multiapps  # adds cf deploy
   ```

## 2. Build

From the project root:

```bash
npm run build:btp        # = mbt build -t mta_archives
```

This runs `npm ci`, `cds build --production` (→ `gen/srv`, `gen/db`), the UI5 build (→ `app/qr-app/dist/qrapp.zip`) and packs `mta_archives/qr-medical-equipment_1.0.0.mtar` (~13 MB).

## 3. Deploy

```bash
cf login -a https://api.cf.<region>.hana.ondemand.com     # e.g. api.cf.eu10.hana.ondemand.com
cf target -o <org> -s <space>
npm run deploy:btp       # = cf deploy mta_archives/qr-medical-equipment_1.0.0.mtar
```

First deployment takes ~5–10 minutes (service creation). Find the URL with:

```bash
cf app qr-approuter      # routes: <org>-<space>-qr-approuter.cfapps.<region>.hana.ondemand.com
```

## 4. Assign roles

Cockpit → Security → **Role Collections** → assign your users to:

| Role collection | Can do |
|---|---|
| `QR_Administrator` | everything (generate, bulk, lifecycle, admin, reports) |
| `QR_Technician` | scan, submit information, upload documents |
| `QR_Viewer` | scan and view |

Log out and in again after assigning (roles are read at login).

## 5. Open the app

* **Standalone approuter (main URL — use this one for printed QR codes):**
  `https://<approuter-host>/` → redirects to `/qrapp/index.html`
* **Cockpit → HTML5 Applications:** the app appears as `qrapp` (service `qrmedical`) and can be added to **SAP Build Work Zone** as a tile via the content manager (Channel Manager → refresh HTML5 Apps).

Smoke test after deployment:
1. Open the approuter URL, sign in, the dashboard shows the 4 seed QR codes.
2. Open `https://<approuter-host>/qr/QR-EQP-10001` → MRI detail page.
3. As `QR_Administrator`: Generate QR → the image encodes `https://<approuter-host>/qr/QR-...`.
4. Phone: scan that code with the in-app scanner (HTTPS → camera works) and with the phone camera app.

## 6. Important settings

| Setting | Where | Why |
|---|---|---|
| `QR_BASE_URL` | `mta.yaml → qr-srv → properties` (defaults to the approuter URL) | Domain encoded in every **printed** QR code. If you use a custom domain, set it here **before printing labels**. |
| `QR_APP_PATH` | `mta.yaml → qr-srv → properties` (`/qrapp/index.html`) | Where `/qr/<id>` redirects. Must match the app path in the HTML5 repo (`sap.app.id` without dots). |
| `sap.cloud.service` | `webapp/manifest.json` (`qrmedical`) | Groups the app for the managed approuter / Work Zone. Must equal `sap.cloud.service` in `mta.yaml → qr-destination-content`. |
| `sizeLimit` | `mta.yaml → qr-html5-repo-host` | Repository quota (MB); the app is ~1.2 MB (incl. the zxing-wasm engine). |
| `VERSION` | `webapp/sw.js` | Bump on every UI release so devices drop the old cached UI. |
| `applicationVersion` | `webapp/manifest.json` | Bump with each release; the HTML5 repo serves the latest version. |

## 7. Updating

Change code → bump `sw.js VERSION` (UI changes) → `npm run build:btp && npm run deploy:btp`. Data in HANA is kept; new seed CSVs are **not** re-imported over existing data — remove `db/data/*.csv` for production if you do not want demo records.

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `qr-db-deployer` fails with connection error | HANA Cloud instance stopped, or not mapped/shared to this space (HANA Cloud Central → Instance Mapping). |
| 404 on `/qrapp/index.html` | `qr-app-content` did not run or the app id differs; check `cf html5-list -u` (plugin `html5-plugin`) and the `welcomeFile` in `approuter/xs-app.json`. |
| 403 *Forbidden* on save | Role collection missing, or CSRF: the app fetches tokens automatically; clear cookies if a session is stale. |
| Old UI after redeploy | Service worker cache: bump `VERSION` in `sw.js`, reload twice. |
| Work Zone tile cannot load data | Destination `srv-api` missing in the destination service; redeploy, or check Cockpit → Destinations. |
| QR codes point to the wrong host | `QR_BASE_URL`; existing labels keep their URL — use *Manage → Regenerate* to reprint with the new host. |

`cf logs qr-srv --recent` and `cf logs qr-approuter --recent` show server-side errors.
