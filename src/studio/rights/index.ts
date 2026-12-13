import { concrete, dimensions, grantFailures, instant } from "./grant.ts"
import type { Grant, Use } from "./types.ts"

export type { Grant, Use } from "./types.ts"

/**
 * Evaluate a fresh grant snapshot against a concrete use. Alternate grants
 * can cover an ingredient, but one grant version must cover its entire scope.
 * To replace terms, record a new grant and withdraw the superseded scope on
 * the prior grant. Unrelated grants and channels keep their own authority.
 * Matching grant IDs trace each covered ingredient. Disclosures and attribution
 * are returned together when every ingredient is covered.
 */
export function evaluate(grants: Grant[], use: Use, now: string): {
  allowed: boolean
  reasons: string[]
  grantIds: string[]
  disclosures: string[]
} {
  const reasons: string[] = []
  const current = instant(now)
  if (Number.isNaN(current)) reasons.push("Missing or invalid evaluation time")
  for (const field of [...dimensions.map(([field]) => field), "revision"] as const) {
    if (!concrete(use[field])) reasons.push(`Use requires a concrete ${field}`)
  }
  if (!Array.isArray(use.assetIds) || use.assetIds.length === 0) {
    reasons.push("Use requires exact ingredient revision IDs")
  } else if (![...use.assetIds].every(concrete)) {
    reasons.push("Use contains a missing or wildcard ingredient revision ID")
  }
  if (!Array.isArray(use.edits) || ![...use.edits].every(concrete)) {
    reasons.push("Use requires concrete edits or an empty edit list")
  }
  if (reasons.length) return { allowed: false, reasons, grantIds: [], disclosures: [] }

  const byAsset = new Map(use.assetIds.map(assetId => [assetId, new Map<string, Grant[]>()]))
  for (const grant of grants) {
    const versions = byAsset.get(grant.assetId)
    if (!versions) continue
    const records = versions.get(grant.id)
    if (records) records.push(grant)
    else versions.set(grant.id, [grant])
  }

  const grantIds = new Set<string>()
  const disclosures = new Set<string>()
  for (const [assetId, versions] of byAsset) {
    const asset = `Asset ${JSON.stringify(assetId)}`
    if (versions.size === 0) {
      reasons.push(`${asset} has no recorded grant`)
      continue
    }

    let covered = false
    const failures = new Set<string>()
    for (const [id, records] of versions) {
      // A stale duplicate of a version cannot bypass a withdrawal on that version.
      const problems = records.flatMap(grant => grantFailures(grant, use, current))
      if (problems.length) {
        const label = concrete(id) ? `${asset} grant ${JSON.stringify(id)}` : `${asset} grant`
        for (const problem of problems) failures.add(`${label} ${problem}`)
        continue
      }

      covered = true
      grantIds.add(id)
      for (const grant of records) {
        if (grant.disclosure?.trim()) disclosures.add(grant.disclosure)
        if (grant.attribution?.trim()) disclosures.add(grant.attribution)
      }
    }
    if (!covered) reasons.push(...failures)
  }

  const allowed = reasons.length === 0
  return {
    allowed,
    reasons,
    grantIds: [...grantIds],
    disclosures: allowed ? [...disclosures] : [],
  }
}
