import { encode as encodeJpeg } from 'jpeg-js'
import { current, type Cut } from '../cuts.ts'
import { decodeSource } from '../creative/source.ts'
import { privateStudioSource } from '../custody-source.ts'
import { read } from '../library/index.ts'
import { Refusal, type Row, type Store } from '../store.ts'
import { encode } from '../move/archive-bytes.ts'
import { requireEvidence } from './evidence.ts'
import { resourceUri } from './resources.ts'

export type Picture = { data: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' }
/** Part of a file, as an MCP embedded resource. */
type FilePart = { uri: string; mimeType: string; blob: string }
export type Shown = Picture | FilePart

// The door caps requests, not replies. Agent clients still limit the images
// they open, so a larger rendition travels as a full-size JPEG copy.
const exactBytes = 1024 * 1024
// The largest card the studio draws. Copying a bigger film still can exhaust the Worker's memory.
const copyPixels = 1920 * 1080

/** The rendered image of a version the caller may already read. Creates no link and counts no load. */
export async function lookAt(store: Store, cut: Row<Cut>, scopes: readonly string[]) {
  // A quote card shows the participant's words, which job.status leaves out. A film lists every origin it uses.
  if (cut.origin.split(', ').includes('customer')) requireEvidence(scopes, 'studio:evidence:source')
  const mime = cut.mime ?? 'image/png'
  if (mime !== 'image/png' && mime !== 'image/jpeg') throw new Refusal('Only a still image can be looked at here. This version is ' + mime.split(';')[0])
  const exact = new Uint8Array(await store.bytes(cut.id, cut.digest))
  let bytes = exact
  if (exact.length > exactBytes) {
    const header = new DataView(exact.buffer)
    const [wide, high] = mime === 'image/jpeg' ? [cut.width!, cut.height!] : [header.getUint32(16), header.getUint32(20)]
    if (wide * high > copyPixels)
      throw new Refusal(`This still is ${wide}×${high} and over 1 MiB, too large to return here. It is unchanged. To look at one, render it at 1920×1080 or fewer pixels`)
    const { width, height, data } = await decodeSource(exact, mime)
    bytes = new Uint8Array(encodeJpeg({ width, height, data }, 90).data)
  }
  const picture: Picture = { data: encode(bytes), mimeType: bytes === exact ? mime : 'image/jpeg' }
  // Permission can end while the image is being read.
  await current(store, cut.id)
  return { picture, look: { mimeType: picture.mimeType, bytes: bytes.length, exact: bytes === exact } }
}

const shown: Record<string, string> = { 'image/png': 'image/png', 'image/jpeg': 'image/jpeg', 'image/webp': 'image/webp', 'image/gif': 'image/gif' }

/** An original the caller's search already returned. Its exact bytes, so nothing is redrawn. */
export async function lookAtOriginal(store: Store, id: string) {
  await privateStudioSource(store, id)
  const { asset, bytes } = await read(store.db, id)
  const mimeType = shown[asset.mime] as Picture['mimeType'] | undefined
  if (!mimeType) throw new Refusal('Only a still image can be looked at here. This original is ' + asset.mime)
  if (bytes.length > exactBytes) throw new Refusal('This original is over 1 MiB, too large to return here. It is unchanged. Make a version of it with variant.make and look at that with job.status')
  return { picture: { data: encode(bytes), mimeType } satisfies Picture, look: { mimeType, bytes: bytes.length, exact: true } }
}

const partBytes = 3_000_000

/** The exact bytes of an original, a part at a time, so that a company can take its files elsewhere. */
export async function originalPart(store: Store, id: string, part: unknown) {
  await privateStudioSource(store, id)
  const { asset, bytes } = await read(store.db, id)
  const parts = Math.ceil(bytes.length / partBytes)
  if (typeof part !== 'number' || !Number.isInteger(part) || part < 1 || part > parts) throw new Refusal(`Check part: a whole number from 1 to ${parts} for this original`)
  return { picture: { uri: resourceUri({ kind: 'source', id }), mimeType: asset.mime, blob: encode(bytes.subarray((part - 1) * partBytes, part * partBytes)) } satisfies FilePart,
    file: { name: asset.name, mimeType: asset.mime, bytes: bytes.length, sha256: asset.digest, part, parts } }
}

/**
 * Adds the picture to a finished tools/call reply as an MCP image. It never enters
 * the tool's result, which the door keeps with an approval. A refused or held call
 * has no structuredContent and carries no picture.
 */
export async function withPicture(response: Response, picture: Shown | undefined): Promise<Response> {
  if (!picture || response.status !== 200) return response
  const reply = await response.json<{ result?: { isError?: boolean; structuredContent?: unknown; content?: unknown[] } }>()
  const result = reply.result
  if (result?.structuredContent && !result.isError && Array.isArray(result.content))
    result.content.push('blob' in picture ? { type: 'resource', resource: picture } : { type: 'image', ...picture })
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(JSON.stringify(reply), { status: 200, headers })
}
