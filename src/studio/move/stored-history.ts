import { agentAdmission } from "../agent/native.ts";
import { field, hash, Refusal, type Input, type Store } from "../store.ts";
import { archiveIngredients, exportArchive, restoreArchive, verifyArchive, type PortableArchive } from "./archive.ts";
import { studioSnapshot } from "./studio-snapshot.ts";

const encode = (archive: PortableArchive) => new TextEncoder().encode(JSON.stringify(archive));

async function checkErasure(store: Store, ingredients: string[]) {
  if (!ingredients.length) return;
  const fence = await store.db.withSession("first-primary").prepare(
    "SELECT 1 FROM json_each(?) i JOIN studio_erased e ON i.value = e.asset_id LIMIT 1",
  ).bind(JSON.stringify(ingredients)).first();
  if (fence) throw new Refusal("Archive contains an erased source or contribution", 409);
}

async function existingHistory(store: Store, id: string) {
  return store.db.withSession("first-primary").prepare("SELECT actor FROM studio_records WHERE kind='history' AND id=?")
    .bind(id).first<{ actor: string }>();
}

async function readHistory(store: Store, id: string): Promise<PortableArchive> {
  const record = await store.get<{ sha256: string; digest?: string }>("history", id);
  if (record.actor !== store.actor) throw new Refusal("Archive reference unavailable", 403);
  // Earlier restores stored the manifest digest as their only checksum.
  const bytes = record.digest
    ? await store.bytes(id, record.digest)
    : await new Blob((await store.db.prepare("SELECT data FROM studio_outputs WHERE cut_id=? ORDER BY part")
      .bind(id).raw<[ArrayBuffer]>()).map(([part]) => new Uint8Array(part))).arrayBuffer();
  if (!bytes.byteLength) throw new Refusal("Historical archive is unavailable", 410);
  return verifyArchive(JSON.parse(new TextDecoder().decode(bytes)), record.sha256);
}

export async function exportHistory(store: Store, input: Input) {
  let archive: PortableArchive;
  if (input.historyId !== undefined) {
    archive = await readHistory(store, field(input, "historyId"));
  } else {
    const current = await studioSnapshot(store);
    const hasLiveData = Object.values(current).some((value) => !Array.isArray(value) || value.length);
    const history = hasLiveData ? [] : (await store.db.prepare(
      "SELECT id FROM studio_records WHERE kind='history' AND actor=? LIMIT 2",
    ).bind(store.actor).all<{ id: string }>()).results;
    if (history.length > 1) throw new Refusal("Choose a historyId from a restore receipt to export history", 409);
    archive = history.length === 1 ? await readHistory(store, history[0].id) : await exportArchive(current);
  }
  const ingredients = archiveIngredients(archive.snapshot);
  await checkErasure(store, ingredients);
  if (!agentAdmission(input)) return archive;
  const bytes = encode(archive), digest = await hash(bytes);
  // Nothing changed since an earlier export. That one is the answer, so asking often stores nothing more.
  const same = await store.db.prepare(`SELECT id FROM studio_records WHERE kind='export' AND actor=? AND json_extract(body,'$.sha256')=? AND json_extract(body,'$.digest')=?
    AND EXISTS(SELECT 1 FROM studio_outputs WHERE cut_id=studio_records.id) LIMIT 1`).bind(store.actor, archive.sha256, digest).first<{ id: string }>();
  if (same) return { archiveId: same.id, sha256: archive.sha256, bytes: bytes.length };
  try {
    const record = await store.save("export", { sha256: archive.sha256, digest }, ingredients, bytes);
    return { archiveId: record.id, sha256: archive.sha256, bytes: bytes.length };
  } catch (error) {
    await checkErasure(store, ingredients);
    throw error;
  }
}

export async function restoreHistory(store: Store, input: Input) {
  const expected = field(input, "sha256");
  let portable = input.archive;
  if (input.archiveId !== undefined) {
    const record = await store.get<{ sha256: string; digest: string }>("export", field(input, "archiveId"));
    if (record.actor !== store.actor || record.sha256 !== expected) throw new Refusal("Archive reference unavailable", 403);
    portable = JSON.parse(new TextDecoder().decode(await store.bytes(record.id, record.digest)));
  }
  const result = await restoreArchive(portable, expected, {
    async writeHistoricalRestore(archive) {
      const id = "history_" + archive.sha256;
      const ingredients = archiveIngredients(archive.snapshot);
      await checkErasure(store, ingredients);
      const prior = await existingHistory(store, id);
      if (prior) return prior.actor === store.actor ? "unchanged" : "conflict";
      const bytes = encode(archive);
      try {
        await store.save("history", { sha256: archive.sha256, bytes: bytes.length, digest: await hash(bytes) }, ingredients, bytes, id);
        return "restored";
      } catch (error) {
        // A retry can win the race or D1 can lose the reply after committing the batch.
        const committed = await existingHistory(store, id);
        if (committed) return committed.actor === store.actor ? "unchanged" : "conflict";
        await checkErasure(store, ingredients);
        throw error;
      }
    },
  });
  return { ...result, ...(result.status !== "conflict" && { historyId: "history_" + result.sha256 }) };
}

// Historical results have no live handles, reusable links or authority.
export async function searchHistory(store: Store, input: Input) {
  if (!input.historyId) {
    const history = await store.db.prepare("SELECT id,created_at AS restoredAt,json_extract(body,'$.sha256') AS sha256 FROM studio_records WHERE kind='history' AND actor=? ORDER BY created_at DESC,rowid DESC")
      .bind(store.actor).all();
    return { history: history.results };
  }
  const archive = await readHistory(store, field(input, "historyId"));
  await checkErasure(store, archiveIngredients(archive.snapshot));
  const query = input.query ? field(input, "query", 180).toLowerCase() : "";
  const matches: { kind: string; reference: string; summary: string }[] = [];
  const agent = agentAdmission(input);
  const { files: _files, proof, ...records } = archive.snapshot;
  for (const [kind, rows] of Object.entries({ ...records, ...proof })) {
    for (const row of rows as Record<string, unknown>[]) {
      const reference = String(row.id ?? row.requestId ?? row.sourceId ?? row.attemptId ?? row.answerId);
      const summary = [row.title ?? row.destination ?? row.action ?? row.outcome ?? row.state, row.observedState,
        row.controller, row.deliveryId, row.at ?? row.observedAt].filter(Boolean).join(" · ");
      // Search the same projection the agent can see. Even a hit count or a
      // snippet around a match must not reveal private text in a nested record.
      const text = agent ? JSON.stringify({ kind, reference, summary }) : JSON.stringify(row);
      const index = text.toLowerCase().indexOf(query);
      if (index < 0) continue;
      matches.push({ kind, reference, summary: summary || (agent ? kind : text.slice(Math.max(0, index - 30), index + 180)) });
    }
  }
  const offset = Number(input.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Refusal("Invalid history offset");
  return { sha256: archive.sha256, total: matches.length, matches: matches.slice(offset, offset + 20) };
}
