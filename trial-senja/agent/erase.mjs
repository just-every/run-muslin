// node erase.mjs ADDRESS list|erase KEY   Lists, then erases, every imported record of one address.
import { call } from './lib.mjs'
const [, , email, mode, key] = process.argv
const listed = await call('proof.erase', { email }, key + '-list', 'grant-erase.json')
console.log(listed.isError, listed.file, JSON.stringify(listed.answer, null, 1).slice(0, 1500))
if (mode === 'erase') { const r = await call('proof.erase', { email, recordIds: listed.answer.records.map(x => x.recordId ?? x) }, key + '-all', 'grant-erase.json'); console.log(r.isError, JSON.stringify(r.answer, null, 1).slice(0, 2000)) }
