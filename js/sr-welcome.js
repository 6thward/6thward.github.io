// The bishop's messages before the Self-Reliance form (Jordan, 2026-12-27): people read these, one screen at a time,
// before the form opens. The words are the bishop's own — change them here. No imports: the form page is on its own.
// One link goes to everyone, so the first screen asks how to greet them (Brother / Sister / both, and the last name).
// Read once per tab: a refresh in the middle of the form goes straight back to the form.

// Each screen's button fills up while they read and only then becomes "I have read this" (Jordan picked wireframe B,
// 2026-12-27). The wait = the words on the screen at the speed the average adult reads; time away from the page doesn't count.
const WORDS_A_MINUTE = 238;
const readMs = (m) => Math.ceil([...m.p, ...m.q].join(" ").split(/\s+/).length / WORDS_A_MINUTE * 60) * 1000;

// Eight pages, none of them long (Jordan, 2026-12-27: "maybe 6 to 8 pages"). A message can run over several parts, one to a
// page: "Continue" between parts, "I have read this" at the end of a message. A part is { p: [paragraphs] } or { q: [paragraphs of the quote] }.
// hello = starts with "Hi, Brother & Sister Smith,". {specialist} = the name set on the Self-Reliance page ▸ Form link.
export const MESSAGES = [
  { title: "A message from your bishop", hello: true, parts: [
    { p: ["The ability to provide assistance to you through the inspired fast offering program is, in my opinion, a modern miracle. In His loving care for His children, Heavenly Father has inspired this divine program through His Church.", "It is made possible because of the generous and charitable donations of members of the 6th Ward, as well as the widow’s mite."] },
    { p: ["I am humbled as I have the privilege to meet with the faithful members of our ward and hear about the careful planning, sacrifices, and restraint they exercise to be able to regularly contribute fast offerings to help their fellow neighbor."] },
  ] },
  { title: "How assistance works", parts: [
    { p: ["Filling out this form is required for your request to be reviewed.", "The purpose and goal of any assistance provided by the Church is to help you become spiritually and temporally self-sufficient.", "Temporal Church assistance through the bishop’s storehouse is temporary and limited, and at the bishop’s discretion.", "My expectation is that any temporal help goes in lockstep with your spiritual progress and well-being."] },
  ] },
  { title: "Prospering in the Lord’s way", parts: [
    { p: ["Your ability to experience true joy, happiness, and prosperity is directly connected to keeping God’s commandments. President Christofferson taught:"],
      q: ["No promise is repeated more often in Book of Mormon scripture than this: “Inasmuch as ye shall keep my commandments ye shall prosper in the land; but inasmuch as ye will not keep my commandments ye shall be cut off from my presence.”"] },
    { q: ["The lived experience of the Book of Mormon peoples over centuries demonstrates the truth of these words. “Prosper” meant enjoying the guidance and blessings of heaven in their lives. “Prosper” meant achieving levels of economic well-being that enabled them to marry, raise families, and minister to the needs of others."] },
    { q: ["“Prospering” included the capacity to rise above hardship and trial. Through the grace of Christ, “all things work[ed] together for [their] good,” refined them, and deepened their relationship with Him.", "Alma explained that to look to God is to keep His commandments, cry unto Him continually for His support, counsel with Him in all your doings, and let your heart be full of thanks unto Him day and night."] },
  ] },
  { title: "Who will help you", parts: [ // {him} follows Brother / Sister in the name
    { p: ["{specialist} serves as our ward’s self-reliance specialist, and I have asked {him} to work with you to fill this form out, and to provide and summarize the needed information, so that we can best assess your situation and prayerfully know how to best help and use our sacred and limited resources.", "This form is the self-reliance form from The Church of Jesus Christ of Latter-day Saints."] },
  ] },
  { title: "My testimony", parts: [
    { p: ["I testify of the love of Heavenly Father and Jesus Christ. I know They live and They love you, and this inspired program is a testament to me of Their love for Their children.", "May God bless."] },
  ] },
];
const SCREENS = MESSAGES.flatMap((m, mi) => m.parts.map((x, i) => ({ title: m.title, hello: m.hello && i === 0, p: x.p || [], q: x.q || [], end: i === m.parts.length - 1, last: mi === MESSAGES.length - 1 && i === m.parts.length - 1 })));

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KEY = "sr-read";
export const alreadyRead = (token) => { try { return sessionStorage.getItem(KEY) === token; } catch { return false; } };

const CSS = `
  .srw { padding: 1.3rem 1.3rem 1.2rem; } .srw h1 { font-size: 1.45rem; margin: 0 0 .7rem; letter-spacing: -.01em; } .srw h1:focus { outline: none; }
  .srw p { margin: 0 0 .85rem; font-size: 1.12rem; line-height: 1.6; } .srw-hello { font-weight: 600; }
  .srw-q { border-left: 3px solid var(--brand); margin: .2rem 0 1rem; padding: .1rem 0 .1rem 1rem; } .srw-q p { font-family: Georgia, "Times New Roman", serif; font-size: 1.1rem; } .srw-q p:last-child { margin-bottom: 0; }
  .srw-top { display: flex; align-items: center; justify-content: space-between; font-size: .84rem; color: var(--soft); margin-bottom: .8rem; } .srw-bar { flex: 0 0 9rem; height: .32rem; border-radius: 9px; background: #d9dee5; overflow: hidden; } .srw-bar i { display: block; height: 100%; background: var(--brand); border-radius: 9px; }
  .srw-who { display: flex; gap: .5rem; flex-wrap: wrap; margin: 0 0 1rem; border: 0; padding: 0; } .srw-who legend { font-weight: 600; font-size: .92rem; margin-bottom: .4rem; padding: 0; }
  .srw-who label { flex: 1 1 8rem; display: flex; gap: .5rem; align-items: center; border: 1.5px solid var(--line); border-radius: 10px; padding: .65rem .75rem; cursor: pointer; } .srw-who input { width: 1.1rem; height: 1.1rem; flex: none; } .srw-who label:has(:checked) { border-color: var(--brand); background: var(--brand-soft); }
  .srw-nav { display: flex; gap: .6rem; margin-top: 1.1rem; } .srw-nav .sr-btn-primary { flex: 1; } .srw-err { color: var(--danger); font-weight: 600; font-size: .92rem; margin: .3rem 0 0; } .srw-err:empty { margin: 0; } .srw-wait:not(:empty) { color: #6b4a10; background: #fdf6e3; border-radius: 8px; padding: .55rem .75rem; font-weight: 400; font-size: .95rem; }
  .srw-nav [data-next] { position: relative; overflow: hidden; } .srw-nav [data-next] span { position: relative; } .srw-fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: #bfd2e6; transition: width .2s linear; }
  .srw-body { flex: 1 1 auto; }
  @media (min-width: 700px) { /* every page the same size, the buttons always in the same place */
    .srw { box-sizing: border-box; height: 36rem; display: flex; flex-direction: column; padding: 2rem 2.4rem 1.9rem; margin-top: 5vh; }
    .srw h1 { font-size: 1.75rem; margin-bottom: .9rem; } .srw p { font-size: 1.24rem; line-height: 1.62; margin-bottom: 1rem; } .srw-q p { font-size: 1.22rem; } .srw .srw-wait:not(:empty) { font-size: 1.02rem; margin: .6rem 0 0; } .srw .sr-ward { font-size: 1.02rem; }
    .srw form { flex: 1 1 auto; display: flex; flex-direction: column; } .srw form .srw-nav { margin-top: auto; }
  }
  .srw-nav .srw-reading { background: #e3e8ee; border-color: #e3e8ee; color: #4b5766; cursor: default; }`;

// Shows the screens in turn; resolves when the last one is done and the form may open.
// person = { greet: "Brother" | "Sister" | "Brother & Sister", name, spouse } on a link made for one person: no greeting question.
export function showMessages(mount, token, ward, specialist = "", person = null) {
  const known = !!(person?.greet && person?.name);
  const sp = String(specialist || "").trim(), him = /^bro(ther|\.)?\s/i.test(sp) ? "him" : /^sis(ter|\.)?\s/i.test(sp) ? "her" : "them";
  const fill = (p) => (sp ? p.replace("{specialist}", sp) : p.replace("{specialist} serves as our ward’s self-reliance specialist, and I have asked {him}", "I have asked our ward’s self-reliance specialist")).replace("{him}", him);
  return new Promise((resolve) => {
    // a phone that sleeps must not count: the clock is only added while the page is showing
    let step = known ? 1 : 0, who = known ? person.greet : "", last = known ? String(person.name).trim().split(/\s+/).pop() : "", timer = 0; const spent = []; // spent[step] = how long that screen has been read: going back never starts it over
    // step 0 = the greeting question, then the messages
    const total = SCREENS.length + 1;
    const top = () => `<div class="srw-top"><span>${step ? `Page ${step} of ${SCREENS.length}` : "Before the form"}</span><span class="srw-bar" aria-hidden="true"><i style="width:${Math.round((step + 1) / total * 100)}%"></i></span></div>`;
    const err = (msg) => { mount.querySelector(".srw-err").textContent = msg; };
    const go = (n) => { clearInterval(timer); step = n; draw(true); };
    const draw = (move) => {
      if (step === 0) {
        mount.innerHTML = `<style>${CSS}</style><div class="sr-card srw">${top()}<h1 tabindex="-1">Welcome</h1><p class="sr-ward">${esc(ward)}</p>
          <p>Before the self-reliance form opens, please read a few short messages from your bishop.</p>
          <form novalidate><fieldset class="srw-who"><legend>How should we greet you?</legend>${["Brother", "Sister", "Brother & Sister"].map((w) => `<label><input type="radio" name="who" value="${esc(w)}"${who === w ? " checked" : ""}> ${esc(w)}</label>`).join("")}</fieldset>
          <label class="sr-field"><span>Last name</span><input name="last" autocomplete="family-name" maxlength="60" value="${esc(last)}"></label>
          <p class="srw-err" role="alert"></p><div class="srw-nav"><button class="sr-btn sr-btn-primary" type="submit">Continue</button></div></form></div>`;
        const f = mount.querySelector("form");
        f.addEventListener("submit", (e) => { e.preventDefault(); who = f.elements.who.value; last = f.elements.last.value.replace(/\s+/g, " ").trim();
          if (!who) return err("Please choose Brother, Sister, or Brother & Sister."); if (!last) { f.elements.last.focus(); return err("Please enter your last name."); }
          go(1); });
      } else {
        const m = SCREENS[step - 1];
        mount.innerHTML = `<style>${CSS}</style><div class="sr-card srw">${top()}<h1 tabindex="-1">${esc(m.title)}</h1>
          <div class="srw-body">${m.hello ? `<p class="srw-hello">Hi, ${esc(who)} ${esc(last)},</p>` : ""}${m.p.map((p) => `<p>${esc(fill(p))}</p>`).join("")}
          ${m.q.length ? `<blockquote class="srw-q">${m.q.map((p) => `<p>${esc(p)}</p>`).join("")}</blockquote>` : ""}</div>
          <p class="srw-err srw-wait" role="alert"></p><div class="srw-nav">${known && step === 1 ? "" : `<button class="sr-btn sr-btn-ghost" type="button" data-back>Back</button>`}<button class="sr-btn sr-btn-primary" type="button" data-next><i class="srw-fill"></i><span></span></button></div></div>`;
        const btn = mount.querySelector("[data-next]"), fillBar = btn.querySelector(".srw-fill"), need = readMs(m), here = step;
        let seen = performance.now();
        const show = () => { const ready = (spent[here] || 0) >= need; if (btn.getAttribute("aria-disabled") !== String(!ready)) {
            btn.setAttribute("aria-disabled", String(!ready)); btn.classList.toggle("srw-reading", !ready);
            btn.querySelector("span").textContent = !ready ? "Please read…" : m.last ? "Open the form ›" : m.end ? "I have read this ›" : "Continue ›"; if (ready) err(""); }
          fillBar.style.width = ready ? "0" : `${Math.min(100, (spent[here] || 0) / need * 100)}%`; if (ready) clearInterval(timer); };
        timer = setInterval(() => { const now = performance.now(); if (document.visibilityState === "visible") spent[here] = (spent[here] || 0) + Math.min(now - seen, 1000); seen = now; show(); }, 200);
        show();
        mount.querySelector("[data-back]")?.addEventListener("click", () => go(step - 1));
        btn.addEventListener("click", () => {
          if ((spent[here] || 0) < need) return err("It looks like that was quick. Please read the whole message, then tap again.");
          if (!m.last) return go(step + 1);
          try { sessionStorage.setItem(KEY, token); } catch { /* private mode: they would read them again after a refresh */ }
          window.scrollTo({ top: 0 }); resolve(); });
      }
      if (move) { window.scrollTo({ top: 0 }); mount.querySelector("h1").focus({ preventScroll: true }); }
    };
    draw(false);
  });
}
