import { createHmac } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  DOMAIN_EVENTS,
  type ContactIdentifiedEvent,
} from '../../../common/events/domain-events.constants';
import type { AppConfigService } from '../../../common/config/app-config.service';
import {
  EMPTY_CONTACT_CONTEXT,
  type ContactEntity,
  type CreateContactRecordInput,
  type UpdateContactRecordInput,
} from '../domain/contact.entity';
import type { ContactRepository } from '../domain/contact.repository';
import type { ContactTicketsLookupPort } from '../domain/contact-tickets.port';
import { ContactsService } from './contacts.service';

class InMemoryContactRepository implements ContactRepository {
  private seq = 1;
  readonly store = new Map<string, ContactEntity>();

  async create(input: CreateContactRecordInput): Promise<ContactEntity> {
    const id = `6571a0ee000000000000${String(this.seq++).padStart(4, '0')}`;
    const now = new Date();
    const entity: ContactEntity = {
      id,
      externalId: input.externalId ?? null,
      name: input.name ?? null,
      email: input.email ? input.email.toLowerCase() : null,
      phone: input.phone ?? null,
      avatarUrl: input.avatarUrl ?? null,
      visitorIds: [...(input.visitorIds ?? [])],
      isIdentityVerified: input.isIdentityVerified ?? false,
      locale: input.locale ?? null,
      customFields: { ...(input.customFields ?? {}) },
      tagIds: [...(input.tagIds ?? [])],
      notes: input.notes ?? '',
      lastSeenAt: input.lastSeenAt ?? now,
      lastContext: input.lastContext ?? { ...EMPTY_CONTACT_CONTEXT },
      ticketCount: 0,
      lastAgentId: null,
      isBlocked: false,
      mergedIntoContactId: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      version: 0,
    };
    this.store.set(id, entity);
    return Promise.resolve(entity);
  }

  async findById(id: string): Promise<ContactEntity | null> {
    const item = this.store.get(id);
    return Promise.resolve(item && !item.deletedAt ? item : null);
  }

  async findByIds(ids: string[]): Promise<ContactEntity[]> {
    return Promise.resolve(
      ids
        .map((id) => this.store.get(id))
        .filter((c): c is ContactEntity => Boolean(c && !c.deletedAt)),
    );
  }

  async findByVisitorId(visitorId: string): Promise<ContactEntity | null> {
    for (const contact of this.store.values()) {
      if (
        !contact.deletedAt &&
        !contact.mergedIntoContactId &&
        contact.visitorIds.includes(visitorId)
      ) {
        return Promise.resolve(contact);
      }
    }
    return Promise.resolve(null);
  }

  async findByExternalId(externalId: string): Promise<ContactEntity | null> {
    for (const contact of this.store.values()) {
      if (!contact.deletedAt && !contact.mergedIntoContactId && contact.externalId === externalId) {
        return Promise.resolve(contact);
      }
    }
    return Promise.resolve(null);
  }

  async findByEmail(
    email: string,
    options?: { verifiedOnly?: boolean },
  ): Promise<ContactEntity | null> {
    const lower = email.toLowerCase();
    for (const contact of this.store.values()) {
      if (
        !contact.deletedAt &&
        !contact.mergedIntoContactId &&
        contact.email === lower &&
        (!options?.verifiedOnly || contact.isIdentityVerified)
      ) {
        return Promise.resolve(contact);
      }
    }
    return Promise.resolve(null);
  }

  async list() {
    return Promise.resolve({
      items: [...this.store.values()],
      total: this.store.size,
      page: 1,
      limit: 20,
    });
  }

  async findIdsByQuery(q: string, limit = 50): Promise<string[]> {
    const needle = q.trim().toLowerCase();
    if (!needle) return Promise.resolve([]);
    const matches: string[] = [];
    for (const contact of this.store.values()) {
      if (contact.deletedAt || contact.mergedIntoContactId) continue;
      if (
        contact.name?.toLowerCase().includes(needle) ||
        contact.email?.toLowerCase().includes(needle) ||
        contact.phone?.toLowerCase().includes(needle) ||
        contact.externalId?.toLowerCase().includes(needle)
      ) {
        matches.push(contact.id);
        if (matches.length >= limit) break;
      }
    }
    return Promise.resolve(matches);
  }

  async update(id: string, patch: UpdateContactRecordInput): Promise<ContactEntity | null> {
    const existing = this.store.get(id);
    if (!existing) return Promise.resolve(null);
    const updated: ContactEntity = {
      ...existing,
      ...(patch.externalId !== undefined ? { externalId: patch.externalId } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.email !== undefined
        ? { email: patch.email ? patch.email.toLowerCase() : null }
        : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
      ...(patch.avatarUrl !== undefined ? { avatarUrl: patch.avatarUrl } : {}),
      ...(patch.isIdentityVerified !== undefined
        ? { isIdentityVerified: patch.isIdentityVerified }
        : {}),
      ...(patch.locale !== undefined ? { locale: patch.locale } : {}),
      ...(patch.customFields !== undefined ? { customFields: { ...patch.customFields } } : {}),
      ...(patch.tagIds !== undefined ? { tagIds: [...patch.tagIds] } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.lastSeenAt !== undefined ? { lastSeenAt: patch.lastSeenAt } : {}),
      ...(patch.lastContext !== undefined ? { lastContext: patch.lastContext } : {}),
      ...(patch.lastAgentId !== undefined ? { lastAgentId: patch.lastAgentId } : {}),
      ...(patch.isBlocked !== undefined ? { isBlocked: patch.isBlocked } : {}),
      updatedAt: new Date(),
    };
    this.store.set(id, updated);
    return Promise.resolve(updated);
  }

  async addVisitorIds(id: string, visitorIds: string[]): Promise<ContactEntity | null> {
    const existing = this.store.get(id);
    if (!existing) return Promise.resolve(null);
    existing.visitorIds = Array.from(new Set([...existing.visitorIds, ...visitorIds]));
    return Promise.resolve(existing);
  }

  async markMergedInto(sourceContactId: string, targetContactId: string): Promise<boolean> {
    const source = this.store.get(sourceContactId);
    if (!source) return Promise.resolve(false);
    source.mergedIntoContactId = targetContactId;
    source.externalId = null;
    return Promise.resolve(true);
  }

  async incrementTicketCount(): Promise<void> {
    return Promise.resolve();
  }

  async softDelete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

describe('FR-CON-001..003 & T1.2.2 Visitor resolution and identify merge (unit)', () => {
  const mockConfig = {
    get: () => 'dGVzdC1lbmNyeXB0aW9uLWtleS0zMi1ieXRlcy1sb25n',
  } as unknown as AppConfigService;

  const noopLookup: ContactTicketsLookupPort = {
    findRecentTicketsForContact: () => Promise.resolve([]),
    listTicketsForContact: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
  };

  it('maps a returning visitor_id to the same contact and refreshes last_context without raw IP', async () => {
    const repo = new InMemoryContactRepository();
    const events = new EventEmitter2();
    const service = new ContactsService(repo, noopLookup, mockConfig, events);

    const first = await service.resolveVisitorSession({
      visitorId: 'vis-returning-001',
      context: {
        page_url: 'https://shop.example.com/cart',
        user_agent: 'Mozilla/5.0 Chrome/130.0',
      },
      rawIp: '113.161.50.10',
    });

    const second = await service.resolveVisitorSession({
      visitorId: 'vis-returning-001',
      context: {
        page_url: 'https://shop.example.com/checkout',
        user_agent: 'Mozilla/5.0 Chrome/130.0',
      },
      rawIp: '113.161.50.10',
    });

    expect(second.id).toBe(first.id);
    expect(second.lastContext.pageUrl).toBe('https://shop.example.com/checkout');
    expect(second.lastContext.country).toBe('VN');
    expect(second.lastContext.ipHash).toMatch(/^[a-f0-9]{32}$/);
    expect(JSON.stringify(second)).not.toContain('113.161.50.10');
  });

  it('merges an anonymous visitor into an existing contact by external_id, links visitor_ids, preserves opaque custom fields, and emits contact.identified', async () => {
    const repo = new InMemoryContactRepository();
    const events = new EventEmitter2();
    const emitted: ContactIdentifiedEvent[] = [];
    events.on(DOMAIN_EVENTS.CONTACT_IDENTIFIED, (evt: ContactIdentifiedEvent) => emitted.push(evt));

    const service = new ContactsService(repo, noopLookup, mockConfig, events);

    const existing = await repo.create({
      externalId: 'cust_42',
      name: 'Lan Pham',
      email: 'lan@example.com',
      visitorIds: ['vis-laptop'],
      customFields: { legacy_key: 'keep-me' },
    });

    const anon = await service.resolveVisitorSession({
      visitorId: 'vis-phone',
      context: { page_url: 'https://shop.example.com' },
    });
    expect(anon.id).not.toBe(existing.id);

    const result = await service.identifyContact({
      currentContactId: anon.id,
      visitorId: 'vis-phone',
      identity: {
        external_id: 'cust_42',
        attributes: { opaqueCustomAttr: 'v1' },
      },
    });

    expect(result.contact.id).toBe(existing.id);
    expect(result.mergedFromContactId).toBe(anon.id);
    expect(result.contact.visitorIds).toEqual(expect.arrayContaining(['vis-laptop', 'vis-phone']));
    expect(result.contact.customFields).toEqual({
      legacy_key: 'keep-me',
      opaqueCustomAttr: 'v1',
    });

    // Returning from vis-phone now resolves directly to existing contact
    const resolvedLater = await repo.findByVisitorId('vis-phone');
    expect(resolvedLater?.id).toBe(existing.id);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      contactId: existing.id,
      previousContactId: anon.id,
      externalId: 'cust_42',
      merged: true,
    });
  });

  it('prevents impersonation under FR-CON-003 when identity verification is required and hash is missing/invalid, but merges when HMAC matches', async () => {
    const repo = new InMemoryContactRepository();
    const events = new EventEmitter2();
    const service = new ContactsService(repo, noopLookup, mockConfig, events);
    const channelSecret = 'ch_sec_super_secret_hmac_key_123456';

    const verifiedOwner = await repo.create({
      externalId: 'vip_99',
      email: 'vip@example.com',
      name: 'Verified VIP',
      isIdentityVerified: true,
      visitorIds: ['vis-vip'],
    });

    const attackerAnon = await service.resolveVisitorSession({
      visitorId: 'vis-attacker',
    });

    // Unsigned / forged attempt MUST stay isolated & unverified
    const forged = await service.identifyContact({
      currentContactId: attackerAnon.id,
      visitorId: 'vis-attacker',
      identity: {
        external_id: 'vip_99',
        email: 'vip@example.com',
        hash: '00000000000000000000000000000000',
      },
      identitySecret: channelSecret,
      isIdentityVerificationRequired: true,
    });

    expect(forged.contact.id).toBe(attackerAnon.id);
    expect(forged.contact.id).not.toBe(verifiedOwner.id);
    expect(forged.contact.isIdentityVerified).toBe(false);
    expect(forged.mergedFromContactId).toBeNull();

    // Legitimate HMAC merges cleanly into verifiedOwner
    const validHash = createHmac('sha256', channelSecret).update('vip_99').digest('hex');
    const legitAnon = await service.resolveVisitorSession({ visitorId: 'vis-vip-mobile' });
    const verified = await service.identifyContact({
      currentContactId: legitAnon.id,
      visitorId: 'vis-vip-mobile',
      identity: {
        external_id: 'vip_99',
        hash: validHash,
      },
      identitySecret: channelSecret,
      isIdentityVerificationRequired: true,
    });

    expect(verified.contact.id).toBe(verifiedOwner.id);
    expect(verified.contact.isIdentityVerified).toBe(true);
    expect(verified.contact.visitorIds).toContain('vis-vip-mobile');
  });
});
