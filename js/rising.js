// Rising Generation Schedule — the parts shared by the leaders' window and the no-sign-in link (2026-12-26).
// Jordan: make it something to send to people — a PDF, a JPEG, or a link — with a filter for Primary, Young Men,
// Young Women or everyone.
//
// Everything here works from one plain "model" (built in sacrament.js from the Sunday plans):
//   { title, label, sub, asOf, heads: ["Week", "Primary speaker", …], key: ["p","ym","yw"],
//     rows: [{ week: "Jan 3", kind: "Fast & Testimony", mo: true, off: "Stake Conference — no sacrament meeting" | "",
//              cells: [{ names: [{ n: "First Last", g: "p" | "ym" | "yw" | "" }], ph: "RS", blank: true }] }] }
// No imports: the public page loads this file on its own.

export const RG_GROUPS = [["p", "Primary"], ["ym", "Young Men"], ["yw", "Young Women"]];
const COLORS = { p: ["#fdefc3", "#5c4300"], ym: ["#d6e7fb", "#0f3d73"], yw: ["#f9d9e6", "#7a1f46"] };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// "First Last" → "First L." (for a copy that goes further than the ward)
export const shortName = (name) => { const w = String(name || "").trim().split(/\s+/).filter(Boolean); return w.length < 2 ? w.join("") : `${w.slice(0, -1).join(" ")} ${w[w.length - 1][0].toUpperCase()}.`; };

// One group out of a schedule for everyone: only their names and only the columns they use. Every week still shows,
// empty or not, so the open Sundays can be seen (Jordan 2026-12-26). Used by the app's filter and by the filter on
// the link page (which only has the shared copy to work from).
export function risingFilter(m, g) {
  if (!g || g === "all") return m;
  let rows = m.rows.map((r) => (r.off ? r : { ...r, cells: r.cells.map((c) => ({ names: (c.names || []).filter((x) => x.g === g), ...(c.blank ? { blank: true } : {}) })) }));
  let keep = m.heads.slice(1).map((_, i) => rows.some((r) => !r.off && r.cells[i].names.length));
  const any = keep.some(Boolean); if (!any) keep = keep.map(() => true);
  rows = rows.map((r) => (r.off ? r : { ...r, cells: r.cells.filter((_, i) => keep[i]) }));
  return { ...m, filter: g, label: (RG_GROUPS.find(([k]) => k === g) || [])[1] || "", sub: "Speakers and prayers",
    heads: [m.heads[0], ...m.heads.slice(1).filter((_, i) => keep[i])], key: any ? [g] : [], rows };
}

// ---- as a table (the print window and the link) ----
export const RISING_CSS = `
  .rg-top { display: flex; justify-content: space-between; align-items: flex-end; gap: .2in; flex-wrap: wrap; }
  .rg h1 { font-size: 13pt; margin: 0 0 .02in; } .rg .sub { color: #555; font-size: 8pt; margin-bottom: .07in; }
  .rg table { border-collapse: collapse; width: 100%; } .rg thead { display: table-header-group; } .rg tr { break-inside: avoid; }
  .rg th, .rg td { border: 1px solid #c9ced6; padding: 2.5px 6px; text-align: left; vertical-align: top; }
  .rg.tight th, .rg.tight td { padding: 1px 6px; }
  .rg thead th { background: #eaf1f8; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .03em; }
  .rg tbody th { white-space: nowrap; width: 1%; font-weight: 700; } .rg tbody th .k { margin-left: .5em; font-weight: 400; font-size: 7pt; color: #555; }
  .rg td.off { background: #f1f2f4; color: #777; font-style: italic; font-size: 8pt; } .rg td.ph { color: #9aa1ab; font-style: italic; }
  .rg .grp-p { background: #fdefc3; color: #5c4300; } .rg .grp-ym { background: #d6e7fb; color: #0f3d73; } .rg .grp-yw { background: #f9d9e6; color: #7a1f46; }
  .rg .key { display: flex; gap: .14in; font-size: 8.5pt; margin-bottom: .07in; } .rg .key span { padding: 1.5px 9px; border-radius: 3px; font-weight: 600; }
  .rg td .chip { padding: 0 5px; border-radius: 3px; margin-right: 3px; } .rg tr.mo > * { border-top: 1.6px solid #6b7480; }
  /* a Sunday with no sacrament meeting (stake / general conference): darker, with a diagonal pattern (Jordan 2026-12-26) */
  .rg tr.nomtg > th { background: #d9dde3; } .rg tr.nomtg > td.off, .rg-card.rg-nomtg { background: repeating-linear-gradient(135deg, #d9dde3 0 7px, #c6ccd4 7px 14px); color: #333; font-weight: 600; }
  .rg-cards { display: none; }
  @media (max-width: 640px) {
    .rg-view .rg-wide { display: none; } .rg-view .rg-cards { display: block; }
    .rg-cards h1 { font-size: 1.15rem; margin: .2rem 0 .1rem; } .rg-cards .sub { font-size: .8rem; margin-bottom: .5rem; } .rg-cards .key { flex-wrap: wrap; gap: .4rem; font-size: .8rem; margin-bottom: .6rem; }
    .rg-card { background: #fff; border: 1px solid #e1e5ea; border-radius: 10px; padding: .5rem .7rem .55rem; margin-bottom: .45rem; } .rg-card.rg-mo { margin-top: 1rem; }
    .rg-week { display: flex; align-items: baseline; gap: .5rem; margin-bottom: .2rem; } .rg-week b { font-size: 1rem; } .rg-week span { font-size: .78rem; color: #5b6675; }
    .rg-off { font-size: .85rem; font-style: italic; color: #333; }
    .rg-line { display: grid; grid-template-columns: 7.2rem minmax(0, 1fr); gap: .5rem; align-items: start; font-size: .92rem; padding: .12rem 0; } .rg-line > span { color: #5b6675; font-size: .8rem; padding-top: .12rem; }
    .rg-line b { display: inline-block; font-weight: 600; border-radius: 4px; padding: 0 .35rem; margin: 0 .25rem .15rem 0; }
  }
  @media print { .rg-view .rg-wide { display: block !important; } .rg-view .rg-cards { display: none !important; } }`;
export function risingTable(m) {
  const cell = (c) => { const l = c.names || [];
    if (!l.length) return c.blank ? `<td class="off"></td>` : `<td class="${c.ph ? "ph" : ""}">${esc(c.ph || "")}</td>`;
    return l.length === 1 ? `<td${l[0].g ? ` class="grp-${l[0].g}"` : ""}>${esc(l[0].n)}</td>` : `<td>${l.map((x) => `<span${x.g ? ` class="grp-${x.g} chip"` : ""}>${esc(x.n)}</span>`).join(" ")}</td>`; };
  const body = m.rows.map((r) => `<tr${r.mo || r.off ? ` class="${[r.mo ? "mo" : "", r.off ? "nomtg" : ""].filter(Boolean).join(" ")}"` : ""}><th>${esc(r.week)}${r.kind ? `<span class="k">${esc(r.kind)}</span>` : ""}</th>${r.off ? `<td colspan="${m.heads.length - 1}" class="off">${esc(r.off)}</td>` : r.cells.map(cell).join("")}</tr>`).join("");
  return `<div class="rg${m.rows.length > 40 ? " tight" : ""}">
    <div class="rg-top"><div><h1>${esc(m.title)}${m.label ? ` — ${esc(m.label)}` : ""}</h1><div class="sub">${esc(m.sub)} — as of ${esc(m.asOf)}</div></div>
      ${m.key?.length ? `<div class="key">${RG_GROUPS.filter(([g]) => m.key.includes(g)).map(([g, label]) => `<span class="grp-${g}">${esc(label)}</span>`).join("")}</div>` : ""}</div>
    ${m.rows.length ? `<table><thead><tr>${m.heads.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>` : `<p style="color:#555">Nobody is on the schedule yet.</p>`}
  </div>`;
}

// What a person reads on a screen: the table, or on a phone one card a Sunday (every Sunday, empty or not).
export function risingView(m) {
  const cards = m.rows.map((r) => `<div class="rg-card${r.mo ? " rg-mo" : ""}${r.off ? " rg-nomtg" : ""}"><div class="rg-week"><b>${esc(r.week)}</b>${r.kind ? `<span>${esc(r.kind)}</span>` : ""}</div>${r.off ? `<div class="rg-off">${esc(r.off)}</div>`
    : r.cells.map((c, i) => ((c.names || []).length ? `<div class="rg-line"><span>${esc(m.heads[i + 1])}</span><div>${c.names.map((x) => `<b${x.g ? ` class="grp-${x.g}"` : ""}>${esc(x.n)}</b>`).join("")}</div></div>` : "")).join("")}</div>`).join("");
  return `<div class="rg-view"><div class="rg-wide">${risingTable(m)}</div>
    <div class="rg-cards rg"><h1>${esc(m.title)}${m.label ? ` — ${esc(m.label)}` : ""}</h1><div class="sub">${esc(m.sub)} — as of ${esc(m.asOf)}</div>
      ${m.key?.length ? `<div class="key">${RG_GROUPS.filter(([g]) => m.key.includes(g)).map(([g, label]) => `<span class="grp-${g}">${esc(label)}</span>`).join("")}</div>` : ""}
      ${cards || `<p style="color:#555">Nobody is on the schedule yet.</p>`}</div></div>`;
}

// ---- as a picture: one drawing, used for the JPEG and the PDF ----
// A letter page at 200 dots an inch (1700 × 2200); a short schedule makes a shorter picture.
export function risingCanvas(m) {
  const W = 1700, PAGE_H = 2200, M = 76, FONT = `-apple-system, "Segoe UI", Helvetica, Arial, sans-serif`;
  const n = m.rows.length, cols = m.heads.length;
  const TOP = M + 118, HEAD_H = 40;                          // the title block, then the table's heading row
  const rowH = Math.max(27, Math.min(44, Math.floor((PAGE_H - M - TOP - HEAD_H - 34) / Math.max(n, 1))));
  const H = Math.min(PAGE_H, TOP + HEAD_H + n * rowH + 34 + M);
  const cv = document.createElement("canvas"); cv.width = W; cv.height = Math.max(H, 420);
  const g = cv.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
  const font = (px, w = 400, it = false) => { g.font = `${it ? "italic " : ""}${w} ${px}px ${FONT}`; };
  const fit = (text, maxW) => { let t = String(text); if (g.measureText(t).width <= maxW) return t; while (t.length > 1 && g.measureText(t + "…").width > maxW) t = t.slice(0, -1); return t + "…"; };
  g.textBaseline = "middle";
  // title, the line under it, and the colour key on the right
  font(40, 700); g.fillStyle = "#111"; g.fillText(fit(`${m.title}${m.label ? ` — ${m.label}` : ""}`, W - 2 * M), M, M + 24);
  font(22); g.fillStyle = "#555"; g.fillText(`${m.sub} — as of ${m.asOf}`, M, M + 68);
  let kx = W - M; font(22, 600);
  [...RG_GROUPS].reverse().filter(([k]) => (m.key || []).includes(k)).forEach(([k, label]) => { const w = g.measureText(label).width + 36; kx -= w;
    g.fillStyle = COLORS[k][0]; g.fillRect(kx, M + 50, w, 36); g.fillStyle = COLORS[k][1]; g.fillText(label, kx + 18, M + 69); kx -= 14; });
  if (!n) { font(26); g.fillStyle = "#555"; g.fillText("Nobody is on the schedule yet.", M, TOP + 40); return cv; }
  // columns: the week first, the rest share what is left
  const tableW = W - 2 * M, weekW = Math.round(tableW * (cols > 3 ? 0.19 : 0.24)), colW = (tableW - weekW) / (cols - 1);
  const x = (i) => M + (i === 0 ? 0 : weekW + (i - 1) * colW), w = (i) => (i === 0 ? weekW : colW);
  const fs = Math.max(17, Math.min(25, Math.round(rowH * 0.6)));
  // heading row
  g.fillStyle = "#eaf1f8"; g.fillRect(M, TOP, tableW, HEAD_H);
  font(17, 700); g.fillStyle = "#111"; m.heads.forEach((h, i) => g.fillText(fit(h.toUpperCase(), w(i) - 20), x(i) + 10, TOP + HEAD_H / 2 + 1));
  // rows
  m.rows.forEach((r, ri) => { const y = TOP + HEAD_H + ri * rowH, mid = y + rowH / 2 + 1;
    font(fs, 700); g.fillStyle = "#111"; const wk = r.week; g.fillText(wk, x(0) + 10, mid);
    if (r.kind) { const wkW = g.measureText(wk).width; font(Math.round(fs * 0.74)); g.fillStyle = "#555"; g.fillText(fit(r.kind, weekW - wkW - 34), x(0) + 10 + wkW + 12, mid + 1); }
    if (r.off) { // no sacrament meeting: the whole row darker, with diagonal lines
      g.save(); g.beginPath(); g.rect(M, y, tableW, rowH); g.clip(); g.fillStyle = "#d9dde3"; g.fillRect(M, y, tableW, rowH);
      g.strokeStyle = "#c6ccd4"; g.lineWidth = 7; g.beginPath(); for (let dx = x(1) - rowH; dx < M + tableW + rowH; dx += 20) { g.moveTo(dx, y + rowH); g.lineTo(dx + rowH, y); } g.stroke(); g.restore();
      font(fs, 700); g.fillStyle = "#111"; g.fillText(r.week, x(0) + 10, mid);
      font(Math.round(fs * 0.86), 600, true); g.fillStyle = "#333"; g.fillText(fit(r.off, tableW - weekW - 20), x(1) + 10, mid); return; }
    r.cells.forEach((c, ci) => { const i = ci + 1, l = c.names || [];
      if (!l.length) { if (c.blank) { g.fillStyle = "#f1f2f4"; g.fillRect(x(i), y, w(i), rowH); } else if (c.ph) { font(fs, 400, true); g.fillStyle = "#9aa1ab"; g.fillText(c.ph, x(i) + 10, mid); } return; }
      if (l.length === 1) { const col = COLORS[l[0].g];
        if (col) { g.fillStyle = col[0]; g.fillRect(x(i), y, w(i), rowH); }
        font(fs); g.fillStyle = col ? col[1] : "#111"; g.fillText(fit(l[0].n, w(i) - 20), x(i) + 10, mid); return; }
      // two or more in one box: each on its own shaded chip, squeezed to fit
      let cx = x(i) + 8; const each = (w(i) - 16 - 8 * (l.length - 1)) / l.length; font(Math.round(fs * 0.9));
      l.forEach((p) => { const col = COLORS[p.g], t = fit(p.n, each - 12), tw = Math.min(each, g.measureText(t).width + 12);
        if (col) { g.fillStyle = col[0]; g.fillRect(cx, y + 3, tw, rowH - 6); }
        g.fillStyle = col ? col[1] : "#111"; g.fillText(t, cx + 6, mid); cx += tw + 8; }); });
  });
  // grid lines (a heavier one where a month begins)
  const bottom = TOP + HEAD_H + n * rowH;
  g.strokeStyle = "#c9ced6"; g.lineWidth = 2; g.beginPath();
  for (let i = 0; i <= cols; i++) { const lx = Math.round(i === cols ? M + tableW : x(i)); const offRows = m.rows.map((r) => !!r.off);
    if (i === 0 || i === 1 || i === cols) { g.moveTo(lx, TOP); g.lineTo(lx, bottom); }
    else { g.moveTo(lx, TOP); g.lineTo(lx, TOP + HEAD_H); m.rows.forEach((r, ri) => { if (!offRows[ri]) { const y = TOP + HEAD_H + ri * rowH; g.moveTo(lx, y); g.lineTo(lx, y + rowH); } }); } }
  for (let ri = 0; ri <= n; ri++) { const y = TOP + HEAD_H + ri * rowH; g.moveTo(M, y); g.lineTo(M + tableW, y); }
  g.moveTo(M, TOP); g.lineTo(M + tableW, TOP); g.stroke();
  g.strokeStyle = "#6b7480"; g.lineWidth = 3; g.beginPath();
  m.rows.forEach((r, ri) => { if (r.mo) { const y = TOP + HEAD_H + ri * rowH; g.moveTo(M, y); g.lineTo(M + tableW, y); } }); g.stroke();
  return cv;
}
// Made at once (toDataURL), not in the background (toBlob): a background picture can arrive late, after the filter changed.
export function canvasJpeg(cv, q = 0.92) {
  const url = cv.toDataURL("image/jpeg", q), bin = atob(url.slice(url.indexOf(",") + 1)), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "image/jpeg" });
}

// A one-page PDF (letter) holding the picture: no library needed — a PDF can carry a JPEG as it is.
export async function canvasPdf(cv) {
  const jpg = new Uint8Array(await canvasJpeg(cv, 0.93).arrayBuffer());
  const PW = 612, PH = 792, k = Math.min(PW / cv.width, PH / cv.height); // fit the page, never stretch
  const w = Math.round(cv.width * k * 100) / 100, h = Math.round(cv.height * k * 100) / 100, x0 = Math.round(((PW - w) / 2) * 100) / 100, y0 = Math.round((PH - h) * 100) / 100;
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const push = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (id, body) => { offs[id] = len; push(`${id} 0 obj\n${body}\nendobj\n`); };
  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offs[4] = len; push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); push(jpg); push("\nendstream\nendobj\n");
  const draw = `q ${w} 0 0 ${h} ${x0} ${y0} cm /Im0 Do Q`;
  obj(5, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  const xref = len;
  push(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((i) => String(offs[i]).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
