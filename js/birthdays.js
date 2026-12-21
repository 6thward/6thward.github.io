// Birthdays tab (2026-12-13): the ward's birthdays, for the back of the printed Sunday program.
//   settings/birthdays  { list: [{ id, name, m, d, src? }], updatedMs, by }
//     name = "First Last" as printed · m, d = month + day (no year is ever kept)
//     src  = the name as it came from the uploaded list, so a later upload still knows this person after the name is edited here
// The ward "Birthday List" PDF is read in the browser; only first name, last name and day are kept — phone
// numbers and addresses are dropped, and the PDF itself is not stored.
// Shown to anyone with the Sacrament Mtg page; changed by anyone who can edit it.
import { db } from "./firebase-init.js?v=1797834096";
import { ctx, can } from "./app.js?v=1797834096";
import { doc, onSnapshot, setDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { openModal, closeModal, toast, esc, comingSundayISO } from "./ui.js?v=1797834096";
import { MONTHS, parseBirthdayPages, weekBirthdays, birthdayCount, addDays, yearFor, currentBirthdays } from "./birthday-core.js?v=1797834096";

const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs"; // loaded only when a PDF is picked
const PDFJS_WORKER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";
const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

let list = [], watching = false, started = false, filter = "", pick = "";
let tidying = false; // a clean-up save is on its way
let noMeeting = null; // the Sacrament page says which Sundays have no meeting; until it does, General Conference by the calendar
const fallbackNoMeeting = (iso) => { const m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10)); return (m === 4 || m === 10) && d <= 7; };
let whyFn = null;     // …and what that Sunday is ("General Conference")
const canEdit = () => can("sacrament", "edit");
const newId = () => Math.random().toString(36).slice(2, 10);
const sortList = (l) => [...l].sort((a, b) => (a.y || 0) - (b.y || 0) || a.m - b.m || a.d - b.d || a.name.localeCompare(b.name));
const keyOf = (m, d, name) => `${m}-${d}-${String(name || "").trim().toLowerCase()}`;

// ---- shared with the Sacrament page (the printed program) ----
export function watchBirthdays() {
  if (watching) return;
  watching = true;
  onSnapshot(doc(db, "settings", "birthdays"), (snap) => {
    const raw = snap.exists() ? snap.data().list : [];
    // A month's birthdays are for one year only (2026-12-20). Once the month is over they are not shown or
    // printed, and the first person who can edit clears them from what is saved — the ward turns over too
    // much to reuse last year's names, so each coming month is uploaded fresh.
    const cur = currentBirthdays(raw, snap.exists() ? snap.data().updatedMs : 0);
    list = sortList(cur.list);
    if (cur.changed && canEdit() && !tidying) { tidying = true; save(list, "").finally(() => { tidying = false; }); }
    if (started) render();
  }, () => {});
}
export function setNoMeeting(fn, why) { noMeeting = fn; whyFn = why || null; if (started) render(); }
// the weeks that print on one Sunday's program: its own, then any conference week right after it
export function programBirthdays(sundayISO) {
  return weekBirthdays(list, sundayISO, noMeeting || fallbackNoMeeting).map((w) => ({ ...w, why: w.extra ? (whyFn?.(w.from) || "no sacrament meeting") : "" }));
}

const dayLabel = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const md = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
const upcomingSunday = () => comingSundayISO(); // rolls to the following Sunday at 2:00 pm on a Sunday

export function initBirthdays() {
  if (started) return;
  started = true;
  pick = upcomingSunday();
  watchBirthdays();
  render();
}

async function save(next, msg) {
  try {
    await setDoc(doc(db, "settings", "birthdays"), { list: sortList(next), updatedMs: Date.now(), by: ctx.name || "" });
    if (msg) toast(msg);
    return true;
  } catch (err) { toast("Couldn't save: " + (err.code || err.message)); return false; }
}

function render() {
  const panel = document.getElementById("panel-birthdays");
  if (!panel) return;
  const ed = canEdit();
  const hadFocus = document.activeElement?.id === "bd-filter";

  // what the picked Sunday's program will carry
  const noMtg = (noMeeting || fallbackNoMeeting)(pick);
  const weeks = programBirthdays(pick);
  const total = birthdayCount(weeks);
  const weekHtml = (w) => `
    ${w.extra ? `<div class="bd-wk-extra">Also on this program: ${esc(md(w.from))} – ${esc(md(w.to))} <span class="row-sub">· ${esc(w.why)} on ${esc(md(w.from))}, so that week's names go on this one</span></div>` : ""}
    ${w.days.length ? w.days.map((dy) => `<div class="bd-day"><span class="bd-day-d">${esc(dayLabel(dy.date))}</span><span class="bd-day-n">${dy.names.map(esc).join(", ")}</span></div>`).join("")
      : `<div class="row-sub bd-none">No birthdays ${esc(md(w.from))} – ${esc(md(w.to))}.</div>`}`;

  const q = filter.trim().toLowerCase();
  const shown = list.filter((b) => !q || b.name.toLowerCase().includes(q));
  const startM = new Date().getMonth() + 1; // the list opens on this month
  const order = Array.from({ length: 12 }, (_, i) => ((startM - 1 + i) % 12) + 1);
  // which months have names, and the first coming month that has none (the next list to upload)
  const loaded = order.filter((m) => list.some((b) => b.m === m));
  const lastM = loaded[loaded.length - 1], gapM = order.find((m) => !loaded.includes(m));
  const monthYear = (m) => `${MONTH_FULL[m - 1]} ${yearFor(m)}`;
  const coverHtml = list.length
    ? `Loaded: ${esc(monthYear(loaded[0]))}${loaded.length > 1 ? " – " + esc(monthYear(lastM)) : ""}.${gapM ? ` Nothing yet for <b>${esc(monthYear(gapM))}</b>.` : ""}`
    : "";
  const monthsHtml = order.map((m) => {
    const rows = shown.filter((b) => b.m === m);
    if (!rows.length) return "";
    return `<div class="bd-month"><div class="bd-month-h">${MONTH_FULL[m - 1]} ${rows[0].y || ""} <span class="row-sub">${rows.length}</span></div>
      ${rows.map((b) => `<div class="bd-row${ed ? " bd-row-ed" : ""}"${ed ? ` data-edit="${esc(b.id)}" title="Click to change"` : ""}><span class="bd-d">${b.d}</span><span class="bd-n">${esc(b.name)}</span></div>`).join("")}</div>`;
  }).join("");

  panel.innerHTML = `
    <div class="panel-head">
      <div><h2>Birthdays</h2><p class="panel-sub">First name, last name and birthday — printed on the back of the Sunday program. A month's birthdays are cleared when the month ends, so upload the Birthday List again for the months ahead.</p></div>
      <div class="panel-actions">${ed ? `<button type="button" class="btn" id="bd-add">+ Add a birthday</button><button type="button" class="btn btn-primary" id="bd-upload">⬆ Upload the Birthday List (PDF)</button>` : ""}</div>
    </div>
    <div class="card bd-prog">
      <div class="bd-prog-h">
        <button type="button" class="btn btn-sm" id="bd-prev" title="The Sunday before">‹</button>
        <div><b>Program for Sunday, ${esc(md(pick))}</b><div class="row-sub">${noMtg ? "No sacrament meeting this Sunday — its birthdays are on the program the Sunday before." : `${esc(md(weeks[0].from))} – ${esc(md(weeks[weeks.length - 1].to))} · ${total} birthday${total === 1 ? "" : "s"} on the back`}</div></div>
        <button type="button" class="btn btn-sm" id="bd-next" title="The Sunday after">›</button>
      </div>
      ${noMtg ? "" : weeks.map(weekHtml).join("")}
    </div>
    <div class="card">
      <div class="bd-list-h"><b>${list.length} birthday${list.length === 1 ? "" : "s"}</b><span class="row-sub bd-cover">${coverHtml}</span><input class="src-in bd-filter" id="bd-filter" placeholder="Find a name…" value="${esc(filter)}" autocomplete="off"></div>
      ${list.length ? (monthsHtml ? `<div class="bd-months">${monthsHtml}</div>` : `<p class="row-sub">Nothing matches.</p>`)
        : `<p class="row-sub">${ed ? "No birthdays yet. Upload the ward's Birthday List PDF (Leader and Clerk Resources ▸ Reports ▸ Birthday List), or add them one at a time." : "No birthdays yet."}</p>`}
    </div>
    <input type="file" id="bd-file" accept="application/pdf,.pdf" hidden>`;

  const $ = (sel) => panel.querySelector(sel);
  $("#bd-prev").addEventListener("click", () => { pick = addDays(pick, -7); render(); });
  $("#bd-next").addEventListener("click", () => { pick = addDays(pick, 7); render(); });
  $("#bd-filter").addEventListener("input", (e) => { filter = e.target.value; render(); });
  if (hadFocus) { const f = $("#bd-filter"); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
  $("#bd-add")?.addEventListener("click", () => editModal(null));
  $("#bd-upload")?.addEventListener("click", () => $("#bd-file").click());
  $("#bd-file").addEventListener("change", async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) await readPdf(f); });
  panel.querySelectorAll("[data-edit]").forEach((r) => r.addEventListener("click", () => editModal(list.find((b) => b.id === r.dataset.edit))));
}

// ---- add / change / remove one ----
function editModal(b) {
  const el = openModal(`
    <h3>${b ? "Change a birthday" : "Add a birthday"}</h3>
    <label class="field"><span>Name as it should print</span><input id="bd-name" value="${esc(b?.name || "")}" placeholder="First Last" autocomplete="off"></label>
    <div class="bd-edit-date">
      <label class="field"><span>Month</span><select id="bd-m">${MONTH_FULL.map((n, i) => `<option value="${i + 1}"${(b?.m || new Date().getMonth() + 1) === i + 1 ? " selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="field"><span>Day</span><input id="bd-d" inputmode="numeric" value="${b?.d || ""}" placeholder="1–31" autocomplete="off"></label>
    </div>
    <div class="modal-actions">
      ${b ? `<button class="btn btn-danger" id="bd-del" type="button">Remove</button>` : "<span></span>"}
      <div class="right"><button class="btn" id="bd-cancel" type="button">Cancel</button><button class="btn btn-primary" id="bd-save" type="button">Save</button></div>
    </div>`);
  el.querySelector("#bd-name").focus();
  el.querySelector("#bd-cancel").addEventListener("click", closeModal);
  el.querySelector("#bd-del")?.addEventListener("click", async () => { if (await save(list.filter((x) => x.id !== b.id), "Removed")) closeModal(); });
  const go = async () => {
    const name = el.querySelector("#bd-name").value.replace(/\s+/g, " ").trim();
    const m = Number(el.querySelector("#bd-m").value), d = Number(el.querySelector("#bd-d").value);
    if (!name) return toast("Type the name");
    if (!Number.isInteger(d) || d < 1 || d > DAYS_IN[m - 1]) return toast(`${MONTH_FULL[m - 1]} has days 1–${DAYS_IN[m - 1]}`);
    const y = yearFor(m); // this year's, or next year's when that month is already over
    const next = b ? list.map((x) => (x.id === b.id ? { ...x, name, m, d, y } : x)) : [...list, { id: newId(), name, m, d, y }];
    if (await save(next, "Saved")) closeModal();
  };
  el.querySelector("#bd-save").addEventListener("click", go);
  el.querySelectorAll("input").forEach((i) => i.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); }));
}

// ---- upload the Birthday List PDF ----
async function readPdf(file) {
  toast("Reading the list…");
  let rows = [];
  try {
    const pdfjs = await import(PDFJS);
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      pages.push(tc.items.map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5] })));
    }
    rows = parseBirthdayPages(pages).rows;
  } catch (err) {
    console.warn("[birthdays] pdf", err);
    openModal(`<h3>Couldn't read that file</h3><p>It has to be the PDF of the ward's Birthday List (Leader and Clerk Resources ▸ Reports ▸ Birthday List ▸ Print ▸ Save as PDF). A photo or a scan of the page won't work.</p><div class="modal-actions"><span></span><div class="right"><button class="btn btn-primary" id="bd-ok">OK</button></div></div>`)
      .querySelector("#bd-ok").addEventListener("click", closeModal);
    return;
  }
  importModal(rows, file.name);
}

function importModal(rows, fileName) {
  if (!rows.length) {
    openModal(`<h3>No birthdays found</h3><p>“${esc(fileName)}” opened, but it doesn't look like the Birthday List: there has to be a Birthday column (“3 Dec”) next to a Name column (“Last, First”).</p><div class="modal-actions"><span></span><div class="right"><button class="btn btn-primary" id="bd-ok">OK</button></div></div>`)
      .querySelector("#bd-ok").addEventListener("click", closeModal);
    return;
  }
  // one row per person + day, however many times the file lists it
  const seen = new Set();
  const found = rows.filter((r) => { const k = keyOf(r.m, r.d, r.name); if (seen.has(k)) return false; seen.add(k); return true; });
  const have = new Set(list.map((b) => keyOf(b.m, b.d, b.src || b.name)));
  list.forEach((b) => have.add(keyOf(b.m, b.d, b.name)));
  const fresh = found.filter((r) => !have.has(keyOf(r.m, r.d, r.name)));
  // the stretch of the year this file covers (first row to last, which can run past New Year)
  const idx = (m, d) => m * 100 + d;
  const a = idx(rows[0].m, rows[0].d), z = idx(rows[rows.length - 1].m, rows[rows.length - 1].d);
  const inRange = (b) => { const x = idx(b.m, b.d); return a <= z ? x >= a && x <= z : x >= a || x <= z; };
  // uploaded before, inside that stretch, and not in this file any more (moved out?) — never the ones added by hand
  const gone = list.filter((b) => b.src && inRange(b) && !seen.has(keyOf(b.m, b.d, b.src)));
  const line = (r) => `<div class="bd-row"><span class="bd-d bd-d-wide">${MONTHS[r.m - 1]} ${r.d}</span><span class="bd-n">${esc(r.name)}</span></div>`;
  const el = openModal(`
    <h3>Birthday List</h3>
    <p style="margin:.2rem 0 .6rem"><b>${found.length}</b> birthdays found, ${MONTHS[rows[0].m - 1]} ${rows[0].d} – ${MONTHS[rows[rows.length - 1].m - 1]} ${rows[rows.length - 1].d}: <b>${fresh.length}</b> new, ${found.length - fresh.length} already here.</p>
    ${fresh.length ? `<div class="bd-import-list">${fresh.map(line).join("")}</div>` : ""}
    ${gone.length ? `<label class="bd-gone"><input type="checkbox" id="bd-rm"> <span>Also remove ${gone.length} ${gone.length === 1 ? "person" : "people"} who ${gone.length === 1 ? "was" : "were"} uploaded before for these dates and ${gone.length === 1 ? "is" : "are"} not in this file (moved out?)</span></label>
      <div class="bd-import-list bd-import-gone">${gone.map(line).join("")}</div>` : ""}
    <p class="row-sub" style="margin:.6rem 0 0">Only the first name, last name and day are kept. Middle names, phone numbers and addresses are left out, and the PDF itself is not saved. A name can be changed afterwards by clicking it.</p>
    <div class="modal-actions"><span></span><div class="right"><button class="btn" id="bd-cancel" type="button">Cancel</button><button class="btn btn-primary" id="bd-save" type="button"${fresh.length || gone.length ? "" : " disabled"}>${fresh.length ? `Add ${fresh.length}` : "Save"}</button></div></div>`);
  el.querySelector("#bd-cancel").addEventListener("click", closeModal);
  el.querySelector("#bd-save").addEventListener("click", async () => {
    const rm = el.querySelector("#bd-rm")?.checked ? new Set(gone.map((b) => b.id)) : new Set();
    const next = [...list.filter((b) => !rm.has(b.id)), ...fresh.map((r) => ({ id: newId(), name: r.name, m: r.m, d: r.d, y: yearFor(r.m), src: r.name }))]; // each month is for its coming year only
    if (await save(next, `${fresh.length} added${rm.size ? `, ${rm.size} removed` : ""}`)) closeModal();
  });
}
