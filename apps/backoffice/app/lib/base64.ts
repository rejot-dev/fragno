export function bytesToBase64(bytes: Uint8Array): string {
  // Spreading large arrays into String.fromCharCode overflows the call stack, so encode in chunks.
  const chunkSize = 32_768;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  // Fills one buffer in place: Uint8Array.from over the string first lists every character, which
  // takes several times the decoded size and exhausts a Worker's memory on a few megabytes.
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
