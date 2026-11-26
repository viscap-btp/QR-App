sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel"
], function (BaseController, JSONModel) {
  "use strict";

  /** Comparison page — content comes from model/comparison.json (generated with docs/QR_APPROACHES.md) */
  return BaseController.extend("qr.app.controller.Comparison", {
    onInit: function () {
      var m = new JSONModel();
      m.loadData(sap.ui.require.toUrl("qr/app/model/comparison.json"));
      this.setModel(m, "cmp");
    }
  });
});
