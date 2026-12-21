/* Dépenses — appli personnelle, tout reste sur le téléphone. */
(function () {
  "use strict";

  /* =========================================================
     1. DONNÉES (gardées dans le téléphone avec localStorage)
     ========================================================= */
  var STORAGE_KEY = "depenses.v1";

  function defaultData() {
    return {
      version: 1,
      operations: [],   // { id, type: "depense"|"entree", description, montant, monnaie: "USD"|"FC", taux, date (ISO) }
      achats: [],       // { id, nom, prix (nombre ou null), monnaie, fait }
      reglages: {
        taux: 2800,          // FC pour 1 $
        monnaieTotaux: "USD",
        monnaieSaisie: "FC",
        derniereSauvegarde: null
      }
    };
  }

  function cleanData(raw) {
    // Vérifie et nettoie des données (venant du téléphone ou d'un fichier).
    if (!raw || typeof raw !== "object") throw new Error("format");
    var d = defaultData();
    var r = raw.reglages || {};
    var taux = Number(r.taux);
    d.reglages.taux = taux > 0 ? taux : 2800;
    d.reglages.monnaieTotaux = r.monnaieTotaux === "FC" ? "FC" : "USD";
    d.reglages.monnaieSaisie = r.monnaieSaisie === "USD" ? "USD" : "FC";
    d.reglages.derniereSauvegarde = typeof r.derniereSauvegarde === "string" ? r.derniereSauvegarde : null;

    if (!Array.isArray(raw.operations) || !Array.isArray(raw.achats)) throw new Error("format");
    raw.operations.forEach(function (o) {
      if (!o) return;
      var m = Number(o.montant), t = Number(o.taux), dt = new Date(o.date);
      if (!(m > 0) || !(t > 0) || isNaN(dt.getTime())) return;
      d.operations.push({
        id: String(o.id || newId()),
        type: o.type === "entree" ? "entree" : "depense",
        description: String(o.description || (o.type === "entree" ? "Entrée" : "Dépense")).slice(0, 80),
        montant: m,
        monnaie: o.monnaie === "USD" ? "USD" : "FC",
        taux: t,
        date: dt.toISOString()
      });
    });
    raw.achats.forEach(function (a) {
      if (!a || !a.nom) return;
      var p = a.prix === null || a.prix === undefined || a.prix === "" ? null : Number(a.prix);
      d.achats.push({
        id: String(a.id || newId()),
        nom: String(a.nom).slice(0, 80),
        prix: p > 0 ? p : null,
        monnaie: a.monnaie === "USD" ? "USD" : "FC",
        fait: !!a.fait
      });
    });
    return d;
  }

  function load() {
    try {
      var txt = localStorage.getItem(STORAGE_KEY);
      if (!txt) return defaultData();
      return cleanData(JSON.parse(txt));
    } catch (e) {
      return defaultData();
    }
  }

  var data = load();

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      toast("Attention : impossible d'enregistrer (mémoire pleine ?)");
    }
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* =========================================================
     2. FORMATS : 12 600 FC  et  3,50 $
     ========================================================= */
  var MINUS = "\u2212"; // vrai signe moins « − »

  function groupThousands(intStr) {
    // espace normale entre les milliers (pas l'espace fine)
    return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  }

  function signOf(n, sign) {
    if (!sign) return "";
    if (n < 0) return MINUS;
    if (sign === "always" && n > 0) return "+";
    return "";
  }

  function fmtFC(n, sign) {
    var r = Math.round(n);
    if (r === 0) r = 0; // évite « −0 »
    return signOf(r, sign) + groupThousands(String(Math.abs(r))) + " FC";
  }

  function fmtUSD(n, sign) {
    var cents = Math.round(n * 100);
    if (cents === 0) cents = 0;
    var abs = Math.abs(cents);
    var ent = Math.floor(abs / 100), dec = abs % 100;
    return signOf(cents, sign) + groupThousands(String(ent)) + "," + (dec < 10 ? "0" : "") + dec + " $";
  }

  function fmt(n, cur, sign) {
    return cur === "USD" ? fmtUSD(n, sign) : fmtFC(n, sign);
  }

  function parseAmount(str) {
    // accepte « 12 600 », « 3,50 », « 3.50 »
    if (str === null || str === undefined) return NaN;
    var s = String(str).replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
    if (!/^\d*\.?\d*$/.test(s) || s === "" || s === ".") return NaN;
    return parseFloat(s);
  }

  /* =========================================================
     3. CALCULS
     ========================================================= */
  // Conversion avec le taux ENREGISTRÉ dans l'opération (jamais le taux actuel)
  function toUSD(op) { return op.monnaie === "USD" ? op.montant : op.montant / op.taux; }
  function toFC(op) { return op.monnaie === "FC" ? op.montant : op.montant * op.taux; }
  function convert(op, cur) { return cur === "USD" ? toUSD(op) : toFC(op); }

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

  // Semaine = du lundi au dimanche. Mois = mois du calendrier. offset : 0 = actuel, −1 = précédent…
  function periodRange(kind, ref, offset) {
    offset = offset || 0;
    if (kind === "month") {
      var s = new Date(ref.getFullYear(), ref.getMonth() + offset, 1);
      return { start: s, end: new Date(s.getFullYear(), s.getMonth() + 1, 1) };
    }
    var day = startOfDay(ref);
    var monday = addDays(day, -((day.getDay() + 6) % 7) + 7 * offset);
    return { start: monday, end: addDays(monday, 7) };
  }

  function dayRange(ref) { var s = startOfDay(ref); return { start: s, end: addDays(s, 1) }; }

  function inRange(op, range) {
    var t = new Date(op.date).getTime();
    return t >= range.start.getTime() && t < range.end.getTime();
  }

  // Totaux séparés $ / FC + total converti, pour un type et une période
  function totals(ops, type, range, convCur) {
    var res = { USD: 0, FC: 0, conv: 0, count: 0 };
    ops.forEach(function (op) {
      if (op.type !== type || !inRange(op, range)) return;
      res[op.monnaie] += op.montant;
      res.conv += convert(op, convCur);
      res.count++;
    });
    return res;
  }

  /* =========================================================
     4. DATES EN FRANÇAIS
     ========================================================= */
  var JOURS_COURTS = ["DIM", "LUN", "MAR", "MER", "JEU", "VEN", "SAM"];
  var JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  var MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  var MOIS_COURTS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function hhmm(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  function periodLabel(kind, range) {
    if (kind === "month") return cap(MOIS[range.start.getMonth()]) + " " + range.start.getFullYear();
    var a = range.start, b = addDays(range.end, -1);
    var left = "Du lun. " + a.getDate() + (a.getMonth() !== b.getMonth() ? " " + MOIS_COURTS[a.getMonth()] : "");
    if (a.getFullYear() !== b.getFullYear()) left += " " + a.getFullYear();
    return left + " au dim. " + b.getDate() + " " + MOIS_COURTS[b.getMonth()] + " " + b.getFullYear();
  }

  function fullDate(d) {
    return cap(JOURS[d.getDay()]) + " " + d.getDate() + " " + MOIS[d.getMonth()] + " " + d.getFullYear() + " à " + hhmm(d);
  }

  /* =========================================================
     5. OUTILS D'AFFICHAGE
     ========================================================= */
  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  var toastTimer = null;
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2600);
  }

  function setSeg(segEl, attr, value) {
    Array.prototype.forEach.call(segEl.querySelectorAll("button"), function (b) {
      var on = b.getAttribute(attr) === value;
      b.classList.toggle("on", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
      b.setAttribute("role", "radio");
    });
  }
  function getSeg(segEl, attr) {
    var b = segEl.querySelector("button.on");
    return b ? b.getAttribute(attr) : null;
  }
  function bindSeg(segEl, attr, onChange) {
    segEl.addEventListener("click", function (ev) {
      var b = ev.target.closest("button");
      if (!b) return;
      setSeg(segEl, attr, b.getAttribute(attr));
      if (onChange) onChange(b.getAttribute(attr));
    });
  }

  function opRow(op, now) {
    var d = new Date(op.date);
    var li = el("li", "op");
    li.dataset.id = op.id;
    li.setAttribute("role", "button");
    li.tabIndex = 0;
    var when = el("div", "op-when" + (sameDay(d, now) ? " today" : ""));
    when.appendChild(el("div", "d", JOURS_COURTS[d.getDay()] + " " + d.getDate()));
    when.appendChild(el("div", "h", hhmm(d)));
    li.appendChild(when);
    li.appendChild(el("div", "op-desc", op.description));
    var isIn = op.type === "entree";
    li.appendChild(el("div", "op-amt" + (isIn ? " in" : ""), (isIn ? "+" : "") + fmt(op.montant, op.monnaie)));
    return li;
  }

  function sortedOps(type) {
    return data.operations
      .filter(function (o) { return o.type === type; })
      .sort(function (a, b) { return b.date < a.date ? -1 : b.date > a.date ? 1 : 0; });
  }

  function rateText() { return "taux 1 $ = " + groupThousands(String(Math.round(data.reglages.taux * 100) / 100).replace(".", ",")) + " FC"; }

  /* =========================================================
     6. ÉCRAN JOURNAL
     ========================================================= */
  function renderJournal() {
    var now = new Date();
    var cur = data.reglages.monnaieTotaux;
    $("n-date").textContent = JOURS_COURTS[now.getDay()] + ". " + now.getDate() + " " + MOIS_COURTS[now.getMonth()].toUpperCase().replace(".", "");
    $("j-date").textContent = JOURS_COURTS[now.getDay()] + ". " + now.getDate() + " " + MOIS_COURTS[now.getMonth()].toUpperCase().replace(".", "") ;
    var t = totals(data.operations, "depense", dayRange(now), cur);
    $("j-usd").textContent = fmtUSD(-t.USD, true);
    $("j-fc").textContent = fmtFC(-t.FC, true);
    $("j-foot").textContent = t.count === 0
      ? "Rien dépensé aujourd'hui · " + rateText()
      : "≈ " + fmt(-t.conv, cur, true) + " en tout · " + rateText();

    var list = $("j-list");
    list.textContent = "";
    var ops = sortedOps("depense");
    ops.forEach(function (op) { list.appendChild(opRow(op, now)); });
    $("j-empty").hidden = ops.length > 0;
  }

  function submitOp(type, descEl, amountEl, segEl, hintEl, defaultHint) {
    var montant = parseAmount(amountEl.value);
    var monnaie = getSeg(segEl, "data-cur") || "FC";
    if (!(montant > 0)) {
      amountEl.classList.add("error");
      hintEl.textContent = "Écris un montant (par exemple 5000 ou 3,50).";
      hintEl.classList.add("warn");
      amountEl.focus();
      return;
    }
    if (monnaie === "FC") montant = Math.round(montant);
    else montant = Math.round(montant * 100) / 100;
    if (!(montant > 0)) { amountEl.classList.add("error"); amountEl.focus(); return; }

    data.operations.push({
      id: newId(),
      type: type,
      description: descEl.value.trim() || (type === "entree" ? "Entrée" : "Dépense"),
      montant: montant,
      monnaie: monnaie,
      taux: data.reglages.taux,
      date: new Date().toISOString()
    });
    save();
    descEl.value = "";
    amountEl.value = "";
    amountEl.classList.remove("error");
    hintEl.textContent = defaultHint;
    hintEl.classList.remove("warn");
    setSeg(segEl, "data-cur", data.reglages.monnaieSaisie);
    renderAll();
    toast(type === "entree" ? "Entrée notée ✓" : "Dépense notée ✓");
    if (document.activeElement) document.activeElement.blur();
  }

  /* =========================================================
     7. ÉCRAN TOTAUX
     ========================================================= */
  var tKind = "week";
  var tOffset = 0;

  function fillDetail(node, usd, fc) {
    node.textContent = "";
    node.appendChild(el("span", "nowrap", fmtUSD(usd, "always")));
    node.appendChild(document.createTextNode(" | "));
    node.appendChild(el("span", "nowrap", fmtFC(fc, "always")));
  }

  function renderTotaux() {
    var now = new Date();
    var cur = data.reglages.monnaieTotaux;
    var range = periodRange(tKind, now, tOffset);
    setSeg($("t-kind"), "data-kind", tKind);
    $("t-label").textContent = tKind === "week" ? "Dépenses de la semaine" : "Dépenses du mois";

    var dep = totals(data.operations, "depense", range, cur);
    $("t-usd").textContent = fmtUSD(-dep.USD, true);
    $("t-fc").textContent = fmtFC(-dep.FC, true);
    $("t-foot").textContent = periodLabel(tKind, range) + " · ≈ " + fmt(-dep.conv, cur, true) + " en tout";
    $("t-next").disabled = tOffset >= 0;

    // Entrées et reste : TOUT depuis le début (pas par semaine ni par mois)
    var all = { start: new Date(0), end: new Date(8.64e15) };
    var ent = totals(data.operations, "entree", all, cur);
    var depAll = totals(data.operations, "depense", all, cur);
    $("t-in-conv").textContent = "≈ " + fmt(ent.conv, cur, "always");
    fillDetail($("t-in-detail"), ent.USD, ent.FC);
    $("t-left-conv").textContent = "≈ " + fmt(ent.conv - depAll.conv, cur, "always");
    fillDetail($("t-left-detail"), ent.USD - depAll.USD, ent.FC - depAll.FC);

    var list = $("e-list");
    list.textContent = "";
    var ops = sortedOps("entree");
    ops.forEach(function (op) { list.appendChild(opRow(op, now)); });
    $("e-empty").hidden = ops.length > 0;
  }

  /* =========================================================
     8. ÉCRAN À ACHETER
     ========================================================= */
  function renderAchats() {
    var todo = data.achats.filter(function (a) { return !a.fait; });
    var done = data.achats.filter(function (a) { return a.fait; });
    $("a-count").textContent = todo.length + (todo.length > 1 ? " achats" : " achat");

    var list = $("a-list");
    list.textContent = "";
    todo.forEach(function (a) { list.appendChild(buyRow(a)); });
    $("a-empty").hidden = todo.length > 0;

    var dl = $("a-done");
    dl.textContent = "";
    done.forEach(function (a) { dl.appendChild(buyRow(a)); });
    $("a-done-wrap").hidden = done.length === 0;
  }

  function buyRow(a) {
    var li = el("li", "buy" + (a.fait ? " done" : ""));
    li.dataset.id = a.id;
    var nameWrap = el("div", "buy-name");
    nameWrap.dataset.action = "open";
    nameWrap.appendChild(el("span", "buy-sub", a.nom));
    if (a.fait) {
      var note = el("button", "buy-note", "NOTER LA DÉPENSE →");
      note.type = "button";
      note.dataset.action = "note";
      nameWrap.appendChild(note);
    }
    li.appendChild(nameWrap);
    if (a.prix) li.appendChild(el("span", "buy-price", "≈ " + fmt(a.prix, a.monnaie)));
    var chk = el("button", "check" + (a.fait ? " on" : ""), a.fait ? "✓" : "");
    chk.type = "button";
    chk.dataset.action = "toggle";
    chk.setAttribute("aria-label", a.fait ? "Décocher " + a.nom : "Cocher " + a.nom);
    li.appendChild(chk);
    if (a.fait) {
      var del = el("button", "icon-del", "✕");
      del.type = "button";
      del.dataset.action = "delete";
      del.setAttribute("aria-label", "Supprimer " + a.nom);
      li.appendChild(del);
    }
    return li;
  }

  /* =========================================================
     9. ÉCRAN RÉGLAGES
     ========================================================= */
  function renderReglages() {
    var r = data.reglages;
    var input = $("r-rate");
    if (document.activeElement !== input) {
      input.value = groupThousands(String(r.taux).replace(".", ","));
      input.classList.remove("error");
    }
    $("r-example").textContent = "Exemple : 10 000 FC ≈ " + fmtUSD(10000 / r.taux);
    setSeg($("r-total-cur"), "data-cur", r.monnaieTotaux);
    setSeg($("r-input-cur"), "data-cur", r.monnaieSaisie);
    $("r-backup-info").textContent = r.derniereSauvegarde
      ? "Dernière sauvegarde : " + fullDate(new Date(r.derniereSauvegarde))
      : "Aucune sauvegarde pour l'instant.";
  }

  function backup() {
    var now = new Date();
    data.reglages.derniereSauvegarde = now.toISOString();
    save();
    var copy = JSON.parse(JSON.stringify(data));
    copy.app = "depenses";
    copy.exporteLe = now.toISOString();
    var blob = new Blob([JSON.stringify(copy, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "depenses-sauvegarde-" + now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()) + "-" + pad(now.getHours()) + "h" + pad(now.getMinutes()) + ".json";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
    renderReglages();
    toast("Sauvegarde téléchargée ✓");
  }

  function restoreFromFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try {
        parsed = cleanData(JSON.parse(reader.result));
      } catch (e) {
        openSheet(function (body) {
          body.appendChild(el("h3", null, "Fichier non reconnu"));
          body.appendChild(el("p", "msg", "Ce fichier n'est pas une sauvegarde de l'appli Dépenses."));
          var st = el("div", "stack");
          st.appendChild(sheetBtn("OK", "btn-wide", closeSheet));
          body.appendChild(st);
        });
        return;
      }
      var nOps = parsed.operations.length, nAch = parsed.achats.length;
      openSheet(function (body) {
        body.appendChild(el("h3", null, "Tout remplacer ?"));
        body.appendChild(el("p", "msg", "Le fichier contient " + nOps + " opération" + (nOps > 1 ? "s" : "") + " et " + nAch + " achat" + (nAch > 1 ? "s" : "") + "."));
        body.appendChild(el("p", "sheet-meta", "Toutes les données actuelles de ce téléphone seront remplacées. On ne peut pas annuler."));
        var st = el("div", "stack");
        st.appendChild(sheetBtn("Oui, tout remplacer", "btn-wide btn-danger", function () {
          data = parsed;
          save();
          closeSheet();
          renderAll();
          toast("Sauvegarde restaurée ✓");
        }));
        st.appendChild(sheetBtn("Annuler", "btn-wide btn-ghost", closeSheet));
        body.appendChild(st);
      });
    };
    reader.readAsText(file);
  }

  /* =========================================================
     10. PANNEAU DU BAS (modifier / supprimer)
     ========================================================= */
  function openSheet(build) {
    var body = $("sheet-body");
    body.textContent = "";
    build(body);
    $("sheet").hidden = false;
  }
  function closeSheet() { $("sheet").hidden = true; $("sheet-body").textContent = ""; }
  function sheetBtn(label, cls, fn) {
    var b = el("button", cls, label);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }

  function openOpSheet(id) {
    var op = data.operations.find(function (o) { return o.id === id; });
    if (!op) return;
    var d = new Date(op.date);
    var isIn = op.type === "entree";
    openSheet(function (body) {
      var h = el("h3", null, op.description);
      h.id = "sheet-title";
      body.appendChild(h);
      body.appendChild(el("p", "sheet-meta", (isIn ? "+" : "") + fmt(op.montant, op.monnaie) + " · " + fullDate(d) + " · taux 1 $ = " + groupThousands(String(op.taux).replace(".", ",")) + " FC"));
      var st = el("div", "stack");
      st.appendChild(sheetBtn("Modifier", "btn-wide", function () { openEditSheet(op); }));
      st.appendChild(sheetBtn("Supprimer", "btn-wide btn-ghost", function () { openDeleteSheet(op); }));
      st.appendChild(sheetBtn("Fermer", "btn-wide btn-ghost", closeSheet));
      body.appendChild(st);
    });
  }

  function openEditSheet(op) {
    var isIn = op.type === "entree";
    openSheet(function (body) {
      var h = el("h3", null, isIn ? "Modifier l'entrée" : "Modifier la dépense");
      h.id = "sheet-title";
      body.appendChild(h);
      body.appendChild(el("p", "sheet-meta", "Notée le " + fullDate(new Date(op.date)) + ". Le taux de ce jour-là est gardé."));
      var desc = el("input", "field");
      desc.type = "text"; desc.maxLength = 80; desc.value = op.description;
      desc.setAttribute("aria-label", "Description");
      body.appendChild(desc);
      var row = el("div", "dock-row");
      var amt = el("input", "field field-amount");
      amt.type = "text"; amt.inputMode = "decimal";
      amt.value = op.monnaie === "FC" ? String(op.montant) : String(op.montant).replace(".", ",");
      amt.setAttribute("aria-label", "Montant");
      var seg = el("div", "seg seg-sm");
      ["FC", "USD"].forEach(function (c) {
        var b = el("button", null, c === "USD" ? "$" : "FC");
        b.type = "button"; b.setAttribute("data-cur", c);
        seg.appendChild(b);
      });
      setSeg(seg, "data-cur", op.monnaie);
      bindSeg(seg, "data-cur");
      row.appendChild(amt); row.appendChild(seg);
      body.appendChild(row);
      var err = el("p", "hint warn", "");
      body.appendChild(err);
      var st = el("div", "stack");
      st.appendChild(sheetBtn("Enregistrer", "btn-wide", function () {
        var m = parseAmount(amt.value);
        var c = getSeg(seg, "data-cur");
        if (c === "FC") m = Math.round(m); else m = Math.round(m * 100) / 100;
        if (!(m > 0)) { amt.classList.add("error"); err.textContent = "Écris un montant valable."; return; }
        op.description = desc.value.trim() || (isIn ? "Entrée" : "Dépense");
        op.montant = m;
        op.monnaie = c;
        save();
        closeSheet();
        renderAll();
        toast("Modifié ✓");
      }));
      st.appendChild(sheetBtn("Annuler", "btn-wide btn-ghost", closeSheet));
      body.appendChild(st);
    });
  }

  function openDeleteSheet(op) {
    openSheet(function (body) {
      var h = el("h3", null, "Supprimer ?");
      h.id = "sheet-title";
      body.appendChild(h);
      body.appendChild(el("p", "msg", "« " + op.description + " » — " + fmt(op.montant, op.monnaie)));
      body.appendChild(el("p", "sheet-meta", "Cette opération sera effacée pour de bon."));
      var st = el("div", "stack");
      st.appendChild(sheetBtn("Oui, supprimer", "btn-wide btn-danger", function () {
        data.operations = data.operations.filter(function (o) { return o.id !== op.id; });
        save();
        closeSheet();
        renderAll();
        toast("Supprimé");
      }));
      st.appendChild(sheetBtn("Annuler", "btn-wide btn-ghost", closeSheet));
      body.appendChild(st);
    });
  }

  function openAchatDeleteSheet(a) {
    openSheet(function (body) {
      var h = el("h3", null, "Supprimer cet achat ?");
      h.id = "sheet-title";
      body.appendChild(h);
      body.appendChild(el("p", "msg", "« " + a.nom + " »"));
      var st = el("div", "stack");
      st.appendChild(sheetBtn("Oui, supprimer", "btn-wide btn-danger", function () {
        data.achats = data.achats.filter(function (x) { return x.id !== a.id; });
        save(); closeSheet(); renderAchats(); toast("Supprimé");
      }));
      st.appendChild(sheetBtn("Annuler", "btn-wide btn-ghost", closeSheet));
      body.appendChild(st);
    });
  }

  /* =========================================================
     11. NAVIGATION
     ========================================================= */
  var current = "noter";
  function showTab(name) {
    current = name;
    Array.prototype.forEach.call(document.querySelectorAll(".screen"), function (s) {
      s.hidden = s.dataset.screen !== name;
    });
    Array.prototype.forEach.call(document.querySelectorAll(".tabs button"), function (b) {
      var on = b.dataset.tab === name;
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    if (name === "totaux") tOffset = 0;
    renderAll();
    window.scrollTo(0, 0);
  }

  function renderAll() {
    renderJournal();
    renderTotaux();
    renderAchats();
    renderReglages();
  }

  /* =========================================================
     12. BRANCHEMENTS
     ========================================================= */
  function init() {
    // Onglets
    document.querySelector(".tabs").addEventListener("click", function (ev) {
      var b = ev.target.closest("button");
      if (b) showTab(b.dataset.tab);
    });

    // Journal
    setSeg($("j-cur"), "data-cur", data.reglages.monnaieSaisie);
    bindSeg($("j-cur"), "data-cur");
    var jHint = "Le jour et l'heure sont ajoutés tout seuls.";
    $("j-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      submitOp("depense", $("j-desc"), $("j-amount"), $("j-cur"), $("j-hint"), jHint);
    });
    $("j-desc").addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); $("j-amount").focus(); }
    });
    $("j-amount").addEventListener("input", function () { this.classList.remove("error"); });
    $("j-list").addEventListener("click", function (ev) {
      var li = ev.target.closest(".op");
      if (li) openOpSheet(li.dataset.id);
    });

    // Totaux
    bindSeg($("t-kind"), "data-kind", function (k) { tKind = k; tOffset = 0; renderTotaux(); });
    $("t-prev").addEventListener("click", function () { tOffset--; renderTotaux(); });
    $("t-next").addEventListener("click", function () { if (tOffset < 0) { tOffset++; renderTotaux(); } });
    setSeg($("e-cur"), "data-cur", data.reglages.monnaieSaisie);
    bindSeg($("e-cur"), "data-cur");
    $("e-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      submitOp("entree", $("e-desc"), $("e-amount"), $("e-cur"), $("e-hint"), jHint);
    });
    $("e-desc").addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); $("e-amount").focus(); }
    });
    $("e-amount").addEventListener("input", function () { this.classList.remove("error"); });
    $("e-list").addEventListener("click", function (ev) {
      var li = ev.target.closest(".op");
      if (li) openOpSheet(li.dataset.id);
    });

    // À acheter
    setSeg($("a-cur"), "data-cur", data.reglages.monnaieSaisie);
    bindSeg($("a-cur"), "data-cur");
    $("a-toggle-price").addEventListener("click", function () {
      var row = $("a-price-row");
      row.hidden = !row.hidden;
      this.textContent = row.hidden ? "+ prix estimé (si tu veux)" : "− pas de prix";
      if (row.hidden) $("a-price").value = ""; else $("a-price").focus();
    });
    $("a-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var nom = $("a-name").value.trim();
      if (!nom) { $("a-name").classList.add("error"); $("a-name").focus(); return; }
      var cur = getSeg($("a-cur"), "data-cur") || "FC";
      var p = parseAmount($("a-price").value);
      var prix = null;
      if (!$("a-price-row").hidden && p > 0) prix = cur === "FC" ? Math.round(p) : Math.round(p * 100) / 100;
      data.achats.push({ id: newId(), nom: nom, prix: prix, monnaie: cur, fait: false });
      save();
      $("a-name").value = "";
      $("a-price").value = "";
      $("a-name").classList.remove("error");
      renderAchats();
      toast("Ajouté à la liste ✓");
    });
    $("a-name").addEventListener("input", function () { this.classList.remove("error"); });
    function achatClick(ev) {
      var btn = ev.target.closest("[data-action]");
      var li = ev.target.closest(".buy");
      if (!btn || !li) return;
      var a = data.achats.find(function (x) { return x.id === li.dataset.id; });
      if (!a) return;
      var action = btn.dataset.action;
      if (action === "toggle") {
        a.fait = !a.fait; save(); renderAchats();
      } else if (action === "note") {
        showTab("noter");
        $("j-desc").value = a.nom;
        $("j-amount").focus();
        toast("Tape le vrai montant");
      } else if (action === "delete" || action === "open") {
        openAchatDeleteSheet(a);
      }
    }
    $("a-list").addEventListener("click", achatClick);
    $("a-done").addEventListener("click", achatClick);

    // Réglages
    $("r-rate").addEventListener("input", function () {
      var v = parseAmount(this.value);
      if (v > 0) {
        data.reglages.taux = Math.round(v * 100) / 100;
        this.classList.remove("error");
        save();
        renderJournal();
        renderReglages();
      } else {
        this.classList.add("error");
      }
    });
    $("r-rate").addEventListener("blur", function () { renderReglages(); });
    bindSeg($("r-total-cur"), "data-cur", function (c) { data.reglages.monnaieTotaux = c; save(); renderAll(); });
    bindSeg($("r-input-cur"), "data-cur", function (c) {
      data.reglages.monnaieSaisie = c; save();
      setSeg($("j-cur"), "data-cur", c);
      setSeg($("e-cur"), "data-cur", c);
      setSeg($("a-cur"), "data-cur", c);
    });
    $("r-backup").addEventListener("click", backup);
    $("r-restore").addEventListener("click", function () { $("r-file").click(); });
    $("r-file").addEventListener("change", function () {
      if (this.files && this.files[0]) restoreFromFile(this.files[0]);
      this.value = "";
    });

    // Panneau : fermer en touchant le fond
    $("sheet").addEventListener("click", function (ev) { if (ev.target === this) closeSheet(); });
    document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") closeSheet(); });

    // Mise à jour quand on revient sur l'appli (la date peut avoir changé)
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { data = load(); renderAll(); }
    });

    renderAll();
    askPersistence();
    registerSW();
  }

  // Demande au navigateur de ne pas effacer les données
  function askPersistence() {
    if (!navigator.storage || !navigator.storage.persist) return;
    navigator.storage.persisted().then(function (already) {
      return already || navigator.storage.persist();
    }).then(function (ok) {
      $("r-storage").textContent = ok
        ? "Tes données restent sur ce téléphone (stockage protégé ✓)."
        : "Tes données restent sur ce téléphone. Pense à faire une sauvegarde de temps en temps.";
    }).catch(function () {});
  }

  function registerSW() {
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  }

  // Petites fonctions exposées pour les tests de calcul
  window.Depenses = {
    fmtFC: fmtFC, fmtUSD: fmtUSD, parseAmount: parseAmount,
    periodRange: periodRange, totals: totals, periodLabel: periodLabel
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
