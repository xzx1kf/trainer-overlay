import { parseFecFrame, type AntMessageTypeName, type DataLike, type FecFrameError } from './frame';
import { decodeFecPage, type FecPage } from './pages';

export type FecMessageResult =
  { ok: true; type: AntMessageTypeName; page: FecPage } | { ok: false; error: FecFrameError };

/**
 * Parse and decode one FE-C notification in a single step. Never throws, so
 * it is safe in the notification handler.
 */
export function decodeFecMessage(data: DataLike): FecMessageResult {
  const framed = parseFecFrame(data);
  if (!framed.ok) return framed;
  const decoded = decodeFecPage(framed.frame.page);
  // A parsed frame always holds 8 bytes, so decoding can't fail here.
  if (!decoded.ok) return { ok: false, error: { code: 'wrong-length', message: decoded.error } };
  return { ok: true, type: framed.frame.type, page: decoded.page };
}
