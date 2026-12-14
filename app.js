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
  var F = { view: "active", prog: "all", batch: "", search: "", step: null };
  var byId = {};

  // ================================================================= messages
  var toastTimer = null;
  function toast(msg, isErr) {
    var t = $("toast");
    t.textContent = msg;
    t.className = isErr ? "err" : "";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = "hidden"; }, isErr ? 7000 : 3000);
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
    start(r.data.session);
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
  $("signOutBtn").addEventListener("click", async function () {
    if (channel) { sb.removeChannel(channel); channel = null; }
    await sb.auth.signOut();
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
    $("app").classList.remove("hidden");
    $("meBox").textContent = (me.name ? me.name + " · " : "") + me.email + (me.is_admin ? " (admin)" : "");
    document.querySelectorAll(".adminonly").forEach(function (el) { el.classList.toggle("hidden", !me.is_admin); });
    $("newSectBtn").classList.toggle("hidden", !me.is_admin);
    await loadSections();
    var last = null;
    try { last = localStorage.getItem("gw:" + me.email + ":lastSection"); } catch (e) { /* ignore */ }
    var first = sections.filter(function (s) { return s.id === last; })[0] || sections[0];
    if (first) openSection(first.id); else $("sectTitle").textContent = "No sections yet";
  }

  // ================================================================= sections
  async function loadSections() {
    var r = await sb.from("sections").select("*").order("position").order("created_at");
    if (r.error) { fail(r.error); return; }
    sections = r.data || [];
    renderSidebar();
  }
  function tileHTML(s, big) {
    if (s.icon) return '<span class="tile' + (big ? " big" : "") + '" style="border:0;background:none"><img src="assets/' + esc(s.icon) + '" alt=""></span>';
    return '<span class="tile' + (big ? " big" : "") + '" style="border-color:' + esc(s.color) + ';color:' + esc(s.color) + '">' + esc(s.short_code || s.name.slice(0, 3)) + "</span>";
  }
  function renderSidebar() {
    $("sectList").innerHTML = sections.map(function (s) {
      return '<button class="sect' + (cur && cur.id === s.id ? " on" : "") + '" data-sect="' + esc(s.id) + '">' + tileHTML(s) + "<span>" + esc(s.name) + "</span></button>";
    }).join("");
  }
  $("sectList").addEventListener("click", function (e) {
    var b = e.target.closest("[data-sect]");
    if (b) openSection(b.getAttribute("data-sect"));
  });

  function noun() {
    var n = cur.settings && cur.settings.noun;
    if (n) return n;
    return cur.import_preset === "rtr_10ninety" ? "tenants" : cur.import_preset === "ins_10ninety" ? "properties" : "rows";
  }

  async function openSection(id) {
    cur = sections.filter(function (s) { return s.id === id; })[0];
    if (!cur) return;
    try { localStorage.setItem("gw:" + me.email + ":lastSection", id); } catch (e) { /* ignore */ }
    renderSidebar();
    loadPrefs();
    F.batch = ""; F.search = ""; F.step = null; $("fSearch").value = "";
    $("sectTitle").textContent = cur.name;
    $("barLogo").innerHTML = cur.icon ? '<img class="logo" src="assets/' + esc(cur.icon) + '" alt="">' : tileHTML(cur, true);
    var fav = cur.icon ? "assets/" + cur.icon.replace(".png", "-128.png") : null;
    if (fav) $("favicon").href = fav;
    $("sectSub").textContent = "Loading…";
    $("grid").innerHTML = "";
    await loadSectionData();
    subscribe();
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
  async function loadSectionData() {
    try {
      var res = await Promise.all([
        fetchAll("records", "section_id", cur.id, { col: "created_at" }),
        fetchAll("ignore_rules", "section_id", cur.id, { col: "created_at" }),
        fetchAll("import_batches", "section_id", cur.id, { col: "created_at", desc: true })
      ]);
      records = res[0]; rules = res[1]; batches = res[2];
      byId = {};
      records.forEach(function (r) { byId[r.id] = r; });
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
          if (byId[n.id]) Object.assign(byId[n.id], n); else { records.push(n); byId[n.id] = n; }
        }
        renderSoon();
      }).subscribe();
  }

  // ================================================================= personal layout
  function prefKey() { return "gw:" + me.email + ":" + cur.id; }
  function loadPrefs() {
    var p = null;
    try { p = JSON.parse(localStorage.getItem(prefKey()) || "null"); } catch (e) { p = null; }
    prefs = Object.assign({ vis: {}, widths: {}, sort: null, newTop: !!(cur.settings && cur.settings.new_on_top),
                            group: !!cur.group_col, folded: {} }, p || {});
    $("fNewTop").checked = !!prefs.newTop;
    $("fGroup").checked = !!prefs.group;
  }
  function savePrefs() { try { localStorage.setItem(prefKey(), JSON.stringify(prefs)); } catch (e) { /* storage full or blocked */ } }

  function cols() { return C.columnsOf(cur); }
  function colById(id) { return cols().filter(function (c) { return c.id === id; })[0]; }
  function isShown(c) { return c.id in prefs.vis ? !!prefs.vis[c.id] : c.visible !== false; }
  function shownCols() { return cols().filter(isShown); }
  var DEFAULT_W = { key: 220, text: 160, longtext: 240, step: 132, date: 112 };
  function widthOf(c) { return prefs.widths[c.id] || (c.id === "property" ? 260 : c.id === "email" ? 210 : DEFAULT_W[c.kind] || 150); }

  // ================================================================= toolbar
  function renderToolbar() {
    var counts = {};
    records.forEach(function (r) { if (r.batch_id) counts[r.batch_id] = (counts[r.batch_id] || 0) + 1; });
    $("fBatch").innerHTML = '<option value="">All imports</option>' + batches.map(function (b) {
      var when = b.created_at ? nowStampFrom(b.created_at) : "";
      return '<option value="' + esc(b.id) + '">' + esc((b.label || when) + " - " + (counts[b.id] || 0) + " added") + "</option>";
    }).join("");
    $("fBatch").value = F.batch;
    var hasSteps = C.stepIds(cur).length > 0;
    $("fProg").parentElement.classList.toggle("hidden", !hasSteps);
    var gcol = cur.group_col && colById(cur.group_col);
    $("groupBox").classList.toggle("hidden", !gcol);
    $("groupLabel").textContent = cur.import_preset === "ins_10ninety" ? "Group by landlord" : gcol ? "Group by " + gcol.label : "";
    var conf = cur.confirmed_col && colById(cur.confirmed_col);
    var names = ["Nothing done", "Started", "About halfway", "Most steps done", conf ? conf.label : "Complete"];
    $("legend").innerHTML = hasSteps ? C.PROGRESS_COLORS.map(function (c, i) { return "<span><i style=\"background:" + c + '"></i>' + esc(names[i]) + "</span>"; }).join("") : "";
  }
  function nowStampFrom(iso) {
    var d = new Date(iso); if (isNaN(d)) return "";
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  $("fView").addEventListener("change", function () { F.view = this.value; render(); });
  $("fProg").addEventListener("change", function () { F.prog = this.value; render(); });
  $("fBatch").addEventListener("change", function () { F.batch = this.value; render(); });
  var searchTimer = null;
  $("fSearch").addEventListener("input", function () {
    var v = this.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { F.search = C.norm(v); render(); }, 150);
  });
  $("fNewTop").addEventListener("change", function () { prefs.newTop = this.checked; savePrefs(); render(); });
  $("fGroup").addEventListener("change", function () { prefs.group = this.checked; savePrefs(); render(); });
  $("foldAll").addEventListener("click", function () {
    prefs.folded = {};
    lastGroups.forEach(function (g) { prefs.folded[g.key] = true; });
    savePrefs(); render();
  });
  $("unfoldAll").addEventListener("click", function () { prefs.folded = {}; savePrefs(); render(); });

  // ================================================================= which rows, in what order
  function visibleRecords() {
    var words = F.search ? F.search.split(" ") : [];
    return records.filter(function (r) {
      var ign = C.isIgnored(r, rules);
      if (F.view === "active" && ign) return false;
      if (F.view === "ignored" && !ign) return false;
      if (F.batch && r.batch_id !== F.batch) return false;
      if (F.step && !C.stepMatches(cur, r, F.step.col, F.step.kind)) return false;
      if (F.prog !== "all") {
        var b = C.progressBand(cur, r);
        if (F.prog === "0" && b !== 0) return false;
        if (F.prog === "4" && b !== 4) return false;
        if (F.prog === "mid" && (b === 0 || b === 4)) return false;
      }
      if (words.length) {
        var hay = C.norm(Object.keys(r.fields || {}).map(function (k) { return r.fields[k]; }).join(" "));
        for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return false;
      }
      return true;
    });
  }
  var collator = new Intl.Collator("en-GB", { numeric: true, sensitivity: "base" });
  function sortValue(r, c) {
    if (c.kind === "step") {
      var s = r.steps && r.steps[c.id];
      return s ? (s.v === true ? "2" + (s.d || "") : "1") : "0";
    }
    return (r.fields && r.fields[c.id]) || "";
  }
  function sortRecords(list) {
    var c = prefs.sort && colById(prefs.sort.col);
    if (!c) c = cols().filter(function (x) { return x.kind === "key"; })[0] || cols()[0];
    var dir = prefs.sort && prefs.sort.desc ? -1 : 1;
    return list.slice().sort(function (a, b) {
      if (prefs.newTop && a.is_new !== b.is_new) return a.is_new ? -1 : 1;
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
  function landlordGroups(list) {
    var parent = {};
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
    function union(a, b) { a = find(a); b = find(b); if (a !== b) parent[b] = a; }
    var recKey = {};
    list.forEach(function (r) {
      var em = emailsOf(r.fields.email);
      var key;
      if (em.length) {
        em.forEach(function (e) { if (!(("e:" + e) in parent)) parent["e:" + e] = "e:" + e; });
        for (var i = 1; i < em.length; i++) union("e:" + em[0], "e:" + em[i]);
        key = "e:" + em[0];
      } else {
        key = "c:" + (companyKey(r.fields.company) || "?");
        if (!(key in parent)) parent[key] = key;
      }
      recKey[r.id] = key;
    });
    var groups = {};
    list.forEach(function (r) {
      var g = find(recKey[r.id]);
      (groups[g] = groups[g] || []).push(r);
    });
    return Object.keys(groups).map(function (g) {
      var rs = groups[g];
      var allEmails = [];
      rs.forEach(function (r) { emailsOf(r.fields.email).forEach(function (e) { allEmails.push(e); }); });
      var main = mostCommon(allEmails);
      var others = Object.keys(allEmails.reduce(function (o, e) { o[e] = 1; return o; }, {})).filter(function (e) { return e !== main; }).sort();
      var subs = {};
      rs.forEach(function (r) { var k = companyKey(r.fields.company) || "~"; (subs[k] = subs[k] || []).push(r); });
      var subList = Object.keys(subs).map(function (k) {
        var label = mostCommon(subs[k].map(function (r) { return (r.fields.company || "").trim(); })) || "(no company name)";
        return { key: g + "|" + k, label: label, rows: subs[k] };
      }).sort(function (a, b) { return collator.compare(a.label, b.label); });
      var title = main || (subList[0] ? subList[0].label : "(no landlord details)");
      return { key: g, label: title, extra: others.length ? "also " + others.join(", ") : "", noEmail: !main, subs: subList, rows: rs };
    }).sort(function (a, b) {
      if (a.noEmail !== b.noEmail) return a.noEmail ? 1 : -1;
      return collator.compare(a.label, b.label);
    });
  }
  function simpleGroups(list, colId) {
    var g = {};
    list.forEach(function (r) { var v = (r.fields[colId] || "").trim(); var k = C.norm(v) || "~"; (g[k] = g[k] || { label: v || "(blank)", rows: [] }).rows.push(r); });
    return Object.keys(g).map(function (k) { return { key: "g:" + k, label: g[k].label, extra: "", subs: [], rows: g[k].rows }; })
      .sort(function (a, b) { return collator.compare(a.label, b.label); });
  }

  // ================================================================= summary panel
  function renderSummary() {
    var box = $("summary");
    var on = cur && cur.settings && cur.settings.dashboard && C.stepIds(cur).length;
    $("sumBtn").classList.toggle("hidden", !on);
    var chip = $("stepChip");
    if (F.step) {
      var c = colById(F.step.col);
      chip.innerHTML = "Showing: " + esc(c ? c.label : "") + " - " + { done: "done", no: "No / issue", waiting: "waiting" }[F.step.kind] + ' <button class="btn small" id="chipX">Show all</button>';
      chip.classList.remove("hidden");
      $("chipX").onclick = function () { F.step = null; render(); };
    } else chip.classList.add("hidden");
    if (!on || !prefs.summary) { box.classList.add("hidden"); $("sumBtn").textContent = "Summary ▸"; return; }
    $("sumBtn").textContent = "Summary ▾";
    var active = records.filter(function (r) { return !C.isIgnored(r, rules); });
    var sum = C.stepSummary(cur, active);
    box.classList.remove("hidden");
    box.innerHTML = '<div class="sumgrid">' + sum.map(function (s, i) {
      function n(kind, val, label) {
        var sel = F.step && F.step.col === s.id && F.step.kind === kind;
        return '<button class="sn ' + kind + (sel ? " sel" : "") + '" data-scol="' + esc(s.id) + '" data-skind="' + kind + '"' + (val ? "" : " disabled") + "><b>" + val + "</b>" + label + "</button>";
      }
      return '<div class="sumcard"><div class="st">' + esc(s.label) + "</div>" +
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
  var renderTimer = null, lastGroups = [];
  function renderSoon() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 60); }

  function stepCell(r, c) {
    var s = (r.steps && r.steps[c.id]) || null;
    var v = s ? s.v : false;
    var allowNo = !!(cur.settings && cur.settings.allow_no);
    var cls = v === true ? " on" : v === "na" ? " na" : v === "no" ? " no" : "";
    var mark = v === true ? "✓" : v === "na" ? "N/A" : v === "no" ? "✗" : "";
    var date = s && s.d ? C.showDate(s.d) : "";
    var title = v === true ? "Done" + (date ? " on " + date : "") + ". Click for " + (allowNo ? "No / issue" : cur.allow_na ? "N/A" : "untick") :
      v === "no" ? "No / issue - tried, but not sorted yet. Click for " + (cur.allow_na ? "N/A" : "empty") :
      v === "na" ? "Not applicable. Click to clear" : "Click to tick (today's date is filled in)";
    return '<td data-col="' + esc(c.id) + '"><div class="step"><button class="box' + cls + '" data-act="step" title="' + esc(title) + '">' + mark + "</button>" +
      (v === "na" ? "" : '<button class="dt' + (date ? "" : " empty") + '" data-act="sdate" title="Set the date">' + (date || "date") + "</button>") + "</div></td>";
  }
  function textCell(r, c, first) {
    var raw = (r.fields && r.fields[c.id]) || "";
    var v = c.kind === "date" ? C.showDate(raw) : raw;
    var cls = "txt" + (c.kind === "key" ? " key" : "") + (c.kind === "longtext" ? " long" : "");
    var badge = "";
    if (first) {
      if (r.is_new) badge += '<span class="badge">NEW</span>';
      if (F.view !== "active" && C.isIgnored(r, rules)) badge += '<span class="badge ign">IGNORED</span>';
    }
    if (c.kind === "date") {
      var exp = dateWarn(c, raw);
      if (exp) v = '<span style="color:' + exp.color + ';font-weight:600" title="' + exp.title + '">' + esc(v) + "</span>";
      else v = esc(v);
    } else v = esc(v);
    return '<td class="' + cls + (first ? " sticky" : "") + '" style="' + (first ? "left:34px;" : "") + '" data-col="' + esc(c.id) + '" title="' + esc(raw) + '">' + badge + v + "</td>";
  }
  // Policy expiry in the past -> red; within 30 days -> amber
  function dateWarn(c, iso) {
    if (c.id !== "expiry" || !/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return null;
    var days = (new Date(iso + "T00:00:00") - new Date(C.todayISO() + "T00:00:00")) / 86400000;
    if (days < 0) return { color: "#b42318", title: "Expired" };
    if (days <= 30) return { color: "#b54708", title: "Expires within 30 days" };
    return null;
  }

  function rowHTML(r, shown) {
    var band = C.progressBand(cur, r);
    var bg = band >= 0 ? C.PROGRESS_COLORS[band] : "#fff";
    var firstText = shown.filter(function (c) { return c.kind !== "step"; })[0];
    return '<tr data-id="' + esc(r.id) + '" style="background:' + bg + '"><td class="menu sticky" style="left:0"><button class="rowmenu" data-act="menu" title="More options">⋯</button></td>' +
      shown.map(function (c) { return c.kind === "step" ? stepCell(r, c) : textCell(r, c, c === firstText); }).join("") + "</tr>";
  }

  function render() {
    if (!cur) return;
    var shown = shownCols();
    var list = sortRecords(visibleRecords());
    var total = records.length, ignoredN = records.filter(function (r) { return C.isIgnored(r, rules); }).length;
    $("sectSub").textContent = cur.show_counts ? total + " " + noun() + " · " + (total - ignoredN) + " active · " + ignoredN + " ignored" : "";
    $("shown").textContent = "Showing " + list.length + " of " + total + " " + noun();
    renderSummary();
    var sortCol = prefs.sort && prefs.sort.col;
    var firstShownText = shown.filter(function (c) { return c.kind !== "step"; })[0];
    var head = "<colgroup><col style=\"width:34px\">" + shown.map(function (c) { return '<col data-col="' + esc(c.id) + '" style="width:' + widthOf(c) + 'px">'; }).join("") + "</colgroup>" +
      '<thead><tr><th class="menu sticky" style="left:0"></th>' + shown.map(function (c) {
        var first = c === firstShownText;
        return '<th data-col="' + esc(c.id) + '" class="' + (sortCol === c.id ? "sorted" + (prefs.sort.desc ? " desc" : "") : "") + (first ? " sticky" : "") + '" style="' + (first ? "left:34px" : "") + '">' +
          '<span class="lab" data-act="sort" title="Click to sort">' + esc(c.label) + '</span><span class="rz" data-act="resize" title="Drag to resize"></span></th>';
      }).join("") + "</tr></thead>";
    var body = "";
    var span = shown.length + 1;
    lastGroups = [];
    if (!list.length) {
      body = '<tr><td colspan="' + span + '" class="empty-state">' + (records.length ? "Nothing matches these filters." :
        "No " + noun() + " yet. Use Import" + (me.is_admin ? " (or bring across your desktop tracker's data there)" : "") + ", or + Add row.") + "</td></tr>";
    } else if (prefs.group && cur.group_col && colById(cur.group_col)) {
      var groups = cur.import_preset === "ins_10ninety" ? landlordGroups(list) : simpleGroups(list, cur.group_col);
      groups.forEach(function (g) {
        lastGroups.push(g);
        var folded = !!prefs.folded[g.key];
        var oneSub = g.subs.length <= 1;
        var title = esc(g.label) + (oneSub && g.subs[0] && !g.noEmail && g.subs[0].label !== g.label ? "  ·  " + esc(g.subs[0].label) : "");
        body += '<tr class="grp" data-grp="' + esc(g.key) + '"><td colspan="' + span + '"><span class="caret">' + (folded ? "▸" : "▾") + "</span>" + title +
          '<span class="cnt">' + g.rows.length + " " + (g.rows.length === 1 ? noun().replace(/ies$/, "y").replace(/s$/, "") : noun()) +
          (g.extra ? " · " + esc(g.extra) : "") + "</span></td></tr>";
        if (folded) return;
        if (oneSub) { sortRecords(g.rows).forEach(function (r) { body += rowHTML(r, shown); }); return; }
        g.subs.forEach(function (s) {
          lastGroups.push(s);
          var sf = !!prefs.folded[s.key];
          body += '<tr class="grp sub" data-grp="' + esc(s.key) + '"><td colspan="' + span + '"><span class="caret">' + (sf ? "▸" : "▾") + "</span>" + esc(s.label) +
            '<span class="cnt">' + s.rows.length + "</span></td></tr>";
          if (!sf) sortRecords(s.rows).forEach(function (r) { body += rowHTML(r, shown); });
        });
      });
    } else {
      list.forEach(function (r) { body += rowHTML(r, shown); });
    }
    var wrap = $("gridwrap"), top = wrap.scrollTop, left = wrap.scrollLeft;
    $("grid").innerHTML = head + "<tbody>" + body + "</tbody>";
    $("grid").style.width = shown.reduce(function (s, c) { return s + widthOf(c); }, 34) + "px";
    wrap.scrollTop = top; wrap.scrollLeft = left;
  }

  // ---------- clicks in the grid
  $("grid").addEventListener("click", function (e) {
    var grp = e.target.closest("tr.grp");
    if (grp) {
      var k = grp.getAttribute("data-grp");
      prefs.folded[k] = !prefs.folded[k]; if (!prefs.folded[k]) delete prefs.folded[k];
      savePrefs(); render(); return;
    }
    var actEl = e.target.closest("[data-act]");
    var act = actEl && actEl.getAttribute("data-act");
    if (act === "sort") {
      var cid = actEl.closest("th").getAttribute("data-col");
      prefs.sort = prefs.sort && prefs.sort.col === cid ? { col: cid, desc: !prefs.sort.desc } : { col: cid, desc: false };
      savePrefs(); render(); return;
    }
    if (act === "resize") return;
    var tr = e.target.closest("tr[data-id]");
    if (!tr) return;
    var rec = byId[tr.getAttribute("data-id")];
    var td = e.target.closest("td[data-col]");
    var col = td && colById(td.getAttribute("data-col"));
    if (act === "menu") { rowMenu(rec, actEl); return; }
    if (act === "step") { toggleStep(rec, col); return; }
    if (act === "sdate") { datePop(actEl, rec, col, true); return; }
    if (td && col && td.classList.contains("txt")) {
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
      savePrefs();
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
  async function saveField(rec, col, value) {
    var fields = Object.assign({}, rec.fields);
    if (value) fields[col.id] = value; else delete fields[col.id];
    var mk = col.kind === "key" ? C.makeKey(cur, fields) : null;
    if (mk && mk !== rec.match_key && records.some(function (r) { return r !== rec && r.match_key === mk; })) {
      toast("Another row already has exactly those details, so this would make a duplicate. Not saved.", true);
      return;
    }
    var before = rec.fields;
    rec.fields = fields; if (mk) rec.match_key = mk;
    render();
    $("saved").textContent = "Saving…";
    var r = await sb.rpc("set_record_field", { p_id: rec.id, p_key: col.id, p_value: value || "", p_match_key: mk });
    if (r.error) { rec.fields = before; render(); fail(r.error); return; }
    if (r.data && r.data.id) Object.assign(rec, r.data);
    savedNow();
  }
  async function saveStep(rec, col, state) {
    var before = rec.steps;
    var steps = Object.assign({}, rec.steps);
    if (state) steps[col.id] = state; else delete steps[col.id];
    rec.steps = steps;
    render();
    $("saved").textContent = "Saving…";
    var r = await sb.rpc("set_record_step", { p_id: rec.id, p_key: col.id, p_state: state || null });
    if (r.error) { rec.steps = before; render(); fail(r.error); return; }
    if (r.data && r.data.id) Object.assign(rec, r.data);
    savedNow();
  }
  async function updateRecord(rec, patch) {
    var r = await sb.from("records").update(patch).eq("id", rec.id).select().single();
    if (r.error) { fail(r.error); return false; }
    Object.assign(rec, r.data);
    savedNow(); render();
    return true;
  }
  function toggleStep(rec, col) {
    saveStep(rec, col, C.nextStepState(rec.steps && rec.steps[col.id], !!cur.allow_na, !!(cur.settings && cur.settings.allow_no)));
  }

  // ================================================================= pop-ups
  var popEl = null;
  function closePop() { if (popEl) { popEl.remove(); popEl = null; } }
  function openPop(anchor, html) {
    closePop();
    popEl = document.createElement("div");
    popEl.className = "pop";
    popEl.innerHTML = html;
    document.body.appendChild(popEl);
    var r = anchor.getBoundingClientRect(), pw = popEl.offsetWidth, ph = popEl.offsetHeight;
    var left = Math.min(r.left, window.innerWidth - pw - 10), top = r.bottom + 4;
    if (top + ph > window.innerHeight - 10) top = Math.max(10, r.top - ph - 4);
    popEl.style.left = Math.max(10, left) + "px";
    popEl.style.top = top + "px";
    return popEl;
  }
  document.addEventListener("mousedown", function (e) {
    if (popEl && !popEl.contains(e.target) && !e.target.closest("[data-act]") && !e.target.closest("td.txt")) closePop();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (popEl) { closePop(); return; }
    var m = document.querySelector(".modal-back:last-of-type");
    if (m) m.remove();
  });

  function textPop(td, rec, col) {
    var long = col.kind === "longtext";
    var v = rec.fields[col.id] || "";
    var p = openPop(td, (long ? '<textarea id="popVal">' + esc(v) + "</textarea>" : '<input type="text" id="popVal" value="' + esc(v) + '">') +
      '<div class="row"><button class="btn primary small" id="popSave">Save</button><button class="btn small" id="popCopy">Copy</button>' +
      '<span class="hint">' + (long ? "Ctrl+Enter to save" : "Enter to save") + " · Esc to cancel</span></div>");
    var inp = p.querySelector("#popVal");
    inp.focus(); if (!long) inp.select();
    function go() { var nv = inp.value.trim(); closePop(); if (nv !== v) saveField(rec, col, nv); }
    p.querySelector("#popSave").onclick = go;
    p.querySelector("#popCopy").onclick = function () { copyText(v); };
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter" && (!long || e.ctrlKey)) { e.preventDefault(); go(); } });
  }
  function copyText(v) {
    if (navigator.clipboard) navigator.clipboard.writeText(v).then(function () { toast("Copied"); }, function () { toast("Couldn't copy", true); });
  }

  function datePop(anchor, rec, col, isStep) {
    var cur0 = isStep ? ((rec.steps[col.id] || {}).d || "") : (rec.fields[col.id] || "");
    var p = openPop(anchor,
      '<div style="display:flex;gap:6px;align-items:center"><input type="text" id="popDate" placeholder="DD/MM/YYYY" value="' + esc(C.showDate(cur0)) + '" style="width:130px">' +
      '<input type="date" id="popCal" value="' + esc(/^\d{4}-\d{2}-\d{2}$/.test(cur0) ? cur0 : "") + '"></div>' +
      '<div class="row"><button class="btn primary small" id="pSave">Save</button><button class="btn small" id="pToday">Today</button><button class="btn small" id="pClear">Clear date</button>' +
      (cur.allow_na || !isStep ? '<button class="btn small" id="pNA">N/A</button>' : "") +
      (isStep && cur.settings && cur.settings.allow_no ? '<button class="btn small" id="pNo">No / issue</button>' : "") + "</div>" +
      '<div class="hint" style="margin-top:6px">' + (isStep ? "Entering a date ticks the step too." : "3/12/26 works too.") + "</div>");
    var t = p.querySelector("#popDate"), cal = p.querySelector("#popCal");
    t.focus(); t.select();
    cal.addEventListener("change", function () { if (cal.value) t.value = C.showDate(cal.value); });
    function commit(iso, na) {
      closePop();
      if (isStep) {
        if (na) return saveStep(rec, col, { v: "na" });
        var s = rec.steps[col.id];
        if (iso) return saveStep(rec, col, { v: true, d: iso });
        if (s && s.v === true) return saveStep(rec, col, { v: true });
        return;
      }
      saveField(rec, col, na ? "N/A" : iso || "");
    }
    function save() {
      var txt = t.value.trim();
      if (!txt) return commit("");
      if (/^n\/?a$/i.test(txt) && (cur.allow_na || !isStep)) return commit("", true);
      var iso = C.parseDate(txt);
      if (!iso) { t.style.borderColor = "#c23a3a"; p.querySelector(".hint").textContent = "That isn't a date. Use DD/MM/YYYY, e.g. 14/12/2026."; return; }
      commit(iso);
    }
    p.querySelector("#pSave").onclick = save;
    p.querySelector("#pToday").onclick = function () { commit(C.todayISO()); };
    p.querySelector("#pClear").onclick = function () { commit(""); };
    var na = p.querySelector("#pNA"); if (na) na.onclick = function () { commit("", true); };
    var no = p.querySelector("#pNo"); if (no) no.onclick = function () { closePop(); var s = rec.steps[col.id]; saveStep(rec, col, { v: "no", d: s && s.d }); };
    t.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); save(); } });
  }

  function rowMenu(rec, anchor) {
    var ign = rec.ignored, byRules = C.matchingRules(rec, rules);
    var keyCols = cols().filter(function (c) { return c.kind === "key"; });
    var items = [];
    items.push(ign ? ["unignore", "Stop ignoring this row"] : ["ignore", "Ignore just this row"]);
    if (me.is_admin) {
      cols().filter(function (c) { return c.kind === "key" || c.kind === "text"; }).slice(0, 4).forEach(function (c) {
        var v = rec.fields[c.id];
        if (v) items.push(["rule:" + c.id, "Ignore all where " + c.label + " is '" + (v.length > 40 ? v.slice(0, 40) + "…" : v) + "'"]);
      });
    }
    byRules.forEach(function (r) { items.push(["info", "Hidden by rule: " + (r.label || r.field + " " + r.mode + " '" + r.value + "'")]); });
    items.push(["-"]);
    if (rec.meta && rec.meta.tenninety) items.push(["ten90", "10ninety details"]);
    items.push(["history", "Change history"]);
    items.push(["copy", "Copy " + keyCols.map(function (c) { return c.label.toLowerCase(); }).join(" + ")]);
    items.push(["-"]);
    items.push(["delete", "Delete this row…"]);
    var p = openPop(anchor, '<div class="menu-list">' + items.map(function (it) {
      if (it[0] === "-") return "<hr>";
      if (it[0] === "info") return '<div class="hint" style="padding:6px 10px">' + esc(it[1]) + "</div>";
      return '<button data-m="' + esc(it[0]) + '"' + (it[0] === "delete" ? ' style="color:#c23a3a"' : "") + ">" + esc(it[1]) + "</button>";
    }).join("") + "</div>");
    p.addEventListener("click", function (e) {
      var b = e.target.closest("[data-m]"); if (!b) return;
      var m = b.getAttribute("data-m");
      closePop();
      if (m === "ignore") updateRecord(rec, { ignored: true });
      else if (m === "unignore") updateRecord(rec, { ignored: false });
      else if (m.indexOf("rule:") === 0) { var c = colById(m.slice(5)); addRule(c.id, "equals", rec.fields[c.id]); }
      else if (m === "history") showHistory(rec);
      else if (m === "ten90") showTen90(rec);
      else if (m === "copy") copyText(keyCols.map(function (c) { return rec.fields[c.id] || ""; }).join(", "));
      else if (m === "delete") confirmBox("Delete this row?", "This removes " + esc(keyCols.map(function (c) { return rec.fields[c.id] || ""; }).join(", ")) +
        " and its ticks for everyone. It can't be undone (the change history keeps a record).", "Delete", async function () {
          var r = await sb.from("records").delete().eq("id", rec.id);
          if (r.error) return fail(r.error);
          records = records.filter(function (x) { return x !== rec; }); delete byId[rec.id];
          render(); savedNow();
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
    return back;
  }
  function confirmBox(title, html, okLabel, onOk) {
    var m = modal(title, "<p>" + html + "</p>", '<button class="btn" data-c="no">Cancel</button><button class="btn primary" data-c="ok">' + esc(okLabel) + "</button>");
    m.q('[data-c="no"]').onclick = function () { m.remove(); };
    m.q('[data-c="ok"]').onclick = function () { m.remove(); onOk(); };
  }

  // ---------- your columns (show / hide, widths)
  $("viewColsBtn").addEventListener("click", function () {
    var m = modal("Columns - your view", '<p class="note">Choose which columns you see. This only changes your own screen. Drag a column\'s right edge in the grid to make it wider or narrower (double-click the edge to reset).</p>' +
      '<div class="collist">' + cols().map(function (c) {
        return '<label class="chk" style="padding:6px;border:1px solid #eef1f5;border-radius:8px"><input type="checkbox" data-v="' + esc(c.id) + '"' + (isShown(c) ? " checked" : "") + "> " +
          esc(c.label) + ' <span class="hint" style="margin-left:auto">' + kindName(c.kind) + "</span></label>";
      }).join("") + "</div>",
      '<button class="btn" id="cvAll">Show all</button><button class="btn" id="cvReset">Reset to standard</button><button class="btn" id="cvW">Reset widths</button><button class="btn primary" id="cvDone">Done</button>');
    m.addEventListener("change", function (e) {
      var cb = e.target.closest("[data-v]"); if (!cb) return;
      prefs.vis[cb.getAttribute("data-v")] = cb.checked; savePrefs(); render();
    });
    m.q("#cvAll").onclick = function () { cols().forEach(function (c) { prefs.vis[c.id] = true; }); savePrefs(); render(); m.querySelectorAll("[data-v]").forEach(function (x) { x.checked = true; }); };
    m.q("#cvReset").onclick = function () { prefs.vis = {}; savePrefs(); render(); m.querySelectorAll("[data-v]").forEach(function (x) { x.checked = isShown(colById(x.getAttribute("data-v"))); }); };
    m.q("#cvW").onclick = function () { prefs.widths = {}; savePrefs(); render(); toast("Column widths reset"); };
    m.q("#cvDone").onclick = function () { m.remove(); };
  });
  function kindName(k) { return { key: "Identifies the row", text: "Text", longtext: "Long text", step: "Checkbox + date", date: "Date" }[k] || k; }

  // ---------- manage columns + section settings (admins)
  $("manageColsBtn").addEventListener("click", function () { manageColumns(); });
  function manageColumns() {
    var work = JSON.parse(JSON.stringify(cols()));
    var stepOpts = function () {
      return '<option value="">(none)</option>' + work.filter(function (c) { return c.kind === "step"; }).map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (cur.confirmed_col === c.id ? " selected" : "") + ">" + esc(c.label) + "</option>";
      }).join("");
    };
    var groupOpts = function () {
      return '<option value="">(no grouping)</option>' + work.filter(function (c) { return c.kind === "text" || c.kind === "key"; }).map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (cur.group_col === c.id ? " selected" : "") + ">" + esc(c.label) + "</option>";
      }).join("");
    };
    var m = modal("Manage columns and section", '<p class="note">These changes apply to everyone. Deleting a column hides it and its information from the tracker; the information itself is kept in the database.</p>' +
      '<div class="collist" id="mcList"></div>' +
      '<h4>Add a column</h4><div style="display:flex;gap:8px;flex-wrap:wrap"><input type="text" id="mcNew" placeholder="Column name" style="flex:1 1 200px">' +
      '<select id="mcKind"><option value="text">Text</option><option value="longtext">Long text (notes)</option><option value="step">Checkbox + date</option><option value="date">Date</option></select>' +
      '<button class="btn" id="mcAdd">Add</button></div>' +
      '<h4>Section settings</h4><div class="formgrid">' +
      '<label>Name<input type="text" id="msName" value="' + esc(cur.name) + '"></label>' +
      '<label>Tile letters (if there\'s no logo)<input type="text" id="msShort" maxlength="4" value="' + esc(cur.short_code) + '"></label>' +
      '<label>Colour<input type="color" id="msColor" value="' + esc(cur.color) + '" style="height:34px;width:100%"></label>' +
      '<label>Row turns green when this is ticked<select id="msConf">' + stepOpts() + "</select></label>" +
      '<label>Group rows by<select id="msGroup">' + groupOpts() + "</select></label>" +
      '<label>Words for the rows (e.g. tenants)<input type="text" id="msNoun" value="' + esc(noun()) + '"></label>' +
      '<label class="chk"><input type="checkbox" id="msNA"' + (cur.allow_na ? " checked" : "") + "> Steps can be marked N/A</label>" +
      '<label class="chk"><input type="checkbox" id="msCounts"' + (cur.show_counts ? " checked" : "") + "> Show counts under the title</label>" +
      '<label class="chk"><input type="checkbox" id="msNo"' + (cur.settings && cur.settings.allow_no ? " checked" : "") + "> Steps can be marked No / issue</label>" +
      '<label class="chk"><input type="checkbox" id="msDash"' + (cur.settings && cur.settings.dashboard ? " checked" : "") + "> Summary panel (counts per step)</label></div>" +
      '<h4 style="color:#c23a3a">Delete this section</h4><p class="note">Removes the section and everything in it for everyone.</p><button class="btn danger" id="msDel">Delete section…</button>',
      '<button class="btn" id="mcCancel">Cancel</button><button class="btn primary" id="mcSave">Save changes</button>', true);
    function drawList() {
      m.q("#mcList").innerHTML = work.map(function (c, i) {
        var locked = c.kind === "key";
        return '<div class="colrow" data-i="' + i + '"><label class="chk" title="Shown to everyone unless they hide it"><input type="checkbox" data-f="vis"' + (c.visible !== false ? " checked" : "") + "></label>" +
          '<input type="text" data-f="label" value="' + esc(c.label) + '">' +
          '<span class="kind">' + kindName(c.kind) + "</span>" +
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
    });
    m.q("#mcList").addEventListener("change", function (e) {
      var row = e.target.closest("[data-i]"); if (!row) return;
      if (e.target.getAttribute("data-f") === "vis") work[+row.getAttribute("data-i")].visible = e.target.checked;
    });
    m.q("#mcList").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-f]"); if (!b) return;
      var i = +b.closest("[data-i]").getAttribute("data-i"), f = b.getAttribute("data-f");
      if (f === "up" && i > 0) { var t = work[i - 1]; work[i - 1] = work[i]; work[i] = t; }
      if (f === "down" && i < work.length - 1) { var t2 = work[i + 1]; work[i + 1] = work[i]; work[i] = t2; }
      if (f === "del") work.splice(i, 1);
      drawList();
      m.q("#msConf").innerHTML = stepOpts(); m.q("#msGroup").innerHTML = groupOpts();
    });
    m.q("#mcAdd").onclick = function () {
      var label = m.q("#mcNew").value.trim();
      if (!label) return;
      work.push({ id: C.slugId(label, work.map(function (c) { return c.id; }).concat(cols().map(function (c) { return c.id; }))), label: label, kind: m.q("#mcKind").value, visible: true });
      m.q("#mcNew").value = "";
      drawList();
      m.q("#msConf").innerHTML = stepOpts(); m.q("#msGroup").innerHTML = groupOpts();
    };
    m.q("#mcCancel").onclick = function () { m.remove(); };
    m.q("#mcSave").onclick = async function () {
      var settings = Object.assign({}, cur.settings || {}, { noun: m.q("#msNoun").value.trim() || undefined,
        allow_no: m.q("#msNo").checked, dashboard: m.q("#msDash").checked });
      var patch = {
        columns: work.map(function (c) { c.label = (c.label || "").trim() || c.id; return c; }),
        name: m.q("#msName").value.trim() || cur.name, short_code: m.q("#msShort").value.trim(),
        color: m.q("#msColor").value, confirmed_col: m.q("#msConf").value || null, group_col: m.q("#msGroup").value || null,
        allow_na: m.q("#msNA").checked, show_counts: m.q("#msCounts").checked, settings: settings
      };
      var r = await sb.from("sections").update(patch).eq("id", cur.id).select().single();
      if (r.error) return fail(r.error);
      Object.assign(cur, r.data);
      m.remove(); renderSidebar(); renderToolbar(); render(); $("sectTitle").textContent = cur.name; savedNow();
    };
    m.q("#msDel").onclick = function () {
      var d = modal("Delete " + cur.name + "?", '<p>This permanently deletes the section and all ' + records.length + " " + esc(noun()) +
        " in it, for everyone. Export to Excel first if you might want them.</p><p>Type the section's name to confirm:</p><input type=\"text\" id=\"delName\" style=\"width:100%\">",
        '<button class="btn" id="dNo">Cancel</button><button class="btn primary" id="dYes" style="background:#c23a3a;border-color:#c23a3a">Delete for good</button>');
      d.q("#dNo").onclick = function () { d.remove(); };
      d.q("#dYes").onclick = async function () {
        if (d.q("#delName").value.trim() !== cur.name) { d.q("#delName").style.borderColor = "#c23a3a"; return; }
        var r = await sb.from("sections").delete().eq("id", cur.id);
        if (r.error) return fail(r.error);
        d.remove(); m.remove();
        cur = null; await loadSections();
        if (sections[0]) openSection(sections[0].id); else { $("sectTitle").textContent = "No sections yet"; $("grid").innerHTML = ""; }
      };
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
      '<div class="formgrid" style="margin-top:12px"><label class="chk"><input type="checkbox" id="nsNA"> Steps can be marked N/A</label></div>',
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
                  key_cols: ["name"], confirmed_col: steps.length ? steps[steps.length - 1].id : null, allow_na: m.q("#nsNA").checked,
                  import_preset: "generic", show_counts: false, columns: columns, settings: { noun: m.q("#nsNoun").value.trim() || undefined } };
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
    var m = modal("Add " + noun().replace(/ies$/, "y").replace(/s$/, ""), '<div class="formgrid">' + editable.map(function (c) {
      return "<label>" + esc(c.label) + (c.kind === "key" ? " *" : "") + (c.kind === "longtext" ? '<textarea data-c="' + esc(c.id) + '"></textarea>' :
        '<input type="text" data-c="' + esc(c.id) + '"' + (c.kind === "date" ? ' placeholder="DD/MM/YYYY"' : "") + ">") + "</label>";
    }).join("") + "</div>", '<button class="btn" id="arNo">Cancel</button><button class="btn primary" id="arYes">Add</button>', true);
    m.q("#arNo").onclick = function () { m.remove(); };
    m.q("#arYes").onclick = async function () {
      var fields = {}, bad = false;
      m.querySelectorAll("[data-c]").forEach(function (el) {
        var c = colById(el.getAttribute("data-c")), v = el.value.trim();
        el.style.borderColor = "";
        if (c.kind === "date" && v) { var iso = C.parseDate(v); if (!iso && !/^n\/?a$/i.test(v)) { el.style.borderColor = "#c23a3a"; bad = true; } v = iso || "N/A"; }
        if (c.kind === "key" && !v) { el.style.borderColor = "#c23a3a"; bad = true; }
        if (v) fields[c.id] = v;
      });
      if (bad) return;
      var mk = C.makeKey(cur, fields);
      if (records.some(function (r) { return r.match_key === mk; })) { toast("There's already a row with those details.", true); return; }
      var r = await sb.from("records").insert({ section_id: cur.id, match_key: mk, fields: fields }).select().single();
      if (r.error) return fail(r.error);
      records.push(r.data); byId[r.data.id] = r.data;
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
      '</select><select id="rlMode"><option value="contains">contains</option><option value="equals">is exactly</option></select><input type="text" id="rlVal" style="flex:1 1 180px"><button class="btn primary" id="rlAdd">Add rule</button></div>',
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
    m.q("#rlAdd").onclick = async function () {
      var v = m.q("#rlVal").value.trim(); if (!v) return;
      await addRule(m.q("#rlField").value, m.q("#rlMode").value, v);
      m.q("#rlVal").value = ""; draw();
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
    function val(v) {
      if (v == null) return "blank";
      if (typeof v === "object") return v.v === "na" ? "N/A" : v.v === "no" ? "No / issue" : v.v === true ? "ticked" + (v.d ? " " + C.showDate(v.d) : "") : "not done";
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return C.showDate(v);
      return "'" + v + "'";
    }
    m.q(".body").innerHTML = r.data.length ? '<table class="plain"><thead><tr><th>When</th><th>Who</th><th>What changed</th></tr></thead><tbody>' + r.data.map(function (h) {
      var what = h.action === "added" ? "Added" : h.action === "deleted" ? "Deleted" : Object.keys(h.changes || {}).map(function (k) {
        var c = colById(k), ch = h.changes[k];
        if (k === "ignored") return ch.to ? "Ignored" : "Stopped ignoring";
        return esc(c ? c.label : k) + ": " + esc(val(ch.from)) + " → " + esc(val(ch.to));
      }).join("<br>");
      return "<tr><td>" + esc(nowStampFrom(h.changed_at)) + "</td><td>" + esc(h.changed_by || "") + "</td><td>" + what + "</td></tr>";
    }).join("") + "</tbody></table>" : '<p class="hint">No changes recorded yet.</p>';
  }
  function showTen90(rec) {
    var t = rec.meta.tenninety || {};
    var rows = [["10ninety ID", t.id], ["Reference", t.reference], ["Address in 10ninety", t.source_address], ["Landlord", t.landlord], ["Landlord email", t.landlord_email],
      ["Landlord tel", t.landlord_tel], ["Tenant", t.tenant], ["Tenant tel", t.tenant_tel], ["Tenant email", t.tenant_email], ["Service", t.service],
      ["Responsibility", t.responsibility], ["Keys", t.keys], ["Note", t.note], ["Expiry on last import", C.showDate(t.last_import_expiry)],
      ["First imported", C.showDate(t.first_import_date)], ["Last imported", C.showDate(t.last_import_date)]];
    var hist = (t.expiry_history || []).map(function (h) { return C.showDate(h.previous) + " → " + C.showDate(h["new"]) + " (" + C.showDate(h.imported_on) + ")"; });
    var m = modal("10ninety details", '<table class="plain"><tbody>' + rows.filter(function (x) { return x[1]; }).map(function (x) {
      return "<tr><th style=\"width:200px\">" + esc(x[0]) + "</th><td>" + esc(x[1]) + "</td></tr>";
    }).join("") + (hist.length ? "<tr><th>Expiry changes</th><td>" + hist.map(esc).join("<br>") + "</td></tr>" : "") + "</tbody></table>",
      '<button class="btn" id="tDone">Close</button>');
    m.q("#tDone").onclick = function () { m.remove(); };
  }

  // ================================================================= import
  $("importBtn").addEventListener("click", function () {
    var preset = cur.import_preset;
    var what = preset === "rtr_10ninety" ? "the 10ninety tenant export (or any Excel/CSV with Tenant and Property columns)" :
      preset === "ins_10ninety" ? "the 10ninety Property Insurance Alerts export" :
      "an Excel or CSV file whose headings match this section's column names (" + cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return c.label; }).join(", ") + " at least)";
    var m = modal("Import into " + cur.name, '<p>Choose ' + esc(what) + '. You\'ll see exactly what it will do before anything changes. Existing ticks, dates and notes are never changed by an import.</p>' +
      '<input type="file" id="impFile" accept=".xls,.xlsx,.xlsm,.csv,.htm,.html"><div id="impOut"></div>' +
      (me.is_admin && preset !== "generic" ? '<h4>Bring across from the desktop tracker</h4><p class="note">One-off: choose ' +
        (preset === "rtr_10ninety" ? "<b>rtr_data.json</b> from the RTR Tracker folder" : "<b>insurance_tracker_data.json</b> from the Insurance Tracker folder") +
        '. Everything comes across: ticks, dates, N/A, notes, columns, ignore rules and import history.</p><input type="file" id="impJson" accept=".json"><div id="jsonOut"></div>' : ""),
      '<button class="btn" id="impClose">Close</button>', true);
    m.q("#impClose").onclick = function () { m.remove(); };
    m.q("#impFile").addEventListener("change", function () { if (this.files[0]) previewImport(m, this.files[0]); });
    var j = m.q("#impJson"); if (j) j.addEventListener("change", function () { if (this.files[0]) importOldJson(m, this.files[0]); });
  });

  function readRows(file) {
    return file.arrayBuffer().then(function (buf) {
      var wb;
      var head = new TextDecoder("utf-8").decode(buf.slice(0, 2048)).toLowerCase();
      if (head.indexOf("<table") >= 0 || head.indexOf("<html") >= 0) {
        wb = XLSX.read(new TextDecoder("utf-8").decode(buf), { type: "string", cellDates: true, raw: true });  // 10ninety .xls = HTML table
      } else {
        wb = XLSX.read(buf, { type: "array", cellDates: true });
      }
      var ws = wb.Sheets[wb.SheetNames[0]];
      return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
    });
  }

  async function previewImport(m, file) {
    var out = m.q("#impOut");
    out.innerHTML = '<p class="hint">Reading ' + esc(file.name) + "…</p>";
    var rows2d, plan;
    try {
      rows2d = await readRows(file);
      plan = cur.import_preset === "rtr_10ninety" ? C.planRtrImport(cur, records, rows2d) :
        cur.import_preset === "ins_10ninety" ? C.planInsImport(cur, records, rows2d) : C.planGenericImport(cur, records, rows2d);
    } catch (e) { out.innerHTML = '<p style="color:#c23a3a">' + esc(e.message || e) + "</p>"; return; }
    var items = plan.items, n = {};
    items.forEach(function (i) { n[i.status] = (n[i.status] || 0) + 1; });
    var ins = cur.import_preset === "ins_10ninety";
    var names = ins ? { matched: "match existing", "new": "new", review: "need a human check", duplicate: "duplicates in file" } :
      { "new": "new", update: "details refreshed", same: "already up to date", skip: "skipped" };
    var keyLabel = function (i) {
      if (ins) return i.row.address + (i.row.landlord ? " · " + i.row.landlord : "");
      return cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return i.fields[c.id] || ""; }).join(" · ");
    };
    var order = ins ? ["review", "new", "matched", "duplicate"] : ["new", "update", "skip", "same"];
    var shownItems = items.slice().sort(function (a, b) { return order.indexOf(a.status) - order.indexOf(b.status); });
    out.innerHTML = '<div class="counts">' + Object.keys(names).filter(function (k) { return n[k]; }).map(function (k) {
      return '<span class="pill ' + k + '">' + n[k] + " " + names[k] + "</span>";
    }).join("") + "</div>" +
      (ins ? '<div style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:10px"><label class="chk"><input type="checkbox" id="optMatched" checked> Update matched properties (10ninety details and expiry date)</label>' +
        '<label class="chk"><input type="checkbox" id="optNew" checked> Add new properties</label></div>' +
        (n.review ? '<p class="note">Rows that need a check are never added automatically, so nothing gets duplicated. Look at them below and add any genuinely new ones by hand.</p>' : "") : "") +
      '<div style="max-height:45vh;overflow:auto;border:1px solid #eef1f5;border-radius:8px"><table class="plain"><thead><tr><th style="width:130px">Will</th><th>' + (ins ? "Property" : "Row") + "</th><th>Why</th></tr></thead><tbody>" +
      shownItems.map(function (i) {
        return '<tr><td><span class="pill ' + i.status + '">' + esc(names[i.status] || i.status) + "</span></td><td>" + esc(keyLabel(i)) + "</td><td>" + esc(i.reason || "") +
          (i.candidates ? '<div class="hint">' + i.candidates.map(esc).join("<br>") + "</div>" : "") + "</td></tr>";
      }).join("") + "</tbody></table></div>" +
      '<div style="margin-top:12px;display:flex;justify-content:flex-end"><button class="btn primary" id="impGo">Import</button></div>';
    m.q("#impGo").onclick = function () {
      this.disabled = true; this.textContent = "Importing…";
      applyImport(m, file.name, plan, ins ? { matched: m.q("#optMatched").checked, add: m.q("#optNew").checked } : { matched: true, add: true });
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
    plan.items.forEach(function (it) {
      if (ins) {
        var chosen = (it.status === "matched" && opt.matched) || (it.status === "new" && opt.add);
        if (it.status === "review") stats.review++;
        if (it.status === "duplicate") stats.duplicates++;
        if (!chosen) { log.push({ address: it.row.address, outcome: it.status, reason: it.status === "matched" || it.status === "new" ? "Not selected in import options" : it.reason, candidates: it.candidates || [] }); return; }
        var res = C.insApply(it, it.target || null, batchId, nowIso);
        if (res.fields.expiry) stats.expiry_updates++;
        if (it.status === "matched") {
          stats.matched++;
          var t = it.target;
          updates.push({ rec: t, patch: { fields: Object.assign({}, t.fields, res.fields), meta: res.meta } });
          log.push({ address: it.row.address, outcome: "Matched by " + it.method, reason: [it.reason, res.note].filter(Boolean).join(" ") });
        } else {
          stats["new"]++;
          inserts.push({ section_id: cur.id, match_key: C.makeKey(cur, res.fields), fields: res.fields, meta: res.meta, is_new: true, batch_id: batchId });
          log.push({ address: it.row.address, outcome: "New property added", reason: res.note });
        }
      } else {
        if (it.status === "update") {
          stats.updated++;
          updates.push({ rec: it.target, patch: { fields: Object.assign({}, it.target.fields, it.changes), meta: Object.assign({}, it.target.meta, { last_seen_in_import: nowIso, last_import_source: fileName }) } });
        } else if (it.status === "new") {
          stats["new"]++;
          inserts.push({ section_id: cur.id, match_key: it.key, fields: it.fields, steps: it.steps || {}, meta: { last_seen_in_import: nowIso, last_import_source: fileName },
                         is_new: true, batch_id: batchId });
        } else if (it.status === "skip") stats.skipped++;
        log.push({ row: cols().filter(function (c) { return c.kind === "key"; }).map(function (c) { return (it.fields || {})[c.id] || ""; }).join(" · "), outcome: it.status, reason: it.reason });
      }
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
      stats["new"] + " new, " + stats.updated + " refreshed";
    toast("Import done: " + msg + (stats["new"] ? ". Showing just the new ones; choose All imports to see everyone." : "."));
  }

  // ---------- one-off: the desktop tracker's JSON file
  async function importOldJson(m, file) {
    var out = m.q("#jsonOut");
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
      '<button class="btn primary" id="jsonGo">Bring it across</button> <span class="hint" id="jsonProg"></span>';
    m.q("#jsonGo").onclick = async function () {
      var btn = this; btn.disabled = true;
      var prog = m.q("#jsonProg");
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
    head.push("Ignored", "Imported in");
    var bLabel = {}; batches.forEach(function (b) { bLabel[b.id] = b.label; });
    var aoa = [head].concat(sortRecords(records).map(function (r) {
      var row = [];
      all.forEach(function (c) {
        if (c.kind === "step") {
          var s = r.steps[c.id];
          row.push(s ? (s.v === "na" ? "N/A" : s.v === "no" ? "No" : "Yes") : "", s && s.d ? C.showDate(s.d) : "");
        } else row.push(c.kind === "date" ? C.showDate(r.fields[c.id]) : (r.fields[c.id] || ""));
      });
      row.push(C.isIgnored(r, rules) ? "Yes" : "", bLabel[r.batch_id] || "");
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

  window.__app = { render: function () { render(); }, state: function () { return { cur: cur, records: records, rules: rules, prefs: prefs, F: F }; } };
  boot().catch(function (e) { console.error(e); authView("login", friendlyError(e), true); });
})();
