'use client';

import { MessageCircle } from 'lucide-react';
import type { WidgetPosition } from '@kconnect/shared';

export interface WidgetPreviewProps {
  name: string;
  primaryColor: string;
  greeting: string;
  position: WidgetPosition;
  titleLabel: string;
}

export function WidgetPreview({
  name,
  primaryColor,
  greeting,
  position,
  titleLabel,
}: WidgetPreviewProps) {
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(primaryColor) ? primaryColor : '#1d4ed8';

  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4">
      <p className="mb-3 text-xs font-medium uppercase tracking-wide text-[var(--color-ink-muted)]">
        {titleLabel}
      </p>
      <div className={`flex flex-col gap-3 ${position === 'left' ? 'items-start' : 'items-end'}`}>
        <div className="w-full max-w-[260px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] shadow-[var(--shadow-sm)]">
          <div className="px-3.5 py-2.5 text-white" style={{ backgroundColor: safeColor }}>
            <p className="text-xs font-semibold truncate">{name || 'KConnect Support'}</p>
            <p className="text-[11px] opacity-90">Online</p>
          </div>
          <div className="p-3">
            <div className="rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-3 py-2 text-xs text-[var(--color-ink)]">
              {greeting || 'Hi! How can we help you today?'}
            </div>
          </div>
        </div>
        <div
          aria-hidden="true"
          className="flex h-11 w-11 items-center justify-center rounded-full text-white shadow-[var(--shadow-md)]"
          style={{ backgroundColor: safeColor }}
        >
          <MessageCircle className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}
