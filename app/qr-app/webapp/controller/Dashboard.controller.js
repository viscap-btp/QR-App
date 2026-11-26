sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "qr/app/service/Api",
  "qr/app/offline/LocalDB",
  "qr/app/util/Charts"
], function (BaseController, JSONModel, Api, LocalDB, Charts) {
  "use strict";

  var COLORS = { Active: "#2fb5a0", Inactive: "#e9730c", PendingRegistration: "#5899da", Generated: "#8ea6c2", Archived: "#d04343", Expired: "#925ace" };

  return BaseController.extend("qr.app.controller.Dashboard", {
    onInit: function () {
      this.setModel(new JSONModel({ total: 0, recentGenerated: [], recentScanned: [], byStatus: [] }), "dash");
      this.getRouter().getRoute("dashboard").attachPatternMatched(this.load, this);
      this.getOwnerComponent().getEventBus().subscribe("qr", "loggedIn", this.load, this);
    },

    load: function () {
      if (!Api.hasCredentials()) { return; } // reloaded after sign-in via the "loggedIn" event
      var m = this.getModel("dash");
      var that = this;
      Api.fn("dashboard", {}).then(function (d) {
        d.at = new Date().toISOString();
        LocalDB.setMeta("dashboard", d);
        m.setData(d);
        that._chart(d);
      }, function (err) {
        if (err.status === 401) { return; }
        LocalDB.getMeta("dashboard", null).then(function (d) {
          if (d) { d.fromCache = true; m.setData(d); that._chart(d); }
        });
      });
    },

    _chart: function (d) {
      var items = (d.byStatus || []).map(function (s) { return { label: s.status, value: s.n, color: COLORS[s.status] }; });
      this.byId("statusChart").setContent("<div>" + Charts.donut(items, { title: "QR status", centerLabel: "QR codes" }) + "</div>");
    },

    onGo: function (e) {
      var src = e.getSource();
      var mode = src.data("mode");
      if (mode) { window.sessionStorage.setItem("qr.scanMode", mode); }
      this.navTo(src.data("route"));
    },
    onTile: function (e) {
      window.sessionStorage.setItem("qr.listFilter", e.getSource().data("filter") || "");
      this.navTo("list");
    },
    onGoDocs: function () { this.navTo("documents"); },
    onGoSync: function () { this.navTo("sync"); },
    onOpenQr: function (e) {
      this.navTo("detail", { qrId: e.getSource().getBindingContext("dash").getProperty("qrId") });
    }
  });
});
