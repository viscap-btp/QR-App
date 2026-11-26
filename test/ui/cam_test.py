"""
QR Studio live camera tests (development aid). Same prerequisites as ui_test.py (CAP on :4004, `npm run serve` in app/qr-app on :8080).
Needs ffmpeg + the PNGs written by studio_test.py: builds .y4m videos and feeds them to Chrome as a fake webcam.
Create them first:
  ffmpeg -loop 1 -i tmp/dense.png -t 3 -r 4 -vf "scale=900:900,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p" tmp/cam_dense.y4m
  ffmpeg -loop 1 -i tmp/app2.png -t 3 -r 4 -vf "scale=420:420,pad=1280:720:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p" tmp/cam_app.y4m
"""
import os
HERE = os.path.dirname(os.path.abspath(__file__))
import asyncio, json
os.makedirs(os.path.join(HERE, "shots"), exist_ok=True)
from playwright.async_api import async_playwright
BASE = "http://localhost:4004/qr-app/webapp/index.html"
res = []
def ok(n, c, x=""): res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (" | " + str(x) if x != "" else ""), flush=True)
async def ui5_route(route):
    path = route.request.url.split("/resources/", 1)[1]
    try:
        r = await route.fetch(url="http://localhost:8080/resources/" + path); await route.fulfill(response=r)
    except Exception: await route.abort()

async def run(video, fn):
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--no-sandbox",
            "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + video])
        ctx = await b.new_context(viewport={"width": 1400, "height": 950}, service_workers="block", permissions=["camera"])
        await ctx.route("https://ui5.sap.com/**", ui5_route)
        page = await ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        await page.goto("http://localhost:4004/qr-app/webapp/img/icon.svg")
        await page.evaluate("() => localStorage.setItem('qr.auth', btoa('tech:tech'))")
        await fn(page)
        if errs: print("page errors:", errs[:3])
        await b.close()

async def studio_dense(page):
    expected = open(os.path.join(HERE, "tmp", "dense_expected.txt")).read()
    await page.goto(BASE + "#/studio")
    await page.locator("text=What should the QR code contain? >> visible=true").first.wait_for(timeout=90000)
    await page.locator(".sapMITBFilter:has-text('Scan')").first.click()
    await page.get_by_role("button", name="Start camera").click()
    r = None
    for _ in range(60):
        r = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').getProperty('/result')")
        if r: break
        await page.wait_for_timeout(500)
    ok("QR Studio live camera (zxing-wasm, HD) reads a 1500-byte v32 code", r and r["raw"] == expected, r and f"{r['sizeClass']} v{r['version']} source={r['source']}")
    running = await page.evaluate("() => sap.ui.core.Element.getElementById('container-qrapp---studio').getModel('st').getProperty('/scan/running')")
    ok("camera stops automatically after a successful read", running is False)
    await page.screenshot(path=os.path.join(HERE, "shots", "studio-camera-dense.png"))

async def main_scan(page):
    await page.goto(BASE + "#/scan")
    await page.locator("text=Camera / Webcam >> visible=true").first.wait_for(timeout=90000)
    await page.get_by_role("button", name="Start").first.click()
    try:
        await page.wait_for_url("**#/qr/QR-EQP-10002", timeout=30000)
        ok("main Scan page live camera (ZXing JS) opens the equipment record", True)
    except Exception:
        await page.screenshot(path=os.path.join(HERE, "shots", "scan-camera-fail.png"))
        ok("main Scan page live camera (ZXing JS) opens the equipment record", False, page.url)

async def main():
    dense = "".join(chr(65 + (i * 7) % 26) for i in range(1500))
    open(os.path.join(HERE, "tmp", "dense_expected.txt"), "w").write(dense)
    await run(os.path.join(HERE, "tmp", "cam_dense.y4m"), studio_dense)
    await run(os.path.join(HERE, "tmp", "cam_app.y4m"), main_scan)
    print(f"\n{sum(res)} passed, {len(res) - sum(res)} failed")
asyncio.run(main())
