'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  isValidExactOrigin,
  type ChannelEmbedSnippetResponse,
  type ChannelResponse,
  type ChannelType,
  type CreateChannelRequest,
  type SupportedLocale,
  type UpdateChannelRequest,
  type WidgetPosition,
} from '@kconnect/shared';
import { Check, Code2, Copy, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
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
import { ApiClientError } from '@/lib/http/api.client';
import {
  CHANNELS_QUERY_KEY,
  createChannel,
  deleteChannel,
  getChannelEmbedSnippet,
  listChannels,
  rotateChannelIdentitySecret,
  rotateChannelToken,
  updateChannel,
} from '../api/channels.api';
import { listCategories } from '@/features/settings/api/settings.api';
import { WidgetPreview } from './WidgetPreview';

interface ChannelFormState {
  type: ChannelType;
  name: string;
  originsText: string;
  primaryColor: string;
  greeting: string;
  offlineMessage: string;
  position: WidgetPosition;
  localeDefault: SupportedLocale;
  isIdentityVerificationRequired: boolean;
  requiresConsent: boolean;
  preChatEnabled: boolean;
  preChatTopicsText: string;
  preChatTopicMap: Record<string, string>;
  zaloAppId: string;
  zaloOaId: string;
  zaloOaSecret: string;
  zaloAccessToken: string;
  fbPageId: string;
  fbAppSecret: string;
  fbPageAccessToken: string;
  fbVerifyToken: string;
}

const DEFAULT_FORM_STATE: ChannelFormState = {
  type: 'web_chat',
  name: '',
  originsText: 'https://shop.example.com',
  primaryColor: '#1d4ed8',
  greeting: 'Hi! How can we help you today?',
  offlineMessage: 'We are currently offline. Leave your email and we will get back to you.',
  position: 'right',
  localeDefault: 'vi',
  isIdentityVerificationRequired: false,
  requiresConsent: false,
  preChatEnabled: false,
  preChatTopicsText: 'Billing, Technical Support',
  preChatTopicMap: {},
  zaloAppId: '',
  zaloOaId: '',
  zaloOaSecret: '',
  zaloAccessToken: '',
  fbPageId: '',
  fbAppSecret: '',
  fbPageAccessToken: '',
  fbVerifyToken: '',
};

function toFormState(channel: ChannelResponse): ChannelFormState {
  const preChat = channel.widget_settings.pre_chat_form;
  const topicField = preChat.fields.find((f) => f.key === 'topic');
  return {
    type: channel.type,
    name: channel.name,
    originsText: channel.allowed_origins.join('\n'),
    primaryColor: channel.widget_settings.primary_color,
    greeting: channel.widget_settings.greeting,
    offlineMessage: channel.widget_settings.offline_message,
    position: channel.widget_settings.position,
    localeDefault: channel.widget_settings.locale_default,
    isIdentityVerificationRequired: channel.is_identity_verification_required,
    requiresConsent: channel.requires_consent,
    preChatEnabled: Boolean(preChat.is_enabled),
    preChatTopicsText: topicField?.options?.join(', ') ?? 'Billing, Technical Support',
    preChatTopicMap: preChat.topic_category_map ? { ...preChat.topic_category_map } : {},
    zaloAppId: '',
    zaloOaId: '',
    zaloOaSecret: '',
    zaloAccessToken: '',
    fbPageId: '',
    fbAppSecret: '',
    fbPageAccessToken: '',
    fbVerifyToken: '',
  };
}

function parseOriginsInput(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export function ChannelsManager() {
  const t = useTranslations('channels');
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();

  const [formOpen, setFormOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<ChannelResponse | null>(null);
  const [formState, setFormState] = useState<ChannelFormState>(DEFAULT_FORM_STATE);
  const [formError, setFormError] = useState<string | null>(null);

  const [snippetData, setSnippetData] = useState<ChannelEmbedSnippetResponse | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<{
    channelName: string;
    secret: string;
  } | null>(null);

  const channelsQuery = useQuery({
    queryKey: CHANNELS_QUERY_KEY,
    queryFn: listChannels,
  });

  const categoriesQuery = useQuery({
    queryKey: ['settings', 'categories', 'for-channels'],
    queryFn: () => listCategories(false),
    enabled: formOpen && formState.preChatEnabled,
  });

  const saveMutation = useMutation({
    mutationFn: async (input: {
      id?: string;
      payload: CreateChannelRequest | UpdateChannelRequest;
    }) =>
      input.id
        ? updateChannel(input.id, input.payload as UpdateChannelRequest)
        : createChannel(input.payload as CreateChannelRequest),
    onSuccess: async (_, vars) => {
      await queryClient.invalidateQueries({ queryKey: CHANNELS_QUERY_KEY });
      setFormOpen(false);
      setEditingChannel(null);
      setFormError(null);
      pushToast({
        title: vars.id ? t('updatedToast') : t('createdToast'),
        tone: 'success',
      });
    },
    onError: (err) => {
      setFormError(extractErrorMessage(err, 'Failed to save channel'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteChannel,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: CHANNELS_QUERY_KEY });
      pushToast({ title: t('deletedToast'), tone: 'info' });
    },
  });

  const rotateTokenMutation = useMutation({
    mutationFn: rotateChannelToken,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: CHANNELS_QUERY_KEY });
      pushToast({ title: t('tokenRotatedToast'), tone: 'success' });
    },
  });

  const rotateSecretMutation = useMutation({
    mutationFn: async (channel: ChannelResponse) => {
      const res = await rotateChannelIdentitySecret(channel.id);
      return { channelName: channel.name, secret: res.identity_secret };
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: CHANNELS_QUERY_KEY });
      setRevealedSecret(result);
      pushToast({ title: t('secretRotatedToast'), tone: 'warning' });
    },
  });

  const snippetMutation = useMutation({
    mutationFn: getChannelEmbedSnippet,
    onSuccess: (data) => {
      setCopiedSnippet(false);
      setSnippetData(data);
    },
  });

  function openCreateDialog() {
    setEditingChannel(null);
    setFormState(DEFAULT_FORM_STATE);
    setFormError(null);
    setFormOpen(true);
  }

  function openEditDialog(channel: ChannelResponse) {
    setEditingChannel(channel);
    setFormState(toFormState(channel));
    setFormError(null);
    setFormOpen(true);
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const isWebChat = formState.type === 'web_chat';
    const origins = isWebChat ? parseOriginsInput(formState.originsText) : [];
    if (
      isWebChat &&
      (origins.length === 0 || origins.some((origin) => !isValidExactOrigin(origin)))
    ) {
      setFormError(t('invalidOriginError'));
      return;
    }

    let socialConfig: Record<string, unknown> | undefined;
    if (formState.type === 'zalo') {
      if (
        formState.zaloAppId.trim() ||
        formState.zaloOaId.trim() ||
        formState.zaloOaSecret.trim() ||
        formState.zaloAccessToken.trim()
      ) {
        socialConfig = {
          app_id: formState.zaloAppId.trim(),
          oa_id: formState.zaloOaId.trim(),
          oa_secret_key: formState.zaloOaSecret.trim(),
          access_token: formState.zaloAccessToken.trim(),
        };
      }
    } else if (formState.type === 'facebook') {
      if (
        formState.fbPageId.trim() ||
        formState.fbAppSecret.trim() ||
        formState.fbPageAccessToken.trim() ||
        formState.fbVerifyToken.trim()
      ) {
        socialConfig = {
          page_id: formState.fbPageId.trim(),
          app_secret: formState.fbAppSecret.trim(),
          page_access_token: formState.fbPageAccessToken.trim(),
          verify_token: formState.fbVerifyToken.trim(),
        };
      }
    }

    const topics = formState.preChatTopicsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const cleanedTopicMap: Record<string, string> = {};
    for (const topic of topics) {
      const catId = formState.preChatTopicMap[topic];
      if (catId) cleanedTopicMap[topic] = catId;
    }

    const basePayload = {
      name: formState.name.trim(),
      allowed_origins: origins,
      ...(socialConfig ? { config: socialConfig } : {}),
      is_identity_verification_required: formState.isIdentityVerificationRequired,
      requires_consent: formState.requiresConsent,
      widget_settings: {
        primary_color: formState.primaryColor,
        greeting: formState.greeting.trim(),
        offline_message: formState.offlineMessage.trim(),
        position: formState.position,
        locale_default: formState.localeDefault,
        show_agent_avatars: true,
        ...(formState.preChatEnabled
          ? {
              pre_chat_form: {
                is_enabled: true,
                fields: [
                  { key: 'name', label: 'Your name', type: 'text' as const, required: true },
                  { key: 'email', label: 'Email', type: 'email' as const, required: true },
                  ...(topics.length > 0
                    ? [
                        {
                          key: 'topic',
                          label: 'Topic',
                          type: 'select' as const,
                          required: true,
                          options: topics,
                        },
                      ]
                    : []),
                ],
                ...(Object.keys(cleanedTopicMap).length > 0
                  ? { topic_category_map: cleanedTopicMap }
                  : {}),
              },
            }
          : editingChannel
            ? { pre_chat_form: { is_enabled: false, fields: [] } }
            : {}),
      },
    };

    if (editingChannel) {
      saveMutation.mutate({ id: editingChannel.id, payload: basePayload });
      return;
    }

    saveMutation.mutate({
      payload: {
        ...basePayload,
        type: formState.type,
        default_team_id: null,
        business_hours_id: null,
        is_active: true,
      },
    });
  }

  async function handleCopyText(text: string, markSnippet = false) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
    if (markSnippet) {
      setCopiedSnippet(true);
    }
    pushToast({ title: t('copiedToast'), tone: 'success' });
  }

  const channels = channelsQuery.data ?? [];

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-ink)]">{t('title')}</h1>
          <p className="mt-1 text-sm text-[var(--color-ink-muted)]">{t('subtitle')}</p>
        </div>
        <Button onClick={openCreateDialog}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t('createButton')}</span>
        </Button>
      </div>

      {revealedSecret && (
        <div
          role="status"
          className="rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-subtle)] p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[var(--color-ink)]">
                {t('oneTimeSecretTitle')} — {revealedSecret.channelName}
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-ink-muted)]">
                {t('oneTimeSecretHint')}
              </p>
              <code className="mt-2 block break-all rounded bg-[var(--color-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--color-ink)]">
                {revealedSecret.secret}
              </code>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyText(revealedSecret.secret)}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('copySnippet')}</span>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setRevealedSecret(null)}>
                {t('cancelButton')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {channelsQuery.isLoading && (
        <div className="grid gap-4">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      )}

      {channelsQuery.isError && (
        <ErrorBanner
          message={extractErrorMessage(channelsQuery.error, 'Request failed')}
          onRetry={() => void channelsQuery.refetch()}
        />
      )}

      {!channelsQuery.isLoading && !channelsQuery.isError && channels.length === 0 && (
        <EmptyState
          title={t('emptyTitle')}
          description={t('emptyBody')}
          action={<Button onClick={openCreateDialog}>{t('createButton')}</Button>}
        />
      )}

      {!channelsQuery.isLoading && !channelsQuery.isError && channels.length > 0 && (
        <div className="grid gap-4">
          {channels.map((channel) => (
            <article
              key={channel.id}
              className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 shadow-[var(--shadow-xs)]"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-black/10"
                      style={{ backgroundColor: channel.widget_settings.primary_color }}
                      aria-hidden="true"
                    />
                    <h2 className="text-base font-semibold text-[var(--color-ink)]">
                      {channel.name}
                    </h2>
                    <Badge tone="info">{channel.type}</Badge>
                    <Badge tone={channel.is_active ? 'success' : 'neutral'}>
                      {channel.is_active ? t('active') : t('inactive')}
                    </Badge>
                  </div>
                  <p className="font-mono text-xs text-[var(--color-ink-muted)]">
                    {channel.public_token}
                  </p>
                  {(channel.type === 'zalo' || channel.type === 'facebook') && (
                    <p className="font-mono text-[11px] text-[var(--color-ink-secondary)]">
                      Webhook: /api/v1/channels/{channel.type}/webhook/{channel.public_token}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {channel.allowed_origins.map((origin) => (
                      <span
                        key={origin}
                        className="rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)] px-2 py-0.5 font-mono text-xs text-[var(--color-ink-secondary)]"
                      >
                        {origin}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => snippetMutation.mutate(channel.id)}
                  >
                    <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('snippetButton')}</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => openEditDialog(channel)}>
                    {t('editButton')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => rotateTokenMutation.mutate(channel.id)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('rotateTokenButton')}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => rotateSecretMutation.mutate(channel)}
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('rotateSecretButton')}</span>
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => deleteMutation.mutate(channel.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('deleteButton')}</span>
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <Dialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={editingChannel ? t('editDialogTitle') : t('createDialogTitle')}
        className="max-w-3xl max-h-[90vh] overflow-y-auto"
      >
        <form onSubmit={handleFormSubmit} className="grid gap-5 md:grid-cols-[1.35fr_1fr]">
          <div className="flex flex-col gap-3.5">
            {formError && <ErrorBanner message={formError} />}
            {!editingChannel && (
              <Select
                label="Channel Type"
                value={formState.type}
                onValueChange={(value) =>
                  setFormState((prev) => ({ ...prev, type: value as ChannelType }))
                }
                options={[
                  { value: 'web_chat', label: 'Web Chat Widget' },
                  { value: 'zalo', label: 'Zalo Official Account (OA)' },
                  { value: 'facebook', label: 'Facebook Messenger' },
                  { value: 'email', label: 'Email Support' },
                ]}
              />
            )}
            <Input
              label={t('nameLabel')}
              placeholder={t('namePlaceholder')}
              required
              value={formState.name}
              onChange={(e) => setFormState((prev) => ({ ...prev, name: e.target.value }))}
            />
            {formState.type === 'zalo' && (
              <div className="space-y-2.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3">
                <p className="text-xs font-semibold text-[var(--color-ink)]">
                  Zalo OA Credentials (stored encrypted)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="App ID"
                    value={formState.zaloAppId}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, zaloAppId: e.target.value }))
                    }
                  />
                  <Input
                    label="OA ID"
                    value={formState.zaloOaId}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, zaloOaId: e.target.value }))
                    }
                  />
                </div>
                <Input
                  label="OA Secret Key"
                  type="password"
                  value={formState.zaloOaSecret}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, zaloOaSecret: e.target.value }))
                  }
                />
                <Input
                  label="OA Access Token"
                  type="password"
                  value={formState.zaloAccessToken}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, zaloAccessToken: e.target.value }))
                  }
                />
              </div>
            )}
            {formState.type === 'facebook' && (
              <div className="space-y-2.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3">
                <p className="text-xs font-semibold text-[var(--color-ink)]">
                  Facebook Messenger Credentials (stored encrypted)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="Page ID"
                    value={formState.fbPageId}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, fbPageId: e.target.value }))
                    }
                  />
                  <Input
                    label="Webhook Verify Token"
                    value={formState.fbVerifyToken}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, fbVerifyToken: e.target.value }))
                    }
                  />
                </div>
                <Input
                  label="App Secret"
                  type="password"
                  value={formState.fbAppSecret}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, fbAppSecret: e.target.value }))
                  }
                />
                <Input
                  label="Page Access Token"
                  type="password"
                  value={formState.fbPageAccessToken}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, fbPageAccessToken: e.target.value }))
                  }
                />
              </div>
            )}
            {formState.type === 'web_chat' && (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="channel-allowed-origins"
                  className="text-sm font-medium text-[var(--color-ink)]"
                >
                  {t('originsLabel')}
                </label>
                <textarea
                  id="channel-allowed-origins"
                  rows={3}
                  required
                  value={formState.originsText}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, originsText: e.target.value }))
                  }
                  className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5 font-mono text-xs text-[var(--color-ink)] focus:border-[var(--color-border-focus)]"
                />
                <p className="text-xs text-[var(--color-ink-muted)]">{t('originsHint')}</p>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Input
                label={t('primaryColorLabel')}
                value={formState.primaryColor}
                onChange={(e) =>
                  setFormState((prev) => ({ ...prev, primaryColor: e.target.value }))
                }
              />
              <Select
                label={t('positionLabel')}
                value={formState.position}
                onValueChange={(value) =>
                  setFormState((prev) => ({ ...prev, position: value as WidgetPosition }))
                }
                options={[
                  { value: 'right', label: t('positionRight') },
                  { value: 'left', label: t('positionLeft') },
                ]}
              />
            </div>
            <Input
              label={t('greetingLabel')}
              value={formState.greeting}
              onChange={(e) => setFormState((prev) => ({ ...prev, greeting: e.target.value }))}
            />
            <Input
              label={t('offlineMessageLabel')}
              value={formState.offlineMessage}
              onChange={(e) =>
                setFormState((prev) => ({ ...prev, offlineMessage: e.target.value }))
              }
            />
            <Select
              label={t('localeLabel')}
              value={formState.localeDefault}
              onValueChange={(value) =>
                setFormState((prev) => ({ ...prev, localeDefault: value as SupportedLocale }))
              }
              options={[
                { value: 'vi', label: 'Tiếng Việt (vi)' },
                { value: 'en', label: 'English (en)' },
              ]}
            />
            <label className="flex items-center gap-2 text-xs text-[var(--color-ink)]">
              <input
                type="checkbox"
                checked={formState.isIdentityVerificationRequired}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    isIdentityVerificationRequired: e.target.checked,
                  }))
                }
              />
              <span>{t('requireIdentityLabel')}</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-[var(--color-ink)]">
              <input
                type="checkbox"
                checked={formState.requiresConsent}
                onChange={(e) =>
                  setFormState((prev) => ({ ...prev, requiresConsent: e.target.checked }))
                }
              />
              <span>{t('requireConsentLabel')}</span>
            </label>
            <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3">
              <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-ink)]">
                <input
                  type="checkbox"
                  checked={formState.preChatEnabled}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, preChatEnabled: e.target.checked }))
                  }
                />
                <span>Enable pre-chat form &amp; topic routing</span>
              </label>
              {formState.preChatEnabled && (
                <div className="space-y-2 pt-1">
                  <Input
                    label="Topics (comma-separated)"
                    value={formState.preChatTopicsText}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, preChatTopicsText: e.target.value }))
                    }
                  />
                  {formState.preChatTopicsText
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((topic) => (
                      <div key={topic} className="grid grid-cols-[1fr_1fr] items-center gap-2">
                        <span className="truncate text-xs text-[var(--color-ink-secondary)]">
                          {topic} →
                        </span>
                        <Select
                          value={formState.preChatTopicMap[topic] ?? '__none__'}
                          onValueChange={(value) =>
                            setFormState((prev) => {
                              const nextMap = { ...prev.preChatTopicMap };
                              if (value === '__none__') delete nextMap[topic];
                              else nextMap[topic] = value;
                              return { ...prev, preChatTopicMap: nextMap };
                            })
                          }
                          options={[
                            { value: '__none__', label: 'No category' },
                            ...(categoriesQuery.data ?? []).map((cat) => ({
                              value: cat.id,
                              label: cat.name,
                            })),
                          ]}
                        />
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4">
            <WidgetPreview
              name={formState.name}
              primaryColor={formState.primaryColor}
              greeting={formState.greeting}
              position={formState.position}
              titleLabel={t('previewTitle')}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setFormOpen(false)}>
                {t('cancelButton')}
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? t('saving') : t('saveButton')}
              </Button>
            </div>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={snippetData !== null}
        onOpenChange={(open) => {
          if (!open) setSnippetData(null);
        }}
        title={t('snippetDialogTitle')}
        description={t('snippetDescription')}
        className="max-w-2xl"
      >
        {snippetData && (
          <div className="flex flex-col gap-3">
            <pre className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3.5 font-mono text-xs text-[var(--color-ink)]">
              <code>{snippetData.snippet}</code>
            </pre>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setSnippetData(null)}>
                {t('cancelButton')}
              </Button>
              <Button onClick={() => void handleCopyText(snippetData.snippet, true)}>
                {copiedSnippet ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{copiedSnippet ? t('copied') : t('copySnippet')}</span>
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
