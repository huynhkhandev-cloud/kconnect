import { createHmac, timingSafeEqual } from 'node:crypto';
import type { DeviceType } from '@kconnect/shared';

export interface ContactContextEntity {
  pageUrl: string | null;
  referrer: string | null;
  userAgent: string | null;
  ipHash: string | null;
  country: string | null;
  deviceType: DeviceType;
}

export const EMPTY_CONTACT_CONTEXT: ContactContextEntity = {
  pageUrl: null,
  referrer: null,
  userAgent: null,
  ipHash: null,
  country: null,
  deviceType: 'unknown',
};

export interface ContactEntity {
  id: string;
  externalId: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  visitorIds: string[];
  isIdentityVerified: boolean;
  locale: string | null;
  customFields: Record<string, unknown>;
  tagIds: string[];
  notes: string;
  lastSeenAt: Date;
  lastContext: ContactContextEntity;
  ticketCount: number;
  lastAgentId: string | null;
  isBlocked: boolean;
  mergedIntoContactId: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreateContactRecordInput {
  externalId?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  avatarUrl?: string | null;
  visitorIds?: string[];
  isIdentityVerified?: boolean;
  locale?: string | null;
  customFields?: Record<string, unknown>;
  tagIds?: string[];
  notes?: string;
  lastSeenAt?: Date;
  lastContext?: ContactContextEntity;
}

export interface UpdateContactRecordInput {
  externalId?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  avatarUrl?: string | null;
  isIdentityVerified?: boolean;
  locale?: string | null;
  customFields?: Record<string, unknown>;
  tagIds?: string[];
  notes?: string;
  lastSeenAt?: Date;
  lastContext?: ContactContextEntity;
  lastAgentId?: string | null;
  isBlocked?: boolean;
}

export interface ListContactsFilter {
  q?: string;
  email?: string;
  externalId?: string;
  tagIds?: string[];
  page: number;
  limit: number;
}

export interface PaginatedContactsResult {
  items: ContactEntity[];
  total: number;
  page: number;
  limit: number;
}

export function normalizeContactEmail(email: string | null | undefined): string | null {
  if (!email) {
    return null;
  }
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

/**
 * Constant-time verification of HMAC-SHA256 identity hash per FR-CON-003 & docs/09-widget-sdk.md §3.
 */
export function verifyContactIdentityHmac(
  secret: string,
  identifier: string,
  providedHexHash: string,
): boolean {
  if (!secret || !identifier || !providedHexHash) {
    return false;
  }
  const expectedHex = createHmac('sha256', secret).update(identifier).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(providedHexHash.trim().toLowerCase(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}
