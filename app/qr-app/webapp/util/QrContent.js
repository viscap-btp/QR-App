sap.ui.define([], function () {
  "use strict";

  /**
   * Standard QR payload formats used by phone cameras worldwide (no SAP dependency):
   * plain text, URL, Wi-Fi (WIFI:), contact (vCard 3.0), e-mail (mailto:), phone (tel:), SMS (SMSTO:), location (geo:), JSON.
   * build()  -> turns form fields into the payload string
   * detect() -> recognises a scanned payload and returns readable fields
   */
  function wifiEsc(s) { return String(s || "").replace(/([\\;,:"])/g, "\\$1"); }
  function vEsc(s) { return String(s || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([;,])/g, "\\$1"); }
  function unEsc(s) { return String(s || "").replace(/\\(.)/g, "$1"); }

  var TYPES = [
    { key: "text", text: "Text", icon: "sap-icon://text" },
    { key: "url", text: "Website link", icon: "sap-icon://chain-link" },
    { key: "wifi", text: "Wi-Fi", icon: "sap-icon://internet-browser" },
    { key: "contact", text: "Contact card", icon: "sap-icon://business-card" },
    { key: "email", text: "E-mail", icon: "sap-icon://email" },
    { key: "phone", text: "Phone call", icon: "sap-icon://call" },
    { key: "sms", text: "SMS", icon: "sap-icon://discussion" },
    { key: "geo", text: "Location", icon: "sap-icon://map-2" },
    { key: "json", text: "JSON data", icon: "sap-icon://syntax" }
  ];

  var QrContent = {
    TYPES: TYPES,

    typeInfo: function (key) {
      return TYPES.filter(function (t) { return t.key === key; })[0] || TYPES[0];
    },

    emptyForm: function () {
      return {
        text: "", url: "",
        ssid: "", wifiPassword: "", security: "WPA", hidden: false,
        firstName: "", lastName: "", org: "", title: "", tel: "", contactEmail: "", website: "", address: "",
        email: "", subject: "", body: "",
        phone: "", smsNumber: "", smsText: "",
        lat: "", lng: "",
        json: ""
      };
    },

    /** Returns { payload } or throws Error with a user-readable message */
    build: function (type, f) {
      switch (type) {
        case "url": {
          var u = String(f.url || "").trim();
          if (!u) { throw new Error("Enter a website link."); }
          if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) { u = "https://" + u; }
          return u;
        }
        case "wifi":
          if (!f.ssid) { throw new Error("Enter the Wi-Fi network name (SSID)."); }
          if (f.security !== "nopass" && !f.wifiPassword) { throw new Error("Enter the Wi-Fi password, or choose 'No password'."); }
          return "WIFI:T:" + (f.security || "WPA") + ";S:" + wifiEsc(f.ssid) + ";" +
            (f.security !== "nopass" ? "P:" + wifiEsc(f.wifiPassword) + ";" : "") + (f.hidden ? "H:true;" : "") + ";";
        case "contact": {
          if (!f.firstName && !f.lastName && !f.org) { throw new Error("Enter at least a name or a company."); }
          var lines = ["BEGIN:VCARD", "VERSION:3.0",
            "N:" + vEsc(f.lastName) + ";" + vEsc(f.firstName) + ";;;",
            "FN:" + vEsc([f.firstName, f.lastName].filter(Boolean).join(" ") || f.org)];
          if (f.org) { lines.push("ORG:" + vEsc(f.org)); }
          if (f.title) { lines.push("TITLE:" + vEsc(f.title)); }
          if (f.tel) { lines.push("TEL;TYPE=CELL:" + vEsc(f.tel)); }
          if (f.contactEmail) { lines.push("EMAIL:" + vEsc(f.contactEmail)); }
          if (f.website) { lines.push("URL:" + vEsc(f.website)); }
          if (f.address) { lines.push("ADR:;;" + vEsc(f.address) + ";;;;"); }
          lines.push("END:VCARD");
          return lines.join("\n");
        }
        case "email": {
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email || "")) { throw new Error("Enter a valid e-mail address."); }
          var q = [];
          if (f.subject) { q.push("subject=" + encodeURIComponent(f.subject)); }
          if (f.body) { q.push("body=" + encodeURIComponent(f.body)); }
          return "mailto:" + f.email + (q.length ? "?" + q.join("&") : "");
        }
        case "phone":
          if (!/^\+?[0-9 ()-]{3,20}$/.test(f.phone || "")) { throw new Error("Enter a phone number (digits, optional +country code)."); }
          return "tel:" + String(f.phone).replace(/[ ()-]/g, "");
        case "sms":
          if (!/^\+?[0-9 ()-]{3,20}$/.test(f.smsNumber || "")) { throw new Error("Enter the SMS phone number."); }
          return "SMSTO:" + String(f.smsNumber).replace(/[ ()-]/g, "") + ":" + (f.smsText || "");
        case "geo": {
          var lat = Number(f.lat), lng = Number(f.lng);
          if (f.lat === "" || f.lng === "" || isNaN(lat) || isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
            throw new Error("Enter latitude (-90..90) and longitude (-180..180).");
          }
          return "geo:" + lat + "," + lng;
        }
        case "json": {
          var src = String(f.json || "").trim();
          if (!src) { throw new Error("Enter JSON data."); }
          try { return JSON.stringify(JSON.parse(src)); } catch (e) { throw new Error("Invalid JSON: " + e.message); }
        }
        default:
          if (!String(f.text || "").length) { throw new Error("Enter some text."); }
          return String(f.text);
      }
    },

    /** Recognise any scanned payload. Returns { type, label, icon, fields:[{key,value}], url?, appQrId? } */
    detect: function (raw) {
      var s = String(raw || "");
      var out = { type: "text", fields: [] };
      var m;
      var app = s.match(/\/qr\/(QR-[A-Z0-9]{2,10}-[A-Z0-9]{3,20})(?:[?#/]|$)/i);
      if (app) { out.appQrId = app[1].toUpperCase(); }

      if (/^https?:\/\//i.test(s)) {
        out.type = "url";
        out.url = s;
        try {
          var u = new URL(s);
          out.fields.push({ key: "Website", value: u.hostname }, { key: "Full link", value: s });
        } catch (e) { out.fields.push({ key: "Link", value: s }); }
      } else if (/^WIFI:/i.test(s)) {
        out.type = "wifi";
        var get = function (k) { var r = s.match(new RegExp("[:;]" + k + ":((?:\\\\.|[^;])*)", "i")); return r ? unEsc(r[1]) : ""; };
        out.fields.push({ key: "Network (SSID)", value: get("S") }, { key: "Security", value: get("T") || "nopass" },
          { key: "Password", value: get("P") }, { key: "Hidden network", value: /H:true/i.test(s) ? "Yes" : "No" });
      } else if (/^BEGIN:VCARD/i.test(s)) {
        out.type = "contact";
        var field = function (k) { var r = s.match(new RegExp("^" + k + "(?:;[^:]*)?:(.*)$", "im")); return r ? unEsc(r[1]).replace(/\\n/g, " ") : ""; };
        [["Name", "FN"], ["Company", "ORG"], ["Title", "TITLE"], ["Phone", "TEL"], ["E-mail", "EMAIL"], ["Website", "URL"], ["Address", "ADR"]].forEach(function (p) {
          var v = field(p[1]);
          if (p[1] === "ADR") { v = v.replace(/;+/g, " ").trim(); }
          if (v) { out.fields.push({ key: p[0], value: v }); }
        });
      } else if (/^mailto:/i.test(s) || /^MATMSG:/i.test(s)) {
        out.type = "email";
        if (/^MATMSG:/i.test(s)) {
          m = s.match(/TO:([^;]*)/i); out.fields.push({ key: "To", value: m ? m[1] : "" });
          m = s.match(/SUB:([^;]*)/i); if (m) { out.fields.push({ key: "Subject", value: m[1] }); }
          m = s.match(/BODY:([^;]*)/i); if (m) { out.fields.push({ key: "Message", value: m[1] }); }
        } else {
          var parts = s.slice(7).split("?");
          out.fields.push({ key: "To", value: decodeURIComponent(parts[0]) });
          (parts[1] || "").split("&").forEach(function (kv) {
            var p = kv.split("=");
            if (p[0] && p[1] !== undefined) {
              var v = ""; try { v = decodeURIComponent(p[1].replace(/\+/g, " ")); } catch (e) { v = p[1]; }
              out.fields.push({ key: p[0].toLowerCase() === "body" ? "Message" : p[0].charAt(0).toUpperCase() + p[0].slice(1), value: v });
            }
          });
        }
      } else if (/^tel:/i.test(s)) {
        out.type = "phone";
        out.fields.push({ key: "Phone number", value: s.slice(4) });
      } else if ((m = s.match(/^SMSTO:([^:]*):?([\s\S]*)$/i))) {
        out.type = "sms";
        out.fields.push({ key: "Number", value: m[1] }, { key: "Message", value: m[2] });
      } else if ((m = s.match(/^geo:(-?[\d.]+),(-?[\d.]+)/i))) {
        out.type = "geo";
        out.fields.push({ key: "Latitude", value: m[1] }, { key: "Longitude", value: m[2] });
        out.url = "https://www.openstreetmap.org/?mlat=" + m[1] + "&mlon=" + m[2] + "#map=17/" + m[1] + "/" + m[2];
      } else if (/^\s*[{[]/.test(s)) {
        try {
          var obj = JSON.parse(s);
          out.type = "json";
          var keys = Array.isArray(obj) ? ["(array of " + obj.length + " items)"] : Object.keys(obj);
          keys.slice(0, 20).forEach(function (k) {
            var v = Array.isArray(obj) ? "" : obj[k];
            out.fields.push({ key: k, value: typeof v === "object" ? JSON.stringify(v) : String(v) });
          });
        } catch (e) { out.type = "text"; }
      }
      if (out.type === "text") {
        out.fields.push({ key: "Text", value: s.length > 500 ? s.slice(0, 500) + "…" : s });
      }
      var info = QrContent.typeInfo(out.type);
      out.label = out.appQrId ? "QR Equipment record" : info.text;
      out.icon = out.appQrId ? "sap-icon://qr-code" : info.icon;
      return out;
    }
  };

  return QrContent;
});
