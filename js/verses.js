// Hymn verses, in words. On its own (no imports) so the hymns page, which has no app around it, can use it too.
// Which verses of a hymn to sing (2026-12-26): typed loosely ("1,2,3,5", "1 and 4", "1-3", "all 5") and printed tidily.
// Nothing typed = nothing printed. Anything that isn't numbers prints as typed.
export function versesLabel(v) {
  const s = String(v || "").trim().replace(/^(verses?|vss?|vs|v)\.?\s*(?=\d|all\b)/i, "");
  if (!s) return "";
  if (/^all\b/i.test(s)) { const n = (s.match(/\d+/) || [])[0]; return n ? `All ${n} verses` : /^all( verses)?$/i.test(s) ? "All verses" : s[0].toUpperCase() + s.slice(1); }
  const t = s.replace(/\s*[-–]\s*/g, "–").replace(/\band\b|&|\+/gi, ",");
  if (!/^[\d\s,–]+$/.test(t)) return s;
  const parts = t.split(/[,\s]+/).filter(Boolean);
  if (!parts.length) return "";
  if (parts.length === 1) return `${parts[0].includes("–") ? "Verses" : "Verse"} ${parts[0]}`;
  return `Verses ${parts.slice(0, -1).join(", ")} & ${parts[parts.length - 1]}`;
}
