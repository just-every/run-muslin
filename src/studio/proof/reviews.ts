import {
  conflict, id, invalid, json, missing, now, owned, unpack, key, type Db, type RequestRow, type ReviewRow,
} from "./data.ts"
import { currentLink, issueLink, lifetime, packetView } from "./requests.ts"
import { getRevision, type Material, type Measurement } from "./revisions.ts"
import { findSource } from "./sources.ts"
import { choices, type Specification } from "./terms.ts"

export type ReviewMaterial =
  | { kind: "quote"; quotation: string; disclosure: string }
  | { kind: "clip"; startMs: number; endMs: number; type: string; disclosure: string }
  | { kind: "story"; title: string; customer: string; sections: { section: string; statement: string; measurement: Measurement | null }[]; disclosure: string }

async function projection(db: Db, request: RequestRow, material: Material): Promise<ReviewMaterial> {
  if (material.kind === "story") {
    if (!material.factual.length) return invalid("Ground at least one story claim before requesting confirmation.")
    return {
      kind: "story", title: material.title, customer: material.customer,
      sections: material.factual,
      disclosure: material.disclosure,
    }
  }
  const source = await findSource(db, request.id, material.sourceId)
  if (material.kind === "quote") return {
    kind: "quote", quotation: material.quotation, disclosure: material.disclosure,
  }
  if (!source.answer_id || !source.original) return invalid("Only a participant-supplied original can be played through this review link.")
  return {
    kind: "clip", startMs: material.startMs, endMs: material.endMs,
    type: unpack<{ type: string }>(source.original).type, disclosure: material.disclosure,
  }
}

export async function requestReview(db: Db, actor: string, input: Record<string, unknown>, origin: string) {
  const request = await owned(db, actor, input.requestId)
  const clientKey = key(input.key, "Review key")
  const ttl = lifetime(input.ttlSeconds)
  const revision = await getRevision(db, request.id, input.revisionId, input.version)
  const offered = choices(input.choices)
  const spec = unpack<Specification>(request.specification)
  if (spec.disclosure && offered.some(choice => choice.scope.disclosure !== spec.disclosure?.wording)) {
    return invalid("Each term must use the supported disclosure wording.")
  }
  const material = await projection(db, request, unpack<Material>(revision.body))
  const row: ReviewRow = {
    id: id(), request_id: request.id, revision_id: revision.id, version: revision.version,
    terms: json(offered), material: json(material), created_at: now(),
  }
  const link = await issueLink(db, request, origin, ttl, row)
  await db.batch([
    db.prepare(`INSERT INTO proof_reviews (id,request_id,client_key,revision_id,version,terms,material,created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .bind(row.id, row.request_id, clientKey, row.revision_id, row.version, row.terms, row.material, row.created_at),
    link,
  ])
  const saved = await db.prepare("SELECT * FROM proof_reviews WHERE request_id = ? AND client_key = ?")
    .bind(request.id, clientKey).first<ReviewRow>()
  if (!saved) return missing()
  if (saved.revision_id !== row.revision_id || saved.version !== row.version || saved.terms !== row.terms) {
    return conflict("This review key already belongs to different material or terms.")
  }
  const current = await currentLink(db, request.id, saved.id)
  return {
    requestId: request.id, revision: { id: saved.revision_id, version: saved.version },
    ...(current && current.expires_at > now() ? packetView(current) : { reviewId: saved.id, linkId: current?.id ?? null, state: "unavailable" }),
  }
}
