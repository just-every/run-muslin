export class MoveError extends Error {
  readonly code: "invalid-input" | "invalid-archive";
  readonly field: string;

  constructor(code: MoveError["code"], field: string) {
    super(`${code}: ${field}`);
    this.name = "MoveError";
    this.code = code;
    this.field = field;
  }
}

export type Read<T> = (value: unknown, field: string) => T;
type Output<R> = R extends Read<infer T> ? T : never;
type Shape<S extends Record<string, Read<unknown>>> = {
  [K in keyof S as undefined extends Output<S[K]> ? never : K]: Output<S[K]>;
} & {
  [K in keyof S as undefined extends Output<S[K]> ? K : never]?: Exclude<Output<S[K]>, undefined>;
};

export function invalid(field: string): never {
  throw new MoveError("invalid-input", field);
}

export function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid(field);
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) invalid(field);
  return value as Record<string, unknown>;
}

export function shape<const S extends Record<string, Read<unknown>>>(fields: S): Read<Shape<S>> {
  return (value, field) => {
    const input = object(value, field);
    const unknown = Object.keys(input).find((key) => !Object.hasOwn(fields, key));
    if (unknown !== undefined) invalid(`${field}.${unknown}`.slice(0, 200));
    const parsed: Record<string, unknown> = {};
    for (const [key, read] of Object.entries(fields)) {
      const item = read(Object.hasOwn(input, key) ? input[key] : undefined, `${field}.${key}`);
      if (item !== undefined) parsed[key] = item;
    }
    return parsed as Shape<S>;
  };
}

export function optional<T>(read: Read<T>): Read<T | undefined> {
  return (value, field) => value === undefined ? undefined : read(value, field);
}

export function list<T>(read: Read<T>, max: number): Read<T[]> {
  return (value, field) => {
    if (!Array.isArray(value) || value.length > max) invalid(field);
    return Array.from(value, (item, index) => read(item, `${field}[${index}]`));
  };
}

export function str(max: number, empty = false): Read<string> {
  return (value, field) => {
    if (typeof value !== "string" || value.length > max || (!empty && !value.trim()) || value.includes("\0")) {
      invalid(field);
    }
    return value;
  };
}

export const id: Read<string> = (value, field) => {
  const result = str(512)(value, field);
  if (result !== result.trim() || /[\x00-\x1f\x7f]/.test(result)) invalid(field);
  return result;
};

export function oneOf<const T extends readonly string[]>(...choices: T): Read<T[number]> {
  return (value, field) => {
    if (typeof value !== "string" || !choices.includes(value)) invalid(field);
    return value as T[number];
  };
}

export function integer(min: number): Read<number> {
  return (value, field) => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) invalid(field);
    return value;
  };
}

export const timestamp: Read<string> = (value, field) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) {
    invalid(field);
  }
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) invalid(field);
  const normalized = time.toISOString();
  if (normalized !== value && normalized.replace(".000Z", "Z") !== value) invalid(field);
  return normalized;
};

export const digest: Read<string> = (value, field) => {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) invalid(field);
  return value;
};

export const path: Read<string> = (value, field) => {
  const name = id(value, field);
  if (/[\\:%?#]/.test(name) || name.split("/").some((part) => !part || part === "." || part === "..")) {
    invalid(field);
  }
  return name;
};

export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function unique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compare);
}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

// Sorted keys make identities independent of property insertion order and runtime locale.
export function canonical(value: unknown, field = "json", limit = 4_000_000): string {
  let remaining = limit;
  const consume = (size: number) => {
    remaining -= size;
    if (remaining < 0) invalid(field);
  };
  const stringify = (item: string | number | boolean | null) => {
    if (typeof item === "string" && item.length > remaining) invalid(field);
    const serialized = JSON.stringify(item);
    consume(serialized.length);
    return serialized;
  };
  const encode = (item: unknown, depth: number): string => {
    if (depth > 32) invalid(field);
    if (item === null || typeof item === "boolean" || typeof item === "string") return stringify(item);
    if (typeof item === "number" && Number.isFinite(item)) return stringify(item);
    if (Array.isArray(item)) {
      consume(2 + Math.max(0, item.length - 1));
      return `[${Array.from(item, (entry) => encode(entry, depth + 1)).join(",")}]`;
    }
    const record = object(item, field);
    const keys = Object.keys(record).sort(compare);
    consume(2 + keys.length + Math.max(0, keys.length - 1));
    return `{${keys.map((key) => `${stringify(key)}:${encode(record[key], depth + 1)}`).join(",")}}`;
  };
  return encode(value, 0);
}

export async function sha256(value: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
