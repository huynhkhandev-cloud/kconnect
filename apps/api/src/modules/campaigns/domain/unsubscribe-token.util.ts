import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CampaignChannel } from '@kconnect/shared';

export interface UnsubscribeTokenPayload {
  workspaceId: string;
  customerId: string;
  channel: CampaignChannel;
  address: string;
  campaignId?: string;
}

/**
 * Signs a stateless, tamper-proof HMAC-SHA256 unsubscribe token (S10.7, docs/24 §8 & §9).
 */
export function signUnsubscribeToken(payload: UnsubscribeTokenPayload, secret: string): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string,
  secret: string,
): UnsubscribeTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;

  const expected = createHmac('sha256', secret).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.byteLength !== expBuf.byteLength || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(data, 'base64url').toString('utf8'),
    ) as Partial<UnsubscribeTokenPayload>;
    if (!parsed.workspaceId || !parsed.customerId || !parsed.channel || !parsed.address) {
      return null;
    }
    return parsed as UnsubscribeTokenPayload;
  } catch {
    return null;
  }
}
