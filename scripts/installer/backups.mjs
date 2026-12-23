import { RerError } from '@runeditrun/rer/errors';
import { PortabilityError } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { tombstone } from '@runeditrun/rer/modules/portability/journal';

async function manifest(path) {
 for await (const record of fileRecords(path)) if (record.kind === 'manifest') return record;
}

/** Whether somebody was erased here by the time of the later backup, and the older one was made before its last erasure. */
async function erasedBetween(older, later) {
 const [from, to] = [await manifest(older), await manifest(later)];
 if (from?.sourceIdentity !== to?.sourceIdentity || !(to?.epoch > from?.epoch)) return false;
 const checkpoint = await tombstone(to.sourceIdentity, 'rer_portability_state', { id: 1 });
 return [...from.journal, ...to.journal].includes(checkpoint);
}

/** What customers took back and what was stopped is in the later backup only, so an older one is not put together with it. */
export function wholeRestores(portability) {
 return { ...portability, async import(context) {
  const { path, journal } = context;
  let between = false;
  try { between = Boolean(journal) && await erasedBetween(path, journal); }
  // The restore itself says what is wrong with a file that cannot be read.
  catch (error) { if (!(error instanceof PortabilityError) && error.message !== 'archive_json') throw error; }
  if (between) throw new RerError('restore_refused', 'Restore refused (erasure_epoch): somebody was erased between these two backups. Nothing was changed. '
   + 'Import the later backup alone, with --input and without --journal: it holds everything up to its own date, also what customers took back and what was stopped. '
   + 'If it must be the older one, import that alone and put every stop list saved since into force before anything else. OPERATIONS.md says how, under Restore.', 4);
  return portability.import(context);
 } };
}
