import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  ContactRecentTicketSummary,
  CreateContactRequest,
  IdentifyContactPayload,
  ListContactsQuery,
  SessionContextInput,
  UpdateContactRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  CUSTOM_FIELD_VALIDATOR,
  type CustomFieldValidatorPort,
} from '../../../common/classification/custom-field-validator.port';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
  type ContactIdentifiedEvent,
  type ContactUpdatedEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import { buildSessionContext } from '../../../common/security/session-context.util';
import {
  normalizeContactEmail,
  verifyContactIdentityHmac,
  type ContactContextEntity,
  type ContactEntity,
  type PaginatedContactsResult,
} from '../domain/contact.entity';
import { CONTACT_REPOSITORY, type ContactRepository } from '../domain/contact.repository';
import {
  CONTACT_TICKETS_LOOKUP,
  type ContactTicketsCursorPage,
  type ContactTicketsLookupPort,
} from '../domain/contact-tickets.port';

export interface ResolveVisitorSessionInput {
  visitorId: string;
  context?: SessionContextInput;
  rawIp?: string | null;
  headerCountry?: string | null;
  identity?: IdentifyContactPayload;
  identitySecret?: string | null;
  isIdentityVerificationRequired?: boolean;
}

export interface IdentifyContactInput {
  currentContactId: string;
  visitorId?: string | null;
  identity: IdentifyContactPayload;
  identitySecret?: string | null;
  isIdentityVerificationRequired?: boolean;
  context?: SessionContextInput;
  rawIp?: string | null;
  headerCountry?: string | null;
}

export interface IdentifyContactResult {
  contact: ContactEntity;
  mergedFromContactId: string | null;
}

@Injectable()
export class ContactsService {
  constructor(
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(CONTACT_TICKETS_LOOKUP)
    private readonly ticketsLookup: ContactTicketsLookupPort,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(CUSTOM_FIELD_VALIDATOR)
    private readonly customFieldValidator?: CustomFieldValidatorPort,
  ) {}

  buildContext(
    context?: SessionContextInput,
    rawIp?: string | null,
    headerCountry?: string | null,
  ): ContactContextEntity {
    return buildSessionContext({
      pageUrl: context?.page_url,
      referrer: context?.referrer,
      userAgent: context?.user_agent,
      rawIp,
      headerCountry,
      keyMaterial: this.config.get('APP_ENCRYPTION_KEY'),
    });
  }

  async resolveVisitorSession(input: ResolveVisitorSessionInput): Promise<ContactEntity> {
    const trimmedVisitorId = input.visitorId.trim();
    if (!trimmedVisitorId) {
      throw new AppError('validation_failed', 'visitor_id is required');
    }

    const now = new Date();
    const capturedContext = this.buildContext(input.context, input.rawIp, input.headerCountry);

    let contact = await this.contactRepo.findByVisitorId(trimmedVisitorId);
    if (!contact) {
      contact = await this.contactRepo.create({
        visitorIds: [trimmedVisitorId],
        lastSeenAt: now,
        lastContext: capturedContext,
        locale: input.context?.language ?? null,
      });
    } else {
      const updated = await this.contactRepo.update(contact.id, {
        lastSeenAt: now,
        lastContext: capturedContext,
        ...(input.context?.language && !contact.locale ? { locale: input.context.language } : {}),
      });
      if (updated) {
        contact = updated;
      }
    }

    if (input.identity) {
      const identified = await this.identifyContact({
        currentContactId: contact.id,
        visitorId: trimmedVisitorId,
        identity: input.identity,
        identitySecret: input.identitySecret,
        isIdentityVerificationRequired: input.isIdentityVerificationRequired,
        context: input.context,
        rawIp: input.rawIp,
        headerCountry: input.headerCountry,
      });
      return identified.contact;
    }

    return contact;
  }

  async identifyContact(input: IdentifyContactInput): Promise<IdentifyContactResult> {
    const current = await this.contactRepo.findById(input.currentContactId);
    if (!current) {
      throw new AppError('not_found', 'Contact not found');
    }

    const normalizedEmail = normalizeContactEmail(input.identity.email);
    const externalId = input.identity.external_id?.trim() ?? null;
    const hmacIdentifier = externalId ?? normalizedEmail;

    const isVerified =
      Boolean(input.identity.hash && input.identitySecret && hmacIdentifier) &&
      verifyContactIdentityHmac(input.identitySecret!, hmacIdentifier!, input.identity.hash!);

    const requireVerification = Boolean(input.isIdentityVerificationRequired);
    const capturedContext =
      input.context || input.rawIp
        ? this.buildContext(input.context, input.rawIp, input.headerCountry)
        : undefined;

    // FR-CON-003: if channel requires verification and hash is missing/invalid,
    // keep contact unverified and NEVER merge into an existing verified contact
    // or overwrite an already-verified contact's identity/history.
    if (requireVerification && !isVerified) {
      if (current.isIdentityVerified) {
        const isolated = await this.contactRepo.create({
          externalId: null,
          name: input.identity.name ?? null,
          email: normalizedEmail,
          phone: input.identity.phone ?? null,
          visitorIds: [],
          isIdentityVerified: false,
          locale: input.identity.locale ?? null,
          customFields: input.identity.attributes ? { ...input.identity.attributes } : {},
          lastSeenAt: new Date(),
          ...(capturedContext ? { lastContext: capturedContext } : {}),
        });
        this.emitIdentified(isolated, null, false);
        return { contact: isolated, mergedFromContactId: null };
      }

      const updatedUnverified = await this.contactRepo.update(current.id, {
        name: input.identity.name ?? current.name,
        email: normalizedEmail ?? current.email,
        phone: input.identity.phone ?? current.phone,
        locale: input.identity.locale ?? current.locale,
        customFields: input.identity.attributes
          ? { ...current.customFields, ...input.identity.attributes }
          : undefined,
        isIdentityVerified: false,
        lastSeenAt: new Date(),
        ...(capturedContext ? { lastContext: capturedContext } : {}),
      });
      const resolved = updatedUnverified ?? current;
      this.emitIdentified(resolved, null, false);
      return { contact: resolved, mergedFromContactId: null };
    }

    // Resolve existing target contact by external_id first, then by email (verified or matching)
    let target: ContactEntity | null = null;
    if (externalId) {
      target = await this.contactRepo.findByExternalId(externalId);
    }
    if (!target && normalizedEmail) {
      const byEmail = await this.contactRepo.findByEmail(normalizedEmail, {
        verifiedOnly: !isVerified && requireVerification,
      });
      if (byEmail && (!byEmail.isIdentityVerified || isVerified || !requireVerification)) {
        target = byEmail;
      }
    }

    if (target && target.id !== current.id) {
      const visitorIdsToLink = [
        ...current.visitorIds,
        ...(input.visitorId ? [input.visitorId] : []),
      ];
      await this.contactRepo.addVisitorIds(target.id, visitorIdsToLink);
      const mergedTarget = await this.contactRepo.update(target.id, {
        externalId: target.externalId ?? externalId,
        name: input.identity.name ?? target.name ?? current.name,
        email: normalizedEmail ?? target.email ?? current.email,
        phone: input.identity.phone ?? target.phone ?? current.phone,
        locale: input.identity.locale ?? target.locale ?? current.locale,
        isIdentityVerified: target.isIdentityVerified || isVerified,
        customFields: {
          ...current.customFields,
          ...target.customFields,
          ...(input.identity.attributes ?? {}),
        },
        lastSeenAt: new Date(),
        ...(capturedContext ? { lastContext: capturedContext } : {}),
      });
      await this.contactRepo.markMergedInto(current.id, target.id);
      const resolved = mergedTarget ?? target;
      this.emitIdentified(resolved, current.id, true);
      return { contact: resolved, mergedFromContactId: current.id };
    }

    // Update current contact in place
    if (input.visitorId && !current.visitorIds.includes(input.visitorId)) {
      await this.contactRepo.addVisitorIds(current.id, [input.visitorId]);
    }

    const updated = await this.contactRepo.update(current.id, {
      externalId: externalId ?? current.externalId,
      name: input.identity.name ?? current.name,
      email: normalizedEmail ?? current.email,
      phone: input.identity.phone ?? current.phone,
      locale: input.identity.locale ?? current.locale,
      isIdentityVerified: current.isIdentityVerified || isVerified,
      customFields: input.identity.attributes
        ? { ...current.customFields, ...input.identity.attributes }
        : undefined,
      lastSeenAt: new Date(),
      ...(capturedContext ? { lastContext: capturedContext } : {}),
    });

    const resolved = updated ?? current;
    this.emitIdentified(resolved, null, false);
    return { contact: resolved, mergedFromContactId: null };
  }

  async updateContextForContact(
    contactId: string,
    context: SessionContextInput,
    rawIp?: string | null,
    headerCountry?: string | null,
  ): Promise<ContactEntity | null> {
    const captured = this.buildContext(context, rawIp, headerCountry);
    return this.contactRepo.update(contactId, {
      lastSeenAt: new Date(),
      lastContext: captured,
    });
  }

  async listContacts(query: ListContactsQuery): Promise<PaginatedContactsResult> {
    return this.contactRepo.list({
      q: query.q,
      email: query.email,
      externalId: query.external_id,
      tagIds: query.tag_ids,
      page: query.page,
      limit: query.limit,
    });
  }

  async createContact(
    actor: AuthenticatedUser,
    input: CreateContactRequest,
    auditCtx: HttpAuditContext,
  ): Promise<ContactEntity> {
    if (input.external_id) {
      const existing = await this.contactRepo.findByExternalId(input.external_id);
      if (existing) {
        throw new AppError('duplicate_resource', 'A contact with this external_id already exists');
      }
    }

    const validatedCustomFields = this.customFieldValidator
      ? await this.customFieldValidator.validateAndSanitize({
          entity: 'contact',
          values: input.custom_fields ?? {},
          mode: 'create',
        })
      : (input.custom_fields ?? {});

    const contact = await this.contactRepo.create({
      externalId: input.external_id ?? null,
      name: input.name ?? null,
      email: input.email ?? null,
      phone: input.phone ?? null,
      avatarUrl: input.avatar_url ?? null,
      locale: input.locale ?? null,
      customFields: validatedCustomFields,
      tagIds: input.tag_ids ?? [],
      notes: input.notes ?? '',
    });

    const auditEvent: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action: 'contact.created',
      entityType: 'contact',
      entityId: contact.id,
      changes: {
        after: {
          external_id: contact.externalId,
          email: contact.email,
          name: contact.name,
        },
      },
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, auditEvent);

    return contact;
  }

  async getContactById(id: string): Promise<ContactEntity> {
    const contact = await this.contactRepo.findById(id);
    if (!contact) {
      throw new AppError('not_found', 'Contact not found');
    }
    return contact;
  }

  async getContactDetail(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ contact: ContactEntity; recentTickets: ContactRecentTicketSummary[] }> {
    const contact = await this.getContactById(id);
    if (actor.authType === 'api_token' && !actor.apiTokenScopes?.includes('tickets:read')) {
      return { contact, recentTickets: [] };
    }
    const recentTickets = await this.ticketsLookup.findRecentTicketsForContact(
      contact.id,
      actor,
      5,
    );
    return { contact, recentTickets };
  }

  async updateContact(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateContactRequest,
    auditCtx: HttpAuditContext,
  ): Promise<ContactEntity> {
    const existing = await this.getContactById(id);
    const rawMergedCustomFields =
      patch.custom_fields !== undefined
        ? { ...existing.customFields, ...patch.custom_fields }
        : undefined;
    const mergedCustomFields =
      rawMergedCustomFields !== undefined && this.customFieldValidator
        ? await this.customFieldValidator.validateAndSanitize({
            entity: 'contact',
            values: rawMergedCustomFields,
            mode: 'update',
            touchedKeys: Object.keys(patch.custom_fields ?? {}),
          })
        : rawMergedCustomFields;

    const updated = await this.contactRepo.update(id, {
      name: patch.name,
      email: patch.email,
      phone: patch.phone,
      avatarUrl: patch.avatar_url,
      locale: patch.locale,
      customFields: mergedCustomFields,
      tagIds: patch.tag_ids,
      notes: patch.notes,
      isBlocked: patch.is_blocked,
    });
    if (!updated) {
      throw new AppError('not_found', 'Contact not found');
    }

    const updatedEvent: ContactUpdatedEvent = {
      contactId: updated.id,
      changes: { ...patch },
    };
    this.events.emit(DOMAIN_EVENTS.CONTACT_UPDATED, updatedEvent);

    if (patch.is_blocked !== undefined && patch.is_blocked !== existing.isBlocked) {
      const auditEvent: AuditRecordEvent = {
        actorType: 'user',
        actorId: actor.id,
        action: patch.is_blocked ? 'contact.blocked' : 'contact.unblocked',
        entityType: 'contact',
        entityId: updated.id,
        changes: {
          before: { is_blocked: existing.isBlocked },
          after: { is_blocked: updated.isBlocked },
        },
        ip: auditCtx.ip,
        userAgent: auditCtx.userAgent,
        requestId: auditCtx.requestId,
      };
      this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, auditEvent);
    }

    return updated;
  }

  async listContactTickets(
    actor: AuthenticatedUser,
    id: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<ContactTicketsCursorPage> {
    await this.getContactById(id);
    return this.ticketsLookup.listTicketsForContact(id, actor, cursor, limit);
  }

  /**
   * Merges `sourceContactId` into `targetContactId` (FR-CON-005, T2.7.4):
   * - Reassigns tickets & contact-authored messages to target
   * - Combines visitor_ids, tag_ids, custom_fields, ticket_count
   * - Soft-deletes source with merged_into_contact_id pointer
   */
  async mergeContacts(
    actor: AuthenticatedUser,
    targetContactId: string,
    sourceContactId: string,
    auditCtx: HttpAuditContext,
  ): Promise<{ contact: ContactEntity; moved_tickets: number }> {
    if (targetContactId === sourceContactId) {
      throw new AppError('business_rule_violated', 'Cannot merge a contact into itself');
    }

    const [target, source] = await Promise.all([
      this.contactRepo.findById(targetContactId),
      this.contactRepo.findById(sourceContactId),
    ]);
    if (!target || !source) {
      throw new AppError('contact_not_found', 'Source or target contact not found');
    }

    const movedTickets = this.ticketsLookup.reassignTicketsForMergedContact
      ? await this.ticketsLookup.reassignTicketsForMergedContact(source.id, target.id)
      : 0;

    if (source.visitorIds.length > 0) {
      await this.contactRepo.addVisitorIds(target.id, source.visitorIds);
    }

    const mergedTags = Array.from(new Set([...target.tagIds, ...source.tagIds]));
    const mergedFields = { ...source.customFields, ...target.customFields };
    const mergedNotes = [target.notes, source.notes]
      .filter((n) => n.trim().length > 0)
      .join('\n\n');

    await this.contactRepo.markMergedInto(source.id, target.id);
    await this.contactRepo.softDelete(source.id, new Date());

    const updatedTarget = await this.contactRepo.update(target.id, {
      name: target.name ?? source.name,
      email: target.email ?? source.email,
      phone: target.phone ?? source.phone,
      externalId: target.externalId ?? source.externalId,
      isIdentityVerified: target.isIdentityVerified || source.isIdentityVerified,
      tagIds: mergedTags,
      customFields: mergedFields,
      notes: mergedNotes,
    });

    if (source.ticketCount > 0) {
      await this.contactRepo.incrementTicketCount(target.id, source.ticketCount);
    }

    const finalTarget = (await this.contactRepo.findById(target.id)) ?? updatedTarget ?? target;

    const auditEvent: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action: 'contact.merged',
      entityType: 'contact',
      entityId: finalTarget.id,
      changes: {
        before: { source_contact_id: source.id, target_contact_id: target.id },
        after: { target_contact_id: finalTarget.id, moved_tickets: movedTickets },
      },
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, auditEvent);

    return { contact: finalTarget, moved_tickets: movedTickets };
  }

  private emitIdentified(
    contact: ContactEntity,
    previousContactId: string | null,
    merged: boolean,
  ): void {
    const event: ContactIdentifiedEvent = {
      contactId: contact.id,
      previousContactId,
      externalId: contact.externalId,
      email: contact.email,
      isIdentityVerified: contact.isIdentityVerified,
      merged,
    };
    this.events.emit(DOMAIN_EVENTS.CONTACT_IDENTIFIED, event);
  }
}
