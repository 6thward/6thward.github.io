// Announcements & Activities page (2026-12-20): everything the program carries besides the meeting itself, in one
// place, added with one form.
//   • Something with a date is an activity — activities/{id} { org, title, date, time, place, note, weeks, feature };
//     it prints under "On the Calendar" for the last few Sundays before it and shows on the Calendar page.
//   • Something without a date is an announcement — orgAnnouncements/{id} { org, text, from, to, main }; it prints
//     with the Announcements every Sunday from its first to its last. "main" is the tag that makes one stand out.
//   • Once it has passed (the activity's day, the announcement's last Sunday) it leaves the page for the Archive.
//   • A line typed on one Sunday the old way (meetings/{date} → the "announcements" item) still prints; it is
//     listed at the foot of the page so it can be changed.
// Shown to anyone with the Sacrament Mtg page or the Activities page. A leader with only the Activities page adds
// and changes their own organization's; the people who run the program, anyone's.
import { can, ctx } from "./app.js?v=1797832037";
import { openModal, closeModal, esc, fmtTime, todayISO, comingSundayISO } from "./ui.js?v=1797832037";
import { youthAnnDialog, annOrgsAllowed, watchOrgAnnouncements, orgAnnouncements, watchMainBySunday, mainBySunday, setSundayMain, mainsFor } from "./program.js?v=1797832037";
import { sundayAnnouncements, setSundayAnnouncements, onMeetingsChange } from "./sacrament.js?v=1797832037";
import { watchActivities, onActivitiesChange, allActivities } from "./activities.js?v=1797832037";

const ORG_SHORT = { "Relief Society": "RS", "Elders Quorum": "EQ", "Young Women": "YW", "Young Men": "YM" };
const WHO_CLS = { Main: "w-main", Ward: "w-ward", Youth: "w-youth", "Young Women": "w-youth", "Young Men": "w-youth" };
let started = false;
let view = localStorage.getItem("sw-ann-view") === "week" ? "week" : "list"; // List | By Sunday
const STRIP = 6;  // Sundays shown in the list's week strip
const WEEKS = 8;  // Sundays shown in the By Sunday view
let focusDate = ""; // the Sunday someone came from on the Sacrament Mtg page: a new announcement starts there
const dOf = (iso) => new Date(iso + "T12:00:00");
const md = (s) => dOf(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const dayOf = (s) => dOf(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const whoTag = (who) => `<span class="an-who-tag ${WHO_CLS[who] || ""}">${esc(ORG_SHORT[who] || who || "Ward")}</span>`;
const sundaysIn = (from, to) => Math.floor((dOf(to) - dOf(from)) / 6048e5) + 1;
const myOrgs = () => annOrgsAllowed(can("sacrament", "edit"), can("activities", "edit"), ctx.profile?.organization);
// may this person change it? their own organization's; the people who run the program, anything
const mine = (org, orgs) => orgs.includes(org || "Ward") || orgs.includes("Ward");

export function initAnnouncements() {
  if (started) return;
  started = true;
  watchOrgAnnouncements(render);
  watchMainBySunday(render);
  watchActivities(); onActivitiesChange(render);
  onMeetingsChange(render);
  // the Announcements box on a Sunday's card (Sacrament Mtg page) sends people here
  window.addEventListener("sw:announcements-focus", (e) => { focusDate = e.detail?.date || ""; if (focusDate) view = "week"; render(); }); // …to that Sunday, in the By Sunday view
  render();
}

const addDaysISO = (iso, n) => { const d = dOf(iso); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function render() {
  const panel = document.getElementById("panel-announcements");
  if (!panel) return;
  const orgs = myOrgs(), first = comingSundayISO(), today = todayISO();
  const canStar = orgs.includes("Ward"); // the people who run the program pick each Sunday's main item
  const anns = orgAnnouncements(), acts = allActivities();
  const cal = acts.filter((a) => a.date >= today);                                        // still to come, soonest first
  const running = anns.filter((a) => a.to >= first).sort((x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to));
  const archived = anns.filter((a) => a.to < first).length + acts.filter((a) => a.date < today).length;
  const mainOn = (date) => mainsFor(date, [], acts); // that Sunday's main item(s): a star wins over the announcements' own Main ticks
  const isMain = (kind, id, date) => mainOn(date).some((m) => m.kind === kind && m.id === id);
  const strip = Array.from({ length: STRIP }, (_, i) => addDaysISO(first, 7 * i));
  const now = (on) => (on ? `<span class="an-now">On now</span>` : "");

  // ---- List: every announcement once, with the coming Sundays it prints on as a strip
  const calRow = (a) => { const ok = mine(a.org, orgs), on = a.printsFrom <= first;
    return `<div class="an-row an-cal${ok ? " act-row-ed" : ""}"${ok ? ` data-act="${esc(a.id)}" title="Click to change"` : ""}>
      <div class="an-date"><b>${esc(dayOf(a.date))}</b>${a.time ? `<span>${esc(fmtTime(a.time))}</span>` : ""}</div>
      <div class="an-text"><b>${esc(a.title)}</b><div class="an-line2">${whoTag(a.org)}${a.feature === "activity" ? `<span class="act-feat">banner</span>` : a.feature === "temple" ? `<span class="act-feat">temple day</span>` : ""}${a.place || a.note ? `<span class="row-sub">${esc([a.place, a.note].filter(Boolean).join(" · "))}</span>` : ""}</div></div>
      <div class="an-stat">${on ? now(true) : `<span class="an-later">prints from ${esc(md(a.printsFrom))}</span>`}</div>
    </div>`; };
  const annRow = (a) => { const ok = mine(a.org, orgs);
    const cells = strip.map((d) => { const runs = a.from <= d && d <= a.to, star = runs && isMain("ann", a.id, d);
      return `<span class="${star ? "star" : runs ? "on" : ""}" title="${esc(md(d))}${star ? " — main announcement" : runs ? " — prints" : ""}">${star ? "★" : runs ? "✓" : "·"}</span>`; }).join("");
    const anyMain = strip.some((d) => a.from <= d && d <= a.to && isMain("ann", a.id, d));
    return `<div class="an-row an-strip${ok ? " act-row-ed" : ""}"${ok ? ` data-ann="${esc(a.id)}" title="Click to change the wording or the weeks"` : ""}>
      <div class="an-text"><b>${esc(a.text)}</b><div class="an-line2">${whoTag(a.org)}${anyMain ? `<span class="an-mainq">★ Main</span>` : ""}${a.main?.note ? `<span class="row-sub">${esc(a.main.note)}</span>` : ""}${a.from > first ? `<span class="an-later">starts ${esc(md(a.from))}</span>` : ""}</div></div>
      <div class="an-weekcells">${cells}<em>${a.to > strip[STRIP - 1] ? `→ ${esc(md(a.to))}` : ""}</em></div>
    </div>`; };
  // lines typed on a single coming Sunday the old way (only people with the Sacrament Mtg page have these)
  const legacyFor = (date) => (can("sacrament") ? sundayAnnouncements(date).lines : []);
  const legacy = Array.from({ length: 12 }, (_, i) => addDaysISO(first, 7 * i)).map((date) => ({ date, lines: legacyFor(date) })).filter((x) => x.lines.length);
  const listHtml = `
    <h3 class="an-h">On the calendar <span class="row-sub">· activities and events — they print under “On the Calendar” for the Sundays before</span></h3>
    <div class="card">${cal.length ? cal.map(calRow).join("") : `<p class="row-sub" style="margin:0">Nothing with a date is coming up.</p>`}</div>
    <h3 class="an-h">Announcements <span class="row-sub">· no date — the squares are the coming Sundays each one prints</span></h3>
    <div class="card">${running.length ? `<div class="an-row an-strip an-strip-h"><span>Announcement</span><div class="an-weekcells">${strip.map((d) => `<span>${esc(md(d))}</span>`).join("")}<em></em></div></div>${running.map(annRow).join("")}` : `<p class="row-sub" style="margin:0">No announcements are running.</p>`}</div>
    ${legacy.length ? `<h3 class="an-h">Typed on one Sunday <span class="row-sub">· the old way; these still print</span></h3>
      <div class="card">${legacy.map((x) => x.lines.map((l) => `<div class="an-row an-cal${orgs.includes("Ward") ? " act-row-ed" : ""}"${orgs.includes("Ward") ? ` data-legacy="${x.date}" title="Click to change"` : ""}><div class="an-date"><b>${esc(md(x.date))}</b><span>1 Sunday</span></div><div class="an-text"><b>${esc(l)}</b><div class="an-line2">${whoTag("Ward")}</div></div><div></div></div>`).join("")).join("")}</div>` : ""}`;

  // ---- By Sunday: one card per coming Sunday with everything its program carries; ☆ makes a line that Sunday's main item
  const week = (date) => {
    const s = can("sacrament") ? sundayAnnouncements(date) : { label: "", noMeeting: false, lines: [] };
    if (s.noMeeting) return `<div class="an-week an-off"><div class="an-week-h"><b>${esc(md(date))}</b></div><div class="an-week-kind">${esc(s.label || "")}</div><div class="row-sub">No sacrament meeting, so no program.</div></div>`;
    const mains = mainOn(date), over = mainBySunday()[date];
    const star = (kind, id) => { const on = mains.some((m) => m.kind === kind && m.id === id);
      return canStar ? `<button type="button" class="an-star${on ? " on" : ""}" data-star="${kind}:${esc(id)}:${date}" title="${on ? "The main item this Sunday — click to take the star off" : "Make this the main item on this Sunday"}">${on ? "★" : "☆"}</button>` : on ? `<span class="an-star on">★</span>` : ""; };
    const onAnn = running.filter((a) => a.from <= date && date <= a.to).sort((x, y) => (x.org === "Ward" ? 0 : 1) - (y.org === "Ward" ? 0 : 1));
    const onCal = cal.filter((a) => a.date >= date && a.printsFrom <= date);
    const line = (kind, id, org, text, ok, extra = "") => { const on = mains.some((m) => m.kind === kind && m.id === id);
      return `<div class="an-wl${on ? " an-wl-main" : ""}">${star(kind, id)}<div class="an-wl-t${ok ? " an-click" : ""}"${ok ? ` data-${kind === "act" ? "act" : "ann"}="${esc(id)}" title="Click to change"` : ""}>${org && org !== "Ward" ? whoTag(org) + " " : ""}${esc(text)}${extra}</div></div>`; };
    return `<div class="an-week${date === focusDate ? " an-focus" : ""}" data-an-week="${date}">
      <div class="an-week-h"><b>${esc(md(date))}</b>${orgs.length ? `<button type="button" class="btn btn-sm" data-week="${date}">+ Add</button>` : ""}</div>
      <div class="an-week-kind">${esc(s.label || "")}${over ? ` <span class="an-mainq" title="The main item was picked for this Sunday here">★ picked${over.none ? ": none" : ""}</span>` : ""}</div>
      <div class="an-wk-lbl">Announcements</div>
      ${onAnn.map((a) => line("ann", a.id, a.org, a.text, mine(a.org, orgs))).join("")}
      ${s.lines.map((l) => `<div class="an-wl"><span class="an-star-gap"></span><div class="an-wl-t${orgs.includes("Ward") ? " an-click" : ""}"${orgs.includes("Ward") ? ` data-legacy="${date}"` : ""}>${esc(l)} <span class="row-sub">· this Sunday only</span></div></div>`).join("")}
      ${onAnn.length || s.lines.length ? "" : `<div class="row-sub an-wk-none">None.</div>`}
      <div class="an-wk-lbl">On the calendar</div>
      ${onCal.map((a) => line("act", a.id, a.org, `${dayOf(a.date)}${a.time ? " · " + fmtTime(a.time) : ""} — ${a.title}`, mine(a.org, orgs), a.feature === "temple" ? ` <span class="act-feat">temple day</span>` : a.feature === "activity" ? ` <span class="act-feat">banner</span>` : "")).join("")}
      ${onCal.length ? "" : `<div class="row-sub an-wk-none">Nothing.</div>`}
    </div>`; };
  const weekHtml = `${canStar ? `<p class="row-sub" style="margin:0 0 .6rem">☆ makes a line the main item on that Sunday: the black strip on the front and the bold first line. It wins over anything ticked “Main announcement” for that Sunday; click ★ again to take it off.</p>` : ""}
    <div class="an-weeks">${Array.from({ length: WEEKS }, (_, i) => addDaysISO(first, 7 * i)).concat(focusDate && focusDate > addDaysISO(first, 7 * (WEEKS - 1)) ? [focusDate] : []).map(week).join("")}</div>`;

  panel.innerHTML = `
    <div class="panel-head">
      <div><h2>Announcements &amp; Activities</h2><p class="panel-sub">What the program carries besides the meeting itself. Give something a date and it is an activity: it goes on the calendar too. Once it has passed it is archived and leaves this page.</p></div>
      <div class="panel-actions"><span class="view-toggle an-view"><button type="button" class="chip${view === "list" ? " active" : ""}" data-view="list">List</button><button type="button" class="chip${view === "week" ? " active" : ""}" data-view="week">By Sunday</button></span>
        ${orgs.length ? `<button type="button" class="btn btn-primary" id="an-add">+ Add</button>` : ""}</div>
    </div>
    ${focusDate && orgs.length ? `<div class="an-came"><span>A new announcement will start on <b>${esc(dayOf(focusDate))}</b>, the Sunday you came from.</span><button type="button" class="btn btn-sm" id="an-came-x">Use the coming Sunday instead</button></div>` : ""}
    ${view === "week" ? weekHtml : listHtml}
    ${archived ? `<p style="margin:1rem 0 0"><button type="button" class="btn btn-sm" id="an-archive">Archived (${archived})</button></p>` : ""}`;
  const start = focusDate && focusDate >= first ? focusDate : first;
  panel.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { view = b.dataset.view; localStorage.setItem("sw-ann-view", view); render(); }));
  panel.querySelector("#an-add")?.addEventListener("click", () => youthAnnDialog(start, "", orgs, "Ward"));
  panel.querySelector("#an-came-x")?.addEventListener("click", () => { focusDate = ""; render(); });
  panel.querySelectorAll("[data-ann]").forEach((r) => r.addEventListener("click", () => youthAnnDialog(first, r.dataset.ann, orgs)));
  panel.querySelectorAll("[data-act]").forEach((r) => r.addEventListener("click", () => youthAnnDialog(first, "", orgs, "", null, false, acts.find((a) => a.id === r.dataset.act))));
  panel.querySelectorAll("[data-legacy]").forEach((l) => l.addEventListener("click", () => weekModal(l.dataset.legacy)));
  panel.querySelectorAll("[data-week]").forEach((b) => b.addEventListener("click", () => youthAnnDialog(b.dataset.week, "", orgs, "Ward")));
  panel.querySelectorAll("[data-star]").forEach((b) => b.addEventListener("click", async (e) => {
    e.stopPropagation();
    const [kind, id, date] = b.dataset.star.split(":");
    const on = mainOn(date).some((m) => m.kind === kind && m.id === id);
    if (!on) return void setSundayMain(date, { kind, id }); // star it: this is the main item that Sunday
    // take the star off: nothing is main that Sunday — unless nothing would be anyway, then just drop the pick
    const wouldBe = anns.some((a) => a.main && a.from <= date && date <= a.to && a.main.from <= date && date <= a.main.to);
    setSundayMain(date, wouldBe ? { none: true } : null);
  }));
  panel.querySelector("#an-archive")?.addEventListener("click", () => archiveModal(orgs, first, today));
  if (view === "week" && focusDate) setTimeout(() => panel.querySelector(`[data-an-week="${focusDate}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
}

// Archive: what has passed, newest first — out of the way of the page, but there to look back at or to use again
// without retyping.
function archiveModal(orgs, first, today) {
  const rows = [
    ...orgAnnouncements().filter((a) => a.to < first).map((a) => ({ kind: "ann", id: a.id, org: a.org, text: a.text, when: `${md(a.from)}${a.to !== a.from ? " – " + md(a.to) : ""}, ${a.to.slice(0, 4)} · ${sundaysIn(a.from, a.to)} Sunday${sundaysIn(a.from, a.to) === 1 ? "" : "s"}`, key: a.to, main: !!a.main })),
    ...allActivities().filter((a) => a.date < today).map((a) => ({ kind: "act", id: a.id, org: a.org, text: a.title, when: `${dayOf(a.date)}, ${a.date.slice(0, 4)}${a.place ? " · " + a.place : ""}`, key: a.date, main: false, a })),
  ].sort((x, y) => y.key.localeCompare(x.key));
  const el = openModal(`<h3 style="margin-bottom:.2rem">Archived <span class="row-sub">· ${rows.length}</span></h3>
    <p class="row-sub" style="margin:0 0 .6rem">These have passed, so they no longer print or show on the page.</p>
    <div class="an-arch">${rows.map((r) => `<div class="an-arch-row"><div class="an-who">${whoTag(r.org)}${r.main ? ` ${whoTag("Main")}` : ""}</div>
        <div class="an-text"><b>${esc(r.text)}</b> <span class="act-feat">${r.kind === "act" ? "activity" : "announcement"}</span><div class="row-sub">${esc(r.when)}</div></div>
        ${mine(r.org, orgs) ? `<button type="button" class="btn btn-sm" data-again="${r.kind}:${esc(r.id)}">Use again…</button>` : ""}</div>`).join("")}</div>
    <div class="modal-actions"><span></span><div class="right"><button class="btn" id="an-arch-close" type="button">Close</button></div></div>`);
  el.classList.add("modal-wide");
  el.querySelector("#an-arch-close").addEventListener("click", closeModal);
  el.querySelectorAll("[data-again]").forEach((b) => b.addEventListener("click", () => { const [kind, id] = b.dataset.again.split(":");
    if (kind === "ann") youthAnnDialog(first, id, orgs, "", null, true);
    else youthAnnDialog(first, "", orgs, "", null, true, rows.find((r) => r.kind === "act" && r.id === id)?.a); }));
}

// a line typed on one Sunday the old way: still changed where it was typed
function weekModal(date) {
  const s = sundayAnnouncements(date);
  const el = openModal(`<h3 style="margin-bottom:.2rem">Announcements <span class="row-sub">· ${esc(dOf(date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }))} only</span></h3>
    <p class="row-sub" style="margin:0 0 .5rem">One announcement per line. To run one for several Sundays, clear it here and add it with “+ Add” instead.</p>
    <textarea id="an-text" rows="7" style="width:100%">${esc(s.lines.join("\n"))}</textarea>
    <div class="modal-actions"><span></span><div class="right"><button class="btn" id="an-cancel" type="button">Cancel</button><button class="btn btn-primary" id="an-save" type="button">Save</button></div></div>`);
  el.querySelector("#an-text").focus();
  el.querySelector("#an-cancel").addEventListener("click", closeModal);
  el.querySelector("#an-save").addEventListener("click", async () => {
    if (await setSundayAnnouncements(date, el.querySelector("#an-text").value.split("\n"))) closeModal();
  });
}
