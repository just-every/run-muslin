// Calls Muslin's agent door and keeps every answer in answers/.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
export const desk = '/root/desks/agent/'
export async function call(name, payload, key, grant = 'grant.json') {
  const held = JSON.parse(readFileSync(desk + grant, 'utf8')), token = held.token ?? held.grant?.token
  const response = await fetch('http://127.0.0.1:9100/mcp', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'muslin.' + name, arguments: { payload, ...(key && { idempotency_key: key }) } } }) })
  const body = await response.json()
  mkdirSync(desk + 'answers', { recursive: true })
  const file = `answers/${Date.now()}-${name}.json`
  const answer = body.error ? { error: body.error } : body.result.structuredContent ?? body.result
  writeFileSync(desk + file, JSON.stringify(answer, null, 1))
  return { answer, file, isError: !!body.error || !!body.result?.isError }
}
export const now = () => execFileSync('/root/.toolchain/node_modules/.bin/node', [desk + 'time'], { encoding: 'utf8' }).trim().replace(' ', 'T').replace(' UTC', ':00Z')
export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export const file = (path, at, mimeType) => { const bytes = readFileSync(at); return { path, mimeType, sha256: sha(bytes), base64: bytes.toString('base64') } }
export const utc = text => new Date(text).toISOString().replace('.000Z', 'Z')
