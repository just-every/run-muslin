import assert from "node:assert/strict"
import { test } from "node:test"
import { evaluate } from "../src/studio/rights/index.ts"

const recordedAt = "2026-01-01T00:00:00Z"
const readyAt = "2026-01-04T00:00:00Z"
const clip = "clip@1"
const logo = "logo@2"
const web = {
  assetIds: [clip],
  publisher: "studio",
  channel: "website",
  purpose: "product-demo",
  audience: "prospects",
  territory: "US",
  edits: ["recrop"],
  revision: "demo@2",
}

function grant(changes = {}) {
  return {
    id: "speaker-release@1",
    assetId: clip,
    holder: "Speaker A",
    evidence: "signed-release-a",
    terms: "Allow a recropped excerpt in product demos on the studio website",
    actor: "Recorder A",
    recordedAt,
    channels: ["website"],
    publishers: ["studio"],
    purposes: ["product-demo"],
    audiences: ["prospects"],
    territories: ["US"],
    edits: ["recrop"],
    ...changes,
  }
}

test("a composite demo needs current evidence for each exact ingredient", () => {
  const use = { ...web, assetIds: [clip, logo] }
  const speaker = grant({ disclosure: "Speaker received an honorarium", endsAt: "2026-02-01" })
  const logoLicense = grant({
    id: "logo-license@1",
    assetId: logo,
    holder: "Logo owner",
    evidence: "signed-logo-license",
    terms: "Allow the logo with credit in the studio's website product demo",
    attribution: "Logo courtesy of its owner",
    startsAt: "2026-01-03T19:00:00-05:00",
    endsAt: "2026-01-18",
  })
  assert.match(evaluate([speaker, logoLicense], use, recordedAt).reasons.join("\n"), /logo@2.*starts/)
  const approved = evaluate([speaker, logoLicense], use, readyAt)
  assert.equal(approved.allowed, true)
  assert.deepEqual(new Set(approved.grantIds), new Set([speaker.id, logoLicense.id]))
  assert.deepEqual(new Set(approved.disclosures), new Set([speaker.disclosure, logoLicense.attribution]))

  const revised = evaluate([speaker, logoLicense], { ...use, assetIds: ["clip@2", logo] }, readyAt)
  assert.equal(revised.allowed, false)
  assert.match(revised.reasons.join("\n"), /clip@2.*no recorded grant/)

  const incomplete = evaluate([speaker, { ...logoLicense, holder: "", evidence: "", terms: "" }], use, readyAt)
  assert.equal(incomplete.allowed, false)
  for (const field of [/holder/, /evidence/, /terms/]) {
    assert.ok(incomplete.reasons.some(reason => reason.includes(logoLicense.id) && field.test(reason)))
  }

  const scheduled = evaluate([speaker, logoLicense], use, "2026-01-18T00:00:00Z")
  assert.equal(scheduled.allowed, false)
  assert.match(scheduled.reasons.join("\n"), /logo-license@1.*expired/)
  assert.deepEqual(scheduled.disclosures, [])
})

test("a single grant must cover the whole use and all requested edits", () => {
  const paid = { ...web, channel: "paid", edits: ["recrop", "rewrite"] }
  const website = grant()
  const partner = grant({
    id: "partner-release@1",
    channels: ["paid"],
    publishers: ["partner"],
    purposes: ["partner-campaign"],
    territories: ["CA"],
    audiences: ["members"],
    edits: ["recrop", "rewrite"],
  })
  const denied = evaluate([website, partner], paid, readyAt)
  assert.equal(denied.allowed, false)
  assert.ok(denied.reasons.some(reason => reason.includes(website.id) && /channel.*paid/.test(reason)))
  assert.ok(denied.reasons.some(reason => reason.includes(website.id) && /edit.*rewrite/.test(reason)))
  for (const field of ["publisher", "purpose", "territory", "audience"]) {
    assert.ok(denied.reasons.some(reason => reason.includes(partner.id) && reason.includes(field)))
  }

  const studioPaid = grant({ id: "studio-paid@1", channels: ["paid"], edits: ["*"] })
  assert.equal(evaluate([website, partner, studioPaid], paid, readyAt).allowed, true)
  assert.equal(evaluate([{ ...studioPaid, channels: [] }], paid, readyAt).allowed, false)
  assert.equal(evaluate([studioPaid], { ...paid, channel: "*" }, readyAt).allowed, false)
})

test("a channel withdrawal ends scheduled paid delivery while website use keeps its release", () => {
  const agreed = grant({ channels: ["*"], disclosure: "Excerpt used with permission" })
  const paid = { ...web, channel: "paid" }
  const withdrawnAt = "2026-01-12T12:00:00Z"
  const updated = {
    ...agreed,
    withdrawals: [{ at: withdrawnAt, channel: "paid", reason: "Speaker narrowed permission" }],
  }
  assert.equal(evaluate([updated], paid, readyAt).allowed, true)
  const denied = evaluate([agreed, updated], paid, withdrawnAt)
  assert.equal(denied.allowed, false)
  assert.match(denied.reasons.join("\n"), /speaker-release@1.*withdrawn.*paid.*Speaker narrowed/)
  const stillAllowed = evaluate([updated], web, withdrawnAt)
  assert.equal(stillAllowed.allowed, true)
  assert.deepEqual(stillAllowed.disclosures, [agreed.disclosure])
})

test("newly recorded terms can replace a release and restrict the approved revision", () => {
  const changedAt = "2026-01-10T00:00:00Z"
  const earlier = grant({
    withdrawals: [{ at: changedAt, channel: "*", reason: "Replaced by exact-cut release" }],
  })
  const cut = { ...web, revision: "demo@3", edits: [] }
  const exact = grant({
    id: "speaker-release@2",
    evidence: "exact-cut-approval",
    terms: "Allow only the approved cut with no further edits",
    edits: [],
    recordedAt: changedAt,
    revision: cut.revision,
  })
  const unrecorded = evaluate([earlier, exact], cut, readyAt)
  assert.equal(unrecorded.allowed, true)
  assert.deepEqual(unrecorded.grantIds, [earlier.id])

  const approved = evaluate([earlier, exact], cut, changedAt)
  assert.equal(approved.allowed, true)
  assert.deepEqual(approved.grantIds, [exact.id])

  const stale = evaluate([earlier, exact], { ...cut, revision: web.revision }, changedAt)
  assert.equal(stale.allowed, false)
  assert.match(stale.reasons.join("\n"), /speaker-release@1.*withdrawn.*all channels/)
  assert.match(stale.reasons.join("\n"), /speaker-release@2.*revision.*demo@2/)
  assert.equal(evaluate([earlier, exact], { ...cut, edits: ["recrop"] }, changedAt).allowed, false)
})
