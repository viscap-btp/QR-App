sap.ui.define([
  "qr/app/qr/QRGenerator"
], function (QRGenerator) {
  "use strict";

  function esc(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  /**
   * Prints QR labels through the browser print dialog (works with any office or label printer
   * that has an OS driver). Label size is set via CSS @page, default 50 x 30 mm per label sheet grid.
   * items: [{ url, qrId, label }]
   */
  return {
    print: function (items, opts) {
      opts = opts || {};
      var w = window.open("", "_blank", "width=900,height=700");
      if (!w) { throw new Error("Pop-up blocked — allow pop-ups for this site to print labels."); }
      var cols = opts.columns || 3;
      var cells = items.map(function (it) {
        var img = QRGenerator.toPngDataUrl(it.url, { size: it.px || 300, margin: 2, ecc: it.ecc, fg: it.fg });
        var mm = it.mm || 38;
        return "<div class='lbl'><img src='" + img + "' alt='" + esc(it.qrId) + "' style='width:" + mm + "mm;height:" + mm + "mm'/><div class='id'>" + esc(it.qrId) +
          "</div><div class='txt'>" + esc(it.label || "") + "</div></div>";
      }).join("");
      w.document.open();
      w.document.write("<!DOCTYPE html><html><head><title>QR Labels</title><style>" +
        "@page{size:A4;margin:10mm}body{font-family:Arial,sans-serif;margin:0}" +
        ".grid{display:grid;grid-template-columns:repeat(" + cols + ",1fr);gap:6mm}" +
        ".lbl{border:1px dashed #bbb;padding:3mm;text-align:center;page-break-inside:avoid;break-inside:avoid}" +
        ".lbl img{width:38mm;height:38mm;image-rendering:pixelated}.id{font-weight:bold;font-size:11pt;margin-top:1mm}" +
        ".txt{font-size:8pt;color:#333;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}" +
        "@media print{.lbl{border-color:#eee}.noprint{display:none}}</style></head><body>" +
        "<p class='noprint'>" + items.length + " label(s). Use your browser's print dialog; set scale to 100%.</p>" +
        "<div class='grid'>" + cells + "</div><script>window.onload=function(){setTimeout(function(){window.print();},300);};<\/script></body></html>");
      w.document.close();
    }
  };
});
