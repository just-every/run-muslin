import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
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
