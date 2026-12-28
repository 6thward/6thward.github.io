// Sacrament Meeting planner: one agenda per Sunday, keyed by date.
// The agenda is an ordered list of items (speakers, hymns, prayers, business…)
// that can be added, removed, reordered (drag or ▲▼), each with allotted minutes.
// Two views: cards (with quick status) and a spreadsheet-style table with inline editing.
import { db } from "./firebase-init.js?v=1798429858";
import { ctx, hasRole, can as canDo, goTab } from "./app.js?v=1798429858";
import {
  collection, onSnapshot, doc, setDoc, deleteDoc, getDoc, getDocs, query, where, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { openModal, closeModal, toast, esc, fmtDate, todayISO, comingSundayISO } from "./ui.js?v=1798429858";
import { HYMNS } from "./hymns.js?v=1798429858";
import { HYMN_VERSES } from "./hymn-verses.js?v=1798429858";
import { watchBirthdays, setNoMeeting, programBirthdays } from "./birthdays.js?v=1798429858";
import { watchActivities, programActivities, comingActivities, allActivities } from "./activities.js?v=1798429858";
import { fmtPhone } from "./phone.js?v=1798429858";
import { RISING_CSS, risingTable, risingView, risingFilter, risingCanvas, canvasJpeg, canvasPdf, shortName } from "./rising.js?v=1798429858";
import { loadProgramSettings, programSettingsSection, wireProgramSettings, openProgramDialog, openProgramWindow, publishProgram, publicLink, newShareToken, activeMain, activeYouth, annLine, BANNER_MAX, watchOrgAnnouncements, orgAnnouncements, mainsFor, asMainOn, annOrgsAllowed, watchMainBySunday, versesLabel, setProgramCtxProvider } from "./program.js?v=1798429858";


// dates in this tab are always Sundays — no weekday prefix needed
function fmtDay(iso, opts = {}) {
  if (!iso) return "";
  return new Date(iso + "T12:00:00").toLocaleDateString("en-US", {
    month: "short", day: "numeric", ...(opts.year ? { year: "numeric" } : {}),
  });
}

const ORGS = ["Relief Society", "Elders Quorum", "Primary", "Young Men", "Young Women"];
// short badge labels for the card pills
const ORG_ABBR = { "Relief Society": "RS", "Elders Quorum": "EQ", "Primary": "Primary", "Young Men": "YM", "Young Women": "YW" };

const DEFAULT_BISHOPRIC = ["Bishop Christensen", "Brother Bennett", "Brother Beach"];
let bishopric = [...DEFAULT_BISHOPRIC];
// Conducting rotates by month (2026-12-20): one person conducts a whole month, then the next in the list, round
// and round. A Sunday with nobody picked shows the month's person; picking someone on a Sunday overrides it.
//   settings/leadership.conductRotation { names: [...], start: "YYYY-MM" }   (start = the month the FIRST name conducts)
const DEFAULT_ROTATION = { names: ["Bishop Christensen", "Brother Beach", "Brother Bennett"], start: "2026-12" };
let conductRotation = { ...DEFAULT_ROTATION };
function defaultConducting(dateISO) {
  const names = (conductRotation.names || []).filter(Boolean);
  const m = /^(\d{4})-(\d{2})$/.exec(conductRotation.start || "");
  if (!names.length || !m || !dateISO) return "";
  const n = (Number(dateISO.slice(0, 4)) - Number(m[1])) * 12 + (Number(dateISO.slice(5, 7)) - Number(m[2]));
  return n < 0 ? "" : names[n % names.length]; // Sundays before the rotation began stay as they were recorded
}
const condOf = (m, date) => m?.conducting || defaultConducting(date);
let priests = [];    // ward priests, for Blessing the Sacrament dropdowns
let homebound = [];  // homebound members: {id, name, address} — sacrament taken to them
let organists = [];  // suggestions for the Organist field
let conductors = []; // suggestions for the music Conductor field
let customHymns = []; // [{num, title}] added under ⚙ Settings, merged into the catalog
let meetingTime = ""; // "HH:MM" sacrament meeting start (⚙ Settings) — decides which Sunday a sustaining lands on
let blockedHymns = [];      // hymn numbers un-approved by the bishop: stay listed, leave the pickers
let sacramentApproved = []; // hymn numbers approved for the Sacrament Hymn slot

// ---- Hymn catalog (both hymnbooks + custom additions) ----
function hymnCatalog() {
  return HYMNS.map(([n, t]) => ({ num: String(n), title: t }))
    .concat(customHymns.map((h) => ({ num: String(h.num || ""), title: h.title || "" })));
}
function hymnTitleForNum(num) {
  const n = String(num).trim();
  return hymnCatalog().find((h) => h.num === n)?.title || "";
}
function hymnNumForTitle(title) {
  const t = String(title).trim().toLowerCase();
  return hymnCatalog().find((h) => h.title.toLowerCase() === t)?.num || "";
}
// pickers only offer approved hymns; the sacrament slot narrows further when
// a sacrament-approved set exists
function approvedCatalog() {
  const blocked = new Set(blockedHymns.map(String));
  return hymnCatalog().filter((h) => !blocked.has(h.num));
}
function sacramentCatalog() {
  const appr = approvedCatalog();
  if (!sacramentApproved.length) return appr;
  const sac = new Set(sacramentApproved.map(String));
  return appr.filter((h) => sac.has(h.num));
}
function hymnDatalists() {
  const opts = (cat, id, byTitle) => `<datalist id="${id}">${cat.map((h) =>
    byTitle ? `<option value="${esc(h.title)}" label="#${esc(h.num)}"></option>`
            : `<option value="${esc(h.num)}" label="${esc(h.title)}"></option>`).join("")}</datalist>`;
  const cat = approvedCatalog();
  const sac = sacramentCatalog();
  // one combined list — "#34 — O Ye Mountains High" — so a single box can
  // take a number OR words (2026-09-13)
  const combo = (list, id) => `<datalist id="${id}">${list.map((h) => `<option value="${esc(hymnCombo(h.num, h.title))}"></option>`).join("")}</datalist>`;
  return opts(cat, "dl-hymn-nums") + opts(cat, "dl-hymn-titles", true)
       + opts(sac, "dl-sac-hymn-nums") + opts(sac, "dl-sac-hymn-titles", true)
       + combo(cat, "dl-hymn-all") + combo(sac, "dl-sac-hymn-all");
}
// "#34 — O Ye Mountains High" ⇄ { num, title }
// Verses (2026-12-26): it.verses on a hymn item, typed loosely; printed by the program (versesLabel in program.js).
const versesShort = (v) => versesLabel(v).replace(/^Verses? /, "vs. ");
// Saving a hymn: a different hymn with the same old verses typed = verses left over from the last hymn → drop them.
function setHymn(it, num, title, verses, hadVerses) {
  const changed = String(num || "") !== String(it.num || "") || (!num && String(title || "") !== String(it.title || ""));
  it.num = num; it.title = title;
  if (verses !== undefined) it.verses = (!num && !title) || (changed && verses === (hadVerses || "")) ? "" : verses;
  else if (changed) it.verses = "";
}
// The verse picker (2026-12-26): under a Verses box, one button for each verse the chosen hymn has, plus "All N"
// (HYMN_VERSES: counted from the Church's online hymnbook). A hymn with no count on file gets 1–6.
// A scope ([data-vs-scope]) holds the hymn field (.hymn-combo or .f-num), the Verses box (.vs-input) and the buttons (.vs-pick).
const verseCount = (num) => HYMN_VERSES[String(num || "").trim()] || 0;
const hasAll = (set, n) => n > 0 && Array.from({ length: n }, (_, i) => i + 1).every((k) => set.has(k));
function verseSet(value, n) { // the verses a typed value means, as a set of numbers ("all" = every one)
  const s = String(value || "").trim().replace(/^(verses?|vss?|vs|v)\.?\s*/i, ""), set = new Set();
  if (/^all\b/i.test(s)) { for (let k = 1; k <= (n || Number((s.match(/\d+/) || [])[0]) || 0); k++) set.add(k); return set; }
  s.replace(/\s*[-–]\s*/g, "-").split(/[^\d-]+/).filter(Boolean).forEach((p) => { const [a, b] = p.split("-").map(Number);
    if (a && b && b >= a) { for (let k = a; k <= b && k < 40; k++) set.add(k); } else if (a) set.add(a); });
  return set;
}
function vsPickHtml(num, value) {
  if (!String(num || "").trim()) return "";
  const n = verseCount(num), count = n || 6, sel = verseSet(value, n), all = hasAll(sel, n);
  if (n === 1) return ""; // a one-verse hymn: nothing to choose
  return (n ? `<button type="button" class="vs-chip vs-all${all ? " on" : ""}" data-vs="all" title="Print “All ${n} verses”">All ${n}</button>` : "")
    + Array.from({ length: count }, (_, i) => `<button type="button" class="vs-chip${sel.has(i + 1) ? " on" : ""}" data-vs="${i + 1}">${i + 1}</button>`).join("");
}
function wireVerses(root) {
  const numOf = (sc) => { const c = sc.querySelector(".hymn-combo"); return c ? parseHymnCombo(c.value).num : (sc.querySelector(".f-num")?.value || "").trim(); };
  const redraw = (sc) => { const p = sc.querySelector(".vs-pick"), inp = sc.querySelector(".vs-input"); if (p && inp) p.innerHTML = vsPickHtml(numOf(sc), inp.value); };
  root.addEventListener("mousedown", (e) => { if (e.target.closest?.(".vs-chip")) e.preventDefault(); }); // keep the typing box in focus
  root.addEventListener("click", (e) => { const chip = e.target.closest?.(".vs-chip"); if (!chip) return;
    e.preventDefault(); const sc = chip.closest("[data-vs-scope]"), inp = sc?.querySelector(".vs-input"); if (!inp) return;
    const n = verseCount(numOf(sc)), set = verseSet(inp.value, n);
    if (chip.dataset.vs === "all") inp.value = hasAll(set, n) ? "" : `all ${n}`;
    else { const k = Number(chip.dataset.vs); if (set.has(k)) set.delete(k); else set.add(k);
      const list = [...set].filter((v) => !n || v <= n).sort((a, b) => a - b); // a verse the hymn doesn't have drops out
      inp.value = n && list.length === n ? `all ${n}` : list.join(", "); }
    redraw(sc); });
  const later = (e) => { const sc = e.target.closest?.("[data-vs-scope]"); if (sc && e.target.matches?.(".hymn-combo, .f-num, .f-title, .vs-input")) setTimeout(() => redraw(sc), 0); };
  root.addEventListener("input", later); root.addEventListener("change", later);
}
function hymnCombo(num, title) {
  const n = String(num || "").trim(), t = String(title || "").trim();
  return n && t ? `#${n} — ${t}` : n ? `#${n}` : t;
}
function parseHymnCombo(str) {
  const v = String(str || "").trim();
  if (!v) return { num: "", title: "" };
  const m = /^#?\s*(\d+)\s*(?:[—–-]\s*(.*))?$/.exec(v);
  if (m) {
    const num = m[1];
    const title = (m[2] || "").trim() || hymnTitleForNum(num) || "";
    return { num, title };
  }
  return { num: hymnNumForTitle(v) || "", title: v };
}
function warnIfBlocked(num) {
  const n = String(num || "").trim();
  if (n && blockedHymns.map(String).includes(n)) {
    toast(`⚠️ Hymn #${n} is not on the approved list`);
  }
}
// pair a #-input with its title-input: picking/typing one fills the other
function wireHymnAutofill(numInput, titleInput) {
  if (!numInput || !titleInput) return;
  numInput.addEventListener("change", () => {
    const t = hymnTitleForNum(numInput.value);
    if (t) titleInput.value = t;
    warnIfBlocked(numInput.value);
  });
  titleInput.addEventListener("change", () => {
    const n = hymnNumForTitle(titleInput.value);
    if (n) numInput.value = n;
    warnIfBlocked(numInput.value);
  });
}

const MEETING_TYPES = [
  ["sacrament", "Sacrament Meeting"],
  ["fast", "Fast & Testimony Meeting"],
  ["conference", "General Conference"],
  ["stakeconf", "Stake Conference"],
  ["wardconf", "Ward Conference"],
  ["highcouncil", "High Council"],   // a high councilor speaks (2026-10-11); same agenda as a normal Sunday
  ["primary", "Primary Program"],
  ["christmas", "Christmas Program"],
  ["easter", "Easter Program"],
  ["music", "Music Meeting"],        // each speaker slot carries a hymn in place of a topic (2026-12-12)
  ["other", "Other (custom)"],
];

// ---- Agenda item kinds ----
const KINDS = {
  announcements:    { label: "Announcements" },
  wardBusiness:     { label: "Ward Business" },
  openingHymn:      { label: "Opening Hymn" },
  invocation:       { label: "Opening Prayer" },
  sacramentHymn:    { label: "Sacrament Hymn" },
  sacrament:        { label: "Administration of the Sacrament" },
  blessing:         { label: "Blessing the Sacrament" },
  primarySpeaker:   { label: "Primary Speaker" },
  youthSpeaker:     { label: "Youth Speaker" },
  speaker:          { label: "Speaker" },
  musical:          { label: "Special Musical Number" },
  choir:            { label: "Choir" },
  intermediateHymn: { label: "Intermediate Hymn" },
  babyBlessing:     { label: "Baby Blessing" },
  testimonies:      { label: "Bearing of Testimonies" },
  closingHymn:      { label: "Closing Hymn" },
  benediction:      { label: "Closing Prayer" },
  custom:           { label: "Custom Item" },
};

const HYMN_KINDS = ["openingHymn", "sacramentHymn", "intermediateHymn", "closingHymn"];

// Speakers the music number can be placed after — primary, youth and adult
// speakers alike, in program order (2026-09-19). Each anchor: item index +
// a label ("Primary", "Youth 2", "speaker 3", with the name when known).
const ANCHOR_KINDS = ["primarySpeaker", "youthSpeaker", "speaker"];
function speakerAnchors(items) {
  const counts = { primarySpeaker: 0, youthSpeaker: 0, speaker: 0 };
  const totals = { primarySpeaker: 0, youthSpeaker: 0, speaker: 0 };
  items.forEach((it) => { if (ANCHOR_KINDS.includes(it.kind) && !it.none) totals[it.kind]++; });
  const out = [];
  items.forEach((it, idx) => {
    if (!ANCHOR_KINDS.includes(it.kind) || it.none) return;
    const n = ++counts[it.kind];
    const base = it.kind === "speaker" ? `speaker ${n}` : it.kind === "primarySpeaker" ? (totals.primarySpeaker > 1 ? `Primary ${n}` : "Primary") : (totals.youthSpeaker > 1 ? `Youth ${n}` : "Youth");
    out.push({ idx, label: base, name: it.name || "" });
  });
  return out;
}
// Move the intermediate slot (musical / choir / intermediate hymn) so it
// falls before the speakers (after = 0) or after the Nth speaker anchor.
function moveInterSlot(m, after, idx) {
  const si = idx != null ? idx : mainSlotIdx(m.items);
  if (si < 0) return;
  const [slot] = m.items.splice(si, 1);
  const sp = speakerAnchors(m.items).map((a) => a.idx);
  let at;
  if (!sp.length) at = si;
  else if (after <= 0) at = sp[0];
  else at = sp[Math.min(after, sp.length) - 1] + 1;
  m.items.splice(at, 0, slot);
}

// ---- drag assignments between Sundays (2026-09-13) ----
// A prayer, speaker or musical number line on a card can be dragged onto the
// same kind of slot on any other card (or another slot on the same card).
// The two slots SWAP their assignment — so a week never gains or loses a
// slot, and dropping onto an empty slot is simply a move.
const DRAG_KINDS = new Set(["invocation", "benediction", "primarySpeaker", "youthSpeaker", "speaker", "musical", "choir"]);
const DRAG_CAT = (k) => (k === "invocation" || k === "benediction") ? "prayer"
  : (k === "primarySpeaker" || k === "youthSpeaker" || k === "speaker") ? "speaker"
  : k; // musical, choir stand alone
const DRAG_FIELDS = {
  prayer: ["name", "org", "confirmed", "confirmedBy", "unconfirmed"],
  speaker: ["name", "topic", "confirmed", "confirmedBy", "none", "unconfirmed"],
  musical: ["who", "hymn", "accompanist", "confirmed", "confirmedBy", "unconfirmed"],
  choir: ["hymn", "accompanist", "confirmed", "confirmedBy", "unconfirmed"],
};
// 2026-09-13 — confirmation is the DEFAULT. An assignment counts as confirmed
// unless someone flags it "not confirmed yet" (item.unconfirmed = true); the
// old confirmed/confirmedBy fields are kept only as history.
const isConf = (it) => !!it && !it.unconfirmed;
async function swapAssignments(a, b) { // a,b = { date, k, o }
  const fields = DRAG_FIELDS[DRAG_CAT(a.k)];
  const snapshot = (m, t) => { const it = nthItem(m.items, t.k, t.o); const out = {}; fields.forEach((f) => { out[f] = it ? it[f] : undefined; }); return out; };
  const apply = (m, t, vals) => { const it = nthItem(m.items, t.k, t.o); if (!it) return; fields.forEach((f) => { if (vals[f] === undefined) delete it[f]; else it[f] = vals[f]; }); };
  const modelFor = (date) => {
    const cur = meetings[date];
    return cur ? JSON.parse(JSON.stringify(cur)) : { items: itemsFor(null, date) };
  };
  const ma = modelFor(a.date), mb = a.date === b.date ? ma : modelFor(b.date);
  const va = snapshot(ma, a), vb = snapshot(mb, b);
  if (a.date === b.date) {
    await patchMeeting(a.date, (m) => { apply(m, a, vb); apply(m, b, va); });
  } else {
    await patchMeeting(a.date, (m) => apply(m, a, vb));
    await patchMeeting(b.date, (m) => apply(m, b, va));
  }
}
function wireCardDrag(wrap) {
  let src = null;
  const nodes = wrap.querySelectorAll("[data-drag]");
  const clear = () => wrap.querySelectorAll(".st-drop-ok, .st-drop-over").forEach((n) => n.classList.remove("st-drop-ok", "st-drop-over"));
  const info = (n) => { const d = JSON.parse(n.dataset.drag); return { date: n.closest("[data-date]").dataset.date, k: d.k, o: d.o }; };
  const compatible = (t) => src && DRAG_CAT(t.k) === DRAG_CAT(src.k) && (DRAG_CAT(t.k) !== "musical" && DRAG_CAT(t.k) !== "choir" || t.k === src.k);
  nodes.forEach((n) => {
    n.addEventListener("dragstart", (e) => {
      src = info(n);
      e.dataTransfer.effectAllowed = "move";
      try { e.dataTransfer.setData("text/plain", ""); } catch {}
      n.classList.add("st-dragging");
      // light up every slot this can land on
      nodes.forEach((t) => { if (t !== n && compatible(info(t))) t.classList.add("st-drop-ok"); });
    });
    n.addEventListener("dragend", () => { src = null; clear(); n.classList.remove("st-dragging"); });
    n.addEventListener("dragover", (e) => {
      if (!src) return;
      const t = info(n);
      if (!compatible(t) || (t.date === src.date && t.k === src.k && t.o === src.o)) return;
      e.preventDefault(); e.stopPropagation();
      wrap.querySelectorAll(".st-drop-over").forEach((x) => x.classList.remove("st-drop-over"));
      n.classList.add("st-drop-over");
    });
    n.addEventListener("dragleave", () => n.classList.remove("st-drop-over"));
    n.addEventListener("drop", async (e) => {
      if (!src) return;
      const t = info(n);
      e.preventDefault(); e.stopPropagation();
      const ok = compatible(t) && !(t.date === src.date && t.k === src.k && t.o === src.o); // check BEFORE clearing src
      const from = src; src = null; clear();
      if (!ok) return;
      await swapAssignments(from, t);
    });
  });
}
// compact labels for the table's Type column
const SHORT_TYPE = {
  sacrament: "—", fast: "Fast & Testimony", conference: "Gen. Conference",
  stakeconf: "Stake Conf.", wardconf: "Ward Conf.", highcouncil: "High Council", primary: "Primary Prog.",
  christmas: "Christmas", easter: "Easter", music: "Music", other: "Other",
};
// types with no ward sacrament meeting at all
const NO_MEETING = (t) => t === "conference" || t === "stakeconf";
// types where assigned speakers don't apply (washed out in the table)
const NO_SPEAKERS = (t) => t === "fast" || t === "primary";
const SPEAKER_KINDS = ["primarySpeaker", "youthSpeaker", "speaker"];
const PRAYER_KINDS = ["invocation", "benediction"];

// Program meetings (Jordan 12/12): in a Music Meeting, and in a Christmas or Easter Program, each speaker slot says
// what it is — a talk (with its topic, as on any Sunday), a hymn the congregation sings (number + name), or a musical
// number (name + who performs it; no number on the program) — and whether it prints as "Speaker" or "Testimony".
// Kept on the speaker item: songKind "talk" | "cong" | "musical", songNum, songTitle, songBy, role "" | "testimony".
// Nothing chosen yet = a hymn in a Music Meeting, a talk in a Christmas / Easter Program (so those look as they did).
const SONG_TYPE = (t) => t === "music" || t === "christmas" || t === "easter";
const slotKind = (it, type) => (["talk", "cong", "musical"].includes(it?.songKind) ? it.songKind : (type === "music" ? "cong" : "talk"));
const songOf = (it, type) => { const kind = slotKind(it, type); return { kind, num: kind === "cong" ? String(it?.songNum || "").trim() : "", title: kind === "talk" ? "" : String(it?.songTitle || "").trim(), by: kind === "musical" ? String(it?.songBy || "").trim() : "" }; };
const hasSong = (it, type) => { const g = songOf(it, type); return !!(g.num || g.title || g.by); };
const songText = (it, type) => { const g = songOf(it, type); return !hasSong(it, type) ? "" : g.kind === "musical" ? `Musical number: ${[g.title, g.by ? "performed by " + g.by : ""].filter(Boolean).join(" — ")}` : `Congregation hymn: ${[g.num ? "#" + g.num : "", g.title].filter(Boolean).join(" ")}`; };
const isTestimony = (it, type) => SONG_TYPE(type) && it?.role === "testimony";
// the boxes for a slot: Speaker / Testimony · what it is · then the topic (a talk), or # + hymn name (a hymn), or
// song name + performed by (a musical number). cls = a class prefix, so a window can hold several rows.
const songFields = (it, cls, type) => {
  const kind = slotKind(it, type), show = (on) => (on ? "" : ";display:none");
  return `<select class="${cls}-role" title="How this slot prints on the program: Speaker … name, or Testimony … name"><option value=""${it?.role === "testimony" ? "" : " selected"}>Speaker</option><option value="testimony"${it?.role === "testimony" ? " selected" : ""}>Testimony</option></select>
        <select class="${cls}-kind" title="A talk, a hymn the congregation sings, or a musical number">${[["talk", "Talk"], ["cong", "Congregation hymn"], ["musical", "Musical number"]].map(([v, l]) => `<option value="${v}"${kind === v ? " selected" : ""}>${l}</option>`).join("")}</select>
        <input class="${cls}-topic" placeholder="Topic (optional)" autocomplete="off" style="flex:1.6;min-width:0${show(kind === "talk")}" value="${esc(it?.topic || "")}">
        <input class="${cls}-num" list="dl-hymn-nums" placeholder="#" inputmode="numeric" autocomplete="off" title="Hymn number" style="width:3.8rem;flex:none${show(kind === "cong")}" value="${esc(String(it?.songNum || "").trim())}">
        <input class="${cls}-title" list="dl-hymn-titles" placeholder="${kind === "musical" ? "Song name" : "Hymn name"}" autocomplete="off" style="flex:1.2;min-width:0${show(kind !== "talk")}" value="${esc(String(it?.songTitle || "").trim())}">
        <input class="${cls}-by" placeholder="Performed by" autocomplete="off" title="Who performs the musical number — prints under its name" style="flex:1;min-width:0${show(kind === "musical")}" value="${esc(String(it?.songBy || "").trim())}">`;
};
function wireSongFields(row, cls) {
  const q = (x) => row.querySelector(`.${cls}-${x}`);
  const kind = q("kind"), num = q("num"), title = q("title"), by = q("by"), topic = q("topic");
  if (!kind || kind.dataset.wired) return; kind.dataset.wired = "1";
  wireHymnAutofill(num, title);
  const paint = () => {
    const v = kind.value;
    topic.style.display = v === "talk" ? "" : "none"; num.style.display = v === "cong" ? "" : "none";
    title.style.display = v === "talk" ? "none" : ""; by.style.display = v === "musical" ? "" : "none";
    title.placeholder = v === "musical" ? "Song name" : "Hymn name";
  };
  kind.addEventListener("change", paint); paint();
}
// every box is read, shown or not: what was typed for one kind is still there if the slot is switched back
const readSongFields = (row, cls) => {
  const q = (x) => row.querySelector(`.${cls}-${x}`); if (!q("kind")) return null;
  const songKind = ["talk", "cong", "musical"].includes(q("kind").value) ? q("kind").value : "talk";
  return { songKind, songNum: q("num").value.trim().replace(/^#/, ""), songTitle: q("title").value.trim(), songBy: q("by").value.trim(),
    topic: q("topic").value.trim(), role: q("role")?.value === "testimony" ? "testimony" : "" };
};
const applySong = (it, g) => { if (!g) return; it.songKind = g.songKind; it.songNum = g.songNum; it.songTitle = g.songTitle; it.songBy = g.songBy || ""; it.topic = g.topic || ""; it.role = g.role || ""; };
const songTyped = (g) => !!(g && (g.topic || (g.songKind === "cong" && (g.songNum || g.songTitle)) || (g.songKind === "musical" && (g.songTitle || g.songBy))));

// canonical meeting order, used when the table view adds a missing item
const CANON = ["announcements", "openingHymn", "invocation", "wardBusiness", "babyBlessing",
  "sacramentHymn", "sacrament", "blessing", "primarySpeaker", "youthSpeaker", "speaker", "musical",
  "choir", "intermediateHymn", "testimonies", "closingHymn", "benediction", "custom"];

// Change a plan's meeting type WITHOUT losing what's already filled in
// (2026-09-20): the new type's default agenda is built, then every slot
// takes the values of the same kind of slot from the old plan (prayers,
// hymns, speakers, music, business, announcements…). Conference types have
// no agenda; the old items are kept so switching back restores them.
function retypeItems(oldItems, newType) {
  if (NO_MEETING(newType)) return oldItems || [];
  const fresh = defaultItems(newType);
  const pool = (oldItems || []).map((it) => ({ ...it }));
  const take = (kind) => { const i = pool.findIndex((it) => it.kind === kind); return i < 0 ? null : pool.splice(i, 1)[0]; };
  const merged = fresh.map((it) => { const old = take(it.kind); return old ? { ...it, ...old, kind: it.kind } : it; });
  // anything the old plan had that the new default doesn't (extra speakers,
  // a musical number, baby blessings, custom items) comes along too
  pool.filter((it) => it.name || it.who || it.hymn || it.num || it.title || it.text || (it.sustainings || []).length || (it.releasings || []).length || it.kind === "custom")
    .forEach((it) => insertCanonical(merged, it));
  return merged;
}
function defaultItems(type) {
  const mk = (kind, time) => blankItem(kind, time);
  if (type === "fast") {
    return [
      mk("announcements", 3), mk("openingHymn", 3), mk("invocation", 2),
      mk("wardBusiness", 3), mk("sacramentHymn", 3), mk("blessing", 12),
      mk("testimonies", 30), mk("closingHymn", 3), mk("benediction", 2),
    ];
  }
  return [
    mk("announcements", 3), mk("openingHymn", 3), mk("invocation", 2),
    mk("wardBusiness", 3), mk("sacramentHymn", 3), mk("blessing", 12),
    mk("primarySpeaker", 3), mk("youthSpeaker", 5), mk("speaker", 10),
    mk("intermediateHymn", 3), mk("speaker", 12), mk("closingHymn", 3),
    mk("benediction", 2),
  ];
}

function blankItem(kind, time = 5) {
  const it = { kind, time };
  if (HYMN_KINDS.includes(kind)) Object.assign(it, { num: "", title: "" });
  else if (SPEAKER_KINDS.includes(kind)) Object.assign(it, { name: "", topic: "", confirmed: false, confirmedBy: "" });
  else if (PRAYER_KINDS.includes(kind)) Object.assign(it, { name: "", org: "", confirmed: false, confirmedBy: "" });
  else if (kind === "musical") Object.assign(it, { who: "", hymn: "", accompanist: "", confirmed: false, confirmedBy: "" });
  else if (kind === "choir") Object.assign(it, { hymn: "", accompanist: "", confirmed: false, confirmedBy: "" });
  else if (kind === "blessing") Object.assign(it, { priest1: "", priest2: "" });
  else if (kind === "babyBlessing") Object.assign(it, { name: "", by: "" }); // by = who gives the blessing (2026-09-19)
  else if (kind === "wardBusiness") Object.assign(it, { sustainings: [], releasings: [], other: "" });
  else if (kind === "custom") Object.assign(it, { label: "", text: "" });
  else Object.assign(it, { text: "" });
  return it;
}

// ---- Sunday helpers ----
const ordinal = (n) => n + (["th", "st", "nd", "rd"][((n % 100) - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");

function nthSunday(dateISO) {
  return Math.floor((Number(dateISO.slice(8, 10)) - 1) / 7) + 1;
}

// Who arranges the prayers (2026-12-13, Jordan): from 2027 on, the Relief Society has the 1st Sunday of each
// month (the 2nd when the 1st is General Conference) and the Elders Quorum the 4th. It is a rule, not something saved on each Sunday — an "Arranged by"
// picked on a particular Sunday still wins, and a prayer dragged to another Sunday follows that Sunday's rule.
const PRAYER_ORG_RULE = { from: "2027-01-01", byNth: { 1: "Relief Society", 4: "Elders Quorum" } };
// When the 1st Sunday is General Conference (April, October) there are no prayers that day, so the Relief Society takes the 2nd Sunday of that month.
const weekBefore = (dateISO) => { const d = new Date(dateISO + "T12:00:00"); d.setDate(d.getDate() - 7); return isoOf(d); };
const rulePrayerOrg = (dateISO) => {
  if (!dateISO || dateISO < PRAYER_ORG_RULE.from) return "";
  const nth = nthSunday(dateISO);
  if (nth === 2) { const first = weekBefore(dateISO); if ((meetings[first]?.type || defaultTypeFor(first)) === "conference") return PRAYER_ORG_RULE.byNth[1]; }
  return PRAYER_ORG_RULE.byNth[nth] || "";
};
const prayerOrg = (it, dateISO) => it?.org || rulePrayerOrg(dateISO);

// General Conference: 1st Sunday of April & October.
// Fast Sunday: the first Sunday each month that sacrament meeting is held.
function defaultTypeFor(dateISO) {
  const month = Number(dateISO.slice(5, 7));
  const nth = nthSunday(dateISO);
  const confMonth = month === 4 || month === 10;
  if (confMonth && nth === 1) return "conference";
  if (nth === 1) return "fast";
  if (confMonth && nth === 2) return "fast";
  return "sacrament";
}

// ---- State ----
let meetings = {};   // date -> doc data
let started = false;
let viewMode = localStorage.getItem("sw-sacview2") === "table" ? "table" : "cards"; // new key 2026-12-13: an old "table" pick from before the view was retired must not come back by itself
// announcements / ward business boxes on the Sunday card (2026-10-25, wireframe C): folded ones remembered on this device as "date:ann" / "date:wb"
// this week and next week start open, later Sundays start folded (Jordan 10/25); a click either way is remembered on this device
const boxState = new Map(Object.entries((() => { try { return JSON.parse(localStorage.getItem("sw-sac-boxes") || "{}"); } catch { return {}; } })()));
const saveBoxState = () => { try { localStorage.setItem("sw-sac-boxes", JSON.stringify(Object.fromEntries([...boxState.entries()].slice(-300)))); } catch {} };
const pulpitVisible = () => ctx.role === "bishop" || ctx.role === "bishopric" || /^(1st|2nd|first|second)\s+counselor$/i.test(String(ctx.profile?.calling || "").trim());
const isBoxFolded = (date, key) => { const v = boxState.get(date + ":" + key); if (v !== undefined) return !!v; const d = new Date(date + "T12:00:00"), t = new Date(); t.setHours(12, 0, 0, 0); const days = (d - t) / 86400000; return days > 13; };
let viewYear = Number(comingSundayISO().slice(0, 4)); // the coming Sunday's year: after the last meeting of December that is already next year (it opened to an empty page)
let showPast = false; // table: include the current year's earlier Sundays

// 2026-09-13 — the Callings board calls this when a call is accepted: the
// sustaining lands in Ward Business on the next Sunday that actually has a
// ward sacrament meeting (skips General / Stake / Ward Conference). Returns
// the date used, or null. Duplicate name+calling on that Sunday is skipped.
const NO_BUSINESS = (t) => NO_MEETING(t) || t === "wardconf";
export async function addSustainingToNext(name, calling) {
  if (!name) return null;
  let d = await sundayForBusiness();
  for (let i = 0; i < 12; i++) {
    const type = meetings[d]?.type || defaultTypeFor(d);
    if (!NO_BUSINESS(type)) break;
    const nd = new Date(d + "T12:00:00"); nd.setDate(nd.getDate() + 7);
    d = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, "0")}-${String(nd.getDate()).padStart(2, "0")}`;
  }
  await patchMeetingFresh(d, (m) => {
    let wb = m.items.find((i) => i.kind === "wardBusiness");
    if (!wb) { wb = blankItem("wardBusiness"); insertCanonical(m.items, wb); }
    wb.sustainings = wb.sustainings || [];
    if (!wb.sustainings.some((x) => x.name === name && (x.calling || "") === (calling || ""))) wb.sustainings.push({ name, calling: calling || "" });
  });
  return d;
}

// Like patchMeeting, but reads the Sunday straight from Firestore first, so
// the Callings tab can call it even when this tab's live cache isn't loaded
// (a stale cache + full setDoc would wipe a planned Sunday).
async function patchMeetingFresh(date, mutate) {
  let cur = meetings[date];
  try {
    const snap = await getDoc(doc(db, "meetings", date));
    if (snap.exists()) cur = snap.data();
  } catch (e) { console.warn("[sacrament] fresh read", e); }
  const type = cur?.type || defaultTypeFor(date);
  const m = cur
    ? JSON.parse(JSON.stringify(cur))
    : { date, type, customType: "", theme: "", presiding: "", conducting: "", chorister: "", organist: "", items: defaultItems(type), notes: "" };
  if (!Array.isArray(m.items)) m.items = defaultItems(type);
  mutate(m);
  m.updatedAt = serverTimestamp();
  await setDoc(doc(db, "meetings", date), m);
  if (meetings[date]) meetings[date] = m;
  republish(m);
}

// The Sunday a new sustaining belongs to: the coming Sunday — but on a Sunday
// itself, once the sacrament meeting time (⚙ Settings) has passed, the next
// one. Reads the time fresh so the Callings tab gets it even with a cold cache.
export async function sundayForBusiness(now = new Date()) {
  let t = meetingTime;
  try {
    const snap = await getDoc(doc(db, "settings", "leadership"));
    if (snap.exists() && typeof snap.data().meetingTime === "string") { t = snap.data().meetingTime; meetingTime = t; }
  } catch { /* keep cached */ }
  const d = new Date(now);
  let iso = isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + ((7 - d.getDay()) % 7)));
  if (d.getDay() === 0 && /^\d{1,2}:\d{2}$/.test(t)) {
    const [h, m] = t.split(":").map(Number);
    if (d.getHours() * 60 + d.getMinutes() >= h * 60 + m) {
      const nx = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7);
      iso = isoOf(nx);
    }
  }
  return iso;
}

// Undo of the above: when a call falls through (moved back out of Calls to
// Sustain), pull that sustaining off every upcoming Sunday's Ward Business.
export async function removeSustaining(name, calling) {
  if (!name) return 0;
  const from = upcomingSunday();
  const same = (x) => x.name === name && (x.calling || "") === (calling || "");
  let n = 0;
  const snap = await getDocs(query(collection(db, "meetings"), where("date", ">=", from)));
  for (const ds of snap.docs) {
    const d = ds.id;
    if (d < from) continue;
    const wb = (ds.data()?.items || []).find((i) => i.kind === "wardBusiness");
    if (!wb || !(wb.sustainings || []).some(same)) continue;
    await patchMeetingFresh(d, (m) => {
      const w = m.items.find((i) => i.kind === "wardBusiness");
      if (w) w.sustainings = (w.sustainings || []).filter((x) => !same(x));
    });
    n++;
  }
  return n;
}

export function initSacrament() {
  if (started) return;
  started = true;
  const panel = document.getElementById("panel-sacrament");
  panel.innerHTML = `
    <div class="panel-head">
      <div>
        <h2>Sacrament Meeting</h2>
        <p class="panel-sub">Agenda, speakers, hymns, and prayers for each Sunday.</p>
      </div>
      <div style="display:flex;gap:.6rem;align-items:center;flex-wrap:wrap">
        <select id="sch-year-sel" class="chip chip-select" title="Year">
          ${[viewYear - 1, viewYear, viewYear + 1, viewYear + 2].map((y) => `<option value="${y}"${y === viewYear ? " selected" : ""}>${y}</option>`).join("")}
        </select>
        <div class="chips"><!-- 2026-12-13 — the Sheet view is back (rebuilt): one row per Sunday, for planning a whole year -->
          <button class="chip" data-view-mode="cards">Cards</button>
          <button class="chip" data-view-mode="table" title="One row per Sunday — plan the whole year">Sheet</button>
        </div>
        <button class="btn btn-sm" id="btn-fold-all" title="Fold every week down to its header, or open them all again">Fold all weeks</button>
        <button class="btn btn-sm" id="btn-toggle-past">Show previous Sundays</button>
        <button class="btn btn-sm" id="btn-rising" title="The year's Primary and youth speakers and prayers — for everyone or one group; Export sends it as a PDF, a JPEG or a link">Rising Generation Schedule</button>
        ${canDo("sacrament", "edit") ? `<button class="btn" id="btn-edit-bishopric">⚙ Settings</button>` : ""}
      </div>
    </div>
    <div id="sunday-list"></div>`;

  panel.querySelector("#btn-edit-bishopric")?.addEventListener("click", editBishopric);
  panel.querySelector("#btn-rising").addEventListener("click", openRisingGen);
  panel.querySelector("#btn-fold-all").addEventListener("click", () => {
    const dates = viewDates(), fold = dates.some((d) => !isWeekFolded(d)); // anything open → fold them all; all folded → open them all
    dates.forEach((d) => boxState.set(d + ":wk", fold));
    saveBoxState(); render();
  });
  panel.querySelector("#btn-toggle-past").addEventListener("click", () => {
    showPast = !showPast;
    render();
  });
  panel.querySelectorAll("[data-view-mode]").forEach((b) =>
    b.addEventListener("click", () => {
      viewMode = b.dataset.viewMode;
      try { localStorage.setItem("sw-sacview2", viewMode); } catch {}
      render();
    }));
  panel.querySelector("#sch-year-sel")?.addEventListener("change", (e) => {
    viewYear = Number(e.target.value);
    render();
  });

  loadBishopric();
  // the Birthdays tab and the program's back page ask this page which Sundays have no sacrament meeting
  onSnapshot(doc(db, "settings", "groups"), (snap) => {
    const people = (snap.exists() ? snap.data().people : null) || [];
    groupMap = new Map(); groupNames = new Map();
    people.forEach((x) => { if (x && x.n && GROUPS.some(([g]) => g === x.g)) { groupMap.set(groupKey(x.n), x.g); groupNames.set(groupKey(x.n), String(x.n).trim()); } });
    render();
    refreshRisingLinks();
  }, () => {});
  watchRisingLinks();
  watchActivities();
  onSnapshot(doc(db, "settings", "mainAnnouncements"), (snap) => { mainAnnList = (snap.exists() ? snap.data().list : null) || []; carryMainOver(); render(); }, () => {});
  watchMainBySunday(() => { render(); meetingWatchers.forEach((fn) => { try { fn(); } catch { /* a page that isn't drawn yet */ } }); });
  watchOrgAnnouncements(() => { render(); meetingWatchers.forEach((fn) => { try { fn(); } catch { /* a page that isn't drawn yet */ } }); }); // organization announcements — see program.js
  onSnapshot(collection(db, "users"), (qs) => {
    councilPeople = qs.docs.map((d) => d.data()).filter((u) => u.councilMember && !u.alias && !u.revoked && u.role !== "pending" && u.name);
  }, () => {});
  watchBirthdays();
  setNoMeeting((d) => NO_MEETING(meetings[d]?.type || defaultTypeFor(d)), (d) => typeLabel(meetings[d], d));
  onSnapshot(collection(db, "meetings"), (qs) => {
    meetings = {};
    qs.docs.forEach((d) => (meetings[d.id] = d.data()));
    render();
    meetingWatchers.forEach((fn) => { try { fn(); } catch (e) { console.warn("[sacrament] watcher", e); } });
    refreshRisingLinks(); // a shared Rising Generation link follows the plans
    if (pendingLink) { const d = pendingLink; pendingLink = null; if (meetings[d]) viewMeeting(d); else toast("That Sunday isn't planned yet"); }
  });
}
// For the Announcements page (2026-12-20): one Sunday's announcement lines, and saving them from there.
const meetingWatchers = [];
export const onMeetingsChange = (fn) => { meetingWatchers.push(fn); };
export function sundayAnnouncements(date) {
  const m = meetings[date], type = m?.type || defaultTypeFor(date);
  return { planned: !!m, noMeeting: NO_MEETING(type), label: typeLabel(m, date),
    lines: ((m?.items || []).find((i) => i.kind === "announcements")?.text || "").split("\n").map((x) => x.trim()).filter(Boolean) };
}
export const setSundayAnnouncements = (date, lines) => patchMeeting(date, (m) => {
  let it = m.items.find((i) => i.kind === "announcements");
  if (!it) { it = blankItem("announcements"); insertCanonical(m.items, it); }
  it.text = lines.map((x) => x.trim()).filter(Boolean).join("\n");
});

// A shared link (#sacrament/2026-09-20) opens that Sunday's readout after
// sign-in — as soon as the plans have arrived. (2026-09-19)
let pendingLink = null;
let focusExtraFor = null; // card date whose newest additional musical number should take focus after the next render (2026-10-11)
export function openMeetingLink(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return;
  if (Object.keys(meetings).length) { if (meetings[date]) viewMeeting(date); else toast("That Sunday isn't planned yet"); }
  else pendingLink = date;
}
export const meetingLink = (date) => `${location.origin}${location.pathname}#sacrament/${date}`;

// Plain-text agenda for texting (2026-09-19): one line per item, in order.
function agendaText(m, date) {
  const L = [];
  L.push(`${fmtDay(date, { year: true })} · ${typeLabel(m, date)}${m.theme ? ` · “${m.theme}”` : ""}`);
  if (NO_MEETING(m.type)) { L.push("No ward sacrament meeting."); return L.join("\n"); }
  if (m.presiding) L.push(`Presiding: ${m.presiding}`);
  if (condOf(m, date)) L.push(`Conducting: ${condOf(m, date)}`);
  if (m.chorister) L.push(`Music conductor: ${m.chorister}`);
  if (m.organist) L.push(`Organist: ${m.organist}`);
  if (m.prelude && (m.prelude.who || m.prelude.song)) L.push(`Prelude music: ${[m.prelude.who, m.prelude.song].filter(Boolean).join(" — ")}`);
  L.push("");
  (m.items || []).forEach((it) => {
    const k = it.kind;
    const label = k === "custom" ? (it.label || "Item") : k === "choir" && it.youth ? "Youth Choir" : (KINDS[k]?.label || k);
    if (k === "announcements") { const t = (it.text || "").trim(); if (t) L.push("Announcements:", ...t.split("\n").filter(Boolean).map((x) => "  • " + x.trim())); return; }
    if (k === "sacrament" || k === "blessing") { L.push("— Administration of the Sacrament —"); return; }
    if (k === "testimonies") { L.push("— Bearing of Testimonies —"); return; }
    if (HYMN_KINDS.includes(k)) { L.push(`${label}: ${[it.num ? "#" + it.num : "", it.title].filter(Boolean).join(" ") || "—"}${it.verses ? ` (${versesLabel(it.verses).toLowerCase()})` : ""}`); return; }
    if (SPEAKER_KINDS.includes(k)) {
      if (SONG_TYPE(m.type)) { // a program meeting: a talk (with its topic) or the slot's hymn
        if (it.none || (!it.name && !hasSong(it, m.type))) return;
        if (it.name) L.push(`${isTestimony(it, m.type) ? "Testimony" : label}: ${it.name}${slotKind(it, m.type) === "talk" && it.topic ? " — " + it.topic : ""}`);
        if (hasSong(it, m.type)) L.push("  " + songText(it, m.type)); return;
      }
      if (it.none || !it.name) return; L.push(`${label}: ${it.name}${it.topic ? " — " + it.topic : ""}`); return;
    }
    if (PRAYER_KINDS.includes(k)) { L.push(`${label}: ${it.name || "—"}${prayerOrg(it, date) && !it.name ? ` (${prayerOrg(it, date)})` : ""}`); return; }
    if (k === "musical") { L.push(`${label}: ${it.who || "—"}${it.hymn ? " — " + it.hymn : ""}${it.accompanist ? " (acc. " + it.accompanist + ")" : ""}`); return; }
    if (k === "choir") { L.push(`${label}: ${it.hymn || "—"}`); return; }
    if (k === "babyBlessing") { if (it.name) L.push(`Baby Blessing: ${it.name}${it.by ? " by " + it.by : ""}`); return; }
    if (k === "wardBusiness") {
      const parts = [...(it.sustainings || []).map((x) => `sustain ${x.name}${x.calling ? " — " + x.calling : ""}`), ...(it.releasings || []).map((x) => `release ${x.name}${x.calling ? " — " + x.calling : ""}`)];
      parts.push(...otherLines(it));
      if (parts.length) L.push("Ward Business:", ...parts.map((x) => "  • " + x));
      return;
    }
    if (k === "custom") L.push(`${label}: ${it.text || ""}`);
  });
  if (m.notes) L.push("", `Notes: ${m.notes}`);
  return L.join("\n");
}

// "Link" on the readout (2026-09-20): a public link to the PROGRAM for this
// Sunday — no PIN or sign-in needed to open it. The first click mints a
// random token, stores it on the plan and publishes a program-only snapshot
// to public/{token}; every later save republishes so the link stays current.
async function shareMeeting(date) {
  const m = meetings[date];
  if (!m) return;
  let token = m.shareToken;
  try {
    if (!token) {
      token = newShareToken();
      await patchMeeting(date, (mm) => { mm.shareToken = token; }); // patchMeeting republishes
    } else {
      await publishProgram(token, m, programCtx(date));
    }
  } catch (e) { toast("Couldn't publish the program: " + (e.code || e.message)); return; }
  const url = publicLink(token);
  const title = `Sacrament meeting program · ${fmtDay(date, { year: true })}`;
  const msg = `${title}\n${url}`;
  const canShare = typeof navigator.share === "function";
  const el = openModal(`
    <h3>Share the program · ${fmtDay(date, { year: true })}</h3>
    <p class="row-sub" style="margin:0 0 .6rem">Anyone with this link can open the program — no PIN or sign-in. It shows what the printed program shows (no ward business or notes) and updates whenever the plan is saved.</p>
    <label class="field"><span>Link</span>
      <div style="display:flex;gap:.4rem"><input id="sh-url" value="${esc(url)}" readonly style="flex:1"><button class="btn" id="sh-copy-url">Copy</button></div></label>
    <div class="modal-actions" style="flex-wrap:wrap;gap:.4rem">
      <div style="display:flex;gap:.4rem;flex-wrap:wrap">
        <a class="btn btn-primary" id="sh-sms" href="sms:?&body=${encodeURIComponent(msg)}">💬 Text it</a>
        ${canShare ? `<button class="btn" id="sh-share">📤 Share…</button>` : ""}
        <a class="btn" id="sh-open" href="${esc(url)}" target="_blank" rel="noopener">Open</a>
      </div>
      <div class="right"><button class="btn" id="sh-close">Close</button></div>
    </div>`);
  const copy = async (v, ok) => { try { await navigator.clipboard.writeText(v); toast(ok); } catch { toast("Select and copy the text"); } };
  el.querySelector("#sh-copy-url").addEventListener("click", () => copy(url, "Link copied"));
  el.querySelector("#sh-share")?.addEventListener("click", async () => {
    try { await navigator.share({ title, text: title, url }); } catch { /* cancelled */ }
  });
  el.querySelector("#sh-close").addEventListener("click", () => { closeModal(); viewMeeting(date); });
}

async function loadBishopric() {
  try {
    const snap = await getDoc(doc(db, "settings", "leadership"));
    if (snap.exists()) {
      const d = snap.data();
      if (Array.isArray(d.bishopric) && d.bishopric.length) bishopric = d.bishopric;
      if (d.conductRotation && Array.isArray(d.conductRotation.names)) conductRotation = { names: d.conductRotation.names, start: d.conductRotation.start || DEFAULT_ROTATION.start };
      if (Array.isArray(d.priests)) priests = d.priests;
      if (Array.isArray(d.organists)) organists = d.organists;
      if (Array.isArray(d.conductors)) conductors = d.conductors;
      if (Array.isArray(d.customHymns)) customHymns = d.customHymns;
      if (typeof d.meetingTime === "string") meetingTime = d.meetingTime;
      if (Array.isArray(d.blockedHymns)) blockedHymns = d.blockedHymns;
      if (Array.isArray(d.sacramentApproved)) sacramentApproved = d.sacramentApproved;
    } else if (canDo("sacrament", "edit")) {
      await setDoc(doc(db, "settings", "leadership"), { bishopric: DEFAULT_BISHOPRIC, priests: [], organists: [], conductors: [] });
    }
  } catch { /* keep defaults */ }
  await loadProgramSettings(); // printed-program logo + ward/stake names (2026-09-19)
  // live: the roster is edited on the Home Sacrament tab, so keep the 🏠 button in step (2026-09-13)
  if (!hbUnsub) {
    try {
      hbUnsub = onSnapshot(doc(db, "settings", "homebound"), (hb) => {
        homebound = hb.exists() && Array.isArray(hb.data().people) ? hb.data().people : [];
        render();
      }, () => {});
    } catch { /* no homebound list yet */ }
  }
  render();
}
let hbUnsub = null;

function editBishopric() {
  const nameRows = (cls, list) => list.map((n) =>
    `<div class="speaker-row"><input class="${cls}" value="${esc(n)}"><button class="btn btn-sm set-del" type="button">✕</button></div>`).join("");
  const el = openModal(`
    <h3>Settings</h3>
    <div class="mtg-sec-title">Sacrament meeting time</div>
    <p class="row-sub" style="margin:0 0 .5rem">When a call is moved to “Calls to Sustain” on a Sunday, it goes on <b>this</b> Sunday's Ward Business if the meeting hasn't started yet, otherwise on <b>next</b> Sunday's.</p>
    <div class="speaker-row"><input type="time" id="set-mtime" value="${esc(meetingTime)}" style="flex:0 0 9rem"><span class="row-sub">${meetingTime ? "" : "Not set — sustainings always go on the coming Sunday, even after the meeting."}</span></div>
    ${programSettingsSection()}
    <div class="mtg-sec-title" style="margin-top:1.1rem">Bishopric</div>
    <p class="row-sub" style="margin:0 0 .5rem">These names fill the Presiding and Conducting dropdowns.</p>
    <div id="bp-rows">${nameRows("bp-name", bishopric)}</div>
    <button class="btn btn-sm" id="bp-add" type="button">+ Add name</button>
    <div class="mtg-sec-title" style="margin-top:1.1rem">Conducting rotation</div>
    <p class="row-sub" style="margin:0 0 .5rem">Who conducts each month, in order — one person a month, then round again. A Sunday shows that month's person unless someone else is picked on it.</p>
    <div id="rot-rows">${nameRows("rot-name", conductRotation.names || [])}</div>
    <button class="btn btn-sm" id="rot-add" type="button">+ Add name</button>
    <div class="speaker-row" style="margin-top:.5rem"><span class="row-sub" style="flex:none">The first name conducts in</span><input type="month" id="rot-start" value="${esc(conductRotation.start || "")}" style="flex:0 0 11rem"></div>
    <div class="mtg-sec-title" style="margin-top:1.1rem">Priests</div>
    <p class="row-sub" style="margin:0 0 .5rem">These names fill the "Blessing the Sacrament" dropdowns.</p>
    <div id="pr-rows">${nameRows("pr-name", priests)}</div>
    <button class="btn btn-sm" id="pr-add" type="button">+ Add priest</button>
    <div class="mtg-sec-title" style="margin-top:1.1rem">Organists</div>
    <p class="row-sub" style="margin:0 0 .5rem">Suggested in the Organist field each week.</p>
    <div id="org-rows">${nameRows("org-name", organists)}</div>
    <button class="btn btn-sm" id="org-add" type="button">+ Add organist</button>
    <div class="mtg-sec-title" style="margin-top:1.1rem">Music Conductors</div>
    <p class="row-sub" style="margin:0 0 .5rem">Suggested in the Conductor field each week.</p>
    <div id="cond-rows">${nameRows("cond-name", conductors)}</div>
    <button class="btn btn-sm" id="cond-add" type="button">+ Add conductor</button>
    <div class="mtg-sec-title" style="margin-top:1.1rem">Custom hymns</div>
    <p class="row-sub" style="margin:0 0 .5rem">Both hymnbooks are built in. When the Church releases new hymns, add them here and they'll appear in every hymn dropdown.</p>
    <div id="ch-rows">${customHymns.map((h) => `
      <div class="speaker-row">
        <input class="ch-num" placeholder="#" inputmode="numeric" style="flex:0 0 5rem" value="${esc(h.num || "")}">
        <input class="ch-title" placeholder="Hymn title" value="${esc(h.title || "")}">
        <button class="btn btn-sm set-del" type="button">✕</button>
      </div>`).join("")}</div>
    <button class="btn btn-sm" id="ch-add" type="button">+ Add hymn</button>
    <div class="mtg-sec-title" style="margin-top:1.1rem">Hymn approvals</div>
    <p class="row-sub" style="margin:0 0 .5rem">Choose which hymns can be picked, and which are approved as sacrament hymns. (Save any changes above first — this opens a separate window.)</p>
    <button class="btn btn-sm" id="ch-manage" type="button">Manage hymn approvals…</button>
    <div class="modal-actions">
      <div class="right">
        <button class="btn" id="bp-cancel">Cancel</button>
        <button class="btn btn-primary" id="bp-save">Save</button>
      </div>
    </div>`);
  el.addEventListener("click", (e) => {
    if (e.target.classList.contains("set-del")) e.target.closest(".speaker-row").remove();
  });
  const addRow = (wrapId, cls) => el.querySelector(wrapId).insertAdjacentHTML("beforeend",
    `<div class="speaker-row"><input class="${cls}" value=""><button class="btn btn-sm set-del" type="button">✕</button></div>`);
  el.querySelector("#bp-add").addEventListener("click", () => addRow("#bp-rows", "bp-name"));
  el.querySelector("#pr-add").addEventListener("click", () => addRow("#pr-rows", "pr-name"));
  el.querySelector("#rot-add").addEventListener("click", () => addRow("#rot-rows", "rot-name"));
  el.querySelector("#org-add").addEventListener("click", () => addRow("#org-rows", "org-name"));
  el.querySelector("#cond-add").addEventListener("click", () => addRow("#cond-rows", "cond-name"));
  const saveProgram = wireProgramSettings(el);
  el.querySelector("#ch-add").addEventListener("click", () => el.querySelector("#ch-rows").insertAdjacentHTML("beforeend", `
      <div class="speaker-row">
        <input class="ch-num" placeholder="#" inputmode="numeric" style="flex:0 0 5rem">
        <input class="ch-title" placeholder="Hymn title">
        <button class="btn btn-sm set-del" type="button">✕</button>
      </div>`));
  el.querySelector("#ch-manage").addEventListener("click", () => { closeModal(); hymnApprovalModal(); });
  el.querySelector("#bp-cancel").addEventListener("click", closeModal);
  el.querySelector("#bp-save").addEventListener("click", async () => {
    const collect = (cls) => [...el.querySelectorAll("." + cls)].map((i) => i.value.trim()).filter(Boolean);
    const names = collect("bp-name");
    if (!names.length) { toast("Add at least one bishopric name"); return; }
    const priestNames = collect("pr-name");
    const organistNames = collect("org-name");
    const conductorNames = collect("cond-name");
    const rotation = { names: collect("rot-name"), start: el.querySelector("#rot-start").value || conductRotation.start || DEFAULT_ROTATION.start };
    const hymnRows = [...el.querySelectorAll("#ch-rows .speaker-row")].map((row) => ({
      num: row.querySelector(".ch-num").value.trim(),
      title: row.querySelector(".ch-title").value.trim(),
    })).filter((h) => h.num || h.title);
    // homebound roster is managed on the Home Sacrament tab (moved out of Settings 2026-09-13)
    const mtime = el.querySelector("#set-mtime").value || "";
    try {
      await saveProgram();
      // merge: the hymn-approvals manager keeps blockedHymns/sacramentApproved on this same doc (2026-09-13)
      await setDoc(doc(db, "settings", "leadership"),
        { bishopric: names, priests: priestNames, organists: organistNames, conductors: conductorNames, customHymns: hymnRows, meetingTime: mtime, conductRotation: rotation }, { merge: true });
      conductRotation = rotation;
      meetingTime = mtime;
      bishopric = names;
      priests = priestNames;
      organists = organistNames;
      conductors = conductorNames;
      customHymns = hymnRows;
      closeModal(); toast("Settings saved"); render();
    } catch (err) { toast("Couldn't save: " + (err.code || err.message)); }
  });
}

// ---- Hymn approvals manager: block hymns from the pickers, mark sacrament-approved ----
function hymnApprovalModal() {
  const blocked = new Set(blockedHymns.map(String));
  const sacSet = new Set(sacramentApproved.map(String));
  const cat = hymnCatalog();

  const rowHtml = (h) => `
    <div class="ha-row${blocked.has(h.num) ? " ha-blocked" : ""}" data-num="${esc(h.num)}" data-search="${esc((h.num + " " + h.title).toLowerCase())}">
      <span class="ha-name">${esc(h.num)}. ${esc(h.title)}</span>
      <button class="chip ha-sac ${sacSet.has(h.num) ? "active" : ""}" type="button" title="Approved as a sacrament hymn">Sacrament</button>
      <button class="chip ha-appr ${blocked.has(h.num) ? "" : "active"}" type="button" title="Approved for selection">Approved</button>
    </div>`;

  const el = openModal(`
    <h3>Hymn approvals</h3>
    <p class="row-sub" style="margin:.2rem 0 .6rem">
      Un-approve a hymn to keep it listed here but out of every picker.
      Mark hymns <b>Sacrament</b> to control what's suggested for the sacrament hymn
      (if none are marked, all approved hymns are suggested).
    </p>
    <input id="ha-search" placeholder="Search by number or title…" autocomplete="off"
      style="width:100%;font:inherit;padding:.45rem .6rem;border:1px solid var(--line);border-radius:8px;margin-bottom:.5rem">
    <div class="chips" id="ha-filters" style="margin-bottom:.5rem">
      <button class="chip active" data-f="all" type="button">All</button>
      <button class="chip" data-f="sac" type="button">Sacrament</button>
      <button class="chip" data-f="blocked" type="button">Not approved</button>
    </div>
    <div id="ha-list" style="max-height:52vh;overflow-y:auto;border:1px solid var(--line);border-radius:8px;padding:.2rem .5rem">
      ${cat.map(rowHtml).join("")}
    </div>
    <div class="modal-actions">
      <div class="right">
        <button class="btn" id="ha-cancel">Cancel</button>
        <button class="btn btn-primary" id="ha-save">Save</button>
      </div>
    </div>`);
  el.classList.add("modal-wide");

  let filter = "all";
  const applyFilter = () => {
    const q = el.querySelector("#ha-search").value.trim().toLowerCase();
    el.querySelectorAll(".ha-row").forEach((row) => {
      const num = row.dataset.num;
      const matchesQ = !q || row.dataset.search.includes(q);
      const matchesF = filter === "all"
        || (filter === "sac" && sacSet.has(num))
        || (filter === "blocked" && blocked.has(num));
      row.style.display = matchesQ && matchesF ? "" : "none";
    });
  };
  el.querySelector("#ha-search").addEventListener("input", applyFilter);
  el.querySelector("#ha-filters").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    filter = chip.dataset.f;
    el.querySelectorAll("#ha-filters .chip").forEach((c) => c.classList.toggle("active", c === chip));
    applyFilter();
  });

  el.querySelector("#ha-list").addEventListener("click", (e) => {
    const row = e.target.closest(".ha-row");
    if (!row) return;
    const num = row.dataset.num;
    if (e.target.classList.contains("ha-sac")) {
      sacSet.has(num) ? sacSet.delete(num) : sacSet.add(num);
      e.target.classList.toggle("active", sacSet.has(num));
    } else if (e.target.classList.contains("ha-appr")) {
      blocked.has(num) ? blocked.delete(num) : blocked.add(num);
      e.target.classList.toggle("active", !blocked.has(num));
      row.classList.toggle("ha-blocked", blocked.has(num));
    }
  });

  el.querySelector("#ha-cancel").addEventListener("click", closeModal);
  el.querySelector("#ha-save").addEventListener("click", async () => {
    try {
      await setDoc(doc(db, "settings", "leadership"),
        { blockedHymns: [...blocked], sacramentApproved: [...sacSet] }, { merge: true });
      blockedHymns = [...blocked];
      sacramentApproved = [...sacSet];
      closeModal(); toast("Hymn approvals saved"); render();
    } catch (err) { toast("Couldn't save: " + (err.code || err.message)); }
  });
}

// datalist suggestions for the Organist / music Conductor inputs (cards, table, editor)
function musicDatalists() {
  return `
    <datalist id="dl-organists">${organists.map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
    <datalist id="dl-conductors">${conductors.map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>`;
}

// ---- Sunday helpers ----
const isoOf = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// today if it's Sunday (until 2:00 pm, when church is over — then the following Sunday), otherwise the next
// Sunday — past Sundays never lead the page
const upcomingSunday = () => comingSundayISO();

// every Sunday of a year; pass fromISO to start at that date instead of Jan 1
function sundaysOfYear(year, fromISO) {
  const out = [];
  const d = new Date(year, 0, 1, 12);
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  while (d.getFullYear() === year) {
    const iso = isoOf(d);
    if (!fromISO || iso >= fromISO) out.push(iso);
    d.setDate(d.getDate() + 7);
  }
  return out;
}

// small Ward Business pill for the table's Conducting cell: grey when empty,
// colored + summarized when there's content; click opens the quick editor.
// "Other business" is one item per line (Jordan 10/25); older text with "- " bullets reads the same way
const otherLines = (it) => String(it?.other || "").split("\n").map((l) => l.replace(/^\s*[-•]\s*/, "").trim()).filter(Boolean);
function wbPillHtml(m, date, canEdit) {
  const items = itemsFor(m, date).filter((i) => i.kind === "wardBusiness");
  const susCount = items.reduce((a, b) => a + (b.sustainings?.length || 0), 0);
  const relCount = items.reduce((a, b) => a + (b.releasings?.length || 0), 0);
  const other = items.some((b) => (b.other || "").trim());
  const has = susCount || relCount || other;
  const parts = [];
  if (susCount) parts.push(`${susCount} sus`);
  if (relCount) parts.push(`${relCount} rel`);
  if (other) parts.push("other");
  const cls = has ? "wb-pill wb-has" : "wb-pill";
  const clickAttr = canEdit ? ` data-date="${date}" data-qe='{"t":"wb"}'` : "";
  return `<span class="${cls}${canEdit ? " st-click" : ""}"${clickAttr} title="Ward Business">${has ? "📋 " + parts.join(" · ") : "Ward Business"}</span>`;
}

// same idea for announcements: grey when none, colored + summarized when present
function annPillHtml(m, date, canEdit) {
  const text = itemsFor(m, date).find((i) => i.kind === "announcements")?.text || "";
  const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
  const has = lines.length > 0;
  const cls = has ? "wb-pill ann-has" : "wb-pill";
  const clickAttr = canEdit ? ` data-date="${date}" data-qe='{"t":"announce"}'` : "";
  const title = has ? esc(lines.map((l) => "• " + l).join("\n").slice(0, 160)) : "Announcements";
  return `<span class="${cls}${canEdit ? " st-click" : ""}"${clickAttr} title="${title}">${has ? `📣 ${lines.length} announcement${lines.length > 1 ? "s" : ""}` : "Announcements"}</span>`;
}

function typeLabel(m, date) {
  const t = m?.type || defaultTypeFor(date);
  if (t === "other" && m?.customType) return m.customType;
  return MEETING_TYPES.find(([k]) => k === t)?.[1] || t;
}

function itemsFor(m, date) {
  return m?.items ?? defaultItems(m?.type || defaultTypeFor(date));
}

// High Council Sundays (2026-09-27): wherever a theme says "High Council",
// those words link to the stake's high-council speaking page.
const HC_URL = "https://www.stgeorgeeast.org/hc-speaking";
function themeHtml(theme) {
  const t = String(theme || "");
  const m = /high\s+council/i.exec(t);
  if (!m) return esc(t);
  // the theme itself is the link to the stake's speaking page — plain bold text, no arrow (Jordan 10/22)
  return `<a class="hc-link" href="${HC_URL}" target="_blank" rel="noopener" title="Who's speaking — high council assignments on stgeorgeeast.org">${esc(t)}</a>`;
}

// ---- Quick status chips ----
function statusChips(m, date) {
  const type = m?.type || defaultTypeFor(date);
  if (NO_MEETING(type)) return "";
  const items = itemsFor(m, date);
  const planned = !!m;
  const can = canDo("sacrament", "edit");
  const of = (k) => items.filter((i) => i.kind === k);
  // no name -> grey/red (unassigned); name but not confirmed -> yellow "pending";
  // name + confirmed -> green with a checkmark and a "confirmed by" tooltip.
  // qe -> pill is clickable for quick inline assignment
  const chip = (label, name, qe, confirmed, confirmedBy, org, sub, confirmTarget, extra) => {
    const hasName = !!name;
    const cls = !hasName ? (planned ? "st-miss" : "st-off") : confirmed ? "st-ok" : "st-pending";
    const clickable = qe && can;
    const title = hasName && confirmed && confirmedBy ? `Confirmed by ${confirmedBy}` : clickable ? "Click to assign" : "";
    // pending: an outline circle that confirms on the spot (bishopric only);
    // clicking anywhere else on the pill still opens the editor
    const iconHtml = hasName && confirmed
      ? `<span class="st-icon${can && confirmTarget ? " st-confirm-dot" : ""}"${can && confirmTarget ? ` data-confirm='${JSON.stringify(confirmTarget)}' title="Confirmed — click if this still needs confirming"` : ""}>✓</span>`
      : hasName
      ? `<span class="st-icon st-unconf${can && confirmTarget ? " st-confirm-dot" : ""}"${can && confirmTarget ? ` data-confirm='${JSON.stringify(confirmTarget)}' title="Not confirmed yet — click once it's confirmed"` : " title=\"Not confirmed yet\""}>!</span>`
      : `<span class="st-icon">○</span>`;
    const orgBadge = org ? `<span class="st-org org-${org.toLowerCase().replace(/[^a-z]+/g, "-")}" title="${esc(org)}">${esc(ORG_ABBR[org] || org)}</span>` : "";
    const subLine = hasName && sub ? `<span class="st-sub">${esc(sub)}</span>` : "";
    // icon rides with the name (not the headline) so the title centers cleanly
    const dragAttr = can && confirmTarget && (confirmTarget.k === "musical" || confirmTarget.k === "choir") ? ` draggable="true" data-drag='${JSON.stringify({ k: confirmTarget.k, o: 0 })}'` : "";
    return `<span class="st ${cls}${clickable ? " st-click" : ""}${dragAttr ? " st-drag" : ""}"${clickable ? ` data-qe='${JSON.stringify(qe)}'` : ""}${title ? ` title="${esc(title)}"` : ""}${dragAttr}><span class="st-head">${label}</span>${hasName ? `<span class="st-name">${esc(name)} ${iconHtml}</span>` : ""}${subLine}${extra || ""}${orgBadge}</span>`;
  };

  // Hymns pill counts only actual hymn slots; the musical/choir slot gets its own pill
  // Hymns pill = only the fixed hymns; the intermediate slot is its own pill
  const hymnItems = items.filter((i) => HYMN_KINDS.includes(i.kind) && i.kind !== "intermediateHymn");
  const slotInterHymn = items.find((i) => i.kind === "intermediateHymn");
  const slotMusical = items.find((i) => i.kind === "musical" && !i.extra);
  const extraMus = items.filter(isExtraMus); // additional special musical numbers (2026-10-11)
  const slotChoir = items.find((i) => i.kind === "choir");
  const inv = of("invocation")[0];
  const ben = of("benediction")[0];

  // combined pill: a headline plus one line per slot, each line with its own
  // click-to-confirm dot. Green when every slot is named AND confirmed,
  // yellow once anything is named, red/grey when empty.
  // lines marked "none" (no speaker planned this week) don't count as
  // missing: a pill of all-none goes grey, and the rest can still go green
  // 2026-09-20 (Jordan) — green only when EVERY slot is filled AND confirmed;
  // amber while any slot is still empty or anyone is unconfirmed; red when
  // nobody is named at all.
  const chipCls = (lines) => {
    const real = lines.filter((l) => !l.none);
    const named = real.filter((l) => l.name || l.songOnly); // Music Meeting: a hymn with no speaker is a filled slot
    const allConfirmed = named.length === real.length && named.every((l) => l.confirmed);
    return real.length === 0 ? "st-off" : named.length === 0 ? (planned ? "st-miss" : "st-off") : allConfirmed ? "st-ok" : "st-pending";
  };
  const chipBody = (lines) => lines.map((l) => {
      if (l.none) {
        const editAttr = l.inlineEdit && can ? ` data-ed='${JSON.stringify(l.inlineEdit)}' title="Click to type here"` : "";
        const dragAttrN = can && l.k && DRAG_KINDS.has(l.k) ? ` draggable="true" data-drag='${JSON.stringify({ k: l.k, o: l.o })}'` : "";
        return `<span class="st-line${dragAttrN ? " st-drag" : ""}"${editAttr}${dragAttrN}><span class="st-li-ic"></span><span class="st-li-tag">${esc(l.tag)}:</span> <span class="st-li-name st-none">none</span></span>`;
      }
      // "light" lines (hymns) skip the icon column entirely — left-flush
      // tags and wrapping names buy room for long hymn titles
      const dot = l.light
        ? ""
        : l.name && l.confirmed
        ? `<span class="st-li-ic${can ? " st-confirm-dot" : ""}"${can ? ` data-confirm='${JSON.stringify({ k: l.k, o: l.o })}'` : ""} title="Confirmed${can ? " — click if this still needs confirming" : ""}">✓</span>`
        : l.name
        ? `<span class="st-li-ic st-unconf${can ? " st-confirm-dot" : ""}"${can ? ` data-confirm='${JSON.stringify({ k: l.k, o: l.o })}'` : ""} title="Not confirmed yet${can ? " — click once it's confirmed" : ""}">!</span>`
        : `<span class="st-li-ic"></span>`;
      const orgTag = l.org && !l.name ? ` <span class="st-li-org">${esc(ORG_ABBR[l.org] || l.org)}</span>` : ""; // org badge only while the slot is still unfilled (2026-09-13)
      // inlineEdit lines edit in place on click instead of opening the popup
      const editAttr = l.inlineEdit && can ? ` data-ed='${JSON.stringify(l.inlineEdit)}' title="Click to type here"` : "";
      // 2026-09-13 — assignment lines are draggable between Sundays (and slots): drop on a like slot to swap
      const dragAttr = can && l.k && DRAG_KINDS.has(l.k) ? ` draggable="true" data-drag='${JSON.stringify({ k: l.k, o: l.o })}'` : "";
      // speakers get a small "topic" button on the right: shows the topic on hover, click to add / change it
      const topicBtn = l.songable ? `<span class="st-topic st-song${l.songTip ? " has" : ""}" data-topic='${JSON.stringify({ k: l.k, o: l.o })}' title="${l.songTip ? esc(l.songTip) + (can ? " — click to change" : "") : (can ? "Add a topic, or the hymn or musical number for this slot" : "Nothing here yet")}">${esc(l.songLabel)}</span>`
        : l.topicable ? `<span class="st-topic${l.topic ? " has" : ""}" data-topic='${JSON.stringify({ k: l.k, o: l.o })}' title="${l.topic ? esc(l.topic) + (can ? " — click to change" : "") : (can ? "Add a topic" : "No topic yet")}">topic</span>` : "";
      return `<span class="st-line${l.light ? " st-line-light" : ""}${dragAttr ? " st-drag" : ""}${l.name && !l.confirmed && !l.light ? " st-li-unconf" : ""}"${editAttr}${dragAttr}><span class="st-li-tag">${esc(l.tag)}:</span> <span class="st-li-name${l.light ? " st-li-light" : ""}${l.nameHtml ? " st-li-hymn" : ""}">${l.nameHtml || (l.name ? esc(l.name) : "—")}</span>${l.roleTag ? `<span class="st-li-role" title="Prints as Testimony on the program">${esc(l.roleTag)}</span>` : ""}${orgTag}${topicBtn}${l.light ? "" : dot}</span>`;
    }).join("");
  const groupChip = (label, qe, lines, subhead, footer) => {
    const cls = chipCls(lines), body = chipBody(lines);
    // no icon in the headline — the title stays cleanly centered; state
    // lives in the pill color and the per-line marks
    const sh = subhead ? (typeof subhead === "string" ? { html: subhead, attrs: "" } : subhead) : null;
    const shHtml = sh ? `<span class="st-subhead${sh.cls ? " " + sh.cls : ""}"${sh.attrs}>${sh.html}</span>` : "";
    return `<span class="st st-group ${cls}${can ? " st-click" : ""}"${can ? ` data-qe='${JSON.stringify(qe)}' title="Click to edit"` : ""}><span class="st-head">${label}</span>${shHtml}${body}${footer || ""}</span>`;
  };

  // one box, several sections that each carry their own red / amber / green (2026-10-18) — the Other Music pattern
  const splitChip = (label, qe, sections) => `<span class="st st-group st-split st-split-spk${can ? " st-click" : ""}"${can ? ` data-qe='${JSON.stringify(qe)}' title="Click to edit"` : ""}><span class="st-head">${label}</span>${sections.map((sec) => `<span class="st-sec ${chipCls(sec.lines)}"><span class="st-prelude-lbl st-sub-lbl">${esc(sec.label)}</span>${chipBody(sec.lines)}${sec.footer || ""}</span>`).join("")}</span>`;
  const spkLines = (kind, tagFn) => of(kind).map((it, i) => ({
    tag: tagFn(it, i), name: it.name, confirmed: isConf(it), confirmedBy: it.confirmedBy, k: kind, o: i,
    topic: it.topic || "", topicable: !!it.name, // 2026-09-13 — topic button once there's a speaker
    // Music Meeting: a hymn pill instead — on every slot, since a hymn can stand without a speaker
    songOnly: SONG_TYPE(type) && !it.name && hasSong(it, type),
    roleTag: isTestimony(it, type) ? "testimony" : "",
    songable: SONG_TYPE(type) && !it.none,
    songTip: !SONG_TYPE(type) ? "" : slotKind(it, type) === "talk" ? (it.topic ? "Topic: " + it.topic : "") : songText(it, type),
    songLabel: slotKind(it, type) === "talk" ? (it.topic || type !== "music" ? "topic" : "hymn") : !hasSong(it, type) ? "hymn" : songOf(it, type).kind === "musical" ? "♪ musical" : (songOf(it, type).num ? "#" + songOf(it, type).num : "hymn"),
    none: !!it.none,
    inlineEdit: { t: "name", k: kind, o: i },
  }));
  const adultSpk = of("speaker");

  // hymn lines: a filled hymn counts as "confirmed" so the line gets a ✓
  // and the pill turns green once all three are chosen
  const HYMN_TAGS = { openingHymn: "Opening Hymn", sacramentHymn: "Sacrament Hymn", closingHymn: "Closing Hymn" };
  const chips = [
    groupChip("Prayers", { t: "prayers" }, [
      { tag: "Open", name: inv?.name, org: prayerOrg(inv, date), confirmed: isConf(inv), confirmedBy: inv?.confirmedBy, k: "invocation", o: 0, inlineEdit: { t: "name", k: "invocation", o: 0 } },
      { tag: "Closing", name: ben?.name, org: prayerOrg(ben, date), confirmed: isConf(ben), confirmedBy: ben?.confirmedBy, k: "benediction", o: 0, inlineEdit: { t: "name", k: "benediction", o: 0 } },
    ]),
    groupChip("Hymns", { t: "h" }, hymnItems.map((h) => ({
      tag: HYMN_TAGS[h.kind] || KINDS[h.kind]?.label || h.kind,
      name: [h.num ? "#" + h.num : "", h.title].filter(Boolean).join(" | ") + (h.verses && (h.num || h.title) ? ` · ${versesShort(h.verses)}` : ""),
      // number · bar · title: the bar spans a wrapped title and the number sits centred beside it (2026-10-11); verses under the title (2026-12-26)
      nameHtml: h.num && h.title ? `<span class="hymn-num">#${esc(h.num)}</span><span class="hymn-bar"></span><span class="hymn-title">${esc(h.title)}${h.verses ? `<span class="hymn-vs">${esc(versesShort(h.verses))}</span>` : ""}</span>` : "",
      confirmed: !!(h.num || h.title),
      light: true, // hymn titles stay unbolded so more of the name fits
      inlineEdit: { t: "hymn", k: h.kind, o: 0 },
    })), {
      // two separate pills, sized like the hymn lines (2026-09-13)
      cls: "st-music",
      html: `<span class="st-music-pill"><span class="st-li-tag">Organ:</span><span class="st-li-name">${esc(m?.organist || "—")}</span></span>` +
            `<span class="st-music-pill"><span class="st-li-tag">Conduct:</span><span class="st-li-name">${esc(m?.chorister || "—")}</span></span>`,
      attrs: can ? ` data-musiced title="Click to set organist & conductor"` : "",
    }),
  ];

  // Intermediate slot: its own pill right after Hymns, with its own editor
  // (Hymn / Special Musical # / Choir toggle lives there).
  // where the music number sits relative to the adult speakers (small subtext)
  const posLabel = (slotIdx) => {
    const anchors = speakerAnchors(items);
    if (slotIdx < 0 || !anchors.length) return "";
    const before = anchors.filter((a) => a.idx < slotIdx).length;
    return before === 0 ? "before the speakers" : `after ${anchors[before - 1].label}`;
  };
  const slotPos = posLabel(mainSlotIdx(items));
  // 2026-09-13 — placement ("after speaker 3") is its own pill; click to move the slot
  // (data-po = which musical number, for the additional ones)
  const placePillFor = (pos, o) => pos && planned ? `<span class="st-place${can ? " st-click" : ""}"${can ? ` data-place="1"${o != null ? ` data-po="${o}"` : ""} title="Click to change where it falls in the program"` : ""}>${esc(pos)}</span>` : "";
  const placePill = placePillFor(slotPos);
  // 2026-09-20 — a Sunday can drop the Music Number box and/or the Youth
  // Speakers box entirely (m.hide.music / m.hide.youth); a small dashed chip
  // at the end of the row brings one back.
  const hide = (m && m.hide) || {};
  // Prelude music (2026-10-04): who is playing / singing before the meeting, and the piece.
  // Lives in the Music Number box; on a Sunday without that box it gets a small pill of its own.
  const prelude = (m && m.prelude) || {};
  const hasPrelude = !!(prelude.who || prelude.song);
  const preludeBlock = can
    ? `<span class="st-prelude"><span class="st-prelude-lbl">Prelude music</span>
        <span class="st-music-field st-music-labelled"><span class="st-li-tag">Who:</span><textarea class="st-in-title st-music-in st-music-ta" data-prelude="who" placeholder="person or group" rows="1" autocomplete="off">${esc(prelude.who || "")}</textarea></span>
        <span class="st-music-field st-music-labelled"><span class="st-li-tag">Hymn:</span><textarea class="st-in-title st-music-in st-music-ta" data-prelude="song" placeholder="song or piece" rows="1" autocomplete="off">${esc(prelude.song || "")}</textarea></span>
      </span>`
    : hasPrelude ? `<span class="st-prelude"><span class="st-prelude-lbl">Prelude music</span><span class="st-prelude-ro"><b>${esc(prelude.who || "")}</b>${prelude.who && prelude.song ? " — " : ""}${esc(prelude.song || "")}</span></span>` : "";
  let preludeShown = false;
  const xBtn = (key, what) => can ? `<span class="st-x" data-hide="${key}" title="Remove the ${what} box from this Sunday">✕</span>` : "";
  if (hide.music) {
    // nothing — restore chip added below
  } else if (can && type !== "fast") {
    // 2026-09-19 — editors get the type + detail right on the pill (no popup):
    // a type select, one field for the detail, and the placement pill.
    // Clicking the "Music Number" headline still opens the full editor.
    const mode = interModeOf(items);
    const slotIt = slotChoir || slotMusical || slotInterHymn || null;
    const detail = mode === "musical" ? (slotMusical.who || "")
      : mode === "hymn" ? hymnCombo(slotInterHymn.num, slotInterHymn.title)
      : mode === "choir" || mode === "youthChoir" ? (slotChoir.hymn || "") : "";
    const filled = mode === "hymn" ? !!(slotInterHymn.num || slotInterHymn.title) : !!detail;
    const cls = mode === "none" ? "st-off" : !filled ? (planned ? "st-miss" : "st-off") : (slotIt && slotIt.kind !== "intermediateHymn" && !isConf(slotIt)) ? "st-pending" : "st-ok";
    const dragK = mode === "musical" ? "musical" : (mode === "choir" || mode === "youthChoir") ? "choir" : "";
    const dragAttr = dragK && filled ? ` draggable="true" data-drag='${JSON.stringify({ k: dragK, o: 0 })}'` : "";
    // each part is its own labelled pill — Who: / Hymn: — like the Hymns box (2026-10-11)
    const pill = (label, inner) => `<span class="st-music-field st-music-labelled"><span class="st-li-tag">${label}</span>${inner}</span>`;
    const field = mode === "none" ? ""
      : mode === "hymn"
      ? pill("Who:", `<span class="st-music-in st-music-ro">Congregation</span>`)
        + pill("Hymn:", `<input class="st-in-title st-music-in hymn-combo" data-mfield="hymn" list="dl-hymn-all" placeholder="number or title…" autocomplete="off" value="${esc(detail)}">`)
      : mode === "musical"
      ? pill("Who:", `<textarea class="st-in-title st-music-in st-music-ta" data-mfield="musical" placeholder="person or group" rows="1" autocomplete="off">${esc(detail)}</textarea>`)
        + pill("Hymn:", `<textarea class="st-in-title st-music-in st-music-ta" data-mfield="musicalHymn" placeholder="song or piece" rows="1" autocomplete="off">${esc(slotMusical.hymn || "")}</textarea>`)
      : pill("Who:", `<span class="st-music-in st-music-ro">${mode === "youthChoir" ? "Youth Choir" : "Choir"}</span>`) // the choir named by the type above
        + pill("Hymn:", `<textarea class="st-in-title st-music-in st-music-ta" data-mfield="${mode}" placeholder="song or piece" rows="1" autocomplete="off">${esc(detail)}</textarea>`); // wraps onto a 2nd line (2026-09-20)
    const conf = slotIt && slotIt.kind !== "intermediateHymn" && filled
      ? `<span class="st-li-ic st-confirm-dot${isConf(slotIt) ? "" : " st-unconf"}" data-confirm='${JSON.stringify({ k: slotIt.kind, o: 0 })}' title="${isConf(slotIt) ? "Confirmed — click if this still needs confirming" : "Not confirmed yet — click once it's confirmed"}">${isConf(slotIt) ? "✓" : "!"}</span>`
      : "";
    // one box, two parts that colour on their own (2026-10-04): prelude is green once it has
    // something in it (grey when empty — it's optional); the musical number keeps its red / amber / green
    // additional special musical numbers, each its own section with Who: / Hymn:, a confirm dot,
    // its own placement pill and a ✕; "+ musical number" at the bottom adds one (2026-10-11)
    const musTotal = (mode === "musical" ? 1 : 0) + extraMus.length;
    const mainLbl = mode === "musical" && musTotal > 1 ? "Special Musical Number 1" : "Special Musical Number";
    const extrasHtml = extraMus.map((ex, i) => {
      const o = musO(items, ex);
      const filledX = !!(ex.who || ex.hymn);
      const clsX = !filledX ? (planned ? "st-miss" : "st-off") : !isConf(ex) ? "st-pending" : "st-ok";
      const lbl = musTotal > 1 ? `Special Musical Number ${i + 1 + (mode === "musical" ? 1 : 0)}` : "Special Musical Number";
      const dragX = filledX ? ` draggable="true" data-drag='${JSON.stringify({ k: "musical", o })}'` : "";
      const confX = filledX
        ? `<span class="st-music-conf"><span class="st-li-ic st-confirm-dot${isConf(ex) ? "" : " st-unconf"}" data-confirm='${JSON.stringify({ k: "musical", o })}' title="${isConf(ex) ? "Confirmed — click if this still needs confirming" : "Not confirmed yet — click once it's confirmed"}">${isConf(ex) ? "✓" : "!"}</span></span>`
        : "";
      return `<span class="st-sec st-sec-main st-sec-extra ${clsX}${dragX ? " st-drag" : ""}"${dragX}>
        <span class="st-x st-x-extra" data-rmmus="${o}" title="Remove this musical number">✕</span>
        <span class="st-prelude-lbl st-sub-lbl">${lbl}</span>
        <span class="st-music-fields">${pill("Who:", `<textarea class="st-in-title st-music-in st-music-ta" data-xmus="who" data-o="${o}" placeholder="person or group" rows="1" autocomplete="off">${esc(ex.who || "")}</textarea>`)}${pill("Hymn:", `<textarea class="st-in-title st-music-in st-music-ta" data-xmus="hymn" data-o="${o}" placeholder="song or piece" rows="1" autocomplete="off">${esc(ex.hymn || "")}</textarea>`)}${confX}</span>
        ${placePillFor(posLabel(items.indexOf(ex)), o)}
      </span>`;
    }).join("");
    const addMus = `<span class="st-sec st-sec-add"><span class="st-add-row"><span class="st-add" data-addmus="1" title="Add another special musical number">+ musical number</span></span></span>`;
    chips.push(`<span class="st st-inter st-split">
      <span class="st-head st-click" data-qe='{"t":"inter"}' title="Click for the full editor">Other Music${xBtn("music", "Other Music")}</span>
      <span class="st-sec ${hasPrelude ? "st-ok" : "st-off"}">${preludeBlock}</span>
      <span class="st-sec st-sec-main ${cls}${dragAttr ? " st-drag" : ""}"${dragAttr}>
      <span class="st-prelude-lbl st-sub-lbl">${mainLbl}</span>
      <select class="st-mtype" data-mtype title="Type"><option value="none"${mode === "none" ? " selected" : ""}>— none —</option>${INTER_MODES.map(([k, l]) => `<option value="${k}"${mode === k ? " selected" : ""}>${l}</option>`).join("")}</select>
      ${field ? `<span class="st-music-fields">${field}${conf ? `<span class="st-music-conf">${conf}</span>` : ""}</span>` : ""}
      ${placePill}
      </span>
      ${extrasHtml}
      ${addMus}
    </span>`);
    preludeShown = true;
  } else if (slotMusical) {
    chips.push(chip("Other Music", slotMusical.who, { t: "inter" }, isConf(slotMusical), slotMusical.confirmedBy, null, slotMusical.hymn || "", { k: "musical", o: 0 }, placePill));
  } else if (slotChoir) {
    chips.push(chip("Other Music", slotChoir.youth ? "Youth Choir" : "Choir", { t: "inter" }, isConf(slotChoir), slotChoir.confirmedBy, null, slotChoir.hymn || "", { k: "choir", o: 0 }, placePill));
  } else if (slotInterHymn) {
    const hymnVal = [slotInterHymn.num ? "#" + slotInterHymn.num : "", slotInterHymn.title].filter(Boolean).join(" | ");
    chips.push(chip("Other Music", hymnVal, { t: "inter" }, true, null, null, "", null, placePill));
  } else if (type !== "fast") {
    // Fast & Testimony has no intermediate slot — skip the empty pill there
    chips.push(`<span class="st st-off${can ? " st-click" : ""}"${can ? ` data-qe='{"t":"inter"}' title="Click to add"` : ""}><span class="st-head">Other Music</span></span>`);
  }

  // additional musical numbers for viewers (and on Sundays without the editable box): one chip each (2026-10-11)
  if (!preludeShown && !hide.music) extraMus.forEach((ex) => {
    const o = musO(items, ex);
    chips.push(chip("Special Musical Number", ex.who, { k: "musical", o }, isConf(ex), ex.confirmedBy, null, ex.hymn || "", { k: "musical", o }, placePillFor(posLabel(items.indexOf(ex)), o)));
  });
  // no Music Number box this Sunday (fast Sunday, removed, or a read-only viewer): prelude gets its own pill
  if (!preludeShown && preludeBlock && !NO_MEETING(type)) {
    chips.push(`<span class="st st-inter st-prelude-only ${hasPrelude ? "st-ok" : "st-off"}"><span class="st-head">Prelude Music</span>${preludeBlock}</span>`);
  }

  // Youth pill = primary + youth speakers; Speakers pill = the adult speakers.
  const prim = of("primarySpeaker"), yth = of("youthSpeaker");
  const youthLines = [
    ...spkLines("primarySpeaker", (it, i) => prim.length > 1 ? `Primary ${i + 1}` : "Primary"),
    ...spkLines("youthSpeaker", (it, i) => yth.length > 1 ? `Youth ${i + 1}` : "Youth"),
  ];
  if (!hide.youth && (youthLines.length || (can && type !== "fast"))) {
    // 2026-10-18 (Jordan) — Primary and Youth are separate sections with their own status; "+" adds another speaker in that section
    const primLines = spkLines("primarySpeaker", (it, i) => prim.length > 1 ? `Primary ${i + 1}` : "Primary");
    const ythLines = spkLines("youthSpeaker", (it, i) => yth.length > 1 ? `Youth ${i + 1}` : "Youth");
    const addP = can ? `<span class="st-add-row"><span class="st-add" data-addspk="primarySpeaker" title="Add another primary speaker">+ primary</span></span>` : "";
    const addYo = can ? `<span class="st-add-row"><span class="st-add" data-addspk="youthSpeaker" title="Add another youth speaker">+ youth</span></span>` : "";
    chips.push(splitChip(`Youth Speakers${xBtn("youth", "Youth Speakers")}`, { t: "py" }, [
      { label: "Primary", lines: primLines, footer: addP },
      { label: "Youth", lines: ythLines, footer: addYo },
    ]));
  }
  if (adultSpk.length) {
    // "+" under the last speaker line: opens the editor with a fresh row ready
    const addBtn = can ? `<span class="st-add" data-addspk="speaker" title="Add another speaker">+</span>` : ""; // 2026-09-13 — inline pill, not the editor
    chips.push(groupChip("Speakers", { t: "spk", k: "speaker" },
      spkLines("speaker", (it, i) => String(i + 1)), null, addBtn));
  }

  // restore chips for boxes that were removed
  if (can && !NO_MEETING(type)) {
    const restore = [];
    if (hide.music) restore.push(`<span class="st-restore" data-unhide="music" title="Bring the Other Music box back">+ Other Music</span>`);
    if (hide.youth) restore.push(`<span class="st-restore" data-unhide="youth" title="Bring the Youth Speakers box back">+ Youth Speakers</span>`);
    if (!adultSpk.length && type !== "fast") restore.push(`<span class="st-restore" data-unhide="speakers" title="Add a Speakers box to this Sunday">+ Speakers</span>`); // e.g. a Primary Program that also has a speaker
    if (restore.length) chips.push(`<span class="st-restore-wrap">${restore.join("")}</span>`);
  }
  // announcements + ward business as the first row (2026-10-25): Announcements on the left, Ward business as three tinted panels
  // (Releases · Sustainings · Other). Each box folds to its heading; ✕ hides it for this Sunday, "+ …" brings it back.
  const hid = (m && m.hide) || {};
  const annText = (of("announcements")[0]?.text || "").trim();
  const annLines = annText.split("\n").map((l) => l.trim()).filter(Boolean);
  const wbItems = of("wardBusiness");
  const rel = wbItems.flatMap((b) => b.releasings || []), sus = wbItems.flatMap((b) => b.sustainings || []), oth = wbItems.flatMap(otherLines);
  const person = (p) => `<li><b>${esc(p.name || "—")}</b>${p.calling ? ` <span>— ${esc(p.calling)}</span>` : ""}</li>`;
  // "Ward temple day - Wednesday Nov 4 at 6 pm" → bold headline, then the details plain (Jordan 10/25); the first dash, colon or comma splits it
  const headline = (t) => { const m = /^(.{2,60}?)\s*(?:—|–|-|:|,)\s+(.+)$/s.exec(String(t || "").trim()); return m ? `<b>${esc(m[1])}</b> <span>${esc(m[2])}</span>` : `<b>${esc(t)}</b>`; };
  // everything the Announcements page holds for this Sunday: the main ones, the ward's lines, each organization's
  const annMain = mainsFor(date, mainAnnList, allActivities()), annMainIds = new Set(annMain.filter((x) => x.kind === "ann").map((x) => x.id));
  const annOrg = activeYouth(orgAnnouncements(), date).filter((a) => !annMainIds.has(a.id)); // a main one shows once, as Main
  const orgTag = {}; // spelled out, as on the program
  // Just the headline of each, with an arrow that opens its details — dates, times, place, subtext (Jordan, 2026-12-27:
  // "to make this less busy"). Which ones are open is kept only until the page is reloaded.
  const annItem = (key, tag, title, details) => { const lines = details.map((x) => String(x || "").trim()).filter(Boolean), k = `${date}|${key}`, open = annOpen.has(k);
    return `<li>${tag}${lines.length ? `<span class="st-ann-h" data-annopen="${esc(k)}" role="button" tabindex="0" aria-expanded="${open}" title="${open ? "Hide the details" : "Show the details"}"><b>${esc(title)}</b> <i class="st-ann-car${open ? " open" : ""}" aria-hidden="true"></i></span>${open ? `<div class="st-ann-d">${lines.map((x) => `<div>${esc(x)}</div>`).join("")}</div>` : ""}` : `<b>${esc(title)}</b>`}</li>`; };
  const splitLine = (t) => { const m = /^(.{2,60}?)\s*(?:—|–|-|:|,)\s+(.+)$/s.exec(String(t || "").trim()); return m ? [m[1], m[2]] : [t, ""]; }; // a line typed on this Sunday alone: the part before the dash is its headline
  const annAll = [
    ...annMain.map((a) => annItem(`m:${a.id || a.title}`, `<span class="st-ann-tag st-ann-main">Main</span> `, a.title, String(a.note || "").split("\n"))),
    ...annOrg.filter((a) => a.org === "Ward").map((a) => annItem(`a:${a.id}`, "", a.text, [a.sub])),
    ...annLines.map((l, i) => { const [h, d] = splitLine(l); return annItem(`l:${i}`, "", h, [d]); }),
    ...annOrg.filter((a) => a.org !== "Ward").map((a) => annItem(`a:${a.id}`, `<span class="st-ann-tag">${esc(orgTag[a.org] || a.org)}</span> `, a.text, [a.sub])),
  ];
  const annBox = hid.ann ? "" : `<div class="st-box st-box-ann${can ? " st-click" : ""}"${can ? ` data-qe='{"t":"announce"}' title="Announcements are added and changed on the Announcements page — click to go there"` : ""}>
      <div class="st-box-head"><span class="st-box-title">🔈 Announcements</span>${annAll.length ? `<span class="st-box-n">${annAll.length}</span>` : ""}${xBtn("ann", "Announcements")}</div>
      <div class="st-box-body">${annAll.length ? `<ul>${annAll.join("")}</ul>` : `<div class="st-box-empty">No announcements yet</div>`}${can ? `<span class="st-box-add">+ announcement <span class="st-ann-go">on the Announcements page ›</span></span>` : ""}</div>
    </div>`;
  const wbCol = (cls, label, list, addLabel) => `<div class="wb-col ${cls}"><h5>${label}${list.length ? ` <span class="n">${list.length}</span>` : ""}</h5>${list.length ? `<ul>${list.join("")}</ul>` : ""}${can ? `<span class="st-box-add">${addLabel}</span>` : (list.length ? "" : `<div class="st-box-empty">—</div>`)}</div>`;
  const wbBox = hid.wb || !pulpitVisible() ? "" : `<div class="st-box st-box-wb${can ? " st-click" : ""}"${can ? ` data-wbicon="${date}" title="Click to edit ward business"` : ""}>
      <div class="st-box-head"><span class="st-box-title">📋 Ward business</span>${rel.length + sus.length + oth.length ? `<span class="st-box-sum">${[rel.length ? `${rel.length} release${rel.length === 1 ? "" : "s"}` : "", sus.length ? `${sus.length} sustaining${sus.length === 1 ? "" : "s"}` : "", oth.length ? `${oth.length} other` : ""].filter(Boolean).join(" · ")}</span>` : ""}${xBtn("wb", "Ward business")}</div>
      <div class="st-box-body"><div class="wb-cols">${wbCol("rel", "Releases", rel.map(person), "+ release")}${wbCol("sus", "Sustainings", sus.map(person), "+ sustaining")}${wbCol("oth", "Other", oth.map((o) => `<li>${headline(o)}</li>`), "+ item")}</div></div>
    </div>`;
  const topRestore = can ? [hid.ann ? `<span class="st-restore" data-unhide="ann" title="Bring the Announcements box back for this Sunday">+ Announcements</span>` : "", hid.wb && pulpitVisible() ? `<span class="st-restore" data-unhide="wb" title="Bring the Ward business box back for this Sunday">+ Ward business</span>` : ""].filter(Boolean) : [];
  // the whole panel folds to its label line too, remembered on this device; it's only drawn for the bishopric (Jordan 10/25)
  const pFolded = isBoxFolded(date, "pulpit");
  const pSum = [annLines.length ? `${annLines.length} announcement${annLines.length === 1 ? "" : "s"}` : "", rel.length ? `${rel.length} release${rel.length === 1 ? "" : "s"}` : "", sus.length ? `${sus.length} sustaining${sus.length === 1 ? "" : "s"}` : "", oth.length ? `${oth.length} other` : ""].filter(Boolean).join(" · ");
  const top = annBox || wbBox ? `<div class="st-pulpit${pFolded ? " folded" : ""}"><div class="st-pulpit-lbl" data-pulpitfold="1" title="${pFolded ? "Show" : "Fold up"}"><button type="button" class="st-pulpit-btn">${pFolded ? "▸" : "▾"}</button>From the pulpit${pFolded && pSum ? ` <span class="st-pulpit-sum">· ${esc(pSum)}</span>` : ""}</div><div class="st-top${!annBox || !wbBox ? " st-top-one" : ""}">${annBox}${wbBox}${topRestore.length ? `<span class="st-restore-wrap st-top-restore">${topRestore.join("")}</span>` : ""}</div></div>` : (topRestore.length ? `<div class="st-top-restore-row">${topRestore.join("")}</div>` : "");
  return `${top}<div class="st-row">${chips.join("")}</div>`;
}

// ---- Render ----
function render() {
  const wrap = document.getElementById("sunday-list");
  if (!wrap) return;
  document.querySelectorAll("#panel-sacrament [data-view-mode]").forEach((b) =>
    b.classList.toggle("active", b.dataset.viewMode === viewMode));
  const ysel = document.getElementById("sch-year-sel");
  if (ysel && Number(ysel.value) !== viewYear) ysel.value = String(viewYear);
  const foldBtn = document.getElementById("btn-fold-all");
  if (foldBtn) { foldBtn.style.display = viewMode === "table" ? "none" : ""; foldBtn.textContent = viewDates().some((d) => !isWeekFolded(d)) ? "Fold all weeks" : "Open all weeks"; }
  const pastBtn = document.getElementById("btn-toggle-past");
  if (pastBtn) {
    pastBtn.textContent = showPast ? "Hide previous Sundays" : "Show previous Sundays";
    // shown in every year view (even where no Sundays are past yet) so the
    // control sits in a consistent spot
    pastBtn.style.display = "";
  }
  if (viewMode === "table") renderTable(wrap);
  else renderCards(wrap);
}

// rest of the current year (or the whole year if showPast is on); the whole year for other years
function viewDates() {
  const thisYear = new Date().getFullYear();
  const fromDate = viewYear === thisYear && !showPast ? upcomingSunday() : null;
  return sundaysOfYear(viewYear, fromDate);
}

// A week folded down to its header (2026-12-20): one small square per box — Prayers, Hymns, Other Music,
// Youth Speakers, Speakers — in that box's status colour. Read off the same boxes the open card draws, so the
// two can never disagree. A box with parts (Primary + Youth) is green when every part is, red when none is
// started, amber in between; parts that are switched off don't count.
const isWeekFolded = (date) => boxState.get(date + ":wk") === true;
function weekSquares(m, date) {
  const t = document.createElement("template");
  t.innerHTML = statusChips(m, date);
  const row = t.content.querySelector(".st-row");
  if (!row) return "";
  const ST = ["st-ok", "st-pending", "st-miss", "st-off"];
  const of = (el) => ST.find((c) => el.classList.contains(c));
  const SAY = { "st-ok": "all set", "st-pending": "partly filled in, or someone not confirmed yet", "st-miss": "nothing filled in yet", "st-off": "nothing here this Sunday" };
  return [...row.children].filter((c) => c.classList.contains("st")).map((c) => {
    const head = c.querySelector(".st-head");
    if (!head) return "";
    const label = [...head.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    const live = [of(c), ...[...c.querySelectorAll(".st-sec")].map(of)].filter((x) => x && x !== "st-off");
    const cls = !live.length ? "st-off" : live.every((x) => x === "st-ok") ? "st-ok" : live.every((x) => x === "st-miss") ? "st-miss" : "st-pending";
    return label ? `<span class="wk-sq ${cls}" title="${esc(label)}: ${SAY[cls]}">${esc(label)}</span>` : "";
  }).join("");
}

// ===== Cards view =====
function renderCards(wrap) {
  const canEdit = canDo("sacrament", "edit");
  const today = todayISO();

  const lead = upcomingSunday();
  const thisWeek = viewDates().find((d) => d >= lead) || "";
  wrap.innerHTML = viewDates().map((date) => {
    const m = meetings[date];
    const type = m?.type || defaultTypeFor(date);
    const isPast = date < today;
    const isThisWeek = date === thisWeek;
    const planned = !!m;
    const isConf = NO_MEETING(type);
    const nth = nthSunday(date);
    const babies = planned ? (m.items || []).filter((i) => i.kind === "babyBlessing") : [];
    const announceText = planned ? (m.items || []).find((i) => i.kind === "announcements")?.text || "" : "";
    // the announcement / ward business / homebound icons used to sit here; the pulpit panel replaced the first two and Jordan dropped the third (10/25)
    // conducting is assigned or not — no confirmation step
    // plain text, no pill color — assigned reads quietly on the date line
    const condChip = isConf ? "" : `
      <span class="cond-inline${condOf(m, date) ? "" : " cond-empty"}${canEdit ? " st-click" : ""}"${canEdit ? ` data-qe='{"t":"c"}' title="${m?.conducting || !condOf(m, date) ? "Click to assign" : "From the monthly rotation — click to change for this Sunday"}"` : ""}>Conducting: ${condOf(m, date) ? esc(condOf(m, date)) : "—"}</span>`;
    // the week strip (2026-10-25, wireframe H5): "Oct 25 · Sunday · 4th Sunday", this week in blue, the others grey
    const dObj = new Date(date + "T12:00:00");
    const typePill = `<span class="wk-type type-${esc(type)}${isConf ? " wk-type-conf" : ""}${canEdit ? " st-click" : ""}"${canEdit ? ` data-type="${date}" title="Click to change the meeting type"` : ""}>${esc(typeLabel(m, date))}</span>`;
    const folded = isWeekFolded(date);
    const strip = `<div class="wk-strip${isThisWeek ? " wk-now" : ""}">
        <button type="button" class="wk-fold" data-wkfold="1" title="${folded ? "Open this week" : "Fold this week down to its header"}">${folded ? "▸" : "▾"}</button>
        <span class="wk-big">${esc(dObj.toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</span>
        <span class="wk-day">${esc(dObj.toLocaleDateString("en-US", { weekday: "long" }))}</span>
        ${typePill}
        <span class="wk-nth${nth === 5 ? " wk-nth-5" : ""}">${["", "1st", "2nd", "3rd", "4th", "5th"][nth] || ""} Sunday</span>
        ${folded && !isConf ? `<span class="wk-mini" data-wkfold="1" title="Open this week">${weekSquares(m, date)}</span>` : ""}
        ${isThisWeek ? `<span class="wk-badge">This week</span>` : ""}
      </div>`;
    if (folded) { // just the header, with the squares on it
      return `
    <div class="card wk-card wk-folded${isConf ? " conf-card" : ""}${isThisWeek ? " wk-card-now" : ""}" data-date="${date}" style="${isPast ? "opacity:.6" : ""}">
      ${strip}
    </div>`;
    }
    return `
    <div class="card wk-card${isConf ? " conf-card" : ""}${isThisWeek ? " wk-card-now" : ""}" data-date="${date}" style="${isPast ? "opacity:.6" : ""}">
      ${strip}
      <div class="wk-inner">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:.75rem;flex-wrap:wrap">
        <div>
          <div class="wk-head-line">
            ${m?.theme
              ? `<span class="theme-tag${canEdit ? " st-click" : ""}"${canEdit ? ` data-qe='{"t":"theme"}' title="Click to edit the theme"` : ""}>${themeHtml(m.theme)}</span>`
              : (canEdit && !isConf ? `<span class="theme-tag theme-add" data-qe='{"t":"theme"}' title="Add a theme for this Sunday">+ theme</span>` : "")}${type === "highcouncil" ? `<a class="pill head-pill hc-pill" href="${HC_URL}" target="_blank" rel="noopener" title="High council speaking assignments — stgeorgeeast.org">🔗 who's speaking</a>` : ""}${babies.map((b, bi) => `<span class="pill-baby-bold head-pill${canEdit ? " st-click" : ""}" ${canEdit ? `data-baby="${bi}" title="Click to edit"` : ""}>Blessing${b.name ? ": " + esc(b.name) : ""}${b.by ? ` <span class="pill-baby-by">by ${esc(b.by)}</span>` : ""}</span>`).join("")}${condChip}${isConf ? `<span class="row-sub" style="margin:0">no sacrament meeting</span>` : ""}
          </div>
        </div>
        <div style="display:flex;gap:.4rem">
          ${planned || isConf ? `<button class="btn btn-sm" data-view="${date}">View</button>` : ""}
          ${planned && !isConf ? `<button class="btn btn-sm" data-program="${date}" title="Build the printed program">Program</button>` : ""}
          ${canEdit ? `<button class="btn btn-sm" data-edit="${date}">${planned ? "Edit" : "Plan"}</button>` : ""}
          ${canEdit && !isConf ? `<button class="btn btn-sm btn-ghost st-baby-btn" data-addbaby="${date}" title="Add a baby blessing">+ baby</button>` : ""}
        </div>
      </div>
      ${statusChips(m, date)}
      </div>
    </div>`;
  }).join("") + musicDatalists() + hymnDatalists();

  if (canEdit) wireCardDrag(wrap); // drag a prayer / speaker / musical number to another Sunday's slot to swap
  // "+" under Speakers: drop in a fresh pill with a name box; Enter saves, Esc or empty cancels
  wrap.querySelectorAll("[data-addspk]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const group = btn.closest(".st-group") || btn.parentElement;
    if (group.querySelector(".st-line.st-new")) { group.querySelector(".st-line.st-new input")?.focus(); return; }
    const date = btn.closest("[data-date]").dataset.date;
    const kind = btn.dataset.addspk;
    const n = group.querySelectorAll(".st-line").length + 1;
    const tag = kind === "primarySpeaker" ? "Primary" : kind === "youthSpeaker" ? "Youth" : String(n);
    const line = document.createElement("span");
    line.className = "st-line st-drag st-new";
    line.innerHTML = `<span class="st-li-ic"></span><span class="st-li-tag">${tag}:</span> <input class="st-in-title" autocomplete="off" placeholder="Name" style="flex:1;min-width:4rem">`;
    (btn.closest(".st-add-row") || btn).before(line);
    const inp = line.querySelector("input");
    inp.focus();
    wireInline(line, [inp], () => {
      const name = inp.value.trim();
      if (!name) { render(); return; } // nothing typed → no ghost slot
      patchMeeting(date, (mm) => { const it = blankItem(kind); it.name = name; insertCanonical(mm.items, it); });
    });
  }));
  wrap.querySelectorAll("[data-edit]").forEach((b) =>
    b.addEventListener("click", (e) => { e.stopPropagation(); editMeeting(b.dataset.edit); }));
  wrap.querySelectorAll("[data-view]").forEach((b) =>
    b.addEventListener("click", (e) => { e.stopPropagation(); viewMeeting(b.dataset.view); }));
  wrap.querySelectorAll("[data-program]").forEach((b) =>
    b.addEventListener("click", (e) => { e.stopPropagation(); openProgram(b.dataset.program); }));
  wrap.querySelectorAll("[data-wbicon]").forEach((el) =>
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (canEdit) quickEdit(el.dataset.wbicon, { t: "wb" });
      else wbModal(el.dataset.wbicon);
    }));
  // fold / unfold a whole week (remembered on this device)
  wrap.querySelectorAll("[data-wkfold]").forEach((h) => h.addEventListener("click", (e) => {
    e.stopPropagation();
    const date = h.closest("[data-date]").dataset.date;
    boxState.set(date + ":wk", !isWeekFolded(date)); saveBoxState(); render();
  }));
  // fold / unfold the whole "From the pulpit" panel
  // open / close one announcement's details, without going to the Announcements page
  wrap.querySelectorAll("[data-annopen]").forEach((h) => { const flip = (e) => { e.preventDefault(); e.stopPropagation(); const k = h.dataset.annopen;
      if (annOpen.has(k)) annOpen.delete(k); else annOpen.add(k);
      render(); document.querySelector(`[data-annopen="${CSS.escape(k)}"]`)?.focus({ preventScroll: true }); };
    h.addEventListener("click", flip); h.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") flip(e); }); });
  wrap.querySelectorAll("[data-pulpitfold]").forEach((h) => h.addEventListener("click", (e) => {
    e.stopPropagation();
    const date = h.closest("[data-date]").dataset.date, fold = !h.closest(".st-pulpit").classList.contains("folded");
    boxState.set(date + ":pulpit", fold); saveBoxState(); render();
  }));
  // remove / restore the Music Number or Youth Speakers box for one Sunday (2026-09-20)
  wrap.querySelectorAll("[data-hide]").forEach((x) =>
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      const key = x.dataset.hide;
      const date = x.closest("[data-date]").dataset.date;
      const its = itemsFor(meetings[date], date);
      if (key === "ann" || key === "wb") { patchMeeting(date, (mm) => { mm.hide = { ...(mm.hide || {}), [key]: true }; }); return; } // just tucked away — nothing is cleared
      const has = key === "music" ? its.some((i) => SLOT_KINDS.includes(i.kind) && (i.num || i.title || i.who || i.hymn))
        : its.some((i) => (i.kind === "primarySpeaker" || i.kind === "youthSpeaker") && i.name);
      if (has && !confirm(`Remove the ${key === "music" ? "Other Music" : "Youth Speakers"} box for this Sunday? What's in it will be cleared.`)) return;
      patchMeeting(date, (mm) => {
        mm.hide = { ...(mm.hide || {}), [key]: true };
        if (key === "music") { setInterSlot(mm, "none", {}, ""); mm.items = mm.items.filter((i) => !isExtraMus(i)); }
        else mm.items = mm.items.filter((i) => i.kind !== "primarySpeaker" && i.kind !== "youthSpeaker");
      });
    }));
  wrap.querySelectorAll("[data-unhide]").forEach((x) =>
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      const key = x.dataset.unhide;
      const date = x.closest("[data-date]").dataset.date;
      patchMeeting(date, (mm) => {
        mm.hide = { ...(mm.hide || {}), [key]: false };
        if (key === "music") { if (!mm.items.some((i) => SLOT_KINDS.includes(i.kind))) setInterSlot(mm, "hymn", {}, ""); }
        else if (key === "speakers") {
          delete mm.hide.speakers;
          if (!mm.items.some((i) => i.kind === "speaker")) { insertCanonical(mm.items, blankItem("speaker", 10)); insertCanonical(mm.items, blankItem("speaker", 12)); }
        } else {
          if (!mm.items.some((i) => i.kind === "primarySpeaker")) insertCanonical(mm.items, blankItem("primarySpeaker", 3));
          if (!mm.items.some((i) => i.kind === "youthSpeaker")) insertCanonical(mm.items, blankItem("youthSpeaker", 5));
        }
      });
    }));
  // meeting type, right on the card (2026-09-20): click the type pill → select; nothing else in the plan is lost
  wrap.querySelectorAll("[data-type]").forEach((pill) =>
    pill.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pill.querySelector("select")) return;
      const date = pill.dataset.type;
      const cur = meetings[date]?.type || defaultTypeFor(date);
      pill.innerHTML = `<select class="st-place-sel">${MEETING_TYPES.map(([k, l]) => `<option value="${k}"${cur === k ? " selected" : ""}>${l}</option>`).join("")}</select>`;
      const sel = pill.querySelector("select");
      sel.focus();
      let done = false;
      ["click", "mousedown"].forEach((ev) => sel.addEventListener(ev, (x) => x.stopPropagation()));
      sel.addEventListener("change", () => {
        done = true;
        const val = sel.value;
        patchMeeting(date, (mm) => { mm.items = retypeItems(mm.items, val); mm.type = val; if (val !== "other") mm.customType = ""; });
      });
      sel.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { done = true; render(); } });
      sel.addEventListener("blur", () => setTimeout(() => { if (!done) render(); }, 120));
    }));
  wrap.querySelectorAll(".hc-link").forEach((a) => a.addEventListener("click", (e) => e.stopPropagation()));
  wrap.querySelectorAll("[data-addbaby]").forEach((b) =>
    b.addEventListener("click", (e) => { e.stopPropagation(); quickAddBaby(b.dataset.addbaby); }));
  wrap.querySelectorAll("[data-baby]").forEach((p) =>
    p.addEventListener("click", (e) => { e.stopPropagation(); quickAddBaby(p.closest("[data-date]").dataset.date, Number(p.dataset.baby)); }));
  wrap.querySelectorAll("[data-hbicon]").forEach((b) =>
    b.addEventListener("click", (e) => { e.stopPropagation(); hbModal(b.dataset.hbicon); }));
  wrap.querySelectorAll("[data-qe]").forEach((el) =>
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      quickEdit(el.closest("[data-date]").dataset.date, JSON.parse(el.dataset.qe));
    }));
  // placement pill → a dropdown right in the card (2026-09-13)
  wrap.querySelectorAll("[data-place]").forEach((el) =>
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (el.querySelector("select")) return;
      const date = el.closest("[data-date]").dataset.date;
      const its = itemsFor(meetings[date], date);
      const po = el.dataset.po != null ? Number(el.dataset.po) : null; // an additional musical number
      const slotIdx = po != null ? its.indexOf(nthItem(its, "musical", po)) : mainSlotIdx(its);
      const anchors = speakerAnchors(its);
      const before = slotIdx < 0 ? 0 : anchors.filter((a) => a.idx < slotIdx).length;
      const opts = [`<option value="0"${before === 0 ? " selected" : ""}>before the speakers</option>`]
        .concat(anchors.map((a, i) => `<option value="${i + 1}"${before === i + 1 ? " selected" : ""}>after ${esc(a.label)}${a.name ? " — " + esc(a.name) : ""}</option>`));
      el.innerHTML = `<select class="st-place-sel">${opts.join("")}</select>`;
      const sel = el.querySelector("select");
      sel.focus();
      let done = false;
      sel.addEventListener("click", (ev) => ev.stopPropagation());
      sel.addEventListener("mousedown", (ev) => ev.stopPropagation());
      sel.addEventListener("change", () => { done = true; const after = Number(sel.value) || 0; patchMeeting(date, (mm) => moveInterSlot(mm, after, po != null ? mm.items.indexOf(nthItem(mm.items, "musical", po)) : undefined)); });
      sel.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { done = true; render(); } });
      sel.addEventListener("blur", () => setTimeout(() => { if (!done) render(); }, 120));
    }));
  // Music Number pill inline controls (2026-09-19): type select swaps the slot
  // kind on change; the detail field saves on Enter / blur, Esc reverts
  wrap.querySelectorAll("[data-mtype]").forEach((sel) => {
    ["click", "mousedown", "dragstart"].forEach((ev) => sel.addEventListener(ev, (e) => e.stopPropagation()));
    sel.addEventListener("change", () => {
      const date = sel.closest("[data-date]").dataset.date;
      patchMeeting(date, (mm) => setInterSlot(mm, sel.value, {}, ""));
    });
  });
  // prelude music: who + song, saved on Enter / blur, Esc reverts
  wrap.querySelectorAll("[data-prelude]").forEach((inp) => {
    ["click", "mousedown", "dragstart"].forEach((ev) => inp.addEventListener(ev, (e) => e.stopPropagation()));
    const grow = () => { inp.style.height = "auto"; inp.style.height = inp.scrollHeight + "px"; }; // long names wrap onto a 2nd line
    inp.addEventListener("input", grow); grow(); requestAnimationFrame(grow);
    const date = inp.closest("[data-date]").dataset.date, key = inp.dataset.prelude, initial = inp.value;
    let done = false;
    const commit = () => {
      if (done) return; done = true;
      if (inp.value.trim() === initial.trim()) return;
      patchMeeting(date, (mm) => { mm.prelude = { ...(mm.prelude || {}), [key]: inp.value.trim() }; });
    };
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commit(); inp.blur(); }
      if (ev.key === "Escape") { ev.preventDefault(); done = true; inp.value = initial; inp.blur(); }
    });
    inp.addEventListener("blur", () => setTimeout(commit, 80));
  });
  wrap.querySelectorAll("[data-mfield]").forEach((inp) => {
    ["click", "mousedown", "dragstart"].forEach((ev) => inp.addEventListener(ev, (e) => e.stopPropagation()));
    if (inp.tagName === "TEXTAREA") { // grow to fit the text, no scrollbar
      const grow = () => { inp.style.height = "auto"; inp.style.height = inp.scrollHeight + "px"; };
      inp.addEventListener("input", grow); grow(); requestAnimationFrame(grow);
    }
    const date = inp.closest("[data-date]").dataset.date;
    const mode = inp.dataset.mfield;
    const initial = inp.value;
    let done = false;
    const commit = () => {
      if (done) return; done = true;
      if (inp.value === initial) return;
      const val = mode === "hymn" ? parseHymnCombo(inp.value)
        : mode === "musical" ? { who: inp.value.trim() } : { hymn: inp.value.trim() };
      patchMeeting(date, (mm) => setInterSlot(mm, mode === "musicalHymn" ? "musical" : mode, val, ""));
    };
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commit(); inp.blur(); }
      if (ev.key === "Escape") { ev.preventDefault(); done = true; inp.value = initial; inp.blur(); }
    });
    inp.addEventListener("blur", () => setTimeout(commit, 80));
    inp.addEventListener("change", () => { if (mode === "hymn" && hymnCatalog().some((h) => hymnCombo(h.num, h.title) === inp.value)) { commit(); inp.blur(); } }); // datalist pick
  });
  // additional special musical numbers (2026-10-11): Who: / Hymn: save on Enter / blur, Esc reverts;
  // "+ musical number" adds one (and focuses it), ✕ removes one
  wrap.querySelectorAll("[data-xmus]").forEach((inp) => {
    ["click", "mousedown", "dragstart"].forEach((ev) => inp.addEventListener(ev, (e) => e.stopPropagation()));
    const grow = () => { inp.style.height = "auto"; inp.style.height = inp.scrollHeight + "px"; };
    inp.addEventListener("input", grow); grow(); requestAnimationFrame(grow);
    const date = inp.closest("[data-date]").dataset.date, field = inp.dataset.xmus, o = Number(inp.dataset.o), initial = inp.value;
    let done = false;
    const commit = () => {
      if (done) return; done = true;
      if (inp.value.trim() === initial.trim()) return;
      patchMeeting(date, (mm) => { const it = nthItem(mm.items, "musical", o); if (it) it[field] = inp.value.trim(); });
    };
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commit(); inp.blur(); }
      if (ev.key === "Escape") { ev.preventDefault(); done = true; inp.value = initial; inp.blur(); }
    });
    inp.addEventListener("blur", () => setTimeout(commit, 80));
  });
  if (focusExtraFor) {
    const list = wrap.querySelectorAll(`[data-date="${focusExtraFor}"] [data-xmus="who"]`);
    focusExtraFor = null;
    const last = list[list.length - 1];
    if (last) { last.focus(); last.scrollIntoView({ block: "nearest" }); }
  }
  wrap.querySelectorAll("[data-addmus]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const date = btn.closest("[data-date]").dataset.date;
    focusExtraFor = date;
    patchMeeting(date, (mm) => {
      const it = blankItem("musical", 3); it.extra = true;
      let at = -1;
      mm.items.forEach((x, i) => { if (SLOT_KINDS.includes(x.kind)) at = i; }); // lands right after the last music slot
      if (at < 0) insertCanonical(mm.items, it); else mm.items.splice(at + 1, 0, it);
    });
  }));
  wrap.querySelectorAll("[data-rmmus]").forEach((x) => x.addEventListener("click", (e) => {
    e.stopPropagation();
    const date = x.closest("[data-date]").dataset.date, o = Number(x.dataset.rmmus);
    const it = nthItem(itemsFor(meetings[date], date), "musical", o);
    if (it && (it.who || it.hymn) && !confirm("Remove this musical number?")) return;
    patchMeeting(date, (mm) => { const t = nthItem(mm.items, "musical", o); if (t) mm.items = mm.items.filter((i) => i !== t); });
  }));
  // speaker "topic" button (2026-09-13): read-only users get the tooltip; editors get a tiny editor
  wrap.querySelectorAll("[data-topic]").forEach((el) =>
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!canEdit) { toast(el.getAttribute("title") || "No topic yet"); return; }
      const { k, o } = JSON.parse(el.dataset.topic);
      quickEdit(el.closest("[data-date]").dataset.date, { t: "topic", k, o });
    }));
  // the ✓ / ! mark toggles "not confirmed yet" — confirmed is the default
  wrap.querySelectorAll("[data-confirm]").forEach((el) =>
    el.addEventListener("click", async (e) => {
      e.stopPropagation();
      const { k, o } = JSON.parse(el.dataset.confirm);
      const date = el.closest("[data-date]").dataset.date;
      await patchMeeting(date, (m) => {
        const it = nthItem(m.items, k, o);
        if (it && (it.name || it.who || k === "choir")) {
          it.unconfirmed = !it.unconfirmed;
          it.confirmed = !it.unconfirmed;
          it.confirmedBy = it.unconfirmed ? "" : ctx.name;
        }
      });
    }));
  // pill lines edit in place: click swaps the line for inputs (hymn lines get
  // the #/title pair with datalist autofill; prayer/speaker lines a name box);
  // Enter or clicking away saves, Esc cancels
  // while a name is being typed in a card, the first click anywhere else just finishes that edit — it must not also
  // open the editor window (which would show the card without the name that is still saving) (Jordan 10/22)
  if (!wrap._inlineGuard) {
    wrap._inlineGuard = true;
    wrap.addEventListener("click", (e) => {
      const open = wrap.querySelector(".st-line input, .st-line select");
      if (open && !open.closest(".st-line").contains(e.target)) { e.stopPropagation(); e.preventDefault(); open.blur(); }
    }, true);
  }
  const wireInline = (line, inputs, commitFn) => {
    let done = false;
    const commit = () => { if (done) return; done = true; commitFn(); };
    inputs.forEach((inp) => {
      inp.addEventListener("click", (ev) => ev.stopPropagation());
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); commit(); }
        if (ev.key === "Escape") { ev.preventDefault(); done = true; render(); }
      });
    });
    // save once focus leaves the line (delayed so tabbing between inputs survives)
    line.addEventListener("focusout", () => {
      setTimeout(() => { if (!done && !line.contains(document.activeElement)) commit(); }, 120);
    });
  };
  wrap.querySelectorAll("[data-ed]").forEach((line) =>
    line.addEventListener("click", (e) => {
      e.stopPropagation();
      if (line.querySelector("input")) return; // already editing
      const ed = JSON.parse(line.dataset.ed);
      const { k, o } = ed;
      const date = line.closest("[data-date]").dataset.date;
      const it = nthItem(itemsFor(meetings[date], date), k, o);
      const tagHtml = line.querySelector(".st-li-tag")?.outerHTML || "";
      if (ed.t === "hymn") {
        const sac = k === "sacramentHymn";
        line.innerHTML = `${tagHtml}
          <input class="hymn-combo st-in-title" list="${sac ? "dl-sac-hymn-all" : "dl-hymn-all"}" placeholder="Number or title…" autocomplete="off" value="${esc(hymnCombo(it?.num, it?.title))}">
          <input class="st-in-title st-in-vs vs-input" placeholder="Verses" title="Which verses to sing, if not all — like 1, 2, 5. Prints on the program." autocomplete="off" value="${esc(it?.verses || "")}">
          <span class="vs-pick">${vsPickHtml(it?.num, it?.verses)}</span>`;
        line.setAttribute("data-vs-scope", ""); wireVerses(line);
        const comboIn = line.querySelector(".hymn-combo"), vsIn = line.querySelector(".st-in-vs");
        comboIn.focus(); comboIn.select();
        wireInline(line, [comboIn, vsIn], () => patchMeeting(date, (mm) => {
          let t = nthItem(mm.items, k, o);
          if (!t) { t = blankItem(k, 3); insertCanonical(mm.items, t); }
          const v = parseHymnCombo(comboIn.value);
          setHymn(t, v.num, v.title, vsIn.value.trim(), it?.verses);
          warnIfBlocked(v.num);
        }));
      } else {
        // name line (prayers / youth / speakers)
        line.innerHTML = `${tagHtml} <input class="st-in-title" autocomplete="off" placeholder="Name" value="${esc(it?.name || "")}">`;
        const nameIn = line.querySelector("input");
        nameIn.focus();
        wireInline(line, [nameIn], () => patchMeeting(date, (mm) => {
          let t = nthItem(mm.items, k, o);
          if (!t) { t = blankItem(k); insertCanonical(mm.items, t); }
          const newName = nameIn.value.trim();
          if (newName !== (it?.name || "")) { t.unconfirmed = false; t.confirmed = true; t.confirmedBy = ""; } // new name: confirmed by default
          if (newName) t.none = false; // typing a name overrides a "none this week" mark
          t.name = newName;
        }));
      }
    }));
  // organist / conductor edit in place on the Hymns subhead: settings lists
  // feed the dropdowns (datalists), custom names can be typed freely
  wrap.querySelectorAll("[data-musiced]").forEach((sh) =>
    sh.addEventListener("click", (e) => {
      e.stopPropagation();
      if (sh.querySelector("input")) return;
      const date = sh.closest("[data-date]").dataset.date;
      const m = meetings[date];
      sh.classList.add("st-sh-editing");
      sh.innerHTML = `
        <span class="st-music-row">Organ: <input class="st-in-title" list="dl-organists" autocomplete="off" placeholder="Name" value="${esc(m?.organist || "")}"></span>
        <span class="st-music-row">Conduct: <input class="st-in-title" list="dl-conductors" autocomplete="off" placeholder="Name" value="${esc(m?.chorister || "")}"></span>`;
      const [orgIn, condIn] = sh.querySelectorAll("input");
      orgIn.focus();
      let done = false;
      const commit = () => {
        if (done) return;
        done = true;
        patchMeeting(date, (mm) => {
          mm.organist = orgIn.value.trim();
          mm.chorister = condIn.value.trim();
        });
      };
      [orgIn, condIn].forEach((inp) => {
        inp.addEventListener("click", (ev) => ev.stopPropagation());
        inp.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") { ev.preventDefault(); commit(); }
          if (ev.key === "Escape") { ev.preventDefault(); done = true; render(); }
        });
      });
      sh.addEventListener("focusout", () => {
        setTimeout(() => { if (!done && !sh.contains(document.activeElement)) commit(); }, 120);
      });
    }));
}

// quick "+ baby" button adds a NEW baby blessing (a Sunday can have more than
// one); clicking an existing Blessing pill edits it (idx = which one). The
// program prints "Blessing of <baby> by <who>" right before the sacrament.
function quickAddBaby(date, idx = null) {
  const m0 = meetings[date];
  const cur = idx != null ? nthItem(m0?.items || [], "babyBlessing", idx) : null;
  const el = openModal(`
    <h3>${cur ? "Baby Blessing" : "Add Baby Blessing"} <span class="row-sub">· ${fmtDay(date, { year: true })}</span></h3>
    <div class="form-grid">
      <label class="field"><span>Baby's name</span><input id="qe-baby-name" placeholder="First and last name" value="${esc(cur?.name || "")}" autocomplete="off"></label>
      <label class="field"><span>Blessing given by</span><input id="qe-baby-by" placeholder="e.g. Brother Jones" value="${esc(cur?.by || "")}" autocomplete="off"></label>
    </div>
    <div class="modal-actions">
      ${cur ? `<button class="btn btn-ghost btn-danger" id="qe-del">Remove</button>` : "<span></span>"}
      <div class="right">
        <button class="btn" id="qe-cancel">Cancel</button>
        <button class="btn btn-primary" id="qe-save">${cur ? "Save" : "Add"}</button>
      </div>
    </div>`);
  el.querySelector("#qe-cancel").addEventListener("click", closeModal);
  el.querySelector("#qe-save").addEventListener("click", async () => {
    const name = el.querySelector("#qe-baby-name").value.trim();
    const by = el.querySelector("#qe-baby-by").value.trim();
    await patchMeeting(date, (m) => {
      const it = cur ? nthItem(m.items, "babyBlessing", idx) : null;
      if (it) { it.name = name; it.by = by; }
      else insertCanonical(m.items, { kind: "babyBlessing", time: 3, name, by });
    });
    closeModal();
  });
  el.querySelector("#qe-del")?.addEventListener("click", async () => {
    await patchMeeting(date, (m) => {
      const it = nthItem(m.items, "babyBlessing", idx);
      if (it) m.items.splice(m.items.indexOf(it), 1);
    });
    closeModal();
  });
  el.querySelectorAll("input").forEach((i) => i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.querySelector("#qe-save").click(); } }));
  el.querySelector("input").focus();
}

// The intermediate slot: swap it to a hymn / special musical number / choir /
// youth choir (choir + youth flag) / none, merge the given fields, and
// optionally reposition it relative to the adult speakers. Shared by the
// popup editor and the inline controls on the Music Number pill (2026-09-19).
const SLOT_KINDS = ["intermediateHymn", "musical", "choir"];
// Additional special musical numbers (2026-10-11): extra items of kind "musical"
// flagged extra:true. The type select / full editor only ever touch the MAIN slot
// (the first un-flagged slot item); extras are added, edited, placed and removed
// on the card. nthItem(…, "musical", o) counts main + extras in agenda order.
const isExtraMus = (i) => i.kind === "musical" && i.extra === true;
const mainSlotIdx = (items) => items.findIndex((i) => SLOT_KINDS.includes(i.kind) && !i.extra);
const musO = (items, it) => items.filter((i) => i.kind === "musical").indexOf(it);
function setInterSlot(m, mode, interVal, posVal) {
  let mi = mainSlotIdx(m.items);
  if (mode === "none") { if (mi >= 0) m.items.splice(mi, 1); return; }
  const targetKind = mode === "hymn" ? "intermediateHymn" : mode === "youthChoir" ? "choir" : mode;
  const main = mi >= 0 ? m.items[mi] : null;
  const time = main ? main.time : 3;
  // drop any stray duplicate main-slot items (extras stay) so the swap never leaves two
  m.items = m.items.filter((i, k) => k === mi || !SLOT_KINDS.includes(i.kind) || i.extra);
  const vals = { ...(interVal || {}) };
  if (targetKind === "choir") vals.youth = mode === "youthChoir";
  const base = targetKind === "intermediateHymn" ? {} : { confirmed: false, confirmedBy: "" };
  if (main && main.kind === targetKind) {
    Object.assign(main, vals);
  } else if (main) {
    m.items[mi] = { kind: targetKind, time, ...base, ...vals }; // swap kinds in place
  } else {
    insertCanonical(m.items, { kind: targetKind, time, ...base, ...vals });
  }
  // reposition relative to the adult speakers per the Position select
  if (posVal) {
    const slot = m.items.find((i) => i.kind === targetKind && !i.extra);
    m.items = m.items.filter((i) => i !== slot);
    const spks = speakerAnchors(m.items).map((a) => m.items[a.idx]);
    let at = -1;
    if (posVal === "start" && spks[0]) at = m.items.indexOf(spks[0]);
    else if (posVal.startsWith("spk:")) {
      const anchor = spks[Math.min(Number(posVal.slice(4)), spks.length - 1)];
      if (anchor) at = m.items.indexOf(anchor) + 1;
    }
    if (at < 0) insertCanonical(m.items, slot);
    else m.items.splice(at, 0, slot);
  }
}
const interModeOf = (items) => {
  const c = items.find((i) => i.kind === "choir");
  if (c) return c.youth ? "youthChoir" : "choir";
  if (items.find((i) => i.kind === "musical" && !i.extra)) return "musical";
  if (items.find((i) => i.kind === "intermediateHymn")) return "hymn";
  return "none";
};
const INTER_MODES = [["musical", "Special Musical Number"], ["hymn", "Rest Hymn"], ["choir", "Choir"], ["youthChoir", "Youth Choir"]];

// find the o-th item of a kind
function nthItem(items, kind, o) {
  let c = 0;
  for (const it of items) if (it.kind === kind) { if (c === o) return it; c++; }
  return null;
}

// ===== Quick assignment from a status pill =====
// Announcements are kept in one place — the Announcements page (Jordan, 2026-12-20). The box on a Sunday's card
// shows what that page holds for the Sunday, and clicking it goes there, at that Sunday.
function openAnnouncementsPage(date) {
  goTab("announcements");
  window.dispatchEvent(new CustomEvent("sw:announcements-focus", { detail: { date } }));
}
function quickEdit(date, q) {
  if (q.t === "announce") return openAnnouncementsPage(date);
  const cur = meetings[date];
  const type = cur?.type || defaultTypeFor(date);
  const items = cur?.items ? cur.items : defaultItems(type);
  const dateLabel = `<span class="row-sub">· ${fmtDay(date, { year: true })}</span>`;
  let wide = false; // the speakers window needs more room when each row also has a hymn

  const orgSel = (id, val) => `
    <select id="${id}"><option value="">Arranged by…</option>
      ${ORGS.map((o) => `<option value="${o}" ${val === o ? "selected" : ""}>${o}</option>`).join("")}
    </select>`;

  let html = "", onSave = null;

  const confirmField = (checked, byLine) => `
    <label class="field confirm-field" style="margin-top:.9rem">
      <span><input type="checkbox" id="qe-confirmed" ${checked ? "checked" : ""}> Not confirmed yet</span>
      ${byLine ? `<span class="row-sub confirm-by">${esc(byLine)}</span>` : ""}
    </label>`;

  if (q.t === "place") { /* kept for keyboard / legacy callers; the card pill edits inline now */
    const slotIdx = mainSlotIdx(items);
    const anchors = speakerAnchors(items);
    const before = slotIdx < 0 ? 0 : anchors.filter((a) => a.idx < slotIdx).length;
    const opts = [`<option value="0" ${before === 0 ? "selected" : ""}>Before the speakers</option>`]
      .concat(anchors.map((a, i) => `<option value="${i + 1}" ${before === i + 1 ? "selected" : ""}>After ${esc(a.label)}${a.name ? ` (${esc(a.name)})` : ""}</option>`));
    html = `<h3>Music number placement ${dateLabel}</h3>
      <label class="field">Where does it fall? <select id="qe-place">${opts.join("")}</select></label>`;
    onSave = (el) => {
      const after = Number(el.querySelector("#qe-place").value) || 0;
      return (m) => moveInterSlot(m, after);
    };
  } else if (q.t === "topic" && SONG_TYPE(type)) {
    // Music Meeting: the hymn (or musical number) that goes with this slot
    const it = nthItem(items, q.k, q.o) || {};
    html = `<h3>Slot &amp; hymn ${dateLabel}</h3>
      <p class="row-sub" style="margin:0 0 .6rem"><b>${esc(it.name || "No speaker yet")}</b> · ${esc(KINDS[q.k]?.label || "Speaker")}</p>
      <div class="qe-song" style="display:flex;gap:.4rem;align-items:center;flex-wrap:wrap">${songFields(it, "sg", type)}</div>
      <p class="row-sub" style="margin:.5rem 0 0">A talk prints the speaker's name. A congregation hymn prints with its number; a musical number prints its name and who performs it.</p>
      ${hymnDatalists()}`;
    onSave = (el) => {
      const g = readSongFields(el, "sg");
      return (m) => applySong(ensureQE(m, q), g);
    };
  } else if (q.t === "topic") {
    const it = nthItem(items, q.k, q.o) || {};
    html = `<h3>Topic ${dateLabel}</h3>
      <p class="row-sub" style="margin:0 0 .6rem"><b>${esc(it.name || "Speaker")}</b> · ${esc(KINDS[q.k]?.label || "Speaker")}</p>
      <label class="field">Topic <input id="qe-topic-only" value="${esc(it.topic || "")}" placeholder="e.g. Faith in Jesus Christ" autocomplete="off"></label>`;
    onSave = (el) => {
      const topic = el.querySelector("#qe-topic-only").value.trim();
      return (m) => { const t = ensureQE(m, q); t.topic = topic; };
    };
  } else if (q.t === "theme") {
    // 2026-09-13 — theme edits straight from the card (no full editor)
    html = `<h3>Theme ${dateLabel}</h3>
      <label class="field">Theme <input id="qe-theme" value="${esc(cur?.theme || "")}" placeholder="e.g. Missionary, Temple, Gratitude" autocomplete="off"></label>
      <p class="row-sub" style="margin:.4rem 0 0">Shows beside the date on the card and the readout. Leave blank to clear it.</p>`;
    onSave = (el) => {
      const val = el.querySelector("#qe-theme").value.trim();
      return (m) => { m.theme = val; };
    };
  } else if (q.t === "c") {
    // conducting needs no confirmation step — assigned is assigned
    html = `<h3>Conducting ${dateLabel}</h3>
      <label class="field">Conducting ${personSelect("qe-cond", condOf(cur, date))}</label>
      ${!cur?.conducting && defaultConducting(date) ? `<p class="row-sub" style="margin:.3rem 0 0">${esc(defaultConducting(date))} is this month's turn in the rotation (⚙ Settings).</p>` : ""}`;
    onSave = (el) => {
      const val = readPersonSelect(el, "qe-cond");
      return (m) => { m.conducting = val; };
    };
  } else if (q.t === "h") {
    // just the three fixed hymns; the intermediate slot has its own pill/editor
    const hymnRows = [];
    const occ = {};
    items.forEach((it) => {
      if (!HYMN_KINDS.includes(it.kind) || it.kind === "intermediateHymn") return;
      const o = occ[it.kind] ?? 0;
      occ[it.kind] = o + 1;
      hymnRows.push({ kind: it.kind, o, num: it.num || "", title: it.title || "", verses: it.verses || "" });
    });
    html = `<h3>Hymns ${dateLabel}</h3>
      ${hymnRows.map((h, i) => `
        <div class="qe-hymn-row" data-vs-scope><label class="field">${KINDS[h.kind].label}
          <input id="qe-hymn-${i}" class="hymn-combo" list="${h.kind === "sacramentHymn" ? "dl-sac-hymn-all" : "dl-hymn-all"}" placeholder="Type a number or a title…" autocomplete="off" style="width:100%" value="${esc(hymnCombo(h.num, h.title))}">
        </label><label class="field qe-hymn-vs">Verses
          <input id="qe-hymn-vs-${i}" class="vs-input" placeholder="all" autocomplete="off" title="Which verses to sing, if not all — like 1, 2, 5. Prints on the program." value="${esc(h.verses)}">
        </label><div class="vs-pick">${vsPickHtml(h.num, h.verses)}</div></div>`).join("")}
      ${hymnDatalists()}`;
    onSave = (el) => {
      const vals = hymnRows.map((h, i) => ({ kind: h.kind, o: h.o, had: h.verses, verses: el.querySelector(`#qe-hymn-vs-${i}`).value.trim(), ...parseHymnCombo(el.querySelector(`#qe-hymn-${i}`).value) }));
      return (m) => {
        vals.forEach((v) => {
          let it = nthItem(m.items, v.kind, v.o);
          if (!it) { it = blankItem(v.kind, 3); insertCanonical(m.items, it); }
          setHymn(it, v.num, v.title, v.verses, v.had);
        });
      };
    };
  } else if (q.t === "inter") {
    // the intermediate slot: a hymn, a special musical number, or the choir
    const interHymn = items.find((i) => i.kind === "intermediateHymn");
    const interMusical = items.find((i) => i.kind === "musical" && !i.extra);
    const interChoir = items.find((i) => i.kind === "choir");
    const interMode = interChoir ? (interChoir.youth ? "youthChoir" : "choir") : interMusical ? "musical" : "hymn";
    const modeBtn = (mode, label) =>
      `<button class="chip ${interMode === mode ? "active" : ""}" data-inter-mode="${mode}" type="button">${label}</button>`;
    // where the number lands in the meeting, relative to the adult speakers
    const SLOT_KINDS_POS = ["intermediateHymn", "musical", "choir"];
    const anchors = speakerAnchors(items);
    const slotIdx = mainSlotIdx(items);
    let curPos = "spk:0";
    if (slotIdx >= 0 && anchors.length) {
      const before = anchors.filter((a) => a.idx < slotIdx).length;
      curPos = before === 0 ? "start" : `spk:${before - 1}`;
    }
    const posSel = anchors.length ? `
      <label class="field" style="margin:.6rem 0 .2rem">Position in the meeting
        <select id="qe-inter-pos">
          <option value="start" ${curPos === "start" ? "selected" : ""}>Before the speakers</option>
          ${anchors.map((a, i) => `<option value="spk:${i}" ${curPos === `spk:${i}` ? "selected" : ""}>After ${esc(a.label)}${a.name ? ` (${esc(a.name)})` : ""}</option>`).join("")}
        </select>
      </label>` : "";
    html = `<h3>Intermediate ${dateLabel}</h3>
      <div class="chips" style="margin:.3rem 0 .6rem">
        ${modeBtn("hymn", "Rest Hymn")}${modeBtn("musical", "Special Musical #")}${modeBtn("choir", "Choir")}${modeBtn("youthChoir", "Youth Choir")}
      </div>
      <div id="qe-inter-hymn-fields" style="display:${interMode === "hymn" ? "flex" : "none"};gap:.4rem">
        <input id="qe-inter-hymn" class="hymn-combo" list="dl-hymn-all" placeholder="Type a number or a title…" autocomplete="off" style="flex:1" value="${esc(hymnCombo(interHymn?.num, interHymn?.title))}">
      </div>
      <div id="qe-inter-musical-fields" style="display:${interMode === "musical" ? "block" : "none"}">
        <label class="field" style="margin-bottom:.4rem">Hymn name
          <input id="qe-inter-piece" autocomplete="off" value="${esc(interMusical?.hymn || "")}">
        </label>
        <label class="field" style="margin-bottom:.4rem">Participants
          <input id="qe-inter-who" autocomplete="off" value="${esc(interMusical?.who || "")}">
        </label>
        <label class="field">Accompanist
          <input id="qe-inter-acc" autocomplete="off" value="${esc(interMusical?.accompanist || "")}">
        </label>
      </div>
      <div id="qe-inter-choir-fields" style="display:${interMode === "choir" || interMode === "youthChoir" ? "block" : "none"}">
        <label class="field">Hymn name
          <input id="qe-inter-choir-piece" autocomplete="off" value="${esc(interChoir?.hymn || "")}">
        </label>
      </div>
      ${posSel}
      ${hymnDatalists()}`;
    onSave = (el) => {
      const nowMode = el.querySelector("[data-inter-mode].active")?.dataset.interMode || "hymn";
      const posVal = el.querySelector("#qe-inter-pos")?.value || "";
      const interVal = nowMode === "musical"
        ? { who: el.querySelector("#qe-inter-who").value.trim(), hymn: el.querySelector("#qe-inter-piece").value.trim(), accompanist: el.querySelector("#qe-inter-acc").value.trim() }
        : nowMode === "choir" || nowMode === "youthChoir"
        ? { hymn: el.querySelector("#qe-inter-choir-piece").value.trim() }
        : parseHymnCombo(el.querySelector("#qe-inter-hymn").value);
      return (m) => setInterSlot(m, nowMode, interVal, posVal);
    };
  } else if (q.t === "prayers") {
    // combined editor for the opening + closing prayers
    const inv = nthItem(items, "invocation", 0);
    const ben = nthItem(items, "benediction", 0);
    const sect = (id, label, it) => `
      <div class="qe-prayer-sect" data-pid="${id}">
        <div class="row-sub qe-prayer-head" draggable="true" title="Drag onto the other prayer to swap them" style="margin:.7rem 0 .25rem;font-weight:700"><span class="spk-drag">⠿</span> ${label}</div>
        <label class="field">Name <input id="qe-${id}-name" value="${esc(it?.name || "")}"></label>
        <label class="field" style="margin-top:.4rem">Arranged by ${orgSel(`qe-${id}-org`, prayerOrg(it, date))}</label>
        <label class="field confirm-field" style="margin-top:.4rem">
          <span><input type="checkbox" id="qe-${id}-conf" ${it?.unconfirmed ? "checked" : ""}> Not confirmed yet</span>
        </label>
      </div>`;
    html = `<h3>Prayers ${dateLabel}</h3>
      ${sect("inv", "Opening prayer", inv)}
      ${sect("ben", "Closing prayer", ben)}`;
    onSave = (el) => {
      const read = (id) => ({
        name: el.querySelector(`#qe-${id}-name`).value.trim(),
        org: el.querySelector(`#qe-${id}-org`).value,
        unconfirmed: el.querySelector(`#qe-${id}-conf`).checked,
      });
      const vals = [["invocation", read("inv"), inv], ["benediction", read("ben"), ben]];
      return (m) => {
        vals.forEach(([kind, v, prev]) => {
          const t = ensureQE(m, { k: kind, o: 0 });
          t.name = v.name; t.org = v.org;
          t.unconfirmed = v.unconfirmed; t.confirmed = !v.unconfirmed;
          t.confirmedBy = v.unconfirmed ? "" : (prev?.confirmedBy || ctx.name);
        });
      };
    };
  } else if (q.t === "spk" || q.t === "py") {
    // group editor for one or more speaker kinds: edit, confirm, add, remove slots.
    // "spk" edits a single kind (adult speakers); "py" edits the Youth pill's
    // two kinds (primary + youth speakers) in one modal.
    const kinds = q.t === "py" ? ["primarySpeaker", "youthSpeaker"] : [q.k];
    const title = q.t === "py" ? "Youth" : `${KINDS[q.k].label}s`;
    const rowHtml = (s) => `
      <div class="spk-row" style="display:flex;gap:.4rem;align-items:center;margin-bottom:.35rem">
        <span class="spk-drag" title="Drag to reorder">⠿</span>
        <input class="spk-name" placeholder="Name" autocomplete="off" style="flex:1;min-width:0" value="${esc(s.name || "")}">
        ${SONG_TYPE(type) ? songFields(s, "spk-song", type) : `<input class="spk-topic" placeholder="Topic (optional)" autocomplete="off" style="flex:1" value="${esc(s.topic || "")}">`}
        <label style="display:flex;align-items:center;gap:.25rem;font-size:.78rem;white-space:nowrap">
          <input type="checkbox" class="spk-conf" ${s.unconfirmed ? "checked" : ""}> Not confirmed yet</label>
        <button class="btn btn-sm spk-del" type="button" title="Remove this speaker slot">✕</button>
      </div>`;
    const sectHtml = (kind) => {
      const label = KINDS[kind].label;
      const list = items.filter((i) => i.kind === kind).map((s) => ({ ...s }));
      const noneMarked = list.some((s) => s.none);
      const rowsList = list.filter((s) => !s.none);
      // single-kind editor seeds a blank row; the combined Youth editor leaves
      // empty kinds empty so saving doesn't invent unassigned slots
      if (!rowsList.length && q.t === "spk") rowsList.push({ name: "", topic: "", confirmed: false, confirmedBy: "" });
      // Youth kinds can be marked "none this Sunday" — pill shows a grey "none"
      const noneBox = q.t === "py" ? `
        <label style="display:flex;align-items:center;gap:.3rem;font-size:.78rem;margin:.1rem 0 .35rem">
          <input type="checkbox" class="spk-none" data-kind="${kind}" ${noneMarked ? "checked" : ""}> No ${label.toLowerCase()} this Sunday</label>` : "";
      return `
        ${kinds.length > 1 ? `<div class="row-sub" style="margin:.7rem 0 .25rem;font-weight:700">${label}s</div>` : ""}
        ${noneBox}
        <div class="qe-spk-rows" data-kind="${kind}" style="${noneMarked ? "display:none" : ""}">${rowsList.map(rowHtml).join("")}</div>
        <button class="btn btn-sm" data-spkadd="${kind}" type="button" style="${noneMarked ? "display:none" : ""}">+ Add ${label.toLowerCase()}</button>`;
    };
    html = `<h3>${title} ${dateLabel}</h3>
      <p class="row-sub" style="margin:.2rem 0 .4rem">✕ removes a slot entirely; leave the name blank to keep an unassigned slot.${SONG_TYPE(type) ? " Each slot is a talk, a congregation hymn (prints with its number) or a musical number (prints its name and who performs it), and can print as Speaker or Testimony." : ""}</p>
      ${kinds.map(sectHtml).join("")}${SONG_TYPE(type) ? hymnDatalists() : ""}`;
    if (SONG_TYPE(type)) wide = true;
    onSave = (el) => {
      const byKind = kinds.map((kind) => ({
        kind,
        none: !!el.querySelector(`.spk-none[data-kind="${kind}"]`)?.checked,
        rows: [...el.querySelectorAll(`.qe-spk-rows[data-kind="${kind}"] .spk-row`)].map((r) => ({
          name: r.querySelector(".spk-name").value.trim(),
          topic: r.querySelector(".spk-topic")?.value.trim(), // undefined in a Music Meeting: the saved topic is left alone
          song: readSongFields(r, "spk-song"),
          unconfirmed: r.querySelector(".spk-conf").checked,
        })),
      }));
      return (m) => {
        byKind.forEach(({ kind, rows, none }) => {
          if (none) {
            // "no speaker this Sunday": one flag item replaces the kind's slots
            m.items = m.items.filter((i) => i.kind !== kind);
            const it = blankItem(kind);
            it.none = true;
            insertCanonical(m.items, it);
            return;
          }
          m.items = m.items.filter((i) => !(i.kind === kind && i.none));
          const existing = m.items.filter((i) => i.kind === kind);
          let used = 0; // rows consumed against existing slots
          rows.forEach((r) => {
            let it = existing[used];
            if (!it) {
              // a brand-new row only becomes a slot if something was entered —
              // opening via "+" and saving untouched must not add ghost slots
              if (!r.name && !r.topic && !songTyped(r.song)) return;
              it = blankItem(kind); insertCanonical(m.items, it);
            }
            used++;
            it.none = false;
            it.name = r.name; if (r.topic !== undefined) it.topic = r.topic;
            applySong(it, r.song);
            it.unconfirmed = r.unconfirmed; it.confirmed = !r.unconfirmed;
            it.confirmedBy = r.unconfirmed ? "" : (it.confirmedBy || ctx.name);
          });
          if (existing.length > rows.length) {
            const surplus = new Set(existing.slice(rows.length));
            m.items = m.items.filter((i) => !surplus.has(i));
          }
        });
      };
    };
  } else if (q.t === "announce") {
    // one input row per announcement; stored as newline-separated text
    const annIt = items.find((i) => i.kind === "announcements") || blankItem("announcements");
    const lines = (annIt.text || "").split("\n").map((s) => s.trim()).filter(Boolean);
    if (!lines.length) lines.push("");
    const rowHtml = (val) => `
      <div class="speaker-row">
        <span class="ann-dot">•</span>
        <input class="ann-line" autocomplete="off" placeholder="Announcement" value="${esc(val)}">
        <button class="btn btn-sm ann-del" type="button">✕</button>
      </div>`;
    html = `<h3>Announcements ${dateLabel}</h3>
      <div id="qe-ann-rows">${lines.map(rowHtml).join("")}</div>
      <button class="btn btn-sm" id="qe-ann-add" type="button">+ Add announcement</button>`;
    onSave = (el) => {
      const text = [...el.querySelectorAll(".ann-line")].map((i) => i.value.trim()).filter(Boolean).join("\n");
      return (m) => {
        let it = m.items.find((i) => i.kind === "announcements");
        if (!it) { it = blankItem("announcements"); insertCanonical(m.items, it); }
        it.text = text;
      };
    };
  } else if (q.t === "wb") {
    const wbIt = items.find((i) => i.kind === "wardBusiness") || blankItem("wardBusiness");
    const wbState = {
      sustainings: (wbIt.sustainings || []).map((s) => ({ ...s })),
      releasings: (wbIt.releasings || []).map((s) => ({ ...s })),
      other: wbIt.other || "",
    };
    const rowsHtml = (list, prefix) => list.map((s, r) => `
      <div class="speaker-row">
        <input class="wb-name" data-list="${prefix}" data-row="${r}" placeholder="Name" value="${esc(s.name || "")}">
        <input class="wb-calling" data-list="${prefix}" data-row="${r}" placeholder="Calling" value="${esc(s.calling || "")}">
        <button class="btn btn-sm" data-wbdel="${prefix}" data-row="${r}" type="button">✕</button>
      </div>`).join("");
    html = `<h3>Ward Business ${dateLabel}</h3>
      <div class="row-sub" style="margin:.2rem 0">Sustainings <button class="btn btn-sm" id="qe-wb-addsus" type="button">+ Add</button></div>
      <div id="qe-wb-sus">${rowsHtml(wbState.sustainings, "sus")}</div>
      <div class="row-sub" style="margin:.8rem 0 .2rem">Releasings <button class="btn btn-sm" id="qe-wb-addrel" type="button">+ Add</button></div>
      <div id="qe-wb-rel">${rowsHtml(wbState.releasings, "rel")}</div>
      <div class="row-sub" style="margin:.8rem 0 .2rem">Other business <button class="btn btn-sm" id="qe-wb-addoth" type="button">+ Add</button></div>
      <div id="qe-wb-oth">${otherLines(wbState).map((o) => `
        <div class="speaker-row"><span class="ann-dot">•</span><input class="wb-other" autocomplete="off" placeholder="e.g. Ward temple day, Wednesday Nov 4 at 6 pm" value="${esc(o)}"><button class="btn btn-sm" data-wbdel="oth" type="button">✕</button></div>`).join("")}</div>`;
    onSave = (el) => {
      const readList = (prefix) => [...el.querySelectorAll(`.wb-name[data-list="${prefix}"]`)].map((inp) => {
        const r = inp.dataset.row;
        const calling = el.querySelector(`.wb-calling[data-list="${prefix}"][data-row="${r}"]`)?.value.trim() || "";
        return { name: inp.value.trim(), calling };
      }).filter((s) => s.name || s.calling);
      const sustainings = readList("sus");
      const releasings = readList("rel");
      const other = [...el.querySelectorAll(".wb-other")].map((i) => i.value.trim()).filter(Boolean).join("\n");
      return (m) => {
        let t = m.items.find((i) => i.kind === "wardBusiness");
        if (!t) { t = blankItem("wardBusiness"); insertCanonical(m.items, t); }
        t.sustainings = sustainings; t.releasings = releasings; t.other = other;
      };
    };
  } else {
    const it = nthItem(items, q.k, q.o) || blankItem(q.k);
    const label = KINDS[q.k]?.label || q.k;
    const byLine = isConf(it) && it.confirmedBy ? `Confirmed by ${it.confirmedBy}` : "";
    if (PRAYER_KINDS.includes(q.k)) {
      html = `<h3>${label} ${dateLabel}</h3>
        <label class="field">Name <input id="qe-name" value="${esc(it.name || "")}"></label>
        <label class="field" style="margin-top:.6rem">Arranged by ${orgSel("qe-org", prayerOrg(it, date))}</label>
        ${confirmField(!!it.unconfirmed, byLine)}`;
      onSave = (el) => {
        const name = el.querySelector("#qe-name").value.trim();
        const org = el.querySelector("#qe-org").value;
        const nowUnconf = el.querySelector("#qe-confirmed").checked;
        return (m) => {
          const t = ensureQE(m, q);
          t.name = name; t.org = org;
          t.unconfirmed = nowUnconf; t.confirmed = !nowUnconf;
          t.confirmedBy = nowUnconf ? "" : (it.confirmedBy || ctx.name);
        };
      };
    } else if (SPEAKER_KINDS.includes(q.k)) {
      html = `<h3>${label} ${dateLabel}</h3>
        <label class="field">Name <input id="qe-name" value="${esc(it.name || "")}"></label>
        ${SONG_TYPE(type)
          ? `<div class="field" style="margin-top:.6rem">This slot<div class="qe-song" style="display:flex;gap:.4rem;align-items:center;flex-wrap:wrap">${songFields(it, "sg", type)}</div></div>${hymnDatalists()}`
          : `<label class="field" style="margin-top:.6rem">Topic (optional) <input id="qe-topic" value="${esc(it.topic || "")}"></label>`}
        ${confirmField(!!it.unconfirmed, byLine)}`;
      onSave = (el) => {
        const name = el.querySelector("#qe-name").value.trim();
        const topic = el.querySelector("#qe-topic") ? el.querySelector("#qe-topic").value.trim() : (it.topic || "");
        const song = readSongFields(el, "sg");
        const nowUnconf = el.querySelector("#qe-confirmed").checked;
        return (m) => {
          const t = ensureQE(m, q);
          t.name = name; t.topic = topic; applySong(t, song);
          t.unconfirmed = nowUnconf; t.confirmed = !nowUnconf;
          t.confirmedBy = nowUnconf ? "" : (it.confirmedBy || ctx.name);
        };
      };
    } else if (q.k === "musical") {
      html = `<h3>${label} ${dateLabel}</h3>
        <label class="field">Who (person/group) <input id="qe-who" value="${esc(it.who || "")}"></label>
        <label class="field" style="margin-top:.6rem">Hymn / piece <input id="qe-hymn" value="${esc(it.hymn || "")}"></label>
        <label class="field" style="margin-top:.6rem">Accompanist <input id="qe-acc" value="${esc(it.accompanist || "")}"></label>
        ${confirmField(!!it.unconfirmed, byLine)}`;
      onSave = (el) => {
        const who = el.querySelector("#qe-who").value.trim();
        const hymn = el.querySelector("#qe-hymn").value.trim();
        const acc = el.querySelector("#qe-acc").value.trim();
        const nowUnconf = el.querySelector("#qe-confirmed").checked;
        return (m) => {
          const t = ensureQE(m, q);
          t.who = who; t.hymn = hymn; t.accompanist = acc;
          t.unconfirmed = nowUnconf; t.confirmed = !nowUnconf;
          t.confirmedBy = nowUnconf ? "" : (it.confirmedBy || ctx.name);
        };
      };
    } else return;
  }

  const el = openModal(html + `
    <div class="modal-actions">
      <div class="right">
        <button class="btn" id="qe-cancel">Cancel</button>
        <button class="btn btn-primary" id="qe-save">Save</button>
      </div>
    </div>`);
  wireVerses(el); // verse buttons under each hymn's Verses box
  // Music Meeting: hymn boxes (number ⇄ name fill each other; a musical number has no number box)
  el.querySelectorAll(".qe-song").forEach((r) => wireSongFields(r, "sg"));
  el.querySelectorAll(".spk-row").forEach((r) => wireSongFields(r, "spk-song"));
  if (wide) el.classList.add("modal-wide");

  // ward-business row add/remove (event delegation so we don't have to re-bind on every change)
  el.addEventListener("click", (e) => {
    if (e.target.id === "qe-wb-addsus" || e.target.id === "qe-wb-addrel") {
      const prefix = e.target.id === "qe-wb-addsus" ? "sus" : "rel";
      const wrap = el.querySelector(prefix === "sus" ? "#qe-wb-sus" : "#qe-wb-rel");
      const r = wrap.children.length;
      wrap.insertAdjacentHTML("beforeend", `
        <div class="speaker-row">
          <input class="wb-name" data-list="${prefix}" data-row="${r}" placeholder="Name">
          <input class="wb-calling" data-list="${prefix}" data-row="${r}" placeholder="Calling">
          <button class="btn btn-sm" data-wbdel="${prefix}" data-row="${r}" type="button">✕</button>
        </div>`);
    }
    if (e.target.id === "qe-wb-addoth") {
      el.querySelector("#qe-wb-oth").insertAdjacentHTML("beforeend", `<div class="speaker-row"><span class="ann-dot">•</span><input class="wb-other" autocomplete="off" placeholder="e.g. Ward temple day, Wednesday Nov 4 at 6 pm"><button class="btn btn-sm" data-wbdel="oth" type="button">✕</button></div>`);
      el.querySelector("#qe-wb-oth .speaker-row:last-child .wb-other")?.focus();
    }
    if (e.target.dataset.wbdel) e.target.closest(".speaker-row").remove();
    // announcements rows
    if (e.target.id === "qe-ann-add") {
      el.querySelector("#qe-ann-rows").insertAdjacentHTML("beforeend", `
        <div class="speaker-row">
          <span class="ann-dot">•</span>
          <input class="ann-line" autocomplete="off" placeholder="Announcement">
          <button class="btn btn-sm ann-del" type="button">✕</button>
        </div>`);
      el.querySelector("#qe-ann-rows .speaker-row:last-child .ann-line")?.focus();
    }
    if (e.target.classList.contains("ann-del")) e.target.closest(".speaker-row").remove();
    // speaker group rows (data-spkadd names the kind's row container)
    if (e.target.dataset.spkadd) {
      const wrap = el.querySelector(`.qe-spk-rows[data-kind="${e.target.dataset.spkadd}"]`);
      wrap.insertAdjacentHTML("beforeend", `
        <div class="spk-row" style="display:flex;gap:.4rem;align-items:center;margin-bottom:.35rem">
          <span class="spk-drag" title="Drag to reorder">⠿</span>
          <input class="spk-name" placeholder="Name" autocomplete="off" style="flex:1;min-width:0">
          ${SONG_TYPE(type) ? songFields({}, "spk-song", type) : `<input class="spk-topic" placeholder="Topic (optional)" autocomplete="off" style="flex:1">`}
          <label style="display:flex;align-items:center;gap:.25rem;font-size:.78rem;white-space:nowrap">
            <input type="checkbox" class="spk-conf"> Confirmed</label>
          <button class="btn btn-sm spk-del" type="button" title="Remove this speaker slot">✕</button>
        </div>`);
      wrap.querySelectorAll(".spk-row").forEach((r) => wireSongFields(r, "spk-song"));
      wrap.querySelector(".spk-row:last-child .spk-name")?.focus();
    }
    if (e.target.classList.contains("spk-del")) e.target.closest(".spk-row").remove();
    // "No speaker this Sunday" checkbox hides that kind's rows + add button
    if (e.target.classList.contains("spk-none")) {
      const kind = e.target.dataset.kind;
      const show = !e.target.checked;
      el.querySelector(`.qe-spk-rows[data-kind="${kind}"]`).style.display = show ? "" : "none";
      el.querySelector(`[data-spkadd="${kind}"]`).style.display = show ? "" : "none";
    }
  });

  // drag-and-drop: reorder speaker rows (grab the ⠿ handle; in the Youth
  // editor rows can also move between the Primary and Youth sections), and
  // drag one prayer's header onto the other prayer to swap them.
  let dragRow = null, dragPrayer = false;
  // rows are only draggable while the handle is held, so the text inputs
  // inside them keep normal selection behavior (touchstart covers iOS,
  // where the long-press drag needs draggable set before it begins)
  const armRow = (e) => {
    const handle = e.target.closest(".spk-row .spk-drag");
    if (handle) handle.closest(".spk-row").draggable = true;
  };
  el.addEventListener("mousedown", armRow);
  el.addEventListener("touchstart", armRow, { passive: true });
  el.addEventListener("dragstart", (e) => {
    const row = e.target.closest?.(".spk-row");
    const head = e.target.closest?.(".qe-prayer-head");
    if (row && row.draggable) { dragRow = row; row.classList.add("dragging"); }
    else if (head) dragPrayer = true;
    else return;
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", ""); } catch {}
  });
  el.addEventListener("dragover", (e) => {
    if (dragRow) {
      const wrap = e.target.closest(".qe-spk-rows") || e.target.closest(".spk-row")?.parentElement;
      if (!wrap || !wrap.classList.contains("qe-spk-rows")) return;
      e.preventDefault();
      const over = e.target.closest(".spk-row");
      if (over && over !== dragRow) {
        const r = over.getBoundingClientRect();
        wrap.insertBefore(dragRow, e.clientY < r.top + r.height / 2 ? over : over.nextSibling);
      } else if (!over && !wrap.contains(dragRow)) {
        wrap.appendChild(dragRow); // dropped into an empty section
      }
    } else if (dragPrayer) {
      const sect = e.target.closest(".qe-prayer-sect");
      if (sect) { e.preventDefault(); sect.classList.add("drop-target"); }
    }
  });
  el.addEventListener("dragleave", (e) => {
    e.target.closest?.(".qe-prayer-sect")?.classList.remove("drop-target");
  });
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    if (dragPrayer) {
      // two fixed slots, so any prayer-to-prayer drop is a swap of the fields
      el.querySelectorAll(".qe-prayer-sect").forEach((s) => s.classList.remove("drop-target"));
      if (e.target.closest(".qe-prayer-sect")) {
        [["name", "value"], ["org", "value"], ["conf", "checked"]].forEach(([f, prop]) => {
          const a = el.querySelector(`#qe-inv-${f}`), b = el.querySelector(`#qe-ben-${f}`);
          const t = a[prop]; a[prop] = b[prop]; b[prop] = t;
        });
        // the "confirmed by" notes belong to the pre-swap assignments — drop them
        el.querySelectorAll(".qe-prayer-sect .confirm-by").forEach((s) => s.remove());
      }
    }
  });
  el.addEventListener("dragend", () => {
    if (dragRow) { dragRow.classList.remove("dragging"); dragRow.draggable = false; dragRow = null; }
    dragPrayer = false;
    el.querySelectorAll(".qe-prayer-sect").forEach((s) => s.classList.remove("drop-target"));
  });

  // "+" on the Speakers pill: arrive with a fresh row inserted and focused
  if ((q.t === "spk" || q.t === "py") && q.add) {
    el.querySelector(`[data-spkadd="${q.t === "py" ? "youthSpeaker" : q.k}"]`)?.click();
  }

  // intermediate slot: Hymn / Special Musical # / Choir toggle
  el.querySelectorAll("[data-inter-mode]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const mode = btn.dataset.interMode;
      el.querySelector("#qe-inter-hymn-fields").style.display = mode === "hymn" ? "flex" : "none";
      el.querySelector("#qe-inter-musical-fields").style.display = mode === "musical" ? "block" : "none";
      el.querySelector("#qe-inter-choir-fields").style.display = mode === "choir" || mode === "youthChoir" ? "block" : "none";
      el.querySelectorAll("[data-inter-mode]").forEach((b) => b.classList.toggle("active", b === btn));
    }));

  // hymn number <-> title autofill on any paired hymn inputs in this modal
  el.querySelectorAll(".hymn-num").forEach((n) =>
    wireHymnAutofill(n, n.parentElement.querySelector(".hymn-title")));

  el.querySelector("#qe-cancel").addEventListener("click", closeModal);
  el.querySelector("#qe-save").addEventListener("click", async () => {
    const mutate = onSave(el);
    await patchMeeting(date, mutate);
    closeModal();
  });
  el.querySelector("input, select")?.focus();
}

function ensureQE(m, q) {
  let it = nthItem(m.items, q.k, q.o);
  if (!it) { it = blankItem(q.k); insertCanonical(m.items, it); }
  return it;
}

// Ward Business quick popup
function wbModal(date) {
  const m = meetings[date];
  if (!m) return;
  const wb = (m.items || []).filter((i) => i.kind === "wardBusiness");
  const sus = wb.flatMap((b) => b.sustainings || []);
  const rel = wb.flatMap((b) => b.releasings || []);
  const other = wb.flatMap(otherLines);
  const line = (p) => `<div>${esc(p.name)}${p.calling ? ` — <span class="row-sub">${esc(p.calling)}</span>` : ""}</div>`;
  const el = openModal(`
    <h3>Ward Business <span class="row-sub">· ${fmtDay(date, { year: true })}</span></h3>
    <div class="agenda-view">
      ${sus.length ? `<div class="mtg-sec-title">Sustainings</div>${sus.map(line).join("")}` : ""}
      ${rel.length ? `<div class="mtg-sec-title" style="margin-top:.7rem">Releasings</div>${rel.map(line).join("")}` : ""}
      ${other.length ? `<div class="mtg-sec-title" style="margin-top:.7rem">Other</div>${other.map((o) => `<div>${esc(o)}</div>`).join("")}` : ""}
      ${!sus.length && !rel.length && !other.length ? `<div class="empty-note">No ward business entered.</div>` : ""}
    </div>
    <div class="modal-actions">
      <div class="right">
        <button class="btn" id="wb-close">Close</button>
        ${canDo("sacrament", "edit") ? `<button class="btn btn-primary" id="wb-edit">Edit</button>` : ""}
      </div>
    </div>`);
  el.querySelector("#wb-close").addEventListener("click", closeModal);
  el.querySelector("#wb-edit")?.addEventListener("click", () => { closeModal(); editMeeting(date); });
}

// Homebound sacrament: the standing list lives in settings; who takes it to
// each member is assigned per Sunday and stored on the meeting (hbAssign map)
function hbModal(date) {
  const canEdit = canDo("sacrament", "edit");
  if (!homebound.length) {
    toast(canEdit ? "No homebound members yet — add them on the Home Sacrament tab" : "No homebound members on the list");
    return;
  }
  const m0 = meetings[date];
  const cur = m0?.hbAssign || {};
  const off = new Set(m0?.hbSkip || []);
  // per-week switch; older weeks with saved assignments count as enabled
  let on = m0?.hbOn ?? Object.keys(cur).length > 0;
  // groups of two brethren; by default one group covers every home.
  // Reconstructed from the saved per-member strings (unique values = groups).
  let sets = [];
  const memberSet = {};
  homebound.forEach((p) => {
    const s = cur[p.id];
    if (!s) return;
    let i = sets.indexOf(s);
    if (i < 0) { sets.push(s); i = sets.length - 1; }
    memberSet[p.id] = i;
  });
  if (!sets.length) sets.push("");
  sets = sets.map((s) => { const [a, ...r] = s.split(" & "); return [a || "", r.join(" & ")]; });
  homebound.forEach((p) => { if (memberSet[p.id] == null) memberSet[p.id] = 0; });

  const el = openModal(`
    <h3>Homebound Sacrament <span class="row-sub">· ${fmtDay(date, { year: true })}</span></h3>
    <p class="row-sub" style="margin:.2rem 0 .7rem">Who takes the sacrament to the homebound members this Sunday.${canEdit ? " One set of brethren covers every home unless you split into groups. Click a name to mark them not needed (at church)." : ""}</p>
    <div id="hb-body"></div>
    <div class="modal-actions">
      <div class="right">
        <button class="btn" id="hb-cancel">${canEdit ? "Cancel" : "Close"}</button>
        ${canEdit ? `<button class="btn btn-primary" id="hb-save">Save</button>` : ""}
      </div>
    </div>`);

  const memberRow = (p) => {
    const o = off.has(p.id);
    const multi = sets.length > 1;
    return `
      <div class="speaker-row hb-row${o ? " hb-off" : ""}${multi && !o ? " hb-inset" : ""}" data-pid="${esc(p.id)}">
        <div style="flex:1;min-width:0">
          <div class="hb-nm" title="Click to toggle: not needed this week (they'll be at church)">${esc(p.name)} <span class="hb-flag">Not needed</span></div>
          ${p.address ? `<div class="row-sub">${esc(p.address)}</div>` : ""}
        </div>
        ${multi && !o ? `<div class="chips">${sets.map((_, i) => `<button class="chip hb-pick ${(memberSet[p.id] ?? 0) === i ? "active" : ""}" data-g="${i}" type="button" title="Move to group ${i + 1}">${i + 1}</button>`).join("")}</div>` : ""}
      </div>`;
  };

  const rerender = () => {
    const multi = sets.length > 1;
    const toggle = canEdit ? `<div style="margin-bottom:.7rem"><button class="chip hb-onoff ${on ? "active" : ""}" type="button">${on ? "✓ Enabled this Sunday" : "Off this Sunday — tap to enable"}</button></div>` : "";
    if (!on) {
      el.querySelector("#hb-body").innerHTML = toggle + `<div class="empty-note">${canEdit ? "Not taking the sacrament out this week." : "No homebound sacrament this week."}</div>`;
      return;
    }
    let body = toggle;
    if (canEdit) {
      body += `<div class="row-sub" style="font-weight:700;margin-bottom:.25rem">Assigned Brethren</div>`;
      // when split, each member sits under the group of brethren covering them
      const activeOf = (i) => homebound.filter((p) => !off.has(p.id) && (memberSet[p.id] ?? 0) === i);
      body += sets.map((s, i) => `
        <div class="speaker-row hb-set-row" data-set="${i}">
          ${multi ? `<span class="hb-set-tag">Group ${i + 1}</span>` : ""}
          <input class="hb-s1" autocomplete="off" value="${esc(s[0])}">
          <input class="hb-s2" autocomplete="off" value="${esc(s[1])}">
          ${multi ? `<button class="btn btn-sm hb-setdel" type="button" title="Remove this group">✕</button>` : ""}
        </div>
        ${multi ? `<div class="hb-group-members">${activeOf(i).map(memberRow).join("") || `<div class="row-sub hb-inset" style="padding:.15rem 0 .45rem">No homes in this group — use the number chips to move members here.</div>`}</div>` : ""}`).join("");
      body += `<button class="btn btn-sm" id="hb-addset" type="button">+ Split into another group</button>`;
      if (!multi) {
        body += `<div class="row-sub" style="font-weight:700;margin:.9rem 0 .2rem">Member</div>`;
        body += homebound.filter((p) => !off.has(p.id)).map(memberRow).join("");
      }
      const offList = homebound.filter((p) => off.has(p.id));
      if (offList.length) body += `<div style="margin-top:.5rem">${offList.map(memberRow).join("")}</div>`;
    } else {
      body += `<div class="row-sub" style="font-weight:700;margin-bottom:.2rem">Member</div>`;
      const ordered = [...homebound].sort((x, y) => (off.has(x.id) ? 1 : 0) - (off.has(y.id) ? 1 : 0));
      body += ordered.map((p) => {
        const o = off.has(p.id);
        return `
        <div class="speaker-row hb-row${o ? " hb-off" : ""}">
          <div style="flex:1;min-width:0">
            <div class="hb-nm">${esc(p.name)}</div>
            ${p.address ? `<div class="row-sub">${esc(p.address)}</div>` : ""}
          </div>
          <div style="flex:1">${o ? `<span class="row-sub">Not needed this week</span>` : cur[p.id] ? esc(cur[p.id]) : `<span class="row-sub">— not assigned yet</span>`}</div>
        </div>`;
      }).join("");
    }
    el.querySelector("#hb-body").innerHTML = body;
  };
  rerender();

  el.querySelector("#hb-cancel").addEventListener("click", closeModal);
  if (!canEdit) return;
  // pull typed values out of the group inputs before any re-render
  const syncSets = () => {
    el.querySelectorAll(".hb-set-row").forEach((r) => {
      sets[Number(r.dataset.set)] = [r.querySelector(".hb-s1").value, r.querySelector(".hb-s2").value];
    });
  };
  el.addEventListener("click", (e) => {
    if (e.target.classList.contains("hb-onoff")) { syncSets(); on = !on; rerender(); return; }
    if (e.target.id === "hb-addset") { syncSets(); sets.push(["", ""]); rerender(); return; }
    if (e.target.classList.contains("hb-setdel")) {
      syncSets();
      const i = Number(e.target.closest(".hb-set-row").dataset.set);
      sets.splice(i, 1);
      Object.keys(memberSet).forEach((pid) => {
        if (memberSet[pid] === i) memberSet[pid] = 0;
        else if (memberSet[pid] > i) memberSet[pid]--;
      });
      rerender(); return;
    }
    if (e.target.classList.contains("hb-pick")) {
      syncSets();
      memberSet[e.target.closest(".hb-row").dataset.pid] = Number(e.target.dataset.g);
      rerender(); return;
    }
    if (e.target.closest(".hb-nm") && e.target.closest(".hb-row")) {
      syncSets();
      const pid = e.target.closest(".hb-row").dataset.pid;
      off.has(pid) ? off.delete(pid) : off.add(pid);
      rerender();
    }
  });
  el.querySelector("#hb-save")?.addEventListener("click", async () => {
    syncSets();
    const groupStr = (i) => (sets[i] || []).map((s) => s.trim()).filter(Boolean).join(" & ");
    const assign = {};
    homebound.forEach((p) => {
      const v = groupStr(memberSet[p.id] ?? 0);
      if (v) assign[p.id] = v; // kept even for not-needed members, so toggling back restores
    });
    await patchMeeting(date, (mm) => { mm.hbAssign = assign; mm.hbSkip = [...off]; mm.hbOn = on; });
    closeModal();
  });
}

// ===== View modal =====
// Printed two-up program for one Sunday (2026-09-19) — see program.js
// Ward council for the back of the program: everyone marked "Ward council member" on the Users page —
// name, calling ("Relief Society President") and mobile number. Bishopric first, then by organization.
let councilPeople = [];
let mainAnnList = []; // settings/mainAnnouncements — the old home of main announcements; see carryMainOver
// "Main" became a tag on an ordinary announcement (Jordan, 2026-12-20). Any main announcement still kept the old
// way is carried over once — by the first person who can edit — as a ward announcement with the tag, same wording,
// same Sundays, same places; then the old list is emptied.
let carrying = false;
async function carryMainOver() {
  if (carrying || !mainAnnList.length || !canDo("sacrament", "edit")) return;
  carrying = true;
  try {
    for (const a of mainAnnList) {
      if (!a || !a.title || !a.from || !a.to) continue;
      await setDoc(doc(db, "orgAnnouncements", "m_" + (a.id || a.from)), { org: "Ward", text: String(a.title), from: a.from, to: a.to, updatedMs: Date.now(),
        main: { on: true, from: "", to: "", front: a.front !== false, back: a.back !== false, note: String(a.note || "") } });
    }
    await setDoc(doc(db, "settings", "mainAnnouncements"), { list: [] });
  } catch (e) { console.warn("[sacrament] carry main announcements over", e); }
  carrying = false;
}
const COUNCIL_ORDER = ["bishopric", "elders quorum", "relief society", "young men", "young women", "primary", "sunday school"];
function councilList() {
  const title = (u) => {
    const org = String(u.organization || "").trim(), call = String(u.calling || "").trim();
    if (!org || /bishopric/i.test(org) || call.toLowerCase().includes(org.toLowerCase())) return call || org;
    return call ? `${org} ${call}` : org;
  };
  // On a week when the back of the program is too full, the ward council is shortened rather than the page shrunk,
  // keeping people in this order (Jordan, 2026-12-20): 1 executive secretary, 2 Elders Quorum, 3 Relief Society,
  // 4 Young Women, 5 Primary, 6 bishopric, then everyone else.
  const prio = (u) => { const org = String(u.organization || "").toLowerCase(), c = String(u.calling || "").toLowerCase(), both = org + " " + c;
    return /exec/.test(c) ? 1 : /elder/.test(both) ? 2 : /relief/.test(both) ? 3 : /young women/.test(both) ? 4 : /primary/.test(both) ? 5 : /bishop/.test(both) || /^ward clerk$/.test(c) ? 6 : 7; };
  const rank = (u) => { const i = COUNCIL_ORDER.indexOf(String(u.organization || "").trim().toLowerCase()); return i < 0 ? COUNCIL_ORDER.length : i; };
  // within an organization: bishop / president, 1st counselor, 2nd counselor, secretary, clerk, then anyone else
  const lead = (u) => { const c = String(u.calling || "").trim().toLowerCase();
    return c === "bishop" ? 0 : /president/.test(c) && !/counselor|secretary/.test(c) ? 1 : /(1st|first)\s+counselor/.test(c) ? 2 : /(2nd|second)\s+counselor/.test(c) ? 3 : /counselor/.test(c) ? 4 : /secretary/.test(c) ? 5 : /clerk/.test(c) ? 6 : 7; };
  return [...councilPeople].sort((a, b) => rank(a) - rank(b) || lead(a) - lead(b) || (a.name || "").localeCompare(b.name || ""))
    .map((u) => ({ name: u.name || "", title: title(u), phone: fmtPhone(u.phone), prio: prio(u) }));
}

setProgramCtxProvider((date) => programCtx(date)); // the announcement form's Preview draws the program from this
export function programCtx(date) {
  const labels = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.label]));
  // presiding defaults to the first name on the bishopric list (Bishop Christensen) when the plan leaves it blank
  // birthdays for the back (2026-12-13): this Sunday through Saturday, plus the week after when that Sunday has no meeting
  // the back also carries the coming activities (Activities page) and the ward council with phone numbers (Users page) (2026-12-20)
  // …and any main announcement running that Sunday (front strip and / or a box leading the announcements)
  // the main item that Sunday (a star in the week view wins over the announcements' own Main ticks); the one printed as
  // the lead line is not repeated in the list under it
  const mains = mainsFor(date, mainAnnList, allActivities()), lead = new Set(mains.filter((x) => x.kind === "ann" && (x.front || x.back)).map((x) => x.id));
  // Banners (Jordan, 2026-12-21): up to three at the top of the back page — activities ticked as a banner and plain
  // announcements ticked the same way, the soonest first (an activity by its day, an announcement by its last day).
  // One past the third prints where it normally would; an announcement that is a banner is not repeated in the list.
  const annNow = activeYouth(orgAnnouncements(), date), acts0 = programActivities(date);
  const annB = annNow.filter((a) => a.banner && !lead.has(a.id) && (!a.bannerOn.length || a.bannerOn.includes(date)));
  const top = [...acts0.filter((a) => a.feature === "activity").map((a) => ({ k: a.date, act: a })), ...annB.map((a) => ({ k: a.to, ann: a }))].sort((x, y) => x.k.localeCompare(y.k)).slice(0, BANNER_MAX);
  const topActs = new Set(top.filter((t) => t.act).map((t) => t.act)), topAnn = top.filter((t) => t.ann).map((t) => t.ann), isBanner = new Set(topAnn.map((a) => a.id));
  const actsP = acts0.map((a) => (a.feature === "activity" && !topActs.has(a) ? { ...a, feature: "" } : a));
  // The hymn-words code on the printed program needs this Sunday's program online (2026-12-26): give it a share
  // link if it has none, or bring the shared copy up to date. Returns the link's code, or "" if it can't be shared.
  const ensureShare = async () => { const mm = meetings[date];
    if (!mm) return "";
    if (mm.shareToken) { if (canDo("sacrament", "edit")) await publishProgram(mm.shareToken, mm, programCtx(date)).catch(() => {}); return mm.shareToken; }
    if (!canDo("sacrament", "edit")) return "";
    const token = newShareToken();
    return (await patchMeeting(date, (x) => { x.shareToken = token; }, { quiet: true })) ? token : ""; }; // patchMeeting publishes it

  return { m: meetings[date], date, labels, ensureShare, canEdit: canDo("sacrament", "edit"), birthdays: programBirthdays(date), activities: actsP, bannerAnn: topAnn.map((a) => ({ id: a.id, org: a.org, title: a.text, sub: a.sub, to: a.to })), actById: (id) => allActivities().find((a) => a.id === id) || null, comingActivities: comingActivities(date), council: councilList(), mainAnn: mains, annAllowed: annOrgsAllowed(canDo("sacrament", "edit"), canDo("activities", "edit"), ctx.profile?.organization), youth: annNow.filter((a) => a.org !== "Ward" && !lead.has(a.id) && !isBanner.has(a.id)), wardAnn: annNow.filter((a) => a.org === "Ward" && !lead.has(a.id) && !isBanner.has(a.id)).map(annLine), refresh: () => programCtx(date), presidingDefault: bishopric[0] || "Bishop Christensen", conductingDefault: defaultConducting(date), fmtDate: (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) };
}
function openProgram(date) {
  if (!meetings[date]) return toast("Plan this Sunday first");
  openProgramDialog(programCtx(date));
}

function viewMeeting(date) {
  const m = meetings[date];
  const canEdit = canDo("sacrament", "edit");
  if (!m) {
    if (canEdit) return editMeeting(date);
    return toast("Not planned yet");
  }
  const el = openModal(`
    <h3>${fmtDay(date, { year: true })} <span class="row-sub">·${nthSunday(date) === 5 ? " 5th Sunday ·" : ""} ${esc(typeLabel(m, date))}</span>
      ${m.theme ? `<div class="theme-tag" style="margin-top:.2rem">“${themeHtml(m.theme)}”</div>` : ""}</h3>
    <div id="ag-wrap">${renderAgendaView(m, canEdit)}</div>
    <div class="modal-actions">
      <div style="display:flex;gap:.4rem;flex-wrap:wrap"><button class="btn" id="vw-print" title="Print or save as PDF">🖨 Print</button><button class="btn" id="vw-program" title="Two-up printed program">Program</button><button class="btn" id="vw-link" title="Copy a link, share, or text this agenda">🔗 Link</button></div>
      <div class="right">
        <button class="btn" id="vw-close">Close</button>
        ${canEdit ? `<button class="btn btn-primary" id="vw-edit">Edit</button>` : ""}
      </div>
    </div>`);
  el.querySelector("#vw-close").addEventListener("click", closeModal);
  el.querySelector("#vw-edit")?.addEventListener("click", () => { closeModal(); editMeeting(date); });
  el.querySelector("#vw-program").addEventListener("click", () => { closeModal(); openProgram(date); });
  el.querySelector("#vw-link").addEventListener("click", () => { closeModal(); shareMeeting(date); });
  // Print: swap in a clean print-only copy of the agenda and open the system
  // print dialog (which includes Save as PDF)
  el.querySelector("#vw-print").addEventListener("click", () => {
    const cur = meetings[date] || m;
    const holder = document.createElement("div");
    holder.id = "print-agenda";
    holder.innerHTML = `
      <h2 style="margin:0 0 .15rem">Sacrament Meeting</h2>
      <div style="color:#5b6675;margin-bottom:.8rem">${fmtDay(date, { year: true })}${nthSunday(date) === 5 ? " · 5th Sunday" : ""}${cur.type !== "sacrament" ? " · " + esc(typeLabel(cur, date)) : ""}</div>
      ${renderAgendaView(cur, false)}`;
    document.body.appendChild(holder);
    document.body.classList.add("printing");
    const cleanup = () => {
      holder.remove();
      document.body.classList.remove("printing");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 1500); // fallback for browsers that skip afterprint
  });
  if (!canEdit) return;
  const refresh = () => { el.querySelector("#ag-wrap").innerHTML = renderAgendaView(meetings[date] || m, canEdit); };
  const inlineNum = (holder, curVal, style, onCommit) => {
    holder.innerHTML = `<input value="${esc(String(curVal))}" style="${style}">`;
    const inp = holder.querySelector("input");
    inp.focus(); inp.select();
    let done = false;
    const commit = async () => {
      if (done) return; done = true;
      await onCommit(inp.value.trim());
      refresh();
    };
    inp.addEventListener("click", (ev) => ev.stopPropagation());
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commit(); }
      if (ev.key === "Escape") { ev.preventDefault(); done = true; refresh(); }
    });
    inp.addEventListener("blur", () => setTimeout(() => { if (!done) commit(); }, 100));
  };
  // drag a speaker / musical number up or down to reorder the program
  let dragIdx = null;
  const clearMarks = () => el.querySelectorAll(".ag-before").forEach((r) => r.classList.remove("ag-before"));
  el.addEventListener("dragstart", (e) => {
    const r = e.target.closest("[data-pidx]"); if (!r) return;
    dragIdx = Number(r.dataset.pidx);
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", ""); } catch {}
    r.classList.add("ag-dragging");
  });
  el.addEventListener("dragend", () => { dragIdx = null; clearMarks(); el.querySelectorAll(".ag-dragging").forEach((r) => r.classList.remove("ag-dragging")); });
  el.addEventListener("dragover", (e) => {
    const r = e.target.closest("[data-pidx]"); if (!r || dragIdx == null) return;
    e.preventDefault();
    clearMarks();
    if (Number(r.dataset.pidx) !== dragIdx) r.classList.add("ag-before");
  });
  el.addEventListener("drop", async (e) => {
    const r = e.target.closest("[data-pidx]"); if (!r || dragIdx == null) return;
    e.preventDefault();
    const from = dragIdx, to = Number(r.dataset.pidx);
    dragIdx = null; clearMarks();
    if (from === to) return;
    await patchMeeting(date, (mm) => {
      const items = mm.items || [];
      const [moved] = items.splice(from, 1);
      items.splice(to > from ? to - 1 : to, 0, moved);
      mm.items = items;
    });
    refresh();
  });
  el.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tedit]");
    if (t && !t.querySelector("input")) {
      const idx = Number(t.dataset.tedit);
      inlineNum(t, meetings[date]?.items?.[idx]?.time ?? "", "width:3.2rem;font:inherit;font-size:.8rem;padding:.05rem .2rem;border:1px solid var(--line);border-radius:4px",
        (v) => patchMeeting(date, (mm) => { if (mm.items[idx]) mm.items[idx].time = Math.max(0, Number(v) || 0); }));
    }
  });
}

function renderAgendaView(m, canEdit = false) {
  if (NO_MEETING(m.type)) {
    return `<div class="row-sub" style="margin-top:.4rem">🏛 ${esc(typeLabel(m, m.date))} — no ward sacrament meeting.${m.notes ? " " + esc(m.notes) : ""}</div>`;
  }
  // running clock: each item row shows the wall time it starts at
  const startStr = m.startTime || "9:00";
  const sm = /^(\d{1,2}):(\d{2})$/.exec(startStr.trim());
  let curClock = sm ? Number(sm[1]) * 60 + Number(sm[2]) : 9 * 60;
  const fmtClock = (t) => `${((Math.floor(t / 60) + 11) % 12) + 1}:${String(t % 60).padStart(2, "0")}`;
  let totalMin = 0;
  // clock chip + minutes; minutes are click-to-edit for bishopric (idx = items index)
  // 2026-09-13 — the readout no longer shows the running clock or minutes
  // (Jordan): those live in the planner. timeCell stays a no-op so the row
  // plumbing below is unchanged.
  const timeCell = () => "";
  // program rows (speakers, musical numbers, choir) are drag-to-reorder for
  // editors — the grip + data-pidx are what viewMeeting's drag wiring uses
  const PROGRAM_KINDS = [...SPEAKER_KINDS, "musical", "choir"];
  const row = (label, val, time, idx, cls, dragIdx) =>
    `<div class="ag-row${cls ? " " + cls : ""}${dragIdx != null ? " ag-prog" : ""}"${dragIdx != null ? ` draggable="true" data-pidx="${dragIdx}" title="Drag to reorder"` : ""}>${dragIdx != null ? `<span class="ag-grip" aria-hidden="true">⋮⋮</span>` : ""}<span class="ag-label">${esc(label)}:</span><span class="ag-val">${val}</span>${time ? timeCell(time, idx) : ""}</div>`;
  const head = [
    m.presiding ? row("Presiding", esc(m.presiding)) : "",
    condOf(m, m.date) ? row("Conducting", esc(condOf(m, m.date))) : "",
    row("Music conductor", m.chorister ? esc(m.chorister) : `<span class="row-sub">—</span>`),
    row("Organist", m.organist ? esc(m.organist) : `<span class="row-sub">—</span>`),
    m.prelude && (m.prelude.who || m.prelude.song) ? row("Prelude music", esc([m.prelude.who, m.prelude.song].filter(Boolean).join(" — "))) : "",
    `<div class="ag-head-break"></div>`,
  ].join("");
  const items = (m.items || []).map((it, itemIdx) => {
    const label = it.kind === "custom" ? (it.label || "Item") : it.kind === "choir" && it.youth ? "Youth Choir" : SPEAKER_KINDS.includes(it.kind) && isTestimony(it, m.type) ? "Testimony" : (KINDS[it.kind]?.label || it.kind);
    // sacrament administration is the meeting's center of gravity — set it
    // apart (older docs use kind "sacrament", newer defaults "blessing")
    if (it.kind === "sacrament" || it.kind === "blessing") {
      const who = it.kind === "blessing" ? [it.priest1, it.priest2].filter(Boolean).join(" & ") : "";
      return `<div class="ag-row ag-sacrament"><span class="ag-sac-label">${esc(KINDS[it.kind].label)}${who ? ` <span class="ag-sac-who">· ${esc(who)}</span>` : ""}</span>${it.time ? timeCell(it.time, itemIdx) : ""}</div>`;
    }
    // testimonies get their own tall centered band (fast Sundays)
    if (it.kind === "testimonies") {
      return `<div class="ag-row ag-sacrament ag-testimonies"><span class="ag-sac-label">${esc(KINDS.testimonies.label)}</span>${it.time ? timeCell(it.time, itemIdx) : ""}</div>`;
    }
    // primary/youth slots with nobody assigned (or marked none) stay off the agenda
    if ((it.kind === "primarySpeaker" || it.kind === "youthSpeaker") && (it.none || !it.name)) return "";
    let val = "";
    let extraBelow = ""; // full-width content box rendered under the row
    if (HYMN_KINDS.includes(it.kind)) {
      val = esc([it.num ? "#" + it.num : "", it.title].filter(Boolean).join(" ")) + (it.verses && (it.num || it.title) ? ` <span class="row-sub">· ${esc(versesShort(it.verses))}</span>` : "");
    } else if (SPEAKER_KINDS.includes(it.kind)) {
      val = it.none ? `<span class="row-sub">none this week</span>`
        : SONG_TYPE(m.type) ? esc(it.name || "") + (hasSong(it, m.type) ? `${it.name ? " " : ""}<span class="row-sub">· ${esc(songText(it, m.type))}</span>` : slotKind(it, m.type) === "talk" && it.topic ? esc(" — " + it.topic) : "")
        : esc([it.name, it.topic ? "— " + it.topic : ""].filter(Boolean).join(" "));
    } else if (PRAYER_KINDS.includes(it.kind)) {
      val = esc(it.name || "") + (prayerOrg(it, m.date) ? ` <span class="row-sub">(arranged by ${esc(prayerOrg(it, m.date))})</span>` : "");
    } else if (it.kind === "musical") {
      // performer on the first line; the piece (and accompanist) on its own line beneath (2026-09-13)
      val = esc(it.who || "")
        + (it.hymn ? `<div class="ag-piece">${esc(it.hymn)}${it.accompanist ? ` <span class="row-sub">(accompanist: ${esc(it.accompanist)})</span>` : ""}</div>`
                   : (it.accompanist ? ` <span class="row-sub">(accompanist: ${esc(it.accompanist)})</span>` : ""));
    } else if (it.kind === "choir") {
      val = esc(it.hymn || "") + (it.accompanist ? ` <span class="row-sub">(accompanist: ${esc(it.accompanist)})</span>` : "");
    } else if (it.kind === "blessing") {
      val = esc([it.priest1, it.priest2].filter(Boolean).join(" & "));
    } else if (it.kind === "babyBlessing") {
      val = esc(it.name || "") + (it.by ? ` <span class="row-sub">by ${esc(it.by)}</span>` : "");
    } else if (it.kind === "wardBusiness") {
      // releases first, then sustainings, each under its own heading — the order they're read from the pulpit (Jordan 11/01)
      const li = (t) => `<div class="ag-li">${t}</div>`; // hanging indent: a wrapped second line lines up with the text, not the bullet (Jordan 11/01)
      const person = (p) => li(`${esc(p.name)}${p.calling ? " — " + esc(p.calling) : ""}`);
      const groups = [];
      if ((it.releasings || []).length) groups.push(`<div class="ag-wb-h">Releases</div>${it.releasings.map(person).join("")}`);
      if ((it.sustainings || []).length) groups.push(`<div class="ag-wb-h">Sustainings</div>${it.sustainings.map(person).join("")}`);
      const oth = otherLines(it);
      if (oth.length) groups.push(`${groups.length ? `<div class="ag-wb-h">Other</div>` : ""}${oth.map((o) => li(esc(o))).join("")}`);
      if (groups.length) extraBelow = `<div class="ag-detail-box ag-detail-full">${groups.join("")}</div>`;
    } else if (it.kind === "announcements") {
      const lines = (it.text || "").split("\n").map((s) => s.trim()).filter(Boolean);
      if (lines.length) extraBelow = `<div class="ag-detail-box ag-detail-full">${lines.map((l) => `<div class="ag-li">${esc(l)}</div>`).join("")}</div>`;
    } else {
      val = esc(it.text || "");
    }
    // dividers fence the opening block (opening hymn + prayer) and the
    // closing block (closing hymn + prayer) into their own groups
    const breakBefore = it.kind === "closingHymn" || it.kind === "openingHymn" ? `<div class="ag-head-break"></div>` : "";
    const breakAfter = it.kind === "invocation" ? `<div class="ag-head-break"></div>` : "";
    // sacrament hymn joins the blue administration band as one grouped block
    const dragIdx = canEdit && PROGRAM_KINDS.includes(it.kind) ? itemIdx : null;
    const rowCls = it.kind === "sacramentHymn" ? "ag-sac-hymn" : (it.kind === "musical" || it.kind === "choir") ? "ag-music" : "";
    return breakBefore + row(label, val, it.time || "", itemIdx, rowCls, dragIdx) + extraBelow + breakAfter;
  }).join("");
  return `<div class="agenda-view" style="margin-top:.6rem">${head}${items}${m.notes ? row("Notes", esc(m.notes)) : ""}</div>`;
}

// ===== Sheet (spreadsheet) view — rebuilt 2026-12-13 =====
// One row per Sunday, one cell per assignment, for planning a whole year at a
// time. Every cell writes straight into that Sunday's plan (the same document
// the cards read), so the two views always agree. Columns can be hidden; the
// hidden ones are remembered on this device.
const SHEET_COLS = [
  ["type", "Type"], ["theme", "Theme"], ["conducting", "Conducting"],
  ["openingHymn", "Opening hymn"], ["sacramentHymn", "Sacrament hymn"], ["intermediateHymn", "Rest hymn"], ["closingHymn", "Closing hymn"],
  ["primary", "Primary speaker"], ["youth", "Youth speaker"], ["musical", "Special musical number"],
  ["spk0", "Speaker 1"], ["spk1", "Speaker 2"], ["spk2", "Speaker 3"],
  ["invocation", "Opening prayer"], ["benediction", "Closing prayer"],
];
const SHEET_WIDE = new Set(["openingHymn", "sacramentHymn", "intermediateHymn", "closingHymn"]);
const sheetHidden = new Set((() => {
  try { const v = JSON.parse(localStorage.getItem("sw-sac-sheet-hidden") || "null"); if (Array.isArray(v)) return v; } catch {}
  return ["theme", "conducting"]; // extras: there when wanted, out of the way until then
})());
const saveSheetHidden = () => { try { localStorage.setItem("sw-sac-sheet-hidden", JSON.stringify([...sheetHidden])); } catch {} };
let sheetSig = "";            // columns + Sundays of the grid now on screen
const sheetRows = new Map();  // date -> the row's html now on screen
let sheetSwapping = false;    // rows being swapped: ignore the focus events that causes
const sheetTypeLabel = (k) => (k === "sacrament" ? "Sacrament" : SHORT_TYPE[k] || k);
// Who is in Primary, Young Men or Young Women (2026-12-13): settings/groups { people: [{ n: "First Last", g: "p" | "ym" | "yw" }] }.
// Their names are shaded in the Sheet and on Print / PDF. Matched by name, whatever the capitals.
const GROUPS = [["p", "Primary"], ["ym", "Young Men"], ["yw", "Young Women"]];
let groupMap = new Map();   // "first last" → "p" | "ym" | "yw"
let groupNames = new Map(); // "first last" → the name as it was typed
const annOpen = new Set(); // announcements whose details are open on the Sunday cards: "date|key"
const groupKey = (name) => String(name || "").replace(/\s+/g, " ").trim().toLowerCase();
const groupOf = (name) => groupMap.get(groupKey(name)) || "";

function sheetRowHtml(date, cols, canEdit, today, thisWeek) {
  const m = meetings[date];
  const type = m?.type || defaultTypeFor(date);
  const noMeet = NO_MEETING(type);
  const items = noMeet ? [] : itemsFor(m, date);
  const dis = canEdit ? "" : "disabled";
  const at = (col, part = "") => `data-k="${date}|${col}${part}" data-col="${col}${part}" data-date="${date}"`;
  const off = (note = "", title = "") => `<td class="sh-off"${title ? ` title="${esc(title)}"` : ""}>${note}</td>`;
  const first = (k) => items.find((i) => i.kind === k);
  const nameCell = (col, cell, kind, o, value, ph = "", extra = "") =>
    `<td${groupOf(value) ? ` class="grp-${groupOf(value)}"` : ""}><input class="cell-in" ${at(col)} data-cell="${cell}" data-kind="${kind}" data-o="${o}" value="${esc(value || "")}" placeholder="${esc(ph)}" autocomplete="off" ${dis}>${extra}</td>`;
  const hymnCell = (kind) => {
    const it = first(kind), sac = kind === "sacramentHymn";
    return `<td><div class="hymn-cell">
      <input class="cell-in cell-num" list="${sac ? "dl-sac-hymn-nums" : "dl-hymn-nums"}" autocomplete="off" ${at(kind, "#")} data-cell="hymnNum" data-kind="${kind}" value="${esc(it?.num || "")}" title="Hymn number" inputmode="numeric" ${dis}>
      <input class="cell-in" list="${sac ? "dl-sac-hymn-titles" : "dl-hymn-titles"}" autocomplete="off" title="${esc(it?.title || "Hymn name")}" ${at(kind)} data-cell="hymnTitle" data-kind="${kind}" value="${esc(it?.title || "")}" ${dis}>
    </div></td>`;
  };
  const more = (n, what) => (n > 0 ? `<span class="sh-more" title="${n} more ${what} this Sunday — see the card">+${n}</span>` : "");
  const spkCell = (col, kind, o) => {
    if (NO_SPEAKERS(type)) return off("", type === "fast" ? "Testimonies — no assigned speakers" : "Primary program — no assigned speakers");
    const list = items.filter((i) => i.kind === kind);
    const it = list[o];
    const none = kind !== "speaker" && list.some((s) => s.none);
    const real = list.filter((s) => !s.none).length;
    const extra = kind === "speaker" ? (o === 2 ? more(real - 3, "speaker(s)") : "") : more(real - 1, kind === "primarySpeaker" ? "primary speaker(s)" : "youth speaker(s)");
    // a program slot that is a hymn or a musical number with nobody named says so in grey
    const g = it && !it.name && hasSong(it, type) ? songOf(it, type) : null;
    const ph = none ? "none" : g ? "♪ " + (g.title || (g.num ? "#" + g.num : g.by)) : "";
    return nameCell(col, "spkName", kind, o, it && !it.none ? it.name : "", ph, extra);
  };
  const cells = {
    type: () => `<td class="sh-type${type !== "sacrament" ? " has-type" : ""}"><select class="cell-sel" ${at("type")} data-cell="type" ${dis}>
        ${MEETING_TYPES.map(([k]) => `<option value="${k}" ${type === k ? "selected" : ""}>${esc(sheetTypeLabel(k))}</option>`).join("")}</select></td>`,
    theme: () => `<td><input class="cell-in cell-theme" ${at("theme")} data-cell="theme" value="${esc(m?.theme || "")}" autocomplete="off" ${dis}></td>`,
    conducting: () => `<td><select class="cell-sel" ${at("conducting")} data-cell="conducting" ${dis}>
        <option value="">—</option>
        ${bishopric.map((n) => `<option value="${esc(n)}" ${condOf(m, date) === n ? "selected" : ""}>${esc(n)}</option>`).join("")}
        ${condOf(m, date) && !bishopric.includes(condOf(m, date)) ? `<option value="${esc(condOf(m, date))}" selected>${esc(condOf(m, date))}</option>` : ""}</select></td>`,
    openingHymn: () => hymnCell("openingHymn"),
    sacramentHymn: () => hymnCell("sacramentHymn"),
    closingHymn: () => hymnCell("closingHymn"),
    intermediateHymn: () => {
      if (first("intermediateHymn")) return hymnCell("intermediateHymn");
      const main = items[mainSlotIdx(items)];
      // the middle of the meeting holds a rest hymn OR a musical / choir number, the same as on the card
      if (main && (main.kind === "choir" || main.who || main.hymn || main.accompanist)) {
        const what = main.kind === "choir" ? "choir number" : "musical number";
        return off(what, `This Sunday has a ${what} in place of the rest hymn`);
      }
      if (type === "fast" && !main) return off("", "No rest hymn in a fast & testimony meeting");
      return hymnCell("intermediateHymn");
    },
    primary: () => spkCell("primary", "primarySpeaker", 0),
    youth: () => spkCell("youth", "youthSpeaker", 0),
    musical: () => {
      const all = items.filter((i) => i.kind === "musical");
      const choir = first("choir");
      if (!all.length && choir) {
        return `<td class="sh-note${canEdit ? " st-click" : ""}"${canEdit ? ` data-date="${date}" data-qe='{"t":"inter"}' title="Click to change"` : ""}>${choir.youth ? "Youth choir" : "Choir"}${choir.hymn ? " — " + esc(choir.hymn) : ""}</td>`;
      }
      if (type === "fast" && !all.length) return off("", "No musical number in a fast & testimony meeting");
      return nameCell("musical", "musWho", "musical", 0, all[0]?.who, "", more(all.length - 1, "musical number(s)"));
    },
    spk0: () => spkCell("spk0", "speaker", 0),
    spk1: () => spkCell("spk1", "speaker", 1),
    spk2: () => spkCell("spk2", "speaker", 2),
    invocation: () => nameCell("invocation", "prayerName", "invocation", 0, first("invocation")?.name, ORG_ABBR[prayerOrg(first("invocation"), date)] || prayerOrg(first("invocation"), date)), // grey RS / EQ = who arranges it, until a name is in
    benediction: () => nameCell("benediction", "prayerName", "benediction", 0, first("benediction")?.name, ORG_ABBR[prayerOrg(first("benediction"), date)] || prayerOrg(first("benediction"), date)),
  };
  const d = new Date(date + "T12:00:00");
  const nth = nthSunday(date);
  const cls = [date < today ? "sh-past" : "", noMeet ? "sh-conf" : "", type === "fast" ? "sh-fast" : "", nth === 1 ? "sh-month" : "", date === thisWeek ? "sh-now" : ""].filter(Boolean).join(" ");
  return `<tr data-date="${date}" class="${cls}">
    <th scope="row" class="sh-week" data-view="${date}" title="Open this Sunday">${esc(d.toLocaleDateString("en-US", { month: "short", day: "numeric" }))}${nth === 5 ? ` <span class="nth-pill nth-5">5th</span>` : ""}</th>
    ${cols.map(([k]) => (noMeet && k !== "type" ? off() : cells[k]())).join("")}
  </tr>`;
}

// the cell being typed in, so a row swapped underneath it can hand the typing back
function sheetFocus(wrap) {
  const a = document.activeElement;
  if (!a?.dataset?.k || !wrap.contains(a)) return null;
  const keep = { k: a.dataset.k, tag: a.tagName, value: a.value, dirty: a.tagName === "INPUT" && a.value !== a.defaultValue };
  try { keep.s = a.selectionStart; keep.e = a.selectionEnd; } catch {}
  return keep;
}
function sheetRefocus(wrap, keep) {
  if (!keep) return;
  if (document.activeElement?.dataset?.k === keep.k) return; // its row was not touched
  const el = [...wrap.querySelectorAll("[data-k]")].find((x) => x.dataset.k === keep.k);
  if (!el || el.disabled) return;
  el.focus({ preventScroll: true });
  if (keep.dirty) el.value = keep.value; // typed but not saved yet: it saves when the cell is left (defaultValue still holds the saved text)
  try { if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch {}
}
function sheetStatus(text) {
  const el = document.getElementById("sheet-status");
  if (el) el.textContent = text;
}
// same column, next row down (or up) that has that cell; rows where it is greyed are stepped over
function sheetMove(el, dir) {
  let tr = el.closest("tr");
  while ((tr = dir > 0 ? tr.nextElementSibling : tr.previousElementSibling)) {
    const t = [...tr.querySelectorAll("[data-col]")].find((x) => x.dataset.col === el.dataset.col && !x.disabled);
    if (t) { t.focus(); t.select?.(); return true; }
  }
  return false;
}
function sheetCommitIfChanged(el) {
  if (el.disabled || el.value === el.defaultValue) return;
  el.defaultValue = el.value; // one save per change
  commitCell(el);
}

// ---- Fill a column from a pasted list (2026-12-13) ----
// One line per Sunday: a date, then a name ("Jan 17  Tessa Marlow", "1/17, Tessa Marlow", "2027-01-17 Tessa Marlow").
// The lines are checked against the year on screen and shown before anything is saved; each name is then saved
// exactly as if it had been typed into that cell.
const FILL_COLS = [
  ["primary", "Primary speaker", { cell: "spkName", kind: "primarySpeaker", o: 0 }],
  ["youth", "Youth speaker", { cell: "spkName", kind: "youthSpeaker", o: 0 }],
  ["spk0", "Speaker 1", { cell: "spkName", kind: "speaker", o: 0 }],
  ["spk1", "Speaker 2", { cell: "spkName", kind: "speaker", o: 1 }],
  ["spk2", "Speaker 3", { cell: "spkName", kind: "speaker", o: 2 }],
  ["invocation", "Opening prayer", { cell: "prayerName", kind: "invocation", o: 0 }],
  ["benediction", "Closing prayer", { cell: "prayerName", kind: "benediction", o: 0 }],
];
const FILL_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function parseFillLine(line, year) {
  const s = line.replace(/\u00a0/g, " ").trim();
  if (!s) return null;
  const SEP = "[\\s,;:|–—-]*";
  const mk = (y, mo, d, rest) => {
    const yy = y ? (String(y).length <= 2 ? 2000 + Number(y) : Number(y)) : year;
    const dt = new Date(yy, mo - 1, d, 12);
    const ok = mo >= 1 && mo <= 12 && dt.getMonth() === mo - 1 && dt.getDate() === Number(d);
    return ok ? { date: isoOf(dt), name: rest.replace(/\s+/g, " ").trim() } : { raw: s, err: "not a date" };
  };
  let m;
  if ((m = new RegExp("^(\\d{4})-(\\d{1,2})-(\\d{1,2})" + SEP + "(.*)$").exec(s))) return mk(m[1], Number(m[2]), Number(m[3]), m[4]);
  if ((m = new RegExp("^(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?" + SEP + "(.*)$").exec(s))) return mk(m[3], Number(m[1]), Number(m[2]), m[4]);
  if ((m = new RegExp("^([A-Za-z]{3,9})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?![\\d/])" + SEP + "(.*)$").exec(s))) {
    const mo = FILL_MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    if (mo) return mk(m[3], mo, Number(m[2]), m[4]);
  }
  return { raw: s, err: "starts with no date" };
}
function sheetFillModal() {
  const year = viewYear;
  const sundays = new Set(sundaysOfYear(year));
  const el = openModal(`
    <h3>Fill from a list <span class="row-sub">· ${year}</span></h3>
    <p class="row-sub" style="margin:.2rem 0 .6rem">One Sunday per line: the date, then the name — <b>Jan 17  First Last</b>, <b>1/17, First Last</b> or <b>${year}-01-17 First Last</b>. Nothing is saved until you press Save.</p>
    <label class="field"><span>Column</span><select id="fl-col">${FILL_COLS.map(([k, label]) => `<option value="${k}">${esc(label)}</option>`).join("")}</select></label>
    <textarea id="fl-text" class="src-ta fl-text" rows="9" placeholder="Jan 17  First Last&#10;Jan 24  First Last" spellcheck="false"></textarea>
    <label class="fl-replace"><input type="checkbox" id="fl-replace"> <span>Replace a name that is already there <span class="row-sub">(otherwise those Sundays are left alone)</span></span></label>
    <div id="fl-preview" class="fl-preview"></div>
    <div class="modal-actions"><span class="row-sub" id="fl-sum"></span><div class="right"><button class="btn" id="fl-cancel" type="button">Cancel</button><button class="btn btn-primary" id="fl-save" type="button" disabled>Save</button></div></div>`);
  el.classList.add("modal-wide");
  let todo = [];
  const check = () => {
    const [, , spec] = FILL_COLS.find(([k]) => k === el.querySelector("#fl-col").value);
    const replace = el.querySelector("#fl-replace").checked;
    const seen = new Set();
    const rows = el.querySelector("#fl-text").value.split("\n").map((l) => parseFillLine(l, year)).filter(Boolean).map((r) => {
      if (r.err) return { ...r, bad: r.err };
      const label = fmtDay(r.date);
      if (!r.name) return { ...r, label, bad: "no name on this line" };
      if (!sundays.has(r.date)) return { ...r, label, bad: r.date.slice(0, 4) !== String(year) ? `not in ${year} — pick that year at the top first` : "not a Sunday" };
      if (seen.has(r.date)) return { ...r, label, bad: "this Sunday is on an earlier line" };
      seen.add(r.date);
      const type = meetings[r.date]?.type || defaultTypeFor(r.date);
      if (NO_MEETING(type)) return { ...r, label, bad: `${sheetTypeLabel(type)} — no sacrament meeting` };
      if (spec.cell === "spkName" && NO_SPEAKERS(type)) return { ...r, label, bad: `${sheetTypeLabel(type)} — no speakers` };
      const cur = itemsFor(meetings[r.date], r.date).filter((i) => i.kind === spec.kind)[spec.o];
      const have = cur && !cur.none ? (cur.name || "") : "";
      if (have && have === r.name) return { ...r, label, skip: "already there" };
      if (have && !replace) return { ...r, label, skip: `has ${have} — left alone` };
      return { ...r, label, note: have ? `replaces ${have}` : "" };
    });
    todo = rows.filter((r) => !r.bad && !r.skip);
    const bad = rows.filter((r) => r.bad).length, skip = rows.filter((r) => r.skip).length;
    el.querySelector("#fl-preview").innerHTML = rows.map((r) => `<div class="fl-row${r.bad ? " fl-bad" : r.skip ? " fl-skip" : ""}"><span class="fl-d">${esc(r.label || "?")}</span><span class="fl-n">${esc(r.name || r.raw || "")}</span><span class="fl-s">${esc(r.bad || r.skip || r.note || "")}</span></div>`).join("");
    el.querySelector("#fl-sum").textContent = rows.length ? `${todo.length} to save${skip ? ` · ${skip} left alone` : ""}${bad ? ` · ${bad} can't be used` : ""}` : "";
    const btn = el.querySelector("#fl-save");
    btn.disabled = !todo.length; btn.textContent = todo.length ? `Save ${todo.length}` : "Save";
    return spec;
  };
  ["#fl-text", "#fl-col", "#fl-replace"].forEach((sel) => { el.querySelector(sel).addEventListener("input", check); el.querySelector(sel).addEventListener("change", check); });
  el.querySelector("#fl-cancel").addEventListener("click", closeModal);
  el.querySelector("#fl-save").addEventListener("click", async () => {
    const spec = check();
    const btn = el.querySelector("#fl-save");
    btn.disabled = true;
    let done = 0, failed = 0;
    for (const r of todo) { // one Sunday at a time, each through the same save a typed cell uses
      btn.textContent = `Saving ${done + failed + 1} of ${todo.length}…`;
      const ok = await commitCell({ dataset: { date: r.date, cell: spec.cell, kind: spec.kind, o: String(spec.o) }, value: r.name });
      if (ok) done++; else failed++;
    }
    closeModal();
    toast(failed ? `${done} saved, ${failed} not saved` : `${done} saved`);
  });
  el.querySelector("#fl-text").focus();
}

// ---- Groups: who is in Primary, Young Men, Young Women (2026-12-13) ----
function sheetGroupsModal() {
  // everyone already marked, plus every name in this year's Primary / Youth speaker and prayer cells
  const found = new Map(); // key → { n, g }
  sundaysOfYear(viewYear).forEach((d) => (meetings[d]?.items || []).forEach((it) => {
    if (!["primarySpeaker", "youthSpeaker", "invocation", "benediction"].includes(it.kind) || !it.name || it.none) return;
    const k = groupKey(it.name);
    if (!found.has(k)) found.set(k, { n: String(it.name).replace(/\s+/g, " ").trim(), g: "", guess: "" });
    if (it.kind === "primarySpeaker") found.get(k).guess = "p"; // a Primary speaker is in Primary unless you say otherwise
  }));
  groupMap.forEach((g, k) => { if (!found.has(k)) found.set(k, { n: groupNames.get(k) || k, g: "", guess: "" }); });
  found.forEach((v, k) => { v.g = groupMap.get(k) || v.guess || ""; });
  const lastFirst = (n) => { const p = n.split(" "); return (p[p.length - 1] + " " + n).toLowerCase(); };
  const rowHtml = (k, v) => `<div class="grp-row grp-${v.g}" data-k="${esc(k)}" data-n="${esc(v.n)}"><span class="grp-n">${esc(v.n)}</span>
      <select class="grp-sel"><option value="">—</option>${GROUPS.map(([g, label]) => `<option value="${g}"${v.g === g ? " selected" : ""}>${label}</option>`).join("")}</select></div>`;
  const el = openModal(`
    <h3>Groups <span class="row-sub">· Primary, Young Men, Young Women</span></h3>
    <p class="row-sub" style="margin:.2rem 0 .6rem">A marked name is shaded in the Sheet and on Print / PDF. Names from the Primary speaker column start as Primary. Nothing is saved until you press Save.</p>
    <div class="grp-paste">
      <textarea id="grp-text" class="src-ta" rows="3" placeholder="Paste or type names, one per line" spellcheck="false"></textarea>
      <div class="grp-paste-r"><select id="grp-as">${GROUPS.map(([g, label]) => `<option value="${g}">${label}</option>`).join("")}<option value="">— (clear)</option></select><button class="btn btn-sm" id="grp-mark" type="button">Mark these</button></div>
    </div>
    <div class="grp-list" id="grp-list">${[...found.entries()].sort((a, b) => lastFirst(a[1].n).localeCompare(lastFirst(b[1].n))).map(([k, v]) => rowHtml(k, v)).join("") || `<p class="row-sub">No names yet — fill the Primary and Youth speaker columns, or paste names above.</p>`}</div>
    <div class="modal-actions"><span class="row-sub" id="grp-sum"></span><div class="right"><button class="btn" id="grp-cancel" type="button">Cancel</button><button class="btn btn-primary" id="grp-save" type="button">Save</button></div></div>`);
  const list = el.querySelector("#grp-list");
  const tint = (row) => { row.className = "grp-row grp-" + row.querySelector(".grp-sel").value; };
  const sum = () => { const c = { p: 0, ym: 0, yw: 0 }; list.querySelectorAll(".grp-sel").forEach((x) => { if (c[x.value] !== undefined) c[x.value]++; }); el.querySelector("#grp-sum").textContent = GROUPS.map(([g, label]) => `${c[g]} ${label}`).join(" · "); };
  list.addEventListener("change", (e) => { const row = e.target.closest(".grp-row"); if (row) { tint(row); sum(); } });
  el.querySelector("#grp-mark").addEventListener("click", () => {
    const g = el.querySelector("#grp-as").value;
    const names = el.querySelector("#grp-text").value.split("\n").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!names.length) return toast("Type or paste the names first");
    names.forEach((n) => {
      const k = groupKey(n);
      let row = [...list.querySelectorAll(".grp-row")].find((r) => r.dataset.k === k);
      if (!row) { list.querySelector("p")?.remove(); list.insertAdjacentHTML("afterbegin", rowHtml(k, { n, g })); row = list.firstElementChild; }
      row.querySelector(".grp-sel").value = g; tint(row);
    });
    el.querySelector("#grp-text").value = "";
    sum();
    toast(`${names.length} marked — press Save to keep`);
  });
  el.querySelector("#grp-cancel").addEventListener("click", closeModal);
  el.querySelector("#grp-save").addEventListener("click", async () => {
    const people = [...list.querySelectorAll(".grp-row")].map((r) => ({ n: r.dataset.n, g: r.querySelector(".grp-sel").value })).filter((x) => x.g);
    try {
      await setDoc(doc(db, "settings", "groups"), { people, updatedAt: serverTimestamp() });
      closeModal(); toast("Groups saved");
    } catch (err) { toast("Couldn't save: " + (err.code || err.message)); }
  });
  sum();
}

// one printable page: a title, a line under it, a table. Shared by the Sheet's Print / PDF and the Rising Generation Schedule.
function printDoc({ title, sub, heads, body, tight }) {
  const n = heads.length;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  @page { size: letter ${n > 6 ? "landscape" : "portrait"}; margin: .4in; }
  * { box-sizing: border-box; }
  body { margin: 0; font: ${n > 9 ? "8" : tight ? "8.8" : "9.5"}pt/${tight ? "1.15" : "1.25"} -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #111; }
  .bar { position: sticky; top: 0; display: flex; gap: .6rem; align-items: center; padding: .55rem .9rem; background: #1f2733; color: #fff; font: 600 14px/1.2 -apple-system, "Segoe UI", sans-serif; }
  .bar button { font: inherit; padding: .4rem .9rem; border: 0; border-radius: 6px; background: #fff; color: #1f2733; cursor: pointer; }
  .bar span { opacity: .8; font-weight: 400; }
  .page { padding: .3in .4in; max-width: ${n > 6 ? "11in" : "8.5in"}; margin: 0 auto; }
  h1 { font-size: 13pt; margin: 0 0 .02in; }
  .sub { color: #555; font-size: 8pt; margin-bottom: .07in; }
  table { border-collapse: collapse; width: 100%; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { border: 1px solid #c9ced6; padding: ${tight ? "1px" : "2.5px"} 6px; text-align: left; vertical-align: top; }
  thead th { background: #eaf1f8; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .03em; }
  tbody th { white-space: nowrap; width: 1%; font-weight: 700; }
  tbody th .k { margin-left: .5em; font-weight: 400; font-size: 7pt; color: #555; }
  td.off { background: #f1f2f4; color: #777; font-style: italic; font-size: 8pt; }
  td.ph { color: #9aa1ab; font-style: italic; }
  .grp-p { background: #fdefc3; color: #5c4300; } .grp-ym { background: #d6e7fb; color: #0f3d73; } .grp-yw { background: #f9d9e6; color: #7a1f46; }
  .top { display: flex; justify-content: space-between; align-items: flex-end; gap: .2in; }
  .key { display: flex; gap: .14in; font-size: 8.5pt; margin-bottom: .07in; } .key span { padding: 1.5px 9px; border-radius: 3px; font-weight: 600; }
  td .chip { padding: 0 5px; border-radius: 3px; margin-right: 3px; }
  tr.mo > * { border-top: 1.6px solid #6b7480; }
  @media print { .bar { display: none; } .page { padding: 0; max-width: none; } * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style></head><body>
<div class="bar"><button onclick="window.print()">🖨 Print</button><span>To make a PDF, choose “Save as PDF” as the printer.</span></div>
<div class="page">
  <div class="top"><div><h1>${esc(title)}</h1>
  <div class="sub">${esc(sub)} — printed ${esc(new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }))}</div></div>
  ${/class="grp-/.test(body) ? `<div class="key">${GROUPS.filter(([g]) => body.includes(`class="grp-${g}"`)).map(([g, label]) => `<span class="grp-${g}">${esc(label)}</span>`).join("")}</div>` : ""}</div>
  <table><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>
</div></body></html>`;
}

// ---- Rising Generation Schedule (2026-12-14; a window with filters and ways to send it, 2026-12-26) ----
// The year's Primary and youth speakers and the opening / closing prayers, shaded by group (Sheet ▸ Groups).
// Built from the plans each time, so it is always current. It can be shown for everyone or for one group (Primary,
// Young Men, Young Women) and sent as a PDF, a JPEG, or a link that needs no sign-in (js/rising.js draws all three).
const RG_COLS = [["primarySpeaker", "Primary speaker"], ["youthSpeaker", "Youth speaker"], ["invocation", "Opening prayer"], ["benediction", "Closing prayer"]];
function risingModel(year, filter = "all", names = "full") {
  const show = (n) => (names === "short" ? shortName(n) : n);
  let rows = sundaysOfYear(year).map((date) => {
    const m = meetings[date], type = m?.type || defaultTypeFor(date), d = new Date(date + "T12:00:00");
    const base = { month: d.getMonth(), week: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }), kind: type !== "sacrament" && !NO_MEETING(type) ? sheetTypeLabel(type) : "", mo: nthSunday(date) === 1 };
    if (NO_MEETING(type)) return { ...base, off: `${typeLabel(m, date)} — no sacrament meeting`, cells: [] };
    const items = itemsFor(m, date);
    const of = (k) => items.filter((i) => i.kind === k && !i.none && i.name).map((i) => String(i.name).trim()).map((n) => ({ n, g: groupOf(n) }));
    return { ...base, off: "", cells: RG_COLS.map(([k]) => { const speaker = k.endsWith("Speaker");
      if (speaker && NO_SPEAKERS(type)) return { names: [], blank: true };
      return { names: of(k) }; }) }; // an open prayer is left blank — no grey RS / EQ label (Jordan 2026-12-26)
  });
  rows = rows.map(({ month, ...r }) => ({ ...r, cells: r.cells.map((c) => ({ ...c, names: (c.names || []).map((x) => ({ n: show(x.n), g: x.g })) })) }));
  const key = GROUPS.map(([g]) => g).filter((g) => rows.some((r) => r.cells.some((c) => (c.names || []).some((x) => x.g === g))));
  const everyone = { year, filter: "all", title: `Rising Generation Schedule · ${year}`, label: "", sub: "Primary and youth speakers and prayers",
    asOf: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), heads: ["Week", ...RG_COLS.map(([, label]) => label)], key, rows };
  return risingFilter(everyone, filter); // one group: only their names, their Sundays, their columns
}
const risingPrintHtml = (m) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(m.title)}${m.label ? " — " + esc(m.label) : ""}</title>
<style>
  @page { size: letter portrait; margin: .4in; } * { box-sizing: border-box; }
  body { margin: 0; font: ${m.rows.length > 40 ? "8.8" : "9.5"}pt/${m.rows.length > 40 ? "1.15" : "1.25"} -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #111; }
  .bar { position: sticky; top: 0; display: flex; gap: .6rem; align-items: center; padding: .55rem .9rem; background: #1f2733; color: #fff; font: 600 14px/1.2 -apple-system, "Segoe UI", sans-serif; }
  .bar button { font: inherit; padding: .4rem .9rem; border: 0; border-radius: 6px; background: #fff; color: #1f2733; cursor: pointer; } .bar span { opacity: .8; font-weight: 400; }
  .page { padding: .3in .4in; max-width: 8.5in; margin: 0 auto; }
  ${RISING_CSS}
  @media print { .bar { display: none; } .page { padding: 0; max-width: none; } * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style></head><body>
<div class="bar"><button onclick="window.print()">🖨 Print</button><span>To make a PDF here, choose “Save as PDF” as the printer.</span></div>
<div class="page">${risingTable(m)}</div></body></html>`;

// The link (no sign-in): the schedule is copied to public/{token}, the same way a Sunday's program is shared. One link for
// each year + group + way of writing names; the token is kept in settings/risingShare so the link stays the same, and the
// copy is refreshed whenever the plans change while someone who can edit them has the app open.
let risingLinks = {};                 // "2027|all|full" → token
const risingSent = new Map();         // token → what was last published (to skip a write when nothing changed)
const risingKey = (year, filter, names) => `${year}|${filter}|${names}`;
const risingUrl = (token) => `${location.origin}${location.pathname.replace(/[^/]*$/, "")}schedule.html?s=${token}`;
async function publishRising(token, m) {
  const body = JSON.stringify(m);
  if (risingSent.get(token) === body) return;
  await setDoc(doc(db, "public", token), { kind: "rising", model: m, publishedAt: serverTimestamp() });
  risingSent.set(token, body);
}
let risingTimer = null;
function refreshRisingLinks() { // after the plans or the groups change: bring every shared copy up to date
  if (!canDo("sacrament", "edit") || !Object.keys(risingLinks).length) return;
  clearTimeout(risingTimer);
  risingTimer = setTimeout(() => { Object.entries(risingLinks).forEach(([k, token]) => { const [y, f, n] = k.split("|");
    publishRising(token, risingModel(Number(y), f, n)).catch((e) => console.warn("[rising] link not refreshed", e)); }); }, 2500);
}
function watchRisingLinks() {
  onSnapshot(doc(db, "settings", "risingShare"), (snap) => { risingLinks = (snap.exists() && snap.data().links) || {}; refreshRisingLinks(); }, () => {});
}

function openRisingGen() {
  // Opens to the schedule itself, easy to read on the site; Export holds the ways to send it (Jordan 2026-12-26).
  const year = viewYear, ed = canDo("sacrament", "edit");
  let filter = "all", names = "full", model = null;
  let canShare = false;
  try { canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([new Blob(["x"])], "x.jpg", { type: "image/jpeg" })] })); } catch {}
  const el = openModal(`<style>${RISING_CSS}</style>
    <div class="rg-head"><h3>Rising Generation Schedule · ${year}</h3></div>
    <div class="rg-bar"><span class="view-toggle" id="rg-filter">${[["all", "Everyone"], ...GROUPS].map(([g, label]) => `<button type="button" class="chip${g === "all" ? " active" : ""}" data-rgf="${g}">${esc(label)}</button>`).join("")}</span>
      <div class="rg-exp"><button type="button" class="btn btn-primary btn-sm" id="rg-export" aria-haspopup="true" aria-expanded="false">Export ▾</button>
        <div class="rg-menu hidden" id="rg-menu">
          <button type="button" data-rgx="pdf">⬇ PDF</button><button type="button" data-rgx="jpg">⬇ JPEG (picture)</button>
          ${canShare ? `<button type="button" data-rgx="share">📤 Share…</button>` : ""}${ed ? `<button type="button" data-rgx="link">🔗 Copy a link</button>` : ""}<button type="button" data-rgx="print">🖨 Print</button>
          <div class="rg-menu-names"><span>Names</span><span class="view-toggle"><button type="button" class="chip active" data-rgn="full">Full</button><button type="button" class="chip" data-rgn="short" title="First name and last initial — for a copy that may travel further">First + initial</button></span></div>
        </div></div>
      <span class="row-sub" id="rg-count"></span></div>
    <div class="rg-linkbox hidden" id="rg-linkbox"></div>
    <div class="rg-body" id="rg-body"></div>
    <div class="modal-actions"><span></span><div class="right"><button class="btn" id="rg-close" type="button">Close</button></div></div>`);
  el.classList.add("modal-wide", "rg-modal");
  const $ = (sel) => el.querySelector(sel);
  const fileName = (ext) => `${model.title.replace(" · ", " ")}${model.label ? " - " + model.label : ""}${names === "short" ? " (initials)" : ""}.${ext}`;
  const download = (blob, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const copyLink = async (u) => { try { await navigator.clipboard.writeText(u); toast("Link copied"); } catch { window.prompt("Copy this link", u); } };
  const linkBox = () => { const token = risingLinks[risingKey(year, filter, names)], box = $("#rg-linkbox"); if (!box) return;
    box.classList.toggle("hidden", !token); if (!token) return;
    box.innerHTML = `<span>🔗 <b>Anyone with this link can see this schedule</b>, no sign-in. It updates when the plans change.</span><input readonly value="${esc(risingUrl(token))}" id="rg-url"><button type="button" class="btn btn-sm" id="rg-copy">Copy</button><button type="button" class="btn btn-sm btn-ghost btn-danger" id="rg-stop">Stop sharing</button>`;
    $("#rg-url").addEventListener("focus", (e) => e.target.select());
    $("#rg-copy").addEventListener("click", () => copyLink(risingUrl(token)));
    $("#rg-stop").addEventListener("click", async () => { if (!confirm("Stop sharing this link? Anyone who has it will see “no longer active”.")) return;
      const links = { ...risingLinks }; delete links[risingKey(year, filter, names)];
      try { await deleteDoc(doc(db, "public", token)); await setDoc(doc(db, "settings", "risingShare"), { links, updatedAt: serverTimestamp() }); risingSent.delete(token); risingLinks = links; toast("Link turned off"); linkBox(); }
      catch (err) { toast("Couldn't turn it off: " + (err.code || err.message)); } }); };
  const draw = () => { model = risingModel(year, filter, names);
    $("#rg-body").innerHTML = risingView(model);
    const people = new Set(model.rows.flatMap((r) => r.cells.flatMap((c) => (c.names || []).map((x) => x.n))));
    const on = model.rows.filter((r) => r.cells.some((c) => (c.names || []).length)).length; // Sundays with somebody on them
    $("#rg-count").textContent = people.size ? `${on} Sunday${on === 1 ? "" : "s"} · ${people.size} ${people.size === 1 ? "person" : "people"}` : "Nobody on the schedule yet";
    $("#rg-export").disabled = !model.rows.length;
    linkBox(); };
  const menu = (open) => { $("#rg-menu").classList.toggle("hidden", !open); $("#rg-export").setAttribute("aria-expanded", open ? "true" : "false"); };
  $("#rg-export").addEventListener("click", (e) => { e.stopPropagation(); menu($("#rg-menu").classList.contains("hidden")); });
  $("#rg-menu").addEventListener("click", (e) => e.stopPropagation());
  el.addEventListener("click", () => menu(false));
  el.querySelectorAll("[data-rgf]").forEach((b) => b.addEventListener("click", () => { filter = b.dataset.rgf; el.querySelectorAll("[data-rgf]").forEach((x) => x.classList.toggle("active", x === b)); draw(); }));
  el.querySelectorAll("[data-rgn]").forEach((b) => b.addEventListener("click", () => { names = b.dataset.rgn; el.querySelectorAll("[data-rgn]").forEach((x) => x.classList.toggle("active", x === b)); draw(); }));
  $("#rg-close").addEventListener("click", closeModal);
  const acts = {
    print: () => openProgramWindow(risingPrintHtml(model)),
    jpg: () => download(canvasJpeg(risingCanvas(model)), fileName("jpg")),
    pdf: async () => download(await canvasPdf(risingCanvas(model)), fileName("pdf")),
    share: async () => { try { await navigator.share({ files: [new File([canvasJpeg(risingCanvas(model))], fileName("jpg"), { type: "image/jpeg" })], title: model.title }); } catch (err) { if (err?.name !== "AbortError") toast("Couldn't share it"); } },
    link: async () => { const k = risingKey(year, filter, names); let token = risingLinks[k];
      if (!token) { token = newShareToken(); const links = { ...risingLinks, [k]: token }; await publishRising(token, model); await setDoc(doc(db, "settings", "risingShare"), { links, updatedAt: serverTimestamp() }); risingLinks = links; }
      else await publishRising(token, model);
      linkBox(); await copyLink(risingUrl(token)); },
  };
  el.querySelectorAll("[data-rgx]").forEach((b) => b.addEventListener("click", async () => { menu(false);
    try { await acts[b.dataset.rgx](); } catch (err) { toast("Couldn't do that: " + (err.code || err.message || "try again")); } }));
  draw();
}

// ---- Print / save as PDF (2026-12-13) ----
// Exactly what the sheet shows: the Sundays in view and the columns that are not hidden, as a plain table.
// Hide columns first to get, say, only Week + Primary speaker + Youth speaker.
function sheetPrintHtml() {
  const table = document.querySelector("#panel-sacrament table.sheet2");
  if (!table) return "";
  const heads = [...table.tHead.rows[0].cells].map((th) => (th.querySelector(".sh-th")?.firstChild?.textContent || th.textContent).trim());
  const typeShown = heads.includes("Type");
  const body = [...table.tBodies[0].rows].map((tr) => {
    const date = tr.dataset.date;
    const type = meetings[date]?.type || defaultTypeFor(date);
    const d = new Date(date + "T12:00:00");
    // what kind of Sunday it is rides under the date when the Type column is not printed
    const kind = type !== "sacrament" && !typeShown && !NO_MEETING(type) ? `<span class="k">${esc(sheetTypeLabel(type))}</span>` : ""; // a conference row says so across the row instead
    const week = `<th>${esc(d.toLocaleDateString("en-US", { month: "short", day: "numeric" }))}${kind}</th>`;
    const cls = [nthSunday(date) === 1 ? "mo" : "", NO_MEETING(type) ? "nomtg" : ""].filter(Boolean).join(" ");
    if (NO_MEETING(type)) return `<tr class="${cls}">${week}<td colspan="${heads.length - 1}" class="off">${esc(typeLabel(meetings[date], date))} — no sacrament meeting</td></tr>`;
    const tds = [...tr.cells].slice(1).map((td) => {
      if (td.classList.contains("sh-off")) return `<td class="off">${esc(td.textContent.trim())}</td>`;
      const sel = td.querySelector("select");
      if (sel) return `<td>${esc(sel.selectedOptions[0]?.textContent.trim() === "—" ? "" : sel.selectedOptions[0]?.textContent.trim() || "")}</td>`;
      const ins = [...td.querySelectorAll("input")];
      if (ins.length === 2) return `<td>${esc([ins[0].value ? "#" + ins[0].value : "", ins[1].value].filter(Boolean).join(" "))}</td>`; // a hymn: number + name
      if (ins.length === 1) return ins[0].value ? `<td${groupOf(ins[0].value) ? ` class="grp-${groupOf(ins[0].value)}"` : ""}>${esc(ins[0].value)}</td>` : `<td class="ph">${esc(ins[0].placeholder || "")}</td>`; // nobody yet: the grey RS / EQ / none
      return `<td>${esc(td.textContent.trim())}</td>`;
    }).join("");
    return `<tr class="${cls}">${week}${tds}</tr>`;
  }).join("");
  return printDoc({ title: `Sacrament Meeting · ${viewYear}`, sub: heads.slice(1).join(" · "), heads, body, tight: table.tBodies[0].rows.length > 40 });
}
function sheetPrint() {
  const html = sheetPrintHtml();
  if (html) openProgramWindow(html);
}

function renderTable(wrap) {
  const canEdit = canDo("sacrament", "edit");
  const today = todayISO();
  const dates = viewDates();
  const thisWeek = upcomingSunday(); // marked only when that Sunday is in the year on screen
  const cols = SHEET_COLS.filter(([k]) => !sheetHidden.has(k));
  const sig = [canEdit ? 1 : 0, cols.map((c) => c[0]).join(","), dates.join(",")].join("~");
  const rowHtml = (d) => sheetRowHtml(d, cols, canEdit, today, thisWeek);

  // Same grid as before: swap only the rows that changed, so a save in one row
  // never interrupts typing in another (and typing in the same row is handed back).
  const table = wrap.querySelector("table.sheet2");
  if (table && sig === sheetSig) {
    const keep = sheetFocus(wrap);
    sheetSwapping = true;
    try {
      dates.forEach((d) => {
        const h = rowHtml(d);
        if (sheetRows.get(d) === h) return;
        const tr = table.querySelector(`tr[data-date="${d}"]`);
        if (!tr) return;
        sheetRows.set(d, h);
        tr.outerHTML = h;
      });
    } finally { sheetSwapping = false; }
    sheetRefocus(wrap, keep);
    return;
  }

  sheetSig = sig;
  sheetRows.clear();
  dates.forEach((d) => sheetRows.set(d, rowHtml(d)));
  const hiddenCols = SHEET_COLS.filter(([k]) => sheetHidden.has(k));
  wrap.innerHTML = `
    <div class="card table-card sheet-card">
      <div class="sheet-bar">
        <span class="row-sub" style="margin:0">${viewYear} · ${dates.length} Sunday${dates.length === 1 ? "" : "s"}${dates.length ? ` · ${fmtDay(dates[0])} – ${fmtDay(dates[dates.length - 1])}` : ""}</span>
        <span class="sheet-bar-r">
          <span class="row-sub" id="sheet-status" style="margin:0"></span>
          ${canEdit ? `<button class="btn btn-sm" id="sheet-fill-btn" type="button" title="Paste a schedule — one Sunday and one name per line — into a column">Fill from a list</button>` : ""}
          ${canEdit ? `<button class="btn btn-sm" id="sheet-groups-btn" type="button" title="Mark who is in Primary, Young Men or Young Women — their names are shaded here and on Print / PDF">Groups</button>` : ""}
          <button class="btn btn-sm" id="sheet-print-btn" type="button" title="Print the columns showing now, or save them as a PDF — hide the columns you don't want first">🖨 Print / PDF</button>
          <span class="sheet-cols-wrap">
            <button class="btn btn-sm" id="sheet-cols-btn" type="button">Columns${hiddenCols.length ? ` · ${hiddenCols.length} hidden` : ""} ▾</button>
            <div class="sheet-cols-menu hidden" id="sheet-cols-menu">
              ${SHEET_COLS.map(([k, label]) => `<label><input type="checkbox" data-colshow="${k}" ${sheetHidden.has(k) ? "" : "checked"}> ${esc(label)}</label>`).join("")}
              <button class="btn btn-sm" type="button" id="sheet-cols-all"${hiddenCols.length ? "" : " disabled"}>Show all columns</button>
            </div>
          </span>
        </span>
      </div>
      <div class="sheet-scroll">
        <table class="sheet2">
          <thead><tr>
            <th class="sh-week">Week</th>
            ${cols.map(([k, label]) => `<th class="${SHEET_WIDE.has(k) ? "sh-wide" : k === "type" ? "sh-typecol" : ""}"><span class="sh-th">${esc(label)}<button type="button" class="sh-hide" data-colhide="${k}" title="Hide this column (Columns brings it back)">✕</button></span></th>`).join("")}
          </tr></thead>
          <tbody>${dates.map((d) => sheetRows.get(d)).join("")}</tbody>
        </table>
      </div>
      <p class="row-sub" style="margin:.5rem 0 0">${canEdit ? "Type in a cell — it saves when you leave it, and the cards show the same thing. Enter moves down the column, Shift+Enter moves up, Tab moves across, Esc puts back what was there. Grey cells don't apply that Sunday." : "View only."} Click a date to open that Sunday.</p>
    </div>` + musicDatalists() + hymnDatalists();

  const card = wrap.querySelector(".sheet-card");
  card.addEventListener("click", (e) => {
    const hide = e.target.closest("[data-colhide]");
    if (hide) { sheetHidden.add(hide.dataset.colhide); saveSheetHidden(); render(); return; }
    const menu = card.querySelector("#sheet-cols-menu");
    if (e.target.closest("#sheet-cols-btn")) { menu.classList.toggle("hidden"); return; }
    if (e.target.closest("#sheet-cols-all")) { sheetHidden.clear(); saveSheetHidden(); render(); return; }
    if (e.target.closest("#sheet-fill-btn")) { sheetFillModal(); return; }
    if (e.target.closest("#sheet-print-btn")) { sheetPrint(); return; }
    if (e.target.closest("#sheet-groups-btn")) { sheetGroupsModal(); return; }
    if (!e.target.closest("#sheet-cols-menu")) menu.classList.add("hidden");
    const qe = e.target.closest("[data-qe]");
    if (qe) { quickEdit(qe.dataset.date, JSON.parse(qe.dataset.qe)); return; }
    const wk = e.target.closest("[data-view]");
    if (wk) viewMeeting(wk.dataset.view);
  });
  card.addEventListener("change", (e) => {
    const box = e.target.closest("[data-colshow]");
    if (box) {
      if (box.checked) sheetHidden.delete(box.dataset.colshow); else sheetHidden.add(box.dataset.colshow);
      saveSheetHidden();
      render();
      document.getElementById("sheet-cols-menu")?.classList.remove("hidden"); // the menu stays open to tick several
      return;
    }
    if (canEdit && e.target.matches("select.cell-sel[data-cell]")) commitCell(e.target);
  });
  if (!canEdit) return;
  // text cells save when focus leaves them (typed text handed back after a row swap still saves this way)
  card.addEventListener("focusout", (e) => {
    const el = e.target;
    if (sheetSwapping || !el.matches?.("input.cell-in[data-cell]")) return;
    // a moment later, once focus has landed in the next cell: the save redraws this row, and the redraw has to know where the cursor went (Tab along a row)
    setTimeout(() => sheetCommitIfChanged(el), 0);
  });
  card.addEventListener("keydown", (e) => {
    const el = e.target;
    if (!el.matches?.("input.cell-in[data-col]")) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (!sheetMove(el, e.shiftKey ? -1 : 1)) sheetCommitIfChanged(el);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !el.list) { // boxes with a hymn list keep the arrows for the list
      e.preventDefault();
      sheetMove(el, e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Escape") {
      el.value = el.defaultValue;
      el.select();
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && el.selectionStart === el.selectionEnd) {
      const right = e.key === "ArrowRight";
      if (el.selectionStart !== (right ? el.value.length : 0)) return; // still moving inside the text
      const row = [...el.closest("tr").querySelectorAll("input.cell-in:not([disabled]), select.cell-sel:not([disabled])")];
      const t = row[row.indexOf(el) + (right ? 1 : -1)];
      if (t) { e.preventDefault(); t.focus(); t.select?.(); }
    }
  });
}

// insert a table-created item at its canonical spot in the agenda
function insertCanonical(items, it) {
  // siblings stay together: a new item of a kind that already exists lands
  // right after the last one (default agendas put the intermediate hymn
  // between speakers, so a rank-based insert would split the speaker list)
  let last = -1;
  items.forEach((x, i) => { if (x.kind === it.kind) last = i; });
  if (last >= 0) { items.splice(last + 1, 0, it); return; }
  const r = CANON.indexOf(it.kind);
  let idx = items.findIndex((x) => CANON.indexOf(x.kind) > r);
  if (idx < 0) idx = items.length;
  items.splice(idx, 0, it);
}

async function patchMeeting(date, mutate, opts = {}) {
  const cur = meetings[date];
  const type = cur?.type || defaultTypeFor(date);
  const m = cur
    ? JSON.parse(JSON.stringify(cur))
    : { date, type, customType: "", theme: "", presiding: "", conducting: "", chorister: "", organist: "", items: defaultItems(type), notes: "" };
  mutate(m);
  m.updatedAt = serverTimestamp();
  try {
    await setDoc(doc(db, "meetings", date), m);
    if (!opts.quiet) toast("Saved");
    republish(m);
    return true;
  } catch (err) {
    toast("Couldn't save: " + (err.code || err.message));
    return false;
  }
}
// keep a shared (public) program in step with the plan (2026-09-20)
function republish(m) {
  if (!m?.shareToken) return;
  publishProgram(m.shareToken, m, programCtx(m.date)).catch((e) => console.warn("[program] republish", e));
}

function commitCell(el) {
  const { date, cell, kind } = el.dataset;
  const val = el.value;
  const v = val.trim();
  const named = (it) => { if (v !== (it.name || "")) { it.unconfirmed = false; it.confirmed = true; it.confirmedBy = ""; } it.name = v; }; // a new name counts as confirmed, the same as on the card
  sheetStatus("Saving…");
  return patchMeeting(date, (m) => {
    const ensure = (k) => {
      let it = m.items.find((i) => i.kind === k);
      if (!it) { it = blankItem(k, k.includes("Hymn") ? 3 : 2); insertCanonical(m.items, it); }
      return it;
    };
    // the rest hymn lives in the middle slot: an empty musical-number slot turns back into a hymn in place
    const ensureHymn = (k) => {
      if (k !== "intermediateHymn" || m.items.some((i) => i.kind === k)) return ensure(k);
      const main = m.items[mainSlotIdx(m.items)];
      if (main && (main.kind === "choir" || main.who || main.hymn || main.accompanist)) return null; // a number is there; the cell was grey
      setInterSlot(m, "hymn", { num: "", title: "" });
      return m.items.find((i) => i.kind === k);
    };
    if (cell === "type") {
      m.items = retypeItems(m.items, val); // keeps prayers / hymns / speakers across the switch
      m.type = val;
    } else if (cell === "theme") {
      m.theme = v;
    } else if (cell === "chorister") {
      m.chorister = v;
    } else if (cell === "organist") {
      m.organist = v;
    } else if (cell === "conducting") {
      m.conducting = val;
    } else if (cell === "hymnNum") {
      const it = ensureHymn(kind);
      if (!it) return;
      if (String(v) !== String(it.num || "")) it.verses = ""; // a different hymn: its verses go
      it.num = v;
      const t = hymnTitleForNum(it.num);
      if (t) it.title = t; // catalog match fills the title automatically
      warnIfBlocked(it.num);
    } else if (cell === "hymnTitle") {
      const it = ensureHymn(kind);
      if (!it) return;
      if (String(v) !== String(it.title || "")) it.verses = "";
      it.title = v;
      const n = hymnNumForTitle(it.title);
      if (n) it.num = n;
    } else if (cell === "prayerName") {
      named(ensure(kind));
    } else if (cell === "prayerOrg") {
      ensure(kind).org = val;
    } else if (cell === "spkName") {
      // the Nth slot of that kind; a name typed past the last slot adds one
      const o = Number(el.dataset.o) || 0;
      let it = m.items.filter((i) => i.kind === kind)[o];
      if (!it) { if (!v) return; it = blankItem(kind); insertCanonical(m.items, it); }
      if (v) it.none = false; // typing a name overrides a "none this week" mark
      named(it);
      // an added speaker slot (past the meeting type's usual number) goes away again when its name is cleared
      const usual = defaultItems(m.type).filter((i) => i.kind === kind).length;
      if (!v && kind === "speaker" && o >= usual && !it.topic && !hasSong(it, m.type)) m.items = m.items.filter((i) => i !== it);
    } else if (cell === "musWho") {
      const mus = m.items.find((i) => i.kind === "musical");
      if (mus) {
        if (v !== (mus.who || "")) { mus.unconfirmed = false; mus.confirmed = true; mus.confirmedBy = ""; }
        mus.who = v;
      } else if (v) {
        const main = m.items[mainSlotIdx(m.items)];
        if (!main || (main.kind === "intermediateHymn" && !main.num && !main.title)) {
          setInterSlot(m, "musical", { who: v, hymn: "", accompanist: "", confirmed: true }); // takes the empty rest-hymn slot, the same as on the card
        } else {
          // a rest hymn is already chosen: it stays, and the number is added beside it
          const it = blankItem("musical", 3); it.extra = true; it.who = v; it.confirmed = true;
          let at = -1;
          m.items.forEach((x, i) => { if (SLOT_KINDS.includes(x.kind)) at = i; });
          if (at < 0) insertCanonical(m.items, it); else m.items.splice(at + 1, 0, it);
        }
      }
    }
  }, { quiet: true }).then((ok) => { sheetStatus(ok ? "Saved " + new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "Not saved"); return ok; });
}

// =========================================================
// Editor
// =========================================================
let draft = null; // { items: [...] } being edited

function personSelect(id, value, extraBlankLabel) {
  const known = bishopric.includes(value);
  return `
    <select id="${id}" data-other="${id}-other">
      <option value="">${extraBlankLabel || "—"}</option>
      ${bishopric.map((n) => `<option value="${esc(n)}" ${value === n ? "selected" : ""}>${esc(n)}</option>`).join("")}
      <option value="__other__" ${value && !known ? "selected" : ""}>Other…</option>
    </select>
    <input id="${id}-other" placeholder="Name" value="${value && !known ? esc(value) : ""}"
      style="margin-top:.3rem;${value && !known ? "" : "display:none"}">`;
}

function readPersonSelect(el, id) {
  const sel = el.querySelector("#" + id);
  if (!sel) return "";
  return sel.value === "__other__" ? el.querySelector("#" + id + "-other").value.trim() : sel.value;
}

function editMeeting(date) {
  const m = meetings[date] || {};
  const type = m.type || defaultTypeFor(date);
  draft = {
    date, // the prayer rows open on whoever arranges the prayers that Sunday
    type, // the editor's speaker rows follow the meeting type (a Music Meeting has hymn boxes in place of the topic)
    items: m.items ? JSON.parse(JSON.stringify(m.items)) : defaultItems(type),
  };

  const el = openModal(`
    <h3>${fmtDay(date, { year: true })}${nthSunday(date) === 5 ? ` <span class="nth-pill nth-5">5th Sunday</span>` : ""}</h3>
    <div class="form-grid two-col">
      <label class="field">Meeting type
        <select id="mt-type">
          ${MEETING_TYPES.map(([k, l]) => `<option value="${k}" ${type === k ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </label>
      <label class="field" id="mt-custom-wrap" style="${type === "other" ? "" : "display:none"}">Custom name
        <input id="mt-custom" value="${esc(m.customType || "")}">
      </label>
      <label class="field full">Theme
        <input id="mt-theme" placeholder='e.g. "Repentance", "The Restoration"' value="${esc(m.theme || "")}">
      </label>
      <label class="field">Presiding ${personSelect("mt-presiding", m.presiding || (m.items ? "" : bishopric[0] || ""))}</label>
      <label class="field">Conducting ${personSelect("mt-conducting", m.conducting || defaultConducting(date))}</label>
      <label class="field">Music conductor <input id="mt-chorister" list="dl-conductors" value="${esc(m.chorister || "")}"></label>
      <label class="field">Organist <input id="mt-organist" list="dl-organists" value="${esc(m.organist || "")}"></label>
    </div>
    <div id="mt-agenda-wrap" style="${NO_MEETING(type) ? "display:none" : ""}">
      <div class="mtg-sec-title" style="margin-top:1rem;display:flex;justify-content:space-between;align-items:center">
        <span>Agenda &nbsp;<span class="row-sub" id="mt-total"></span></span>
        <span>
          <select id="mt-add-kind" style="font-size:.82rem;padding:.25rem">
            ${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("")}
          </select>
          <button class="btn btn-sm" id="mt-add-item" type="button">+ Add</button>
        </span>
      </div>
      <div id="mt-items"></div>
    </div>
    <label class="field" style="margin-top:.8rem">Notes
      <textarea id="mt-notes" rows="2">${esc(m.notes || "")}</textarea>
    </label>
    ${hymnDatalists()}
    <div class="modal-actions">
      ${meetings[date] ? `<button class="btn btn-ghost btn-danger" id="mt-clear">Clear plan</button>` : ""}
      <div class="right">
        <span id="mt-autosave" class="row-sub" style="align-self:center"></span>
        <button class="btn btn-primary" id="mt-save">Done</button>
      </div>
    </div>`);

  el.classList.add("modal-wide");
  renderItems(el);

  // ---- autosave: every field change (tab/blur/select) writes the plan ----
  const buildData = () => {
    syncDraft(el);
    const t = el.querySelector("#mt-type").value;
    return {
      date,
      type: t,
      customType: t === "other" ? el.querySelector("#mt-custom").value.trim() : "",
      theme: el.querySelector("#mt-theme").value.trim(),
      presiding: readPersonSelect(el, "mt-presiding"),
      conducting: readPersonSelect(el, "mt-conducting"),
      chorister: el.querySelector("#mt-chorister").value.trim(),
      organist: el.querySelector("#mt-organist").value.trim(),
      items: NO_MEETING(t) ? [] : draft.items,
      notes: el.querySelector("#mt-notes").value.trim(),
      updatedAt: serverTimestamp(),
    };
  };
  let autoTimer = null;
  const scheduleAutosave = () => {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(async () => {
      try {
        await setDoc(doc(db, "meetings", date), buildData());
        const tag = el.querySelector("#mt-autosave");
        if (tag) { tag.textContent = "Saved ✓"; setTimeout(() => { tag.textContent = ""; }, 1800); }
      } catch (err) {
        toast("Couldn't save: " + (err.code || err.message));
      }
    }, 400);
  };
  el.addEventListener("change", scheduleAutosave);

  // person selects: toggle "Other…" inputs
  el.addEventListener("change", (e) => {
    const other = e.target.dataset?.other;
    if (other) {
      const inp = el.querySelector("#" + other);
      inp.style.display = e.target.value === "__other__" ? "" : "none";
      if (e.target.value === "__other__") inp.focus();
    }
  });

  wireVerses(el); // verse buttons on each hymn card
  // hymn number <-> title autofill inside agenda item cards (delegated: items re-render)
  el.addEventListener("change", (e) => {
    const card = e.target.closest?.(".item-card");
    if (!card || !HYMN_KINDS.includes(card.dataset.kind)) return;
    const vs = card.querySelector(".f-verses"); // a different hymn: verses left from the last one are dropped unless retyped
    if (vs && (e.target.classList.contains("f-num") || e.target.classList.contains("f-title")) && vs.value.trim() === (vs.dataset.had || "")) { vs.value = ""; vs.dataset.had = ""; }
    if (e.target.classList.contains("f-num")) {
      const t = hymnTitleForNum(e.target.value);
      if (t) card.querySelector(".f-title").value = t;
      warnIfBlocked(e.target.value);
    } else if (e.target.classList.contains("f-title")) {
      const n = hymnNumForTitle(e.target.value);
      if (n) card.querySelector(".f-num").value = n;
      warnIfBlocked(card.querySelector(".f-num").value);
    }
  });

  el.querySelector("#mt-type").addEventListener("change", (e) => {
    const t = e.target.value;
    el.querySelector("#mt-custom-wrap").style.display = t === "other" ? "" : "none";
    el.querySelector("#mt-agenda-wrap").style.display = NO_MEETING(t) ? "none" : "";
    // switch the agenda shape to the new type, keeping everything already filled in (2026-09-20)
    if (!NO_MEETING(t)) { syncDraft(el); draft.type = t; draft.items = retypeItems(draft.items, t); renderItems(el); }
    else draft.type = t;
  });

  el.querySelector("#mt-add-item").addEventListener("click", () => {
    syncDraft(el);
    draft.items.push(blankItem(el.querySelector("#mt-add-kind").value));
    renderItems(el);
    scheduleAutosave();
  });

  el.querySelector("#mt-clear")?.addEventListener("click", async () => {
    if (!confirm("Clear this Sunday's plan?")) return;
    clearTimeout(autoTimer); // don't let a pending autosave resurrect the plan
    await deleteDoc(doc(db, "meetings", date));
    closeModal(); toast("Plan cleared");
  });
  el.querySelector("#mt-save").addEventListener("click", async () => {
    clearTimeout(autoTimer);
    try {
      await setDoc(doc(db, "meetings", date), buildData());
      closeModal(); toast("Saved");
    } catch (err) {
      toast("Couldn't save: " + (err.code || err.message));
    }
  });
}

// ---- Agenda item editor ----
function renderItems(el) {
  const wrap = el.querySelector("#mt-items");
  wrap.innerHTML = draft.items.map((it, i) => itemCard(it, i)).join("");
  wrap.querySelectorAll(".item-card").forEach((c) => wireSongFields(c, "f-song")); // Music Meeting hymn boxes
  el.querySelector("#mt-total").textContent =
    "· total " + draft.items.reduce((s, i) => s + (Number(i.time) || 0), 0) + " min";

  // move / delete
  wrap.querySelectorAll("[data-act]").forEach((b) =>
    b.addEventListener("click", () => {
      syncDraft(el);
      const i = Number(b.closest(".item-card").dataset.idx);
      const act = b.dataset.act;
      if (act === "up" && i > 0) [draft.items[i - 1], draft.items[i]] = [draft.items[i], draft.items[i - 1]];
      if (act === "down" && i < draft.items.length - 1) [draft.items[i + 1], draft.items[i]] = [draft.items[i], draft.items[i + 1]];
      if (act === "del") draft.items.splice(i, 1);
      if (act === "addsus") draft.items[i].sustainings.push({ name: "", calling: "" });
      if (act === "addrel") draft.items[i].releasings.push({ name: "", calling: "" });
      if (act === "delsus") draft.items[i].sustainings.splice(Number(b.dataset.row), 1);
      if (act === "delrel") draft.items[i].releasings.splice(Number(b.dataset.row), 1);
      renderItems(el);
      el.dispatchEvent(new Event("change")); // structural edits autosave too
    }));

  // drag & drop (grab the ≡ handle)
  let dragIdx = null;
  wrap.querySelectorAll(".item-card").forEach((card) => {
    const handle = card.querySelector(".drag-handle");
    handle.addEventListener("mousedown", () => (card.draggable = true));
    handle.addEventListener("touchstart", () => (card.draggable = true), { passive: true });
    card.addEventListener("dragstart", (e) => {
      syncDraft(el);
      dragIdx = Number(card.dataset.idx);
      card.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragend", () => { card.draggable = false; card.classList.remove("dragging"); });
    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      const overIdx = Number(card.dataset.idx);
      if (dragIdx === null || overIdx === dragIdx) return;
      const [moved] = draft.items.splice(dragIdx, 1);
      draft.items.splice(overIdx, 0, moved);
      dragIdx = null;
      renderItems(el);
      el.dispatchEvent(new Event("change"));
    });
  });
}

function itemCard(it, i) {
  const label = KINDS[it.kind]?.label || it.kind;
  let body = "";
  if (HYMN_KINDS.includes(it.kind)) {
    body = `<input class="f-num" list="${it.kind === "sacramentHymn" ? "dl-sac-hymn-nums" : "dl-hymn-nums"}" placeholder="#" inputmode="numeric" autocomplete="off" style="width:4.8rem" value="${esc(it.num || "")}">
            <input class="f-title" list="${it.kind === "sacramentHymn" ? "dl-sac-hymn-titles" : "dl-hymn-titles"}" placeholder="Hymn title" autocomplete="off" style="flex:1" value="${esc(it.title || "")}">
            <input class="f-verses vs-input" placeholder="Verses" title="Which verses to sing, if not all — like 1, 2, 5. Prints on the program." autocomplete="off" style="width:6.5rem" data-had="${esc(it.verses || "")}" value="${esc(it.verses || "")}">
            <div class="vs-pick">${vsPickHtml(it.num, it.verses)}</div>`;
  } else if (SPEAKER_KINDS.includes(it.kind)) {
    body = `<input class="f-name" placeholder="Name" style="flex:1" value="${esc(it.name || "")}">
            ${SONG_TYPE(draft?.type) ? songFields(it, "f-song", draft.type) : `<input class="f-topic" placeholder="Topic (optional)" style="flex:1" value="${esc(it.topic || "")}">`}`;
  } else if (PRAYER_KINDS.includes(it.kind)) {
    body = `<input class="f-name" placeholder="Name" style="flex:1" value="${esc(it.name || "")}">
            <select class="f-org" style="flex:1">
              <option value="">Arranged by…</option>
              ${ORGS.map((o) => `<option value="${o}" ${prayerOrg(it, draft?.date) === o ? "selected" : ""}>${o}</option>`).join("")}
            </select>`;
  } else if (it.kind === "musical") {
    body = `<input class="f-who" placeholder="Who (person/group)" autocomplete="off" style="flex:1" value="${esc(it.who || "")}">
            <input class="f-hymn" placeholder="Hymn / piece" autocomplete="off" style="flex:1" value="${esc(it.hymn || "")}">
            <input class="f-acc" placeholder="Accompanist" autocomplete="off" style="flex:1" value="${esc(it.accompanist || "")}">`;
  } else if (it.kind === "choir") {
    body = `<input class="f-hymn" placeholder="Hymn / piece" autocomplete="off" style="flex:1" value="${esc(it.hymn || "")}">
            <input class="f-acc" placeholder="Accompanist" autocomplete="off" style="flex:1" value="${esc(it.accompanist || "")}">`;
  } else if (it.kind === "blessing") {
    const priestSel = (cls, val) => `
      <select class="${cls}" style="flex:1">
        <option value="">— Priest —</option>
        ${priests.map((p) => `<option value="${esc(p)}" ${val === p ? "selected" : ""}>${esc(p)}</option>`).join("")}
        ${val && !priests.includes(val) ? `<option value="${esc(val)}" selected>${esc(val)}</option>` : ""}
      </select>`;
    body = priestSel("f-p1", it.priest1 || "") + priestSel("f-p2", it.priest2 || "")
      + (priests.length ? "" : `<div class="row-sub" style="width:100%">Add priests under ⚙ Settings to fill these dropdowns.</div>`);
  } else if (it.kind === "babyBlessing") {
    body = `<input class="f-name" placeholder="Baby's name" style="flex:1" value="${esc(it.name || "")}"><input class="f-by" placeholder="Blessing given by" style="flex:1" value="${esc(it.by || "")}">`;
  } else if (it.kind === "custom") {
    body = `<input class="f-label" placeholder="Item name" style="flex:1" value="${esc(it.label || "")}">
            <input class="f-text" placeholder="Details" style="flex:2" value="${esc(it.text || "")}">`;
  } else if (it.kind === "wardBusiness") {
    body = `
      <div style="width:100%">
        <div class="row-sub" style="margin:.2rem 0">Sustainings
          <button class="btn btn-sm" data-act="addsus" type="button">+ Add</button></div>
        ${(it.sustainings || []).map((s, r) => `
          <div class="speaker-row">
            <input class="f-sus-name" data-row="${r}" placeholder="Name" value="${esc(s.name || "")}">
            <input class="f-sus-calling" data-row="${r}" placeholder="Calling" value="${esc(s.calling || "")}">
            <button class="btn btn-sm" data-act="delsus" data-row="${r}" type="button">✕</button>
          </div>`).join("")}
        <div class="row-sub" style="margin:.2rem 0">Releasings
          <button class="btn btn-sm" data-act="addrel" type="button">+ Add</button></div>
        ${(it.releasings || []).map((s, r) => `
          <div class="speaker-row">
            <input class="f-rel-name" data-row="${r}" placeholder="Name" value="${esc(s.name || "")}">
            <input class="f-rel-calling" data-row="${r}" placeholder="Calling" value="${esc(s.calling || "")}">
            <button class="btn btn-sm" data-act="delrel" data-row="${r}" type="button">✕</button>
          </div>`).join("")}
        <input class="f-other" placeholder="Other business (optional)" style="width:100%" value="${esc(it.other || "")}">
      </div>`;
  } else if (it.kind === "announcements") {
    // textarea, one announcement per line — an <input> would silently strip the newlines
    body = `<textarea class="f-text" rows="3" placeholder="One announcement per line" style="flex:1">${esc(it.text || "")}</textarea>`;
  } else { // testimonies, sacrament, etc.
    body = `<input class="f-text" placeholder="Details (optional)" style="flex:1" value="${esc(it.text || "")}">`;
  }
  return `
    <div class="item-card" data-idx="${i}" data-kind="${it.kind}"${HYMN_KINDS.includes(it.kind) ? " data-vs-scope" : ""}>
      <div class="item-head">
        <span class="drag-handle" title="Drag to reorder">≡</span>
        <span class="item-label">${esc(label)}</span>
        <span class="item-time"><input class="f-time" type="number" min="0" max="90" value="${esc(it.time ?? "")}" title="Allotted minutes"> min</span>
        <button class="btn btn-sm" data-act="up" type="button" title="Move up">▲</button>
        <button class="btn btn-sm" data-act="down" type="button" title="Move down">▼</button>
        <button class="btn btn-sm" data-act="del" type="button" title="Remove">✕</button>
      </div>
      <div class="item-body">${body}</div>
    </div>`;
}

// read current input values back into draft (before re-render or save)
function syncDraft(el) {
  el.querySelectorAll(".item-card").forEach((card) => {
    const it = draft.items[Number(card.dataset.idx)];
    if (!it) return;
    const v = (cls) => card.querySelector("." + cls)?.value.trim() ?? "";
    it.time = Number(card.querySelector(".f-time")?.value) || 0;
    if (HYMN_KINDS.includes(it.kind)) { it.num = v("f-num"); it.title = v("f-title"); if (card.querySelector(".f-verses")) it.verses = it.num || it.title ? v("f-verses") : ""; }
    else if (SPEAKER_KINDS.includes(it.kind)) { it.name = v("f-name"); if (card.querySelector(".f-topic")) it.topic = v("f-topic"); applySong(it, readSongFields(card, "f-song")); }
    else if (PRAYER_KINDS.includes(it.kind)) { it.name = v("f-name"); it.org = card.querySelector(".f-org")?.value || ""; }
    else if (it.kind === "musical") { it.who = v("f-who"); it.hymn = v("f-hymn"); it.accompanist = v("f-acc"); }
    else if (it.kind === "choir") { it.hymn = v("f-hymn"); it.accompanist = v("f-acc"); }
    else if (it.kind === "blessing") { it.priest1 = card.querySelector(".f-p1")?.value || ""; it.priest2 = card.querySelector(".f-p2")?.value || ""; }
    else if (it.kind === "babyBlessing") { it.name = v("f-name"); it.by = v("f-by"); }
    else if (it.kind === "custom") { it.label = v("f-label"); it.text = v("f-text"); }
    else if (it.kind === "wardBusiness") {
      it.sustainings = [...card.querySelectorAll(".f-sus-name")].map((inp, r) => ({
        name: inp.value.trim(),
        calling: card.querySelectorAll(".f-sus-calling")[r]?.value.trim() || "",
      })).filter((s) => s.name || s.calling);
      it.releasings = [...card.querySelectorAll(".f-rel-name")].map((inp, r) => ({
        name: inp.value.trim(),
        calling: card.querySelectorAll(".f-rel-calling")[r]?.value.trim() || "",
      })).filter((s) => s.name || s.calling);
      it.other = v("f-other");
    }
    else { it.text = v("f-text"); }
  });
}
