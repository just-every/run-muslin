import type { JsonSchema } from '../../modules/agent-door/index.ts'
import { callHolds, extraFields, partFields, partRule, productionFields } from './production-inputs.ts'

type Fields = Record<string, JsonSchema>
type Payload = { description: string; fields: Fields }

const text = (description: string): JsonSchema => ({ type: 'string', description })
const texts = (description: string): JsonSchema => ({ type: 'array', items: { type: 'string' }, description })
// The studio reads null here as left out. Agents often send every optional field that way.
const optional = (schema: JsonSchema): JsonSchema =>
  typeof schema === 'object' ? { ...schema, type: [schema.type, 'null'] } : schema

const campaign: Fields = {
  campaignId: text('Public campaign reference.'),
  utm: { type: 'object', description: 'Public UTM tags such as {"utm_source":"newsletter"}.' },
}
const crop = optional({
  type: 'object', description: 'Part of the source to show, as fractions of it: x, y, width and height between 0 and 1.',
  properties: { x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' } },
})

/**
 * What each tool takes, for tools/list. The still-creative path is here and the
 * rest is in production-inputs.ts. Required fields and allowed values are
 * described, not asserted, so the studio's own refusal can say what fits and
 * a call that works today keeps working.
 */
export function payloadFields(origin: string): Record<string, Payload> {
  const publisher = text(`Who publishes. A managed link needs this installation's display name or ${origin}, spelled exactly the same in the permission and the version.`)
  const use: Fields = {
    channel: text('Where it is used, for example website. Must be one of the permission\'s channels.'),
    publisher,
    purpose: text('Must be one of the permission\'s purposes.'),
    territory: text('Worldwide, or a two-letter country code. Must be one of the permission\'s territories.'),
  }
  const variant: Payload = {
    description: 'Required: assetId, briefId, channel, publisher, purpose, territory, format, alt. For a second version call again with another hook.',
    fields: {
      assetId: text('Original from asset.ingest or asset.search.'),
      briefId: optional(text('Brief from brief.save. Its audience, colour and call to action are used.')),
      ...use,
      format: text('For a picture: landscape (1920×1080), square (1080×1080) or portrait (1080×1920). One call makes one shape, so call three times for all of them. text_overflow names the shape and suggests a fix. If it suggests spaces, replace headline line breaks and keep every word. finished keeps a company PNG or JPEG byte for byte, including metadata. Use contribution for customer material. recording for a WebM or MP4 video the company made: a page that plays it whole, with the hook as its title and alt as the text below. That needs the edit text alone.'),
      href: optional(text('With format recording. An https address. The page then has a button with the brief\'s call to action that leads there.')),
      alt: optional(text('Description for people who cannot see the image, up to 1000 characters.')),
      hook: optional(text('Headline for this version, up to 108 characters. Defaults to the brief\'s hook.')),
      crop,
    },
  }
  const still: Record<string, Payload> = {
    'asset.ingest': {
      description: 'Send name, mime, origin, source, rightsRef and either sha256 with bytes or bytesBase64. For a local file use sha256 and bytes, run the returned upload command, then repeat the same payload with a new idempotency_key. Never type out base64.',
      fields: {
        name: text('File name.'),
        mime: text('image/png or image/jpeg for a still creative. video/webm or video/mp4 for a page that plays it.'),
        origin: text('company for a file the company made, including a screenshot of its own product. third-party and unverified files are stored but cannot carry a permission. A customer\'s answer given with requestId, sourceId and receiptId reads unverified and still carries the uses they allowed. product needs capture.prepare and a recorded take.'),
        source: text('What it shows and where it came from, for example the screen and build captured.'),
        rightsRef: text('The document or statement that allows its use.'),
        bytesBase64: text('Standard base64 of the file, or of this part of it. ' + callHolds + ' ' + partRule),
        sha256: text('64 lowercase hex characters from sha256sum FILE. Send with bytes for an upload or with each part.'), ...partFields,
        bytes: { description: 'Whole file size from wc -c < FILE. Maximum 8388608 bytes, or 1048576 for text and captions.' },
        capturedAt: text('Optional UTC time such as 2026-12-01T09:00:00Z.'),
        productVersion: optional(text('Optional. The product version or build it shows, such as 4.2, written the same way each time. Send the same file and source again to note it later or correct it. Not for a customer\'s answer.')),
      },
    },
    'brief.save': {
      description: 'Required: brand, product, colour, hook, cta, audience, channel, purpose, claimEvidence. Saving again makes a new brief.',
      fields: {
        brand: text('Brand name shown on the creative.'), product: text('Product or feature.'),
        colour: text('Brand colour as #RRGGBB.'), hook: text('Headline, up to 108 characters.'),
        cta: text('Call to action, up to 48 characters.'),
        audience: text('Who may open the result: Public for a link anyone can open, or Studio editors. Must be one of the permission\'s audiences. Put a market segment in purpose.'),
        channel: text('Where it will be used, for example website.'),
        purpose: text('Why it is used, for example Launch. Reuse the same words in the permission.'),
        claimEvidence: text('Page or document that supports the message, and the detail in it.'),
        currentVersion: optional(text('Optional. The product version that is out from now on, such as 4.2. placement.find then compares every place with it.')),
      },
    },
    'rights.record_evidence': {
      description: 'Required: assetId, holder, terms, evidence, channels, publishers, purposes, audiences, territories, edits. Copy these from permission you were given.',
      fields: {
        assetId: text('Original the permission covers.'), holder: text('Who holds the rights.'),
        terms: text('The exact terms.'), evidence: text('Where those terms are written.'),
        channels: texts('For example ["website"].'),
        publishers: texts(`A managed link needs this installation's display name or ${origin} here, when the terms allow it.`),
        purposes: texts('For example ["Launch"].'),
        audiences: texts('A managed link needs Public or Studio editors.'),
        territories: texts('Worldwide or two-letter country codes for a managed link.'),
        edits: texts('A template needs ["crop","text"]. For a finished picture without edits use ["none"].'),
        placements: texts('Optional. Limits managed links to these exact destinations.'),
        handoffs: texts('Optional. Only for files sent with delivery.prepare or downloaded in the studio: each one text, destination/recipient, for example "press-desk/editor".'),
        startsAt: optional(text('Optional ISO date with time zone.')), endsAt: optional(text('Optional ISO date with time zone.')),
        attribution: optional(text('Optional credit shown on the creative.')),
        disclosure: optional(text('Optional disclosure shown on the creative.')),
      },
    },
    'rights.check': {
      description: 'One of three. cutId for a saved version. assetId with channel, publisher, purpose, audience and territory. requestId with use, and with subjects or revision, for what a participant gave. The first two answer allowed, and managedIssue says why this use could not be a managed link, or is null. The third answers eligible for this one use. It never says what the person answered.',
      fields: Object.fromEntries(Object.entries<JsonSchema>({
        cutId: text('A saved version.'), assetId: text('An original, to check a use before making a version.'), ...use,
        format: text('Use finished for an unchanged company PNG or JPEG. If permission is missing, askOwner opens an editable proposal. Only the owner can confirm it.'),
        audience: text('Public or Studio editors for a managed link.'),
      }).map(([name, schema]) => [name, optional(schema)])),
    },
    'grant.find': { description: 'Required: assetId.', fields: { assetId: text('Original whose permissions to list.') } },
    'cut.find': { description: 'Required: assetId.', fields: { assetId: text('Original whose versions to list.') } },
    'asset.search': {
      description: 'Send {} to list the originals. What a customer gave is left out without studio:evidence:source. With any field below, imported records come too, 25 at a time, each with everything the old product said under imported. That is supplied history and never authorizes a use here. openWithdrawals comes first in the answer when a customer withdrew and a copy is still to deal with, as in placement.find.',
      fields: {
        query: { description: 'Words that must all appear in the name, title, quote, person, folder, date, old address or place of use. Accents and capitals do not matter.' },
        imported: { description: 'true for imported records only, false for the rest.' },
        kind: { description: 'customer for quotes and recordings people gave, or creative.' },
        permission: { description: 'What the imported evidence amounts to today: documented, incomplete, expired, not-started, declined, withdrawn, unmatched-source, unknown (nobody recorded an answer) or company (a file a person here vouched for). uncovered means everything except documented and company. Only imported records have one. imported.saidNo names every record in which the same address said no: do not ask that person again.' },
        inUse: { description: 'true for imported records with a known use that is live, delivered or of unknown state. For uses made here see placement.find.' },
        asked: { description: 'true for imported people with a request here to the same address, false for those without. imported.requests names each request, whom it went to and its state. Asking done outside this studio shows only if it was imported as evidence.' },
        assetId: { description: 'One original by its id.' },
        look: { description: 'true with assetId returns the picture itself, as an image beside the text. Still images up to 1 MiB.' },
        part: { description: 'Whole number from 1, with assetId. Returns that part of the exact original of any type, up to 3000000 bytes, as an embedded resource (resource.blob, base64) beside the text. file gives its name, size, sha256 and the number of parts. Join the decoded parts in order and compare the sha256. This is how files leave the studio.' },
        limit: { description: 'Integer from 1 to 100.' }, offset: { description: 'nextOffset from the last page.' },
      },
    },
    'brand.get': { description: 'No fields. Lists every brief.', fields: {} },
    'variant.make': variant,
    'project.edit': {
      description: 'For a still: cutId and what changes. A field left out or null stays as it is. A crop of x 0, y 0, width 1, height 1 shows the whole picture again. For a film see the capture and film guide.',
      fields: { cutId: optional(text('Version to revise. The original stays saved.')), hook: optional(text('New headline, up to 108 characters.')),
        alt: optional(text('New description.')), crop },
    },
    'placement.publish': {
      description: 'Required for a new link: cutId, destination, controller. To change an existing link: placementId, expectedRevision, cutId.',
      fields: {
        cutId: text('Version to serve.'),
        destination: text('Name of the place it will appear, for example Homepage hero.'),
        controller: text('Who looks after that place.'),
        href: optional(text('Optional, for a new link to a version. The page people should land on when they click it: a public https address whose only query is utm_ tags, with no reserved name such as .example or .test. The answer then has visitUrl, a link that counts each visit and sends the visitor on to href. Ignored with sequenceId.')),
        placementId: text('Existing link to change. Keeps its url.'),
        expectedRevision: { type: 'number', description: 'Integer. The link\'s current revision from placement.find.' },
        sequenceId: text('A saved walkthrough, instead of cutId.'), ...campaign,
      },
    },
    'placement.find': {
      description: 'overview:true answers what may we show, what is new and what must come down in one call, with every place, its use, who allowed it and its last day. Otherwise assetId, placementId, url, campaignId, sequenceId or horizon, or nothing for every placement. openWithdrawals, if a customer withdrew and a copy is still to deal with, comes first in every answer, then endingUses, if a use ends within 14 days or ended with a copy still up, then leftOpen, if somebody who was removed left private links open and you work for the owner. Add serves:true for what each one brought: loads of the picture, and visits through its visitUrl. shows says which product version each place shows: versions, current, and state, one of current, out of date, not noted, no current version, no product or removed. not noted is unknown, not current. no product is a piece of written words alone, such as a quote card.',
      fields: {
        overview: { type: ['boolean', 'null'], description: 'true, with nothing but since, days and offset. mustComeDown and why, with the next step; endsSoon; unclear, copies outside Muslin whose permission names other places, and moved-in places with no yes or an incomplete old one; shown, every other recorded place, with check where nobody has compared the place with the permission; mayShow, every use somebody allows. Neither shown nor shownAt proves publication. allowNothing, who answered and allows no use; new, since a day: answers, permissions, places, what was taken back and what ended.' },
        since: optional(text('With overview. The day from which something counts as new, such as 2027-01-08. Seven days ago without it.')),
        days: { type: ['number', 'null'], description: 'With overview. How many days ahead endsSoon looks, from 1 to 366. 30 without it.' },
        offset: { type: ['number', 'null'], description: 'With overview. nextOffset from the last page. shown, mayShow and allowNothing come 100 at a time.' },
        assetId: optional(text('Every placement of this original.')), placementId: optional(text('One placement, with every result reading. delivered can mean a download or a logged address. Only placed readback confirms a controller placement.')),
        url: optional(text('The exact address recorded for an outside copy. Check the placement ID when several copies match. Not with horizon.')), campaignId: optional(text('Every placement with this campaign reference. Not with horizon.')),
        serves: { type: ['boolean', 'null'], description: 'Adds originDelivery to each managed link: get200 (image sent) and get304 (already cached) by revision and UTC day. Needs studio:resource:placement. Loads, not people or clicks. Adds visits to everything with a visitUrl: how often that link was followed, in total and by UTC day. A null total is unknown, not zero. Not with horizon.' },
        sequenceId: text('A walkthrough. Use alone.'), requestId: optional(text('A participant request.')),
        horizon: text('UTC time ending in Z. Lists links by when permission ends.'),
        copies: text('external, with horizon, for copies outside this studio.'),
        limit: { type: 'number', description: 'Integer from 1 to 50, with horizon.' }, cursor: text('nextCursor from the last page, with horizon.'),
      },
    },
    'placement.remove': {
      description: 'A managed placementId closes that link permanently. For a walkthrough step this also closes the page and all its media. Other direct links keep their own permissions. Check placement.find by ID after an interrupted reply. An outside copy needs separate confirmation. Use deliveryId for a connected controller.',
      fields: { placementId: text('Link or outside copy.'), deliveryId: optional(text('Connected delivery.')),
        request: optional(text('For an outside copy: what you asked its custodian.')), replacementDeliveryId: text('Placed replacement for deliveryId.') },
    },
    'rights.record_withdrawal': {
      description: 'Required: grantId, channel, reason. Every link that relied on it stops serving.',
      fields: { grantId: text('Permission from grant.find.'), channel: text('One of its channels, or * for all.'), reason: text('Who withdrew it and why.') },
    },
  }
  for (const [action, fields] of Object.entries(extraFields)) still[action].fields = { ...still[action].fields, ...fields }
  return { ...still, ...productionFields }
}

export function payloadSchema(field?: Payload): JsonSchema {
  if (!field) return { type: 'object', description: 'Native action arguments as a JSON object.' }
  return { type: 'object', description: field.description, properties: field.fields }
}
