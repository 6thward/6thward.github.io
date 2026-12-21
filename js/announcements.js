// Announcements page (2026-12-20): everything the program announces, in one list — each announcement with the
// Sundays it runs, so it is typed (and later changed, or run longer) once instead of on every Sunday.
//   • Main announcements — the emphasized ones (settings/mainAnnouncements).
//   • The ward's ordinary announcements and each organization's — orgAnnouncements/{id} { org, text, from, to };
//     org "Ward" = the ward's own, no tag on the program.
//   • Lines typed on a single Sunday the old way (meetings/{date} → the "announcements" item) still show and
//     print, marked "this Sunday only".
// Rides on the Sacrament Mtg page's access.
import { db } from "./firebase-init.js?v=1797830641";
import { can, ctx } from "./app.js?v=1797830641";
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { openModal, closeModal, toast, esc, comingSundayISO } from "./ui.js?v=1797830641";
import { mainAnnDialog, cleanMain, youthAnnDialog, annOrgsAllowed, watchOrgAnnouncements, orgAnnouncements, asMainOn } from "./program.js?v=1797830641";
import { sundayAnnouncements, setSundayAnnouncements, onMeetingsChange } from "./sacrament.js?v=1797830641";
import { comingActivities } from "./activities.js?v=1797830641";

const ORG_SHORT = { "Relief Society": "RS", "Elders Quorum": "EQ" };
const WEEKS = 8; // how many coming Sundays are listed
let main = [], youth = [], started = false;
const canEdit = () => can("sacrament", "edit");
const dOf = (iso) => new Date(iso + "T12:00:00");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const md = (s) => dOf(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
let focusDate = ""; // the Sunday someone came from on the Sacrament Mtg page: always listed, and marked
const comingSundays = () => {
  const d = dOf(comingSundayISO());
  const list = Array.from({ length: WEEKS }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + 7 * i); return iso(x); });
  return focusDate && !list.includes(focusDate) ? [...list, focusDate].sort() : list;
};
const where = (a) => (a.front && a.back ? "front and back" : a.front ? "front" : "with the announcements");

export function initAnnouncements() {
  if (started) return;
  started = true;
  onSnapshot(doc(db, "settings", "mainAnnouncements"), (snap) => { main = cleanMain(snap.exists() ? snap.data().list : []); render(); }, () => {});
  watchOrgAnnouncements(() => { youth = orgAnnouncements(); render(); });
  onMeetingsChange(render);
  // the Announcements box on a Sunday's card (Sacrament Mtg page) sends people here, to that Sunday
  window.addEventListener("sw:announcements-focus", (e) => {
    focusDate = e.detail?.date || "";
    render();
    setTimeout(() => document.querySelector(`#panel-announcements [data-an-week="${focusDate}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
  });
  render();
}

const WHO_CLS = { Main: "w-main", Ward: "w-ward", Youth: "w-youth" };
const whoTag = (who) => `<span class="an-who-tag ${WHO_CLS[who] || ""}">${esc(ORG_SHORT[who] || who)}</span>`;
const sundaysIn = (from, to) => Math.floor((dOf(to) - dOf(from)) / 6048e5) + 1;

function render() {
  const panel = document.getElementById("panel-announcements");
  if (!panel) return;
  const ed = canEdit(), sundays = comingSundays(), first = comingSundayISO();
  const myOrgs = annOrgsAllowed(ed, can("activities", "edit"), ctx.profile?.organization); // who this person may write for
  // one list: every announcement, the weeks it runs, and whether it is printing now
  const rows = [
    ...main.map((a) => ({ kind: "main", id: a.id, who: "Main", text: a.title, sub: a.note, from: a.from, to: a.to, mine: ed, extra: where(a) })),
    ...youth.map((a) => ({ kind: "org", id: a.id, who: a.org, text: a.text, sub: a.main?.note || "", from: a.from, to: a.to, mine: myOrgs.includes(a.org), a,
      extra: a.main ? (a.main.whole || (a.main.from === a.from && a.main.to === a.to) ? "main every Sunday it runs" : `main ${md(a.main.from)}${a.main.to !== a.main.from ? " – " + md(a.main.to) : ""}`) : "" })),
  ].sort((x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to));
  const running = rows.filter((r) => r.to >= first); // once its last Sunday has passed an announcement is archived: kept, but no longer listed here
  const archived = rows.filter((r) => r.to < first && r.kind === "org").sort((x, y) => y.to.localeCompare(x.to)); // …it is in the Archive window instead
  const isMain = (r) => r.kind === "main" || !!r.a?.main;
  const rowHtml = (r) => { const n = sundaysIn(r.from, r.to);
    return `<div class="an-row${r.mine ? " act-row-ed" : ""}${r.to < first ? " an-ended" : ""}"${r.mine ? ` data-ann="${r.kind}:${esc(r.id)}" title="Click to change the wording or the weeks"` : ""}>
      <div class="an-who">${r.kind === "main" ? whoTag("Main") : whoTag(r.who)}${r.kind !== "main" && isMain(r) ? ` ${whoTag("Main")}` : ""}</div>
      <div class="an-text"><b>${esc(r.text)}</b>${r.sub ? ` <span class="row-sub">· ${esc(r.sub)}</span>` : ""}${r.extra ? ` <span class="row-sub">· ${esc(r.extra)}</span>` : ""}</div>
      <div class="an-when"><b>${esc(md(r.from))}${r.to !== r.from ? " – " + esc(md(r.to)) : ""}</b> · ${n} Sunday${n === 1 ? "" : "s"}</div>
      <div>${r.to < first ? `<span class="act-feat">ended</span>` : r.from <= first ? `<span class="pg-main-tag">On now</span>` : `<span class="act-feat">starts ${esc(md(r.from))}</span>`}</div>
    </div>`; };
  const week = (date) => {
    const s = sundayAnnouncements(date);
    const on = rows.filter((r) => r.from <= date && date <= r.to);
    const mainHere = (r) => r.kind === "main" || (r.a && asMainOn(r.a, date));
    const line = (r) => `<div class="an-line${mainHere(r) ? " an-main" : ""}${r.mine ? " an-click" : ""}"${r.mine ? ` data-ann="${r.kind}:${esc(r.id)}" title="Click to change"` : ""}>${mainHere(r) ? whoTag("Main") + " " : ""}${r.kind === "main" || r.who === "Ward" ? (mainHere(r) ? "" : "• ") : whoTag(r.who) + " "}${esc(r.text)}</div>`;
    const order = (r) => (mainHere(r) ? 0 : r.who === "Ward" ? 1 : 2);
    return `<div class="an-week${s.noMeeting ? " an-off" : ""}${date === focusDate ? " an-focus" : ""}" data-an-week="${date}">
      <div class="an-week-h"><b>${esc(md(date))}</b> <span class="row-sub">${esc(s.label || "")}</span>
        ${myOrgs.length && !s.noMeeting ? `<button type="button" class="btn btn-sm" data-week="${date}">+ Add</button>` : ""}</div>
      ${s.noMeeting ? `<div class="row-sub">No sacrament meeting, so no program.</div>`
        : `${[...on].sort((x, y) => order(x) - order(y)).map(line).join("")}
           ${s.lines.map((l) => `<div class="an-line${ed ? " an-click" : ""}"${ed ? ` data-legacy="${date}" title="Typed on this Sunday alone — click to change"` : ""}>• ${esc(l)} <span class="row-sub">· this Sunday only</span></div>`).join("")}
           ${on.length || s.lines.length ? "" : `<div class="row-sub">No announcements yet.</div>`}`}
    </div>`;
  };
  panel.innerHTML = `
    <div class="panel-head">
      <div><h2>Announcements</h2><p class="panel-sub">Every announcement and the Sundays it prints. Change one here and it changes on every Sunday it runs. Once its last Sunday has passed it is archived and leaves this page.</p></div>
      <div class="panel-actions">${myOrgs.length ? `<button type="button" class="btn btn-primary" id="an-add">+ Add Announcement</button>` : ""}</div>
    </div>
    <div class="card">${running.length ? running.map(rowHtml).join("") : `<p class="row-sub" style="margin:0">No announcements are running. Add the first one with the button above.</p>`}</div>
    <h3 class="an-h">By Sunday <span class="row-sub">· what each coming program will carry</span></h3>
    <div class="an-weeks">${sundays.map(week).join("")}</div>
    ${archived.length ? `<p style="margin:1rem 0 0"><button type="button" class="btn btn-sm" id="an-archive">Archived announcements (${archived.length})</button></p>` : ""}`;
  panel.querySelector("#an-archive")?.addEventListener("click", () => archiveModal(archived, myOrgs, first));
  const sources = () => ({ ann: [...youth.filter((a) => a.org === "Ward" && a.from <= first && first <= a.to).map((a) => a.text), ...sundayAnnouncements(first).lines], acts: comingActivities(first) });
  const open = (ref, date) => { const [kind, id] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
    if (kind === "main") mainAnnDialog(date || first, closeModal, id, sources()); else youthAnnDialog(date || first, id, myOrgs); };
  panel.querySelector("#an-add")?.addEventListener("click", () => youthAnnDialog(focusDate || first, "", myOrgs, "Ward"));
  panel.querySelectorAll("[data-ann]").forEach((r) => r.addEventListener("click", () => open(r.dataset.ann)));
  panel.querySelectorAll("[data-week]").forEach((b) => b.addEventListener("click", () => youthAnnDialog(b.dataset.week, "", myOrgs, "Ward")));
  panel.querySelectorAll("[data-legacy]").forEach((l) => l.addEventListener("click", () => weekModal(l.dataset.legacy)));
}

// Archive (2026-12-20): announcements whose last Sunday has passed, newest first — out of the way of the page,
// but there to look back at, or to run again without retyping.
function archiveModal(list, myOrgs, first) {
  const el = openModal(`<h3 style="margin-bottom:.2rem">Archived announcements <span class="row-sub">· ${list.length}</span></h3>
    <p class="row-sub" style="margin:0 0 .6rem">Their last Sunday has passed, so they no longer print or show on the page.</p>
    <div class="an-arch">${list.map((r) => { const n = sundaysIn(r.from, r.to);
      return `<div class="an-arch-row"><div class="an-who">${whoTag(r.who)}${r.a?.main ? ` ${whoTag("Main")}` : ""}</div>
        <div class="an-text"><b>${esc(r.text)}</b>${r.sub ? ` <span class="row-sub">· ${esc(r.sub)}</span>` : ""}<div class="row-sub">${esc(md(r.from))}${r.to !== r.from ? " – " + esc(md(r.to)) : ""}, ${esc(r.to.slice(0, 4))} · ${n} Sunday${n === 1 ? "" : "s"}</div></div>
        ${r.mine ? `<button type="button" class="btn btn-sm" data-rerun="${esc(r.id)}">Run again…</button>` : ""}</div>`; }).join("")}</div>
    <div class="modal-actions"><span></span><div class="right"><button class="btn" id="an-arch-close" type="button">Close</button></div></div>`);
  el.classList.add("modal-wide");
  el.querySelector("#an-arch-close").addEventListener("click", closeModal);
  el.querySelectorAll("[data-rerun]").forEach((b) => b.addEventListener("click", () => youthAnnDialog(first, b.dataset.rerun, myOrgs, "", null, true)));
}

// also opened from the Program page ("+ Add announcement")
export const editSundayAnnouncements = (date) => weekModal(date);
function weekModal(date) {
  const s = sundayAnnouncements(date);
  const el = openModal(`<h3 style="margin-bottom:.2rem">Announcements <span class="row-sub">· ${esc(dOf(date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }))}</span></h3>
    <p class="row-sub" style="margin:0 0 .5rem">One announcement per line.</p>
    <textarea id="an-text" rows="7" style="width:100%" placeholder="e.g. Building cleaning this Saturday at 8:00 am">${esc(s.lines.join("\n"))}</textarea>
    <div class="modal-actions"><span></span><div class="right"><button class="btn" id="an-cancel" type="button">Cancel</button><button class="btn btn-primary" id="an-save" type="button">Save</button></div></div>`);
  el.querySelector("#an-text").focus();
  el.querySelector("#an-cancel").addEventListener("click", closeModal);
  el.querySelector("#an-save").addEventListener("click", async () => {
    if (await setSundayAnnouncements(date, el.querySelector("#an-text").value.split("\n"))) closeModal();
  });
}
