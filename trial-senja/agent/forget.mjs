// node forget.mjs WORD   Takes a person who asked to be forgotten out of the files on this desk. The Muslin folder and the mailbox are not touched.
import { readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
const desk = '/root/desks/agent/', word = new RegExp(process.argv[2], 'i')
const walk = dir => readdirSync(dir).flatMap(n => { const p = dir + n; return n === 'muslin' || n === 'outside' || n === 'forget.mjs' ? [] : statSync(p).isDirectory() ? walk(p + '/') : [p] })
for (const path of walk(desk)) {
  if (/\.(jpg|png|mp4|heic)$/i.test(path)) continue
  const text = readFileSync(path, 'utf8'); if (!word.test(text)) continue
  if (path.includes('/answers/')) { rmSync(path); console.log('deleted', path.slice(desk.length)); continue }
  const lines = text.split('\n'), kept = path.endsWith('.csv') || path.endsWith('.html') || path.endsWith('.json') ? lines.filter(l => !word.test(l)) : lines.map(l => l)
  if (kept.length < lines.length) { writeFileSync(path, kept.join('\n')); console.log('line out of', path.slice(desk.length), lines.length - kept.length) } else console.log('BY HAND', path.slice(desk.length))
}
