sap.ui.define([], function () {
  "use strict";

  /**
   * Browser QR scanning for mobile cameras, laptop/USB webcams and uploaded images.
   *
   * Engines (all open source, vendored in lib/, no SAP dependency, work offline):
   *  1. zxing-wasm (zxing-cpp compiled to WebAssembly, MIT) — most robust, reads dense codes up to version 40;
   *     used for images and for the QR Studio camera
   *  2. Native BarcodeDetector (Chrome/Edge on Android, ChromeOS, macOS) — image fallback
   *  3. ZXing (@zxing/library, JavaScript port) — main Scan camera and last fallback everywhere
   * sap.ndc.BarcodeScanner is offered separately in the Scan view (it brings its own dialog);
   * see docs/ARCHITECTURE.md §10 for why it is not the primary engine.
   */
  var _reader = null;
  var _controls = null;
  var _stream = null;
  var _timer = null;
  var _wasm = null;

  /** zxing-wasm loads its engine from lib/zxing_reader.wasm (same origin, cached for offline use) */
  function wasm() {
    if (!window.ZXingWASM || !window.WebAssembly) { return Promise.reject(new Error("zxing-wasm not available")); }
    if (!_wasm) {
      var base = new URL(sap.ui.require.toUrl("qr/app/lib") + "/", document.baseURI).href;
      window.ZXingWASM.prepareZXingModule({
        overrides: { locateFile: function (path, prefix) { return /\.wasm$/.test(path) ? base + path : prefix + path; } }
      });
      _wasm = Promise.resolve(window.ZXingWASM);
    }
    return _wasm;
  }

  /** Read one QR code; returns { text, version } or rejects */
  function wasmRead(input) {
    return wasm().then(function (Z) {
      return Z.readBarcodes(input, { formats: ["QRCode"], tryHarder: true, maxNumberOfSymbols: 1 });
    }).then(function (results) {
      var r = (results || []).filter(function (x) { return x.isValid; })[0];
      if (!r) { throw new Error("none"); }
      var text = r.text;
      // decode raw bytes as UTF-8 when valid (codes without an ECI marker), else keep zxing's own guess
      if (r.bytes && r.bytes.length && window.TextDecoder) {
        try { text = new TextDecoder("utf-8", { fatal: true }).decode(r.bytes); } catch (e) { text = r.text; }
      }
      var v = parseInt(r.version, 10);
      return { text: text, version: isNaN(v) ? null : v };
    });
  }

  function zxing() {
    if (!window.ZXing || !window.ZXing.BrowserQRCodeReader) { throw new Error("Scanner library (lib/zxing.min.js) is not loaded"); }
    return window.ZXing;
  }

  function friendlyError(err) {
    var name = err && err.name;
    if (!window.isSecureContext) {
      return "Camera access needs HTTPS (or localhost). Open the app over https://, or use 'Upload QR image' / your phone's own camera app instead.";
    }
    if (name === "NotAllowedError" || name === "SecurityError") { return "Camera permission was denied. Allow camera access in the browser's site settings and try again."; }
    if (name === "NotFoundError" || name === "OverconstrainedError") { return "No camera was found on this device (or the selected camera is unavailable)."; }
    if (name === "NotReadableError" || name === "AbortError") { return "The camera is in use by another application. Close it and try again."; }
    return (err && err.message) || "The camera could not be started.";
  }

  var QRScanner = {
    friendlyError: friendlyError,

    isCameraSupported: function () {
      return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    },

    /** Lists cameras. Labels are only exposed after permission was granted once. */
    listCameras: function () {
      if (!QRScanner.isCameraSupported() || !navigator.mediaDevices.enumerateDevices) { return Promise.resolve([]); }
      return navigator.mediaDevices.enumerateDevices().then(function (d) {
        return d.filter(function (x) { return x.kind === "videoinput"; }).map(function (x, i) {
          return { deviceId: x.deviceId, label: x.label || ("Camera " + (i + 1)) };
        });
      });
    },

    /**
     * Start continuous scanning into a <video> element.
     * source: { deviceId } or { facingMode: "environment" | "user" }
     */
    start: function (video, source, onResult, onError, opts) {
      opts = opts || {};
      QRScanner.stop();
      if (!QRScanner.isCameraSupported()) {
        return Promise.reject(new Error(friendlyError({ name: "NotFoundError" })));
      }
      if (opts.engine === "wasm") {
        // falls back to the JavaScript engine if WebAssembly cannot start (old browser, strict CSP)
        return wasm().then(function () {
          return QRScanner._startWasm(video, source, onResult, opts);
        }).catch(function (e) {
          if (e && e.cameraError) { throw e; }
          return QRScanner.start(video, source, onResult, onError, Object.assign({}, opts, { engine: "js" }));
        });
      }
      var Z = zxing();
      _reader = new Z.BrowserQRCodeReader(300); // decode attempt every 300 ms
      var constraints = { video: source && source.deviceId ? { deviceId: { exact: source.deviceId } } : { facingMode: (source && source.facingMode) || "environment" } };
      // HD helps with dense (large-version) codes; standard keeps older phones fast
      constraints.video.width = { ideal: opts.hd ? 1920 : 1280 };
      constraints.video.height = { ideal: opts.hd ? 1080 : 720 };
      video.setAttribute("playsinline", "true"); // iOS: stay inline instead of fullscreen
      video.muted = true;
      _controls = _reader;
      return _reader.decodeFromConstraints(constraints, video, function (result, err) {
        if (result) { onResult(result.getText()); return; }
        if (err && !(err instanceof Z.NotFoundException) && !(err instanceof Z.ChecksumException) && !(err instanceof Z.FormatException) && onError) {
          onError(err);
        }
      }).catch(function (err) {
        QRScanner.stop();
        throw new Error(friendlyError(err));
      });
    },

    /** Camera loop for zxing-wasm: grab a frame every 200 ms and decode it at full resolution */
    _startWasm: function (video, source, onResult, opts) {
      var constraints = { audio: false, video: source && source.deviceId ? { deviceId: { exact: source.deviceId } } : { facingMode: (source && source.facingMode) || "environment" } };
      constraints.video.width = { ideal: opts.hd ? 1920 : 1280 };
      constraints.video.height = { ideal: opts.hd ? 1080 : 720 };
      video.setAttribute("playsinline", "true");
      video.muted = true;
      return navigator.mediaDevices.getUserMedia(constraints).then(function (stream) {
        _stream = stream;
        video.srcObject = stream;
        return video.play();
      }).then(function () {
        var canvas = document.createElement("canvas");
        var ctx = canvas.getContext("2d", { willReadFrequently: true });
        var busy = false;
        var mine = _stream;
        _timer = setInterval(function () {
          if (busy || _stream !== mine || !video.videoWidth) { return; }
          busy = true;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          wasmRead(ctx.getImageData(0, 0, canvas.width, canvas.height)).then(function (r) {
            if (_stream === mine) { onResult(r.text, r.version); }
          }, function () { /* no code in this frame */ }).then(function () { busy = false; });
        }, 200);
      }, function (err) {
        QRScanner.stop();
        var e = new Error(friendlyError(err));
        e.cameraError = true;
        throw e;
      });
    },

    stop: function () {
      try { if (_controls) { _controls.reset(); } } catch (e) { /* ignore */ }
      if (_timer) { clearInterval(_timer); }
      if (_stream) { _stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* ignore */ } }); }
      _reader = null;
      _controls = null;
      _stream = null;
      _timer = null;
    },

    /** Like decodeFile, but also returns the QR version when the engine reports it: { text, version } */
    decodeFileDetailed: function (file) {
      return wasmRead(file).catch(function () {
        return QRScanner._decodeFileFallback(file).then(function (text) { return { text: text, version: null }; });
      });
    },

    /** Decode a QR from an uploaded image file (PNG/JPG/GIF/WebP/BMP — whatever the browser can render) */
    decodeFile: function (file) {
      return QRScanner.decodeFileDetailed(file).then(function (r) { return r.text; });
    },

    _decodeFileFallback: function (file) {
      var url = URL.createObjectURL(file);
      var cleanup = function (x) { URL.revokeObjectURL(url); return x; };
      var viaNative = function () {
        if (!("BarcodeDetector" in window) || !window.createImageBitmap) { return Promise.reject(new Error("no native")); }
        return window.BarcodeDetector.getSupportedFormats().then(function (f) {
          if (f.indexOf("qr_code") < 0) { throw new Error("no native qr"); }
          return window.createImageBitmap(file).then(function (bmp) {
            return new window.BarcodeDetector({ formats: ["qr_code"] }).detect(bmp);
          }).then(function (codes) {
            if (!codes.length) { throw new Error("none"); }
            return codes[0].rawValue;
          });
        });
      };
      var viaZxing = function () {
        var Z = zxing();
        return new Z.BrowserQRCodeReader().decodeFromImageUrl(url).then(function (r) { return r.getText(); });
      };
      return viaNative().catch(viaZxing).then(cleanup, function (e) {
        cleanup();
        throw new Error("No QR code could be detected in this image. Use a sharper, well-lit image where the code fills a good part of the picture.");
      });
    }
  };

  return QRScanner;
});
