# Private contributions and evidence

This module covers PROOF-001 through PROOF-004. Apply `migrations/core/0022_proof.sql` to the core D1 binding, beside `studio_records` from `0021_studio.sql`, which keeps the cancelled requests. Before dispatch, register the deployment's private uploads binding with `bindProofMedia(db, bucket)` from `index.ts`. Pass the same D1 binding object to both entry points. The studio uses D1 for records and private recording chunks. The tests also exercise the storage interface against R2.

## Worker entry points

- Call `participant(request, db, origin)` for public `/contribute/*` after the deployment's host and public path rate-limit checks. It returns `null` for paths outside that prefix. Declare the prefix in the deployment's public paths. Pass the configured HTTPS origin verbatim, without a trailing slash. Local exercises can use `http://localhost:<port>`.
- Call `proof(db, actor, action, input, origin, requester?)` after authenticating the session or agent, authorizing the operation and applying company policy and Pause. Supply the trusted requester or the agent's attributable identity from the session. A request and its records belong to the stable actor that prepared it. `requester` is the name the participant reads in the message and on the page, such as the company's. It defaults to the actor. Return binary `Response` results directly through the authenticated API. Map `ProofError.status` and `ProofError.code` to the operator API error format.
- Transport, provider reconciliation, policy decisions, rights enforcement at delivery, publication and takedowns belong to their respective integrations. Preserve the request, source, review, revision and receipt IDs at those boundaries.

## Participant pages and APIs

A packet URL ends in `/contribute/<linkId>#<capability>`. The page asks the participant to open the request, then supplies the fragment value in `Authorization: Bearer <capability>` on its same-origin API requests. The document, APIs and originals use private no-store responses. The document uses a nonce-based CSP and denies framing. A link addresses one contribution or one exact review and has an expiry, a revocation state and an observable first private open. The expiry ends the time to answer. After an answer the same link stays open to read that answer and withdraw, without the recording or excerpt: a returned contribution, and a confirmed review that accepted a use, until the link is revoked. A use past its last day is told there as ended, with where its copies stand, and is not offered to take back. Reissue replaces the capability for the same named recipient.

| Route under `/contribute/<linkId>` | Schema |
| --- | --- |
| `GET /view` | Participant and requester names, relevant prompts or review revision, offered terms, scoped response and scoped withdrawal receipts. For a cancelled request only `calledOff`, the requester's name and the wish for no more mail, until the link would have expired. `POST /answer` then answers 410 with the code `cancelled`. |
| `POST /answer` | JSON or a multipart `payload` JSON field with one optional `original` file for a contribution. Provide `name`, `outcome`, a list of accepted term `choices` and optional `comment`. A contribution outcome is `returned` or `declined`. For `returned`, provide `recordingAccepted: true` and `text`, an original, or both. Optional video `cameraOperator` identifies another person who filmed it. Optional `durationMs` is supplied timing where the container gives no duration. A review outcome is `confirmed`, `declined` or `changes_requested`. The last requires a comment. Review choices apply to its exact revision. |
| `POST /withdraw` | JSON with `key`, `name`, `choice`, `type: "withdraw" \| "narrow"` and `note` when narrowing. Choose an accepted option ID or `private_intake` for a returned contribution. Returns a withdrawal request receipt. After ten changes to one permission a further change is refused. A withdrawal never is. |
| `GET /original` | Streams the link holder's own submitted original through their contribution link, until the time to answer is over. The page names that day and says so afterwards. |
| `GET /excerpt` | Serves the verified media file for the clip review on this link. Playback starts at the beginning of the prepared excerpt. |

POST requires the configured same-origin `Origin` header. The name is an active scoped-link self-attestation, recorded as such. Provide a separate link for a different participant. The contribution and each review accept one immutable answer. Identical submission retries return the same receipt, and a different second answer returns a conflict. Participants can revisit the link to read their receipt or request narrower use or withdrawal. A changed proposal gets another revision or review.

Browser capture uses MediaRecorder with a local preview, retakes and an optional camera operator. Supported originals are WebM or MP4 audio and video, and PCM or float WAV audio. The page takes up to 8 MiB, which is what the studio can publish, and says so before a recording or an upload starts. The answer route still accepts up to 16 MiB from another caller. A recording above 8 MiB stays private, and attaching it to the studio is refused with its size. Browser recording stops after two minutes, or earlier at that size. Container validation checks the container structure and declared media kind. Original metadata marks the duration as container-derived, supplied or unknown. Excerpts and transcript ranges require a known duration.

## Operator actions

Operator IDs and retry keys accept letters, digits, underscores and hyphens. Timestamps in term and measurement input are UTC ISO 8601 with milliseconds. The mail and the page show `website`, `organic` and `paid` in a scope's `channel` as "website", "posts that are not ads" and "paid ads". Any other channel is shown as written. An `endsAt` at midnight UTC is shown as the last day before it. Stored terms and API answers keep both values as sent. Link lifetimes use seconds from 60 to 2,592,000 and default to seven days. Operator rows include UTC epoch milliseconds for recorded events.

An agent has `muslin.proof.request.prepare`, `send`, `cancel`, `status` and `reconcile`, `muslin.proof.response.read` and what else its tool list shows. Reading a packet, expiring or reissuing a link, and recording a transport receipt belong to a person signed in to the studio. A request an agent prepared and never sent needs no clean-up: nothing leaves until it is sent.

### Request and dispatch

| Action | Input and result |
| --- | --- |
| `proof.request.prepare` | `key, participant: {name, contact}, prompts[], filmingNotes?, recordingTerms, choices[], disclosure?, ttlSeconds?`. Returns `requestId`, the active `linkId`, `expiresAt`, exact `packet` and `packetSha256`. Through the agent door the packet is left out, because it holds the customer's private link. Use the same key to recover a prepared request. |
| `proof.request.packet` | `requestId, linkId`. Reads the packet for the named recipient and its digest while the link still opens. |
| `proof.request.status` | `requestId`. Reads prepared, cancelled, sent, observed-open, declined or returned state, and refused when the owner said no to an agent's send, link history, review responses, transport receipts and withdrawal requests. `staleOriginals` counts private objects still staged after 15 minutes. |
| `proof.request.cancel` | `requestId`. Calls a request off for good until its contribution or a review is answered, whether or not it was sent or opened. Closes every link, and no new link, dispatch or recorded yes follows. Answers 409 while a yes by mail, on paper or in a call is on record. Returns `outcome` (`cancelled`, `already_cancelled` or `already_answered`), `state`, and for a cancelled request `cancelledAt`, `mail` (`sent`, `unknown` or `not_sent`), `opened` and `means`. The record is one row of `studio_records`, and the status returns it as `cancellation`. |
| `proof.request.expire` | `requestId, linkId`. Revokes the link immediately, also for withdrawal. For an answered request reissue it instead. |
| `proof.request.reissue` | `requestId, linkId, ttlSeconds?`. Replaces the link while retaining the original contribution or review and its answers. |
| `proof.request.send` | `requestId, linkId, key, transport, intent: "initial" \| "follow_up"`. Reserves dispatch and returns a disposition, attempt and packet digest. `send` includes the exact packet and `transportIdempotencyKey`. `recheck` identifies the existing attempt and receipt history. |
| `proof.request.receipt` | `requestId, attemptId, key, observation: "sent" \| "not_sent" \| "uncertain", actualSender?, reference, evidence`. Attach an actual observed result. A sent observation requires the actual sender. |
| `proof.request.recheck` | `requestId, attemptId`. Reads recorded evidence, transport name, packet digest and the original idempotency key for checking the transport. |

Dispatch the stored `packet.to`, `packet.subject` and `packet.body` verbatim under the authorized sender. The packet digest hashes the UTF-8 JSON serialization of the stored `{to, requester, subject, body, url}` in that order. Transport uses the stable attempt ID as its idempotency key. On `recheck` the transport integration checks the original operation and attaches what it observes. Only an actual `not_sent` observation opens a fresh initial attempt after uncertainty. Issue a follow-up as its own permitted action after an observed initial send and before a participant response. Store receipts from the real transport. A link open does not serve as transport evidence.

### Responses and revisions

| Action | Input and result |
| --- | --- |
| `proof.response.read` | `requestId, reviewId?, receiptId?`. Reads the exact received contribution or review, accepted terms, attribution, media digest and withdrawal history. `endedUses` is `none`, `some` or `all`, as of now and over every yes to this request, the reviews' included: an answer read again under an earlier approval leaves out withdrawals recorded since, so when it says `some` or `all`, call again without `requestState`. `stillAllowed` lists the uses of this answer that still stand now, by their IDs in `response.choices`: one that ended on their page, by letter or on its last day is not in it. Readback includes the review's exact revision and offered terms. |
| `proof.response.original` | `requestId, receiptId`. Reads the contribution's authenticated original as a streamed `Response`, with content type, attachment disposition, private cache headers and SHA-256. |
| `proof.source.attach` | `requestId, key, receiptId` to attach the exact returned source. For supplied evidence use `requestId, key, kind, text?, file?, filename?, durationMs?, sourceRef?, custodian?, speaker?, capturedAt?, identityEvidence?, recordingPermission?, cameraOperator?`. The `file` is a Worker Blob or File. |
| `proof.source.describe` and `proof.source.original` | `requestId, sourceId`. Read scoped source metadata or original bytes, respectively. |
| `proof.source.transcribe` | `requestId, sourceId, expectedVersion, segments: [{startMs, endMs, words}]`. Stores a new operator-attributed timed transcript of the immutable recording. Use expected version zero on creation. |
| `proof.source.transcript` | `requestId, sourceId, version`. Reads the specified transcript, times and operator attribution. |
| `proof.excerpt.edit` | `requestId, sourceId, kind: "quote" \| "clip", id?, expectedVersion?`. Quotes use ordered, separated, half-open UTF-16 `ranges: [{start, end}]` into original text. Optional `transcriptVersion` selects joined transcript words with one newline between segments and includes corresponding source times. Clips use half-open `startMs, endMs`. Edits preserve earlier revisions and omitted quote context. |
| `proof.story.edit` | `requestId, title, customer, claims[], id?, expectedVersion?`. Each claim is `{section, statement, evidence[], measurement?}`. Sections are `problem`, `use` and `outcome`. Evidence entries use `{id, version, stance: "supports" \| "contradicts", measurement?}` referencing an exact excerpt. A measurement supplies `{value, unit, measuredFrom, measuredThrough, population, definition}`. Returns all draft claims with issues and a `factual` projection containing grounded claims and their measurement context. |
| `proof.revision.read` | `requestId, id, version`. Reads an exact quote, clip or story revision. |

The authenticated media ingester can read a returned receipt, download or attach its exact bytes, verify SHA-256, and carry the existing receipt and source IDs forward. A supplied source `kind` is `company_recording`, `business_evidence`, `third_party` or `unverified`. Document the original's custodian, date, source reference, and for a company-held recording the actual speaker, identity evidence and private intake or recording permission. Incomplete and unverified sources remain private candidates with named evidence gaps. Operator transcripts are annotations of the attached recording.

Story measurements require matching values and original measurement context in the cited evidence, plus the cited words containing the figure. Cite competing results with their own measurement context. The revision holds the draft, the exact excerpt references and evidence gaps so a writer can inspect or redo the selection.

### Terms and confirmation

| Action | Input and result |
| --- | --- |
| `rights.request` | `requestId, key, revisionId, version, choices[], ttlSeconds?, clipMedia?`. Issues an exact material review packet. An empty list requests confirmation of the material alone. Include optional publication terms to obtain permission for this revision. Supply prepared media on the first review of a participant-supplied clip revision. |
| `rights.record_evidence` | `requestId, key, subject: {kind, id}, expectedVersion, authority: {holder, capacity, evidence}, outcome: "granted" \| "declined", language, scope, revision?`. Records actual externally supplied evidence with exact wording and attribution. Use expected version zero for the first record for a subject. Subjects are `source`, `logo` and `supporting`. Use the protected asset's stable identifier. A yes to any of them counts once a person approved the call or confirmed it under Stories. A no or an earlier end date counts at once. |
| `rights.inspect` | `requestId, subject, beforeVersion?`. Reads up to 50 versioned records with authority, evidence and exact language, and a cursor for older records. |
| `rights.check` | `requestId, use, revision?: {id, version}, subjects?: [{kind, id}]`. Use supplies `publisher, purpose, channel, territory, audience` and an optional additional `edit`. A revision supplies its own contributing source IDs. Without one, name the source under `subjects`. Include every additional logo or supporting ingredient. Without `use` it returns `invalid_input`, and without subjects and revision it checks no permission, so `eligible` is false. Neither says what the person answered: read that with `proof.request.status` and `proof.response.read`. Returns per-subject grant evidence IDs, exact scopes, unmet requirements and disclosure wording. A pending withdrawal for the proposed use is surfaced as an unmet requirement. |

Each proposed choice is `{id, language, scope}`. Scope is `{publisher, purpose, channel, territory, audience, edits[], attribution, disclosure?, startsAt?, endsAt?}`. Use consistent channel and territory identifiers across terms, dispatch and delivery. Edits are `verbatim`, `excerpt`, `technical` and `exact_confirmation`. End dates are exclusive. `private_intake` is reserved for requests about the contribution itself.

A material connection requires `disclosure: {connection, evidence, wording, condition: "unconditional"}` at preparation. Each proposed use carries that wording. Exact revision material carries the business-supported wording, and rights checks surface applicable release disclosure text. Confirmation attaches to the reviewed revision. When a contributor selected `exact_confirmation` on the original terms, a subsequent confirmation-only review can satisfy that condition for the selected revision. A revision carrying new terms requires the contributor to select the scope they actually allow.

### Prepare a private clip for review

Select a proper, half-open subset `[startMs, endMs)` of a participant recording. Save it as a clip revision and keep the returned JSON, or read that exact version with `proof.revision.read`. With authorized operator access, obtain the source through `proof.source.original` and save it to a private local file. For audio or video supplied in WAV, MP4, M4A or WebM, run the local FFmpeg preparer.

```sh
node --experimental-strip-types scripts/render/clip.ts source.webm revision.json clip-media.json
```

The new private JSON file contains a `clipMedia` object. Merge it into the normal `rights.request` input with the same `revisionId` and `version`. Its fields are `revisionId`, `version`, `sourceSha256`, `startMs`, `endMs`, `type`, `durationMs`, `sha256` and `bytesBase64`. Prepare a shorter revision if the encoded file exceeds 700 KiB.

The preparer verifies the source SHA-256 and cuts decoded media before encoding a standalone WAV or H.264 MP4. Video uses frames whose source timestamps are in the selected range and fills the excerpt to its exact duration. Review validates the artifact's SHA-256, format, duration and match to the stored revision and range. Source-content verification happens in the authorized local preparation step.

The first successful review pins the artifact to that version. Retries and further reviews for that version reuse the pinned bytes. A changed range requires its own saved version and prepared file. A legacy clip review without a prepared file needs a new review key and packet. Missing or corrupted prepared data blocks playback and submission for that clip review. Store the preparation files privately and remove the local copies when finished.

## Local exercise

Run `node --experimental-strip-types --test tests/proof.test.mjs` with Node 22.20 and the public `miniflare` package available for local D1 and R2 bindings. The tests use synthetic requests, media, transport observations and permissions.

## Stored references

- `proof_requests.id` owns contribution records. `proof_links.id` identifies an expiring capability, its exact packet and digest. Keep packet fragments within the authorized transport and participant page.
- `proof_transport.id` is the dispatch idempotency key. `proof_transport_receipts.id` identifies an attributed observation on that attempt.
- `proof_answers.id` is the participant receipt. Its evidence preserves the offered terms actually accepted and the actor method. If the customer said how to name them, `nameAs` holds it and stands as `attribution` in each accepted term. An earlier Worker does not know such an answer and closes its cards. `proof_withdrawals.id` identifies a request against one accepted choice or private intake. `studio_withdrawal_notices` keeps whether the owner was mailed about it. It names no customer and is erased with the withdrawal. `studio_agent_notices` keeps the same for the agent's mailbox, about answers too.
- `proof_sources.id` identifies an immutable original. Its optional `answer_id` identifies the exact received contribution. `proof_transcripts` keys timed annotations by source and version. `proof_revisions` keys excerpts and stories by ID and version. `proof_reviews.id` identifies the exact proposed confirmation and terms.
- `proof_grants` keys supplied authority records by subject and version. Matching use scopes retain separate histories. `proof_grant_confirmations` names the person who stood behind a recorded yes. Without a row there the record can shorten or end a use and never open one. `proof_original_objects` indexes private media, including staged originals interrupted between storage and commit. The authenticated original readers resolve a committed reference and stream through the binding. Clip reviews commit the prepared file in the existing private chunk tables together with the review and its link.
