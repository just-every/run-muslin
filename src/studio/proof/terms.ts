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

export function printedChoice(choice: Choice): string {
  const s = choice.scope
  return [
    choice.language, "Publisher: " + s.publisher, "Purpose: " + s.purpose, "Channel: " + s.channel,
    "Territory: " + s.territory, "Audience: " + s.audience, "Edits: " + s.edits.join(", "),
    ...(s.handoffs?["Copies for "+s.handoffs.join(", ")]:[]),
    "Attribution: " + s.attribution, "Disclosure: " + (s.disclosure || "None specified"),
    "Starts: " + (s.startsAt ?? "On permission"), "Ends: " + (s.endsAt ?? "No end date specified"),
  ].join("\n")
}
