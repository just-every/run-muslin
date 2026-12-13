import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { erase, ingest, LibraryError, read, search } from '../src/studio/library/index.ts';

const migrations = ['0020_library', '0023_generation'].map(name =>
  readFileSync(new URL(`../migrations/core/${name}.sql`, import.meta.url), 'utf8'));

// The adapter maps the D1 calls to native SQLite and runs batch inside one transaction.
function setup(t) {
  const sqlite = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  t.after(() => sqlite.close());
  for (const migration of migrations) sqlite.exec(migration);
  function prepare(sql, args = []) {
    return {
      bind: (...values) => prepare(sql, values),
      execute: () => ({ success: true, results: sqlite.prepare(sql).all(...args) }),
      async all() { return this.execute(); },
      async first() { return this.execute().results[0] ?? null; },
      async run() { return this.execute(); },
    };
  }
  const db = {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.execute());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, sqlite };
}

function wave(length, sample = 0) {
  const bytes = Buffer.alloc(44 + length, sample);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(8000, 28);
  bytes.writeUInt16LE(1, 32);
  bytes.writeUInt16LE(8, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(length, 40);
  return bytes;
}

function upload(name, mime, bytes, extra) {
  return {
    name, mime, origin: 'unverified', source: `synthetic:${name}`, rightsRef: 'synthetic:rights',
    bytesBase64: bytes.toString('base64'), ...extra,
  };
}

function expectError(code, field, assetName) {
  return (error) => {
    assert.ok(error instanceof LibraryError);
    assert.equal(error.code, code);
    assert.equal(error.field, field);
    assert.equal(error.assetName, assetName);
    return true;
  };
}

test('deduplicates retries, preserves provenance and revisions, and erases only the selected original', async (t) => {
  const { db, sqlite } = setup(t);
  const bytes = wave(400_000);
  const input = upload('original.wav', 'audio/wav', bytes, {
    capturedAt: '2026-11-01T10:00:00Z',
    evidence: { device: 'synthetic', references: ['synthetic:capture'] },
  });
  const [first, retry] = await Promise.all([
    ingest(db, 'operator', input),
    ingest(db, 'agent', { ...input, evidence: { references: ['synthetic:capture'], device: 'synthetic' } }),
  ]);
  assert.deepEqual(retry, first);
  assert.equal(first.origin, 'unverified');
  assert.ok(['operator', 'agent'].includes(first.actor));
  assert.deepEqual(await ingest(db, 'another agent', input), first);
  assert.equal(first.source, input.source);
  assert.equal(first.rightsRef, input.rightsRef);
  assert.equal(first.capturedAt, '2026-11-01T10:00:00.000Z');
  assert.ok(Number.isFinite(Date.parse(first.createdAt)));
  assert.deepEqual(first.evidence, input.evidence);
  assert.equal(first.digest, createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(await search(db), [first]);

  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM studio_library_chunks WHERE asset_id = ?');
  assert.ok(count.get(first.id).n > 1);
  const original = await read(db, first.id);
  assert.deepEqual(original.asset, first);
  assert.deepEqual(Buffer.from(original.bytes), bytes);
  await assert.rejects(ingest(db, 'agent', { ...input, origin: 'customer' }),
    expectError('source_conflict', 'origin', input.name));
  await assert.rejects(ingest(db, 'agent', { ...input, rightsRef: 'synthetic:other-grant' }),
    expectError('source_conflict', 'rightsRef', input.name));

  const sameBytes = await ingest(db, 'agent', { ...input, source: 'synthetic:other', origin: 'product' });
  const revision = await ingest(db, 'agent', upload(input.name, input.mime, wave(400_000, 1)));
  assert.notEqual(sameBytes.id, first.id);
  assert.equal(sameBytes.digest, first.digest);
  assert.equal(sameBytes.origin, 'unverified');
  assert.deepEqual(sameBytes.provenance, { status: 'supplied', claimedOrigin: 'product' });
  await assert.rejects(ingest(db, 'agent', { ...input, source: 'synthetic:relabelled', origin: 'company' }),
    expectError('source_conflict', 'origin', input.name));
  assert.notEqual(revision.id, first.id);
  assert.notEqual(revision.digest, first.digest);

  await erase(db, first.id);
  await erase(db, first.id);
  await assert.rejects(read(db, first.id), expectError('asset_not_found', 'id', undefined));
  assert.equal(count.get(first.id).n, 0);
  assert.deepEqual(Buffer.from((await read(db, sameBytes.id)).bytes), bytes);
  assert.deepEqual(new Set((await search(db)).map(({ id }) => id)), new Set([sameBytes.id, revision.id]));
});

test('rolls back a failed chunk write and rejects a damaged stored original', async (t) => {
  const { db, sqlite } = setup(t);
  sqlite.exec(`CREATE TRIGGER fail_chunk BEFORE INSERT ON studio_library_chunks WHEN NEW.ordinal = 1
    BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`);
  const input = upload('rollback.wav', 'audio/wav', wave(300_000));
  await assert.rejects(ingest(db, 'agent', input), expectError('storage_error', undefined, input.name));
  assert.deepEqual(await search(db), []);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM studio_library_chunks').get().n, 0);

  sqlite.exec('DROP TRIGGER fail_chunk');
  const asset = await ingest(db, 'agent', input);
  sqlite.prepare("UPDATE studio_library_chunks SET base64 = 'AAAA' || substr(base64, 5) WHERE asset_id = ? AND ordinal = 0")
    .run(asset.id);
  await assert.rejects(read(db, asset.id), expectError('asset_corrupt', 'id', input.name));
  await erase(db, asset.id);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM studio_library_chunks').get().n, 0);
});

// Small synthetic blue frames and silent audio generated with FFmpeg.
const samples = [
  ['tiny.png', 'image/png', Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAFUlEQVR4nGNgYPhHIhrVMKph2GoAAAvM/gFu' +
    'VngMAAAAAElFTkSuQmCC', 'base64')],
  ['tiny.jpg', 'image/jpeg', Buffer.from(
    '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgI' +
    'CAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABwEBAQAAAAAAAAAAAAAAAAAABQcQAQAAAAAAAAAAAAAAAAAAAAAR' +
    'AQAAAAAAAAAAAAAAAAAAAAD/wAARCAAQABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCOAL+Lf//Z', 'base64')],
  ['tiny.mp4', 'video/mp4', Buffer.from(
    'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMobW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAZAAAQAAAQAAAAAAAAAAAAAA' +
    'AAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlN0cmFrAAAAXHRraGQAAAAD' +
    'AAAAAAAAAAAAAAABAAAAAAAAAZAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAk' +
    'ZWR0cwAAABxlbHN0AAAAAAAAAAEAAAGQAAAAAAABAAAAAAHLbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAEABVxAAAAAAALWhkbHIAAAAA' +
    'AAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABdm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAA' +
    'AQAAAAx1cmwgAAAAAQAAATZzdGJsAAAAtnN0c2QAAAAAAAAAAQAAAKZhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAA' +
    'AAABFUxhdmM2MS4xOS4xMDEgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALGF2Y0MBQsAK/+EAFWdCwAraewEQAAADABAAAAMAqPEiagEABGjOD8gA' +
    'AAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAxTAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAAgAACAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxz' +
    'dHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAAm4AAAAJAAAAFHN0Y28AAAAAAAAAAQAAA1gAAABhdWR0YQAAAFlt' +
    'ZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYxLjcuMTAz' +
    'AAAACGZyZWUAAAJ/bWRhdAAAAlMGBf//T9xF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjQgcjMxMDggMzFlMTlmOSAtIEguMjY0L01QRUct' +
    'NCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjMgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJh' +
    'Yz0wIHJlZj0xIGRlYmxvY2s9MDowOjAgYW5hbHlzZT0wOjAgbWU9ZGlhIHN1Ym1lPTAgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9' +
    'MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTAgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9t' +
    'YV9xcF9vZmZzZXQ9MCB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxh' +
    'Y2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49' +
    'NSBzY2VuZWN1dD0wIGludHJhX3JlZnJlc2g9MCByYz1jcmYgbWJ0cmVlPTAgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFw' +
    'c3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MACAAAAAE2WIhDoRigACMXHAAEPKOAAIBeAAAAAFQZogPpQ=', 'base64')],
  ['tiny-frag.mp4', 'video/mp4', Buffer.from(
    'AAAAHGZ0eXBpc281AAACAGlzbzVpc282bXA0MQAAAuRtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAAAAABAAABAAAAAAAAAAAAAAAAAQAA' +
    'AAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAB53RyYWsAAABcdGtoZAAAAAMAAAAA' +
    'AAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAEAAAABAAAAAAAYNtZGlh' +
    'AAAAIG1kaGQAAAAAAAAAAAAAAAAAACgAAAAAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAEubWlu' +
    'ZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAA7nN0YmwAAACic3RzZAAAAAAAAAABAAAA' +
    'kmF2YzEAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAEAAQAEgAAABIAAAAAAAAAAEVTGF2YzYxLjE5LjEwMSBsaWJ4MjY0AAAAAAAAAAAAAAAY//8A' +
    'AAAsYXZjQwFCwAr/4QAVZ0LACtp7ARAAAAMAEAAAAwCo8SJqAQAEaM4PyAAAABBwYXNwAAAAAQAAAAEAAAAQc3R0cwAAAAAAAAAAAAAAEHN0c2MA' +
    'AAAAAAAAAAAAABRzdHN6AAAAAAAAAAAAAAAAAAAAEHN0Y28AAAAAAAAAAAAAAChtdmV4AAAAIHRyZXgAAAAAAAAAAQAAAAEAAAAAAAAAAAAAAAAA' +
    'AABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAA' +
    'TGF2ZjYxLjcuMTAzAAAAcG1vb2YAAAAQbWZoZAAAAAAAAAABAAAAWHRyYWYAAAAcdGZoZAACADgAAAABAAAIAAAAAm4BAQAAAAAAFHRmZHQBAAAA' +
    'AAAAAAAAAAAAAAAgdHJ1bgAAAgUAAAACAAAAeAIAAAAAAAJuAAAACQAAAn9tZGF0AAACUwYF//9P3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3Jl' +
    'IDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9s' +
    'YW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTAgcmVmPTEgZGVibG9jaz0wOjA6MCBhbmFseXNlPTA6MCBtZT1kaWEgc3VibWU9MCBw' +
    'c3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0wIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MCA4eDhkY3Q9MCBjcW09MCBk' +
    'ZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0wIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90' +
    'aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTAg' +
    'd2VpZ2h0cD0wIGtleWludD0yNTAga2V5aW50X21pbj01IHNjZW5lY3V0PTAgaW50cmFfcmVmcmVzaD0wIHJjPWNyZiBtYnRyZWU9MCBjcmY9MjMu' +
    'MCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0wAIAAAAATZYiEOhGKAAIxccAAQ8o4AAgF4AAA' +
    'AAVBmiA+lAAAAENtZnJhAAAAK3RmcmEBAAAAAAAAAQAAAAAAAAABAAAAAAAAAAAAAAAAAAADAAEBAQAAABBtZnJvAAAAAAAAAEM=', 'base64')],
  ['tiny.webm', 'video/webm; codecs="vp8"', Buffer.from(
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIWEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuM' +
    'U6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggIA7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNE' +
    'iYhAeQAAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIhkepCTQ4C/ucgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QL68IA4JCwgRC6gRCagQJVsIRV' +
    'uYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WIhkepCTQ4C/tnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5' +
    'LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjQwMDAwMDAwMAAfQ7Z12OeBAKO8gQAAgLACAJ0BKhAAEAAARwiFhYiFhIgCAgJ1' +
    'qgP4Agz9KAD+/00S//xYV/FhX8WFf/FhX/z8zu3F/OYAo5WBAMgAsQEABRCsABgAGFgv9AAIAAAcU7trkbuPs4EAt4r3gQHxggGj8IED', 'base64')],
  ['tiny.mp3', 'audio/mpeg', Buffer.from(
    'SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYxLjcuMTAzAAAAAAAAAAAAAAD/4xjEAAAAA0gAAAAATEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVV' +
    'VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4xjEOwAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV' +
    'VVVVVVVVVVVVVVVVVVVVVVVVVVX/4xjEdgAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV' +
    'VVVVVVVVVVX/4xjEsQAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=', 'base64')],
  ['tiny.ogg', 'audio/ogg; codecs=opus', Buffer.from(
    'T2dnUwACAAAAAAAAAABDE1bfAAAAABwkNFsBE09wdXNIZWFkAQE4AUAfAAAAAABPZ2dTAAAAAAAAAAAAAEMTVt8BAAAA0+QepwE9T3B1c1RhZ3MM' +
    'AAAATGF2ZjYxLjcuMTAzAQAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1c09nZ1MABPgTAAAAAAAAQxNW3wIAAABEuXb9BgcGBgYG' +
    'BggL5LmgvIQIB8azDsYIB8azDsYIB8azDsYIB8azDsYIB8azDsY=', 'base64')],
  ['tiny.m4a', 'audio/mp4', Buffer.from(
    'AAAAHGZ0eXBNNEEgAAACAE00QSBpc29taXNvMgAAAAhmcmVlAAAAMW1kYXTeAgBMYXZjNjEuMTkuMTAxAAIwQA4BGCAHARggBwEYIAcBGCAHARgg' +
    'BwAAAxJtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAAZAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAA' +
    'AEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACPXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAAZAAAAAAAAAAAAAAA' +
    'AQEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAAGQAAAQAAAEA' +
    'AAAAAbVtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAKxEAAAVOlXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxl' +
    'cgAAAAFgbWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAEkc3RibAAAAGpzdHNkAAAAAAAA' +
    'AAEAAABabXA0YQAAAAAAAAABAAAAAAAAAAAAAQAQAAAAAKxEAAAAAAA2ZXNkcwAAAAADgICAJQABAASAgIAXQBUAAAAAAQ2IAAAKZQWAgIAFEghW' +
    '5QAGgICAAQIAAAAgc3R0cwAAAAAAAAACAAAABQAABAAAAAABAAABOgAAABxzdHNjAAAAAAAAAAEAAAABAAAABgAAAAEAAAAsc3RzegAAAAAAAAAA' +
    'AAAABgAAABUAAAAEAAAABAAAAAQAAAAEAAAABAAAABRzdGNvAAAAAAAAAAEAAAAsAAAAGnNncGQBAAAAcm9sbAAAAAIAAAAB//8AAAAcc2JncAAA' +
    'AAByb2xsAAAAAQAAAAYAAAABAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAAACSp' +
    'dG9vAAAAHGRhdGEAAAABAAAAAExhdmY2MS43LjEwMw==', 'base64')],
  ['tiny-audio.webm', 'audio/webm', Buffer.from(
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAIxEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuM' +
    'U6uEElTDZ1OsggFATbuMU6uEHFO7a1OsggIb7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNE' +
    'iYhAWwAAAAAAABZUrmvlrgEAAAAAAABc14EBc8WIFmNS7LvCIgecgQAitZyDdW5kiIEAhoZBX09QVVNWqoNjLqBWu4QExLQAg4EC4ZGfgQG1iEC/' +
    'QAAAAAAAYmSBEGOik09wdXNIZWFkAQE4AUAfAAAAAAASVMNn/HNzn2PAgGfImUWjh0VOQ09ERVJEh4xMYXZmNjEuNy4xMDNzc9djwItjxYgWY1Ls' +
    'u8IiB2fIokWjh0VOQ09ERVJEh5VMYXZjNjEuMTkuMTAxIGxpYm9wdXNnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjEwODAwMDAwMAAfQ7Z11eeB' +
    'AKOLgQAAgAgL5LmgvISjioEAFYAIB8azDsajioEAKYAIB8azDsajioEAPYAIB8azDsajioEAUYAIB8azDsagk6GKgQBlAAgHxrMOxnWihADN/mAc' +
    'U7trkbuPs4EAt4r3gQHxggHB8IED', 'base64')],
  ['tiny.vtt', 'text/vtt; charset=utf-8', Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nSynthetic')],
  ['tiny.srt', 'application/x-subrip', Buffer.from('1\r\n00:00:00,000 --> 00:00:01,000\r\nSynthetic')],
];

test('imports real image, video, audio and captions with byte-exact private readback', async (t) => {
  const { db } = setup(t);
  for (const [name, mime, bytes] of samples) {
    const input = upload(name, mime, bytes, { origin: 'company' });
    const asset = await ingest(db, 'agent', input);
    assert.equal(asset.mime, mime.split(';')[0]);
    assert.equal(asset.origin, 'company');
    assert.equal(asset.digest, createHash('sha256').update(bytes).digest('hex'));
    assert.deepEqual(Buffer.from((await read(db, asset.id)).bytes), bytes);
  }
  assert.equal((await search(db)).length, samples.length);
});

test('rejects mismatched, truncated and malformed media with filename-specific typed errors', async (t) => {
  const { db } = setup(t);
  for (const [name, mime, bytes] of samples) {
    const wrongMime = mime === 'image/png' ? 'image/jpeg' : 'image/png';
    await assert.rejects(ingest(db, 'agent', upload(name, wrongMime, bytes)),
      expectError('invalid_media', 'bytesBase64', name));
    if (name.endsWith('.vtt') || name.endsWith('.srt')) continue;
    // A valid signature and prefix still do not make an intact original.
    await assert.rejects(ingest(db, 'agent', upload(name, mime, bytes.subarray(0, Math.ceil(bytes.length / 2)))),
      expectError('invalid_media', 'bytesBase64', name));
  }

  const name = 'invalid.vtt';
  const untimed = upload(name, 'text/vtt', Buffer.from('WEBVTT\n\n00:02.000 --> 00:01.000\nReversed'));
  await assert.rejects(ingest(db, 'agent', untimed), expectError('invalid_media', 'bytesBase64', name));
  await assert.rejects(ingest(db, 'agent', { ...untimed, bytesBase64: 'AAA\n' }),
    expectError('invalid_base64', 'bytesBase64', name));
  await assert.rejects(ingest(db, 'agent', { ...untimed, bytesBase64: '////'.repeat(350_000) }),
    expectError('asset_too_large', 'bytesBase64', name));
  await assert.rejects(ingest(db, 'agent', { ...untimed, rightsRef: ['synthetic:rights'] }),
    expectError('invalid_input', 'rightsRef', name));
  const audio = samples.find(([name]) => name === 'tiny.m4a')[2];
  const video = samples.find(([name]) => name === 'tiny.mp4')[2];
  await assert.rejects(ingest(db, 'agent', upload('audio.mp4', 'video/mp4', audio)),
    expectError('invalid_media', 'bytesBase64', 'audio.mp4'));
  await assert.rejects(ingest(db, 'agent', upload('video.mp4', 'audio/mp4', video)),
    expectError('invalid_media', 'bytesBase64', 'video.mp4'));
  assert.deepEqual(await search(db), []);
});

test('retains claimed capture provenance without promoting legacy or uploaded evidence', async (t) => {
  const { db, sqlite } = setup(t);
  const [name, mime, bytes] = samples[0];
  const fake = { provenance: { status: 'verified', kind: 'product-capture',
    outputSha256: createHash('sha256').update(bytes).digest('hex') } };
  const asset = await ingest(db, 'operator', upload(name, mime, bytes, {
    origin: 'product', evidence: fake, provenance: fake.provenance,
  }));
  assert.equal(asset.origin, 'unverified');
  assert.deepEqual(asset.evidence, fake);
  assert.deepEqual(asset.provenance, { status: 'supplied', claimedOrigin: 'product' });

  sqlite.prepare("UPDATE studio_library_assets SET origin='product', evidence=? WHERE id=?")
    .run(JSON.stringify(fake), asset.id);
  const legacy = await read(db, asset.id);
  assert.equal(legacy.asset.origin, 'unverified');
  assert.deepEqual(legacy.asset.provenance, asset.provenance);
  assert.deepEqual(Buffer.from(legacy.bytes), bytes);
  const [otherName, otherMime, otherBytes] = samples[1];
  const generated = await ingest(db, 'operator', upload(otherName, otherMime, otherBytes, {
    origin: 'generated', source: 'generation/supplied/' + createHash('sha256').update(otherBytes).digest('hex'),
  }));
  assert.equal(generated.origin, 'unverified');
  assert.deepEqual((await read(db, generated.id)).asset.provenance, { status: 'supplied', claimedOrigin: 'generated' });
});
