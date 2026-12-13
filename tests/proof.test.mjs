import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { after, before, test } from "node:test"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { bindProofMedia, participant, proof } from "../src/studio/proof/index.ts"

const origin = "https://proof.example.test"
const actor = "Synthetic operator"
const participantName = "Synthetic participant"
let runtime, db, originals

before(async () => {
  runtime = new Miniflare(convertV4MiniflareOptions({
    cf: false, unsafeLocalExplorer: false, telemetry: { enabled: false },
    modules: true,
    script: "export default { fetch() { return new Response(null, { status: 404 }) } }",
    compatibilityDate: "2025-12-13",
    d1Databases: ["DB"],
    r2Buckets: ["ORIGINALS"],
  }))
  db = await runtime.getD1Database("DB")
  originals = await runtime.getR2Bucket("ORIGINALS")
  bindProofMedia(db, originals)
  const migration = await readFile(new URL("../migrations/core/0022_proof.sql", import.meta.url), "utf8")
  await db.batch(migration.trim().split(/\n(?=CREATE )/).map(sql => db.prepare(sql.trim())))
})

after(async () => { await runtime?.dispose() })

const scope = {
  publisher: "Synthetic Studio", purpose: "Customer story", channel: "website", territory: "US", audience: "Public",
  edits: ["verbatim", "excerpt"], attribution: "Synthetic participant at Sample Company", disclosure: "The participant received a fixed honorarium.",
  startsAt: "2020-01-01T00:00:00.000Z", endsAt: "2090-01-01T00:00:00.000Z",
}
const website = { id: "site", language: "I allow the listed use on the publisher's website until the end date.", scope }
const paid = { id: "paid", language: "I allow the listed use in paid placements.", scope: { ...scope, channel: "paid" } }

function specification(key) {
  return {
    key, participant: { name: participantName, contact: "participant@example.test" },
    prompts: ["How did you use the product?", "What changed after using it?"],
    filmingNotes: "Face the light and check the microphone before recording.",
    recordingTerms: "I agree to submit my original contribution for private storage and review.",
    choices: [website, paid],
    disclosure: {
      connection: "Fixed honorarium for time",
      evidence: "Synthetic disclosure record 01",
      wording: scope.disclosure,
      condition: "unconditional",
    },
  }
}

const operate = (action, data, as = actor) => proof(db, as, action, data, origin)

async function capability(link, action, body, from = origin) {
  const url = new URL(link)
  const authorization = "Bearer " + url.hash.slice(1)
  url.hash = ""
  url.pathname += "/" + action
  const headers = { Authorization: authorization }
  if (body !== undefined) {
    headers.Origin = from
    if (!(body instanceof FormData)) {
      headers["Content-Type"] = "application/json"
      body = JSON.stringify(body)
    }
  }
  return participant(new Request(url, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body,
  }), db, origin)
}

async function success(reply) {
  assert.equal(reply.status, 200, reply.ok ? "" : (await reply.clone().json()).message)
  return reply.json()
}

function wav() {
  const samples = 8_000
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write("RIFF")
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write("WAVEfmt ", 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(samples, 24)
  buffer.writeUInt32LE(samples * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write("data", 36)
  buffer.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index += 1) {
    buffer.writeInt16LE(Math.round(Math.sin(index * Math.PI / 10) * 2_000), 44 + index * 2)
  }
  return buffer
}

function recording(payload, bytes) {
  const form = new FormData()
  form.append("payload", JSON.stringify(payload))
  form.append("original", new File([bytes], "synthetic.wav", { type: "audio/wav" }))
  return form
}

test("scoped packet, dropped transport acknowledgement, private recording, terms and withdrawal", async () => {
  const prepared = await operate("proof.request.prepare", specification("intake"))
  const { requestId, linkId, packet, packetSha256 } = prepared
  const base = { requestId }
  const retry = await operate("proof.request.prepare", specification("intake"))
  assert.equal(retry.requestId, requestId)
  assert.ok(retry.packet.url === packet.url)
  assert.equal(packet.to, "participant@example.test")
  assert.match(packet.body, /Face the light/)
  assert.equal(createHash("sha256").update(JSON.stringify(packet)).digest("hex"), packetSha256)
  assert.equal((await operate("proof.request.status", base)).state, "prepared")
  await assert.rejects(operate("proof.request.status", base, "Unrelated operator"), { status: 404 })

  const intent = { ...base, linkId, key: "send-1", intent: "initial", transport: "synthetic-transport" }
  const [dispatch, concurrent] = await Promise.all([
    operate("proof.request.send", intent), operate("proof.request.send", { ...intent, key: "send-racing" }),
  ])
  const send = [dispatch, concurrent].find(result => result.disposition === "send")
  const recheck = [dispatch, concurrent].find(result => result.disposition === "recheck")
  assert.ok(send && recheck)
  assert.equal(recheck.attemptId, send.attemptId)
  assert.ok(send.packet.url === packet.url)
  assert.equal(recheck.packet, undefined)
  const receipt = { ...base, attemptId: send.attemptId }
  await operate("proof.request.receipt", {
    ...receipt, key: "timeout", observation: "uncertain", reference: "synthetic-operation", evidence: "Synthetic timeout.",
  })
  assert.equal((await operate("proof.request.recheck", receipt)).state, "uncertain")
  assert.equal((await operate("proof.request.send", intent)).disposition, "recheck")
  const checked = await operate("proof.request.receipt", {
    ...receipt, key: "provider-read", observation: "sent", reference: "synthetic-receipt",
    actualSender: "Synthetic sender", evidence: "Synthetic destination readback for operation.",
  })
  assert.equal(checked.receipts.find(row => row.observation === "sent").actual_sender, "Synthetic sender")
  assert.equal((await operate("proof.request.status", base)).state, "sent")

  const page = await participant(new Request(packet.url), db, origin)
  assert.equal(page.status, 200)
  assert.match(page.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/)
  assert.match(await page.text(), /Open private request/)
  assert.equal((await operate("proof.request.status", base)).state, "sent")
  const firstView = await success(await capability(packet.url, "view"))
  assert.equal(firstView.participant, participantName)
  assert.ok(!JSON.stringify(firstView).includes(packet.to))
  assert.equal((await operate("proof.request.status", base)).state, "opened")

  const replacement = await operate("proof.request.reissue", { ...base, linkId })
  assert.equal((await capability(packet.url, "view")).status, 404)
  const link = replacement.packet.url
  const payload = {
    name: participantName, outcome: "returned", choices: ["site"], recordingAccepted: true,
    text: "We started with manual work. We used the product during onboarding. Wait times fell by 18%.",
    durationMs: 1000,
  }
  assert.equal((await capability(link, "answer", payload, "https://unrelated.example.test")).status, 403)
  assert.equal((await capability(link, "answer", recording(payload, Buffer.from("not a wave")))).status, 400)
  assert.equal((await operate("proof.response.read", base)).response, null)

  const bytes = wav()
  const returned = await Promise.all([
    capability(link, "answer", recording(payload, bytes)).then(success),
    capability(link, "answer", recording(payload, bytes)).then(success),
  ])
  const [answer, repeated] = returned
  assert.equal(answer.receiptId, repeated.receiptId)
  assert.equal(answer.recordingTerms, firstView.recordingTerms)
  assert.equal(answer.choices.length, 1)
  assert.equal(answer.choices[0].language, website.language)
  assert.equal(answer.original.sha256, createHash("sha256").update(bytes).digest("hex"))
  assert.equal((await originals.list({ prefix: "proof/" + requestId + "/" })).objects.length, 1)
  assert.equal((await capability(link, "answer", { ...payload, text: "different" })).status, 409)

  const responseInput = { ...base, receiptId: answer.receiptId }
  const downloaded = await operate("proof.response.original", responseInput)
  assert.equal(downloaded.headers.get("Cache-Control"), "private, no-store")
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes)
  await assert.rejects(operate("proof.response.original", responseInput, "Unrelated operator"), { status: 404 })
  const attached = await operate("proof.source.attach", { ...responseInput, key: "attach-return" })
  const sourceAgain = await operate("proof.source.attach", { ...responseInput, key: "attach-again" })
  assert.equal(sourceAgain.sourceId, attached.sourceId)
  assert.equal(attached.evidence.speaker, participantName)
  const transcript = await operate("proof.source.transcribe", {
    ...base, sourceId: attached.sourceId, expectedVersion: 0,
    segments: [{ startMs: 200, endMs: 700, words: "Synthetic transcript fixture" }],
  })
  const transcriptQuote = await operate("proof.excerpt.edit", {
    ...base, kind: "quote", sourceId: attached.sourceId, transcriptVersion: transcript.version,
    ranges: [{ start: 0, end: "Synthetic transcript fixture".length }],
  })
  assert.equal(transcript.attribution, "operator_transcript")
  assert.deepEqual(transcriptQuote.material.transcript, { version: 1, segments: [{ startMs: 200, endMs: 700 }] })

  const clip = await operate("proof.excerpt.edit", { ...base, kind: "clip", sourceId: attached.sourceId, startMs: 200, endMs: 700 })
  assert.equal(clip.material.mediaSha256, answer.original.sha256)
  const review = await operate("rights.request", { ...base, key: "clip-review", revisionId: clip.id, version: 1, choices: [website] })
  const reviewPage = await success(await capability(review.packet.url, "view"))
  assert.equal(reviewPage.review.material.startMs, 200)
  assert.equal(reviewPage.review.material.endMs, 700)
  assert.deepEqual(Buffer.from(await (await capability(review.packet.url, "original")).arrayBuffer()), bytes)
  const use = { ...base, use: scope, revision: { id: clip.id, version: 1 } }
  assert.equal((await operate("rights.check", use)).eligible, true)
  assert.equal((await operate("rights.check", { ...use, use: { ...scope, channel: "paid" } })).eligible, false)

  const withdraw = { name: participantName, key: "withdraw-site", type: "withdraw", choice: "site" }
  const withdrawal = await success(await capability(link, "withdraw", withdraw))
  const withdrawalRetry = await success(await capability(link, "withdraw", withdraw))
  assert.equal(withdrawalRetry.id, withdrawal.id)
  assert.equal((await success(await capability(link, "view"))).withdrawals[0].id, withdrawal.id)
  assert.equal((await success(await capability(review.packet.url, "view"))).withdrawals.length, 0)
  assert.equal((await operate("rights.check", use)).eligible, false)

  const unrelated = await operate("proof.request.prepare", specification("other"))
  const mixed = new URL(unrelated.packet.url)
  mixed.hash = new URL(link).hash
  assert.equal((await capability(mixed.href, "view")).status, 404)
  await operate("proof.request.expire", { requestId: unrelated.requestId, linkId: unrelated.linkId })
  assert.equal((await capability(unrelated.packet.url, "view")).status, 404)
})

test("quotes retain omissions, stories keep grounded claims, and confirmation belongs to the exact revision", async () => {
  const { requestId, packet } = await operate("proof.request.prepare", specification("story"))
  const base = { requestId }
  const original = "We entered orders manually. We used the product every day. Wait times fell by 18%."
  const response = await success(await capability(packet.url, "answer", {
    name: participantName, outcome: "returned", recordingAccepted: true, text: original, choices: [],
  }))
  const source = await operate("proof.source.attach", { ...base, key: "story-source", receiptId: response.receiptId })
  const quoteInput = { ...base, kind: "quote", sourceId: source.sourceId }
  const quote = await operate("proof.excerpt.edit", {
    ...quoteInput, ranges: [{ start: 0, end: 27 }, { start: 59, end: original.length }],
  })
  assert.ok(quote.material.omitted.some(range => range.text.includes("used the product")))
  assert.match(quote.material.quotation, /\[…\]/)
  const updated = await operate("proof.excerpt.edit", {
    ...quoteInput, id: quote.id, expectedVersion: 1, ranges: [{ start: 0, end: original.length }],
  })
  assert.equal(updated.version, 2)
  assert.equal((await operate("proof.revision.read", { ...base, id: quote.id, version: 1 })).material.quotation, quote.material.quotation)
  await assert.rejects(operate("proof.excerpt.edit", {
    ...quoteInput, id: quote.id, expectedVersion: 1, ranges: [{ start: 0, end: 4 }],
  }), { status: 409 })

  const metric = {
    value: 18, unit: "%",
    measuredFrom: "2025-01-01T00:00:00.000Z", measuredThrough: "2025-03-31T23:59:59.999Z",
    population: "All synthetic onboarding cases", definition: "Reduction in median wait from intake to first reply",
  }
  const support = { id: updated.id, version: updated.version, stance: "supports" }
  const claims = [
    { section: "problem", statement: "The team entered orders manually.", evidence: [support] },
    { section: "use", statement: "The team used the product every day.", evidence: [support] },
    { section: "outcome", statement: "Wait times fell by 18%.", measurement: metric, evidence: [{ ...support, measurement: metric }] },
    { section: "outcome", statement: "Revenue grew by 73%.", evidence: [] },
    { section: "outcome", statement: "Wait times fell by 14%.", measurement: { ...metric, value: 14 }, evidence: [
      { ...support, measurement: metric },
    ] },
  ]
  const draft = { ...base, title: "A synthetic customer story", customer: "Sample Company", claims }
  const story = await operate("proof.story.edit", draft)
  assert.equal(story.material.factual.length, 3)
  assert.match(story.material.claims[3].issues.join(" "), /reported figure/)
  assert.match(story.material.claims[4].issues.join(" "), /different values/)
  for (const revision of [story, quote]) assert.equal(revision.material.disclosure, scope.disclosure)
  const reviewChoice = { ...website, scope: { ...scope, edits: ["exact_confirmation"] } }
  const review = await operate("rights.request", {
    ...base, key: "story-review", revisionId: story.id, version: 1, choices: [reviewChoice],
  })
  const reviewData = await success(await capability(review.packet.url, "view"))
  assert.equal(reviewData.review.material.sections.length, 3)
  assert.ok(!JSON.stringify(reviewData).includes("73%"))
  const decision = await success(await capability(review.packet.url, "answer", {
    name: participantName, outcome: "confirmed", choices: ["site"],
  }))
  const recorded = await operate("proof.response.read", { ...base, reviewId: review.reviewId, receiptId: decision.receiptId })
  assert.deepEqual([recorded.revision.id, recorded.revision.version], [story.id, 1])
  assert.equal(recorded.response.actor.method, "scoped_link_self_attestation")

  const logo = { kind: "logo", id: "synthetic-logo" }
  const check = { ...base, use: scope, revision: { id: story.id, version: 1 } }
  assert.equal((await operate("rights.check", check)).eligible, true)
  assert.equal((await operate("rights.check", { ...check, subjects: [logo] })).eligible, false)
  const grant = {
    ...base, subject: logo, expectedVersion: 0, key: "logo-grant", outcome: "granted",
    authority: { holder: "Synthetic brand custodian", capacity: "Logo owner", evidence: "Synthetic license document" },
    language: "The logo may appear on the specified website.", scope,
  }
  await operate("rights.record_evidence", grant)
  assert.equal((await operate("rights.check", { ...check, subjects: [logo] })).eligible, true)
  await operate("rights.record_evidence", {
    ...grant, expectedVersion: 1, key: "logo-paid-decline", outcome: "declined", scope: { ...scope, channel: "paid" },
  })
  assert.equal((await operate("rights.check", { ...check, subjects: [logo] })).eligible, true)
  await operate("rights.record_evidence", { ...grant, expectedVersion: 2, key: "logo-decline", outcome: "declined" })
  assert.equal((await operate("rights.check", { ...check, subjects: [logo] })).eligible, false)
  const instrument = await operate("rights.inspect", { ...base, subject: logo })
  assert.equal(instrument.records.length, 3)
  assert.equal(instrument.records[2].evidence.authority.holder, "Synthetic brand custodian")

  const revised = await operate("proof.story.edit", { ...draft, title: "Revised case study", id: story.id, expectedVersion: 1 })
  assert.equal((await operate("rights.check", { ...check, revision: { id: story.id, version: revised.version } })).eligible, false)
  const newReview = await operate("rights.request", {
    ...base, key: "story-review-2", revisionId: story.id, version: revised.version, choices: [reviewChoice],
  })
  assert.equal((await success(await capability(newReview.packet.url, "view"))).response, null)
  const changes = await success(await capability(newReview.packet.url, "answer", {
    name: participantName, outcome: "changes_requested", comment: "Please restore the earlier title.",
  }))
  assert.equal(changes.outcome, "changes_requested")
  assert.equal((await success(await capability(review.packet.url, "view"))).response.receiptId, decision.receiptId)

  const unverified = await operate("proof.source.attach", {
    ...base, key: "support-review", kind: "third_party", text: "A synthetic review with uncertain authorship.",
  })
  assert.ok(unverified.gaps.some(message => /identity/.test(message)))
  await assert.rejects(operate("proof.source.attach", {
    ...base, key: "generated", kind: "generated", text: "An invented endorsement.",
  }), { status: 400 })
})

test("confirmation-only review activates terms that required approval of the exact edit", async () => {
  const spec = specification("approval-only")
  spec.choices = [{ ...website, scope: { ...scope, edits: ["exact_confirmation"] } }]
  const { requestId, packet } = await operate("proof.request.prepare", spec)
  const base = { requestId }
  const original = "An example statement."
  const answer = await success(await capability(packet.url, "answer", {
    name: participantName, outcome: "returned", choices: ["site"], recordingAccepted: true, text: original,
  }))
  const source = await operate("proof.source.attach", { ...base, key: "source", receiptId: answer.receiptId })
  const quote = await operate("proof.excerpt.edit", {
    ...base, kind: "quote", sourceId: source.sourceId, ranges: [{ start: 0, end: original.length }],
  })
  const use = { ...base, use: scope, revision: { id: quote.id, version: 1 } }
  assert.equal((await operate("rights.check", use)).eligible, false)
  const review = await operate("rights.request", { ...base, key: "confirmation", revisionId: quote.id, version: 1, choices: [] })
  const approval = await success(await capability(review.packet.url, "answer", {
    name: participantName, outcome: "confirmed", choices: [],
  }))
  const checked = await operate("rights.check", use)
  assert.equal(checked.eligible, true)
  assert.ok(checked.subjects[0].grantId.endsWith(approval.receiptId))
  assert.equal((await operate("rights.check", { ...use, use: { ...scope, edit: "technical" } })).eligible, false)
})

test("decline records no terms, and expiry is checked on the current link", async () => {
  const ready = await operate("proof.request.prepare", specification("decline"))
  const answer = await success(await capability(ready.packet.url, "answer", { name: participantName, outcome: "declined" }))
  assert.equal(answer.outcome, "declined")
  assert.equal(answer.recordingTerms, null)
  assert.deepEqual(answer.choices, [])
  assert.equal((await operate("proof.request.status", { requestId: ready.requestId })).state, "declined")
  await db.prepare("UPDATE proof_links SET issued_at = ?, expires_at = ? WHERE id = ?").bind(1, 2, ready.linkId).run()
  assert.equal((await capability(ready.packet.url, "view")).status, 404)
})
