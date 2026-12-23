import { readReviewClip } from "../proof/clip-media.ts";
import { privateFiles } from "../proof/private-files.ts";
import { originalInfo, type Original } from "../proof/media.ts";
import { type Store, Refusal } from "../store.ts";
import { historicalJson, historicalText } from "./history-value.ts";
import { proofRecording, type ProofHistory, type ProofRecording } from "./proof-history.ts";
import { type ArchiveFiles, encode } from "./archive-bytes.ts";

type Native<T, K extends keyof T> = Omit<T, K> & Record<K, string>;
type ProofRow<K extends keyof ProofHistory> = ProofHistory[K][number];
type WithOriginal<K extends "answers" | "sources"> = Native<ProofRow<K>, "evidence" | "original"> & {
  original: string | null;
};

const parsed = (text: string) => historicalJson(JSON.parse(text));

export async function readProofSnapshot(store: Store, files: ArchiveFiles): Promise<ProofHistory | undefined> {
  const db = store.db;
  // Read one owner-scoped metadata snapshot and select only non-capability columns.
  const requests = `WITH owned AS (
    SELECT * FROM proof_requests r WHERE owner = ?
      AND NOT EXISTS (SELECT 1 FROM studio_erased e WHERE e.asset_id = 'proof:' || r.id)
  )`;
  const queries = [
    "SELECT id, owner AS requester, specification, created_at AS at FROM owned",
    `SELECT l.id, request_id AS requestId, review_id AS reviewId, packet_digest AS packetSha256,
        issued_at AS issuedAt, expires_at AS expiresAt, opened_at AS openedAt, revoked_at AS revokedAt,
        json_extract(packet, '$.subject') AS subject,
        replace(json_extract(packet, '$.body'), json_extract(packet, '$.url'), '[private link removed]') AS body
      FROM proof_links l JOIN owned r ON r.id = l.request_id`,
    `SELECT t.id, request_id AS requestId, link_id AS linkId, transport, intent, state, actor, t.created_at AS at
      FROM proof_transport t JOIN owned r ON r.id = t.request_id`,
    `SELECT e.id, attempt_id AS attemptId, row_number() OVER (PARTITION BY attempt_id ORDER BY e.observed_at, e.rowid) AS sequence,
        observation, actual_sender AS actualSender, reference, evidence, e.actor, observed_at AS at
      FROM proof_transport_receipts e JOIN proof_transport t ON t.id = e.attempt_id JOIN owned r ON r.id = t.request_id`,
    `SELECT a.id, request_id AS requestId, link_id AS linkId, review_id AS reviewId, outcome,
        evidence, original, a.created_at AS at FROM proof_answers a JOIN owned r ON r.id = a.request_id`,
    `SELECT w.id, answer_id AS answerId, w.link_id AS linkId,
        row_number() OVER (PARTITION BY answer_id ORDER BY w.created_at, w.rowid) AS sequence,
        choice, request, actor, w.created_at AS at
      FROM proof_withdrawals w JOIN proof_answers a ON a.id = w.answer_id JOIN owned r ON r.id = a.request_id`,
    `SELECT s.id, request_id AS requestId, answer_id AS answerId, evidence, original, actor, s.created_at AS at
      FROM proof_sources s JOIN owned r ON r.id = s.request_id`,
    `SELECT source_id AS sourceId, version, segments, t.actor, t.created_at AS at
      FROM proof_transcripts t JOIN proof_sources s ON s.id = t.source_id JOIN owned r ON r.id = s.request_id`,
    `SELECT v.id, request_id AS requestId, version, kind, body AS material, actor, v.created_at AS at
      FROM proof_revisions v JOIN owned r ON r.id = v.request_id`,
    `SELECT v.id, request_id AS requestId, revision_id AS revisionId, version, terms, material, v.created_at AS at
      FROM proof_reviews v JOIN owned r ON r.id = v.request_id`,
    `SELECT g.id, request_id AS requestId, subject, version, evidence, actor, g.created_at AS at
      FROM proof_grants g JOIN owned r ON r.id = g.request_id`,
    `SELECT object_key AS objectKey, request_id AS requestId FROM proof_original_objects o
      JOIN owned r ON r.id = o.request_id WHERE committed_at IS NOT NULL`,
  ];
  const results = await db.batch(queries.map((sql) => db.prepare(requests + " " + sql).bind(store.actor)));
  const rows = <T>(position: number) => results[position].results as T[];
  const specifications = rows<Native<ProofRow<"requests">, "specification">>(0);
  if (!specifications.length) return undefined;
  const committed = new Map(rows<{ objectKey: string; requestId: string }>(11).map((r) => [r.objectKey, r.requestId]));
  const checked = new Set<string>();

  async function recording(raw: string | null, requestId: string): Promise<ProofRecording | undefined> {
    if (raw === null) return undefined;
    const original = JSON.parse(raw) as Original;
    const { type, ...info } = originalInfo(original)!;
    const ref = proofRecording({ ...info, name: historicalText(info.name), mimeType: type }, "proof.original");
    if (committed.get(original.objectKey) !== requestId) throw new Refusal("Proof original is unavailable", 409);
    if (!checked.has(original.objectKey)) {
      const file = await privateFiles(db).get(original.objectKey);
      const checksum = file?.checksums.sha256;
      const sha256 = checksum && Array.from(new Uint8Array(checksum), (byte) => byte.toString(16).padStart(2, "0")).join("");
      if (!file || file.size !== ref.size || sha256 !== ref.sha256) throw new Refusal("Proof original failed its integrity check", 409);
      if (!files.has(ref)) {
        files.add({ mimeType: ref.mimeType, sha256, base64: encode(new Uint8Array(await new Response(file.body).arrayBuffer())) });
      }
      checked.add(original.objectKey);
    }
    return ref;
  }

  const answers: ProofHistory["answers"] = [];
  for (const { evidence, original, ...row } of rows<WithOriginal<"answers">>(4)) {
    answers.push({ ...row, evidence: parsed(evidence), original: await recording(original, row.requestId) });
  }
  const sources: ProofHistory["sources"] = [];
  for (const { evidence, original, ...row } of rows<WithOriginal<"sources">>(6)) {
    sources.push({ ...row, evidence: parsed(evidence), original: await recording(original, row.requestId) });
  }
  for (const row of rows<Native<ProofRow<"reviews">, "terms" | "material">>(9)) {
    if (JSON.parse(row.material).kind !== "clip") continue;
    const { media, bytes } = await readReviewClip(db, {
      ...row, request_id: row.requestId, revision_id: row.revisionId, created_at: row.at,
    });
    files.add({ mimeType: media.type, sha256: media.sha256, base64: encode(new Uint8Array(bytes)) });
  }
  return {
    requests: specifications.map(({ specification, ...row }) => ({ ...row, specification: parsed(specification) })),
    links: rows<ProofRow<"links">>(1).map((row) =>
      ({ ...row, subject: historicalText(row.subject), body: historicalText(row.body) })),
    transport: rows<ProofRow<"transport">>(2),
    transportReceipts: rows<ProofRow<"transportReceipts">>(3).map((row) =>
      ({ ...row, reference: historicalText(row.reference), evidence: historicalText(row.evidence) })),
    answers,
    withdrawals: rows<Native<ProofRow<"withdrawals">, "request">>(5).map(({ request, ...row }) => ({ ...row, request: parsed(request) })),
    sources,
    transcripts: rows<Native<ProofRow<"transcripts">, "segments">>(7).map(({ segments, ...row }) => ({ ...row, segments: parsed(segments) })),
    revisions: rows<Native<ProofRow<"revisions">, "material">>(8).map(({ material, ...row }) => ({ ...row, material: parsed(material) })),
    reviews: rows<Native<ProofRow<"reviews">, "terms" | "material">>(9).map(({ terms, material, ...row }) =>
      ({ ...row, terms: parsed(terms), material: parsed(material) })),
    grants: rows<Native<ProofRow<"grants">, "evidence">>(10).map(({ evidence, ...row }) => ({ ...row, evidence: parsed(evidence) })),
  };
}
