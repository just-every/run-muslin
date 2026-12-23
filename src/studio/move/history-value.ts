import { canonical, invalid, type Json, type Read, str } from "./value.ts";

const credentialKey = /^(?:authorization|cookie|setcookie|password|passphrase|secret|clientsecret|token|tokenhash|accesstoken|refreshtoken|bearertoken|apikey|credential|credentials|privatekey|keymaterial|recipienturl|recipientlink|invitationurl|statusurl|objectkey)$/i;

function safeUrl(match: string): string {
  const url = URL.parse(match);
  if (!url) return match;
  if (/\/(?:contribute|permission|signin|sign-in|invite)(?:\/|$)/i.test(url.pathname)) return "[private link removed]";
  if (url.username || url.password || url.search || url.hash) return url.origin + url.pathname;
  return match;
}

/** Taking one secret out can leave text that looks like another. Go on until nothing changes, because an archive
 *  is refused whole while a single text in it would still change. Every round takes at least one out, so it ends. */
export function historicalText(text: string, preserveOffsets = false): string {
  for (;;) {
    const cleaned = withoutSecrets(text, preserveOffsets);
    if (cleaned === text) return text;
    text = cleaned;
  }
}

function withoutSecrets(text: string, preserveOffsets: boolean): string {
  const replacement = (original: string, safe: string) => {
    if (!preserveOffsets || original === safe) return safe;
    return safe.length <= original.length ? safe.padEnd(original.length) : "*".repeat(original.length);
  };
  return text
    .replace(/https?:\/\/[^\s<>"']+/gi, (url) => replacement(url, safeUrl(url)))
    .replace(/\/(?:contribute|permission|signin|sign-in|invite)\/[^\s<>"']+/gi, (url) => replacement(url, "[private link removed]"))
    .replace(/\bBearer[ \t]+[A-Za-z0-9._~+\/=-]+/gi, (credential) => replacement(credential, "[credential removed]"));
}

// Keep recorded UTF-16 offsets when a private URL appears inside a quotation or its source.
function historicalValue(value: Json, preserveOffsets = false): Json {
  if (typeof value === "string") return historicalText(value, preserveOffsets);
  if (Array.isArray(value)) return value.map((entry) => historicalValue(entry));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !credentialKey.test(key.replaceAll(/[_-]/g, "")))
    .map(([key, entry]) => [key, historicalValue(entry, /^(?:originalText|quotation|text|words)$/.test(key))]));
}

export function historicalJson(value: unknown): Json {
  return historicalValue(JSON.parse(JSON.stringify(value)) as Json);
}

export const historyJson: Read<Json> = (value, field) => {
  const serialized = canonical(value, field, 256_000);
  const parsed = JSON.parse(serialized) as Json;
  if (canonical(historicalValue(parsed), field, 256_000) !== serialized) invalid(field);
  return parsed;
};

export function historyText(limit: number): Read<string> {
  return (value, field) => {
    const text = str(limit)(value, field);
    if (historicalText(text) !== text) invalid(field);
    return text;
  };
}
