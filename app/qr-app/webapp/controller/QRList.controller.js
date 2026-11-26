sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator",
  "sap/ui/model/Sorter",
  "qr/app/service/Api",
  "qr/app/service/QRDataService",
  "qr/app/util/QrUtil"
], function (BaseController, JSONModel, Filter, FilterOperator, Sorter, Api, QRDataService, QrUtil) {
  "use strict";

  function flatten(r) {
    var e = r.equipment || {}, p = r.product || {};
    return {
      qrId: r.qrId, status: r.status, label: r.label, category_code: r.category_code, scanCount: r.scanCount || 0,
      name: e.name || p.name || r.label, itemId: e.equipmentId || p.productId || "", serialNumber: e.serialNumber || p.serialNumber || "",
      createdAt: r.createdAt
    };
  }

  return BaseController.extend("qr.app.controller.QRList", {
    onInit: function () {
      this.setModel(new JSONModel({ rows: [], count: 0, q: "", status: "", fromCache: false, sortDesc: false }), "list");
      this.getRouter().getRoute("list").attachPatternMatched(this._onMatched, this);
    },

    _onMatched: function () {
      var f = window.sessionStorage.getItem("qr.listFilter");
      if (f !== null) {
        this.getModel("list").setProperty("/status", f);
        window.sessionStorage.removeItem("qr.listFilter");
      }
      this.load();
    },

    load: function () {
      var m = this.getModel("list");
      var that = this;
      var q = "QRCodes?$select=qrId,status,label,category_code,scanCount,createdAt,itemType" +
        "&$expand=equipment($select=equipmentId,serialNumber,name),product($select=productId,serialNumber,name)&$orderby=createdAt desc&$top=5000";
      this.byId("qrTable").setBusy(true);
      Api.read(q).then(function (rows) {
        m.setProperty("/fromCache", false);
        QRDataService.refreshIndex().catch(function () { /* best effort */ });
        return rows.map(flatten);
      }, function (err) {
        if (!err.network) { throw err; }
        m.setProperty("/fromCache", true);
        return QRDataService.search("").then(function (rows) { return rows.map(flatten); });
      }).then(function (rows) {
        m.setProperty("/rows", rows);
        that.onFilter();
      }).catch(function (err) { that.handleError(err); }).then(function () {
        that.byId("qrTable").setBusy(false);
      });
    },

    onFilter: function () {
      var m = this.getModel("list");
      var filters = [];
      var q = (m.getProperty("/q") || "").trim();
      if (q) {
        filters.push(new Filter({
          filters: ["qrId", "name", "itemId", "serialNumber", "label"].map(function (p) { return new Filter(p, FilterOperator.Contains, q); }),
          and: false
        }));
      }
      if (m.getProperty("/status")) { filters.push(new Filter("status", FilterOperator.EQ, m.getProperty("/status"))); }
      var b = this.byId("qrTable").getBinding("items");
      b.filter(filters.length ? new Filter({ filters: filters, and: true }) : []);
      m.setProperty("/count", b.getLength());
    },

    onSort: function () {
      var m = this.getModel("list");
      var desc = !m.getProperty("/sortDesc");
      m.setProperty("/sortDesc", desc);
      this.byId("qrTable").getBinding("items").sort(new Sorter("scanCount", desc));
    },

    onExport: function () {
      var ctx = this.byId("qrTable").getBinding("items").getContexts(0, 100000);
      var rows = ctx.map(function (c) { return c.getObject(); });
      var blob = QrUtil.toCsv(rows, [
        { key: "qrId", label: "QR Identifier" }, { key: "status", label: "Status" }, { key: "name", label: "Name" },
        { key: "itemId", label: "Equipment/Product ID" }, { key: "serialNumber", label: "Serial" }, { key: "scanCount", label: "Scans" }, { key: "createdAt", label: "Created" }
      ]);
      QrUtil.downloadBlob(blob, "qr-codes.csv");
    },

    onOffline: function () {
      var t = this.byId("qrTable");
      var sel = t.getSelectedItems().map(function (i) { return i.getBindingContext("list").getProperty("qrId"); });
      var ids = sel.length ? sel : t.getBinding("items").getContexts(0, 100000).map(function (c) { return c.getProperty("qrId"); });
      var that = this;
      this.getView().setBusy(true);
      QRDataService.downloadForOffline(ids).then(function (r) {
        that.getView().setBusy(false);
        that.toast(r.done - r.failed + " QR record(s) are now available offline on this device");
      });
    },

    onOpen: function (e) { this.navTo("detail", { qrId: e.getSource().getBindingContext("list").getProperty("qrId") }); }
  });
});
