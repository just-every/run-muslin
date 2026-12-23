/** What a person reads first once they took something back: what, since when, and what became of every place on record. */
export const takenBackScript = String.raw`
  function takenBack(data) {
    const latest = [...data.withdrawals].sort((a, b) => b.created_at - a.created_at);
    const everything = latest.find(entry => entry.choice === "private_intake");
    // Everything can have ended on another page they were sent. The newest entry here is then about one use, with a date of its own.
    const entry = everything || (data.everythingEnded ? undefined : latest[0]);
    if (!entry && !data.everythingEnded) return [];
    const uses = data.response.choices, use = entry && uses.find(choice => choice.id === entry.choice);
    const back = !entry || entry.request.type === "withdraw", all = !!everything || data.everythingEnded;
    const box = card(all ? (back ? "Everything you sent is taken back" : "Everything you allowed has ended until you agree again") : (back ? "Taken back: " : "Ended until you agree again: ") + (use ? called(use, uses) : entry.choice));
    box.classList.add("taken-back");
    box.dataset.takenBack = "";
    box.tabIndex = -1;
    box.append(paragraph((entry ? "In effect since " + new Date(entry.created_at).toLocaleString() + ". From then on " : "In effect. ")
      + data.requester + (all ? " may not use your words, your recording or your name any more." : " may not use your answer for this any more.")
      + " Nobody has to agree."));
    if (data.places === null) box.append(paragraph("Which places are closed cannot be shown right now. That changes nothing about what you took back. Open this page again later."));
    else if (data.places) {
      const at = (...states) => data.places.filter(place => states.includes(place.state)).map(place => place.where + " (" + channelWord(place.channel) + ")");
      const list = node("ul"), tell = (words, places) => { if (places.length) list.append(node("li", words + places.join(", ") + ".")); };
      tell("Closed, it no longer loads: ", at("closed"));
      tell("Taken down: ", at("removed"));
      tell("Still to be taken down by " + data.requester + ": ", at("to_remove", "asked"));
      if (all) tell("Not known whether it is down: ", at("shown", "recorded", "unknown"));
      if (list.children.length) box.append(list);
      else if (all && !data.places.length) box.append(paragraph("Your words were not put anywhere, as far as " + data.requester + " wrote down."));
    }
    if (!all && [standing(data).allowed, data.allowedElsewhere, data.allowedByLetter].some(uses => uses.length))
      box.append(paragraph("What you still allow, or allowed again since, is in your receipt."));
    return [box];
  }
`
