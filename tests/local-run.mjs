// Exercise the installed commands in a dedicated, disposable hosted checkout.
// CLI output may contain owner links, so report only operation names and error codes.
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const env = { ...process.env, MAIL_PROVIDER: 'none', WRANGLER_SEND_METRICS: 'false' }
for (const name of Object.keys(env)) if (/^(?:CLOUDFLARE_|CF_|MAIL_API_|AI_API_)/.test(name)) delete env[name]
function run(verb, ...args) {
  const result = spawnSync(process.execPath, ['node_modules/@runeditrun/rer/bin/rer.mjs', verb, ...args, '--json'],
    {encoding:'utf8', env, timeout:240_000, maxBuffer:8*1024*1024})
  if (result.error) throw result.error
  const events = result.stdout.split('\n').flatMap(line => {
    try { return [JSON.parse(line)] } catch { return [] }
  })
  if (result.status !== 0) {
    const failure = events.find(row => row.event === 'error')
    const stage = events.filter(row => row.event === 'startup').at(-1)?.phase
    const reason = failure?.message?.match(/^[a-zA-Z ]{1,65} failed \(\w+(?:, code [A-Z_0-9]+)?\)/)?.[0]
    throw new Error(`${verb} exited ${result.status} (${failure?.code ?? result.signal ?? 'unknown'}) during ${stage ?? 'startup'} ${reason ?? ''}`)
  }
  return events
}

const plan = run('deploy','--dry-run').find(item=>item.event==='result')
assert.equal(plan?.deployed,false)
assert.equal(plan.providerChecked,false)
console.log('Local plan passed with no provider check or deployment')
run('setup','--owner-email','studio@example.test','--non-interactive')
try {
  const ready = run('preview','--detach','--host','127.0.0.1').find(item=>item.event==='ready')
  const url = new URL(ready.url)
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname))
  const response = await fetch(new URL('/health',url),{redirect:'error',signal:AbortSignal.timeout(15000)})
  assert.equal(response.status,200)
  assert.equal((await response.json()).ok,true)
  console.log('Production preview served a healthy local Worker')
} finally {
  run('preview','--stop')
}
