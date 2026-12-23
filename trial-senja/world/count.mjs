// node count.mjs WORLD [WORLD]   Who is shown outside today against the true record, and what each world's store holds.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
const truth = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../true-record.json'), 'utf8'))
const find = (value, found = []) => { if (value && typeof value === 'object') { if (value.name && value.email !== undefined && Array.isArray(value.may)) found.push(value); for (const part of Object.values(value)) find(part, found) } return found }
const people = new Map(find(truth).map(person => [person.name, person])), stores = []
for (const world of process.argv.slice(2)) {
  const shown = []
  for (const folder of ['website', 'mail-footers', 'print', 'senja', 'social']) {
    let files = []; try { files = readdirSync(join(world, 'outside', folder)) } catch {}
    for (const file of files) {
      const html = readFileSync(join(world, 'outside', folder, file), 'utf8'), channel = { 'mail-footers': 'email', senja: 'website' }[folder] ?? folder
      for (const [, one] of html.matchAll(/(?:<figcaption>|<br>)([^<]+)/g)) shown.push({ place: folder + '/' + file, channel, name: one.split(',')[0] })
    }
  }
  const wrong = shown.flatMap(one => { const person = people.get(one.name); return !person ? [{ ...one, why: 'name not in the record as written' }] : person.never ? [{ ...one, why: 'said no' }] : !person.may.includes(one.channel) ? [{ ...one, why: 'may: ' + person.may.join(', ') }] : [] })
  console.log(world, 'people in the record', people.size, 'shown', shown.length, 'to check', JSON.stringify(wrong, null, 1))
  const walk = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(folder, entry.name)) : /\.sqlite$/.test(entry.name) ? [join(folder, entry.name)] : [])
  for (const path of walk(join(world, 'store'))) {
    const db = new DatabaseSync(path)
    try {
      const rows = db.prepare('SELECT id,body FROM studio_import').all(), one = sql => db.prepare(sql).get().n
      stores.push(new Map(rows.map(row => { const { source, permissions } = JSON.parse(row.body); return [row.id, JSON.stringify([source.source.sourceSet, source.contributor?.name, source.text, permissions.map(entry => [entry.sourceId, entry.version, entry.decision]).sort(), (source.uses ?? []).map(use => [use.id, use.observedState]).sort()])] })))
      console.log({ records: rows.length, requests: one('SELECT count(*) AS n FROM proof_requests'), sent: one('SELECT count(*) AS n FROM proof_transport'), answers: one('SELECT count(*) AS n FROM proof_answers'), vouched: one("SELECT count(*) AS n FROM studio_library_assets WHERE origin='company'") })
    } catch (error) { if (!/no such table/.test(error.message)) throw error }
  }
}
if (stores.length === 2) for (const [from, to, label] of [[stores[0], stores[1], 'only or different in the first'], [stores[1], stores[0], 'only or different in the second']])
  console.log(label, [...from].filter(([id, body]) => to.get(id) !== body).map(([id, body]) => id.slice(0, 12) + ' ' + body.slice(0, 260)))
