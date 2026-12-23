export const responseScript = String.raw`
  function nameField() {
    const name = node("input");
    name.maxLength = 200;
    name.autocomplete = "name";
    return name;
  }
  function compose(data) {
    const section = card(data.review ? "Your decision" : "Your response");
    const name = nameField();
    section.append(label("Type your full name: " + data.participant, name));
    const note = node("textarea");
    note.maxLength = 2000;
    const entered = node("textarea");
    entered.maxLength = 18000;
    const consent = node("input");
    consent.type = "checkbox";
    const camera = node("input");
    camera.maxLength = 200;
    let original, durationMs, preview;
    let recording = false;
    const block = node("div");
    const file = node("input");
    file.type = "file";
    file.accept = "audio/wav,audio/x-wav,audio/mp4,audio/webm,video/mp4,video/webm,.wav,.mp4,.m4a,.webm";
    const previewArea = node("div");
    const cameraLabel = label("Camera operator (if someone else filmed)", camera);
    cameraLabel.hidden = true;
    const selectOriginal = (value, duration) => {
      if (preview?.src) {
        URL.revokeObjectURL(preview.src);
        clips.delete(preview.src);
      }
      previewArea.replaceChildren();
      original = value;
      durationMs = duration;
      cameraLabel.hidden = !value?.type.startsWith("video/");
      if (cameraLabel.hidden) camera.value = "";
      if (!value) return;
      preview = playable(value, true);
      preview.setAttribute("aria-label", "Preview your take");
      preview.addEventListener("loadedmetadata", () => {
        if (original === value && !durationMs && Number.isFinite(preview.duration) && preview.duration > 0) {
          durationMs = Math.max(1, Math.round(preview.duration * 1000));
        }
      });
      preview.addEventListener("error", () => say("This take could not be previewed in your browser."));
      previewArea.append(preview, button("Remove this take", () => {
        file.value = "";
        selectOriginal(null);
      }, true));
    };
    if (!data.review) {
      file.addEventListener("change", () => {
        const chosen = file.files[0] || null;
        const refused = chosen?.type.startsWith("image/") ? "This page takes sound and film, not photos. " + chosen.name + " was not added."
          : chosen?.size > limit ? chosen.name + " is " + megabytes(chosen.size) + ", and this page takes up to " + megabytes(limit) + ". It was not added. Choose a shorter one, or record here." : "";
        if (refused) file.value = "";
        selectOriginal(refused ? null : chosen);
        say(refused);
      });
      block.append(label("Write in your own words (optional with a recording)", entered));
      block.append(label("Add sound or film if you like, no photos (WAV, WebM or MP4, up to " + megabytes(limit) + ")", file));
      stopRecording = recorder(block, (take, duration) => { file.value = ""; selectOriginal(take, duration); },
        active => { recording = active; });
      block.append(previewArea, cameraLabel);
      const intake = node("fieldset");
      intake.append(node("legend", "What happens with your answer"), paragraph(data.recordingTerms), label("I agree to this", consent));
      block.append(intake);
      section.append(block);
    }
    const terms = node("fieldset");
    terms.append(node("legend", data.review ? "Proposed terms for this revision" : "Optional permission to publish"));
    if (!data.choices.length) terms.append(node("p", "No publication uses are proposed."));
    else terms.append(node("p", "Select only the uses you allow. Leave all unselected to keep your contribution private.", "detail"));
    const boxes = data.choices.map(({ scope }) => {
      if (scope.endsAt && Date.parse(scope.endsAt) <= Date.now()) return null;
      const checkbox = node("input");
      checkbox.type = "checkbox";
      return checkbox;
    });
    terms.append(...uses(data.choices, boxes));
    section.append(terms);
    const nameAs = node("input");
    nameAs.maxLength = 200;
    if (!data.review && data.choices.length) {
      const offered = new Set(data.choices.map(choice => choice.scope.attribution));
      terms.append(label("Name me as (optional). This is what people read beside your words. Leave it empty to be named "
        + (offered.size === 1 ? "as " + [...offered][0] : "as it says with each use"), nameAs));
    }
    if (data.review) section.append(label("Note for the requester (required when requesting changes)", note));
    const actions = node("div", "", "actions");
    let saving = false;
    const submit = (control, outcome) => busy(control, async () => {
      if (saving) return;
      if (recording) {
        say("Stop and preview your take before sending a decision.");
        return;
      }
      saving = true;
      try {
        const payload = { name: name.value, outcome, choices: [], comment: note.value };
        if (outcome === "confirmed" || outcome === "returned") {
          payload.choices = data.choices.filter((_, i) => boxes[i]?.checked).map(({ id }) => id);
        }
        let body = payload;
        if (outcome === "returned") {
          Object.assign(payload, { text: entered.value, recordingAccepted: consent.checked, cameraOperator: camera.value, nameAs: nameAs.value });
          if (original) {
            payload.durationMs = durationMs;
            body = new FormData();
            body.append("payload", JSON.stringify(payload));
            body.append("original", original);
          }
        }
        await api("answer", body);
        const saved = await api("view");
        render(saved);
        say("Your response was recorded. Your receipt is below.");
        focusReadback();
      } finally {
        saving = false;
      }
    });
    const primary = button(data.review ? "Confirm this revision" : "Send my contribution",
      () => submit(primary, data.review ? "confirmed" : "returned"));
    const decline = button("Decline", () => submit(decline, "declined"), true);
    actions.append(primary, decline);
    if (data.review) {
      const changes = button("Request changes", () => submit(changes, "changes_requested"), true);
      actions.append(changes);
    }
    section.append(actions);
    return section;
  }

  function focusReadback() {
    const heading = content.querySelector("[data-receipt]");
    if (heading) heading.focus();
  }
  function readback(data) {
    const section = card("Your receipt");
    const heading = section.firstElementChild;
    heading.tabIndex = -1;
    heading.dataset.receipt = "";
    const r = data.response;
    const outcomes = { returned: "Contribution received", confirmed: "Revision confirmed", declined: "Declined", changes_requested: "Changes requested" };
    section.append(node("h3", outcomes[r.outcome]), paragraph("Receipt " + r.receiptId + "\n" + new Date(r.at).toLocaleString()));
    if (r.originalText) section.append(node("blockquote", r.originalText, "block"));
    if (r.original && data.mediaAvailable) originalButton(section, r.original);
    if (r.cameraOperator) section.append(paragraph("Camera operator: " + r.cameraOperator));
    if (r.comment) section.append(paragraph(r.comment));
    if (r.recordingTerms) section.append(node("h3", "What happens with your answer"), paragraph(r.recordingTerms));
    const { over, allowed } = standing(data), all = takesAll(data), written = data.allowedByLetter;
    if (allowed.length) {
      section.append(node("h3", "Publication uses you allow"), ...uses(allowed));
    } else if (r.outcome === "returned" || r.outcome === "confirmed") {
      section.append(node("p", !r.choices.length ? "You granted no publication permission on this page."
        : data.allowedElsewhere.length || written.length ? "You allow none of the uses on this page any more." : "You allow no use any more."));
    }
    if (over && !data.withdrawals.some(entry => entry.choice === "private_intake")) {
      section.append(paragraph("You took back everything you sent, on the page where you first answered. That ended the uses on this page too."));
    }
    if (data.allowedElsewhere.length) {
      section.append(node("h3", "You also allow, on another page you were sent"), ...uses(data.allowedElsewhere),
        paragraph("To take one of these back, open the link in the mail that asked for it."
          + (r.outcome === "returned" ? " Taking back everything here ends them too." : "")));
    }
    if (written.length) {
      section.append(node("h3", "You also allow, as " + data.requester + " wrote down from a mail, a letter or a call"), ...uses(written),
        paragraph(all ? "Taking back everything here ends this too. To take back one of these alone, or if you did not say this, write to " + data.requester + "."
          : "To take this back, open the page where you first answered, or write to " + data.requester + "."));
    }
    if (data.past.length) section.append(node("h3", "Past its last day"), ...data.past.map(use => term(node("h3", called(use, data.past)), use.language, [
      ["Ended", "By itself. Its last day was " + lastDay(use.scope.endsAt)],
      ["What for", use.scope.purpose + ", " + use.scope.audience + ", " + use.scope.territory],
    ])), paragraph("You need not take this back. " + data.requester + " may not show your words there any more. Below you see what still stands."));
    if (data.places !== undefined && (all || r.outcome === "confirmed" || written.length || data.past.length)) section.append(...whereWordsStand(data));
    for (const entry of data.withdrawals) {
      const use = r.choices.find(choice => choice.id === entry.choice);
      const about = entry.choice === "private_intake" ? "everything" : use ? called(use, r.choices) : entry.choice;
      const back = entry.request.type === "withdraw";
      section.append(node("h3", (back ? "Taken back: " : "Change asked for: ") + about), paragraph(new Date(entry.created_at).toLocaleString() +
        ". It counts from this moment, and nobody has to agree." + (back ? "" : " This use has ended until you say yes to new terms.") +
        (entry.request.note ? "\n" + entry.request.note : "") + "\nReceipt " + entry.id));
    }
    if (!over && (all || allowed.length)) section.append(withdraw(data, allowed));
    return section;
  }
  // What is on record, said as such. A copy nobody wrote down is not known here.
  function whereWordsStand(data) {
    const title = node("h3", "Where your words stand");
    if (!data.places) return [title, paragraph("This list cannot be shown right now. Open this page again later, or ask " + data.requester + ".")];
    if (!data.places.length) return [title, paragraph(data.requester + " has written down no place so far. That is not proof that there is none: a copy nobody wrote down is not known here.")];
    const says = {
      shown: "Can be seen there.",
      recorded: "Written down as put there. Whether it is still up was not checked.",
      unknown: "Planned or sent there. Whether it can be seen is not known.",
      closed: "Closed. The picture no longer loads. Text around it on that page may still be there until somebody takes it out.",
      to_remove: "It is to go. It still has to be taken down there.",
      asked: "It is to go. They were asked to take it down and have not confirmed.",
      removed: "Taken down.",
    };
    const list = node("ul");
    for (const place of data.places) {
      const item = node("li", place.where + " (" + channelWord(place.channel) + "), since " + new Date(place.since).toLocaleDateString() + ". " + (says[place.state] || says.unknown));
      if (place.url && !["closed", "removed"].includes(place.state)) {
        const link = node("a", "Look at it");
        link.href = place.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        item.append(" ", link);
      } else if (!place.url) item.append(" No address was written down.");
      list.append(item);
    }
    return [title, list, node("p", "This is what " + data.requester + " wrote down here. If you see your words anywhere else, tell them.", "detail")];
  }
  function withdraw(data, allowed) {
    const fields = node("fieldset");
    // Nothing runs any more once every use has passed its last day. Their words are still kept, so they can take those back.
    const done = over(data);
    fields.append(node("legend", done ? "Take back everything you sent" : "Take back or change what you allowed"));
    const terms = allowed.map(choice => [choice.id, "Only this use: " + called(choice, allowed)]);
    if (takesAll(data)) terms.unshift(["private_intake", done ? "Everything I sent" : "Everything I sent, in every use"]);
    const choice = options(terms);
    const type = options([["withdraw", "Take it back"], ...(done ? [] : [["narrow", "Allow less than before"]])]);
    const note = node("textarea");
    note.maxLength = 2000;
    let key = crypto.randomUUID();
    let previous = "";
    const control = button("Send", () => busy(control, async () => {
      const next = JSON.stringify([choice.value, type.value, note.value]);
      if (previous && previous !== next) key = crypto.randomUUID();
      previous = next;
      await api("withdraw", { name: data.response.actor.name, choice: choice.value, type: type.value, note: note.value, key });
      render(await api("view"));
      say(type.value === "withdraw" ? "Taken back. It is in effect now." : "Changed. It is in effect now.");
      content.querySelector("[data-taken-back]")?.focus();
    }));
    fields.append(label("What it is about", choice), label("What you want", type), label(done ? "Anything we should know (optional)"
      : "What you still allow, or anything else we should know (needed when you allow less)", note), control);
    return fields;
  }
`
