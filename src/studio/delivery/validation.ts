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

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("")
}
