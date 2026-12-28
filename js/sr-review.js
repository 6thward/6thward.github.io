// The self-reliance specialist's review of one person (Jordan, 2026-12-27): their numbers beside a proposed budget, the plan
// (their goals + suggested steps), and a recommendation that goes to the bishop. The form they sent in is never changed.
//   srCases/{id}.proposed { at, by, savedAt, used[], income[], expenses[] }   lines { label, tag, was|null, amount|null, why, added }
//   srCases/{id}.review   { rec, by, sentAt, sentBy, wuId }                   sentAt = it is with the bishop
//   srCases/{id}.plan[]   { id, at, by, who, text, due, suggested }           the same list the card shows under Plan & goals
// Everything saves as they type. What is typed is held here, not in the page, so closing the window never loses it.
import { ctx, can } from "./app.js?v=1798436743";
import { toast, esc, openModal, closeModal } from "./ui.js?v=1798436743";
import { saveCase } from "./sr-private.js?v=1798436743";
import { openAttachment, fmtBytes, fileIcon } from "./files.js?v=1798436743";
import { parseMoney, fmtUsdC } from "./sr-import.js?v=1798436743";
import { plainLine } from "./notes.js?v=1798436743";
import {
  displayName, statusOf, requestsOf, openRequests, plansOf, planDate, filledDates, iso2, lastWords, formBudget, planOf, writeupsOf, writeupHtml,
  fmtDay, latest, planHtml, actionTypeLabel, showForm, findCase, showCase, startCase,
} from "./sr-cases.js?v=1798436743";

// Where a person stands: 1 waiting on the form · 2 with the specialist · 3 with the bishop · 4 decided
export function reviewStep(c) {
  const at = filledDates(c)[0] || "";
  if (!at) return { n: 0, label: "Waiting on the form" };
  const closed = requestsOf(c).filter((q) => q.status !== "open").map((q) => iso2(q.closedAt)), last = [...closed, iso2(c.closedAt)].filter(Boolean).sort().pop() || "";
  if (!openRequests(c).length && (last >= at || (statusOf(c) === "closed" && !last))) return { n: 4, label: "Decided", at: last };
  if (iso2(c.review?.sentAt) >= at) return { n: 3, label: "Ready for the bishop", at: c.review.sentAt };
  return { n: 2, label: "Specialist review" };
}

let S = null; // the review that is open: { c, prop, rec, goal, timer, chain, dirty }
const whole = () => can("selfreliance");
const day = (d) => (d ? fmtDay(String(d).length === 10 ? `${d}T12:00:00` : d) : "");
const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const num = (v) => (v == null || v === "" ? 0 : Number(v) || 0);
const live = () => (S.c.id && findCase(S.c.id)) || S.c;
const newestForm = (c) => [...plansOf(c)].sort((a, b) => planDate(b).localeCompare(planDate(a)))[0] || null;
const fromForm = (fb) => { const line = (l) => ({ label: l.label, tag: l.note || "", was: l.amount, amount: l.amount, why: "", added: false });
  return { at: fb?.at || "", used: [], income: (fb?.income || []).map(line), expenses: (fb?.expenses || []).map(line) }; };
const copy = (x) => JSON.parse(JSON.stringify(x));
const sums = () => { const s = (k, f) => Math.round(S.prop[k].reduce((n, l) => n + num(l[f]), 0) * 100) / 100;
  const o = { iw: s("income", "was"), ip: s("income", "amount"), ew: s("expenses", "was"), ep: s("expenses", "amount") };
  return { ...o, nw: Math.round((o.iw - o.ew) * 100) / 100, np: Math.round((o.ip - o.ep) * 100) / 100 }; };
const plain = (n) => (n == null ? "" : Number(n).toLocaleString("en-US", Number.isInteger(Number(n)) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const signed = (n) => (n ? `${n > 0 ? "+" : "−"}${fmtUsdC(Math.abs(n))}` : "");

export function openReview(c) {
  S = { c, prop: c.proposed ? copy(c.proposed) : fromForm(formBudget(c)), rec: c.review?.rec || "", goal: null, timer: null, chain: Promise.resolve(), dirty: false };
  show();
}
function show() {
  const el = openModal(`<div id="srv"></div>`);
  el.classList.add("modal-wide", "srv-modal");
  draw();
}
// a change from the database: redraw, unless something here is being typed or is still on its way out
export function refreshReview() {
  const box = document.getElementById("srv"); if (!box || !S) return;
  const a = document.activeElement;
  if (S.dirty || S.goal || (a && box.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName))) return;
  const c = live(); S.c = c;
  if (c.proposed) S.prop = copy(c.proposed);
  S.rec = c.review?.rec || "";
  draw();
}

// ---- saving ----
const status = (t) => { const el = document.querySelector("#srv-status"); if (el) el.textContent = t; };
function write(st, patch) { // one at a time, so the first save of someone new starts one card and not two
  st.chain = st.chain.catch(() => {}).then(async () => {
    if (!st.c.id) st.c = { ...st.c, id: await startCase(st.c) };
    await saveCase(st.c.id, patch());
  });
  return st.chain;
}
const draft = (st) => () => ({ proposed: { ...st.prop, by: ctx.name || "", savedAt: new Date().toISOString() }, review: { ...((st.c.id && findCase(st.c.id)) || st.c).review, rec: st.rec, by: ctx.name || "" } });
function touch() {
  const st = S; st.dirty = true; status("Saving…"); clearTimeout(st.timer);
  st.timer = setTimeout(() => flush(st).catch(() => {}), 900);
}
async function flush(st) {
  clearTimeout(st.timer); if (!st.dirty) return st.chain;
  st.dirty = false;
  try { await write(st, draft(st)); if (S === st && !st.dirty) status("Saved ✓"); }
  catch (e) { st.dirty = true; if (S === st) status("Couldn't save"); toast("Couldn't save: " + (e.code || e.message)); throw e; }
}

// ---- the page ----
const HEAD = `<div class="srv-r srv-h"><span>Monthly</span><span class="n">They reported</span><span class="n">Proposed</span><span class="n">Change</span><span>Why</span><span></span></div>`;
const row = (k, l, i) => { const d = num(l.amount) - num(l.was); return `<div class="srv-r${d ? " chg" : ""}" data-k="${k}" data-i="${i}">
  <span class="srv-l">${l.added ? `<input data-f="label" value="${esc(l.label)}" placeholder="${k === "income" ? "Income" : "Expense"}" aria-label="Name of this line" maxlength="120" autocomplete="off">` : `${esc(l.label)}${l.tag ? ` <i>${esc(l.tag)}</i>` : ""}`}</span>
  <span class="n srv-was">${l.was == null ? "—" : fmtUsdC(l.was)}</span>
  <span class="n srv-amt"><input data-f="amount" inputmode="decimal" value="${plain(l.amount)}" aria-label="Proposed for ${esc(l.label || "this line")}" autocomplete="off"></span>
  <span class="n srv-d">${signed(d)}</span>
  <span class="srv-why"><input data-f="why" value="${esc(l.why || "")}" placeholder="Why" aria-label="Why" maxlength="160" autocomplete="off"></span>
  <span>${l.added ? `<button type="button" class="srv-x" data-rm title="Remove this line">✕</button>` : ""}</span></div>`; };
const totalRow = (id, label, cls) => `<div class="srv-r ${cls}" id="srv-${id}"><span>${label}</span><span class="n" data-t="w"></span><span class="n" data-t="p"></span><span class="n" data-t="d"></span><span></span><span></span></div>`;
function tally(box) {
  const t = sums(), set = (id, w, p, net) => { const r = box.querySelector("#srv-" + id); if (!r) return;
    const put = (k, v, n) => { const e = r.querySelector(`[data-t="${k}"]`); e.textContent = v; if (net && k !== "d") e.className = `n ${n < 0 ? "neg" : "pos"}`; };
    put("w", fmtUsdC(w), w); put("p", fmtUsdC(p), p); put("d", signed(Math.round((p - w) * 100) / 100)); };
  set("ti", t.iw, t.ip); set("te", t.ew, t.ep); set("tn", t.nw, t.np, true);
}
function draw() {
  const box = document.getElementById("srv"); if (!box || !S) return;
  const c = live(), form = newestForm(c), resp = latest(c), fb = formBudget(c), step = reviewStep(c), boss = whole();
  const at = filledDates(c)[0] || "", newer = c.proposed && fb && fb.at > (S.prop.at || "");
  const steps = [["Submitted", at ? day(at) : "Waiting"], ["Specialist review", step.n === 2 ? "Now" : step.n > 2 ? "Done" : "Waiting"], ["Ready for the bishop", step.n === 3 ? day(step.at) : step.n > 3 ? "Done" : "Waiting"], ["Bishop's decision", step.n === 4 ? day(step.at) || "Done" : "Waiting"]];
  const house = form ? [form.adults ? `${form.adults} adult${String(form.adults) === "1" ? "" : "s"}` : "", form.children ? `${form.children} child${String(form.children) === "1" ? "" : "ren"}` : ""].filter(Boolean).join(", ") : "";
  const asks = openRequests(c).length ? openRequests(c).map((q) => `${plainLine(q.text || "")}${q.amount ? ` · ${fmtUsdC(Number(q.amount))}` : ""}`) : [lastWords(c)?.text || ""].filter((x) => String(x).trim());
  const cuts = (fb?.reduce || []).filter((x) => !(S.prop.used || []).includes(x.label));
  const goals = (form?.plan || []).filter((g) => g.need || g.steps), drops = (form?.reduce || []).filter((g) => g.label), mine = planOf(c);
  const files = c.files || [], wus = writeupsOf(c).filter((w) => w.id !== c.review?.wuId);
  const shared = [...(c.log || []), ...(c.actions || [])].filter((x) => x.share).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  box.innerHTML = `
    <div class="srv-head"><div><h3>${esc(displayName(c))}</h3><div class="row-sub">${[at ? `Form submitted ${esc(day(at))}` : "No form yet", esc(house), form?.files?.length ? `${form.files.length} statement${form.files.length === 1 ? "" : "s"} attached` : ""].filter(Boolean).join(" · ")}</div></div>
      <div class="srv-hb">${form || resp ? `<button type="button" class="btn btn-sm" id="srv-form">See the form as they sent it</button>` : ""}${boss && c.id ? `<button type="button" class="btn btn-sm" id="srv-card">Open their card</button>` : ""}</div></div>
    <div class="srv-steps">${steps.map(([l, s], i) => `<div class="${step.n > i + 1 || step.n === 4 ? "done" : step.n === i + 1 ? "now" : ""}"><b>${step.n > i + 1 || step.n === 4 ? "✓ " : ""}${l}</b>${esc(s)}</div>`).join("")}</div>
    ${asks.length ? `<div class="srv-ask"><b>Asking for</b> ${asks.map(esc).join("<br>")}</div>` : ""}
    <div class="srv-cols"><div class="srv-box"><h4>Proposed budget</h4>
        ${newer ? `<div class="srv-newer"><span>They sent a newer form on <b>${esc(day(fb.at))}</b>.</span><button type="button" class="btn btn-sm" id="srv-restart">Start over from it</button></div>` : ""}
        ${cuts.length ? `<div class="srv-cuts"><b>They said they could save</b>${cuts.map((x) => `<span>${esc(x.label)} · ${fmtUsdC(x.amount)}${x.by ? ` · by ${esc(day(x.by))}` : ""} <button type="button" class="btn btn-sm" data-cut="${esc(x.label)}">Use</button></span>`).join("")}</div>` : ""}
        ${HEAD}<div class="srv-sec">Income</div>${S.prop.income.map((l, i) => row("income", l, i)).join("")}<button type="button" class="srv-add" data-add="income">+ Add income</button>${totalRow("ti", "Total income", "srv-tot")}
        <div class="srv-sec">Expenses</div>${S.prop.expenses.map((l, i) => row("expenses", l, i)).join("")}<button type="button" class="srv-add" data-add="expenses">+ Add an expense</button>${totalRow("te", "Total expenses", "srv-tot")}${totalRow("tn", "Left over each month", "srv-net")}
        <div class="srv-acts"><button type="button" class="btn btn-sm" id="srv-print">🖨 Print for the member</button></div></div>
      <div><div class="srv-box"><h4>Plan</h4>
          ${goals.map((g) => `<div class="srv-goal"><b>${esc(g.need || g.steps)}</b><span class="srv-tag own">Their goal</span><div>${[g.who, g.need ? g.steps : "", g.when ? `by ${day(g.when)}` : ""].filter(Boolean).map(esc).join(" · ")}</div></div>`).join("")}
          ${drops.map((g) => `<div class="srv-goal"><b>Cut back: ${esc(g.label)}</b><span class="srv-tag own">Their goal</span><div>${[num(g.amount) ? `Saves ${fmtUsdC(num(g.amount))} a month` : "", g.by ? `by ${day(g.by)}` : ""].filter(Boolean).map(esc).join(" · ")}</div></div>`).join("")}
          ${mine.map((g) => (S.goal === g.id ? goalForm(g) : `<div class="srv-goal ed" data-goal="${esc(g.id)}" tabindex="0" title="Click to change"><b>${esc(plainLine(g.text || ""))}</b>${g.suggested ? `<span class="srv-tag">Suggested</span>` : ""}<div>${[g.who, g.due ? `by ${day(g.due)}` : ""].filter(Boolean).map(esc).join(" · ")}</div></div>`)).join("")}
          ${!goals.length && !drops.length && !mine.length && S.goal !== "new" ? `<p class="row-sub">No goals yet.</p>` : ""}
          ${S.goal === "new" ? goalForm(null) : `<button type="button" class="btn btn-sm" id="srv-goal-add">+ Suggest a step</button>`}</div>
        <div class="srv-box"><h4>Recommendation to the bishop</h4><textarea id="srv-rec" rows="6" placeholder="Where they stand, what would help, and what you suggest" aria-label="Recommendation to the bishop">${esc(S.rec)}</textarea>
          <div class="srv-acts">${step.n === 2 ? `<button type="button" class="btn btn-primary" id="srv-send">Send to the bishop</button>` : step.n === 3 ? `<span class="srv-sent">✓ With the bishop since ${esc(day(step.at))}</span><button type="button" class="btn btn-sm" id="srv-back">${boss ? "Send back to the specialist" : "Take it back"}</button>` : ""}</div></div>
        ${!boss && shared.length ? `<div class="srv-box"><h4>From the bishop</h4>${shared.map((x) => `<div class="srv-goal"><div>${esc(day(x.at))}${x.type ? ` · ${esc(actionTypeLabel(x.type))}` : ""}</div>${String(x.text || "").split("\n").map(plainLine).filter(Boolean).map(esc).join("<br>")}</div>`).join("")}</div>` : ""}
        ${files.length ? `<div class="srv-box"><h4>Documents</h4>${files.map((f) => `<button type="button" class="srv-file" data-file="${esc(f.id)}">${fileIcon(f)} ${esc(f.name)} <span class="row-sub">${fmtBytes(f.size || 0)}</span></button>`).join("")}</div>` : ""}
        ${wus.length ? `<div class="srv-box"><h4>Earlier write-ups</h4>${wus.map((w) => `<details><summary>${esc(day(w.at) || "Undated")}${w.by ? ` · ${esc(w.by)}` : ""}</summary><div class="src-writeup">${writeupHtml(w.text)}</div></details>`).join("")}</div>` : ""}</div></div>
    <div class="modal-actions"><span id="srv-status" class="row-sub" role="status">${S.dirty ? "Saving…" : ""}</span><button type="button" class="btn" id="srv-close">Close</button></div>`;
  tally(box); wire(box, c, { form, resp, fb });
}
const goalForm = (g) => `<div class="srv-gf" data-gid="${esc(g?.id || "")}"><input data-g="text" value="${esc(g?.text || "")}" placeholder="What to do" aria-label="What to do" maxlength="240" autocomplete="off"><div><input data-g="who" value="${esc(g?.who || "")}" placeholder="Who" aria-label="Who" maxlength="80" autocomplete="off"><label>by <input type="date" data-g="due" value="${esc(g?.due || "")}"></label></div>
  <div class="srv-acts">${g ? `<button type="button" class="btn btn-sm btn-ghost btn-danger" data-gx="delete">Delete</button>` : ""}<button type="button" class="btn btn-sm" data-gx="cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-gx="save">Save</button></div></div>`;

function wire(box, c, { form, resp, fb }) {
  const on = (sel, ev, fn) => box.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, (e) => fn(el, e)));
  const again = () => { touch(); draw(); };
  on("#srv-close", "click", () => closeModal());
  on("#srv-card", "click", async () => { await flush(S).catch(() => {}); showCase(live().id); });
  on("#srv-form", "click", async () => { await flush(S).catch(() => {}); const back = () => show();
    if (form && (!resp || planDate(form) >= iso2(resp.at))) return showForm(form, back);
    const el = openModal(`<h3>${esc(displayName(c))}</h3>${planHtml(c, resp)}<div class="modal-actions"><span></span><button type="button" class="btn" id="srv-fb">‹ Back to the review</button></div>`);
    el.classList.add("modal-wide"); el.querySelector("#srv-fb").addEventListener("click", back); });
  on("#srv-restart", "click", () => { if (!confirm("Start the proposed budget over from their newer form? The amounts and reasons typed here will be replaced.")) return; S.prop = fromForm(fb); again(); });
  // budget lines
  on(".srv-r[data-k] input", "input", (inp) => { const r = inp.closest(".srv-r"), l = S.prop[r.dataset.k][Number(r.dataset.i)], f = inp.dataset.f;
    if (f === "amount") { const n = parseMoney(inp.value); l.amount = n == null || !isFinite(n) ? null : n; const d = num(l.amount) - num(l.was); r.querySelector(".srv-d").textContent = signed(Math.round(d * 100) / 100); r.classList.toggle("chg", !!d); tally(box); }
    else l[f] = inp.value;
    touch(); });
  on(".srv-amt input", "change", (inp) => { const r = inp.closest(".srv-r"); inp.value = plain(S.prop[r.dataset.k][Number(r.dataset.i)].amount); });
  on("[data-add]", "click", (b) => { const k = b.dataset.add; S.prop[k].push({ label: "", tag: "", was: null, amount: null, why: "", added: true }); again(); [...document.querySelectorAll(`#srv [data-k="${k}"] [data-f="label"]`)].pop()?.focus(); });
  on("[data-rm]", "click", (b) => { const r = b.closest(".srv-r"); S.prop[r.dataset.k].splice(Number(r.dataset.i), 1); again(); });
  // something they said they could cut: off the matching expense, or a line of its own that takes it off
  on("[data-cut]", "click", (b) => { const x = fb.reduce.find((y) => y.label === b.dataset.cut); if (!x) return;
    const words = (s) => String(s || "").split("·").pop().trim().toLowerCase(), w = words(x.label), why = `Their idea${x.by ? `, by ${day(x.by)}` : ""}`;
    const hit = S.prop.expenses.find((l) => words(l.label) === w) || S.prop.expenses.find((l) => w.length > 3 && words(l.label).length > 3 && (words(l.label).includes(w) || w.includes(words(l.label))));
    if (hit && num(hit.amount) >= x.amount) { hit.amount = Math.round((num(hit.amount) - x.amount) * 100) / 100; hit.why = hit.why ? `${hit.why}; ${why.toLowerCase()}` : why; }
    else S.prop.expenses.push({ label: `Cut: ${x.label}`, tag: "", was: null, amount: -x.amount, why, added: true });
    S.prop.used = [...(S.prop.used || []), x.label]; again(); });
  // the plan
  on("#srv-goal-add", "click", () => { S.goal = "new"; draw(); document.querySelector('#srv [data-g="text"]')?.focus(); });
  on("[data-goal]", "click", (el) => { S.goal = el.dataset.goal; draw(); document.querySelector('#srv [data-g="text"]')?.focus(); });
  on("[data-goal]", "keydown", (el, e) => { if (e.key === "Enter") el.click(); });
  on("[data-gx]", "click", async (b) => { const f = b.closest(".srv-gf"), id = f.dataset.gid, v = (k) => f.querySelector(`[data-g="${k}"]`).value.trim(), mode = b.dataset.gx;
    if (mode === "save" && !v("text")) return f.querySelector('[data-g="text"]').focus();
    if (mode === "delete" && !confirm("Delete this step?")) return;
    const item = { text: v("text"), who: v("who"), due: v("due") }, st = S;
    if (mode !== "cancel") {
      const now = new Date().toISOString(), change = (list) => (mode === "delete" ? list.filter((x) => x.id !== id) : id ? list.map((x) => (x.id === id ? { ...x, ...item } : x)) : [...list, { id: newId("p"), at: now, by: ctx.name || "", ...item, suggested: true }]);
      try { await write(st, () => ({ plan: change((findCase(st.c.id) || st.c).plan || []) })); } catch (e) { return toast("Couldn't save: " + (e.code || e.message)); }
    }
    if (S === st) { S.goal = null; draw(); } });
  // the recommendation, and handing it over
  on("#srv-rec", "input", (t) => { S.rec = t.value; touch(); });
  on("#srv-send", "click", async (b) => { const st = S; if (!st.rec.trim()) { toast("Write a short recommendation first"); return box.querySelector("#srv-rec").focus(); }
    b.disabled = true; clearTimeout(st.timer);
    // it also goes in with the write-ups, so it shows in the table and in the card's history
    try { await write(st, () => { const cur = findCase(st.c.id) || st.c, now = new Date().toISOString(), wuId = cur.review?.wuId || newId("w"), wu = { id: wuId, at: now, by: ctx.name || "", text: st.rec.trim() };
        const list = writeupsOf(cur).map((w) => (w.id === "legacy" ? { ...w, id: newId("w") + "old" } : w)).filter((w) => w.id !== wuId);
        const d = draft(st)(); return { ...d, review: { ...d.review, sentAt: now, sentBy: ctx.name || "", wuId }, writeups: [...list, wu], writeup: "", writeupBy: "", writeupAt: "" }; });
      st.dirty = false; toast("Sent to the bishop"); if (S === st) draw(); }
    catch (e) { b.disabled = false; toast("Couldn't send: " + (e.code || e.message)); } });
  on("#srv-back", "click", async () => { const st = S; try { await write(st, () => { const d = draft(st)(); return { ...d, review: { ...d.review, sentAt: "" } }; }); st.dirty = false; toast("Back with the specialist"); if (S === st) draw(); } catch (e) { toast("Couldn't save: " + (e.code || e.message)); } });
  on("[data-file]", "click", async (b) => { const f = (c.files || []).find((x) => x.id === b.dataset.file); try { await openAttachment("srCases", f); } catch (e) { toast(e.message || "Couldn't open that file"); } });
  on("#srv-print", "click", () => printProposal(live(), form));
}

// One page for the member: the proposed budget and the plan. Never the recommendation or anyone's notes.
export function proposalHtml(c, form) {
  const t = sums(), rows = (k) => S.prop[k].filter((l) => l.label || l.amount != null).map((l) => `<tr${num(l.amount) !== num(l.was) ? ` class="c"` : ""}><td>${esc(l.label || "Other")}${l.why ? `<div>${esc(l.why)}</div>` : ""}</td><td class="n">${l.was == null ? "—" : fmtUsdC(l.was)}</td><td class="n">${fmtUsdC(num(l.amount))}</td></tr>`).join("");
  const tot = (l, a, b, cls) => `<tr class="${cls}"><td>${l}</td><td class="n">${fmtUsdC(a)}</td><td class="n">${fmtUsdC(b)}</td></tr>`;
  const plan = [...(form?.plan || []).filter((g) => g.need || g.steps).map((g) => [g.who, [g.need, g.steps].filter(Boolean).join(": "), g.when]), ...(form?.reduce || []).filter((g) => g.label).map((g) => ["", `Cut back: ${g.label}${num(g.amount) ? `, saving ${fmtUsdC(num(g.amount))} a month` : ""}`, g.by]), ...planOf(c).map((g) => [g.who, plainLine(g.text || ""), g.due])];
  return `<h1>Proposed budget</h1><p class="sub">${esc(displayName(c))} · ${esc(day(new Date().toISOString()))}</p>
    <table><tr><th>Monthly income</th><th class="n">Now</th><th class="n">Proposed</th></tr>${rows("income")}${tot("Total income", t.iw, t.ip, "t")}<tr><th>Monthly expenses</th><th></th><th></th></tr>${rows("expenses")}${tot("Total expenses", t.ew, t.ep, "t")}${tot("Left over each month", t.nw, t.np, "t net")}</table>
    ${plan.length ? `<h2>Plan</h2><table><tr><th>Who</th><th>What</th><th>By when</th></tr>${plan.map(([w, x, d]) => `<tr><td>${esc(w || "")}</td><td>${esc(x)}</td><td>${esc(day(d))}</td></tr>`).join("")}</table>` : ""}`;
}
function printProposal(c, form) {
  const w = window.open("", "_blank"); if (!w) return toast("Allow pop-ups to print");
  w.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Proposed budget</title><style>html{color-scheme:light}@page{size:letter;margin:.55in}body{margin:0;color:#1f2733;font:10.5pt/1.35 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif}h1{font-size:19pt;margin:0}.sub{color:#5b6675;margin:0 0 .12in}h2{font-size:13pt;margin:.2in 0 .04in}table{width:100%;border-collapse:collapse}th{text-align:left;font-size:9.5pt;color:#1f4e79;padding:.08in .06in .03in;border-bottom:1.5px solid #1f4e79}td{padding:.035in .06in;border-bottom:1px solid #dfe3e8;vertical-align:top}td div{color:#5b6675;font-size:8.5pt}.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.c td.n:last-child,.t td{font-weight:700}.net td{font-size:12pt;background:#eef6f0}tr{break-inside:avoid}</style></head><body>${proposalHtml(c, form)}</body></html>`);
  w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch {} }, 300);
}
