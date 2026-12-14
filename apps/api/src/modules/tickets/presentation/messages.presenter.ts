import type { TicketMessageResponse } from '@kconnect/shared';
import type { TicketMessageEntity } from '../domain/ticket-message.entity';

export function presentTicketMessage(message: TicketMessageEntity): TicketMessageResponse {
  return {
    id: message.id,
    ticket_id: message.ticketId,
    sender_type: message.senderType,
    sender_id: message.senderId,
    type: message.type,
    content: message.content,
    is_internal: message.isInternal,
    mention_user_ids: [...message.mentionUserIds],
    attachment_ids: [...message.attachmentIds],
    client_message_id: message.clientMessageId,
    delivery_status: message.deliveryStatus,
    delivered_at: message.deliveredAt ? message.deliveredAt.toISOString() : null,
    read_at: message.readAt ? message.readAt.toISOString() : null,
    edited_at: message.editedAt ? message.editedAt.toISOString() : null,
    created_at: message.createdAt.toISOString(),
    updated_at: message.updatedAt.toISOString(),
  };
}
