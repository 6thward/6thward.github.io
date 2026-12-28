// Program page (2026-12-20): "Program" in the left menu opens a preview of the next Sunday's printed program —
// front and back as they will print, built from the plan, the announcements, the activities and the birthdays.
// "Next" = the coming Sunday that has a sacrament meeting; on a Sunday it becomes the following one at 2:00 pm.
// Rides on the Sacrament Mtg page's access.
import { goTab, can, ctx } from "./app.js?v=1798433504";
import { esc, comingSundayISO, closeModal } from "./ui.js?v=1798433504";
import { programCtx, sundayAnnouncements, onMeetingsChange } from "./sacrament.js?v=1798433504";
import { buildProgramHtml, openProgramDialog, programSettings, DEFAULT_OPTS, youthAnnDialog, annOrgsAllowed, qrLink } from "./program.js?v=1798433504";
import { onActivitiesChange } from "./activities.js?v=1798433504";

let started = false, offset = 0; // offset: Sundays forward or back from the next program
const dOf = (iso) => new Date(iso + "T12:00:00");
const addDays = (iso, n) => { const d = dOf(iso); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// the next Sunday that has a program (conference Sundays have none)
function nextProgramDate() {
  let d = comingSundayISO();
  for (let i = 0; i < 8 && sundayAnnouncements(d).noMeeting; i++) d = addDays(d, 7);
  return d;
}
const shown = () => { const p = document.getElementById("panel-program"); return p && !p.classList.contains("hidden"); };

export function initProgramPage() {
  if (started) return;
  started = true;
  onMeetingsChange(() => { if (shown()) render(); });
  onActivitiesChange(() => { if (shown()) render(); });
  // the page is drawn when it is opened (so it is never stale), and again when a window over it closes
  document.getElementById("main-tabs").addEventListener("click", (e) => { if (e.target.closest('[data-tab="program"]')) { offset = 0; setTimeout(render, 0); } });
  new MutationObserver(() => { if (shown() && document.getElementById("modal-backdrop").classList.contains("hidden")) render(); })
    .observe(document.getElementById("modal-backdrop"), { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("resize", () => { if (shown()) sizeFrame(); });
  render();
}

function render() {
  const panel = document.getElementById("panel-program");
  if (!panel) return;
  const next = nextProgramDate(), date = addDays(next, offset * 7);
  const info = sundayAnnouncements(date), ctx = programCtx(date);
  const long = dOf(date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const opts = { ...DEFAULT_OPTS, ...programSettings.opts };
  const hasBack = opts.backAnn || opts.backAct || opts.birthdays || opts.backCouncil || opts.backYouth;
  const edSac = can("sacrament", "edit"), edAct = edSac || can("activities", "edit");
  // the Sacrament Mtg page, at this Sunday's card
  const openPlan = () => { goTab("sacrament"); setTimeout(() => document.querySelector(`#sunday-list [data-date="${date}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 80); };
  panel.innerHTML = `
    <div class="panel-head">
      <div><h2>Program <span class="row-sub pp-when">· ${esc(long)}${offset === 0 ? ` <span class="pg-main-tag">Next</span>` : ""}</span></h2>
        <p class="panel-sub">${esc(info.label || "")} — how it will print${hasBack ? ", front and back" : ""}. Updates as the plan changes.</p></div>
      <div class="panel-actions">
        <button type="button" class="btn" id="pp-prev" title="The Sunday before">‹</button>
        ${offset !== 0 ? `<button type="button" class="btn" id="pp-next0">Next program</button>` : ""}
        <button type="button" class="btn" id="pp-next" title="The Sunday after">›</button>
        ${ctx.m && !info.noMeeting ? `<button type="button" class="btn btn-primary" id="pp-print">🖨 Print or change…</button>` : ""}
      </div>
    </div>
    ${!info.noMeeting && (edSac || edAct) ? `<div class="pp-tools">
        <span class="row-sub">To change what's on it:</span>
        ${edSac ? `<button type="button" class="btn btn-sm" id="pp-plan2" title="Speakers, hymns, prayers and the rest of this Sunday's plan">✎ Open the Sacrament Mtg page</button>
        <button type="button" class="btn btn-sm" id="pp-add-ann">+ Add announcement</button>
` : ""}
        ${!edSac && annOrgsAllowed(edSac, edAct, ctx.profile?.organization).length ? `<button type="button" class="btn btn-sm" id="pp-add-youth">+ Add an organization's announcement</button>` : ""}
        ${annOrgsAllowed(edSac, edAct, ctx.profile?.organization).length ? `<button type="button" class="btn btn-sm" id="pp-add-act">+ Add an activity</button>` : ""}
      </div>` : ""}
    ${info.noMeeting ? `<div class="card"><p class="row-sub" style="margin:0">${esc(info.label)} — no sacrament meeting this Sunday, so there is no program.</p></div>`
      : !ctx.m ? `<div class="card"><p style="margin:0 0 .6rem">This Sunday isn't planned yet, so there is nothing to preview.</p><button type="button" class="btn" id="pp-plan">Open the Sacrament Mtg page</button></div>`
      : `<div class="pp-note hidden" id="pp-note"></div><div class="pp-wrap"><iframe id="pp-frame" class="pp-frame" title="Program preview"></iframe></div>`}`;
  panel.querySelector("#pp-prev").addEventListener("click", () => { offset--; render(); });
  panel.querySelector("#pp-next").addEventListener("click", () => { offset++; render(); });
  panel.querySelector("#pp-next0")?.addEventListener("click", () => { offset = 0; render(); });
  panel.querySelector("#pp-plan")?.addEventListener("click", openPlan);
  panel.querySelector("#pp-plan2")?.addEventListener("click", openPlan);
  panel.querySelector("#pp-add-ann")?.addEventListener("click", () => youthAnnDialog(date, "", annOrgsAllowed(edSac, edAct, ctx.profile?.organization), "Ward"));
  panel.querySelector("#pp-add-youth")?.addEventListener("click", () => youthAnnDialog(date, "", annOrgsAllowed(edSac, edAct, ctx.profile?.organization)));
  panel.querySelector("#pp-add-act")?.addEventListener("click", () => youthAnnDialog(date, "", annOrgsAllowed(edSac, edAct, ctx.profile?.organization), "Ward", null, false, null, true));
  panel.querySelector("#pp-print")?.addEventListener("click", () => openProgramDialog(programCtx(date)));
  const frame = panel.querySelector("#pp-frame");
  if (!frame) return;
  // one copy of the front and one of the back, side by side (the printed sheet carries two of each)
  const preview = `<style>
    .bar { display: none !important; }
    html, body { background: transparent !important; }
    body { display: flex; flex-wrap: wrap; gap: .35in; justify-content: center; align-items: flex-start; padding: .12in; }
    .sheet { width: 4.25in !important; grid-template-columns: 4.25in !important; margin: 0 !important; box-shadow: 0 2px 14px rgba(0,0,0,.16) !important; }
    .sheet .prog + .prog { display: none; } .sheet .prog { border-right: none !important; }
  </style>`;
  frame.addEventListener("load", sizeFrame);
  // the hymn-words code shows in the preview too (a stand-in code until this Sunday's program has been shared)
  const qrUrl = opts.hymnQr !== false ? qrLink(ctx.m?.shareToken || "preview") : "";
  frame.srcdoc = buildProgramHtml(ctx, { ...opts, qrUrl }).replace("</head>", preview + "</head>");
}

// the two pages are 11in tall; shrink them to the room there is and size the frame to match
function sizeFrame() {
  const frame = document.getElementById("pp-frame");
  const doc = frame?.contentDocument;
  if (!doc?.body) return;
  const sheets = doc.querySelectorAll(".sheet").length || 1;
  const need = sheets * 4.25 * 96 + (sheets - 1) * 0.35 * 96 + 0.24 * 96; // both pages side by side
  const zoom = Math.min(1, frame.clientWidth / need);
  const stacked = frame.clientWidth < 2 * 4.25 * 96 * 0.62 && sheets > 1; // a phone: one above the other, full width
  const z = stacked ? Math.min(1, frame.clientWidth / (4.25 * 96 + 0.24 * 96)) : zoom;
  doc.body.style.zoom = String(z);
  // a full week: the ward council was shortened to fit (people kept in the priority order) — say so here
  setTimeout(() => {
    const note = document.getElementById("pp-note"), cut = frame.contentDocument?.querySelector(".back .bk")?.dataset.councilShown;
    if (!note) return;
    note.classList.toggle("hidden", !cut);
    if (cut) note.textContent = `This week's back page is full, so Ward Council is shortened to fit: ${cut} people print, in priority order (executive secretary, Elders Quorum, Relief Society, Young Women, Primary, bishopric).`;
  }, 200);
  frame.style.height = Math.ceil(((stacked ? sheets : 1) * 11 * 96 + (stacked ? (sheets - 1) * 0.35 * 96 : 0) + 0.3 * 96) * z) + "px";
}
