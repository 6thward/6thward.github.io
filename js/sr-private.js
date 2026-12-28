// What the bishop writes about a person stays in its own record (2026-12-27).
// The self-reliance specialist can open srCases (forms, budgets, the plan, write-ups) but never srPrivate:
//   srCases/{id}        what everyone on the Self-Reliance page shares, plus sharedLog[] / sharedActions[]: history entries marked "Share"
//   srPrivate/{id}      summary, bio, log[], notes, actions[], decision, commitments[], decisionNotes{ requestId: note }
//   srPrivate/form_{x}  the leader notes on one form: leaderNotes, serviceAssignment
//   srMeta/split        { done: true } once every older card has been moved over; the rules let the specialist in only after that,
//                       and from then on they refuse any write that puts a private field back on a shared record.
// The rest of the page works with one merged card: mergeCase() on the way in, saveCase() on the way out.
import { db } from "./firebase-init.js?v=1798437908";
import {
  collection, doc, getDoc, getDocs, setDoc, onSnapshot, writeBatch, runTransaction, deleteField, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const TEXT = ["summary", "bio", "decision", "notes"], LISTS = ["log", "actions", "commitments"];
const SHARED = { log: "sharedLog", actions: "sharedActions" };
export const CASE_PRIVATE = [...TEXT, ...LISTS], FORM_PRIVATE = ["leaderNotes", "serviceAssignment"];

const joinText = (a, b) => { const x = String(a || "").trim(), y = String(b || "").trim(); return !y || x.includes(y) ? String(a || "") : !x || y.includes(x) ? String(b || "") : `${x}\n${y}`; };
const union = (...lists) => { const seen = new Set(); return lists.flatMap((l) => l || []).filter((x) => { const k = x.id || JSON.stringify(x); if (seen.has(k)) return false; seen.add(k); return true; }); };

export function mergeCase(raw, priv = {}) {
  const out = { ...raw };
  TEXT.forEach((k) => { out[k] = joinText(priv[k], raw[k]); });
  LISTS.forEach((k) => { out[k] = union(priv[k], raw[k], (raw[SHARED[k]] || []).map((x) => ({ ...x, share: true }))); });
  Object.values(SHARED).forEach((k) => { delete out[k]; });
  if (raw.requests) out.requests = raw.requests.map((q) => ({ ...q, decisionNote: priv.decisionNotes?.[q.id] || q.decisionNote || "" }));
  return out;
}
// one change to a merged card → what goes on the shared record and what goes on the locked one
export function splitPatch(patch) {
  const pub = {}, priv = {};
  Object.entries(patch).forEach(([k, v]) => {
    if (k === "requests") {
      pub.requests = v.map(({ decisionNote, ...q }) => q);
      priv.decisionNotes = Object.fromEntries(v.filter((q) => q.id).map((q) => [q.id, q.decisionNote || ""]));
    } else if (SHARED[k]) { priv[k] = v.filter((x) => !x.share); pub[SHARED[k]] = v.filter((x) => x.share); pub[k] = deleteField(); }
    else if (CASE_PRIVATE.includes(k)) { priv[k] = v; pub[k] = deleteField(); }
    else pub[k] = v;
  });
  return { pub, priv };
}
export async function saveCase(id, patch) {
  const { pub, priv } = splitPatch(patch), b = writeBatch(db);
  b.update(doc(db, "srCases", id), { ...pub, updatedAt: serverTimestamp() });
  if (Object.keys(priv).length) b.set(doc(db, "srPrivate", id), { ...priv, updatedAt: serverTimestamp() }, { merge: true });
  await b.commit();
}

// the locked records, for people with the whole page; null until they have arrived (nothing may be edited before that)
let records = null, watching = false; const subs = [];
export const privateReady = () => records !== null;
export const privateOf = (id) => records?.get(id) || {};
export function watchPrivate(cb, onErr) {
  subs.push({ cb, onErr });
  if (watching) { if (records) cb(); return; }
  watching = true;
  onSnapshot(collection(db, "srPrivate"), (qs) => { records = new Map(qs.docs.map((d) => [d.id, d.data()])); subs.forEach((s) => s.cb()); },
    (err) => { subs.forEach((s) => s.onErr?.(err)); });
}

// ---- moving older cards over: each one in a single all-or-nothing step, checked again before the specialist is let in ----
const caseHas = (d) => CASE_PRIVATE.some((k) => k in d) || (d.requests || []).some((q) => q.decisionNote);
const formHas = (d) => FORM_PRIVATE.some((k) => k in d);
const moveCase = (id) => runTransaction(db, async (tx) => {
  const ref = doc(db, "srCases", id), pref = doc(db, "srPrivate", id);
  const snap = await tx.get(ref), ps = await tx.get(pref);
  if (!snap.exists() || !caseHas(snap.data())) return;
  const raw = snap.data(), all = mergeCase(raw, ps.exists() ? ps.data() : {});
  const { pub, priv } = splitPatch(Object.fromEntries([...CASE_PRIVATE, ...(raw.requests ? ["requests"] : [])].map((k) => [k, all[k]])));
  tx.set(pref, priv, { merge: true }); tx.update(ref, pub);
});
const moveForm = (id) => runTransaction(db, async (tx) => {
  const ref = doc(db, "selfReliance", id), pref = doc(db, "srPrivate", "form_" + id);
  const snap = await tx.get(ref), ps = await tx.get(pref);
  if (!snap.exists() || !formHas(snap.data())) return;
  const raw = snap.data(), have = ps.exists() ? ps.data() : {};
  tx.set(pref, Object.fromEntries(FORM_PRIVATE.map((k) => [k, joinText(have[k], raw[k])])), { merge: true });
  tx.update(ref, Object.fromEntries(FORM_PRIVATE.map((k) => [k, deleteField()])));
});
export async function ensureSplit() {
  const gate = doc(db, "srMeta", "split"), g = await getDoc(gate), done = g.exists() && g.data().done === true;
  const left = async () => { const [cs, fs] = await Promise.all([getDocs(collection(db, "srCases")), getDocs(collection(db, "selfReliance"))]);
    return { cases: cs.docs.filter((d) => caseHas(d.data())).map((d) => d.id), forms: fs.docs.filter((d) => formHas(d.data())).map((d) => d.id) }; };
  const todo = await left();
  for (const id of todo.cases) await moveCase(id);
  for (const id of todo.forms) await moveForm(id);
  if (done) return true;
  const still = await left();
  if (still.cases.length || still.forms.length) throw new Error("some notes could not be moved");
  await setDoc(gate, { done: true, at: serverTimestamp() });
  return true;
}
