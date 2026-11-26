sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageBox",
  "qr/app/service/Api",
  "qr/app/offline/LocalDB",
  "qr/app/qr/QRGenerator",
  "qr/app/qr/LabelPrinter",
  "qr/app/util/QrUtil"
], function (BaseController, JSONModel, MessageBox, Api, LocalDB, QRGenerator, LabelPrinter, QrUtil) {
  "use strict";

  var COLUMNS = ["equipmentId", "productId", "name", "manufacturer", "model", "serialNumber", "description", "location", "department", "purchaseDate", "installationDate", "warrantyUntil", "warrantyInfo"];
  var ALIASES = { "equipment id": "equipmentId", "product id": "productId", "serial": "serialNumber", "serial number": "serialNumber", "serial no": "serialNumber" };

  function normKey(k) {
    var s = String(k || "").trim();
    var lower = s.toLowerCase();
    if (ALIASES[lower]) { return ALIASES[lower]; }
    var hit = COLUMNS.find(function (c) { return c.toLowerCase() === lower.replace(/\s+/g, ""); });
    return hit || s;
  }

  return BaseController.extend("qr.app.controller.Bulk", {
    onInit: function () {
      this.setModel(new JSONModel({ categories: [], category: "", rows: [], created: [], errors: [], errorText: "" }), "bulk");
      this.getRouter().getRoute("bulk").attachPatternMatched(this._load, this);
    },

    _load: function () {
      var m = this.getModel("bulk");
      Api.read("Categories?$filter=active eq true&$orderby=name").catch(function () { return LocalDB.getMeta("categories", []); }).then(function (rows) {
        m.setProperty("/categories", rows || []);
        if (!m.getProperty("/category") && rows && rows.length) { m.setProperty("/category", rows[0].code); }
      });
    },

    onTemplate: function () {
      if (!window.XLSX) { this.handleError(new Error("Excel library not loaded")); return; }
      var ws = window.XLSX.utils.json_to_sheet([{
        equipmentId: "", productId: "", name: "Infusion Pump", manufacturer: "B. Braun", model: "Infusomat Space", serialNumber: "SN-0001",
        description: "", location: "Ward 2", department: "Nursing", purchaseDate: "2025-01-15", installationDate: "2025-01-20", warrantyUntil: "2028-01-19", warrantyInfo: "3 years"
      }], { header: COLUMNS });
      var wb = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(wb, ws, "QR Import");
      window.XLSX.writeFile(wb, "qr-bulk-template.xlsx");
    },

    onTypeMismatch: function () { MessageBox.warning("Please choose an .xlsx, .xls or .csv file."); },

    onFile: function (e) {
      var file = e.getParameter("files") && e.getParameter("files")[0];
      var m = this.getModel("bulk");
      var that = this;
      if (!file) { return; }
      if (file.size > 10 * 1024 * 1024) { MessageBox.warning("File is larger than 10 MB."); return; }
      file.arrayBuffer().then(function (buf) {
        var wb = window.XLSX.read(buf, { type: "array", cellDates: false });
        var sheet = wb.Sheets[wb.SheetNames[0]];
        var raw = window.XLSX.utils.sheet_to_json(sheet, { defval: "", raw: true });
        var rows = raw.map(function (r) {
          var o = {};
          Object.keys(r).forEach(function (k) { var nk = normKey(k); if (COLUMNS.indexOf(nk) >= 0) { o[nk] = r[k]; } });
          return o;
        }).filter(function (r) { return Object.keys(r).some(function (k) { return String(r[k]).trim() !== ""; }); });
        if (rows.length > 1000) { MessageBox.warning("Maximum 1000 rows per run; only the first 1000 are used."); rows = rows.slice(0, 1000); }
        m.setProperty("/rows", rows);
        m.setProperty("/created", []);
        m.setProperty("/errors", []);
        that.toast(rows.length + " row(s) imported");
      }).catch(function (err) {
        MessageBox.error("Could not read the file: " + err.message);
      });
      this.byId("bulkFile").clear();
    },

    onDeleteRow: function (e) {
      var m = this.getModel("bulk");
      var idx = Number(e.getParameter("listItem").getBindingContext("bulk").getPath().split("/").pop());
      var rows = m.getProperty("/rows").slice();
      rows.splice(idx, 1);
      m.setProperty("/rows", rows);
    },

    onGenerate: function () {
      var m = this.getModel("bulk");
      var rows = m.getProperty("/rows");
      var missing = rows.filter(function (r) { return !r.name; }).length;
      if (missing) { MessageBox.warning(missing + " row(s) have no name. Fix or delete them first."); return; }
      var that = this;
      this.getView().setBusy(true);
      Api.action("bulkGenerate", { category: m.getProperty("/category"), rows: JSON.stringify(rows) }, { timeout: 300000 }).then(function (r) {
        that.getView().setBusy(false);
        m.setProperty("/created", r.created || []);
        m.setProperty("/errors", r.errors || []);
        m.setProperty("/errorText", (r.errors || []).slice(0, 5).map(function (x) { return "row " + x.row + ": " + x.message; }).join("; "));
        m.setProperty("/rows", []);
        that.toast((r.created || []).length + " QR code(s) generated");
      }, function (err) {
        that.getView().setBusy(false);
        that.handleError(err, "Bulk generation failed");
      });
    },

    _selected: function () {
      var t = this.byId("resultTable");
      var sel = t.getSelectedItems();
      var all = this.getModel("bulk").getProperty("/created");
      return sel.length ? sel.map(function (i) { return i.getBindingContext("bulk").getObject(); }) : all;
    },

    onZip: function () {
      var items = this._selected();
      if (!window.JSZip) { this.handleError(new Error("ZIP library not loaded")); return; }
      var zip = new window.JSZip();
      items.forEach(function (q) {
        var png = QRGenerator.toPngDataUrl(q.url, { size: 1024, caption: q.qrId });
        zip.file(q.qrId + ".png", png.split(",")[1], { base64: true });
      });
      zip.generateAsync({ type: "blob" }).then(function (blob) {
        QrUtil.downloadBlob(blob, "qr-codes-" + new Date().toISOString().slice(0, 10) + ".zip");
      });
    },

    onPrint: function () {
      try { LabelPrinter.print(this._selected()); } catch (e) { this.handleError(e); }
    },

    onOpen: function (e) { this.navTo("detail", { qrId: e.getSource().getBindingContext("bulk").getProperty("qrId") }); }
  });
});
