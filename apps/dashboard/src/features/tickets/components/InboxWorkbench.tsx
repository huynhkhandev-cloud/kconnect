'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  renderCannedTemplate,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type CannedResponseDto,
  type TicketPriority,
  type TicketResponse,
  type TicketStatus,
} from '@kconnect/shared';
import {
  ArrowRightLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Lock,
  MessageSquare,
  Paperclip,
  Search,
  Send,
  Sparkles,
  UserCheck,
  UserCircle2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorBanner,
  Input,
  Select,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { suggestTicketAiReply } from '@/features/ai-knowledge/api/ai-knowledge.api';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { listKbArticles } from '@/features/kb/api/kb.api';
import { ApiClientError } from '@/lib/http/api.client';
import { getAgentSocket } from '@/lib/socket/socket.client';
import { cn } from '@/lib/utils/cn.util';
import {
  CANNED_RESPONSES_QUERY_KEY,
  TICKETS_QUERY_KEY,
  TICKET_COUNTS_QUERY_KEY,
  applyTicketSuggestion,
  changeTicketStatus,
  claimTicket,
  createSavedView,
  deleteSavedView,
  dismissTicketSuggestion,
  executeBulkTicketAction,
  getContactDetail,
  getTicketById,
  getTicketCounts,
  getTicketSuggestion,
  listCannedResponses,
  listCategories,
  listSavedViews,
  listTags,
  listTeamsForTransfer,
  listTicketActivities,
  listTicketCustomFields,
  listTicketMessages,
  listTickets,
  listUsersForTransfer,
  markTicketRead,
  sendTicketMessage,
  transferTicket,
  updateContactNotes,
  updateTicket,
  uploadAttachmentFile,
  type InboxViewKey,
} from '../api/tickets.api';
import { useInboxRealtime } from '../hooks/useInboxRealtime';

const VIEW_TABS: Array<{ key: InboxViewKey; label: string }> = [
  { key: 'mine', label: 'My tickets' },
  { key: 'unassigned', label: 'Unassigned' },
  { key: 'team', label: 'Team queue' },
  { key: 'all', label: 'All tickets' },
];

const PRIORITY_TONE: Record<TicketPriority, 'neutral' | 'info' | 'warning' | 'danger'> = {
  low: 'neutral',
  normal: 'info',
  high: 'warning',
  urgent: 'danger',
};

const STATUS_TONE: Record<TicketStatus, 'neutral' | 'info' | 'warning' | 'success'> = {
  new: 'info',
  open: 'success',
  pending: 'warning',
  resolved: 'neutral',
  closed: 'neutral',
};

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.max(0, Math.floor(diffMs / 60_000));
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

function formatSlaCountdown(ticket: TicketResponse): {
  label: string;
  tone: 'neutral' | 'info' | 'warning' | 'danger' | 'success';
} | null {
  const status = ticket.sla.status;
  if (status === 'none') return null;
  if (status === 'met') return { label: 'SLA Met', tone: 'success' };
  const targetIso = ticket.first_response_at
    ? ticket.sla.resolution_due_at
    : (ticket.sla.first_response_due_at ?? ticket.sla.resolution_due_at);
  if (status === 'breached') return { label: 'SLA Breached', tone: 'danger' };
  if (!targetIso)
    return { label: `SLA ${status}`, tone: status === 'at_risk' ? 'warning' : 'info' };
  const diffMin = Math.round((new Date(targetIso).getTime() - Date.now()) / 60_000);
  const timeText =
    diffMin <= 0
      ? 'overdue'
      : diffMin < 60
        ? `${diffMin}m left`
        : `${Math.floor(diffMin / 60)}h ${diffMin % 60}m left`;
  return {
    label: status === 'at_risk' ? `At risk · ${timeText}` : `SLA · ${timeText}`,
    tone: status === 'at_risk' ? 'warning' : 'info',
  };
}

export interface InboxWorkbenchProps {
  initialTicketId?: string | null;
}

export function InboxWorkbench({ initialTicketId = null }: InboxWorkbenchProps) {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const currentUser = useAuthStore((s) => s.user);

  const [activeView, setActiveView] = useState<InboxViewKey>('all');
  const [statusFilter, setStatusFilter] = useState<string>('__all__');
  const [categoryFilter, setCategoryFilter] = useState<string>('__all__');
  const [tagFilter, setTagFilter] = useState<string>('__all__');
  const [searchText, setSearchText] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(initialTicketId);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [saveViewName, setSaveViewName] = useState('');
  const [showSaveView, setShowSaveView] = useState(false);
  const canBulk = useAuthStore((s) => s.permissions.includes('tickets:bulk'));
  const [customFieldDrafts, setCustomFieldDrafts] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const [composerMode, setComposerMode] = useState<'text' | 'note'>('text');
  const [composerText, setComposerText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [cannedOpen, setCannedOpen] = useState(false);
  const [cannedQuery, setCannedQuery] = useState('');
  const [kbPickerOpen, setKbPickerOpen] = useState(false);
  const [kbQuery, setKbQuery] = useState('');
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTeamId, setTransferTeamId] = useState('__keep__');
  const [transferAssigneeId, setTransferAssigneeId] = useState('__none__');
  const [transferNote, setTransferNote] = useState('');
  const [contactNotesDraft, setContactNotesDraft] = useState('');

  const listParentRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { isConnected, typingActorName } = useInboxRealtime(selectedTicketId);

  const { data: counts } = useQuery({
    queryKey: TICKET_COUNTS_QUERY_KEY,
    queryFn: getTicketCounts,
  });

  const {
    data: tickets = [],
    isLoading: ticketsLoading,
    error: ticketsError,
  } = useQuery({
    queryKey: [
      ...TICKETS_QUERY_KEY,
      activeView,
      statusFilter,
      categoryFilter,
      tagFilter,
      searchText,
    ],
    queryFn: () =>
      listTickets({
        view: activeView,
        status: statusFilter !== '__all__' ? statusFilter : undefined,
        category_id: categoryFilter !== '__all__' ? categoryFilter : undefined,
        tag_ids: tagFilter !== '__all__' ? tagFilter : undefined,
        q: searchText || undefined,
      }),
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['inbox-categories'],
    queryFn: listCategories,
  });

  const { data: tags = [] } = useQuery({
    queryKey: ['inbox-tags'],
    queryFn: listTags,
  });

  const { data: ticketCustomFields = [] } = useQuery({
    queryKey: ['inbox-ticket-custom-fields'],
    queryFn: listTicketCustomFields,
  });

  const { data: savedViews = [] } = useQuery({
    queryKey: ['inbox-saved-views'],
    queryFn: listSavedViews,
  });

  const { data: kbSuggestions = [] } = useQuery({
    queryKey: ['inbox-kb-articles', kbQuery],
    queryFn: () => listKbArticles({ status: 'published', q: kbQuery || undefined, limit: 8 }),
    enabled: kbPickerOpen,
  });

  const saveViewMutation = useMutation({
    mutationFn: () =>
      createSavedView({
        name: saveViewName.trim(),
        scope: 'personal',
        position: savedViews.length,
        filters: {
          view: activeView,
          ...(statusFilter !== '__all__' ? { status: [statusFilter as TicketStatus] } : {}),
          ...(categoryFilter !== '__all__' ? { category_id: categoryFilter } : {}),
          ...(tagFilter !== '__all__' ? { tag_ids: [tagFilter] } : {}),
          ...(searchText.trim() ? { q: searchText.trim() } : {}),
        },
      }),
    onSuccess: () => {
      setSaveViewName('');
      setShowSaveView(false);
      pushToast({ tone: 'success', title: 'Saved view created' });
      void queryClient.invalidateQueries({ queryKey: ['inbox-saved-views'] });
    },
  });

  const deleteSavedViewMutation = useMutation({
    mutationFn: deleteSavedView,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inbox-saved-views'] });
    },
  });

  const bulkMutation = useMutation({
    mutationFn: executeBulkTicketAction,
    onSuccess: (res) => {
      setBulkSelectedIds([]);
      pushToast({
        tone: 'success',
        title: `Updated ${res.updated_count} ticket(s)`,
        description: res.failed.length > 0 ? `${res.failed.length} failed` : undefined,
      });
      refreshTicketQueries();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Bulk action failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to execute bulk action',
      });
    },
  });

  const activeTicketFromList = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) ?? null,
    [tickets, selectedTicketId],
  );

  const { data: activeTicketDetail } = useQuery({
    queryKey: ['ticket', selectedTicketId],
    queryFn: () => getTicketById(selectedTicketId!),
    enabled: Boolean(selectedTicketId),
  });

  const { data: ticketSuggestion } = useQuery({
    queryKey: ['ticket-suggestion', selectedTicketId],
    queryFn: () => getTicketSuggestion(selectedTicketId!),
    enabled: Boolean(selectedTicketId),
  });

  const { data: ticketActivities = [] } = useQuery({
    queryKey: ['ticket-activities', selectedTicketId],
    queryFn: () => listTicketActivities(selectedTicketId!),
    enabled: Boolean(selectedTicketId),
  });

  const [aiDraft, setAiDraft] = useState<{
    ticketId: string;
    draft: string;
    citations: Array<{ document_id: string; title: string }>;
  } | null>(null);

  const suggestAiReplyMutation = useMutation({
    mutationFn: (ticketId: string) => suggestTicketAiReply(ticketId),
    onSuccess: (res) => {
      if (res.draft) {
        setAiDraft({
          ticketId: res.ticket_id,
          draft: res.draft,
          citations: res.citations,
        });
      } else {
        pushToast({
          tone: 'warning',
          title: 'No grounded AI reply available',
          description: res.handoff_reason ?? 'Insufficient knowledge hits for this ticket.',
        });
      }
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'AI Suggest failed',
        description: err instanceof Error ? err.message : 'Check AI Knowledge settings & plan',
      });
    },
  });

  const applySuggestionMutation = useMutation({
    mutationFn: (ticketId: string) => applyTicketSuggestion(ticketId),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Applied classification suggestion' });
      void queryClient.invalidateQueries({ queryKey: ['ticket-suggestion', selectedTicketId] });
      refreshTicketQueries();
    },
  });

  const dismissSuggestionMutation = useMutation({
    mutationFn: (ticketId: string) => dismissTicketSuggestion(ticketId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ticket-suggestion', selectedTicketId] });
    },
  });

  const activeTicket: TicketResponse | null = activeTicketDetail ?? activeTicketFromList;

  const { data: messages = [], isLoading: messagesLoading } = useQuery({
    queryKey: ['ticket-messages', selectedTicketId],
    queryFn: () => listTicketMessages(selectedTicketId!),
    enabled: Boolean(selectedTicketId),
  });

  const { data: contactDetail } = useQuery({
    queryKey: ['contact', activeTicket?.contact_id],
    queryFn: () => getContactDetail(activeTicket!.contact_id),
    enabled: Boolean(activeTicket?.contact_id),
  });

  const { data: cannedResponses = [] } = useQuery({
    queryKey: [...CANNED_RESPONSES_QUERY_KEY, cannedQuery],
    queryFn: () => listCannedResponses(cannedQuery || undefined),
    enabled: cannedOpen,
  });

  const { data: transferTeams = [] } = useQuery({
    queryKey: ['teams-transfer'],
    queryFn: listTeamsForTransfer,
    enabled: transferOpen,
  });

  const { data: transferUsers = [] } = useQuery({
    queryKey: ['users-transfer'],
    queryFn: listUsersForTransfer,
    enabled: transferOpen,
  });

  useEffect(() => {
    if (contactDetail) {
      setContactNotesDraft(contactDetail.notes ?? '');
    }
  }, [contactDetail]);

  // Mark latest customer message read when viewing a ticket with unread items
  useEffect(() => {
    if (!activeTicket || activeTicket.unread_agent_count === 0 || messages.length === 0) return;
    const customerMsgs = messages.filter((m) => m.sender_type === 'contact');
    const latest = customerMsgs[customerMsgs.length - 1];
    if (latest) {
      void markTicketRead(activeTicket.id, latest.id).then(() => {
        void queryClient.invalidateQueries({ queryKey: TICKETS_QUERY_KEY });
      });
    }
  }, [activeTicket, messages, queryClient]);

  const rowVirtualizer = useVirtualizer({
    count: tickets.length,
    getScrollElement: () => listParentRef.current,
    estimateSize: () => 86,
    overscan: 6,
  });

  const refreshTicketQueries = () => {
    void queryClient.invalidateQueries({ queryKey: TICKETS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: TICKET_COUNTS_QUERY_KEY });
    if (selectedTicketId) {
      void queryClient.invalidateQueries({ queryKey: ['ticket', selectedTicketId] });
      void queryClient.invalidateQueries({ queryKey: ['ticket-messages', selectedTicketId] });
    }
  };

  const sendMessageMutation = useMutation({
    mutationFn: async () => {
      if (!activeTicket) return;
      const clientId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `msg-${Date.now()}`;
      return sendTicketMessage(activeTicket.id, {
        type: composerMode,
        content: composerText.trim(),
        attachment_ids: pendingAttachments.map((a) => a.id),
        mention_user_ids: [],
        client_message_id: clientId,
      });
    },
    onSuccess: () => {
      setComposerText('');
      setPendingAttachments([]);
      setCannedOpen(false);
      refreshTicketQueries();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Message failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to send message',
      });
    },
  });

  const claimMutation = useMutation({
    mutationFn: (ticketId: string) => claimTicket(ticketId),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Ticket claimed' });
      refreshTicketQueries();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Claim failed',
        description: err instanceof ApiClientError ? err.message : 'Ticket already assigned',
      });
      refreshTicketQueries();
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ ticketId, status }: { ticketId: string; status: TicketStatus }) =>
      changeTicketStatus(ticketId, status),
    onSuccess: () => {
      refreshTicketQueries();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Status update failed',
        description: err instanceof ApiClientError ? err.message : 'Invalid status transition',
      });
    },
  });

  const priorityMutation = useMutation({
    mutationFn: ({
      ticketId,
      priority,
      version,
    }: {
      ticketId: string;
      priority: TicketPriority;
      version: number;
    }) => updateTicket(ticketId, { priority, expected_version: version }),
    onSuccess: () => {
      refreshTicketQueries();
    },
  });

  const classificationMutation = useMutation({
    mutationFn: ({
      ticketId,
      patch,
    }: {
      ticketId: string;
      patch: {
        category_id?: string | null;
        tag_ids?: string[];
        custom_fields?: Record<string, unknown>;
        expected_version?: number;
      };
    }) => updateTicket(ticketId, patch),
    onSuccess: (updated) => {
      setCustomFieldDrafts((prev) => {
        const next = { ...prev };
        delete next[updated.id];
        return next;
      });
      pushToast({ tone: 'success', title: 'Ticket details saved' });
      refreshTicketQueries();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Save failed',
        description: err instanceof ApiClientError ? err.message : 'Validation failed',
      });
    },
  });

  const transferMutation = useMutation({
    mutationFn: () => {
      if (!activeTicket) throw new Error('No active ticket');
      return transferTicket(activeTicket.id, {
        ...(transferTeamId !== '__keep__' ? { team_id: transferTeamId } : {}),
        ...(transferAssigneeId !== '__none__' ? { assignee_id: transferAssigneeId } : {}),
        note: transferNote.trim(),
        expected_version: activeTicket.version,
      });
    },
    onSuccess: () => {
      setTransferOpen(false);
      setTransferNote('');
      setTransferTeamId('__keep__');
      setTransferAssigneeId('__none__');
      pushToast({ tone: 'success', title: 'Ticket transferred' });
      refreshTicketQueries();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Transfer failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to transfer ticket',
      });
    },
  });

  const notesMutation = useMutation({
    mutationFn: () => {
      if (!activeTicket) throw new Error('No contact');
      return updateContactNotes(activeTicket.contact_id, { notes: contactNotesDraft });
    },
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Contact notes saved' });
      if (activeTicket) {
        void queryClient.invalidateQueries({ queryKey: ['contact', activeTicket.contact_id] });
      }
    },
  });

  // Keyboard shortcuts: j/k navigate tickets, e resolve, a claim, p pending, / canned focus (T1.9.7)
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditing || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === 'j' && tickets.length > 0) {
        e.preventDefault();
        const idx = tickets.findIndex((t) => t.id === selectedTicketId);
        const next = tickets[Math.min(tickets.length - 1, idx + 1)];
        if (next) setSelectedTicketId(next.id);
      } else if (e.key === 'k' && tickets.length > 0) {
        e.preventDefault();
        const idx = tickets.findIndex((t) => t.id === selectedTicketId);
        const prev = tickets[Math.max(0, idx <= 0 ? 0 : idx - 1)];
        if (prev) setSelectedTicketId(prev.id);
      } else if (
        e.key === 'e' &&
        activeTicket &&
        activeTicket.status !== 'resolved' &&
        activeTicket.status !== 'closed'
      ) {
        e.preventDefault();
        statusMutation.mutate({ ticketId: activeTicket.id, status: 'resolved' });
      } else if (
        e.key === 'p' &&
        activeTicket &&
        (activeTicket.status === 'new' || activeTicket.status === 'open')
      ) {
        e.preventDefault();
        statusMutation.mutate({ ticketId: activeTicket.id, status: 'pending' });
      } else if (e.key === 'a' && activeTicket && !activeTicket.assignee_id) {
        e.preventDefault();
        claimMutation.mutate(activeTicket.id);
      } else if (e.key === '/' && activeTicket) {
        e.preventDefault();
        composerRef.current?.focus();
        setCannedOpen(true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tickets, selectedTicketId, activeTicket, statusMutation, claimMutation]);

  const handleComposerChange = (value: string) => {
    setComposerText(value);
    if (value.startsWith('/')) {
      setCannedOpen(true);
      setCannedQuery(value.slice(1).split(/\s/)[0] ?? '');
    } else if (cannedOpen) {
      setCannedOpen(false);
    }

    const socket = getAgentSocket();
    if (socket?.connected && activeTicket) {
      socket.emit(value.trim().length > 0 ? 'typing.start' : 'typing.stop', {
        ticket_id: activeTicket.id,
        is_internal: composerMode === 'note',
      });
    }
  };

  const handleSelectCanned = (item: CannedResponseDto) => {
    const rendered = renderCannedTemplate(item.content, {
      contact: {
        name: contactDetail?.name ?? activeTicket?.contact?.name ?? '',
        email: contactDetail?.email ?? activeTicket?.contact?.email ?? '',
      },
      agent: { name: currentUser?.full_name ?? '' },
      ticket: { code: activeTicket?.code ?? '' },
    });
    setComposerText(rendered);
    setCannedOpen(false);
    setCannedQuery('');
    composerRef.current?.focus();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && cannedOpen) {
      e.preventDefault();
      setCannedOpen(false);
      return;
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || (!e.shiftKey && !cannedOpen))) {
      e.preventDefault();
      if (composerText.trim().length > 0 && !sendMessageMutation.isPending) {
        sendMessageMutation.mutate();
      }
    }
  };

  const handleAttachmentSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const uploaded = await uploadAttachmentFile(file);
      setPendingAttachments((prev) => [
        ...prev.slice(0, 4),
        { id: uploaded.id, name: uploaded.original_name },
      ]);
    } catch (err) {
      pushToast({
        tone: 'danger',
        title: 'Attachment rejected',
        description: err instanceof ApiClientError ? err.message : 'Unable to upload file',
      });
    }
  };

  const getCountForView = (key: InboxViewKey): number => {
    if (!counts) return 0;
    return counts[key] ?? 0;
  };

  return (
    <div className="-m-4 sm:-m-6 flex h-[calc(100vh-3.5rem)] flex-col lg:flex-row overflow-hidden bg-[var(--color-surface)]">
      {/* Pane 1: Views sidebar + virtualized ticket queue */}
      <section
        aria-label="Ticket queue"
        className={cn(
          'flex w-full lg:w-96 shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-rail)]',
          selectedTicketId ? 'hidden lg:flex' : 'flex',
        )}
      >
        <div className="border-b border-[var(--color-border)] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-sm font-semibold text-[var(--color-ink)]">Inbox</h1>
            <span
              className="inline-flex items-center gap-1 text-[11px] text-[var(--color-ink-muted)]"
              title={isConnected ? 'Realtime connected' : 'Offline'}
            >
              {isConnected ? (
                <Wifi className="h-3.5 w-3.5 text-[var(--color-presence-online)]" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-[var(--color-ink-muted)]" />
              )}
              {isConnected ? 'Live' : 'Sync'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5" role="tablist" aria-label="Inbox views">
            {VIEW_TABS.map((tab) => {
              const active = activeView === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveView(tab.key)}
                  className={cn(
                    'flex items-center justify-between rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    active
                      ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                      : 'text-[var(--color-ink-secondary)] hover:bg-[var(--color-surface-subtle)]',
                  )}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[11px] opacity-80">
                    {getCountForView(tab.key)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--color-ink-muted)]"
                aria-hidden="true"
              />
              <Input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search tickets…"
                aria-label="Search tickets"
                className="pl-8 h-8 text-xs"
              />
            </div>
            <Select
              ariaLabel="Filter by status"
              value={statusFilter}
              onValueChange={setStatusFilter}
              options={[
                { value: '__all__', label: 'All statuses' },
                ...TICKET_STATUSES.map((s) => ({ value: s, label: s })),
              ]}
              className="w-32 text-xs"
            />
          </div>

          {(categories.length > 0 || tags.length > 0) && (
            <div className="grid grid-cols-2 gap-1.5">
              <Select
                ariaLabel="Filter by category"
                value={categoryFilter}
                onValueChange={setCategoryFilter}
                options={[
                  { value: '__all__', label: 'All categories' },
                  ...categories.map((c) => ({
                    value: c.id,
                    label: `${'— '.repeat(Math.max(0, c.depth - 1))}${c.name}`,
                  })),
                ]}
                className="text-xs"
              />
              <Select
                ariaLabel="Filter by tag"
                value={tagFilter}
                onValueChange={setTagFilter}
                options={[
                  { value: '__all__', label: 'All tags' },
                  ...tags.map((t) => ({ value: t.id, label: t.name })),
                ]}
                className="text-xs"
              />
            </div>
          )}

          {/* Saved Views bar (S2.7) */}
          <div className="space-y-1.5 pt-0.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--color-ink-muted)]">
              <span>Saved views</span>
              <button
                type="button"
                onClick={() => setShowSaveView((v) => !v)}
                className="text-[var(--color-accent)] hover:underline cursor-pointer"
              >
                {showSaveView ? 'Cancel' : '+ Save current'}
              </button>
            </div>
            {showSaveView && (
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label="Saved view name"
                  value={saveViewName}
                  onChange={(e) => setSaveViewName(e.target.value)}
                  placeholder="View name…"
                  className="h-7 text-xs"
                />
                <Button
                  size="sm"
                  disabled={!saveViewName.trim()}
                  isLoading={saveViewMutation.isPending}
                  onClick={() => saveViewMutation.mutate()}
                >
                  Save
                </Button>
              </div>
            )}
            {savedViews.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {savedViews.map((sv) => (
                  <span
                    key={sv.id}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (sv.filters.view) setActiveView(sv.filters.view);
                        setStatusFilter(sv.filters.status?.[0] ?? '__all__');
                        setCategoryFilter(sv.filters.category_id ?? '__all__');
                        setTagFilter(sv.filters.tag_ids?.[0] ?? '__all__');
                        setSearchText(sv.filters.q ?? '');
                      }}
                      className="cursor-pointer hover:text-[var(--color-accent)]"
                    >
                      {sv.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete view ${sv.name}`}
                      onClick={() => deleteSavedViewMutation.mutate(sv.id)}
                      className="text-[var(--color-ink-muted)] hover:text-rose-500 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Bulk Action Bar (S2.7) */}
          {canBulk && bulkSelectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-accent)] bg-[var(--color-accent-soft)]/40 px-2.5 py-1.5 text-[11px]">
              <span className="font-semibold text-[var(--color-ink)]">
                {bulkSelectedIds.length} selected
              </span>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  isLoading={bulkMutation.isPending}
                  onClick={() =>
                    bulkMutation.mutate({
                      ticket_ids: bulkSelectedIds,
                      action: 'priority',
                      params: { priority: 'high' },
                    })
                  }
                >
                  High
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  isLoading={bulkMutation.isPending}
                  onClick={() =>
                    bulkMutation.mutate({
                      ticket_ids: bulkSelectedIds,
                      action: 'status',
                      params: { status: 'resolved' },
                    })
                  }
                >
                  Resolve
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setBulkSelectedIds([])}>
                  Clear
                </Button>
              </div>
            </div>
          )}
        </div>

        <div ref={listParentRef} className="flex-1 overflow-y-auto">
          {ticketsError ? (
            <div className="p-3">
              <ErrorBanner message="Failed to load tickets" />
            </div>
          ) : ticketsLoading ? (
            <div className="space-y-2 p-3">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          ) : tickets.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<MessageSquare className="h-5 w-5" />}
                title="No tickets in this view"
                description="Incoming customer chats will appear here automatically."
              />
            </div>
          ) : (
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                position: 'relative',
                width: '100%',
              }}
            >
              {rowVirtualizer.getVirtualItems().map((vRow) => {
                const ticket = tickets[vRow.index];
                if (!ticket) return null;
                const isSelected = ticket.id === selectedTicketId;
                return (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => setSelectedTicketId(ticket.id)}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    className={cn(
                      'flex flex-col gap-1 border-b border-[var(--color-border)] px-3.5 py-2.5 text-left transition-colors cursor-pointer',
                      isSelected
                        ? 'bg-[var(--color-accent-soft)]/50'
                        : 'bg-[var(--color-surface)] hover:bg-[var(--color-surface-subtle)]',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {canBulk && (
                          <input
                            type="checkbox"
                            aria-label={`Select ticket ${ticket.code}`}
                            checked={bulkSelectedIds.includes(ticket.id)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              e.stopPropagation();
                              setBulkSelectedIds((prev) =>
                                e.target.checked
                                  ? [...prev, ticket.id]
                                  : prev.filter((id) => id !== ticket.id),
                              );
                            }}
                          />
                        )}
                        <span className="truncate text-xs font-semibold text-[var(--color-ink)]">
                          {ticket.contact?.name ?? ticket.contact?.email ?? 'Anonymous visitor'}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-[var(--color-ink-muted)]">
                        {formatRelativeTime(ticket.last_message_at)}
                      </span>
                    </div>
                    <p className="truncate text-xs text-[var(--color-ink-secondary)]">
                      {ticket.last_message_preview || ticket.subject}
                    </p>
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-[10px] text-[var(--color-ink-muted)]">
                          {ticket.code}
                        </span>
                        <Badge tone={STATUS_TONE[ticket.status]}>{ticket.status}</Badge>
                        <Badge tone={PRIORITY_TONE[ticket.priority]}>{ticket.priority}</Badge>
                        {(() => {
                          const chip = formatSlaCountdown(ticket);
                          return chip ? <Badge tone={chip.tone}>{chip.label}</Badge> : null;
                        })()}
                      </div>
                      {ticket.unread_agent_count > 0 && (
                        <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-accent)] px-1 text-[10px] font-bold text-white">
                          {ticket.unread_agent_count}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Pane 2: Conversation thread & composer */}
      <section
        aria-label="Conversation"
        className={cn(
          'flex flex-1 flex-col min-w-0 bg-[var(--color-canvas)]',
          !selectedTicketId ? 'hidden lg:flex' : 'flex',
        )}
      >
        {!activeTicket ? (
          <div className="flex flex-1 items-center justify-center p-8">
            <EmptyState
              icon={<MessageSquare className="h-6 w-6" />}
              title="Select a conversation"
              description="Choose a ticket from the queue or press j / k to navigate."
            />
          </div>
        ) : (
          <>
            {/* Conversation Header */}
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Button
                  variant="ghost"
                  size="sm"
                  className="lg:hidden"
                  onClick={() => setSelectedTicketId(null)}
                >
                  Back
                </Button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[var(--color-ink-muted)]">
                      {activeTicket.code}
                    </span>
                    <h2 className="truncate text-sm font-semibold text-[var(--color-ink)]">
                      {activeTicket.subject}
                    </h2>
                    {(() => {
                      const chip = formatSlaCountdown(activeTicket);
                      return chip ? <Badge tone={chip.tone}>{chip.label}</Badge> : null;
                    })()}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  ariaLabel="Ticket status"
                  value={activeTicket.status}
                  onValueChange={(v) =>
                    statusMutation.mutate({
                      ticketId: activeTicket.id,
                      status: v as TicketStatus,
                    })
                  }
                  options={TICKET_STATUSES.map((s) => ({ value: s, label: s }))}
                  className="w-28 text-xs"
                />
                <Select
                  ariaLabel="Ticket priority"
                  value={activeTicket.priority}
                  onValueChange={(v) =>
                    priorityMutation.mutate({
                      ticketId: activeTicket.id,
                      priority: v as TicketPriority,
                      version: activeTicket.version,
                    })
                  }
                  options={TICKET_PRIORITIES.map((p) => ({ value: p, label: p }))}
                  className="w-24 text-xs"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<ArrowRightLeft className="h-3.5 w-3.5" />}
                  onClick={() => setTransferOpen(true)}
                >
                  Transfer
                </Button>
                {activeTicket.status !== 'resolved' && activeTicket.status !== 'closed' && (
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                    onClick={() =>
                      statusMutation.mutate({ ticketId: activeTicket.id, status: 'resolved' })
                    }
                  >
                    Resolve
                  </Button>
                )}
              </div>
            </header>

            {/* Unassigned Claim Banner */}
            {!activeTicket.assignee_id && activeTicket.status !== 'closed' && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-accent-soft)]/40 px-4 py-2 text-xs">
                <span className="font-medium text-[var(--color-ink)]">
                  This conversation is unassigned. Claim it to take ownership.
                </span>
                <Button
                  size="sm"
                  leftIcon={<UserCheck className="h-3.5 w-3.5" />}
                  isLoading={claimMutation.isPending}
                  onClick={() => claimMutation.mutate(activeTicket.id)}
                >
                  Claim ticket
                </Button>
              </div>
            )}

            {/* AI Classification Suggestion Banner (S4.1 / FR-CLS-006) */}
            {ticketSuggestion && ticketSuggestion.status === 'pending' && (
              <div
                aria-label="AI classification suggestion"
                className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-4 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-1.5 text-[var(--color-ink)]">
                  <Sparkles className="h-3.5 w-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                  <span className="font-medium">Suggested triage:</span>
                  {ticketSuggestion.suggested_category_name && (
                    <Badge tone="info">{ticketSuggestion.suggested_category_name}</Badge>
                  )}
                  {ticketSuggestion.suggested_priority && (
                    <Badge tone={PRIORITY_TONE[ticketSuggestion.suggested_priority]}>
                      {ticketSuggestion.suggested_priority}
                    </Badge>
                  )}
                  <Badge tone="neutral">{ticketSuggestion.language.toUpperCase()}</Badge>
                  <Badge tone="neutral">{ticketSuggestion.sentiment}</Badge>
                  <span className="tabular-nums text-[var(--color-ink-muted)]">
                    {Math.round(ticketSuggestion.confidence * 100)}% ({ticketSuggestion.provider})
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    isLoading={applySuggestionMutation.isPending}
                    onClick={() => applySuggestionMutation.mutate(activeTicket.id)}
                  >
                    Apply suggestion
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    isLoading={dismissSuggestionMutation.isPending}
                    onClick={() => dismissSuggestionMutation.mutate(activeTicket.id)}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            )}

            {/* Message Thread */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3" aria-live="polite">
              {messagesLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-14 w-2/3" />
                  <Skeleton className="ml-auto h-14 w-2/3" />
                </div>
              ) : (
                messages.map((msg) => {
                  const isNote = msg.is_internal || msg.type === 'note';
                  const isSystem = msg.sender_type === 'system' || msg.type === 'event';
                  const isAgent = msg.sender_type === 'agent';

                  if (isSystem) {
                    return (
                      <div
                        key={msg.id}
                        className="mx-auto max-w-md rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1 text-center text-[11px] text-[var(--color-ink-muted)]"
                      >
                        {msg.content}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={msg.id}
                      className={cn(
                        'flex flex-col max-w-[78%]',
                        isAgent ? 'ml-auto items-end' : 'mr-auto items-start',
                      )}
                    >
                      <div
                        className={cn(
                          'rounded-[var(--radius-md)] px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words',
                          isNote
                            ? 'border border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100'
                            : isAgent
                              ? 'bg-[var(--color-accent)] text-white'
                              : 'border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)]',
                        )}
                      >
                        {isNote && (
                          <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide opacity-80">
                            <Lock className="h-3 w-3" /> Internal Note
                          </div>
                        )}
                        {msg.content}
                        {msg.attachment_ids.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {msg.attachment_ids.map((fileId) => (
                              <a
                                key={fileId}
                                href={`${(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/+$/, '')}/files/${fileId}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded bg-black/10 px-2 py-0.5 text-xs underline"
                              >
                                <Paperclip className="h-3 w-3" /> Attachment
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                      <span className="mt-1 text-[10px] text-[var(--color-ink-muted)]">
                        {msg.sender_type} ·{' '}
                        {new Date(msg.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {isAgent && !isNote ? ` · ${msg.delivery_status}` : ''}
                      </span>
                    </div>
                  );
                })
              )}

              {typingActorName && (
                <div className="flex items-center gap-1.5 text-xs italic text-[var(--color-ink-muted)]">
                  <Clock className="h-3.5 w-3.5" /> {typingActorName} is typing…
                </div>
              )}
            </div>

            {/* Reply / Internal Note Composer with `/` Canned Responses Popup */}
            <div className="relative border-t border-[var(--color-border)] bg-[var(--color-surface)] p-3 space-y-2">
              {cannedOpen && (
                <div
                  role="listbox"
                  aria-label="Canned responses"
                  className="absolute bottom-full left-3 right-3 mb-1 max-h-56 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] shadow-[var(--shadow-lg)] divide-y divide-[var(--color-border)]"
                >
                  {cannedResponses.length === 0 ? (
                    <p className="p-3 text-xs text-[var(--color-ink-muted)]">
                      No matching canned responses for /{cannedQuery}
                    </p>
                  ) : (
                    cannedResponses.map((cr) => (
                      <button
                        key={cr.id}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => handleSelectCanned(cr)}
                        className="flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-[var(--color-surface-subtle)] cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[var(--color-accent)]">
                            /{cr.shortcut}
                          </span>
                          <span className="text-xs font-medium text-[var(--color-ink)]">
                            {cr.title}
                          </span>
                          <Badge tone="neutral">{cr.scope}</Badge>
                        </div>
                        <p className="truncate text-xs text-[var(--color-ink-muted)]">
                          {cr.content}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              )}

              {kbPickerOpen && (
                <div
                  role="dialog"
                  aria-label="Insert knowledge base article"
                  className="absolute bottom-full left-3 right-3 mb-1 max-h-64 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-2 shadow-[var(--shadow-lg)] space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label="Search knowledge base articles"
                      value={kbQuery}
                      onChange={(e) => setKbQuery(e.target.value)}
                      placeholder="Search published help articles…"
                      className="h-8 text-xs"
                    />
                    <Button variant="ghost" size="sm" onClick={() => setKbPickerOpen(false)}>
                      Close
                    </Button>
                  </div>
                  {kbSuggestions.length === 0 ? (
                    <p className="px-2 py-2 text-xs text-[var(--color-ink-muted)]">
                      No matching published articles.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--color-border)]">
                      {kbSuggestions.map((art) => (
                        <button
                          key={art.id}
                          type="button"
                          onClick={() => {
                            const snippet = `[${art.title}](${art.public_url})`;
                            setComposerText((prev) =>
                              prev.trim().length > 0 ? `${prev.trimEnd()} ${snippet}` : snippet,
                            );
                            setKbPickerOpen(false);
                            composerRef.current?.focus();
                          }}
                          className="flex w-full flex-col gap-0.5 px-2 py-1.5 text-left hover:bg-[var(--color-surface-subtle)] cursor-pointer"
                        >
                          <span className="text-xs font-medium text-[var(--color-ink)]">
                            {art.title}
                          </span>
                          <span className="truncate text-[11px] text-[var(--color-ink-muted)]">
                            {art.excerpt}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1" role="tablist" aria-label="Composer mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={composerMode === 'text'}
                    onClick={() => setComposerMode('text')}
                    className={cn(
                      'rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium cursor-pointer',
                      composerMode === 'text'
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                        : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]',
                    )}
                  >
                    Reply
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={composerMode === 'note'}
                    onClick={() => setComposerMode('note')}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium cursor-pointer',
                      composerMode === 'note'
                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200'
                        : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]',
                    )}
                  >
                    <Lock className="h-3 w-3" /> Internal Note
                  </button>
                </div>

                <span className="text-[11px] text-[var(--color-ink-muted)]">
                  Type <code>/</code> for canned replies · Shortcuts: j/k, e, a, p
                </span>
              </div>

              {pendingAttachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pendingAttachments.map((att) => (
                    <Badge key={att.id} tone="info">
                      {att.name}
                    </Badge>
                  ))}
                </div>
              )}

              {aiDraft && aiDraft.ticketId === activeTicket.id && (
                <div
                  role="region"
                  aria-label="AI suggested reply"
                  className="rounded-[var(--radius-md)] border border-[var(--color-accent)] bg-[var(--color-accent-soft)]/40 p-3 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-accent-ink)]">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      AI Suggested Reply
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          setComposerMode('text');
                          setComposerText(aiDraft.draft);
                          setAiDraft(null);
                          composerRef.current?.focus();
                        }}
                      >
                        Insert Draft
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setAiDraft(null)}>
                        Dismiss
                      </Button>
                    </div>
                  </div>
                  <p className="whitespace-pre-wrap text-[var(--color-ink)]">{aiDraft.draft}</p>
                  {aiDraft.citations.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-[11px] text-[var(--color-ink-muted)]">
                      <span>Sources:</span>
                      {aiDraft.citations.map((c) => (
                        <Badge key={c.document_id} tone="info">
                          {c.title}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  aria-label="Attach file"
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={(e) => void handleAttachmentSelect(e)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Attach file"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Insert knowledge base article"
                  onClick={() => setKbPickerOpen((v) => !v)}
                >
                  <BookOpen className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Suggest AI reply"
                  isLoading={suggestAiReplyMutation.isPending}
                  onClick={() => suggestAiReplyMutation.mutate(activeTicket.id)}
                >
                  <Sparkles className="h-4 w-4" />
                </Button>
                <textarea
                  ref={composerRef}
                  rows={2}
                  value={composerText}
                  onChange={(e) => handleComposerChange(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={
                    composerMode === 'note'
                      ? 'Write an internal note (@mention teammates)…'
                      : 'Reply to customer (type / for canned responses)…'
                  }
                  className={cn(
                    'flex-1 resize-none rounded-[var(--radius-md)] border px-3 py-2 text-sm text-[var(--color-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]',
                    composerMode === 'note'
                      ? 'border-amber-300 bg-amber-50/40 dark:border-amber-700 dark:bg-amber-950/30'
                      : 'border-[var(--color-border)] bg-[var(--color-surface-subtle)]',
                  )}
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={composerText.trim().length === 0}
                  isLoading={sendMessageMutation.isPending}
                  leftIcon={<Send className="h-3.5 w-3.5" />}
                  onClick={() => sendMessageMutation.mutate()}
                >
                  {composerMode === 'note' ? 'Add Note' : 'Send'}
                </Button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Pane 3: Contact Context Sidebar */}
      {activeTicket && (
        <aside
          aria-label="Contact details"
          className="hidden xl:flex xl:w-72 shrink-0 flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] p-4 overflow-y-auto space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]">
              <UserCircle2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[var(--color-ink)]">
                {contactDetail?.name ?? activeTicket.contact?.name ?? 'Anonymous visitor'}
              </p>
              <p className="truncate text-xs text-[var(--color-ink-muted)]">
                {contactDetail?.email ?? activeTicket.contact?.email ?? 'No email'}
              </p>
            </div>
          </div>

          <div className="space-y-1.5 border-t border-[var(--color-border)] pt-3 text-xs">
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-muted)]">Verified</span>
              <span>{contactDetail?.is_identity_verified ? 'Yes' : 'No'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-muted)]">Device</span>
              <span>{activeTicket.source_meta.device_type}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-muted)]">Country</span>
              <span>{activeTicket.source_meta.country ?? '—'}</span>
            </div>
            {activeTicket.source_meta.page_url && (
              <div className="pt-1">
                <span className="text-[var(--color-ink-muted)] block">Current page</span>
                <p className="truncate font-mono text-[11px] text-[var(--color-ink-secondary)]">
                  {activeTicket.source_meta.page_url}
                </p>
              </div>
            )}
          </div>

          <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
            <h3 className="text-xs font-semibold text-[var(--color-ink)]">Classification</h3>
            {categories.length > 0 && (
              <Select
                label="Category"
                ariaLabel="Ticket category"
                value={activeTicket.category_id ?? '__none__'}
                onValueChange={(val) =>
                  classificationMutation.mutate({
                    ticketId: activeTicket.id,
                    patch: {
                      category_id: val === '__none__' ? null : val,
                      expected_version: activeTicket.version,
                    },
                  })
                }
                options={[
                  { value: '__none__', label: 'Uncategorized' },
                  ...categories.map((c) => ({
                    value: c.id,
                    label: `${'— '.repeat(Math.max(0, c.depth - 1))}${c.name}`,
                  })),
                ]}
                className="text-xs"
              />
            )}

            {tags.length > 0 && (
              <div className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--color-ink-muted)] block">
                  Tags
                </span>
                <div className="flex flex-wrap gap-1">
                  {tags.map((tag) => {
                    const attached = activeTicket.tag_ids.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => {
                          const nextTags = attached
                            ? activeTicket.tag_ids.filter((id) => id !== tag.id)
                            : [...activeTicket.tag_ids, tag.id];
                          classificationMutation.mutate({
                            ticketId: activeTicket.id,
                            patch: { tag_ids: nextTags, expected_version: activeTicket.version },
                          });
                        }}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] cursor-pointer transition-colors',
                          attached
                            ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                            : 'border-[var(--color-border)] text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]',
                        )}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: tag.color }}
                        />
                        {tag.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {ticketCustomFields.length > 0 && (
              <div className="space-y-2 pt-1">
                <span className="text-[11px] font-medium text-[var(--color-ink-muted)] block">
                  Custom fields
                </span>
                {ticketCustomFields.map((field) => {
                  const mergedValues = {
                    ...activeTicket.custom_fields,
                    ...(customFieldDrafts[activeTicket.id] ?? {}),
                  };
                  const currentVal = mergedValues[field.key];
                  const updateDraft = (val: unknown) => {
                    setCustomFieldDrafts((prev) => ({
                      ...prev,
                      [activeTicket.id]: {
                        ...(prev[activeTicket.id] ?? {}),
                        [field.key]: val,
                      },
                    }));
                  };

                  if (field.type === 'boolean') {
                    return (
                      <label
                        key={field.id}
                        className="flex items-center justify-between gap-2 text-xs text-[var(--color-ink)]"
                      >
                        <span>
                          {field.label}
                          {field.is_required_on_resolve ? ' *' : ''}
                        </span>
                        <input
                          type="checkbox"
                          checked={Boolean(currentVal)}
                          onChange={(e) => updateDraft(e.target.checked)}
                        />
                      </label>
                    );
                  }

                  if (field.type === 'select') {
                    return (
                      <Select
                        key={field.id}
                        label={`${field.label}${field.is_required_on_resolve ? ' *' : ''}`}
                        value={
                          typeof currentVal === 'string' && currentVal ? currentVal : '__empty__'
                        }
                        onValueChange={(v) => updateDraft(v === '__empty__' ? '' : v)}
                        options={[
                          { value: '__empty__', label: 'Select…' },
                          ...field.options.map((opt) => ({ value: opt, label: opt })),
                        ]}
                        className="text-xs"
                      />
                    );
                  }

                  return (
                    <Input
                      key={field.id}
                      label={`${field.label}${field.is_required_on_resolve ? ' *' : ''}`}
                      type={
                        field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'
                      }
                      value={
                        currentVal === undefined || currentVal === null ? '' : String(currentVal)
                      }
                      onChange={(e) =>
                        updateDraft(
                          field.type === 'number'
                            ? e.target.value === ''
                              ? ''
                              : Number(e.target.value)
                            : e.target.value,
                        )
                      }
                      className="h-8 text-xs"
                    />
                  );
                })}
                <Button
                  size="sm"
                  variant="secondary"
                  isLoading={classificationMutation.isPending}
                  onClick={() =>
                    classificationMutation.mutate({
                      ticketId: activeTicket.id,
                      patch: {
                        custom_fields: {
                          ...activeTicket.custom_fields,
                          ...(customFieldDrafts[activeTicket.id] ?? {}),
                        },
                        expected_version: activeTicket.version,
                      },
                    })
                  }
                >
                  Save fields
                </Button>
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
            <label className="text-xs font-semibold text-[var(--color-ink)] block">
              Agent notes
              <textarea
                rows={3}
                value={contactNotesDraft}
                onChange={(e) => setContactNotesDraft(e.target.value)}
                className="mt-1 w-full rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-2 text-xs text-[var(--color-ink)]"
              />
            </label>
            <Button
              size="sm"
              variant="secondary"
              isLoading={notesMutation.isPending}
              onClick={() => notesMutation.mutate()}
            >
              Save notes
            </Button>
          </div>

          {ticketActivities.length > 0 && (
            <div
              aria-label="Ticket timeline and escalation history"
              className="space-y-2 border-t border-[var(--color-border)] pt-3"
            >
              <h3 className="text-xs font-semibold text-[var(--color-ink)]">
                Activity &amp; Escalations
              </h3>
              <ul className="space-y-1.5">
                {ticketActivities
                  .slice(-8)
                  .reverse()
                  .map((act) => {
                    const isEscalation =
                      act.type === 'escalated' ||
                      act.type === 'sla_breached' ||
                      act.type === 'sla_at_risk';
                    const reason =
                      typeof act.payload?.reason === 'string' ? act.payload.reason : null;
                    const level =
                      typeof act.payload?.level === 'number' ? `L${act.payload.level}` : null;
                    return (
                      <li
                        key={act.id}
                        className="rounded border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 py-1.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <Badge
                            tone={
                              act.type === 'escalated' || act.type === 'sla_breached'
                                ? 'danger'
                                : isEscalation
                                  ? 'warning'
                                  : 'neutral'
                            }
                          >
                            {act.type.replace('_', ' ')}
                            {level ? ` (${level})` : ''}
                          </Badge>
                          <span className="text-[10px] text-[var(--color-ink-muted)]">
                            {new Date(act.created_at).toLocaleTimeString()}
                          </span>
                        </div>
                        {reason && (
                          <p className="mt-1 text-[var(--color-ink-secondary)]">{reason}</p>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </div>
          )}

          {contactDetail && contactDetail.recent_tickets.length > 0 && (
            <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
              <h3 className="text-xs font-semibold text-[var(--color-ink)]">Recent tickets</h3>
              <ul className="space-y-1.5">
                {contactDetail.recent_tickets.map((rt) => (
                  <li key={rt.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedTicketId(rt.id)}
                      className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs hover:bg-[var(--color-surface-subtle)] cursor-pointer"
                    >
                      <span className="truncate font-mono">{rt.code}</span>
                      <Badge tone={STATUS_TONE[rt.status]}>{rt.status}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      )}

      {/* Transfer Dialog */}
      <Dialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        title="Transfer ticket"
        description="Hand over this conversation to another team or teammate with an internal handover note."
      >
        <div className="space-y-3">
          <Select
            label="Target team"
            value={transferTeamId}
            onValueChange={setTransferTeamId}
            options={[
              { value: '__keep__', label: 'Keep current team' },
              ...transferTeams.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
          <Select
            label="Target agent"
            value={transferAssigneeId}
            onValueChange={setTransferAssigneeId}
            options={[
              { value: '__none__', label: 'Unassigned (team queue)' },
              ...transferUsers.map((u) => ({ value: u.id, label: u.full_name })),
            ]}
          />
          <label className="block text-xs font-medium text-[var(--color-ink)]">
            Handover note (required)
            <textarea
              rows={3}
              required
              value={transferNote}
              onChange={(e) => setTransferNote(e.target.value)}
              placeholder="Summarize context for the receiving agent…"
              className="mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-2 text-sm text-[var(--color-ink)]"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setTransferOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={
                (transferTeamId === '__keep__' && transferAssigneeId === '__none__') ||
                transferNote.trim().length === 0
              }
              isLoading={transferMutation.isPending}
              onClick={() => transferMutation.mutate()}
            >
              Confirm transfer
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
