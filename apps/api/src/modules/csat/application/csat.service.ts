import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type {
  CsatRequestResponse,
  CsatResponseDto,
  SubmitEmailCsatRequest,
  SubmitWidgetCsatRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type TicketStatusChangedEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { WorkspacesService } from '../../workspaces';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import { TICKET_REPOSITORY, TicketsService, type TicketRepository } from '../../tickets';
import type { CsatResponseEntity } from '../domain/csat-response.entity';
import {
  CSAT_RESPONSE_REPOSITORY,
  type CsatResponseRepository,
} from '../domain/csat-response.repository';
import { signCsatToken, verifyCsatToken } from '../domain/csat-token.util';

export function presentCsatResponse(entity: CsatResponseEntity): CsatResponseDto {
  return {
    id: entity.id,
    ticket_id: entity.ticketId,
    contact_id: entity.contactId,
    agent_id: entity.agentId,
    team_id: entity.teamId,
    rating: entity.rating,
    comment: entity.comment,
    submitted_at: entity.submittedAt.toISOString(),
  };
}

@Injectable()
export class CsatService {
  private readonly logger = new Logger(CsatService.name);

  constructor(
    @Inject(CSAT_RESPONSE_REPOSITORY)
    private readonly csatRepo: CsatResponseRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    private readonly ticketsService: TicketsService,
    private readonly workspaces: WorkspacesService,
    @Inject(MAIL_PORT)
    private readonly mailPort: MailPort,
    private readonly config: AppConfigService,
  ) {}

  async submitFromWidget(
    contactId: string,
    input: SubmitWidgetCsatRequest,
  ): Promise<CsatResponseEntity> {
    return this.submitRating({
      ticketId: input.ticket_id,
      contactId,
      rating: input.rating,
      comment: input.comment ?? null,
    });
  }

  async submitFromEmailToken(input: SubmitEmailCsatRequest): Promise<CsatResponseEntity> {
    const claims = verifyCsatToken(input.token, this.config.get('JWT_ACCESS_SECRET'));
    // The signed ticket/contact pair also resolves surveys sent before the tenant rollout.
    const ticket = await this.ticketRepo.findById(claims.ticketId);
    if (!ticket || ticket.contactId !== claims.contactId) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }
    const tenant = await this.workspaces.resolveWidgetWorkspace(ticket.channelId);
    const submit = () =>
      this.submitRating({
        ticketId: claims.ticketId,
        contactId: claims.contactId,
        rating: input.rating,
        comment: input.comment ?? null,
      });
    return tenant ? TenantContext.run(tenant, submit) : submit();
  }

  async getForTicket(
    actor: AuthenticatedUser,
    ticketId: string,
  ): Promise<CsatResponseEntity | null> {
    const ticket = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    return this.csatRepo.findByTicketId(ticket.id);
  }

  async requestCsatForTicket(
    actor: AuthenticatedUser,
    ticketId: string,
  ): Promise<CsatRequestResponse> {
    const ticket = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    if (ticket.status !== 'resolved' && ticket.status !== 'closed') {
      throw new AppError(
        'business_rule_violated',
        'CSAT survey can only be requested for resolved or closed tickets',
      );
    }

    const existing = await this.csatRepo.findByTicketId(ticket.id);
    if (existing) {
      throw new AppError(
        'duplicate_resource',
        'Customer has already submitted CSAT for this ticket',
      );
    }

    const surveyUrl = this.buildSurveyUrl(ticket.id, ticket.contactId);
    const contact = await this.contactRepo.findById(ticket.contactId);
    if (contact?.email) {
      await this.sendSurveyEmail(contact.email, contact.name, ticket.code, surveyUrl);
    }

    return {
      sent: true,
      ticket_id: ticket.id,
      survey_url: surveyUrl,
    };
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_STATUS_CHANGED)
  async handleTicketResolved(event: TicketStatusChangedEvent): Promise<void> {
    if (event.to !== 'resolved') return;
    try {
      const ticket = await this.ticketRepo.findById(event.ticketId);
      if (!ticket || ticket.channelType !== 'email') {
        return;
      }
      const existing = await this.csatRepo.findByTicketId(ticket.id);
      if (existing) return;

      const contact = await this.contactRepo.findById(ticket.contactId);
      if (!contact?.email) return;

      const surveyUrl = this.buildSurveyUrl(ticket.id, ticket.contactId);
      await this.sendSurveyEmail(contact.email, contact.name, ticket.code, surveyUrl);
    } catch (err) {
      this.logger.warn({ err, ticketId: event.ticketId }, 'Failed to send automatic CSAT email');
    }
  }

  private async submitRating(params: {
    ticketId: string;
    contactId: string;
    rating: number;
    comment: string | null;
  }): Promise<CsatResponseEntity> {
    const ticket = await this.ticketRepo.findById(params.ticketId);
    if (!ticket || ticket.contactId !== params.contactId) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }
    if (ticket.status !== 'resolved' && ticket.status !== 'closed') {
      throw new AppError(
        'business_rule_violated',
        'CSAT feedback can only be submitted after the ticket is resolved',
      );
    }

    const created = await this.csatRepo.create({
      ticketId: ticket.id,
      contactId: ticket.contactId,
      agentId: ticket.assigneeId,
      teamId: ticket.teamId,
      rating: params.rating,
      comment: params.comment && params.comment.trim().length > 0 ? params.comment.trim() : null,
      submittedAt: new Date(),
    });

    await this.ticketRepo.setCsatResponseId(ticket.id, created.id);
    return created;
  }

  private buildSurveyUrl(ticketId: string, contactId: string): string {
    const token = signCsatToken({
      ticketId,
      contactId,
      secret: this.config.get('JWT_ACCESS_SECRET'),
    });
    const base = this.config.get('DASHBOARD_URL').replace(/\/+$/, '');
    return `${base}/csat?token=${encodeURIComponent(token)}`;
  }

  private async sendSurveyEmail(
    to: string,
    recipientName: string | null,
    ticketCode: string,
    surveyUrl: string,
  ): Promise<void> {
    try {
      await this.mailPort.send({
        to,
        subject: `How did we do on ticket ${ticketCode}?`,
        text: `Hello ${recipientName ?? 'there'},\n\nYour support request (${ticketCode}) has been resolved. Please rate your experience (1–5 stars):\n${surveyUrl}\n\nThank you!`,
      });
    } catch {
      // Non-fatal
    }
  }
}
