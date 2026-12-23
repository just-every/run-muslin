// node senja.mjs EXPORT.csv preview|apply KEY [ASOF]   The Senja export with films, pictures, mails and places.
import { existsSync, readFileSync } from 'node:fs'
import { load } from './csv.mjs'
import { call, desk, file, now } from './lib.mjs'
import { state } from './observe.mjs'
import { formAnswer, mailed, mailPaths, mails, usesOf, wall } from './evidence.mjs'

const [, , path, mode, key, at] = process.argv, asOf = at ?? now()
const rows = load(path), seen = new Set(), items = [], files = new Map()
const SEEN = asOf // every place is opened by observe.mjs each time this runs
for (const row of rows) {
  const same = [row.customer_name, row.customer_email, row.submitted, row.text].join('|')
  if (seen.has(same)) { console.log('same row twice', row.row, row.customer_name) }
  seen.add(same)
  const permissions = [...formAnswer(row), ...mailed(row)], attachments = mailPaths(permissions), item = { csvRow: row.row }
  for (const one of attachments) files.set(one, { path: one, mimeType: 'text/plain', base64: Buffer.from(mails.find(m => m.path === one).text).toString('base64') })
  const picture = row.images && decodeURIComponent(row.images.split('/').pop())
  if (picture && existsSync(desk + 'files/shared-folder/Customers/' + picture)) { attachments.push('pictures/' + picture); files.set(picture, file('pictures/' + picture, desk + 'files/shared-folder/Customers/' + picture, 'image/jpeg')) }
  const film = row.video_mp4_url && row.video_mp4_url.split('/').pop().split('?')[0]
  if (film && existsSync(desk + 'files/senja/films/' + film) && film !== 'felix.mp4') {
    const one = file('films/' + film, desk + 'files/senja/films/' + film, 'video/mp4')
    item.media = { path: one.path }; files.set(film, one)
    for (const p of permissions) if (p.subject === 'original') p.sourceSha256 = one.sha256
  }
  const uses = [...usesOf(row), ...(row.approved === 'true' ? wall : [])].filter(use => use.id !== 'place-18' || state(use.id, row) === 'live' || !(row.submitted > '2027-01-12' || row.text.includes('Two years on')))
  if (permissions.length) item.permissions = permissions
  if (attachments.length) item.attachments = attachments
  if (uses.length) item.uses = uses.map(use => ({ ...use, observedState: state(use.id, row), observedAt: SEEN }))
  if (Object.keys(item).length > 1) items.push(item)
}
const payload = { product: 'senja', sourceSet: 'senja', asOf, csv: readFileSync(path, 'utf8'), items, files: [...files.values()],
  columns: { consentChoice: 'may_we_show_it', sourceDate: 'submitted', mediaUrl: 'video_mp4_url', role: 'customer_tagline', name: 'customer_name', email: 'customer_email', text: 'text', title: 'headline' } }
console.log({ asOf, rows: rows.length, items: items.length, files: files.size, bytes: payload.files.reduce((sum, f) => sum + f.base64.length * 3 / 4, 0) | 0 })
const { answer, file: saved, isError } = await call('import.' + mode, payload, key)
console.log(isError ? 'ERROR' : 'ok', saved)
const brief = value => JSON.stringify(value, (k, v) => Array.isArray(v) && v.length > 6 ? [...v.slice(0, 6), `… ${v.length} in all`] : v, 1)
