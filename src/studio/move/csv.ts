import { invalid } from "./value.ts";

// RFC 4180 quoting, with LF and CRLF accepted and a leading UTF-8 BOM ignored.
export function csvRows(csv: string, limit: number): string[][] {
  const input = csv.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let state: "plain" | "quoted" | "closed" = "plain";
  let start = 0;

  const field = (end: number) => {
    if (row.length === 128 || end - start > 256_000) invalid("csv");
    const raw = input.slice(start, end);
    row.push(state === "closed" ? raw.slice(1, -1).replaceAll('""', '"') : raw);
    state = "plain";
    start = end + 1;
  };
  const finish = () => {
    if (row.length > 1 || row[0] !== "") {
      if (rows.length === limit) invalid("csv");
      rows.push(row);
    }
    row = [];
  };

  for (let offset = 0; offset < input.length; offset++) {
    const char = input[offset];
    if (state === "quoted") {
      if (char === '"' && input[offset + 1] === '"') offset++;
      else if (char === '"') state = "closed";
      continue;
    }
    if (char === ",") field(offset);
    else if (char === "\n" || char === "\r") {
      field(offset);
      finish();
      if (char === "\r" && input[offset + 1] === "\n") offset++;
      start = offset + 1;
    } else if (state === "closed") invalid("csv");
    else if (char === '"') {
      if (offset !== start) invalid("csv");
      state = "quoted";
    }
  }
  if (state === "quoted") invalid("csv");
  if (start < input.length || row.length) {
    field(input.length);
    finish();
  }
  return rows;
}
