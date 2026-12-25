/** Where a person takes back or narrows what they allowed. The button says what it does. Only ending everything asks once more. */
export const withdrawScript = String.raw`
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
    const send = control => busy(control, async () => {
      const next = JSON.stringify([choice.value, type.value, note.value]);
      if (previous && previous !== next) key = crypto.randomUUID();
      previous = next;
      await api("withdraw", { name: data.response.actor.name, choice: choice.value, type: type.value, note: note.value, key });
      render(await api("view"));
      say(type.value === "withdraw" ? "Taken back. It is in effect now." : "Changed. It is in effect now.");
      content.querySelector("[data-taken-back]")?.focus();
    });
    const everything = () => choice.value === "private_intake", back = () => type.value === "withdraw";
    const control = button("", () => {
      // Allowing less without saying what is refused as it is, so there is nothing to ask first.
      if (!everything() || !back() && !note.value.trim()) return send(control);
      control.hidden = true;
      sure.hidden = false;
      sure.focus();
    });
    const sure = node("div"), question = node("h3"), means = node("p"), actions = node("div", "", "actions");
    question.id = "sure-question";
    means.id = "sure-means";
    sure.tabIndex = -1;
    sure.setAttribute("role", "group");
    sure.setAttribute("aria-labelledby", question.id);
    sure.setAttribute("aria-describedby", means.id);
    const yes = button("", () => send(yes));
    actions.append(yes, button("No, leave it as it is", () => { ask(); control.focus(); }, true));
    sure.append(question, means, actions);
    function ask() {
      sure.hidden = true;
      control.hidden = false;
      control.textContent = back() ? (everything() ? "Take everything back" : "Take back this use") : "Allow less for " + (everything() ? "everything" : "this use");
      question.textContent = back() ? "Take back everything you sent?" : "End every use until you agree again?";
      means.textContent = (back() ? data.requester + " may then not use your words, your pictures, your recording or your name any more." : "Every use ends now. " + data.requester + " then has to ask you anew for what you still allow.")
        + " It counts at once, and you cannot undo it here.";
      yes.textContent = back() ? "Yes, take everything back" : "Yes, end every use";
    }
    ask();
    for (const select of [choice, type]) select.addEventListener("change", ask);
    fields.append(label("What it is about", choice), label("What you want", type), label(done ? "Anything we should know (optional)"
      : "What you still allow, or anything else we should know (needed when you allow less)", note), control, sure);
    return fields;
  }
`
