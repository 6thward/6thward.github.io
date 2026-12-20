// Printed sacrament-meeting program (2026-09-19).
//
// Two identical programs on one 8.5×11 sheet, side by side — cut down the
// middle for two 4.25×11 hand-outs. Logo + ward/stake names live in
// settings/program (edited from the Sacrament tab's ⚙ Settings); the
// meeting content comes straight from that Sunday's plan.
//
//   settings/program  { wardName, stakeName, logo (data URL | "" = built-in), opts: {...} }
import { db } from "./firebase-init.js?v=1797779724";
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { openModal, closeModal, toast, esc } from "./ui.js?v=1797779724";

export const DEFAULT_LOGO = "assets/program-logo.jpg"; // Christus arch, built in
// Fixed by Jordan (2026-09-19): Presiding + Conducting always shown, speaker
// topics and ward-business names never, announcements always at the bottom.
// The only choice left is the optional line at the very bottom.
const DEFAULT_OPTS = { footer: "", birthdays: true }; // birthdays: print the week's birthdays on the back (2026-12-13)

export let programSettings = { wardName: "6th Ward", stakeName: "St. George East Stake", logo: "", opts: { ...DEFAULT_OPTS } };

export async function loadProgramSettings() {
  try {
    const snap = await getDoc(doc(db, "settings", "program"));
    if (snap.exists()) {
      const d = snap.data();
      programSettings = {
        wardName: typeof d.wardName === "string" ? d.wardName : programSettings.wardName,
        stakeName: typeof d.stakeName === "string" ? d.stakeName : programSettings.stakeName,
        logo: typeof d.logo === "string" ? d.logo : "",
        opts: { ...DEFAULT_OPTS, ...(d.opts || {}) },
      };
    }
  } catch { /* keep defaults */ }
  return programSettings;
}

async function persist(patch) {
  programSettings = { ...programSettings, ...patch };
  await setDoc(doc(db, "settings", "program"), programSettings, { merge: true });
}

// ---- ⚙ Settings section (markup + save) ----
export function programSettingsSection() {
  const s = programSettings;
  return `
    <div class="mtg-sec-title" style="margin-top:1.1rem">Printed program</div>
    <p class="row-sub" style="margin:0 0 .5rem">Logo and names at the top of every printed program. “Program” on a Sunday's card builds it.</p>
    <div class="speaker-row"><input id="pg-ward" placeholder="Ward name" value="${esc(s.wardName)}"><input id="pg-stake" placeholder="Stake name" value="${esc(s.stakeName)}" style="flex:1.4"></div>
    <div class="pg-logo-row">
      <img id="pg-logo-img" class="pg-logo-thumb" src="${esc(s.logo || DEFAULT_LOGO)}" alt="Program logo">
      <div style="display:flex;flex-direction:column;gap:.35rem">
        <span class="row-sub" id="pg-logo-note">${s.logo ? "Custom logo" : "Built-in logo (Christus)"}</span>
        <div style="display:flex;gap:.4rem;flex-wrap:wrap">
          <label class="btn btn-sm" style="cursor:pointer">Upload logo…<input type="file" id="pg-logo-file" accept="image/*" hidden></label>
          ${s.logo ? `<button class="btn btn-sm" id="pg-logo-reset" type="button">Use built-in</button>` : ""}
        </div>
      </div>
    </div>`;
}

// Wire the file picker: the image is shrunk in the browser and kept in the
// settings doc as a data URL (no Storage bucket needed on this plan).
export function wireProgramSettings(el) {
  const file = el.querySelector("#pg-logo-file");
  const img = el.querySelector("#pg-logo-img");
  const note = el.querySelector("#pg-logo-note");
  let pending = null; // data URL chosen but not yet saved; "" = reset to built-in
  file?.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      pending = await shrinkImage(f, 900);
      img.src = pending; note.textContent = "New logo (saves with Settings)";
    } catch (e) { toast("Couldn't read that image"); }
  });
  el.querySelector("#pg-logo-reset")?.addEventListener("click", () => {
    pending = ""; img.src = DEFAULT_LOGO; note.textContent = "Built-in logo (saves with Settings)";
  });
  return async () => {
    const patch = {
      wardName: el.querySelector("#pg-ward").value.trim(),
      stakeName: el.querySelector("#pg-stake").value.trim(),
    };
    if (pending !== null) patch.logo = pending;
    await persist(patch);
  };
}

function shrinkImage(file, maxSide) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const sc = Math.min(1, maxSide / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.round(im.width * sc); c.height = Math.round(im.height * sc);
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); // flatten transparency for print
      g.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const out = c.toDataURL("image/jpeg", 0.88);
      if (out.length > 700000) return reject(new Error("too big"));
      resolve(out);
    };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
    im.src = url;
  });
}

// ---- Generate dialog ----
// ctx: { m (meeting doc), date, labels: {kind: label}, fmtDate(date) → "September 20, 2026", typeLabel }
export function openProgramDialog(ctx) {
  const o = { ...DEFAULT_OPTS, ...programSettings.opts };
  const bdayN = bdayCount(ctx.birthdays);
  const bdayRange = bdayN ? ctx.birthdays.map((w) => rangeLabel(w.from, w.to)).join(" and ") : "";
  // A picture for this one Sunday (2026-12-20) — a nativity on Christmas Sunday, say — kept on that Sunday's plan
  // (meetings/{date}.logo). Every other Sunday keeps the logo from ⚙ Settings.
  let pic = ctx.m?.logo || "";
  const el = openModal(`
    <h3 style="margin-bottom:.2rem">Program · ${esc(ctx.fmtDate(ctx.date))}</h3>
    <p class="row-sub" style="margin:0 0 .8rem">Two programs per letter sheet, side by side — cut down the middle. The names and the usual logo come from ⚙ Settings.</p>
    <div class="pg-opts">
      <div class="pg-logo-row pg-pic">
        <img id="pg-pic-img" class="pg-logo-thumb" src="${esc(pic || programSettings.logo || DEFAULT_LOGO)}" alt="">
        <div style="display:flex;flex-direction:column;gap:.3rem">
          <span><b>Picture at the top</b> <span class="row-sub" id="pg-pic-note">${pic ? "· a picture for this Sunday only" : "· the usual logo"}</span></span>
          <div style="display:flex;gap:.4rem;flex-wrap:wrap">
            <label class="btn btn-sm" style="cursor:pointer">Use another picture this Sunday…<input type="file" id="pg-pic-file" accept="image/*" hidden></label>
            <button class="btn btn-sm${pic ? "" : " hidden"}" id="pg-pic-reset" type="button">Back to the usual logo</button>
          </div>
        </div>
      </div>
      <label class="field"><span>Line at the bottom (optional)</span><input id="pg-o-footer" value="${esc(o.footer || "")}" placeholder="e.g. Please silence phones · Nursery is in room 12"></label>
      <label class="pg-bday"><input type="checkbox" id="pg-o-bday" ${o.birthdays !== false && bdayN ? "checked" : ""} ${bdayN ? "" : "disabled"}>
        <span>Birthdays on the back <span class="row-sub">${bdayN ? `· ${bdayN} name${bdayN === 1 ? "" : "s"}, ${esc(bdayRange)} — print double-sided` : "· none for this week (the list is on the Birthdays tab)"}</span></span></label>
    </div>
    <div class="modal-actions">
      <span class="row-sub">Choices are remembered for next time.</span>
      <div class="right">
        <button class="btn" id="pg-cancel">Close</button>
        <button class="btn btn-primary" id="pg-go">🖨 Preview & print</button>
      </div>
    </div>`);
  const setPic = async (next) => {
    try {
      await setDoc(doc(db, "meetings", ctx.date), { logo: next }, { merge: true });
      pic = next;
      el.querySelector("#pg-pic-img").src = pic || programSettings.logo || DEFAULT_LOGO;
      el.querySelector("#pg-pic-note").textContent = pic ? "· a picture for this Sunday only" : "· the usual logo";
      el.querySelector("#pg-pic-reset").classList.toggle("hidden", !pic);
      if (ctx.m?.shareToken) publishProgram(ctx.m.shareToken, { ...ctx.m, logo: pic }, ctx).catch(() => {}); // the shared copy follows
      toast(pic ? "Picture set for this Sunday" : "Back to the usual logo");
    } catch (err) { toast("Couldn't save the picture: " + (err.code || err.message)); }
  };
  el.querySelector("#pg-pic-file").addEventListener("change", async (e) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    let data;
    try { data = await shrinkImage(f, 900); } catch { return toast("Couldn't read that image"); }
    await setPic(data);
  });
  el.querySelector("#pg-pic-reset").addEventListener("click", () => setPic(""));
  el.querySelector("#pg-cancel").addEventListener("click", closeModal);
  el.querySelector("#pg-go").addEventListener("click", async () => {
    const box = el.querySelector("#pg-o-bday");
    const opts = { footer: el.querySelector("#pg-o-footer").value.trim(), birthdays: box.disabled ? o.birthdays !== false : box.checked }; // a week with none doesn't change the remembered choice
    try { await persist({ opts }); } catch { /* still print */ }
    openProgramWindow(buildProgramHtml({ ...ctx, m: { ...ctx.m, logo: pic } }, opts));
  });
}

export function openProgramWindow(html) {
  const w = window.open("", "_blank");
  if (!w) { toast("Pop-up blocked — allow pop-ups for this site to print the program"); return null; }
  w.document.open(); w.document.write(html); w.document.close();
  return w;
}

// ---- Public, no-sign-in copy (2026-09-20) ----
// A Sunday's program is published to public/{token} — only what the printed
// program shows (no ward business, topics, notes, or confirmation marks).
// The token is random and lives on the meeting doc; anyone holding the link
// can read that one document and nothing else.
// Music Meeting, Christmas Program, Easter Program: a speaker slot can be a talk, a congregation hymn or a musical
// number (songKind on the item). Nothing chosen = a hymn in a Music Meeting, a talk in the other two.
const SONG_TYPES = new Set(["music", "christmas", "easter"]);
const slotKind = (it, type) => (["talk", "cong", "musical"].includes(it?.songKind) ? it.songKind : (type === "music" ? "cong" : "talk"));
const PUBLIC_KINDS = new Set(["announcements", "openingHymn", "invocation", "sacramentHymn", "sacrament", "blessing", "testimonies",
  "primarySpeaker", "youthSpeaker", "speaker", "musical", "choir", "intermediateHymn", "babyBlessing", "closingHymn", "benediction", "custom"]);
export function publicSnapshot(m, ctx) {
  const items = (m.items || []).filter((it) => PUBLIC_KINDS.has(it.kind)).map((it) => {
    const k = it.kind;
    const out = { kind: k };
    if (["openingHymn", "sacramentHymn", "intermediateHymn", "closingHymn"].includes(k)) { out.num = it.num || ""; out.title = it.title || ""; }
    else if (["primarySpeaker", "youthSpeaker", "speaker"].includes(k)) {
      out.name = it.name || ""; out.none = !!it.none;
      if (SONG_TYPES.has(m.type)) { // a program meeting: the slot's hymn or musical number, and Speaker / Testimony
        const kind = slotKind(it, m.type); out.songKind = kind;
        out.songNum = kind === "cong" ? (it.songNum || "") : ""; out.songTitle = kind === "talk" ? "" : (it.songTitle || ""); out.songBy = kind === "musical" ? (it.songBy || "") : "";
        if (it.role === "testimony") out.role = "testimony";
      }
    }
    else if (k === "invocation" || k === "benediction") { out.name = it.name || ""; }
    else if (k === "musical") { out.who = it.who || ""; out.hymn = it.hymn || ""; out.accompanist = it.accompanist || ""; }
    else if (k === "choir") { out.hymn = it.hymn || ""; out.accompanist = it.accompanist || ""; out.youth = !!it.youth; }
    else if (k === "babyBlessing") { out.name = it.name || ""; out.by = it.by || ""; }
    else if (k === "announcements") { out.text = it.text || ""; }
    else if (k === "custom") { out.label = it.label || ""; out.text = it.text || ""; }
    return out;
  });
  return {
    date: m.date || ctx.date, type: m.type || "sacrament", theme: m.theme || "",
    presiding: m.presiding || ctx.presidingDefault || "", conducting: m.conducting || "", chorister: m.chorister || "", organist: m.organist || "",
    prelude: { who: m.prelude?.who || "", song: m.prelude?.song || "" },
    items,
    settings: { wardName: programSettings.wardName, stakeName: programSettings.stakeName, logo: m.logo || programSettings.logo || "", opts: { footer: programSettings.opts?.footer || "" } }, // m.logo = a picture for this Sunday only
    labels: ctx.labels || {},
    publishedAt: new Date().toISOString(),
  };
}
export const publicLink = (token) => `${location.origin}${location.pathname.replace(/[^/]*$/, "")}program.html?p=${token}`;
export function newShareToken() {
  const a = new Uint8Array(12); crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, 20);
}
export async function publishProgram(token, m, ctx) {
  await setDoc(doc(db, "public", token), publicSnapshot(m, ctx));
}

// ---- HTML builder (pure: no DOM, no Firestore) ----
const HYMN_KINDS = ["openingHymn", "sacramentHymn", "intermediateHymn", "closingHymn"];
const SPEAKER_KINDS = ["primarySpeaker", "youthSpeaker", "speaker"];
const PRAYER_KINDS = ["invocation", "benediction"];

// ---- the back: this week's birthdays (2026-12-13) ----
// ctx.birthdays = [{ from, to, extra, why, days: [{ date, names: [] }] }] — the program's own week (Sunday through
// Saturday), then any week whose Sunday has no sacrament meeting (General Conference, stake conference), so those
// names are printed the week before. Only the printed program carries them; the shared online copy does not.
const bdayCount = (weeks) => (weeks || []).reduce((n, w) => n + (w.days || []).reduce((k, d) => k + d.names.length, 0), 0);
const dOf = (iso) => new Date(iso + "T12:00:00");
function rangeLabel(from, to) {
  const a = dOf(from), b = dOf(to);
  const mo = (d) => d.toLocaleDateString("en-US", { month: "long" });
  return a.getMonth() === b.getMonth() ? `${mo(a)} ${a.getDate()} – ${b.getDate()}` : `${mo(a)} ${a.getDate()} – ${mo(b)} ${b.getDate()}`;
}
function birthdayBack(weeks) {
  const dayRow = (dy) => `<div class="bk-row"><span class="bk-d">${esc(dOf(dy.date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }))}</span><span class="bk-n">${dy.names.map((n) => `<span>${esc(n)}</span>`).join("")}</span></div>`;
  const parts = weeks.filter((w) => w.days.length).map((w, i) => `
      ${i > 0 || w.extra ? `<div class="bk-sec">${esc(rangeLabel(w.from, w.to))}</div>${w.extra ? `<div class="bk-why">${esc(w.why || "No sacrament meeting")} — ${esc(dOf(w.from).toLocaleDateString("en-US", { month: "long", day: "numeric" }))}</div>` : ""}` : ""}
      <div class="bk-rows">${w.days.map(dayRow).join("")}</div>`).join("");
  const first = weeks.find((w) => w.days.length) || weeks[0];
  return `<div class="prog back"><div class="bk">
      <div class="title">Happy Birthday</div>
      <div class="date">${esc(first.extra ? "This week and next" : rangeLabel(weeks[0].from, weeks[0].to))}</div>
      <div class="rule"></div>${parts}
    </div></div>`;
}

export function buildProgramHtml(ctx, opts = {}) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const s = ctx.settings || programSettings; // the public page passes the snapshot's settings
  const m = ctx.m || {};
  const L = (k) => ctx.labels?.[k] || k;
  const logoSrc = m.logo || s.logo || new URL(DEFAULT_LOGO, ctx.baseHref || document.baseURI).href; // this Sunday's own picture, else the usual logo
  const hymn = (it) => [it.num ? "#" + it.num : "", it.title].filter(Boolean).join("  ");

  // Blocks, in program order, with air between them (2026-09-19 layout):
  //   officers · opening hymn · opening prayer · [baby blessings + sacrament
  //   hymn + Administration of the Sacrament] · youth speakers · speakers (with
  //   the music number where it falls) · closing hymn · closing prayer.
  // Hymns are centred with the title quoted beneath; name lines use dot leaders.
  const blocks = []; // [{cat, html[]}] — consecutive items of one category share a block
  const push = (cat, html) => {
    const last = blocks[blocks.length - 1];
    if (last && last.cat === cat) last.html.push(html); else blocks.push({ cat, html: [html] });
  };
  const leader = (label, val) => `<div class="r"><span class="l">${esc(label)}</span><span class="dots"></span><span class="v">${val}</span></div>`;
  const centred = (label, line2, line3) => `<div class="c"><div class="c1">${esc(label)}</div>${line2 ? `<div class="c2">${line2}</div>` : ""}${line3 ? `<div class="c3">${line3}</div>` : ""}</div>`;
  const hymnLines = (label, it) => centred(label + (it.num ? ` #${esc(it.num)}` : ""), it.title ? `“${esc(it.title)}”` : (it.num ? "" : "—"));
  const babies = (m.items || []).filter((it) => it.kind === "babyBlessing" && (it.name || it.by));
  const babyLines = () => babies.map((b) => centred(babies.length > 1 ? "Baby Blessing" : "Baby Blessing", `<b>${esc(b.name || "—")}</b>`, b.by ? `by ${esc(b.by)}` : "")).join("");
  let announcements = "";

  (m.items || []).forEach((it) => {
    const k = it.kind;
    if (k === "announcements") {
      const lines = (it.text || "").split("\n").map((x) => x.trim()).filter(Boolean);
      if (lines.length) announcements = lines.map((l) => `<div>• ${esc(l)}</div>`).join("");
      return;
    }
    if (k === "sacramentHymn") { if (babies.length) push("baby", babyLines()); push("sac", hymnLines(L(k), it)); return; } // blessings = their own block, just before the sacrament
    if (k === "sacrament" || k === "blessing") { push("sac", `<div class="band">Administration of the Sacrament</div>`); return; }
    if (k === "testimonies") { push("testimonies", `<div class="band">${esc(L("testimonies"))}</div>`); return; }
    if (k === "intermediateHymn" && !it.num && !it.title) return; // no rest hymn chosen → nothing to print (2026-09-20)
    if (HYMN_KINDS.includes(k)) { push(k, hymnLines(L(k), it)); return; }
    if (SPEAKER_KINDS.includes(k)) {
      // Program meetings (2026-12-12): a slot is a talk, a congregation hymn (prints with its number) or a musical
      // number (its name, and who performs it underneath). The hymn prints under its speaker; a slot can be a hymn
      // with no speaker. A slot can print as "Testimony" in place of "Speaker".
      if (SONG_TYPES.has(m.type)) {
        const kind = slotKind(it, m.type);
        const num = kind === "cong" ? String(it.songNum || "").trim() : "", title = kind === "talk" ? "" : String(it.songTitle || "").trim(), by = kind === "musical" ? String(it.songBy || "").trim() : "";
        if (it.none || (!it.name && !num && !title && !by)) return;
        if (it.name) push("speakers", leader(it.role === "testimony" ? "Testimony" : L(k), esc(it.name)));
        if (num || title || by) push("speakers", kind === "musical"
          ? `<div class="song"><span class="song-l">Musical Number</span><span class="song-t">${title ? `“${esc(title)}”` : ""}${by ? `<span class="song-by">${esc(by)}</span>` : ""}</span></div>`
          : `<div class="song"><span class="song-l">Congregation Hymn${num ? " #" + esc(num) : ""}</span>${title ? `<span class="song-t">“${esc(title)}”</span>` : ""}</div>`);
        return;
      }
      if (it.none || !it.name) return;
      push("speakers", leader(L(k), esc(it.name))); // youth + adult speakers share one block; topics never printed
      return;
    }
    if (PRAYER_KINDS.includes(k)) { push(k, leader(L(k), esc(it.name || "TBA"))); return; }
    // musical numbers (2026-12-20): the label sits between two hairlines so each number is easy to spot, and
    // numbers that follow one another are spaced apart instead of running together
    if (k === "musical") { push("music", centred(L(k), esc(it.who || "—"), [it.hymn ? `“${esc(it.hymn)}”` : "", it.accompanist ? "Accompanist: " + esc(it.accompanist) : ""].filter(Boolean).join(" · ")).replace('class="c"', 'class="c mus"')); return; }
    if (k === "choir") { push("music", centred(it.youth ? "Youth Choir" : L(k), it.hymn ? `“${esc(it.hymn)}”` : "—", it.accompanist ? "Accompanist: " + esc(it.accompanist) : "").replace('class="c"', 'class="c mus"')); return; }
    if (k === "babyBlessing") return; // printed with the sacrament block (above)
    if (k === "wardBusiness") return; // never printed
    if (k === "custom") { push("custom", leader(it.label || "Item", esc(it.text || ""))); return; }
  });
  // a plan with no sacrament item still gets the band after the sacrament hymn
  if (!blocks.some((b) => b.cat === "sac" && b.html.some((h) => h.includes("class=\"band\""))) && blocks.some((b) => b.cat === "sac")) {
    blocks.find((b) => b.cat === "sac").html.push(`<div class="band">Administration of the Sacrament</div>`);
  }
  // prelude music, when there is some, opens the program (2026-10-04)
  const pre = m.prelude || {};
  if (pre.who || pre.song) {
    blocks.unshift({ cat: "prelude", html: [pre.who
      ? centred("Prelude Music", esc(pre.who), pre.song ? `“${esc(pre.song)}”` : "")
      : centred("Prelude Music", `“${esc(pre.song)}”`)] });
  }
  const rows = blocks.map((b) => `<div class="grp grp-${b.cat}">${b.html.join("")}</div>`);

  const presiding = m.presiding || ctx.presidingDefault || "—";
  const conducting = m.conducting || "—";
  const same = presiding !== "—" && presiding.trim().toLowerCase() === conducting.trim().toLowerCase();
  const officers = (same
      ? leader("Presiding & Conducting", esc(presiding)) // same person: one line, like the other officers (2026-12-20; was a centred pair of lines)
      : leader("Presiding", esc(presiding)) + leader("Conducting", esc(conducting)))                                            // always shown; blank presiding = the bishop
    + [m.chorister ? ["Music Conductor", m.chorister] : null, m.organist ? ["Organist", m.organist] : null]
        .filter(Boolean).map(([l, v]) => leader(l, esc(v))).join("");

  const program = `
    <div class="prog"><div class="inner">
      <div class="top">
        <img class="logo" src="${esc(logoSrc)}" alt="">
        <div class="ward">${esc(s.wardName || "")}</div>
        <div class="stake">${esc(s.stakeName || "")}</div>
      </div>
      <div class="title">Sacrament Meeting</div>
      <div class="date">${esc(ctx.fmtDate(ctx.date))}</div>
      ${"" /* the Sunday's theme is not printed (Jordan, 2026-12-20); it stays on the card in the app */}
      <div class="rule"></div><div class="officers${same ? " officers-same" : ""}">${officers}</div><div class="rule"></div>
      <div class="rows">${rows.join("")}</div>
      ${announcements ? `<div class="ann"><div class="ann-h">Announcements</div>${announcements}</div>` : ""}
      ${o.footer ? `<div class="foot">${esc(o.footer)}</div>` : ""}
    </div></div>`;

  const bdayWeeks = o.birthdays === false ? [] : (ctx.birthdays || []);
  const back = bdayCount(bdayWeeks) ? birthdayBack(bdayWeeks) : "";

  return `<!doctype html><html><head><meta charset="utf-8"><title>Program · ${esc(ctx.fmtDate(ctx.date))}</title>
<style>
  @page { size: 8.5in 11in; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e9ecef; }
  body { font-family: Georgia, "Times New Roman", serif; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .bar { position: sticky; top: 0; display: flex; gap: .6rem; align-items: center; padding: .55rem .9rem; background: #1f2733; color: #fff; font: 600 14px/1.2 -apple-system, "Segoe UI", sans-serif; }
  .bar button { font: inherit; padding: .4rem .9rem; border: 0; border-radius: 6px; background: #fff; color: #1f2733; cursor: pointer; }
  .bar span { opacity: .8; font-weight: 400; }
  .sheet { width: 8.5in; height: 11in; margin: .5in auto; background: #fff; display: grid; grid-template-columns: 4.25in 4.25in; box-shadow: 0 6px 24px rgba(0,0,0,.18); overflow: hidden; }
  .prog { height: 11in; padding: .42in .4in .4in; text-align: center; overflow: hidden; }
  .inner { height: 100%; display: flex; flex-direction: column; }
  .prog:first-child { border-right: 1px dashed #b8bec7; }
  .top { display: flex; flex-direction: column; align-items: center; }
  .inner { --gap: .16in; --logo: 2.6in; --head: 1; }   /* fit() trims these before shrinking the text */
  .logo { max-height: var(--logo); max-width: 2.4in; object-fit: contain; margin-bottom: calc(.14in * var(--head)); }
  .ward { font-size: calc(15pt * var(--head)); font-weight: 700; letter-spacing: .04em; }
  .stake { font-size: 10.5pt; letter-spacing: .06em; text-transform: uppercase; color: #333; margin-top: .03in; }
  .title { font-size: calc(17pt * var(--head)); font-variant: small-caps; letter-spacing: .06em; margin-top: calc(.2in * var(--head)); }
  .date { font-size: 10.5pt; color: #333; margin-top: .04in; }
  .grp { margin-top: var(--gap); }            /* air between blocks */
  /* officers block: narrower than the rest, subtle rules exactly as wide as the names */
  .rule { height: 1px; background: #d4d4d4; margin: calc(.12in * var(--head)) .25in .06in; }
  .officers + .rule { margin: .06in .25in .02in; }
  .officers { padding: 0 .4in; }   /* names sit clearly inside the rules */
  /* "Presiding & Conducting … name" is a long line: the officers block and its two rules widen to hold it */
  .officers-same { padding: 0 .14in; }
  .officers-same .r .dots { min-width: .12in; }
  .inner:has(.officers-same) .rule { margin-left: .08in; margin-right: .08in; }
  .r { display: flex; align-items: baseline; font-size: 10.5pt; line-height: 1.35; padding: .012in 0; }
  .r .l { flex: 0 0 auto; text-align: left; }
  /* Music Meeting: the hymn that goes with a speaker slot — one quiet line under the name */
  .song { display: flex; align-items: baseline; justify-content: space-between; gap: .14in; font-size: 9.5pt; line-height: 1.3; padding: 0 0 .055in .18in; color: #333; }
  .song .song-l { flex: 0 0 auto; font-style: italic; }
  .song .song-t { text-align: right; }
  .song .song-by { display: block; font-size: 9pt; }
  .song:last-child { padding-bottom: 0; }
  .r .dots { flex: 1; min-width: .3in; overflow: hidden; white-space: nowrap; text-align: left; margin: 0 .02in; }
  .r .dots::after { content: "................................................................................................................................"; letter-spacing: .04em; }
  .r .v { flex: 0 0 auto; text-align: right; }
  .c { text-align: center; font-size: 10.5pt; line-height: 1.35; padding: .012in 0; }
  .c .c2 { font-style: normal; }
  .c .c3 { font-size: 9pt; color: #333; }
  .mus .c1 { display: flex; align-items: center; gap: .1in; font-variant: small-caps; letter-spacing: .07em; font-weight: 700; font-size: 10.5pt; }
  .mus .c1::before, .mus .c1::after { content: ""; flex: 1; height: 1px; background: #b5b5b5; }
  .mus .c3 { font-style: italic; }
  .mus + .mus { margin-top: var(--gap); }
  .band { text-align: center; font-weight: 700; font-size: 11pt; padding: .02in 0; }
  .grp-sac { padding: var(--gap) 0; margin: calc(var(--gap) + .02in) 0; border-top: 1px solid #ddd; border-bottom: 1px solid #ddd; } /* the sacrament: hymn + administration, set apart */
  .grp-sac .c, .grp-sac .band { padding: .03in 0; }
  .grp-testimonies .band { padding: .1in 0; }
  .grp-baby .c3 { font-style: italic; font-size: 10pt; }
  .ann { margin-top: auto; padding-top: .12in; text-align: left; font-size: 9pt; line-height: 1.35; }
  .ann-h { font-variant: small-caps; letter-spacing: .05em; font-size: 10pt; border-bottom: 1px solid #222; margin-bottom: .05in; }
  .ann div { padding-left: .05in; }
  .foot { font-size: 8.5pt; color: #444; font-style: italic; padding-top: .1in; }
  .ann + .foot { padding-top: .08in; }
  .inner:not(:has(.ann)) .foot { margin-top: auto; }
  /* the back: birthdays, the same on both halves so it lines up whichever way the sheet is flipped */
  .back { padding-top: .7in; }
  .bk { height: 100%; --head: 1; }
  .bk .title { margin-top: 0; }
  .bk .rule { margin: .14in .6in .2in; }
  .bk-rows { display: flex; flex-direction: column; gap: .09in; text-align: left; width: 3in; margin: 0 auto; } /* one fixed width, so the days line up from one week's block to the next */
  .bk-row { display: flex; align-items: baseline; gap: .18in; font-size: 11pt; line-height: 1.4; }
  .bk-d { flex: 0 0 .95in; text-align: right; font-size: 9.5pt; color: #333; letter-spacing: .02em; }
  .bk-n { flex: 1; min-width: 0; }
  .bk-n span { display: block; }
  .bk-sec { font-variant: small-caps; letter-spacing: .05em; font-size: 12pt; margin-top: .3in; }
  .bk-why { font-size: 9pt; font-style: italic; color: #444; margin: .02in 0 .12in; }
  @media print { .bar { display: none; } html, body { background: #fff; } .sheet { margin: 0; box-shadow: none; } .sheet + .sheet { break-before: page; } }
</style></head><body>
<div class="bar"><button onclick="window.print()">🖨 Print</button><span>Letter, portrait, 100% scale — no margins. ${back ? "Print double-sided: page 2 is the back (birthdays). " : ""}Cut along the dashed line.</span></div>
<div class="sheet">${program}${program}</div>${back ? `<div class="sheet">${back}${back}</div>` : ""}
<script>
  // Always one page: on a long Sunday, trim in this order until it fits the
  // 11in column — spacing between blocks, then the logo, then the header
  // sizes, and only then the whole program (zoom). (2026-09-19)
  function fit() {
    document.querySelectorAll(".inner").forEach((el) => {
      const over = () => el.scrollHeight > el.clientHeight + 1;
      el.style.zoom = ""; el.style.removeProperty("--gap"); el.style.removeProperty("--logo"); el.style.removeProperty("--head");
      let gap = 0.16, logo = 2.6, head = 1, k = 1;
      while (over() && gap > 0.06) { gap -= 0.02; el.style.setProperty("--gap", gap.toFixed(2) + "in"); }
      while (over() && logo > 1.3) { logo -= 0.15; el.style.setProperty("--logo", logo.toFixed(2) + "in"); }
      while (over() && head > 0.8) { head -= 0.05; el.style.setProperty("--head", head.toFixed(2)); }
      while (over() && k > 0.6) { k -= 0.03; el.style.zoom = k.toFixed(2); }
    });
  }
  window.addEventListener("load", fit);
  const im = document.querySelector(".logo"); if (im && !im.complete) im.addEventListener("load", fit);
  fit();
</script>
</body></html>`;
}
