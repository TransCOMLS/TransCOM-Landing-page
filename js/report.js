/*
 * report.js — "Report a problem" form (owner 2026-11-30), loaded on demand by App.openReport().
 * Opened from the footer link and from the error pop-up (with the error's reference code filled in).
 * Sends: what happened, an e-mail to reply to (signed-in people: their account), an optional screenshot,
 * and — unless unticked — the page, browser and screen details plus the last reference codes on this device.
 * The page address is sent without its query, so links with tokens (payment, receipt) never leave the device.
 * Server: Code.gs reportProblem → "Reports" sheet + e-mail to the shop.
 */
(function () {
  "use strict";

  var App = window.App, t = App.t;
  var dlg = null, els = {};
  var MAX_SHOT = 5 * 1048576;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function field(labelKey, input, hintKey) {
    var f = el("div", "field");
    var id = "rp-" + Math.random().toString(36).slice(2, 8);
    input.id = id;
    var l = el("label", null, t(labelKey)); l.htmlFor = id;
    f.appendChild(l); f.appendChild(input);
    if (hintKey) f.appendChild(el("p", "hint", t(hintKey)));
    return f;
  }

  function signedIn() { return !!(App.account && App.account.isSignedIn && App.account.isSignedIn()); }
  function techInfo() {
    var p = App.account && App.account.profile ? App.account.profile() : null;
    var sc = document.querySelector('script[src*="js/app.js"]');
    var v = sc ? ((/\?v=([^&"]+)/.exec(sc.getAttribute("src")) || [])[1] || "") : "";
    var lines = [
      "page: " + (location.hash || "#home"),
      "path: " + location.pathname,                       // no query: payment / receipt links carry tokens
      "version: " + (v || "-"),
      "language: " + App.getLang(),
      "theme: " + (document.documentElement.getAttribute("data-theme") || "-"),
      "viewport: " + window.innerWidth + "×" + window.innerHeight + " @" + (window.devicePixelRatio || 1),
      "screen: " + (screen && screen.width ? screen.width + "×" + screen.height : "-"),
      "online: " + (navigator.onLine === false ? "no" : "yes"),
      "signed in: " + (p ? "yes (" + (p.role || "customer") + ")" : "no"),
      "browser: " + navigator.userAgent,
      "time: " + new Date().toString()
    ];
    var errs = App.recentErrors ? App.recentErrors() : [];
    if (errs.length) {
      lines.push("recent errors:");
      errs.slice(-5).forEach(function (e) { lines.push("  " + e.at + " " + (e.ref || "-") + " " + e.code + (e.action ? " [" + e.action + "]" : "") + " " + e.page + (e.message ? " — " + e.message : "")); });
    }
    return lines.join("\n");
  }

  function build() {
    dlg = el("dialog", "modal report-modal");
    dlg.id = "report-dialog";
    dlg.setAttribute("aria-labelledby", "report-title");
    var head = el("div", "modal-head");
    var h = el("h2", "h3", t("report.title")); h.id = "report-title";
    head.appendChild(h);
    var x = el("button", "modal-close");
    x.type = "button";
    x.setAttribute("aria-label", t("report.close"));
    x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    x.addEventListener("click", function () { App.closeDialog(dlg); });
    head.appendChild(x);
    dlg.appendChild(head);

    var form = el("form", "modal-body form report-form");
    form.id = "report-form";
    form.noValidate = true;
    form.appendChild(el("p", "note", t("report.lead")));
    els.ref = el("input"); els.ref.type = "text"; els.ref.readOnly = true; els.ref.className = "mono";
    els.refBox = field("report.ref", els.ref, "report.refHint");
    form.appendChild(els.refBox);
    els.text = el("textarea"); els.text.rows = 5; els.text.maxLength = 3000;
    els.text.setAttribute("placeholder", t("report.textPh"));
    var tf = field("report.text", els.text);
    els.textErr = el("p", "field-error"); els.textErr.hidden = true; tf.appendChild(els.textErr);
    form.appendChild(tf);
    els.email = el("input"); els.email.type = "email"; els.email.maxLength = 160; els.email.autocomplete = "email"; els.email.inputMode = "email";
    els.emailBox = field("report.email", els.email, "report.emailHint");
    els.emailErr = el("p", "field-error"); els.emailErr.hidden = true; els.emailBox.appendChild(els.emailErr);
    form.appendChild(els.emailBox);
    els.shot = el("input"); els.shot.type = "file"; els.shot.accept = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";
    form.appendChild(field("report.shot", els.shot, "report.shotHint"));
    // honeypot
    var hp = el("div", "hp-field"); hp.setAttribute("aria-hidden", "true");
    els.hp = el("input"); els.hp.type = "text"; els.hp.tabIndex = -1; els.hp.autocomplete = "off";
    hp.appendChild(els.hp); form.appendChild(hp);
    var tech = el("details", "report-tech");
    tech.appendChild(el("summary", null, t("report.techTitle")));
    var cl = el("label", "choice");
    els.include = el("input"); els.include.type = "checkbox"; els.include.checked = true;
    cl.appendChild(els.include); cl.appendChild(el("span", null, t("report.techInclude")));
    tech.appendChild(cl);
    els.techPre = el("pre", "dash-log report-tech-pre");
    tech.appendChild(els.techPre);
    form.appendChild(tech);
    form.appendChild(el("p", "hint", t("report.privacy")));
    els.status = el("div", "form-status"); els.status.hidden = true; els.status.setAttribute("role", "status");
    form.appendChild(els.status);
    form.addEventListener("submit", function (e) { e.preventDefault(); send(); });
    dlg.appendChild(form);
    els.form = form;

    var foot = el("div", "modal-foot");
    els.send = el("button", "btn btn-primary btn-block", t("report.send"));
    els.send.type = "submit";
    els.send.setAttribute("form", "report-form");
    foot.appendChild(els.send);
    dlg.appendChild(foot);
    els.foot = foot;

    App.softClose(dlg, function () { return !els.sending; });
    dlg.addEventListener("close", function () { document.documentElement.classList.remove("modal-open"); });
    document.body.appendChild(dlg);
  }

  function reset(o) {
    els.sending = false;
    els.form.hidden = false;
    els.foot.hidden = false;
    var done = dlg.querySelector(".report-done");
    if (done) done.remove();
    els.ref.value = o.ref || "";
    els.refBox.hidden = !o.ref;
    els.text.value = "";
    els.shot.value = "";
    els.hp.value = "";
    els.include.checked = true;
    els.emailBox.hidden = signedIn();
    els.email.value = "";
    els.textErr.hidden = true; els.emailErr.hidden = true;
    els.techPre.textContent = techInfo();
    App.showStatus(els.status, "", "");
    els.send.disabled = false;
  }

  function readShot(file) {
    return new Promise(function (resolve, reject) {
      if (!file) { resolve(null); return; }
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { reject({ code: "bad_file" }); return; }
      var r = new FileReader();
      r.onerror = function () { reject({ code: "bad_file" }); };
      r.onload = function () {
        var url = String(r.result);
        if (file.size <= MAX_SHOT) { resolve({ name: file.name, data: url.split(",")[1] || "" }); return; }
        // too big (e.g. a full-resolution phone screenshot): shrink to JPEG
        var img = new Image();
        img.onload = function () {
          var k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
          var c = document.createElement("canvas");
          c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          resolve({ name: file.name.replace(/\.[a-z0-9]+$/i, "") + ".jpg", data: c.toDataURL("image/jpeg", 0.85).split(",")[1] || "" });
        };
        img.onerror = function () { reject({ code: "bad_file" }); };
        img.src = url;
      };
      r.readAsDataURL(file);
    });
  }

  function send() {
    els.textErr.hidden = true; els.emailErr.hidden = true;
    var text = els.text.value.trim(), email = els.email.value.trim();
    var bad = false;
    if (text.length < 10) { els.textErr.textContent = t("report.err.text"); els.textErr.hidden = false; bad = true; }
    if (!signedIn() && email && !App.rules.email.test(email)) { els.emailErr.textContent = t("err.email"); els.emailErr.hidden = false; bad = true; }
    if (bad) { (els.textErr.hidden ? els.email : els.text).focus(); return; }
    els.sending = true;
    els.send.disabled = true;
    App.showStatus(els.status, "", t("report.sending"));
    readShot(els.shot.files && els.shot.files[0]).then(function (shot) {
      var payload = { report: { text: text, email: signedIn() ? "" : email, ref: els.ref.value, page: location.hash || "#home",
                                tech: els.include.checked ? techInfo() : "" }, hp: els.hp.value };
      if (shot) payload.shot = shot;
      if (signedIn()) payload.token = App.account.token();
      return App.api("reportProblem", payload);
    }).then(function (res) {
      els.sending = false;
      els.form.hidden = true;
      els.foot.hidden = true;
      var d = el("div", "modal-body report-done");
      d.appendChild(el("p", "report-done-title", t("report.doneTitle")));
      d.appendChild(el("p", null, t("report.doneText", { id: res.id })));
      var ok = el("button", "btn btn-primary btn-block", t("busy.ok"));
      ok.type = "button";
      ok.addEventListener("click", function () { App.closeDialog(dlg); });
      d.appendChild(ok);
      dlg.appendChild(d);
      ok.focus();
    }, function (err) {
      els.sending = false;
      els.send.disabled = false;
      var code = err && err.code || "server";
      var k = "report.err." + code, v = t(k);
      App.showStatus(els.status, "error", v !== k ? v : t(code === "network" ? "acct.err.network" : "acct.err.server"));
    });
  }

  function open(o) {
    if (!dlg) build();
    reset(o || {});
    App.openDialog(dlg);
    setTimeout(function () { els.text.focus(); }, 60);
  }

  App.report = { open: open };
})();
