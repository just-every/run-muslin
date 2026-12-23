import { csvRows } from "./csv.ts";
import { contributor, knownUse, legacyConsent, MAX_FILES, MAX_ITEMS, type Product, product, proofProduct, suppliedPermission } from "./model.ts";
import { digest, id, integer, invalid, list, object, oneOf, optional, path, shape, str, timestamp } from "./value.ts";

const media = shape({
  path: optional(path), url: optional(str(4096)), expiresAt: optional(timestamp), sha256: optional(digest),
});
export type MediaInput = ReturnType<typeof media>;

const content = {
  title: optional(str(4096)), text: optional(str(128_000)), legacyUrl: optional(str(4096)),
  media: optional(media), attachments: optional(list(path, 100)),
  permissions: optional(list(suppliedPermission, 100)), uses: optional(list(knownUse, 100)),
};

const step = shape({ sourceId: id, position: optional(integer(1)), ...content });
const entry = shape({
  sourceId: optional(id), ...content, csvRow: optional((value, field) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_ITEMS) invalid(field);
    return value;
  }),
  contributor: optional(contributor), sourceDate: optional(str(256)), legacyConsent: optional(legacyConsent),
  steps: optional(list(step, 100)),
});
export type Item = ReturnType<typeof entry>;
// An entry that adds to a row of a file without IDs is named by that row.
export function item(value: unknown, field: string): Item {
  const result = entry(value, field);
  if (result.sourceId === undefined && result.csvRow === undefined && field !== "csv") invalid(`${field}.sourceId`);
  return result;
}

const aliases = {
  sourceId: ["id", "testimonial id", "response id"],
  title: ["title", "headline"],
  text: ["testimonial", "text", "content", "message", "response", "transcript"],
  name: ["name", "customer name", "respondent name", "full name"],
  email: ["email", "email address", "customer email", "respondent email"],
  company: ["company", "company name"],
  role: ["role", "job title", "position"],
  sourceDate: ["created at", "submitted at", "date", "timestamp"],
  mediaPath: ["media path", "file path", "video file"],
  mediaUrl: ["video url", "media url", "video link", "video download url"],
  mediaExpiresAt: ["media expires at", "video expires at"],
  mediaSha256: ["media sha256", "video sha256"],
  legacyUrl: ["testimonial url", "response url", "source url", "permalink"],
  consentChoice: ["consent", "release consent", "consent given", "agreed to release"],
  consentTerms: ["consent text", "consent terms", "release text", "release terms"],
  consentDate: ["consent date", "consent timestamp", "release date", "consented at"],
  consentEvidence: ["consent evidence", "consent receipt", "signed release", "release url"],
  type: ["type", "testimonial type", "response type", "is video"],
} as const;

type Column = keyof typeof aliases;
const columns = Object.keys(aliases) as Column[];
const productAliases: Partial<Record<Product, Partial<Record<Column, readonly string[]>>>> = {
  senja: { text: ["testimonial text", "quote"], mediaUrl: ["video download link", "video", "video mp4 url"], role: ["customer tagline"] },
  "testimonial.to": {
    name: ["user name"], email: ["user email"], role: ["user title"], title: ["review title"], sourceDate: ["review date"],
    text: ["testimonial message", "testimonial content", "review body"], mediaUrl: ["video", "video link", "download video"],
    consentChoice: ["permission", "consent to publish"],
  },
  "vocal-video": {
    sourceId: ["respondent id", "submission id"], mediaUrl: ["raw video url", "download url"],
    name: ["respondent full name"], consentChoice: ["release agreed"], consentTerms: ["custom release"],
    sourceDate: ["response date", "date submitted", "submitted on"],
  },
};

const passthrough = (value: unknown) => value;
export const envelope = shape({
  product, sourceSet: id, asOf: timestamp, csv: optional(str(2_000_000)),
  columns: optional(object), items: optional(list(passthrough, MAX_ITEMS)),
  files: optional(list(passthrough, MAX_FILES)),
  origin: optional(oneOf("company", "unverified")), rightsRef: optional(str(2048)),
});

export function readCsv(csv: string, product: Product, overrides?: Record<string, unknown>) {
  if (!proofProduct(product)) invalid("csv");
  const [header, ...rows] = csvRows(csv, MAX_ITEMS + 1);
  if (!header) invalid("csv.header");
  const normalized = header.map((name) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim().replace(/[_.-]+/g, " ").replace(/\s+/g, " "));
  if (new Set(normalized).size !== header.length) invalid("csv.header");
  const indexes = new Map<Column, number>();
  for (const key of Object.keys(overrides ?? {})) {
    if (!Object.hasOwn(aliases, key)) invalid("columns");
  }
  for (const key of columns) {
    const explicit = overrides?.[key];
    const names = productAliases[product]?.[key] ?? [];
    const index = explicit === undefined
      ? [...names, ...aliases[key]].map((name) => normalized.indexOf(name)).find((found) => found >= 0)
      : header.indexOf(str(512)(explicit, "columns"));
    if (index === -1) invalid("columns");
    if (index !== undefined) indexes.set(key, index);
  }
  if (!indexes.size) invalid("csv.header");
  const read = new Set(indexes.values());
  const attachments = product === "senja" ? normalized.indexOf("attachments") : -1;
  return { unreadColumns: header.filter((_, index) => !read.has(index)), hasIds: indexes.has("sourceId"), rows: rows.map((row) => {
    if (row.length !== header.length) return null;
    const cell = (key: Column) => {
      const index = indexes.get(key);
      if (index === undefined || !row[index]?.trim()) return undefined;
      return row[index];
    };
    // Ratings, tags and hidden form fields stay with the record under the name the old product gave them.
    const others = header.flatMap((column, index) => !read.has(index) && column.trim() && row[index]?.trim()
      ? [{ column, value: withoutSecrets(row[index]!) }] : []);
    return Object.assign(cell, { others, attached: row[attachments]?.split(",").map((url) => url.trim()).filter(Boolean) ?? [] });
  }) };
}

// A signed link stops working and can carry a key, so its query is left out here as everywhere else.
const withoutSecrets = (value: string) => value.replace(/(https?:\/\/[^\s,?#]+)(?:[?#][^\s,]*)?/g, "$1");

export type CsvRow = ((key: Column) => string | undefined) & { others: { column: string; value: string }[]; attached: string[] };
export function csvItem(cell: CsvRow, supplement?: Item): Item {
  const type = cell("type")?.trim().toLowerCase();
  const path = cell("mediaPath")?.trim();
  // Senja lists the answer to the first question under attachments, beside any pictures.
  const url = cell("mediaUrl")?.trim() ?? cell.attached.find((entry) => /\.(mp4|mov|m4v|webm)([?#]|$)/i.test(entry))
    ?? (cell("text") === undefined && supplement?.text === undefined ? cell.attached.find((entry) => /^https?:/i.test(entry)) : undefined);
  const expiresAt = cell("mediaExpiresAt")?.trim();
  const sha256 = cell("mediaSha256")?.trim().toLowerCase();
  const media = path || url || expiresAt || sha256 || /^(video|audio)( testimonial| response)?$|^true$/.test(type ?? "")
    ? { path, url, expiresAt, sha256 }
    : undefined;
  const contributor = { name: cell("name"), company: cell("company"), email: cell("email"), role: cell("role") };
  const sourceId = cell("sourceId")?.trim();
  if (sourceId && supplement?.sourceId && sourceId !== supplement.sourceId) invalid("csv.sourceId");
  if (sha256 && supplement?.media?.sha256 && sha256 !== supplement.media.sha256) invalid("csv.mediaSha256");

  const legacyConsent = {
    choice: cell("consentChoice"), terms: cell("consentTerms"), date: cell("consentDate"), evidence: cell("consentEvidence"),
  };
  const text = cell("text");
  if (text !== undefined && supplement?.text !== undefined && text !== supplement.text) invalid("csv.text");

  return item({
    sourceId: sourceId ?? supplement?.sourceId,
    title: cell("title"), text, legacyUrl: cell("legacyUrl")?.trim(),
    sourceDate: cell("sourceDate"), ...supplement, ...(sourceId && { sourceId }),
    legacyConsent: { ...legacyConsent, ...supplement?.legacyConsent },
    media: supplement?.media ? { ...media, ...supplement.media } : media,
    contributor: { ...contributor, ...supplement?.contributor },
  }, "csv");
}

export function link(value: string, field: string): URL {
  if (/[\s\x00-\x1f\x7f\\]/.test(value)) invalid(field);
  let result: URL;
  try {
    result = new URL(value);
  } catch {
    return invalid(field);
  }
  if (!["https:", "http:"].includes(result.protocol) || result.username || result.password) invalid(field);
  return result;
}

export function referenceUrl(url: URL): string {
  return url.origin + url.pathname;
}

export function linkExpiry(url: URL): number | undefined {
  const query = url.searchParams;
  const absolute = query.get("Expires");
  if (absolute && /^\d{1,12}$/.test(absolute)) return Number(absolute) * 1000;
  const signedDate = query.get("X-Amz-Date") ?? query.get("X-Goog-Date");
  const duration = query.get("X-Amz-Expires") ?? query.get("X-Goog-Expires");
  const parts = signedDate?.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/);
  if (parts && duration && /^\d{1,7}$/.test(duration)) {
    const [, year, month, day, hour, minute, second] = parts;
    return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`) + Number(duration) * 1000;
  }
  const azure = query.has("sig") ? query.get("se") : null;
  if (azure && /^\d{4}-\d\d-\d\dT/.test(azure)) return Date.parse(azure);
}
