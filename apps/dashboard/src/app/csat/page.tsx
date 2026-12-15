'use client';

import { Suspense, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Star } from 'lucide-react';
import { Button, ErrorBanner } from '@/components/ui';
import { ApiClientError, apiClient } from '@/lib/http/api.client';

function CsatSurveyForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [rating, setRating] = useState<number>(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) {
      setError('Missing survey token in URL.');
      return;
    }
    if (rating < 1 || rating > 5) {
      setError('Please select a rating from 1 to 5 stars.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await apiClient.request('/csat/submit', {
        method: 'POST',
        skipAuth: true,
        body: {
          token,
          rating,
          ...(comment.trim() ? { comment: comment.trim() } : {}),
        },
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to submit feedback');
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="space-y-2 text-center">
        <h1 className="text-lg font-semibold text-[var(--color-ink)]">
          Thank you for your feedback!
        </h1>
        <p className="text-sm text-[var(--color-ink-muted)]">
          Your {rating}-star rating has been recorded.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="text-center">
        <h1 className="text-lg font-semibold text-[var(--color-ink)]">
          Rate your support experience
        </h1>
        <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
          Select 1 to 5 stars and optionally share any comments.
        </p>
      </div>

      {error && <ErrorBanner message={error} />}

      <div
        role="group"
        aria-label="Star rating"
        className="flex items-center justify-center gap-2 py-2"
      >
        {[1, 2, 3, 4, 5].map((star) => {
          const active = star <= rating;
          return (
            <button
              key={star}
              type="button"
              aria-label={`${star} out of 5 stars`}
              aria-pressed={star === rating}
              onClick={() => setRating(star)}
              className="rounded-full p-2 transition-colors hover:bg-[var(--color-surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
            >
              <Star
                className={`h-7 w-7 ${
                  active ? 'fill-amber-400 text-amber-400' : 'text-[var(--color-ink-muted)]'
                }`}
              />
            </button>
          );
        })}
      </div>

      <div>
        <label
          htmlFor="csat-comment"
          className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
        >
          Additional comments (optional)
        </label>
        <textarea
          id="csat-comment"
          rows={3}
          maxLength={1000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Tell us what went well or what we can improve…"
          className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5 text-sm text-[var(--color-ink)]"
        />
      </div>

      <Button type="submit" isLoading={submitting} disabled={rating === 0} className="w-full">
        Submit rating
      </Button>
    </form>
  );
}

export default function PublicCsatPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--color-canvas)] p-6">
      <div className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-sm)]">
        <Suspense fallback={<p className="text-center text-sm">Loading survey…</p>}>
          <CsatSurveyForm />
        </Suspense>
      </div>
    </main>
  );
}
