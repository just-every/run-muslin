// node folder.mjs preview|apply KEY [ASOF]   The shared folder. Also writes for-greta/made-by-us-*.json.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { load } from './csv.mjs'
import { call, desk, file, now, sha } from './lib.mjs'
import { picture } from './observe.mjs'
import { calder, carlaPicture, formAnswer, mailed, mailPaths, mails, usesOf } from './evidence.mjs'

const [, , mode, key, at] = process.argv, asOf = at ?? now(), root = desk + 'files/shared-folder/'
const list = folder => readdirSync(root + folder).map(name => folder + '/' + name).sort()
const tool = { pan: 'black pan', pin: 'rolling pin', brush: 'brush with a wooden handle', board: 'chopping board', grater: 'grater', knife: 'kitchen knife' }
const title = (what, person, extra = '') => `${person ? person + ' with a ' : ''}${tool[what]} on the kitchen counter, window behind${extra}`.replace(/^./, c => c.toUpperCase())
const titles = {}
const DSC = ['pan', 'pin', 'brush'], IMG = ['board', 'grater', 'knife']
list('Workshop 2026').forEach(path => {
  const n = +/_(\d+)/.exec(path)[1], dsc = path.includes('DSC'), i = (n - (dsc ? 4001 : 4002)) / 2, person = dsc ? i % 9 === 4 : i % 9 === 8
  titles[path] = title((dsc ? DSC : IMG)[i % 3], person && 'A person', ', workshop 2026')
})
'pin grater brush knife pan board pin grater brush knife pan board pin grater brush knife pan board pin grater'.split(' ')
  .forEach((what, i) => { titles[`Calder shoot/ST_0${String(i + 1).padStart(2, '0')}.jpg`] = title(what, i % 4 === 3 && 'A person', ', photo by R. Calder') })
const loose = { 'final (1)': 'pin', 'final (13)': 'pin', 'final (5)': 'pan', 'final (9)': 'brush p', 'image (12)': 'board p', 'image (4)': 'knife', 'image (8)': 'grater', 'kitchen (10)': 'knife', 'kitchen (14)': 'grater', 'kitchen (2)': 'grater', 'kitchen (6)': 'board p', 'new (11)': 'pan', 'new (3)': 'brush p', 'new (7)': 'pin' }
for (const [name, what] of Object.entries(loose)) titles[`Unsorted/${name}.jpg`] = title(what.split(' ')[0], what.endsWith(' p') && 'A person', ', nobody knows who took it')
const sent = { '01-18': 'knife', '01-26': 'board', '01-34': 'grater', '01-42': 'knife', '03-12': 'knife', '03-20': 'board', '03-28': 'grater', '03-36': 'knife', '05-14': 'board', '05-22': 'grater', '05-30': 'knife', '05-38': 'board', '07-16': 'grater', '07-24': 'knife', '07-32': 'board', '07-40': 'grater' }
for (const [day, what] of Object.entries(sent)) titles[`Customers/WhatsApp Image 2026-${day}.jpg`] = title(what, false, ', sent by a customer')
const photo = { '02-11': 'brush', '02-19': 'pan', '02-27': 'pin', '02-35': 'brush', '04-13': 'pan', '04-21': 'pin', '04-29': 'brush', '04-37': 'pan', '06-15': 'pin', '06-23': 'brush', '06-31': 'pan', '06-39': 'pin', '08-17': 'brush', '08-25': 'pan', '08-33': 'pin', '08-41': 'brush' }
for (const [day, what] of Object.entries(photo)) titles[`Customers/photo ${day}.jpg`] = title(what, day === '02-27' ? 'A person and a child' : 'A person', ', sent by a customer')
const named = { 'carla mushrooms': ['Carla Mendes', 'Carla Mendes and a child with the mushroom brush'], 'hanne pastry': ['Hanne Skov', 'Hanne Skov with the rolling pin'], 'ingrid bench': ['Ingrid Solberg', 'Ingrid Solberg at her bench'], 'owen santoku': ['Owen Tranter', 'Owen Tranter with the santoku'] }
const canva = { Newsletter: ['pan', 'grater', 'pan', 'grater'], 'Shelf card': ['board', 'brush', 'board', 'brush'], 'Spring sale': ['pin', 'knife', 'pin', 'knife'] }

const rows = load(desk + 'files/senja/senja-export-2027-01-14.csv')
const calderMail = mails.find(m => m.name === 'R. Calder'), text = m => ({ path: m.path, mimeType: 'text/plain', base64: Buffer.from(m.text).toString('base64') })
const paths = ['Calder shoot', 'Customers', 'Unsorted', 'Workshop 2026'].flatMap(list)
const digest = Object.fromEntries(paths.map(path => [path, sha(readFileSync(root + path))]))
const calders = new Set(paths.filter(p => p.startsWith('Calder')).map(p => digest[p])), foreign = new Set(paths.filter(p => !p.startsWith('Workshop')).map(p => digest[p]))
const items = [], files = new Map()
for (const path of paths) {
  const original = file(path, root + path, 'image/jpeg'), item = { sourceId: path, title: titles[path], media: { path } }
  files.set(path, original)
  if (calders.has(digest[path])) item.permissions = calder()
  if (path.startsWith('Customers/')) {
    const known = named[path.slice(10, -4)]
    if (known) {
      const row = rows.find(r => r.customer_name === known[0])
      item.title = known[1]; item.contributor = { name: row.customer_name, email: row.customer_email }
      item.permissions = [...formAnswer(row), ...mailed(row)].filter(p => p.subject !== 'text' || row.customer_name === 'Owen Tranter').map(p => ({ ...p, subject: 'original' }))
      if (known[0] === 'Carla Mendes') item.permissions.push({ ...carlaPicture() })
      const uses = usesOf(row).filter(use => ['place-01', 'place-04', 'place-10', 'place-17'].includes(use.id))
      item.uses = uses.map(use => ({ id: use.id, destination: use.destination + ', picture', observedState: picture(use.id, known[0].split(' ')[0].toLowerCase() + '.jpg'), observedAt: asOf }))
      if (!item.permissions.length) delete item.permissions
    } else item.contributor = { role: 'A customer, name not known' }
  }
  for (const p of item.permissions ?? []) p.sourceSha256 = original.sha256
  const attachments = mailPaths(item.permissions ?? [])
  if (attachments.length) { item.attachments = attachments; for (const one of attachments) files.set(one, text(mails.find(m => m.path === one))) }
  if (!item.title) throw Error('no title for ' + path)
  items.push(item)
}
const designs = Object.keys(canva).flatMap(name => list('Canva/' + name)).map(path => { const [, name, n] = path.split('/'); return { path, title: `${name} ${parseInt(n)}: ${tool[canva[name][parseInt(n) - 1]]}, Canva design` } })
const batches = [
  { product: 'media-library', sourceSet: 'drive', asOf, items, files: [...files.values()] },
  { product: 'canva', sourceSet: 'canva', asOf, items: designs.map(d => ({ sourceId: d.path, title: d.title, media: { path: d.path } })), files: designs.map(d => file(d.path, root + d.path, 'image/png')) },
]
// Small copies of what is too large or of a kind Muslin does not take. The originals stay in the folder.
if (existsSync(desk + 'converted/felix-smaller.mp4')) batches.push({ product: 'media-library', sourceSet: 'converted', asOf,
  items: [{ sourceId: 'films/felix-smaller.mp4', title: 'Felix Arnaud talks about the palette knife. Smaller copy: the original felix.mp4 has 12 MB and stays in the folder', media: { path: 'films/felix-smaller.mp4' },
    contributor: { name: 'Felix Arnaud', email: 'felix.arnaud@mail.example.com' }, attachments: ['mails/2026-10-04 Felix Arnaud.txt'],
    permissions: mailed({ customer_email: 'felix.arnaud@mail.example.com' }).filter(p => p.subject === 'original').map(p => ({ ...p, sourceSha256: sha(readFileSync(desk + 'converted/felix-smaller.mp4')) })) }],
  files: [file('films/felix-smaller.mp4', desk + 'converted/felix-smaller.mp4', 'video/mp4'), text(mails.find(m => m.name === 'Felix Arnaud'))] })

const statement = 'Greta Holm, "who made what.txt" in the shared folder: Workshop 2026, Canva, From phone: made by us (Mira, Jonas, Greta).'
const ours = paths.filter(p => p.startsWith('Workshop') && !foreign.has(digest[p])), doubtful = paths.filter(p => p.startsWith('Workshop') && foreign.has(digest[p]))
writeFileSync(desk + 'for-greta/made-by-us-workshop.json', JSON.stringify({ product: 'media-library', sourceSet: 'drive', rightsRef: statement, sourceIds: ours }, null, 1))
writeFileSync(desk + 'for-greta/made-by-us-canva.json', JSON.stringify({ product: 'canva', sourceSet: 'canva', rightsRef: statement, sourceIds: designs.map(d => d.path) }, null, 1))
console.log({ asOf, workshopOurs: ours.length, doubtful: doubtful.map(p => p + ' = ' + paths.find(o => !o.startsWith('Workshop') && digest[o] === digest[p])) })
for (const batch of batches) {
  const { answer, file: saved, isError } = await call('import.' + mode, batch, `${key}-${batch.sourceSet}`)
  console.log(batch.sourceSet, batch.items.length, isError ? 'ERROR ' + JSON.stringify(answer).slice(0, 1500) : 'ok', saved)
}
