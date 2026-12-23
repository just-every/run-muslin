// One invented company's working week, played against the emitted Worker on a local store.
// Run after pnpm run build:  node tests/creative-week.mjs [folder for the pictures, trace and report]
// WEEK_SERVER=<another dist/server> plays the same week on an earlier build.
//
// The agent uses only the agent door. The owner, customers, web desk, visitors, newsletter desk and mail
// provider are played here and named in the trace. Every person, company and number is made up.
//
//   Tallow & Finch Ltd makes Dayboard, a booking board for dog groomers. Waitlist launches Tuesday 12 January 2027.
//   Budget £900. Three customers get £40 account credit each, whatever they answer. The newsletter slot costs £240.
//   Mon 11  product captures, two versions, three requests.  16:40 Marisol says yes to the website and newsletter.
//   Tue 12  launch: both versions and Marisol's quote go live, and the quote goes to the newsletter.
//           13:10 Idris says yes with limits: website, first name, until the end of February.
//   Wed 13  Idris's quote goes live. Petra has not answered, so one follow-up.
//   Thu 14  10:15 Marisol withdraws both. The website link closes. The newsletter is asked to take its copy down.
//   Fri 15  the report to the owner.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fixture, origin } from './studio-worker.mjs'

const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), 'creative-week-')))
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'trace.jsonl'), '')

const RealDate = Date
let ahead = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { args.length ? super(...args) : super(RealDate.now() + ahead) }
  static now() { return RealDate.now() + ahead }
}
const goto = iso => { ahead = RealDate.parse(iso) - RealDate.now() }

const shorten = value => JSON.parse(JSON.stringify(value ?? null, (_, x) =>
  typeof x === 'string' && x.length > 900 ? x.slice(0, 80) + `…(${x.length})` : x))
const note = (who, row) => appendFileSync(join(out, 'trace.jsonl'), JSON.stringify({ at: new Date().toISOString(), who, ...shorten(row) }) + '\n')
const say = line => console.log(new Date().toISOString().slice(0, 16).replace('T', ' ') + '  ' + line)
const keep = (name, bytes) => writeFileSync(join(out, name), bytes)

// The mail provider: accepts a message and gives it an ID. Nothing leaves this process.
const mail = [], cleanup = []
goto('2027-01-11T09:00:00Z')
const f = await fixture({ after: work => cleanup.push(work) }, [], resolve(process.env.WEEK_SERVER ?? 'dist/server'), {
  clock: () => new Response(String(ahead)),
  bindings: { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@tallowandfinch.example', MAIL_API_KEY: 'synthetic' },
  async fetch(request) {
    if (request.url !== 'https://api.resend.com/emails') return new Response(null, { status: 403 })
    const message = await request.json(), id = 'msg-' + (mail.length + 1)
    mail.push(message)
    note('mail provider (played)', { accepted: id, to: message.to, subject: message.subject })
    return Response.json({ id })
  },
})
await f.upgradeSchema()
// The owner's policy lets the agent write to customers. Otherwise the first message of each kind waits for them.
await f.allowCustomerMail()
// The owner (played) signed up under their own name and has not named the company in the studio.
await f.storage().prepare("UPDATE oa_operators SET display_name='Hollis Marchetti' WHERE role='owner'").run()

// The agent. Each morning the owner's grant is renewed (played), because one lasts a day at most.
const scope = 'studio:read studio:edit studio:rights studio:delivery studio:removal studio:proof studio:contact studio:resource:placement'
  + ['cut', 'grant', 'status', 'response', 'source', 'rights'].map(kind => ' studio:evidence:' + kind).join('')
let token, calls = 0
async function morning(iso) {
  goto(iso)
  token = await f.authorize('media-agent', scope)
  note('owner (played)', { grants: scope })
}
async function attempt(action, payload, key) {
  const reply = await f.rpc(token, 'tools/call', { name: 'muslin.' + action, arguments: { payload, ...(key && { idempotency_key: key }) } })
  const error = reply.result?._meta?.['com.runeditrun/error'] ?? reply.error
  const answer = reply.result?.structuredContent
  note('agent', { call: ++calls, action, payload, ...(error ? { refused: error } : { answer }) })
  return { error, answer, image: reply.result?.content?.find(block => block.type === 'image') }
}
async function tool(action, payload, key) {
  const { error, answer } = await attempt(action, payload, key)
  assert.equal(error, undefined, `${action}: ${error?.message}`)
  return answer
}
async function look(name, jobId) {
  const { error, image } = await attempt('job.status', { jobId, look: true })
  assert.equal(error, undefined)
  keep(name + (image.mimeType.endsWith('png') ? '.png' : '.jpg'), Buffer.from(image.data, 'base64'))
}

// A customer answers through the private link in their own mail.
const people = {
  marisol: { name: 'Marisol Okonedo', contact: 'marisol@wagtail.example' },
  idris: { name: 'Idris Fairweather', contact: 'idris@clipjoint.example' },
  petra: { name: 'Petra Lindqvist', contact: 'petra@barkside.example' },
}
async function customer(who, path, body) {
  const { name, contact } = people[who]
  const { text } = mail.find(message => message.to[0] === contact)
  const url = new URL(text.match(/https:\S+\/contribute\/\S+/)[0])
  const response = await f.request(url.pathname + '/' + path, { method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + url.hash.slice(1) }, body: body && { name, ...body } })
  const answer = await response.json()
  note(name + ' (played)', { does: path, body, status: response.status, answer })
  assert.ok(response.ok, name + ' ' + path + ' ' + response.status)
  return answer
}

// Visitors (played). Each load is a real GET of the public link.
async function visit(url, times, status = 200) {
  for (let done = 0; done < times; done += 20) await Promise.all(Array.from({ length: Math.min(20, times - done) }, async () => {
    const response = await f.request(url)
    await response.arrayBuffer()
    assert.equal(response.status, status, url)
  }))
  note('visitors (played)', { url, times, status })
}

// The invented product, running on this machine and photographed in a browser.
async function captures() {
  const page = filled => `<!doctype html><meta charset=utf-8><style>body{margin:0;font:22px system-ui;background:#f3f5f2;color:#1d2b26}
    header{background:#1f4d3f;color:#fff;padding:26px 40px;font-size:30px;font-weight:600}main{display:grid;grid-template-columns:2fr 1fr;gap:28px;padding:32px 40px}
    div{background:#fff;padding:20px 24px;margin:0 0 14px;border-radius:8px}.slot{border-left:10px solid #7fb29c}.open{border-color:#e0912f;background:#fff6e8}
    b{display:block}button{background:#1f4d3f;color:#fff;border:0;border-radius:6px;padding:10px 18px;font-size:20px;margin-top:10px}</style>
    <header>Dayboard &nbsp; Tuesday 12 January</header><main><section><h2>Today</h2><div class=slot><b>09:00 Biscuit</b>Full groom, 2 h</div>
    <div class="slot open"><b>11:30 ${filled ? 'Otis, from the waitlist</b>Bath and trim, 90 min' : 'Cancelled, slot open</b>Offer to 4 on the waitlist'}</div>
    <div class=slot><b>14:00 Pickle</b>Puppy first visit, 1 h</div><div class=slot><b>15:30 Mabel</b>Hand strip, 2 h</div></section>
    <section><h2>Waitlist</h2>${['Otis · any weekday', 'Juno · mornings', 'Rafferty · this week', 'Dot · Tuesdays'].map((dog, i) =>
    `<div><b>${dog}</b>${filled && !i ? 'Booked 11:30' : '<button>Offer 11:30</button>'}</div>`).join('')}</section></main>`
  const server = createServer((request, response) => response.setHeader('content-type', 'text/html').end(page(request.url === '/filled')))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const browser = await chromium.launch()
  try {
    const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } }), shots = {}
    for (const view of ['open', 'filled']) {
      await tab.goto(`http://127.0.0.1:${server.address().port}/${view}`)
      keep(`capture-${view}.png`, shots[view] = await tab.screenshot())
    }
    return shots
  } finally { await browser.close(); server.close() }
}

async function week() {
  const terms = { publisher: origin, purpose: 'Waitlist launch', territory: 'Worldwide', audience: 'Public' }
  const assets = {}, cuts = {}, links = {}, requests = {}

  // ---- Monday
  await morning('2027-01-11T09:20:00Z')
  const { audience, ...use } = { ...terms, channel: 'website' }
  const brief = await tool('brief.save', { brand: 'Dayboard', product: 'Waitlist', colour: '#1f4d3f', hook: 'Fill the slot when a dog cancels',
    cta: 'See the waitlist', audience, channel: use.channel, purpose: use.purpose,
    claimEvidence: 'Dayboard 4.2 screen: offers an open slot to the waitlist' }, 'brief')
  const shots = await captures()
  for (const [version, view, hook, alt] of [
    ['a', 'open', undefined, 'Dayboard with an open 11:30 slot and four dogs on the waitlist'],
    ['b', 'filled', 'No more empty tables', 'Dayboard with the 11:30 slot filled from the waitlist'],
  ]) {
    const { id } = await tool('asset.ingest', { name: `dayboard-${view}.png`, mime: 'image/png', origin: 'company',
      source: `Dayboard 4.2 demo salon, slot ${view}`, rightsRef: 'Brand memo 7', bytesBase64: shots[view].toString('base64') }, 'capture-' + version)
    await tool('rights.record_evidence', { assetId: id, holder: 'Tallow & Finch Ltd', terms: 'Own product screens, for the waitlist launch on the website.',
      evidence: 'Brand memo 7', channels: ['website'], publishers: [origin], purposes: [use.purpose], audiences: [audience],
      territories: [use.territory], edits: ['crop', 'text'] }, 'own-' + version)
    cuts[version] = await tool('variant.make', { assetId: id, briefId: brief.id, ...use, format: 'landscape', alt, hook }, 'version-' + version)
    assets[version] = id
    await look('version-' + version, cuts[version].id)
  }
  say('two versions made from two real captures')

  const wording = 'Every customer we asked received £40 account credit, whatever they answered.'
  function ask(who, key, publisher) {
    const { name } = people[who]
    const choice = (id, channel, language, limits) => ({ id, language, scope: { ...terms, publisher, channel, edits: ['verbatim', 'technical'],
      attribution: name, disclosure: wording, ...limits } })
    return tool('proof.request.prepare', { key, participant: people[who], ttlSeconds: 2592000,
      prompts: ['What happened the last time a dog cancelled?', 'What changed once you used the waitlist?'],
      recordingTerms: 'We keep your answer private until you choose a use below.',
      disclosure: { condition: 'unconditional', connection: '£40 account credit', evidence: 'Credit note run, 11 January 2027', wording },
      choices: [choice('site', 'website', 'You may show my words with my full name on the Dayboard website.'),
        choice('site-feb', 'website', 'You may show my words with my first name on the Dayboard website until the end of February.',
          { attribution: name.split(' ')[0], endsAt: '2027-03-01T00:00:00.000Z' }),
        choice('news', 'newsletter', "You may show my words with my full name in the Groomers' Gazette newsletter.")] }, 'ask-' + key)
  }
  // The agent first writes the company's name as the publisher, as anyone would. That draft is never sent.
  const draft = await ask('marisol', 'marisol-draft', 'Tallow & Finch')
  say('terms naming the company as publisher: ' + (draft.managedIssues?.[0]?.issue ?? 'nothing to correct is reported'))
  for (const who of Object.keys(people)) {
    const { requestId, linkId, managedIssues } = await ask(who, who, origin)
    if (managedIssues) assert.deepEqual(managedIssues, [])
    const sent = await tool('proof.request.send', { requestId, linkId, key: 'first', intent: 'initial' }, 'send-' + who)
    say(`request to ${people[who].name}: ${sent.state}, ${sent.receipts.at(-1).evidence}`)
    assert.equal(sent.state, 'sent', 'The week stops here: no request can leave, and an uncertain one is never sent twice.')
    requests[who] = requestId
    links['ask-' + who] = linkId
  }
  say('their mail reads: ' + mail[0].subject)

  goto('2027-01-11T16:40:00Z')
  const page = await customer('marisol', 'view')
  say('the private page says it is from ' + page.requester)
  await customer('marisol', 'answer', { outcome: 'returned', recordingAccepted: true, choices: ['site', 'news'],
    text: 'A spaniel cancelled at ten to nine. By nine I had offered the slot and a poodle was on her way. That was £55 I would have lost.' })

  // ---- Tuesday
  await morning('2027-01-12T09:00:00Z')
  const place = (name, payload) => tool('placement.publish', { cutId: cuts[name].id, controller: 'Web desk', ...payload }, 'publish-' + name)
  for (const version of ['a', 'b']) links[version] = await place(version, { destination: 'Homepage hero, version ' + version.toUpperCase(), campaignId: 'waitlist-2027' })
  async function material(who) {
    const requestId = requests[who]
    const { response } = await tool('proof.response.read', { requestId })
    const { sourceId, receiptId } = await tool('proof.source.attach', { requestId, key: who, receiptId: response.receiptId }, 'attach-' + who)
    assets[who] = (await tool('asset.ingest', { requestId, sourceId, receiptId }, 'words-' + who)).id
  }
  const quote = (who, channel, cardFormat) => attempt('variant.make', { assetId: assets[who], briefId: brief.id, ...terms, channel,
    format: 'contribution', cardFormat, alt: 'A customer on filling a cancelled slot' }, `quote-${who}-${channel}`)
  await material('marisol')
  cuts.marisolSite = (await quote('marisol', 'website', 'square')).answer
  cuts.marisolNews = (await quote('marisol', 'newsletter', 'landscape')).answer
  await look('quote-marisol', cuts.marisolSite.id)
  links.marisolSite = await place('marisolSite', { destination: 'Waitlist page, first quote' })
  links.marisolNews = await tool('placement.record', { cutId: cuts.marisolNews.id, destination: "Groomers' Gazette, issue 212",
    controller: 'Gazette ad desk', url: 'https://groomersgazette.co.uk/issues/212' }, 'record-gazette')
  say('launch: both versions and the first quote are live, and the Gazette has its copy')
  goto('2027-01-12T13:10:00Z')
  await customer('idris', 'answer', { outcome: 'returned', recordingAccepted: true, choices: ['site-feb'],
    text: 'We used to ring round for an hour. Now the waitlist asks for us and the table is full by lunch.' })
  await visit(links.a.url, 118); await visit(links.b.url, 109); await visit(links.marisolSite.url, 40)

  // ---- Wednesday
  await morning('2027-01-13T09:00:00Z')
  await material('idris')
  const beyond = await quote('idris', 'newsletter', 'square')
  say("Idris's words for the newsletter: " + beyond.error.reason)
  cuts.idrisSite = (await quote('idris', 'website', 'square')).answer
  await look('quote-idris', cuts.idrisSite.id)
  links.idrisSite = await place('idrisSite', { destination: 'Waitlist page, second quote' })
  const waiting = await tool('proof.request.status', { requestId: requests.petra })
  const chase = await tool('proof.request.send', { requestId: requests.petra, linkId: links['ask-petra'], key: 'chase', intent: 'follow_up' }, 'chase-petra')
  say(`Petra is still "${waiting.state}". Follow-up: ${chase.state}`)
  await visit(links.a.url, 104); await visit(links.b.url, 101); await visit(links.marisolSite.url, 36); await visit(links.idrisSite.url, 33)

  // ---- Thursday
  goto('2027-01-14T10:15:00Z')
  for (const choice of ['site', 'news'])
    await customer('marisol', 'withdraw', { key: 'stop-' + choice, type: 'withdraw', choice, note: 'I am selling the salon.' })
  await visit(links.marisolSite.url, 5, 410)
  say('Marisol withdraws both. The website link is closed for the next visitor')
  await visit(links.a.url, 97); await visit(links.b.url, 98); await visit(links.idrisSite.url, 31)
  await morning('2027-01-14T14:05:00Z')
  const status = await tool('proof.request.status', { requestId: requests.marisol })
  assert.equal(status.withdrawals.length, 2)
  // The search a morning starts with says so, without knowing which request to ask about.
  const { openWithdrawals } = await tool('asset.search', { imported: true, limit: 1 })
  assert.deepEqual(openWithdrawals.map(row => [row.requestId, row.channel, row.left.length]), [[requests.marisol, 'newsletter', 1], [requests.marisol, 'website', 1]])
  const { items: affected } = await tool('placement.find', { requestId: requests.marisol })
  assert.deepEqual(affected.map(item => item.status).sort(), ['blocked', 'removal required'])
  for (const { reasons, destination } of affected) say(`${destination}: ${reasons[0].match(/was withdrawn.*/)[0]}`)
  await tool('placement.remove', { placementId: links.marisolNews.id,
    request: "Gazette ad desk, 14 January 14:05: Marisol Okonedo has withdrawn. Take the quote out of issue 212 online." }, 'ask-gazette')

  // ---- Friday
  await visit(links.a.url, 93); await visit(links.b.url, 90); await visit(links.idrisSite.url, 28)
  await morning('2027-01-15T15:00:00Z')
  // The web desk (played) counts clicks where it shows each version. Muslin counts loads and has no clicks.
  const clicks = { a: 19, b: 34 }
  note('web desk (played)', { clicks, from: '2027-01-12T09:00:00Z', to: '2027-01-15T15:00:00Z' })
  // The agent writes from what the tool answers on Friday, not from what it did.
  const { items } = await tool('placement.find', { serves: true })
  const grants = {}
  for (const assetId of Object.values(assets)) for (const grant of (await tool('grant.find', { assetId })).items) grants[grant.id] = grant
  const states = {}
  for (const who of Object.keys(people)) states[who] = await tool('proof.request.status', { requestId: requests[who] })
  const found = Object.fromEntries(Object.entries(links).flatMap(([name, link]) => {
    const item = items.find(entry => entry.id === link.id)
    return item ? [[name, item]] : []
  }))
  const text = report({ found, grants, states, clicks })
  keep('friday.md', text)
  say('the report:\n\n' + text)

  assert.equal(loads(found.a), 412)
  assert.equal(loads(found.b), 398)
  assert.equal(found.marisolNews.status, 'removal requested')
  const [{ authorization }] = found.marisolSite.history
  assert.equal(authorization?.from, found.marisolSite.createdAt)
  assert.equal(authorization?.until, new Date(status.withdrawals.find(row => row.choice === 'site').created_at).toISOString())
}

const loads = item => item.originDelivery.revisions.flatMap(revision => revision.days).reduce((sum, day) => sum + day.get200, 0)
const day = iso => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })

function report({ found, grants, states, clicks }) {
  const line = item => {
    const grant = grants[item.grantIds[0]], [ended] = grant.withdrawals ?? []
    const authorized = item.history?.[0].authorization
    return `| ${item.destination} | ${item.controller} | ${grant.holder}, ${grant.channels.join(' and ')}${grant.endsAt ? `, until ${day(grant.endsAt)}` : ''}${
      ended ? `. Withdrawn ${day(ended.at)}` : ''} | ${item.status}${authorized?.endedBy ? `. Shown with permission ${day(authorized.from)} to ${day(authorized.until)}` : ''} | ${
      item.originDelivery ? loads(item) : 'unknown'} |`
  }
  const rate = version => clicks[version] / loads(found[version])
  const [na, nb, pa, pb] = [loads(found.a), loads(found.b), rate('a'), rate('b')]
  const pooled = (clicks.a + clicks.b) / (na + nb)
  const z = (pb - pa) / Math.sqrt(pooled * (1 - pooled) * (1 / na + 1 / nb))
  const margin = 1.96 * Math.sqrt(pa * (1 - pa) / na + pb * (1 - pb) / nb)
  const points = value => (value * 100).toFixed(1)
  const spent = 3 * 40 + 240
  return `# Waitlist launch, 11 to 15 January 2027

## Must come down
- **${found.marisolNews.destination}**: Marisol Okonedo withdrew. ${found.marisolNews.controller} was asked ${day(found.marisolNews.request.at)} and has not confirmed, so treat it as still up. Someone needs to chase them.
- ${found.marisolSite.destination}: the link has stopped serving. Ask the ${found.marisolSite.controller} to take out the empty space.

## What was made, where it is and under whose permission
| Where | Who runs it | Permission | Now | Loads |
| --- | --- | --- | --- | --- |
${Object.values(found).map(line).join('\n')}

## The three customers
${Object.entries(states).map(([who, state]) => `- ${people[who].name}: ${state.state === 'returned' ? `answered${state.withdrawals.length ? ', then withdrew ' + state.withdrawals.map(row => row.choice).join(' and ') : ''}` : 'no answer. Nothing of theirs may be used'}`).join('\n')}

## Which version did better
- A, "Fill the slot when a dog cancels": ${clicks.a} clicks on ${na} loads, ${points(pa)}%.
- B, "No more empty tables": ${clicks.b} clicks on ${nb} loads, ${points(pb)}%.
- B is ahead by ${points(pb - pa)} points. The true gap is likely between ${points(pb - pa - margin)} and ${points(pb - pa + margin)} points (z ${z.toFixed(2)}). Fairly sure B is better, not sure by how much.
- Loads come from Muslin and clicks from the web desk. Loads are not people, and visitors were not assigned at random.

## Money
Budget £900. Credits 3 × £40 = £120, Gazette slot £240. Spent £${spent}, left £${900 - spent}. Any refund from the Gazette is unknown.
`
}

try { await week() }
catch (error) { process.exitCode = 1; console.error('STOPPED: ' + error.message.split('\n')[0]) }
finally {
  for (const work of cleanup) await work()
  console.log(`\n${calls} agent calls. Pictures, trace and report are in ${out}`)
}
