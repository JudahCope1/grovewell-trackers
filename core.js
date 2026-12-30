/* Grovewell Trackers - core logic (no screen code).
   Shared by the web app (window.Core) and the tests (Node require). */
(function (root) {
  "use strict";

  // ------------------------------------------------------------------ text
  function norm(v) {
    return String(v == null ? "" : v).trim().toLowerCase().replace(/\s+/g, " ");
  }
  function cellText(v) {
    if (v == null) return "";
    if (typeof v === "number" && isNaN(v)) return "";
    var s = String(v).replace(/\s+/g, " ").trim();
    var l = s.toLowerCase();
    return (l === "nan" || l === "none" || l === "nat" || l === "null" || l === "undefined") ? "" : s;
  }

  // ------------------------------------------------------------------ dates
  // Stored as ISO "YYYY-MM-DD", shown as "DD/MM/YYYY".
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function validYMD(y, m, d) {
    if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
    var dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return d <= dim;
  }
  function toISO(y, m, d) { return validYMD(y, m, d) ? y + "-" + pad(m) + "-" + pad(d) : null; }

  function parseDate(input) {
    if (input == null || input === "") return null;
    if (input instanceof Date && !isNaN(input)) {
      return toISO(input.getFullYear(), input.getMonth() + 1, input.getDate());
    }
    if (typeof input === "number") {
      if (input > 20000 && input < 80000) { // Excel serial day number
        var dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(input) * 86400000);
        return toISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
      }
      return null;
    }
    var s = String(input).trim();
    var m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})$/);
    if (m) {
      var y = +m[3]; if (y < 100) y += 2000;
      return toISO(y, +m[2], +m[1]);
    }
    m = s.match(/^(\d{4})[\-\/](\d{1,2})[\-\/](\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+\-]\d{2}:?\d{2})?)?$/);
    if (m) return toISO(+m[1], +m[2], +m[3]);
    return null;
  }
  function showDate(iso) {
    if (!iso) return "";
    var m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[3] + "/" + m[2] + "/" + m[1] : String(iso);
  }
  function todayISO() {
    var d = new Date();
    return toISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  // ------------------------------------------------------------------ sections and rows
  function columnsOf(section) { return Array.isArray(section.columns) ? section.columns : []; }
  function stepIds(section) {
    return columnsOf(section).filter(function (c) { return c.kind === "step" && !c.todo; }).map(function (c) { return c.id; });
  }
  function makeKey(section, fields) {
    var keys = section.key_cols && section.key_cols.length ? section.key_cols
      : columnsOf(section).filter(function (c) { return c.kind === "key"; }).map(function (c) { return c.id; });
    return keys.map(function (k) { return norm(fields[k]); }).join("|||");
  }
  function slugId(label, existing) {
    var base = "c_" + (norm(label).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "col");
    var id = base, n = 1;
    while (existing.indexOf(id) >= 0) { n += 1; id = base + "_" + n; }
    return id;
  }

  function stepValue(rec, id) {
    var s = rec.steps && rec.steps[id];
    return s ? s.v : false; // true | "na" | false
  }
  // Click on a step box: blank -> ticked (today) -> blank. An older No or N/A mark also goes back to blank (user's choice: clicking never sets those).
  function nextStepState(current) { return current && current.v ? null : { v: true, d: (current && current.d) || todayISO() }; }
  // A blank step is passed over once a later one is ticked (user's choice, every step in every section).
  function skipped(section, rec, id) {
    var ids = progressIds(section), i = ids.indexOf(id);
    return i >= 0 && !stepValue(rec, id) && ids.slice(i + 1).some(function (l) { return stepValue(rec, l) === true; });
  }
  function isDone(v) { return v === true || v === "na"; }

  // Pink (nothing done) -> green (confirmed / everything done)
  var PROGRESS_COLORS = ["#fde2e4", "#fde8d7", "#fdf3cf", "#eaf4d8", "#dbf0e3"];
  var EXPIRED_COLOR = "#f6c6c9";
  // ---- Renewals: a finished row that comes round again starts a new round.
  // The old round (ticks, dates, expiry) is kept in meta.rounds; notes and details stay.
  function lastStepDate(rec) {
    var d = ""; Object.keys(rec.steps || {}).forEach(function (k) { var s = rec.steps[k]; if (s && s.d && s.d > d) d = s.d; });
    return d;
  }
  function isFinished(section, rec) { return progressBand(section, rec) === 4; }
  // Needs renewing = finished, and its expiry date has passed (or it has no expiry date and 10ninety lists it as due).
  // In date is in date, even when 10ninety already lists it: Home counts those as running out soon instead.
  // Right to Rent: a UK passport counts as expiring on the latest date 10ninety lets you pick (user's rule).
  var UK_PASSPORT_EXPIRY = "2036-12-31";
  function isUKPassport(v) { return /^(uk|british)\s*passport$/i.test(String(v || "").trim()); }
  function goodExpiry(section, rec) { return expiryCols(section).map(function (c) { return (rec.fields || {})[c.id]; }).filter(function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || ""); }); }
  function needsRenewal(section, rec, today) {
    if (!isFinished(section, rec) || isNA(section, rec)) return false;
    return isExpired(section, rec, today) || !!(rec.meta && rec.meta.due_again && !goodExpiry(section, rec).length);
  }
  // Finished and still in date, but runs out within this many days (60 is when 10ninety starts listing them).
  function runsOutSoon(section, rec, days, today) {
    if (!isFinished(section, rec) || isNA(section, rec) || isExpired(section, rec, today)) return false;
    var t = new Date((today || todayISO()) + "T00:00:00");
    return goodExpiry(section, rec).some(function (v) { return Math.round((new Date(v + "T00:00:00") - t) / 86400000) <= days; });
  }
  // For an import: finished, and its expiry has passed, or it has no expiry date and was finished more than 90 days ago.
  function dueAgain(section, rec, today) {
    if (!isFinished(section, rec) || isNA(section, rec)) return false;
    today = today || todayISO();
    if (isExpired(section, rec, today)) return true;
    var f = rec.fields || {};
    if (goodExpiry(section, rec).length) return false;   // still in date
    // Right to Rent checked, with no expiry date: nothing to renew.
    if (norm(f.has_right) === "yes" && f.date_checked) return false;
    var last = lastStepDate(rec);
    if (!last) return true;
    return (new Date(today + "T00:00:00") - new Date(last + "T00:00:00")) / 86400000 > 90;
  }
  function renewalPatch(section, rec, nowIso, why) {
    var meta = JSON.parse(JSON.stringify(rec.meta || {}));
    var exp = {}; expiryCols(section).forEach(function (c) { if ((rec.fields || {})[c.id]) exp[c.id] = rec.fields[c.id]; });
    delete meta.due_again; delete meta.na;
    meta.rounds = (Array.isArray(meta.rounds) ? meta.rounds : []).concat([{ ended: nowIso.slice(0, 10), why: why || "", steps: rec.steps || {}, expiry: exp }]);
    meta.renewal = meta.rounds.length + 1;
    return { steps: {}, meta: meta, is_new: true };
  }   // was complete, but its expiry date has passed - needs renewing
  function expiryCols(section) { return columnsOf(section).filter(function (c) { return c.kind === "date" && (c.warn || c.id === "expiry"); }); }
  function isExpired(section, rec, today) {
    today = today || todayISO();
    return expiryCols(section).some(function (c) { var v = (rec.fields || {})[c.id]; return /^\d{4}-\d{2}-\d{2}$/.test(v || "") && v < today; });
  }
  // Steps that count towards progress: not "chasers" (follow-ups, escalation), and - when a
  // list of the columns a person can see is given - only those, so hidden columns don't change the colour.
  function progressIds(section, onlyIds) {
    return columnsOf(section).filter(function (c) {
      return c.kind === "step" && !c.chaser && (!onlyIds || onlyIds.indexOf(c.id) >= 0);
    }).map(function (c) { return c.id; });
  }
  // N/A row: everything between asking and the final tick is N/A, so there's nothing to finish off either
  // (e.g. a garage or a property that isn't managed). The last box doesn't need marking as well.
  // A whole row can also be marked N/A (meta.na: who, when, why). Its ticks are kept, and nothing is asked for until it's put back.
  function isNA(section, rec) {
    if (rec.meta && rec.meta.na) return true;
    var ask = askIds(section), v = function (id) { return stepValue(rec, id); }, opt = {};
    columnsOf(section).forEach(function (c) { if (c.optional) opt[c.id] = 1; });
    var ids = progressIds(section).filter(function (id) { return !(opt[id] && !v(id)); });   // an optional step left blank doesn't matter
    if (ids.length && ids.every(function (id) { return v(id) === "na"; })) return true;
    var last = section.confirmed_col, mid = ids.filter(function (id) { return id !== last && ask.indexOf(id) < 0; });
    return !!last && ids.indexOf(last) >= 0 && mid.length > 0 && mid.every(function (id) { return v(id) === "na"; }) && (!v(last) || v(last) === "na");
  }
  function progressBand(section, rec, onlyIds) {
    if (isNA(section, rec)) return 4;   // nothing left to do
    var ids = progressIds(section, onlyIds);
    if (!ids.length) return -1;
    if (section.confirmed_col && ids.indexOf(section.confirmed_col) >= 0 && stepValue(rec, section.confirmed_col) === true) return 4;
    var all = progressIds(section);
    if (stepValue(rec, all[all.length - 1]) === true) return 4;   // the last step is ticked: any blanks before it were skipped
    var done = ids.filter(function (id) { return isDone(stepValue(rec, id)); }).length;
    if (done === 0) return 0;
    if (done === ids.length) return 4;
    // 1 step done = Started; the last step before everything = Most steps done.
    return Math.min(1 + Math.floor((done - 1) / Math.max(ids.length - 1, 1) * 3), 3);
  }

  // Where a row is holding - the same rule in every section:
  //   done     the confirming tick is on, or every progress step is ticked / N/A
  //   issue    not finished, and a step other than "requested" / "received" is marked "No / issue"
  //   expired  done, but the expiry date has passed (needs renewing)
  //   none     no progress step ticked yet
  //   wait     otherwise: waiting on the first unticked progress step, in column order
  // Chasers (Followed up etc.) never count - they're how you get there, not a stage.
  //   na       nothing needed: see isNA
  // A "todo" column (Licensing's Outstanding) isn't a step: it's a short list of things still to sort out, kept as
  // {v: "open" | true, d, items: [{t, d}]} where an item with a date is sorted. While anything is left, the row is ours to do.
  function todoCol(section) { return columnsOf(section).filter(function (c) { return c.kind === "step" && c.todo; })[0] || null; }
  function todoItems(rec, id) { var s = (rec.steps || {})[id]; return s && Array.isArray(s.items) ? s.items : []; }
  function todoLeft(rec, id) { return todoItems(rec, id).filter(function (x) { return !x.d; }); }
  function todoState(items) {
    if (!items.length) return null;
    if (items.some(function (x) { return !x.d; })) return { v: "open", items: items };
    return { v: true, d: items.map(function (x) { return x.d; }).sort().pop(), items: items };
  }
  function todoText(s) { return ((s && s.items) || []).map(function (x) { return x.t + (x.d ? " (sorted " + showDate(x.d) + ")" : ""); }).join(", "); }
  // Asking (the "requested" email) only matters until something later is ticked: if the documents came in
  // without being asked for, a blank or "Not requested" there is neither an issue nor a step to go back to.
  var askCache = new WeakMap();
  function askIds(section) {
    var k = askCache.get(section);   // asked for every row on every redraw, so remembered until the section's set-up changes
    if (k && k.c === section.columns && k.s === section.settings) return k.v;
    var p = emailPlan(section), v = p.send.filter(function (id) { return p.multi.indexOf(id) < 0; });
    askCache.set(section, { c: section.columns, s: section.settings, v: v });
    return v;
  }
  // The four plain groups Home shows, the same in every section.
  //   done (or N/A) / wait = waiting for something to come in / finish = in hand, ours to finish off / start = not started, or due again
  function progressGroup(section, rec) {
    var st = stageOf(section, rec); if (!st) return null;
    if (st.state === "na") return "done";
    if (st.noTenant) return "wait";
    if (st.state === "expired" || st.state === "none" || needsRenewal(section, rec)) return "start";
    if (st.state === "done") return "done";
    return st.state === "wait" && (isReceipt(st.step) || st.step.soft) ? "wait" : "finish";
  }
  // "optional" on a step: the council might not ask for it. "soft": a go-ahead we wait for (e.g. the landlord's).
  // Any step left blank is passed over once a later one is ticked.
  function isReceipt(c) { return /received$/i.test(String(c.label || "").trim()); }   // something that comes in: documents, licence
  // A section where each row is a person at a property (Right to Rent) can hold a property that has no tenant yet.
  function tenantOptional(section) { var ks = keyColsOf(section); return ks.indexOf("name") >= 0 && ks.indexOf("property") >= 0; }
  function noTenant(section, rec) { return tenantOptional(section) && !norm((rec.fields || {}).name); }
  function stageOf(section, rec) {
    var cols = columnsOf(section).filter(function (c) { return c.kind === "step" && !c.chaser; });
    if (!cols.length) return null;
    var val = function (c) { return stepValue(rec, c.id); }, ask = askIds(section);
    if (isNA(section, rec)) return { state: "na" };
    if (noTenant(section, rec) && !cols.some(function (c) { return val(c); })) return { state: "wait", step: null, noTenant: true };   // nobody to ask yet
    // Finished wins over any No earlier on; "Not received" is simply still waiting; any other No is an issue.
    if (progressBand(section, rec) === 4) return { state: isExpired(section, rec) ? "expired" : "done" };
    var issue = cols.filter(function (c) { return val(c) === "no" && ask.indexOf(c.id) < 0 && !isReceipt(c); })[0];
    if (issue) return { state: "issue", step: issue };
    var tc = todoCol(section), left = tc ? todoLeft(rec, tc.id) : [];
    if (left.length) return { state: "wait", step: tc, left: left };
    var notIn = cols.filter(function (c) { return val(c) === "no" && isReceipt(c); })[0];
    if (notIn) return { state: "wait", step: notIn };
    var next = cols.filter(function (c, i) {
      if (isDone(val(c))) return false;
      return !cols.slice(i + 1).some(function (l) { return val(l) === true; });
    })[0];
    if (!next) return { state: isExpired(section, rec) ? "expired" : "done" };
    var anyDone = cols.some(function (c) { return isDone(val(c)); });
    return anyDone ? { state: "wait", step: next } : { state: "none", step: next };
  }

  // ------------------------------------------------------------------ ignore rules
  function ruleMatches(rec, rule) {
    var value = norm(rule.value);
    if (!value) return false;
    var target = norm(rec.fields ? rec.fields[rule.field] : "");
    return rule.mode === "equals" ? target === value : target.indexOf(value) >= 0;
  }
  function matchingRules(rec, rules) { return (rules || []).filter(function (r) { return ruleMatches(rec, r); }); }
  // Ended: finished with (tenancy over, property gone...), kept for the record. It's stored as an ignored row that also has an end
  // date and reason, so it leaves every count and list exactly as an ignored row does.
  function isEnded(rec) { return !!(rec.ignored && rec.meta && rec.meta.ended); }
  function isIgnored(rec, rules) { return !!rec.ignored || matchingRules(rec, rules).length > 0; }

  // ------------------------------------------------------------------ spreadsheet rows
  // rows2d: array of arrays (first non-empty row with headings found automatically)
  function rowsToObjects(rows2d, headerIndex) {
    var hi = headerIndex || 0;
    var headers = (rows2d[hi] || []).map(function (h) { return cellText(h); });
    var out = [];
    for (var r = hi + 1; r < rows2d.length; r++) {
      var row = rows2d[r] || [];
      if (!row.some(function (v) { return cellText(v) !== ""; })) continue;
      var o = {};
      headers.forEach(function (h, i) { if (h) o[h] = row[i]; });
      out.push(o);
    }
    return out;
  }

  // ---- Right to Rent: 10ninety tenant export (same headings as the desktop app)
  var RTR_HEADER_MAP = {
    "tenant": "name", "tenant name": "name", "name": "name",
    "tenant phone number": "phone", "phone": "phone", "tenant phone": "phone",
    "tenant email": "email", "email": "email",
    "property": "property",
    "letting": "letting_date", "letting date": "letting_date",
    "has right?": "has_right", "date checked": "date_checked", "checked by": "checked_by",
    "expiry date": "expiry_date", "responsibility": "responsibility", "additional info": "additional_info"
  };
  var RTR_DATE_FIELDS = { letting_date: 1, date_checked: 1, expiry_date: 1 };
  var RTR_CONTACT_FIELDS = ["phone", "email", "letting_date", "responsibility", "additional_info", "has_right", "date_checked", "checked_by", "expiry_date"];

  function rtrCleanValue(v, field) {
    if (RTR_DATE_FIELDS[field]) {
      var iso = parseDate(v instanceof Date || typeof v === "number" ? v : cellText(v));
      return iso || cellText(v);
    }
    if (typeof v === "number" && Number.isInteger(v)) v = String(v);
    var s = cellText(v);
    if (field === "phone" && s.replace(/[0 ]/g, "") === "") return "";
    return s;
  }
  function rtrNormaliseRow(raw) {
    var out = {};
    Object.keys(raw).forEach(function (k) {
      var f = RTR_HEADER_MAP[norm(k)];
      if (f) out[f] = rtrCleanValue(raw[k], f);
    });
    if (out.phone) out.phone = fixPhone(out.phone);
    return out;
  }
  // Excel stores phone numbers as numbers and drops the leading 0 / +: put them back.
  function fixPhone(p) {
    var s = String(p).trim();
    if (/^7\d{9}$/.test(s)) return "0" + s;
    if (/^44\d{10}$/.test(s)) return "+" + s;
    return s;
  }
  function samePhone(a, b) {
    var d = function (x) { return String(x || "").replace(/\D/g, "").replace(/^44/, "").replace(/^0/, ""); };
    return d(a) === d(b);
  }

  function findHeaderRow(rows2d, test) {
    for (var i = 0; i < Math.min(rows2d.length, 15); i++) {
      if (test((rows2d[i] || []).map(function (h) { return norm(h); }))) return i;
    }
    return -1;
  }

  // Returns {items:[{status:'new'|'update'|'same'|'skip', fields, target, reason}]}
  function planRtrImport(section, records, rows2d) {
    var hi = findHeaderRow(rows2d, function (hs) {
      var mapped = hs.map(function (h) { return RTR_HEADER_MAP[h]; });
      return mapped.indexOf("name") >= 0 && mapped.indexOf("property") >= 0;
    });
    if (hi < 0) throw new Error("I couldn't find Tenant and Property headings in this file.");
    var byKey = {};
    records.forEach(function (r) { byKey[r.match_key] = r; });
    var seen = {}, items = [];
    rowsToObjects(rows2d, hi).forEach(function (raw) {
      var row = rtrNormaliseRow(raw);
      var name = (row.name || "").trim(), prop = simplifyAddress((row.property || "").trim());
      if (!name || !prop) { items.push({ status: "skip", fields: row, reason: "No tenant name or property." }); return; }
      var key = makeKey(section, { name: name, property: prop });
      if (seen[key]) return;
      seen[key] = 1;
      var target = byKey[key], how = "";
      if (!target) {
        // Same tenant written differently (e.g. without "Mr"/"Miss", or a small spelling difference)?
        var probe = { fields: { name: name, property: prop } }, best = null;
        records.forEach(function (r) {
          var c = compareRows(section, probe, r);
          if (c && c.score >= 0.86 && (!best || c.score > best.score)) best = { rec: r, score: c.score };
        });
        if (best) { target = best.rec; how = "Matched to " + (target.fields.name || "") + ". "; }
      }
      if (target) {
        // Never overwrite: only blank details are filled in; different values are listed and kept.
        var fills = {}, diffs = {};
        RTR_CONTACT_FIELDS.forEach(function (f) {
          var nv = row[f] || "", have = target.fields[f] || "";
          if (!nv) return;
          if (!have) fills[f] = nv;
          else if (f === "phone" ? !samePhone(nv, have) : norm(nv) !== norm(have)) diffs[f] = { from: have, to: nv };
        });
        var nf = Object.keys(fills).length, nd = Object.keys(diffs).length, why = [];
        if (nf) why.push("Fills in blank " + Object.keys(fills).map(function (f) { return f.replace(/_/g, " "); }).join(", ") + ".");
        if (nd) why.push("Different in the file (kept as they are unless you choose otherwise): " + Object.keys(diffs).map(function (f) {
          return f.replace(/_/g, " ") + " '" + diffs[f].from + "' → '" + diffs[f].to + "'"; }).join("; ") + ".");
        items.push({ status: nf ? "update" : nd ? "differs" : "same", target: target, changes: fills, diffs: diffs,
                     fields: row, reason: how + (why.join(" ") || "No changes.") });
      } else {
        var fields = { name: name, property: prop };
        RTR_CONTACT_FIELDS.forEach(function (f) { if (row[f]) fields[f] = row[f]; });
        items.push({ status: "new", fields: fields, key: key, reason: "New tenant." });
      }
    });
    return { items: items };
  }

  // ---- Landlord Insurance: 10ninety Property Insurance Alerts export
  var TEN90_ALIASES = {
    "id": "id", "reference": "reference", "address": "address", "keys": "keys",
    "landlord": "landlord", "landlord tel": "landlord_tel", "landlord email": "landlord_email",
    "tenant": "tenant", "tenant tel": "tenant_tel", "tenant email": "tenant_email",
    "service": "service", "expiry date": "expiry", "responsibility": "responsibility", "note": "note",
    "licence type": "licence_type", "license type": "licence_type", "licence notes": "licence_notes", "license notes": "licence_notes"
  };
  function parseTen90(rows2d) {
    var header = -1, cols = {};
    for (var i = 0; i < Math.min(rows2d.length, 15); i++) {
      var cand = {};
      (rows2d[i] || []).forEach(function (v, idx) { var k = TEN90_ALIASES[norm(v)]; if (k) cand[k] = idx; });
      if (["id", "reference", "address", "landlord", "expiry"].every(function (k) { return k in cand; })) {
        header = i; cols = cand; break;
      }
    }
    if (header < 0) throw new Error("This file doesn't look like a 10ninety Property Insurance Alerts export. " +
      "I couldn't find the Id, Reference, Address, Landlord and Expiry Date headings.");
    var out = [];
    for (var r = header + 1; r < rows2d.length; r++) {
      var row = rows2d[r] || [];
      var get = function (f) { var ix = cols[f]; return ix != null && ix < row.length ? row[ix] : ""; };
      var address = cellText(get("address"));
      if (!address) continue;
      var rec = { source_row: String(r + 1), address: address };
      Object.keys(TEN90_ALIASES).forEach(function (a) {
        var f = TEN90_ALIASES[a];
        if (f !== "address") rec[f] = f === "expiry" ? (parseDate(get(f)) || cellText(get(f))) : cellText(get(f));
      });
      out.push(rec);
    }
    if (!out.length) throw new Error("The export headings were recognised, but it contained no property rows with addresses.");
    return out;
  }

  var POSTCODE_RE = /\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i;
  function ascii(s) { return String(s || "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase(); }
  function addressParts(address) {
    var v = ascii(address);
    var m = v.match(POSTCODE_RE);
    var postcode = m ? m[1].replace(/\s+/g, "").toUpperCase() : "";
    var core = m ? v.slice(0, m.index) : v;
    core = core.replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
    return [postcode, core];
  }
  var UNIT_RE = /^(flat|apartment|apt|unit|suite|room)\s*[a-z0-9-]+$/i;
  function addressBase(address) {
    var t = ascii(address);
    var m = t.match(POSTCODE_RE);
    var before = m ? t.slice(0, m.index) : t;
    var segs = before.split(",").map(function (p) { return p.replace(/[^a-z0-9]+/g, " ").trim(); }).filter(Boolean);
    if (!segs.length) return ["", false];
    var hasUnit = UNIT_RE.test(segs[0]);
    var sel = (hasUnit && segs.length > 1 ? segs.slice(0, 2).join(" ") : segs[0]).replace(/\s+/g, " ").trim();
    if (hasUnit) sel = sel.replace(/^(flat|apartment|apt|unit|suite|room)\s*[a-z0-9-]+\s+/, "");
    return [sel, hasUnit];
  }
  function sameStreetDifferentNumber(a, b) {
    var w = function (v) { return v.trim().replace(/^\d+[a-z]?\s+/, ""); };
    return !!(a && b && a !== b && w(a) === w(b));
  }
  function prefixMatch(a, b) {
    if (!a || !b) return false;
    return a === b || a.indexOf(b + " ") === 0 || b.indexOf(a + " ") === 0;
  }
  // Same score as Python's difflib.SequenceMatcher(None, a, b).ratio()
  function seqRatio(a, b) {
    if (!a.length && !b.length) return 1;
    function longest(alo, ahi, blo, bhi) {
      var best = [alo, blo, 0], j2len = {};
      for (var i = alo; i < ahi; i++) {
        var nj = {};
        for (var j = blo; j < bhi; j++) {
          if (a[i] !== b[j]) continue;
          var k = (j2len[j - 1] || 0) + 1;
          nj[j] = k;
          if (k > best[2]) best = [i - k + 1, j - k + 1, k];
        }
        j2len = nj;
      }
      return best;
    }
    var matches = 0, queue = [[0, a.length, 0, b.length]];
    while (queue.length) {
      var q = queue.pop();
      var m = longest(q[0], q[1], q[2], q[3]);
      if (m[2]) {
        matches += m[2];
        if (q[0] < m[0] && q[2] < m[1]) queue.push([q[0], m[0], q[2], m[1]]);
        if (m[0] + m[2] < q[1] && m[1] + m[2] < q[3]) queue.push([m[0] + m[2], q[1], m[1] + m[2], q[3]]);
      }
    }
    return 2 * matches / (a.length + b.length);
  }
  function describe(rec) {
    return [rec.fields.email || "", rec.fields.company || "", rec.fields.property || ""].join(" | ");
  }

  // Same rules as the desktop Insurance Tracker: matched / new / review / duplicate.
  function planInsImport(section, records, rows2d) {
    var incoming = parseTen90(rows2d);
    var byId = {}, byRef = {};
    records.forEach(function (r) {
      var t = (r.meta && r.meta.tenninety) || {};
      if (norm(t.id)) (byId[norm(t.id)] = byId[norm(t.id)] || []).push(r);
      if (norm(t.reference)) (byRef[norm(t.reference)] = byRef[norm(t.reference)] || []).push(r);
    });
    var seenIds = {}, seenRefs = {}, reserved = {}, items = [];
    var taken = "Another row in this export already matched this tracker property.";
    incoming.forEach(function (row) {
      var eid = norm(row.id), ref = norm(row.reference);
      if ((eid && seenIds[eid]) || (ref && seenRefs[ref])) {
        items.push({ row: row, status: "duplicate", reason: "This 10ninety ID or property reference appears more than once in the same export." });
        return;
      }
      if (eid) seenIds[eid] = 1;
      if (ref) seenRefs[ref] = 1;
      var c = eid ? (byId[eid] || []) : [];
      if (c.length) {
        if (c.length === 1 && !reserved[c[0].id]) {
          reserved[c[0].id] = 1;
          items.push({ row: row, status: "matched", method: "10ninety ID", target: c[0], reason: "Exact 10ninety ID match." });
        } else if (c.length === 1) {
          items.push({ row: row, status: "review", reason: taken, cands: [c[0]] });
        } else {
          items.push({ row: row, status: "review", reason: "The 10ninety ID is attached to " + c.length + " existing tracker records.", candidates: c.map(describe), cands: c });
        }
        return;
      }
      c = ref ? (byRef[ref] || []) : [];
      if (c.length === 1) {
        if (reserved[c[0].id]) items.push({ row: row, status: "review", reason: taken, cands: [c[0]] });
        else {
          reserved[c[0].id] = 1;
          items.push({ row: row, status: "matched", method: "property reference", target: c[0], reason: "Exact 10ninety property-reference match." });
        }
        return;
      }
      if (c.length > 1) {
        items.push({ row: row, status: "review", reason: "The property reference is attached to " + c.length + " existing tracker records.", candidates: c.map(describe), cands: c });
        return;
      }
      var ip = addressParts(row.address), exact = [], possible = [];
      records.forEach(function (rec) {
        var cp = addressParts(rec.fields.property);
        if (ip[0] && cp[0] && ip[0] !== cp[0]) return;
        if (ip[0] && cp[0]) {
          var ib = addressBase(row.address), cb = addressBase(rec.fields.property);
          if (ib[0] && cb[0] && ib[0] === cb[0]) (ib[1] !== cb[1] ? possible : exact).push(rec);
          else if (prefixMatch(ip[1], cp[1])) exact.push(rec);
          else if (sameStreetDifferentNumber(ib[0], cb[0])) possible.push(rec);
          else if (ip[1] && cp[1] && seqRatio(ip[1], cp[1]) >= 0.68) possible.push(rec);
        } else if (!ip[0] && !cp[0] && ip[1] && ip[1] === cp[1]) {
          exact.push(rec);
        } else if (!!ip[0] !== !!cp[0]) {
          var ib2 = addressBase(row.address), cb2 = addressBase(rec.fields.property);
          if (ib2[0] && cb2[0] && prefixMatch(ib2[0], cb2[0])) possible.push(rec);
        }
      });
      if (exact.length === 1) {
        if (reserved[exact[0].id]) items.push({ row: row, status: "review", reason: taken, cands: [exact[0]] });
        else {
          reserved[exact[0].id] = 1;
          items.push({ row: row, status: "matched", method: "address + postcode", target: exact[0],
                       reason: "Unique address match. The existing landlord/company and your ticks will be kept." });
        }
      } else if (exact.length > 1) {
        items.push({ row: row, status: "review", reason: exact.length + " existing records have the same address. No duplicate will be created.", candidates: exact.map(describe), cands: exact });
      } else if (possible.length) {
        var uniq = {}; possible.forEach(function (p) { uniq[p.id] = p; });
        items.push({ row: row, status: "review", reason: "Similar existing address(es) share this postcode; needs a human check before deciding whether it is new.",
                     candidates: Object.keys(uniq).map(function (k) { return describe(uniq[k]); }), cands: Object.keys(uniq).map(function (k) { return uniq[k]; }) });
      } else {
        items.push({ row: row, status: "new", reason: "No existing record matched by 10ninety ID, reference or address." });
      }
    });
    return { items: items };
  }

  // What a matched/new insurance row changes. Never touches ticks, notes, folder,
  // landlord email or company of existing properties.
  var TEN90_META_FIELDS = ["id", "reference", "landlord", "landlord_email", "responsibility", "service", "note",
                           "keys", "landlord_tel", "tenant", "tenant_tel", "tenant_email"];
  function laterDate(a, b) { var re = /^\d{4}-\d{2}-\d{2}$/; return re.test(a || "") && re.test(b || "") && a > b; }
  // 10ninety already has an expiry well ahead (over 60 days) -> the work there is finished, so the row can be ticked Done.
  // Marks each import item: finish = the tick to add. Nothing is saved until the person clicks Import.
  function markFinished(section, items, today) {
    today = today || todayISO();
    var ec = expiryCols(section)[0], conf = section.confirmed_col, n = 0;
    if (!ec || !conf || stepIds(section).indexOf(conf) < 0) return 0;
    items.forEach(function (i) {
      var inc = i.row ? i.row.expiry : (i.fields || {})[ec.id], t = i.target;
      if (["matched", "new", "update", "differs", "same"].indexOf(i.status) < 0) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(inc || "")) return;
      var cur = t ? (t.fields || {})[ec.id] || "" : "";
      if (laterDate(cur, inc)) { i.reason = "10ninety has an earlier expiry (" + showDate(inc) + "); yours (" + showDate(cur) + ") is kept. " + (i.reason || ""); return; }
      if ((new Date(inc + "T00:00:00") - new Date(today + "T00:00:00")) / 86400000 <= 60) return;
      if (t && isNA(section, t)) return;
      i.wellInDate = true;
      if (t && stepValue(t, conf) === true && inc === cur) return;
      i.finish = { v: true, d: today }; n++;
      if (i.diffs && i.diffs[ec.id]) { i.changes = i.changes || {}; i.changes[ec.id] = inc; delete i.diffs[ec.id]; }
      if (t && (i.status === "same" || i.status === "differs")) i.status = "update";
      i.reason = "On 10ninety until " + showDate(inc) + ": will be ticked Done. " + (i.reason || "");
    });
    return n;
  }
  function insApply(item, existing, batchId, nowIso) {
    var row = item.row;
    var meta = JSON.parse(JSON.stringify((existing && existing.meta) || {}));
    var t = meta.tenninety = meta.tenninety || {};
    var oldId = cellText(t.id), newId = cellText(row.id);
    if (oldId && newId && oldId !== newId) {
      t.previous_ids = Array.isArray(t.previous_ids) ? t.previous_ids : [];
      if (t.previous_ids.indexOf(oldId) < 0) t.previous_ids.push(oldId);
    }
    TEN90_META_FIELDS.forEach(function (f) { t[f] = cellText(row[f]); });
    t.source_address = row.address;
    t.last_import_batch = batchId;
    t.last_import_date = nowIso.slice(0, 10);
    t.first_import_date = t.first_import_date || nowIso.slice(0, 10);
    t.last_import_expiry = row.expiry || "";
    t.expiry_changed_on_latest_import = false;
    var fields = {}, note = "";
    var incoming = row.expiry || "", current = existing ? (existing.fields.expiry || "") : "";
    if (laterDate(current, incoming)) note = "10ninety has an earlier expiry (" + showDate(incoming) + "); the tracker's " + showDate(current) + " was kept.";
    else if (incoming && incoming !== current) {
      if (current) {
        t.expiry_history = Array.isArray(t.expiry_history) ? t.expiry_history : [];
        t.expiry_history.push({ previous: current, "new": incoming, imported_on: nowIso.slice(0, 10), batch_id: batchId });
        note = "Expiry updated from " + showDate(current) + " to " + showDate(incoming) + ".";
      } else {
        note = "Expiry filled in from 10ninety: " + showDate(incoming) + ".";
      }
      fields.expiry = incoming;
      t.expiry_changed_on_latest_import = true;
      delete meta.due_again;   // a new expiry date from 10ninety means it has been renewed there
    }
    meta.last_seen_in_import = nowIso;
    if (!existing) {
      fields.property = simplifyAddress(row.address);
      if (fields.property !== String(row.address || "").trim()) meta.full_address = row.address;
      if (row.landlord_email) fields.email = row.landlord_email;
      if (row.landlord) fields.company = row.landlord;
    }
    // Licensing exports also carry the licence type and notes: fill them in when the tracker has none yet.
    var ef = (existing && existing.fields) || {};
    if (cellText(row.licence_type) && !ef.licence_type) fields.licence_type = cellText(row.licence_type);
    // Licence notes go into the row's Notes: added when 10ninety's note is new or has changed, never repeated or overwritten.
    var ln = cellText(row.licence_notes), lastLn = cellText(t.licence_notes_seen);
    var bare = function (x) { return String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); };   // spacing and line breaks don't make it a new note
    if (ln && ln !== lastLn && (bare(ln) ? bare(ef.notes).indexOf(bare(ln)) : String(ef.notes || "").indexOf(ln)) < 0) fields.notes = ef.notes ? ef.notes + "\n" + ln : ln;
    if (ln) t.licence_notes_seen = ln;
    return { fields: fields, meta: meta, note: note };
  }

  // ---- Any other section: headings matched to column names
  function planGenericImport(section, records, rows2d) {
    var cols = columnsOf(section);
    var byLabel = {};
    cols.forEach(function (c) { byLabel[norm(c.label)] = c; byLabel[norm(c.id)] = c; (c.aliases || []).forEach(function (x) { byLabel[norm(x)] = c; }); });
    var keys = section.key_cols && section.key_cols.length ? section.key_cols
      : cols.filter(function (c) { return c.kind === "key"; }).map(function (c) { return c.id; });
    var hi = findHeaderRow(rows2d, function (hs) {
      var hit = hs.map(function (h) { return byLabel[h]; }).filter(Boolean).map(function (c) { return c.id; });
      return keys.every(function (k) { return hit.indexOf(k) >= 0; });
    });
    if (hi < 0) {
      var names = keys.map(function (k) { var c = cols.filter(function (x) { return x.id === k; })[0]; return c ? c.label : k; });
      throw new Error("I couldn't find a heading row with " + names.join(" and ") + " in this file. " +
        "The headings need to match this section's column names.");
    }
    var byKey = {};
    records.forEach(function (r) { byKey[r.match_key] = r; });
    // Second way to match when names are written differently: a shared email address.
    var emailCols = cols.filter(function (c) { return c.kind !== "step" && /email/i.test(c.id + " " + c.label); }).map(function (c) { return c.id; });
    var emailsOf = function (fl) {
      var out = [];
      emailCols.forEach(function (id) { String(fl[id] || "").toLowerCase().split(/[;,\s]+/).forEach(function (x) { if (x.indexOf("@") > 0) out.push(x.trim()); }); });
      return out;
    };
    var byEmail = {};
    records.forEach(function (r) { emailsOf(r.fields || {}).forEach(function (em) { (byEmail[em] = byEmail[em] || []).push(r); }); });
    var seen = {}, items = [];
    rowsToObjects(rows2d, hi).forEach(function (raw) {
      var fields = {}, steps = {};
      Object.keys(raw).forEach(function (h) {
        var c = byLabel[norm(h)];
        if (!c || c.todo) return;
        var v = raw[h];
        if (c.kind === "step") {
          var iso = parseDate(v), t = norm(v);
          if (iso) steps[c.id] = { v: true, d: iso };
          else if (t === "n/a" || t === "na") steps[c.id] = { v: "na" };
          else if (t === "no") steps[c.id] = { v: "no" };
          else if (["yes", "y", "true", "done", "x", "✓"].indexOf(t) >= 0) steps[c.id] = { v: true, d: todayISO() };
        } else if (c.kind === "date") {
          var d = parseDate(v); if (d) fields[c.id] = d; else if (cellText(v)) fields[c.id] = cellText(v);
        } else if (cellText(v)) {
          fields[c.id] = cellText(v);
        }
      });
      if (fields.property) fields.property = simplifyAddress(fields.property);
      if (keys.some(function (k) { return !fields[k]; })) { items.push({ status: "skip", fields: fields, reason: "Missing " + keys.join(" / ") + "." }); return; }
      var key = makeKey(section, fields);
      if (seen[key]) return;
      seen[key] = 1;
      var target = byKey[key], how = "";
      if (!target && emailCols.length) {
        var found = [];
        emailsOf(fields).forEach(function (em) { (byEmail[em] || []).forEach(function (r) { if (found.indexOf(r) < 0) found.push(r); }); });
        if (found.length === 1) { target = found[0]; how = "Matched by email to " + keys.map(function (k) { return target.fields[k] || ""; }).join(" · ") + ". "; }
      }
      if (target) {
        // Never overwrite: only blank fields are filled. Values that differ are listed
        // separately and only applied if the person ticks "also replace different values".
        var fills = {}, diffs = {};
        Object.keys(fields).forEach(function (f) {
          var have = target.fields[f] || "";
          if (!have) fills[f] = fields[f];
          else if (keys.indexOf(f) < 0 && norm(fields[f]) !== norm(have)) diffs[f] = { from: have, to: fields[f] };
        });
        var label = function (f) { var c = cols.filter(function (x) { return x.id === f; })[0]; return c ? c.label : f; };
        var show = function (f, v) { var c = cols.filter(function (x) { return x.id === f; })[0]; return c && c.kind === "date" ? showDate(v) : v; };
        var nf = Object.keys(fills).length, nd = Object.keys(diffs).length;
        var why = [];
        if (nf) why.push("Fills in blank " + Object.keys(fills).map(label).join(", ") + ".");
        if (nd) why.push("Different in the file (kept as they are unless you choose otherwise): " +
          Object.keys(diffs).map(function (f) { return label(f) + " " + show(f, diffs[f].from) + " → " + show(f, diffs[f].to); }).join("; ") + ".");
        items.push({ status: nf ? "update" : nd ? "differs" : "same", target: target, changes: fills, diffs: diffs, fields: fields,
                     reason: how + (why.join(" ") || "No changes.") });
      } else {
        items.push({ status: "new", fields: fields, steps: steps, key: key, reason: "New row." });
      }
    });
    return { items: items };
  }

  // ------------------------------------------------------------------ old desktop files
  // Result: {columns, settings, rules:[], batches:[{tmp,label,source,created_at,stats}], records:[{..., batch_tmp}]}
  function stampToISO(stamp) {
    var m = String(stamp || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (!m) return null;
    return m[1] + "-" + m[2] + "-" + m[3] + "T" + (m[4] || "00") + ":" + (m[5] || "00") + ":" + (m[6] || "00");
  }
  function convertSteps(statuses, dates) {
    var out = {};
    Object.keys(statuses || {}).forEach(function (id) {
      var v = statuses[id];
      if (v === true || v === "na") {
        var s = { v: v === "na" ? "na" : true };
        var d = parseDate((dates || {})[id]);
        if (d && s.v === true) s.d = d;
        out[id] = s;
      }
    });
    Object.keys(dates || {}).forEach(function (id) {   // a date with no tick still means it happened
      if (!out[id] && parseDate(dates[id])) out[id] = { v: true, d: parseDate(dates[id]) };
    });
    return out;
  }
  function convertColumns(cols) {
    return (cols || []).map(function (c) {
      var kind = c.kind === "locked_text" ? "key" : c.kind === "status" ? "step" : c.kind === "date" ? "date"
        : (c.id === "notes" ? "longtext" : "text");
      return { id: c.id, label: c.label || c.id, kind: kind, visible: c.visible !== false };
    });
  }
  function convertBatches(history) {
    return (history || []).map(function (b) {
      return { tmp: b.batch_id, source: b.source || "", label: b.label || (b.timestamp + " (" + (b.source || "") + ")"),
               created_at: stampToISO(b.timestamp), stats: b.total_rows != null ? {
                 total_rows: b.total_rows, matched: b.matched, "new": b["new"], review: b.review,
                 duplicates: b.duplicates, expiry_updates: b.expiry_updates } : {},
               rows_log: b.rows || [] };
    });
  }

  function convertOldRtr(data) {
    if (!data || typeof data.tenants !== "object") throw new Error("This isn't a Right to Rent tracker file (rtr_data.json).");
    var columns = convertColumns(data.columns);
    var ids = columns.map(function (c) { return c.id; });
    if (ids.indexOf("letting_date") < 0) columns.push({ id: "letting_date", label: "Letting Date", kind: "date", visible: false });
    if (ids.indexOf("additional_info") < 0) columns.push({ id: "additional_info", label: "Additional Info", kind: "text", visible: false });
    [["has_right", "Has Right?", "text"], ["date_checked", "Date Checked", "date"], ["checked_by", "Checked By", "text"], ["expiry_date", "Right to Rent Expiry", "date"]].forEach(function (x) {
      if (ids.indexOf(x[0]) < 0) columns.push({ id: x[0], label: x[1], kind: x[2], visible: true, warn: x[0] === "expiry_date" || undefined });
    });
    var textIds = columns.filter(function (c) { return c.kind !== "step"; }).map(function (c) { return c.id; });
    var section = { key_cols: ["name", "property"], columns: columns };
    var records = Object.keys(data.tenants).map(function (k) {
      var t = data.tenants[k], fields = {};
      textIds.forEach(function (id) {
        var v = id.indexOf("custom_") === 0 ? (t.custom_fields || {})[id] : t[id];
        if (id === "letting_date") v = parseDate(v) || cellText(v);
        if (cellText(v)) fields[id] = cellText(v);
      });
      Object.keys(t.custom_fields || {}).forEach(function (id) { if (cellText(t.custom_fields[id]) && !fields[id]) fields[id] = cellText(t.custom_fields[id]); });
      var meta = {};
      ["date_added", "last_seen_in_import", "last_import_source"].forEach(function (f) {
        if (t[f]) meta[f] = t[f];
      });
      ["has_right", "checked_by"].forEach(function (f) { if (cellText(t[f]) && !fields[f]) fields[f] = cellText(t[f]); });
      ["date_checked", "expiry_date"].forEach(function (f) { if (cellText(t[f]) && !fields[f]) fields[f] = parseDate(t[f]) || cellText(t[f]); });
      return { match_key: makeKey(section, fields), fields: fields, steps: convertSteps(t.statuses, t.status_dates),
               meta: meta, ignored: !!t.ignored_individually, is_new: !!t.new_in_last_import,
               batch_tmp: t.added_in_batch || null, created_at: stampToISO(t.date_added) };
    });
    return { columns: columns, key_cols: ["name", "property"], settings: data.settings || {},
             rules: (data.ignore_rules || []).map(function (r) { return { field: r.field, mode: r.mode || "contains", value: r.value, label: r.label || "" }; }),
             batches: convertBatches(data.import_history), records: records };
  }

  function convertOldIns(data) {
    if (!data || typeof data.properties !== "object") throw new Error("This isn't an Insurance tracker file (insurance_tracker_data.json).");
    var columns = convertColumns(data.columns);
    var section = { key_cols: ["property"], columns: columns };
    var restoredNo = 0;
    var records = Object.keys(data.properties).map(function (k) {
      var p = data.properties[k], fields = {};
      columns.forEach(function (c) {
        if (c.kind === "step") return;
        var v = c.id.indexOf("custom_") === 0 ? (p.custom_fields || {})[c.id] : p[c.id];
        if (c.kind === "date") v = parseDate(v) || cellText(v);
        if (cellText(v)) fields[c.id] = cellText(v);
      });
      Object.keys(p.custom_fields || {}).forEach(function (id) { if (cellText(p.custom_fields[id]) && !fields[id]) fields[id] = cellText(p.custom_fields[id]); });
      var meta = {};
      if (p.tenninety && Object.keys(p.tenninety).length) {
        meta.tenninety = JSON.parse(JSON.stringify(p.tenninety));
        var tn = meta.tenninety;
        if (tn.last_import_expiry) tn.last_import_expiry = parseDate(tn.last_import_expiry) || tn.last_import_expiry;
        (tn.expiry_history || []).forEach(function (h) {
          h.previous = parseDate(h.previous) || h.previous; h["new"] = parseDate(h["new"]) || h["new"];
        });
      }
      ["date_added", "last_seen_in_import", "original_fields", "legacy"].forEach(function (f) { if (p[f] != null) meta[f] = p[f]; });
      Object.keys(p).forEach(function (f) {   // keep anything else the old file had
        if (["statuses", "status_dates", "custom_fields", "tenninety", "ignored_individually", "new_in_last_import",
             "added_in_batch", "added_in_batch_label"].indexOf(f) >= 0) return;
        if (fields[f] == null && meta[f] == null && columns.every(function (c) { return c.id !== f; })) meta[f] = p[f];
      });
      var steps = convertSteps(p.statuses, p.status_dates);
      var prev = p.previous_tracker_fields || {};
      Object.keys(prev).forEach(function (id) {   // the desktop tracker dropped "No"; put it back if untouched since
        if (norm(prev[id]) === "no" && !steps[id] && (!p.statuses || p.statuses[id] === false || p.statuses[id] == null) && columns.some(function (c) { return c.id === id && c.kind === "step"; })) {
          steps[id] = { v: "no" };
          restoredNo++;
        }
      });
      return { match_key: makeKey(section, fields), fields: fields, steps: steps,
               meta: meta, ignored: !!p.ignored_individually, is_new: !!p.new_in_last_import,
               batch_tmp: p.added_in_batch || null, created_at: stampToISO(p.date_added) };
    });
    return { restoredNo: restoredNo, columns: columns, key_cols: ["property"], settings: data.settings || {},
             rules: (data.ignore_rules || []).map(function (r) { return { field: r.field, mode: r.mode || "contains", value: r.value, label: r.label || "" }; }),
             batches: convertBatches(data.import_history), records: records };
  }

  // For the summary panel: per step, how many are done, have an issue, or are waiting.
  // "Waiting" = not done yet, but the step before it is done (so it's ready to do).
  function stepSummary(section, recs) {
    var steps = columnsOf(section).filter(function (c) { return c.kind === "step" && !c.todo; });
    return steps.map(function (c, i) {
      var prev = i > 0 ? steps[i - 1].id : null;
      var out = { id: c.id, label: c.label, done: 0, no: 0, waiting: 0, notStarted: 0 };
      recs.forEach(function (r) {
        var v = stepValue(r, c.id);
        if (isDone(v)) out.done++;
        else if (v === "no") out.no++;
        else if (!skipped(section, r, c.id) && (!prev || isDone(stepValue(r, prev)) || skipped(section, r, prev))) out.waiting++;
        else out.notStarted++;
      });
      return out;
    });
  }
  function stepMatches(section, r, colId, kind) {
    var steps = stepIds(section), i = steps.indexOf(colId), v = stepValue(r, colId);
    if (kind === "done") return isDone(v);
    if (kind === "no") return v === "no";
    if (kind === "waiting") return !isDone(v) && v !== "no" && !skipped(section, r, colId) && (i <= 0 || isDone(stepValue(r, steps[i - 1])) || skipped(section, r, steps[i - 1]));
    return false;
  }

  // ------------------------------------------------------------------ possible duplicates
  var ABBR = { rd: "road", st: "street", str: "street", ave: "avenue", av: "avenue", ln: "lane", cres: "crescent", ct: "court", crt: "court",
               dr: "drive", pde: "parade", pl: "place", sq: "square", gdns: "gardens", gr: "grove", cl: "close", hse: "house", apt: "apartment",
               apts: "apartments", flt: "flat", bldg: "building", terr: "terrace", ter: "terrace", mt: "mount", rm: "room", no: "" };
  function addrInfo(s) {
    var v = ascii(s);
    var m = v.match(POSTCODE_RE);
    var pc = m ? m[1].replace(/\s+/g, "").toUpperCase() : "";
    var core = (m ? v.slice(0, m.index) + " " + v.slice(m.index + m[0].length) : v).replace(/[^a-z0-9]+/g, " ").trim();
    var toks = core.split(" ").filter(Boolean).map(function (w) { return w in ABBR ? ABBR[w] : w; }).filter(function (w) { return w && w !== "the"; });
    var marks = [];
    toks.forEach(function (w, i) {
      if (/^\d+[a-z]?$/.test(w)) marks.push(w);
      else if (/^(flat|apartment|unit|studio|room|garage|suite)$/.test(w) && toks[i + 1] && /^[a-z]$/.test(toks[i + 1])) marks.push("u" + toks[i + 1]);
    });
    var nums = marks.sort().join(",");
    return { pc: pc, core: toks.join(" "), nums: nums, toks: toks };
  }
  var TITLES = { mr: 1, mrs: 1, miss: 1, ms: 1, mx: 1, dr: 1, and: 1, ltd: 1, limited: 1, llp: 1, plc: 1, co: 1, company: 1, the: 1, uk: 1 };
  function nameToks(s) {
    return ascii(s).replace(/&/g, " ").replace(/[^a-z0-9]+/g, " ").split(" ").filter(function (w) { return w.length > 1 && !TITLES[w]; });
  }
  // Names: every word of the shorter name must appear (allowing small typos) in
  // the longer one, so "Shannon Payne" matches "Shannon Payne & Finlay Collins",
  // but Mr James Harrison and Mrs Jean Harrison (two tenants) don't.
  function nameSim(a, b) {
    var A = nameToks(a), B = nameToks(b);
    if (!A.length || !B.length) return 0;
    var S = A.length <= B.length ? A : B, L = S === A ? B : A;
    var hit = S.filter(function (w) { return L.some(function (x) { return x === w || (w.length > 3 && seqRatio(w, x) >= 0.85); }); }).length;
    var whole = seqRatio(A.join(" "), B.join(" "));
    if (whole >= 0.93) return whole;
    if (hit < S.length) return 0;
    return S.length >= 2 ? 0.9 : (L.length === 1 ? 0.9 : 0.6);
  }
  function addrSim(x, y) {
    if (x.pc && y.pc && x.pc !== y.pc) return 0;
    if (x.nums !== y.nums) return 0;
    if (!x.core || !y.core) return 0;
    return seqRatio(x.core, y.core);
  }
  function keyColsOf(section) {
    return section.key_cols && section.key_cols.length ? section.key_cols
      : columnsOf(section).filter(function (c) { return c.kind === "key"; }).map(function (c) { return c.id; });
  }
  // How alike two rows are (0-1), and why
  function compareRows(section, a, b) {
    var keys = keyColsOf(section), fa = a.fields || {}, fb = b.fields || {};
    var hasProp = keys.indexOf("property") >= 0, hasName = keys.indexOf("name") >= 0;
    if (hasProp) {
      var s = addrSim(addrInfo(fa.property), addrInfo(fb.property));
      if (s < 0.86) return null;
      if (hasName) {
        if (!norm(fa.name) || !norm(fb.name)) return null;   // no tenant yet: never taken for a person at the same address
        var n = nameSim(fa.name, fb.name);
        if (n < 0.5) return null;
        return { score: Math.min(s, n), why: "Same property, similar name" };
      }
      return { score: s, why: s >= 0.999 ? "Same address" : "Very similar address" };
    }
    var k = keys[0] || "name";
    var ns = nameSim(fa[k], fb[k]);
    if (ns < 0.85) return null;
    return { score: ns, why: "Very similar " + (k === "name" ? "name" : k) };
  }
  // Shorten an address to "flat/unit, building/street, POSTCODE", dropping area, town and county.
  // e.g. "242 Clock Face Road, Clock Face, St. Helens, Merseyside WA9 4LX" -> "242 Clock Face Road, WA9 4LX"
  var PC_END = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\s*$/i;
  var UNIT_START = /^(flat|apartment|apt|unit|studio|room|garage|block|suite|maisonette|plot)\b/i;
  function simplifyAddress(s) {
    var raw = String(s || "").replace(/\s+/g, " ").trim();
    if (!raw) return raw;
    var m = raw.match(PC_END);
    if (!m) return raw;                                   // no postcode: leave it alone
    var pc = (m[1] + " " + m[2]).toUpperCase();
    var parts = raw.slice(0, m.index).split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    if (!parts.length) return pc;
    var keep = [], i = 0;
    while (i < parts.length && UNIT_START.test(parts[i]) && !/\b(road|street|lane|avenue|drive|close|way|court|place|crescent|grove|terrace|walk)\b/i.test(parts[i].replace(UNIT_START, ""))) keep.push(parts[i++]);
    if (i < parts.length) keep.push(parts[i++]);           // the main line (house + street, or building name)
    while (i < parts.length && /^\d/.test(parts[i])) keep.push(parts[i++]);   // "Fusion 1, 18 Middlewood Street"
    return keep.join(", ") + ", " + pc;
  }

  // The AI ("meaning fingerprint") is good at spotting the same supplier written differently,
  // but it thinks Flat 1 and Flat 4 at one address are the same. So an AI suggestion only counts
  // if these strict checks also pass.
  var UNIT_WORDS = { flat: 1, apartment: 1, garage: 1, studio: 1, unit: 1, room: 1, suite: 1, shop: 1, office: 1, block: 1, land: 1, house: 1, store: 1 };
  function unitWords(ai) { return ai.toks.filter(function (w) { return UNIT_WORDS[w]; }).sort().join(","); }
  function aiGate(section, a, b, sim) {
    var keys = keyColsOf(section), fa = a.fields || {}, fb = b.fields || {};
    if (sim < 0.93) return null;
    if (tenantOptional(section) && (!norm(fa.name) || !norm(fb.name))) return null;
    if (keys.indexOf("property") >= 0) {
      var x = addrInfo(fa.property), y = addrInfo(fb.property);
      if (!x.core || !y.core || x.nums !== y.nums) return null;
      if (x.pc && y.pc && x.pc !== y.pc) return null;
      var ux = unitWords(x), uy = unitWords(y), flatOnly = /^(apartment|flat)$/;
      if (ux !== uy && !((!ux && flatOnly.test(uy)) || (!uy && flatOnly.test(ux)))) return null;
      if (keys.indexOf("name") >= 0 && nameSim(fa.name, fb.name) < 0.6) return null;
      return { score: sim, why: "AI: looks like the same " + (keys.indexOf("name") >= 0 ? "tenant" : "address") };
    }
    var k = keys[0] || "name", A = nameToks(fa[k]), B = nameToks(fb[k]);
    if (!A.length || !B.length) return null;
    var S = A.length <= B.length ? A : B, L = S === A ? B : A;
    var near = function (w, x) { return x === w || seqRatio(w, x) >= 0.8 || (w.length >= 3 && x.indexOf(w) === 0) || (x.length >= 3 && w.indexOf(x) === 0); };
    var joinedL = L.join("");
    if (!S.every(function (w) { return L.some(function (x) { return near(w, x); }) || (w.length >= 2 && joinedL.indexOf(w) >= 0); })) return null;
    return { score: sim, why: "AI: looks like the same " + (k === "name" ? "name" : k) + " written differently" };
  }
  function blockKeys(section, r) {
    var keys = keyColsOf(section), f = r.fields || {}, out = [];
    if (keys.indexOf("property") >= 0) {
      var ai = addrInfo(f.property);
      if (ai.pc) out.push("pc:" + ai.pc);
      var street = ai.toks.filter(function (w) { return !/^\d/.test(w) && w !== "flat" && w !== "apartment" && w !== "studio"; }).slice(0, 2).join(" ");
      if (street) out.push("st:" + ai.nums + ":" + street);
    } else {
      nameToks(f[keys[0] || "name"]).filter(function (w) { return w.length >= 3; }).forEach(function (w) { out.push("w:" + w); });
    }
    return out;
  }
  function notDupes(a, b) {
    var x = (a.meta && a.meta.not_dupe_of) || [], y = (b.meta && b.meta.not_dupe_of) || [];
    return x.indexOf(b.id) >= 0 || y.indexOf(a.id) >= 0;
  }
  function findDuplicates(section, recs) {
    var blocks = {}, seen = {}, out = [];
    recs.forEach(function (r) { blockKeys(section, r).forEach(function (k) { (blocks[k] = blocks[k] || []).push(r); }); });
    Object.keys(blocks).forEach(function (k) {
      var b = blocks[k];
      if (b.length > 60) return;  // a very common word: not useful for matching
      for (var i = 0; i < b.length; i++) for (var j = i + 1; j < b.length; j++) {
        var a = b[i], c = b[j], pk = a.id < c.id ? a.id + c.id : c.id + a.id;
        if (seen[pk]) continue;
        seen[pk] = 1;
        if (notDupes(a, c)) continue;
        var m = compareRows(section, a, c);
        if (m) out.push({ a: a, b: c, score: m.score, why: m.why });
      }
    });
    return out.sort(function (x, y) { return y.score - x.score; });
  }
  // Best existing match for a row about to be imported (or null)
  function similarTo(section, recs, fields) {
    var probe = { id: "_new", fields: fields }, keys = blockKeys(section, probe), best = null;
    recs.forEach(function (r) {
      var rk = blockKeys(section, r);
      if (!rk.some(function (k) { return keys.indexOf(k) >= 0; })) return;
      var m = compareRows(section, probe, r);
      if (m && (!best || m.score > best.score)) best = { rec: r, score: m.score, why: m.why };
    });
    return best;
  }


  // ================================================================== emails & chasing
  // Which steps are "we emailed them" steps, which mean "they've replied", who to write to.
  var SEND_RE = /(e-?mail|request|follow(ed|s)?.?up|chased?|chaser|reminder)/i;
  var NOT_SEND_RE = /(received|confirm|done|saved|copied|entered|escalat|checked|added|reply|replied|need|missing|no email)/i;
  function emailPlan(section) {
    var cols = columnsOf(section), set = (section.settings && section.settings.email) || {};
    var steps = cols.filter(function (c) { return c.kind === "step" && !c.todo; });
    var has = function (id) { return steps.some(function (c) { return c.id === id; }); };
    var send = Array.isArray(set.send_steps) && set.send_steps.length ? set.send_steps.filter(has)
      : steps.filter(function (c) { return SEND_RE.test(c.label) && !NOT_SEND_RE.test(c.label); }).map(function (c) { return c.id; });
    var escalate = set.escalate_step && has(set.escalate_step) ? set.escalate_step
      : (steps.filter(function (c) { return /escalat/i.test(c.label); })[0] || {}).id || null;
    // Ticks that don't mean "they replied" (e.g. "Need email address") are listed in skip_steps.
    var skip = Array.isArray(set.skip_steps) ? set.skip_steps : steps.filter(function (c) { return /need|missing|no email/i.test(c.label); }).map(function (c) { return c.id; });
    var stop = steps.filter(function (c) { return send.indexOf(c.id) < 0 && c.id !== escalate && skip.indexOf(c.id) < 0; }).map(function (c) { return c.id; });
    var emailCols = cols.filter(function (c) { return c.kind !== "step" && /e-?mail/i.test(c.id + " " + c.label); });
    var to = set.to_col && cols.some(function (c) { return c.id === set.to_col; }) ? set.to_col : (emailCols[0] || {}).id || null;
    var pick = function (re) { return (cols.filter(function (c) { return c.kind !== "step" && c.kind !== "date" && re.test(c.label) && !/e-?mail|phone|tel/i.test(c.label); })[0] || {}).id || null; };
    var nameCol = set.name_col || pick(/contact/i) || pick(/tenant/i) || pick(/landlord|company/i) || pick(/name|supplier/i);
    var every = set.every_days != null && set.every_days !== "" ? Math.max(1, +set.every_days || 7) : 7;
    var multi = steps.filter(function (c) { return c.multi && send.indexOf(c.id) >= 0; }).map(function (c) { return c.id; });
    return { send: send, multi: multi, stop: stop, escalate: escalate, to: to, nameCol: nameCol, every: every,
             group: section.import_preset === "ins_10ninety" || !!set.group, enabled: !!to && set.off !== true };
  }
  // How many times a repeating step (Followed up) has been done: its log, or 1 for a plain tick.
  function followLog(rec, id) {
    var st = (rec.steps || {})[id];
    if (!st || st.v !== true) return [];
    if (Array.isArray(st.log) && st.log.length) return st.log;
    return [{ d: st.d || null }];
  }
  function followCount(rec, id) { return followLog(rec, id).length; }
  function stepOn(rec, id) { var st = (rec.steps || {})[id]; return !!(st && (st.v === true || st.v === "na")); }
  function dayDiff(fromIso, toIso) { return Math.round((new Date(toIso + "T00:00:00") - new Date(fromIso + "T00:00:00")) / 86400000); }
  // Where a row is in the chasing: replied / new (never emailed) / due / waiting / escalate / escalated
  function chaseState(section, rec, plan, today) {
    plan = plan || emailPlan(section); today = today || todayISO();
    if (noTenant(section, rec)) return { state: "replied" };   // nobody to write to yet
    if (isNA(section, rec)) return { state: "replied" };   // nothing needed, so nobody to chase
    if (plan.stop.some(function (id) { return stepOn(rec, id); })) {
      // Finished before, but the expiry date has passed -> needs a renewal email
      if (isExpired(section, rec, today)) {
        // Renewal emails are only noted (the steps stay as they are until you start the renewal yourself).
        var exp = expiryCols(section).map(function (c) { return (rec.fields || {})[c.id]; }).filter(function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || "") && v < today; }).sort().pop();
        var rm = ((rec.meta && rec.meta.emails) || []).filter(function (e) { return e.d && e.d >= exp; }).map(function (e) { return e.d; }).sort();
        if (!rm.length) return { state: "expired", next: plan.send[0] || null, count: 0, last: null };
        var rs = dayDiff(rm[rm.length - 1], today);
        return { state: rs >= plan.every ? "expired" : "waiting", renewal: true, next: plan.send[0] || null, count: rm.length, last: rm[rm.length - 1], since: rs, dueIn: Math.max(0, plan.every - rs) };
      }
      return { state: "replied" };
    }
    if (plan.send[0] && skipped(section, rec, plan.send[0])) return { state: "replied" };   // asking was skipped and the row has moved on
    var round = (rec.meta && rec.meta.renewal) || 1;
    var mails = ((rec.meta && rec.meta.emails) || []).filter(function (e) { return (e.round || 1) === round; });
    var sent = plan.send.filter(function (id) { return stepOn(rec, id); });
    var dates = sent.map(function (id) { return (rec.steps[id] || {}).d; }).concat(mails.map(function (e) { return e.d; }))
      .filter(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || ""); }).sort();
    var last = dates[dates.length - 1] || null;
    var multiId = (plan.multi || [])[0] || null;
    var sentN = sent.reduce(function (n, id) { return n + (plan.multi && plan.multi.indexOf(id) >= 0 ? followCount(rec, id) : 1); }, 0);
    var count = Math.max(sentN, mails.length);
    // A "repeating" step (e.g. Followed up) is the next step again and again once the others are done.
    var next = plan.send.filter(function (id) { return !stepOn(rec, id); })[0] || (multiId && stepOn(rec, plan.send[0]) ? multiId : null);
    if (!count) return { state: "new", next: next, count: 0, last: null };
    var since = last ? dayDiff(last, today) : null;
    var due = since == null || since >= plan.every;
    if (!next && plan.escalate) {
      if (stepOn(rec, plan.escalate)) return { state: "escalated", count: count, last: last, since: since };
      return { state: due ? "escalate" : "waiting", next: null, escalateNext: true, count: count, last: last, since: since, dueIn: due ? 0 : plan.every - since };
    }
    return { state: due ? "due" : "waiting", next: next, count: count, last: last, since: since, dueIn: due ? 0 : plan.every - since };
  }

  // ---- filling in a template
  var COMPANY_RE = /\b(ltd|limited|llp|plc|council|homes|housing|properties|property|group|trust|services|lettings|association|estates?|investments?|holdings|management|solutions|projects?|partners|inc|co|supplies|supply|electrical|electrics|electricity|electric|plumbing|heating|windows|roofing|building|builders|cleaning|clearances?|locksmiths?|maintenance|repairs|construction|contractors?|gas|drainage|drains|glazing|appliances|scaffolding|decorating|decorators|flooring|security|fire|pest|carpets|kitchens|plastering|joinery|landscaping|gardens?|waste|removals|agency|consultancy|bros|brothers|son|sons|uk)\b\.?/i;
  var TITLE_WORD = /^(mr|mrs|miss|ms|mx|dr|prof|sir|rev)\.?$/i;
  function personFirstName(v) {
    v = String(v || "").trim().replace(/\s+/g, " ");
    if (!v) return "";
    var inner = v.match(/\(([^)]*[a-z][^)]*)\)/i);                                    // "ASHCO (Mr Yidel Kahan)" -> the person in brackets
    if (inner && !COMPANY_RE.test(inner[1]) && (TITLE_WORD.test(inner[1].trim().split(" ")[0]) || inner[1].trim().split(" ").length >= 2)) return personFirstName(inner[1]);
    v = v.replace(/\s*\([^)]*\)\s*/g, " ").trim();
    if (COMPANY_RE.test(v)) return "Sir or Madam";
    if (/\b[A-Z]{2,4}\b/.test(v) && !/^(MR|MRS|MS|MISS|DR)\b/.test(v) && v !== v.toUpperCase()) return "Sir or Madam";   // "JRB Electricity"
    var words = v.split(" "), title = "";
    if (words.length === 1) return "Sir or Madam";
    while (words.length && TITLE_WORD.test(words[0])) { title = title || words[0].replace(/\.$/, ""); words.shift(); }
    if (!words.length) return v;
    if (/(&|\band\b)/i.test(v) && words.length >= 3) return words.slice(0, -1).join(" ");     // "John & Jane Smith" -> "John & Jane"
    var first = words[0];
    var cap = function (w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); };
    if (first.replace(/\./g, "").length <= 1 || words.length === 1) return title ? cap(title) + " " + cap(words[words.length - 1]) : cap(first);
    return /^[A-Z]+$/.test(first) ? cap(first) : first;
  }
  function htmlEsc(v) { return String(v == null ? "" : v).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function addMonths(iso, n) {
    var m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m) return "";
    var y = +m[1], mo = +m[2] - 1 + n, d = +m[3];
    y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12;
    var last = new Date(y, mo + 1, 0).getDate();
    return toISO(y, mo + 1, Math.min(d, last));
  }
  function addDays(iso, n) { var d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return toISO(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  function joinList(a) { a = a.filter(Boolean); return a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a[a.length - 1] : (a[0] || ""); }
  // The fields a template can use, for one row or a group of rows (same landlord).
  function mailFields(section, recs, me, plan) {
    plan = plan || emailPlan(section);
    var cols = columnsOf(section), first = recs[0] || { fields: {}, steps: {} }, today = todayISO();
    var f = {};
    cols.forEach(function (c) {
      var vals = recs.map(function (r) {
        if (c.kind === "step") { var st = (r.steps || {})[c.id]; return st && st.d ? showDate(st.d) : ""; }
        var v = (r.fields || {})[c.id] || ""; return c.kind === "date" ? showDate(v) : String(v);
      });
      var uniq = vals.filter(function (v, i) { return v && vals.indexOf(v) === i; });
      f[c.label.toLowerCase()] = c.kind === "key" || c.id === "property" ? joinList(uniq) : (uniq[0] || "");
    });
    var keyCols = cols.filter(function (c) { return c.kind === "key"; });
    var expCol = expiryCols(section)[0] || cols.filter(function (c) { return c.kind === "date"; })[0];
    var propCol = cols.filter(function (c) { return c.id === "property"; })[0] || keyCols[0];
    var nm = plan.nameCol ? ((first.fields || {})[plan.nameCol] || "") : "";
    f["name"] = f["name"] || nm;
    f["first name"] = personFirstName(nm) || "Sir or Madam";
    f["my name"] = (me && me.name) || "";
    f["my email"] = (me && me.email) || "";
    f["today"] = showDate(today);
    f["property count"] = String(recs.length);
    f["property summary"] = recs.length === 1 ? (propCol ? (first.fields || {})[propCol.id] || "" : "") : recs.length + " properties";
    var items = recs.map(function (r) {
      var p = propCol ? (r.fields || {})[propCol.id] || "" : "";
      var e = expCol ? (r.fields || {})[expCol.id] : "";
      return "<li>" + htmlEsc(p) + (e ? " &ndash; " + htmlEsc(expCol.label.replace(/^policy\s+/i, "").toLowerCase()) + " " + htmlEsc(showDate(e)) : "") + "</li>";
    });
    f["__properties_html"] = "<ul>" + items.join("") + "</ul>";
    f["__count"] = recs.length;
    f["__today_iso"] = today;
    return f;
  }
  function fillTemplate(tpl, f, signatureHtml, asText) {
    tpl = String(tpl || "");
    // {{#Field}} shown only when the field has a value {{/Field}}
    tpl = tpl.replace(/\{\{\s*#\s*([^}]+?)\s*\}\}([\s\S]*?)\{\{\s*\/\s*\1\s*\}\}/gi, function (m, k, inner) { return f[k.toLowerCase().trim()] ? inner : ""; });
    var out = tpl.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (m, k) {
      var key = k.toLowerCase().replace(/&nbsp;| /g, " ").replace(/\s+/g, " ").trim();
      var pl = key.match(/^([^|]+)\|([^|]+)$/);                       // {{property|properties}}
      if (pl) return f.__count === 1 ? k.split("|")[0].trim() : k.split("|")[1].trim();
      var nd = key.match(/^in (\d+) days?$/);
      if (nd) return showDate(addDays(f.__today_iso, +nd[1]));
      if (key === "signature") return asText ? "" : "\u0000SIG\u0000";
      if (key === "properties") return asText ? "" : f.__properties_html;
      return key in f ? (asText ? f[key] : htmlEsc(f[key])) : m;
    });
    if (asText) return out;
    var sig = signatureHtml || "";
    if (out.indexOf("\u0000SIG\u0000") >= 0) out = out.split("\u0000SIG\u0000").join(sig);
    else if (sig) out += "<br>" + sig;
    return out;
  }
  // A .eml file Outlook opens as a ready-to-send draft (X-Unsent), keeping all the formatting.
  function b64utf8(str) {
    var bytes = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(str) : Buffer.from(str, "utf8");
    var bin = ""; for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return typeof btoa !== "undefined" ? btoa(bin) : Buffer.from(bin, "binary").toString("base64");
  }
  function buildEml(o) {
    var html = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt">' + o.html + "</body></html>";
    var hdr = function (v) { return /^[\x20-\x7e]*$/.test(v) ? v : "=?UTF-8?B?" + b64utf8(v) + "?="; };
    var lines = ["X-Unsent: 1", "To: " + (o.to || []).join(", ")];
    if (o.cc && o.cc.length) lines.push("Cc: " + o.cc.join(", "));
    lines.push("Subject: " + hdr(o.subject || ""), "MIME-Version: 1.0", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "");
    var b = b64utf8(html).replace(/.{1,76}/g, function (x) { return x + "\r\n"; });
    return lines.join("\r\n") + "\r\n" + b;
  }
  function splitEmails(v) {
    return String(v || "").split(/[;,\s\/]+/).map(function (e) { return e.trim().replace(/^<|>$/g, ""); }).filter(function (e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); });
  }

  var Core = {
    norm: norm, cellText: cellText, parseDate: parseDate, showDate: showDate, todayISO: todayISO,
    columnsOf: columnsOf, stepIds: stepIds, makeKey: makeKey, slugId: slugId,
    stepValue: stepValue, nextStepState: nextStepState, todoCol: todoCol, todoItems: todoItems, todoLeft: todoLeft, todoState: todoState, todoText: todoText, skipped: skipped, isDone: isDone, stepSummary: stepSummary, PROGRESS_COLORS: PROGRESS_COLORS, EXPIRED_COLOR: EXPIRED_COLOR, isExpired: isExpired, laterDate: laterDate, dueAgain: dueAgain, needsRenewal: needsRenewal, runsOutSoon: runsOutSoon, renewalPatch: renewalPatch, lastStepDate: lastStepDate, progressBand: progressBand, progressIds: progressIds,
    ruleMatches: ruleMatches, matchingRules: matchingRules, isIgnored: isIgnored, isEnded: isEnded,
    rowsToObjects: rowsToObjects, planRtrImport: planRtrImport, planInsImport: planInsImport,
    insApply: insApply, planGenericImport: planGenericImport, parseTen90: parseTen90, seqRatio: seqRatio,
    stepMatches: stepMatches, convertOldRtr: convertOldRtr, findDuplicates: findDuplicates, similarTo: similarTo, compareRows: compareRows, aiGate: aiGate, addrInfo: addrInfo, simplifyAddress: simplifyAddress, convertOldIns: convertOldIns,
    emailPlan: emailPlan, addMonths: addMonths, isFinished: isFinished, stageOf: stageOf, tenantOptional: tenantOptional, noTenant: noTenant, askIds: askIds, expiryCols: expiryCols, UK_PASSPORT_EXPIRY: UK_PASSPORT_EXPIRY, isUKPassport: isUKPassport, markFinished: markFinished, isNA: isNA, progressGroup: progressGroup, isReceipt: isReceipt, chaseState: chaseState, followLog: followLog, followCount: followCount, mailFields: mailFields, fillTemplate: fillTemplate, buildEml: buildEml, splitEmails: splitEmails, personFirstName: personFirstName, stepOn: stepOn
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Core;
  else root.Core = Core;
})(this);
