import { Readable } from 'node:stream';

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

export function computePercentile(values: readonly number[], percentile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return Math.round(sorted[0]!);

  const clampedP = Math.min(100, Math.max(0, percentile));
  const rank = (clampedP / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const weight = rank - lower;
  const interpolated = sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
  return Math.round(interpolated);
}

export function computeAverage(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((acc, item) => acc + item, 0);
  return Math.round(total / values.length);
}

export function computeAttainmentPct(tracked: number, breached: number): number | null {
  if (tracked <= 0) return null;
  const attained = Math.max(0, tracked - breached);
  return Math.round((attained / tracked) * 1000) / 10;
}

export function roundDecimal(value: number, places = 2): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value);

  if (FORMULA_PREFIX_REGEX.test(text) || FORMULA_PREFIX_REGEX.test(text.trimStart())) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function createCsvStream(
  headers: readonly string[],
  rows: readonly (readonly unknown[])[],
): Readable {
  function* generateLines(): Generator<string> {
    yield `${headers.map((header) => sanitizeCsvCell(header)).join(',')}\r\n`;
    for (const row of rows) {
      yield `${row.map((cell) => sanitizeCsvCell(cell)).join(',')}\r\n`;
    }
  }

  return Readable.from(generateLines(), { encoding: 'utf8' });
}

export function resolveReportDateRange(
  fromParam?: string,
  toParam?: string,
): {
  from: Date;
  to: Date;
} {
  const now = new Date();
  const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;

  const to = toParam
    ? new Date(dateOnlyPattern.test(toParam) ? `${toParam}T23:59:59.999Z` : toParam)
    : now;

  const defaultFrom = new Date(to.getTime() - 29 * 24 * 60 * 60 * 1000);
  defaultFrom.setUTCHours(0, 0, 0, 0);

  const from = fromParam
    ? new Date(dateOnlyPattern.test(fromParam) ? `${fromParam}T00:00:00.000Z` : fromParam)
    : defaultFrom;

  return { from, to };
}
