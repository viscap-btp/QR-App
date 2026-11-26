/* QR Equipment Manager — service worker
 * - Precaches the app shell (all views, controllers, vendored QR libraries) so every screen opens offline.
 * - Caches the SAPUI5 runtime from the CDN at first online use (versioned URLs are immutable -> cache-first).
 * - Never caches /odata or /qr API responses: offline data lives in IndexedDB, managed by the app.
 * Bump VERSION whenever app files change.
 */
var VERSION = "qr-app-v1.4.0";
var SHELL = "shell-" + VERSION;
var UI5 = "ui5-runtime-1.120.51-cors"; // renamed: drops older caches that held opaque responses
var UI5_BASE = "https://ui5.sap.com/1.120.51/resources/";
var PRECACHE = [
  "Component.js",
  "controller/Admin.controller.js",
  "controller/Analytics.controller.js",
  "controller/App.controller.js",
  "controller/BaseController.js",
  "controller/Bulk.controller.js",
  "controller/Comparison.controller.js",
  "controller/Dashboard.controller.js",
  "controller/Documents.controller.js",
  "controller/Generate.controller.js",
  "controller/OldApproach.controller.js",
  "controller/QRDetail.controller.js",
  "controller/QRList.controller.js",
  "controller/QRStudio.controller.js",
  "controller/SapApproach.controller.js",
  "controller/Scan.controller.js",
  "controller/Submissions.controller.js",
  "controller/Sync.controller.js",
  "css/style.css",
  "fragment/Login.fragment.xml",
  "fragment/SubmissionDialog.fragment.xml",
  "fragment/sap/Generation.fragment.xml",
  "fragment/sap/Scanning.fragment.xml",
  "fragment/sap/Storage.fragment.xml",
  "i18n/i18n.properties",
  "img/icon.svg",
  "index.html",
  "lib/jszip.min.js",
  "lib/qrcode.js",
  "lib/xlsx.full.min.js",
  "lib/zxing-wasm-reader.js",
  "lib/zxing.min.js",
  "lib/zxing_reader.wasm",
  "manifest.json",
  "model/codeSamples.json",
  "model/comparison.json",
  "model/formConfig.json",
  "nonsap/NonSapStore.js",
  "offline/LocalDB.js",
  "pwa.webmanifest",
  "qr/LabelPrinter.js",
  "qr/QRGenerator.js",
  "qr/QRScanner.js",
  "sap/SapQrGeneration.js",
  "sap/SapQrScanning.js",
  "sap/SapQrStorage.js",
  "service/Api.js",
  "service/QRDataService.js",
  "sync/SyncManager.js",
  "util/Charts.js",
  "util/CodeDocs.js",
  "util/QrContent.js",
  "util/QrUtil.js",
  "util/formatter.js",
  "view/Admin.view.xml",
  "view/Analytics.view.xml",
  "view/App.view.xml",
  "view/Bulk.view.xml",
  "view/Comparison.view.xml",
  "view/Dashboard.view.xml",
  "view/Documents.view.xml",
  "view/Generate.view.xml",
  "view/OldApproach.view.xml",
  "view/QRDetail.view.xml",
  "view/QRList.view.xml",
  "view/QRStudio.view.xml",
  "view/SapApproach.view.xml",
  "view/Scan.view.xml",
  "view/Submissions.view.xml",
  "view/Sync.view.xml"
];
var UI5_WARM = [
  "sap-ui-core.js",
  "sap/ui/core/themes/base/fonts/SAP-icons.woff2",
  "sap/ui/core/themes/sap_horizon/fonts/72-Regular.woff2",
  "sap/ui/core/themes/sap_horizon/fonts/72-Bold.woff2"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(SHELL).then(function (c) { return c.addAll(PRECACHE); }).then(function () {
      // best effort: warm the UI5 cache (ignored when the CDN is unreachable)
      return caches.open(UI5).then(function (c) {
        return Promise.all(UI5_WARM.map(function (u) {
          return fetch(UI5_BASE + u, { mode: "cors" }).then(function (r) { if (r.ok) { return c.put(UI5_BASE + u, r); } }).catch(function () {});
        }));
      });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== SHELL && k !== UI5 && (k.indexOf("shell-") === 0 || k.indexOf("ui5-runtime-") === 0); })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isApi(url) {
  // works for /odata/..., /qr-app/webapp/odata/... and /qrapp/odata/... (HTML5 repo)
  return url.pathname.indexOf("/odata/") >= 0 || /\/health$/.test(url.pathname) || /^\/qr\//.test(url.pathname) ||
    url.pathname.indexOf("/do/logout") >= 0 || url.pathname.indexOf("/login/callback") >= 0;
}

function cacheable(res) {
  // never cache an approuter/IdP login page that came back instead of the requested file
  return res && res.ok && !res.redirected && res.type === "basic";
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") { return; }
  var url = new URL(req.url);

  // SAPUI5 runtime: cache-first (versioned, immutable)
  if (url.origin === "https://ui5.sap.com" || url.hostname.indexOf("ui5.sap.com") >= 0 || url.hostname.indexOf("sapui5.hana.ondemand.com") >= 0) {
    event.respondWith(caches.open(UI5).then(function (c) {
      return c.match(req.url, { ignoreVary: true }).then(function (hit) {
        if (hit) { return hit; }
        // Fetch in CORS mode (the SAPUI5 CDN sends Access-Control-Allow-Origin: *). Opaque (no-cors) responses are
        // never cached: browsers count each one as several MB of quota, which would fill the storage that
        // IndexedDB (Non-SAP QR storage, offline queue) needs.
        return fetch(req.url, { mode: "cors", credentials: "omit" }).then(function (res) {
          if (res && res.ok) { c.put(req.url, res.clone()); }
          return res;
        }, function () { return fetch(req); });
      });
    }));
    return;
  }

  if (url.origin !== self.location.origin || isApi(url)) { return; } // network only

  // Page navigations: network first (lets the approuter redirect to login), cached shell when offline
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).then(function (res) {
      if (cacheable(res)) { caches.open(SHELL).then(function (c) { c.put("index.html", res.clone()); }); }
      return res;
    }).catch(function () {
      return caches.open(SHELL).then(function (c) { return c.match("index.html"); });
    }));
    return;
  }

  // App shell: stale-while-revalidate (fast + offline, refreshes in background)
  event.respondWith(caches.open(SHELL).then(function (c) {
    return c.match(req, { ignoreSearch: true }).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (cacheable(res)) { c.put(req, res.clone()); }
        return res;
      }).catch(function () {
        if (req.mode === "navigate") { return c.match("index.html"); }
        return hit || Response.error();
      });
      return hit || net;
    });
  }));
});

self.addEventListener("message", function (e) {
  if (e.data === "skipWaiting") { self.skipWaiting(); }
});
