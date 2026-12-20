// Birthdays — the parts with no page and no database in them (2026-12-13), so they can be tested alone:
//   * reading the ward "Birthday List" PDF's text into { m, d, name } rows
//   * "Last, First Middle" → "First Last"
//   * which birthdays go on a given Sunday's program
// Only the first name, the last name and the month + day are ever kept — the PDF's phone numbers and
// addresses are never read out of the name column, and the PDF itself is not stored anywhere.
// (The names in these comments are made up.)

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_IX = Object.fromEntries(MONTHS.map((m, i) => [m.toLowerCase(), i + 1]));
const DATE_RE = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?$/; // "3 Dec"
const SUFFIX_RE = /^(jr|sr|ii|iii|iv)\.?$/i;

// "Marlow, Tessa Jane Reed" → "Tessa Marlow" · "Abbot, Wren (Pike)" → "Wren Abbot" · "Vale, Orrin Jr" → "Orrin Vale Jr"
export function shortName(raw) {
  const s = String(raw || "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const i = s.indexOf(",");
  if (i < 0) return s;
  const last = s.slice(0, i).trim();
  const given = s.slice(i + 1).trim().split(" ").filter(Boolean);
  const suffix = given.length > 1 && SUFFIX_RE.test(given[given.length - 1]) ? given.pop() : "";
  return [given[0] || "", last, suffix].filter(Boolean).join(" ");
}

const parseDate = (str) => {
  const m = DATE_RE.exec(String(str || "").trim());
  if (!m) return null;
  const mon = MONTH_IX[m[2].toLowerCase()], d = Number(m[1]);
  return mon && d >= 1 && d <= 31 ? { m: mon, d } : null;
};

// pieces of text that sit on one line → [{ y, text }], top of the page first, each line read left to right
function toLines(list) {
  const rows = [];
  [...list].sort((a, b) => b.y - a.y || a.x - b.x).forEach((it) => {
    const r = rows.find((q) => Math.abs(q.y - it.y) < 2.5);
    if (r) r.parts.push(it); else rows.push({ y: it.y, parts: [it] });
  });
  return rows.map((r) => ({ y: r.y, text: r.parts.sort((a, b) => a.x - b.x).map((p) => p.str.trim()).join(" ").replace(/\s+/g, " ").trim() }));
}

// pages: [[{ str, x, y }]] — each page's text pieces with where they sit (y grows upward, as in a PDF).
// The list is a table: Birthday | Name | (Age) | Phone Number | Street Address. The header row gives the columns;
// each date in the Birthday column takes the Name-column text level with it.
export function parseBirthdayPages(pages) {
  const out = [];
  let skipped = 0;
  for (const items of pages) {
    const clean = items.filter((it) => String(it.str || "").trim());
    const head = (re) => clean.filter((it) => re.test(it.str.trim())).sort((a, b) => b.y - a.y)[0];
    const hName = head(/^Name$/i), hPhone = head(/^Phone(\s+Number)?$/i), hBirth = head(/^Birthday$/i);
    if (!hName || !hBirth || Math.abs(hName.y - hBirth.y) > 4) { out.push(...parseByLines(clean)); continue; }
    // the Name column ends where the next column's heading starts — Phone Number in the older report,
    // Age in the newer one (2026-12-20); ages are never read
    const nextHead = clean.filter((it) => Math.abs(it.y - hName.y) <= 4 && it.x > hName.x + 5).sort((a, b) => a.x - b.x)[0];
    const nameX = hName.x - 3, phoneX = nextHead ? nextHead.x - 3 : hPhone ? hPhone.x - 3 : Infinity, topY = hName.y - 2;
    const below = clean.filter((it) => it.y < topY);
    const dates = toLines(below.filter((it) => it.x < nameX)).map((l) => ({ y: l.y, date: parseDate(l.text), names: [] })).filter((l) => l.date);
    toLines(below.filter((it) => it.x >= nameX && it.x < phoneX)).forEach((l) => {
      let best = null;
      dates.forEach((dt) => { if (!best || Math.abs(dt.y - l.y) < Math.abs(best.y - l.y)) best = dt; });
      if (best && Math.abs(best.y - l.y) <= 16) best.names.push(l); // a long name can wrap onto a second line; the page footer is far away
    });
    dates.forEach((dt) => {
      const name = shortName(dt.names.sort((a, b) => b.y - a.y).map((n) => n.text).join(" "));
      if (name) out.push({ ...dt.date, name }); else skipped++;
    });
  }
  return { rows: out, skipped };
}

// no table header found on a page: read it line by line — "3 Dec Marlow, Tessa Jane (555) 010-0199"
function parseByLines(items) {
  const out = [];
  toLines(items).forEach((l) => {
    const m = /^(\d{1,2}\s+[A-Za-z]{3})\s+([^,\d]+,\s*[^\d]+?)(?=\s+\(\d{3}\)|\s+\d{3}-\d{4}|\s+\d|$)/.exec(l.text);
    const date = m && parseDate(m[1]);
    if (date) { const name = shortName(m[2]); if (name) out.push({ ...date, name }); }
  });
  return out;
}

// ---- which birthdays print on a Sunday's program ----
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDays = (isoDate, n) => { const d = new Date(isoDate + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

// The Sunday itself through Saturday. When the NEXT Sunday has no sacrament meeting (General Conference,
// stake conference), that week's birthdays are printed too — otherwise those names would never be on a program.
// noMeeting(isoSunday) → true when there is no ward sacrament meeting that Sunday.
// → [{ from, to, extra, days: [{ date, names: [] }] }] — the program's own week first, then any conference weeks
export function weekBirthdays(list, sundayISO, noMeeting = () => false) {
  const byDay = new Map();
  (list || []).forEach((b) => { const k = b.m + "-" + b.d; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(b.name); });
  const week = (start, extra) => {
    const days = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(start, i);
      const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
      const names = [...(byDay.get(m + "-" + d) || [])];
      if (m === 2 && d === 28 && !isLeap(y)) names.push(...(byDay.get("2-29") || [])); // Feb 29 birthdays, in a year without one
      if (names.length) days.push({ date, names: names.sort((a, b) => a.localeCompare(b)) });
    }
    return { from: start, to: addDays(start, 6), extra, days };
  };
  const out = [week(sundayISO, false)];
  let next = addDays(sundayISO, 7);
  for (let n = 0; n < 3 && noMeeting(next); n++) { out.push(week(next, true)); next = addDays(next, 7); }
  return out;
}
export const birthdayCount = (weeks) => (weeks || []).reduce((n, w) => n + w.days.reduce((k, d) => k + d.names.length, 0), 0);
