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
import { can, ctx } from "./app.js?v=1798428758";
import { openModal, closeModal, esc, fmtTime, todayISO, comingSundayISO, sessionSpan, sessionLabels } from "./ui.js?v=1798428758";
import { youthAnnDialog, annOrgsAllowed, watchOrgAnnouncements, orgAnnouncements, watchMainBySunday, mainBySunday, setSundayMain, mainsFor, ORG_PILL, previewBackDialog } from "./program.js?v=1798428758";
import { sundayAnnouncements, setSundayAnnouncements, onMeetingsChange } from "./sacrament.js?v=1798428758";
import { watchActivities, onActivitiesChange, allActivities } from "./activities.js?v=1798428758";
import { orgColor } from "./org-colors.js?v=1798428758";

const ORG_SHORT = {}; // organization names are spelled out on the pills (Jordan, 2026-12-20; were RS / EQ / YW / YM)
const WHO_CLS = { Main: "w-main", Ward: "w-ward" };
// each organization's pill in its own colour (Jordan's picks, 2026-12-20: Primary orange, Young Women pink, Relief
// Society purple, Elders Quorum green, the ward charcoal; temple days are red). Anything else keeps its usual colour.
const whoColor = (who) => ORG_PILL[who] || orgColor(who);
let started = false;
let view = ["week", "year"].includes(localStorage.getItem("sw-ann-view")) ? localStorage.getItem("sw-ann-view") : "list"; // List | By Sunday | Year
const STRIP = 6;  // Sundays shown in the list's week strip
const WEEKS = 8;  // Sundays shown in the By Sunday view
let fltTemple = false;  // show only the temple days
let fltOrg = "";        // show one organization's only ("" = everyone's)
let sortBy = "prints";  // "prints" = by the first Sunday it prints · "date" = by its date (an activity's day, an announcement's "until")
let focusDate = ""; // the Sunday someone came from on the Sacrament Mtg page: a new announcement starts there
const dOf = (iso) => new Date(iso + "T12:00:00");
const md = (s) => dOf(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const dayOf = (s) => dOf(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const whoTag = (who) => (WHO_CLS[who || "Ward"] ? `<span class="an-who-tag ${WHO_CLS[who || "Ward"]}">${esc(who || "Ward")}</span>`
  : `<span class="an-who-tag w-org" style="--org:${whoColor(who)}">${esc(ORG_SHORT[who] || who)}</span>`);
const sundaysIn = (from, to) => Math.floor((dOf(to) - dOf(from) + 72e5) / 6048e5) + 1; // + two hours: a week with the clock change is an hour short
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
  window.addEventListener("sw:announcements-focus", (e) => { focusDate = e.detail?.date || ""; if (focusDate) view = "list"; render(); }); // opens with the List on top (Jordan, 2026-12-21); the By Sunday cards are under it
  render();
}

const addDaysISO = (iso, n) => { const d = dOf(iso); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function render() {
  const panel = document.getElementById("panel-announcements");
  if (!panel) return;
  const orgs = myOrgs(), first = comingSundayISO(), today = todayISO();
  const canStar = orgs.includes("Ward"); // the people who run the program pick each Sunday's main item
  const anns = orgAnnouncements(), acts = allActivities();
  const cal = acts.filter((a) => a.end >= today);                                         // still to come (a repeating one until its last day), soonest first
  const running = anns.filter((a) => a.to >= first).sort((x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to));
  const archived = anns.filter((a) => a.to < first).length + acts.filter((a) => a.end < today).length;
  const mainOn = (date) => mainsFor(date, [], acts); // that Sunday's main item(s): a star wins over the announcements' own Main ticks
  const isMain = (kind, id, date) => mainOn(date).some((m) => m.kind === kind && m.id === id);
  const strip = Array.from({ length: STRIP }, (_, i) => addDaysISO(first, 7 * i));
  const now = (on) => (on ? `<span class="an-now">On now</span>` : "");

  // ---- List: ONE table (Jordan, 2026-12-20) — the announcement and who it is for lead each row; when it is and the
  // coming Sundays it prints on sit in columns to the right. Activities and plain announcements share the table,
  // in the order they first print.
  // a little temple for the ward temple days (purple, so they stand apart)
  const TEMPLE = `<svg class="an-temple" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0.6v2.2M7 1.6h2M8 2.8l1.7 2.6H6.3L8 2.8zM6.7 5.4h2.6v3H6.7zM3 8.4h10v6.4H3zM1.8 14.8h12.4M5.2 14.8v-3h1.6v3M9.2 14.8v-3h1.6v3" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  // Only the Sundays an item prints get a square (Jordan, 2026-12-20): before it starts and after it has expired the place is left blank, not greyed
  const GONE = `<span class="gone" aria-hidden="true"></span>`;
  const cellsFor = (kind, id, runs, temple = false) => { return strip.map((d) => { if (!runs(d)) return GONE;
    const r = true, star = isMain(kind, id, d);
    const tip = `${md(d)}${star ? " — the main item this Sunday" : r ? " — prints" : ""}${r && canStar ? (star ? " · click to take the star off" : " · click to make it the main item") : ""}`;
    const cls = `${star ? "star" : r ? "on" : ""}${r && temple && !star ? " tmp" : ""}${r && canStar ? " pick" : ""}`;
    return `<span class="${cls}" data-d="${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}"${r && canStar ? ` data-star="${kind}:${esc(id)}:${d}" role="button"` : ""} title="${esc(tip)}">${star ? "★" : r ? (temple ? TEMPLE : "✓") : "·"}</span>`; }).join(""); };
  // a small calendar beside an activity's date on a phone, where there is no "Activity date" heading (Jordan, 2026-12-20)
  const CAL = `<svg class="an-cal" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.75" y="3" width="12.5" height="11.25" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M1.75 6.6h12.5M5 1.4v3M11 1.4v3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
  const timeHtml = (t) => (t ? `<span class="an-time"><i> · </i>${esc(fmtTime(t))}</span>` : ""); // under the date on a desktop, beside it on a phone
  const rowHtml = ({ ok, attr, org, text, sub, feat, when, cells, more, temple, plain, starts, ends, subtext, multi, sessline }) => `<div class="an-row an-one${ok ? " act-row-ed" : ""}${temple ? " an-is-temple" : ""}${plain ? " an-plain" : ""}${multi ? " an-multi" : ""}"${ok ? ` ${attr} title="Click to change"` : ""}>
      <div class="an-for">${temple ? `<span class="an-temple-tag">${TEMPLE} Temple</span>` : whoTag(org)}</div>
      <div class="an-text"><b>${esc(text)}</b>${feat ? ` <span class="act-feat">${feat}</span>` : ""}${sub ? ` <span class="row-sub an-sub">${esc(sub)}</span>` : ""}${sessline ? `<span class="an-subtext an-sessline">${esc(sessline)}</span>` : ""}${subtext ? `<span class="an-subtext"><i>Subtext:</i> ${esc(subtext)}</span>` : ""}</div>
      <div class="an-when">${when}</div>
      <div class="an-start" title="The first and last day it prints on the program">${esc(md(starts))}${ends && ends !== starts ? ` – ${esc(md(ends))}` : ""}</div>
      <div class="an-weekcells">${cells}<em>${more}</em></div>
    </div>`;
  const legacyFor = (date) => (can("sacrament") ? sundayAnnouncements(date).lines : []); // lines typed on one Sunday the old way
  const legacy = Array.from({ length: 12 }, (_, i) => addDaysISO(first, 7 * i)).map((date) => ({ date, lines: legacyFor(date) })).filter((x) => x.lines.length);
  const rows = [
    ...cal.map((a) => { const runs = (d) => a.printsFrom <= d && d <= a.end;
      const wd = dOf(a.date).toLocaleDateString("en-US", { weekday: "long" });
      return { multi: a.sessions.length > 0, sessline: a.sessions.length ? sessionLabels(a.sessions).join(" · ") : "", starts: a.printsFrom, ends: a.end, dkey: a.occ.find((d) => d >= today) || a.date, key: a.printsFrom < first ? first : a.printsFrom, key2: a.date, ok: mine(a.org, orgs), attr: `data-act="${esc(a.id)}"`, org: a.org, text: a.title, sub: [a.place, a.youthBap ? `Youth baptisms ${dayOf(a.youthBap.date)}${a.youthBap.time ? " · " + fmtTime(a.youthBap.time) : ""}` : ""].filter(Boolean).join(" · "), subtext: a.note || "",
        feat: a.feature === "activity" ? "banner" : "",
        when: a.sessions.length ? `${CAL}<b>${esc(sessionSpan(a.sessions))}</b><span class="an-sessions">${sessionLabels(a.sessions).map((x) => `<span>${esc(x)}</span>`).join("")}</span>`
          : a.until ? `${CAL}<b>${esc(wd)}s</b>${timeHtml(a.time)}<span class="an-rep">${esc(md(a.date))} – ${esc(md(a.until))}</span>` : `${CAL}<b>${esc(dayOf(a.date))}</b>${timeHtml(a.time)}`,
        temple: a.feature === "temple", cells: cellsFor("act", a.id, runs, a.feature === "temple"), more: a.end > addDaysISO(strip[STRIP - 1], 6) ? `→ ${esc(md(a.end))}` : "", anyMain: strip.some((d) => runs(d) && isMain("act", a.id, d)) }; }),
    ...running.map((a) => { const runs = (d) => a.from <= d && d <= a.to;
      return { plain: true, starts: a.from, ends: a.to, dkey: a.to, key: a.from < first ? first : a.from, key2: a.to, ok: mine(a.org, orgs), attr: `data-ann="${esc(a.id)}"`, org: a.org, text: a.text, sub: "", subtext: a.sub || "", feat: a.banner ? "banner" : "",
        when: `<span class="an-nodate an-until" title="An announcement, not an activity: it shows from ${esc(md(a.from))} until ${esc(md(a.to))}">until ${esc(md(a.to))}</span><span class="an-nodate an-dash" title="An announcement — it has no date of its own">—</span>`, cells: cellsFor("ann", a.id, runs), more: a.to > strip[STRIP - 1] ? `→ ${esc(md(a.to))}` : "", anyMain: strip.some((d) => runs(d) && isMain("ann", a.id, d)) }; }),
    ...legacy.flatMap((x) => x.lines.map((l) => ({ plain: true, starts: x.date, ends: x.date, dkey: x.date, key: x.date, key2: x.date, ok: orgs.includes("Ward"), attr: `data-legacy="${x.date}"`, org: "Ward", text: l, sub: "this Sunday only", feat: "", when: `<span class="an-nodate an-until">until ${esc(md(x.date))}</span><span class="an-nodate an-dash">—</span>`,
      cells: strip.map((d) => (d !== x.date ? GONE : `<span class="on">✓</span>`)).join(""), more: "", anyMain: false }))),
  ];
  // filter by organization, sort by when it prints or by date (Jordan, 2026-12-20)
  const orgsHere = [...new Set([...cal.map((a) => a.org || "Ward"), ...running.map((a) => a.org || "Ward")])];
  const ORDER = ["Ward", "Relief Society", "Elders Quorum", "Primary", "Young Women", "Young Men", "Youth"];
  orgsHere.sort((x, y) => (ORDER.indexOf(x) < 0 ? 99 : ORDER.indexOf(x)) - (ORDER.indexOf(y) < 0 ? 99 : ORDER.indexOf(y)) || x.localeCompare(y));
  // "Temple days" is a filter of its own (Jordan, 2026-12-21), beside the organization one: on = only the temple days
  if (fltOrg && !orgsHere.includes(fltOrg)) fltOrg = "";
  const keep = (org, temple = false) => (!fltOrg || (org || "Ward") === fltOrg) && (!fltTemple || temple);
  const shown = rows.filter((r) => keep(r.org, !!r.temple)).sort((x, y) => (sortBy === "date" ? x.dkey.localeCompare(y.dkey) : 0) || x.key.localeCompare(y.key) || x.key2.localeCompare(y.key2));
  // the filter is a drop-down (Jordan, 2026-12-20; it was a row of pills, which took three lines on a phone)
  const filterBar = rows.length ? `<div class="an-filters"><label class="an-sort an-fltsel"><span class="row-sub">Show</span><select id="an-flt"><option value="">Everyone's</option>${orgsHere.map((o) => `<option value="${esc(o)}"${fltOrg === o ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></label>
      <button type="button" class="an-tflt${fltTemple ? " on" : ""}" id="an-flt-temple" aria-pressed="${fltTemple}" title="Show only the temple days">${TEMPLE} Temple days</button>
      <label class="an-sort"><span class="row-sub">Sort by</span><select id="an-sort"><option value="prints"${sortBy === "prints" ? " selected" : ""}>When it prints</option><option value="date"${sortBy === "date" ? " selected" : ""}>Date</option></select></label></div>` : "";
  const listHtml = `${canStar && rows.length ? `<div class="an-pickhint" title="The main item prints as a large heading at the top of the back of the program."><span class="an-pickhint-star">★</span><span><b>Main item:</b> tap a Sunday’s square to star it.</span></div>` : ""}
    <div class="card an-table">${rows.length ? `<div class="an-row an-one an-one-h"><span>For</span><span>Announcement</span><span class="an-sorth" data-sorth title="The day of the activity — click to sort by date">Activity<br>date${sortBy === "date" ? " ▲" : ""}</span><span class="an-start" title="The first and last day it prints on the program">Prints on<br>program</span><div class="an-weekcells">${strip.map((d) => `<span>${esc(md(d))}</span>`).join("")}<em></em></div></div>${shown.length ? shown.map(rowHtml).join("") : `<p class="row-sub" style="margin:.6rem .4rem">${fltTemple ? (fltOrg ? `No temple day for ${esc(fltOrg)}.` : "No temple day is coming up.") : `Nothing for ${esc(fltOrg)} right now.`}</p>`}`
    : `<p class="row-sub" style="margin:0">Nothing yet. Add the first announcement or activity with “+ Add”.</p>`}</div>
    <p class="row-sub" style="margin:.5rem 0 0">Each square is a Sunday it prints on the program. Anything with a date is an activity and goes on the calendar too.</p>`;

  // ---- By Sunday: one row for each coming Sunday (Jordan picked wireframe C, 2026-12-26; it was a card a Sunday): the main
  // item, the other announcements and what is on the calendar. ☆ beside a line makes it that Sunday's main item.
  const week = (date) => {
    const s = can("sacrament") ? sundayAnnouncements(date) : { label: "", noMeeting: false, lines: [] };
    if (s.noMeeting) return `<div class="aw-row aw-off"><div class="aw-c aw-day"><b>${esc(md(date))}</b></div><div class="aw-c aw-offnote">${esc(s.label || "No meeting")} · no sacrament meeting, so no program</div></div>`;
    const mains = mainOn(date), over = mainBySunday()[date];
    const isMain = (kind, id) => mains.some((m) => m.kind === kind && m.id === id);
    const star = (kind, id) => { const on = isMain(kind, id);
      return canStar ? `<button type="button" class="an-star${on ? " on" : ""}" data-star="${kind}:${esc(id)}:${date}" title="${on ? "The main item this Sunday — click to take the star off" : "Make this the main item on this Sunday"}">${on ? "★" : "☆"}</button>` : on ? `<span class="an-star on">★</span>` : ""; };
    const onAnn = running.filter((a) => a.from <= date && date <= a.to && keep(a.org, false)).sort((x, y) => (x.org === "Ward" ? 0 : 1) - (y.org === "Ward" ? 0 : 1));
    const onCal = cal.filter((a) => a.end >= date && a.printsFrom <= date && keep(a.org, a.feature === "temple")).map((a) => ({ ...a, date: a.occ.find((d) => d >= date) || a.date })); // a repeating one at its next day
    const line = (kind, id, org, text, ok, extra = "") => `<div class="an-wl${isMain(kind, id) ? " an-wl-main" : ""}">${star(kind, id)}<div class="an-wl-t${ok ? " an-click" : ""}"${ok ? ` data-${kind === "act" ? "act" : "ann"}="${esc(id)}" title="Click to change"` : ""}>${org && org !== "Ward" ? whoTag(org) + " " : ""}${esc(text)}${extra}</div></div>`;
    const annLine = (a) => line("ann", a.id, a.org, a.text, mine(a.org, orgs));
    const calLine = (a) => line("act", a.id, a.org, `${a.sessions.some((x) => x.date >= date) ? `${sessionSpan(a.sessions.filter((x) => x.date >= date))} · ${sessionLabels(a.sessions.filter((x) => x.date >= date)).join(", ")}` : `${dayOf(a.date)}${a.time ? " · " + fmtTime(a.time) : ""}`} — ${a.title}`, mine(a.org, orgs), a.feature === "temple" ? ` <span class="an-temple-tag">${TEMPLE} temple day</span>` : a.feature === "activity" ? ` <span class="act-feat">banner</span>` : a.until ? ` <span class="act-feat">every week</span>` : "");
    const legacy = s.lines.map((l) => `<div class="an-wl"><span class="an-star-gap"></span><div class="an-wl-t${orgs.includes("Ward") ? " an-click" : ""}"${orgs.includes("Ward") ? ` data-legacy="${date}"` : ""}>${esc(l)} <span class="row-sub">· this Sunday only</span></div></div>`);
    // the starred line(s) sit in the Main item column; everything else stays in its own column
    const mainCol = [...onAnn.filter((a) => isMain("ann", a.id)).map(annLine), ...onCal.filter((a) => isMain("act", a.id)).map(calLine)];
    const annCol = [...onAnn.filter((a) => !isMain("ann", a.id)).map(annLine), ...legacy];
    const calCol = onCal.filter((a) => !isMain("act", a.id)).map(calLine);
    const cell = (cls, label, items) => `<div class="aw-c ${cls}${items.length ? "" : " aw-cnil"}" data-l="${label}">${items.join("") || `<span class="aw-dash">—</span>`}</div>`;
    const empty = !mainCol.length && !annCol.length && !calCol.length;
    return `<div class="aw-row${date === focusDate ? " an-focus" : ""}${empty ? " aw-empty" : ""}" data-an-week="${date}">
      <div class="aw-c aw-day"><b>${esc(md(date))}</b><span class="aw-kind">${esc(s.label || "")}</span>${over ? `<span class="an-mainq" title="The main item was picked for this Sunday here">★ picked${over.none ? ": none" : ""}</span>` : ""}${empty ? `<span class="aw-nil">nothing yet</span>` : ""}</div>
      ${cell("aw-main", "Main item", mainCol)}${cell("aw-ann", "Other announcements", annCol)}${cell("aw-cal", "On the calendar", calCol)}
      <div class="aw-c aw-add">${can("sacrament") ? `<button type="button" class="btn btn-sm btn-ghost" data-prev="${date}" title="See the back of the program for this Sunday">Preview</button>` : ""}${orgs.length ? `<button type="button" class="btn btn-sm btn-ghost" data-week="${date}">+ Add</button>` : ""}</div>
    </div>`; };
  const weekHtml = `${canStar ? `<div class="an-pickhint" title="The main item prints as a large heading at the top of the back of the program."><span class="an-pickhint-star">★</span><span><b>Main item:</b> tap the ☆ beside a line to star it.</span></div>` : ""}
    <div class="aw-rows"><div class="aw-head"><span>Week</span><span>Main item</span><span>Other announcements</span><span>On the calendar</span><span></span></div>
    ${Array.from({ length: WEEKS }, (_, i) => addDaysISO(first, 7 * i)).concat(focusDate && focusDate > addDaysISO(first, 7 * (WEEKS - 1)) ? [focusDate] : []).map(week).join("")}</div>`;

  // The Year view (Jordan, 2026-12-21): two plain lists — the temple days and the ward's activities, this year and on —
  // without every announcement mixed in. They are the same entries as the List, so nothing is entered twice.
  const yearStart = `${today.slice(0, 4)}-01-01`, wdOf = (d) => dOf(d).toLocaleDateString("en-US", { weekday: "long" });
  // a row: the date, then the headline, the time and place under it, then the subtext (Jordan, 2026-12-21)
  const yrRow = (a, tag = false) => { const ok = mine(a.org, orgs), past = a.end < today;
    const when = a.sessions.length ? sessionSpan(a.sessions) : a.until ? `${wdOf(a.date)}s` : dayOf(a.date);
    const meta = [a.until ? `${md(a.date)} – ${md(a.until)}` : "", a.sessions.length ? sessionLabels(a.sessions).join(" · ") : a.time ? fmtTime(a.time) : "", a.place, a.youthBap ? `Youth baptisms ${dayOf(a.youthBap.date)}${a.youthBap.time ? " · " + fmtTime(a.youthBap.time) : ""}` : ""].filter(Boolean).join(" · ");
    return `<li class="an-yr-row${ok ? " act-row-ed" : ""}${past ? " an-yr-past" : ""}"${ok ? ` data-act="${esc(a.id)}" title="Click to change"` : ""}><b>${esc(when)}</b><div><div class="an-yr-t">${tag ? `${whoTag(a.org)} ` : ""}${esc(a.title)}</div>${meta ? `<div class="an-yr-m">${esc(meta)}</div>` : ""}${a.note ? `<div class="an-yr-s">${esc(a.note)}</div>` : ""}</div></li>`; };
  const yrList = (items, empty, tag = false) => { if (!items.length) return `<p class="row-sub" style="margin:.2rem 0 0">${empty}</p>`;
    const years = [...new Set(items.map((a) => a.date.slice(0, 4)))], label = years.length > 1 || years[0] !== today.slice(0, 4);
    return years.map((y) => `${label ? `<div class="an-yr-y">${y}</div>` : ""}<ul class="an-yr">${items.filter((a) => a.date.slice(0, 4) === y).map((a) => yrRow(a, tag)).join("")}</ul>`).join(""); };
  const byDate = (x, y) => x.date.localeCompare(y.date) || (x.time || "").localeCompare(y.time || "");
  const yrTemples = acts.filter((a) => a.feature === "temple" && a.end >= yearStart).sort(byDate);
  // Ward activities are the ones ticked "Ward activity" in the form — the chili cook-off, not the church cleaning
  const yrWard = acts.filter((a) => a.wardActivity && a.feature !== "temple" && a.end >= yearStart).sort(byDate);
  const yrOrgs = acts.filter((a) => a.org && a.org !== "Ward" && a.feature !== "temple" && a.end >= yearStart).sort(byDate);
  const yearHtml = `<div class="an-year">
      <div class="card an-yr-card an-yr-temple"><div class="an-yr-h"><h3>${TEMPLE} Temple days</h3>${canStar ? `<button type="button" class="btn btn-sm" id="an-yr-temple">+ Add</button>` : ""}</div>${yrList(yrTemples, "No temple day is on the list yet.")}</div>
      <div class="card an-yr-card"><div class="an-yr-h"><h3>Ward activities</h3>${orgs.includes("Ward") ? `<button type="button" class="btn btn-sm" id="an-yr-ward">+ Add</button>` : ""}</div>${yrList(yrWard, "None yet. Tick “Ward activity” on an activity for the whole ward and it shows here.")}</div>
      <div class="card an-yr-card"><div class="an-yr-h"><h3>Organization activities</h3>${orgs.length ? `<button type="button" class="btn btn-sm" id="an-yr-org">+ Add</button>` : ""}</div>${yrList(yrOrgs, "No organization activity is on the list yet.", true)}</div>
    </div>
    <p class="row-sub" style="margin:.5rem 0 0">These are the same entries as the List; click one to change it. Ones already past are greyed.</p>`;

  panel.innerHTML = `
    <div class="panel-head">
      <div><h2>Announcements &amp; Activities</h2><p class="panel-sub">What the program carries besides the meeting itself. Give something a date and it is an activity: it goes on the calendar too. Once it has passed it is archived and leaves this page.</p></div>
      <div class="panel-actions"><span class="view-toggle an-view"><button type="button" class="chip${view === "list" ? " active" : ""}" data-view="list">List</button><button type="button" class="chip${view === "week" ? " active" : ""}" data-view="week">By Week</button><button type="button" class="chip${view === "year" ? " active" : ""}" data-view="year">Year</button></span>
        ${orgs.length ? `<button type="button" class="btn btn-primary" id="an-add">+ Add</button>` : ""}</div>
    </div>
    ${focusDate && orgs.length ? `<div class="an-came"><span>A new announcement will start on <b>${esc(dayOf(focusDate))}</b>, the Sunday you came from.</span><button type="button" class="btn btn-sm" id="an-came-x">Use the coming Sunday instead</button></div>` : ""}
    ${view === "year" ? yearHtml
      // the List and the By Sunday cards always both show (Jordan, 2026-12-21); the pills choose which is on top
      : `${filterBar}${(view === "week" ? [["By Sunday", weekHtml], ["List", listHtml]] : [["List", listHtml], ["By Sunday", weekHtml]]).map(([t, h], i) => (t === "By Sunday"
        // a hard break: a dark band says this is the same announcements shown another way (Jordan 2026-12-26)
        ? `<section class="an-sec an-bys${i ? " an-sec-2" : ""}"><div class="an-band"><b>Announcements by Week</b><span>The same announcements as the list, one row for each week.</span></div><div class="an-bys-in">${h}</div></section>`
        : `<section class="an-sec${i ? " an-sec-2" : ""}"><h3 class="an-sec-h">${t}</h3>${h}</section>`)).join("")}`}
    ${archived ? `<p style="margin:1rem 0 0"><button type="button" class="btn btn-sm" id="an-archive">Archived (${archived})</button></p>` : ""}`;
  const start = focusDate && focusDate >= first ? focusDate : first;
  panel.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { view = b.dataset.view; localStorage.setItem("sw-ann-view", view); render(); }));
  panel.querySelectorAll("#an-flt-temple").forEach((b) => b.addEventListener("click", () => { fltTemple = !fltTemple; render(); }));
  panel.querySelectorAll("#an-flt").forEach((sel) => sel.addEventListener("change", () => { fltOrg = sel.value; render(); }));
  panel.querySelector("#an-sort")?.addEventListener("change", (e) => { sortBy = e.target.value; render(); });
  panel.querySelector("[data-sorth]")?.addEventListener("click", () => { sortBy = sortBy === "date" ? "prints" : "date"; render(); });
  panel.querySelector("#an-add")?.addEventListener("click", () => youthAnnDialog(start, "", orgs, "Ward"));
  panel.querySelector("#an-yr-temple")?.addEventListener("click", () => youthAnnDialog(first, "", orgs, "Ward", null, false, null, true, { title: "Ward Temple Day" }));
  panel.querySelector("#an-yr-ward")?.addEventListener("click", () => youthAnnDialog(first, "", orgs, "Ward", null, false, null, true, { wardActivity: true }));
  panel.querySelector("#an-yr-org")?.addEventListener("click", () => youthAnnDialog(first, "", orgs.filter((o) => o !== "Ward").length ? orgs.filter((o) => o !== "Ward") : orgs));
  panel.querySelector("#an-came-x")?.addEventListener("click", () => { focusDate = ""; render(); });
  panel.querySelectorAll("[data-ann]").forEach((r) => r.addEventListener("click", () => youthAnnDialog(first, r.dataset.ann, orgs)));
  panel.querySelectorAll("[data-act]").forEach((r) => r.addEventListener("click", () => youthAnnDialog(first, "", orgs, "", null, false, acts.find((a) => a.id === r.dataset.act))));
  panel.querySelectorAll("[data-legacy]").forEach((l) => l.addEventListener("click", () => weekModal(l.dataset.legacy)));
  panel.querySelectorAll("[data-week]").forEach((b) => b.addEventListener("click", () => youthAnnDialog(b.dataset.week, "", orgs, "Ward")));
  panel.querySelectorAll("[data-prev]").forEach((b) => b.addEventListener("click", () => previewBackDialog(b.dataset.prev)));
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
    ...allActivities().filter((a) => a.end < today).map((a) => ({ kind: "act", id: a.id, org: a.org, text: a.title, when: `${a.sessions.length ? sessionSpan(a.sessions) : dayOf(a.date)}${a.until ? " – " + md(a.until) : ""}, ${a.end.slice(0, 4)}${a.place ? " · " + a.place : ""}`, key: a.end, main: false, a })),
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
