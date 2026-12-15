'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { KbArticleDto, SupportedLocale } from '@kconnect/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Copy, ExternalLink, Plus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Select,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { Can } from '@/features/auth/components/Can';
import { ApiClientError } from '@/lib/http/api.client';
import {
  KB_ARTICLES_QUERY_KEY,
  KB_CATEGORIES_QUERY_KEY,
  createKbArticle,
  createKbCategory,
  deleteKbArticle,
  deleteKbCategory,
  listKbArticles,
  listKbCategories,
  updateKbArticle,
} from '../api/kb.api';
import { KbMarkdownView } from './KbMarkdownView';

export function KbAdminManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();

  const [categoryName, setCategoryName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [bodyMarkdown, setBodyMarkdown] = useState('');
  const [categoryId, setCategoryId] = useState('__none__');
  const [locale, setLocale] = useState<SupportedLocale>('vi');
  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [tagsInput, setTagsInput] = useState('');
  const [previewMode, setPreviewMode] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: KB_CATEGORIES_QUERY_KEY,
    queryFn: listKbCategories,
  });

  const articlesQuery = useQuery({
    queryKey: KB_ARTICLES_QUERY_KEY,
    queryFn: () => listKbArticles({ limit: 100 }),
  });

  const createCategoryMutation = useMutation({
    mutationFn: () => createKbCategory({ name: categoryName.trim() }),
    onSuccess: () => {
      setCategoryName('');
      void queryClient.invalidateQueries({ queryKey: KB_CATEGORIES_QUERY_KEY });
      pushToast({ tone: 'success', title: 'Category created' });
    },
    onError: (err) =>
      pushToast({
        tone: 'danger',
        title: 'Failed to create category',
        description: err instanceof ApiClientError ? err.message : undefined,
      }),
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: (id: string) => deleteKbCategory(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KB_CATEGORIES_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: KB_ARTICLES_QUERY_KEY });
      pushToast({ tone: 'success', title: 'Category deleted' });
    },
  });

  const saveArticleMutation = useMutation({
    mutationFn: () => {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const payload = {
        title: title.trim(),
        body_markdown: bodyMarkdown.trim(),
        category_id: categoryId === '__none__' ? null : categoryId,
        locale,
        status,
        tags,
      };
      return editingId ? updateKbArticle(editingId, payload) : createKbArticle(payload);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: KB_ARTICLES_QUERY_KEY });
      setEditingId(saved.id);
      pushToast({
        tone: 'success',
        title: editingId ? 'Article updated' : 'Article created',
      });
    },
    onError: (err) =>
      pushToast({
        tone: 'danger',
        title: 'Unable to save article',
        description: err instanceof ApiClientError ? err.message : undefined,
      }),
  });

  const deleteArticleMutation = useMutation({
    mutationFn: (id: string) => deleteKbArticle(id),
    onSuccess: (_, id) => {
      if (editingId === id) {
        resetEditor();
      }
      void queryClient.invalidateQueries({ queryKey: KB_ARTICLES_QUERY_KEY });
      pushToast({ tone: 'success', title: 'Article deleted' });
    },
  });

  const resetEditor = () => {
    setEditingId(null);
    setTitle('');
    setBodyMarkdown('');
    setCategoryId('__none__');
    setLocale('vi');
    setStatus('draft');
    setTagsInput('');
    setPreviewMode(false);
  };

  const loadArticle = (article: KbArticleDto) => {
    setEditingId(article.id);
    setTitle(article.title);
    setBodyMarkdown(article.body_markdown);
    setCategoryId(article.category_id ?? '__none__');
    setLocale(article.locale);
    setStatus(article.status);
    setTagsInput(article.tags.join(', '));
    setPreviewMode(false);
  };

  const categories = categoriesQuery.data ?? [];
  const articles = articlesQuery.data ?? [];

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-ink)]">Knowledge Base</h1>
          <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
            Author help articles, organize categories, and publish to the public Help Center.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/help"
            target="_blank"
            className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-accent)]"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Public Help Center
          </Link>
          <Can permission="settings:write">
            <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={resetEditor}>
              New Article
            </Button>
          </Can>
        </div>
      </div>

      {/* Categories strip */}
      <Can permission="settings:write">
        <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="New KB category name"
              value={categoryName}
              onChange={(e) => setCategoryName(e.target.value)}
              placeholder="New category (e.g., Billing & Invoices)"
              className="max-w-xs text-sm"
            />
            <Button
              size="sm"
              disabled={!categoryName.trim()}
              isLoading={createCategoryMutation.isPending}
              onClick={() => createCategoryMutation.mutate()}
            >
              Add Category
            </Button>
          </div>
          {categories.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {categories.map((cat) => (
                <span
                  key={cat.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1 text-xs"
                >
                  <span className="font-medium text-[var(--color-ink)]">{cat.name}</span>
                  <span className="font-mono text-[10px] text-[var(--color-ink-muted)]">
                    /{cat.slug}
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete ${cat.name}`}
                    onClick={() => deleteCategoryMutation.mutate(cat.id)}
                    className="text-[var(--color-ink-muted)] hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </Can>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Article list */}
        <div className="lg:col-span-5 space-y-2">
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">
            Articles ({articles.length})
          </h2>
          {articlesQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          ) : articles.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="h-6 w-6" />}
              title="No knowledge base articles yet"
              description="Create your first help article to enable self-service answers."
            />
          ) : (
            <div className="space-y-2">
              {articles.map((article) => (
                <div
                  key={article.id}
                  className={`rounded-[var(--radius-md)] border p-3 transition-colors ${
                    editingId === article.id
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)]/25'
                      : 'border-[var(--color-border)] bg-[var(--color-surface-elevated)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => loadArticle(article)}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <p className="text-sm font-medium text-[var(--color-ink)] truncate">
                        {article.title}
                      </p>
                      <p className="text-xs text-[var(--color-ink-muted)] truncate mt-0.5">
                        /help/{article.slug} · {article.view_count} views · 👍 {article.helpful_yes}
                      </p>
                    </button>
                    <Badge tone={article.status === 'published' ? 'success' : 'neutral'}>
                      {article.status}
                    </Badge>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1">
                      {article.category_name && <Badge tone="info">{article.category_name}</Badge>}
                      <Badge tone="neutral">{article.locale}</Badge>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Copy URL for ${article.title}`}
                        onClick={() => {
                          void navigator.clipboard?.writeText(article.public_url);
                          pushToast({ tone: 'success', title: 'Public URL copied' });
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      <Can permission="settings:write">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${article.title}`}
                          onClick={() => deleteArticleMutation.mutate(article.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-red-600" />
                        </Button>
                      </Can>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Editor / Preview */}
        <div className="lg:col-span-7 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              {editingId ? 'Edit Article' : 'Create Article'}
            </h2>
            <Button variant="secondary" size="sm" onClick={() => setPreviewMode((prev) => !prev)}>
              {previewMode ? 'Edit Markdown' : 'Preview'}
            </Button>
          </div>

          <Input
            label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., How to download your VAT invoice"
          />

          <div className="grid gap-3 sm:grid-cols-3">
            <Select
              ariaLabel="Article category"
              value={categoryId}
              onValueChange={setCategoryId}
              options={[
                { value: '__none__', label: 'Uncategorized' },
                ...categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <Select
              ariaLabel="Article locale"
              value={locale}
              onValueChange={(val) => setLocale(val as SupportedLocale)}
              options={[
                { value: 'vi', label: 'Vietnamese (vi)' },
                { value: 'en', label: 'English (en)' },
              ]}
            />
            <Select
              ariaLabel="Article status"
              value={status}
              onValueChange={(val) => setStatus(val as 'draft' | 'published')}
              options={[
                { value: 'draft', label: 'Draft' },
                { value: 'published', label: 'Published' },
              ]}
            />
          </div>

          <Input
            label="Tags (comma-separated)"
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            placeholder="billing, invoice, vat"
          />

          {previewMode ? (
            <div className="min-h-56 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
              {bodyMarkdown.trim() ? (
                <KbMarkdownView markdown={bodyMarkdown} />
              ) : (
                <p className="text-xs text-[var(--color-ink-muted)]">Nothing to preview yet.</p>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="kb-body-markdown"
                className="text-sm font-medium text-[var(--color-ink)]"
              >
                Markdown Content
              </label>
              <textarea
                id="kb-body-markdown"
                rows={10}
                value={bodyMarkdown}
                onChange={(e) => setBodyMarkdown(e.target.value)}
                placeholder="# Overview&#10;&#10;Write clear steps for customers..."
                className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-ink-muted)] focus:border-[var(--color-border-focus)] focus:outline-none"
              />
            </div>
          )}

          <Can permission="settings:write">
            <div className="flex justify-end gap-2">
              {editingId && (
                <Button variant="secondary" onClick={resetEditor}>
                  Cancel Edit
                </Button>
              )}
              <Button
                disabled={!title.trim() || !bodyMarkdown.trim()}
                isLoading={saveArticleMutation.isPending}
                onClick={() => saveArticleMutation.mutate()}
              >
                {editingId ? 'Save Changes' : 'Create Article'}
              </Button>
            </div>
          </Can>
        </div>
      </div>
    </div>
  );
}
