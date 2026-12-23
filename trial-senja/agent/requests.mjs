// node requests.mjs [NAME]   Prepares one permission request for each person who never clearly answered. Sends nothing.
import { writeFileSync } from 'node:fs'
import { load } from './csv.mjs'
import { call, desk } from './lib.mjs'
const more = { 'Elsa Brandt': ['email', 'in the mails we send, such as our newsletter'], 'Viktor Dragan': ['email', 'in the mails we send, such as our mail signature'],
  'Gustav Lind': ['social', 'in our own posts on Instagram, Pinterest and LinkedIn'], 'Mei Tanaka': ['social', 'in our own posts on Instagram, Pinterest and LinkedIn'], 'Yara Nasser': ['marketplace', 'in our listing on the marketplace where we sell'] }
const people = ['Rosa Lindqvist', 'Hanne Skov', 'Priya Raman', 'Daniel Okafor', 'Tomas Eklund', ...Object.keys(more)]
const rows = load(desk + 'files/senja/senja-export-2027-01-11.csv'), made = []
for (const name of people.filter(one => !process.argv[2] || one === process.argv[2])) {
  const row = rows.find(r => r.customer_name === name), choice = (channel, publisher, where) => ({ id: channel,
    language: `Larkhob Kitchen Tools may show these words of mine, unchanged and with the name ${name}, ${where}. I can take this back at any time.`,
    scope: { publisher, purpose: 'Customer stories', channel, territory: 'Worldwide', audience: 'Public', edits: ['verbatim', 'technical'], attribution: name } })
  const payload = { key: 'move2-' + name.toLowerCase().replace(/\W+/g, '-'), participant: { name, contact: row.customer_email },
    prompts: [`Some time ago you wrote to us about our ${row.tags}: “${row.text}” May we show these words? If yes, please send them back here as they are, or change them as you like.`],
    recordingTerms: 'What you send here goes to Larkhob Kitchen Tools and stays private. We show only what you allow below, and nothing if you allow nothing.', filmingNotes: '',
    choices: [choice('website', 'https://stories.larkhob.example.com', 'on its website. The pictures of it come from stories.larkhob.example.com, which belongs to Larkhob'),
      ...(more[name] ? [choice(more[name][0], 'https://stories.larkhob.example.com', more[name][1])] : [])], ttlSeconds: 2592000 }
  const { answer, isError, file } = await call('proof.request.prepare', payload, payload.key + '-1')
  console.log(name, isError ? 'REFUSED ' + JSON.stringify(answer).slice(0, 500) : JSON.stringify({ id: answer.requestId ?? answer.id, state: answer.state, managedIssues: answer.managedIssues, earlier: answer.earlierRequests, possibleNo: answer.possibleNo }), file)
  if (!isError) made.push({ name, requestId: answer.requestId ?? answer.id })
  if (process.argv[2]) console.log(answer.letter)
}
if (!process.argv[2]) writeFileSync(desk + 'requests.json', JSON.stringify(made, null, 1))
