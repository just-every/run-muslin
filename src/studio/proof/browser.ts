import { recorderScript } from "./browser-recorder.ts"
import { responseScript } from "./browser-response.ts"

export const browser = String.raw`(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const status = byId("status"), content = byId("content"), open = byId("open");
  const token = location.hash.slice(1);
  // Keep the capability in this page's address for refresh and receipt readback.
  // Fragments never travel in a request URL.
  const say = message => { status.textContent = message; };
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
    element.append(control);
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
    return path === "original" ? reply.blob() : reply.json();
  }
  async function busy(control, fn) {
    control.disabled = true;
    say("");
    try { await fn(); } catch (error) { tell(error); }
    finally { control.disabled = false; }
  }

  function term(option, control) {
    const item = node("div", "", "term");
    item.append(control ? label(option.scope.channel, control) : node("h3", option.scope.channel));
    item.append(paragraph(option.language));
    const definition = node("dl");
    const s = option.scope;
    for (const [field, value] of [
      ["Publisher", s.publisher], ["Purpose", s.purpose], ["Territory", s.territory], ["Audience", s.audience],
      ["Edits", s.edits.map(edit => edit.replaceAll("_", " ")).join(", ")], ["Attribution", s.attribution],
      ["Disclosure", s.disclosure || "None specified"], ["Starts", s.startsAt || "On permission"],
      ["Ends", s.endsAt || "No end date specified"],
    ]) definition.append(node("dt", field), node("dd", value));
    item.append(definition);
    return item;
  }
  const clips = new Set();
  function clearPreviews() {
    for (const url of clips) URL.revokeObjectURL(url);
    clips.clear();
  }
  function playable(blob, controls, cut) {
    const item = node(blob.type.startsWith("video/") ? "video" : "audio");
    item.controls = controls;
    item.playsInline = true;
    item.preload = "metadata";
    const url = URL.createObjectURL(blob);
    clips.add(url);
    item.src = url + (cut ? "#t=" + cut.startMs / 1000 + "," + cut.endMs / 1000 : "");
    return item;
  }
  function originalButton(section, metadata, cut) {
    const load = button(cut ? "Load excerpt" : "Load your recording", () => busy(load, async () => {
      const media = playable(await api("original"), !cut, cut);
      if (cut) {
        const start = cut.startMs / 1000, end = cut.endMs / 1000;
        const actions = node("div", "", "actions");
        const play = button("Play excerpt", () => busy(play, async () => {
          if (media.readyState < 1) throw new Error("The recording is still loading. Try again shortly.");
          if (Number.isFinite(media.duration) && end > media.duration + .05) {
            throw new Error("The proposed excerpt extends past the recording.");
          }
          media.currentTime = start;
          await media.play();
        }));
        const pause = button("Pause excerpt", () => media.pause(), true);
        const enforceEnd = () => {
          if (media.paused) return;
          if (media.currentTime >= end) media.pause();
          else requestAnimationFrame(enforceEnd);
        };
        media.addEventListener("playing", enforceEnd);
        actions.append(play, pause);
        section.append(actions);
      }
      media.setAttribute("aria-label", cut ? "Proposed excerpt" : metadata.name);
      media.addEventListener("error", () => say("This recording could not be played in your browser."));
      section.append(media);
      load.remove();
    }), true);
    section.append(load);
  }
  function showReview(data, section) {
    const material = data.review.material;
    section.append(node("p", "Revision " + data.review.version, "detail"));
    if (material.kind === "quote") section.append(node("blockquote", material.quotation, "block"));
    if (material.kind === "clip") {
      section.append(node("p", "From " + material.startMs / 1000 + " to " + material.endMs / 1000 + " seconds."));
      originalButton(section, null, material);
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
    const briefing = card(data.review ? "Material for your review" : "What to talk about");
    if (data.review) showReview(data, briefing);
    else {
      const questions = node("ol");
      for (const prompt of data.prompts) questions.append(node("li", prompt));
      briefing.append(questions);
      if (data.filmingNotes) briefing.append(node("h3", "Filming notes"), paragraph(data.filmingNotes));
      if (data.disclosure) briefing.append(node("h3", "Disclosure"), paragraph(data.disclosure));
      briefing.append(node("p", "You can decline. A positive response is never required.", "detail"));
    }
    briefing.append(node("p", "Link expires " + new Date(data.expiresAt).toLocaleString() + ".", "detail"));
    grid.append(briefing, data.response ? readback(data) : compose(data));
    content.replaceChildren(grid);
  }
${responseScript}

  open.addEventListener("click", () => busy(open, async () => {
    render(await api("view"));
    byId("title").tabIndex = -1;
    byId("title").focus();
  }));
  addEventListener("pagehide", () => { stopRecording(); clearPreviews(); });
})();`
