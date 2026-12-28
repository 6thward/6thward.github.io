// The Rising Generation Schedule by link (2026-12-26): schedule.html?s=TOKEN — reads the copy a leader shared
// (public/{token}, no sign-in) and shows it. Only what the schedule itself shows is in that copy.
import { db } from "./firebase-init.js?v=1798432097";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { RISING_CSS, RG_GROUPS, risingView, risingFilter, risingCanvas, canvasJpeg, canvasPdf } from "./rising.js?v=1798432097";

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
  let canShare = false;
  try { canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([new Blob(["x"])], "x.jpg", { type: "image/jpeg" })] })); } catch {}
  const download = (blob, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const draw = () => { const v = risingFilter(m, g), name = (ext) => `${v.title.replace(" · ", " ")}${v.label ? " - " + v.label : ""}.${ext}`;
    mount.innerHTML = `<style>${RISING_CSS}</style><div class="ps-filter">${groups.length > 1 ? [["all", "Everyone"], ...groups].map(([k, label]) => `<button type="button" data-g="${k}"${k === g ? ` class="on" aria-pressed="true"` : ""}>${label}</button>`).join("") : ""}
      <span class="ps-exp"><button type="button" class="ps-export" aria-haspopup="true" aria-expanded="false">Export ▾</button>
        <span class="ps-menu" hidden><button type="button" data-x="pdf">⬇ PDF</button><button type="button" data-x="jpg">⬇ JPEG (picture)</button>${canShare ? `<button type="button" data-x="share">📤 Share…</button>` : ""}<button type="button" data-x="print">🖨 Print</button></span></span></div>
      <div class="ps-page">${risingView(v)}</div>`;
    mount.querySelectorAll(".ps-filter button[data-g]").forEach((b) => b.addEventListener("click", () => { g = b.dataset.g; draw(); }));
    const menu = mount.querySelector(".ps-menu"), btn = mount.querySelector(".ps-export");
    const open = (on) => { menu.hidden = !on; btn.setAttribute("aria-expanded", on ? "true" : "false"); };
    btn.addEventListener("click", (e) => { e.stopPropagation(); open(menu.hidden); });
    const acts = { print: () => window.print(), jpg: () => download(canvasJpeg(risingCanvas(v)), name("jpg")), pdf: async () => download(await canvasPdf(risingCanvas(v)), name("pdf")),
      share: async () => { try { await navigator.share({ files: [new File([canvasJpeg(risingCanvas(v))], name("jpg"), { type: "image/jpeg" })], title: v.title }); } catch {} } };
    menu.querySelectorAll("button").forEach((b) => b.addEventListener("click", async (e) => { e.stopPropagation(); open(false); try { await acts[b.dataset.x](); } catch { alert("Couldn't make that file. Try again."); } }));
    document.title = `${v.title}${v.label ? " — " + v.label : ""}`; };
  document.addEventListener("click", () => { const menu = mount.querySelector(".ps-menu"); if (menu) menu.hidden = true; });
  draw();
  return m;
}
