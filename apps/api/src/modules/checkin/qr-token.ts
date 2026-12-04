import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env';

/**
 * QR confirmation tokens: `<token id>.<HMAC-SHA256(server key, token id)>` (base64url).
 *
 * - The token row stores no secret: the signature is recomputed from a key derived from the
 *   server secret, so a stolen database dump cannot be used to forge or replay QR codes.
 * - It carries no personal data: only an opaque identifier resolved server-side.
 * - Revocation is a flag on the token row; check-ins are unique per booking.
 */
const key = createHmac('sha256', env.JWT_ACCESS_SECRET).update('r13-qr-confirmation-v1').digest();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sign = (tokenId: string) => createHmac('sha256', key).update(tokenId).digest('base64url');

export function encodeToken(tokenId: string): string {
  return `${tokenId}.${sign(tokenId)}`;
}

/** Returns the token id when the signature is valid, null otherwise (constant-time comparison). */
export function decodeToken(token: string): string | null {
  const [tokenId, signature, extra] = token.trim().split('.');
  if (extra !== undefined || !tokenId || !signature || !UUID_RE.test(tokenId)) return null;
  const expected = Buffer.from(sign(tokenId));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? tokenId : null;
}
