import { trace, type Cut, type Placement } from "../cuts.ts";
import type { DeliveryEvent, DeliveryRecord } from "../delivery/types.ts";
import { Refusal, type Store } from "../store.ts";
import type { ArchiveSnapshot } from "./archive.ts";
import { historicalJson, historicalText } from "./history-value.ts";

type Removal = { placementId: string; evidence: string; controller?: string };

const handoffState = {
  prepared: "prepared", unknown: "uncertain", absent: "failed", acknowledged: "acknowledged", placed: "acknowledged",
} as const;

export async function readDestinations(
  store: Store, cuts: Map<string, Cut>, ours: (assetIds: string[]) => boolean, permissions: ReadonlyMap<string, unknown>,
) {
  // A permission without its evidence is not in the archive. The details still name it.
  const grants = (ids: string[]) => [...new Set(ids)].filter((id) => permissions.has(id)).map((id) => ({ id, version: 1 }));
  const [placements, removals, ledger] = await Promise.all([
    trace(store),
    store.all<Removal>("removal"),
    store.db.batch<{ id: string; body: string; cut_id: string; sequence: number }>([
      store.db.prepare("SELECT id, body, cut_id FROM studio_delivery ORDER BY id"),
      store.db.prepare(`SELECT id, body, row_number() OVER (PARTITION BY id ORDER BY rowid) AS sequence
        FROM studio_delivery_events ORDER BY id, sequence`),
    ]),
  ]);
  const deliveries: ArchiveSnapshot["deliveries"] = [];
  const destinations: ArchiveSnapshot["placements"] = [];
  const events = new Map<string, (DeliveryEvent & { sequence: number })[]>();
  for (const row of ledger[1].results) {
    const current = events.get(row.id) ?? [];
    current.push({ ...JSON.parse(row.body) as DeliveryEvent, sequence: row.sequence });
    events.set(row.id, current);
  }

  for (const row of ledger[0].results) {
    const record = JSON.parse(row.body) as DeliveryRecord;
    const { manifest, permission, destination, handoff, removal } = record;
    const cut = cuts.get(row.cut_id);
    if (!cut || row.id !== manifest.deliveryId || row.cut_id !== manifest.revisionId) {
      throw new Refusal("Delivery history is missing its exact output", 409);
    }
    if (!ours(cut.use.assetIds)) continue;
    const at = handoff.receipt?.observedAt;
    const externalVersion = handoff.receipt?.placement?.version;
    const bindings = permission.bindings;
    const { id: destinationId } = manifest.destination;
    deliveries.push({
      id: row.id, destination: historicalText(destinationId), edit: { id: row.cut_id, version: 1 },
      assetIds: [...new Set([...cut.use.assetIds, ...bindings.map((binding) => binding.assetId)])],
      grants: grants([...cut.grantIds, ...bindings.map((binding) => binding.grantId)]),
      observedState: record.exportedAt !== null && handoff.status === "prepared" ? "sent" : handoffState[handoff.status],
      observedAt: at ?? new Date(record.exportedAt ?? record.preparedAt).toISOString(),
      externalVersion,
      files: manifest.files.map(({ name, sha256, type }) => ({ path: name, sha256, mimeType: type })),
      details: historicalJson({
        manifest, manifestSha256: record.manifestSha256, recipientId: record.recipientId,
        controller: destination && { id: destination.controllerId, mode: destination.mode },
        permission, preparedAt: record.preparedAt, exportedAt: record.exportedAt, issue: record.issue,
        handoff, removal, events: events.get(row.id) ?? [],
      }),
    });
  }
  const theirs = new Set<string>();
  for (const p of placements) {
    if (!ours(p.use.assetIds)) {
      theirs.add(p.id);
      continue;
    }
    const { url: _liveUrl, ...observed } = p;
    destinations.push({
      id: p.id, destination: historicalText(p.destination), controller: p.controller, edit: { id: p.cutId, version: 1 },
      deliveryId: p.deliveryId, assetIds: p.use.assetIds, grants: grants(p.grantIds),
      observedState: placementState(p),
      observedAt: p.receipt?.observedAt,
      externalVersion: p.receipt?.placement?.version,
      details: historicalJson(observed),
    });
  }
  const confirmed = removals.filter((record) => !theirs.has(record.placementId));
  return {
    deliveries, placements: destinations,
    ...(confirmed.length && { removals: confirmed.map(({ id, actor, createdAt, placementId, controller, evidence }) => ({
      id, placementId, actor, at: createdAt, controller, evidence: historicalText(evidence),
    })) }),
  };
}

function placementState(
  placement: Placement & { status: string; receipt?: DeliveryRecord["handoff"]["receipt"] | null },
): ArchiveSnapshot["placements"][number]["observedState"] {
  switch (placement.status) {
    case "available": return placement.kind === "managed" ? "live" : "unconfirmed";
    // A controller can report "placed" on upload. Only readback also sets the handoff status.
    case "placed": return placement.receipt?.status === "placed" ? "live" : "unconfirmed";
    case "blocked": return "disabled";
    case "removed": return "removed";
    // "delivered" covers both issued downloads and manually logged addresses. Neither proves publication.
    default: return "unconfirmed";
  }
}
