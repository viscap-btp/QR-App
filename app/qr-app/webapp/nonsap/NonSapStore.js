sap.ui.define([], function () {
  "use strict";

  /**
   * Non-SAP approach — QR code STORAGE in the browser (IndexedDB, a W3C web standard).
   * Own database "qr-nonsap", independent of the rest of the app; works fully offline.
   * Stores the content, its metadata and the PNG image as a Blob.
   *
   * Record: { id, content, type, label, qrVersion, sizeClass, ecc, source: "generated"|"scanned",
   *           png: Blob|null, createdAt }
   */
  var DB = "qr-nonsap";
  var STORE = "codes";
  var _db = null;

  function open() {
    if (_db) { return _db; }
    _db = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error("IndexedDB is not supported by this browser")); return; }
      var req = window.indexedDB.open(DB, 1);
      req.onupgradeneeded = function () {
        var s = req.result.createObjectStore(STORE, { keyPath: "id" });
        s.createIndex("createdAt", "createdAt");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return _db;
  }

  function run(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, mode);
        var result;
        var r = fn(tx.objectStore(STORE));
        if (r) { r.onsuccess = function () { result = r.result; }; }
        tx.oncomplete = function () { resolve(result); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error("Storage quota exceeded")); };
      });
    });
  }

  function uuid() {
    return window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
  }

  var NonSapStore = {
    /** Save a code; returns the new id */
    save: function (rec) {
      var item = Object.assign({ id: uuid(), createdAt: new Date().toISOString() }, rec);
      return run("readwrite", function (s) { return s.put(item); }).then(function () { return item.id; });
    },

    /** All codes, newest first */
    list: function () {
      return run("readonly", function (s) { return s.getAll(); }).then(function (rows) {
        return (rows || []).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
      });
    },

    get: function (id) { return run("readonly", function (s) { return s.get(id); }); },
    remove: function (id) { return run("readwrite", function (s) { return s.delete(id); }); },
    clear: function () { return run("readwrite", function (s) { return s.clear(); }); },
    count: function () { return run("readonly", function (s) { return s.count(); }); },

    /** Export as JSON (images as data URLs) — for backup or moving to another device */
    exportJson: function () {
      return NonSapStore.list().then(function (rows) {
        return Promise.all(rows.map(function (r) {
          if (!r.png) { return Object.assign({}, r, { png: null }); }
          return new Promise(function (resolve) {
            var fr = new FileReader();
            fr.onload = function () { resolve(Object.assign({}, r, { png: fr.result })); };
            fr.readAsDataURL(r.png);
          });
        }));
      }).then(function (rows) {
        return new Blob([JSON.stringify({ format: "qr-nonsap-export", version: 1, exportedAt: new Date().toISOString(), codes: rows }, null, 1)], { type: "application/json" });
      });
    },

    /** Import a file created by exportJson; returns number of imported codes */
    importJson: function (file) {
      return file.text().then(function (txt) {
        var data = JSON.parse(txt);
        if (!data || data.format !== "qr-nonsap-export" || !Array.isArray(data.codes)) { throw new Error("Not a QR export file"); }
        return Promise.all(data.codes.map(function (r) {
          var png = null;
          if (typeof r.png === "string" && r.png.indexOf("data:image/png;base64,") === 0) {
            var bin = atob(r.png.split(",")[1]);
            var arr = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) { arr[i] = bin.charCodeAt(i); }
            png = new Blob([arr], { type: "image/png" });
          }
          return NonSapStore.save({ content: String(r.content || ""), type: r.type, label: r.label, qrVersion: r.qrVersion, sizeClass: r.sizeClass,
            ecc: r.ecc, source: r.source || "imported", png: png, createdAt: r.createdAt || new Date().toISOString() });
        })).then(function (ids) { return ids.length; });
      });
    },

    estimate: function () {
      return navigator.storage && navigator.storage.estimate ? navigator.storage.estimate() : Promise.resolve({ usage: 0, quota: 0 });
    }
  };

  return NonSapStore;
});
