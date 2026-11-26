sap.ui.define([
  "qr/app/controller/BaseController",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageBox",
  "sap/m/Dialog",
  "sap/m/Button",
  "sap/m/Label",
  "sap/m/Input",
  "sap/m/Select",
  "sap/m/Switch",
  "sap/ui/core/Item",
  "sap/ui/layout/form/SimpleForm",
  "qr/app/service/Api",
  "qr/app/offline/LocalDB"
], function (BaseController, JSONModel, MessageBox, Dialog, Button, Label, Input, Select, Switch, Item, SimpleForm, Api, LocalDB) {
  "use strict";


  return BaseController.extend("qr.app.controller.Admin", {
    onInit: function () {
      this.setModel(new JSONModel({ categories: [], users: [], audit: [] }), "adm");
      this.getRouter().getRoute("admin").attachPatternMatched(this.load, this);
    },

    load: function () {
      var m = this.getModel("adm");
      var that = this;
      Promise.all([
        Api.read("Categories?$orderby=code", Api.adminBase()),
        Api.read("Users?$orderby=userId", Api.adminBase()),
        Api.read("AuditLog?$orderby=at desc&$top=200", Api.adminBase())
      ]).then(function (r) {
        m.setProperty("/categories", r[0]);
        m.setProperty("/users", r[1]);
        m.setProperty("/audit", r[2]);
      }, function (err) { that.handleError(err, "Administration"); });
    },

    onCategoryFlag: function (e) {
      var src = e.getSource();
      var ctx = src.getBindingContext("adm");
      var body = {};
      body[src.data("field")] = e.getParameter("state");
      var that = this;
      Api.write("PATCH", "Categories('" + encodeURIComponent(ctx.getProperty("code")) + "')", body, Api.adminBase()).then(function () {
        that.toast("Category updated");
      }, function (err) { that.handleError(err); that.load(); });
    },

    _form: function (title, fields, onSave) {
      var form = new SimpleForm({ editable: true, layout: "ResponsiveGridLayout", labelSpanM: 4 });
      fields.forEach(function (f) { form.addContent(new Label({ text: f.label, required: f.required })); form.addContent(f.control); });
      var dlg = new Dialog({
        title: title, contentWidth: "28rem", content: [form],
        beginButton: new Button({ text: "Save", type: "Emphasized", press: function () { onSave(dlg); } }),
        endButton: new Button({ text: "Cancel", press: function () { dlg.close(); } }),
        afterClose: function () { dlg.destroy(); }
      });
      this.getView().addDependent(dlg);
      dlg.open();
    },

    onAddCategory: function () {
      var that = this;
      var c = { code: new Input({ maxLength: 20 }), name: new Input({ maxLength: 100 }), prefix: new Input({ maxLength: 10, placeholder: "e.g. LAB" }), start: new Input({ type: "Number", value: "10001" }),
        type: new Select({ items: [new Item({ key: "Equipment", text: "Equipment" }), new Item({ key: "Product", text: "Product" })] }), pub: new Switch() };
      this._form("New QR category", [
        { label: "Code", control: c.code, required: true }, { label: "Name", control: c.name, required: true },
        { label: "QR prefix", control: c.prefix, required: true }, { label: "First number", control: c.start },
        { label: "Item type", control: c.type }, { label: "Public view without login", control: c.pub }
      ], function (dlg) {
        var prefix = c.prefix.getValue().trim().toUpperCase();
        if (!c.code.getValue().trim() || !c.name.getValue().trim() || !/^[A-Z0-9]{2,10}$/.test(prefix)) {
          MessageBox.warning("Code, name and a 2–10 character alphanumeric prefix are required.");
          return;
        }
        dlg.setBusy(true);
        Api.write("POST", "Categories", {
          code: c.code.getValue().trim().toUpperCase(), name: c.name.getValue().trim(), prefix: prefix, itemType: c.type.getSelectedKey(),
          nextSequence: Number(c.start.getValue()) || 10001, isPublic: c.pub.getState(), active: true
        }, Api.adminBase()).then(function () { dlg.close(); that.load(); }, function (err) { dlg.setBusy(false); that.handleError(err); });
      });
    },

    onAddUser: function () {
      var that = this;
      var u = { id: new Input(), name: new Input(), email: new Input({ type: "Email" }),
        role: new Select({ items: ["Viewer", "Technician", "Admin"].map(function (r) { return new Item({ key: r, text: r }); }) }) };
      this._form("New user", [{ label: "User ID", control: u.id, required: true }, { label: "Name", control: u.name }, { label: "E-mail", control: u.email }, { label: "Role", control: u.role }], function (dlg) {
        if (!u.id.getValue().trim()) { return; }
        dlg.setBusy(true);
        Api.write("POST", "Users", { userId: u.id.getValue().trim(), name: u.name.getValue(), email: u.email.getValue(), role: u.role.getSelectedKey(), active: true }, Api.adminBase())
          .then(function () { dlg.close(); that.load(); }, function (err) { dlg.setBusy(false); that.handleError(err); });
      });
    },

    onClearCache: function () {
      var that = this;
      LocalDB.count("outbox").then(function (n) {
        MessageBox.warning(n ? n + " item(s) are still waiting for synchronization and will be KEPT. Cached records, index and scan history will be removed." : "Remove all cached QR records, index and scan history from this device?", {
          actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL],
          onClose: function (a) {
            if (a !== MessageBox.Action.OK) { return; }
            Promise.all(["records", "index", "scanlog"].map(function (s) { return LocalDB.clear(s); })).then(function () { that.toast("Offline cache cleared"); });
          }
        });
      });
    }
  });
});
