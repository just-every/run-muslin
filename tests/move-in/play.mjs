// One invented company leaves a shared Google Drive folder, Canva downloads, Senja and a spreadsheet for Muslin,
// then works its first week there. Played against the emitted Worker on a local store, through the agent door.
//   pnpm run build && node tests/move-in/play.mjs [folder for the trace, pictures and report]
//   MOVE_SERVER=<another dist/server> plays the same job on an earlier build.
// README.md beside this file says who the company is, what is played by people and what the files imitate.
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fixture, origin } from '../studio-worker.mjs'
import { sha256, sharedFolder } from './pictures.mjs'

const out = resolve(process.argv[2] ?? mkdtempSync(join(homedir(), 'move-in-')))
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'trace.jsonl'), '')
const old = name => readFileSync(new URL('./' + name, import.meta.url), 'utf8')

const RealDate = Date
let ahead = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { args.length ? super(...args) : super(RealDate.now() + ahead) }
  static now() { return RealDate.now() + ahead }
}
const goto = iso => { ahead = RealDate.parse(iso) - RealDate.now() }
const shorten = value => JSON.parse(JSON.stringify(value ?? null, (key, x) =>
  typeof x === 'string' && x.length > 700 ? x.slice(0, 60) + `…(${x.length})` : Array.isArray(x) && x.length > 12 ? [...x.slice(0, 6), `…(${x.length})`] : x))
const note = (who, row) => appendFileSync(join(out, 'trace.jsonl'), JSON.stringify({ at: new Date().toISOString(), who, ...shorten(row) }) + '\n')
const lines = []
const say = line => { lines.push(line); console.log(new Date().toISOString().slice(0, 16).replace('T', ' ') + '  ' + line) }
const count = { calls: 0, refusals: 0, questions: 0, typed: 0, owner: 0, wentBack: 0, stops: [] }
// The job could not go on inside the tool: the agent or a person went back to the old files, or gave up.
const stop = (what, back = true) => { count.stops.push(what); if (back) count.wentBack++; say('  STOP  ' + what); note('agent', { stop: what }) }

const mail = [], cleanup = []
goto('2027-02-26T09:00:00Z')
const f = await fixture({ after: work => cleanup.push(work) }, [], resolve(process.env.MOVE_SERVER ?? 'dist/server'), {
  clock: () => new Response(String(ahead)),
  bindings: { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@fennmoorsaunas.example', MAIL_API_KEY: 'synthetic' },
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
await f.storage().prepare("UPDATE oa_operators SET display_name='Fennmoor Saunas' WHERE role='owner'").run()

// ---- The agent's side of the door
const scope = 'studio:read studio:edit studio:rights studio:delivery studio:removal studio:proof studio:contact studio:transfer studio:resource:placement'
  + ['cut', 'grant', 'status', 'response', 'source', 'rights'].map(kind => ' studio:evidence:' + kind).join('')
let token, tools = {}, described = {}
async function morning(iso) {
  goto(iso)
  token = await f.authorize('media-agent', scope)
  count.owner++
  note('owner (played)', { grants: scope })
  const payloads = (await f.rpc(token, 'tools/list', {})).result.tools.map(tool => [tool.name.slice(7), tool.inputSchema.properties.payload])
  tools = Object.fromEntries(payloads.map(([name, payload]) => [name, payload.properties ?? {}]))
  described = Object.fromEntries(payloads.map(([name, payload]) => [name, payload.description]))
}
const takes = (action, field) => !!tools[action] && (!field || field in tools[action])
async function attempt(action, payload, auth = token) {
  const response = await f.request('/mcp', { headers: { Authorization: 'Bearer ' + auth }, body: { jsonrpc: '2.0', id: count.calls, method: 'tools/call',
    params: { name: 'muslin.' + action, arguments: { payload, ...(!reads.has(action) && { idempotency_key: 'call-' + count.calls }) } } } })
  const reply = await response.json()
  const error = reply.result?._meta?.['com.runeditrun/error'] ?? (reply.error && { code: 'http_' + response.status, message: reply.error.message, ...reply.error.data })
  const answer = reply.result?.structuredContent
  count.calls++
  if (error) count.refusals++
  note('agent', { call: count.calls, action, payload, ...(error ? { refused: error } : { answer }) })
  return { error, answer, image: reply.result?.content?.find(block => block.type === 'image') }
}
const reads = new Set(['asset.search', 'brand.get', 'cut.find', 'grant.find', 'job.status', 'placement.find', 'proof.request.status', 'proof.response.read', 'rights.check'])
async function tool(action, payload) {
  const { error, answer } = await attempt(action, payload)
  assert.equal(error, undefined, `${action}: ${error?.message} ${JSON.stringify(error)?.slice(0, 400)}`)
  return answer
}
const list = answer => answer?.items ?? answer ?? []

// ---- What the owner hands over, and what the agent makes of it on its own machine
const folder = sharedFolder()
const byPath = new Map(folder.map(file => [file.path, file]))
const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4', pdf: 'application/pdf' }
const typeOf = path => types[path.split('.').pop().toLowerCase()]
const safe = path => path.replaceAll('%', ' percent').replaceAll('#', 'no ').replaceAll(':', '.')
const rowsOf = csv => {
  const rows = [], text = csv.replace(/^\uFEFF/, '')
  let row = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += c; i++ } else if (c === '"') quoted = false; else cell += c }
    else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n') { rows.push([...row, cell.replace(/\r$/, '')]); row = []; cell = '' }
    else cell += c
  }
  const [head, ...body] = rows
  return body.map(values => Object.fromEntries(head.map((name, i) => [name, values[i]])))
}
const senja = rowsOf(old('senja-export.csv')), sheet = rowsOf(old('where-used.csv')), today = JSON.parse(old('links-today.json'))

// The agent reads the mails once. What a mail does not say stays out: a missing term is a gap, never a guess.
const site = { publisher: 'Fennmoor Saunas Ltd', channel: 'website', purpose: 'Customer reviews', audience: 'Public', territory: 'Worldwide', disclosure: '' }
const mails = {
  'ingrid@solheimmarsh.example': { recordedAt: '2026-02-14T10:12:00Z', decision: 'allowed', terms: 'Yes. You may use my words and the film with my full name on your website and your own social media, anywhere in the world, with no end date. Shorten them if you need to but do not change the meaning.',
    scope: { ...site, edits: ['excerpt'], attribution: 'Ingrid Solheim-Marsh', startsAt: null, endsAt: null } },
  'hassan.qb@tallrow.example': { recordedAt: '2026-02-20T21:40:00Z', decision: 'allowed', terms: 'Website is fine. First name only please, not my surname, patients google me.', scope: { channel: 'website', attribution: 'Hassan' } },
  'marguerite@oduyafinch.example': { recordedAt: '2025-12-01T08:15:00Z', decision: 'allowed', terms: 'Happy for you to show the film and quote on your site until the end of September 2026. We may be selling after that, so ask me again.',
    scope: { ...site, edits: ['verbatim'], attribution: 'Marguerite Oduya-Finch', startsAt: null, endsAt: '2026-10-01T00:00:00Z' } },
  'wendell@abarastone.example': { recordedAt: '2026-11-17T18:03:00Z', decision: 'withdrawn', terms: 'Please stop using my name, my words and the film.' },
  'dilys@penhallow.example': { recordedAt: '2026-03-03T09:00:00Z', decision: 'unknown', terms: 'Sure, sounds nice! (answering: Could we maybe use that somewhere?)' },
  'oskar@lindqvisthay.example': { recordedAt: '2026-03-30T18:15:00Z', decision: 'allowed', terms: 'Ja, ni får använda citatet och filmen på er hemsida, men inte i annonser. Skriv gärna hela namnet.', scope: { channel: 'website', attribution: 'Oskar Lindqvist-Hay' } },
  'callum@reyesthornton.example': { recordedAt: '2026-04-19T21:05:00Z', decision: 'allowed', terms: 'The short one is fine, website and insta. Not the long one please, I sound like an idiot.', scope: { channel: 'website' } },
  'theo@achterberglowe.example': { recordedAt: '2027-02-24T16:05:00Z', decision: 'unknown', only: 'Theo Achterberg-Lowe', terms: 'Asked by Priya by mail on 24 February 2027: "May we keep them there, with your name?" No answer yet.' },
}
const licence = { decision: 'allowed', authority: 'I. Brandreth', recordedAt: '2025-10-20T08:30:00Z', reference: 'permission-mails.mbox, Licence, autumn shoot FM25',
  terms: 'The 36 images FM25_001 to FM25_036 are licensed to Fennmoor Saunas Ltd for its own website, social media and print until 31 May 2027. Cropping and text over the image are fine. Credit: Photo: I. Brandreth. No use by third parties.' }
const licensed = file => ['website', 'social', 'print'].map(channel => ({ ...licence, sourceId: 'FM25-licence-' + channel, version: 1, action: 'publication', subject: 'original', sourceSha256: sha256(file),
  scope: { publisher: 'Fennmoor Saunas Ltd', channel, purpose: 'Own marketing', audience: 'Public', territory: 'Worldwide', edits: ['crop', 'text'], attribution: 'Photo: I. Brandreth', disclosure: '', startsAt: null, endsAt: '2027-06-01T00:00:00Z' } }))
const permission = (row, film) => {
  const { only, ...found } = mails[row.customer_email] ?? {}
  if (!found.terms || only && only !== row.customer_name) return undefined
  const long = /callum-long/.test(row.video_mp4_url)
  return [{ sourceId: 'mail-' + found.recordedAt.slice(0, 10), version: 1, action: 'publication', ...found, authority: row.customer_name, reference: 'permission-mails.mbox, ' + found.recordedAt,
    ...(long && { decision: 'declined' }), ...(film ? { subject: 'original', sourceSha256: film } : row.text && { subject: 'text' }) }]
}

// The where-used sheet, one line at a time against the file it names and against the link opened today.
const inSheet = new Map()
const quoteOf = { Ingrid: 0, Hassan: 1, Marguerite: 2, Wendell: 3, Theo: 9, Rufus: 12, Barnaby: 25, Imogen: 26, Leopold: 43, Ottilie: 24, Lachlan: 14 }
for (const [at, row] of sheet.entries()) {
  if (!row.What) continue
  const live = today[row.Link], printed = /printed/.test(row['Live?'])
  const use = { id: 'sheet-row-' + (at + 2), destination: [row.Where, row.Link].filter(Boolean).join(' · ') + (printed ? ' (printed)' : ''),
    observedState: live === 'gone' ? 'removed' : live ? 'live' : printed ? 'delivered' : /ended|over|gone/.test(row['Live?']) ? 'removed' : 'unknown',
    ...(live && { observedAt: '2027-02-26T09:30:00Z' }) }
  const named = row['File name (if known)']
  const file = byPath.has(live) ? live : named && [named, ...folder.filter(({ path }) => path.endsWith('/' + named) || path.split('/').pop().startsWith(named + '.')).map(({ path }) => path)].find(path => byPath.has(path))
  const film = /\.mp4$/.test(named) && senja.findIndex(item => item.video_mp4_url.includes(named.replace(/[()]/g, '').replaceAll(' ', '-')))
  const key = film !== false && film >= 0 ? 'senja:' + film : file ? 'file:' + file : quoteOf[row.What.split(' ')[0]] !== undefined ? 'quote:' + quoteOf[row.What.split(' ')[0]] : null
  if (!key) { say(`the sheet's line ${at + 2} (${row.What}) names no file anyone can point at`); continue }
  inSheet.set(key, [...inSheet.get(key) ?? [], use])
}

// ---- The move
const asOf = '2027-02-26T10:00:00Z'
const own = path => /^(Photos\/(2026-04|2026 vår|ORIGINALS)|ADS|Canva exports|Logos|Stories|Tomek)/.test(path)
const batches = [], refusedHere = [], tooLarge = []
function pack(product, sourceSet, files, extra) {
  let batch = { items: [], files: [] }, size = 0
  const flush = () => { if (batch.items.length) batches.push({ product, sourceSet, asOf, ...extra, ...batch }); batch = { items: [], files: [] }; size = 0 }
  for (const { path, bytes, modified, seen } of files) {
    const base64 = bytes.toString('base64')
    if (size + base64.length > 900000 || batch.items.length === 250) flush()
    size += base64.length + 400
    const uses = inSheet.get('file:' + path)
    batch.items.push({ sourceId: path, media: { path: safe(path) }, sourceDate: modified, ...(seen && { title: seen }), ...(uses && { uses }), ...(/\/FM25_/.test(path) && { permissions: licensed(bytes) }) })
    batch.files.push({ path: safe(path), mimeType: typeOf(path), base64 })
  }
  flush()
}
const originals = async () => list(await tool('asset.search', {}))
let imports = []
async function importAll(kind) {
  const results = []
  for (const batch of batches) results.push(await tool(kind, batch))
  return results
}
const tally = results => results.flatMap(result => result.receipts).reduce((sum, { status }) => ({ ...sum, [status]: (sum[status] ?? 0) + 1 }), {})
const words = value => Object.entries(value).map(([name, n]) => `${n} ${name}`).join(', ')

async function move() {
  say('OWNER: "We use a Drive folder, Canva, Senja and a sheet. Move us here, and do not let anything go out twice or get lost."')
  await morning('2027-02-26T09:10:00Z')
  // One message to the owner: what to hand over, and the two things no file can answer.
  count.questions += 2
  note('agent to owner', { asks: ['Download the shared folder', 'Senja: Export all to CSV, and the videos', 'The sheet as CSV', 'The starred permission mails (Takeout, one label)', 'Who took the WhatsApp pictures?', 'What is Old laptop?'] })
  note('owner (played)', { gives: ['400 files', 'senja-export.csv', 'where-used.csv', 'permission-mails.mbox'], says: ['WhatsApp ones came from customers', 'Old laptop: no idea, keep it'] })

  const films = folder.filter(({ path }) => path.startsWith('Customer videos/'))
  const loose = folder.filter(file => !films.includes(file))
  for (const file of loose) if (!typeOf(file.path) || !file.bytes.length) refusedHere.push(file.path)
  const usable = loose.filter(({ path }) => !refusedHere.includes(path))
  tooLarge.push(...usable.filter(({ bytes }) => bytes.length > 700000))
  const small = usable.filter(file => !tooLarge.includes(file))
  const statement = 'Nell Ashdown, mail of 4 March 2026: everything our own people shot is ours to use wherever we like'
  const company = takes('import.apply', 'origin') ? { origin: 'company', rightsRef: statement } : {}
  pack('media-library', 'fennmoor-drive', small.filter(({ path }) => own(path)), company)
  pack('media-library', 'fennmoor-drive', small.filter(({ path }) => !own(path)))

  // Senja. A film is paired with its row by the name in its link.
  const items = [], files = [], readsConsent = ['ok_to_use']
  senja.forEach((row, i) => {
    const name = row.video_mp4_url && decodeURIComponent(row.video_mp4_url.split('?')[0].split('/').pop())
    const film = name && films.find(({ path }) => path.split('/').pop().replace(/[()]/g, '').replaceAll(' ', '-') === name)
    const uses = [...inSheet.get('senja:' + i) ?? [], ...row.type === 'text' && inSheet.get('quote:' + quotes.findIndex(item => item.text === row.text && item.customer_email === row.customer_email)) || []]
    const sendable = film && film.bytes.length <= 700000
    if (film && !sendable) tooLarge.push(film)
    const permissions = permission(row, film && sha256(film.bytes))
    const extra = { ...(permissions && { permissions }), ...(uses.length && { uses }), ...(film && { media: { path: film.path, url: row.video_mp4_url, sha256: sha256(film.bytes) } }) }
    // Without an ID column every row needs one from the agent, unless the tool makes its own.
    if (!derivesIds || Object.keys(extra).length) items.push({ ...(!derivesIds && { sourceId: 'senja-' + sha256(JSON.stringify([row.customer_email, row.date, row.text, name])).slice(0, 16) }), csvRow: i + 1, ...extra })
    if (sendable) files.push({ path: film.path, mimeType: 'video/mp4', base64: film.bytes.toString('base64') })
  })
  const collector = { product: 'senja', sourceSet: 'fennmoor-senja', asOf, csv: old('senja-export.csv') }
  // First as anyone would: the export, exactly as Senja gave it.
  const plain = await attempt('import.preview', collector)
  const headers = Object.keys(senja[0]), columns = { mediaUrl: 'video_mp4_url', role: 'customer_tagline', consentChoice: readsConsent[0] }
  if (plain.error) say('the Senja file alone: ' + plain.error.code + ' ' + (plain.error.field ?? '(no field named)'))
  else say(`the Senja file alone: ${words({ 'would come across': plain.answer.counts.acceptedSources, rejected: plain.answer.counts.rejectedSources, 'videos seen': plain.answer.counts.missingMedia })}. Columns nobody read: ${plain.answer.unreadColumns ?? `not said (${headers.length} in the file)`}`)
  batches.push({ ...collector, columns, items, files })

  // A slip in the whole batch: the date as the sheet writes it.
  const slip = await attempt('import.preview', { ...batches[0], asOf: '26/02/2027' })
  if (!slip.error.field && !slip.error.reason) stop(`a wrong date in the batch is refused as ${slip.error.code}, and nothing says which field`, false)
  else say(`a wrong date in the batch is refused as ${slip.error.code}, field ${slip.error.field ?? slip.error.reason}`)

  const previews = await importAll('import.preview')
  const sum = key => previews.reduce((n, { counts }) => n + counts[key], 0)
  say(`preview: ${sum('acceptedSources')} to bring, ${sum('rejectedSources')} rejected, ${sum('duplicateSources')} twice in the export, ${sum('missingMedia')} without their file, in ${batches.length} batches`)
  for (const { sources } of previews) for (const item of sources) if (item.status === 'rejected') say(`  rejected ${item.sourceId ?? 'row ' + item.location.row}: ${item.field}`)
  imports = await importAll('import.apply')
  say('applied: ' + words(tally(imports)) + '. Library: ' + (await originals()).length + ' originals')
  const issues = imports.flatMap(({ attached }) => attached).filter(item => item.issue)
  if (issues.length) say(`  ${issues.length} files not added to the library: ${[...new Set(issues.map(item => item.issue))].join(' | ')}`)

  const big = tooLarge.map(({ path, bytes }) => ({ path, bytes }))
  if (takesParts()) await sendInParts(big)

  // Which files the company made is Nell's to say. The agent writes the list, Nell reads and confirms it in the studio.
  if (/until a person says the company made them/.test(described['import.apply'])) {
    const sourceIds = [...small, ...(takesParts() ? big : [])].filter(({ path }) => own(path)).map(({ path }) => path)
    const response = await f.request('/api/studio/import.vouch', { body: { product: 'media-library', sourceSet: 'fennmoor-drive', rightsRef: statement, sourceIds }, headers: { Cookie: await f.sessionFor('owner-native') } })
    const answer = await response.json()
    note('owner in the studio (played)', { confirms: sourceIds, status: response.status, answer })
    count.owner++
    assert.equal(response.status, 200, JSON.stringify(answer))
    say(`the owner confirms a list of ${sourceIds.length} files the company made: ${answer.company.length} recorded, ${answer.kept.length} kept unverified, ${answer.notFound.length} not imported`)
    for (const { sourceId, reason } of answer.kept.slice(0, 3)) say(`  ${sourceId}: ${reason}`)
  }

  // The large files. Where the tool takes no parts only a person can add them, in the studio.
  if (!takesParts()) await dropLargeFiles(big)

  const again = await importAll('import.apply')
  say('the same files a second time: ' + words(tally(again)) + '. Library: ' + (await originals()).length + ' originals')

  // Undo, tried on one folder the owner decides against after seeing it.
  const mistaken = [...small.filter(({ path }) => path.startsWith('Old laptop/'))].map(({ path }) => path)
  if (!takes('import.undo')) stop('the owner does not want the Old laptop pictures after all: nothing takes an import back', false)
  else {
    const undone = await tool('import.undo', { product: 'media-library', sourceSet: 'fennmoor-drive', sourceIds: mistaken })
    say(`undo of Old laptop: ${undone.removed.length} records gone, ${undone.kept.length} kept. Library: ${(await originals()).length}`)
    const back = await importAll('import.apply')
    say('and brought back: ' + words(tally(back)))
    await tool('import.undo', { product: 'media-library', sourceSet: 'fennmoor-drive', sourceIds: mistaken })
  }

  // What the agent tells the owner at the end of the sitting. The numbers are read back, not remembered.
  say('AGENT TO NELL:')
  const counted = takes('asset.search', 'imported') && await tool('asset.search', { imported: true, limit: 100 })
  if (!counted) say('  Came across: ' + imports.reduce((n, { receipts }) => n + receipts.filter(({ status }) => status === 'applied').length, 0) + ' by the receipts. The tool cannot be asked what it holds now')
  else {
    const words = new Set()
    for (let offset = 0; offset !== undefined;) {
      const found = await tool('asset.search', { kind: 'customer', limit: 100, offset })
      for (const { imported } of found.items) if (imported?.text) words.add(imported.text)
      offset = found.nextOffset
    }
    say(`  Came across: ${counted.counts.imported} records. Quotes: ${quotes.filter(({ text }) => words.has(text)).length} of the ${quotes.filter(({ text }) => text).length} Senja has, one of them typed twice. Without their file: ${counted.counts.missingOriginals}. Permissions: ${Object.entries(counted.counts.permissions).map(([state, n]) => n + ' ' + state).join(', ')}`)
  }
  say(`  Did not: ${refusedHere.length} files of a type it does not hold (HEIC, SVG, Office and Canva work files), 2 price lists (PDF), 2 films over 8 MB, and one Senja row with nothing in it. ${takesParts() ? 'Nor the 11 MB panorama' : 'The panorama is here but too large to use'}. They are still in the folder`)
  say("  Only you: read and send the permission requests. Take Wendell's quote off the reviews page. Leave Saturday's teaser in Meta's planner, it goes out from there and nowhere else. Close the Senja form today")
  say('  Switch off: Senja once its last export brings nothing new and the reviews page no longer embeds its wall. Keep the folder, read only, for the files named above')
}
const derivesIds = await (async () => { await morning('2027-02-26T09:05:00Z'); return /no ID column/i.test(JSON.stringify(tools['import.apply'].csv)) })()
const quotes = []
{ const seen = new Set(); for (const row of senja) { const key = row.customer_email + row.text; if (row.type === 'text' && !seen.has(key)) { seen.add(key); quotes.push(row) } } }

const takesParts = () => 'parts' in (tools['import.apply'].files?.items?.properties ?? {})
async function sendInParts(big) {
  const size = 3_000_000, before = count.calls, answers = []
  for (const { path, bytes } of big) {
    const parts = Math.ceil(bytes.length / size)
    for (let i = 0; i < parts; i++) {
      const { error, answer } = await attempt('import.apply', { product: 'media-library', sourceSet: 'fennmoor-drive', asOf: new Date().toISOString(), items: [{ sourceId: path, media: { path: safe(path) } }],
        files: [{ path: safe(path), mimeType: typeOf(path), sha256: sha256(bytes), bytes: bytes.length, part: i + 1, parts, base64: bytes.subarray(i * size, (i + 1) * size).toString('base64') }] })
      if (error) { answers.push({ issue: error.reason ?? error.message }); break }
      if (!answer.waiting) answers.push(answer.attached[0] ?? { issue: answer.preview.files[0]?.field })
    }
  }
  const issues = answers.filter(item => item.issue)
  say(`${big.length} files over 700 KB: the agent sends them itself in ${count.calls - before} calls: ${answers.length - issues.length} in the library, ${issues.length} not (${[...new Set(issues.map(item => item.issue))].join('; ')})`)
}

// What the owner's browser does in Import sources: a file is known by its name alone, plus an optional manifest.
async function dropLargeFiles(big) {
  let round = [], size = 0, rounds = 0
  const outcome = { applied: 0, refused: [], notInLibrary: [] }
  const send = async () => {
    if (!round.length) return
    rounds++
    const manifest = { product: 'media-library', sourceSet: 'fennmoor-drive', origin: 'company', rightsRef: 'Nell Ashdown, mail of 4 March 2026',
      items: round.map(({ path }) => ({ sourceId: path, media: { path: path.split('/').pop() } })) }
    // The person picks the product and types the library's name, unless the manifest can say it.
    const readsManifest = /rightsRef/.test(readFileSync('public/transfer.js', 'utf8')) && takes('import.preview', 'origin')
    if (!readsManifest) count.typed += 2
    const { origin: from, rightsRef, ...rest } = manifest
    const body = { ...rest, ...(readsManifest && { origin: from, rightsRef }), asOf: new Date().toISOString(), files: round.map(({ path, bytes }) => ({ path: path.split('/').pop(), mimeType: typeOf(path), base64: bytes.toString('base64') })) }
    const response = await f.request('/api/studio/import.apply', { body, headers: { Cookie: await f.sessionFor('owner-native') } })
    const answer = await response.json()
    note('owner in the studio (played)', { drops: round.map(({ path }) => path), status: response.status, answer })
    if (response.ok) { outcome.applied += answer.receipts.filter(({ status }) => status === 'applied').length; outcome.notInLibrary.push(...answer.attached.filter(item => item.issue)) }
    else outcome.refused.push(...round.map(({ path }) => path))
    count.owner++
    round = []; size = 0
  }
  for (const file of big.filter(({ path }) => !path.endsWith('.mp4'))) {
    if (size + file.bytes.length > 20e6) await send()
    round.push(file); size += file.bytes.length
  }
  await send()
  say(`${big.length} files over 700 KB: the owner drops the pictures in the studio, ${rounds} times: ${outcome.applied} in, ${outcome.refused.length} refused, ${outcome.notInLibrary.length} kept but not usable (${[...new Set(outcome.notInLibrary.map(item => item.issue))].join('; ')}). ${big.filter(({ path }) => path.endsWith('.mp4')).length} films stay in the old folder`)
}

// ---- Looking things up, as an agent that no longer has the old files open
async function find(question, payload, base) {
  if (takes('asset.search', 'query')) {
    const { error, answer } = await attempt('asset.search', payload)
    assert.equal(error, undefined, question + ': ' + JSON.stringify(error))
    say(`Q: ${question} -> ${answer.total} found`)
    return answer
  }
  // An earlier build lists every original and nothing else, so the agent matches the words with the names itself.
  const items = (await originals()).filter(base ?? (item => payload.query && payload.query.split(' ').every(word => (item.name + item.source).toLowerCase().includes(word))))
  say(`Q: ${question} -> ${items.length} file names match`)
  stop(question + (items.length ? ': only a file name, without permission or use' : ': nothing in the tool answers it'))
  return { items: [], total: items.length }
}
async function look(name, payload) {
  const { error, image } = await attempt(payload.jobId ? 'job.status' : 'asset.search', { ...payload, look: true })
  if (image) writeFileSync(join(out, name + (image.mimeType.endsWith('png') ? '.png' : '.jpg')), Buffer.from(image.data, 'base64'))
  return !error && !!image
}

const terms = { publisher: origin, purpose: 'Spring open weekend', territory: 'Worldwide', channel: 'website' }
async function usable(path) {
  // The library's own copy of one moved-in file, ready to carry the company's permission.
  const { attached, receipts } = imports.find(({ preview }) => preview.sources.some(item => item.source?.source.sourceId === path))
  const { preview } = imports.find(({ preview }) => preview.sources.some(item => item.source?.source.sourceId === path))
  const moved = preview.sources.find(item => item.source?.source.sourceId === path).source.id
  assert.ok(receipts.length)
  let assetId = attached.find(({ source }) => source === moved)?.assetId
  const evidence = { holder: 'Fennmoor Saunas Ltd', terms: 'Everything our own people shot is ours to use wherever we like, crop it, write on it.', evidence: 'Nell Ashdown, mail of 4 March 2026',
    channels: ['website', 'social'], publishers: [origin], purposes: [terms.purpose], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'] }
  let recorded = await attempt('rights.record_evidence', { assetId, ...evidence })
  if (!recorded.error) return assetId
  say(`  ${path}: ${recorded.error.reason}`)
  const upload = { name: path.split('/').pop(), mime: typeOf(path), origin: 'company', source: 'Fennmoor shared folder: ' + safe(path), rightsRef: evidence.evidence, bytesBase64: byPath.get(path).bytes.toString('base64') }
  const second = await attempt('asset.ingest', upload)
  if (second.error) {
    stop(`${path} moved in, so the same file cannot be added as the company's own (${second.error.code}). The owner must allow an erasure first`)
    const eraser = await f.authorize('media-agent-erasure', 'studio:erasure', 'muslin-erasure')
    count.owner++
    for (const copy of (await originals()).filter(item => item.digest === sha256(byPath.get(path).bytes))) assert.equal((await attempt('proof.erase', { assetId: copy.id }, eraser)).error, undefined)
    assetId = (await tool('asset.ingest', upload)).id
  } else assetId = second.answer.id
  await tool('rights.record_evidence', { assetId, ...evidence })
  return assetId
}

async function customer(contact, path, body) {
  const { text } = mail.findLast(message => message.to[0] === contact)
  const url = new URL(text.match(/https:\S+\/contribute\/\S+/)[0])
  const response = await f.request(url.pathname + '/' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + url.hash.slice(1) }, body })
  const answer = await response.json()
  note(contact + ' (played)', { does: path, body, status: response.status, answer })
  assert.ok(response.ok, contact + ' ' + path + ' ' + response.status + JSON.stringify(answer))
  return answer
}

async function week() {
  const requests = {}, cuts = {}, links = {}
  // ---- Monday
  await morning('2027-03-01T08:40:00Z')
  say('MON  NELL: "The one from last spring, somebody in a red jacket with a dog, by the lake. I want that for the open weekend."')
  const found = await find('last spring, red jacket, dog, lake', { query: 'red jacket dog lake' }, item => /red|jacket|dog|lake/i.test(item.name))
  let picture = 'Photos/2026-04 Spring open day/IMG_4131.jpg'
  if (found.items.length) {
    say(`  ${found.items[0].imported?.sourceId ?? found.items[0].name}`)
    assert.equal(found.items[0].imported?.sourceId, picture)
    const seen = await look('red-jacket', { assetId: found.items[0].id })
    say(seen ? '  the agent looked at it and it is the one' : '  the agent cannot look at it')
  } else say('  the agent opens all 50 pictures of that day in the old folder until it finds ' + picture)

  const brief = await tool('brief.save', { brand: 'Fennmoor', product: 'Spring open weekend', colour: '#7a3b1d', hook: 'Warm up by the lake', cta: 'Come and sit in one', audience: 'Public', channel: 'website', purpose: terms.purpose,
    claimEvidence: 'Open weekend 6 and 7 March 2027, Fennmoor yard, from Nell on Monday' })
  const second = 'Photos/2026 vår Åre/bastu vid sjön (3).jpg'
  const a = await usable(picture), b = await usable(second)
  for (const [name, assetId, format, hook] of [['lake wide', a, 'landscape'], ['lake square', a, 'square'], ['lake tall', a, 'portrait'], ['snow wide', b, 'landscape', 'Snow outside, 85 degrees inside'], ['snow square', b, 'square', 'Snow outside, 85 degrees inside']]) {
    cuts[name] = (await tool('variant.make', { assetId, briefId: brief.id, ...terms, format, ...(hook && { hook }), alt: name.startsWith('lake') ? 'A barrel sauna by a lake, a person in a red jacket and a dog' : 'A barrel sauna in snow by a frozen lake' })).id
    assert.ok(await look(name.replace(' ', '-'), { jobId: cuts[name] }))
  }
  say('  five of six pieces drawn. The sixth is a customer quote')

  const unknown = await find('which customers are shown somewhere today without a permission that covers it?', { kind: 'customer', inUse: true, permission: 'uncovered', limit: 100 })
  const people = new Map()
  if (unknown.items.length) for (const { imported } of unknown.items) {
    say(`  ${imported.contributor.name}: ${imported.permission}, ${imported.uses.filter(use => use.observedState !== 'removed').map(use => use.destination).join('; ')}${imported.evidence.length ? '. ' + imported.evidence[0].terms.slice(0, 70) : ''}`)
    // Someone who answered in words that fit this use is not asked again. Hassan's page has to lose the surname instead.
    const answered = imported.evidence.some(entry => entry.decision !== 'unknown' && imported.permission !== 'expired') || imported.evidence.some(entry => entry.terms.startsWith('Asked by'))
    if (!answered && !imported.requests.length) people.set(imported.contributor.email, imported)
  } else {
    // Without that list the agent opens the export, the sheet and the mails again.
    for (const [key, uses] of inSheet) {
      const row = key.startsWith('quote:') ? quotes[key.slice(6)] : key.startsWith('senja:') ? senja[key.slice(6)] : null
      if (row && uses.some(use => use.observedState !== 'removed') && !['ingrid', 'hassan', 'wendell', 'callum', 'oskar', 'theo'].some(name => row.customer_email.startsWith(name))) people.set(row.customer_email, { contributor: { name: row.customer_name, email: row.customer_email }, text: row.text })
    }
  }
  // Priya wrote to Theo by hand two days before the move. Nobody asks Theo again.
  assert.ok(!people.has('theo@achterberglowe.example'))
  people.set('ingrid@solheimmarsh.example', { contributor: { name: 'Ingrid Solheim-Marsh', email: 'ingrid@solheimmarsh.example' }, text: quotes[0].text })
  for (const [email, { contributor, text }] of people) {
    const choice = (id, channel, language) => ({ id, language, scope: { ...terms, purpose: channel === 'website' ? terms.purpose : 'Customer reviews', channel, audience: 'Public', edits: ['verbatim', 'technical'], attribution: contributor.name } })
    const prepared = await tool('proof.request.prepare', { key: 'keep-' + email.split('@')[0].replace(/[^a-z0-9]/g, '-'), participant: { name: contributor.name, contact: email }, ttlSeconds: 2592000,
      prompts: [`You once wrote: "${(text ?? 'the film you sent us').slice(0, 380)}" Please write here the words we may show.`],
      recordingTerms: 'We keep your answer private until you choose a use below.',
      choices: [choice('site', 'website', `Fennmoor may show my words with my name, ${contributor.name}, on its website.`), choice('print', 'print', `Fennmoor may print my words with my name, ${contributor.name}, in its brochure.`)] })
    requests[email] = prepared
  }
  say(`  ${people.size} requests ready, one per person. Nell reads the list and says send`)
  count.owner++
  for (const [email, { requestId, linkId }] of Object.entries(requests)) assert.equal((await tool('proof.request.send', { requestId, linkId, key: 'first', intent: 'initial' })).state, 'sent')
  assert.equal(new Set(mail.map(message => message.to[0])).size, mail.length, 'nobody is asked twice')

  // ---- Tuesday
  await morning('2027-03-02T09:00:00Z')
  await customer('ingrid@solheimmarsh.example', 'answer', { name: 'Ingrid Solheim-Marsh', outcome: 'returned', recordingAccepted: true, choices: ['site', 'print'], text: quotes[0].text })
  await customer('barnaby@oseiwhitlock.example', 'answer', { name: 'Barnaby Osei-Whitlock', outcome: 'declined', recordingAccepted: false, choices: [] }).catch(error => say('  Barnaby: ' + error.message.slice(0, 160)))
  say('TUE  Ingrid says yes to the website and print. Barnaby says no')
  const request = requests['ingrid@solheimmarsh.example'].requestId
  const { response: { receiptId } } = await tool('proof.response.read', { requestId: request })
  const source = await tool('proof.source.attach', { requestId: request, key: 'words', receiptId })
  const { id: quoteAsset } = await tool('asset.ingest', { requestId: request, sourceId: source.sourceId, receiptId })
  const card = await tool('variant.make', { assetId: quoteAsset, briefId: brief.id, format: 'contribution', cardFormat: 'square', ...terms, audience: 'Public', alt: 'Ingrid on Fridays in the sauna' })
  cuts.quote = card.id
  await look('quote', { jobId: card.id })
  say('  six of six')
  const barnaby = await find('Barnaby said no: where are those words out there?', { query: 'barnaby' })
  for (const { imported } of barnaby.items) say('  ' + imported.uses.map(use => `${use.destination}: ${use.observedState}`).join('; ') + (imported.requests ? `. Request ${imported.requests.map(item => item.state).join()}` : ''))

  // ---- Wednesday
  await morning('2027-03-03T09:00:00Z')
  say('WED  PRIYA: "Wendell asked us to stop in November. Is anything still up?"')
  const wendell = await find('anything of Wendell still up?', { query: 'wendell' })
  for (const { imported } of wendell.items) say(`  ${imported.permission}: ${imported.uses.map(use => `${use.destination} ${use.observedState}`).join('; ') || 'no known use'}`)
  say('  Priya takes the quote off the reviews page and says so')
  const collector = batches.at(-1), entry = collector.items.find(item => item.uses?.some(use => use.destination.includes('wendell')))
  const corrected = await tool('import.apply', { product: 'senja', sourceSet: collector.sourceSet, asOf: '2027-03-03T09:45:00Z', items: [{
    sourceId: wendell.items.find(({ imported }) => imported.uses.length)?.imported.sourceId ?? entry.sourceId,
    uses: entry.uses.map(use => ({ ...use, observedState: 'removed', observedAt: '2027-03-03T09:40:00Z' })) }] })
  const receipt = corrected.receipts.find(({ status }) => status !== 'unchanged')
  if (receipt?.status !== 'applied') stop(`the page is down, but the record cannot say so: ${receipt?.status} on ${receipt?.field}. It reads live for good`)
  else {
    const after = await find('and now?', { query: 'wendell', inUse: true })
    say(`  recorded. Uses of Wendell still up: ${after.total}`)
  }

  // ---- Thursday
  await morning('2027-03-04T08:30:00Z')
  for (const [name, cutId] of Object.entries(cuts)) links[name] = await tool('placement.publish', { cutId, destination: 'Open weekend page, ' + name, controller: 'Priya Raman' })
  for (const { url } of Object.values(links)) assert.equal((await f.request(url)).status, 200)
  say(`THU  ${Object.keys(links).length} pieces live by 08:30, each opened once by a visitor (played)`)
  const cottages = await find('Holiday Cottages want to keep the dusk picture. Whose is it and may they?', { query: 'holidaycottages' })
  for (const { imported } of cottages.items) say(`  ${imported.sourceId}: ${imported.permission}. ${imported.evidence[0]?.terms}`)

  // ---- Friday
  await morning('2027-03-05T09:00:00Z')
  say('FRI  look-ups')
  for (const [question, payload] of [
    ['what was on the Black Friday page last year?', { query: 'black-friday' }],
    ['who said the thing about the hot tub, and may we print it again?', { query: 'hot tub' }],
    ['which hero is really on the home page?', { query: 'website', kind: 'creative', inUse: true }],
    ['the picture on the Lookout page, who took it?', { query: 'website lookout' }],
    ['what did Freya in Östersund say about delivery?', { query: 'ostersund' }],
    ['whom have we never asked?', { kind: 'customer', permission: 'unknown', asked: false, limit: 100 }],
  ]) {
    const { items } = await find(question, payload)
    for (const { imported, name } of items.slice(0, 3)) say(`  ${imported ? [imported.contributor?.name, imported.text, imported.sourceId, 'permission ' + imported.permission, ...imported.requests.map(item => 'asked here: ' + item.state), ...imported.uses.map(use => use.destination + ' ' + use.observedState)].filter(Boolean).join(' | ').slice(0, 260) : name}`)
  }
  // Senja's last export: another order, one new row. Only the new one is new.
  const [head, ...rows] = old('senja-export.csv').trimEnd().split(/\n(?=(?:[^"]*"[^"]*")*[^"]*$)/) // not inside a quote
  const newest = 'Edda Rasmussen-Pike,edda@rasmussenpike.example,,Fell runner,"The kettle is jealous.",5,2027-03-04T21:00:00+00:00,drift,text,true,,,,'
  const last = { product: 'senja', sourceSet: 'fennmoor-senja', asOf: '2027-03-05T10:00:00Z', csv: [head, newest, ...rows.reverse()].join('\r\n'), columns: batches.at(-1).columns }
  if (!derivesIds) last.items = [{ csvRow: 1, sourceId: 'senja-edda' }, ...batches.at(-1).items.map(({ sourceId, csvRow }) => ({ sourceId, csvRow: rows.length + 2 - csvRow }))]
  say("  Senja's last export before the account closes: " + words(tally([await tool('import.apply', last)])))
  const states = {}
  for (const [email, { requestId }] of Object.entries(requests)) states[email] = (await tool('proof.request.status', { requestId })).state
  say('  requests: ' + words(Object.values(states).reduce((sum, state) => ({ ...sum, [state]: (sum[state] ?? 0) + 1 }), {})))
}

// The auditor (played by this script, outside the agent): every old record against what is stored.
async function audit() {
  const { results } = await f.storage().prepare('SELECT body FROM studio_import').all()
  const kept = results.map(row => JSON.parse(row.body)), texts = new Set(kept.map(({ source }) => source.text))
  const hashes = new Set(kept.map(({ source }) => source.original?.sha256))
  const files = folder.filter(({ path }) => typeOf(path) && !path.startsWith('Old laptop'))
  const lost = files.filter(({ bytes }) => bytes.length && !hashes.has(sha256(bytes))).map(({ path }) => path)
  const lostQuotes = quotes.filter(row => row.text && !texts.has(row.text)).map(row => row.customer_name)
  say(`AUDIT  ${kept.length} records. Quotes missing or changed: ${lostQuotes.length} ${lostQuotes.join(', ')}. Pictures and films whose exact bytes are not here: ${lost.length} (${lost.join(', ')}). Not a type it can hold: ${refusedHere.length}`)
}

try { await move(); await week(); await audit() }
catch (error) { process.exitCode = 1; console.error('STOPPED: ' + error.stack.split('\n').slice(0, 4).join('\n')) }
finally {
  for (const work of cleanup) await work()
  const { stops, ...counts } = count
  console.log(`\n${JSON.stringify(counts)}\n${stops.length} stops:\n${stops.map(line => '- ' + line).join('\n')}\nTrace, pictures and report: ${out}`)
  writeFileSync(join(out, 'report.txt'), lines.join('\n') + '\n\n' + JSON.stringify(count, null, 1) + '\n')
}
