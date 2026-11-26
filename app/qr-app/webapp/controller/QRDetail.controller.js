sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/ui/core/Fragment",
  "sap/m/MessageBox",
  "sap/m/Dialog",
  "sap/m/Button",
  "sap/m/Label",
  "sap/m/Input",
  "sap/m/TextArea",
  "sap/m/DatePicker",
  "sap/m/Select",
  "sap/m/StepInput",
  "sap/ui/core/Item",
  "sap/ui/layout/form/SimpleForm",
  "qr/app/service/Api",
  "qr/app/service/QRDataService",
  "qr/app/sync/SyncManager",
  "qr/app/offline/LocalDB",
  "qr/app/qr/QRGenerator",
  "qr/app/qr/LabelPrinter",
  "qr/app/util/QrUtil"
], function (BaseController, JSONModel, Fragment, MessageBox, Dialog, Button, Label, Input, TextArea, DatePicker, Select, StepInput, Item, SimpleForm,
  Api, QRDataService, SyncManager, LocalDB, QRGenerator, LabelPrinter, QrUtil) {
  "use strict";

  var TRANSITIONS = {
    Generated: ["PendingRegistration", "Active", "Inactive", "Archived"],
    PendingRegistration: ["Active", "Inactive", "Archived"],
    Active: ["Inactive", "Expired", "Archived"],
    Inactive: ["Active", "Archived"],
    Expired: ["Active", "Archived"],
    Archived: []
  };
  var EDIT_FIELDS = ["name", "manufacturer", "model", "serialNumber", "description", "location", "department", "purchaseDate", "installationDate", "warrantyUntil", "warrantyInfo"];

  return BaseController.extend("qr.app.controller.QRDetail", {
    onInit: function () {
      this.setModel(new JSONModel(this._empty()), "d");
      this.setModel(new JSONModel({ type: "Inspection", values: {}, files: [], types: [], docTypes: [], docsOnly: false }), "sub");
      this._formCfg = new JSONModel();
      this._formCfgLoaded = this._formCfg.loadData(sap.ui.require.toUrl("qr/app/model/formConfig.json"));
      this.getRouter().getRoute("detail").attachPatternMatched(this._onMatched, this);

      var that = this;
      SyncManager.onChange(function (evt) {
        var id = that._qrId;
        if (!id) { return; }
        if (evt.type === "progress") {
          var docs = that.getModel("d").getProperty("/documentsAll") || [];
          docs.forEach(function (doc, i) { if (doc.clientId === evt.clientId) { that.getModel("d").setProperty("/documentsAll/" + i + "/progress", evt.progress); } });
          return;
        }
        if ((evt.type === "done" && evt.item && evt.item.qrId === id) || evt.type === "finished") {
          clearTimeout(that._reloadTimer);
          that._reloadTimer = setTimeout(function () { that._load(true); }, 400);
        }
        if (evt.type === "done" && evt.result && evt.result.conflict && evt.item.qrId === id) {
          that.toast("Synchronized — flagged as conflict because the record changed while you were offline");
        }
      });
    },

    _onMatched: function (e) {
      var args = e.getParameter("arguments");
      var query = args["?query"] || {};
      this._qrId = decodeURIComponent(args.qrId || "").toUpperCase();
      this.getModel("d").setData(this._empty());
      this.byId("opl") && this.byId("opl").setSelectedSection(null);
      var that = this;
      if (query.src === "url") {
        // opened from a printed QR via the phone's native camera: log it like an in-app scan
        QRDataService.resolve(this._qrId, "url").catch(function () { /* logged best effort */ }).then(function (r) {
          if (r && !r.found) {
            that.getModel("d").setData(Object.assign(that._empty(), { missing: r.message, missingOffline: r.code === "UNKNOWN_OFFLINE" }));
          }
        });
        this.getRouter().navTo("detail", { qrId: this._qrId }, true); // drop ?src so refresh does not re-log
        return;
      }
      this._load();
    },

    _empty: function () {
      return { loading: true, pending: [], submissionsAll: [], documentsAll: [], scans: [], inspections: [], maintenance: [], statusHistory: [], customList: [] };
    },

    onRefresh: function () { this._load(); },

    _load: function (silent) {
      var id = this._qrId;
      var m = this.getModel("d");
      var view = this.getView();
      var that = this;
      if (!silent) { view.setBusy(true); }
      Promise.all([QRDataService.getSnapshot(id), QRDataService.pendingFor(id)]).then(function (r) {
        view.setBusy(false);
        var res = r[0], pending = r[1], s = res.data;
        var pendSubs = pending.filter(function (p) { return p.type === "submission"; }).map(function (p) {
          var pl = p.payload;
          return { pending: true, syncStatus: p.status, submissionType: pl.submissionType, submittedBy: that.app().getProperty("/user"), submittedAt: pl.submittedAt, fields: pl.fields, remarks: pl.remarks, clientId: p.clientId };
        });
        var pendDocs = pending.filter(function (p) { return p.type === "document"; }).map(function (p) {
          return { pending: true, syncStatus: p.status, clientId: p.clientId, fileName: p.payload.fileName, mimeType: p.payload.mimeType, docType: p.payload.docType, size: p.payload.size };
        });
        var custom = s.qr.customFields || {};
        var canSubmit = s.qr.status === "Active" && that.app().getProperty("/isTechnician");
        m.setData(Object.assign({}, s, {
          fromCache: res.fromCache, cachedAt: res.cachedAt, pending: pending,
          canSubmit: canSubmit,
          png: QRGenerator.toPngDataUrl(s.qr.url || ("/qr/" + s.qr.qrId), { size: 300 }),
          customList: Object.keys(custom).map(function (k) { return { key: k, value: custom[k] }; }),
          submissionsAll: pendSubs.concat(s.submissions || []),
          documentsAll: pendDocs.concat(s.documents || [])
        }));
      }, function (err) {
        view.setBusy(false);
        if (err.offlineMissing || err.status === 404) {
          m.setData(Object.assign(that._empty(), { missing: err.message, missingOffline: !!err.offlineMissing }));
          return;
        }
        that.handleError(err, "Could not open " + id);
      });
    },

    onGoScan: function () { this.navTo("scan"); },

    // ------------------------------------------------------------ QR image actions
    _qr: function () { return this.getModel("d").getProperty("/qr"); },
    onPng: function () { var q = this._qr(); QrUtil.downloadBlob(QRGenerator.pngBlob(q.url, { size: 1024, caption: q.qrId }), q.qrId + ".png"); },
    onSvg: function () { var q = this._qr(); QrUtil.downloadBlob(QRGenerator.svgBlob(q.url, { caption: q.qrId }), q.qrId + ".svg"); },
    onPrint: function () {
      var q = this._qr();
      try { LabelPrinter.print([{ url: q.url, qrId: q.qrId, label: q.label }]); } catch (e) { this.handleError(e); }
    },
    onShare: function () {
      var q = this._qr();
      var that = this;
      if (navigator.share) {
        navigator.share({ title: q.qrId, url: q.url }).catch(function () { /* cancelled */ });
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(q.url).then(function () { that.toast("Secure link copied — recipients must sign in to see details"); });
      }
    },

    // ------------------------------------------------------------ submission dialog
    _openDialog: function (docsOnly) {
      var that = this;
      var sub = this.getModel("sub");
      return this._formCfgLoaded.then(function () {
        var cfg = that._formCfg.getData();
        sub.setData({ type: sub.getProperty("/type") || "Inspection", values: {}, files: [], types: docsOnly ? [] : cfg.types, docTypes: cfg.docTypes, docsOnly: docsOnly });
        if (!that._subDialog) {
          that._subDialog = Fragment.load({ id: that.getView().getId(), name: "qr.app.fragment.SubmissionDialog", controller: that }).then(function (d) {
            that.getView().addDependent(d);
            return d;
          });
        }
        return that._subDialog;
      }).then(function (d) {
        if (!docsOnly) { that._buildFields(); }
        d.open();
      });
    },

    onNewSubmission: function () { this._openDialog(false); },
    onUploadDocs: function () { this._openDialog(true); },
    onSubTypeChange: function () { this.getModel("sub").setProperty("/values", {}); this._buildFields(); },

    /** Renders the configured fields for the selected submission type (model/formConfig.json) */
    _buildFields: function () {
      var box = this.byId("subFields");
      var sub = this.getModel("sub");
      var type = sub.getProperty("/type");
      var defs = (this._formCfg.getProperty("/forms/" + type) || []);
      var values = sub.getProperty("/values") || {};
      var user = this.app().getProperty("/user");
      box.destroyItems();
      defs.forEach(function (f) {
        if (values[f.name] === undefined) {
          values[f.name] = f.default === "today" ? new Date().toISOString().slice(0, 10) : f.default === "user" ? user : "";
        }
        var path = "sub>/values/" + f.name;
        var ctl;
        switch (f.type) {
          case "date": ctl = new DatePicker({ value: "{" + path + "}", valueFormat: "yyyy-MM-dd", displayFormat: "medium" }); break;
          case "select":
            ctl = new Select({ selectedKey: "{" + path + "}", forceSelection: false, width: "100%" });
            ctl.addItem(new Item({ key: "", text: "" }));
            f.options.forEach(function (o) { ctl.addItem(new Item({ key: o, text: o })); });
            break;
          case "textarea": ctl = new TextArea({ value: "{" + path + "}", rows: 3, width: "100%", maxLength: 2000, growing: true }); break;
          case "number": ctl = new Input({ value: "{" + path + "}", type: "Number" }); break;
          default: ctl = new Input({ value: "{" + path + "}", maxLength: 500 });
        }
        ctl.data("field", f);
        box.addItem(new Label({ text: f.label, required: !!f.required, labelFor: ctl }).addStyleClass("sapUiTinyMarginTop"));
        box.addItem(ctl);
      });
      sub.setProperty("/values", values);
    },

    onFilesAdded: function (e) {
      var list = e.getParameter("files") || [];
      var sub = this.getModel("sub");
      var cfg = this.app().getProperty("/config") || {};
      var allowed = cfg.allowedExtensions || ["pdf", "doc", "docx", "xls", "xlsx", "jpg", "jpeg", "png"];
      var max = (cfg.maxFileSizeMB || 20) * 1024 * 1024;
      var files = sub.getProperty("/files").slice();
      var rejected = [];
      Array.prototype.forEach.call(list, function (file) {
        var ext = (file.name.split(".").pop() || "").toLowerCase();
        if (allowed.indexOf(ext) < 0) { rejected.push(file.name + " (type not allowed)"); return; }
        if (file.size > max) { rejected.push(file.name + " (larger than " + cfg.maxFileSizeMB + " MB)"); return; }
        if (!file.size) { rejected.push(file.name + " (empty)"); return; }
        files.push({ file: file, name: file.name, size: file.size, docType: /^image\//.test(file.type) ? "Image" : /\.pdf$/i.test(file.name) ? "Report" : "Other" });
      });
      sub.setProperty("/files", files);
      this.byId("subFiles").clear();
      if (rejected.length) { MessageBox.warning("Not added:\n" + rejected.join("\n")); }
    },

    onFileRemove: function (e) {
      var sub = this.getModel("sub");
      var idx = Number(e.getParameter("listItem").getBindingContext("sub").getPath().split("/").pop());
      var files = sub.getProperty("/files").slice();
      files.splice(idx, 1);
      sub.setProperty("/files", files);
    },

    onCancelSubmission: function () { this.byId("subDialog").close(); },

    onSubmitSubmission: function () {
      var sub = this.getModel("sub");
      var d = this.getModel("d");
      var that = this;
      var files = sub.getProperty("/files").map(function (f) { return { file: f.file, docType: f.docType }; });
      var qrId = d.getProperty("/qr/qrId");
      var dialog = this.byId("subDialog");

      if (sub.getProperty("/docsOnly")) {
        if (!files.length) { this.toast("Add at least one file"); return; }
        dialog.setBusy(true);
        QRDataService.uploadDocuments(qrId, files).then(function (r) {
          dialog.setBusy(false);
          dialog.close();
          that.toast(r.offline ? files.length + " file(s) saved on this device — will upload when online" : files.length + " file(s) queued for upload");
          that._load(true);
        }, function (err) { dialog.setBusy(false); that.handleError(err, "Upload failed"); });
        return;
      }

      var type = sub.getProperty("/type");
      var defs = this._formCfg.getProperty("/forms/" + type) || [];
      var values = sub.getProperty("/values");
      var missing = defs.filter(function (f) { return f.required && !String(values[f.name] || "").trim(); }).map(function (f) { return f.label; });
      if (missing.length) { MessageBox.warning("Please fill in: " + missing.join(", ")); return; }
      var payload = { submissionType: type, fields: [], inspection: {}, maintenance: {}, remarks: "" };
      defs.forEach(function (f) {
        var v = values[f.name];
        if (v === undefined || v === null || v === "") { return; }
        if (f.target === "remarks") { payload.remarks = String(v); }
        if (f.target === "inspection") { payload.inspection[f.name] = v; }
        if (f.target === "maintenance") { payload.maintenance[f.name] = v; }
        if (f.target === "maintenance" && f.name === "remarks") { payload.maintenance.remarks = v; }
        payload.fields.push({ name: f.name, label: f.label, value: String(v), dataType: f.type });
      });
      if (type === "Inspection") { payload.inspection.remarks = payload.remarks; }
      if (type === "Maintenance") { payload.maintenance.remarks = payload.remarks; }

      dialog.setBusy(true);
      QRDataService.submit(qrId, payload, files, d.getProperty("/qr/version")).then(function (r) {
        dialog.setBusy(false);
        dialog.close();
        that.toast(r.offline ? "Saved on this device — will synchronize when online" : "Submitted");
        that._load(true);
      }, function (err) { dialog.setBusy(false); that.handleError(err, "Submission failed"); });
    },

    // ------------------------------------------------------------ documents
    _docBlob: function (doc) {
      if (doc.pending) {
        return QRDataService.localFile(doc.clientId).then(function (f) {
          if (!f) { throw new Error("The local file is no longer available on this device."); }
          return f.blob;
        });
      }
      var cacheKey = "doc-" + doc.ID;
      return Api.downloadDocument(doc.ID).then(function (blob) {
        LocalDB.put("files", { clientId: cacheKey, blob: blob, name: doc.fileName, type: doc.mimeType }).catch(function () { /* quota */ });
        return blob;
      }, function (err) {
        if (!err.network) { throw err; }
        return LocalDB.get("files", cacheKey).then(function (f) {
          if (!f) { throw new Error("You are offline and this document was not opened on this device before."); }
          return f.blob;
        });
      });
    },

    onPreviewDoc: function (e) {
      var doc = e.getSource().getBindingContext("d").getObject();
      var that = this;
      this._docBlob(doc).then(function (blob) {
        var typed = blob.type ? blob : new Blob([blob], { type: doc.mimeType });
        if (/^image\/|pdf/.test(typed.type)) {
          var url = URL.createObjectURL(typed);
          var w = window.open(url, "_blank");
          if (!w) { QrUtil.downloadBlob(typed, doc.fileName); }
          setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        } else {
          QrUtil.downloadBlob(typed, doc.fileName); // Office files cannot be previewed in the browser
        }
      }).catch(function (err) { that.handleError(err, "Preview"); });
    },

    onDownloadDoc: function (e) {
      var doc = e.getSource().getBindingContext("d").getObject();
      var that = this;
      this._docBlob(doc).then(function (blob) { QrUtil.downloadBlob(blob, doc.fileName); }).catch(function (err) { that.handleError(err, "Download"); });
    },

    // ------------------------------------------------------------ lifecycle (Admin, online only)
    onManage: function (e) {
      if (!this.isOnline()) { MessageBox.information("Lifecycle changes need a connection so that all devices see the same state."); return; }
      var key = e.getParameter("item").getKey();
      if (key === "status") { this._statusDialog(); }
      if (key === "edit") { this._editDialog(); }
      if (key === "reassign") { this._reassignDialog(); }
      if (key === "regenerate") { this._regenerateDialog(); }
    },

    _dialog: function (title, content, onOk, okText) {
      var that = this;
      var dlg = new Dialog({
        title: title, contentWidth: "30rem", content: content,
        beginButton: new Button({ text: okText || "Save", type: "Emphasized", press: function () { onOk(dlg); } }),
        endButton: new Button({ text: "Cancel", press: function () { dlg.close(); } }),
        afterClose: function () { dlg.destroy(); }
      });
      this.getView().addDependent(dlg);
      dlg.addStyleClass("sapUiContentPadding");
      dlg.open();
      return dlg;
    },

    _run: function (dlg, promise, okMsg) {
      var that = this;
      dlg.setBusy(true);
      return promise.then(function () {
        dlg.close();
        that.toast(okMsg);
        that._load();
      }, function (err) {
        dlg.setBusy(false);
        if (err.status === 409) {
          MessageBox.warning(err.message, {
            title: "Conflict", actions: ["Reload", MessageBox.Action.CLOSE], emphasizedAction: "Reload",
            onClose: function (a) { if (a === "Reload") { dlg.close(); that._load(); } }
          });
          return;
        }
        that.handleError(err);
      });
    },

    _statusDialog: function () {
      var q = this._qr();
      var sel = new Select({ width: "100%" });
      (TRANSITIONS[q.status] || []).forEach(function (s) { sel.addItem(new Item({ key: s, text: s })); });
      var reason = new TextArea({ width: "100%", rows: 3, placeholder: "Reason (required, kept in the audit trail)" });
      var that = this;
      if (!sel.getItems().length) { MessageBox.information("Archived QR codes are final and cannot change status."); return; }
      this._dialog("Change status of " + q.qrId + " (" + q.status + ")", [new Label({ text: "New status" }), sel, new Label({ text: "Reason", required: true }), reason], function (dlg) {
        if (reason.getValue().trim().length < 3) { reason.setValueState("Error"); return; }
        that._run(dlg, Api.action("changeStatus", { qrId: q.qrId, status: sel.getSelectedKey(), reason: reason.getValue().trim() }), "Status changed");
      });
    },

    _editDialog: function () {
      var d = this.getModel("d");
      var item = Object.assign({}, d.getProperty("/item") || {});
      var model = new JSONModel({ item: item, custom: JSON.stringify(d.getProperty("/qr/customFields") || {}, null, 1) });
      var form = new SimpleForm({ editable: true, layout: "ResponsiveGridLayout", labelSpanM: 4 });
      EDIT_FIELDS.forEach(function (f) {
        if (d.getProperty("/qr/itemType") === "Product" && (f === "installationDate" || f === "warrantyUntil")) { return; }
        form.addContent(new Label({ text: f.replace(/([A-Z])/g, " $1").replace(/^./, function (c) { return c.toUpperCase(); }) }));
        form.addContent(/Date|warrantyUntil/.test(f)
          ? new DatePicker({ value: "{e>/item/" + f + "}", valueFormat: "yyyy-MM-dd", displayFormat: "medium" })
          : new Input({ value: "{e>/item/" + f + "}" }));
      });
      form.addContent(new Label({ text: "Custom fields (JSON)" }));
      form.addContent(new TextArea({ value: "{e>/custom}", rows: 4, width: "100%" }));
      form.setModel(model, "e");
      var that = this;
      var base = d.getProperty("/qr/version");
      this._dialog("Edit " + d.getProperty("/qr/qrId") + " (version " + base + ")", [form], function (dlg) {
        var data = {};
        EDIT_FIELDS.forEach(function (f) { if (item[f] !== undefined && item[f] !== null) { data[f] = item[f]; } });
        try { data.customFields = JSON.parse(model.getProperty("/custom") || "{}"); } catch (e) { MessageBox.error("Custom fields must be valid JSON"); return; }
        that._run(dlg, Api.action("updateMaster", { qrId: d.getProperty("/qr/qrId"), baseVersion: base, data: JSON.stringify(data) }), "Saved");
      });
    },

    _reassignDialog: function () {
      var q = this._qr();
      var isProduct = q.itemType === "Product";
      var target = new Input({ placeholder: isProduct ? "Product ID" : "Equipment ID (must exist)" });
      var reason = new TextArea({ width: "100%", rows: 3, placeholder: "Reason (required)" });
      var that = this;
      this._dialog("Reassign " + q.qrId, [
        new Label({ text: "The QR identity stays the same; it will point to another " + (isProduct ? "product" : "equipment") + ". Previous history stays attached to the QR." }),
        new Label({ text: isProduct ? "Product ID" : "Equipment ID", required: true }), target, new Label({ text: "Reason", required: true }), reason
      ], function (dlg) {
        if (!target.getValue().trim() || reason.getValue().trim().length < 3) { return; }
        var p = { qrId: q.qrId, reason: reason.getValue().trim() };
        p[isProduct ? "productId" : "equipmentId"] = target.getValue().trim();
        that._run(dlg, Api.action("reassign", p), "Reassigned");
      }, "Reassign");
    },

    _regenerateDialog: function () {
      var q = this._qr();
      var reason = new TextArea({ width: "100%", rows: 3, placeholder: "e.g. label damaged" });
      var that = this;
      this._dialog("Regenerate " + q.qrId, [
        new Label({ text: "Creates a new print version of the SAME identity. Old and new labels resolve to the same record.", wrapping: true }),
        new Label({ text: "Reason", required: true }), reason
      ], function (dlg) {
        if (reason.getValue().trim().length < 3) { reason.setValueState("Error"); return; }
        that._run(dlg, Api.action("regenerate", { qrId: q.qrId, reason: reason.getValue().trim() }), "New print version created");
      }, "Regenerate");
    }
  });
});
