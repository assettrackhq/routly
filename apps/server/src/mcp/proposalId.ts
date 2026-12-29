// Opaque, signed proposal ids: the expiry and a random nonce under the install secret, so a
// tampered or expired id is refused before any stored state is consulted.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

function macOf(exp: string, nonce: string): string {
  return createHmac('sha256', env.secretKey)
    .update(`assistant-proposal:${exp}:${nonce}`)
    .digest('hex')
    .slice(0, 32);
}

export function newProposalId(expiresAt: number): string {
  const exp = Math.ceil(expiresAt / 1000).toString(36);
  const nonce = randomBytes(12).toString('base64url');
  return `p1_${exp}_${nonce}_${macOf(exp, nonce)}`;
}

export function readProposalId(id: string): { expiresAt: number } | null {
  const match = /^p1_([0-9a-z]+)_([A-Za-z0-9_-]{12,24})_([0-9a-f]{32})$/.exec(id);
  if (!match) return null;
  const [, exp, nonce, mac] = match;
  if (!exp || !nonce || !mac) return null;
  const given = Buffer.from(mac);
  const wanted = Buffer.from(macOf(exp, nonce));
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  const seconds = Number.parseInt(exp, 36);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return null;
  return { expiresAt: seconds * 1000 };
}
