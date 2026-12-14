import type { ErrorCode } from '@kconnect/shared';
import { AppError } from '../../common/errors/app-error.util';

export const SCHEMA_TIMESTAMPS_OPTION = {
  createdAt: 'created_at',
  updatedAt: 'updated_at',
} as const;

export const SCHEMA_VERSION_KEY = 'version' as const;

export function notDeletedFilter(): { deleted_at: null } {
  return { deleted_at: null };
}

export function applySoftDeleteFilter<TFilter extends Record<string, unknown>>(
  filter: TFilter,
): TFilter & { deleted_at: null } {
  return {
    ...filter,
    deleted_at: null,
  };
}

/**
 * Resolves a conditional update with optimistic concurrency (`version`).
 * If matchedCount is 0, checks whether the document exists to distinguish 409 version_conflict vs 404.
 */
export async function assertOptimisticUpdate(options: {
  matchedCount: number;
  expectedVersion?: number;
  existsCheck: () => Promise<boolean>;
  notFoundCode?: ErrorCode;
  notFoundMessage?: string;
}): Promise<void> {
  if (options.matchedCount > 0) {
    return;
  }

  const exists = await options.existsCheck();
  if (exists && options.expectedVersion !== undefined) {
    throw new AppError(
      'version_conflict',
      'Resource was modified concurrently; refresh and retry with the latest version',
    );
  }

  throw new AppError(
    options.notFoundCode ?? 'not_found',
    options.notFoundMessage ?? 'Resource not found',
  );
}
