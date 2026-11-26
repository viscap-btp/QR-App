# Browser tests (Playwright + Chrome)

```bash
pip install playwright qrcode pillow && python -m playwright install chromium
sh fixtures/make_camera.sh            # fake camera for the SAP scan test (needs ffmpeg)
```

Start the servers first: UI5 tooling on :8080 (`cd app/qr-app && npx ui5 serve --port 8080`), `npm run mock:forms`,
and CAP with `ADS_CREDENTIALS` pointing to the mock (see the main README). Reset `db.sqlite` between runs.

| Script | What it checks |
|---|---|
| `approach_test.py` | SAP approach: Forms Service render → PDF → HANA/SQLite, code panels equal real files, sap.ndc live scan, OData V4 storage, delete, Comparison page |
| `studio_test.py` | Non-SAP approach: size by data, ECC, Unicode, all content types, dense v32/v40 decode, IndexedDB storage, export/import, Wi-Fi never stored (writes `fixtures/case*.png`) |
| `independence_test.py` | Non-SAP without sign-in, with the backend stopped and fully offline; SAP page offline message (run after `studio_test.py`) |
| `standalone_test.py` | Non-SAP served by UI5 tooling only, no CAP at all |
| `ui_test.py`, `cam_test.py` | Regression of the earlier screens (dashboard, detail, scan, generate, offline sync) |
| `old_short_test.py` | Four menu entries, short code shown first and open on all 9 tabs, Old Approach buttons open the working Generate / Scan / QR list screens |
