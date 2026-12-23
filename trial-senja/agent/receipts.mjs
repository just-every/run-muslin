// node receipts.mjs FILE...   Counts what an apply did.
import { readFileSync } from 'node:fs'
for (const path of process.argv.slice(2)) {
  const { preview, ...rest } = JSON.parse(readFileSync(path, 'utf8')), tally = {}
  for (const [key, value] of Object.entries(rest)) if (Array.isArray(value)) for (const one of value) { const k = key + ' ' + (one.status ?? one.outcome ?? one.state ?? typeof one); tally[k] = (tally[k] ?? 0) + 1; if (/conflict|fail|uncertain|reject/.test(k)) console.log(JSON.stringify(one)) } else tally[key] = typeof value === 'object' ? JSON.stringify(value).slice(0, 400) : value
  delete tally._notice; console.log(path, preview?.product, preview?.counts?.acceptedSources, tally, JSON.stringify(preview?.alreadyHere ?? '').slice(0, 600))
}
