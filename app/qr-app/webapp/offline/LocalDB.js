sap.ui.define([], function () {
  "use strict";

  /**
   * IndexedDB wrapper for offline QR operations.
   *
   * Stores
   *  records  : full QR snapshots (detail page works offline)            key qrId
   *  index    : light QR index (offline search by qrId/equipment/serial)  key qrId
   *  outbox   : pending operations (submission/document/scan/register)    key clientId
   *  files    : document blobs waiting for upload                        key clientId
   *  scanlog  : local scan history (shown on the device)                  key id
   *  reserved : QR identifiers reserved for offline generation            key qrId
   *  meta     : misc key/value (last full sync, device id ...)            key key
   *
   * Pending data is only deleted after the backend confirmed it (see SyncManager).
   */
  var DB_NAME = "qr-offline";
  var DB_VERSION = 1;
  var _dbPromise = null;

  function open() {
    if (_dbPromise) { return _dbPromise; }
    _dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error("IndexedDB is not supported by this browser")); return; }
      var req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("records")) { db.createObjectStore("records", { keyPath: "qrId" }); }
        if (!db.objectStoreNames.contains("index")) { db.createObjectStore("index", { keyPath: "qrId" }); }
        if (!db.objectStoreNames.contains("outbox")) {
          var ob = db.createObjectStore("outbox", { keyPath: "clientId" });
          ob.createIndex("createdAt", "createdAt");
          ob.createIndex("qrId", "qrId");
        }
        if (!db.objectStoreNames.contains("files")) { db.createObjectStore("files", { keyPath: "clientId" }); }
        if (!db.objectStoreNames.contains("scanlog")) { db.createObjectStore("scanlog", { keyPath: "id" }); }
        if (!db.objectStoreNames.contains("reserved")) { db.createObjectStore("reserved", { keyPath: "qrId" }); }
        if (!db.objectStoreNames.contains("meta")) { db.createObjectStore("meta", { keyPath: "key" }); }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error("IndexedDB upgrade blocked by another open tab")); };
    });
    return _dbPromise;
  }

  function tx(store, mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode);
        var s = t.objectStore(store);
        var result;
        Promise.resolve(fn(s)).then(function (r) { result = r; });
        t.oncomplete = function () { resolve(result); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error("Transaction aborted (storage quota?)")); };
      });
    });
  }

  function reqP(r) {
    return new Promise(function (resolve, reject) {
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }

  var LocalDB = {
    open: open,
    put: function (store, value) { return tx(store, "readwrite", function (s) { return reqP(s.put(value)); }); },
    get: function (store, key) { return tx(store, "readonly", function (s) { return reqP(s.get(key)); }); },
    del: function (store, key) { return tx(store, "readwrite", function (s) { return reqP(s.delete(key)); }); },
    all: function (store) { return tx(store, "readonly", function (s) { return reqP(s.getAll()); }); },
    count: function (store) { return tx(store, "readonly", function (s) { return reqP(s.count()); }); },
    clear: function (store) { return tx(store, "readwrite", function (s) { return reqP(s.clear()); }); },
    putMany: function (store, values) {
      return tx(store, "readwrite", function (s) { values.forEach(function (v) { s.put(v); }); });
    },
    /** Outbox entries ordered by creation time (FIFO keeps submissions before their documents) */
    outbox: function () {
      return LocalDB.all("outbox").then(function (rows) {
        return rows.sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0; });
      });
    },
    getMeta: function (key, dflt) {
      return LocalDB.get("meta", key).then(function (r) { return r ? r.value : dflt; });
    },
    setMeta: function (key, value) { return LocalDB.put("meta", { key: key, value: value }); },

    /** Offline lookup by qrId, equipmentId, productId or serial number */
    findInIndex: function (value) {
      var v = String(value || "").trim().toUpperCase();
      return LocalDB.all("index").then(function (rows) {
        return rows.find(function (r) {
          var e = r.equipment || {}, p = r.product || {};
          return [r.qrId, e.equipmentId, e.serialNumber, p.productId, p.serialNumber]
            .some(function (x) { return x && String(x).toUpperCase() === v; });
        }) || null;
      });
    },
    estimate: function () {
      if (navigator.storage && navigator.storage.estimate) { return navigator.storage.estimate(); }
      return Promise.resolve({ usage: 0, quota: 0 });
    },
    persist: function () {
      if (navigator.storage && navigator.storage.persist) { return navigator.storage.persist(); }
      return Promise.resolve(false);
    }
  };

  return LocalDB;
});
