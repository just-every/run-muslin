import { mp4, wav, webm } from "../proof/media-formats.ts";
import type { Mime } from "./model.ts";

export function matchesRecording(bytes: Uint8Array, type: Mime): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    switch (type) {
      case "audio/wav": return wav(view) !== null;
      case "audio/mp4":
      case "video/mp4": return mp4(view, type === "video/mp4").valid;
      case "audio/webm":
      case "video/webm": return webm(view, type === "video/webm").valid;
      default: return false;
    }
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}
