sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator",
  "qr/app/service/Api",
  "qr/app/offline/LocalDB",
  "qr/app/util/QrUtil"
], function (BaseController, JSONModel, Filter, FilterOperator, Api, LocalDB, QrUtil) {
  "use strict";

  return BaseController.extend("qr.app.controller.Documents", {
    onInit: function () {
      this.setModel(new JSONModel({ rows: [], docType: "" }), "doc");
      this.getRouter().getRoute("documents").attachPatternMatched(this.load, this);
    },

    load: function () {
      var m = this.getModel("doc");
      var that = this;
      var type = m.getProperty("/docType");
      // content (binary) is deliberately not selected
      var q = "Documents?$select=ID,qr_qrId,fileName,mimeType,size,docType,uploadedBy,uploadedAt,source&$orderby=uploadedAt desc&$top=1000" +
        (type ? "&$filter=" + encodeURIComponent("docType eq '" + type + "'") : "");
      var local = LocalDB.outbox().then(function (items) {
        return items.filter(function (i) { return i.type === "document"; }).map(function (i) {
          return { qrId: i.qrId, fileName: i.payload.fileName, mimeType: i.payload.mimeType, size: i.payload.size, docType: i.payload.docType, pending: true, syncStatus: i.status };
        });
      });
      this.byId("docTable").setBusy(true);
      Promise.all([local, Api.read(q).catch(function (e) { if (e.network) { return []; } throw e; })]).then(function (r) {
        m.setProperty("/rows", r[0].concat(r[1].map(function (x) { x.qrId = x.qr_qrId; return x; })));
      }).catch(function (e) { that.handleError(e); }).then(function () { that.byId("docTable").setBusy(false); });
    },

    onSearch: function (e) {
      var v = e.getParameter("newValue");
      this.byId("docTable").getBinding("items").filter(v ? new Filter({ filters: [new Filter("fileName", FilterOperator.Contains, v), new Filter("qrId", FilterOperator.Contains, v)], and: false }) : []);
    },

    onDownload: function (e) {
      var d = e.getSource().getBindingContext("doc").getObject();
      var that = this;
      Api.downloadDocument(d.ID).then(function (blob) { QrUtil.downloadBlob(blob, d.fileName); }, function (err) { that.handleError(err, "Download"); });
    },

    onOpenQr: function (e) { this.navTo("detail", { qrId: e.getSource().getBindingContext("doc").getProperty("qrId") }); }
  });
});
