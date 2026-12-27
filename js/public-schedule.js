// The Rising Generation Schedule by link (2026-12-26): schedule.html?s=TOKEN — reads the copy a leader shared
// (public/{token}, no sign-in) and shows it. Only what the schedule itself shows is in that copy.
import { db } from "./firebase-init.js?v=1798340914";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { RISING_CSS, risingView } from "./rising.js?v=1798340914";

export async function renderPublicSchedule(token, mount) {
  const fail = (msg) => { mount.innerHTML = `<div class="ps-msg">${msg}</div>`; };
  if (!token) return fail("This link is missing its code.");
  let snap;
  try { snap = await getDoc(doc(db, "public", token)); } catch { return fail("Couldn't load the schedule. Check your connection and try again."); }
  if (!snap.exists() || snap.data().kind !== "rising" || !snap.data().model) return fail("This schedule link is no longer active.");
  const m = snap.data().model;
  // a phone gets a list (one Sunday a card); anything wider gets the table — the same view the app shows
  mount.innerHTML = `<style>${RISING_CSS}</style><div class="ps-page">${risingView(m)}</div>`;
  document.title = `${m.title}${m.label ? " — " + m.label : ""}`;
  return m;
}
