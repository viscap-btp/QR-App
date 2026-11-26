sap.ui.define([], function () {
  "use strict";

  var QR_ID = /^QR-[A-Z0-9]{2,10}-[A-Z0-9]{3,20}$/;

  return {
    QR_ID: QR_ID,

    /** RFC4122 v4 UUID — used as idempotency key for every offline operation */
    uuid: function () {
      if (window.crypto && window.crypto.randomUUID) { return window.crypto.randomUUID(); }
      var b = new Uint8Array(16);
      window.crypto.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      var h = Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
      return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
    },

    /** Same rules as the backend parser (srv/lib/util.js parseRaw) so offline scans behave identically */
    parse: function (raw) {
      var s = String(raw === undefined || raw === null ? "" : raw).trim();
      if (!s || s.length > 500) { return { kind: "invalid", value: s }; }
      var m = s.match(/\/qr\/([A-Za-z0-9\-_.%]+)/);
      if (m) {
        var id = decodeURIComponent(m[1]).toUpperCase();
        return QR_ID.test(id) ? { kind: "qrId", value: id } : { kind: "invalid", value: id };
      }
      if (/^https?:\/\//i.test(s)) { return { kind: "invalid", value: s }; }
      var up = s.toUpperCase();
      if (up.indexOf("QR-") === 0) { return QR_ID.test(up) ? { kind: "qrId", value: up } : { kind: "invalid", value: up }; }
      if (/^[A-Za-z0-9\-_./ ]{2,100}$/.test(s)) { return { kind: "lookup", value: s }; }
      return { kind: "invalid", value: s };
    },

    deviceId: function () {
      var k = "qr.deviceId";
      var id = window.localStorage.getItem(k);
      if (!id) { id = this.uuid(); window.localStorage.setItem(k, id); }
      return id;
    },

    deviceInfo: function () {
      var ua = navigator.userAgent || "";
      var kind = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "macOS" : "Other";
      return kind + " | " + ua.slice(0, 200);
    },

    blobToBase64: function (blob) {
      return new Promise(function (resolve, reject) {
        var r = new FileReader();
        r.onload = function () { resolve(String(r.result).split(",")[1] || ""); };
        r.onerror = function () { reject(r.error); };
        r.readAsDataURL(blob);
      });
    },

    downloadBlob: function (blob, fileName) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
    },

    toCsv: function (rows, columns) {
      var esc = function (v) {
        var s = v === null || v === undefined ? "" : String(v);
        if (/^[=+\-@]/.test(s)) { s = "'" + s; } // CSV injection guard
        return /[",\n;]/.test(s) ? "\"" + s.replace(/"/g, "\"\"") + "\"" : s;
      };
      var out = [columns.map(function (c) { return esc(c.label); }).join(",")];
      rows.forEach(function (r) { out.push(columns.map(function (c) { return esc(r[c.key]); }).join(",")); });
      return new Blob(["﻿" + out.join("\n")], { type: "text/csv;charset=utf-8" });
    },

    formatBytes: function (n) {
      if (!n) { return "0 B"; }
      var u = ["B", "KB", "MB", "GB"], i = 0;
      while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
      return n.toFixed(i ? 1 : 0) + " " + u[i];
    }
  };
});
