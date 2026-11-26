sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/core/UIComponent",
  "sap/m/MessageBox",
  "sap/m/MessageToast",
  "qr/app/util/formatter"
], function (Controller, UIComponent, MessageBox, MessageToast, formatter) {
  "use strict";

  return Controller.extend("qr.app.controller.BaseController", {
    formatter: formatter,

    getRouter: function () { return UIComponent.getRouterFor(this); },
    getModel: function (n) { return this.getView().getModel(n); },
    setModel: function (m, n) { return this.getView().setModel(m, n); },
    app: function () { return this.getOwnerComponent().getModel("app"); },
    isOnline: function () { return this.app().getProperty("/online"); },
    navTo: function (route, params, replace) { this.getRouter().navTo(route, params || {}, replace); },
    toast: function (msg) { MessageToast.show(msg, { duration: 3000 }); },

    /** Central error handling: offline vs auth vs business errors */
    handleError: function (err, context) {
      if (!err) { return; }
      if (err.status === 401) {
        this.getOwnerComponent().getEventBus().publish("qr", "authRequired");
        return;
      }
      if (err.status === 403) {
        MessageBox.warning("You are not authorized for this operation.", { title: context || "Not authorized" });
        return;
      }
      if (err.network) {
        MessageBox.information(err.message + ". The data shown comes from this device; changes are queued and synchronized automatically.", { title: "Offline" });
        return;
      }
      MessageBox.error(err.message || String(err), { title: context || "Error" });
    },

    onNavBack: function () {
      if (window.history.length > 1) { window.history.go(-1); } else { this.navTo("dashboard", {}, true); }
    }
  });
});
