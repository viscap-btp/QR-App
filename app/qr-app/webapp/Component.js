sap.ui.define([
  "sap/ui/core/UIComponent",
  "sap/ui/model/json/JSONModel",
  "sap/ui/Device",
  "qr/app/service/Api",
  "qr/app/sync/SyncManager",
  "qr/app/offline/LocalDB",
  "sap/ui/model/odata/v4/ODataModel"
], function (UIComponent, JSONModel, Device, Api, SyncManager, LocalDB, ODataModel) {
  "use strict";

  return UIComponent.extend("qr.app.Component", {
    metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      var cfg = this.getManifestEntry("/sap.ui5/config") || {};
      Api.init(cfg);

      this.setModel(new JSONModel(Device).setDefaultBindingMode("OneWay"), "device");
      var cached = {};
      try { cached = JSON.parse(window.localStorage.getItem("qr.me") || "{}"); } catch (e) { /* ignore */ }
      var app = new JSONModel({
        online: Api.isOnline(),
        user: cached.id || Api.currentUserName() || "",
        isAdmin: !!cached.isAdmin,
        isTechnician: !!cached.isTechnician,
        pending: 0,
        failed: 0,
        syncing: false,
        lastSyncAt: null,
        config: cfg
      });
      this.setModel(app, "app");

      var that = this;
      Api.onConnectivity(function (online) { app.setProperty("/online", online); });
      window.addEventListener("online", function () { app.setProperty("/online", true); });
      window.addEventListener("offline", function () { app.setProperty("/online", false); });

      SyncManager.onChange(function (evt) {
        if (evt.type === "status") { app.setProperty("/syncing", true); }
        if (evt.type === "finished" || evt.type === "discarded" || evt.type === "done" || evt.type === "error") {
          that.refreshPending();
          if (evt.type === "finished") {
            app.setProperty("/syncing", false);
            app.setProperty("/lastSyncAt", new Date().toISOString());
          }
        }
        if (evt.type === "auth") { that.getEventBus().publish("qr", "authRequired"); }
      });

      this.applyAuthHeaders();
      LocalDB.persist(); // ask the browser not to evict offline data
      this.getRouter().initialize();
      this.refreshPending();
      SyncManager.start(cfg.syncIntervalSeconds || 30);
      var splash = document.getElementById("splash");
      if (splash) { splash.remove(); }
    },

    refreshPending: function () {
      var app = this.getModel("app");
      return SyncManager.pendingCount().then(function (c) {
        app.setProperty("/pending", c.pending);
        app.setProperty("/failed", c.failed);
      }).catch(function () { /* IndexedDB unavailable */ });
    },

    /**
     * The SAP approach uses the standard OData V4 model ("sapQr"). In local development (mocked users)
     * it needs the same Basic credentials as the rest of the app; on BTP the approuter session is used.
     */
    applyAuthHeaders: function () {
      var cred = (Api.authMode() === "basic" && window.localStorage.getItem("qr.auth")) || "";
      if (this._sapQrCred === cred && this.getModel("sapQr")) { return; }
      this._sapQrCred = cred;
      if (Api.authMode() === "basic" && !cred) { return; } // not signed in yet: no SAP requests (Non-SAP still works)
      var headers = { "X-Requested-With": "XMLHttpRequest" };
      if (cred) { headers.Authorization = "Basic " + cred; }
      var old = this.getModel("sapQr");
      // standard SAPUI5 OData V4 model for /odata/v4/sapqr (manifest data source "sapQrService")
      this.setModel(new ODataModel({
        serviceUrl: this.getManifestObject().resolveUri(this.getManifestEntry("/sap.app/dataSources/sapQrService/uri")),
        operationMode: "Server",
        autoExpandSelect: true,
        groupId: "$direct",
        httpHeaders: headers
      }), "sapQr");
      if (old) { old.destroy(); }
    },

    /** Loads the signed-in user's roles (cached for offline use) */
    loadMe: function () {
      var app = this.getModel("app");
      this.applyAuthHeaders();
      return Api.fn("me", {}).then(function (me) {
        window.localStorage.setItem("qr.me", JSON.stringify(me));
        app.setProperty("/user", me.id);
        app.setProperty("/isAdmin", !!me.isAdmin);
        app.setProperty("/isTechnician", !!me.isTechnician || !!me.isAdmin);
        return me;
      });
    },

    getContentDensityClass: function () {
      return Device.support.touch ? "sapUiSizeCozy" : "sapUiSizeCompact";
    }
  });
});
