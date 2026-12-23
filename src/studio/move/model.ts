import { digest, id, integer, list, oneOf, optional, path, shape, str, timestamp } from "./value.ts";

export const MAX_ITEMS = 1000;
export const MAX_FILES = 1000;
export const product = oneOf(
  "screen-studio", "canva", "arcade", "supademo", "media-library",
  "senja", "testimonial.to", "vocal-video", "company",
);
export type Product = ReturnType<typeof product>;

export function proofProduct(value: Product): boolean {
  return value === "senja" || value === "testimonial.to" || value === "vocal-video" || value === "company";
}

export const mime = oneOf(
  "video/mp4", "video/quicktime", "video/webm", "image/png", "image/jpeg", "image/webp", "image/gif",
  "audio/mpeg", "audio/mp4", "audio/wav", "audio/webm", "audio/ogg", "text/vtt", "application/x-subrip", "application/pdf", "text/plain",
);
export type Mime = ReturnType<typeof mime>;

export const fileRef = shape({ path, mimeType: mime, sha256: digest });
export type FileRef = ReturnType<typeof fileRef>;

export const sourceKey = shape({ product, sourceSet: id, sourceId: id, stepId: optional(id) });
export type SourceKey = ReturnType<typeof sourceKey>;

export const contributor = shape({
  name: optional(str(1000)), email: optional(str(320)), company: optional(str(1000)), role: optional(str(1000)),
});

export const legacyConsent = shape({
  choice: optional(str(4096)), terms: optional(str(128_000)), date: optional(str(256)), evidence: optional(str(4096)),
});

export const knownUse = shape({
  id, destination: str(4096), observedState: oneOf("live", "removed", "expired", "delivered", "unknown"),
  observedAt: optional(timestamp), externalVersion: optional(id),
});

export const asset = shape({
  id, source: sourceKey, kind: oneOf("creative", "proof"), visibility: oneOf("private"),
  title: optional(str(4096)), text: optional(str(128_000)), contributor: optional(contributor),
  sourceDate: optional(str(256)), legacyConsent: optional(legacyConsent), stepPosition: optional(integer(1)),
  // The moment its title, company and role were read. A later import corrects them.
  describedAt: optional(timestamp),
  // What the old product exported and nothing here has a field for, such as a rating or tags.
  otherColumns: optional(shape({ asOf: timestamp, values: list(shape({ column: str(256_000), value: str(256_000) }), 128) })),
  legacyLinks: list(str(4096), 100), uses: list(knownUse, 100), attachmentPaths: list(path, 100), attachments: list(fileRef, 100),
  media: optional(shape({
    paths: list(path, 100), links: list(str(4096), 100), expectedSha256: optional(digest),
  })),
  original: optional(fileRef),
});
export type SourceAsset = ReturnType<typeof asset>;

const openDate = optional((value, field) => value === null ? null : timestamp(value, field));
const scope = shape({
  publisher: optional(id), channel: optional(id), purpose: optional(id), audience: optional(id),
  territory: optional(id), edits: optional(list(id, 30)), attribution: optional(str(4096, true)),
  disclosure: optional(str(4096, true)), startsAt: openDate, endsAt: openDate,
});

const permissionFields = {
  version: integer(1), action: oneOf("recording", "publication"),
  decision: oneOf("allowed", "declined", "withdrawn", "unknown"),
  authority: optional(id), terms: optional(str(128_000)), recordedAt: optional(timestamp),
  scope: optional(scope), reference: optional(str(4096)), evidencePath: optional(path),
  subject: optional(oneOf("text", "original")), sourceSha256: optional(digest),
};

export const suppliedPermission = shape({ sourceId: id, ...permissionFields });
export const permission = shape({ id, assetId: id, sourceId: id, ...permissionFields });
export type PermissionEvidence = ReturnType<typeof permission>;
export type SuppliedPermission = ReturnType<typeof suppliedPermission>;
