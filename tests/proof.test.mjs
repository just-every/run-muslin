import { dispatchable } from "../src/studio/proof/requests.ts"
import { confirmRecord } from "../src/studio/proof/rights.ts"
import { carriedChoice, carriedIntake } from "../src/studio/proof/terms.ts"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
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
  // A cancelled request keeps its record among the studio's own.
  const studio = await readFile(new URL("../migrations/core/0021_studio.sql", import.meta.url), "utf8")
  await db.prepare(/CREATE TABLE studio_records \([^;]+;/.exec(studio)[0]).run()
  // A yes that was written down counts once a person has read it.
  const recorded = await readFile(new URL("../migrations/core/0039_recorded_yes.sql", import.meta.url), "utf8")
  await db.prepare(/CREATE TABLE proof_grant_confirmations \([^;]+;/.exec(recorded)[0]).run()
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
  }), db, origin, async () => "Thread & Needle")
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

function recording(payload, bytes, type = "audio/wav") {
  const form = new FormData()
  form.append("payload", JSON.stringify(payload))
  form.append("original", new File([bytes], "synthetic." + type.split("/")[1], { type }))
  return form
}

const sha = bytes => createHash("sha256").update(bytes).digest("hex")
const boundedProcess = { timeout: 45_000, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "pipe"] }

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), "muslin-excerpt-test-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function prepareExcerpt(dir, filename, source, clip) {
  const input = join(dir, filename)
  const revision = join(dir, "revision-" + clip.version + ".json")
  const output = join(dir, "media-" + clip.version + ".json")
  await writeFile(input, source)
  await writeFile(revision, JSON.stringify(clip))
  execFileSync(process.execPath, ["--experimental-strip-types", "scripts/render/clip.ts", input, revision, output], boundedProcess)
  return JSON.parse(await readFile(output, "utf8")).clipMedia
}

test("dispatch checks the exact reserved packet after revocation and expiry", async () => {
  for (const reason of ["revoked", "expired"]) {
    const { requestId, linkId, packetSha256 } = await operate("proof.request.prepare", specification(reason))
    const action = { requestId, linkId, key: reason, intent: "initial", transport: "synthetic-transport" }
    const { attemptId } = await operate("proof.request.send", action)
    assert.ok(await dispatchable(db, actor, attemptId, packetSha256))
    if (reason === "revoked") await operate("proof.request.expire", { requestId, linkId })
    else await db.prepare("UPDATE proof_links SET issued_at=1,expires_at=2 WHERE id=?").bind(linkId).run()
    assert.equal(await dispatchable(db, actor, attemptId, packetSha256), false)
    assert.equal((await operate("proof.request.send", action)).disposition, "recheck")
  }
})

test("a request can be cancelled until it is answered, and says whether its mail left", async () => {
  const state = async requestId => (await operate("proof.request.status", { requestId })).state
  const cancel = requestId => operate("proof.request.cancel", { requestId })
  const send = ({ requestId, linkId }, key) => operate("proof.request.send", { requestId, linkId, key, intent: "initial", transport: "synthetic-transport" })
  const receipt = (requestId, attemptId, observation) => operate("proof.request.receipt", { requestId, attemptId, key: observation, observation, reference: "log", evidence: "Provider log", ...observation === "sent" && { actualSender: "stories@example.test" } })

  const wrong = await operate("proof.request.prepare", specification("cancel-wrong"))
  await assert.rejects(operate("proof.request.cancel", { requestId: wrong.requestId }, "Unrelated operator"), { status: 404 })
  // One that failed for sure never arrived either.
  await receipt(wrong.requestId, (await send(wrong, "failed")).attemptId, "not_sent")
  const first = await cancel(wrong.requestId)
  assert.deepEqual([first.requestId, first.outcome, first.state, first.mail, first.opened], [wrong.requestId, "cancelled", "cancelled", "not_sent", false])
  assert.match(first.means, /^No mail left\./)
  // Again says the same, with the time of the first.
  const { outcome, ...same } = await cancel(wrong.requestId), { outcome: _outcome, ...before } = first
  assert.deepEqual([outcome, same, await state(wrong.requestId)], ["already_cancelled", before, "cancelled"])
  for (const again of [() => send(wrong, "after"), () => operate("proof.request.reissue", wrong), () => operate("proof.request.packet", wrong)])
    await assert.rejects(again(), { status: 409, message: /was cancelled/ })
  const { requestId, state: found, packet } = await operate("proof.request.prepare", specification("cancel-wrong"))
  assert.deepEqual([requestId, found, packet], [wrong.requestId, "cancelled", undefined])

  // It may have arrived until somebody knows better, and what is learned later is told from then on.
  const unsure = await operate("proof.request.prepare", specification("cancel-unsure")), { attemptId, packetSha256 } = await send(unsure, "first")
  assert.equal((await cancel(unsure.requestId)).mail, "unknown")
  assert.equal(await dispatchable(db, actor, attemptId, packetSha256), false)
  await receipt(unsure.requestId, attemptId, "sent")
  const { cancellation } = await operate("proof.request.status", { requestId: unsure.requestId })
  assert.equal(cancellation.mail, "sent")
  assert.match(cancellation.means, /nobody can take it back/)

  const opened = await operate("proof.request.prepare", specification("cancel-opened"))
  await db.prepare("UPDATE proof_links SET opened_at=1 WHERE id=?").bind(opened.linkId).run()
  assert.equal((await cancel(opened.requestId)).opened, true)
  assert.equal(await state(opened.requestId), "cancelled")

  // One that an earlier version cancelled has no record of it. It still reads cancelled, and cancelling it again makes that final.
  const old = await operate("proof.request.prepare", specification("cancel-old"))
  await operate("proof.request.expire", old)
  assert.equal(await state(old.requestId), "cancelled")
  assert.equal((await cancel(old.requestId)).outcome, "cancelled")
  await assert.rejects(operate("proof.request.reissue", old), { status: 409, message: /was cancelled/ })
})

test("a lasting yes taken back first stops the reservation and the dispatch", async () => {
  await db.prepare("CREATE TABLE test_yes (id TEXT PRIMARY KEY)").run()
  const standing = { sql: "EXISTS(SELECT 1 FROM test_yes WHERE id=?)", values: ["yes"], standing: "yes" }
  const { requestId, linkId, packetSha256 } = await operate("proof.request.prepare", specification("lasting"))
  const send = () => proof(db, actor, "proof.request.send", { requestId, linkId, key: "lasting", intent: "initial", transport: "synthetic-transport" }, origin, actor, standing)
  await assert.rejects(send(), { status: 409, message: /taken back/ })
  assert.equal((await operate("proof.request.status", { requestId })).state, "prepared")
  await db.prepare("INSERT INTO test_yes VALUES('yes')").run()
  const { attemptId } = await send()
  assert.ok(await dispatchable(db, actor, attemptId, packetSha256, standing))
  await db.prepare("DELETE FROM test_yes").run()
  assert.equal(await dispatchable(db, actor, attemptId, packetSha256, standing), false)
})

test("scoped packet, dropped transport acknowledgement, private recording, terms and withdrawal", async t => {
  const prepared = await proof(db, actor, "proof.request.prepare", specification("intake"), origin, "Sample Company")
  const { requestId, linkId, packet, packetSha256 } = prepared
  const base = { requestId }
  const retry = await operate("proof.request.prepare", specification("intake"))
  assert.equal(retry.requestId, requestId)
  assert.ok(retry.packet.url === packet.url)
  assert.equal(packet.to, "participant@example.test")
  assert.match(packet.body, /Face the light/)
  assert.match(packet.body, /Sample Company has invited you/)
  assert.match(packet.body, /\n\nKind regards,\nSample Company\n\n/)
  // The letter names a day on which the link surely still works, and says that they can choose their name.
  const day = new Date(Date.parse(prepared.expiresAt) - 86_400_000).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })
  assert.ok(packet.body.includes(`It takes an answer until ${day}:\n${packet.url}`))
  assert.match(packet.body, /you can say on the page how to name you/)
  // A person reads the question and where to answer before any terms.
  const order = ["What", packet.url, "What happens with your answer", "(shown by: Synthetic Studio"].map(part => packet.body.indexOf(part))
  assert.deepEqual(order, order.toSorted((a, b) => a - b))
  assert.equal(packet.requester, "Sample Company")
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

  const page = await participant(new Request(packet.url), db, origin, async () => "Thread & Needle")
  assert.equal(page.status, 200)
  assert.match(page.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/)
  const html = await page.text()
  assert.match(html, /Open private request/)
  // A customer knows the company, not this product.
  assert.ok(html.includes("<header>Thread &#38; Needle</header>") && !html.includes("Muslin"))
  assert.ok(html.includes("Thread &#38; Needle sent you this private link."))
  // Until the company has a name the page does not claim that the product wrote.
  const unnamed = await (await participant(new Request(packet.url), db, origin, async () => undefined)).text()
  assert.ok(unnamed.includes("A question for you") && unnamed.includes("see who asks") && !/Muslin|undefined/.test(unnamed.split("<script")[0]))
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
  // Each refusal names what is still missing, in the words that stand on the page.
  const refusal = async change => {
    const reply = await capability(link, "answer", { ...payload, ...change })
    assert.equal(reply.status, 400)
    return (await reply.json()).message
  }
  for (const name of ["Synthetic", ""]) assert.match(await refusal({ name }), /full name.*Synthetic participant/)
  assert.match(await refusal({ recordingAccepted: false }), /Tick “I agree to this”/)
  assert.match(await refusal({ text: " " }), /Write your answer or add a recording/)
  // All of it at once, so nobody is sent back a second time.
  assert.match(await refusal({ name: "Synthetic", text: "", recordingAccepted: false }),
    /full name.*Synthetic participant\. Write your answer or add a recording\. Tick “I agree to this”/)
  assert.equal((await capability(link, "answer", recording(payload, Buffer.from("not a wave")))).status, 400)
  // Their own private link never goes into words that can become public.
  for (const own of [link, link.replace("#", "#\n")]) {
    const shared = await capability(link, "answer", { ...payload, text: "This is my page: " + own + " Thanks." })
    assert.deepEqual([shared.status, /Take the link out/.test((await shared.json()).message)], [400, true])
  }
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
  const reviewInput = { ...base, key: "clip-review", revisionId: clip.id, version: 1, choices: [website] }
  await assert.rejects(operate("rights.request", reviewInput), { status: 400 })
  const clipMedia = await prepareExcerpt(await scratch(t), "source.wav", bytes, clip)
  await assert.rejects(operate("rights.request", {
    ...reviewInput, clipMedia: { ...clipMedia, startMs: 201 },
  }), { status: 400 })
  await assert.rejects(operate("rights.request", {
    ...reviewInput, clipMedia: { ...clipMedia, sha256: sha(bytes), bytesBase64: bytes.toString("base64") },
  }), { status: 400 })
  await assert.rejects(operate("rights.request", {
    ...reviewInput, clipMedia: { ...clipMedia, sha256: "0".repeat(64) },
  }), { status: 400 })
  const review = await operate("rights.request", { ...reviewInput, clipMedia })
  assert.equal((await operate("rights.request", reviewInput)).linkId, review.linkId)
  const reviewPage = await success(await capability(review.packet.url, "view"))
  const proposed = reviewPage.review.material
  assert.deepEqual([proposed.startMs, proposed.endMs, proposed.durationMs, proposed.sha256], [200, 700, 500, clipMedia.sha256])
  assert.equal((await capability(review.packet.url, "original")).status, 404)
  assert.equal((await capability(link, "excerpt")).status, 404)
  assert.deepEqual(Buffer.from(await (await capability(link, "original")).arrayBuffer()), bytes)
  const excerpt = await capability(review.packet.url, "excerpt")
  assert.equal(excerpt.status, 200)
  assert.equal(excerpt.headers.get("Cache-Control"), "private, no-store")
  assert.equal(excerpt.headers.get("X-Proof-SHA256"), clipMedia.sha256)
  assert.deepEqual(Buffer.from(await excerpt.arrayBuffer()), Buffer.from(clipMedia.bytesBase64, "base64"))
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

  // Past the time to answer the link has the receipt and the withdrawal, and no longer the recording.
  await db.prepare("UPDATE proof_links SET issued_at = 1, expires_at = 2 WHERE id IN (?, ?)").bind(replacement.linkId, review.linkId).run()
  const late = await success(await capability(link, "view"))
  assert.deepEqual([late.response.receiptId, late.withdrawals.length, late.mediaAvailable], [answer.receiptId, 1, false])
  assert.equal((await capability(link, "original")).status, 404)
  assert.equal((await capability(review.packet.url, "excerpt")).status, 404)
  // One link cannot fill the record with changes, and a full withdrawal always goes through.
  const changes = []
  for (let n = 0; n < 11; n++) {
    changes.push((await capability(link, "withdraw", { ...withdraw, key: "change-" + n, type: "narrow", note: "Sound only." })).status)
  }
  assert.deepEqual(changes, [...Array(10).fill(200), 409])
  await success(await capability(link, "withdraw", { ...withdraw, key: "withdraw-intake", choice: "private_intake" }))

  const unrelated = await operate("proof.request.prepare", specification("other"))
  const mixed = new URL(unrelated.packet.url)
  mixed.hash = new URL(link).hash
  assert.equal((await capability(mixed.href, "view")).status, 404)
  await operate("proof.request.expire", { requestId: unrelated.requestId, linkId: unrelated.linkId })
  assert.equal((await capability(unrelated.packet.url, "view")).status, 404)
})

test("video review binds separately encoded picture and sound to one revision and fails closed", async t => {
  const dir = await scratch(t)
  const sourcePath = join(dir, "fixture.mp4")
  execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=red:s=96x64:d=1:r=24",
    "-f", "lavfi", "-i", "color=lime:s=96x64:d=1:r=24",
    "-f", "lavfi", "-i", "color=blue:s=96x64:d=1:r=24",
    "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*if(lt(t\\,1)\\,220\\,if(lt(t\\,2)\\,880\\,330))*t):s=48000:d=3",
    "-filter_complex_threads", "1", "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
    "-map", "[v]", "-map", "3:a", "-c:v", "libx264", "-threads", "1", "-c:a", "aac", sourcePath,
  ], boundedProcess)
  const source = await readFile(sourcePath)
  const { requestId, packet } = await operate("proof.request.prepare", specification("video"))
  const answer = await success(await capability(packet.url, "answer", recording({
    name: participantName, outcome: "returned", choices: [], recordingAccepted: true,
  }, source, "video/mp4")))
  const attached = await operate("proof.source.attach", { requestId, key: "video-source", receiptId: answer.receiptId })
  const edit = { requestId, kind: "clip", sourceId: attached.sourceId }
  const first = await operate("proof.excerpt.edit", { ...edit, startMs: 1_123, endMs: 1_866 })
  const clipMedia = await prepareExcerpt(dir, "source.mp4", source, first)
  const input = { requestId, key: "video-review", revisionId: first.id, version: first.version, choices: [] }
  const review = await operate("rights.request", { ...input, clipMedia })
  const reply = await capability(review.packet.url, "excerpt")
  assert.equal(reply.status, 200)
  assert.equal(reply.headers.get("Content-Type"), "video/mp4")
  const excerpt = Buffer.from(await reply.arrayBuffer())
  assert.equal(sha(excerpt), clipMedia.sha256)
  const path = join(dir, "review.mp4")
  await writeFile(path, excerpt)
  const pixels = execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-i", path, "-vf", "scale=1:1", "-c:v", "rawvideo", "-threads", "1",
    "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
  ], boundedProcess)
  assert.ok(pixels.length > 3)
  for (let index = 0; index < pixels.length; index += 3) {
    assert.ok(pixels[index] < 30 && pixels[index + 1] > 225 && pixels[index + 2] < 30)
  }
  const audio = execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-i", path, "-map", "0:a", "-c:a", "pcm_s16le", "-f", "s16le", "-",
  ], boundedProcess)
  let crossings = 0
  for (let offset = 9_600; offset < 57_600; offset += 2) {
    if (audio.readInt16LE(offset - 2) < 0 && audio.readInt16LE(offset) >= 0) crossings += 1
  }
  assert.ok(Math.abs(crossings * 2 - 880) < 8)

  const revised = await operate("proof.excerpt.edit", { ...edit, id: first.id, expectedVersion: 1, startMs: 200, endMs: 943 })
  const next = { ...input, key: "video-review-2", version: revised.version }
  await assert.rejects(operate("rights.request", next), { status: 400 })
  await assert.rejects(operate("rights.request", { ...next, clipMedia }), { status: 400 })
  const newMedia = await prepareExcerpt(dir, "source.mp4", source, revised)
  await assert.rejects(operate("rights.request", { ...input, key: "swap-media", clipMedia: {
    ...clipMedia, bytesBase64: newMedia.bytesBase64, sha256: newMedia.sha256,
  } }), { status: 409 })
  const reissued = await operate("proof.request.reissue", { requestId, linkId: review.linkId })
  assert.equal((await capability(review.packet.url, "excerpt")).status, 404)
  assert.equal((await capability(reissued.packet.url, "original")).status, 404)
  assert.equal((await capability(reissued.packet.url, "excerpt")).status, 200)
  const decision = { name: participantName, outcome: "confirmed", choices: [] }
  const confirmation = await success(await capability(reissued.packet.url, "answer", decision))
  const readback = await operate("proof.response.read", { requestId, reviewId: review.reviewId, receiptId: confirmation.receiptId })
  assert.deepEqual([readback.revision.id, readback.revision.version], [first.id, first.version])

  const replacement = await operate("rights.request", { ...next, clipMedia: newMedia })
  const replacementFile = await capability(replacement.packet.url, "excerpt")
  assert.equal(sha(Buffer.from(await replacementFile.arrayBuffer())), newMedia.sha256)
  assert.equal((await success(await capability(replacement.packet.url, "view"))).response, null)

  // Simulate missing private data in one already-issued review.
  await db.prepare("DELETE FROM proof_original_objects WHERE request_id = ? AND object_key LIKE ?")
    .bind(requestId, "%/excerpt/" + revised.id + "/" + revised.version + "/%").run()
  assert.equal((await capability(replacement.packet.url, "view")).status, 404)
  assert.equal((await capability(replacement.packet.url, "excerpt")).status, 404)
  assert.equal((await capability(replacement.packet.url, "answer", decision)).status, 404)
  await assert.rejects(operate("proof.request.reissue", { requestId, linkId: replacement.linkId }), { status: 404 })
  assert.equal((await capability(reissued.packet.url, "excerpt")).status, 200)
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
  // A review names all that is missing at once, as the first answer does.
  for (const [outcome, missing] of [["confirmed", /full name.*Select the proposed terms/], ["changes_requested", /full name.*Describe the change/]]) {
    const refused = await capability(review.packet.url, "answer", { name: "", outcome, choices: [], comment: "" })
    assert.equal(refused.status, 400)
    assert.match((await refused.json()).message, missing)
  }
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
  const { id: recordId } = await operate("rights.record_evidence", grant)
  const unread = await operate("rights.check", { ...check, subjects: [logo] })
  assert.equal(unread.eligible, false)
  assert.deepEqual(unread.subjects.at(-1).issues, ["A recorded yes waits for a person to read it."])
  await confirmRecord(db, actor, { requestId: base.requestId, recordId }, actor)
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
  // Past the time to answer, only the link on which a use was given stays open, to withdraw it and to read when it ended.
  await db.prepare("UPDATE proof_links SET expires_at = (SELECT created_at + 1 FROM proof_answers a WHERE a.review_id = proof_links.review_id) WHERE id IN (?, ?)")
    .bind(review.linkId, newReview.linkId).run()
  assert.equal((await capability(newReview.packet.url, "view")).status, 404)
  const endsAt = at => db.prepare("UPDATE proof_answers SET evidence = json_set(evidence, '$.choices[0].scope.endsAt', ?) WHERE id = ?").bind(at, decision.receiptId).run()
  await endsAt(new Date(Date.now() - 1000).toISOString())
  const over = await success(await capability(review.packet.url, "view"))
  assert.deepEqual([over.allowed, over.past.length], [[], 1])
  await endsAt(null)
  await success(await capability(review.packet.url, "withdraw", { name: participantName, key: "end", type: "withdraw", choice: "site" }))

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
  const waiting = await operate("proof.request.prepare", specification("waiting"))
  for (const { linkId, packet } of [ready, waiting]) {
    await db.prepare("UPDATE proof_links SET issued_at = ?, expires_at = ? WHERE id = ?").bind(1, 2, linkId).run()
    assert.equal((await capability(packet.url, "view")).status, 404)
  }
  assert.equal((await capability(waiting.packet.url, "answer", { name: participantName, outcome: "declined" })).status, 404)
})

test("a yes stays proven by the mail it answered, as Muslin 0.1.28 and 0.1.29 worded it", () => {
  const sent = `Private intake terms
Private until you choose a use.

Optional uses
You may use this on the website.
Publisher: Sample Company
Purpose: Launch
Channel: website
Territory: Worldwide
Audience: Public
Edits: verbatim, technical
Attribution: Synthetic participant
Disclosure: None specified
Starts: On permission
Ends: 2027-03-31T22:59:59.000Z`
  const terms = { publisher: "Sample Company", purpose: "Launch", channel: "website", territory: "Worldwide", audience: "Public",
    edits: ["verbatim", "technical"], attribution: "Synthetic participant", disclosure: "", startsAt: null, endsAt: "2027-03-31T22:59:59.000Z" }
  const carried = changes => carriedChoice(sent, { id: "site", language: "You may use this on the website.", scope: { ...terms, ...changes } })
  assert.ok(carriedIntake(sent, "Private until you choose a use.") && carried({}))
  assert.ok(!carriedIntake(sent, "Public at once.") && !carried({ channel: "paid" }) && !carried({ endsAt: null }))
  const later = `Optional uses
You may use this on the website.
(shown by: Sample Company; where: website, Worldwide; to whom: Public; what for: Launch; how: word for word, fitted in size, sound or format, for example as a picture; named as: Synthetic participant; from your yes until 2027-03-31 22:59:59 UTC, or until you take it back)`
  const proven = changes => carriedChoice(later, { id: "site", language: "You may use this on the website.", scope: { ...terms, ...changes } })
  assert.ok(proven({}) && !proven({ edits: ["excerpt", "technical"] }) && !proven({ endsAt: null }))
})

test("a mail names channels and the last day in plain words, and one prepared before stays as it was", async () => {
  const uses = [["website", null], ["paid", "2027-01-13T00:00:00.000Z"], ["organic", "2027-01-13T14:30:05.000Z"], ["trade-press", null]]
  const input = { ...specification("plain"), disclosure: null, choices: uses.map(([channel, endsAt]) => ({ id: channel, language: `You may use this on ${channel}.`,
    scope: { ...scope, channel, edits: ["verbatim", "technical"], startsAt: null, endsAt, disclosure: "", ...channel === "paid" && { handoffs: ["Ad desk/Kim Partner"] } } })) }
  const { requestId, packet } = await operate("proof.request.prepare", input)
  const said = Object.fromEntries(packet.body.split("\n").filter(line => line.startsWith("(")).map((line, i) => [uses[i][0], line]))
  assert.match(said.website, /where: website, US;.+from your yes until you take it back\)/)
  assert.match(said.paid, /where: paid ads, US;.+who else gets the file: Ad desk\/Kim Partner;.+from your yes, last day January 12, 2027 \(UTC\), or until you take it back\)/)
  assert.match(said.organic, /where: posts that are not ads, US;.+from your yes until 2027-01-13 14:30:05 UTC, or until you take it back\)/)
  assert.match(said["trade-press"], /where: trade-press, US;/)
  assert.ok(input.choices.every(choice => carriedChoice(packet.body, choice)))
  // The terms on record keep the ID.
  assert.deepEqual((await operate("proof.request.status", { requestId })).specification.choices, input.choices)

  // Muslin 0.1.31 to 0.1.33 on the same data finds a yes proven only by these very words. What they mean stands below.
  const read = `You may use this on website.\n(shown by: ${scope.publisher}; where: website, US; to whom: ${scope.audience}; what for: ${scope.purpose}; how: word for word, fitted in size, sound or format, for example as a picture; named as: ${scope.attribution}; from your yes until you take it back)`
  assert.ok(packet.body.includes(read), packet.body)
  assert.match(packet.body, /“Fitted” means: shown as a picture of the words, or changed only in size, sound level or file type\./)

  // As Muslin 0.1.29 wrote it. Preparing it again returns that letter, and a yes to it stays proven.
  const before = { ...packet, body: packet.body.replace("where: paid ads,", "where: paid,").replace("who else gets the file:", "copies for:").replace(", last day January 12, 2027 (UTC),", " until 2027-01-13 00:00 UTC,")
    .replace("where: posts that are not ads,", "where: organic,") }
  await db.prepare("UPDATE proof_links SET packet=? WHERE request_id=?").bind(JSON.stringify(before), requestId).run()
  const again = await operate("proof.request.prepare", input)
  assert.deepEqual([again.requestId, again.packet], [requestId, before])
  for (const choice of input.choices) {
    assert.ok(carriedChoice(before.body, choice))
    assert.ok(!carriedChoice(before.body, { ...choice, scope: { ...choice.scope, endsAt: "2027-01-14T00:00:00.000Z" } }))
    assert.ok(!carriedChoice(packet.body, { ...choice, scope: { ...choice.scope, channel: "newsletter" } }))
  }
})
