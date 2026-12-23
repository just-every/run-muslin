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
        const photo = chosen?.type.startsWith("image/");
        if (photo) file.value = "";
        selectOriginal(photo ? null : chosen);
        say(photo ? "This page takes sound and film, not photos. " + chosen.name + " was not added." : "");
      });
      block.append(label("Write in your own words (optional with a recording)", entered));
      block.append(label("Add sound or film if you like, no photos (WAV, WebM or MP4, up to 16 MiB)", file));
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
    const checks = [];
    for (const option of data.choices) {
      const checkbox = node("input");
      checkbox.type = "checkbox";
      checks.push([option.id, checkbox]);
      terms.append(term(option, checkbox));
    }
    section.append(terms);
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
          payload.choices = checks.filter(([, check]) => check.checked).map(([id]) => id);
        }
        let body = payload;
        if (outcome === "returned") {
          Object.assign(payload, { text: entered.value, recordingAccepted: consent.checked, cameraOperator: camera.value });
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
    if (r.choices.length) {
      section.append(node("h3", "Publication uses you allowed"));
      for (const choice of r.choices) section.append(term(choice));
    } else if (r.outcome === "returned" || r.outcome === "confirmed") {
      section.append(node("p", "You granted no publication permission."));
    }
    for (const entry of data.withdrawals) {
      const title = entry.request.type === "withdraw" ? "Withdrawal requested" : "Narrower use requested";
      section.append(node("h3", title), paragraph("Receipt " + entry.id + "\n" + entry.choice + "\n" +
        new Date(entry.created_at).toLocaleString() + (entry.request.note ? "\n" + entry.request.note : "")));
    }
    if (r.outcome === "returned" || r.choices.length) section.append(withdraw(data));
    return section;
  }
  function withdraw(data) {
    const fields = node("fieldset");
    fields.append(node("legend", "Narrow or withdraw your permission"));
    const terms = data.response.choices.map(choice => [choice.id, choice.scope.channel + " · " + choice.id]);
    if (data.response.outcome === "returned") terms.push(["private_intake", "Private contribution"]);
    const choice = options(terms);
    const type = options([["withdraw", "Request withdrawal"], ["narrow", "Request narrower use"]]);
    const note = node("textarea");
    note.maxLength = 2000;
    let key = crypto.randomUUID();
    let previous = "";
    const control = button("Send request", () => busy(control, async () => {
      const next = JSON.stringify([choice.value, type.value, note.value]);
      if (previous && previous !== next) key = crypto.randomUUID();
      previous = next;
      await api("withdraw", { name: data.response.actor.name, choice: choice.value, type: type.value, note: note.value, key });
      render(await api("view"));
      say("Your request was recorded. Its receipt is below.");
      focusReadback();
    }));
    fields.append(label("Permission", choice), label("Request", type), label("Details (required for narrower use)", note), control);
    return fields;
  }
`
