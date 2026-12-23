#!/usr/bin/env node
// One small program under several names, in the folder of whoever uses it: browser, mail, grant, time, door.
// desk.json beside it says whose desk it is.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const here = dirname(process.argv[1]), tool = basename(process.argv[1]), [...args] = process.argv.slice(2)
const { who, at = 'http://127.0.0.1:9100' } = JSON.parse(readFileSync(join(here, 'desk.json'), 'utf8'))
const post = async (path, body, headers = {}) => fetch(at + path, { method: 'POST', headers: { 'X-Desk': encodeURI(who), 'Content-Type': 'application/json', ...headers }, body })
const ask = async list => { const response = await post('/', JSON.stringify(list)); const text = await response.text(); if (!response.ok) process.exitCode = 1; return text }

if (tool === 'door') {
  const usage = 'door list                      the tools this grant opens\ndoor describe TOOL             what one tool takes\ndoor call TOOL FILE.json [KEY] call it: the file holds the payload, KEY is the idempotency_key of a write\ndoor read URI                  read a muslin:// resource\nThe grant is read from grant.json beside this program, or from --grant FILE.'
  const at = args.indexOf('--grant'), grant = at < 0 ? join(here, 'grant.json') : args.splice(at, 2)[1]
  const [what, name, file, key] = args
  if (!what) { console.log(usage); process.exit() }
  const held = JSON.parse(readFileSync(grant, 'utf8')), token = held.token ?? held.grant?.token
  const rpc = async (method, params) => (await post('/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), { Authorization: 'Bearer ' + token })).json()
  if (what === 'list' || what === 'describe') {
    const tools = (await rpc('tools/list', {})).result?.tools ?? []
    console.log(what === 'list' ? tools.map(tool => `${tool.name}\n    ${tool.description}`).join('\n') || 'No tools' : JSON.stringify(tools.find(tool => tool.name === name || tool.name === 'muslin.' + name) ?? 'No such tool', null, 1))
  } else {
    const answer = what === 'read' ? await rpc('resources/read', { uri: name }) : await rpc('tools/call', { name: name.startsWith('muslin.') ? name : 'muslin.' + name, arguments: { payload: JSON.parse(readFileSync(file, 'utf8')), ...(key && { idempotency_key: key }) } })
    mkdirSync(join(here, 'answers'), { recursive: true })
    const stamp = join(here, 'answers', Date.now() + '-' + (name ?? '').replace(/\W+/g, '-'))
    for (const [i, block] of (answer.result?.content ?? []).entries()) if (block.type === 'image') { const path = `${stamp}-${i}.${block.mimeType.split('/')[1]}`; writeFileSync(path, Buffer.from(block.data, 'base64')); block.data = 'saved as ' + path }
    const { content, ...result } = answer.result ?? {}, text = JSON.stringify(answer.error ? { error: answer.error } : { ...result, ...(content?.some(block => block.type === 'image') && { images: content.filter(block => block.type === 'image').map(block => block.data) }) }, null, 1)
    writeFileSync(stamp + '.json', text)
    console.log(text.length > 14000 ? text.slice(0, 14000) + `\n… the whole answer is in ${stamp}.json` : text)
  }
} else if (tool === 'grant') {
  if (args.length < 4) console.log('grant JOB AGENT-ID "AGENT NAME" "SCOPES" [DAYS]    does what `rer agent-grant issue` does here and prints the grant. Save it as grant.json, or under another name for door --grant.')
  else console.log(await ask(['grant', ...args]))
} else if (tool === 'browser' && args[0] === 'shot') console.log(await ask(['browser', 'shot', here]))
else console.log(await ask([tool, ...args]))
