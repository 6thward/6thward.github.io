// The bishop's messages before the Self-Reliance form (Jordan, 2026-12-27): people read these, one screen at a time,
// before the form opens. The words are the bishop's own — change them here. No imports: the form page is on its own.
// One link goes to everyone, so the first screen asks who is filling it out and their names (Jordan, 2026-12-27: "let them put their own names").
// Read once per tab: a refresh in the middle of the form goes straight back to the form.

// On each page the button stays plain grey for at least this long (longer when there is more to read), then turns blue. Nothing moves: a button that filled up pulled the
// eye away from the message (Jordan, 2026-12-27). Time away from the page doesn't count.
const WAIT_MS = 30000; // doubled from 15 seconds (Jordan, 2026-12-27)
const waitFor = (m) => Math.max(WAIT_MS, Math.ceil([...m.p, ...m.q].join(" ").split(/\s+/).length / 238 * 60) * 1000); // 238 words a minute is an average reader

// Five pages (Jordan, 2026-12-27: larger type, more text on each, the whole quote on one page). A message can run over several parts, one to a
// page: every button says "I have read this", or "We have read this" for a Brother & Sister; the last page takes their initials and opens the form (Jordan, 2026-12-27). A part is { p: [paragraphs] } or { q: [paragraphs of the quote] }.
// hello = starts with "Hi Brother & Sister Smith,". {specialist} = the name set on the Self-Reliance page ▸ Form link.
export const MESSAGES = [
  { title: "A message from Bishop Christensen", hello: true, parts: [
    { p: ["The ability to provide assistance through the inspired fast offering program is a modern miracle. In His loving care for His children, Heavenly Father has inspired this divine program through His Church.", "It is made possible because of many generous and charitable donations of members of the 6th Ward, as well as the widow’s mite (Mark 12:41–44).", "I am humbled as I meet with members of our ward and hear about the careful planning, sacrifices, and restraint they exercise to be able to regularly contribute fast offerings to help their fellow neighbor."] },
  ] },
  { title: "How assistance works", parts: [
    { p: ["This form is the self-reliance form from The Church of Jesus Christ of Latter-day Saints.", "Filling out this form is required for your request to be reviewed. It does not guarantee that the assistance you are requesting will be given.", "The purpose and goal of any assistance provided by the Church is to help you become spiritually and temporally self-reliant.", "Temporal Church assistance through the Bishop’s Storehouse is temporary and limited, and at the bishop’s discretion.", "My expectation is that any temporal help goes in lockstep with your spiritual progress and well-being."] },
  ] },
  { title: "Prospering in the Lord’s way", parts: [
    { p: ["Your ability to experience true joy, happiness, and prosperity is directly connected to keeping God’s commandments. President Christofferson taught the following about what it means to prosper:"],
      q: ["No promise is repeated more often in Book of Mormon scripture than this: “Inasmuch as ye shall keep my commandments ye shall prosper in the land; but inasmuch as ye will not keep my commandments ye shall be cut off from my presence.”", "The lived experience of the Book of Mormon peoples over centuries demonstrates the truth of these words. “Prosper” meant enjoying the guidance and blessings of heaven in their lives. “Prosper” meant achieving levels of economic well-being that enabled them to marry, raise families, and minister to the needs of others.", "“Prospering” included the capacity to rise above hardship and trial. Through the grace of Christ, “all things work[ed] together for [their] good,” refined them, and deepened their relationship with Him.", "Alma explained that to look to God is to keep His commandments, cry unto Him continually for His support, counsel with Him in all your doings, and let your heart be full of thanks unto Him day and night."],
      cite: ["President D. Todd Christofferson, “Look to God and Live,” ", "Liahona", ", November 2025"] },
  ] },
  { title: "Who will help you", parts: [
    { p: ["I have asked {specialist}, our ward’s self-reliance specialist, to work with you to fill this form out. Please fill it out accurately and thoroughly so that we can best assess your situation and prayerfully know how to best help and use our sacred and limited resources.", "Filling out this form is the first step in the process for your request to be considered. Please fill it out completely and correctly. If you have any questions as you fill it out, {specialist} will be able to assist you through this step of the process."] },
  ] },
  { title: "My testimony", parts: [
    { p: ["I testify of the love of Heavenly Father and Jesus Christ. I know They live and They love you, and the inspired Fast Offering program facilitated through The Church of Jesus Christ of Latter-day Saints is a testament to me of Their love for their children.", "May God bless you,", "Truly yours,", "Bishop Christensen"] },
  ] },
];
const SCREENS = MESSAGES.flatMap((m, mi) => m.parts.map((x, i) => ({ title: m.title, hello: m.hello && i === 0, p: x.p || [], q: x.q || [], cite: x.cite, last: mi === MESSAGES.length - 1 && i === m.parts.length - 1 })));

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KEY = "sr-read";
// Initials typed on the last page (Jordan, 2026-12-27: option B, once at the end). They go to the bishop with the form, so they
// are kept for this tab in case of a refresh: { token, initials, spouseInitials, at, name, spouse }.
const INI_KEY = "sr-initials"; let typed = null;
export const readBy = (token) => { let r = typed; try { r = r || JSON.parse(sessionStorage.getItem(INI_KEY) || "null"); } catch { /* private mode */ } return r?.token === token ? r : null; };
const cleanIni = (v) => String(v || "").replace(/[^\p{L}]/gu, "").toUpperCase().slice(0, 4);
export const alreadyRead = (token) => { try { return sessionStorage.getItem(KEY) === token; } catch { return false; } };

const CSS = `
  .srw { padding: 1.3rem 1.3rem 1.2rem; } .srw h1 { font-size: 1.45rem; margin: 0 0 .7rem; letter-spacing: -.01em; } .srw h1:focus { outline: none; }
  .srw p { margin: 0 0 .85rem; font-size: 1.18rem; line-height: 1.6; } .srw-hello { font-weight: 600; } .srw .srw-hint { flex: 1 0 100%; margin: 0 0 .2rem; font-size: 1.05rem; line-height: 1.4; } .srw .srw-red { color: #b3261e; font-weight: 600; margin-top: -.3rem; }
  .srw-q { border-left: 3px solid var(--brand); margin: .2rem 0 1rem; padding: .1rem 0 .1rem 1rem; } .srw-q p { font-family: Georgia, "Times New Roman", serif; font-size: 1.16rem; } .srw-q p:last-child { margin-bottom: 0; } .srw-cite { color: var(--soft); font-size: 1rem; line-height: 1.4; }
  .srw-top { display: flex; align-items: center; justify-content: space-between; font-size: .84rem; color: var(--soft); margin-bottom: .8rem; } .srw-bar { flex: 0 0 9rem; height: .32rem; border-radius: 9px; background: #d9dee5; overflow: hidden; } .srw-bar i { display: block; height: 100%; background: var(--brand); border-radius: 9px; }
  .srw-who { display: flex; gap: .5rem; flex-wrap: wrap; margin: 0 0 1rem; border: 0; padding: 0; } .srw-who legend { font-weight: 600; font-size: .92rem; margin-bottom: .4rem; padding: 0; }
  .srw-who label { flex: 1 1 8rem; display: flex; gap: .5rem; align-items: center; border: 1.5px solid var(--line); border-radius: 10px; padding: .65rem .75rem; cursor: pointer; } .srw-who input { width: 1.1rem; height: 1.1rem; flex: none; } .srw-who label:has(:checked) { border-color: var(--brand); background: var(--brand-soft); }
  .srw-names { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0 .9rem; } .srw-names [hidden] { display: none; }
  .srw-nav { display: flex; gap: .6rem; margin-top: 1.1rem; } .srw-nav .sr-btn-primary { flex: 1; } .srw-err { color: var(--danger); font-weight: 600; font-size: .92rem; margin: .3rem 0 0; } .srw-err:empty { margin: 0; } .srw-wait:not(:empty) { color: #6b4a10; background: #fdf6e3; border-radius: 8px; padding: .55rem .75rem; font-weight: 400; font-size: .95rem; }
  .srw-body { flex: 1 1 auto; }
  .srw-ini { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem 1rem; margin: .7rem 0 0; } .srw-ini b { font-weight: 600; } .srw-ini label { display: flex; align-items: center; gap: .5rem; }
  .srw-ini input { width: 5.2rem; height: 2.9rem; box-sizing: border-box; border: 1.5px solid #7b8794; border-radius: 9px; background: #fff; text-align: center; font: inherit; font-size: 1.25rem; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; } .srw-ini input:focus { outline: 3px solid var(--brand-soft); border-color: var(--brand); }
  @media (min-width: 700px) { /* every page the same size, the buttons always in the same place */
    .srw { box-sizing: border-box; min-height: 42.5rem; display: flex; flex-direction: column; padding: 1.9rem 2.6rem 1.8rem; margin-top: 1.5vh; }
    #sr:has(.srw) { max-width: 70rem; }
    .srw h1 { font-size: 2.05rem; margin-bottom: .85rem; } .srw p { font-size: 1.45rem; line-height: 1.44; margin-bottom: .7rem; } .srw .srw-q p { font-size: 1.42rem; } .srw .sr-btn { font-size: 1.2rem; } .srw .srw-top { font-size: .95rem; } .srw .sr-field > span, .srw .srw-who legend { font-size: 1.1rem; } .srw .srw-who label, .srw-names input { font-size: 1.2rem; } .srw .srw-wait:not(:empty) { font-size: 1.1rem; margin: .6rem 0 0; } .srw .sr-ward { font-size: 1.02rem; }
    .srw .srw-ini { font-size: 1.15rem; } .srw .srw-err { font-size: 1.1rem; } .srw .srw-hint { font-size: 1.2rem; }
    .srw.srw-long p { font-size: 1.28rem; line-height: 1.4; margin-bottom: .42rem; } .srw.srw-long .srw-q p { font-size: 1.24rem; } .srw.srw-long h1 { margin-bottom: .6rem; } .srw.srw-long .srw-q { margin-bottom: 0; } /* the whole quote, same size box */
    .srw form { flex: 1 1 auto; display: flex; flex-direction: column; } .srw form .srw-nav { margin-top: auto; }
  }
  .srw-nav .srw-reading { background: #e3e8ee; border-color: #e3e8ee; color: #7b8794; cursor: default; }`;

// Shows the screens in turn; resolves when the last one is done and the form may open.
// person = { greet: "Brother" | "Sister" | "Brother & Sister", name, spouse } on a link made for one person: no greeting question.
export function showMessages(mount, token, ward, specialist = "", person = null) {
  const known = !!(person?.greet && person?.name);
  const sp = String(specialist || "").trim(); // no name saved yet: "I have asked our ward's self-reliance specialist to work with you…"
  const fill = (p) => (sp ? p.replaceAll("{specialist}", sp) : p.replace("{specialist}, our ward’s self-reliance specialist,", "{specialist}").replaceAll("{specialist}", "our ward’s self-reliance specialist"));
  return new Promise((resolve) => {
    // a phone that sleeps must not count: the clock is only added while the page is showing
    let step = known ? 1 : 0, who = known ? person.greet : "", last = known ? String(person.name).trim().split(/\s+/).pop() : "", timer = 0; const spent = [], ini = ["", ""], firsts = ["", ""]; // firsts = the first names they type on the first screen // spent[step] = how long that screen has been read: going back never starts it over
    // step 0 = the greeting question, then the messages
    const total = SCREENS.length + 1;
    const top = () => `<div class="srw-top"><span>${step ? `Page ${step} of ${SCREENS.length}` : "Before the form"}</span><span class="srw-bar" aria-hidden="true"><i style="width:${Math.round((step + 1) / total * 100)}%"></i></span></div>`;
    const err = (msg) => { mount.querySelector(".srw-err").textContent = msg; };
    const go = (n) => { clearInterval(timer); step = n; draw(true); };
    const draw = (move) => {
      if (step === 0) {
        mount.innerHTML = `<style>${CSS}</style><div class="sr-card srw">${top()}<h1 tabindex="-1">Welcome</h1><p class="sr-ward">${esc(ward)}</p>
          <form novalidate><fieldset class="srw-who"><legend>Who is filling this out? <b class="sr-req">*</b></legend><p class="srw-hint">If you are married, please choose Brother &amp; Sister and enter both names.</p>${["Brother", "Sister", "Brother & Sister"].map((w) => `<label><input type="radio" name="who" value="${esc(w)}"${who === w ? " checked" : ""}> ${esc(w)}</label>`).join("")}</fieldset>
          <div class="srw-names"><label class="sr-field"><span><span data-l1></span> <b class="sr-req">*</b></span><input name="first" aria-required="true" autocomplete="given-name" maxlength="40" value="${esc(firsts[0])}"></label>
          <label class="sr-field" data-two><span>Sister’s first name <b class="sr-req">*</b></span><input name="first2" aria-required="true" autocomplete="off" maxlength="40" value="${esc(firsts[1])}"></label>
          <label class="sr-field"><span>Last name <b class="sr-req">*</b></span><input name="last" aria-required="true" autocomplete="family-name" maxlength="60" value="${esc(last)}"></label></div>
          <p class="srw-err" role="alert"></p><div class="srw-nav"><button class="sr-btn sr-btn-primary" type="submit">Continue</button></div></form></div>`;
        const f = mount.querySelector("form"), E = f.elements, val = (k) => E[k].value.replace(/\s+/g, " ").trim();
        const pair = () => { const both = E.who.value === "Brother & Sister"; f.querySelector("[data-two]").hidden = !both; f.querySelector("[data-l1]").textContent = both ? "Brother’s first name" : "First name";
          const full = !!E.who.value && !!val("first") && !!val("last") && (!both || !!val("first2")), b = f.querySelector("[type=submit]"); b.setAttribute("aria-disabled", String(!full)); b.classList.toggle("srw-reading", !full); }; // grey until everything is filled in
        f.addEventListener("change", pair); pair(); f.addEventListener("input", () => { err(""); pair(); });
        f.addEventListener("submit", (e) => { e.preventDefault(); who = E.who.value; const both = who === "Brother & Sister"; firsts[0] = val("first"); firsts[1] = both ? val("first2") : ""; last = val("last");
          if (!who) return err("Please choose Brother, Sister, or Brother & Sister.");
          for (const [k, msg] of [["first", both ? "Please enter the brother’s first name." : "Please enter your first name."], ...(both ? [["first2", "Please enter the sister’s first name."]] : []), ["last", "Please enter your last name."]]) if (!val(k)) { E[k].focus(); return err(msg); }
          go(1); });
      } else {
        const m = SCREENS[step - 1], two = who === "Brother & Sister", first = (n) => String(n || "").trim().split(/\s+/)[0];
        const names = !two ? ["Initials"] : known ? (person.spouse ? [first(person.name), first(person.spouse)] : ["Brother", "Sister"]) : firsts;
        mount.innerHTML = `<style>${CSS}</style><div class="sr-card srw${m.q.length > 1 ? " srw-long" : ""}">${top()}<h1 tabindex="-1">${esc(m.title)}</h1>
          ${m.hello ? `<p class="srw-red">Please read this entire message before accessing the form</p>` : ""}<div class="srw-body">${m.hello ? `<p class="srw-hello">Hi ${esc(who)} ${esc(last)},</p>` : ""}${m.p.map((p) => `<p>${esc(fill(p)).replace(/\n/g, "<br>").replace(/well-being/g, `<span style="white-space:nowrap">$&</span>`)}</p>`).join("")}
          ${m.q.length ? `<blockquote class="srw-q">${m.q.map((p) => `<p>${esc(p)}</p>`).join("")}${m.cite ? `<footer class="srw-cite">${esc(m.cite[0])}<i>${esc(m.cite[1])}</i>${esc(m.cite[2])}</footer>` : ""}</blockquote>` : ""}</div>
          ${m.last ? `<div class="srw-ini"><b>${two ? "We" : "I"} have read all ${SCREENS.length} pages</b>${names.map((n, i) => `<label><span>${esc(n)}</span><input data-ini="${i}" value="${esc(ini[i])}" maxlength="8" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"${two ? ` aria-label="Initials for ${esc(n)}"` : ""}></label>`).join("")}</div>` : ""}
          <p class="srw-err srw-wait" role="alert"></p><div class="srw-nav">${known && step === 1 ? "" : `<button class="sr-btn sr-btn-ghost" type="button" data-back>Back</button>`}<button class="sr-btn sr-btn-primary" type="button" data-next>${m.last ? "Open the form ›" : `${two ? "We" : "I"} have read this ›`}</button></div></div>`;
        const btn = mount.querySelector("[data-next]"), need = waitFor(m), here = step;
        let seen = performance.now();
        const boxes = [...mount.querySelectorAll("[data-ini]")], waited = () => (spent[here] || 0) >= need, empty = () => boxes.find((x) => cleanIni(x.value).length < 2);
        let warned = ""; const warn = (kind, msg) => { warned = kind; err(msg); };
        const show = () => { const ready = waited() && !empty(); if (btn.getAttribute("aria-disabled") !== String(!ready)) {
            btn.setAttribute("aria-disabled", String(!ready)); btn.classList.toggle("srw-reading", !ready); }
          if ((warned === "wait" && waited()) || (warned === "ini" && !empty())) warn("", "");
          if (waited()) clearInterval(timer); };
        boxes.forEach((x, i) => { x.addEventListener("input", () => { ini[i] = x.value; show(); }); x.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); btn.click(); } }); });
        timer = setInterval(() => { const now = performance.now(); if (document.visibilityState === "visible") spent[here] = (spent[here] || 0) + Math.min(now - seen, 1000); seen = now; show(); }, 200);
        show();
        mount.querySelector("[data-back]")?.addEventListener("click", () => go(step - 1));
        btn.addEventListener("click", () => {
          if (!waited()) return warn("wait", "It looks like that was quick. Please read the whole message, then tap again.");
          if (empty()) { empty().focus(); return warn("ini", two ? "Please type both sets of initials." : "Please type your initials."); }
          if (!m.last) return go(step + 1);
          typed = { token, initials: cleanIni(ini[0]), spouseInitials: two ? cleanIni(ini[1]) : "", at: Date.now(), ...(known ? {} : { name: `${firsts[0]} ${last}`, spouse: two ? `${firsts[1]} ${last}` : "" }) }; // the names they typed go onto the form
          try { sessionStorage.setItem(INI_KEY, JSON.stringify(typed)); sessionStorage.setItem(KEY, token); } catch { /* private mode: they would read them again after a refresh */ }
          window.scrollTo({ top: 0 }); resolve(); });
      }
      if (move) { window.scrollTo({ top: 0 }); mount.querySelector("h1").focus({ preventScroll: true }); }
    };
    draw(false);
  });
}
