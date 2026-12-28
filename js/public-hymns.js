// The hymns for one Sunday (2026-12-26): p?TOKEN — where the code on the printed program lands. Reads that Sunday's
// shared program (public/{token}, no sign-in) and lists only its hymns, in order, each with a button to its lyrics on
// the Church's site. The app links to the lyrics and never copies them; that page is the Church's, so it can't be
// restyled from here (their site does not allow being shown inside another page).
import { db } from "./firebase-init.js?v=1798432097";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { hymnWordsUrl } from "./hymn-links.js?v=1798432097";
import { versesLabel } from "./verses.js?v=1798432097";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LABELS = { openingHymn: "Opening Hymn", sacramentHymn: "Sacrament Hymn", intermediateHymn: "Intermediate Hymn", closingHymn: "Closing Hymn" };

export async function renderPublicHymns(token, mount) {
  const fail = (msg) => { mount.innerHTML = `<div class="hy-msg">${msg}</div>`; };
  if (!token) return fail("This link is missing its program code.");
  let snap;
  try { snap = await getDoc(doc(db, "public", token)); } catch { return fail("Couldn't load the hymns. Check your connection and try again."); }
  if (!snap.exists() || snap.data().kind === "rising") return fail("This program link is no longer active.");
  const d = snap.data();
  // the hymns, in the order they are sung: the four hymn slots, and in a music meeting each congregational hymn
  const hymns = (d.items || []).map((it) => {
    if (LABELS[it.kind]) return it.num || it.title ? { label: d.labels?.[it.kind] || LABELS[it.kind], num: it.num, title: it.title, verses: it.verses } : null;
    if (it.songKind === "cong" && (it.songNum || it.songTitle)) return { label: "Hymn", num: it.songNum, title: it.songTitle, verses: "" };
    return null;
  }).filter(Boolean);
  const when = d.date ? new Date(d.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "";
  const today = new Date(), iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const card = (h) => { const url = hymnWordsUrl(h.num), vs = versesLabel(h.verses);
    return `<div class="hy-card"><div class="hy-k">${esc(h.label)}</div><div class="hy-t">${h.num ? `<b>#${esc(h.num)}</b> ` : ""}${esc(h.title || "")}</div>${vs ? `<div class="hy-v">${esc(vs)}</div>` : ""}
      ${url ? `<a class="hy-b" href="${esc(url)}">See the lyrics ›</a>` : `<div class="hy-none">The lyrics for this hymn are not online. Please use a hymnbook.</div>`}</div>`; };
  mount.innerHTML = `<div class="hy-page">
    <div class="hy-ward">${esc(d.settings?.wardName || "")}</div>
    <h1>${d.date === iso ? "Today’s hymns" : "Hymns"}</h1>
    <div class="hy-date">${esc(when)}</div>
    ${hymns.length ? hymns.map(card).join("") : `<div class="hy-msg">No hymns have been chosen for this Sunday yet.</div>`}
    ${hymns.length ? `<p class="hy-tip">To make the lyrics bigger, spread two fingers on the screen, or tap <b>aA</b> in the address bar.</p>` : ""}
    <a class="hy-prog" href="program.html?p=${encodeURIComponent(token)}">See the program</a>
  </div>`;
  document.title = `Hymns · ${when}`;
  return { hymns, date: d.date };
}
