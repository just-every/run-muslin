import { invalid, iso, key, list, literal, object, oneOf, text } from "./data.ts"

export const edits = ["verbatim", "excerpt", "technical", "exact_confirmation"] as const

export interface Scope {
  publisher: string
  purpose: string
  channel: string
  territory: string
  audience: string
  edits: (typeof edits)[number][]
  handoffs?: string[]
  attribution: string
  disclosure: string
  startsAt: string | null
  endsAt: string | null
}

export interface Choice {
  id: string
  language: string
  scope: Scope
}

export type Use = Pick<Scope, "publisher" | "purpose" | "channel" | "territory" | "audience">

export const sameUse = (one: Use, other: Use) =>
  (["publisher", "purpose", "channel", "territory", "audience"] as const).every(field => one[field] === other[field])

/** Whether a use is over by its own end date. */
export const isOver = ({ endsAt }: Pick<Scope, "endsAt">, at = new Date().toISOString()) => !!endsAt && at >= endsAt

/** A use that ended because the customer took it back in a mail or a call. The studio keeps these, this module does not. */
export interface ClosedUse { sourceId: string; scope: Use; at: number }

/** What the studio knows of a person beyond one request here: when they last can have said no to everything elsewhere,
 *  and which uses they took back in a mail or a call. */
export interface Noes {
  elsewhere: (requestIds: string[]) => Promise<(requestId: string) => number | null>
  closed: (requestIds: string[]) => Promise<(requestId: string) => ClosedUse[]>
}
export const noNoes: Noes = { elsewhere: async () => () => null, closed: async () => () => [] }

export interface Disclosure {
  connection: string
  evidence: string
  wording: string
}

export interface Specification {
  participant: { name: string; contact: string }
  prompts: string[]
  filmingNotes: string
  recordingTerms: string
  choices: Choice[]
  disclosure: Disclosure | null
}

export function scope(value: unknown): Scope {
  const input = object(value, "Scope")
  const startsAt = iso(input.startsAt, "Scope start", true)
  const endsAt = iso(input.endsAt, "Scope end", true)
  if (startsAt && endsAt && startsAt >= endsAt) return invalid("Scope end must follow its start.")
  return {
    publisher: text(input.publisher, "Publisher"),
    purpose: text(input.purpose, "Purpose"),
    channel: key(input.channel, "Channel"),
    territory: text(input.territory, "Territory"),
    audience: text(input.audience, "Audience"),
    ...(input.handoffs===undefined?{}:{handoffs:list(input.handoffs,"handoffs",1,20).map(pair=>text(pair,"Each of handoffs, written as one text such as press-desk/editor,",300))}),
    edits: [...new Set(list(input.edits, "Permitted edits", 1, edits.length)
      .map(edit => oneOf(edit, edits, "Permitted edit")))],
    attribution: literal(input.attribution, "Attribution", 500),
    disclosure: text(input.disclosure, "Required disclosure", 750, true),
    startsAt,
    endsAt,
  }
}

export function choices(value: unknown): Choice[] {
  const parsed = list(value, "Proposed terms", 0, 8).map(entry => {
    const input = object(entry, "Term option")
    return { id: key(input.id, "Term ID"), language: literal(input.language, "Exact terms", 3_000), scope: scope(input.scope) }
  })
  if (new Set(parsed.map(choice => choice.id)).size !== parsed.length || parsed.some(choice => choice.id === "private_intake")) {
    return invalid("Term IDs must be distinct and cannot use the reserved private intake ID.")
  }
  return parsed
}

export function disclosure(value: unknown): Disclosure | null {
  if (value == null) return null
  const input = object(value, "Disclosure record")
  if (input.condition !== "unconditional") return invalid("A material connection cannot depend on a positive response.")
  return {
    connection: text(input.connection, "Material connection", 1_000),
    evidence: text(input.evidence, "Disclosure evidence", 2_000),
    wording: literal(input.wording, "Disclosure wording", 750),
  }
}

export function specification(input: Record<string, unknown>): Specification {
  const participant = object(input.participant, "Participant")
  const contact = text(participant.contact, "Participant contact", 320)
  if (/[\r\n\x00-\x1f]/.test(contact)) return invalid("Participant contact must be a single line.")
  const material = disclosure(input.disclosure)
  const terms = choices(input.choices)
  if (material && terms.some(term => term.scope.disclosure !== material.wording)) {
    return invalid("Each term must include the supported disclosure wording.")
  }
  return {
    participant: { name: text(participant.name, "Participant name"), contact },
    prompts: list(input.prompts, "Open questions", 1, 12).map(prompt => text(prompt, "Question", 500)),
    filmingNotes: input.filmingNotes === undefined
      ? "Choose a quiet place and face a soft light. Set the camera at eye level and leave space around your face. Run a short sound check."
      : text(input.filmingNotes, "Filming notes", 2_000, true),
    recordingTerms: literal(input.recordingTerms, "Recording and private intake terms", 4_000),
    choices: terms,
    disclosure: material,
  }
}

export function selected(value: unknown, offered: Choice[]): Choice[] {
  const ids = list(value, "Selected terms", 0, offered.length).map(choice => key(choice, "Term ID"))
  const accepted = offered.filter(choice => ids.includes(choice.id))
  if (accepted.length !== ids.length) return invalid("Select each offered term at most once.")
  return accepted
}

/** A use as the customer gave it: with the name they asked for in place of the one offered. */
export const namedAs = (choice: Choice, name?: string): Choice => name ? { ...choice, scope: { ...choice.scope, attribution: name } } : choice

/** The offer a given use answers, exact but for the name the customer asked for. */
export const offerOf = (given: Choice, offered: Choice[], name?: string) =>
  offered.find(choice => JSON.stringify(namedAs(choice, name)) === JSON.stringify(given))

export const editWords: Record<Scope["edits"][number], string> = {
  verbatim: "word for word", excerpt: "in parts", technical: "shown as a picture of the words, or changed only in size, sound level or file type",
  exact_confirmation: "only after you confirm the finished piece",
}
/** What a customer reads for a channel, on the page and in the mail. The terms themselves keep the ID.
 *  Every name but the first has spaces, so no other ID reads like one of them. */
export const channelWords: Record<string, string> = { website: "website", organic: "posts that are not ads", paid: "paid ads" }
const channelWord = (channel: string) => Object.hasOwn(channelWords, channel) ? channelWords[channel] : channel

// The evidence of a yes is checked against these lines, so a date never depends on a locale.
const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const minute = (at: string) => at.replace("T", " ").replace(/(:00)?\.000Z$/, " UTC")
const midnight = (at: string) => at.endsWith("T00:00:00.000Z")
const day = (at: number) => {
  const date = new Date(at)
  return months[date.getUTCMonth()] + " " + date.getUTCDate() + ", " + date.getUTCFullYear() + " (UTC)"
}
// A use stops at the moment in `endsAt`. At midnight UTC that is the end of the day before, as the page says too.
const runs = ({ startsAt, endsAt }: Scope) => "from " + (!startsAt ? "your yes" : midnight(startsAt) ? day(Date.parse(startsAt)) : minute(startsAt))
  + (!endsAt ? " until you take it back" : (midnight(endsAt) ? ", last day " + day(Date.parse(endsAt) - 1) : " until " + minute(endsAt)) + ", or until you take it back")

/** How a mail says it. A yes counts only while the mail it answers is read as carrying its terms, and an earlier Muslin on the
 *  same data reads for exactly these words. Other ones here would close every card of a newer request there. */
const mailWords: typeof editWords = { ...editWords, technical: "fitted in size, sound or format, for example as a picture" }
/** What stands below the terms in the mail, where they hold the words that need it. */
export const fittedMeans = (terms: Choice[]) => terms.some(({ scope }) => scope.edits.includes("technical"))
  ? ["“Fitted” means: " + editWords.technical + "."] : []

const printed = (choice: Choice, where: string, when: string, files: string) => {
  const s = choice.scope
  return choice.language + "\n(" + [
    "shown by: " + s.publisher, "where: " + where + ", " + s.territory, "to whom: " + s.audience, "what for: " + s.purpose,
    "how: " + s.edits.map(edit => mailWords[edit]).join(", "),
    ...(s.handoffs ? [files + ": " + s.handoffs.join(", ")] : []),
    "named as: " + s.attribution, ...(s.disclosure ? ["said beside it: " + s.disclosure] : []),
    when,
  ].join("; ") + ")"
}
export const printedChoice = (choice: Choice) => printed(choice, channelWord(choice.scope.channel), runs(choice.scope), "who else gets the file")

/** What a mail prepared by Muslin 0.1.29 or 0.1.30 said for the same terms. */
const printedIn30 = (choice: Choice) => printed(choice, choice.scope.channel, "from " + (choice.scope.startsAt ? minute(choice.scope.startsAt) : "your yes")
  + " until " + (choice.scope.endsAt ? minute(choice.scope.endsAt) + ", or until you take it back" : "you take it back"), "copies for")

/** What a mail sent by Muslin 0.1.28 or earlier said for the same terms. */
function printedBefore(choice: Choice): string {
  const s = choice.scope
  return [
    choice.language, "Publisher: " + s.publisher, "Purpose: " + s.purpose, "Channel: " + s.channel,
    "Territory: " + s.territory, "Audience: " + s.audience, "Edits: " + s.edits.join(", "),
    ...(s.handoffs?["Copies for "+s.handoffs.join(", ")]:[]),
    "Attribution: " + s.attribution, "Disclosure: " + (s.disclosure || "None specified"),
    "Starts: " + (s.startsAt ?? "On permission"), "Ends: " + (s.endsAt ?? "No end date specified"),
  ].join("\n")
}

export const intakeHeading = "What happens with your answer"

/** Whether the mail a customer answered carried exactly these terms. */
export const carriedChoice = (body: string, choice: Choice) => [printedChoice, printedIn30, printedBefore].some(words => body.includes(words(choice)))
export const carriedIntake = (body: string, terms: string) => [intakeHeading, "Private intake terms"].some(heading => body.includes(heading + "\n" + terms))
