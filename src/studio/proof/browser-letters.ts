/** The person's own way to end all mail, apart from their answer: declining or withdrawing is about this request alone. */
export const lettersScript = String.raw`
  function letters(data) {
    const section = card("Mail from " + data.requester);
    section.classList.add("section");
    const stopped = at => section.replaceChildren(section.firstElementChild,
      node("p", "You said on " + new Date(at).toLocaleDateString() + " that they should not write to you again. They send you no more requests."));
    if (data.letters.stoppedAt) stopped(data.letters.stoppedAt);
    else {
      const control = button("Do not write to me again", () => busy(control, async () => {
        stopped((await api("stop", {})).stoppedAt);
        say("Recorded. You get no more requests by mail.");
      }), true);
      section.append(node("p", "This ends all requests by mail, not only this one. It changes nothing about what you answered or allowed here."), control);
    }
    return section;
  }
`
