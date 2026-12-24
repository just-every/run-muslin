import type { PageLetters } from "../letters/page.ts"
import { allowedUses } from "./allowed-uses.ts"
import { answerView, getAnswer, requestWithdrawal, submitAnswer, withdrawalList } from "./answers.ts"
import { linkCancelled, tooLate, whenCancelled } from "./cancellation.ts"
import {
  digest, id, invalid, linkOpen, missing, now, ProofError, secureOrigin, unpack,
  type Db, type LinkRow, type RequestRow, type ReviewRow,
} from "./data.ts"
import { boundedBody, maxMedia, readOriginal, type Original } from "./media.ts"
import { contributionPage } from "./page.ts"
import { readReviewClip } from "./clip-media.ts"
import type { Packet } from "./requests.ts"
import type { ReviewMaterial } from "./reviews.ts"
import { recordedPermissions, writtenUses } from "./rights.ts"
import { isOver, noNoes, sameUse, type Choice, type Noes, type Specification } from "./terms.ts"

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Cross-Origin-Resource-Policy": "same-origin",
}

function response(value: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(value, { status, headers: { ...headers, ...extra } })
}

async function readBody(request: Request, mediaAllowed: boolean) {
  const type = request.headers.get("Content-Type") ?? ""
  if (mediaAllowed && /^multipart\/form-data;/i.test(type)) {
    const body = await boundedBody(request, maxMedia + 65_536)
    let form: FormData
    try {
      form = await new Response(body, { headers: { "Content-Type": type } }).formData()
    } catch {
      return invalid("The upload is not valid multipart form data.")
    }
    const payload = form.get("payload")
    const file = form.get("original")
    if (typeof payload !== "string" || payload.length > 32_768 ||
        form.getAll("payload").length !== 1 || form.getAll("original").length > 1 ||
        (file !== null && !(file instanceof File))) return invalid("The submission requires a payload and at most one recording.")
    return { payload: decode(payload), file }
  }
  if (!/^application\/json(?:\s*;|$)/i.test(type)) return invalid("Use a JSON response payload.")
  return { payload: decode(new TextDecoder().decode(await boundedBody(request, 65_536))), file: null }
}

function decode(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return invalid("The response payload is not valid JSON.")
  }
}

/** The link of a cancelled request opens as well, with `revoked_at` set. It serves only `calledOff`. */
async function authorize(db: Db, request: Request, linkId: string) {
  const authorization = request.headers.get("Authorization")
  const token = /^Bearer ([a-f0-9]{64})$/.exec(authorization ?? "")?.[1]
  if (!token) return missing()
  const found = await db.prepare(`SELECT l.*, ${whenCancelled("l.request_id")} AS cancelled_at FROM proof_links l
    WHERE l.id = ? AND l.token_hash = ? AND (${linkOpen} OR ${linkCancelled})`)
    .bind(linkId, await digest(token)).first<LinkRow & { cancelled_at: number | null }>()
  if (!found) return missing()
  // A newer link can have closed this one before, and an earlier version of Muslin can have made it after the cancellation.
  const { cancelled_at, ...row } = found, link: LinkRow = { ...row, revoked_at: cancelled_at ?? row.revoked_at }
  const owner = await db.prepare("SELECT * FROM proof_requests WHERE id = ?").bind(link.request_id).first<RequestRow>()
  if (!owner) return missing()
  const review = link.review_id
    ? await db.prepare("SELECT * FROM proof_reviews WHERE id = ? AND request_id = ?")
      .bind(link.review_id, owner.id).first<ReviewRow>()
    : null
  if (link.review_id && !review) return missing()
  return { link, owner, review }
}

const answering = (link: LinkRow) => link.expires_at > now()

/** What the studio knows and this module does not: where the words of one request stand, and the noes from outside the page.
 *  `letters` lets the person end all mail, which is apart from what they answer and allow here. */
export interface Studio extends Noes { places?: (requestId: string) => Promise<unknown[]>; letters?: PageLetters }

async function view(db: Db, link: LinkRow, owner: RequestRow, review: ReviewRow | null, studio: Studio, company?: string) {
  if (link.opened_at === null) {
    const opened = await db.prepare(`UPDATE proof_links AS l SET opened_at = COALESCE(opened_at, ?)
      WHERE l.id = ? AND ${linkOpen}`).bind(now(), link.id).run()
    if (!opened.meta.changes) return missing()
  }
  const spec = unpack<Specification>(owner.specification)
  const answer = await getAnswer(db, owner.id, link.review_id)
  // The person can have said yes, and taken it back, on another page they were sent for the same request.
  const [{ allowed, past, everythingEnded }, { records }] = await Promise.all([
    allowedUses(db, owner.id, studio), recordedPermissions(db, owner.owner, { requestId: owner.id }, studio),
  ])
  const here = allowed.filter(use => use.answerId === answer?.id).map(use => use.choice)
  const written = answer ? writtenUses(records) : [], running = written.filter(use => !isOver(use.scope))
  const told = ({ language, scope }: Omit<Choice, "id">) => ({ language, scope })
  // A list that cannot be read is said to be missing, never shown as empty. The receipt and the way to withdraw stay.
  const known = !answer || !studio.places ? undefined : await studio.places(owner.id).catch(error => {
    console.error("A customer's page cannot list where their words stand", error)
    return null
  })
  return {
    ...known !== undefined && { places: known },
    // The page is headed with the company's name today, so it says the same name throughout.
    requester: company ?? unpack<Packet>(link.packet).requester,
    participant: spec.participant.name,
    ...(review ? {
      review: { id: review.id, revisionId: review.revision_id, version: review.version, material: unpack<ReviewMaterial>(review.material) },
      choices: unpack<Choice[]>(review.terms),
    } : { prompts: spec.prompts, filmingNotes: spec.filmingNotes, recordingTerms: spec.recordingTerms, choices: spec.choices }),
    disclosure: spec.disclosure?.wording ?? "",
    expiresAt: new Date(link.expires_at).toISOString(),
    mediaAvailable: answering(link),
    response: answer ? answerView(answer) : null,
    withdrawals: answer ? await withdrawalList(db, answer.id) : [],
    everythingEnded, allowed: here.map(choice => choice.id),
    // The dates of each allowed use today. Somebody may have written down an earlier end that the customer asked for.
    dates: Object.fromEntries(here.map(({ id, scope: { startsAt, endsAt } }) => [id, { startsAt, endsAt }])),
    allowedElsewhere: allowed.filter(use => use.answerId !== answer?.id).map(use => use.choice),
    // What they allowed in a mail or a call and a person here stands behind.
    allowedByLetter: running.map(told),
    // What they allowed until a day that has passed, wherever they said so, and did not allow for longer since.
    past: answer ? [...past.map(use => use.choice), ...written.filter(use => !running.includes(use))]
      .filter(({ scope }) => ![...allowed.map(use => use.choice), ...running].some(use => sameUse(use.scope, scope))).map(told) : [],
    letters: await studio.letters?.said(spec.participant.contact),
  }
}

/** All that the page of a cancelled request still says: who asked, that it is over, and how to end all mail. No question, no terms. */
async function calledOff(link: LinkRow, owner: RequestRow, studio: Studio, company?: string) {
  return {
    calledOff: new Date(link.revoked_at!).toISOString(), requester: company ?? unpack<Packet>(link.packet).requester,
    letters: await studio.letters?.said(unpack<Specification>(owner.specification).participant.contact),
  }
}

async function getOriginal(db: Db, binding: D1Database, link: LinkRow) {
  const answer = await getAnswer(db, link.request_id, null)
  if (!answer?.original) return missing()
  return readOriginal(binding, unpack<Original>(answer.original))
}

/** `company` names whose page it is: a customer knows the company, not this product. Before the owner saved a name the
 *  page names nobody until the private request is open, and then the person who wrote.
 *  `changed` runs once an answer or a withdrawal is on record. The customer's page never depends on it. */
export async function participant(request: Request, db: D1Database, origin: string, company: () => Promise<string | undefined>, changed?: (what: "answer" | "withdrawal") => unknown, studio: Studio = noNoes): Promise<Response | null> {
  const url = new URL(request.url)
  if (!url.pathname.startsWith("/contribute/")) return null
  try {
    if (url.origin !== secureOrigin(origin) || url.search) return missing()
    const match = /^\/contribute\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\/(view|answer|withdraw|stop|original|excerpt))?$/.exec(url.pathname)
    if (!match) return missing()
    const [, linkId, endpoint] = match
    const method = endpoint === "answer" || endpoint === "withdraw" || endpoint === "stop" ? "POST" : "GET"
    if (request.method !== method) return response(
      { code: "method_not_allowed", message: "This method is unavailable." }, 405, { Allow: method },
    )
    if (!endpoint) {
      const nonce = id().replaceAll("-", "")
      return new Response(contributionPage(nonce, await company()), { headers: {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; " +
          "script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; connect-src 'self'; media-src blob:",
        "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()",
      } })
    }
    const sourceOrigin = request.headers.get("Origin")
    if ((method === "POST" && sourceOrigin !== origin) || (sourceOrigin && sourceOrigin !== origin)) {
      return response({ code: "invalid_origin", message: "Open the contribution on its original site." }, 403)
    }
    const session = db.withSession("first-primary")
    const { link, owner, review } = await authorize(session, request, linkId)
    if (link.revoked_at !== null && endpoint !== "stop") return endpoint === "view" ? response(await calledOff(link, owner, studio, await company()))
      : endpoint === "answer" ? tooLate() : missing()
    // Past the time to answer the link is for the receipt and a withdrawal, never the recorded media.
    if ((endpoint === "original" || endpoint === "excerpt") && !answering(link)) return missing()
    if (endpoint === "original") {
      if (review) return missing()
      return await getOriginal(session, db, link)
    }
    const isClipReview = review && unpack<ReviewMaterial>(review.material).kind === "clip"
    if (endpoint === "excerpt") {
      if (!isClipReview) return missing()
      const { media, bytes } = await readReviewClip(session, review)
      if ((await authorize(db.withSession("first-primary"), request, linkId)).link.revoked_at !== null) return missing()
      return new Response(bytes, { headers: {
        ...headers,
        "Content-Type": media.type,
        "Content-Length": String(media.size),
        "Content-Disposition": 'attachment; filename="excerpt.' + (media.type === "video/mp4" ? "mp4" : "wav") + '"',
        "X-Proof-SHA256": media.sha256,
      } })
    }
    if (endpoint === "view") {
      if (isClipReview) await readReviewClip(session, review)
      return response(await view(session, link, owner, review, studio, await company()))
    }
    if (endpoint === "withdraw") {
      const { payload } = await readBody(request, false)
      const receipt = await requestWithdrawal(session, owner, link, payload, studio)
      await changed?.("withdrawal")
      return response(receipt)
    }
    if (endpoint === "stop") {
      const { contact } = unpack<Specification>(owner.specification).participant
      if (!studio.letters) return missing()
      await readBody(request, false)
      await studio.letters.stop(contact)
      return response(await studio.letters.said(contact))
    }
    const { payload, file } = await readBody(request, !review)
    if (isClipReview) await readReviewClip(session, review)
    const answer = await submitAnswer(session, db, link, owner, review, payload, file)
    await changed?.("answer")
    return response(answer)
  } catch (error) {
    return reportError(error)
  }
}

function reportError(error: unknown) {
  if (error instanceof ProofError) return response({ code: error.code, message: error.message }, error.status)
  return response({ code: "temporarily_unavailable", message: "The request could not be completed. Check your receipt or try again." }, 503)
}
