sap.ui.define([
  "qr/app/offline/LocalDB",
  "qr/app/service/Api",
  "qr/app/util/QrUtil"
], function (LocalDB, Api, QrUtil) {
  "use strict";

  /**
   * Outbox processor (store-and-forward).
   * - Every write goes to the IndexedDB outbox FIRST, online or offline.
   * - Items are replayed FIFO; each carries a client-generated UUID, the backend is idempotent on it.
   * - Items are deleted only after the backend confirmed (Created or Duplicate).
   * - Network failure: stop and wait for connectivity. 5xx/408/429: exponential backoff.
   *   Other 4xx (e.g. QR deactivated meanwhile): marked "failed" for a user decision (retry / discard).
   */
  var MAX_BACKOFF_MS = 10 * 60 * 1000;
  var _running = null;
  var _listeners = [];
  var _timer = null;

  function emit(evt) {
    _listeners.forEach(function (fn) { try { fn(evt); } catch (e) { /* ignore */ } });
  }

  function backoff(attempts) {
    return Math.min(Math.pow(2, attempts) * 5000, MAX_BACKOFF_MS);
  }

  function processItem(item) {
    var p = item.payload || {};
    switch (item.type) {
      case "register":
        return Api.action("generateQR", { category: p.category, data: JSON.stringify(Object.assign({}, p.data, { reservedQrId: item.qrId })) });
      case "submission":
        return Api.action("submit", { payload: JSON.stringify(p) });
      case "document":
        return LocalDB.get("files", item.clientId).then(function (f) {
          if (!f || !f.blob) {
            var e = new Error("Local file is missing (browser storage was cleared)");
            e.status = 410;
            throw e;
          }
          return QrUtil.blobToBase64(f.blob).then(function (b64) {
            return Api.actionWithProgress("uploadDocument", {
              qrId: item.qrId,
              clientDocumentId: item.clientId,
              clientSubmissionId: p.clientSubmissionId || null,
              fileName: p.fileName,
              mimeType: p.mimeType,
              docType: p.docType,
              contentBase64: b64,
              source: p.source || "online"
            }, function (pct) { emit({ type: "progress", clientId: item.clientId, progress: pct }); });
          });
        });
      default:
        return Promise.reject(new Error("Unknown outbox item type " + item.type));
    }
  }

  function markDone(item, result) {
    var ops = [LocalDB.del("outbox", item.clientId)];
    if (item.type === "document") { ops.push(LocalDB.del("files", item.clientId)); }
    return Promise.all(ops).then(function () {
      emit({ type: "done", item: item, result: result });
    });
  }

  function syncScans(scans) {
    if (!scans.length) { return Promise.resolve(); }
    var events = scans.map(function (s) { return Object.assign({ id: s.clientId, qrId: s.qrId }, s.payload); });
    return Api.action("syncScans", { events: JSON.stringify(events) }).then(function (r) {
      var ok = {};
      ((r && r.results) || []).forEach(function (x) { ok[x.id] = x.result; });
      return Promise.all(scans.map(function (s) {
        // Rejected scans (unknown QR) are dropped too: they can never succeed
        return ok[s.clientId] ? LocalDB.del("outbox", s.clientId) : null;
      }));
    });
  }

  function run() {
    if (!navigator.onLine || !Api.hasCredentials()) { return Promise.resolve({ skipped: true }); }
    var stats = { synced: 0, failed: 0, conflicts: 0, waiting: 0 };
    var touched = {};
    return LocalDB.outbox().then(function (items) {
      var now = Date.now();
      var scans = items.filter(function (i) { return i.type === "scan"; });
      var work = items.filter(function (i) { return i.type !== "scan" && i.status !== "failed" && (!i.nextAttemptAt || i.nextAttemptAt <= now); });
      var blockedSubs = {};
      items.forEach(function (i) { if (i.type === "submission" && i.status === "failed") { blockedSubs[i.clientId] = true; } });
      var blockedQr = {};
      items.forEach(function (i) { if (i.type === "register" && i.status === "failed") { blockedQr[i.qrId] = true; } });

      var chain = Promise.resolve();
      var stop = false;
      work.forEach(function (item) {
        chain = chain.then(function () {
          if (stop) { return null; }
          if (item.type === "document" && item.payload && blockedSubs[item.payload.clientSubmissionId]) { stats.waiting++; return null; }
          if (item.type !== "register" && blockedQr[item.qrId]) { stats.waiting++; return null; }
          item.status = "syncing";
          emit({ type: "status", item: item });
          return LocalDB.put("outbox", item).then(function () {
            return processItem(item);
          }).then(function (result) {
            stats.synced++;
            touched[item.qrId] = true;
            if (result && result.conflict) { stats.conflicts++; }
            return markDone(item, result);
          }, function (err) {
            item.attempts = (item.attempts || 0) + 1;
            item.lastError = err.message;
            item.lastAttemptAt = new Date().toISOString();
            if (err.network) {
              item.status = "pending";
              stop = true;
            } else if (!err.status || err.status >= 500 || err.status === 408 || err.status === 429) {
              item.status = "pending";
              item.nextAttemptAt = Date.now() + backoff(item.attempts);
            } else if (err.status === 401 || err.status === 403) {
              item.status = "pending"; // credentials problem: keep data, user must sign in again
              stop = true;
              emit({ type: "auth", error: err });
            } else {
              item.status = "failed";
              stats.failed++;
              if (item.type === "submission") { blockedSubs[item.clientId] = true; }
              if (item.type === "register") { blockedQr[item.qrId] = true; }
            }
            return LocalDB.put("outbox", item).then(function () { emit({ type: "status", item: item }); });
          });
        });
      });
      return chain.then(function () {
        return stop ? null : syncScans(scans).catch(function () { /* retried next round */ });
      });
    }).then(function () {
      // refresh cached snapshots of records we just synced
      var ids = Object.keys(touched);
      return Promise.all(ids.map(function (id) {
        return Api.fn("snapshot", { qrId: id }).then(function (snap) {
          return LocalDB.put("records", { qrId: id, data: snap, cachedAt: new Date().toISOString() });
        }).catch(function () { /* keep old cache */ });
      }));
    }).then(function () {
      return LocalDB.setMeta("lastSyncAt", new Date().toISOString());
    }).then(function () {
      emit({ type: "finished", stats: stats });
      return stats;
    });
  }

  var SyncManager = {
    onChange: function (fn) { _listeners.push(fn); },

    /** Serialised: concurrent calls share the running promise */
    syncNow: function () {
      if (_running) { return _running; }
      _running = run().catch(function (e) {
        emit({ type: "error", error: e });
        return { error: e.message };
      }).then(function (r) { _running = null; return r; });
      return _running;
    },

    isRunning: function () { return !!_running; },

    pendingCount: function () {
      return LocalDB.outbox().then(function (items) {
        return {
          pending: items.filter(function (i) { return i.status !== "failed"; }).length,
          failed: items.filter(function (i) { return i.status === "failed"; }).length
        };
      });
    },

    retry: function (clientId) {
      return LocalDB.get("outbox", clientId).then(function (i) {
        if (!i) { return null; }
        i.status = "pending";
        i.nextAttemptAt = 0;
        return LocalDB.put("outbox", i);
      }).then(function () { return SyncManager.syncNow(); });
    },

    retryAll: function () {
      return LocalDB.outbox().then(function (items) {
        return Promise.all(items.map(function (i) { i.status = "pending"; i.nextAttemptAt = 0; return LocalDB.put("outbox", i); }));
      }).then(function () { return SyncManager.syncNow(); });
    },

    /** Explicit user decision only — the one place local pending data is removed without server confirmation */
    discard: function (clientId) {
      return Promise.all([LocalDB.del("outbox", clientId), LocalDB.del("files", clientId)]).then(function () {
        emit({ type: "discarded", clientId: clientId });
      });
    },

    start: function (intervalSec) {
      window.addEventListener("online", function () { Api.markReachable(true); SyncManager.syncNow(); });
      document.addEventListener("visibilitychange", function () { if (!document.hidden) { SyncManager.syncNow(); } });
      if (_timer) { clearInterval(_timer); }
      _timer = setInterval(function () {
        if (navigator.onLine) {
          Api.ping().then(function (up) { if (up) { SyncManager.syncNow(); } });
        }
      }, (intervalSec || 30) * 1000);
      return SyncManager.syncNow();
    }
  };

  return SyncManager;
});
