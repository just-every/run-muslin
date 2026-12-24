import { lettersScript } from "./browser-letters.ts"
import { recorderScript } from "./browser-recorder.ts"
import { responseScript } from "./browser-response.ts"
import { takenBackScript } from "./browser-taken-back.ts"
import { withdrawScript } from "./browser-withdraw.ts"
import { channelWords, editWords } from "./terms.ts"

export const browser = String.raw`(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const status = byId("status"), content = byId("content"), open = byId("open");
  const token = location.hash.slice(1);
  // Keep the capability in this page's address for refresh and receipt readback.
  // Fragments never travel in a request URL.
  // The message stands under what the person just used and moves with the page, so it covers nothing.
  const beside = control => {
    const at = control.closest(".actions, label") || control;
    if (at.isConnected && at.nextElementSibling !== status) at.after(status);
  };
  const say = message => {
    status.textContent = message;
    if (message) status.scrollIntoView({ block: "nearest" });
  };
  const node = (tag, value, className) => {
    const element = document.createElement(tag);
    if (value) element.textContent = value;
    if (className) element.className = className;
    return element;
  };
  const button = (label, action, secondary = false) => {
    const item = node("button", label, secondary ? "secondary" : "");
    item.type = "button";
    item.addEventListener("click", action);
    return item;
  };
  const label = (name, control) => {
    const element = node("label", name);
    // A box stands before its words, with the room the style leaves between them.
    if (control.type === "checkbox") element.prepend(control);
    else element.append(control);
    return element;
  };
  const card = title => {
    const section = node("section", "", "card");
    section.append(node("h2", title));
    return section;
  };
  const options = entries => {
    const select = node("select");
    for (const [value, caption] of entries) {
      const option = node("option", caption);
      option.value = value;
      select.append(option);
    }
    return select;
  };
  const paragraph = value => node("p", value, "block");
  const tell = error => say(error instanceof Error ? error.message : "The request could not be completed.");
  async function api(path, data) {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Open the complete private link from your invitation.");
    const headers = { Authorization: "Bearer " + token };
    const init = { headers, credentials: "omit", cache: "no-store", redirect: "error" };
    if (data !== undefined) {
      init.method = "POST";
      if (data instanceof FormData) init.body = data;
      else {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(data);
      }
    }
    const reply = await fetch(location.pathname + "/" + path, init);
    if (!reply.ok) {
      const reason = await reply.json().catch(() => null);
      throw new Error(reason?.message || "The request could not be completed. Try again.");
    }
    return path === "original" || path === "excerpt" ? reply.blob() : reply.json();
  }
  async function busy(control, fn) {
    control.disabled = true;
    beside(control);
    say("");
    try { await fn(); } catch (error) { tell(error); }
    finally { control.disabled = false; }
  }

  const date = { year: "numeric", month: "long", day: "numeric" };
  const day = at => new Date(at).toLocaleDateString([], date);
  const moment = at => new Date(at).toLocaleString([], { ...date, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const wholeDay = at => new Date(at).toLocaleDateString([], { ...date, timeZone: "UTC" }) + " (UTC)";
  const midnight = at => at.endsWith("T00:00:00.000Z");
  // A use stops at the moment in endsAt. At midnight UTC that is the end of the day before.
  const lastDay = at => midnight(at) ? wholeDay(Date.parse(at) - 1) : moment(at);
  const editWords = ${JSON.stringify(editWords)};
  const channelWords = ${JSON.stringify(channelWords)};
  const channelWord = channel => Object.hasOwn(channelWords, channel) ? channelWords[channel] : channel;
  const conditions = s => [
    ["Shown by", s.publisher], ["Where", channelWord(s.channel) + ", " + s.territory], ["To whom", s.audience], ["What for", s.purpose],
    ["How", s.edits.map(edit => editWords[edit]).join(", ")],
    ...(s.handoffs ? [["Who else gets the file", s.handoffs.join(", ")]] : []),
    ["Named as", s.attribution], ...(s.disclosure ? [["Said beside it", s.disclosure]] : []),
    ["From", !s.startsAt ? "Your yes" : midnight(s.startsAt) ? wholeDay(s.startsAt) : moment(s.startsAt)],
    s.endsAt ? ["Last day", lastDay(s.endsAt) + ", or until you take it back"] : ["Until", "You take it back. It has no end date"],
  ];
  function term(heading, language, entries) {
    const item = node("div", "", "term"), definition = node("dl");
    for (const [field, value] of entries) definition.append(node("dt", field), node("dd", value));
    item.append(heading, ...(language ? [paragraph(language)] : []), definition);
    return item;
  }
  // Conditions that every use has in common stand first and once. Each use keeps those that are its own.
  function uses(options, controls) {
    const lists = options.map(option => conditions(option.scope));
    const common = options.length > 1 ? lists[0].filter(([field, value]) =>
      lists.every(list => list.some(entry => entry[0] === field && entry[1] === value))) : [];
    const shared = new Set(common.map(([field]) => field));
    return [
      ...(common.length ? [term(node("h3", "The same for every use"), "", common)] : []),
      ...options.map((option, i) => term(controls?.[i] ? label(channelWord(option.scope.channel), controls[i]) : node("h3", channelWord(option.scope.channel) + (controls ? ": its last day has passed, so you cannot allow it any more" : "")),
        option.language, lists[i].filter(([field]) => !shared.has(field)))),
    ];
  }
  // What of this answer the person can still take back here.
  function standing(data) {
    return { over: data.everythingEnded, allowed: data.response.choices.filter(choice => data.allowed.includes(choice.id))
      .map(choice => ({ ...choice, scope: { ...choice.scope, ...data.dates[choice.id] } })) };
  }
  // Whether every use they allowed has passed its last day, so that none runs any more.
  function over(data) {
    return data.past.length > 0 && !data.allowed.length && !data.allowedElsewhere.length && !data.allowedByLetter.length;
  }
  // The page of the first answer takes everything back, also from somebody who declined there and said yes in a mail later.
  function takesAll(data) {
    return data.response.outcome === "returned" || !data.review && data.response.outcome === "declined" && (data.allowedByLetter.length > 0 || data.past.length > 0 || data.everythingEnded);
  }
  // Two uses on one channel differ in something. Name the first condition that the other does not share.
  function called(option, options) {
    const others = options.filter(other => other !== option && other.scope.channel === option.scope.channel);
    if (!others.length) return channelWord(option.scope.channel);
    const own = conditions(option.scope).find(([field, value]) => others.every(other =>
      !conditions(other.scope).some(entry => entry[0] === field && entry[1] === value)));
    return channelWord(option.scope.channel) + ", " + (!own ? option.language : own[0] === "Where" ? option.scope.territory : own[1]);
  }
  const clips = new Set();
  function clearPreviews() {
    for (const url of clips) URL.revokeObjectURL(url);
    clips.clear();
  }
  function playable(blob, controls) {
    const item = node(blob.type.startsWith("video/") ? "video" : "audio");
    item.controls = controls;
    item.playsInline = true;
    item.preload = "metadata";
    const url = URL.createObjectURL(blob);
    clips.add(url);
    item.src = url;
    return item;
  }
  // The link plays what was recorded only as long as it takes an answer. The rest of the receipt stays, so that is said here.
  function recorded(data, section, endpoint, caption, name) {
    const until = moment(data.expiresAt);
    if (!data.mediaAvailable) {
      section.append(paragraph("This page does not play the recording any more. It did until " + until + ". To hear or see it again, write to " + data.requester + "."));
      return;
    }
    const load = button(caption, () => busy(load, async () => {
      const media = playable(await api(endpoint), true);
      media.setAttribute("aria-label", name);
      media.addEventListener("error", () => { beside(media); say("This recording could not be played in your browser."); });
      box.replaceWith(media);
    }), true);
    const box = node("div", "", "actions");
    box.append(load);
    section.append(box, ...(data.response ? [node("p", "This page plays it until " + until + ". Your receipt stays after that.", "detail")] : []));
  }
  function showReview(data, section) {
    const material = data.review.material;
    section.append(node("p", "Revision " + data.review.version, "detail"));
    if (material.kind === "quote") section.append(node("blockquote", material.quotation, "block"));
    if (material.kind === "clip") {
      section.append(node("p", "From " + material.startMs / 1000 + " to " + material.endMs / 1000 + " seconds."));
      recorded(data, section, "excerpt", "Load excerpt", "Proposed excerpt");
    }
    if (material.kind === "story") {
      section.append(node("h3", material.title), paragraph(material.customer));
      for (const [value, heading] of [["problem", "Problem"], ["use", "Product use"], ["outcome", "Outcome"]]) {
        const statements = material.sections.filter(claim => claim.section === value);
        if (!statements.length) continue;
        section.append(node("h3", heading));
        for (const claim of statements) {
          section.append(paragraph(claim.statement));
          const m = claim.measurement;
          if (m) section.append(node("p", [
            m.value + " " + m.unit, m.measuredFrom + " through " + m.measuredThrough,
            m.population, m.definition,
          ].join(" · "), "block detail"));
        }
      }
    }
    if (material.disclosure) section.append(node("h3", "Disclosure"), paragraph(material.disclosure));
  }
${recorderScript}

  let stopRecording = () => {};
  function render(data) {
    stopRecording();
    clearPreviews();
    open.hidden = true;
    byId("title").textContent = data.review ? "Review your contribution" : "Your contribution";
    byId("intro").textContent = data.participant + ", this private request is from " + data.requester + ".";
    const grid = node("div", "", "grid");
    // Once they answered, only what they were asked still matters.
    const briefing = card(data.review ? "Material for your review" : data.response ? "What you were asked" : "What to talk about");
    if (data.review) showReview(data, briefing);
    else {
      const questions = node("ol");
      for (const prompt of data.prompts) questions.append(node("li", prompt));
      briefing.append(questions);
      if (data.filmingNotes && !data.response) briefing.append(node("h3", "Filming notes"), paragraph(data.filmingNotes));
      if (data.disclosure) briefing.append(node("h3", "Disclosure"), paragraph(data.disclosure));
      if (!data.response) briefing.append(node("p", "You can decline. A positive response is never required.", "detail"));
    }
    const by = moment(data.expiresAt);
    const left = data.response && standing(data), all = data.response && takesAll(data);
    briefing.append(node("p", !data.response ? "Answer by " + by + "." + (data.review && !data.choices.length ? ""
      : " Keep this link. You can send one answer, and later take back what you allowed on the same page.")
      : all || data.response.choices.length ? "Your answer cannot be changed here. To say it differently, write to " + data.requester + ". Keep this link: with it you can "
        + (left.over || !all && !left.allowed.length ? "read this receipt again." : over(data) ? "take back everything you sent." : "take back what you allowed.")
        : "Link expires " + by + ".", "detail"));
    grid.append(briefing, data.response ? readback(data) : compose(data));
    content.before(status);
    content.replaceChildren(...(data.response ? takenBack(data) : []), grid, ...(data.letters ? [letters(data)] : []));
  }
${responseScript}
${withdrawScript}
${takenBackScript}
${lettersScript}

  // The company cancelled the request before this person answered it.
  function calledOff(data) {
    open.hidden = true;
    byId("title").textContent = "This question was called off";
    byId("intro").textContent = data.requester + " took it back on " + day(data.calledOff) + ". You need not do anything. This page takes no answer any more, and you get no reminder.";
    content.before(status);
    content.replaceChildren(...(data.letters ? [letters(data)] : []));
  }

  open.addEventListener("click", () => busy(open, async () => {
    const data = await api("view");
    (data.calledOff ? calledOff : render)(data);
    byId("title").tabIndex = -1;
    byId("title").focus();
  }));
  addEventListener("pagehide", () => { stopRecording(); clearPreviews(); });
})();`
