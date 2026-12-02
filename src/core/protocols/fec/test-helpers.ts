/** `"a4 09 4e"` -> bytes. Test helper. */
export const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.trim().split(/\s+/), (byte) => parseInt(byte, 16));

/** bytes -> `"a4 09 4e"`. Test helper. */
export const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(' ');
