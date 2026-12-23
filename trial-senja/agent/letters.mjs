// node letters.mjs status|send   The letters in requests.json. "send" asks for each to go out; what waits for Greta stays waiting.
import { readFileSync, writeFileSync } from 'node:fs'
import { call, desk } from './lib.mjs'
const list = JSON.parse(readFileSync(desk + 'requests.json', 'utf8')), [, , mode] = process.argv
for (const one of list) {
  const { answer } = await call('proof.request.status', { requestId: one.requestId }), link = answer.links?.filter(l => !l.revoked_at).at(-1)
  if (mode === 'send') {
    const n = one.requestId.slice(0, 8), sent = await call('proof.request.send', { requestId: one.requestId, linkId: link.id, key: 'first-letter-' + n, intent: 'initial' }, 'first-letter-' + n)
    console.log(one.name, sent.isError, JSON.stringify(sent.answer).slice(0, 600)); one.linkId = link.id
  } else console.log(one.name, answer.state, 'until', new Date(link?.expires_at).toISOString().slice(0, 10), 'waits:', JSON.stringify(answer.waitsForOwner), 'sends:', JSON.stringify(answer.sends).slice(0, 300), answer.refused ?? '')
}
if (mode === 'send') writeFileSync(desk + 'requests.json', JSON.stringify(list, null, 1))
