import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  contactTicketsQuerySchema,
  createContactRequestSchema,
  listContactsQuerySchema,
  mergeContactRequestSchema,
  objectIdSchema,
  updateContactRequestSchema,
  type ContactDetailResponse,
  type ContactRecentTicketSummary,
  type ContactResponse,
  type ContactTicketsQuery,
  type CreateContactRequest,
  type ListContactsQuery,
  type MergeContactRequest,
  type UpdateContactRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { AllowApiToken, CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  withCursorMeta,
  withPageMeta,
  type PaginatedResult,
} from '../../../common/http/envelope.decorator';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { ContactsService } from '../application/contacts.service';
import { presentContact, presentContactDetail } from './contacts.presenter';

@Controller('contacts')
export class ContactsController {
  constructor(private readonly contactsService: ContactsService) {}

  @Get()
  @AllowApiToken('contacts:read')
  async listContacts(
    @Query(new ZodValidationPipe(listContactsQuerySchema)) query: ListContactsQuery,
  ): Promise<PaginatedResult<ContactResponse, { page: number; limit: number; total: number }>> {
    const result = await this.contactsService.listContacts(query);
    return withPageMeta(result.items.map(presentContact), {
      page: result.page,
      limit: result.limit,
      total: result.total,
    });
  }

  @Post()
  @AllowApiToken('contacts:write')
  @HttpCode(HttpStatus.CREATED)
  async createContact(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createContactRequestSchema)) body: CreateContactRequest,
    @Req() req: Request,
  ): Promise<ContactResponse> {
    const contact = await this.contactsService.createContact(
      actor,
      body,
      extractHttpAuditContext(req),
    );
    return presentContact(contact);
  }

  @Get(':id')
  @AllowApiToken('contacts:read')
  async getContact(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<ContactDetailResponse> {
    const { contact, recentTickets } = await this.contactsService.getContactDetail(actor, id);
    return presentContactDetail(contact, recentTickets);
  }

  @Patch(':id')
  @AllowApiToken('contacts:write')
  async updateContact(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateContactRequestSchema)) body: UpdateContactRequest,
    @Req() req: Request,
  ): Promise<ContactResponse> {
    const contact = await this.contactsService.updateContact(
      actor,
      id,
      body,
      extractHttpAuditContext(req),
    );
    return presentContact(contact);
  }

  @Get(':id/tickets')
  @AllowApiToken('contacts:read', 'tickets:read')
  async listContactTickets(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Query(new ZodValidationPipe(contactTicketsQuerySchema)) query: ContactTicketsQuery,
  ): Promise<
    PaginatedResult<
      ContactRecentTicketSummary,
      { limit: number; next_cursor: string | null; has_more: boolean }
    >
  > {
    const page = await this.contactsService.listContactTickets(
      actor,
      id,
      query.cursor,
      query.limit,
    );
    return withCursorMeta(page.items, {
      limit: query.limit,
      next_cursor: page.nextCursor,
      has_more: page.hasMore,
    });
  }

  @Post(':id/merge')
  @Roles('manager', 'admin')
  @HttpCode(HttpStatus.OK)
  async mergeContact(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(mergeContactRequestSchema)) body: MergeContactRequest,
    @Req() req: Request,
  ): Promise<ContactResponse> {
    const { contact } = await this.contactsService.mergeContacts(
      actor,
      id,
      body.source_contact_id,
      extractHttpAuditContext(req),
    );
    return presentContact(contact);
  }
}
