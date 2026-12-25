import { rows, unpack, type Db, type RequestRow } from "./data.ts"
import { knownOf, laterNoes, type Known } from "./noes.ts"
import { amongOthers, isHolder, materialOf, type Evidence, type WrittenRecord } from "./records.ts"
import type { Noes, Specification } from "./terms.ts"

// A yes to a picture, a logo or another file of a story that somebody wrote down. It can come from the customer or from
// somebody else, such as a photographer, and opens nothing before a person has read it.

type Piece = Evidence["revision"]

const nameWords = (name: string) => name.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
/** Whether the customer gave this yes to a file. Their name can stand there in another spelling or with a company beside it,
 *  and what they take back has to reach that yes too. */
export function byCustomer(record: Pick<Evidence, "authority">, participant: string) {
  const asked = nameWords(participant), holder = new Set(nameWords(record.authority.holder))
  return asked.length ? asked.every(word => holder.has(word)) : isHolder(record, participant)
}

/** The noes of the customer that a yes to a file has to outlast. Only their own yes does: one from somebody else, such as a
 *  photographer, stays. A file has no words with a date, so a yes to it counts from the day it was written down. */
export const customersNoes = (known: Known, subject: string, record: Pick<Evidence, "authority" | "revision">, participant: string, piece: Piece = null) =>
  byCustomer(record, participant) ? laterNoes(known, { id: subject, answer_id: subject, evidence: "{}" }, piece ?? record.revision) : null

function recordsAbout(subject: string, records: WrittenRecord[], known: Known, participant: string, piece: Piece) {
  const [kind, about] = subject.split(/:(.*)/s)
  return records.map(record => {
    const noes = customersNoes(known, subject, record, participant, piece)
    return {
      ...record, recordId: record.id, subject, kind, about, recordedAt: new Date(record.at).toISOString(), confirmed: record.confirmedAt !== null,
      ...amongOthers(record, records, piece, other => !customersNoes(known, subject, other, participant, piece)?.after(other).length),
      // Whoever holds the rights says yes to a file, so a yes of anybody named there counts.
      own: true, withdrawnAt: (noes?.back(record.scope) ?? []).map(at => new Date(at).toISOString()),
      refusedSince: !!noes?.after(record).length, final: !!noes?.everything.length,
    }
  })
}
export type MaterialRecord = ReturnType<typeof recordsAbout>[number]

/** What is written down about the files of each of these requests, oldest first for each file. */
export async function materialRecords(
  db: Db, requests: Pick<RequestRow, "id" | "specification">[], known: (requestId: string) => Known, piece: Piece = null,
): Promise<(requestId: string) => MaterialRecord[]> {
  const of = await materialOf(db, requests.map(({ id }) => id))
  const names = new Map(requests.map(({ id, specification }) => [id, unpack<Specification>(specification).participant.name]))
  return requestId => of(requestId).flatMap(({ subject, records }) => recordsAbout(subject, records, known(requestId), names.get(requestId)!, piece))
}

/** The requests of this owner with a yes to a file that a person still has to read, and those yeses. */
export async function waitingMaterial(db: Db, actor: string, noes: Noes, waits: (record: MaterialRecord) => boolean) {
  const requests = await rows<RequestRow>(db, `SELECT * FROM proof_requests r WHERE owner = ?
    AND EXISTS (SELECT 1 FROM proof_grants g WHERE g.request_id = r.id AND g.subject NOT LIKE 'source:%')`, actor)
  if (!requests.length) return new Map<string, MaterialRecord[]>()
  const of = await materialRecords(db, requests, await knownOf(db, requests.map(({ id }) => id), noes))
  return new Map(requests.flatMap(({ id }): [string, MaterialRecord[]][] => {
    const waiting = of(id).filter(waits)
    return waiting.length ? [[id, waiting]] : []
  }))
}
