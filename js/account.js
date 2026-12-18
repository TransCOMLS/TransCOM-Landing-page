/*
 * account.js — customer accounts: sign in with a 6-digit code sent by email,
 * job history, profile (fills in the job form), sign out, delete account.
 * Backend: apps-script/Code.gs (doPost actions). Needs APP_CONFIG.appsScriptUrl.
 *
 * Exposes App.api(action, payload) for Phase 3/4, and App.account
 * ({ token, profile, isSignedIn }).
 */
(function () {
  "use strict";

  var App = window.App;
  var CFG = App.config;
  var t = App.t;
  var TOKEN_KEY = "tr_session";
  var MODE_KEY = "tr_login";     // "password" = this device last signed in with a password
  var CACHE_KEY = "tr_account";  // last profile + job list, shown at once while the fresh copy loads

  var state = {
    token: null,        // kept in localStorage (key tr_session) when the browser allows it
    profile: null,
    jobs: [],
    pendingEmail: "",
    resendAt: 0,
    isNew: false,
    fresh: false,       // signed in with an emailed code a few minutes ago (new password without the old one)
    mode: "code",       // sign-in form: "code" (emailed code) or "password"
    bkPending: "",      // backup email waiting for its confirmation code
    purpose: "login",   // emailed code for "login" or "reset" (forgot password)
    resetToken: ""      // forgot password: permission to set a new one (no session until then)
  };

  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function show(el, on) { if (el) el.hidden = !on; }

  /* ---------- API ---------- */
  function apiError(code) { var e = new Error(code); e.code = code; return e; }

  function api(action, payload) {
    if (!CFG.appsScriptUrl) return Promise.reject(apiError("not_configured"));
    var body = { action: action, lang: App.getLang() };
    for (var k in payload) body[k] = payload[k];
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 30000);
    // text/plain avoids a CORS preflight, which Apps Script does not answer
    return fetch(CFG.appsScriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body),
      redirect: "follow",
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        clearTimeout(timer);
        if (!res || !res.ok) {
          var e = apiError((res && res.error) || "server");
          if (res && res.ref) e.ref = res.ref;          // unexpected server error: reference code from ErrorLog
          if (App.noteError) App.noteError(e, action);
          throw e;
        }
        return res;
      }, function () {
        clearTimeout(timer);
        var e = apiError("network");
        if (App.noteError) App.noteError(e, action);    // gets a C-… code kept on this device for a report
        throw e;
      });
  }

  function errorText(err) {
    var code = (err && err.code) || "server";
    if (code === "not_configured") return t("acct.offline");
    if (code === "invalid_email") return t("err.email");
    if (code === "invalid_line") return t("err.line");
    if (code === "invalid_phone") return t("err.phone");
    var key = "acct.err." + code;
    var txt = t(key);
    return (txt === key ? t("acct.err.server") : txt) + (App.refNote ? App.refNote(err) : "");
  }

  /* ---------- session ---------- */
  function saveToken(tok) {
    state.token = tok;
    if (tok) App.storage.set(TOKEN_KEY, tok);
    else { App.storage.remove(TOKEN_KEY); App.storage.remove(CACHE_KEY); }
  }

  // Keep the last account data for this sign-in only (tagged with the end of the token)
  function cacheAccount() {
    if (!state.token || !state.profile) return;
    App.storage.set(CACHE_KEY, JSON.stringify({ tag: state.token.slice(-8), profile: state.profile, jobs: state.jobs }));
  }
  function cachedAccount() {
    try {
      var c = JSON.parse(App.storage.get(CACHE_KEY) || "null");
      return c && state.token && c.tag === state.token.slice(-8) && c.profile ? c : null;
    } catch (e) { return null; }
  }

  function signedOut(message) {
    saveToken(null);
    state.profile = null;
    state.jobs = [];
    state.fresh = false;
    state.bkPending = "";
    ["name", "line", "phone", "nameSpelling", "langPair"].forEach(function (k) { var el = document.getElementById("p-" + k); if (el) { el.removeAttribute("data-dirty"); el.value = ""; } });
    render();
    if (message) App.showStatus($("#acct-signin-status"), "", message);
  }

  function handleAuthError(err, statusEl) {
    if (err.code === "session_expired") { signedOut(t("acct.err.session_expired")); return; }
    App.showStatus(statusEl, "error", errorText(err));
  }

  /* ---------- busy buttons ---------- */
  function busy(btn, on) {
    if (!btn) return;
    if (on) {
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      btn.setAttribute("data-label", btn.getAttribute("data-i18n") || "");
      btn.textContent = t("acct.working");
    } else {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      var key = btn.getAttribute("data-label");
      if (key) btn.textContent = t(key);
    }
  }

  /* ---------- rendering ---------- */
  function firstName() {
    var n = state.profile && state.profile.name ? state.profile.name.trim() : "";
    return n ? n.split(/\s+/)[0] : "";
  }

  function render() {
    var configured = !!CFG.appsScriptUrl;
    var signedIn = !!(state.token && state.profile);
    var loading = !!(state.token && !state.profile);

    show($("#acct-offline"), !configured);
    show($("#acct-loading"), configured && loading);
    show($("#acct-signin"), configured && !state.token);
    show($("#acct-home"), configured && signedIn);

    // Header button and menu label
    $all("[data-account-label]").forEach(function (el) {
      el.textContent = signedIn ? (firstName() || t("nav.account")) : (state.token ? t("nav.account") : t("acct.signIn"));
    });
    $all(".account-btn").forEach(function (b) { b.classList.toggle("is-signed-in", signedIn); });
    renderAvatar(signedIn);

    if (signedIn) {
      var name = firstName();
      $("#acct-hello").textContent = name ? t("acct.hello", { name: name }) : t("acct.helloNoName");
      show($("#acct-welcome"), state.isNew && !state.profile.name);
      fillProfileForm();
      var uid = String(state.profile.sub || "");
      show($("#acct-uid"), !!uid);
      $("#acct-uid-num").textContent = uid.length === 7 ? uid.slice(0, 3) + " " + uid.slice(3) : uid;
      renderSecurity();
      renderJobs();
    }
    renderPrefillHint();
    if (signedIn) cacheAccount();
    ssoCheck(signedIn);
    // js/portal.js draws the dashboard for the person's role
    document.dispatchEvent(new CustomEvent("accountchange", { detail: { signedIn: signedIn, profile: state.profile, jobs: state.jobs } }));
  }

  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return String(iso);
    try {
      return d.toLocaleDateString(App.getLang() === "th" ? "th-TH" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
    } catch (e) { return d.toDateString(); }
  }

  function labelFor(prefix, value) {
    if (!value) return "";
    if (prefix === "pair") {
      for (var i = 0; i < CFG.languagePairs.length; i++) {
        var p = CFG.languagePairs[i];
        if (p.id === value) return p[App.getLang()] || p.th;
      }
      return value;
    }
    var key = "cat." + value;
    var txt = t(key);
    return txt === key ? value : txt;
  }

  function renderJobs() {
    var list = $("#acct-jobs");
    if (!list) return;
    list.textContent = "";
    if (!state.jobs.length) {
      var empty = document.createElement("li");
      empty.className = "job-empty";
      empty.textContent = t("acct.jobsEmpty");
      list.appendChild(empty);
      return;
    }
    state.jobs.forEach(function (j) {
      var li = document.createElement("li");
      li.className = "job-item";

      var top = document.createElement("div");
      top.className = "job-top";
      var no = document.createElement("span");
      no.className = "job-no";
      no.textContent = j.jobNo;
      var chip = document.createElement("span");
      chip.className = "status-chip status-" + (j.status || "other");
      chip.textContent = t("status." + (j.status || "other"));
      top.appendChild(no);
      top.appendChild(chip);

      var meta = document.createElement("p");
      meta.className = "job-meta";
      var parts = [labelFor("cat", j.category), labelFor("pair", j.langPair)];
      if (j.pages) parts.push(t("acct.pagesN", { pages: j.pages }));
      meta.textContent = parts.filter(Boolean).join(" · ");

      var dates = document.createElement("p");
      dates.className = "job-dates";
      var d = [];
      if (j.submittedAt) d.push(t("acct.submitted", { date: fmtDate(j.submittedAt) }));
      if (j.neededBy) d.push(t("acct.neededBy", { date: fmtDate(j.neededBy) }));
      dates.textContent = d.join(" · ");

      li.appendChild(top);
      if (meta.textContent) li.appendChild(meta);
      if (dates.textContent) li.appendChild(dates);
      list.appendChild(li);
    });
  }

  var PROFILE_FIELDS = ["name", "line", "phone", "nameSpelling", "langPair"];

  /* ---------- profile picture (owner 2026-12-02) ----------
     Everyone may set one; only they see it. Organisation customers (customer type corporate / agency) use it for
     their logo, which the shop's team sees on their jobs. The person picks the part to keep in a crop pop-up; the
     result is a small square JPEG, so the server stores ~10–20 KB (Code.gs setAvatar). */
  var AVATAR_PX = 192, AVATAR_MAX = 38000;
  function isOrg(p) { return !!p && (p.role || "customer") === "customer" && (p.customerType === "corporate" || p.customerType === "agency"); }
  function initial(p) { return ((p.name || p.email || "?").trim().replace(/^[\u0e40-\u0e44]+/, "").charAt(0) || "?").toUpperCase(); }   // skip Thai leading vowels
  function renderAvatar(signedIn) {
    var av = signedIn && state.profile.avatar || "";
    $all(".account-btn").forEach(function (b) {
      var img = b.querySelector(".account-avatar");
      b.classList.toggle("has-avatar", !!av);
      if (!img) return;
      if (av) img.src = av; else img.removeAttribute("src");
      img.hidden = !av;
    });
    var prev = $("#p-avatar-preview");
    if (!prev || !signedIn) return;
    var org = isOrg(state.profile);
    prev.textContent = "";
    prev.classList.toggle("is-logo", org);
    if (av) { var i = document.createElement("img"); i.src = av; i.alt = ""; prev.appendChild(i); }
    else prev.textContent = initial(state.profile);
    // data-i18n follows the state, so a language switch and the busy-button helper keep the right wording
    [["#p-avatar-label", org ? "avatar.titleOrg" : "avatar.title"], ["#p-avatar-hint", org ? "avatar.hintOrg" : "avatar.hint"],
     ["#p-avatar-pick", av ? "avatar.change" : "avatar.choose"]].forEach(function (x) {
      var e = $(x[0]); e.setAttribute("data-i18n", x[1]); if (!e.hasAttribute("aria-busy")) e.textContent = t(x[1]);
    });
    show($("#p-avatar-remove"), !!av);
  }
  // Crop step (owner 2026-12-02): the person chooses which part of the picture to keep — drag to move, slider /
  // wheel / pinch / +− keys to zoom. People start filling the square; logos start whole (fitted on white).
  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) { reject({ code: "bad_file" }); return; }
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { img._url = url; if (img.naturalWidth && img.naturalHeight) resolve(img); else { URL.revokeObjectURL(url); reject({ code: "bad_file" }); } };
      img.onerror = function () { URL.revokeObjectURL(url); reject({ code: "bad_file" }); };
      img.src = url;
    });
  }
  var crop = null;
  function buildCrop() {
    var d = document.createElement("dialog");
    d.className = "modal crop-modal"; d.id = "crop-dialog"; d.setAttribute("aria-labelledby", "crop-title");
    d.innerHTML =
      '<div class="modal-head"><h2 class="h3" id="crop-title"></h2></div>' +
      '<div class="modal-body"><p class="note crop-hint" id="crop-hint"></p>' +
      '<div class="crop-stage" id="crop-stage" tabindex="0" role="application" aria-describedby="crop-hint"><img alt="" draggable="false"><span class="crop-mask"></span></div>' +
      '<div class="crop-zoom"><span aria-hidden="true">−</span><input type="range" id="crop-zoom" min="0" max="1000" value="0"><span aria-hidden="true">+</span></div></div>' +
      '<div class="modal-foot crop-foot"><button type="button" class="btn btn-outline" id="crop-cancel"></button><button type="button" class="btn btn-primary" id="crop-use"></button></div>';
    document.body.appendChild(d);
    var st = { d: d, stage: d.querySelector("#crop-stage"), pic: d.querySelector("#crop-stage img"), zoom: d.querySelector("#crop-zoom"), done: null };
    function view() { return st.stage.clientWidth || 280; }
    function clamp() {
      var V = view(), dw = st.w * st.s, dh = st.h * st.s;
      st.x = dw >= V ? Math.min(0, Math.max(V - dw, st.x)) : Math.max(0, Math.min(V - dw, st.x));
      st.y = dh >= V ? Math.min(0, Math.max(V - dh, st.y)) : Math.max(0, Math.min(V - dh, st.y));
    }
    function paint() {
      clamp();
      st.pic.style.width = (st.w * st.s) + "px"; st.pic.style.height = (st.h * st.s) + "px";
      st.pic.style.transform = "translate(" + st.x + "px," + st.y + "px)";
      st.zoom.value = Math.round((st.s - st.min) / (st.max - st.min || 1) * 1000);
    }
    function zoomTo(s, cx, cy) {   // keep the point under (cx, cy) still
      var V = view(); if (cx == null) { cx = V / 2; cy = V / 2; }
      s = Math.max(st.min, Math.min(st.max, s));
      st.x = cx - (cx - st.x) * s / st.s; st.y = cy - (cy - st.y) * s / st.s; st.s = s; paint();
    }
    st.zoom.addEventListener("input", function () { zoomTo(st.min + (st.max - st.min) * st.zoom.value / 1000); });
    var pts = {}, last = null, pinch = 0;
    st.stage.addEventListener("pointerdown", function (e) { st.stage.setPointerCapture(e.pointerId); pts[e.pointerId] = { x: e.clientX, y: e.clientY }; last = { x: e.clientX, y: e.clientY }; e.preventDefault(); });
    st.stage.addEventListener("pointermove", function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts);
      if (ids.length >= 2) {
        var a = pts[ids[0]], b = pts[ids[1]], dist = Math.hypot(a.x - b.x, a.y - b.y), r = st.stage.getBoundingClientRect();
        if (pinch) zoomTo(st.s * dist / pinch, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        pinch = dist; return;
      }
      st.x += e.clientX - last.x; st.y += e.clientY - last.y; last = { x: e.clientX, y: e.clientY }; paint();
    });
    function up(e) { delete pts[e.pointerId]; pinch = 0; var ids = Object.keys(pts); last = ids.length ? pts[ids[0]] : null; }
    st.stage.addEventListener("pointerup", up); st.stage.addEventListener("pointercancel", up);
    st.stage.addEventListener("wheel", function (e) { e.preventDefault(); var r = st.stage.getBoundingClientRect(); zoomTo(st.s * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    st.stage.addEventListener("keydown", function (e) {
      var k = e.key, step = e.shiftKey ? 30 : 8;
      if (k === "ArrowLeft") st.x += step; else if (k === "ArrowRight") st.x -= step;
      else if (k === "ArrowUp") st.y += step; else if (k === "ArrowDown") st.y -= step;
      else if (k === "+" || k === "=") { zoomTo(st.s * 1.1); return e.preventDefault(); }
      else if (k === "-" || k === "_") { zoomTo(st.s / 1.1); return e.preventDefault(); }
      else return;
      e.preventDefault(); paint();
    });
    function finish(val) {
      var cb = st.done; st.done = null; App.closeDialog(d);
      if (st.img && st.img._url) { var u = st.img._url; st.img._url = null; setTimeout(function () { URL.revokeObjectURL(u); }, 400); }   // after the fade
      if (cb) cb(val);
    }
    d.querySelector("#crop-cancel").addEventListener("click", function () { finish(null); });
    d.querySelector("#crop-use").addEventListener("click", function () {
      var V = view(), k = AVATAR_PX / V, c = document.createElement("canvas");
      c.width = c.height = AVATAR_PX;
      var g = c.getContext("2d");
      g.fillStyle = "#ffffff"; g.fillRect(0, 0, AVATAR_PX, AVATAR_PX);
      g.imageSmoothingQuality = "high";
      g.drawImage(st.img, st.x * k, st.y * k, st.w * st.s * k, st.h * st.s * k);
      var q = [0.86, 0.75, 0.62, 0.5], out = "";
      for (var n = 0; n < q.length; n++) { out = c.toDataURL("image/jpeg", q[n]); if (out.length <= AVATAR_MAX) break; }
      finish(out.length <= AVATAR_MAX ? out : "");
    });
    App.softClose(d);
    d.addEventListener("close", function () { document.documentElement.classList.remove("modal-open"); if (st.done) finish(null); });
    st.paint = paint;
    return st;
  }
  // → a data: URL (192 px square JPEG), or null when cancelled
  function cropAvatar(img, org) {
    if (!crop) crop = buildCrop();
    var st = crop;
    st.d.querySelector("#crop-title").textContent = t(org ? "avatar.cropTitleOrg" : "avatar.cropTitle");
    st.d.querySelector("#crop-hint").textContent = t("avatar.cropHint");
    st.d.querySelector("#crop-cancel").textContent = t("avatar.cancel");
    st.d.querySelector("#crop-use").textContent = t("avatar.use");
    st.zoom.setAttribute("aria-label", t("avatar.zoom"));
    st.stage.setAttribute("aria-label", t("avatar.cropArea"));
    st.stage.classList.toggle("is-logo", !!org);
    st.img = img; st.pic.src = img.src; st.w = img.naturalWidth; st.h = img.naturalHeight;
    App.openDialog(st.d);
    var V = st.stage.clientWidth || 280;
    var cover = Math.max(V / st.w, V / st.h), contain = Math.min(V / st.w, V / st.h);
    st.min = contain; st.max = Math.max(cover * 4, contain * 4);
    st.s = org ? contain : cover;
    st.x = (V - st.w * st.s) / 2; st.y = (V - st.h * st.s) / 2;
    st.paint();
    setTimeout(function () { st.stage.focus(); }, 60);
    return new Promise(function (resolve) { st.done = resolve; });
  }
  function saveAvatar(data, okKey) {
    var status = $("#p-avatar-status"), pick = $("#p-avatar-pick"), rm = $("#p-avatar-remove");
    busy(pick, true); rm.disabled = true;
    App.showStatus(status, "", t("avatar.saving"));
    return api("setAvatar", { token: state.token, avatar: data })
      .then(function (res) {
        state.profile = res.profile;
        render();
        App.showStatus(status, "success", t(okKey));
      }, function (err) {
        if (err && err.code === "bad_file") App.showStatus(status, "error", t("avatar.err.file"));
        else handleAuthError(err, status);
      })
      .then(function () { busy(pick, false); rm.disabled = false; renderAvatar(!!(state.token && state.profile)); });
  }
  function initAvatar() {
    var file = $("#p-avatar-file");
    if (!file) return;
    $("#p-avatar-pick").addEventListener("click", function () { file.click(); });
    file.addEventListener("change", function () {
      var f = file.files && file.files[0];
      file.value = "";
      if (!f) return;
      loadImage(f).then(function (img) { return cropAvatar(img, isOrg(state.profile)); })
        .then(function (data) {
          if (data === null) return;                     // cancelled
          if (!data) throw { code: "bad_file" };
          return saveAvatar(data, "avatar.saved");
        })
        .catch(function () { App.showStatus($("#p-avatar-status"), "error", t("avatar.err.file")); });
    });
    $("#p-avatar-remove").addEventListener("click", function () { saveAvatar("", "avatar.removed").then(function () { $("#p-avatar-pick").focus(); }); });
  }

  function fillProfileForm() {
    var p = state.profile;
    $("#p-email").value = p.email || "";
    PROFILE_FIELDS.forEach(function (k) {
      var el = document.getElementById("p-" + k);
      // a background refresh never overwrites what the person is typing (field edited but not saved yet)
      if (el && document.activeElement !== el && !el.hasAttribute("data-dirty")) el.value = p[k] || "";
    });
  }

  /* ---------- job form: fill in from the account ---------- */
  function renderPrefillHint() {
    var box = $("#acct-prefill");
    if (!box) return;
    var configured = !!CFG.appsScriptUrl;
    var signedIn = !!(state.token && state.profile);
    show(box, configured);
    show($("#acct-prefill-ask"), !signedIn);
    show($("#acct-prefill-done"), signedIn && box.getAttribute("data-filled") === "1");
    if (signedIn && box.getAttribute("data-filled") !== "1") box.hidden = true;
  }

  function prefillJobForm() {
    var p = state.profile;
    if (!p) return;
    var map = { "f-name": p.name, "f-email": p.email, "f-line": p.line, "f-phone": p.phone, "f-nameSpelling": p.nameSpelling, "f-langPair": p.langPair };
    var filled = false;
    for (var id in map) {
      var el = document.getElementById(id);
      if (el && !el.value && map[id]) { el.value = map[id]; filled = true; }
    }
    var box = $("#acct-prefill");
    if (box && filled) box.setAttribute("data-filled", "1");
    renderPrefillHint();
  }

  /* ---------- sign in ---------- */
  var resendTimer = null;

  function updateResend() {
    var btn = $("#a-resend");
    if (!btn) return;
    var left = Math.ceil((state.resendAt - Date.now()) / 1000);
    if (left > 0) {
      btn.disabled = true;
      btn.textContent = t("acct.resendIn", { sec: left });
    } else {
      btn.disabled = false;
      btn.textContent = t("acct.resend");
      clearInterval(resendTimer);
      resendTimer = null;
    }
  }

  function startResendTimer(sec) {
    state.resendAt = Date.now() + (sec || 60) * 1000;
    clearInterval(resendTimer);
    resendTimer = setInterval(updateResend, 1000);
    updateResend();
  }

  function codeStepText() {
    var reset = state.purpose === "reset";
    $("#acct-code-sent").textContent = t(reset ? "acct.resetSent" : "acct.codeSent", { email: state.pendingEmail });
    var v = $("#a-verify");
    v.setAttribute("data-i18n", reset ? "acct.resetVerify" : "acct.verify");
    if (!v.disabled) v.textContent = t(reset ? "acct.resetVerify" : "acct.verify");
  }

  function showCodeStep(email) {
    state.pendingEmail = email;
    show($("#acct-email-form"), false);
    show($("#acct-reset-form"), false);
    show($("#acct-code-form"), true);
    codeStepText();
    App.showStatus($("#acct-signin-status"), "", "");
    var code = $("#a-code");
    code.value = "";
    App.setFieldError(code, null);
    code.focus();
  }

  function showEmailStep() {
    state.resetToken = "";
    show($("#acct-code-form"), false);
    show($("#acct-reset-form"), false);
    show($("#acct-email-form"), true);
    App.showStatus($("#acct-signin-status"), "", "");
    $("#a-email").focus();
  }

  function requestCode(email, btn, purpose) {
    state.purpose = purpose === "reset" ? "reset" : "login";
    busy(btn, true);
    return api("requestCode", { email: email, purpose: state.purpose })
      .then(function (res) {
        showCodeStep(email);
        startResendTimer(res.resendSec);
      }, function (err) {
        if (err.code === "invalid_email") App.setFieldError($("#a-email"), [t("err.email")]);
        else App.showStatus($("#acct-signin-status"), "error", errorText(err));
      })
      .then(function () {
        busy(btn, false);
        updateResend();   // the resend button has a countdown, not a fixed label
      });
  }

  // Signed in (emailed code or password)
  function signedIn(res) {
    needPortal();
    saveToken(res.token);
    state.profile = res.profile;
    state.isNew = !!res.isNew;
    state.fresh = !!res.fresh;
    state.jobs = [];
    clearInterval(resendTimer);
    show($("#acct-code-form"), false);
    show($("#acct-reset-form"), false);
    show($("#acct-email-form"), true);
    $("#a-password").value = "";
    render();
    loadAccount();          // job history
    var h = $("#acct-hello");
    if (h) { h.tabIndex = -1; h.focus(); }
  }

  function setMode(mode) {
    state.mode = mode === "password" ? "password" : "code";
    var pw = state.mode === "password";
    show($("#a-password-field"), pw);
    var submit = $("#a-submit"), toggle = $("#a-mode");
    submit.setAttribute("data-i18n", pw ? "acct.signInPw" : "acct.sendCode");
    submit.textContent = t(pw ? "acct.signInPw" : "acct.sendCode");
    show($("#a-forgot"), pw);
    toggle.setAttribute("data-i18n", pw ? "acct.useCode" : "acct.usePassword");
    toggle.textContent = t(pw ? "acct.useCode" : "acct.usePassword");
    App.setFieldError($("#a-password"), null);
    App.showStatus($("#acct-signin-status"), "", "");
  }

  // Forgot password: after the code, a new password must be set before the account opens
  function showResetStep() {
    show($("#acct-code-form"), false);
    show($("#acct-email-form"), false);
    show($("#acct-reset-form"), true);
    $("#acct-reset-note").textContent = t("acct.resetNote", { email: state.pendingEmail });
    $("#a-reset-user").value = state.pendingEmail;
    ["#a-new", "#a-new2"].forEach(function (sel) { var i = $(sel); i.value = ""; App.setFieldError(i, null); });
    App.showStatus($("#acct-signin-status"), "", "");
    $("#a-new").focus();
  }

  function weakPassword(pw, email) {
    return pw.length < 8 || pw.length > 100 || !/\d/.test(pw) || !/[^\d\s]/.test(pw) || pw.toLowerCase() === String(email || "").toLowerCase();
  }

  function passwordLogin(email, btn) {
    var input = $("#a-password");
    var pw = input.value;
    if (!pw) { App.setFieldError(input, [t("err.required")]); input.focus(); return; }
    busy(btn, true);
    api("login", { email: email, password: pw })
      .then(function (res) {
        App.storage.set(MODE_KEY, "password");
        signedIn(res);
      }, function (err) {
        if (err.code === "login_invalid") { App.setFieldError(input, [errorText(err)]); input.select(); }
        else App.showStatus($("#acct-signin-status"), "error", errorText(err));
      })
      .then(function () { busy(btn, false); });
  }

  function initSignIn() {
    var emailForm = $("#acct-email-form");
    var codeForm = $("#acct-code-form");
    if (!emailForm) return;

    emailForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var input = $("#a-email");
      var email = input.value.trim().toLowerCase();
      if (!email) { App.setFieldError(input, [t("err.required")]); input.focus(); return; }
      if (!App.rules.email.test(email)) { App.setFieldError(input, [t("err.email")]); input.focus(); return; }
      App.setFieldError(input, null);
      if (state.mode === "password") passwordLogin(email, $("#a-submit"));
      else requestCode(email, $("#a-submit"));
    });
    $("#a-email").addEventListener("input", function () { App.setFieldError(this, null); });
    $("#a-password").addEventListener("input", function () { App.setFieldError(this, null); });
    $("#a-mode").addEventListener("click", function () {
      setMode(state.mode === "password" ? "code" : "password");
      // Remember the choice only once a password sign-in works; switching back to codes forgets it
      if (state.mode === "code") App.storage.remove(MODE_KEY);
      (state.mode === "password" && $("#a-email").value ? $("#a-password") : $("#a-email")).focus();
    });
    setMode(App.storage.get(MODE_KEY) === "password" ? "password" : "code");

    $("#a-forgot").addEventListener("click", function () {
      var input = $("#a-email");
      var email = input.value.trim().toLowerCase();
      if (!email) { App.setFieldError(input, [t("err.required")]); input.focus(); return; }
      if (!App.rules.email.test(email)) { App.setFieldError(input, [t("err.email")]); input.focus(); return; }
      App.setFieldError(input, null);
      requestCode(email, this, "reset");
    });

    var resetForm = $("#acct-reset-form");
    ["#a-new", "#a-new2"].forEach(function (sel) {
      $(sel).addEventListener("input", function () { App.setFieldError(this, null); });
    });
    resetForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var nw = $("#a-new"), nw2 = $("#a-new2");
      if (weakPassword(nw.value, state.pendingEmail)) { App.setFieldError(nw, [t("acct.err.password_weak")]); nw.focus(); return; }
      if (nw.value !== nw2.value) { App.setFieldError(nw2, [t("sec.mismatch")]); nw2.focus(); return; }
      var btn = $("#a-reset-save");
      busy(btn, true);
      api("resetPassword", { resetToken: state.resetToken, password: nw.value })
        .then(function (res) {
          App.storage.set(MODE_KEY, "password");
          state.resetToken = "";
          nw.value = nw2.value = "";
          show(resetForm, false);
          setMode("password");
          signedIn(res);
        }, function (err) {
          if (err.code === "password_weak") { App.setFieldError(nw, [errorText(err)]); nw.focus(); }
          else if (err.code === "reset_expired") { showEmailStep(); App.showStatus($("#acct-signin-status"), "error", errorText(err)); }
          else App.showStatus($("#acct-signin-status"), "error", errorText(err));
        })
        .then(function () { busy(btn, false); });
    });
    $("#a-reset-cancel").addEventListener("click", showEmailStep);

    var codeInput = $("#a-code");
    codeInput.addEventListener("input", function () {
      var digits = codeInput.value.replace(/\D/g, "").slice(0, 6);
      if (digits !== codeInput.value) codeInput.value = digits;
      App.setFieldError(codeInput, null);
    });

    codeForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var code = codeInput.value.replace(/\D/g, "");
      if (code.length !== 6) { App.setFieldError(codeInput, [t("acct.err.code_format")]); codeInput.focus(); return; }
      var btn = codeForm.querySelector('button[type="submit"]');
      busy(btn, true);
      var reset = state.purpose === "reset";
      api(reset ? "verifyResetCode" : "verifyCode", { email: state.pendingEmail, code: code })
        .then(function (res) {
          if (!reset) { signedIn(res); return; }
          clearInterval(resendTimer);
          state.resetToken = res.resetToken;
          showResetStep();
        }, function (err) {
          if (err.code === "code_invalid") App.setFieldError(codeInput, [errorText(err)]);
          else App.showStatus($("#acct-signin-status"), "error", errorText(err));
          codeInput.select();
        })
        .then(function () { busy(btn, false); });
    });

    $("#a-resend").addEventListener("click", function () {
      requestCode(state.pendingEmail, this, state.purpose);
    });
    $("#a-change").addEventListener("click", showEmailStep);
  }

  /* ---------- signed in ---------- */
  function loadAccount() {
    if (!state.token || !CFG.appsScriptUrl) return Promise.resolve();
    return api("getAccount", { token: state.token })
      .then(function (res) {
        state.profile = res.profile;
        state.jobs = res.jobs || [];
        state.fresh = !!res.fresh;
        cacheAccount();
        render();
        if (document.querySelector("#submit:not([hidden])")) prefillJobForm();
      }, function (err) {
        if (err.code === "session_expired") signedOut();
        else if (!state.profile) {
          // Can't reach the server: keep the token, show the error on the sign-in area
          render();
          App.showStatus($("#acct-signin-status"), "error", errorText(err));
        }
      });
  }

  function validateProfile() {
    var bad = null;
    var line = $("#p-line"), phone = $("#p-phone");
    var lv = line.value.trim();
    var lineErr = lv && !App.rules.line.test(lv) ? [t("err.line")] : null;
    App.setFieldError(line, lineErr);
    if (lineErr) bad = bad || line;
    var pv = phone.value.trim(), digits = pv.replace(/\D/g, "");
    var phoneErr = pv && !(/^[+\d][\d\s\-()]*$/.test(pv) && digits.length >= 9 && digits.length <= 15) ? [t("err.phone")] : null;
    App.setFieldError(phone, phoneErr);
    if (phoneErr) bad = bad || phone;
    return bad;
  }

  function initHome() {
    var form = $("#acct-profile");
    if (!form) return;
    initAvatar();
    var status = $("#acct-profile-status");

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var bad = validateProfile();
      if (bad) { bad.focus(); return; }
      var profile = { lang: App.getLang() };
      PROFILE_FIELDS.forEach(function (k) { profile[k] = document.getElementById("p-" + k).value.trim(); });
      var btn = form.querySelector('button[type="submit"]');
      busy(btn, true);
      api("updateProfile", { token: state.token, profile: profile })
        .then(function (res) {
          state.profile = res.profile;
          state.isNew = false;
          PROFILE_FIELDS.forEach(function (k) { var el = document.getElementById("p-" + k); if (el) el.removeAttribute("data-dirty"); });
          render();
          App.showStatus(status, "success", t("acct.saved"));
        }, function (err) { handleAuthError(err, status); })
        .then(function () { busy(btn, false); });
    });
    PROFILE_FIELDS.forEach(function (k) {
      var el = document.getElementById("p-" + k);
      if (el) ["input", "change"].forEach(function (ev) { el.addEventListener(ev, function () { el.setAttribute("data-dirty", ""); }); });
    });
    ["#p-line", "#p-phone"].forEach(function (sel) {
      $(sel).addEventListener("input", function () { App.setFieldError(this, null); App.showStatus(status, "", ""); });
    });

    var refresh = $("#a-refresh");
    if (refresh) refresh.addEventListener("click", function () {
      busy(refresh, true);
      loadAccount().then(function () { busy(refresh, false); });
    });

    $("#a-logout").addEventListener("click", function () {
      var tok = state.token;
      api("logout", { token: tok }).catch(function () { /* signing out locally is enough */ });
      clearJobFormFromAccount();
      signedOut(t("acct.loggedOut"));
      $("#a-email").focus();
    });

    var confirmBox = $("#acct-delete-confirm");
    $("#a-delete").addEventListener("click", function () {
      show(confirmBox, true);
      $("#a-delete-yes").focus();
    });
    $("#a-delete-no").addEventListener("click", function () {
      show(confirmBox, false);
      $("#a-delete").focus();
    });
    $("#a-delete-yes").addEventListener("click", function () {
      var btn = this;
      busy(btn, true);
      api("deleteAccount", { token: state.token })
        .then(function () {
          show(confirmBox, false);
          clearJobFormFromAccount();
          signedOut(t("acct.deleted"));
        }, function (err) { handleAuthError(err, status); })
        .then(function () { busy(btn, false); });
    });
  }

  /* ---------- sign-in security: optional password + backup email ---------- */
  function renderSecurity() {
    var p = state.profile;
    if (!p || !$("#acct-security")) return;
    var has = !!p.hasPassword;
    var pf = $("#sec-pw-flag");
    pf.className = "flag" + (has ? " flag-ok" : "");
    pf.textContent = t(has ? "sec.pwOn" : "sec.pwOff");
    $("#sec-pw-note").textContent = t(has ? "sec.pwNoteOn" : "sec.pwNoteOff");
    $("#sec-user").value = p.email || "";
    // The current password is needed to change it, unless the person just signed in with an emailed code
    show($("#sec-cur-field"), has && !state.fresh);
    var save = $("#sec-pw-save");
    save.setAttribute("data-i18n", has ? "sec.changePw" : "sec.setPw");
    if (!save.disabled) save.textContent = t(has ? "sec.changePw" : "sec.setPw");
    show($("#sec-pw-remove"), has);

    var bk = p.backupEmail || "";
    var bf = $("#sec-bk-flag");
    bf.className = "flag" + (bk ? " flag-ok" : "");
    bf.textContent = t(bk ? "sec.bkOn" : "sec.bkOff");
    var cur = $("#sec-bk-current");
    cur.textContent = bk ? t("sec.bkCurrent", { email: bk }) : "";
    show(cur, !!bk);
    $("#sec-bk-form").querySelector("label").textContent = t(bk ? "sec.bkEmailNew" : "sec.bkEmail");
    show($("#sec-bk-remove"), !!bk);
    if (state.bkPending) $("#sec-bk-sent").textContent = t("sec.bkSent", { email: state.bkPending });
  }

  function initSecurity() {
    var pwForm = $("#sec-pw-form");
    if (!pwForm) return;
    var pwStatus = $("#sec-pw-status");
    var cur = $("#sec-cur"), nw = $("#sec-new"), nw2 = $("#sec-new2");

    $("#sec-show").addEventListener("change", function () {
      var type = this.checked ? "text" : "password";
      [cur, nw, nw2].forEach(function (i) { i.type = type; });
    });
    [cur, nw, nw2].forEach(function (i) {
      i.addEventListener("input", function () { App.setFieldError(i, null); App.showStatus(pwStatus, "", ""); });
    });

    function weak(pw) { return weakPassword(pw, state.profile ? state.profile.email : ""); }

    pwForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var needCur = !$("#sec-cur-field").hidden;
      if (needCur && !cur.value) { App.setFieldError(cur, [t("err.required")]); cur.focus(); return; }
      if (weak(nw.value)) { App.setFieldError(nw, [t("acct.err.password_weak")]); nw.focus(); return; }
      if (nw.value !== nw2.value) { App.setFieldError(nw2, [t("sec.mismatch")]); nw2.focus(); return; }
      var btn = $("#sec-pw-save");
      busy(btn, true);
      api("setPassword", { token: state.token, password: nw.value, current: needCur ? cur.value : "" })
        .then(function (res) {
          state.profile = res.profile;
          cur.value = nw.value = nw2.value = "";
          busy(btn, false);
          render();
          App.showStatus(pwStatus, "success", t("sec.pwSaved"));
        }, function (err) {
          busy(btn, false);
          if (err.code === "password_current") {
            // The 15 minutes after an emailed-code sign-in ran out: ask for the current password
            if ($("#sec-cur-field").hidden) { state.fresh = false; renderSecurity(); }
            App.setFieldError(cur, [errorText(err)]);
            cur.focus();
          }
          else if (err.code === "password_weak") { App.setFieldError(nw, [errorText(err)]); nw.focus(); }
          else handleAuthError(err, pwStatus);
        });
    });

    $("#sec-pw-remove").addEventListener("click", function () {
      var needCur = !$("#sec-cur-field").hidden;
      if (needCur && !cur.value) { App.setFieldError(cur, [t("err.required")]); cur.focus(); return; }
      if (!window.confirm(t("sec.removeConfirm"))) return;
      var btn = this;
      btn.disabled = true;
      api("removePassword", { token: state.token, current: needCur ? cur.value : "" })
        .then(function (res) {
          state.profile = res.profile;
          cur.value = "";
          App.storage.remove(MODE_KEY);
          render();
          App.showStatus(pwStatus, "success", t("sec.pwRemoved"));
        }, function (err) {
          if (err.code === "password_current") {
            if ($("#sec-cur-field").hidden) { state.fresh = false; renderSecurity(); }
            App.setFieldError(cur, [errorText(err)]);
            cur.focus();
          } else handleAuthError(err, pwStatus);
        })
        .then(function () { btn.disabled = false; });
    });

    // Backup email: send a code, then confirm it
    var bkForm = $("#sec-bk-form"), bkCodeForm = $("#sec-bk-code-form"), bkStatus = $("#sec-bk-status");
    var bkInput = $("#sec-bk"), bkCode = $("#sec-bk-code");
    bkInput.addEventListener("input", function () { App.setFieldError(bkInput, null); App.showStatus(bkStatus, "", ""); });
    bkCode.addEventListener("input", function () {
      var d = bkCode.value.replace(/\D/g, "").slice(0, 6);
      if (d !== bkCode.value) bkCode.value = d;
      App.setFieldError(bkCode, null);
    });
    bkForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = bkInput.value.trim().toLowerCase();
      if (!v) { App.setFieldError(bkInput, [t("err.required")]); bkInput.focus(); return; }
      if (!App.rules.email.test(v)) { App.setFieldError(bkInput, [t("err.email")]); bkInput.focus(); return; }
      if (state.profile && v === state.profile.email) { App.setFieldError(bkInput, [t("acct.err.backup_same")]); bkInput.focus(); return; }
      var btn = $("#sec-bk-send");
      busy(btn, true);
      api("requestBackupCode", { token: state.token, backupEmail: v })
        .then(function () {
          state.bkPending = v;
          $("#sec-bk-sent").textContent = t("sec.bkSent", { email: v });
          show(bkForm, false);
          show(bkCodeForm, true);
          App.showStatus(bkStatus, "", "");
          bkCode.value = "";
          bkCode.focus();
        }, function (err) {
          if (err.code === "email_in_use" || err.code === "backup_same" || err.code === "invalid_email") { App.setFieldError(bkInput, [errorText(err)]); bkInput.focus(); }
          else handleAuthError(err, bkStatus);
        })
        .then(function () { busy(btn, false); });
    });
    function closeCode() {
      state.bkPending = "";
      show(bkCodeForm, false);
      show(bkForm, true);
    }
    $("#sec-bk-cancel").addEventListener("click", function () { closeCode(); bkInput.focus(); });
    bkCodeForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var code = bkCode.value.replace(/\D/g, "");
      if (code.length !== 6) { App.setFieldError(bkCode, [t("acct.err.code_format")]); bkCode.focus(); return; }
      var btn = bkCodeForm.querySelector('button[type="submit"]');
      busy(btn, true);
      api("verifyBackupCode", { token: state.token, code: code })
        .then(function (res) {
          state.profile = res.profile;
          bkInput.value = "";
          closeCode();
          render();
          App.showStatus(bkStatus, "success", t("sec.bkSaved"));
        }, function (err) {
          if (err.code === "code_invalid") { App.setFieldError(bkCode, [errorText(err)]); bkCode.select(); }
          else {
            if (err.code === "code_expired" || err.code === "too_many_attempts") closeCode();
            handleAuthError(err, bkStatus);
          }
        })
        .then(function () { busy(btn, false); });
    });
    $("#sec-bk-remove").addEventListener("click", function () {
      if (!window.confirm(t("sec.bkRemoveConfirm"))) return;
      var btn = this;
      btn.disabled = true;
      api("removeBackupEmail", { token: state.token })
        .then(function (res) {
          state.profile = res.profile;
          render();
          App.showStatus(bkStatus, "success", t("sec.bkRemoved"));
        }, function (err) { handleAuthError(err, bkStatus); })
        .then(function () { btn.disabled = false; });
    });
  }

  // Eye buttons next to password fields
  function initPwToggles() {
    $all("[data-pw-toggle]").forEach(function (b) {
      b.addEventListener("click", function () {
        var input = document.getElementById(b.getAttribute("data-pw-toggle"));
        var showIt = input.type === "password";
        input.type = showIt ? "text" : "password";
        b.setAttribute("aria-pressed", showIt ? "true" : "false");
        input.focus();
      });
    });
  }

  // After signing out, don't leave the account's details sitting in the job form
  function clearJobFormFromAccount() {
    var p = state.profile;
    if (!p) return;
    var map = { "f-name": p.name, "f-email": p.email, "f-line": p.line, "f-phone": p.phone, "f-nameSpelling": p.nameSpelling };
    for (var id in map) {
      var el = document.getElementById(id);
      if (el && map[id] && el.value === map[id]) el.value = "";
    }
    var box = $("#acct-prefill");
    if (box) box.removeAttribute("data-filled");
  }

  // The dashboard (js/portal.js) is only fetched for signed-in people or the "My account" page
  function needPortal() {
    if (App.loadScript) App.loadScript("js/portal.js").catch(function () { /* retried on the next visit to the page */ });
  }

  /* ---------- start ---------- */
  /* ---------- Shared accounts "transcom-account v1" (2026-12-18) ----------
     Another TransCOM system sends people here with ?sso=<client>&state=…&return=…. Once signed in, they confirm
     in #sso-dialog every time; then ssoCode gives the redirect (with a one-time code). The server checks the
     client, the exact return URL and the state; the page only needs the client's name. */
  var sso = null;
  function ssoRead() {
    var q = location.search || "";
    if (!/[?&]sso=/.test(q)) return;
    var get = function (k) { var m = new RegExp("[?&]" + k + "=([^&#]*)").exec(q); try { return m ? decodeURIComponent(m[1].replace(/\+/g, " ")) : ""; } catch (e) { return ""; } };
    sso = { client: get("sso"), state: get("state"), ret: get("return"), asked: false };
    try { history.replaceState(null, "", location.pathname + "#account"); } catch (e) { /* sandboxed */ }
    if (App.showTab) App.showTab("account");
  }
  function ssoName() {
    var c = (App.config.ssoClients || {})[sso.client];
    return c ? c.name : sso.client;
  }
  function ssoCheck(signedIn) {
    if (!sso || sso.asked) return;
    if (!signedIn) {
      var st = $("#acct-signin-status");
      if (st && !state.token) { st.textContent = t("sso.signInFirst", { client: ssoName() }); st.className = "form-status"; st.hidden = false; }
      return;
    }
    sso.asked = true;
    ssoOpen();
  }
  function ssoOpen() {
    var d = $("#sso-dialog"), name = ssoName();
    $("#sso-title").textContent = t("sso.title", { client: name });
    $("#sso-text").textContent = t("sso.text", { client: name, email: state.profile.email || "" });
    $("#sso-share").textContent = t("sso.share", { client: name });
    $("#sso-go").textContent = t("sso.go", { client: name });
    $("#sso-err").hidden = true;
    $("#sso-go").disabled = false;
    App.openDialog(d);
  }
  function ssoInit() {
    var d = $("#sso-dialog");
    if (!d) return;
    var close = function () { App.closeDialog(d); sso = null; };
    $("#sso-cancel").addEventListener("click", close);
    $("#sso-x").addEventListener("click", close);
    d.addEventListener("cancel", function (e) { e.preventDefault(); close(); });
    $("#sso-go").addEventListener("click", function () {
      var b = this;
      b.disabled = true; b.setAttribute("aria-busy", "true");
      api("ssoCode", { token: state.token, client: sso.client, state: sso.state, "return": sso.ret }).then(function (r) {
        location.assign(r.redirect);
      }).catch(function (err) {
        b.disabled = false; b.removeAttribute("aria-busy");
        var code = err && err.code;
        var known = /^sso_bad_(client|return|state)$/.test(code || "");
        var e = $("#sso-err");
        e.textContent = known ? t("sso.err.sso_bad_client") : t("sso.err.generic") + (App.refNote ? App.refNote(err) : "");
        e.hidden = false;
      });
    });
    document.addEventListener("langchange", function () { if (sso && d.open) ssoOpen(); });
  }

  function init() {
    ssoRead();
    state.token = App.storage.get(TOKEN_KEY);
    if (state.token && !/^[0-9a-f]{64}$/.test(state.token)) saveToken(null);
    if (state.token || /[?&]job=/.test(location.search) || location.hash === "#account") needPortal();
    // Show the last known account straight away; loadAccount() below brings the fresh copy
    var cached = cachedAccount();
    if (cached) { state.profile = cached.profile; state.jobs = cached.jobs || []; }

    initSignIn();
    initHome();
    initSecurity();
    initPwToggles();
    ssoInit();
    render();
    updateResend();
    loadAccount();

    document.addEventListener("langchange", function () {
      render();
      setMode(state.mode);
      if (state.pendingEmail && !$("#acct-code-form").hidden) codeStepText();
      if (!$("#acct-reset-form").hidden) $("#acct-reset-note").textContent = t("acct.resetNote", { email: state.pendingEmail });
      updateResend();
    });
    document.addEventListener("tabchange", function (e) {
      if (e.detail.tab === "submit") prefillJobForm();
      if (e.detail.tab === "account") needPortal();
    });
    // A job was just sent: refresh the history
    document.addEventListener("jobsubmitted", function () { loadAccount(); });
  }

  App.api = api;
  App.account = {
    token: function () { return state.token; },
    profile: function () { return state.profile; },
    jobs: function () { return state.jobs.slice(); },
    reload: function () { return loadAccount(); },
    isSignedIn: function () { return !!(state.token && state.profile); },
    expired: function () { signedOut(t("acct.err.session_expired")); }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
