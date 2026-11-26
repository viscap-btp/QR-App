sap.ui.define([], function () {
  "use strict";

  /**
   * SAP Standard approach — QR code STORAGE in SAP HANA Cloud.
   * Records live in the CDS entity qr.db.SapQrCode (db/sap-qr-schema.cds), exposed by CAP as
   * /odata/v4/sapqr/Codes and consumed with the standard sap.ui.model.odata.v4.ODataModel
   * (table binding, sorting, deletion and media download are handled by the model).
   * Needs: online connection. There is no SAP standard offline store for browser UI5 apps.
   */
  var SapQrStorage = {

    /** Delete one stored code (OData DELETE through the model) */
    remove: function (oContext) {
      return oContext.delete("$direct");
    },

    /** Reload the table binding */
    refresh: function (oListBinding) {
      oListBinding.refresh();
    },

    /**
     * Download the PDF of a stored code. Uses fetch so the same session/authorization as the
     * model is used; the model's headers (e.g. Authorization in local dev) are passed along.
     */
    download: function (oModel, sId, sFileName) {
      var headers = Object.assign({}, oModel.getHttpHeaders ? oModel.getHttpHeaders() : {});
      delete headers["X-CSRF-Token"];
      return fetch(oModel.getServiceUrl() + "Codes(" + encodeURIComponent(sId) + ")/pdf", { credentials: "include", headers: headers })
        .then(function (r) {
          if (!r.ok) { throw new Error("Download failed (HTTP " + r.status + ")"); }
          return r.blob();
        }).then(function (blob) {
          var url = URL.createObjectURL(blob);
          var a = document.createElement("a");
          a.href = url;
          a.download = sFileName || (sId + ".pdf");
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
          return blob;
        });
    }
  };

  return SapQrStorage;
});
