import type { Manifest, Timeline, Variant } from './media/types.ts'
import { parseTimeline, RenderError, selectVariant } from './media/validate.ts'
import { validateMedia } from './library/format.ts'
import { ingest, readSelection, type Asset } from './library/index.ts'
import { attachmentBytes, fingerprint, isDigest, matchesBytes, sameFacts } from './provenance.ts'
import type { RenderPlan, ReplayRender } from './provenance-render.ts'
import { Store, Refusal, field, hash, type Input, type Row } from './store.ts'
import { permissions, useFor, requireUse } from './permissions.ts'
import type { Brief, Cut } from './cuts.ts'

interface Edit { timeline: Timeline; briefId: string; assetIds: string[]; digest: string; document?: string }

// Preserve the previous private editing budget (20 originals of 8 MiB).
const editMiB = 160
const renderMiB = 24
const encoder = new TextEncoder()
const formats = {
  'video.mp4': { mime: 'video/mp4', role: 'video', format: 'mp4' },
  'still.png': { mime: 'image/png', role: 'still', format: 'png' },
  'captions.vtt': { mime: 'text/vtt', role: 'captions', format: 'vtt' },
  'preview.png': { mime: 'image/png', role: 'placement-preview', format: 'png' },
} as const

function timelineFrom(document: string) {
  try {
    return parseTimeline(JSON.parse(document))
  } catch (error) {
    throw new Refusal(error instanceof RenderError ? error.message : 'Supply a valid timeline JSON document')
  }
}

export async function edit(store: Store, input: Input) {
  field(input, 'document', 250000)
  const document = input.document as string
  const encoded = encoder.encode(document)
  if (encoded.length > 512 * 1024) throw new Refusal('Timeline exceeds 512 KiB')
  const timeline = timelineFrom(document)
  if (!sameFacts(timeline, input.timeline)) throw new Refusal('Use the exact saved timeline document')
  const briefId = field(input, 'briefId')
  await store.get<Brief>('brief', briefId)
  const assetIds = [...new Set(Object.values(timeline.sources).map(source => source.revision))]
  if (!assetIds.length) throw new Refusal('Select at least one exact source revision')
  const digests = new Map<string, string>()
  for await (const { asset } of readSelection(store.db, assetIds, editMiB)) digests.set(asset.id, asset.digest)
  for (const [key, source] of Object.entries(timeline.sources)) {
    if (source.sha256 && source.sha256 !== digests.get(source.revision)) throw new Refusal('Resolve the source digest for ' + key)
  }
  return store.save<Edit>('edit', { briefId, assetIds, timeline, document, digest: await hash(encoded) }, assetIds)
}

function chooseVariant(timeline: Timeline, id: string) {
  try {
    return selectVariant(timeline, id)
  } catch (error) {
    throw new Refusal(error instanceof Error ? error.message : 'Unknown render variant')
  }
}

function sourceKeys(timeline: Timeline, variant: Variant) {
  const keys = new Set<string>()
  const add = (key?: string) => { if (key) keys.add(key) }
  for (const scene of timeline.scenes) {
    add(scene.shot?.source)
    scene.graphics?.forEach(layer => add(layer.source))
    scene.text?.forEach(layer => add(layer.font))
  }
  timeline.audio?.forEach(track => add(track.source))
  for (const cue of timeline.captions ?? []) {
    add(cue.original?.source)
    add(cue.original?.transcript)
    if (variant.captionStyle) add(variant.captionStyle.font)
  }
  add(variant.hook?.font)
  add(variant.cta?.font)
  variant.disclosures?.forEach(layer => add(layer.font))
  return keys
}

function sourceFacts(asset: Asset): RenderPlan['sources'][string] {
  const { digest, byteLength, origin, provenance } = asset
  return { digest, byteLength, origin, provenance }
}

async function prepareRender(store: Store, input: Input, saved: Row<Edit>, brief: Row<Brief>) {
  const variant = chooseVariant(saved.timeline, field(input, 'variant'))
  const destination = saved.timeline.destinations[variant.destination]
  const { file } = input
  if ((file !== 'still.png' && file !== 'video.mp4') || !variant.outputs.includes(formats[file].format) ||
      !destination?.formats.includes(formats[file].format) ||
      !destination.sizes.some(size => size.width === variant.width && size.height === variant.height)) {
    throw new Refusal('Select an allowed still or video rendition for this destination')
  }
  const facts = new Map<string, RenderPlan['sources'][string]>()
  const keys = [...sourceKeys(saved.timeline, variant)]
  const ids = keys.map(key => {
    if (!Object.hasOwn(saved.timeline.sources, key)) throw new Refusal('Unknown timeline source ' + key)
    return saved.timeline.sources[key].revision
  })
  if (!ids.length) throw new Refusal('Select at least one original for verified rendering')
  for await (const { asset } of readSelection(store.db, ids, renderMiB)) facts.set(asset.id, sourceFacts(asset))
  for (const key of keys) {
    const source = saved.timeline.sources[key]
    const asset = facts.get(source.revision)!
    const origin = asset.origin === 'product' ? 'product-capture' : asset.origin === 'customer' ? 'customer-recording' : asset.origin
    if (origin === 'unverified' || origin !== source.origin || (source.sha256 && source.sha256 !== asset.digest)) {
      throw new Refusal('Resolve the source origin and digest for ' + key)
    }
  }
  const sources = Object.fromEntries(facts)
  const edits = new Set(['edit', 'text'])
  for (const { id, shot, graphics } of saved.timeline.scenes) {
    if (graphics?.some(layer => layer.fit === 'cover')) edits.add('crop')
    if (!shot) continue
    const framing = { ...shot, ...(Object.hasOwn(variant.framing ?? {}, id) ? variant.framing?.[id] : undefined) }
    if (framing.crop || framing.zoom || framing.fit !== 'contain') edits.add('crop')
    if (saved.timeline.sources[shot.source]?.kind === 'video') edits.add('trim')
    if (shot.redactions?.length) edits.add('redact')
  }
  if (saved.timeline.audio?.length) edits.add('trim')
  const use = useFor({ ...input, audience: brief.audience, channel: destination.channel }, [...facts.keys()], crypto.randomUUID(), [...edits])
  const { grantIds, disclosures } = requireUse(await permissions(store), use)
  const duration = saved.timeline.scenes.reduce((total, scene) => total + scene.durationMs, 0)
  for (const disclosure of disclosures) {
    if (!variant.disclosures?.some(layer => layer.text === disclosure &&
      (!layer.range || layer.range.startMs === 0 && layer.range.endMs === duration))) {
      throw new Refusal('Include each required disclosure and attribution throughout the edit')
    }
  }
  const plan: RenderPlan = { editId: saved.id, timelineSha256: saved.digest, variant: variant.id, file,
    alt: variant.altText ?? field(input, 'alt', 1000), use, grantIds: grantIds.sort(), disclosures: disclosures.sort(), sources }
  const planSha256 = await fingerprint(plan)
  const record = await store.save('render-plan', { plan, planSha256 }, use.assetIds)
  return { planId: record.id, planSha256, state: 'authorized', file, disclosures: plan.disclosures }
}

export async function renderStatus(store:Store,planId:string){
 const record=await store.get<{plan:RenderPlan;planSha256:string}>('render-plan',planId)
 if(record.actor!==store.actor)throw new Refusal('Unknown render-plan',404)
 requireUse((await permissions(store)).filter(g=>record.plan.grantIds.includes(g.id)),record.plan.use)
 return record
}

export async function attachRender(store: Store, input: Input, replay?: ReplayRender) {
  const saved = await store.get<Edit>('edit', field(input, 'editId'))
  const brief = await store.get<Brief>('brief', saved.briefId)
  if (input.manifest === undefined && input.bytesBase64 === undefined) return prepareRender(store, input, saved, brief)

  const manifest = input.manifest as Manifest
  const filename = field(input, 'file') as keyof typeof formats
  const format = Object.hasOwn(formats, filename) ? formats[filename] : undefined
  if (!manifest || !['render', 'preview'].includes(manifest.operation) || manifest.timelineSha256 !== saved.digest ||
      manifest.project !== saved.timeline.project || manifest.revision !== saved.timeline.revision ||
      !format || !Array.isArray(manifest.artifacts) || manifest.artifacts.length > 4) {
    throw new Refusal('Match the artifact to the exact saved timeline')
  }
  const selected = manifest.artifacts.filter(item => item?.file === filename)
  const artifact = selected[0]
  const bytesBase64 = field(input, 'bytesBase64', 12 * 1024 * 1024)
  const bytes = attachmentBytes(bytesBase64)
  if (selected.length !== 1 || artifact.role !== format.role || !isDigest(artifact.sha256) ||
      !await matchesBytes(artifact, bytes)) throw new Refusal('Artifact bytes differ from its receipt')

  if (input.planId === undefined) {
    const asset = await ingest(store.db, store.actor, { name: filename, mime: format.mime, origin: 'unverified',
      source: 'offline-render:' + saved.id + ':' + filename, rightsRef: 'Private render attachment', bytesBase64,
      evidence: { editId: saved.id, timelineSha256: saved.digest, variant: field(manifest, 'variant'), sha256: artifact.sha256 } })
    return { state: 'private', asset }
  }
  if (!replay) throw new Refusal('A trusted replay is unavailable for this render plan', 409)
  const record = await renderStatus(store,field(input,'planId'))
  const { plan, planSha256 } = record
  if (record.actor !== store.actor || plan.editId !== saved.id || plan.file !== filename ||
      plan.variant !== manifest.variant || plan.timelineSha256 !== saved.digest || manifest.operation !== 'render' ||
      (input.alt !== undefined && field(input, 'alt', 1000) !== plan.alt)) {
    throw new Refusal('Select the authorized edit, variant and output', 409)
  }

  const checkRights = async () => {
    const outcome = requireUse((await permissions(store)).filter(grant => plan.grantIds.includes(grant.id)), plan.use)
    if (!sameFacts(plan.grantIds, outcome.grantIds.sort()) || !sameFacts(plan.disclosures, outcome.disclosures.sort())) {
      throw new Refusal('Render rights or disclosures changed. Prepare a new plan.', 409)
    }
  }
  await checkRights()
  const document = saved.document ?? field(input, 'document', 250000)
  if (await fingerprint(plan) !== planSha256 || await hash(encoder.encode(document)) !== plan.timelineSha256) throw new Refusal('Supply the original timeline document')
  const originals = new Map<string, { bytes: Uint8Array; sha256: string }>()
  for await (const { asset, bytes } of readSelection(store.db, plan.use.assetIds, renderMiB)) {
    const id = asset.id
    if (!sameFacts(sourceFacts(asset), plan.sources[id])) throw new Refusal('An authorized source changed', 409)
    originals.set(id, { bytes, sha256: asset.digest })
  }

  let verified: Manifest
  try {
    verified = await replay({ plan, planSha256, document, originals })
  } catch (error) {
    if (error instanceof Refusal) throw error
    throw new Refusal(error instanceof RenderError ? error.message : 'Trusted render replay could not finish', 409)
  }
  if (!sameFacts(verified, manifest)) throw new Refusal('Offline render differs from the authorized replay', 409)
  await validateMedia(format.mime, bytes, filename)
  await checkRights()

  const refs = Object.fromEntries(Object.entries(plan.sources).map(([id, asset]) => [id, asset.digest]))
  const cut: Cut = { use: plan.use, briefId: brief.id, format: plan.variant,
    hook: verified.hook?.text ?? brief.hook, cta: verified.cta?.text ?? brief.cta, alt: plan.alt,
    digest: artifact.sha256, sourceDigest: refs[plan.use.assetIds[0]], sources: refs, grantIds: plan.grantIds,
    disclosure: verified.disclosures.join(' · '), origin: [...new Set(Object.values(plan.sources).map(asset => asset.origin))].join(', '),
    mime: format.mime, editId: saved.id, manifest: verified }
  const provenance = { status: 'verified' as const, planId: record.id, planSha256, outputSha256: artifact.sha256 }
  const existing = store.db.prepare("SELECT id FROM studio_records WHERE id=? AND kind='cut'").bind(plan.use.revision)
  const previous = async () => {
    const result = await store.get<Cut & { provenance: typeof provenance }>('cut', plan.use.revision)
    if (!sameFacts(result.provenance, provenance) || result.alt !== cut.alt) throw new Refusal('This render plan already has an output', 409)
    return result
  }
  if (await existing.first()) return previous()
  try {
    return await store.save('cut', { ...cut, provenance }, plan.use.assetIds, bytes, plan.use.revision)
  } catch (error) {
    if (await existing.first()) return previous()
    throw error
  }
}
