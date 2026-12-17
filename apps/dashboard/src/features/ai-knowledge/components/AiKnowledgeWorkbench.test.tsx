import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { ToastProvider } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { AiKnowledgeWorkbench } from './AiKnowledgeWorkbench';

const mockGetAiSettings = jest.fn();
const mockListChannels = jest.fn();
const mockListKnowledgeDocuments = jest.fn();
const mockRunAiTestQuery = jest.fn();
const mockListAiAnswers = jest.fn();

jest.mock('../api/ai-knowledge.api', () => ({
  AI_SETTINGS_QUERY_KEY: ['ai-knowledge', 'settings'],
  AI_DOCS_QUERY_KEY: ['ai-knowledge', 'documents'],
  AI_ANSWERS_QUERY_KEY: ['ai-knowledge', 'answers'],
  getAiSettings: (...args: unknown[]) => mockGetAiSettings(...args),
  updateAiSettings: jest.fn(),
  connectAiHub: jest.fn(),
  provisionManagedAiHub: jest.fn(),
  disconnectAiHub: jest.fn(),
  listKnowledgeDocuments: (...args: unknown[]) => mockListKnowledgeDocuments(...args),
  createKnowledgeDocument: jest.fn(),
  uploadKnowledgeDocument: jest.fn(),
  deleteKnowledgeDocument: jest.fn(),
  syncKnowledgeDocument: jest.fn(),
  syncAllKnowledgeDocuments: jest.fn(),
  runAiTestQuery: (...args: unknown[]) => mockRunAiTestQuery(...args),
  listAiAnswers: (...args: unknown[]) => mockListAiAnswers(...args),
}));

jest.mock('@/features/channels/api/channels.api', () => ({
  listChannels: (...args: unknown[]) => mockListChannels(...args),
}));

function renderWorkbench() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <AiKnowledgeWorkbench />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('S7.5 AiKnowledgeWorkbench', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListChannels.mockResolvedValue([
      { id: '65f1a2b3c4d5e6f7a8b9c0d1', name: 'Web Chat', type: 'web_chat' },
    ]);
    mockListKnowledgeDocuments.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c0d2',
          workspace_id: '65f1a2b3c4d5e6f7a8b9c0d0',
          title: 'Refund Policy',
          source: 'standards',
          format: 'markdown',
          language: 'en',
          body_hash: 'abc',
          external_id: 'kc:ws:1',
          hub_document_id: 'hub-1',
          hub_job_id: null,
          status: 'synced',
          sensitivity: 'internal',
          tags: [],
          size_bytes: 120,
          last_synced_at: new Date().toISOString(),
          error: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          version: 0,
        },
      ],
    });
    mockRunAiTestQuery.mockResolvedValue({
      redacted_query: 'What is your refund policy?',
      answer: 'Full refunds are available within 14 days [1].',
      outcome: 'suggested',
      handoff_reason: null,
      citations: [{ document_id: 'hub-1', title: 'Refund Policy', score: 0.94 }],
      hits: [],
      missing: [],
      hub_audit_id: 'aud-1',
      credits_consumed: 1,
      latency_ms: 145,
    });
    mockListAiAnswers.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c0d3',
          workspace_id: '65f1a2b3c4d5e6f7a8b9c0d0',
          ticket_id: '65f1a2b3c4d5e6f7a8b9c0d9',
          message_id: 'msg-1',
          mode: 'auto',
          outcome: 'sent',
          handoff_reason: null,
          hub_audit_id: 'aud-1',
          answer_preview: 'Full refunds are available within 14 days [1].',
          citations: [{ document_id: 'hub-1', title: 'Refund Policy' }],
          credits: 1,
          tokens_in: 120,
          tokens_out: 45,
          latency_ms: 210,
          created_at: new Date().toISOString(),
        },
      ],
      analytics: {
        total: 1,
        sent: 1,
        suggested: 0,
        handoff: 0,
        blocked: 0,
        total_credits: 1,
        avg_latency_ms: 210,
      },
    });
  });

  it('shows 402 upgrade banner when workspace plan does not include ai_knowledge', async () => {
    mockGetAiSettings.mockRejectedValue(
      new ApiClientError({
        status: 402,
        code: 'feature_not_in_plan',
        message: 'Upgrade required',
      }),
    );
    renderWorkbench();

    await waitFor(() => {
      expect(screen.getByText(/Upgrade to unlock AI Knowledge/i)).toBeInTheDocument();
    });
  });

  it('renders connection, documents, test query, answer log, and passes axe-core a11y', async () => {
    mockGetAiSettings.mockResolvedValue({
      id: '65f1a2b3c4d5e6f7a8b9c0d5',
      workspace_id: '65f1a2b3c4d5e6f7a8b9c0d0',
      mode: 'auto',
      channels: ['65f1a2b3c4d5e6f7a8b9c0d1'],
      provider: 'context_hub',
      hub: {
        base_url: 'https://context-hub.letridev.cloud',
        org_id: 'acme_vn',
        key_last4: '9a8b',
        connected: true,
        status: 'ok',
        last_checked_at: new Date().toISOString(),
        last_error: null,
        warnings: [],
      },
      guardrails: {
        max_replies_per_ticket: 3,
        handoff_phrases: ['human'],
        banned_topics: [],
        signature: 'AI assistant',
        languages: ['vi', 'en'],
        min_hits: 1,
        max_output_chars: 1500,
      },
      updated_by: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const { container } = renderWorkbench();

    await waitFor(() => {
      expect(screen.getByText(/Hub Connected \(acme_vn\)/i)).toBeInTheDocument();
    });

    // Switch to Documents tab
    fireEvent.click(screen.getByRole('tab', { name: /Documents/i }));
    await waitFor(() => {
      expect(screen.getByText('Refund Policy')).toBeInTheDocument();
    });

    // Switch to Test Query tab and run a query
    fireEvent.click(screen.getByRole('tab', { name: /Test Query/i }));
    fireEvent.change(screen.getByLabelText(/Customer test question/i), {
      target: { value: 'What is your refund policy?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Run Query/i }));
    await waitFor(() => {
      expect(screen.getByText(/Full refunds are available within 14 days/i)).toBeInTheDocument();
    });

    // Switch to Answer Log tab
    fireEvent.click(screen.getByRole('tab', { name: /Answer Log/i }));
    await waitFor(() => {
      expect(screen.getByText(/Auto-Sent/i)).toBeInTheDocument();
    });

    const a11y = await axe.run(container);
    expect(a11y.violations).toHaveLength(0);
  });
});
