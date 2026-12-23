/** What reading means in Muslin, said beside the choice "Look only" on /agents/keys. */
const customers = ' It also reads what your customers wrote, said or filmed for you, with their names, even before you publish it, and the addresses of people who asked for no more mail.'
/** What a no does, said above the button Decline of one request. */
const decline = '<p id="decline-means" class="meta">Decline ends this one request, and nothing in it happens. The agent and its other requests go on, and it can ask you again with a new request.</p>'

/** The shared pages say what holds for every tool of this kind. This adds the sentences that hold only here. */
export function withOwnWords(page: Response, path: string): Response {
  if (path === '/agents/keys') return new HTMLRewriter().on('#access-look > p', { element(choice) { choice.append(customers) } }).transform(page)
  if (!path.startsWith('/agents/approvals/')) return page
  return new HTMLRewriter()
    .on('#decline-reason', { element(reason) { reason.after(decline, { html: true }) } })
    .on('button[data-approval-action="reject"]', { element(button) { button.setAttribute('aria-describedby', 'decline-means') } })
    .transform(page)
}
