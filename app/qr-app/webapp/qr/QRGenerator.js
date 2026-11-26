sap.ui.define([], function () {
  "use strict";

  /**
   * QR image generation, fully client-side (works offline).
   * SAPUI5 has no standard QR *generation* control, so the vendored qrcode-generator (MIT) is used.
   * The QR payload is ONLY the stable resolve URL — never business data.
   */
  function lib() {
    if (typeof window.qrcode !== "function") { throw new Error("QR library (lib/qrcode.js) is not loaded"); }
    return window.qrcode;
  }

  // Max bytes a QR code (version 40, byte mode) can hold per error-correction level
  var CAPACITY = { L: 2953, M: 2331, Q: 1663, H: 1273 };

  function utf8Length(text) {
    return window.TextEncoder ? new TextEncoder().encode(String(text)).length : unescape(encodeURIComponent(String(text))).length;
  }

  function build(text, ecc) {
    var Q = lib();
    // UTF-8 so Hindi/Gujarati/Arabic/emoji survive (default is Latin-1; ASCII output is identical)
    if (Q.stringToBytesFuncs && Q.stringToBytesFuncs["UTF-8"]) { Q.stringToBytes = Q.stringToBytesFuncs["UTF-8"]; }
    var level = ecc || "M";
    if (utf8Length(text) > CAPACITY[level]) {
      throw new Error("Too much data for one QR code: " + utf8Length(text) + " bytes, maximum " + CAPACITY[level] +
        " bytes at error correction " + level + ". Shorten the content or choose a lower error correction level.");
    }
    var q = Q(0, level); // type 0 = smallest version (1-40) that fits the data
    q.addData(String(text), "Byte");
    q.make();
    return q;
  }

  var QRGenerator = {
    CAPACITY: CAPACITY,
    utf8Length: utf8Length,

    /**
     * Size facts for a payload: QR version (1-40) and grid size grow with the amount of data.
     * Returns { bytes, version, modules, capacity, usedPct, sizeClass, minPrintCm }
     */
    analyse: function (text, ecc) {
      var level = ecc || "M";
      var q = build(text, level);
      var modules = q.getModuleCount();
      var version = (modules - 17) / 4;
      var bytes = utf8Length(text);
      return {
        bytes: bytes,
        version: version,
        modules: modules,
        capacity: CAPACITY[level],
        usedPct: Math.min(100, Math.round((bytes / CAPACITY[level]) * 100)),
        sizeClass: version <= 5 ? "Small" : version <= 15 ? "Medium" : version <= 25 ? "Large" : "Very large",
        // 0.4 mm per module + 4-module quiet zone each side is reliable for phone cameras
        minPrintCm: Math.max(1, Math.ceil((modules + 8) * 0.04 * 2) / 2)
      };
    },

    /** Crisp PNG data URL via canvas, optional caption under the code */
    toPngDataUrl: function (text, opts) {
      opts = opts || {};
      var q = build(text, opts.ecc);
      var n = q.getModuleCount();
      var margin = opts.margin === undefined ? 4 : opts.margin;
      var size = opts.size || 512;
      var cell = Math.max(1, Math.floor(size / (n + margin * 2)));
      var px = cell * (n + margin * 2);
      var captionH = opts.caption ? Math.round(px * 0.12) : 0;
      var c = document.createElement("canvas");
      c.width = px;
      c.height = px + captionH;
      var g = c.getContext("2d");
      g.fillStyle = opts.bg || "#ffffff";
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = opts.fg || "#000000";
      for (var r = 0; r < n; r++) {
        for (var col = 0; col < n; col++) {
          if (q.isDark(r, col)) { g.fillRect((col + margin) * cell, (r + margin) * cell, cell, cell); }
        }
      }
      if (opts.caption) {
        g.font = "bold " + Math.round(captionH * 0.55) + "px Arial, sans-serif";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText(opts.caption, px / 2, px + captionH / 2 - 4, px - 10);
      }
      return c.toDataURL("image/png");
    },

    toSvg: function (text, opts) {
      opts = opts || {};
      var q = build(text, opts.ecc);
      var n = q.getModuleCount();
      var m = opts.margin === undefined ? 4 : opts.margin;
      var dim = n + m * 2;
      var capH = opts.caption ? Math.round(dim * 0.12) : 0;
      var path = "";
      for (var r = 0; r < n; r++) {
        for (var c = 0; c < n; c++) {
          if (q.isDark(r, c)) { path += "M" + (c + m) + " " + (r + m) + "h1v1h-1z"; }
        }
      }
      var cap = opts.caption
        ? "<text x='" + dim / 2 + "' y='" + (dim + capH * 0.6) + "' font-family='Arial' font-weight='bold' font-size='" + (capH * 0.55).toFixed(2) + "' text-anchor='middle'>" +
          String(opts.caption).replace(/[<&>]/g, "") + "</text>"
        : "";
      return "<?xml version='1.0' encoding='UTF-8'?><svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 " + dim + " " + (dim + capH) +
        "' shape-rendering='crispEdges'><rect width='100%' height='100%' fill='" + (opts.bg || "#fff") + "'/><path d='" + path + "' fill='" + (opts.fg || "#000") + "'/>" + cap + "</svg>";
    },

    pngBlob: function (text, opts) {
      var dataUrl = QRGenerator.toPngDataUrl(text, opts);
      var bin = atob(dataUrl.split(",")[1]);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) { arr[i] = bin.charCodeAt(i); }
      return new Blob([arr], { type: "image/png" });
    },

    svgBlob: function (text, opts) {
      return new Blob([QRGenerator.toSvg(text, opts)], { type: "image/svg+xml" });
    }
  };

  return QRGenerator;
});
