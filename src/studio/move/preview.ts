import { base64Size } from "../library/input.ts";
import { blobKey, fileInput, type HeldFile, type ImportFile, MAX_FILE_BATCH, reference, verifyFile } from "./files.ts";
import { matchesMedia } from "./media.ts";
import { type FileRef, MAX_ITEMS, type PermissionEvidence, type Product, proofProduct, type SourceAsset } from "./model.ts";
import { type CsvRow, csvItem, envelope, type Item, item, link, linkExpiry, readCsv, referenceUrl } from "./readers.ts";
import { assetIdOf, rowIdentity } from "./identity.ts";
import { canonical, compare, invalid, MoveError, object, path, sha256, unique } from "./value.ts";

type Location = { row?: number; item?: number; step?: number; file?: number };
type FileResult =
  | ({ status: "accepted" | "duplicate"; index: number } & FileRef)
  | { status: "rejected"; index: number; field: string; path?: string };

export type EvidenceStatus = "documented" | "incomplete" | "expired" | "not-started" |
  "declined" | "withdrawn" | "unknown" | "unmatched-source";
type SourceResult = {
  location: Location;
  source: SourceAsset;
  status: "ready" | "reference" | "missing-media" | "duplicate";
  reusable: boolean;
  issues: string[];
  permissions: { evidence: PermissionEvidence; status: EvidenceStatus }[];
};
type Rejected = { location: Location; status: "rejected"; field: string; sourceId?: string };
type Result = SourceResult | Rejected;
type Batch = ReturnType<typeof envelope>;

async function readFiles(inputs: unknown[], held: ReadonlyMap<string, HeldFile>) {
  const paths = new Map<string, ImportFile>();
  const files = new Map<string, ImportFile>();
  const report: FileResult[] = [];
  const conflicts = new Set<string>();
  const add = (index: number, name: string, blob: ImportFile) => {
    const previous = paths.get(name);
    if (previous && (previous.sha256 !== blob.sha256 || previous.mimeType !== blob.mimeType)) conflicts.add(name);
    if (!previous) paths.set(name, blob);
    report.push({ index, status: previous ? "duplicate" : "accepted", ...reference(name, blob) });
  };
  let total = 0;
  for (const [i, raw] of inputs.entries()) {
    const index = i + 1;
    const field = `files[${i}]`;
    let name: string | undefined;
    try {
      name = path(object(raw, field).path, `${field}.path`);
      const input = fileInput(raw, field);
      total += Math.max(0, base64Size(input.base64));
      if (total > MAX_FILE_BATCH) invalid("files");
      add(index, name, await verifyFile(input, field));
    } catch (error) {
      if (!(error instanceof MoveError) || error.field === "files") throw error;
      if (name) conflicts.add(name);
      report.push({ index, ...(name && { path: name }), status: "rejected", field: error.field });
    }
  }
  for (const [name, file] of held) {
    const index = report.length + 1;
    if (matchesMedia(file.stored.bytes, file.mimeType)) add(index, name, file);
    else report.push({ index, path: name, status: "rejected", field: `${name}.mimeType` });
  }
  const results = report.map((entry): FileResult => {
    if (entry.status === "rejected") return entry;
    if (conflicts.has(entry.path)) {
      paths.delete(entry.path);
      return { index: entry.index, path: entry.path, status: "rejected", field: "files.path-conflict" };
    }
    const blob = paths.get(entry.path)!;
    const key = blobKey(blob);
    if (!files.has(key)) files.set(key, blob);
    return entry;
  });
  return { paths, files, results };
}

function supportedOriginal(product: Product, file: ImportFile): boolean {
  const type = file.mimeType;
  if (product === "screen-studio") return type === "video/mp4";
  if (product === "canva" || product === "arcade" || product === "supademo") {
    return type.startsWith("image/") || type.startsWith("video/");
  }
  if (proofProduct(product)) return /^(video|audio)\//.test(type) || type === "text/plain";
  return type !== "application/pdf";
}

export function evidenceStatus(entry: PermissionEvidence, source: SourceAsset, asOf: string): EvidenceStatus {
  if (entry.decision !== "allowed") return entry.decision;
  if (entry.subject === "text") {
    if (!source.text || entry.sourceSha256) return "unmatched-source";
  } else if (entry.sourceSha256) {
    if (entry.sourceSha256 !== source.original?.sha256) return "unmatched-source";
  } else if (entry.subject === "original" || source.media || !source.text) {
    return "incomplete";
  }
  if (entry.evidencePath && !source.attachments.some((file) => file.path === entry.evidencePath)) return "incomplete";
  if (!entry.authority || !entry.terms || !entry.recordedAt || !(entry.reference || entry.evidencePath)) return "incomplete";
  if (entry.recordedAt > asOf) return "not-started";
  const scope = entry.scope;
  if (entry.action === "publication" && (!scope?.publisher || !scope.channel || !scope.purpose || !scope.audience ||
      !scope.territory || !scope.edits || scope.attribution === undefined || scope.disclosure === undefined ||
      scope.startsAt === undefined || scope.endsAt === undefined)) return "incomplete";
  if (scope?.startsAt && scope.startsAt > asOf) return "not-started";
  if (scope?.endsAt && scope.endsAt <= asOf) return "expired";
  return "documented";
}

type Source = Item & { sourceId: string };
type Content = Omit<Source, "csvRow" | "steps">;
async function sourceResult(
  batch: Batch, value: Content, location: Location, paths: Map<string, ImportFile>,
  stepParent?: { id: string; position: number; legacyUrl?: string }, others: CsvRow["others"] = [],
): Promise<SourceResult> {
  const sourceKey = {
    product: batch.product, sourceSet: batch.sourceSet, sourceId: stepParent?.id ?? value.sourceId,
    ...(stepParent && { stepId: value.sourceId }),
  };
  const id = await assetIdOf(sourceKey);
  const { media, title, text, contributor, sourceDate, legacyConsent } = value;
  // The company can vouch for its own files, never for what a customer said or signed.
  if (batch.origin === "company" && (contributor || legacyConsent)) invalid("origin");
  const issues: string[] = [];
  const mediaUrl = media?.url ? link(media.url, "media.url") : undefined;
  const links = mediaUrl ? [referenceUrl(mediaUrl)] : [];
  const expiry = media?.expiresAt ? Date.parse(media.expiresAt) : mediaUrl && linkExpiry(mediaUrl);
  if (expiry !== undefined && expiry <= Date.parse(batch.asOf)) issues.push("expired-media-link");
  const file = media?.path ? paths.get(media.path) : undefined;
  if (file && !supportedOriginal(batch.product, file)) invalid("media.mimeType");
  if (file && media?.sha256 && file.sha256 !== media.sha256) invalid("media.sha256");
  const original = file && media?.path ? reference(media.path, file) : undefined;
  if (media && !original) issues.push("missing-media");
  const legacyLinks = unique([value.legacyUrl, stepParent?.legacyUrl].flatMap((url) =>
    url ? [referenceUrl(link(url, "legacyUrl"))] : []));
  const kind = proofProduct(batch.product) ? "proof" : "creative";
  const attachmentPaths = unique([...(value.attachments ?? []), ...(value.permissions ?? []).flatMap((entry) =>
    entry.evidencePath ? [entry.evidencePath] : [])]);
  const attachments = attachmentPaths.flatMap((name) => {
    const attachment = paths.get(name);
    if (!attachment) {
      issues.push(`missing-attachment:${name}`);
      return [];
    }
    return [reference(name, attachment)];
  });
  if (attachmentPaths.length > 100) invalid("attachments");
  const uses = [...(value.uses ?? [])].sort((a, b) => compare(a.id, b.id));
  if (new Set(uses.map((use) => use.id)).size !== uses.length) invalid("uses");
  const source: SourceAsset = {
    id, source: sourceKey, kind, visibility: "private", legacyLinks, uses, attachmentPaths, attachments,
    ...(title !== undefined && { title }), ...(text !== undefined && { text }),
    ...(contributor && Object.keys(contributor).length > 0 && { contributor }),
    ...((title ?? contributor?.company ?? contributor?.role) !== undefined && { describedAt: batch.asOf }),
    ...(sourceDate !== undefined && { sourceDate }), ...(legacyConsent && Object.keys(legacyConsent).length > 0 && { legacyConsent }),
    ...(stepParent && { stepPosition: stepParent.position }),
    ...(others.length && { otherColumns: { asOf: batch.asOf, values: others } }),
    ...(media && { media: {
      paths: media.path ? [media.path] : [], links, ...(media.sha256 && { expectedSha256: media.sha256 }),
    } }),
    ...(original && { original }),
  };
  if (!media && !text && !legacyLinks.length && !attachmentPaths.length && !uses.length && !value.permissions?.length) {
    invalid("source.content");
  }

  const permissions: SourceResult["permissions"] = [];
  const latest = new Map<string, SourceResult["permissions"][number]>();
  const versions = new Set<string>();
  for (const entry of value.permissions ?? []) {
    const { startsAt, endsAt } = entry.scope ?? {};
    if (startsAt && endsAt && startsAt >= endsAt) invalid("permissions.scope");
    const evidence = { ...entry, assetId: id, id: `evidence_${await sha256(canonical([id, entry.sourceId]))}` };
    const version = canonical([evidence.id, evidence.version]);
    if (versions.has(version)) invalid("permissions.version");
    versions.add(version);
    const result = { evidence, status: evidenceStatus(evidence, source, batch.asOf) };
    permissions.push(result);
    const previous = latest.get(evidence.id);
    if (!previous || previous.evidence.version < evidence.version) latest.set(evidence.id, result);
  }
  if (![...latest.values()].some(({ evidence, status }) => evidence.action === "publication" && status === "documented")) {
    issues.push("publication-terms-unresolved");
  }
  permissions.sort((a, b) => compare(a.evidence.id, b.evidence.id) || a.evidence.version - b.evidence.version);

  switch (batch.product) {
    case "screen-studio": issues.push("editable-project-not-exported"); break;
    case "canva": issues.push("design-history-not-exported"); break;
    case "arcade":
    case "supademo": issues.push("interaction-history-not-exported"); break;
  }
  const reusable = !!original || !!text;
  return {
    location, source, reusable, issues, permissions,
    status: media && !original ? "missing-media" : reusable ? "ready" : "reference",
  };
}

function instances(value: Source, location: Location, product: Product) {
  const parent = { value, location, stepParent: undefined as { id: string; position: number; legacyUrl?: string } | undefined };
  if (!value.steps?.length) return [parent];
  if (product !== "arcade" && product !== "supademo") invalid("items.steps");
  const positions = value.steps.map((step, index) => step.position ?? index + 1);
  if (new Set(positions).size !== positions.length) invalid("items.steps.position");
  const steps = value.steps.map((step, index) => ({
    value: { ...(value.title !== undefined && { title: value.title }), ...step }, location: { ...location, step: index + 1 },
    stepParent: { id: value.sourceId, position: positions[index]!, ...(value.legacyUrl && { legacyUrl: value.legacyUrl }) },
  }));
  return value.media || value.text || value.attachments?.length || value.uses?.length || value.permissions?.length
    ? [parent, ...steps]
    : steps;
}

function duplicateSources(entries: Result[]): Result[] {
  const first = new Map<string, string>();
  const duplicates = new Set<number>();
  const conflicts = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    if (entry.status === "rejected") continue;
    // A quote sent twice is one quote, also when its rating or tags were changed in between. The first row's stay.
    const { otherColumns: _others, ...source } = entry.source;
    const fingerprint = canonical({ source, permissions: entry.permissions, issues: entry.issues });
    const key = entry.source.id;
    const prior = first.get(key);
    if (!prior) first.set(key, fingerprint);
    else if (prior === fingerprint) duplicates.add(index);
    else conflicts.add(key);
  }
  return entries.map((entry, index) => {
    if (entry.status === "rejected") return entry;
    if (conflicts.has(entry.source.id)) {
      return { location: entry.location, sourceId: entry.source.source.sourceId, status: "rejected", field: "source.conflicting-id" };
    }
    if (duplicates.has(index)) return { ...entry, status: "duplicate", reusable: false };
    return entry;
  });
}

export async function buildPreview(input: Record<string, unknown>, held: ReadonlyMap<string, HeldFile> = new Map()) {
  const batch = envelope(input, "input");
  if (!batch.csv && batch.columns) invalid("columns");
  if (batch.origin === "company" && proofProduct(batch.product)) invalid("origin");
  if (batch.origin === "company" && !batch.rightsRef) invalid("rightsRef");
  const { rows, unreadColumns, hasIds } = batch.csv ? readCsv(batch.csv, batch.product, batch.columns)
    : { rows: [], unreadColumns: undefined, hasIds: true };
  const { paths, files, results: fileResults } = await readFiles(batch.files ?? [], held);
  const entries: Result[] = [];
  const supplements = new Map<string, { index: number; value: Item }>();
  const blocked = new Set<string>();
  const rowAssetIds = new Map<string, string>();
  let metadataSize = 0;
  let positions = 0;

  const add = async (item: Item, location: Location, rowId?: string, others?: CsvRow["others"]) => {
    const value = { ...item, sourceId: item.sourceId ?? rowId ?? invalid(location.row ? "csv.sourceId" : "items.sourceId") };
    for (const candidate of instances(value, location, batch.product)) {
      if (++positions > MAX_ITEMS) invalid("batch.sources");
      try {
        const result = await sourceResult(batch, candidate.value, candidate.location, paths, candidate.stepParent, others);
        metadataSize += canonical(result, "batch.metadata", 4_000_000 - metadataSize).length;
        entries.push(result);
        if (rowId && value.sourceId !== rowId) {
          rowAssetIds.set(result.source.id, await assetIdOf({ product: batch.product, sourceSet: batch.sourceSet, sourceId: rowId }));
        }
      } catch (error) {
        if (!(error instanceof MoveError) || error.field.startsWith("batch.")) throw error;
        entries.push({ location: candidate.location, sourceId: value.sourceId, status: "rejected", field: error.field });
      }
    }
  };

  for (const [i, raw] of (batch.items ?? []).entries()) {
    const index = i + 1;
    try {
      const value = item(raw, `items[${i}]`);
      if (!batch.csv) {
        if (value.csvRow !== undefined) invalid("items.csvRow");
        await add(value, { item: index });
        continue;
      }
      const key = value.csvRow === undefined ? `id:${value.sourceId}` : `row:${value.csvRow}`;
      if (supplements.has(key)) blocked.add(key);
      else supplements.set(key, { index, value });
      if (blocked.has(key)) invalid("items.csv-binding");
    } catch (error) {
      if (!(error instanceof MoveError) || error.field.startsWith("batch.")) throw error;
      entries.push({ location: { item: index }, status: "rejected", field: error.field });
    }
  }

  const used = new Set<string>();
  for (const [i, cell] of rows.entries()) {
    const row = i + 1;
    const rowKey = `row:${row}`;
    const idKey = `id:${cell?.("sourceId")?.trim() ?? ""}`;
    const byRow = supplements.get(rowKey);
    const byId = supplements.get(idKey);
    if (byRow) used.add(rowKey);
    if (byId) used.add(idKey);
    try {
      if (!cell) invalid("csv.row-width");
      if ((byRow && byId) || blocked.has(rowKey) || blocked.has(idKey)) invalid("items.csv-binding");
      const supplement = byRow ?? byId;
      const value = csvItem(cell, supplement?.value);
      await add(value, { row, ...(supplement && { item: supplement.index }) }, hasIds ? undefined : await rowIdentity(cell), cell.others);
    } catch (error) {
      if (!(error instanceof MoveError) || error.field.startsWith("batch.")) throw error;
      entries.push({ location: { row }, status: "rejected", field: error.field });
    }
  }

  for (const [key, supplement] of supplements) {
    if (!used.has(key)) {
      entries.push({ location: { item: supplement.index }, sourceId: supplement.value.sourceId,
        status: "rejected", field: "items.unmatched-csv" });
    }
  }
  if (!batch.csv && batch.items === undefined &&
      (batch.product === "screen-studio" || batch.product === "canva" || batch.product === "media-library")) {
    for (const entry of fileResults) {
      if (entry.status === "accepted") {
        await add({ sourceId: entry.path, media: { path: entry.path } }, { file: entry.index });
      }
    }
  }
  if (!batch.csv && !batch.items?.length && !fileResults.length) invalid("input.sources");
  if (!batch.csv && batch.items === undefined && (proofProduct(batch.product) || batch.product === "arcade" ||
      batch.product === "supademo")) invalid("input.items");

  const sources = duplicateSources(entries);
  const accepted = sources.filter((entry): entry is SourceResult =>
    entry.status !== "rejected" && entry.status !== "duplicate");
  return {
    accepted, files, rowAssetIds,
    report: {
      product: batch.product, sourceSet: batch.sourceSet, asOf: batch.asOf, origin: batch.origin ?? "unverified", files: fileResults, sources,
      ...(unreadColumns && { unreadColumns }),
      counts: {
        rows: rows.length, files: fileResults.length, items: batch.items?.length ?? 0,
        acceptedFiles: fileResults.filter((entry) => entry.status === "accepted").length,
        rejectedFiles: fileResults.filter((entry) => entry.status === "rejected").length,
        duplicateFiles: fileResults.filter((entry) => entry.status === "duplicate").length,
        acceptedSources: accepted.length, reusable: accepted.filter((entry) => entry.reusable).length,
        rejectedSources: sources.filter((entry) => entry.status === "rejected").length,
        duplicateSources: sources.filter((entry) => entry.status === "duplicate").length,
        missingMedia: accepted.filter((entry) => entry.status === "missing-media").length,
        expiredLinks: accepted.filter((entry) => entry.issues.includes("expired-media-link")).length,
        rightsGaps: accepted.filter((entry) => entry.issues.includes("publication-terms-unresolved")).length,
      },
    },
  };
}

export async function preview(input: Record<string, unknown>) {
  return (await buildPreview(input)).report;
}
