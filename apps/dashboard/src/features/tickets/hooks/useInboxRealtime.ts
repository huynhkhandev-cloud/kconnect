'use client';

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TicketMessageResponse } from '@kconnect/shared';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { triggerNotificationAlert } from '@/lib/notifications/browser-notifications.util';
import { connectAgentSocket, getAgentSocket } from '@/lib/socket/socket.client';
import {
  NOTIFICATIONS_QUERY_KEY,
  TICKETS_QUERY_KEY,
  TICKET_COUNTS_QUERY_KEY,
  UNREAD_NOTIFICATIONS_QUERY_KEY,
} from '../api/tickets.api';

export interface TypingState {
  actorName: string;
  ticketId: string;
}

/**
 * Bridges Socket.IO `/agent` realtime events into TanStack Query cache (T1.9.6).
 */
export function useInboxRealtime(activeTicketId: string | null) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);

  const [isConnected, setIsConnected] = useState(() => Boolean(getAgentSocket()?.connected));
  const [typingByTicket, setTypingByTicket] = useState<Record<string, string | null>>({});

  useEffect(() => {
    if (!user) return;

    const socket = connectAgentSocket({
      onSessionRevoked: () => {
        clearSession();
        router.replace('/login?reason=session_revoked');
      },
    });
    if (!socket) return;

    const onConnect = () => setIsConnected(true);
    const onDisconnect = () => setIsConnected(false);

    const onTicketListChange = () => {
      void queryClient.invalidateQueries({ queryKey: TICKETS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: TICKET_COUNTS_QUERY_KEY });
    };

    const onTicketUpdated = (payload: { ticket_id?: string }) => {
      onTicketListChange();
      if (payload?.ticket_id) {
        void queryClient.invalidateQueries({ queryKey: ['ticket', payload.ticket_id] });
      }
    };

    const onMessageCreated = (payload: { message?: TicketMessageResponse }) => {
      const msg = payload?.message;
      if (!msg) return;

      queryClient.setQueryData<TicketMessageResponse[]>(
        ['ticket-messages', msg.ticket_id],
        (prev) => {
          if (!prev) return [msg];
          const exists = prev.some(
            (m) =>
              m.id === msg.id ||
              (msg.client_message_id !== null && m.client_message_id === msg.client_message_id),
          );
          if (exists) {
            return prev.map((m) =>
              m.id === msg.id ||
              (msg.client_message_id !== null && m.client_message_id === msg.client_message_id)
                ? msg
                : m,
            );
          }
          return [...prev, msg];
        },
      );

      setTypingByTicket((prev) => ({ ...prev, [msg.ticket_id]: null }));
      onTicketListChange();

      if (msg.sender_type === 'contact') {
        triggerNotificationAlert('New customer message', msg.content.slice(0, 100));
      }
    };

    const onMessageUpdated = (payload: {
      ticket_id?: string;
      message_ids?: string[];
      delivery_status?: TicketMessageResponse['delivery_status'];
    }) => {
      if (!payload?.ticket_id || !payload.message_ids || !payload.delivery_status) return;
      const idSet = new Set(payload.message_ids);
      queryClient.setQueryData<TicketMessageResponse[]>(
        ['ticket-messages', payload.ticket_id],
        (prev) =>
          prev?.map((m) =>
            idSet.has(m.id) ? { ...m, delivery_status: payload.delivery_status! } : m,
          ),
      );
    };

    const onTypingStarted = (payload: { ticket_id?: string; actor?: { name?: string } }) => {
      if (!payload?.ticket_id) return;
      setTypingByTicket((prev) => ({
        ...prev,
        [payload.ticket_id!]: payload.actor?.name ?? 'Visitor',
      }));
    };

    const onTypingStopped = (payload: { ticket_id?: string }) => {
      if (!payload?.ticket_id) return;
      setTypingByTicket((prev) => ({ ...prev, [payload.ticket_id!]: null }));
    };

    const onNotificationCreated = () => {
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: UNREAD_NOTIFICATIONS_QUERY_KEY });
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('ticket.created', onTicketListChange);
    socket.on('ticket.updated', onTicketUpdated);
    socket.on('ticket.assigned', onTicketUpdated);
    socket.on('ticket.status_changed', onTicketUpdated);
    socket.on('message.created', onMessageCreated);
    socket.on('message.updated', onMessageUpdated);
    socket.on('typing.started', onTypingStarted);
    socket.on('typing.stopped', onTypingStopped);
    socket.on('notification.created', onNotificationCreated);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('ticket.created', onTicketListChange);
      socket.off('ticket.updated', onTicketUpdated);
      socket.off('ticket.assigned', onTicketUpdated);
      socket.off('ticket.status_changed', onTicketUpdated);
      socket.off('message.created', onMessageCreated);
      socket.off('message.updated', onMessageUpdated);
      socket.off('typing.started', onTypingStarted);
      socket.off('typing.stopped', onTypingStopped);
      socket.off('notification.created', onNotificationCreated);
    };
  }, [user, queryClient, clearSession, router]);

  useEffect(() => {
    const socket = getAgentSocket();
    if (!socket || !activeTicketId) return;

    socket.emit('ticket.join', { ticket_id: activeTicketId });
    return () => {
      socket.emit('ticket.leave', { ticket_id: activeTicketId });
    };
  }, [activeTicketId, isConnected]);

  return {
    isConnected,
    typingActorName: activeTicketId ? (typingByTicket[activeTicketId] ?? null) : null,
  };
}
