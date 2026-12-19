import type { DeliveryFile, DeliveryManifest, DeliveryManifestInput, DeliveryPersistence, DeliveryRecord, DeliverySource } from "./types.ts"
import { campaignUrl, isDigest, isId, projectCampaign, publicHttps, requireValue, sha256 } from "./validation.ts"

export const manifestName = "manifest.json"
const maxPacketSize = 24 * 1024 * 1024

function text(value: string, limit = 256): string {
  requireValue(typeof value === "string" && value.trim().length > 0 && value.length <= limit &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
  return value
}

function integer(value: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
  requireValue(Number.isSafeInteger(value) && value >= min && value <= max)
  return value
}

function list<T>(value: readonly T[], limit: number): readonly T[] {
  requireValue(Array.isArray(value) && value.length <= limit)
  return value
}

function file(input: DeliveryFile): DeliveryFile {
  const { name, sha256: digest, type } = input
  requireValue(typeof name === "string" && /^[A-Za-z0-9][\w.-]{0,95}$/.test(name) &&
    isDigest(digest))
  const base = { name, sha256: digest, bytes: integer(input.bytes, 1, maxPacketSize) }
  switch (type) {
    case "text/vtt":
      requireValue(/\.vtt$/i.test(name) && /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(input.language))
      return { ...base, type, language: text(input.language, 64), label: text(input.label) }
    case "image/png":
    case "image/jpeg":
      requireValue(type === "image/png" ? /\.png$/i.test(name) : /\.jpe?g$/i.test(name))
      return { ...base, type, width: integer(input.width, 1), height: integer(input.height, 1), alt: text(input.alt, 2000) }
    case "video/mp4":
      requireValue(/\.mp4$/i.test(name) && (input.audio === "present" || input.audio === "none"))
      return {
        ...base, type, width: integer(input.width, 1), height: integer(input.height, 1),
        durationMs: integer(input.durationMs, 1), audio: input.audio,
        captions: Array.from(list(input.captions, 10), (name) => text(name, 96)),
      }
    default:
      throw new TypeError("Unsupported delivery file")
  }
}

const sourceKinds: readonly string[] = [
  "product_capture", "customer_evidence", "company_media", "third_party", "generated", "unverified",
]

function source(input: DeliverySource): DeliverySource {
  requireValue(sourceKinds.includes(input.kind) && isId(input.reference) && isId(input.revision))
  const reference = { kind: input.kind, reference: input.reference, revision: input.revision }
  if (!input.range) return reference
  const startMs = integer(input.range.startMs, 0)
  return { ...reference, range: { startMs, endMs: integer(input.range.endMs, startMs + 1) } }
}

export function projectManifest(input: DeliveryManifestInput): DeliveryManifest {
  const { deliveryId, revisionId, destination, use, cta, grant } = input
  requireValue(isId(deliveryId) && isId(revisionId) && isId(destination.id) &&
    (destination.kind === "http" || destination.kind === "files") && isId(grant.reference))

  const files = Array.from(list(input.files, 24), file)
  requireValue(files.some(({ type }) => type !== "text/vtt"))
  requireValue(files.reduce((size, file) => size + file.bytes, 0) <= maxPacketSize)
  const names = new Set<string>([manifestName])
  const captions = new Set(files.filter(({ type }) => type === "text/vtt").map(({ name }) => name))
  const linkedCaptions = new Set<string>()
  for (const file of files) {
    requireValue(!names.has(file.name.toLowerCase()))
    names.add(file.name.toLowerCase())
    if (file.type === "video/mp4") {
      requireValue(file.audio === "none" || file.captions.length > 0)
      requireValue(new Set(file.captions).size === file.captions.length &&
        file.captions.every((name) => captions.has(name)))
      for (const name of file.captions) linkedCaptions.add(name)
    }
  }
  requireValue(linkedCaptions.size === captions.size)
  const sources = Array.from(list(input.sources, 128), source)
  requireValue(sources.length > 0)
  const terms = Array.from(list(grant.terms, 32), (term) => text(term, 2000))
  requireValue(terms.length > 0)

  let predecessor
  if (input.predecessor !== undefined) {
    const { deliveryId: id, revisionId: revision, manifestSha256, placementId, version } = input.predecessor
    requireValue(destination.kind === "http" && [id, revision, placementId, version].every(isId) &&
      isDigest(manifestSha256) && id !== deliveryId && revision !== revisionId)
    predecessor = { deliveryId: id, revisionId: revision, manifestSha256, placementId, version }
  }
  return {
    schema: "muslin.handoff.v1",
    deliveryId, revisionId,
    ...(predecessor && { predecessor }),
    ...projectCampaign(input),
    destination: { kind: destination.kind, id: destination.id },
    use: {
      publisher: text(use.publisher), audience: text(use.audience), channel: text(use.channel),
      purpose: text(use.purpose), territory: text(use.territory),
    },
    files, sources,
    cta: cta === null ? null : { text: text(cta.text), url: campaignUrl(cta.url) },
    disclosures: Array.from(list(input.disclosures, 32), (value) => text(value, 2000)),
    grant: { reference: grant.reference, statusUrl: publicHttps(grant.statusUrl).href, terms },
  }
}

export function encodeManifest(manifest: DeliveryManifest): Uint8Array<ArrayBuffer> {
  // Reproject so storage that reorders object keys still reproduces the exact bytes.
  return new TextEncoder().encode(JSON.stringify(projectManifest(manifest)))
}

export async function verifiedManifest(record: DeliveryRecord): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = encodeManifest(record.manifest)
  requireValue(await sha256(bytes) === record.manifestSha256)
  return bytes
}

export async function verifiedFile(
  store: DeliveryPersistence, record: DeliveryRecord, file: DeliveryFile,
): Promise<Uint8Array<ArrayBuffer>> {
  const stored = await store.readFile(record.manifest.revisionId, file.name)
  requireValue(stored instanceof Uint8Array && stored.byteLength === file.bytes)
  const bytes = new Uint8Array(stored)
  requireValue(await sha256(bytes) === file.sha256)
  return bytes
}

export async function buildPacket(store: DeliveryPersistence, record: DeliveryRecord): Promise<FormData> {
  const body = new FormData()
  body.append("manifest", new Blob([await verifiedManifest(record)], { type: "application/json" }), manifestName)
  for (const file of record.manifest.files) {
    body.append("files", new Blob([await verifiedFile(store, record, file)], { type: file.type }), file.name)
  }
  return body
}
