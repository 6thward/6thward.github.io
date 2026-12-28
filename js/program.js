// Printed sacrament-meeting program (2026-09-19).
//
// Two identical programs on one 8.5×11 sheet, side by side — cut down the
// middle for two 4.25×11 hand-outs. Logo + ward/stake names live in
// settings/program (edited from the Sacrament tab's ⚙ Settings); the
// meeting content comes straight from that Sunday's plan.
//
//   settings/program  { wardName, stakeName, logo (data URL | "" = built-in), opts: {...} }
import { db } from "./firebase-init.js?v=1798429812";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, onSnapshot } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { openModal, closeModal, toast, esc, fmtTime, cleanSessions, sessionSpan, sessionLabels } from "./ui.js?v=1798429812";
import { qrSvg } from "./qr.js?v=1798429812";
import { versesLabel } from "./verses.js?v=1798429812";
export { versesLabel }; // sacrament.js takes it from here
import { CHURCH_PICS, churchPicUrl } from "./church-pics.js?v=1798429812";

export const DEFAULT_LOGO = "assets/program-logo.jpg"; // Christus arch, built in
// Fixed by Jordan (2026-09-19): Presiding + Conducting always shown, speaker
// topics and ward-business names never, announcements always at the bottom.
// The only choice left is the optional line at the very bottom.
export const DEFAULT_OPTS = { footer: "", birthdays: true, backAnn: true, backAct: true, backCouncil: true, backYouth: true, hymnQr: true, textPlus: 0 }; // what goes on the back: birthdays (2026-12-13), announcements + activities + ward council (2026-12-20)

// ---- Pictures to choose from for the top of a program (2026-12-20) ----
// A small library kept with the ward's settings (not in the app's code): settings/programPics { list: [{ id, name }] }
// names them, settings/programPic_{id} { data } holds each one. Picking one sets it on that Sunday's plan only.
const picsIndex = () => doc(db, "settings", "programPics");
async function loadPics() {
  const snap = await getDoc(picsIndex());
  const list = (snap.exists() ? snap.data().list : null) || [];
  const out = await Promise.all(list.map(async (p) => {
    try { const d = await getDoc(doc(db, "settings", "programPic_" + p.id)); return d.exists() && d.data().data ? { id: p.id, name: p.name || "", data: d.data().data } : null; } catch { return null; }
  }));
  return out.filter(Boolean);
}
async function addPic(name, data, current) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await setDoc(doc(db, "settings", "programPic_" + id), { name, data });
  await setDoc(picsIndex(), { list: [...current.map((p) => ({ id: p.id, name: p.name })), { id, name }] });
  return { id, name, data };
}
async function removePic(id, current) {
  await setDoc(picsIndex(), { list: current.filter((p) => p.id !== id).map((p) => ({ id: p.id, name: p.name })) });
  await deleteDoc(doc(db, "settings", "programPic_" + id));
}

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
  const youthN = (ctx.youth || []).length, youthOrgs = ANN_ORGS.filter((o) => cleanYouth(ctx.youth).some((y) => y.org === o));
  const annN = annLines(ctx.m).length + (ctx.wardAnn || []).length, actN = (ctx.activities || []).length, councilN = (ctx.council || []).length;
  // A picture for this one Sunday (2026-12-20) — a nativity on Christmas Sunday, say — kept on that Sunday's plan
  // (meetings/{date}.logo). Every other Sunday keeps the logo from ⚙ Settings.
  const pic = ctx.m?.logo || "";
  const mainNow = cleanMain(ctx.mainAnn), annAllowed = ctx.annAllowed || [];
  const reopen = () => openProgramDialog(ctx.refresh ? ctx.refresh() : ctx); // with whatever changed meanwhile
  // The boxes on the back (2026-12-27): the banner(s) and the temple day, listed here so they can be seen and changed
  // from this window. An activity that is the main item prints in that block instead, so it is not listed twice.
  const mainActs = new Set(mainNow.filter((x) => x.kind === "act").map((x) => x.id));
  const actsNow = (ctx.activities || []).filter((x) => !mainActs.has(x.id));
  const whenOf = (x) => (x.sessions?.length ? sessionSpan(x.sessions, true) : dOf(x.date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + (x.time ? " · " + fmtTime(x.time) : ""));
  const boxed = [...actsNow.filter((x) => x.feature === "activity").map((x) => ({ tag: "Boxed", key: x.date, title: x.title, sub: [whenOf(x), x.place].filter(Boolean).join(" · "), act: x.id })),
    ...(ctx.bannerAnn || []).map((x) => ({ tag: "Boxed", key: x.to, title: x.title, sub: x.sub || "an announcement", ann: x.id }))].sort((x, y) => String(x.key).localeCompare(String(y.key))).slice(0, BANNER_MAX);
  const templeNow = actsNow.find((x) => x.feature === "temple");
  if (templeNow) boxed.push({ tag: "Temple day", title: templeNow.title || "Ward Temple Day", sub: [whenOf(templeNow), templeNow.place].filter(Boolean).join(" · "), act: templeNow.id });
  const backBox = (id, on, n, label, detail, none) => `<label class="pg-bday"><input type="checkbox" id="${id}" ${on !== false && n ? "checked" : ""} ${n ? "" : "disabled"}>
        <span>${label} <span class="row-sub">· ${n ? detail : none}</span></span></label>`;
  const th0 = cleanThought(ctx.m?.thought), thCan = !!ctx.m && ctx.canEdit !== false;
  const el = openModal(`
    <div class="pg-two"><div class="pg-left">
    <h3 style="margin-bottom:.2rem">Program · ${esc(ctx.fmtDate(ctx.date))}</h3>
    <p class="row-sub" style="margin:0 0 .8rem">Two programs per letter sheet, side by side — cut down the middle. The names and the usual logo come from ⚙ Settings.</p>
    <div class="pg-opts">
      <div class="pg-logo-row pg-pic-now">
        <img class="pg-logo-thumb pg-pic-thumb" src="${esc(pic || programSettings.logo || DEFAULT_LOGO)}" alt="">
        <div><div><b>Picture at the top</b> <span class="row-sub">· ${pic ? "a picture for this Sunday only" : "the usual logo"}</span></div>
          <button class="btn btn-sm" id="pg-pic-change" type="button" style="margin-top:.3rem">Change the picture…</button></div>
      </div>
      <div class="pg-main">
        <div class="pg-main-h"><b>Main announcement</b> <span class="row-sub">· ${mainNow.length ? `${mainNow.length} on this program` : "none on this program"}</span></div>
        ${mainNow.map((a) => `<div class="pg-main-on"><span class="pg-main-tag">Main</span><div class="pg-main-x"><b>${esc(a.title)}</b><div class="row-sub">${a.note ? esc(a.note) + " · " : ""}${mainWhere(a)}${a.to > ctx.date ? ` · through ${esc(mdShort(a.to))}` : ""}</div></div>${a.kind === "act" || (a.tagged && !annAllowed.length) ? "" : `<button class="btn btn-sm" type="button" data-main-edit="${esc(a.id)}" data-tagged="${a.tagged ? 1 : ""}">Change…</button>`}</div>`).join("")}
        ${annAllowed.length ? `<button class="btn btn-sm" id="pg-main-add" type="button">+ Add Announcement</button> <span class="row-sub">To pick the main one for a Sunday, click its square under that Sunday on the Announcements page.</span>` : ""}
      </div>
      <div class="pg-main">
        <div class="pg-main-h"><b>Boxed announcement</b> <span class="row-sub">· ${boxed.length ? `${boxed.length} in a box on the back` : "none on this program"}</span></div>
        ${boxed.map((x) => `<div class="pg-main-on"><span class="pg-main-tag">${x.tag}</span><div class="pg-main-x"><b>${esc(x.title)}</b><div class="row-sub">${esc(x.sub)}</div></div>${annAllowed.length && (x.act ? ctx.actById : x.ann) ? `<button class="btn btn-sm" type="button" ${x.act ? `data-box-act="${esc(x.act)}"` : `data-box-ann="${esc(x.ann)}"`}>Change…</button>` : ""}</div>`).join("")}
        ${boxed.length ? "" : `<span class="row-sub">To put something in a box on the back, open it on the Announcements page and tick “Feature as banner on the program”.</span>`}
      </div>
      <label class="field pg-foot"><span><b>Add a message to the bottom of the front of the program</b> <span class="row-sub">· optional · prints every week until you clear it</span></span><input id="pg-o-footer" value="${esc(o.footer || "")}" placeholder="e.g. Please silence phones · Nursery is in room 12"></label>
      <label class="pg-bday"><input type="checkbox" id="pg-o-qr" ${o.hymnQr !== false ? "checked" : ""}>
        <span><b>Hymn lyrics code</b> <span class="row-sub">· a small code at the bottom of the front. It opens this Sunday's hymns on a phone, each with a button to its lyrics. Printing with it shares this Sunday's program online.</span></span></label>
      <div style="margin-top:.5rem"><b>On the back</b> <span class="row-sub">· print double-sided · announcements print only here</span></div>
      ${backBox("pg-o-ann", o.backAnn, annN, "Announcements", `${annN}`, "none on this Sunday")}
      ${backBox("pg-o-youth", o.backYouth, youthN, "Organizations", `${youthN} announcement${youthN === 1 ? "" : "s"} — ${youthOrgs.join(", ")}`, "none for this Sunday (Relief Society, Elders Quorum, Primary and youth add theirs on the Activities page)")}
      ${backBox("pg-o-act", o.backAct, actN, "Activities", `${actN} coming up`, "none coming up (they are added on the Activities page)")}
      ${backBox("pg-o-bday", o.birthdays, bdayN, "Birthdays", `${bdayN} name${bdayN === 1 ? "" : "s"}, ${esc(bdayRange)}`, "none for this week (the list is on the Birthdays tab)")}
      ${backBox("pg-o-council", o.backCouncil, councilN, "Ward council", `${councilN} ${councilN === 1 ? "person" : "people"}, with phone numbers`, "nobody is marked as a council member on the Users page")}
      <div class="pg-th"><div><b>Scripture or thought</b> <span class="row-sub">· for this Sunday only · prints in the open space on the back, when there is room</span></div>
        <label class="field"><span>Headline (optional)</span><input id="pg-th-head" maxlength="80" autocomplete="off" value="${esc(th0?.head || "")}" ${thCan ? "" : "disabled"}></label>
        <label class="field"><span>Message</span><textarea id="pg-th-text" rows="3" maxlength="500" ${thCan ? "" : "disabled"}>${esc(th0?.text || "")}</textarea></label>
        <label class="field"><span>Reference (optional)</span><input id="pg-th-ref" maxlength="100" autocomplete="off" value="${esc(th0?.ref || "")}" ${thCan ? "" : "disabled"}></label>
        <div class="pg-th-styles" role="radiogroup" aria-label="How it looks">${[["q", "Quote mark"], ["b", "Outlined box"], ["c", "Corner marks"]].map(([k, label]) => `<button type="button" class="pg-th-sty${(th0?.style || "q") === k ? " on" : ""}" data-th-style="${k}" role="radio" ${thCan ? "" : "disabled"}><i class="sty-${k}"></i>${label}</button>`).join("")}</div>
        <div class="pg-th-fit hidden" id="pg-th-fit"></div>
      </div>
    </div>
    </div>
    <div class="pg-right"><div class="pg-pv-h"><b>Preview</b>
      <span class="pg-ts" title="Makes all the type on the program a little larger or smaller"><span class="row-sub">Text size</span><button type="button" class="btn btn-sm" id="pg-ts-dn" aria-label="Smaller text">A−</button><b id="pg-ts-val"></b><button type="button" class="btn btn-sm" id="pg-ts-up" aria-label="Larger text">A+</button></span>
      <span class="view-toggle"><button type="button" class="chip active" data-pv="front">Front</button><button type="button" class="chip" data-pv="back">Back</button></span></div>
      <div class="pg-pv" id="pg-pv"><div class="pg-pane"><div class="pg-pane-l">Front</div><iframe id="pg-frame" title="The program as it will print"></iframe></div>
        <div class="pg-pane pg-pane-b"><div class="pg-pane-l">Back</div><iframe id="pg-frame2" title="The back of the program"></iframe><div class="pg-noback hidden">Nothing prints on the back this Sunday.</div></div></div>
      <div class="pg-ts-note hidden" id="pg-ts-note"></div>
      <div class="row-sub" id="pg-pv-note" style="margin-top:.3rem">Shown smaller than printed. It changes as you tick and type.</div></div>
    </div>
    <div class="modal-actions">
      <span class="row-sub">Choices are remembered for next time.</span>
      <div class="right">
        <button class="btn" id="pg-cancel">Close</button>
        <button class="btn btn-primary" id="pg-go">🖨 Print</button>
      </div>
    </div>`);
  el.classList.add("modal-wide", "pg-modal");
  el.querySelector("#pg-pic-change").addEventListener("click", () => pickPictureDialog(ctx, pic, (next) => {
    const fresh = ctx.refresh ? ctx.refresh() : ctx;
    openProgramDialog({ ...fresh, m: { ...(fresh.m || ctx.m), logo: next } }); // shows the pick even if the saved plan hasn't come back yet
  }));
  const mainSources = { ann: [...(ctx.wardAnn || []), ...annLines(ctx.m)], acts: ctx.comingActivities || ctx.activities || [] }; // what is already in the system, to pick from
  el.querySelector("#pg-main-add")?.addEventListener("click", () => youthAnnDialog(ctx.date, "", annAllowed, ANN_WARD, reopen));
  el.querySelectorAll("[data-box-act]").forEach((b) => b.addEventListener("click", () => { const a = ctx.actById?.(b.dataset.boxAct); if (a) youthAnnDialog(ctx.date, "", annAllowed, "", reopen, false, a); }));
  el.querySelectorAll("[data-box-ann]").forEach((b) => b.addEventListener("click", () => youthAnnDialog(ctx.date, b.dataset.boxAnn, annAllowed, "", reopen)));
  el.querySelectorAll("[data-main-edit]").forEach((b) => b.addEventListener("click", () => (b.dataset.tagged
    ? youthAnnDialog(ctx.date, b.dataset.mainEdit, annAllowed, "", reopen)
    : mainAnnDialog(ctx.date, reopen, b.dataset.mainEdit, mainSources)))); // one still kept the old way
  const box = (id, was) => { const b = el.querySelector(id); return b.disabled ? was !== false : b.checked; }; // a week with none doesn't change the remembered choice
  const readOpts = () => ({ footer: el.querySelector("#pg-o-footer").value.trim(), birthdays: box("#pg-o-bday", o.birthdays), backAnn: box("#pg-o-ann", o.backAnn), backAct: box("#pg-o-act", o.backAct), backYouth: box("#pg-o-youth", o.backYouth), backCouncil: box("#pg-o-council", o.backCouncil), hymnQr: el.querySelector("#pg-o-qr").checked, textPlus });
  let textPlus = textPlusOf(o.textPlus); // remembered with the other choices when the program is printed
  // the scripture or thought: kept on this Sunday's plan, saved a moment after typing stops (and on Print / Close)
  let thStyle = th0?.style || "q", thSaved = JSON.stringify(th0), side = "front", pvTimer = null, thTimer = null;
  const tv = (id) => el.querySelector(id).value.replace(/\s+/g, " ").trim();
  const readThought = () => (tv("#pg-th-text") ? { head: tv("#pg-th-head"), text: tv("#pg-th-text"), ref: tv("#pg-th-ref"), style: thStyle } : null);
  const saveThought = async () => { clearTimeout(thTimer); if (!thCan) return; const t = readThought(), sig = JSON.stringify(t); if (sig === thSaved) return;
    thSaved = sig;
    try { await setDoc(doc(db, "meetings", ctx.date), { thought: t }, { merge: true }); } catch (e) { thSaved = ""; toast("Couldn't save the scripture or thought: " + (e.code || e.message)); } };
  // The program itself, always showing on the right (Jordan, 2026-12-26): rebuilt a moment after anything changes.
  const frame = el.querySelector("#pg-frame"), frame2 = el.querySelector("#pg-frame2"), fit = el.querySelector("#pg-th-fit");
  // On a wide screen the front and the back show side by side (Jordan, 2026-12-27); otherwise one, with the Front | Back switch.
  const wide = () => window.matchMedia("(min-width: 1360px)").matches;
  const paint = (fr, html, which, after) => { fr.onload = () => { const d = fr.contentDocument; if (!d?.body) return;
      const st = d.createElement("style");
      st.textContent = ".bar{display:none!important}html,body{background:#fff!important;margin:0}.sheet{margin:0!important;width:4.25in!important;grid-template-columns:4.25in!important;box-shadow:none!important}.sheet .prog+.prog{display:none!important}.prog{border-right:0!important}"
        + (which === "back" ? ".sheet:not(:has(.back)){display:none!important}" : ".sheet:has(.back){display:none!important}");
      setTimeout(() => { // after the page's own fit step
        if (after) after(d);
        const k = Math.min(1, fr.clientWidth / (4.25 * 96));
        d.head.appendChild(st); d.documentElement.style.zoom = String(k); fr.style.height = Math.ceil(11 * 96 * k) + "px"; }, 60); };
    fr.srcdoc = html; };
  const draw = () => { const opts = readOpts(), t = readThought(), both = wide();
    el.classList.toggle("pg-both", both);
    const html = buildProgramHtml({ ...ctx, m: { ...ctx.m, logo: pic, thought: t } }, { ...opts, qrUrl: opts.hymnQr ? qrLink(ctx.m?.shareToken || "preview") : "" });
    const hasBack = html.includes('class="prog back"'), show = both ? "front" : side === "back" && hasBack ? "back" : "front";
    el.querySelectorAll("[data-pv]").forEach((c) => c.classList.toggle("active", c.dataset.pv === show));
    el.querySelector('[data-pv="back"]').disabled = !hasBack;
    const fitNote = (d) => { const bk = d.querySelector(".back .bk"), off = !bk || bk.classList.contains("th-off"); // is the thought on the page?
      fit.classList.toggle("hidden", !t); fit.classList.toggle("no", !!t && off);
      if (t) fit.textContent = off ? "No room on the back this Sunday, so it will be left off. Shorten it, or untick something on the back." : "✓ It fits on the back this Sunday"; };
    // bigger text on a page that is already full: the page shrinks itself, so say so
    const tsNote = el.querySelector("#pg-ts-note");
    el.querySelector("#pg-ts-val").textContent = textPlus ? `${textPlus > 0 ? "+" : "−"}${Math.abs(textPlus)} pt` : "usual";
    el.querySelector("#pg-ts-dn").disabled = textPlus <= -1; el.querySelector("#pg-ts-up").disabled = textPlus >= 1.5;
    const shrunk = (d) => { const fi = d.querySelector(".prog:not(.back) .inner"), bk = d.querySelector(".back .bk");
      const front = !!fi && (!!fi.style.zoom || !!fi.style.getPropertyValue("--head")), pic = !!fi && !front && !!fi.style.getPropertyValue("--logo"), back = !!bk && !!bk.style.zoom;
      const msg = textPlus > 0 && (front || back) ? `Page is full: the ${front && back ? "front and the back" : front ? "front" : "back"} cannot print any larger this Sunday, so ${front && back ? "they were" : "it was"} shrunk back to fit.${front && back || (front && !bk) ? "" : ` The ${front ? "back" : "front"} still has room and is larger.`}`
        : textPlus > 0 && pic ? "To make room for the larger text, the picture at the top of the front was made smaller." : "";
      tsNote.textContent = msg; tsNote.classList.toggle("hidden", !msg); };
    paint(frame, html, show, (d) => { shrunk(d); if (!both) fitNote(d); });
    el.querySelector(".pg-noback").classList.toggle("hidden", hasBack); frame2.classList.toggle("hidden", !hasBack);
    if (both) { if (hasBack) paint(frame2, html, "back", fitNote); else { fit.classList.toggle("hidden", !t); fit.classList.toggle("no", !!t); if (t) fit.textContent = "Nothing else prints on the back, so tick something under “On the back” to print it."; } } };
  // a window made wider or narrower: one preview or two
  let wasWide = wide();
  const onResize = () => { if (!document.body.contains(frame)) return window.removeEventListener("resize", onResize); if (wide() !== wasWide) { wasWide = wide(); soon(); } };
  window.addEventListener("resize", onResize);
  const soon = () => { clearTimeout(pvTimer); pvTimer = setTimeout(draw, 300); };
  el.addEventListener("input", (e) => { if (e.target.closest(".pg-left")) { if (e.target.closest(".pg-th")) { side = "back"; clearTimeout(thTimer); thTimer = setTimeout(saveThought, 900); } soon(); } }); // typing a thought: look at the back
  el.addEventListener("change", (e) => { if (e.target.closest(".pg-left")) soon(); });
  el.querySelector(".pg-th").addEventListener("focusin", () => { if (side !== "back") { side = "back"; soon(); } }); // typing a thought: look at the back
  el.querySelectorAll("[data-pv]").forEach((c) => c.addEventListener("click", () => { side = c.dataset.pv; draw(); }));
  el.querySelector("#pg-ts-dn").addEventListener("click", () => { textPlus = textPlusOf(textPlus - 0.5); draw(); });
  el.querySelector("#pg-ts-up").addEventListener("click", () => { textPlus = textPlusOf(textPlus + 0.5); draw(); });
  el.querySelectorAll("[data-th-style]").forEach((b) => b.addEventListener("click", () => { thStyle = b.dataset.thStyle;
    el.querySelectorAll("[data-th-style]").forEach((x) => x.classList.toggle("on", x === b)); side = "back"; draw(); clearTimeout(thTimer); thTimer = setTimeout(saveThought, 400); }));
  draw();
  el.querySelector("#pg-cancel").addEventListener("click", async () => { await saveThought(); closeModal(); });
  el.querySelector("#pg-go").addEventListener("click", async () => {
    const opts = readOpts();
    await saveThought();
    try { await persist({ opts }); } catch { /* still print */ }
    // the hymn-lyrics code needs this Sunday's program online: share it now (or refresh the shared copy)
    let qrUrl = "";
    if (opts.hymnQr) { try { const token = await ctx.ensureShare?.(); if (token) qrUrl = qrLink(token); } catch { /* print without it */ }
      if (!qrUrl) toast("Printing without the hymn lyrics code: the program couldn't be shared online"); }
    openProgramWindow(buildProgramHtml({ ...ctx, m: { ...ctx.m, logo: pic, thought: readThought() } }, { ...opts, qrUrl }));
  });
}

// ---- Organization announcements (2026-12-20) ----
// A message from the Relief Society, Elders Quorum, Primary or the youth: a coming event, FSY or camp sign-ups.
// Each is entered once with the Sundays it runs. Relief Society, Elders Quorum and Primary lines print in the
// Announcements list with a small tag; the Youth have their own box.
//   orgAnnouncements/{id} { org, text, from, to, by, updatedMs }   (from / to = "YYYY-MM-DD", inclusive)
// Each person is locked to their own organization (Jordan, 2026-12-20) — the one on their Users row; the people
// who run the program (Sacrament Mtg edit) can add or change any of them. The rules enforce the same thing.
export const ANN_ORGS = ["Relief Society", "Elders Quorum", "Primary", "Young Women", "Young Men", "Youth"]; // Young Women / Young Men back as their own choices (Jordan, 2026-12-20)
// which of those a person may write for, from the organization on their Users row: their own, and — for the two
// youth organizations — "Youth" as well
export const annOrgsFor = (organization) => { const o = String(organization || "").toLowerCase();
  return /relief/.test(o) ? ["Relief Society"] : /elder/.test(o) ? ["Elders Quorum"] : /primary/.test(o) ? ["Primary"]
    : /young women/.test(o) ? ["Young Women", "Youth"] : /young men/.test(o) ? ["Young Men", "Youth"] : /young|youth/.test(o) ? ["Youth"] : []; };
// the organizations someone may write for
// "Ward" = the ward's own, ordinary announcements (no tag on the program); only the people who run the program add those
export const ANN_WARD = "Ward";
// each organization's colour on the Announcements & Activities page and in its form (Jordan's picks, 2026-12-20)
export const ORG_PILL = { "Relief Society": "#7d5bb0", "Elders Quorum": "#3d8f58", "Primary": "#e0862f", "Young Women": "#d4568f", "Young Men": "#3f7fc4", "Youth": "#0f8a7e" };
export const YOUTH_ORGS = ["Young Women", "Young Men", "Youth"]; // these can print in the Youth box
export const annOrgsAllowed = (sacEdit, actEdit, organization) => (sacEdit ? [ANN_WARD, ...ANN_ORGS] : actEdit ? annOrgsFor(organization) : []);
// An announcement is a title and an optional subtext (Jordan, 2026-12-20; the subtext was the main one's "second line").
// As the main item the subtext is the smaller line under the title; in the list it follows the title after a dash.
export const annLine = (a) => (a.sub ? `${a.text} — ${a.sub}` : a.text);
export const cleanYouth = (raw) => (Array.isArray(raw) ? raw : []).filter((a) => a && a.text && /^\d{4}-\d{2}-\d{2}$/.test(a.from || "") && /^\d{4}-\d{2}-\d{2}$/.test(a.to || ""))
  .map((a) => ({ id: a.id || "", org: a.org === ANN_WARD || ANN_ORGS.includes(a.org) ? a.org : "Youth", text: String(a.text), sub: String(a.sub || a.main?.note || "").trim(), from: a.from, to: a.to, main: cleanTag(a), box: a.box !== false,
    banner: a.banner === true, bannerOn: Array.isArray(a.bannerOn) ? a.bannerOn.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [] })); // banner: featured at the top of the back page (Jordan, 2026-12-21) // box: a youth one prints in the Youth box (false = with the general announcements)
// "Main" is a tag on an announcement (Jordan, 2026-12-20), not a separate kind: main { on, from, to, front, back, note }.
// Empty from / to = every Sunday the announcement runs; the dates are kept inside its run.
function cleanTag(a) {
  const m = a.main, D = /^\d{4}-\d{2}-\d{2}$/;
  if (!m || !m.on) return null;
  const f = D.test(m.from || "") && m.from > a.from ? m.from : a.from, t = D.test(m.to || "") && m.to < a.to ? m.to : a.to;
  return { on: true, from: f, to: t, whole: !D.test(m.from || "") && !D.test(m.to || ""), front: m.front !== false, back: m.back !== false, note: String(m.note || "") };
}
// is this announcement the main one on that Sunday?
export const asMainOn = (a, dateISO) => !!a.main && a.from <= dateISO && dateISO <= a.to && a.main.from <= dateISO && dateISO <= a.main.to;
export const activeYouth = (list, dateISO) => cleanYouth(list).filter((a) => a.from <= dateISO && dateISO <= a.to);
// one live copy of the list for every page that shows it
let orgAnnList = [], orgAnnWatching = false;
const orgAnnWatchers = [];
// The form's Preview (2026-12-26): an unsaved announcement laid over the saved ones while the program is drawn
// (draftAnn = { id, rec }, rec null = leave that one out), and the hooks the preview needs from the other modules.
let draftAnn = null, ctxProvider = null, actDraftHook = null;
export const setProgramCtxProvider = (fn) => { ctxProvider = fn; };
export const setActivityDraftHook = (fn) => { actDraftHook = fn; };
export const orgAnnouncements = () => { if (!draftAnn) return orgAnnList;
  const rest = orgAnnList.filter((x) => x.id !== draftAnn.id);
  return draftAnn.rec ? [...rest, ...cleanYouth([{ ...draftAnn.rec, id: draftAnn.id }])] : rest; };
// the main announcement(s) on one Sunday's program, in the shape the builder prints; legacy = any still kept the
// old way (settings/mainAnnouncements), until they are carried over
// ---- The main item, Sunday by Sunday (2026-12-20) ----
// Each Sunday can have one item starred as its main announcement in the week view. The star wins over whatever
// is ticked "Main announcement" on the announcements themselves; a Sunday can also be set to have none.
//   settings/mainBySunday { map: { "YYYY-MM-DD": { kind: "ann" | "act", id } | { none: true } } }
let mainMap = {}, mainMapWatching = false;
const mainMapWatchers = [];
export const mainBySunday = () => mainMap;
export function watchMainBySunday(fn) {
  if (fn) mainMapWatchers.push(fn);
  if (mainMapWatching) return;
  mainMapWatching = true;
  onSnapshot(doc(db, "settings", "mainBySunday"), (snap) => {
    mainMap = (snap.exists() && snap.data().map) || {};
    mainMapWatchers.forEach((w) => { try { w(); } catch (e) { console.warn("[mainBySunday] watcher", e); } });
  }, () => {});
}
// value = { kind, id } | { none: true } | null (back to whatever the announcements themselves say)
export async function setSundayMain(dateISO, value) {
  const next = { ...mainMap };
  if (value) next[dateISO] = value; else delete next[dateISO];
  const old = new Date(); old.setDate(old.getDate() - 60); // Sundays long past are dropped as it is saved
  const cut = `${old.getFullYear()}-${String(old.getMonth() + 1).padStart(2, "0")}-${String(old.getDate()).padStart(2, "0")}`;
  Object.keys(next).forEach((k) => { if (k < cut) delete next[k]; });
  try { await setDoc(doc(db, "settings", "mainBySunday"), { map: next }); return true; } catch (err) { toast("Couldn't save: " + (err.code || err.message)); return false; }
}
// the main announcement(s) on one Sunday's program, in the shape the builder prints.
//   legacy = any still kept the old way (settings/mainAnnouncements); acts = every activity (a starred one can be the main item)
export function mainsFor(dateISO, legacy = [], acts = []) {
  const fromAnn = (a) => ({ id: a.id, title: a.text, note: a.sub || "", from: dateISO, to: dateISO, front: a.main ? a.main.front : true, back: a.main ? a.main.back : true, src: a.text, tagged: true, kind: "ann" });
  const o = mainMap[dateISO];
  if (o) {
    if (o.none) return [];
    if (o.kind === "ann") { const a = orgAnnouncements().find((x) => x.id === o.id && x.from <= dateISO && dateISO <= x.to); if (a) return [fromAnn(a)]; }
    if (o.kind === "act") { const a0 = acts.find((x) => x.id === o.id && (x.end || x.date) >= dateISO), a = a0 && { ...a0, date: (a0.occ || [a0.date]).find((d) => d >= dateISO) || a0.date };
      const ss = (a?.sessions || []).filter((x) => x.date >= dateISO); // several sessions: the days it covers, then each session
      // Jordan picked wireframe A (2026-12-26): a small schedule — day and time in bold, what it is beside them — and the
      // place on its own "Where" line. The plain-text note stays for the places that list it as words.
      const dayS = (d) => dOf(d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
      const t12 = (t) => { if (!t) return ""; const [h, mi] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(mi || 0).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
      const sched = a ? (ss.length ? ss.map((x) => ({ day: dayS(x.date), time: t12(x.time), label: x.label || "" })) : [{ day: dayS(a.date), time: t12(a.time), label: "" }]) : [];
      if (a) return [{ id: a.id, title: a.title, sched, where: a.place || "", note: ss.length > 1 ? [sessionSpan(ss, true), ...sessionLabels(ss), a.place].filter(Boolean).join("\n") // each day or time on its own line of the bar
        : (ss.length ? [sessionSpan(ss, true), sessionLabels(ss).join(", "), a.place] : [dOf(a.date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }), a.time ? fmtTime(a.time) : "", a.place]).filter(Boolean).join(" · "), from: dateISO, to: dateISO, front: true, back: true, src: "", tagged: true, kind: "act" }]; }
    // the starred one is gone or no longer runs that Sunday: back to what the announcements say
  }
  return [
    ...activeMain(legacy, dateISO),
    ...orgAnnouncements().filter((a) => asMainOn(a, dateISO)).map((a) => ({ ...fromAnn(a), from: a.main.from, to: a.main.to })),
  ];
}
export function watchOrgAnnouncements(fn) {
  if (fn) orgAnnWatchers.push(fn);
  if (orgAnnWatching) return;
  orgAnnWatching = true;
  onSnapshot(collection(db, "orgAnnouncements"), (qs) => {
    orgAnnList = cleanYouth(qs.docs.map((d) => ({ ...d.data(), id: d.id })));
    orgAnnWatchers.forEach((w) => { try { w(); } catch (e) { console.warn("[orgAnnouncements] watcher", e); } });
  }, () => {});
}
// Show only the back page of a built program in a frame, sized to the page, with one item outlined (2026-12-26).
function backOnly(frame, box, html, hitTitle = "", crop = true) {
  frame.onload = () => { const d = frame.contentDocument; if (!d?.body) return;
    const st = d.createElement("style");
    st.textContent = ".bar{display:none!important}html,body{background:#fff!important;margin:0}.sheet{margin:0!important;width:4.25in!important;grid-template-columns:4.25in!important;box-shadow:none!important}.sheet:not(:has(.back)){display:none!important}.sheet .prog+.prog{display:none!important}.prog{border-right:0!important}" + (crop ? ".sheet,.prog{height:auto!important}.prog{padding-bottom:.25in!important}.back{padding-top:.25in!important}" : "") + ".ya-hit{outline:2px solid #2f6fdb;outline-offset:3px;border-radius:2px}";
    d.head.appendChild(st);
    if (hitTitle) [...d.querySelectorAll(".bk-ban, .bk-cal, .bk-ann > div, .main-d, .bk-temple")].filter((n) => n.textContent.includes(hitTitle)).forEach((n) => n.classList.add("ya-hit"));
    const k = Math.min(1, box.clientWidth / (4.25 * 96));
    d.documentElement.style.zoom = String(k);
    setTimeout(() => { frame.style.height = Math.ceil(d.documentElement.getBoundingClientRect().height || d.body.scrollHeight || 500) + 4 + "px"; }, 60); };
  frame.srcdoc = html;
}
// "Preview" on a week of the Announcements page (Jordan, 2026-12-26): the back of that Sunday's program as it will print.
export function previewBackDialog(dateISO) {
  if (!ctxProvider) return toast("The preview isn't available on this page");
  const ctx = ctxProvider(dateISO);
  const html = buildProgramHtml({ ...ctx, baseHref: new URL(".", document.baseURI).href }, { ...programSettings.opts });
  const when = dOf(dateISO).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const has = html.includes('class="prog back"');
  const el = openModal(`<h3 style="margin-bottom:.15rem">Back of the program</h3><p class="row-sub" style="margin:0 0 .7rem">${esc(when)} · as it will print with what is saved now</p>
    ${has ? `<div class="ya-prev-box" id="pb-box"><iframe id="pb-frame" title="Back of the program"></iframe></div>` : `<p style="margin:.4rem 0 .8rem">Nothing prints on the back that Sunday yet.</p>`}
    <div class="modal-actions"><span></span><div class="right"><button class="btn" id="pb-close" type="button">Close</button></div></div>`);
  el.querySelector("#pb-close").addEventListener("click", closeModal);
  if (has) backOnly(el.querySelector("#pb-frame"), el.querySelector("#pb-box"), html, "", false); // the true page, fitted the way the print is
}

// One form for announcements AND activities (Jordan, 2026-12-20): tick "This happens on a date" and it is an
// activity — date, time, place; it goes on the calendar and prints under "On the Calendar" — otherwise it is a
// plain announcement with the Sundays it runs. The two are still stored where they always were
// (activities/{id} and orgAnnouncements/{id}); ticking or unticking the box on an existing one moves it across.
//   dateISO   the Sunday a new announcement starts on unless changed
//   id        the announcement to change ("" = a new one)        act   the activity to change (instead of id)
//   allowed   who this person may write for (annOrgsAllowed)     startOn   who a new one starts on ("" = choose)
//   onClose   runs after it closes, whichever way                rerun     an archived one being used again
//   startDated  a new one starts with "This happens on a date" ticked
// Up to three activities can be banners on one Sunday (Jordan, 2026-12-21). activities.js tells this form which banners a
// Sunday already has (program.js cannot import it — it imports this file).
export const BANNER_MAX = 3;
let bannerCounter = () => [];
export const setBannerCounter = (fn) => { bannerCounter = fn; };
// an organization as its coloured pill (the form's "For" drop-down)
const orgPill = (o) => `<span class="ya-pill on${o === ANN_WARD ? " ya-pill-ward" : ""}"${ORG_PILL[o] ? ` style="--org:${ORG_PILL[o]}"` : ""}>${esc(o === ANN_WARD ? "The whole ward" : o)}</span>`;
export function youthAnnDialog(dateISO, id = "", allowed = [], startOn = "", onClose = null, rerun = false, act = null, startDated = false, preset = null) {
  // preset { title, wardActivity }: a new one that starts with its title filled in ("Ward Temple Day") or the Ward activity tick on (from the Year view)
  // The form, top to bottom (Jordan, 2026-12-20): who it is for · the announcement · what day it is (or "No date") ·
  // when to start showing it and until when. Something with a day is an activity (calendar, "On the Calendar");
  // with no date it is a plain announcement. `startDated` is kept for callers; a new one always starts ready for a date.
  const canMain = allowed.includes(ANN_WARD); // the people who run the program: the Main tag, and how an activity shows
  const done = () => { closeModal(); if (onClose) onClose(); };
  const a = act ? null : orgAnnList.find((x) => x.id === id) || null;
  const was = a || act; // what is being changed, if anything
  const orgs = act && act.org && !allowed.includes(act.org) && canMain ? [...allowed, act.org] : allowed; // an activity kept for another group keeps it
  if (!allowed.length || (was && !orgs.includes(was.org))) return toast("That one belongs to another organization");
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const plus = (s0, days) => { const d = dOf(s0); d.setDate(d.getDate() + days); return iso(d); };
  const sunBefore = (s0) => { const d = dOf(s0); d.setDate(d.getDate() - d.getDay()); return iso(d); }; // the Sunday on or before a day
  const startOrg = was?.org || (orgs.length === 1 ? orgs[0] : orgs.includes(startOn) ? startOn : "");
  // how long before it an activity starts showing unless changed: an organization's about two weeks, a ward activity or a temple day about two months
  const dfltWeeks = (org, feature) => (feature === "temple" || !org || org === ANN_WARD ? 8 : 2);
  const startFor = (date, org, feature) => plus(sunBefore(date), -7 * (dfltWeeks(org, feature) - 1));
  const actWeeks = act ? (Number(act.weeks) >= 1 && Number(act.weeks) <= 26 ? Number(act.weeks) : dfltWeeks(act.org, act.feature)) : 0;
  const from0 = a ? (rerun ? dateISO : a.from) : act && !rerun ? plus(sunBefore(act.date), -7 * (actWeeks - 1)) : dateISO;
  const to0 = a ? (rerun ? plus(dateISO, Math.round((dOf(a.to) - dOf(a.from)) / 864e5)) : a.to) : startOrg === ANN_WARD || !startOrg ? dateISO : plus(dateISO, 14);
  // an activity with several sessions (stake conference: Saturday 4 pm and 7 pm, Sunday 10 am): the first is the Date and Time
  // boxes, the rest are extra rows under them
  const sess0 = act && !rerun ? cleanSessions(act.sessions) : [];
  const el = openModal(`<h3 style="margin-bottom:.5rem" id="ya-h"></h3>
    <div class="ma-form" style="margin-top:0">
      <input type="hidden" id="ya-org" value="${esc(startOrg)}">
      ${orgs.length === 1 ? "" : `<div class="ma-wide ya-for"><span class="ya-for-l">For</span>
        <div class="ya-dd"><button type="button" class="ya-dd-btn" id="ya-dd-btn" aria-haspopup="listbox" aria-expanded="false"><span id="ya-dd-cur"></span><span class="ya-dd-caret" aria-hidden="true">▾</span></button>
          <div class="ya-dd-menu hidden" id="ya-dd-menu" role="listbox">${orgs.map((o) => `<button type="button" class="ya-dd-opt" role="option" data-org="${esc(o)}">${orgPill(o)}</button>`).join("")}</div></div></div>`}
      <label class="field ma-wide"><span>Announcement title</span><textarea id="ya-text" rows="2">${esc(a?.text || act?.title || preset?.title || "")}</textarea></label>
      <label class="field ma-wide"><span>Subtext (optional) — a smaller line that prints with it</span><input id="ya-note" value="${esc(act ? act.note || "" : a?.sub || "")}" autocomplete="off"></label>

      <div class="ma-wide ya-day">
        <div class="ya-day-h"><span class="ya-for-l">What day is it?</span><label class="ma-check"><input type="checkbox" id="ya-nodate" ${a ? "checked" : ""}> <span>No date</span></label></div>
        <div class="ya-part" id="ya-act-part">
          <div class="ya-act-grid">
            <label class="field"><span>Date</span><input id="ya-date" type="date" value="${esc(act && !rerun ? act.date : "")}"></label>
            <label class="field"><span>Time (optional)</span><input id="ya-time" type="time" value="${esc(act?.time || "")}"></label>
            <label class="field ya-wide2 hidden" id="ya-label0-row"><span>What this one is (optional)</span><input id="ya-label0" value="${esc(sess0[0]?.label || "")}" autocomplete="off"></label>
            <div class="ya-wide2 ya-more" id="ya-more"></div>
            <button type="button" class="ya-more-add ya-wide2" id="ya-more-add">+ Add another day or time</button>
            <label class="field ya-wide2"><span>Place (optional)</span><input id="ya-place" value="${esc(act?.place || "")}" autocomplete="off"></label>
            <label class="ma-check ya-wide2 hidden" id="ya-wardact-row"><input type="checkbox" id="ya-wardact" ${act?.wardActivity || preset?.wardActivity ? "checked" : ""}> <span>Ward activity — list it in the Year view, and label its banner “Ward Activity”</span></label>
            <label class="ma-check ya-wide2" id="ya-repeat-row"><input type="checkbox" id="ya-repeat" ${act?.until ? "checked" : ""}> <span>It repeats every week</span></label>
            <label class="field ya-wide2${act?.until ? "" : " hidden"}" id="ya-until-row"><span>Through — its last day</span><input id="ya-until" type="date" value="${esc(act && !rerun && act.until ? act.until : "")}"></label>
            ${canMain ? `<input type="hidden" id="ya-feature" value="${esc(act?.feature || "")}">
            <label class="ma-check ya-wide2" id="ya-temple-row"><input type="checkbox" id="ya-temple" ${act?.feature === "temple" ? "checked" : ""}> <span>Ward temple day — prints in the temple box</span></label>
            <div class="ya-wide2 ya-yb hidden" id="ya-yb-row"><span class="ya-yb-l">Youth baptisms (optional)</span><input type="date" id="ya-ybdate" value="${esc(act && !rerun && act.youthBap ? act.youthBap.date : "")}" aria-label="Youth baptisms date"><input type="time" id="ya-ybtime" value="${esc(act?.youthBap?.time || "")}" aria-label="Youth baptisms time"></div>` : ""}
          </div>
        </div>
      </div>

      ${canMain ? `<div class="ma-wide ya-banner-box"><label class="ma-check" id="ya-banner-row"><input type="checkbox" id="ya-banner" ${act?.feature === "activity" || a?.banner ? "checked" : ""}> <span>Feature as banner on the program</span></label>
        <div class="ya-bweeks hidden" id="ya-bweeks"></div></div>` : ""}
      <label class="field"><span>Start showing on the program</span><input id="ya-from" type="date" value="${esc(from0)}"></label>
      <label class="field"><span>Show until</span><input id="ya-to" type="date" value="${esc(to0)}"></label>
      <div class="ma-wide row-sub" id="ya-count" style="margin-top:-.3rem"></div>

      <div class="ma-wide ya-part" id="ya-ann-part">
        <label class="ma-check hidden" id="ya-box-row"><input type="checkbox" id="ya-box" ${a && a.box === false ? "" : "checked"}> <span>Show it in the <b>Youth box</b> — untick to list it with the general announcements instead</span></label>
      </div>
    </div>
    <div class="modal-actions">${was ? `<button class="btn btn-danger" id="ya-del" type="button">Remove</button>` : "<span></span>"}
      <div class="right"><button class="btn" id="ya-preview" type="button" title="See how it will look on the program, before saving">Preview</button><button class="btn" id="ya-cancel" type="button">Cancel</button><button class="btn btn-primary" id="ya-save" type="button">Save</button></div></div>`);
  el.querySelector(".modal-actions").insertAdjacentHTML("beforebegin", `<div class="ya-prev hidden" id="ya-prev"><div class="ya-prev-h"><b>Preview</b><span id="ya-prev-when"></span></div><div class="ya-prev-note hidden" id="ya-prev-note"></div><div class="ya-prev-box"><iframe id="ya-prev-frame" title="How it will look on the program"></iframe></div></div>`);
  const $ = (sel) => el.querySelector(sel);
  const fromEl = $("#ya-from"), toEl = $("#ya-to"), dateEl = $("#ya-date");
  let fromTouched = !!act && !rerun, annTo = to0, annFrom = from0; // dates someone set themselves are left alone
  const isDated = () => !$("#ya-nodate").checked && !!dateEl.value;
  const moreRows = () => [...el.querySelectorAll(".ya-sess")];
  const sessionsNow = () => [{ date: dateEl.value, time: $("#ya-time").value || "", label: $("#ya-label0").value }, // every session on the form that has a day
    ...moreRows().map((r) => ({ date: r.querySelector("[data-sd]").value, time: r.querySelector("[data-st]").value || "", label: r.querySelector("[data-sl]").value }))].filter((x) => x.date);
  const multi = () => moreRows().length > 0;
  const firstDay = () => (multi() ? sessionsNow().map((x) => x.date).sort()[0] : dateEl.value) || dateEl.value;
  const lastDay = () => (multi() ? sessionsNow().map((x) => x.date).sort().pop() || dateEl.value : $("#ya-repeat").checked && $("#ya-until").value > dateEl.value ? $("#ya-until").value : dateEl.value);
  const addSess = (x = null) => { const last = moreRows().pop(), day = x?.date || last?.querySelector("[data-sd]").value || dateEl.value || "";
    const row = document.createElement("div"); row.className = "ya-sess";
    row.innerHTML = `<input type="date" data-sd value="${esc(day)}" aria-label="Date"><input type="time" data-st value="${esc(x?.time || "")}" aria-label="Time"><input data-sl value="${esc(x?.label || "")}" placeholder="What it is (optional)" autocomplete="off" aria-label="What it is"><button type="button" class="ya-sess-x" title="Remove this one" aria-label="Remove this one">✕</button>`;
    row.querySelector(".ya-sess-x").addEventListener("click", () => { row.remove(); sync(); });
    row.querySelectorAll("input").forEach((i) => i.addEventListener("input", () => sync()));
    $("#ya-more").appendChild(row); };
  // everything on the form that follows the day (or "No date")
  const sync = () => { const nodate = $("#ya-nodate").checked, dated = isDated();
    $("#ya-act-part").classList.toggle("hidden", nodate);
    $("#ya-ann-part").classList.toggle("hidden", dated);
    $("#ya-box-row").classList.toggle("hidden", !YOUTH_ORGS.includes($("#ya-org").value));
    $("#ya-wardact-row").classList.toggle("hidden", $("#ya-org").value !== ANN_WARD); // a ward activity is the whole ward's (Jordan, 2026-12-21: we pick which ones count)
    const m = multi(); // several sessions: each can say what it is, and "repeats every week" does not apply
    $("#ya-label0-row").classList.toggle("hidden", !m); $("#ya-repeat-row").classList.toggle("hidden", m);
    if (m) { $("#ya-repeat").checked = false; $("#ya-until-row").classList.add("hidden"); }
    if (dated) { // an activity shows until the day itself; it starts a couple of weeks (ward: a couple of months) before unless changed
      toEl.value = lastDay(); toEl.disabled = true;
      if (!fromTouched) fromEl.value = startFor(firstDay(), $("#ya-org").value, $("#ya-feature")?.value);
    } else { toEl.disabled = false; toEl.value = annTo; if (!fromTouched) fromEl.value = annFrom; }
    const f = fromEl.value, t = toEl.value, n = f && t && t >= f ? Math.round((dOf(sunBefore(t)) - dOf(sunBefore(f))) / 6048e5) + 1 : 0; // round: a week with the clock change is an hour short
    $("#ya-count").textContent = !n ? "" : dated ? `It is on the calendar, and prints on the program for ${n} Sunday${n === 1 ? "" : "s"} before it.` : `It prints on ${n} Sunday${n === 1 ? "" : "s"}.`;
    drawBanner();
    $("#ya-h").innerHTML = `${was ? (rerun ? "Use it again" : "Change an announcement") : "Add an announcement"}${orgs.length === 1 ? ` <span class="row-sub">· ${esc(orgs[0])}</span>` : ""}`; };
  ["#ya-nodate", "#ya-date", "#ya-until", "#ya-org"].forEach((id2) => $(id2).addEventListener("change", sync));
  dateEl.addEventListener("input", sync);
  $("#ya-more-add").addEventListener("click", () => { addSess(); sync(); moreRows().pop().querySelector("[data-st]").focus(); });
  sess0.slice(1).forEach((x) => addSess(x));
  fromEl.addEventListener("input", () => { fromTouched = true; if (!isDated()) annFrom = fromEl.value; sync(); });
  toEl.addEventListener("input", () => { if (!isDated()) annTo = toEl.value; sync(); });
  $("#ya-repeat").addEventListener("change", (e) => { $("#ya-until-row").classList.toggle("hidden", !e.target.checked);
    if (e.target.checked && !$("#ya-until").value && dateEl.value) $("#ya-until").value = plus(dateEl.value, 21); sync(); }); // four weeks to start with
  // How it shows on the program follows rules now (Jordan, 2026-12-20), not a drop-down: anything with a date is a line under
  // "On the Calendar"; a tick features it as the banner; and one named "… temple day" is taken to be the ward temple day
  // (its box, with the temple drawing) — that tick can be taken off. The hidden box carries the result.
  // which Sundays the banner shows (Jordan, 2026-12-20): every Sunday it prints, or just the ones picked — never past the activity
  const was0 = rerun ? null : act || a; // the one being changed, an activity or a plain announcement
  let bannerAll = !was0?.bannerOn?.length; const bannerSet = new Set(was0?.bannerOn || []);
  const lastShown = () => (isDated() ? lastDay() : toEl.value); // the last day it prints: the activity's day, or "Show until"
  const printSundays = () => { const out = []; if (!fromEl.value || !lastShown()) return out;
    const today0 = iso(new Date()); // Sundays already gone are not offered
    for (let d = sunBefore(fromEl.value), n = 0; d <= lastShown() && n < 26; d = plus(d, 7), n++) if (d >= today0) out.push(d); return out; };
  const isFull = (d) => bannerCounter(d, was?.id || "").length >= BANNER_MAX; // that Sunday already has three other banners
  const drawBanner = () => { const box = $("#ya-bweeks"); if (!box) return;
    const on = $("#ya-banner").checked && !$("#ya-banner").disabled, suns = printSundays();
    box.classList.toggle("hidden", !on || !suns.length); if (!on) return;
    const md2 = (d) => dOf(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const fullDays = suns.filter(isFull), list2 = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}` : l[0] || "");
    const names = [...new Set(fullDays.flatMap((d) => bannerCounter(d, was?.id || "")))];
    box.innerHTML = `<span class="ya-bweeks-l">Banner on</span><button type="button" class="chip${bannerAll ? " active" : ""}" data-ball>Every Sunday</button>${suns.map((d) => (isFull(d)
      ? `<button type="button" class="chip ya-bfull" disabled title="This Sunday already has ${BANNER_MAX} banners">${esc(md2(d))}</button>`
      : `<button type="button" class="chip${!bannerAll && bannerSet.has(d) ? " active" : ""}" data-bday="${d}">${esc(md2(d))}</button>`)).join("")}${fullDays.length
      ? `<div class="ya-bwarn"><b>${esc(list2(fullDays.map(md2)))} already ${fullDays.length > 1 ? "have" : "has"} ${BANNER_MAX} banners</b> (${esc(names.join(", "))}). This one will print as a normal line ${fullDays.length === suns.length ? "every Sunday" : fullDays.length > 1 ? "on those Sundays" : "that Sunday"}.</div>` : ""}`;
    box.querySelector("[data-ball]").addEventListener("click", () => { bannerAll = true; bannerSet.clear(); drawBanner(); });
    box.querySelectorAll("[data-bday]").forEach((b) => b.addEventListener("click", () => { const d = b.dataset.bday;
      bannerAll = false; if (bannerSet.has(d)) bannerSet.delete(d); else bannerSet.add(d);
      if (![...bannerSet].some((x) => suns.includes(x))) bannerAll = true; // none left picked: back to every Sunday
      drawBanner(); })); };
  let templeTouched = !!act; // an existing one keeps what was saved; a tick someone changed is left alone
  const setFeature = () => { if (!$("#ya-feature")) return;
    const title = $("#ya-text").value, named = /temple\s*day/i.test(title), tEl = $("#ya-temple"), bEl = $("#ya-banner");
    if (!templeTouched) tEl.checked = named;
    // the temple tick is always there for something with a day (Jordan, 2026-12-21: "Is this a temple date?"), and still ticks itself by name
    const temple = tEl.checked && !$("#ya-nodate").checked; // a temple day needs a day
    $("#ya-yb-row").classList.toggle("hidden", !temple); // the youth baptisms' own date goes in the same box
    bEl.disabled = temple; if (temple) bEl.checked = false; // the temple box is its own highlight
    const f0 = $("#ya-feature").value; $("#ya-feature").value = temple ? "temple" : bEl.checked ? "activity" : "";
    if ($("#ya-feature").value === "temple" && f0 !== "temple" && !$("#ya-place").value.trim()) $("#ya-place").value = "St. George Temple"; };
  $("#ya-nodate").addEventListener("change", () => { setFeature(); sync(); });
  $("#ya-temple")?.addEventListener("change", () => { templeTouched = true; setFeature(); sync(); });
  $("#ya-banner")?.addEventListener("change", () => { setFeature(); sync(); });
  $("#ya-text").addEventListener("input", () => { setFeature(); sync(); });
  setFeature();
  // who it is for: a drop-down that keeps each organization's colour (Jordan, 2026-12-20; a plain <select> cannot colour
  // its choices, so this is a button and a small menu). The hidden box carries the pick.
  const ddBtn = $("#ya-dd-btn"), ddMenu = $("#ya-dd-menu");
  if (ddBtn) {
    const showCur = () => { const v = $("#ya-org").value; $("#ya-dd-cur").innerHTML = v ? orgPill(v) : `<span class="ya-dd-none">Choose…</span>`;
      el.querySelectorAll(".ya-dd-opt").forEach((x) => { x.classList.toggle("cur", x.dataset.org === v); x.setAttribute("aria-selected", x.dataset.org === v ? "true" : "false"); }); };
    const openDd = (on) => { ddMenu.classList.toggle("hidden", !on); ddBtn.setAttribute("aria-expanded", on ? "true" : "false"); };
    ddBtn.addEventListener("click", () => openDd(ddMenu.classList.contains("hidden")));
    el.querySelectorAll(".ya-dd-opt").forEach((b) => b.addEventListener("click", () => {
      $("#ya-org").value = b.dataset.org; showCur(); openDd(false); ddBtn.focus();
      $("#ya-org").dispatchEvent(new Event("change"));
    }));
    el.addEventListener("click", (e) => { if (!e.target.closest(".ya-dd")) openDd(false); });
    el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !ddMenu.classList.contains("hidden")) { e.stopPropagation(); openDd(false); ddBtn.focus(); } }, true);
    showCur();
  }
  sync();
  // the Sundays it is a banner: none listed = every Sunday it prints; a Sunday that already has three is left out;
  // when every one of its Sundays is full it is not a banner at all
  const bannerPick = (ticked) => { if (!ticked) return { on: false, days: [] };
    const all = printSundays(), open = all.filter((d) => !isFull(d)), anyFull = open.length < all.length;
    const days = bannerAll ? (anyFull ? open : []) : [...bannerSet].filter((d) => open.includes(d)).sort();
    return { on: !(anyFull && !days.length), days }; };
  const fail = (err) => toast(err.code === "permission-denied" ? "You can only add things for your own organization" : "Couldn't save: " + (err.code || err.message));
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  $("#ya-text").focus();
  $("#ya-cancel").addEventListener("click", done);
  $("#ya-del")?.addEventListener("click", async () => {
    try { await deleteDoc(doc(db, act ? "activities" : "orgAnnouncements", was.id)); toast("Removed"); done(); } catch (err) { fail(err); }
  });
  // What the form says right now: { kind: "act" | "ann", rec } ready to save, or { err } to tell the person.
  const collect = () => {
    const v = (sel) => $(sel).value.replace(/\s+/g, " ").trim();
    const org = $("#ya-org").value, text = v("#ya-text");
    if (!org) return { err: "Pick who it is for" };
    if (!text) return { err: "Type the announcement title" };
    if (isDated()) {
      // it has a day: an activity
      if (multi() && moreRows().some((r) => !r.querySelector("[data-sd]").value)) return { err: "Pick a date for each extra day or time, or remove that row" };
      const ss = multi() ? cleanSessions(sessionsNow()) : []; // two or more sessions, in order
      const date = ss.length ? ss[0].date : dateEl.value, start = fromEl.value && fromEl.value <= date ? fromEl.value : date;
      const weeks = Math.max(1, Math.min(26, Math.round((dOf(sunBefore(date)) - dOf(sunBefore(start))) / 6048e5) + 1)); // Sundays it prints before the day
      const rec = { wardActivity: org === ANN_WARD && $("#ya-wardact").checked, org, title: text, date, time: ss.length ? ss[0].time : $("#ya-time").value || "", place: v("#ya-place"), note: v("#ya-note"), weeks, until: "", sessions: ss, updatedMs: Date.now() };
      if (!ss.length && $("#ya-repeat").checked) {
        const u = $("#ya-until").value;
        if (!u || u <= date) return { err: "Pick its last day — a later date than the first one" };
        if (u > plus(date, 366)) return { err: "That is more than a year of repeats — pick an earlier last day" };
        rec.until = u;
      }
      if (canMain) { rec.feature = $("#ya-feature").value || "";
        rec.youthBap = rec.feature === "temple" && $("#ya-ybdate").value ? { date: $("#ya-ybdate").value, time: $("#ya-ybtime").value || "" } : null;
        const b = bannerPick(rec.feature === "activity"); rec.bannerOn = b.days; if (rec.feature === "activity" && !b.on) rec.feature = ""; }
      return { kind: "act", rec };
    }
    // no date: a plain announcement
    const rec = { org, text, sub: v("#ya-note"), from: fromEl.value, to: toEl.value, updatedMs: Date.now() };
    if (!ANN_ORGS.includes(org) && org !== ANN_WARD) return { err: "Pick who the announcement is for from the list" };
    if (!rec.from || !rec.to) return { err: "Pick when to start showing it and when to show it until" };
    if (rec.to < rec.from) return { err: "“Show until” is before “Start showing”" };
    if (YOUTH_ORGS.includes(org)) rec.box = $("#ya-box").checked;
    if (canMain) { const b = bannerPick($("#ya-banner").checked); rec.banner = b.on; rec.bannerOn = b.days; } // a plain announcement can be a banner too
    // The main item is picked on the table now (a star under the Sunday), not here (Jordan, 2026-12-20). One that was
    // ticked as main before keeps that, with its second line, until the stars say otherwise.
    if (a?.main) rec.main = { on: true, from: a.main.whole ? "" : a.main.from, to: a.main.whole ? "" : a.main.to, front: a.main.front, back: a.main.back, note: rec.sub };
    return { kind: "ann", rec };
  };
  $("#ya-save").addEventListener("click", async () => {
    const c = collect();
    if (c.err) return toast(c.err);
    const rec = c.rec;
    try {
      if (c.kind === "act") {
        const ref = doc(db, "activities", act?.id || newId());
        if (act && !canMain) await updateDoc(ref, rec); // a leader: how it shows (banner / temple box) stays as the bishopric set it
        else await setDoc(ref, canMain ? rec : { ...rec, feature: "" });
        if (a) await deleteDoc(doc(db, "orgAnnouncements", a.id)); // it was a plain announcement: it has moved
      } else {
        const ref = doc(db, "orgAnnouncements", a?.id || newId());
        if (a && !canMain) await updateDoc(ref, rec); // a leader: the wording and dates only — a Main tag set by the bishopric stays as it is
        else await setDoc(ref, rec);
        if (act) await deleteDoc(doc(db, "activities", act.id)); // it was an activity: it has moved
      }
      toast("Saved"); done();
    } catch (err) { fail(err); }
  });

  // ---- Preview (Jordan, 2026-12-26): how it will look on the program, before saving, kept up to date while typing.
  // The unsaved item is laid over the saved ones only while the page is drawn, then taken off again. It shows the
  // back of the program for the first coming Sunday that prints it (birthdays and the ward council are left off).
  const drawPreview = () => {
    const pane = $("#ya-prev"), note = $("#ya-prev-note"), frame = $("#ya-prev-frame"), box = pane.querySelector(".ya-prev-box");
    const say = (msg) => { note.textContent = msg; note.classList.remove("hidden"); box.classList.add("hidden"); $("#ya-prev-when").textContent = ""; };
    const c = collect();
    if (c.err) return say(c.err + " to see the preview.");
    if (!ctxProvider) return say("The preview isn't available on this page.");
    const pid = was?.id || "__preview__";
    const rec = !was || canMain ? (canMain ? c.rec : { ...c.rec, ...(c.kind === "act" ? { feature: "" } : {}) }) : { ...(c.kind === "act" ? act || {} : a || {}), ...c.rec }; // a leader's change keeps how the bishopric set it to show
    let html = "", when = "";
    try {
      draftAnn = c.kind === "ann" ? { id: pid, rec } : a ? { id: a.id, rec: null } : null;
      actDraftHook?.(c.kind === "act" ? { id: act?.id || pid, rec } : act ? { id: act.id, rec: null } : null);
      const t = new Date(); t.setHours(12, 0, 0, 0); t.setDate(t.getDate() + ((7 - t.getDay()) % 7));
      for (let i = 0, sun = iso(t); i < 40 && !html; i++, sun = plus(sun, 7)) {
        const ctx = ctxProvider(sun);
        const on = c.kind === "ann" ? rec.from <= sun && sun <= rec.to : (ctx.activities || []).some((x) => x.title === rec.title) || (ctx.mainAnn || []).some((x) => x.title === rec.title);
        if (!on || ctx.noMeeting) continue;
        html = buildProgramHtml({ ...ctx, baseHref: new URL(".", document.baseURI).href }, { ...programSettings.opts, backAnn: true, backAct: true, backYouth: true, birthdays: false, backCouncil: false });
        when = dOf(sun).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
      }
    } catch (e) { console.warn("[preview]", e); } finally { draftAnn = null; actDraftHook?.(null); }
    if (!html) return say("With these dates it does not print on any coming Sunday.");
    note.classList.add("hidden"); box.classList.remove("hidden");
    $("#ya-prev-when").textContent = ` · the back of the program on ${when}`;
    const title = rec.title || rec.text || "";
    backOnly(frame, box, html, title);
  };
  let prevTimer = null;
  $("#ya-preview").addEventListener("click", () => { const pane = $("#ya-prev"), open = pane.classList.toggle("hidden") === false;
    $("#ya-preview").textContent = open ? "Hide preview" : "Preview";
    if (open) { drawPreview(); setTimeout(() => pane.scrollIntoView({ block: "nearest", behavior: "smooth" }), 80); } });
  const later = (e) => { if ($("#ya-prev").classList.contains("hidden") || e.target.closest?.("#ya-prev")) return; clearTimeout(prevTimer); prevTimer = setTimeout(drawPreview, 350); };
  el.addEventListener("input", later); el.addEventListener("change", later); el.addEventListener("click", (e) => { if (e.target.closest?.("button, .ya-dd")) later(e); });
}

// ---- Main announcements (2026-12-20) ----
// One thing to make sure nobody misses — "Church begins at 11:00 am in 2027", "Stake conference January 10".
// Entered once with the Sundays it runs from and through, so it repeats on every program in between.
// It prints as a black bar across the top of the BACK (2026-12-26; before that a strip on the front and/or the lead line of the list).
// The old front / back ticks are kept on saved items but no longer choose anything: either one means "print it".
//   settings/mainAnnouncements { list: [{ id, title, note, from, to, front, back }] }   (from / to = "YYYY-MM-DD", inclusive)
const mainDoc = () => doc(db, "settings", "mainAnnouncements");
// A scripture or thought for one Sunday (2026-12-26): meetings/{date}.thought = { head, text, ref, style }.
// It prints in the open space on the back, above the ward council, and only when the page still fits at full size.
// style: "q" a large quote mark (the default) · "b" an outlined box · "c" four corner marks.
export const cleanThought = (t) => (t && typeof t === "object" && String(t.text || "").trim()
  ? { head: String(t.head || "").trim().slice(0, 80), text: String(t.text).trim().slice(0, 500), ref: String(t.ref || "").trim().slice(0, 100), style: ["q", "b", "c"].includes(t.style) ? t.style : "q" } : null);
export const cleanMain = (raw) => (Array.isArray(raw) ? raw : []).filter((a) => a && a.title && /^\d{4}-\d{2}-\d{2}$/.test(a.from || "") && /^\d{4}-\d{2}-\d{2}$/.test(a.to || ""))
  .map((a) => ({ id: a.id || "", title: String(a.title), note: String(a.note || ""), from: a.from, to: a.to, front: a.front !== false, back: a.back !== false, src: String(a.src || ""), tagged: !!a.tagged, kind: String(a.kind || ""),
    // an activity as the main item: its days and times as a small schedule, and where it is (2026-12-26)
    sched: (Array.isArray(a.sched) ? a.sched : []).filter((r) => r && (r.day || r.time || r.label)).slice(0, 12).map((r) => ({ day: String(r.day || ""), time: String(r.time || ""), label: String(r.label || "") })), where: String(a.where || "") })); // src = the announcement line it was picked from (not printed twice)
export const activeMain = (list, dateISO) => cleanMain(list).filter((a) => a.from <= dateISO && dateISO <= a.to);
const mainWhere = (a) => (a.front || a.back ? "at the top of the back" : "not shown"); // never on the front (Jordan 2026-12-26)
const mdShort = (iso) => dOf(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
// open = "new" to start on a blank form, or the id of the one to change
// sources = { ann: this Sunday's announcement lines, acts: coming activities } — pick one to fill the form (2026-12-20)
export async function mainAnnDialog(dateISO, onDone, open = "", sources = {}) {
  const srcAnn = sources.ann || [], srcActs = sources.acts || [];
  const actDay = (a) => dOf(a.date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const actLong = (a) => [dOf(a.date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }), a.time ? fmtTime(a.time) : "", a.place].filter(Boolean).join(" · ");
  const sundayOnOrBefore = (iso) => { const d = dOf(iso); d.setDate(d.getDate() - d.getDay()); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  let list = [];
  try { const snap = await getDoc(mainDoc()); list = cleanMain(snap.exists() ? snap.data().list : []); } catch { /* start empty */ }
  const el = openModal(`<h3 style="margin-bottom:.2rem">Main announcements</h3>
    <p class="row-sub" style="margin:0 0 .7rem">For the one thing nobody should miss. It prints on every program from the first Sunday through the last one you set.</p>
    <div id="ma-list"></div>
    <div id="ma-form"></div>
    <div class="modal-actions"><button class="btn" id="ma-add" type="button">+ Add a main announcement</button><div class="right"><button class="btn btn-primary" id="ma-done" type="button">Done</button></div></div>`);
  const save = async (next, msg) => {
    try { await setDoc(mainDoc(), { list: next }); list = next; toast(msg); return true; } catch (err) { toast("Couldn't save: " + (err.code || err.message)); return false; }
  };
  const draw = () => {
    const today = dateISO;
    el.querySelector("#ma-list").innerHTML = list.length ? [...list].sort((a, b) => a.from.localeCompare(b.from)).map((a) => `<div class="ma-row${a.to < today ? " ma-old" : ""}">
        <div><b>${esc(a.title)}</b>${a.from <= today && today <= a.to ? ` <span class="pg-main-tag">Active</span>` : ""}${a.note ? `<div class="row-sub">${esc(a.note)}</div>` : ""}<div class="row-sub">${esc(mdShort(a.from))} – ${esc(mdShort(a.to))} · ${mainWhere(a)}${a.to < today ? " · finished" : a.from > today ? " · not started yet" : ""}</div></div>
        <div class="ma-btns"><button class="btn btn-sm" type="button" data-ma-edit="${esc(a.id)}">Change</button><button class="btn btn-sm btn-danger" type="button" data-ma-rm="${esc(a.id)}">Remove</button></div></div>`).join("")
      : `<p class="row-sub">None yet.</p>`;
  };
  const form = (a) => {
    const box = el.querySelector("#ma-form");
    let src = a?.src || "";
    const pick = srcAnn.length || srcActs.length ? `<label class="field ma-wide ma-pick"><span>Use one already in the app (optional — you can still change the wording below)</span><select id="ma-pick">
          <option value="">Type my own</option>
          ${srcAnn.length ? `<optgroup label="This Sunday's announcements">${srcAnn.map((l, i) => `<option value="n${i}">${esc(l.length > 70 ? l.slice(0, 68) + "…" : l)}</option>`).join("")}</optgroup>` : ""}
          ${srcActs.length ? `<optgroup label="Coming activities">${srcActs.map((x, i) => `<option value="a${i}">${esc(actDay(x) + " · " + x.title)}</option>`).join("")}</optgroup>` : ""}
        </select></label>` : "";
    box.innerHTML = `<div class="ma-form">
        ${pick}
        <label class="field ma-wide"><span>Headline</span><input id="ma-title" value="${esc(a?.title || "")}" placeholder="e.g. Church begins at 11:00 am in 2027" autocomplete="off"></label>
        <label class="field ma-wide"><span>Subtext (optional)</span><input id="ma-note" value="${esc(a?.note || "")}" placeholder="e.g. Starting Sunday, January 3" autocomplete="off"></label>
        <label class="field"><span>First Sunday it prints</span><input id="ma-from" type="date" value="${esc(a?.from || dateISO)}"></label>
        <label class="field"><span>Last Sunday it prints</span><input id="ma-to" type="date" value="${esc(a?.to || dateISO)}"></label>
        <div class="ma-wide row-sub">Prints at the top of the back of the program, as a large heading.</div>
        <div class="ma-wide" style="display:flex;gap:.5rem;justify-content:flex-end"><button class="btn btn-sm" type="button" id="ma-cancel">Cancel</button><button class="btn btn-sm btn-primary" type="button" id="ma-save">Save</button></div>
      </div>`;
    box.querySelector("#ma-title").focus();
    // Preview (2026-12-20): a small picture of the strip / the box with the wording typed so far; follows the typing
    const drawPrev = () => {
      const t = esc(box.querySelector("#ma-title").value.trim() || "Your headline"), n = esc(box.querySelector("#ma-note").value.trim());
      const ghost = (w) => `<div class="mp-ghost" style="width:${w}%"></div>`;
      box.querySelector("#ma-prev-front").innerHTML = `<div class="ma-paper"><div class="mp-ward">${esc(programSettings.wardName || "Ward")}</div>
          <div class="mp-strip"><b>${t}</b>${n ? `<span>${n}</span>` : ""}</div><div class="mp-sm">Sacrament Meeting</div><div class="mp-date">${esc(dOf(box.querySelector("#ma-from").value || dateISO).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }))}</div>${ghost(86)}${ghost(60)}${ghost(86)}</div><div class="row-sub">Front of the program, just above “Sacrament Meeting”</div>`;
      box.querySelector("#ma-prev-back").innerHTML = `<div class="ma-paper"><div class="mp-h"><span>Announcements</span></div>
          <div class="mp-lead"><b>${t}</b>${n ? `<span>${n}</span>` : ""}</div>${ghost(92)}${ghost(74)}</div><div class="row-sub">Leads the Announcements — on the back when they print there, otherwise at the bottom of the front</div>`;
    };
    box.querySelectorAll("[data-ma-prev]").forEach((b) => b.addEventListener("click", () => {
      const pv = box.querySelector("#ma-prev-" + b.dataset.maPrev);
      drawPrev();
      b.textContent = pv.classList.toggle("hidden") ? "Preview" : "Hide preview";
    }));
    ["#ma-title", "#ma-note", "#ma-from"].forEach((id) => box.querySelector(id).addEventListener("input", drawPrev));
    const toStart = box.querySelector("#ma-to").value; let toAuto = false; // the last Sunday an activity pick set, undone when the pick changes
    box.querySelector("#ma-pick")?.addEventListener("change", (e) => {
      const v = e.target.value, set = (id, val) => { box.querySelector(id).value = val; };
      if (toAuto) { set("#ma-to", toStart); toAuto = false; }
      if (!v) { src = ""; return; } // back to typing my own: what is typed stays
      if (v[0] === "n") {
        const line = srcAnn[+v.slice(1)] || "";
        const cut = line.match(/^(.{4,}?)\s+[—–-]\s+(.+)$/); // "Headline — the rest" splits onto the two lines
        set("#ma-title", cut ? cut[1] : line); set("#ma-note", cut ? cut[2] : "");
        src = line;
      } else {
        const x = srcActs[+v.slice(1)];
        if (!x) return;
        set("#ma-title", x.title); set("#ma-note", actLong(x));
        const last = sundayOnOrBefore(x.date), from = box.querySelector("#ma-from").value || dateISO;
        set("#ma-to", last < from ? from : last); toAuto = true; // runs through the last Sunday before the activity
        src = "";
      }
      drawPrev();
    });
    box.querySelector("#ma-cancel").addEventListener("click", () => { box.innerHTML = ""; });
    box.querySelector("#ma-save").addEventListener("click", async () => {
      const v = (id) => box.querySelector(id).value.replace(/\s+/g, " ").trim();
      const rec = { id: a?.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: v("#ma-title"), note: v("#ma-note"), from: box.querySelector("#ma-from").value, to: box.querySelector("#ma-to").value, front: false, back: true, src };
      if (!rec.title) return toast("Type the headline");
      if (!rec.from || !rec.to) return toast("Pick when to start showing it and when to show it until");
      if (rec.to < rec.from) return toast("“Show until” is before “Start showing”");
      if (await save(a ? list.map((x) => (x.id === a.id ? rec : x)) : [...list, rec], "Saved")) { box.innerHTML = ""; draw(); }
    });
  };
  el.querySelector("#ma-list").addEventListener("click", async (e) => {
    const ed = e.target.closest("[data-ma-edit]"), rm = e.target.closest("[data-ma-rm]");
    if (ed) form(list.find((x) => x.id === ed.dataset.maEdit));
    if (rm && confirm("Remove this main announcement from every program?")) { if (await save(list.filter((x) => x.id !== rm.dataset.maRm), "Removed")) { el.querySelector("#ma-form").innerHTML = ""; draw(); } }
  });
  el.querySelector("#ma-add").addEventListener("click", () => form(null));
  el.querySelector("#ma-done").addEventListener("click", onDone);
  draw();
  if (open === "new") form(null);
  else if (open && list.some((a) => a.id === open)) form(list.find((a) => a.id === open));
}

// ---- Choosing the picture for one Sunday (its own window since 2026-12-20: the Program window shows only the
// picture in use and a button, so sixty-odd tiles don't crowd it) ----
// onDone(logo) is called with the picture now set for that Sunday ("" = the usual logo).
function pickPictureDialog(ctx, current, onDone) {
  let pic = current, pics = [];
  const usual = programSettings.logo || DEFAULT_LOGO;
  const el = openModal(`
    <h3 style="margin-bottom:.2rem">Picture at the top <span class="row-sub">· ${esc(ctx.fmtDate(ctx.date))}</span></h3>
    <p class="row-sub" style="margin:0 0 .6rem">Click a picture to use it on this Sunday's program only. Every other Sunday keeps the usual logo.</p>
    <div class="pg-pics" id="pg-pics"></div>
    <div class="modal-actions"><span></span><div class="right"><button class="btn" id="pp-back" type="button">Back</button></div></div>`);
  el.classList.add("modal-wide");
  const again = () => pickPictureDialog(ctx, pic, onDone);
  const drawPics = () => {
    const tile = (data, label, id) => `<div class="pg-pic-tile${(data || "") === pic ? " on" : ""}" data-pick="${id}" title="${esc(label)}"><img src="${esc(data || usual)}" alt="">${id && id !== "_own" ? `<button type="button" class="pg-pic-x" data-rm="${id}" title="Remove from the pictures to choose from">✕</button>` : ""}<span>${esc(label)}</span></div>`;
    const own = pic && !pics.some((p) => p.data === pic) ? tile(pic, "This Sunday's", "_own") : ""; // set before the library existed, or since removed from it
    el.querySelector("#pg-pics").innerHTML = tile("", "Usual logo", "") + own + pics.map((p) => tile(p.data, p.name || "Picture", p.id)).join("")
      + `<div class="pg-pic-tile pg-pic-add" data-browse="1" title="Choose from the Church's pictures of Jesus Christ"><b>🖼</b><span>Church pictures…</span></div>`
      + `<label class="pg-pic-tile pg-pic-add" title="Add a picture of your own to choose from"><input type="file" id="pg-pic-file" accept="image/*" hidden><b>＋</b><span>Add your own…</span></label>`;
  };
  const setPic = async (next) => {
    try {
      await setDoc(doc(db, "meetings", ctx.date), { logo: next }, { merge: true });
      pic = next;
      if (ctx.m?.shareToken) publishProgram(ctx.m.shareToken, { ...ctx.m, logo: pic }, ctx).catch(() => {}); // the shared copy follows
      toast(pic ? "Picture set for this Sunday" : "Back to the usual logo");
      return true;
    } catch (err) { toast("Couldn't save the picture: " + (err.code || err.message)); return false; }
  };
  drawPics();
  loadPics().then((l) => { pics = l; drawPics(); }).catch(() => {});
  el.querySelector("#pp-back").addEventListener("click", () => onDone(pic));
  el.querySelector("#pg-pics").addEventListener("click", async (e) => {
    const rm = e.target.closest("[data-rm]");
    if (rm) {
      e.stopPropagation(); e.preventDefault();
      const p = pics.find((x) => x.id === rm.dataset.rm);
      if (!p || !confirm(`Remove “${p.name || "this picture"}” from the pictures to choose from? Programs already using it keep it.`)) return;
      try { await removePic(p.id, pics); pics = pics.filter((x) => x.id !== p.id); drawPics(); toast("Removed"); } catch (err) { toast("Couldn't remove: " + (err.code || err.message)); }
      return;
    }
    if (e.target.closest("[data-browse]")) { browseChurchPics(pics, again); return; }
    const t = e.target.closest("[data-pick]");
    if (!t) return;
    const id = t.dataset.pick;
    if (id === "_own") return onDone(pic);
    const next = id ? (pics.find((p) => p.id === id)?.data || "") : "";
    if (next === pic || await setPic(next)) onDone(pic); // picked: straight back to the Program window
  });
  el.querySelector("#pg-pics").addEventListener("change", async (e) => {
    if (e.target.id !== "pg-pic-file") return;
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    let data;
    try { data = await shrinkImage(f, 900); } catch { return toast("Couldn't read that image"); }
    try {
      const name = f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim().slice(0, 40);
      pics = [...pics, await addPic(name, data, pics)];
    } catch (err) { toast("Couldn't keep it with the pictures: " + (err.code || err.message)); } // still usable for this Sunday
    if (await setPic(data)) onDone(pic);
  });
}

// ---- Church pictures (2026-12-20): about sixty paintings of Jesus Christ from the Church's media library.
// Tick the ones to keep; they join the pictures to choose from. A Church picture is kept as a link to the
// Church's own copy (its server doesn't let another site copy the file), so it needs that server to print.
function browseChurchPics(current, onDone) {
  const have = new Set(current.map((p) => p.data));
  const picked = new Set();
  const el = openModal(`
    <h3 style="margin-bottom:.2rem">Church pictures <span class="row-sub">· Jesus Christ</span></h3>
    <p class="row-sub" style="margin:0 0 .6rem">From the Church's media library. Tick the ones you want to be able to pick for a program. They print in black and white on a black-and-white printer.</p>
    <input class="src-in" id="cp-find" placeholder="Find by title…" autocomplete="off" style="margin-bottom:.6rem">
    <div class="cp-grid" id="cp-grid">${CHURCH_PICS.map(([id, title]) => {
      const got = have.has(churchPicUrl(id, 900));
      return `<div class="cp-tile${got ? " cp-have" : ""}" data-id="${id}" data-t="${esc(title.toLowerCase())}" title="${esc(title)}"><img loading="lazy" src="${churchPicUrl(id, 240)}" alt=""><span class="cp-check">${got ? "added" : "✓"}</span><span class="cp-t">${esc(title)}</span></div>`;
    }).join("")}</div>
    <div class="modal-actions"><span class="row-sub" id="cp-sum">Nothing ticked yet.</span><div class="right"><button class="btn" id="cp-back" type="button">Back</button><button class="btn btn-primary" id="cp-add" type="button" disabled>Add</button></div></div>`);
  el.classList.add("modal-wide", "cp-modal");
  const sum = () => {
    el.querySelector("#cp-sum").textContent = picked.size ? `${picked.size} ticked` : "Nothing ticked yet.";
    const b = el.querySelector("#cp-add"); b.disabled = !picked.size; b.textContent = picked.size ? `Add ${picked.size} picture${picked.size === 1 ? "" : "s"}` : "Add";
  };
  el.querySelector("#cp-grid").addEventListener("click", (e) => {
    const t = e.target.closest(".cp-tile");
    if (!t || t.classList.contains("cp-have")) return;
    const on = !picked.has(t.dataset.id);
    if (on) picked.add(t.dataset.id); else picked.delete(t.dataset.id);
    t.classList.toggle("cp-sel", on);
    sum();
  });
  el.querySelector("#cp-find").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    el.querySelectorAll(".cp-tile").forEach((t) => t.classList.toggle("hidden", !!q && !t.dataset.t.includes(q)));
  });
  el.querySelector("#cp-back").addEventListener("click", onDone);
  el.querySelector("#cp-add").addEventListener("click", async () => {
    const btn = el.querySelector("#cp-add");
    btn.disabled = true;
    let list = current, done = 0;
    try {
      for (const [id, title] of CHURCH_PICS) {
        if (!picked.has(id)) continue;
        btn.textContent = `Adding ${done + 1} of ${picked.size}…`;
        list = [...list, await addPic(title.slice(0, 60), churchPicUrl(id, 900), list)];
        done++;
      }
      toast(`${done} picture${done === 1 ? "" : "s"} added`);
    } catch (err) { toast(`${done} added, then it stopped: ` + (err.code || err.message)); }
    onDone();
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
    if (["openingHymn", "sacramentHymn", "intermediateHymn", "closingHymn"].includes(k)) { out.num = it.num || ""; out.title = it.title || ""; if (it.verses) out.verses = it.verses; }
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
    presiding: m.presiding || ctx.presidingDefault || "", conducting: m.conducting || ctx.conductingDefault || "", chorister: m.chorister || "", organist: m.organist || "",
    prelude: { who: m.prelude?.who || "", song: m.prelude?.song || "" },
    items,
    settings: { wardName: programSettings.wardName, stakeName: programSettings.stakeName, logo: m.logo || programSettings.logo || "", opts: { footer: programSettings.opts?.footer || "" } }, // m.logo = a picture for this Sunday only
    labels: ctx.labels || {},
    wardAnn: [...(ctx.wardAnn || [])], // the ward's announcements that run across Sundays
    mainAnn: cleanMain(ctx.mainAnn).map((a) => ({ title: a.title, note: a.note, from: a.from, to: a.to, front: a.front, back: a.back, sched: a.sched, where: a.where })), // the shared copy shows the main announcement too
    publishedAt: new Date().toISOString(),
  };
}
export const publicLink = (token) => `${location.origin}${location.pathname.replace(/[^/]*$/, "")}program.html?p=${token}`;
// The hymn-words code on the printed program (2026-12-26) carries this short address; p.html forwards it to program.html.
// Short on purpose: 48 characters keep the code at 29 squares a side, so it still reads at half an inch.
export const qrLink = (token) => `${location.origin}${location.pathname.replace(/[^/]*$/, "")}p?${token}`;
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
const annLines = (m) => ((m?.items || []).find((it) => it.kind === "announcements")?.text || "").split("\n").map((x) => x.trim()).filter(Boolean);
// The back (2026-12-20): announcements, coming activities, the week's birthdays, the ward council with phone
// numbers — whichever of them are ticked and have something to print. The same on both halves, so it lines up
// whichever way the sheet is flipped. Printed program only; the shared online copy never carries it.
// A line drawing of the St. George Temple's east front (drawn for this app from a photograph; Jordan picked this
// one of five, 2026-12-20): stepped battlements, arched and round windows, the two staircases, the three-stage tower.
const TEMPLE_SVG = `<svg class="bk-temple-i" viewBox="0 0 100 118" fill="none" stroke="#111" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 114h92"/><path d="M12 114l4-60h22M62 54h22l4 60"/><path d="M16 54v-4h3v4"/><path d="M22.5 54v-4h3v4"/><path d="M29 54v-4h3v4"/><path d="M35 54v-4h3v4"/><path d="M62 54v-4h3v4"/><path d="M68.5 54v-4h3v4"/><path d="M75 54v-4h3v4"/><path d="M81 54v-4h3v4"/><path d="M38 114V54M62 114V54M38 54h24"/><path d="M15 80h70M16.5 58h21.5M62 58h21.5"/><circle cx="22.5" cy="62.5" r="1.8"/><circle cx="31.5" cy="62.5" r="1.8"/><circle cx="68.5" cy="62.5" r="1.8"/><circle cx="77.5" cy="62.5" r="1.8"/><path d="M20.3 77V69.2a2.2 2.2 0 0 1 4.4 0V77z"/><path d="M29.3 77V69.2a2.2 2.2 0 0 1 4.4 0V77z"/><path d="M66.3 77V69.2a2.2 2.2 0 0 1 4.4 0V77z"/><path d="M75.3 77V69.2a2.2 2.2 0 0 1 4.4 0V77z"/><path d="M46.5 77V61.5a3.5 3.5 0 0 1 7 0V77z"/><path d="M50 58.5V77M46.5 68h7"/><path d="M46.5 104V87.5a3.5 3.5 0 0 1 7 0V104z"/><path d="M50 84.5V104M46.5 94h7"/><path d="M19.8 98V88.2a2.2 2.2 0 0 1 4.4 0V98z"/><path d="M75.8 98V88.2a2.2 2.2 0 0 1 4.4 0V98z"/><circle cx="31.5" cy="86" r="1.8"/><circle cx="68.5" cy="86" r="1.8"/><path d="M28.8 104V94.7a2.7 2.7 0 0 1 5.4 0V104z"/><path d="M65.8 104V94.7a2.7 2.7 0 0 1 5.4 0V104z"/><path d="M28 104h7l4 10H21zM24.5 109h13M65 104h7l7 10H61zM62.5 109h13"/><path d="M44 114v-4a6 3 0 0 1 12 0v4"/><path d="M38 54V37h24v17"/><path d="M36 37h28"/><path d="M41 52V43.5a2.5 2.5 0 0 1 5 0V52z"/><path d="M47.5 52V43.5a2.5 2.5 0 0 1 5 0V52z"/><path d="M54 52V43.5a2.5 2.5 0 0 1 5 0V52z"/><path d="M39 37v-4h22v4M39 35h22M43 33v4M47 33v4M53 33v4M57 33v4"/><path d="M43 33V20h14v13"/><path d="M41 20h18"/><path d="M47 33V20M53 33V20"/><path d="M44.5 29v-4M49 29v-4h2v4M55.5 29v-4"/><path d="M46 20v-8h8v8"/><path d="M45 12h10"/><path d="M46 12a4 5 0 0 1 8 0"/><path d="M50 7V1.5"/><circle cx="50" cy="2.2" r="1" fill="#111" stroke="none"/></svg>`;
// always printed in the temple day box, in italics (Jordan, 2026-12-21)
const TEMPLE_RESERVE = "Please reserve your own appointment online. If you need assistance reserving an appointment or attending, please ask your minister, the Elders Quorum or the Relief Society.";
// Several days or times (a stake conference): each one on its own line, the day and time in bold (Jordan, 2026-12-26;
// they had run together in one sentence).
const sessParts = (ss) => { const oneDay = ss.every((x) => x.date === ss[0].date);
  return ss.map((x) => ({ when: [oneDay ? "" : dOf(x.date).toLocaleDateString("en-US", { weekday: "short" }), x.time ? fmtTime(x.time) : ""].filter(Boolean).join(" "), label: x.label || "" })); };
const sessLines = (ss, tag, cls) => sessParts(ss).map((p) => `<${tag} class="${cls}"><b>${esc(p.when)}</b>${p.when && p.label ? " · " : ""}${esc(p.label)}</${tag}>`).join("");
function backPage({ ann, acts, weeks, council, mainBar = "", youth = [], annBanners = [], thought = "" }) {
  const sec = (title, sub, body) => `<div class="bk-s${title === "Ward Council" ? " bk-s-council" : ""}"><div class="bk-h"><span>${esc(title)}</span></div>${sub ? `<div class="bk-sub">${esc(sub)}</div>` : ""}${body}</div>`;
  const day = (iso) => dOf(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const parts = [];
  // Two highlights lead the page (2026-12-20, wireframe B): a ward activity marked as a banner on the Activities
  // page, and the next ward temple day in a box with a small drawing of the St. George Temple.
  const when = (a) => (a.sessions?.length ? `${sessionSpan(a.sessions, true)} · ${sessionLabels(a.sessions).join(", ")}`
    : dOf(a.date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) + (a.time ? " · " + fmtTime(a.time) : ""));
  // Up to three banners (Jordan, 2026-12-21; the soonest first): one is the full-width banner; two sit side by side; with
  // three the first is the full-width one with its extra line and the second and third are squares under it without theirs.
  // An announcement with no date can be a banner too: it ranks by the day it stops showing.
  const actBanners = acts.filter((a) => a.feature === "activity");
  const banners = [...actBanners.map((a) => ({ ...a, bkey: a.date, src: a })), ...annBanners.map((b) => ({ ann: true, org: b.org, title: b.title, note: b.sub || "", place: "", bkey: b.to }))]
    .sort((x, y) => x.bkey.localeCompare(y.bkey)).slice(0, BANNER_MAX), banner = banners[0], temple = acts.find((a) => a.feature === "temple");
  const whenShort = (a) => (a.sessions?.length ? sessionSpan(a.sessions, true) : dOf(a.date).toLocaleDateString("en-US", { weekday: "short", month: "long", day: "numeric" }) + (a.time ? " · " + fmtTime(a.time) : ""));
  // the small line over a banner's title: the organization's name; "Ward Activity" only when the item is ticked as a
  // ward activity (Jordan, 2026-12-27: his stake conference banner said "Ward Activity"); otherwise no line at all
  const kicker = (a) => (a.org && a.org !== "Ward" ? a.org : a.ann ? "Announcement" : a.wardActivity ? "Ward Activity" : "");
  const kick = (a) => (kicker(a) ? `<div class="bk-ban-k">${esc(kicker(a))}</div>` : "");
  const bigBan = (a) => `<div class="bk-ban">${kick(a)}<div class="bk-ban-t">${esc(a.title)}</div>${a.ann ? "" : a.sessions?.length > 1 ? `<div class="bk-ban-w">${esc(sessionSpan(a.sessions, true))}</div><div class="bk-ban-ss">${sessLines(a.sessions, "div", "bk-ban-s")}</div>` : `<div class="bk-ban-w">${esc(when(a))}</div>`}${a.place || a.note ? `<div class="bk-ban-n">${esc([a.place, a.note].filter(Boolean).join(" · "))}</div>` : ""}</div>`;
  const square = (a, extra) => `<div class="bk-ban">${kick(a)}<div class="bk-ban-t">${esc(a.title)}</div>${a.ann ? "" : `<div class="bk-ban-w">${esc(whenShort(a))}</div>`}${extra && (a.place || (a.ann && a.note)) ? `<div class="bk-ban-n">${esc(a.place || a.note)}</div>` : ""}</div>`;
  const bannerHtml = banners.length === 1 ? bigBan(banner) : banners.length === 2 ? `<div class="bk-ban2">${banners.map((a) => square(a, true)).join("")}</div>`
    : banners.length === 3 ? `${bigBan(banner)}<div class="bk-ban2">${banners.slice(1).map((a) => square(a, false)).join("")}</div>` : "";
  // Something shown in a banner or in the temple box is not printed again under On the Calendar (Jordan, 2026-12-26: his
  // stake conference banner was "on the program twice"; from 2026-12-20 it had stayed in the list as well). A banner that
  // did not fit in the top three still prints in the list on the Sundays it normally would.
  const onTop = new Set(banners.map((b) => b.src).filter(Boolean));
  acts = acts.filter((a) => !onTop.has(a) && a !== temple && (!actBanners.includes(a) || a.inWindow));
  if (banner || temple) parts.push(`<div class="bk-s bk-feat">
      ${bannerHtml}
      ${temple ? `<div class="bk-temple">${TEMPLE_SVG}<div class="bk-temple-x"><div class="bk-temple-h">${esc(temple.title || "Ward Temple Day")}</div><div class="bk-temple-w">${esc(when(temple))}</div>${temple.place || temple.note ? `<div class="bk-temple-n">${esc([temple.place, temple.note].filter(Boolean).join(" · "))}</div>` : ""}${temple.youthBap ? `<div class="bk-temple-y">Youth baptisms: ${esc(dOf(temple.youthBap.date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) + (temple.youthBap.time ? " · " + fmtTime(temple.youthBap.time) : ""))}</div>` : ""}<div class="bk-temple-r">${esc(TEMPLE_RESERVE)}</div></div></div>` : ""}
    </div>`);
  // Relief Society, Elders Quorum and Primary lines join the one Announcements list, each led by a small tag
  // (Jordan picked the combined, tagged layout 2026-12-20). The Youth keep their own box — more will go in it.
  // organization names are spelled out on the program (Jordan, 2026-12-20; were RS / EQ / YW / YM)
  const tagOf = { "Relief Society": "Relief Society", "Elders Quorum": "Elders Quorum", "Primary": "Primary" };
  const genTag = { ...tagOf, "Young Women": "Young Women", "Young Men": "Young Men", "Youth": "Youth" };
  // a youth one goes in the Youth box when its box is ticked, otherwise with the general ones like any other organization's
  const inBox = (y) => YOUTH_ORGS.includes(y.org) && y.box !== false;
  const taggedLines = ANN_ORGS.flatMap((o) => youth.filter((y) => y.org === o && !inBox(y)).map((y) => `<div><span class="bk-tag">${genTag[o]}</span>${esc(annLine(y))}</div>`)).join("");
  // Two headings (wireframe 1, Jordan 2026-12-20): "Announcements" — the plain ones, as bullets — then
  // "On the Calendar" — the things with a date, the date in a column on the left (was "Coming Up").
  const actTag = (o) => genTag[o] || "";
  const calRows = acts.map((a) => { const t = actTag(a.org || ""), org = !t && a.org && a.org !== "Ward" ? a.org : "";
    const ss = a.sessions?.length ? a.sessions : null; // several sessions: the days in the date column, each session on a line under the name
    return `<div class="bk-cal"><div class="bk-cal-d">${ss ? esc(sessionSpan(ss)) : `${esc(day(a.date))}${a.time ? `<span>${esc(fmtTime(a.time))}</span>` : ""}`}</div><div class="bk-cal-w">${t ? `<span class="bk-tag">${t}</span>` : ""}<b>${esc(a.title)}</b>${ss ? sessLines(ss, "span", "bk-cal-s") : ""}${org || a.place || a.note ? `<span>${esc([org, a.place, a.note].filter(Boolean).join(" · "))}</span>` : ""}</div></div>`; }).join("");
  const notices = `${ann.length ? `<div class="bk-ann">${ann.map((l) => `<div>${esc(l)}</div>`).join("")}</div>` : ""}${taggedLines ? `<div class="bk-ann bk-tagged">${taggedLines}</div>` : ""}`;
  if (notices) parts.push(sec("Announcements", "", notices));
  if (calRows) parts.push(sec("On the Calendar", "", calRows));
  const youthTag = { "Young Women": "Young Women", "Young Men": "Young Men" }; // inside the Youth box, a line for just one of the two says which
  const youthLines = youth.filter(inBox);
  if (youthLines.length) parts.push(`<div class="bk-s bk-orgs"><div class="bk-org"><div class="bk-org-h">Youth</div><div class="bk-ann">${youthLines.map((y) => `<div>${youthTag[y.org] ? `<span class="bk-tag">${youthTag[y.org]}</span>` : ""}${esc(annLine(y))}</div>`).join("")}</div></div></div>`);
  const withDays = weeks.filter((w) => w.days.length);
  if (withDays.length) {
    // one running paragraph — "Jan 17 Name, Name · Jan 18 Name · …" — not a row for each day: a full week of
    // birthdays has to leave room for everything else on the back (Jordan, 2026-12-20)
    const md = (iso) => dOf(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    // When the page has room, a row for each date with its names after it; when that would push anything else to shrink
    // or be cut, the running paragraph instead. Both are printed here and the page's own fit step shows one (2026-12-26).
    const rowsOf = (w) => w.days.map((dy) => `<div class="bk-bd-row"><span class="bk-bd-d">${esc(md(dy.date))}</span><span class="bk-bd-n">${dy.names.map(esc).join(", ")}</span></div>`).join("");
    const run = (w) => w.days.map((dy) => `<span class="bk-bd-i"><span class="bk-bd-d">${esc(md(dy.date))}</span> ${dy.names.map(esc).join(", ")}</span>`).join(`<span class="bk-bd-sep"> · </span>`);
    parts.push(sec("Happy Birthday", "", withDays.map((w) => `${w.extra ? `<div class="bk-why">${esc(rangeLabel(w.from, w.to))} — ${esc((w.why || "no sacrament meeting") + " on " + dOf(w.from).toLocaleDateString("en-US", { month: "long", day: "numeric" }))}</div>` : ""}
      <div class="bk-bd bk-bd-run">${run(w)}</div><div class="bk-bd bk-bd-rows">${rowsOf(w)}</div>`).join("")));
  }
  if (thought) parts.push(thought); // in the open space above the ward council; the page's fit step leaves it off when there is no room
  // the ward council always sits at the very bottom of the back, whatever else is above it (Jordan, 2026-12-20)
  if (council.length) parts.push(sec("Ward Council", "", council.map((c, i) => `<div class="bk-c" data-i="${i}" data-p="${Number(c.prio) || 7}"><div class="r"><span class="l">${c.title ? `${esc(c.title)}: ` : ""}<b>${esc(c.name)}</b></span>${c.phone ? `<span class="dots"></span><span class="v">${esc(c.phone)}</span>` : ""}</div></div>`).join("") /* one line each: "Bishop: Name … phone" (Jordan, 2026-12-20) */));
  // the main announcement: a black bar across the top of the back (the look it had on the front; Jordan 2026-12-26)
  return parts.length || mainBar ? `<div class="prog back"><div class="bk">${mainBar ? `<div class="main-bk">${mainBar}</div>` : ""}${parts.join("")}</div></div>` : "";
}

// Text size (Jordan, 2026-12-27): opts.textPlus (−1 … +1.5 points, in half points) is added to every type size on the
// printed page. The page still fits itself afterwards, so on a full Sunday bigger text can be shrunk back again.
export const textPlusOf = (v) => Math.max(-1, Math.min(1.5, Math.round((Number(v) || 0) * 2) / 2));
export function buildProgramHtml(ctx, opts = {}) {
  const html = buildProgramHtml0(ctx, opts), d = opts.online ? 0 : textPlusOf(opts.textPlus);
  return d ? html.replace(/<style>[\s\S]*?<\/style>/, (css) => css.replace(/(font-size:\s*(?:calc\()?)(\d+(?:\.\d+)?)pt/g, (m, a, n) => `${a}${+(Number(n) + d).toFixed(2)}pt`)) : html;
}
function buildProgramHtml0(ctx, opts = {}) {
  const o = { footer: "", ...opts }; // the back's parts print only when asked for (the Program window passes them; the shared online copy does not)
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
  // online, a hymn's title is a link to its words (opts.hymnLink: number → address, or "")
  const hymnLines = (label, it) => { const url = opts.hymnLink ? opts.hymnLink(it.num) : "", vs = esc(versesLabel(it.verses));
    const title = it.title ? `“${esc(it.title)}”` : (it.num ? "" : "—");
    return url ? centred(label + (it.num ? ` #${esc(it.num)}` : ""), `<a class="hy" href="${esc(url)}" target="_blank" rel="noopener">${title || "Lyrics"}</a>`, `${vs ? vs + " · " : ""}<a class="hy-w" href="${esc(url)}" target="_blank" rel="noopener">Lyrics ›</a>`)
      : centred(label + (it.num ? ` #${esc(it.num)}` : ""), title, vs); };
  const babies = (m.items || []).filter((it) => it.kind === "babyBlessing" && (it.name || it.by));
  const babyLines = () => babies.map((b) => centred(babies.length > 1 ? "Baby Blessing" : "Baby Blessing", `<b>${esc(b.name || "—")}</b>`, b.by ? `by ${esc(b.by)}` : "")).join("");
  // the ward's own announcement lines: the ones entered once for a run of Sundays (Announcements page), then any
  // typed on this Sunday alone the old way
  const wardLines = [...(ctx.wardAnn || m.wardAnn || []), ...annLines(m)].map((x) => String(x).trim()).filter(Boolean);
  let announcements = "";
  // Main announcements for this Sunday: a black bar at the top of the BACK. Nothing about announcements prints on the
  // front any more (Jordan 2026-12-26). The shared online copy has no back, so it keeps the bar and the list (opts.online).
  const online = opts.online === true;
  const main = cleanMain(ctx.mainAnn || m.mainAnn).filter((a) => a.front || a.back);
  const boxed = new Set(main.filter((a) => a.src).map((a) => a.src)); // lines already printed in the bar: not repeated in the list

  { const lines = wardLines.filter((x) => !boxed.has(x)); if (lines.length) announcements = lines.map((l) => `<div>• ${esc(l)}</div>`).join(""); }
  (m.items || []).forEach((it) => {
    const k = it.kind;
    if (k === "announcements") return; // built below, from every source at once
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
  const conducting = m.conducting || ctx.conductingDefault || "—"; // nobody picked: the month's turn in the conducting rotation
  const same = presiding !== "—" && presiding.trim().toLowerCase() === conducting.trim().toLowerCase();
  const officers = (same
      ? leader("Presiding & Conducting", esc(presiding)) // same person: one line, like the other officers (2026-12-20; was a centred pair of lines)
      : leader("Presiding", esc(presiding)) + leader("Conducting", esc(conducting)))                                            // always shown; blank presiding = the bishop
    + [m.chorister ? ["Music Conductor", m.chorister] : null, m.organist ? ["Organist", m.organist] : null]
        .filter(Boolean).map(([l, v]) => leader(l, esc(v))).join("");

  const mainBody = (a) => (a.sched?.length
    ? `<div class="main-s">${a.sched.map((r) => `<b>${esc(r.day)}</b><b>${esc(r.time)}</b><span>${esc(r.label)}</span>`).join("")}</div>${a.where ? `<div class="main-w"><i>Where</i>${esc(a.where)}</div>` : ""}`
    : a.note ? `<div class="main-d-n">${esc(a.note).replace(/\n/g, "<br>")}</div>` : "");
  const mainBar = main.map((a) => `<div class="main-d"><div class="main-d-t">${esc(a.title)}</div>${mainBody(a)}</div>`).join("");
  const th = cleanThought(m.thought);
  const back = backPage({
    thought: th ? `<div class="bk-s bk-th th-${th.style}">${th.head ? `<div class="bk-th-h">${esc(th.head)}</div>` : ""}<div class="bk-th-m">${esc(th.text)}</div>${th.ref ? `<div class="bk-th-r">${esc(th.ref)}</div>` : ""}</div>` : "",
    mainBar: o.backAnn === true ? mainBar : "",
    ann: o.backAnn === true ? wardLines.filter((l) => !boxed.has(l)) : [],
    youth: o.backYouth === true ? cleanYouth(ctx.youth) : [],
    // an activity that is the main item (the black bar) is not printed again as a banner or under On the Calendar
    acts: o.backAct === true ? (ctx.activities || []).filter((a) => !(o.backAnn === true && main.some((x) => x.kind === "act" && x.id && x.id === a.id))) : [],
    annBanners: o.backAnn === true ? (ctx.bannerAnn || []) : [],
    weeks: o.birthdays === true ? (ctx.birthdays || []) : [],
    council: o.backCouncil === true ? (ctx.council || []) : [],
  });
  if (!online) announcements = ""; // print: announcements are on the back or nowhere
  const mainStrip = online ? mainBar : "";
  // the hymn-words code (2026-12-26): a half-inch code at the bottom of the front that opens this program online
  const qr = opts.qrUrl ? `<div class="qrs-gap"></div><div class="qrs">${qrSvg(opts.qrUrl, { size: ".5in" })}<div class="qrs-t"><b>Hymn lyrics on your phone</b><span>Scan once. Tap a hymn to see its lyrics.</span></div></div>` : "";

  const program = `
    <div class="prog"><div class="inner">
      <div class="top">
        <img class="logo" src="${esc(logoSrc)}" alt="">
        <div class="ward">${esc(s.wardName || "")}</div>
        <div class="stake">${esc(s.stakeName || "")}</div>
      </div>
      ${mainStrip /* above the meeting's own heading: "Sacrament Meeting" + the date lead the agenda (Jordan, 2026-12-20) */}
      <div class="title${mainStrip ? " title-after-main" : ""}">Sacrament Meeting</div>
      <div class="date">${esc(ctx.fmtDate(ctx.date))}</div>
      ${"" /* the Sunday's theme is not printed (Jordan, 2026-12-20); it stays on the card in the app */}
      <div class="rule"></div><div class="officers${same ? " officers-same" : ""}">${officers}</div><div class="rule"></div>
      <div class="rows">${rows.join("")}</div>
      ${announcements ? `<div class="ann"><div class="ann-h">Announcements</div>${announcements}</div>` : ""}
      ${o.footer ? `<div class="foot">${esc(o.footer)}</div>` : ""}
      ${qr}
    </div></div>`;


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
  /* the back: announcements, activities, birthdays, ward council */
  .back { padding-top: .5in; text-align: left; }
  .bk { height: 100%; display: flex; flex-direction: column; }
  .bk-s { flex: none; }
  .bk-s + .bk-s { margin-top: .26in; }
  /* main announcement: D = black strip across the front above the meeting heading; C = the bold lead line of the announcements list (a black bar down its left edge) */
  .main-d { background: #111; color: #fff; margin: calc(.16in * var(--head)) -.4in 0; padding: .075in .3in .085in; text-align: center; }
  .title.title-after-main { margin-top: calc(.13in * var(--head)); }
  .main-d + .main-d { margin-top: .03in; }
  .back .main-bk { margin: 0 -.4in .17in; }
  /* On paper the main announcement has no solid black (Jordan picked wireframe C, 2026-12-26, to save ink): a large bold
     heading between two heavy rules, its lines in ordinary black type. The online copy keeps the black bar. */
  .back .main-d { margin: 0; background: none; color: #111; padding: .08in .3in .1in; border-top: 3px solid #111; border-bottom: 3px solid #111; }
  .back .main-d + .main-d { border-top: 0; }
  .back .main-d-t { font-size: 15pt; } .back .main-d-n { font-size: 10pt; line-height: 1.35; margin-top: .03in; }
  /* an activity as the main item: a small schedule (day | time | what) and a "Where" line */
  .main-s { display: grid; grid-template-columns: auto auto auto; gap: .02in .14in; width: max-content; max-width: 100%; margin: .05in auto 0; text-align: left; font-size: 10.5pt; line-height: 1.35; }
  .main-s b { font-weight: 700; white-space: nowrap; } .main-s span:empty { display: block; }
  .main-w { margin: .07in auto 0; padding-top: .05in; border-top: 1px solid rgba(128,128,128,.55); font-size: 10pt; }
  .main-w i { font-size: 8pt; font-style: normal; letter-spacing: .08em; text-transform: uppercase; opacity: .75; margin-right: .08in; }
  /* the hymn-words code at the foot of the front; online, a hymn title links to its words */
  .qrs-gap { flex: none; height: .12in; }
  .qrs { display: flex; align-items: center; justify-content: center; gap: .11in; text-align: left; border-top: 1px solid #d4d4d4; padding-top: .1in; }
  .inner:not(:has(.ann)):not(:has(.foot)) .qrs-gap { margin-top: auto; }
  .qrs svg { flex: none; display: block; } .qrs-t b { display: block; font-size: 10pt; } .qrs-t span { font-size: 8.5pt; color: #333; }
  a.hy { color: #1f4e79; text-decoration: underline; font-weight: 700; } a.hy-w { color: #1f4e79; text-decoration: none; border: 1px solid #9db7d3; border-radius: 99px; padding: 0 .5em; font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; font-size: 8pt; font-weight: 600; }
  .main-d-t { font-size: 12.5pt; font-weight: 700; line-height: 1.2; }
  .main-d-n { font-size: 9.5pt; margin-top: .015in; }
  .main-l { border-left: 4px solid #111; padding: .01in 0 .02in .1in; margin: 0 0 .07in; text-align: left; }
  .main-l + .main-l { margin-top: .08in; }
  .main-l-t { font-size: 11.5pt; font-weight: 700; line-height: 1.2; }
  .main-l-n { font-size: 9.5pt; margin-top: .01in; }
  .ann .main-l { margin: .04in 0 .06in; padding-left: .1in; } .ann .main-l div { padding-left: 0; }
  .bk-ban { background: #e6e6e6; padding: .15in .14in .16in; text-align: center; }
  .bk-ban-k { font-variant: small-caps; letter-spacing: .14em; font-size: 9.5pt; }
  .bk-ban-t { font-size: 19pt; font-weight: 700; line-height: 1.1; margin: .04in 0 .06in; }
  .bk-ban-w { font-size: 11pt; font-weight: 700; }
  .bk-ban-ss { margin-top: .03in; font-size: 10.5pt; line-height: 1.3; } .bk-ban-s b { font-weight: 700; }
  .bk-cal-s b { font-weight: 700; }
  .bk-ban-n { font-size: 9.5pt; margin-top: .04in; line-height: 1.3; }
  .bk-temple { display: flex; align-items: center; gap: .14in; border: 1.5px solid #222; padding: .1in .14in; }
  .bk-ban + .bk-temple, .bk-ban2 + .bk-temple { margin-top: .14in; }
  .bk-ban2 { display: grid; grid-template-columns: 1fr 1fr; gap: .09in; } .bk-ban + .bk-ban2 { margin-top: .09in; }
  .bk-ban2 .bk-ban { padding: .1in .08in .11in; } .bk-ban2 .bk-ban-k { font-size: 8pt; letter-spacing: .1em; }
  .bk-ban2 .bk-ban-t { font-size: 13pt; margin: .03in 0 .04in; } .bk-ban2 .bk-ban-w { font-size: 9pt; } .bk-ban2 .bk-ban-n { font-size: 8.5pt; margin-top: .03in; }
  .bk-temple-i { flex: none; width: .74in; height: .87in; }
  .bk-temple-h { font-variant: small-caps; letter-spacing: .09em; font-weight: 700; font-size: 13pt; line-height: 1.15; }
  .bk-temple-w { font-size: 10.5pt; font-weight: 700; margin-top: .02in; }
  .bk-temple-n { font-size: 9.5pt; line-height: 1.3; }
  .bk-temple-r { font-size: 9pt; font-style: italic; line-height: 1.3; margin-top: .02in; }
  .bk-temple-y { font-size: 9.5pt; font-weight: 700; line-height: 1.3; margin-top: .02in; }
  .bk-s-council { margin-top: auto !important; padding-top: .26in; } /* pinned to the bottom of the page */
  .bk-h { display: flex; align-items: center; gap: .1in; font-variant: small-caps; letter-spacing: .07em; font-weight: 700; font-size: 12pt; margin-bottom: .08in; }
  .bk-h::before, .bk-h::after { content: ""; flex: 1; height: 1px; background: #b5b5b5; }
  .bk-ann div { font-size: 10pt; line-height: 1.35; padding: 0 0 .05in .14in; text-indent: -.14in; }
  .bk-ann div::before { content: "•  "; }
  .bk-tagged div { padding-left: 0; text-indent: 0; } .bk-tagged div::before { content: ""; }
  .bk-tag { font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; font-size: 7.5pt; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; border: 1px solid #111; border-radius: 3px; padding: 0 .04in; margin-right: .045in; display: inline-block; line-height: 1.35; vertical-align: 1px; }
  .bk-org { border: 1px solid #111; padding: .055in .1in .02in; margin-bottom: .07in; }
  .bk-org:last-child { margin-bottom: 0; }
  .bk-org-h { font-variant: small-caps; font-weight: 700; font-size: 10.5pt; letter-spacing: .06em; margin-bottom: .025in; }
  .bk-org .bk-ann div { font-size: 9.5pt; }
  .bk-cal { display: flex; gap: .1in; font-size: 10pt; line-height: 1.3; padding-bottom: .065in; }
  .bk-cal-d { flex: 0 0 .8in; font-size: 9pt; font-weight: 700; }
  .bk-cal-d span { display: block; font-weight: 400; color: #444; }
  .bk-cal-w { flex: 1; min-width: 0; }
  .bk-cal-w > span:not(.bk-tag) { display: block; font-size: 9pt; color: #444; }
  .bk-cal-w > span.bk-cal-s { color: #111; }
  .bk-act { display: flex; gap: .14in; font-size: 10pt; line-height: 1.3; padding-bottom: .07in; }
  .bk-act-d { flex: 0 0 .98in; font-size: 9.5pt; color: #222; }
  .bk-act-d span { display: block; font-size: 9pt; color: #444; }
  .bk-act-w { flex: 1; min-width: 0; }
  .bk-act-w span { display: block; font-size: 9pt; color: #444; }
  /* a scripture or thought, centred in the open space above the ward council */
  .bk-s.bk-th { margin: auto .25in !important; text-align: center; padding: .14in .2in .15in; }
  .bk:has(.bk-th):not(.th-off) .bk-s-council { margin-top: 0 !important; }
  .bk.th-off .bk-th { display: none; }
  .bk-th-h { font-variant: small-caps; letter-spacing: .07em; font-size: 10pt; font-weight: 700; margin-bottom: .05in; }
  .bk-th-m { font-size: 12pt; line-height: 1.35; font-style: italic; } .bk-th-r { font-size: 9.5pt; margin-top: .07in; letter-spacing: .03em; }
  .th-q::before { content: "\\201C"; display: block; font: 700 34pt/.7 Georgia, serif; height: .24in; }
  .th-b { border: 1.25px solid #111; }
  .th-c { background: linear-gradient(#111,#111) 0 0/.2in 1.5px no-repeat, linear-gradient(#111,#111) 0 0/1.5px .2in no-repeat, linear-gradient(#111,#111) 100% 0/.2in 1.5px no-repeat, linear-gradient(#111,#111) 100% 0/1.5px .2in no-repeat, linear-gradient(#111,#111) 0 100%/.2in 1.5px no-repeat, linear-gradient(#111,#111) 0 100%/1.5px .2in no-repeat, linear-gradient(#111,#111) 100% 100%/.2in 1.5px no-repeat, linear-gradient(#111,#111) 100% 100%/1.5px .2in no-repeat; }
  .bk-bd { font-size: 10pt; line-height: 1.45; }
  .bk-bd-run { display: none; } .bk.bd-run .bk-bd-run { display: block; } .bk.bd-run .bk-bd-rows { display: none; }
  .bk-bd-row { display: flex; gap: .12in; align-items: baseline; } .bk-bd-row .bk-bd-d { flex: 0 0 .62in; } .bk-bd-n { flex: 1; min-width: 0; }
  .bk-bd-d { font-variant: small-caps; letter-spacing: .04em; font-size: 9.5pt; font-weight: 700; white-space: nowrap; }
  .bk-bd-sep { color: #777; }
  .bk-why { font-size: 9pt; font-style: italic; color: #444; margin: .08in 0 .04in; }
  .bk-c { padding-bottom: .03in; }
  .bk-c .r { font-size: 9.5pt; line-height: 1.3; padding: 0; white-space: nowrap; }
  .bk-c .r .dots { min-width: .08in; }
  .bk-c .r.wrap { white-space: normal; }
  .bk-c .r.wrap .l { flex: 1 1 auto; min-width: 0; }
  .bk-c .r.wrap .dots { display: none; }
  @media print { .bar { display: none; } html, body { background: #fff; } .sheet { margin: 0; box-shadow: none; } .sheet + .sheet { break-before: page; } }
</style></head><body>
<div class="bar"><button onclick="window.print()">🖨 Print</button><span>Letter, portrait, 100% scale — no margins. ${back ? "Print double-sided: page 2 is the back. " : ""}Cut along the dashed line.</span></div>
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
  // the back only ever shrinks as a whole
  function fitBack() {
    document.querySelectorAll(".bk").forEach((el) => {
      el.style.zoom = ""; let k = 1;
      // the ward council: back to the whole list in its usual order first (this runs more than once)
      const sec = el.querySelector(".bk-s-council"), rows = sec ? [...sec.querySelectorAll(".bk-c")] : [];
      rows.sort((a, b) => a.dataset.i - b.dataset.i).forEach((r) => { r.style.display = ""; sec.appendChild(r); });
      delete el.dataset.councilShown;
      // a ward council line that is too long for the column gets smaller type, that line only
      el.querySelectorAll(".bk-c .r").forEach((r) => { r.style.fontSize = ""; let pt = 9.5; r.classList.remove("wrap"); while (r.scrollWidth > r.clientWidth + 1 && pt > 8) { pt -= 0.25; r.style.fontSize = pt + "pt"; } if (r.scrollWidth > r.clientWidth + 1) { r.style.fontSize = ""; r.classList.add("wrap"); } }); // still too long
      const over = () => el.scrollHeight > el.clientHeight + 1;
      // birthdays: a row for each date when everything fits at full size, otherwise the running paragraph
      // the thought prints only when there is room: it is the first thing left off
      el.classList.remove("bd-run", "th-off"); if (over() && el.querySelector(".bk-th")) el.classList.add("th-off");
      if (over() && el.querySelector(".bk-bd-rows")) el.classList.add("bd-run");
      const shrinkTo = (min) => { while (over() && k > min) { k -= 0.03; el.style.zoom = k.toFixed(2); } };
      shrinkTo(0.94); // a hair smaller is not worth dropping anyone for
      if (over() && rows.length > 3) {
        // Too full: shorten the ward council instead of shrinking the whole page (Jordan, 2026-12-20). The list goes
        // into priority order — executive secretary, Elders Quorum, Relief Society, Young Women, Primary, bishopric,
        // the rest — and people come off the end until it fits; at least three stay.
        k = 1; el.style.zoom = "";
        const byPrio = [...rows].sort((a, b) => a.dataset.p - b.dataset.p || a.dataset.i - b.dataset.i);
        byPrio.forEach((r) => sec.appendChild(r));
        let n = byPrio.length;
        while (over() && n > 3) { n--; byPrio[n].style.display = "none"; }
        shrinkTo(0.55); // still too much with the council cut to three: smaller type after all…
        while (n < byPrio.length) { byPrio[n].style.display = ""; if (over()) { byPrio[n].style.display = "none"; break; } n++; } // …and whoever fits again at that size comes back
        el.dataset.councilShown = n + " of " + byPrio.length;
      }
      shrinkTo(0.55);
    });
  }
  window.addEventListener("load", fitBack); fitBack();
  window.addEventListener("load", fit);
  const im = document.querySelector(".logo"); if (im && !im.complete) im.addEventListener("load", fit);
  fit();
</script>
</body></html>`;
}
