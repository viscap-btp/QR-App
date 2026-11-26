import os
import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context()
        async def ui5(route):
            r = await route.fetch(url="http://localhost:8080/resources/" + route.request.url.split("/resources/",1)[1]); h = dict(r.headers); h["access-control-allow-origin"]="*"; await route.fulfill(response=r, headers=h)
        await ctx.route("https://ui5.sap.com/**", ui5)
        page = await ctx.new_page(); errs=[]; page.on("pageerror", lambda e: errs.append(str(e)))
        await page.goto("http://localhost:8080/index.html")
        await page.wait_for_selector("input[type=password]", timeout=120000)
        await page.get_by_role("button", name="Continue without sign-in (Non-SAP only)").click()
        await page.locator("textarea[id*=fText]").fill("Standalone ✓"); await page.wait_for_timeout(800)
        png = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').getProperty('/preview/png')")
        print("PASS" if png else "FAIL", "Non-SAP generation with UI5 tooling only (no CAP)")
        await page.locator(".sapMITBFilter:has-text('QR Code Scanning') >> visible=true").first.click()
        await page.locator("input[type=file][id*=studioImage]").set_input_files(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "case1.png"))
        await page.wait_for_timeout(3000)
        r = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').getProperty('/result')")
        print("PASS" if r and r["raw"].startswith("https://www.sap.com") else "FAIL", "Non-SAP scan, no CAP")
        await page.locator(".sapMITBFilter:has-text('QR Code Storage') >> visible=true").first.click(); await page.wait_for_timeout(1000)
        n = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').getProperty('/stored').length")
        print("PASS" if n >= 1 else "FAIL", "Non-SAP storage, no CAP", n)
        await page.screenshot(path=os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots", "nonsap-standalone.png"))
        print("errors", errs[:3]); await b.close()
asyncio.run(main())
