'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  AlarmClock,
  BookOpen,
  Bot,
  Clock,
  CreditCard,
  Database,
  FolderTree,
  GitBranch,
  Megaphone,
  MessageSquareCode,
  MessageSquareQuote,
  ShieldCheck,
  UserCog,
  Users,
  UsersRound,
  Webhook,
  Zap,
} from 'lucide-react';
import { Can } from '@/features/auth/components/Can';
import { useCanManageBilling } from '@/features/billing/components/BillingAccess';

const SETTINGS_CARDS = [
  {
    href: '/settings/billing',
    title: null,
    description: null,
    icon: CreditCard,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/social-channels',
    title: 'Social Accounts, ZNS & Windows',
    description:
      'Connect Facebook Pages, Zalo OA, ZNS templates, outbound delivery retries, and optional personal channel add-ons.',
    icon: MessageSquareCode,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/channels',
    title: 'Channels (Web, Zalo, Messenger)',
    description:
      'Configure web chat widgets, email, Zalo OA, and Facebook Messenger webhooks and credentials.',
    icon: MessageSquareCode,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/users',
    title: 'Users & Roles',
    description: 'Invite support agents, manage RBAC roles, and disable or re-enable accounts.',
    icon: Users,
    permission: 'users:manage' as const,
  },
  {
    href: '/settings/teams',
    title: 'Teams',
    description: 'Organize support queues, team leads, and assignment strategies.',
    icon: UsersRound,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/classification',
    title: 'Classification & Fields',
    description:
      'Configure hierarchical categories, colored tags, and ticket/contact custom fields.',
    icon: FolderTree,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/routing',
    title: 'Routing Rules & Simulator',
    description:
      'Build condition-based team routing rules, reorder priority, and dry-run assignments.',
    icon: GitBranch,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/automation',
    title: 'Automation Rules',
    description:
      'Create event-driven workflows, enable templates, test dry runs, and review execution logs.',
    icon: Zap,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/campaigns',
    title: 'Marketing Campaigns',
    description:
      'Build email templates, authenticate sending domains, target CDP segments, and track campaign analytics.',
    icon: Megaphone,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/cdp',
    title: 'CDP, Imports & Segments',
    description:
      'Manage dynamic customer schemas, Bronze/Silver/Gold CSV imports with AI repair, consent, and segments.',
    icon: Database,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/ai-knowledge',
    title: 'AI Knowledge & Auto-Reply',
    description:
      'Connect Context Hub, sync policies/FAQs with Secret Guard, configure grounded auto-reply and inspect answer logs.',
    icon: Bot,
    permission: 'settings:write' as const,
  },
  {
    href: '/kb',
    title: 'Knowledge Base',
    description:
      'Author and publish help center articles, organize categories, and power widget suggestions.',
    icon: BookOpen,
    permission: 'settings:read' as const,
  },
  {
    href: '/settings/canned-responses',
    title: 'Canned Responses',
    description: 'Manage reusable /shortcut templates with dynamic customer and ticket variables.',
    icon: MessageSquareQuote,
    permission: undefined,
  },
  {
    href: '/settings/sla',
    title: 'SLA Policies',
    description:
      'Set first-response and resolution targets per priority with business-hours awareness.',
    icon: AlarmClock,
    permission: 'settings:read' as const,
  },
  {
    href: '/settings/business-hours',
    title: 'Business Hours',
    description: 'Configure weekly operating intervals and time zones for widget availability.',
    icon: Clock,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/integrations',
    title: 'API Tokens & Webhooks',
    description:
      'Issue scoped bearer API tokens and configure HMAC-signed HTTPS outbound webhooks.',
    icon: Webhook,
    permission: 'settings:write' as const,
  },
  {
    href: '/settings/audit',
    title: 'Audit Log',
    description: 'Inspect append-only security and configuration change history.',
    icon: ShieldCheck,
    permission: 'audit:read' as const,
  },
  {
    href: '/settings/profile',
    title: 'My Profile & Sessions',
    description: 'Update language, desktop/sound alerts, or revoke all active sessions.',
    icon: UserCog,
    permission: undefined,
  },
];

export default function SettingsPage() {
  const t = useTranslations('billing');
  const canManageBilling = useCanManageBilling();
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-[var(--color-ink)]">Settings</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Manage channels, users, teams, canned responses, business hours, and audit history.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SETTINGS_CARDS.map((card) => {
          if (card.href === '/settings/billing' && !canManageBilling) return null;
          const Icon = card.icon;
          const node = (
            <Link
              key={card.href}
              href={card.href}
              className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 transition-colors hover:border-[var(--color-accent)]"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                {card.title ?? t('title')}
              </h2>
              <p className="text-xs text-[var(--color-ink-muted)]">
                {card.description ?? t('summary')}
              </p>
            </Link>
          );

          return card.permission ? (
            <Can key={card.href} permission={card.permission}>
              {node}
            </Can>
          ) : (
            node
          );
        })}
      </div>
    </div>
  );
}
