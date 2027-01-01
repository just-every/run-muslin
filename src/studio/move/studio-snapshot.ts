import type { Cut } from "../cuts.ts";
import { read, search } from "../library/index.ts";
import { permissions, type Restriction } from "../permissions.ts";
import type { Store } from "../store.ts";
import { type ArchiveSnapshot } from "./archive.ts";
import { ArchiveFiles, encode, importedBytes } from "./archive-bytes.ts";
import { readDestinations } from "./delivery-snapshot.ts";
import { historicalJson, historicalText } from "./history-value.ts";
import type { ImportState } from "./apply.ts";
import type { Mime } from "./model.ts";
import { readProofSnapshot } from "./proof-snapshot.ts";

// Other names the library takes for the same formats. An archive knows each by one.
const sameType: Record<string, Mime> = { "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "text/srt": "application/x-subrip" };

export async function studioSnapshot(store: Store): Promise<ArchiveSnapshot> {
  const data: ArchiveSnapshot = { sources: [], files: [], edits: [], permissions: [], rightsHistory: [], deliveries: [], placements: [] };
  const files = new ArchiveFiles();
  const imports = await store.db.prepare("SELECT body FROM studio_import").all<{ body: string }>();
  for (const row of imports.results) {
    const { source, permissions } = JSON.parse(row.body) as ImportState;
    data.sources.push(source);
    data.permissions.push(...permissions);
    for (const file of [...source.attachments, ...(source.original ? [source.original] : [])]) {
      if (!files.has(file)) files.add({ mimeType: file.mimeType, sha256: file.sha256, base64: await importedBytes(store, file.sha256) });
    }
  }
  // A contribution someone else asked for stays with them, and so does everything made from it.
  // An erased one is gone, though a copy elsewhere can still wait for its removal.
  const { results: theirs } = await store.db.prepare(`SELECT c.asset_id AS id FROM studio_custody_assets c
    LEFT JOIN proof_requests r ON r.id = c.request_id WHERE r.owner IS NOT ?
    UNION SELECT asset_id FROM studio_custody_erasure_assets`).bind(store.actor).all<{ id: string }>();
  const kept = new Set(theirs.map((asset) => asset.id));
  const ours = (assetIds: string[]) => !assetIds.some((id) => kept.has(id));
  for (const asset of await search(store.db)) {
    if (kept.has(asset.id)) continue;
    const file = { mimeType: sameType[asset.mime] ?? asset.mime as Mime, sha256: asset.digest };
    const { bytes } = await read(store.db, asset.id);
    if (!files.has(file)) files.add({ ...file, base64: encode(bytes) });
    const name = historicalText(asset.name);
    const filename = name.replace(/[\\:%?#/\x00-\x1f\x7f]/g, "_").trim();
    const originalPath = asset.id + "/" + (filename && filename !== "." && filename !== ".." ? filename : "original");
    data.sources.push({
      id: asset.id, source: { product: "media-library", sourceSet: "studio", sourceId: asset.id },
      kind: asset.source.startsWith("proof:") ? "proof" : "creative", visibility: "private", title: name,
      legacyLinks: [historicalText(asset.source)], uses: [], attachments: [], attachmentPaths: [], sourceDate: asset.capturedAt ?? asset.createdAt,
      original: { ...file, path: originalPath },
    });
  }

  const sequences = new Map<string, number>();
  const theirGrants = new Set<string>();
  for (const grant of await permissions(store)) {
    if (kept.has(grant.assetId)) {
      theirGrants.add(grant.id);
      continue;
    }
    data.permissions.push({
      id: grant.id, version: 1, assetId: grant.assetId, sourceId: grant.assetId, action: "publication",
      decision: grant.withdrawals?.some((event) => event.channel === "*") ? "withdrawn" : "allowed",
      terms: historicalText(grant.terms), reference: historicalText(grant.evidence), recordedAt: grant.recordedAt, subject: "original",
    });
    sequences.set(grant.id, 1);
    const { withdrawals: _withdrawals, ...recorded } = grant;
    data.rightsHistory.push({
      id: grant.id, grant: { id: grant.id, version: 1 }, sequence: 1, actor: grant.actor, at: grant.recordedAt,
      action: "recorded", details: historicalJson(recorded),
    });
  }
  for (const event of (await store.all<Restriction>("withdrawal")).reverse()) {
    if (theirGrants.has(event.grantId) || (event.assetId && kept.has(event.assetId))) continue;
    if (!sequences.has(event.grantId)) {
      // The permission no longer stands on its evidence, so only its withdrawal is left to tell.
      const { assetId } = event;
      if (!assetId || !data.sources.some((source) => source.id === assetId)) continue;
      data.permissions.push({ id: event.grantId, version: 1, assetId, sourceId: assetId, action: "publication", decision: "withdrawn", subject: "original" });
    }
    const sequence = (sequences.get(event.grantId) ?? 1) + 1;
    sequences.set(event.grantId, sequence);
    data.rightsHistory.push({
      id: event.id, grant: { id: event.grantId, version: 1 }, sequence, actor: event.actor, at: event.at,
      action: "withdrawn", details: historicalJson({ channel: event.channel, reason: event.reason }),
    });
  }

  const cuts = await store.all<Cut>("cut");
  for (const cut of cuts) {
    if (!ours(cut.use.assetIds)) continue;
    const movie = cut.mime === "video/mp4";
    const document = cut.mime?.startsWith("text/html");
    const jpeg = cut.mime === "image/jpeg";
    const mimeType = movie ? "video/mp4" : document ? "text/plain" : jpeg ? "image/jpeg" : "image/png";
    const file = { mimeType, sha256: cut.digest } as const;
    const bytes = await store.bytes(cut.id, cut.digest);
    if (!files.has(file)) files.add({ ...file, base64: encode(new Uint8Array(bytes)) });
    data.edits.push({
      id: cut.id, version: 1, files: [{ ...file, path: cut.id + (movie ? ".mp4" : document ? ".html" : jpeg ? ".jpg" : ".png") }],
      ranges: cut.use.assetIds.flatMap<ArchiveSnapshot["edits"][number]["ranges"][number]>((assetId) => {
        const sha256 = cut.sources?.[assetId] ?? cut.sourceDigest;
        const selected = cut.manifest?.uses.filter((use) => cut.manifest?.sources[use.source].revision === assetId && use.original);
        return selected?.length ? selected.map(({ original }) => ({ kind: "time", assetId, sha256, ...original! }))
          : [{ kind: "whole", assetId, sha256 }];
      }),
      document: historicalJson({ ...cut, brief: cut.briefId ? await store.get("brief", cut.briefId) : null, ...(cut.editId && { edit: await store.get("edit", cut.editId) }) }),
    });
  }
  const destinations = await readDestinations(store, new Map(cuts.map((cut) => [cut.id, cut])), ours, sequences);
  const proof = await readProofSnapshot(store, files);
  return { ...data, ...destinations, files: files.values(), ...(proof && { proof }) };
}
