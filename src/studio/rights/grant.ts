import type { Grant, Use } from "./types.ts"

export const dimensions = [
  ["channel", "channels"],
  ["publisher", "publishers"],
  ["purpose", "purposes"],
  ["audience", "audiences"],
  ["territory", "territories"],
] as const

export function concrete(value: string): boolean {
  return typeof value === "string" && value.trim() !== "" && value.trim() !== "*"
}

// A calendar date means UTC midnight. Times require an explicit zone.
export function instant(value: string): number {
  if (typeof value !== "string") return NaN
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.exec(value)
  const date = match?.[1]
  if (!date) return NaN
  const day = Date.parse(date)
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) return NaN
  return Date.parse(value)
}

function covers(scope: string[], value: string): boolean {
  return Array.isArray(scope) && (scope.includes(value) || scope.includes("*"))
}

const requiredEvidence = [
  ["id", "version ID"],
  ["holder", "rights holder"],
  ["evidence", "permission evidence"],
  ["terms", "exact terms"],
  ["actor", "recording actor"],
] as const

export function grantFailures(grant: Grant, use: Use, now: number): string[] {
  const failures: string[] = []
  for (const [field, label] of requiredEvidence) {
    if (!concrete(grant[field])) failures.push(`is missing its ${label}`)
  }

  failures.push(...scopeFailures(grant, use, now))
  if (grant.withdrawals !== undefined && !Array.isArray(grant.withdrawals)) {
    failures.push("has invalid withdrawal history")
    return failures
  }
  for (const withdrawal of grant.withdrawals ?? []) {
    if (!withdrawal || (withdrawal.channel !== "*" && !concrete(withdrawal.channel))) {
      failures.push("has a withdrawal with missing or invalid channel")
      continue
    }
    if (withdrawal.channel !== "*" && withdrawal.channel !== use.channel) continue
    const at = instant(withdrawal.at)
    const scope = withdrawal.channel === "*" ? "all channels" : `channel ${JSON.stringify(use.channel)}`
    if (Number.isNaN(at)) failures.push(`has a withdrawal for ${scope} with invalid effective time`)
    if (at <= now) failures.push(`was withdrawn for ${scope} at ${withdrawal.at} (${withdrawal.reason})`)
  }
  return failures
}

// A forecast can check the scope of an already issued revision without
// retrieving its evidence. This alone can never authorize a release.
export type GrantScope = Omit<Grant, "holder" | "actor" | "terms" | "evidence" | "withdrawals" | "attribution" | "disclosure">

export function scopeFailures(grant: GrantScope, use: Use, now: number): string[] {
  const failures: string[] = []
  const recorded = instant(grant.recordedAt)
  const start = grant.startsAt === undefined ? -Infinity : instant(grant.startsAt)
  const end = grant.endsAt === undefined ? Infinity : instant(grant.endsAt)
  if (Number.isNaN(recorded)) failures.push("has missing or invalid recordedAt")
  if (Number.isNaN(start)) failures.push("has invalid startsAt")
  if (Number.isNaN(end)) failures.push("has invalid endsAt")
  if (end <= Math.max(recorded, start)) failures.push("has no valid period after recording and start")
  if (now < recorded) failures.push(`was recorded after evaluation time at ${grant.recordedAt}`)
  if (now < start) failures.push(`starts at ${grant.startsAt}`)
  if (now >= end) failures.push(`expired at ${grant.endsAt}`)

  for (const [field, scope] of dimensions) {
    if (!covers(grant[scope], use[field])) {
      failures.push(`does not cover ${field} ${JSON.stringify(use[field])}`)
    }
  }
  if (!Array.isArray(grant.edits)) failures.push("is missing its edit scope")
  else {
    for (const edit of new Set(use.edits)) {
      if (!covers(grant.edits, edit)) failures.push(`does not cover edit ${JSON.stringify(edit)}`)
    }
  }
  if (grant.revision !== undefined && grant.revision !== "*" && grant.revision !== use.revision) {
    failures.push(`does not cover deliverable revision ${JSON.stringify(use.revision)}`)
  }
  return failures
}
