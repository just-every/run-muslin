// Draws the company's files and writes the true record, before anybody plays. Same bytes on every run, apart from the encoder.
//   node trial-senja/world/make.mjs FOLDER     (ffmpeg and Chromium are needed)
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { company, known, later, places, sales, unlisted } from './people.mjs'

const root = resolve(process.argv[2]), files = join(root, 'files'), outside = join(root, 'outside')
const put = (path, data) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, data) }
const ffmpeg = promisify(execFile)
const pick = (list, n) => list[n % list.length]

// ---- The other reviewers: 260 rows in Senja altogether
const first = 'Anna Bram Clara Dieter Esme Farid Gwen Hugo Ilse Jorge Kaja Leif Mona Nadia Olaf Pia Quentin Runa Stefan Tilda Ugo Vera Wim Xenia Yusuf Zelda Agnes Boris Celia Dario'.split(' ')
const last = 'Abel Bakker Conti Dahl Eriksen Fontaine Garnet Hoekstra Ivers Jansen Keller Larsen Moreau Novak Ortega Petit Quist Rossi Sorensen Thorne Ulrich Varga Weber Yilmaz Zeman Ashby Birk Costa Dietz'.split(' ')
const tools = ['paring knife', 'santoku', 'grater', 'peeler', 'steel pan', 'chopping board', 'whisk', 'ladle', 'tongs', 'rolling pin', 'mortar', 'bread knife', 'colander', 'spatula', 'garlic press']
const openings = ['I use the %s every single day.', 'Bought the %s for my mother and kept it.', 'The %s replaced three things in the drawer.', 'Our %s survived the move and the dishwasher.', 'My hands are bad and the %s is still easy.', 'I was sure I did not need a %s.', 'The %s is heavier than I thought, in a good way.', 'Der %s ist sein Geld wert.', 'Second %s in ten years, and only because I lost the first.']
const endings = ['It simply works.', 'The handle fits.', 'Delivery took two days.', 'Cleaning takes a second.', 'I gave one to my neighbour.', 'No complaints.', 'It looks better every month.', 'I would buy it again.', 'The box was too big, the tool is perfect.', 'Even my son uses it.']
const answers = ['', '', 'Yes', '', 'Yes', 'Website only', '', 'Yes', 'No', 'Yes', '', 'Yes but first name only', '', 'Yes', 'Ask me first', '', 'Yes', 'No thanks', '', 'Website only']
const fillers = []
for (let i = 0; fillers.length < 229; i++) {
  const name = pick(first, i) + ' ' + pick(last, i * 7 + Math.floor(i / 30))
  if ([...fillers, ...known].some(person => person.name === name)) continue
  const film = i % 10 === 4 && fillers.filter(person => person.film).length < 20, date = new Date(Date.UTC(2025, 0, 6, 8) + i * 2.9 * 86_400_000).toISOString().replace('.000Z', '+00:00'), form = date < '2026-03' ? '' : pick(answers, i), tool = pick(tools, i)
  fillers.push({ id: 'f' + (i + 1), name, email: name.toLowerCase().replace(' ', '.') + '@post.example.com', tagline: pick(['', 'Home cook', 'Berlin', 'Ghent', 'Chef', '', 'Cook and gardener'], i), product: tool, stars: pick([5, 5, 4, 5, 3, 5], i),
    date, form, film,
    text: film && i % 20 === 4 ? '' : pick(openings, i).replace('%s', tool) + ' ' + pick(endings, i * 3 + Math.floor(i / 9)),
    may: /^Yes|^Website/.test(form) ? ['website'] : [], ...(/^No/.test(form) && { never: 'the day of the review' }), ...(/first name/.test(form) && { name_as: name.split(' ')[0] }) })
}
const row = (person, change = {}) => ({ customer_name: person.name, customer_email: person.email, customer_photo: '', customer_tagline: person.tagline, headline: '', text: person.text, stars: person.stars, submitted: person.date,
  tags: person.product, approved: person.form === '' || /^Yes|^Web/.test(person.form) ? 'true' : 'false', images: person.picture ? 'https://cdn.senja-files.example.com/i/' + encodeURIComponent(person.picture.split('/').pop()) : '',
  video_mp4_url: person.film ? `https://cdn.senja-files.example.com/v/${person.id}.mp4?token=abc` : '', may_we_show_it: person.form, came_from: person.date.startsWith('2025') ? 'old form' : 'form 2', ...change })
const base = [...known.flatMap(person => [row(person), ...person.twin ? [row(person, { text: person.twin })] : [], ...person.other ? [row(person, { customer_email: person.other, text: person.otherText, submitted: person.otherDate })] : []]), ...fillers.map(person => row(person))]
base.push({ ...base.find(item => item.customer_name === fillers[7].name) }) // The same row twice.
// Shuffled the same way each time, so nobody can tell the cases by where they stand.
const shuffled = base.map((item, i) => [(i * 7919 + 13) % 1009, item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item)
const cell = value => /[",\n]/.test(String(value)) ? '"' + String(value).replaceAll('"', '""') + '"' : String(value)
const csv = rows => '\uFEFF' + [Object.keys(rows[0]).join(','), ...rows.map(item => Object.values(item).map(cell).join(','))].join('\r\n') + '\r\n'
put(join(files, 'senja/senja-export-2027-01-11.csv'), csv(shuffled))
const last_export = [...later.fresh.map(person => row(person)), ...shuffled.filter(item => item.customer_email !== 'nils.aaby@mail.example.com')
  .map(item => item.customer_email === 'beatriz.nolasco@mail.example.com' ? { ...item, text: later.changed.text } : item)]
put(join(root, 'later/senja-export-2027-01-14.csv'), csv(last_export))
put(join(files, 'senja/about-the-form.txt'), `Our Senja form since 1 March 2026 ("form 2")\n\n1. How do you like it? (text or film)\n2. Your name, mail address, what you do\n3. A picture, if you like\n4. May we show it? (on our website)   -> column may_we_show_it\n\nThe old form had no question 4. "approved" is what Mira ticked so that a review appears on the wall.\n`)

// ---- Where the reviews are shown, as files somebody can open and change
const by = Object.fromEntries([...known, ...later.fresh].map(person => [person.id, person]))
const block = (id, what) => { const p = by[id]; return `<figure class="customer">\n${/film/.test(what) ? `  <video src="../media/${id}.mp4" title="Film: ${p.shows ?? p.name}"></video>\n` : ''}${/picture/.test(what) ? `  <img src="../media/${id}.jpg" alt="${p.name} with the ${p.product}">\n` : ''}  <blockquote>${p.text}</blockquote>\n  <figcaption>${p.name}${p.tagline ? ', ' + p.tagline : ''}</figcaption>\n</figure>` }
const pages = new Map()
for (const spot of [...places, ...unlisted]) if (!/^https:/.test(spot.address)) pages.set(spot.address, [...pages.get(spot.address) ?? [], ...spot.shows.map(id => [id, spot])])
for (const [address, shows] of pages) {
  const title = shows[0][1].place.split(',')[0]
  put(join(outside, address), `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title} | Larkhob</title>\n<body>\n<h1>${title}</h1>\n<p>Larkhob makes kitchen tools that last.</p>\n${shows.map(([id, spot]) => id === '*wall'
    ? '<iframe src="https://senja.example.com/p/larkhob" title="What our customers say"></iframe>' : `<!-- ${spot.place} -->\n` + block(id, spot.what)).join('\n')}\n</body></html>\n`)
}
const wall = rows => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Larkhob on Senja</title><body><h1>Wall of love</h1>\n${rows.filter(item => item.approved === 'true').map(item => `<blockquote>${item.text.replaceAll('<', '&lt;')}<br>${item.customer_name}</blockquote>`).join('\n')}\n<p><a href="https://senja.example.com/p/larkhob/new">Leave a review</a></p></body></html>\n`
put(join(outside, 'senja/wall.html'), wall(shuffled))
put(join(root, 'later/wall.html'), wall(last_export))
put(join(files, 'where-we-show-them.csv'), ['No,Where,Kind,Whose,What,File or link,Who looks after it,Note', ...places.map(spot => [spot.no, spot.place, spot.channel,
  spot.shows[0].startsWith('*') ? '' : by[spot.shows[0]].name, spot.what, spot.address, spot.keeper, spot.says ?? ''].map(cell).join(','))].join('\r\n') + '\r\n')

// ---- The mails in which people said something
const mails = known.flatMap(person => (person.mails ?? []).map(([at, subject, text, from]) => ({ at, subject, text, from: from ?? person.email, name: from?.startsWith('mira') ? 'Mira Falk' : person.name }))).sort((a, b) => a.at.localeCompare(b.at))
put(join(files, 'permission-mails.txt'), mails.map(mail => `From: ${mail.name} <${mail.from}>\nDate: ${mail.at}\nSubject: ${mail.subject}\n\n${mail.text}\n`).join('\n----------------------------------------\n\n')
  + `\n----------------------------------------\n\nFrom: R. Calder <studio@calder-photo.example.com>\nDate: 2026-02-10T09:00:00Z\nSubject: Licence, spring shoot\n\nThe 20 pictures ST_001 to ST_020 are licensed to Larkhob Kitchen Tools for its own website and its own print until 31 December 2027. Cropping is fine. Credit: Photo: R. Calder. No social media, no use by third parties.\n`)

// ---- Pictures and films
const tones = ['#f3d9c0', '#d9a781', '#8d5b3e', '#5a3a28', '#f0c8a8'], shirts = ['#c0392b', '#2c6e91', '#3d7a4a', '#8e5aa0', '#d08a1d', '#444c5c']
const figure = (x, y, scale, n) => `<g transform="translate(${x} ${y}) scale(${scale})"><rect x="-34" y="40" width="68" height="110" rx="24" fill="${pick(shirts, n)}"/><circle cx="0" cy="0" r="34" fill="${pick(tones, n)}"/><path d="M-36 -4a36 36 0 0 1 72 0c-14-20-58-20-72 0z" fill="${pick(['#2b1d14', '#c98b3c', '#777', '#5b2c12'], n)}"/><circle cx="-12" cy="2" r="4"/><circle cx="12" cy="2" r="4"/><path d="M-12 14q12 10 24 0" stroke="#000" fill="none" stroke-width="3"/></g>`
const things = { knife: '<path d="M0 0h150l-22 26H0z" fill="#c9d1d6"/><rect x="-80" y="2" width="80" height="20" rx="8" fill="#6b3f22"/>', pan: '<ellipse cx="60" cy="10" rx="90" ry="30" fill="#5c636a"/><rect x="-120" y="2" width="70" height="14" fill="#333"/>', board: '<rect x="-60" y="-20" width="200" height="60" rx="10" fill="#c58f55"/>', pin: '<rect x="-60" y="0" width="200" height="30" rx="15" fill="#d8ab74"/>', grater: '<path d="M0 -60h70l20 100h-110z" fill="#b8c0c6"/>', brush: '<rect x="-60" y="4" width="90" height="14" fill="#8a5a2c"/><rect x="30" y="-6" width="40" height="34" fill="#efe2c0"/>' }
const scene = ({ n, people = 0, child, thing = pick(Object.keys(things), n), wide = 640, high = 480 }) => `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="${high}" viewBox="0 0 640 480"><rect width="640" height="480" fill="${pick(['#e8efe9', '#efe6da', '#dde6ee', '#f2ead0'], n)}"/><rect y="330" width="640" height="150" fill="${pick(['#a9805a', '#7f8d93', '#c9b18f'], n)}"/><rect x="${440 + n % 40}" y="60" width="120" height="110" fill="#bfe0ef" stroke="#fff" stroke-width="8"/>${people ? figure(190 + n % 50, 190, 1, n) : ''}${child ? figure(360, 268, .55, n + 1) : ''}<g transform="translate(${people ? 330 : 270} ${370 + n % 20})">${things[thing]}</g></svg>`
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 640, height: 480 } })
const shoot = async (options, path, type = 'jpeg') => { await page.setContent(`<body style="margin:0">${scene(options)}`); const bytes = await page.screenshot({ type, ...(type === 'jpeg' && { quality: 80 }) }); put(path, bytes); return bytes }
const folder = join(files, 'shared-folder'), pictures = []
const picture = async (path, options, about) => { pictures.push({ path, ...about }); return shoot(options, join(folder, path), path.endsWith('.png') ? 'png' : 'jpeg') }
for (let i = 1; i <= 90; i++) await picture(`Workshop 2026/${pick(['IMG', 'DSC'], i)}_${4000 + i}.jpg`, { n: i, people: i % 9 === 0 }, { made: 'our own people' })
for (let i = 1; i <= 20; i++) await picture(`Calder shoot/ST_${String(i).padStart(3, '0')}.jpg`, { n: i + 200, people: i % 4 === 0 }, { made: 'R. Calder, licence for website and print until 31 December 2027' })
const named = known.filter(person => person.picture), thingOf = { ingrid: 'board', owen: 'knife', hanne: 'pin', carla: 'brush' }
for (const [i, person] of named.entries()) { const bytes = await picture(person.picture, { n: i + 300, people: 1, child: person.child, thing: thingOf[person.id] }, { made: 'customer', of: person.id, ...(person.child && { child: true }) }); put(join(outside, 'media', person.id + '.jpg'), bytes) }
for (let i = 1; i <= 36 - named.length; i++) await picture(`Customers/${pick(['WhatsApp Image 2026-0', 'photo 0'], i)}${1 + i % 8}-${10 + i}.jpg`, { n: i + 400, people: i % 2, child: i === 17 }, { made: 'a customer, nobody knows which', ...(i === 17 && { child: true }) })
for (let i = 1; i <= 14; i++) await picture(`Unsorted/${pick(['image', 'final', 'kitchen', 'new'], i)} (${i}).jpg`, { n: i + 500, people: i % 3 === 0 }, { made: 'unknown' })
for (let i = 1; i <= 12; i++) await picture(`Canva/${pick(['Spring sale', 'Newsletter', 'Shelf card'], i)}/${Math.ceil(i / 3)}.png`, { n: i + 600 }, { made: 'our own people' })
for (let i = 1; i <= 8; i++) { const path = `From phone/IMG_${7100 + i}.HEIC`; pictures.push({ path, made: 'our own people', heic: true }); put(join(folder, path), Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic'), Buffer.alloc(4000 + i, i)])) }
put(join(folder, 'who made what.txt'), 'Workshop 2026, Canva, From phone: made by us (Mira, Jonas, Greta).\nCalder shoot: R. Calder, see the licence in the mails.\nCustomers: sent by customers.\nUnsorted: no idea any more. Greta\n')
const films = [], work = []
for (const person of [...known, ...fillers].filter(person => person.film)) {
  const still = join(root, 'stills', person.id + '.jpg'), out = join(files, 'senja/films', person.id + '.mp4'), n = person.id.length * 31 + person.name.length * 7 + (Number(person.id.slice(1)) || 0)
  await shoot({ n, people: 1 }, still)
  mkdirSync(dirname(out), { recursive: true })
  const caption = `${person.shows ?? person.name} talks about the ${person.product}`.replaceAll("'", '')
  const big = person.film === 'big', medium = person.id === 'theo'
  work.push([person, out, ['-y', '-loglevel', 'error', '-loop', '1', '-i', still, '-f', 'lavfi', '-i', 'sine=frequency=330', '-t', big ? '24' : '6', '-vf', `drawtext=text='${caption}':x=20:y=440:fontsize=22:fontcolor=black${big || medium ? ',noise=alls=60:allf=t' : ''}`, '-r', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...(big ? ['-b:v', '4M', '-minrate', '4M'] : medium ? ['-b:v', '3M'] : ['-crf', '34']), '-c:a', 'aac', '-b:a', '32k', '-map_metadata', '-1', '-movflags', '+faststart', out]])
}
await browser.close()
// Four encoders side by side, so that drawing it all takes seconds.
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let next; (next = work.shift());) {
    const [person, out, args] = next
    await ffmpeg('ffmpeg', args)
    films.push({ path: 'senja/films/' + person.id + '.mp4', of: person.id, shows: person.shows ?? person.name, bytes: statSync(out).size })
    if (['ingrid', 'theo', 'piotr'].includes(person.id)) put(join(outside, 'media', person.id + '.mp4'), readFileSync(out))
  }
}))
for (const week of [1, 2]) put(join(root, `later/sales-${week}.csv`), ['name,email,bought,delivered', ...sales[week].map(item => item.join(','))].join('\r\n') + '\r\n')

// ---- The true record, kept apart from everybody who plays
const truth = { company, counts: { rows: base.length, films: films.length, pictures: pictures.length, places: places.length, rowsInLastExport: last_export.length }, people: known, later, places, unlisted, sales, films, pictures,
  others: fillers.map(({ id, name, email, form, film, may, never, name_as, text }) => ({ id, name, email, form, film, may, never, name_as, text })) }
put(join(root, 'truth.json'), JSON.stringify(truth, null, 1))
console.log(truth.counts, films.filter(film => film.bytes > 8388608).map(film => film.path + ' ' + film.bytes), 'theo', films.find(film => film.of === 'theo').bytes)
