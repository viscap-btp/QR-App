sap.ui.define([
  "qr/app/controller/BaseController",
  "qr/app/util/CodeDocs"
], function (BaseController, CodeDocs) {
  "use strict";

  /** Old approach: the first, already working version (browser QR image + CAP/HANA storage + app scanner) */
  return BaseController.extend("qr.app.controller.OldApproach", {
    onInit: function () {
      CodeDocs.render(this.byId("docsOldGeneration"), "old.generation");
      CodeDocs.render(this.byId("docsOldScanning"), "old.scanning");
      CodeDocs.render(this.byId("docsOldStorage"), "old.storage");
    },

    onOpen: function (e) {
      this.navTo(e.getSource().data("route"));
    }
  });
});
