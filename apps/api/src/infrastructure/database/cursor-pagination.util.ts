import { trusted } from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../common/errors/app-error.util';
import { toObjectId } from './object-id.util';

const cursorPayloadSchema = z
  .object({
    v: z.union([z.string(), z.number()]),
    id: z.string().min(1),
  })
  .strict();

export interface CursorPayload {
  v: string | number;
  id: string;
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): CursorPayload {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = cursorPayloadSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new Error('schema mismatch');
    }
    toObjectId(parsed.data.id, 'cursor');
    return parsed.data;
  } catch {
    throw new AppError('validation_failed', 'Invalid pagination cursor', [
      { field: 'cursor', issue: 'malformed cursor token' },
    ]);
  }
}

export interface BuildCursorFilterOptions {
  cursor?: string;
  sortField: string;
  sortDirection: 1 | -1;
  isDateField?: boolean;
}

/**
 * Builds a deterministic tie-broken MongoDB cursor filter `(sortField, _id)`.
 */
export function buildCursorFilter(options: BuildCursorFilterOptions): Record<string, unknown> {
  if (!options.cursor) {
    return {};
  }

  const decoded = decodeCursor(options.cursor);
  const idObj = toObjectId(decoded.id, 'cursor');
  const sortValue =
    options.isDateField && typeof decoded.v === 'string' ? new Date(decoded.v) : decoded.v;
  const op = options.sortDirection === -1 ? '$lt' : '$gt';

  if (options.sortField === '_id') {
    return { _id: trusted({ [op]: idObj }) };
  }

  return {
    $or: [
      { [options.sortField]: trusted({ [op]: sortValue }) },
      { [options.sortField]: sortValue, _id: trusted({ [op]: idObj }) },
    ],
  };
}

export function sliceCursorPage<TItem>(
  fetchedItems: TItem[],
  limit: number,
  extractCursor: (item: TItem) => CursorPayload,
): { items: TItem[]; next_cursor: string | null; has_more: boolean } {
  const hasMore = fetchedItems.length > limit;
  const items = hasMore ? fetchedItems.slice(0, limit) : fetchedItems;
  const lastItem = items.at(-1);
  const nextCursor = hasMore && lastItem ? encodeCursor(extractCursor(lastItem)) : null;

  return {
    items,
    next_cursor: nextCursor,
    has_more: hasMore,
  };
}
