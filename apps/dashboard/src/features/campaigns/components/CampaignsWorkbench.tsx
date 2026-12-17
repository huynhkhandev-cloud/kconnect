'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CAMPAIGN_CHANNELS, type CampaignChannel } from '@kconnect/shared';
import { CheckCircle2, Globe, Mail, Megaphone, Send } from 'lucide-react';
import { Badge, Button, EmptyState, Input, Skeleton, useToastContext } from '@/components/ui';
import { listCdpSegments } from '@/features/cdp/api/cdp.api';
import { cn } from '@/lib/utils/cn.util';
import {
  CAMPAIGNS_QUERY_KEY,
  SENDING_DOMAINS_QUERY_KEY,
  TEMPLATES_QUERY_KEY,
  createCampaign,
  createSendingDomain,
  createTemplate,
  listCampaigns,
  listSendingDomains,
  listTemplates,
  sendCampaignNow,
  verifySendingDomain,
} from '../api/campaigns.api';

type CampaignTab = 'campaigns' | 'templates' | 'domains';

export function CampaignsWorkbench() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const [activeTab, setActiveTab] = useState<CampaignTab>('campaigns');

  // Campaign form
  const [cmpName, setCmpName] = useState('');
  const [cmpChannel, setCmpChannel] = useState<CampaignChannel>('email');
  const [cmpTemplateId, setCmpTemplateId] = useState('');
  const [cmpSegmentId, setCmpSegmentId] = useState('');

  // Template form
  const [tplName, setTplName] = useState('');
  const [tplSubject, setTplSubject] = useState('');
  const [tplBody, setTplBody] = useState('');

  // Domain form
  const [domainName, setDomainName] = useState('');

  const campaignsQuery = useQuery({ queryKey: CAMPAIGNS_QUERY_KEY, queryFn: listCampaigns });
  const templatesQuery = useQuery({ queryKey: TEMPLATES_QUERY_KEY, queryFn: listTemplates });
  const segmentsQuery = useQuery({ queryKey: ['cdp', 'segments'], queryFn: listCdpSegments });
  const domainsQuery = useQuery({
    queryKey: SENDING_DOMAINS_QUERY_KEY,
    queryFn: listSendingDomains,
    enabled: activeTab === 'domains',
  });

  const createCmpMutation = useMutation({
    mutationFn: () =>
      createCampaign({
        name: cmpName.trim(),
        channel: cmpChannel,
        template_id: cmpTemplateId,
        segment_id: cmpSegmentId,
        timezone: 'Asia/Ho_Chi_Minh',
        is_otp: false,
      }),
    onSuccess: () => {
      setCmpName('');
      void queryClient.invalidateQueries({ queryKey: CAMPAIGNS_QUERY_KEY });
      pushToast({ title: 'Campaign created', tone: 'success' });
    },
  });

  const sendCmpMutation = useMutation({
    mutationFn: sendCampaignNow,
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: CAMPAIGNS_QUERY_KEY });
      pushToast({
        title: 'Campaign dispatched',
        description: `Sent: ${res.totals.sent} · Cost: ${res.totals.cost_vnd.toLocaleString()} VND`,
        tone: 'success',
      });
    },
  });

  const createTplMutation = useMutation({
    mutationFn: () =>
      createTemplate({
        channel: 'email',
        name: tplName.trim(),
        subject: tplSubject.trim(),
        blocks: [
          { type: 'text', content: tplBody.trim(), align: 'left' },
          { type: 'footer', company_name: 'KConnect Workspace', address: 'Ho Chi Minh City' },
        ],
        variables: [],
      }),
    onSuccess: () => {
      setTplName('');
      setTplSubject('');
      setTplBody('');
      void queryClient.invalidateQueries({ queryKey: TEMPLATES_QUERY_KEY });
      pushToast({ title: 'Email template compiled & saved', tone: 'success' });
    },
  });

  const createDomainMutation = useMutation({
    mutationFn: () => createSendingDomain({ domain: domainName.trim() }),
    onSuccess: () => {
      setDomainName('');
      void queryClient.invalidateQueries({ queryKey: SENDING_DOMAINS_QUERY_KEY });
      pushToast({ title: 'Sending domain added (DNS records generated)', tone: 'success' });
    },
  });

  const verifyDomainMutation = useMutation({
    mutationFn: verifySendingDomain,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SENDING_DOMAINS_QUERY_KEY });
      pushToast({ title: 'Sending domain verified', tone: 'success' });
    },
  });

  const handleCmpSubmit = (e: FormEvent) => {
    e.preventDefault();
    createCmpMutation.mutate();
  };

  const handleTplSubmit = (e: FormEvent) => {
    e.preventDefault();
    createTplMutation.mutate();
  };

  const handleDomainSubmit = (e: FormEvent) => {
    e.preventDefault();
    createDomainMutation.mutate();
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-[var(--color-ink)]">
          <Megaphone className="h-5 w-5 text-[var(--color-accent)]" aria-hidden="true" />
          Marketing Campaigns
        </h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Design compliant email templates, authenticate sending domains, target CDP segments, and
          send across Email, Zalo ZNS/OA, and Facebook Messenger with automatic suppression &amp;
          unsubscribe enforcement.
        </p>
      </header>

      <div
        role="tablist"
        aria-label="Campaign sections"
        className="flex flex-wrap gap-2 border-b border-[var(--color-border)] pb-2"
      >
        {(
          [
            { key: 'campaigns', label: 'Campaigns', icon: Megaphone },
            { key: 'templates', label: 'Email & Message Templates', icon: Mail },
            { key: 'domains', label: 'Sending Domains (SPF/DKIM)', icon: Globe },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-[var(--radius-md)] px-3 py-1.5 text-sm font-medium cursor-pointer',
                activeTab === tab.key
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

      {/* TAB 1: CAMPAIGNS */}
      {activeTab === 'campaigns' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCmpSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">Create Campaign</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Input
                aria-label="Campaign name"
                placeholder="Campaign name"
                value={cmpName}
                onChange={(e) => setCmpName(e.target.value)}
                required
              />
              <select
                aria-label="Campaign channel"
                value={cmpChannel}
                onChange={(e) => setCmpChannel(e.target.value as CampaignChannel)}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                {CAMPAIGN_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                aria-label="Message template"
                value={cmpTemplateId}
                onChange={(e) => setCmpTemplateId(e.target.value)}
                required
                className="h-9 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                <option value="">Select template…</option>
                {(templatesQuery.data?.items ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Audience segment"
                value={cmpSegmentId}
                onChange={(e) => setCmpSegmentId(e.target.value)}
                required
                className="h-9 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                <option value="">Select CDP segment…</option>
                {(segmentsQuery.data?.items ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.lastCount})
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" size="sm" isLoading={createCmpMutation.isPending}>
              Create Draft Campaign
            </Button>
          </form>

          <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] overflow-x-auto">
            {campaignsQuery.isLoading ? (
              <div className="p-4">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (campaignsQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No campaigns yet"
                description="Create a template and CDP segment, then launch your first campaign."
              />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--color-border)] text-[var(--color-ink-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Campaign</th>
                    <th className="px-4 py-2.5">Channel</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Sent / Delivered / Opened</th>
                    <th className="px-4 py-2.5">Cost (VND)</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {campaignsQuery.data?.items.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5 font-medium text-[var(--color-ink)]">{c.name}</td>
                      <td className="px-4 py-2.5 text-[var(--color-ink-muted)]">{c.channel}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={c.status === 'completed' ? 'success' : 'info'}>
                          {c.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5">
                        {c.totals.sent} / {c.totals.delivered} / {c.totals.opened}
                      </td>
                      <td className="px-4 py-2.5">{c.totals.cost_vnd.toLocaleString()}</td>
                      <td className="px-4 py-2.5 text-right">
                        {c.status === 'draft' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            leftIcon={<Send className="h-3.5 w-3.5" />}
                            onClick={() => sendCmpMutation.mutate(c.id)}
                          >
                            Send Now
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: TEMPLATES */}
      {activeTab === 'templates' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleTplSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Create Email Block Template
            </h2>
            <Input
              aria-label="Template name"
              placeholder="Template name"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              required
            />
            <Input
              aria-label="Email subject"
              placeholder="Subject (e.g. Hello {{customer.full_name|Friend}}!)"
              value={tplSubject}
              onChange={(e) => setTplSubject(e.target.value)}
              required
            />
            <textarea
              aria-label="Email body text"
              rows={4}
              value={tplBody}
              onChange={(e) => setTplBody(e.target.value)}
              placeholder="Write message content… Unsubscribe link and List-Unsubscribe header are injected automatically."
              required
              className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 text-sm text-[var(--color-ink)]"
            />
            <Button type="submit" size="sm" isLoading={createTplMutation.isPending}>
              Compile &amp; Save Template
            </Button>
          </form>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Saved Templates ({templatesQuery.data?.items.length ?? 0})
            </h2>
            {(templatesQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No templates yet"
                description="Create an email template on the left."
              />
            ) : (
              <ul className="divide-y divide-[var(--color-border)] text-xs">
                {templatesQuery.data?.items.map((t) => (
                  <li key={t.id} className="flex items-center justify-between py-2">
                    <div>
                      <div className="font-medium text-[var(--color-ink)]">{t.name}</div>
                      <div className="text-[11px] text-[var(--color-ink-muted)]">
                        {t.subject ?? '—'}
                      </div>
                    </div>
                    <Badge tone="info">{t.channel}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: SENDING DOMAINS */}
      {activeTab === 'domains' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleDomainSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Authenticate Sending Domain
            </h2>
            <Input
              aria-label="Sending domain"
              placeholder="mail.yourdomain.vn"
              value={domainName}
              onChange={(e) => setDomainName(e.target.value)}
              required
            />
            <Button type="submit" size="sm" isLoading={createDomainMutation.isPending}>
              Add Domain &amp; Generate DNS
            </Button>
          </form>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Workspace Sending Domains ({domainsQuery.data?.items.length ?? 0})
            </h2>
            {(domainsQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No sending domains"
                description="Add a domain to generate SPF, DKIM, and DMARC records."
              />
            ) : (
              <ul className="divide-y divide-[var(--color-border)] text-xs">
                {domainsQuery.data?.items.map((d) => (
                  <li key={d.id} className="flex items-center justify-between py-2">
                    <span className="font-mono text-[var(--color-ink)]">{d.domain}</span>
                    <div className="flex items-center gap-2">
                      <Badge tone={d.verified ? 'success' : 'warning'}>
                        {d.verified ? 'Verified' : 'Pending DNS'}
                      </Badge>
                      {!d.verified && (
                        <Button
                          size="sm"
                          variant="ghost"
                          leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                          onClick={() => verifyDomainMutation.mutate(d.id)}
                        >
                          Verify
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
