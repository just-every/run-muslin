import { refuseCancelled } from "./cancellation.ts"
import { clipSource, clipWrites, prepareClip, readClip, type ClipReview } from "./clip-media.ts"
import {
  conflict, id, invalid, json, now, owned, unpack, key, type Db, type RequestRow, type RevisionRow, type ReviewRow,
} from "./data.ts"
import { currentLink, issueLink, lifetime, packetView } from "./requests.ts"
import { getRevision, type Clip, type Material, type Measurement } from "./revisions.ts"
import { findSource } from "./sources.ts"
import { choices, type Specification } from "./terms.ts"

export type ReviewMaterial =
  | { kind: "quote"; quotation: string; disclosure: string }
  | ClipReview
  | { kind: "story"; title: string; customer: string; sections: { section: string; statement: string; measurement: Measurement | null }[]; disclosure: string }

async function projection(db: Db, request: RequestRow, material: Exclude<Material, Clip>): Promise<Exclude<ReviewMaterial, ClipReview>> {
  if (material.kind === "story") {
    if (!material.factual.length) return invalid("Ground at least one story claim before requesting confirmation.")
    return {
      kind: "story", title: material.title, customer: material.customer,
      sections: material.factual,
      disclosure: material.disclosure,
    }
  }
  await findSource(db, request.id, material.sourceId)
  return { kind: "quote", quotation: material.quotation, disclosure: material.disclosure }
}

// Older clip snapshots have no prepared media and cannot authorize playback or confirmation.
const preparedMaterial = "json_type(material, '$.sha256') = 'text'"

async function clipProjection(db: Db, revision: RevisionRow, clip: Clip, value: unknown) {
  const original = await clipSource(db, revision, clip)
  const existing = await db.prepare(`SELECT material FROM proof_reviews
    WHERE request_id = ? AND revision_id = ? AND version = ? AND ${preparedMaterial} LIMIT 1`)
    .bind(revision.request_id, revision.id, revision.version).first<{ material: string }>()
  if (existing) {
    const material = unpack<ClipReview>(existing.material)
    if (value !== undefined) {
      const incoming = await prepareClip(value, revision, clip, original)
      if (json(incoming.material) !== existing.material) return conflict("This revision already has different prepared media.")
    }
    await readClip(db, revision, clip, original, material)
    return { material, bytes: null }
  }
  if (value === undefined) return invalid("Supply the exact revision's prepared clip media before requesting review.")
  return prepareClip(value, revision, clip, original)
}

export async function requestReview(db: Db, actor: string, input: Record<string, unknown>, origin: string, requester: string) {
  const request = await owned(db, actor, input.requestId)
  await refuseCancelled(db, request.id)
  const clientKey = key(input.key, "Review key")
  const ttl = lifetime(input.ttlSeconds)
  const revision = await getRevision(db, request.id, input.revisionId, input.version)
  const offered = choices(input.choices)
  const spec = unpack<Specification>(request.specification)
  if (spec.disclosure && offered.some(choice => choice.scope.disclosure !== spec.disclosure?.wording)) {
    return invalid("Each term must use the supported disclosure wording.")
  }
  const body = unpack<Material>(revision.body)
  if (body.kind !== "clip" && input.clipMedia !== undefined) return invalid("Only clip reviews use prepared media.")
  const { material, bytes } = body.kind === "clip"
    ? await clipProjection(db, revision, body, input.clipMedia)
    : { material: await projection(db, request, body), bytes: null }
  const row: ReviewRow = {
    id: id(), request_id: request.id, revision_id: revision.id, version: revision.version,
    terms: json(offered), material: json(material), created_at: now(),
  }
  const link = await issueLink(db, request, origin, ttl, row, requester)
  await db.batch([
    db.prepare(`INSERT INTO proof_reviews (id,request_id,client_key,revision_id,version,terms,material,created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM proof_reviews WHERE request_id = ? AND revision_id = ? AND version = ?
        AND ${preparedMaterial} AND material <> ?)
      ON CONFLICT DO NOTHING`)
      .bind(row.id, row.request_id, clientKey, row.revision_id, row.version, row.terms, row.material, row.created_at,
        row.request_id, row.revision_id, row.version, row.material),
    ...(body.kind === "clip" && bytes ? clipWrites(db, revision, row, body, bytes) : []),
    link,
  ])
  const saved = await db.prepare("SELECT * FROM proof_reviews WHERE request_id = ? AND client_key = ?")
    .bind(request.id, clientKey).first<ReviewRow>()
  if (!saved) return conflict("This revision already has different prepared media.")
  if (saved.revision_id !== row.revision_id || saved.version !== row.version || saved.terms !== row.terms ||
      (body.kind === "clip" && saved.material !== row.material)) {
    return conflict("This review key already belongs to different material or terms.")
  }
  const current = await currentLink(db, request.id, saved.id)
  return {
    requestId: request.id, revision: { id: saved.revision_id, version: saved.version },
    ...(current && current.expires_at > now() ? packetView(current) : { reviewId: saved.id, linkId: current?.id ?? null, state: "unavailable" }),
  }
}
