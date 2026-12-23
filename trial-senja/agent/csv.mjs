// Reads the Senja export into rows. row = 1-based data row.
import { readFileSync } from 'node:fs'
export function parse(text) {
  const rows = []; let row = [], cell = '', quoted = false
  text = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += c }
    else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const head = rows.shift()
  return rows.filter(r => r.some(Boolean)).map((r, i) => ({ row: i + 1, ...Object.fromEntries(head.map((h, k) => [h, r[k] ?? ''])) }))
}
export const load = path => parse(readFileSync(path, 'utf8'))
if (process.argv[1].endsWith('csv.mjs')) {
  const rows = load(process.argv[2]); const tally = {}
  for (const r of rows) for (const k of ['may_we_show_it', 'approved', 'came_from', 'stars']) { const key = k + ' = ' + r[k]; tally[key] = (tally[key] ?? 0) + 1 }
  console.log(rows.length, tally)
  const cross = {}; for (const r of rows) { const k = r.may_we_show_it + ' / approved ' + r.approved + ' / ' + r.came_from; cross[k] = (cross[k] ?? 0) + 1 } console.log(cross)
  const by = {}; for (const r of rows) (by[r.customer_email || r.customer_name] ??= []).push(r)
  for (const [k, v] of Object.entries(by)) if (v.length > 1) console.log('SAME', k, v.map(r => `${r.row} ${r.submitted} ${r.may_we_show_it} ${r.text}`))
  const names = {}; for (const r of rows) (names[r.customer_name] ??= new Set()).add(r.customer_email); for (const [k, v] of Object.entries(names)) if (v.size > 1) console.log('NAME', k, [...v])
  console.log('no address', rows.filter(r => !r.customer_email).map(r => r.row + ' ' + r.customer_name))
  console.log('films', rows.filter(r => r.video_mp4_url).map(r => `${r.row} ${r.customer_name} ${r.video_mp4_url.split('/').pop()} ${r.may_we_show_it} ${r.approved}`).join('\n'))
  console.log('images', rows.filter(r => r.images).map(r => `${r.row} ${r.customer_name} ${r.images} ${r.may_we_show_it}`).join('\n'))
  console.log('headline/photo', rows.filter(r => r.headline || r.customer_photo).length, 'last', rows.map(r => r.submitted).sort().at(-1))
  console.log('dates odd', rows.filter(r => !/^\d{4}-\d\d-\d\dT/.test(r.submitted)).map(r => r.submitted))
}
