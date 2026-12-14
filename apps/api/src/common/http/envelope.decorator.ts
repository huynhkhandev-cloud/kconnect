import { SetMetadata } from '@nestjs/common';

export const SKIP_ENVELOPE_KEY = 'kconnect:skip_envelope';

export const SkipEnvelope = (): MethodDecorator & ClassDecorator =>
  SetMetadata(SKIP_ENVELOPE_KEY, true);

export const ENVELOPE_META_SYMBOL = Symbol('kconnect:envelope_meta');

export interface PaginatedResult<TItem, TMeta extends Record<string, unknown>> {
  [ENVELOPE_META_SYMBOL]: true;
  data: TItem[];
  meta: TMeta;
}

export function withPageMeta<TItem>(
  data: TItem[],
  meta: { page: number; limit: number; total: number },
): PaginatedResult<TItem, { page: number; limit: number; total: number }> {
  return {
    [ENVELOPE_META_SYMBOL]: true,
    data,
    meta,
  };
}

export function withCursorMeta<TItem>(
  data: TItem[],
  meta: { limit: number; next_cursor: string | null; has_more: boolean },
): PaginatedResult<TItem, { limit: number; next_cursor: string | null; has_more: boolean }> {
  return {
    [ENVELOPE_META_SYMBOL]: true,
    data,
    meta,
  };
}

export function isPaginatedResult(
  value: unknown,
): value is PaginatedResult<unknown, Record<string, unknown>> {
  return (
    typeof value === 'object' &&
    value !== null &&
    ENVELOPE_META_SYMBOL in value &&
    (value as Record<symbol, unknown>)[ENVELOPE_META_SYMBOL] === true
  );
}
