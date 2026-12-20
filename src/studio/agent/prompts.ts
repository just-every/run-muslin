import type { AgentDoorOptions } from '../../modules/agent-door/index.ts'

const message = (text: string) => [{ role: 'user', content: { type: 'text', text } }]

export const prompts = [
  {
    name: 'muslin.customer_filming_packet',
    title: 'Prepare a customer filming packet',
    clauses: ['MEDIA-010', 'PROOF-001', 'PROOF-002', 'PROOF-003'],
    description: 'Prepare, send and verify a request for the named participant’s own recording.',
    messages: () => message(
      'Confirm the named participant and authorized sender. Prepare open questions, the proposed publisher and uses, and audio, lighting, framing and retake guidance. Use the scoped packet and the permitted transport, then verify its receipt. Check proof.request.status and proof.response.read for an actual return or decline, reconcile an uncertain send before retrying, and continue permitted work while waiting. The participant supplies their own statement and recording; a qualified rights holder supplies permission. Use proof.source.describe, proof.revision.read and proof.rights.inspect for the exact source, revision and terms. Verify rights.check for the intended use and disclosure before release. Skip prohibited promotion.',
    ),
  },
  {
    name: 'muslin.refresh_released_demo',
    title: 'Refresh a released demo',
    clauses: ['MEDIA-010', 'MEDIA-003', 'MEDIA-007', 'MEDIA-008', 'PROOF-005', 'PROOF-006'],
    description: 'Retake changed product steps and verify a permitted replacement.',
    messages: () => message(
      'Find the current placement, controller, exact release and original capture steps. Prepare a new scoped capture against the named environment and build. Record through the permitted browser session or granted native window, verify the take, and save a new revision with updated captions. Recheck all ingredient rights and disclosure for the actual destination. For a walkthrough, save the revised cuts with walkthrough.edit and publish the new sequenceId. On a missing reply or output_invalid, use placement.find with sequenceId and verify the page and every ordered part before retrying. Never refresh a step in place. For a standalone managed link, read placement.find and muslin://placement/<id> for history and origin GET counts. Check grant.find and rights.check. Refresh with placement.publish using placementId, expectedRevision and a compatible cutId. Verify the same URL and digest. Only undo to a still-authorized cut and never reopen a closed link. For a connected card, use delivery.prepare with a fresh deliveryId and the exact predecessorDeliveryId. Send and reconcile that new ID. Verify the placed receipt and live bytes before using placement.remove with the old deliveryId and the new replacementDeliveryId. Reconcile the old ID and verify supersededBy in placement.find. Keep unresolved removals open. Skip prohibited promotion.',
    ),
  },
] satisfies NonNullable<AgentDoorOptions['prompts']>
