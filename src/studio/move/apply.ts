import { collectorSaysNo } from "../import-consent.ts";
import { blobKey, type HeldFile, type ImportFile } from "./files.ts";
import { asset, type PermissionEvidence, type SourceAsset } from "./model.ts";
import { buildPreview } from "./preview.ts";
import { canonical, compare, invalid, MoveError, unique } from "./value.ts";

export interface ImportState {
  revision: string;
  source: SourceAsset;
  permissions: readonly PermissionEvidence[];
}

export interface ImportWrite {
  expectedRevision: string | null;
  source: SourceAsset;
  appendEvidence: readonly PermissionEvidence[];
  files: readonly ImportFile[];
  /** The record this row would be without the ID it was given. Check erasure under both. */
  rowAssetId?: string;
}

export interface ImportCallbacks {
  readImport(assetId: string): Promise<ImportState | null>;
  writePrivateImport(change: ImportWrite): Promise<"written" | "conflict" | "erased">;
}

type Receipt = {
  assetId: string;
  status: "applied" | "unchanged" | "reconciled";
  originalSha256?: string;
  mediaPending: boolean;
  evidenceAdded?: number;
} | {
  assetId: string;
  status: "conflict" | "read-failed" | "uncertain";
  field?: string;
};

function same<T>(before: T | undefined, after: T | undefined, field: string): T | undefined {
  if (before !== undefined && after !== undefined && canonical(before) !== canonical(after)) invalid(field);
  return before ?? after;
}

function union<T>(old: readonly T[], incoming: readonly T[], key: (item: T) => string, field: string): T[] {
  const byKey = new Map(old.map((item) => [key(item), item]));
  for (const item of incoming) byKey.set(key(item), same(byKey.get(key(item)), item, field)!);
  return [...byKey.entries()].sort(([a], [b]) => compare(a, b)).map(([, item]) => item);
}

// A use changes: a page comes down. The newer dated look wins, and an older or undated one changes nothing.
function latestUses(old: SourceAsset["uses"], incoming: SourceAsset["uses"]): SourceAsset["uses"] {
  const known = new Map(old.map((use) => [use.id, use]));
  const newer = incoming.filter((use) => {
    const seen = known.get(use.id)?.observedAt;
    return !(seen && (!use.observedAt || use.observedAt < seen));
  });
  const replaced = new Set(newer.filter((use) => {
    const before = known.get(use.id);
    return before && use.observedAt && (!before.observedAt || use.observedAt > before.observedAt);
  }).map((use) => use.id));
  return union(old.filter((use) => !replaced.has(use.id)), newer, (use) => use.id, "source.use");
}

// Ratings and tags change in the old product. The later export wins, and the same values keep their first date.
function latestColumns(before: SourceAsset["otherColumns"], next: SourceAsset["otherColumns"]) {
  if (!before || !next) return before ?? next;
  return canonical(before.values) === canonical(next.values) || next.asOf < before.asOf ? before : next;
}

// A title, a company and a job describe the record, and people correct them. The later look wins.
// Who it is, what they said and what they agreed to never change this way.
function describing(before: SourceAsset, next: SourceAsset) {
  const known = before.describedAt;
  const later = !!next.describedAt && (!known || next.describedAt > known);
  const older = !!next.describedAt && !!known && next.describedAt < known;
  let changed = false;
  const pick = <T>(left: T | undefined, right: T | undefined, field: string) => {
    if (right === undefined || left === right || (older && left !== undefined)) return left;
    if (left !== undefined && !later) invalid(field);
    changed = true;
    return right;
  };
  const title = pick(before.title, next.title, "source.title");
  const company = pick(before.contributor?.company, next.contributor?.company, "source.contributor.company");
  const role = pick(before.contributor?.role, next.contributor?.role, "source.contributor.role");
  return { title, company, role, describedAt: changed && !older ? next.describedAt : known };
}

// Nobody knows which month 3/4/2026 is in, and a date still to come is a mistake. Neither says what came first.
function moment(value = ""): number {
  const at = /^\s*\d{1,2}\D\d{1,2}\D\d/.test(value) ? NaN : Date.parse(value);
  return at <= Date.now() ? at : NaN;
}

function mergeSource(before: SourceAsset, next: SourceAsset): SourceAsset {
  same(before.source, next.source, "source.identity");
  if (before.id !== next.id || before.kind !== next.kind || before.visibility !== "private") invalid("source.identity");
  const left = before.contributor;
  const right = next.contributor;
  const { title, company, role, describedAt } = describing(before, next);
  const contributor = left || right ? {
    name: same(left?.name, right?.name, "source.contributor.name"),
    email: same(left?.email, right?.email, "source.contributor.email"),
    company, role,
  } : undefined;
  const oldConsent = before.legacyConsent;
  const newConsent = next.legacyConsent;
  // Somebody who said yes can say no later, and the old product then exports only the no. It is taken over with its
  // own date. The other way is a conflict, as is a no that is known to be older, by its own date or its export's.
  const older = moment(next.describedAt) < moment(before.describedAt) || moment(newConsent?.date) < moment(oldConsent?.date);
  const nowNo = !older && !!oldConsent && collectorSaysNo(next) && !collectorSaysNo(before);
  // Words edited together with it do not hold the no back. Those that are here stay.
  const kept: typeof same = (known, sent, field) => nowNo ? known ?? sent : same(known, sent, field);
  const legacyConsent = nowNo ? {
    choice: newConsent!.choice, terms: newConsent!.terms ?? oldConsent.terms, date: newConsent!.date,
    evidence: newConsent!.evidence ?? oldConsent.evidence,
  } : oldConsent || newConsent ? {
    choice: same(oldConsent?.choice, newConsent?.choice, "source.consent.choice"),
    terms: same(oldConsent?.terms, newConsent?.terms, "source.consent.terms"),
    date: same(oldConsent?.date, newConsent?.date, "source.consent.date"),
    evidence: same(oldConsent?.evidence, newConsent?.evidence, "source.consent.evidence"),
  } : undefined;
  const media = before.media || next.media ? {
    paths: unique([...(before.media?.paths ?? []), ...(next.media?.paths ?? [])]),
    links: unique([...(before.media?.links ?? []), ...(next.media?.links ?? [])]),
    expectedSha256: same(before.media?.expectedSha256, next.media?.expectedSha256, "media.sha256"),
  } : undefined;
  if (before.original && next.original && blobKey(before.original) !== blobKey(next.original)) invalid("source.original");
  const original = before.original && next.original
    ? (compare(before.original.path, next.original.path) <= 0 ? before.original : next.original)
    : before.original ?? next.original;
  if (original && media?.expectedSha256 && original.sha256 !== media.expectedSha256) invalid("media.sha256");
  return asset({
    ...before, media, original, contributor, legacyConsent,
    title, describedAt,
    text: kept(before.text, next.text, "source.text"),
    sourceDate: kept(before.sourceDate, next.sourceDate, "source.date"),
    stepPosition: same(before.stepPosition, next.stepPosition, "source.step-position"),
    legacyLinks: unique([...before.legacyLinks, ...next.legacyLinks]),
    otherColumns: latestColumns(before.otherColumns, next.otherColumns),
    uses: latestUses(before.uses, next.uses),
    attachmentPaths: unique([...before.attachmentPaths, ...next.attachmentPaths]),
    attachments: union(before.attachments, next.attachments, (file) => file.path, "source.attachment"),
  }, "source");
}

const evidenceVersion = (entry: PermissionEvidence) => canonical([entry.id, entry.version]);
function plan(
  current: ImportState | null, source: SourceAsset, evidence: readonly PermissionEvidence[],
  files: Map<string, ImportFile>,
): ImportWrite | undefined {
  const merged = current ? mergeSource(current.source, source) : source;
  const knownEvidence = new Map(current?.permissions.map((record) => [evidenceVersion(record), record]));
  const appendEvidence = evidence.filter((record) => {
    const previous = knownEvidence.get(evidenceVersion(record));
    same(previous, record, "permissions.version");
    return !previous;
  });
  if (current && !appendEvidence.length && canonical(current.source) === canonical(merged)) return;
  const knownFiles = new Set([
    ...(current?.source.original ? [blobKey(current.source.original)] : []),
    ...(current?.source.attachments.map(blobKey) ?? []),
  ]);
  const refs = [...merged.attachments, ...(merged.original ? [merged.original] : [])];
  const required = unique(refs.map(blobKey)).filter((key) => !knownFiles.has(key));
  return {
    expectedRevision: current?.revision ?? null, source: merged, appendEvidence,
    files: required.map((key) => files.get(key) ?? invalid("source.file")),
  };
}

/** What an apply would do to a record that is already here. */
export function against(current: ImportState, source: SourceAsset, evidence: readonly PermissionEvidence[], files: Map<string, ImportFile>) {
  try {
    return plan(current, source, evidence, files) ? "changed" as const : "unchanged" as const;
  } catch (error) {
    if (!(error instanceof MoveError)) throw error;
    return { field: error.field };
  }
}

function success(status: "applied" | "unchanged" | "reconciled", source: SourceAsset, evidenceAdded?: number): Receipt {
  return {
    assetId: source.id, status, mediaPending: !!source.media && !source.original,
    ...(source.original && { originalSha256: source.original.sha256 }),
    ...(evidenceAdded !== undefined && { evidenceAdded }),
  };
}

async function write(
  source: SourceAsset, evidence: readonly PermissionEvidence[], files: Map<string, ImportFile>, store: ImportCallbacks,
  rowAssetId?: string,
): Promise<Receipt> {
  const assetId = source.id;
  for (let attempt = 0; attempt < 3; attempt++) {
    let current: ImportState | null;
    try {
      current = await store.readImport(assetId);
    } catch {
      return { assetId, status: "read-failed" };
    }
    let change: ImportWrite | undefined;
    try {
      change = plan(current, source, evidence, files);
    } catch (error) {
      if (!(error instanceof MoveError)) throw error;
      return { assetId, status: "conflict", field: error.field };
    }
    if (!change && current) return success("unchanged", current.source, 0);
    if (!change) throw new Error("import plan missing");

    try {
      const outcome = await store.writePrivateImport({ ...change, ...(rowAssetId && { rowAssetId }) });
      // Bringing the same export again must not bring back what someone had erased.
      if (outcome === "erased") return { assetId, status: "conflict", field: "source.erased" };
      if (outcome === "written") {
        return success("applied", change.source, change.appendEvidence.length);
      }
    } catch {
      // A failed acknowledgement can follow a successful commit. Read before any new attempt.
      try {
        const observed = await store.readImport(assetId);
        if (observed && !plan(observed, source, evidence, files)) return success("reconciled", observed.source);
      } catch {
        // An unreadable or contradictory result cannot confirm the write.
      }
      return { assetId, status: "uncertain" };
    }
  }
  return { assetId, status: "conflict", field: "source.revision" };
}

export async function apply(input: Record<string, unknown>, callbacks: ImportCallbacks, held?: ReadonlyMap<string, HeldFile>) {
  const batch = await buildPreview(input, held);
  const receipts: Receipt[] = [];
  for (const entry of batch.accepted) {
    receipts.push(await write(entry.source, entry.permissions.map(({ evidence }) => evidence), batch.files, callbacks,
      batch.rowAssetIds.get(entry.source.id)));
  }
  return { preview: batch.report, receipts };
}

// The same read/compare/write path handles first attempts and retries with refreshed inputs.
export { apply as reconcile };
