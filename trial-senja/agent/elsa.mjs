// Greta wants Elsa's letter in German. The old one is taken back and a new one prepared. Sends nothing.
import { readFileSync, writeFileSync } from 'node:fs'
import { call, desk } from './lib.mjs'
const list = JSON.parse(readFileSync(desk + 'requests.json', 'utf8')), old = list.find(r => r.name === 'Elsa Brandt')
const gone = await call('proof.request.cancel', { requestId: old.requestId }, 'cancel-elsa-2'); console.log(gone.answer.state ?? JSON.stringify(gone.answer).slice(0, 300))
const use = (id, where) => ({ id, language: `Larkhob Kitchen Tools darf diese Worte von mir unverändert und mit dem Namen Elsa Brandt ${where} zeigen. Ich kann das jederzeit zurücknehmen.`,
  scope: { publisher: 'https://stories.larkhob.example.com', purpose: 'Kundenstimmen', channel: id, territory: 'Worldwide', audience: 'Public', edits: ['verbatim', 'technical'], attribution: 'Elsa Brandt' } })
const { answer, isError } = await call('proof.request.prepare', { key: 'move4-elsa', participant: { name: 'Elsa Brandt', contact: 'elsa.brandt@mail.example.com' },
  prompts: ['Vor einiger Zeit haben Sie uns über unseren Schneebesen geschrieben: „Der Schneebesen hat meine Küchenmaschine arbeitslos gemacht.“ Dürfen wir diese Worte zeigen? Wenn ja, schicken Sie sie uns bitte über den Link unten zurück, so wie sie sind oder von Ihnen geändert. Sie müssen nichts erlauben, und Sie können ein Ja jederzeit auf derselben Seite zurücknehmen. Einige feste Sätze in dieser Mail und auf der Seite stehen leider nur auf Englisch.'],
  recordingTerms: 'Was Sie hier schicken, geht an Larkhob Kitchen Tools und bleibt privat. Wir zeigen nur, was Sie unten erlauben, und nichts, wenn Sie nichts erlauben.', filmingNotes: '',
  choices: [use('website', 'auf seiner Website (die Bilder dafür kommen von stories.larkhob.example.com, das gehört zu Larkhob)'), use('email', 'in seinen Mails, zum Beispiel im Newsletter,')], ttlSeconds: 2592000 }, 'move4-elsa-1')
console.log(isError, JSON.stringify(answer.managedIssues ?? answer).slice(0, 500)); console.log(answer.letter)
if (!isError) { old.requestId = answer.requestId ?? answer.id; writeFileSync(desk + 'requests.json', JSON.stringify(list, null, 1)) }
