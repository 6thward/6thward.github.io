// Announcements page (2026-12-20): everything the program announces, in one place.
//   • Main announcements — the emphasized ones (settings/mainAnnouncements): a black strip on the front, a bold
//     box leading the Announcements, or both, on every program between two Sundays.
//   • Each coming Sunday's ordinary announcements — the same lines as on the Sacrament Mtg page
//     (meetings/{date} → the "announcements" item), so a change in either place shows in both.
// Rides on the Sacrament Mtg page's access.
import { db } from "./firebase-init.js?v=1797829855";
import { can, ctx } from "./app.js?v=1797829855";
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { openModal, closeModal, toast, esc, comingSundayISO } from "./ui.js?v=1797829855";
import { mainAnnDialog, cleanMain, youthAnnDialog, annOrgsAllowed, watchOrgAnnouncements, orgAnnouncements } from "./program.js?v=1797829855";
import { sundayAnnouncements, setSundayAnnouncements, onMeetingsChange } from "./sacrament.js?v=1797829855";
import { comingActivities } from "./activities.js?v=1797829855";

const ORG_SHORT = { "Relief Society": "RS", "Elders Quorum": "EQ" };
const WEEKS = 8; // how many coming Sundays are listed
let main = [], youth = [], started = false;
const canEdit = () => can("sacrament", "edit");
const dOf = (iso) => new Date(iso + "T12:00:00");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const md = (s) => dOf(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const comingSundays = () => {
  const d = dOf(comingSundayISO());
  return Array.from({ length: WEEKS }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + 7 * i); return iso(x); });
};
const where = (a) => (a.front && a.back ? "front and back" : a.front ? "front" : "with the announcements");

export function initAnnouncements() {
  if (started) return;
  started = true;
  onSnapshot(doc(db, "settings", "mainAnnouncements"), (snap) => { main = cleanMain(snap.exists() ? snap.data().list : []); render(); }, () => {});
  watchOrgAnnouncements(() => { youth = orgAnnouncements(); render(); });
  onMeetingsChange(render);
  render();
}

function render() {
  const panel = document.getElementById("panel-announcements");
  if (!panel) return;
  const ed = canEdit(), sundays = comingSundays(), first = sundays[0];
  const running = main.filter((a) => a.to >= first).sort((a, b) => a.from.localeCompare(b.from));
  const mainRow = (a) => `<div class="act-row${ed ? " act-row-ed" : ""}"${ed ? ` data-main="${esc(a.id)}" title="Click to change"` : ""}>
      <div class="act-when"><b>${esc(md(a.from))} – ${esc(md(a.to))}</b></div>
      <div class="act-what"><div><b>${esc(a.title)}</b> ${a.from <= first ? `<span class="pg-main-tag">Active</span>` : `<span class="act-feat">starts ${esc(md(a.from))}</span>`}</div>${a.note ? `<div class="row-sub">${esc(a.note)}</div>` : ""}</div>
      <div class="act-print row-sub">${where(a)}</div>
    </div>`;
  const youthRunning = youth.filter((a) => a.to >= first).sort((a, b) => a.from.localeCompare(b.from));
  const myOrgs = annOrgsAllowed(ed, can("activities", "edit"), ctx.profile?.organization); // each person: their own organization only
  const edYouth = myOrgs.length > 0;
  const youthRow = (a) => `<div class="act-row${myOrgs.includes(a.org) ? " act-row-ed" : ""}"${myOrgs.includes(a.org) ? ` data-youth="${esc(a.id)}" title="Click to change"` : ""}>
      <div class="act-when"><b>${esc(md(a.from))}${a.to !== a.from ? " – " + esc(md(a.to)) : ""}</b></div>
      <div class="act-what"><div><span class="act-org">${esc(a.org)}</span> ${esc(a.text)} ${a.from <= first ? `<span class="pg-main-tag an-youth-tag">On now</span>` : `<span class="act-feat">starts ${esc(md(a.from))}</span>`}</div></div>
    </div>`;
  const week = (date) => {
    const s = sundayAnnouncements(date), on = main.filter((a) => a.from <= date && date <= a.to), yo = youth.filter((a) => a.from <= date && date <= a.to);
    return `<div class="an-week${s.noMeeting ? " an-off" : ""}">
      <div class="an-week-h"><b>${esc(dOf(date).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</b> <span class="row-sub">${esc(s.label || "")}</span>
        ${ed && !s.noMeeting ? `<button type="button" class="btn btn-sm" data-week="${date}">${s.lines.length ? "Change" : "+ Add"}</button>` : ""}</div>
      ${on.map((a) => `<div class="an-line an-main"><span class="pg-main-tag">Main</span> ${esc(a.title)}</div>`).join("")}
      ${s.noMeeting ? `<div class="row-sub">No sacrament meeting, so no program.</div>`
        : s.lines.length ? s.lines.map((l) => `<div class="an-line">• ${esc(l)}</div>`).join("")
        : on.length || yo.length ? "" : `<div class="row-sub">No announcements yet.</div>`}
      ${s.noMeeting ? "" : yo.map((a) => `<div class="an-line"><span class="pg-main-tag an-youth-tag">${esc(ORG_SHORT[a.org] || a.org)}</span> ${esc(a.text)}</div>`).join("")}
    </div>`;
  };
  panel.innerHTML = `
    <div class="panel-head">
      <div><h2>Announcements</h2><p class="panel-sub">What the Sunday program announces. A change here shows on the Sacrament Mtg page too.</p></div>
      <div class="panel-actions">${ed ? `<button type="button" class="btn btn-primary" id="an-main-add">+ Add Main Announcement</button>` : ""}</div>
    </div>
    <h3 class="an-h">Main announcements <span class="row-sub">· the one thing nobody should miss — printed big, every Sunday between its two dates</span></h3>
    <div class="card">${running.length ? running.map(mainRow).join("") : `<p class="row-sub" style="margin:0">None right now.</p>`}</div>
    <h3 class="an-h an-h-row"><span>Organization announcements <span class="row-sub">· Relief Society, Elders Quorum and Primary print with the Announcements, tagged; the Youth get their own box</span></span>${edYouth ? `<button type="button" class="btn btn-sm" id="an-youth-add">+ Add an Organization's Announcement</button>` : ""}</h3>
    <div class="card">${youthRunning.length ? youthRunning.map(youthRow).join("") : `<p class="row-sub" style="margin:0">None right now.</p>`}</div>
    <h3 class="an-h">By Sunday <span class="row-sub">· the ordinary announcements, one line each</span></h3>
    <div class="an-weeks">${sundays.map(week).join("")}</div>`;
  const sources = () => ({ ann: sundayAnnouncements(first).lines, acts: comingActivities(first) });
  panel.querySelector("#an-main-add")?.addEventListener("click", () => mainAnnDialog(first, closeModal, "new", sources()));
  panel.querySelectorAll("[data-main]").forEach((r) => r.addEventListener("click", () => mainAnnDialog(first, closeModal, r.dataset.main, sources())));
  panel.querySelector("#an-youth-add")?.addEventListener("click", () => youthAnnDialog(first, "", myOrgs));
  panel.querySelectorAll("[data-youth]").forEach((r) => r.addEventListener("click", () => youthAnnDialog(first, r.dataset.youth, myOrgs)));
  panel.querySelectorAll("[data-week]").forEach((b) => b.addEventListener("click", () => weekModal(b.dataset.week)));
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
