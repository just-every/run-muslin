# Muslin migration

The signed-in studio and sponsored agent both use the [transfer handler](../transfer.ts).
Agents use the [import scopes](../agent/README.md#import-scopes) under company
policy and Pause. Replacement or publication of an
embed is a separate, authorized operation through the studio's delivery
workflow. The migration retains the old reference and the material needed for
comparison.

## Preview input

| Field | Schema |
| --- | --- |
| `product` | `screen-studio`, `canva`, `arcade`, `supademo`, `media-library`, `senja`, `testimonial.to`, `vocal-video`, or `company` |
| `sourceSet` | Stable ID for the vendor workspace, collector, or library within the destination workspace |
| `asOf` | UTC ISO instant used to report expiry and permission evidence consistently |
| `csv` | Optional CSV text for the four proof products |
| `columns` | Optional map from CSV field names below to exact headers in this export |
| `items` | Optional array of source and step entries described below |
| `files` | Optional array of `{ path, mimeType, base64, sha256? }` for supplied files |
| `origin` | Optional `company` for a batch of files the company made itself, or `unverified`, the default. Only a person signed in to the studio can apply a `company` batch. For records already imported, a person confirms `{ product, sourceSet, rightsRef, sourceIds }` with `import.vouch` |
| `rightsRef` | Required with `origin: "company"`. The document or statement that says so |

A source entry has `sourceId` and optional `title`, `text`, `legacyUrl`,
`sourceDate`, `contributor: { name?, email?, company?, role? }`,
`legacyConsent: { choice?, terms?, date?, evidence? }`,
`media: { path?, url?, expiresAt?, sha256? }`, `attachments: string[]`,
`permissions`, and `uses`. A `media` object declares that an original is
expected. Use its relative `path` to pair the original with supplied bytes.
Attachments use the same relative paths. A known use is
`{ id, destination, observedState, observedAt?, externalVersion? }`, where
`observedState` is `live | removed | expired | delivered | unknown`.

- **Screen Studio** reads exported MP4s.
- **Canva** reads exported images and videos. Give each output its own stable
  source ID, or omit `items` to use relative file paths as IDs.
- **Arcade and Supademo** read image and video exports and supplied step text.
  Give the walkthrough a `sourceId` and put its steps in `steps`. Each step
  has its own `sourceId` plus optional `position`, `title`, `text`,
  `media`, `legacyUrl`, `attachments`, `permissions`, and `uses`.
  The one-based array position is the default. Supply the original `position`
  when retrying one step on its own.
- **Media library** reads supplied image, video, audio, and text or caption
  originals. Screen Studio and library file-only imports also use paths as IDs.
- **Senja and Testimonial.to** read testimonial CSV rows plus paired files and
  evidence. **Vocal Video** reads respondent CSVs and paired originals,
  transcripts, captions, and releases. **Company** accepts CSV or the same
  manifest for company-held material.

CSV accepts a UTF-8 BOM, quoted commas, doubled quotes, and multiline quoted
cells. Common header aliases cover `sourceId`, `title`, `text`, `name`,
`email`, `company`, `role`, `sourceDate`, `type`, `mediaPath`,
`mediaUrl`, `mediaExpiresAt`, `mediaSha256`, `legacyUrl`,
`consentChoice`, `consentTerms`, `consentDate`, and `consentEvidence`. The names
Senja and Testimonial.to publish for their exports are read as they are. The
preview lists every other header in `unreadColumns`, and each record keeps their
values under `otherColumns` with the `asOf` of the export they came from. A
later export replaces them when they changed. A known use has no field for who
looks after that place. `placement.find` with `overview` reads a kept column whose
header says so, such as `Looks after`, and says `not known` without one. Senja lists the answer to a form's
first question under `attachments`: its video, or the first attachment of a row
without words, becomes the original the record expects.
A manifest item can supplement a row by `sourceId`. A row of an export without an
ID column is named by who gave it, when, and what it says, so a later export
meets the same records. Set a supplement's `csvRow` to the one-based data
record number. A supplement may also give its own `sourceId`. Keep such IDs on
later exports or retries. An erased row stays erased with or without that ID. CSV consent fields preserve the wording and observed response.
Structured permission evidence carries the identified authority and scope.

Supported file types are MP4, QuickTime, WebM, PNG, JPEG, WebP, GIF, MP3, M4A,
WAV, WebVTT, SubRip, PDF, and UTF-8 text. Proof originals can be video, audio,
or text. Releases, captions and supporting files can be attached to a source.
The reader validates container signatures and structure and verifies SHA-256
over the supplied bytes. Decoding and rendering belong to the media pipeline.
Paths are relative portable names and are never opened by the reader. Source
and media URL references keep the HTTP(S) origin and path. Query and fragment
values are omitted from these references. Preview can report conventional
signed-link expiries or a supplied `expiresAt` without following the URL.

`await preview(input)` returns file and source results, duplicate and rejection
reasons, source IDs, original digests, known links, pending files, counts of
reusable text or bytes, missing edit or interaction history, and rights gaps.
Counts describe the supplied batch. Text, permissions, known destinations and
files are private data. Display them as data and handle file downloads through
the authenticated host.

### Supplied permission evidence

Each entry has a stable legacy `sourceId`, positive integer `version`,
`action: "recording" | "publication"`, and
`decision: "allowed" | "declined" | "withdrawn" | "unknown"`. Optional fields
are `authority`, exact `terms`, `recordedAt`, `reference` to the evidence,
`evidencePath` to supplied evidence bytes, `scope`, and the subject
`subject: "text" | "original"` or `sourceSha256` binding to exact media bytes.

A complete publication scope specifies `publisher`, `channel`, `purpose`,
`audience`, `territory`, `edits` (array of allowed edits), `attribution`,
`disclosure`, `startsAt`, and `endsAt`. Explicit `null` dates indicate
unbounded terms. Explicit empty attribution or disclosure strings record that
the evidence requires none. Missing values remain unknown. A text-only row can
bind evidence to its stable, immutable text. An original needs a matching
`sourceSha256`. A vendor's approval label carries zero permission authority.
`documented` describes the supplied evidence and dates as of the preview.
The native rights evaluator can use authenticated evidence for its exact
matching subject and scope under current policy and rights state.

## Private import callbacks

```ts
interface ImportCallbacks {
  readImport(assetId: string): Promise<ImportState | null>
  writePrivateImport(change: ImportWrite): Promise<"written" | "conflict" | "erased">
}
```

`ImportState` returns the current `source`, append-only `permissions`, and an
opaque `revision`. The host uses a workspace-scoped, current read that can
observe a completed write after a lost acknowledgement. The write receives
`expectedRevision` (null for create), the merged private `source`,
`appendEvidence`, and newly referenced verified `files`. In one atomic
compare-and-set, persist the source mapping, immutable blobs and append-only
evidence keyed by ID and version. A blob is identified by MIME type and
SHA-256. Stage large native storage writes as private bytes and make the
records and blobs visible together. Return `conflict` when the revision
condition fails, `erased` when that record was erased here, and `written` only
once the complete change is readable.

`apply(input, callbacks)` and `reconcile(input, callbacks)` use the same
deterministic operation. Asset IDs derive from product, source set, source ID
and optional step ID. Existing origin bytes and evidence versions are
immutable. A pending source can gain an original or attachment, and an existing
asset can add later evidence versions. A known use with a later `observedAt`
replaces the earlier observation. An older or undated one changes nothing. Resubmit the entries that need repair
with their original IDs and the newly supplied files. The receipts distinguish
applied, unchanged, reconciled by readback, conflicting, failed reads, and
uncertain writes. A conflict with the same evidence version or a different
original reports the field and leaves the native record intact.

## Portable archive and restore

`exportArchive(snapshot)` takes the host's authorized native records and
returns a JSON-serializable `{ format: "muslin-move/v1", sha256, snapshot }`.
For native sources, use the source's original asset ID and its stable source
mapping. An `ArchiveSnapshot` contains these records.

| Array | Record schema |
| --- | --- |
| `sources` | `SourceAsset` with stable `id`, `source: { product, sourceSet, sourceId, stepId? }`, `kind`, private visibility, original digest and path, attachment references, and supplied metadata |
| `files` | `{ mimeType, sha256, base64 }` portable bytes for referenced originals, evidence, edit files and delivered outputs |
| `edits` | `{ id, version, ranges, files, document }`. `document` is the native editable JSON. Ranges are `{ kind: "time", assetId, sha256, startMs, endMs }`, `{ kind: "text", assetId, start, end }` with UTF-16 offsets, or `{ kind: "whole", assetId, sha256 }` |
| `permissions` | Supplied permission fields plus the native `id` and `assetId`, with every version retained |
| `rightsHistory` | `{ id, grant: { id, version }, sequence, actor, at, action, details? }`. Sequence is unique within a grant. Actions are `recorded`, `amended`, `expired`, `withdrawn`, `reinstated`, and `corrected` |
| `deliveries` | `{ id, destination, edit?, assetIds, grants, observedState, observedAt?, externalVersion?, details?, files }`. States are `prepared`, `sent`, `acknowledged`, `failed`, `uncertain`, and `unknown` |
| `placements` | Delivery-style destination fields with optional `deliveryId` and `controller`. States are `live`, `disabled`, `expired`, `withdrawn`, `removed`, `unconfirmed`, and `unknown` |
| `removals` | Optional local removal receipts referencing a placement ID, with the actor, controller where supplied, time and evidence |
| `proof` | Optional owned contribution requests, issued packet text with the capability removed, link timing, transport observations, answers, original recording references, sources, transcripts, material revisions, reviews, recorded grants and participant withdrawals |

Proof recordings share the existing `files` array. Their references include
the original filename, media type, length, checksum and known duration. A
recording referenced by both an answer and its attached source appears once.
A missing or corrupt committed original fails export. Proof reviews refer to
the exact material revision, and clips retain their source and time range.
Proof capture is scoped to requests owned by the authenticated operator,
including when an agent acts under that operator's authority. A contribution
another operator asked for is left out, with its file in the studio, its
permissions and every version, delivery, placement and removal that uses it.
Each operator exports their own.

A contribution the person withdrew stays in that operator's archive with its
recording and the withdrawal. Muslin itself plays and shares it no more. A
permission that no longer stands on its evidence is left out, or kept as
`withdrawn` when somebody recorded an end for it. Erase the request to take the
recording out of the studio and of every later archive. Archives you saved
elsewhere still hold it until you delete them.

Native deliveries preserve the exact revision and files, the historical
grant bindings, observed placement version, and ordered send, readback and
removal observations. A destination receipt represents what the ledger
observed at the time. Its original manifest checksum identifies the handoff
record even though the portable view omits its permission URL and connector
routing. The archive carries receipt evidence and redacts private capability
URLs, URL credentials, query strings and fragments from native metadata.

In a fresh native export, placement `observedState` is `live` for an available
managed link or a controller's `placed` readback. A controller can name a
placement in an acknowledgement before readback. That stays `unconfirmed`.

For a download, `delivered` in `details.status` means Studio issued a file.
For a manually logged copy it means someone supplied an address. Without
an address the log reads `recorded`. All three stay `unconfirmed` even when
removal is required or requested. Confirmed removal reads `removed`.
The trace's `url` is omitted from placement details. Recover a logged
address by placement ID in Studio. Keep separate IDs even for identical files.
Match `grants` to `rightsHistory` for withdrawals on the placement's channel.
The grant can still allow other channels.

Earlier archives may label a download or a logged address `live` without
evidence of publication. Keep those archives intact. Before passing a file on,
match its placement ID, filename and digest to the
[current handoff in Studio](../../../docs/placements.md#hand-off-approved-downloads).
Ask the named custodian about receipt and use.

The archive holds private personal information and intact original media,
including any information recorded in the media itself.

File references contain `path`, `mimeType`, and `sha256`. Edit and grant
references contain `id` and `version`. The archive checksum covers canonical
metadata and the ordered file digest and length manifest. Verification checks
all blobs and referenced records. Keep the expected digest with the trusted
export receipt.

`restoreArchive(archive, expectedSha256, callbacks)` calls the historical
write only after verification against the supplied digest. The studio stores
the verified archive and output bytes in a private transaction keyed by
digest. A successful restore returns `historyId`, and replay returns
`unchanged`. A digest already held by another operator returns `conflict`.
An earlier v1 archive retains its checksum and can be restored or re-exported.

Use that `historyId` with the authenticated studio `archive.export` action to
retrieve the exact restored archive. In an otherwise empty studio with one
archive for the operator, the regular export action re-exports that history.
The studio keeps multiple histories separately. Agent exports return an
actor-bound reference and digest. The corresponding bytes stay in private
studio storage and may be used by `archive.restore` on the same installation.

Restored records are available through the archive. They create no contributor
links, permissions, editor projects, scheduled jobs, outbox entries or live
placements. Historical archives and saved agent exports index source IDs
and `proof:<requestId>` subjects in `studio_ingredients`. Native erasure can
remove the stored record and its bytes through those entries. The studio
refuses to store an archive that references a tombstoned subject. Copies
downloaded outside the installation remain with their custodians. The
installation backup already includes the private studio history tables.

An agent sends an original that does not fit in one request
[in parts](../agent/README.md#send-a-large-file), up to 8 MiB.
Each batch allows up to 1,000 inputs and files, 16 MiB per file, and 24 MiB
of decoded files total. Archives accept up to 5,000 records per structured
collection, the same blob limits, and 4 million characters of metadata.
An inline Worker restore also has the existing 32 MiB request limit,
including JSON and base64. For large vendor exports, move-in can retain
source references and report absent bytes. The readers expect unpacked files
and supplied manifests. They do not fetch links, unpack vendor ZIPs, or
reconstruct editor features missing from the export.

## Commands

Preview a local synthetic Senja CSV. Add the manifest and local file bytes to
this input for a media preview.

```sh
node --experimental-strip-types --input-type=module - ./synthetic-senja.csv <<'JS'
import { readFile } from "node:fs/promises"
import { preview } from "./src/studio/move/index.ts"

const csv = await readFile(process.argv[2], "utf8")
const report = await preview({
  product: "senja", sourceSet: "example-export", asOf: "2026-05-01T00:00:00Z", csv,
})
console.log(report.counts)
JS
```

Verify an archive locally using the digest recorded with its export.

```sh
node --experimental-strip-types --input-type=module - ./move-archive.json "$MOVE_ARCHIVE_SHA256" <<'JS'
import { readFile } from "node:fs/promises"
import { verifyArchive } from "./src/studio/move/index.ts"

const archive = JSON.parse(await readFile(process.argv[2], "utf8"))
console.log((await verifyArchive(archive, process.argv[3])).sha256)
JS
```

Run the synthetic move-in, retry and restore flows.

```sh
node --import tsx --test tests/move.test.mjs
```
