export function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function tag(bytes: Uint8Array, offset: number, label: string): boolean {
  for (let i = 0; i < label.length; i++) {
    if (bytes[offset + i] !== label.charCodeAt(i)) return false;
  }
  return true;
}

export function fourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}
