/* Grovewell Trackers - "Sync to GWt" bookmark.
   Runs on a 10ninety page you're signed in to. It reads (never changes) 10ninety's alert lists and
   active tenancies, keeps Fully managed only, and hands them to the tracker in a new tab, where you
   review every change before anything is saved. */
(function () {
  var GWT = "https://judahcope1.github.io/grovewell-trackers/";
  if (!/\.10ninety\.co\.uk$/i.test(location.hostname)) { alert("Open 10ninety first, then click Sync to GWt."); return; }
  if (window.__gwSyncRunning) return;
  window.__gwSyncRunning = true;

  var box = document.createElement("div");
  box.style.cssText = "position:fixed;z-index:2147483647;right:20px;top:20px;width:340px;background:#1f2a44;color:#fff;font:14px/1.45 'Segoe UI',system-ui,sans-serif;border-radius:12px;padding:14px 16px;box-shadow:0 12px 32px rgba(0,0,0,.35)";
  box.innerHTML = '<b style="font-size:15px">Sync to Grovewell Trackers</b><div id="gwsMsg" style="margin-top:6px;color:#cfd6e4">Starting…</div>' +
    '<div style="margin-top:10px;height:8px;background:rgba(255,255,255,.15);border-radius:6px;overflow:hidden"><div id="gwsBar" style="height:100%;width:2%;background:#5fd18b;border-radius:6px;transition:width .6s ease"></div></div>' +
    '<div id="gwsPct" style="margin-top:4px;font-size:12px;color:#9aa6bd;text-align:right">0%</div>';
  document.body.appendChild(box);
  var pct = 0, creep = null;
  function bar(p) { pct = Math.max(pct, p); box.querySelector("#gwsBar").style.width = pct + "%"; box.querySelector("#gwsPct").textContent = Math.round(pct) + "%"; }
  // The tenancies list is the slow part (about a minute): creep the bar forward so it's clearly still working.
  function creepTo(max) { clearInterval(creep); creep = setInterval(function () { if (pct < max - 1) bar(pct + Math.max(0.3, (max - pct) / 40)); }, 700); }
  function say(t, p, max) { box.querySelector("#gwsMsg").textContent = t; if (p != null) bar(p); if (max) creepTo(max); else clearInterval(creep); }
  function done() { window.__gwSyncRunning = false; }

  function parse(html) {
    var d = new DOMParser().parseFromString(html, "text/html");
    var head = [].map.call(d.querySelectorAll("thead th, table tr:first-child th"), function (x) { return x.textContent.trim(); });
    var rows = [].map.call(d.querySelectorAll("tbody tr"), function (tr) { return [].map.call(tr.children, function (td) { return td.textContent.replace(/\s+/g, " ").trim(); }); })
      .filter(function (r) { return r.length > 1; });
    return { head: head, rows: rows };
  }
  function toHtml(t) {   // a minimal 10ninety-style table, the same shape the tracker's importer already reads
    var e = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); };
    return "<html><body><table><thead><tr>" + t.head.map(function (h) { return "<th>" + e(h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      t.rows.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + e(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></body></html>";
  }
  async function get(url) { var r = await fetch(url, { credentials: "include" }); if (!r.ok) throw new Error(url + " " + r.status); return r.text(); }
  async function post(url, params) {
    var r = await fetch(url, { method: "POST", credentials: "include", body: params, headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    if (!r.ok) throw new Error(url + " " + r.status);
    return r.text();
  }
  async function alertExport(name) {
    var page = await get("/Alerts/" + name + "?branchId=1");
    var d = new DOMParser().parseFromString(page, "text/html");
    var f = [].filter.call(d.querySelectorAll("form"), function (x) { return x.getAttribute("action") === "/Alerts/" + name; })[0];
    var p = new URLSearchParams();
    if (f) [].forEach.call(f.querySelectorAll("input"), function (i) { if (i.name) p.append(i.name, i.value); });
    else p.append("BranchId", "1");
    return parse(await post("/Alerts/Export" + name, p));
  }
  // The alert only lists what has expired or is about to. Filtering it by a far-off expiry date also gives what's already been
  // renewed, with its new date. It uses the page's own filter form; if that ever changes, the normal alert is still used.
  function formData(f) {
    var p = new URLSearchParams();
    [].forEach.call(f.querySelectorAll("input,select,textarea"), function (i) {
      if (!i.name || i.disabled || /^(submit|button|image|reset|file)$/i.test(i.type)) return;
      if (/^(checkbox|radio)$/i.test(i.type) && !i.checked) return;
      if (i.tagName === "SELECT") [].forEach.call(i.selectedOptions, function (o) { p.append(i.name, o.value); });
      else p.append(i.name, i.value);
    });
    return p;
  }
  function toDateBox(d) {   // the box after "Expiry date from"
    var lab = [].filter.call(d.querySelectorAll("label"), function (l) { return /expiry date from/i.test(l.textContent); })[0]; if (!lab) return null;
    var form = lab.closest("form"); if (!form) return null;
    var texts = [].filter.call(form.querySelectorAll("input"), function (i) { return i.name && /^(text|date)$/i.test(i.type); });
    var after = texts.filter(function (i) { return lab.compareDocumentPosition(i) & 4; });
    var from = lab.htmlFor ? d.getElementById(lab.htmlFor) : null, k = from ? texts.indexOf(from) : -1;
    return { form: form, box: k >= 0 ? texts[k + 1] : after[1] };
  }
  async function alertWithLater(name) {
    var base = await alertExport(name), out = { head: base.head, rows: base.rows, later: false };
    try {
      var d = new DOMParser().parseFromString(await get("/Alerts/" + name + "?branchId=1"), "text/html"), t = toDateBox(d);
      if (!t || !t.box) return out;
      var p = formData(t.form), url = t.form.getAttribute("action") || "/Alerts/" + name;
      p.set(t.box.name, "31/12/" + (new Date().getFullYear() + 9));
      var isGet = (t.form.getAttribute("method") || "get").toLowerCase() === "get";
      var html = isGet ? await get(url.split("?")[0] + "?" + p) : await post(url, p);
      var d2 = new DOMParser().parseFromString(html, "text/html"), t2 = toDateBox(d2);
      var wide = parse(await post("/Alerts/Export" + name, t2 ? formData(t2.form) : p));
      var ie = col(wide, /^expiry date$/i), soon = Date.now() + 35 * 86400000;
      out.later = ie >= 0 && wide.rows.some(function (r) { var m = String(r[ie] || "").match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m && new Date(m[3] + "-" + m[2] + "-" + m[1]).getTime() > soon; });
      if (!out.later || wide.head.join("|") !== base.head.join("|")) { out.later = false; return out; }
      var seen = {}; base.rows.forEach(function (r) { seen[r.join("|")] = 1; });
      out.rows = base.rows.concat(wide.rows.filter(function (r) { return !seen[r.join("|")]; }));
    } catch (e) { out.later = false; }
    return out;
  }
  async function activeLettings() {
    await get("/Lettings");   // 10ninety only gives out the lettings pages once you're in its Lettings area
    var page = await get("/Context/Lettings/Residential/LettingsManagement/LettingsIndex");
    var d = new DOMParser().parseFromString(page, "text/html");
    var filt = d.querySelector("[name=SerialisedFilter]");
    var p = new URLSearchParams(); p.append("SelectAll", "true"); if (filt) p.append("SerialisedFilter", filt.value);
    return parse(await post("/Context/Lettings/Residential/LettingsManagement/LettingsIndexExport", p));
  }
  // The tenancies list names one tenant per letting. Joint tenants are only on each letting's own tenant list, so read those too.
  async function everyTenant(progress) {
    var lets = [], seen = {};
    for (var pg = 1; pg <= 20; pg++) {
      var html = await get("/Context/Lettings/Residential/LettingsManagement/LettingsIndex?page=" + pg + "&pageSize=250"), got = 0;
      html.split(/Letting\/Edit\/(?=\d)/i).slice(1).forEach(function (part) {
        var id = parseInt(part, 10); if (!id || seen[id]) return;
        seen[id] = 1; got++;
        var txt = new DOMParser().parseFromString(part, "text/html").body.textContent;
        var svc = (txt.match(/Fully managed|Introduction-only|Introduction with rent collection|Managed no rent collection|Rent collection/i) || [""])[0];
        var addr = "", m, re = /Letting\/View\/\d+['"][^>]*>\s*([^<]{3,}?)\s*<\/a>/gi;
        while ((m = re.exec(part))) if (!/^(view|edit)$/i.test(m[1])) { addr = new DOMParser().parseFromString(m[1], "text/html").body.textContent; break; }
        if (/^fully managed$/i.test(svc)) lets.push({ id: id, addr: addr });
      });
      if (!got) break;
    }
    var out = { tenants: [], missed: [], lettings: lets.length }, i = 0, n = 0;
    async function worker() {
      while (i < lets.length) {
        var l = lets[i++], names = [];
        try {
          var d = new DOMParser().parseFromString(await get("/Context/Lettings/Residential/Letting/ViewLettingTenantGroupModal/" + l.id), "text/html"), ids = {};
          [].forEach.call(d.querySelectorAll("a[href]"), function (a) {
            var t = a.getAttribute("href").match(/\/Tenant\/View\/(\d+)/i), nm = a.textContent.replace(/\s+/g, " ").trim();
            if (t && nm && !ids[t[1]]) { ids[t[1]] = 1; names.push(nm); }
          });
        } catch (e) { /* counted as missed below */ }
        if (names.length) names.forEach(function (nm) { out.tenants.push({ name: nm, address: l.addr, service: "Fully managed" }); });
        else out.missed.push(l.addr);
        progress(++n, lets.length);
      }
    }
    await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
    return out;
  }
  var norm = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); };
  var col = function (t, re) { for (var i = 0; i < t.head.length; i++) if (re.test(t.head[i])) return i; return -1; };
  var FULLY = /^fully managed$/i;

  (async function () {
    try {
      say("1 of 6 · Reading active tenancies (about a minute)…", 3, 40);
      var lets = await activeLettings();
      var iAddr = col(lets, /^address$/i), iSvc = col(lets, /^letting service$/i), iTen = col(lets, /^tenant$/i);
      var svcByAddr = {}, tenants = [];
      lets.rows.forEach(function (r) {
        var a = norm(r[iAddr]);
        if (FULLY.test(r[iSvc])) svcByAddr[a] = true; else if (!(a in svcByAddr)) svcByAddr[a] = false;
        tenants.push({ name: r[iTen], address: r[iAddr], service: r[iSvc] });
      });
      if (!lets.rows.length || iAddr < 0) throw new Error("the list of active tenancies came back empty");
      var group = { tenants: [], missed: [], lettings: 0 };
      say("2 of 6 · Reading everyone on each tenancy…", 40);
      try { group = await everyTenant(function (n, of) { say("2 of 6 · Reading everyone on each tenancy… " + n + " of " + of, 40 + 24 * n / of); }); }
      catch (e) { /* the tracker is told below that only the first list could be read */ }
      tenants = tenants.concat(group.tenants);
      // An alert's "Property" is "1 High St, M1 1AA"; a letting's address is the full address with the same postcode.
      var managedByShort = function (prop) {
        var m = String(prop || "").match(/^(.*),\s*([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})$/i);
        if (!m) return null;
        var line = norm(m[1]), pc = norm(m[2]), hit = null;
        Object.keys(svcByAddr).forEach(function (a) { if (a.indexOf(line) === 0 && a.slice(-pc.length) === pc) hit = hit || svcByAddr[a]; });
        return hit;
      };

      say("3 of 6 · Reading the Right to Rent alert…", 65, 78);
      var rtrAll = await alertExport("TenantsWithoutRightToRent");
      var ip = col(rtrAll, /^property$/i);
      var rtr = { head: rtrAll.head, rows: rtrAll.rows.filter(function (r) { return managedByShort(r[ip]) === true; }) };

      say("4 of 6 · Reading the insurance alert…", 80, 86);
      var insAll = await alertWithLater("InsuranceDue");
      var is1 = col(insAll, /^service$/i);
      var ins = { head: insAll.head, rows: insAll.rows.filter(function (r) { return is1 < 0 || FULLY.test(r[is1]); }) };

      say("5 of 6 · Reading the HMO licence alert…", 88, 92);
      var hmoAll = await alertWithLater("HMOLicencesDue");
      var is2 = col(hmoAll, /^service$/i);
      var hmo = { head: hmoAll.head, rows: hmoAll.rows.filter(function (r) { return is2 < 0 || FULLY.test(r[is2]); }) };

      say("6 of 6 · Reading the supplier insurance alert…", 93, 96);
      var sup = await alertWithLater("SuppliersWithPLInsuranceDue");

      var payload = {
        type: "gw10-data", at: new Date().toISOString(), from: location.origin,
        files: [
          { kind: "rtr", name: "TenantsWithoutRightToRent.xls", html: toHtml(rtr), rows: rtr.rows.length, all: rtrAll.rows.length },
          { kind: "ins", name: "InsuranceDue.xls", html: toHtml(ins), rows: ins.rows.length, all: insAll.rows.length, later: insAll.later },
          { kind: "lic", name: "HMOLicencesDue.xls", html: toHtml(hmo), rows: hmo.rows.length, all: hmoAll.rows.length, later: hmoAll.later },
          { kind: "sup", name: "SuppliersWithPLInsuranceDue.xls", html: toHtml(sup), rows: sup.rows.length, all: sup.rows.length, later: sup.later }
        ],
        // Everyone still missing Right to Rent on 10ninety (any service) and every active tenancy, so the tracker can
        // tell "Right to Rent added" apart from "moved out" for tenants who have dropped off the alert.
        rtrNames: rtrAll.rows.map(function (r) { return r[0] + " | " + r[ip]; }),
        tenants: tenants,
        everyTenant: group.tenants.length > 0, missedLettings: group.missed   // could every tenant on a joint tenancy be read?
      };

      say("Opening Grovewell Trackers…", 98);
      var w = window.open(GWT + "#sync10", "gwt-sync10");
      if (!w) { say("Your browser blocked the new tab. Allow pop-ups for this site, then click Sync to GWt again."); done(); return; }
      var sent = false, tries = 0;
      window.addEventListener("message", function (e) {
        if (e.origin !== "https://judahcope1.github.io") return;
        if (e.data === "gw10-ready" && !sent) { w.postMessage(payload, "https://judahcope1.github.io"); }
        if (e.data === "gw10-got") { sent = true; say("Done - review the changes in the Grovewell Trackers tab.", 100); setTimeout(function () { box.remove(); }, 4000); done(); }
      });
      var t = setInterval(function () {
        tries++;
        if (sent || tries > 240) { clearInterval(t); if (!sent) { say("Grovewell Trackers didn't answer. Make sure you're signed in there, then try again."); done(); } return; }
        try { w.postMessage(payload, "https://judahcope1.github.io"); } catch (e2) { /* not loaded yet */ }
      }, 1000);
    } catch (err) {
      say("Couldn't read 10ninety: " + (err && err.message || err) + ". Make sure you're signed in to 10ninety and try again.");
      done();
    }
  })();
})();
