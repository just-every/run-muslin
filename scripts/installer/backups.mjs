import { RerError } from '@runeditrun/rer/errors';
import { PortabilityError } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { tombstone } from '@runeditrun/rer/modules/portability/journal';
import { stoppedBetween, Unreadable } from './stops-between.mjs';

async function manifest(path) {
 for await (const record of fileRecords(path)) if (record.kind === 'manifest') return record;
}

/** Whether somebody was erased here by the time of the later backup, and the older one was made before its last erasure. */
async function erasedBetween(from, to) {
 if (!(to.epoch > from.epoch)) return false;
 const checkpoint = await tombstone(to.sourceIdentity, 'rer_portability_state', { id: 1 });
 return [...from.journal, ...to.journal].includes(checkpoint);
}

/** What happened between two backups of one installation that only the later one knows. */
async function changedBetween(older, later) {
 const [from, to] = [await manifest(older), await manifest(later)];
 if (!from || !to || from.sourceIdentity !== to.sourceIdentity) return;
 if (await erasedBetween(from, to)) return '(erasure_epoch): somebody was erased';
 // Every erasure raises the epoch. With none in between, the dates say which backup is the later one.
 if (to.epoch < from.epoch || to.epoch === from.epoch && to.exportedAt < from.exportedAt) return;
 if (await stoppedBetween(older, later)) return '(later_stops): customers took something back or something was stopped';
}

/** What customers took back and what was stopped is in the later backup only, so an older one is not put together with it. */
export function wholeRestores(portability) {
 return { ...portability, async import(context) {
  const { path, journal } = context;
  let changed;
  try { changed = journal && await changedBetween(path, journal); }
  // The restore itself says what is wrong with a file that cannot be read.
  catch (error) { if (!(error instanceof PortabilityError || error instanceof Unreadable) && error.message !== 'archive_json') throw error; }
  if (changed) throw new RerError('restore_refused', `Restore refused ${changed} between these two backups. Nothing was changed. `
   + 'Import the later backup alone, with --input and without --journal: it holds everything up to its own date, also what customers took back, what was stopped and who wants no more mail. '
   + 'If it must be the older one, import that alone and put every stop list saved since into force before anything else. OPERATIONS.md says how, under Restore.', 4);
  return portability.import(context);
 } };
}
