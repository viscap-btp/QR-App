sap.ui.define([
  "qr/app/service/Api",
  "qr/app/offline/LocalDB",
  "qr/app/sync/SyncManager",
  "qr/app/util/QrUtil"
], function (Api, LocalDB, SyncManager, QrUtil) {
  "use strict";

  /**
   * Offline-first facade used by all controllers.
   * Reads: network first, IndexedDB fallback. Writes: always via the outbox (SyncManager).
   */
  function cacheSnapshot(snap) {
    if (!snap || !snap.qr) { return Promise.resolve(snap); }
    var q = snap.qr, item = snap.item || {};
    var idx = {
      qrId: q.qrId, status: q.status, label: q.label, version: q.version, category_code: q.category_code, itemType: q.itemType,
      equipment: q.itemType === "Equipment" ? { equipmentId: item.equipmentId, serialNumber: item.serialNumber, name: item.name } : null,
      product: q.itemType === "Product" ? { productId: item.productId, serialNumber: item.serialNumber, name: item.name } : null
    };
    return Promise.all([
      LocalDB.put("records", { qrId: q.qrId, data: snap, cachedAt: new Date().toISOString() }),
      LocalDB.put("index", idx)
    ]).then(function () { return snap; });
  }

  function logLocalScan(qrId, raw, method, offline, code) {
    return LocalDB.put("scanlog", {
      id: QrUtil.uuid(), qrId: qrId, raw: String(raw).slice(0, 300), method: method,
      offline: offline, code: code, at: new Date().toISOString()
    });
  }

  var QRDataService = {

    // ------------------------------------------------------------------ reads
    getSnapshot: function (qrId) {
      return Api.fn("snapshot", { qrId: qrId }).then(function (snap) {
        return cacheSnapshot(snap).then(function () { return { data: snap, fromCache: false }; });
      }, function (err) {
        if (!err.network) { throw err; }
        return LocalDB.get("records", qrId).then(function (rec) {
          if (rec) { return { data: rec.data, fromCache: true, cachedAt: rec.cachedAt }; }
          var e = new Error("QR " + qrId + " has never been downloaded to this device, so its full details are unavailable offline.");
          e.offlineMissing = true;
          throw e;
        });
      });
    },

    /** Pending local operations for one QR (shown on the detail page) */
    pendingFor: function (qrId) {
      return LocalDB.outbox().then(function (items) {
        return items.filter(function (i) { return i.qrId === qrId && i.type !== "scan"; });
      });
    },

    /** Resolve anything scanned/typed to a QR record. Works offline against the local index. */
    resolve: function (raw, method) {
      var parsed = QrUtil.parse(raw);
      if (parsed.kind === "invalid") {
        logLocalScan(null, raw, method, !Api.isOnline(), "INVALID");
        return Promise.resolve({ found: false, code: "INVALID", message: "This is not a valid QR code for this system." });
      }
      return Api.action("resolveQR", { raw: String(raw), method: method, device: QrUtil.deviceInfo(), offline: false }).then(function (r) {
        logLocalScan(r.qrId || null, raw, method, false, r.code);
        return r;
      }, function (err) {
        if (!err.network) { throw err; }
        var lookup = parsed.kind === "qrId"
          ? Promise.all([LocalDB.get("records", parsed.value), LocalDB.get("index", parsed.value)]).then(function (r) {
            return r[0] ? { qrId: r[0].qrId, status: r[0].data.qr.status } : r[1] ? { qrId: r[1].qrId, status: r[1].status } : null;
          })
          : LocalDB.findInIndex(parsed.value).then(function (r) { return r ? { qrId: r.qrId, status: r.status } : null; });
        return lookup.then(function (hit) {
          if (!hit) {
            logLocalScan(null, raw, method, true, "UNKNOWN_OFFLINE");
            return {
              found: false, code: "UNKNOWN_OFFLINE", offline: true,
              message: parsed.kind === "qrId"
                ? "You are offline and " + parsed.value + " is not available on this device. It will open once you are back online."
                : "You are offline and no locally cached QR matches \"" + parsed.value + "\"."
            };
          }
          var id = QrUtil.uuid();
          return Promise.all([
            LocalDB.put("outbox", { clientId: id, type: "scan", qrId: hit.qrId, status: "pending", createdAt: new Date().toISOString(), payload: { scannedAt: new Date().toISOString(), method: method, device: QrUtil.deviceInfo() } }),
            logLocalScan(hit.qrId, raw, method, true, hit.status === "Active" ? "OK" : String(hit.status).toUpperCase())
          ]).then(function () {
            return { found: true, offline: true, qrId: hit.qrId, status: hit.status, code: hit.status === "Active" ? "OK" : String(hit.status).toUpperCase(), canSubmit: hit.status === "Active" };
          });
        });
      });
    },

    search: function (term) {
      var t = String(term || "").trim().toUpperCase();
      return LocalDB.all("index").then(function (rows) {
        if (!t) { return rows; }
        return rows.filter(function (r) {
          var e = r.equipment || {}, p = r.product || {};
          return [r.qrId, r.label, e.equipmentId, e.serialNumber, e.name, p.productId, p.serialNumber, p.name]
            .some(function (x) { return x && String(x).toUpperCase().indexOf(t) >= 0; });
        });
      });
    },

    /** Downloads the light index of all QR codes (offline search) */
    refreshIndex: function () {
      return Api.fn("offlineIndex", {}).then(function (rows) {
        return LocalDB.clear("index").then(function () { return LocalDB.putMany("index", rows || []); }).then(function () {
          return LocalDB.setMeta("indexAt", new Date().toISOString());
        }).then(function () { return rows || []; });
      });
    },

    /** Downloads full snapshots so the detail page works offline */
    downloadForOffline: function (qrIds, onProgress) {
      var done = 0, failed = 0, i = 0;
      var next = function () {
        if (i >= qrIds.length) { return Promise.resolve(); }
        var id = qrIds[i++];
        return Api.fn("snapshot", { qrId: id }).then(cacheSnapshot).catch(function () { failed++; }).then(function () {
          done++;
          if (onProgress) { onProgress(done, qrIds.length); }
          return next();
        });
      };
      var workers = [];
      for (var w = 0; w < 4; w++) { workers.push(next()); }
      return Promise.all(workers).then(function () { return { done: done, failed: failed }; });
    },

    // ------------------------------------------------------------------ writes (outbox)
    /**
     * Queue a submission plus its files. Returns immediately; SyncManager pushes it when online.
     * files: [{file: Blob/File, docType}]
     */
    submit: function (qrId, sub, files, baseVersion) {
      var clientSubmissionId = QrUtil.uuid();
      var t0 = Date.now();
      var offline = !Api.isOnline();
      var payload = Object.assign({}, sub, {
        clientSubmissionId: clientSubmissionId,
        qrId: qrId,
        submittedAt: new Date().toISOString(),
        source: offline ? "offline" : "online",
        deviceId: QrUtil.deviceId(),
        baseVersion: baseVersion
      });
      var ops = [LocalDB.put("outbox", { clientId: clientSubmissionId, type: "submission", qrId: qrId, status: "pending", attempts: 0, createdAt: new Date(t0).toISOString(), payload: payload, title: (sub.submissionType || "General") + " submission" })];
      (files || []).forEach(function (f, i) {
        ops.push(QRDataService._queueFile(qrId, f.file, f.docType, clientSubmissionId, new Date(t0 + i + 1).toISOString(), offline));
      });
      return Promise.all(ops).then(function () {
        SyncManager.syncNow();
        return { clientSubmissionId: clientSubmissionId, queuedFiles: (files || []).length, offline: offline };
      });
    },

    uploadDocuments: function (qrId, files) {
      var t0 = Date.now(), offline = !Api.isOnline();
      return Promise.all(files.map(function (f, i) {
        return QRDataService._queueFile(qrId, f.file, f.docType, null, new Date(t0 + i).toISOString(), offline);
      })).then(function () { SyncManager.syncNow(); return { queued: files.length, offline: offline }; });
    },

    _queueFile: function (qrId, file, docType, clientSubmissionId, createdAt, offline) {
      var id = QrUtil.uuid();
      // Blob stored in IndexedDB -> survives reloads and browser restarts until uploaded
      return LocalDB.put("files", { clientId: id, blob: file, name: file.name, type: file.type }).then(function () {
        return LocalDB.put("outbox", {
          clientId: id, type: "document", qrId: qrId, status: "pending", attempts: 0, createdAt: createdAt,
          title: file.name, size: file.size,
          payload: { fileName: file.name, mimeType: file.type, size: file.size, docType: docType || "Other", clientSubmissionId: clientSubmissionId, source: offline ? "offline" : "online" }
        });
      });
    },

    /** Local blob of a not-yet-uploaded document (preview while offline) */
    localFile: function (clientId) { return LocalDB.get("files", clientId); },

    // ------------------------------------------------------------------ generation
    generate: function (category, data) {
      return Api.action("generateQR", { category: category, data: JSON.stringify(data) }).then(function (snap) {
        return cacheSnapshot(snap).then(function () { return { data: snap, offline: false }; });
      }, function (err) {
        if (!err.network) { throw err; }
        return QRDataService.generateOffline(category, data);
      });
    },

    /** Offline generation uses an identifier reserved earlier — never a temporary one — so printed labels stay valid */
    generateOffline: function (category, data) {
      return LocalDB.all("reserved").then(function (rows) {
        var r = rows.filter(function (x) { return x.category === category; }).sort(function (a, b) { return a.qrId < b.qrId ? -1 : 1; })[0];
        if (!r) {
          var e = new Error("You are offline and no QR identifiers are reserved for this category. Reserve identifiers while online (Generate QR > Reserve for offline).");
          e.noReserved = true;
          throw e;
        }
        var now = new Date().toISOString();
        var snap = {
          qr: { qrId: r.qrId, url: r.url, status: "Active", category_code: category, itemType: data.itemType || "Equipment", label: (data.name || "") + " - " + r.qrId.replace(/^QR-/, ""), version: 1, printVersion: 1, scanCount: 0, createdAt: now, customFields: data.customFields || {}, pendingSync: true },
          category: { code: category }, item: Object.assign({}, data, { equipmentId: data.equipmentId || r.qrId.replace(/^QR-/, "") }),
          scans: [], submissions: [], documents: [], inspections: [], maintenance: [],
          statusHistory: [{ action: "Generated", toStatus: "Active", changedAt: now, changedBy: "(offline, pending sync)" }],
          snapshotAt: now
        };
        return LocalDB.del("reserved", r.qrId).then(function () {
          return LocalDB.put("outbox", { clientId: QrUtil.uuid(), type: "register", qrId: r.qrId, status: "pending", attempts: 0, createdAt: now, title: "Register " + r.qrId, payload: { category: category, data: data } });
        }).then(function () { return cacheSnapshot(snap); }).then(function () { return { data: snap, offline: true }; });
      });
    },

    reserve: function (category, count) {
      return Api.action("reserveIds", { category: category, count: count }).then(function (rows) {
        var list = (rows || []).map(function (r) { return { qrId: r.qrId, url: r.url, category: category, reservedAt: new Date().toISOString() }; });
        return LocalDB.putMany("reserved", list).then(function () { return list; });
      });
    },

    reservedCount: function (category) {
      return LocalDB.all("reserved").then(function (rows) {
        return rows.filter(function (r) { return !category || r.category === category; }).length;
      });
    },

    cacheSnapshot: cacheSnapshot
  };

  return QRDataService;
});
