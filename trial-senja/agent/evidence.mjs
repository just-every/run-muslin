// What people said, in their own words, and where each of them is shown.
import { readFileSync } from 'node:fs'
import { desk, utc } from './lib.mjs'

export const mails = (readFileSync(desk + 'files/permission-mails.txt', 'utf8') + '\n' + '-'.repeat(40) + '\n' + readFileSync(desk + 'mails-january.txt', 'utf8')).split(/\n-{20,}\n/).map(text => {
  const from = /From: (.*) <(.*)>/.exec(text), date = /Date: (.*)/.exec(text)[1], subject = /Subject: (.*)/.exec(text)[1]
  const slug = date.slice(0, 10) + ' ' + from[1].replace(/\W+/g, ' ').trim()
  return { text: text.trim() + '\n', body: text.split(/\nSubject: .*\n/)[1].trim(), name: from[1], email: from[2], date: utc(date), subject, path: `mails/${slug}.txt` }
})
const mail = (name, day) => mails.find(m => m.name === name && m.date.startsWith(day))
const evidence = m => ({ terms: m.body, recordedAt: m.date, reference: `Mail "${m.subject}" of ${m.date.slice(0, 10)}, in ${m.date < '2027-01-05' ? 'permission-mails.txt' : 'mails-january.txt'}`, evidencePath: m.path })
const allowed = (id, m, scope, subject, version = 1) => ({ sourceId: id, version, action: 'publication', decision: 'allowed', authority: m.name, ...evidence(m), subject, scope })
const each = (m, base, channels, subjects) => channels.flatMap(channel => subjects.map(subject => allowed(`${m.path.slice(6, -4)} ${channel} ${subject}`, m, { channel, ...base }, subject)))

const QUESTION = 'Senja form 2, question 4: "May we show it? (on our website)". Answer: '
/** The answer to question 4 of the form. "Yes" and its variants cover the website and nothing else. */
export function formAnswer(row) {
  const choice = row.may_we_show_it
  if (!choice) return []
  const base = { sourceId: 'senja form 2 question 4', version: 1, action: 'publication', authority: row.customer_name, terms: QUESTION + `"${choice}"`,
    recordedAt: utc(row.submitted), reference: `Senja export of ${row.submitted > '2027-01-12' || row.text.includes('Two years on') ? '2027-01-14' : '2027-01-11'}, column may_we_show_it` }
  if (/^no/i.test(choice)) return [{ ...base, decision: 'declined' }]
  if (choice === 'Ask me first') return [{ ...base, decision: 'unknown' }]
  const first = choice === 'Yes but first name only' && row.customer_name.split(' ')[0]
  return [{ ...base, decision: 'allowed', scope: { channel: 'website', ...(first && { attribution: first }) } }]
}
export const saidYes = row => ['Yes', 'Website only', 'Yes but first name only'].includes(row.may_we_show_it)

/** What the mails add, by address. */
export function mailed(row) {
  const by = row.customer_email
  if (by === 'ingrid.solberg@mail.example.com') return each(mail('Ingrid Solberg', '2026-03-20'), { attribution: 'Ingrid Solberg', endsAt: null }, ['website', 'email', 'social', 'print'], ['text', 'original'])
  if (by === 'owen.tranter@mail.example.com') return each(mail('Owen Tranter', '2026-04-05'), {}, ['website'], ['text'])
  if (by === 'theo.ashgrove@mail.example.com') return each(mail('Theo Ashgrove', '2026-06-25'), { attribution: 'Theo Ashgrove', endsAt: '2027-07-01T00:00:00Z' }, ['website', 'print'], ['text', 'original'])
  if (by === 'felix.arnaud@mail.example.com') return each(mail('Felix Arnaud', '2026-10-04'), { attribution: 'Felix Arnaud', endsAt: null }, ['website', 'social', 'print', 'email'], ['text', 'original'])
  if (by === 'piotr.zielinski@mail.example.com') {
    const m = mail('Piotr Zielinski', '2026-08-12')
    return [...each(m, {}, ['website', 'youtube'], ['original']),
      { sourceId: 'Marta Zielinska, who is in the film', version: 1, action: 'publication', decision: 'unknown', authority: 'Marta Zielinska', ...evidence(m), subject: 'original' },
      { sourceId: 'Marta Zielinska, who is in the film', version: 2, action: 'publication', decision: 'unknown', authority: 'Marta Zielinska', ...evidence(mail('Piotr Zielinski', '2027-01-16')), subject: 'original' }]
  }
  if (by === 'carla.mendes@mail.example.com') return [allowed('Carla Mendes by mail, her words', mail('Carla Mendes', '2027-01-15'), {}, 'text')]
  if (by === 'tomas.eklund@mail.example.com') { const m = mail('Tomas Eklund', '2025-05-09'); const { scope, ...rest } = allowed('2025-05-09 Tomas Eklund', m, null, 'text'); return [rest] }
  if (by === 'jonah.pike@mail.example.com') { const m = mail('Mira Falk', '2027-01-04'); return [{ sourceId: 'asked by hand by Mira', version: 1, action: 'publication', decision: 'unknown', authority: 'Jonah Pike', ...evidence(m), subject: 'text' }] }
  if (by === 'wendy.carrow@mail.example.com') {
    const yes = mail('Wendy Carrow', '2025-09-03'), stop = mail('Wendy Carrow', '2026-11-19')
    return [allowed('Wendy Carrow by mail', yes, { channel: 'website', attribution: 'Wendy Carrow' }, 'text'),
      { sourceId: 'Wendy Carrow by mail', version: 2, action: 'publication', decision: 'withdrawn', authority: 'Wendy Carrow', ...evidence(stop) }]
  }
  if (row.customer_name === 'Noor Haddad') return [{ sourceId: 'senja form 2 question 4', version: 2, action: 'publication', decision: 'withdrawn', authority: 'Noor Haddad', ...evidence(mail('Noor Haddad', '2026-12-02')) }]
  return []
}
export const carlaPicture = () => ({ sourceId: 'senja form 2 question 4', version: 2, action: 'publication', decision: 'withdrawn', authority: 'Carla Mendes', ...evidence(mail('Carla Mendes', '2027-01-15')), subject: 'original' })
export const calder = () => each(mail('R. Calder', '2026-02-10'), { edits: ['crop'], attribution: 'Photo: R. Calder', endsAt: '2028-01-01T00:00:00Z' }, ['website', 'print'], ['original'])
export const mailPaths = permissions => [...new Set(permissions.map(p => p.evidencePath).filter(Boolean))]

const site = 'https://www.larkhob.example.com/'
// [id, name, place, words that pick the row when a person has several]
export const places = [
  ['place-01', 'Ingrid Solberg', `Our home page, top quote (${site}index.html)`],
  ['place-02', 'Noor Haddad', `Our home page, second quote (${site}index.html)`, 'I crush everything'],
  ['place-03', 'Piotr Zielinski', `Our home page, film (${site}index.html)`],
  ['place-04', 'Owen Tranter', `Our knives page (${site}knives.html)`],
  ['place-05', 'Beatriz Nolasco', `Our boards page (${site}boards.html)`, 'The board has stopped sliding, and so'],
  ['place-06', 'Callum Reith', `Our pans page (${site}pans.html)`, 'Took me two weeks'],
  ['place-07', 'Hedda Moen', `Our graters page (${site}graters.html)`],
  ['place-08', 'Theo Ashgrove', `Our About us page, film and quote (${site}about.html)`],
  ['place-09', 'Rosa Lindqvist', `Our stories page, first (${site}stories.html)`],
  ['place-10', 'Hanne Skov', `Our stories page, second (${site}stories.html)`],
  ['place-11', 'Sam Whitlow', `Our stories page, third (${site}stories.html)`],
  ['place-12', 'Tomas Eklund', `Our gift ideas page (${site}gifts.html)`],
  ['place-13', 'Priya Raman', `Our trade page (${site}trade.html)`],
  ['place-14', 'Daniel Okafor', `Our press page (${site}press.html)`],
  ['place-15', 'Jonah Pike', `Our questions page (${site}questions.html)`],
  ['place-16', 'Wendy Carrow', `Our blog, caring for steel (${site}blog-steel.html)`],
  ['place-17', 'Carla Mendes', `Our blog, mushrooms in spring (${site}blog-mushrooms.html)`],
  ['place-19', 'Karl Brenner', 'Our order confirmation mail'],
  ['place-20', 'Elsa Brandt', 'The foot of our newsletter'],
  ['place-21', 'Viktor Dragan', 'The signature of our sales mails'],
  ['place-22', 'Ingrid Solberg', 'The signature of our support mails'],
  ['place-23', 'Wendy Carrow', 'Our invoice mail'],
  ['place-26', 'Arthur Penn', 'Our printed sales sheet of 2025 (400 printed)'],
  ['place-27', 'Theo Ashgrove', 'Our printed sales sheet of 2026 (600 printed)'],
  ['place-28', 'Ines Duarte', 'Our slides for resellers'],
  ['place-29', 'Felix Arnaud', 'Our trade fair banner'],
  ['place-30', 'Gustav Lind', 'Our Instagram post of July'],
  ['place-31', 'Theo Ashgrove', 'Our Instagram post of August, film and quote'],
  ['place-32', 'Lena Vogt', 'Our Pinterest pin'],
  ['place-33', 'Mei Tanaka', 'Our LinkedIn post'],
  ['place-34', 'Piotr Zielinski', 'Our YouTube film, pierogi'],
  ['place-35', 'Yara Nasser', 'Our marketplace listing'],
  ['extra-sale-2025-wendy', 'Wendy Carrow', `Our autumn sale page of 2025 (${site}sale-2025.html)`],
  ['extra-sale-2025-gustav', 'Gustav Lind', `Our autumn sale page of 2025 (${site}sale-2025.html)`],
]
export const usesOf = row => places.filter(([, name, , words]) => name === row.customer_name && (!words || row.text.startsWith(words)))
  .map(([id, , destination]) => ({ id, destination }))
export const wall = [{ id: 'place-18', destination: `Our reviews page (${site}reviews.html)` }, { id: 'place-24', destination: 'Our wall on Senja (https://senja.example.com/p/larkhob), where the code on the box leaflet leads' }]
