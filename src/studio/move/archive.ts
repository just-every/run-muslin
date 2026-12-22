import { base64Size } from "../library/input.ts";
import { blobKey, MAX_FILE_BATCH, portableFile, verifyFile } from "./files.ts";
import { historyText } from "./history-value.ts";
import { checkProof, orderProof, proofHistory, proofIngredients } from "./proof-history.ts";
import { asset, fileRef, MAX_FILES, permission } from "./model.ts";
import {
  canonical, compare, digest, id, integer, invalid, type Json, list, MoveError, object, oneOf, optional,
  type Read, sha256, shape, str, timestamp,
} from "./value.ts";

const FORMAT = "muslin-move/v1";
const MAX_RECORDS = 5000;

function json(limit: number): Read<Json> {
  return (value, field) => JSON.parse(canonical(value, field, limit)) as Json;
}

const details = json(128_000);

const version = shape({ id, version: integer(1) });
const timeRange = shape({ kind: oneOf("time"), assetId: id, sha256: digest, startMs: integer(0), endMs: integer(1) });
const textRange = shape({ kind: oneOf("text"), assetId: id, start: integer(0), end: integer(1) });
const wholeRange = shape({ kind: oneOf("whole"), assetId: id, sha256: digest });
const range = (value: unknown, field: string) => {
  const kind = object(value, field).kind;
  if (kind === "time") return timeRange(value, field);
  if (kind === "text") return textRange(value, field);
  return wholeRange(value, field);
};

const edit = shape({
  id, version: integer(1), ranges: list(range, 1000), files: list(fileRef, 100), document: json(512_000),
});
const event = shape({
  id, grant: version, sequence: integer(1), actor: id, at: timestamp,
  action: oneOf("recorded", "amended", "expired", "withdrawn", "reinstated", "corrected"), details: optional(details),
});
const destination = {
  id, destination: str(4096), edit: optional(version), assetIds: list(id, 100), grants: list(version, 100),
  observedAt: optional(timestamp), externalVersion: optional(id), details: optional(details),
};
const delivery = shape({
  ...destination, observedState: oneOf("prepared", "sent", "acknowledged", "failed", "uncertain", "unknown"),
  files: list(fileRef, 100), details: optional(json(4_000_000)),
});
const placement = shape({
  ...destination, deliveryId: optional(id), controller: optional(id),
  observedState: oneOf("live", "disabled", "expired", "withdrawn", "removed", "unconfirmed", "unknown"),
});

const removal = shape({ id, placementId: id, actor: id, at: timestamp, controller: optional(id), evidence: historyText(2000) });

const snapshot = shape({
  sources: list(asset, MAX_RECORDS), files: list(portableFile, MAX_FILES), edits: list(edit, MAX_RECORDS),
  permissions: list(permission, MAX_RECORDS), rightsHistory: list(event, MAX_RECORDS),
  deliveries: list(delivery, MAX_RECORDS), placements: list(placement, MAX_RECORDS),
  proof: optional(proofHistory), removals: optional(list(removal, MAX_RECORDS)),
});
export type ArchiveSnapshot = ReturnType<typeof snapshot>;
export interface PortableArchive {
  format: typeof FORMAT;
  sha256: string;
  snapshot: ArchiveSnapshot;
}

export interface RestoreCallbacks {
  writeHistoricalRestore(archive: PortableArchive): Promise<"restored" | "unchanged" | "conflict">;
}

const envelope = shape({ format: oneOf(FORMAT), sha256: digest, snapshot });
const versionKey = (record: { id: string; version: number }) => canonical([record.id, record.version]);

function index<T>(records: T[], key: (record: T) => string, field: string): Map<string, T> {
  const result = new Map<string, T>();
  for (const record of records) {
    const k = key(record);
    if (result.has(k)) invalid(field);
    result.set(k, record);
  }
  return result;
}

function validateRecords(data: ArchiveSnapshot) {
  const sources = index(data.sources, (record) => record.id, "sources.id");
  index(data.sources, (record) => canonical(record.source), "sources.source");
  const files = index(data.files, blobKey, "files.sha256");
  const permissions = index(data.permissions, versionKey, "permissions.version");
  const edits = index(data.edits, versionKey, "edits.version");
  const deliveries = index(data.deliveries, (record) => record.id, "deliveries.id");
  const placements = index(data.placements, (record) => record.id, "placements.id");
  index(data.removals ?? [], (record) => record.id, "removals.id");
  for (const record of data.removals ?? []) {
    if (!placements.has(record.placementId)) invalid("removals.placementId");
  }
  index(data.rightsHistory, (record) => record.id, "rightsHistory.id");
  index(data.rightsHistory, (record) => canonical([record.grant.id, record.sequence]), "rightsHistory.sequence");

  const checkFiles = (refs: ArchiveSnapshot["sources"][number]["attachments"], field: string) => {
    index(refs, (file) => file.path, field);
    if (refs.some((file) => !files.has(blobKey(file)))) invalid(field);
  };
  for (const source of data.sources) {
    checkFiles(source.attachments, "sources.attachments");
    if (source.attachments.some((file) => !source.attachmentPaths.includes(file.path))) invalid("sources.attachmentPaths");
    if (source.original) {
      checkFiles([source.original], "sources.original");
      if (source.media?.expectedSha256 && source.media.expectedSha256 !== source.original.sha256) invalid("sources.original");
    }
    if (source.source.stepId !== undefined && source.stepPosition === undefined) invalid("sources.stepPosition");
  }
  const permissionAssets = new Map<string, string>();
  for (const grant of data.permissions) {
    const previous = permissionAssets.get(grant.id);
    if (!sources.has(grant.assetId) || (previous !== undefined && previous !== grant.assetId)) invalid("permissions.assetId");
    permissionAssets.set(grant.id, grant.assetId);
    const { startsAt, endsAt } = grant.scope ?? {};
    if (startsAt && endsAt && startsAt >= endsAt) invalid("permissions.scope");
  }
  for (const record of data.rightsHistory) {
    if (!permissions.has(versionKey(record.grant))) invalid("rightsHistory.grant");
  }
  for (const record of data.edits) {
    checkFiles(record.files, "edits.files");
    for (const selection of record.ranges) {
      const source = sources.get(selection.assetId);
      if (!source) invalid("edits.ranges.assetId");
      if (selection.kind === "text") {
        if (!source.text || selection.end > source.text.length || selection.start >= selection.end) invalid("edits.ranges.text");
      } else {
        if (source.original?.sha256 !== selection.sha256) invalid("edits.ranges.sha256");
        if (selection.kind === "time" && selection.startMs >= selection.endMs) invalid("edits.ranges.time");
      }
    }
  }
  for (const record of [...data.deliveries, ...data.placements]) {
    if (record.edit && !edits.has(versionKey(record.edit))) invalid("destinations.edit");
    if (record.assetIds.some((assetId) => !sources.has(assetId))) invalid("destinations.assetIds");
    if (record.grants.some((grant) => !permissions.has(versionKey(grant)))) invalid("destinations.grants");
  }
  for (const record of data.deliveries) checkFiles(record.files, "deliveries.files");
  for (const record of data.placements) {
    if (record.deliveryId && !deliveries.has(record.deliveryId)) invalid("placements.deliveryId");
    if (!record.deliveryId && !record.edit && !record.assetIds.length) invalid("placements.source");
  }
  return data.proof ? checkProof(data.proof, files) : new Set<string>();
}

export function archiveIngredients(data: ArchiveSnapshot): string[] {
  return [...new Set([...data.sources.map((source) => source.id), ...(data.proof ? proofIngredients(data.proof) : [])])];
}

function order<T>(records: T[], key: (record: T) => string): T[] {
  return records.sort((a, b) => compare(key(a), key(b)));
}

async function check(data: ArchiveSnapshot): Promise<PortableArchive> {
  const ordered: ArchiveSnapshot = {
    sources: order(data.sources, (record) => record.id),
    files: order(data.files, blobKey),
    edits: data.edits.sort((a, b) => compare(a.id, b.id) || a.version - b.version),
    permissions: data.permissions.sort((a, b) => compare(a.id, b.id) || a.version - b.version),
    rightsHistory: data.rightsHistory.sort((a, b) => compare(a.grant.id, b.grant.id) || a.sequence - b.sequence),
    deliveries: order(data.deliveries, (record) => record.id),
    placements: order(data.placements, (record) => record.id),
    ...(data.proof && { proof: orderProof(data.proof) }),
    ...(data.removals && { removals: order(data.removals, (record) => record.id) }),
  };
  const recordings = validateRecords(ordered);
  const fileManifest = ordered.files.map(({ sha256, mimeType, base64 }) => ({ sha256, mimeType, bytes: base64Size(base64) }));
  if (fileManifest.reduce((total, file) => total + file.bytes, 0) > MAX_FILE_BATCH) invalid("snapshot.files");
  const manifest = canonical({ format: FORMAT, snapshot: { ...ordered, files: fileManifest } }, "snapshot.metadata");
  for (const [index, file] of ordered.files.entries()) {
    await verifyFile(file, `snapshot.files[${index}]`, recordings.has(blobKey(file)));
  }
  return { format: FORMAT, sha256: await sha256(manifest), snapshot: ordered };
}

function archiveError(error: unknown): never {
  if (error instanceof MoveError) throw new MoveError("invalid-archive", error.field);
  throw error;
}

export async function exportArchive(records: ArchiveSnapshot): Promise<PortableArchive> {
  try {
    return await check(snapshot(records, "snapshot"));
  } catch (error) {
    return archiveError(error);
  }
}

export async function verifyArchive(input: unknown, expectedSha256: string): Promise<PortableArchive> {
  try {
    const expected = digest(expectedSha256, "expectedSha256");
    const parsed = envelope(input, "archive");
    if (parsed.sha256 !== expected) invalid("archive.sha256");
    const verified = await check(parsed.snapshot);
    if (verified.sha256 !== expected) invalid("archive.sha256");
    return verified;
  } catch (error) {
    return archiveError(error);
  }
}

export async function restoreArchive(input: unknown, expectedSha256: string, callbacks: RestoreCallbacks) {
  const verified = await verifyArchive(input, expectedSha256);
  const status = await callbacks.writeHistoricalRestore(verified);
  return { sha256: verified.sha256, status };
}
