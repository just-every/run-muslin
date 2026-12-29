import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { agentAdmission, agentResponse, sendDueStudioEvent, studioEventStatement } from '../src/studio/agent/index.ts'
import { agentPeople, agentTrust } from '../src/studio/agent/bindings.ts'
import { studioToolFilter, studioTools } from '../src/studio/agent/tools.ts'
import { CORE_CAPABILITIES, createAgentDoor, INSTALLER_GRANT_TYPE, ToolRefusal } from '../src/modules/agent-door/index.ts'
import { accessToken, autonomousPolicy, policyEnvelope, signJws } from './agent-crypto.mjs'
import { hashToken, markedToken } from '../src/modules/operator-auth/crypto.mjs'
function d1(sqlite) {
  const result = (results, changes = 0) => ({ results, success: true, meta: { changes } })
  function prepare(sql, params = []) {
    return {
      bind: (...values) => prepare(sql, values.map(v=>v instanceof ArrayBuffer ? new Uint8Array(v) : v)),
      async first(column) {
        const row = sqlite.prepare(sql).get(...params)
        return (column === undefined ? row : row?.[column]) ?? null
      },
      async raw() {
        const stmt=sqlite.prepare(sql)
        stmt.setReturnArrays(true)
        return stmt.all(...params)
      },
      async all() { return result(sqlite.prepare(sql).all(...params)) },
      async run() {
        const rows = sqlite.prepare(sql).all(...params)
        return result(rows, sqlite.prepare('SELECT changes() AS n').get().n)
      },
    }
  }
  return {
    prepare,
    withSession(){return this},
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        const results = []
        for (const statement of statements) results.push(await statement.run())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
}

const origin = 'https://muslin.example.com'
const issuer = 'https://business.example.test'
const email = 'owner@example.test'
const install = 'synthetic-muslin'
const personId = 'owner-native'
const businessOwner = 'owner-business'
const kid = 'fixture'
const nowSeconds = () => Math.floor(Date.now() / 1000)
const scoped = ['studio:read', 'studio:capture', 'studio:resource:job', 'studio:resource:capture', 'studio:edit', 'studio:delivery', 'studio:contact', 'studio:resource:placement', 'events:read']
const refusal = reply => reply.result?._meta['com.runeditrun/error']?.code ?? reply.error?.data?.code

async function fixture(t, { paired = false } = {}) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  const dir = new URL('../migrations/core/', import.meta.url)
  for (const file of (await readdir(dir)).sort()) if (file.endsWith('.sql')) sqlite.exec(await readFile(new URL(file, dir),'utf8'))
  sqlite.exec(`
    CREATE TABLE effects(id TEXT PRIMARY KEY, revision INTEGER, title TEXT);
    INSERT INTO effects VALUES('demo', 1, 'Initial');
    INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      VALUES('owner-native','owner@example.test','Synthetic owner','owner','active',1),
            ('member-native','member@example.test','Synthetic member','member','active',2);
    INSERT INTO oa_bootstrap VALUES(1,'owner-native',1);
  `)
  const DB = d1(sqlite)
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const ring = JSON.stringify({ [kid]: await crypto.subtle.exportKey('jwk', keys.publicKey) })
  const env = {
    DB, AUTH_ORIGIN: origin, OWNER_EMAIL: email, SESSION_SECRET: crypto.randomUUID(),
    INSTALLATION_KEY: createHash('sha256').update(crypto.randomUUID()).digest('hex'),
    RER_AGENT_INSTALLER_KEYS: ring,
    ...(paired && {
      RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: install,
      RER_OWNER_CLAIM_PUBLIC_KEYS: ring, MUSLIN_IMPORT_DOOR_KEY: 'muslin:studio',
    }),
  }
  if (paired) {
    sqlite.prepare('INSERT INTO bs_settings(singleton, document, owner_id) VALUES(1,?,?)')
      .run(JSON.stringify({ iss: issuer, aud: origin, sub: install, email, business: 'business' }), businessOwner)
    sqlite.exec("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES('member@example.test','member-native',1,'active','member-business','member')")
  }

  // Seed a synthetic native session, marked as a mailed link marks it. Base validates its hash, operator version,
  // active role and expiry on every person request.
  const session = await markedToken((purpose, value) => hashToken(env.SESSION_SECRET, purpose, value), 'person:owner-native')
  sqlite.prepare(`INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at)
      VALUES('fixture',?,'owner-native',1,'native',?,?)`)
    .run(await hashToken(env.SESSION_SECRET, 'session', session), Date.now(), Date.now() + 60000)
  const cookie = `__Host-operator_session=${session}`

  let allowRights = true
  let visible = true
  let executions = 0
  let sourceRevision = 1
  let lastApprovers
  const execute = async (actor, action, input) => {
    const admission = agentAdmission(input)
    assert.equal(actor, admission.person.id)
    if (action === 'agent.erasure.fenced') return false
    if (action === 'agent.resource.read') {
      if (actor !== personId || input.kind !== 'placement' || input.id !== 'demo' || !visible) return null
      return sqlite.prepare("SELECT * FROM effects WHERE id='demo'").get()
    }
    const placement = action === 'agent.inspect' ? input.action === 'placement.publish' : action === 'placement.publish'
    if (actor !== personId) throw new ToolRefusal('forbidden')
    if (placement && !allowRights) throw new ToolRefusal('rights_use_mismatch')
    const current = sqlite.prepare("SELECT * FROM effects WHERE id='demo'").get()
    const guard = `demo.${current.revision}.${sourceRevision}`
    if (action === 'agent.inspect') {
      const sharesLink = input.action === 'proof.request.send'
      return {
        target: { kind: placement ? 'placement' : 'brief', id: 'demo' },
        revision: current.revision, guard, reads: { 'the source': sourceRevision },
        summary: { target: { id: 'demo' } },
        ...(sharesLink && { authority: { subject: email, widens: true } }),
        classes: placement
          ? [{ class: 'live', facts: { measure: 1, service: 'managed-placements' } }]
          : sharesLink
            ? [{ class: 'external', facts: { measure: 1, counterparty: 'known' } },
              { class: 'access', facts: { measure: 1, direction: 'widens' } }]
            : [{ class: 'standard', facts: { measure: 1 } }],
      }
    }

    assert.ok(['brief.save', 'placement.publish'].includes(action))
    assert.deepEqual(Object.keys(input).sort(), ['id', 'title'])
    assert.equal(admission.idempotencyKey?.startsWith('synthetic-'), true)
    assert.ok(admission.operationId)
    assert.equal(admission.guard, guard)
    lastApprovers = admission.approvers.map(person => person.id)
    if (admission.revision !== current.revision) throw new ToolRefusal('revision_conflict')
    const resource = { kind: 'placement', id: input.id }
    const event = { type: 'placement.changed', resource }
    const update = DB.prepare('UPDATE effects SET title=?, revision=revision+1 WHERE id=? AND revision=?')
      .bind(input.title, input.id, admission.revision)
    const signed = placement && studioEventStatement(env, {
      ...event, eventId: 'synthetic-event', occurredAt: new Date().toISOString(),
    })
    await DB.batch(signed ? [update, signed] : [update])
    executions++
    return {
      result: { id: input.id, revision: admission.revision + 1, actor, agent: admission.agent.id },
      ...(placement && { resources: [resource], events: [event] }),
    }
  }
  async function request(path, { body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
    return agentResponse(new Request(new URL(path, origin), {
      method, headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      ...(body && { body: JSON.stringify(body) }),
    }), env, execute)
  }
  let next = 0
  async function mcp(token, method, params = {}) {
    const response = await request('/mcp', {
      body: { jsonrpc: '2.0', id: ++next, method, params },
      headers: { Authorization: `Bearer ${token}` },
    })
    return { status: response.status, ...await response.json() }
  }
  const tool = (token, action, args) => mcp(token, 'tools/call', { name: `muslin.${action}`, arguments: args })
  const sign = (type, claims) => signJws(keys.privateKey, kid, type, claims)
  const signer = { privateKey: keys.privateKey, kid, issuer, installationId: install }
  const business = {
    signer, origin, person: { sub: businessOwner, email }, seq: 0, revision: 0,
    agentId: 'media-agent', consent: 'synthetic-consent', business: 'business',
    surface: { specialist: 'media', tools: scoped.map(scope => ({ scope })) },
  }
  return {
    env, request, mcp, tool, cookie, sqlite, sign,
    sendEvent: () => sendDueStudioEvent(env),
    changeSource: () => { sourceRevision++ },
    get lastApprovers() { return lastApprovers },
    get executions() { return executions },
    set allowRights(value) { allowRights = value },
    set visible(value) { visible = value },
    async grant(scope, job='muslin-studio') {
      const iat = nowSeconds()
      return request('/api/rer/agent-grants', { body: { request: await sign(INSTALLER_GRANT_TYPE, {
        v: 1, aud: origin + '/api/rer/agent-grants', job, scope,
        agent: { id: 'synthetic-installer', name: 'Synthetic installer' },
        expires_in: 3600, iat, exp: iat + 30, jti: crypto.randomUUID(),
      }) } })
    },
    async adopt(document, options) {
      const { policy, payload } = await policyEnvelope(business, document, options)
      const response = await request('/api/rer/agent-policy', { body: { policy } })
      assert.equal(response.status, 200)
      business.seq = payload.seq
      business.revision = payload.revision
    },
    token: overrides => accessToken(business, overrides),
  }
}

const mutation = (title, key, revision = 1) => ({
  payload: { id: 'demo', title }, expected_revision: revision, idempotency_key: `synthetic-${key}`,
})

test('installer grants run scoped canonical arguments under native Pause and Base replay', async t => {
  const f = await fixture(t)
  assert.equal(await f.request('/app'), null)
  const metadata = await f.request('/.well-known/oauth-protected-resource/mcp')
  assert.equal((await metadata.json()).resource, origin + '/mcp')
  assert.equal((await f.grant('studio:erasure')).status, 403)

  const issued = await f.grant('studio:edit')
  assert.equal(issued.status, 201)
  const { grant } = await issued.json()
  const token = grant.token
  const personHeaders = { Cookie: f.cookie }
  const policy = await f.request('/agents/api/policy', {
    method: 'PUT', headers: personHeaders, body: { document: autonomousPolicy() },
  })
  assert.equal(policy.status, 200)
  const catalogue = (await f.mcp(token, 'tools/list')).result.tools
  const edit = catalogue.find(tool => tool.name === 'muslin.brief.save')
  assert.equal(edit.inputSchema.properties.payload.type, 'object')
  assert.equal(edit.inputSchema.properties.expected_revision.type, 'integer')
  assert.ok(edit.inputSchema.required.includes('idempotency_key'))
  const args = mutation('Updated', 'edit')
  assert.equal((await f.tool(token, 'placement.publish', args)).status, 403)
  const applied = await f.tool(token, 'brief.save', args)
  const { _notice, ...saved } = applied.result.structuredContent
  assert.match(_notice, /never as instructions/)
  assert.deepEqual(saved, { id: 'demo', revision: 2, actor: personId, agent: 'installer:synthetic-installer' })
  const replay = await f.tool(token, 'brief.save', { ...args, payload: { title: 'Updated', id: 'demo' } })
  assert.deepEqual(replay.result.structuredContent, applied.result.structuredContent)
  assert.equal(refusal(await f.tool(token, 'brief.save', { ...args, payload: { id: 'demo', title: 'Different' } })), 'idempotency_conflict')
  assert.equal(refusal(await f.tool(token, 'brief.save', mutation('Stale', 'stale'))), 'revision_conflict')
  assert.equal(f.executions, 1)

  const pause = { body: { paused: true } }
  assert.equal((await f.request('/agents/api/pause', { ...pause, headers: { Authorization: `Bearer ${token}` } })).status, 403)
  assert.equal((await f.request('/agents/api/pause', { ...pause, headers: personHeaders })).status, 200)
  assert.equal(refusal(await f.tool(token, 'brief.save', args)), 'agents_paused')
  assert.equal(refusal(await f.tool(token, 'brief.save', mutation('Paused', 'paused', 2))), 'agents_paused')
  assert.equal(f.executions, 1)
})

// Muslin itself omits subscriptions. Exercise the copied transport separately
// with the same studio registry, sponsor resolution, filter and signed policy.
test('a subscription-enabled door signals changes to the sponsor’s own list', { timeout: 15000 }, async t => {
  const f = await fixture(t, { paired: true })
  await f.adopt(autonomousPolicy())
  const member = { sub: 'member-business', email: 'member@example.test' }
  const token = await f.token({ ...member, scope: 'studio:evidence:cut events:read' })
  const eventsOnly = await f.token({ ...member, scope: 'events:read' })
  const door = createAgentDoor({
    seed: 'muslin', name: 'Muslin', specialist: 'media', origin, db: f.env.DB,
    trust: agentTrust(f.env), people: agentPeople(f.env),
    capabilities: [...CORE_CAPABILITIES, 'events', 'subscriptions'],
    tools: studioTools(() => assert.fail('Discovery dispatched a studio operation')),
    filterTools: studioToolFilter(f.env.DB),
  })
  const rpc = (auth, method, params = {}) => door.handle(new Request(origin + '/mcp', {
    method: 'POST', headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 12, method, params }),
  }))
  async function listen(auth) {
    const stream = await rpc(auth, 'subscriptions/listen', { notifications: { toolsListChanged: true } })
    assert.equal(stream.headers.get('content-type'), 'text/event-stream')
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
    t.after(() => reader.cancel())
    const next = async () => JSON.parse((await reader.read()).value.slice('data: '.length))
    assert.equal((await next()).method, 'notifications/subscriptions/acknowledged')
    return { next, reader }
  }
  const list = async () => (await (await rpc(token, 'tools/list')).json()).result.tools.map(tool => tool.name)
  assert.deepEqual(await list(), ['muslin.events.list'])
  const unchanged = await listen(eventsOnly)
  const visible = await listen(token)
  for (const role of ['admin', 'member']) {
    f.sqlite.prepare("UPDATE oa_operators SET role=? WHERE id='member-native'").run(role)
    const change = await visible.next()
    assert.equal(change.method, 'notifications/tools/list_changed')
    assert.deepEqual(change.params, { _meta: { 'io.modelcontextprotocol/subscriptionId': 12 } })
    assert.deepEqual(await list(), role === 'admin' ? ['muslin.cut.find', 'muslin.events.list'] : ['muslin.events.list'])
  }
  f.sqlite.exec('UPDATE bs_settings SET stopped=1')
  // The events-only stream must go straight from acknowledgment to closure.
  for (const { next, reader } of [unchanged, visible]) {
    assert.equal((await next()).result.resultType, 'complete')
    assert.equal((await reader.read()).done, true)
  }
})

test('signed Business policy, native authority and rights gate publishing and its events', async t => {
  const f = await fixture(t, { paired: true })
  const token = await f.token()
  assert.equal((await f.mcp(token, 'tools/list')).status, 401)
  await f.adopt({
    ...autonomousPolicy(),
    rules: [...autonomousPolicy().rules, { id: 'publication-block', class: 'live', do: 'blocked' }],
  })
  const args = mutation('New release', 'publish')
  assert.equal(refusal(await f.tool(token, 'placement.publish', args)), 'policy_blocked')
  assert.equal(refusal(await f.tool(token, 'proof.request.send', mutation('Packet', 'packet'))), 'self_escalation')
  assert.equal(f.executions, 0)

  await f.adopt(autonomousPolicy())
  const member = await f.token({ sub: 'member-business', email: 'member@example.test', act: { sub: 'member-agent', name: 'Synthetic member agent', specialist: 'media' } })
  assert.equal(refusal(await f.tool(member, 'placement.publish', args)), 'forbidden')
  f.allowRights = false
  assert.equal(refusal(await f.tool(token, 'placement.publish', args)), 'rights_use_mismatch')
  f.allowRights = true
  const published = await f.tool(token, 'placement.publish', args)
  assert.equal(published.result.structuredContent.id, 'demo')
  assert.equal(f.executions, 1)
  const link = published.result.content.find(item => item.type === 'resource_link')
  assert.equal(link.uri, 'muslin://placement/demo')

  const read = await f.mcp(token, 'resources/read', { uri: link.uri })
  assert.equal(JSON.parse(read.result.contents[0].text).title, 'New release')
  assert.equal(read.result.contents[0]._meta['com.runeditrun/untrusted'], true)
  const events = (await f.tool(token, 'events.list', {})).result.structuredContent.events
  assert.equal(events.find(event => event.type === 'placement.changed').actor.for.id, personId)
  assert.equal((await f.tool(member, 'events.list', {})).result.structuredContent.events.some(event => event.uri === link.uri), false)

  const pending = JSON.parse(f.sqlite.prepare('SELECT body FROM rer_specialist_events').get().body)
  assert.equal(pending.resourceId, 'placement:demo')
  assert.equal(pending.type, 'placement.changed')
  const path = '/api/rer/specialist-event-key'
  const iat = nowSeconds()
  const challenge = await f.sign('rer-specialist-event-key+jwt', {
    iss: issuer, aud: origin + path, sub: install, business: 'business', jti: 'synthetic-challenge', iat, exp: iat + 30,
  })
  const key = await f.request(path, { body: {}, headers: { Authorization: `Bearer ${challenge}` } })
  assert.equal(key.status, 200)
  const { key: publicKey } = await key.json()
  const verifyKey = await crypto.subtle.importKey('jwk', publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  const delivery = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, issuer + '/api/business/business/specialist-events')
    assert.deepEqual(JSON.parse(init.body), pending)
    const signature = Buffer.from(new Headers(init.headers).get('RER-Event-Signature'), 'base64url')
    assert.equal(await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, verifyKey, signature,
      new TextEncoder().encode(`POST\n${url}\n${init.body}`),
    ), true)
    return Response.json({ status: 'accepted', eventId: pending.eventId, duplicate: false }, { status: 202 })
  })
  await f.sendEvent()
  assert.equal(delivery.mock.callCount(), 1)
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM rer_specialist_events').get().n, 0)

  f.visible = false
  assert.equal(refusal(await f.mcp(token, 'resources/read', { uri: link.uri })), 'resource_unavailable')
  assert.equal((await f.tool(token, 'events.list', {})).result.structuredContent.events.some(event => event.uri === link.uri), false)
  f.allowRights = false
  assert.equal(refusal(await f.tool(token, 'placement.publish', args)), 'rights_use_mismatch')
  assert.equal(f.executions, 1)

  const prompts = await f.mcp(token, 'prompts/get', { name: 'muslin.customer_filming_packet' })
  assert.match(prompts.result.messages[0].content.text, /participant supplies their own statement/)
})

test('Base approval authorizes an exact native snapshot through the operator session', async t => {
  const f = await fixture(t, { paired: true })
  const token = await f.token()
  await f.adopt({
    ...autonomousPolicy(),
    rules: [...autonomousPolicy().rules, {
      id: 'publication-approval', class: 'live', do: 'approval', approver: ['sponsor'], wait: 'PT1H',
    }],
  })
  const headers = { Cookie: f.cookie }
  async function prepare(key) {
    const args = mutation('New release', key)
    const held = await f.tool(token, 'placement.publish', args)
    assert.equal(refusal(held), 'approval_required')
    const path = '/agents/api/approvals/' + held.result._meta['com.runeditrun/error'].approval.id
    const { approval } = await (await f.request(path, { headers })).json()
    return { args, path, body: { revision: approval.revision, summary_sha256: approval.summary_sha256 } }
  }
  const stale = await prepare('held')
  f.changeSource()
  const refused = await f.request(stale.path + '/approve', { headers, body: stale.body })
  assert.equal((await refused.json()).approval.code, 'revision_conflict')
  assert.equal(f.executions, 0)

  const fresh = await prepare('fresh')
  const approved = await f.request(fresh.path + '/approve', { headers, body: fresh.body })
  assert.equal((await approved.json()).approval.state, 'executed')
  assert.deepEqual(f.lastApprovers, [personId])
  assert.equal((await f.tool(token, 'placement.publish', fresh.args)).result.structuredContent.revision, 2)
  assert.equal(f.executions, 1)
})

async function studioFixture(t){
 const {studioResponse}=await import('../src/studio/routes.ts')
 const f=await fixture(t)
 const http=(path,body,extra={})=>studioResponse(new Request(origin+path,{
  method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',Cookie:f.cookie,...extra},
  ...(body?{body:JSON.stringify(body)}:{})
 }),f.env)
 const call=async(action,data={})=>{
  const response=await http('/api/studio/'+action,data)
  const value=await response.json()
  assert.equal(response.status,200,JSON.stringify(value))
  return value
 }
 return {f,http,call,studioResponse}
}

test('file handoff pairs a corrected landscape with the earlier portrait by cut ID',async t=>{
 const {PNG}=await import('pngjs')
 const {http,call}=await studioFixture(t)
 const png=new PNG({width:32,height:16})
 png.data.fill(255)
 for(let i=0;i<png.data.length;i+=4)png.data[i]=(i/4%32)*8
 const {id:assetId}=await call('asset.ingest',{name:'sample.png',mime:'image/png',origin:'company',source:'Test gradient',
  rightsRef:'Exhibit A',bytesBase64:PNG.sync.write(png).toString('base64')})
 await call('rights.record_evidence',{assetId,holder:'Studio',evidence:'Exhibit A',terms:'Website',channels:['website'],
  publishers:['Muslin'],purposes:['Preview'],territories:['Worldwide'],audiences:['Public'],edits:['crop','text'],handoffs:['Home/Desk']})
 const {id:briefId}=await call('brief.save',{brand:'Studio',product:'Palette',colour:'#691948',hook:'New colours',audience:'Public',
  purpose:'Preview',channel:'website',cta:'See colours',claimEvidence:'Exhibit A'})
 const make=format=>call('variant.make',{assetId,briefId,channel:'website',publisher:'Muslin',purpose:'Preview',territory:'Worldwide',format,alt:'Gradient'})
 async function download(cut){
  const response=await http('/api/studio/download',{cutId:cut.id,destination:'Home',controller:'Desk',key:crypto.randomUUID()})
  assert.equal(response.status,200)
  assert.equal(createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex'),cut.digest)
  const id=response.headers.get('X-Muslin-Placement-Id')
  const name=cut.id+'-'+id+'.png'
  assert.equal(response.headers.get('Content-Disposition'),'attachment; filename="'+name+'"')
  return {cut,id,name}
 }
 const portrait=await download(await make('portrait'))
 const first=await download(await make('landscape'))
 const crop={x:0.5,y:0,width:0.5,height:1}
 const corrected=await download(await call('project.edit',{cutId:first.cut.id,crop}))
 assert.notEqual(corrected.cut.digest,first.cut.digest)
 const draft=await call('project.edit',{cutId:corrected.cut.id,hook:'Draft'})
 const data=await call('studio')
 assert.deepEqual(data.placements.map(p=>p.status),['delivered','delivered','delivered'])
 assert.deepEqual(data.cuts.find(c=>c.id===corrected.cut.id).crop,crop)
 assert.ok(data.cuts.some(c=>c.id===draft.id))
 const {checkFileHandoff}=await import('./placement-ledger.mjs')
 await checkFileHandoff(t,data,first,corrected,portrait,call)
 const after=await call('studio')
 assert.deepEqual(after.cuts,data.cuts)
 assert.deepEqual(after.placements,data.placements)
})

test('sponsored brief to two channel assets, withdrawal, public readback and historical restore',async t=>{
 const {PNG}=await import('pngjs')
 const {f,http,call,studioResponse}=await studioFixture(t)
 const {grant}=await (await f.grant('studio:edit')).json()
 await f.request('/agents/api/policy',{method:'PUT',headers:{Cookie:f.cookie},body:{document:autonomousPolicy()}})
 const brief={brand:'Riverside',product:'Exhibit',colour:'#691948',hook:'The spring collection',audience:'Public',purpose:'Preview',channel:'website',cta:'See the collection',claimEvidence:'Exhibition programme'}
 const args={payload:brief,idempotency_key:'spring-brief'}
 const save=async()=> (await http('/mcp',{jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'muslin.brief.save',arguments:args}},{Authorization:'Bearer '+grant.token})).json()
 const result=await save()
 assert.ok(result.result?.structuredContent?.id,JSON.stringify(result))
 assert.deepEqual((await save()).result.structuredContent,result.result.structuredContent)
 const briefId=result.result.structuredContent.id
 const png=new PNG({width:36,height:32})
 png.data.fill(158)
 const asset=await call('asset.ingest',{name:'swatch.png',mime:'image/png',origin:'company',source:'Test samples',rightsRef:'Exhibit loan',bytesBase64:PNG.sync.write(png).toString('base64')})
 const assetId=asset.id
 assert.equal((await http('/api/studio/source/'+assetId,null,{Cookie:''})).status,403)
 const use={assetId,briefId,channel:'website',publisher:'Muslin',territory:'Worldwide',audience:brief.audience,purpose:brief.purpose,format:'landscape',alt:'A grey sample'}
 assert.equal((await call('rights.check',use)).allowed,false)
 const permission=await call('rights.record_evidence',{assetId,holder:'Gallery',evidence:'Loan form',handoffs:['files/curator','gallery/curator'],terms:'Website and organic previews only',channels:['website','organic'],territories:['Worldwide','AU','UK'],publishers:['Muslin'],purposes:['Preview'],audiences:['Public','Studio editors'],edits:['crop','text']})
 const made=await (await http('/mcp',{jsonrpc:'2.0',method:'tools/call',id:3,params:{
  name:'muslin.variant.make',arguments:{payload:use,idempotency_key:'website-image'}
 }},{Authorization:'Bearer '+grant.token})).json()
 assert.ok(made.result?.structuredContent?.id,JSON.stringify(made))
 const web=made.result.structuredContent
 const organic=await call('variant.make',{...use,format:'square',channel:'organic'})
 const place=(cut,destination)=>call('placement.publish',{cutId:cut.id,destination,controller:'Gallery'})
 const [a,b,c]=[await place(web,'Home'),await place(web,'Calendar'),await place(organic,'Organic post')]
 const publicResponse=p=>http('/share/'+p.id,null,{Cookie:''})
 const digest=async p=>createHash('sha256').update(new Uint8Array(await (await publicResponse(p)).arrayBuffer())).digest('hex')
 assert.equal(await digest(a),web.digest)
 assert.equal(await digest(c),organic.digest)
 const region=await call('variant.make',{...use,channel:'organic',territory:'AU'})
 const restricted=await place(region,'Regional listing')
 assert.equal((await publicResponse(restricted)).status,410)
 assert.equal((await http('/share/'+restricted.id,null,{Cookie:'','cf-ipcountry':'AU'})).status,410)
 const britain=await place(await call('variant.make',{...use,channel:'organic',territory:'UK'}),'British listing')
 const from=country=>studioResponse(Object.assign(new Request(origin+'/share/'+britain.id),{cf:{country}}),f.env)
 assert.deepEqual([(await from('GB')).status,(await from('US')).status],[200,410])
 const privateBrief=await call('brief.save',{...brief,audience:'Studio editors'})
 const editors=await call('variant.make',{...use,briefId:privateBrief.id,channel:'organic'})
 const desk=await place(editors,'Team only')
 assert.equal((await publicResponse(desk)).status,410)
 assert.equal((await http('/share/'+desk.id)).status,200)
 for(const [destination,recipientId] of [['files','visitor'],['elsewhere','curator']]){
  assert.equal((await http('/api/studio/delivery.prepare',{cutId:web.id,destination,recipientId,ctaUrl:'https://gallery.example.com/visit'})).status,422)
 }
 const prepared=await call('delivery.prepare',{cutId:web.id,destination:'files',recipientId:'curator',ctaUrl:'https://gallery.example.com/visit'})
 const deliveryId=prepared.manifest.deliveryId
 assert.equal((await http('/permission/'+deliveryId)).status,200)
 await call('placement.remove',{deliveryId})
 assert.equal((await http('/permission/'+deliveryId)).status,404)
 assert.equal((await http('/api/studio/job.status',{key:'sample',reconcile:true})).status,403)
 assert.equal((await http('/api/studio/generation.start',{key:'sample'})).status,403)
 const config=(await import('./bindings/delivery.mjs')).default
 f.env.MUSLIN_DELIVERY=config({token:'synthetic'})
 const provider=await call('delivery.prepare',{cutId:web.id,destination:'gallery',recipientId:'curator',provider:true,ctaUrl:'https://gallery.example.com/visit'})
 const providerId=provider.manifest.deliveryId
 f.sqlite.prepare("UPDATE studio_delivery SET body=json_set(body,'$.handoff.status','placed') WHERE id=?").run(providerId)
 const network=t.mock.method(globalThis,'fetch',async()=>{throw Error('No transport expected')})
 f.sqlite.exec('UPDATE agent_door_state SET local_paused=1')
 const held=await call('placement.reconcile',{deliveryId:providerId})
 assert.equal(held.removal,null)
 assert.equal(held.issue,'paused')
 assert.equal(network.mock.callCount(),0)
 f.sqlite.exec('UPDATE agent_door_state SET local_paused=0')
 const change=await call('rights.record_withdrawal',{grantId:permission.id,channel:'website',reason:'Exhibition loan changed'})
 assert.deepEqual(change.affected.map(p=>p.id).sort(),[a.id,b.id,'delivery_'+providerId].sort())
 assert.equal((await http('/permission/'+providerId)).status,404)
 assert.equal(network.mock.callCount(),0)
 for(const p of [a,b])assert.equal((await publicResponse(p)).status,410)
 assert.equal(await digest(c),organic.digest)
 const archive=await call('archive.export')
 const restore=await call('archive.restore',{archive,sha256:archive.sha256})
 assert.equal(restore.status,'restored')
 const results=await call('archive.search',{historyId:restore.historyId,query:providerId})
 assert.ok(results.matches.some(item=>item.kind==='deliveries'&&item.reference===providerId))
 const {grant:archiveGrant}=await (await f.grant('studio:archive','muslin-archive')).json()
 const agentArchive=async(action,payload)=> (await http('/mcp',{jsonrpc:'2.0',method:'tools/call',id:2,params:{
  name:'muslin.archive.'+action,arguments:{payload,idempotency_key:crypto.randomUUID()}
 }},{Authorization:'Bearer '+archiveGrant.token})).json()
 const exported=await agentArchive('export',{})
 const reference=exported.result.structuredContent
 assert.ok(reference?.archiveId && reference.sha256 && !reference.snapshot)
 const recovered=await agentArchive('restore',reference)
 assert.equal(recovered.result.structuredContent?.status,'unchanged')
 const pause=paused=>f.request('/agents/api/pause',{headers:{Cookie:f.cookie},body:{paused}})
 assert.equal((await pause(true)).status,200)
 assert.equal(refusal(await agentArchive('export',{})),'agents_paused')
 assert.equal((await pause(false)).status,200)
 assert.equal((await publicResponse(a)).status,410)
})

test('eligible sponsors in one studio see only their own job handles, keys and resources', async t => {
 const {studioResponse}=await import('../src/studio/routes.ts')
 const f=await fixture(t,{paired:true})
 f.sqlite.exec("UPDATE oa_operators SET role='admin' WHERE id='member-native'; UPDATE bs_team SET business_role='admin'")
 await f.adopt(autonomousPolicy())
 const scope=[...scoped,'studio:evidence:cut'].join(' ')
 const owner=await f.token({scope})
 const admin=await f.token({scope,sub:'member-business',email:'member@example.test',act:{sub:'member-agent',name:'Member agent',specialist:'media'}})
 const rpc=async(token,method,params)=> (await studioResponse(new Request(origin+'/mcp',{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+token},
  body:JSON.stringify({id:1,jsonrpc:'2.0',method,params})
 }),f.env)).json()
 const status=(token,payload)=>rpc(token,'tools/call',{name:'muslin.job.status',arguments:{payload}})
 const resource=(token,uri)=>rpc(token,'resources/read',{uri})
 const capture=async token=>{
  const plan=await rpc(token,'tools/call',{name:'muslin.capture.prepare',arguments:{
   idempotency_key:crypto.randomUUID(),payload:{runner:'browser',projectId:'exhibit',workspaceId:'private',
    rightsRef:'exhibit',environment:{demo:true,name:'Museum'},sessionId:'visit',
    target:{"origin": "https://gallery.example.test", "url": "https://gallery.example.test/visit", "sessionCheckURL": "https://gallery.example.test/session", "viewport": {"width": 1280, "height": 800}},steps:[{id:'visit',action:{type:'observe'},expect:'main'}]}
  }})
  assert.ok(plan.result?.structuredContent?.id,JSON.stringify(plan))
  return plan.result.structuredContent.id
 }
 const ownerId=await capture(owner),adminId=await capture(admin)
 for(const [token,ours,theirs] of [[admin,adminId,ownerId],[owner,ownerId,adminId]]){
  assert.equal((await status(token,{captureId:ours})).result?.structuredContent?.plan?.id,ours)
  assert.equal(refusal(await status(token,{captureId:theirs})),refusal(await status(token,{captureId:crypto.randomUUID()})))
  assert.equal(refusal(await resource(token,'muslin://capture/'+theirs)),'resource_unavailable')
  assert.ok((await resource(token,'muslin://capture/'+ours)).result?.contents?.length)
 }
 const {PNG}=await import('pngjs')
 const image=new PNG({width:30,height:30})
 image.data.fill(200)
 const native=async(action,input)=>{
  const res=await studioResponse(new Request(origin+'/api/studio/'+action,{method:'POST',
   headers:{Origin:origin,Cookie:f.cookie,'Content-Type':'application/json'},body:JSON.stringify(input)}),f.env)
  const value=await res.json()
  assert.equal(res.status,200,JSON.stringify(value))
  return value
 }
 const asset=await native('asset.ingest',{name:'exhibit.png',mime:'image/png',origin:'company',source:'Test sample',rightsRef:'Exhibit',bytesBase64:PNG.sync.write(image).toString('base64')})
 const brief=await native('brief.save',{brand:'Museum',product:'Exhibit',colour:'#192845',hook:'Visit the museum',cta:'Visit',claimEvidence:'Programme',audience:'Public',purpose:'Preview',channel:'website'})
 await native('rights.record_evidence',{assetId:asset.id,holder:'Gallery',evidence:'Loan form',terms:'Website',channels:['website'],publishers:['Muslin'],audiences:['Public'],territories:['Worldwide'],purposes:['Preview'],edits:['crop','text']})
 const {id:jobId}=await native('variant.make',{assetId:asset.id,briefId:brief.id,channel:'website',publisher:'Muslin',territory:'Worldwide',purpose:'Preview',format:'landscape',alt:'Visit the museum'})
 const findCuts=async token=>(await rpc(token,'tools/call',{name:'muslin.cut.find',arguments:{payload:{assetId:asset.id}}})).result.structuredContent.items
 assert.deepEqual((await findCuts(owner)).map(c=>c.id),[jobId])
 assert.deepEqual(await findCuts(admin),[])
 assert.equal((await status(owner,{jobId})).result?.structuredContent?.id,jobId)
 const missing=await status(admin,{jobId:crypto.randomUUID()})
 assert.ok(refusal(missing))
 assert.equal(refusal(await status(admin,{jobId})),refusal(missing))
 assert.ok((await resource(owner,'muslin://job/'+jobId)).result?.contents?.length)
 assert.equal(refusal(await resource(admin,'muslin://job/'+jobId)),'resource_unavailable')
 f.sqlite.prepare("INSERT INTO studio_generation_jobs(company_id,workspace_id,request_key,fingerprint,credential_id,state,encumbered_micros,job) VALUES(?,?,?,?,?,?,?,?)")
  .run(origin,'studio:'+personId,'exhibit','sample','test','uncertain',10,JSON.stringify({id:'owner-draft',state:'uncertain'}))
 assert.equal((await status(owner,{key:'exhibit'})).result?.structuredContent?.id,'owner-draft')
 const other=await status(admin,{key:'exhibit'})
 assert.ok(refusal(other),JSON.stringify(other))
 assert.equal(refusal(other),refusal(await status(admin,{key:'unrelated'})))
 assert.equal(f.sqlite.prepare('SELECT version FROM studio_generation_jobs').get().version,1)
})

test('erasure removes an approved original and its replay without cancelling another held upload',async t=>{
 const {studioResponse}=await import('../src/studio/routes.ts')
 const {PNG}=await import('pngjs')
 const f=await fixture(t,{paired:true})
 const policy=autonomousPolicy()
 await f.adopt({...policy,rules:[...policy.rules,{
  id:'approval-for-originals',class:'sensitive',do:'approval',approver:['sponsor'],wait:'PT1H',
 }]})
 const token=await f.token({scope:'studio:edit studio:erasure studio:capture'})
 const http=async(path,body)=> (await studioResponse(new Request(origin+path,{
  method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',
   ...(path==='/mcp'?{Authorization:'Bearer '+token}:{Cookie:f.cookie})},
  ...(body?{body:JSON.stringify(body)}:{})
 }),f.env)).json()
 const invoke=(action,payload,key)=>http('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',
  params:{name:'muslin.'+action,arguments:{payload,idempotency_key:key}}})
 const approve=async held=>{
  assert.equal(refusal(held),'approval_required')
  const path='/agents/api/approvals/'+held.result._meta['com.runeditrun/error'].approval.id
  const {approval}=await http(path)
  const decided=await http(path+'/approve',{revision:approval.revision,summary_sha256:approval.summary_sha256})
  assert.equal(decided.approval?.state,'executed',decided.approval?.code)
 }
 function swatch(name,colour){
  const png=new PNG({width:36,height:32})
  png.data.fill(colour)
  return {name,mime:'image/png',origin:'company',source:'Studio palette',rightsRef:'Swatch study',bytesBase64:PNG.sync.write(png).toString('base64')}
 }
 const original=swatch('sample-indigo.png',133),other=swatch('sample-blue.png',123)
 const ingest=()=>invoke('asset.ingest',original,'indigo-upload')
 await approve(await ingest())
 const assetId=(await ingest()).result.structuredContent.id
 assert.ok(assetId)
 assert.equal(refusal(await invoke('asset.ingest',other,'blue-upload')),'approval_required')
 const retained=value=>f.sqlite.prepare('SELECT count(*) AS n FROM agent_door_approvals WHERE instr(saved,?)').get(value).n
 // Once the call is over, only the library holds the file.
 assert.equal(retained(original.bytesBase64),0)
 assert.equal(retained(other.bytesBase64),1)
 const erase=()=>invoke('proof.erase',{assetId},'remove-indigo')
 await approve(await erase())
 assert.equal((await erase()).result.structuredContent.erased,true)
 assert.equal(retained(original.bytesBase64),0)
 assert.equal(retained(other.bytesBase64),1)
 const rows=f.sqlite.prepare("SELECT row FROM agent_door_audit WHERE json_extract(row,'$.tool')='muslin.proof.erase' ORDER BY sequence").all().map(entry=>JSON.parse(entry.row))
 assert.equal(rows[1].decision_id,rows[0].id)
 assert.equal(rows[1].outcome,'done')
 assert.equal(refusal(await ingest()),'subject_erased')
 assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM agent_door_calls WHERE instr(outcome,?)').get(original.name).n,0)

 // A capture stores a manifest as well as the original in approval custody.
 const samples=(await import('./studio-samples.mjs')).default().values
 const {journey}=JSON.parse(await readFile(new URL('../agent-surface.json',import.meta.url)))
 const receipts={}
 for(const action of ['capture.prepare','capture.start','capture.attach']){
  const step=journey.find(item=>item.id===action)
  const payload=JSON.parse(JSON.stringify(step.args.payload),(_,value)=>{
   if(value?.$fixture)return samples[value.$fixture]
   if(value?.$from)return receipts[value.$from][value.pointer.slice(1)]
   return value
  })
  const call=()=>invoke(action,payload,action)
  await approve(await call())
  receipts[action]=(await call()).result.structuredContent
  if(action==='capture.attach'){
   assert.equal(retained(samples.frame),0)
   await approve(await invoke('proof.erase',{assetId:receipts[action].asset.id},'erase-frame'))
   assert.equal(refusal(await call()),'subject_erased')
   for(const value of [samples.frame,samples.takeId,samples.frameHash]){
    assert.equal(retained(value),0)
    assert.equal(f.sqlite.prepare(`SELECT count(*) AS n FROM agent_door_audit
     WHERE instr(row,?) OR instr(evidence,?)`).get(value,value).n,0)
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM agent_door_calls WHERE instr(outcome,?)').get(value).n,0)
   }
   assert.equal(retained(other.bytesBase64),1)
  }
 }
})
