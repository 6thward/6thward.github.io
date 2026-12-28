// The bishop's messages before the Self-Reliance form (Jordan, 2026-12-27): people read these, one screen at a time,
// before the form opens. The words are the bishop's own — change them here. No imports: the form page is on its own.
// One link goes to everyone, so the first screen asks how to greet them (Brother / Sister / both, and the last name).
// Read once per tab: a refresh in the middle of the form goes straight back to the form.

// {hello} = "Brother & Sister Smith". Each screen: { title, body: [paragraphs], quote: [paragraphs], from }
export const MESSAGES = [
  { title: "A message from your bishop", hello: true, body: [
    "The ability to provide assistance to you through the inspired fast offering program is, in my opinion, a modern miracle. In His loving care for His children, Heavenly Father has inspired this divine program through His Church.",
    "It is made possible because of the generous and charitable donations of members of the 6th Ward, as well as the widow’s mite. I am humbled as I have the privilege to meet with the faithful members of our ward and hear about the careful planning, sacrifices, and restraint they exercise to be able to regularly contribute fast offerings to help their fellow neighbor.",
  ] },
  { title: "How assistance works", body: [
    "Filling out this form is required for your request to be reviewed.",
    "The purpose and goal of any assistance provided by the Church is to help you become spiritually and temporally self-sufficient. Temporal Church assistance through the bishop’s storehouse is temporary and limited, and at the bishop’s discretion.",
    "My expectation is that any temporal help goes in lockstep with your spiritual progress and well-being.",
  ] },
  { title: "Prospering in the Lord’s way", body: [
    "Your ability to experience true joy, happiness, and prosperity is directly connected to keeping God’s commandments. President Christofferson taught:",
  ], quote: [
    "No promise is repeated more often in Book of Mormon scripture than this: “Inasmuch as ye shall keep my commandments ye shall prosper in the land; but inasmuch as ye will not keep my commandments ye shall be cut off from my presence.”",
    "The lived experience of the Book of Mormon peoples over centuries demonstrates the truth of these words. “Prosper” meant enjoying the guidance and blessings of heaven in their lives. “Prosper” meant achieving levels of economic well-being that enabled them to marry, raise families, and minister to the needs of others. “Prospering” included the capacity to rise above hardship and trial. Through the grace of Christ, “all things work[ed] together for [their] good,” refined them, and deepened their relationship with Him.",
    "Alma explained that to look to God is to keep His commandments, cry unto Him continually for His support, counsel with Him in all your doings, and let your heart be full of thanks unto Him day and night.",
  ] },
  { title: "Who will help you", body: [ // {specialist} = the name set on the Self-Reliance page ▸ Form link; {him} follows Brother / Sister
    "{specialist} serves as our ward’s self-reliance specialist, and I have asked {him} to work with you to fill this form out, and to provide and summarize the needed information, so that we can best assess your situation and prayerfully know how to best help and use our sacred and limited resources.",
    "I testify of the love of Heavenly Father and Jesus Christ. I know They live and They love you, and this inspired program is a testament to me of Their love for Their children.",
    "May God bless.",
  ] },
  { title: "About this form", last: true, body: [
    "This form is the self-reliance form from The Church of Jesus Christ of Latter-day Saints.",
  ] },
];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KEY = "sr-read";
export const alreadyRead = (token) => { try { return sessionStorage.getItem(KEY) === token; } catch { return false; } };

const CSS = `
  .srw { padding: 1.3rem 1.3rem 1.2rem; } .srw h1 { font-size: 1.45rem; margin: 0 0 .7rem; letter-spacing: -.01em; } .srw h1:focus { outline: none; }
  .srw p { margin: 0 0 .85rem; font-size: 1.06rem; line-height: 1.6; } .srw-hello { font-weight: 600; }
  .srw-q { border-left: 3px solid var(--brand); margin: .2rem 0 1rem; padding: .1rem 0 .1rem 1rem; } .srw-q p { font-family: Georgia, "Times New Roman", serif; font-size: 1.03rem; } .srw-q p:last-child { margin-bottom: 0; }
  .srw-top { display: flex; align-items: center; justify-content: space-between; font-size: .84rem; color: var(--soft); margin-bottom: .8rem; } .srw-dots { display: flex; gap: .3rem; } .srw-dots i { width: 1.6rem; height: .28rem; border-radius: 9px; background: #d9dee5; } .srw-dots i.on { background: var(--brand); }
  .srw-who { display: flex; gap: .5rem; flex-wrap: wrap; margin: 0 0 1rem; border: 0; padding: 0; } .srw-who legend { font-weight: 600; font-size: .92rem; margin-bottom: .4rem; padding: 0; }
  .srw-who label { flex: 1 1 8rem; display: flex; gap: .5rem; align-items: center; border: 1.5px solid var(--line); border-radius: 10px; padding: .65rem .75rem; cursor: pointer; } .srw-who input { width: 1.1rem; height: 1.1rem; flex: none; } .srw-who label:has(:checked) { border-color: var(--brand); background: var(--brand-soft); }
  .srw-nav { display: flex; gap: .6rem; margin-top: 1.1rem; } .srw-nav .sr-btn-primary { flex: 1; } .srw-err { color: var(--danger); font-weight: 600; font-size: .92rem; margin: .3rem 0 0; }`;

// Shows the screens in turn; resolves when the last one is done and the form may open.
export function showMessages(mount, token, ward, specialist = "") {
  const sp = String(specialist || "").trim(), him = /^bro(ther|\.)?\s/i.test(sp) ? "him" : /^sis(ter|\.)?\s/i.test(sp) ? "her" : "them";
  const fill = (p) => (sp ? p.replace("{specialist}", sp) : p.replace("{specialist} serves as our ward’s self-reliance specialist, and I have asked {him}", "I have asked our ward’s self-reliance specialist")).replace("{him}", him);
  return new Promise((resolve) => {
    let step = 0, who = "", last = "", read = false; // step 0 = the greeting question, then the messages
    const total = MESSAGES.length + 1;
    const top = () => `<div class="srw-top"><span>${step + 1} of ${total}</span><span class="srw-dots" aria-hidden="true">${Array.from({ length: total }, (_, i) => `<i class="${i <= step ? "on" : ""}"></i>`).join("")}</span></div>`;
    const err = (msg) => { mount.querySelector(".srw-err").textContent = msg; };
    const go = (n) => { step = n; draw(true); };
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
        const m = MESSAGES[step - 1];
        mount.innerHTML = `<style>${CSS}</style><div class="sr-card srw">${top()}<h1 tabindex="-1">${esc(m.title)}</h1>
          ${m.hello ? `<p class="srw-hello">Hi, ${esc(who)} ${esc(last)},</p>` : ""}${m.body.map((p) => `<p>${esc(fill(p))}</p>`).join("")}
          ${m.quote ? `<blockquote class="srw-q">${m.quote.map((p) => `<p>${esc(p)}</p>`).join("")}</blockquote>` : ""}
          ${m.last ? `<label class="sr-check"><input type="checkbox" id="srw-ok"${read ? " checked" : ""}><span>I have read the messages from my bishop.</span></label>` : ""}
          <p class="srw-err" role="alert"></p><div class="srw-nav"><button class="sr-btn sr-btn-ghost" type="button" data-back>Back</button><button class="sr-btn sr-btn-primary" type="button" data-next>${m.last ? "Open the form" : "Continue"}</button></div></div>`;
        mount.querySelector("#srw-ok")?.addEventListener("change", (e) => { read = e.target.checked; err(""); });
        mount.querySelector("[data-back]").addEventListener("click", () => go(step - 1));
        mount.querySelector("[data-next]").addEventListener("click", () => {
          if (!m.last) return go(step + 1);
          if (!read) return err("Please tick the box to say you have read the messages.");
          try { sessionStorage.setItem(KEY, token); } catch { /* private mode: they would read them again after a refresh */ }
          window.scrollTo({ top: 0 }); resolve(); });
      }
      if (move) { window.scrollTo({ top: 0 }); mount.querySelector("h1").focus({ preventScroll: true }); }
    };
    draw(false);
  });
}
