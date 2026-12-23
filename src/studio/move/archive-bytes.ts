import { Refusal, type Store } from "../store.ts";
import { base64Size } from "../library/input.ts";
import { blobKey, MAX_FILE_BATCH, type PortableFile } from "./files.ts";
import { MAX_FILES } from "./model.ts";

export function encode(bytes: Uint8Array): string {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(raw);
}

export async function importedBytes(store: Store, digest: string): Promise<string> {
  const rows = await store.db.prepare("SELECT data FROM studio_files WHERE digest=? ORDER BY part").bind(digest).all<{ data: string }>();
  if (!rows.results.length) throw new Refusal("Imported original is unavailable", 409);
  return rows.results.map((row) => row.data).join("");
}

// Stop accumulating base64 as soon as the export exceeds the existing portable limits.
export class ArchiveFiles {
  readonly #files = new Map<string, PortableFile>();
  #bytes = 0;

  has(file: Pick<PortableFile, "mimeType" | "sha256">): boolean {
    return this.#files.has(blobKey(file));
  }

  add(file: PortableFile): void {
    if (this.has(file)) return;
    this.#bytes += base64Size(file.base64);
    if (this.#bytes > MAX_FILE_BATCH || this.#files.size >= MAX_FILES) {
      throw new Refusal("This studio holds more than the 1,000 files or 24 MiB one archive can carry, so no archive was made. Nothing is lost. An agent can take every record with asset.search and imported, and each original with assetId and part. For a backup of the whole installation use rer export", 413);
    }
    this.#files.set(blobKey(file), file);
  }

  values(): PortableFile[] {
    return [...this.#files.values()];
  }
}
