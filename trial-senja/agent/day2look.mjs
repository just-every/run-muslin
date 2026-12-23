import { readFileSync } from 'node:fs'
const a = JSON.parse(readFileSync(process.argv[2], 'utf8')), p = a.preview ?? a, who = id => { const s = p.sources?.find(s => s.source?.id === id)?.source; return s ? s.contributor.name + ': ' + s.text.slice(0, 40) : id }
console.log(p.counts, 'sameAnswer', (a.sameAnswer ?? p.sameAnswer)?.map(g => g.map(r => who(r.recordId) + (r.inThisBatch ? '' : ' (only here before)') + ' ' + r.sourceId)))
console.log('absent', JSON.stringify(a.absent ?? p.absent)?.slice(0, 900)); const h = a.alreadyHere ?? p.alreadyHere ?? {}
console.log('alreadyHere', JSON.stringify(h, (k, v) => Array.isArray(v) && v.length > 10 ? [...v.slice(0, 5), v.length + ' in all'] : v).slice(0, 2200))
