// Public Self-Reliance Plan form (2026-09-27): selfreliance.html?k=TOKEN
// No sign-in. The link's token must be an active srLinks doc; the answers
// are written once and can't be read back by the public.
import { db } from "./firebase-init.js?v=1798437908";
import {
  doc, getDoc, setDoc, updateDoc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  EXPENSES, FILE_KINDS,
  MAX_FILES_PER_KIND, MAX_FILE_BYTES, ACCEPT, money, fmtMoney, fmtBytes, totals, newId, uploadFile, chunkCount,
} from "./sr-shared.js?v=1798437908";

import { suggestRequest } from "./sr-suggest.js?v=1798437908";
import { showMessages, alreadyRead, readBy } from "./sr-welcome.js?v=1798437908";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DRAFT_KEY = "sr-draft";
const picked = { bank: [], credit: [] }; // File objects chosen so far

export async function initForm(mount, token) {
  const fail = (title, msg) => { mount.innerHTML = `<div class="sr-card sr-msg"><h2>${esc(title)}</h2><p>${esc(msg)}</p></div>`; };
  if (!token) return fail("This link is incomplete", "Ask the person who sent it for the full link.");
  let link;
  try { link = await getDoc(doc(db, "srLinks", token)); }
  catch { return fail("Couldn't open the form", "Check your connection and try again."); }
  if (!link.exists() || link.data().active !== true) return fail("This link is no longer active", "Ask your bishop or the person who sent it for a new link.");
  const ward = link.data().ward || "6th Ward";
  if (!alreadyRead(token)) await showMessages(mount, token, ward, link.data().specialist, link.data().person); // the bishop's messages come first (2026-12-27)

  const moneyRow = (group, key, label) => `
    <label class="sr-money"><span>${esc(label)} <b class="sr-req">*</b></span>
      <span class="sr-dollar"><input inputmode="decimal" data-money="${group}.${key}" required autocomplete="off"></span></label>`;
  const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  mount.innerHTML = `
    <form class="sr-form" id="sr-form" novalidate>
      <div class="sr-card sr-intro">
        <h1>Self-Reliance Form</h1>
        <p class="sr-ward">${esc(ward)}</p>
        <p>This form helps you and your leaders see your needs, what you have to work with, and the steps you'll take. Everything marked <b class="sr-req">*</b> is required. Your bishop, Relief Society president or elders quorum president can help if you have questions.</p>
        <p class="sr-private">🔒 What you enter goes only to your bishop and the leaders he assigns to help you. It isn't visible to anyone else, and this page can't show it again after you send it.</p>
      </div>

      <div class="sr-card">
        <h2>About you</h2>
        <div class="sr-grid">
          <label class="sr-field"><span>Name <b class="sr-req">*</b></span><input name="name" required autocomplete="name"></label>
          <label class="sr-field"><span>Spouse's name <i>(if married)</i></span><input name="spouse" autocomplete="off"></label>
          <label class="sr-field"><span>Phone <b class="sr-req">*</b></span><input name="phone" required type="tel" inputmode="tel" autocomplete="tel"></label>
          <label class="sr-field"><span>Email</span><input name="email" type="email" autocomplete="email"></label>
          <label class="sr-field sr-wide"><span>Address <b class="sr-req">*</b></span><input name="address" required autocomplete="street-address"></label>
          <label class="sr-field"><span>Adults in the home <b class="sr-req">*</b></span><input name="adults" required inputmode="numeric" autocomplete="off"></label>
          <label class="sr-field"><span>Children in the home</span><input name="children" inputmode="numeric" autocomplete="off"></label>
        </div>
      </div>

      <div class="sr-card">
        <h2><span class="sr-step">Step 1</span> What are my needs?</h2>
        <p class="sr-help">Right-now needs might be food, clothing, housing, or medical or emotional care. Longer-term needs might be education or better work.</p>
        <label class="sr-field"><span>What would help most right now? <b class="sr-req">*</b> <em class="sr-specific">Be specific</em></span><textarea name="needsNow" required rows="4"></textarea></label>
        <p class="sr-nudge" id="sr-nudge" hidden>To help your leaders act quickly, name what you need and about how much — for example: groceries for two weeks, this month’s rent ($850), or a bed for a child.</p>
        <label class="sr-field"><span>Longer-term needs</span><textarea name="needsLater" rows="3"></textarea></label>
      </div>

      <div class="sr-card">
        <h2><span class="sr-step">Step 2</span> What are my income and expenses?</h2>
        <p class="sr-help">Monthly amounts. Best estimates are fine. If you have none, type 0.</p>
        <h3>Monthly income</h3>
        <h4 class="sr-h4">Household income <b class="sr-req">*</b></h4>
        <p class="sr-specific sr-note">Please add all monthly incomes from each member of the household.</p>
        <div class="sr-inc-head"><span>Individual</span><span>Income source</span><span>Monthly income</span></div>
        <div id="sr-inc"></div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="inc">+ Add another income</button>
        <h4 class="sr-h4">Other financial sources <b class="sr-req">*</b> <i>(parents, family, others…)</i></h4>
        <div class="sr-inc-head"><span>Individual</span><span>Who or what it is from</span><span>Monthly amount</span></div>
        <div id="sr-src"></div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="src">+ Add another source</button>
        <h4 class="sr-h4">Government assistance <b class="sr-req">*</b> <i>(food stamps, utility assistance, housing…)</i></h4>
        <div class="sr-inc-head"><span>Individual</span><span>Kind of assistance</span><span>Monthly amount</span></div>
        <div id="sr-gov"></div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="gov">+ Add another assistance</button>
        <div class="sr-total"><span>Total income</span><b id="sr-t-income"></b></div>

        <h3>Monthly expenses</h3>
        <div class="sr-two">${EXPENSES.filter(([k]) => !["debt", "education", "utilities", "insurance", "water", "power", "transportation", "carPayment", "gas", "bus"].includes(k)).map(([k, l]) => moneyRow("expenses", k, l)).join("")}</div>
        <h4 class="sr-h4">Transportation</h4>
        <div class="sr-two">${[["carPayment", "Car payment"], ["gas", "Gas, average month"], ["bus", "Bus pass, other rides"]].map(([k, l]) => moneyRow("expenses", k, l)).join("")}</div>
        <h4 class="sr-h4">Insurance <b class="sr-req">*</b> <i>(auto, health, home, renters, life…)</i></h4>
        <div id="sr-ins"></div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="ins">+ Add another insurance</button>
        <h4 class="sr-h4">Utilities <b class="sr-req">*</b> <i>(electricity, water, natural gas, garbage…)</i></h4>
        <div id="sr-util"></div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="util">+ Add another utility</button>
        <h4 class="sr-h4">Education <b class="sr-req">*</b> <i>(nursing school, trade school, tuition…)</i></h4>
        <div class="sr-row sr-row-debt" data-row="edu"><input name="educationFor" placeholder="What is it for?" aria-label="What the education is for" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-money="expenses.education" aria-label="Education, monthly amount" autocomplete="off"></span></div>
        <h4 class="sr-h4">Debt payments <b class="sr-req">*</b> <i>(student loan, credit card, motorcycle… not your car payment)</i></h4>
        <div id="sr-debt"></div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="debt">+ Add another debt</button>
        <h4 class="sr-h4">Other expenses</h4>
        <div id="sr-oth"></div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="oth">+ Add another expense</button>
        <div class="sr-total"><span>Total expenses</span><b id="sr-t-expenses"></b></div>
        <div class="sr-total sr-net"><span>Income minus expenses</span><b id="sr-t-net"></b></div>

        <h3>Regular monthly expenses I could reduce or drop</h3>
        <p class="sr-help">Things you pay for regularly. Type how much you could save each month.</p>
        <div class="sr-red-head"><span>Expense</span><span>Monthly savings</span><span>I will do it by</span></div>
        <div id="sr-red"></div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="red">+ Add another expense I could drop</button>
        <div class="sr-total"><span>Total I could save each month</span><b id="sr-t-reduce"></b></div>
      </div>

      <div class="sr-card">
        <h2><span class="sr-step">Step 3</span> What other resources are available?</h2>
        <label class="sr-field"><span>My own resources and skills <b class="sr-req">*</b></span><textarea name="resSelf" required rows="3"></textarea></label>
        <label class="sr-field"><span>Help available from family (parents, children, siblings, others) <b class="sr-req">*</b></span><textarea name="resFamily" required rows="3"></textarea></label>
        <label class="sr-field"><span>Community resources that could help <b class="sr-req">*</b></span><em class="sr-specific sr-note">If you need assistance knowing what community resources are available, please indicate that below.</em><textarea name="resCommunity" required rows="3"></textarea></label>
      </div>

      <div class="sr-card">
        <h2><span class="sr-step">Step 4</span> What is my plan to become more self-reliant?</h2>
        <p class="sr-help">One line per goal. Joining a self-reliance group can be part of your plan.</p>
        <div class="sr-plan">
          <div class="sr-plan-head"><span>Who</span><span>Action item, resource or skill I need</span><span>Steps I'll take</span><span>By when</span></div>
          <div id="sr-plan"></div>
        </div>
        <button type="button" class="sr-btn sr-btn-ghost sr-add-row" data-add="plan">+ Add another goal</button>
      </div>

      <div class="sr-card">
        <h2><span class="sr-step">Step 5</span> What work or service will I give in return?</h2>
        <label class="sr-field"><span>Ideas to share with the bishop</span><textarea name="serviceIdeas" rows="3"></textarea></label>
      </div>

      <div class="sr-card">
        <h2>Statements</h2>
        <p class="sr-help">PDF is best; a clear photo (JPG or PNG) also works. Up to ${MAX_FILES_PER_KIND} files each, ${fmtBytes(MAX_FILE_BYTES)} per file.</p>
        ${FILE_KINDS.map(([k, l, h]) => `
        <div class="sr-files" data-kind="${k}">
          <h3>${esc(l)}</h3>
          <p class="sr-help">${esc(h)}.</p>
          <div class="sr-file-list" id="sr-files-${k}"></div>
          <label class="sr-btn sr-btn-ghost sr-add-file">+ Add a file<input type="file" accept="${ACCEPT}" multiple hidden data-file="${k}"></label>
        </div>`).join("")}
      </div>

      <div class="sr-card">
        <h2>Commitment</h2>
        <div class="sr-grid">
          <label class="sr-field"><span>Your signature <i>(type your full name)</i> <b class="sr-req">*</b></span><input name="signature" required autocomplete="off"></label>
          <label class="sr-field"><span>Date</span><input name="signedOn" type="date" value="${iso}"></label>
          <label class="sr-field"><span>Spouse's signature <i>(type full name)</i></span><input name="spouseSignature" autocomplete="off"></label>
          <label class="sr-field"><span>Date</span><input name="spouseSignedOn" type="date"></label>
        </div>
        <label class="sr-check"><input type="checkbox" name="agree" required> <span>This is accurate to the best of my knowledge, and I'm sharing it with my bishop and the leaders he assigns.</span></label>
      </div>

      <p id="sr-err" class="sr-err" hidden></p>
      <div class="sr-actions"><button class="sr-btn sr-btn-primary" id="sr-send" type="submit">Submit</button></div>
      <div class="sr-progress" id="sr-progress" hidden><div class="sr-bar"><span id="sr-bar-fill"></span></div><p id="sr-progress-text">Sending…</p></div>
    </form>`;

  const form = mount.querySelector("#sr-form");
  ["inc", "src", "gov", "ins", "util", "debt", "oth", "red", "plan", "plan"].forEach((k) => addRow(form, k)); // one line of each to start, two for goals; the + buttons add more (Jordan, 2026-12-27)
  restoreDraft(form);
  const person = link.data().person || readBy(token); // the names they typed before the messages (or an older link made for one person) are filled in, and can be changed
  if (person) { if (!form.elements.name.value) form.elements.name.value = person.name || ""; if (!form.elements.spouse.value) form.elements.spouse.value = person.spouse || ""; }
  // totals stay blank until an amount is typed, so nothing on the form starts at $0.00 (Jordan, 2026-12-27)
  const typed = (sel) => [...form.querySelectorAll(sel)].some((i) => i.value.trim());
  const recalc = () => {
    const t = totals(read(form));
    const inc = typed('[data-f="inc-amount"],[data-f="src-amount"],[data-f="gov-amount"]'), exp = typed('[data-money^="expenses."],[data-f="ins-amount"],[data-f="util-amount"],[data-f="debt-amount"],[data-f="oth-amount"]');
    mount.querySelector("#sr-t-income").textContent = inc ? fmtMoney(t.income) : "";
    mount.querySelector("#sr-t-expenses").textContent = exp ? fmtMoney(t.expenses) : "";
    const net = mount.querySelector("#sr-t-net"); net.textContent = inc && exp ? fmtMoney(t.net) : ""; net.classList.toggle("neg", t.net < 0);
    mount.querySelector("#sr-t-reduce").textContent = typed('[data-f="red-amount"]') ? fmtMoney(t.reduce) : "";
  };
  form.addEventListener("input", (e) => { 
    (e.target.closest("[data-row]")?.querySelectorAll("input") || [e.target]).forEach((el) => { if (!isMissing(el)) mark(el, false); });
    recalc(); saveDraft(form);
  });
  form.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]"), rm = e.target.closest("[data-rmrow]");
    if (add) addRow(form, add.dataset.add).querySelector("input").focus();
    else if (rm) { const row = rm.closest("[data-row]"), kind = row.dataset.row; row.remove(); tidyRows(form, kind); recalc(); }
    else return;
    saveDraft(form);
  });
  // a gentle prompt when the answer does not say what is needed (Jordan, 2026-12-21) — it never stops them from sending
  const needsBox = form.querySelector('[name="needsNow"]'), nudge = form.querySelector("#sr-nudge");
  const nudgeNow = () => { const t = needsBox.value.trim(); nudge.hidden = !(t.split(/\s+/).length >= 2 && suggestRequest(t).vague); };
  needsBox.addEventListener("input", nudgeNow); needsBox.addEventListener("blur", nudgeNow); nudgeNow();
  recalc();

  // tidy money on blur: "1,200" → 1200.00
  form.addEventListener("focusout", (e) => {
    const i = e.target; if (!i.matches('[data-money],[data-f$="-amount"]')) return;
    if (i.value.trim()) i.value = /\d/.test(i.value) ? money(i.value).toFixed(2) : ""; recalc(); // no digits = not an amount, so it stays blank
  });

  form.querySelectorAll("[data-file]").forEach((inp) => inp.addEventListener("change", () => {
    const kind = inp.dataset.file;
    for (const f of inp.files) {
      if (picked[kind].length >= MAX_FILES_PER_KIND) { showErr(mount, `Up to ${MAX_FILES_PER_KIND} files for each — remove one to add another.`); break; }
      if (f.size > MAX_FILE_BYTES) { showErr(mount, `“${f.name}” is ${fmtBytes(f.size)} — the limit is ${fmtBytes(MAX_FILE_BYTES)}. Try a smaller PDF.`); continue; }
      if (!/pdf|jpe?g|png/i.test(f.type + f.name)) { showErr(mount, `“${f.name}” isn't a PDF, JPG or PNG.`); continue; }
      picked[kind].push(f);
    }
    inp.value = "";
    drawFiles(mount, kind);
  }));
  FILE_KINDS.forEach(([k]) => drawFiles(mount, k));

  form.addEventListener("submit", (e) => { e.preventDefault(); submit(mount, form, token); });
}

function drawFiles(mount, kind) {
  const box = mount.querySelector(`#sr-files-${kind}`);
  box.innerHTML = picked[kind].length
    ? picked[kind].map((f, i) => `<div class="sr-file"><span class="sr-file-name">📄 ${esc(f.name)}</span><span class="sr-file-size">${fmtBytes(f.size)}</span><button type="button" class="sr-file-x" data-rm="${kind}:${i}" aria-label="Remove ${esc(f.name)}">✕</button></div>`).join("")
    : `<div class="sr-file sr-file-none">No files added yet.</div>`;
  box.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => {
    const [k, i] = b.dataset.rm.split(":"); picked[k].splice(Number(i), 1); drawFiles(mount, k);
  }));
  mount.querySelector(`.sr-files[data-kind="${kind}"] .sr-add-file`).hidden = picked[kind].length >= MAX_FILES_PER_KIND;
}

// ---- lines they can add: income of each kind, debts, other expenses and expenses they could drop ----
const MAX_ROWS = 15;
const ROWS = {
  inc: `<input data-f="inc-who" placeholder="Name" aria-label="Individual" maxlength="80" autocomplete="off"><input data-f="inc-job" placeholder="Income source" aria-label="Income source" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-f="inc-amount" aria-label="Monthly income" autocomplete="off"></span>`,
  src: `<input data-f="src-who" placeholder="Name" aria-label="Individual" maxlength="80" autocomplete="off"><input data-f="src-source" placeholder="From (Mom, friend…)" aria-label="Who or what it is from" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-f="src-amount" aria-label="Monthly amount" autocomplete="off"></span>`,
  gov: `<input data-f="gov-who" placeholder="Name" aria-label="Individual" maxlength="80" autocomplete="off"><input data-f="gov-source" placeholder="Kind" aria-label="Kind of assistance" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-f="gov-amount" aria-label="Monthly amount" autocomplete="off"></span>`,
  ins: `<input data-f="ins-label" placeholder="Type of insurance" aria-label="Type of insurance" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-f="ins-amount" aria-label="Monthly amount" autocomplete="off"></span>`,
  util: `<input data-f="util-label" placeholder="Type of utility" aria-label="Type of utility" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-f="util-amount" aria-label="Monthly amount" autocomplete="off"></span>`,
  debt: `<input data-f="debt-label" placeholder="What is it?" aria-label="Debt" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-f="debt-amount" aria-label="Monthly payment" autocomplete="off"></span>`,
  oth: `<input data-f="oth-label" placeholder="What is it?" aria-label="Other expense" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-f="oth-amount" aria-label="Monthly amount" autocomplete="off"></span>`,
  red: `<input data-f="red-label" placeholder="Which expense?" aria-label="Expense I could reduce or drop" maxlength="120" autocomplete="off"><span class="sr-dollar"><input inputmode="decimal" data-f="red-amount" aria-label="Amount I could save each month" autocomplete="off"></span><span class="sr-by" data-l="I will do it by"><input data-f="red-by" type="date" aria-label="I will do it by"></span>`,
  plan: `<input data-f="plan-who" placeholder="Who" aria-label="Who in the household will do this" maxlength="80" autocomplete="off"><input data-f="plan-need" placeholder="Action or need" aria-label="Action item, resource or skill I need" maxlength="300" autocomplete="off"><input data-f="plan-steps" placeholder="Steps" aria-label="Steps I'll take" maxlength="500" autocomplete="off"><span class="sr-by" data-l="By when"><input data-f="plan-when" type="date" aria-label="By when"></span>`,
};
function addRow(form, kind) {
  const row = document.createElement("div");
  row.className = `sr-row sr-row-${kind === "src" || kind === "gov" ? "inc" : kind === "util" || kind === "ins" ? "debt" : kind}`; row.dataset.row = kind;
  row.innerHTML = `${ROWS[kind]}<button type="button" class="sr-file-x" data-rmrow aria-label="Remove this line">✕</button>`;
  form.querySelector(`#sr-${kind}`).append(row);
  tidyRows(form, kind);
  return row;
}
function tidyRows(form, kind) { // the only line left has no ✕
  const rows = form.querySelectorAll(`[data-row="${kind}"]`);
  rows.forEach((r) => { r.querySelector("[data-rmrow]").style.visibility = rows.length > 1 ? "" : "hidden"; });
  form.querySelector(`[data-add="${kind}"]`).hidden = rows.length >= MAX_ROWS;
}

// Is this answer still needed? An amount needs a number, even 0. An income, insurance, utility, debt or education line needs every box, unless the amount is 0;
// added lines left empty are ignored.
function isMissing(el) {
  const red = el.closest('[data-row="red"]'); // an expense they could drop is optional, but once started it needs all three
  if (red) return !el.value.trim() && [...red.querySelectorAll("input")].some((x) => x.value.trim());
  const row = el.closest('[data-row="inc"],[data-row="src"],[data-row="gov"],[data-row="ins"],[data-row="util"],[data-row="debt"],[data-row="edu"]');
  if (row) {
    const all = [...row.querySelectorAll("input")], last = all.at(-1), amt = last.value;
    if (row.previousElementSibling?.matches("[data-row]") && all.every((x) => !x.value.trim())) return false;
    if (/\d/.test(amt) && !money(amt)) return false;
    return el === last ? !/\d/.test(amt) : !el.value.trim();
  }
  return el.required && (el.dataset.money ? !/\d/.test(el.value) : !el.value.trim());
}
const mark = (el, on) => { const l = el.closest("label"); if (l) l.classList.toggle("sr-miss", on); else el.classList.toggle("sr-bad", on); if (on) el.setAttribute("aria-invalid", "true"); else el.removeAttribute("aria-invalid"); };
function showErr(mount, msg) {
  const e = mount.querySelector("#sr-err");
  e.textContent = msg; e.hidden = !msg;
  if (msg) e.scrollIntoView({ block: "center", behavior: "smooth" });
}

// everything typed, as the plan object that gets saved
function read(form) {
  const v = (n) => (form.elements[n]?.value || "").trim();
  const q = (sel) => (form.querySelector(sel)?.value || "").trim();
  const p = {
    name: v("name"), spouse: v("spouse"), phone: v("phone"), email: v("email"), address: v("address"),
    adults: v("adults"), children: v("children"),
    needsNow: v("needsNow"), needsLater: v("needsLater"),
    incomes: [], otherIncomes: [], govIncomes: [], income: {}, educationFor: v("educationFor"), expenses: {}, insurance: [], utilities: [], debts: [], otherExpenses: [], reduce: [],
    resSelf: v("resSelf"), resFamily: v("resFamily"), resCommunity: v("resCommunity"),
    plan: [], serviceIdeas: v("serviceIdeas"),
    signature: v("signature"), signedOn: v("signedOn"), spouseSignature: v("spouseSignature"), spouseSignedOn: v("spouseSignedOn"),
  };
  const rows = (kind) => [...form.querySelectorAll(`[data-row="${kind}"]`)].map((r) => (f) => r.querySelector(`[data-f="${kind}-${f}"]`).value.trim());
  rows("inc").forEach((g) => { const who = g("who"), job = g("job"), amount = money(g("amount")); if (who || job || amount) p.incomes.push({ who, job, amount }); });
  [["src", p.otherIncomes], ["gov", p.govIncomes]].forEach(([kind, list]) => rows(kind).forEach((g) => { const who = g("who"), source = g("source"), amount = money(g("amount")); if (who || source || amount) list.push({ who, source, amount }); }));
  const add = (list) => money(list.reduce((a, r) => a + r.amount, 0)); // every line added up, so totals and budgets read each kind as before
  p.income = { household: add(p.incomes), other: add(p.otherIncomes), government: add(p.govIncomes) };
  EXPENSES.forEach(([k]) => { p.expenses[k] = money(q(`[data-money="expenses.${k}"]`)); });
  rows("ins").forEach((g) => { const label = g("label"), amount = money(g("amount")); if (label || amount) p.insurance.push({ label, amount }); });
  rows("util").forEach((g) => { const label = g("label"), amount = money(g("amount")); if (label || amount) p.utilities.push({ label, amount }); });
  rows("debt").forEach((g) => { const label = g("label"), amount = money(g("amount")); if (label || amount) p.debts.push({ label, amount }); });
  delete p.expenses.water; delete p.expenses.power; delete p.expenses.transportation; // only on older forms
  p.expenses.insurance = add(p.insurance);
  p.expenses.utilities = add(p.utilities);
  p.expenses.debt = add(p.debts); // every debt added up, same as the jobs
  rows("oth").forEach((g) => { const label = g("label"), amount = money(g("amount")); if (label || amount) p.otherExpenses.push({ label, amount }); });
  rows("red").forEach((g) => { const label = g("label"), amount = money(g("amount")), by = g("by"); if (label || amount || by) p.reduce.push({ label, amount, by }); });
  rows("plan").forEach((g) => { const who = g("who"), need = g("need"), steps = g("steps"), when = g("when"); if (who || need || steps || when) p.plan.push({ who, need, steps, when }); });
  return p;
}

// A refresh or a dropped connection shouldn't lose a long form. Kept in
// sessionStorage, so it's gone when the tab closes. Files aren't kept.
// Each answer is kept under its own field's name, so adding a field never shifts the others.
const draftFields = (form) => [...form.querySelectorAll("input:not([type=file]):not([type=checkbox]), textarea")].map((el) => { const r = el.dataset.f && el.closest("[data-row]"); return [r ? `row:${r.dataset.row}:${[...r.parentElement.children].indexOf(r)}:${el.dataset.f}` : el.name || Object.entries(el.dataset).map((x) => x.join(":")).join(), el]; });
function saveDraft(form) {
  try {
    const d = {};
    draftFields(form).forEach(([k, el]) => { if (el.value) d[k] = el.value; });
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch { /* private mode */ }
}
function restoreDraft(form) {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}");
    Object.keys(d).forEach((k) => { const [t, kind, n] = k.split(":"); if (t === "row" && ROWS[kind]) while (form.querySelectorAll(`[data-row="${kind}"]`).length <= Math.min(Number(n), MAX_ROWS - 1)) addRow(form, kind); });
    draftFields(form).forEach(([k, el]) => { if (d[k] && (!el.value || el.type === "date")) el.value = d[k]; });
  } catch { /* nothing to restore */ }
}

async function submit(mount, form, token) {
  showErr(mount, "");
  const p = read(form);
  const need = [...form.querySelectorAll("input:not([type=checkbox]):not([type=file]), textarea")];
  const missing = need.filter(isMissing);
  need.forEach((el) => mark(el, missing.includes(el)));
  if (missing.length) { // each one is marked red, and the page goes to the first
    const e = mount.querySelector("#sr-err"); e.hidden = false;
    e.textContent = missing.length === 1 ? "One required answer is missing. It is marked in red." : `${missing.length} required answers are missing. They are marked in red.`;
    missing[0].focus({ preventScroll: true }); (missing[0].closest("label") || missing[0]).scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
  if (!form.elements.agree.checked) return showErr(mount, "Please tick the box above the Submit button.");

  const files = [];
  FILE_KINDS.forEach(([kind]) => picked[kind].forEach((f) => files.push({ file: f, meta: { id: newId(10), kind, name: f.name.slice(0, 140), size: f.size, type: f.type || "application/pdf", chunks: chunkCount(f.size) } })));
  const totalBytes = files.reduce((a, f) => a + f.file.size, 0) || 1;

  const btn = mount.querySelector("#sr-send");
  const prog = mount.querySelector("#sr-progress"), fill = mount.querySelector("#sr-bar-fill"), text = mount.querySelector("#sr-progress-text");
  btn.disabled = true; btn.textContent = "Submitting…"; prog.hidden = false;
  form.querySelectorAll("input, textarea, button").forEach((el) => { if (el !== btn) el.disabled = true; });

  const sid = newId(20);
  const t = totals(p), by = readBy(token); // their initials for the bishop's messages
  try {
    text.textContent = "Sending your answers…";
    await setDoc(doc(db, "selfReliance", sid), {
      ...p, totals: t, link: token, files: files.map((f) => f.meta),
      status: "new", complete: false, submittedAt: serverTimestamp(),
      ...(by ? { messagesRead: { initials: by.initials, spouseInitials: by.spouseInitials, at: new Date(by.at) } } : {}),
    });
    let sent = 0;
    for (const [i, f] of files.entries()) {
      text.textContent = `Uploading ${f.meta.name} (${i + 1} of ${files.length})…`;
      await uploadFile(sid, f.meta, f.file, (n) => { sent += n; fill.style.width = Math.min(100, Math.round((sent / totalBytes) * 100)) + "%"; });
    }
    fill.style.width = "100%";
    await updateDoc(doc(db, "selfReliance", sid), { complete: true });
    try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* fine */ }
    mount.innerHTML = `<div class="sr-card sr-msg sr-done"><div class="sr-tick">✓</div><h2>Thank you, ${esc(p.name.split(" ")[0])}</h2>
      <p>Your form has been submitted. This will be reviewed by our Self-Reliance Specialist before it is submitted to the bishop.</p>
      ${files.length ? `<p class="sr-help">${files.length} file${files.length === 1 ? " was" : "s were"} included.</p>` : ""}
      <p class="sr-help">You can close this page.</p></div>`;
    window.scrollTo({ top: 0 });
  } catch (err) {
    console.warn("[self-reliance] submit", err);
    form.querySelectorAll("input, textarea, button").forEach((el) => { el.disabled = false; });
    btn.textContent = "Submit"; prog.hidden = true;
    showErr(mount, err?.code === "permission-denied"
      ? "This link isn't accepting forms any more. Ask your bishop for a new link — what you typed is still here."
      : "Something interrupted the upload. Check your connection and press Submit again — what you typed is still here.");
  }
}
