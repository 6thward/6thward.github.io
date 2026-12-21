// Reading a member's own words for what kind of help they are asking for (Jordan, 2026-12-21).
// The form does not ask people to pick a type; this suggests one — Food, Clothing & Goods, Financial Assistance —
// from what they wrote, for a leader to confirm. It is word matching, nothing more: a suggestion, never the request.
// No imports, so the public form and the leaders' page can both use it.

const FOOD = /\b(food|grocer(y|ies)|meals?|hungry|formula|pantry|storehouse|food order|something to eat)\b/i;
const GOODS = /\b(cloth(es|ing)|coats?|jackets?|shoes|boots|beds?|mattress(es)?|bedding|blankets?|furniture|couch|table|dresser|diapers?|wipes|crib|car ?seat|stroller|dishes|appliances?|washer|dryer|fridge|refrigerator|microwave|school supplies|household (items|goods)|deseret industries|d\.?i\.? order)\b/i;
// a named bill or cost: clearly financial
const MONEY = /\b(rent|mortgage|deposit|evict(ion|ed)?|utilit(y|ies)|power bill|electric(ity)?( bill)?|gas bill|water bill|heat(ing)?( bill)?|phone bill|internet|car (repair|payment|insurance|registration)|auto repair|insurance|medical (bills?|costs?)|hospital bill|doctor|dental|dentist|prescriptions?|medicine|medication|co-?pay|tuition|child ?care|day ?care|gas money|bus pass|funeral)\b/i;
// money words that do not say what for: financial, but not specific on their own
const WEAK = /\b(bills?|behind|money|cash|financial(ly)?|finances|debts?|loans?|payments?|pay|afford|broke|income|expenses)\b/i;
const AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?|\b(\d{1,3}(?:,\d{3})+|\d{2,6})\s?(?:dollars|bucks)\b/gi;

// → { types: [{ type: "food" | "goods" | "financial", amount? }], vague: true when a leader would have to ask what they need }
export function suggestRequest(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return { types: [], vague: false, empty: true };
  let sum = 0, any = false;
  for (const m of t.matchAll(AMOUNT)) { const n = Number(String(m[1] || m[2]).replace(/,/g, "")); if (isFinite(n) && n > 0) { sum += n; any = true; } }
  const named = MONEY.test(t), weak = WEAK.test(t);
  const types = [];
  if (FOOD.test(t)) types.push({ type: "food" });
  if (GOODS.test(t)) types.push({ type: "goods" });
  if (named || any || weak) types.push(any ? { type: "financial", amount: sum } : { type: "financial" });
  // nothing recognisable, or only "behind on bills" with no bill named and no amount
  const vague = !types.length || (types.length === 1 && types[0].type === "financial" && !named && !any);
  return { types, vague, empty: false };
}
