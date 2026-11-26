sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "qr/app/service/Api",
  "qr/app/service/QRDataService",
  "qr/app/offline/LocalDB",
  "qr/app/qr/QRGenerator",
  "qr/app/qr/LabelPrinter",
  "qr/app/util/QrUtil"
], function (BaseController, JSONModel, Api, QRDataService, LocalDB, QRGenerator, LabelPrinter, QrUtil) {
  "use strict";

  function emptyForm() {
    return { itemId: "", name: "", manufacturer: "", model: "", serialNumber: "", description: "", location: "", department: "", purchaseDate: "", installationDate: "", warrantyUntil: "", warrantyInfo: "", registerNow: true };
  }

  return BaseController.extend("qr.app.controller.Generate", {
    onInit: function () {
      this.setModel(new JSONModel({ categories: [], category: "", itemType: "Equipment", form: emptyForm(), custom: [], result: null, tried: false, reserveCount: 10, reservedCount: 0 }), "gen");
      this.getRouter().getRoute("generate").attachPatternMatched(this._load, this);
    },

    _load: function () {
      var m = this.getModel("gen");
      var that = this;
      Api.read("Categories?$filter=active eq true&$orderby=name").then(function (rows) {
        LocalDB.setMeta("categories", rows);
        return rows;
      }, function () { return LocalDB.getMeta("categories", []); }).then(function (rows) {
        m.setProperty("/categories", rows || []);
        if (!m.getProperty("/category") && rows && rows.length) { m.setProperty("/category", rows[0].code); }
        that.onCategoryChange();
      });
    },

    onCategoryChange: function () {
      var m = this.getModel("gen");
      var cat = (m.getProperty("/categories") || []).find(function (c) { return c.code === m.getProperty("/category"); });
      m.setProperty("/itemType", cat ? cat.itemType : "Equipment");
      QRDataService.reservedCount(m.getProperty("/category")).then(function (n) { m.setProperty("/reservedCount", n); });
    },

    onAddCustom: function () {
      var m = this.getModel("gen");
      m.setProperty("/custom", m.getProperty("/custom").concat([{ key: "", value: "" }]));
    },
    onRemoveCustom: function (e) {
      var m = this.getModel("gen");
      var idx = Number(e.getSource().getBindingContext("gen").getPath().split("/").pop());
      var arr = m.getProperty("/custom").slice();
      arr.splice(idx, 1);
      m.setProperty("/custom", arr);
    },
    onReset: function () {
      var m = this.getModel("gen");
      m.setProperty("/form", emptyForm());
      m.setProperty("/custom", []);
      m.setProperty("/result", null);
      m.setProperty("/tried", false);
    },

    onGenerate: function () {
      var m = this.getModel("gen");
      var f = m.getProperty("/form");
      m.setProperty("/tried", true);
      if (!m.getProperty("/category")) { this.toast("Select a category"); return; }
      if (!f.name || !f.name.trim()) { this.toast("Name is required"); return; }
      var data = Object.assign({}, f);
      delete data.itemId;
      if (m.getProperty("/itemType") === "Product") { data.productId = f.itemId || undefined; } else { data.equipmentId = f.itemId || undefined; }
      data.itemType = m.getProperty("/itemType");
      var custom = {};
      m.getProperty("/custom").forEach(function (c) { if (c.key) { custom[c.key] = c.value; } });
      data.customFields = custom;
      var that = this;
      this.getView().setBusy(true);
      QRDataService.generate(m.getProperty("/category"), data).then(function (res) {
        that.getView().setBusy(false);
        var q = res.data.qr;
        m.setProperty("/result", { qrId: q.qrId, url: q.url, label: q.label, offline: res.offline, png: QRGenerator.toPngDataUrl(q.url, { size: 420, caption: q.qrId }) });
        that.onCategoryChange();
        that.toast(res.offline ? "QR generated offline: " + q.qrId : "QR generated: " + q.qrId);
      }, function (err) {
        that.getView().setBusy(false);
        that.handleError(err, "Generation failed");
      });
    },

    _r: function () { return this.getModel("gen").getProperty("/result"); },
    onDownloadPng: function () { var r = this._r(); QrUtil.downloadBlob(QRGenerator.pngBlob(r.url, { size: 1024, caption: r.qrId }), r.qrId + ".png"); },
    onDownloadSvg: function () { var r = this._r(); QrUtil.downloadBlob(QRGenerator.svgBlob(r.url, { caption: r.qrId }), r.qrId + ".svg"); },
    onPrint: function () {
      var r = this._r();
      try { LabelPrinter.print([{ url: r.url, qrId: r.qrId, label: r.label }]); } catch (e) { this.handleError(e); }
    },
    onShare: function () {
      var r = this._r();
      var that = this;
      if (navigator.share) {
        navigator.share({ title: r.qrId, text: "QR record " + r.qrId, url: r.url }).catch(function () { /* cancelled */ });
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(r.url).then(function () { that.toast("Secure link copied — recipients must sign in to see details"); });
      }
    },
    onOpen: function () { this.navTo("detail", { qrId: this._r().qrId }); },

    onReserve: function () {
      var m = this.getModel("gen");
      var that = this;
      this.getView().setBusy(true);
      QRDataService.reserve(m.getProperty("/category"), Number(m.getProperty("/reserveCount")) || 10).then(function (list) {
        that.getView().setBusy(false);
        that.toast(list.length + " identifier(s) reserved for offline generation");
        that.onCategoryChange();
      }, function (err) {
        that.getView().setBusy(false);
        that.handleError(err, "Reservation failed");
      });
    }
  });
});
