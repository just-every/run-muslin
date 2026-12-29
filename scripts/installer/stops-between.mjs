import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { giverAddresses, noByAddress, saysNo, spellings } from '../../src/studio/import-consent.ts';
import { narrows } from '../../src/studio/proof/records.ts';

/** A file that cannot be read to its end. The restore itself says what is wrong with it. */
export class Unreadable extends Error {}

// The tables that hold a stop, or something that a stop can close, and what names a row in each.
const keys = {
 studio_erased: 'asset_id', proof_erased_requests: 'request_id', proof_erased_digests: 'digest',
 studio_library_assets: 'id', studio_records: 'id', studio_import: 'id', agent_door_standing_approvals: 'id',
 proof_requests: 'id', proof_links: 'id', proof_answers: 'id', proof_withdrawals: 'id', proof_grants: 'id',
};
const named = (table, id) => table + '/' + id;
/** Somebody who wants no more mail. Said again on a later day, it is a stop of its own. */
const letters = (table, row) => table === 'studio_records' && row.kind === 'letters';
const nameOf = (table, row) => named(table, row[keys[table]]) + (letters(table, row) ? '/' + JSON.parse(row.body).at.slice(0, 10) : '');

async function* rows(path) {
 try {
  for await (const record of fileRecords(path)) if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row') yield item;
 } catch (cause) { throw new Unreadable(path, { cause }); }
}

/** Whether a row that stays in place is closed: a link, a lasting yes to agents or an imported record. */
function closed(table, row) {
 if (table === 'proof_links' || table === 'agent_door_standing_approvals') return row.revoked_at !== null;
 return table === 'studio_import' && saysNo(JSON.parse(row.body));
}
const contacts = row => spellings(JSON.parse(row.specification).participant.contact);

/** What a backup holds, what of it is closed there, and the people in it. */
async function contents(path) {
 const held = new Set(), stopped = new Set(), people = new Set();
 for await (const { table, row } of rows(path)) {
  if (!Object.hasOwn(keys, table)) continue;
  const name = nameOf(table, row);
  held.add(name);
  if (closed(table, row)) stopped.add(name);
  if (table === 'proof_requests') for (const address of contacts(row)) people.add(address);
  if (table === 'studio_import') {
   const { source, permissions } = JSON.parse(row.body);
   for (const address of giverAddresses(source, permissions)) people.add(address);
  }
 }
 return { held, stopped, people };
}

/** What the later backup holds beyond the older one: whether something was stopped, and new words about uses that may have been given before. */
async function additions(path, { held, stopped, people }) {
 const belongs = new Map(), addresses = new Map(), onPage = new Set(), stops = [], said = [];
 // An erasure and a stop to all mail hold for a person, also one that the older backup does not know.
 let whole = false;
 const stop = (table, id, byPerson = false) => stops.push({ name: named(table, id), byPerson });
 for await (const { table, row } of rows(path)) {
  if (table === 'studio_custody_assets') belongs.set(named('studio_library_assets', row.asset_id), named('proof_requests', row.request_id));
  if (table === 'proof_sources' && row.answer_id !== null) onPage.add('source:' + row.id);
  if (!Object.hasOwn(keys, table)) continue;
  const name = nameOf(table, row), fresh = !held.has(name);
  if (fresh && row.request_id) belongs.set(name, named('proof_requests', row.request_id));
  if (!stopped.has(name) && closed(table, row)) stop(table, row.id, table === 'studio_import');
  if (!fresh) continue;
  if (table === 'studio_erased' || table === 'proof_erased_requests' || table === 'proof_erased_digests' || letters(table, row)) whole = true;
  if (table === 'proof_requests') addresses.set(name, contacts(row));
  if (table === 'studio_import') addresses.set(name, [...noByAddress([JSON.parse(row.body)]).keys()]);
  if (table === 'studio_library_assets' && row.source.startsWith('import:')) belongs.set(name, named('studio_import', row.source.slice(7)));
  if (table === 'proof_withdrawals') stop('proof_answers', row.answer_id, true);
  if (table === 'studio_records' && (row.kind === 'removal' || row.kind === 'removal-request')) stop(table, JSON.parse(row.body).placementId);
  if (table === 'studio_records' && row.kind === 'cancellation') stop('proof_requests', JSON.parse(row.body).requestId);
  if (table === 'studio_records' && row.kind === 'withdrawal') {
   const { grantId, assetId } = JSON.parse(row.body);
   stop(table, grantId);
   stop('studio_library_assets', assetId);
  }
  if (table === 'proof_answers' || table === 'proof_grants') {
   const evidence = JSON.parse(row.evidence), outcome = row.outcome ?? evidence.outcome;
   if (outcome === 'declined' || outcome === 'changes_requested') stop('proof_requests', row.request_id, table === 'proof_answers' && outcome === 'declined');
   else if (held.has(named('proof_requests', row.request_id))) said.push({ requestId: row.request_id, subject: row.subject, outcome, language: evidence.language, scope: evidence.scope, choices: evidence.choices });
  }
 }
 // What the older backup does not hold cannot open there, unless it is about a request or a person that is in it.
 const counts = ({ name, byPerson }) => {
  for (let at = name; at; at = belongs.get(at))
   if (held.has(at) || byPerson && addresses.get(at)?.some(address => people.has(address))) return true;
  return false;
 };
 return { stopped: whole || stops.some(counts), said, onPage };
}

/** Whether new words end or shorten a use that the older backup still gives. */
async function narrowed(path, said, onPage) {
 const wanted = new Set(said.map(({ requestId }) => requestId)), uses = [], offered = new Map();
 for await (const { table, row } of rows(path)) {
  if (table === 'proof_requests' && wanted.has(row.id)) offered.set(row.id, JSON.parse(row.specification).choices);
  if (!wanted.has(row.request_id) || table !== 'proof_answers' && table !== 'proof_grants') continue;
  const evidence = JSON.parse(row.evidence);
  if (table === 'proof_answers') uses.push(...evidence.choices.map(terms => ({ requestId: row.request_id, terms })));
  else if (evidence.outcome === 'granted') uses.push({ requestId: row.request_id, subject: row.subject, terms: evidence });
 }
 return said.some(({ requestId, subject, outcome, language, scope, choices }) => uses.some(use => {
  if (use.requestId !== requestId) return false;
  const page = use.subject === undefined;
  // A letter or a mail is about one source, and about the page when that source came through the page.
  if (subject !== undefined) return (page ? onPage.has(subject) : use.subject === subject) && narrows(use.terms, { outcome, language, scope });
  // A later review changes what was given on the page.
  if (outcome === 'confirmed') return page && choices.some(choice => narrows(use.terms, { outcome: 'granted', ...choice }));
  // A use that was offered on the page and not given there ends an earlier yes from a letter or a mail.
  return !page && offered.get(requestId).some(choice => !choices.some(({ id }) => id === choice.id) && narrows(use.terms, { ...choice, outcome: 'declined' }));
 }));
}

/** Whether the later backup holds a withdrawal, a no, a stop to all mail, an ended permission or a closed link that the older one lacks. */
export async function stoppedBetween(older, later) {
 const { stopped, said, onPage } = await additions(later, await contents(older));
 return stopped || said.length > 0 && await narrowed(older, said, onPage);
}
