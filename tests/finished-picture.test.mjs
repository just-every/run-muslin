import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, importArchive } from '@runeditrun/rer/modules/portability/files'
import policy from '../src/studio/portability.json' with { type: 'json' }
import { studio, use } from './ending-studio.mjs'
import { screen } from './studio-screen.mjs'
import { fixture, origin, sha } from './studio-worker.mjs'

async function workingAgent(f, name) {
  const made = await f.request('/agents/api/keys', { headers: { Cookie: f.cookie }, body: { access: 'work', name, days: 30 } })
  assert.equal(made.status, 201)
  const { key } = await made.json()
  return async (action, input, refusal, operation = crypto.randomUUID()) => {
    const read = ['rights.check', 'placement.find', 'job.status'].includes(action)
    const reply = await f.invoke(action, input, key.token, read ? undefined : operation)
    const error = reply.result?._meta?.['com.runeditrun/error'] ?? reply.error?.data
    assert.equal(error?.code, refusal, action + ' ' + error?.code)
    return reply.result?.structuredContent
  }
}

test('the owner reviews finished pictures from working agents and only permitted links serve through recovery', async t => {
  const f = await studio(t, { MAIL_PROVIDER: 'none' })
  const launch = await workingAgent(f, 'Launch'), layout = await workingAgent(f, 'Layout')
  const tab = await screen(t, f, { width: 1600, height: 900 })
  await tab.setContent(`<style>body {font:24px sans-serif; background:#123b39; color:white; margin:5%}
    article {padding:32px; background:white; color:#123b39; border-radius:18px}
    p {padding:16px; background:linear-gradient(95deg,#d3eee1,#faf5e1)}</style>
    Tidewater / Planner<h1>Every crew covered</h1><article>Monday · Dock assignments
    <p>08:00 &nbsp; North pier &nbsp; Crew 3<p>09:30 &nbsp; West pier &nbsp; Crew 1<p>13:00 &nbsp; East pier &nbsp; Crew 2</article>`)
  const pictures = [await tab.screenshot(), await tab.screenshot({ type: 'jpeg' })]
  const logo = await tab.screenshot({ clip: { x: 70, y: 64, width: 280, height: 64 } })
  const brief = await launch('brief.save', { brand: 'Tidewater', product: 'Planner', colour: '#14342b', hook: 'Every crew covered',
    cta: 'See the planner', audience: 'Public', channel: 'website', purpose: 'Launch', claimEvidence: 'Planner board' })
  const version = { ...use, channel: 'website', format: 'finished', briefId: brief.id, alt: 'Crew assignments for Monday' }
  const links = []
  const requests = []
  tab.on('request', request => requests.push(request.url()))
  for (const [i, bytes] of pictures.entries()) {
    const [work, other] = i ? [layout, launch] : [launch, layout]
    const name = i ? 'Planner.jpg' : 'Crew board.png', mime = i ? 'image/jpeg' : 'image/png'
    const file = { name, mime, origin: 'company', source: 'Planner layout ' + i, rightsRef: 'Private memo ' + i, sha256: sha(bytes), bytes: bytes.length }
    if (!i) {
      await work('asset.ingest', { ...file, bytes: 8388609 }, 'studio_refused')
      await work('asset.ingest', { ...file, mime: 'text/vtt', bytes: 1048577 }, 'studio_refused')
    }
    const first = () => work('asset.ingest', file, undefined, 'name-' + i)
    const { upload_url, upload, id } = await first()
    assert.equal(id, undefined)
    assert.ok(upload.includes(upload_url))
    const put = (raw, url = upload_url) => f.request(new URL(url).pathname, { method: 'PUT', raw })
    const wrong = Buffer.from(bytes); wrong[40] ^= 1
    for (const body of [wrong, bytes.subarray(1)]) assert.equal((await put(body)).status, 422)
    // The shared rejection handler caps unread bodies at 64 KiB.
    const bad = upload_url.slice(0, -2)
    assert.equal((await put(bytes.subarray(0, 32), bad)).status, 404)
    assert.equal((await put(bytes, bad)).status, bytes.length > 65536 ? 413 : 404)
    assert.ok((await work('asset.ingest', file)).upload_url)
    assert.equal((await put(bytes)).status, 200)
    assert.ok((await first()).upload_url)
    assert.ok((await work('asset.ingest', { ...file, source: 'Another source' })).upload_url)
    assert.ok((await other('asset.ingest', file)).upload_url)
    const asset = await work('asset.ingest', file)
    assert.deepEqual([asset.name, asset.byteLength, asset.digest], [name, bytes.length, file.sha256])
    const original = await f.request('/api/studio/source/' + asset.id, { headers: { Cookie: f.cookie } })
    assert.equal(sha(Buffer.from(await original.arrayBuffer())), file.sha256)
    assert.equal((await work('asset.ingest', file)).id, asset.id)
    const candidate = { ...version, assetId: asset.id }
    await work('variant.make', candidate, 'studio_refused')
    const check = (publisher = origin) => work('rights.check', { ...use, channel: 'website', assetId: asset.id, publisher, format: 'finished' })
    const { askOwner, allowed } = await check(i ? 'Tidewater Studio' : 'Tidewater')
    assert.equal(allowed, false)
    const link = new URL(askOwner.link), proposal = new URLSearchParams(link.hash.slice(1))
    assert.equal(link.searchParams.get('source'), asset.id)
    assert.equal(proposal.get('publishers'), origin)
    const terms = 'Allow this unchanged picture on the website for Launch.\nPublic & worldwide. No ads. #42'
    proposal.set('terms', terms)
    proposal.set('holder', 'Tidewater')
    link.hash = proposal
    await work('rights.record_evidence', { assetId: asset.id }, 'insufficient_scope')
    if (!i) {
      await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('editor','editor@example.test','Editor','admin','active',2)").run()
      const reply = await f.request('/api/studio/rights.record_evidence', {
        headers: { Cookie: await f.sessionFor('editor') }, body: { assetId: asset.id, proposal: true },
      })
      assert.equal(reply.status, 403)
    }
    await tab.goto(link.href)
    const dialog = tab.getByRole('dialog'), review = dialog.locator('.review'), submit = dialog.locator('[type=submit]')
    await review.waitFor()
    assert.equal(new URL(tab.url()).hash, '')
    assert.ok((await dialog.locator('.subject').textContent()).includes(name))
    for (const text of [origin, terms, file.rightsRef]) assert.ok((await review.textContent()).includes(text))
    assert.ok(await submit.isDisabled())
    assert.equal((await check()).allowed, false)
    assert.equal((await f.native('grant.find', { assetId: asset.id })).items.length, 0)
    assert.ok(requests.every(url => !/Private.memo|unchanged|terms=|evidence=/i.test(decodeURIComponent(url))))
    // The owner corrects what the agent proposed and checks the final wording before confirming.
    await review.locator('div').filter({ hasText: 'unchanged' }).getByRole('button').click()
    const corrected = terms + ' No syndication.'
    await dialog.locator('[name=terms]').fill(corrected)
    for (let step = 0; step < 3; step++) await dialog.locator('.navigation .primary[type=button]').click()
    assert.ok((await review.textContent()).includes(corrected))
    await review.getByRole('checkbox').check()
    await submit.click()
    await dialog.waitFor({ state: 'hidden' })
    const { items: [grant] } = await f.native('grant.find', { assetId: asset.id })
    assert.deepEqual([grant.terms, grant.evidence, grant.publishers, grant.edits], [corrected, file.rightsRef, [origin], ['none']])
    const checked = await check()
    assert.deepEqual([checked.allowed, checked.managedIssue], [true, null])
    await work('variant.make', { ...candidate, channel: 'paid' }, 'studio_refused')
    // A second use needs a visible obligation, so an unchanged file cannot stand in for a card.
    const channel = 'organic', obligation = i ? { disclosure: 'Sponsored' } : { attribution: 'Tidewater Studio' }
    await f.native('rights.record_evidence', { ...grant, channels: [channel], terms: 'Organic with a notice', ...obligation })
    await work('variant.make', { ...candidate, channel }, 'studio_refused')
    const cut = await work('variant.make', candidate)
    assert.deepEqual([cut.digest, cut.width, cut.height, cut.use.edits], [file.sha256, 1600, 900, []])
    const { look } = await work('job.status', { jobId: cut.id, look: true })
    assert.deepEqual([look.mimeType, look.exact], [mime, true])
    const placed = await work('placement.publish', { cutId: cut.id, destination: 'Hero', controller: 'Desk' })
    const shown = await f.request(placed.url)
    assert.equal(shown.headers.get('content-type'), mime)
    assert.equal(sha(Buffer.from(await shown.arrayBuffer())), file.sha256)
    const { items: [place] } = await work('placement.find', { assetId: asset.id, serves: true })
    assert.equal(place.originDelivery.revisions[0].days[0].get200, 1)
    links.push({ url: placed.url, digest: file.sha256, grantId: grant.id, mime, cutId: cut.id })
    t.diagnostic(name + ' ' + bytes.length + ' bytes ' + file.sha256)
  }
  await tab.close()
  const archive = await f.native('archive.export', {})
  for (const { cutId, mime } of links) assert.equal(archive.snapshot.edits.find(edit => edit.id === cutId).files[0].mimeType, mime)

  const unknown = await launch('asset.ingest', { name: 'logo.png', mime: 'image/png', origin: 'unverified', source: 'Inbox',
    rightsRef: 'sender@example.test', bytesBase64: logo.toString('base64') })
  const quote = await f.customer('river', { organic: null })
  assert.ok((await quote.make('organic')).id)
  await quote.make('paid', 'studio_refused')
  for (const assetId of [quote.assetId, unknown.id]) {
    const attempt = { ...version, channel: 'paid', assetId }
    const answer = await launch('rights.check', { ...use, channel: 'paid', assetId, format: 'finished' })
    assert.deepEqual([answer.allowed, answer.askOwner], [false, undefined])
    await launch('variant.make', attempt, 'studio_refused')
    await launch('project.edit', { cutId: links[0].cutId, assetId }, 'studio_refused')
  }

  // Recover the whole installation, including both active and ended permissions.
  const root = await mkdtemp(join(tmpdir(), 'pictures-'))
  t.after(() => rm(root, { recursive: true }))
  async function restore(from, name) {
    const path = join(root, name)
    await exportArchive(await createPortability({ db: from.storage(), policy }), path, [])
    return fixture(t, [], undefined, { restore: async db => importArchive(await createPortability({ db, policy }), path, []) })
  }
  const back = await restore(f, 'active')
  for (const { url, digest, grantId, cutId } of links) {
    const counts = async () => (await back.native('placement.find', { serves: true })).find(p => p.cutId === cutId)
      .originDelivery.revisions[0].days?.reduce((sum, day) => sum + day.get200, 0) ?? 0
    const before = await counts()
    assert.equal(sha(Buffer.from(await (await back.request(url)).arrayBuffer())), digest)
    assert.equal(await counts(), before + 1)
    t.diagnostic('GET 200 counts after restore ' + before + ' -> ' + (before + 1))
    await back.native('rights.record_withdrawal', { grantId, channel: 'website', reason: 'Launch ended' })
    assert.equal((await back.request(url)).status, 410)
  }
  const closed = await restore(back, 'closed')
  for (const { url } of links) assert.equal((await closed.request(url)).status, 410)
})
