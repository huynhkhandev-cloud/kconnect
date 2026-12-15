'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CATEGORY_MAX_DEPTH,
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_TYPES,
  type CustomFieldEntityType,
  type CustomFieldType,
} from '@kconnect/shared';
import { FolderTree, Plus, SlidersHorizontal, Tag as TagIcon, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  Input,
  Select,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { cn } from '@/lib/utils/cn.util';
import {
  createCategory,
  createCustomField,
  createTag,
  deleteCategory,
  deleteCustomField,
  deleteTag,
  listCategories,
  listCustomFields,
  listTags,
  listTeams,
} from '../api/settings.api';

type ClassificationTab = 'categories' | 'tags' | 'custom_fields';

export function ClassificationManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const canWriteSettings = useAuthStore((s) => s.permissions.includes('settings:write'));
  const [activeTab, setActiveTab] = useState<ClassificationTab>('categories');

  // Category form state
  const [catName, setCatName] = useState('');
  const [catParentId, setCatParentId] = useState('__root__');
  const [catTeamId, setCatTeamId] = useState('__none__');

  // Tag form state
  const [tagName, setTagName] = useState('');
  const [tagColor, setTagColor] = useState('#6366f1');

  // Custom field form state
  const [cfEntity, setCfEntity] = useState<CustomFieldEntityType>('ticket');
  const [cfKey, setCfKey] = useState('');
  const [cfLabel, setCfLabel] = useState('');
  const [cfType, setCfType] = useState<CustomFieldType>('text');
  const [cfOptions, setCfOptions] = useState('');
  const [cfRequired, setCfRequired] = useState(false);
  const [cfRequiredResolve, setCfRequiredResolve] = useState(false);

  const {
    data: categories = [],
    isLoading: catsLoading,
    error: catsError,
  } = useQuery({
    queryKey: ['settings-categories'],
    queryFn: () => listCategories(true),
    enabled: canWriteSettings,
  });

  const { data: teams = [] } = useQuery({
    queryKey: ['settings-teams'],
    queryFn: listTeams,
    enabled: canWriteSettings,
  });

  const {
    data: tags = [],
    isLoading: tagsLoading,
    error: tagsError,
  } = useQuery({
    queryKey: ['settings-tags'],
    queryFn: () => listTags(),
    enabled: canWriteSettings,
  });

  const {
    data: customFields = [],
    isLoading: cfLoading,
    error: cfError,
  } = useQuery({
    queryKey: ['settings-custom-fields'],
    queryFn: () => listCustomFields(),
    enabled: canWriteSettings,
  });

  const createCatMutation = useMutation({
    mutationFn: () =>
      createCategory({
        name: catName.trim(),
        parent_id: catParentId === '__root__' ? null : catParentId,
        default_team_id: catTeamId === '__none__' ? null : catTeamId,
      }),
    onSuccess: () => {
      setCatName('');
      setCatParentId('__root__');
      setCatTeamId('__none__');
      pushToast({ title: 'Category created', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-categories'] });
    },
    onError: (err) => {
      pushToast({
        title: 'Failed to create category',
        description: err instanceof ApiClientError ? err.message : 'Check inputs',
        tone: 'danger',
      });
    },
  });

  const deleteCatMutation = useMutation({
    mutationFn: deleteCategory,
    onSuccess: () => {
      pushToast({ title: 'Category removed', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-categories'] });
    },
    onError: (err) => {
      pushToast({
        title: 'Cannot delete category',
        description: err instanceof ApiClientError ? err.message : 'Remove children first',
        tone: 'danger',
      });
    },
  });

  const createTagMutation = useMutation({
    mutationFn: () => createTag({ name: tagName.trim(), color: tagColor }),
    onSuccess: () => {
      setTagName('');
      pushToast({ title: 'Tag created', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-tags'] });
    },
    onError: (err) => {
      pushToast({
        title: 'Failed to create tag',
        description: err instanceof ApiClientError ? err.message : 'Duplicate or invalid tag',
        tone: 'danger',
      });
    },
  });

  const deleteTagMutation = useMutation({
    mutationFn: deleteTag,
    onSuccess: () => {
      pushToast({ title: 'Tag deleted', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-tags'] });
    },
  });

  const createCfMutation = useMutation({
    mutationFn: () =>
      createCustomField({
        entity: cfEntity,
        key: cfKey.trim(),
        label: cfLabel.trim(),
        type: cfType,
        options:
          cfType === 'select' || cfType === 'multi_select'
            ? cfOptions
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
        is_required: cfRequired,
        is_required_on_resolve: cfEntity === 'ticket' ? cfRequiredResolve : false,
        position: customFields.length,
        is_active: true,
      }),
    onSuccess: () => {
      setCfKey('');
      setCfLabel('');
      setCfOptions('');
      setCfRequired(false);
      setCfRequiredResolve(false);
      pushToast({ title: 'Custom field created', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-custom-fields'] });
    },
    onError: (err) => {
      pushToast({
        title: 'Failed to create custom field',
        description: err instanceof ApiClientError ? err.message : 'Check key format and options',
        tone: 'danger',
      });
    },
  });

  const deleteCfMutation = useMutation({
    mutationFn: deleteCustomField,
    onSuccess: () => {
      pushToast({ title: 'Custom field deleted', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-custom-fields'] });
    },
  });

  const handleCatSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (catName.trim()) createCatMutation.mutate();
  };

  const handleTagSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (tagName.trim()) createTagMutation.mutate();
  };

  const handleCfSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (cfKey.trim() && cfLabel.trim()) createCfMutation.mutate();
  };

  const eligibleParents = categories.filter((c) => c.depth < CATEGORY_MAX_DEPTH);
  const teamNameById = new Map(teams.map((t) => [t.id, t.name]));

  if (!canWriteSettings) {
    return (
      <ErrorBanner message="Only administrators can manage categories, tags, and custom fields." />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-[var(--color-ink)]">Classification</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Manage hierarchical categories (max depth 3), colored tags, and ticket/contact custom
          fields.
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Classification sections"
        className="flex items-center gap-2 border-b border-[var(--color-border)] pb-2"
      >
        {(
          [
            { id: 'categories', label: 'Categories', icon: FolderTree },
            { id: 'tags', label: 'Tags', icon: TagIcon },
            { id: 'custom_fields', label: 'Custom Fields', icon: SlidersHorizontal },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-[var(--radius-md)] px-3 py-1.5 text-sm font-medium cursor-pointer transition-colors',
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

      {/* Categories Tab */}
      {activeTab === 'categories' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCatSubmit}
            className="grid gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4 sm:grid-cols-4 items-end"
          >
            <Input
              label="Category name"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="e.g. Billing / Refunds"
              required
            />
            <Select
              label="Parent category"
              value={catParentId}
              onValueChange={setCatParentId}
              options={[
                { value: '__root__', label: 'Top level (Depth 1)' },
                ...eligibleParents.map((c) => ({
                  value: c.id,
                  label: `${'— '.repeat(c.depth - 1)}${c.name}`,
                })),
              ]}
            />
            <Select
              label="Default team"
              value={catTeamId}
              onValueChange={setCatTeamId}
              options={[
                { value: '__none__', label: 'None' },
                ...teams.map((t) => ({ value: t.id, label: t.name })),
              ]}
            />
            <Button
              type="submit"
              isLoading={createCatMutation.isPending}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Add Category
            </Button>
          </form>

          {catsError ? (
            <ErrorBanner message="Failed to load categories" />
          ) : catsLoading ? (
            <Skeleton className="h-32" />
          ) : categories.length === 0 ? (
            <EmptyState
              icon={<FolderTree className="h-5 w-5" />}
              title="No categories yet"
              description="Create categories to organize tickets and power routing rules."
            />
          ) : (
            <div className="divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)]">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      style={{ paddingLeft: `${(cat.depth - 1) * 16}px` }}
                      className="font-medium text-[var(--color-ink)]"
                    >
                      {cat.name}
                    </span>
                    <span className="font-mono text-xs text-[var(--color-ink-muted)]">
                      {cat.slug}
                    </span>
                    <Badge tone="neutral">L{cat.depth}</Badge>
                    {cat.default_team_id && (
                      <Badge tone="info">
                        Team: {teamNameById.get(cat.default_team_id) ?? 'Assigned'}
                      </Badge>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete ${cat.name}`}
                    onClick={() => deleteCatMutation.mutate(cat.id)}
                  >
                    <Trash2 className="h-4 w-4 text-rose-500" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tags Tab */}
      {activeTab === 'tags' && (
        <div className="space-y-4">
          <form
            onSubmit={handleTagSubmit}
            className="flex flex-wrap items-end gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4"
          >
            <div className="flex-1 min-w-48">
              <Input
                label="Tag name"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                placeholder="e.g. VIP, Bug, Refund"
                required
              />
            </div>
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-ink)]">
              Color
              <input
                type="color"
                value={tagColor}
                onChange={(e) => setTagColor(e.target.value)}
                className="h-9 w-16 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-transparent p-1 cursor-pointer"
              />
            </label>
            <Button
              type="submit"
              isLoading={createTagMutation.isPending}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Add Tag
            </Button>
          </form>

          {tagsError ? (
            <ErrorBanner message="Failed to load tags" />
          ) : tagsLoading ? (
            <Skeleton className="h-28" />
          ) : tags.length === 0 ? (
            <EmptyState
              icon={<TagIcon className="h-5 w-5" />}
              title="No tags yet"
              description="Add tags to label tickets and contacts (up to 20 per ticket)."
            />
          ) : (
            <div className="flex flex-wrap gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4">
              {tags.map((tag) => (
                <div
                  key={tag.id}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1 text-xs font-medium"
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: tag.color }}
                    aria-hidden="true"
                  />
                  <span>{tag.name}</span>
                  <button
                    type="button"
                    aria-label={`Delete tag ${tag.name}`}
                    onClick={() => deleteTagMutation.mutate(tag.id)}
                    className="text-[var(--color-ink-muted)] hover:text-rose-500 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Custom Fields Tab */}
      {activeTab === 'custom_fields' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCfSubmit}
            className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4"
          >
            <div className="grid gap-3 sm:grid-cols-4">
              <Select
                label="Entity"
                value={cfEntity}
                onValueChange={(v) => setCfEntity(v as CustomFieldEntityType)}
                options={CUSTOM_FIELD_ENTITIES.map((ent) => ({ value: ent, label: ent }))}
              />
              <Input
                label="Field key (snake_case)"
                value={cfKey}
                onChange={(e) => setCfKey(e.target.value)}
                placeholder="order_number"
                required
              />
              <Input
                label="Display label"
                value={cfLabel}
                onChange={(e) => setCfLabel(e.target.value)}
                placeholder="Order Number"
                required
              />
              <Select
                label="Type"
                value={cfType}
                onValueChange={(v) => setCfType(v as CustomFieldType)}
                options={CUSTOM_FIELD_TYPES.map((t) => ({ value: t, label: t }))}
              />
            </div>

            {(cfType === 'select' || cfType === 'multi_select') && (
              <Input
                label="Options (comma-separated)"
                value={cfOptions}
                onChange={(e) => setCfOptions(e.target.value)}
                placeholder="free, pro, enterprise"
                required
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--color-ink)]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfRequired}
                    onChange={(e) => setCfRequired(e.target.checked)}
                  />
                  Required on write
                </label>
                {cfEntity === 'ticket' && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfRequiredResolve}
                      onChange={(e) => setCfRequiredResolve(e.target.checked)}
                    />
                    Required on resolve
                  </label>
                )}
              </div>
              <Button
                type="submit"
                isLoading={createCfMutation.isPending}
                leftIcon={<Plus className="h-4 w-4" />}
              >
                Add Custom Field
              </Button>
            </div>
          </form>

          {cfError ? (
            <ErrorBanner message="Failed to load custom fields" />
          ) : cfLoading ? (
            <Skeleton className="h-32" />
          ) : customFields.length === 0 ? (
            <EmptyState
              icon={<SlidersHorizontal className="h-5 w-5" />}
              title="No custom fields defined"
              description="Define structured fields for tickets and contacts."
            />
          ) : (
            <div className="divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)]">
              {customFields.map((field) => (
                <div
                  key={field.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="info">{field.entity}</Badge>
                    <span className="font-medium text-[var(--color-ink)]">{field.label}</span>
                    <span className="font-mono text-xs text-[var(--color-ink-muted)]">
                      {field.key}
                    </span>
                    <Badge tone="neutral">{field.type}</Badge>
                    {field.is_required && <Badge tone="warning">required</Badge>}
                    {field.is_required_on_resolve && (
                      <Badge tone="danger">required on resolve</Badge>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete field ${field.key}`}
                    onClick={() => deleteCfMutation.mutate(field.id)}
                  >
                    <Trash2 className="h-4 w-4 text-rose-500" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
