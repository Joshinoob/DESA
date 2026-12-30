(function () {
  const app = document.getElementById("app");
  // Schutz vor einer komplett weißen Seite, falls eine der Daten-/Logik-Dateien nicht
  // geladen wurde (z.B. Netzwerkfehler, Adblocker, CDN-/Hosting-Hiccup) – ohne diesen
  // Check würde der Zugriff auf window.SRS/.FLASHCARDS weiter unten eine ungefangene
  // TypeError werfen und die App bricht ab, bevor überhaupt etwas gerendert wurde.
  if (!window.SRS || !window.CURRICULUM || !window.FLASHCARDS || !window.MCQ) {
    if (app) {
      app.innerHTML =
        '<main class="container narrow"><h1>Laden fehlgeschlagen</h1>' +
        '<p class="muted">Ein Teil der App konnte nicht geladen werden (z.B. wegen einer unterbrochenen Internetverbindung beim ersten Laden). Bitte lade die Seite neu.</p>' +
        '<button class="btn btn-primary" onclick="location.reload()">Seite neu laden</button></main>';
    }
    return;
  }
  const CURRICULUM = window.CURRICULUM;
  const FLASHCARDS = window.FLASHCARDS;
  const MCQ = window.MCQ;
  const ALGORITHMS = window.ALGORITHMS || [];
  const TABLES = window.TABLES || [];
  const SOE_SCENARIOS = window.SOE_SCENARIOS || [];
  const PAPER = window.PAPER || [];
  let progress = window.SRS.loadProgress();

  // Einmaliger Reset (genau einmal pro Gerät): Die 7 Spezial-Vertiefungen wurden beim Einführen
  // der durchgehenden Kapitel-Kette teils schon mit abgehakt, obwohl sie noch nicht bewusst gelernt
  // wurden. Hier werden genau diese – sofern aktuell als „verstanden“ markiert – wieder auf „offen“
  // gesetzt, damit sie normal durchgearbeitet werden können. Andere Kapitel bleiben unberührt.
  (function resetSpezialVertiefung7() {
    const FLAG = "desa_reset_spezial7_v1";
    try { if (localStorage.getItem(FLAG)) return; } catch (e) { return; }
    const keys = ["herz/ekg-infarkt", "herz/lebensalter", "lunge/umwelt", "lunge/lebensalter", "saeurebasen/stewart", "niere/lebensalter", "gehirn/schutz"];
    try {
      const gelesen = window.SRS.loadLearnedSpezial();
      keys.forEach(function (k) { if (gelesen.indexOf(k) !== -1) window.SRS.toggleLearnedSpezial(k); });
      localStorage.setItem(FLAG, "1");
    } catch (e) { /* Speicher blockiert – dann bleibt der Stand unverändert */ }
  })();

  // Prüft, ob localStorage tatsächlich funktioniert (nicht nur vorhanden ist) —
  // in Safari im privaten Modus oder mit "Cookies blockieren" wirft setItem einen
  // Fehler, oder Werte werden gar nicht erst persistiert. srs.js schluckt solche
  // Fehler bewusst (kein Absturz), damit hier sichtbar wird, dass NICHTS gespeichert
  // wird, statt dass es unbemerkt bleibt.
  function storageWorks() {
    try {
      const key = "__desa_storage_test__";
      localStorage.setItem(key, "1");
      const ok = localStorage.getItem(key) === "1";
      localStorage.removeItem(key);
      return ok;
    } catch (e) {
      return false;
    }
  }
  const STORAGE_OK = storageWorks();

  function moduleById(id) {
    // Fallback-Objekt statt undefined: verhindert einen Absturz (z.B. beim Lesen von
    // .title in renderLearnCard/renderTestQuestion/renderFocusPage), falls eine Karte/
    // Frage künftig ein Modul referenziert, das nicht mehr existiert (z.B. nach Umbenennen
    // einer Modul-ID im Rahmen eines Content-Updates).
    return CURRICULUM.find(function (m) { return m.id === id; }) || { id: id, title: id, subtopics: [] };
  }
  function subtopicTitle(moduleId, subtopicId) {
    const m = moduleById(moduleId);
    if (!m) return subtopicId;
    const s = m.subtopics.find(function (s) { return s.id === subtopicId; });
    return s ? s.title : subtopicId;
  }
  // div.textContent/innerHTML escaped zuverlässig &, < und > (als HTML-Textknoten-Inhalt),
  // NICHT aber " und ' — diese Funktion wird aber im ganzen Code auch innerhalb doppelt
  // gequoteter HTML-Attribute (data-*, aria-label) verwendet, wo ein wörtliches "
  // das Attribut vorzeitig beenden würde. Daher zusätzlich manuell ersetzen.
  // Abkürzungsverzeichnis (data/glossar.js): listet alle im Text vorkommenden
  // bekannten Abkürzungen mit Langform – Abkürzungen werden so immer einmal erklärt,
  // auch wenn eine Karte für sich allein gelernt wird.
  const GLOSSAR = window.GLOSSAR || {};
  const GLOSSAR_KEYS = Object.keys(GLOSSAR).sort(function (a, b) { return b.length - a.length; });
  const GLOSSAR_RE = GLOSSAR_KEYS.length ? new RegExp("(^|[^A-Za-zÄÖÜäöüß0-9₀-₉])(" + GLOSSAR_KEYS.map(function (k) { return k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|") + ")(?=$|[^A-Za-zÄÖÜäöüß0-9₀-₉²³⁺⁻])", "g") : null;
  function glossaryEntries(text) {
    if (!GLOSSAR_RE || !text) return [];
    const found = [];
    String(text).replace(GLOSSAR_RE, function (m, pre, abbr) {
      const long = GLOSSAR[abbr];
      if (found.every(function (f) { return f[0] !== abbr && f[1] !== long; })) found.push([abbr, long]);
      return m;
    });
    return found;
  }
  function glossaryHtml(text, cls) {
    const e = glossaryEntries(text);
    if (!e.length) return "";
    return '<div class="glossary-line ' + (cls || "") + '"><span class="glossary-title">Abkürzungen:</span> ' +
      e.map(function (x) { return "<span><strong>" + escapeHtml(x[0]) + "</strong> = " + escapeHtml(x[1]) + "</span>"; }).join(" · ") + "</div>";
  }

  // ---------- Abkürzungen im Fließtext ausschreiben ----------
  // Bei der ersten Nennung pro Absatz/Listenpunkt/Kartenseite folgt der Abkürzung die Langform
  // in Klammern: „ZVK (zentraler Venenkatheter)“. Diese Reihenfolge bleibt grammatisch richtig,
  // egal welcher Artikel davorsteht. Läuft automatisch für alles, was in #app gezeichnet wird.
  // Nicht ausgeschrieben: Alltagskürzel, Organisationen/Skalen-Namen und Formeln (Text mit = × ÷).
  const ABK_NICHT = ["EKG", "EEG", "OP", "MRT", "BMI", "CO", "IE", "NaCl", "Hb", "ICU", "IMC", "ITS", "ZVK", "HNO", "TEP", "SSW", "HWS", "BZ", "ATA",
    "AABB", "AAGBI", "ASA", "ASE", "ASRA", "AWMF", "BGH", "BTF", "CPOC", "DAS", "DGAI", "DGVS", "EMA",
    "ESAIC", "ESC", "ESICM", "ESRA", "ERC", "FDA", "KDIGO", "WHO", "NYHA", "MELD", "SOE", "ABCDE",
    "STOP-BANG", "AMPA", "A5", "ATLS", "APLS", "PLS", "NLS", "ERAS", "CAM", "CFS"];
  const ABK_KURZ = {}, ABK_VARIANTEN = {};
  GLOSSAR_KEYS.forEach(function (k) {
    if (ABK_NICHT.indexOf(k) !== -1) return;
    const kurz = GLOSSAR[k].replace(/\s*\([^)]*\)/g, "").split(" – ")[0].trim();
    if (!kurz || kurz.toLowerCase().indexOf(k.toLowerCase()) !== -1) return;
    ABK_KURZ[k] = kurz;
    // steht eine dieser Formen schon im Absatz, ist die Abkürzung dort bereits erklärt
    ABK_VARIANTEN[k] = [kurz].concat((GLOSSAR[k].match(/\(([^)]*)\)/g) || []).map(function (x) { return x.slice(1, -1); }))
      .map(function (x) { return x.toLowerCase(); }).filter(function (x) { return x.length > 3; });
  });
  // Lateinische Anatomie-Kürzel werden direkt ersetzt: „N. phrenicus“ → „Nervus phrenicus“
  const LATEIN = { N: "Nervus", Nn: "Nervi", M: "Musculus", Mm: "Musculi", A: "Arteria", Aa: "Arteriae", V: "Vena", Vv: "Venae", R: "Ramus", Rr: "Rami", Lig: "Ligamentum", Ligg: "Ligamenta" };
  const LATEIN_RE = /(^|[\s(\/„–])(Ligg|Lig|Nn|Mm|Aa|Vv|Rr|N|M|A|V|R)\.([ -])([a-z]{3,})/g;
  function lateinAus(text) {
    return text.replace(LATEIN_RE, function (m, vor, abk, trenn, wort) {
      // A./V./R. nur vor lateinischen Wörtern (schließt z.B. „i. d. R. bis“ oder „Typ A. und“ aus)
      if (/^[AVR]$/.test(abk) && !/(us|is|ae|a|um|i|os|es|ns|ex|ix)$/.test(wort)) return m;
      return vor + LATEIN[abk] + trenn + wort;
    });
  }
  const ABK_SKIP = "h1,h2,h3,h4,h5,svg,figure,button,.btn,nav,input,textarea,select,option,code,.glossary-line,.abk-lang,.tagesleiste,.sw-fig,.badge,.chip,.no-abk";
  const ABK_BLOCK = "p,li,td,th,dd,dt,summary,blockquote,figcaption,label,.flashcard-front,.flashcard-back,.sw-kette-step,div";
  const abkBloecke = new WeakMap();
  // Ausgeschrieben wird dort, wo es ums Verstehen geht: Physiologie, Spezialwissen, Pharmakologie
  // und Medikamente. Klinische Alltagskürzel in Fällen, Szenarien usw. bleiben kurz.
  const ABK_MODULE = ["physiologie", "pharmakologie"];
  const ABK_ROUTEN = ["physiologie", "spezial", "spezial-organ", "spezial-kapitel", "drugs", "drug", "drug-quiz", "kurven", "kurven-quiz", "rechnen"];
  let abkKarten = null;
  function abkImBereich(el) {
    const k = el.closest("[data-card-id]");
    if (k) {
      if (!abkKarten) {
        abkKarten = {};
        (window.FLASHCARDS || []).concat(window.MCQ || []).forEach(function (c) { abkKarten[c.id] = !!c.spezialwissen || ABK_MODULE.indexOf(c.module) !== -1; });
      }
      const id = k.getAttribute("data-card-id");
      if (Object.prototype.hasOwnProperty.call(abkKarten, id)) return abkKarten[id];
    }
    const route = (location.hash || "").replace(/^#\//, "").split("/")[0];
    return ABK_ROUTEN.indexOf(route) !== -1;
  }
  function abkSchreibenIn(textNode) {
    const el = textNode.parentElement;
    if (!el || el.closest(ABK_SKIP) || !abkImBereich(el)) return;
    const roh = textNode.nodeValue;
    const text = lateinAus(roh);
    if (text !== roh) textNode.nodeValue = text;
    if (!GLOSSAR_RE || /[=×÷]/.test(text)) return;
    const block = el.closest(ABK_BLOCK) || el;
    let schon = abkBloecke.get(block);
    if (!schon) { schon = {}; abkBloecke.set(block, schon); }
    const blockText = (block.textContent || "").toLowerCase();
    const stellen = [];
    GLOSSAR_RE.lastIndex = 0;
    let m;
    while ((m = GLOSSAR_RE.exec(text))) {
      const abk = m[2], kurz = ABK_KURZ[abk];
      const start = m.index + m[1].length;
      let ende = start + abk.length;
      GLOSSAR_RE.lastIndex = ende;
      if (!kurz || schon[abk] || schon[kurz]) continue;
      if (ABK_VARIANTEN[abk].some(function (v) { return blockText.indexOf(v) !== -1; })) { schon[abk] = 1; continue; } // steht schon ausgeschrieben da
      // zusammengesetzte Wörter (ZVK-Anlage): Erklärung nach dem ganzen Wort
      const rest = text.slice(ende).match(/^[-‑/][^\s,.;:!?)\]]*/);
      if (rest) { ende += rest[0].length; GLOSSAR_RE.lastIndex = ende; }
      if (/^\s*\(/.test(text.slice(ende)) || /\(\s*$/.test(text.slice(0, start))) { schon[abk] = 1; continue; } // schon erklärt bzw. selbst die Klammer-Abkürzung
      schon[abk] = schon[kurz] = 1;
      stellen.push([ende, kurz]);
    }
    if (!stellen.length) return;
    const frag = document.createDocumentFragment();
    let pos = 0;
    stellen.forEach(function (st) {
      frag.appendChild(document.createTextNode(text.slice(pos, st[0])));
      const span = document.createElement("span");
      span.className = "abk-lang";
      span.textContent = " (" + st[1] + ")";
      frag.appendChild(span);
      pos = st[0];
    });
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    textNode.parentNode.replaceChild(frag, textNode);
  }
  function abkAusschreiben(root) {
    if (!root || !Object.keys(ABK_KURZ).length) return;
    if (root.nodeType === 3) { abkSchreibenIn(root); return; }
    if (root.nodeType !== 1 || (root.closest && root.closest(ABK_SKIP))) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) if (/[A-ZÄÖÜ]/.test(n.nodeValue)) nodes.push(n);
    nodes.forEach(abkSchreibenIn);
  }
  if (app && window.MutationObserver) {
    const abkObs = new MutationObserver(function (muts) {
      abkObs.disconnect();
      muts.forEach(function (mu) {
        if (mu.type === "characterData") abkAusschreiben(mu.target);
        else Array.prototype.forEach.call(mu.addedNodes, function (x) { if (x.isConnected) abkAusschreiben(x); });
      });
      abkObs.observe(app, { childList: true, subtree: true, characterData: true });
    });
    abkObs.observe(app, { childList: true, subtree: true, characterData: true });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML.split('"').join("&quot;").split("'").join("&#39;");
  }

  // Karten-/Erklärungstext mit denselben Markierungen wie im Spezialwissen:
  // **fett** und ==Kausalkette/Kernaussage== (gelb markiert). Erst escapen, dann ersetzen.
  function richText(str) {
    return escapeHtml(str || "")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/==(.+?)==/g, '<mark class="sw-key">$1</mark>');
  }

  // ---------- Leitlinienfassung ----------
  // Zeigt neutral, auf welcher (aktuell gültigen) Fassung eine Karte beruht (Daten: data/leitlinien_stand.js).
  const LEITLINIEN_STAND = window.LEITLINIEN_STAND || {};
  function standBadge(name) {
    if (!name) return "";
    const st = LEITLINIEN_STAND[name];
    const stand = st && typeof st.stand === "number" ? " · Fassung " + st.stand : "";
    const hinweis = st && st.hinweis ? " · " + escapeHtml(st.hinweis) : "";
    return '<div class="stand-badge stand-ok">Leitlinie: ' + escapeHtml(name) + stand + hinweis + "</div>";
  }

  // ---------- Fehler melden (nur lokal) ----------
  // Es gibt bewusst keinen Server: Meldungen werden im Browser gespeichert und können
  // auf der Seite "Meldungen" als Text kopiert bzw. als Datei exportiert werden.
  const REPORT_KEY = "desa_fehlermeldungen_v1";
  function loadReports() {
    try { return JSON.parse(localStorage.getItem(REPORT_KEY) || "[]"); } catch (e) { return []; }
  }
  function saveReports(list) {
    try { localStorage.setItem(REPORT_KEY, JSON.stringify(list)); return true; } catch (e) { return false; }
  }
  // Einmaliges Aufräumen (genau einmal pro Gerät): Alle bis zum Stichtag gemeldeten Fehler/Fragen
  // sind in den Karten/Kapiteln bereits abgearbeitet und werden beim nächsten Laden automatisch aus
  // der Meldungsliste entfernt. Neuere Meldungen (nach dem Stichtag) bleiben erhalten. Zum Abräumen
  // einer späteren Charge: FLAG-Version und Stichtag erhöhen.
  (function reportsAufraeumenEinmalig() {
    const FLAG = "desa_reports_cleanup_v4";
    const CUT = "2026-12-29T00:00:00.000Z";
    try { if (localStorage.getItem(FLAG)) return; } catch (e) { return; }
    try {
      const rest = loadReports().filter(function (r) { return !(r && r.datum && r.datum < CUT); });
      saveReports(rest);
      localStorage.setItem(FLAG, "1");
    } catch (e) { /* Speicher blockiert – dann bleibt die Liste unverändert */ }
  })();
  // Zu einer Meldung die betroffenen Karteikarten finden: direkte Karten-ID, ein Kapitel
  // ("kapitel:herz/determinanten" → alle Selbsttest-Karten des Kapitels) oder ein Fall.
  function meldungKarten(id) {
    if (!id) return [];
    const s = String(id);
    const direct = FLASHCARDS.filter(function (c) { return c.id === s; });
    if (direct.length) return direct;
    const mKap = s.match(/^kapitel:([a-z0-9-]+)\/([a-z0-9-]+)$/);
    if (mKap) return FLASHCARDS.filter(function (c) { return c.spezialwissen === mKap[1] && c.kapitel === mKap[2]; });
    return [];
  }
  // Gemeldete Karten bald wieder vorschlagen (ohne erarbeiteten Fortschritt zu löschen).
  function meldungKartenSoon(id) {
    meldungKarten(id).forEach(function (c) { window.SRS.scheduleSoon(progress, c.id); });
  }
  // Alle noch offenen Meldungen mit ihren Karten (für die „Mehr lernen“-Runde).
  function gemeldeteKarten() {
    const seen = {}, out = [];
    loadReports().forEach(function (r) {
      meldungKarten(r.id).forEach(function (c) { if (!seen[c.id]) { seen[c.id] = 1; out.push(c); } });
    });
    return out;
  }
  function reportButton(id, kontext) {
    return '<button class="btn btn-sm btn-secondary report-btn" data-report-id="' + escapeHtml(id) + '" data-report-kontext="' + escapeHtml((kontext || "").slice(0, 160)) + '">⚑ Fehler melden</button>';
  }
  function unklarKnopf(id, kontext) {
    return '<button type="button" class="btn btn-sm btn-secondary unklar-btn" data-unklar-id="' + escapeHtml(id) + '" data-report-kontext="' + escapeHtml((kontext || "").slice(0, 160)) + '">? Nicht verstanden</button>';
  }
  function showReportModal(id, kontext, typ) {
    const unklar = typ === "unklar";
    const backdrop = document.createElement("div");
    backdrop.className = "lookup-modal-backdrop";
    backdrop.innerHTML =
      '<div class="lookup-modal">' +
      '<button class="lookup-modal-close" aria-label="Schließen">×</button>' +
      '<div class="lookup-modal-front">' + (unklar ? "Nicht verstanden" : "Fehler melden") + "</div>" +
      '<p class="muted">' + escapeHtml(kontext || id) + "</p>" +
      '<label for="report-text">' + (unklar ? "Was genau ist unklar? (welcher Schritt, welches Wort, welche Lücke in der Kette)" : "Was ist falsch oder unklar? (gern mit Quelle)") + "</label>" +
      '<textarea id="report-text" rows="5" class="report-textarea"></textarea>' +
      '<div class="cta-row"><button class="btn btn-primary" id="report-save">Speichern</button></div>' +
      '<p class="muted lookup-modal-hint">Die Meldung bleibt auf diesem Gerät. Unter „Fortschritt → Meldungen“ kannst du alle Meldungen kopieren oder exportieren.</p>' +
      "</div>";
    document.body.appendChild(backdrop);
    function close() { backdrop.remove(); }
    backdrop.addEventListener("click", function (e) { if (e.target === backdrop) close(); });
    backdrop.querySelector(".lookup-modal-close").addEventListener("click", close);
    const ta = backdrop.querySelector("#report-text");
    ta.focus();
    backdrop.querySelector("#report-save").addEventListener("click", function () {
      const text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      const list = loadReports();
      list.push({ id: id, typ: unklar ? "unklar" : "fehler", kontext: kontext || "", text: text, datum: new Date().toISOString() });
      const ok = saveReports(list);
      // Meldungs-Kreislauf: Was du gemeldet hast, wird dir bald wieder vorgeschlagen
      meldungKartenSoon(id);
      close();
      showToast(ok ? "Gespeichert – diese Stelle schlage ich dir bald wieder vor (Fortschritt → Meldungen)." : "Speichern nicht möglich (Browserspeicher blockiert).");
    });
  }
  document.addEventListener("click", function (e) {
    const b = e.target.closest && e.target.closest("[data-report-id], [data-unklar-id]");
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const unklar = b.hasAttribute("data-unklar-id");
    showReportModal(b.getAttribute(unklar ? "data-unklar-id" : "data-report-id"), b.getAttribute("data-report-kontext"), unklar ? "unklar" : "fehler");
  });

  // ---------- Vorlesen: Sprachausgabe des Browsers mit der natürlichsten verfügbaren deutschen Stimme ----------
  // Neuronale Stimmen (z.B. „… Online (Natural)“ in Edge, „Premium/Enhanced“ bei Apple) werden bevorzugt.
  const VORLESEN_OK = typeof window.speechSynthesis !== "undefined" && typeof window.SpeechSynthesisUtterance !== "undefined";
  let vorleseStimme = null;
  function besteStimme() {
    if (!VORLESEN_OK) return null;
    const v = window.speechSynthesis.getVoices().filter(function (x) { return /^de/i.test(x.lang); });
    if (!v.length) return null;
    const punkte = function (x) {
      const n = x.name;
      let p = 0;
      if (/natural|neural|online/i.test(n)) p += 10;
      if (/premium|enhanced|verbessert|erweitert/i.test(n)) p += 8;
      if (/siri/i.test(n)) p += 6;
      if (/google/i.test(n)) p += 4;
      if (/de-DE/i.test(x.lang)) p += 1;
      if (/compact|espeak/i.test(n)) p -= 5;
      return p;
    };
    return v.slice().sort(function (a, b) { return punkte(b) - punkte(a); })[0];
  }
  if (VORLESEN_OK) {
    vorleseStimme = besteStimme();
    window.speechSynthesis.onvoiceschanged = function () { vorleseStimme = besteStimme(); };
  }
  function sprechText(t) {
    return String(t)
      .replace(/[₀-₉]/g, function (ch) { return String(ch.charCodeAt(0) - 0x2080); })
      .replace(/⁻/g, "").replace(/⁺/g, " plus")
      .replace(/\t/g, ", ").replace(/\n+/g, ". ")
      .replace(/(\d)\s*[–-]\s*(\d)/g, "$1 bis $2")
      .replace(/→/g, ", dadurch ").replace(/↑/g, " steigt").replace(/↓/g, " sinkt")
      .replace(/≥/g, " mindestens ").replace(/≤/g, " höchstens ").replace(/≈/g, " etwa ").replace(/±/g, " plus minus ")
      .replace(/×/g, " mal ").replace(/°C/g, " Grad Celsius").replace(/°/g, " Grad")
      .replace(/\bz\. ?B\./g, "zum Beispiel").replace(/\bca\./g, "circa").replace(/\bbzw\./g, "beziehungsweise")
      .replace(/\bu\. ?a\./g, "unter anderem").replace(/\bd\. ?h\./g, "das heißt").replace(/\bggf\./g, "gegebenenfalls").replace(/\bv\. ?a\./g, "vor allem")
      .replace(/µg\/kg/g, "Mikrogramm pro Kilogramm").replace(/mg\/kg/g, "Milligramm pro Kilogramm")
      .replace(/ml\/kg\/h/g, "Milliliter pro Kilogramm und Stunde").replace(/ml\/kg/g, "Milliliter pro Kilogramm")
      .replace(/l\/min/g, "Liter pro Minute").replace(/mmol\/l/g, "Millimol pro Liter")
      .replace(/mmHg/g, "Millimeter Quecksilber").replace(/cmH2O/g, "Zentimeter Wassersäule")
      .replace(/\s*[–—]\s*/g, ", ").replace(/[•·]/g, ", ").replace(/[*=]{2}/g, "")
      .replace(/\s+([.,;:])/g, "$1").replace(/([.,]){2,}/g, "$1").replace(/\s+/g, " ").trim();
  }
  function vorleseStueckeln(t) {
    const saetze = t.split(/(?<=[.!?:;])\s+/);
    const out = [];
    let cur = "";
    saetze.forEach(function (x) {
      if ((cur + " " + x).length > 220 && cur) { out.push(cur); cur = x; } else cur = cur ? cur + " " + x : x;
    });
    if (cur) out.push(cur);
    return out;
  }
  function vorleseStopp() {
    if (!VORLESEN_OK) return;
    window.speechSynthesis.cancel();
    document.querySelectorAll(".vorlese-btn.aktiv").forEach(function (b) { b.classList.remove("aktiv"); b.textContent = "🔊 Vorlesen"; });
  }
  function vorleseKnopf(ziel) {
    return VORLESEN_OK ? '<button type="button" class="btn btn-sm btn-secondary vorlese-btn" data-vorlesen="' + ziel + '">🔊 Vorlesen</button>' : "";
  }
  function vorleseTextAus(ziel) {
    // Abbildungen, Hinweise und Knöpfe beim Auslesen ausblenden (synchron, ohne sichtbares Flackern)
    document.body.classList.add("vorlese-modus");
    const t = Array.prototype.map.call(document.querySelectorAll(ziel), function (el) { return el.innerText; }).join(". ");
    document.body.classList.remove("vorlese-modus");
    return t;
  }
  document.addEventListener("click", function (e) {
    const b = e.target.closest && e.target.closest("[data-vorlesen]");
    if (!b) return;
    e.preventDefault();
    if (b.classList.contains("aktiv")) { vorleseStopp(); return; }
    vorleseStopp();
    const stuecke = vorleseStueckeln(sprechText(vorleseTextAus(b.getAttribute("data-vorlesen"))));
    if (!stuecke.length) return;
    if (!vorleseStimme) vorleseStimme = besteStimme();
    if (!vorleseStimme) { showToast("Auf diesem Gerät ist keine deutsche Stimme installiert."); return; }
    let rate = 1;
    try { rate = parseFloat(localStorage.getItem("desa_vorlese_tempo_v1")) || 1; } catch (err) { rate = 1; }
    b.classList.add("aktiv"); b.textContent = "■ Stopp";
    stuecke.forEach(function (st, i) {
      const u = new SpeechSynthesisUtterance(st);
      u.lang = vorleseStimme.lang || "de-DE";
      u.voice = vorleseStimme;
      u.rate = rate;
      if (i === stuecke.length - 1) u.onend = function () { b.classList.remove("aktiv"); b.textContent = "🔊 Vorlesen"; };
      window.speechSynthesis.speak(u);
    });
  });
  window.addEventListener("hashchange", vorleseStopp);

  // ---------- Fehlertraining: zuletzt falsch beantwortete Testfragen ----------
  const WRONG_KEY = "desa_falsche_fragen_v1";
  function loadWrong() {
    try { return JSON.parse(localStorage.getItem(WRONG_KEY) || "[]"); } catch (e) { return []; }
  }
  function saveWrong(list) {
    try { localStorage.setItem(WRONG_KEY, JSON.stringify(list)); } catch (e) { /* Speicher blockiert – Fehlertraining dann nur ohne Merkliste */ }
  }
  function wrongQuestions() {
    const ids = loadWrong();
    return MCQ.filter(function (q) { return ids.indexOf(q.id) !== -1; });
  }

  function testModuleName(id) {
    const names = { mixed: "Gemischt", blueprint: "Prüfungssimulation (alle Module gewichtet)", fehler: "Fehlertraining", due: "Fällige Testfragen" };
    if (names[id]) return names[id];
    const m = CURRICULUM.find(function (x) { return x.id === id; });
    return m ? m.title : id;
  }

  // Stabile, lesbare ID für Leitlinien-/Literatur-Gruppen-Links statt eines Array-Index —
  // ein künftig alphabetisch "davor" eingefügter Eintrag verschiebt sonst stillschweigend
  // jeden Index und damit jeden (z.B. gebookmarkten) Link auf eine andere Gruppe.
  function slugify(str) {
    return str
      .toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50)
      .replace(/-+$/g, ""); // nach dem Kürzen evtl. entstandenen Bindestrich am Ende entfernen
  }

  // Strukturiertes Steckbrief-Layout (Medikamenten-Karten): jedes Feld ein eigener,
  // farblich signalisierter Block statt Fließtext (Chunking + Signaling-Prinzip
  // nach Mayer, reduziert kognitive Last beim Scannen sicherheitskritischer Fakten).
  const PROFILE_FIELDS = [
    { key: "klasse", label: "Substanzklasse" },
    { key: "mechanismus", label: "Wirkmechanismus", cls: "mechanism" },
    { key: "wirkkette", label: "Wirkmechanismus: vom Rezeptor zur Wirkung", cls: "chain", type: "kette" },
    { key: "wirkfolgen", label: "Was sich daraus erklärt", cls: "chain", type: "liste" },
    { key: "indikation", label: "Indikation" },
    { key: "dosierung", label: "Dosierung Erwachsene" },
    { key: "pharmakokinetik", label: "Pharmakokinetik" },
    { key: "nebenwirkungen", label: "Nebenwirkungen" },
    { key: "kontraindikationen", label: "Kontraindikationen / Vorsicht", cls: "warning" },
    { key: "interaktionen", label: "Interaktionen" },
    { key: "antidot", label: "Antidot / Reversal", cls: "antidote" },
    { key: "cave", label: "Cave / Prüfungsklassiker", cls: "warning" },
    { key: "quelle", label: "Quelle", cls: "source" }
  ];

  function renderProfile(profile) {
    return PROFILE_FIELDS.map(function (f) {
      const val = profile[f.key];
      if (!val) return "";
      // Der Kurz-Wirkmechanismus ist in der ausführlichen Wirkkette vollständig enthalten →
      // nicht doppelt anzeigen (bleibt in den Daten für die Suche erhalten).
      if (f.key === "mechanismus" && Array.isArray(profile.wirkkette) && profile.wirkkette.length) return "";
      const cls = "db-row" + (f.cls ? " db-row--" + f.cls : "");
      let inner;
      if (f.type === "kette" && Array.isArray(val)) {
        // Wirkkette als senkrechte Ursache-Folge-Kette (gleiche Darstellung wie im Spezialwissen)
        inner = '<div class="sw-kette db-kette">' + val.map(function (k, i) {
          return (i ? '<div class="sw-kette-arrow" aria-hidden="true">↓</div>' : "") + '<div class="sw-kette-step">' + richText(k) + "</div>";
        }).join("") + "</div>";
      } else if (f.type === "liste" && Array.isArray(val)) {
        inner = '<ul class="sw-list db-liste">' + val.map(function (k) { return "<li>" + richText(k) + "</li>"; }).join("") + "</ul>";
      } else {
        inner = escapeHtml(Array.isArray(val) ? val.join(" ") : val);
      }
      return '<div class="' + cls + '"><div class="db-label">' + escapeHtml(f.label) + '</div><div class="db-value">' + inner + "</div></div>";
    }).join("");
  }

  // ---------- Begriff markieren & nachschlagen ----------
  // Nutzer markiert ein unklares Wort (z.B. "PRIS") mit der Maus während des Lernens
  // oder in der Testauswertung. Gibt es dazu eine Karte, wird sie sofort auf "fällig"
  // gesetzt und in die laufende Session eingereiht. Gibt es keine, wird der Begriff
  // als "Wissenslücke" im Dashboard gemerkt, statt verloren zu gehen.
  // Bevorzugt Karten, deren Frage/Titel den Begriff direkt enthält, vor Karten, die
  // ihn nur beiläufig im Fließtext erwähnen (relevanteste Treffer zuerst, max. 3).
  function searchCards(term, excludeId) {
    const t = term.trim().toLowerCase();
    if (!t) return [];
    const scored = [];
    FLASHCARDS.forEach(function (c) {
      if (c.id === excludeId) return;
      const front = c.front.toLowerCase();
      const body = ((c.back || "") + " " + (c.profile ? JSON.stringify(c.profile) : "")).toLowerCase();
      let score = 0;
      if (front.indexOf(t) !== -1) score = 3;
      else if (c.profile && c.profile.klasse && c.profile.klasse.toLowerCase().indexOf(t) !== -1) score = 2;
      else if (body.indexOf(t) !== -1) score = 1;
      if (score > 0) scored.push({ card: c, score: score });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    return scored.slice(0, 3).map(function (s) { return s.card; });
  }

  function showCardModal(card) {
    const isProfile = !!card.profile;
    const content = isProfile ? renderProfile(card.profile) : '<div class="modal-plain-back">' + richText(card.back) + "</div>";
    const backdrop = document.createElement("div");
    backdrop.className = "lookup-modal-backdrop";
    backdrop.innerHTML =
      '<div class="lookup-modal">' +
      '<button class="lookup-modal-close" aria-label="Schließen">×</button>' +
      '<div class="lookup-modal-front">' + escapeHtml(card.front) + "</div>" +
      '<div class="lookup-modal-body">' + content + "</div>" +
      '<p class="lookup-modal-hint muted">Wird dir bald wieder zum Lernen vorgeschlagen.</p>' +
      "</div>";
    document.body.appendChild(backdrop);
    function close() { backdrop.remove(); }
    backdrop.addEventListener("click", function (e) { if (e.target === backdrop) close(); });
    backdrop.querySelector(".lookup-modal-close").addEventListener("click", close);
  }

  function showToast(msg) {
    const existing = document.querySelector(".toast");
    if (existing) existing.remove();
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 3200);
  }

  function handleLookup(term, sourceEl) {
    const currentId = sourceEl.getAttribute("data-card-id") || null;
    const sourceFront = sourceEl.getAttribute("data-card-front") || "";
    const matches = searchCards(term, currentId);
    if (matches.length > 0) {
      matches.forEach(function (c) { window.SRS.scheduleSoon(progress, c.id); });
      showCardModal(matches[0]);
      if (matches.length > 1) {
        showToast((matches.length - 1) + " weitere Karte(n) zu „" + term + "“ wurden ebenfalls bald eingeplant.");
      }
    } else {
      window.SRS.addGap(term, sourceFront);
      showToast('Kein Eintrag zu „' + term + '“ gefunden – als Wissenslücke gemerkt (siehe Dashboard).');
    }
  }

  // Frühere Version nutzte Text-Selektion (Ziehen mit dem Finger) + Popover-Button.
  // Auf dem Handy ist Selektieren fummelig und kollidiert mit der nativen
  // Kopieren/Nachschlagen-Leiste des Browsers, daher jetzt direkt: jedes Wort ist ein
  // eigenes antippbares/klickbares Element, ein Tap/Klick löst die Suche sofort aus.
  function wrapLookupWords(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue.trim() && !(node.parentElement && node.parentElement.closest(".abk-lang"))) textNodes.push(node);
    }
    textNodes.forEach(function (textNode) {
      const parts = textNode.nodeValue.split(/(\s+)/);
      const frag = document.createDocumentFragment();
      parts.forEach(function (part) {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          frag.appendChild(document.createTextNode(part));
        } else {
          const span = document.createElement("span");
          span.className = "lookup-word";
          span.textContent = part;
          frag.appendChild(span);
        }
      });
      textNode.parentNode.replaceChild(frag, textNode);
    });
  }

  function wrapAllLookupSources() {
    // erst ausschreiben (braucht ganze Sätze, z.B. „N. phrenicus“), dann in Einzelwörter zerlegen
    document.querySelectorAll(".lookup-source").forEach(function (el) { abkAusschreiben(el); wrapLookupWords(el); });
    removeLookupConfirm();
  }

  // Ein Tap/Klick auf ein Wort löst nicht sofort die Suche aus, sondern zeigt erst
  // eine kurze Bestätigung direkt neben dem Wort — vermeidet versehentliche Treffer
  // beim normalen Lesen und macht explizit, dass die Karte bald wiederholt wird.
  let lookupConfirmEl = null;
  function removeLookupConfirm() {
    if (lookupConfirmEl) { lookupConfirmEl.remove(); lookupConfirmEl = null; }
  }

  function showLookupConfirm(span, word, sourceEl) {
    removeLookupConfirm();
    const rect = span.getBoundingClientRect();
    const btn = document.createElement("button");
    btn.className = "lookup-confirm";
    btn.innerHTML = '🔖 „' + escapeHtml(word) + '" nachschlagen<br><span class="lookup-confirm-sub">und bald zum Wiederholen vorschlagen</span>';
    btn.style.visibility = "hidden";
    document.body.appendChild(btn);
    const w = btn.offsetWidth || 220;
    const h = btn.offsetHeight || 50;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow > h + 16 ? rect.bottom + 8 : Math.max(8, rect.top - h - 8);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - w - 8));
    btn.style.top = top + "px";
    btn.style.left = left + "px";
    btn.style.visibility = "visible";
    btn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      handleLookup(word, sourceEl);
      removeLookupConfirm();
    });
    lookupConfirmEl = btn;
  }

  document.addEventListener("click", function (e) {
    const span = e.target.closest && e.target.closest(".lookup-word");
    if (span) {
      const sourceEl = span.closest(".lookup-source");
      if (!sourceEl) return;
      const word = Array.prototype.filter.call(span.childNodes, function (x) { return x.nodeType === 3; }).map(function (x) { return x.nodeValue; }).join("").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      if (word.length < 2) return;
      span.classList.add("lookup-word-active");
      setTimeout(function () { span.classList.remove("lookup-word-active"); }, 400);
      showLookupConfirm(span, word, sourceEl);
      return;
    }
    if (lookupConfirmEl && !(e.target.closest && e.target.closest(".lookup-confirm"))) {
      removeLookupConfirm();
    }
  });

  // Tastenkürzel für den Lernmodus: reduziert die Karteikarten-Session auf reine
  // Zifferntasten (wie in Anki/anderen SRS-Tools üblich) statt jedes Mal die Maus/den
  // Finger zum Button bewegen zu müssen — bei zig Karten pro Session macht das einen
  // spürbaren Unterschied. Ein einziger, dauerhafter Listener statt pro Karte neu
  // registriert: er prüft bei jedem Tastendruck nur, ob die passende Zeile gerade
  // sichtbar ist, und ist sonst ein No-op (kein Aufräumen beim Seitenwechsel nötig).
  document.addEventListener("keydown", function (e) {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const actionRow = document.getElementById("action-row");
    if (!actionRow) return;
    if (actionRow.getAttribute("data-mode") === "confidence") {
      const sel = { "1": ".confidence-sicher", "2": ".confidence-unsicher", "3": ".confidence-keine" }[e.key];
      if (sel) { e.preventDefault(); const btn = document.querySelector(sel); if (btn) btn.click(); }
      return;
    }
    if (actionRow.getAttribute("data-mode") === "rating") {
      const sel = { "1": ".rating-again", "2": ".rating-hard", "3": ".rating-good", "4": ".rating-easy" }[e.key];
      if (sel) { e.preventDefault(); const btn = document.querySelector(sel); if (btn) btn.click(); }
    }
  });

  // ---------- Routing ----------
  function router() {
    try {
      routeTo();
      tagesleiste();
      // Mobil ist die Navigation eine waagerecht wischbare Leiste: aktiven Eintrag sichtbar machen
      const aktiv = document.querySelector(".navlinks .navlink.active");
      if (aktiv) {
        const leiste = aktiv.parentNode, lr = leiste.getBoundingClientRect(), ar = aktiv.getBoundingClientRect();
        leiste.scrollLeft += ar.left - lr.left - (lr.width - ar.width) / 2;
      }
    } catch (e) {
      // Verhindert eine komplett weiße Seite bei einem unerwarteten Fehler (z.B. defekte
      // Content-Daten, nicht geladenes Skript) – zeigt stattdessen einen Hinweis mit
      // Rücksprungmöglichkeit zum Dashboard, statt dass die App stillschweigend einfriert.
      console.error("Fehler beim Rendern der Seite:", e);
      app.innerHTML =
        '<main class="container narrow"><h1>Etwas ist schiefgelaufen</h1>' +
        '<p class="muted">Diese Seite konnte nicht geladen werden. Dein Lernfortschritt ist davon nicht betroffen.</p>' +
        '<a class="btn btn-primary" href="#/dashboard">Zurück zum Dashboard</a></main>';
    }
  }
  function routeTo() {
    const hash = location.hash || "#/dashboard";
    const parts = hash.replace(/^#\//, "").split("/");
    const route = parts[0] || "dashboard";
    const arg = parts[1];
    // Während einer aktiven Lernkarte ist jeder sichtbare Pixel kostbar (siehe kompakte
    // Navigation oben) — der immer gleiche Datenschutz-Footer wird dort ausgeblendet,
    // er bleibt auf allen anderen Seiten unverändert sichtbar.
    document.body.classList.toggle("learn-active", route === "learn-session");
    if (route !== "test-session") clearExamTimer();
    if (route !== "soe-sim") clearSoeSimTimer();
    if (route === "learn") renderLearnSetup(arg);
    else if (route === "learn-session") startLearnSession(arg, parts[2]);
    else if (route === "test") renderTestSetup();
    else if (route === "test-session") startTestSession(arg);
    else if (route === "progress") renderProgress();
    else if (route === "fokus") renderFocusPage();
    else if (route === "algorithms") renderAlgorithmList();
    else if (route === "physiologie") renderPhysiologyList();
    else if (route === "spezial") renderSpezialOverview();
    else if (route === "spezial-organ") renderSpezialOrgan(arg);
    else if (route === "spezial-kapitel") renderSpezialChapter(arg, parts[2]);
    else if (route === "algorithm") renderAlgorithmReference(arg);
    else if (route === "algorithm-quiz") startAlgorithmQuiz(arg);
    else if (route === "tables") renderTableList();
    else if (route === "table") renderTable(arg);
    else if (route === "drugs") renderDrugList();
    else if (route === "drug") renderDrugDetail(arg);
    else if (route === "drug-quiz") startDrugQuiz(arg);
    else if (route === "leitlinien") renderGuidelineList();
    else if (route === "leitlinie") renderGuidelineDetail(arg);
    else if (route === "leitlinien-durchgehen") startGuidelineWalkthrough(arg);
    else if (route === "leitlinien-test") startGuidelineQuiz(arg);
    else if (route === "literatur") renderLiteratureList();
    else if (route === "literatur-artikel") renderLiteratureDetail(arg);
    else if (route === "literatur-durchgehen") startLiteratureWalkthrough(arg);
    else if (route === "literatur-test") startLiteratureQuiz(arg);
    else if (route === "paper") renderPaperList();
    else if (route === "soe") renderSOEList();
    else if (route === "pruefen") renderPruefenMitClaude();
    else if (route === "soe-case") renderSOEDetail(arg);
    else if (route === "soe-sim") startSoeSim(arg);
    else if (route === "soe-tag") startSoeTag();
    else if (route === "soe-themen") renderSoeThemen(arg);
    else if (route === "faelle") renderFaelleListe();
    else if (route === "fall") renderFall(arg);
    else if (route === "pruefung") renderPruefung();
    else if (route === "rechtliches") renderRechtliches();
    else if (route === "zeichnen") renderZeichnenList();
    else if (route === "zeichnen-aufgabe") renderZeichnenAufgabe(arg);
    else if (route === "wissen") renderWissen();
    else if (route === "heute-weiter") { heuteWeiter(arg); return; }
    else if (route === "mehr") renderMehr();
    else if (route === "ueben") renderUeben();
    else if (route === "rechnen") renderRechnen(arg);
    else if (route === "kurven") renderKurvenStart();
    else if (route === "kurven-quiz") startKurvenQuiz(arg);
    else if (route === "meldungen") renderMeldungen();
    else renderDashboard();
    wrapAllLookupSources();
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", router);

  function nav(activeRoute, compact) {
    // Wenige Bereiche statt vieler Reiter; Unterseiten markieren ihren Bereich als aktiv.
    const items = [
      ["dashboard", "Heute"],
      ["soe", "Mündlich"],
      ["wissen", "Wissen"],
      ["ueben", "Üben"],
      ["paper", "Paper"],
      ["progress", "Fortschritt"]
    ];
    const BEREICH = {
      fokus: "ueben", learn: "ueben", test: "ueben",
      algorithms: "wissen", physiologie: "wissen", spezial: "wissen", tables: "wissen", drugs: "wissen",
      leitlinien: "wissen", literatur: "wissen", rechnen: "wissen", kurven: "wissen",
      pruefung: "soe", faelle: "soe", zeichnen: "soe", mehr: "dashboard"
    };
    activeRoute = BEREICH[activeRoute] || activeRoute;
    // STORAGE_OK deckt nur einen von Anfang an blockierten Speicher ab (z.B. Inkognito-Modus);
    // hasStorageError() erkennt zusätzlich ein Volllaufen des Speichers MITTEN in der Nutzung
    // (z.B. nach Jahren täglicher Nutzung) – beide Fälle zeigen denselben Hinweis.
    const warning = (STORAGE_OK && !window.SRS.hasStorageError()) ? "" :
      '<div class="storage-warning">⚠️ Dein Fortschritt kann gerade nicht gespeichert werden' +
      (STORAGE_OK ? " (der lokale Speicher deines Browsers ist voll)" : " (dein Browser blockiert lokalen Speicher, z.B. im privaten/Inkognito-Modus oder durch „Cookies blockieren\" in den Einstellungen)") +
      '. Bitte Speicherplatz freigeben bzw. die Einstellung ändern und die Seite neu laden.</div>';
    // Kompakte Variante (nur Marke + Beenden-Link statt aller 12 Reiter): spart deutlich
    // vertikalen Platz auf Bildschirmen während einer aktiven Lernkarte, wo Karteninhalt
    // und Buttons möglichst ohne Scrollen sichtbar sein sollen.
    if (compact) {
      return (
        warning +
        '<nav class="topnav topnav-compact">' +
        '<a class="nav-exit-link" href="#/dashboard">✕ Beenden</a>' +
        '<div class="brand">DESA-Trainer</div>' +
        "</nav>"
      );
    }
    return (
      warning +
      '<nav class="topnav">' +
      '<div class="brand">DESA-Trainer</div>' +
      '<div class="navlinks">' +
      items.map(function (it) {
        const cls = it[0] === activeRoute ? "navlink active" : "navlink";
        return '<a class="' + cls + '" href="#/' + it[0] + '">' + it[1] + "</a>";
      }).join("") +
      "</div></nav>"
    );
  }

  // ---------- Fokus (Schwierige Karten & Wissenslücken) ----------
  // Eigene Seite, erreichbar über den Reiter "Wissenslücken" ganz oben in der
  // Hauptnavigation (nicht mehr nur als Link innerhalb des Dashboards).
  function getFocusData() {
    const difficultCards = window.SRS.getDifficultCards(FLASHCARDS, progress, 12);
    const gaps = window.SRS.loadGaps();
    return { difficultCards: difficultCards, gaps: gaps };
  }

  function renderFocusPage() {
    const focus = getFocusData();
    const reports = loadReports();
    const gaps = focus.gaps || [];
    const offeneAnzahl = reports.length + gaps.length;
    const reportsHtml =
      (offeneAnzahl === 0 ?
        '<p class="muted">Keine offenen Punkte. Über „⚑ Fehler melden“, „? Nicht verstanden“ oder das Antippen unbekannter Begriffe landen deine Fragen hier – nach der Überarbeitung einzeln mit „Erledigt“ löschen.</p>' :
        '<p class="muted">Deine gemeldeten Fragen, Fehler und nachgeschlagenen Begriffe – alles an einem Ort. Nach der Überarbeitung mit „Erledigt“ löschen, oder mit einem Klick alles für Claude kopieren.</p>' +
        '<ul class="gap-list">' +
        reports.map(function (r, i) {
          return '<li class="gap-item"><span><strong>' + escapeHtml(r.kontext || r.id) + "</strong>" +
            (r.text ? " — " + escapeHtml(r.text) : "") +
            '<span class="gap-source"> — ' + (r.typ === "unklar" ? "nicht verstanden" : "Fehler") + ", " + new Date(r.datum).toLocaleDateString("de-DE") + "</span></span>" +
            '<button class="btn btn-sm btn-secondary" data-del-report-fokus="' + i + '">Erledigt</button></li>';
        }).join("") +
        gaps.map(function (g) {
          return '<li class="gap-item"><span><strong>' + escapeHtml(g.term) + "</strong>" +
            '<span class="gap-source"> — nachgeschlagener Begriff' + (g.source ? ", aus: " + escapeHtml(g.source) : "") + "</span></span>" +
            '<button class="btn btn-sm btn-secondary" data-remove-gap="' + escapeHtml(g.term) + '">Erledigt</button></li>';
        }).join("") +
        "</ul>" +
        '<div class="cta-row">' +
        '<button class="btn btn-sm btn-primary" id="fokus-copy-claude">Alles für Claude kopieren</button>' +
        (gemeldeteKarten().length ? '<a class="btn btn-sm btn-secondary" href="#/learn-session/all/mehr-meldung">Gemeldete Stellen üben</a>' : "") +
        "</div>");
    const difficultHtml =
      (focus.difficultCards.length === 0 ?
        '<p class="muted">Aktuell keine Karte mit „Nochmal" oder „Schwer" bewertet — guter Stand!</p>' :
        '<p class="muted">Zuletzt mit „Nochmal" oder „Schwer" bewertet.</p>' +
        '<ul class="gap-list">' +
        focus.difficultCards.map(function (c) {
          return '<li class="gap-item"><span>' + escapeHtml(c.front) + '<span class="gap-source"> — ' + escapeHtml(moduleById(c.module).title) + "</span></span></li>";
        }).join("") +
        "</ul>" +
        '<div class="cta-row"><a class="btn btn-sm btn-secondary" href="#/learn-session/difficult">Schwierige Karten üben</a></div>');

    app.innerHTML =
      nav("fokus") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/dashboard">← Zum Dashboard</a>' +
      "<h1>Wissenslücken &amp; schwierige Karten</h1>" +
      "<h2>Gemeldete Fragen, Fehler &amp; Wissenslücken (" + offeneAnzahl + ")</h2>" + reportsHtml +
      "<h2>Schwierige Karten (" + focus.difficultCards.length + ")</h2>" + difficultHtml +
      "<h2>Falsch beantwortete Testfragen (" + wrongQuestions().length + ")</h2>" +
      (wrongQuestions().length ? '<p class="muted">Werden nach richtiger Antwort automatisch aus der Liste entfernt.</p><div class="cta-row"><a class="btn btn-sm btn-secondary" href="#/test-session/fehler-all">Fehlertraining starten</a></div>' : '<p class="muted">Keine offenen Fehler aus Tests.</p>') +
      "</main>";

    document.querySelectorAll("[data-remove-gap]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        window.SRS.removeGap(btn.getAttribute("data-remove-gap"));
        renderFocusPage();
      });
    });
    document.querySelectorAll("[data-del-report-fokus]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const l = loadReports();
        l.splice(parseInt(btn.getAttribute("data-del-report-fokus"), 10), 1);
        saveReports(l);
        renderFocusPage();
      });
    });
    const copyClaude = document.getElementById("fokus-copy-claude");
    if (copyClaude) copyClaude.addEventListener("click", function () {
      const rs = loadReports();
      let txt = rs.map(function (r, i) {
        return (i + 1) + ". " + (r.typ === "unklar" ? "NICHT VERSTANDEN" : "FEHLER") + " [" + r.id + "] " + new Date(r.datum).toLocaleString("de-DE") +
          "\n   Bezug: " + (r.kontext || "") + "\n   Meldung: " + (r.text || "");
      }).join("\n\n");
      if (focus.gaps && focus.gaps.length) {
        txt += (txt ? "\n\n" : "") + "WISSENSLÜCKEN (nachgeschlagene Begriffe ohne Karte):\n" +
          focus.gaps.map(function (g) { return "- " + g.term + (g.source ? " (aus: " + g.source + ")" : ""); }).join("\n");
      }
      if (!txt) { showToast("Nichts zu kopieren."); return; }
      const done = function (ok) { showToast(ok ? "Kopiert – jetzt bei Claude einfügen." : "Konnte nicht automatisch kopieren. Nutze „Fortschritt → Meldungen“ zum Kopieren."); };
      const fallback = function () {
        try {
          const ta = document.createElement("textarea");
          ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
          document.body.appendChild(ta); ta.focus(); ta.select();
          const ok = document.execCommand("copy"); ta.remove(); done(ok);
        } catch (e) { done(false); }
      };
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { done(true); }, fallback);
      else fallback();
    });
  }

  // ---------- Dashboard ----------
  const PRUEFUNGSDATUM_KEY = "desa_pruefungsdatum_v1";
  function heuteVorschlagFall() {
    const F = window.FAELLE || [];
    if (!F.length) return null;
    const st = loadFaelle();
    const offen = F.filter(function (f) { return !st[f.id]; });
    if (offen.length) return { f: offen[0], text: "neu" };
    const schwach = F.slice().sort(function (x, y) { return st[x.id].prozent - st[y.id].prozent || st[x.id].datum - st[y.id].datum; })[0];
    return { f: schwach, text: st[schwach.id].prozent + " % zuletzt" };
  }

  // ---------- Persönlicher Lernplan (data/lernplan.js): ca. 1 Stunde pro Tag ----------
  function lernplanWoche() {
    const L = window.LERNPLAN;
    if (!L) return null;
    const start = new Date(L.start + "T00:00:00").getTime();
    const ende = new Date(L.pruefung + "T23:59:59").getTime();
    const jetzt = Date.now();
    if (jetzt > ende) return null;
    const nr = Math.max(0, Math.min(L.wochen.length - 1, Math.floor((jetzt - start) / (7 * 86400000))));
    return { nr: nr, w: L.wochen[nr], vorStart: jetzt < start };
  }
  // „Liegst du im Plan?“ – vergleicht, wie viele Verstehen-Kapitel bis heute geplant waren (Soll)
  // mit den tatsächlich verstandenen (Ist), und rechnet das nötige Tempo bis zur Facharztprüfung aus.
  function zeitplanStatus() {
    const L = window.LERNPLAN;
    if (!L || !L.facharzt) return null;
    const gelesen = window.SRS.loadLearnedSpezial();
    const start = new Date(L.start + "T00:00:00").getTime();
    const faEnde = new Date(L.facharzt + "T23:59:59").getTime();
    const jetzt = Date.now();
    const wochenMs = 7 * 86400000;
    let gesamt = 0, ist = 0, soll = 0;
    L.wochen.forEach(function (w, i) {
      if (w.phase !== 1) return;
      const kaps = w.kapitel || [];
      gesamt += kaps.length;
      kaps.forEach(function (k) { if (gelesen.indexOf(k[0] + "/" + k[1]) !== -1) ist++; });
      let frac = (jetzt - (start + i * wochenMs)) / wochenMs;
      soll += kaps.length * Math.max(0, Math.min(1, frac));
    });
    if (!gesamt) return null;
    soll = Math.round(soll);
    const rest = Math.max(0, gesamt - ist);
    const tageBisFA = Math.ceil((faEnde - jetzt) / 86400000);
    const proTag = rest > 0 && tageBisFA > 0 ? rest / tageBisFA : 0;
    return { gesamt: gesamt, ist: ist, soll: soll, diff: ist - soll, rest: rest, tageBisFA: tageBisFA, proTag: proTag, vorbei: jetzt > faEnde };
  }
  // Kompakte Hilfezeile fürs Dashboard: im Plan / voraus / hinterher + nötiges Tempo.
  function zeitplanHtml() {
    const z = zeitplanStatus();
    if (!z) return "";
    if (z.vorbei) return '<div class="zeitplan zeitplan-ok">Themen: ' + z.ist + "/" + z.gesamt + " verstanden – Facharzt-Phase vorbei, jetzt Anwenden für die DESA.</div>";
    if (z.rest === 0) return '<div class="zeitplan zeitplan-ok">🎉 Alle ' + z.gesamt + " Themen verstanden – du bist dem Plan voraus.</div>";
    let cls, titel;
    if (z.diff >= 2) { cls = "zeitplan-ok"; titel = "🎉 voraus"; }
    else if (z.diff >= -2) { cls = "zeitplan-ok"; titel = "✅ gut im Plan"; }
    else if (z.diff >= -6) { cls = "zeitplan-warn"; titel = "⚠️ etwas hinterher"; }
    else { cls = "zeitplan-bad"; titel = "🔴 deutlich hinterher"; }
    const tempo = z.proTag <= 2.5 ? "machbar" : z.proTag <= 3.5 ? "etwas mehr als üblich" : "viel – evtl. mehr Lernzeit";
    return '<div class="zeitplan ' + cls + '"><strong>' + titel + "</strong> · " + z.ist + "/" + z.gesamt +
      " verstanden · noch " + z.proTag.toFixed(1) + "/Tag bis Facharzt (" + tempo + ")" +
      (z.diff < -2 ? ' · <a href="#/mehr">aufholen</a>' : "") + "</div>";
  }
  // Kleines Bedienelement: Kapitel pro Tag erhöhen/senken (nur in der Verstehen-Phase sinnvoll).
  function kapitelProTagHtml() {
    const info = lernplanWoche();
    if (!info || info.w.phase !== 1) return "";
    const n = kapitelProTag();
    return '<div class="kptag muted">Kapitel pro Tag: ' +
      '<button type="button" class="btn btn-sm btn-secondary" id="kptag-minus" aria-label="weniger"' + (n <= 1 ? " disabled" : "") + '>−</button>' +
      '<strong class="kptag-wert">' + n + '</strong>' +
      '<button type="button" class="btn btn-sm btn-secondary" id="kptag-plus" aria-label="mehr"' + (n >= 5 ? " disabled" : "") + '>+</button>' +
      ' <span class="kptag-hint">mehr = schneller durch (ca. ' + (n * 20 + 10) + " min/Tag)</span></div>";
  }
  function kapitelInfo(organ, kap) {
    const o = SPEZIAL.find(function (x) { return x.id === organ; });
    const ch = o ? o.chapters.find(function (c) { return c.id === kap; }) : null;
    return ch ? { titel: ch.title, organ: o.title, href: "#/spezial-kapitel/" + organ + "/" + kap, key: organ + "/" + kap } : null;
  }
  // Das nächste noch nicht verstandene Kapitel – organübergreifend und in sinnvoller
  // Reihenfolge: zuerst die im Lernplan eingeplanten (Plan-Reihenfolge), danach alle
  // übrigen Spezialwissen-Kapitel. So kann man sich mit einem Klick Kapitel für Kapitel
  // durch den ganzen Stoff arbeiten, ohne selbst suchen zu müssen.
  function naechstesOffenesKapitel(excludeKey) {
    const gelesen = window.SRS.loadLearnedSpezial();
    const seen = {}, liste = [];
    if (window.LERNPLAN) window.LERNPLAN.wochen.forEach(function (w) {
      (w.kapitel || []).forEach(function (k) { const key = k[0] + "/" + k[1]; if (!seen[key]) { seen[key] = 1; liste.push(key); } });
    });
    SPEZIAL.forEach(function (o) { o.chapters.forEach(function (c) { const key = o.id + "/" + c.id; if (!seen[key]) { seen[key] = 1; liste.push(key); } }); });
    const nextKey = liste.find(function (key) { return key !== excludeKey && gelesen.indexOf(key) === -1; });
    return nextKey ? kapitelInfo(nextKey.split("/")[0], nextKey.split("/")[1]) : null;
  }
  // Klinisches Karten-Teilgebiet (z.B. Geburtshilfe): Titel, Link zum Kartenstapel, Kartenzahl.
  function themaInfo(mod, sub) {
    const count = FLASHCARDS.filter(function (c) { return c.module === mod && c.subtopic === sub; }).length;
    const m = moduleById(mod);
    return { titel: subtopicTitle(mod, sub), modTitel: m ? m.title : mod, href: "#/learn-session/" + mod + "/" + sub, key: mod + "/" + sub, count: count, mod: mod, sub: sub };
  }
  // Ein Thema gilt als „inhaltlich bearbeitet“, sobald mindestens eine seiner Karten schon gelernt wurde.
  function themaBearbeitet(mod, sub) {
    return FLASHCARDS.some(function (c) { return c.module === mod && c.subtopic === sub && progress[c.id]; });
  }
  // Alle Themen (Spezialwissen-Kapitel und klinische Teilgebiete), die der Plan bis zur laufenden Woche
  // eingeführt hat – damit neue Karten bevorzugt aus schon eingeplanten/bearbeiteten Themen kommen.
  function geplantBisHeute() {
    const info = lernplanWoche();
    const kap = {}, thema = {};
    if (window.LERNPLAN) window.LERNPLAN.wochen.forEach(function (w, i) {
      if (info && i > info.nr) return;
      (w.kapitel || []).forEach(function (k) { kap[k[0] + "/" + k[1]] = 1; });
      (w.themen || []).forEach(function (t) { thema[t[0] + "/" + t[1]] = 1; });
    });
    return { kap: kap, thema: thema };
  }
  // Rang einer neuen Karte: 0 = Thema schon bearbeitet, 1 = Thema im Plan bis heute, 2 = noch nicht dran.
  function neuKartenRang(c, gelesen, plan) {
    if (c.spezialwissen) {
      if (gelesen.indexOf(c.spezialwissen + "/" + c.kapitel) !== -1) return 0;
      if (plan.kap[c.spezialwissen + "/" + c.kapitel]) return 1;
      return 2;
    }
    if (themaBearbeitet(c.module, c.subtopic)) return 0;
    if (plan.thema[c.module + "/" + c.subtopic]) return 1;
    return 2;
  }
  // Themen (module/subtopic), die bewusst erst NACH dem Facharzt (ab 01.02.2027) automatisch als
  // neue Karten eingeplant werden – reiner DESA-/Breiten-Stoff, der für den Facharzt am 20.01.
  // nachrangig ist. Vor dem Stichtag aus der automatischen Neu-Auswahl (Tagesplan, „Mehr lernen“,
  // Dashboard-Zähler) ausgeblendet; über die direkte Themen-/Modulauswahl bleiben sie jederzeit
  // manuell lernbar, und bereits gelernte Karten werden normal wiederholt.
  const DESA_SPAETER = {
    "intensivmedizin/post-intensive-care-syndrom": 1,
    "physik-messtechnik/statistik-ebm": 1
  };
  const DESA_SPAETER_AB = new Date("2027-02-01T00:00:00").getTime();
  function facharztNeuFilter(cards) {
    if (Date.now() >= DESA_SPAETER_AB) return cards;
    return cards.filter(function (c) { return !DESA_SPAETER[c.module + "/" + c.subtopic]; });
  }
  // Neue Karten so ordnen, dass zuerst Karten aus bereits bearbeiteten/eingeplanten Themen kommen.
  function neuKartenPriorisiert(fresh) {
    const gelesen = window.SRS.loadLearnedSpezial(), plan = geplantBisHeute();
    return fresh.map(function (c, i) { return [neuKartenRang(c, gelesen, plan), i, c]; })
      .sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; })
      .map(function (x) { return x[2]; });
  }
  // ---------- Tagesplan: einmal pro Tag festgelegt, mit einem Klick der Reihe nach abarbeiten ----------
  const TAG_KEY = "desa_tageslog_v1";
  const TAGESMODUS_KEY = "desa_tagesmodus";
  function heuteStr(d) {
    d = d ? new Date(d) : new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function ladeTag() {
    try { const t = JSON.parse(localStorage.getItem(TAG_KEY) || "null"); if (t && t.datum === heuteStr()) return t; } catch (e) { /* Speicher blockiert */ }
    return null;
  }
  function speichereTag(t) { try { localStorage.setItem(TAG_KEY, JSON.stringify(t)); } catch (e) { /* Speicher blockiert */ } }
  // Wie viele Verstehen-Kapitel der Tagesplan in Phase 1 vorsieht (einstellbar 1–5, Standard 2).
  const KAPITEL_PRO_TAG_KEY = "desa_kapitel_pro_tag_v1";
  function kapitelProTag() {
    let n = 2;
    try { n = parseInt(localStorage.getItem(KAPITEL_PRO_TAG_KEY), 10) || 2; } catch (e) { n = 2; }
    return Math.max(1, Math.min(5, n));
  }
  function setKapitelProTag(n) {
    n = Math.max(1, Math.min(5, n));
    try { localStorage.setItem(KAPITEL_PRO_TAG_KEY, String(n)); } catch (e) { /* Speicher blockiert */ }
    // Tagesplan neu rechnen, damit die Änderung sofort greift
    try { const t = ladeTag(); if (t) { t.schritte = planSchritte(); speichereTag(t); } } catch (e) { /* egal */ }
  }
  function planSchritte() {
    const info = lernplanWoche();
    const w = info ? info.w : { phase: 1, kapitel: [], faelle: [], zeichnen: [], links: [] };
    const gelesen = window.SRS.loadLearnedSpezial();
    const zst = loadZeichnen(), fst = loadFaelle();
    // Verstehen-Kapitel aus der aktuellen Woche UND – falls vorgearbeitet – aus den
    // folgenden Phase-1-Wochen sammeln. So bleibt das eingestellte Tagespensum immer
    // voll: Wer vorarbeitet, zieht die nächsten Kapitel vor und bekommt am Folgetag
    // NICHT kompensatorisch weniger Stoff. (Reihenfolge: aktuelle Woche zuerst.)
    const Lp = window.LERNPLAN;
    let kapQuelle;
    if (info && Lp && Lp.wochen) {
      kapQuelle = [];
      for (let wi = info.nr; wi < Lp.wochen.length; wi++) {
        if (Lp.wochen[wi].phase !== 1) continue;
        kapQuelle = kapQuelle.concat(Lp.wochen[wi].kapitel || []);
      }
    } else {
      kapQuelle = w.kapitel || [];
    }
    const seenKap = {};
    const kap = kapQuelle.map(function (k) { return kapitelInfo(k[0], k[1]); }).filter(Boolean)
      .filter(function (k) { if (seenKap[k.key] || gelesen.indexOf(k.key) !== -1) return false; seenKap[k.key] = 1; return true; });
    // Wer dem Plan voraus ist (alle eingeplanten Verstehen-Kapitel schon verstanden), bekommt
    // trotzdem Nachschub: ALLE übrigen, noch nicht verstandenen Spezialwissen-Kapitel werden
    // hinten angehängt (in Organ-Reihenfolge, dedupliziert). So sind bis zur Facharztprüfung
    // wirklich alle Kapitel erreichbar, nicht nur die der Phase 1.
    SPEZIAL.forEach(function (o) {
      o.chapters.forEach(function (ch) {
        const key = o.id + "/" + ch.id;
        if (seenKap[key] || gelesen.indexOf(key) !== -1) return;
        const ki = kapitelInfo(o.id, ch.id);
        if (ki) { seenKap[key] = 1; kap.push(ki); }
      });
    });
    let faelle = (w.faelle || []).filter(function (id) { return !fst[id]; });
    if (!faelle.length && !info) { const v = heuteVorschlagFall(); if (v) faelle = [v.f.id]; }
    const zeich = (w.zeichnen || []).filter(function (id) { return !zst[id] || zeichnenStatus(id, zst).faellig; });
    const fall = function (id) { return (window.FAELLE || []).find(function (f) { return f.id === id; }); };
    const zObj = function (id) { return (window.ZEICHNEN || []).find(function (z) { return z.id === id; }); };
    // Klinische Teilgebiete (Geburtshilfe, Kinder, Notfall, Leitlinien …), die noch nicht bearbeitet sind.
    // In Phase 1 werden sie – wie die Kapitel – aus der aktuellen UND den folgenden Phase-1-Wochen
    // zusammengezogen (abgehakte raus, dedupliziert). So geht keine vorgezogene Leitlinie verloren,
    // wenn eine Kalenderwoche umklappt, bevor alle Decks bearbeitet sind.
    let themenQuelle;
    if (info && w.phase === 1 && Lp && Lp.wochen) {
      // Ab der ersten Phase-1-Woche sammeln (nicht erst ab der aktuellen), damit auch noch nicht
      // bearbeitete Leitlinien aus früheren Wochen nachgeholt werden – wichtig, wenn mitten im Plan
      // Inhalte ergänzt wurden. Bereits bearbeitete Decks werden unten herausgefiltert.
      themenQuelle = [];
      for (let wi = 0; wi < Lp.wochen.length; wi++) {
        if (Lp.wochen[wi].phase !== 1) continue;
        themenQuelle = themenQuelle.concat(Lp.wochen[wi].themen || []);
      }
    } else {
      themenQuelle = w.themen || [];
    }
    const seenThema = {};
    const themen = themenQuelle.map(function (tt) { return themaInfo(tt[0], tt[1]); })
      .filter(function (x) { if (!x) return false; const k = x.mod + "/" + x.sub; if (seenThema[k]) return false; seenThema[k] = 1; return !themaBearbeitet(x.mod, x.sub); });
    const deckStep = function (x, optional) {
      return { typ: "deck", ziel: x.key, mod: x.mod, sub: x.sub, href: x.href, min: 15, optional: optional,
        titel: (optional ? "Wenn Zeit ist: Karten " : "Karten: ") + x.titel, text: x.modTitel + " – " + x.count + " Fragen zum Teilgebiet" };
    };
    const out = [];
    if (w.phase === 1 && kap.length) {
      // Anzahl Verstehen-Kapitel pro Tag ist einstellbar (Standard 2) – wer schneller durch will, erhöht sie.
      const proTag = kapitelProTag();
      const n = Math.min(proTag, kap.length);
      for (let i = 0; i < n; i++) {
        out.push({ typ: "kapitel", ziel: kap[i].key, href: kap[i].href, min: 20,
          titel: "Verstehen: " + kap[i].titel,
          text: kap[i].organ + (i === 0 ? " – erst Bild und Ketten, dann laut erklären, dann „Verstanden – abhaken“" : " – Kapitel " + (i + 1) + " von " + n + " heute") });
      }
      if (themen.length) out.push(deckStep(themen[0], true)); // klinisches Teilgebiet als Bonus
    } else {
      // Phase 2/3 (oder Woche ohne Kapitel): klinische Teilgebiete sind der Kern, dazu ein Fall.
      if (themen.length) out.push(deckStep(themen[0], false));
      if (themen.length > 1) out.push(deckStep(themen[1], true));
      if (faelle.length) {
        const f = fall(faelle.shift());
        out.push({ typ: "fall", ziel: f.id, href: "#/fall/" + f.id, min: 20, optional: themen.length > 0, titel: "Fall laut durchsprechen", text: f.titel });
      } else if (!themen.length && w.links && w.links.length) {
        out.push({ typ: "link", ziel: w.links[0][0], href: w.links[0][0], min: 20, titel: w.links[0][1], text: "Jede Frage laut in 4–5 min beantworten, dann vergleichen" });
      }
    }
    const tag = new Date().getDay();
    const z = zeich.length ? zObj(zeich[0]) : null;
    const f2 = faelle.length ? fall(faelle[0]) : null;
    if (z && (tag % 2 === 1 || !f2)) out.push({ typ: "zeichnen", ziel: z.id, href: "#/zeichnen-aufgabe/" + z.id, min: 15, optional: true, titel: "Wenn Zeit ist: zeichnen", text: z.titel + " – frei zeichnen und dabei erklären" });
    else if (f2) out.push({ typ: "fall", ziel: f2.id, href: "#/fall/" + f2.id, min: 15, optional: true, titel: "Wenn Zeit ist: Fall", text: f2.titel });
    return out;
  }
  function tagesplan() {
    let t = ladeTag();
    if (!t) { t = { datum: heuteStr(), karten: false, besucht: {}, schritte: planSchritte() }; speichereTag(t); }
    return t;
  }
  function schrittErledigt(t, st) {
    if (st.typ === "karten") return !!t.karten;
    if (st.typ === "kapitel") return window.SRS.loadLearnedSpezial().indexOf(st.ziel) !== -1;
    if (st.typ === "fall") { const e = loadFaelle()[st.ziel]; return !!(e && heuteStr(e.datum) === t.datum); }
    if (st.typ === "zeichnen") { const e = loadZeichnen()[st.ziel]; return !!(e && e.last && heuteStr(e.last) === t.datum); }
    if (st.typ === "link") return !!(t.besucht && t.besucht[st.ziel]);
    if (st.typ === "deck") return themaBearbeitet(st.mod, st.sub) || !!(t.besucht && t.besucht[st.href]);
    return false;
  }
  function alleSchritte(t) {
    const due = window.SRS.getDueCards(FLASHCARDS, progress, "all").length;
    const neu = Math.min(facharztNeuFilter(window.SRS.getNewCards(FLASHCARDS, progress, "all")).length, 15);
    return [{ typ: "karten", href: "#/learn-session/all/tag", min: 10, titel: "Karten wiederholen", text: (due ? due + " fällig" : neu + " neue") + " – bis zu 30 Karten (inkl. bis zu 15 neue), hält alles Gelernte frisch" }].concat(t.schritte);
  }
  function naechsterSchritt() {
    const t = tagesplan();
    const liste = alleSchritte(t);
    return liste.find(function (st) { return !st.optional && !schrittErledigt(t, st); }) ||
      liste.find(function (st) { return !schrittErledigt(t, st); }) || null;
  }
  function pruefermodusPrompt(thema) {
    return "Prüfe mich im Format der mündlichen EDAIC-Prüfung (Teil 2, SOE) zum Thema: " + thema +
      ". Gib mir ein kurzes Einstiegsszenario, stelle dann nacheinander 5 Fragen mit Nachfragen und warte jeweils auf meine Antwort. " +
      "Bewerte am Ende jede Frage mit 0, 1 oder 2 nach der offiziellen Skala, begründe die Bewertung und zeige mir die Musterantwort mit den Kausalketten.";
  }
  // Prüfer-Auftrag in die Zwischenablage legen (mit Fallback), damit man ihn bei Claude einfügen kann.
  function copyPruefauftrag(txt) {
    const done = function (ok) { showToast(ok ? "Prüfer-Auftrag kopiert – bei Claude einfügen." : "Konnte nicht automatisch kopieren – Text manuell markieren."); };
    const fallback = function () {
      try {
        const ta = document.createElement("textarea");
        ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.focus(); ta.select();
        const ok = document.execCommand("copy"); ta.remove(); done(ok);
      } catch (e) { done(false); }
    };
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { done(true); }, fallback);
    else fallback();
  }
  // Ein Klick-Handler für alle „Mit Claude prüfen“-Knöpfe (data-thema trägt das Thema).
  document.addEventListener("click", function (e) {
    const b = e.target && e.target.closest ? e.target.closest(".pruef-copy") : null;
    if (!b) return;
    const thema = b.getAttribute("data-thema") || "";
    if (thema) copyPruefauftrag(pruefermodusPrompt(thema));
  });
  // Kuratierte Auswahl der prüfungsrelevantesten Themen für die aktive Prüfer-Runde mit Claude.
  const PRUEFEN_AUSWAHL = [
    { gruppe: "Physiologie & Grundlagen", themen: [
      "Sauerstoffbindungskurve: Links-/Rechtsverschiebung, P50 und klinische Bedeutung",
      "Ventilation-Perfusion, hypoxische pulmonale Vasokonstriktion, West-Zonen und Ein-Lungen-Beatmung",
      "Blutgasanalyse: systematische Auswertung, Kompensation und Anionenlücke (inkl. Albuminkorrektur)",
      "Nierenfunktion: Konzentrierung/Verdünnung, Natrium-/Wasserhaushalt und Hyponatriämie",
      "Zerebrale Durchblutung, Autoregulation und intrakranielle Druck-Volumen-Beziehung",
      "Zellbasiertes Gerinnungsmodell, primäre Hämostase und Fibrinolyse",
      "Herzmechanik: Druck-Volumen-Schleife, Vorlast, Nachlast und Kontraktilität"
    ] },
    { gruppe: "Leitlinien & Notfälle", themen: [
      "Erweiterte Reanimation des Erwachsenen (ERC 2025): Algorithmus, reversible Ursachen und Postreanimation",
      "Perioperative Anaphylaxie: Erkennung, Adrenalin-Dosierung und Management",
      "Massivblutung und Massivtransfusionsprotokoll: Verhältnis, Tranexamsäure und ROTEM-gesteuert",
      "Schwieriger Atemweg (DAS-Leitlinie): Plan A–D und CICO",
      "Maligne Hyperthermie: Trigger, Klinik und Dantrolen-Dosierung",
      "Lokalanästhetika-Intoxikation (LAST): Erkennung und Lipidrescue",
      "Hyperkaliämie-Notfall: EKG-Zeichen, Calcium, Verschiebung und Elimination",
      "Sepsis (Surviving Sepsis Campaign): Bundle, Antibiotika und Vasopressoren",
      "Aspirationsprophylaxe und präoperative Nüchternheit (ESAIC)",
      "Neuraxiale Anästhesie und Antikoagulation (ESRA-Zeitabstände)"
    ] },
    { gruppe: "Klinik & spezielle Anästhesie", themen: [
      "Geburtshilfliche Anästhesie: Sectio, Spinalhypotonie und Präeklampsie/Eklampsie",
      "Kinderanästhesie: Besonderheiten, Prämedikation und gewichtsadaptierte Dosierungen",
      "Thoraxanästhesie: Ein-Lungen-Beatmung und Hypoxämie-Management",
      "Leberinsuffizienz und Leberchirurgie: Gerinnung und anhepatische Phase"
    ] }
  ];
  function renderPruefenMitClaude() {
    const bloecke = PRUEFEN_AUSWAHL.map(function (g) {
      const items = g.themen.map(function (t) {
        return '<li class="heute-schritt"><div class="heute-text"><span>' + escapeHtml(t) + "</span></div>" +
          '<button type="button" class="btn btn-sm btn-primary pruef-copy" data-thema="' + escapeHtml(t) + '">Prüfer-Auftrag kopieren</button></li>';
      }).join("");
      return "<h2 class=\"sw-h2\">" + escapeHtml(g.gruppe) + "</h2><ol class=\"heute-plan\">" + items + "</ol>";
    }).join("");
    app.innerHTML =
      nav("soe") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/soe">← Mündlich</a>' +
      "<h1>Prüfen mit Claude</h1>" +
      '<div class="sw-box sw-einfach"><p>Aktives Abrufen schlägt Lesen. Wähle ein Thema, <strong>kopiere den Prüfer-Auftrag</strong> und füge ihn im Chat bei Claude ein – Claude stellt dir dann Prüfungsfragen zu genau diesem Thema (SOE-Format), hakt nach und bewertet nach der Skala 0/1/2 mit Musterantworten. Hier ist bewusst nur eine <strong>Auswahl der relevantesten Themen</strong> (Physiologie, Leitlinien, Klinik).</p>' +
      '<div class="cta-row"><a class="btn btn-sm btn-secondary" href="https://claude.ai/new" target="_blank" rel="noopener">Claude öffnen</a></div></div>' +
      bloecke +
      "</main>";
  }
  function lernplanHtml() {
    const info = lernplanWoche();
    const t = tagesplan();
    const liste = alleSchritte(t);
    const pflicht = liste.filter(function (st) { return !st.optional; });
    const fertig = pflicht.every(function (st) { return schrittErledigt(t, st); });
    const zeile = function (st) {
      const ok = schrittErledigt(t, st);
      return '<li class="heute-schritt' + (ok ? " heute-erledigt" : "") + '"><span class="heute-nr">' + (ok ? "✓" : st.min) + "</span>" +
        '<div class="heute-text"><strong>' + escapeHtml(st.titel) + "</strong><br><span class=\"muted\">" + escapeHtml(st.text) + "</span></div>" +
        '<a class="btn btn-sm ' + (ok ? "btn-secondary" : "btn-secondary") + '" href="#/heute-weiter/' + encodeURIComponent(st.href) + '">' + (ok ? "Nochmal" : "Öffnen") + "</a></li>";
    };
    let kopf = "";
    if (info) {
      const L = window.LERNPLAN, w = info.w;
      const gelesen = window.SRS.loadLearnedSpezial();
      const kap = (w.kapitel || []).map(function (k) { return kapitelInfo(k[0], k[1]); }).filter(Boolean);
      const ver = kap.filter(function (k) { return gelesen.indexOf(k.key) !== -1; }).length;
      const phaseName = { 1: "Verstehen", 2: "Anwenden", 3: "Simulation/Puffer" };
      const wochenListe = L.wochen.map(function (x, i) {
        const von = new Date(new Date(L.start + "T00:00:00").getTime() + i * 7 * 86400000);
        return '<li class="' + (i === info.nr ? "plan-aktuell" : "") + '"><span class="muted">' + von.toLocaleDateString("de-DE", { day: "numeric", month: "numeric" }) + "</span> " + escapeHtml(x.titel) +
          ' <span class="plan-phase">' + (phaseName[x.phase] || "") + "</span>" +
          (x.meilenstein === "facharzt" ? ' <span class="plan-meilenstein">🎯 Facharzt</span>' : "") + "</li>";
      }).join("");
      // Fortschritt über alle Phase-1-Kapitel (alle Themen bis zur Facharztprüfung)
      let p1Total = 0, p1Done = 0;
      L.wochen.forEach(function (x) { if (x.phase === 1) (x.kapitel || []).forEach(function (k) { p1Total++; if (gelesen.indexOf(k[0] + "/" + k[1]) !== -1) p1Done++; }); });
      kopf = '<h2>Woche ' + (info.nr + 1) + " von " + L.wochen.length + ": " + escapeHtml(w.titel) +
        ' <span class="plan-phase">' + ({ 1: "Verstehen", 2: "Anwenden", 3: "Simulation/Puffer" }[w.phase] || "") + "</span></h2>" +
        '<p class="muted">' + escapeHtml(w.hinweis || "") + (kap.length ? " Kapitel diese Woche: " + ver + " von " + kap.length + " verstanden." : "") +
        (p1Total ? ' Alle Themen gesamt: <strong>' + p1Done + " von " + p1Total + "</strong> verstanden." : "") + "</p>";
      // Klinische Teilgebiete dieser Woche (Geburtshilfe, Kinder, Notfall … – alle Bereiche der Anästhesie)
      if ((w.themen || []).length) {
        const themaLis = w.themen.map(function (tt) {
          const x = themaInfo(tt[0], tt[1]); const ok = themaBearbeitet(x.mod, x.sub);
          return '<li class="heute-schritt' + (ok ? " heute-erledigt" : "") + '"><span class="heute-nr">' + (ok ? "✓" : "📇") + "</span>" +
            '<div class="heute-text"><strong>' + escapeHtml(x.titel) + '</strong><br><span class="muted">' + escapeHtml(x.modTitel) + " · " + x.count + " Karten</span></div>" +
            '<a class="btn btn-sm btn-secondary" href="' + x.href + '">' + (ok ? "Nochmal" : "Lernen") + "</a></li>";
        }).join("");
        kopf += '<h2 class="sw-h2">Teilgebiete diese Woche</h2><p class="muted">Klinische Kartenthemen – so sind auch Geburtshilfe, Kinder, Notfall und die übrigen Bereiche abgedeckt.</p><ol class="heute-plan">' + themaLis + "</ol>";
      }
      kopf += '<div class="sw-box sw-einfach"><div class="sw-box-title">Diese Woche zusätzlich</div><p>' +
        (w.partner ? "<strong>Mit deinem Lernpartner:</strong> " + escapeHtml(w.partner) + "<br>" : "") +
        "<strong>Im Chat mit Claude:</strong> eine Prüfer-Runde (25 min) zum Wochenthema.</p>" +
        '<div class="cta-row"><button type="button" class="btn btn-sm btn-secondary" id="prompt-kopieren">Prüfer-Auftrag kopieren</button><a class="btn btn-sm btn-secondary" href="https://claude.ai/new" target="_blank" rel="noopener">Claude öffnen</a></div>' +
        '<textarea class="hidden" id="prompt-text">' + escapeHtml(pruefermodusPrompt(w.titel)) + "</textarea></div>";
      kopf += '<details class="plan-gesamt"><summary>Gesamtplan: Facharzt (20.01.) und DESA (09.04.)</summary><ol>' + wochenListe + "</ol></details>";
    }
    return '<div class="heute-start">' +
      (fertig
        ? '<div class="heute-fertig">✓ Für heute geschafft.</div><a class="btn btn-primary heute-los" href="#/mehr">+ Noch Zeit? Mehr lernen</a>'
        : '<a class="btn btn-primary heute-los" href="#/heute-weiter">▶ Heute lernen (ca. ' + pflicht.reduce(function (a, st) { return a + st.min; }, 0) + " min)</a>") +
      "</div>" +
      '<ol class="heute-plan">' + liste.map(zeile).join("") + "</ol>" +
      (fertig ? "" : '<p class="mehr-link"><a href="#/mehr">Mehr Zeit heute? Zusätzliche Runden zum Festigen oder Vorarbeiten →</a></p>') + kopf;
  }

  // ---------- „Mehr lernen“: wenn nach dem Tagesplan noch Zeit ist ----------
  // Konzept: erst festigen, was wackelt (erneutes Abrufen schwieriger Karten, schwächster Fall,
  // fällige Zeichnung) – sonst nach Plan vorarbeiten (nächstes Kapitel, neue Karten zuerst aus schon
  // verstandenen Kapiteln, nächster Fall). Jede Runde dauert etwa 15–20 min und kann wiederholt werden.
  function mehrKartenWdh() {
    const schwer = window.SRS.getDifficultCards(FLASHCARDS, progress);
    const bald = FLASHCARDS.filter(function (c) {
      const st = progress[c.id];
      return st && st.due && schwer.indexOf(c) === -1 && new Date(st.due).getTime() - Date.now() < 2 * 86400000;
    }).sort(function (a, b) { return new Date(progress[a.id].due) - new Date(progress[b.id].due); });
    return schwer.concat(bald).slice(0, 20);
  }
  function mehrKartenNeu() {
    // Neue Karten zuerst aus Themen, die du schon bearbeitet oder im Plan hattest.
    return neuKartenPriorisiert(facharztNeuFilter(window.SRS.getNewCards(FLASHCARDS, progress, "all"))).slice(0, 15);
  }
  function mehrVorschlaege() {
    const t = tagesplan();
    const heute = t.schritte.map(function (st) { return st.ziel; });
    const gelesen = window.SRS.loadLearnedSpezial();
    const L = window.LERNPLAN;
    const info = lernplanWoche();
    // Kapitel in Plan-Reihenfolge (Rückstand zuerst), danach alle übrigen Kapitel
    const kapListe = [];
    if (L) L.wochen.forEach(function (w, i) { (w.kapitel || []).forEach(function (k) { kapListe.push([k[0] + "/" + k[1], i]); }); });
    SPEZIAL.forEach(function (o) { o.chapters.forEach(function (c) { kapListe.push([o.id + "/" + c.id, null]); }); });
    const kapNaechst = kapListe.find(function (k) { return gelesen.indexOf(k[0]) === -1 && heute.indexOf(k[0]) === -1; });
    let kapitel = null;
    if (kapNaechst) {
      kapitel = kapitelInfo(kapNaechst[0].split("/")[0], kapNaechst[0].split("/")[1]);
      if (kapitel) kapitel.hinweis = kapNaechst[1] === null ? "über den Plan hinaus" : info && kapNaechst[1] < info.nr ? "aus Woche " + (kapNaechst[1] + 1) + " nachholen" : info && kapNaechst[1] > info.nr ? "vorarbeiten aus Woche " + (kapNaechst[1] + 1) : "aus dieser Woche";
    }
    const fst = loadFaelle();
    const F = window.FAELLE || [];
    const fallIds = [];
    if (L) L.wochen.forEach(function (w) { (w.faelle || []).forEach(function (id) { if (fallIds.indexOf(id) === -1) fallIds.push(id); }); });
    F.forEach(function (f) { if (fallIds.indexOf(f.id) === -1) fallIds.push(f.id); });
    const fallNeuId = fallIds.find(function (id) { return !fst[id] && heute.indexOf(id) === -1 && F.some(function (f) { return f.id === id; }); });
    const fallSchwach = F.filter(function (f) { const e = fst[f.id]; return e && e.prozent < 80 && heuteStr(e.datum) !== t.datum; })
      .sort(function (a, b) { return fst[a.id].prozent - fst[b.id].prozent; })[0] || null;
    const zst = loadZeichnen();
    const zeichnung = (window.ZEICHNEN || []).find(function (z) { return zst[z.id] && zeichnenStatus(z.id, zst).faellig && heute.indexOf(z.id) === -1; }) || null;
    const wdh = mehrKartenWdh();
    const schwer = window.SRS.getDifficultCards(FLASHCARDS, progress).length;
    return {
      kapitel: kapitel, wdh: wdh.length, schwer: schwer, neu: mehrKartenNeu().length,
      fallNeu: fallNeuId ? F.find(function (f) { return f.id === fallNeuId; }) : null,
      fallSchwach: fallSchwach, fallSchwachProzent: fallSchwach ? fst[fallSchwach.id].prozent : null,
      zeichnung: zeichnung,
      // Festigen zuerst, wenn deutlich etwas wackelt
      festigenZuerst: schwer >= 5 || (fallSchwach && fst[fallSchwach.id].prozent < 60) || !!zeichnung
    };
  }
  function renderMehr() {
    const t = tagesplan();
    const pflicht = alleSchritte(t).filter(function (st) { return !st.optional; });
    const fertig = pflicht.every(function (st) { return schrittErledigt(t, st); });
    // Zusatzrunden laufen frei, ohne die Tagesplan-Leiste
    if (fertig) { try { sessionStorage.removeItem(TAGESMODUS_KEY); } catch (e) { /* egal */ } }
    const v = mehrVorschlaege();
    const zeile = function (min, titel, text, href, knopf) {
      return '<li class="heute-schritt"><span class="heute-nr">' + min + "</span>" +
        '<div class="heute-text"><strong>' + escapeHtml(titel) + '</strong><br><span class="muted">' + escapeHtml(text) + "</span></div>" +
        (href ? '<a class="btn btn-sm btn-primary" href="' + href + '">' + knopf + "</a>" : "") + "</li>";
    };
    const festigen = [];
    const gemeldet = gemeldeteKarten().length;
    if (gemeldet) festigen.push(zeile(10, "Deine gemeldeten Stellen", gemeldet + " Karte(n) zu Themen, die du als unklar oder fehlerhaft gemeldet hast – oft schon überarbeitet", "#/learn-session/all/mehr-meldung", "Starten"));
    if (v.wdh) festigen.push(zeile(10, "Wackelige Karten", v.wdh + " Karten: zuerst die mit „Nochmal“ oder „Schwer“ bewerteten (" + v.schwer + "), dann die bald fälligen", "#/learn-session/all/mehr-wdh", "Starten"));
    if (v.fallSchwach) festigen.push(zeile(20, "Fall wiederholen: " + v.fallSchwach.titel, "Beim letzten Mal " + v.fallSchwachProzent + " % – laut durchsprechen", "#/fall/" + v.fallSchwach.id, "Fall starten"));
    if (v.zeichnung) festigen.push(zeile(15, "Zeichnung wiederholen: " + v.zeichnung.titel, "Fällig – frei zeichnen und dabei erklären", "#/zeichnen-aufgabe/" + v.zeichnung.id, "Zeichnen"));
    const neues = [];
    if (v.kapitel) neues.push(zeile(20, "Verstehen: " + v.kapitel.titel, v.kapitel.organ + " – " + v.kapitel.hinweis, v.kapitel.href, "Kapitel öffnen"));
    if (v.neu) neues.push(zeile(10, v.neu + " neue Karten", "Zuerst aus Kapiteln, die du schon verstanden hast – so wird Verstandenes abrufbar", "#/learn-session/all/mehr-neu", "Starten"));
    if (v.fallNeu) neues.push(zeile(20, "Neuer Fall: " + v.fallNeu.titel, "Laut durchsprechen wie in der Prüfung", "#/fall/" + v.fallNeu.id, "Fall starten"));
    const block = function (titel, text, items, empfohlen, leer) {
      return '<section class="mehr-block' + (empfohlen ? " mehr-empfohlen" : "") + '"><h2>' + titel + (empfohlen ? ' <span class="mehr-tag">Empfohlen</span>' : "") + "</h2>" +
        '<p class="muted">' + text + "</p>" + (items.length ? '<ol class="heute-plan">' + items.join("") + "</ol>" : '<p>' + leer + "</p>") + "</section>";
    };
    const festigenZuerst = (v.festigenZuerst || gemeldet > 0) && festigen.length;
    const bF = block("Festigen", "Was wackelt, verankert sich am stärksten, wenn du es erneut aus dem Gedächtnis abrufst.", festigen, festigenZuerst, "Gerade wackelt nichts – nimm dir etwas Neues vor.");
    const bN = block("Vorarbeiten", "Nach Plan weiter: Was du heute vorarbeitest, ist Puffer für Tage mit wenig Zeit.", neues, !festigenZuerst && neues.length, "Alles Neue ist erledigt – festige oder simuliere eine Prüfung.");
    app.innerHTML = nav("dashboard") + '<main class="container narrow"><h1>Mehr lernen</h1>' +
      (fertig ? '<p>Tagesplan erledigt – und noch Zeit. Wähle eine Runde (je 10–20 min); danach kannst du jederzeit noch eine anhängen.</p>'
        : '<div class="sw-box sw-einfach"><p>Dein Tagesplan ist noch offen. Am meisten bringt es, ihn zuerst abzuschließen – dann hier weiter.</p><div class="cta-row"><a class="btn btn-sm btn-primary" href="#/heute-weiter">Tagesplan fortsetzen</a></div></div>') +
      (festigenZuerst ? bF + bN : bN + bF) +
      '<section class="mehr-block"><h2>Prüfungsform</h2><p class="muted">Ab und zu frei sprechen statt lesen: mit deinem Lernpartner oder im Chat mit Claude (Prüfer-Auftrag auf der Startseite kopieren).</p>' +
      '<div class="cta-row"><a class="btn btn-sm btn-secondary" href="#/soe">Szenario üben</a><a class="btn btn-sm btn-secondary" href="#/dashboard">Prüfer-Auftrag</a></div></section>' +
      '<p class="muted">Tipp: Mehr als 60–90 min am Tag bringen meist weniger als Schlaf und eine Pause – Lernen festigt sich zwischen den Einheiten.</p>' +
      "</main>";
  }

  // Ein Klick: zum nächsten offenen Schritt; danach führt eine Leiste von Schritt zu Schritt
  function heuteWeiter(ziel) {
    try { sessionStorage.setItem(TAGESMODUS_KEY, "1"); } catch (e) { /* ohne Sitzungsspeicher */ }
    if (ziel) {
      const t = tagesplan();
      const href = decodeURIComponent(ziel);
      if (t.besucht) { t.besucht[href] = true; speichereTag(t); }
      location.replace(href);
      return;
    }
    const st = naechsterSchritt();
    if (!st) {
      try { sessionStorage.removeItem(TAGESMODUS_KEY); } catch (e) { /* egal */ }
      app.innerHTML = nav("dashboard") + '<main class="container narrow"><h1>Für heute geschafft ✓</h1>' +
        '<p>Alle Schritte des Tagesplans sind erledigt. Das Gelernte festigt sich am besten mit Pausen – morgen geht es weiter.</p>' +
        '<p class="muted">Noch Zeit? Dann eine Zusatzrunde: festigen, was wackelt, oder nach Plan vorarbeiten.</p>' +
        '<div class="cta-row"><a class="btn btn-primary" href="#/mehr">+ Mehr lernen</a><a class="btn btn-secondary" href="#/dashboard">Zur Startseite</a></div></main>';
      return;
    }
    if (st.typ === "link") { const t = tagesplan(); t.besucht[st.href] = true; speichereTag(t); }
    location.replace(st.href);
  }
  function tagesleiste() {
    let aktiv = false;
    try { aktiv = sessionStorage.getItem(TAGESMODUS_KEY) === "1"; } catch (e) { aktiv = false; }
    const alt = document.querySelector(".tagesleiste");
    if (alt) alt.remove();
    const route = (location.hash || "").replace(/^#\//, "").split("/")[0];
    if (!aktiv || !route || route === "dashboard" || route === "heute-weiter" || route === "learn-session" || route === "mehr") return;
    const t = tagesplan();
    const liste = alleSchritte(t).filter(function (st) { return !st.optional; });
    const n = liste.filter(function (st) { return schrittErledigt(t, st); }).length;
    const el = document.createElement("div");
    el.className = "tagesleiste";
    el.innerHTML = '<span>Tagesplan: ' + n + " von " + liste.length + ' erledigt</span><a class="btn btn-sm btn-primary" href="#/heute-weiter">Weiter →</a><button type="button" class="btn btn-sm btn-secondary" aria-label="Tagesplan-Leiste schließen">×</button>';
    el.querySelector("button").addEventListener("click", function () { try { sessionStorage.removeItem(TAGESMODUS_KEY); } catch (e) { /* egal */ } el.remove(); });
    document.body.appendChild(el);
  }

  function renderDashboard() {
    const totalDue = window.SRS.getDueCards(FLASHCARDS, progress, "all").length;
    const totalNew = facharztNeuFilter(window.SRS.getNewCards(FLASHCARDS, progress, "all")).length;
    const sessionSize = totalDue + Math.min(totalNew, 15);
    let gemeistert = 0;
    FLASHCARDS.forEach(function (c) { const st = progress[c.id]; if (st && st.box >= 4) gemeistert++; });
    const streak = window.SRS.getStreak();
    const zst = loadZeichnen();
    // Fällig = schon geübt und Wiederholung erreicht; nie geübte Aufgaben zählen als „neu“
    const zFaellig = (window.ZEICHNEN || []).filter(function (z) { return zst[z.id] && zeichnenStatus(z.id, zst).faellig; }).length;
    const zNeu = (window.ZEICHNEN || []).filter(function (z) { return !zst[z.id]; }).length;
    const zSicher = (window.ZEICHNEN || []).filter(function (z) { return zst[z.id] && zst[z.id].stufe >= 2; }).length;
    const fst = loadFaelle();
    const fIds = Object.keys(fst);
    const fSchnitt = fIds.length ? Math.round(fIds.reduce(function (a, k) { return a + fst[k].prozent; }, 0) / fIds.length) : null;
    let sims = [];
    try { sims = JSON.parse(localStorage.getItem(SOE_SIM_KEY) || "[]"); } catch (e) { sims = []; }
    const letzteSim = sims.length ? sims[sims.length - 1].datum : null;
    const tageSeitSim = letzteSim ? Math.floor((Date.now() - new Date(letzteSim).getTime()) / 86400000) : null;
    let datum = null;
    try { datum = localStorage.getItem(PRUEFUNGSDATUM_KEY); } catch (e) { datum = null; }
    if (!datum && window.LERNPLAN) datum = window.LERNPLAN.pruefung;
    const tageBis = datum ? Math.ceil((new Date(datum + "T09:00:00").getTime() - Date.now()) / 86400000) : null;
    // Zweiter Meilenstein: Facharztprüfung – bis dahin sollen alle Themen durchgearbeitet sein.
    const facharzt = (window.LERNPLAN && window.LERNPLAN.facharzt) || null;
    const tageBisFA = facharzt ? Math.ceil((new Date(facharzt + "T09:00:00").getTime() - Date.now()) / 86400000) : null;
    const vorschlag = heuteVorschlagFall();

    const schritt = function (nr, titel, text, href, knopf, erledigt) {
      return '<li class="heute-schritt' + (erledigt ? " heute-erledigt" : "") + '"><span class="heute-nr">' + (erledigt ? "✓" : nr) + "</span>" +
        '<div class="heute-text"><strong>' + titel + "</strong><br><span class=\"muted\">" + text + "</span></div>" +
        '<a class="btn ' + (erledigt ? "btn-secondary" : "btn-primary") + ' btn-sm" href="' + href + '">' + knopf + "</a></li>";
    };
    app.innerHTML =
      nav("dashboard") +
      '<main class="container narrow">' +
      "<h1>Heute</h1>" +
      '<div class="heute-datum">' +
      (tageBis !== null
        ? (tageBis >= 0 ? "Noch <strong>" + tageBis + " Tage</strong> bis zur mündlichen Prüfung (" + new Date(datum).toLocaleDateString("de-DE") + ")." : "Prüfungsdatum " + new Date(datum).toLocaleDateString("de-DE") + " liegt in der Vergangenheit.") +
          ' <button type="button" class="btn btn-sm btn-secondary" id="datum-aendern">ändern</button>'
        : "Wann ist deine mündliche Prüfung? ") +
      '<span id="datum-form" class="' + (tageBis !== null ? "hidden" : "") + '"><input type="date" id="datum-input" value="' + (datum || "") + '"> <button type="button" class="btn btn-sm btn-primary" id="datum-speichern">Speichern</button></span>' +
      (tageBisFA !== null && tageBisFA >= 0 ? '<div class="facharzt-datum muted">Facharztprüfung in <strong>' + tageBisFA + ' Tagen</strong> (' + new Date(facharzt).toLocaleDateString("de-DE") + ") – bis dahin alle Themen einmal durcharbeiten.</div>" : "") +
      "</div>" +
      zeitplanHtml() +
      kapitelProTagHtml() +
      (lernplanHtml() ||
      '<h2>Dein Plan für heute</h2>' +
      '<ol class="heute-plan">' +
      schritt(1, "Wiederholen", sessionSize ? (totalDue ? totalDue + " fällige Karten" + (totalNew ? " + bis zu 15 neue" : "") : Math.min(totalNew, 15) + " neue Karten") + " – Wissen frisch halten" : "Alles wiederholt – heute nichts fällig", "#/learn-session/all", sessionSize ? "Starten (" + sessionSize + ")" : "Freies Lernen", !sessionSize) +
      (vorschlag ? schritt(2, "Ein Fall laut durchsprechen", escapeHtml(vorschlag.f.titel) + " (" + vorschlag.text + ")", "#/fall/" + vorschlag.f.id, "Fall starten", false) : "") +
      schritt(3, "Zeichnen", zFaellig ? zFaellig + " Zeichnungen zur Wiederholung fällig – zeichnen und dabei erklären" : zNeu ? "Eine neue Zeichnung üben (" + zNeu + " noch offen) – zeichnen und dabei erklären" : "Alle Zeichnungen sicher – nichts fällig", "#/zeichnen", zFaellig ? "Zeichnen (" + zFaellig + ")" : "Zeichnen", !zFaellig && !zNeu) +
      schritt(4, "Prüfungstag simulieren", tageSeitSim === null ? "Noch nie gemacht – 4 SOEs wie am echten Tag" : "Zuletzt vor " + tageSeitSim + " Tagen – ideal etwa einmal pro Woche", "#/soe-tag", "Simulieren", tageSeitSim !== null && tageSeitSim < 7) +
      "</ol>") +
      '<div class="stat-cards heute-stats">' +
      '<div class="stat-card"><div class="stat-value">' + (streak > 0 ? "🔥 " + streak : streak) + '</div><div class="stat-label">Tage am Stück</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + Math.round(100 * gemeistert / Math.max(1, FLASHCARDS.length)) + ' %</div><div class="stat-label">Karten gemeistert</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + fIds.length + " / " + (window.FAELLE || []).length + '</div><div class="stat-label">Fälle' + (fSchnitt !== null ? " · Ø " + fSchnitt + " %" : "") + "</div></div>" +
      '<div class="stat-card"><div class="stat-value">' + zSicher + " / " + (window.ZEICHNEN || []).length + '</div><div class="stat-label">Zeichnungen sicher</div></div>' +
      "</div>" +
      '<p class="muted heute-links"><a href="#/pruefung">So läuft die mündliche Prüfung</a> · <a href="#" id="show-onboarding-link">Kurzanleitung</a></p>' +
      "</main>";
    const by = function (id, fn) { const el = document.getElementById(id); if (el) el.addEventListener("click", fn); };
    by("datum-aendern", function () { document.getElementById("datum-form").classList.remove("hidden"); });
    by("kptag-plus", function () { setKapitelProTag(kapitelProTag() + 1); renderDashboard(); });
    by("kptag-minus", function () { setKapitelProTag(kapitelProTag() - 1); renderDashboard(); });
    by("prompt-kopieren", function () {
      const txt = document.getElementById("prompt-text").value;
      const fertig = function () { showToast("Auftrag kopiert – in Claude einfügen und loslegen."); };
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(fertig, function () { showToast(txt); });
      else showToast(txt);
    });
    by("datum-speichern", function () {
      const v = document.getElementById("datum-input").value;
      try { if (v) localStorage.setItem(PRUEFUNGSDATUM_KEY, v); else localStorage.removeItem(PRUEFUNGSDATUM_KEY); } catch (e) { /* Speicher blockiert */ }
      renderDashboard();
    });
  }

  // ---------- Bereichsseiten „Wissen“ und „Üben“ ----------
  function kachel(href, titel, text) {
    return '<a class="algo-card kachel" href="' + href + '"><div class="algo-card-title">' + titel + '</div><p class="muted">' + text + "</p></a>";
  }
  function renderWissen() {
    app.innerHTML =
      nav("wissen") +
      '<main class="container">' +
      "<h1>Wissen</h1>" +
      '<p class="muted">Nachlesen und verstehen – jeweils mit Kausalketten, Abbildungen und Abkürzungsverzeichnis.</p>' +
      '<div class="algo-grid">' +
      kachel("#/spezial", "Spezialwissen", "Organsysteme in der Tiefe: Herz, Lunge, Niere, Gehirn, Leber, Blut, Nerv und Muskel, Säure-Basen, Hormone, Pharmakologie") +
      kachel("#/physiologie", "Physiologie-Mechanismen", "Regelkreise Schritt für Schritt – nachlesen oder als Trainer") +
      kachel("#/drugs", "Medikamente", "Steckbriefe mit Wirkmechanismus, Dosierung, Kontraindikationen und Antidot") +
      kachel("#/algorithms", "Notfall-Algorithmen", "Reanimation, Atemweg, Anaphylaxie, MH, LAST – mit Ablauf-Trainer") +
      kachel("#/leitlinien", "Leitlinien", "Kernempfehlungen der gültigen Leitlinien zum Durchgehen und Abfragen") +
      kachel("#/tables", "Vergleichstabellen", "Ähnliches sicher unterscheiden") +
      kachel("#/kurven", "Kurven deuten", "Kapnographie, Arterie, ZVD, Spirometrie, ROTEM und mehr") +
      kachel("#/rechnen", "Rechnen", "Typische Prüfungsrechnungen mit Lösungsweg") +
      kachel("#/literatur", "Literatur", "Zusammenfassungen eingebrachter Fachartikel") +
      kachel("#/paper", "Paper lesen", PAPER.length + " Fachartikel und CME-Beiträge 2025/2026 aus A&amp;I und Die Anaesthesiologie (" + PAPER.filter(function (p) { return p.f !== "abo"; }).length + " frei lesbar)") +
      "</div></main>";
  }
  function renderUeben() {
    const due = window.SRS.getDueCards(FLASHCARDS, progress, "all").length;
    const dueMcq = window.SRS.getDueCards(MCQ, progress, "all").length;
    const falsch = loadWrong().length;
    app.innerHTML =
      nav("ueben") +
      '<main class="container">' +
      "<h1>Üben</h1>" +
      '<p class="muted">Wissen abrufen statt wiederlesen – alles wird per Spaced Repetition wieder eingeplant.</p>' +
      '<div class="algo-grid">' +
      kachel("#/learn", "Karteikarten", (due ? due + " fällig · " : "") + FLASHCARDS.length + " Karten, nach Modul oder gemischt") +
      kachel("#/fokus", "Wissenslücken", "Schwierige Karten und nachgeschlagene Begriffe gezielt wiederholen") +
      kachel("#/test", "Wissenscheck", (dueMcq ? dueMcq + " fällig · " : "") + MCQ.length + " Fragen mit einer besten Antwort") +
      (falsch ? kachel("#/test-session/fehler-all", "Fehlertraining", falsch + " falsch beantwortete Fragen wiederholen, bis sie sitzen") : "") +
      "</div></main>";
  }

  // ---------- Learn ----------
  function renderLearnSetup(preselect) {
    const options = CURRICULUM.map(function (m) {
      const sel = preselect === m.id ? " selected" : "";
      return '<option value="' + m.id + '"' + sel + ">" + escapeHtml(m.title) + "</option>";
    }).join("");
    app.innerHTML =
      nav("learn") +
      '<main class="container narrow">' +
      "<h1>Karteikarten lernen</h1>" +
      '<p class="muted">Spaced Repetition (Leitner-System): fällige Karten werden zuerst wiederholt, neue Karten werden nach und nach eingeführt.</p>' +
      '<label for="learn-module">Modul</label>' +
      '<select id="learn-module"><option value="all"' + (preselect === "all" || !preselect ? " selected" : "") + '>Alle Module (gemischt)</option>' + options + "</select>" +
      '<label for="learn-subtopic">Unterthema</label>' +
      '<select id="learn-subtopic"><option value="all">Alle Unterthemen</option></select>' +
      '<div class="cta-row"><button class="btn btn-primary" id="start-learn">Lernsession starten</button></div>' +
      "</main>";

    function refreshSubtopics() {
      const modId = document.getElementById("learn-module").value;
      const subSelect = document.getElementById("learn-subtopic");
      const mod = moduleById(modId);
      if (!mod) {
        subSelect.innerHTML = '<option value="all">Alle Unterthemen</option>';
        subSelect.disabled = true;
      } else {
        subSelect.disabled = false;
        subSelect.innerHTML = '<option value="all">Alle Unterthemen</option>' +
          mod.subtopics.map(function (st) { return '<option value="' + st.id + '">' + escapeHtml(st.title) + "</option>"; }).join("");
      }
    }
    document.getElementById("learn-module").addEventListener("change", refreshSubtopics);
    refreshSubtopics();

    document.getElementById("start-learn").addEventListener("click", function () {
      const mod = document.getElementById("learn-module").value;
      const sub = document.getElementById("learn-subtopic").value;
      location.hash = "#/learn-session/" + mod + (sub !== "all" ? "/" + sub : "");
    });
  }

  let learnQueue = [];
  let learnStats = { reviewed: 0, again: 0, hard: 0, good: 0, easy: 0 };
  // Schützt vor einem Doppelklick/-tap, der schnell genug ist, um nach dem Kartenwechsel
  // (renderLearnCard() läuft synchron im selben Klick-Handler) noch auf den entsprechenden
  // Button der NÄCHSTEN Karte zu treffen — {once:true} schützt nur den jeweils EINEN
  // Button, nicht den kurzen Moment des Kartenwechsels selbst.
  let lastCardAdvanceAt = 0;

  let learnSessionKey = null;

  function startLearnSession(moduleId, subtopicId) {
    // Siehe startTestSession: Browser-Zurück/Vorwärts auf dieselbe Session darf den
    // bereits gesammelten Fortschritt (Statistik, durchmischte Warteschlange) nicht
    // verwerfen. Eine bereits ABGESCHLOSSENE Session (Warteschlange leer) darf dagegen
    // frei neu aufgebaut werden, z.B. um neu fällig gewordene Karten einzubeziehen.
    const key = moduleId + "|" + (subtopicId || "");
    if (learnSessionKey === key && learnQueue.length > 0) {
      renderLearnCard();
      return;
    }
    learnSessionKey = key;
    learnStats = { reviewed: 0, again: 0, hard: 0, good: 0, easy: 0 };
    if (moduleId === "difficult") {
      learnQueue = window.SRS.getDifficultCards(FLASHCARDS, progress);
      if (learnQueue.length === 0) {
        app.innerHTML =
          nav("learn") +
          '<main class="container narrow"><h1>Keine schwierigen Karten</h1>' +
          '<p>Aktuell ist keine Karte mit „Nochmal" oder „Schwer" bewertet.</p>' +
          '<a class="btn btn-secondary" href="#/dashboard">Zurück zum Dashboard</a></main>';
        return;
      }
      renderLearnCard();
      return;
    }
    let due, fresh;
    if (moduleId === "spezial") {
      // Spezialwissen: Selbsttest-Karten eines Organs (subtopicId = "herz") oder
      // eines einzelnen Kapitels (subtopicId = "herz:ekk").
      const sel = String(subtopicId || "").split(":");
      const pool = FLASHCARDS.filter(function (c) {
        return c.spezialwissen === sel[0] && (!sel[1] || c.kapitel === sel[1]);
      });
      due = window.SRS.getDueCards(pool, progress);
      fresh = window.SRS.getNewCards(pool, progress);
    } else {
      due = window.SRS.getDueCards(FLASHCARDS, progress, moduleId);
      fresh = window.SRS.getNewCards(FLASHCARDS, progress, moduleId);
    }
    if (moduleId !== "spezial" && subtopicId && subtopicId !== "all" && subtopicId !== "tag" && !/^mehr-/.test(subtopicId)) {
      due = due.filter(function (c) { return c.subtopic === subtopicId; });
      fresh = fresh.filter(function (c) { return c.subtopic === subtopicId; });
    }
    // Neue Karten bevorzugt aus Themen, die inhaltlich schon bearbeitet oder im Plan dran waren
    // (Tages- und Freies-Lernen-Modus); sonst wie gehabt.
    if (subtopicId === "tag" || moduleId === "all") fresh = neuKartenPriorisiert(facharztNeuFilter(fresh));
    fresh = fresh.slice(0, 20);
    // Durchmischt statt blockweise nach Unterthema abzuarbeiten (Interleaving) —
    // gemischte statt geblockte Praxis verbessert nachweislich Transfer und
    // langfristiges Behalten, auch wenn es sich beim Lernen schwerer anfühlt.
    learnQueue = shuffle(due.concat(fresh));
    if (subtopicId === "tag") {
      // Garantierte Mischung: bis zu 15 neue Karten (bevorzugt aus schon verstandenen Themen,
      // also die neu erklärten Inhalte) kommen IMMER mit, der Rest wird mit fälligen
      // Wiederholungen auf höchstens 30 Karten aufgefüllt – sonst würden viele fällige Karten
      // die neuen komplett verdrängen. 30/15 ist bewusst moderat: unsere Karten sind lange
      // Kausal-Erklärungen (hohe Komplexität), und daneben laufen täglich noch Kapitel/Fälle.
      const freshPick = shuffle(fresh).slice(0, 15);
      const duePick = shuffle(due).slice(0, Math.max(0, 30 - freshPick.length));
      learnQueue = shuffle(freshPick.concat(duePick));
    }
    if (subtopicId === "mehr-wdh") learnQueue = shuffle(mehrKartenWdh());
    if (subtopicId === "mehr-neu") learnQueue = mehrKartenNeu();
    if (subtopicId === "mehr-meldung") learnQueue = shuffle(gemeldeteKarten());
    if (learnQueue.length === 0 && /^mehr-/.test(subtopicId || "")) { location.replace("#/mehr"); return; }
    if (learnQueue.length === 0 && subtopicId === "tag") {
      const t = tagesplan(); t.karten = true; speichereTag(t);
      location.replace("#/heute-weiter");
      return;
    }
    if (learnQueue.length === 0) {
      app.innerHTML =
        nav("learn") +
        '<main class="container narrow"><h1>Keine Karten fällig</h1>' +
        '<p>Für diese Auswahl sind aktuell keine Karten fällig und keine neuen Karten verfügbar. Komm später wieder oder wähle eine andere Auswahl.</p>' +
        '<a class="btn btn-secondary" href="' + (moduleId === "spezial" ? "#/spezial-organ/" + escapeHtml(String(subtopicId || "").split(":")[0]) : "#/learn") + '">Zurück</a></main>';
      return;
    }
    renderLearnCard();
  }

  function renderLearnCard() {
    lastCardAdvanceAt = Date.now();
    if (learnQueue.length === 0) {
      const ausPlan = learnSessionKey === "all|tag";
      const ausMehr = /^all\|mehr-/.test(learnSessionKey || "");
      if (ausPlan) { const t = tagesplan(); t.karten = true; speichereTag(t); }
      app.innerHTML =
        nav("learn") +
        '<main class="container narrow"><h1>Session abgeschlossen 🎉</h1>' +
        '<p>Karten wiederholt: <strong>' + learnStats.reviewed + '</strong></p>' +
        '<p>Nochmal: ' + learnStats.again + " · Schwer: " + learnStats.hard + " · Gut: " + learnStats.good + " · Leicht: " + learnStats.easy + '</p>' +
        (ausMehr ? '<div class="cta-row"><a class="btn btn-primary" href="#/mehr">+ Noch eine Runde</a> <a class="btn btn-secondary" href="#/dashboard">Zur Startseite</a></div>'
          : ausPlan ? '<div class="cta-row"><a class="btn btn-primary" href="#/heute-weiter">Weiter im Tagesplan →</a> <a class="btn btn-secondary" href="#/dashboard">Zur Startseite</a></div>'
          : '<div class="cta-row"><a class="btn btn-primary" href="#/dashboard">Zur Startseite</a> <a class="btn btn-secondary" href="#/learn">Weiter lernen</a></div>') +
        "</main>";
      return;
    }
    const card = learnQueue[0];
    const remaining = learnQueue.length;
    const isProfile = !!card.profile;
    const backContent = (isProfile ? renderProfile(card.profile) : richText(card.back)) + standBadge(card.guideline) +
      glossaryHtml(card.front + " " + (isProfile ? Object.keys(card.profile).map(function (k) { return card.profile[k]; }).join(" ") : card.back));
    const backClass = "flashcard-back hidden lookup-source" + (isProfile ? " profile-back" : "");
    app.innerHTML =
      // Kompakte Navigation (nur Marke + Beenden-Link statt aller 12 Reiter) während
      // einer aktiven Lernkarte: schafft spürbar mehr sichtbaren Platz für Karte und
      // Buttons, besonders auf kleinen Bildschirmen, wo sonst gescrollt werden müsste.
      nav("learn", true) +
      '<main class="container narrow">' +
      '<div class="session-progress">Noch ' + remaining + " Karte(n) · " + escapeHtml(moduleById(card.module).title) + " – " + escapeHtml(subtopicTitle(card.module, card.subtopic)) + "</div>" +
      '<div class="flashcard' + (isProfile ? " flashcard-profile" : "") + '" id="flashcard">' +
      '<div class="flashcard-front lookup-source" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + escapeHtml(card.front) + "</div>" +
      '<div class="' + backClass + '" id="flashcard-back" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + backContent + "</div>" +
      "</div>" +
      '<div class="report-row">' + reportButton(card.id, card.front) + "</div>" +
      // Eine einzige Button-Zeile (max. 4 Buttons gleichzeitig sichtbar) statt zwei
      // parallelen Zeilen: zuerst die 3 Konfidenz-Buttons, nach dem Aufdecken wird
      // derselbe Zeilen-Inhalt durch die 4 Bewertungs-Buttons ersetzt.
      '<p class="step-label muted" id="action-step-label">Wie sicher bist du?</p>' +
      '<div class="cta-row confidence-row" id="action-row" data-mode="confidence">' +
      '<button class="btn confidence-sicher" data-confidence="sicher"><kbd>1</kbd> Weiß ich sicher</button>' +
      '<button class="btn confidence-unsicher" data-confidence="unsicher"><kbd>2</kbd> Unsicher</button>' +
      '<button class="btn confidence-keine" data-confidence="keine"><kbd>3</kbd> Keine Ahnung</button>' +
      "</div>" +
      "</main>";
    wrapAllLookupSources();

    const actionRow = document.getElementById("action-row");

    // Konfidenz-Auswahl deckt die Karte sofort auf (kein zusätzlicher Klick) —
    // erfasst aber vorab die Selbsteinschätzung, um sie später mit dem
    // tatsächlichen Ergebnis (Nochmal/Schwer vs. Gut/Leicht) zu vergleichen.
    let cardConfidence = null;
    bindConfidenceButtons();

    function bindConfidenceButtons() {
      actionRow.querySelectorAll("[data-confidence]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          if (Date.now() - lastCardAdvanceAt < 350) return; // schützt vor Doppelklick/-tap-Überhang der vorigen Karte
          cardConfidence = btn.getAttribute("data-confidence");
          document.getElementById("flashcard-back").classList.remove("hidden");
          showRatingButtons();
        }, { once: true });
      });
    }

    function showRatingButtons() {
      document.getElementById("action-step-label").textContent = "Wie lief es wirklich?";
      actionRow.className = "cta-row rating-row";
      actionRow.setAttribute("data-mode", "rating");
      actionRow.innerHTML =
        '<button class="btn rating-again" data-rating="again"><kbd>1</kbd> Nochmal</button>' +
        '<button class="btn rating-hard" data-rating="hard"><kbd>2</kbd> Schwer</button>' +
        '<button class="btn rating-good" data-rating="good"><kbd>3</kbd> Gut</button>' +
        '<button class="btn rating-easy" data-rating="easy"><kbd>4</kbd> Leicht</button>';
      actionRow.querySelectorAll("[data-rating]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          if (Date.now() - lastCardAdvanceAt < 150) return; // schützt vor einem versehentlichen Doppelklick, der schon auf die nächste Karte trifft
          const rating = btn.getAttribute("data-rating");
          window.SRS.reviewCard(progress, card.id, rating, cardConfidence);
          if (cardConfidence) {
            window.SRS.recordCalibration(cardConfidence, rating === "good" || rating === "easy");
          }
          learnStats.reviewed++;
          learnStats[rating]++;
          learnQueue.shift();
          if (rating === "again") learnQueue.splice(Math.min(3, learnQueue.length), 0, card);
          renderLearnCard();
        }, { once: true });
      });
    }
  }

  // ---------- Test ----------
  // Zwei Modi: Übungsmodus mit sofortigem Feedback pro Frage (lerneffektiver für
  // Übung — sofortiges Feedback verstärkt aktives Abrufen) und Prüfungssimulation
  // mit verzögertem Feedback erst am Ende (realistische Prüfungsbedingung).
  let pendingTestMode = "practice";

  function renderTestSetup() {
    const options = CURRICULUM.map(function (m) {
      return '<option value="' + m.id + '">' + escapeHtml(m.title) + " (" + MCQ.filter(function(q){return q.module===m.id;}).length + " Fragen)</option>";
    }).join("");
    const dueMcqCount = window.SRS.getDueCards(MCQ, progress, "all").length;
    app.innerHTML =
      nav("test") +
      '<main class="container narrow">' +
      "<h1>Testmodus</h1>" +
      '<p class="muted">Fragen mit einer besten Antwort als Wissenscheck. Jede Frage wird wie eine Karteikarte per Spaced Repetition wieder eingeplant; falsch beantwortete landen im Fehlertraining.</p>' +
      '<label for="test-mode">Modus</label>' +
      '<select id="test-mode">' +
      '<option value="practice">Übungsmodus (sofortiges Feedback pro Frage)</option>' +
      '<option value="exam">Mit Zeitlimit (90 s pro Frage, Auswertung am Ende)</option>' +
      "</select>" +
      '<label for="test-module">Modul</label>' +
      '<select id="test-module">' +
      (dueMcqCount > 0 ? '<option value="due">Fällige Testfragen (' + dueMcqCount + ")</option>" : "") +
      '<option value="blueprint">Alle Module gewichtet (je ca. Hälfte Grundlagen und Klinik, wie Paper A und B)</option>' +
      '<option value="mixed">Gemischt (zufällig aus allen Fragen)</option>' +
      (wrongQuestions().length ? '<option value="fehler">Fehlertraining: zuletzt falsch beantwortete Fragen (' + wrongQuestions().length + ")</option>" : "") +
      options + "</select>" +
      '<label for="test-count">Anzahl Fragen</label>' +
      '<select id="test-count">' +
      '<option value="10">10</option>' +
      '<option value="20">20</option>' +
      '<option value="40">40</option>' +
      '<option value="60">60 (EDAIC-Papierformat)</option>' +
      '<option value="all">Alle verfügbaren</option>' +
      "</select>" +
      '<div class="cta-row"><button class="btn btn-primary" id="start-test">Test starten</button></div>' +
      "</main>";
    document.getElementById("start-test").addEventListener("click", function () {
      const mod = document.getElementById("test-module").value;
      const count = document.getElementById("test-count").value;
      pendingTestMode = document.getElementById("test-mode").value;
      location.hash = "#/test-session/" + mod + "-" + count;
    });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  let testState = null;
  let examTimerInterval = null;
  const EXAM_SECONDS_PER_QUESTION = 90; // ~90s/Frage entspricht dem realen EDAIC-Part-1-Zeitbudget (Online-Format: 90min/60 Fragen)

  function clearExamTimer() {
    if (examTimerInterval) { clearInterval(examTimerInterval); examTimerInterval = null; }
  }

  function tickExamTimer() {
    if (!testState || !testState.deadline) { clearExamTimer(); return; }
    const remainingMs = testState.deadline - Date.now();
    const el = document.getElementById("exam-timer");
    if (remainingMs <= 0) {
      clearExamTimer();
      finishTest();
      return;
    }
    if (el) {
      const totalSec = Math.floor(remainingMs / 1000);
      const mm = Math.floor(totalSec / 60);
      const ss = totalSec % 60;
      el.textContent = "⏱ " + mm + ":" + (ss < 10 ? "0" : "") + ss;
      el.classList.toggle("exam-timer-warn", remainingMs < 60000);
    }
  }

  function startExamTimer() {
    clearExamTimer();
    tickExamTimer();
    examTimerInterval = setInterval(tickExamTimer, 1000);
  }

  // Gewichtete Auswahl wie in der Prüfung: ca. je die Hälfte aus Teil 1 (Grundlagen)
  // und Teil 2 (Klinik); innerhalb eines Teils proportional zur Fragenzahl je Modul,
  // jedes Modul mit mindestens einer Frage (sofern vorhanden).
  function blueprintPool(n) {
    const parts = [1, 2];
    const result = [];
    parts.forEach(function (part, pi) {
      const mods = CURRICULUM.filter(function (m) { return m.part === part; });
      const target = pi === 0 ? Math.floor(n / 2) : n - Math.floor(n / 2);
      const byMod = mods.map(function (m) { return shuffle(MCQ.filter(function (q) { return q.module === m.id; })); }).filter(function (a) { return a.length; });
      const total = byMod.reduce(function (s, a) { return s + a.length; }, 0);
      const quota = byMod.map(function (a) { return Math.max(1, Math.round(target * a.length / total)); });
      let sum = quota.reduce(function (s, x) { return s + x; }, 0);
      while (sum > target) { const i = quota.indexOf(Math.max.apply(null, quota)); quota[i]--; sum--; }
      while (sum < target) { const i = quota.indexOf(Math.min.apply(null, quota)); quota[i]++; sum++; }
      byMod.forEach(function (a, i) { Array.prototype.push.apply(result, a.slice(0, quota[i])); });
    });
    return shuffle(result);
  }

  function startTestSession(arg) {
    // Browser-Zurück/Vorwärts (oder ein erneuter hashchange auf dieselbe Route, z.B. durch
    // eine mobile Zurück-Geste) darf eine noch laufende Session nicht zerstören — sonst
    // gehen in der Prüfungssimulation alle bisherigen Antworten UND der Timer verloren.
    // Die Deadline bleibt dabei eine echte Uhrzeit (kein pausierbarer Countdown), läuft also
    // auch während der Abwesenheit real weiter — realistischer als ein angehaltener Timer.
    if (testState && testState.arg === arg && testState.index < testState.questions.length &&
      (testState.mode !== "exam" || testState.deadline > Date.now())) {
      renderTestQuestion();
      if (testState.mode === "exam") startExamTimer();
      return;
    }
    clearExamTimer();
    let moduleId = "mixed";
    let count = "20";
    if (arg && arg !== "mixed") {
      const idx = arg.lastIndexOf("-");
      if (idx > -1 && !isNaN(parseInt(arg.slice(idx + 1), 10))) {
        moduleId = arg.slice(0, idx);
        count = arg.slice(idx + 1);
      } else if (arg.endsWith("-all")) {
        moduleId = arg.slice(0, arg.length - 4);
        count = "all";
      } else {
        moduleId = arg;
      }
    } else if (arg === "mixed") {
      moduleId = "mixed";
    }

    let pool;
    if (moduleId === "due") {
      pool = window.SRS.getDueCards(MCQ, progress, "all");
    } else if (moduleId === "fehler") {
      pool = wrongQuestions();
    } else if (moduleId === "blueprint") {
      pool = blueprintPool(count === "all" ? MCQ.length : parseInt(count, 10));
    } else {
      pool = moduleId === "mixed" ? MCQ.slice() : MCQ.filter(function (q) { return q.module === moduleId; });
    }
    pool = shuffle(pool);
    if (count !== "all") pool = pool.slice(0, parseInt(count, 10));

    if (pool.length === 0) {
      app.innerHTML = nav("test") + '<main class="container narrow"><h1>Keine Fragen verfügbar</h1><a class="btn btn-secondary" href="#/test">Zurück</a></main>';
      return;
    }

    testState = {
      arg: arg,
      questions: pool,
      index: 0,
      answers: new Array(pool.length).fill(null),
      moduleId: moduleId,
      mode: pendingTestMode,
      deadline: pendingTestMode === "exam" ? Date.now() + pool.length * EXAM_SECONDS_PER_QUESTION * 1000 : null
    };
    renderTestQuestion();
    if (testState.mode === "exam") startExamTimer();
  }

  function renderTestQuestion() {
    const q = testState.questions[testState.index];
    const total = testState.questions.length;
    const isPractice = testState.mode === "practice";
    const selected = testState.answers[testState.index];
    const answered = selected !== null;
    const showFeedback = isPractice && answered;

    const optionsHtml = q.options.map(function (opt, i) {
      let cls = "option-row";
      if (showFeedback) {
        if (i === q.correct) cls += " option-correct";
        else if (i === selected) cls += " option-wrong-selected";
        else cls += " option-wrong-disabled";
      }
      return (
        '<label class="' + cls + '">' +
        '<input type="radio" name="option" value="' + i + '"' + (selected === i ? " checked" : "") + (showFeedback ? " disabled" : "") + ">" +
        '<span>' + String.fromCharCode(65 + i) + ") " + escapeHtml(opt) + "</span>" +
        "</label>"
      );
    }).join("");

    const feedbackHtml = !showFeedback ? "" :
      '<div class="' + (selected === q.correct ? "correct-answer" : "wrong-answer") + '">' +
      (selected === q.correct ? "Richtig! " : "Leider falsch. Richtig wäre: " + String.fromCharCode(65 + q.correct) + ") " + escapeHtml(q.options[q.correct])) +
      "</div>" +
      '<p class="explanation">' + richText(q.explanation) + "</p>" + standBadge(q.guideline) + glossaryHtml(q.question + " " + q.options.join(" ") + " " + q.explanation) +
      '<div class="report-row">' + reportButton(q.id, q.question) + "</div>";

    const timerHtml = testState.mode === "exam" ? '<span class="exam-timer" id="exam-timer">⏱ --:--</span>' : "";
    app.innerHTML =
      nav("test") +
      '<main class="container narrow">' +
      '<div class="session-progress">' + (isPractice ? "Übungsmodus" : "Prüfungssimulation") + " · Frage " + (testState.index + 1) + " / " + total + " · " + escapeHtml(moduleById(q.module).title) + timerHtml + "</div>" +
      '<div class="question-box"><p class="question-text lookup-source" data-card-id="' + escapeHtml(q.id) + '" data-card-front="' + escapeHtml(q.question) + '">' + escapeHtml(q.question) + "</p>" +
      '<div class="options">' + optionsHtml + "</div>" +
      feedbackHtml +
      "</div>" +
      '<div class="cta-row">' +
      (testState.index > 0 ? '<button class="btn btn-secondary" id="prev-btn">Zurück</button>' : "") +
      '<button class="btn btn-primary" id="next-btn">' + (testState.index === total - 1 ? "Test abschließen" : "Weiter") + "</button>" +
      "</div>" +
      "</main>";
    wrapAllLookupSources();
    if (testState.mode === "exam") tickExamTimer();

    document.querySelectorAll('input[name="option"]').forEach(function (input) {
      input.addEventListener("change", function () {
        testState.answers[testState.index] = parseInt(input.value, 10);
        if (isPractice) renderTestQuestion();
      });
    });
    if (document.getElementById("prev-btn")) {
      document.getElementById("prev-btn").addEventListener("click", function () {
        testState.index--;
        renderTestQuestion();
      });
    }
    document.getElementById("next-btn").addEventListener("click", function () {
      if (testState.index === total - 1) {
        finishTest();
      } else {
        testState.index++;
        renderTestQuestion();
      }
    });
  }

  function finishTest() {
    clearExamTimer();
    let correct = 0;
    const wrong = [];
    testState.questions.forEach(function (q, i) {
      const isCorrect = testState.answers[i] === q.correct;
      if (isCorrect) correct++;
      else wrong.push({ q: q, given: testState.answers[i] });
      // Testfragen laufen durch dieselbe Spaced-Repetition-Logik wie Karteikarten
      // ("Successive Relearning") — richtig beantwortete Fragen werden seltener
      // fällig, falsch beantwortete kommen bald wieder.
      window.SRS.reviewCard(progress, q.id, isCorrect ? "good" : "again");
    });
    const total = testState.questions.length;
    const pct = Math.round((correct / total) * 100);

    // Fehlertraining: falsch beantwortete Fragen merken, richtig beantwortete entfernen.
    const wrongIds = loadWrong();
    testState.questions.forEach(function (q, i) {
      const pos = wrongIds.indexOf(q.id);
      if (testState.answers[i] === q.correct) { if (pos !== -1) wrongIds.splice(pos, 1); }
      else if (pos === -1) wrongIds.push(q.id);
    });
    saveWrong(wrongIds);

    // Auswertung je Modul (nur sinnvoll, wenn mehrere Module beteiligt sind).
    const perMod = {};
    testState.questions.forEach(function (q, i) {
      const e = perMod[q.module] || (perMod[q.module] = { total: 0, correct: 0 });
      e.total++;
      if (testState.answers[i] === q.correct) e.correct++;
    });
    const modIds = Object.keys(perMod);
    const perModHtml = modIds.length < 2 ? "" :
      "<h2>Ergebnis je Modul</h2>" +
      '<div class="table-scroll"><table class="module-table"><thead><tr><th>Modul</th><th>Richtig</th><th>Anteil</th></tr></thead><tbody>' +
      modIds.sort(function (a, b) { return perMod[a].correct / perMod[a].total - perMod[b].correct / perMod[b].total; }).map(function (id) {
        const e = perMod[id], p = Math.round(e.correct / e.total * 100);
        return '<tr><td data-label="Modul">' + escapeHtml(testModuleName(id)) + '</td><td data-label="Richtig">' + e.correct + " / " + e.total + '</td><td data-label="Anteil"><div class="bar"><div class="bar-fill" style="width:' + p + '%"></div></div><span class="bar-label">' + p + "%</span></td></tr>";
      }).join("") + "</tbody></table></div>" +
      '<p class="muted">Sortiert vom schwächsten zum stärksten Modul. Schwache Module gezielt über „Lernen“ wiederholen.</p>';

    const results = window.SRS.loadResults();
    results.push({
      date: new Date().toISOString(),
      module: testState.moduleId,
      total: total,
      correct: correct
    });
    window.SRS.saveResults(results);
    window.SRS.recordActivityToday();

    const wrongHtml = wrong.map(function (w) {
      const givenText = w.given === null ? "keine Antwort" : String.fromCharCode(65 + w.given) + ") " + escapeHtml(w.q.options[w.given]);
      const correctText = String.fromCharCode(65 + w.q.correct) + ") " + escapeHtml(w.q.options[w.q.correct]);
      return (
        '<div class="review-item lookup-source" data-card-id="' + escapeHtml(w.q.id) + '" data-card-front="' + escapeHtml(w.q.question) + '">' +
        '<p class="question-text">' + escapeHtml(w.q.question) + "</p>" +
        '<p class="wrong-answer">Deine Antwort: ' + givenText + "</p>" +
        '<p class="correct-answer">Richtig: ' + correctText + "</p>" +
        '<p class="explanation">' + richText(w.q.explanation) + "</p>" + standBadge(w.q.guideline) + glossaryHtml(w.q.question + " " + w.q.options.join(" ") + " " + w.q.explanation) +
        "</div>" +
        '<div class="report-row">' + reportButton(w.q.id, w.q.question) + "</div>"
      );
    }).join("");

    app.innerHTML =
      nav("test") +
      '<main class="container narrow">' +
      "<h1>Testergebnis</h1>" +
      '<div class="score-circle">' + pct + "%</div>" +
      '<p>' + correct + " von " + total + " Fragen richtig beantwortet.</p>" +
      '<div class="cta-row"><a class="btn btn-primary" href="#/test">Neuer Test</a> <a class="btn btn-secondary" href="#/progress">Fortschritt ansehen</a>' +
      (wrongIds.length ? ' <a class="btn btn-secondary" href="#/test-session/fehler-all">Fehlertraining (' + wrongIds.length + ")</a>" : "") + "</div>" +
      perModHtml +
      (wrong.length > 0 ? "<h2>Falsch beantwortete Fragen</h2>" + wrongHtml : "<p>Alle Fragen richtig! 🎉</p>") +
      "</main>";
    wrapAllLookupSources();
  }

  // ---------- Berechnungstrainer ----------
  // Zufällig generierte Rechenaufgaben (data/rechnen.js) mit Eingabe, Toleranzprüfung
  // und Rechenweg – übt den sicheren Umgang mit Dosierungen und Formeln (Abrufübung).
  let rechnenState = null;
  function renderRechnen(typ) {
    const gens = window.RECHNEN || [];
    if (!gens.length) { app.innerHTML = nav("rechnen") + '<main class="container narrow"><h1>Rechnen</h1><p class="muted">Keine Aufgaben geladen.</p></main>'; return; }
    const pool = typ && typ !== "alle" ? gens.filter(function (g) { return g.id === typ; }) : gens;
    const g = pool.length ? pool[Math.floor(Math.random() * pool.length)] : gens[0];
    const aufgabe = g.gen();
    if (!rechnenState || rechnenState.typ !== (typ || "alle")) rechnenState = { typ: typ || "alle", richtig: 0, gesamt: 0 };
    const optionen = '<option value="alle"' + (!typ || typ === "alle" ? " selected" : "") + ">Alle Aufgabentypen gemischt</option>" +
      gens.map(function (x) { return '<option value="' + x.id + '"' + (x.id === typ ? " selected" : "") + ">" + escapeHtml(x.titel) + "</option>"; }).join("");
    app.innerHTML =
      nav("rechnen") +
      '<main class="container narrow">' +
      "<h1>Berechnungstrainer</h1>" +
      '<p class="muted">Zufällige Werte bei jeder Aufgabe. Rechne im Kopf oder auf Papier, gib das Ergebnis ein und vergleiche mit dem Rechenweg. Übungswerte – in der Klinik gelten Fachinformation und lokale Standards.</p>' +
      '<label for="rechnen-typ">Aufgabentyp</label><select id="rechnen-typ">' + optionen + "</select>" +
      '<div class="question-box">' +
      '<div class="session-progress">' + escapeHtml(g.titel) + (rechnenState.gesamt ? " · bisher " + rechnenState.richtig + " / " + rechnenState.gesamt + " richtig" : "") + "</div>" +
      '<p class="question-text">' + escapeHtml(aufgabe.frage) + "</p>" +
      '<div class="rechnen-eingabe"><input type="text" inputmode="decimal" id="rechnen-input" autocomplete="off" placeholder="Ergebnis"><span class="rechnen-einheit">' + escapeHtml(aufgabe.einheit) + "</span></div>" +
      '<div class="cta-row"><button class="btn btn-primary" id="rechnen-pruefen">Prüfen</button><button class="btn btn-secondary" id="rechnen-hinweis">Tipp</button></div>' +
      '<div id="rechnen-feedback"></div>' +
      "</div>" +
      "</main>";
    const input = document.getElementById("rechnen-input");
    input.focus();
    document.getElementById("rechnen-typ").addEventListener("change", function (e) { location.hash = "#/rechnen/" + e.target.value; });
    document.getElementById("rechnen-hinweis").addEventListener("click", function () {
      document.getElementById("rechnen-feedback").innerHTML = '<p class="muted">💡 ' + escapeHtml(aufgabe.hinweis) + "</p>";
    });
    let geprueft = false;
    function pruefen() {
      if (geprueft) { renderRechnen(typ); return; }
      const wert = parseFloat(String(input.value).replace(/\s/g, "").replace(",", "."));
      if (isNaN(wert)) { input.focus(); return; }
      geprueft = true;
      const ok = Math.abs(wert - aufgabe.antwort) <= Math.max(Math.abs(aufgabe.antwort) * aufgabe.toleranz, 0.05);
      rechnenState.gesamt++;
      if (ok) rechnenState.richtig++;
      const loesungWert = (+aufgabe.antwort.toFixed(aufgabe.antwort < 10 ? 2 : (aufgabe.antwort < 100 ? 1 : 0))).toLocaleString("de-DE");
      document.getElementById("rechnen-feedback").innerHTML =
        '<div class="' + (ok ? "correct-answer" : "wrong-answer") + '">' + (ok ? "Richtig! " : "Nicht ganz. ") + "Lösung: " + loesungWert + " " + escapeHtml(aufgabe.einheit) + "</div>" +
        '<p class="explanation">' + escapeHtml(aufgabe.loesung) + "</p>" +
        '<p class="muted">💡 ' + escapeHtml(aufgabe.hinweis) + "</p>";
      document.getElementById("rechnen-pruefen").textContent = "Nächste Aufgabe";
    }
    document.getElementById("rechnen-pruefen").addEventListener("click", pruefen);
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); pruefen(); } });
  }

  // ---------- Kurven-Quiz (Kapnographie, arterielle Kurve, EKG, Beatmung) ----------
  let kurvenState = null;
  function kurvenKategorien() {
    const k = [];
    (window.KURVEN || []).forEach(function (x) { if (k.indexOf(x.kategorie) === -1) k.push(x.kategorie); });
    return k;
  }
  function renderKurvenStart() {
    const items = window.KURVEN || [];
    const kats = kurvenKategorien();
    app.innerHTML =
      nav("kurven") +
      '<main class="container narrow">' +
      "<h1>Kurven erkennen</h1>" +
      '<p class="muted">Schematische Kurven zum Üben der Mustererkennung – wie in der mündlichen Prüfung, in der oft ein Monitorbild gezeigt wird. ' + items.length + " Aufgaben.</p>" +
      '<div class="cta-row"><a class="btn btn-primary" href="#/kurven-quiz/alle">Alle Kurven üben</a></div>' +
      '<div class="drug-grid">' +
      kats.map(function (k) {
        const n = items.filter(function (x) { return x.kategorie === k; }).length;
        return '<a class="drug-item" href="#/kurven-quiz/' + slugify(k) + '">' + escapeHtml(k) + ' <span class="muted">(' + n + ")</span></a>";
      }).join("") +
      "</div></main>";
  }
  function startKurvenQuiz(slug) {
    const items = window.KURVEN || [];
    const pool = !slug || slug === "alle" ? items : items.filter(function (x) { return slugify(x.kategorie) === slug; });
    if (!pool.length) { renderKurvenStart(); return; }
    kurvenState = {
      fragen: shuffle(pool).map(function (q) {
        const order = shuffle(q.options.map(function (_, i) { return i; }));
        return { q: q, order: order };
      }),
      index: 0, richtig: 0, slug: slug || "alle"
    };
    renderKurvenFrage();
  }
  function renderKurvenFrage() {
    const st = kurvenState;
    if (st.index >= st.fragen.length) {
      const pct = Math.round(st.richtig / st.fragen.length * 100);
      app.innerHTML = nav("kurven") + '<main class="container narrow"><h1>Kurven-Quiz beendet</h1>' +
        '<div class="score-circle">' + pct + "%</div><p>" + st.richtig + " von " + st.fragen.length + " richtig erkannt.</p>" +
        '<div class="cta-row"><a class="btn btn-primary" href="#/kurven-quiz/' + st.slug + '">Nochmal</a><a class="btn btn-secondary" href="#/kurven">Übersicht</a></div></main>';
      return;
    }
    const item = st.fragen[st.index], q = item.q;
    let svg = "";
    try { svg = q.svg(); } catch (e) { svg = '<p class="muted">Kurve konnte nicht gezeichnet werden.</p>'; }
    app.innerHTML =
      nav("kurven") +
      '<main class="container narrow">' +
      '<div class="session-progress">' + escapeHtml(q.kategorie) + " · Aufgabe " + (st.index + 1) + " / " + st.fragen.length + "</div>" +
      '<figure class="sw-fig kurve-fig">' + svg + "</figure>" +
      '<div class="question-box"><p class="question-text">' + escapeHtml(q.frage) + "</p>" +
      '<div class="options">' + item.order.map(function (oi, pos) {
        return '<button class="option-row kurve-option" data-oi="' + oi + '">' + String.fromCharCode(65 + pos) + ") " + escapeHtml(q.options[oi]) + "</button>";
      }).join("") + "</div>" +
      '<div id="kurve-feedback"></div></div>' +
      "</main>";
    document.querySelectorAll(".kurve-option").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (item.beantwortet) return;
        item.beantwortet = true;
        const oi = parseInt(btn.getAttribute("data-oi"), 10);
        const ok = oi === q.correct;
        if (ok) st.richtig++;
        document.querySelectorAll(".kurve-option").forEach(function (b) {
          const bi = parseInt(b.getAttribute("data-oi"), 10);
          b.classList.add(bi === q.correct ? "option-correct" : (bi === oi ? "option-wrong-selected" : "option-wrong-disabled"));
        });
        document.getElementById("kurve-feedback").innerHTML =
          '<div class="' + (ok ? "correct-answer" : "wrong-answer") + '">' + (ok ? "Richtig!" : "Leider falsch. Richtig: " + escapeHtml(q.options[q.correct])) + "</div>" +
          '<p class="explanation">' + escapeHtml(q.erklaerung) + "</p>" + glossaryHtml(q.frage + " " + q.erklaerung) +
          '<div class="cta-row"><button class="btn btn-primary" id="kurve-weiter">' + (st.index === st.fragen.length - 1 ? "Auswertung" : "Weiter") + "</button>" + reportButton(q.id, q.frage) + "</div>";
        document.getElementById("kurve-weiter").addEventListener("click", function () { st.index++; renderKurvenFrage(); });
      });
    });
  }

  // ---------- Meldungen (lokal gespeicherte Fehlermeldungen) ----------
  function renderMeldungen() {
    const list = loadReports();
    const text = list.map(function (r, i) {
      return (i + 1) + ". " + (r.typ === "unklar" ? "NICHT VERSTANDEN" : "FEHLER") + " [" + r.id + "] " + new Date(r.datum).toLocaleString("de-DE") + "\n   Bezug: " + r.kontext + "\n   Meldung: " + r.text;
    }).join("\n\n");
    app.innerHTML =
      nav("progress") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/progress">← Fortschritt</a>' +
      "<h1>Meldungen (" + list.length + ")</h1>" +
      (meldungKarten && gemeldeteKarten().length ? '<div class="cta-row"><a class="btn btn-primary btn-sm" href="#/learn-session/all/mehr-meldung">Gemeldete Stellen jetzt üben (' + gemeldeteKarten().length + ")</a></div>" : "") +
      '<p class="muted">„Nicht verstanden“ und „Fehler melden“ landen hier, nur auf diesem Gerät. Die betroffenen Karten schlage ich dir von selbst bald wieder vor (auch unter „Heute → Mehr lernen → Festigen“). Kopiere den Text zusätzlich und schick ihn an Claude – die Stellen werden dann vollständig und verständlich neu geschrieben.</p>' +
      (list.length ?
        '<ul class="gap-list">' + list.map(function (r, i) {
          return '<li class="gap-item"><span><strong>' + (r.typ === "unklar" ? "Nicht verstanden: " : "Fehler: ") + escapeHtml(r.kontext || r.id) + "</strong> – " + escapeHtml(r.text) + '<span class="gap-source"> — ' + escapeHtml(r.kontext) + "</span></span>" +
            '<button class="btn btn-sm btn-secondary" data-del-report="' + i + '">Löschen</button></li>';
        }).join("") + "</ul>" +
        '<div class="cta-row"><button class="btn btn-primary" id="report-copy">Als Text kopieren</button><button class="btn btn-secondary" id="report-export">Als Datei exportieren</button><button class="btn btn-secondary" id="report-clear">Alle löschen</button></div>' +
        '<textarea class="report-textarea" id="report-all" rows="8" readonly>' + escapeHtml(text) + "</textarea>"
        : '<p class="muted">Noch keine Meldungen. In jedem Kapitel und Fall gibt es „? Nicht verstanden“, unter Karten, Testfragen und Kurven „⚑ Fehler melden“.</p>') +
      "</main>";
    document.querySelectorAll("[data-del-report]").forEach(function (b) {
      b.addEventListener("click", function () {
        const l = loadReports();
        l.splice(parseInt(b.getAttribute("data-del-report"), 10), 1);
        saveReports(l);
        renderMeldungen();
      });
    });
    const copy = document.getElementById("report-copy");
    if (copy) copy.addEventListener("click", function () {
      const ta = document.getElementById("report-all");
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      if (navigator.clipboard) navigator.clipboard.writeText(ta.value).then(function () { showToast("Kopiert."); }, function () { if (!ok) showToast("Bitte Text markieren und manuell kopieren."); });
      else showToast(ok ? "Kopiert." : "Bitte Text markieren und manuell kopieren.");
    });
    const clear = document.getElementById("report-clear");
    if (clear) clear.addEventListener("click", function () {
      if (!window.confirm("Alle Meldungen auf diesem Gerät löschen? (Vorher ggf. kopieren oder exportieren.)")) return;
      saveReports([]);
      showToast("Alle Meldungen gelöscht.");
      renderMeldungen();
    });
    const exp = document.getElementById("report-export");
    if (exp) exp.addEventListener("click", function () {
      const blob = new Blob([JSON.stringify(loadReports(), null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "desa-fehlermeldungen-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    });
  }

  // ---------- Progress ----------
  function renderProgress() {
    const results = window.SRS.loadResults().slice().reverse();
    const resultRows = results.slice(0, 30).map(function (r) {
      const pct = Math.round((r.correct / r.total) * 100);
      const modName = testModuleName(r.module);
      const date = new Date(r.date).toLocaleString("de-DE");
      return '<tr><td data-label="Datum">' + date + '</td><td data-label="Modul">' + escapeHtml(modName) + '</td><td data-label="Ergebnis">' + r.correct + "/" + r.total + " (" + pct + "%)</td></tr>";
    }).join("");

    // Box-Verteilung statt einer einzelnen Mastery-Zahl: zeigt auch Fortschritt VOR
    // dem Erreichen der Mastery-Schwelle (Neu -> Lernend -> Jung -> Reif).
    function pct(n, total) { return total ? Math.round((n / total) * 100) : 0; }
    const moduleBars = CURRICULUM.map(function (m) {
      const dist = window.SRS.getBoxDistribution(FLASHCARDS, progress, m.id);
      return (
        '<div class="progress-module">' +
        '<div class="progress-module-title">' + escapeHtml(m.title) + "</div>" +
        '<div class="box-dist-bar">' +
        '<div class="box-seg box-seg--neu" style="width:' + pct(dist.neu, dist.total) + '%"></div>' +
        '<div class="box-seg box-seg--lernend" style="width:' + pct(dist.lernend, dist.total) + '%"></div>' +
        '<div class="box-seg box-seg--jung" style="width:' + pct(dist.jung, dist.total) + '%"></div>' +
        '<div class="box-seg box-seg--reif" style="width:' + pct(dist.reif, dist.total) + '%"></div>' +
        "</div>" +
        '<div class="box-dist-legend muted">Neu ' + dist.neu + " · Lernend " + dist.lernend + " · Jung " + dist.jung + " · Reif " + dist.reif + " (von " + dist.total + ")</div>" +
        "</div>"
      );
    }).join("");

    // 7-Tage-Fälligkeitsvorschau: macht den Spacing-Effekt sichtbar (verteilte statt
    // gebündelte Wiederholungen) und hilft, den täglichen Lernaufwand einzuschätzen.
    const forecast = window.SRS.getDueForecast(FLASHCARDS, progress, 7);
    const maxForecast = Math.max(1, Math.max.apply(null, forecast));
    const forecastHtml = '<div class="forecast-chart">' + forecast.map(function (n, i) {
      const d = new Date();
      d.setDate(d.getDate() + i);
      const label = i === 0 ? "Heute" : d.toLocaleDateString("de-DE", { weekday: "short" });
      const h = Math.round((n / maxForecast) * 100);
      return (
        '<div class="forecast-bar-wrap">' +
        '<div class="forecast-bar" style="height:' + Math.max(h, n > 0 ? 6 : 2) + '%"><span class="forecast-count">' + n + "</span></div>" +
        '<div class="forecast-label muted">' + escapeHtml(label) + "</div>" +
        "</div>"
      );
    }).join("") + "</div>";

    // Kalibrierung: stimmt die eigene Sicherheitseinschätzung mit dem tatsächlichen
    // Ergebnis überein? Karten, bei denen "Weiß ich sicher" gewählt wurde, aber die
    // Bewertung Nochmal/Schwer war, sind Kandidaten für Überschätzung — genau die
    // Fälle, die nach Korrektur am besten hängen bleiben (Hypercorrection-Effekt).
    const cal = window.SRS.loadCalibration();
    const calLabels = { sicher: "Weiß ich sicher", unsicher: "Unsicher", keine: "Keine Ahnung" };
    const calOrder = ["sicher", "unsicher", "keine"];
    const calRows = calOrder.filter(function (k) { return cal[k] && cal[k].total > 0; }).map(function (k) {
      const c = cal[k];
      const p = Math.round((c.correct / c.total) * 100);
      return (
        '<div class="progress-module">' +
        '<div class="progress-module-title">' + calLabels[k] + " – " + p + "% davon tatsächlich richtig erinnert (" + c.correct + "/" + c.total + ")</div>" +
        '<div class="bar"><div class="bar-fill" style="width:' + p + '%"></div></div>' +
        "</div>"
      );
    }).join("");
    const calHtml = calRows === "" ? "" :
      "<h2>Kalibrierung: Selbsteinschätzung vs. Ergebnis</h2>" +
      '<p class="muted">Niedriger Prozentsatz bei „Weiß ich sicher" heißt: hier wird Wissen öfter überschätzt — genau diese Karten lohnt es, genauer anzuschauen.</p>' +
      calRows;

    app.innerHTML =
      nav("progress") +
      '<main class="container">' +
      "<h1>Fortschritt</h1>" +
      "<h2>Lernphase je Modul</h2>" +
      '<div class="box-dist-key muted"><span class="key-dot key-dot--neu"></span>Neu <span class="key-dot key-dot--lernend"></span>Lernend <span class="key-dot key-dot--jung"></span>Jung <span class="key-dot key-dot--reif"></span>Reif (gemeistert)</div>' +
      moduleBars +
      "<h2>Fällige Karten – nächste 7 Tage</h2>" +
      forecastHtml +
      calHtml +
      "<h2>Testverlauf</h2>" +
      (results.length === 0
        ? "<p>Noch keine Tests absolviert.</p>"
        : '<div class="table-scroll"><table class="module-table"><thead><tr><th>Datum</th><th>Modul</th><th>Ergebnis</th></tr></thead><tbody>' + resultRows + "</tbody></table></div>") +
      "<h2>Fehlermeldungen</h2>" +
      '<p class="muted">' + loadReports().length + ' lokal gespeicherte Meldung(en) zu Karten, Fragen oder Kurven. <a href="#/meldungen">Meldungen ansehen und exportieren</a></p>' +
      "<h2>Daten sichern</h2>" +
      '<p class="muted">Dein gesamter Lernfortschritt liegt ausschließlich lokal in diesem Browser – bei gelöschten Browserdaten oder einem Gerätewechsel geht er sonst verloren. Hier kannst du ihn als Datei sichern und später (auf diesem oder einem anderen Gerät) wieder einspielen.</p>' +
      '<div class="cta-row">' +
      '<button class="btn btn-secondary" id="export-data-btn">Fortschritt exportieren</button>' +
      '<button class="btn btn-secondary" id="import-data-btn">Fortschritt importieren…</button>' +
      '<input type="file" id="import-data-input" accept="application/json" class="hidden">' +
      "</div>" +
      '<p class="muted" id="import-export-status"></p>' +
      "</main>";

    document.getElementById("export-data-btn").addEventListener("click", function () {
      const data = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.indexOf("desa_") === 0) data[key] = localStorage.getItem(key);
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "desa-fortschritt-" + todayDateStamp() + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });

    document.getElementById("import-data-btn").addEventListener("click", function () {
      document.getElementById("import-data-input").click();
    });
    document.getElementById("import-data-input").addEventListener("change", function (e) {
      const file = e.target.files[0];
      if (!file) return;
      const statusEl = document.getElementById("import-export-status");
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const data = JSON.parse(reader.result);
          const keys = Object.keys(data).filter(function (k) { return k.indexOf("desa_") === 0; });
          if (keys.length === 0) throw new Error("Keine gültigen Daten in der Datei gefunden.");
          keys.forEach(function (k) { localStorage.setItem(k, data[k]); });
          statusEl.textContent = keys.length + " Einträge importiert. Seite wird neu geladen…";
          setTimeout(function () { location.reload(); }, 800);
        } catch (err) {
          statusEl.textContent = "Import fehlgeschlagen: Die Datei ist kein gültiges Export-Backup dieser App.";
        }
      };
      reader.readAsText(file);
    });
  }

  function todayDateStamp() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // ---------- Algorithmen ----------
  // Prozedurales Wissen (Reanimation, schwieriger Atemweg, Notfallmanagement) lernt
  // sich schlechter über isolierte Karteikarten als über die tatsächliche Reihenfolge.
  // Zwei Modi: (1) Referenz — die volle Schrittfolge zum Nachlesen; (2) Quiz — an
  // jedem Punkt den richtigen nächsten Schritt aus mehreren Optionen auswählen.
  function algorithmById(id) {
    return ALGORITHMS.find(function (a) { return a.id === id; });
  }

  // Physiologie-Mechanismen (Regelkreise/Kaskaden) sind fachlich etwas anderes als
  // prozedurale Notfall-Algorithmen und bekommen daher eine eigene Rubrik/Nav-Punkt,
  // nutzen aber denselben Nachlese-/Trainer-Mechanismus (identisches Datenschema).
  const PHYSIOLOGY_CATEGORY = "Physiologie-Mechanismen";
  function algoHomeRoute(algo) {
    return algo.category === PHYSIOLOGY_CATEGORY ? "physiologie" : "algorithms";
  }

  function renderAlgoGrid(items, activeRoute, heading, intro) {
    const groups = {};
    items.forEach(function (a) {
      (groups[a.category] = groups[a.category] || []).push(a);
    });
    const groupsHtml = Object.keys(groups).map(function (cat) {
      const cards = groups[cat].map(function (a) {
        return (
          '<div class="algo-card">' +
          '<div class="algo-card-title">' + escapeHtml(a.title) + "</div>" +
          '<div class="algo-card-meta muted">' + a.steps.length + " Schritte · " + escapeHtml(a.source) + "</div>" +
          '<div class="cta-row">' +
          '<a class="btn btn-sm btn-secondary" href="#/algorithm/' + a.id + '">Nachlesen</a>' +
          '<a class="btn btn-sm btn-primary" href="#/algorithm-quiz/' + a.id + '">Trainer starten</a>' +
          "</div></div>"
        );
      }).join("");
      return "<h2>" + escapeHtml(cat) + "</h2>" + '<div class="algo-grid">' + cards + "</div>";
    }).join("");

    app.innerHTML =
      nav(activeRoute) +
      '<main class="container">' +
      "<h1>" + escapeHtml(heading) + "</h1>" +
      '<p class="muted">' + escapeHtml(intro) + "</p>" +
      groupsHtml +
      "</main>";
  }

  function renderAlgorithmList() {
    renderAlgoGrid(
      ALGORITHMS.filter(function (a) { return a.category !== PHYSIOLOGY_CATEGORY; }),
      "algorithms",
      "Notfall-Algorithmen",
      "Reihenfolge und Handlungsschritte üben – prozedurales Wissen statt reiner Fakten."
    );
  }

  function renderPhysiologyList() {
    renderAlgoGrid(
      ALGORITHMS.filter(function (a) { return a.category === PHYSIOLOGY_CATEGORY; }),
      "physiologie",
      "Physiologie-Mechanismen",
      "Regelkreise und Kaskaden (Rezeptoren, Second Messenger, Organfunktionen) als Nachlese-Übersicht und Reihenfolge-Trainer üben."
    );
  }

  // Original, selbst generiertes Inline-SVG-Flussdiagramm aus den vorhandenen
  // Schritt-Kurzlabels (flowLabels in algorithms.js) — keine externen Bilder, daher kein
  // Lizenzrisiko. Ergänzt die Text-Timeline um eine kompakte visuelle Gesamtübersicht
  // (Dual-Coding-Prinzip: Bild + Text verbessert nachweislich das Behalten gegenüber Text
  // allein), ersetzt sie aber nicht — der volle Wortlaut steht weiterhin darunter.
  // revealedCount (optional): im Trainer-Modus genutzt für ein Occlusion-Prinzip — nur
  // bereits aufgedeckte Schritte werden mit ihrem echten Label gezeigt, der aktuelle
  // Schritt erscheint als "?"-Box, alles danach wird noch nicht angezeigt. Erzwingt
  // aktives Erinnern an die räumliche Position im Ablauf statt passives Wiedererkennen.
  function renderAlgoFlowchartSVG(algo, revealedCount) {
    if (!algo.flowLabels || !algo.flowLabels.length) return "";
    const isQuizMode = typeof revealedCount === "number";
    const labels = isQuizMode ?
      algo.flowLabels.slice(0, revealedCount).concat(revealedCount < algo.flowLabels.length ? ["?"] : []) :
      algo.flowLabels;
    const boxWidth = 280;
    const totalWidth = boxWidth + 20;
    const lineHeight = 15;
    const gapY = 20;
    const boxMinHeight = 36;
    const maxCharsPerLine = 30;

    function wrapLabel(text) {
      const words = text.split(" ");
      const lines = [];
      let current = "";
      words.forEach(function (w) {
        const test = current ? current + " " + w : w;
        if (test.length > maxCharsPerLine && current) {
          lines.push(current);
          current = w;
        } else {
          current = test;
        }
      });
      if (current) lines.push(current);
      return lines;
    }

    let y = 10;
    const boxes = labels.map(function (label, i) {
      const isCurrent = isQuizMode && label === "?";
      const lines = isCurrent ? ["?"] : wrapLabel(label);
      const height = Math.max(boxMinHeight, lines.length * lineHeight + 16);
      const isDecision = !isCurrent && (/→/.test(label) || /^Plan /.test(label));
      const box = { y: y, height: height, lines: lines, isDecision: isDecision, isCurrent: isCurrent };
      y += height + gapY;
      return box;
    });
    const totalHeight = y - gapY + 10;
    const midX = totalWidth / 2;

    const boxesSvg = boxes.map(function (b) {
      const cls = "flow-box " + (b.isCurrent ? "flow-box-current" : b.isDecision ? "flow-box-decision" : "flow-box-action");
      const textSvg = b.lines.map(function (line, li) {
        const ty = b.y + b.height / 2 - ((b.lines.length - 1) * lineHeight) / 2 + li * lineHeight + 4;
        return '<text x="' + midX + '" y="' + ty + '" text-anchor="middle" class="flow-text' + (b.isCurrent ? " flow-text-current" : "") + '">' + escapeHtml(line) + "</text>";
      }).join("");
      return '<rect x="10" y="' + b.y + '" width="' + boxWidth + '" height="' + b.height + '" rx="8" class="' + cls + '"></rect>' + textSvg;
    }).join("");

    const arrowsSvg = boxes.slice(0, -1).map(function (b, i) {
      const fromY = b.y + b.height;
      const toY = boxes[i + 1].y;
      return (
        '<line x1="' + midX + '" y1="' + fromY + '" x2="' + midX + '" y2="' + (toY - 7) + '" class="flow-arrow-line"></line>' +
        '<polygon points="' + (midX - 5) + "," + (toY - 7) + " " + (midX + 5) + "," + (toY - 7) + " " + midX + "," + toY + '" class="flow-arrow-head"></polygon>'
      );
    }).join("");

    return (
      '<div class="algo-flowchart">' +
      '<svg viewBox="0 0 ' + totalWidth + " " + totalHeight + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Ablaufdiagramm: ' + escapeHtml(algo.title) + '">' +
      arrowsSvg + boxesSvg +
      "</svg></div>"
    );
  }

  function renderAlgorithmReference(id) {
    const algo = algorithmById(id);
    if (!algo) { renderAlgorithmList(); return; }
    const homeRoute = algoHomeRoute(algo);
    const stepsHtml = algo.steps.map(function (s, i) {
      return (
        '<li class="algo-step">' +
        '<span class="algo-step-num">' + (i + 1) + "</span>" +
        '<span class="algo-step-text lookup-source" data-card-id="algo-' + algo.id + '-' + i + '" data-card-front="' + escapeHtml(algo.title) + '">' + escapeHtml(s) + "</span>" +
        "</li>"
      );
    }).join("");
    app.innerHTML =
      nav(homeRoute) +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/' + homeRoute + '">← ' + (homeRoute === "physiologie" ? "Alle Physiologie-Mechanismen" : "Alle Algorithmen") + '</a>' +
      "<h1>" + escapeHtml(algo.title) + "</h1>" +
      '<p class="muted">Quelle: ' + escapeHtml(algo.source) + "</p>" +
      renderAlgoFlowchartSVG(algo) +
      '<ol class="algo-timeline">' + stepsHtml + "</ol>" +
      '<div class="cta-row"><a class="btn btn-primary" href="#/algorithm-quiz/' + algo.id + '">Als Trainer üben</a></div>' +
      "</main>";
  }

  let algoQuizState = null;

  function startAlgorithmQuiz(id) {
    const algo = algorithmById(id);
    if (!algo || algo.steps.length < 2) { renderAlgorithmList(); return; }
    algoQuizState = { algo: algo, index: 1, correct: 0, total: algo.steps.length - 1, revealed: [algo.steps[0]] };
    renderAlgorithmQuizStep();
  }

  function renderAlgorithmQuizStep() {
    const state = algoQuizState;
    const algo = state.algo;
    const homeRoute = algoHomeRoute(algo);
    const revealedHtml = state.revealed.map(function (s, i) {
      return '<li class="algo-step done"><span class="algo-step-num">' + (i + 1) + "</span><span class=\"algo-step-text\">" + escapeHtml(s) + "</span></li>";
    }).join("");

    if (state.index >= algo.steps.length) {
      app.innerHTML =
        nav(homeRoute) +
        '<main class="container narrow">' +
        "<h1>" + escapeHtml(algo.title) + " – fertig</h1>" +
        '<div class="score-circle">' + state.correct + "/" + state.total + "</div>" +
        "<p>Richtige Schritte in korrekter Reihenfolge erkannt.</p>" +
        '<div class="cta-row"><a class="btn btn-primary" href="#/algorithm/' + algo.id + '">Ablauf nachlesen</a> <a class="btn btn-secondary" href="#/' + homeRoute + '">Zurück</a></div>' +
        "</main>";
      return;
    }

    const correctStep = algo.steps[state.index];
    const pool = algo.steps.filter(function (s, i) { return i !== state.index && state.revealed.indexOf(s) === -1; });
    const distractors = shuffle(pool).slice(0, Math.min(2, pool.length));
    const options = shuffle([correctStep].concat(distractors));

    app.innerHTML =
      nav(homeRoute) +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/' + homeRoute + '">← Trainer verlassen</a>' +
      '<div class="session-progress">' + escapeHtml(algo.title) + " · Schritt " + (state.index + 1) + " / " + algo.steps.length + "</div>" +
      (algo.flowLabels ? renderAlgoFlowchartSVG(algo, state.revealed.length) : '<ol class="algo-timeline">' + revealedHtml + "</ol>") +
      '<p class="algo-question">Was ist der nächste Schritt?</p>' +
      '<div class="options" id="algo-options">' +
      options.map(function (opt, i) {
        return '<label class="option-row" data-correct="' + (opt === correctStep ? "1" : "0") + '"><input type="radio" name="algo-option" value="' + i + '"><span>' + escapeHtml(opt) + "</span></label>";
      }).join("") +
      "</div>" +
      '<div class="cta-row"><button class="btn btn-primary" id="algo-check-btn" disabled>Prüfen</button></div>' +
      "</main>";

    let chosenCorrect = null;
    let chosenRow = null;
    document.querySelectorAll('input[name="algo-option"]').forEach(function (input) {
      input.addEventListener("change", function () {
        document.getElementById("algo-check-btn").disabled = false;
        chosenRow = input.closest(".option-row");
        chosenCorrect = chosenRow.getAttribute("data-correct") === "1";
      });
    });
    // { once: true } ist hier entscheidend: der Button wird nach "Prüfen" per
    // btn.onclick auf "Weiter" umfunktioniert (gleiches DOM-Element) — ohne
    // once:true bliebe dieser Listener zusätzlich aktiv und würde beim zweiten
    // Klick ("Weiter") nochmal mitfeuern (State doppelt gepusht, Punktzahl doppelt
    // gezählt, Schritt erscheint 2x in der Timeline).
    document.getElementById("algo-check-btn").addEventListener("click", function () {
      document.querySelectorAll(".option-row").forEach(function (row) {
        if (row.getAttribute("data-correct") === "1") row.classList.add("option-correct");
        else if (row === chosenRow) row.classList.add("option-wrong-selected");
        else row.classList.add("option-wrong-disabled");
        row.querySelector("input").disabled = true;
      });
      if (chosenCorrect) state.correct++;
      state.revealed.push(correctStep);
      const btn = document.getElementById("algo-check-btn");
      btn.textContent = "Weiter";
      btn.disabled = false;
      btn.onclick = function () {
        state.index++;
        renderAlgorithmQuizStep();
      };
    }, { once: true });
  }

  // ---------- Vergleichstabellen ----------
  function renderTableList() {
    const cards = TABLES.map(function (t) {
      return (
        '<div class="algo-card">' +
        '<div class="algo-card-title">' + escapeHtml(t.title) + "</div>" +
        '<div class="algo-card-meta muted">' + t.rows.length + " Zeilen</div>" +
        '<div class="cta-row"><a class="btn btn-sm btn-primary" href="#/table/' + t.id + '">Ansehen</a></div>' +
        "</div>"
      );
    }).join("");
    app.innerHTML =
      nav("tables") +
      '<main class="container">' +
      "<h1>Vergleichstabellen</h1>" +
      '<p class="muted">Verwandte Fakten im Kontrast lernen – gut zum schnellen Wiederholen kurz vor der Prüfung.</p>' +
      '<div class="algo-grid">' + cards + "</div>" +
      "</main>";
  }

  function renderTable(id) {
    const t = TABLES.find(function (x) { return x.id === id; });
    if (!t) { renderTableList(); return; }
    const theadHtml = "<tr>" + t.columns.map(function (c) { return "<th>" + escapeHtml(c) + "</th>"; }).join("") + "</tr>";
    const tbodyHtml = t.rows.map(function (row) {
      return "<tr>" + row.map(function (cell, i) {
        return '<td data-label="' + escapeHtml(t.columns[i] || "") + '">' + escapeHtml(cell) + "</td>";
      }).join("") + "</tr>";
    }).join("");
    app.innerHTML =
      nav("tables") +
      '<main class="container">' +
      '<a class="back-link" href="#/tables">← Alle Tabellen</a>' +
      "<h1>" + escapeHtml(t.title) + "</h1>" +
      '<div class="table-scroll"><table class="module-table ref-table"><thead>' + theadHtml + "</thead><tbody>" + tbodyHtml + "</tbody></table></div>" +
      "</main>";
  }

  // ---------- Medikamente (Nachschlagen) ----------
  // Reine Referenz-/Nachschlagefunktion für die Medikamenten-Steckbriefe, getrennt
  // vom Lernen-Karteikarten-Ablauf (kein Aufdecken/Bewerten) — für den Moment, in
  // dem man einfach schnell einen Wirkstoff nachschlagen will, ohne eine SRS-Session
  // zu starten. Ein manuelles "Gelernt"-Abhaken (getrennt vom SRS-Fortschritt) macht
  // den Überblick sichtbar, welche Wirkstoffe schon sitzen.
  function drugCards() {
    return FLASHCARDS.filter(function (c) { return c.subtopic === "medikamenten-steckbriefe"; });
  }

  function renderDrugList() {
    const cards = drugCards().slice().sort(function (a, b) { return a.front.localeCompare(b.front, "de"); });
    const learned = window.SRS.loadLearnedDrugs();
    const itemsHtml = cards.map(function (c) {
      const name = c.front.replace(/^Steckbrief:\s*/, "");
      const isLearned = learned.indexOf(c.id) !== -1;
      return '<a class="drug-item' + (isLearned ? " drug-item--learned" : "") + '" href="#/drug/' + c.id + '" data-name="' + escapeHtml(name.toLowerCase()) + '">' + (isLearned ? '<span class="learned-check">✓</span> ' : "") + escapeHtml(name) + "</a>";
    }).join("");
    app.innerHTML =
      nav("drugs") +
      '<main class="container">' +
      "<h1>Medikamente nachschlagen</h1>" +
      '<p class="muted">' + cards.length + ' Wirkstoffprofile zum schnellen Nachschlagen — ohne Lernkarten-Ablauf. <strong>' + learned.length + ' von ' + cards.length + '</strong> als gelernt markiert (gelernt = Kurzabfrage am Ende des Steckbriefs fehlerfrei bestanden).</p>' +
      '<input type="text" id="drug-search" placeholder="Wirkstoff suchen…" autocomplete="off">' +
      '<div class="drug-grid" id="drug-grid">' + itemsHtml + "</div>" +
      "</main>";
    document.getElementById("drug-search").addEventListener("input", function (e) {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll(".drug-item").forEach(function (el) {
        el.classList.toggle("hidden", q !== "" && el.getAttribute("data-name").indexOf(q) === -1);
      });
    });
  }

  // ---------- Kurzabfrage vor "Gelernt" (Medikamente) ----------
  // Ein Medikament zählt erst als gelernt, wenn eine Kurzabfrage zu den wichtigsten Punkten
  // (Wirkmechanismus, Indikation, Dosierung, Nebenwirkungen, Antidot bzw. Kontraindikationen)
  // fehlerfrei beantwortet wurde. Falsche Antwortoptionen stammen aus Steckbriefen ANDERER
  // Wirkstoffgruppen (siehe DRUG_GROUPS) – so kann keine Ablenkoption versehentlich ebenfalls
  // zutreffen (z.B. Rocuronium vs. Vecuronium). Wirkstoffnamen werden in allen Optionen
  // ausgeblendet, damit der Name die Antwort nicht verrät.
  const DRUG_GROUPS = {
    gaba_hypnotika: ["propofol", "thiopental", "etomidat"],
    nmda: ["ketamin", "esketamin"],
    benzodiazepine: ["remimazolam", "midazolam", "diazepam", "lorazepam", "flumazenil"],
    alpha2: ["dexmedetomidin", "clonidin"],
    opioide: ["fentanyl", "sufentanil", "remifentanil", "alfentanil", "morphin", "piritramid", "oxycodon", "hydromorphon", "pethidin", "tramadol", "tapentadol", "methadon", "buprenorphin", "naloxon"],
    nichtopioide: ["paracetamol", "metamizol", "ibuprofen", "diclofenac", "ketorolac", "parecoxib", "n-acetylcystein"],
    relaxanzien: ["succinylcholin", "rocuronium", "vecuronium", "atracurium", "cisatracurium", "mivacurium", "pancuronium", "sugammadex", "neostigmin", "pyridostigmin", "physostigmin"],
    anticholinergika: ["glycopyrrolat", "atropin", "scopolamin", "ipratropiumbromid", "dimenhydrinat"],
    lokalanaesthetika: ["lidocain", "bupivacain", "levobupivacain", "ropivacain", "prilocain", "mepivacain", "tetracain"],
    katecholamine: ["noradrenalin", "adrenalin", "phenylephrin", "ephedrin", "metaraminol", "dopamin", "dobutamin", "salbutamol"],
    vasopressin: ["vasopressin", "terlipressin", "desmopressin"],
    inodilatatoren: ["milrinon", "levosimendan", "theophyllin"],
    antiarrhythmika: ["amiodaron", "adenosin", "digoxin"],
    betablocker: ["esmolol", "metoprolol", "labetalol", "glukagon"],
    vasodilatatoren: ["nitroglycerin", "natriumnitroprussid", "urapidil", "hydralazin", "methylenblau", "hydroxocobalamin"],
    calciumkanal: ["verapamil", "nicardipin", "clevidipin", "nimodipin", "magnesiumsulfat", "calciumchlorid"],
    volumen_diuretika: ["furosemid", "mannitol", "hypertone-kochsalzloesung", "albumin"],
    antiemetika: ["ondansetron", "droperidol", "metoclopramid"],
    kortikoide: ["dexamethason", "hydrocortison", "methylprednisolon"],
    antikoagulanzien: ["heparin", "enoxaparin", "fondaparinux", "argatroban", "protamin", "idarucizumab", "andexanet-alfa"],
    haemostase: ["tranexamsaeure", "fibrinogenkonzentrat", "vitamin-k", "ppsb"],
    inhalation: ["sevofluran", "desfluran", "isofluran", "lachgas", "dantrolen"],
    antikonvulsiva: ["levetiracetam", "phenytoin", "valproat"],
    magen: ["pantoprazol"],
    antibiotika: ["cefazolin", "cefuroxim", "metronidazol", "vancomycin", "piperacillin-tazobactam", "meropenem"],
    elektrolyte_stoffwechsel: ["natriumbicarbonat", "kaliumchlorid", "glukose-40", "insulin-normalinsulin"]
  };
  const DRUG_GROUP_OF = {};
  Object.keys(DRUG_GROUPS).forEach(function (g) { DRUG_GROUPS[g].forEach(function (k) { DRUG_GROUP_OF["fc-drug-" + k] = g; }); });

  function drugNames(card) {
    const raw = card.front.replace(/^Steckbrief:\s*/, "");
    const names = [];
    raw.split(/[\/(),]/).forEach(function (part) {
      const t = part.trim();
      if (t.length >= 4) names.push(t);
    });
    return names;
  }
  function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  // Blendet die Namen der übergebenen Steckbriefe aus (nur diese – Antidot-Namen wie
  // Naloxon oder Sugammadex sollen in den Antworten sichtbar bleiben).
  function maskNames(text, cards) {
    let out = text;
    const names = [];
    cards.forEach(function (c) { drugNames(c).forEach(function (n) { names.push(n); }); });
    names.sort(function (a, b) { return b.length - a.length; }).forEach(function (n) {
      out = out.replace(new RegExp("(^|[^A-Za-zÄÖÜäöüß])" + escapeRegExp(n) + "(?=$|[^A-Za-zÄÖÜäöüß])", "gi"), "$1[Wirkstoff]");
      // Wortzusammensetzungen wie "Insulinrezeptor" → "[Wirkstoff]-rezeptor"
      if (n.length >= 5) out = out.replace(new RegExp("(^|[^A-Za-zÄÖÜäöüß])" + escapeRegExp(n) + "(?=[a-zäöüß])", "gi"), "$1[Wirkstoff]-");
    });
    return out;
  }
  function kuerzen(text, max) {
    const t = String(text).trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max);
    return cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).replace(/[,;:(–-]\s*$/, "") + " …";
  }
  function wortMenge(text) {
    const s = {};
    (String(text).toLowerCase().match(/[a-zäöüßα-ωµ0-9]{4,}/g) || []).forEach(function (w) { s[w] = 1; });
    return s;
  }
  function aehnlich(a, b) {
    const A = wortMenge(a), B = wortMenge(b);
    const ka = Object.keys(A), kb = Object.keys(B);
    if (!ka.length || !kb.length) return a.trim().toLowerCase() === b.trim().toLowerCase();
    const inter = ka.filter(function (w) { return B[w]; }).length;
    // ähnlich, wenn sich die Wortmengen stark überschneiden oder eine fast ganz in der anderen steckt
    return inter / (ka.length + kb.length - inter) >= 0.45 || inter / Math.min(ka.length, kb.length) >= 0.8;
  }
  function antidotSpezifisch(text) {
    return !!text && !/^\s*(\(?ist selbst|keine|kein |entfällt)/i.test(text);
  }

  const DRUG_QUIZ_FIELDS = [
    { key: "mechanismus", frage: "Welcher Wirkmechanismus gehört zu {name}?" },
    { key: "indikation", frage: "Wofür wird {name} eingesetzt?" },
    { key: "dosierung", frage: "Welche Dosierung (Erwachsene) gehört zu {name}?" },
    { key: "nebenwirkungen", frage: "Welches Nebenwirkungsprofil gehört zu {name}?" },
    { key: "antidot", frage: "Was ist das Antidot bzw. die Reversierung bei {name}?", nurWenn: antidotSpezifisch, ersatz: "kontraindikationen" },
    { key: "kontraindikationen", frage: "Welche Kontraindikationen bzw. Vorsichtspunkte gehören zu {name}?" }
  ];

  function buildDrugQuiz(card) {
    const name = card.front.replace(/^Steckbrief:\s*/, "");
    const gruppe = DRUG_GROUP_OF[card.id];
    const andere = drugCards().filter(function (c) { return c.id !== card.id && (!gruppe || DRUG_GROUP_OF[c.id] !== gruppe); });
    const felder = [];
    DRUG_QUIZ_FIELDS.slice(0, 5).forEach(function (f) {
      let feld = f;
      if (f.nurWenn && !f.nurWenn(card.profile[f.key])) feld = DRUG_QUIZ_FIELDS.find(function (x) { return x.key === f.ersatz; });
      if (felder.indexOf(feld) === -1 && card.profile[feld.key]) felder.push(feld);
    });
    return felder.map(function (f) {
      const richtig = kuerzen(maskNames(card.profile[f.key], [card]), 210);
      const kandidaten = shuffle(andere).filter(function (c) {
        const t = c.profile[f.key];
        return t && (!f.nurWenn || f.nurWenn(t));
      });
      const ablenker = [];
      kandidaten.forEach(function (c) {
        if (ablenker.length >= 3) return;
        const k = kuerzen(maskNames(c.profile[f.key], [c, card]), 210);
        if (aehnlich(k, richtig)) return;
        if (ablenker.some(function (a) { return aehnlich(a, k); })) return;
        ablenker.push(k);
      });
      const optionen = shuffle([richtig].concat(ablenker));
      return { frage: f.frage.replace("{name}", name), optionen: optionen, richtig: optionen.indexOf(richtig), feld: f.key, antwort: null };
    });
  }

  let drugQuizState = null;
  function startDrugQuiz(id) {
    const card = drugCards().find(function (c) { return c.id === id; });
    if (!card) { renderDrugList(); return; }
    drugQuizState = { id: id, card: card, fragen: buildDrugQuiz(card), ausgewertet: false };
    renderDrugQuiz();
  }
  function renderDrugQuiz() {
    const st = drugQuizState;
    const name = st.card.front.replace(/^Steckbrief:\s*/, "");
    const alleRichtig = st.ausgewertet && st.fragen.every(function (q) { return q.antwort === q.richtig; });
    const fragenHtml = st.fragen.map(function (q, qi) {
      return '<div class="question-box drug-quiz-q">' +
        '<p class="question-text">' + (qi + 1) + ". " + escapeHtml(q.frage) + "</p>" +
        '<div class="options">' + q.optionen.map(function (o, oi) {
          let cls = "option-row";
          if (st.ausgewertet) {
            if (oi === q.richtig) cls += " option-correct";
            else if (oi === q.antwort) cls += " option-wrong-selected";
            else cls += " option-wrong-disabled";
          }
          return '<label class="' + cls + '"><input type="radio" name="dq-' + qi + '" value="' + oi + '"' + (q.antwort === oi ? " checked" : "") + (st.ausgewertet ? " disabled" : "") + "><span>" + String.fromCharCode(65 + oi) + ") " + escapeHtml(o) + "</span></label>";
        }).join("") + "</div></div>";
    }).join("");
    const anzahlRichtig = st.fragen.filter(function (q) { return q.antwort === q.richtig; }).length;
    const ergebnisHtml = !st.ausgewertet ? "" :
      (alleRichtig ?
        '<div class="correct-answer">Alle ' + st.fragen.length + ' Fragen richtig – ' + escapeHtml(name) + " ist jetzt als gelernt markiert. ✓</div>" :
        '<div class="wrong-answer">' + anzahlRichtig + " von " + st.fragen.length + " richtig. Das Medikament zählt erst als gelernt, wenn alle Fragen stimmen. Die Steckbrief-Karte wird dir bald zum Wiederholen vorgeschlagen.</div>");
    app.innerHTML =
      nav("drugs") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/drug/' + st.id + '">← Zurück zum Steckbrief</a>' +
      "<h1>Kurzabfrage: " + escapeHtml(name) + "</h1>" +
      fragenHtml +
      ergebnisHtml +
      '<div class="cta-row">' +
      (!st.ausgewertet ? '<button class="btn btn-primary" id="dq-auswerten">Auswerten</button>' :
        (alleRichtig ? '<a class="btn btn-primary" href="#/drugs">Zur Medikamentenliste</a><a class="btn btn-secondary" href="#/drug/' + st.id + '">Zum Steckbrief</a>' :
          '<a class="btn btn-primary" href="#/drug/' + st.id + '">Steckbrief nochmal ansehen</a><button class="btn btn-secondary" id="dq-nochmal">Neue Abfrage</button>')) +
      "</div>" +
      '<p class="muted" id="dq-hinweis"></p>' +
      "</main>";
    if (!st.ausgewertet) {
      document.querySelectorAll('.drug-quiz-q input[type="radio"]').forEach(function (inp) {
        inp.addEventListener("change", function () {
          const qi = parseInt(inp.name.slice(3), 10);
          st.fragen[qi].antwort = parseInt(inp.value, 10);
        });
      });
      document.getElementById("dq-auswerten").addEventListener("click", function () {
        const offen = st.fragen.filter(function (q) { return q.antwort === null; }).length;
        if (offen) { document.getElementById("dq-hinweis").textContent = "Bitte noch " + offen + (offen === 1 ? " Frage" : " Fragen") + " beantworten."; return; }
        st.ausgewertet = true;
        const ok = st.fragen.every(function (q) { return q.antwort === q.richtig; });
        if (ok) {
          if (window.SRS.loadLearnedDrugs().indexOf(st.id) === -1) window.SRS.toggleLearnedDrug(st.id);
        } else {
          window.SRS.scheduleSoon(progress, st.id);
        }
        window.SRS.recordActivityToday();
        renderDrugQuiz();
        window.scrollTo(0, document.body.scrollHeight);
      });
    } else if (document.getElementById("dq-nochmal")) {
      document.getElementById("dq-nochmal").addEventListener("click", function () { startDrugQuiz(st.id); window.scrollTo(0, 0); });
    }
  }

  function renderDrugDetail(id) {
    const card = drugCards().find(function (c) { return c.id === id; });
    if (!card) { renderDrugList(); return; }
    const isLearned = window.SRS.loadLearnedDrugs().indexOf(id) !== -1;
    app.innerHTML =
      nav("drugs") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/drugs">← Alle Medikamente</a>' +
      "<h1>" + escapeHtml(card.front.replace(/^Steckbrief:\s*/, "")) + "</h1>" +
      '<div class="cta-row">' + (isLearned ?
        '<span class="learned-check">✓</span> <span class="muted">Gelernt (Kurzabfrage bestanden)</span> <button class="btn btn-sm btn-secondary" id="toggle-learned-drug">Markierung entfernen</button>' :
        '<a class="btn btn-secondary" href="#/drug-quiz/' + escapeHtml(id) + '">Als gelernt markieren – Kurzabfrage</a>') + "</div>" +
      '<div class="flashcard flashcard-profile" style="text-align:left">' +
      '<div class="flashcard-back profile-back lookup-source" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + renderProfile(card.profile) + "</div>" +
      "</div>" +
      // Unten nach dem Lesen: Kurzabfrage als Voraussetzung für "gelernt"
      '<div class="question-box drug-quiz-cta">' +
      (isLearned ?
        '<p><strong>✓ Als gelernt markiert.</strong> Du kannst dich jederzeit erneut abfragen.</p><div class="cta-row"><a class="btn btn-secondary" href="#/drug-quiz/' + escapeHtml(id) + '">Nochmal abfragen</a></div>' :
        '<p><strong>Gelernt?</strong> Beantworte 5 kurze Fragen zu Wirkmechanismus, Indikation, Dosierung, Nebenwirkungen und Antidot bzw. Kontraindikationen. Sind alle richtig, zählt das Medikament als gelernt.</p><div class="cta-row"><a class="btn btn-primary" href="#/drug-quiz/' + escapeHtml(id) + '">Kurzabfrage starten</a></div>') +
      "</div>" +
      "</main>";
    wrapAllLookupSources();
    const undo = document.getElementById("toggle-learned-drug");
    if (undo) undo.addEventListener("click", function () {
      window.SRS.toggleLearnedDrug(id);
      renderDrugDetail(id);
    });
  }

  // ---------- Leitlinien (Nachschlagen) ----------
  // Reine Referenz-/Nachschlagefunktion für alle expliziten Leitlinien-Empfehlungskarten
  // (fc-ll-*), gruppiert nach der KONKRETEN Leitlinie (Feld "guideline"), nicht nur nach
  // Modul — damit z.B. alle Empfehlungen der Surviving Sepsis Campaign zusammen
  // durchgegangen werden können, auch wenn eine Leitlinie (wie die PONV-Konsensus-
  // Leitlinie) über mehrere Module verteilt zitiert wird. Drei Ebenen: (1) Liste
  // durchsuchen/nachschlagen, (2) eine Leitlinie komplett "durchgehen" (sequenzielle
  // Wiederholung aller ihrer Karten), (3) sich mit den passenden Testfragen selbst
  // abfragen ("Testen"). Manuelles "Diese Leitlinie kann ich"-Abhaken pro Leitlinie,
  // getrennt vom SRS-Fortschritt.
  function guidelineCards() {
    return FLASHCARDS.filter(function (c) { return c.id.indexOf("fc-ll-") === 0; });
  }

  // Hängt bei einer (sehr unwahrscheinlichen) Slug-Kollision zweier unterschiedlicher
  // Gruppennamen eine laufende Nummer an, damit jede Gruppe trotzdem eine eindeutige,
  // stabile URL behält.
  function assignUniqueSlugs(names) {
    const used = {};
    return names.map(function (name) {
      let slug = slugify(name);
      if (used[slug]) { used[slug]++; slug = slug + "-" + used[slug]; } else { used[slug] = 1; }
      return slug;
    });
  }

  function guidelineGroups() {
    const groups = {};
    guidelineCards().forEach(function (c) { (groups[c.guideline] = groups[c.guideline] || []).push(c); });
    const names = Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, "de"); });
    const slugs = assignUniqueSlugs(names);
    return names.map(function (name, i) { return { name: name, slug: slugs[i], cards: groups[name] }; });
  }

  function mcqForGuideline(name) {
    return MCQ.filter(function (q) { return q.guideline === name; });
  }

  function renderGuidelineList() {
    const groups = guidelineGroups();
    const cards = guidelineCards();
    const learned = window.SRS.loadLearnedGuidelines();
    const groupsHtml = groups.map(function (g) {
      const isLearned = learned.indexOf(g.name) !== -1;
      const quizCount = mcqForGuideline(g.name).length;
      const itemsHtml = g.cards.map(function (c) {
        return '<a class="drug-item guideline-item" href="#/leitlinie/' + c.id + '" data-name="' + escapeHtml((c.front + " " + g.name).toLowerCase()) + '">' + escapeHtml(c.front) + "</a>";
      }).join("");
      return (
        '<div class="guideline-group' + (isLearned ? " guideline-group--learned" : "") + '">' +
        '<h2>' + (isLearned ? '<span class="learned-check">✓</span> ' : "") + escapeHtml(g.name) + '<span class="muted"> · ' + g.cards.length + (g.cards.length === 1 ? " Karte" : " Karten") + "</span></h2>" +
        standBadge(g.name) +
        '<div class="cta-row">' +
        '<a class="btn btn-sm btn-primary" href="#/leitlinien-durchgehen/' + g.slug + '">Durchgehen</a>' +
        (quizCount > 0 ? '<a class="btn btn-sm btn-secondary" href="#/leitlinien-test/' + g.slug + '">Testen (' + quizCount + ")</a>" : "") +
        '<button class="btn btn-sm btn-secondary toggle-learned-guideline" data-guideline="' + escapeHtml(g.name) + '">' + (isLearned ? "✓ Gelernt" : "Als gelernt markieren") + "</button>" +
        "</div>" +
        '<div class="drug-grid guideline-grid">' + itemsHtml + "</div>" +
        "</div>"
      );
    }).join("");
    app.innerHTML =
      nav("leitlinien") +
      '<main class="container">' +
      "<h1>Leitlinien nachschlagen</h1>" +
      '<p class="muted">' + cards.length + ' Empfehlungen aus ' + groups.length + ' Leitlinien (ERC, ESAIC, ESRA, KDIGO, ESPEN, PADIS, SSC u.a.) — <strong>' + learned.length + ' von ' + groups.length + '</strong> Leitlinien als gelernt markiert. Pro Leitlinie: alle Empfehlungen durchgehen oder dich mit passenden Testfragen abfragen.</p>' +
      '<input type="text" id="guideline-search" placeholder="Leitlinie oder Stichwort suchen…" autocomplete="off">' +
      groupsHtml +
      "</main>";
    document.getElementById("guideline-search").addEventListener("input", function (e) {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll(".guideline-group").forEach(function (groupEl) {
        const items = groupEl.querySelectorAll(".guideline-item");
        let anyVisible = false;
        items.forEach(function (el) {
          const match = q === "" || el.getAttribute("data-name").indexOf(q) !== -1;
          el.classList.toggle("hidden", !match);
          if (match) anyVisible = true;
        });
        groupEl.classList.toggle("hidden", !anyVisible);
      });
    });
    document.querySelectorAll(".toggle-learned-guideline").forEach(function (btn) {
      btn.addEventListener("click", function () {
        window.SRS.toggleLearnedGuideline(btn.getAttribute("data-guideline"));
        renderGuidelineList();
      });
    });
  }

  function renderGuidelineDetail(id) {
    const card = guidelineCards().find(function (c) { return c.id === id; });
    if (!card) { renderGuidelineList(); return; }
    app.innerHTML =
      nav("leitlinien") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/leitlinien">← Alle Leitlinien</a>' +
      '<div class="session-progress">' + escapeHtml(card.guideline) + "</div>" +
      "<h1>" + escapeHtml(card.front) + "</h1>" +
      '<div class="flashcard" style="text-align:left">' +
      '<div class="flashcard-back lookup-source" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + richText(card.back) + "</div>" +
      "</div>" +
      standBadge(card.guideline) +
      '<div class="report-row">' + reportButton(card.id, card.front) + "</div>" +
      "</main>";
    wrapAllLookupSources();
  }

  // ---------- Leitlinie durchgehen (sequenzielle Wiederholung aller Empfehlungen) ----------
  let guidelineWalkState = null;

  function startGuidelineWalkthrough(slug) {
    const groups = guidelineGroups();
    const group = groups.find(function (g) { return g.slug === slug; });
    if (!group) { renderGuidelineList(); return; }
    guidelineWalkState = { group: group, index: 0 };
    renderGuidelineWalkStep();
  }

  function renderGuidelineWalkStep() {
    const state = guidelineWalkState;
    const group = state.group;
    if (state.index >= group.cards.length) {
      const isLearned = window.SRS.loadLearnedGuidelines().indexOf(group.name) !== -1;
      app.innerHTML =
        nav("leitlinien") +
        '<main class="container narrow">' +
        "<h1>" + escapeHtml(group.name) + " – fertig 🎉</h1>" +
        "<p>Alle " + group.cards.length + " Empfehlungen dieser Leitlinie durchgegangen.</p>" +
        '<div class="cta-row">' +
        '<button class="btn ' + (isLearned ? "btn-primary" : "btn-secondary") + '" id="finish-mark-learned">' + (isLearned ? "✓ Gelernt" : "Diese Leitlinie kann ich") + "</button>" +
        (mcqForGuideline(group.name).length > 0 ? '<a class="btn btn-secondary" href="#/leitlinien-test/' + group.slug + '">Jetzt testen</a>' : "") +
        '<a class="btn btn-secondary" href="#/leitlinien">Zurück zur Übersicht</a>' +
        "</div></main>";
      document.getElementById("finish-mark-learned").addEventListener("click", function () {
        window.SRS.toggleLearnedGuideline(group.name);
        renderGuidelineWalkStep();
      });
      return;
    }
    const card = group.cards[state.index];
    app.innerHTML =
      nav("leitlinien") +
      '<main class="container narrow">' +
      '<div class="session-progress">' + escapeHtml(group.name) + " · Empfehlung " + (state.index + 1) + " / " + group.cards.length + "</div>" +
      '<div class="flashcard">' +
      '<div class="flashcard-front lookup-source" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + escapeHtml(card.front) + "</div>" +
      '<div class="flashcard-back hidden lookup-source" id="walk-back" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + escapeHtml(card.back) + "</div>" +
      "</div>" +
      '<div class="cta-row" id="walk-reveal-row"><button class="btn btn-primary" id="walk-reveal-btn">Antwort zeigen</button></div>' +
      '<div class="cta-row hidden" id="walk-next-row"><button class="btn btn-primary" id="walk-next-btn">Weiter</button></div>' +
      "</main>";
    wrapAllLookupSources();
    document.getElementById("walk-reveal-btn").addEventListener("click", function () {
      document.getElementById("walk-back").classList.remove("hidden");
      document.getElementById("walk-reveal-row").classList.add("hidden");
      document.getElementById("walk-next-row").classList.remove("hidden");
    });
    document.getElementById("walk-next-btn").addEventListener("click", function () {
      state.index++;
      renderGuidelineWalkStep();
    });
  }

  // ---------- Leitlinie testen (Mini-Abfrage nur mit Fragen dieser Leitlinie) ----------
  let guidelineQuizState = null;

  function startGuidelineQuiz(slug) {
    const groups = guidelineGroups();
    const group = groups.find(function (g) { return g.slug === slug; });
    const pool = group ? mcqForGuideline(group.name) : [];
    if (!group || pool.length === 0) { renderGuidelineList(); return; }
    guidelineQuizState = { group: group, questions: shuffle(pool), index: 0, correct: 0, answered: null };
    renderGuidelineQuizStep();
  }

  function renderGuidelineQuizStep() {
    const state = guidelineQuizState;
    const total = state.questions.length;
    if (state.index >= total) {
      const isLearned = window.SRS.loadLearnedGuidelines().indexOf(state.group.name) !== -1;
      app.innerHTML =
        nav("leitlinien") +
        '<main class="container narrow">' +
        "<h1>" + escapeHtml(state.group.name) + " – Test fertig</h1>" +
        '<div class="score-circle">' + state.correct + "/" + total + "</div>" +
        '<div class="cta-row">' +
        '<button class="btn ' + (isLearned ? "btn-primary" : "btn-secondary") + '" id="quiz-mark-learned">' + (isLearned ? "✓ Gelernt" : "Diese Leitlinie kann ich") + "</button>" +
        '<a class="btn btn-secondary" href="#/leitlinien">Zurück zur Übersicht</a>' +
        "</div></main>";
      document.getElementById("quiz-mark-learned").addEventListener("click", function () {
        window.SRS.toggleLearnedGuideline(state.group.name);
        renderGuidelineQuizStep();
      });
      return;
    }
    const q = state.questions[state.index];
    const answered = state.answered !== null;
    const optionsHtml = q.options.map(function (opt, i) {
      let cls = "option-row";
      if (answered) {
        if (i === q.correct) cls += " option-correct";
        else if (i === state.answered) cls += " option-wrong-selected";
        else cls += " option-wrong-disabled";
      }
      return (
        '<label class="' + cls + '">' +
        '<input type="radio" name="gl-option" value="' + i + '"' + (answered ? " disabled" : "") + ">" +
        '<span>' + String.fromCharCode(65 + i) + ") " + escapeHtml(opt) + "</span>" +
        "</label>"
      );
    }).join("");
    const feedbackHtml = !answered ? "" :
      '<div class="' + (state.answered === q.correct ? "correct-answer" : "wrong-answer") + '">' +
      (state.answered === q.correct ? "Richtig! " : "Leider falsch. Richtig wäre: " + String.fromCharCode(65 + q.correct) + ") " + escapeHtml(q.options[q.correct])) +
      "</div>" +
      '<p class="explanation">' + escapeHtml(q.explanation) + "</p>" + glossaryHtml(q.question + " " + q.options.join(" ") + " " + q.explanation);
    app.innerHTML =
      nav("leitlinien") +
      '<main class="container narrow">' +
      '<div class="session-progress">' + escapeHtml(state.group.name) + " · Frage " + (state.index + 1) + " / " + total + "</div>" +
      '<div class="question-box"><p class="question-text">' + escapeHtml(q.question) + "</p>" +
      '<div class="options">' + optionsHtml + "</div>" +
      feedbackHtml +
      "</div>" +
      '<div class="cta-row"><button class="btn btn-primary" id="gl-next-btn">' + (state.index === total - 1 ? "Fertig" : "Weiter") + "</button></div>" +
      "</main>";
    document.querySelectorAll('input[name="gl-option"]').forEach(function (input) {
      input.addEventListener("change", function () {
        state.answered = parseInt(input.value, 10);
        if (state.answered === q.correct) state.correct++;
        renderGuidelineQuizStep();
      });
    });
    document.getElementById("gl-next-btn").addEventListener("click", function () {
      if (!answered) return;
      state.index++;
      state.answered = null;
      renderGuidelineQuizStep();
    });
  }

  // ---------- Spezialwissen (vertiefte Organkapitel, z.B. Herz, Lunge, Niere, Gehirn, Leber, Blut) ----------
  // Lesemodus mit evidenzbasierten Lernelementen: Leitfrage vor dem Lesen (Advance
  // Organizer), kurze Abschnitte nach Ebenen (Chunking), Schema (Dual Coding),
  // Merke-Box, Warum-Fragen zum Selbsterklären (aufklappbar, erst nach eigener
  // Erklärung), Selbsttest mit Aufdecken (Retrieval Practice). Die Selbsttest-Fragen
  // werden in data/spezial.js zusätzlich als Karteikarten in die Spaced-Repetition
  // übernommen ("Karten lernen").
  const SPEZIAL = window.SPEZIAL || [];

  // **fett** = Fachbegriff/Kernaussage; ==markiert== = wichtiger Zusammenhang bzw.
  // logische Folge (Signaling-Prinzip nach Mayer: hebt die kausale Struktur hervor).
  function spezialInline(text) {
    return escapeHtml(text)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/==(.+?)==/g, '<mark class="sw-key">$1</mark>');
  }

  function spezialBlock(block) {
    if (typeof block === "string") return "<p>" + spezialInline(block) + "</p>";
    if (block.h) return '<h3 class="sw-subhead">' + spezialInline(block.h) + "</h3>";
    if (block.kette) {
      // Ursache-Folge-Kette: jeder Schritt folgt logisch aus dem vorherigen.
      return '<div class="sw-kette">' + (block.titel ? '<div class="sw-kette-title">' + spezialInline(block.titel) + "</div>" : "") +
        block.kette.map(function (k, i) {
          return (i ? '<div class="sw-kette-arrow" aria-hidden="true">↓</div>' : "") + '<div class="sw-kette-step">' + spezialInline(k) + "</div>";
        }).join("") + "</div>";
    }
    if (block.formel) {
      return '<div class="sw-formel"><div class="sw-formel-eq">' + spezialInline(block.formel) + "</div>" +
        (block.erkl ? '<div class="sw-formel-erkl">' + spezialInline(block.erkl) + "</div>" : "") + "</div>";
    }
    if (block.falle) return '<div class="sw-box sw-falle"><div class="sw-box-title">Häufiger Denkfehler</div><p>' + spezialInline(block.falle) + "</p></div>";
    if (block.ul) return '<ul class="sw-list">' + block.ul.map(function (li) { return "<li>" + spezialInline(li) + "</li>"; }).join("") + "</ul>";
    if (block.table) {
      const t = block.table;
      return '<div class="sw-table-wrap"><table class="sw-table"><thead><tr>' +
        t.head.map(function (h) { return "<th>" + spezialInline(h) + "</th>"; }).join("") +
        "</tr></thead><tbody>" +
        t.rows.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + spezialInline(c) + "</td>"; }).join("") + "</tr>"; }).join("") +
        "</tbody></table></div>";
    }
    return "";
  }

  // Abbildung (eigenes SVG-Schema oder lokale Bilddatei mit Quellen-/Lizenzangabe)
  function spezialFigure(f) {
    const q = f.quelle;
    const quelle = q ? '<span class="sw-fig-quelle">Abbildung: ' + escapeHtml(q.text) + (q.lizenz ? " · Lizenz: " + escapeHtml(q.lizenz) : "") +
      (q.url ? ' · <a href="' + escapeHtml(q.url) + '" target="_blank" rel="noopener">Quelle</a>' : "") + "</span>" : "";
    const inner = f.src ? '<img src="' + escapeHtml(f.src) + '" alt="' + escapeHtml(f.alt || f.caption || "") + '" loading="lazy">' : f.svg;
    return '<figure class="sw-fig">' + inner + "<figcaption>" + '<span class="sw-fig-hint" aria-hidden="true">⤢ antippen</span>' +
      spezialInline(f.caption || "") + quelle + "</figcaption></figure>";
  }

  // Kapiteltext mit Abbildungen: eine Abbildung mit "nach" steht am Ende des Abschnitts mit dieser
  // Zwischenüberschrift, Abbildungen ohne "nach" am Ende des Textes.
  function spezialBodyHtml(ch) {
    const figs = (ch.figure ? [ch.figure] : []).concat(ch.figures || []);
    const used = [];
    let section = null, html = "";
    function flush() {
      figs.forEach(function (f, i) {
        if (used.indexOf(i) === -1 && f.nach && f.nach === section) { html += spezialFigure(f); used.push(i); }
      });
    }
    ch.body.forEach(function (b) {
      if (b && typeof b === "object" && b.h) { flush(); section = b.h; }
      html += spezialBlock(b);
    });
    flush();
    figs.forEach(function (f, i) { if (used.indexOf(i) === -1) html += spezialFigure(f); });
    return html;
  }

  // Abbildung zum genauen Ansehen vergrößern (v.a. am Handy): antippen öffnet sie bildschirmfüllend und scrollbar.
  document.addEventListener("click", function (e) {
    if (!e.target.closest) return;
    if (e.target.closest("a")) return;
    const open = document.querySelector(".fig-zoom");
    if (open) {
      if (e.target.closest(".fig-zoom-close") || e.target.closest(".fig-zoom .sw-fig") || e.target === open) { e.preventDefault(); open.remove(); }
      return;
    }
    const fig = e.target.closest(".sw-chapter .sw-fig");
    if (!fig) return;
    const layer = document.createElement("div");
    layer.className = "fig-zoom";
    layer.setAttribute("role", "dialog");
    layer.setAttribute("aria-label", "Abbildung vergrößert");
    layer.innerHTML = '<button class="btn btn-sm btn-secondary fig-zoom-close" type="button">✕ Schließen</button>' + fig.outerHTML;
    document.body.appendChild(layer);
  });
  document.addEventListener("keydown", function (e) {
    const open = document.querySelector(".fig-zoom");
    if (open && e.key === "Escape") open.remove();
  });
  window.addEventListener("hashchange", function () {
    const open = document.querySelector(".fig-zoom");
    if (open) open.remove();
  });

  function spezialCards(organId, chapterId) {
    return FLASHCARDS.filter(function (c) {
      return c.spezialwissen === organId && (!chapterId || c.kapitel === chapterId);
    });
  }

  function spezialCardStats(cards) {
    let seen = 0, due = 0;
    cards.forEach(function (c) {
      const st = progress[c.id];
      if (!st) return;
      seen++;
      if (window.SRS.getDueCards([c], progress).length) due++;
    });
    return { total: cards.length, seen: seen, due: due };
  }

  function renderSpezialOverview() {
    const method = window.SPEZIAL_METHOD || { steps: [], sources: [] };
    const read = window.SRS.loadLearnedSpezial();
    const organsHtml = SPEZIAL.map(function (o) {
      const readCount = o.chapters.filter(function (ch) { return read.indexOf(o.id + "/" + ch.id) !== -1; }).length;
      const stats = spezialCardStats(spezialCards(o.id));
      return (
        '<div class="algo-card sw-organ-card">' +
        '<div class="algo-card-title">' + escapeHtml(o.title) + "</div>" +
        '<div class="algo-card-meta muted">' + escapeHtml(o.subtitle) + "</div>" +
        '<p class="muted sw-organ-stats">' + readCount + " / " + o.chapters.length + " Kapitel gelesen · " + stats.seen + " / " + stats.total + " Karten gelernt" + (stats.due ? " · " + stats.due + " fällig" : "") + "</p>" +
        '<div class="cta-row">' +
        '<a class="btn btn-sm btn-primary" href="#/spezial-organ/' + o.id + '">Lesen</a>' +
        '<a class="btn btn-sm btn-secondary" href="#/learn-session/spezial/' + o.id + '">Karten lernen (' + stats.total + ")</a>" +
        "</div></div>"
      );
    }).join("");
    const gesamtKap = SPEZIAL.reduce(function (n, o) { return n + o.chapters.length; }, 0);
    const offen = naechstesOffenesKapitel(null);
    const weiterBox =
      '<div class="sw-box sw-einfach">' +
      '<div class="sw-box-title">Einfach weiterlernen</div>' +
      '<p>' + read.length + " / " + gesamtKap + " Kapitel verstanden." +
      (offen ? " Du musst nichts suchen – ein Klick bringt dich zum nächsten offenen Kapitel, danach immer gleich zum übernächsten." : " Alle Kapitel sind abgehakt – stark! 🎉") + "</p>" +
      (offen ? '<div class="cta-row"><a class="btn btn-primary" href="' + offen.href + '">Nächstes offenes Kapitel: ' + escapeHtml(offen.titel) + " →</a></div>" : "") +
      "</div>";
    app.innerHTML =
      nav("spezial") +
      '<main class="container narrow">' +
      "<h1>Spezialwissen</h1>" +
      '<p class="muted">' + spezialInline(method.intro || "") + "</p>" +
      weiterBox +
      organsHtml +
      '<details class="sw-method"><summary><strong>So lernst du hier am wirksamsten</strong></summary>' +
      '<ol class="sw-list">' + method.steps.map(function (st) { return "<li>" + spezialInline(st) + "</li>"; }).join("") + "</ol>" +
      '<p class="muted sw-small">Grundlage:</p><ul class="sw-sources">' + method.sources.map(function (src) { return "<li>" + escapeHtml(src) + "</li>"; }).join("") + "</ul>" +
      "</details>" +
      "</main>";
  }

  function renderSpezialOrgan(organId) {
    const o = SPEZIAL.find(function (x) { return x.id === organId; });
    if (!o) { renderSpezialOverview(); return; }
    const read = window.SRS.loadLearnedSpezial();
    const stats = spezialCardStats(spezialCards(o.id));
    app.innerHTML =
      nav("spezial") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/spezial">← Spezialwissen</a>' +
      "<h1>" + escapeHtml(o.title) + "</h1>" +
      '<p class="muted">' + escapeHtml(o.subtitle) + "</p>" +
      '<div class="cta-row">' +
      '<a class="btn btn-primary" href="#/spezial-kapitel/' + o.id + "/" + o.chapters[0].id + '">Von vorn lesen</a>' +
      '<a class="btn btn-secondary" href="#/learn-session/spezial/' + o.id + '">Alle Karten lernen (' + stats.total + ")</a>" +
      "</div>" +
      '<ol class="sw-toc">' +
      o.chapters.map(function (ch) {
        const isRead = read.indexOf(o.id + "/" + ch.id) !== -1;
        return '<li><a class="drug-item guideline-item sw-toc-item" href="#/spezial-kapitel/' + o.id + "/" + ch.id + '">' +
          '<span class="sw-level sw-level-' + escapeHtml(ch.level.toLowerCase()) + '">' + escapeHtml(ch.level) + "</span> " +
          escapeHtml(ch.title) + (isRead ? ' <span class="sw-read">✓</span>' : "") + "</a></li>";
      }).join("") +
      "</ol>" +
      '<details class="sw-method"><summary><strong>Quellen (' + o.sources.length + ")</strong></summary>" +
      '<ul class="sw-sources">' + o.sources.map(function (src) { return "<li>" + escapeHtml(src) + "</li>"; }).join("") + "</ul>" +
      "</details>" +
      "</main>";
  }

  function renderSpezialChapter(organId, chapterId) {
    const o = SPEZIAL.find(function (x) { return x.id === organId; });
    if (!o) { renderSpezialOverview(); return; }
    const idx = o.chapters.findIndex(function (c) { return c.id === chapterId; });
    if (idx === -1) { renderSpezialOrgan(organId); return; }
    const ch = o.chapters[idx];
    const key = o.id + "/" + ch.id;
    const isRead = window.SRS.loadLearnedSpezial().indexOf(key) !== -1;
    const prev = o.chapters[idx - 1];
    const next = o.chapters[idx + 1];
    const offen = naechstesOffenesKapitel(key);
    const chapterCards = spezialCards(o.id, ch.id);

    const warumHtml = (ch.warum || []).map(function (w) {
      return '<details class="sw-warum"><summary>' + spezialInline(w.q) + '<span class="sw-hint"> – erst selbst erklären, dann aufklappen</span></summary><p>' + spezialInline(w.a) + "</p></details>";
    }).join("");

    const testHtml = (ch.selbsttest || []).map(function (t, i) {
      const q = t.q.replace(/^Spezialwissen [^:]+:\s*/, "");
      return '<div class="sw-test-item"><p class="sw-test-q"><strong>' + (i + 1) + ".</strong> " + spezialInline(q) + "</p>" +
        '<button class="btn btn-sm btn-secondary sw-reveal" data-idx="' + i + '">Antwort zeigen</button>' +
        '<p class="sw-test-a hidden" id="sw-a-' + i + '">' + spezialInline(t.a) + "</p></div>";
    }).join("");

    app.innerHTML =
      nav("spezial") +
      '<main class="container narrow sw-chapter">' +
      '<a class="back-link" href="#/spezial-organ/' + o.id + '">← ' + escapeHtml(o.title) + ": alle Kapitel</a>" +
      '<div class="session-progress">' + escapeHtml(o.title) + " · Kapitel " + (idx + 1) + " / " + o.chapters.length +
      ' · <span class="sw-level sw-level-' + escapeHtml(ch.level.toLowerCase()) + '">' + escapeHtml(ch.level) + "</span></div>" +
      "<h1>" + escapeHtml(ch.title) + "</h1>" +
      '<div class="cta-row lern-knoepfe">' + vorleseKnopf("main .vorlese-teil") + unklarKnopf("kapitel:" + key, o.title + " – " + ch.title) + "</div>" +
      '<div class="sw-box sw-leitfrage vorlese-teil"><div class="sw-box-title">Leitfrage – kurz selbst beantworten, dann lesen</div><p>' + spezialInline(ch.leitfrage) + "</p></div>" +
      (ch.einfach ? '<div class="sw-box sw-einfach vorlese-teil"><div class="sw-box-title">In einfachen Worten</div><p>' + spezialInline(ch.einfach) + "</p></div>" : "") +
      '<div class="sw-body vorlese-teil">' + spezialBodyHtml(ch) + "</div>" +
      '<div class="sw-box sw-merke vorlese-teil"><div class="sw-box-title">Merke</div><ul class="sw-list">' + ch.merke.map(function (m) { return "<li>" + spezialInline(m) + "</li>"; }).join("") + "</ul></div>" +
      (warumHtml ? '<h2 class="sw-h2">Warum? – Selbsterklären</h2>' + warumHtml : "") +
      ((ch.klinik || []).length ? '<div class="sw-box sw-klinik"><div class="sw-box-title">Klinik &amp; Anästhesie</div><ul class="sw-list">' + ch.klinik.map(function (k) { return "<li>" + spezialInline(k) + "</li>"; }).join("") + "</ul></div>" : "") +
      (testHtml ? '<h2 class="sw-h2">Selbsttest – erst im Kopf antworten</h2>' + testHtml : "") +
      glossaryHtml(JSON.stringify([ch.leitfrage, ch.einfach || "", ch.body, ch.merke, ch.warum || [], ch.klinik || [], ch.selbsttest || [],
        (ch.figure ? [ch.figure] : []).concat(ch.figures || []).map(function (f) { return (f.caption || "") + " " + String(f.svg || "").replace(/<[^>]+>/g, " "); })]), "sw-glossary") +
      '<div class="sw-box sw-laut vorlese-teil"><div class="sw-box-title">Jetzt laut erklären – Prüfungsübung</div>' +
      '<p>Erkläre dieses Kapitel <strong>~2 Minuten frei und laut</strong>, ohne nachzusehen – von der Leitfrage über die Mechanismen bis zur Klinik, als säßest du im SOE. Laut (oder schriftlich) zu formulieren verankert den Stoff nachweislich stärker als erneutes Lesen (Generation-/Produktionseffekt). Erst danach aufdecken und abgleichen.</p>' +
      '<button class="btn btn-sm btn-secondary" id="sw-laut-reveal">Kernpunkte zum Abgleichen zeigen</button>' +
      '<div class="sw-laut-a hidden" id="sw-laut-a"><ul class="sw-list">' + ch.merke.map(function (m) { return "<li>" + spezialInline(m) + "</li>"; }).join("") + '</ul><p class="muted">Lücken bemerkt? Dann die betreffende Stelle oben noch einmal lesen und gleich erneut laut erklären.</p></div>' +
      '<div class="cta-row"><button type="button" class="btn btn-sm btn-primary pruef-copy" data-thema="' + escapeHtml(o.title + " – " + ch.title) + '">Dieses Kapitel mit Claude prüfen</button></div>' +
      "</div>" +
      '<div class="cta-row sw-actions">' +
      '<button class="btn ' + (isRead ? "btn-primary" : "btn-secondary") + '" id="sw-mark-read">' + (isRead ? "✓ Verstanden" : "Verstanden – abhaken") + "</button>" +
      unklarKnopf("kapitel:" + key, o.title + " – " + ch.title) +
      (chapterCards.length ? '<a class="btn btn-secondary" href="#/learn-session/spezial/' + o.id + ":" + ch.id + '">Kapitelkarten ins Langzeitgedächtnis (' + chapterCards.length + ")</a>" : "") +
      "</div>" +
      '<div class="cta-row sw-nav">' +
      (prev ? '<a class="btn btn-sm btn-secondary" href="#/spezial-kapitel/' + o.id + "/" + prev.id + '">← ' + escapeHtml(prev.title) + "</a>" : "") +
      (next ? '<a class="btn btn-sm btn-primary" href="#/spezial-kapitel/' + o.id + "/" + next.id + '">' + escapeHtml(next.title) + " →</a>"
        : offen ? '<a class="btn btn-sm btn-primary" href="' + offen.href + '">Nächstes offenes Kapitel: ' + escapeHtml(offen.titel) + " →</a>"
        : '<a class="btn btn-sm btn-primary" href="#/spezial-organ/' + o.id + '">Zur Kapitelübersicht</a>') +
      "</div>" +
      "</main>";

    document.querySelectorAll(".sw-reveal").forEach(function (btn) {
      btn.addEventListener("click", function () {
        document.getElementById("sw-a-" + btn.getAttribute("data-idx")).classList.remove("hidden");
        btn.classList.add("hidden");
      });
    });
    const lautBtn = document.getElementById("sw-laut-reveal");
    if (lautBtn) lautBtn.addEventListener("click", function () {
      document.getElementById("sw-laut-a").classList.remove("hidden");
      lautBtn.classList.add("hidden");
    });
    document.getElementById("sw-mark-read").addEventListener("click", function () {
      window.SRS.toggleLearnedSpezial(key);
      const nowRead = window.SRS.loadLearnedSpezial().indexOf(key) !== -1;
      const btn = document.getElementById("sw-mark-read");
      btn.textContent = nowRead ? "✓ Verstanden" : "Verstanden – abhaken";
      btn.className = "btn " + (nowRead ? "btn-primary" : "btn-secondary");
      // Beim Abhaken automatisch zum nächsten noch offenen Kapitel springen (organübergreifend),
      // damit man sich ohne Suchen Kapitel für Kapitel durcharbeiten kann.
      if (nowRead) {
        const weiter = naechstesOffenesKapitel(key);
        if (weiter) { showToast("Weiter: " + weiter.titel); location.hash = weiter.href.replace(/^#/, ""); window.scrollTo(0, 0); }
        else showToast("Geschafft – alle Kapitel sind abgehakt! 🎉");
      }
    });
  }

  // ---------- Paper-Bibliothek (Lesen beim Verlag bzw. in PubMed Central) ----------
  // Bewusst nur Titel und Links (data/paper.js): Die A&I untersagt das Einbetten ihrer
  // PDFs auf fremden Seiten, deshalb öffnet sich jedes Paper in einem neuen Tab.
  const PAPER_KEY = "desa_paper_v1";
  const PAPER_ZEITSCHRIFT = { ai: "A&I", da: "Die Anaesthesiologie" };
  const PAPER_RUBRIK = { cme: "CME", original: "Originalarbeit", uebersicht: "Übersicht", sonder: "Leitlinie / Sonderbeitrag", fall: "Fallbericht / Mitteilung" };
  const paperFilter = { q: "", z: "", j: "", r: "", s: "", abo: true };

  function loadPaperStatus() {
    let st = null;
    try { st = JSON.parse(localStorage.getItem(PAPER_KEY) || "null"); } catch (e) { st = null; }
    st = st || {};
    return { gelesen: Array.isArray(st.gelesen) ? st.gelesen : [], gemerkt: Array.isArray(st.gemerkt) ? st.gemerkt : [] };
  }
  function togglePaperStatus(feld, id) {
    const st = loadPaperStatus();
    const i = st[feld].indexOf(id);
    if (i === -1) st[feld].push(id); else st[feld].splice(i, 1);
    try { localStorage.setItem(PAPER_KEY, JSON.stringify(st)); } catch (e) { showToast("Konnte nicht gespeichert werden."); }
  }

  function renderPaperList() {
    const option = function (wert, text, aktiv) {
      return '<option value="' + wert + '"' + (wert === aktiv ? " selected" : "") + ">" + escapeHtml(text) + "</option>";
    };
    const jahre = PAPER.map(function (p) { return p.d.slice(0, 4); }).filter(function (j, i, a) { return a.indexOf(j) === i; });
    const aboZahl = PAPER.filter(function (p) { return p.f === "abo"; }).length;
    app.innerHTML =
      nav("paper") +
      '<main class="container">' +
      "<h1>Paper</h1>" +
      '<p class="muted">Fachartikel und CME-Beiträge zum Lesen. Jedes Paper öffnet sich in einem neuen Tab.</p>' +
      '<input type="text" id="paper-search" placeholder="Titel, Thema oder Autor suchen…" aria-label="Paper suchen" autocomplete="off" value="' + escapeHtml(paperFilter.q) + '">' +
      '<div class="paper-filter">' +
      '<select data-filter="z" aria-label="Zeitschrift">' + option("", "Alle Zeitschriften", paperFilter.z) + Object.keys(PAPER_ZEITSCHRIFT).map(function (k) { return option(k, PAPER_ZEITSCHRIFT[k], paperFilter.z); }).join("") + "</select>" +
      '<select data-filter="j" aria-label="Jahr">' + option("", "Alle Jahre", paperFilter.j) + jahre.map(function (j) { return option(j, j, paperFilter.j); }).join("") + "</select>" +
      '<select data-filter="r" aria-label="Rubrik (nur A&amp;I)">' + option("", "Alle Rubriken", paperFilter.r) + Object.keys(PAPER_RUBRIK).map(function (k) { return option(k, PAPER_RUBRIK[k] + " (A&I)", paperFilter.r); }).join("") + "</select>" +
      '<select data-filter="s" aria-label="Lesestatus">' + option("", "Alle Paper", paperFilter.s) + option("offen", "Ungelesen", paperFilter.s) + option("gelesen", "Gelesen", paperFilter.s) + option("gemerkt", "Merkliste", paperFilter.s) + "</select>" +
      "</div>" +
      '<label class="paper-abo"><input type="checkbox" id="paper-abo"' + (paperFilter.abo ? " checked" : "") + "> " + aboZahl + " Beiträge mit nötigem Zugang mit anzeigen (Volltext beim Verlag/über die Klinikbibliothek lesen – zum Anmelden)</label>" +
      '<p class="muted" id="paper-zahl" aria-live="polite"></p>' +
      '<div id="paper-liste"></div>' +
      "</main>";
    document.getElementById("paper-search").addEventListener("input", function (e) { paperFilter.q = e.target.value; paperListeZeigen(); });
    document.getElementById("paper-abo").addEventListener("change", function (e) { paperFilter.abo = e.target.checked; paperListeZeigen(); });
    document.querySelectorAll(".paper-filter select").forEach(function (sel) {
      sel.addEventListener("change", function () { paperFilter[sel.getAttribute("data-filter")] = sel.value; paperListeZeigen(); });
    });
    document.getElementById("paper-liste").addEventListener("click", function (e) {
      // Externen Link robust öffnen: In Standalone-/In-App-Browsern wird ein neuer Tab
      // (target=_blank) oft stillschweigend blockiert – dann im selben Tab öffnen, damit
      // beim Tippen zuverlässig etwas passiert.
      const link = e.target.closest("a[data-ext]");
      if (link) {
        e.preventDefault();
        let win = null;
        try { win = window.open(link.href, "_blank", "noopener,noreferrer"); } catch (err) { win = null; }
        if (win) { try { win.opener = null; } catch (e2) {} }
        else { location.href = link.href; }
        return;
      }
      const btn = e.target.closest("button[data-feld]");
      if (!btn) return;
      const feld = btn.getAttribute("data-feld"), id = btn.getAttribute("data-id");
      togglePaperStatus(feld, id);
      paperListeZeigen();
      // Liste wurde neu aufgebaut: Tastaturfokus auf demselben Knopf halten
      const neu = Array.prototype.find.call(document.querySelectorAll("#paper-liste button"), function (b) { return b.getAttribute("data-id") === id && b.getAttribute("data-feld") === feld; });
      if (neu) neu.focus({ preventScroll: true });
    });
    paperListeZeigen();
  }

  function paperListeZeigen() {
    const st = loadPaperStatus(), f = paperFilter;
    const worte = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const treffer = PAPER.filter(function (p) {
      if (p.f === "abo" && !f.abo) return false;
      if ((f.z && p.z !== f.z) || (f.j && p.d.slice(0, 4) !== f.j) || (f.r && p.r !== f.r)) return false;
      const gelesen = st.gelesen.indexOf(p.id) !== -1;
      if ((f.s === "gelesen" && !gelesen) || (f.s === "offen" && gelesen) || (f.s === "gemerkt" && st.gemerkt.indexOf(p.id) === -1)) return false;
      const text = (p.t + " " + (p.a || "") + " " + (PAPER_RUBRIK[p.r] || "")).toLowerCase();
      return worte.every(function (w) { return text.indexOf(w) !== -1; });
    });
    const gelesenZahl = treffer.filter(function (p) { return st.gelesen.indexOf(p.id) !== -1; }).length;
    document.getElementById("paper-zahl").textContent = treffer.length + " Paper, davon " + gelesenZahl + " gelesen";
    document.getElementById("paper-liste").innerHTML = treffer.map(function (p) {
      const gelesen = st.gelesen.indexOf(p.id) !== -1, gemerkt = st.gemerkt.indexOf(p.id) !== -1;
      const meta = [PAPER_ZEITSCHRIFT[p.z] + " " + (p.h || p.d.slice(5) + "/" + p.d.slice(0, 4)), p.r ? PAPER_RUBRIK[p.r] : "", p.a || "", p.f === "abo" ? "Zugang nötig" : ""].filter(Boolean).join(" · ");
      const knopf = function (feld, an, textAn, textAus) {
        return '<button type="button" class="btn btn-sm btn-secondary" data-feld="' + feld + '" data-id="' + escapeHtml(p.id) + '" aria-pressed="' + an + '">' + (an ? textAn : textAus) + "</button>";
      };
      return '<article class="guideline-group paper-eintrag' + (gelesen ? " guideline-group--learned" : "") + '">' +
        "<h2>" + escapeHtml(p.t) + '</h2><p class="muted">' + escapeHtml(meta) + "</p>" +
        '<div class="cta-row"><a class="btn btn-sm btn-primary paper-link" data-ext="1" href="' + escapeHtml(p.u) + '" target="_blank" rel="noopener noreferrer">' + (p.f === "pdf" ? "PDF lesen" : p.f === "oa" ? "Lesen" : "Zum Verlag") + "</a>" +
        knopf("gelesen", gelesen, "✓ Gelesen", "Als gelesen markieren") + knopf("gemerkt", gemerkt, "★ Gemerkt", "☆ Merken") + "</div></article>";
    }).join("") || '<p class="muted">Keine Paper gefunden. Ändere die Suche oder die Filter.</p>';
  }

  // ---------- Fachliteratur (selbst eingebrachte Fachzeitschriften-Artikel) ----------
  // Exakt dasselbe Muster wie bei den Leitlinien-Karten (Gruppierung nach Quelle,
  // Durchgehen-Modus, Testmodus, "Gelernt"-Abhaken) — nur mit eigenem ID-Präfix
  // ("fc-lit-"/"mcq-lit-") und eigenem Gruppierungsfeld ("literatur" statt
  // "guideline"), damit eigene und fremde Inhalte sich nicht vermischen. Aktuell
  // leer: Karten entstehen erst, wenn der Nutzer eigene Fachartikel (PDF/Text)
  // einbringt und daraus Zusammenfassungs- und Testkarten erstellt werden.
  function literatureCards() {
    return FLASHCARDS.filter(function (c) { return c.id.indexOf("fc-lit-") === 0; });
  }

  function literatureGroups() {
    const groups = {};
    literatureCards().forEach(function (c) { (groups[c.literatur] = groups[c.literatur] || []).push(c); });
    const names = Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, "de"); });
    const slugs = assignUniqueSlugs(names);
    return names.map(function (name, i) { return { name: name, slug: slugs[i], cards: groups[name] }; });
  }

  function mcqForLiterature(name) {
    return MCQ.filter(function (q) { return q.literatur === name; });
  }

  function renderLiteratureList() {
    const groups = literatureGroups();
    const cards = literatureCards();
    app.innerHTML = nav("literatur") + '<main class="container">' + "<h1>Fachliteratur</h1>";
    if (cards.length === 0) {
      app.innerHTML +=
        '<p class="muted">Hier entstehen Zusammenfassungs- und Testkarten zu Fachartikeln, die du selbst einbringst — z.B. aktuelle Studien oder Übersichtsarbeiten aus Anästhesiologie-Zeitschriften, die (noch) nicht in offiziellen Leitlinien stecken.</p>' +
        '<div class="algo-card">' +
        '<div class="algo-card-title">So kommen deine Artikel hier rein</div>' +
        '<p>Schick mir den Artikel als PDF oder eingefügten Text (z.B. in einer neuen Nachricht an Claude Code). Ich lese ihn, fasse die Kernaussagen als Karteikarten zusammen und ergänze dazu passende Testfragen — im selben Format wie die Leitlinien-Karten, mit Quellenangabe (Autoren, Zeitschrift, Jahr) statt Leitlinienname. Die Karten laufen danach ganz normal über die Spaced-Repetition im Lernmodus mit und erscheinen hier gruppiert nach Artikel, inklusive Durchgehen- und Testmodus wie bei den Leitlinien.</p>' +
        "</div></main>";
      return;
    }
    const learned = window.SRS.loadLearnedLiterature();
    const groupsHtml = groups.map(function (g) {
      const isLearned = learned.indexOf(g.name) !== -1;
      const quizCount = mcqForLiterature(g.name).length;
      const itemsHtml = g.cards.map(function (c) {
        return '<a class="drug-item guideline-item" href="#/literatur-artikel/' + c.id + '" data-name="' + escapeHtml((c.front + " " + g.name).toLowerCase()) + '">' + escapeHtml(c.front) + "</a>";
      }).join("");
      return (
        '<div class="guideline-group' + (isLearned ? " guideline-group--learned" : "") + '">' +
        '<h2>' + (isLearned ? '<span class="learned-check">✓</span> ' : "") + escapeHtml(g.name) + '<span class="muted"> · ' + g.cards.length + (g.cards.length === 1 ? " Karte" : " Karten") + "</span></h2>" +
        '<div class="cta-row">' +
        '<a class="btn btn-sm btn-primary" href="#/literatur-durchgehen/' + g.slug + '">Durchgehen</a>' +
        (quizCount > 0 ? '<a class="btn btn-sm btn-secondary" href="#/literatur-test/' + g.slug + '">Testen (' + quizCount + ")</a>" : "") +
        '<button class="btn btn-sm btn-secondary toggle-learned-literature" data-literatur="' + escapeHtml(g.name) + '">' + (isLearned ? "✓ Gelernt" : "Als gelernt markieren") + "</button>" +
        "</div>" +
        '<div class="drug-grid guideline-grid">' + itemsHtml + "</div>" +
        "</div>"
      );
    }).join("");
    app.innerHTML =
      nav("literatur") +
      '<main class="container">' +
      "<h1>Fachliteratur</h1>" +
      '<p class="muted">' + cards.length + " Karten aus " + groups.length + (groups.length === 1 ? " selbst eingebrachtem Artikel" : " selbst eingebrachten Artikeln") + " — <strong>" + learned.length + " von " + groups.length + "</strong> als gelernt markiert." +
      "</p>" +
      '<input type="text" id="literature-search" placeholder="Artikel oder Stichwort suchen…" autocomplete="off">' +
      groupsHtml +
      "</main>";
    document.getElementById("literature-search").addEventListener("input", function (e) {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll(".guideline-group").forEach(function (groupEl) {
        const items = groupEl.querySelectorAll(".guideline-item");
        let anyVisible = false;
        items.forEach(function (el) {
          const match = q === "" || el.getAttribute("data-name").indexOf(q) !== -1;
          el.classList.toggle("hidden", !match);
          if (match) anyVisible = true;
        });
        groupEl.classList.toggle("hidden", !anyVisible);
      });
    });
    document.querySelectorAll(".toggle-learned-literature").forEach(function (btn) {
      btn.addEventListener("click", function () {
        window.SRS.toggleLearnedLiterature(btn.getAttribute("data-literatur"));
        renderLiteratureList();
      });
    });
  }

  function renderLiteratureDetail(id) {
    const card = literatureCards().find(function (c) { return c.id === id; });
    if (!card) { renderLiteratureList(); return; }
    app.innerHTML =
      nav("literatur") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/literatur">← Alle Fachartikel</a>' +
      '<div class="session-progress">' + escapeHtml(card.literatur) + "</div>" +
      "<h1>" + escapeHtml(card.front) + "</h1>" +
      '<div class="flashcard" style="text-align:left">' +
      '<div class="flashcard-back lookup-source" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + escapeHtml(card.back) + "</div>" +
      "</div>" +
      "</main>";
    wrapAllLookupSources();
  }

  let literatureWalkState = null;

  function startLiteratureWalkthrough(slug) {
    const groups = literatureGroups();
    const group = groups.find(function (g) { return g.slug === slug; });
    if (!group) { renderLiteratureList(); return; }
    literatureWalkState = { group: group, index: 0 };
    renderLiteratureWalkStep();
  }

  function renderLiteratureWalkStep() {
    const state = literatureWalkState;
    const group = state.group;
    if (state.index >= group.cards.length) {
      const isLearned = window.SRS.loadLearnedLiterature().indexOf(group.name) !== -1;
      app.innerHTML =
        nav("literatur") +
        '<main class="container narrow">' +
        "<h1>" + escapeHtml(group.name) + " – fertig 🎉</h1>" +
        "<p>Alle " + group.cards.length + " Karten zu diesem Artikel durchgegangen.</p>" +
        '<div class="cta-row">' +
        '<button class="btn ' + (isLearned ? "btn-primary" : "btn-secondary") + '" id="lit-finish-mark-learned">' + (isLearned ? "✓ Gelernt" : "Diesen Artikel kann ich") + "</button>" +
        (mcqForLiterature(group.name).length > 0 ? '<a class="btn btn-secondary" href="#/literatur-test/' + group.slug + '">Jetzt testen</a>' : "") +
        '<a class="btn btn-secondary" href="#/literatur">Zurück zur Übersicht</a>' +
        "</div></main>";
      document.getElementById("lit-finish-mark-learned").addEventListener("click", function () {
        window.SRS.toggleLearnedLiterature(group.name);
        renderLiteratureWalkStep();
      });
      return;
    }
    const card = group.cards[state.index];
    app.innerHTML =
      nav("literatur") +
      '<main class="container narrow">' +
      '<div class="session-progress">' + escapeHtml(group.name) + " · Karte " + (state.index + 1) + " / " + group.cards.length + "</div>" +
      '<div class="flashcard">' +
      '<div class="flashcard-front lookup-source" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + escapeHtml(card.front) + "</div>" +
      '<div class="flashcard-back hidden lookup-source" id="lit-walk-back" data-card-id="' + escapeHtml(card.id) + '" data-card-front="' + escapeHtml(card.front) + '">' + escapeHtml(card.back) + "</div>" +
      "</div>" +
      '<div class="cta-row" id="lit-walk-reveal-row"><button class="btn btn-primary" id="lit-walk-reveal-btn">Antwort zeigen</button></div>' +
      '<div class="cta-row hidden" id="lit-walk-next-row"><button class="btn btn-primary" id="lit-walk-next-btn">Weiter</button></div>' +
      "</main>";
    wrapAllLookupSources();
    document.getElementById("lit-walk-reveal-btn").addEventListener("click", function () {
      document.getElementById("lit-walk-back").classList.remove("hidden");
      document.getElementById("lit-walk-reveal-row").classList.add("hidden");
      document.getElementById("lit-walk-next-row").classList.remove("hidden");
    });
    document.getElementById("lit-walk-next-btn").addEventListener("click", function () {
      state.index++;
      renderLiteratureWalkStep();
    });
  }

  let literatureQuizState = null;

  function startLiteratureQuiz(slug) {
    const groups = literatureGroups();
    const group = groups.find(function (g) { return g.slug === slug; });
    const pool = group ? mcqForLiterature(group.name) : [];
    if (!group || pool.length === 0) { renderLiteratureList(); return; }
    literatureQuizState = { group: group, questions: shuffle(pool), index: 0, correct: 0, answered: null };
    renderLiteratureQuizStep();
  }

  function renderLiteratureQuizStep() {
    const state = literatureQuizState;
    const total = state.questions.length;
    if (state.index >= total) {
      const isLearned = window.SRS.loadLearnedLiterature().indexOf(state.group.name) !== -1;
      app.innerHTML =
        nav("literatur") +
        '<main class="container narrow">' +
        "<h1>" + escapeHtml(state.group.name) + " – Test fertig</h1>" +
        '<div class="score-circle">' + state.correct + "/" + total + "</div>" +
        '<div class="cta-row">' +
        '<button class="btn ' + (isLearned ? "btn-primary" : "btn-secondary") + '" id="lit-quiz-mark-learned">' + (isLearned ? "✓ Gelernt" : "Diesen Artikel kann ich") + "</button>" +
        '<a class="btn btn-secondary" href="#/literatur">Zurück zur Übersicht</a>' +
        "</div></main>";
      document.getElementById("lit-quiz-mark-learned").addEventListener("click", function () {
        window.SRS.toggleLearnedLiterature(state.group.name);
        renderLiteratureQuizStep();
      });
      return;
    }
    const q = state.questions[state.index];
    const answered = state.answered !== null;
    const optionsHtml = q.options.map(function (opt, i) {
      let cls = "option-row";
      if (answered) {
        if (i === q.correct) cls += " option-correct";
        else if (i === state.answered) cls += " option-wrong-selected";
        else cls += " option-wrong-disabled";
      }
      return (
        '<label class="' + cls + '">' +
        '<input type="radio" name="lit-option" value="' + i + '"' + (answered ? " disabled" : "") + ">" +
        '<span>' + String.fromCharCode(65 + i) + ") " + escapeHtml(opt) + "</span>" +
        "</label>"
      );
    }).join("");
    const feedbackHtml = !answered ? "" :
      '<div class="' + (state.answered === q.correct ? "correct-answer" : "wrong-answer") + '">' +
      (state.answered === q.correct ? "Richtig! " : "Leider falsch. Richtig wäre: " + String.fromCharCode(65 + q.correct) + ") " + escapeHtml(q.options[q.correct])) +
      "</div>" +
      '<p class="explanation">' + escapeHtml(q.explanation) + "</p>" + glossaryHtml(q.question + " " + q.options.join(" ") + " " + q.explanation);
    app.innerHTML =
      nav("literatur") +
      '<main class="container narrow">' +
      '<div class="session-progress">' + escapeHtml(state.group.name) + " · Frage " + (state.index + 1) + " / " + total + "</div>" +
      '<div class="question-box"><p class="question-text">' + escapeHtml(q.question) + "</p>" +
      '<div class="options">' + optionsHtml + "</div>" +
      feedbackHtml +
      "</div>" +
      '<div class="cta-row"><button class="btn btn-primary" id="lit-next-btn">' + (state.index === total - 1 ? "Fertig" : "Weiter") + "</button></div>" +
      "</main>";
    document.querySelectorAll('input[name="lit-option"]').forEach(function (input) {
      input.addEventListener("change", function () {
        state.answered = parseInt(input.value, 10);
        if (state.answered === q.correct) state.correct++;
        renderLiteratureQuizStep();
      });
    });
    document.getElementById("lit-next-btn").addEventListener("click", function () {
      if (!answered) return;
      state.index++;
      state.answered = null;
      renderLiteratureQuizStep();
    });
  }

  // ---------- Teil-2-Mündlich (SOE-Trainer) ----------
  // Kein Karteikarten-Format: SOE-Szenarien sind lange, zusammenhängende Antworten, die man
  // laut vor sich hin sprechen üben soll ("talk through"), nicht auswendig lernen wie Fakten.
  function renderSOEList() {
    const T = window.SOE_TEIL2;
    const groups = {};
    SOE_SCENARIOS.forEach(function (s) {
      (groups[soeSlot(s.id)] = groups[soeSlot(s.id)] || []).push(s);
    });
    const groupsHtml = [1, 2, 3, 4].filter(function (n) { return groups[n]; }).map(function (n) {
      const pr = T.profile[n - 1];
      const anzahl = T.pflicht.filter(function (q) { return q.soe === n; }).length;
      const cards = groups[n].map(function (s) {
        return (
          '<div class="algo-card">' +
          '<div class="algo-card-title">' + escapeHtml(s.title) + "</div>" +
          '<div class="cta-row"><a class="btn btn-sm btn-primary" href="#/soe-case/' + s.id + '">Szenario üben</a></div>' +
          "</div>"
        );
      }).join("");
      return "<h2>" + escapeHtml(pr.titel) + ' <span class="muted">(' + pr.zeit + ")</span></h2>" +
        '<p class="muted">' + escapeHtml(pr.inhalt) + " Pflicht: " + escapeHtml(pr.pflicht) + ".</p>" +
        '<div class="cta-row"><a class="btn btn-sm btn-secondary" href="#/soe-themen/' + n + '">Pflichtfragen ' + escapeHtml(pr.pflichtKurz) + " (" + anzahl + ")</a></div>" +
        '<div class="algo-grid">' + cards + "</div>";
    }).join("");

    app.innerHTML =
      nav("soe") +
      '<main class="container">' +
      "<h1>Teil 2 – Mündliche Prüfung (SOE)</h1>" +
      '<p>Geordnet wie am Prüfungstag: Jede SOE beginnt mit einem Einstiegsszenario und hat <strong>5 gleich gewichtete Fragen</strong>, darunter ein Pflichtthema (Anatomie, Messtechnik, Zwischenfall, Bildbefund).</p>' +
      '<p class="muted">Lies das Szenario, sprich deine Antwort laut vor dich hin ("talk through") wie beim echten SOE, bevor du die Musterantwort aufdeckst – das trainiert freies mündliches Antworten, nicht nur Faktenwissen. Die Simulation bildet den echten Ablauf nach: 10 min Vorbereitung, 25 min Prüfung mit Prüferwechsel nach 12,5 min und Bewertung mit der offiziellen Skala 0/1/2.</p>' +
      '<div class="sw-box sw-leitfrage"><div class="sw-box-title">Aktiv mit Claude prüfen</div><p>Die wirksamste Vorbereitung ist, laut zu antworten und sofort korrigiert zu werden. Lass dich von Claude zu den <strong>prüfungsrelevantesten Themen</strong> abfragen – Claude stellt SOE-Fragen, hakt nach und bewertet.</p><div class="cta-row"><a class="btn btn-primary" href="#/pruefen">Prüfen mit Claude</a></div></div>' +
      '<div class="cta-row"><a class="btn btn-secondary" href="#/soe-tag">Prüfungstag simulieren (4 SOEs)</a><a class="btn btn-secondary" href="#/faelle">Fälle zur Selbstprüfung</a><a class="btn btn-secondary" href="#/soe-themen/4">Bildbefundung</a><a class="btn btn-secondary" href="#/zeichnen">Zeichentraining</a><a class="btn btn-secondary" href="#/pruefung">So wird bewertet</a></div>' +
      groupsHtml +
      "</main>";
  }

  function renderSOEDetail(id) {
    const s = SOE_SCENARIOS.find(function (x) { return x.id === id; });
    if (!s) { renderSOEList(); return; }
    const followupsHtml = s.followups.map(function (f) {
      return "<li>" + escapeHtml(f) + "</li>";
    }).join("");
    app.innerHTML =
      nav("soe") +
      '<main class="container narrow">' +
      '<a class="back-link" href="#/soe">← Alle Szenarien</a>' +
      '<div class="session-progress">' + escapeHtml(s.category) + "</div>" +
      "<h1>" + escapeHtml(s.title) + "</h1>" +
      '<p class="lookup-source" data-card-id="' + escapeHtml(s.id) + '-scenario" data-card-front="' + escapeHtml(s.title) + '">' + escapeHtml(s.scenario) + "</p>" +
      "<h2>Vertiefende Rückfragen des Prüfers</h2>" +
      "<ul>" + followupsHtml + "</ul>" +
      '<div class="cta-row" id="soe-reveal-row"><a class="btn btn-primary" href="#/soe-sim/' + s.id + '">Als Prüfung üben (10 + 25 min)</a><button class="btn btn-secondary" id="soe-reveal-btn">Musterantwort zeigen</button></div>' +
      '<div class="hidden" id="soe-answer">' +
      "<h2>Musterantwort</h2>" +
      '<p class="lookup-source" data-card-id="' + escapeHtml(s.id) + '-answer" data-card-front="' + escapeHtml(s.title) + '">' + escapeHtml(s.modelAnswer) + "</p>" +
      "<h2>Worauf der Prüfer achtet</h2>" +
      "<p>" + escapeHtml(s.examTips) + "</p>" +
      "</div>" +
      '<div class="cta-row"><a class="btn btn-secondary" href="#/soe">Zurück zur Übersicht</a></div>' +
      "</main>";

    document.getElementById("soe-reveal-btn").addEventListener("click", function () {
      document.getElementById("soe-answer").classList.remove("hidden");
      document.getElementById("soe-reveal-row").classList.add("hidden");
    });
  }

  // ---------- Prüfung verstehen: Formate, Bewertung, Antwortschemata, Lernmethoden ----------
  function renderRechtliches() {
    // Platzhalter in eckigen Klammern müssen vor Veröffentlichung durch die echten Daten ersetzt werden.
    const ph = function (t) { return '<span class="rechts-ph">' + t + "</span>"; };
    app.innerHTML =
      nav("dashboard") +
      '<main class="container narrow sw-chapter">' +
      '<a class="back-link" href="#/dashboard">← Zurück</a>' +
      "<h1>Rechtliches</h1>" +
      '<div class="sw-box sw-einfach"><p><strong>Hinweis zum Ausfüllen:</strong> Die <span class="rechts-ph">[… in eckigen Klammern]</span> markierten Stellen müssen vor einer öffentlichen Veröffentlichung durch die echten Angaben ersetzt werden (Name und ladungsfähige Anschrift können hier nicht automatisch eingetragen werden). Ein Impressum ist rechtlich nur bei „geschäftsmäßigen" Angeboten zwingend – bei einem rein privaten, nicht-kommerziellen Projekt nicht. Da die Seite öffentlich erreichbar ist, ist ein Impressum dennoch empfehlenswert.</p></div>' +

      '<h2 id="impressum">Impressum</h2>' +
      "<p>Angaben gemäß § 5 Digitale-Dienste-Gesetz (DDG) und § 18 Abs. 2 Medienstaatsvertrag (MStV):</p>" +
      "<p><strong>Diensteanbieter / verantwortlich für den Inhalt:</strong><br>" +
      ph("[Vollständiger Vor- und Nachname]") + "<br>" +
      ph("[Straße und Hausnummer]") + "<br>" +
      ph("[PLZ und Ort]") + "<br>" +
      "Deutschland</p>" +
      "<p><strong>Kontakt:</strong><br>E-Mail: " + ph("[deine Kontakt-E-Mail]") + "</p>" +
      '<p class="muted">Rein privates, nicht-kommerzielles Projekt ohne Gewinnerzielungsabsicht; keine Umsatzsteuer-Identifikationsnummer. Eine ladungsfähige Anschrift (kein Postfach) ist für ein Impressum erforderlich.</p>' +

      '<h2 id="haftung">Haftungsausschluss</h2>' +
      "<h3>Medizinischer Hinweis</h3>" +
      "<p>Diese Anwendung dient ausschließlich der <strong>Prüfungsvorbereitung und ärztlichen Fortbildung</strong>. Die Inhalte stellen <strong>keine medizinische Beratung</strong> dar und sind <strong>nicht zur Anwendung bei konkreten Patientinnen und Patienten</strong> bestimmt. Sie ersetzen weder Lehrbücher und Leitlinien noch die eigene fachliche Prüfung und ärztliche Aufsicht. Dosierungen, Grenzwerte und Empfehlungen sind eigenverantwortlich anhand der aktuellen Fachinformationen und Leitlinien zu prüfen. Für Richtigkeit, Vollständigkeit und Aktualität wird keine Gewähr übernommen.</p>" +
      "<h3>Haftung für Inhalte und Links</h3>" +
      "<p>Als Diensteanbieter bin ich für eigene Inhalte nach den allgemeinen Gesetzen verantwortlich (§ 7 Abs. 1 DDG), jedoch nicht verpflichtet, übermittelte oder gespeicherte fremde Informationen zu überwachen (§§ 8–10 DDG). Für die Inhalte externer Links sind deren Betreiber verantwortlich; zum Zeitpunkt der Verlinkung waren keine Rechtsverstöße erkennbar. Bei Bekanntwerden von Rechtsverletzungen werden solche Links entfernt.</p>" +
      "<h3>Urheberrecht</h3>" +
      "<p>Die selbst erstellten Inhalte und Abbildungen unterliegen dem deutschen Urheberrecht. Eingebundene fremde, frei lizenzierte Materialien sind mit Quelle und Lizenz gekennzeichnet.</p>" +

      '<h2 id="datenschutz">Datenschutzerklärung</h2>' +
      "<p><strong>Verantwortlicher</strong> im Sinne der Datenschutz-Grundverordnung (DSGVO) ist die im Impressum genannte Person.</p>" +
      "<h3>Welche Daten die App verarbeitet</h3>" +
      "<p>Diese App erhebt <strong>selbst keine personenbezogenen Daten</strong>. Es gibt <strong>kein Tracking, keine Analyse-Werkzeuge, keine Werbung und keine Cookies</strong>. Alle Lerndaten (Lernfortschritt, Karteikarten-Status, Prüfungsdatum, gemeldete Hinweise) werden <strong>ausschließlich lokal in deinem Browser</strong> gespeichert (localStorage) und nicht an einen Server übertragen. Du kannst sie jederzeit durch Löschen der Websitedaten deines Browsers entfernen.</p>" +
      "<h3>Hosting (GitHub Pages)</h3>" +
      "<p>Die Seite wird über <strong>GitHub Pages</strong> (GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, USA) bereitgestellt. Beim Aufruf verarbeitet der Hoster technisch notwendige <strong>Server-Logdaten</strong> (u.a. IP-Adresse, Datum/Uhrzeit, abgerufene Datei, übertragene Datenmenge) zur Auslieferung und zur Sicherheit der Website. Rechtsgrundlage ist das berechtigte Interesse an einem sicheren, funktionsfähigen Betrieb (Art. 6 Abs. 1 lit. f DSGVO). Auf diese Verarbeitung durch den Hoster besteht kein Einfluss; Einzelheiten in der <a href=\"https://docs.github.com/de/site-policy/privacy-policies/github-general-privacy-statement\" target=\"_blank\" rel=\"noopener\">Datenschutzerklärung von GitHub</a>. Eine Übermittlung in die USA kann stattfinden.</p>" +
      "<h3>Vorlesefunktion</h3>" +
      "<p>Die Vorlesefunktion nutzt die <strong>Sprachausgabe deines Browsers bzw. Geräts</strong> (Web Speech API). Welche Daten dabei anfallen, hängt vom Browser/Betriebssystem ab; die App selbst überträgt dafür keine Daten.</p>" +
      "<h3>Deine Rechte</h3>" +
      "<p>Du hast nach der DSGVO das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch sowie das Recht auf Beschwerde bei einer Datenschutz-Aufsichtsbehörde. Für die lokal in deinem Browser gespeicherten Daten genügt zur Löschung das Leeren der Websitedaten.</p>" +
      '<p class="muted">Stand: ' + new Date().toLocaleDateString("de-DE", { month: "long", year: "numeric" }) + ". Bei Änderungen an der App diese Angaben bitte aktuell halten.</p>" +
      "</main>";
  }

  function renderPruefung() {
    const P = window.PRUEFUNG;
    const abschnitte = P.abschnitte;
    const toc = abschnitte.map(function (s) { return '<li><a href="#/pruefung" data-jump="pr-' + s.id + '">' + escapeHtml(s.titel) + "</a></li>"; }).join("");
    const body = abschnitte.map(function (s) {
      return '<section class="pr-abschnitt" id="pr-' + s.id + '"><h2>' + escapeHtml(s.titel) + "</h2>" + s.bloecke.map(spezialBlock).join("") + "</section>";
    }).join("");
    app.innerHTML =
      nav("pruefung") +
      '<main class="container narrow sw-chapter">' +
      "<h1>Prüfung verstehen</h1>" +
      '<p class="muted">Wie die Prüfungen aufgebaut sind, wie bewertet wird und wie du genau dafür übst – zusammengefasst aus den offiziellen Unterlagen der ESAIC und der Ärztekammern.</p>' +
      '<div class="cta-row">' +
      '<a class="btn btn-primary" href="#/soe-tag">SOE-Prüfungstag simulieren</a>' +
      '<a class="btn btn-secondary" href="#/soe">Szenarien und Pflichtfragen</a>' +
      '<a class="btn btn-secondary" href="#/zeichnen">Zeichentraining</a>' +
      "</div>" +
      '<ul class="pr-toc">' + toc + "</ul>" +
      '<div class="sw-body">' + body + "</div>" +
      glossaryHtml(JSON.stringify(P.abschnitte), "sw-glossary") +
      '<details class="sw-sources"><summary>Quellen</summary><ul class="sw-list">' + P.quellen.map(function (q) { return "<li>" + escapeHtml(q) + "</li>"; }).join("") + "</ul></details>" +
      "</main>";
    app.querySelectorAll("[data-jump]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.preventDefault();
        const t = document.getElementById(el.getAttribute("data-jump"));
        if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  // ---------- Zeichentraining ----------
  const ZEICHNEN_KEY = "desa_zeichnen_v1";
  const ZEICHNEN_TAGE = [1, 3, 7, 14, 30, 60];
  function loadZeichnen() {
    try { return JSON.parse(localStorage.getItem(ZEICHNEN_KEY) || "{}"); } catch (e) { return {}; }
  }
  function saveZeichnen(st) {
    try { localStorage.setItem(ZEICHNEN_KEY, JSON.stringify(st)); } catch (e) { /* Speicher blockiert */ }
  }
  function zeichnenStatus(id, st) {
    const e = st[id];
    if (!e) return { text: "neu", cls: "neu", faellig: true };
    const faellig = Date.now() >= e.next;
    return { text: faellig ? "fällig" : "sicher bis " + new Date(e.next).toLocaleDateString("de-DE"), cls: faellig ? "faellig" : "ok", faellig: faellig };
  }

  // Musterzeichnung finden: Spezialwissen-Abbildung (aria-label), Kurve aus dem Kurven-Quiz oder eigenes SVG
  function zeichnenModell(m) {
    if (m.svg) return m.svg;
    if (m.kurve) {
      const k = (window.KURVEN || []).find(function (x) { return x.id === m.kurve; });
      try { return k ? k.svg() : ""; } catch (e) { return ""; }
    }
    if (m.abb) {
      const needle = 'aria-label="' + m.abb + '"';
      let found = "";
      SPEZIAL.forEach(function (o) {
        o.chapters.forEach(function (ch) {
          (ch.figure ? [ch.figure] : []).concat(ch.figures || []).forEach(function (f) {
            if (!found && f.svg && f.svg.indexOf(needle) !== -1) found = f.svg;
          });
        });
      });
      return found;
    }
    return "";
  }

  function renderZeichnenList() {
    const st = loadZeichnen();
    const liste = window.ZEICHNEN || [];
    const faellig = liste.filter(function (z) { return zeichnenStatus(z.id, st).faellig; });
    const gruppen = {};
    liste.forEach(function (z) { (gruppen[z.bereich] = gruppen[z.bereich] || []).push(z); });
    const html = Object.keys(gruppen).sort().map(function (g) {
      return "<h2>" + escapeHtml(g) + '</h2><div class="algo-grid">' + gruppen[g].map(function (z) {
        const s = zeichnenStatus(z.id, st);
        return '<div class="algo-card"><div class="algo-card-title">' + escapeHtml(z.titel) + "</div>" +
          '<div class="zeichnen-status zeichnen-' + s.cls + '">' + escapeHtml(s.text) + "</div>" +
          '<div class="cta-row"><a class="btn btn-sm btn-primary" href="#/zeichnen-aufgabe/' + z.id + '">Zeichnen</a></div></div>';
      }).join("") + "</div>";
    }).join("");
    app.innerHTML =
      nav("zeichnen") +
      '<main class="container">' +
      "<h1>Zeichentraining für die mündliche Prüfung</h1>" +
      '<p class="muted">Im SOE liegen Papier und Stift bereit, und die Prüfer erwarten Kurven und Schemata – die ESAIC nennt z.B. die Sauerstoffbindungskurve und PK/PD-Graphen. So übst du: Aufgabe lesen → ohne Vorlage zeichnen (auf Papier oder auf der Zeichenfläche) und laut erklären → mit Checkliste und Musterzeichnung vergleichen → ehrlich bewerten. Sicher gekonnte Aufgaben kommen in wachsenden Abständen wieder.</p>' +
      '<div class="cta-row">' + (faellig.length ? '<a class="btn btn-primary" href="#/zeichnen-aufgabe/' + faellig[Math.floor(Math.random() * faellig.length)].id + '">Fällige Aufgabe zeichnen (' + faellig.length + " fällig)</a>" : '<span class="muted">Keine Aufgabe fällig – gut gemacht.</span>') +
      '<a class="btn btn-secondary" href="#/pruefung">Prüfungsformate</a></div>' +
      html + "</main>";
  }

  function zeichenflaeche(container) {
    const canvas = container.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const striche = [];
    let aktiv = null, farbe = "#e8eef4", radierer = false;
    function groesse() {
      const ratio = window.devicePixelRatio || 1;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      zeichne();
    }
    function zeichne() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      striche.forEach(function (s) {
        ctx.globalCompositeOperation = s.radierer ? "destination-out" : "source-over";
        ctx.strokeStyle = s.farbe; ctx.lineWidth = s.radierer ? 18 : 2.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
        ctx.beginPath();
        s.punkte.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        if (s.punkte.length === 1) ctx.lineTo(s.punkte[0][0] + 0.1, s.punkte[0][1]);
        ctx.stroke();
      });
      ctx.globalCompositeOperation = "source-over";
    }
    function pos(e) { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }
    canvas.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      aktiv = { farbe: farbe, radierer: radierer, punkte: [pos(e)] };
      striche.push(aktiv); zeichne();
    });
    canvas.addEventListener("pointermove", function (e) { if (!aktiv) return; e.preventDefault(); aktiv.punkte.push(pos(e)); zeichne(); });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (ev) { canvas.addEventListener(ev, function () { aktiv = null; }); });
    container.querySelectorAll("[data-farbe]").forEach(function (b) {
      b.addEventListener("click", function () {
        farbe = b.getAttribute("data-farbe"); radierer = false;
        container.querySelectorAll(".zf-btn").forEach(function (x) { x.classList.remove("zf-aktiv"); }); b.classList.add("zf-aktiv");
      });
    });
    container.querySelector("[data-zf=radierer]").addEventListener("click", function (e) {
      radierer = true; container.querySelectorAll(".zf-btn").forEach(function (x) { x.classList.remove("zf-aktiv"); }); e.currentTarget.classList.add("zf-aktiv");
    });
    container.querySelector("[data-zf=undo]").addEventListener("click", function () { striche.pop(); zeichne(); });
    container.querySelector("[data-zf=leeren]").addEventListener("click", function () { striche.length = 0; zeichne(); });
    groesse();
    window.addEventListener("resize", function beiGroesse() {
      if (!canvas.isConnected) { window.removeEventListener("resize", beiGroesse); return; }
      groesse();
    });
  }

  function renderZeichnenAufgabe(id) {
    const z = (window.ZEICHNEN || []).find(function (x) { return x.id === id; });
    if (!z) { renderZeichnenList(); return; }
    const modelle = z.modelle.map(function (m) {
      const svg = zeichnenModell(m);
      return svg ? '<figure class="sw-fig">' + svg + (m.text ? "<figcaption>" + escapeHtml(m.text) + "</figcaption>" : "") + "</figure>" : "";
    }).join("");
    const kapitel = z.kapitel ? SPEZIAL.find(function (o) { return o.id === z.kapitel[0]; }) : null;
    app.innerHTML =
      nav("zeichnen") +
      '<main class="container narrow sw-chapter">' +
      '<a class="back-link" href="#/zeichnen">← Alle Zeichenaufgaben</a>' +
      '<div class="session-progress">' + escapeHtml(z.bereich) + "</div>" +
      "<h1>" + escapeHtml(z.titel) + "</h1>" +
      '<div class="sw-box sw-leitfrage"><div class="sw-box-title">Aufgabe des Prüfers</div><p>' + escapeHtml(z.aufgabe) + "</p></div>" +
      '<p class="muted">Zeichne ohne Vorlage – auf Papier oder hier mit Finger, Stift oder Maus – und erkläre dabei laut, was du zeichnest. Achsen und Einheiten zuerst.</p>' +
      '<div class="zeichenflaeche" id="zf">' +
      '<div class="zf-leiste">' +
      '<button type="button" class="btn btn-sm btn-secondary zf-btn zf-aktiv" data-farbe="#e8eef4">Stift</button>' +
      '<button type="button" class="btn btn-sm btn-secondary zf-btn" data-farbe="#4fa3e0">Blau</button>' +
      '<button type="button" class="btn btn-sm btn-secondary zf-btn" data-farbe="#e2726d">Rot</button>' +
      '<button type="button" class="btn btn-sm btn-secondary zf-btn" data-zf="radierer">Radierer</button>' +
      '<button type="button" class="btn btn-sm btn-secondary" data-zf="undo">↶ Zurück</button>' +
      '<button type="button" class="btn btn-sm btn-secondary" data-zf="leeren">Leeren</button>' +
      "</div><canvas aria-label=\"Zeichenfläche\"></canvas></div>" +
      '<div class="cta-row" id="z-check-row"><button class="btn btn-primary" id="z-check">Mit Checkliste vergleichen</button></div>' +
      '<div class="hidden" id="z-checkliste"><h2 class="sw-h2">Was auf die Zeichnung gehört</h2>' +
      '<ul class="z-check">' + z.checkliste.map(function (c, i) { return '<li><label><input type="checkbox" data-zc="' + i + '"> ' + spezialInline(c) + "</label></li>"; }).join("") + "</ul>" +
      '<div class="cta-row" id="z-modell-row"><button class="btn btn-primary" id="z-modell">Musterzeichnung zeigen</button></div></div>' +
      '<div class="hidden" id="z-loesung"><h2 class="sw-h2">Musterzeichnung</h2>' + modelle +
      '<div class="sw-box sw-merke"><div class="sw-box-title">Beim Zeichnen sagen</div><ul class="sw-list">' + z.erklaeren.map(function (e) { return "<li>" + spezialInline(e) + "</li>"; }).join("") + "</ul></div>" +
      (kapitel ? '<p><a href="#/spezial-kapitel/' + z.kapitel[0] + "/" + z.kapitel[1] + '">Zum Kapitel im Spezialwissen →</a></p>' : "") +
      '<h2 class="sw-h2">Wie gut konntest du es?</h2>' +
      '<p class="muted" id="z-check-summary"></p>' +
      '<div class="cta-row">' +
      '<button class="btn btn-secondary" data-bewertung="0">Noch nicht</button>' +
      '<button class="btn btn-secondary" data-bewertung="1">Teilweise</button>' +
      '<button class="btn btn-primary" data-bewertung="2">Sicher – inkl. Erklärung</button>' +
      "</div></div>" +
      glossaryHtml(JSON.stringify([z.aufgabe, z.checkliste, z.erklaeren]), "sw-glossary") +
      "</main>";
    zeichenflaeche(document.getElementById("zf"));
    document.getElementById("z-check").addEventListener("click", function () {
      document.getElementById("z-checkliste").classList.remove("hidden");
      document.getElementById("z-check-row").classList.add("hidden");
    });
    document.getElementById("z-modell").addEventListener("click", function () {
      document.getElementById("z-loesung").classList.remove("hidden");
      document.getElementById("z-modell-row").classList.add("hidden");
      const n = app.querySelectorAll("[data-zc]:checked").length;
      document.getElementById("z-check-summary").textContent = n + " von " + z.checkliste.length + " Punkten der Checkliste hattest du auf deiner Zeichnung.";
    });
    app.querySelectorAll("[data-bewertung]").forEach(function (b) {
      b.addEventListener("click", function () {
        const wert = Number(b.getAttribute("data-bewertung"));
        const st = loadZeichnen();
        const alt = st[z.id] || { stufe: 0 };
        const stufe = wert === 2 ? Math.min(alt.stufe + 1, ZEICHNEN_TAGE.length) : wert === 1 ? Math.max(alt.stufe, 0) : 0;
        const tage = wert === 2 ? ZEICHNEN_TAGE[stufe - 1] : wert === 1 ? 1 : 0;
        st[z.id] = { stufe: stufe, next: Date.now() + tage * 86400000, last: Date.now() };
        saveZeichnen(st);
        showToast(wert === 2 ? "Gespeichert – nächste Wiederholung in " + tage + " Tag" + (tage === 1 ? "" : "en") + "." : wert === 1 ? "Gespeichert – morgen noch einmal." : "Gespeichert – bleibt fällig.");
        location.hash = "#/zeichnen";
      });
    });
  }

  // ---------- SOE-Simulation: 10 min Vorbereitung, 25 min Prüfung, Selbstbewertung 0/1/2 ----------
  let soeSim = null;
  let soeSimTimer = null;
  let soeTag = null;
  const SOE_SIM_KEY = "desa_soe_sim_v1";
  function clearSoeSimTimer() { if (soeSimTimer) { clearInterval(soeSimTimer); soeSimTimer = null; } }
  function mmss(ms) { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); }

  function soeSlot(id) {
    const T = window.SOE_TEIL2;
    if (T && T.slot[id]) return T.slot[id];
    const s = SOE_SCENARIOS.find(function (x) { return x.id === id; });
    return s && s.category === "Basiswissenschaften" ? 1 : 3;
  }
  function soePflichtFuer(id, slot) {
    const pool = ((window.SOE_TEIL2 || {}).pflicht || []).filter(function (q) { return q.soe === slot && (q.nicht || []).indexOf(id) === -1; });
    return pool.length ? shuffle(pool)[0] : null;
  }

  function startSoeTag() {
    const T = window.SOE_TEIL2;
    const ids = [1, 2, 3, 4].map(function (n) {
      return shuffle(SOE_SCENARIOS.filter(function (s) { return soeSlot(s.id) === n; }))[0].id;
    });
    const pflicht = {};
    ids.forEach(function (id, i) { const q = soePflichtFuer(id, i + 1); if (q) pflicht[id] = q.id; });
    soeTag = { ids: ids, pflicht: pflicht, punkte: [], max: [] };
    app.innerHTML =
      nav("soe") +
      '<main class="container narrow">' +
      "<h1>SOE-Prüfungstag simulieren</h1>" +
      '<p>Wie am echten Prüfungstag: <strong>vormittags SOE 1 und 2 (Basiswissenschaften), nachmittags SOE 3 und 4 (Klinik)</strong>, jeweils 10 min Vorbereitung und 25 min Prüfung mit 5 Fragen, davon eine zum Pflichtthema der SOE. Sprich laut – ideal mit einem Lernpartner als Prüfer.</p>' +
      "<ol>" + ids.map(function (id, i) {
        const s = SOE_SCENARIOS.find(function (x) { return x.id === id; });
        return "<li><strong>" + escapeHtml(T.profile[i].titel) + "</strong>: " + escapeHtml(s.title) + ' <span class="muted">+ Pflichtthema ' + escapeHtml(T.profile[i].pflichtKurz) + "</span></li>";
      }).join("") + "</ol>" +
      '<div class="cta-row"><a class="btn btn-primary" href="#/soe-sim/' + ids[0] + '">SOE 1 beginnen</a><button type="button" class="btn btn-secondary" id="soe-tag-neu">Neu auslosen</button><a class="btn btn-secondary" href="#/soe">Abbrechen</a></div>' +
      "</main>";
    document.getElementById("soe-tag-neu").addEventListener("click", startSoeTag);
  }

  function startSoeSim(id) {
    const s = SOE_SCENARIOS.find(function (x) { return x.id === id; });
    if (!s) { renderSOEList(); return; }
    if (soeTag && soeTag.ids.indexOf(id) === -1) soeTag = null;
    const slot = soeSlot(id);
    const pflicht = (soeTag && soeTag.pflicht && soeTag.pflicht[id] ? window.SOE_TEIL2.pflicht.find(function (q) { return q.id === soeTag.pflicht[id]; }) : null) || soePflichtFuer(id, slot);
    const fragen = ["Einstieg: Besprechen Sie das Szenario – Ihr strukturiertes Vorgehen."].concat(s.followups).concat(pflicht ? [pflicht.frage] : []);
    const fallbild = pflicht ? shuffle(fallbilderZu(pflicht.id))[0] || null : null;
    soeSim = { s: s, slot: slot, pflicht: pflicht, fallbild: fallbild, fragen: fragen, phase: "vorbereitung", ende: Date.now() + 10 * 60000, frage: 0, start: 0, wechselGezeigt: false, noten: fragen.map(function () { return null; }) };
    renderSoeSim();
    clearSoeSimTimer();
    soeSimTimer = setInterval(soeSimTick, 1000);
  }

  function soeSimTick() {
    const S = soeSim;
    if (!S) { clearSoeSimTimer(); return; }
    const rest = S.ende - Date.now();
    const el = document.getElementById("soe-timer");
    if (el) el.textContent = "⏱ " + mmss(rest);
    if (S.phase === "pruefung") {
      if (!S.wechselGezeigt && Date.now() - S.start >= 12.5 * 60000) {
        S.wechselGezeigt = true;
        const b = document.getElementById("soe-wechsel");
        if (b) b.classList.remove("hidden");
        showToast("12,5 min – Prüferwechsel: der zweite Prüfer übernimmt.");
      }
      if (el) el.classList.toggle("exam-timer-warn", rest < 120000);
    }
    if (rest <= 0) {
      if (S.phase === "vorbereitung") { soeSimPruefung(); }
      else if (S.phase === "pruefung") { clearSoeSimTimer(); S.phase = "bewertung"; renderSoeSim(); }
    }
  }

  function soeSimPruefung() {
    soeSim.phase = "pruefung"; soeSim.start = Date.now(); soeSim.ende = Date.now() + 25 * 60000; soeSim.frage = 0;
    renderSoeSim();
  }

  function renderSoeSim() {
    const S = soeSim, s = S.s;
    const tagInfo = soeTag ? " · Prüfungstag " + (soeTag.ids.indexOf(s.id) + 1) + " / 4" : "";
    const profil = window.SOE_TEIL2 ? window.SOE_TEIL2.profile[S.slot - 1] : null;
    const istPflicht = function (i) { return S.pflicht && i === S.fragen.length - 1; };
    let inhalt = "";
    if (S.phase === "vorbereitung") {
      inhalt =
        '<div class="sw-box sw-leitfrage"><div class="sw-box-title">Einstiegsszenario (10 min Vorbereitung)</div><p>' + escapeHtml(s.scenario) + "</p></div>" +
        '<p class="muted">Notiere Stichpunkte: Problemliste, Gliederung, Zeichnung, die du zeigen willst. In der Prüfung zählt nur, was du sagst.</p>' +
        '<textarea class="soe-notizen" id="soe-notizen" rows="7" placeholder="Deine Notizen (werden nicht gespeichert)"></textarea>' +
        '<div class="cta-row"><button class="btn btn-primary" id="soe-los">Vorbereitung beenden – Prüfung beginnen</button></div>';
    } else if (S.phase === "pruefung") {
      const proFrage = Math.round(25 / S.fragen.length);
      inhalt =
        '<div class="' + (S.wechselGezeigt ? "" : "hidden ") + 'sw-box sw-falle" id="soe-wechsel"><div class="sw-box-title">Prüferwechsel</div><p>Nach 12,5 min übernimmt der zweite Prüfer – kein schlechtes Zeichen, sondern Ablauf.</p></div>' +
        '<p class="muted">Frage ' + (S.frage + 1) + " von " + S.fragen.length + " · Richtwert ca. " + proFrage + " min pro Frage (alle Fragen zählen gleich viel). Antworte laut und strukturiert.</p>" +
        '<div class="sw-box sw-einfach"><div class="sw-box-title">Prüfer' + (istPflicht(S.frage) && profil ? " – Pflichtthema " + escapeHtml(profil.pflichtKurz) : "") + "</div><p>" + escapeHtml(S.fragen[S.frage]) + "</p></div>" +
        (S.frage === 0 ? '<details><summary>Szenario noch einmal lesen</summary><p>' + escapeHtml(s.scenario) + "</p></details>" : "") +
        (istPflicht(S.frage) && S.fallbild ? '<p class="muted">Der Prüfer legt Ihnen dieses Bild vor: ' + escapeHtml(S.fallbild.aufgabe) + "</p>" + fallbildFigur(S.fallbild) : "") +
        '<div class="cta-row">' + (S.frage < S.fragen.length - 1 ? '<button class="btn btn-primary" id="soe-naechste">Nächste Frage</button>' : '<button class="btn btn-primary" id="soe-fertig">SOE beenden</button>') + "</div>";
    } else if (S.phase === "bewertung") {
      inhalt =
        "<h2>Selbstbewertung wie die Prüfer</h2>" +
        '<p class="muted">Bewerte jede Frage ehrlich mit der offiziellen Skala: <strong>2</strong> = flüssig, angewandt, sicher in Kernthemen, korrigiert eigene Fehler; <strong>1</strong> = nur Faktenwissen, oberflächlich oder unstrukturiert, aber nicht gefährlich; <strong>0</strong> = Frage nicht beantwortet, schwere Lücken, mehrere Antworten zur Auswahl oder gefährliches Vorgehen.</p>' +
        S.fragen.map(function (f, i) {
          return '<div class="soe-note"><p>' + escapeHtml(f) + '</p><div class="cta-row">' + [0, 1, 2].map(function (n) {
            return '<button type="button" class="btn btn-sm ' + (S.noten[i] === n ? "btn-primary" : "btn-secondary") + '" data-note="' + i + ":" + n + '">' + n + "</button>";
          }).join("") + "</div></div>";
        }).join("") +
        '<div class="cta-row"><button class="btn btn-primary" id="soe-auswerten"' + (S.noten.indexOf(null) !== -1 ? " disabled" : "") + ">Auswerten und Musterantwort zeigen</button></div>";
    } else {
      const p = S.noten.reduce(function (a, b) { return a + b; }, 0), m = S.noten.length * 2;
      const naechste = soeTag ? soeTag.ids[soeTag.ids.indexOf(s.id) + 1] : null;
      inhalt =
        '<div class="stat-cards"><div class="stat-card"><div class="stat-value">' + p + " / " + m + '</div><div class="stat-label">Selbstbewertung</div></div></div>' +
        "<h2>Musterantwort</h2><p>" + escapeHtml(s.modelAnswer) + "</p>" +
        "<h2>Worauf der Prüfer achtet</h2><p>" + escapeHtml(s.examTips) + "</p>" +
        (S.pflicht ? soePflichtHtml(S.pflicht, "Pflichtfrage: ") : "") +
        (S.fallbild ? "<h2>Fallbild</h2>" + fallbildFigur(S.fallbild) + fallbildBefund(S.fallbild) : "") +
        '<div class="cta-row">' +
        (soeTag ? (naechste ? '<a class="btn btn-primary" href="#/soe-sim/' + naechste + '">Weiter mit SOE ' + (soeTag.ids.indexOf(naechste) + 1) + "</a>" : '<button class="btn btn-primary" id="soe-tag-ende">Prüfungstag auswerten</button>') : '<a class="btn btn-primary" href="#/soe">Zur Übersicht</a>') +
        "</div>";
    }
    app.innerHTML =
      nav("soe", S.phase !== "fertig") +
      '<main class="container narrow sw-chapter">' +
      '<div class="session-progress">' + escapeHtml(profil ? profil.titel : s.category) + tagInfo + (S.phase === "vorbereitung" || S.phase === "pruefung" ? ' · <span id="soe-timer" class="exam-timer"></span>' : "") + "</div>" +
      "<h1>" + escapeHtml(s.title) + "</h1>" + inhalt + "</main>";
    if (S.phase === "vorbereitung" || S.phase === "pruefung") soeSimTick();
    const by = function (id, fn) { const el = document.getElementById(id); if (el) el.addEventListener("click", fn); };
    by("soe-los", soeSimPruefung);
    by("soe-naechste", function () { S.frage++; renderSoeSim(); });
    by("soe-fertig", function () { clearSoeSimTimer(); S.phase = "bewertung"; renderSoeSim(); });
    app.querySelectorAll("[data-note]").forEach(function (b) {
      b.addEventListener("click", function () { const t = b.getAttribute("data-note").split(":"); S.noten[Number(t[0])] = Number(t[1]); renderSoeSim(); });
    });
    by("soe-auswerten", function () {
      S.phase = "fertig";
      const p = S.noten.reduce(function (a, b) { return a + b; }, 0);
      try {
        const l = JSON.parse(localStorage.getItem(SOE_SIM_KEY) || "[]");
        l.push({ id: s.id, datum: new Date().toISOString(), punkte: p, max: S.noten.length * 2 });
        localStorage.setItem(SOE_SIM_KEY, JSON.stringify(l.slice(-100)));
      } catch (e) { /* Speicher blockiert */ }
      if (soeTag) { soeTag.punkte[soeTag.ids.indexOf(s.id)] = p; soeTag.max[soeTag.ids.indexOf(s.id)] = S.noten.length * 2; }
      renderSoeSim();
    });
    by("soe-tag-ende", renderSoeTagErgebnis);
  }

  // Lizenzierte Fallbilder (data/fallbilder.js): Bild mit Bildnachweis, Befund getrennt aufdeckbar
  function fallbilderZu(pflichtId) {
    return (window.FALLBILDER || []).filter(function (f) { return f.pflicht === pflichtId; });
  }
  function fallbildFigur(f) {
    const q = f.quelle;
    return '<figure class="sw-fig fallbild"><img src="' + escapeHtml(f.src) + '" alt="' + escapeHtml(f.alt) + '" loading="lazy">' +
      '<figcaption><span class="sw-fig-quelle">Bild: ' + escapeHtml(q.autor) + ", „" + escapeHtml(q.titel) + "“, " +
      '<a href="' + escapeHtml(q.url) + '" target="_blank" rel="noopener">Wikimedia Commons</a>, Lizenz ' +
      (q.lizenzUrl ? '<a href="' + escapeHtml(q.lizenzUrl) + '" target="_blank" rel="noopener">' + escapeHtml(q.lizenz) + "</a>" : escapeHtml(q.lizenz)) +
      (q.geaendert ? " · " + escapeHtml(q.geaendert) : "") + "</span></figcaption></figure>";
  }
  function fallbildBefund(f) {
    return '<div class="sw-box sw-einfach"><div class="sw-box-title">Befund</div><ul class="sw-list">' +
      f.befund.map(function (b) { return "<li>" + richText(b) + "</li>"; }).join("") + "</ul></div>" +
      (f.loesung ? '<figure class="sw-fig fallbild"><img src="' + escapeHtml(f.loesung.src) + '" alt="' + escapeHtml(f.loesung.alt) + '" loading="lazy"><figcaption>' +
        escapeHtml(f.loesung.text) + ' <span class="sw-fig-quelle">(markierte Fassung derselben Quelle)</span></figcaption></figure>' : "");
  }

  function soePflichtHtml(q, prefix, ohneTitel) {
    return (ohneTitel ? "" : "<h2>" + escapeHtml((prefix || "") + q.thema) + "</h2>") +
      '<ul class="sw-list">' + q.kern.map(function (k) { return "<li>" + richText(k) + "</li>"; }).join("") + "</ul>" +
      (q.svg ? '<figure class="sw-fig">' + q.svg + "</figure>" : "") +
      (q.link ? '<div class="cta-row"><a class="btn btn-sm btn-secondary" href="' + q.link[0] + '">' + escapeHtml(q.link[1]) + "</a></div>" : "");
  }

  function renderSoeThemen(arg) {
    const T = window.SOE_TEIL2;
    const n = Math.min(4, Math.max(1, Number(arg) || 1));
    const pr = T.profile[n - 1];
    const fragen = T.pflicht.filter(function (q) { return q.soe === n; });
    const reiter = T.profile.map(function (x) {
      return '<a class="btn btn-sm ' + (x.nr === n ? "btn-primary" : "btn-secondary") + '" href="#/soe-themen/' + x.nr + '">SOE ' + x.nr + " · " + escapeHtml(x.pflichtKurz) + "</a>";
    }).join("");
    app.innerHTML =
      nav("soe") +
      '<main class="container narrow sw-chapter">' +
      '<a class="back-link" href="#/soe">← Alle Szenarien</a>' +
      "<h1>" + escapeHtml(pr.titel) + "</h1>" +
      '<p class="muted">' + escapeHtml(pr.inhalt) + " <strong>Pflicht:</strong> " + escapeHtml(pr.pflicht) + ". Beantworte jede Frage zuerst laut in etwa 4–5 min (eine von 5 gleich gewichteten Fragen), dann vergleiche mit den Kernpunkten.</p>" +
      '<div class="cta-row">' + reiter + "</div>" +
      fragen.map(function (q, i) {
        return '<div class="soe-note"><div class="session-progress">' + escapeHtml(q.thema) + "</div><p><strong>" + escapeHtml(q.frage) + "</strong></p>" +
          '<div class="cta-row"><button type="button" class="btn btn-sm btn-primary" data-zeige="' + i + '">Kernpunkte zeigen</button></div>' +
          '<div class="hidden" id="pf-' + i + '">' + soePflichtHtml(q, "", true) + "</div></div>";
      }).join("") +
      (function () {
        const faelle = (window.FALLBILDER || []).filter(function (f) { return fragen.some(function (q) { return q.id === f.pflicht; }); });
        if (!faelle.length) return "";
        return '<h2 class="sw-h2" id="fallbilder">Fallbilder zum Befunden (' + faelle.length + ")</h2>" +
          '<p class="muted">Echte, frei lizenzierte Bilder. Beschreibe laut: Bildart und Qualität → Auffälligkeit → Deutung → Konsequenz. Erst dann den Befund aufdecken.</p>' +
          faelle.map(function (f, i) {
            return '<div class="soe-note"><div class="session-progress">' + escapeHtml(f.titel) + "</div><p><strong>" + escapeHtml(f.aufgabe) + "</strong></p>" + fallbildFigur(f) +
              '<div class="cta-row"><button type="button" class="btn btn-sm btn-primary" data-fall="' + i + '">Befund zeigen</button></div>' +
              '<div class="hidden" id="fb-' + i + '">' + fallbildBefund(f) + "</div></div>";
          }).join("");
      })() +
      glossaryHtml(JSON.stringify(fragen.map(function (q) { return [q.frage, q.kern]; }).concat((window.FALLBILDER || []).map(function (f) { return [f.aufgabe, f.befund]; }))), "sw-glossary") +
      "</main>";
    app.querySelectorAll("[data-fall]").forEach(function (b) {
      b.addEventListener("click", function () {
        document.getElementById("fb-" + b.getAttribute("data-fall")).classList.remove("hidden");
        b.parentNode.classList.add("hidden");
      });
    });
    app.querySelectorAll("[data-zeige]").forEach(function (b) {
      b.addEventListener("click", function () {
        document.getElementById("pf-" + b.getAttribute("data-zeige")).classList.remove("hidden");
        b.parentNode.classList.add("hidden");
      });
    });
  }

  // ---------- Ausführliche Fälle zur Selbstprüfung (data/faelle.js) ----------
  const FAELLE_KEY = "desa_faelle_v1";
  function loadFaelle() { try { return JSON.parse(localStorage.getItem(FAELLE_KEY) || "{}"); } catch (e) { return {}; } }
  function saveFaelle(st) { try { localStorage.setItem(FAELLE_KEY, JSON.stringify(st)); } catch (e) { /* Speicher blockiert */ } }
  let fallState = null;

  function renderFaelleListe() {
    fallState = null;
    const F = window.FAELLE || [];
    const st = loadFaelle();
    const T = window.SOE_TEIL2;
    const gruppen = [1, 2, 3, 4].map(function (n) {
      const liste = F.filter(function (f) { return f.soe === n; });
      if (!liste.length) return "";
      return "<h2>" + escapeHtml(T ? T.profile[n - 1].titel : "SOE " + n) + "</h2>" + '<div class="algo-grid">' + liste.map(function (f) {
        const e = st[f.id];
        return '<div class="algo-card"><div class="algo-card-title">' + escapeHtml(f.titel) + "</div>" +
          '<p class="muted">' + escapeHtml(f.kurz) + "</p>" +
          (e ? '<p class="muted">Zuletzt: <strong>' + e.prozent + " %</strong> · " + new Date(e.datum).toLocaleDateString("de-DE") + "</p>" : "") +
          '<div class="cta-row"><a class="btn btn-sm btn-primary" href="#/fall/' + f.id + '">' + (e ? "Wiederholen" : "Fall starten") + "</a></div></div>";
      }).join("") + "</div>";
    }).join("");
    app.innerHTML =
      nav("faelle") +
      '<main class="container">' +
      "<h1>Fälle zur Selbstprüfung</h1>" +
      '<p>Ausführliche Verläufe wie im SOE: Ausgangslage → neue Befunde → Frage. <strong>Antworte zuerst laut oder schriftlich</strong>, dann decke die Kernpunkte auf und hake ab, was du genannt hattest. Am Ende siehst du deinen Anteil, die typischen Fallstricke und Links zum Vertiefen.</p>' +
      '<p class="muted">Eigene Fälle aus Fachwissen und aktuellen Leitlinien, gegliedert nach den Themen der großen Lehrbücher (u.a. Miller\'s Anesthesia) – kein Lehrbuchtext.</p>' +
      gruppen + "</main>";
  }

  function renderFall(id) {
    const f = (window.FAELLE || []).find(function (x) { return x.id === id; });
    if (!f) { renderFaelleListe(); return; }
    if (!fallState || fallState.id !== id) fallState = { id: id, schritt: -1, offen: false, haken: f.schritte.map(function (s) { return s.punkte.map(function () { return false; }); }), notiz: "" };
    const S = fallState;
    const T = window.SOE_TEIL2;
    let inhalt = "";
    if (S.schritt === -1) {
      inhalt =
        '<div class="cta-row lern-knoepfe">' + vorleseKnopf("main .fall-start") + "</div>" +
        '<div class="sw-box sw-leitfrage fall-start"><div class="sw-box-title">Ausgangslage</div><p>' + escapeHtml(f.ausgang) + "</p></div>" +
        "<h2>Lernziele</h2><ul class=\"sw-list\">" + f.lernziele.map(function (z) { return "<li>" + escapeHtml(z) + "</li>"; }).join("") + "</ul>" +
        '<p class="muted">Themen: ' + escapeHtml(f.themen.join(" · ")) + " · " + f.schritte.length + " Schritte</p>" +
        '<div class="cta-row"><button class="btn btn-primary" id="fall-weiter">Fall beginnen</button></div>';
    } else if (S.schritt < f.schritte.length) {
      const sch = f.schritte[S.schritt];
      inhalt =
        '<details><summary>Ausgangslage</summary><p>' + escapeHtml(f.ausgang) + "</p></details>" +
        (S.schritt > 0 ? '<details><summary>Bisheriger Verlauf</summary><ol>' + f.schritte.slice(0, S.schritt).map(function (x) { return "<li>" + escapeHtml(x.info) + "</li>"; }).join("") + "</ol></details>" : "") +
        '<div class="cta-row lern-knoepfe">' + vorleseKnopf(S.offen ? "main .fall-erkl" : "main .fall-frage") + unklarKnopf("fall:" + f.id + ":" + (S.schritt + 1), f.titel + " – Schritt " + (S.schritt + 1)) + "</div>" +
        '<div class="sw-box sw-einfach fall-frage"><div class="sw-box-title">Verlauf</div><p>' + escapeHtml(sch.info) + "</p></div>" +
        '<div class="sw-box sw-leitfrage fall-frage"><div class="sw-box-title">Frage</div><p><strong>' + escapeHtml(sch.frage) + "</strong></p></div>" +
        (!S.offen
          ? '<textarea class="soe-notizen" id="fall-notiz" rows="5" placeholder="Deine Antwort in Stichpunkten (optional, wird nicht gespeichert)">' + escapeHtml(S.notiz) + "</textarea>" +
            '<div class="cta-row"><button class="btn btn-primary" id="fall-aufdecken">Kernpunkte aufdecken</button></div>'
          : (S.notiz ? '<details open><summary>Deine Antwort</summary><p class="muted" style="white-space:pre-wrap">' + escapeHtml(S.notiz) + "</p></details>" : "") +
            "<h2>Erwartete Kernpunkte – abhaken, was du genannt hast</h2>" +
            '<ul class="z-check fall-erkl">' + sch.punkte.map(function (pt, i) {
              return '<li><label><input type="checkbox" data-haken="' + i + '"' + (S.haken[S.schritt][i] ? " checked" : "") + "> " + richText(pt) + "</label></li>";
            }).join("") + "</ul>" +
            '<div class="sw-box sw-einfach fall-erkl"><div class="sw-box-title">Erklärung</div><p>' + richText(sch.erklaerung) + "</p></div>" +
            '<div class="cta-row"><button class="btn btn-primary" id="fall-weiter">' + (S.schritt < f.schritte.length - 1 ? "Weiter im Verlauf →" : "Fall auswerten") + "</button></div>");
    } else {
      let ges = 0, max = 0;
      const zeilen = f.schritte.map(function (sch, i) {
        const n = S.haken[i].filter(Boolean).length;
        ges += n; max += sch.punkte.length;
        const pr = Math.round(100 * n / sch.punkte.length);
        return "<tr><td>" + (i + 1) + ". " + escapeHtml(sch.frage) + '</td><td class="' + (pr >= 60 ? "" : "z-schwach") + '">' + n + " / " + sch.punkte.length + "</td></tr>";
      }).join("");
      const prozent = Math.round(100 * ges / Math.max(1, max));
      if (!S.gespeichert) {
        const st = loadFaelle(); st[f.id] = { prozent: prozent, datum: Date.now() }; saveFaelle(st); S.gespeichert = true;
      }
      const note = prozent >= 75 ? "sicher – entspricht etwa einer 2 im SOE" : prozent >= 50 ? "lückenhaft – etwa eine 1: Kernpunkte wiederholen" : "unsicher – etwa eine 0: Thema neu erarbeiten";
      inhalt =
        '<div class="stat-cards"><div class="stat-card"><div class="stat-value">' + prozent + ' %</div><div class="stat-label">Kernpunkte genannt</div></div></div>' +
        '<p><strong>Einschätzung:</strong> ' + note + ".</p>" +
        '<div class="table-scroll"><table class="module-table"><thead><tr><th>Frage</th><th>Genannt</th></tr></thead><tbody>' + zeilen + "</tbody></table></div>" +
        '<div class="sw-box sw-falle"><div class="sw-box-title">Typische Fallstricke</div><ul class="sw-list">' + f.fallstricke.map(function (x) { return "<li>" + escapeHtml(x) + "</li>"; }).join("") + "</ul></div>" +
        (f.links && f.links.length ? "<h2>Vertiefen</h2><div class=\"cta-row\">" + f.links.map(function (l) { return '<a class="btn btn-sm btn-secondary" href="' + l[0] + '">' + escapeHtml(l[1]) + "</a>"; }).join("") + "</div>" : "") +
        '<div class="cta-row"><button class="btn btn-primary" id="fall-neu">Fall wiederholen</button><a class="btn btn-secondary" href="#/faelle">Alle Fälle</a></div>';
    }
    app.innerHTML =
      nav("faelle", S.schritt >= 0 && S.schritt < f.schritte.length) +
      '<main class="container narrow sw-chapter">' +
      '<a class="back-link" href="#/faelle">← Alle Fälle</a>' +
      '<div class="session-progress">' + escapeHtml(T ? T.profile[f.soe - 1].titel : "SOE " + f.soe) +
      (S.schritt >= 0 && S.schritt < f.schritte.length ? " · Schritt " + (S.schritt + 1) + " / " + f.schritte.length : "") + "</div>" +
      "<h1>" + escapeHtml(f.titel) + "</h1>" + inhalt +
      glossaryHtml(JSON.stringify([f.ausgang, f.schritte]), "sw-glossary") +
      "</main>";
    const by = function (idd, fn) { const el = document.getElementById(idd); if (el) el.addEventListener("click", fn); };
    by("fall-weiter", function () { S.schritt++; S.offen = false; S.notiz = ""; renderFall(id); window.scrollTo(0, 0); });
    by("fall-aufdecken", function () { const n = document.getElementById("fall-notiz"); S.notiz = n ? n.value : ""; S.offen = true; renderFall(id); });
    by("fall-neu", function () { fallState = null; renderFall(id); window.scrollTo(0, 0); });
    app.querySelectorAll("[data-haken]").forEach(function (cb) {
      cb.addEventListener("change", function () { S.haken[S.schritt][Number(cb.getAttribute("data-haken"))] = cb.checked; });
    });
  }

  function renderSoeTagErgebnis() {
    const T = soeTag;
    const sum = function (a, i, j) { return a.slice(i, j).reduce(function (x, y) { return x + (y || 0); }, 0); };
    const vm = sum(T.punkte, 0, 2), vmMax = sum(T.max, 0, 2), nm = sum(T.punkte, 2, 4), nmMax = sum(T.max, 2, 4);
    const ges = vm + nm, gesMax = (vmMax + nmMax) || 1;
    if (!vmMax || !nmMax) { renderSOEList(); return; }
    const ok1 = vm / vmMax >= 25 / 40, ok2 = nm / nmMax >= 25 / 40, ok3 = ges / gesMax >= 60 / 80;
    app.innerHTML =
      nav("soe") +
      '<main class="container narrow">' +
      "<h1>Auswertung des Prüfungstags</h1>" +
      '<table class="sw-table"><thead><tr><th>Teil</th><th>Selbstbewertung</th><th>Offizielle Schwelle (umgerechnet)</th></tr></thead><tbody>' +
      "<tr><td>Vormittag (SOE 1 + 2)</td><td>" + vm + " / " + vmMax + " (" + Math.round(100 * vm / vmMax) + " %)</td><td>" + (ok1 ? "✓" : "✕") + " ≥ 62,5 % (25 von 40)</td></tr>" +
      "<tr><td>Nachmittag (SOE 3 + 4)</td><td>" + nm + " / " + nmMax + " (" + Math.round(100 * nm / nmMax) + " %)</td><td>" + (ok2 ? "✓" : "✕") + " ≥ 62,5 % (25 von 40)</td></tr>" +
      "<tr><td>Gesamt</td><td>" + ges + " / " + gesMax + " (" + Math.round(100 * ges / gesMax) + " %)</td><td>" + (ok3 ? "✓" : "✕") + " ≥ 75 % (60 von 80)</td></tr>" +
      "</tbody></table>" +
      '<p class="muted">In der echten Prüfung bewerten 8 Prüfer je 5 Themen pro SOE. Die Umrechnung auf deine Selbstbewertung dient nur der Orientierung – am aussagekräftigsten ist eine Bewertung durch einen Lernpartner.</p>' +
      '<div class="cta-row"><a class="btn btn-primary" href="#/soe-tag">Neuer Prüfungstag</a><a class="btn btn-secondary" href="#/soe">Zur Übersicht</a></div>' +
      "</main>";
    soeTag = null;
  }

  // ---------- Kurzanleitung (Onboarding) ----------
  // Ersetzt echte Screenshots (die bei jeder UI-Änderung veralten würden) durch ein
  // kurzes, immer aktuelles In-App-Tutorial: je ein Icon + knapper Erklärtext pro
  // Hauptfunktion, einmal beim ersten Öffnen gezeigt, jederzeit über das Dashboard erneut aufrufbar.
  const ONBOARDING_KEY = "desa_onboarding_seen_v1";
  const ONBOARDING_SLIDES = [
    { icon: "🎯", title: "Willkommen", text: "Der DESA-Trainer bereitet dich gezielt auf die mündliche EDAIC-Prüfung (Teil 2) vor. Alles bleibt lokal in deinem Browser gespeichert." },
    { icon: "📅", title: "Heute", text: "Die Startseite zeigt deinen Tagesplan: fällige Karten wiederholen, einen Fall laut durchsprechen, fällige Zeichnungen üben und etwa einmal pro Woche einen Prüfungstag simulieren. Trage dein Prüfungsdatum ein, dann siehst du die verbleibenden Tage." },
    { icon: "🎙️", title: "Mündlich", text: "Prüfungstag mit 4 SOEs (10 min Vorbereitung, 25 min Prüfung, Bewertung 0/1/2), Szenarien, ausführliche Fälle, Pflichtfragen zu Anatomie, Messtechnik, Zwischenfällen und Bildbefund sowie Zeichentraining." },
    { icon: "📚", title: "Wissen", text: "Spezialwissen der Organsysteme, Physiologie-Mechanismen, Medikamente, Notfall-Algorithmen, Leitlinien, Tabellen, Kurven und Rechnen – zum Nachlesen und Verstehen. Ein Wort antippen schlägt es nach." },
    { icon: "🔁", title: "Üben und Fortschritt", text: "Karteikarten mit Spaced Repetition, Wissenslücken, Wissenscheck und Fehlertraining. Unter Fortschritt siehst du deinen Stand je Modul." }
  ];

  function renderOnboarding() {
    let slideIndex = 0;
    const backdrop = document.createElement("div");
    backdrop.className = "lookup-modal-backdrop onboarding-backdrop";

    function close() {
      try { localStorage.setItem(ONBOARDING_KEY, "1"); } catch (e) { /* ignore */ }
      backdrop.remove();
    }

    function renderSlide() {
      const slide = ONBOARDING_SLIDES[slideIndex];
      const isLast = slideIndex === ONBOARDING_SLIDES.length - 1;
      const dots = ONBOARDING_SLIDES.map(function (_, i) {
        return '<span class="onboarding-dot' + (i === slideIndex ? " onboarding-dot--active" : "") + '"></span>';
      }).join("");
      backdrop.innerHTML =
        '<div class="lookup-modal onboarding-modal">' +
        '<button class="lookup-modal-close" aria-label="Schließen" id="onboarding-close">×</button>' +
        '<div class="onboarding-icon">' + slide.icon + "</div>" +
        "<h2>" + escapeHtml(slide.title) + "</h2>" +
        "<p>" + escapeHtml(slide.text) + "</p>" +
        '<div class="onboarding-dots">' + dots + "</div>" +
        '<div class="cta-row onboarding-actions">' +
        (slideIndex > 0 ? '<button class="btn btn-secondary" id="onboarding-back">Zurück</button>' : '<button class="btn btn-secondary" id="onboarding-skip">Überspringen</button>') +
        '<button class="btn btn-primary" id="onboarding-next">' + (isLast ? "Los geht's!" : "Weiter") + "</button>" +
        "</div></div>";
      document.getElementById("onboarding-close").addEventListener("click", close);
      const skipBtn = document.getElementById("onboarding-skip");
      if (skipBtn) skipBtn.addEventListener("click", close);
      const backBtn = document.getElementById("onboarding-back");
      if (backBtn) backBtn.addEventListener("click", function () { slideIndex--; renderSlide(); });
      document.getElementById("onboarding-next").addEventListener("click", function () {
        if (isLast) { close(); return; }
        slideIndex++;
        renderSlide();
      });
    }

    backdrop.addEventListener("click", function (e) { if (e.target === backdrop) close(); });
    document.body.appendChild(backdrop);
    renderSlide();
  }

  function maybeShowOnboarding() {
    let seen = false;
    try { seen = localStorage.getItem(ONBOARDING_KEY) === "1"; } catch (e) { /* ignore */ }
    if (!seen) renderOnboarding();
  }

  document.addEventListener("click", function (e) {
    if (e.target && e.target.id === "show-onboarding-link") {
      e.preventDefault();
      renderOnboarding();
    }
  });

  router();
  maybeShowOnboarding();
})();
