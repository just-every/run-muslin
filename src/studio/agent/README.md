# Muslin MCP integration

Call `agentResponse(request, env, execute)` before ordinary app authentication or redirects. Return its response when it handles the path. Use the same canonical runtime bindings as the app and pass the dispatcher shared with the native studio routes. Base owns `/mcp`, protected-resource metadata, `/agents` and its person API, and the signed policy, grant, access-revocation and decision-relay routes. The specialist-event key challenge is served at `/api/rer/specialist-event-key`.

## Native dispatcher

The MCP arguments for an edit, for example, use this shape.

```json
{
  "name": "muslin.brief.save",
  "arguments": {
    "payload": { "product": "Exhibition", "brand": "Gallery", "colour": "#691948", "hook": "Spring collection", "cta": "Visit", "audience": "Visitors", "channel": "website", "purpose": "Preview", "claimEvidence": "Exhibit catalogue" },
    "idempotency_key": "sample-edit-4"
  }
}
```

Save with `studio:edit` before gathering media. Include a stable `idempotency_key` on mutations and supply `expected_revision` only when you know the current revision. Keep the returned `structuredContent.id`. To verify the brief independently, use `resources/read` with `studio:resource:brief` and URI `muslin://brief/<id>`. Compare the saved fields, including `destination`, which defaults to `channel` when omitted.

## Reopen a campaign placement

For each authorized cut, call `muslin.delivery.prepare` with its own delivery ID and the exact permitted destination and recipient. For example, the following payload identifies a paid portrait.

```json
{
  "cutId": "<cut id>", "deliveryId": "ad02", "provider": true,
  "destination": "ads", "recipientId": "addesk",
  "ctaUrl": "https://shop.example.com/visit?utm_campaign=spring-paid&utm_content=portrait",
  "campaignId": "spring-paid",
  "utm": {"utm_source":"network","utm_medium":"cpc","utm_campaign":"spring-paid","utm_content":"portrait"}
}
```

Use only public campaign references. The optional `campaignId` and `utm` go to the controller. They do not rewrite the CTA or establish performance or permission. See [allowed tags](../delivery/PROTOCOL.md#campaign-references). Use the same fields with `muslin.placement.publish` for a managed cut or `muslin.placement.record` with the exact public `url` of an existing external copy. Supply `cutId`, `destination` and `controller` for either. Repeat with the same fields to recover the same placement.

Call `muslin.delivery.send` with `deliveryId`. A replay of its operation key returns the original receipt. After an uncertain result, use a fresh key with the same delivery ID to read back before any retry. Use `muslin.placement.find` with `assetId` or read `muslin://placement/<id>` with `studio:resource:placement`. Match `cutId`, `digest`, `grantIds` (immutable versions), `campaignId` and `utm`. For a connected delivery, `url` is the controller-confirmed placement and `ctaUrl` is the click destination. A null URL means no public location was established.

After `muslin.rights.record_withdrawal` for the grant and channel, use `affected` to identify copies. Pass an affected controller's `deliveryId` to `muslin.placement.remove` and check `muslin.placement.reconcile` for confirmation. Check the other channel separately.

## Check managed links before a campaign ends

With `studio:read`, POST these JSON-RPC requests to `/mcp`. Start with only a current or future UTC horizon. Use your own date ending in Z. The example pages one link at a time for inspection.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"muslin.placement.find","arguments":{"payload":{"horizon":"2026-12-27T04:49:25.799Z","limit":1}}}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"muslin.placement.find","arguments":{"payload":{"horizon":"2026-12-27T04:49:25.799Z","limit":1,"cursor":"<nextCursor>"}}}}
```

Read `result.structuredContent.items`. Repeat with the same horizon and returned `nextCursor` until null. The default limit is 20, with integers 1–50 accepted. Each page recomputes current rights across the studio at `asOf`. Restart from page one on a stale cursor or after making changes. Omit horizon, cursor and limit for the ordinary history search. Do not mix the studio-wide query with asset or request filters.

1. Escalate `withdrawn`, `expired` and other `unavailable` links first. Check `reasons` and stop using blocked material. A later grant cannot reopen the old cut. Permanently removed links contribute only to `retired` and stay closed. Managed removal is immediate with no pending phase.
2. Refresh `upcoming` links in order of earliest loss. The selected revision's coverage starts at `from` inclusive and ends at `until` exclusive. A loss exactly at the horizon is included. For these rows `reasons` explains what fails **at that future boundary**. Check `allowedNow` separately. All ingredients must remain covered by the cut's bound grant versions. Known later losses are omitted.
3. Review `unknown` rows last. A missing start or no known end cannot establish a guaranteed window. Equal deadlines sort by placement ID. `total` includes unknowns.

To verify a replacement, rerun the query with a later horizon if necessary. Disappearance alone cannot verify success. Use the returned asset ID for the full placement history, then reopen your own authorized job. Compare the placement ID, URL, campaign, revision, current cut ID, digest, grant IDs, format and dimensions. An undo creates another revision. The separate placement resource below needs `studio:resource:placement` and includes recorded response counts.

```jsonl
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"muslin.placement.find","arguments":{"payload":{"assetId":"<assetIds[0]>"}}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"muslin.job.status","arguments":{"payload":{"jobId":"<cutId>"}}}}
{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"muslin://placement/<id>"}}
```

This forecasts recorded rights only. It cannot predict new restrictions, establish audience access, verify stored bytes, or inspect external copies. Walkthrough steps (`walkthroughStep`) require a new walkthrough. The query reads current records and grants on every page, so the page limit bounds output, not database work. Concurrent changes can require another read.

### Local Worker evidence — Sun Dec 20 04:50:10 UTC 2026

After the pinned build, run `"$HOME/reap" node --test tests/managed-origin.test.mjs` in the Cloud builder. The fixture uses synthetic PNGs, local D1 and MCP against the emitted Worker with outbound traffic refused. Its dates move with the clock.

- On base `a0bdfe1`, the seven-day query with limit 1 returned all three links, including the one beyond the horizon. Current authorization had no projected end.
- At 2026-12-20T04:49:26.878Z the updated read returned two matches across two pages. The 1920×1080 landscape ended December 22 at 04:49:25.799Z. The 1080×1080 square ended exactly at the example horizon. The portrait ended one millisecond later and the external record was excluded. Before and after paging, the placement resource matched exactly, including one GET 200 and one GET 304. A resource-only agent received `insufficient_scope`. Invalid limits, dates and cursors were refused.
- A second grant left revision 1 unchanged. After a local refresh only the square remained in range. With horizon `2026-12-30T04:49:25.799Z`, revision 2 appeared once with two grants and coverage through December 29 at 04:49:25.799Z. Job digest and resource history matched. Undo restored the original deadline at revision 3. The old cursor was refused.
- Website withdrawal moved the square ahead of the landscape. After permanent landscape removal a refresh was refused. An undated grant appeared last as unknown. A six-second grant passed from upcoming to expired. The withdrawn, retired and expired URLs each returned HTTP 410.

The read creates no placement changes to reverse. For an authorized edit, follow the undo procedure below while both cuts are permitted. To roll back the feature, revert the change and rebuild. No migration or counter repair is needed. Stop sending horizon queries to the old Worker because it ignores these fields.

## Refresh or undo a managed link

Use `studio:read`, `studio:edit` and `studio:delivery`. A managed placement keeps its URL, destination, controller, campaign and UTM tags. Choose the same source assets, use, format and dimensions. Walkthrough steps belong to their release. For a controller delivery use the [controller workflow](#refresh-one-controller-placement).

Send these `tools/call` params to `/mcp`, substituting the IDs from each result and using fresh operation keys for a new exercise. Select an available `kind: "managed"` item from `structuredContent.items`. Save its URL, cut ID, digest and numeric `revision`. Existing links start at 1. GET that URL and compare the SHA-256 of the response body to the saved digest.

```jsonl
{"name":"muslin.placement.find","arguments":{"payload":{"assetId":"<asset>"}}}
{"name":"muslin.project.edit","arguments":{"payload":{"cutId":"<original>","hook":"Revised"},"idempotency_key":"edit-home"}}
{"name":"muslin.placement.publish","arguments":{"payload":{"placementId":"<link>","expectedRevision":1,"cutId":"<edited>"},"idempotency_key":"publish-revised"}}
```

Check the returned `id`, `url`, `revision`, `digest` and `grantIds`. GET the same URL with the old ETag in `If-None-Match`. Changed bytes return 200 and a new quoted digest. A matching validator returns 304 only while access is allowed. Responses retain `no-store`. Check the other size independently.

On timeout, repeat the exact call and operation key to retrieve its receipt. Read `placement.find` again for live state. On `revision_conflict`, inspect the winning cut before deciding whether to make a new change. The required `payload.expectedRevision` guards the link even if its original bytes have since been restored.

**Undo** by selecting the original `cutId` from `history` and using the current revision (2 here) with a fresh key. Verify the original digest on GET. This appends revision 3. Both cuts and earlier receipts remain intact.

```json
{"name":"muslin.placement.publish","arguments":{"payload":{"placementId":"<link>","expectedRevision":2,"cutId":"<original>"},"idempotency_key":"undo-home"}}
```

Both cuts must still be authorized. Removal permanently closes the URL. A withdrawn cut stays blocked without automatic rollback. To exercise withdrawal only in an isolated trial with `studio:rights`, call `muslin.rights.record_withdrawal` with `{"grantId":"<grant>","channel":"website","reason":"Exercise ended"}` and a fresh key. Verify the affected link returns 410 even with its last ETag.

### Compare origin delivery across revisions

After finding the link, use `studio:resource:placement` to send this request to `/mcp`. The placement search alone does not return counts.

```json
{"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":"muslin://placement/<link>"}}
```

Parse `result.contents[0].text` as JSON. For this placement only, join `originDelivery.revisions` to `history` by `revision`. Compare the same UTC days and account for differing time on the link. An undo starts a separate revision even when it restores identical bytes.

Each `days` entry gives `utcDay` (YYYY-MM-DD), `get200` (asset responses) and `get304` (conditional responses without bytes). Keep the two measures separate. Only direct GETs to the managed URL count. HEAD, signed-in editor checks, private previews, walkthrough routes and refusals are excluded. Retries, automated requests and your own anonymous checks can count. These numbers establish neither humans, impressions, unique viewers nor external cache hits. They cannot show whether a client finished downloading.

- `coverage: "unknown"` with `days: null` means there is no record. Never substitute zero.
- `partial` means recording began after publication. Earlier traffic is unknown.
- `fromPublication` means the publishing Worker recorded a starting zero. Days are sparse. Only the publication day and days with recorded responses appear.
- `status: "recordedOnly"` applies even with a starting zero. Old Workers and failed counter writes can leave gaps. If the counter cannot be read, `status: "unavailable"` replaces the series.

Apply additive migration `0032_managed_origin.sql` before upgrading Workers. The previous Worker can run with the table in place. Leave it intact on rollback to preserve recorded counts. Traffic served during rollback cannot be reconstructed.

### Identify a cut from a campaign time

Read `muslin.placement.find` again or call `resources/read` on `muslin://placement/<link>` with `studio:resource:placement`. Match the managed URL, campaign and placement ID. Check `history[].format`, `width` and `height` for the intended size. The brief ID and edit ID are included when recorded. Two cuts can have identical copy, and one cut can appear in several revisions.

For a past UTC instant, choose the row whose `authorization.from` is at or before that instant and whose `authorization.until` is later or null. Compare instants in the same time zone. If the campaign spans a change, keep every overlapping interval. Use revision order to distinguish changes recorded in the same millisecond.

- `createdAt` and `selectedUntil` bound the selection at that URL. The next revision or first permanent removal (`removedAt`) closes it.
- `authorization` narrows that interval to recorded permission. Its `endedBy` is `superseded`, `removed`, `rights` or null. Coverage can end while a cut is still selected. A null end means no end observed yet. A null authorization means the available records cannot establish coverage at publication.
- `grantIds` preserves the cut's original binding. `authorization.grantIdsAtStart` identifies the versions covering publication. `rightsNow` checks those bound grants for the cut's use at read time, independently of removal. A later unrelated grant cannot extend an old cut.

These records show the studio's selection and permission history. They cannot establish requests, views, campaign performance or availability to a particular viewer.

For example, to undo revision 3 with the cut selected during revision 2, take its `cutId` from the matching row. With `studio:read`, reopen your own still-authorized job and compare its ID, digest, format and crop. The equivalent `muslin://job/<cutId>` read needs `studio:resource:job`. The job remains subject to the original operator and current rights checks. Stop if the link is no longer available or the intended cut is blocked.

```jsonl
{"name":"muslin.job.status","arguments":{"payload":{"jobId":"<revision-2-cutId>"}}}
{"name":"muslin.rights.check","arguments":{"payload":{"cutId":"<revision-2-cutId>"}}}
{"name":"muslin.placement.publish","arguments":{"payload":{"placementId":"<link>","expectedRevision":3,"cutId":"<revision-2-cutId>"},"idempotency_key":"undo-2"}}
```

Use the latest link revision for `expectedRevision`. Check revision 4 and hash a fresh GET against revision 2. A replayed publication receipt describes the earlier operation. It cannot confirm current access.

### Local Worker evidence, 2026-12-20 UTC

The base Worker at `a99b4e5` issued two links for a synthetic PNG. Publishing an edited cut there created a third placement. In a separate run the updated Worker opened the original two links on the same local database. Refresh, replay after restart and undo kept two placements. Two edits against revision 3 produced one revision 4 and one conflict. Website withdrawal affected one placement, with zero pending removals. The organic square still served its original bytes. Refreshing it with hook `Revised square` and undoing advanced it from revision 1 to 3. Removing it permanently closed that URL. A fresh website grant could not reopen the withdrawn URL.

| GET body | SHA-256 |
| --- | --- |
| Website 1920×1080, original and undo | `a7010ee62e7eb7f3618d8b3b36b14d3af92573046f31e0681207c3ce69abc090` |
| Website 1920×1080, revised | `ba2265442707724a3d3cc1252042ebb54c4d4b35565e9c898fe48526c4fd48db` |
| Organic 1080×1080, original and undo | `ebb72fc57589ad417e1aea8fded363365668024494ef669189bfcb9b1e6bce8b` |
| Organic 1080×1080, revised | `4580e1e43cadc508aaaecd01fb9afd1d1f4a2d9304ed818f4ff099f6a0e76bcd` |

### Campaign history check, 2026-12-20 UTC

On the disposable built Worker at `c38aaa7`, `placement.find` and the placement resource returned the same history before and after the oldest grant expired. The trace lacked size, permission end times and per-cut current rights. The job read and authorized undo already worked.

With the updated Worker, the same synthetic copy and campaign on two sizes produced separate histories. On the 1920×1080 link, revision 2 covered 01:20:25.719Z up to 01:20:25.942Z. Replaying its publish after restart left revision 3 selected. The first grant expired at 01:20:33.596Z. Revision 1 could no longer be used. Revision 2 still had a second covering grant. Undoing to its left crop produced revision 4 with the same 48,750 bytes and SHA-256 `d2144edf8dc99821d5ea22e6fbb7ddd3fdf00cee60360759bda668acf310dfab`.

Its authorization ended at 01:20:40.596Z, before retirement at 01:20:42.156Z. GET with the last ETag returned 410 even after replay. The 1080×1080 square retained its own bytes until removal. Repeating removal preserved its first end time. Both URLs returned 410 after restart.

## Refresh one controller placement

Use the existing `muslin.*` tools with `studio:read`, `studio:edit`, `studio:delivery` and `studio:removal`. Check [controller support](../delivery/PROTOCOL.md#linked-replacements) first. Both copies can serve during the change.

1. Call `placement.find` with `assetId`. Select the exact controller copy by delivery ID, placement ID, version, campaign and cut. Save the original cut ID and digest. Call `project.edit` with that `cutId` and just the changed fields, such as `hook`.
2. Call `delivery.prepare` with the payload below. Keep the destination and recipient. Omitted campaign, UTM and CTA URL fields carry over. Check the new manifest, digest and grants.
3. Call `delivery.send` with `{"deliveryId":"summer"}`. Wait for `handoff.status` of `placed` with no issue or removal. Match the receipt and check the live version and bytes at the controller. An acknowledgement alone leaves the original in service.
4. To retire only the old copy, call `placement.remove` with `{"deliveryId":"spring","replacementDeliveryId":"summer"}`. If removal is pending, call `placement.reconcile` with `{"deliveryId":"spring"}`. Verify `provider_confirmed`, the old placement's `supersededBy` and the unaffected sizes in `placement.find`.

```json
{
  "cutId": "<edited portrait cut id>", "deliveryId": "summer",
  "predecessorDeliveryId": "spring", "provider": true,
  "destination": "ads", "recipientId": "addesk"
}
```

**After interruption**, find the original's `replacements` and match the candidate's `predecessor`. These are also in the scoped placement and delivery resources. A replay with the same operation key returns the saved answer. Use a fresh key to reconcile the attempted delivery ID. Only retry an upload after bound `absent` readback, using the same packet and ID. A `delivery_conflict` means the ID already binds another packet or recipient. Use the original fields for recovery and a fresh ID for a changed packet.

**To reverse**, before requesting retirement, keep the verified original and remove only the candidate by its own delivery ID. Once retirement starts, reconcile it first. After confirmation, repeat steps 2–4 with the original authorized cut, a fresh ID and `summer` as predecessor. Compare the restored digest to the original. A retired ID stays closed. A withdrawal still requires separate follow-up on every affected copy.

## Import scopes

The top-level `importScopes` array in [seed.json](../../../seed.json) lists the two scopes that can bring in history. The [agent surface](../../../agent-surface.json) maps each tool to its required scope.

- `studio:transfer` covers `muslin.import.preview`, `muslin.import.apply` and `muslin.import.reconcile`. Preview reports on a supplied batch. Apply and reconcile can both write sources and evidence.
- `studio:archive` covers `muslin.archive.export`, `muslin.archive.restore` and `muslin.archive.search`. Restore accepts an actor’s export ID or an inline `muslin-move/v1` archive with its expected SHA-256. It stores private history without granting publication rights. Export and search share restore’s scope even when the caller only needs historical lookup.

Use `studio:read` for `muslin.brand.get` and `muslin.asset.search`. These reads, private briefs and individual asset uploads require no import grant. For installation backups see [Operations](../../../OPERATIONS.md).

## Dispatch and admission

Call `agentAdmission(input)` at dispatcher entry. It reads immutable, in-process metadata carried on a symbol. The payload contains application data and cannot supply that metadata through JSON. Preserve the original input reference until the dispatcher reads it. Use the admission's current sponsor, agent, scopes, client and consent for authorization and attribution. Persist its operation ID, idempotency key and named approvers where the native workflow needs them.

Three internal dispatcher actions use the same metadata. Keep them inside the server dispatcher and require genuine admission for them.

- `agent.inspect` receives `{ action, payload, replay }` and returns an `Inspection`. It is a read-only preflight over current native records. Validate actor access and action arguments. Resolve the audit-safe native target, numeric revision and bounded opaque guard for the decision facts. Compute Base classes from actual destinations, amounts, rights, disclosure, provider eligibility and other effect facts. For an access change, identify the actual subject and direction so Base can refuse self-escalation. For a mutation, supply an audit-safe summary of the planned effect. For a completed replay, recheck the current actor's access to the retained receipt without depending on an unconsumed preparation record. Base retains the original effect facts on replay.
- `agent.resource.read` receives `{ kind, id }` and returns the current permitted read projection or `null`. Apply current role, client, consent, source rights and erasure checks to every read, including event visibility. Serialize projections without private object keys, credentials or raw media URLs.
- `agent.erasure.fenced` receives `{ action, payload }` and returns whether the authorized native target is under an active subject erasure fence. Consult the same native fence used by the mutation transaction. The erasure operation itself follows the native erasure service's own admission.

For effects, compare the admitted revision and guard with the current native state at the effect boundary. Include the relevant rights and authority revisions in the guard even when they update separately from the edited record. The same guard binds Base's approval evidence. Record actual attempted effects and provider receipts using the original operation identity. An uncertain delivery must reconcile its original delivery ID before any retry. Keep Pause, current permissions, spend and duration limits, and rights effective when queued work runs. A request for prohibited promotion is a native refusal. Authentic contributor testimony, rights-holder evidence and OS capture permission come through their native flows.

Return `NativeReceipt` with `result` as the native JSON object, and optional `resources` and `events` from observed native state. Put stable IDs, limits, actual effects and unresolved destination state in `result`. Use the released `ToolRefusal` for typed refusals where execution made no effect. An ambiguous or partial effect needs a durable native receipt. Never return credentials, contribution-link tokens, private originals or authority-bearing URLs in retained tool results, summaries or events.

## Released Base setup

Use the unchanged `agent-door`, `agent-access-revocation`, `operator-auth`, `specialist-events`, `owner-claim` and their transitive imports in `src/modules`. Use Foundation's `Bindings`, `authConfig(env)` and `operatorAuth(env).getSession(request)`. The same operator allow list and native session rules apply here. Business subjects resolve through the durable owner and team mappings.

- Apply Base's `agent-door/schema/agent-door.sql` and `agent-door/schema/replay-aliases.sql` as migrations. Use the Base adoption guide for existing schemas and native erasure. Integrate `agentErasureStatements` into the existing erasure transaction using Muslin's artifact map, checkpoint and `SESSION_SECRET`. Exclude installation-only authority, outbox and replay-alias rows from portable archives.
- Apply operator-auth's native schemas, Business settings migrations `0001` through `0003`, and the import door's revoked key ledger. Adopt signed Business settings through the existing settings handler before admitting Business tokens.
- Supply the canonical `AUTH_ORIGIN`, `DB`, `OWNER_EMAIL` and the existing `SESSION_SECRET` used by Foundation. Paired installs use `RER_OWNER_CLAIM_ISSUER`, `RER_OWNER_CLAIM_INSTALLATION_ID`, `RER_OWNER_CLAIM_PUBLIC_KEYS` and optional matching `RER_OWNER_CLAIM_APP_ORIGIN`.
- Supply `RER_AGENT_INSTALLER_KEYS` only where the deployer issues installer grants. For a Business-managed installer, use `muslin-studio` as the studio job in deployment configuration. Archive and erasure have separate jobs and scopes. Request the subset needed for the job. In this Base release, retained event polling uses a Business token with `events:read` and the relevant resource scopes because installer job validation covers native tool and resource scopes.
- Apply `specialist-events/schema.sql`. Set `MUSLIN_IMPORT_DOOR_KEY` to the native import door's permanent revoked-key namespace. Include `studioEventStatement` in the same D1 batch as each native transition using a stable event ID, then call `sendDueStudioEvent` from existing scheduled work. An unpaired installation skips the signed outbox. Agent receipts can also retain the scoped MCP event. Use `emitStudioEvent` for a committed transition attributable to an actual native person.
- Base enforces class rules and their per-call and daily limits. Enforce configured provider spend caps at the native provider boundary, including ambiguous-result reconciliation.

The surface declares runtime capabilities and actions. The public-route tests exercise the wire and policy with synthetic native records. Complete the Base conformance journey with the integrated action payloads, resource projections and classification fixtures, and exercise the real capture and contributor flows against the shared native services.
