// Activities page (2026-12-20): each organization lists its coming activities here — organization, name,
// date, time, place. An activity then prints on the back of the Sunday program for the last few Sundays
// before it (1–4, set on each activity; 2 unless changed), with no one having to retype it.
//   activities/{id}  { org, title, date: "YYYY-MM-DD", time: "HH:MM" | "", place, note, weeks: 1–4, by, updatedMs }
// Shown to anyone given the Activities page; the Sacrament page reads it for the program.
import { db } from "./firebase-init.js?v=1798431909";
import { ctx, can } from "./app.js?v=1798431909";
import { collection, onSnapshot, doc, setDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { openModal, closeModal, toast, esc, fmtTime, todayISO, comingSundayISO, cleanSessions } from "./ui.js?v=1798431909";
import { youthAnnDialog, annOrgsAllowed, watchOrgAnnouncements, orgAnnouncements, setBannerCounter, BANNER_MAX, setActivityDraftHook } from "./program.js?v=1798431909";

const ORGS = ["Ward", "Relief Society", "Elders Quorum", "Young Women", "Young Men", "Primary", "Sunday School", "Stake"];
const DEFAULT_WEEKS = 2; // most activities show about two weeks out (Jordan, 2026-12-20; was 3)
// How an activity shows on the back of the program (2026-12-20): a line in "Coming Up", a big banner that
// advertises a ward activity, or the boxed highlight for the ward temple day.
const FEATURES = [["activity", "A big banner — a ward activity to advertise"], ["temple", "The Ward Temple Day box"]];
let list = [], watching = false, started = false, showPast = false;
let youth = []; // orgAnnouncements — the organizations' own announcements (see program.js)
const canEdit = () => can("activities", "edit") || can("sacrament", "edit");
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const dOf = (iso) => new Date(iso + "T12:00:00");
const addDays = (iso, n) => { const d = dOf(iso); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// How many Sundays before it an activity prints. Unless someone chooses otherwise (Jordan, 2026-12-20): an
// organization's activity about two weeks out; a ward activity and a ward temple day about two months out.
export const LONG_WEEKS = 8;
export const defaultWeeks = (org, feature) => (feature === "temple" || !org || org === "Ward" ? LONG_WEEKS : DEFAULT_WEEKS);
const weeksOf = (a) => (Number(a.weeks) >= 1 && Number(a.weeks) <= 26 ? Number(a.weeks) : defaultWeeks(a.org, a.feature)); // the form's "Start showing" date sets it
const longDay = (iso) => dOf(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

// The form's Preview (2026-12-26): an unsaved activity laid over the saved ones while the program is drawn.
// draft = { id, rec } (rec null = leave that one out) or null. Only the program's own readers use cur().
let draft = null;
const cur = () => { if (!draft) return list;
  const rest = list.filter((a) => a.id !== draft.id);
  return (draft.rec ? [...rest, { ...draft.rec, id: draft.id }] : rest)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || "") || a.title.localeCompare(b.title)); };
setActivityDraftHook((d) => { draft = d; });
export function watchActivities() {
  if (watching) return;
  watching = true;
  onSnapshot(collection(db, "activities"), (qs) => {
    list = qs.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => a.title && /^\d{4}-\d{2}-\d{2}$/.test(a.date || ""))
      .sort((a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || "") || a.title.localeCompare(b.title));
    if (started) render();
    watchers.forEach((fn) => { try { fn(); } catch (e) { console.warn("[activities] watcher", e); } });
  }, () => {});
}
// For the Calendar (2026-12-20): activities and temple days show there too, straight from this list.
const watchers = [];
export const onActivitiesChange = (fn) => { watchers.push(fn); };
export const allActivities = () => cur().map((a) => ({ id: a.id, date: a.date, time: a.time || "", org: a.org || "", title: a.title, place: a.place || "", note: a.note || "", feature: a.feature || "", wardActivity: a.wardActivity === true, weeks: weeksOf(a), printsFrom: firstSunday(a),
  until: !sess(a).length && endOf(a) > a.date ? endOf(a) : "", end: endOf(a), occ: occurrencesOf(a), sessions: sess(a), bannerOn: bannerDays(a), youthBap: youthBapOf(a) })); // end = its last day (the same as date unless it repeats)
// first Sunday whose program carries the activity: it prints on the last N Sundays up to the activity
// (N = weeks; a Saturday activity set to 2 prints on the two Sundays before it)
const firstSunday = (a) => addDays(addDays(a.date, -dOf(a.date).getDay()), -7 * (weeksOf(a) - 1));
// A repeating activity (Jordan, 2026-12-20: "cleaning the church every Saturday in February") is entered once:
// date = its first day, until = its last; it happens every week on that weekday in between.
// Several sessions (stake conference: two meetings Saturday, one Sunday) are one activity too: its days are the sessions' days.
const sess = (a) => cleanSessions(a.sessions);
// a ward temple day can carry a second, earlier date for the youth baptisms (Jordan, 2026-12-21): youthBap { date, time }
const youthBapOf = (a) => (a.feature === "temple" && a.youthBap && /^\d{4}-\d{2}-\d{2}$/.test(a.youthBap.date || "") ? { date: a.youthBap.date, time: /^\d{2}:\d{2}$/.test(a.youthBap.time || "") ? a.youthBap.time : "" } : null);
// the Sundays a banner activity is featured (Jordan, 2026-12-20): none listed = every Sunday it prints
const bannerDays = (a) => (Array.isArray(a.bannerOn) ? a.bannerOn.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : []);
const endOf = (a) => { const s = sess(a); return s.length ? s[s.length - 1].date : a.until && a.until > a.date ? a.until : a.date; };
export const occurrencesOf = (a) => { const s = sess(a); if (s.length) return [...new Set(s.map((x) => x.date))]; const out = []; for (let d = a.date, n = 0; d <= endOf(a) && n < 60; d = addDays(d, 7), n++) out.push(d); return out; };
const nextOn = (a, fromISO) => occurrencesOf(a).find((d) => d >= fromISO) || "";
const repeatNote = (a, next) => (!sess(a).length && endOf(a) > next ? `every ${dOf(a.date).toLocaleDateString("en-US", { weekday: "long" })} through ${dOf(endOf(a)).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "");
// what prints on one Sunday's program: activities from that Sunday on, whose window has opened
export function programActivities(sundayISO) {
  // each activity at its next day on or after that Sunday (a repeating one moves along week by week), once its weeks have begun
  return cur().map((a) => ({ a, next: nextOn(a, sundayISO) })).filter(({ a, next }) => next && firstSunday(a) <= sundayISO)
    .sort((x, y) => x.next.localeCompare(y.next) || (x.a.time || "").localeCompare(y.a.time || ""))
    .map(({ a, next }) => ({ id: a.id, wardActivity: !!a.wardActivity, date: next, time: a.time || "", org: a.org || "", title: a.title, place: a.place || "", note: [repeatNote(a, next), a.note || ""].filter(Boolean).join(" · "),
      feature: !FEATURES.some(([k]) => k === a.feature) ? "" : a.feature === "activity" && bannerDays(a).length && !bannerDays(a).includes(sundayISO) ? "" : a.feature, inWindow: true, // a banner only on its picked Sundays
      sessions: sess(a).filter((x) => x.date >= sundayISO), // the sessions still to come that Sunday
      youthBap: youthBapOf(a) && youthBapOf(a).date >= sundayISO ? youthBapOf(a) : null })) // the youth baptisms, until their day has passed
    // at most three banners a Sunday (Jordan, 2026-12-21): the soonest are the banners, any beyond that print as a normal line
    .map(((n) => (x) => (x.feature === "activity" && ++n > BANNER_MAX ? { ...x, feature: "" } : x))(0));
}
// the banner activities already set for one Sunday (their names), leaving one out — the form uses it to warn when a week is full
export const bannersOn = (sundayISO, exceptId = "") => [
  ...cur().filter((a) => a.id !== exceptId && a.feature === "activity" && firstSunday(a) <= sundayISO && nextOn(a, sundayISO)
    && (!bannerDays(a).length || bannerDays(a).includes(sundayISO))).map((a) => a.title),
  // plain announcements can be banners too (2026-12-21)
  ...orgAnnouncements().filter((a) => a.id !== exceptId && a.banner && a.from <= sundayISO && sundayISO <= a.to && (!a.bannerOn.length || a.bannerOn.includes(sundayISO))).map((a) => a.text)];
setBannerCounter(bannersOn);

// every activity from that day on, whether or not its printing weeks have started (to pick one as a main announcement)
export function comingActivities(fromISO) {
  return cur().filter((a) => endOf(a) >= fromISO).map((a) => ({ date: nextOn(a, fromISO), time: a.time || "", org: a.org || "", title: a.title, place: a.place || "", sessions: sess(a).filter((x) => x.date >= fromISO) }));
}

export function initActivities() {
  if (started) return;
  started = true;
  watchActivities();
  // each organization's leaders add their own announcements here (Jordan, 2026-12-20) — their own organization only
  watchOrgAnnouncements(() => { youth = orgAnnouncements(); render(); });
  render();
}

// Temple Days page (2026-12-20): the ward temple days on their own — the same records as the Activities page,
// the ones that show as the Ward Temple Day box on the back of the program.
function renderTemple() {
  const panel = document.getElementById("panel-templedays");
  if (!panel) return;
  const ed = can("sacrament", "edit"), today = todayISO(); // the temple-day box is the bishopric's to set
  const days = list.filter((a) => a.feature === "temple");
  const coming = days.filter((a) => a.date >= today), past = days.filter((a) => a.date < today).reverse();
  const row = (a, i, next) => `<div class="act-row${ed ? " act-row-ed" : ""}"${ed ? ` data-edit="${esc(a.id)}" title="Click to change"` : ""}>
      <div class="act-when"><b>${esc(longDay(a.date))}</b>${a.time ? `<span>${esc(fmtTime(a.time))}</span>` : ""}</div>
      <div class="act-what"><div><b>${esc(a.title)}</b>${next ? ` <span class="pg-main-tag">Next</span>` : ""}</div>
        ${a.place || a.note ? `<div class="row-sub">${esc([a.place, a.note].filter(Boolean).join(" · "))}</div>` : ""}</div>
      <div class="act-print row-sub">${firstSunday(a) <= comingSundayISO() && a.date >= today ? "on the program now" : a.date >= today ? `on the program from ${esc(longDay(firstSunday(a)))}` : ""}</div>
    </div>`;
  panel.innerHTML = `
    <div class="panel-head">
      <div><h2>Temple Days</h2><p class="panel-sub">Ward temple days. Each is highlighted in a box on the back of the Sunday program for the two months before it (change that on the temple day itself).</p></div>
      <div class="panel-actions">${ed ? `<button type="button" class="btn btn-primary" id="td-add">+ Add a temple day</button>` : ""}</div>
    </div>
    <div class="card">
      ${coming.length ? coming.map((a, i) => row(a, i, i === 0)).join("") : `<p class="row-sub" style="margin:0">${ed ? "No temple day is scheduled. Add the next one with the button above." : "No temple day is scheduled."}</p>`}
    </div>
    ${past.length ? `<h3 class="tdy-h">Past temple days</h3><div class="card act-past">${past.slice(0, 12).map((a, i) => row(a, i, false)).join("")}</div>` : ""}`;
  panel.querySelector("#td-add")?.addEventListener("click", () => editModal(null, true));
  panel.querySelectorAll("[data-edit]").forEach((r) => r.addEventListener("click", () => editModal(list.find((a) => a.id === r.dataset.edit))));
}

function render() {
  renderTemple();
  const panel = document.getElementById("panel-activities");
  if (!panel) return;
  const ed = canEdit();
  const today = todayISO();
  const coming = list.filter((a) => a.date >= today);
  const past = list.filter((a) => a.date < today).reverse();
  const nextSun = comingSundayISO(), youthNow = youth.filter((a) => a.org !== "Ward" && a.to >= nextSun).sort((a, b) => a.from.localeCompare(b.from));
  const myOrgs = annOrgsAllowed(can("sacrament", "edit"), can("activities", "edit"), ctx.profile?.organization).filter((o) => o !== "Ward"); // the ward's own are added on the Announcements page
  const mdShort = (iso) => dOf(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const row = (a) => {
    const fs = firstSunday(a);
    const nextTemple = a.feature === "temple" && a === coming.find((x) => x.feature === "temple"); // the next temple day is on every program until it happens
    const when = a.date < today ? "" : fs <= today || nextTemple ? "on the program now" : `on the program from ${longDay(fs)}`;
    return `<div class="act-row${ed ? " act-row-ed" : ""}"${ed ? ` data-edit="${esc(a.id)}" title="Click to change"` : ""}>
      <div class="act-when"><b>${esc(longDay(a.date))}</b>${a.time ? `<span>${esc(fmtTime(a.time))}</span>` : ""}</div>
      <div class="act-what"><div><span class="act-org">${esc(a.org || "Ward")}</span> <b>${esc(a.title)}</b>${a.feature === "activity" ? ` <span class="act-feat">banner</span>` : a.feature === "temple" ? ` <span class="act-feat">temple day</span>` : ""}</div>
        ${a.place || a.note ? `<div class="row-sub">${esc([a.place, a.note].filter(Boolean).join(" · "))}</div>` : ""}</div>
      <div class="act-print row-sub">${esc(when)}</div>
    </div>`;
  };
  panel.innerHTML = `
    <div class="panel-head">
      <div><h2>Activities</h2><p class="panel-sub">Coming activities for every organization. Each one prints on the back of the Sunday program for the weeks before it.</p></div>
      <div class="panel-actions">${ed ? `<button type="button" class="btn btn-primary" id="act-add">+ Add an activity</button>` : ""}</div>
    </div>
    <div class="card">
      ${coming.length ? coming.map(row).join("") : `<p class="row-sub" style="margin:0">${ed ? "Nothing coming up yet. Add the first activity with the button above." : "Nothing coming up yet."}</p>`}
    </div>
    <h3 class="an-h an-h-row"><span>Organization announcements <span class="row-sub">· a message from the Relief Society, Elders Quorum, Primary or the youth — printed with the Announcements on the back, tagged by organization (the Youth in their own box)</span></span>${myOrgs.length ? `<button type="button" class="btn btn-sm" id="act-youth-add">+ Add ${myOrgs.length === 1 ? `a ${esc(myOrgs[0])} Announcement` : "an Organization's Announcement"}</button>` : ""}</h3>
    ${ed && !myOrgs.length ? `<p class="row-sub" style="margin:-.2rem 0 .5rem">To add one, your row on the Users page needs your organization (Relief Society, Elders Quorum, Primary, Young Men or Young Women). Ask the bishop to set it.</p>` : ""}
    <div class="card">${youthNow.length ? youthNow.map((a) => `<div class="act-row${myOrgs.includes(a.org) ? " act-row-ed" : ""}"${myOrgs.includes(a.org) ? ` data-youth="${esc(a.id)}" title="Click to change"` : ""}>
        <div class="act-when"><b>${esc(mdShort(a.from))}${a.to !== a.from ? " – " + esc(mdShort(a.to)) : ""}</b></div>
        <div class="act-what"><div><span class="act-org">${esc(a.org)}</span> ${esc(a.text)} ${a.from <= nextSun ? `<span class="pg-main-tag an-youth-tag">On now</span>` : `<span class="act-feat">starts ${esc(mdShort(a.from))}</span>`}</div></div>
      </div>`).join("") : `<p class="row-sub" style="margin:0">None right now.</p>`}</div>
    ${past.length ? `<p style="margin:.8rem 0 .4rem"><button type="button" class="btn btn-sm" id="act-past">${showPast ? "Hide" : "Show"} past activities (${past.length})</button></p>
      ${showPast ? `<div class="card act-past">${past.map(row).join("")}</div>` : ""}` : ""}`;
  panel.querySelector("#act-add")?.addEventListener("click", () => editModal(null));
  panel.querySelector("#act-youth-add")?.addEventListener("click", () => youthAnnDialog(nextSun, "", myOrgs));
  panel.querySelectorAll("[data-youth]").forEach((r) => r.addEventListener("click", () => youthAnnDialog(nextSun, r.dataset.youth, myOrgs)));
  panel.querySelector("#act-past")?.addEventListener("click", () => { showPast = !showPast; render(); });
  panel.querySelectorAll("[data-edit]").forEach((r) => r.addEventListener("click", () => editModal(list.find((a) => a.id === r.dataset.edit))));
}

export const addActivity = () => editModal(null); // from the Program page
// temple = a new ward temple day: starts with the name, place and the temple-day box already chosen
function editModal(a, temple = false) {
  if (!a && temple) return editModalFor({ org: "Ward", title: "Ward Temple Day", place: "St. George Temple", feature: "temple", weeks: LONG_WEEKS }, true);
  return editModalFor(a, false);
}
function editModalFor(a, fresh) {
  const id = fresh ? "" : a?.id || "";
  const org = a?.org || "";
  const known = !org || ORGS.includes(org);
  const el = openModal(`
    <h3>${fresh ? "Add a temple day" : a ? (a.feature === "temple" ? "Change a temple day" : "Change an activity") : "Add an activity"}</h3>
    <div class="act-form">
      <label class="field"><span>Organization</span><select id="act-org">${ORGS.map((o) => `<option${org === o ? " selected" : ""}>${o}</option>`).join("")}<option value="__other__"${known ? "" : " selected"}>Other…</option></select></label>
      <label class="field${known ? " hidden" : ""}" id="act-org-other-wrap"><span>Organization name</span><input id="act-org-other" value="${known ? "" : esc(org)}" autocomplete="off"></label>
      <label class="field act-wide"><span>Activity</span><input id="act-title" value="${esc(a?.title || "")}" placeholder="e.g. Christmas dinner" autocomplete="off"></label>
      <label class="field"><span>Date</span><input id="act-date" type="date" value="${esc(a?.date || "")}"></label>
      <label class="field"><span>Time (optional)</span><input id="act-time" type="time" value="${esc(a?.time || "")}"></label>
      <label class="field act-wide"><span>Place (optional)</span><input id="act-place" value="${esc(a?.place || "")}" placeholder="e.g. Cultural hall" autocomplete="off"></label>
      <label class="field act-wide"><span>Anything else to print (optional)</span><input id="act-note" value="${esc(a?.note || "")}" placeholder="e.g. Bring a side dish" autocomplete="off"></label>
      <label class="field act-wide"><span>How it shows on the program</span><select id="act-feature"><option value="">A line under “Coming Up”</option>${FEATURES.map(([k, label]) => `<option value="${k}"${a?.feature === k ? " selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="field act-wide"><span>Print it on the program for</span><select id="act-weeks">${[1, 2, 3, 4, 6, 8].map((n) => `<option value="${n}"${(a ? weeksOf(a) : DEFAULT_WEEKS) === n ? " selected" : ""}>${n === 1 ? "the Sunday before" : `the ${n} Sundays before`}</option>`).join("")}</select></label>
    </div>
    <div class="modal-actions">
      ${id ? `<button class="btn btn-danger" id="act-del" type="button">Remove</button>` : "<span></span>"}
      <div class="right"><button class="btn" id="act-cancel" type="button">Cancel</button><button class="btn btn-primary" id="act-save" type="button">Save</button></div>
    </div>`);
  const orgSel = el.querySelector("#act-org");
  orgSel.addEventListener("change", () => el.querySelector("#act-org-other-wrap").classList.toggle("hidden", orgSel.value !== "__other__"));
  el.querySelector("#act-feature").addEventListener("change", (e) => {
    if (e.target.value !== "temple") return;
    const t = el.querySelector("#act-title"), pl = el.querySelector("#act-place");
    if (!t.value.trim()) t.value = "Ward Temple Day";
    if (!pl.value.trim()) pl.value = "St. George Temple";
    orgSel.value = "Ward"; el.querySelector("#act-org-other-wrap").classList.add("hidden");
  });
  el.querySelector(fresh ? "#act-date" : "#act-title").focus();
  el.querySelector("#act-cancel").addEventListener("click", closeModal);
  el.querySelector("#act-del")?.addEventListener("click", async () => {
    try { await deleteDoc(doc(db, "activities", id)); closeModal(); toast("Removed"); } catch (err) { toast("Couldn't remove: " + (err.code || err.message)); }
  });
  el.querySelector("#act-save").addEventListener("click", async () => {
    const v = (id) => el.querySelector(id).value.replace(/\s+/g, " ").trim();
    const rec = {
      org: orgSel.value === "__other__" ? v("#act-org-other") : orgSel.value,
      title: v("#act-title"), date: el.querySelector("#act-date").value, time: el.querySelector("#act-time").value || "",
      place: v("#act-place"), note: v("#act-note"), weeks: Number(el.querySelector("#act-weeks").value) || DEFAULT_WEEKS, feature: el.querySelector("#act-feature").value || "",
      by: ctx.name || "", updatedMs: Date.now(),
    };
    if (!rec.title) return toast("Type the name of the activity");
    if (!rec.date) return toast("Pick the date");
    if (!rec.org) return toast("Type the organization");
    try { await setDoc(doc(db, "activities", id || newId()), rec); closeModal(); toast("Saved"); }
    catch (err) { toast("Couldn't save: " + (err.code || err.message)); }
  });
}
