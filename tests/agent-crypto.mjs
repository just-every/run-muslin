import { createHash, randomUUID, webcrypto } from 'node:crypto';

export const CATALOGUE = 'rer-agent-classes/1';
export function canonical(value) {
 if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
 if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
 return JSON.stringify(value);
}
export async function signJws(privateKey, kid, typ, payload) {
 return signJson(privateKey, kid, typ, JSON.stringify(payload));
}
async function signJson(privateKey, kid, typ, source) {
 const input = [Buffer.from(JSON.stringify({ alg: 'ES256', typ, kid })).toString('base64url'), Buffer.from(source).toString('base64url')].join('.');
 const signature = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(input));
 return `${input}.${Buffer.from(signature).toString('base64url')}`;
}
export function seconds(now) {
 const value = typeof now === 'function' ? now() : now ?? Date.now();
 return Math.floor((value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : value) / 1000);
}
export async function accessToken(context, overrides = {}) {
 const iat = seconds(context.now);
 return signJws(context.signer.privateKey, context.signer.kid, 'at+jwt', {
  iss: context.signer.issuer, aud: `${context.origin}/mcp`, sub: context.person.sub, email: context.person.email.toLowerCase(),
  act: { sub: context.agentId, name: 'Agent door conformance', specialist: context.surface.specialist }, client_id: 'rer-agent-conformance',
  scope: [...new Set([...context.surface.tools.map(tool => tool.scope), ...(context.resourceScopes ?? []), 'events:read'])].join(' '), business: context.business,
  consent: context.consent, jti: randomUUID(), iat, exp: iat + 300, ...overrides,
 });
}
export const autonomousPolicy = () => ({ schema: 'rer-agent-policy/1', catalogue: CATALOGUE, rules: [{ id: 'all', class: '*', do: 'autonomous' }], spend: { none: true } });
export const heldPolicy = () => ({ schema: 'rer-agent-policy/1', catalogue: CATALOGUE, rules: [{ id: 'all', class: '*', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }, { id: 'standard', class: 'standard', do: 'review' }], reviewers: ['sponsor'], spend: { none: true } });
// A revision is immutable evidence. Reuse its signature when a helper caller
// refreshes that revision, including after rejected intermediate proposals.
const revisionSignatures = new WeakMap();
export async function policyEnvelope(context, document, { paused = false, revoked, revision = context.revision + 1, seq = context.seq + 1, ...overrides } = {}, documentSource) {
 const iat = seconds(context.now);
 const claims = {
  business: context.business, revision, document_sha256: createHash('sha256').update(canonical(document)).digest('hex'),
 };
 let signatures = revisionSignatures.get(context.signer.privateKey);
 if (!signatures) revisionSignatures.set(context.signer.privateKey, signatures = new Map());
 const key = canonical({ kid: context.signer.kid, ...claims });
 if (document !== null && !signatures.has(key)) signatures.set(key, signJws(context.signer.privateKey, context.signer.kid, 'rer-agent-policy-revision+jwt', claims));
 const revision_signature = document === null ? null : await signatures.get(key);
 const payload = { v: 1, iss: context.signer.issuer, aud: context.origin, sub: context.signer.installationId, business: context.business, seq, revision, paused, catalogue: CATALOGUE, document, revision_signature, iat, exp: iat + 300, ...(revoked === undefined ? {} : { revoked }), ...overrides };
 // Sign the exact wire document even when the revision digest describes
 // the integer a lossy parser would have seen.
 const source = documentSource === undefined ? JSON.stringify(payload)
  : JSON.stringify({ ...payload, document: null }).replace('"document":null', () => '"document":' + documentSource);
 return { payload, policy: await signJson(context.signer.privateKey, context.signer.kid, 'rer-agent-policy+jwt', source) };
}
export async function renewalEnvelope(context, adopted) {
 const iat = seconds(context.now), payload = { ...adopted, iat, exp: iat + 300 };
 return { payload, policy: await signJws(context.signer.privateKey, context.signer.kid, 'rer-agent-policy+jwt', payload) };
}
