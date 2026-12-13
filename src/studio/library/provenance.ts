import type { Evidence, Origin } from './input.ts'

export type AssetProvenance =
  | { status: 'supplied'; claimedOrigin: Origin }
  | { status: 'verified'; kind: 'product-capture'; captureId: string; startId: string; planSha256: string;
      takeId: string; stepId: string; originalSha256: string; stepSha256: string; outputSha256: string }
  | { status: 'verified'; kind: 'generation'; jobId: string; outputSha256: string }

type VerifiedCapture = Extract<AssetProvenance, { kind: 'product-capture' }>
const marker = 'muslin-source-v1\n'

export function packEvidence(supplied: Evidence | undefined, provenance: AssetProvenance): string {
  return marker + JSON.stringify({ provenance, supplied })
}

export function unpackEvidence(origin: Origin, digest: string, stored: string | null) {
  const envelope = stored?.startsWith(marker) ? JSON.parse(stored.slice(marker.length)) as {
    provenance: AssetProvenance; supplied?: Evidence
  } : undefined
  const effective = origin === 'product' || origin === 'customer' || origin === 'third-party' ? 'unverified' as const : origin
  const provenance = envelope?.provenance
  if (provenance?.status === 'verified' && provenance.kind === 'product-capture' &&
      origin === 'product' && provenance.outputSha256 === digest) {
    return { origin, provenance, evidence: envelope?.supplied }
  }
  if (provenance?.status === 'supplied') return { origin: effective, provenance, evidence: envelope?.supplied }
  // Legacy product receipts were writable via public upload, so their digest
  // still identifies the file but cannot establish how it was acquired.
  return {
    origin: effective,
    provenance: { status: 'supplied', claimedOrigin: origin } as const,
    evidence: stored === null ? undefined : JSON.parse(stored) as Evidence,
  }
}

export type { VerifiedCapture }
