// Draws the 400 files of the invented company's shared folder, the same bytes on every run.
// Nothing here is a real person, place or photograph.
import { createHash } from 'node:crypto'
import { encode as jpeg } from 'jpeg-js'
import { PNG } from 'pngjs'

const colours = { sky: [186, 214, 230], dusk: [92, 84, 120], grass: [122, 160, 96], snow: [236, 240, 244], lake: [74, 128, 158],
  wood: [150, 98, 58], roof: [60, 48, 44], red: [196, 40, 44], blue: [44, 74, 150], skin: [214, 170, 140], dog: [90, 64, 40], sun: [250, 214, 110], cream: [246, 240, 226] }

/** A drawn scene. `seen` is what a person looking at it would say. */
export function scene({ width = 480, height = 320, ground = 'grass', sky = 'sky', lake, sauna = 'barrel', jacket, dog, steam, light = 0, x = 0 }) {
  const data = Buffer.alloc(width * height * 4, 255)
  const box = (l, t, w, h, colour, round) => {
    for (let py = Math.max(0, Math.floor(t * height)); py < Math.min(height, (t + h) * height); py++) for (let px = Math.max(0, Math.floor(l * width)); px < Math.min(width, (l + w) * width); px++) {
      if (round && ((px / width - l - w / 2) / (w / 2)) ** 2 + ((py / height - t - h / 2) / (h / 2)) ** 2 > 1) continue
      const at = (py * width + px) * 4
      colours[colour].forEach((value, i) => { data[at + i] = Math.max(0, Math.min(255, value + light)) })
    }
  }
  box(0, 0, 1, .55, sky); box(.8 - x / 2, .08, .08, .12, 'sun', true); box(0, .55, 1, .45, ground)
  if (lake) box(0, .55, 1, .16, 'lake')
  if (sauna === 'barrel') { box(.3 + x, .36, .36, .36, 'wood', true); box(.44 + x, .5, .08, .2, 'roof') }
  if (sauna === 'cabin') { box(.3 + x, .4, .34, .32, 'wood'); box(.27 + x, .34, .4, .07, 'roof'); box(.5 + x, .5, .08, .22, 'cream') }
  if (steam) for (let i = 0; i < 4; i++) box(.55 + x + i * .03, .26 - i * .06, .07, .07, 'cream', true)
  if (jacket) { box(.17 + x, .6, .07, .18, jacket); box(.18 + x, .52, .05, .08, 'skin', true) }
  if (dog) { box(.08 + x, .76, .08, .06, 'dog'); box(.06 + x, .72, .04, .06, 'dog', true) }
  return { width, height, data }
}
const asJpeg = (options, quality = 82) => jpeg(scene(options), quality).data
const asPng = options => { const { width, height, data } = scene(options), png = new PNG({ width, height }); png.data = data; return PNG.sync.write(png) }
// A camera original carries far more than its picture. Comment segments make a valid file of that size.
function padded(bytes, size) {
  const parts = [bytes.subarray(0, 2)]
  for (let left = size - bytes.length; left > 0; left -= 65000) {
    const length = Math.max(4, Math.min(65000, left)), segment = Buffer.alloc(length, 32)
    segment.writeUInt16BE(0xfffe, 0); segment.writeUInt16BE(length - 2, 2); parts.push(segment)
  }
  return Buffer.concat([...parts, bytes.subarray(2)])
}

// One second of black video, 16×16, made for these tests. A number in a free box makes each clip its own file.
const clip = Buffer.from('AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAA1xtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACh3RyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAEAAAABAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAf9tZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAEAAAABAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAGqbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABanN0YmwAAADqc3RzZAAAAAAAAAABAAAA2m1wNHYAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAEAAQAEgAAABIAAAAAAAAAAETTGF2YzYxLjE5LjEwMSBtcGVnNAAAAAAAAAAAAAAAAAAY//8AAABgZXNkcwAAAAADgICATwABAASAgIBBIBEAAAAAAw1AAAAAwAWAgIAvAAABsAEAAAG1iRMAAAEAAAABIADEjYgAFQCEAhRjAAABskxhdmM2MS4xOS4xMDEGgICAAQIAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAMNQAAAAMAAAAAYc3R0cwAAAAAAAAABAAAAAgAAIAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAABEAAAAHAAAAFHN0Y28AAAAAAAAAAQAAA4gAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYxLjcuMTAzAAAACGZyZWUAAAAgbWRhdAAAAbMAEAcAAAG2FgUYI9t+AAABtl8CNw==', 'base64')
function video(number, size = 0) {
  const tail = Buffer.alloc(Math.max(16, size - clip.length))
  tail.writeUInt32BE(tail.length, 0); tail.write('free', 4); tail.writeUInt32BE(number, 8)
  return Buffer.concat([clip, tail])
}

/** Every file as Google Drive's folder download unpacks it: relative path, bytes and the date Drive showed. */
export function sharedFolder() {
  const files = [], add = (path, bytes, modified, seen) => files.push({ path, bytes: Buffer.from(bytes), modified, seen })
  const day = (from, i) => new Date(Date.parse(from) + i * 7e6).toISOString().replace('.000Z', 'Z')
  const pick = (list, i) => list[i % list.length]
  // The open day last spring. One picture has a dog and a red jacket by the lake.
  for (let i = 0; i < 48; i++) {
    const one = i === 30, look = { ground: 'grass', lake: i % 3 === 0, sauna: pick(['barrel', 'cabin'], i), jacket: one ? 'red' : i % 5 === 1 ? 'blue' : undefined, dog: one || i % 11 === 4, steam: i % 4 === 0, light: i % 9 * 3 - 12, x: i % 7 * .02 }
    add(`Photos/2026-04 Spring open day/IMG_${4101 + i}.jpg`, asJpeg(look), day('2026-04-18T09:00:00Z', i),
      [look.sauna + ' sauna', look.lake && 'lake', look.jacket && 'person in a ' + look.jacket + ' jacket', look.dog && 'dog', look.steam && 'steam', 'grass'].filter(Boolean).join(', '))
  }
  for (let i = 0; i < 24; i++) add(`Photos/2026 vår Åre/bastu vid sjön (${i + 1}).jpg`, asJpeg({ ground: 'snow', lake: true, sauna: 'barrel', steam: i % 2, light: i * 2 - 20, x: i % 5 * .03 }), day('2026-03-28T08:00:00Z', i), 'barrel sauna, frozen lake, snow')
  for (let i = 0; i < 36; i++) add(`Photos/2025 autumn shoot (Brandreth)/FM25_${String(i + 1).padStart(3, '0')}.jpg`, asJpeg({ sky: 'dusk', sauna: pick(['cabin', 'barrel'], i), steam: true, light: i - 18, x: i % 6 * .025 }), day('2025-10-11T15:00:00Z', i), 'sauna at dusk, steam')
  for (let i = 0; i < 60; i++) add(`Tomek warsztat/zdjęcie (${i + 1}).jpg`, asJpeg({ width: 400, height: 300, ground: 'snow', sauna: pick(['barrel', 'cabin', 'none'], i), light: i - 30, x: i % 8 * .02 }), day('2025-06-02T06:30:00Z', i * 40), 'workshop')
  const campaigns = ['spring offer', 'open day', 'roamer hire', 'black friday', 'lookout launch', 'gift cards', 'trade show', 'summer sale', 'winter warmer', 'finance', 'partner', 'new colours']
  campaigns.forEach((name, i) => {
    const look = { width: 600, height: 340, sky: pick(['sky', 'dusk'], i), sauna: pick(['barrel', 'cabin'], i), jacket: pick([undefined, 'blue'], i), x: i * .01 }
    const final = asPng({ ...look, light: 9 })
    ;[['hero.png', asPng(look)], ['hero_v2.png', asPng({ ...look, light: 4 })], ['hero_final.png', asPng({ ...look, light: 6 })], ['hero_final_v3_NEW.png', final], ['hero_final_v3_NEW (1).png', final]]
      .forEach(([file, bytes], version) => add(`ADS/${name}/${file}`, bytes, day('2026-02-02T10:00:00Z', i * 60 + version * 5)))
  })
  // Canva names the pages of every download 1.png, 2.png and so on, so each folder repeats the same names.
  for (let design = 0; design < 10; design++) for (let page = 1; page <= 4; page++)
    add(`Canva exports/${pick(['Spring offer 2026', 'Open day poster', 'Price card', 'Instagram grid', 'Brochure', 'Story set', 'Trade show banner', 'Gift card', 'Quote cards', 'Untitled design'], design)}/${page}.png`,
      asPng({ width: 540, height: 540, sauna: pick(['barrel', 'cabin'], page), light: design * 3 + page, x: page * .02 }), day('2026-03-05T11:00:00Z', design * 20 + page))
  for (let i = 0; i < 8; i++) add(`Logos/${['logo', 'logo white', 'logo OLD do not use', 'logo_final', 'logo_final2', 'mark', 'mark small', 'favicon'][i]}.png`, asPng({ width: 200, height: 200, sauna: 'barrel', light: i * 5 }), day('2024-05-01T09:00:00Z', i))
  for (let i = 0; i < 22; i++) add(`WhatsApp/WhatsApp Image 2026-05-0${1 + i % 9} at 10.${String(10 + i)}.2${i % 10}.jpeg`, asJpeg({ width: 400, height: 300, sauna: 'cabin', jacket: pick(['blue', undefined], i), dog: i % 6 === 0, light: i - 11 }, 60), day('2026-05-01T10:00:00Z', i * 9))
  for (let i = 0; i < 18; i++) add(`Stories/story ${i + 1}${i % 4 ? '' : ' FINAL'}.png`, asPng({ width: 360, height: 640, sauna: pick(['barrel', 'cabin'], i), steam: i % 2, light: i }), day('2026-04-02T10:00:00Z', i * 5))
  for (let i = 0; i < 20; i++) add(`Photos/ORIGINALS big/DSC0${3300 + i}.JPG`, padded(asJpeg({ width: 960, height: 640, sky: 'dusk', lake: i % 2, sauna: 'barrel', steam: true, light: i }), 2e6 + i * 180000), day('2025-10-11T16:00:00Z', i))
  add('Photos/ORIGINALS big/panorama stitched.JPG', padded(asJpeg({ width: 1400, height: 400, lake: true, sauna: 'cabin' }), 11e6), day('2025-10-12T10:00:00Z', 0))
  const people = ['Ingrid', 'hassan v2', 'Marguerite FINAL', 'dilys', 'Wendell', 'oskar (sv)', 'Priyanka', 'the Achterbergs', 'callum short', 'callum long', 'Noor', 'IMG_9921']
  people.forEach((name, i) => add(`Customer videos/${name}.mp4`, video(i + 1, [0, 0, 14e6, 0, 600000, 0, 0, 0, 0, 21e6][i] ?? 0), day('2026-02-11T12:00:00Z', i * 30)))
  // What nobody meant to keep, and what cannot be opened here.
  const copies = files.filter(file => file.path.startsWith('Photos/2026-04')).slice(8, 12)
  for (const { path, bytes } of copies) add(`Old laptop/Copy of ${path.split('/').pop()}`, bytes, '2026-09-01T09:00:00Z')
  for (let i = 0; i < 14; i++) add(`Photos/iPhone Nell/IMG_${7000 + i}.HEIC`, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic'), Buffer.alloc(2000 + i, i)]), day('2026-06-06T09:00:00Z', i))
  for (const [i, name] of ['Price list 2025.docx', 'Price list 2026.docx', 'Price list 2026 NEW.docx', 'Brochure text.docx', 'Shoot plan.docx', 'open day speech.docx', 'Kundcitat Åre.docx', 'umowa Tomek.docx', 'Brand notes.docx', 'Where things are used.xlsx', 'budget.xlsx', 'Kopia av budget.xlsx', 'Trade show.pptx', 'Partner deck.pptx', 'hero layers.psd', 'spring layers.psd', 'untitled.psd'].entries())
    add(`Docs/${name}`, Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(3000 + i, i)]), day('2026-01-10T09:00:00Z', i * 50))
  for (const path of ['.DS_Store', 'ADS/.DS_Store', 'Photos/.DS_Store', 'Photos/Thumbs.db']) add(path, Buffer.alloc(6148, path.length), '2026-09-01T09:00:00Z')
  for (const name of ['IMG_4150.jpg', 'IMG_4151.jpg']) add(`Photos/2026-04 Spring open day/${name}`, Buffer.alloc(0), '2026-04-18T19:00:00Z')
  for (const i of [1, 2]) add(`Old laptop/recovered ${i}.jpg`, asJpeg({ light: i }).subarray(0, 900 + i), '2026-09-01T09:00:00Z')
  for (const name of ['logo', 'mark', 'wordmark']) add(`Logos/${name}.svg`, Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><title>${name}</title><circle cx="4" cy="4" r="4"/></svg>`), '2024-05-01T09:00:00Z')
  for (const [i, name] of ['50% off cabins.png', '50% off cabins v2.png', "What's new #2.png"].entries()) add(`ADS/${name}`, asPng({ sauna: 'cabin', light: 20 + i }), day('2026-07-01T09:00:00Z', i))
  for (const year of [2025, 2026]) add(`Docs/Price list ${year}.pdf`, Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n% ${year}\n%%EOF\n`), `${year}-01-20T09:00:00Z`)
  return files
}
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
