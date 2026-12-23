// node find.mjs '{"permission":"uncovered"}'   Every page of asset.search, one line for each record.
import { call } from './lib.mjs'
const filter = JSON.parse(process.argv[2] ?? '{}'); let offset, n = 0, seen = {}
do {
  const { answer, isError, file } = await call('asset.search', { ...filter, limit: 100, ...(offset && { offset }) })
  if (isError) { console.log(JSON.stringify(answer).slice(0, 900)); break }
  if (!n) { const { items, ...rest } = answer; console.log(file, JSON.stringify(rest).slice(0, 900)) }
  for (const a of answer.items ?? []) { n++; const i = a.imported ?? {}; seen[i.permission] = (seen[i.permission] ?? 0) + 1
    if (!process.argv[3]) console.log([i.contributor?.name ?? a.name ?? a.title, i.contributor?.email, i.permission, (i.saidNo?.length) && 'SAID NO', (i.uses ?? []).map(u => u.id + ':' + u.observedState).join(' ')].filter(Boolean).join(' | ')) }
  offset = answer.nextOffset
} while (offset)
console.log(n, seen)
