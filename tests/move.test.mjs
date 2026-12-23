import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { executeAs } from "../src/studio/agent/native.ts";
import { ingest } from "../src/studio/library/index.ts";
import { bindProofMedia, participant, proof } from "../src/studio/proof/index.ts";
import { privateFiles } from "../src/studio/proof/private-files.ts";
import { Store } from "../src/studio/store.ts";
import { transfer } from "../src/studio/transfer.ts";
import { apply, exportArchive, preview, reconcile, restoreArchive } from "../src/studio/move/index.ts";

// A generated 16×16 black clip and a single-pixel PNG.
const MP4 = "AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAA1xtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACh3RyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAEAAAABAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAf9tZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAEAAAABAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAGqbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABanN0YmwAAADqc3RzZAAAAAAAAAABAAAA2m1wNHYAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAEAAQAEgAAABIAAAAAAAAAAETTGF2YzYxLjE5LjEwMSBtcGVnNAAAAAAAAAAAAAAAAAAY//8AAABgZXNkcwAAAAADgICATwABAASAgIBBIBEAAAAAAw1AAAAAwAWAgIAvAAABsAEAAAG1iRMAAAEAAAABIADEjYgAFQCEAhRjAAABskxhdmM2MS4xOS4xMDEGgICAAQIAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAMNQAAAAMAAAAAYc3R0cwAAAAAAAAABAAAAAgAAIAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAABEAAAAHAAAAFHN0Y28AAAAAAAAAAQAAA4gAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYxLjcuMTAzAAAACGZyZWUAAAAgbWRhdAAAAbMAEAcAAAG2FgUYI9t+AAABtl8CNw==";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";
const AS_OF = "2026-05-01T00:00:00Z";
const clip = { path: "media/demo.mp4", mimeType: "video/mp4", base64: MP4 };
const image = { path: "media/step.png", mimeType: "image/png", base64: PNG };
const sha = (base64) => createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex");
const clipSha = sha(MP4);
const redacted = "https://media.example.test/demo.mp4";

const request = (product, fields) => ({ product, sourceSet: "synthetic-export", asOf: AS_OF, ...fields });

function nativeStore() {
  const records = new Map();
  const files = new Map();
  let writes = 0;
  const callbacks = {
    async readImport(id) { return records.get(id) ?? null; },
    async writePrivateImport({ expectedRevision, source, appendEvidence, files: supplied }) {
      const prior = records.get(source.id);
      if ((prior?.revision ?? null) !== expectedRevision) return "conflict";
      const permissions = [...(prior?.permissions ?? []), ...appendEvidence];
      for (const file of supplied) files.set(`${file.mimeType}:${file.sha256}`, file);
      records.set(source.id, { revision: String(++writes), source, permissions });
      return "written";
    },
  };
  return { records, files, callbacks, get writes() { return writes; } };
}

const release = {
  sourceId: "release-r1", version: 1, action: "publication", decision: "allowed", authority: "Synthetic speaker",
  recordedAt: "2026-03-01T00:00:00Z", terms: "Use the original clip on the example website through December.",
  reference: "record:consent-1", sourceSha256: clipSha,
  scope: {
    publisher: "Example Company", channel: "website", purpose: "testimonial", audience: "public",
    territory: "US", edits: [], attribution: "Synthetic speaker", disclosure: "",
    startsAt: null, endsAt: "2026-12-31T00:00:00Z",
  },
};

test("reads creative exports and preserves step order, text, source URLs and reusable counts", async () => {
  const studio = await preview(request("screen-studio", { files: [clip] }));
  assert.equal(studio.counts.reusable, 1);
  assert.equal(studio.sources[0].source.original.sha256, clipSha);
  assert.ok(studio.sources[0].issues.includes("editable-project-not-exported"));

  const canva = await preview(request("canva", { files: [clip, image] }));
  assert.equal(canva.counts.reusable, 2);
  assert.ok(canva.sources.every(({ issues }) => issues.includes("design-history-not-exported")));

  for (const provider of ["arcade", "supademo"]) {
    const result = await preview(request(provider, {
      items: [{
        sourceId: "tour-5", legacyUrl: "https://tour.example.test/5", title: "An example tour",
        steps: [
          { sourceId: "intro", text: "Start here", media: { path: image.path } },
          { sourceId: "action", text: "Choose a project", media: { path: clip.path } },
        ],
      }],
      files: [image, clip],
    }));
    assert.deepEqual(result.sources.map(({ source }) => [source.source.stepId, source.stepPosition, source.text]), [
      ["intro", 1, "Start here"], ["action", 2, "Choose a project"],
    ]);
    assert.ok(result.sources.every(({ source, issues }) => source.legacyLinks.length === 1 &&
      issues.includes("interaction-history-not-exported")));
  }

  const library = await preview(request("media-library", { files: [image] }));
  assert.equal(library.sources[0].source.original.mimeType, "image/png");
});

test("validates media, rejects conflicting identities and keeps bad paths out of a write", async () => {
  const store = nativeStore();
  const corrupted = Buffer.from(PNG, "base64");
  corrupted[42] ^= 1;
  const out = await apply(request("media-library", {
    files: [image, image, { ...image, path: "../source.png" }, { ...image, path: clip.path, mimeType: "video/mp4" },
      { ...image, path: "bad-digest.png", sha256: clipSha },
      { ...image, path: "bad-crc.png", base64: corrupted.toString("base64") }],
    items: [
      { sourceId: "valid", media: { path: image.path } },
      { sourceId: "ambiguous", text: "One" }, { sourceId: "ambiguous", text: "Two" },
      { sourceId: "mismatch", media: { path: image.path, sha256: clipSha } },
    ],
  }), store.callbacks);
  assert.deepEqual(out.preview.files.map((file) => file.status), ["accepted", "duplicate", "rejected", "rejected", "rejected", "rejected"]);
  assert.equal(out.preview.counts.rejectedSources, 3);
  assert.equal(store.writes, 1);
  assert.deepEqual([...store.records.values()].map(({ source }) => source.source.sourceId), ["valid"]);
});

test("Senja quotes, duplicates and expired video links survive a partial batch and safe replay", async () => {
  const store = nativeStore();
  const line = 's-1,Ada,"Quoted ""words"", and\r\na second line.",video,' + redacted + "?Expires=1&Signature=synthetic";
  const batch = request("senja", {
    csv: "\uFEFFID,Name,Testimonial Text,Type,Video URL\r\n" + line + "\r\n" + line + "\r\n" +
      "s-2,Bob,A text response,text,\r\nwrong,width\r\n",
    items: [{ sourceId: "s-1", media: { path: clip.path, sha256: clipSha }, permissions: [release] }],
  });

  const first = await apply(batch, store.callbacks);
  assert.equal(first.preview.counts.rows, 4);
  assert.equal(first.preview.counts.duplicateSources, 1);
  assert.equal(first.preview.counts.rejectedSources, 1);
  assert.equal(first.preview.counts.missingMedia, 1);
  assert.equal(first.preview.counts.expiredLinks, 1);
  assert.equal(first.preview.sources[0].source.text, 'Quoted "words", and\r\na second line.');
  assert.deepEqual(first.preview.sources[0].source.media.links, [redacted]);
  assert.equal(first.preview.sources[0].permissions[0].status, "unmatched-source");
  assert.equal(first.receipts[0].mediaPending, true);
  assert.equal(store.writes, 2);

  const updated = request("senja", {
    items: [{ sourceId: "s-1", media: { path: clip.path, url: redacted + "?Expires=4102444800&Signature=synthetic" } }],
    files: [clip],
  });
  const replay = await reconcile(updated, store.callbacks);
  assert.equal(replay.receipts[0].status, "applied");
  assert.equal(replay.receipts[0].assetId, first.receipts[0].assetId);
  assert.equal(replay.receipts[0].originalSha256, clipSha);
  assert.equal(replay.receipts[0].mediaPending, false);
  assert.equal(store.records.size, 2);
  assert.equal(store.records.get(replay.receipts[0].assetId).permissions.length, 1);
  assert.equal((await reconcile(batch, store.callbacks)).receipts[0].status, "unchanged");
  assert.equal(store.writes, 3);

  const conflicting = await reconcile(request("senja", {
    items: [{ sourceId: "s-1", text: "Different words" }],
  }), store.callbacks);
  assert.equal(conflicting.receipts[0].status, "conflict");
  assert.equal(store.writes, 3);
});

test("Testimonial.to CSV keeps consent fields private and distinguishes exact supplied scope from approval", async () => {
  const result = await preview(request("testimonial.to", {
    csv: "Name,Testimonial Content,Consent to Publish,Consent Terms,Consent Date,Consent Evidence,Status\n" +
      "Ada,An example quote,Yes,Website only,2026-03-01,record:release,Approved\n" +
      "Bob,Another example quote,,,,,Verified",
    items: [{ csvRow: 1, sourceId: "stable-a", permissions: [{ ...release, sourceSha256: undefined }] },
      { csvRow: 2, sourceId: "stable-b" }],
  }));
  const [ada, bob] = result.sources;
  assert.equal(ada.source.source.sourceId, "stable-a");
  assert.equal(ada.source.legacyConsent.terms, "Website only");
  assert.equal(ada.source.legacyConsent.evidence, "record:release");
  assert.equal(ada.permissions[0].status, "documented");
  assert.equal(ada.permissions[0].evidence.scope.channel, "website");
  assert.equal(bob.source.visibility, "private");
  assert.deepEqual(bob.permissions, []);
  assert.ok(bob.issues.includes("publication-terms-unresolved"));
});

test("Vocal Video releases are attached and a lost acknowledgement is read back without a second write", async () => {
  const store = nativeStore();
  const note = { path: "release.txt", mimeType: "text/plain", base64: Buffer.from(release.terms).toString("base64") };
  const batch = request("vocal-video", {
    csv: "Export Key,Respondent Full Name,Raw Video URL,Custom Release\nvv-1,Synthetic speaker," + redacted + ",Agreed",
    columns: { sourceId: "Export Key" },
    items: [{ sourceId: "vv-1", media: { path: clip.path }, permissions: [{ ...release, evidencePath: note.path }] }],
    files: [clip, note],
  });
  const result = await apply(batch, {
    ...store.callbacks,
    async writePrivateImport(change) {
      await store.callbacks.writePrivateImport(change);
      throw new Error("synthetic transport interruption");
    },
  });
  assert.equal(result.preview.sources[0].permissions[0].status, "documented");
  assert.equal(result.receipts[0].status, "reconciled");
  assert.equal(store.writes, 1);
  assert.equal(store.files.size, 2);

  const company = await preview(request("company", {
    items: [{ sourceId: "draft", text: "Company-held quote", uses: [{
      id: "legacy-usage", destination: "https://case.example.test/1", observedState: "unknown",
    }] }],
  }));
  assert.equal(company.sources[0].source.uses[0].observedState, "unknown");
});

test("a collector's export without IDs keeps the same records when a later one arrives in another order", async () => {
  const store = nativeStore();
  const csv = await readFile(new URL("./move-in/senja-export.csv", import.meta.url), "utf8");
  const [header, ...rows] = csv.trimEnd().split(/\n(?=(?:[^"]*"[^"]*")*[^"]*$)/); // not inside a quote
  // Priyanka's row says website only, and the release evidence goes with it by its place in the file.
  const at = rows.findIndex((row) => row.startsWith("Priyanka")) + 1;
  const first = await apply(request("senja", { csv, items: [{ csvRow: at, permissions: [{ ...release, sourceSha256: undefined }] }] }), store.callbacks);
  assert.equal(first.preview.counts.rejectedSources, 1);
  assert.equal(first.preview.counts.missingMedia, 12);
  assert.ok(first.preview.unreadColumns.includes("ok_to_use"));
  const records = store.records.size;
  const later = await apply(request("senja", {
    csv: [header, "Edda,edda@customer.example,,,A new one.,5,2027-03-04T21:00:00+00:00,,text,true,,,,", ...rows.reverse()].join("\r\n"),
  }), store.callbacks);
  assert.deepEqual(later.receipts.map(({ status }) => status).filter((status) => status !== "unchanged"), ["applied"]);
  assert.equal(store.records.size, records + 1);
  // What the studio has no field for stays with the quote, and a later export brings its changes.
  const columns = () => Object.fromEntries([...store.records.values()].find(({ source }) => source.contributor.name === "Marguerite Oduya-Finch" && source.text)
    .source.otherColumns.values.map(({ column, value }) => [column, value]));
  assert.equal(columns().rating, "5");
  assert.equal(columns().tags, "drift, website");
  const retagged = { ...request("senja", { csv: csv.replace('"drift, website"', "drift") }), asOf: "2026-06-01T00:00:00Z" };
  assert.equal((await apply(retagged, store.callbacks)).receipts.filter(({ status }) => status === "applied").length, 1);
  assert.equal(columns().tags, "drift");
  assert.ok((await apply(request("senja", { csv }), store.callbacks)).receipts.every(({ status }) => status === "unchanged"));

  // Senja's own columns for a film: attachments for the first question, video_mp4_url for a later one. Such rows have no words.
  const films = await preview(request("senja", { csv: "customer_name,text,attachments,video_mp4_url\n" +
    `Ada,,"https://media.example.test/a.jpg, ${redacted}?Signature=synthetic",\nBob,,,${redacted}\nCy,Words,https://media.example.test/c.jpg,` }));
  assert.deepEqual(films.sources.map(({ status, source }) => [status, source.media?.links]), [["missing-media", [redacted]], ["missing-media", [redacted]], ["ready", undefined]]);
  assert.doesNotMatch(JSON.stringify(films), /synthetic"|Signature/);

  const other = await preview(request("testimonial.to", { csv: await readFile(new URL("./move-in/testimonial-to-export.csv", import.meta.url), "utf8") }));
  assert.equal(other.counts.acceptedSources, 4);
  assert.deepEqual(other.sources[0].source.contributor, { name: "Ingrid Solheim-Marsh", email: "ingrid@solheimmarsh.example", role: "Drift owner, Kendal" });
  assert.equal(other.sources[0].source.sourceDate, "2026-02-11T19:04:00+00:00");
});

test("a page that came down replaces the older sighting, and the first export does not bring it back", async () => {
  const store = nativeStore();
  const seen = (observedState, observedAt) => request("company", { items: [{ sourceId: "quote", text: "Kept", uses: [{
    id: "home", destination: "https://example.test/", observedState, ...(observedAt && { observedAt }) }] }] });
  const apply1 = async (...use) => (await apply(seen(...use), store.callbacks)).receipts[0].status;
  assert.equal(await apply1("live", "2026-02-01T00:00:00Z"), "applied");
  assert.equal(await apply1("removed", "2026-03-01T00:00:00Z"), "applied");
  assert.equal(await apply1("live", "2026-02-01T00:00:00Z"), "unchanged");
  assert.equal(await apply1("unknown"), "unchanged");
  assert.equal([...store.records.values()][0].source.uses[0].observedState, "removed");
  assert.equal(await apply1("live", "2026-03-01T00:00:00Z"), "conflict");
  // A title follows the later look in the same way. What the person said never does.
  const called = async (title, asOf, text = "Kept") => (await apply({ ...request("company", { items: [{ sourceId: "quote", text, title }] }), asOf }, store.callbacks)).receipts[0];
  assert.equal((await called("Dog", "2026-04-01T00:00:00Z")).status, "applied");
  assert.equal((await called("Dog on sand", "2026-05-01T00:00:00Z")).status, "applied");
  assert.equal((await called("Dog", "2026-04-01T00:00:00Z")).status, "unchanged");
  assert.equal((await called("Dog", "2026-05-01T00:00:00Z")).field, "source.title");
  assert.equal((await called("Dog", "2026-06-01T00:00:00Z", "Changed")).field, "source.text");
  assert.equal([...store.records.values()][0].source.title, "Dog on sand");
});

test("the company vouches for its own files and never for a customer", async () => {
  const own = { origin: "company", rightsRef: "Owner's statement", files: [image] };
  assert.equal((await preview(request("media-library", own))).origin, "company");
  await assert.rejects(preview(request("media-library", { ...own, rightsRef: undefined })), { field: "rightsRef" });
  await assert.rejects(preview(request("senja", { ...own, items: [{ sourceId: "a", media: { path: image.path } }] })), { field: "origin" });
  const { sources } = await preview(request("canva", { ...own, items: [{ sourceId: "a", media: { path: image.path }, contributor: { name: "Ada" } }] }));
  assert.deepEqual([sources[0].status, sources[0].field], ["rejected", "origin"]);
});

test("concurrent imports converge on one private source and evidence version", async () => {
  const store = nativeStore();
  const input = request("company", {
    files: [clip], items: [{ sourceId: "concurrent", media: { path: clip.path }, permissions: [release] }],
  });
  const results = await Promise.all([apply(input, store.callbacks), reconcile(input, store.callbacks)]);
  assert.deepEqual(results.map((result) => result.receipts[0].status).sort(), ["applied", "unchanged"]);
  const [record] = store.records.values();
  assert.equal(record.permissions.length, 1);
  assert.equal(record.source.original.sha256, clipSha);
  assert.equal(store.writes, 1);
});

test("archive verifies original bytes and references before restoring historical ranges, grants and uses", async () => {
  const store = nativeStore();
  await apply(request("company", {
    files: [clip],
    items: [{ sourceId: "proof-1", media: { path: clip.path }, permissions: [
      release, { ...release, version: 2, decision: "withdrawn", terms: "Withdraw the earlier publication permission." },
    ] }],
  }), store.callbacks);
  const [{ source, permissions }] = [...store.records.values()];
  const grant = { id: permissions[0].id, version: 1 };
  const withdrawal = { ...grant, version: 2 };
  const edit = { id: "example-edit", version: 3 };
  const snapshot = {
    sources: [source], files: [...store.files.values()], permissions,
    edits: [{ ...edit, ranges: [{ assetId: source.id, kind: "time", sha256: clipSha, startMs: 100, endMs: 800 }],
      files: [], document: { caption: "Source excerpt", crop: [0, 0, 16, 16] } }],
    rightsHistory: [
      { id: "r2", grant: withdrawal, sequence: 2, at: "2026-04-30T00:00:00Z", action: "withdrawn", actor: "speaker" },
      { id: "r1", grant, sequence: 1, at: "2026-03-01T00:00:00Z", action: "recorded", actor: "speaker" },
    ],
    deliveries: [{ id: "d1", edit, grants: [grant], assetIds: [source.id], observedState: "acknowledged",
      destination: "archive recipient", files: [source.original] }],
    placements: [{ id: "p1", deliveryId: "d1", edit, grants: [grant], assetIds: [source.id], observedState: "expired",
      destination: "https://site.example.test/story", externalVersion: "version-1" }],
  };
  const archive = await exportArchive(snapshot);
  const restored = new Map();
  const callbacks = {
    async writeHistoricalRestore(verified) {
      if (restored.has(verified.sha256)) return "unchanged";
      restored.set(verified.sha256, verified.snapshot);
      return "restored";
    },
  };
  const tampered = structuredClone(archive);
  const bytes = Buffer.from(tampered.snapshot.files[0].base64, "base64");
  bytes[bytes.length - 1] ^= 1;
  tampered.snapshot.files[0].base64 = bytes.toString("base64");
  await assert.rejects(restoreArchive(tampered, archive.sha256, callbacks), { code: "invalid-archive" });
  await assert.rejects(restoreArchive(archive, "0".repeat(64), callbacks), { code: "invalid-archive" });
  const changedHistory = structuredClone(archive);
  changedHistory.snapshot.rightsHistory[1].action = "reinstated";
  await assert.rejects(restoreArchive(changedHistory, archive.sha256, callbacks), { code: "invalid-archive" });
  await assert.rejects(exportArchive({ ...snapshot, files: [] }), { code: "invalid-archive" });
  assert.equal(restored.size, 0);
  assert.equal((await restoreArchive(JSON.parse(JSON.stringify(archive)), archive.sha256, callbacks)).status, "restored");
  assert.equal((await restoreArchive(archive, archive.sha256, callbacks)).status, "unchanged");
  const data = restored.get(archive.sha256);
  assert.equal(data.edits[0].ranges[0].startMs, 100);
  assert.deepEqual(data.rightsHistory.map(({ grant, action }) => [grant.version, action]), [[1, "recorded"], [2, "withdrawn"]]);
  assert.equal(data.placements[0].observedState, "expired");
  assert.equal(data.deliveries[0].destination, "archive recipient");
  assert.equal((await exportArchive(data)).sha256, archive.sha256);
});

async function archiveDatabases(t) {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    cf: false, unsafeLocalExplorer: false, telemetry: { enabled: false },
    modules: true, script: "export default { fetch() { return new Response(null, { status: 404 }) } }",
    compatibilityDate: "2025-12-13", d1Databases: ["SOURCE", "TARGET"],
  }));
  t.after(() => runtime.dispose());
  const files = ["0020_library", "0021_studio", "0022_proof", "0030_execution", "0031_custody"];
  const migrations = await Promise.all(files.map((file) =>
    readFile(new URL(`../migrations/core/${file}.sql`, import.meta.url), "utf8")));
  const databases = await Promise.all(["SOURCE", "TARGET"].map((name) => runtime.getD1Database(name)));
  for (const db of databases) {
    for (const sql of migrations) {
      await db.batch(sql.replace(/^--.*$/gm,"").trim().split(/(?<=;)\n+(?=CREATE )/).map((statement) => db.prepare(statement.trim())));
    }
    bindProofMedia(db, privateFiles(db));
  }
  return databases;
}

function waveRecording(samples = 160000, rate = 8000) {
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  bytes.fill(37, 44);
  return bytes;
}

const proofOrigin = "https://proof.example.test";
const archivist = "Synthetic archivist";
const participantName = "Synthetic contributor";
const offered = {
  id: "site", language: "Use this excerpt on the specified website only.",
  scope: { ...release.scope, startsAt: null, endsAt: "2020-01-01T00:00:00.000Z", edits: ["excerpt"] },
};

async function participantRequest(db, capability, action, body) {
  const url = new URL(capability);
  const headers = new Headers({ Authorization: "Bearer " + url.hash.slice(1) });
  url.hash = "";
  url.pathname += "/" + action;
  if (body) {
    headers.set("Origin", proofOrigin);
    if (!(body instanceof FormData)) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(body);
    }
  }
  return participant(new Request(url, { method: body ? "POST" : "GET", body, headers }), db, proofOrigin, async () => "Sample Company");
}

async function savedProof(db) {
  const operate = (action, input, actor = archivist) => proof(db, actor, action, input, proofOrigin);
  const spec = { participant: { name: participantName, contact: "speaker@example.test" }, prompts: ["What happened?"],
    recordingTerms: "The studio can privately store and review my response.", choices: [offered] };
  const prepared = await operate("proof.request.prepare", { ...spec, key: "synthetic-request" });
  await operate("proof.request.prepare", { ...spec, key: "separate-request" }, "Different owner");
  const base = { requestId: prepared.requestId };
  const privateLink = prepared.packet.url;
  const attempt = await operate("proof.request.send", {
    ...base, linkId: prepared.linkId, key: "synthetic-attempt", transport: "local-fixture", intent: "initial",
  });
  const observe = (key, observation, extra) => operate("proof.request.receipt", {
    ...base, attemptId: attempt.attemptId, key, observation, reference: "reply-identifier", evidence: "Synthetic receipt", ...extra,
  });
  await observe("uncertain", "uncertain");
  await observe("observed", "sent", { actualSender: "Synthetic sender", evidence: "Checked " + privateLink });
  assert.equal((await participantRequest(db, privateLink, "view")).status, 200);

  const audio = waveRecording();
  const upload = new FormData();
  upload.append("payload", JSON.stringify({ name: participantName, outcome: "returned", text: "The sample workflow saved time.",
    recordingAccepted: true, choices: [offered.id] }));
  upload.append("original", new File([audio], "recording.wav", { type: "audio/wav" }));
  const response = await participantRequest(db, privateLink, "answer", upload);
  assert.equal(response.status, 200);
  const answer = await response.json();
  const source = await operate("proof.source.attach", { ...base, receiptId: answer.receiptId, key: "attach-recording" });
  const words = "The sample workflow saved time.";
  await operate("proof.source.transcribe", { ...base, sourceId: source.sourceId, expectedVersion: 0,
    segments: [{ startMs: 200, endMs: 900, words }] });
  await operate("proof.excerpt.edit", { ...base, sourceId: source.sourceId, kind: "quote", transcriptVersion: 1,
    ranges: [{ start: 0, end: words.length }] });
  const clip = await operate("proof.excerpt.edit", { ...base, sourceId: source.sourceId, kind: "clip", startMs: 200, endMs: 900 });
  const excerpt = waveRecording(11200, 16000);
  const clipMedia = { revisionId: clip.id, version: clip.version, sourceSha256: answer.original.sha256, type: "audio/wav",
    startMs: 200, endMs: 900, durationMs: 700, sha256: createHash("sha256").update(excerpt).digest("hex"), bytesBase64: excerpt.toString("base64") };
  const review = await operate("rights.request", { ...base, key: "exact-review", revisionId: clip.id, version: 1, choices: [offered], clipMedia });
  const reviewed = await participantRequest(db, review.packet.url, "answer", { name: participantName, outcome: "confirmed", choices: [offered.id] });
  assert.equal(reviewed.status, 200);
  const withdrawn = await participantRequest(db, privateLink, "withdraw", {
    name: participantName, key: "withdraw-site", type: "withdraw", choice: offered.id,
  });
  assert.equal(withdrawn.status, 200);
  const document = { ...base, subject: { kind: "source", id: source.sourceId }, scope: offered.scope,
    authority: { holder: participantName, capacity: "Speaker", evidence: "Supplied release" },
    revision: { id: clip.id, version: 1 } };
  await operate("rights.record_evidence", { ...document, key: "grant", expectedVersion: 0, outcome: "granted", language: offered.language });
  await operate("rights.record_evidence", { ...document, key: "decline", expectedVersion: 1, outcome: "declined", language: "Earlier permission ended." });
  return { requestId: base.requestId, sourceId: source.sourceId, answer, audio, clip, review, privateLink };
}

async function savedDelivery(store) {
  const bytes = Buffer.from(PNG, "base64");
  const asset = await ingest(store.db, store.actor, {
    name: "source.png", source: "https://source.example.test/original.png?signature=synthetic-url-value",
    origin: "company", rightsRef: "Synthetic release", mime: "image/png", bytesBase64: PNG,
  });
  const brief = await store.save("brief", { product: "Synthetic product" });
  const use = { assetIds: [asset.id], channel: "website", audience: "public", purpose: "testimonial",
    publisher: "Example Company", territory: "US", revision: "synthetic-cut", edits: ["crop"] };
  const grant = await store.save("grant", { assetId: asset.id, terms: "Historical scope.", evidence: "Source release",
    recordedAt: AS_OF, channels: ["website"], publishers: [use.publisher], audiences: [use.audience],
    purposes: [use.purpose], territories: [use.territory], edits: use.edits, endsAt: "2020-01-01T00:00:00.000Z" }, [asset.id]);
  const cut = await store.save("cut", { use, briefId: brief.id, digest: asset.digest, sourceDigest: asset.digest,
    grantIds: [grant.id], format: "square", alt: "Black square", cta: "Read", hook: "Sample", origin: "company", disclosure: "" },
  [asset.id], Uint8Array.from(bytes), use.revision);
  const id = "synthetic-delivery";
  const manifest = {
    schema: "muslin.handoff.v1", deliveryId: id, revisionId: cut.id, use,
    destination: { kind: "http", id: "test-destination" },
    files: [{ name: cut.id + ".png", type: "image/png", bytes: bytes.length, sha256: cut.digest, width: 1, height: 1, alt: cut.alt }],
    sources: [{ kind: "company_media", reference: asset.id, revision: asset.digest }],
    grant: { reference: grant.id, statusUrl: proofOrigin + "/permission/" + id, terms: ["Historical scope."] },
    cta: null, disclosures: [],
  };
  const digest = "a".repeat(64);
  const external = { id: "external-placement", version: "v2", url: "https://publisher.example.test/article" };
  const bound = { deliveryId: id, revisionId: cut.id, destinationId: manifest.destination.id, controllerId: "sample-controller", manifestSha256: digest };
  const handoff = { status: "placed", receipt: { ...bound, status: "placed", receiptId: "publication-receipt",
    placement: external, evidence: null, observedAt: "2026-05-01T00:00:00.000Z" } };
  const removal = { reason: "authority_changed", status: "provider_confirmed", receipt: { ...bound, status: "removed",
    receiptId: "provider-removal", placement: external, evidence: null, observedAt: "2026-05-02T00:00:00.000Z" } };
  const record = { manifest, manifestSha256: digest, recipientId: "synthetic-recipient",
    destination: { id: manifest.destination.id, controllerId: bound.controllerId, mode: "provider", baseUrl: "https://routing.example.test" },
    permission: { version: grant.id, validUntil: Date.parse("2020-01-01"), bindings: [
      { assetId: asset.id, assetRevision: asset.digest, grantId: grant.id, grantRevision: grant.id },
    ] }, handoff, removal, issue: null, preparedAt: Date.parse(AS_OF), exportedAt: null };
  await store.db.batch([
    store.db.prepare("INSERT INTO studio_delivery VALUES(?,?,?)").bind(id, JSON.stringify(record), cut.id),
    ...[["send", null], ["remove", removal]].map(([action, removal]) =>
      store.db.prepare("INSERT INTO studio_delivery_events VALUES(?,?)").bind(id, JSON.stringify({
        action, removal, handoff, at: Date.parse(AS_OF), issue: null, actorId: store.actor,
      }))),
  ]);
  const placement = await store.save("placement", { deliveryId: id, cutId: cut.id, channel: use.channel, kind: "external",
    use, digest: cut.digest, grantIds: [grant.id], destination: manifest.destination.id, controller: bound.controllerId }, [asset.id]);
  const manual = await store.save("placement", { cutId: cut.id, channel: use.channel, kind: "managed",
    use, digest: cut.digest, grantIds: [grant.id], destination: "Example website", controller: "Site operator" }, [asset.id]);
  const localRemoval = await store.save("removal", { placementId: manual.id, evidence: "Managed access disabled" }, [asset.id]);
  return { id, asset, placement, localRemoval, grant };
}

test("archives owned contribution history and exact recordings with linked delivery and removal evidence", async (t) => {
  const [db, restoredDb] = await archiveDatabases(t);
  const from = new Store(db, archivist);
  const to = new Store(restoredDb, archivist);
  const native = await savedProof(db);
  const delivery = await savedDelivery(from);
  const archive = await transfer(from, "archive.export", {});
  const { proof: history, files, deliveries, placements, removals } = archive.snapshot;
  assert.deepEqual(history.requests.map(({ id }) => id), [native.requestId]);
  assert.deepEqual(history.transportReceipts.map(({ observation }) => observation), ["uncertain", "sent"]);
  assert.equal(history.transportReceipts[1].actualSender, "Synthetic sender");
  assert.ok(history.links.some((link) => link.openedAt !== null));
  assert.match(history.links.find((link) => link.reviewId === null).body, /What happened\?/);
  assert.equal(history.answers.find((answer) => answer.id === native.answer.receiptId).evidence.originalText, "The sample workflow saved time.");
  assert.equal(history.answers.find((answer) => answer.reviewId === native.review.reviewId).outcome, "confirmed");
  assert.equal(history.withdrawals[0].answerId, native.answer.receiptId);
  assert.deepEqual(history.grants.map(({ version, evidence }) => [version, evidence.outcome]), [[1, "granted"], [2, "declined"]]);
  assert.equal(history.reviews[0].revisionId, native.clip.id);
  const excerpt = files.find((file) => file.sha256 === history.reviews[0].material.sha256);
  assert.deepEqual(Buffer.from(excerpt.base64, "base64"), waveRecording(11200, 16000));
  assert.deepEqual(history.revisions.find((revision) => revision.id === native.clip.id).material, native.clip.material);
  assert.equal(history.transcripts[0].segments[0].endMs, 900);
  const recording = files.filter((file) => file.sha256 === native.answer.original.sha256);
  assert.equal(recording.length, 1);
  assert.deepEqual(Buffer.from(recording[0].base64, "base64"), native.audio);
  assert.equal(history.sources[0].original.sha256, native.answer.original.sha256);
  assert.equal(deliveries[0].id, delivery.id);
  assert.equal(deliveries[0].grants[0].id, delivery.grant.id);
  assert.equal(deliveries[0].details.handoff.receipt.receiptId, "publication-receipt");
  assert.deepEqual(deliveries[0].details.events.map((event) => event.sequence), [1, 2]);
  assert.equal(deliveries[0].details.removal.receipt.receiptId, "provider-removal");
  assert.equal(placements.find((placement) => placement.deliveryId === delivery.id).observedState, "removed");
  assert.equal(removals[0].id, delivery.localRemoval.id);

  const wire = JSON.stringify(archive);
  const recordedTokenHash = await db.prepare("SELECT token_hash FROM proof_links WHERE request_id=? AND review_id IS NULL")
    .bind(native.requestId).first("token_hash");
  for (const forbidden of [native.privateLink, new URL(native.privateLink).hash.slice(1), recordedTokenHash, "/permission/",
    "/contribute/", "synthetic-url-value", "routing.example.test", '"objectKey"', '"client_key"', '"packet"']) {
    assert.equal(wire.includes(forbidden), false);
  }
  const corrupted = JSON.parse(wire);
  const edited = corrupted.snapshot.proof.reviews[0].material;
  edited.startMs += 1;
  await assert.rejects(transfer(to, "archive.restore", { archive: corrupted, sha256: archive.sha256 }), { code: "invalid-archive" });
  const broken = JSON.parse(wire);
  broken.snapshot.files.find((file) => file.mimeType === "audio/wav").base64 = MP4;
  await assert.rejects(transfer(to, "archive.restore", { archive: broken, sha256: archive.sha256 }), { code: "invalid-archive" });

  const restore = () => transfer(to, "archive.restore", { archive: JSON.parse(wire), sha256: archive.sha256 });
  const outcomes = await Promise.all([restore(), restore()]);
  assert.deepEqual(outcomes.map((result) => result.status).sort(), ["restored", "unchanged"]);
  const { historyId } = outcomes[0];
  assert.equal((await transfer(to, "archive.export", {})).sha256, archive.sha256);
  assert.deepEqual(await transfer(to, "archive.export", { historyId }), archive);
  await assert.rejects(transfer(new Store(restoredDb, "Different owner"), "archive.export", { historyId }), { status: 403 });
  assert.equal((await participantRequest(restoredDb, native.privateLink, "view")).status, 404);
  const live = await restoredDb.prepare(`SELECT (SELECT count(*) FROM proof_requests) AS requests,
    (SELECT count(*) FROM proof_grants) AS grants, (SELECT count(*) FROM proof_chunks) AS originals,
    (SELECT count(*) FROM studio_delivery) AS deliveries, (SELECT count(*) FROM studio_records WHERE kind<>'history') AS studio`).first();
  assert.deepEqual(live, { requests: 0, grants: 0, originals: 0, deliveries: 0, studio: 0 });

  const subject = "proof:" + native.requestId;
  const agent = await executeAs((_actor, action, input) => transfer(to, action, input), "archive.export", { historyId }, {
    person: { id: archivist }, agent: { id: "synthetic-agent" }, scopes: ["studio:archive"], consent: "synthetic-consent",
  });
  assert.deepEqual(Object.keys(agent).sort(), ["archiveId", "bytes", "sha256"]);
  assert.equal((await transfer(to, "archive.restore", agent)).status, "unchanged");
  for (const id of [historyId, agent.archiveId]) {
    const indexed = await restoredDb.prepare("SELECT asset_id FROM studio_ingredients WHERE record_id=?").bind(id).all();
    assert.deepEqual(indexed.results.map((row) => row.asset_id).sort(),
      [delivery.asset.id, native.sourceId, native.answer.receiptId, subject].sort());
  }
  // Exercise the native erasure contract that consumes the ingredient index.
  await restoredDb.batch([
    restoredDb.prepare("INSERT INTO studio_erased VALUES (?, ?)").bind(subject, AS_OF),
    restoredDb.prepare("DELETE FROM studio_records WHERE id IN (SELECT record_id FROM studio_ingredients WHERE asset_id=?)").bind(subject),
  ]);
  assert.equal(await restoredDb.prepare("SELECT count(*) AS total FROM studio_outputs").first("total"), 0);
  await assert.rejects(restore(), { status: 409, message: /erased/ });

  await db.prepare("DELETE FROM proof_chunks WHERE offset_bytes>0").run();
  await assert.rejects(transfer(from, "archive.export", {}), { status: 409, message: /integrity/ });
});

test("re-exports an earlier stored v1 history using its original digest", async (t) => {
  const [db] = await archiveDatabases(t);
  const store = new Store(db, archivist);
  // An empty v1 snapshot from the previous schema has no proof, removals or stored file digest.
  const snapshot = { deliveries: [], edits: [], files: [], permissions: [], placements: [], rightsHistory: [], sources: [] };
  const format = "muslin-move/v1";
  const sha256 = createHash("sha256").update(JSON.stringify({ format, snapshot })).digest("hex");
  const archive = { format, sha256, snapshot };
  const historyId = "history_" + sha256;
  const bytes = new TextEncoder().encode(JSON.stringify(archive));
  await store.save("history", { sha256, bytes: bytes.length }, [], bytes, historyId);
  assert.deepEqual(await transfer(store, "archive.export", { historyId }), archive);
  const result = await transfer(store, "archive.restore", { archive, sha256 });
  assert.equal(result.status, "unchanged");
});
