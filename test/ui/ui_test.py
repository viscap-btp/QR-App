import asyncio, json, sys, os, base64
from playwright.async_api import async_playwright

BASE = "http://localhost:4004/qr-app/webapp/index.html"
UI5 = "http://localhost:8080/resources/"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots")
os.makedirs(OUT, exist_ok=True)
errors = []
results = []

def ok(name, cond, extra=""):
    results.append((name, bool(cond), extra))
    print(("PASS " if cond else "FAIL ") + name + (" " + extra if extra else ""), flush=True)

async def ui5_route(route):
    url = route.request.url
    path = url.split("/resources/", 1)[1]
    try:
        resp = await route.fetch(url=UI5 + path)
        await route.fulfill(response=resp)
    except Exception as e:
        await route.abort()

async def wait_idle(page, ms=800):
    await page.wait_for_timeout(ms)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await browser.new_context(viewport={"width": 1400, "height": 900}, service_workers="block")
        await ctx.route("https://ui5.sap.com/**", ui5_route)
        page = await ctx.new_page()
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))

        await page.goto(BASE)
        await page.wait_for_selector("input[type=password]", timeout=60000)
        ok("login dialog shown", True)
        await page.locator("input[id$=loginUser-inner]").fill("admin")
        await page.locator("input[id$=loginPass-inner]").fill("admin")
        await page.get_by_role("button", name="Sign in").click()
        await page.wait_for_timeout(1500)
        await page.goto(BASE + "#/dashboard")  # hidden from the menu, still reachable by URL
        await page.wait_for_selector("text=One QR code = one permanent identity", timeout=30000)
        await wait_idle(page, 1500)
        ok("dashboard loads", await page.locator("text=Total QR codes").count() > 0)
        await page.screenshot(path=f"{OUT}/01-dashboard.png", full_page=True)

        # Detail page
        await page.goto(BASE + "#/qr/QR-EQP-10001")
        await page.wait_for_selector("text=MRI Machine", timeout=30000)
        await wait_idle(page, 1500)
        ok("detail page shows equipment", await page.locator("text=Siemens Healthineers").count() > 0)
        ok("detail shows QR image", await page.locator("img[src^='data:image/png']").count() > 0)
        await page.screenshot(path=f"{OUT}/02-detail.png")

        # QR image decode via upload: generate PNG of QR-EQP-10002 URL in page
        png_b64 = await page.evaluate("""() => new Promise(r => sap.ui.require(['qr/app/qr/QRGenerator'], G => r(G.toPngDataUrl(location.origin + '/qr/QR-EQP-10002', {size: 400}).split(',')[1])))""")
        open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "qr.png"), "wb").write(base64.b64decode(png_b64))
        await page.goto(BASE + "#/scan")
        await page.wait_for_selector(".sapMITBFilter:has-text('Upload QR Image')", timeout=20000)
        await page.locator(".sapMITBFilter:has-text('Upload QR Image')").first.click()
        await wait_idle(page, 600)
        await page.screenshot(path=f"{OUT}/03-scan.png")
        await page.locator("input[type=file][id*=imageUploader]").set_input_files(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "qr.png"))
        try:
            await page.wait_for_url("**#/qr/QR-EQP-10002", timeout=20000)
            ok("Test 3: uploaded QR image decoded and opened record", True)
        except Exception as e:
            ok("Test 3: uploaded QR image decoded and opened record", False, page.url)

        # Manual search by serial
        await page.goto(BASE + "#/scan")
        await wait_idle(page, 800)
        await page.locator(".sapMITBFilter:has-text('Manual Search')").first.click()
        sf = page.locator("input[type=search]").first
        await sf.fill("SN-CT-55310")
        await sf.press("Enter")
        try:
            await page.wait_for_url("**#/qr/QR-EQP-10002", timeout=15000)
            ok("manual search by serial opens record", True)
        except Exception:
            ok("manual search by serial opens record", False, page.url)

        # Generate page
        await page.goto(BASE + "#/generate")
        await page.wait_for_selector("text=1. Category and item information", timeout=20000)
        await wait_idle(page, 1000)
        name = page.locator("xpath=//label[.//*[text()='Name'] or text()='Name']/following::input[1]").first
        await name.fill("UI Test Infusion Pump")
        await page.get_by_role("button", name="Generate QR Code").click()
        await page.wait_for_selector("text=Open record", timeout=20000)
        await wait_idle(page, 800)
        gen_id = await page.evaluate("() => sap.ui.core.Element.getElementById ? null : null")
        ok("generate QR shows generated code", await page.locator("text=/QR-EQP-\\d+/").count() > 0)
        await page.screenshot(path=f"{OUT}/04-generate.png")

        # list, analytics, sync, admin, bulk, submissions, documents
        for route, marker, shot in [("list", "QR codes (", "05-list"), ("analytics", "Scans (columns)", "06-analytics"), ("sync", "Synchronization queue", "07-sync"),
                                    ("admin", "Categories", "08-admin"), ("bulk", "Download template", "09-bulk"), ("submissions", "Submissions (", "10-submissions"), ("documents", "Documents (", "11-documents")]:
            await page.goto(BASE + "#/" + route)
            try:
                await page.locator(f"text={marker} >> visible=true").first.wait_for(timeout=20000)
                await wait_idle(page, 1200)
                ok(f"page {route} renders", True)
            except Exception:
                ok(f"page {route} renders", False)
            await page.screenshot(path=f"{OUT}/{shot}.png")

        # Make records available offline then go offline
        await page.goto(BASE + "#/sync")
        await page.wait_for_selector("text=Download all QR records", timeout=15000)
        await page.get_by_role("button", name="Download all QR records").click()
        await page.wait_for_selector("text=/QR records available offline/", timeout=30000)
        ok("download all records for offline", True)

        # warm UI5 modules used by the submission dialog while online (in production the CDN library-preload + service worker cover this)
        await page.goto(BASE + "#/qr/QR-EQP-10001")
        await wait_idle(page, 3000)
        await page.screenshot(path=f"{OUT}/dbg-warm.png")
        await page.locator("text=MRI Machine >> visible=true").first.wait_for(timeout=30000)
        await page.get_by_role("button", name="New submission").click()
        await page.wait_for_selector("text=Machine condition", timeout=20000)
        await page.get_by_role("button", name="Cancel").click()
        await wait_idle(page, 800)
        await ctx.set_offline(True)
        await page.evaluate("() => window.dispatchEvent(new Event('offline'))")
        await page.goto(BASE + "#/scan") if False else None
        await page.evaluate("() => { location.hash = '#/scan'; }")
        await wait_idle(page, 800)
        await page.locator(".sapMITBFilter:has-text('Manual Search')").first.click()
        sf = page.locator("input[type=search]").first
        await sf.fill("QR-EQP-10001")
        await sf.press("Enter")
        try:
            await page.wait_for_url("**#/qr/QR-EQP-10001", timeout=15000)
            await page.wait_for_selector("text=Offline copy from", timeout=15000)
            ok("Test 6: offline scan opens cached record", True)
        except Exception:
            ok("Test 6: offline scan opens cached record", False, page.url)
        await page.screenshot(path=f"{OUT}/12-offline-detail.png")

        # offline submission with a PDF attachment
        await page.get_by_role("button", name="New submission").click()
        await page.wait_for_selector("text=Machine condition", timeout=10000)
        await wait_idle(page, 600)
        # select condition
        await page.locator("xpath=//label[.//*[text()='Machine condition'] or text()='Machine condition']/following::*[contains(@class,'sapMSlt')][1]").first.click()
        await page.locator(".sapMSelectList li:has-text('Fair') >> visible=true").first.click()
        pdf = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "report.pdf")
        open(pdf, "wb").write(b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF")
        await page.locator("input[type=file][id*=subFiles]").set_input_files(pdf)
        await wait_idle(page, 500)
        await page.screenshot(path=f"{OUT}/13-offline-submission.png")
        await page.get_by_role("button", name="Submit").click()
        await page.wait_for_selector("text=/waiting for/i", timeout=10000)
        ok("offline submission + document queued locally", True)
        n = await page.evaluate("() => new Promise(r => sap.ui.require(['qr/app/offline/LocalDB'], D => D.count('outbox').then(r)))")
        ok("outbox holds pending items", n >= 2, f"outbox={n}")

        # Test 7: reload the page while the backend is unreachable -> pending submission + file must still be on the device
        is_api = lambda u: "localhost:4004" in u and ("/odata/v4/" in u or u.endswith("/health"))
        await ctx.route(is_api, lambda r: r.abort("internetdisconnected"))
        await ctx.set_offline(False)
        await page.reload()
        try:
            await page.locator("text=MRI Machine >> visible=true").first.wait_for(timeout=30000)
        except Exception:
            await page.screenshot(path=f"{OUT}/dbg-reload.png")
            print("URL", page.url, errors[-5:])
        await wait_idle(page, 2000)
        st = await page.evaluate("() => new Promise(r => sap.ui.require(['qr/app/offline/LocalDB'], D => Promise.all([D.count('outbox'), D.all('files')]).then(x => r({outbox: x[0], files: x[1].filter(f => f.blob && f.blob.size > 0).length}))))")
        ok("Test 7: pending submission + file survive a browser refresh", st["outbox"] >= 2 and st["files"] >= 1, str(st))
        await page.screenshot(path=f"{OUT}/13b-after-refresh-pending.png")
        await ctx.unroute(is_api)
        await page.evaluate("() => window.dispatchEvent(new Event('online'))")

        # Test 8: back online -> auto sync
        await page.wait_for_timeout(6000)
        left = await page.evaluate("() => new Promise(r => sap.ui.require(['qr/app/offline/LocalDB'], D => D.count('outbox').then(r)))")
        ok("Test 8: reconnect -> automatic synchronization empties the outbox", left == 0, f"outbox={left}")
        import urllib.request, base64 as b64
        req = urllib.request.Request("http://localhost:4004/odata/v4/qr/snapshot(qrId='QR-EQP-10001')", headers={"Authorization": "Basic " + b64.b64encode(b"viewer:viewer").decode()})
        snap = json.loads(json.loads(urllib.request.urlopen(req).read())["value"])
        offl = [x for x in snap["submissions"] if x["source"] == "offline"]
        docs = [d for d in snap["documents"] if d["fileName"] == "report.pdf"]
        ok("Test 8: server stored the offline submission + PDF against QR-EQP-10001", len(offl) >= 1 and len(docs) >= 1 and docs[0]["submission_ID"] == offl[0]["ID"], f"subs={len(offl)} docs={len(docs)}")
        await page.screenshot(path=f"{OUT}/14-after-sync.png")

        # sign in as viewer: no generate in nav, submissions disabled
        await page.evaluate("() => { localStorage.setItem('qr.auth', btoa('viewer:viewer')); localStorage.removeItem('qr.me'); }")
        await page.goto(BASE + "#/qr/QR-EQP-10001")
        await page.reload()
        await page.locator("text=MRI Machine >> visible=true").first.wait_for(timeout=60000)
        await wait_idle(page, 1500)
        disabled = await page.get_by_role("button", name="New submission").is_disabled()
        ok("viewer role cannot submit", disabled)

        await browser.close()

    print("\nCONSOLE ERRORS:")
    for e in errors:
        if "favicon" in e: continue
        print("  ", e[:300])
    fails = [r for r in results if not r[1]]
    print(f"\n{len(results)-len(fails)} passed, {len(fails)} failed")

asyncio.run(main())
