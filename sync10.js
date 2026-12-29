/* Grovewell Trackers - "Sync to GWt" bookmark.
   Runs on a 10ninety page you're signed in to. It reads (never changes) 10ninety's alert lists and
   active tenancies, keeps Fully managed only, and hands them to the tracker in a new tab, where you
   review every change before anything is saved. */
(function () {
  var GWT = "https://judahcope1.github.io/grovewell-trackers/";
  if (!/\.10ninety\.co\.uk$/i.test(location.hostname)) { alert("Open 10ninety first, then click Sync to GWt."); return; }
  if (window.__gwSyncRunning) return;
  window.__gwSyncRunning = true;

  var old = document.getElementById("gwsBox"); if (old) old.remove();   // the finished box from last time
  var box = document.createElement("div"); box.id = "gwsBox";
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
  // The last step, left on screen until it's closed: a script can't always bring the tracker's tab to the front, but a click can.
  function finish(t, label, go) {
    say(t, 100);
    box.querySelector("#gwsPct").innerHTML = '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px"><button type="button" id="gwsX" style="font:inherit;font-size:14px;padding:7px 14px;border-radius:8px;border:1px solid #5b6886;background:none;color:#fff;cursor:pointer">Close</button>' +
      '<button type="button" id="gwsGo" style="font:inherit;font-size:14px;padding:7px 14px;border-radius:8px;border:0;background:#3f6fd9;color:#fff;cursor:pointer"></button></div>';
    box.querySelector("#gwsGo").textContent = label;
    box.querySelector("#gwsGo").onclick = go; box.querySelector("#gwsX").onclick = function () { box.remove(); };
  }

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
  function shape(d) {   // the page's forms and box names (never what's in them), so a change on 10ninety can be put right
    return [].map.call(d.querySelectorAll("form"), function (f) {
      return (f.getAttribute("method") || "get") + " " + (f.getAttribute("action") || "").split("?")[0] + " [" + [].map.call(f.querySelectorAll("input,select,button"), function (i) { return (i.name || i.id || "-") + ":" + (i.type || ""); }).join(",") + "]";
    }).join(" ").slice(0, 900);
  }
  async function alertWithLater(name) {
    var base = await alertExport(name), out = { head: base.head, rows: base.rows, later: false, why: "" };
    try {
      var d = new DOMParser().parseFromString(await get("/Alerts/" + name + "?branchId=1"), "text/html"), t = toDateBox(d);
      if (!t || !t.box) { out.why = "no expiry date boxes: " + shape(d); return out; }
      var p = formData(t.form), url = t.form.getAttribute("action") || "/Alerts/" + name;
      p.set(t.box.name, "31/12/" + (new Date().getFullYear() + 9));
      var isGet = (t.form.getAttribute("method") || "get").toLowerCase() === "get";
      var html = isGet ? await get(url.split("?")[0] + "?" + p) : await post(url, p);
      var d2 = new DOMParser().parseFromString(html, "text/html"), t2 = toDateBox(d2);
      // The export ignores the filter boxes: it goes by the list's own form, whose hidden "search" holds the filter just used.
      var listForm = [].filter.call(d2.querySelectorAll("form"), function (f) { return f.getAttribute("action") === "/Alerts/" + name; })[0];
      var kept = listForm && listForm.querySelector("[name=search]") ? listForm.querySelector("[name=search]").value.length : -1;
      var wide = parse(await post("/Alerts/Export" + name, listForm ? formData(listForm) : t2 ? formData(t2.form) : p));
      var ie = col(wide, /expiry date$/i), soon = Date.now() + 35 * 86400000;
      out.later = ie >= 0 && wide.rows.some(function (r) { var m = String(r[ie] || "").match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m && new Date(m[3] + "-" + m[2] + "-" + m[1]).getTime() > soon; });
      if (!out.later || wide.head.join("|") !== base.head.join("|")) {
        out.why = (out.later ? "different columns" : "nothing later, " + wide.rows.length + " rows against " + base.rows.length) + "; " + (isGet ? "get" : "post") + " " + t.box.name + "; " + shape(d) + (t2 && t2.box ? "; kept " + t2.box.value : "; box gone") + "; list form search " + (kept < 0 ? "missing" : kept + " characters");
        out.later = false; return out;
      }
      var seen = {}; base.rows.forEach(function (r) { seen[r.join("|")] = 1; });
      out.rows = base.rows.concat(wide.rows.filter(function (r) { return !seen[r.join("|")]; }));
    } catch (e) { out.later = false; out.why = String(e && e.message || e); }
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
  // 10ninety's tenancies export names one tenant per letting. Everyone else on a joint tenancy is only on the letting's own
  // tenant list, so the tracker is given each letting's number and asks for the ones it needs (see answer() below).
  var textOf = function (html) { return new DOMParser().parseFromString(html, "text/html").body.textContent.replace(/\s+/g, " ").trim(); };
  async function lettingNumbers() {
    var lets = [], seen = {};
    for (var pg = 1; pg <= 20; pg++) {
      var html = await get("/Context/Lettings/Residential/LettingsManagement/LettingsIndex?page=" + pg + "&pageSize=250"), got = 0;
      html.split(/Letting\/Edit\/(?=\d)/i).slice(1).forEach(function (part) {
        var id = parseInt(part, 10); if (!id || seen[id]) return;
        seen[id] = 1; got++;
        var addr = "", m, re = /Letting\/View\/\d+['"][^>]*>\s*([^<]{3,}?)\s*<\/a>/gi;
        while ((m = re.exec(part))) if (!/^(view|edit)$/i.test(m[1])) { addr = textOf(m[1]); break; }
        lets.push({ id: id, addr: addr });
      });
      if (!got) break;
    }
    return lets;
  }
  function under(L, label, stops) {   // the value written under a label, up to the next label
    var i = L.indexOf(label); if (i < 0) return "";
    var out = []; for (var j = i + 1; j < L.length && stops.indexOf(L[j]) < 0; j++) out.push(L[j]);
    return out.join(" ").trim();
  }
  var CHECK = ["Has Right To Rent?", "Evidence", "Additional Evidence", "Expiry Date", "Checked By", "Date Checked", "Additional Info", "Sanctions Checks"];
  async function lettingTenants(id) {   // everyone on one letting, with the Right to Rent check on each tenant's own page
    var d = new DOMParser().parseFromString(await get("/Context/Lettings/Residential/Letting/ViewLettingTenantGroupModal/" + id), "text/html"), seen = {}, list = [];
    [].forEach.call(d.querySelectorAll("a[href]"), function (a) {
      var t = a.getAttribute("href").match(/\/Tenant\/View\/(\d+)/i), nm = a.textContent.replace(/\s+/g, " ").trim();
      if (t && nm && !seen[t[1]]) { seen[t[1]] = 1; list.push({ tid: t[1], name: nm }); }
    });
    if (!list.length) throw new Error("no tenants read");
    for (var k = 0; k < list.length; k++) {
      var html = await get("/Context/Lettings/Residential/Tenant/ViewManagementDetails/" + list[k].tid);
      var L = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, "\n").split("\n").map(textOf).filter(Boolean);
      if (L.indexOf("Has Right To Rent?") < 0) { list[k].unread = true; continue; }
      list[k].has = under(L, "Has Right To Rent?", CHECK); list[k].on = under(L, "Date Checked", CHECK);
      list[k].by = under(L, "Checked By", CHECK); list[k].exp = under(L, "Expiry Date", CHECK);
    }
    return list;
  }
  async function answer(ids) {
    var out = {}, i = 0;
    ids = ids.filter(function (x) { return /^\d+$/.test(String(x)); }).slice(0, 400);
    await Promise.all([1, 2, 3, 4].map(async function () {
      while (i < ids.length) { var id = ids[i++]; try { out[id] = await lettingTenants(id); } catch (e) { out[id] = null; } }
    }));
    return out;
  }
  var norm = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); };
  var col = function (t, re) { for (var i = 0; i < t.head.length; i++) if (re.test(t.head[i])) return i; return -1; };
  var FULLY = /^fully managed$/i;

  (async function () {
    try {
      say("1 of 5 · Reading active tenancies (about a minute)…", 3, 60);
      var lets = await activeLettings();
      var iAddr = col(lets, /^address$/i), iSvc = col(lets, /^letting service$/i), iTen = col(lets, /^tenant$/i);
      var svcByAddr = {}, tenants = [];
      lets.rows.forEach(function (r) {
        var a = norm(r[iAddr]);
        if (FULLY.test(r[iSvc])) svcByAddr[a] = true; else if (!(a in svcByAddr)) svcByAddr[a] = false;
        tenants.push({ name: r[iTen], address: r[iAddr], service: r[iSvc] });
      });
      if (!lets.rows.length || iAddr < 0) throw new Error("the list of active tenancies came back empty");
      var numbers = [];
      try { numbers = await lettingNumbers(); } catch (e) { /* the tracker then says these tenants couldn't be checked */ }
      // An alert's "Property" is "1 High St, M1 1AA"; a letting's address is the full address with the same postcode.
      var managedByShort = function (prop) {
        var m = String(prop || "").match(/^(.*),\s*([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})$/i);
        if (!m) return null;
        var line = norm(m[1]), pc = norm(m[2]), hit = null;
        Object.keys(svcByAddr).forEach(function (a) { if (a.indexOf(line) === 0 && a.slice(-pc.length) === pc) hit = hit || svcByAddr[a]; });
        return hit;
      };

      say("2 of 5 · Reading the Right to Rent alert…", 62, 78);
      var rtrAll = await alertExport("TenantsWithoutRightToRent");
      var ip = col(rtrAll, /^property$/i);
      var rtr = { head: rtrAll.head, rows: rtrAll.rows.filter(function (r) { return managedByShort(r[ip]) === true; }) };

      say("3 of 5 · Reading the insurance alert…", 80, 86);
      var insAll = await alertWithLater("InsuranceDue");
      var is1 = col(insAll, /^service$/i);
      var ins = { head: insAll.head, rows: insAll.rows.filter(function (r) { return is1 < 0 || FULLY.test(r[is1]); }) };

      say("4 of 5 · Reading the HMO licence alert…", 88, 92);
      var hmoAll = await alertWithLater("HMOLicencesDue");
      var is2 = col(hmoAll, /^service$/i);
      var hmo = { head: hmoAll.head, rows: hmoAll.rows.filter(function (r) { return is2 < 0 || FULLY.test(r[is2]); }) };

      say("5 of 5 · Reading the supplier insurance alert…", 93, 96);
      var sup = await alertWithLater("SuppliersWithPLInsuranceDue");

      var payload = {
        type: "gw10-data", at: new Date().toISOString(), from: location.origin,
        files: [
          { kind: "rtr", name: "TenantsWithoutRightToRent.xls", html: toHtml(rtr), rows: rtr.rows.length, all: rtrAll.rows.length },
          { kind: "ins", name: "InsuranceDue.xls", html: toHtml(ins), rows: ins.rows.length, all: insAll.rows.length, later: insAll.later, why: insAll.why },
          { kind: "lic", name: "HMOLicencesDue.xls", html: toHtml(hmo), rows: hmo.rows.length, all: hmoAll.rows.length, later: hmoAll.later, why: hmoAll.why },
          { kind: "sup", name: "SuppliersWithPLInsuranceDue.xls", html: toHtml(sup), rows: sup.rows.length, all: sup.rows.length, later: sup.later, why: sup.why }
        ],
        // Everyone still missing Right to Rent on 10ninety (any service) and every active tenancy, so the tracker can
        // tell "Right to Rent added" apart from "moved out" for tenants who have dropped off the alert.
        rtrNames: rtrAll.rows.map(function (r) { return r[0] + " | " + r[ip]; }),
        tenants: tenants, lettings: numbers
      };

      say("Opening Grovewell Trackers…", 98);
      var w = window.open(GWT + "#sync10", "gwt-sync10");
      var show = function () { if (w && !w.closed) w.focus(); else w = window.open(GWT + "#sync10", "gwt-sync10"); };
      if (!w) {   // the browser wouldn't open a tab by itself: it will for a click
        await new Promise(function (go) { finish("Everything has been read. One click to see it.", "Open the results", function () { show(); if (w) go(); }); });
      }
      var sent = false, tries = 0;
      window.addEventListener("message", function (e) {
        if (e.origin !== "https://judahcope1.github.io") return;
        if (e.data && e.data.type === "gw10-need" && Array.isArray(e.data.lettings)) {
          var from = e.source;
          answer(e.data.lettings).then(function (got) { from.postMessage({ type: "gw10-tenants", at: payload.at, lettings: got }, "https://judahcope1.github.io"); });
          return;
        }
        if (e.data === "gw10-ready" && !sent) { w.postMessage(payload, "https://judahcope1.github.io"); }
        if (e.data === "gw10-got") { sent = true; finish("Done. The results are in the Grovewell Trackers tab. Leave this 10ninety tab open while you review them.", "See the results", show); done(); }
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
