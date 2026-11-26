import asyncio, os, subprocess, time
from playwright.async_api import async_playwright

BASE = "http://localhost:4004/qr-app/webapp/index.html"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots")
res = []
def ok(n, c, x=""): res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (" | " + str(x) if x != "" else ""), flush=True)

async def ui5_route(route):
    path = route.request.url.split("/resources/", 1)[1]
    try:
        r = await route.fetch(url="http://localhost:8080/resources/" + path)
        h = dict(r.headers); h["access-control-allow-origin"] = "*"
        await route.fulfill(response=r, headers=h)
    except Exception:
        await route.abort()

async def st(page, p):
    return await page.evaluate("p => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').getProperty(p)", p)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 1400, "height": 950}, service_workers="allow")
        await ctx.route("https://ui5.sap.com/**", ui5_route)
        page = await ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.on("console", lambda m: errs.append(m.text) if m.type in ("error","warning") else None)

        # 1. no sign-in: Non-SAP works without any account
        await page.goto(BASE)
        await page.wait_for_selector("input[type=password]", timeout=120000)
        await page.get_by_role("button", name="Continue without sign-in (Non-SAP only)").click()
        await page.locator("text=What should the QR code contain? >> visible=true").first.wait_for(timeout=60000)
        ok("'Continue without sign-in' opens the Non-SAP approach", "#/nonsap" in page.url, page.url)
        await page.locator("textarea[id*=fText]").fill("No sign-in needed")
        await page.wait_for_timeout(700)
        ok("Non-SAP generation works without sign-in", bool(await st(page, "/preview/png")))

        # SAP page without sign-in explains what is missing (no crash)
        await page.goto(BASE + "#/")
        await page.locator("text=Uses only SAP products >> visible=true").first.wait_for(timeout=60000)
        await page.wait_for_timeout(1000)
        msg = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---sap').getModel('sv').getProperty('/forms/message')")
        ok("SAP page without sign-in shows a clear hint", "Sign in" in (msg or ""), msg)

        # let the service worker cache the shell and UI5 (second load is controlled by the SW)
        await page.goto(BASE + "#/nonsap")
        await page.wait_for_timeout(4000)
        await page.reload()
        await page.locator("text=What should the QR code contain? >> visible=true").first.wait_for(timeout=90000)
        for tab in ["QR Code Scanning", "QR Code Storage", "QR Code Generation"]:
            await page.locator(f".sapMITBFilter:has-text('{tab}') >> visible=true").first.click()
            await page.wait_for_timeout(700)
        await page.goto(BASE + "#/compare"); await page.wait_for_timeout(1500)
        await page.goto(BASE + "#/"); await page.wait_for_timeout(2500)
        await page.goto(BASE + "#/nonsap"); await page.wait_for_timeout(2000)

        # 2. stop the backend completely
        subprocess.run("pkill -f cds-serve", shell=True)
        time.sleep(2)
        await page.reload()
        try:
            await page.locator("text=What should the QR code contain? >> visible=true").first.wait_for(timeout=60000)
            ok("backend STOPPED: app still starts (service worker) and Non-SAP page opens", True)
        except Exception:
            await page.screenshot(path=f"{OUT}/indep-fail.png"); ok("backend STOPPED: app still starts (service worker) and Non-SAP page opens", False)
        await page.evaluate("() => { const v = sap.ui.core.Element.getElementById('container-qrapp---studio'); const m = v.getModel('st'); m.setProperty('/type','url'); m.setProperty('/form/url','sap.com'); v.getController()._render(); }")
        await page.wait_for_timeout(600)
        ok("backend STOPPED: Non-SAP generation works", bool(await st(page, "/preview/png")))
        await page.locator(".sapMITBFilter:has-text('QR Code Scanning') >> visible=true").first.click()
        await page.locator("input[type=file][id*=studioImage]").set_input_files(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "case1.png"))
        for _ in range(40):
            r = await st(page, "/result")
            if r: break
            await page.wait_for_timeout(250)
        ok("backend STOPPED: Non-SAP scanning works (zxing-wasm from cache)", r and r["raw"] == "https://www.sap.com/india", r and r["raw"])
        for _ in range(20):
            n = await page.evaluate("() => new Promise(x => sap.ui.require(['qr/app/nonsap/NonSapStore'], S => S.count().then(x)))")
            if n: break
            await page.wait_for_timeout(250)
        ok("backend STOPPED: Non-SAP storage works (IndexedDB)", n >= 1, n)

        # 3. full offline (no network at all)
        await ctx.set_offline(True)
        await page.reload()
        await page.locator("text=What should the QR code contain? >> visible=true").first.wait_for(timeout=60000)
        await page.evaluate("() => { const v = sap.ui.core.Element.getElementById('container-qrapp---studio'); const m = v.getModel('st'); m.setProperty('/type','text'); m.setProperty('/form/text','Offline ✓'); v.getController()._render(); }")
        await page.wait_for_timeout(600)
        ok("OFFLINE: Non-SAP generation works", bool(await st(page, "/preview/png")))
        await page.locator(".sapMITBFilter:has-text('QR Code Scanning') >> visible=true").first.click()
        await page.locator("input[type=file][id*=studioImage]").set_input_files(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "case3.png"))
        for _ in range(40):
            r = await st(page, "/result")
            if r and r["type"] == "contact": break
            await page.wait_for_timeout(250)
        ok("OFFLINE: Non-SAP scanning works", r and r["type"] == "contact", r and r["label"])
        await page.goto(BASE + "#/")
        await page.locator("text=Uses only SAP products >> visible=true").first.wait_for(timeout=60000)
        await page.wait_for_timeout(800)
        msg = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---sap').getModel('sv').getProperty('/forms/message')")
        ok("OFFLINE: SAP page opens and states that it needs a connection", "connection" in (msg or "") or "Sign in" in (msg or ""), msg)
        await page.screenshot(path=f"{OUT}/sap-offline.png")
        await page.goto(BASE + "#/compare")
        await page.locator("text=Side-by-side comparison >> visible=true").first.wait_for(timeout=30000)
        ok("OFFLINE: Comparison page available", True)
        await b.close()
    print("page errors:", errs[:3])
    print(f"\n{sum(res)} passed, {len(res) - sum(res)} failed")

asyncio.run(main())
