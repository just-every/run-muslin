import type { JsonSchema } from '../../modules/agent-door/index.ts'

type Fields = Record<string, JsonSchema>

// These schemas only annotate: description, examples, properties and items. An
// assertion such as type would turn the studio's own refusal, which names the
// allowed values, into the door's invalid_arguments, or refuse a call that works today.
const about = (description: string, ...examples: unknown[]): JsonSchema =>
  ({ description, ...(examples.length && { examples }) })
const group = (description: string, properties: Fields): JsonSchema => ({ description, properties })
const each = (description: string, items: JsonSchema): JsonSchema => ({ description, items })

const id = 'letters, digits, _ and -, up to 100 characters'
const zoned = 'UTC with milliseconds, such as 2026-12-01T09:00:00.000Z'
const requestId = about('Text. The participant request, from proof.request.prepare.')
const captureId = about('Text. id returned by capture.prepare.')
const startId = about('Text. startId returned by capture.start.')
/** What one call can carry, measured against the Worker's memory and the door's own limits. */
export const callHolds = 'One call holds about 6 MB of files in all, or about 1.3 MB if a person has to approve it.'
/** A larger original comes in parts. asset.ingest and the imports take them. */
export const partFields: Fields = {
  bytes: about('Whole number, with part and parts. The size of the whole file. An original can hold at most 8388608 bytes, and text or captions 1048576.'),
  part: about('Whole number from 1. Which part this is.', 1), parts: about('Whole number up to 100. How many parts the file has. Keep the same cut when you send one again.', 3),
}
export const partRule = 'Send a larger file in parts, one per call, each with its own idempotency_key and the same sha256, bytes and parts. Cut it every 3000000 bytes, or every 1200000 if a person approves each call. waiting names the parts still missing. The last part to arrive stores the file. After a lost answer send that part again. Parts nobody finishes are dropped after a day.'
const bytes = about(`Text. Standard base64 of the file. ${callHolds}`)
const operationKey = (what: string) => about(`Text. Your own stable key for ${what}: ${id}. The same key with the same content returns the first record. This is separate from idempotency_key.`)

const participantScope = group('The use in full. Every field is required unless marked optional.', {
  publisher: about('Text up to 200 characters. A managed link needs the https origin of this Muslin here, not the company\'s name. The customer reads it, so say in your own words what that address is, and that a quote is shown as a picture made of their words. Customers who sent only words ask which picture is meant.'), purpose: about('Text up to 200 characters.'),
  channel: about(`Text. A key: ${id}.`, 'website'), territory: about('Text up to 200 characters. A managed link needs Worldwide or a two-letter country code.', 'Worldwide'),
  audience: about('Text up to 200 characters. A managed link needs Public or Studio editors.', 'Public'),
  edits: about('List of 1 to 4 of verbatim, excerpt, technical, exact_confirmation. A quote card needs technical. exact_confirmation means the exact revision must be confirmed.', ['verbatim', 'technical']),
  attribution: about('Text up to 500 characters. The credit to show. A yes to a name covers no job, company or town.'),
  disclosure: about('Optional text up to 750 characters. Must equal the request\'s disclosure.wording when it has one.'),
  handoffs: about('Optional list of 1 to 20 texts, each destination/recipient, up to 300 characters. Only for files sent with delivery.prepare or downloaded in the studio. A picture on a website or in a post does not need it.', ['press-desk/editor']),
  startsAt: about(`Optional, or null. ${zoned}.`), endsAt: about(`Optional, or null. ${zoned}. After startsAt. The use stops at this moment: the end of March is 2027-04-01T00:00:00.000Z.`),
})
const choices = (required: string) => each(`${required} List of 0 to 8 optional uses the participant can accept or decline one by one. Taking one back also ends every other use with the same publisher, channel, purpose, audience and territory. Give words and a film a purpose each if one should outlive the other.`, group('One use.', {
  id: about(`Text: ${id}. Different for each use and not private_intake.`), language: about('Text up to 3000 characters. The exact terms they will read. Leave their name out: the customer can ask for another one on the page, and scope.attribution, which follows it, says the name.'), scope: participantScope,
}))
const ttlSeconds = about('Optional whole number of seconds the private link takes an answer, from 60 to 2592000 (30 days). Defaults to 604800 (7 days). After an answer it stays open for as long as the participant can withdraw.')
const revision = (description: string) => group(description, {
  id: about('Text. id from proof.story.edit.'), version: about('Whole number from 1.'),
})
const subject = group('What the permission covers.', {
  kind: about('source, logo or supporting.'), id: about(`Text. The sourceId for a source. For a logo or supporting item, your own key: ${id}.`),
})
const measurement = group('Optional. The measured figure behind the claim. Every field is required when present.', {
  value: about('Number.'), unit: about('Text up to 100 characters.'), measuredFrom: about(`${zoned}.`), measuredThrough: about(`${zoned}. Not before measuredFrom.`),
  population: about('Text up to 500 characters. Who or what was measured.'), definition: about('Text up to 500 characters. How it was measured.'),
})

const campaign: Fields = {
  campaignId: about('Optional public campaign reference: a letter or digit, then letters, digits, _ and -, up to 128 characters.'),
  utm: about('Optional public tags. Keys are utm_id, utm_source, utm_medium, utm_campaign, utm_content and utm_term. Values are up to 128 letters, digits, _, . and -.', { utm_source: 'newsletter' }),
}
const publicUrl = 'Public HTTPS address up to 2048 characters. The only query allowed is utm_ tags. No fragment, port, sign-in or private link, and no reserved name such as .example or .test.'

const importRef = 'Text up to 512 characters with no spaces at the ends'
const instant = 'UTC time such as 2026-12-01T09:00:00Z'
const importContent: Fields = {
  title: about('Optional text up to 4096 characters. For a picture with a name like IMG_4131, say what it shows: asset.search finds it by these words.'), text: about('Optional text up to 128000 characters. The words themselves.'),
  legacyUrl: about('Optional http or https address where it lives now, up to 4096 characters.'),
  media: group('Optional. Declares that an original file is expected.', {
    path: about('Optional path that matches one of files.'), url: about('Optional address up to 4096 characters. Never fetched.'),
    expiresAt: about(`Optional ${instant}.`), sha256: about('Optional 64 lowercase hex characters.'),
  }),
  attachments: about('Optional list of up to 100 paths that match files.'),
  permissions: each('Optional list of up to 100 supplied permissions. They are kept as evidence and never authorize a use here.', group('One permission.', {
    sourceId: about('Text. Its stable ID in the old system.'), version: about('Whole number from 1.'), action: about('recording or publication.'),
    decision: about('allowed, declined, withdrawn or unknown.'), authority: about('Optional text up to 512 characters.'),
    terms: about('Optional exact terms up to 128000 characters.'), recordedAt: about(`Optional ${instant}.`),
    reference: about('Optional text up to 4096 characters.'), evidencePath: about('Optional path that matches one of files.'),
    subject: about('Optional. text or original.'), sourceSha256: about('Optional. SHA-256 of the original it covers.'),
    scope: about('Optional object with any of publisher, channel, purpose, audience, territory, edits (list), attribution, disclosure, startsAt and endsAt. The dates may be null.'),
  })),
  uses: each('Optional list of up to 100 known placements.', group('One placement.', {
    id: about(`${importRef}.`), destination: about('Text up to 4096 characters.'), observedState: about('live, removed, expired, delivered or unknown.'),
    observedAt: about(`Optional ${instant}. When someone last looked. Send the use again with a later time to correct its state.`), externalVersion: about('Optional text up to 512 characters.'),
  })),
}
const importFields: Fields = {
  product: about('Where it comes from: screen-studio, canva, arcade, supademo, media-library, senja, testimonial.to, vocal-video or company.'),
  sourceSet: about(`${importRef}. A stable name for that workspace or library. Keep it on later imports.`, 'canva-marketing'),
  asOf: about(`${instant}. The moment used to judge expiry. Send the same value to preview, apply and reconcile.`),
  csv: about('Optional CSV text up to 2000000 characters, as the product exported it. Only for senja, testimonial.to, vocal-video and company. A file with no ID column works: each row is named by who gave it, when and what it says, so a later export meets the same records.'),
  columns: about('Optional, with csv. Maps a field to the exact header in this file. Fields: sourceId, title, text, name, email, company, role, sourceDate, type, mediaPath, mediaUrl, mediaExpiresAt, mediaSha256, legacyUrl, consentChoice, consentTerms, consentDate, consentEvidence.', { text: 'Quote' }),
  items: each('List of up to 1000 sources. Needed without csv for senja, testimonial.to, vocal-video, company, arcade and supademo. The others can send files alone.', group('One source. No other fields are accepted.', {
    sourceId: about(`${importRef}. Its stable ID in the old system, such as its path in a shared folder. Leave it out when csvRow names the row.`), ...importContent,
    csvRow: about('Optional whole number from 1. With csv only: the data row this entry adds to when the file has no ID column.'),
    contributor: about('Optional object with any of name, email (up to 320 characters), company and role.'), sourceDate: about('Optional text up to 256 characters.'),
    legacyConsent: about('Optional object with any of choice, terms, date and evidence, as the old system recorded them.'),
    steps: each('Optional list of up to 100 ordered steps. Only for arcade and supademo.', group('One step.', {
      sourceId: about(`${importRef}.`), position: about('Optional whole number from 1. Defaults to its place in the list.'), ...importContent,
    })),
  })),
  files: each(`Optional list of files. ${callHolds} ${partRule} Whole files can come along with a part. Send the item that names the path with the last part.`, group('One file.', {
    path: about('Relative name with / between folders. No \\ : % ? # or .. parts.', 'exports/hero.png'),
    mimeType: about('video/mp4, video/quicktime, video/webm, image/png, image/jpeg, image/webp, image/gif, audio/mpeg, audio/mp4, audio/wav, audio/webm, text/vtt, application/x-subrip, application/pdf or text/plain. screen-studio takes video/mp4. canva, arcade and supademo take images and video.'),
    base64: about('Text. Standard base64 of the file, or of this part of it.'), sha256: about('64 lowercase hex characters of the whole file. Optional for a file sent whole.'), ...partFields,
  })),
}
// A person can add a batch in the studio and vouch for it there. An agent can only check that batch first.
const vouched: Fields = {
  origin: about('Optional. company, to check a batch that a person will add under Import sources as files the company made. import.apply does not take it from an agent.'),
  rightsRef: about('Text up to 2048 characters. With origin company: the document or statement that says the files are the company\'s own.'),
}
const importRequired = 'Required: product, sourceSet, asOf, and items, files or csv as the product allows. No other fields are accepted.'
const same = 'sameAnswer groups records of one person and one moment: the words were edited in the old product, or typed twice. Nothing is merged. To keep one, give it the permissions and uses of the other, then take the other back with import.undo and its sourceId. With csv, absent lists records that are here and in no row of this file: deleted in the old product, or sent in another batch. Nothing is removed. Ask the owner whether that person wants to be erased. A later asOf corrects a title, company, role, use and otherColumns. A consent that was yes and is no now is taken over, never the other way. Words, name, address, date and original never change: that is a conflict, which names its field and leaves the record as it is.'
const vouching ='Files stay unverified and cannot carry a permission until a person says the company made them. For that, write a .json file with product, sourceSet, rightsRef (the statement that says so) and sourceIds (up to 1000), and ask them to add it under Import sources in the studio. Leave out what customers or hired photographers made.'

const revisionRef = (description: string) => group(description, {
  id: about('Text. The asset ID.'), revision: about('Text. That asset\'s digest from asset.search.'),
})
const generationFields: Fields = {
  key: about('Text. Your own key for this job: a letter or digit, then letters, digits and _ . : @ / -, up to 160 characters. Read the job back with it. Keep it free of names and secrets.', 'spring-background-1'),
  use: about('Text in the same form as key. Must equal a purpose in the prompt\'s permission.', 'decoration'),
  prompt: revisionRef('The prompt, saved first with asset.ingest as a company text/vtt file. Its permission needs publishers ["google-gemini"] alone, channel generation, audience processor, territory global and edit stored-processing. Exactly these two fields.'),
  context: each('Optional list of up to 3 more texts in the same form and with the same permission. All text together is limited to 4096 bytes.', revisionRef('One text.')),
  kind: about('image or video.'), purpose: about('background or concept for an image. b-roll for a video.'),
  seconds: about('Whole number from 3 to 8. Required for a video and refused for an image.'),
}
const generationRequired = 'Required: key, use, prompt, kind, purpose, and seconds for a video. No other fields are accepted.'

const rect = 'x and y from 0 to 8191, width and height from 1 to 8192, all whole source pixels'
const planFields: Fields = {
  workspaceId: about('Text: a letter or digit, then letters, digits and . _ : -, up to 128 characters. The recorded app\'s session check must report the same value.'),
  projectId: about('Text in the same form as workspaceId.'),
  sessionId: about('Text in the same form as workspaceId. The session the app\'s session check must report.'),
  rightsRef: about('Text in the same form as workspaceId. The permission to record this product.'),
  previousTakeId: about('Optional. takeId of the take this one replaces, a lowercase UUID.'),
  environment: group('The product environment.', {
    name: about('Text up to 120 characters.'), demo: about('true or false. Whether it holds example data.'),
    build: about('Optional text up to 200 characters.'), ref: about('Optional text up to 200 characters.'),
  }),
  target: group('For browser: origin, url, sessionCheckURL, viewport. For macos: bundleId, processId, windowId. Send only the fields for your runner.', {
    origin: about('browser. https, or http on localhost, 127.0.0.1 or [::1]. No path.', 'http://127.0.0.1:4100'),
    url: about('browser. Page to open, on the same origin.'), sessionCheckURL: about('browser. Address on the same origin that reports the current workspaceId and sessionId as JSON.'),
    viewport: group('browser. Whole pixels.', { width: about('240 to 1920.'), height: about('240 to 1080.') }),
    storageState: about('browser. Optional path, on the runner\'s own machine, to a saved session. Never stored here.'),
    bundleId: about('macos. The app\'s bundle ID.'), processId: about('macos. Whole number.'), windowId: about('macos. Whole number.'),
  }),
  steps: each('Ordered list of 1 to 24 steps. The whole take is limited to 900 seconds.', group('One step.', {
    id: about('Text in the same form as workspaceId. Different for each step.'),
    action: group('browser, required.', {
      type: about('observe, click, clickAt, fill or press.'), selector: about('For click, fill and press. Up to 500 characters.'),
      value: about('For fill and press. Up to 2000 characters.'), x: about('For clickAt. Whole pixel inside the viewport.'), y: about('For clickAt. Whole pixel inside the viewport.'),
    }),
    expect: about('browser, required. Selector up to 500 characters that must be visible after the action.'),
    settleMs: about('browser. Optional whole number from 200 to 5000.'), durationMs: about('macos, required. Whole number from 500 to 20000.'),
    caption: about('Optional text up to 500 characters.'), crop: about(`Optional object: ${rect}.`),
    trim: about('Optional object with startMs, endMs or both, from 0 to 60000 and at least 200 apart.'),
    redact: group('Optional. What to cover before any file is made. Needs a region or a term.', {
      regions: about(`Up to 16 objects: ${rect}.`), captionTerms: about('Up to 16 texts of up to 120 characters, each present in the caption.'),
    }),
  })),
}

/** What the participant, import, generation, archive, capture and controller tools take. */
export const productionFields: Record<string, { description: string; fields: Fields }> = {
  'archive.export': {
    description: 'Send {} to export your sponsor\'s current studio. In an otherwise empty studio this can return the sole restored history with its original labels. The reply holds archiveId, sha256 and the size. Send {"stops":true} alone for the stop list to keep beside every installation backup.',
    fields: { historyId: about('Optional text from archive.search or archive.restore. Exports that restored archive instead.'),
      stops: about('true, alone. Returns erasures, withdrawals, removal requests and confirmations, refusals and sent mail as IDs and one-way marks without names, addresses or words. Save the whole list privately for archive.restore after an older backup. Owner\'s agent only.', true) },
  },
  'archive.restore': {
    description: 'Required: sha256, with archiveId or archive. Restores a private history. No link or permission becomes active. After an older installation backup was put back, send stops alone instead, before anything else runs.',
    fields: {
      stops: about('Object, alone. The newest list from archive.export with stops:true. Reapplies erasures and stops and records sent mail to prevent repeats. A removal request still needs confirmation. Older lists without removalRequests cannot recover requests. Repeat the same list until inForce is true. Owner\'s agent only.'),
      sha256: about('Text. The sha256 that came with the archive.'), archiveId: about('Text from archive.export in this studio.'),
      archive: about('Object. A whole muslin-move/v1 archive, when you hold one that fits in one call: about 8 MB of JSON, or 1.8 MB if a person has to approve it. Not needed with archiveId.'),
    },
  },
  'archive.search': {
    description: 'Send {} to list restored histories. Then send historyId to search one, 20 results at a time. Older archives can label a download or logged address live. Check the placement ID and publication receipt separately.',
    fields: {
      historyId: about('Text from the list or from archive.restore.'), query: about('Optional text up to 180 characters, matched against the kind, reference and summary shown in results.'),
      offset: about('Optional whole number from 0. Results to skip.'),
    },
  },
  'capture.prepare': {
    description: 'Required: runner and plan. The plan needs workspaceId, projectId, sessionId, rightsRef, environment, target and steps. This saves a plan. It records nothing.',
    fields: { runner: about('browser or macos.'), plan: group('The take. Without plan, the same fields are read from payload itself. No other fields are accepted inside plan.', planFields) },
  },
  'capture.start': {
    description: 'Required: captureId. Returns startId, planSha256 and the plan for your authorized runner, which then has 900 seconds. The studio does not record by itself.',
    fields: { captureId },
  },
  'capture.attach': {
    description: 'Required: captureId, startId, stepId, file, manifest, bytesBase64. One file of one completed step per call.',
    fields: {
      captureId, startId, stepId: about('Text. The step\'s id in the plan.'), file: about('video.mp4, still.png, thumb.png or captions.vtt.'),
      manifest: about('Object. The runner\'s own schemaVersion 2 receipt for the take, unchanged. It must match the plan and list this file\'s digest and size.'),
      bytesBase64: bytes,
      observation: about('Optional. 64 lowercase hex characters from the trusted supervisor. Without it the file stays private and unverified and cannot carry a permission.'),
    },
  },
  'delivery.prepare': {
    description: 'Required: cutId, destination, recipientId, ctaUrl. Still images only. This sends nothing. The studio itself needs a public HTTPS address, so a local one returns delivery_invalid_packet.',
    fields: {
      cutId: about('Text. The version to deliver.'),
      destination: about('Text: a letter or digit, then letters, digits, _ and -, up to 128 characters. With provider:true, a controller configured in this studio. The version\'s permission must list destination/recipientId in handoffs.'),
      recipientId: about('Text in the same form as destination. A private reference, not a name or address.'),
      ctaUrl: about(`${publicUrl} Carried over when predecessorDeliveryId is set.`),
      deliveryId: about('Optional text in the same form as destination. Defaults to a new ID.'),
      provider: about('true for a connected controller. Leave out to prepare files a person downloads.'), ...campaign,
      predecessorDeliveryId: about('Optional. The placed delivery this one replaces. Needs provider:true, a different cutId of the same size and use, and the same destination and recipient.'),
    },
  },
  'delivery.send': { description: 'Required: deliveryId. For a delivery prepared with provider:true.', fields: { deliveryId: about('Text from delivery.prepare.') } },
  'generation.estimate': { description: `${generationRequired} Spends nothing.`, fields: generationFields },
  'generation.start': { description: `${generationRequired} Send exactly what you estimated. This spends money.`, fields: generationFields },
  'generation.reconcile': {
    description: 'Required: key. Reads the provider\'s receipt. It never submits again.',
    fields: {
      key: about('Text. The key from generation.start.'),
      reference: about('Optional. The provider\'s own job reference, starting v1_, when the studio has none. Never guess one.'),
    },
  },
  'generation.spend': {
    description: 'Required: from, until. No other fields than these four are accepted.',
    fields: {
      from: about('First UTC day, YYYY-MM-DD.', '2026-12-01'), until: about('Day after the last one, YYYY-MM-DD. Later than from.', '2027-01-01'),
      limit: about('Optional whole number from 1 to 50. Defaults to 20.'), cursor: about('Optional. nextCursor from the last page.'),
    },
  },
  'import.preview': { description: `${importRequired} Saves nothing, and still needs an idempotency_key like the import itself. Read rejected entries: each names the field to fix. unreadColumns lists CSV columns this studio has no field for, such as a rating or tags. Their values are kept with each record as otherColumns, where asset.search finds and returns them. Map one with columns if it has a field here. consentWords lists every answer in the consent column, how many records hold it, and whether it countsAsNo here. Read them all: a refusal in other words counts only once you add it to that record as a permission with decision declined. alreadyHere says what an apply would do to records the studio has: how many stay unchanged, and which are changed or conflicts. ${same} A mistake in the batch as a whole is refused and names the field. Correct it and send it again with a new idempotency_key.`, fields: { ...importFields, ...vouched } },
  'import.apply': { description: `${importRequired} Send a batch that previewed without error. Everything stays private. Sending it again changes nothing. attached names each library original, or why a file is not one. ${same} waiting names a file whose parts are not all here. Read the records back with asset.search. ${vouching}`, fields: importFields },
  'import.reconcile': { description: `${importRequired} Send the same batch again after a lost or uncertain apply.`, fields: importFields },
  'import.undo': {
    description: 'Required: product, sourceSet. Takes an import back, so the same files can be imported again. A record that a permission or version here already uses, or in which somebody ever said no or stop, stays and is listed under kept. This is not an erasure: use proof.erase when a person asks for their data to go.',
    fields: {
      product: importFields.product, sourceSet: about('Text. The sourceSet it was imported with.'),
      sourceIds: about('Optional list of up to 1000 sourceId texts. Left out, the whole sourceSet.'),
    },
  },
  'job.cancel': { description: 'Required: captureId. Only a capture can be cancelled. A render is already complete.', fields: { captureId } },
  'job.status': {
    description: 'One of: jobId for a version, captureId for a take, planId for a film render, or key for a generation. Add look:true to jobId to see the image.',
    fields: {
      jobId: about('Text. A version\'s id from variant.make, project.edit or cut.find.'),
      look: about('true with jobId returns the rendered image itself, as an image beside the text. Nothing becomes public and no load is counted. result.look says whether it is the exact file or, above 1 MiB, a full-size JPEG copy. Still images only, and above 1 MiB only up to 1920×1080 pixels. A version made from customer material also needs studio:evidence:source.', true),
      captureId, startId: about('Optional, with captureId. Defaults to the latest start.'),
      planId: about('Text from render.start.'), key: about('Text. The key from generation.start.'),
    },
  },
  'placement.reconcile': {
    description: 'Either deliveryId to read back a connected controller, or placementId with custodianReceipt for a copy someone else removed.',
    fields: {
      deliveryId: about('Text from delivery.prepare.'), placementId: about('Text from placement.record or placement.find. Not a managed link.'),
      custodianReceipt: about('Text up to 2000 characters. What the custodian confirmed, and when.'),
    },
  },
  'placement.record': {
    description: 'For a new record: cutId, destination, controller. For a copy already recorded: placementId with url, result or both. Sends nothing. The answer has the copy\'s status and reasons. A logged address can read delivered without proof of publication.',
    fields: {
      cutId: about('Text. The version on the outside copy. A copy found after permission ended is still recorded, with status removal required.'), destination: about('Text up to 512 characters. Where it is, in words the customer understands: their own page shows it to them.'),
      controller: about('Text up to 512 characters. Who can take it down.'), url: about(`Optional recorded address. Omit if unknown. Add it once with placementId. Changing or omitting an existing url with cutId can create a separate record and cannot correct the first. ${publicUrl}`), ...campaign,
      href: about(`Optional, for a new record. Where people should land. The answer then has visitUrl: put this studio's address in front and use it as the link in the post. It counts each visit and sends the visitor on to href. ${publicUrl}`),
      placementId: about('Text. An outside copy from placement.record or placement.find, instead of cutId, destination and controller.'),
      repostOf: about('Optional text. If the same cut appeared again after confirmed removal, give the removed placement ID and repeat cutId, url, destination, controller, campaignId and utm as recorded. No placementId, delivery or counted link. Use a fresh idempotency_key for a new occurrence. Keep both IDs unchanged on retries. Omit repostOf to recover the original copy.'),
      result: group('Optional. How the copy did, as the tool that runs it reported. Each reading is kept with its date. Sending the same reading again changes nothing.', {
        source: about('Text up to 512 characters. Who counted, and what. Say so when the count covers a whole post with several pieces.', 'Bluesky public counts, whole post'),
        observedAt: about('When it was read. ISO date with time zone, not later than now.', '2026-12-01T09:00:00Z'),
        counts: about('1 to 20 names, each with the number reported. Use null for one the tool does not know. Never 0 for unknown.', { likes: 7, reposts: 1, clicks: null }),
      }),
    },
  },
  'proof.erase': {
    description: 'Exactly one of assetId, recordId, requestId or email. Permanent. Take down and reconcile outside copies first. Backups made before still hold the person: save a new list from archive.export with stops:true right after.',
    fields: { assetId: about('Text. A company original and everything made from it, with its imported record.'),
      recordId: about('Text. An imported record from asset.search, for a quote that has no file. Importing the same export again does not bring it back.'), email: about('Text. The address of a person who asks for everything to go. Alone it erases nothing and lists every imported record of that address under records, others that may be the same person under possible, and requests to erase by requestId.'),
      recordIds: about('List of text, with email. Up to 25. Every recordId from records, and from possible only those you know are the same person. Erases them all together or none. Later imports of that address are then refused, and no agent can ask that person again.'), requestId: about('Text. A participant\'s whole record. Only the installation owner\'s agent can do this.') },
  },
  'proof.request.prepare': {
    description: 'Required: key, participant, prompts, recordingTerms, choices. Saves a private packet and link. Sends nothing. letter is the mail as the customer will read it, without the private link: read it before you send. managedIssues lists each choice a managed link could not carry and why. Settle those before sending, because agreed terms cannot be edited. Refused for an address that said no in an imported record. possibleNo names records in which somebody of the same name said no: check before you send. earlierRequests lists what this address was already asked here. On a cancelled one, mail or opened says that the person knows of it. If one is declined, or declinedHere is there, do not send this one unless the owner decides to ask again. A yes covers what comes back with the answer, so ask for a film again if you want to use it here.',
    fields: {
      key: operationKey('this request'),
      participant: group('The real person you were asked to invite.', { name: about('Text up to 200 characters.'), contact: about('Text up to 320 characters on one line. Usually an email address.') }),
      prompts: about('List of 1 to 12 open questions, each up to 500 characters.', ['What changed for your team?']),
      recordingTerms: about('Text up to 4000 characters. What they agree to by returning a private recording or text.'),
      choices: choices('Required, and may be empty for a private contribution.'),
      filmingNotes: about('Optional text up to 2000 characters. Defaults to simple filming advice. Send an empty text when you ask for words only.'),
      disclosure: group('Optional. A payment, gift or other connection to disclose.', {
        condition: about('unconditional. The connection cannot depend on a positive answer.'), connection: about('Text up to 1000 characters.'),
        evidence: about('Text up to 2000 characters.'), wording: about('Text up to 750 characters. Every choice\'s scope.disclosure must equal it.'),
      }),
      ttlSeconds,
    },
  },
  'proof.request.send': {
    description: 'Required: requestId, linkId, key, intent. Contacts the participant. Needs a configured mail sender. While it waits for the owner, they read the whole mail on the approval page. Refused when a no from the same address was imported since.',
    fields: {
      requestId, linkId: about('Text. linkId from proof.request.prepare or rights.request.'), key: operationKey('this attempt'),
      intent: about('initial, or follow_up once an earlier send of the same link is recorded as sent.'),
    },
  },
  'proof.request.reconcile': {
    description: 'Required: requestId, attemptId. Add observation, key, reference and evidence only when you have seen the outcome of an attempt that reads uncertain, or pending for over 10 minutes.',
    fields: {
      requestId, attemptId: about('Text from proof.request.send.'), observation: about('Optional. sent, not_sent or uncertain. Ignored unless the attempt is uncertain or has been pending for over 10 minutes.'),
      key: operationKey('this observation'), reference: about('Text up to 500 characters. The sender\'s own message reference.'),
      evidence: about('Text up to 2000 characters. What you saw.'), actualSender: about('Text up to 200 characters. Required for sent.'),
    },
  },
  'proof.request.cancel': { description: 'Required: requestId. Calls a request off for good while its customer has not answered, whether or not its mail left. Its links take no answer any more and nothing more is sent, no reminder either. outcome is cancelled, already_cancelled, or already_answered when the customer was first: then nothing changed and their answer stands. Refused while a yes by mail or in a call is on record, and a cancelled request takes no such yes. For a request in leftOpen, whose maker has gone, outcome is ends_soon with until when its customer had opened the page: they can still finish. mail says whether a mail left (sent, unknown or not_sent), and means what the customer now finds behind the link. To ask after all, prepare a new request with a fresh key.', fields: { requestId } },
  'proof.request.status': { description: 'Required: requestId. state is prepared, refused (the owner said no to sending it; refused holds when and why), cancelled (cancellation holds when, whether a mail had left and what that means), sent, opened, returned or declined. writtenAnswer says that an answer by mail or in a call is recorded, which state does not show: waits (a person still has to confirm the yes), confirmed, ended or no. Send no reminder then. sends lists each attempt to contact the participant and its state, which is separate from the request\'s state. latestAnswers names the ten newest answers to any of your requests, so one call a day finds a new one, and ownerMail in each says whether the person who asked was mailed about it.', fields: { requestId } },
  'proof.response.read': {
    description: 'Required: requestId. Reads the contribution, or a review with reviewId.',
    fields: { requestId, reviewId: about('Optional. reviewId from rights.request.'), receiptId: about('Optional. Checks that this is the answer you expect.') },
  },
  'proof.revision.read': {
    description: 'Required: requestId, id, version.',
    fields: { requestId, id: about('Text. id from proof.story.edit.'), version: about('Whole number from 1.') },
  },
  'proof.rights.inspect': {
    description: 'Required: requestId, subject. Newest first, 50 at a time.',
    fields: { requestId, subject, beforeVersion: about('Optional whole number from 1. beforeVersion from the last page. Leave out for the newest.') },
  },
  'proof.source.attach': {
    description: 'Required: requestId, key, with either receiptId alone for the participant\'s own answer, or kind and the evidence you hold with text or sourceRef.',
    fields: {
      requestId, key: operationKey('this source'), receiptId: about('Text. The participant\'s answer, from proof.response.read or proof.request.status. Do not add kind or text.'),
      kind: about('company_recording, third_party, unverified or business_evidence.'), text: about('Text up to 36000 characters. The original words, unedited.'),
      speaker: about('Optional text up to 200 characters. Who actually spoke.'), sourceRef: about('Text up to 2000 characters. Where the original is kept.'),
      custodian: about('Optional text up to 500 characters.'), capturedAt: about(`Optional, or null. ${zoned}.`),
      identityEvidence: about('Optional text up to 3000 characters. How you know who spoke.'), recordingPermission: about('Optional text up to 4000 characters. The permission to hold it.'),
      cameraOperator: about('Optional text up to 200 characters.'),
    },
  },
  'proof.source.describe': { description: 'Required: requestId, sourceId.', fields: { requestId, sourceId: about('Text from proof.source.attach.') } },
  'proof.story.edit': {
    description: 'Required: requestId, then by kind. quote: sourceId, ranges. clip: sourceId, startMs, endMs. A story has no kind: title, customer, claims. To revise add id and expectedVersion.',
    fields: {
      requestId, kind: about('quote or clip. Leave out for a story.'), sourceId: about('Text from proof.source.attach. For a quote or clip.'),
      ranges: each('For a quote. Ordered, separated character ranges of the original text, counted in UTF-16 units. Whole characters only.', group('One range.', {
        start: about('Whole number from 0.'), end: about('Whole number after start.'),
      })),
      transcriptVersion: about('Optional whole number from 1, for a quote. Counts ranges in that transcript instead of the original text.'),
      startMs: about('Whole number from 0. For a clip of a recording with a known duration.'), endMs: about('Whole number after startMs, within the recording.'),
      title: about('Text up to 300 characters. For a story. Any figure in it needs a supported claim.'), customer: about('Text up to 300 characters. For a story.'),
      claims: each('List of 1 or more claims. For a story.', group('One claim. A claim without supporting evidence is saved with its issues and left out of the finished story.', {
        section: about('problem, use or outcome.'), statement: about('Text up to 2000 characters.'), measurement,
        evidence: each('Optional list of saved quotes or clips.', group('One excerpt.', {
          id: about('Text. id of a quote or clip from proof.story.edit.'), version: about('Whole number from 1.'), stance: about('supports or contradicts.'), measurement,
        })),
      })),
      id: about('Text. id of the revision to change.'), expectedVersion: about('Whole number from 1. Its current version. Required with id.'),
    },
  },
  'render.start': {
    description: 'For a film: editId, variant, file, publisher, territory, purpose, and alt if the variant has none. That returns planId. Then the same editId and file with planId, manifest, bytesBase64 and observation. For a still: the variant.make fields.',
    fields: {
      editId: about('Text. id from project.edit with a timeline.'), variant: about('Text. The variant\'s id in the timeline.'),
      file: about('still.png or video.mp4 to plan. An attachment may also be captions.vtt or preview.png.'),
      publisher: about('Text. Must match the permission.'), territory: about('Text. Must match the permission.'), purpose: about('Text. Must match the permission.'),
      alt: about('Text up to 1000 characters.'), planId: about('Text from the first call. Without it an attachment stays private and unverified.'),
      manifest: about('Object. The renderer\'s receipt, unchanged.'), bytesBase64: bytes, observation: about('Text from the trusted supervisor.'),
      document: about('Text. The exact timeline JSON. Only for an edit saved without one.'),
      assetId: about('For a still or a contribution.'), briefId: about('For a still or a quote card.'), channel: about('For a still or a contribution.'),
      format: about('landscape, square or portrait for a still. recording for a company video. contribution for participant material.'), hook: about('For a still.'), crop: about('For a still.'),
      audience: about('For a contribution.'), cardFormat: about('For a contribution. See variant.make.'),
    },
  },
  'rights.request': {
    description: 'Required: requestId, key, revisionId, version, choices. Asks the participant to confirm one exact revision. Send the returned linkId with proof.request.send. managedIssues lists each choice a managed link could not carry and why.',
    fields: {
      requestId, key: operationKey('this review'), revisionId: about('Text. id from proof.story.edit.'), version: about('Whole number from 1.'),
      choices: choices('Required. Empty asks only for confirmation of the material.'), ttlSeconds,
      clipMedia: group('For a clip the first time only. The prepared excerpt, up to 700 KiB.', {
        revisionId: about('Same as above.'), version: about('Same as above.'), sourceSha256: about('SHA-256 of the original recording.'),
        startMs: about('The clip\'s startMs.'), endMs: about('The clip\'s endMs.'), type: about('audio/wav or video/mp4.'), durationMs: about('endMs minus startMs.'),
        sha256: about('SHA-256 of these bytes. Must differ from the original.'), bytesBase64: about('Standard base64.'),
      }),
    },
  },
  'walkthrough.edit': {
    description: 'Required: cuts, title, cta, href. Saves a walkthrough. Publish it with placement.publish and sequenceId.',
    fields: {
      cuts: about('Ordered list of 1 or more still version IDs. All must share the same channel, publisher, purpose, audience and territory.'),
      title: about('Text up to 512 characters.'), cta: about('Text up to 512 characters. The button.'),
      href: about('Where the button goes: a full https address, or a path on this studio starting with /.'),
      frameOrigins: about('Optional list of site origins that may embed it, without a path.', ['https://www.tidewater.com']),
    },
  },
}

/** Forms of an already described tool that take participant material or a film. */
export const extraFields: Record<string, Fields> = {
  'asset.ingest': {
    requestId: about('For a participant\'s answer, send only requestId, sourceId, receiptId and these optional fields. No bytes, origin, source or rightsRef.'),
    sourceId: about('Text from proof.source.attach.'), receiptId: about('Text. The receipt that source was attached from. Leave it out only for words that came by mail, on paper or in a call: then a yes for them must be on record with rights.record_evidence and a person must stand behind it.'),
    medium: about('Optional. recording or text. Defaults to the recording when there is one.'), proofRevision: revision('Optional. A saved quote or clip to use instead of the whole answer.'),
  },
  'variant.make': {
    audience: about('With format contribution only. Must be one of the participant\'s accepted uses.'),
    cardFormat: about('With format contribution, for participant text. landscape, square or portrait makes a quote card and needs briefId and the technical edit. It shows the words, their credit and disclosure, and the brief\'s brand and colour. The brief\'s hook and cta are not on it. Leave out for a page. Do not send hook or crop.'),
  },
  'project.edit': {
    briefId: about('The brief of a film. For a still, optional: another saved brief.'),
    assetId: about('For a still. Optional. Another original.'), format: about('For a still. Optional. landscape, square or portrait.'),
    href: about('For the page of a recording. Optional. Where its button leads.'),
    channel: about('For a still. Optional. Another use, like the three below.'), publisher: about('For a still. Optional.'),
    purpose: about('For a still. Optional.'), territory: about('For a still. Optional.'),
    timeline: about('For a film. Object: the timeline, up to 128 sources, 24 scenes and 120 seconds.'),
    document: about('For a film. Text: the exact JSON of the same timeline, up to 250000 characters and 512 KiB.'),
  },
  'rights.check': {
    cardFormat: about('For participant material: landscape, square or portrait checks a quote card.'),
    requestId: about('Checks one use of what a participant gave. Send with use and with subjects or revision, and without assetId or cutId. Needs studio:evidence:rights. To see what the person answered, call proof.request.status and proof.response.read instead.'),
    use: group('Required with requestId. The proposed use. Every field is required unless marked optional.', {
      publisher: about('Text up to 200 characters.'), purpose: about('Text up to 200 characters.'), channel: about(`Text: ${id}.`),
      territory: about('Text up to 200 characters.'), audience: about('Text up to 200 characters.'), edit: about('Optional. verbatim, excerpt, technical or exact_confirmation.'),
    }),
    revision: revision('With requestId. The exact saved revision the use shows. It brings its own sources.'),
    subjects: each('With requestId. List of up to 12 items the use shows. Required without revision: the source by its sourceId, and each logo or supporting item. With a revision only what it does not bring itself.', subject),
  },
  'rights.record_evidence': {
    requestId: about('For material in a participant request. Send with subject, key, expectedVersion, outcome, authority, language and scope, and without the fields above. Write down only what the customer really said. A yes, also to a logo or supporting material, counts once a person approved this call or confirmed it in the studio. A no, or an end date, counts at once.'),
    subject, key: operationKey('this record'), expectedVersion: about('Whole number. The latest version from proof.rights.inspect, or 0 for the first record.'),
    outcome: about('granted or declined.'),
    authority: group('Who decided.', { holder: about('Text up to 200 characters.'), capacity: about('Text up to 500 characters. Why they may decide.'), evidence: about('Text up to 4000 characters. Where the decision is written.') }),
    language: about('Text up to 4000 characters. The exact wording.'), scope: participantScope, revision: revision('Optional. The exact revision covered. Required with exact_confirmation.'),
  },
}
