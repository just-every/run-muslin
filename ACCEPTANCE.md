<!-- Generated from CONTRACT.md by contract-docs. Edit CONTRACT.md, then regenerate. -->

# Accept a Muslin installation

The primary journey: The company's agent brings the brand and existing sources into the studio, captures the real product or obtains an authentic customer contribution, edits and delivers assets within their permissions, then updates or removes placements as the product or rights change.

## Progress

| Tier | Done | Partial | Missing | Total |
| --- | ---: | ---: | ---: | ---: |
| Core | 1 | 17 | 0 | 18 |
| Agent surface | 0 | 1 | 0 | 1 |
| Later | 0 | 0 | 3 | 3 |
| Full target | 1 | 18 | 3 | 22 |

Judged from the code and tests at commit `783b795876081ce1b78c8018fce1f99f8eaa40c2` (2026-12-13). The published image workflow was verified locally, including restart. Field proof register: 0 rows; 0 passed, 0 failed, 0 not run.

## Core

### Managed image variants

#### MEDIA-013 — Make two image variants and restrict one use

Core · published · **done**

**Requirement.** In a local Muslin installation, a signed-in studio editor can use a company-held PNG with recorded permission to make a landscape website image and a square organic image. The editor can create managed links, restrict website use, and see the affected link placements while the organic image stays available.

**Acceptance.**

1. Sign in as an owner or administrator. Add one PNG the company may use, record permission for website and organic preview, and render both image variants.
2. Create a managed link for each variant. Restrict website use and verify that every affected managed link appears blocked with its placement and withdrawal reason. The website link refuses access and the organic link still serves the same image.
3. Restart the local installation and verify the same placement trace and link results.

**Evidence.** `README.md` and `tests/agent.test.mjs`
**Gap.** Verified in a local installation. Hosted operation is unverified.

### Core

#### MEDIA-001 — Brand and brief

Core · target · **partial**

**Requirement.** Start a demo, image or clip from a brand profile and a versioned brief in the editor or through the agent. A brief records product, audience, use, destination, CTA and claim evidence. A brand profile supplies fonts, colours and logos with their use terms.

**Acceptance.**

1. Create two product briefs against one brand profile and produce distinct previews with their own message, source and CTA.
2. Change a brand colour and a claim source. An older brief still shows and exports the values it used, and the new brief can select the updated values.
3. Run a creative-only project from brief to export with the proof library empty.

**Evidence.** `tests/agent.test.mjs`
**Gap.** Brief snapshots retain brand colour and claim source. Logo editing is limited.

#### MEDIA-002 — Media library and source lineage

Core · target · **partial**

**Requirement.** Extending BASE-INPUT-003, preserve original media alongside separately stored derivatives and keep source links, asset digests, capture or import times, and origin type. Show the revision and exact original segment behind each used asset.

**Acceptance.**

1. Ingest original video, image, audio and caption files with their source and rights reference. An exported clip links to the exact range and identity of its originals, including audio and graphics.
2. Differentiate product captures, customer recordings, company-produced files, third-party assets and generated media in previews and manifests. A recording imported without reliable origin remains marked unverified.
3. Upload a file with a false media type or invalid content. It stays outside usable assets and the error identifies the file. Original footage stays private during inspection, playback, derivative generation and export preview.

**Evidence.** `tests/library.test.mjs`
**Gap.** The library limits originals to 8 MiB. Segment maps accompany offline edits.

#### MEDIA-003 — Film the actual product

Core · target · **partial**

**Requirement.** Record selected real product interactions, stills and action timings via a browser capture runner and a native macOS recorder. Make the capture source clear and offer trims, cursor framing and redaction that preserve what the product did. Extending BASE-DATA-004, keep session and workspace boundaries on recording and rendering.

**Acceptance.**

1. Capture a named demo browser environment via explicit target and scoped session. Retake a changed product step at a newer supplied build. Each take shows the allowed origin, selected environment, optional build/ref, capture time, viewport and recorded steps.
2. The agent records a selected Mac window through the native recorder with system capture permission and attaches the result to the project. If macOS requires a person to grant that permission, the agent presents the scoped request, observes the grant and resumes capture. Cancelling capture or switching to a window outside its scope produces no unintended source.
3. A staged app with example data is marked as a demo environment. Redacting one part changes the appropriate stills, thumbnails, video frames and caption text before delivery. Overlays and joins leave original product statements and action order intelligible, and generated imagery has a distinct source class.
4. A capture loses its scoped session mid-run. The stopped job identifies the missing step and leaves any incomplete footage private. A continued or repeated run retains the verified successful sources with their own timestamps.

**Evidence.** `scripts/capture/tests/capture.test.mjs`
**Gap.** Native window capture requires a permitted Mac session for field verification.

#### MEDIA-004 — Editable short video and images

Core · target · **partial**

**Requirement.** Compose product footage, customer evidence, branded static images and licensed supporting media into editable scenes with cuts, crops, zoom, text, audio, CTA and captions. Keep alternate versions editable through the same project.

**Acceptance.**

1. Make a polished product clip and still card from two real captured steps. Trim and zoom a shot, replace one step, and save a second revision without altering the first.
2. Edit caption text and timing over a spoken source, preview the result, and export timed captions with the rendered clip. The operator can inspect the original words from the edit.
3. Use existing files, editable captions and templates from an initial setup with no generation account. Reopen the project on another browser session and render the same chosen cut, crop, branding and captions.

**Evidence.** `scripts/render/render.test.mjs`
**Gap.** The timeline editor uses local JSON and FFmpeg.

#### MEDIA-005 — Variants for campaign destinations

Core · target · **partial**

**Requirement.** Make variants from one brief and edit, including static and short-video outputs for landscape, square and portrait. Give each variant a destination, output size, editable hook and CTA, and a placement preview. Carry ingredient restrictions and disclosure into all variants under PROOF-005.

**Acceptance.**

1. Make distinct square and portrait ad creative and a landscape demo from the same sources. Change only the portrait hook and crop. Existing variants retain their own edits and display the intended channel and CTA.
2. Inspect previews for text, important screen content and caption bounds. A rendition outside the selected destination's supported dimensions, file types or safe zones shows the conflict and can be fixed within the project.
3. Replace a source and see each affected variant with its source revision, without changing a delivered file in place.

**Evidence.** `tests/creative.test.mjs`
**Gap.** Destination layouts use generic safe areas.

#### MEDIA-006 — Generated production assets

Core · target · **partial**

**Requirement.** Use a configured company image or short-video provider for decorative images, visual concepts and B-roll. Extending BASE-DATA-004, record the model, permitted inputs, provider reference, generation label, stated use terms, estimate and observed usage when available.

**Acceptance.**

1. Generate one background image and short decorative clip using the configured provider. The library preserves the input lineage and provider receipt, and generated output stays visibly distinguishable from product and customer evidence in the project and delivery manifest. Private footage with use terms excluding an outside processor stays out of the request, including references and prompts.
2. A provider without an eligible credential, a declared use restriction or a request beyond the company's configured spend allowance produces an explained job outcome. A failed request leaves existing versions intact. An ambiguous provider result is reconciled before a retry can incur a second charge.
3. An asset originating as generation cannot serve as a claim that a product interaction occurred or a customer made a statement. A generated layer stays classified as generated after crop, recode or reuse.

**Evidence.** `tests/generation.test.mjs`
**Gap.** The provider boundary is tested with synthetic traffic. No paid field receipt.

#### MEDIA-007 — Delivery assets and handoff

Core · target · **partial**

**Requirement.** Deliver an identified revision as appropriate files or a structured handoff to a page, campaign or publishing tool. Include accessibility information, output facts, source references intended for the recipient and applicable use terms. Write PROOF-006 placement records on delivery.

**Acceptance.**

1. Download exact-revision MP4 and caption files, a PNG or JPG static image with alt text, and a handoff manifest with delivery ID, destination, file digests, CTA and any required disclosure. Each resolves to the version selected.
2. The agent sends the exact asset through the permitted destination interface and checks its acknowledgement or placement. A prepared packet, completed delivery and confirmed placement have distinguishable receipts. A connected tool acknowledges the delivery ID and can report a URL and external version. A file-only delivery remains traceable by recipient and declared use.
3. Replace a shot and render a new package. A previous release keeps its distinct files, destination and provenance. Rights and disclosures are checked again at delivery using the current record.

**Evidence.** `tests/delivery.test.mjs`
**Gap.** A live controller must verify external delivery and removal.

#### MEDIA-008 — Share a guided product walkthrough

Core · target · **partial**

**Requirement.** Use captured stills or video to build a hosted and embeddable linear demo with click-through steps. Extending BASE-PUBLIC-001 to BASE-PUBLIC-003, provide a shareable controlled version and an offline media path.

**Acceptance.**

1. Place three real captures in a clickable step sequence with explanation text and a CTA. An allowed page embeds the demo and visitors can advance steps and read captions with a keyboard or screen reader.
2. Download the same path as linear video and individual step images with accompanying text.
3. Update one step and release a new version to a managed embed. A stale, disabled or expired placement serves no restricted ingredient, including through direct media URLs.

**Evidence.** `tests/walkthrough.test.mjs`
**Gap.** Managed walkthroughs use permitted card revisions.

#### MEDIA-009 — Creative move-in

Core · target · **partial**

**Requirement.** Extend BASE-DATA-001 with file imports for Screen Studio, Canva, Arcade and Supademo output and supplied media libraries. Keep originals or recorded original references and a transparent count of what is reusable.

**Acceptance.**

1. On a read-only source set, preview a Screen Studio MP4, Canva images/video and available Arcade or Supademo step media and text. Show accepted files, rejected items, legacy links, rights gaps and interaction or edit history absent from the export.
2. Commit and replay the batch after a partial download failure. Each source ID resolves to one intended asset with its original digest. A subsequent file fills an exception without copying another asset or creating a live placement.
3. The agent rebuilds an active walkthrough from its sources, compares it beside the old link, replaces authorised embeds and verifies the result. Existing placements stay live until their replacements are ready and authorised.

**Evidence.** `tests/move.test.mjs`
**Gap.** Readers require unpacked files and a supplied manifest for mapped walkthroughs.

#### PROOF-001 — Customer request and recording packet

Core · target · **partial**

**Requirement.** Prepare and send an attributable request for genuine customer evidence. The packet includes open questions, the requester's identity, proposed uses, a private recording or upload link, and optional filming notes for a named participant. Extending BASE-ACCESS-003, the participant link is scoped to that request.

**Acceptance.**

1. Prepare a working packet with a named contact, practical audio/framing instructions, prompts and proposed use terms. From a phone, the customer opens it without creating an operator account and can respond in their own words or decline.
2. The agent sends and follows up under the company's communication policy. It records the real sender and transport receipt, checks an uncertain send before retry, expires a forwarded or reused link when appropriate and reissues it for an authorised recipient. Other customers' submissions and unshared materials stay private.
3. A member with access to the submission record can see whether the packet is prepared, sent, opened where observable, declined or returned. If an on-location recording is needed, the agent handles the request, framing guidance and intake. The contribution comes from the actual participant, with the camera operator recorded if another person was needed on location. The agent verifies the return and continues production.

**Evidence.** `src/studio/proof/`
**Gap.** A permitted sender and real transport receipt are needed for field proof.

#### PROOF-002 — Authentic customer intake

Core · target · **partial**

**Requirement.** Collect original text, video or audio supplied by a real participant, or ingest a company-held source with origin evidence and actual contributor identity. Record recording permission distinctly from later publication permission. Extending BASE-INPUT-003, keep raw footage private.

**Acceptance.**

1. The named participant records a browser video or uploads their own take and responds to the recording terms. They may preview and retake before submission. A retry after a dropped upload produces one private response and a truthful receipt.
2. The agent retrieves and attaches footage recorded with the participant's permission, recording the custodian, actual speaker, permission evidence, date and relevant source. A support quote, third-party review, recording, testimonial import or unconfirmed identity appears as a private candidate while its authority or grant is unknown.
3. An agent may label, transcribe or suggest a source excerpt. Asking it to create a participant's statement, clone the participant's face or speech, or submit synthetic footage as their performance produces no usable testimonial source.
4. A text-only response can go from intake through scoped permission to a live text embed without making a creative project.

**Evidence.** `src/studio/proof/`
**Gap.** Participant tests use isolated contributions.

#### PROOF-003 — Record and inspect actual permission

Core · target · **partial**

**Requirement.** Represent the terms a participant or competent rights holder actually gave on a versioned record. Link the exact language and evidence to the asset or allowed revisions, publisher/use/channel/territory, permitted edits, attribution, disclosures and start/end dates where applicable. Track separate authorities for a speaker, logo and any supporting customer material.

**Acceptance.**

1. The contributor sees the actual terms and can allow website use through a specified date while declining paid placement, or retain the work privately. The studio shows the recorded choice, exact wording, source revision, actor and time. A later release is a separate event.
2. Supply a document giving company logo use and a separate record covering the speaker's words and image. Removing either applicable ingredient permission changes the affected placement decision and points to the relevant grant.
3. Attach a source with missing terms, unclear rights holder or incompatible periods. The proposed channel stays unresolved with the missing evidence named. The company's workflow policy or a provider's import status never becomes a substitute for the source permission.
4. A person with access to a contributor link can read the person's own recorded terms and corresponding scope, then ask to narrow or withdraw it. The link reveals no third-party agreement or private operator note.

**Evidence.** `src/studio/permissions.ts`
**Gap.** Terms and holder identity rely on supplied evidence.

#### PROOF-004 — Faithful quote, clip and case study

Core · target · **partial**

**Requirement.** Turn genuine submissions into quotations, short excerpts and structured stories while keeping each factual claim tied to the words, recorded segment or supplied business evidence behind it. Put any case facts and figures in context with the supporting source and the disclosure they require.

**Acceptance.**

1. Trace a quotation to the original words and a cut to exact source times. Edits and ellipses show the omitted context in private inspection. An editor may reselect the range without overwriting the original.
2. Build a case study from a named customer's problem, product use and outcome, with a source for each reported number, original measurement period and relevant population or definition. Missing or contradictory results are visible in the draft, and the unsupported claim is excluded from any deliverable presented as factual.
3. If the customer's release calls for confirmation of specified edits or an exact revision, generate a participant link to that material and store any actual response on that revision. A revised quote or new stated result carries its own terms and supporting source.
4. For a material connection supplied to the studio, include the appropriate disclosure from the business's supported disclosure record on the public quote, clip and story. Suggestions and incentives cannot require a positive response.

**Evidence.** `src/studio/proof/`
**Gap.** A real contributor must verify any claim that requires personal confirmation.

#### PROOF-005 — Scope at use

Core · target · **partial**

**Requirement.** Evaluate every deliverable against the current intersection of rights for its sources and transformations, for the declared publisher, audience, channel, purpose, place, terms, time and version. Enforce the same decision through UI, MCP, delivery, scheduled handoff and public retrieval. Extend BASE-OPS-005 with the rights and asset revisions behind each decision.

**Acceptance.**

1. Use a genuine clip with valid website rights in a web embed. Try the same clip in a paid-ad export and receive a specific use mismatch. A claim, logo, audio cue or source edit without adequate scope gives its own reason.
2. Combine two assets with different rights or expiry and use is available for their intersection during its valid period. A technical recrop covered by the terms can be used. A newly altered testimonial statement outside those terms cannot.
3. A scheduled delivery prepared while rights are active and executed after expiry or withdrawal produces no restricted content. A concurrent grant change during an outbound operation becomes a receipt with the actual delivery state and an immediate removal action if bytes already reached the destination.

**Evidence.** `tests/rights.test.mjs`
**Gap.** The managed card flow is covered. Offline edits need their own use checks.

#### PROOF-006 — Known placements

Core · target · **partial**

**Requirement.** Give each live managed share, embed, download and external handoff a durable placement or delivery ID mapped to exact asset and rights revisions. Extending BASE-PUBLIC-001 and BASE-PUBLIC-002, present controlled evidence on a company-owned link or embed with minimum public information.

**Acceptance.**

1. Publish one permitted testimonial card and case study on managed links, share a permitted clip with a connected publisher, and log an external destination. Search by speaker or asset ID and get each known use with its version and control owner.
2. The public reader sees only the authorized attribution, release-facing explanation or disclosure, and intended output. Raw evidence, customer contact, internal metrics and permissions paperwork stay private.
3. A job retry creates one placement. For a send with an uncertain result, the agent checks the original delivery ID at the destination before retrying. It can resolve the result with provider readback or verifiable evidence from a custodian who alone controls the destination.
4. On the public homepage, identify the website landscape, its one recorded placement and the desk listed for that copy before opening the Run chooser. The Fernway example uses static text and reads no installation data.

**Evidence.** `tests/agent.test.mjs`
**Gap.** Only known copies and deliveries are traceable.

#### PROOF-007 — Expiry, withdrawal and removal

Core · target · **partial**

**Requirement.** Give contributors a way to request withdrawal and the company a way to record its effect and propagate it to known uses. When an applicable right ends or is withdrawn on the record, stop studio-controlled delivery and keep external removal work and its receipts visible. Rights expiry ends use under BASE-DATA-002, with erasure separately governed by BASE-DATA-003.

**Acceptance.**

1. Exercise expiry and withdrawal separately. After each effective event all affected first-party pages, embeds, thumbnails, captions and new media requests stop serving the content, including CDN and signed-playback paths. Exercise an already-issued playback link and a warmed cache. Every studio-controlled delivery path must honor the current withdrawal state and stop at the first applicable expiry.
2. A contributor can submit and read back the withdrawal request with its own receipt. The business can see the terms, authority and withdrawal history, and a grant reinstated later has its own evidence and version. A postponed render or paused delivery cannot resurrect withdrawn content.
3. The agent removes an affected third-party embed or ad through its controlling tool wherever authorised. If only an external custodian can remove it, the agent sends the specific removal request and follows through. Provider confirmation with readback, custodian confirmation with evidence, and an external copy with no confirmed removal stay distinguishable. The buyer can see the destination, actual custodian and latest observed status.
4. Exercising erasure removes personal data and derived private files within the Base obligation. Preserve only the permitted redacted trail needed to show a removal happened. Test that withdrawal and erasure remain effective when a render job is already in flight.
5. Link one clip to a website, an organic post and a paid campaign, then remove only the paid permission. The agent sends the affected placement ID once to the tool controlling that ad, takes the permitted removal action and checks what happened. The withdrawal stays open for any unconfirmed result. The still-permitted website and organic post retain their grants.

**Evidence.** `tests/agent.test.mjs`
**Gap.** Managed links are checked on read. Remote removal depends on external evidence.

#### PROOF-008 — Proof move-in and exit

Core · target · **partial**

**Requirement.** Extend BASE-DATA-001 with previewed migration from Senja, Testimonial.to, Vocal Video and company source files. Preserve known rights and usage as supplied, and retain explicit unknowns. Export portable originals, editable sources, source mapping, permissions, append-only rights history and delivery/placement records.

**Acceptance.**

1. Preview Senja CSV and videos, Testimonial.to CSV with its consent evidence, and a supplied Vocal Video or drive archive with its releases. Report row/file counts, source IDs, duplicates, expired links, absent media, precise grants and unknown terms. Imports with documented matching scope remain usable for that same scope.
2. Retry a missing testimonial video with a fresh link. One asset and one appropriate permission history result. Third-party materials without evidence remain private, even when a source vendor called them approved or verified.
3. Restore the archive into an empty deployment. The operator can trace the same exact source ranges, grant versions and known destinations, including expired or withdrawn assets. Restore cannot reinstate authority, replay a send or republish an expired placement.

**Evidence.** `tests/move.test.mjs`
**Gap.** Historical restore preserves records without activating their past authority.

## Agent surface

### Agent surface

#### MEDIA-010 — Operate the studio over MCP

Agent surface · target · **partial**

**Requirement.** The agent runs the studio through MCP within the role and standing authority of a named person. Company policy decides the disposition of actions based on their context. People set policy and Pause. An agent cannot widen its authority, falsify attribution, solve a CAPTCHA or enter another person's password or 2FA code. It uses authorised APIs, exports and permitted interfaces when a connector lacks a step. Request only a genuinely reserved contribution, with the exact scope, proper actor and return condition. The participant's actual account and the rights holder's permission in PROOF-001, PROOF-002, PROOF-003 come through the scoped link or from authentic evidence already supplied. Native capture uses the operating system's granted recording permission and the selected target.

| Tools | What the caller can do | Core clauses served | Risk classes it can carry |
|---|---|---|---|
| `brand.get`, `brief.save`, `asset.search`, `asset.ingest` | Set a brief and brand, locate permitted assets and ingest original media with lineage | MEDIA-001, MEDIA-002 | standard, sensitive, access |
| `capture.prepare`, `capture.start`, `capture.attach` | Set the target and steps, run permitted browser or native capture and attach the verified result | MEDIA-002, MEDIA-003 | standard, access, external, sensitive, live |
| `project.edit`, `variant.make`, `render.start`, `job.status`, `job.cancel` | Edit, preview and render a revision, inspect costs/status and stop a job | MEDIA-004, MEDIA-005, MEDIA-006, PROOF-007 | standard, sensitive, external, money |
| `generation.estimate`, `generation.start` | Estimate and create a labelled image or decorative clip using configured provider | MEDIA-006 | standard, external, money, sensitive |
| `delivery.prepare`, `delivery.send`, `walkthrough.edit`, `placement.publish`, `placement.record` | Build or release an exact revision, send to an external target and record actual placement or evidence | MEDIA-007, MEDIA-008, PROOF-005, PROOF-006 | standard, external, commitment, live, sensitive |
| `proof.request.prepare`, `proof.request.send`, `proof.request.cancel`, `proof.request.status` | Prepare a recordable packet, issue or reissue the scoped link, take back one that never left and monitor genuine response progress | PROOF-001, PROOF-002 | standard, external, access, sensitive |
| `outside.list` | List by IDs and times what participants said or ended since a time | PROOF-002, PROOF-007 | standard |
| `stops.read`, `stops.take` | Read who told the company not to write to them and take the stops people gave another tool, so that they get no request | PROOF-001 | standard |
| `proof.source.attach`, `proof.source.describe`, `proof.story.edit` | Attach a real response or source, transcribe, locate ranges, draft a story, edit and inspect claim evidence | PROOF-002, PROOF-004 | standard, sensitive, external |
| `rights.request`, `rights.record_evidence`, `rights.check` | Request terms or a revision from the rights holder, capture externally supplied evidence with attribution and check a proposed use | PROOF-003, PROOF-004, PROOF-005 | standard, external, commitment, sensitive, access |
| `placement.find`, `rights.record_withdrawal`, `placement.remove`, `placement.reconcile`, `proof.erase` | Find all variants and deliveries of a source, record a withdrawal, remove managed uses, reconcile external takedowns and exercise erasure | PROOF-003, PROOF-006, PROOF-007 | standard, external, live, destructive, sensitive |
| `import.preview`, `import.apply`, `import.reconcile`, `import.undo` | Preview a source batch, apply or reconcile private records and take an unused import back | MEDIA-009, PROOF-008 | sensitive, destructive |
| `archive.export`, `archive.restore`, `archive.search` | Export studio records, restore private history and search it without reactivating rights or placements | MEDIA-009, PROOF-008 | sensitive, destructive |

The top-level `importScopes` array in [seed.json](seed.json) lists the scopes that can bring in history. Both `import.apply` and `import.reconcile` can write historical sources. They share `studio:transfer` with preview. Restoring an archive can bring in external history, so `studio:archive` also counts as an import scope. Export and read-only history search share that grant. Ordinary studio reads, resource reads and private brief edits need neither scope.

Apply BASE-AGENT-010 to event polling. Offer role-scoped resources for briefs, source manifests, capture maps, claims, restricted grants and delivery receipts. Offer signed events for capture/render completion, returned proof, rights expiry or withdrawal, placement changes and acknowledged removal. Include instructions for preparing a real customer filming packet and refreshing a released demo. Tools return stable IDs, typed errors, requested and actual side effects, expected-revision conflicts, relevant budget and duration limits, and links. Private originals and terms are available only where current role and source scope permit. Media prompts, transcripts, imported pages and manifests are untrusted inputs to operations.

**Acceptance.**

1. A named agent completes both a browser demo journey and a customer request to a permissioned story using the public MCP transport, reading the same source and delivery IDs shown in the UI. It retrieves inputs, runs capture or sends the request, edits and delivers the permitted assets and verifies their placements. The customer's account and the rights holder's permission record their actual actors.
2. Exercise two company policies with different publication dispositions. The same tool honors each policy, refuses out-of-role access, respects Pause, and keeps the existing placement and its real controller visible.
3. Replay a timed-out delivery, update stale edit inputs, and update rights mid-flight. The caller gets the true delivery state, conflict or takedown needed while private media remains within declared routes.
4. The agent sends a recording packet with the named participant, questions, proposed use, instructions and a working upload link. It checks for the return and continues other work while waiting. It verifies the returned clip and actual contributor action, then resumes editing and delivery within the recorded scope.

**Evidence.** `tests/agent.test.mjs`
**Gap.** Full specialist event delivery requires an enrolled installation.

## Later

### Later

#### MEDIA-011 — Advanced capture and editing

Later · target · **missing**

**Requirement.** Add a Windows desktop capture and richer professional edit workflows, including multi-cam, offline editing interchange and branching sandbox tours where there is repeat demand.

**Acceptance.**

1. A Windows operator records a selected app and imports separate mic and app audio tracks. A supported editor exchange carries the selected media, cut order and captions.
2. A branched product capture spanning two permitted user journeys plays accurately without access to the original live product session.

**Evidence.** None.
**Gap.** Later scope.

#### MEDIA-012 — Signed content provenance

Later · target · **missing**

**Requirement.** Offer optional interoperable Content Credentials for compatible outputs, keeping sensitive inputs and company records private.

**Acceptance.**

1. Export a clip with a valid credential identifying permitted source classes and covered edits. A changed file fails its original verification, and the studio describes what was signed without asserting the truth of the content.

**Evidence.** None.
**Gap.** Later scope.

#### PROOF-009 — Enterprise and regional rights operations

Later · target · **missing**

**Requirement.** Support company-specific signed release services, translation workflows and organisational proof programmes with explicit regional terms.

**Acceptance.**

1. An authorised e-sign provider returns the exact release, signer evidence and jurisdiction captured at signature. A translated excerpt carries source-language evidence and separate use terms where needed, and a restriction for one territory does not authorize delivery to another.

**Evidence.** None.
**Gap.** Later scope.

## Field proof register

A provider receipt, permission from a contributor and removal by an outside custodian require evidence from the party involved. A local exercise cannot establish those results.
