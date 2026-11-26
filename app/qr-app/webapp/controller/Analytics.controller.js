sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "qr/app/service/Api",
  "qr/app/offline/LocalDB",
  "qr/app/util/Charts",
  "qr/app/util/QrUtil"
], function (BaseController, JSONModel, Api, LocalDB, Charts, QrUtil) {
  "use strict";

  return BaseController.extend("qr.app.controller.Analytics", {
    onInit: function () {
      this.setModel(new JSONModel({ days: "30", data: {}, offline: false }), "an");
      this.getRouter().getRoute("analytics").attachPatternMatched(this.load, this);
    },

    load: function () {
      var m = this.getModel("an");
      var that = this;
      var days = Number(m.getProperty("/days")) || 30;
      this.getView().setBusy(true);
      Api.fn("analytics", { days: days }).then(function (d) {
        m.setProperty("/offline", false);
        LocalDB.setMeta("analytics", d);
        return d;
      }, function (err) {
        if (!err.network) { throw err; }
        m.setProperty("/offline", true);
        return LocalDB.getMeta("analytics", null);
      }).then(function (d) {
        that.getView().setBusy(false);
        if (!d) { return; }
        m.setProperty("/data", d);
        that._render(d);
      }).catch(function (err) { that.getView().setBusy(false); that.handleError(err); });
    },

    _render: function (d) {
      var labels = d.series.map(function (s) { return s.date; });
      this.byId("trendChart").setContent("<div>" + Charts.timeline(labels, [
        { name: "Scans", values: d.series.map(function (s) { return s.scans; }) },
        { name: "QR generated", values: d.series.map(function (s) { return s.generated; }), color: "#e9730c" }
      ], { title: "Scan and generation trend" }) + "</div>");
      this.byId("topChart").setContent("<div>" + Charts.bars((d.mostScanned || []).map(function (q) { return { label: q.qrId + " · " + (q.label || ""), value: q.scanCount }; }), { empty: "No scans yet" }) + "</div>");
      this.byId("methodChart").setContent("<div>" + Charts.donut((d.methods || []).map(function (x) { return { label: x.method, value: x.n }; }), { centerLabel: "scans", empty: "No scans in this period" }) + "</div>");
      this.byId("sourceChart").setContent("<div>" + Charts.donut([
        { label: "Online", value: d.submissions.online, color: "#0a6ed1" },
        { label: "Offline", value: d.submissions.offline, color: "#e9730c" },
        { label: "Conflicts", value: d.submissions.conflicts, color: "#d04343" }
      ].filter(function (x) { return x.value > 0; }), { centerLabel: "submissions", empty: "No submissions yet" }) + "</div>");
    },

    onExport: function () {
      var d = this.getModel("an").getProperty("/data");
      if (!d || !d.series) { return; }
      QrUtil.downloadBlob(QrUtil.toCsv(d.series, [{ key: "date", label: "Date" }, { key: "scans", label: "Scans" }, { key: "generated", label: "QR generated" }]), "qr-analytics.csv");
    },

    onOpen: function (e) { this.navTo("detail", { qrId: e.getSource().getBindingContext("an").getProperty("qrId") }); }
  });
});
