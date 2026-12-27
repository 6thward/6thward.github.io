// The Rising Generation Schedule by link (2026-12-26): schedule.html?s=TOKEN — reads the copy a leader shared
// (public/{token}, no sign-in) and shows it. Only what the schedule itself shows is in that copy.
import { db } from "./firebase-init.js?v=1798341919";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { RISING_CSS, RG_GROUPS, risingView, risingFilter } from "./rising.js?v=1798341919";

export async function renderPublicSchedule(token, mount) {
  const fail = (msg) => { mount.innerHTML = `<div class="ps-msg">${msg}</div>`; };
  if (!token) return fail("This link is missing its code.");
  let snap;
  try { snap = await getDoc(doc(db, "public", token)); } catch { return fail("Couldn't load the schedule. Check your connection and try again."); }
  if (!snap.exists() || snap.data().kind !== "rising" || !snap.data().model) return fail("This schedule link is no longer active.");
  const m = snap.data().model;
  // a phone gets a list (one Sunday a card); anything wider gets the table — the same view the app shows.
  // A link for everyone can be narrowed to one group here (Jordan 2026-12-26); a link made for one group has only that group.
  const groups = m.filter === "all" || !m.filter ? RG_GROUPS.filter(([g]) => (m.key || []).includes(g)) : [];
  let g = "all";
  const draw = () => { const v = risingFilter(m, g);
    mount.innerHTML = `<style>${RISING_CSS}</style>${groups.length > 1 ? `<div class="ps-filter" role="group" aria-label="Show">${[["all", "Everyone"], ...groups].map(([k, label]) => `<button type="button" data-g="${k}"${k === g ? ` class="on" aria-pressed="true"` : ""}>${label}</button>`).join("")}</div>` : ""}<div class="ps-page">${risingView(v)}</div>`;
    mount.querySelectorAll(".ps-filter button").forEach((b) => b.addEventListener("click", () => { g = b.dataset.g; draw(); }));
    document.title = `${v.title}${v.label ? " — " + v.label : ""}`; };
  draw();
  return m;
}
