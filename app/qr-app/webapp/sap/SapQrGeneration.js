sap.ui.define([], function () {
  "use strict";

  /**
   * SAP Standard approach — QR code GENERATION.
   * The UI never draws the QR code itself: it calls the CAP action renderLabel through the
   * standard SAPUI5 OData V4 model; CAP asks SAP Forms Service by Adobe to render a PDF label
   * with a QR barcode and stores it in SAP HANA Cloud.
   * Needs: online connection, CAP backend, SAP Forms Service by Adobe on BTP.
   */
  var SapQrGeneration = {

    /** { configured, source, host, message } from the backend */
    status: function (oModel) {
      var oFunction = oModel.bindContext("/formsServiceStatus(...)");
      return oFunction.execute().then(function () {
        return JSON.parse(oFunction.getBoundContext().getObject().value);
      });
    },

    /**
     * Render and store a QR label.
     * @param {sap.ui.model.odata.v4.ODataModel} oModel  the "sapQr" model
     * @param {object} p { content, caption, size: "auto"|"s"|"m"|"l", ecc: "L"|"M"|"Q"|"H" }
     * @returns {Promise<string>} ID of the stored SapQrCode
     */
    render: function (oModel, p) {
      var oAction = oModel.bindContext("/renderLabel(...)");
      oAction.setParameter("content", p.content);
      oAction.setParameter("caption", p.caption || "");
      oAction.setParameter("size", p.size || "auto");
      oAction.setParameter("ecc", p.ecc || "M");
      return oAction.execute().then(function () {
        return oAction.getBoundContext().getObject().value;
      });
    },

    /** URL of the stored PDF (OData media resource) */
    pdfUrl: function (oModel, sId) {
      return oModel.getServiceUrl() + "Codes(" + encodeURIComponent(sId) + ")/pdf";
    }
  };

  return SapQrGeneration;
});
