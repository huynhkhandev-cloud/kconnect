'use client';

import { useState } from 'react';
import {
  API_TOKEN_SCOPES,
  WEBHOOK_EVENT_TYPES,
  type ApiTokenScope,
  type WebhookEventType,
} from '@kconnect/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Send, Trash2, Webhook } from 'lucide-react';
import { Badge, Button, Input, useToastContext } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import {
  API_TOKENS_QUERY_KEY,
  WEBHOOKS_QUERY_KEY,
  createApiToken,
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  listApiTokens,
  listWebhookDeliveries,
  listWebhookEndpoints,
  revokeApiToken,
  testWebhookEndpoint,
} from '../api/integrations.api';

export function IntegrationsManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();

  const [tokenName, setTokenName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<ApiTokenScope[]>(['tickets:read']);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);

  const [hookName, setHookName] = useState('');
  const [hookUrl, setHookUrl] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WebhookEventType[]>(['ticket.created']);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);

  const tokensQuery = useQuery({
    queryKey: API_TOKENS_QUERY_KEY,
    queryFn: listApiTokens,
  });

  const webhooksQuery = useQuery({
    queryKey: WEBHOOKS_QUERY_KEY,
    queryFn: listWebhookEndpoints,
  });

  const deliveriesQuery = useQuery({
    queryKey: ['integrations', 'deliveries', selectedEndpointId],
    queryFn: () => listWebhookDeliveries(selectedEndpointId!),
    enabled: Boolean(selectedEndpointId),
    refetchInterval: 15000,
  });

  const createTokenMutation = useMutation({
    mutationFn: () => createApiToken({ name: tokenName.trim(), scopes: selectedScopes }),
    onSuccess: (created) => {
      setTokenName('');
      setRevealedToken(created.plain_token);
      void queryClient.invalidateQueries({ queryKey: API_TOKENS_QUERY_KEY });
      pushToast({ tone: 'success', title: 'API token created — copy it now' });
    },
    onError: (err) =>
      pushToast({
        tone: 'danger',
        title: 'Failed to create token',
        description: err instanceof ApiClientError ? err.message : undefined,
      }),
  });

  const revokeTokenMutation = useMutation({
    mutationFn: (id: string) => revokeApiToken(id),
    onSuccess: () => {
      setRevealedToken(null);
      void queryClient.invalidateQueries({ queryKey: API_TOKENS_QUERY_KEY });
      pushToast({ tone: 'info', title: 'API token revoked' });
    },
  });

  const createHookMutation = useMutation({
    mutationFn: () =>
      createWebhookEndpoint({
        name: hookName.trim(),
        url: hookUrl.trim(),
        events: selectedEvents,
      }),
    onSuccess: (created) => {
      setHookName('');
      setHookUrl('');
      setRevealedSecret(created.signing_secret);
      void queryClient.invalidateQueries({ queryKey: WEBHOOKS_QUERY_KEY });
      pushToast({ tone: 'success', title: 'Webhook endpoint created' });
    },
    onError: (err) =>
      pushToast({
        tone: 'danger',
        title: 'Failed to create webhook',
        description: err instanceof ApiClientError ? err.message : undefined,
      }),
  });

  const deleteHookMutation = useMutation({
    mutationFn: (id: string) => deleteWebhookEndpoint(id),
    onSuccess: (_, id) => {
      setRevealedSecret(null);
      if (selectedEndpointId === id) setSelectedEndpointId(null);
      void queryClient.invalidateQueries({ queryKey: WEBHOOKS_QUERY_KEY });
      pushToast({ tone: 'info', title: 'Webhook deleted' });
    },
  });

  const testHookMutation = useMutation({
    mutationFn: (id: string) => testWebhookEndpoint(id),
    onSuccess: (delivery) => {
      setSelectedEndpointId(delivery.endpoint_id);
      void queryClient.invalidateQueries({
        queryKey: ['integrations', 'deliveries', delivery.endpoint_id],
      });
      pushToast({
        tone: delivery.status === 'delivered' ? 'success' : 'warning',
        title: `Test ping: ${delivery.status}`,
      });
    },
  });

  async function copyToken(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      pushToast({ tone: 'success', title: 'Token copied' });
    } catch {
      pushToast({ tone: 'warning', title: 'Select and copy the token manually' });
    }
  }

  const toggleScope = (scope: ApiTokenScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const toggleEvent = (evt: WebhookEventType) => {
    setSelectedEvents((prev) =>
      prev.includes(evt) ? prev.filter((e) => e !== evt) : [...prev, evt],
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8">
      <div>
        <h1 className="text-xl font-semibold text-[var(--color-ink)]">
          API Tokens &amp; Outbound Webhooks
        </h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Issue scoped bearer tokens for external integrations and configure HMAC-signed HTTPS
          webhooks.
        </p>
      </div>

      {/* API Tokens */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[var(--color-accent)]" />
          <h2 className="text-base font-semibold text-[var(--color-ink)]">API Tokens</h2>
        </div>

        {revealedToken && (
          <div className="rounded-[var(--radius-md)] border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-950/30">
            <p className="font-semibold text-[var(--color-ink)]">
              Copy this API token now — it will not be shown again:
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 break-all rounded bg-[var(--color-surface)] px-2 py-1 font-mono">
                {revealedToken}
              </code>
              <Button
                size="sm"
                variant="secondary"
                aria-label="Copy API token"
                onClick={() => void copyToken(revealedToken)}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-3">
          <Input
            label="Token Name"
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="e.g., ERP Ticket Sync"
          />
          <div className="flex flex-wrap gap-2">
            {API_TOKEN_SCOPES.map((scope) => (
              <label
                key={scope}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border)] px-2.5 py-1 text-xs cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selectedScopes.includes(scope)}
                  onChange={() => toggleScope(scope)}
                />
                <span className="font-mono">{scope}</span>
              </label>
            ))}
          </div>
          <Button
            size="sm"
            disabled={!tokenName.trim() || selectedScopes.length === 0}
            isLoading={createTokenMutation.isPending}
            onClick={() => createTokenMutation.mutate()}
          >
            Generate API Token
          </Button>
        </div>

        <div className="divide-y divide-[var(--color-border)] pt-2">
          {(tokensQuery.data ?? []).map((tok) => (
            <div key={tok.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[var(--color-ink)]">{tok.name}</span>
                  <code className="text-xs text-[var(--color-ink-muted)]">{tok.token_prefix}…</code>
                  {tok.revoked_at ? (
                    <Badge tone="danger">revoked</Badge>
                  ) : (
                    <Badge tone="success">active</Badge>
                  )}
                </div>
                <p className="text-xs text-[var(--color-ink-muted)]">
                  Last used{' '}
                  {tok.last_used_at ? new Date(tok.last_used_at).toLocaleString() : 'never'}
                </p>
                <div className="flex flex-wrap gap-1">
                  {tok.scopes.map((sc) => (
                    <Badge key={sc} tone="neutral">
                      {sc}
                    </Badge>
                  ))}
                </div>
              </div>
              {!tok.revoked_at && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => revokeTokenMutation.mutate(tok.id)}
                >
                  Revoke
                </Button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Outbound Webhooks */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Webhook className="h-4 w-4 text-[var(--color-accent)]" />
          <h2 className="text-base font-semibold text-[var(--color-ink)]">Outbound Webhooks</h2>
        </div>

        {revealedSecret && (
          <div className="rounded-[var(--radius-md)] border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-950/30">
            <p className="font-semibold text-[var(--color-ink)]">
              Webhook HMAC-SHA256 signing secret (save now):
            </p>
            <code className="mt-1 block break-all rounded bg-[var(--color-surface)] px-2 py-1 font-mono">
              {revealedSecret}
            </code>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Endpoint Name"
            value={hookName}
            onChange={(e) => setHookName(e.target.value)}
            placeholder="e.g., Slack Notifier"
          />
          <Input
            label="HTTPS Target URL"
            value={hookUrl}
            onChange={(e) => setHookUrl(e.target.value)}
            placeholder="https://hooks.partner.example.com/kconnect"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {WEBHOOK_EVENT_TYPES.filter((e) => e !== 'webhook.test').map((evt) => (
            <label
              key={evt}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border)] px-2.5 py-1 text-xs cursor-pointer"
            >
              <input
                type="checkbox"
                checked={selectedEvents.includes(evt)}
                onChange={() => toggleEvent(evt)}
              />
              <span className="font-mono">{evt}</span>
            </label>
          ))}
        </div>

        <Button
          size="sm"
          disabled={!hookName.trim() || !hookUrl.trim() || selectedEvents.length === 0}
          isLoading={createHookMutation.isPending}
          onClick={() => createHookMutation.mutate()}
        >
          Add Webhook Endpoint
        </Button>

        <div className="divide-y divide-[var(--color-border)] pt-2">
          {(webhooksQuery.data ?? []).map((ep) => (
            <div key={ep.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[var(--color-ink)]">{ep.name}</span>
                  <Badge tone={ep.is_active ? 'success' : 'neutral'}>
                    {ep.is_active ? 'active' : 'paused'}
                  </Badge>
                </div>
                <p className="truncate font-mono text-xs text-[var(--color-ink-muted)]">{ep.url}</p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setSelectedEndpointId(ep.id)}>
                  Logs
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Send className="h-3.5 w-3.5" />}
                  onClick={() => testHookMutation.mutate(ep.id)}
                >
                  Test
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${ep.name}`}
                  onClick={() => deleteHookMutation.mutate(ep.id)}
                >
                  <Trash2 className="h-3.5 w-3.5 text-red-600" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        {selectedEndpointId && (
          <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 space-y-2">
            <p className="text-xs font-semibold text-[var(--color-ink)]">Recent Deliveries</p>
            {deliveriesQuery.isLoading ? (
              <p role="status">Loading deliveries…</p>
            ) : deliveriesQuery.isError ? (
              <p role="alert">Could not load deliveries.</p>
            ) : (deliveriesQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-[var(--color-ink-muted)]">No deliveries recorded yet.</p>
            ) : (
              <div className="space-y-1.5">
                {(deliveriesQuery.data ?? []).map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs border-b border-[var(--color-border)] pb-1.5 last:border-0"
                  >
                    <div>
                      <span className="font-mono">{d.event_type}</span>
                      <p>{new Date(d.created_at).toLocaleString()}</p>
                      {d.error_message && <p>{d.error_message}</p>}
                      {d.next_retry_at && (
                        <p>Retry at {new Date(d.next_retry_at).toLocaleString()}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          d.status === 'delivered'
                            ? 'success'
                            : d.status === 'pending'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {d.status} ({d.attempt_count}/{d.max_attempts})
                      </Badge>
                      {d.response_status !== null && (
                        <span className="font-mono text-[var(--color-ink-muted)]">
                          HTTP {d.response_status}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
