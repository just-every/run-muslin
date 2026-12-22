import type { SourceAsset, SourceKey } from "./model.ts";
import { type CsvRow, link, referenceUrl } from "./readers.ts";
import { canonical, sha256 } from "./value.ts";

export const assetIdOf = async (key: SourceKey) => `move_${await sha256(canonical(key))}`;

// Vendors export rows without an ID. What the customer gave and when names the row, so a later
// export of the same collector meets the same record. Signed link values change and are left out.
type Facts = { person?: string; date?: string; text?: string; path?: string; url?: string };
async function rowName({ person, date, text, path, url }: Facts) {
  const facts = [person, date, text, path, url].map((value) => value ?? null);
  return `row-${(await sha256(canonical(facts))).slice(0, 32)}`;
}

export function rowIdentity(cell: CsvRow) {
  const url = cell("mediaUrl")?.trim();
  return rowName({
    person: cell("email")?.trim().toLowerCase() ?? cell("name")?.trim(), date: cell("sourceDate")?.trim(),
    text: cell("text"), path: cell("mediaPath")?.trim(), url: url && referenceUrl(link(url, "media.url")),
  });
}

/** The records its row could have been under. An entry beside the file can add an ID, address, path or link the row lacks. */
export async function rowAssetIds({ kind, source, contributor, sourceDate, text, media }: SourceAsset): Promise<string[]> {
  if (kind !== "proof" || source.stepId) return [];
  const { product, sourceSet } = source;
  const people = [...new Set([contributor?.email?.trim().toLowerCase(), contributor?.name?.trim()])];
  const names = people.flatMap((person) => [undefined, ...media?.paths.slice(0, 4) ?? []].flatMap((path) =>
    [undefined, ...media?.links.slice(0, 4) ?? []].map((url) => rowName({ person, date: sourceDate?.trim(), text, path, url }))));
  return Promise.all(names.map(async (name) => assetIdOf({ product, sourceSet, sourceId: await name })));
}
