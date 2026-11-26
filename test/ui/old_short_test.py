import os
import asyncio, json
from playwright.async_api import async_playwright
BASE = "http://localhost:4004/qr-app/webapp/index.html"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots")
res = []
def ok(n, c, x=""): res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (" | " + str(x) if x != "" else ""), flush=True)
async def ui5(route):
    r = await route.fetch(url="http://localhost:8080/resources/" + route.request.url.split("/resources/",1)[1]); h = dict(r.headers); h["access-control-allow-origin"]="*"; await route.fulfill(response=r, headers=h)
async def main():
    short = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "app", "qr-app", "webapp", "model", "codeSamples.json")))
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 1400, "height": 950})
        await ctx.route("https://ui5.sap.com/**", ui5)
        page = await ctx.new_page(); errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        await page.goto(BASE)
        await page.wait_for_selector("input[type=password]", timeout=120000)
        await page.locator("input[id$=loginUser-inner]").fill("tech"); await page.locator("input[id$=loginPass-inner]").fill("tech")
        await page.get_by_role("button", name="Sign in").click()
        await page.wait_for_timeout(2500)
        menu = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---app--sideNav').getItem().getItems().map(i => i.getText())")
        ok("menu has 4 entries incl. Old Approach", menu == ["SAP Approach","Non-SAP Approach","Comparison","Old Approach"], menu[:6])
        # short code visible on every tab of the 3 pages
        for route, key, view in [("", "sap", "sap"), ("nonsap", "nonsap", "studio"), ("old", "old", "old")]:
            await page.goto(BASE + "#/" + route); await page.wait_for_timeout(2500)
            for tab, sec in [("QR Code Generation","generation"),("QR Code Scanning","scanning"),("QR Code Storage","storage")]:
                await page.locator(f"[id^='container-qrapp---{view}'] .sapMITBFilter:has-text('{tab}') >> visible=true").first.click()
                await page.wait_for_timeout(900)
                want = short[f"{key}.{sec}"]["short"][0]["code"].split("\n")[0].strip()
                shown = await page.evaluate("() => Array.from(document.querySelectorAll('.qrShortCode pre')).filter(e => e.offsetParent).map(e => e.innerText)")
                ok(f"{key}.{sec}: short code shown first and open", any(want in s for s in shown), f"{len(shown)} block(s)")
            await page.screenshot(path=f"{OUT}/short-{key}.png")
        # old approach buttons open the working screens
        await page.goto(BASE + "#/old"); await page.wait_for_timeout(1500)
        await page.locator("[id^='container-qrapp---old'] .sapMITBFilter:has-text('QR Code Generation') >> visible=true").first.click()
        await page.get_by_role("button", name="Open Generate QR screen").click()
        await page.wait_for_timeout(2000)
        ok("Old Approach > Generate opens the working Generate screen", page.url.endswith("#/generate"), page.url)
        sel = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---app--sideNav').getSelectedKey()")
        ok("menu keeps 'Old Approach' selected on its screens", sel == "old", sel)
        await page.goto(BASE + "#/old"); await page.wait_for_timeout(1200)
        await page.locator("[id^='container-qrapp---old'] .sapMITBFilter:has-text('QR Code Scanning') >> visible=true").first.click()
        await page.get_by_role("button", name="Open Scan QR screen").click(); await page.wait_for_timeout(1500)
        ok("Old Approach > Scan opens the Scan screen", page.url.endswith("#/scan"))
        await page.goto(BASE + "#/old"); await page.wait_for_timeout(1200)
        await page.locator("[id^='container-qrapp---old'] .sapMITBFilter:has-text('QR Code Storage') >> visible=true").first.click()
        await page.get_by_role("button", name="Open QR code list").click(); await page.wait_for_timeout(2500)
        ok("Old Approach > Storage opens the HANA QR list", page.url.endswith("#/list") and await page.locator("text=QR-EQP-10001").count() > 0)
        print("page errors:", errs[:3]); await b.close()
    print(f"\n{sum(res)} passed, {len(res)-sum(res)} failed")
asyncio.run(main())
