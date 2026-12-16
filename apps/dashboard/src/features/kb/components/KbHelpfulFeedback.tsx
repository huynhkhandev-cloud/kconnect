'use client';

import { useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { withHelpChannel } from '../api/kb.api';
import { Button } from '@/components/ui';

export function KbHelpfulFeedback({
  slug,
  initialYes,
  initialNo,
  apiBaseUrl,
  channelToken,
}: {
  slug: string;
  initialYes: number;
  initialNo: number;
  apiBaseUrl: string;
  channelToken?: string;
}) {
  const [voted, setVoted] = useState<'yes' | 'no' | null>(null);
  const [yesCount, setYesCount] = useState(initialYes);
  const [noCount, setNoCount] = useState(initialNo);
  const [submitting, setSubmitting] = useState(false);

  const handleVote = async (helpful: boolean) => {
    if (voted || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        withHelpChannel(
          `${apiBaseUrl}/api/v1/kb/public/articles/${encodeURIComponent(slug)}/helpful`,
          channelToken,
        ),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ helpful }),
        },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          data?: { helpful_yes?: number; helpful_no?: number };
        };
        if (json.data?.helpful_yes !== undefined) setYesCount(json.data.helpful_yes);
        if (json.data?.helpful_no !== undefined) setNoCount(json.data.helpful_no);
        setVoted(helpful ? 'yes' : 'no');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-8 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4">
      <p className="text-sm font-medium text-[var(--color-ink)]">
        {voted ? 'Thank you for your feedback!' : 'Was this article helpful?'}
      </p>
      <div className="mt-3 flex items-center gap-2">
        <Button
          variant={voted === 'yes' ? 'primary' : 'secondary'}
          size="sm"
          disabled={voted !== null || submitting}
          leftIcon={<ThumbsUp className="h-3.5 w-3.5" />}
          onClick={() => void handleVote(true)}
        >
          Yes ({yesCount})
        </Button>
        <Button
          variant={voted === 'no' ? 'primary' : 'secondary'}
          size="sm"
          disabled={voted !== null || submitting}
          leftIcon={<ThumbsDown className="h-3.5 w-3.5" />}
          onClick={() => void handleVote(false)}
        >
          No ({noCount})
        </Button>
      </div>
    </div>
  );
}
