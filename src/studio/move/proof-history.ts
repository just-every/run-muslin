import { base64Size } from "../library/input.ts";
import { blobKey, type PortableFile } from "./files.ts";
import { historyJson, historyText } from "./history-value.ts";
import { canonical, compare, digest, id, integer, invalid, type Json, list, object, oneOf, optional, type Read, shape, str } from "./value.ts";

const MAX_RECORDS = 5000;
const at = integer(0);
const version = integer(1);
const sequence = integer(1);
const nullable = <T>(read: Read<T>): Read<T | null> => (value, field) => value === null ? null : read(value, field);
const parent = { requestId: id };
export const proofRecording = shape({
  mimeType: oneOf("audio/mp4", "audio/wav", "audio/webm", "video/mp4", "video/webm"),
  sha256: digest, name: historyText(255), size: version, durationMs: nullable(version),
  durationMethod: oneOf("container", "supplied", "unknown"),
});

export const proofHistory = shape({
  requests: list(shape({ id, requester: id, specification: historyJson, at }), MAX_RECORDS),
  links: list(shape({
    ...parent, id, reviewId: nullable(id), packetSha256: digest,
    subject: historyText(1000), body: historyText(128_000),
    issuedAt: at, expiresAt: at, openedAt: nullable(at), revokedAt: nullable(at),
  }), MAX_RECORDS),
  transport: list(shape({
    ...parent, id, linkId: id, transport: id, intent: oneOf("initial", "follow_up"),
    state: oneOf("pending", "uncertain", "sent", "not_sent"), actor: id, at,
  }), MAX_RECORDS),
  transportReceipts: list(shape({
    id, attemptId: id, sequence, observation: oneOf("uncertain", "sent", "not_sent"), actualSender: nullable(id),
    reference: historyText(500), evidence: historyText(2000), actor: id, at,
  }), MAX_RECORDS),
  answers: list(shape({
    ...parent, id, linkId: id, reviewId: nullable(id),
    outcome: oneOf("returned", "confirmed", "declined", "changes_requested"),
    evidence: historyJson, original: optional(proofRecording), at,
  }), MAX_RECORDS),
  withdrawals: list(shape({
    id, answerId: id, linkId: id, sequence, choice: id, request: historyJson, actor: id, at,
  }), MAX_RECORDS),
  sources: list(shape({
    ...parent, id, answerId: nullable(id), evidence: historyJson, original: optional(proofRecording), actor: id, at,
  }), MAX_RECORDS),
  transcripts: list(shape({ sourceId: id, version, segments: historyJson, actor: id, at }), MAX_RECORDS),
  revisions: list(shape({
    ...parent, id, version, kind: oneOf("quote", "clip", "story"), material: historyJson, actor: id, at,
  }), MAX_RECORDS),
  reviews: list(shape({
    ...parent, id, revisionId: id, version, terms: historyJson, material: historyJson, at,
  }), MAX_RECORDS),
  grants: list(shape({ ...parent, id, subject: id, version, evidence: historyJson, actor: id, at }), MAX_RECORDS),
});
export type ProofHistory = ReturnType<typeof proofHistory>;
export type ProofRecording = ReturnType<typeof proofRecording>;

function index<T>(rows: T[], key: (row: T) => string, field: string): Map<string, T> {
  const map = new Map(rows.map((row) => [key(row), row]));
  if (map.size !== rows.length) invalid("proof." + field);
  return map;
}
const byId = (row: { id: string }) => row.id;
const versionKey = (id: string, version: number) => canonical([id, version]);

function reference<T>(map: Map<string, T>, key: string, field: string): T {
  const row = map.get(key);
  if (row === undefined) invalid("proof." + field);
  return row;
}

function sameRequest(row: { requestId: string }, requestId: string, field: string) {
  if (row.requestId !== requestId) invalid("proof." + field);
}

export function checkProof(data: ProofHistory, files: Map<string, PortableFile>): Set<string> {
  const requests = index(data.requests, byId, "requests");
  const reviews = index(data.reviews, byId, "reviews");
  const links = index(data.links, byId, "links");
  const transport = index(data.transport, byId, "transport");
  const answers = index(data.answers, byId, "answers");
  const sources = index(data.sources, byId, "sources");
  const transcripts = index(data.transcripts, (r) => versionKey(r.sourceId, r.version), "transcripts");
  const revisions = index(data.revisions, (r) => versionKey(r.id, r.version), "revisions");
  index(data.grants, byId, "grants");
  index(data.grants, (r) => canonical([r.requestId, r.subject, r.version]), "grants.version");
  index(data.transportReceipts, byId, "transportReceipts");
  index(data.transportReceipts, (r) => versionKey(r.attemptId, r.sequence), "transportReceipts.sequence");
  index(data.withdrawals, byId, "withdrawals");
  index(data.withdrawals, (r) => versionKey(r.answerId, r.sequence), "withdrawals.sequence");

  const recordings = new Set<string>();
  for (const rows of [data.links, data.transport, data.answers, data.sources, data.revisions, data.reviews, data.grants]) {
    for (const row of rows) reference(requests, row.requestId, "requestId");
  }
  for (const link of data.links) {
    if (link.reviewId !== null) sameRequest(reference(reviews, link.reviewId, "links.reviewId"), link.requestId, "links.reviewId");
    if (link.issuedAt >= link.expiresAt) invalid("proof.links.expiresAt");
  }
  for (const attempt of data.transport) sameRequest(reference(links, attempt.linkId, "transport.linkId"), attempt.requestId, "transport.linkId");
  for (const receipt of data.transportReceipts) reference(transport, receipt.attemptId, "transportReceipts.attemptId");
  for (const answer of data.answers) {
    const link = reference(links, answer.linkId, "answers.linkId");
    sameRequest(link, answer.requestId, "answers.linkId");
    if (answer.reviewId !== link.reviewId) invalid("proof.answers.reviewId");
    if ((answer.outcome === "returned" || answer.original) && answer.reviewId !== null) invalid("proof.answers.outcome");
    if (answer.original && answer.outcome !== "returned") invalid("proof.answers.original");
  }
  for (const withdrawal of data.withdrawals) {
    const answer = reference(answers, withdrawal.answerId, "withdrawals.answerId");
    const link = reference(links, withdrawal.linkId, "withdrawals.linkId");
    sameRequest(link, answer.requestId, "withdrawals.linkId");
    if (link.reviewId !== answer.reviewId) invalid("proof.withdrawals.linkId");
  }
  for (const source of data.sources) {
    if (source.answerId !== null) {
      const answer = reference(answers, source.answerId, "sources.answerId");
      sameRequest(answer, source.requestId, "sources.answerId");
      if (canonical(answer.original ?? null) !== canonical(source.original ?? null)) invalid("proof.sources.original");
    }
  }
  for (const { original } of [...data.answers, ...data.sources]) {
    if (!original) continue;
    const key = blobKey(original);
    const file = reference(files, key, "original");
    if (base64Size(file.base64) !== original.size) invalid("proof.original.size");
    recordings.add(key);
  }
  for (const transcript of data.transcripts) {
    const source = reference(sources, transcript.sourceId, "transcripts.sourceId");
    if (!source.original?.durationMs) invalid("proof.transcripts.sourceId");
    const field = "proof.transcripts.segments";
    let last = 0;
    for (const raw of list(object, 250)(transcript.segments, field)) {
      const start = integer(last)(raw.startMs, field);
      last = integer(start + 1)(raw.endMs, field);
      if (last > source.original.durationMs) invalid(field);
      str(1000)(raw.words, field);
    }
  }
  for (const review of data.reviews) {
    const revision = reference(revisions, versionKey(review.revisionId, review.version), "reviews.revisionId");
    sameRequest(revision, review.requestId, "reviews.revisionId");
    if (revision.kind === "clip") {
      const field = "proof.reviews.material";
      const clip = object(review.material, field), source = object(revision.material, field);
      const mimeType = oneOf("audio/wav", "video/mp4")(clip.type, field);
      const sha256 = digest(clip.sha256, field);
      const key = blobKey({ mimeType, sha256 });
      if (clip.kind !== "clip" || clip.startMs !== source.startMs || clip.endMs !== source.endMs ||
          clip.durationMs !== at(clip.endMs, field) - at(clip.startMs, field) || source.mediaSha256 === sha256 ||
          base64Size(reference(files, key, field).base64) !== clip.size) invalid(field);
      recordings.add(key);
    }
  }
  for (const revision of data.revisions) {
    const field = "proof.revisions.material";
    const material = object(revision.material, field);
    if (revision.kind !== material.kind) invalid(field);
    if (revision.kind === "story") {
      for (const claim of list(object, 20)(material.claims, field)) {
        for (const raw of list(object, 8)(claim.evidence, field)) {
          const cited = reference(revisions, versionKey(id(raw.id, field), version(raw.version, field)), "revisions.citation");
          sameRequest(cited, revision.requestId, "revisions.citation");
          if (cited.kind === "story") invalid(field);
        }
      }
      continue;
    }
    const sourceId = id(material.sourceId, field);
    const source = reference(sources, sourceId, "revisions.sourceId");
    sameRequest(source, revision.requestId, "revisions.sourceId");
    if (material.sourceRevision !== 1) invalid(field);
    if (revision.kind === "clip") {
      const start = at(material.startMs, field);
      const end = integer(start + 1)(material.endMs, field);
      if (!source.original?.durationMs || end > source.original.durationMs || source.original.sha256 !== material.mediaSha256) invalid(field);
      continue;
    }
    const sourceText = object(source.evidence, field).originalText;
    const textLength = material.transcript === undefined
      ? str(36_000, true)(sourceText, field).length
      : transcriptLength(transcripts, sourceId, material.transcript, field);
    for (const raw of list(object, 12)(material.ranges, field)) {
      const start = at(raw.start, field);
      if (integer(start + 1)(raw.end, field) > textLength) invalid(field);
    }
  }
  for (const grant of data.grants) {
    const field = "proof.grants.evidence";
    const { outcome, revision: exact } = object(grant.evidence, field);
    // A stop list can bring back a no about words, or about a piece, that the backup did not hold.
    if (outcome === "declined") continue;
    if (grant.subject.startsWith("source:")) {
      sameRequest(reference(sources, grant.subject.slice(7), "grants.subject"), grant.requestId, "grants.subject");
    }
    if (exact !== null) {
      const row = object(exact, field);
      sameRequest(reference(revisions, versionKey(id(row.id, field), version(row.version, field)), "grants.revision"), grant.requestId, "grants.revision");
    }
  }
  return recordings;
}

function transcriptLength(
  transcripts: Map<string, ProofHistory["transcripts"][number]>, sourceId: string, metadata: unknown, field: string,
): number {
  const transcript = object(metadata, field);
  const stored = reference(transcripts, versionKey(sourceId, version(transcript.version, field)), "revisions.transcript");
  return list(object, 250)(stored.segments, field).map((segment) => str(1000)(segment.words, field)).join("\n").length;
}

export function orderProof(data: ProofHistory): ProofHistory {
  return {
    requests: data.requests.sort((a, b) => compare(a.id, b.id)),
    links: data.links.sort((a, b) => compare(a.id, b.id)),
    transport: data.transport.sort((a, b) => compare(a.id, b.id)),
    transportReceipts: data.transportReceipts.sort((a, b) => compare(a.attemptId, b.attemptId) || a.sequence - b.sequence),
    answers: data.answers.sort((a, b) => compare(a.id, b.id)),
    withdrawals: data.withdrawals.sort((a, b) => compare(a.answerId, b.answerId) || a.sequence - b.sequence),
    sources: data.sources.sort((a, b) => compare(a.id, b.id)),
    transcripts: data.transcripts.sort((a, b) => compare(a.sourceId, b.sourceId) || a.version - b.version),
    revisions: data.revisions.sort((a, b) => compare(a.id, b.id) || a.version - b.version),
    reviews: data.reviews.sort((a, b) => compare(a.id, b.id)),
    grants: data.grants.sort((a, b) => compare(a.requestId, b.requestId) || compare(a.subject, b.subject) || a.version - b.version),
  };
}

export function proofIngredients(data: ProofHistory): string[] {
  return [
    ...data.requests.map((r) => "proof:" + r.id),
    ...data.sources.map((r) => r.id),
    ...data.grants.flatMap((r) => /^(?:logo|supporting):/.test(r.subject) ? [r.subject.slice(r.subject.indexOf(":") + 1)] : []),
    ...data.sources.flatMap(({ evidence }) => {
      const ref = (evidence as Record<string, Json> | null)?.sourceRef;
      return typeof ref === "string" && /^[A-Za-z0-9_.:-]{1,160}$/.test(ref) ? [ref] : [];
    }),
  ];
}
