/** What an approved call did, in one sentence for the person who said yes. Without one the page says only that the action ran. */
export function whatItDid(action: string, result: Record<string, unknown>): string | undefined {
  if (action === 'proof.request.send') {
    if (result.state === 'sent') return 'The mail service took this mail.'
    if (result.state === 'not_sent') return 'No mail left. Your agent can read why.'
    if (result.state === 'uncertain') return 'Nobody knows yet whether this mail left. Look in your mail service.'
  }
  if (action === 'placement.publish' && result.kind === 'managed') return 'The card’s link is open. People see the card once somebody puts it on a page.'
  if (action === 'placement.reconcile' && result.placementId && result.evidence) return 'It is written down that this copy is gone. Nothing was sent.'
  if (action === 'rights.record_evidence' && result.confirmed === true) return 'This is written down and counts. Nothing is online yet.'
}
