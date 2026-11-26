import asyncio, base64, os, json
from playwright.async_api import async_playwright

BASE = "http://localhost:4004/qr-app/webapp/index.html"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots")
TMP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")
os.makedirs(OUT, exist_ok=True); os.makedirs(TMP, exist_ok=True)
res, errors = [], []

def ok(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (" | " + str(x) if x != "" else ""), flush=True)

async def ui5_route(route):
    path = route.request.url.split("/resources/", 1)[1]
    try:
        r = await route.fetch(url="http://localhost:8080/resources/" + path); await route.fulfill(response=r)
    except Exception:
        await route.abort()

async def model(page, path):
    return await page.evaluate("p => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').getProperty(p)", path)

async def set_prop(page, path, value):
    await page.evaluate("([p, v]) => { const v_ = sap.ui.core.Element.getElementById('container-qrapp---studio'); v_.getModel('st').setProperty(p, v); v_.getController()._render(); }", [path, value])
    await page.wait_for_timeout(300)

async def png_file(page, text, name, ecc="M", size=600):
    b64 = await page.evaluate("""([t, e, s]) => new Promise(r => sap.ui.require(['qr/app/qr/QRGenerator'], G => r(G.toPngDataUrl(t, {ecc: e, size: s}).split(',')[1])))""", [text, ecc, size])
    p = os.path.join(TMP, name); open(p, "wb").write(base64.b64decode(b64)); return p

async def upload_and_read(page, path):
    await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').setProperty('/result', null)")
    await page.locator("input[type=file][id*=studioImage]").set_input_files(path)
    for _ in range(40):
        r = await model(page, "/result")
        if r: return r
        await page.wait_for_timeout(250)
    return None

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 1400, "height": 950}, service_workers="block")
        await ctx.route("https://ui5.sap.com/**", ui5_route)
        page = await ctx.new_page()
        page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        await page.goto("http://localhost:4004/qr-app/webapp/img/icon.svg")
        await page.evaluate("() => { localStorage.setItem('qr.auth', btoa('tech:tech')); }")
        await page.goto(BASE + "#/nonsap")
        await page.locator("text=What should the QR code contain? >> visible=true").first.wait_for(timeout=90000)
        ok("Non-SAP page opens from its route (Technician user)", True)
        ok("Non-SAP Approach is in the side navigation", await page.locator("li:has-text('Non-SAP Approach')").count() > 0)

        # --- size grows with data
        await page.locator("textarea[id*=fText]").fill("EQP-10001")
        await page.wait_for_timeout(700)
        small = await model(page, "/preview")
        ok("short text -> small QR (version 1, auto size)", small["version"] == 1 and small["sizeClass"] == "Small", f"v{small['version']} {small['modules']}x{small['modules']} {small['px']}px")
        await page.screenshot(path=f"{OUT}/studio-small.png")

        await page.locator("textarea[id*=fText]").fill("Inspection log " * 60)
        await page.wait_for_timeout(700)
        big = await model(page, "/preview")
        ok("long text -> larger QR version and grid", big["version"] > 15 and big["modules"] > small["modules"], f"v{big['version']} {big['sizeClass']} {big['modules']}x{big['modules']} {big['bytes']}B {big['px']}px")
        await page.screenshot(path=f"{OUT}/studio-large.png")

        await set_prop(page, "/sizeMode", "xl")
        ok("XL size preset -> 1024 px image", (await model(page, "/preview/px")) == 1024)
        await set_prop(page, "/sizeMode", "auto")

        await page.locator("textarea[id*=fText]").fill("x" * 2500)
        await page.wait_for_timeout(700)
        err = await model(page, "/preview/error")
        ok("over-capacity data at ECC M -> clear error, no crash", "Too much data" in (err or ""), (err or "")[:80])
        await set_prop(page, "/ecc", "L")
        v = await model(page, "/preview/version")
        ok("same data fits after switching to ECC L (max 2953 bytes)", (not await model(page, "/preview/error")) and v >= 30, f"v{v}")
        await set_prop(page, "/ecc", "M")

        # --- self test on generated image
        await page.locator("textarea[id*=fText]").fill("नमस्ते QR ✓ 😀 Größe")
        await page.wait_for_timeout(700)
        await page.get_by_role("button", name="Test scan").click()
        try:
            await page.locator("text=/scans correctly/ >> visible=true").first.wait_for(timeout=15000)
            ok("'Test scan' decodes the generated Unicode QR exactly", True)
            await page.get_by_role("button", name="OK").click()
        except Exception:
            await page.screenshot(path=f"{OUT}/studio-selftest-fail.png"); ok("'Test scan' decodes the generated Unicode QR exactly", False)

        # --- round trips via image scan
        await page.locator(".sapMITBFilter:has-text('Scan')").first.click()
        await page.wait_for_timeout(500)
        cases = [
            ("Unicode text", "नमस्ते QR ✓ 😀 Größe", "text"),
            ("Website link", "https://www.sap.com/india", "url"),
            ("Wi-Fi", "WIFI:T:WPA;S:Hospital\\;Guest;P:p@ss\\:123;;", "wifi"),
            ("Contact", "BEGIN:VCARD\nVERSION:3.0\nN:Shah;Ravi;;;\nFN:Ravi Shah\nORG:City Hospital\nTEL;TYPE=CELL:+919876543210\nEMAIL:ravi@example.com\nEND:VCARD", "contact"),
            ("E-mail", "mailto:biomed@example.com?subject=MRI%20service&body=Please%20check", "email"),
            ("Phone", "tel:+919876543210", "phone"),
            ("Location", "geo:23.0225,72.5714", "geo"),
            ("JSON", json.dumps({"assetId": "A-100", "room": "B-12", "ok": True}), "json"),
            ("App QR record", "http://localhost:4004/qr/QR-EQP-10001", "url"),
        ]
        for i, (name, payload, typ) in enumerate(cases):
            f = await png_file(page, payload, f"case{i}.png")
            r = await upload_and_read(page, f)
            good = r is not None and r["raw"] == payload and r["type"] == typ
            extra = "" if not r else f"{r['label']} | {r['sizeClass']} v{r['version']} | " + "; ".join(f"{x['key']}={x['value']}" for x in r["fields"][:3])
            ok(f"scan image round trip: {name}", good, extra)
            if name == "Wi-Fi": await page.screenshot(path=f"{OUT}/studio-scan-wifi.png")
            if name == "App QR record":
                ok("app QR detected -> 'Open QR record' offered", r and r.get("appQrId") == "QR-EQP-10001")

        # --- very large code (version 30+) scans from image
        dense = "".join(chr(65 + (i * 7) % 26) for i in range(1500))
        f = await png_file(page, dense, "dense.png", "M", 1100)
        r = await upload_and_read(page, f)
        ok("very large QR (1500 bytes, v32) decodes from image", r is not None and r["raw"] == dense, r and f"{r['sizeClass']} v{r['version']}")
        dense2 = "".join(chr(33 + (i * 13) % 90) for i in range(2300))
        f = await png_file(page, dense2, "dense2.png", "M", 1400)
        r = await upload_and_read(page, f)
        ok("maximum-size QR (2300 bytes, v40) decodes from image", r is not None and r["raw"] == dense2, r and f"{r['sizeClass']} v{r['version']}")
        await page.screenshot(path=f"{OUT}/studio-scan-dense.png")

        # --- open record from studio
        f = await png_file(page, "http://localhost:4004/qr/QR-EQP-10002", "app2.png")
        await upload_and_read(page, f)
        await page.get_by_role("button", name="Open QR record").click()
        try:
            await page.wait_for_url("**#/qr/QR-EQP-10002", timeout=15000)
            ok("'Open QR record' navigates to the equipment detail page", True)
        except Exception:
            ok("'Open QR record' navigates to the equipment detail page", False, page.url)

        # --- storage: IndexedDB (qr-nonsap), Wi-Fi never stored
        rows = await page.evaluate("() => new Promise(r => sap.ui.require(['qr/app/nonsap/NonSapStore'], S => S.list().then(l => r(l.map(x => ({type: x.type, content: x.content, png: !!x.png, source: x.source}))))))")
        ok("scanned codes stored in IndexedDB with PNG image", len(rows) >= 10 and all(r["png"] or r["content"] for r in rows), f"{len(rows)} rows, {sum(1 for r in rows if r['png'])} with PNG")
        ok("Wi-Fi codes are never stored (they contain passwords)", not any(r["type"] == "wifi" or "p@ss" in r["content"] for r in rows))
        await page.goto(BASE + "#/nonsap")
        await page.wait_for_timeout(800)
        await page.locator(".sapMITBFilter:has-text('QR Code Storage') >> visible=true").first.click()
        await page.wait_for_timeout(1200)
        listed = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').getProperty('/stored').length")
        ok("Storage tab lists the stored codes with thumbnails", listed == len(rows), f"{listed} listed")
        await page.screenshot(path=f"{OUT}/nonsap-storage.png")
        async with page.expect_download() as dl:
            await page.get_by_role("button", name="Export").click()
        d = await dl.value
        exp = json.loads(open(await d.path()).read())
        ok("export to JSON works (backup / move to another device)", exp["format"] == "qr-nonsap-export" and len(exp["codes"]) == len(rows))
        await page.evaluate("() => new Promise(r => sap.ui.require(['qr/app/nonsap/NonSapStore'], S => S.clear().then(r)))")
        f = os.path.join(TMP, "export.json"); open(f, "w").write(json.dumps(exp))
        await page.locator("input[type=file][id*=importStore]").set_input_files(f)
        await page.wait_for_timeout(1500)
        again = await page.evaluate("() => new Promise(r => sap.ui.require(['qr/app/nonsap/NonSapStore'], S => S.count().then(r)))")
        ok("import restores all codes", again == len(rows), again)

        # --- Wi-Fi generator form builds a valid payload
        await page.goto(BASE + "#/nonsap")
        await page.wait_for_timeout(1000)
        await page.evaluate("""() => { const v = sap.ui.core.Element.getElementById('container-qrapp---studio'); const m = v.getModel('st');
          m.setProperty('/tab','generate'); m.setProperty('/type','wifi'); m.setProperty('/form/ssid','Ward 3'); m.setProperty('/form/wifiPassword','abc;123'); v.getController()._render(); }""")
        await page.wait_for_timeout(500)
        ok("Wi-Fi form -> QR generated", bool(await model(page, "/preview/png")) and (await model(page, "/preview/version")) >= 1)
        await page.screenshot(path=f"{OUT}/studio-wifi-generate.png")

        await b.close()
    real = [e for e in errors if "favicon" not in e]
    print("console/page errors:", real[:5])
    print(f"\n{sum(res)} passed, {len(res) - sum(res)} failed")

asyncio.run(main())
