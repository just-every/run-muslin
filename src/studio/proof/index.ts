import type { StandingGuard } from "../../modules/agent-door/index.ts"
import { readAnswer } from "./answers.ts"
import { cancelRequest } from "./cancellation.ts"
import { invalid, missing, object, oneOf, owned, ProofError, secureOrigin, text } from "./data.ts"
import { prepareRequest, manageLink, requestStatus, reserveSend, transportReceipt } from "./requests.ts"
import { editRevision, getRevision, revisionView } from "./revisions.ts"
import { requestReview } from "./reviews.ts"
import { checkRights, inspectRights, recordEvidence } from "./rights.ts"
import { attachSource, findSource, readSource } from "./sources.ts"
import { noNoes, type Noes } from "./terms.ts"
import { readTranscript, transcribe } from "./transcripts.ts"

export { participant } from "./participant.ts"
export { bindProofMedia } from "./media.ts"
export { ProofError } from "./data.ts"

/** The authenticated dispatcher supplies the trusted actor after role, policy and Pause checks.
 *  `requester` is the name the participant reads. Records stay with the actor.
 *  `standing` is the owner's lasting yes a send runs on. `known` tells what the customer took back outside their page. */
export async function proof(db: D1Database, actor: string, action: string, input: Record<string, unknown>, origin: string, requester = actor, standing?: StandingGuard, known: Noes = noNoes): Promise<unknown> {
  if (typeof actor !== "string" || !actor.trim()) throw new ProofError(401, "unauthenticated", "An authenticated operator is required.")
  const owner = text(actor, "Authenticated actor", 500)
  if (/[\r\n\x00-\x1f]/.test(owner)) return invalid("Operator identity must be a single line.")
  const name = text(requester, "Requester name", 500).replace(/[\x00-\x1f]+/g, " ")
  const site = secureOrigin(origin)
  const data = object(input, "Operator action")
  const session = db.withSession("first-primary")
  switch (action) {
    case "proof.request.prepare": return prepareRequest(session, owner, data, site, name)
    case "proof.request.status": return requestStatus(session, owner, data)
    case "proof.request.packet": return manageLink(session, owner, "packet", data, site, name)
    case "proof.request.cancel": return cancelRequest(session, owner, data)
    case "proof.request.expire": return manageLink(session, owner, "expire", data, site, name)
    case "proof.request.reissue": return manageLink(session, owner, "reissue", data, site, name)
    case "proof.request.send": return reserveSend(session, owner, data, standing)
    case "proof.request.receipt": return transportReceipt(session, owner, data, true)
    case "proof.request.recheck": return transportReceipt(session, owner, data, false)
    case "proof.response.read": return readAnswer(session, owner, data, false, db, known)
    case "proof.response.original": return readAnswer(session, owner, data, true, db, known)
    case "proof.source.attach": return attachSource(session, db, owner, data)
    case "proof.source.describe": return readSource(session, db, owner, data, false)
    case "proof.source.original": return readSource(session, db, owner, data, true)
    case "proof.source.transcribe": return transcribe(session, owner, data)
    case "proof.source.transcript": {
      const request = await owned(session, owner, data.requestId)
      const source = await findSource(session, request.id, data.sourceId)
      return readTranscript(session, source.id, data.version)
    }
    case "proof.excerpt.edit": return editRevision(session, owner, data, oneOf(data.kind, ["quote", "clip"], "Excerpt kind"))
    case "proof.story.edit": return editRevision(session, owner, data, "story")
    case "proof.revision.read": {
      const row = await owned(session, owner, data.requestId)
      return revisionView(await getRevision(session, row.id, data.id, data.version))
    }
    case "rights.request": return requestReview(session, owner, data, site, name)
    case "rights.record_evidence": return recordEvidence(session, owner, data)
    case "rights.inspect": return inspectRights(session, owner, data, known)
    case "rights.check": return checkRights(session, owner, data, known)
    default: return missing()
  }
}
