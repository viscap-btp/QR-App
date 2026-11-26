sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageBox",
  "sap/ui/core/Lib",
  "qr/app/sap/SapQrGeneration",
  "qr/app/sap/SapQrStorage",
  "qr/app/util/CodeDocs"
], function (BaseController, JSONModel, MessageBox, Lib, SapQrGeneration, SapQrStorage, CodeDocs) {
  "use strict";

  /**
   * SAP Standard approach page — wires the three SAP building blocks to the UI:
   * sap/SapQrGeneration.js, sap/SapQrScanning.js, sap/SapQrStorage.js
   */
  return BaseController.extend("qr.app.controller.SapApproach", {
    onInit: function () {
      this.setModel(new JSONModel({
        tab: "generation",
        forms: { configured: false, message: "" },
        gen: { content: "", caption: "", size: "auto", ecc: "M", resultId: "", result: null },
        scan: { api: "", available: false, text: "", format: "", stored: "", found: false }
      }), "sv");
      this.getRouter().getRoute("sap").attachPatternMatched(this._onMatched, this);
      this.getOwnerComponent().getEventBus().subscribe("qr", "loggedIn", this._onMatched, this);
      CodeDocs.render(this.byId("docsSapGeneration"), "sap.generation");
      CodeDocs.render(this.byId("docsSapScanning"), "sap.scanning");
      CodeDocs.render(this.byId("docsSapStorage"), "sap.storage");
      // sap.ndc is a SAPUI5 library: load it (and its CSS) when this page is used
      this._ndc = Lib.load({ name: "sap.ndc" }).then(function () {
        return new Promise(function (resolve) { sap.ui.require(["qr/app/sap/SapQrScanning"], resolve); });
      });
    },

    _model: function () { return this.getOwnerComponent().getModel("sapQr"); },

    _onMatched: function () {
      var sv = this.getModel("sv");
      var that = this;
      if (!this.app().getProperty("/online")) {
        sv.setProperty("/forms", { configured: false, message: "Offline — SAP Forms Service by Adobe needs a connection." });
      } else if (this._signedIn()) {
        SapQrGeneration.status(this._model()).then(function (s) { sv.setProperty("/forms", s); }, function (e) {
          sv.setProperty("/forms", { configured: false, message: "Backend not reachable: " + e.message });
        });
      } else {
        sv.setProperty("/forms", { configured: false, message: "Sign in to use the SAP approach (it needs the CAP backend and SAP services)." });
      }
      this._ndc.then(function (SapQrScanning) {
        sv.setProperty("/scan/api", SapQrScanning.apiInfo());
        var st = SapQrScanning.statusModel();
        sv.setProperty("/scan/available", !!(st && st.getProperty("/available")));
        if (st) { st.attachPropertyChange(function () { sv.setProperty("/scan/available", !!st.getProperty("/available")); }); }
      }, function () {
        sv.setProperty("/scan/api", "sap.ndc not available (needs the SAPUI5 distribution, not OpenUI5)");
      });
      if (sv.getProperty("/tab") === "storage") { this._loadStorage(); }
    },

    _signedIn: function () {
      return !!this.app().getProperty("/user");
    },

    onTabSelect: function (e) {
      if (e.getParameter("key") === "storage") { this._loadStorage(); }
    },

    // ------------------------------------------------------------------ generation
    onSapRender: function () {
      var sv = this.getModel("sv");
      var g = sv.getProperty("/gen");
      var that = this;
      if (!String(g.content || "").trim()) { MessageBox.warning("Enter the QR content."); return; }
      this.getView().setBusy(true);
      SapQrGeneration.render(this._model(), g).then(function (sId) {
        sv.setProperty("/gen/resultId", sId);
        return that._model().bindContext("/Codes(" + sId + ")", null, { $select: "qrVersion,sizeClass,labelSizeMm,fileName" }).requestObject();
      }).then(function (o) {
        sv.setProperty("/gen/result", o);
        that.getView().setBusy(false);
        that._showPdf();
        that.toast("QR label rendered by SAP Forms Service and stored in SAP HANA Cloud");
        var b = that.byId("sapCodesTable").getBinding("items");
        if (b && !b.isSuspended()) { b.refresh(); }
      }, function (e) {
        that.getView().setBusy(false);
        MessageBox.error(e.message, { title: "SAP Forms Service by Adobe" });
      });
    },

    /** Show the stored PDF inline (fetched with the model's headers so it also works with local Basic auth) */
    _showPdf: function () {
      var that = this;
      var sId = this.getModel("sv").getProperty("/gen/resultId");
      var headers = Object.assign({}, this._model().getHttpHeaders());
      delete headers["X-CSRF-Token"];
      fetch(SapQrGeneration.pdfUrl(this._model(), sId), { credentials: "include", headers: headers }).then(function (r) { return r.blob(); }).then(function (blob) {
        if (that._pdfUrl) { URL.revokeObjectURL(that._pdfUrl); }
        that._pdfUrl = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
        that.byId("sapPdfHost").setContent("<iframe title='QR label PDF' src='" + that._pdfUrl + "' style='width:100%;height:420px;border:1px solid #e5e5e5;border-radius:.5rem;margin-top:.5rem'></iframe>");
      });
    },

    onSapDownloadResult: function () {
      var sv = this.getModel("sv");
      SapQrStorage.download(this._model(), sv.getProperty("/gen/resultId"), (sv.getProperty("/gen/result") || {}).fileName).catch(this.handleError.bind(this));
    },

    // ------------------------------------------------------------------ scanning
    onSapScan: function () {
      var that = this;
      this._ndc.then(function (SapQrScanning) {
        return SapQrScanning.scan("Scan QR code").then(function (r) { that._onScanned(r); });
      }).catch(function (e) { MessageBox.error(e.message, { title: "SAP BarcodeScanner" }); });
    },

    onSapScanButtonSuccess: function (e) {
      this._onScanned({ text: e.getParameter("text"), format: e.getParameter("format"), cancelled: e.getParameter("cancelled") });
    },

    onSapScanFail: function (e) {
      MessageBox.error("Scan failed: " + ((e && e.getParameter && e.getParameter("message")) || "unknown error"));
    },

    _onScanned: function (r) {
      var sv = this.getModel("sv");
      var that = this;
      if (!r || r.cancelled || !r.text) { return; }
      sv.setProperty("/scan/text", r.text);
      sv.setProperty("/scan/format", r.format || "QR_CODE");
      sv.setProperty("/scan/found", false);
      if (!this.app().getProperty("/online")) {
        sv.setProperty("/scan/stored", "Scanned offline — not recorded (SAP HANA Cloud needs a connection).");
        return;
      }
      this._ndc.then(function (SapQrScanning) { return SapQrScanning.record(that._model(), r.text); }).then(function (res) {
        sv.setProperty("/scan/found", res.found);
        sv.setProperty("/scan/stored", res.found
          ? "Matches a QR label stored in SAP HANA Cloud — scan #" + res.scanCount + " recorded."
          : "Not a label from the SAP approach (no matching record in SAP HANA Cloud).");
        var b = that.byId("sapCodesTable").getBinding("items");
        if (res.found && b && !b.isSuspended()) { b.refresh(); }
      }, function (e) { sv.setProperty("/scan/stored", "Could not record the scan: " + e.message); });
    },

    // ------------------------------------------------------------------ storage
    _loadStorage: function () {
      var b = this.byId("sapCodesTable").getBinding("items");
      if (!b || !this.app().getProperty("/online") || !this._signedIn()) { return; }
      if (b.isSuspended()) { b.resume(); } else { b.refresh(); }
    },

    onSapRefresh: function () { this._loadStorage(); },

    onSapDownloadRow: function (e) {
      var ctx = e.getSource().getBindingContext("sapQr");
      SapQrStorage.download(this._model(), ctx.getProperty("ID"), ctx.getProperty("fileName")).catch(this.handleError.bind(this));
    },

    onSapDelete: function (e) {
      var ctx = e.getSource().getBindingContext("sapQr");
      var that = this;
      MessageBox.confirm("Delete this QR label from SAP HANA Cloud?", {
        onClose: function (a) {
          if (a !== MessageBox.Action.OK) { return; }
          SapQrStorage.remove(ctx).then(function () { that.toast("Deleted"); }, function (err) { MessageBox.error(err.message); });
        }
      });
    }
  });
});
