sap.ui.define([], function () {
  "use strict";

  /**
   * Tiny dependency-free SVG charts rendered into sap.ui.core.HTML.
   * Chosen over sap.viz so the app also runs on OpenUI5 and fully offline.
   */
  var PALETTE = ["#0a6ed1", "#2fb5a0", "#e9730c", "#925ace", "#d04343", "#5899da", "#8ea6c2"];

  function esc(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function empty(msg) {
    return "<div class='qrChartEmpty'>" + esc(msg || "No data yet") + "</div>";
  }

  return {
    PALETTE: PALETTE,

    /** items: [{label, value, color?}] */
    donut: function (items, opts) {
      opts = opts || {};
      var total = items.reduce(function (a, b) { return a + (b.value || 0); }, 0);
      if (!total) { return empty(opts.empty); }
      var r = 60, c = 2 * Math.PI * r, off = 0, segs = "", legend = "";
      items.forEach(function (it, i) {
        var col = it.color || PALETTE[i % PALETTE.length];
        var len = (it.value / total) * c;
        segs += "<circle r='" + r + "' cx='80' cy='80' fill='none' stroke='" + col + "' stroke-width='26' stroke-dasharray='" +
          len.toFixed(2) + " " + (c - len).toFixed(2) + "' stroke-dashoffset='" + (-off).toFixed(2) + "'><title>" + esc(it.label) + ": " + it.value + "</title></circle>";
        off += len;
        legend += "<div class='qrLegendItem'><span style='background:" + col + "'></span>" + esc(it.label) + " <b>" + it.value + "</b></div>";
      });
      return "<div class='qrChart qrDonut'><svg viewBox='0 0 160 160' width='160' height='160' role='img' aria-label='" + esc(opts.title || "chart") + "'>" +
        "<g transform='rotate(-90 80 80)'>" + segs + "</g>" +
        "<text x='80' y='78' text-anchor='middle' class='qrDonutTotal'>" + total + "</text>" +
        "<text x='80' y='96' text-anchor='middle' class='qrDonutLabel'>" + esc(opts.centerLabel || "total") + "</text></svg>" +
        "<div class='qrLegend'>" + legend + "</div></div>";
    },

    /** items: [{label, value}] horizontal bars */
    bars: function (items, opts) {
      opts = opts || {};
      if (!items.length) { return empty(opts.empty); }
      var max = Math.max.apply(null, items.map(function (i) { return i.value || 0; })) || 1;
      var rows = items.map(function (it, i) {
        var w = Math.max(2, Math.round((it.value / max) * 100));
        return "<div class='qrBarRow'><div class='qrBarLabel' title='" + esc(it.label) + "'>" + esc(it.label) + "</div>" +
          "<div class='qrBarTrack'><div class='qrBarFill' style='width:" + w + "%;background:" + (it.color || PALETTE[(opts.colorIndex || 0) % PALETTE.length]) + "'></div></div>" +
          "<div class='qrBarValue'>" + it.value + "</div></div>";
      }).join("");
      return "<div class='qrChart qrBars'>" + rows + "</div>";
    },

    /** labels: [..], series: [{name, values:[..], color?}] — vertical column/line combo over time */
    timeline: function (labels, series, opts) {
      opts = opts || {};
      var W = 640, H = 220, P = { l: 34, r: 10, t: 12, b: 28 };
      var all = [];
      series.forEach(function (s) { all = all.concat(s.values); });
      var max = Math.max.apply(null, all.concat([1]));
      max = Math.ceil(max / 4) * 4; // integer gridlines
      var n = labels.length || 1;
      var bw = (W - P.l - P.r) / n;
      var y = function (v) { return H - P.b - (v / max) * (H - P.t - P.b); };
      var grid = "";
      for (var g = 0; g <= 4; g++) {
        var gv = Math.round((max / 4) * g);
        grid += "<line x1='" + P.l + "' x2='" + (W - P.r) + "' y1='" + y(gv) + "' y2='" + y(gv) + "' class='qrGrid'/>" +
          "<text x='" + (P.l - 6) + "' y='" + (y(gv) + 4) + "' text-anchor='end' class='qrAxis'>" + gv + "</text>";
      }
      var body = "";
      series.forEach(function (s, si) {
        var col = s.color || PALETTE[si % PALETTE.length];
        if (si === 0) { // columns
          s.values.forEach(function (v, i) {
            var x = P.l + i * bw + bw * 0.15;
            body += "<rect x='" + x.toFixed(1) + "' y='" + y(v).toFixed(1) + "' width='" + (bw * 0.7).toFixed(1) + "' height='" + (H - P.b - y(v)).toFixed(1) + "' rx='2' fill='" + col + "' opacity='.85'><title>" + esc(labels[i]) + " " + esc(s.name) + ": " + v + "</title></rect>";
          });
        } else { // lines
          var pts = s.values.map(function (v, i) { return (P.l + i * bw + bw / 2).toFixed(1) + "," + y(v).toFixed(1); }).join(" ");
          body += "<polyline points='" + pts + "' fill='none' stroke='" + col + "' stroke-width='2.5' stroke-linejoin='round'/>";
          s.values.forEach(function (v, i) {
            body += "<circle cx='" + (P.l + i * bw + bw / 2).toFixed(1) + "' cy='" + y(v).toFixed(1) + "' r='3' fill='" + col + "'><title>" + esc(labels[i]) + " " + esc(s.name) + ": " + v + "</title></circle>";
          });
        }
      });
      var step = Math.ceil(n / 8), xl = "";
      labels.forEach(function (l, i) {
        if (i % step === 0) { xl += "<text x='" + (P.l + i * bw + bw / 2).toFixed(1) + "' y='" + (H - 8) + "' text-anchor='middle' class='qrAxis'>" + esc(String(l).slice(5)) + "</text>"; }
      });
      var legend = series.map(function (s, si) {
        return "<div class='qrLegendItem'><span style='background:" + (s.color || PALETTE[si % PALETTE.length]) + "'></span>" + esc(s.name) + "</div>";
      }).join("");
      return "<div class='qrChart qrTimeline'><svg viewBox='0 0 " + W + " " + H + "' width='100%' style='max-height:320px' role='img' aria-label='" + esc(opts.title || "trend") + "'>" +
        grid + body + xl + "</svg><div class='qrLegend qrLegendRow'>" + legend + "</div></div>";
    }
  };
});
