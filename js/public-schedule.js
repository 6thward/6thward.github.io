// The Rising Generation Schedule by link (2026-12-26): schedule.html?s=TOKEN — reads the copy a leader shared
// (public/{token}, no sign-in) and shows it. Only what the schedule itself shows is in that copy.
import { db } from "./firebase-init.js?v=1798339172";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { RISING_CSS, RG_GROUPS, risingTable } from "./rising.js?v=1798339172";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export async function renderPublicSchedule(token, mount) {
  const fail = (msg) => { mount.innerHTML = `<div class="ps-msg">${msg}</div>`; };
  if (!token) return fail("This link is missing its code.");
  let snap;
  try { snap = await getDoc(doc(db, "public", token)); } catch { return fail("Couldn't load the schedule. Check your connection and try again."); }
  if (!snap.exists() || snap.data().kind !== "rising" || !snap.data().model) return fail("This schedule link is no longer active.");
  const m = snap.data().model;
  // a phone gets a list (one Sunday a card, Sundays with nobody on them left out); anything wider gets the table
  const cards = m.rows.filter((r) => r.off || r.cells.some((c) => (c.names || []).length)).map((r) => `<div class="ps-card${r.mo ? " ps-mo" : ""}"><div class="ps-week"><b>${esc(r.week)}</b>${r.kind ? `<span>${esc(r.kind)}</span>` : ""}</div>${r.off ? `<div class="ps-off">${esc(r.off)}</div>`
    : r.cells.map((c, i) => ((c.names || []).length ? `<div class="ps-line"><span>${esc(m.heads[i + 1])}</span><div>${c.names.map((x) => `<b${x.g ? ` class="grp-${x.g}"` : ""}>${esc(x.n)}</b>`).join("")}</div></div>` : "")).join("")}</div>`).join("");
  mount.innerHTML = `<style>${RISING_CSS}</style>
    <div class="ps-wide"><div class="ps-page">${risingTable(m)}</div></div>
    <div class="ps-narrow rg"><h1>${esc(m.title)}${m.label ? ` — ${esc(m.label)}` : ""}</h1><div class="sub">${esc(m.sub)} — as of ${esc(m.asOf)}</div>
      ${m.key?.length ? `<div class="key">${RG_GROUPS.filter(([g]) => m.key.includes(g)).map(([g, label]) => `<span class="grp-${g}">${esc(label)}</span>`).join("")}</div>` : ""}
      ${cards || `<p style="color:#555">Nobody is on the schedule yet.</p>`}</div>`;
  document.title = `${m.title}${m.label ? " — " + m.label : ""}`;
  return m;
}
