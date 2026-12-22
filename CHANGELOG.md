# Muslin releases

## 0.1.25 — 2026-12-22

An agent can bring a company's real pictures, films and customer files in by itself. One call now holds about 6 MB of files, where it held about 750 KB. An original above that, up to 8 MB, goes in parts, and a part sent again after a lost answer changes nothing. A file that is too large is refused with its size and the limit before anything is stored. A call that waits for a person's yes carries up to about 1.3 MB of files, and once it is over Muslin no longer keeps what was in it. Erasing a customer takes one call for up to 25 records imported under their email address. The agent shows the list first, and points out records of somebody with only the same name without touching them. No later import under that address brings the person back, and no agent can ask them again. Sign-in links now tell the mail relay that they were asked for.

Read Send a large file and Erase a busy source in src/studio/agent/README.md, then docs/moving-in.md. First look at your existing grants, with the owner. Since 0.1.24 two permissions reach further than when they were given, and its instructions did not say so. studio:transfer also lets an agent take an import back with import.undo. studio:evidence:source also lets it search and read imported customer records, with names, addresses, words and evidence. Ask the owner whether each agent that holds one should keep it, and revoke the grants that should not. This version adds no scope. studio:erasure now also answers an email address with the IDs of its imported records and requests. Names and addresses in that list need studio:evidence:source, and the state of a request studio:evidence:status. These answers differ on purpose. asset.ingest, import.apply and import.reconcile take a file in parts with sha256, bytes, part and parts, and answer waiting until every part is here. import.preview checks the size of such a file and names it under inParts. proof.erase takes email, which alone erases nothing, and email with recordIds, which erases all of them or none, up to 25 at once. It also closes waiting calls that name the address or a longer one that contains it: send those of other people again. An approval for it shows record IDs and no address, so tell the owner whose they are. import.preview and import.apply list a row of an erased person as rejected with source.erased and no longer repeat its words. An import of an address erased this way is refused under every ID. proof.request.prepare and proof.request.send are refused for that address, and only a person signed in can decide to ask again. An erasure by recordId or assetId alone keeps out only that record, so use email when a person asks for everything to go. A request over 8 MiB is refused with max_bytes, and a call that needs a person's yes with over 1,800,000 bytes of arguments is refused as held_call_too_large before anybody is asked. The contents of a held call go once it is run, refused or expired. On the first scheduled run that also clears those kept by earlier versions, so save anything you still need from them first. The outcome, the times and who decided stay. Under a policy that asks for approval, cut files every 1,200,000 bytes. No migration and no new setting. Keep rer 0.2.273 and migrations 0033 and 0034. A mail relay that does not know the kind of a sign-in mail refuses it once, and Muslin sends it again without. Where the relay knows it, a sign-in link the owner asked for can arrive although they opted out of other mail. The 0.1.20 holds still apply: keep affected approvals, actions and paid reads held, reload every policy editor, never round, convert, reissue or replay, use opaque generation keys, and protect retained D1 results and owner and admin audit access. Isolate reads and writes externally and drain through Stop, undo and return. Keep signed 0.1.24 on the same stores and bindings for undo. Finish or leave unfinished uploads before you go back: 0.1.24 does not know parts, takes 1 MiB in one request, and leaves parts already sent in the store until you return. It reads every original that came in parts. It refuses the erased records themselves, but accepts a new row of an erased address and lets an agent ask that person again, erases one record per call, and keeps the contents of settled held calls. While on 0.1.24 hold imports, erasures and customer requests. After returning to 0.1.25, send proof.erase with the email of each person erased earlier if anything was imported meanwhile.

## 0.1.24 — 2026-12-22

An agent can move a company in from its shared folder, Canva downloads, testimonial collector and where-used sheet, and then find things again. A collector's export with no ID column now works as it is, the preview lists every column it did not read, and a wrong batch names the field to fix. asset.search finds imported records by words, person, place of use, permission and whether they were asked, shows what the old evidence amounts to today, and can return the picture. A known use can be corrected once it is taken down. import.undo takes an import back and keeps every no. An old approval never becomes permission to use a customer's words or picture. An agent cannot ask or write to an address that said no in an imported record. Which files the company made is a person's statement: the agent prepares the list and somebody signed in confirms it under Import sources. Erasing a customer's record also takes the imported copy, and the same export does not bring it back. This version also updates two libraries in the running Worker, hono and seroval, that had open security alerts.

Read docs/moving-in.md, then Import scopes and Ask a customer for a story in src/studio/agent/README.md. These answers differ on purpose. proof.request.prepare and proof.request.send are refused when the address said no in an imported record, where 0.1.23 went ahead. The refusal names the records. Leave that person out, or import a later yes as a later version of the same evidence. Only a person signed in can decide to ask again. possibleNo means somebody of the same name said no: check before you send. import.apply and import.reconcile refuse origin company from an agent. Import without it and give a person a .json file with product, sourceSet, rightsRef and sourceIds to confirm under Import sources. asset.search with any field returns an object with items, total and counts, where 0.1.23 ignored the field and listed every original. {} still lists originals, but without studio:evidence:source it leaves out imported files that a customer gave, and so do source resources. Unknown permission stays unknown until the person answers. If you gave the rows of an export without IDs your own sourceIds on 0.1.23, keep sending them, or each row arrives a second time. An original erased on 0.1.23 left its imported copy behind. Before you import anything again, search with imported true for a record that has a file and a null id, make sure it is the one that was erased, and erase it with proof.erase and recordId. No migration, data change or new scope. Keep rer 0.2.262 and migrations 0033 and 0034. The 0.1.20 holds still apply: keep affected approvals, actions and paid reads held, reload every policy editor, never round, convert, reissue or replay, use opaque generation keys, and protect retained D1 results and owner and admin audit access. Isolate reads and writes externally and drain through Stop, undo and return. Keep signed 0.1.23 on the same stores and bindings for undo. It has no import.undo and ignores every search field, does not check an imported no before a request is prepared or sent, brings an erased record back when the same export comes again, leaves the imported copy behind when an original is erased, and carries the older hono and seroval. While on 0.1.23 hold imports, erasures and customer requests. Returning to 0.1.24 shows the imported records, confirmed files and every no again.

## 0.1.23 — 2026-12-22

An agent can ask a customer for a story, look after their permission and report a withdrawal with its time. proof.request.send now delivers through Resend, SendGrid and Cloudflare. A request the mail sender refused reads not_sent with the reason, and one whose answer was lost is never sent twice. Before sending, managedIssues names each choice a managed link could not carry. The customer's private link takes an answer until it expires, then stays open to withdraw, without playing the recording again. An agent can also track a permitted piece posted by another tool. placement.record keeps it before it has an address, adds the address once, and stores dated counts with who counted. placement.find finds it by url or campaignId and shows removal required once permission ends. A call with wrong arguments now names the fields to fix, and a new write with an undeclared field beside its payload is refused before anything runs.

Read Ask a customer for a story, Post a permitted piece with another tool and When permission ends in src/studio/agent/README.md. These answers differ on purpose. Put every field inside payload: a new write with a field beside it returns undeclared_arguments and runs nothing, where 0.1.22 dropped the field and ran. A read still answers and names what it left out in _notice. invalid_arguments lists each field in problems instead of saying only that payload is invalid. placement.find filters by url and campaignId, which 0.1.22 ignored. An outside copy without an address reads recorded, and one found after withdrawal is recorded as removal required instead of refused. With studio:evidence:status, proof.request.status adds sends, one entry for each attempt to contact the customer. Reconcile an attempt that is uncertain, or pending for over 10 minutes, only with what the mail provider shows. Counts belong to whoever counted them, and null means unknown. No migration, data change or new scope. Keep rer 0.2.262 and migrations 0033 and 0034. The 0.1.20 holds still apply: keep affected approvals, actions and paid reads held, reload every policy editor, never round, convert, reissue or replay, use opaque generation keys, and protect retained D1 results and owner and admin audit access. Isolate reads and writes externally and drain through Stop, undo and return. Keep signed 0.1.22 on the same stores and bindings for undo. It drops a field beside payload silently, cannot send customer mail through these providers and leaves such an attempt uncertain, closes a customer's link at its expiry even after an answer, and keeps stored counts without showing them. While on 0.1.22 hold customer sends and record withdrawals for customers whose link has closed. Returning to 0.1.23 shows the counts and opens the answered links again.

## 0.1.22 — 2026-12-22

An agent can see a version before it publishes it. job.status with a version's jobId and look:true returns the rendered image beside the receipt. Looking creates no link, changes no record and counts no load, and the image is never kept with an approval. It needs the access that already reads the version, and studio:evidence:source when the image comes from a participant's material. A file up to 1 MiB arrives exactly and a larger one as a full-size JPEG copy. A film still over both 1 MiB and 1920x1080 pixels is refused with its size. tools/list now describes the payload fields, limits and allowed values of every Muslin tool.

Read Look at a version in src/studio/agent/README.md. Before placement.publish call job.status with the jobId and look:true, open the image block and publish only versions that pass. look works with jobId alone: with captureId, planId or key it is refused, where 0.1.21 ignored it. Films and contribution pages cannot be looked at. If an image is missing, raise your client's limit on tool replies. The added descriptions refuse nothing that 0.1.21 accepted, and refusal codes are unchanged. tools/list is longer, so an agent with every scope reads about 60 KB more. No migration, data change or new scope. Keep rer 0.2.262 and migrations 0033 and 0034. The 0.1.20 holds still apply: keep affected approvals, actions and paid reads held, reload every policy editor, never round, convert, reissue or replay, use opaque generation keys, and protect retained D1 results and owner and admin audit access. Isolate reads and writes externally and drain through Stop, undo and return. Keep signed 0.1.21 on the same stores and bindings for undo. It ignores look and returns only the receipt.

## 0.1.21 — 2026-12-21

An agent can take one product capture to two live versions and compare how often each was loaded, using only tools/list and the agent guide. The 14 tools on that path now describe their fields, limits and allowed values. rights.check says why a use could not be a managed link before a version is made. placement.find with serves:true returns recorded origin counts for every link it lists, to callers with studio:resource:placement. A headline that does not fit or a crop outside the image is refused with the field to fix instead of an unknown outcome. An agent upload labelled origin product is refused before anything is stored.

Read First creative, start to finish in src/studio/agent/README.md. Agents that uploaded screenshots with origin product must send origin company for the company's own files, or record a verified take with capture.prepare. Bytes stored earlier as unverified stay unverified, so export the capture again. In a described field a value of the wrong JSON type now returns invalid_arguments instead of studio_refused or invalid_input. Null in an optional field still means left out where 0.1.20 accepted it. Counts are loads, not people or clicks. No migration, data change or new scope. Keep rer 0.2.262 and migrations 0033 and 0034. The 0.1.20 holds still apply: keep affected approvals, actions and paid reads held, reload every policy editor, never round, convert, reissue or replay, use opaque generation keys, and protect retained D1 results and owner and admin audit access. Isolate reads and writes externally and drain through Stop, undo and return. Keep signed 0.1.20 on the same stores and bindings for undo. It ignores serves, so agents go back to reading muslin://placement/<id>.

## 0.1.20 — 2026-12-21

The Muslin policy editor now sends the text you entered. Owner saves and signed deliveries reject limits that would round to a different value and reject duplicate JSON names, including escaped spellings. A refusal leaves the previous policy in force. Exact integer limits and existing units are unchanged.

Hold affected approvals, actions and paid reads. Reload every editor. Older clients and signers can lose digits before delivery. Reconcile original documents, units, authority and compact receipts privately. Never round, convert, reissue or replay. Keep signed settings before policy, rer 0.2.262 and migrations 0033 and 0034. No new migration. Isolate affected reads and writes externally, pause and drain through Stop, undo and return. Protect retained D1 results and owner and admin audit access. Use opaque generation keys. Keep signed 0.1.19 offline on the same stores and bindings for undo. Preserve withdrawals, retirements, erasures, histories, queues, usage and ledgers. Recheck controls in isolation before any authorized reopening. See src/studio/agent/README.md.

## 0.1.19 — 2026-12-21

A delegated agent can read studio records while its Business settings and policy match. Muslin checks authority again before returning a read. An approved reread needs both the original and current authority.

Isolate ingress, Pause and drain calls, decisions and runners. Reconcile outstanding work by original keys and receipts. Deliver matching signed settings before policy. Keep rer 0.2.262, migrations 0033 and 0034 and all ledgers. No new migration. Protect D1, backups and audit access even during Stop. Approved results can remain in storage and audit can show generation keys. Use opaque keys. Keep 0.1.18 offline on retained stores and bindings for undo. Preserve withdrawals, erasure fences, retirements, usage, queues and histories. Never replay effects or infer permission from Resume. Verify the pairing and current authority before reopening. See src/studio/agent/README.md.

## 0.1.18 — 2026-12-21

Delegated agents can recover the original approved decision and receipt after a lost reply. Pending and refused calls withhold report values. Stop and retirement close outstanding Business approvals.

Keep the original operation key or read requestState. Check current authority and native evidence before relying on the receipt. Never resubmit to recover a result. Drain all writers and decisions, reconcile outstanding effects, then apply 0033 and 0034 in order. Do not backfill authority or reopen closed holds. For a software return isolate the old door outside the Worker even under Stop. Preserve the upgraded schema, ledgers, evidence, erasure fences, revocations, jobs and placement counts. Correct forward on incompatibility. See src/studio/agent/README.md.

## 0.1.17 — 2026-12-20

An authorized operator can erase a heavily used asset or participant with hundreds of retained events in one native transaction. Managed links stay closed and unrelated evidence stays available.

Use proof.erase with the original assetId or, for participant evidence, the requestId as installation owner. Reconcile outside copies and check pendingRemoval. Keep the original operation key. Large requests can still exceed D1 limits.

No migration. Pause agents, decisions and runners, drain calls and restore 0.1.16 on the same stores and bindings. Hold large erasures until returning to 0.1.17. Preserve keys, migration ledgers, grants, withdrawals, histories, queues and erasure checkpoints. Rolling back cannot undo erasure. Recheck authority, closed links and pending removals before resuming.

## 0.1.16 — 2026-12-20

Managers can use muslin.generation.spend to see their own generation reservations by UTC day, find unresolved submissions and compare estimates with recorded usage costs. Actual charges remain unknown.

With studio:read, supply from inclusive and until exclusive as YYYY-MM-DD. Count totals once across pages. Keep each original key for job.status. Restart stale pages. Provider readback needs separate authority.

No migration. Pause agents, decisions and runners, drain calls and restore 0.1.15 on the same bindings and stores. Suspend generation.spend calls. Preserve migration ledgers, jobs, keys, reservations, queues, grants, withdrawals, histories and media. On return refresh tools/list, verify authority and pending jobs, and restart the period without a cursor. Never resubmit to recover a receipt.

## 0.1.15 — 2026-12-20

Studio managers can add copies="external" to a muslin.placement.find horizon to see their recorded outside uses across assets. The read shows rights deadlines, uncertain handoffs, replacement references and open removals without contacting a controller. A horizon alone still lists managed links.

Use studio:read and the same horizon and copies value on every page. Restart stale pages. Retain the original deliveryId or custodian placement ID for authorized reconciliation. An acknowledgement cannot establish placement. Verify retirement separately. Never repeat a private_receipt write.

No migration. Pause agents, decisions and runners, drain calls and reconcile pending effects before restoring 0.1.14 on the same stores and bindings. Disable external horizon calls on that build. Preserve migration 0032 and its ledger, media, grants, withdrawals, jobs, queues, histories, counts and retirements. On return refresh tools/list and restart the forecast. Recheck authority and closed links before resuming.

## 0.1.14 — 2026-12-20

Studio agents can prepare up to 24 ordered capture steps and edit films with up to 128 source entries across 24 scenes. Verified rendering checks exact originals and permissions for the selected use, including repeated sources. Saving now rejects mismatched digests and timelines over 120 seconds. A stopped or incomplete take cannot claim completion.

Keep the exact timeline, source revisions, digests, restrictions and operation keys. Budget 120 seconds per film, 160 MiB of originals per edit and 24 MiB per verified render. Supplied captures without a trusted observation stay private and unverified. Refresh tools/list after authority changes. There is no subscription. Keep comments and notes in the signed-in studio. Keep evidence scopes explicit. Never repeat a private_receipt write or infer failure from missing events. Reconcile interrupted tours using placement.find with sequenceId and verify every record and authorized URL.

No migration. Pause agents, decisions and runners, drain calls and reconcile pending effects before restoring 0.1.13 on unchanged stores and bindings. Retain migration 0032, media, histories, withdrawals, grants, counters and retirements. Hold projects above 20 revisions or 20 capture steps until re-upgrade. Recheck source digests, current authority, closed links and job state before resuming. For deeper returns follow the 0.1.13 queue and 0.1.12 evidence cautions in CHANGELOG.md.

## 0.1.13 — 2026-12-20

Approval and review queues now page independently in /agents and the person APIs. MCP tools/list reflects current exact grants, sponsor role and Stop. Studio calls from members now report forbidden. Calls, approvals and effects still check native authority.

Refresh stale clients. Follow each same-origin next Link even on empty pages and preserve both dashboard cursors. Refetch tools/list after changes. Muslin has no subscriptions. A missing name may reflect scope, role or policy. Check each record and explicit evidence permission. Never repeat a private_receipt write or retry publication from missing events alone.

No migration. Pause agents and decision submissions, drain in-flight calls and reconcile uncertain effects by original key, decision and ordered placements. Restore 0.1.12 on unchanged stores and bindings with migration 0032 and all histories intact. Keep queue positions for the forward update. Reopen /agents without cursors. Older approvals may be unreachable and discovery may overstate authority. Verify holds, rights and closed links before resuming. Keep agents paused throughout any deeper reversal to 0.1.11.

## 0.1.12 — 2026-12-20

Studio agents now need explicit studio:evidence scopes for participant responses, revisions, permission history, grants and unpublished cuts. Private comments and notes stay in the native studio. Request status returns a summary and attachment and story writes return references. Walkthrough publication returns ordered placement IDs and emits a change per new step. Studio lists, walkthroughs and stories can exceed the previous editor limits.

Preserve existing consent on renewal. Request each needed evidence scope separately. Never repeat a write after private_receipt. For a missing reply, event or output_invalid, use placement.find with sequenceId, match each ordered record and verify all authorized direct and step bytes before considering a retry.

No new migration. Pause agents before restoring v0.1.11 and keep them paused until the protected Worker returns. Keep stores, bindings, grants, media, withdrawals, histories, counters, retirements and migration 0032 with its record. Recheck rights, digests and closed links. Pause oversized edits or prepare separate authorized versions within 60 entries per list, 20 steps, 12 quote ranges, 20 claims, 8 references per claim and 32 per story. Preserve every restriction and citation.

## 0.1.11 — 2026-12-20

Agents with studio:read can pass a UTC horizon to muslin.placement.find to find current managed links across assets. The results put unavailable links first, then rights losses through the horizon, then unknown ends. Retired links stay closed. Use the current revision to refresh one link and recheck its coverage. Each page evaluates the whole studio. The limit bounds only the returned rows.

No new migration. Before returning to v0.1.10, disable horizon queries. The older Worker ignores horizon, limit and cursor and can return unfiltered history. Keep the same stores, bindings, media, history, grants, withdrawals, retirements, GET counts, migration 0032 and its ledger entry. Verify the selected revisions and confirm closed links still return 410.

## 0.1.10 — 2026-12-20

Agents with studio:resource:placement can read recorded GET responses for a managed link by creative revision and UTC day. The placement resource separates 200 responses from 304 cache validations. Refresh and undo each start a new revision. Counts cannot establish impressions or unique viewers. Earlier coverage can be unknown, and older Workers or failed counter writes can leave gaps.

Apply 0032_managed_origin.sql before switching Workers. To return to v0.1.9, leave 0032 and its ledger entry in place. Keep the same stores, media, placement history, grants, withdrawals and retirements. Check the current cut and confirm retired and withdrawn links remain closed. The older Worker serves without recording counts.

<!-- hosted-d1-upgrade -->

## 0.1.9 — 2026-12-20

Use muslin.placement.find to identify the cut selected at a campaign time by size, authorization interval and current rights. Reopen your authorized cut with muslin.job.status and use muslin.placement.publish with the latest expectedRevision to restore it as a new revision. Selection history cannot establish views. Retired links stay closed.

No migrations. To return to v0.1.8, retain the same storage, migration ledger, media, revision history, grants, withdrawals and retirement records. Check the current cut and verify retired links still return 410. The older Worker omits the expanded history fields.

## 0.1.8 — 2026-12-20

Agents can refresh a managed URL with a compatible cut and undo the change using a previous cut and the latest revision. Both cuts need current rights. Removed links stay closed. External controller deliveries and walkthroughs use their existing workflows.

No new migration is required. Before returning to v0.1.7, check every revised link. That version serves the original cut. Restore it only where authorized and intended. Retire any other affected links first and verify closure. Retain media, revision history, grants, withdrawals and removals. Keep the same stores, migrations and migration ledger.

## 0.1.7 — 2026-12-20

Agents can link a new delivery to one controller placement and check its current rights and placement receipt before explicitly retiring the old copy. The placement history shows both deliveries and preserves the original receipt.

No new migration is required. Use a controller that can serve both copies independently and confirm placement and removal. Reconcile pending replacements and removals before returning to v0.1.6. Keep the ledger, media and grants. To restore retired creative, verify rights and deliver the original cut under a fresh delivery ID.

## 0.1.6 — 2026-12-20

Agents can reopen a placement with its campaign ID, UTM tags, confirmed URL and separate call-to-action link, then trace a paid withdrawal without disturbing the website copy.

## 0.1.5 — 2026-12-19

An agent can withdraw paid use in one call: queued paid copies close before they leave, sent ones await controller readback, custodian copies record a removal request without claiming removal, the website copy keeps serving, and refusals carry the studio's reason.

## 0.1.4 — 2026-12-15

Preview a take, compare cuts and check each placement against recorded terms in the new studio. The Muslin guides explain how to trace a copy and identify its custodian.

## 0.1.3 — 2026-12-14

Before restricting use, match the evidence reference and grant ID beside the button with the ones in the dialog. This lets you distinguish permissions from the same holder for the same artwork.

The public homepage pairs a website landscape with its recorded destination and custodian. It explains how to distinguish versions with the same title and follow up on a copy. Run Muslin opens the existing chooser.

## 0.1.2 — 2026-12-14

Select a version in Studio to see its placements, or choose the original to see them all. Share, download and copy dialogs identify the selected version. Review drafts one step at a time, jump to the first field that needs attention and reopen recorded terms to check each grant’s destinations and time limits.

## 0.1.1

Muslin now identifies the two scopes that can bring in history. Batch imports use `studio:transfer`. Archive restore shares `studio:archive` with export and search. The [agent instructions](AGENTS.md#save-a-first-private-creative-brief) explain how to save a private brief before any footage is available. Saving and reading it back require neither import scope.

Owners and administrators can inspect saved briefs in the studio before adding a source. Match the brief ID to the agent’s receipt and expand the brief to see its message, destination and supporting evidence.

Update the existing installation. No new migrations or changes to stored data, permissions or publishing.

## 0.1.0

The first studio release adds a private media library, versioned briefs, image rendering, guided walkthroughs and traceable placements. Editors can limit a use and check which managed links stopped serving. Capture and timeline tools run alongside the Worker. Provider integrations require an eligible existing configuration.

This is an initial installation. Apply the listed migrations in order. Retain a private copy of any source material before importing it. Restored history grants no distribution authority.
