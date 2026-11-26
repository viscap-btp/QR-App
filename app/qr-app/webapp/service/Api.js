sap.ui.define([], function () {
  "use strict";

  /**
   * Thin HTTP layer over the CAP OData V4 services.
   * Every failure is classified as either
   *   err.network = true  -> device is offline / server unreachable (caller falls back to IndexedDB)
   *   err.status  = 4xx/5xx -> server answered (business error, auth error ...)
   */
  // All backend URLs are relative to the app root, so the same build works
  //  - locally (CAP serves the app at /qr-app/webapp/ and strips that prefix for API calls)
  //  - in the HTML5 Application Repository behind the standalone approuter (/qrapp/odata/... -> srv-api)
  //  - in SAP Build Work Zone / the managed approuter (/<guid>.qrmedical.qrapp/odata/... -> srv-api)
  var ROOT = "/";
  var QR_BASE = "/odata/v4/qr/";
  var _csrf = null;
  var AUTH_KEY = "qr.auth";
  var _listeners = [];
  var _reachable = true;
  var _authMode = "basic"; // "basic" for local mocked auth, "sso" behind SAP Approuter/XSUAA

  function setReachable(b) {
    if (b === _reachable) { return; }
    _reachable = b;
    _listeners.forEach(function (fn) { try { fn(Api.isOnline()); } catch (e) { /* ignore */ } });
  }

  function headers(extra) {
    var h = Object.assign({ "Accept": "application/json", "X-Requested-With": "XMLHttpRequest" }, extra || {});
    var cred = _authMode === "basic" && window.localStorage.getItem(AUTH_KEY);
    if (cred) { h.Authorization = "Basic " + cred; }
    return h;
  }

  function literal(v) {
    if (v === null || v === undefined) { return "null"; }
    if (typeof v === "number" || typeof v === "boolean") { return String(v); }
    return "'" + encodeURIComponent(String(v).replace(/'/g, "''")) + "'";
  }

  function toError(res, body) {
    var msg = (body && body.error && body.error.message) || res.statusText || ("HTTP " + res.status);
    var e = new Error(msg);
    e.status = res.status;
    return e;
  }

  /** Approuter CSRF protection: fetch a token once, resend on "x-csrf-token: required" */
  function csrfToken(force) {
    if (_csrf && !force) { return Promise.resolve(_csrf); }
    if (_authMode !== "sso") { return Promise.resolve(null); }
    return fetch(QR_BASE, { method: "HEAD", credentials: "include", headers: headers({ "X-CSRF-Token": "Fetch" }) })
      .then(function (r) { _csrf = r.headers.get("x-csrf-token"); return _csrf; }, function () { return null; });
  }

  function request(method, url, body, opts) {
    opts = opts || {};
    if (method !== "GET" && method !== "HEAD" && _authMode === "sso" && !opts.csrfDone) {
      return csrfToken(opts.csrfRetry).then(function (t) {
        var o = Object.assign({}, opts, { csrfDone: true, csrf: t });
        return request(method, url, body, o).catch(function (e) {
          if (e.status === 403 && e.csrfRequired && !opts.csrfRetry) {
            return request(method, url, body, Object.assign({}, opts, { csrfRetry: true }));
          }
          throw e;
        });
      });
    }
    if (!navigator.onLine) {
      setReachable(false);
      var off = new Error("You are offline");
      off.network = true;
      return Promise.reject(off);
    }
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, opts.timeout || 20000) : null;
    return fetch(url, {
      method: method,
      credentials: "include",
      headers: headers(Object.assign(body !== undefined ? { "Content-Type": "application/json" } : {}, opts.csrf ? { "X-CSRF-Token": opts.csrf } : {})),
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      setReachable(true);
      if (opts.raw) {
        if (!res.ok) { throw toError(res, null); }
        return res;
      }
      return res.text().then(function (t) {
        var json = null;
        try { json = t ? JSON.parse(t) : null; } catch (e) { /* non-json */ }
        if (!res.ok) {
          var err = toError(res, json);
          err.csrfRequired = res.status === 403 && /required/i.test(res.headers.get("x-csrf-token") || "");
          throw err;
        }
        return json;
      });
    }, function (err) {
      clearTimeout(timer);
      setReachable(false);
      var e = new Error(err && err.name === "AbortError" ? "Server did not respond in time" : "Server not reachable");
      e.network = true;
      throw e;
    });
  }

  function unwrap(json) {
    var v = json && json.value;
    if (typeof v === "string") {
      try { return JSON.parse(v); } catch (e) { return v; }
    }
    return v;
  }

  var Api = {
    /** authMode "auto": Basic (mocked users) on localhost, SSO session (Approuter + XSUAA) everywhere else */
    init: function (cfg) {
      try {
        ROOT = new URL(sap.ui.require.toUrl("qr/app") + "/", document.baseURI).pathname;
      } catch (e) { ROOT = "/"; }
      QR_BASE = ROOT + "odata/v4/qr/";
      var mode = (cfg && cfg.authMode) || "auto";
      if (mode === "auto") { mode = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname) ? "basic" : "sso"; }
      _authMode = mode;
    },
    authMode: function () { return _authMode; },
    /** App root path ("/qr-app/webapp/" locally, "/qrapp/" behind the approuter) */
    root: function () { return ROOT; },
    adminBase: function () { return ROOT + "odata/v4/admin/"; },
    isOnline: function () { return navigator.onLine && _reachable; },
    onConnectivity: function (fn) { _listeners.push(fn); },
    markReachable: setReachable,

    hasCredentials: function () { return _authMode !== "basic" || !!window.localStorage.getItem(AUTH_KEY); },
    setCredentials: function (user, pass) { window.localStorage.setItem(AUTH_KEY, btoa(user + ":" + pass)); },
    clearCredentials: function () { window.localStorage.removeItem(AUTH_KEY); },
    currentUserName: function () {
      var c = window.localStorage.getItem(AUTH_KEY);
      try { return c ? atob(c).split(":")[0] : ""; } catch (e) { return ""; }
    },

    /** POST an unbound action of QRService; returns parsed JSON payload */
    action: function (name, params, opts) {
      return request("POST", QR_BASE + name, params || {}, opts).then(unwrap);
    },
    /** GET an unbound function of QRService */
    fn: function (name, params, base) {
      var args = Object.keys(params || {}).map(function (k) { return k + "=" + literal(params[k]); }).join(",");
      return request("GET", (base || QR_BASE) + name + "(" + args + ")").then(unwrap);
    },
    /** Plain OData read, e.g. Api.read("Submissions?$top=50") */
    read: function (path, base) {
      return request("GET", (base || QR_BASE) + path).then(function (j) { return j && j.value !== undefined ? j.value : j; });
    },
    write: function (method, path, body, base) {
      return request(method, (base || QR_BASE) + path, body);
    },
    /** Download a document's binary content */
    downloadDocument: function (id) {
      return request("GET", QR_BASE + "Documents(" + encodeURIComponent(id) + ")/content", undefined, { raw: true, timeout: 120000 })
        .then(function (res) { return res.blob(); });
    },

    /** Action call with upload progress (XHR) — used for documents */
    actionWithProgress: function (name, params, onProgress, _retry) {
      if (!navigator.onLine) {
        var off = new Error("You are offline");
        off.network = true;
        return Promise.reject(off);
      }
      return csrfToken(_retry).then(function (token) {
        return new Promise(function (resolve, reject) {
          var xhr = new XMLHttpRequest();
          xhr.open("POST", QR_BASE + name);
          xhr.withCredentials = true;
          var h = headers(Object.assign({ "Content-Type": "application/json" }, token ? { "X-CSRF-Token": token } : {}));
          Object.keys(h).forEach(function (k) { xhr.setRequestHeader(k, h[k]); });
          xhr.timeout = 300000;
          if (xhr.upload && onProgress) {
            xhr.upload.onprogress = function (ev) { if (ev.lengthComputable) { onProgress(Math.round((ev.loaded / ev.total) * 100)); } };
          }
          xhr.onload = function () {
            setReachable(true);
            var json = null;
            try { json = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch (e) { /* ignore */ }
            if (xhr.status >= 200 && xhr.status < 300) { resolve(unwrap(json)); return; }
            var e = new Error((json && json.error && json.error.message) || ("HTTP " + xhr.status));
            e.status = xhr.status;
            e.csrfRequired = xhr.status === 403 && /required/i.test(xhr.getResponseHeader("x-csrf-token") || "");
            reject(e);
          };
          var netErr = function () {
            setReachable(false);
            var e = new Error("Upload interrupted — server not reachable");
            e.network = true;
            reject(e);
          };
          xhr.onerror = netErr;
          xhr.ontimeout = netErr;
          xhr.send(JSON.stringify(params));
        });
      }).catch(function (e) {
        if (e.csrfRequired && !_retry) { return Api.actionWithProgress(name, params, onProgress, true); }
        throw e;
      });
    },

    ping: function () {
      return request("GET", ROOT + "health", undefined, { timeout: 5000 }).then(function () { return true; }, function () { return false; });
    }
  };

  return Api;
});
