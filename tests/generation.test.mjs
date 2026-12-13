import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createGeneration, generationConfigFromEnvironment } from '../src/studio/generation/index.ts';

const imageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/U68AAAAASUVORK5CYII=', 'base64',
);
// Three synthetic blue frames, encoded in an MP4 container.
const videoBytes = Buffer.from(
  'AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAA2Btb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAALuAABAAABAAAAAAAA' +
  'AAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACi3Ry' +
  'YWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAALuAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAA' +
  'AAAAAAAAAEAAAAAAEAAAABAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAC7gAAAAAAAEAAAAAAgNtZGlhAAAAIG1kaGQAAAAA' +
  'AAAAAAAAAAAAAEAAAADAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAGubWluZgAA' +
  'ABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABbnN0YmwAAADqc3RzZAAAAAAA' +
  'AAABAAAA2m1wNHYAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAEAAQAEgAAABIAAAAAAAAAAETTGF2YzYxLjE5LjEwMSBtcGVnNAAA' +
  'AAAAAAAAAAAAAAAY//8AAABgZXNkcwAAAAADgICATwABAASAgIBBIBEAAAAAAw1AAAAAWgWAgIAvAAABsAEAAAG1iRMAAAEAAAAB' +
  'IADEjYgADQCEAhRjAAABskxhdmM2MS4xOS4xMDEGgICAAQIAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAMNQAAAAFoAAAAY' +
  'c3R0cwAAAAAAAAABAAAAAwAAQAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAwAAAAEAAAAgc3Rz' +
  'egAAAAAAAAAAAAAAAwAAABQAAAAHAAAABwAAABRzdGNvAAAAAAAAAAEAAAOMAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAA' +
  'AAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAAACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2MS43LjEwMwAAAAhmcmVl' +
  'AAAAKm1kYXQAAAGzABAHAAABthYFGCobYHgFrwAAAbZrgRsAAAG2awEb', 'base64',
);
const providerUrl = 'https://generativelanguage.googleapis.com/v1beta';
const env = { AI_ENABLED: 'true', AI_BASE_URL: providerUrl + '/openai', AI_API_KEY: 'synthetic-test-value' };
const settings = {
  credentialId: 'synthetic-project', paidProject: true, externalDeclared: true,
  ceilingMicros: 3_000_000, useTerms: 'Decorative website placement only',
};
const grant = {
  id: 'grant', revision: 'grant-v2', provider: 'google-gemini', permitsStoredProcessing: true,
  uses: ['website'], terms: 'Permits stored processing of this creative brief for the website',
};
const image = {
  key: 'image', use: 'website', kind: 'image', purpose: 'background', prompt: { id: 'abstract', revision: 'v3' },
};
const video = {
  key: 'video', use: 'website', kind: 'video', purpose: 'b-roll', seconds: 3, prompt: { id: 'motion', revision: 'v1' },
};

let mf;
let db;
let objects;
let nextCompany = 0;

before(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({
    cf: false, unsafeLocalExplorer: false, telemetry: { enabled: false },
    modules: true, script: 'export default { fetch() { return new Response(null, {status: 404}); } };',
    d1Databases: ['DB'], r2Buckets: ['MEDIA'],
  }));
  db = await mf.getD1Database('DB');
  objects = await mf.getR2Bucket('MEDIA');
  const migration = await readFile(new URL('../migrations/core/0023_generation.sql', import.meta.url), 'utf8');
  await db.batch(migration.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
});
after(async () => { await mf?.dispose(); });

function setup(edge) {
  const scope = { companyId: `synthetic-${++nextCompany}`, workspaceId: 'creative' };
  const state = {
    env: { ...env }, settings: { ...settings }, paused: false, promotionAllowed: true,
    inputs: new Map([
      ['abstract:v3', { text: 'Soft blue abstract paper texture', grant }],
      ['motion:v1', { text: 'A blue paper ribbon slowly turns in empty space', grant }],
      ['private:v1', { text: 'Restricted transcript from synthetic footage', grant: { ...grant, permitsStoredProcessing: false } }],
    ]),
  };
  const generation = createGeneration({
    db, objects, fetch: edge,
    authority: {
      async configuration() { return generationConfigFromEnvironment(state.env, state.settings); },
      async resolveText(_scope, ref) { return state.inputs.get(`${ref.id}:${ref.revision}`) ?? null; },
      async authorize(_scope, action) {
        if (state.paused) return 'paused';
        if (!state.promotionAllowed && action.request.use === 'paid-social') return 'promotion_prohibited';
        return 'allowed';
      },
    },
  });
  return { ...generation, scope, state };
}

function receipt(request, id, status, bytes) {
  const { model, labels } = request;
  const kind = request.response_format.type;
  const mime = kind === 'image' ? 'image/png' : 'video/mp4';
  const mediaTokens = kind === 'image' ? 1120 : 5793;
  return {
    id, model, labels, status, object: 'interaction',
    ...(bytes && {
      steps: [{ type: 'model_output', content: [{ type: kind, mime_type: mime, data: bytes.toString('base64') }] }],
      usage: {
        total_input_tokens: 20, total_output_tokens: mediaTokens + 2, total_thought_tokens: 0,
        output_tokens_by_modality: [{ modality: kind, tokens: mediaTokens }, { modality: 'text', tokens: 2 }],
      },
    }),
  };
}

test('uses approved prompt revisions, meters provider usage, and stores labelled image and clip bytes', async () => {
  let videoRequest;
  let poll = 0;
  const edge = async request => {
    assert.equal(request.redirect, 'manual');
    assert.equal(request.headers.get('x-goog-api-key'), env.AI_API_KEY);
    if (request.method === 'GET') {
      assert.equal(request.url, providerUrl + '/interactions/v1_clip');
      poll++;
      if (poll === 1) return new Response(null, { status: 503 });
      const bytes = poll === 2 ? Buffer.from('synthetic invalid MP4') : videoBytes;
      return Response.json(receipt(videoRequest, 'v1_clip', 'completed', bytes));
    }
    assert.equal(request.url, providerUrl + '/interactions');
    const body = await request.json();
    assert.deepEqual(Object.keys(body).sort(), ['background', 'input', 'labels', 'model', 'response_format', 'store']);
    assert.equal(body.background, true);
    assert.equal(body.store, true);
    assert.ok(body.labels.muslin_job);
    const format = body.response_format;
    if (format.type === 'image') {
      assert.deepEqual(body.input, [{ type: 'text', text: 'Soft blue abstract paper texture' }]);
      assert.equal(format.mime_type, 'image/png');
      return Response.json(receipt(body, 'v1_still', 'completed', imageBytes));
    }
    assert.deepEqual(body.input, [{ type: 'text', text: 'A blue paper ribbon slowly turns in empty space' }]);
    assert.equal(format.duration, '3s');
    assert.equal(format.resolution, '360p');
    videoRequest = body;
    return Response.json(receipt(body, 'v1_clip', 'in_progress'));
  };
  const generation = setup(edge);
  const { scope } = generation;
  const quote = (await generation.estimateGeneration(scope, image)).estimate;
  assert.ok(quote.reserveMicros > quote.estimateMicros);
  const still = (await generation.startGeneration(scope, image)).job;
  assert.equal(still.state, 'completed');
  assert.deepEqual(still.inputs, [{ source: image.prompt, grant: { id: grant.id, revision: grant.revision }, terms: grant.terms }]);
  assert.equal(still.useTerms, settings.useTerms);
  assert.equal(still.receipt.meteredMicros, 33_608);
  assert.equal(still.encumberedMicros, still.receipt.meteredMicros);
  assert.equal(still.output.origin.evidenceEligible, false);
  assert.equal(still.output.origin.label, 'AI-generated image');
  const imageObject = await objects.get(still.output.key);
  assert.equal(imageObject.httpMetadata.contentType, 'image/png');
  assert.deepEqual(Buffer.from(await imageObject.arrayBuffer()), imageBytes);

  const started = (await generation.startGeneration(scope, video)).job;
  assert.equal(started.state, 'running');
  assert.equal(started.encumberedMicros, started.estimate.reserveMicros);
  const offlineJob = (await generation.reconcileGeneration(scope, video.key)).job;
  assert.equal(offlineJob.issue, 'provider_unavailable');
  assert.equal(offlineJob.receipt.reference, started.receipt.reference);
  const malformed = (await generation.reconcileGeneration(scope, video.key)).job;
  assert.equal(malformed.state, 'importing');
  assert.equal(malformed.issue, 'invalid_provider_output');
  assert.equal(malformed.output, undefined);
  const clip = (await generation.reconcileGeneration(scope, video.key)).job;
  assert.equal(clip.state, 'completed');
  assert.equal(clip.output.origin.providerReference, 'v1_clip');
  assert.equal(clip.output.origin.label, 'AI-generated video');
  assert.equal(clip.output.origin.evidenceEligible, false);
  assert.equal(clip.receipt.usage.mediaTokens, 5793);
  const videoObject = await objects.get(clip.output.key);
  assert.deepEqual(Buffer.from(await videoObject.arrayBuffer()), videoBytes);
  assert.equal((await generation.getGeneration({ ...scope, workspaceId: 'other' }, video.key)).code, 'job_missing');
});

test('keeps excluded footage, arbitrary inputs, ineligible credentials and prohibited work off the wire', async () => {
  let calls = 0;
  const generation = setup(async () => { calls++; throw new Error('Unexpected outbound call'); });
  const { scope, state } = generation;
  const privateRef = { id: 'private', revision: 'v1' };
  assert.equal((await generation.startGeneration(scope, { ...image, prompt: privateRef })).code, 'input_restricted');
  assert.equal((await generation.startGeneration(scope, { ...image, context: [privateRef] })).code, 'input_restricted');
  assert.equal((await generation.startGeneration(scope, { ...image, referenceUrl: 'https://example.invalid' })).code, 'invalid_request');
  state.env.AI_API_KEY = undefined;
  assert.equal((await generation.startGeneration(scope, image)).code, 'ineligible_credential');
  state.env.AI_API_KEY = env.AI_API_KEY;
  state.settings.externalDeclared = false;
  assert.equal((await generation.startGeneration(scope, image)).code, 'undeclared_external');
  state.settings.externalDeclared = true;
  state.paused = true;
  assert.equal((await generation.startGeneration(scope, image)).code, 'paused');
  state.paused = false;
  state.promotionAllowed = false;
  state.inputs.set('promo:v1', {
    text: 'Blue backdrop for ad', grant: { ...grant, uses: ['paid-social'] },
  });
  assert.equal((await generation.startGeneration(scope, {
    ...image, use: 'paid-social', prompt: { id: 'promo', revision: 'v1' },
  })).code, 'promotion_prohibited');
  assert.equal(calls, 0);
});

test('one idempotency key submits once and the company ceiling serializes different workspaces', async () => {
  let submits = 0;
  let accepted;
  const generation = setup(async request => {
    if (request.method === 'GET') return Response.json(receipt(accepted, 'v1_first', 'completed', imageBytes));
    submits++;
    const body = await request.json();
    const id = submits === 1 ? 'v1_first' : 'v1_second';
    if (submits === 1) accepted = body;
    return Response.json(receipt(body, id, 'in_progress'));
  });
  const { scope, state } = generation;
  const quote = (await generation.estimateGeneration(scope, image)).estimate;
  state.settings.ceilingMicros = quote.reserveMicros + 34_000;
  const other = { ...scope, workspaceId: 'other' };
  const results = await Promise.all([
    generation.startGeneration(scope, image),
    generation.startGeneration(scope, image),
    generation.startGeneration(other, image),
  ]);
  const winner = results[2].ok ? other : scope;
  const loser = winner === scope ? other : scope;
  const winnerJobs = results.filter(result => result.ok).map(result => result.job.id);
  assert.equal(new Set(winnerJobs).size, 1);
  assert.ok(results.some(result => result.code === 'budget_exhausted'));
  assert.equal(submits, 1);
  assert.equal((await generation.startGeneration(winner, { ...image, purpose: 'concept' })).code, 'idempotency_conflict');
  assert.equal((await generation.reconcileGeneration(winner, image.key)).job.state, 'completed');
  assert.equal((await generation.startGeneration(loser, image)).job.state, 'running');
  assert.equal(submits, 2);
});

test('daily provider holds follow the initiating agent across sponsors and share the seed limit', async () => {
  let calls = 0;
  const service = setup(async () => { calls++; throw new Error('Unknown acknowledgement') });
  const { scope } = service;
  const cost = (await service.estimateGeneration(scope, image)).estimate.reserveMicros;
  const today = { day: '2026-12-13', revision: 1, seedMicros: cost * 2, agentMicros: cost };
  const start = (workspaceId, agent, day = today.day) => service.startGeneration({
    ...scope, workspaceId, budget: { ...today, day, agent }
  }, image);
  const results = await Promise.all([start('first', 'media-a'), start('other', 'media-a')]);
  assert.equal(results.filter(x => x.code === 'budget_exhausted').length, 1);
  assert.equal((await start('second', 'media-b')).job.state, 'uncertain');
  assert.equal((await start('third', 'media-c')).code, 'budget_exhausted');
  assert.equal((await start('tomorrow', 'media-a', '2026-12-14')).job.state, 'uncertain');
  assert.equal(calls, 3);
});

test('lost acknowledgement stays charged against the ceiling until correlated provider readback', async () => {
  let original;
  let submits = 0;
  const generation = setup(async request => {
    if (request.method === 'POST') {
      submits++;
      original = await request.json();
      throw new Error('Synthetic disconnect after dispatch');
    }
    const id = request.url.slice(request.url.lastIndexOf('/') + 1);
    if (id === 'v1_missing') return new Response(null, { status: 404 });
    const response = receipt(original, id, 'completed', imageBytes);
    if (id !== 'v1_original') response.labels = { muslin_job: 'different-job' };
    return Response.json(response);
  });
  const { scope, state } = generation;
  state.settings.ceilingMicros = (await generation.estimateGeneration(scope, image)).estimate.reserveMicros + 100;
  const interrupted = (await generation.startGeneration(scope, image)).job;
  assert.equal(interrupted.state, 'uncertain');
  assert.equal(interrupted.issue, 'provider_result_unknown');
  assert.equal((await generation.startGeneration(scope, image)).job.id, interrupted.id);
  assert.equal((await generation.startGeneration(scope, { ...image, key: 'retry' })).code, 'reconciliation_required');
  assert.equal((await generation.startGeneration(scope, { ...image, key: 'other', purpose: 'concept' })).code, 'budget_exhausted');
  assert.equal((await generation.reconcileGeneration(scope, image.key)).code, 'reconciliation_required');
  assert.equal((await generation.reconcileGeneration(scope, image.key, 'v1_other')).code, 'receipt_mismatch');
  const missing = (await generation.reconcileGeneration(scope, image.key, 'v1_missing')).job;
  assert.equal(missing.encumberedMicros, interrupted.encumberedMicros);
  state.paused = true;
  assert.equal((await generation.reconcileGeneration(scope, image.key, 'v1_original')).code, 'paused');
  state.paused = false;
  const resolved = (await generation.reconcileGeneration(scope, image.key, 'v1_original')).job;
  assert.equal(resolved.id, interrupted.id);
  assert.equal(resolved.state, 'completed');
  assert.ok(resolved.encumberedMicros < interrupted.encumberedMicros);
  assert.equal(submits, 1);
});

test('definitive provider refusal frees the reservation and leaves the completed asset intact', async () => {
  let refuse = false;
  const generation = setup(async request => {
    if (refuse) return Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 });
    return Response.json(receipt(await request.json(), 'v1_success', 'completed', imageBytes));
  });
  const { scope } = generation;
  const first = (await generation.startGeneration(scope, image)).job;
  refuse = true;
  const failure = (await generation.startGeneration(scope, { ...image, key: 'new-version' })).job;
  assert.equal(failure.state, 'failed');
  assert.equal(failure.issue, 'provider_refused');
  assert.equal(failure.encumberedMicros, 0);
  assert.equal(failure.output, undefined);
  assert.deepEqual((await generation.getGeneration(scope, image.key)).job.output, first.output);
  assert.ok(await objects.head(first.output.key));
});
