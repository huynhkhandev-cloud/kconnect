import type {
  LiveBoard,
  LiveBoardQuery,
  LiveAssignment,
  TicketMessageResponse,
  TicketResponse,
} from '@kconnect/shared';
import { listTicketMessages } from '@/features/tickets/api/tickets.api';
import { apiClient } from '@/lib/http/api.client';

export const LIVE_BOARD_KEY = ['live-board'] as const;
export const LIVE_PAGE_SIZE = 30;

export function fetchLiveBoard(view: LiveBoardQuery['view'], page: number, signal: AbortSignal) {
  const params = new URLSearchParams({ view, page: String(page), limit: String(LIVE_PAGE_SIZE) });
  return apiClient.request<LiveBoard>('/live/board?' + params.toString(), { signal });
}

export function assignLiveTicket(id: string, body: LiveAssignment) {
  return apiClient.request<TicketResponse>('/live/tickets/' + id + '/assign', {
    method: 'POST',
    body,
  });
}

// The message endpoint returns chronological pages. Resume from the newest known id.
export async function readConversation(
  ticketId: string,
  known: TicketMessageResponse[],
  signal: AbortSignal,
) {
  const messages = [...known];
  const limit = 100;
  while (!signal.aborted) {
    const afterId = messages.at(-1)?.id;
    const batch = await listTicketMessages(ticketId, { limit, after_id: afterId, signal });
    messages.push(...batch);
    if (batch.length < limit || batch.at(-1)?.id === afterId) break;
  }
  return messages;
}
