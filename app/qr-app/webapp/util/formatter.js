sap.ui.define([
  "qr/app/util/QrUtil"
], function (QrUtil) {
  "use strict";

  return {
    statusState: function (s) {
      switch (s) {
        case "Active": return "Success";
        case "Inactive": return "Warning";
        case "Archived": case "Expired": return "Error";
        case "PendingRegistration": case "Generated": return "Information";
        default: return "None";
      }
    },
    statusText: function (s) {
      return s === "PendingRegistration" ? "Pending Registration" : s === "Generated" ? "Generated (reserved)" : s || "";
    },
    syncState: function (s) {
      return s === "failed" ? "Error" : s === "syncing" ? "Information" : s === "pending" ? "Warning" : "Success";
    },
    dateTime: function (v) {
      if (!v) { return ""; }
      var d = new Date(v);
      return isNaN(d) ? v : d.toLocaleString();
    },
    date: function (v) {
      if (!v) { return ""; }
      var d = new Date(v);
      return isNaN(d) ? v : d.toLocaleDateString();
    },
    bytes: function (n) { return QrUtil.formatBytes(n); },
    sourceIcon: function (s) { return s === "offline" ? "sap-icon://disconnected" : "sap-icon://connected"; },
    docIcon: function (mime, name) {
      var n = String(name || "").toLowerCase();
      if (/^image\//.test(mime || "") || /\.(png|jpe?g)$/.test(n)) { return "sap-icon://attachment-photo"; }
      if (/pdf/.test(mime || "") || /\.pdf$/.test(n)) { return "sap-icon://pdf-attachment"; }
      if (/\.xlsx?$/.test(n)) { return "sap-icon://excel-attachment"; }
      if (/\.docx?$/.test(n)) { return "sap-icon://doc-attachment"; }
      return "sap-icon://document";
    },
    yesNo: function (b) { return b ? "Yes" : "No"; },
    fieldsText: function (fields) {
      return (fields || []).filter(function (f) { return f.value; })
        .map(function (f) { return (f.label || f.name) + ": " + f.value; }).join(" · ");
    }
  };
});
