sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageBox",
  "qr/app/sync/SyncManager",
  "qr/app/offline/LocalDB",
  "qr/app/service/QRDataService",
  "qr/app/util/QrUtil"
], function (BaseController, JSONModel, MessageBox, SyncManager, LocalDB, QRDataService, QrUtil) {
  "use strict";

  return BaseController.extend("qr.app.controller.Sync", {
    onInit: function () {
      this.setModel(new JSONModel({ items: [], records: 0, index: 0, reserved: 0, usage: "", quota: "", persisted: false, downloading: false, pct: 0, progressText: "" }), "sy");
      this.getRouter().getRoute("sync").attachPatternMatched(this.load, this);
      var that = this;
      SyncManager.onChange(function (e) { if (e.type === "finished" || e.type === "status" || e.type === "discarded") { that.load(); } });
    },

    load: function () {
      var m = this.getModel("sy");
      LocalDB.outbox().then(function (items) {
        m.setProperty("/items", items.map(function (i) { return Object.assign({}, i, { title: i.title || "" }); }));
      });
      Promise.all([LocalDB.count("records"), LocalDB.count("index"), LocalDB.count("reserved"), LocalDB.estimate(),
        navigator.storage && navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false)]).then(function (r) {
        m.setProperty("/records", r[0]);
        m.setProperty("/index", r[1]);
        m.setProperty("/reserved", r[2]);
        m.setProperty("/usage", QrUtil.formatBytes(r[3].usage || 0));
        m.setProperty("/quota", QrUtil.formatBytes(r[3].quota || 0));
        m.setProperty("/persisted", !!r[4]);
      }).catch(function () { /* ignore */ });
    },

    onSync: function () {
      var that = this;
      SyncManager.syncNow().then(function (s) {
        if (s && s.synced !== undefined) {
          that.toast(s.synced + " synchronized" + (s.failed ? ", " + s.failed + " failed" : "") + (s.conflicts ? ", " + s.conflicts + " with conflict flag" : ""));
        }
        that.load();
      });
    },

    onRetryAll: function () { SyncManager.retryAll().then(this.load.bind(this)); },
    onRetry: function (e) { SyncManager.retry(e.getSource().getBindingContext("sy").getProperty("clientId")).then(this.load.bind(this)); },

    onDiscard: function (e) {
      var it = e.getSource().getBindingContext("sy").getObject();
      var that = this;
      MessageBox.warning("Discard this " + it.type + " for " + it.qrId + "? It has NOT reached the server and will be lost.", {
        actions: [MessageBox.Action.DELETE, MessageBox.Action.CANCEL], emphasizedAction: MessageBox.Action.CANCEL,
        onClose: function (a) { if (a === MessageBox.Action.DELETE) { SyncManager.discard(it.clientId).then(that.load.bind(that)); } }
      });
    },

    onDownloadAll: function () {
      var m = this.getModel("sy");
      var that = this;
      m.setProperty("/downloading", true);
      QRDataService.refreshIndex().then(function (rows) {
        var ids = rows.filter(function (r) { return r.status !== "Archived"; }).map(function (r) { return r.qrId; });
        return QRDataService.downloadForOffline(ids, function (done, total) {
          m.setProperty("/pct", Math.round((done / total) * 100));
          m.setProperty("/progressText", done + " / " + total);
        });
      }).then(function (r) {
        m.setProperty("/downloading", false);
        that.toast((r.done - r.failed) + " QR records available offline");
        that.load();
      }, function (err) {
        m.setProperty("/downloading", false);
        that.handleError(err);
      });
    },

    onOpen: function (e) { this.navTo("detail", { qrId: e.getSource().getBindingContext("sy").getProperty("qrId") }); }
  });
});
