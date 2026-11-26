sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/ui/core/Fragment",
  "sap/m/ActionSheet",
  "sap/m/Button",
  "qr/app/service/Api"
], function (BaseController, JSONModel, Fragment, ActionSheet, Button, Api) {
  "use strict";

  return BaseController.extend("qr.app.controller.App", {
    onInit: function () {
      this.getView().addStyleClass(this.getOwnerComponent().getContentDensityClass());
      this.setModel(new JSONModel({ user: "", pass: "", error: "", busy: false }), "login");
      this.getRouter().attachRouteMatched(function (e) {
        var name = e.getParameter("name");
        var key = { sap: "sap", studio: "studio", studioOld: "studio", compare: "compare", old: "old", dashboard: "old", generate: "old", scan: "old", list: "old", detail: "old" }[name];
        this.byId("sideNav").setSelectedKey(key || null);
      }, this);
      this.getOwnerComponent().getEventBus().subscribe("qr", "authRequired", this.openLogin, this);

      var skipped = false;
      try { skipped = window.sessionStorage.getItem("qr.skipLogin") === "1"; } catch (e) { /* storage blocked */ }
      if (!Api.hasCredentials()) {
        if (!skipped) { this.openLogin(); }
      } else if (Api.isOnline()) {
        var that = this;
        this.getOwnerComponent().loadMe().catch(function (e) { if (e.status === 401) { that.openLogin(); } });
      }
    },

    openLogin: function () {
      var that = this;
      if (Api.authMode() === "sso") {
        // Approuter/XSUAA session expired: a full reload triggers the IdP sign-in (pending offline data stays in IndexedDB)
        if (!this._ssoPrompted) {
          this._ssoPrompted = true;
          sap.ui.require(["sap/m/MessageBox"], function (MessageBox) {
            MessageBox.information("Your session has expired. Sign in again to continue; data waiting for synchronization stays on this device.", {
              onClose: function () { window.location.reload(); }
            });
          });
        }
        return;
      }
      this.getModel("login").setProperty("/error", Api.hasCredentials() ? "Your session is not valid any more. Please sign in again." : "");
      if (!this._login) {
        this._login = Fragment.load({ id: this.getView().getId(), name: "qr.app.fragment.Login", controller: this }).then(function (d) {
          that.getView().addDependent(d);
          return d;
        });
      }
      this._login.then(function (d) { d.open(); });
    },

    onLoginEscape: function (p) { p.reject(); }, // use the explicit buttons

    /** The Non-SAP approach runs entirely in the browser, so it can be used without the backend */
    onLoginSkip: function () {
      try { window.sessionStorage.setItem("qr.skipLogin", "1"); } catch (e) { /* storage blocked */ }
      this.byId("loginDialog").close();
      this.navTo("studio");
    },

    onLogin: function () {
      var m = this.getModel("login");
      var that = this;
      if (!m.getProperty("/user") || !m.getProperty("/pass")) { m.setProperty("/error", "Enter user and password."); return; }
      m.setProperty("/busy", true);
      Api.setCredentials(m.getProperty("/user").trim(), m.getProperty("/pass"));
      this.getOwnerComponent().loadMe().then(function () {
        m.setData({ user: "", pass: "", error: "", busy: false });
        that.byId("loginDialog").close();
        that.getOwnerComponent().getEventBus().publish("qr", "loggedIn");
      }, function (e) {
        m.setProperty("/busy", false);
        if (e.network) {
          m.setProperty("/error", "Server not reachable. Sign-in needs a connection the first time on this device.");
        } else {
          Api.clearCredentials();
          m.setProperty("/error", e.status === 401 ? "Wrong user or password." : e.message);
        }
      });
    },

    onItemSelect: function (e) { this.navTo(e.getParameter("item").getKey()); },
    onSideToggle: function () { var tp = this.byId("toolPage"); tp.setSideExpanded(!tp.getSideExpanded()); },
    onQuickScan: function () { this.navTo("scan"); },
    onOpenSync: function () { this.navTo("sync"); },

    onUserPress: function (e) {
      var that = this;
      if (!this.app().getProperty("/user") && Api.authMode() === "basic") { this.openLogin(); return; }
      var sheet = new ActionSheet({
        title: this.app().getProperty("/user"),
        buttons: [
          new Button({ text: "Switch user", icon: "sap-icon://switch-views", press: function () { Api.clearCredentials(); that.openLogin(); } }),
          new Button({ text: "Sign out", icon: "sap-icon://log", press: function () {
            if (Api.authMode() === "sso") { window.localStorage.removeItem("qr.me"); window.location.href = "/do/logout"; return; }
            Api.clearCredentials();
            window.localStorage.removeItem("qr.me");
            that.app().setProperty("/user", "");
            that.app().setProperty("/isAdmin", false);
            that.app().setProperty("/isTechnician", false);
            that.openLogin();
          } })
        ],
        afterClose: function () { sheet.destroy(); }
      });
      this.getView().addDependent(sheet);
      sheet.openBy(e.getSource());
    }
  });
});
