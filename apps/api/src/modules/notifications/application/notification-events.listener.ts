import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { AppConfigService } from '../../../common/config/app-config.service';
import {
  DOMAIN_EVENTS,
  type MessageCreatedEvent,
  type SlaStatusTransitionEvent,
  type TicketAssignedEvent,
} from '../../../common/events/domain-events.constants';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import { REALTIME_EMITTER, contactRoom, type RealtimeEmitterPort } from '../../realtime';
import { TEAM_REPOSITORY, type TeamRepository } from '../../teams';
import { TICKET_REPOSITORY, type TicketRepository } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { EmailDebounceService } from './email-debounce.service';
import { NotificationsService } from './notifications.service';

@Injectable()
export class NotificationEventsListener {
  private readonly logger = new Logger(NotificationEventsListener.name);

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly emailDebounce: EmailDebounceService,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    private readonly config: AppConfigService,
    @Optional()
    @Inject(TEAM_REPOSITORY)
    private readonly teamRepo?: TeamRepository,
    @Optional()
    @Inject(REALTIME_EMITTER)
    private readonly realtimeEmitter?: RealtimeEmitterPort,
  ) {}

  private async agent(id: string) {
    const [user] = await this.userRepo.findAllActiveAgents([id]);
    return user;
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_ASSIGNED)
  async handleTicketAssigned(event: TicketAssignedEvent): Promise<void> {
    if (!event.assigneeId || event.assigneeId === event.actorId) {
      return;
    }

    try {
      const [assignee, actor, ticket] = await Promise.all([
        this.agent(event.assigneeId),
        event.actorId ? this.agent(event.actorId) : Promise.resolve(null),
        this.ticketRepo.findById(event.ticketId),
      ]);
      if (!assignee || assignee.status !== 'active') {
        return;
      }

      const ticketCode = ticket?.code ?? event.ticketId;
      await this.notificationsService.createForUser({
        userId: assignee.id,
        type: 'ticket_assigned',
        ticketId: event.ticketId,
        payload: {
          ticket_code: ticketCode,
          subject: ticket?.subject ?? '',
          actor_id: event.actorId,
          actor_name: actor?.fullName ?? null,
        },
      });

      if (
        assignee.availability === 'offline' &&
        (await this.notificationsService.isChannelEnabled(assignee.id, 'ticket_assigned', 'email'))
      ) {
        await this.emailDebounce.dispatchIfAllowed({
          recipientEmail: assignee.email,
          ticketId: event.ticketId,
          template: 'ticket_assigned',
          locale: assignee.locale,
          vars: {
            recipientName: assignee.fullName,
            ticketCode,
            actorName: actor?.fullName ?? null,
            preview: ticket?.subject ?? null,
            ticketUrl: `${this.config.get('DASHBOARD_URL')}/inbox/${event.ticketId}`,
          },
        });
      }
    } catch (err) {
      this.logger.warn(
        { err, ticket_id: event.ticketId },
        'Failed to handle ticket.assigned notification',
      );
    }
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  async handleMessageCreated(event: MessageCreatedEvent): Promise<void> {
    try {
      const ticket = await this.ticketRepo.findById(event.ticketId);
      const ticketCode = ticket?.code ?? event.ticketId;
      const ticketUrl = `${this.config.get('DASHBOARD_URL')}/inbox/${event.ticketId}`;

      // 1. Mention notifications (internal notes / agent messages)
      if (event.mentionUserIds.length > 0) {
        const sender =
          event.senderType === 'agent' && event.senderId ? await this.agent(event.senderId) : null;
        const uniqueMentionIds = Array.from(
          new Set(event.mentionUserIds.filter((uid) => uid !== event.senderId)),
        );
        const mentionedUsers = await this.userRepo.findAllActiveAgents(uniqueMentionIds);

        for (const mentioned of mentionedUsers) {
          if (mentioned.status !== 'active') continue;
          await this.notificationsService.createForUser({
            userId: mentioned.id,
            type: 'mention',
            ticketId: event.ticketId,
            payload: {
              ticket_code: ticketCode,
              message_id: event.messageId,
              actor_id: event.senderId,
              actor_name: sender?.fullName ?? null,
              preview: event.content.slice(0, 140),
            },
          });

          if (
            mentioned.availability === 'offline' &&
            (await this.notificationsService.isChannelEnabled(mentioned.id, 'mention', 'email'))
          ) {
            await this.emailDebounce.dispatchIfAllowed({
              recipientEmail: mentioned.email,
              ticketId: event.ticketId,
              template: 'mention',
              locale: mentioned.locale,
              vars: {
                recipientName: mentioned.fullName,
                ticketCode,
                actorName: sender?.fullName ?? null,
                preview: event.content.slice(0, 180),
                ticketUrl,
              },
            });
          }
        }
      }

      // 2. Customer message -> notify assigned agent (+ email if offline)
      if (event.senderType === 'contact' && event.assigneeId) {
        const assignee = await this.agent(event.assigneeId);
        if (assignee && assignee.status === 'active') {
          await this.notificationsService.createForUser({
            userId: assignee.id,
            type: 'new_message',
            ticketId: event.ticketId,
            payload: {
              ticket_code: ticketCode,
              message_id: event.messageId,
              preview: event.content.slice(0, 140),
            },
          });

          if (
            assignee.availability === 'offline' &&
            (await this.notificationsService.isChannelEnabled(assignee.id, 'new_message', 'email'))
          ) {
            await this.emailDebounce.dispatchIfAllowed({
              recipientEmail: assignee.email,
              ticketId: event.ticketId,
              template: 'new_customer_message',
              locale: assignee.locale,
              vars: {
                recipientName: assignee.fullName,
                ticketCode,
                preview: event.content.slice(0, 180),
                ticketUrl,
              },
            });
          }
        }
      }

      // 3. Public agent reply -> debounced email to customer who has left the page (non-email channels only;
      // email-channel tickets are delivered directly with threading headers by EmailChannelAdapter)
      if (event.senderType === 'agent' && !event.isInternal && ticket?.channelType !== 'email') {
        const contactOnline = this.realtimeEmitter
          ? await this.realtimeEmitter.hasConnectedSocketsForRoom(
              'widget',
              contactRoom(event.contactId),
            )
          : false;

        if (!contactOnline) {
          const contact = await this.contactRepo.findById(event.contactId);
          if (contact?.email) {
            const locale = contact.locale?.startsWith('en') ? 'en' : 'vi';
            await this.emailDebounce.dispatchIfAllowed({
              recipientEmail: contact.email,
              ticketId: event.ticketId,
              template: 'new_customer_message',
              locale,
              vars: {
                recipientName: contact.name,
                ticketCode,
                preview: event.content.slice(0, 180),
              },
            });
          }
        }
      }
    } catch (err) {
      this.logger.warn(
        { err, ticket_id: event.ticketId },
        'Failed to handle message.created notification',
      );
    }
  }

  @OnEvent(DOMAIN_EVENTS.SLA_AT_RISK)
  async handleSlaAtRisk(event: SlaStatusTransitionEvent): Promise<void> {
    await this.dispatchSlaAlert(event, 'sla_at_risk');
  }

  @OnEvent(DOMAIN_EVENTS.SLA_BREACHED)
  async handleSlaBreached(event: SlaStatusTransitionEvent): Promise<void> {
    await this.dispatchSlaAlert(event, 'sla_breached');
  }

  private async dispatchSlaAlert(
    event: SlaStatusTransitionEvent,
    type: 'sla_at_risk' | 'sla_breached',
  ): Promise<void> {
    try {
      const recipientIds = new Set<string>();
      if (event.assigneeId) {
        recipientIds.add(event.assigneeId);
      }

      // Team leads notified on breach, or when ticket is unassigned on at_risk
      if (event.teamId && this.teamRepo && (type === 'sla_breached' || !event.assigneeId)) {
        const members = await this.teamRepo.listMembers(event.teamId);
        for (const member of members) {
          if (member.role === 'lead') {
            recipientIds.add(member.userId);
          }
        }
      }

      // Managers notified on SLA breach (docs/08 §8)
      if (type === 'sla_breached') {
        const agents = await this.userRepo.findAllActiveAgents();
        for (const mgr of agents) {
          if (mgr.role === 'manager' && mgr.status === 'active') recipientIds.add(mgr.id);
        }
      }

      if (recipientIds.size === 0) return;

      const recipients = await this.userRepo.findAllActiveAgents(Array.from(recipientIds));
      const ticketUrl = `${this.config.get('DASHBOARD_URL')}/inbox/${event.ticketId}`;

      for (const user of recipients) {
        if (user.status !== 'active') continue;
        await this.notificationsService.createForUser({
          userId: user.id,
          type,
          ticketId: event.ticketId,
          payload: {
            ticket_code: event.ticketCode,
            policy_id: event.policyId,
            target: event.target,
            due_at: event.dueAt ? event.dueAt.toISOString() : null,
          },
        });

        if (await this.notificationsService.isChannelEnabled(user.id, type, 'email')) {
          await this.emailDebounce.dispatchIfAllowed({
            recipientEmail: user.email,
            ticketId: event.ticketId,
            template: 'ticket_assigned',
            locale: user.locale,
            vars: {
              recipientName: user.fullName,
              ticketCode: event.ticketCode,
              preview:
                type === 'sla_breached'
                  ? `SLA breached (${event.target})`
                  : `SLA at risk (${event.target})`,
              ticketUrl,
            },
          });
        }
      }
    } catch (err) {
      this.logger.warn(
        { err, ticket_id: event.ticketId, type },
        'Failed to dispatch SLA alert notifications',
      );
    }
  }
}
