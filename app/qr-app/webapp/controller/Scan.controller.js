sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageBox",
  "qr/app/qr/QRScanner",
  "qr/app/service/QRDataService",
  "qr/app/offline/LocalDB"
], function (BaseController, JSONModel, MessageBox, QRScanner, QRDataService, LocalDB) {
  "use strict";

  var DUP_WINDOW_MS = 3000;

  return BaseController.extend("qr.app.controller.Scan", {
    onInit: function () {
      this.setModel(new JSONModel({ mode: "camera", cameras: [], deviceId: "", facing: "environment", running: false, cameraError: "", preview: "", matches: [], recent: [] }), "scan");
      this._videoId = this.createId("video");
      this.byId("videoHost").setContent(
        "<div class='qrVideoWrap'><video id='" + this._videoId + "' playsinline muted></video><div class='qrVideoFrame'></div><div class='qrVideoHint'>Align the QR code inside the frame</div></div>");
      this.getRouter().getRoute("scan").attachPatternMatched(this._onMatched, this);
      this.getRouter().attachRouteMatched(function (e) { if (e.getParameter("name") !== "scan") { this.onStop(); } }, this);
    },

    _onMatched: function () {
      var m = this.getModel("scan");
      var mode = window.sessionStorage.getItem("qr.scanMode");
      window.sessionStorage.removeItem("qr.scanMode");
      m.setProperty("/mode", mode || m.getProperty("/mode") || "camera");
      m.setProperty("/cameraError", QRScanner.isCameraSupported() ? "" : QRScanner.friendlyError({ name: "NotFoundError" }));
      this._lastText = null;
      this._busy = false;
      this._loadRecent();
      this._listCameras();
    },

    _loadRecent: function () {
      var m = this.getModel("scan");
      LocalDB.all("scanlog").then(function (rows) {
        rows.sort(function (a, b) { return a.at < b.at ? 1 : -1; });
        m.setProperty("/recent", rows.slice(0, 15));
      }).catch(function () { /* ignore */ });
    },

    _listCameras: function () {
      var m = this.getModel("scan");
      return QRScanner.listCameras().then(function (cams) {
        m.setProperty("/cameras", cams);
        if (cams.length && !cams.some(function (c) { return c.deviceId === m.getProperty("/deviceId"); })) { m.setProperty("/deviceId", ""); }
      });
    },

    onTabSelect: function (e) {
      if (e.getParameter("key") !== "camera") { this.onStop(); }
    },

    onStart: function () {
      var m = this.getModel("scan");
      var video = document.getElementById(this._videoId);
      var that = this;
      if (!video) { return; }
      m.setProperty("/cameraError", "");
      var src = m.getProperty("/deviceId") ? { deviceId: m.getProperty("/deviceId") } : { facingMode: m.getProperty("/facing") };
      m.setProperty("/running", true);
      QRScanner.start(video, src, function (text) { that._onCode(text, that._method()); }).then(function () {
        that._listCameras(); // labels become available after the permission prompt
      }, function (err) {
        m.setProperty("/running", false);
        m.setProperty("/cameraError", err.message);
      });
    },

    onStop: function () {
      QRScanner.stop();
      var m = this.getModel("scan");
      if (m) { m.setProperty("/running", false); }
    },

    onCameraChange: function () { if (this.getModel("scan").getProperty("/running")) { this.onStart(); } },
    onFacingChange: function () {
      this.getModel("scan").setProperty("/deviceId", "");
      if (this.getModel("scan").getProperty("/running")) { this.onStart(); }
    },

    _method: function () {
      return /Android|iPhone|iPad/i.test(navigator.userAgent) ? "camera" : "webcam";
    },

    /** Central handler for every scanning channel */
    _onCode: function (text, method) {
      var now = Date.now();
      if (this._busy) { return; }
      if (this._lastText === text && now - this._lastAt < DUP_WINDOW_MS) { return; } // duplicate frame/scan guard
      this._lastText = text;
      this._lastAt = now;
      this._busy = true;
      if (navigator.vibrate) { navigator.vibrate(60); }
      var that = this;
      var view = this.getView();
      view.setBusy(true);
      QRDataService.resolve(text, method).then(function (r) {
        view.setBusy(false);
        that._busy = false;
        that._loadRecent();
        if (r.found) {
          that.onStop();
          if (r.code !== "OK") { that.toast(r.message || ("QR is " + r.status + " — view only")); }
          that.navTo("detail", { qrId: r.qrId });
          return;
        }
        that.onStop();
        MessageBox.error(r.message, {
          title: r.code === "INVALID" ? "Invalid QR code" : r.code === "UNKNOWN_OFFLINE" ? "Not available offline" : "Unknown QR code",
          onClose: function () { that._lastText = null; }
        });
      }, function (err) {
        view.setBusy(false);
        that._busy = false;
        that.handleError(err, "Scan failed");
      });
    },

    onImageSelected: function (e) {
      var files = e.getParameter("files");
      var file = files && files[0];
      var m = this.getModel("scan");
      var that = this;
      if (!file) { return; }
      if (m.getProperty("/preview")) { URL.revokeObjectURL(m.getProperty("/preview")); }
      m.setProperty("/preview", URL.createObjectURL(file));
      this.getView().setBusy(true);
      QRScanner.decodeFile(file).then(function (text) {
        that.getView().setBusy(false);
        that._lastText = null;
        that._onCode(text, "image");
      }, function (err) {
        that.getView().setBusy(false);
        MessageBox.warning(err.message, { title: "No QR code found" });
      });
      this.byId("imageUploader").clear();
    },

    onTypeMismatch: function () { MessageBox.warning("Please choose an image file (PNG, JPG, JPEG, GIF, WebP, BMP)."); },

    onManualLive: function (e) {
      var m = this.getModel("scan");
      var q = e.getParameter("newValue");
      if (!q || q.length < 2) { m.setProperty("/matches", []); return; }
      QRDataService.search(q).then(function (rows) { m.setProperty("/matches", rows.slice(0, 20)); });
    },

    onManualSearch: function (e) {
      var q = (e.getParameter("query") || "").trim();
      if (!q) { return; }
      this._lastText = null;
      this._onCode(q, /^https?:/i.test(q) ? "url" : "manual");
    },

    onMatchPress: function (e) {
      this._lastText = null;
      this._onCode(e.getSource().getBindingContext("scan").getProperty("qrId"), "manual");
    },

    onRecentPress: function (e) {
      var id = e.getSource().getBindingContext("scan").getProperty("qrId");
      if (id) { this.navTo("detail", { qrId: id }); }
    },

    onSapScan: function () {
      var that = this;
      sap.ui.require(["sap/ndc/BarcodeScanner"], function (BarcodeScanner) {
        try {
          BarcodeScanner.scan(function (res) {
            if (res && !res.cancelled && res.text) { that._lastText = null; that._onCode(res.text, "sap-scanner"); }
          }, function (err) {
            MessageBox.warning("SAP Barcode Scanner failed: " + (err || "unknown error") + ". Use the Camera / Webcam tab instead.");
          });
        } catch (e) {
          MessageBox.warning("SAP Barcode Scanner is not supported here: " + e.message + ". Use the Camera / Webcam tab instead.");
        }
      }, function () {
        MessageBox.warning("The sap.ndc library is not available in this UI5 runtime. Use the Camera / Webcam tab (ZXing) instead.");
      });
    },

    onExit: function () { QRScanner.stop(); }
  });
});
