import type { Campaign } from "./types.ts"

export function requireValue(value: unknown): asserts value {
  if (!value) throw new TypeError("Invalid delivery data")
}

export function isId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
}

export function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value)
}

export function publicHttps(value: unknown): URL {
  requireValue(typeof value === "string" && value.length <= 2048 && /^https:\/\//.test(value))
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new TypeError("Invalid delivery URL")
  }
  requireValue(!url.username && !url.password && !url.port && !/[?#]/.test(value))
  requireValue((value === url.href || value + "/" === url.href) &&
    /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(url.hostname))
  requireValue(!/\.(arpa|example|home|internal|invalid|lan|local|localhost|onion|test)$/.test(url.hostname))
  return url
}

function checkTag(key: string, value: unknown) {
  requireValue(/^utm_(?:id|source|medium|campaign|content|term)$/.test(key) &&
    typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value))
}

// Stable ordering keeps object key order out of manifest digests and placement IDs.
export function projectCampaign({ campaignId, utm }: { campaignId?: unknown; utm?: unknown }): Campaign {
  requireValue(campaignId === undefined || isId(campaignId))
  const reference = campaignId === undefined ? {} : { campaignId }
  if (utm === undefined) return reference
  requireValue(utm && typeof utm === "object" && !Array.isArray(utm))
  const tags = Object.entries(utm).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  requireValue(tags.length > 0)
  for (const [key, value] of tags) checkTag(key, value)
  return { ...reference, utm: Object.fromEntries(tags) }
}

// Only destination-facing links can carry public campaign tags. Never use these
// URLs for transport, permission checks, or any other server-side request.
export function campaignUrl(value: unknown): string {
  requireValue(typeof value === "string" && value.length <= 2048)
  const [base, query, ...extra] = value.split("?")
  const url = publicHttps(base)
  const path = decodeURIComponent(url.pathname)
  // A post on Mastodon, Threads or TikTok sits under /@account. An @ anywhere else can be somebody's mail address.
  requireValue(!extra.length && !/[\\%?#\x00-\x1f]|(?<!\/)@/.test(path) &&
    !/\/(?:contribute|permission|signin|sign-in|invite|auth)(?:\/|$)/i.test(path))
  if (query === undefined) return value
  const seen = new Set<string>()
  for (const part of query.split("&")) {
    const [key, tag, ...rest] = part.split("=")
    checkTag(key, tag)
    requireValue(!rest.length && !seen.has(key))
    seen.add(key)
  }
  return value
}

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("")
}
