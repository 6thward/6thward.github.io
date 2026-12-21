// Small shared UI helpers: modal, toast, date formatting.

const backdrop = document.getElementById("modal-backdrop");
let modalEl = document.getElementById("modal");

export function openModal(html) {
  // Replace the modal element with a fresh one on every open. Callers attach
  // delegated listeners directly to the modal element; reusing it would let
  // those listeners pile up across opens (e.g. one "+ Add" click inserting
  // several rows). A fresh element also resets any modal-wide class.
  const fresh = document.createElement("div");
  fresh.id = "modal";
  fresh.className = "modal";
  fresh.innerHTML = html;
  modalEl.replaceWith(fresh);
  modalEl = fresh;
  backdrop.classList.remove("hidden");
  backdrop.scrollTop = 0; // always open at the top, not where the last modal left off
  return modalEl;
}

export function closeModal() {
  backdrop.classList.add("hidden");
  modalEl.innerHTML = "";
}

backdrop.addEventListener("click", (e) => {
  if (e.target === backdrop) closeModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeModal();
});

let toastTimer;
export function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 2600);
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

// "2026-08-23" -> "Sun, Aug 23"
export function fmtDate(iso, opts = {}) {
  if (!iso) return "";
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric",
    ...(opts.year ? { year: "numeric" } : {}),
  });
}

// An activity with several sessions (Jordan, 2026-12-20: stake conference — Saturday 4 pm and 7 pm, Sunday 10 am;
// general conference the same). sessions: [{date, time, label}], two or more; a single one is just the activity's
// own date and time, so it comes back as an empty list.
export const cleanSessions = (raw) => {
  const l = (Array.isArray(raw) ? raw : []).filter((x) => x && /^\d{4}-\d{2}-\d{2}$/.test(x.date || ""))
    .map((x) => ({ date: x.date, time: /^\d{2}:\d{2}$/.test(x.time || "") ? x.time : "", label: String(x.label || "").replace(/\s+/g, " ").trim() }))
    .sort((a, b) => (a.date + (a.time || "99")).localeCompare(b.date + (b.time || "99")));
  return l.length >= 2 ? l : [];
};
const sessDay = (iso) => new Date(iso + "T12:00:00");
// the days it covers: "Jan 9–10", "Jan 31 – Feb 1", or one day "Sat, Jan 9" (long: "January 9–10", "Saturday, January 9")
export function sessionSpan(sessions, long = false) {
  const a = sessions[0].date, b = sessions[sessions.length - 1].date, m = long ? "long" : "short", f = (d, o) => sessDay(d).toLocaleDateString("en-US", o);
  if (a === b) return f(a, { weekday: m, month: m, day: "numeric" });
  return a.slice(0, 7) === b.slice(0, 7) ? `${f(a, { month: m, day: "numeric" })}–${sessDay(b).getDate()}` : `${f(a, { month: m, day: "numeric" })} – ${f(b, { month: m, day: "numeric" })}`;
}
// one short label a session: ["Sat 4pm Leadership", "Sat 7pm", "Sun 10am"] (no weekday when they are all the same day)
export function sessionLabels(sessions) {
  const oneDay = sessions.every((x) => x.date === sessions[0].date);
  return sessions.map((x) => [oneDay ? "" : sessDay(x.date).toLocaleDateString("en-US", { weekday: "short" }), x.time ? fmtTime(x.time) : "", x.label].filter(Boolean).join(" "));
}
export function fmtTime(hhmm) {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number);
  const ampm = h >= 12 ? "pm" : "am";
  const h12 = h % 12 || 12;
  return m ? `${h12}:${String(m).padStart(2, "0")}${ampm}` : `${h12}${ampm}`;
}

// The Sunday that is "next" (2026-12-20): today on a Sunday morning, but once church is over — 2:00 pm —
// it is the following Sunday. Used by the Sacrament Mtg page, the Program preview, Birthdays and Announcements.
export const SUNDAY_ROLLOVER_HOUR = 14;
export function comingSundayISO(now = new Date()) {
  const d = new Date(now);
  const add = d.getDay() === 0 ? (d.getHours() >= SUNDAY_ROLLOVER_HOUR ? 7 : 0) : 7 - d.getDay();
  d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + add);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
