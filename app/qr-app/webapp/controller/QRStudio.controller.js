sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageBox",
  "qr/app/qr/QRGenerator",
  "qr/app/qr/QRScanner",
  "qr/app/qr/LabelPrinter",
  "qr/app/util/QrContent",
  "qr/app/util/QrUtil",
  "qr/app/nonsap/NonSapStore",
  "qr/app/util/CodeDocs"
], function (BaseController, JSONModel, MessageBox, QRGenerator, QRScanner, LabelPrinter, QrContent, QrUtil, NonSapStore, CodeDocs) {
  "use strict";

  var LEGACY_HISTORY_KEY = "qr.studio.history"; // pre-1.2 localStorage history, migrated once into IndexedDB
  var FIXED_PX = { s: 256, m: 384, l: 512, xl: 1024 };

  /** Auto size: fewer pixels per module as the code gets denser, so small codes stay crisp and big ones stay manageable */
  function autoPx(modules, version) {
    var perModule = version <= 5 ? 10 : version <= 15 ? 7 : version <= 25 ? 5 : 4;
    return (modules + 8) * perModule;
  }

  return BaseController.extend("qr.app.controller.QRStudio", {
    onInit: function () {
      this.setModel(new JSONModel({
        tab: "generate",
        types: QrContent.TYPES,
        type: "text",
        form: QrContent.emptyForm(),
        sizeMode: "auto",
        ecc: "M",
        color: "#000000",
        caption: "",
        preview: { png: "", error: "", px: 0 },
        scan: { cameras: [], deviceId: "", facing: "environment", running: false, hd: true, error: "" },
        result: null,
        stored: [],
        storageInfo: ""
      }), "st");
      CodeDocs.render(this.byId("docsNonSapGeneration"), "nonsap.generation");
      CodeDocs.render(this.byId("docsNonSapScanning"), "nonsap.scanning");
      CodeDocs.render(this.byId("docsNonSapStorage"), "nonsap.storage");
      this._migrateLegacyHistory();
      this._videoId = this.createId("studioVideo");
      this.byId("studioVideoHost").setContent(
        "<div class='qrVideoWrap'><video id='" + this._videoId + "' playsinline muted></video><div class='qrVideoFrame'></div>" +
        "<div class='qrVideoHint'>Any QR code — small or large</div></div>");
      this.getRouter().getRoute("studio").attachPatternMatched(this._onMatched, this);
      this.getRouter().attachRouteMatched(function (e) { if (e.getParameter("name") !== "studio") { this.onStopCamera(); } }, this);
    },

    _onMatched: function () {
      this._render();
      this._loadStore();
      var m = this.getModel("st");
      QRScanner.listCameras().then(function (c) { m.setProperty("/scan/cameras", c); });
    },

    onTabSelect: function (e) {
      if (e.getParameter("key") !== "scan") { this.onStopCamera(); }
      if (e.getParameter("key") === "storage") { this._loadStore(); }
    },

    // ================================================================== GENERATE
    onTypeChange: function () { this._render(); },

    onChange: function () {
      clearTimeout(this._timer);
      this._timer = setTimeout(this._render.bind(this), 200);
    },

    /** Builds the payload, picks the QR version from the data size and draws the preview */
    _render: function () {
      var m = this.getModel("st");
      var d = m.getData();
      var payload;
      try {
        payload = QrContent.build(d.type, d.form);
      } catch (e) {
        m.setProperty("/preview", { png: "", error: this._isEmpty(d) ? "" : e.message, px: 0 });
        this._payload = null;
        return;
      }
      try {
        var info = QRGenerator.analyse(payload, d.ecc);
        var px = d.sizeMode === "auto" ? autoPx(info.modules, info.version) : FIXED_PX[d.sizeMode];
        var png = QRGenerator.toPngDataUrl(payload, { size: px, ecc: d.ecc, fg: d.color, margin: 4, caption: d.caption || undefined });
        var warn = "";
        if (d.sizeMode !== "auto" && px / (info.modules + 8) < 2) {
          warn = "This QR code is too dense for the " + px + " px size — choose a larger size or Auto so phones can read it.";
        }
        this._payload = payload;
        m.setProperty("/preview", Object.assign({ png: png, error: warn, px: px }, info));
      } catch (err) {
        this._payload = null;
        m.setProperty("/preview", { png: "", error: err.message || String(err), px: 0 });
      }
    },

    _isEmpty: function (d) {
      var f = d.form;
      return !Object.keys(f).some(function (k) { return k !== "security" && k !== "hidden" && String(f[k] || "").trim() !== ""; });
    },

    _opts: function (extra) {
      var d = this.getModel("st").getData();
      return Object.assign({ ecc: d.ecc, fg: d.color, margin: 4, caption: d.caption || undefined }, extra || {});
    },

    _fileBase: function () {
      var d = this.getModel("st").getData();
      return "qr-" + d.type + "-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    },

    onDownloadPng: function () {
      if (!this._payload) { return; }
      var px = this.getModel("st").getProperty("/preview/px");
      QrUtil.downloadBlob(QRGenerator.pngBlob(this._payload, this._opts({ size: Math.max(px, 512) })), this._fileBase() + ".png");
      this._remember("generated", this._payload, this._opts());
    },

    onDownloadSvg: function () {
      if (!this._payload) { return; }
      QrUtil.downloadBlob(QRGenerator.svgBlob(this._payload, this._opts()), this._fileBase() + ".svg");
      this._remember("generated", this._payload, this._opts());
    },

    onPrint: function () {
      if (!this._payload) { return; }
      var d = this.getModel("st").getData();
      var mm = Math.max(38, Math.round(d.preview.minPrintCm * 10));
      try {
        LabelPrinter.print([{
          url: this._payload, qrId: d.caption || QrContent.typeInfo(d.type).text,
          label: this._preview(this._payload, 40), ecc: d.ecc, fg: d.color, px: Math.max(600, d.preview.px), mm: mm
        }], { columns: mm > 90 ? 1 : mm > 60 ? 2 : 3 });
        this._remember("generated", this._payload, this._opts());
      } catch (e) { this.handleError(e); }
    },

    onCopyPayload: function () {
      if (this._payload) { this._copy(this._payload); }
    },

    /** Proves the generated image is readable: decode the PNG with the same scanner engine */
    onSelfTest: function () {
      if (!this._payload) { return; }
      var that = this;
      var expected = this._payload;
      var blob = QRGenerator.pngBlob(expected, this._opts({ size: Math.max(512, this.getModel("st").getProperty("/preview/px")) }));
      this.getView().setBusy(true);
      QRScanner.decodeFile(new File([blob], "test.png", { type: "image/png" })).then(function (text) {
        that.getView().setBusy(false);
        if (text === expected) {
          MessageBox.success("The QR code scans correctly and contains exactly the expected data (" + QRGenerator.utf8Length(text) + " bytes).");
        } else {
          MessageBox.warning("The QR code was read, but the content differs from what was entered.");
        }
      }, function (err) {
        that.getView().setBusy(false);
        MessageBox.warning(err.message + " Try a larger size or a lower error-correction level.");
      });
    },

    onMyLocation: function () {
      var m = this.getModel("st");
      var that = this;
      if (!navigator.geolocation) { this.toast("Location is not available in this browser"); return; }
      navigator.geolocation.getCurrentPosition(function (pos) {
        m.setProperty("/form/lat", pos.coords.latitude.toFixed(6));
        m.setProperty("/form/lng", pos.coords.longitude.toFixed(6));
        that._render();
      }, function (err) { that.toast("Location not available: " + err.message); }, { enableHighAccuracy: true, timeout: 10000 });
    },

    // ================================================================== SCAN
    onStartCamera: function () {
      var m = this.getModel("st");
      var video = document.getElementById(this._videoId);
      var that = this;
      if (!video) { return; }
      m.setProperty("/scan/error", "");
      m.setProperty("/scan/running", true);
      this._last = null;
      var src = m.getProperty("/scan/deviceId") ? { deviceId: m.getProperty("/scan/deviceId") } : { facingMode: m.getProperty("/scan/facing") };
      QRScanner.start(video, src, function (text, version) { that._onDecoded(text, "camera", version); }, null, { hd: m.getProperty("/scan/hd"), engine: "wasm" }).then(function () {
        QRScanner.listCameras().then(function (c) { m.setProperty("/scan/cameras", c); });
      }, function (err) {
        m.setProperty("/scan/running", false);
        m.setProperty("/scan/error", err.message);
      });
    },

    onStopCamera: function () {
      QRScanner.stop();
      var m = this.getModel("st");
      if (m) { m.setProperty("/scan/running", false); }
    },

    onCameraChange: function () { if (this.getModel("st").getProperty("/scan/running")) { this.onStartCamera(); } },
    onFacingChange: function () {
      this.getModel("st").setProperty("/scan/deviceId", "");
      if (this.getModel("st").getProperty("/scan/running")) { this.onStartCamera(); }
    },

    onImage: function (e) {
      var file = e.getParameter("files") && e.getParameter("files")[0];
      var that = this;
      if (!file) { return; }
      this.getView().setBusy(true);
      QRScanner.decodeFileDetailed(file).then(function (r) {
        that.getView().setBusy(false);
        that._last = null;
        that._onDecoded(r.text, "image", r.version);
      }, function (err) {
        that.getView().setBusy(false);
        MessageBox.warning(err.message, { title: "No QR code found" });
      });
      this.byId("studioImage").clear();
    },

    onTypeMismatch: function () { MessageBox.warning("Please choose an image file (PNG, JPG, GIF, WebP, BMP)."); },

    _onDecoded: function (text, source, version) {
      var now = Date.now();
      if (this._last === text && now - this._lastAt < 3000) { return; } // same code seen again in the next frames
      this._last = text;
      this._lastAt = now;
      if (navigator.vibrate) { navigator.vibrate(60); }
      this.onStopCamera();
      this._showResult(text, source, version);
      this._remember("scanned", text);
    },

    _showResult: function (text, source, version) {
      var info = QrContent.detect(text);
      var size = { version: "?", sizeClass: "Unknown" };
      if (version) {
        // real version reported by the scanner
        size = { version: version, sizeClass: version <= 5 ? "Small" : version <= 15 ? "Medium" : version <= 25 ? "Large" : "Very large" };
      } else {
        try { size = QRGenerator.analyse(text, "M"); } catch (e) { size = { version: "40", sizeClass: "Very large" }; }
      }
      this.getModel("st").setProperty("/result", Object.assign(info, {
        raw: text, chars: text.length, bytes: QRGenerator.utf8Length(text),
        version: size.version, sizeClass: size.sizeClass, source: source, at: new Date().toISOString()
      }));
      this.getModel("st").setProperty("/tab", "scan");
    },

    onScanAgain: function () {
      this.getModel("st").setProperty("/result", null);
      this.onStartCamera();
    },

    onOpenRecord: function () {
      this.navTo("detail", { qrId: this.getModel("st").getProperty("/result/appQrId") });
    },

    /** Links from unknown QR codes can be phishing: always show the address and ask first */
    onOpenLink: function () {
      var url = this.getModel("st").getProperty("/result/url");
      if (!url || !/^https?:\/\//i.test(url)) { return; }
      MessageBox.confirm("Open this link in a new tab?\n\n" + url + "\n\nOnly continue if you trust the source of this QR code.", {
        title: "Open external link",
        onClose: function (a) { if (a === MessageBox.Action.OK) { window.open(url, "_blank", "noopener,noreferrer"); } }
      });
    },

    onCopyResult: function () { this._copy(this.getModel("st").getProperty("/result/raw")); },

    onSaveTxt: function () {
      var raw = this.getModel("st").getProperty("/result/raw") || "";
      QrUtil.downloadBlob(new Blob([raw], { type: "text/plain;charset=utf-8" }), "qr-content.txt");
    },

    onEditInGenerator: function () {
      var m = this.getModel("st");
      var raw = m.getProperty("/result/raw") || "";
      var form = QrContent.emptyForm();
      form.text = raw;
      m.setProperty("/form", form);
      m.setProperty("/type", "text");
      m.setProperty("/tab", "generate");
      this._render();
    },

    // ================================================================== STORAGE (IndexedDB, this browser only)
    _preview: function (text, len) {
      var s = String(text).replace(/\s+/g, " ").trim();
      return s.length > (len || 70) ? s.slice(0, len || 70) + "…" : s;
    },

    /** Store a generated or scanned code with a PNG image. Wi-Fi codes are never stored (they contain passwords). */
    _remember: function (kind, text, opts) {
      var that = this;
      var info = QrContent.detect(text);
      if (info.type === "wifi") { this.toast("Wi-Fi codes are not stored (they contain passwords)"); return Promise.resolve(null); }
      if (this._lastSaved === kind + "|" + text) { return Promise.resolve(null); } // same code saved a moment ago (e.g. PNG + SVG)
      this._lastSaved = kind + "|" + text;
      var a = null;
      try { a = QRGenerator.analyse(text, (opts && opts.ecc) || "M"); } catch (e) { a = null; }
      var png = null;
      if (a) { try { png = QRGenerator.pngBlob(text, Object.assign({ size: 256, margin: 2 }, opts || {})); } catch (e) { png = null; } }
      return NonSapStore.save({
        content: String(text), type: info.type, label: info.label, source: kind,
        qrVersion: a ? a.version : null, sizeClass: a ? a.sizeClass : "Very large", ecc: (opts && opts.ecc) || "M", png: png
      }).then(function (id) { that._loadStore(); return id; }, function (e) {
        MessageBox.warning("Could not save on this device: " + ((e && e.name === "QuotaExceededError") ? "browser storage is full." : (e && (e.message || e.name))));
      });
    },

    _loadStore: function () {
      var m = this.getModel("st");
      var that = this;
      var oldThumbs = this._thumbs || [];
      this._thumbs = [];
      return Promise.all([NonSapStore.list(), NonSapStore.estimate()]).then(function (r) {
        m.setProperty("/stored", r[0].map(function (row) {
          var thumb = row.png ? URL.createObjectURL(row.png) : "";
          if (thumb) { that._thumbs.push(thumb); }
          return { id: row.id, content: row.content, preview: that._preview(row.content), label: row.label, sizeClass: row.sizeClass,
            qrVersion: row.qrVersion, source: row.source, createdAt: row.createdAt, thumb: thumb };
        }));
        m.setProperty("/storageInfo", r[0].length + " code(s) · " + QrUtil.formatBytes(r[1].usage || 0) + " used in this browser");
        // release the previous thumbnails only after the list has re-rendered with the new ones
        setTimeout(function () { oldThumbs.forEach(function (u) { URL.revokeObjectURL(u); }); }, 5000);
      }).catch(function (e) { m.setProperty("/storageInfo", e.message); });
    },

    _migrateLegacyHistory: function () {
      var old = null;
      try { old = JSON.parse(window.localStorage.getItem(LEGACY_HISTORY_KEY) || "null"); } catch (e) { old = null; }
      if (!Array.isArray(old) || !old.length) { return; }
      Promise.all(old.filter(function (h) { return h.raw; }).map(function (h) {
        return NonSapStore.save({ content: h.raw, type: h.type, label: h.label, sizeClass: h.sizeClass, source: h.kind, createdAt: h.at, png: null });
      })).then(function () { window.localStorage.removeItem(LEGACY_HISTORY_KEY); });
    },

    onSaveGenerated: function () {
      if (!this._payload) { return; }
      var that = this;
      var d = this.getModel("st").getData();
      this._lastSaved = null;
      this._remember("generated", this._payload, { ecc: d.ecc, fg: d.color }).then(function (id) { if (id) { that.toast("Saved in this browser (IndexedDB)"); } });
    },

    _storeRow: function (e) { return e.getSource().getBindingContext("st").getObject(); },

    onStoreOpen: function (e) {
      var row = this._storeRow(e);
      if (row.source === "scanned") { this._showResult(row.content, "storage", row.qrVersion); return; }
      var m = this.getModel("st");
      var form = QrContent.emptyForm();
      form.text = row.content;
      m.setProperty("/form", form);
      m.setProperty("/type", "text");
      m.setProperty("/tab", "generate");
      this._render();
    },

    onStoreDownload: function (e) {
      var row = this._storeRow(e);
      NonSapStore.get(row.id).then(function (r) {
        var blob = r.png || QRGenerator.pngBlob(r.content, { size: 1024, ecc: r.ecc || "M" });
        QrUtil.downloadBlob(blob, "qr-" + row.id.slice(0, 8) + ".png");
      }).catch(this.handleError.bind(this));
    },

    onStoreDelete: function (e) {
      var row = this._storeRow(e);
      var that = this;
      NonSapStore.remove(row.id).then(function () { that._loadStore(); });
    },

    onExportStore: function () {
      NonSapStore.exportJson().then(function (blob) {
        QrUtil.downloadBlob(blob, "qr-codes-export-" + new Date().toISOString().slice(0, 10) + ".json");
      }).catch(this.handleError.bind(this));
    },

    onImportStore: function (e) {
      var file = e.getParameter("files") && e.getParameter("files")[0];
      var that = this;
      if (!file) { return; }
      NonSapStore.importJson(file).then(function (n) { that.toast(n + " code(s) imported"); that._loadStore(); },
        function (err) { MessageBox.error(err.message, { title: "Import failed" }); });
      this.byId("importStore").clear();
    },

    onClearStore: function () {
      var that = this;
      MessageBox.confirm("Delete all QR codes stored in this browser?", {
        onClose: function (a) {
          if (a !== MessageBox.Action.OK) { return; }
          NonSapStore.clear().then(function () { that._loadStore(); });
        }
      });
    },

    // ================================================================== helpers
    _copy: function (text) {
      var that = this;
      var fallback = function () {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); that.toast("Copied"); } catch (e) { that.toast("Copy not supported in this browser"); }
        ta.remove();
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(function () { that.toast("Copied"); }, fallback);
      } else { fallback(); }
    },

    onExit: function () { QRScanner.stop(); }
  });
});
