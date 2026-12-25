/** What an approved call did, in one sentence for the person who said yes. Without one the page says only that the action ran. */
export function whatItDid(action: string, result: Record<string, unknown>): string | undefined {
  if (action === 'proof.request.send') {
    if (result.state === 'sent') return 'The mail service took this mail.'
    if (result.state === 'not_sent') return 'No mail left. Your agent can read why.'
    if (result.state === 'uncertain') return 'Nobody knows yet whether this mail left. Look in your mail service.'
  }
  if (action === 'placement.publish' && result.kind === 'managed') return result.previousCutId ? 'The link shows the new version from now on, wherever it stands.'
    : 'The link is open. People see what it shows once somebody puts it on a page.'
  if (action === 'placement.reconcile' && result.placementId && result.evidence) return 'It is written down that this copy is gone. Nothing was sent.'
  if (action === 'rights.record_evidence' && (result.evidence as { outcome?: unknown } | undefined)?.outcome === 'declined')
    return 'This no is written down and counts. A link of this Muslin that stood on that yes alone is closed. A copy elsewhere stays up until somebody takes it down.'
  if (action === 'rights.record_evidence' && result.confirmed === true) {
    if (result.notTheirs) return 'This is written down and opens nothing. Only the customer can say yes to their own words.'
    if (result.refusedSince) return 'This is written down and opens nothing. They said no since, or took everything back.'
    if (result.takenBack) return 'This is written down and counts. They took this use back before. If this yes is older than that, ask your agent to record the no again.'
    return 'This is written down and counts. It puts nothing online by itself.'
  }
}
