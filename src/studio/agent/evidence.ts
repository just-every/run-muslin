import { ToolRefusal } from '../../modules/agent-door/index.ts'
import { owned } from '../proof/data.ts'
import { customerOriginals } from '../import-consent.ts'
import { field, Refusal, type Input, type Store } from '../store.ts'
import { isRecord } from './native.ts'

type Scopes = readonly string[]

export function requireEvidence(scopes: Scopes, scope: string) {
  if (!scopes.includes(scope)) throw new ToolRefusal('insufficient_scope',
    `Reading this evidence needs ${scope}.`, { scope, next: 'Report the required scope to your sponsor.' })
}

// A known job ID must not turn a placement or rights read into draft access.
// Include superseded selections so the original managed undo path stays usable.
export async function checkCut(store: Store, id: string, scopes: Scopes) {
  const cut = await store.db.prepare(`
    SELECT EXISTS(SELECT 1 FROM studio_records
      WHERE kind IN ('placement','managed-revision') AND json_extract(body,'$.cutId')=?) AS placed
    FROM studio_records WHERE kind='cut' AND id=? AND actor=?
  `).bind(id, id, store.actor).first<{ placed: number }>()
  if (!cut) throw new Refusal('Unknown cut', 404)
  if (!cut.placed) requireEvidence(scopes, 'studio:evidence:cut')
}

export async function checkRelatedRead(store: Store, action: string, input: Input, scopes: Scopes) {
  if (action === 'placement.find' && input.serves === true) requireEvidence(scopes, 'studio:resource:placement')
  if (action === 'placement.find' && input.requestId)
    await owned(store.db, store.actor, input.requestId)
  if (action === 'rights.check') {
    if (input.requestId && !input.grantId) requireEvidence(scopes, 'studio:evidence:rights')
    else if (input.cutId) await checkCut(store, field(input, 'cutId'), scopes)
    else {
      const asset = await store.db.prepare('SELECT request_id FROM studio_custody_assets WHERE asset_id=?')
        .bind(field(input, 'assetId')).first<{ request_id: string }>()
      if (asset) await owned(store.db, store.actor, asset.request_id)
    }
  }
  // A customer's words belong to the operator who asked for them. Another operator's agent cannot read them, so it
  // cannot make them public in a use of its own either.
  if ((action === 'variant.make' || action === 'render.start') && input.format === 'contribution' && typeof input.assetId === 'string') {
    const asset = await store.db.prepare('SELECT request_id FROM studio_custody_assets WHERE asset_id=?')
      .bind(input.assetId.trim()).first<{ request_id: string }>()
    if (asset) await owned(store.db, store.actor, asset.request_id)
  }
  if (action === 'job.status' && !input.captureId && !input.planId && !input.key)
    await checkCut(store, field(input, 'jobId'), scopes)
}

// Unlike a read, a completed write replays its original JSON without running
// the serializer again. Check the stored shape, never the age of the record.
// Do not release the idempotency claim or repeat the effect.
export async function checkSavedReceipt(store: Store, action: string, agent: string, key: string | null) {
  const row = await store.db.prepare('SELECT outcome FROM agent_door_calls WHERE agent=? AND key=?')
    .bind(agent, key).first<{ outcome: string }>()
  const saved = row?.outcome && JSON.parse(row.outcome).result
  // A write receipt must be safe even without any additional read grants.
  if (isRecord(saved) && JSON.stringify(saved) === JSON.stringify(await agentResult(store, [], action, saved))) return
  throw new ToolRefusal('private_receipt',
    'The earlier operation completed. Its retained receipt cannot be shared.',
    { next: 'Do not repeat the write. Verify the record with the authorized studio read or ask the sponsor.' })
}

// Apply at the agent boundary, before MCP serializes text, saves approvals or
// returns structured content. Never modify the evidence used for native checks.
const privateField = /^(token|keyMaterial|secret|privateKey|base64|bytesBase64|bearerToken|invitationUrl|objectKey|packet|contact|filmingNotes|comments?|notes?)$/i

// The key in a participant's link opens their private page. A customer can paste one into their own words, so
// the rest of the text stays, and at the same length: a quote is cut by its position in the original.
const participantLink = /(?:https?:\/\/[^\s"'<>/]{1,255})?\/contribute\/[^\s"'<>]+/gi
function withoutLinks(text: string) {
  const left = text.replace(participantLink, link => '[private link]'.padEnd(link.length, '·').slice(0, link.length))
  return left !== text && !text.replace(participantLink, '').trim() ? undefined : left
}

export function safeResult(value: unknown, requests = new Set<string>()): unknown {
  const permitted = (ref: unknown) => isRecord(ref) && typeof ref.requestId === 'string' && requests.has(ref.requestId)
  function project(row: unknown): unknown {
    if (typeof row === 'string') return row.includes('/contribute/') ? withoutLinks(row) : row
    if (Array.isArray(row)) return row.map(project)
    if (!isRecord(row)) return row
    const manifest = row.schema === 'muslin.handoff.v1'
    const fields = []
    for (const [key, item] of Object.entries(row)) {
      if (privateField.test(key)) continue
      // A quote card repeats the participant's words in its alt text. The
      // native handoff retains those words and the grant's complete terms.
      if (key === 'alt' && row.origin === 'customer') continue
      let visible = item
      if (manifest && key === 'grant' && isRecord(item)) {
        const { terms, ...reference } = item
        visible = reference
      }
      if (manifest && key === 'files' && Array.isArray(item) && Array.isArray(row.sources) &&
          row.sources.some(source => isRecord(source) && source.kind === 'customer_evidence')) {
        visible = item.map(({ alt, ...file }) => file)
      }
      if (key === 'custody') {
        if (Array.isArray(item)) visible = item.filter(permitted)
        else if (!permitted(item)) continue
      }
      if (key === 'bindings' && Array.isArray(item))
        visible = item.filter(ref => !isRecord(ref) || !('requestId' in ref) || permitted(ref))
      const projected = project(visible)
      if (projected !== undefined) fields.push([key, projected])
    }
    return Object.fromEntries(fields)
  }
  return project(value)
}

/** A capture as somebody reads it who may not run one. What it types into a form, sometimes a password, stays out. */
function withoutTyped(capture: unknown): unknown {
  if (!isRecord(capture) || !isRecord(capture.plan) || !Array.isArray(capture.plan.steps)) return capture
  const steps = capture.plan.steps.map(step => {
    if (!isRecord(step) || !isRecord(step.action) || step.action.type !== 'fill') return step
    const { value, ...action } = step.action
    return { ...step, action: { ...action, valueNeeds: 'studio:capture' } }
  })
  return { ...capture, plan: { ...capture.plan, steps } }
}

export async function agentResult(store: Store, scopes: Scopes, action: string, value: unknown) {
  const canRead = (kind: string) => scopes.includes('studio:evidence:' + kind)
  const sourceVisible = (asset: unknown) => isRecord(asset) &&
    (asset.origin !== 'customer' && !String(asset.source).startsWith('proof:') ||
      canRead('source') && asset.actor === store.actor)
  // brand.get has standard policy. Claims always go through a sensitive read.
  const brief = (row: Input) => {
    const { claimEvidence, ...fields } = row
    return action === 'brief' && canRead('claim') && row.actor === store.actor ? row : fields
  }
  if (action === 'asset.search' && Array.isArray(value) || action === 'source') {
    // An imported original keeps origin unverified. Its record says whether a customer gave it, and its name can say who.
    const held = canRead('source') ? new Set<string>() : await customerOriginals(store.db)
    const readable = (asset: unknown) => sourceVisible(asset) && !held.has(String((asset as Input).source))
    if (Array.isArray(value)) return safeResult(value.filter(readable))
    if (!readable(value)) return null
  }
  if (action === 'brand.get' && Array.isArray(value)) return safeResult(value.map(brief))
  if (action === 'brief' && isRecord(value)) return safeResult(brief(value))
  if (!scopes.includes('studio:capture')) {
    if (action === 'capture') return safeResult(withoutTyped(value))
    if (action === 'job.status' && isRecord(value) && isRecord(value.plan) && isRecord(value.plan.plan))
      return safeResult({ ...value, plan: withoutTyped(value.plan) })
  }

  if (isRecord(value)) {
    if (action === 'proof.request.status' || action === 'proof-request') {
      const { requestId, state, writtenAnswer, cancellation, refused, waitsForOwner, links, answers, withdrawals, transport } = value
      const count = Array.isArray(withdrawals) ? withdrawals.length : 0
      // `state` stays prepared after a send whose answer was lost, so name each attempt and its own state.
      const sends = Array.isArray(transport) ? transport.map(({ attemptId, linkId, intent, state, createdAt }) => ({ attemptId, linkId, intent, state, createdAt })) : []
      return canRead('status') ? safeResult({ requestId, state, ...writtenAnswer ? { writtenAnswer } : {}, ...cancellation ? { cancellation } : {}, ...refused ? { refused } : {}, ...waitsForOwner ? { waitsForOwner } : {}, sends, links, answers, withdrawalCount: count, withdrawals })
        : { requestId, state, withdrawalCount: count }
    }
    // Writes return stable references. Reading the attached participant text or
    // an excerpt (including all omitted text) is a separately authorized read.
    if (action === 'proof.source.attach') {
      const { sourceId, sourceRevision, receiptId, attachedBy, attachedAt, gaps } = value
      return { sourceId, sourceRevision, receiptId, attachedBy, attachedAt, gaps }
    }
    if (action === 'proof.story.edit') {
      const { id, version, actor, at } = value
      return { id, version, actor, at }
    }
  }

  const grantRead = action === 'grant' || action === 'grant.find'
  const rightsRead = canRead('rights') && ['rights.check', 'placement.find', 'placement', 'job.status', 'job'].includes(action)
  // A participant grant names the speaker as actor. Check the native request
  // owner, never the actor label or a caller-supplied participant ID.
  const requests = new Set<string>()
  if (grantRead || rightsRead) {
    const rows = await store.db.prepare('SELECT id FROM proof_requests WHERE owner=?')
      .bind(store.actor).all<{ id: string }>()
    for (const row of rows.results) requests.add(row.id)
  }
  function visible(grant: unknown) {
    if (!isRecord(grant)) return false
    if (!grant.custody) return grant.actor === store.actor
    return isRecord(grant.custody) && typeof grant.custody.requestId === 'string' && requests.has(grant.custody.requestId)
  }
  if (action === 'grant' && !visible(value)) return null
  if (action === 'grant.find' && isRecord(value) && Array.isArray(value.items))
    return safeResult({ items: value.items.filter(visible) }, requests)
  return safeResult(value, requests)
}
