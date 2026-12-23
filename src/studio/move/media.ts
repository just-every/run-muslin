import { isCaption } from "../library/captions.ts";
import { isOggAudio } from "../library/ogg.ts";
import { matchesRecording } from "./recording-format.ts";
import type { Mime } from "./model.ts";

function ascii(bytes: Uint8Array, start: number, word: string): boolean {
  return start >= 0 && Array.from(word).every((char, offset) => bytes[start + offset] === char.charCodeAt(0));
}

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ ((byte & 1) ? 0xedb88320 : 0);
  return byte;
});

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let offset = start; offset < end; offset++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[offset]!) & 0xff]!;
  return (crc ^ 0xffffffff) >>> 0;
}

function png(bytes: Uint8Array, view: DataView): boolean {
  if (bytes.length < 45 || !ascii(bytes, 0, "\x89PNG\r\n\x1a\n") ||
      view.getUint32(8) !== 13 || !ascii(bytes, 12, "IHDR") ||
      !view.getUint32(16) || !view.getUint32(20)) return false;
  let data = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = view.getUint32(offset);
    const end = offset + 12 + size;
    if (end > bytes.length || crc32(bytes, offset + 4, end - 4) !== view.getUint32(end - 4)) return false;
    if (ascii(bytes, offset + 4, "IDAT") && size > 0) data = true;
    if (ascii(bytes, offset + 4, "IEND")) return size === 0 && data && end === bytes.length;
    offset = end;
  }
  return false;
}

type Box = { type: string; start: number; end: number };
function boxes(view: DataView, start: number, end: number): Box[] | undefined {
  const result: Box[] = [];
  for (let offset = start; offset < end;) {
    if (offset + 8 > end || result.length === 10_000) return;
    const short = view.getUint32(offset);
    const header = short === 1 ? 16 : 8;
    if (offset + header > end) return;
    const size = short === 1 ? Number(view.getBigUint64(offset + 8)) : short || end - offset;
    if (size < header || size > end - offset) return;
    const type = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset + 4, 4));
    result.push({ type, start: offset + header, end: offset + size });
    offset += size;
  }
  return result;
}

function movie(bytes: Uint8Array, view: DataView, mimeType: Mime): boolean {
  const top = boxes(view, 0, bytes.length);
  const moov = top?.find((box) => box.type === "moov");
  if (!moov || !top?.some((box) => box.type === "mdat" && box.end > box.start)) return false;
  const fileType = top.find((box) => box.type === "ftyp");
  if (fileType && fileType.end - fileType.start < 8) return false;
  const quickTime = !!fileType && ascii(bytes, fileType.start, "qt  ");
  if (mimeType === "video/quicktime" ? !!fileType && !quickTime : !fileType || quickTime) return false;
  const tracks = boxes(view, moov.start, moov.end)?.filter((box) => box.type === "trak") ?? [];
  const handlers = tracks.flatMap((track) => {
    const media = boxes(view, track.start, track.end)?.find((box) => box.type === "mdia");
    if (!media) return [];
    return boxes(view, media.start, media.end)?.filter((box) => box.type === "hdlr" && box.end - box.start >= 12) ?? [];
  });
  const video = handlers.some((box) => ascii(bytes, box.start + 8, "vide"));
  return mimeType === "audio/mp4" ? !video && handlers.some((box) => ascii(bytes, box.start + 8, "soun")) : video;
}

function textFormat(bytes: Uint8Array, type: Mime): boolean {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  if (text.includes("\0")) return false;
  // Whatever the library took as captions has to fit into its archive.
  if (type === "text/vtt" && isCaption(bytes, "vtt") || type === "application/x-subrip" && isCaption(bytes, "srt")) return true;
  if (type === "text/vtt") return /^WEBVTT(?:[ \t][^\r\n]*)?(?:\r?\n|$)/.test(text);
  if (type === "application/x-subrip") {
    return /^\s*\d+\r?\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}/.test(text);
  }
  return !!text.trim();
}

function jpeg(bytes: Uint8Array, view: DataView): boolean {
  if (!ascii(bytes, 0, "\xff\xd8") || !ascii(bytes, bytes.length - 2, "\xff\xd9")) return false;
  let frame = false;
  for (let offset = 2; offset + 4 <= bytes.length;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || offset + 2 > bytes.length) return false;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length >= bytes.length - 2) return false;
    if (marker === 0xda) return frame && length >= 6;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (length < 8 || !view.getUint16(offset + 3) || !view.getUint16(offset + 5)) return false;
      frame = true;
    }
    offset += length;
  }
  return false;
}

function wave(bytes: Uint8Array, view: DataView): boolean {
  if (!ascii(bytes, 0, "RIFF") || !ascii(bytes, 8, "WAVE") || view.getUint32(4, true) !== bytes.length - 8) return false;
  let format = false;
  let audio = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + size + size % 2;
    if (end > bytes.length) return false;
    if (ascii(bytes, offset, "fmt ")) {
      format = size >= 16 && !!view.getUint16(start + 2, true) && !!view.getUint32(start + 4, true);
    }
    if (ascii(bytes, offset, "data") && size > 0) audio = true;
    offset = end;
  }
  return offset === bytes.length && format && audio;
}

function mp3(bytes: Uint8Array): boolean {
  let offset = 0;
  if (bytes.length > 10 && ascii(bytes, 0, "ID3")) {
    for (const byte of bytes.subarray(6, 10)) {
      if (byte > 127) return false;
      offset = offset * 128 + byte;
    }
    offset += 10 + (bytes[3] === 4 && (bytes[5]! & 0x10) ? 10 : 0);
  }
  if (offset + 16 >= bytes.length) return false;
  const version = bytes[offset + 1]!;
  const rate = bytes[offset + 2]!;
  return bytes[offset] === 0xff && (version & 0xe6) === 0xe2 && (version & 0x18) !== 0x08 &&
    (rate & 0xf0) !== 0xf0 && (rate & 0x0c) !== 0x0c;
}

export function matchesMedia(bytes: Uint8Array, type: Mime): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (type) {
    case "image/png": return png(bytes, view);
    case "image/jpeg": return jpeg(bytes, view);
    case "image/gif":
      return bytes.length > 14 && (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a")) &&
        !!view.getUint16(6, true) && !!view.getUint16(8, true) && bytes.at(-1) === 0x3b;
    case "image/webp":
      return bytes.length > 20 && ascii(bytes, 0, "RIFF") && view.getUint32(4, true) === bytes.length - 8 &&
        ascii(bytes, 8, "WEBP") && ["VP8 ", "VP8L", "VP8X"].some((tag) => ascii(bytes, 12, tag));
    case "video/mp4":
    case "audio/mp4":
    case "video/quicktime": return movie(bytes, view, type);
    case "audio/webm": return matchesRecording(bytes, type);
    case "video/webm": {
      if (bytes.length < 32 || !ascii(bytes, 0, "\x1a\x45\xdf\xa3")) return false;
      const head = bytes.subarray(4, 256);
      return head.some((byte, index) => byte === 0x42 && ascii(head, index + 1, "\x82\x84webm"));
    }
    case "audio/mpeg": return mp3(bytes);
    case "audio/wav": return wave(bytes, view);
    case "audio/ogg": return isOggAudio(bytes);
    case "application/pdf":
      return ascii(bytes, 0, "%PDF-") && /%%EOF\s*$/.test(new TextDecoder().decode(bytes.slice(-128)));
    case "text/plain":
    case "text/vtt":
    case "application/x-subrip": return textFormat(bytes, type);
  }
}
