'use client';

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { connectAgentSocket, getAgentSocket } from '@/lib/socket/socket.client';
import { LIVE_BOARD_KEY } from '../api/live.api';

export function useLiveUpdates(ticketId: string | null) {
  const [connected, setConnected] = useState(() => Boolean(getAgentSocket()?.connected));
  const queryClient = useQueryClient();
  const clearSession = useAuthStore((state) => state.clearSession);
  const router = useRouter();

  useEffect(() => {
    const socket = connectAgentSocket({
      onSessionRevoked: () => {
        clearSession();
        router.replace('/login?reason=session_revoked');
      },
    });
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refreshConversation = false;
    function schedule(event?: { ticket_id?: string | null }) {
      if (ticketId && event?.ticket_id === ticketId) refreshConversation = true;
      if (timer) return;
      // One ticket mutation can emit several related events in quick succession.
      timer = setTimeout(() => {
        timer = undefined;
        void queryClient.invalidateQueries({ queryKey: LIVE_BOARD_KEY });
        if (refreshConversation) {
          void queryClient.invalidateQueries({ queryKey: ['live-conversation', ticketId] });
          refreshConversation = false;
        }
      }, 150);
    }
    function onConnect() {
      setConnected(true);
      schedule({ ticket_id: ticketId });
    }
    function onDisconnect() {
      setConnected(false);
    }
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('board.updated', schedule);
    socket.on('presence.changed', schedule);
    if (socket.connected) onConnect();
    return () => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('board.updated', schedule);
      socket.off('presence.changed', schedule);
    };
  }, [ticketId, queryClient, router, clearSession]);
  return connected;
}
