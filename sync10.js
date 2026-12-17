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
  box.innerHTML = '<b style="font-size:15px">Sync to Grovewell Trackers</b><div id="gwsMsg" style="margin-top:6px;color:#cfd6e4">Starting…</div>';
  document.body.appendChild(box);
  function say(t) { box.querySelector("#gwsMsg").textContent = t; }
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
  async function activeLettings() {
    var page = await get("/Context/Lettings/Residential/LettingsManagement/LettingsIndex");
    var d = new DOMParser().parseFromString(page, "text/html");
    var filt = d.querySelector("[name=SerialisedFilter]");
    var p = new URLSearchParams(); p.append("SelectAll", "true"); if (filt) p.append("SerialisedFilter", filt.value);
    return parse(await post("/Context/Lettings/Residential/LettingsManagement/LettingsIndexExport", p));
  }
  var norm = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); };
  var col = function (t, re) { for (var i = 0; i < t.head.length; i++) if (re.test(t.head[i])) return i; return -1; };
  var FULLY = /^fully managed$/i;

  (async function () {
    try {
      say("Reading active tenancies - this part takes about a minute…");
      var lets = await activeLettings();
      var iAddr = col(lets, /^address$/i), iSvc = col(lets, /^letting service$/i), iTen = col(lets, /^tenant$/i);
      var svcByAddr = {}, tenants = [];
      lets.rows.forEach(function (r) {
        var a = norm(r[iAddr]);
        if (FULLY.test(r[iSvc])) svcByAddr[a] = true; else if (!(a in svcByAddr)) svcByAddr[a] = false;
        tenants.push({ name: r[iTen], address: r[iAddr], service: r[iSvc] });
      });
      // An alert's "Property" is "1 High St, M1 1AA"; a letting's address is the full address with the same postcode.
      var managedByShort = function (prop) {
        var m = String(prop || "").match(/^(.*),\s*([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})$/i);
        if (!m) return null;
        var line = norm(m[1]), pc = norm(m[2]), hit = null;
        Object.keys(svcByAddr).forEach(function (a) { if (a.indexOf(line) === 0 && a.slice(-pc.length) === pc) hit = hit || svcByAddr[a]; });
        return hit;
      };

      say("Reading Right to Rent alert…");
      var rtrAll = await alertExport("TenantsWithoutRightToRent");
      var ip = col(rtrAll, /^property$/i);
      var rtr = { head: rtrAll.head, rows: rtrAll.rows.filter(function (r) { return managedByShort(r[ip]) === true; }) };

      say("Reading insurance alert…");
      var insAll = await alertExport("InsuranceDue");
      var is1 = col(insAll, /^service$/i);
      var ins = { head: insAll.head, rows: insAll.rows.filter(function (r) { return is1 < 0 || FULLY.test(r[is1]); }) };

      say("Reading HMO licence alert…");
      var hmoAll = await alertExport("HMOLicencesDue");
      var is2 = col(hmoAll, /^service$/i);
      var hmo = { head: hmoAll.head, rows: hmoAll.rows.filter(function (r) { return is2 < 0 || FULLY.test(r[is2]); }) };

      say("Reading supplier insurance alert…");
      var sup = await alertExport("SuppliersWithPLInsuranceDue");

      var payload = {
        type: "gw10-data", at: new Date().toISOString(), from: location.origin,
        files: [
          { kind: "rtr", name: "TenantsWithoutRightToRent.xls", html: toHtml(rtr), rows: rtr.rows.length, all: rtrAll.rows.length },
          { kind: "ins", name: "InsuranceDue.xls", html: toHtml(ins), rows: ins.rows.length, all: insAll.rows.length },
          { kind: "lic", name: "HMOLicencesDue.xls", html: toHtml(hmo), rows: hmo.rows.length, all: hmoAll.rows.length },
          { kind: "sup", name: "SuppliersWithPLInsuranceDue.xls", html: toHtml(sup), rows: sup.rows.length, all: sup.rows.length }
        ],
        // Everyone still missing Right to Rent on 10ninety (any service) and every active tenancy, so the tracker can
        // tell "Right to Rent added" apart from "moved out" for tenants who have dropped off the alert.
        rtrNames: rtrAll.rows.map(function (r) { return r[0] + " | " + r[ip]; }),
        tenants: tenants
      };

      say("Opening Grovewell Trackers…");
      var w = window.open(GWT + "#sync10", "gwt-sync10");
      if (!w) { say("Your browser blocked the new tab. Allow pop-ups for this site, then click Sync to GWt again."); done(); return; }
      var sent = false, tries = 0;
      window.addEventListener("message", function (e) {
        if (e.origin !== "https://judahcope1.github.io") return;
        if (e.data === "gw10-ready" && !sent) { w.postMessage(payload, "https://judahcope1.github.io"); }
        if (e.data === "gw10-got") { sent = true; say("Done - review the changes in the Grovewell Trackers tab."); setTimeout(function () { box.remove(); }, 4000); done(); }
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
