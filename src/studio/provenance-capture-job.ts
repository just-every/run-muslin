import { ingest, ingestObservedCapture } from './library/index.ts'
import { attachmentBytes, fingerprint, matchesBytes, sameFacts } from './provenance.ts'
import { captureFile, captureReceipt, prepareCapture, type Capture, type ObserveCapture } from './provenance-capture.ts'
import { Store, Refusal, field, type Input } from './store.ts'

export async function capture(store: Store, action: string, input: Input, observe?: ObserveCapture) {
 if (action === 'capture.prepare') return store.save('capture', await prepareCapture(input))

 const id = field(input, 'captureId')
 const capture = await store.get<Capture>('capture', id)
 if (capture.actor !== store.actor) throw new Refusal('Unknown capture', 404)
 if (!capture.plan) throw new Refusal('Prepare a scoped capture plan for this take', 409)
 // Only the newest event of each state can affect status. Keep an earlier
 // cancellation visible even when later attachment receipts exist.
 const events = async () => {
  const rows = await store.db.prepare(`SELECT id, actor, created_at, body FROM studio_records
   WHERE id IN (SELECT id FROM (SELECT id,row_number() OVER (PARTITION BY json_extract(body,'$.state') ORDER BY created_at DESC,rowid DESC) AS age
     FROM studio_records WHERE kind='capture-event' AND json_extract(body,'$.captureId')=?) WHERE age=1)
   ORDER BY created_at DESC,rowid DESC`).bind(id)
   .all<{id:string;actor:string;created_at:string;body:string}>()
  return rows.results.map(row => ({
   ...JSON.parse(row.body) as {state:string}, id:row.id, actor:row.actor, createdAt:row.created_at,
  }))
 }
 const history = await events()
 const cancelled = history.some(event => event.state === 'cancelled')
 const authorizedRun = async (startId: string) => {
  const start = await store.get<{captureId: string; state: string; planSha256: string}>('capture-event', startId)
  if (start.actor !== store.actor || start.captureId !== id || start.state !== 'awaiting_runner' || start.planSha256 !== capture.sha256) {
   throw new Refusal('Select the authorized capture invocation', 409)
  }
  return start
 }
 const observation = async (startId: string) => {
  const result = await observe?.({ captureId: id, startId, actor: store.actor, capture })
  if (result === undefined || result === null) return undefined
  const manifest = captureReceipt(capture, result)
  if (manifest.invocation?.captureId !== id || manifest.invocation.startId !== startId) {
   throw new Refusal('Runner observation belongs to another invocation', 409)
  }
  return manifest
 }
 if (action === 'job.status') {
  const startId = input.startId === undefined
   ? history.find(event => event.state === 'awaiting_runner')?.id : field(input, 'startId')
  if (startId) await authorizedRun(startId)
  const manifest = startId ? await observation(startId) : undefined
  return { plan: capture, last: history[0], cancelled, startId,
   ...(manifest && { take: { takeId: manifest.takeId, state: manifest.state, stop: manifest.stop,
    missingSteps: manifest.steps.filter(step => step.state !== 'verified').map(step => step.id) } }) }
 }
 if (cancelled) throw new Refusal('Capture cancelled', 409)
 if (action === 'job.cancel') return store.save('capture-event', {captureId: id, state: 'cancelled'})
 if (action === 'capture.start') {
  const run = await store.save('capture-event', {captureId: id, state: 'awaiting_runner', planSha256: capture.sha256})
  return { captureId: id, startId: run.id, planSha256: capture.sha256, plan: capture.plan, runner: capture.runner, maxSeconds: 900 }
 }
 if (action !== 'capture.attach') throw new Refusal('Unknown capture action', 404)

 const startId = field(input, 'startId')
 await authorizedRun(startId)
 const stepId = field(input, 'stepId')
 const filename = field(input, 'file')
 const receipt = captureFile(capture, input.manifest, stepId, filename)
 const { manifest, step, file, originalSha256 } = receipt
 const bytesBase64 = field(input, 'bytesBase64', 12 * 1024 * 1024)
 if (!await matchesBytes(file, attachmentBytes(bytesBase64))) throw new Refusal('Attachment bytes differ from the step receipt')
 const stepSha256 = await fingerprint(step)
 const observed = await observation(startId)
 const verified = observed !== undefined
 if (verified && !sameFacts(observed, manifest)) throw new Refusal('Attachment differs from the scoped runner observation', 409)
 if ((await events()).some(event => event.state === 'cancelled')) {
  throw new Refusal('Capture cancelled', 409)
 }

 const assetInput = {
  name: filename, source: (verified ? 'capture:' : 'capture-supplied:') + id + ':' + startId + ':' + manifest.takeId + ':' + stepId + ':' + filename,
  rightsRef: capture.plan.rightsRef, origin: 'product', mime: file.mediaType, bytesBase64,
  capturedAt: step.startedAt,
  evidence: { environment: capture.plan.environment, target: manifest.target, stop: manifest.stop ?? null,
   takeId: manifest.takeId, planSha256: capture.sha256, stepId, stepSha256, originalSha256,
   ...(verified && { sessionId: capture.plan.sessionId, step }) },
 }
 const asset = verified
  ? await ingestObservedCapture(store.db, store.actor, assetInput, {
   status: 'verified', kind: 'product-capture', captureId: id, startId, planSha256: capture.sha256,
   takeId: manifest.takeId, stepId, originalSha256, stepSha256, outputSha256: file.sha256,
  })
  : await ingest(store.db, store.actor, assetInput)
 const state = verified ? 'verified' : 'private'
 const eventId = (await fingerprint(['capture-attachment', id, asset.id])).slice(0, 40)
 const event = store.db.prepare('SELECT id FROM studio_records WHERE id=?').bind(eventId)
 if (!await event.first()) {
  try {
   await store.save('capture-event', { captureId: id, startId, state: verified && manifest.state === 'complete' ? 'attached' : state,
    assetId: asset.id, stepId,
    takeState: manifest.state, stop: manifest.stop }, [asset.id], undefined, eventId)
  } catch (error) {
   if (!await event.first()) throw error
  }
 }
 return { captureId: id, state, asset }
}
