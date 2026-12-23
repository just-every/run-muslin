export class ProofError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = "ProofError"
    this.status = status
    this.code = code
  }
}

export function invalid(message: string): never {
  throw new ProofError(400, "invalid_input", message)
}

export function missing(): never {
  throw new ProofError(404, "not_found", "This record or private link is unavailable.")
}

export function conflict(message: string): never {
  throw new ProofError(409, "conflict", message)
}

export function secureOrigin(value: string): string {
  const url = URL.parse(value)
  if (!url || url.origin !== value ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname)))) {
    return invalid("Use the configured HTTPS origin.")
  }
  return url.origin
}

export function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid(label + " must be an object.")
  return value as Record<string, unknown>
}

export function text(value: unknown, label: string, max = 200, optional = false): string {
  if (value === undefined && optional) return ""
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim()) || value.includes("\0")) {
    return invalid(label + " must contain valid text up to " + max + " characters.")
  }
  return optional ? value : value.trim()
}

/** Whether a name can open one of the company's mails. It can be copied from anywhere, and then hold a sentence, an
 *  address that mail programs turn into a link, or lines of its own. "J. P. Morgan" and names in any script are plain. */
export function plainName(name: string): boolean {
  // Two joiners belong to the spelling of some scripts. Without them nothing hides behind one.
  const seen = name.normalize("NFKC").replace(/[\u200c\u200d]/g, "")
  return seen.length <= 60 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\@:]|[.。]\p{L}{2}/u.test(seen)
}

/** Whether words hold a private link together with its key, also over two lines as mail programs break it. Whoever reads it can answer and withdraw on that page. */
export const holdsPrivateLink = (words: string): boolean => /(?:\/|%2f)contribute(?:\/|%2f).{0,200}[a-f0-9]{64}/i.test(words.replace(/\s+/g, ""))

export function literal(value: unknown, label: string, max: number): string {
  text(value, label, max)
  return value as string
}

export function oneOf<T extends string>(value: unknown, options: readonly T[], label: string): T {
  if (typeof value !== "string" || !options.includes(value as T)) return invalid(label + " is invalid.")
  return value as T
}

export function integer(value: unknown, label: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    return invalid(label + " is outside its valid range.")
  }
  return value
}

export function list(value: unknown, label: string, min: number, max?: number): unknown[] {
  if (!Array.isArray(value) || value.length < min || (max !== undefined && value.length > max)) {
    return invalid(label + " must contain " + (max === undefined ? "at least " + min : min + " to " + max) + " items.")
  }
  return value
}

export function flag(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") return invalid(label + " must be true or false.")
  return value
}

export function key(value: unknown, label = "ID"): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) return invalid(label + " is invalid.")
  return value
}

export function iso(value: unknown, label: string, optional = false): string | null {
  if (value == null && optional) return null
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return invalid(label + " must be an ISO UTC timestamp with milliseconds.")
  }
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) return invalid(label + " is invalid.")
  return value
}

export const id = (): string => crypto.randomUUID()
export const json = (value: unknown): string => JSON.stringify(value)
export const unpack = <T>(value: string): T => JSON.parse(value) as T
export const now = (): number => Date.now()
// SQLite's own time in write predicates makes a preflight expiry check insufficient to commit a change.
export const sqlNow = "CAST(unixepoch('subsec') * 1000 AS INTEGER)"

/** When link `l` opens. Expiry ends the time to answer. After an answer the same link stays open to read it
 *  and withdraw: a returned contribution has no end, and a confirmed use runs until its own end. */
export const linkOpen = `l.revoked_at IS NULL AND (l.expires_at > ${sqlNow} OR EXISTS (
  SELECT 1 FROM proof_answers a WHERE a.request_id = l.request_id AND a.review_id IS l.review_id
    AND (a.outcome = 'returned' OR EXISTS (SELECT 1 FROM json_each(a.evidence, '$.choices') c
      WHERE COALESCE(unixepoch(json_extract(c.value, '$.scope.endsAt'), 'subsec') * 1000 > ${sqlNow}, 1)))))`

/** Whether the customer took back everything they gave for a request. Nothing about it is sent to them after that. */
export const tookAllBack = (request: string) => `EXISTS (SELECT 1 FROM proof_answers a JOIN proof_withdrawals w ON w.answer_id = a.id
  WHERE a.request_id = ${request} AND a.review_id IS NULL AND w.choice = 'private_intake')`
/** Whether they only asked to allow less, for everything at once. That ends the request as well, and invites new terms. */
export const onlyLess = (request: string) => `NOT EXISTS (SELECT 1 FROM proof_answers a JOIN proof_withdrawals w ON w.answer_id = a.id
  WHERE a.request_id = ${request} AND a.review_id IS NULL AND w.choice = 'private_intake' AND json_extract(w.request, '$.type') = 'withdraw')`
export const backWords = (less: unknown) => less
  ? "This person wants to allow less than before, for everything they gave for this request. That closes this request, also for new terms. Nothing was sent. Read in proof.response.read what they still allow, and offer it in a new request with proof.request.prepare"
  : "This person took back everything they gave for this request. Nothing was sent. Leave them out"

export async function digest(value: string | ArrayBuffer): Promise<string> {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value
  const hash = await crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("")
}

export type Db = Pick<D1Database, "prepare" | "batch">

export async function rows<T>(db: Db, sql: string, ...args: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...args).all<T>()).results
}

export async function owned(db: Db, actor: string, requestId: unknown): Promise<RequestRow> {
  const row = await db.prepare("SELECT * FROM proof_requests WHERE id = ? AND owner = ?")
    .bind(key(requestId, "Request ID"), actor).first<RequestRow>()
  return row ?? missing()
}

export interface RequestRow {
  id: string
  owner: string
  specification: string
  created_at: number
}

export interface LinkRow {
  id: string
  request_id: string
  review_id: string | null
  token_hash: string
  packet: string
  packet_digest: string
  issued_at: number
  expires_at: number
  revoked_at: number | null
  opened_at: number | null
}

export interface AnswerRow {
  id: string
  request_id: string
  link_id: string
  review_id: string | null
  fingerprint: string
  outcome: "returned" | "confirmed" | "declined" | "changes_requested"
  evidence: string
  original: string | null
  created_at: number
}

export interface ReviewRow {
  id: string
  request_id: string
  revision_id: string
  version: number
  terms: string
  material: string
  created_at: number
}

export interface SourceRow {
  id: string
  request_id: string
  answer_id: string | null
  client_key: string
  evidence: string
  original: string | null
  actor: string
  created_at: number
}

export interface RevisionRow {
  id: string
  version: number
  request_id: string
  kind: "quote" | "clip" | "story"
  body: string
  actor: string
  created_at: number
}
