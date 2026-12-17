'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AI_MODES,
  KNOWLEDGE_DOCUMENT_SOURCES,
  type AiAnswerOutcome,
  type AiMode,
  type KnowledgeDocumentSource,
  type KnowledgeDocumentStatus,
  type TestQueryResponse,
} from '@kconnect/shared';
import {
  Bot,
  FileText,
  FlaskConical,
  Link2,
  RefreshCw,
  ScrollText,
  Trash2,
  Unplug,
  Upload,
} from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  Input,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { listChannels } from '@/features/channels/api/channels.api';
import { ApiClientError } from '@/lib/http/api.client';
import { cn } from '@/lib/utils/cn.util';
import {
  AI_ANSWERS_QUERY_KEY,
  AI_DOCS_QUERY_KEY,
  AI_SETTINGS_QUERY_KEY,
  connectAiHub,
  createKnowledgeDocument,
  deleteKnowledgeDocument,
  disconnectAiHub,
  getAiSettings,
  listAiAnswers,
  listKnowledgeDocuments,
  provisionManagedAiHub,
  runAiTestQuery,
  syncAllKnowledgeDocuments,
  syncKnowledgeDocument,
  updateAiSettings,
  uploadKnowledgeDocument,
} from '../api/ai-knowledge.api';

type AiTab = 'connection' | 'documents' | 'test' | 'answers';

const DOC_STATUS_TONE: Record<
  KnowledgeDocumentStatus,
  'neutral' | 'info' | 'success' | 'warning' | 'danger'
> = {
  pending: 'neutral',
  syncing: 'info',
  synced: 'success',
  error: 'danger',
  read_only_plan: 'warning',
};

const OUTCOME_TONE: Record<AiAnswerOutcome, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> =
  {
    sent: 'success',
    suggested: 'info',
    handoff: 'warning',
    blocked: 'danger',
  };

const MODE_LABELS: Record<AiMode, string> = {
  off: 'Off (disabled)',
  suggest: 'Suggest only (drafts for agents)',
  auto_outside_hours: 'Auto-reply outside business hours',
  auto: 'Auto-reply 24/7 (with handoff guardrails)',
};

export function AiKnowledgeWorkbench() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const [activeTab, setActiveTab] = useState<AiTab>('connection');

  // Connection form state
  const [orgId, setOrgId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');

  // Settings form overrides
  const [modeDraft, setModeDraft] = useState<AiMode | null>(null);
  const [channelsDraft, setChannelsDraft] = useState<string[] | null>(null);
  const [signatureDraft, setSignatureDraft] = useState<string | null>(null);
  const [maxRepliesDraft, setMaxRepliesDraft] = useState<number | null>(null);

  // Document creation form
  const [docTitle, setDocTitle] = useState('');
  const [docSource, setDocSource] = useState<KnowledgeDocumentSource>('docs');
  const [docLanguage, setDocLanguage] = useState<'vi' | 'en'>('vi');
  const [docBody, setDocBody] = useState('');
  const [docError, setDocError] = useState<string | null>(null);

  // Test query state
  const [testQueryText, setTestQueryText] = useState('');
  const [testLanguage, setTestLanguage] = useState<'vi' | 'en'>('vi');
  const [testResult, setTestResult] = useState<TestQueryResponse | null>(null);

  // Answer log filter
  const [outcomeFilter, setOutcomeFilter] = useState<AiAnswerOutcome | ''>('');

  const settingsQuery = useQuery({
    queryKey: AI_SETTINGS_QUERY_KEY,
    queryFn: getAiSettings,
    retry: false,
  });

  const isPlanLocked =
    settingsQuery.error instanceof ApiClientError && settingsQuery.error.status === 402;

  const channelsQuery = useQuery({
    queryKey: ['channels'],
    queryFn: listChannels,
    enabled: !isPlanLocked,
  });

  const docsQuery = useQuery({
    queryKey: AI_DOCS_QUERY_KEY,
    queryFn: () => listKnowledgeDocuments(),
    enabled: !isPlanLocked && activeTab === 'documents',
  });

  const answersQuery = useQuery({
    queryKey: [...AI_ANSWERS_QUERY_KEY, outcomeFilter],
    queryFn: () =>
      listAiAnswers({
        outcome: outcomeFilter || undefined,
        limit: 50,
      }),
    enabled: !isPlanLocked && activeTab === 'answers',
  });

  const connectMutation = useMutation({
    mutationFn: () =>
      connectAiHub({
        org_id: orgId.trim(),
        api_key: apiKey.trim(),
        ...(baseUrl.trim() ? { base_url: baseUrl.trim() } : {}),
        mode: 'byo',
      }),
    onSuccess: () => {
      setApiKey('');
      void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY });
      pushToast({ title: 'Context Hub connected', tone: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Connection failed',
        description: err instanceof Error ? err.message : 'Unable to connect Context Hub',
        tone: 'danger',
      });
    },
  });

  const provisionManagedMutation = useMutation({
    mutationFn: provisionManagedAiHub,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY });
      pushToast({ title: 'Managed Context Hub provisioned', tone: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Managed provisioning unavailable',
        description: err instanceof Error ? err.message : 'Connect your own hub org instead',
        tone: 'warning',
      });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: disconnectAiHub,
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: AI_DOCS_QUERY_KEY });
      pushToast({
        title: 'Context Hub disconnected',
        description: `${res.docs_marked_pending} document(s) marked pending.`,
        tone: 'info',
      });
    },
  });

  const saveSettingsMutation = useMutation({
    mutationFn: () => {
      const current = settingsQuery.data;
      return updateAiSettings({
        mode: modeDraft ?? current?.mode ?? 'off',
        channels: channelsDraft ?? current?.channels ?? [],
        guardrails: {
          signature: signatureDraft ?? current?.guardrails.signature ?? 'AI assistant',
          max_replies_per_ticket:
            maxRepliesDraft ?? current?.guardrails.max_replies_per_ticket ?? 3,
        },
      });
    },
    onSuccess: () => {
      setModeDraft(null);
      setChannelsDraft(null);
      setSignatureDraft(null);
      setMaxRepliesDraft(null);
      void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY });
      pushToast({ title: 'AI settings saved', tone: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Unable to save settings',
        description: err instanceof Error ? err.message : 'Check plan entitlements',
        tone: 'danger',
      });
    },
  });

  const createDocMutation = useMutation({
    mutationFn: () =>
      createKnowledgeDocument({
        title: docTitle.trim(),
        source: docSource,
        format: 'markdown',
        language: docLanguage,
        body: docBody,
        sensitivity: 'internal',
        tags: [],
        auto_sync: true,
      }),
    onSuccess: () => {
      setDocTitle('');
      setDocBody('');
      setDocError(null);
      void queryClient.invalidateQueries({ queryKey: AI_DOCS_QUERY_KEY });
      pushToast({ title: 'Knowledge document created & synced', tone: 'success' });
    },
    onError: (err) => {
      setDocError(err instanceof Error ? err.message : 'Failed to create document');
    },
  });

  const uploadDocMutation = useMutation({
    mutationFn: (file: File) =>
      uploadKnowledgeDocument(file, { source: docSource, language: docLanguage }),
    onSuccess: () => {
      setDocError(null);
      void queryClient.invalidateQueries({ queryKey: AI_DOCS_QUERY_KEY });
      pushToast({ title: 'File uploaded to Context Hub', tone: 'success' });
    },
    onError: (err) => {
      setDocError(err instanceof Error ? err.message : 'File upload failed');
    },
  });

  const syncDocMutation = useMutation({
    mutationFn: syncKnowledgeDocument,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: AI_DOCS_QUERY_KEY });
      pushToast({ title: 'Document synced', tone: 'success' });
    },
  });

  const syncAllMutation = useMutation({
    mutationFn: syncAllKnowledgeDocuments,
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: AI_DOCS_QUERY_KEY });
      pushToast({
        title: 'Knowledge sync complete',
        description: `Synced: ${res.synced}, Failed: ${res.failed}`,
        tone: res.failed > 0 ? 'warning' : 'success',
      });
    },
  });

  const deleteDocMutation = useMutation({
    mutationFn: deleteKnowledgeDocument,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: AI_DOCS_QUERY_KEY });
      pushToast({ title: 'Document deleted', tone: 'info' });
    },
  });

  const testQueryMutation = useMutation({
    mutationFn: () =>
      runAiTestQuery({
        query: testQueryText.trim(),
        language: testLanguage,
        limit: 6,
        token_budget: 4000,
      }),
    onSuccess: (res) => {
      setTestResult(res);
    },
    onError: (err) => {
      pushToast({
        title: 'Test query failed',
        description: err instanceof Error ? err.message : 'Check hub connection & AI credits',
        tone: 'danger',
      });
    },
  });

  if (settingsQuery.isLoading) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (isPlanLocked) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-ink)]">
            AI Knowledge &amp; Auto-Reply
          </h1>
          <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
            Connect Trizy Context Hub to ground AI suggestions and automated replies in your docs.
          </p>
        </div>
        <div
          role="region"
          aria-label="Upgrade required"
          className="rounded-[var(--radius-lg)] border border-amber-300 bg-amber-50/70 p-6 dark:border-amber-700 dark:bg-amber-950/30"
        >
          <h2 className="text-base font-semibold text-[var(--color-ink)]">
            Upgrade to unlock AI Knowledge &amp; Auto-Reply
          </h2>
          <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
            Your current plan does not include AI Knowledge. Upgrade to Starter for agent reply
            suggestions or Business for 24/7 grounded auto-reply.
          </p>
          <div className="mt-4">
            <Link
              href="/settings/billing/plans"
              className="inline-flex items-center rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
            >
              View Plans &amp; Upgrade
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const settings = settingsQuery.data;
  const effectiveMode = modeDraft ?? settings?.mode ?? 'off';
  const effectiveChannels = channelsDraft ?? settings?.channels ?? [];
  const effectiveSignature = signatureDraft ?? settings?.guardrails.signature ?? 'AI assistant';
  const effectiveMaxReplies = maxRepliesDraft ?? settings?.guardrails.max_replies_per_ticket ?? 3;

  const handleConnectSubmit = (e: FormEvent) => {
    e.preventDefault();
    connectMutation.mutate();
  };

  const handleCreateDocSubmit = (e: FormEvent) => {
    e.preventDefault();
    createDocMutation.mutate();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      uploadDocMutation.mutate(file);
      e.target.value = '';
    }
  };

  const toggleChannel = (channelId: string) => {
    const next = effectiveChannels.includes(channelId)
      ? effectiveChannels.filter((id) => id !== channelId)
      : [...effectiveChannels, channelId];
    setChannelsDraft(next);
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold text-[var(--color-ink)]">
            <Bot className="h-5 w-5 text-[var(--color-accent)]" aria-hidden="true" />
            AI Knowledge &amp; Auto-Reply
          </h1>
          <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
            Powered by Trizy Context Hub. Customer PII is redacted before retrieval and every reply
            is strictly grounded with citations.
          </p>
        </div>
        {settings && (
          <Badge tone={settings.hub.connected ? 'success' : 'neutral'}>
            {settings.hub.connected
              ? `Hub Connected (${settings.hub.org_id})`
              : 'Hub Not Connected'}
          </Badge>
        )}
      </header>

      <div
        role="tablist"
        aria-label="AI Knowledge sections"
        className="flex flex-wrap gap-2 border-b border-[var(--color-border)] pb-2"
      >
        {(
          [
            { key: 'connection', label: 'Connection & Mode', icon: Link2 },
            { key: 'documents', label: 'Documents', icon: FileText },
            { key: 'test', label: 'Test Query', icon: FlaskConical },
            { key: 'answers', label: 'Answer Log', icon: ScrollText },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-[var(--radius-md)] px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer',
                selected
                  ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                  : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-subtle)]',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONNECTION & MODE */}
      {activeTab === 'connection' && settings && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Context Hub Connection
              </h2>
              <Badge tone={settings.hub.status === 'ok' ? 'success' : 'warning'}>
                {settings.hub.status}
              </Badge>
            </div>

            {settings.hub.connected ? (
              <div className="space-y-3 text-sm">
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <dt className="text-[var(--color-ink-muted)]">Provider</dt>
                  <dd className="font-medium text-[var(--color-ink)]">{settings.provider}</dd>
                  <dt className="text-[var(--color-ink-muted)]">Organization ID</dt>
                  <dd className="font-mono text-[var(--color-ink)]">{settings.hub.org_id}</dd>
                  <dt className="text-[var(--color-ink-muted)]">API Key</dt>
                  <dd className="font-mono text-[var(--color-ink)]">
                    orgk_••••{settings.hub.key_last4 ?? '****'}
                  </dd>
                </dl>
                {settings.hub.warnings.length > 0 && (
                  <ErrorBanner message={settings.hub.warnings.join(' ')} />
                )}
                <Button
                  variant="danger"
                  size="sm"
                  leftIcon={<Unplug className="h-4 w-4" />}
                  isLoading={disconnectMutation.isPending}
                  onClick={() => disconnectMutation.mutate()}
                >
                  Disconnect Hub
                </Button>
              </div>
            ) : (
              <form onSubmit={handleConnectSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="ai-hub-org-id"
                    className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
                  >
                    Context Hub Organization ID
                  </label>
                  <Input
                    id="ai-hub-org-id"
                    value={orgId}
                    onChange={(e) => setOrgId(e.target.value)}
                    placeholder="e.g. acme_vn"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="ai-hub-api-key"
                    className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
                  >
                    Org API Key (orgk_…)
                  </label>
                  <Input
                    id="ai-hub-api-key"
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="orgk_..."
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="ai-hub-base-url"
                    className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
                  >
                    Hub Base URL (optional)
                  </label>
                  <Input
                    id="ai-hub-base-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://context-hub.letridev.cloud"
                  />
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button type="submit" size="sm" isLoading={connectMutation.isPending}>
                    Connect BYO Hub
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    isLoading={provisionManagedMutation.isPending}
                    onClick={() => provisionManagedMutation.mutate()}
                  >
                    Auto-Provision Managed Hub
                  </Button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Auto-Reply Mode &amp; Guardrails
            </h2>

            <div>
              <label
                htmlFor="ai-mode-select"
                className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
              >
                Operating Mode
              </label>
              <select
                id="ai-mode-select"
                value={effectiveMode}
                onChange={(e) => setModeDraft(e.target.value as AiMode)}
                className="h-9 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                {AI_MODES.map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="ai-signature"
                  className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
                >
                  Bot Label / Signature
                </label>
                <Input
                  id="ai-signature"
                  value={effectiveSignature}
                  onChange={(e) => setSignatureDraft(e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="ai-max-replies"
                  className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
                >
                  Max Bot Replies / Ticket
                </label>
                <Input
                  id="ai-max-replies"
                  type="number"
                  min={1}
                  max={20}
                  value={effectiveMaxReplies}
                  onChange={(e) => setMaxRepliesDraft(Number(e.target.value) || 1)}
                />
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[var(--color-ink)]">
                Opted-In Channels (leave empty for all channels)
              </span>
              <div className="flex flex-wrap gap-2">
                {(channelsQuery.data ?? []).map((ch) => {
                  const checked = effectiveChannels.includes(ch.id);
                  return (
                    <label
                      key={ch.id}
                      className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border)] px-2.5 py-1 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleChannel(ch.id)}
                      />
                      <span>{ch.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <Button
              size="sm"
              isLoading={saveSettingsMutation.isPending}
              onClick={() => saveSettingsMutation.mutate()}
            >
              Save AI Settings
            </Button>
          </section>
        </div>
      )}

      {/* TAB 2: DOCUMENTS */}
      {activeTab === 'documents' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateDocSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Add Knowledge Document
              </h2>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-surface-subtle)] cursor-pointer">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Upload File (≤10 MB)
                  <input
                    type="file"
                    accept=".md,.txt,.csv,.jsonl,.pdf,.docx,.xlsx"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                </label>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  isLoading={syncAllMutation.isPending}
                  onClick={() => syncAllMutation.mutate()}
                >
                  Sync All
                </Button>
              </div>
            </div>

            {docError && <ErrorBanner message={docError} />}

            <div className="grid gap-3 sm:grid-cols-3">
              <Input
                aria-label="Document title"
                placeholder="Document title (e.g. Refund Policy)"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                required
              />
              <select
                aria-label="Document source"
                value={docSource}
                onChange={(e) => setDocSource(e.target.value as KnowledgeDocumentSource)}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                {KNOWLEDGE_DOCUMENT_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                aria-label="Document language"
                value={docLanguage}
                onChange={(e) => setDocLanguage(e.target.value as 'vi' | 'en')}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                <option value="vi">Tiếng Việt (vi)</option>
                <option value="en">English (en)</option>
              </select>
            </div>

            <textarea
              aria-label="Document body"
              rows={4}
              value={docBody}
              onChange={(e) => setDocBody(e.target.value)}
              placeholder="Write policy, FAQ, or product documentation in Markdown… Secret Guard automatically blocks API keys and credentials."
              required
              className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 text-sm text-[var(--color-ink)]"
            />
            <Button type="submit" size="sm" isLoading={createDocMutation.isPending}>
              Save &amp; Sync Document
            </Button>
          </form>

          <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] overflow-x-auto">
            {docsQuery.isLoading ? (
              <div className="p-4">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (docsQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No knowledge documents yet"
                description="Add a policy or FAQ above to sync it to Context Hub."
              />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--color-border)] text-[var(--color-ink-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Title</th>
                    <th className="px-4 py-2.5">Source</th>
                    <th className="px-4 py-2.5">Lang</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {docsQuery.data?.items.map((doc) => (
                    <tr key={doc.id}>
                      <td className="px-4 py-2.5 font-medium text-[var(--color-ink)]">
                        {doc.title}
                        {doc.error && <div className="text-[11px] text-rose-600">{doc.error}</div>}
                      </td>
                      <td className="px-4 py-2.5 text-[var(--color-ink-muted)]">{doc.source}</td>
                      <td className="px-4 py-2.5 uppercase text-[var(--color-ink-muted)]">
                        {doc.language}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge tone={DOC_STATUS_TONE[doc.status]}>{doc.status}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right space-x-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={doc.status === 'read_only_plan'}
                          onClick={() => syncDocMutation.mutate(doc.id)}
                        >
                          Sync
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${doc.title}`}
                          onClick={() => deleteDocMutation.mutate(doc.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: TEST QUERY */}
      {activeTab === 'test' && (
        <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">
            Try It — Test Grounded Retrieval &amp; Answer
          </h2>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="Customer test question"
              className="flex-1 min-w-[240px]"
              placeholder="Ask a customer question (e.g. What is your refund policy?)"
              value={testQueryText}
              onChange={(e) => setTestQueryText(e.target.value)}
            />
            <select
              aria-label="Test language"
              value={testLanguage}
              onChange={(e) => setTestLanguage(e.target.value as 'vi' | 'en')}
              className="h-9 w-32 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
            >
              <option value="vi">Tiếng Việt</option>
              <option value="en">English</option>
            </select>
            <Button
              size="sm"
              disabled={testQueryText.trim().length < 2}
              isLoading={testQueryMutation.isPending}
              onClick={() => testQueryMutation.mutate()}
            >
              Run Query (1 credit)
            </Button>
          </div>

          {testResult && (
            <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={OUTCOME_TONE[testResult.outcome]}>{testResult.outcome}</Badge>
                <span className="text-[var(--color-ink-muted)]">
                  Credits: {testResult.credits_consumed} · Latency: {testResult.latency_ms}ms
                </span>
              </div>
              <div>
                <span className="font-semibold text-[var(--color-ink)]">
                  PII-Redacted Query sent to Hub:
                </span>{' '}
                <code className="text-[var(--color-ink-muted)]">{testResult.redacted_query}</code>
              </div>
              {testResult.answer ? (
                <div className="rounded-[var(--radius-sm)] bg-[var(--color-surface-elevated)] p-3 text-sm text-[var(--color-ink)]">
                  {testResult.answer}
                </div>
              ) : (
                <p className="text-amber-700 dark:text-amber-300">
                  Handoff triggered ({testResult.handoff_reason ?? 'insufficient context'}).
                </p>
              )}
              {testResult.citations.length > 0 && (
                <div>
                  <span className="font-semibold text-[var(--color-ink)]">Citations:</span>
                  <ul className="mt-1 list-disc pl-5 text-[var(--color-ink-muted)]">
                    {testResult.citations.map((c) => (
                      <li key={c.document_id}>
                        {c.title}{' '}
                        {typeof c.score === 'number' ? `(${Math.round(c.score * 100)}%)` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: ANSWER LOG & ANALYTICS */}
      {activeTab === 'answers' && (
        <div className="space-y-4">
          {answersQuery.data && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { label: 'Total Events', value: answersQuery.data.analytics.total },
                { label: 'Auto-Sent', value: answersQuery.data.analytics.sent },
                { label: 'Suggested', value: answersQuery.data.analytics.suggested },
                { label: 'Handoffs', value: answersQuery.data.analytics.handoff },
                { label: 'Credits Used', value: answersQuery.data.analytics.total_credits },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-3"
                >
                  <div className="text-[11px] text-[var(--color-ink-muted)]">{stat.label}</div>
                  <div className="mt-0.5 text-lg font-semibold text-[var(--color-ink)]">
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <label htmlFor="ai-outcome-filter" className="text-xs text-[var(--color-ink-muted)]">
              Filter by outcome:
            </label>
            <select
              id="ai-outcome-filter"
              value={outcomeFilter}
              onChange={(e) => setOutcomeFilter(e.target.value as AiAnswerOutcome | '')}
              className="h-9 w-44 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
            >
              <option value="">All outcomes</option>
              <option value="sent">Sent</option>
              <option value="suggested">Suggested</option>
              <option value="handoff">Handoff</option>
              <option value="blocked">Blocked</option>
            </select>
          </div>

          <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] overflow-x-auto">
            {answersQuery.isLoading ? (
              <div className="p-4">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (answersQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No AI answers recorded yet"
                description="Run a test query or enable auto-reply to see audited answer logs here."
              />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--color-border)] text-[var(--color-ink-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Outcome</th>
                    <th className="px-4 py-2.5">Preview / Reason</th>
                    <th className="px-4 py-2.5">Citations</th>
                    <th className="px-4 py-2.5">Credits</th>
                    <th className="px-4 py-2.5">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {answersQuery.data?.items.map((item) => (
                    <tr key={item.id}>
                      <td className="px-4 py-2.5">
                        <Badge tone={OUTCOME_TONE[item.outcome]}>{item.outcome}</Badge>
                      </td>
                      <td className="px-4 py-2.5 max-w-md truncate text-[var(--color-ink)]">
                        {item.answer_preview ?? item.handoff_reason ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 text-[var(--color-ink-muted)]">
                        {item.citations.map((c) => c.title).join(', ') || '—'}
                      </td>
                      <td className="px-4 py-2.5">{item.credits}</td>
                      <td className="px-4 py-2.5">{item.latency_ms}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
