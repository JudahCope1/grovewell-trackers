/* Grovewell Trackers - the web app screens. Logic shared with tests lives in core.js. */
(function () {
  "use strict";
  var C = window.Core, CFG = window.TRACKER_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }
  function nowStamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  var sb = null;
  var me = { email: "", name: "", is_admin: false };
  var sections = [], cur = null, records = [], rules = [], batches = [], channel = null;
  var prefs = null;
  var F = { view: "active", batch: "", search: "", step: null, by: {} };
  var byId = {};
  var view = "home", selected = {}, undoStack = [], commentCounts = {}, dupes = [], dupesFor = null;
  var MENU_W = 64;

  // ================================================================= messages
  var toastTimer = null;
  function toast(msg, isErr) {
    var t = $("toast");
    t.textContent = msg;
    t.className = isErr ? "err" : "";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = "hidden"; }, isErr ? 7000 : 3000);
  }
  function toastUndo(msg, fn, label) {
    toast(msg); clearTimeout(toastTimer);
    var t = $("toast"), b = document.createElement("button"); b.type = "button"; b.className = "toastbtn"; b.textContent = label || "Undo";
    b.onclick = function () { t.className = "hidden"; fn(); };
    t.appendChild(b); toastTimer = setTimeout(function () { t.className = "hidden"; }, 8000);
  }
  function friendlyError(err) {
    var m = (err && (err.message || err.error_description || err.msg)) || String(err);
    if (/row-level security|permission denied/i.test(m)) return "You don't have permission to do that. Ask an admin.";
    if (/Failed to fetch|NetworkError/i.test(m)) return "Couldn't reach the server. Check your internet connection and try again.";
    return m;
  }
  function savedNow() { $("saved").textContent = "Saved ✓ " + nowStamp().slice(11); }
  function fail(err) { console.error(err); toast(friendlyError(err), true); $("saved").textContent = "Not saved"; }

  // ================================================================= sign in
  function authView(mode, msg, isErr) {
    $("auth").classList.remove("hidden");
    $("app").classList.add("hidden");
    $("loginForm").classList.toggle("hidden", mode !== "login");
    $("setPassForm").classList.toggle("hidden", mode !== "setpass");
    $("authSub").textContent = mode === "setpass" ? "Choose a password for your account." :
      mode === "setup" ? "Almost there: this copy hasn't been connected to Supabase yet." : "Sign in with your work email.";
    var m = $("authMsg");
    m.textContent = msg || (mode === "setup" ? "Open config.js and paste in your Supabase Project URL and anon key (see the setup guide)." : "");
    m.className = "authmsg" + (isErr || mode === "setup" ? " err" : "");
  }

  async function boot() {
    if (!CFG.supabaseUrl || !CFG.supabaseAnonKey) { authView("setup"); return; }
    if (CFG.companyName) { $("brand").textContent = CFG.companyName + " Trackers"; $("authTitle").textContent = CFG.companyName + " Trackers"; document.title = CFG.companyName + " Trackers"; }
    var special = /type=(recovery|invite|signup)/.test(location.hash);
    if (!window.__makeSupabaseClient && !(window.supabase && window.supabase.createClient)) {
      authView("login", "Part of the page didn't load (lib/supabase.js). Press Ctrl+F5 to reload. If it keeps happening, your web filter may be blocking judahcope1.github.io.", true);
      return;
    }
    var make = window.__makeSupabaseClient || function (u, k, o) { return window.supabase.createClient(u, k, o); };
    sb = make(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    sb.auth.onAuthStateChange(function (ev) {
      if (ev === "PASSWORD_RECOVERY") authView("setpass");
      if (ev === "SIGNED_OUT") authView("login");
    });
    var res = await sb.auth.getSession();
    var session = res.data && res.data.session;
    if (session && special) { authView("setpass"); return; }
    if (session) start(session); else authView("login");
  }

  $("loginForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    authView("login", "Signing in…");
    var r = await sb.auth.signInWithPassword({ email: $("loginEmail").value.trim(), password: $("loginPass").value });
    if (r.error) { authView("login", /invalid/i.test(r.error.message) ? "That email and password don't match." : friendlyError(r.error), true); return; }
    await start(r.data.session);
    logAuth("signed in");
  });
  $("forgotBtn").addEventListener("click", async function () {
    var email = $("loginEmail").value.trim();
    if (!email) { authView("login", "Type your email above first, then click this again.", true); return; }
    var r = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    authView("login", r.error ? friendlyError(r.error) : "If that email has an account, a reset link is on its way. Check your inbox.", !!r.error);
  });
  $("setPassForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    var a = $("newPass").value, b = $("newPass2").value;
    if (a.length < 10) { authView("setpass", "Use at least 10 characters.", true); return; }
    if (a !== b) { authView("setpass", "The two passwords don't match.", true); return; }
    var r = await sb.auth.updateUser({ password: a });
    if (r.error) { authView("setpass", friendlyError(r.error), true); return; }
    history.replaceState(null, "", location.pathname);
    var s = await sb.auth.getSession();
    start(s.data.session);
  });
  function logAuth(ev) {
    var ua = navigator.userAgent, dev = /Mobi|Android|iPhone|iPad/.test(ua) ? "phone/tablet" : "computer";
    var br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "browser";
    try { return sb.rpc("log_auth_event", { p_event: ev, p_detail: br + " on " + dev }).then(function () {}, function () {}); } catch (e) { return Promise.resolve(); }
  }
  $("signOutBtn").addEventListener("click", async function () {
    await logAuth("signed out");
    if (channel) { sb.removeChannel(channel); channel = null; }
    await sb.auth.signOut();
    setFavicon();
    authView("login");
  });

  async function start(session) {
    me.email = (session.user.email || "").toLowerCase();
    var st = await sb.from("staff").select("email,name,is_admin").eq("email", me.email).maybeSingle();
    if (st.error || !st.data) {
      await sb.auth.signOut();
      authView("login", "You're signed in as " + me.email + ", but that email isn't on the staff list yet. Ask an admin to add you.", true);
      return;
    }
    me.name = st.data.name || "";
    me.is_admin = !!st.data.is_admin;
    $("auth").classList.add("hidden");
    $("app").classList.toggle("athome", !location.hash || location.hash === "#home");   // so it is already open, not sliding open, on arrival
    $("app").classList.remove("hidden");
    $("meBox").textContent = me.name || me.email; $("meBox").title = me.email + (me.is_admin ? " (admin)" : "");
    document.querySelectorAll(".adminonly").forEach(function (el) { el.classList.toggle("hidden", !me.is_admin); });
    $("newSectBtn").classList.add("hidden");   // new sections are added from Settings only
    sb.from("staff").select("email,name").then(function (r) { (r.data || []).forEach(function (x) { if (x.name) staffNames[x.email] = x.name; }); });
    await loadSections();
    loadTemplates();
    route(/access_token|type=(recovery|invite|signup)/.test(location.hash) ? "" : location.hash);
  }

  // ================================================================= sections
  async function loadSections() {
    var r = await sb.from("sections").select("*").order("position").order("created_at");
    if (r.error) { fail(r.error); return; }
    sections = r.data || [];
    if (me.is_admin) { try { await upgradeLicensing(); } catch (e) { console.error("Licensing set-up not updated", e); }
      try { await upgradeLicensing2(); } catch (e) { console.error("Licensing steps not updated", e); }
      try { await upgradeDocument(); } catch (e) { console.error("Document column not added", e); }
      try { await upgradeLicensingChase(); } catch (e) { console.error("Licensing chases not added", e); } }
    renderSidebar();
    refreshImportStatus();
  }

  // One-off (22 Dec 2026): Licensing ends at "Licence received", its application steps become one group of icons, and the
  // landlord and council sit under the property and licence type. Runs once, for an admin, after a backup; ticks are kept.
  async function upgradeLicensing() {
    var s = sections.filter(function (x) { var k = {}; C.columnsOf(x).forEach(function (c) { k[c.id] = 1; }); return x.name === "Licensing" && k.on_10ninety && k.licence_in && k.in_progress && k.docs_sent && k.applied && k.fee; })[0];
    if (!s) return;
    var bk = await sb.rpc("backup_now"); if (bk.error) throw bk.error;
    var rs = await fetchAll("records", "section_id", s.id, { col: "created_at" });
    // a row finished on the old last step stays finished on the new one
    var errs = await pool(rs.filter(function (r) { return C.isDone(C.stepValue(r, "on_10ninety")) && !C.isDone(C.stepValue(r, "licence_in")); }).map(function (r) {
      return async function () { var q = await sb.rpc("set_record_step", { p_id: r.id, p_key: "licence_in", p_state: r.steps.on_10ninety }); if (q.error) throw q.error; };
    }), 6);
    if (errs.length) throw errs[0];
    var by = {}; s.columns.forEach(function (c) { by[c.id] = Object.assign({}, c); });
    var grp = function (id, label, icon, more) { return Object.assign(by[id], { label: label, group: "Application", icon: icon }, more || {}); };
    delete by.docs_sent.chaser;
    if (by.company) by.company.under = "property";
    if (by.council) by.council.under = "licence_type";
    if (by.start) by.start.visible = false;
    grp("in_progress", "Application started", "start"); grp("applied", "Application submitted", "send");
    grp("docs_sent", "Council documents sent", "docs", { optional: true }); grp("fee", "Fee paid", "fee");
    var order = ["property", "company", "email", "phone", "licence_type", "council", "emailed", "in_progress", "applied", "docs_sent", "fee", "licence_in"];
    var cols2 = order.filter(function (id) { return by[id]; }).map(function (id) { return by[id]; })
      .concat(s.columns.filter(function (c) { return order.indexOf(c.id) < 0 && c.id !== "on_10ninety"; }).map(function (c) { return by[c.id]; }));
    var set = Object.assign({}, s.settings, { removed_columns: ((s.settings && s.settings.removed_columns) || []).concat([by.on_10ninety]) });
    var u = await sb.from("sections").update({ columns: cols2, confirmed_col: "licence_in", settings: set }).eq("id", s.id).select().single();
    if (u.error) throw u.error;
    Object.assign(s, u.data || { columns: cols2, confirmed_col: "licence_in", settings: set });
  }

  // One-off (30 Dec 2026, the user's design): Landlord emailed, Consent given, Started, Submitted, Licence received, each a normal
  // step, plus an Outstanding list for a fee, documents and so on. Runs once, for an admin, after a backup. No row is changed: the
  // old document and fee ticks stay on their rows (shown in Change history) and never count as outstanding.
  var OUTSTANDING = ["Pay fee", "Send documents", "Gas certificate", "Electrical certificate", "EPC", "Floor plan", "Fire risk assessment"];
  async function upgradeLicensing2() {
    var s = sections.filter(function (x) { var k = {}; C.columnsOf(x).forEach(function (c) { k[c.id] = 1; }); return x.name === "Licensing" && k.licence_in && k.in_progress && k.applied && k.docs_sent && k.fee && !k.outstanding && !k.consent; })[0];
    if (!s) return;
    var bk = await sb.rpc("backup_now"); if (bk.error) throw bk.error;
    var out = [], gone = [];
    s.columns.forEach(function (c0) {
      var c = Object.assign({}, c0);
      if (c.id === "docs_sent" || c.id === "fee") { gone.push(c); return; }
      if (c.id === "in_progress" || c.id === "applied") { delete c.group; delete c.icon; delete c.soft; delete c.optional; delete c.chaser; c.visible = true; }
      if (c.id === "in_progress") out.push({ id: "consent", label: "Consent given", kind: "step", visible: true, soft: true });
      out.push(c);
      if (c.id === "applied") out.push({ id: "outstanding", label: "Outstanding", kind: "step", visible: true, todo: true, chaser: true, options: OUTSTANDING.slice() });
    });
    var set = Object.assign({}, s.settings, { removed_columns: ((s.settings && s.settings.removed_columns) || []).concat(gone) });
    var u = await sb.from("sections").update({ columns: out, settings: set }).eq("id", s.id).select().single();
    if (u.error) throw u.error;
    Object.assign(s, u.data || { columns: out, settings: set });
  }
  // One-off (30 Dec 2026, the user's request): Right to Rent gets a Document column, shown under the expiry date. Runs once, for an
  // admin, after a backup. No row is changed, and it isn't put back if someone takes it out.
  var DOCUMENTS = ["UK passport", "Share code", "Irish passport", "UK birth certificate", "Naturalisation certificate"];
  async function upgradeDocument() {
    var s = sections.filter(function (x) { var k = {}; C.columnsOf(x).concat(removedCols(x)).forEach(function (c) { k[c.id] = 1; }); return x.import_preset === "rtr_10ninety" && k.expiry_date && !k.document_type; })[0];
    if (!s) return;
    var bk = await sb.rpc("backup_now"); if (bk.error) throw bk.error;
    var out = [];
    s.columns.forEach(function (c) { if (c.id === "expiry_date") out.push({ id: "document_type", label: "Document", kind: "text", visible: true, under: "expiry_date", options: DOCUMENTS.slice() }); out.push(c); });
    var u = await sb.from("sections").update({ columns: out }).eq("id", s.id).select().single();
    if (u.error) throw u.error;
    Object.assign(s, u.data || { columns: out });
  }
  // One-off (30 Dec 2026): Licensing had nowhere to note a chase, which restarts the chaser bar. It gets the same "Followed up" as the
  // other sections, shown under Landlord emailed. It had been taken out in an earlier design, so it comes off that list. Runs once
  // (settings.chase_added), for an admin, after a backup, so taking it out again sticks. No row is changed.
  async function upgradeLicensingChase() {
    var s = sections.filter(function (x) { var c = C.columnsOf(x), k = {}; c.forEach(function (y) { k[y.id] = 1; }); return x.name === "Licensing" && k.emailed && k.outstanding && !k.followed_up && !(x.settings && x.settings.chase_added) && !c.some(function (y) { return y.multi && y.chaser; }); })[0];
    if (!s) return;
    var bk = await sb.rpc("backup_now"); if (bk.error) throw bk.error;
    var out = [], put = { columns: out }, em = s.settings && s.settings.email;
    s.columns.forEach(function (c) { out.push(c); if (c.id === "emailed") out.push({ id: "followed_up", label: "Followed up", kind: "step", visible: true, multi: true, chaser: true }); });
    put.settings = Object.assign({}, s.settings, { chase_added: true, removed_columns: removedCols(s).filter(function (c) { return c && c.id !== "followed_up"; }) });
    if (em && Array.isArray(em.send_steps) && em.send_steps.length) put.settings.email = Object.assign({}, em, { send_steps: em.send_steps.filter(function (x) { return x !== "followed_up"; }).concat(["followed_up"]) });
    var u = await sb.from("sections").update(put).eq("id", s.id).select().single();
    if (u.error) throw u.error;
    Object.assign(s, u.data || put);
  }
  // A column's name, also for one that has since been taken out.
  function removedCols(sec) { return (sec && sec.settings && sec.settings.removed_columns) || []; }
  function oldLabel(sec, k) { var c = removedCols(sec).filter(function (y) { return y && y.id === k; })[0]; return c ? c.label : ""; }

  // ---------- when each section last had a fresh 10ninety import, and when the next is due
  var lastImport = {};   // section id -> {at, label}
  function isRealImport(b) { return !/before import tracking/i.test(b.label || ""); }
  async function refreshImportStatus() {
    var r = await sb.from("import_batches").select("section_id,created_at,label,stats").order("created_at", { ascending: false }).limit(1000);
    if (r.error) return;
    lastImport = {};
    (r.data || []).forEach(function (b) { if (isRealImport(b) && !lastImport[b.section_id]) lastImport[b.section_id] = { at: b.created_at, label: b.label, stats: b.stats || {} }; });
    renderSidebar();
  }
  function importEvery(s) {
    var v = s.settings && s.settings.import_every_days;
    if (v === 0 || v === "0") return 0;
    if (v) return +v;
    return s.import_preset !== "generic" || lastImport[s.id] ? 14 : 0;   // default: every 2 weeks for 10ninety sections
  }
  function importStatus(s) {
    var every = importEvery(s), li = lastImport[s.id];
    if (!every) return { tracked: false };
    var days = li ? daysSince(li.at) : null;
    var dueIn = li ? every - days : 0;
    return { tracked: true, every: every, last: li, days: days, dueIn: dueIn, overdue: !li || dueIn < 0, today: li && dueIn === 0 };
  }
  function daysSince(at) {
    var a = new Date(at), b = new Date();
    a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0);
    return Math.round((b - a) / 86400000);
  }
  // ---------- "How to export from 10ninety" instructions, per section (admins can edit)
  var GUIDE_DEFAULTS = {
    rtr_10ninety: { file: "TenantsWithoutRightToRent.xls", steps: "Open 10ninety and go to Alerts.\nChoose the Right to Rent alert (tenants without Right to Rent).\nSet the filters you normally use.\nClick Export to save the .xls file.\nCome back here, click Import, and choose that file." },
    ins_10ninety: { file: "Property Insurance Alerts (.xls)", steps: "Open 10ninety and go to Alerts.\nChoose Property Insurance Alerts.\nSet the filters you normally use.\nClick Export to save the .xls file.\nCome back here, click Import, and choose that file." },
    generic: { file: "SuppliersWithPLInsuranceDue.xls", steps: "Open 10ninety and go to Alerts.\nChoose Suppliers with PL insurance due.\nSet the filters you normally use.\nClick Export to save the .xls file.\nCome back here, click Import, and choose that file." }
  };
  function guideOf(s) {
    var g = (s.settings && s.settings.export_guide) || {}, d = GUIDE_DEFAULTS[s.import_preset] || GUIDE_DEFAULTS.generic;
    return { url: g.url || "", file: g.file || d.file, steps: g.steps || d.steps, custom: !!(g.url || g.steps) };
  }
  function guideHTML(s) {
    var g = guideOf(s);
    return (g.url ? '<p><a class="btn small primary" href="' + esc(g.url) + '" target="_blank" rel="noopener">Open 10ninety ↗</a></p>' : "") +
      "<ol class=\"guide\">" + g.steps.split(/\n+/).filter(function (x) { return x.trim(); }).map(function (x) { return "<li>" + esc(x.trim()) + "</li>"; }).join("") + "</ol>" +
      '<p class="hint">The file is usually called <b>' + esc(g.file) + "</b>." + (g.custom ? "" : " These are general steps - an admin can replace them with your exact ones.") + "</p>";
  }
  function showGuide(s) {
    var g = guideOf(s);
    var m = modal("How to export: " + s.name, '<div id="gView">' + guideHTML(s) + "</div>" +
      (me.is_admin ? '<div id="gEdit" class="hidden"><label class="f" style="display:block"><span>Link to the 10ninety page (optional)</span><input type="url" id="gUrl" style="width:100%" placeholder="https://..." value="' + esc(g.url) + '"></label>' +
        '<label class="f" style="display:block;margin-top:8px"><span>Steps - one per line, including what to filter by</span><textarea id="gSteps" style="width:100%;min-height:150px">' + esc(g.steps) + "</textarea></label>" +
        '<label class="f" style="display:block;margin-top:8px"><span>What the exported file is called</span><input type="text" id="gFile" style="width:100%" value="' + esc(g.file) + '"></label></div>' : ""),
      (me.is_admin ? '<button class="btn" id="gEditBtn">Edit these steps</button>' : "") + '<button class="btn" id="gClose">Close</button>' +
      '<button class="btn primary" id="gImport">Import now</button>' + (me.is_admin ? '<button class="btn primary hidden" id="gSave">Save</button>' : ""));
    m.q("#gClose").onclick = function () { m.remove(); };
    m.q("#gImport").onclick = function () { m.remove(); openSection(s.id).then(function () { $("importBtn").click(); }); };
    if (me.is_admin) {
      m.q("#gEditBtn").onclick = function () { m.q("#gView").classList.add("hidden"); m.q("#gEdit").classList.remove("hidden"); this.classList.add("hidden"); m.q("#gImport").classList.add("hidden"); m.q("#gSave").classList.remove("hidden"); };
      m.q("#gSave").onclick = async function () {
        var url = m.q("#gUrl").value.trim();
        if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
        var settings = Object.assign({}, s.settings || {}, { export_guide: { url: url, steps: m.q("#gSteps").value.trim(), file: m.q("#gFile").value.trim() } });
        var r = await sb.from("sections").update({ settings: settings }).eq("id", s.id);
        if (r.error) return fail(r.error);
        s.settings = settings; savedNow(); m.remove(); showGuide(s);
      };
    }
  }
  function dayWord(n) { return n === 1 ? "1 day" : n + " days"; }
  // A section's mark is a line in its colour, everywhere. Its icon shows only on the slim menu, and fades to the line as the menu opens.
  function tileHTML(s, big) { return '<span class="sline' + (big ? " big" : "") + '" style="background:' + esc(s.color || "#8a94a6") + '"></span>'; }
  function menuTile(s) {
    return '<span class="tile stile">' + (s.icon ? '<img src="assets/' + esc(s.icon) + '" alt="">' : '<i style="border-color:' + esc(s.color) + ';color:' + esc(s.color) + '">' + esc(s.short_code || s.name.slice(0, 3)) + "</i>") + tileHTML(s) + "</span>";
  }
  // Subtle section colour-coding outside the section pages: a small icon + name tag,
  // and a thin stripe in the section's colour.
  function secTag(s) {
    if (!s) return "";
    return '<span class="stag" style="--sc:' + esc(s.color || "#8a94a6") + '">' + tileHTML(s) + "<span>" + esc(s.name) + "</span></span>";
  }
  function scStyle(s) { return s && s.color ? ' style="--sc:' + esc(s.color) + '"' : ""; }
  function secModal(m, s) {
    if (!m || !s) return m;
    var box = m.querySelector(".modal"); box.classList.add("sc"); box.style.setProperty("--sc", s.color || "#8a94a6");
    var h = box.querySelector("header h3");
    if (h && !h.querySelector(".sline")) h.insertAdjacentHTML("afterbegin", tileHTML(s));
    return m;
  }
  function rememberSections() {
    try { localStorage.setItem("gw:sections", JSON.stringify(sections.map(function (s) { return { name: s.name, icon: s.icon || "", color: s.color || "", code: s.short_code || "" }; }))); } catch (e) { /* storage off */ }
  }
  var sideHTML = null;
  function renderSidebar() {
    rememberSections();
    var html = sections.map(function (s) {
      var st = importStatus(s);
      var dot = st.tracked && (st.overdue || st.today) ? '<span class="duedot" title="Due a fresh 10ninety export">' + "</span>" : "";
      return '<a class="sect" data-sid="' + esc(s.id) + '" href="' + sectHref(s.id) + '" title="' + esc(s.name) + '" data-nav>' + menuTile(s) + "<span>" + esc(s.name) + "</span>" + dot + "</a>";
    }).join("");
    if (html !== sideHTML) $("sectList").innerHTML = sideHTML = html;   // rebuilding it on every click made the menu flicker
    $("sectList").querySelectorAll("[data-sid]").forEach(function (x) { x.classList.toggle("on", view === "section" && !!cur && cur.id === x.getAttribute("data-sid")); });
  }
  function markNav() {
    $("navHome").classList.toggle("on", view === "home");
    $("navAudit").classList.toggle("on", view === "audit");
    $("navSettings").classList.toggle("on", view === "settings" || view === "templates");
    $("navHelp").classList.toggle("on", view === "help");
    renderSidebar();
  }
  function setFavicon(href) { $("favicon").href = href || "assets/gwt.ico"; }
  var pageHash = "#home";   // the address of the page showing, when it is not a tracker
  function showView(v, h) {
    view = v; pageHash = h || "#" + v; $("app").classList.toggle("athome", v === "home");
    if (v !== "section") setUrl(pageHash);
    if (v !== "section") setFavicon();
    $("secView").classList.toggle("hidden", v !== "section");
    $("pageView").classList.toggle("hidden", v === "section");
    closePop();
    markNav();
  }
  // ---- Links: every place you can go has a real address (#home, #audit, #settings,
  // #s=<section id>, plus &k=<filter> or &import=1), so middle-click / Ctrl+click
  // opens it in a new tab and Back/Forward work. A plain click stays in this tab.
  function sectHref(id, extra) { return "#s=" + encodeURIComponent(id) + (extra ? "&" + extra : ""); }
  var routing = false;
  function setUrl(h) {
    if (routing || !h || location.hash === h) return;
    try { history.pushState(null, "", h); } catch (e) { /* ignore */ }
  }
  async function route(h) {
    h = (h || "").replace(/^#/, "");
    var q = {}; h.split("&").forEach(function (part) { var i = part.indexOf("="); if (part) q[decodeURIComponent(i < 0 ? part : part.slice(0, i))] = i < 0 ? "" : decodeURIComponent(part.slice(i + 1)); });
    routing = true;
    try {
      if (q.s && sectById(q.s)) {
        await openSection(q.s);
        if (q.r) {
          // Highlight the row(s) you came for; they stay highlighted until you click another row.
          picked = {}; q.r.split(",").forEach(function (id) { if (byId[id]) picked[id] = true; });
          var want = Object.keys(picked);
          if (want.some(function (id) { return C.isIgnored(byId[id], rules); })) { F.view = "all"; $("fView").value = "all"; }
          F.only = want; F.onlyLabel = q.w || "";
          render(); renderChip();
          var findTr = function () { return want.map(function (id) { return $("grid").querySelector('tr[data-id="' + CSS.escape(id) + '"]'); }).filter(Boolean); };
          var trs = findTr();
          if (trs.length < want.length) { prefs.folded = {}; render(); trs = findTr(); }
          if (trs[0] && want.length === 1) trs[0].scrollIntoView({ block: "center" });
          if (q.c) spotCol(q.c, trs);
        }
        if (q["import"] != null) $("importBtn").click();
        else if (q.k === "dupes") $("dupBtn").click();
        else if (q.k) {   // a fixed list, so a row you update stays put until you leave or choose Show all
          F.only = records.filter(function (r) { return !C.isIgnored(r, rules) && specialMatch(r, q.k); }).map(function (r) { return r.id; });
          F.onlyLabel = q.k.indexOf("j_") === 0 ? "· " + jobText(cur, q.k.slice(2)) : SPECIAL_NAMES[q.k] || ""; render(); renderChip();
        }
      } else if ("audit" in q) await showAudit();
      else if (q.template) await showTemplate(q.template);
      else if ("templates" in q) await showSettings(q.templates);   // old links
      else if ("help" in q) showHelp();
      else if ("sync10" in q) await showSync10();
      else if ("settings" in q) await showSettings(q.settings);
      else await showHome();
    } finally { routing = false; }
    var want = view === "section" && cur ? sectHref(cur.id) : pageHash;
    if (location.hash !== want) { try { history.replaceState(null, "", want); } catch (e) { /* ignore */ } }
  }
  // Point out the column that changed: bring it into view and outline it for a few seconds.
  function spotCol(id, trs) {
    var c = colById(id); if (!c) return;
    var at = isContactCol(c) || isNoEmailStep(c) ? "__contact" : c.id;
    if (c.multi && c.chaser) { var ask = cols().filter(function (x) { return x.kind === "step" && isAsk(x); })[0]; if (ask) at = ask.id; }
    if (c.group) at = "__g_" + c.group; else if (underOf(c)) at = underOf(c);
    var tds = trs.map(function (tr) { return tr.querySelector('td[data-col="' + CSS.escape(at) + '"]'); }).filter(Boolean);
    if (!tds.length) return;
    tds[0].scrollIntoView({ block: "nearest", inline: "nearest" });
    tds.forEach(function (td) { td.classList.add("spot"); });
    setTimeout(function () { tds.forEach(function (td) { td.classList.remove("spot"); }); }, 5000);
  }
  window.addEventListener("popstate", function () { if (!$("app").classList.contains("hidden")) route(location.hash); });
  document.addEventListener("click", function (e) {
    var a = e.target.closest("a[data-nav]");
    if (!a || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;   // let the browser open new tabs/windows
    e.preventDefault();
    var h = a.getAttribute("href");
    setUrl(h);
    route(h);
  });

  function noun() {
    var n = cur.settings && cur.settings.noun;
    if (n) return n;
    return cur.import_preset === "rtr_10ninety" ? "tenants" : cur.import_preset === "ins_10ninety" ? "properties" : "rows";
  }

  // quiet: get a section ready (for its import review) without leaving the page you're on.
  async function openSection(id, quiet) {
    cur = sections.filter(function (s) { return s.id === id; })[0];
    if (!cur) return;
    if (!quiet) { showView("section"); setUrl(sectHref(id)); }
    selected = {}; F.special = null; F.only = null; F.onlyLabel = ""; dupesFor = null; picked = {};
    if (!quiet) { try { localStorage.setItem("gw:" + me.email + ":lastSection", id); } catch (e) { /* ignore */ } renderSidebar(); }
    loadPrefs();
    F.batch = ""; F.search = ""; F.step = null; F.by = {}; byPop(false); $("fSearch").value = "";
    // Every visit starts fresh: top of the list, default filters, landlord groups folded up.
    F.view = "active"; $("fView").value = "active"; perNow = perDefault();
    prefs.summary = false;   // the Summary panel only opens when you click it, never by itself
    freshView = true; $("gridwrap").scrollTop = 0; $("gridwrap").scrollLeft = 0;
    fillSearchIn();
    $("sectTitle").textContent = cur.name; $("sectAbout").textContent = aboutSec(cur); $("addRowBtn").textContent = "+ Add " + oneNoun(1);
    $("barLogo").innerHTML = tileHTML(cur, true);
    var fav = cur.icon ? "assets/" + cur.icon.replace(".png", "-128.png") : null;
    if (!quiet) setFavicon(fav);
    $("shown").textContent = "Loading…";
    $("grid").innerHTML = "";
    await loadSectionData();
    if (!quiet) subscribe();
  }

  async function fetchAll(table, filterCol, value, order) {
    var out = [], from = 0, size = 1000;
    for (;;) {
      var q = sb.from(table).select("*").eq(filterCol, value);
      if (order) q = q.order(order.col, { ascending: !order.desc });
      var r = await q.range(from, from + size - 1);
      if (r.error) throw r.error;
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < size) return out;
      from += size;
    }
  }
  // ================================================================= AI matching (Supabase's built-in model)
  // Fingerprints ("embeddings") are made inside Supabase; nothing goes to an outside AI service.
  var aiOK = true, aiPairs = [], aiPairsFor = null;
  async function aiEmbed(texts) {
    if (!aiOK || !texts.length || !sb.functions) return null;
    try {
      var r = await sb.functions.invoke("ai-match", { body: { action: "embed", texts: texts } });
      if (r.error || !r.data || !r.data.vectors) { if (r.error && /401|403|JWT/i.test(String(r.error.message || r.error))) aiOK = false; return null; }
      return r.data.vectors;
    } catch (e) { return null; }
  }
  function aiText(sec, fields) {
    var keys = sec.key_cols && sec.key_cols.length ? sec.key_cols : C.columnsOf(sec).filter(function (c) { return c.kind === "key"; }).map(function (c) { return c.id; });
    return keys.map(function (k) { return String(fields[k] || "").trim(); }).filter(Boolean).join(", ").toLowerCase().replace(/\s+/g, " ");
  }
  async function loadAiPairs(sec) {
    var r = await sb.rpc("ai_similar_pairs", { p_section: sec.id, p_min: 0.93 });
    return r.error ? [] : (r.data || []);
  }
  // Pairs the AI thinks are the same, which also pass the strict checks and aren't already found by the rules.
  function aiDupes(sec, recs, pairs, ruleDupes) {
    var idx = {}, have = {};
    recs.forEach(function (r) { idx[r.id] = r; });
    ruleDupes.forEach(function (d) { have[[d.a.id, d.b.id].sort().join("|")] = 1; });
    var out = [];
    pairs.forEach(function (p) {
      var a = idx[p.a], b = idx[p.b];
      if (!a || !b || have[[a.id, b.id].sort().join("|")]) return;
      var na = (a.meta && a.meta.not_dupe_of) || [], nb = (b.meta && b.meta.not_dupe_of) || [];
      if (na.indexOf(b.id) >= 0 || nb.indexOf(a.id) >= 0) return;
      var g = C.aiGate(sec, a, b, p.similarity);
      if (g) out.push({ a: a, b: b, score: g.score, why: g.why });
    });
    return out;
  }

  async function loadSectionData() {
    rank = null;
    try {
      var res = await Promise.all([
        fetchAll("records", "section_id", cur.id, { col: "created_at" }),
        fetchAll("ignore_rules", "section_id", cur.id, { col: "created_at" }),
        fetchAll("import_batches", "section_id", cur.id, { col: "created_at", desc: true })
      ]);
      records = res[0]; rules = res[1]; batches = res[2];
      commentCounts = {};
      var cm = await sb.from("comments").select("record_id").eq("section_id", cur.id);
      if (!cm.error) (cm.data || []).forEach(function (c) { commentCounts[c.record_id] = (commentCounts[c.record_id] || 0) + 1; });
      byId = {};
      records.forEach(function (r) { byId[r.id] = r; });
      dupesFor = null;
      var secNow = cur;
      loadAiPairs(secNow).then(function (p) { if (cur === secNow) { aiPairs = p; aiPairsFor = secNow.id; dupesFor = null; renderDupBtn(); } });
    } catch (e) { fail(e); records = []; rules = []; batches = []; }
    renderToolbar();
    render();
  }

  function subscribe() {
    if (channel) { sb.removeChannel(channel); channel = null; }
    if (!sb.channel) return;
    var sid = cur.id;
    channel = sb.channel("records-" + sid).on("postgres_changes",
      { event: "*", schema: "public", table: "records", filter: "section_id=eq." + sid },
      function (p) {
        if (!cur || cur.id !== sid) return;
        if (p.eventType === "DELETE") {
          var id = p.old && p.old.id;
          if (id && byId[id]) { records = records.filter(function (r) { return r.id !== id; }); delete byId[id]; }
        } else if (p["new"]) {
          var n = p["new"];
          if (byId[n.id]) { if (matchesFilters(byId[n.id])) keep(byId[n.id]); Object.assign(byId[n.id], n); } else { records.push(n); byId[n.id] = n; }
        }
        dupesFor = null;
        renderSoon();
      }).subscribe();
  }

  // ================================================================= personal layout
  function prefKey() { return "gw:" + me.email + ":" + cur.id; }
  function loadPrefs() {
    var p = null;
    try { p = JSON.parse(localStorage.getItem(prefKey()) || "null"); } catch (e) { p = null; }
    prefs = Object.assign({ vis: {}, widths: {}, sort: null, newTop: !!(cur.settings && cur.settings.new_on_top),
                            folded: {} }, p || {});
    // Grouping is chosen per person in the toolbar; the section's setting is only the starting choice.
    if (!("groupCol" in prefs)) prefs.groupCol = prefs.group === false ? "" : (cur.group_col || "");
    $("fNewTop").checked = !!prefs.newTop;
    $("fDoneLast").checked = prefs.doneLast !== false;
    $("doneLastBox").classList.toggle("hidden", !C.stepIds(cur).length);

  }
  function savePrefs() { try { localStorage.setItem(prefKey(), JSON.stringify(prefs)); } catch (e) { /* storage full or blocked */ } }

  // Headings: the same wording for the same thing in every section (the column's full name shows on hover).
  // A heading typed in Manage columns wins, unless it's one of the old abbreviations these replace.
  var OLD_SHORT = /^(docs received|last insp\.|next insp\.|initial email|on 10ninety|done on 10ninety|dates on 10ninety|saved|copied|applied|let on|info|start|expiry|type|licence received)$/i;
  var HEADINGS = [[/^(initial email( sent)?|insurance request(ed| emailed)?)$/i, "Requested"], [/^(documents|insurance) received$/i, "Received"],
    [/^(right to rent confirmed|((done|added) (on|to) |on )10ninety)$/i, "On 10ninety"],
    [/^landlord emailed$/i, "Landlord emailed"], [/^application (in progress|started)$/i, "Started"], [/^application submitted$/i, "Submitted"],
    [/^council documents sent$/i, "Documents sent"],
    [/^saved in insurance folder$/i, "Saved to folder"], [/^dates entered on 10ninety$/i, "Dates on 10ninety"], [/^copied into property folder$/i, "Copied to property"],
    [/^(policy|licence) start$/i, "Start date"], [/expiry( date)?$/i, "Expiry date"], [/^date checked$/i, "Date checked"], [/^checked by$/i, "Checked by"],
    [/^letting date$/i, "Letting date"], [/^additional info$/i, "Additional information"], [/^company \/ landlord$/i, "Landlord"]];
  function shortLabel(c) {
    if (c.short && !OLD_SHORT.test(c.short.trim())) return c.short;
    var l = String(c.label || "").trim();
    for (var i = 0; i < HEADINGS.length; i++) if (HEADINGS[i][0].test(l)) return HEADINGS[i][1];
    return l.replace(/\s+(sent|emailed)$/i, "");
  }
  // "On 10ninety" shows as Done, with no date (user's choice). The date is still saved, for change history and imports.
  function dateless(c) { return /^(right to rent confirmed|((done|added) (on|to) |on )10ninety)$/i.test(String(c.label || "").trim()); }
  // The "requested" step: No there just means it wasn't asked for, never an issue.
  function isAsk(c) { return C.askIds(cur).indexOf(c.id) >= 0; }
  // Steps where No isn't a problem: "Not requested", "Not received" (still waiting).
  function plainNo(c) { return isAsk(c) || C.isReceipt(c); }
  function cols() { return C.columnsOf(cur); }
  function colById(id) { return cols().filter(function (c) { return c.id === id; })[0]; }
  function isShown(c) { return c.id in prefs.vis ? !!prefs.vis[c.id] : c.visible !== false; }
  // Phone and email are tucked into one narrow "Contact" column of icons (hover to see, click to copy or edit).
  function isContactCol(c) { return c.kind === "text" && /phone|mobile|\btel\b|e-?mail/i.test(c.id + " " + c.label); }
  function isNoEmailStep(c) { return c.kind === "step" && !c.multi && /need(s)?( an)? email|no email|email (address )?(missing|needed)/i.test(c.label + " " + (c.short || "")); }
  // Shown as a second line under another column: set on the column, a landlord beside a property, or a property beside its tenant (the same in every section).
  function underOf(c) {
    if (c.under) return c.under;
    if (c.kind === "key" && c.id === "property") { var t = colById("name"); return t && t.kind === "key" ? t.id : ""; }   // the tenant is the main thing in Right to Rent (user's choice)
    if (c.kind !== "text" || shortLabel(c) !== "Landlord") return "";
    var p = colById("property");
    return p && p.kind === "key" ? p.id : "";
  }
  // Every section runs in the same order: names, Stage, contact, details, steps, expiry date, anything else, then notes.
  // Within each of those, the order set in Manage columns is kept.
  function sameOrder(list) {
    var all = cols(), firstStep = all.map(function (c) { return c.kind; }).indexOf("step");
    var place = function (c) {
      if (c.kind === "key") return 0;
      if (c.kind === "contact") return 1;
      if (c.kind === "step" || c.kind === "steps") return 3;
      if (c.kind === "longtext") return 6;
      if (c.kind === "date" && (c.warn || c.id === "expiry")) return 4;
      return c.kind !== "date" && firstStep >= 0 && all.map(function (x) { return x.id; }).indexOf(c.id) < firstStep ? 2 : 5;
    };
    return list.map(function (c, i) { return { c: c, p: place(c), i: i }; }).sort(function (a, b) { return a.p - b.p || a.i - b.i; }).map(function (x) { return x.c; });
  }
  function shownCols() {
    var out = [], contact = null, flag = null;
    var all = cols().filter(isShown);
    var hasContact = all.some(isContactCol);
    var hasAsk = all.some(function (c) { return c.kind === "step" && isAsk(c); });
    var ids = {}; all.forEach(function (c) { ids[c.id] = 1; });
    var subs = {}; all.forEach(function (c) { var u = underOf(c); if (u && ids[u] && !subs[u]) subs[u] = c; });   // shown as a second line under another column
    var groups = {};
    all.forEach(function (c) {
      if (subs[underOf(c)] === c) return;
      if (subs[c.id]) c = Object.assign({}, c, { sub: subs[c.id] });
      if (c.kind === "step" && c.group) {   // steps in a group share one column of icons
        var g = groups[c.group];
        if (!g) { g = groups[c.group] = { id: "__g_" + c.group, kind: "steps", label: c.group, short: c.group, parts: [] }; out.push(g); }
        g.parts.push(c); return;
      }
      if (hasContact && isNoEmailStep(c)) { flag = c; return; }
      if (hasAsk && c.multi && c.chaser) return;   // follow-ups show under the step that asks
      if (!isContactCol(c)) { out.push(c); return; }
      if (!contact) { contact = { id: "__contact", kind: "contact", label: "Contact (phone and email)", short: "Contact", parts: [] }; out.push(contact); }
      contact.parts.push(c);
    });
    if (contact) contact.parts.sort(function (a, b) { return (/mail/i.test(a.id + " " + a.label) ? 1 : 0) - (/mail/i.test(b.id + " " + b.label) ? 1 : 0); });
    if (contact && flag) contact.flag = flag;   // the "no email address" tick lives on the email icon
    out = sameOrder(out);
    if (cur && C.progressIds(cur).length && !(prefs && prefs.vis && prefs.vis.__stage === false)) {
      var at = 0; out.forEach(function (c, i) { if (c.kind === "key") at = i + 1; });
      out.splice(at, 0, { id: "__stage", kind: "stage", label: "Stage - where this row is holding", short: "Stage" });
    }
    return out;
  }
  var DEFAULT_W = { key: 220, text: 160, longtext: 240, step: 132, date: 112 };
  function baseWidth(c) { return baseW(c); }
  function baseW(c) { if (c.kind === "steps") return groupW(c); if (c.kind === "step") return stepW(c) + 8; if (c.kind === "stage") return Math.min(230, contentW(c)); if (c.kind === "contact") return 30 + 26 * c.parts.length; if (c.multi) return 140; return c.id === "property" ? 260 : c.id === "email" ? 210 : DEFAULT_W[c.kind] || 150; }
  function groupW(c) { return 24 + 68 * c.parts.length; }
  function minW(c) { if (c.kind === "steps") return groupW(c); if (c.kind === "contact") return Math.max(70, 22 + 24 * c.parts.length); if (c.kind === "step") return stepW(c); if (c.kind === "stage") return 118; if (c.kind === "contact") return 22 + 24 * c.parts.length; if (c.multi) return 124; return c.kind === "step" ? 92 : c.kind === "date" ? 96 : c.id === "property" ? 150 : c.id === "email" ? 130 : c.id === "phone" ? 112 : c.kind === "longtext" ? 96 : c.kind === "key" ? 120 : 84; }
  // Columns you haven't sized yourself share out the screen width so there's no sideways scroll (when it can fit).
  var fitW = {}, fitTimer = null, fills = false;
  // On a narrower screen the table first goes "snug" (smaller gaps and chips). If that's still too wide, the least needed columns are tucked
  // away, and the line under the table names them with a "Show them" button. So no section scrolls sideways unless you ask for it.
  var snug = false, tucked = [], showAll = false;
  function snugWord(c) {
    try { if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d"); measureCtx.font = "600 12px \"Segoe UI\", system-ui, sans-serif";
      return Math.ceil((shortLabel(c) + (c.sub ? " " + shortLabel(c.sub) : "")).split(/\s+/).reduce(function (m, w) { return Math.max(m, measureCtx.measureText(w).width); }, 0)) + 16; } catch (e) { return 80; }
  }
  function snugW(c) {
    if (c.kind === "steps") return groupW(c); if (c.kind === "contact") return Math.max(66, 14 + 24 * c.parts.length);
    var phone = window.innerWidth < 560; if (c.kind === "key") return phone ? 112 : 170; if (c.kind === "stage") return phone ? 98 : 122;
    if (c.kind === "step") return Math.max(c.todo ? 126 : stepAsk(c) ? 98 : 90, snugWord(c));
    return Math.max(c.kind === "date" ? 80 : c.sub ? 98 : c.kind === "longtext" ? 60 : fitTier(c) === 2 ? 104 : 64, snugWord(c));
  }
  // What goes first when there's no room: plain details, other dates, details with a second line, notes, contact, then steps from the left.
  // The name and Stage always stay; the expiry date goes last. Clicking Stage still shows and ticks the next step.
  function tuckRank(c) { return c.kind === "key" || c.kind === "stage" || c.id === groupColId() ? 0 : c.warn || /^expiry/.test(c.id) ? 7 : c.kind === "step" || c.kind === "steps" ? 6 : c.kind === "contact" ? 5 : c.kind === "longtext" ? 4 : c.kind === "date" ? 2 : c.sub ? 3 : 1; }
  function tuck(shown) {
    tucked = [];
    var room = tableRoom() - MENU_W - 6, sum = function () { return shown.reduce(function (s, c) { return s + snugW(c) + 1; }, 0); };
    if (sum() <= room) { showAll = false; return shown; }   // "Show them" is forgotten once there's room
    if (showAll) return shown;
    shown.map(function (c, i) { return { c: c, r: tuckRank(c), i: i }; }).filter(function (x) { return x.r; }).sort(function (x, y) { return x.r - y.r || (x.r === 6 || x.r === 2 ? x.i - y.i : y.i - x.i); }).some(function (x) {
      if (sum() <= room) return true;
      shown = shown.filter(function (c) { return c !== x.c; }); tucked.push(x);
    });
    tucked = tucked.sort(function (x, y) { return x.i - y.i; }).map(function (x) { return x.c.kind === "contact" ? "Contact" : shortLabel(x.c) + (x.c.sub ? " / " + shortLabel(x.c.sub) : ""); });
    return shown;
  }
  window.addEventListener("resize", function () { clearTimeout(fitTimer); fitTimer = setTimeout(function () { if (view === "section" && cur) render(); }, 200); });
  // Which columns matter most when squeezing to fit: names and addresses keep their width,
  // dates next, and phone numbers, emails, notes and tick boxes give way first.
  function fitTier(c) {
    if (c.kind === "key" || (cur && prefs && c.id === groupColId())) return 2;
    if (c.kind === "step" || c.kind === "steps" || c.kind === "contact") return 0;
    if (c.kind === "stage") return 2;
    if (c.kind === "date") return 1;
    var t = (c.id + " " + c.label).toLowerCase();
    if (/phone|mobile|tel|email|note|info|comment|resp/.test(t)) return 0;
    if (/name|tenant|landlord|company|supplier|property|address/.test(t)) return 2;
    return 0;
  }
  // Width the column's longest entry actually needs (names are bold in the grid), so short names don't hog space.
  var measureCtx = null;
  function contentW(c) {
    try {
      if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
      measureCtx.font = (c.kind === "key" ? "600 " : "") + "14px \"Segoe UI\", system-ui, sans-serif";
      var max = measureCtx.measureText(shortLabel(c)).width + 8;
      if (c.kind === "stage") { measureCtx.font = "12px " + getComputedStyle(document.body).fontFamily; (records || []).forEach(function (r) { var si = stageInfo(r); if (si) max = Math.max(max, measureCtx.measureText(si.text).width + 20); }); return Math.ceil(max) + 28; }   // labels like EXPIRED sit underneath
      var ws = []; (records || []).forEach(function (r) { var v = r.fields && r.fields[c.id]; if (v) ws.push(measureCtx.measureText(String(v)).width); });
      if (c.sub) { measureCtx.font = "12px \"Segoe UI\", system-ui, sans-serif"; (records || []).forEach(function (r) { var v = r.fields && r.fields[c.sub.id]; if (v) ws.push(measureCtx.measureText(String(v)).width); }); }
      ws.sort(function (a, b) { return a - b; });
      if (ws.length) max = Math.max(max, ws[Math.min(ws.length - 1, Math.floor(ws.length * 0.9))]);   // a few very long names don't set the width - they show in full on hover
      return Math.ceil(max) + 30;   // cell padding
    } catch (e) { return baseW(c); }
  }
  // A heading wraps onto two lines, so a column can't go narrower than its longest word.
  function wordW(c) {
    if (c.sub && c.kind !== "date") {   // both headings side by side, on one line
      try { if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d"); measureCtx.font = "600 12.5px \"Segoe UI\", system-ui, sans-serif"; return Math.ceil(measureCtx.measureText(shortLabel(c) + shortLabel(c.sub)).width) + 62; } catch (e) { return 180; }
    }
    try {
      if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
      measureCtx.font = "600 12.5px \"Segoe UI\", system-ui, sans-serif";
      if (c.sub) return Math.ceil(Math.max(measureCtx.measureText(shortLabel(c)).width, measureCtx.measureText(shortLabel(c.sub)).width)) + 34;   // one above the other
      return Math.ceil(shortLabel(c).split(/\s+/).reduce(function (m, w) { return Math.max(m, measureCtx.measureText(w).width); }, 0)) + 34;
    } catch (e) { return 60; }
  }
  function hardW(c) { if (c.kind === "steps") return groupW(c); if (c.kind === "step") return stepW(c); if (c.kind !== "contact" && c.kind !== "stage") return Math.max(hardW0(c), wordW(c)); return hardW0(c); }
  function hardW0(c) { if (c.kind === "stage") return 96; if (c.kind === "contact") return Math.max(74, 18 + 22 * c.parts.length); return c.multi ? 40 : c.kind === "step" ? 30 : fitTier(c) === 2 ? 90 : c.kind === "date" ? 96 : 36; }
  function tableRoom() { var v = $("secView"), s = v && getComputedStyle(v); return v && v.clientWidth ? v.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - 2 - 16 : window.innerWidth - 240; }   // less the border and scroll bar
  function computeFit(shown) {
    fitW = {}; fills = false; snug = false;
    // The table is only as wide as what's in it; it squeezes (below) when the screen is too narrow for that.
    var avail = tableRoom() - MENU_W - 6 - shown.length;   // 1px border per column
    var free = shown.filter(function (c) { return !prefs.widths[c.id]; });
    if (!free.length) return;
    var cap = function (c) { return c.kind === "key" ? 340 : c.kind === "longtext" ? 260 : c.kind === "stage" ? 260 : 220; };
    var cw = {}; free.forEach(function (c) {
      if (c.kind === "step" || c.kind === "steps" || c.kind === "contact") return;
      cw[c.id] = c.kind === "date" ? Math.max(108, wordW(c), c.sub ? Math.min(170, contentW(c)) : 0) : Math.max(c.kind === "stage" ? 96 : wordW(c), Math.min(cap(c), contentW(c)));
    });
    // Sections without steps carry the NEW / EXPIRED labels in the first column: leave room so names aren't cut short.
    var firstCol = shown.filter(function (c) { return c.kind !== "step" && c.kind !== "steps" && c.kind !== "contact"; })[0];
    if (firstCol && cw[firstCol.id] && !C.progressIds(cur).length && (records || []).some(function (r) { return r.is_new || (r.meta && r.meta.due_again) || (C.isExpired && C.isExpired(cur, r)); })) cw[firstCol.id] += 86;
    var baseW = function (c) { return cw[c.id] || baseWidth(c); };
    var fixed = shown.reduce(function (s, c) { return s + (prefs.widths[c.id] ? widthOf(c) : 0); }, 0), space = avail - fixed;
    var base = free.reduce(function (s, c) { return s + baseW(c); }, 0);
    if (space >= base) {   // it all fits: fill the width. Notes take half the spare room, the other columns share the rest evenly
      var extra = space - base, notes = free.filter(function (c) { return c.kind === "longtext"; });
      var rest = free.filter(function (c) { return c.kind !== "longtext" && c.kind !== "contact" && c.kind !== "steps"; });
      var share = function (c) { return c.kind === "key" ? 2 : 1; }, tot = rest.reduce(function (s, c) { return s + share(c); }, 0);
      var forNotes = !notes.length ? 0 : rest.length ? extra / 2 : extra;
      free.forEach(function (c) { fitW[c.id] = Math.floor(baseW(c) + (c.kind === "longtext" ? forNotes / notes.length : rest.indexOf(c) >= 0 ? (extra - forNotes) * share(c) / tot : 0)); });
      fills = true;
      return;
    }
    // Too wide: take width away tier by tier - least important first - first down to each column's
    // comfortable minimum, then (only if still needed) down to the bare minimum.
    var w = {}; free.forEach(function (c) { w[c.id] = baseW(c); });
    var need = base - space;
    // Names, addresses and Stage (tier 2) only come down to a readable width - past that the table scrolls sideways.
    [[0, minW], [1, minW], [0, hardW], [1, hardW]].forEach(function (st) {
      var tier = st[0], target = function (c) { var t = st[1](c); return c.kind === "step" || c.kind === "steps" || c.kind === "stage" ? t : Math.max(t, c.kind === "contact" ? 82 : wordW(c)); };   // headings are never clipped
      (function () {
        if (need <= 0) return;
        var cs = free.filter(function (c) { return fitTier(c) === tier; });
        var cap = cs.reduce(function (s, c) { return s + Math.max(0, w[c.id] - Math.min(w[c.id], target(c))); }, 0);
        if (!cap) return;
        var k = Math.min(1, need / cap);
        cs.forEach(function (c) { var room = Math.max(0, w[c.id] - target(c)); var cut = Math.ceil(room * k); w[c.id] -= cut; need -= cut; });
      })();
    });
    if (need > 0) {   // still too wide: smaller gaps and chips, everyone giving up their share
      snug = true;
      var give = free.reduce(function (s, c) { return s + Math.max(0, w[c.id] - snugW(c)); }, 0), part = give ? Math.min(1, need / give) : 0;
      free.forEach(function (c) { w[c.id] -= Math.ceil(Math.max(0, w[c.id] - snugW(c)) * part); });
    }
    free.forEach(function (c) { fitW[c.id] = Math.floor(w[c.id]); });
  }
  function widthOf(c) { if (c.kind === "step" && prefs.widths[c.id]) return Math.max(prefs.widths[c.id], snug ? snugW(c) : stepW(c)); return prefs.widths[c.id] || fitW[c.id] || baseW(c); }

  // ================================================================= toolbar
  function renderToolbar() {
    var counts = {};
    records.forEach(function (r) { if (r.batch_id) counts[r.batch_id] = (counts[r.batch_id] || 0) + 1; });
    $("fBatch").innerHTML = '<option value="">All imports</option>' + batches.map(function (b) {
      var when = b.created_at ? nowStampFrom(b.created_at) : "";
      return '<option value="' + esc(b.id) + '">' + esc((b.label || when) + " - " + (counts[b.id] || 0) + " added") + "</option>";
    }).join("");
    $("fBatch").value = F.batch;
    var cp = C.emailPlan(cur); $("chaseMenu").classList.toggle("hidden", !me.is_admin || !cp.enabled); $("chaseEvery").value = chaseDays(); $("tplLink").href = "#settings=" + encodeURIComponent(cur.id); $("docDatesBtn").classList.toggle("hidden", !me.is_admin || docSec() !== sectById(cur.id));
    var hasSteps = C.stepIds(cur).length > 0;

    var conf = cur.confirmed_col && colById(cur.confirmed_col);
    var names = ["Nothing done", "Started", "About halfway", "Most steps done", conf ? conf.label : "Complete"];
  }
  function nowStampFrom(iso) {
    var d = new Date(iso); if (isNaN(d)) return "";
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  $("fView").addEventListener("change", function () { F.view = this.value; if (F.view === "ended") { F.by.__status = "ended"; byText.__status = "Ended"; } else if (F.by.__status === "ended") delete F.by.__status; render(); });
  // One line on what you're looking at, under the title.
  function renderAbout() { $("sectAbout").textContent = F.view === "ended" ? "Finished with, and kept for the record." : aboutSec(cur); }
  $("fitBtn").addEventListener("click", function () {
    var had = Object.keys(prefs.widths).length || showAll;
    showAll = false; prefs.widths = {}; savePrefs(); $("gridwrap").scrollLeft = 0; render();
    toast(had ? "Columns put back to fit." : "Columns already fit.");
  });
  everyBox($("chaseMenu"), function () { secMenu(false); });
  // Settings menu on the section: everything that isn't needed every day.
  function secMenu(open) {
    var ce = $("chaseEvery"); if (cur && ce.value !== "" + chaseDays()) { if (!open && !$("secMenu").classList.contains("hidden")) toast("Chaser days not saved."); ce.value = chaseDays(); }   // closed without Save: nothing changes
    $("chaseMenu").querySelector(".evb").classList.toggle("hidden", !(open && chaseMixed())); $("secMenu").classList.toggle("hidden", !open); $("secMenuBtn").setAttribute("aria-expanded", String(!!open)); }
  $("secMenuBtn").addEventListener("click", function () { secMenu($("secMenu").classList.contains("hidden")); });
  $("secMenu").addEventListener("click", function (e) { if (e.target.closest("#secMenu>button,#secMenu>a")) secMenu(false); });
  document.addEventListener("mousedown", function (e) { if (!e.target.closest("#secMenu,#secMenuBtn")) secMenu(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("secMenu").classList.contains("hidden")) { secMenu(false); $("secMenuBtn").focus(); } });
  $("fBatch").addEventListener("change", function () { F.batch = this.value; render(); });
  var searchTimer = null;
  $("fSearch").addEventListener("input", function () {
    var v = this.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { F.search = C.norm(v); render(); }, 150);
  });
  function searchCols() { return cols().filter(function (c) { return c.kind !== "step" && c.visible !== false; }); }
  function fillSearchIn() {
    var sc = searchCols(), want = prefs.searchIn || "";
    if (want && !sc.some(function (c) { return c.id === want; })) want = "";
    $("fSearchIn").innerHTML = '<option value="">Search everything</option>' + sc.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.label) + "</option>"; }).join("");
    $("fSearchIn").value = want;
  }
  $("fSearchIn").addEventListener("change", function () { prefs.searchIn = this.value; savePrefs(); render(); });
  $("fNewTop").addEventListener("change", function () { prefs.newTop = this.checked; savePrefs(); $("gridwrap").scrollTop = 0; render(); });
  $("fDoneLast").addEventListener("change", function () { prefs.doneLast = this.checked; savePrefs(); render(); });
  function doneLast() { return prefs.doneLast !== false && C.stepIds(cur).length > 0; }
  function visStepIds() { return cols().filter(function (c) { return c.kind === "step" && isShown(c); }).map(function (c) { return c.id; }); }
  // 5 = was complete, but the expiry date has passed (needs renewing) - shown in red and moved up.
  function bandOf(r) { var b = C.progressBand(cur, r, visStepIds()); return b === 4 && C.isExpired(cur, r) && !C.isNA(cur, r) ? 5 : b; }
  function isComplete(r) { return C.isNA(cur, r) || (bandOf(r) === 4 && !C.needsRenewal(cur, r)); }   // "Due again" isn't finished
  function dueAgain(r) { return !C.isNA(cur, r) && (bandOf(r) === 5 || (bandOf(r) === 4 && C.needsRenewal(cur, r))); }
  // "Done at bottom": an N/A row keeps its normal place, unless you chose to send it down with the finished ones.
  function naLow(r) { return !!(r.meta && r.meta.na && r.meta.na.bottom); }
  function goesLast(r) { return C.isNA(cur, r) ? naLow(r) : isComplete(r); }
  function allComplete(rows) { return rows.length > 0 && rows.every(goesLast); }
  function groupColId() { return ""; }   // no grouping: sort by any column instead
  if ($("foldAll")) $("foldAll").addEventListener("click", function () {
    prefs.folded = {};
    lastGroups.forEach(function (g) { prefs.folded[g.key] = true; });
    savePrefs(); render();
  });
  if ($("unfoldAll")) $("unfoldAll").addEventListener("click", function () { prefs.folded = {}; savePrefs(); render(); });

  // ================================================================= Filter by
  // One "Filter by" button in every tracker (the user picked this layout, 31 Dec 2026; it replaced the All / To do / Waiting / Done buttons).
  // What it offers comes from the tracker's own columns. Choices add up, show at once, and are gone when you leave the tracker.
  var ISO = /^\d{4}-\d{2}-\d{2}$/, byText = {}, byAt = "";   // the words chosen, and the field that's open in the box
  function byOn() { return Object.keys(F.by).length; }
  function landCol(sec) { return C.columnsOf(sec).filter(function (c) { return c.kind === "text" && !isContactCol(c) && (c.id === "company" || /landlord/i.test(c.label)); })[0]; }
  function mailCol(sec) { return C.columnsOf(sec).filter(function (c) { return c.kind === "text" && /e-?mail/i.test(c.id + " " + c.label); })[0]; }
  // Right to Rent has no landlord column: it's looked up by address in the sections that do (Landlord Insurance, then Licensing).
  var lands = null, landsAt = 0, landsBusy = null;
  function needLands() { return !!cur && !!colById("property") && !landCol(cur) && sections.some(function (s) { return landCol(s) && colByIdIn(s, "property"); }); }
  function loadLands() {
    if (landsBusy || (lands && Date.now() - landsAt < 60000)) return landsBusy || Promise.resolve();
    landsBusy = loadAll().then(function (all) {
      var map = {};
      sections.forEach(function (s) {
        var lc = landCol(s), mc = mailCol(s); if (!lc || !colByIdIn(s, "property")) return;
        all.records.forEach(function (r) {
          if (r.section_id !== s.id || C.isEnded(r)) return;
          var a = addrParts((r.fields || {}).property), n = String(r.fields[lc.id] || "").trim(), m = mc ? String(r.fields[mc.id] || "").trim() : ""; if (!a.line || !(n || m)) return;
          (map[a.line] = map[a.line] || []).push({ pc: a.pc, n: n, m: m });
        });
      });
      lands = map; landsAt = Date.now(); landsBusy = null;
    }, function (e) { landsBusy = null; throw e; });
    return landsBusy;
  }
  function landOf(r) {
    var a = addrParts(r.fields.property), l = ((lands || {})[a.line] || []).filter(function (x) { return x.pc === a.pc || !x.pc || !a.pc; });
    return { n: (l.filter(function (x) { return x.n; })[0] || {}).n || "", m: (l.filter(function (x) { return x.m; })[0] || {}).m || "" };
  }
  function byFields() {
    var out = [], rows = records, all = cols().filter(function (c) { return c.kind !== "step" && c.visible !== false; }), lc = landCol(cur), mc = lc && mailCol(cur), far = needLands();
    if (lc) out.push({ id: lc.id, label: "Landlord" }); else if (far) out.push({ id: "__land", label: "Landlord" });
    if (mc) out.push({ id: mc.id, label: "Landlord email", mail: true }); else if (far) out.push({ id: "__lmail", label: "Landlord email" });
    if (C.progressIds(cur).length) { out.push({ id: "__status", label: C.tenantOptional(cur) ? "Tenant status" : "Status" }); out.push({ id: "__left", label: "Outstanding" }); }
    all.filter(function (c) { return c.kind === "date" && (C.expiryCols(cur).indexOf(c) >= 0 || c.warn || c.due || /^expiry/.test(c.id)); }).forEach(function (c) {
      if (rows.some(function (r) { return ISO.test(r.fields[c.id] || ""); })) out.push({ id: c.id, label: shortLabel(c), date: "ahead" });
    });
    if (C.emailPlan(cur).enabled) out.push({ id: "__chase", label: "Chaser" });
    all.forEach(function (c) {
      if (c.kind !== "text" || c === lc || isContactCol(c) || /note|info|comment/i.test(c.id + " " + c.label)) return;
      var n = 0, d = {}; rows.forEach(function (r) { var v = C.norm(r.fields[c.id] || ""); if (v) { n++; d[v] = 1; } });
      var k = Object.keys(d).length; if (k && k * 1.3 <= n) out.push({ id: c.id, label: shortLabel(c) });   // only details that repeat are worth filtering by
    });
    all.filter(function (c) { return c.kind === "date" && !out.some(function (x) { return x.id === c.id; }); }).forEach(function (c) { if (rows.some(function (r) { return ISO.test(r.fields[c.id] || ""); })) out.push({ id: c.id, label: shortLabel(c), date: "back" }); });
    if (all.some(isContactCol)) out.push({ id: "__contact", label: "Contact details" });
    if (all.some(function (c) { return c.kind === "longtext"; })) out.push({ id: "__notes", label: "Notes" });
    if (rows.some(function (r) { return r.is_new; })) out.push({ id: "__new", label: "New" });
    return out;
  }
  function byFixed(f) {
    if (f.date === "back") return [["l30", "In the last 30 days"], ["l365", "In the last 12 months"], ["old", "More than 12 months ago"], ["next", "Still to come"], ["none", "No date"]];
    if (f.id === "__notes") return [["yes", "Has notes"], ["no", "No notes"]];
    if (f.id === "__new") return [["yes", "Came in with the latest import"]];
    if (f.date) return [["past", "Expired"], ["30", "In the next 30 days"], ["60", "In the next 60 days"], ["90", "In the next 90 days"], ["none", "No date"]];
    if (f.id === "__chase") return [["due", "Due now"], ["wait", "Not due yet"]];
    if (f.id === "__contact") return [["mail", "Has an email address"], ["nomail", "No email address"], ["nophone", "No phone number"]];
    if (f.id === "__status") return [["ours", "To do"], ["wait", "Waiting"], ["done", "Done"], ["notenant", "No tenant yet"], ["na", "N/A"], ["ended", "Ended"]];
    return null;
  }
  // What a row has for a field, as a list: it can have two emails, or several things outstanding.
  function byVals(r, id) {
    var out = [], seen = {}, put = function (t) { t = String(t || "").trim(); var k = C.norm(t); if (k && !seen[k]) { seen[k] = 1; out.push({ k: k, t: t }); } };
    if (id === "__land") put(landOf(r).n);
    else if (id === "__left") {
      if (C.isNA(cur, r) || C.isIgnored(r, rules) || C.progressGroup(cur, r) === "done") return out;
      var si = stageInfo(r), tc = C.todoCol(cur); if (si) put(si.text);
      if (tc) C.todoItems(r, tc.id).forEach(function (x) { if (!x.d) put(x.t); });
    } else {
      var mail = id === "__lmail" || isContactCol(colById(id) || { kind: "" }), v = id === "__lmail" ? landOf(r).m : (r.fields || {})[id];
      if (mail) String(v || "").split(/[;,\s]+/).forEach(function (x) { if (/@/.test(x)) put(x.toLowerCase()); }); else put(v);
    }
    return out;
  }
  function byContact(r, re) { return cols().some(function (c) { return isContactCol(c) && re.test(c.id + " " + c.label) && String(r.fields[c.id] || "").trim(); }); }
  function byMatch(r, id, v) {
    if (id === "__status") return v === "ended" ? C.isEnded(r) : v === "na" ? C.isNA(cur, r) : v === "notenant" ? C.noTenant(cur, r) : specialMatch(r, "g_" + v)   /* the same as the numbers on Home */;
    if (id === "__chase") return v === "due" ? specialMatch(r, "chase") : !C.isNA(cur, r) && C.chaseState(cur, r).state === "waiting";
    if (id === "__contact") return v === "nomail" ? !byContact(r, /mail/i) : v === "nophone" ? !byContact(r, /phone|mobile|tel/i) : byContact(r, /mail/i);
    if (id === "__new") return !!r.is_new;
    if (id === "__notes") return (v === "yes") === cols().some(function (c) { return c.kind === "longtext" && String(r.fields[c.id] || "").trim(); });
    var c = colById(id);
    if (c && c.kind === "date") {
      var x = r.fields[id] || ""; if (!ISO.test(x)) return v === "none"; if (v === "none") return false;
      if (v.indexOf("by:") === 0) return x <= v.slice(3);
      var d = daysUntil(x); if (v === "next") return d > 0; if (v === "old") return d < -365; if (v.charAt(0) === "l") return d <= 0 && d >= -v.slice(1); return v === "past" ? d < 0 : d >= 0 && d <= +v;
    }
    var l = byVals(r, id); return v === "__none" ? !l.length : l.some(function (y) { return y.k === v; });
  }
  // The choices for one field, each with how many rows it would leave given everything else that's chosen.
  function byOptions(f) {
    var fixed = byFixed(f), on = F.by[f.id], keepBy = F.by, keepView = F.view;
    if (fixed) return fixed.map(function (o) {
      F.by = Object.assign({}, keepBy); F.by[f.id] = o[0]; if (f.id === "__status") F.view = o[0] === "ended" ? "ended" : keepView === "ended" ? "active" : keepView;
      var n = records.filter(function (r) { return matchesFilters(r); }).length; F.by = keepBy; F.view = keepView;
      return { v: o[0], t: o[1], n: n };
    }).filter(function (o) { return o.n || o.v === on; });
    var seen = {}, blank = 0;
    records.forEach(function (r) { if (!matchesFilters(r, f.id)) return; var l = byVals(r, f.id); if (!l.length) blank++; l.forEach(function (x) { (seen[x.k] = seen[x.k] || { v: x.k, t: x.t, n: 0 }).n++; }); });
    var out = Object.keys(seen).map(function (k) { return seen[k]; }).sort(function (x, y) { return f.id === "__left" ? y.n - x.n : x.t.localeCompare(y.t, undefined, { numeric: true, sensitivity: "base" }); });
    if (on && on !== "__none" && !seen[on]) out.unshift({ v: on, t: byText[f.id] || on, n: 0 });
    if (f.id !== "__left" && (blank || on === "__none")) out.push({ v: "__none", t: f.id === "__land" || f.id === "__lmail" ? "Not known" : "Blank", n: blank });
    return out;
  }
  // Two steps (the user's pick): what to filter by on the left, with what's chosen under each name; its choices on the right.
  function drawBy() {
    var fs = byFields(), f = fs.filter(function (x) { return x.id === byAt; })[0], top = $("byCats").scrollTop;
    $("byCats").innerHTML = fs.map(function (x) {
      return '<button type="button" data-bc="' + esc(x.id) + '" class="' + (x === f ? "at " : "") + (F.by[x.id] ? "on" : "") + '" aria-expanded="' + (x === f) + '"><span>' + esc(x.label) + (F.by[x.id] ? "<b>" + esc(byText[x.id]) + "</b>" : "") + "</span><i>›</i></button>"; }).join("");
    $("byCats").scrollTop = top; $("byPop").classList.toggle("two", !!f); $("byClear").disabled = !byOn();
    if (!f) { $("byVals").innerHTML = ""; return; }
    var head = '<button type="button" class="linkbtn" id="byBack">‹ Back</button><div class="byh">' + esc(f.label) + "</div>";
    if (/^__l(and|mail)$/.test(f.id) && !lands) { $("byVals").innerHTML = head + '<p class="hint">Loading…</p>'; return; }
    var opts = byOptions(f), on = F.by[f.id] || "";
    $("byVals").innerHTML = head + (opts.length > 10 ? '<input type="search" id="byFind" placeholder="Type to find…" aria-label="Find" autocomplete="off">' : "") + '<div class="byopts">' + byList(f, opts) + "</div>" +
      (f.date === "ahead" ? '<label class="bydt">Expiring by <input type="text" id="byDate" data-date placeholder="--/--/----" value="' + esc(on.indexOf("by:") === 0 ? C.showDate(on.slice(3)) : "") + '"></label>' : "");
  }
  function byList(f, opts) {
    var q = C.norm($("byFind") ? $("byFind").value : "").split(" ").filter(Boolean), l = opts.filter(function (o) { var t = C.norm(o.t); return q.every(function (w) { return t.indexOf(w) >= 0; }); });
    return (F.by[f.id] ? '<button type="button" data-bv=""><span>Any</span></button>' : "") + (l.length ? l.map(function (o) { return '<button type="button" data-bv="' + esc(o.v) + '" data-t="' + esc(o.t) + '"' + (o.v === F.by[f.id] ? ' class="on"' : "") + "><span>" + (o.v === F.by[f.id] ? "✓ " : "") + esc(o.t) + "</span><i>" + o.n + "</i></button>"; }).join("") : '<p class="hint">Nothing to pick.</p>');
  }
  function byPop(open, at) {
    var p = $("byPop"); byAt = at || "";
    p.classList.toggle("hidden", !open); $("byBtn").setAttribute("aria-expanded", String(!!open)); if (!open) return;
    drawBy();
    if (needLands()) { var sec = cur; loadLands().then(function () { if (cur === sec && !p.classList.contains("hidden") && /^__l(and|mail)$/.test(byAt) && !$("byFind")) drawBy(); }, function () { toast("Couldn't look up the landlords. Close the box and try again.", true); }); }
  }
  function bySet(id, v, t) {
    if (v) { F.by[id] = v; byText[id] = t; } else delete F.by[id];
    if (id === "__status") { F.view = v === "ended" ? "ended" : F.view === "ended" ? "active" : F.view; $("fView").value = F.view; }
    $("gridwrap").scrollTop = 0; render();
  }
  function byClear() { F.by = {}; if (F.view === "ended") { F.view = "active"; $("fView").value = "active"; } $("gridwrap").scrollTop = 0; render(); if (!$("byPop").classList.contains("hidden")) drawBy(); }
  function renderByBar() {
    var n = byOn(), bar = $("byBar"); $("byBtn").classList.toggle("on", !!n); bar.classList.toggle("hidden", !n); if (!n) return;
    bar.innerHTML = byFields().filter(function (f) { return F.by[f.id]; }).map(function (f) { return '<button type="button" class="bych" data-ch="' + esc(f.id) + '" title="Click to change it">' + esc(f.label + ": " + (byText[f.id] || "")) + "</button>"; }).join("") + '<button type="button" class="linkbtn" id="byAdd">+ Add another</button><button type="button" class="linkbtn" id="byX">Clear filters</button>';
  }
  $("byBar").addEventListener("click", function (e) { var c = e.target.closest(".bych"); if (e.target.closest("#byX")) byClear(); else if (e.target.closest("#byAdd")) byPop(true); else if (c) byPop(true, c.getAttribute("data-ch")); });
  $("byBtn").addEventListener("click", function () { byPop($("byPop").classList.contains("hidden")); });
  $("byDone").addEventListener("click", function () { byPop(false); $("byBtn").focus(); });
  $("byClear").addEventListener("click", byClear);
  $("byPop").addEventListener("click", function (e) {
    var c = e.target.closest("[data-bc]"), o = e.target.closest("[data-bv]");
    if (e.target.closest("#byBack")) { byAt = ""; drawBy(); }
    else if (c) { byAt = c.getAttribute("data-bc"); drawBy(); if ($("byFind") && window.innerWidth > 640) $("byFind").focus(); }
    else if (o) { var v = o.getAttribute("data-bv"), sc = $("byVals").querySelector(".byopts").scrollTop, q = $("byFind") ? $("byFind").value : ""; bySet(byAt, v, o.getAttribute("data-t")); drawBy(); if (q && $("byFind")) { $("byFind").value = q; byRedraw(); } $("byVals").querySelector(".byopts").scrollTop = sc; }
  });
  function byRedraw() { var f = byFields().filter(function (x) { return x.id === byAt; })[0]; if (f) $("byVals").querySelector(".byopts").innerHTML = byList(f, byOptions(f)); }
  $("byPop").addEventListener("input", function (e) {
    if (e.target.id === "byFind") { byRedraw(); return; }
    if (e.target.id !== "byDate") return;
    var iso = /\d{2}\/\d{2}\/\d{4}/.test(e.target.value) ? C.parseDate(e.target.value) : null; if (!iso || F.by[byAt] === "by:" + iso) return;
    bySet(byAt, "by:" + iso, "by " + C.showDate(iso)); drawBy(); var n = $("byDate"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
  });
  document.addEventListener("mousedown", function (e) { if (!e.target.closest(".bybox,#byBar")) byPop(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("byPop").classList.contains("hidden")) { byPop(false); $("byBtn").focus(); } });

  // ================================================================= which rows, in what order
  // Rows you change stay on screen until you change the filters yourself,
  // even if the change means they no longer match (e.g. you tick the last step while filtered to "in progress").
  var stickyIds = {}, stickySig = "";
  function keep(rec) { if (rec && rec.id) stickyIds[rec.id] = true; }
  function filterSig() { return JSON.stringify([cur && cur.id, F.view, F.batch, F.search, F.step, F.only, F.special, F.by, prefs && prefs.searchIn]); }
  function visibleRecords() {
    var sig = filterSig();
    if (sig !== stickySig) { stickyIds = {}; stickySig = sig; }
    return records.filter(function (r) {
      var ok = matchesFilters(r);
      r.__kept = !ok && !!stickyIds[r.id];
      return ok || r.__kept;
    });
  }
  function matchesFilters(r, skipBy) {
    var words = F.search ? F.search.split(" ") : [];
    return (function () {
      var ign = C.isIgnored(r, rules);
      if (F.view === "active" && ign) return false;
      if (F.view === "ignored" && (!ign || C.isEnded(r))) return false;
      if (F.view === "ended" && !C.isEnded(r)) return false;
      if (F.batch && r.batch_id !== F.batch) return false;
      if (F.step && !C.stepMatches(cur, r, F.step.col, F.step.kind)) return false;
      if (F.only && F.only.indexOf(r.id) < 0) return false;
      if (F.special && !specialMatch(r, F.special)) return false;
      for (var bk in F.by) if (bk !== skipBy && !byMatch(r, bk, F.by[bk])) return false;
      if (words.length) {
        var hay = C.norm(searchKeys().map(function (k) { return searchVal(r, k); }).join(" "));
        for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return false;
      }
      return true;
    })();
  }
  function searchKeys() {
    if (prefs && prefs.searchIn) return [prefs.searchIn];
    return cols().filter(function (c) { return c.kind !== "step"; }).map(function (c) { return c.id; });
  }
  function searchVal(r, k) { var c = colById(k), v = (r.fields || {})[k] || ""; return c && c.kind === "date" ? v + " " + C.showDate(v) : k === "property" && isVacant(r) ? v + " untenanted" : k === "property" && cur && C.noTenant(cur, r) ? v + " no tenant yet" : v; }
  // Which columns the current search words were found in (for the status line).
  function matchSummary(list) {
    if (!F.search || (prefs && prefs.searchIn)) return "";
    var words = F.search.split(" "), n = {};
    list.forEach(function (r) {
      searchKeys().forEach(function (k) {
        var v = C.norm(searchVal(r, k));
        if (words.some(function (w) { return v.indexOf(w) >= 0; })) n[k] = (n[k] || 0) + 1;
      });
    });
    var parts = Object.keys(n).map(function (k) { var c = colById(k); return (c ? c.label : k) + " " + n[k]; });
    return parts.length > 1 ? "Found in: " + parts.join(" · ") + ". Pick a column beside the search box to narrow it." : "";
  }
  function highlight(html, colId) {
    if (!F.search || (prefs && prefs.searchIn && prefs.searchIn !== colId)) return html;
    F.search.split(" ").filter(Boolean).forEach(function (w) {
      var re = new RegExp("(" + esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")(?![^<]*>)", "gi");
      html = html.replace(re, '<mark class="hl">$1</mark>');
    });
    return html;
  }
  var collator = new Intl.Collator("en-GB", { numeric: true, sensitivity: "base" });
  var STAGE_ORDER = { na: "8", issue: 0, expired: 1, none: 2, wait: 3, done: 9 };
  function sortValue(r, c) {
    if (c.kind === "stage") {
      var st = C.stageOf(cur, r); if (!st) return "";
      var pos = st.step ? C.progressIds(cur).indexOf(st.left ? cur.confirmed_col : st.step.id) : 0;
      var state = st.state === "done" && C.needsRenewal(cur, r) ? "expired" : st.state;   // both kinds of Due again sort together
      return STAGE_ORDER[state] + (pos < 10 ? "0" : "") + pos;
    }
    if (c.kind === "step") {
      var s = r.steps && r.steps[c.id];
      return s ? (s.v === true ? "2" + lastContact(r, c) : "1") : "0";
    }
    var v = (r.fields && r.fields[c.id]) || "";
    return c.kind === "date" ? v : sortText(v);
  }
  // Alphabetical order ignores titles: "Mr John Smith", "Mrs & Mr Ann Lee" sort under J and A.
  var TITLE_RE = /^(?:(?:mr|mrs|ms|miss|mx|dr|prof|rev|sir|lady|master|messrs)\.?(?:\s*(?:&|and|\/)\s*)?\s+)+/i;
  function sortText(v) { return String(v || "").trim().replace(TITLE_RE, "").trim() || String(v || "").trim(); }
  // Rows stay where they are while you work. The order is worked out when you open the section, change a filter, a sort or
  // "New at top" / "Done at bottom", or press "Tidy list" - never just because something was ticked or edited, here or by a colleague.
  var rank = null, rankSig = "";
  function orderSig() { return filterSig() + JSON.stringify([prefs.sort, prefs.newTop, prefs.doneLast, prefs.groupCol]); }
  function sortRecords(list) {
    var s = orderSig();
    if (!rank || s !== rankSig) { rank = {}; rankSig = s; freshOrder(records).forEach(function (r, i) { rank[r.id] = i; }); }
    var at = function (r) { return r.id in rank ? rank[r.id] : -1; };   // a row just added shows at the top
    return list.slice().sort(function (x, y) { return at(x) - at(y); });
  }
  function tidyList() { rank = null; stickyIds = {}; render(); }
  function freshOrder(list) {
    var c = prefs.sort && (prefs.sort.col === "__stage" ? { id: "__stage", kind: "stage" } : colById(prefs.sort.col));
    if (!c) c = cols().filter(function (x) { return x.kind === "key"; })[0] || cols()[0];
    var dir = prefs.sort && prefs.sort.desc ? -1 : 1, dl = doneLast();
    return list.slice().sort(function (a, b) {
      if (prefs.newTop && a.is_new !== b.is_new) return a.is_new ? -1 : 1;
      if (dl) {
        // "Completed last" always holds - whatever you sort by, finished rows stay at the bottom.
        var ca = goesLast(a), cb = goesLast(b); if (ca !== cb) return ca ? 1 : -1;
        // In the normal order, finished-but-due-again rows also go to the top.
        if (!(prefs.sort && prefs.sort.col)) { var ea = dueAgain(a), eb = dueAgain(b); if (ea !== eb) return ea ? -1 : 1; }
      }
      var va = sortValue(a, c), vb = sortValue(b, c);
      if (!va && vb) return 1;      // blanks last
      if (va && !vb) return -1;
      return dir * collator.compare(va, vb);
    });
  }

  // Landlords: properties sharing any landlord email belong together (an email box
  // can hold several addresses, e.g. "a@x.co.uk; b@x.co.uk"). Under each landlord,
  // one sub-group per company / landlord name.
  function emailsOf(v) {
    return String(v || "").toLowerCase().split(/[;,\s\/]+/).map(function (e) { return e.trim(); })
      .filter(function (e) { return e.indexOf("@") > 0; });
  }
  function companyKey(v) {
    return C.norm(v).replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ")
      .replace(/\b(ltd|limited|llp|plc|co|company)\b/g, " ").replace(/\s+/g, " ").trim();
  }
  function mostCommon(arr) {
    var n = {}, best = "", bn = 0;
    arr.forEach(function (x) { if (!x) return; n[x] = (n[x] || 0) + 1; if (n[x] > bn) { bn = n[x]; best = x; } });
    return best;
  }
  function simpleGroups(list, colId) {
    var g = {};
    list.forEach(function (r) { var v = (r.fields[colId] || "").trim(); var k = C.norm(v) || "~"; (g[k] = g[k] || { label: v || "(blank)", rows: [] }).rows.push(r); });
    return Object.keys(g).map(function (k) { return { key: "g:" + k, label: g[k].label, extra: "", subs: [], rows: g[k].rows }; })
      .sort(function (a, b) {
        if (doneLast()) { var x = allComplete(a.rows), y = allComplete(b.rows); if (x !== y) return x ? 1 : -1; }
        return collator.compare(sortText(a.label), sortText(b.label));
      });
  }

  // ================================================================= summary panel
  function renderSummary() {
    var box = $("summary");
    var on = cur && C.stepIds(cur).length;   // every section with steps has the Summary panel
    $("sumBtn").classList.toggle("hidden", !on);
    var chip = $("stepChip");
    if (F.step) {
      var c = colById(F.step.col);
      chip.innerHTML = "Showing: " + esc(c ? shortLabel(c) : "") + " - " + { done: "done", no: "No / issue", waiting: "waiting" }[F.step.kind] + ' <button class="btn small" id="chipX">Show all</button>';
      chip.classList.remove("hidden");
      $("chipX").onclick = function () { F.step = null; render(); };
    } else { chip.classList.add("hidden"); renderChip(); }
    if (!on || !prefs.summary) { box.classList.add("hidden"); $("sumBtn").textContent = "Show totals for each step"; return; }
    $("sumBtn").textContent = "Hide totals for each step";
    var active = records.filter(function (r) { return !C.isIgnored(r, rules); });
    var sum = C.stepSummary(cur, active);
    box.classList.remove("hidden");
    box.innerHTML = '<div class="sumgrid">' + sum.map(function (s, i) {
      function n(kind, val, label) {
        var sel = F.step && F.step.col === s.id && F.step.kind === kind;
        return '<button class="sn ' + kind + (sel ? " sel" : "") + '" data-scol="' + esc(s.id) + '" data-skind="' + kind + '"' + (val ? "" : " disabled") + "><b>" + val + "</b>" + label + "</button>";
      }
      return '<div class="sumcard"><div class="st">' + esc(shortLabel(colById(s.id))) + "</div>" +
        n("waiting", s.waiting, i === 0 ? "to do" : "waiting") + n("no", s.no, "No / issue") + n("done", s.done, "done") + "</div>";
    }).join("") + '</div><div class="hint">Active ' + esc(noun()) + " only. \"Waiting\" means the step before it is done. Click a number to show just those.</div>";
  }
  $("sumBtn").addEventListener("click", function () { prefs.summary = !prefs.summary; savePrefs(); renderSummary(); });
  $("summary").addEventListener("click", function (e) {
    var b = e.target.closest("[data-scol]"); if (!b) return;
    var col = b.getAttribute("data-scol"), kind = b.getAttribute("data-skind");
    F.step = F.step && F.step.col === col && F.step.kind === kind ? null : { col: col, kind: kind };
    render();
  });

  // ================================================================= the grid
  var renderTimer = null, lastGroups = [], lastList = [];
  function renderSoon() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 60); }

  // Dates get shorter as a column gets narrower: 16/12/2026 -> 16/12/26 -> 16/12 -> (hidden)
  // Dates in the tables are always written the same way as on the ticks: 22/12/26. Pointing at one shows it in full.
  function gridDate(iso) { var d = C.showDate(iso); return /^\d\d\/\d\d\/\d{4}$/.test(d) ? d.slice(0, 6) + d.slice(8) : d; }
  // Steps show as a small chip with the step's name (tick it by clicking) and its date underneath (click to change).
  function yy(iso) { var m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + "/" + m[2] + "/" + m[1].slice(2) : ""; }
  // A step is just a tick and its date; the heading says what it is. Blank is a dash that turns into a tick box when you point at it.
  function followNote(r, c) {
    var f = isAsk(c) && chaseCol();
    if (!f) return "";
    var n = C.followCount(r, f.id), s = (r.steps && r.steps[f.id]) || null;
    if (!n && !C.stepOn(r, c.id)) return "";
    return '<button class="chased' + (n ? "" : " empty") + '" data-act="multi" data-mc="' + esc(f.id) + '" title="' + (n ? "Followed up " + n + " time" + (n > 1 ? "s" : "") + (s && s.d ? ", last on " + C.showDate(s.d) : "") + ". Click to see them or add one" : "Add a follow-up") + '">' + (n ? "chased " + (!C.stepOn(r, c.id) && s && s.d ? yy(s.d) + (n > 1 ? " <i>×" + n + "</i>" : "") : n > 1 ? "×" + n : "once") : "+ chase") + "</button>";
  }
  // Chaser bar (user's design): fills up over the section's chase period from the last email or chase. Green, orange from 75%,
  // red once a chaser is due. Gone once they've replied, and on rows that need nothing.
  function chaserBar(r, c) {
    if (!isAsk(c) || C.isIgnored(r, rules)) return "";
    var plan = C.emailPlan(cur); if (!plan.enabled) return "";
    var st = C.chaseState(cur, r, plan);
    if (st.renewal || !/^(waiting|due|escalate)$/.test(st.state) || st.since == null || !C.stepOn(r, c.id)) return "";
    var ids = C.askIds(cur).filter(function (id) { return C.stepOn(r, id); }); if (ids[ids.length - 1] !== c.id) return "";   // one bar a row
    var n = Math.max(0, st.since), p = Math.min(1, n / plan.every), days = function (x) { return x + " day" + (x === 1 ? "" : "s"); };
    var ago = "Last contacted " + (n === 0 ? "today" : days(n) + " ago") + ". ";
    var tip = ago + (p >= 1 ? "A chaser is due (you chase every " + days(plan.every) + ")." : "Chaser due in " + days(plan.every - n) + ".");
    return '<span class="cbar' + (p >= 1 ? " r" : p >= 0.75 ? " o" : "") + '" role="img" aria-label="' + esc(tip) + '" title="' + esc(tip) + '"><i style="width:' + Math.round(p * 100) + '%"></i></span>';
  }
  function multiCell(r, c) {
    var n = C.followCount(r, c.id), s = (r.steps && r.steps[c.id]) || null;
    return '<td data-col="' + esc(c.id) + '" class="stepc"><div class="tk' + (n ? " on" : "") + '"><button class="tkb" data-act="multi" title="' + (n ? n + " follow-up" + (n > 1 ? "s" : "") : "No follow-ups yet") + '. Click to see them or add one">' + (n ? "✓" : "–") + "</button>" +
      (n ? '<span class="tkd">' + (s && s.d ? yy(s.d) : "") + (n > 1 ? " ×" + n : "") + "</span>" : "") + "</div></td>";
  }
  // The date on a "Requested" chip is the last time they were contacted: the first request, a chase or a logged email, whichever is latest.
  function chaseCol() { return cols().filter(function (x) { return x.kind === "step" && x.multi && x.chaser; })[0]; }
  function lastContact(r, c) {
    var s = (r.steps || {})[c.id], own = (s && s.d) || "";
    if (!s || s.v !== true || !isAsk(c)) return own;
    var f = chaseCol(), round = (r.meta && r.meta.renewal) || 1;
    return (f ? C.followLog(r, f.id) : []).concat(((r.meta && r.meta.emails) || []).filter(function (e) { return (e.round || 1) === round; }))
      .map(function (e) { return e.d; }).filter(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || ""); }).concat(own ? [own] : []).sort().pop() || "";
  }
  function stepCell(r, c) {
    if (c.todo) return todoCell(r, c);
    if (c.multi) return multiCell(r, c);
    var s = (r.steps && r.steps[c.id]) || null;
    var v = s ? s.v : false, name = shortLabel(c);
    var plain = v === "no" && plainNo(c), idle = !v && (C.isIgnored(r, rules) || C.isNA(cur, r));   // ignored rows need nothing doing: blanks read N/A (nothing saved is changed)
    var cls = v === true ? " on" : v === "no" && !plain ? " no" : v || idle ? " na" : "";
    var mark = v === true ? "✓" : v === "na" ? "N/A" : v === "no" ? "No" : !idle && nextCls(c, v) === " nxy" ? "To do" : "–";   // only the step that's yours now stands out (user's choice)
    var last = v === true && !dateless(c) ? lastContact(r, c) : "", later = !!last && last !== (s.d || "") && !!chaseCol();   // later: the chip shows a chase, not the first request
    var date = last ? C.showDate(last) : "";
    var locked = C.isNA(cur, r) && !C.isIgnored(r, rules);
    var title = locked ? (v === true ? "Done" + (date ? " on " + date : "") + ". " : "") + "This row is N/A, so it's locked. Click N/A in the Stage column to take it off" : idle ? "Not needed - this row is " + (C.isEnded(r) ? "ended" : C.isIgnored(r, rules) ? "ignored" : "N/A") :
      v === true ? (later ? (s.d ? "First on " + C.showDate(s.d) + ", l" : "L") + "ast contacted on " + date : "Done" + (date ? " on " + date : "")) + ". Click to untick" :
      v === "no" ? (plain ? "Not yet - this isn't counted as an issue" : "Marked No - an issue to sort out") + ". Click to clear" :
      v === "na" ? "Not applicable. Click to clear" : (nextCls(c, v) === " nxy" ? "This is the next step. " : nextCls(c, v) === " nxw" ? "Waiting for this to come in. " : C.skipped(cur, r, c.id) ? "Skipped, because a later step is ticked. " : "A later step. ") + "Click to tick when it's done (today's date is filled in)";
    return '<td data-col="' + esc(c.id) + '" class="stepc"><div class="tk' + cls + nextCls(c, v) + (v === true && dateless(c) ? " nod" : "") + '"><button class="tkb" data-act="step" title="' + esc(name + ": " + title) + '" aria-label="' + esc(name + ": " + (v === true ? "done" : v ? mark : "not done")) + '">' + mark + "</button>" +
      (v === true && !dateless(c) && (date || !locked) ? '<button class="tkd' + (date ? "" : " empty") + '" data-act="' + (locked ? "step" : later ? "multi" : "sdate") + '"' + (later && chaseCol() ? ' data-mc="' + esc(chaseCol().id) + '"' : "") + ' title="' + (locked ? esc(title) : later ? "Last contacted " + date + ". Click to see every date" : date ? "Change the date" : "Add the date") + '">' + (date ? yy(last) : "Add date") + "</button>" : "") + "</div>" + chaserBar(r, c) + followNote(r, c) + "</td>";
  }
  // Outstanding: the next thing to sort out with its own tick, then "+3 more". Every row stays the same height.
  function todoCell(r, c) {
    var items = C.todoItems(r, c.id), left = C.todoLeft(r, c.id), n = items.length - left.length, idle = C.isIgnored(r, rules) || C.isNA(cur, r), h;
    if (left.length) {
      h = '<div class="tdo"><button type="button" class="tdt" data-act="todotick" title="' + esc(left[0].t) + ': click when it\'s sorted (today\'s date is saved)"><i></i><span>' + esc(left[0].t) + "</span></button>" +
        '<button type="button" class="tdm" data-act="todo" title="' + esc(items.map(function (x) { return x.t + (x.d ? " (sorted " + C.showDate(x.d) + ")" : ""); }).join("\n")) + '">' + (left.length > 1 ? "+" + (left.length - 1) + " more" : n ? n + " sorted" : "⋯") + "</button></div>";
    } else if (items.length) {
      h = '<div class="tk on"><button class="tkb" data-act="todo" title="' + esc("All sorted: " + C.todoText(r.steps[c.id])) + '">✓</button><button class="tkd" data-act="todo" title="Click to see what was sorted, or add something">' + yy(r.steps[c.id].d) + "</button></div>";
    } else {
      var ids = C.columnsOf(cur).filter(function (x) { return x.kind === "step"; }).map(function (x) { return x.id; }), prev = ids[ids.indexOf(c.id) - 1];
      var ask = !idle && prev && C.stepValue(r, prev) === true && C.progressBand(cur, r) !== 4;
      h = '<div class="tk' + (idle ? " na" : "") + (ask ? " tda" : "") + '"><button class="tkb" data-act="todo" title="Nothing outstanding. Click to add something, such as a fee to pay">' + (ask ? "+ Add" : "–") + "</button></div>";
    }
    return '<td data-col="' + esc(c.id) + '" class="stepc">' + h + "</td>";
  }
  function todoTick(rec, col, i) {
    var items = C.todoItems(rec, col.id).map(function (x) { return Object.assign({}, x); }); if (!items[i]) return;
    if (items[i].d) delete items[i].d; else items[i].d = C.todayISO();
    return saveStep(rec, col, C.todoState(items));
  }
  function todoPop(anchor, rec, col, adding) {
    var at = anchor.getBoundingClientRect(), p = openPop(anchor, '<div class="spop tdp"></div>'), box = p.querySelector(".tdp"), items = C.todoItems(rec, col.id).slice();
    function put(list) { items = list; saveStep(rec, col, C.todoState(items)); draw(); }   // works from its own list, so quick clicks never lose one
    function draw() {
      var have = {}; items.forEach(function (x) { if (!x.d) have[x.t.toLowerCase()] = 1; });
      var menu = adding || !items.length, opts = (col.options || []).filter(function (o) { return !have[o.toLowerCase()]; });
      box.innerHTML = '<div class="sp-t">' + esc(shortLabel(col)) + "</div>" +
        (items.length ? '<div class="tdl">' + items.map(function (x, i) {
          return '<div class="tdr' + (x.d ? " dn" : "") + '"><button type="button" class="tdt" data-td="tick" data-i="' + i + '" title="' + (x.d ? "Sorted. Click to put it back" : "Click when it's sorted") + '"><i>' + (x.d ? "✓" : "") + "</i><span>" + esc(x.t) + "</span>" + (x.d ? "<em>" + yy(x.d) + "</em>" : "") + '</button><button type="button" class="tdx" data-td="rm" data-i="' + i + '" title="Take this off the list. You can undo it" aria-label="Remove ' + esc(x.t) + '">Remove</button></div>'; }).join("") + "</div>" : '<p class="hint">Nothing outstanding. Pick what\'s needed:</p>') +
        (menu ? '<div class="choices tdc">' + opts.map(function (o) { return '<button type="button" class="choice" data-td="add" data-t="' + esc(o) + '">' + esc(o) + "</button>"; }).join("") + '</div><div class="tdn"><input type="text" id="tdNew" maxlength="60" placeholder="Type your own…"><button type="button" class="btn small" data-td="own">Add</button></div>' +
          (me.is_admin ? '<button type="button" class="linkbtn" data-td="list">Change this list</button>' : "") : '<button type="button" class="linkbtn" data-td="menu">+ Add</button>');
      var t = box.querySelector("#tdNew"); if (t) t.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); add(t.value); } });
      place();
    }
    function place() {   // the list grows and shrinks: keep it on the screen
      p.style.top = Math.max(10, Math.min(at.bottom + 4, window.innerHeight - p.offsetHeight - 10)) + "px";
    }
    function add(t) {
      t = String(t || "").trim(); if (!t) return;
      adding = false; put(items.concat([{ t: t }]));
    }
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-td]"); if (!b) return;
      var x = b.getAttribute("data-td"), i = +b.getAttribute("data-i");
      if (x === "tick") put(items.map(function (y, j) { return j !== i ? y : y.d ? { t: y.t } : { t: y.t, d: C.todayISO() }; }));
      else if (x === "rm") {
        var gone = items[i], n = undoStack.length; put(items.filter(function (y, j) { return j !== i; }));
        var entry = undoStack[undoStack.length - 1];
        if (gone && undoStack.length >= n) toastUndo("Removed “" + gone.t + "”.", function () {
          var k = undoStack.indexOf(entry); if (k < 0) return;   // already undone
          undoStack.splice(k, 1); renderUndo(); closePop(); entry.fn();
        });
      }
      else if (x === "add") add(b.getAttribute("data-t"));
      else if (x === "own") add(box.querySelector("#tdNew").value);
      else if (x === "menu") { adding = true; draw(); }
      else if (x === "list") { closePop(); todoListBox(col); }
    });
    draw();
  }
  function todoListBox(col) {
    var sec = cur, m = modal("What can be outstanding", '<p class="note">One on each line. This is the list you pick from. Things already on a property stay as they are.</p><textarea id="tlList" style="width:100%;min-height:180px">' + esc((col.options || []).join("\n")) + "</textarea>",
      '<button class="btn" id="tlNo">Cancel</button><button class="btn primary" id="tlOk">Save</button>');
    m.q("#tlNo").onclick = function () { m.remove(); };
    m.q("#tlOk").onclick = async function () {
      var seen = {}, list = m.q("#tlList").value.split(/\n/).map(function (x) { return x.trim(); }).filter(function (x) { var k = x.toLowerCase(); if (!x || seen[k]) return false; seen[k] = 1; return true; });
      var u = await sb.from("sections").update({ columns: sec.columns.map(function (c) { return c.id === col.id ? Object.assign({}, c, { options: list }) : c; }) }).eq("id", sec.id).select().single();
      if (u.error) return fail(u.error);
      Object.assign(sec, u.data); m.remove(); savedNow(); render();
    };
  }
  var STEP_ICONS = {
    start: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
    send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
    docs: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M12 17v-6M9.5 13.5L12 11l2.5 2.5"/>',
    fee: '<path d="M17 7a4 4 0 0 0-7 2.500c0 2 1 3 1 5S9.500 19 8 19h9"/><path d="M7 13h7"/>'
  };
  // Steps in a group: an icon each with its name. Click a blank one to tick it today; click a done one to change its date or untick it.
  function groupCell(r, g) {
    var idle = C.isIgnored(r, rules) || C.isNA(cur, r);
    return '<td class="stepsc" data-col="' + esc(g.id) + '"><div class="ics">' + g.parts.map(function (c) {
      var s = (r.steps && r.steps[c.id]) || null, v = s ? s.v : false, name = shortLabel(c), off = !v && idle;
      var cls = v === true ? " on" : v === "no" ? " no" : v || off ? " na" : "";
      var tip = name + ": " + (v === true ? "done" + (s.d ? " on " + C.showDate(s.d) : "") + ". Click to change the date or untick it" : v === "na" || off ? "not needed" + (off ? "" : ". Click to clear it") : v === "no" ? "marked No. Click to clear it" : (C.skipped(cur, r, c.id) ? "skipped" : "not yet") + ". Click to tick it");
      return '<button class="ic' + cls + nextCls(c, v) + '" data-act="icon" data-ic="' + esc(c.id) + '" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"><span class="icb">' +
        (v === "na" ? "N/A" : v === "no" ? "No" : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (STEP_ICONS[c.icon] || STEP_ICONS.start) + "</svg>") +
        '</span><span class="icl">' + esc(name.replace(/^Documents sent$/, "Documents")) + "</span></button>";
    }).join("") + "</div></td>";
  }
  // A tick column is never narrower than a tick with its date, or its heading's longest word, even if it was dragged narrower.
  function stepAsk(c) { return c.multi || (cur && isAsk(c) && cols().some(function (x) { return x.multi && x.chaser; })); }
  function stepW(c) { return c.todo ? 200 : Math.max(stepAsk(c) ? 128 : 112, wordW(c)); }

  // Same look in every section: blue icon = we have it; red crossed-out icon = missing (or ticked "Need email address").
  var ICON_PHONE = '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>';
  var ICON_MAIL = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>';
  function contactCell(r, c) {
    var flagged = c.flag && C.stepOn(r, c.flag.id);
    return '<td class="contact" data-col="__contact">' + c.parts.map(function (p) {
      var v = String((r.fields || {})[p.id] || "").trim(), mail = /mail/i.test(p.id + " " + p.label);
      var missing = !v || (mail && flagged);
      var what = mail ? "email address" : "phone number";
      var title = missing ? (mail && flagged ? c.flag.label : "No " + what) + (v ? " (saved: " + v + ")" : "") + " - click to add" : p.label + ": " + v + " - click to copy or edit";
      return '<button class="cic' + (missing ? " miss" : "") + '" data-act="contact" data-part="' + esc(p.id) + '" title="' + esc(title) + '">' +
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' + (mail ? ICON_MAIL : ICON_PHONE) + (missing ? '<path d="M21 3L3 21" stroke-width="2.4"/>' : "") + "</svg></button>";
    }).join("") + "</td>";
  }
  // The red expiry date already says it has passed; the EXPIRED label is only for when that column is hidden.
  function expiryShown() { return warnCols(cur).some(isShown); }
  function stageInfo(r) {
    var st = C.stageOf(cur, r); if (!st) return null;
    var nm = function (c) { return c ? shortLabel(c) : ""; };
    if (C.isEnded(r)) return { cls: "none", text: "Ended " + yy(r.meta.ended.on), title: endedText(r) + ". Its ticks and notes are kept.", tag: r.meta.ended.why ? '<span class="endwhy">' + esc(r.meta.ended.why) + "</span>" : "" };
    if (C.isIgnored(r, rules)) return { cls: "none", text: "N/A", title: "Ignored - nothing to do. Its ticks are kept and come back if you stop ignoring it.", tag: "" };
    var tag = r.is_new ? '<span class="stag2 new" title="Came in with the latest import">NEW</span>' : "";
    // Two separate things: Stage says where the work is, EXPIRED says the date has passed - at any stage.
    if (st.state === "na") return { cls: "none", text: "N/A", title: naText(r), tag: tag };
    if (st.noTenant) return { cls: "wait", text: "Waiting for a tenant", title: "No tenant yet. Click to add their name", tag: tag };
    if (C.isExpired(cur, r) && !expiryShown()) tag += '<span class="stag2 exp" title="The expiry date has passed">EXPIRED</span>';
    // Finished but needing doing again - whether the expiry date has passed or 10ninety lists it as due - is one label: Due again.
    if (st.state === "expired" || (st.state === "done" && C.needsRenewal(cur, r))) return { cls: "bad", text: "Renew", again: true, tag: tag,
      title: (st.state === "expired" ? "Finished, but the expiry date has passed." : "Finished, but 10ninety lists it as due again (" + C.showDate(r.meta.due_again.on) + ").") + " Click to renew it" };
    if (st.state === "done") return { cls: "done", text: "Done", title: "Every step is done", tag: tag };
    if (st.state === "issue") return { cls: "bad", text: "Issue: " + nm(st.step), title: nm(st.step) + " is marked No / issue", tag: tag };
    var yours = C.progressGroup(cur, r) !== "wait";
    return { cls: yours ? "you" : "wait", tag: tag, step: st.step.id, text: st.left ? (st.left.length > 1 ? st.left.length + " things outstanding" : st.left[0].t) : (st.state === "none" && r.meta && r.meta.renewal ? "Renewal: " : "") + stagePhrase(st.step),
      title: (yours ? "To do" : "Waiting for someone else") + ". Click to see what to do" };
  }
  // What the next step means in plain words: an instruction when it's ours to do, "Waiting for..." when it's someone else's.
  function stagePhrase(c) {
    if (c.stage) return c.stage;   // a section can set its own wording on a step
    var l = (c.label + " " + (c.short || "")).toLowerCase();
    if (/landlord emailed/.test(l)) return "Email the landlord";
    if (c.todo) return "Outstanding";
    if (/consent/.test(l)) return "Waiting for consent";
    if (/application (in progress|started)/.test(l)) return "Start application";
    if (/application submitted/.test(l)) return "Submit application";
    if (/council documents sent/.test(l)) return "Send documents";
    if (/insurance received|policy received/.test(l)) return "Waiting for documents";
    if (/licen[cs]e (received|in)/.test(l)) return "Waiting for licence";
    if (/doc(ument)?s? received|received/.test(l)) return "Waiting for documents";
    if (/confirm/.test(l)) return "Check and update 10ninety";
    if (/request|initial email|emailed|email sent|^email/.test(l)) return "Request documents";
    if (/application|applied/.test(l)) return "Submit application";
    if (/fee/.test(l)) return "Pay the fee";
    if (/saved/.test(l)) return "Save in folder";
    if (/copied/.test(l)) return "Copy to property folder";
    if (/dates entered/.test(l)) return "Enter dates on 10ninety";
    if (/10ninety/.test(l)) return "Update 10ninety";
    return "Next: " + (c.short || c.label);
  }
  function stageCell(r) {
    var si = stageInfo(r);
    return '<td class="stagec" data-col="__stage">' + (si ? '<button type="button" class="stg ' + si.cls + '" data-act="stage" aria-haspopup="true" title="' + esc(si.title) + '">' + esc(si.text) + "</button>" + (si.tag ? '<div class="stags">' + si.tag + "</div>" : "") : "") + "</td>";
  }

  // ================================================================= what each step asks of you, in plain words (Stage pop-up, Help)
  function kindOfSec(sec) {
    if (sec.import_preset === "rtr_10ninety" || /right to rent/i.test(sec.name)) return "rtr";
    if (/supplier/i.test(sec.name)) return "sup";
    if (/licen[cs]/i.test(sec.name)) return "lic";
    if (sec.import_preset === "ins_10ninety" || /insurance/i.test(sec.name)) return "ins";
    return "";
  }
  var ABOUT = {
    rtr: "Checks that every tenant has the right to rent, and shows when a check runs out.",
    ins: "Keeps an up-to-date insurance policy on file for every landlord's property.",
    sup: "Keeps an up-to-date insurance certificate on file for every supplier.",
    lic: "Follows each property's licence from the first email to the landlord until the licence arrives."
  };
  function aboutSec(sec) { return ABOUT[kindOfSec(sec)] || (C.stepIds(sec).length ? "Follows each row through its steps until it's done." : "A plain list to look things up in."); }
  function whoFor(sec) { return { rtr: "the tenant", sup: "the supplier", ins: "the landlord", lic: "the landlord" }[kindOfSec(sec)] || "them"; }
  function stepHelp(sec, c) {
    var who = whoFor(sec), k = kindOfSec(sec), p = stagePhrase(c), tick = " Then tick <b>" + esc(shortLabel(c)) + "</b>.";
    var papers = k === "rtr" ? "Right to Rent documents" : k === "ins" || k === "sup" ? "current insurance documents" : "documents";
    if (c.stage) return "Do this, then tick <b>" + esc(shortLabel(c)) + "</b>.";
    switch (p) {
      case "Request documents": return "Ask " + who + " for their " + papers + "." + tick;
      case "Waiting for documents": return "Nothing to do until " + who + " " + (who === "them" ? "send" : "sends") + " the documents. Chase if it's been a while. When they arrive, tick <b>" + esc(shortLabel(c)) + "</b>.";
      case "Check and update 10ninety": return "The documents are in. Do the check, then enter it on 10ninety." + tick;
      case "Update 10ninety": return "The documents are in. Put the new details on 10ninety." + tick;
      case "Email the landlord": return "Email the landlord about the licence." + tick;
      case "Waiting for consent": return "Nothing to do until the landlord agrees. Chase if it's been a while. When they do, tick <b>" + esc(shortLabel(c)) + "</b>.";
      case "Start application": return "The landlord has agreed. Start the application with the council." + tick;
      case "Outstanding": return "If the council still needs something, such as a fee or a document, click <b>+ Add</b> under <b>" + esc(shortLabel(c)) + "</b> and pick it. Tick each one when it's sorted.";
      case "Submit application": return "Finish the application and send it to the council." + tick;
      case "Send documents": return "Send the council any documents it asked for." + tick + (c.optional ? " If it didn't ask for any, carry on to the next step." : "");
      case "Pay the fee": return "Pay the council's fee." + tick;
      case "Waiting for licence": return "Nothing to do until the council sends the licence. When it arrives, tick <b>" + esc(shortLabel(c)) + "</b> and put in the new expiry date.";
    }
    return "Do this, then tick <b>" + esc(shortLabel(c)) + "</b>.";
  }
  // Whose turn a step is: ours, unless it's something that has to come in.
  function stepIsWait(c) { return C.isReceipt(c) || !!c.soft; }
  // Clicking the Stage says what it means and offers the next thing to do, right there.
  function stagePop(anchor, rec) {
    var si = stageInfo(rec), st = C.stageOf(cur, rec); if (!si || !st) return;
    var idle = C.isIgnored(rec, rules) || st.state === "na", again = !idle && !!si.again, c = !idle && !again ? st.step : null;
    var plan = C.emailPlan(cur), chase = chaseCol(), text = "", more = "", btns = [];
    var ask = cols().filter(function (x) { return x.kind === "step" && !x.multi && isAsk(x); })[0];
    if (idle) {
      text = esc(si.title) + (/[.]$/.test(si.title) ? "" : ".");
      if (C.isEnded(rec)) btns.push(["back", "Bring back"]);
      else if (!C.isIgnored(rec, rules)) { text += " It gets no reminders, even if an expiry date passes, and it's locked."; btns.push(["unna", "Take N/A off"], naLow(rec) ? ["naup", "Back to its normal place"] : ["nalow", "Move to the bottom with Done"]); }
    }
    else if (again) {
      text = "This was done, but " + (st.state === "expired" ? "its expiry date has passed" : "10ninety lists it as due again") + ". Start the renewal to go through the steps again. The old ticks are kept in its change history.";
      if (C.progressBand(cur, rec) === 4) btns.push(["renew", "Start renewal", 1]);
    } else if (st.state === "done") text = "Every step is done. Nothing to do.";
    else {
      var asks = isAsk(c), licence = /licen[cs]e/i.test(c.label), wait = stepIsWait(c);
      text = st.state === "issue" ? "<b>" + esc(shortLabel(c)) + "</b> is marked No, so there's a problem to sort out. Once it's sorted, tick it." : stepHelp(cur, c);
      if (wait && !licence && ask) {
        var d = lastContact(rec, ask), n = d ? daysSince(d + "T00:00:00") : null;
        if (d) more = "Last contacted " + esc(C.showDate(d)) + " (" + (n <= 0 ? "today" : n === 1 ? "yesterday" : n + " days ago") + ").";
      }
      if (plan.enabled && (asks || (wait && !licence))) {
        if (C.splitEmails(rec.fields[plan.to]).length) btns.push(["mail", asks ? "✉ Write the email" : "✉ Chase by email"]);
        else { more = (more ? more + " " : "") + "There's no email address on this row."; btns.push(["addr", "Add an email address"]); }
      }
      if (wait && !licence && chase) btns.push(["chase", "I've chased them"]);
      btns.push(["tick", "✓ Tick " + shortLabel(c), 1]);
    }
    if (!idle && st.state !== "done" || again) btns.push(["rowna", "Mark as N/A…"]);
    var p = openPop(anchor, '<div class="spop"><div class="sp-t">' + esc(si.text) + '</div><p>' + text + "</p>" + (more ? '<p class="hint">' + more + "</p>" : "") +
      (btns.length ? '<div class="sp-b">' + btns.map(function (b) { return '<button type="button" class="btn small' + (b[2] ? " primary" : "") + '" data-sp="' + b[0] + '">' + esc(b[1]) + "</button>"; }).join("") + "</div>" : "") + "</div>");
    p.addEventListener("click", function (e) {
      var b = e.target.closest("[data-sp]"); if (!b) return;
      var x = b.getAttribute("data-sp"); closePop();
      if (x === "tick") saveStep(rec, c, { v: true, d: C.todayISO() });
      else if (x === "mail") mailMenu(anchor, cur, [rec]);
      else if (x === "addr") contactPop(anchor, rec, colById(plan.to));
      else if (x === "chase") multiPop(anchor, rec, chase);
      else if (x === "renew") startRenewals([rec]);
      else if (x === "back") bringBack([rec]);
      else if (x === "rowna") naRows([rec]);
      else if (x === "unna") undoNA([rec]);
      else if (x === "nalow" || x === "naup") placeNA([rec], x === "nalow");
    });
  }

  // ================================================================= Help
  var SAMPLES = [["you", "Request documents", "Blue dot: your turn", "The next step is yours. Click it to see what to do."],
    ["wait", "Waiting for documents", "Amber dot: waiting", "You've done your part and someone else needs to reply. Chase if it's been a while."],
    ["done", "Done", "Green dot: finished", "Every step is ticked. Nothing to do until it expires."],
    ["bad", "Renew", "Red dot: needs sorting", "It was finished but has run out. Start the renewal when you're ready."],
    ["none", "N/A", "Grey row: not needed", "Nothing to do on this row."]];
  var KEY_MORE = [['<span class="tk on nod hk"><span class="tkb">✓</span></span>', "A tick with no date", "It's done. Either no date is needed, or none was put in. Point at it: if it needs one, it says Add date."],
    ['<span class="stag2 new">NEW</span>', "New", "It came in with the latest import."],
    ['<span class="hint">chased ×2</span>', "Chased", "How many times you've chased them. Click it to see the dates."],
    ['<span class="cbar o" style="margin:0"><i style="width:80%"></i></span>', "Chaser bar", "Time since you last emailed or chased. Green, then orange when it's nearly time, then red when a chaser is due."],
    ['<span class="hint">+3 more</span>', "More outstanding", "Other things this licence still needs. Click it to see them all."]];
  function keyHTML(more) {
    return '<div class="hkey">' + SAMPLES.map(function (x) { return '<div><span class="stg ' + x[0] + '">' + x[1] + "</span></div><div><b>" + x[2] + "</b><br>" + x[3] + "</div>"; }).join("") +
      '<div><b class="xd">09/12/26</b><br><b style="color:#1f7a45">09/12/27</b></div><div><b>Expiry dates</b><br>Green is still in date. Red has passed.</div><div><span class="tk nxy hk">To do</span></div><div><b>The steps along the row</b><br><b>To do</b> is the step to do now. A green tick means done, with the date if there is one. A dash means not yet, waiting for someone to reply, or skipped.</div>' + (more ? KEY_MORE.map(function (x) { return "<div>" + x[0] + "</div><div><b>" + x[1] + "</b><br>" + x[2] + "</div>"; }).join("") : "") + "</div>";
  }
  function flowHTML(sec) {
    var st = C.columnsOf(sec).filter(function (c) { return c.kind === "step" && (!c.chaser || c.todo) && !isNoEmailStep(c); });
    return '<ol class="hflow">' + st.map(function (c) { var w = stepIsWait(c); return '<li class="' + (w ? "wait" : "you") + '"><b>' + esc(stagePhrase(c)) + "</b>" + (c.optional || c.todo ? ' <span class="hint">(only if asked)</span>' : "") + "<div>" + stepHelp(sec, c) + "</div></li>"; }).join("") + "</ol>";
  }
  function showSecHelp() {
    var m = modal("Help: " + cur.name, "<p>" + esc(aboutSec(cur)) + " Each " + esc(oneNoun(1)) + " has its own row" + (C.stepIds(cur).length ? ", and these are the steps it goes through:</p>" + flowHTML(cur) : ".</p>") +
      "<h4>What the colours mean</h4>" + keyHTML(), '<a class="btn" href="#help" data-nav id="shFull">All help</a><button class="btn primary" id="shOk">Close</button>');
    m.q("#shOk").onclick = function () { m.remove(); };
    m.q("#shFull").addEventListener("click", function () { m.remove(); });
  }
  var STARTER = [["Click a number on Home", "<b>To do</b> is your turn. <b>Waiting</b> is for someone else to reply. <b>Done</b> has nothing left to do. Click a number to see just those rows."],
    ["Click the row's Stage", "It tells you what to do, and can write the email for you."],
    ["Tick it when it's done", "The row moves on to its next step by itself. Ticked by mistake? Click it again."]];
  function starterHTML() { return '<ol class="hstart">' + STARTER.map(function (x) { return "<li><div><b>" + x[0] + "</b><div>" + x[1] + "</div></div></li>"; }).join("") + "</ol>"; }
  // Every question is a fold: [question, answer, extra words the search should find it by].
  var HELP = [
    ["Every day", [
      ["Where do I start each day?", "On <b>Home</b>. Click a number under <b>To do</b> to see the rows that need you. Click a row's <b>Stage</b> and it tells you what to do. Then look at <b>Needs attention</b> at the bottom of Home.", "morning begin daily"],
      ["Find a tenant, property, landlord or supplier", "Type in the search bar at the top of <b>Home</b>. It looks in every tracker and shows which one each result is in. Click a result to open that row. Each tracker also has its own search, at the top right.", "search look up where"],
      ["Show only some rows (filter)", "In any tracker, click <b>Filter by</b> at the top left. Pick what to filter by, such as Landlord, Status, Outstanding or Expiry date, then pick from its choices. For <b>Expiry date</b> you can also type a date to see everything expiring by then. To combine them, pick another, such as one landlord and <b>Expired</b>. The number beside each choice is how many rows it leaves. What you picked shows above the table, with <b>Clear filters</b> to see everything again. Filters also clear when you leave the tracker.<br>Right to Rent looks up the landlord by address in Landlord Insurance and Licensing. <b>Not known</b> means the address isn't in either.", "filter by narrow only show council landlord stage expiry document type month sort"],
      ["What do the numbers on Home mean?", "<b>To do</b> is your turn. <b>Waiting</b> is for someone else to reply. <b>Done</b> has nothing left to do. Each row is in one of those three. <b>Progress</b> is how much of the tracker is Done.<br><b>Expired</b> is separate. It counts every row whose expiry date has passed, finished or not, so those rows are also in To do or Waiting.", "count percent progress bar columns"],
      ["What is Needs attention?", "Things GWt found that may need you: rows that have expired, rows that run out soon, possible duplicates, email addresses that look wrong, and ticks with a missing date. <b>Show</b> opens exactly those rows. It hides itself when there's nothing to say.", "worth checking warning problem"],
      ["See only the rows that need me", "Open a tracker, click <b>Filter by</b>, and set the status to <b>To do</b>. <b>Clear filters</b> brings every row back. Or click the number under <b>To do</b> on Home.", "filter status buttons"]
    ]],
    ["Steps and dates", [
      ["Tick or untick a step", "Click it once to mark it done with today's date. Click it again to clear it.", "complete mark finish"],
      ["Change the date on a tick", "Click the date and type or pick another. If a tick has no date, point at it and click <b>Add date</b>. <b>On 10ninety</b> never needs a date, so it only shows a tick.", "wrong date missing no date"],
      ["Say which document a tenant gave", "In Right to Rent, point at the row's <b>Expiry date</b> and click <b>+ document</b> under it. Pick UK passport, Share code or another, or type your own. If that document has a default expiry date, it's filled in for you (<b>UK passport</b> starts with 31/12/2036, the latest date 10ninety allows). If the row already has a different date, it asks before changing it. Otherwise, put in the date it runs out.", "passport share code birth certificate visa evidence type 2036"],
      ["Set a default expiry date for each document", "Open Right to Rent, click <b>Settings</b> at the top right, then <b>Default expiry dates</b>. Type a date beside each document and click <b>Save</b>. From then on, picking that document fills in its date. Leave one blank to be asked each time. Tenants already entered don't change. Only admins can change these.", "document passport share code automatic fill 2036 preset"],
      ["Skip a step that isn't needed", "Leave it blank and tick a later one. The row carries on from there.", "miss blank"],
      ["Change an expiry date, a note or a name", "Click it in the table, change it, and press Enter. A blank date says <b>Add date</b> when you point at it. In notes, press Ctrl+Enter. Esc closes the box without saving.", "edit correct typo"],
      ["How do I know what I can click?", "Point at it. Anything you can click turns pale blue. If it doesn't, there's nothing to click.", "hover highlight mouse"],
      ["Undo a mistake", "Press <b>Undo</b> at the bottom right of the table, or Ctrl+Z. It can go back several steps, until you close or reload GWt. For anything older, look in <b>Change history</b> to see what it was before.", "wrong reverse back accident"],
      ["What does On 10ninety mean?", "That you've entered it on 10ninety as well. It's the last step, so ticking it makes the row Done. In Right to Rent it also fills in who checked and the date, if those are blank.", "last step confirmed finished"],
      ["Note a fee or document a licence still needs", "In Licensing, click <b>+ Add</b> under <b>Outstanding</b> and pick it, or type your own. The property goes on your to-do list. Tick each thing when it's sorted. <b>+3 more</b> opens the full list.", "pay fee send documents council"]
    ]],
    ["Emails and chasing", [
      ["Email someone", "Click the row's <b>Stage</b>, then <b>Write the email</b>, or click the envelope under <b>Contact</b>. Pick a template and Outlook opens with the email written. Send it from there, then answer <b>Yes</b> at the bottom of the tracker so the date is recorded.", "outlook template send write"],
      ["Chase someone who hasn't replied", "Click <b>Filter by</b> and set the status to <b>Waiting</b>, or set <b>Chaser</b> to <b>Due now</b>. Then click a row's <b>Stage</b>. It shows when they were last contacted. Click <b>Chase by email</b>, or <b>I've chased them</b> if you phoned. The row then shows how many times you've chased.", "reminder follow up phone call"],
      ["What is the bar under an emailed step?", "It shows how long you've been waiting for a reply. It starts <b>green</b> on the day you email, turns <b>orange</b> three quarters of the way to your next chaser, and <b>red</b> when a chaser is due. Chasing them starts it again, and it goes once they've replied. Point at it to see the days.", "progress colour green orange red chaser due waiting"],
      ["Make a table fit my screen", "It fits by itself on any screen, in every tracker. If some columns don't fit, the line under the table says how many are hidden, and <b>Show them</b> brings them back with a sideways scroll. If you've dragged a column wider, click <b>Snap columns to fit</b> at the bottom right.", "scroll bar sideways width small laptop hidden missing column snap resize"],
      ["Change how long before a chaser is due", "Open any tracker, click <b>Settings</b> at the top right, and change the number of days under <b>Chasers</b>. Click <b>Save</b>, or <b>Cancel</b> to leave it as it was. It's also in <b>Settings</b> in the side menu, under <b>Everything</b>. It's one number for every tracker and for everyone. Only admins can change it.", "period days setting bar often save cancel"],
      ["Email a landlord about several properties at once", "Click <b>⋯</b> on one of their rows, then <b>One email for all of this landlord's properties</b>. Or tick the rows you want and click <b>Email</b> in the bar that appears.", "bulk many group"],
      ["Outlook didn't open, or the email is empty", "A long email is copied instead of filled in: press Ctrl+V in Outlook. If Outlook doesn't open at all, check that Outlook is your computer's default email app.", "not working blank paste mailto"],
      ["Add or change an email address or phone number", "Click the envelope or the phone under <b>Contact</b>. A line through it means there isn't one saved yet.", "contact missing crossed"],
      ["Change the wording of an email", "Open the tracker, click <b>Settings</b> at the top right, then <b>Email templates</b>. Pick the email, change it and save. The name, property and dates fill themselves in. You can also click <b>Settings</b> in the side menu, then the tracker.", "template edit text"]
    ]],
    ["Renewals and expiry dates", [
      ["When does a row say Renew?", "When it was finished and its expiry date has passed. Up to and including that date it stays <b>Done</b>, and the date stays green.", "due again expired red rule"],
      ["What about ones that run out soon?", "Home lists the finished ones under <b>Needs attention</b>, as <b>run out in the next 60 days</b>. You can change the 60 days in <b>Settings</b>, under <b>Expiring soon</b>. They stay Done until the date passes. To start early, click <b>⋯</b> on the row, then <b>Start renewal</b>.", "expiring 60 days early"],
      ["Renew something that has expired", "Click the red <b>Renew</b>, then <b>Start renewal</b>. The steps start again. The old ticks are kept in the row's change history. Put in the new expiry date when you have it.", "again restart"],
      ["Why is Expired higher than the number to renew?", "Expired counts every row past its date. Some of those are already being worked on, so they show their next step instead of Renew.", "count different mismatch numbers"]
    ]],
    ["Adding, ending and N/A", [
      ["Add one by hand", "Open the tracker and click <b>+ Add</b> at the top right.", "new create property tenant supplier"],
      ["Add a property that has no tenant yet", "In Right to Rent, click <b>+ Add tenant</b> and leave <b>Tenant</b> blank. It reads <b>No tenant yet</b> and isn't on your to-do list. Click those words to add the name later. If nobody is coming, click <b>⋯</b>, then <b>Mark as untenanted</b>.", "empty vacant untenanted"],
      ["Say nothing is needed for a whole row", "Click its <b>Stage</b>, then <b>Mark as N/A…</b>. The row goes grey and gets no reminders, even if an expiry date passes. The reason goes into its notes. If you already have the document, don't use N/A: tick it as done and put in the expiry date.", "not applicable not needed grey"],
      ["Why can't I change anything on a grey row?", "The row is N/A, so it's locked. Click <b>N/A</b> under Stage, then <b>Take N/A off</b>.", "locked tick step date edit remove n/a undo"],
      ["Take out a tenant or property that has left", "Click <b>⋯</b> at the start of the row, then <b>End…</b>. Its ticks and notes are kept. If you choose <b>Property no longer managed</b>, it also offers that property's rows in the other trackers.", "moved out leave remove"],
      ["Get back something I ended", "Click <b>Filter by</b> and set the status to <b>Ended</b>. Click <b>⋯</b> on the row, then <b>Bring back from Ended</b>.", "restore return"],
      ["What's the difference between N/A, End, Ignore and Delete?", "<b>N/A</b>: still here, but nothing is needed. It stays in the list.<br><b>End</b>: finished with, such as a tenant who left. It's kept under Ended.<br><b>Ignore</b>: hides a row that shouldn't be tracked, even if 10ninety sends it again.<br><b>Delete</b>: only for a row added by mistake.", "remove hide which"]
    ]],
    ["10ninety sync and imports", [
      ["Bring in the latest from 10ninety", "Go to Home and click <b>Sync now</b>. The page shows the steps. After the first time it's only: open 10ninety, click <b>Sync to GWt</b> on your bookmarks bar, and wait about a minute. Then click <b>Review and import</b> for each tracker.", "update refresh bookmark"],
      ["Set up the sync on a new computer", "Click <b>Sync now</b> on Home. Press Ctrl+Shift+B to show your bookmarks bar, then drag the blue <b>Sync to GWt</b> button onto it. You do this once on each computer.", "bookmark first time install"],
      ["Is it safe? What can a sync change?", "Nothing is saved until you click <b>Import</b>. You see every change first, each with its own tick box. 10ninety itself is never changed.", "overwrite lose data"],
      ["What do I tick in the review?", "New rows, blanks being filled in and later expiry dates start ticked. Anything that would replace something you already have, or bring in an earlier date, starts unticked, so tick it only if 10ninety is right. If you're not sure, leave it unticked and it stays as it is.", "import preview choose"],
      ["It says a row might already be here", "10ninety's name or address is close to one you have, but not the same. Choose <b>Same as…</b> if it's the same one, or <b>Add as a new</b> if it isn't. <b>Skip for now</b> adds nothing.", "duplicate match"],
      ["What does the red dot on a tracker mean?", "It's due a fresh sync from 10ninety. The dot goes once you've imported.", "side menu due"],
      ["Import a file instead of syncing", "Open the tracker, click <b>Settings</b> at the top right, then <b>Import a file…</b>. It shows how to export the file from 10ninety, and you review it in the same way.", "excel csv upload xls"]
    ]],
    ["Lists, columns and pages", [
      ["Sort the list", "Click a column heading. Click it again to reverse the order, and a third time to go back to normal.", "order a-z"],
      ["See more or fewer rows on a page", "Change <b>Rows per page</b> at the bottom of a tracker. That lasts until you open a tracker again. To keep it, click <b>Make this my default</b> beside it.", "20 50 100 all"],
      ["A row or a column is missing", "Click <b>Clear filters</b> above the table if you see it, clear the search box, and click <b>Show all</b> if you see it. The row may also be on another page, or it may be ended (<b>Filter by</b>, then the status <b>Ended</b>) or ignored (bottom left). For columns, click <b>Settings</b>, then <b>Show or hide columns</b>.", "can't find disappeared gone hidden"],
      ["Update several rows at once", "Tick the boxes at the start of the rows. A bar appears with everything you can do to them together.", "bulk many select"],
      ["Two rows look like the same one", "Click <b>Settings</b> at the top right of the tracker, then <b>Possible duplicates</b>. It shows each pair side by side so you can choose what to keep.", "duplicate merge double"],
      ["Get a copy in Excel", "Open the tracker, click <b>Settings</b>, then <b>Export to Excel</b>.", "download spreadsheet print"]
    ]],
    ["History, people and problems", [
      ["See who changed something", "Click <b>⋯</b> then <b>Change history</b> for one row, or <b>Change history</b> in the side menu for everything.", "who when log audit"],
      ["Leave a message for the team on a row", "Click <b>⋯</b>, then <b>Comments</b>.", "note comment colleague"],
      ["Who can see the trackers?", "Only people an admin has added. Admins add people in <b>Settings</b> in the side menu, and they get an email to set a password.", "staff user invite access login"],
      ["I've forgotten my password", "On the sign-in page, click <b>Forgotten your password?</b>", "login reset sign in"],
      ["Something looks wrong or won't load", "Press Ctrl+F5 to reload the page. If it says it couldn't reach the server, check your internet connection. Your changes are safe once it says <b>Saved</b> at the bottom right.", "error broken stuck slow blank"],
      ["Are there backups?", "Yes, a full copy is taken every night and the last 30 are kept. Admins can also download one from <b>Settings</b> in the side menu.", "lost restore copy"]
    ]]
  ];
  function helpItem(x) { return '<details class="hfold hq" data-w="' + esc(x[2] || "") + '"><summary><span class="ft">' + esc(x[0]) + '</span></summary><div class="fbody">' + x[1] + "</div></details>"; }
  function showHelp() {
    showView("help");
    $("page").innerHTML = '<div class="page helppage"><h1>Help</h1><div class="bigsearch"><input type="search" id="hpQ" placeholder="Search help, such as “renew” or “chase”" aria-label="Search help" autocomplete="off"></div>' +
      '<p class="hint hidden" id="hpNone">No answer for that. Try one shorter word, such as “date” or “email”.</p>' +
      '<div class="hgrp" data-plain><h2>How GWt works</h2><p class="sub">Each tracker is a list. Every row goes through a few steps, and the tracker shows whose turn it is.</p>' + starterHTML() + "</div>" +
      '<div class="hgrp ref"><h2>What the colours and words mean</h2><div class="hbox">' + keyHTML(true) + "</div></div>" +
      '<div class="hgrp ref"><h2>The trackers, step by step</h2><div class="hsecs">' + sections.map(function (s) {
        return '<details class="hfold hq"><summary><span class="ft">' + tileHTML(s) + "<span>" + esc(s.name) + '<small>' + esc(aboutSec(s)) + '</small></span></span></summary><div class="fbody">' + flowHTML(s) + '<a class="btn small" href="' + sectHref(s.id) + '" data-nav>Open ' + esc(s.name) + "</a></div></details>";
      }).join("") + "</div></div>" + HELP.map(function (g) { return '<div class="hgrp"><h2>' + esc(g[0]) + '</h2><div class="hsecs">' + g[1].map(helpItem).join("") + "</div></div>"; }).join("") + "</div>";
    $("pageView").scrollTop = 0;
    $("hpQ").addEventListener("input", function () { filterHelp(this.value); });
  }
  // Only the answers with every word you typed. Little words are left out, so a whole question works too.
  var SMALL = /^(a|an|the|i|my|me|is|it|its|do|does|did|to|of|on|in|for|and|or|how|what|whats|why|when|where|can|cant|mean|means|this|that|if|with)$/;
  function findWords(q) { return C.norm(q).replace(/[^a-z0-9\/ ]+/g, "").split(/\s+/).filter(Boolean); }
  function filterHelp(q) {
    var w = findWords(q), page = $("page"), n = 0; w = w.filter(function (x) { return !SMALL.test(x); });
    var has = function (t) { t = findWords(t).join(" "); return w.every(function (x) { return t.indexOf(x) >= 0; }); };
    page.querySelectorAll(".hq").forEach(function (d) { var on = !w.length || has(d.hasAttribute("data-w") ? d.textContent + " " + d.getAttribute("data-w") : d.querySelector("summary").textContent); d.classList.toggle("hidden", !on); if (on) n++; });
    var key = page.querySelector(".hkey").children;
    for (var i = 0; i + 1 < key.length; i += 2) { var on = !w.length || has(key[i].textContent + " " + key[i + 1].textContent); key[i].classList.toggle("hidden", !on); key[i + 1].classList.toggle("hidden", !on); if (on) n++; }
    page.querySelectorAll(".hgrp").forEach(function (g) { g.classList.toggle("hidden", !!w.length && (g.hasAttribute("data-plain") || !g.querySelector(".hq:not(.hidden),.hkey>div:not(.hidden)"))); });
    var asked = [].filter.call(page.querySelectorAll(".hq[data-w]:not(.hidden)"), function (d) { return has(d.querySelector("summary").textContent); });   // the question itself has the words
    page.querySelectorAll(".hq").forEach(function (d) { d.open = !!w.length && !d.classList.contains("hidden") && (n <= 3 || (!!asked.length && asked.length <= 3 && asked.indexOf(d) >= 0)); });
    page.querySelector(".helppage").classList.toggle("finding", !!w.length);   // answers first, then the colours and trackers
    $("hpNone").classList.toggle("hidden", !w.length || n > 0);
  }
  function subLine(r, c) {
    var v = String((r.fields || {})[c.id] || "");
    return '<div class="subl' + (v ? "" : " empty") + '" data-sub="' + esc(c.id) + '" title="' + esc(v || "Add " + shortLabel(c).toLowerCase()) + '">' + (v ? highlight(esc(v), c.id) : "+ " + esc(shortLabel(c).toLowerCase())) + "</div>";
  }
  // Untenanted: only shown where each row is a tenant (Right to Rent). Other sections may still hold the mark, but don't show it (user's choice).
  function isVacant(r) { return !!(r.meta && r.meta.untenanted) && !!cur && C.noTenant(cur, r); }
  async function setVacant(rec, on) {
    var n = await patchEach([rec], function (r) { var meta = Object.assign({}, r.meta); if (on) meta.untenanted = { on: C.todayISO(), by: me.email }; else delete meta.untenanted; return { ignored: r.ignored, meta: meta }; }, on ? "untenanted" : "tenanted");
    if (n) toastUndo(on ? "Marked as untenanted" : "No longer marked as untenanted", doUndo);
  }
  function textCell(r, c, first) {
    var raw = (r.fields && r.fields[c.id]) || "";
    var v = c.kind === "date" ? gridDate(raw) : raw;
    var cls = "txt" + (c.kind === "key" ? " key" : "") + (c.kind === "longtext" ? " long" : "") + (c.kind === "date" && c.auto_from ? " auto" : "");
    var badge = "";
    if (first && C.progressIds(cur).length) {
      // Sections with steps: NEW / DUE AGAIN / EXPIRED all live in the Stage column.
      if (F.view !== "active" && F.view !== "ended" && C.isIgnored(r, rules)) badge += '<span class="badge ign">' + (C.isEnded(r) ? "ENDED" : "IGNORED") + "</span>";
    } else if (first) {
      // One label for every row whose expiry date has passed, whatever its history.
      if (C.isExpired(cur, r) && !expiryShown()) badge += '<span class="badge exp" title="The expiry date has passed - needs renewing">EXPIRED</span>';
      else if (r.meta && r.meta.renewal && !Object.keys(r.steps || {}).length) badge += '<span class="badge renew" title="Started again for renewal - previous rounds are in Change history">RENEWAL' + (r.meta.renewal > 2 ? " " + r.meta.renewal : "") + "</span>";
      else if (C.needsRenewal(cur, r)) badge += '<span class="badge due" title="Finished, but 10ninety lists it as due again (' + esc(C.showDate(r.meta.due_again.on)) + '). Start the renewal from the ⋯ menu when you\'re ready.">DUE AGAIN</span>';
      else if (r.is_new) badge += '<span class="badge">NEW</span>';
      if (F.view !== "active" && F.view !== "ended" && C.isIgnored(r, rules)) badge += '<span class="badge ign">' + (C.isEnded(r) ? "ENDED" : "IGNORED") + "</span>";
    }
    var none = c.id === "name" && C.noTenant(cur, r) && !isVacant(r) ? '<span class="vac" title="Click to add the tenant\'s name">No tenant yet</span>' : "";
    var vac = first && isVacant(r) ? '<button type="button" class="vac" data-act="vac" title="No tenant at the moment (marked ' + esc(C.showDate(r.meta.untenanted.on)) + '). Click once it\'s let to remove this">Untenanted</button>' : "";
    if (c.kind === "date") {
      var exp = dateWarn(c, raw);
      if (exp) v = '<span style="color:' + exp.color + ';font-weight:600" title="' + exp.title + '">' + esc(v) + "</span>";
      else v = esc(v);
    } else v = highlight(esc(v), c.id);
    return '<td class="' + cls + (first ? " sticky" : "") + '" style="' + (first ? "left:" + MENU_W + "px;" : "") + '" data-col="' + esc(c.id) + '" title="' + esc(c.kind === "date" ? C.showDate(raw) : raw) + '">' + (c.sub ? badge : "") + "<div class=\"mainl\">" + (c.sub ? "" : badge) + (v || none + vac || (c.kind === "date" && !c.auto_from ? '<span class="addd">Add date</span>' : "&nbsp;")) + "</div>" + (c.sub ? subLine(r, c.sub) : "") + (v ? none + vac : "") + "</td>";
  }
  // Expiry: green while in date, red once passed (user's choice: no amber for expiring soon). Inspections: red or plain
  function dateWarn(c, iso) {
    if (c.due && /^\d{4}-\d{2}-\d{2}$/.test(iso || "")) {
      var dd = (new Date(iso + "T00:00:00") - new Date(C.todayISO() + "T00:00:00")) / 86400000;
      if (dd < 0) return { color: "#b42318", title: "Overdue" };
      if (dd <= 14) return { color: "inherit", title: "Due within 2 weeks" };
      return { color: "inherit", title: "Not due yet" };
    }
    if (!(c.warn || c.id === "expiry") || !/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return null;
    var days = (new Date(iso + "T00:00:00") - new Date(C.todayISO() + "T00:00:00")) / 86400000;
    if (days < 0) return { color: "#b42318", title: "Expired" };
    if (days <= 30) return { color: "#1f7a45", title: "In date, expires within 30 days" };
    return { color: "#1f7a45", title: "In date" };
  }

  var nextStep = null;   // the row being drawn: its next step, and whose turn it is
  function nextCls(c, v) { return nextStep && nextStep.id === c.id && v !== true && v !== "na" ? " " + nextStep.cls : ""; }
  function rowHTML(r, shown) {
    var nx = stageInfo(r); nextStep = nx && nx.step ? { id: nx.step, cls: nx.cls === "wait" ? "nxw" : "nxy" } : null;
    var band = bandOf(r);
    // Colour shows progress only (a finished row stays green even once it has expired); the EXPIRED label says it has expired.
    var bg = "#fff";   // the Stage column says where each row is; rows stay white
    var firstText = shown.filter(function (c) { return c.kind !== "step" && c.kind !== "steps" && c.kind !== "contact" && c.kind !== "stage"; })[0];
    var cc = commentCounts[r.id] || 0;
    var rc = [picked[r.id] ? "picked" : "", C.isNA(cur, r) ? "narow" : ""].filter(Boolean).join(" ");   // nothing needed: the whole row is grey
    return '<tr data-id="' + esc(r.id) + '"' + (rc ? ' class="' + rc + '"' : "") + ' style="background:' + bg + '">' +
      '<td class="menu"><input type="checkbox" class="selbox" data-act="sel"' + (selected[r.id] ? " checked" : "") + ' aria-label="Select row">' +
      '<button class="rowmenu" data-act="menu" title="More options">⋯</button>' +
      (cc ? '<button class="cmt" data-act="cmt" title="' + cc + ' comment' + (cc > 1 ? "s" : "") + '"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M4 4h16v12H8l-4 4z"/></svg>' + cc + "</button>" : "") + "</td>" +
      shown.map(function (c) { return c.kind === "step" ? stepCell(r, c) : c.kind === "steps" ? groupCell(r, c) : c.kind === "contact" ? contactCell(r, c) : c.kind === "stage" ? stageCell(r) : textCell(r, c, c === firstText); }).join("") + "</tr>";
  }

  var aiSearch = { key: "", ids: null }, freshView = false, picked = {};
  // Typo-tolerant search: every word you typed must be close to a word in the row (e.g. "clarety windws" -> Clarity Windows).
  function fuzzyIds(q) {
    var words = C.norm(q).split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 2; });
    if (!words.length) return [];
    var scored = [];
    records.forEach(function (r) {
      var toks = C.norm(searchKeys().map(function (k) { return searchVal(r, k); }).join(" ")).split(/[^a-z0-9]+/).filter(Boolean);
      if (!toks.length) return;
      var total = 0;
      for (var i = 0; i < words.length; i++) {
        var w = words[i], best = 0;
        for (var j = 0; j < toks.length; j++) {
          var x = toks[j];
          var s = x === w ? 1 : (/^\d/.test(w) || /^\d/.test(x)) ? 0 : x.indexOf(w) === 0 && w.length >= 3 ? 0.95 : C.seqRatio(w, x);
          if (s > best) best = s;
          if (best === 1) break;
        }
        if (best < (w.length <= 4 ? 0.8 : 0.72)) return;   // numbers must match exactly; other words can have small typos
        total += best;
      }
      scored.push({ id: r.id, s: total / words.length });
    });
    return scored.sort(function (a, b) { return b.s - a.s; }).slice(0, 10).map(function (x) { return x.id; });
  }
  async function runAiSearch(key, q) {
    aiSearch = { key: key, ids: null };
    var sec = cur, vec = await aiEmbed([q]);
    if (aiSearch.key !== key) return;
    if (!vec || !vec[0]) { aiSearch.ids = []; render(); return; }
    var r = await sb.rpc("ai_nearest", { p_section: sec.id, p_vec: vec[0], p_k: 15 });
    if (aiSearch.key !== key) return;
    var digits = (q.match(/\d+[a-z]?/gi) || []).map(function (d) { return d.toLowerCase(); });
    aiSearch.ids = (r.data || []).filter(function (h) {
      if (h.similarity < 0.82) return false;
      var rec = byId[h.record_id]; if (!rec) return false;
      if (!digits.length) return true;
      var txt = " " + aiText(sec, rec.fields).replace(/[^a-z0-9]+/g, " ") + " ";
      return digits.every(function (d) { return txt.indexOf(" " + d + " ") >= 0; });   // numbers you typed must really be there
    }).slice(0, 8).map(function (h) { return h.record_id; });
    if (cur === sec) render();
  }
  function headLab(c, sortCol) {
    var fixed = c.kind === "contact" || c.kind === "steps";
    return '<span class="lab' + (sortCol === c.id ? "" : " off") + '"' + (fixed ? "" : ' data-act="sort" data-sort="' + esc(c.id) + '"') + ' title="' + esc(c.label) + (fixed ? "" : " - click to sort (click again to reverse, a third time for the normal order)") + '">' + esc(shortLabel(c)) + "</span>";
  }
  // Rows per page: your own choice, the same in every section. Searching, filtering, sorting and the counts always cover every row;
  // only the drawing is split up. Lists grouped by a column fold instead, so they aren't paged.
  var PAGE_SIZES = [10, 20, 50, 100, 250, 0], pageAt = 0, pageSig = "", pagePick = "", pageAll = [];
  var perNow = 20;   // back to your default every time a tracker is opened; the default is 20 until you set another (user's rule)
  function perKey() { return "gw:perdefault:" + (me && me.email); }
  function perDefault() { try { var v = localStorage.getItem(perKey()); return v !== null && PAGE_SIZES.indexOf(+v) >= 0 ? +v : 20; } catch (e) { return 20; } }
  function drawPerDef() { $("perDef").classList.toggle("hidden", perNow === perDefault()); }
  function perPage() { return perNow; }
  function pageOf(list) {
    var per = perPage(), sig = orderSig(), pick = Object.keys(picked).sort().join(",");
    if (sig !== pageSig) { pageSig = sig; pageAt = 0; pagePick = ""; }
    pageAll = list;
    if (!per || groupColId() || list.length <= per) { pageAt = 0; return list; }
    if (pick && pick !== pagePick) { var at = list.findIndex(function (r) { return picked[r.id]; }); if (at >= 0) pageAt = Math.floor(at / per); }   // go to the row you came to see
    pagePick = pick;
    pageAt = Math.min(pageAt, Math.ceil(list.length / per) - 1);
    return list.slice(pageAt * per, (pageAt + 1) * per);
  }
  function renderPager() {
    var box = $("pager"), n = pageAll.length, per = perPage(), pages = per ? Math.ceil(n / per) : 1;
    var has = !groupColId() && n > PAGE_SIZES[0]; box.classList.toggle("hidden", !has); if (!has) return;
    $("perPage").value = String(per); drawPerDef();
    $("pageNav").classList.toggle("hidden", pages < 2);
    $("pageNo").textContent = "Page " + (pageAt + 1) + " of " + pages;
    $("pagePrev").disabled = pageAt <= 0; $("pageNext").disabled = pageAt >= pages - 1;
  }
  function goPage(n) { pageAt = Math.max(0, n); $("gridwrap").scrollTop = 0; render(); }
  $("pagePrev").addEventListener("click", function () { goPage(pageAt - 1); });
  $("pageNext").addEventListener("click", function () { goPage(pageAt + 1); });
  $("perDef").addEventListener("click", function () {
    try { localStorage.setItem(perKey(), String(perNow)); } catch (e) { toast("This browser won't let GWt remember that.", true); return; }
    drawPerDef(); toast("Every tracker will now open with " + (perNow ? perNow + " rows a page." : "all its rows on one page."));
  });
  $("perPage").addEventListener("change", function () {
    var first = pageAt * perPage();   // stay near the rows you were looking at
    perNow = +this.value;
    goPage(+this.value ? Math.floor(first / +this.value) : 0);
  });
  var renderToken = 0, FIRST_ROWS = 60;
  function render() {
    if (!cur) return;
    var shown = tuck(shownCols());
    computeFit(shown);
    var list = sortRecords(visibleRecords());
    var aiNote = "";
    if (!list.length && F.search && F.search.replace(/\s/g, "").length >= 3) {
      var key = cur.id + "|" + F.search + "|" + (prefs.searchIn || "");
      // 1. spelling-tolerant matches straight away (catches typos), 2. AI matches when they arrive (catches different wording)
      var fz = fuzzyIds(F.search);
      if (aiSearch.key !== key) runAiSearch(key, F.search);
      var ids = fz.slice();
      (aiSearch.key === key && aiSearch.ids ? aiSearch.ids : []).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
      list = ids.slice(0, 10).map(function (id) { return byId[id]; }).filter(function (r) { return r && (F.view !== "active" || !C.isIgnored(r, rules)); });
      var waiting = !(aiSearch.key === key && aiSearch.ids);
      aiNote = list.length ? "No exact matches - showing the " + (list.length === 1 ? "closest match" : list.length + " closest matches") + " (smart search)" + (waiting ? "…" : "")
        : waiting ? "No exact matches - trying smart search…" : "No matches, even with smart search";
    }
    var total = records.length, endedN = records.filter(C.isEnded).length, ignoredN = records.filter(function (r) { return C.isIgnored(r, rules); }).length - endedN;
    var base = F.view === "active" ? total - ignoredN - endedN : F.view === "ended" ? endedN : F.view === "ignored" ? ignoredN : total;
    var countText = F.only && !byOn() ? "" : F.search || F.step || F.special || F.batch || byOn() ? "Showing " + list.length + " of " + base + " " + noun() : base + " " + (base === 1 ? noun().replace(/ies$/, "y").replace(/s$/, "") : noun());
    var nk = list.filter(function (r) { return r.__kept; }).length;
    var stale = nk || (!aiNote && freshOrder(list).some(function (r, i) { return r !== list[i]; }));
    $("shown").innerHTML = (countText ? "<span>" + esc(countText) + "</span>" : "") +
      (ignoredN && F.view === "active" && !F.only ? '<button type="button" class="linkbtn" id="ignBtn" title="Show the ignored ' + esc(noun()) + '">' + ignoredN + " ignored</button>" : "") +
      (stale ? '<span class="keptnote">Rows stay put while you work <button type="button" class="linkbtn" id="tidyBtn" title="Put every row where it now belongs">Tidy list</button></span>' : "") +
      (aiNote ? '<span class="ainote">✨ ' + esc(aiNote) + "</span>" : '<span id="matchIn">' + esc(matchSummary(list)) + "</span>");
    if (tucked.length) $("shown").insertAdjacentHTML("beforeend", '<span class="tuckn" title="' + esc(tucked.join(", ")) + '">' + tucked.length + " column" + (tucked.length === 1 ? "" : "s") + ' hidden to fit this screen <button type="button" class="linkbtn" id="tuckBtn">Show ' + (tucked.length === 1 ? "it" : "them") + "</button></span>");
    if ($("tuckBtn")) $("tuckBtn").onclick = function () { showAll = true; render(); };
    if ($("tidyBtn")) $("tidyBtn").onclick = tidyList;
    if ($("ignBtn")) $("ignBtn").onclick = function () { F.view = "ignored"; $("fView").value = "ignored"; delete F.by.__status; $("gridwrap").scrollTop = 0; render(); };
    renderAbout(); renderSummary(); renderByBar();
    list = pageOf(list); renderPager();   // from here on, just the rows on this page
    var sortCol = prefs.sort && prefs.sort.col;
    var firstShownText = shown.filter(function (c) { return c.kind !== "step" && c.kind !== "steps" && c.kind !== "contact" && c.kind !== "stage"; })[0];
    var head = '<colgroup><col style="width:' + MENU_W + 'px">' + shown.map(function (c) { return '<col data-col="' + esc(c.id) + '" style="width:' + widthOf(c) + 'px">'; }).join("") + "</colgroup>" +
      '<thead><tr>' + '<th class="menu"><input type="checkbox" class="selbox" data-act="selall" title="' + (pageAll.length > list.length ? "Select this page" : "Select all shown") + '"' + (list.length && list.every(function (r) { return selected[r.id]; }) ? " checked" : "") + "></th>" + shown.map(function (c) {
        var first = c === firstShownText;
        return '<th data-col="' + esc(c.id) + '" class="' + (sortCol === c.id || (c.sub && sortCol === c.sub.id) ? "sorted" + (prefs.sort.desc ? " desc" : "") : "") + (first ? " sticky" : "") + (c.kind === "step" ? " stepcol" : "") + " k-" + c.kind + '" style="' + (first ? "left:" + MENU_W + "px" : "") + '">' +
          (c.sub ? '<span class="labs">' + headLab(c, sortCol) + '<i>/</i>' + headLab(c.sub, sortCol) + "</span>" : headLab(c, sortCol)) + '<span class="rz" data-act="resize" title="Drag to resize"></span></th>';
      }).join("") + "</tr></thead>";
    var body = "", rest = [];
    var span = shown.length + 1;
    var token = ++renderToken;
    lastGroups = [];
    if (!list.length) {
      body = '<tr><td colspan="' + span + '" class="empty-state">' + (records.length ? (F.search ? "Nothing matches your search." : F.only || F.special || F.step || F.batch || byOn() || F.view !== "active" ? "Nothing matches these filters." : "Nothing to show.") :
        "No " + noun() + " yet. Bring them in with Settings, then Import a file" + (me.is_admin ? " (or bring across your desktop tracker's data there)" : "") + ", or add one with + Add " + oneNoun(1) + ".") + "</td></tr>";
    } else if (groupColId()) {
      var groups = simpleGroups(list, groupColId());
      groups.forEach(function (g) {
        lastGroups.push(g);
        var folded = !!prefs.folded[g.key] && !F.search;   // searching opens the groups so matches are visible
        var oneSub = g.subs.length <= 1;
        var title = esc(g.label) + (oneSub && g.subs[0] && !g.noEmail && g.subs[0].label !== g.label ? "  ·  " + esc(g.subs[0].label) : "");
        var fc = {};
        g.rows.forEach(function (r) { var f = String((r.fields || {}).folder || "").trim(); if (f) fc[f] = (fc[f] || 0) + 1; });
        var fl = Object.keys(fc).sort(function (x, y) { return fc[y] - fc[x]; });
        if (colById("folder")) {
          title += fl.length
            ? '<button class="fold" data-gfolder="' + esc(g.key) + '" title="Folder name - click to change it for all of this landlord\'s properties">📁 ' + esc(fl.join(" · ")) + " ✎</button>"
            : '<button class="fold add" data-gfolder="' + esc(g.key) + '" title="Add a folder name for all of this landlord\'s properties">+ Add folder</button>';
        }
        var gPlan = C.emailPlan(cur), gOpen = gPlan.enabled && !g.noEmail ? g.rows.filter(function (r) { return !C.isIgnored(r, rules) && C.chaseState(cur, r, gPlan).state !== "replied"; }).length : 0;
        if (gOpen) title += '<button class="fold mail" data-gmail="' + esc(g.key) + '" title="One email to this landlord about the ' + gOpen + ' ' + (gOpen === 1 ? "property" : "properties") + ' still outstanding">✉ Email' + (gOpen > 1 ? " (" + gOpen + ")" : "") + "</button>";
        body += '<tr class="grp" data-grp="' + esc(g.key) + '"><td colspan="' + span + '"><span class="caret">' + (folded ? "▸" : "▾") + "</span>" + title +
          (C.stepIds(cur).length && allComplete(g.rows) ? '<span class="alldone">✓ all done</span>' : "") +
          '<span class="cnt">' + g.rows.length + " " + (g.rows.length === 1 ? noun().replace(/ies$/, "y").replace(/s$/, "") : noun()) +
          (g.extra ? " · " + esc(g.extra) : "") + "</span></td></tr>";
        if (folded) return;
        if (oneSub) { sortRecords(g.rows).forEach(function (r) { body += rowHTML(r, shown); }); return; }
        g.subs.forEach(function (s) {
          lastGroups.push(s);
          var sf = !!prefs.folded[s.key] && !F.search;
          body += '<tr class="grp sub" data-grp="' + esc(s.key) + '"><td colspan="' + span + '"><span class="caret">' + (sf ? "▸" : "▾") + "</span>" + esc(s.label) +
            '<span class="cnt">' + s.rows.length + "</span></td></tr>";
          if (!sf) sortRecords(s.rows).forEach(function (r) { body += rowHTML(r, shown); });
        });
      });
    } else {
      // Draw the first screenful straight away; the rest follow a moment later so a long list appears at once.
      var gw = $("gridwrap"), firstN = Object.keys(picked).length ? list.length : Math.max(FIRST_ROWS, Math.ceil(((gw ? gw.scrollTop + gw.clientHeight : 0)) / 30) + 20);   // rows you came to see are drawn at once
      list.slice(0, firstN).forEach(function (r) { body += rowHTML(r, shown); });
      rest = list.slice(firstN);
    }
    var wrap = $("gridwrap"), top = wrap.scrollTop, left = wrap.scrollLeft;
    $("grid").innerHTML = head + "<tbody>" + body + "</tbody>";
    // Hold the space of the rows still to come, so the scroll bar keeps its size while a colleague's changes redraw the table.
    var tb0 = $("grid").tBodies[0], rowH = rest.length && tb0.rows.length ? tb0.getBoundingClientRect().height / tb0.rows.length : 0, gap = null;
    if (rowH) { gap = tb0.insertRow(-1); gap.className = "gap"; gap.setAttribute("aria-hidden", "true"); gap.style.height = rest.length * rowH + "px"; }
    if (rest.length) (function more() {
      requestAnimationFrame(function () {
        if (token !== renderToken || !rest.length) return;
        var chunk = rest.splice(0, 150), tb = $("grid").tBodies[0];
        var html = chunk.map(function (r) { return rowHTML(r, shown); }).join("");
        if (gap) { if (rest.length) gap.style.height = rest.length * rowH + "px"; gap.insertAdjacentHTML("beforebegin", html); if (!rest.length) gap.remove(); }
        else if (tb) tb.insertAdjacentHTML("beforeend", html);
        if (rest.length) more();
      });
    })();
    $("grid").classList.toggle("only", !!F.only);   // only those rows on screen: no need to outline them
    $("grid").classList.toggle("snug", snug);
    $("grid").classList.toggle("tight", shown.some(function (c) { return c.kind === "step" && widthOf(c) < 104; }));
    $("grid").style.width = shown.reduce(function (s, c) { return s + widthOf(c); }, MENU_W) + "px";
    wrap.style.width = "100%";   // every table ends in line with the bar above it, scroll bar included
    if (fills) $("grid").style.width = "100%";
    else {
      // Squeezed or dragged columns can leave a gap at the end: Notes (or the last column) takes it.
      var tw = shown.reduce(function (s, c) { return s + widthOf(c); }, MENU_W), spare = wrap.clientWidth - tw;
      var last = shown.filter(function (c) { return c.kind === "longtext"; })[0] || shown[shown.length - 1];
      if (spare > 0 && last) {
        $("grid").querySelector('col[data-col="' + CSS.escape(last.id) + '"]').style.width = widthOf(last) + spare + "px";
        $("grid").style.width = "100%";
      }
    }
    wrap.classList.toggle("more", wrap.scrollWidth > wrap.clientWidth + 1);
    lastList = list;
    renderBulkBar(); renderDupBtn(); renderUndo();
    wrap.scrollTop = top; wrap.scrollLeft = left;
    if (freshView && records.length) {
      freshView = false;
      wrap.scrollTop = 0; wrap.scrollLeft = 0;
      if (groupColId() && lastGroups.length > 1) {
        var want = {};
        lastGroups.forEach(function (g) { want[g.key] = true; });
        if (Object.keys(want).some(function (k) { return !prefs.folded[k]; })) { prefs.folded = want; savePrefs(); render(); }
      }
    }
  }

  // ---------- folder name for a whole landlord (set from the group heading)
  function editGroupFolder(key) {
    var g = lastGroups.filter(function (x) { return x.key === key; })[0];
    var col = colById("folder");
    if (!g || !col) return;
    var fc = {};
    g.rows.forEach(function (r) { var f = String(r.fields.folder || "").trim(); if (f) fc[f] = (fc[f] || 0) + 1; });
    var names = Object.keys(fc).sort(function (a, b) { return fc[b] - fc[a]; });
    var m = modal("Folder name - " + g.label,
      "<p>This sets the folder name on all " + g.rows.length + " of this landlord's " + esc(noun()) + ".</p>" +
      (names.length > 1 ? '<p class="note">At the moment they have different folder names: ' + names.map(function (n) { return "<b>" + esc(n) + "</b> (" + fc[n] + ")"; }).join(", ") + ".</p>" : "") +
      '<label class="f" style="display:block"><span>Folder name</span><input type="text" id="gfName" style="width:100%" value="' + esc(names[0] || "") + '" placeholder="e.g. DAVID LITKE"></label>' +
      '<label class="chk" style="margin-top:10px"><input type="checkbox" id="gfBlankOnly"' + (names.length ? "" : " checked") + "> Only fill in properties that have no folder name yet</label>",
      '<button class="btn" id="gfNo">Cancel</button><button class="btn primary" id="gfYes">Save</button>');
    setTimeout(function () { var i = m.q("#gfName"); i.focus(); i.select(); }, 50);
    m.q("#gfNo").onclick = function () { m.remove(); };
    m.q("#gfName").addEventListener("keydown", function (e) { if (e.key === "Enter") m.q("#gfYes").click(); });
    m.q("#gfYes").onclick = async function () {
      var v = m.q("#gfName").value.trim(), blankOnly = m.q("#gfBlankOnly").checked;
      var todo = g.rows.filter(function (r) { var have = String(r.fields.folder || "").trim(); return have !== v && (!blankOnly || !have); });
      if (!todo.length) { m.remove(); return; }
      this.disabled = true;
      var before = {};
      todo.forEach(function (r) { before[r.id] = r.fields.folder || ""; });
      var errs = await pool(todo.map(function (r) { return function () { return saveField(r, col, v, true); }; }), 6);
      m.remove();
      pushUndo("folder name (" + todo.length + ")", function () {
        return pool(Object.keys(before).map(function (id) { return function () { var x = byId[id]; if (x) return saveField(x, col, before[id], true); }; }), 6).then(function () { render(); });
      });
      if (errs && errs.length) fail(errs[0]); else toast("Folder name " + (v ? "set to " + v : "cleared") + " on " + todo.length + " " + noun());
      render();
    };
  }

  // ---------- clicks in the grid
  $("grid").addEventListener("click", function (e) {
    var gf = e.target.closest("[data-gfolder]");
    if (gf) { editGroupFolder(gf.getAttribute("data-gfolder")); return; }
    var gm = e.target.closest("[data-gmail]");
    if (gm) {
      var gg = lastGroups.filter(function (x) { return x.key === gm.getAttribute("data-gmail"); })[0];
      var gp = C.emailPlan(cur);
      if (gg) mailMenu(gm, cur, gg.rows.filter(function (r) { return !C.isIgnored(r, rules) && C.chaseState(cur, r, gp).state !== "replied"; }));
      return;
    }
    var grp = e.target.closest("tr.grp");
    if (grp) {
      var k = grp.getAttribute("data-grp");
      prefs.folded[k] = !prefs.folded[k]; if (!prefs.folded[k]) delete prefs.folded[k];
      savePrefs(); render(); return;
    }
    var actEl = e.target.closest("[data-act]");
    var act = actEl && actEl.getAttribute("data-act");
    if (act === "sort") {
      var cid = actEl.getAttribute("data-sort");
      // Click: A→Z, again: Z→A, a third time: back to the normal order.
      prefs.sort = prefs.sort && prefs.sort.col === cid ? (prefs.sort.desc ? null : { col: cid, desc: true }) : { col: cid, desc: false };
      savePrefs(); render(); return;
    }
    if (act === "resize") return;
    if (act === "selall") {
      var on = actEl.checked;
      lastList.forEach(function (r) { if (on) selected[r.id] = true; else delete selected[r.id]; });
      render(); return;
    }
    var tr = e.target.closest("tr[data-id]");
    if (!tr) return;
    if (Object.keys(picked).length && !picked[tr.getAttribute("data-id")]) { picked = {}; $("grid").querySelectorAll("tr.picked").forEach(function (x) { x.classList.remove("picked"); }); }
    var rec = byId[tr.getAttribute("data-id")];
    var td = e.target.closest("td[data-col]");
    if (td && act !== "stage" && naLocked(rec)) return;   // everything on an N/A row is locked; only the Stage opens, to take N/A off (user's choice)
    var col = td && colById(td.getAttribute("data-col"));
    if ((act === "stage" && (C.stageOf(cur, rec) || {}).noTenant && !C.isIgnored(rec, rules)) || (act === "vac" && C.noTenant(cur, rec))) {
      var nt = tr.querySelector('td[data-col="name"]');
      if (nt) { textPop(nt, rec, colById("name")); return; }
    }
    if (act === "todo") { todoPop(actEl, rec, col); return; }
    if (act === "todotick") { todoTick(rec, col, C.todoItems(rec, col.id).map(function (x) { return !x.d; }).indexOf(true)); return; }
    if (act === "stage" && !C.isIgnored(rec, rules) && (C.stageOf(cur, rec) || {}).left) { todoPop(actEl, rec, C.todoCol(cur)); return; }
    if (act === "stage") { stagePop(actEl, rec); return; }
    if (act === "menu") { rowMenu(rec, actEl); return; }
    if (act === "contact") { contactPop(actEl, rec, colById(actEl.getAttribute("data-part"))); return; }
    if (act === "sel") { if (actEl.checked) selected[rec.id] = true; else delete selected[rec.id]; renderBulkBar(); return; }
    if (act === "cmt") { showComments(rec); return; }
    if (act === "vac") { setVacant(rec, false); return; }
    if (act === "step") { toggleStep(rec, col); return; }
    if (act === "icon") {
      var ic = colById(actEl.getAttribute("data-ic")), sv = rec.steps && rec.steps[ic.id];
      if (sv && sv.v === true) datePop(actEl, rec, ic, true, true); else toggleStep(rec, ic);
      return;
    }
    if (act === "sdate") { datePop(actEl, rec, col, true); return; }
    if (act === "multi") { multiPop(actEl, rec, actEl.getAttribute("data-mc") ? colById(actEl.getAttribute("data-mc")) : col); return; }
    var sl = e.target.closest("[data-sub]");
    if (sl) { textPop(sl, rec, colById(sl.getAttribute("data-sub"))); return; }
    if (td && col && td.classList.contains("txt")) {
      if (col.kind === "date" && col.auto_from) {
        var srcC = cols().filter(function (c) { return c.id === col.auto_from; })[0];
        toast(col.label + " is worked out from " + (srcC ? srcC.label : "another date") + " (+" + (+col.auto_months || 6) + " months). Change that date instead.");
        return;
      }
      if (col.kind === "date") datePop(td, rec, col, false); else textPop(td, rec, col);
    }
  });

  // ---------- column resize (your own widths, remembered on this computer)
  $("grid").addEventListener("pointerdown", function (e) {
    var h = e.target.closest(".rz");
    if (!h) return;
    e.preventDefault();
    var th = h.closest("th"), cid = th.getAttribute("data-col");
    var colEl = $("grid").querySelector('col[data-col="' + CSS.escape(cid) + '"]');
    var startX = e.clientX, startW = th.getBoundingClientRect().width;
    h.classList.add("drag");
    var tableW = $("grid").getBoundingClientRect().width;
    function move(ev) {
      var w = Math.max(50, Math.round(startW + ev.clientX - startX));
      colEl.style.width = w + "px";
      $("grid").style.width = (tableW - startW + w) + "px";
    }
    function up(ev) {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      h.classList.remove("drag");
      prefs.widths[cid] = Math.max(50, Math.round(startW + ev.clientX - startX));
      savePrefs(); render();
    }
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  });
  $("grid").addEventListener("dblclick", function (e) {
    var h = e.target.closest(".rz");
    if (!h) return;
    delete prefs.widths[h.closest("th").getAttribute("data-col")];
    savePrefs(); render();
  });

  // ================================================================= saving
  // Each document in Right to Rent can have its own default expiry date (user's request, 31 Dec 2026), kept on the Document column as
  // expiry_defaults. Until an admin sets them, only UK passport has one. Picking a document fills in a blank expiry date; a different date
  // already there is only replaced if you say so. A document with no default asks for its date when there isn't one (or only a default one).
  function docSec() { return sections.filter(function (s) { return colByIdIn(s, "document_type") && colByIdIn(s, "expiry_date"); })[0]; }
  function docDefaults(sec) { var c = sec && colByIdIn(sec, "document_type"), d = {}; if (c && c.expiry_defaults) return c.expiry_defaults; d["UK passport"] = C.UK_PASSPORT_EXPIRY; return d; }
  function docDefault(sec, name) {
    var d = docDefaults(sec), n = C.norm(name); if (!n) return "";
    var k = Object.keys(d).filter(function (x) { return C.norm(x) === n || (C.isUKPassport(x) && C.isUKPassport(name)); })[0];
    return k ? d[k] : "";
  }
  async function saveDocument(rec, col, value) {
    var ec = colById("expiry_date"), oldV = rec.fields[col.id] || "", def = ec ? docDefault(cur, value) : "", have = (ec && rec.fields[ec.id]) || "", filled = !!def && !have;
    var all = docDefaults(cur), auto = !!have && Object.keys(all).some(function (k) { return all[k] === have; });   // the date there came from a default
    pushUndo(col.label + " change", async function () {
      var x = byId[rec.id]; if (!x) return;
      await saveField(x, col, oldV, true);
      if (filled && x.fields[ec.id] === def) await saveField(x, ec, "", true);
    });
    await saveField(rec, col, value, true);
    if ((rec.fields[col.id] || "") !== value || !ec || !value) return;
    if (filled) { await saveField(rec, ec, def, true); toast("Expiry date set to " + C.showDate(def)); return; }
    if (popEl || (def ? have === def : have && !auto)) return;
    var td = document.querySelector('#grid tr[data-id="' + rec.id + '"] td[data-col="' + ec.id + '"]'); if (!td) return;
    if (!def) { datePop(td, rec, ec, false, false, value + ": when does it expire?"); return; }
    var p = openPop(td, '<div class="poph">Change the expiry date too?</div><div class="row"><button class="btn primary small" id="ukYes">Use ' + esc(C.showDate(def)) + '</button><button class="btn small" id="ukNo">Keep ' + esc(C.showDate(have)) + "</button></div>");
    p.querySelector("#ukYes").onclick = function () { closePop(); saveField(rec, ec, def); };
    p.querySelector("#ukNo").onclick = closePop;
  }
  function docDatesBox() {
    var sec = docSec(); if (!sec || !me.is_admin) return;
    var col = colByIdIn(sec, "document_type"), list = (col.options || []).slice(), other = Object.keys(docDefaults(sec)).filter(function (k) { return !list.some(function (o) { return C.norm(o) === C.norm(k); }); });
    list = list.concat(other);
    var m = modal("Default expiry dates", '<p class="note">When you pick a document for a tenant, its date here is filled in for you. Leave it blank to be asked each time. Tenants already entered don\'t change.</p><table class="plain" id="ddT"><thead><tr><th>Document</th><th>Default expiry date</th></tr></thead><tbody>' +
      list.map(function (o, i) { var d = docDefault(sec, o); return "<tr><td>" + esc(o) + '</td><td><input type="text" data-dd="' + i + '" data-date placeholder="--/--/----" value="' + esc(d ? C.showDate(d) : "") + '" aria-label="Default expiry date for ' + esc(o) + '" style="width:130px"></td></tr>'; }).join("") + "</tbody></table>",
      '<button class="btn" id="ddNo">Cancel</button><button class="btn primary" id="ddOk">Save</button>');
    m.q("#ddNo").onclick = function () { m.remove(); };
    m.q("#ddOk").onclick = async function () {
      var out = {}, bad = null;
      m.querySelectorAll("[data-dd]").forEach(function (el) {
        var v = el.value.trim(), iso = v ? C.parseDate(v) : ""; el.style.borderColor = v && !iso ? "#c23a3a" : ""; if (v && !iso) bad = bad || el;
        if (iso) out[list[+el.getAttribute("data-dd")]] = iso;
      });
      if (bad) { toast("Type the date like 31/12/2036, or leave it blank.", true); bad.focus(); return; }
      var u = await sb.from("sections").update({ columns: sec.columns.map(function (c) { return c.id === col.id ? Object.assign({}, c, { expiry_defaults: out }) : c; }) }).eq("id", sec.id).select().single();
      if (u.error) return fail(u.error);
      Object.assign(sec, u.data); if (cur && cur.id === sec.id && cur !== sec) Object.assign(cur, u.data);
      m.remove(); savedNow(); toast("Saved. New picks will use these dates."); if (view === "section" && cur) render();
    };
  }
  $("docDatesBtn").addEventListener("click", function () { secMenu(false); docDatesBox(); });
  async function saveField(rec, col, value, noUndo) {
    if (!noUndo && col.id === "document_type") return saveDocument(rec, col, value);
    keep(rec);
    var fields = Object.assign({}, rec.fields);
    if (value) fields[col.id] = value; else delete fields[col.id];
    var mk = col.kind === "key" ? C.makeKey(cur, fields) : null;
    if (mk && mk !== rec.match_key && records.some(function (r) { return r !== rec && r.match_key === mk; })) {
      toast("Another row already has exactly those details, so this would make a duplicate. Not saved.", true);
      return;
    }
    var before = rec.fields;
    if (!noUndo) { var oldV = before[col.id] || ""; pushUndo(col.label + " change", function () { var x = byId[rec.id]; if (x) return saveField(x, col, oldV, true); }); }
    rec.fields = fields; if (mk) rec.match_key = mk;
    render();
    $("saved").textContent = "Saving…";
    var r = await sb.rpc("set_record_field", { p_id: rec.id, p_key: col.id, p_value: value || "", p_match_key: mk });
    if (r.error) { rec.fields = before; render(); fail(r.error); return; }
    if (r.data && r.data.id) Object.assign(rec, r.data);
    if (col.id === "name" && value && rec.meta && rec.meta.untenanted && C.tenantOptional(cur)) { var vm = Object.assign({}, rec.meta); delete vm.untenanted; await updateRecord(rec, { meta: vm }, true); }   // someone lives there now
    savedNow();
    // A column that follows this one (e.g. Next inspection = Last inspection + 6 months) updates itself.
    if (col.kind === "date" && !noUndo) cols().filter(function (c) { return c.auto_from === col.id && c.kind === "date"; }).forEach(function (c) {
      var nv = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? C.addMonths(value, +c.auto_months || 6) : "";
      if ((rec.fields[c.id] || "") !== nv) saveField(rec, c, nv, true);
    });
  }
  // An N/A row is locked (user's choice): put the row back on the to-do list first.
  function naLocked(rec) {
    if (!C.isNA(cur, rec) || C.isIgnored(rec, rules)) return false;
    toastUndo("This row is N/A, so it can't be changed.", function () { if (byId[rec.id]) undoNA([byId[rec.id]]); }, "Take N/A off");
    return true;
  }
  async function saveStep(rec, col, state, noUndo) {
    if (!noUndo && (col.multi || col.todo || C.progressIds(cur).indexOf(col.id) >= 0) && naLocked(rec)) return;
    keep(rec);
    var before = rec.steps;
    var filled = {}, oldS = before[col.id] || null, wasOn = !!oldS && oldS.v === true, isOn = !!state && state.v === true, entry = null;
    if (!noUndo) {
      pushUndo(shortLabel(col), async function () {
        var x = byId[rec.id]; if (!x) return;
        await saveStep(x, col, oldS, true);
        for (var k in filled) if (x.fields[k] === filled[k]) await saveField(x, colById(k), "", true);   // what the tick filled in goes too
      });
      entry = undoStack[undoStack.length - 1];
    }
    var steps = Object.assign({}, rec.steps);
    if (state) steps[col.id] = state; else delete steps[col.id];
    rec.steps = steps;
    render();
    $("saved").textContent = "Saving…";
    var r = await sb.rpc("set_record_step", { p_id: rec.id, p_key: col.id, p_state: state || null });
    if (r.error) { rec.steps = before; render(); fail(r.error); return; }
    if (r.data && r.data.id) Object.assign(rec, r.data);
    savedNow();
    if (noUndo || !cur || !byId[rec.id]) return;
    if (wasOn && !isOn && !col.multi && !col.todo) {
      toastUndo(state ? "Tick changed to " + (state.v === "na" ? "N/A" : "No") + "." : "Tick removed.", function () {
        var i = undoStack.indexOf(entry); if (i < 0) return;   // already undone
        undoStack.splice(i, 1); renderUndo(); entry.fn();
      });
    }
    if (isOn && !wasOn && col.id === cur.confirmed_col) afterConfirm(rec, col, filled);
  }
  // Ticking the last step: Right to Rent fills in who checked it and when (blanks only); if the expiry date has passed, ask for the new one.
  async function afterConfirm(rec, col, filled) {
    var ec = C.expiryCols(cur)[0], old = ec && rec.fields[ec.id];
    if (ec && /^\d{4}-\d{2}-\d{2}$/.test(old || "") && old < C.todayISO() && !popEl) {
      var td = document.querySelector('#grid tr[data-id="' + rec.id + '"] [data-ic="' + col.id + '"], #grid tr[data-id="' + rec.id + '"] td[data-col="' + col.id + '"] .tk');
      if (td) datePop(td, rec, ec, false, false, "Expired " + C.showDate(old) + ". New expiry date?");
    }
    if (cur.import_preset !== "rtr_10ninety") return;
    var put = { date_checked: C.todayISO(), checked_by: me.name || "" };
    for (var k in put) if (put[k] && colById(k) && !rec.fields[k]) { filled[k] = put[k]; await saveField(rec, colById(k), put[k], true); }
  }
  async function updateRecord(rec, patch, noUndo) {
    keep(rec);
    if (!noUndo) {
      var prev = {}; Object.keys(patch).forEach(function (k) { prev[k] = rec[k]; });
      pushUndo(patch.ignored === true ? "ignore" : patch.ignored === false ? "stop ignoring" : "change", function () { var x = byId[rec.id]; if (x) return updateRecord(x, prev, true); });
    }
    var r = await sb.from("records").update(patch).eq("id", rec.id).select().single();
    if (r.error) { fail(r.error); return false; }
    Object.assign(rec, r.data);
    savedNow(); render();
    return true;
  }
  function toggleStep(rec, col) {
    saveStep(rec, col, C.nextStepState(rec.steps && rec.steps[col.id]));
  }

  // ================================================================= pop-ups
  var popEl = null;
  var popAnchor = null;
  function closePop() { if (popEl) { popEl.remove(); popEl = null; } popAnchor = null; }
  function openPop(anchor, html) {
    // Clicking the same box or button again closes what it opened.
    if (popEl && popAnchor === anchor) {
      closePop();
      var dummy = document.createElement("div"); dummy.innerHTML = html; return dummy;
    }
    closePop();
    popAnchor = anchor;
    popEl = document.createElement("div");
    popEl.className = "pop";
    popEl.innerHTML = html;
    document.body.appendChild(popEl);
    if (popEl.querySelector("#popVal,#popDate,.tdp")) {
      var x = document.createElement("button"); x.type = "button"; x.className = "popx"; var saved = !!popEl.querySelector(".tdp"); x.title = saved ? "Close (Esc)" : "Close without saving (Esc)"; x.setAttribute("aria-label", saved ? "Close" : "Close without saving"); x.textContent = "×";
      x.onclick = closePop; popEl.appendChild(x);
    }
    var r = anchor.getBoundingClientRect(), pw = popEl.offsetWidth, ph = popEl.offsetHeight;
    var left = Math.min(r.left, window.innerWidth - pw - 10), top = r.bottom + 4;
    if (top + ph > window.innerHeight - 10) top = Math.max(10, r.top - ph - 4);
    popEl.style.left = Math.max(10, left) + "px";
    popEl.style.top = top + "px";
    return popEl;
  }
  // Editing in place: the pop-up is laid over the cell so the words in its box sit exactly where they were in the row.
  // Near the right edge the box stays put and the rest shifts left; near the bottom the buttons go above it.
  function overCell(p, anchor, inp) {
    if (p !== popEl) return;   // the second click that closes it
    var rng = document.createRange(), box = anchor.getBoundingClientRect(), cs = getComputedStyle(anchor), txt = null, src = anchor;
    var walk = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT), n;
    while ((n = walk.nextNode())) if (n.nodeValue.trim() && !n.parentElement.closest(".badge") && !n.parentElement.closest(".empty")) { txt = n; break; }
    var x = box.left + parseFloat(cs.paddingLeft), y = box.top + box.height / 2;
    if (txt) { rng.selectNodeContents(txt); var tr = rng.getBoundingClientRect(); x = tr.left; y = tr.top + tr.height / 2; src = txt.parentElement; }
    var ss = getComputedStyle(src), long = inp.tagName === "TEXTAREA";
    p.classList.add("inplace");
    inp.style.fontSize = ss.fontSize; inp.style.fontWeight = ss.fontWeight; inp.style.lineHeight = long ? "20px" : "";
    inp.style.marginLeft = "0"; inp.style.width = Math.max(long ? 380 : inp.hasAttribute("data-date") ? 130 : 240, Math.min(box.width + 8, 460)) + "px";
    var is = getComputedStyle(inp), inX = parseFloat(is.borderLeftWidth) + parseFloat(is.paddingLeft);
    var place = function () {
      var pr = p.getBoundingClientRect(), ir = inp.getBoundingClientRect();
      var midY = long ? ir.top + parseFloat(is.borderTopWidth) + parseFloat(is.paddingTop) + 10 : ir.top + ir.height / 2;
      p.style.left = pr.left + (x - (ir.left + inX)) + "px"; p.style.top = pr.top + (y - midY) + "px";
    };
    place();
    if (p.getBoundingClientRect().bottom > window.innerHeight - 8) {
      p.classList.add("up"); place();
      if (p.getBoundingClientRect().top < 8) { p.classList.remove("up"); place(); }
      var low = p.getBoundingClientRect().bottom - (window.innerHeight - 8); if (low > 0) p.style.top = p.getBoundingClientRect().top - low + "px";
    }
    var over = p.getBoundingClientRect().right - (window.innerWidth - 8);
    if (over > 0) {
      var w = inp.getBoundingClientRect().width, room = window.innerWidth - 8 - 11 - inp.getBoundingClientRect().left;
      inp.style.width = Math.max(90, Math.min(w, room)) + "px";
      over = p.getBoundingClientRect().right - (window.innerWidth - 8);
      if (over > 0) { inp.style.marginLeft = Math.ceil(over) + "px"; place(); }
      over = p.getBoundingClientRect().right - (window.innerWidth - 8);
      if (over > 0) p.style.left = p.getBoundingClientRect().left - over + "px";   // no room at all: nudge just enough to fit
    }
  }
  // Clicking anywhere outside an open box closes it. In the table (or on whatever opened it) that click does nothing else,
  // so clicking away never opens another box by accident: click again for that.
  var eatClick = false;
  document.addEventListener("mousedown", function (e) {
    eatClick = false;
    if (!popEl || popEl.contains(e.target)) return;
    eatClick = !!(e.target.closest("#gridwrap") || (popAnchor && popAnchor.contains(e.target)));
    closePop();
  }, true);
  document.addEventListener("click", function (e) {
    if (!eatClick) return;
    eatClick = false; e.preventDefault(); e.stopPropagation();
  }, true);
  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && view === "section" && !popEl &&
        !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "") && !document.querySelector(".modal-back")) {
      e.preventDefault(); doUndo(); return;
    }
    if (e.key !== "Escape") return;
    if (popEl) { closePop(); return; }
    var m = document.querySelector(".modal-back:last-of-type");
    if (m) m.remove();
  });

  // ---------- a repeating step (Followed up): every follow-up with its date, add or remove one
  function followState(log) {
    log = log.slice().sort(function (a, b) { return String(a.d || "").localeCompare(String(b.d || "")); });
    if (!log.length) return null;
    var dated = log.filter(function (x) { return x.d; });
    return { v: true, d: dated.length ? dated[dated.length - 1].d : null, log: log };
  }
  function multiPop(anchor, rec, col) {
    var log = C.followLog(rec, col.id);
    var who = function (e) { return e.by ? (staffNames[e.by] || e.by.split("@")[0]) : (e.src || ""); };
    var ask = cols().filter(function (x) { return x.kind === "step" && !x.multi && isAsk(x); })[0], as = ask && (rec.steps || {})[ask.id], round = (rec.meta && rec.meta.renewal) || 1;
    var mail = ((rec.meta && rec.meta.emails) || []).filter(function (e) { return (e.round || 1) === round && e.d && !e.step; }).map(function (e) { return e.d; }).sort().pop();
    var p = openPop(anchor, '<div class="fhist"><div class="fh-t">' + esc(col.label) + " · " + esc(recLabel(cur, rec).split(" · ")[0]) + "</div>" +
      (log.length ? '<div class="fh-list">' + log.map(function (e, i) { return { e: e, n: i + 1 }; }).reverse().map(function (x, i) {   // newest first
        var ago = x.e.d ? daysSince(x.e.d + "T00:00:00") : null, k = i ? "" : ' class="last"';
        return "<span" + k + ">" + x.n + "</span><span" + k + ">" + (x.e.d ? esc(C.showDate(x.e.d)) : "No date") + "</span><span>" + (ago == null ? "" : ago <= 0 ? "today" : ago === 1 ? "yesterday" : ago + " days ago") + "</span><span>" + esc(who(x.e)) + "</span>";
      }).join("") + "</div>" : '<p class="hint" style="margin:4px 0 8px">No follow-ups yet.</p>') +
      (mail ? '<div class="fh-first">Last reminder email: <b>' + esc(C.showDate(mail)) + "</b></div>" : "") +
      (as && as.v === true ? '<div class="fh-first">First ' + esc(shortLabel(ask).toLowerCase()) + ": <b>" + (as.d ? esc(C.showDate(as.d)) : "no date") + '</b> <button type="button" class="linkbtn" data-fh="first">' + (as.d ? "Change" : "Add date") + "</button></div>" : "") +
      '<div class="fh-b"><button class="btn small primary" data-fh="add">+ Today</button>' + (log.length ? '<button class="btn small" data-fh="rm">Remove last</button>' : "") +
      '<button class="btn small" data-fh="close" style="margin-left:auto">Close</button></div></div>');
    p.addEventListener("click", function (e) {
      var b = e.target.closest("[data-fh]"); if (!b) return;
      var a = b.getAttribute("data-fh");
      closePop();
      if (a === "first") { var td = document.querySelector('#grid tr[data-id="' + rec.id + '"] td[data-col="' + ask.id + '"] .tkd'); if (td) datePop(td, rec, ask, true, true); return; }
      if (a === "add") saveStep(rec, col, followState(log.concat([{ d: C.todayISO(), by: me.email }])));
      else if (a === "rm") saveStep(rec, col, followState(log.slice(0, -1)));
    });
  }
  // Contact icon clicked: show the number/address with Copy, Call/Email and Edit.
  function contactPop(btn, rec, col) {
    if (!col) return;
    var flag = (shownCols().filter(function (x) { return x.kind === "contact"; })[0] || {}).flag;
    var v = String(rec.fields[col.id] || "").trim(), mail = /mail/i.test(col.id + " " + col.label);
    var link = v ? (mail ? "mailto:" + C.splitEmails(v).join(";") : "tel:" + v.replace(/[^\d+]/g, "")) : "";
    var epl = C.emailPlan(cur), tplOk = mail && epl.enabled && epl.to === col.id;
    var p = openPop(btn, '<div class="hint" style="margin-bottom:4px">' + esc(col.label) + "</div>" +
      '<input type="text" id="popVal" value="' + esc(v) + '" style="width:260px">' +
      '<div class="row"><button class="btn primary small" id="popSave">Save</button>' + (v ? '<button class="btn small" id="popCopy">Copy</button>' + (mail ? "" : '<a class="btn small" href="' + esc(link) + '">Call</a>') : "") +
      '<span class="hint">Enter to save · Esc to cancel</span></div>' +
      (mail && v ? '<div class="mailopts menu-list"><div class="mhead">Open in Outlook</div>' + (tplOk ? mailItems(cur, [rec], "").map(function (x) { return '<button type="button" data-tplid="' + esc(x[0]) + '">' + esc(x[1]) + "</button>"; }).join("") : '<a href="' + esc(link) + '">✉ Blank email</a>') + "</div>" : "") +
      (mail && flag ? '<label class="chk" style="margin-top:8px;color:#b42318"><input type="checkbox" id="popNoMail"' + (C.stepOn(rec, flag.id) ? " checked" : "") + "> " + esc(flag.label) + "</label>" : ""));
    var inp = p.querySelector("#popVal");
    p.querySelectorAll("[data-tplid]").forEach(function (b) { b.onclick = function () { closePop(); openOutlook(cur, [rec], tplById(b.getAttribute("data-tplid"))); }; });
    p.querySelectorAll("a[href]").forEach(function (x) { x.addEventListener("click", function () { setTimeout(closePop, 50); }); });
    var nm = p.querySelector("#popNoMail");
    if (nm) nm.onchange = function () { var on = nm.checked; closePop(); saveStep(rec, flag, on ? { v: true, d: C.todayISO() } : null); };
    function go() { var nv = inp.value.trim(); closePop(); if (nv !== v) saveField(rec, col, nv); }
    p.querySelector("#popSave").onclick = go;
    if (v) p.querySelector("#popCopy").onclick = function () { copyText(v); closePop(); };
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
  }
  function choicePop(td, rec, col) {
    var v = rec.fields[col.id] || "", opts = col.options.slice(), isDoc = col.id === "document_type";
    if (v && opts.indexOf(v) < 0) opts.push(v);
    var p = openPop(td, '<input type="text" id="popVal" value="' + esc(v) + '" placeholder="' + (col.id === "document_type" ? "Pick one, or type another" : "Pick or type a name") + '"><div class="choices">' + opts.map(function (o) { return '<button class="choice' + (o === v ? " on" : "") + '" data-choice="' + esc(o) + '">' + (o === v ? "✓ " : "") + esc(o) + (isDoc && docDefault(cur, o) ? '<span class="chd">' + esc(C.showDate(docDefault(cur, o))) + "</span>" : "") + "</button>"; }).join("") + "</div>" +
      '<div class="row"><button class="btn primary small" id="popSave">Save</button>' + (v ? '<button class="btn small" id="popClear">Clear</button>' : "") + "</div>" +
      (isDoc && me.is_admin ? '<button type="button" class="linkbtn" id="popDD">Set default expiry dates</button>' : "") +
      '<div class="hint">The list is set in Manage columns → ' + esc(col.label) + " → Choices.</div>");
    if (p.querySelector("#popDD")) p.querySelector("#popDD").onclick = function () { closePop(); docDatesBox(); };
    p.addEventListener("click", function (e) {
      var b = e.target.closest("[data-choice]"); if (!b) return;
      var nv = b.getAttribute("data-choice"); closePop(); if (nv !== v) saveField(rec, col, nv);
    });
    var inp = p.querySelector("#popVal");
    function go() { var nv = inp.value.trim(); closePop(); if (nv && nv !== v) saveField(rec, col, nv); }
    overCell(p, td, inp); inp.focus({ preventScroll: true }); inp.select();
    p.querySelector("#popSave").onclick = go;
    if (p.querySelector("#popClear")) p.querySelector("#popClear").onclick = function () { closePop(); saveField(rec, col, ""); };
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
  }
  function textPop(td, rec, col) {
    if (col.kind === "text" && col.options && col.options.length) return choicePop(td, rec, col);
    var long = col.kind === "longtext";
    var v = rec.fields[col.id] || "";
    var p = openPop(td, (long ? '<textarea id="popVal">' + esc(v) + "</textarea>" : '<input type="text" id="popVal" value="' + esc(v) + '">') +
      '<div class="row"><button class="btn primary small" id="popSave">Save</button><button class="btn small" id="popCopy">Copy</button>' +
      '<span class="hint">' + (long ? "Ctrl+Enter to save" : "Enter to save") + " · Esc to cancel</span></div>");
    var inp = p.querySelector("#popVal");
    overCell(p, td, inp);
    inp.focus({ preventScroll: true }); if (!long) inp.select();
    function go() { var nv = inp.value.trim(); closePop(); if (nv !== v) saveField(rec, col, nv); }
    p.querySelector("#popSave").onclick = go;
    p.querySelector("#popCopy").onclick = function () { copyText(v); closePop(); };
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter" && (!long || e.ctrlKey)) { e.preventDefault(); go(); } });
  }
  function copyText(v) {
    if (navigator.clipboard) navigator.clipboard.writeText(v).then(function () { toast("Copied"); }, function () { toast("Couldn't copy", true); });
  }

  // Date boxes fill in the slashes as you type: 141226 -> 14/12/26, 14122026 -> 14/12/2026.
  // Typing a date: slashes go in by themselves, and once a date is there, typing over part of it (say the
  // day) changes just that part - the month and year stay where they are.
  function dateMask(input) {
    input.setAttribute("inputmode", "numeric");
    if (!input.placeholder || /type a date/i.test(input.placeholder)) input.placeholder = "--/--/----";
    var MAX = [2, 2, 4];
    input.addEventListener("beforeinput", function (e) {
      if (e.inputType !== "insertText" || !e.data || !/^\d$/.test(e.data)) return;
      var v = input.value;
      if (v.indexOf("/") < 0 || /[a-z]/i.test(v)) return;           // still typing the first part, or "N/A": the input handler deals with it
      var s0 = input.selectionStart, s1 = input.selectionEnd;
      var parts = v.split("/"); while (parts.length < 3) parts.push("");
      var starts = [0, parts[0].length + 1, parts[0].length + parts[1].length + 2];
      var seg = s0 >= starts[2] ? 2 : s0 >= starts[1] ? 1 : 0;
      var ls = s0 - starts[seg], le = Math.min(parts[seg].length, Math.max(ls, s1 - starts[seg]));
      var cur = parts[seg];
      if (s1 === s0 && cur.length >= MAX[seg] && ls >= cur.length && seg < 2) { seg++; ls = 0; le = Math.min(parts[seg].length, 0); cur = parts[seg]; }   // part full: carry on into the next
      var next = (cur.slice(0, ls) + e.data + cur.slice(le)).slice(0, MAX[seg]);
      parts[seg] = next;
      e.preventDefault();
      input.value = parts[0] + "/" + parts[1] + (parts[2] !== "" || parts[1].length === MAX[1] ? "/" + parts[2] : "");
      var pos = [0, parts[0].length + 1, parts[0].length + parts[1].length + 2][seg] + Math.min(ls + 1, next.length);
      if (pos === [0, parts[0].length + 1][seg] + MAX[seg] && seg < 2 && next.length === MAX[seg]) pos += 1;   // jump past the slash once a part is full
      input.setSelectionRange(Math.min(pos, input.value.length), Math.min(pos, input.value.length));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    input.addEventListener("input", function (e) {
      var v = input.value;
      if (/[a-z]/i.test(v)) return;                                // e.g. "N/A"
      if (v.indexOf("/") >= 0 && input.selectionStart < v.length) return;   // editing inside a date: leave the other parts alone
      var deleting = e.inputType && e.inputType.indexOf("delete") === 0;
      if (v.indexOf("/") >= 0 && !e.inputType) return;             // our own change from beforeinput
      var d = v.replace(/\D/g, "").slice(0, 8), out = d.slice(0, 2);
      if (v.indexOf("/") >= 0) return;                             // already has its slashes
      if (d.length > 2 || (d.length === 2 && !deleting)) out += "/" + d.slice(2, 4);
      if (d.length > 4 || (d.length === 4 && !deleting)) out += "/" + d.slice(4, 8);
      if (deleting && /\/$/.test(out)) out = out.slice(0, -1);
      if (out !== v) { input.value = out; input.setSelectionRange(out.length, out.length); }
    });
  }
  document.addEventListener("focusin", function (e) { var t = e.target; if (t.matches && t.matches("input[data-date]") && !t.__masked) { t.__masked = true; dateMask(t); } });
  // A small built-in calendar: click a day to save it, or type a date in the box above it.
  function calHTML(y, m, selIso) {
    var first = new Date(y, m, 1), start = (first.getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate(), today = C.todayISO();
    var names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    var h = '<div class="cal"><div class="cal-h"><button type="button" class="cal-nav" data-cal="-1" aria-label="Previous month">‹</button><b>' + names[m] + " " + y +
      '</b><button type="button" class="cal-nav" data-cal="1" aria-label="Next month">›</button></div><div class="cal-g">' +
      ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map(function (d) { return '<span class="cal-w">' + d + "</span>"; }).join("");
    for (var k = 0; k < start; k++) h += "<span></span>";
    for (var d = 1; d <= days; d++) {
      var iso = y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
      h += '<button type="button" class="cal-d' + (iso === today ? " today" : "") + (iso === selIso ? " sel" : "") + '" data-day="' + iso + '">' + d + "</button>";
    }
    return h + "</div></div>";
  }
  function datePop(anchor, rec, col, isStep, icon, ask) {
    var cur0 = isStep ? ((rec.steps[col.id] || {}).d || "") : (rec.fields[col.id] || "");
    var base = /^\d{4}-\d{2}-\d{2}$/.test(cur0) ? new Date(cur0 + "T00:00:00") : new Date(), cy = base.getFullYear(), cm = base.getMonth();
    if (ask) cur0 = "";
    var p = openPop(anchor, (icon || ask ? '<div class="poph">' + esc(ask || shortLabel(col)) + "</div>" : "") +
      '<input type="text" id="popDate" data-date placeholder="--/--/----" value="' + esc(C.showDate(cur0)) + '" style="width:100%">' +
      '<div id="popCal">' + calHTML(cy, cm, cur0) + "</div>" +
      (ask ? '<div class="row"><button class="btn small primary" id="pSaveNew">Save</button><button class="btn small" id="pSkip">Skip</button></div>' : "") + '<div class="row' + (ask ? " hidden" : "") + '"><button class="btn small" id="pToday">Today</button><button class="btn small" id="pClear">' + (icon ? "Untick" : "Clear") + "</button>" +
      (!isStep ? '<button class="btn small" id="pNA">N/A</button>' : "") + "</div>" +
      '<div class="hint" style="margin-top:6px">' + (isStep ? "Picking a date ticks the step too. " : "") + "Press Enter after typing.</div>");
    var t = p.querySelector("#popDate");
    dateMask(t); t.__masked = true;
    if (!icon && !ask) overCell(p, anchor, t);
    if (ask) { p.querySelector("#pSkip").onclick = closePop; p.querySelector("#pSaveNew").onclick = function () { save(); }; }
    t.focus({ preventScroll: true }); t.select();
    p.querySelector("#popCal").addEventListener("click", function (e) {
      var nav = e.target.closest("[data-cal]");
      if (nav) { cm += +nav.getAttribute("data-cal"); if (cm < 0) { cm = 11; cy--; } if (cm > 11) { cm = 0; cy++; } p.querySelector("#popCal").innerHTML = calHTML(cy, cm, cur0); return; }
      var d = e.target.closest("[data-day]"); if (d) commit(d.getAttribute("data-day"));
    });
    function commit(iso, na) {
      closePop();
      if (isStep) {
        var s = rec.steps[col.id];
        if (iso) return saveStep(rec, col, { v: true, d: iso });
        if (s && s.v === true) return saveStep(rec, col, { v: true });
        return;
      }
      saveField(rec, col, na ? "N/A" : iso || "");
    }
    function save() {
      var txt = t.value.trim();
      if (!txt) { if (ask) return closePop(); return commit(""); }   // nothing typed when asked: the old date stays
      if (/^n\/?a$/i.test(txt) && !isStep) return commit("", true);
      var iso = C.parseDate(txt);
      if (!iso) { t.style.borderColor = "#c23a3a"; p.querySelector(".hint").textContent = "That isn't a date. Use DD/MM/YYYY, e.g. 14/12/2026."; return; }
      commit(iso);
    }
    p.querySelector("#pToday").onclick = function () { commit(C.todayISO()); };
    p.querySelector("#pClear").onclick = function () { if (icon) { closePop(); saveStep(rec, col, null); } else commit(""); };
    var na = p.querySelector("#pNA"); if (na) na.onclick = function () { commit("", true); };
    t.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); save(); } });
    // typing a valid date moves the calendar to it
    t.addEventListener("input", function () { var iso = C.parseDate(t.value.trim()); if (iso) { var d = new Date(iso + "T00:00:00"); cy = d.getFullYear(); cm = d.getMonth(); p.querySelector("#popCal").innerHTML = calHTML(cy, cm, iso); } });
  }

  function rowMenu(rec, anchor) {
    var ign = rec.ignored, byRules = C.matchingRules(rec, rules);
    var keyCols = cols().filter(function (c) { return c.kind === "key"; });
    // Separate kinds of action, divided by lines: Email / Ignore (sub-menu) / this row's details / Delete.
    var groups = [];
    if (C.emailPlan(cur).enabled) {
      var emP = C.emailPlan(cur), sameL = [], g1 = [];
      if (emP.group) { var e0 = (C.splitEmails(rec.fields[emP.to])[0] || "").toLowerCase(); if (e0) sameL = records.filter(function (x) { return x.id !== rec.id && !C.isIgnored(x, rules) && (C.splitEmails(x.fields[emP.to])[0] || "").toLowerCase() === e0 && C.chaseState(cur, x, emP).state !== "replied"; }); }
      var allL = [rec].concat(sameL);
      g1.push(["sub", "✉ Write an email", mailItems(cur, [rec], "tpl:")]);
      if (sameL.length) g1.push(["sub", "✉ One email for all " + allL.length + " of this landlord's properties", mailItems(cur, allL, "tplAll:")]);
      groups.push(["", g1]);
    }
    var g2 = [];
    g2.push(["comments", "Comments" + (commentCounts[rec.id] ? " (" + commentCounts[rec.id] + ")" : "")]);
    g2.push(["history", "Change history"]);
    if (rec.meta && (rec.meta.tenninety || rec.fields.responsibility)) g2.push(["ten90", "10ninety details"]);
    g2.push(["copy", "Copy " + keyCols.map(function (c) { return c.label.toLowerCase(); }).join(" + ")]);
    if (C.noTenant(cur, rec)) g2.push(["vac", isVacant(rec) ? "Waiting for a tenant" : "Mark as untenanted"]);
    if (C.progressBand(cur, rec) === 4) g2.push(["renew", "Start renewal"]);
    var g3 = [];
    g3.push(ign ? ["unignore", "Stop ignoring this row"] : ["ignore", "Ignore just this row"]);
    if (me.is_admin) {
      cols().filter(function (c) { return c.kind === "key" || c.kind === "text"; }).slice(0, 4).forEach(function (c) {
        var v = rec.fields[c.id];
        if (v) g3.push(["rule:" + c.id, "Ignore all where " + c.label + " is '" + (v.length > 40 ? v.slice(0, 40) + "…" : v) + "'"]);
      });
    }
    byRules.forEach(function (r) { g3.push(["info", "Hidden by rule: " + (r.label || r.field + " " + r.mode + " '" + r.value + "'")]); });
    groups.push(["", C.isEnded(rec) ? [["info", endedText(rec)], ["unend", "Bring back from Ended"]] : [!C.progressIds(cur).length ? null : C.isNA(cur, rec) && !rec.ignored ? ["unna", "Take N/A off"] : ["rowna", "Mark as N/A…"], ["end", "End…"], ["sub", rec.ignored ? "Ignored" : "Ignore", g3]].filter(Boolean)]);
    groups.push(["", g2]);
    groups.push(["", [["delete", "Delete this row…"]]]);
    var items = [];
    groups.forEach(function (g, i) {
      if (i) items.push(["-"]);
      if (g[0]) items.push(["h", g[0]]);
      items = items.concat(g[1]);
    });
    function itemHTML(it) {
      if (it[0] === "-") return "<hr>";
      if (it[0] === "h") return '<div class="mhead">' + esc(it[1]) + "</div>";
      if (it[0] === "info") return '<div class="hint" style="padding:6px 10px">' + esc(it[1]) + "</div>";
      if (it[0] === "sub") return '<div class="msub"><button type="button" class="msubbtn">' + esc(it[1]) + '<span class="marr">›</span></button><div class="menu-list submenu">' + it[2].map(itemHTML).join("") + "</div></div>";
      var why = { rowna: "Nothing is needed. It stays in the list", end: "Finished with. It's kept under Ended", "delete": "Only for mistakes. Removes it for everyone", renew: "Go through the steps again" }[it[0]];
      return '<button data-m="' + esc(it[0]) + '"' + (it[0] === "delete" ? ' style="color:#c23a3a"' : "") + ">" + esc(it[1]) + (why ? "<small>" + esc(why) + "</small>" : "") + "</button>";
    }
    var p = openPop(anchor, '<div class="menu-list">' + items.map(itemHTML).join("") + "</div>");
    p.style.overflow = "visible";
    p.querySelectorAll(".msubbtn").forEach(function (b) {
      b.addEventListener("click", function (e) { e.stopPropagation(); b.parentNode.classList.toggle("open"); });
    });
    p.addEventListener("click", function (e) {
      var b = e.target.closest("[data-m]"); if (!b) return;
      var m = b.getAttribute("data-m");
      closePop();
      if (m === "end") endRows([rec]);
      else if (m === "unend") bringBack([rec]);
      else if (m === "vac") setVacant(rec, !isVacant(rec));
      else if (m === "rowna") naRows([rec]);
      else if (m === "unna") undoNA([rec]);
      else if (m === "ignore") updateRecord(rec, { ignored: true });
      else if (m === "unignore") updateRecord(rec, { ignored: false });
      else if (m.indexOf("rule:") === 0) { var c = colById(m.slice(5)); addRule(c.id, "equals", rec.fields[c.id]); }
      else if (m === "history") showHistory(rec);
      else if (m === "renew") startRenewals([rec]);
      else if (m === "comments") showComments(rec);
      else if (m.indexOf("tpl:") === 0) openOutlook(cur, [rec], tplById(m.slice(4)));
      else if (m.indexOf("tplAll:") === 0) openOutlook(cur, allL, tplById(m.slice(7)));
      else if (m === "ten90") showTen90(rec);
      else if (m === "copy") copyText(keyCols.map(function (c) { return rec.fields[c.id] || ""; }).join(", "));
      else if (m === "delete") confirmBox("Delete this row?", "This removes " + esc(keyCols.map(function (c) { return rec.fields[c.id] || ""; }).join(", ")) +
        " and its ticks for everyone. It can't be undone (the change history keeps a record).", "Delete", async function () {
          await deleteRecords([rec]);
        });
    });
  }

  // ================================================================= modals
  function modal(title, bodyHTML, footHTML, wide) {
    var back = document.createElement("div");
    back.className = "modal-back";
    back.innerHTML = '<div class="modal' + (wide ? " wide" : "") + '" role="dialog" aria-label="' + esc(title) + '"><header><h3>' + esc(title) +
      '</h3><button class="x" aria-label="Close">×</button></header><div class="body">' + bodyHTML + "</div>" + (footHTML ? "<footer>" + footHTML + "</footer>" : "") + "</div>";
    document.body.appendChild(back);
    back.querySelector(".x").onclick = function () { back.remove(); };
    back.addEventListener("mousedown", function (e) { if (e.target === back) back.remove(); });
    back.q = function (s) { return back.querySelector(s); };
    if (view === "section" && cur) secModal(back, cur);
    return back;
  }
  function confirmBox(title, html, okLabel, onOk) {
    var m = modal(title, "<p>" + html + "</p>", '<button class="btn" data-c="no">Cancel</button><button class="btn primary" data-c="ok">' + esc(okLabel) + "</button>");
    m.q('[data-c="no"]').onclick = function () { m.remove(); };
    m.q('[data-c="ok"]').onclick = function () { m.remove(); onOk(); };
  }

  // ---------- your columns (show / hide, widths)
  $("secHelpBtn").addEventListener("click", showSecHelp);
  $("viewColsBtn").addEventListener("click", function () {
    var m = modal("Columns - your view", '<p class="note">Choose which columns you see. This only changes your own screen. Drag a column\'s right edge in the grid to make it wider or narrower (double-click the edge to reset).</p>' +
      '<div class="collist">' + (C.progressIds(cur).length ? [{ id: "__stage", label: "Stage", kind: "stage" }] : []).concat(cols()).map(function (c) {
        var on = c.id === "__stage" ? prefs.vis.__stage !== false : isShown(c);
        return '<label class="chk" style="padding:6px;border:1px solid #eef1f5;border-radius:8px"><input type="checkbox" data-v="' + esc(c.id) + '"' + (on ? " checked" : "") + "> " +
          esc(c.label) + ' <span class="hint" style="margin-left:auto">' + kindName(c.kind) + "</span></label>";
      }).join("") + "</div>",
      '<button class="btn" id="cvAll">Show all</button><button class="btn" id="cvReset">Reset to standard</button><button class="btn" id="cvW">Reset widths</button><button class="btn primary" id="cvDone">Done</button>');
    m.addEventListener("change", function (e) {
      var cb = e.target.closest("[data-v]"); if (!cb) return;
      prefs.vis[cb.getAttribute("data-v")] = cb.checked; savePrefs(); render();
    });
    m.q("#cvAll").onclick = function () { prefs.vis.__stage = true; cols().forEach(function (c) { prefs.vis[c.id] = true; }); savePrefs(); render(); m.querySelectorAll("[data-v]").forEach(function (x) { x.checked = true; }); };
    m.q("#cvReset").onclick = function () { prefs.vis = {}; savePrefs(); render(); m.querySelectorAll("[data-v]").forEach(function (x) { var c = colById(x.getAttribute("data-v")); x.checked = c ? isShown(c) : true; }); };
    m.q("#cvW").onclick = function () { prefs.widths = {}; savePrefs(); render(); toast("Column widths reset"); };
    m.q("#cvDone").onclick = function () { m.remove(); };
  });
  // ---------- right-click a column heading: hide it (just for you or for everyone) or delete it
  $("grid").addEventListener("contextmenu", function (e) {
    var th = e.target.closest("th[data-col]"); if (!th) return;
    e.preventDefault();
    var id = th.getAttribute("data-col"), sc = shownCols().filter(function (c) { return c.id === id; })[0]; if (!sc) return;
    var real = sc.kind === "contact" ? sc.parts : sc.kind === "stage" ? [] : [sc];
    var name = sc.kind === "contact" ? "Contact" : sc.label;
    var items = '<button data-cm="sortA">Sort A → Z</button><button data-cm="sortZ">Sort Z → A</button><hr>' +
      '<button data-cm="hideMe">Hide "' + esc(name) + '" - just for me</button>' +
      (me.is_admin && real.length ? '<button data-cm="hideAll">Hide "' + esc(name) + '" - for everyone</button>' : "") +
      (me.is_admin && real.length && !real.some(function (c) { return c.kind === "key"; }) ? '<hr><button data-cm="del" style="color:#c23a3a">Delete "' + esc(name) + '"…</button>' : "") +
      '<hr><div class="hint" style="padding:6px 10px">Bring it back in ' + (me.is_admin ? "Columns (yours) or Manage columns (everyone's)" : "Columns") + "</div>";
    var p = openPop(th, '<div class="menu-list">' + items + "</div>");
    p.addEventListener("click", async function (ev) {
      var b = ev.target.closest("[data-cm]"); if (!b) return;
      var m = b.getAttribute("data-cm"); closePop();
      if (m === "sortA" || m === "sortZ") { prefs.sort = { col: id, desc: m === "sortZ" }; savePrefs(); render(); return; }
      if (m === "hideMe") {
        if (sc.kind === "stage") prefs.vis.__stage = false; else real.forEach(function (c) { prefs.vis[c.id] = false; });
        savePrefs(); render(); toast('"' + name + '" hidden for you. Bring it back in Columns.'); return;
      }
      var ids = real.map(function (c) { return c.id; });
      async function saveCols(newCols, msg) {
        var r = await sb.from("sections").update({ columns: newCols }).eq("id", cur.id).select().single();
        if (r.error) return fail(r.error);
        Object.assign(cur, r.data); renderToolbar(); render(); savedNow(); toast(msg);
      }
      if (m === "hideAll") {
        ids.forEach(function (i) { delete prefs.vis[i]; }); savePrefs();
        saveCols((cur.columns || []).map(function (c) { return ids.indexOf(c.id) >= 0 ? Object.assign({}, c, { visible: false }) : c; }), '"' + name + '" hidden for everyone. Bring it back in Manage columns.');
      }
      if (m === "del") confirmBox('Delete "' + name + '"?', "The column goes from this section for everyone. What's in it is kept in the database (and in the backups), so it can be brought back.", "Delete column", function () {
        saveCols((cur.columns || []).filter(function (c) { return ids.indexOf(c.id) < 0; }), '"' + name + '" deleted');
      });
    });
  });
  function kindName(k) { return { stage: "Where each row is holding", key: "Identifies the row", text: "Text", longtext: "Long text", step: "Checkbox + date", date: "Date" }[k] || k; }

  // ---------- manage columns + section settings (admins)
  $("manageColsBtn").addEventListener("click", function () { manageColumns(); });
  function manageColumns() {
    var work = JSON.parse(JSON.stringify(cols()));
    var stepOpts = function () {
      return '<option value="">(none)</option>' + work.filter(function (c) { return c.kind === "step" && !c.todo; }).map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (cur.confirmed_col === c.id ? " selected" : "") + ">" + esc(c.label) + "</option>";
      }).join("");
    };
    var groupOpts = function () {
      return '<option value="">(no grouping)</option>' + work.filter(function (c) { return c.kind === "text" || c.kind === "key"; }).map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (cur.group_col === c.id ? " selected" : "") + ">" + esc(c.label) + "</option>";
      }).join("");
    };
    var m = modal("Manage columns and section", '<p class="note">These changes apply to everyone. Deleting a column hides it and its information from the tracker; the information itself is kept in the database.</p><p class="note">Every section shows its columns in the same order: names, Stage, contact, details, steps, expiry date, other information, then notes. The arrows change the order within each of those.</p>' +
      '<div class="collist" id="mcList"></div>' +
      '<h4>Add a column</h4><div style="display:flex;gap:8px;flex-wrap:wrap"><input type="text" id="mcNew" placeholder="Column name" style="flex:1 1 200px">' +
      '<select id="mcKind"><option value="text">Text</option><option value="longtext">Long text (notes)</option><option value="step">Checkbox + date</option><option value="date">Date</option></select>' +
      '<button class="btn" id="mcAdd">Add</button></div>' +
      '<h4>Section settings</h4><div class="formgrid">' +
      '<label>Name<input type="text" id="msName" value="' + esc(cur.name) + '"></label>' +
      '<label>Tile letters (if there\'s no logo)<input type="text" id="msShort" maxlength="4" value="' + esc(cur.short_code) + '"></label>' +
      '<label>Colour<input type="color" id="msColor" value="' + esc(cur.color) + '" style="height:34px;width:100%"></label>' +
      '<label>Counts as Done when this is ticked<select id="msConf">' + stepOpts() + "</select></label>" +

      '<label>Words for the rows (e.g. tenants)<input type="text" id="msNoun" value="' + esc(noun()) + '"></label>' +

      "</div>" +
      '<h4 style="color:#c23a3a">Delete this section</h4><p class="note">Removes the section and everything in it for everyone.</p><button class="btn danger" id="msDel">Delete section…</button>',
      '<button class="btn" id="mcCancel">Cancel</button><button class="btn primary" id="mcSave">Save changes</button>', true);
    // A date can be worked out from another date in this section (e.g. Next inspection = Last inspection + 6 months).
    function autoDateCtl(c) {
      var others = work.filter(function (o) { return o.kind === "date" && o.id !== c.id && o.auto_from !== c.id; });
      if (!others.length) return '<span class="colopts"></span>';
      return '<span class="colopts autod" title="Fill this date in automatically from another date">' +
        '<select data-f="afrom"><option value="">typed in</option>' + others.map(function (o) {
          return '<option value="' + esc(o.id) + '"' + (c.auto_from === o.id ? " selected" : "") + ">= " + esc(o.label) + "</option>"; }).join("") + "</select>" +
        (c.auto_from ? '<span>+</span><input type="number" min="1" max="120" data-f="amonths" value="' + esc(String(+c.auto_months || 6)) + '"><span>months</span>' : "") + "</span>";
    }
    function drawList() {
      m.q("#mcList").innerHTML = work.map(function (c, i) {
        var locked = c.kind === "key";
        return '<div class="colrow" data-i="' + i + '"><label class="chk" title="Shown to everyone unless they hide it"><input type="checkbox" data-f="vis"' + (c.visible !== false ? " checked" : "") + "></label>" +
          '<input type="text" data-f="label" value="' + esc(c.label) + '">' +
          '<input type="text" data-f="short" value="' + esc(c.short || "") + '" placeholder="' + esc(shortLabel(Object.assign({}, c, { short: "" }))) + '" title="Short heading shown in the grid (the full name shows on hover)">' +
          '<span class="kind">' + kindName(c.kind) + "</span>" +
          (c.kind === "step" && !c.todo ? '<span class="colopts"><label class="chk" title="A chaser (follow-up, escalation) is recorded but doesn\'t count towards the row\'s progress colour"><input type="checkbox" data-f="chaser"' + (c.chaser ? " checked" : "") + "> chaser</label>" +
            '<label class="chk" title="Can be done many times - shows a count and the last date, and clicking it lists each one (e.g. Followed up)"><input type="checkbox" data-f="multi"' + (c.multi ? " checked" : "") + "> repeats</label></span>" : c.kind === "date" ? autoDateCtl(c) : c.kind === "text" || c.todo ? '<span class="colopts"><button class="btn small" data-f="choices" title="A preset list to pick from (e.g. the people who check documents)">Choices' + (c.options && c.options.length ? " (" + c.options.length + ")" : "") + "</button></span>" : "<span></span>") +
          '<button class="btn small" data-f="up" ' + (i === 0 ? "disabled" : "") + ' title="Move left">↑</button>' +
          '<button class="btn small" data-f="down" ' + (i === work.length - 1 ? "disabled" : "") + ' title="Move right">↓</button>' +
          (locked ? '<span class="hint">used to match rows</span>' : '<button class="btn small danger" data-f="del">Delete</button>') + "<span></span></div>";
      }).join("");
    }
    drawList();
    m.q("#mcList").addEventListener("input", function (e) {
      var row = e.target.closest("[data-i]"); if (!row) return;
      var c = work[+row.getAttribute("data-i")];
      if (e.target.getAttribute("data-f") === "label") c.label = e.target.value;
      if (e.target.getAttribute("data-f") === "short") { if (e.target.value.trim()) c.short = e.target.value.trim(); else delete c.short; }
    });
    m.q("#mcList").addEventListener("change", function (e) {
      var row = e.target.closest("[data-i]"); if (!row) return;
      if (e.target.getAttribute("data-f") === "vis") work[+row.getAttribute("data-i")].visible = e.target.checked;
      if (e.target.getAttribute("data-f") === "multi") { var mc = work[+row.getAttribute("data-i")]; if (e.target.checked) mc.multi = true; else delete mc.multi; }
      if (e.target.getAttribute("data-f") === "afrom") { var ac = work[+row.getAttribute("data-i")]; if (e.target.value) { ac.auto_from = e.target.value; ac.auto_months = ac.auto_months || "6"; } else { delete ac.auto_from; delete ac.auto_months; } drawList(); return; }
      if (e.target.getAttribute("data-f") === "amonths") { var am = Math.round(+e.target.value); if (am >= 1 && am <= 120) work[+row.getAttribute("data-i")].auto_months = String(am); else e.target.value = work[+row.getAttribute("data-i")].auto_months || 6; }
      if (e.target.getAttribute("data-f") === "chaser") { var cc = work[+row.getAttribute("data-i")]; if (e.target.checked) cc.chaser = true; else delete cc.chaser; }
    });
    m.q("#mcList").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-f]"); if (!b) return;
      var i = +b.closest("[data-i]").getAttribute("data-i"), f = b.getAttribute("data-f");
      if (f === "up" && i > 0) { var t = work[i - 1]; work[i - 1] = work[i]; work[i] = t; }
      if (f === "down" && i < work.length - 1) { var t2 = work[i + 1]; work[i + 1] = work[i]; work[i] = t2; }
      if (f === "del") work.splice(i, 1);
      if (f === "choices") {
        var cc = work[i];
        var cm = modal("Choices for " + (cc.label || ""), '<p class="note">One per line. When you click a cell in this column you pick from this list (you can still type someone else). Leave it empty for a normal text box.</p>' +
          '<textarea id="chList" style="width:100%;min-height:160px">' + esc((cc.options || []).join("\n")) + "</textarea>",
          '<button class="btn" id="chNo">Cancel</button><button class="btn primary" id="chOk">Done</button>');
        cm.q("#chNo").onclick = function () { cm.remove(); };
        cm.q("#chOk").onclick = function () {
          var seen = {}, list = cm.q("#chList").value.split(/\n/).map(function (x) { return x.trim(); }).filter(function (x) { var k = x.toLowerCase(); if (!x || seen[k]) return false; seen[k] = 1; return true; });
          if (list.length) cc.options = list; else delete cc.options;
          cm.remove(); drawList();
        };
        return;
      }
      drawList();
      m.q("#msConf").innerHTML = stepOpts();
    });
    m.q("#mcAdd").onclick = function () {
      var label = m.q("#mcNew").value.trim();
      if (!label) return;
      work.push({ id: C.slugId(label, work.map(function (c) { return c.id; }).concat(cols().map(function (c) { return c.id; }))), label: label, kind: m.q("#mcKind").value, visible: true });
      m.q("#mcNew").value = "";
      drawList();
      m.q("#msConf").innerHTML = stepOpts();
    };
    m.q("#mcCancel").onclick = function () { m.remove(); };
    m.q("#mcSave").onclick = async function () {
      var settings = Object.assign({}, cur.settings || {}, { noun: m.q("#msNoun").value.trim() || undefined });
      var patch = {
        columns: work.map(function (c) { c.label = (c.label || "").trim() || c.id; return c; }),
        name: m.q("#msName").value.trim() || cur.name, short_code: m.q("#msShort").value.trim(),
        color: m.q("#msColor").value, confirmed_col: m.q("#msConf").value || null, group_col: null,
        settings: settings
      };
      var r = await sb.from("sections").update(patch).eq("id", cur.id).select().single();
      if (r.error) return fail(r.error);
      Object.assign(cur, r.data);
      m.remove(); renderSidebar(); renderToolbar(); render(); $("sectTitle").textContent = cur.name; savedNow();
      // Worked-out dates may have changed: bring every row into line, then show the result.
      if (work.some(function (c) { return c.auto_from; })) sb.rpc("run_auto_tidy").then(function (t) { if (!t.error && view === "section") loadSectionData(); }, function () { /* nightly run catches it */ });
    };
    m.q("#msDel").onclick = function () { deleteSection(cur, function () { m.remove(); }); };
  }

  // ---------- delete a section (admins): typed confirmation, automatic backup first
  async function deleteSection(sec, after) {
    var cnt = await sb.from("records").select("id", { count: "exact", head: true }).eq("section_id", sec.id);
    var n = cnt && cnt.count != null ? cnt.count : (cur && cur.id === sec.id ? records.length : 0);
    var nounS = (sec.settings && sec.settings.noun) || "rows";
    var d = modal("Delete " + sec.name + "?", "<p>This deletes the section and all " + n + " " + esc(nounS) +
      " in it, for everyone. A backup is taken automatically first, so it can be recovered from Settings → Backups if needed.</p><p>Type <b>" + esc(sec.name) + "</b> to confirm:</p><input type=\"text\" id=\"delName\" style=\"width:100%\" autocomplete=\"off\"><p class=\"hint\" id=\"delMsg\"></p>",
      '<button class="btn" id="dNo">Cancel</button><button class="btn primary" id="dYes" style="background:#c23a3a;border-color:#c23a3a">Delete section</button>');
    setTimeout(function () { d.q("#delName").focus(); }, 50);
    d.q("#dNo").onclick = function () { d.remove(); };
    d.q("#dYes").onclick = async function () {
      if (d.q("#delName").value.trim().toLowerCase() !== sec.name.trim().toLowerCase()) { d.q("#delName").style.borderColor = "#c23a3a"; d.q("#delMsg").textContent = "The name doesn't match."; return; }
      var btn = this; btn.disabled = true; d.q("#delMsg").textContent = "Taking a backup…";
      var bk = await sb.rpc("backup_now");
      if (bk.error && !confirm("The automatic backup failed (" + friendlyError(bk.error) + "). Delete anyway?")) { btn.disabled = false; d.q("#delMsg").textContent = ""; return; }
      d.q("#delMsg").textContent = "Deleting…";
      var r = await sb.from("sections").delete().eq("id", sec.id);
      if (r.error) { btn.disabled = false; return fail(r.error); }
      d.remove(); if (after) after();
      undoStack = undoStack.filter(function (u) { return u.section !== sec.id; });
      if (cur && cur.id === sec.id) cur = null;
      await loadSections();
      toast(sec.name + " deleted" + (bk.error ? "" : " (backup kept in Settings → Backups)"));
      if (view === "settings") showSettings(); else showHome();
    };
  }

  // ---------- new section (admins)
  $("newSectBtn").addEventListener("click", function () {
    var work = [{ label: "Name", kind: "key" }, { label: "Notes", kind: "longtext" }];
    var m = modal("New section", '<p class="note">For example Supplier Insurance, Gas Safety or anything else you want to track. You can change all of this later in Manage columns.</p>' +
      '<div class="formgrid"><label>Section name<input type="text" id="nsName" placeholder="e.g. Supplier Insurance"></label>' +
      '<label>Tile letters<input type="text" id="nsShort" maxlength="4" placeholder="e.g. SI"></label>' +
      '<label>Colour<input type="color" id="nsColor" value="#7c5cff" style="height:34px;width:100%"></label>' +
      '<label>Words for the rows<input type="text" id="nsNoun" placeholder="e.g. suppliers"></label></div>' +
      '<h4>Columns</h4><p class="note">The first column identifies each row (e.g. supplier name) and is used to match rows when you import a spreadsheet.</p>' +
      '<div class="collist" id="nsList"></div><div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><input type="text" id="nsNew" placeholder="Column name" style="flex:1 1 200px">' +
      '<select id="nsKind"><option value="text">Text</option><option value="longtext">Long text (notes)</option><option value="step">Checkbox + date</option><option value="date">Date</option></select>' +
      '<button class="btn" id="nsAdd">Add column</button></div>' +
      "",
      '<button class="btn" id="nsCancel">Cancel</button><button class="btn primary" id="nsCreate">Create section</button>', true);
    function draw() {
      m.q("#nsList").innerHTML = work.map(function (c, i) {
        return '<div class="colrow" data-i="' + i + '"><span></span><input type="text" data-f="label" value="' + esc(c.label) + '"><span class="kind">' + kindName(c.kind) + "</span><span></span><span></span>" +
          (i === 0 ? '<span class="hint">identifies the row</span>' : '<button class="btn small danger" data-f="del">Remove</button>') + "<span></span></div>";
      }).join("");
    }
    draw();
    m.q("#nsList").addEventListener("input", function (e) { var r = e.target.closest("[data-i]"); if (r) work[+r.getAttribute("data-i")].label = e.target.value; });
    m.q("#nsList").addEventListener("click", function (e) { var b = e.target.closest('[data-f="del"]'); if (b) { work.splice(+b.closest("[data-i]").getAttribute("data-i"), 1); draw(); } });
    m.q("#nsAdd").onclick = function () { var l = m.q("#nsNew").value.trim(); if (!l) return; work.push({ label: l, kind: m.q("#nsKind").value }); m.q("#nsNew").value = ""; draw(); };
    m.q("#nsCancel").onclick = function () { m.remove(); };
    m.q("#nsCreate").onclick = async function () {
      var name = m.q("#nsName").value.trim();
      if (!name) { m.q("#nsName").style.borderColor = "#c23a3a"; m.q("#nsName").focus(); return; }
      var ids = [], columns = work.filter(function (c) { return c.label.trim(); }).map(function (c, i) {
        var id = i === 0 ? "name" : C.slugId(c.label, ids); ids.push(id);
        return { id: id, label: c.label.trim(), kind: i === 0 ? "key" : c.kind, visible: true };
      });
      var steps = columns.filter(function (c) { return c.kind === "step"; });
      var row = { name: name, short_code: m.q("#nsShort").value.trim() || name.slice(0, 2), color: m.q("#nsColor").value,
                  position: sections.reduce(function (a, s) { return Math.max(a, s.position || 0); }, 0) + 1,
                  key_cols: ["name"], confirmed_col: steps.length ? steps[steps.length - 1].id : null, allow_na: false,
                  import_preset: "generic", show_counts: false, columns: columns, settings: { noun: m.q("#nsNoun").value.trim() || undefined, email: { every_days: chaseDays() } } };
      var r = await sb.from("sections").insert(row).select().single();
      if (r.error) return fail(r.error);
      m.remove();
      await loadSections();
      openSection(r.data.id);
    };
  });

  // ---------- add a row by hand
  $("addRowBtn").addEventListener("click", function () {
    var editable = cols().filter(function (c) { return c.kind !== "step"; });
    var must = function (c) { return c.kind === "key" && !(c.id === "name" && C.tenantOptional(cur)); };   // a property can go in before it has a tenant
    var m = modal("Add " + noun().replace(/ies$/, "y").replace(/s$/, ""), '<div class="formgrid">' + editable.map(function (c) {
      return "<label>" + esc(c.label) + (must(c) ? " *" : "") + (c.kind === "longtext" ? '<textarea data-c="' + esc(c.id) + '"></textarea>' :
        '<input type="text" data-c="' + esc(c.id) + '"' + (c.kind === "date" ? ' data-date placeholder="--/--/----"' : c.options && c.options.length ? ' list="ar_' + esc(c.id) + '" placeholder="Pick or type"' : "") + ">" + (c.kind === "text" && c.options && c.options.length ? '<datalist id="ar_' + esc(c.id) + '">' + c.options.map(function (o) { return '<option value="' + esc(o) + '">'; }).join("") + "</datalist>" : "")) + "</label>";
    }).join("") + '</div><p class="note" id="arNote" aria-live="polite" style="margin-top:12px">Only the boxes marked * are needed. You can fill in the rest later.' + (C.tenantOptional(cur) ? " No tenant yet? Leave that box blank." : "") + '</p>', '<button class="btn" id="arNo">Cancel</button><button class="btn primary" id="arYes">Add</button>', true);
    var arDoc = m.q('[data-c="document_type"]'), arExp = m.q('[data-c="expiry_date"]');
    if (arDoc && arExp) arDoc.addEventListener("input", function () { var d = docDefault(cur, arDoc.value); if (d && !arExp.value.trim()) arExp.value = C.showDate(d); });
    m.q("#arNo").onclick = function () { m.remove(); };
    m.q("#arYes").onclick = async function () {
      var fields = {}, bad = false;
      m.querySelectorAll("[data-c]").forEach(function (el) {
        var c = colById(el.getAttribute("data-c")), v = el.value.trim();
        el.style.borderColor = "";
        if (c.kind === "date" && v) { var iso = C.parseDate(v); if (!iso && !/^n\/?a$/i.test(v)) { el.style.borderColor = "#c23a3a"; bad = true; } v = iso || "N/A"; }
        if (must(c) && !v) { el.style.borderColor = "#c23a3a"; bad = true; }
        if (v) fields[c.id] = v;
      });
      if (bad) { var arn = m.q("#arNote"); arn.textContent = "Check the boxes outlined in red. The ones marked * are needed."; arn.style.color = "#b42318"; return; }
      var mk = C.makeKey(cur, fields);
      if (records.some(function (r) { return r.match_key === mk; })) { toast("There's already a row with those details.", true); return; }
      var r = await sb.from("records").insert({ section_id: cur.id, match_key: mk, fields: fields }).select().single();
      if (r.error) return fail(r.error);
      records.push(r.data); byId[r.data.id] = r.data; pageAt = 0;
      m.remove(); render(); savedNow();
    };
  });

  // ---------- ignore rules
  $("rulesBtn").addEventListener("click", showRules);
  function showRules() {
    var textCols = cols().filter(function (c) { return c.kind !== "step"; });
    var m = modal("Ignore rules", '<p class="note">Rows matching a rule are hidden from the Active view (set View to Ignored to see them). Rules also apply to future imports. Nothing is deleted.</p>' +
      '<table class="plain"><thead><tr><th>Rule</th><th>Hides</th><th></th></tr></thead><tbody id="rlBody"></tbody></table>' +
      '<h4>Add a rule</h4><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">Ignore if <select id="rlField">' +
      textCols.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.label) + "</option>"; }).join("") +
      '</select><select id="rlMode"><option value="contains">contains</option><option value="equals">is exactly</option></select><input type="text" id="rlVal" style="flex:1 1 180px" placeholder="e.g. garage"><button class="btn primary" id="rlAdd">Add rule</button></div><div id="rlPrev" class="hint" style="margin-top:8px"></div>',
      '<button class="btn" id="rlDone">Done</button>', true);
    function draw() {
      m.q("#rlBody").innerHTML = rules.length ? rules.map(function (r) {
        var n = records.filter(function (x) { return C.ruleMatches(x, r); }).length;
        var c = colById(r.field);
        return "<tr><td>" + esc((c ? c.label : r.field) + " " + (r.mode === "equals" ? "is exactly" : "contains") + " '" + r.value + "'") + "</td><td>" + n + " " + esc(noun()) +
          '</td><td><button class="btn small danger" data-del="' + esc(r.id) + '">Delete</button></td></tr>';
      }).join("") : '<tr><td colspan="3" class="hint">No rules yet.</td></tr>';
    }
    draw();
    m.q("#rlBody").addEventListener("click", async function (e) {
      var b = e.target.closest("[data-del]"); if (!b) return;
      var id = b.getAttribute("data-del");
      var r = await sb.from("ignore_rules").delete().eq("id", id);
      if (r.error) return fail(r.error);
      rules = rules.filter(function (x) { return x.id !== id; });
      draw(); render(); savedNow();
    });
    function preview() {
      var v = m.q("#rlVal").value.trim(), box = m.q("#rlPrev");
      if (!v) { box.innerHTML = ""; return; }
      var test = { field: m.q("#rlField").value, mode: m.q("#rlMode").value, value: v };
      var hits = records.filter(function (x) { return C.ruleMatches(x, test); });
      var c = colById(test.field);
      box.innerHTML = hits.length
        ? "This would hide <b>" + hits.length + " " + esc(hits.length === 1 ? noun().replace(/ies$/, "y").replace(/s$/, "") : noun()) + "</b>, for example: " +
          hits.slice(0, 5).map(function (x) { return "<i>" + esc(x.fields[test.field] || "") + "</i>"; }).join("; ") + (hits.length > 5 ? " …" : "") + "."
        : "Nothing currently matches - the rule would still apply to future imports.";
    }
    ["rlVal", "rlField", "rlMode"].forEach(function (id) { m.q("#" + id).addEventListener(id === "rlVal" ? "input" : "change", preview); });
    m.q("#rlVal").addEventListener("keydown", function (e) { if (e.key === "Enter") m.q("#rlAdd").click(); });
    m.q("#rlAdd").onclick = async function () {
      var v = m.q("#rlVal").value.trim(); if (!v) return;
      await addRule(m.q("#rlField").value, m.q("#rlMode").value, v);
      m.q("#rlVal").value = ""; preview(); draw();
    };
    m.q("#rlDone").onclick = function () { m.remove(); };
  }
  async function addRule(field, mode, value) {
    var c = colById(field);
    if (rules.some(function (r) { return r.field === field && r.mode === mode && C.norm(r.value) === C.norm(value); })) { toast("That rule already exists."); return; }
    var row = { section_id: cur.id, field: field, mode: mode, value: value, label: (c ? c.label : field) + " " + (mode === "equals" ? "is" : "contains") + " '" + value + "'" };
    var r = await sb.from("ignore_rules").insert(row).select().single();
    if (r.error) return fail(r.error);
    rules.push(r.data);
    render(); savedNow();
    toast("Rule added: " + row.label + " (" + records.filter(function (x) { return C.ruleMatches(x, r.data); }).length + " hidden)");
  }

  // ---------- change history
  async function showHistory(rec) {
    var m = modal("Change history", '<p class="hint">Loading…</p>', '<button class="btn" id="hDone">Close</button>', true);
    m.q("#hDone").onclick = function () { m.remove(); };
    var r = await sb.from("record_history").select("*").eq("record_id", rec.id).order("changed_at", { ascending: false }).limit(200);
    if (r.error) { m.q(".body").innerHTML = "<p>" + esc(friendlyError(r.error)) + "</p>"; return; }
    var rounds = (rec.meta && rec.meta.rounds) || [];
    var roundsHTML = rounds.length ? "<h4>Previous rounds</h4><table class=\"plain\"><thead><tr><th>Round</th><th>Ended</th><th>Steps done then</th><th>Expiry then</th></tr></thead><tbody>" +
      rounds.map(function (rd, i) {
        var st = cols().filter(function (c) { return c.kind === "step" && rd.steps && rd.steps[c.id]; }).map(function (c) {
          var s = rd.steps[c.id]; return esc(c.label) + (s.items ? ": " + esc(C.todoText(s)) : s.v === "na" ? " (N/A)" : s.v === "no" ? " (No)" : s.d ? " " + C.showDate(s.d) : ""); }).join("<br>");
        return "<tr><td>" + (i + 1) + "</td><td>" + esc(C.showDate(rd.ended)) + (rd.why ? '<div class="hint">' + esc(rd.why) + "</div>" : "") + "</td><td>" + (st || "-") + "</td><td>" +
          Object.keys(rd.expiry || {}).map(function (k) { return esc(C.showDate(rd.expiry[k])); }).join(", ") + "</td></tr>";
      }).reverse().join("") + "</tbody></table><h4>All changes</h4>" : "";
    function val(v) {
      if (v == null) return "blank";
      if (typeof v === "object") return v.items ? C.todoText(v) || "blank" : v.v === "na" ? "N/A" : v.v === "no" ? "No / issue" : v.v === true ? "ticked" + (v.d ? " " + C.showDate(v.d) : "") : "not done";
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return C.showDate(v);
      return "'" + v + "'";
    }
    var olds = removedCols(cur).filter(function (c) { return c && c.id && c.kind === "step" && rec.steps && rec.steps[c.id]; });   // ticks from steps that have since been taken out
    if (olds.length) roundsHTML = '<h4>Ticks from the old steps</h4><p class="oldt">' + olds.map(function (c) { return "<b>" + esc(c.label) + "</b>: " + esc(val(rec.steps[c.id])); }).join("<br>") + "</p>" + (roundsHTML || "<h4>All changes</h4>");
    m.q(".body").innerHTML = roundsHTML + (r.data.length ? '<table class="plain"><thead><tr><th>When</th><th>Who</th><th>What changed</th></tr></thead><tbody>' + r.data.map(function (h) {
      var what = h.action === "added" ? "Added" : h.action === "deleted" ? "Deleted" : Object.keys(h.changes || {}).map(function (k) {
        var c = colById(k), ch = h.changes[k];
        if (k === "ignored") return ch.to ? "Ignored" : "Stopped ignoring";
        return esc(c ? shortLabel(c) : oldLabel(cur, k) || k) + ": " + esc(val(ch.from)) + " → " + esc(val(ch.to));
      }).join("<br>");
      return "<tr><td>" + esc(nowStampFrom(h.changed_at)) + "</td><td>" + esc(h.changed_by || "") + "</td><td>" + what + "</td></tr>";
    }).join("") + "</tbody></table>" : '<p class="hint">No changes recorded yet.</p>');
  }
  function showTen90(rec) {
    var t = (rec.meta && rec.meta.tenninety) || {};
    var rows = [["10ninety ID", t.id], ["Reference", t.reference], ["Address in 10ninety", t.source_address], ["Landlord", t.landlord], ["Landlord email", t.landlord_email],
      ["Landlord tel", t.landlord_tel], ["Tenant", t.tenant], ["Tenant tel", t.tenant_tel], ["Tenant email", t.tenant_email], ["Service", t.service],
      ["Responsibility", t.responsibility || rec.fields.responsibility], ["Keys", t.keys], ["Note", t.note], ["Expiry on last import", C.showDate(t.last_import_expiry)],
      ["First imported", C.showDate(t.first_import_date)], ["Last imported", C.showDate(t.last_import_date)]];
    var hist = (t.expiry_history || []).map(function (h) { return C.showDate(h.previous) + " → " + C.showDate(h["new"]) + " (" + C.showDate(h.imported_on) + ")"; });
    var m = modal("10ninety details", '<table class="plain"><tbody>' + rows.filter(function (x) { return x[1]; }).map(function (x) {
      return "<tr><th style=\"width:200px\">" + esc(x[0]) + "</th><td>" + esc(x[1]) + "</td></tr>";
    }).join("") + (hist.length ? "<tr><th>Expiry changes</th><td>" + hist.map(esc).join("<br>") + "</td></tr>" : "") + "</tbody></table>",
      '<button class="btn" id="tDone">Close</button>');
    m.q("#tDone").onclick = function () { m.remove(); };
  }

  // ================================================================= import
  $("importBtn").addEventListener("click", function (ev) {
    if (ev.isTrusted) window.__syncKind = null;   // opened by hand: not part of a sync
    var preset = cur.import_preset;
    var what = preset === "rtr_10ninety" ? "the 10ninety tenant export (or any Excel/CSV with Tenant and Property columns)" :
      preset === "ins_10ninety" ? "the 10ninety Property Insurance Alerts export" :
      "an Excel or CSV file whose headings match this section's column names (" + cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return c.label; }).join(", ") + " at least)";
    var bring = false;   // the one-off move from the desktop trackers was done long ago
    var first = bring && !records.length;
    var bringHTML = bring ? '<div class="dup" style="background:#f3f7ff;border-color:#c9d8f6"><h4 style="margin-top:0">' + (first ? "A. " : "B. ") + "One-off: bring across from the desktop tracker</h4><p class=\"note\">Choose " +
        (preset === "rtr_10ninety" ? "<b>rtr_data.json</b> from the <i>RTR Tracker</i> folder" : "<b>insurance_tracker_data.json</b> from the <i>Insurance Tracker</i> folder") +
        ' on your Desktop. Everything comes across: ticks, dates, N/A, notes, columns, ignore rules and import history.</p><label class="dropzone" for="impJson"><b>Drag the .json file here</b> or click to choose it<input type="file" id="impJson" accept=".json"></label><div id="jsonOut"></div></div>' : "";
    var newHTML = '<div id="impPick"><p class="note" style="margin-top:0">Choose ' + esc(what) + ". You'll see every change before anything is saved.</p>" +
      '<label class="dropzone" for="impFile"><b>Drag the file here</b> or click to choose it<input type="file" id="impFile" accept=".xls,.xlsx,.xlsm,.xlsb,.csv,.htm,.html,.json"></label>' +
      '<details class="guidebox"><summary>How to get this file from 10ninety</summary>' + guideHTML(cur) + '</details></div><div id="impOut"></div>';
    var m = modal("Import into " + cur.name, first ? bringHTML + newHTML : newHTML + bringHTML,
      '<button class="btn" id="impClose">Close</button><button class="btn primary hidden" id="impGo">Import</button>');
    secModal(m, cur);
    m.q("#impClose").onclick = function () { m.remove(); };
    m.q("#impFile").addEventListener("change", function () {
      var f = this.files[0]; if (!f) return;
      if (/\.json$/i.test(f.name)) {
        if (!bring) { m.q("#impOut").innerHTML = '<p style="color:#c23a3a">That\'s a desktop tracker data file. Those were brought across long ago, so it can\'t be imported here.</p>'; return; }
        importOldJson(m, f, m.q("#impOut")); return;
      }
      previewImport(m, f);
    });
    var j = m.q("#impJson"); if (j) j.addEventListener("change", function () {
      var f = this.files[0]; if (!f) return;
      if (!/\.json$/i.test(f.name)) { m.q("#jsonOut").innerHTML = '<p style="color:#c23a3a">This box only takes the desktop tracker\'s .json data file. Spreadsheets go in the "Import a new export" box.</p>'; return; }
      importOldJson(m, f, m.q("#jsonOut"));
    });
    // Drag and drop: drop a file on either box (or anywhere in this window - it goes to the right box).
    function feed(input, file) {
      var dt = new DataTransfer(); dt.items.add(file); input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    var dlg = m.q(".modal");
    dlg.addEventListener("dragover", function (e) { if (e.dataTransfer && [].indexOf.call(e.dataTransfer.types, "Files") >= 0) { e.preventDefault(); dlg.classList.add("dragging"); } });
    dlg.addEventListener("dragleave", function (e) { if (!dlg.contains(e.relatedTarget)) dlg.classList.remove("dragging"); });
    dlg.addEventListener("drop", function (e) {
      e.preventDefault(); dlg.classList.remove("dragging");
      var f = e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return;
      var zone = e.target.closest(".dropzone"), inp = zone && zone.querySelector("input[type=file]");
      if (!inp) inp = /\.json$/i.test(f.name) && m.q("#impJson") ? m.q("#impJson") : m.q("#impFile");
      feed(inp, f);
    });
  });

  function readRows(file) {
    return file.arrayBuffer().then(function (buf) {
      var wb;
      var head = new TextDecoder("utf-8").decode(buf.slice(0, 2048)).toLowerCase();
      if (head.indexOf("<table") >= 0 || head.indexOf("<html") >= 0) {
        wb = XLSX.read(new TextDecoder("utf-8").decode(buf), { type: "string", cellDates: true, raw: true });  // 10ninety .xls = HTML table
      } else {
        var b = new Uint8Array(buf);
        if ((b[0] === 0x50 && b[1] === 0x4B) || (b[0] === 0xD0 && b[1] === 0xCF)) wb = XLSX.read(buf, { type: "array", cellDates: true });   // a real Excel file
        else {   // CSV: keep every cell as typed. Left to itself the reader takes 07/12/2026 as the American 12 July, and drops a phone's first 0.
          var txt; try { txt = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (e) { txt = new TextDecoder("windows-1252").decode(buf); }
          wb = XLSX.read(txt.replace(/^\uFEFF/, ""), { type: "string", raw: true });
        }
      }
      var ws = wb.Sheets[wb.SheetNames[0]];
      return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
    });
  }

  async function previewImport(m, file) {
    var out = m.q("#impOut");
    m.q("#impPick").classList.add("hidden"); m.q("#impGo").classList.add("hidden");
    out.innerHTML = '<p class="hint">Reading ' + esc(file.name) + "…</p>";
    var rows2d, plan;
    try {
      rows2d = await readRows(file);
      plan = cur.import_preset === "rtr_10ninety" ? C.planRtrImport(cur, records, rows2d) :
        cur.import_preset === "ins_10ninety" ? C.planInsImport(cur, records, rows2d) : C.planGenericImport(cur, records, rows2d);
    } catch (e) { m.q("#impPick").classList.remove("hidden"); m.q("#impFile").value = ""; out.innerHTML = '<p style="color:#c23a3a">' + esc(e.message || e) + "</p>"; return; }
    var items = plan.items, n = {};
    // Rows your ignore rules would hide aren't added at all - they'd only sit hidden as "new".
    items.forEach(function (i) {
      if (i.status !== "new") return;
      var f = i.fields || (i.row ? { property: i.row.address } : null);
      var hit = f && C.matchingRules({ fields: f }, rules)[0];
      if (hit) { i.status = "skip"; i.reason = "Matches your ignore rule: " + (hit.label || hit.field + " " + hit.mode + " '" + hit.value + "'") + " - not added."; }
    });
    items.forEach(function (i) {
      if (i.status !== "new") return;
      var f = i.fields || (i.row ? { property: i.row.address } : null);
      if (!f) return;
      var sim = C.similarTo(cur, records, f);
      if (sim) { i.cands = [sim.rec]; i.reason = (i.reason || "") + " Possible match already in the tracker: " + cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return sim.rec.fields[c.id] || ""; }).join(" · ") + " (" + sim.why.toLowerCase() + ")."; i.possible = true; }
    });
    var fresh = items.filter(function (i) { return i.status === "new" && !i.possible && (i.fields || i.row); });
    if (fresh.length && fresh.length <= 300) {
      out.innerHTML = '<p class="hint">Checking ' + fresh.length + " new-looking row" + (fresh.length > 1 ? "s" : "") + " with AI for anything already in the tracker…</p>";
      var ff = fresh.map(function (i) { return i.fields || { property: i.row.address }; });
      var vecs = await aiEmbed(ff.map(function (f) { return aiText(cur, f); }));
      if (vecs) {
        await pool(fresh.map(function (i, k) {
          return async function () {
            if (!vecs[k]) return;
            var r = await sb.rpc("ai_nearest", { p_section: cur.id, p_vec: vecs[k], p_k: 3 });
            if (r.error) return;
            for (var j = 0; j < (r.data || []).length; j++) {
              var hit = byId[r.data[j].record_id];
              if (!hit) continue;
              var g = C.aiGate(cur, { fields: ff[k] }, hit, r.data[j].similarity);
              if (g) {
                i.possible = true; i.ai = true; i.cands = (i.cands || []).concat([hit]);
                i.reason = (i.reason || "") + " Possible match already in the tracker: " + aiText(cur, hit.fields) + " (" + g.why + ", " + Math.round(g.score * 100) + "% alike).";
                break;
              }
            }
          };
        }), 6);
      }
    }
    if (window.__syncKind || cur.import_preset === "ins_10ninety" || /SuppliersWithPL/i.test(file.name)) C.markFinished(cur, items);
    items.forEach(function (i) { n[i.status] = (n[i.status] || 0) + 1; });
    var ins = cur.import_preset === "ins_10ninety";
    items.forEach(function (i) {
      if (i.status !== "new" || !i.possible) return;
      if (ins) { if (i.ai) i.status = "review"; }
      else if (cur.import_preset !== "rtr_10ninety" || i.ai) i.status = "check";
    });
    var nRenew = 0;
    items.forEach(function (i) {
      if (i.target && (i.status === "matched" || i.status === "update" || i.status === "differs" || i.status === "same") && !i.wellInDate && C.dueAgain(cur, i.target)) {
        i.renew = true; nRenew++;
        i.reason = "Finished, but it has run out - it will say Renew (the ticks stay until you start the renewal). " + (i.reason || "");
      }
    });
    var keyLabel = function (i) {
      if (ins) return i.row.address + (i.row.landlord ? " · " + i.row.landlord : "");
      return cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return i.fields[c.id] || ""; }).join(" · ");
    };
    // What each row would change, one line per change with its own tick. Ticked to begin with: new rows, blanks being filled in and
    // later expiry dates. A different value for something already filled in stays as it is unless it's ticked.
    var expId = (C.expiryCols(cur)[0] || {}).id, one = ins ? "property" : noun().replace(/ies$/, "y").replace(/s$/, "");
    var say = function (id, v) { var c = colById(id); return c && c.kind === "date" ? C.showDate(v) : String(v); };
    var ask = [], fresh2 = [], back = [], change = [], same = [], left = [], nLines = 0;
    items.forEach(function (i, idx) {
      if (i.status === "review" || i.status === "check") { ask.push(idx); return; }
      if (i.status === "new") { fresh2.push(idx); return; }
      if (i.status === "duplicate" || i.status === "skip") { left.push(idx); return; }
      var L = [], t = i.target, put = function (f, to, on, note) { L.push({ f: f, from: t.fields[f] || "", to: to, on: on, note: note || "" }); };
      if (ins) { var res = C.insApply(i, t, "", new Date().toISOString()); Object.keys(res.fields).forEach(function (f) { if (f === "notes") L.push({ f: f, from: "", to: "add “" + i.row.licence_notes + "”", on: true, note: "" }); else put(f, res.fields[f], true); }); }
      else {
        Object.keys(i.changes || {}).forEach(function (f) { put(f, i.changes[f], true); });
        Object.keys(i.diffs || {}).forEach(function (f) {
          var d = i.diffs[f], late = f === expId && C.laterDate(d.to, d.from), early = f === expId && C.laterDate(d.from, d.to);
          put(f, d.to, late, early ? "10ninety's date is earlier" : "");
        });
      }
      if (i.finish) { var e = L.filter(function (x) { return x.f === expId; })[0]; if (e) e.done = true; else L.push({ f: "finish", on: true, done: true }); }
      if (C.isEnded(t)) { back.push({ idx: idx, L: L }); return; }   // in Ended, but 10ninety still has it: the person decides
      if (!L.length) { same.push(idx); return; }
      nLines += L.length; change.push({ idx: idx, L: L, open: L.some(function (x) { return !x.on; }) });
    });
    change.sort(function (x, y) { return (y.open ? 1 : 0) - (x.open ? 1 : 0); });   // the ones left for you to decide come first
    var doneName = shortLabel(colById(cur.confirmed_col) || { label: "Done" });
    var lineHTML = function (idx, x) {
      var c = colById(x.f), txt = x.f === "finish" ? "Tick " + esc(doneName) + ' <span class="hint">(10ninety has it valid until ' + esc(C.showDate(ins ? items[idx].row.expiry : items[idx].fields[expId])) + ")</span>" :
        esc(c ? shortLabel(c) : x.f) + ": " + (x.from ? '<span class="was">' + esc(say(x.f, x.from)) + "</span> → " : "") + "<b>" + esc(say(x.f, x.to)) + "</b>" + (x.done ? " and tick " + esc(doneName) : "") + (x.note ? ' <span class="hint">(' + esc(x.note) + ")</span>" : "");
      return '<label class="ichg"><input type="checkbox" data-pick="' + idx + "|" + esc(x.f) + '"' + (x.on ? " checked" : "") + "><span>" + txt + "</span></label>";
    };
    var rowHTML = function (name, sub, right) { return '<div class="irow"><div class="iname">' + esc(name) + (sub ? '<div class="hint">' + esc(sub) + "</div>" : "") + "</div><div>" + right + "</div></div>"; };
    var head = function (txt, group) { return '<div class="ihead"><h4>' + txt + "</h4>" + (group ? '<label class="chk"><input type="checkbox" data-pickall="' + group + '"> All</label>' : "") + "</div>"; };
    var fold = function (list, txt, why) { return list.length ? '<details class="ifold"><summary>' + list.length + " " + txt + "</summary>" + list.map(function (idx) { return "<div>" + esc(keyLabel(items[idx]) || "(no name)") + (why ? ' <span class="hint">' + esc(items[idx].reason || "") + "</span>" : "") + "</div>"; }).join("") + "</details>" : ""; };
    var kept = same.filter(function (idx) { return /earlier expiry/.test(items[idx].reason || "") || (ins && C.laterDate(items[idx].target.fields.expiry, items[idx].row.expiry)); });
    same = same.filter(function (idx) { return kept.indexOf(idx) < 0; });
    out.innerHTML = '<div class="ifile"><span>' + esc(file.name) + "</span>" + (window.__syncKind ? "" : '<button type="button" class="linkbtn" id="impAgain">Choose a different file</button>') + "</div>" +
      (ask.length ? head(ask.length + " might already be here") + '<p class="note">Say whether each one is the same ' + esc(one) + " or a new one. Any you skip aren't added." +
        (ask.length > 2 ? ' Set all to: <button class="btn small" data-allask="">Skip</button> <button class="btn small" data-allask="first">Same</button> <button class="btn small" data-allask="new">New</button>' : "") + "</p>" +
        ask.map(function (idx) {
          var i = items[idx], cands = (i.cands || []).filter(function (c, k, l) { return c && l.indexOf(c) === k; });
          return rowHTML(keyLabel(i), "", '<select data-choice="' + idx + '" title="' + esc(i.reason || "") + '"><option value="">Skip for now</option>' + cands.map(function (c) {
            var extra = [c.fields.company, c.fields.email].filter(Boolean).join(" · ");
            return '<option value="same:' + esc(c.id) + '"' + (C.isEnded(c) ? " data-ended" : "") + ">Same as " + esc(aiText(cur, c.fields).slice(0, 60)) + (extra ? " (" + esc(extra.slice(0, 60)) + ")" : "") + (C.isEnded(c) ? " - bring back from Ended" : "") + "</option>"; }).join("") + '<option value="new">Add as a new ' + esc(one) + "</option></select>");
        }).join("") : "") +
      (change.length ? head(change.length === 1 ? "1 " + esc(one) + " has changes" : change.length + " have changes", nLines > 1 ? "chg" : "") + '<div data-group="chg">' + change.map(function (g) {
        var i = items[g.idx], mine = cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return i.target.fields[c.id] || ""; }).join(" · "), theirs = ins ? i.row.address : keyLabel(i);
        return rowHTML(mine, C.norm(theirs) !== C.norm(mine) ? "On 10ninety: " + theirs : "", g.L.map(function (x) { return lineHTML(g.idx, x); }).join(""));
      }).join("") + "</div>" : "") +
      (back.length ? head(back.length + " ended before, back on 10ninety", back.length > 1 ? "back" : "") + '<p class="note">Tick any that should come back from Ended. The rest stay ended.</p><div data-group="back">' + back.map(function (g) {
        var t = items[g.idx].target;
        return rowHTML(recLabel(cur, t), endedText(t), '<label class="ichg"><input type="checkbox" data-pick="' + g.idx + '|back"><span>Bring back</span></label>');
      }).join("") + "</div>" : "") +
      (fresh2.length ? head(fresh2.length + " new", fresh2.length > 1 ? "new" : "") +
        (C.progressIds(cur).length ? '<p class="note">Start as <select id="optStart"><option value="">Not started</option><option value="done">Already done</option></select></p>' : "") +
        '<div data-group="new">' + fresh2.map(function (idx) {
          var i = items[idx], ex = ins ? i.row.expiry : (i.fields || {})[expId];
          return rowHTML(keyLabel(i), "", '<label class="ichg"><input type="checkbox" data-pick="' + idx + '|add" checked><span>Add' + (ex ? ', expiry date <b>' + esc(say(expId, ex)) + "</b>" : "") + (i.finish ? " and tick " + esc(doneName) : "") + (i.possible ? ' <span class="hint">' + esc(i.reason || "") + "</span>" : "") + "</span></label>");
        }).join("") + "</div>" : "") +
      (!ask.length && !change.length && !fresh2.length && !back.length ? '<p class="inone">Everything already matches. Nothing needs changing.</p>' : "") +
      (nRenew ? '<p class="note" style="margin-top:12px">' + nRenew + (nRenew === 1 ? " finished row has run out and will say Renew." : " finished rows have run out and will say Renew.") + " No ticks are cleared.</p>" : "") +
      fold(kept, "kept as they are, because 10ninety's date is earlier", false) + fold(same, "already up to date", false) + fold(left, "left out", true);
    var go = m.q("#impGo"), picks = function () { return [].slice.call(out.querySelectorAll("[data-pick]")); };
    function count() {
      var k = picks().filter(function (x) { return x.checked; }).length + [].filter.call(out.querySelectorAll("[data-choice]"), function (s) { return s.value; }).length;
      go.textContent = k ? "Import " + k + (k === 1 ? " change" : " changes") : "Finish, no changes";
      out.querySelectorAll("[data-pickall]").forEach(function (b) {
        var l = [].slice.call(out.querySelectorAll('[data-group="' + b.getAttribute("data-pickall") + '"] [data-pick]')), on = l.filter(function (x) { return x.checked; }).length;
        b.checked = on === l.length; b.indeterminate = on > 0 && on < l.length;
      });
    }
    go.classList.remove("hidden"); go.disabled = false; count();
    if (m.q("#impAgain")) m.q("#impAgain").onclick = function () { out.innerHTML = ""; go.classList.add("hidden"); m.q("#impFile").value = ""; m.q("#impPick").classList.remove("hidden"); };
    out.onchange = function (e) {
      var g = e.target.getAttribute("data-pickall");
      if (g) out.querySelectorAll('[data-group="' + g + '"] [data-pick]').forEach(function (x) { x.checked = e.target.checked; });
      count();
    };
    out.onclick = function (e) {
      var b = e.target.closest("[data-allask]"); if (!b) return;
      var v = b.getAttribute("data-allask");
      out.querySelectorAll("[data-choice]").forEach(function (s) {
        if (v === "first") { var o = [].filter.call(s.options, function (x) { return /^same:/.test(x.value) && !x.hasAttribute("data-ended"); })[0]; s.value = o ? o.value : ""; }
        else s.value = v;
      });
      count();
    };
    go.onclick = function () {
      go.disabled = true; go.textContent = "Importing…";
      var choices = {}, on = {};
      out.querySelectorAll("[data-choice]").forEach(function (s) { if (s.value) choices[s.getAttribute("data-choice")] = s.value; });
      picks().forEach(function (x) { on[x.getAttribute("data-pick")] = x.checked; });
      back.forEach(function (g) { if (on[g.idx + "|back"]) g.L.forEach(function (x) { if (x.on) on[g.idx + "|" + x.f] = true; }); });   // it comes back with what 10ninety fills in
      applyImport(m, file.name, plan, { on: on, choices: choices, startDone: !!(m.q("#optStart") && m.q("#optStart").value === "done") });
    };
  }

  async function pool(tasks, size) {
    var i = 0, errors = [];
    async function worker() { while (i < tasks.length) { var t = tasks[i++]; try { await t(); } catch (e) { errors.push(e); } } }
    var ws = []; for (var k = 0; k < size; k++) ws.push(worker());
    await Promise.all(ws);
    return errors;
  }

  async function applyImport(m, fileName, plan, opt) {
    var ins = cur.import_preset === "ins_10ninety";
    var nowIso = new Date().toISOString();
    var batchId = uuid();
    var label = nowStamp() + " (" + fileName + ")";
    var batch = { id: batchId, section_id: cur.id, source: fileName, label: label, stats: {}, rows_log: [] };
    var r = await sb.from("import_batches").insert(batch).select().single();
    if (r.error) return fail(r.error);
    var reset = await sb.from("records").update({ is_new: false }).eq("section_id", cur.id).eq("is_new", true);
    if (reset.error) return fail(reset.error);
    var updates = [], inserts = [], log = [], stats = { total_rows: plan.items.length, matched: 0, "new": 0, updated: 0, review: 0, duplicates: 0, skipped: 0, expiry_updates: 0 };
    var choices = opt.choices || {}, expId = (C.expiryCols(cur)[0] || {}).id;
    var finishSteps = function (it, steps) { var o = Object.assign({}, steps); if (it.finish) { o[cur.confirmed_col] = it.finish; stats.finished = (stats.finished || 0) + 1; } return o; };
    var doneSteps = {};
    if (opt.startDone) C.progressIds(cur).forEach(function (id) { doneSteps[id] = { v: true }; });   // no date: it was done before the tracker
    plan.items.forEach(function (it, idx) {
      var choice = choices[idx] || "", picked = function (f) { return opt.on[idx + "|" + f] === true; };
      if (it.target && !choice && /^(matched|update|differs|same)$/.test(it.status) && C.isEnded(it.target) && !picked("back")) {
        log.push({ row: recLabel(cur, it.target), outcome: "left in Ended", reason: endedText(it.target) }); return;
      }
      if (it.target && it.finish && !picked("finish") && !picked(expId)) it = Object.assign({}, it, { finish: null });
      if (choice && (it.status === "review" || it.status === "check")) {
        var same = /^same:/.test(choice) ? byId[choice.slice(5)] : null;
        if (same && ins) { it = Object.assign({}, it, { status: "matched", target: same, method: "your choice", reason: "You chose: same as " + (same.fields.property || "") + "." }); }
        else if (same) {
          var fills = {}; Object.keys(it.fields || {}).forEach(function (f) { if (it.fields[f] && !same.fields[f]) fills[f] = it.fields[f]; });
          if (Object.keys(fills).length) stats.updated++;
          var pS = { fields: Object.assign({}, same.fields, fills), meta: Object.assign({}, same.meta, { last_seen_in_import: nowIso, last_import_source: fileName }) };
          var exC = C.expiryCols(cur)[0];
          if (it.finish && exC && !C.isNA(cur, same) && !(same.fields[exC.id] > it.fields[exC.id] && /^\d{4}-/.test(same.fields[exC.id]))) {
            pS.fields[exC.id] = it.fields[exC.id]; pS.steps = finishSteps(it, same.steps); delete pS.meta.due_again;
          }
          updates.push({ rec: same, patch: pS });
          log.push({ row: aiText(cur, it.fields || {}), outcome: "same as existing (your choice)", reason: aiText(cur, same.fields) });
          return;
        } else if (choice === "new") {
          it = Object.assign({}, it, { status: "new", key: it.key || C.makeKey(cur, it.fields || {}) });
          if (ins) it.reason = "You chose: add as new.";
        }
      }
      if (ins) {
        var chosen = it.status === "matched" || (it.status === "new" && (picked("add") || choice === "new"));
        if (it.status === "review") stats.review++;
        if (it.status === "duplicate") stats.duplicates++;
        if (!chosen) { log.push({ address: it.row.address, outcome: it.status, reason: it.status === "new" ? "Not ticked" : it.reason, candidates: it.candidates || [] }); return; }
        // A change that wasn't ticked is left out here, but 10ninety's own details are still kept for reference.
        var row = it.row;
        if (it.status === "matched" && !choice) row = Object.assign({}, row, picked("expiry") ? {} : { expiry: "" }, picked("licence_type") ? {} : { licence_type: "" }, picked("notes") ? {} : { licence_notes: "" });
        var res = C.insApply(Object.assign({}, it, { row: row }), it.target || null, batchId, nowIso);
        Object.keys(res.meta.tenninety).forEach(function (k) { if (k in row && row[k] !== it.row[k]) res.meta.tenninety[k] = it.row[k]; });
        res.meta.tenninety.last_import_expiry = it.row.expiry || "";
        if (res.fields.expiry) stats.expiry_updates++;
        if (it.status === "matched") {
          stats.matched++;
          var t = it.target, patchI = { fields: Object.assign({}, t.fields, res.fields), meta: res.meta };
          if (it.renew) { patchI.meta = Object.assign({}, patchI.meta, { due_again: { on: nowIso.slice(0, 10), source: fileName } }); stats.due_again = (stats.due_again || 0) + 1; }
          if (it.finish) { patchI.steps = Object.assign({}, t.steps); patchI.steps[cur.confirmed_col] = it.finish; delete patchI.meta.due_again; stats.finished = (stats.finished || 0) + 1; }
          updates.push({ rec: t, patch: patchI });
          log.push({ address: it.row.address, outcome: "Matched by " + it.method, reason: [it.reason, res.note].filter(Boolean).join(" ") });
        } else {
          stats["new"]++;
          inserts.push({ section_id: cur.id, match_key: C.makeKey(cur, res.fields), fields: res.fields, steps: finishSteps(it, opt.startDone ? doneSteps : {}),
                         meta: opt.startDone ? Object.assign({}, res.meta, { started_complete: true }) : res.meta, is_new: !opt.startDone, batch_id: batchId });
          log.push({ address: it.row.address, outcome: "New property added", reason: res.note });
        }
      } else {
        if (it.status === "update" || it.status === "differs" || it.status === "same") {
          var ch = {};
          Object.keys(it.changes || {}).forEach(function (f) { if (picked(f)) ch[f] = it.changes[f]; });
          Object.keys(it.diffs || {}).forEach(function (f) { if (picked(f)) ch[f] = it.diffs[f].to; });
          if (Object.keys(ch).length) stats.updated++;
          var patchG = { fields: Object.assign({}, it.target.fields, ch), meta: Object.assign({}, it.target.meta, { last_seen_in_import: nowIso, last_import_source: fileName }) };
          if (it.renew) { patchG.meta.due_again = { on: nowIso.slice(0, 10), source: fileName }; stats.due_again = (stats.due_again || 0) + 1; }
          if (it.finish) { patchG.steps = finishSteps(it, it.target.steps); delete patchG.meta.due_again; }
          updates.push({ rec: it.target, patch: patchG });
        } else if (it.status === "new" && (picked("add") || choice === "new")) {
          stats["new"]++;
          inserts.push({ section_id: cur.id, match_key: it.key, fields: it.fields, steps: finishSteps(it, opt.startDone ? Object.assign({}, doneSteps, it.steps || {}) : (it.steps || {})),
                         meta: { last_seen_in_import: nowIso, last_import_source: fileName, started_complete: opt.startDone || undefined },
                         is_new: !opt.startDone, batch_id: batchId });
        } else if (it.status === "skip") stats.skipped++;
        log.push({ row: cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return (it.fields || {})[c.id] || ""; }).join(" · "), outcome: it.status, reason: it.reason });
      }
    });
    updates.forEach(function (u) {   // only ended rows you chose to bring back get this far
      if (!C.isEnded(u.rec)) return;
      u.patch.meta = Object.assign({}, u.patch.meta || u.rec.meta); delete u.patch.meta.ended; u.patch.ignored = false;
      stats.brought_back = (stats.brought_back || 0) + 1;
    });
    var errs = await pool(updates.map(function (u) {
      return function () { return sb.from("records").update(u.patch).eq("id", u.rec.id).then(function (x) { if (x.error) throw x.error; }); };
    }), 6);
    for (var i = 0; i < inserts.length; i += 200) {
      var ir = await sb.from("records").insert(inserts.slice(i, i + 200));
      if (ir.error) errs.push(ir.error);
    }
    await sb.from("import_batches").update({ stats: stats, rows_log: log }).eq("id", batchId);
    m.remove();
    if (errs.length) toast(errs.length + " row(s) couldn't be saved: " + friendlyError(errs[0]), true);
    await loadSectionData();
    F.batch = stats["new"] ? batchId : "";
    $("fBatch").value = F.batch; render();
    var msg = ins ? stats.matched + " matched, " + stats["new"] + " new, " + stats.review + " to check, " + stats.expiry_updates + " expiry dates updated" :
      stats["new"] + " new, " + stats.updated + " updated";
    refreshImportStatus();
    if (stats.brought_back) msg += ", " + stats.brought_back + " brought back from Ended";
    if (stats.finished) msg += ", " + stats.finished + " ticked Done";
    if (stats.due_again) msg += ", " + stats.due_again + " to renew";
    toast("Import done: " + msg + (stats["new"] && view === "section" ? ". Showing just the new ones; press Show all to see everyone." : "."));
    sb.rpc("run_auto_tidy").then(function () { /* routine tidying after every import */ }, function () { /* the nightly run will catch it */ });
    if (window.__syncKind && /^10ninety|Insurance|HMO|Tenants|Suppliers/.test(fileName)) {
      markSyncDone(window.__syncKind, msg); window.__syncKind = null;
if (view === "sync10") { var pg = $("pageView").firstElementChild || $("pageView"), y = pg.scrollTop, y2 = $("pageView").scrollTop, kept = {}; pg.querySelectorAll("[data-drop]").forEach(function (x) { kept[x.getAttribute("data-rid")] = x.value; }); showSync10().then(function () { pg.querySelectorAll("[data-drop]").forEach(function (x) { var v = kept[x.getAttribute("data-rid")]; if (v != null) x.value = v; }); pg.scrollTop = y; $("pageView").scrollTop = y2; }); }
    }
  }

  // ---------- one-off: the desktop tracker's JSON file
  async function importOldJson(m, file, out) {
    var conv;
    try {
      var data = JSON.parse(await file.text());
      conv = cur.import_preset === "ins_10ninety" ? C.convertOldIns(data) : C.convertOldRtr(data);
    } catch (e) { out.innerHTML = '<p style="color:#c23a3a">' + esc(e.message || e) + "</p>"; return; }
    var ticks = 0;
    conv.records.forEach(function (r) { ticks += Object.keys(r.steps).length; });
    out.innerHTML = "<p>Found <b>" + conv.records.length + "</b> " + esc(noun()) + ", <b>" + ticks + "</b> ticks/N/As, " + conv.rules.length + " ignore rules and " + conv.batches.length + " past imports." +
      (conv.restoredNo ? " Also " + conv.restoredNo + " 'No / issue' marks from your original tracker that the desktop app had dropped - they'll be put back." : "") + "</p>" +
      (records.length ? '<p style="color:#c23a3a">This section already has ' + records.length + " " + esc(noun()) + ". Bringing the file across replaces them all.</p>" : "") +
      '<button class="btn primary" data-jgo="1">Bring it across</button> <span class="hint" data-jprog="1"></span>';
    out.querySelector("[data-jgo]").onclick = async function () {
      var btn = this; btn.disabled = true;
      var prog = out.querySelector("[data-jprog]");
      try {
        prog.textContent = "Clearing…";
        var d1 = await sb.from("records").delete().eq("section_id", cur.id); if (d1.error) throw d1.error;
        var d2 = await sb.from("ignore_rules").delete().eq("section_id", cur.id); if (d2.error) throw d2.error;
        var d3 = await sb.from("import_batches").delete().eq("section_id", cur.id); if (d3.error) throw d3.error;
        prog.textContent = "Columns and settings…";
        var settings = Object.assign({}, cur.settings || {}, { new_on_top: !!conv.settings.new_on_top, brought_across: nowStamp() });
        if (conv.restoredNo) settings.allow_no = true;
        var s = await sb.from("sections").update({ columns: conv.columns, key_cols: conv.key_cols, settings: settings }).eq("id", cur.id).select().single();
        if (s.error) throw s.error;
        Object.assign(cur, s.data);
        if (conv.rules.length) {
          var rr = await sb.from("ignore_rules").insert(conv.rules.map(function (r) { return Object.assign({ section_id: cur.id }, r); }));
          if (rr.error) throw rr.error;
        }
        var map = {};
        var brows = conv.batches.map(function (b) {
          var id = uuid(); map[b.tmp] = id;
          var row = { id: id, section_id: cur.id, source: b.source, label: b.label, stats: b.stats, rows_log: b.rows_log };
          if (b.created_at) row.created_at = new Date(b.created_at).toISOString();
          return row;
        });
        if (brows.length) { var br = await sb.from("import_batches").insert(brows); if (br.error) throw br.error; }
        var recs = conv.records.map(function (r) {
          var row = { section_id: cur.id, match_key: r.match_key, fields: r.fields, steps: r.steps, meta: r.meta, ignored: r.ignored, is_new: r.is_new,
                      batch_id: r.batch_tmp ? map[r.batch_tmp] || null : null };
          if (r.created_at) row.created_at = new Date(r.created_at).toISOString();
          return row;
        });
        for (var i = 0; i < recs.length; i += 200) {
          prog.textContent = "Saving " + Math.min(i + 200, recs.length) + " of " + recs.length + "…";
          var ir = await sb.from("records").insert(recs.slice(i, i + 200));
          if (ir.error) throw ir.error;
        }
        m.remove();
        loadPrefs(); renderSidebar();
        await loadSectionData();
        toast("Done: " + recs.length + " " + noun() + " brought across." + (conv.restoredNo ? " " + conv.restoredNo + " 'No / issue' marks from your original tracker were put back." : ""));
      } catch (e) { btn.disabled = false; prog.textContent = ""; fail(e); }
    };
  }

  // ================================================================= export
  $("exportBtn").addEventListener("click", function () {
    var all = cols();
    var head = [], keys = [];
    all.forEach(function (c) {
      if (c.kind === "step") { head.push(c.label, c.label + " date"); } else head.push(c.label);
    });
    head.push("Ignored", "N/A, nothing needed", "Ended", "Why it ended", "Imported in");
    var bLabel = {}; batches.forEach(function (b) { bLabel[b.id] = b.label; });
    var aoa = [head].concat(sortRecords(records).map(function (r) {
      var row = [];
      all.forEach(function (c) {
        if (c.kind === "step") {
          var s = r.steps[c.id];
          row.push(s ? (s.items ? C.todoText(s) : c.multi && s.v === true ? "Yes ×" + C.followCount(r, c.id) : s.v === "na" ? "N/A" : s.v === "no" ? "No" : "Yes") : "", s && s.d ? C.showDate(s.d) : "");
        } else row.push(c.kind === "date" ? C.showDate(r.fields[c.id]) : (r.fields[c.id] || ""));
      });
      var en = C.isEnded(r) ? r.meta.ended : null;
      row.push(!en && C.isIgnored(r, rules) ? "Yes" : "", !en && C.isNA(cur, r) ? (r.meta && r.meta.na && r.meta.na.why) || "Yes" : "", en ? C.showDate(en.on) : "", en ? en.why : "", bLabel[r.batch_id] || "");
      return row;
    }));
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = head.map(function (h, i) {
      var max = aoa.reduce(function (m, r) { return Math.max(m, String(r[i] || "").length); }, 8);
      return { wch: Math.min(max + 2, 45) };
    });
    ws["!freeze"] = { xSplit: 1, ySplit: 1 };
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, cur.name.slice(0, 31));
    XLSX.writeFile(wb, cur.name + " " + C.todayISO() + ".xlsx");
  });

  // ================================================================= special filters (from Home)
  function warnCols(sec) { return C.columnsOf(sec).filter(function (c) { return c.kind === "date" && (c.warn || c.id === "expiry"); }); }
  function daysUntil(iso) { return (new Date(iso + "T00:00:00") - new Date(C.todayISO() + "T00:00:00")) / 86400000; }
  function specialMatchIn(sec, r, kind) {
    if (/^(chase|insp|issues)$/.test(kind) && C.isNA(sec, r)) return false;   // nothing needed on this row
    if (kind === "chase") { var cs = C.chaseState(sec, r); return C.emailPlan(sec).enabled && (cs.state === "due" || cs.state === "escalate" || cs.state === "expired"); }
    if (kind === "insp") return C.columnsOf(sec).some(function (c) { var v = r.fields[c.id]; return c.due && /^\d{4}-\d{2}-\d{2}$/.test(v || "") && daysUntil(v) <= 14; });
    if (kind === "issues") return Object.keys(r.steps || {}).some(function (k) { return r.steps[k] && r.steps[k].v === "no"; });
    if (kind === "complete") return C.progressBand(sec, r) === 4 && !C.isExpired(sec, r);
    if (kind === "outstanding") return C.progressBand(sec, r) !== 4;
    if (kind === "g_left") return C.progressGroup(sec, r) !== "done";
    if (kind === "g_ours") return /^(finish|start)$/.test(C.progressGroup(sec, r));
    if (kind.indexOf("j_") === 0) return jobKey(sec, r) === kind.slice(2);
    if (kind.indexOf("g_") === 0) return C.progressGroup(sec, r) === kind.slice(2);
    if (kind === "expired" || kind === "soon") {
      if (C.stepIds(sec).length && C.isNA(sec, r)) return false;   // N/A rows don't need renewing
      return warnCols(sec).some(function (c) {
        var v = r.fields[c.id];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v || "")) return false;
        var d = daysUntil(v);
        return kind === "expired" ? d < 0 : d >= 0 && d <= 30;
      });
    }
    return true;
  }
  // The job a row is asking of you now ("" when it's done or waiting on someone else): a step's id, "due" (renew it) or "issue".
  function jobKey(sec, r) {
    var g = C.progressGroup(sec, r); if (g !== "start" && g !== "finish") return "";
    var st = C.stageOf(sec, r);
    return st.state === "expired" || st.state === "done" ? "due" : st.state === "issue" ? "issue" : st.step ? st.step.id : "";
  }
  function jobText(sec, k) {
    if (k === "due") return "Renew"; if (k === "issue") return "Sort out a problem";
    var c = C.columnsOf(sec).filter(function (x) { return x.id === k; })[0]; return c ? stagePhrase(c) : "";
  }
  function specialMatch(r, kind) { return specialMatchIn(cur, r, kind); }
  var SPECIAL_NAMES = { g_done: "done", g_wait: "waiting", g_left: "left to do", g_ours: "to do", insp: "with an inspection due or overdue", chase: "due a chaser email", issues: "with a No / issue", complete: "complete", outstanding: "still in progress", expired: "expired", soon: "expiring within 30 days" };

  // ================================================================= undo
  function pushUndo(label, fn) { undoStack.push({ label: label, fn: fn, section: cur && cur.id }); if (undoStack.length > 40) undoStack.shift(); renderUndo(); }
  function renderUndo() {
    var b = $("undoBtn"); if (!b) return;
    var u = undoStack.filter(function (x) { return cur && x.section === cur.id; });
    var last = u[u.length - 1];
    b.classList.toggle("hidden", !last);
    if (last) b.textContent = "Undo " + last.label;
  }
  async function doUndo() {
    for (var i = undoStack.length - 1; i >= 0; i--) {
      if (cur && undoStack[i].section === cur.id) {
        var u = undoStack.splice(i, 1)[0];
        renderUndo();
        try { await u.fn(); toast("Undone: " + u.label); } catch (e) { fail(e); }
        return;
      }
    }
    toast("Nothing to undo here.");
  }
  $("undoBtn").addEventListener("click", doUndo);

  async function deleteRecords(list, noUndo) {
    var copies = list.map(function (r) {
      return { id: r.id, section_id: r.section_id, match_key: r.match_key, fields: r.fields, steps: r.steps, meta: r.meta,
               ignored: r.ignored, is_new: r.is_new, batch_id: r.batch_id, created_at: r.created_at };
    });
    var ids = list.map(function (r) { return r.id; });
    for (var i = 0; i < ids.length; i += 100) {
      var d = await sb.from("records").delete().in("id", ids.slice(i, i + 100));
      if (d.error) return fail(d.error);
    }
    records = records.filter(function (x) { return ids.indexOf(x.id) < 0; });
    ids.forEach(function (id) { delete byId[id]; delete selected[id]; });
    if (!noUndo) pushUndo("delete (" + ids.length + ")", async function () {
      for (var j = 0; j < copies.length; j += 100) {
        var ins = await sb.from("records").insert(copies.slice(j, j + 100)).select();
        if (ins.error) throw ins.error;
        (ins.data || []).forEach(function (r) { if (!byId[r.id]) { records.push(r); byId[r.id] = r; } });
      }
      render();
    });
    render(); savedNow();
  }

  // ================================================================= bulk actions
  function selectedRecs() { return records.filter(function (r) { return selected[r.id]; }); }
  // ---------- ending a row: the tenancy, policy or licence is over. It moves to the section's Ended list with a date and reason.
  function endedText(r) { var e = r.meta.ended; return "Ended " + C.showDate(e.on) + (e.why ? " - " + e.why : "") + (e.by ? " (marked by " + personName(e.by) + ")" : ""); }
  function endReasons() {
    var n = noun();
    return n === "tenants" ? ["Tenant moved out", "Property no longer managed"] : n === "suppliers" ? ["Supplier no longer used"] :
      /licen/i.test(cur.name) ? ["Property no longer managed", "Licence no longer needed"] : ["Property no longer managed", "Insurance no longer needed"];
  }
  function oneNoun(n) { return n === 1 ? noun().replace(/ies$/, "y").replace(/s$/, "") : noun(); }
  // Saves a different patch to each row, with one Undo for the lot.
  async function patchEach(list, make, label, place) {   // place: the change moves rows, so undoing it moves them back
    var before = {};
    var errs = await pool(list.map(function (r) {
      return async function () {
        var p = make(r), old = { ignored: r.ignored, meta: r.meta }; if (p.steps) old.steps = r.steps; if (p.fields) old.fields = r.fields;
        var x = await sb.from("records").update(p).eq("id", r.id);
        if (x.error) throw x.error;
        before[r.id] = old; Object.assign(r, p);
      };
    }), 6);
    var n = Object.keys(before).length;
    if (n) pushUndo(label + " (" + n + ")", function () {
      return pool(Object.keys(before).map(function (id) { return async function () { var x = await sb.from("records").update(before[id]).eq("id", id); if (x.error) throw x.error; if (byId[id]) Object.assign(byId[id], before[id]); }; }), 6).then(function (e) { if (e.length) fail(e[0]); if (place) tidyList(); else render(); });
    });
    list.forEach(function (r) { delete selected[r.id]; delete stickyIds[r.id]; });
    if (errs.length) fail(errs[0]); else savedNow();
    render();
    return n;
  }
  // The same property written the same way (capitals, commas and spaces don't matter). A missing postcode is allowed on one side only.
  function addrParts(v) {
    var t = String(v || "").trim(), m = t.match(/^(.*?)[,\s]+([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})$/i), sq = function (x) { return C.norm(x).replace(/[^a-z0-9]/g, ""); };
    return m ? { line: sq(m[1]), pc: sq(m[2]) } : { line: sq(t), pc: "" };
  }
  function sameAddr(a, b) { a = addrParts(a); b = addrParts(b); return !!a.line && a.line === b.line && (a.pc === b.pc || !a.pc || !b.pc); }
  // Everything else still live for these properties, in this section and the others.
  async function sameProperty(list) {
    var all = await loadAll(), mine = {}; list.forEach(function (r) { mine[r.id] = 1; });
    var props = list.map(function (r) { return r.fields.property; }).filter(Boolean), out = [];
    sections.forEach(function (s) {
      if (!colByIdIn(s, "property")) return;   // e.g. suppliers
      var rl = all.rules.filter(function (x) { return x.section_id === s.id; });
      all.records.forEach(function (r) {
        if (r.section_id !== s.id || mine[r.id] || C.isIgnored(r, rl) || !r.fields.property) return;
        if (props.some(function (p) { return sameAddr(p, r.fields.property); })) out.push({ s: s, r: s.id === cur.id && byId[r.id] || r });
      });
    });
    return out;
  }
  function endRows(list) {
    list = list.filter(function (r) { return !C.isEnded(r); });
    if (!list.length) { toast("Already in Ended."); return; }
    var who = list.length === 1 ? recLabel(cur, list[0]) : list.length + " " + noun();
    var m = modal("End " + who, '<p class="note">Moves to <b>Ended</b>: out of your counts and to-do, with its ticks, dates and notes kept. You can bring it back at any time.</p><div class="formgrid">' +
      '<label>End date<input type="text" id="enOn" inputmode="numeric" placeholder="dd/mm/yyyy" value="' + C.showDate(C.todayISO()) + '"></label>' +
      '<label>Reason<select id="enWhy">' + endReasons().map(function (x) { return "<option>" + esc(x) + "</option>"; }).join("") + '<option value="">Other (type it)</option></select></label>' +
      '<label class="hidden" id="enOtherBox">Other reason<input type="text" id="enOther" maxlength="80"></label></div><div id="enMore"></div><p class="hint" id="enErr" style="color:#b42318"></p>',
      '<button class="btn" id="enNo">Cancel</button><button class="btn primary" id="enGo">Move to Ended</button>');
    dateMask(m.q("#enOn"));
    // A property that has left us may have rows elsewhere too: list them and let the person tick which to end as well.
    var more = [], look = 0;
    async function drawMore() {
      var host = m.q("#enMore"), my = ++look, go = m.q("#enGo"); more = []; host.innerHTML = ""; go.disabled = false;
      if (m.q("#enWhy").value !== "Property no longer managed") return;
      host.innerHTML = '<p class="hint">Looking for this property elsewhere…</p>'; go.disabled = true;
      var found;
      try { found = await sameProperty(list); } catch (e) { if (my === look) { host.innerHTML = '<p class="hint" style="color:#b42318">Couldn\'t check the other sections. Close this and try again.</p>'; } return; }
      if (my !== look) return;
      more = found; go.disabled = false;
      host.innerHTML = found.length ? '<h4>Also for ' + (list.length === 1 ? "this property" : "these properties") + '</h4><p class="note">Tick any that should end too, with the same date and reason.</p><div class="panel" style="max-height:240px;overflow:auto"><table class="plain"><tbody>' +
        found.map(function (x, i) { return '<tr><td style="width:30px"><input type="checkbox" data-more="' + i + '" id="enM' + i + '"></td><td style="white-space:nowrap">' + secTag(x.s) + '</td><td><label for="enM' + i + '">' + esc(recLabel(x.s, x.r)) + "</label></td></tr>"; }).join("") + "</tbody></table></div>" +
        (found.length > 1 ? '<button type="button" class="linkbtn" id="enAll">Tick all ' + found.length + "</button>" : "")
        : '<p class="hint">Nothing else found under the same address.</p>';
      if (m.q("#enAll")) m.q("#enAll").onclick = function () { host.querySelectorAll("[data-more]").forEach(function (c) { c.checked = true; }); };
    }
    m.q("#enWhy").onchange = function () { m.q("#enOtherBox").classList.toggle("hidden", !!this.value); if (!this.value) m.q("#enOther").focus(); drawMore(); };
    drawMore();
    m.q("#enNo").onclick = function () { m.remove(); };
    m.q("#enGo").onclick = async function () {
      var on = C.parseDate(m.q("#enOn").value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(on || "")) { m.q("#enErr").textContent = "Type the end date as dd/mm/yyyy."; return; }
      var why = m.q("#enWhy").value || m.q("#enOther").value.trim();
      this.disabled = true;
      var also = [].filter.call(m.querySelectorAll("[data-more]"), function (c) { return c.checked; }).map(function (c) { return more[+c.getAttribute("data-more")]; });
      var n = await patchEach(list.concat(also.map(function (x) { return x.r; })), function (r) { return { ignored: true, meta: Object.assign({}, r.meta, { ended: { on: on, why: why, by: me.email, at: new Date().toISOString(), was_ignored: !!r.ignored } }) }; }, "end");
      m.remove();
      if (n) toastUndo(also.length ? n + " rows moved to Ended" : n + " " + oneNoun(n) + " moved to Ended", doUndo);
    };
  }
  async function bringBack(list) {
    list = list.filter(C.isEnded);
    if (!list.length) { toast("None of these are in Ended."); return; }
    var n = await patchEach(list, function (r) { var meta = Object.assign({}, r.meta); delete meta.ended; return { ignored: false, meta: meta }; }, "bring back");
    if (n) toastUndo(n + " " + oneNoun(n) + " brought back", doUndo);
  }
  // ---------- N/A for a whole row: nothing is needed, now or later. It stays in the list with its ticks, and can be put back.
  function naText(r) { var a = r.meta && r.meta.na; return a ? "Marked N/A" + (a.why ? " - " + a.why : "") + (a.by ? " (by " + personName(a.by) + " on " + C.showDate(a.at) + ")" : "") + ". Nothing to do" : "Marked N/A - nothing to do"; }
  function naReasons() {
    var n = noun();
    return n === "tenants" ? ["Tenancy began before Right to Rent checks", "Not managed by us"] : n === "suppliers" ? ["Supplier no longer used"] :
      /licen/i.test(cur.name) ? ["No licence needed here", "Not managed by us"] : ["Covered by the block's insurance", "Not managed by us", "Garage or land"];
  }
  function naRows(list) {
    list = list.filter(function (r) { return !C.isEnded(r) && (r.ignored || !C.isNA(cur, r)); });
    if (!list.length) { toast("Already N/A."); return; }
    var who = list.length === 1 ? recLabel(cur, list[0]) : list.length + " " + noun(), last = colById(cur.confirmed_col), exp = C.expiryCols(cur).length > 0;
    var m = modal("Mark " + who + " as N/A", '<p class="note">Use this when <b>nothing is needed</b>. ' + (list.length === 1 ? "The row stays" : "The rows stay") + " in the list as N/A, off your to-do list, with no reminders even if an expiry date passes. Ticks, dates and notes are kept, and you can put " + (list.length === 1 ? "it" : "them") + " back at any time.</p>" +
      (last ? '<p class="note"><b>Already have what you need?</b> Don\'t use N/A. Tick <b>' + esc(shortLabel(last)) + "</b>" + (exp ? " and put in the expiry date, so you're reminded when it runs out" : "") + ".</p>" : "") +
      '<div class="formgrid"><label>Reason (' + (notesCol() ? "added to the row's notes, or leave it blank" : "you can leave this blank") + ')<input type="text" id="naWhy" list="naList" maxlength="80" autocomplete="off" placeholder="Pick one or type your own"></label></div><label class="chk" style="margin-top:12px"><input type="checkbox" id="naLow"> Move ' + (list.length === 1 ? "it" : "them") + ' to the bottom with the Done rows</label><datalist id="naList">' + naReasons().map(function (x) { return '<option value="' + esc(x) + '">'; }).join("") + "</datalist>",
      '<button class="btn" id="naNo">Cancel</button><button class="btn primary" id="naGo">Mark as N/A</button>');
    m.q("#naNo").onclick = function () { m.remove(); };
    m.q("#naWhy").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); m.q("#naGo").click(); } });
    m.q("#naGo").onclick = async function () {
      this.disabled = true;
      var why = m.q("#naWhy").value.trim(), at = C.todayISO(), low = m.q("#naLow").checked, nc = notesCol();
      var n = await patchEach(list, function (r) {
        var na = { by: me.email, at: at }, p = { ignored: false }; if (low) na.bottom = true;
        if (why && !nc) na.why = why;
        if (why && nc) {   // added under what's already there
          var old = String((r.fields || {})[nc.id] || "").trim();
          if (C.norm(old).indexOf(C.norm(why)) < 0) { p.fields = Object.assign({}, r.fields); p.fields[nc.id] = (old ? old + "\n" : "") + "N/A: " + why; }
        }
        p.meta = Object.assign({}, r.meta, { na: na }); return p;
      }, "mark as N/A", low);
      m.remove(); if (low) tidyList();
      if (n) toastUndo(n === 1 ? "Marked as N/A" : n + " " + noun() + " marked as N/A", doUndo);
    };
  }
  function notesCol() { return colById("notes") || cols().filter(function (c) { return c.kind === "longtext"; })[0] || null; }
  async function placeNA(list, low) {
    var n = await patchEach(list, function (r) {
      var na = Object.assign({ by: me.email, at: C.todayISO() }, r.meta && r.meta.na); if (low) na.bottom = true; else delete na.bottom;
      return { ignored: r.ignored, meta: Object.assign({}, r.meta, { na: na }) };
    }, "move", true);
    if (!n) return;
    tidyList(); toastUndo(low ? "Moved to the bottom with Done" + (doneLast() ? "" : ". Tick Done at bottom to see it there") : "Back in its normal place", doUndo);
  }
  async function undoNA(list) {
    list = list.filter(function (r) { return !C.isEnded(r) && C.isNA(cur, r); });
    if (!list.length) { toast("None of these are N/A."); return; }
    var n = await patchEach(list, function (r) {
      var p = { ignored: r.ignored, meta: Object.assign({}, r.meta) }; delete p.meta.na;
      if (C.isNA(cur, { fields: r.fields, steps: r.steps, meta: p.meta })) {   // marked step by step: those N/As go too
        p.steps = {}; Object.keys(r.steps || {}).forEach(function (k) { if (r.steps[k] && r.steps[k].v !== "na") p.steps[k] = r.steps[k]; });
      }
      return p;
    }, "put back");
    if (n) toastUndo(n === 1 ? "Back on the to-do list" : n + " " + noun() + " back on the to-do list", doUndo);
  }
  function renderBulkBar() {
    var bar = $("bulkBar"), sel = selectedRecs();
    if (!sel.length) { bar.classList.add("hidden"); bar.innerHTML = ""; return; }
    var steps = cols().filter(function (c) { return c.kind === "step" && !c.todo; });
    bar.classList.remove("hidden");
    // With pages, the box in the heading ticks this page only; the rest of the list is one more click, never a surprise.
    var more = pageAll.length > lastList.length && lastList.every(function (r) { return selected[r.id]; }) && pageAll.some(function (r) { return !selected[r.id]; });
    bar.innerHTML = "<b>" + sel.length + " selected</b>" + (more ? '<button type="button" class="linkbtn" id="bkAll">Select all ' + pageAll.length + "</button>" : "") +
      (steps.length ? '<span>Set</span><select id="bkStep">' + steps.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(shortLabel(c)) + "</option>"; }).join("") + "</select>" +
        '<select id="bkState"><option value="done">Done (today)</option>' + 
        '<option value="clear">Clear</option></select><button class="btn small primary" id="bkApply">Apply</button>' : "") +
      (steps.length ? '<button class="btn small" id="bkRenew" title="Restart the steps on finished rows - the old round is kept in history">Start renewal</button>' : "") +
      (C.emailPlan(cur).enabled ? '<button class="btn small" id="bkMail" title="Write the emails one after another - rows for the same landlord go in one email">✉ Email</button>' : "") +
      (F.view === "ended" ? '<button class="btn small" id="bkBack">Bring back</button>' : (steps.length ? (sel.every(function (r) { return !r.ignored && C.isNA(cur, r); }) ? '<button class="btn small" id="bkUnna">Take N/A off</button>' : '<button class="btn small" id="bkNA">Mark as N/A…</button>') : "") + '<button class="btn small" id="bkEnd">End…</button><button class="btn small" id="bkIgn">Ignore</button><button class="btn small" id="bkUnign">Stop ignoring</button>') +
      '<button class="btn small danger" id="bkDel">Delete…</button><button class="btn small" id="bkClear">Clear selection</button>';
    if ($("bkAll")) $("bkAll").onclick = function () { pageAll.forEach(function (r) { selected[r.id] = true; }); render(); };
    var ap = $("bkApply");
    if (ap) ap.onclick = function () { bulkStep($("bkStep").value, $("bkState").value); };
    if ($("bkBack")) $("bkBack").onclick = function () { bringBack(selectedRecs()); };
    if ($("bkNA")) $("bkNA").onclick = function () { naRows(selectedRecs()); };
    if ($("bkUnna")) $("bkUnna").onclick = function () { undoNA(selectedRecs()); };
    if ($("bkEnd")) $("bkEnd").onclick = function () { endRows(selectedRecs()); };
    if ($("bkIgn")) $("bkIgn").onclick = function () { bulkPatch({ ignored: true }, "ignore"); };
    if ($("bkMail")) $("bkMail").onclick = function () { emailQueue(cur, selectedRecs()); };
    if ($("bkUnign")) $("bkUnign").onclick = async function () {
      var ended = selectedRecs().filter(C.isEnded);
      if (ended.length) await bringBack(ended);
      if (selectedRecs().length) bulkPatch({ ignored: false }, "stop ignoring");
    };
    if ($("bkRenew")) $("bkRenew").onclick = function () { startRenewals(selectedRecs()); };
    $("bkDel").onclick = function () {
      var s = selectedRecs();
      confirmBox("Delete " + s.length + " " + noun() + "?", "This removes them and their ticks for everyone. You can undo straight afterwards with the Undo button.", "Delete", function () { deleteRecords(s); });
    };
    $("bkClear").onclick = function () { selected = {}; render(); };
  }
  async function startRenewals(list) {
    var done = list.filter(function (r) { return C.progressBand(cur, r) === 4; });
    if (!done.length) { toast("Only finished rows can be renewed - none of these are finished.", true); return; }
    confirmBox("Start renewal for " + done.length + " " + (done.length === 1 ? noun().replace(/ies$/, "y").replace(/s$/, "") : noun()) + "?",
      "The ticks are cleared so the steps start again, and each is marked RENEWAL. The previous round (ticks, dates, expiry) is kept in its Change history, and notes stay. You can undo straight afterwards.",
      "Start renewal", async function () {
        var nowIso = new Date().toISOString(), before = {};
        done.forEach(function (r) { before[r.id] = { steps: r.steps, meta: r.meta, is_new: r.is_new }; keep(r); });
        var errs = await pool(done.map(function (r) {
          return async function () {
            var p = C.renewalPatch(cur, r, nowIso, "Started by hand");
            var x = await sb.from("records").update(p).eq("id", r.id);
            if (x.error) throw x.error;
            Object.assign(r, p);
          };
        }), 6);
        pushUndo("renewal (" + done.length + ")", function () {
          return pool(Object.keys(before).map(function (id) { return async function () { var x = await sb.from("records").update(before[id]).eq("id", id); if (!x.error && byId[id]) Object.assign(byId[id], before[id]); }; }), 6).then(render);
        });
        if (errs.length) fail(errs[0]); else { savedNow(); toast("Renewal started for " + done.length); }
        selected = {}; render();
      });
  }
  async function bulkStep(colId, state) {
    var col = colById(colId), all = selectedRecs(), sel = all.filter(function (r) { return !C.isNA(cur, r); }), before = {}, nNA = all.length - sel.length;
    if (!sel.length) { toast(nNA === 1 ? "This row is N/A, so its steps can't be changed." : "These rows are N/A, so their steps can't be changed."); return; }
    sel.forEach(keep);
    var st = state === "done" ? { v: true, d: C.todayISO() } : null;
    $("saved").textContent = "Saving " + sel.length + "…";
    var errs = await pool(sel.map(function (r) {
      return async function () {
        before[r.id] = (r.steps || {})[colId] || null;
        if (col.multi && st && st.v === true) {
          var ms = await sb.rpc("set_record_step", { p_id: r.id, p_key: colId, p_state: followState(C.followLog(r, colId).concat([{ d: C.todayISO(), by: me.email }])) });
          if (ms.error) throw ms.error; if (ms.data && ms.data.id) Object.assign(r, ms.data); return;
        }
        var keepDate = st && st.v === true && r.steps[colId] && r.steps[colId].v === true && r.steps[colId].d;
        var res = await sb.rpc("set_record_step", { p_id: r.id, p_key: colId, p_state: keepDate ? r.steps[colId] : st });
        if (res.error) throw res.error;
        if (res.data && res.data.id) Object.assign(r, res.data);
      };
    }), 6);
    pushUndo(col.label + " on " + sel.length, function () {
      return pool(Object.keys(before).map(function (id) {
        return async function () {
          var res = await sb.rpc("set_record_step", { p_id: id, p_key: colId, p_state: before[id] });
          if (res.error) throw res.error;
          if (byId[id] && res.data) Object.assign(byId[id], res.data);
        };
      }), 6).then(function () { render(); });
    });
    if (errs.length) fail(errs[0]); else { savedNow(); if (nNA) toast(nNA + (nNA === 1 ? " N/A row was" : " N/A rows were") + " left as " + (nNA === 1 ? "it is" : "they are") + "."); }
    render();
  }
  async function bulkPatch(patch, label) {
    var sel = selectedRecs(), ids = sel.map(function (r) { return r.id; }), before = {};
    sel.forEach(keep);
    sel.forEach(function (r) { before[r.id] = r.ignored; });
    var res = await sb.from("records").update(patch).in("id", ids);
    if (res.error) return fail(res.error);
    sel.forEach(function (r) { Object.assign(r, patch); });
    pushUndo(label + " (" + ids.length + ")", async function () {
      var on = ids.filter(function (id) { return before[id]; }), off = ids.filter(function (id) { return !before[id]; });
      if (on.length) await sb.from("records").update({ ignored: true }).in("id", on);
      if (off.length) await sb.from("records").update({ ignored: false }).in("id", off);
      ids.forEach(function (id) { if (byId[id]) byId[id].ignored = before[id]; });
      render();
    });
    savedNow(); render();
  }

  // ================================================================= possible duplicates
  function renderDupBtn() {
    if (dupesFor !== records) {
      var activeRecs = records.filter(function (r) { return !C.isIgnored(r, rules); });
      dupes = C.findDuplicates(cur, activeRecs);
      if (aiPairsFor === cur.id) dupes = dupes.concat(aiDupes(cur, activeRecs, aiPairs, dupes));
      dupesFor = records;
    }
    var b = $("dupBtn");
    b.classList.toggle("hidden", !dupes.length);
    b.textContent = "Possible duplicates (" + dupes.length + ")";
  }
  function invalidateDupes() { dupesFor = null; }
  $("dupBtn").addEventListener("click", function () {
    renderDupBtn();
    var keyCols = cols().filter(function (c) { return c.kind === "key"; });
    var extra = cols().filter(function (c) { return c.kind === "text" && !c.kind !== "key"; }).slice(0, 2);
    function desc(r) {
      return keyCols.map(function (c) { return "<b>" + esc(r.fields[c.id] || "") + "</b>"; }).join("<br>") +
        extra.map(function (c) { return r.fields[c.id] ? '<div class="hint">' + esc(c.label) + ": " + esc(r.fields[c.id]) + "</div>" : ""; }).join("") +
        '<div class="hint">' + C.stepIds(cur).filter(function (id) { var v = C.stepValue(r, id); return v === true || v === "na"; }).length + " of " + C.stepIds(cur).length + " steps done</div>";
    }
    var m = modal("Possible duplicates", '<p class="note">These look like the same ' + esc(noun().replace(/ies$/, "y").replace(/s$/, "")) + ' entered twice. Nothing changes until you choose.</p><div id="dupList"></div>', '<button class="btn" id="dpDone">Close</button>', true);
    function draw() {
      m.q("#dupList").innerHTML = dupes.length ? dupes.map(function (d, i) {
        return '<div class="dup" data-i="' + i + '"><div class="hint">' + esc(d.why) + " · " + Math.round(d.score * 100) + '% alike</div><div class="rows"><div>' + desc(d.a) + "</div><div>" + desc(d.b) + "</div></div>" +
          '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small" data-d="show">Show both</button><button class="btn small" data-d="not">Not duplicates</button>' +
          '<button class="btn small danger" data-d="delA">Delete left</button><button class="btn small danger" data-d="delB">Delete right</button></div></div>';
      }).join("") : '<p class="hint">No possible duplicates left.</p>';
    }
    draw();
    m.q("#dpDone").onclick = function () { m.remove(); };
    m.q("#dupList").addEventListener("click", async function (e) {
      var b = e.target.closest("[data-d]"); if (!b) return;
      var d = dupes[+b.closest("[data-i]").getAttribute("data-i")], act = b.getAttribute("data-d");
      if (act === "show") { m.remove(); F.only = [d.a.id, d.b.id]; F.onlyLabel = "possible duplicates"; render(); renderChip(); return; }
      if (act === "not") {
        var ma = Object.assign({}, d.a.meta || {}); ma.not_dupe_of = (ma.not_dupe_of || []).concat([d.b.id]);
        var ok = await updateRecord(d.a, { meta: ma });
        if (ok) { invalidateDupes(); renderDupBtn(); draw(); }
        return;
      }
      var victim = act === "delA" ? d.a : d.b;
      confirmBox("Delete this one?", esc(cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return victim.fields[c.id] || ""; }).join(", ")) +
        " will be deleted. You can undo straight afterwards.", "Delete", async function () { await deleteRecords([victim]); invalidateDupes(); renderDupBtn(); draw(); });
    });
  });
  function renderChip() {
    var chip = $("stepChip");
    // Anything chosen in the Settings menu that hides rows is always spelled out here, with a way back.
    if (!F.only && !F.special) {
      var bits = [];
      if (F.view === "ignored") bits.push("ignored rows"); else if (F.view === "all") bits.push("all rows, with ignored and ended");
      if (F.batch) { var bt = batches.filter(function (x) { return x.id === F.batch; })[0]; bits.push("rows added by the import on " + (bt ? nowStampFrom(bt.created_at) : "that day")); }
      if (!bits.length) return;
      chip.innerHTML = "Showing " + esc(bits.join(", ")) + ' <button class="btn small" id="chipX3">Show all</button>';
      chip.classList.remove("hidden");
      $("chipX3").onclick = function () { F.view = "active"; $("fView").value = "active"; F.batch = ""; $("fBatch").value = ""; render(); };
      return;
    }
    if (F.only || F.special) {
      chip.innerHTML = (F.only ? "Showing " + F.only.length + " " + (F.onlyLabel === "possible duplicates" ? F.onlyLabel : (F.only.length === 1 ? noun().replace(/ies$/, "y").replace(/s$/, "") : noun()) + (F.onlyLabel ? " " + esc(F.onlyLabel) : "")) : "Showing " + noun() + " " + SPECIAL_NAMES[F.special]) + ' <button class="btn small" id="chipX2">Show all</button>';
      chip.classList.remove("hidden");
      $("chipX2").onclick = function () { F.only = null; F.onlyLabel = ""; F.special = null; render(); renderChip(); var pk = $("grid").querySelector("tr.picked"); if (pk) pk.scrollIntoView({ block: "center" }); };
    }
  }

  // ================================================================= comments
  async function showComments(rec) {
    var keyLabel = cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return rec.fields[c.id] || ""; }).join(" · ");
    var m = modal("Comments - " + keyLabel, '<div class="thread" id="cmList"><p class="hint">Loading…</p></div>' +
      '<textarea id="cmNew" style="width:100%;min-height:80px" placeholder="e.g. Chased by phone, landlord sending documents Friday"></textarea>',
      '<span class="hint" style="margin-right:auto">Ctrl+Enter to add</span><button class="btn" id="cmClose">Close</button><button class="btn primary" id="cmAdd">Add comment</button>', true);
    var list = [];
    async function load() {
      var r = await sb.from("comments").select("*").eq("record_id", rec.id).order("created_at");
      if (r.error) { m.q("#cmList").innerHTML = "<p>" + esc(friendlyError(r.error)) + "</p>"; return; }
      list = r.data || [];
      commentCounts[rec.id] = list.length;
      m.q("#cmList").innerHTML = list.length ? list.map(function (c) {
        return '<div class="c"><div class="h"><span><b>' + esc(c.author) + "</b> · " + esc(nowStampFrom(c.created_at)) + "</span>" +
          (c.author === me.email || me.is_admin ? '<button class="btn small" data-del="' + esc(c.id) + '">Delete</button>' : "") + '</div><div class="b">' + esc(c.body) + "</div></div>";
      }).join("") : '<p class="hint">No comments yet.</p>';
      render();
    }
    load();
    async function add() {
      var body = m.q("#cmNew").value.trim(); if (!body) return;
      m.q("#cmAdd").disabled = true;
      var r = await sb.from("comments").insert({ record_id: rec.id, section_id: rec.section_id, body: body, author: me.email });
      m.q("#cmAdd").disabled = false;
      if (r.error) return fail(r.error);
      m.q("#cmNew").value = ""; savedNow(); load();
    }
    m.q("#cmAdd").onclick = add;
    m.q("#cmNew").addEventListener("keydown", function (e) { if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); add(); } });
    m.q("#cmClose").onclick = function () { m.remove(); };
    m.q("#cmList").addEventListener("click", async function (e) {
      var b = e.target.closest("[data-del]"); if (!b) return;
      var r = await sb.from("comments").delete().eq("id", b.getAttribute("data-del"));
      if (r.error) return fail(r.error);
      load();
    });
    setTimeout(function () { m.q("#cmNew").focus(); }, 50);
  }


  // ================================================================= email templates, chasers
  var templates = [], tplLoaded = false;
  async function loadTemplates() {
    var r = await sb.from("email_templates").select("*").order("position").order("name");
    if (!r.error) { templates = r.data || []; tplLoaded = true; }
    return templates;
  }
  // A template tied to a step whose column has been deleted is kept, but not offered.
  function tplValid(t) {
    if (!t.step_id) return true;
    var sec = sectById(t.section_id);
    return !sec || C.columnsOf(sec).some(function (c) { return c.id === t.step_id && c.kind === "step"; });
  }
  function tplsFor(sec) { return templates.filter(function (t) { return tplValid(t) && (!t.section_id || (sec && t.section_id === sec.id)); }); }
  function shortStep(sec, id) { return stepLabel(sec, id).replace(/\s+(sent|emailed)$/i, ""); }
  function stepLabel(sec, id) { var c = C.columnsOf(sec).filter(function (x) { return x.id === id; })[0]; return c ? c.label : id; }
  // Which template fits these rows now: the one for the next "email sent" step, else a reminder.
  function isRenewalRec(sec, r, st) { return (st && st.state === "expired") || ((r.meta && r.meta.renewal) || 1) > 1 || C.isExpired(sec, r); }
  function pickTemplate(sec, recs, plan) {
    var states = recs.map(function (r) { return C.chaseState(sec, r, plan); });
    var ren = recs.some(function (r, i) { return isRenewalRec(sec, r, states[i]); });
    var all = tplsFor(sec);
    // Any property we haven't written to yet (or that has expired) -> the first-email template; else the next step's.
    var anyNew = states.some(function (s) { return s.state === "new" || s.state === "expired"; });
    var next = anyNew ? plan.send[0] : (states.filter(function (s) { return s.state !== "new"; })[0] || {}).next;
    // Renewal versions win when the rows are renewals; otherwise the normal ones. Fall back step by step.
    var pools = ren ? [all.filter(function (t) { return t.renewal; }), all.filter(function (t) { return !t.renewal; })] : [all.filter(function (t) { return !t.renewal; }), all];
    for (var k = 0; k < pools.length; k++) {
      var L = pools[k];
      var hit = (next && L.filter(function (t) { return t.step_id === next && t.section_id === sec.id; })[0]) ||
        (ren && k === 0 && anyNew ? L.filter(function (t) { return t.section_id === sec.id; })[0] : null);
      if (hit) return hit;
    }
    var L2 = pools[0].length ? pools[0] : all;
    return L2.filter(function (t) { return !t.step_id && t.section_id === sec.id; })[0] || L2.filter(function (t) { return !t.step_id; })[0] || L2[0] || null;
  }
  async function copyRich(html, text) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      return true;
    } catch (e) {
      var d = document.createElement("div"); d.contentEditable = "true"; d.innerHTML = html; d.style.position = "fixed"; d.style.left = "-9999px";
      document.body.appendChild(d); var rg = document.createRange(); rg.selectNodeContents(d);
      var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rg);
      var ok = false; try { ok = document.execCommand("copy"); } catch (e2) { /* ignore */ }
      sel.removeAllRanges(); d.remove(); return ok;
    }
  }
  // Plain-text version of an email for mailto / Outlook links: bullets, links and line breaks kept.
  function plainBody(html) {
    var d = document.createElement("div"); d.innerHTML = html;
    d.querySelectorAll("a[href]").forEach(function (a) { var h = a.getAttribute("href"), t = a.textContent.trim(); if (h && h.indexOf(t) < 0 && !/^mailto:/.test(h)) a.textContent = t + " (" + h + ")"; });
    d.querySelectorAll("li").forEach(function (li) { li.insertBefore(document.createTextNode("• "), li.firstChild); });
    d.querySelectorAll("td,th").forEach(function (td) { td.appendChild(document.createTextNode("  ")); });
    var h2 = d.innerHTML.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|h\d|ul|ol|table)>/gi, "\n\n").replace(/<\/(div|li|tr)>/gi, "\n");
    var d2 = document.createElement("div"); d2.innerHTML = h2;
    return d2.textContent.replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  // ---- a small formatted-text editor (bold, lists, links, colours...) used for templates and signatures
  var FIELD_SPECIALS = ["First name", "Name", "Follow-up number", "Property summary", "Properties", "Property count", "property|properties", "Today", "In 7 days", "In 14 days", "My name", "My email"];
  function richEditor(host, html, fields) {
    host.innerHTML = '<div class="rtbar">' +
      '<button type="button" data-cmd="insertUnorderedList" title="Bullet list">• List</button><button type="button" data-cmd="insertOrderedList" title="Numbered list">1. List</button>' +
      '<button type="button" data-link title="Add a link">🔗 Link</button>' +
      (fields ? '<select data-field title="Insert a detail that fills in automatically"><option value="">+ Insert detail…</option>' + fields.map(function (f) { return '<option>' + esc(f) + "</option>"; }).join("") + "</select>" : "") +
      '</div><div class="rtedit" contenteditable="true"></div>';
    var ed = host.querySelector(".rtedit");
    ed.innerHTML = html || "";
    var saved = null;
    function keep() { var s = window.getSelection(); if (s.rangeCount && ed.contains(s.anchorNode)) saved = s.getRangeAt(0).cloneRange(); }
    function restore() { ed.focus(); if (saved) { var s = window.getSelection(); s.removeAllRanges(); s.addRange(saved); } }
    ed.addEventListener("keyup", keep); ed.addEventListener("mouseup", keep); ed.addEventListener("input", keep);
    host.querySelector(".rtbar").addEventListener("mousedown", function (e) { if (e.target.closest("button")) e.preventDefault(); });
    host.querySelector(".rtbar").addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      restore();
      if (b.hasAttribute("data-cmd")) document.execCommand(b.getAttribute("data-cmd"));
      else if (b.hasAttribute("data-link")) { var u = prompt("Link address (e.g. https://www.gov.uk)", "https://"); if (u && u !== "https://") document.execCommand("createLink", false, u); }
      keep();
    });
    var fs = host.querySelector("[data-field]");
    if (fs) fs.addEventListener("change", function () { if (!fs.value) return; restore(); document.execCommand("insertText", false, "{{" + fs.value + "}}"); fs.value = ""; keep(); });
    return { el: ed, get: function () { return ed.innerHTML; }, set: function (h) { ed.innerHTML = h || ""; } };
  }
  function fieldNames(sec) {
    var cols = sec ? C.columnsOf(sec).map(function (c) { return c.label; }) : [];
    return FIELD_SPECIALS.concat(cols.filter(function (l) { return FIELD_SPECIALS.indexOf(l) < 0; }));
  }

  // GWt only gets the email ready and opens it in Outlook: it's checked, signed and sent there. Then one question: tick the row?
  function mailItems(sec, recs, key) {   // the choices, best fit first
    var fit = pickTemplate(sec, recs, C.emailPlan(sec)), list = tplsFor(sec);
    if (fit) list = [fit].concat(list.filter(function (t) { return t.id !== fit.id; }));
    return list.map(function (t) { return [key + t.id, "✉ " + t.name]; }).concat([[key, "✉ Blank email"]]);
  }
  function tplById(id) { return templates.filter(function (t) { return t.id === id; })[0] || null; }
  function mailMenu(anchor, sec, recs) {
    var p = openPop(anchor, '<div class="menu-list"><div class="mhead">Open in Outlook</div>' + mailItems(sec, recs, "").map(function (x) { return '<button data-tplid="' + esc(x[0]) + '">' + esc(x[1]) + "</button>"; }).join("") + "</div>");
    p.addEventListener("click", function (e) { var b = e.target.closest("[data-tplid]"); if (b) { closePop(); openOutlook(sec, recs, tplById(b.getAttribute("data-tplid"))); } });
  }
  async function openOutlook(sec, recs, tpl, done) {
    var plan = C.emailPlan(sec), to = [], next = done || function () {};
    recs.forEach(function (r) { C.splitEmails((r.fields || {})[plan.to]).forEach(function (e) { e = e.toLowerCase(); if (to.indexOf(e) < 0) to.push(e); }); });
    if (!to.length) { toast("There's no email address here yet. Click the envelope on the row to add one.", true); return false; }
    var addr = function (l) { return l.map(function (x) { return encodeURIComponent(x).replace(/%40/g, "@"); }).join(";"); };
    var link = "mailto:" + addr(to);
    if (!tpl) { location.href = link; next(); return true; }
    var f = C.mailFields(sec, recs, me, plan);
    f["follow-up number"] = String(Math.max.apply(null, recs.map(function (r) { return (plan.multi || []).length ? C.followCount(r, plan.multi[0]) : 0; })) + 1);
    var sub = C.fillTemplate(tpl.subject, f, "", true), cc = C.splitEmails(C.fillTemplate(tpl.cc || "", f, "", true)), html = C.fillTemplate(tpl.body, f, "");
    link += "?subject=" + encodeURIComponent(sub) + (cc.length ? "&cc=" + addr(cc) : "");
    var full = link + "&body=" + encodeURIComponent(plainBody(html).replace(/\n/g, "\r\n")), paste = false;
    // Windows cuts off very long links (about 2,000 characters), so a long email is copied to paste in instead.
    if (full.length > 1900) { paste = await copyRich(html, plainBody(html)); if (!paste) { toast("That email is too long to open filled in, and it couldn't be copied either.", true); return false; } }
    location.href = paste ? link : full;
    var step = tpl.step_id && plan.send.indexOf(tpl.step_id) >= 0 ? tpl.step_id : null, again = step && (plan.multi || []).indexOf(step) >= 0;
    var renew = recs.some(function (r) { var st = C.chaseState(sec, r, plan); return st.state === "expired" || st.renewal; });
    var who = "<b>" + esc(recLabel(sec, recs[0])) + (recs.length > 1 ? " + " + (recs.length - 1) + " more" : "") + "</b>";
    var col = step && C.columnsOf(sec).filter(function (c) { return c.id === step; })[0];
    var q = step && !renew ? (again ? "Add a follow-up dated today for " + who + "?" : "Tick “" + esc(shortLabel(col)) + "” today for " + who + "?") : "Note that " + who + " was emailed today?";
    mailBar((paste ? '<div class="mbpaste">This one is long, so it\'s copied: press <b>Ctrl+V</b> in Outlook.</div>' : "") + q,
      [["No", next], ["Yes", async function () { await logSent(sec, recs, tpl, to, sub, true, plan); next(); }, true]]);
    return true;
  }
  // A small question at the bottom of the screen that waits for an answer. Several can wait at once.
  function mailBar(html, btns) {
    var host = $("mailBars");
    if (!host) { host = document.createElement("div"); host.id = "mailBars"; document.body.appendChild(host); }
    var b = document.createElement("div"); b.className = "mailbar"; b.setAttribute("role", "group"); b.innerHTML = '<div class="mbtxt" aria-live="polite">' + html + "</div>";
    btns.forEach(function (x) { var k = document.createElement("button"); k.type = "button"; k.className = "btn small" + (x[2] ? " primary" : ""); k.textContent = x[0]; k.onclick = function () { b.remove(); x[1](b); }; b.appendChild(k); });
    host.appendChild(b); return b;
  }
  async function logSent(sec, recs, tpl, to, subject, tick, plan) {
    var today = C.todayISO(), errs = [];
    var baseStep = tick && tpl && tpl.step_id && plan.send.indexOf(tpl.step_id) >= 0 ? tpl.step_id : null, stepId = null;
    for (var i = 0; i < recs.length; i++) {
      var r = byId[recs[i].id] || recs[i];
      var before = { steps: r.steps, meta: r.meta, is_new: r.is_new };
      // An expired, finished row: just note the email - its ticks stay as they are until you choose "Start renewal".
      var st0 = C.chaseState(sec, r, plan), expiredRow = st0.state === "expired" || !!st0.renewal || C.isNA(sec, r);   // an N/A row's steps are locked too
      stepId = expiredRow ? null : baseStep;
      var isMulti = stepId && (plan.multi || []).indexOf(stepId) >= 0;
      if (stepId && (isMulti || !C.stepOn(r, stepId))) {
        var newState = isMulti ? followState(C.followLog(r, stepId).concat([{ d: today, by: me.email }])) : { v: true, d: today };
        var s = await sb.rpc("set_record_step", { p_id: r.id, p_key: stepId, p_state: newState });
        if (s.error) { errs.push(s.error); continue; }
        if (s.data && s.data.id) Object.assign(r, s.data);
      }
      var meta = Object.assign({}, r.meta || {});
      meta.emails = (Array.isArray(meta.emails) ? meta.emails : []).concat([{ d: today, by: me.email, to: to.join(", "), tpl: tpl ? tpl.name : "", step: stepId, round: meta.renewal || 1 }]).slice(-30);
      var u = await sb.from("records").update({ meta: meta }).eq("id", r.id).select().single();
      if (u.error) { errs.push(u.error); continue; }
      Object.assign(r, u.data);
      if (cur && cur.id === sec.id && byId[r.id]) {
        keep(r);
        (function (rec, b) { pushUndo("email log", async function () {
          var x = byId[rec.id]; if (!x) return;
          var res = await sb.from("records").update({ steps: b.steps, meta: b.meta, is_new: b.is_new }).eq("id", rec.id).select().single();
          if (res.error) throw res.error; Object.assign(x, res.data); render();
        }); })(r, before);
      }
    }
    if (errs.length) fail(errs[0]); else savedNow();
    if (view === "section") render();
    else if (view === "home") drawChase();
  }
  // Several emails one after another (bulk): same-landlord rows go together.
  function emailQueue(sec, recs) {
    var plan = C.emailPlan(sec), groups = [];
    if (plan.group) {
      var by = {};
      recs.forEach(function (r) { var e = C.splitEmails((r.fields || {})[plan.to])[0]; var k = e ? e.toLowerCase() : "id:" + r.id; (by[k] = by[k] || []).push(r); });
      groups = Object.keys(by).map(function (k) { return by[k]; });
    } else groups = recs.map(function (r) { return [r]; });
    stepBar(0);
    function stepBar(i) {
      if (i >= groups.length) { if (groups.length > 1) toast("That was the last one."); return; }
      var g = groups[i], fit = pickTemplate(sec, g, plan);
      var b = mailBar((groups.length > 1 ? '<span class="hint">Email ' + (i + 1) + " of " + groups.length + "</span> " : "") + "<b>" + esc(recLabel(sec, g[0])) + (g.length > 1 ? " + " + (g.length - 1) + " more" : "") + '</b> <select aria-label="Which email">' +
        tplsFor(sec).map(function (t) { return '<option value="' + esc(t.id) + '"' + (fit && t.id === fit.id ? " selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") + '<option value="">Blank email</option></select>',
        [[groups.length > 1 ? "Stop" : "Cancel", function () {}]].concat(groups.length > 1 ? [["Skip", function () { stepBar(i + 1); }]] : []).concat([["Open in Outlook", async function (el) {
          var ok = await openOutlook(sec, g, tplById(el.querySelector("select").value), function () { stepBar(i + 1); });
          if (!ok) stepBar(i + 1);
        }, true]]));
      return b;
    }
  }
  function chaseRecs(sec, recs, rl) {
    var plan = C.emailPlan(sec);
    return recs.filter(function (r) { return !C.isIgnored(r, rl || []); }).map(function (r) { return { r: r, st: C.chaseState(sec, r, plan) }; });
  }

  // ---- Home: who to chase today
  var chaseData = null;
  function drawChase() {
    var host = $("hChase"); if (!host || !chaseData) return;
    var rows = [], newRows = [];
    chaseData.forEach(function (d) {
      var sec = d.sec, plan = C.emailPlan(sec);
      if (!plan.enabled || !plan.send.length) return;
      var items = chaseRecs(sec, d.records.filter(function (r) { return r.section_id === sec.id; }), d.rules.filter(function (x) { return x.section_id === sec.id; }))
        .filter(function (x) { return x.st.state !== "replied" && x.st.state !== "escalated"; });
      var isDue = function (x) { return x.st.state === "due" || x.st.state === "escalate" || x.st.state === "expired"; };
      if (plan.group) {
        // One line per landlord, covering every property of theirs we're still waiting on.
        var by = {};
        items.forEach(function (x) { var e = C.splitEmails(x.r.fields[plan.to])[0]; var k = e ? e.toLowerCase() : "id:" + x.r.id; (by[k] = by[k] || []).push(x); });
        Object.keys(by).forEach(function (k) {
          var g = { sec: sec, plan: plan, items: by[k] };
          if (g.items.some(isDue)) rows.push(g); else if (g.items.some(function (x) { return x.st.state === "new"; })) newRows.push(g);
        });
      } else items.forEach(function (x) { if (isDue(x)) rows.push({ sec: sec, plan: plan, items: [x] }); else if (x.st.state === "new") newRows.push({ sec: sec, plan: plan, items: [x] }); });
    });
    // Section tabs, then only the first few (like 10ninety's home page) until you ask for all of them.
    var tabsEl = $("hChaseTabs");
    if (tabsEl) {
      var secsWith = chaseData.map(function (d) { return d.sec; }).filter(function (sec) { var p = C.emailPlan(sec); return p.enabled && p.send.length; });
      if (chaseTab && !secsWith.some(function (x) { return x.id === chaseTab; })) chaseTab = "";
      var cnt = function (id) { return rows.filter(function (g) { return !id || g.sec.id === id; }).length; };
      var tb = function (id, inner, sec) { return '<button class="tpltab' + (chaseTab === id ? " on" : "") + '"' + (sec ? scStyle(sec) : "") + ' data-ctab="' + esc(id) + '">' + inner + '<span class="tcount">' + cnt(id) + "</span></button>"; };
      tabsEl.innerHTML = tb("", "<span>All sections</span>") + secsWith.map(function (x) { return tb(x.id, tileHTML(x) + "<span>" + esc(x.name) + "</span>", x); }).join("");
    }
    if (chaseTab) { rows = rows.filter(function (g) { return g.sec.id === chaseTab; }); newRows = newRows.filter(function (g) { return g.sec.id === chaseTab; }); }
    var totalDue = rows.length;
    var shownRows = rows;
    window.__chaseRows = shownRows.concat(newRows);
    function line(g, idx) {
      var sec = g.sec, n = g.items.length;
      var x0 = g.items.filter(function (x) { return x.st.state === "due" || x.st.state === "escalate" || x.st.state === "expired"; })[0] || g.items[0], st = x0.st;
      var anyNew = g.items.some(function (x) { return x.st.state === "new"; });
      var who = (g.plan.nameCol && x0.r.fields[g.plan.nameCol]) || "";
      var what = n > 1 ? n + " properties" : C.columnsOf(sec).filter(function (c) { return c.kind === "key"; }).map(function (c) { return x0.r.fields[c.id] || ""; }).filter(function (v) { return v && v !== who; }).join(" · ");
      var next = st.state === "expired" ? '<span class="pill review">Renewal</span>' : st.state === "escalate" ? '<span class="pill review">Escalate</span>' : st.state === "new" ? '<span class="pill new">First email</span>'
        : '<span class="pill differs">' + esc(st.next && (g.plan.multi || []).indexOf(st.next) >= 0 ? "Follow-up " + (C.followCount(x0.r, st.next) + 1) : st.next ? shortStep(sec, st.next) : "Reminder") + "</span>";
      if (n > 1 && anyNew && st.state !== "new") next += ' <span class="hint">+ first email for ' + g.items.filter(function (x) { return x.st.state === "new"; }).length + "</span>";
      var email = C.splitEmails(x0.r.fields[g.plan.to])[0];
      return '<tr><td style="white-space:nowrap"><a class="plainlink" href="' + sectHref(sec.id, "r=" + encodeURIComponent(g.items.map(function (x) { return x.r.id; }).join(","))) + '" data-nav style="display:inline-flex;align-items:center;gap:6px">' + tileHTML(sec) + esc(sec.name) + "</a></td>" +
        '<td><a class="plainlink chaselink" href="' + sectHref(sec.id, "r=" + encodeURIComponent(g.items.map(function (x) { return x.r.id; }).join(","))) + '" data-nav title="Open ' + esc(sec.name) + ' at ' + (n > 1 ? "these rows" : "this row") + '"><b>' + esc(who || what) + "</b>" + (who && who !== what ? '<div class="hint">' + esc(what) + "</div>" : "") + "</a></td>" +
        "<td>" + esc(chaseText(sec, st)) + (email ? "" : '<div class="hint" style="color:#b42318">no email address</div>') + "</td><td>" + next + "</td>" +
        '<td style="text-align:right;white-space:nowrap">' + (st.state === "escalate" ? '<button class="btn small" data-esc="' + idx + '">Mark escalated</button> ' : "") +
        '<button class="btn small primary" data-mail="' + idx + '">✉ Email</button></td></tr>';
    }
    var html = shownRows.length ? shownRows.map(line).join("") : '<tr><td class="hint" colspan="5">Nobody needs chasing today 🎉</td></tr>';
    if (newRows.length) html += '<tr class="subhead"><td colspan="5">Not emailed yet (' + newRows.length + ")</td></tr>" + newRows.map(function (g, i) { return line(g, shownRows.length + i); }).join("");
    host.innerHTML = "<thead><tr><th></th><th>Who</th><th>So far</th><th>Next</th><th></th></tr></thead><tbody>" + html + "</tbody>";
    var lead = $("hChaseN"); if (lead) lead.textContent = "";
  }
  var chaseShowNew = false, chaseNewMax = 25, chaseShowAll = false, chaseTab = "", CHASE_FEW = 5;
  // Scroll boxes (Who to chase, Recent changes): drag the bottom-right corner to make them taller or shorter; the size is remembered.
  function initScrollBoxes(root) {
    (root || document).querySelectorAll(".scrollbox[data-box]").forEach(function (b) {
      if (b.__sized) return; b.__sized = true;
      var key = "gw:box:" + b.getAttribute("data-box");
      try { var h = +localStorage.getItem(key); if (h > 80) { b.style.maxHeight = "none"; b.style.height = h + "px"; } } catch (e) { /* ignore */ }
      b.addEventListener("pointerdown", function (e) {   // grabbing the resize corner: let it grow past the default limit
        var r = b.getBoundingClientRect();
        if (e.clientX > r.right - 20 && e.clientY > r.bottom - 20) { b.style.height = r.height + "px"; b.style.maxHeight = "none"; }
      });
      if (window.ResizeObserver) new ResizeObserver(function () {
        if (!b.style.height) return;
        try { localStorage.setItem(key, String(Math.round(b.getBoundingClientRect().height))); } catch (e) { /* ignore */ }
      }).observe(b);
    });
  }
  document.addEventListener("click", function (e) {
    var t = e.target.closest("#hChaseTabs [data-ctab]");
    if (!t) return;
    chaseTab = t.getAttribute("data-ctab"); chaseShowAll = false; chaseShowNew = false; drawChase();
  });
  document.addEventListener("click", function (e) {
    if (!e.target.closest("#hChase")) return;
    if (e.target.closest("#chNewTog")) { chaseShowNew = !chaseShowNew; drawChase(); return; }
    if (e.target.closest("#chAllTog")) { chaseShowAll = !chaseShowAll; drawChase(); return; }
    if (e.target.closest("#chMore")) { chaseNewMax += 50; drawChase(); return; }
    var all = window.__chaseRows || [];
    var mb = e.target.closest("[data-mail]");
    if (mb) { var g = all[+mb.getAttribute("data-mail")]; if (g) mailMenu(mb, g.sec, g.items.map(function (x) { return x.r; })); return; }
    var eb = e.target.closest("[data-esc]");
    if (eb) {
      var g2 = all[+eb.getAttribute("data-esc")]; if (!g2 || !g2.plan.escalate) return;
      eb.disabled = true;
      Promise.all(g2.items.map(function (x) {
        return sb.rpc("set_record_step", { p_id: x.r.id, p_key: g2.plan.escalate, p_state: { v: true, d: C.todayISO() } }).then(function (res) { if (res.error) throw res.error; if (res.data) Object.assign(x.r, res.data); });
      })).then(function () { savedNow(); drawChase(); }, fail);
    }
  });

  // ---- Email templates: a list to pick from (in each tracker's settings), then a page for each email
  var tplBack = null;
  function tplHref(id) { return "#template=" + encodeURIComponent(id); }
  // One tracker's emails in the order they're used; any whose column was deleted go last.
  function tplCard(sec) {
    var plan = sec ? C.emailPlan(sec) : { send: [] };
    var at = function (t) { if (!tplValid(t)) return 9; if (t.renewal) return 5; var ix = t.step_id ? plan.send.indexOf(t.step_id) : -1; return ix < 0 ? 4 : ix ? 2 + ix / 10 : 1; };
    var list = templates.filter(function (t) { return !t.section_id || t.section_id === sec.id; })
      .sort(function (x, y) { return at(x) - at(y) || (x.position || 0) - (y.position || 0) || x.name.localeCompare(y.name); });
    return '<div class="tplcard">' +
      (list.map(function (t) {
        return '<a class="tplitem' + (tplValid(t) ? "" : " off") + '" href="' + tplHref(t.id) + '" data-nav><span>' + esc(t.name) + (t.section_id ? "" : ' <span class="hint">(every tracker)</span>') + "</span>" + (tplValid(t) ? '<span class="tplgo" aria-hidden="true">›</span>' : '<span class="tkind k9" title="It\'s linked to a column that no longer exists, so it isn\'t offered when emailing">not in use</span>') + "</a>";
      }).join("") || '<p class="hint" style="padding:0 9px">No emails yet.</p>') +
      '<button class="linkbtn tplnew" data-tpnew="' + esc(sec ? sec.id : "") + '">+ New email</button></div>';
  }
  function tplListClicks(host) {
    host.addEventListener("click", async function (e) {
      var b = e.target.closest("[data-tpnew]"); if (!b || b.disabled) return;
      b.disabled = true;
      var r = await sb.from("email_templates").insert({ section_id: b.getAttribute("data-tpnew") || null, name: "New template", subject: "", body: "<p>Good afternoon,</p><p></p><p>Many thanks,</p>", position: templates.length + 1 }).select().single();
      b.disabled = false;
      if (r.error) return fail(r.error);
      templates.push(r.data); savedNow(); showTemplate(r.data.id);
    });
  }
  async function showTemplate(sel) {
    var h = tplHref(sel), page = $("page");
    showView("templates", h);
    page.innerHTML = '<div class="page"><p class="hint">Loading…</p></div>';
    await loadTemplates();
    if (view !== "templates" || pageHash !== h) return;
    if (!tplById(sel)) { toast("That email template has been deleted."); return route("#settings"); }
    function draw() {
      var t = tplById(sel), s = sectById(t.section_id);
      tplBack = s ? { href: setHref(s.id), label: s.name + " settings" } : { href: "#settings", label: "Settings" };
      page.innerHTML = '<div class="page"><a class="tplback" href="' + tplBack.href + '" data-nav>‹ ' + esc(tplBack.label) + "</a><h1>" + esc(t.name) + '</h1><p class="sub">' + (s ? secTag(s) : "Any section") + '</p><div class="tpledit panel" id="tpEdit"></div></div>';
      drawEditor();
    }
    function drawEditor() {
      var host = $("tpEdit"), t = tplById(sel);
      var sec = sectById(t.section_id);
      var stepOpts = function (s) {
        var plan = s ? C.emailPlan(s) : { send: [] };
        return '<option value="">A reminder (doesn\'t tick a step)</option>' + (s ? plan.send.map(function (id) { return '<option value="' + esc(id) + '"' + (t.step_id === id ? " selected" : "") + ">Ticks “" + esc(stepLabel(s, id)) + "”</option>"; }).join("") : "");
      };
      host.innerHTML = '<div class="tplform">' +
        '<label>Name <input id="teName" type="text" value="' + esc(t.name) + '"></label>' +
        '<label>Section <select id="teSec"><option value="">Any section</option>' + sections.map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === t.section_id ? " selected" : "") + ">" + esc(s.name) + "</option>"; }).join("") + "</select></label>" +
        '<label>When it\'s sent <select id="teStep">' + stepOpts(sec) + "</select></label>" +
        '<label class="chk wide" style="flex-direction:row;align-items:center;gap:6px;color:var(--ink);font-size:13px"><input type="checkbox" id="teRen"' + (t.renewal ? " checked" : "") + '> For renewals - used when the expiry date has passed or the row has been restarted for renewal</label>' +
        '<label>Cc <input id="teCc" type="text" value="' + esc(t.cc || "") + '" placeholder="optional, e.g. lettings@grovewell.co.uk"></label>' +
        '<label class="wide">Subject <input id="teSub" type="text" value="' + esc(t.subject) + '"></label>' +
        '<div class="wide"><div class="lab">Email</div><div id="teBody"></div></div>' +
        '<div class="wide hint">Details in {{double brackets}} fill themselves in - use “+ Insert detail”. {{Properties}} lists every property when one email covers several. {{property|properties}} picks the right word for one or several. Text between {{#Policy Expiry}} and {{/Policy Expiry}} only shows when there is a date.</div>' +
        '<div class="wide tplbtns"><button class="btn primary" id="teSave">Save</button><button class="btn" id="tePrev">Preview with a real row</button><button class="btn" id="teDup">Duplicate</button><button class="btn danger" id="teDel" style="margin-left:auto">Delete</button></div>' +
        '<div class="wide" id="tePrevOut"></div></div>';
      var ed = richEditor($("teBody"), t.body, fieldNames(sec));
      $("teSec").onchange = function () { var s = sectById($("teSec").value); $("teStep").innerHTML = stepOpts(s); };
      function collect() { return { name: $("teName").value.trim() || "Untitled", section_id: $("teSec").value || null, step_id: $("teStep").value || null, cc: $("teCc").value.trim(), renewal: $("teRen").checked, subject: $("teSub").value, body: ed.get(), updated_at: new Date().toISOString(), updated_by: me.email }; }
      $("teSave").onclick = async function () {
        var r = await sb.from("email_templates").update(collect()).eq("id", t.id).select().single();
        if (r.error) return fail(r.error);
        Object.assign(t, r.data); savedNow(); toast("Template saved"); draw();
      };
      $("teDup").onclick = async function () {
        var c = collect(); c.name += " (copy)"; c.position = templates.length + 1;
        var r = await sb.from("email_templates").insert(c).select().single();
        if (r.error) return fail(r.error);
        templates.push(r.data); savedNow(); toast("Copied. This is the copy."); showTemplate(r.data.id);
      };
      $("teDel").onclick = function () {
        confirmBox("Delete this template?", "“" + esc(t.name) + "” will be removed for everyone.", "Delete", async function () {
          var r = await sb.from("email_templates").delete().eq("id", t.id);
          if (r.error) return fail(r.error);
          templates = templates.filter(function (x) { return x.id !== t.id; }); savedNow(); toast("Template deleted"); route(tplBack.href);
        });
      };
      $("tePrev").onclick = async function () {
        var c = collect(), s = sectById(c.section_id) || sections[0];
        if (!s) return;
        var r = await sb.from("records").select("*").eq("section_id", s.id).limit(400);
        if (r.error) return fail(r.error);
        var plan = C.emailPlan(s), recs = r.data || [];
        var pickOne = recs.filter(function (x) { var st = C.chaseState(s, x, plan); return st.state !== "replied" && C.splitEmails(x.fields[plan.to]).length; });
        var sample = pickOne[0] || recs[0];
        if (!sample) { $("tePrevOut").innerHTML = '<p class="hint">No rows in ' + esc(s.name) + " to preview with.</p>"; return; }
        var group = [sample];
        if (plan.group) { var em = (C.splitEmails(sample.fields[plan.to])[0] || "").toLowerCase(); group = pickOne.filter(function (x) { return em && (C.splitEmails(x.fields[plan.to])[0] || "").toLowerCase() === em; }).slice(0, 5); if (!group.length) group = [sample]; }
        var f = C.mailFields(s, group, me, plan);
        $("tePrevOut").innerHTML = '<div class="mailprev"><div class="hint">Preview using ' + esc(recLabel(s, group[0])) + (group.length > 1 ? " + " + (group.length - 1) + " more for the same landlord" : "") + "</div>" +
          "<div><b>To:</b> " + esc(C.splitEmails(sample.fields[plan.to]).join(", ") || "(no email)") + "</div><div><b>Subject:</b> " + esc(C.fillTemplate(c.subject, f, "", true)) + '</div><div class="mailbody" style="white-space:pre-wrap">' + esc(plainBody(C.fillTemplate(c.body, f, ""))) + '</div><p class="hint">Your Outlook signature goes underneath.</p></div>';
      };
    }
    draw();
  }
  // ================================================================= all data (Home, Audit)
  async function loadAll() {
    var out = [], from = 0;
    for (;;) {
      var r = await sb.from("records").select("*").order("created_at").range(from, from + 999);
      if (r.error) throw r.error;
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < 1000) break;
      from += 1000;
    }
    var rr = await sb.from("ignore_rules").select("*");
    if (rr.error) throw rr.error;
    return { records: out, rules: rr.data || [] };
  }
  function sectById(id) { return sections.filter(function (s) { return s.id === id; })[0]; }
  function recLabel(sec, r) {
    if (!sec || !r) return "";
    return C.columnsOf(sec).filter(function (c) { return c.kind === "key"; }).map(function (c) { return r.fields[c.id] || (c.id === "name" && C.noTenant(sec, r) ? "No tenant yet" : ""); }).join(" · ");
  }

  // ================================================================= Home
  async function showHome() {
    showView("home");
    var page = $("page");
    // One row per section: how far along it is, and what its numbers mean. Short labels, no sentences (user's choice).
    page.innerHTML = '<div class="page homepage"><h1>Home</h1><div class="bigsearch"><input type="search" id="hQ" placeholder="Search every tracker: address, tenant, landlord or supplier" aria-label="Search every tracker" autocomplete="off"></div><div id="hFound" class="hidden"></div>' +
      '<section class="hjobs" id="hJobs"><p class="hint">Loading…</p></section><div class="hsync" id="hSync"></div>' +
      foldHTML("look", "Needs attention", '<p class="note">Things to check, found automatically.</p><div class="panel scrollbox" data-box="look"><table class="plain" id="hLook"><tbody></tbody></table></div>') + '</div>';
    $("hSync").classList.add("hidden"); page.querySelector('[data-fold=look]').classList.add("hidden");
    var all;
    $("hQ").addEventListener("input", function () { drawFound(this.value, all); });
    $("hQ").addEventListener("keydown", function (e) {
      if (e.key === "Escape") { this.value = ""; drawFound("", all); }
      else if (e.key === "Enter") { var f = $("hFound").querySelector("a[data-nav]"); if (f) f.click(); }
    });
    try { all = await loadAll(); } catch (e) { fail(e); return; }
    if (view !== "home") return;
    if ($("hQ").value) drawFound($("hQ").value, all);   // typed before the rows had arrived
    initScrollBoxes(page);
    var info = [], aiBySec = {};
    await Promise.all(sections.map(function (s) { return loadAiPairs(s).then(function (p) { aiBySec[s.id] = p; }); }));
    if (view !== "home") return;
    sections.forEach(function (s) {
      var rl = all.rules.filter(function (r) { return r.section_id === s.id; });
      var act = all.records.filter(function (r) { return r.section_id === s.id && !C.isIgnored(r, rl); });
      var ruleD = C.findDuplicates(s, act);
      info.push({ s: s, act: act, dups: ruleD.length + aiDupes(s, act, aiBySec[s.id] || [], ruleD).length });
    });
    chaseData = sections.map(function (s) { return { sec: s, records: all.records, rules: all.rules }; });
    drawJobs(info);
    drawLook(info);
    initFolds(page);
    await refreshImportStatus();
    if (view === "home") drawSyncLine();
  }

  // ---------- Home: one search across every section. Every word typed has to be in the row's names, address or contact details.
  function drawFound(q, all) {
    var host = $("hFound"), w = findWords(q), flat = function (t) { return C.norm(t).replace(/[^a-z0-9]/g, ""); }, whole = flat(q);
    host.classList.toggle("hidden", !w.length); $("page").querySelector(".homepage").classList.toggle("finding", !!w.length);
    if (!w.length) { host.innerHTML = ""; return; }
    if (!all) { host.innerHTML = '<p class="hint">Loading…</p>'; return; }
    var hits = [];
    sections.forEach(function (s) {
      var cs = C.columnsOf(s).filter(function (c) { return c.kind === "key" || c.kind === "text"; }), keys = cs.filter(function (c) { return c.kind === "key"; });
      var val = function (r, l) { return l.map(function (c) { return String((r.fields || {})[c.id] || ""); }); };
      var rl = all.rules.filter(function (r) { return r.section_id === s.id; });
      all.records.forEach(function (r) {
        if (r.section_id !== s.id) return;
        var has = function (t) { var x = " " + findWords(t.join(" ")).join(" "); return w.every(function (y) { return x.indexOf(y) >= 0; }) || (whole.length > 3 && t.some(function (v) { return flat(v).indexOf(whole) >= 0; })); };
        var k = has(val(r, keys)); if (!k && !has(val(r, cs))) return;
        var off = C.isIgnored(r, rl), other = k ? "" : val(r, cs.filter(function (c) { return c.kind === "text"; })).filter(function (v) { return v && w.some(function (y) { return findWords(v).join(" ").indexOf(y) >= 0; }); })[0] || "";
        hits.push({ s: s, r: r, sub: other, off: off, o: (off ? 2 : 0) + (k ? 0 : 1) });
      });
    });
    hits.sort(function (x, y) { return x.o - y.o; });
    var show = hits.slice(0, 30);
    host.innerHTML = '<p class="hint">' + (hits.length ? hits.length + " found" + (hits.length > show.length ? ". Showing the first " + show.length + ", so type more to narrow it down" : "") : "Nothing found. Check the spelling, or try part of the name or address.") + "</p>" +
      (show.length ? '<div class="panel">' + show.map(function (x) {
        return '<a class="found' + (x.off ? " off" : "") + '" href="' + sectHref(x.s.id, "r=" + encodeURIComponent(x.r.id)) + '" data-nav><span class="fn"><b>' + esc(recLabel(x.s, x.r) || "(no name)") + "</b>" + (x.sub ? "<small>" + esc(x.sub) + "</small>" : "") + "</span>" + secTag(x.s) + '<span class="fs">' + esc(foundStage(x.s, x.r, x.off)) + "</span></a>";
      }).join("") + "</div>" : "");
  }
  // The same words the row's Stage shows in its tracker.
  function foundStage(s, r, off) {
    if (C.isEnded(r)) return "Ended"; if (off) return "Ignored";
    var st = C.stageOf(s, r); if (!st) return "";
    if (st.state === "na") return "N/A"; if (st.noTenant) return "Waiting for a tenant";
    if (st.state === "expired" || C.needsRenewal(s, r)) return "Renew"; if (st.state === "done") return "Done";
    if (st.state === "issue") return "Issue: " + shortLabel(st.step);
    return st.left ? (st.left.length > 1 ? st.left.length + " things outstanding" : st.left[0].t) : (st.state === "none" && r.meta && r.meta.renewal ? "Renewal: " : "") + stagePhrase(st.step);
  }
  // ---------- Home: one row per section. The same names as Status in each tracker's Filter by.
  var HOME_COLS = [["g_ours", "To do", "Your turn to act"], ["g_wait", "Waiting", "Someone else to reply"], ["g_done", "Done", "Nothing left to do"], ["expired", "Expired", "Expiry date passed"]];
  function drawJobs(info) {
    var th = function (name, means) { return '<th scope="col">' + name + "<small>" + means + "</small></th>"; };
    $("hJobs").innerHTML = info.length ? '<table class="htab"><thead><tr>' + th("Section", "Click to open") + th("Progress", "How much is done") + HOME_COLS.map(function (c) { return th(c[1], c[2]); }).join("") + "</tr></thead><tbody>" +
      info.map(function (x) {
        var steps = C.stepIds(x.s).length > 0, n = {};
        HOME_COLS.forEach(function (c) { n[c[0]] = (c[0] === "expired" ? warnCols(x.s).length : steps) ? x.act.filter(function (r) { return specialMatchIn(x.s, r, c[0]); }).length : null; });
        var pct = steps && x.act.length ? Math.floor(n.g_done / x.act.length * 100) : null;
        return '<tr><td><a class="jsec" href="' + sectHref(x.s.id) + '" data-nav>' + tileHTML(x.s) + "<span>" + esc(x.s.name) + "</span></a></td>" +
          "<td>" + (pct === null ? '<span class="z">–</span>' : '<div class="hpct"><div class="hpbar" aria-hidden="true"><span style="width:' + pct + '%"></span></div><span>' + pct + "%</span></div>") + "</td>" +
          HOME_COLS.map(function (c) {
            var v = n[c[0]];
            return "<td>" + (v ? '<a class="hn ' + c[0] + '" href="' + sectHref(x.s.id, "k=" + c[0]) + '" data-nav title="Show these rows" aria-label="' + esc(x.s.name + ", " + c[1] + ": " + v) + '">' + v + "</a>" : '<span class="z">' + (v === null ? "–" : "0") + "</span>") + "</td>";
          }).join("") + "</tr>";
      }).join("") + "</tbody></table>" : '<p class="hint">No sections yet.</p>';
  }
  // ---------- Home: "Needs attention" - checks that run by themselves and only list what needs a person
  var EMAIL_OK = /^[^@\s;,]+@[^@\s;,]+\.[a-z]{2,}$/i;
  function lookChecks(s, act, dups) {
    var out = [], cols = C.columnsOf(s), plan = C.emailPlan(s);
    var ids = function (list) { return list.map(function (r) { return r.id; }); };
    if (dups) out.push({ what: dups + " possible duplicate" + (dups === 1 ? "" : "s"), why: "Two rows that look like the same " + ((s.settings && s.settings.noun) || "entry").replace(/s$/, "") + ". Merge or ignore one.", href: sectHref(s.id, "k=dupes"), n: dups });
    if (C.tenantOptional(s)) {
      var spot = function (r) { return C.norm(C.simplifyAddress((r.fields || {}).property)); };
      var letNow = act.filter(function (r) { return C.noTenant(s, r) && act.some(function (x) { return !C.noTenant(s, x) && spot(x) === spot(r) && String(x.created_at || "") > String(r.created_at || ""); }); });
      if (letNow.length) out.push({ what: letNow.length + " row" + (letNow.length === 1 ? "" : "s") + " with no tenant, but someone is there now", why: "A tenant was added at the same address later. Delete the blank row if it isn't needed.", ids: ids(letNow) });
    }
    var mailCols = cols.filter(function (c) { return c.kind === "text" && /mail/i.test(c.id + " " + c.label); });
    var badMail = act.filter(function (r) { return mailCols.some(function (c) { var v = String((r.fields || {})[c.id] || "").trim(); return v && v.split(/[;,\s\/]+/).some(function (e) { e = e.replace(/^<|>$/g, ""); return e && !EMAIL_OK.test(e); }); }); });
    if (badMail.length) out.push({ what: badMail.length + " email address" + (badMail.length === 1 ? "" : "es") + " " + (badMail.length === 1 ? "looks" : "look") + " wrong", why: "Missing an @ or the ending - emails to them won't arrive.", ids: ids(badMail) });
    if (plan.enabled) {
      var noDate = act.filter(function (r) {
        return plan.send.some(function (id) {
          var st = (r.steps || {})[id];
          if (!st || st.v !== true) return false;
          if ((plan.multi || []).indexOf(id) >= 0) return !C.followCount(r, id) && !st.d;
          return !st.d;
        });
      });
      if (noDate.length) out.push({ what: noDate.length + " email tick" + (noDate.length === 1 ? "" : "s") + " with no date", why: "Without the date the tracker can't tell when they're due a chaser. Click the tick's date to add it.", ids: ids(noDate) });
    }
    var start = cols.filter(function (c) { return c.kind === "date" && /start|from|issued/i.test(c.id + " " + c.label); })[0];
    var exp = warnCols(s)[0];
    if (start && exp) {
      var backwards = act.filter(function (r) { var a = (r.fields || {})[start.id], b = (r.fields || {})[exp.id]; return a && b && b < a; });
      if (backwards.length) out.push({ what: backwards.length + " expiry date" + (backwards.length === 1 ? "" : "s") + " before the start date", why: "One of the two dates is probably a typo.", ids: ids(backwards) });
    }
    var iss = act.filter(function (r) { var st = C.stageOf(s, r); return st && st.state === "issue"; });
    if (iss.length) out.push({ what: iss.length + " marked No / issue", why: "A step was marked as a problem. Sort it out, then tick or clear it.", ids: ids(iss) });
    var due = act.filter(function (r) { return C.needsRenewal(s, r); });
    var soon = act.filter(function (r) { return C.runsOutSoon(s, r, soonDays(s)); });
    var insp = act.filter(function (r) { return specialMatchIn(s, r, "insp"); });
    if (insp.length) out.push({ what: insp.length + " inspection" + (insp.length === 1 ? "" : "s") + " due or overdue", why: "Due within 2 weeks, or the date has passed.", ids: ids(insp) });
    if (due.length) out.push({ what: due.length + " expired, need" + (due.length === 1 ? "s" : "") + " renewing", why: "Finished before, but now run out. Click Renew on the row to start again (the old ticks are kept in history).", ids: ids(due) });
    if (soon.length) out.push({ what: soon.length + " run" + (soon.length === 1 ? "s" : "") + " out in the next " + soonDays(s) + " days", why: "Still in date. Nothing to do yet, unless you want to start early: ⋯ → Start renewal.", ids: ids(soon) });
    return out;
  }
  function drawLook(info) {
    var host = $("hLook"); if (!host) return;
    var rows = [];
    info.forEach(function (x) { lookChecks(x.s, x.act, x.dups).forEach(function (c) { rows.push({ s: x.s, c: c }); }); });
    setFoldCount("look", String(rows.length));
    host.closest("details").classList.toggle("hidden", !rows.length);   // nothing to say: nothing shown
    host.innerHTML = rows.length ? "<tbody>" + rows.map(function (o) {
      var href = o.c.href || sectHref(o.s.id, "r=" + encodeURIComponent(o.c.ids.join(",")));
      return '<tr class="scrow"' + scStyle(o.s) + "><td style=\"white-space:nowrap\">" + secTag(o.s) + "</td><td><b>" + esc(o.c.what) + '</b><div class="hint">' + esc(o.c.why) + '</div></td><td style="text-align:right"><a class="btn small" href="' + href + '" data-nav>Show</a></td></tr>';
    }).join("") + "</tbody>" : '<tbody><tr><td class="hint">Nothing needs a look ✓</td></tr></tbody>';
  }

  var staffNames = {};
  function personName(email) {
    if (email === me.email) return "you";
    var n = staffNames[email] || (email || "someone").split("@")[0];
    n = n.split(/[ ._]/)[0];
    return n.charAt(0).toUpperCase() + n.slice(1);
  }
  function listNames(a) { return a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a[a.length - 1] : a[0]; }
  // ---------- Home: folded sections that remember whether you left them open
  function foldHTML(key, title, inner) {
    var open = false; try { open = localStorage.getItem("gw:fold:" + key) === "1"; } catch (e) { /* ignore */ }
    return '<details class="hfold" data-fold="' + key + '"' + (open ? " open" : "") + '><summary><span class="ft">' + esc(title) + '</span><span class="fcount" id="hFold_' + key + '"></span></summary><div class="fbody">' + inner + "</div></details>";
  }
  function initFolds(root) {
    root.querySelectorAll("details.hfold").forEach(function (d) {
      d.addEventListener("toggle", function () { try { localStorage.setItem("gw:fold:" + d.getAttribute("data-fold"), d.open ? "1" : "0"); } catch (e) { /* ignore */ } });
    });
  }
  function setFoldCount(key, text) { var el = $("hFold_" + key); if (el) el.textContent = text; }
  // ---------- Home: one line about the 10ninety sync
  function drawSyncLine() {
    var host = $("hSync"); if (!host) return;
    var due = sections.filter(function (s) { var st = importStatus(s); return st.tracked && (st.overdue || st.today); });
    var last = sections.map(function (s) { return lastImport[s.id] && lastImport[s.id].at; }).filter(Boolean).sort().pop();
    var waiting = syncWaiting();
    var state = waiting ? "Not finished" : due.length ? "Due now" : "";
    var warn = waiting || due.length;
    host.className = "hsync" + (warn ? " due" : "");
    host.innerHTML = "<b>10ninety sync</b><span>" + (last ? "Last sync " + esc(yy(String(last).slice(0, 10))) : "No sync yet") + "</span>" + (state ? "<b>" + state + "</b>" : "") + '<a class="btn small' + (warn ? " primary" : "") + '" href="#sync10" data-nav>' + (waiting ? "Finish checking" : "Sync now") + "</a>";
  }
  function drawImports(s) {
      var st = importStatus(s), li = lastImport[s.id], every = importEvery(s);
      var last = li ? esc(nowStampFrom(li.at).slice(0, 10)) + ' <span class="hint">(' + (daysSince(li.at) === 0 ? "today" : daysSince(li.at) === 1 ? "yesterday" : dayWord(daysSince(li.at)) + " ago") + ")</span>" +
        '<div class="hint" style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(li.label || "") + '">' + esc((li.label || "").replace(/^\S+ \S+ \(|\)$/g, "")) + "</div>" : '<span class="hint">No import yet</span>';
      var opts = [0, 7, 14, 21, 28, 30, 60];
      if (opts.indexOf(every) < 0) opts.push(every);
      var everyHTML = me.is_admin
        ? '<select data-every="' + esc(s.id) + '">' + opts.sort(function (a, b) { return a - b; }).map(function (o) { return '<option value="' + o + '"' + (o === every ? " selected" : "") + ">" + (o ? "Every " + (o % 7 === 0 ? (o / 7 === 1 ? "week" : o / 7 + " weeks") : o + " days") : "Not tracked") + "</option>"; }).join("") + "</select>"
        : (every ? "Every " + (every % 7 === 0 ? (every / 7 === 1 ? "week" : every / 7 + " weeks") : every + " days") : "Not tracked");
      var due = !st.tracked ? '<span class="hint">-</span>'
        : !li ? '<span class="pill review">Not imported yet</span>'
        : st.dueIn < 0 ? '<span class="pill review">Overdue by ' + dayWord(-st.dueIn) + "</span>"
        : st.dueIn === 0 ? '<span class="pill differs">Due today</span>'
        : st.dueIn <= 2 ? '<span class="pill differs">Due in ' + dayWord(st.dueIn) + "</span>"
        : '<span class="pill same">Due in ' + dayWord(st.dueIn) + "</span>";
      setNow("srImp", !st.tracked ? "Not tracked" : !li ? "Not imported yet" : st.dueIn < 0 ? "Overdue by " + dayWord(-st.dueIn) : st.dueIn === 0 ? "Due today" : "Due in " + dayWord(st.dueIn));
      $("hImports").innerHTML = '<table class="plain"><tbody><tr><td>Last import</td><td>' + last + "</td></tr><tr><td>How often</td><td>" + everyHTML + "</td></tr><tr><td>Next one</td><td>" + due +
        '</td></tr></tbody></table><div class="setbtns" style="margin-top:10px"><a class="btn" href="' + sectHref(s.id, "import=1") + '" data-nav>Import now</a><button class="btn" data-guide="' + esc(s.id) + '">How to export</button></div>';
    $("hImports").onchange = async function (e) {
      var sel = e.target.closest("[data-every]"); if (!sel) return;
      var settings = Object.assign({}, s.settings || {}, { import_every_days: +sel.value });
      var r = await sb.from("sections").update({ settings: settings }).eq("id", s.id);
      if (r.error) return fail(r.error);
      s.settings = settings; savedNow(); drawImports(s); renderSidebar();
    };
    $("hImports").onclick = function (e) {
      var gb = e.target.closest("[data-guide]"); if (gb) { showGuide(sectById(gb.getAttribute("data-guide"))); return; }
    };
  }

  // ================================================================= Audit trail
  function histValue(v) {
    if (v == null) return "blank";
    if (typeof v === "object") return v.items ? C.todoText(v) || "blank" : v.v === "na" ? "N/A" : v.v === "no" ? "No / issue" : v.v === true ? "ticked" + (v.d ? " " + C.showDate(v.d) : "") : "not done";
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return C.showDate(v);
    return "'" + String(v).slice(0, 80) + "'";
  }
  function auditWhat(x, recIdx) {
    var sec = sectById(x.section_id);
    var cl = function (k) { var c = sec && C.columnsOf(sec).filter(function (y) { return y.id === k; })[0]; return c ? shortLabel(c) : oldLabel(sec, k) || k; };
    var kind = x.kind || "records";
    if (kind === "records") {
      var name = recIdx[x.record_id] ? recLabel(sec, recIdx[x.record_id]) : String(x.label || "").replace(/\|\|\|/g, " · ");
      if (x.action === "added") return "Added <b>" + esc(name) + "</b>";
      if (x.action === "deleted") return "Deleted <b>" + esc(name) + "</b>";
      return "<b>" + esc(name) + "</b>: " + Object.keys(x.changes || {}).map(function (k) {
        var ch = x.changes[k];
        if (k === "ignored") return ch.to ? (recIdx[x.record_id] && C.isEnded(recIdx[x.record_id]) ? "moved to Ended" : "ignored") : "back in the list";
        return esc(cl(k)) + " " + esc(histValue(ch.from)) + " → " + esc(histValue(ch.to));
      }).join("; ");
    }
    if (kind === "auth") {
      var det = (x.changes && x.changes.detail) ? ' <span class="hint">(' + esc(x.changes.detail) + ")</span>" : "";
      return (x.action === "signed in" ? '<span class="pill matched">Signed in</span>' : '<span class="pill same">Signed out</span>') + det;
    }
    var what = { sections: "Section", ignore_rules: "Ignore rule", staff: "Staff member", comments: "Comment" }[kind] || kind;
    if (kind === "comments") {
      var on = recIdx[x.record_id] ? " on <b>" + esc(recLabel(sec, recIdx[x.record_id])) + "</b>" : "";
      return (x.action === "added" ? "Comment added" : "Comment deleted") + on + ': "' + esc(x.label || "") + '"';
    }
    var detail = x.action === "changed" ? ": " + Object.keys(x.changes || {}).filter(function (k) { return k !== "columns"; }).map(function (k) { return esc(k.replace(/_/g, " ")); }).join(", ") +
      ((x.changes || {}).columns ? (Object.keys(x.changes).length > 1 ? ", " : "") + "columns" : "") : "";
    return what + " " + x.action + " <b>" + esc(x.label || "") + "</b>" + detail;
  }
  // Where a change leads: the row (or rows) it was made to, at the column that changed. "" = nowhere to go (e.g. it was deleted).
  function auditHref(rows, recIdx) {
    var x = rows[0], kind = x.kind || "records", sec = sectById(x.section_id);
    if (kind === "staff" || kind === "sections") return me.is_admin ? "#settings" : "";
    if (!sec) return "";
    var ids = []; rows.forEach(function (y) { if (y.record_id && recIdx[y.record_id] && ids.indexOf(y.record_id) < 0) ids.push(y.record_id); });
    if (!ids.length) return kind === "ignore_rules" ? sectHref(sec.id) : "";
    var col = kind === "records" && x.action === "changed" ? Object.keys(x.changes || {}).filter(function (k) { return k !== "ignored"; })[0] : "";
    return sectHref(sec.id, "r=" + encodeURIComponent(ids.join(",")) + (col ? "&c=" + encodeURIComponent(col) : "") + (ids.length > 1 ? "&w=" + encodeURIComponent("from that change") : ""));
  }
  function goAttr(rows, recIdx) { var g = auditHref(rows, recIdx); return g ? ' data-go="' + esc(g) + '" tabindex="0" title="Click to go to ' + (g === "#settings" ? "Settings" : "it") + '"' : ""; }
  // Clicks in a list of changes: the arrow opens a folded line, anywhere else on the line takes you there.
  function auditClicks(host, toggle) {
    host.addEventListener("click", function (e) {
      var tr = e.target.closest("tr"); if (!tr) return;
      if (tr.hasAttribute("data-ag") && (e.target.closest("[data-exp]") || !tr.hasAttribute("data-go"))) { toggle(tr.getAttribute("data-ag")); return; }
      var g = tr.getAttribute("data-go"); if (!g || String(window.getSelection() || "")) return;   // selecting text to copy isn't a click
      if (e.ctrlKey || e.metaKey) { window.open(location.pathname + g, "_blank"); return; }
      setUrl(g); route(g);
    });
    host.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.matches("tr[data-go]")) { var g = e.target.getAttribute("data-go"); setUrl(g); route(g); } });
  }
  function auditRow(x, recIdx) {
    var sec = sectById(x.section_id);
    return "<tr" + (sec ? ' class="scrow"' + scStyle(sec) : "") + goAttr([x], recIdx) + "><td style=\"white-space:nowrap\">" + esc(nowStampFrom(x.changed_at)) + "</td><td>" + esc(x.changed_by || "Automatic") + "</td><td>" + (sec ? secTag(sec) : esc(x.kind === "staff" ? "Settings" : x.kind === "auth" ? "Sign-in" : "")) + "</td><td>" + auditWhat(x, recIdx) + "</td></tr>";
  }
  // Bulk actions (one person changing many rows the same way within a minute, or an import)
  // are shown as one line that can be opened to see each row.
  function auditSig(x) {
    if ((x.kind || "records") !== "records") return null;
    if (x.action !== "changed") return x.action;
    return Object.keys(x.changes || {}).sort().map(function (k) {
      var to = x.changes[k] && x.changes[k].to;
      return k + "=" + (to && typeof to === "object" ? String(to.v) : k === "ignored" ? String(to) : "*");
    }).join("&");
  }
  // Two kinds of line fold up: the same change made to many rows in one go, and all the changes to one row.
  function groupAudit(list) {
    var isRec = function (x) { return (x.kind || "records") === "records" && x.record_id; };
    var out = [], used = {}, i = 0;
    while (i < list.length) {   // 1. bulk: one person, one section, no gap over 90 seconds, 3+ rows changed the same way
      var x = list[i], run = [x], j = i + 1;
      if (isRec(x)) while (j < list.length && isRec(list[j]) && list[j].changed_by === x.changed_by && list[j].section_id === x.section_id &&
          Math.abs(new Date(list[j - 1].changed_at) - new Date(list[j].changed_at)) <= 90000) run.push(list[j++]);
      i = j;
      if (run.length < 3) continue;
      var byRec = {}, bySig = {};
      run.forEach(function (y) { (byRec[y.record_id] = byRec[y.record_id] || []).push(y); });
      Object.keys(byRec).forEach(function (id) {
        var seen = {}; byRec[id].forEach(function (y) { seen[auditSig(y)] = 1; });
        var sig = Object.keys(seen).sort().join("|"); (bySig[sig] = bySig[sig] || []).push(id);
      });
      Object.keys(bySig).forEach(function (sig) {
        var ids = {}; bySig[sig].forEach(function (id) { ids[id] = 1; });
        if (bySig[sig].length < 3) return;
        var rows = run.filter(function (y) { return ids[y.record_id]; });
        rows.forEach(function (y) { used[y.id] = 1; });
        out.push({ type: "bulk", key: "b" + rows[rows.length - 1].id, n: bySig[sig].length, one: byRec[bySig[sig][0]], rows: rows });
      });
    }
    var recs = {};   // 2. everything else, gathered per row
    list.forEach(function (x) {
      if (used[x.id]) return;
      if (!isRec(x)) { out.push({ type: "one", key: "o" + x.id, rows: [x] }); return; }
      if (recs[x.record_id]) { recs[x.record_id].rows.push(x); return; }
      out.push(recs[x.record_id] = { type: "row", key: "r" + x.record_id, rows: [x] });
    });
    return out.sort(function (p, q) { return new Date(q.rows[0].changed_at) - new Date(p.rows[0].changed_at); });
  }
  function auditGroupSummary(g, recIdx) {
    var x = g.rows[0], sec = sectById(x.section_id), n = g.n;
    var cl = function (k) { var c = sec && C.columnsOf(sec).filter(function (y) { return y.id === k; })[0]; return c ? shortLabel(c) : oldLabel(sec, k) ? oldLabel(sec, k) : k === "ignored" ? "Ignored" : k.replace(/_/g, " "); };
    if (g.type === "row") {
      var name = recIdx[x.record_id] ? recLabel(sec, recIdx[x.record_id]) : String(x.label || "").replace(/\|\|\|/g, " · "), what = [];
      g.rows.forEach(function (y) {
        (y.action === "added" ? ["Added"] : y.action === "deleted" ? ["Deleted"] : Object.keys(y.changes || {}).map(cl)).forEach(function (w) { if (what.indexOf(w) < 0) what.push(w); });
      });
      return "<b>" + esc(name) + "</b>: " + g.rows.length + ' changes <span class="hint">' + esc(what.slice(0, 4).join(", ") + (what.length > 4 ? " and " + (what.length - 4) + " more" : "")) + "</span>";
    }
    var nounS = (sec && sec.settings && sec.settings.noun) || (sec && sec.import_preset === "rtr_10ninety" ? "tenants" : sec && sec.import_preset === "ins_10ninety" ? "properties" : "rows");
    if (g.one.every(function (y) { return y.action === "added"; })) return "<b>Added " + n + " " + esc(nounS) + "</b>";
    if (g.one.every(function (y) { return y.action === "deleted"; })) return "<b>Deleted " + n + " " + esc(nounS) + "</b>";
    var ch = {}; g.one.slice().reverse().forEach(function (y) { Object.keys(y.changes || {}).forEach(function (k) { ch[k] = y.changes[k]; }); });
    return "<b>" + Object.keys(ch).map(function (k) {
      var to = ch[k].to;
      if (k === "ignored") return to ? "Ignored" : "Stopped ignoring";
      return esc(cl(k)) + (to && typeof to === "object" ? " → " + esc(histValue(to).replace(/ \d\d\/\d\d\/\d{4}$/, "")) : " changed");
    }).join(", ") + " on " + n + " " + esc(nounS) + "</b>";
  }
  // Section tabs for change lists (Audit trail and Home's Recent changes).
  function auditTabMatch(x, id) {
    if (!id) return true;
    if (id === "_admin") return x.kind !== "records" && x.kind !== "auth";
    if (id === "_auth") return x.kind === "auth";
    return x.section_id === id;
  }
  function auditTabsHTML(rows, active) {
    var n = function (id) { return rows.filter(function (x) { return auditTabMatch(x, id); }).length; };
    var tab = function (id, inner, sec) { return '<button class="tpltab' + (active === id ? " on" : "") + '"' + (sec ? scStyle(sec) : "") + ' data-au="' + esc(id) + '">' + inner + '<span class="tcount">' + n(id) + "</span></button>"; };
    return tab("", "<span>All sections</span>") +
      sections.map(function (s2) { return tab(s2.id, tileHTML(s2) + "<span>" + esc(s2.name) + "</span>", s2); }).join("") +
      tab("_admin", "<span>Settings, staff &amp; rules</span>") + tab("_auth", "<span>Sign-ins</span>");
  }
  function auditRowsHTML(list, recIdx, open, maxGroups) {
    var groups = groupAudit(list);
    if (maxGroups) groups = groups.slice(0, maxGroups);
    return groups.map(function (g) {
      if (g.rows.length < 2) return auditRow(g.rows[0], recIdx);
      var x = g.rows[0], sec = sectById(x.section_id), isOpen = open && open[g.key];
      var first = g.rows[g.rows.length - 1], a = nowStampFrom(first.changed_at), b = nowStampFrom(x.changed_at);
      var who = {}; g.rows.forEach(function (y) { who[y.changed_by || "Automatic"] = 1; }); who = Object.keys(who);
      return '<tr class="agrp' + (sec ? " scrow" : "") + '"' + scStyle(sec) + ' data-ag="' + esc(g.key) + '"' + goAttr(g.rows, recIdx) + '><td style="white-space:nowrap">' + esc(b) +
        (a !== b ? '<div class="hint">from ' + esc(a.slice(0, 10) === b.slice(0, 10) ? a.slice(-5) : a) + "</div>" : "") +
        "</td><td>" + who.map(esc).join("<br>") + "</td><td>" + secTag(sec) + '</td><td><button class="caret" data-exp title="' + (isOpen ? "Close" : "See each change") + '" aria-expanded="' + !!isOpen + '">' + (isOpen ? "▾" : "▸") + "</button> " +
        auditGroupSummary(g, recIdx) + "</td></tr>" +
        (isOpen ? g.rows.map(function (y) { return auditRow(y, recIdx).replace(/^<tr( class="scrow")?/, function (m0, c) { return '<tr class="achild' + (c ? " scrow" : "") + '"'; }); }).join("") : "");
    }).join("");
  }
  // ================================================================= Sync from 10ninety
  var BOOKMARK_JS = "javascript:(function(){var s=document.createElement('script');s.src='https://judahcope1.github.io/grovewell-trackers/sync10.js?'+Date.now();document.body.appendChild(s);})()";
  function syncData() {
    var d = window.__sync10 || null;
    if (!d) { try { var t = localStorage.getItem("gw:sync10") || sessionStorage.getItem("gw:sync10"); if (t) d = JSON.parse(t); } catch (e) { /* ignore */ } }
    if (d && Date.now() - new Date(d.at).getTime() > 3 * 86400000) return null;   // older than 3 days: sync again for fresh data
    return d;
  }
  function syncDoneMap() { try { return JSON.parse(localStorage.getItem("gw:sync10done") || "{}"); } catch (e) { return {}; } }
  function markSyncDone(kind, msg) { var m = syncDoneMap(); m[kind] = msg; try { localStorage.setItem("gw:sync10done", JSON.stringify(m)); } catch (e) { /* ignore */ } }
  // How many sections of the last sync are still waiting to be reviewed.
  function syncWaiting() {
    var d = syncData(); if (!d) return 0;
    var done = syncDoneMap();
    return d.files.filter(function (f) { return f.rows && !done[f.kind] && syncSection(f.kind); }).length;
  }
  function syncSection(kind) {
    return sections.filter(function (s) {
      if (kind === "rtr") return s.import_preset === "rtr_10ninety";
      if (kind === "lic") return /licen/i.test(s.name);
      if (kind === "ins") return s.import_preset === "ins_10ninety" && !/licen/i.test(s.name);
      if (kind === "sup") return /supplier/i.test(s.name);
      return false;
    })[0] || null;
  }
  function bookmarkHTML(compact) {
    var drag = '<a class="btn primary syncdrag" href="' + esc(BOOKMARK_JS) + '" onclick="event.preventDefault();toast(\'Drag this button up onto your bookmarks bar - clicking it here does nothing.\')" title="Drag me onto your bookmarks bar">⇅ Sync to GWt</a>';
    if (compact) return '<div class="syncbm">' + drag + '<span class="hint">Lost the bookmark? Drag this button onto your bookmarks bar again.</span></div>';
    var step = function (n, title, body) { return '<li><span class="sn">' + n + '</span><div><div class="st">' + title + "</div><div>" + body + "</div></div></li>"; };
    return '<ol class="syncsteps">' +
      step(1, "Show your bookmarks bar", "Press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>B</kbd>. A thin bar appears under the address bar. (Skip this if you can already see it.)") +
      step(2, "Drag this button onto that bar", drag + '<div class="hint" style="margin-top:6px">Hold the mouse down on the blue button, move it up onto the bookmarks bar and let go. You only do this once on each computer.</div>') +
      step(3, "Open 10ninety", '<a class="btn small" href="https://litke.10ninety.co.uk/" target="_blank" rel="noopener">Open 10ninety ↗</a> <span class="hint">Sign in as normal. Any page will do.</span>') +
      step(4, "Click “Sync to GWt” on your bookmarks bar", "A small box in the corner of 10ninety shows the progress (about a minute). When it's finished, the tracker opens with everything it found.") +
      step(5, "Review and import", "For each section click <b>Review and import</b>. Anything already renewed on 10ninety is ticked Done for you. You'll see every change before anything is saved, and your own ticks, dates and notes are never overwritten. 10ninety itself is never changed.") +
      "</ol>";
  }
  // ---- Who 10ninety has at a tracker row's address, and what their own Right to Rent record says.
  function syncFlat(v) { return C.norm(v).replace(/[^a-z0-9]/g, ""); }
  function syncLettings(data, property) {   // 10ninety's lettings list leaves the postcode off, so match on the address line
    var line = syncFlat(String(property || "").replace(/,?\s*[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\s*$/i, "")); if (!line) return [];
    var L = (data.lettings || []).map(function (l) { return { id: l.id, a: syncFlat(String(l.addr || "").replace(/,?\s*[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\s*$/i, "")) }; });
    var same = L.filter(function (l) { return l.a === line; });
    return (same.length ? same : L.filter(function (l) { return l.a && (l.a.indexOf(line) === 0 || line.indexOf(l.a) === 0); })).map(function (l) { return l.id; });
  }
  function syncLookup(data, f) {
    var no = function (say, more) { return { ok: false, say: say, more: more }; };
    if (!data.lettings || !data.lettings.length) return no("Couldn't check", "run the sync again to look this person up on 10ninety");
    var ids = syncLettings(data, f.property), got = data.found || {};
    if (!ids.length) return no("No current tenancy at this address", "moved out, or the address is written differently on 10ninety");
    var wait = ids.filter(function (id) { return !(id in got); });
    if (wait.length) return Object.assign(no(data.asked === "failed" ? "Couldn't check" : "Checking on 10ninety…", data.asked === "failed" ? "the 10ninety tab didn't answer. Keep it open and run the sync again" : ""), { need: wait });
    var words = function (v) { return C.norm(v).split(/[^a-z0-9'\-]+/).filter(function (w) { return w && !/^(mr|mrs|ms|miss|dr|mx)$/.test(w); }); };
    var w = words(f.name), people = []; ids.forEach(function (id) { (got[id] || []).forEach(function (t) { people.push(t); }); });
    var exact = people.filter(function (t) { return words(t.name).join("") === w.join(""); });
    var near = exact.length ? exact : people.filter(function (t) { var u = words(t.name); return w.length > 1 && u.length > 1 && u[0] === w[0] && u[u.length - 1] === w[w.length - 1]; });
    if (near.length !== 1) {
      if (near.length) return no("Couldn't check", "10ninety has more than one tenant with this name here");
      if (ids.some(function (id) { return !got[id]; })) return no("Couldn't check", "10ninety didn't send everyone on this tenancy, so look them up there");
      return no("Not a tenant here now", "10ninety has " + listNames(people.map(function (t) { return t.name; })) + " at this address");
    }
    var t = near[0], on = C.parseDate(t.on), exp = C.parseDate(t.exp), today = C.todayISO();
    if (t.unread) return no("Current tenant", "their Right to Rent page couldn't be read, so look them up on 10ninety");
    if (!/^yes$/i.test(t.has || "")) return no("Current tenant, no Right to Rent on 10ninety", t.has ? "10ninety says " + t.has : "");
    if ((t.on && !on) || (t.exp && !exp)) return no("Current tenant", "couldn't read the dates on 10ninety, so look them up there");
    if (exp && exp < today) return no("Current tenant, check has expired", "10ninety's expiry date is " + C.showDate(exp));
    if (!on) return no("Current tenant, no check date on 10ninety", "it says Yes but not when it was checked" + (exp ? ". Expires " + C.showDate(exp) : ""));
    if (on > today) return no("Current tenant", "10ninety's check date is in the future: " + C.showDate(on));
    return { ok: true, say: "Right to Rent added", more: "checked " + C.showDate(on) + (exp ? ", expires " + C.showDate(exp) : ", no expiry date"), check: { date_checked: on, checked_by: t.by || "", expiry_date: exp || "" } };
  }
  // Ask the 10ninety tab about the lettings we need. It only reads. The answer comes back as a "gw10-tenants" message (see below).
  function askSync10(data, dropped) {
    var need = []; dropped.forEach(function (x) { (x.need || []).forEach(function (id) { if (need.indexOf(id) < 0) need.push(id); }); });
    if (!need.length || data.asked) return;
    data.asked = "yes"; window.__sync10 = data;
    var src = window.__sync10src || (window.opener ? { postMessage: function (m) { window.opener.postMessage(m, data.from); } } : null);
    var fail10 = function () { if (window.__sync10 && window.__sync10 !== data) return; if (data.asked === "yes") { data.asked = "failed"; if (view === "sync10") showSync10(); } };
    if (!src || !SYNC_ORIGIN.test(data.from || "")) { setTimeout(fail10, 0); return; }
    try { src.postMessage({ type: "gw10-need", lettings: need }, data.from); } catch (e) { setTimeout(fail10, 0); return; }
    setTimeout(fail10, 60000 + need.length * 2000);
  }
  async function showSync10() {
    document.querySelectorAll(".modal-back").forEach(function (x) { x.remove(); });
    showView("sync10");
    var page = $("page"), data = syncData();
    if (!data) {
      page.innerHTML = '<div class="page"><h1>Sync from 10ninety</h1><p class="sub">Brings what you\'ve entered on 10ninety (expiry dates, licences, Right to Rent) into the trackers, so you don\'t type it twice. Nothing changes until you\'ve seen it and clicked Import.</p>' +
        '<h2>How to sync</h2>' + bookmarkHTML() + "</div>";
      return;
    }
    var all = await loadAll(); if (view !== "sync10") return;
    var when = nowStampFrom(data.at);
    var labels = { rtr: "Right to Rent alert (Fully managed)", ins: "Insurance alert (Fully managed)", lic: "HMO licence alert (Fully managed)", sup: "Supplier insurance alert" };
    var rowsHTML = data.files.map(function (f) {
      var sec = syncSection(f.kind);
      if (!sec) return "";
      var d = syncDoneMap()[f.kind];
      return '<tr class="scrow"' + scStyle(sec) + "><td>" + secTag(sec) + "</td><td>" + esc(labels[f.kind]) + '<div class="hint">' + f.rows + " row" + (f.rows === 1 ? "" : "s") + (f.all !== f.rows ? " (of " + f.all + " on 10ninety)" : "") + "</div></td><td>" +
        (d ? '<span class="pill same">Done</span> <span class="hint">' + esc(d) + "</span>" : !f.rows ? '<span class="hint">Nothing on this alert</span>' : '<button class="btn primary small" data-sync="' + esc(f.kind) + '">Review and import</button>') + "</td></tr>";
    }).join("");
    // Right to Rent: tenants in the tracker who are no longer on 10ninety's "without Right to Rent" list.
    var rtrSec = syncSection("rtr"), dropped = [];
    if (rtrSec) {
      var onAlert = {}; (data.rtrNames || []).forEach(function (x) { onAlert[C.norm(x).replace(/[^a-z0-9|]/g, "")] = true; });
      var keyOf = function (name, prop) { return (C.norm(name) + "|" + C.norm(prop)).replace(/[^a-z0-9|]/g, ""); };
      var rl = all.rules.filter(function (r) { return r.section_id === rtrSec.id; });
      all.records.filter(function (r) { return r.section_id === rtrSec.id && !C.isIgnored(r, rl) && !C.isNA(rtrSec, r) && !C.noTenant(rtrSec, r) && !(rtrSec.confirmed_col && C.stepOn(r, rtrSec.confirmed_col)); }).forEach(function (r) {
        var f = r.fields || {};
        if (!onAlert[keyOf(f.name, f.property)]) dropped.push(Object.assign({ r: r }, syncLookup(data, f)));
      });
      askSync10(data, dropped);
    }
    var dropHTML = rtrSec && dropped.length ? '<h2>Right to Rent: no longer on 10ninety\'s list</h2><p class="note" style="margin-top:-6px">These tenants were on the "without Right to Rent" list and aren\'t any more. Usually that means it was added on 10ninety, or they moved out. Only a check that 10ninety shows in full (has right, date checked, not expired) is ticked On 10ninety for you. Click a name to open their row, and say what to do with each.</p>' +
      '<div class="panel"><table class="plain"><thead><tr><th>Tenant</th><th>Property</th><th>What it looks like</th><th>What to do</th></tr></thead><tbody>' +
      dropped.map(function (x, i) {
        return '<tr><td><a class="plainlink" href="' + sectHref(rtrSec.id, "r=" + encodeURIComponent(x.r.id)) + '" target="_blank" title="Open their row in a new tab"><b>' + esc(x.r.fields.name || "") + "</b></a></td><td>" + esc(x.r.fields.property || "") + "</td><td>" +
          '<span class="pill ' + (x.ok ? "update" : "review") + '">' + esc(x.say) + '</span> <span class="hint">' + esc(x.more) + "</span>" +
          '</td><td><select data-drop="' + i + '" data-rid="' + esc(x.r.id) + '" aria-label="What to do with ' + esc(x.r.fields.name || "") + '"><option value="">Leave as it is</option>' + (rtrSec.confirmed_col ? '<option value="ok"' + (x.ok ? " selected" : "") + '>Has Right to Rent: tick On 10ninety</option>' : "") + '<option value="out">Moved out: move to Ended</option></select></td></tr>';
      }).join("") + '</tbody></table></div><div style="margin-top:10px;display:flex;gap:10px;align-items:center"><button class="btn primary" id="dropGo">Apply</button><span class="hint" id="dropMsg"></span></div>' : "";
    var noLater = data.files.filter(function (f) { return f.later === false && syncSection(f.kind); }).map(function (f) { return syncSection(f.kind).name; });
    var whys = data.files.filter(function (f) { return f.later === false && f.why; }).map(function (f) { return f.kind + ": " + f.why; }).join(" | ");
    if (noLater.length) dropHTML = '<p class="syncwait">10ninety didn\'t send later expiry dates for ' + esc(listNames(noLater)) + ', so finished rows there can\'t be ticked Done this time.' + (whys ? ' <button class="btn small" id="syncWhy">Copy the details for Claude</button>' : "") + "</p>" + dropHTML;
    page.innerHTML = '<div class="page"><h1>Sync from 10ninety</h1><p class="sub">Read from 10ninety at ' + esc(when) + ". Each section opens the usual import preview: you see every change before anything is saved, and your own ticks, dates and notes are never overwritten.</p>" +
      '<div class="panel"><table class="plain"><tbody>' + rowsHTML + "</tbody></table></div>" + dropHTML +
      '<h2>Next time</h2><p class="note" style="margin-top:-6px">Open 10ninety and click <b>Sync to GWt</b> on your bookmarks bar.</p>' + bookmarkHTML(true) + "</div>";
    if ($("syncWhy")) $("syncWhy").onclick = function () { navigator.clipboard.writeText(whys).then(function () { toast("Copied. Paste it to Claude."); }, function () { toast("Couldn't copy it"); }); };
    page.querySelectorAll("[data-sync]").forEach(function (b) {
      b.onclick = async function () {
        var kind = b.getAttribute("data-sync"), f = data.files.filter(function (x) { return x.kind === kind; })[0], sec = syncSection(kind);
        // The review opens over this page and leaves you here afterwards.
        b.disabled = true; b.textContent = "Opening…";
        await openSection(sec.id, true);
        b.disabled = false; b.textContent = "Review and import";
        if (view !== "sync10") return;   // went somewhere else while it was loading
        window.__syncKind = kind;
        $("importBtn").click();
        var inp = document.querySelector("#impFile");
        var dt = new DataTransfer(); dt.items.add(new File([f.html], f.name, { type: "application/vnd.ms-excel" })); inp.files = dt.files;
        inp.dispatchEvent(new Event("change", { bubbles: true }));
      };
    });
    var go = $("dropGo");
    if (go) go.onclick = async function () {
      go.disabled = true;
      var today = C.todayISO(), nowIso = new Date().toISOString(), n1 = 0, n2 = 0, n3 = 0;
      var tasks = [];
      page.querySelectorAll("[data-drop]").forEach(function (cb) {
        if (!cb.value) return;
        var ok = cb.value === "ok", x = dropped[+cb.getAttribute("data-drop")];
        tasks.push(async function () {
          // Read the row again first: someone may have updated it since this page was opened.
          var q = await sb.from("records").select("*").eq("id", x.r.id).maybeSingle(); if (q.error) throw q.error;
          var r = q.data; if (!r || r.ignored || C.stepOn(r, rtrSec.confirmed_col)) { n3++; return; }
          var meta = Object.assign({}, r.meta, { sync10: { on: nowIso, by: me.email, outcome: ok ? (x.ok ? "Right to Rent added on 10ninety" : "Has Right to Rent (your choice)") : "Moved out (your choice)" } }), put = { meta: meta };
          if (ok) {
            put.steps = Object.assign({}, r.steps); put.steps[rtrSec.confirmed_col] = { v: true, d: x.ok ? x.check.date_checked : today };
            if (x.ok && !((r.fields || {}).date_checked > x.check.date_checked)) {   // bring the check itself across, so the old expiry date isn't left behind
              put.fields = Object.assign({}, r.fields);
              ["date_checked", "checked_by", "expiry_date"].forEach(function (k) { if (colByIdIn(rtrSec, k) && (x.check[k] || k === "expiry_date")) put.fields[k] = x.check[k] || docDefault(rtrSec, put.fields.document_type); });
            }
          } else { put.ignored = true; meta.ended = { on: today, why: "Tenant moved out", by: me.email, at: nowIso, was_ignored: false }; }
          var w = await sb.from("records").update(put).eq("id", r.id); if (w.error) throw w.error;
          if (ok) n1++; else n2++;
        });
      });
      var errs = await pool(tasks, 6);
      if (errs.length) fail(errs[0]);
      $("dropMsg").textContent = n1 + " ticked On 10ninety" + (n2 ? ", " + n2 + " moved to Ended" : "") + (n3 ? ", " + n3 + " already dealt with" : "") + ". It's in the change history.";
      markSyncDone("rtrdrop", n1 + " ticked On 10ninety" + (n2 ? ", " + n2 + " ended" : ""));
      toast("Right to Rent updated from 10ninety");
      sb.rpc("run_auto_tidy").then(function () { /* ignore */ }, function () { /* nightly run catches it */ });
    };
  }
  function colByIdIn(sec, id) { return C.columnsOf(sec).filter(function (c) { return c.id === id; })[0]; }

  async function showAudit() {
    showView("audit");
    var page = $("page");
    page.innerHTML = '<div class="page"><h1>Change history</h1><p class="sub">Who changed what, and when. Click a line to go to that row.</p>' +
      '<div class="tpltabs audtabs" id="auTabs"></div>' +
      '<div class="filters"><label>Person<select id="auWho"><option value="">Everyone</option></select></label>' +
      '<label>From<input type="text" data-date id="auFrom" placeholder="dd/mm/yyyy" style="width:120px"></label><label>To<input type="text" data-date id="auTo" placeholder="dd/mm/yyyy" style="width:120px"></label><label style="flex:1 1 200px">Search<input type="search" id="auQ" placeholder="Name, address, step…"></label>' +
      '<button class="btn" id="auExport">Export to Excel</button></div><div class="panel"><table class="plain"><thead><tr><th>When</th><th>Who</th><th>Section</th><th>What changed</th></tr></thead><tbody id="auBody"><tr><td colspan="4" class="hint">Loading…</td></tr></tbody></table></div>' +
      '<div style="margin-top:10px;display:flex;gap:10px;align-items:center"><button class="btn" id="auMore">Load older</button><span class="hint" id="auCount"></span></div></div>';
    var rows = [], recIdx = {}, from = 0, openGroups = {}, auSec = "";
    function drawTabs() { $("auTabs").innerHTML = auditTabsHTML(rows, auSec); }
    var tabMatch = auditTabMatch;
    try { (await loadAll()).records.forEach(function (r) { recIdx[r.id] = r; }); } catch (e) { /* labels fall back to stored names */ }
    async function more() {
      var q = sb.from("record_history").select("*").order("changed_at", { ascending: false });
      var r = await q.range(from, from + 499);
      if (r.error) return fail(r.error);
      rows = rows.concat(r.data || []); from += 500;
      $("auMore").classList.toggle("hidden", (r.data || []).length < 500);
      var people = {}; rows.forEach(function (x) { if (x.changed_by) people[x.changed_by] = 1; });
      var who = $("auWho"), keep = who.value;
      who.innerHTML = '<option value="">Everyone</option>' + Object.keys(people).sort().map(function (p) { return '<option>' + esc(p) + "</option>"; }).join("");
      who.value = keep;
      draw();
    }
    function filtered() {
      var s = auSec, w = $("auWho").value, f = C.parseDate($("auFrom").value) || "", t = C.parseDate($("auTo").value) || "", q = C.norm($("auQ").value);
      return rows.filter(function (x) {
        if (!tabMatch(x, s)) return false;
        if (w && x.changed_by !== w) return false;
        var day = (x.changed_at || "").slice(0, 10);
        if (f && day < f) return false;
        if (t && day > t) return false;
        if (q && C.norm(auditWhat(x, recIdx).replace(/<[^>]+>/g, "")).indexOf(q) < 0) return false;
        return true;
      });
    }
    function draw() {
      var list = filtered();
      $("auBody").innerHTML = list.length ? auditRowsHTML(list, recIdx, openGroups) : '<tr><td colspan="4" class="hint">Nothing matches.</td></tr>';
      $("auCount").textContent = "Showing " + list.length + " of " + rows.length + " loaded changes";
      drawTabs();
    }
    $("auTabs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-au]"); if (!b) return;
      auSec = b.getAttribute("data-au"); openGroups = {}; draw();
    });
    ["auWho", "auFrom", "auTo"].forEach(function (id) { $(id).addEventListener("change", draw); });
    ["auFrom", "auTo"].forEach(function (id) { $(id).addEventListener("input", function () { var v = $(id).value; if (!v || C.parseDate(v)) draw(); }); });
    $("auQ").addEventListener("input", draw);
    auditClicks($("auBody"), function (id) { if (openGroups[id]) delete openGroups[id]; else openGroups[id] = true; draw(); });
    $("auMore").onclick = more;
    $("auExport").onclick = function () {
      var aoa = [["When", "Who", "Section", "What changed"]].concat(filtered().map(function (x) {
        var sec = sectById(x.section_id);
        return [nowStampFrom(x.changed_at), x.changed_by || "Automatic", sec ? sec.name : "", auditWhat(x, recIdx).replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")];
      }));
      var ws = XLSX.utils.aoa_to_sheet(aoa); ws["!cols"] = [{ wch: 17 }, { wch: 28 }, { wch: 20 }, { wch: 90 }];
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Audit trail");
      XLSX.writeFile(wb, "Audit trail " + C.todayISO() + ".xlsx");
    };
    more();
  }

  // ================================================================= Settings (everyone sees Email templates; the rest is for admins)
  // How many days with no reply before a chaser is due: one number for every tracker (user's choice, 31 Dec 2026). Set in Settings, or in
  // any tracker's own Settings menu. It is kept on each tracker, so saving writes it to all of them.
  function chaseDays() { var s = sections.filter(function (x) { return C.emailPlan(x).enabled; })[0] || sections[0]; return s ? C.emailPlan(s).every : 7; }
  function chaseMixed() { var n = chaseDays(); return sections.some(function (s) { return C.emailPlan(s).enabled && C.emailPlan(s).every !== n; }); }
  async function saveEvery(inp) {
    var n = Math.round(+inp.value);
    if (!(n >= 1 && n <= 90)) { toast("Pick a number of days from 1 to 90.", true); inp.focus(); return false; }
    inp.value = n;
    var todo = sections.filter(function (s) { return C.emailPlan(s).every !== n; }); if (!todo.length) return true;
    var res = await Promise.all(todo.map(async function (s) {
      var settings = Object.assign({}, s.settings, { email: Object.assign({}, s.settings && s.settings.email, { every_days: n }) });
      var r = await sb.from("sections").update({ settings: settings }).eq("id", s.id);
      if (!r.error) { s.settings = settings; if (cur && cur.id === s.id) cur.settings = settings; }
      return r.error;
    }));
    if (view === "section" && cur) render();
    var bad = res.filter(Boolean)[0]; if (bad) { fail(bad); return false; }
    savedNow(); toast("Saved. In every tracker, chasers are now due after " + n + " day" + (n === 1 ? "" : "s"));
    return true;
  }
  // Save and Cancel show as soon as the number is changed. Enter saves, Esc cancels; nothing is kept without Save.
  function everyBox(box, done) {
    var inp = box.querySelector("input"), btns = box.querySelector(".evb"), busy = false;
    var show = function () { btns.classList.toggle("hidden", inp.value === "" + chaseDays() && !chaseMixed()); };
    var cancel = function () { inp.value = chaseDays(); show(); if (done) done(); };
    var save = async function () { if (busy) return; busy = true; try { if (await saveEvery(inp)) { show(); if (done) done(); } } finally { busy = false; } };
    inp.addEventListener("input", show);
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); save(); } else if (e.key === "Escape") { e.stopPropagation(); cancel(); } });
    btns.addEventListener("click", function (e) { var b = e.target.closest("[data-ev]"); if (!b) return; e.preventDefault(); if (b.getAttribute("data-ev") === "save") save(); else cancel(); });
  }
  function drawChaseSettings() {
    var days = function () { setNow("srChase", chaseMixed() ? "Not the same in every tracker" : "After " + chaseDays() + " day" + (chaseDays() === 1 ? "" : "s") + " with no reply"); };
    days();
    $("chEvery").innerHTML = '<label class="chk">Chase after <input type="number" min="1" max="90" id="chDays" value="' + chaseDays() + '" style="width:64px" aria-label="Days before a chaser is due"> days with no reply</label><span class="evb hidden"><button type="button" class="btn primary small" data-ev="save">Save</button> <button type="button" class="btn small" data-ev="cancel">Cancel</button></span>';
    everyBox($("chEvery"), days);
    if (chaseMixed()) $("chEvery").querySelector(".evb").classList.remove("hidden");   // set apart in an older version: Save makes them the same
  }
  // Settings: a list down the side (Everything, then each tracker) and that one's settings beside it, under headings. Each setting is
  // one line saying how it is now; click it to open it. What it does is on the info icon, not in a paragraph (user's choice, 31 Dec 2026).
  function setHref(id) { return id ? "#settings=" + encodeURIComponent(id) : "#settings"; }
  function setRow(id, title, tip, now, body, open) {
    return '<details class="setrow" id="' + id + '"' + (open ? " open" : "") + '><summary><b>' + title + '</b><span class="inf" tabindex="0" role="img" aria-label="' + esc(tip) + '">i</span><span class="inftip" aria-hidden="true">' + esc(tip) + '</span><span class="now">' + now + '</span></summary><div class="setin">' + body + "</div></details>";
  }
  // Cancel puts a setting back as it was last saved and closes it; keepSet marks what's showing as saved.
  function keepSet(row) { row.querySelectorAll("input,option").forEach(function (x) { if (x.tagName === "OPTION") x.defaultSelected = x.selected; else { x.defaultValue = x.value; x.defaultChecked = x.checked; } }); }
  function undoSet(row) { row.querySelectorAll("input,option").forEach(function (x) { if (x.tagName === "OPTION") x.selected = x.defaultSelected; else { x.value = x.defaultValue; x.checked = x.defaultChecked; } }); row.open = false; }
  function setGroup(title, rows) { return "<h3>" + title + '</h3><div class="panel setgrp">' + rows + "</div>"; }
  function setNow(id, text) { var e = $(id); if (e) e.querySelector(".now").textContent = text; }
  function setTabs(sid) {
    $("setTabs").innerHTML = '<a class="settab' + (sid ? "" : " on") + '" href="#settings" data-nav>Everything</a><div class="sethead">Each tracker</div>' +
      sections.map(function (s) { return '<a class="settab' + (s.id === sid ? " on" : "") + '" href="' + setHref(s.id) + '" data-nav>' + tileHTML(s) + "<span>" + esc(s.name) + "</span></a>"; }).join("");
  }
  // How soon before the expiry date Home lists a finished row as running out: one number for every tracker, kept on each like the chase period.
  function soonDays(s) { var v = +(((s || sections[0] || {}).settings || {}).soon_days); return v >= 1 && v <= 365 ? v : 60; }
  async function saveSection(s, patch) {   // patch.settings is merged into the ones it has
    if (patch.settings) patch = Object.assign({}, patch, { settings: Object.assign({}, s.settings || {}, patch.settings) });
    var r = await sb.from("sections").update(patch).eq("id", s.id);
    if (r.error) { fail(r.error); return false; }
    Object.assign(s, patch); if (cur && cur.id === s.id) Object.assign(cur, patch);
    return true;
  }
  // Row order is each person's own choice, kept in this browser for each tracker (the same two ticks as above the table).
  function myPrefs(s) { try { return JSON.parse(localStorage.getItem("gw:" + me.email + ":" + s.id) || "null") || {}; } catch (e) { return {}; } }
  function saveMyPref(s, k, v) {
    var p = myPrefs(s); p[k] = v; if (cur && cur.id === s.id) prefs[k] = v;
    try { localStorage.setItem("gw:" + me.email + ":" + s.id, JSON.stringify(p)); savedNow(); } catch (e) { toast("This browser won't let GWt remember that.", true); }
  }
  function trackerSettings(s) {
    var plan = C.emailPlan(s), cols = C.columnsOf(s), steps = cols.filter(function (c) { return c.kind === "step"; });
    var to = cols.filter(function (c) { return c.id === plan.to; })[0];
    var opt = function (list, on) { return list.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === on ? " selected" : "") + ">" + esc(c.label) + "</option>"; }).join(""); };
    var mine = myPrefs(s), top = "newTop" in mine ? mine.newTop : !!(s.settings && s.settings.new_on_top), last = mine.doneLast !== false;
    var order = function () { return top && last ? "New at top, done at bottom" : top ? "New at top" : last ? "Done at bottom" : "As they come"; };
    var word = (s.settings && s.settings.noun) || "rows", done = steps.filter(function (c) { return c.id === s.confirmed_col; })[0];
    var mail = setRow("srMail", "Email templates", "The emails this tracker can write for you. Click one to read it or change the wording. Names, properties and dates fill themselves in.", "", '<div id="tplOne"><p class="hint">Loading…</p></div>', true);
    $("setBody").innerHTML = setGroup("Emails", mail + (!me.is_admin ? "" :
        setRow("srSend", "How it knows you've emailed", "Which column holds the email address, and which ticks mean you've already emailed them. Chasers are worked out from these. You shouldn't need to change this.", to ? "Uses " + esc(to.label) : "No emails", '<div class="setform"><label>Email address column <select data-k="to"><option value="">(none - no emails)</option>' + opt(cols.filter(function (c) { return c.kind !== "step"; }), plan.to) + "</select></label>" +
        '<div><span>Ticks that mean “we emailed them”</span>' + steps.map(function (c) { return '<label class="chk"><input type="checkbox" data-send="' + esc(c.id) + '"' + (plan.send.indexOf(c.id) >= 0 ? " checked" : "") + "> " + esc(c.label) + "</label>"; }).join("") + "</div>" +
        '<label>Escalation tick <select data-k="esc"><option value="">(none)</option>' + opt(steps, plan.escalate) + '</select></label><div class="setbtns"><button class="btn primary" id="srSendSave">Save</button><button class="btn" data-setno>Cancel</button></div></div>'))) +
      (!me.is_admin ? "" : setGroup("For everyone",
        setRow("srName", "Name and colour", "What this tracker is called in the side menu, its colour, and the word used for its rows, such as tenants or properties.", esc(s.name), '<div class="setform"><label>Name <input type="text" id="snName" value="' + esc(s.name) + '"></label><label>Word for its rows <input type="text" id="snNoun" value="' + esc(word) + '"></label><label>Colour <input type="color" id="snColor" value="' + esc(s.color || "#8a94a6") + '"></label><div class="setbtns"><button class="btn primary" id="snSave">Save</button><button class="btn" data-setno>Cancel</button></div></div>') +
        (steps.length ? setRow("srDone", "What counts as Done", "A row turns to Done, and stops being chased, when this step is ticked. Changing it changes which rows count as Done straight away.", done ? esc(shortLabel(done)) : "Not set", '<div class="setform"><label>Done when this is ticked <select id="sdCol"><option value="">(none)</option>' + opt(steps.filter(function (c) { return !c.todo; }), s.confirmed_col) + '</select></label><div class="setbtns"><button class="btn primary" id="sdSave">Save</button><button class="btn" data-setno>Cancel</button></div></div>') : "") +
        setRow("srCols", "Columns", "Add, rename, move or remove the columns in this tracker, for everyone. Removing one hides it; the information is kept.", cols.length + " columns", '<button class="btn" id="srColsBtn">Manage columns…</button>') +
        (docSec() === s ? setRow("srDoc", "Default expiry dates", "Give each document, such as a UK passport, its own expiry date. It's filled in for you when you pick that document for a tenant.", "By document", '<button class="btn" id="ddOpen">Change the dates…</button>') : "") +
        setRow("srRules", "Ignore rules", "Hide rows nobody needs to deal with, by a word in them. Hidden rows aren't deleted: choose Show, then Ignored, in the tracker's Settings to see them.", "", '<button class="btn" id="srRulesBtn">See the rules…</button>') +
        setRow("srImp", "10ninety export", "When this tracker last had a fresh file from 10ninety, and how often you want reminding to bring in a new one.", "", '<div id="hImports"></div>'))) +
      setGroup("Just for you", setRow("srOrder", "Order of rows", "Where new and finished rows sit in the table. Only you see this order, and only on this computer.", order(), '<div class="setform"><div><label class="chk"><input type="checkbox" id="soTop"' + (top ? " checked" : "") + '> New rows at the top</label><label class="chk"><input type="checkbox" id="soLast"' + (last ? " checked" : "") + "> Done rows at the bottom</label></div></div>") +
        setRow("srMine", "Columns you see", "Hide columns you don't use. Only your own view changes, and you can bring them back any time.", "", '<button class="btn" id="srMineBtn">Choose columns…</button>'));
    $("soTop").onchange = function () { top = this.checked; saveMyPref(s, "newTop", top); setNow("srOrder", order()); };
    $("soLast").onchange = function () { last = this.checked; saveMyPref(s, "doneLast", last); setNow("srOrder", order()); };
    $("srMineBtn").onclick = async function () { await openSection(s.id); $("viewColsBtn").click(); };
    tplListClicks($("tplOne"));
    loadTemplates().then(function () { if (view === "settings" && pageHash === setHref(s.id)) { $("tplOne").innerHTML = tplCard(s); setNow("srMail", $("tplOne").querySelectorAll(".tplitem").length + " emails"); } });
    if (!me.is_admin) return;
    if ($("ddOpen")) $("ddOpen").onclick = docDatesBox;
    $("srColsBtn").onclick = async function () { await openSection(s.id); manageColumns(); };
    $("srRulesBtn").onclick = async function () { await openSection(s.id); showRules(); };
    sb.from("ignore_rules").select("id").eq("section_id", s.id).then(function (r) { var n = (r.data || []).length; if (!r.error && pageHash === setHref(s.id)) setNow("srRules", n ? n + (n === 1 ? " rule" : " rules") : "None"); });
    $("snSave").onclick = async function () {
      var name = $("snName").value.trim(); if (!name) { toast("Give the tracker a name.", true); $("snName").focus(); return; }
      if (!await saveSection(s, { name: name, color: $("snColor").value, settings: { noun: $("snNoun").value.trim() || undefined } })) return;
      savedNow(); keepSet($("srName")); toast("Saved"); renderSidebar(); setTabs(s.id); setNow("srName", name); $("setTitle").textContent = name;
    };
    if ($("sdSave")) $("sdSave").onclick = async function () {
      if (!await saveSection(s, { confirmed_col: $("sdCol").value || null })) return;
      var c = steps.filter(function (x) { return x.id === s.confirmed_col; })[0]; savedNow(); keepSet($("srDone")); toast("Saved for " + s.name); setNow("srDone", c ? shortLabel(c) : "Not set");
    };
    drawImports(s); refreshImportStatus().then(function () { if (view === "settings" && pageHash === setHref(s.id)) drawImports(s); });
    $("srSendSave").onclick = async function () {
      var box = $("srSend"), val = function (k) { return box.querySelector('[data-k="' + k + '"]').value || null; };
      var em = Object.assign({}, s.settings && s.settings.email, {
        to_col: val("to"),
        send_steps: Array.prototype.map.call(box.querySelectorAll("[data-send]:checked"), function (x) { return x.getAttribute("data-send"); }),
        escalate_step: val("esc"),
        off: !val("to")
      });
      var settings = Object.assign({}, s.settings || {}, { email: em });
      var r = await sb.from("sections").update({ settings: settings }).eq("id", s.id);
      if (r.error) return fail(r.error);
      s.settings = settings; savedNow(); keepSet($("srSend")); toast("Saved for " + s.name);
      var c = cols.filter(function (x) { return x.id === em.to_col; })[0]; setNow("srSend", c ? "Uses " + c.label : "No emails");
    };
  }
  async function showSettings(sid) {
    var one = sectById(sid);
    showView("settings", setHref(one && one.id));
    $("page").innerHTML = '<div class="page setpage"><h1>Settings</h1><nav class="settabs" id="setTabs" aria-label="Settings for"></nav><section><h2 id="setTitle">' + (one ? esc(one.name) : "Everything") + '</h2><div id="setBody"></div></section></div>';
    setTabs(one && one.id);
    $("setBody").addEventListener("click", function (e) { if (e.target.closest(".inf")) e.preventDefault(); if (e.target.closest("[data-setno]")) undoSet(e.target.closest(".setrow")); });   // the icon explains; it doesn't open the line
    if (one) return trackerSettings(one);
    var mine = setGroup("Just for you", setRow("srPer", "Rows per page", "How many rows every tracker shows at a time when you open it. Kept on this computer, for you only.", "", '<select id="spPer" aria-label="Rows per page">' + PAGE_SIZES.map(function (n) { return '<option value="' + n + '"' + (n === perDefault() ? " selected" : "") + ">" + (n || "All") + "</option>"; }).join("") + "</select>"));
    $("setBody").innerHTML = !me.is_admin ? mine : setGroup("For everyone",
      setRow("srChase", "Chasers", "How long to wait for a reply before GWt says a chaser is due. The bar under each emailed step fills up over this time. It's the same in every tracker.", "", '<div id="chEvery"></div>', chaseMixed()) +
      setRow("srSoon", "Expiring soon", "How long before the expiry date Home starts listing a finished row under Needs attention, so you can get ahead of it.", "", '<div id="soonBox"><label class="chk">Warn me <input type="number" min="1" max="365" id="soonN" value="' + soonDays() + '" style="width:64px" aria-label="Days before the expiry date"> days before</label> <button type="button" class="btn primary small" id="soonSave">Save</button> <button type="button" class="btn small" data-setno>Cancel</button></div>') +
      setRow("srStaff", "Staff", "Only people on this list can open the trackers. Admins can also change the settings marked For everyone.", "", '<table class="plain"><thead><tr><th>Email</th><th>Name</th><th>Admin</th><th></th></tr></thead><tbody id="stBody"></tbody></table>' +
        '<div class="filters" style="margin-top:10px"><label style="flex:1 1 200px">Email<input type="email" id="stEmail" placeholder="name@grovewell.co.uk"></label><label style="flex:1 1 140px">Name<input type="text" id="stName"></label>' +
        '<label class="chk" style="flex-direction:row;align-self:center"><input type="checkbox" id="stAdmin"> Admin</label><button class="btn primary" id="stAdd">Add and send invite</button></div><div class="hint" id="stMsg"></div>') +
      setRow("srSecs", "Trackers", "Change the order they're listed in, or add and delete a whole tracker.", "", '<table class="plain"><tbody id="scBody"></tbody></table><button class="btn" id="scNew" style="margin-top:10px">+ New tracker</button>')) +
      mine + setGroup("Looking after your data",
      setRow("srBk", "Backups", "Everything is copied every night and the last 30 copies are kept. You can also take one now and save it somewhere safe, such as OneDrive.", "", '<div class="setbtns"><button class="btn primary" id="bkNow">Back up now and download</button><button class="btn" id="bkXls">Download everything as Excel</button></div>' +
        '<table class="plain"><tbody id="bkBody"></tbody></table><button class="linkbtn hidden" id="bkMore"></button>') +
      setRow("srTidy", "Automatic tidy", "Every night, and after each import or sync, GWt makes small safe fixes such as removing stray spaces. Anything needing a decision goes to Needs attention on Home.", "", '<table class="plain"><tbody id="tdBody"></tbody></table><button class="btn" id="tdNow" style="margin-top:10px">Run it now</button>'));
    var perText = function () { setNow("srPer", perDefault() ? perDefault() + " rows" : "All rows"); }; perText();
    $("spPer").onchange = function () { try { localStorage.setItem(perKey(), this.value); savedNow(); } catch (e) { toast("This browser won't let GWt remember that.", true); } perText(); };
    if (!me.is_admin) return;
    var soonText = function () { setNow("srSoon", soonDays() + " days before"); }; soonText();
    $("soonSave").onclick = async function () {
      var n = Math.round(+$("soonN").value); if (!(n >= 1 && n <= 365)) { toast("Pick a number of days from 1 to 365.", true); return; }
      this.disabled = true; var res = await Promise.all(sections.map(function (s) { return saveSection(s, { settings: { soon_days: n } }); })); this.disabled = false;
      if (res.every(Boolean)) { savedNow(); keepSet($("srSoon")); toast("Saved. Home now warns you " + n + " days before."); } soonText();
    };
    drawChaseSettings(); loadStaff(); drawSections(); loadBackups(); loadTidy();

    function tidyText(r) {
      var parts = [], a = function (n, one, many) { if (n) parts.push(n + " " + (n === 1 ? one : many)); };
      r = r || {};
      a(r.spaces, "row with stray spaces trimmed", "rows with stray spaces trimmed");
      a(r.emails, "email field tidied", "email fields tidied");
      a(r.filled_from_10ninety, "blank phone/email filled from 10ninety", "blank phones/emails filled from 10ninety");
      a(r.dates_worked_out, "worked-out date updated", "worked-out dates updated");
      a(r.due_again_cleared, "DUE AGAIN label removed (renewed)", "DUE AGAIN labels removed (renewed)");
      return parts.length ? parts.join(", ") : "Nothing needed fixing";
    }
    async function loadTidy() {
      var r = await sb.from("tidy_runs").select("*").order("ran_at", { ascending: false }).limit(5);
      if (r.error) { $("tdBody").innerHTML = '<tr><td colspan="2">' + esc(friendlyError(r.error)) + "</td></tr>"; return; }
      setNow("srTidy", r.data.length ? "Last ran " + C.showDate(String(r.data[0].ran_at).slice(0, 10)) : "Not run yet");
      $("tdBody").innerHTML = r.data.length ? r.data.map(function (x) { return '<tr><td style="white-space:nowrap">' + esc(nowStampFrom(x.ran_at)) + "</td><td>" + esc(tidyText(x.result)) + "</td></tr>"; }).join("") :
        '<tr><td colspan="2" class="hint">Not run yet.</td></tr>';
    }
    $("tdNow").onclick = async function () {
      var t = await sb.rpc("run_auto_tidy");
      if (t.error) return fail(t.error);
      toast(tidyText(t.data)); loadTidy();
    };

    async function loadStaff() {
      var r = await sb.from("staff").select("*").order("email");
      if (r.error) { $("stBody").innerHTML = '<tr><td colspan="4">' + esc(friendlyError(r.error)) + "</td></tr>"; return; }
      setNow("srStaff", r.data.length + (r.data.length === 1 ? " person" : " people"));
      $("stBody").innerHTML = r.data.map(function (s) {
        var self = s.email === me.email;
        return '<tr data-e="' + esc(s.email) + '"><td>' + esc(s.email) + (self ? ' <span class="hint">(you)</span>' : "") + '</td><td><input type="text" data-f="name" value="' + esc(s.name || "") + '"></td>' +
          '<td><input type="checkbox" data-f="admin"' + (s.is_admin ? " checked" : "") + (self ? " disabled" : "") + '></td><td style="white-space:nowrap"><button class="btn small" data-f="invite">Resend invite</button> ' +
          (self ? "" : '<button class="btn small danger" data-f="remove">Remove</button>') + "</td></tr>";
      }).join("");
    }
    $("stBody").addEventListener("change", async function (e) {
      var tr = e.target.closest("[data-e]"); if (!tr) return;
      var email = tr.getAttribute("data-e"), f = e.target.getAttribute("data-f");
      var patch = f === "admin" ? { is_admin: e.target.checked } : { name: e.target.value.trim() || null };
      var r = await sb.from("staff").update(patch).eq("email", email);
      if (r.error) fail(r.error); else savedNow();
    });
    $("stBody").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-f]"); if (!b) return;
      var tr = b.closest("[data-e]"), email = tr.getAttribute("data-e");
      if (b.getAttribute("data-f") === "invite") { invite(email, tr.querySelector('[data-f="name"]').value, tr.querySelector('[data-f="admin"]').checked); return; }
      confirmBox("Remove " + email + "?", "They won't be able to see the trackers any more. Their past changes stay in the change history.", "Remove", async function () {
        var r = await sb.from("staff").delete().eq("email", email);
        if (r.error) return fail(r.error);
        loadStaff(); toast(email + " removed");
      });
    });
    async function invite(email, name, isAdmin) {
      $("stMsg").textContent = "Sending…";
      var res = null;
      try { res = await sb.functions.invoke("invite-staff", { body: { email: email, name: name, is_admin: isAdmin, redirectTo: location.origin + location.pathname } }); }
      catch (e) { res = { error: e }; }
      if (res && !res.error && res.data && res.data.ok) { $("stMsg").textContent = res.data.message; loadStaff(); return; }
      var msg = res && res.data && res.data.error;
      if (!msg && res && res.error && res.error.context && res.error.context.json) { try { msg = (await res.error.context.json()).error; } catch (x) { /* ignore */ } }
      // The invite function isn't set up: still add them to the list, and explain the invite step.
      var up = await sb.from("staff").upsert({ email: email, name: name || null, is_admin: isAdmin }, { onConflict: "email" });
      loadStaff();
      $("stMsg").innerHTML = up.error ? esc(friendlyError(up.error)) : esc(msg || "Added to the staff list.") +
        " To email them an invite, open Supabase → Authentication → Users → Add user → Send invitation.";
    }
    $("stAdd").onclick = function () {
      var email = $("stEmail").value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $("stMsg").textContent = "Type their email address first."; return; }
      invite(email, $("stName").value.trim(), $("stAdmin").checked);
      $("stEmail").value = ""; $("stName").value = ""; $("stAdmin").checked = false;
    };

    async function drawSections() {
      var counts = {};
      var r = await sb.from("records").select("section_id");
      if (!r.error) r.data.forEach(function (x) { counts[x.section_id] = (counts[x.section_id] || 0) + 1; });
      setNow("srSecs", sections.length + " trackers");
      $("scBody").innerHTML = sections.map(function (s, i) {
        return '<tr class="scrow"' + scStyle(s) + ' data-s="' + esc(s.id) + '"><td style="white-space:nowrap"><button class="btn small" data-f="up"' + (i ? "" : " disabled") + '>↑</button> <button class="btn small" data-f="down"' + (i < sections.length - 1 ? "" : " disabled") + ">↓</button></td>" +
          '<td>' + secTag(s) + "</td><td>" + (counts[s.id] || 0) + ' rows</td><td style="white-space:nowrap"><button class="btn small danger" data-f="del">Delete…</button></td></tr>';
      }).join("");
    }
    $("scBody").addEventListener("click", async function (e) {
      var b = e.target.closest("button[data-f]"); if (!b) return;
      var id = b.closest("[data-s]").getAttribute("data-s"), f = b.getAttribute("data-f");
      if (f === "del") { deleteSection(sectById(id)); return; }
      var i = sections.findIndex(function (s) { return s.id === id; }), j = f === "up" ? i - 1 : i + 1;
      if (j < 0 || j >= sections.length) return;
      var a = sections[i], c = sections[j];
      var r1 = await sb.from("sections").update({ position: j + 1 }).eq("id", a.id);
      var r2 = await sb.from("sections").update({ position: i + 1 }).eq("id", c.id);
      if (r1.error || r2.error) return fail(r1.error || r2.error);
      await loadSections(); setTabs(); drawSections(); savedNow();
    });
    $("scNew").onclick = function () { $("newSectBtn").click(); };

    async function loadBackups() {
      var r = await sb.from("backups").select("id,taken_at,kind,taken_by,row_count").order("taken_at", { ascending: false }).limit(40);
      if (r.error) { $("bkBody").innerHTML = '<tr><td colspan="5" class="hint">Backups aren\'t set up yet (run the upgrade in Supabase). "Download everything as Excel" still works.</td></tr>'; return; }
      setNow("srBk", r.data.length ? "Last one " + nowStampFrom(r.data[0].taken_at) : "None yet");
      $("bkMore").textContent = "Show all " + r.data.length; $("bkMore").classList.toggle("hidden", r.data.length <= 5);
      $("bkMore").onclick = function () { $("bkBody").querySelectorAll("tr").forEach(function (x) { x.classList.remove("hidden"); }); $("bkMore").classList.add("hidden"); };
      $("bkBody").innerHTML = r.data.length ? r.data.map(function (b, i) {
        return "<tr" + (i > 4 ? ' class="hidden"' : "") + "><td>" + esc(nowStampFrom(b.taken_at)) + "</td><td>" + (b.kind === "nightly" ? "Automatic" : "By " + esc(b.taken_by || "hand")) + "</td><td>" + (b.row_count || 0) +
          ' rows</td><td><button class="btn small" data-b="' + b.id + '">Download</button></td></tr>';
      }).join("") : '<tr><td colspan="5" class="hint">No backups yet. The first automatic one runs tonight.</td></tr>';
    }
    async function downloadBackup(id) {
      var r = await sb.from("backups").select("data,taken_at").eq("id", id).single();
      if (r.error) return fail(r.error);
      var blob = new Blob([JSON.stringify(r.data.data, null, 1)], { type: "application/json" });
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob);
      a.download = "Grovewell Trackers backup " + String(r.data.taken_at).slice(0, 16).replace("T", " ").replace(":", "-") + ".json";
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    $("bkBody").addEventListener("click", function (e) { var b = e.target.closest("[data-b]"); if (b) downloadBackup(b.getAttribute("data-b")); });
    $("bkNow").onclick = async function () {
      this.disabled = true;
      var r = await sb.rpc("backup_now");
      this.disabled = false;
      if (r.error) return fail(r.error);
      await loadBackups(); downloadBackup(r.data); toast("Backup taken");
    };
    $("bkXls").onclick = async function () {
      var all;
      try { all = await loadAll(); } catch (e) { return fail(e); }
      var wb = XLSX.utils.book_new();
      sections.forEach(function (s) {
        var cs = C.columnsOf(s), head = [];
        cs.forEach(function (c) { if (c.kind === "step") head.push(c.label, c.label + " date"); else head.push(c.label); });
        head.push("Ignored");
        var rl = all.rules.filter(function (r) { return r.section_id === s.id; });
        var aoa = [head].concat(all.records.filter(function (r) { return r.section_id === s.id; }).map(function (r) {
          var row = [];
          cs.forEach(function (c) {
            if (c.kind === "step") { var st = r.steps[c.id]; row.push(st ? (st.items ? C.todoText(st) : st.v === "na" ? "N/A" : st.v === "no" ? "No" : "Yes") : "", st && st.d ? C.showDate(st.d) : ""); }
            else row.push(c.kind === "date" ? C.showDate(r.fields[c.id]) : (r.fields[c.id] || ""));
          });
          row.push(C.isIgnored(r, rl) ? "Yes" : "");
          return row;
        }));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), s.name.slice(0, 31));
      });
      XLSX.writeFile(wb, "Grovewell Trackers " + C.todayISO() + ".xlsx");
    };
  }

  window.__app = { render: function () { render(); }, state: function () { return { cur: cur, records: records, rules: rules, prefs: prefs, F: F }; } };
  // ---- New version check: when a newer version has been published, load it (only when nothing is open/being typed).
  var BUILD = (document.querySelector('meta[name="gw-build"]') || {}).content || "";
  async function checkForUpdate() {
    try {
      var t = await (await fetch("index.html?check=" + Date.now(), { cache: "no-store" })).text();
      var m = t.match(/name="gw-build" content="([^"]+)"/);
      if (!m || !BUILD || m[1] === BUILD) return;
      var busy = document.querySelector(".modal-back, .pop") || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
      if (busy) { if (!$("updBar")) { var d = document.createElement("div"); d.id = "updBar"; d.style.cursor = "pointer"; d.textContent = "A new version of the trackers is ready - click here to load it."; d.onclick = function () { location.reload(); }; document.body.appendChild(d); } return; }
      location.reload();
    } catch (e) { /* offline - try later */ }
  }
  setInterval(checkForUpdate, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) checkForUpdate(); });

  // ---- "Sync to GWt" bookmark: 10ninety hands its data to this tab. Kept for this tab only until you've reviewed it.
  var SYNC_ORIGIN = /^https:\/\/[a-z0-9-]+\.10ninety\.co\.uk$/i;
  window.addEventListener("message", function (e) {
    if (SYNC_ORIGIN.test(e.origin) && e.data && e.data.type === "gw10-tenants") {
      var d0 = syncData(); if (!d0 || d0.at !== e.data.at) return;
      d0.found = Object.assign({}, d0.found, e.data.lettings); d0.asked = "";
      window.__sync10 = d0; try { localStorage.setItem("gw:sync10", JSON.stringify(d0)); } catch (x) { /* this tab keeps it */ }
      if (view === "sync10" && !document.querySelector(".modal-back")) {
        var picked = {}; document.querySelectorAll("[data-drop]").forEach(function (x) { if (x.value) picked[x.getAttribute("data-rid")] = x.value; });
        showSync10().then(function () { document.querySelectorAll("[data-drop]").forEach(function (x) { var v = picked[x.getAttribute("data-rid")]; if (v) x.value = v; }); });
      }
      return;
    }
    if (!SYNC_ORIGIN.test(e.origin) || !e.data || e.data.type !== "gw10-data") return;
    // Kept on this computer (any tab, survives Back and refresh) until every section has been reviewed or a newer sync arrives.
    window.__sync10 = e.data; window.__sync10src = { postMessage: function (m, o) { e.source.postMessage(m, o); } };
    try { localStorage.setItem("gw:sync10", JSON.stringify(e.data)); localStorage.removeItem("gw:sync10done"); } catch (x) { /* too big for storage - this tab keeps it */ }
    try { e.source.postMessage("gw10-got", e.origin); } catch (x) { /* tab closed */ }
    if (me && !$("app").classList.contains("hidden")) { setUrl("#sync10"); route("#sync10"); }
  });
  if (/sync10/.test(location.hash) && window.opener) { try { window.opener.postMessage("gw10-ready", "*"); } catch (e) { /* ignore */ } }
  boot().catch(function (e) { console.error(e); authView("login", friendlyError(e), true); });
})();
