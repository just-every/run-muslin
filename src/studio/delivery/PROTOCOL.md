# Muslin delivery transport

Import `DeliveryService`, `DeliveryAuthority`, `DeliveryPersistence` and the other transport types from `index.ts`. Construct the service on the Worker with a server-selected actor, private persistence, current authority callbacks and deployment-owned HTTP configuration.

## Preparing and releasing a revision

1. Allocate one stable delivery ID for the recipient and exact rendition. IDs are unique in the receiving controller's account, and a different revision, recipient or use gets a new ID. `prepare` saves the recipient projection and private permission snapshot. The same ID with a different packet or recipient produces a conflict.
2. `download(id, name)` returns an attachment with private, no-store headers. Use `manifest.json` or an exact filename from the manifest. The service verifies the manifest and selected file against their stored SHA-256 digests, checks current release authority and records issuance to the authorized caller. The private record identifies the intended recipient and declared use, including for file-only delivery.
3. `send(id)` sends a verified multipart packet to the configured HTTP destination. A durable in-flight entry precedes dispatch. The authenticated write can establish an acknowledgement. Only authenticated status readback establishes a confirmed placement. The readback can return an external placement ID, version and display URL.
4. `reconcile(id)` reads back an attempted delivery and follows any outstanding containment. `remove(id)` targets this delivery and follows through until it has an observed status or an actionable issue. Schedule bounded retries of these methods for pending and uncertain records as authorized by current policy. A fresh `send` can retry a prior uncertain upload after a bound readback reports absence.

The UTF-8 `muslin.handoff.v1` manifest travels with the files and uses relative filenames. An MP4 records dimensions, duration and associated WebVTT tracks. Tracks have language and labels, and MP4s with audio require a caption track. PNG and JPEG outputs carry dimensions and alt text. The manifest contains the selected revision, destination, declared use, optional CTA, disclosures, recipient-facing source references and ranges, and applicable grant terms. Layer/source kinds keep generated and unverified material visible as such. The grant reference is an opaque identifier. The receiving controller uses its own authenticated access at the supplied status URL to check the current grant from its issuing source. The app authorizes the precise set of recipient-facing fields, including the status URL, disclosures and CTA. Treat the text and reported URLs as untrusted display data.

The adapter projects an explicit field set from the input and serializes it with stable property order. File digests use lowercase hex SHA-256 on exact bytes. Packet size is bounded to 24 MiB of media plus the manifest, across at most 24 files. Private source locators, recipient references, asset and grant bindings, actor IDs, credentials and client headers stay out of the manifest.

## Campaign references

The optional v1 manifest fields `campaignId` (an ID) and `utm` (a nonempty object of public tags) are part of the exact packet digest. Muslin orders tag keys before hashing. A changed reference needs another delivery ID. Controllers must accept these fields before using this extension. Omitting them preserves the original packet format.

The CTA and reported placement URL may now carry a query composed solely of distinct `utm_id`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` and `utm_term` tags. These are also the allowed object keys. Values are 1–128 ASCII letters, digits, periods, hyphens or underscores beginning with a letter or digit. Use public slugs, never personal identifiers, credentials or access links. URL query order is preserved. Muslin does not add tags to either URL or use them to choose a request target. Controller endpoints and permission status URLs remain query-free.

## Linked replacements

Studio resolves `predecessorDeliveryId` from a placed HTTP delivery. Its optional v1 manifest field `predecessor` contains that delivery's `deliveryId`, `revisionId`, `manifestSha256`, controller `placementId` and `version`. These values participate in the new manifest digest. The controller, endpoint, destination, recipient, declared use, campaign ID and size must match. Each revision has its own permission check, digest, delivery ID and receipt.

The controller must accept this field, verify the predecessor binding and keep both versions independently addressable. Uploading a proposal must leave the predecessor live. Report a distinct placement ID or version and honor removal for exactly the bound copy, including durable tombstones and authoritative GETs as described below. A controller that overwrites a shared slot on upload or removes every version at a URL cannot support this flow.

Studio allows one open proposal per predecessor. For explicit retirement, `remove(oldId, newId)` checks the link, current rights and fresh placed readback under both delivery locks before sending the old binding to the removal route. Lock contention must fail promptly so opposing operations can retry. The removal stores the replacement receipt. Only a confirmed readback of the old copy's removal yields `supersededBy`. This records history even when a later refresh retires the replacement. Independent takedowns and withdrawals do not establish supersession.

Existing packets omit the field and retain their original digest. The links use the current JSON ledger and events with no schema migration or backfill. Before reverting software, reconcile outstanding changes and keep the ledger. Older versions cannot verify a linked manifest or enforce its retirement checks. For creative rollback use the [manager flow](../agent/README.md#refresh-one-controller-placement).

## Integration duties

- `withDelivery` serializes each delivery across Worker instances, including around network I/O. Each `save` atomically persists the current record and appends the supplied event, and stays durable if later work fails or the Worker exits. A crash after dispatch leaves a recoverable in-flight state. A serialization implementation must keep exclusive ownership until the callback finishes and commit each save independently.
- `access` checks the actor's current session, role and ownership for the specific action and delivery ID. `content` checks exact scope, effective grant revisions and disclosure terms for the packet. It also checks company policy and Pause for prepare, send and download. For `verify_live`, it evaluates the bound use independently of the reconciling actor's send entitlement. Return the same permission version, binding set and earliest applicable UTC expiry while the effective authorization remains unchanged. `control` checks current authorization, policy and Pause for receipt readback and removal, including after publication rights end. A forbidden disposition, including banned promotion, stops the corresponding outbound action.
- Read current authority from the issuing system around each outbound operation. A post-send authorization failure records any observed result and marks containment immediately. A permitted removal attempt proceeds in the same call. A held or uncertain removal remains visible for later reconciliation. After an expiry or withdrawal transaction, the app supplies affected delivery IDs to this service, using exact asset/revision and grant bindings to select uses. This keeps other channels and revisions independent.
- Store and display the records and audit events under the proper access scope. The private binding set provides asset, grant and optional speaker IDs for the placement index. Preserve the exact delivery binding for outstanding removal work according to applicable retention and erasure rules. App routes, managed embeds and playback/cache revocation belong to the integrating studio. Only a controller with confirmed readback can attest to the removal of an external placement. File-only exports without a controller remain `unconfirmed_copy` when removal is requested.

## HTTPS controller protocol

Register each destination in trusted deployment configuration from the app's declared externals. Configure a public HTTPS base URL with a trailing slash, a controller ID and a Worker secret for bearer authentication. The connector uses an exact deployment-owned HTTPS origin allowlist, with fixed paths and the default HTTPS port. Set the allowlist to public service domains with trusted DNS ownership. The Worker HTTPS stack resolves those domains and validates their TLS identities. Use an egress policy for deployments that require address-level controls. A delivery pins the origin, base path, controller and controller mode. Rotating the bearer secret is supported within that identity.

The permission status link uses the installation origin. If a company exposes the permission route through a separate public HTTPS proxy, set `permissionOrigin` in that destination’s trusted `MUSLIN_DELIVERY` configuration to its exact origin without a trailing slash. Verify the proxy serves this installation’s `/permission/{deliveryId}` before releasing files.

All requests carry these headers in addition to bearer authentication and `Accept: application/json`.

| Header | Value |
| --- | --- |
| `Cache-Control` | `no-store` |
| `X-Muslin-Destination` | Configured destination ID |
| `X-Muslin-Controller` | Configured controller ID |
| `X-Muslin-Revision` | Exact revision ID |
| `X-Muslin-Manifest-SHA256` | Digest of the uploaded manifest bytes |
| `Idempotency-Key` | Delivery ID on both PUT routes |

Paths are relative to the configured base URL.

| Method and path | Body and effect |
| --- | --- |
| `PUT deliveries/{deliveryId}` | Multipart form with the exact JSON file in the single `manifest` part and each declared rendition as a `files` part. Validate the manifest and every part before accepting. |
| `GET deliveries/{deliveryId}` | Read the current authoritative state for the exact binding. No request body. |
| `PUT deliveries/{deliveryId}/removal` | JSON containing the five binding fields below. Resolve the exact bound placement at its controller and apply or request removal. |

The receiver must serialize both PUT routes per authorized delivery ID and commit a single immutable binding per ID. Duplicate submissions of that binding return the existing result. Reject a different binding for an existing ID. Removal creates a durable tombstone for that exact binding, including when the corresponding upload is absent, queued or in flight. A later upload or placement job must honor the tombstone. Retain the binding and tombstone for as long as a retry can arrive, including retries after restore.

A successful protocol reply is HTTP 200 with a UTF-8 `application/json` object at most 16 KiB and a no-store cache policy. Every reply includes `schema: "muslin.receipt.v1"` and these exact binding fields.

```json
{
  "deliveryId": "delivery_1",
  "revisionId": "edit_1",
  "destinationId": "publisher",
  "controllerId": "controller_1",
  "manifestSha256": "<64 lowercase hex characters>"
}
```

A GET may report `status: "absent"` for that binding, using the authoritative delivery index. A 404, timeout, redirect, invalid payload or unbound reply leaves the outcome uncertain. The Worker rejects redirects at fetch time, uses a bounded deadline for the response body and sends only its own protocol headers and credential. It treats reported URLs as metadata. The request target always comes from the pinned deployment configuration.

Other statuses include `receiptId` and `observedAt` in UTC ISO format with millisecond precision. Provide `placement` as follows.

| Status | Placement field |
| --- | --- |
| `accepted` | `null` |
| `placed` | Object with `id`, `version` and `url` |
| `removal_requested` | Same placement object when known, otherwise `null` |
| `removed` | Same placement object if there was a known placement, otherwise `null` |

Provide a canonical public HTTPS placement URL or `null`. Use the default HTTPS port without credentials or a fragment. Only the [campaign tags](#campaign-references) above are allowed in a placement query. IDs and version strings use 1 to 128 ASCII letters, digits, hyphens or underscores, starting with a letter or digit. An observed placement ID and version stay bound to that delivery, including in later removal receipts. A removal write can establish a request acknowledgement. Confirmation requires GET readback of `removed`, which certifies the tombstone and actual cessation of that placement. An unknown removal is read back before replaying the idempotent request. The adapter follows up on an acknowledged request with readback.

In `provider` mode, the configured publishing tool supplies the authenticated receipt and readback. In `custodian` mode, configure the controlling custodian's public ECDSA P-256 verification key. Every non-absent reply carries `evidence`, a base64url unpadded Web Crypto (64-byte raw) ECDSA SHA-256 signature over the UTF-8 `JSON.stringify` of this array. A removed receipt with verified custodian evidence is stored distinctly from provider confirmation.

```js
[
  schema, deliveryId, revisionId, destinationId, controllerId, manifestSha256,
  status, receiptId, observedAt,
  placement?.id ?? null, placement?.version ?? null, placement?.url ?? null
]
```
