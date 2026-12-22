import { base64Size } from "../library/input.ts";
import { matchesRecording } from "./recording-format.ts";
import { matchesMedia } from "./media.ts";
import { mime, type FileRef } from "./model.ts";
import type { StoredOriginal } from "../stored.ts";
import { digest, invalid, optional, path, sha256, shape, str } from "./value.ts";

const MAX_FILE = 16 * 1024 * 1024;
export const MAX_FILE_BATCH = 24 * 1024 * 1024;
const MAX_BASE64 = Math.ceil(MAX_FILE / 3) * 4;
const base64Text = str(MAX_BASE64);
export const fileInput = shape({ path, mimeType: mime, base64: base64Text, sha256: optional(digest) });
export const portableFile = shape({ mimeType: mime, base64: base64Text, sha256: digest });
export type PortableFile = ReturnType<typeof portableFile>;
/** A file of an import: sent in this request, or already in the database because it came in parts. */
export type HeldFile = Pick<PortableFile, "mimeType" | "sha256"> & { stored: StoredOriginal };
export type ImportFile = PortableFile | HeldFile;

export function blobKey(file: Pick<PortableFile, "mimeType" | "sha256">): string {
  return `${file.mimeType}:${file.sha256}`;
}

function decode(base64: string, field: string): Uint8Array<ArrayBuffer> {
  const size = base64Size(base64);
  if (size < 1 || size > MAX_FILE || base64.length % 4 || /[^A-Za-z0-9+/=]/.test(base64) ||
      base64.slice(0, -2).includes("=")) invalid(field);
  // Require canonical padding bits so a digest identifies one wire representation.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  if ((base64.endsWith("==") && (alphabet.indexOf(base64.at(-3)!) & 15)) ||
      (base64.endsWith("=") && !base64.endsWith("==") && (alphabet.indexOf(base64.at(-2)!) & 3))) {
    invalid(field);
  }
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return invalid(field);
  }
  const bytes = new Uint8Array(size);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function verifyFile(
  input: Omit<PortableFile, "sha256"> & { sha256?: string }, field: string, recording = false,
): Promise<PortableFile> {
  const bytes = decode(input.base64, field);
  if (!(recording ? matchesRecording(bytes, input.mimeType) : matchesMedia(bytes, input.mimeType))) invalid(`${field}.mimeType`);
  const hash = await sha256(bytes);
  if (input.sha256 !== undefined && input.sha256 !== hash) invalid(`${field}.sha256`);
  return { mimeType: input.mimeType, sha256: hash, base64: input.base64 };
}

export function reference(path: string, file: ImportFile): FileRef {
  return { path, mimeType: file.mimeType, sha256: file.sha256 };
}
