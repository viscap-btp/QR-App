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

  return BaseController.extend("qr.app.controller.Submissions", {
    onInit: function () {
      this.setModel(new JSONModel({ rows: [], type: "", conflictsOnly: false }), "s");
      this.getRouter().getRoute("submissions").attachPatternMatched(this.load, this);
    },

    load: function () {
      var m = this.getModel("s");
      var that = this;
      var f = [];
      if (m.getProperty("/type")) { f.push("submissionType eq '" + m.getProperty("/type") + "'"); }
      if (m.getProperty("/conflictsOnly")) { f.push("conflict eq true"); }
      var q = "Submissions?$orderby=receivedAt desc&$top=500" + (f.length ? "&$filter=" + encodeURIComponent(f.join(" and ")) : "");
      var local = LocalDB.outbox().then(function (items) {
        return items.filter(function (i) { return i.type === "submission"; }).map(function (i) {
          return { qrId: i.qrId, submissionType: i.payload.submissionType, submittedBy: that.app().getProperty("/user"), submittedAt: i.payload.submittedAt, remarks: i.payload.remarks, source: "offline", pending: true };
        });
      });
      this.byId("subTable").setBusy(true);
      Promise.all([local, Api.read(q).catch(function (e) { if (e.network) { return []; } throw e; })]).then(function (r) {
        var server = r[1].map(function (x) { x.qrId = x.qr_qrId; return x; });
        m.setProperty("/rows", r[0].concat(server));
      }).catch(function (e) { that.handleError(e); }).then(function () { that.byId("subTable").setBusy(false); });
    },

    onSearch: function (e) {
      var v = e.getParameter("newValue");
      this.byId("subTable").getBinding("items").filter(v ? new Filter({ filters: [new Filter("qrId", FilterOperator.Contains, v), new Filter("submittedBy", FilterOperator.Contains, v)], and: false }) : []);
    },

    onExport: function () {
      var rows = this.byId("subTable").getBinding("items").getContexts(0, 100000).map(function (c) { return c.getObject(); });
      QrUtil.downloadBlob(QrUtil.toCsv(rows, [
        { key: "qrId", label: "QR" }, { key: "submissionType", label: "Type" }, { key: "submittedBy", label: "By" }, { key: "submittedAt", label: "Captured" },
        { key: "receivedAt", label: "Received" }, { key: "source", label: "Source" }, { key: "conflict", label: "Conflict" }, { key: "remarks", label: "Remarks" }
      ]), "qr-submissions.csv");
    },

    onOpen: function (e) { this.navTo("detail", { qrId: e.getSource().getBindingContext("s").getProperty("qrId") }); }
  });
});
