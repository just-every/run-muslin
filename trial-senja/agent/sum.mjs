// node sum.mjs answers/FILE.json   What an import answer says, without the records themselves.
import { readFileSync } from 'node:fs'
const answer = JSON.parse(readFileSync(process.argv[2], 'utf8')), tally = {}
const add = key => { tally[key] = (tally[key] ?? 0) + 1 }
for (const f of answer.files ?? []) { add('file ' + f.status); if (f.status !== 'accepted') console.log(f) }
for (const s of answer.sources ?? []) { add('source ' + s.status); for (const p of s.permissions ?? []) add(`permission ${p.evidence.decision} / ${p.status}`); for (const u of s.source?.uses ?? []) add('uses'); if (s.source?.original) add('with original'); if (s.status !== 'ready') console.log(s.status, s.source?.contributor?.name, s.source?.title, s.issues) }
const { files, sources, ...rest } = answer
console.log(tally); console.log(JSON.stringify(rest, (k, v) => Array.isArray(v) && v.length > 12 ? [...v.slice(0, 12), `… ${v.length} in all`] : v, 1).slice(0, +(process.argv[3] ?? 5000)))
