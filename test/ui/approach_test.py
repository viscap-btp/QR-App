import asyncio, json, os, urllib.request, base64
from playwright.async_api import async_playwright

BASE = "http://localhost:4004/qr-app/webapp/index.html"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots")
os.makedirs(OUT, exist_ok=True)
CAM = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "cam_sap.y4m")
SCAN_TEXT = "SAP-QR-TEST-001 Ventilator ICU-7"
res, errors = [], []

def ok(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (" | " + str(x) if x != "" else ""), flush=True)

async def ui5_route(route):
    path = route.request.url.split("/resources/", 1)[1]
    try:
        r = await route.fetch(url="http://localhost:8080/resources/" + path); await route.fulfill(response=r)
    except Exception:
        await route.abort()

def api(path, user="viewer"):
    req = urllib.request.Request("http://localhost:4004" + path, headers={"Authorization": "Basic " + base64.b64encode(f"{user}:{user}".encode()).decode()})
    return json.loads(urllib.request.urlopen(req).read())

async def sv(page, p):
    return await page.evaluate("p => sap.ui.core.Element.getElementById('container-qrapp---sap').getModel('sv').getProperty(p)", p)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox",
            "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + CAM])
        ctx = await b.new_context(viewport={"width": 1400, "height": 950}, service_workers="block", permissions=["camera"])
        await ctx.route("https://ui5.sap.com/**", ui5_route)
        page = await ctx.new_page()
        page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e) + " @ " + (e.stack or "")[:500]))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

        # ---------- sign in as technician through the dialog
        await page.goto(BASE)
        await page.wait_for_selector("input[type=password]", timeout=120000)
        ok("login dialog offers 'Continue without sign-in (Non-SAP only)'", await page.get_by_role("button", name="Continue without sign-in (Non-SAP only)").count() == 1)
        await page.locator("input[id$=loginUser-inner]").fill("tech")
        await page.locator("input[id$=loginPass-inner]").fill("tech")
        await page.get_by_role("button", name="Sign in").click()
        await page.locator("text=Uses only SAP products >> visible=true").first.wait_for(timeout=60000)
        ok("app opens on the SAP Standard approach", "#/" not in page.url or page.url.endswith("#/"))

        nav = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---app--sideNav').getItem().getItems().filter(i => i.getVisible()).map(i => i.getText())")
        ok("menu shows the four sections", nav == ["SAP Approach", "Non-SAP Approach", "Comparison", "Old Approach"], nav)
        ok("header has no equipment-management shortcuts", await page.locator("button:has-text('Scan') >> visible=true").count() == 0)

        # ---------- SAP generation (Forms service mock)
        for _ in range(40):
            if await sv(page, "/forms/configured"): break
            await page.wait_for_timeout(250)
        ok("SAP Forms Service status shown as connected", await sv(page, "/forms/configured"), await sv(page, "/forms/host"))
        await page.locator("textarea[id*=sapGenContent]").fill(SCAN_TEXT)
        await page.get_by_role("button", name="Render with SAP Forms Service").click()
        for _ in range(60):
            if await sv(page, "/gen/result"): break
            await page.wait_for_timeout(250)
        r = await sv(page, "/gen/result")
        ok("render -> stored in SAP HANA (OData V4 action) with size by data", r and r["qrVersion"] == 3 and r["sizeClass"] == "Small", r)
        await page.wait_for_timeout(1500)
        ok("rendered PDF shown inline", await page.locator("iframe[title='QR label PDF']").count() == 1)
        last = json.loads(urllib.request.urlopen("http://localhost:4005/_last").read())
        ok("Forms service received the QR text + XDP with QR barcode", last.get("qrText") == SCAN_TEXT and last.get("size"), last)
        await page.screenshot(path=f"{OUT}/sap-generation.png")

        # code panels present and equal to the real file
        panels = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---sap--docsSapGeneration').getItems().length")
        ok("Generation tab shows implementation + code panels", panels > 8, f"{panels} items")
        pid = await page.evaluate("""() => { const box = sap.ui.core.Element.getElementById('container-qrapp---sap--docsSapGeneration');
          const p = box.getItems().find(i => i.isA && i.isA('sap.m.Panel') && i.getHeaderToolbar() && i.getHeaderToolbar().getContent()[0].getItems && i.getHeaderToolbar().getContent()[0].getItems()[0].getText() === 'srv/sap-forms-client.js');
          return p.getId(); }""")
        await page.locator(f"[id='{pid}-expandButton']").scroll_into_view_if_needed()
        await page.locator(f"[id='{pid}-expandButton']").click(timeout=10000)
        await page.wait_for_timeout(1500)
        await page.wait_for_timeout(800)
        shown = await page.evaluate("() => [...document.querySelectorAll('pre.qrCodeBlock code')].map(c => c.textContent).find(t => t.includes('renderQrLabel')) || ''")
        real = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "srv", "sap-forms-client.js")).read()
        ok("code shown in the app equals srv/sap-forms-client.js", shown.strip() == real.strip(), f"{len(shown)} vs {len(real)} chars")

        # ---------- SAP scanning with sap.ndc.BarcodeScanner (fake camera)
        await page.locator(".sapMITBFilter:has-text('QR Code Scanning') >> visible=true").first.click()
        await page.wait_for_timeout(1500)
        api_info = await sv(page, "/scan/api")
        ok("sap.ndc loaded, engine reported", bool(api_info), api_info)
        await page.get_by_role("button", name="Scan QR code").first.click()
        for _ in range(80):
            if await sv(page, "/scan/text"): break
            await page.wait_for_timeout(250)
        await page.wait_for_timeout(1500)
        ok("sap.ndc.BarcodeScanner reads the QR from the live camera", await sv(page, "/scan/text") == SCAN_TEXT, await sv(page, "/scan/text"))
        ok("scan matched in SAP HANA and recorded", await sv(page, "/scan/found"), await sv(page, "/scan/stored"))
        await page.screenshot(path=f"{OUT}/sap-scanning.png")

        # ---------- SAP storage (OData V4 table)
        await page.locator(".sapMITBFilter:has-text('QR Code Storage') >> visible=true").first.click()
        await page.wait_for_timeout(2500)
        rows = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---sap--sapCodesTable').getItems().length")
        ok("Storage tab lists the label from SAP HANA (OData V4 binding)", rows == 1, rows)
        codes = api("/odata/v4/sapqr/Codes?$select=scanCount,content")["value"]
        ok("scan counter persisted in database", codes and codes[0]["scanCount"] == 1, codes)
        await page.screenshot(path=f"{OUT}/sap-storage.png")
        await page.locator("button[title='Delete'] >> visible=true").first.click()
        await page.locator(".sapMDialog button:has-text('OK') >> visible=true").first.click()
        await page.wait_for_timeout(2000)
        ok("delete through the OData V4 model removes the row", len(api("/odata/v4/sapqr/Codes")["value"]) == 0)

        # ---------- Comparison page
        await page.goto(BASE + "#/compare")
        await page.locator("text=Side-by-side comparison >> visible=true").first.wait_for(timeout=30000)
        await page.wait_for_timeout(800)
        rows = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---compare').getModel('cmp').getProperty('/rows').length")
        ok("Comparison page with offline matrix, comparison rows and limitations", rows >= 10, rows)
        await page.screenshot(path=f"{OUT}/comparison.png", full_page=True)

        # ---------- old screens still reachable by URL (not in the menu)
        await page.goto(BASE + "#/qr/QR-EQP-10001")
        await page.locator("text=MRI Machine >> visible=true").first.wait_for(timeout=30000)
        ok("existing equipment screens still work by URL", True)
        await b.close()

    real = [e for e in errors if "favicon" not in e and "Failed to load resource" not in e]
    print("errors:", real[:6])
    print(f"\n{sum(res)} passed, {len(res) - sum(res)} failed")

asyncio.run(main())
