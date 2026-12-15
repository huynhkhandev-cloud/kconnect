'use client';

import { useParams } from 'next/navigation';
import { InboxWorkbench } from '@/features/tickets/components/InboxWorkbench';

export default function InboxTicketPage() {
  const params = useParams<{ ticketId: string }>();
  return <InboxWorkbench initialTicketId={params?.ticketId ?? null} />;
}
