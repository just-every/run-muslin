import { parseReceipt } from "./receipt.ts"
import type { TransportResult } from "./receipt.ts"
import type { DeliveryRecord, DestinationIdentity, HttpDeliveryOptions, HttpDestination, ReceiptBinding } from "./types.ts"
import { isDigest, isId, publicHttps, requireValue } from "./validation.ts"

type Operation = "send" | "readback" | "remove"

const maxReceiptBytes = 16 * 1024

async function responseJson(response: Response): Promise<unknown> {
  requireValue(response.body)
  const reader = response.body.getReader()
  const buffer = new Uint8Array(maxReceiptBytes)
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      requireValue(size + value.byteLength <= buffer.byteLength)
      buffer.set(value, size)
      size += value.byteLength
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size))) as unknown
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export class HttpDeliveryTransport {
  readonly #configurations = new Map<string, { identity: DestinationIdentity; token: string; key?: CryptoKey }>()
  private readonly dispatch: typeof fetch
  private readonly timeoutMs: number

  constructor(options: HttpDeliveryOptions) {
    const origins = new Set(options.allowedOrigins.map((origin) => {
      requireValue(publicHttps(origin + "/").origin === origin)
      return origin
    }))
    this.dispatch = options.fetch ?? globalThis.fetch.bind(globalThis)
    this.timeoutMs = options.timeoutMs ?? 15_000
    requireValue(Number.isInteger(this.timeoutMs) && this.timeoutMs >= 1 && this.timeoutMs <= 60_000)

    for (const config of options.destinations) {
      const { id, baseUrl, controllerId, mode, bearerToken } = config
      const url = publicHttps(baseUrl)
      requireValue(isId(id) && isId(controllerId) && !this.#configurations.has(id) &&
        origins.has(url.origin) && baseUrl === url.href && /^\/(?:[A-Za-z0-9_-]+\/)*$/.test(url.pathname) &&
        typeof bearerToken === "string" && /^[A-Za-z0-9._~+/-]{1,2048}={0,2}$/.test(bearerToken))
      requireValue(mode === "provider" || mode === "custodian")
      const identity = Object.freeze({ id, baseUrl, controllerId, mode })
      const key = this.evidenceKey(config)
      this.#configurations.set(id, key ? { identity, token: bearerToken, key } : { identity, token: bearerToken })
    }
  }

  destination(id: string): DestinationIdentity | null {
    return this.#configurations.get(id)?.identity ?? null
  }

  private evidenceKey(config: HttpDestination): CryptoKey | undefined {
    if (config.mode === "provider") return undefined
    const key = config.evidenceKey
    requireValue(key?.type === "public" && key.algorithm.name === "ECDSA" &&
      (key.algorithm as EcKeyAlgorithm).namedCurve === "P-256" && key.usages.includes("verify"))
    return key
  }

  async request(operation: Operation, record: DeliveryRecord, packet?: FormData): Promise<TransportResult> {
    const { destination, manifest, manifestSha256 } = record
    const configuration = destination && this.#configurations.get(destination.id)
    if (!configuration || !destination || configuration.identity.baseUrl !== destination.baseUrl ||
        configuration.identity.controllerId !== destination.controllerId || configuration.identity.mode !== destination.mode) {
      return { issue: "destination_unavailable" }
    }

    const { deliveryId, revisionId } = manifest
    if (!isId(deliveryId) || !isId(revisionId) || !isDigest(manifestSha256) ||
        manifest.destination.kind !== "http" || manifest.destination.id !== destination.id) {
      return { issue: "receipt_mismatch" }
    }
    const binding: ReceiptBinding = {
      deliveryId, revisionId, destinationId: destination.id, controllerId: destination.controllerId, manifestSha256,
    }
    const url = new URL(`deliveries/${deliveryId}${operation === "remove" ? "/removal" : ""}`, configuration.identity.baseUrl)
    const headers = new Headers({
      accept: "application/json",
      authorization: `Bearer ${configuration.token}`,
      "cache-control": "no-store",
      "x-muslin-destination": binding.destinationId,
      "x-muslin-controller": binding.controllerId,
      "x-muslin-revision": binding.revisionId,
      "x-muslin-manifest-sha256": binding.manifestSha256,
    })
    const init: RequestInit = {
      method: operation === "readback" ? "GET" : "PUT",
      headers,
      redirect: "manual",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(this.timeoutMs),
    }
    if (operation !== "readback") headers.set("idempotency-key", deliveryId)
    if (operation === "send") {
      requireValue(packet)
      init.body = packet
    }
    if (operation === "remove") {
      headers.set("content-type", "application/json")
      init.body = JSON.stringify(binding)
    }

    let response: Response
    try {
      response = await this.dispatch(url.href, init)
    } catch {
      return { issue: "network" }
    }
    if (response.status !== 200 || response.redirected ||
        response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      void response.body?.cancel().catch(() => {})
      return { issue: "protocol" }
    }
    try {
      return await parseReceipt(await responseJson(response), binding, destination, configuration.key)
    } catch {
      return { issue: init.signal?.aborted ? "network" : "protocol" }
    }
  }
}
