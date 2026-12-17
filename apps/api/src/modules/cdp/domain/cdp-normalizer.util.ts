import type { CdpCellQuality, CdpFieldType, CdpNormalizer } from '@kconnect/shared';

export interface NormalizedCellResult {
  value: string | number | boolean | null;
  original: unknown;
  quality: CdpCellQuality;
  reason: string | null;
  confidence: number;
  fixer: 'none' | 'rule' | 'ai' | 'human';
}

// Vietnamese spelled-out digits & common OCR slips (docs/23 §5 stage 3)
const VN_DIGIT_WORDS: Array<[RegExp, string]> = [
  [/\bkh[oô]ng\b/gi, '0'],
  [/\bm[oộ]t\b/gi, '1'],
  [/\bhai\b/gi, '2'],
  [/\bba\b/gi, '3'],
  [/\bb[oố]n\b/gi, '4'],
  [/\bt[uư]\b/gi, '4'],
  [/\bn[aă]m\b/gi, '5'],
  [/\bl[aă]m\b/gi, '5'],
  [/\bs[aá]u\b/gi, '6'],
  [/\bb[aả]y\b/gi, '7'],
  [/\bt[aá]m\b/gi, '8'],
  [/\bch[ií]n\b/gi, '9'],
];

const INVISIBLE_CHARS_REGEX = /[\u200B-\u200D\uFEFF\u00AD]/g;

function unknownToText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return JSON.stringify(raw);
}

/**
 * Stage 1 structural cleaning: Unicode NFC, strip invisible characters, collapse whitespace, trim.
 */
export function cleanStructuralText(raw: unknown): string {
  return unknownToText(raw)
    .normalize('NFC')
    .replace(INVISIBLE_CHARS_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Prevents CSV / Excel formula injection on export (docs/23 §3).
 */
export function sanitizeCsvExportCell(value: unknown): string {
  const text = unknownToText(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

/**
 * Stage 2 & 3 Vietnamese phone normaliser -> E.164 (`+84...`).
 * Handles `+84`, `84`, `0`, dots/spaces/dashes, OCR `O`->`0` / `l`/`I`->`1`,
 * and Vietnamese spelled digits (`không`, `chín`, `bốn`, `tư`...).
 * Rejects short/ambiguous strings (e.g. `0chin,.214bốn`) rather than guessing!
 */
export function normalizeVietnamPhone(raw: unknown): NormalizedCellResult {
  const text = cleanStructuralText(raw);
  if (!text) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'empty_phone',
      confidence: 0,
      fixer: 'none',
    };
  }

  let candidate = text;
  let usedRuleFix = false;

  // Replace Vietnamese spelled digits (including glued words like `0chin` or `214bốn`)
  const gluedWords: Array<[RegExp, string]> = [
    [/kh[oô]ng/gi, '0'],
    [/m[oộ]t/gi, '1'],
    [/hai/gi, '2'],
    [/b[oố]n/gi, '4'],
    [/n[aă]m/gi, '5'],
    [/s[aá]u/gi, '6'],
    [/b[aả]y/gi, '7'],
    [/t[aá]m/gi, '8'],
    [/ch[ií]n/gi, '9'],
  ];
  for (const [re, digit] of VN_DIGIT_WORDS) {
    if (re.test(candidate)) {
      candidate = candidate.replace(re, digit);
      usedRuleFix = true;
    }
  }
  for (const [re, digit] of gluedWords) {
    if (re.test(candidate)) {
      candidate = candidate.replace(re, digit);
      usedRuleFix = true;
    }
  }

  // OCR letter slips when surrounded by digits or phone-like chars (e.g. `O9O1 234 567`)
  if (/^[0-9oOlI+\s.,\-()]+$/.test(candidate) && /[oOlI]/.test(candidate)) {
    candidate = candidate.replace(/[oO]/g, '0').replace(/[lI]/g, '1');
    usedRuleFix = true;
  }

  // Strip separators
  const stripped = candidate.replace(/[\s.,\-()]/g, '');
  if (!/^\+?[0-9]+$/.test(stripped)) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'non_numeric_phone_characters',
      confidence: 0,
      fixer: 'none',
    };
  }

  let e164: string | null = null;
  if (/^\+84[1-9][0-9]{8,9}$/.test(stripped)) {
    e164 = stripped;
  } else if (/^84[1-9][0-9]{8,9}$/.test(stripped)) {
    e164 = `+${stripped}`;
    usedRuleFix = true;
  } else if (/^0[1-9][0-9]{8,9}$/.test(stripped)) {
    e164 = `+84${stripped.slice(1)}`;
    if (stripped !== text) usedRuleFix = true;
  }

  if (!e164) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'invalid_vn_phone_length',
      confidence: 0,
      fixer: 'none',
    };
  }

  const unchanged = e164 === text;
  return {
    value: e164,
    original: raw,
    quality: unchanged && !usedRuleFix ? 'valid' : 'fixed_rule',
    reason: unchanged && !usedRuleFix ? null : 'normalized_phone_vn_e164',
    confidence: 0.98,
    fixer: unchanged && !usedRuleFix ? 'none' : 'rule',
  };
}

export function normalizeEmail(raw: unknown): NormalizedCellResult {
  const text = cleanStructuralText(raw);
  if (!text) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'empty_email',
      confidence: 0,
      fixer: 'none',
    };
  }
  const lower = text.toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(lower)) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'invalid_email_syntax',
      confidence: 0,
      fixer: 'none',
    };
  }
  const changed = lower !== text || text !== String(raw);
  return {
    value: lower,
    original: raw,
    quality: changed ? 'fixed_rule' : 'valid',
    reason: changed ? 'normalized_email_lower' : null,
    confidence: 1,
    fixer: changed ? 'rule' : 'none',
  };
}

export function normalizeDate(raw: unknown, format: 'dmy' | 'iso' = 'dmy'): NormalizedCellResult {
  const text = cleanStructuralText(raw);
  if (!text) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'empty_date',
      confidence: 0,
      fixer: 'none',
    };
  }

  // ISO YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const mm = m!.padStart(2, '0');
    const dd = d!.padStart(2, '0');
    const dt = new Date(`${y}-${mm}-${dd}T00:00:00.000Z`);
    if (!Number.isNaN(dt.getTime()) && dt.getUTCMonth() + 1 === Number(m)) {
      const normalized = `${y}-${mm}-${dd}`;
      return {
        value: normalized,
        original: raw,
        quality: normalized === text ? 'valid' : 'fixed_rule',
        reason: normalized === text ? null : 'normalized_date_iso',
        confidence: 0.99,
        fixer: normalized === text ? 'none' : 'rule',
      };
    }
  }

  // DMY dd/mm/yyyy or dd-mm-yyyy
  if (format === 'dmy') {
    const dmyMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    if (dmyMatch) {
      const [, d, m, y] = dmyMatch;
      const mm = m!.padStart(2, '0');
      const dd = d!.padStart(2, '0');
      const dt = new Date(`${y}-${mm}-${dd}T00:00:00.000Z`);
      if (
        !Number.isNaN(dt.getTime()) &&
        dt.getUTCMonth() + 1 === Number(m) &&
        dt.getUTCDate() === Number(d)
      ) {
        return {
          value: `${y}-${mm}-${dd}`,
          original: raw,
          quality: 'fixed_rule',
          reason: 'normalized_date_dmy',
          confidence: 0.97,
          fixer: 'rule',
        };
      }
    }
  }

  return {
    value: null,
    original: raw,
    quality: 'invalid',
    reason: 'unparseable_date',
    confidence: 0,
    fixer: 'none',
  };
}

export function normalizeNumber(raw: unknown): NormalizedCellResult {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return {
      value: raw,
      original: raw,
      quality: 'valid',
      reason: null,
      confidence: 1,
      fixer: 'none',
    };
  }
  const text = cleanStructuralText(raw);
  if (!text) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'empty_number',
      confidence: 0,
      fixer: 'none',
    };
  }
  // Strip currency markers (VND, đ, ₫, $) and thousand separators
  let cleaned = text.replace(/(?:vnd|vnđ|đ|₫|\$)/gi, '').trim();
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'invalid_number',
      confidence: 0,
      fixer: 'none',
    };
  }
  return {
    value: num,
    original: raw,
    quality: String(num) === text ? 'valid' : 'fixed_rule',
    reason: String(num) === text ? null : 'normalized_number',
    confidence: 0.98,
    fixer: String(num) === text ? 'none' : 'rule',
  };
}

export function normalizeVietnameseName(raw: unknown): NormalizedCellResult {
  const text = cleanStructuralText(raw);
  if (!text) {
    return {
      value: null,
      original: raw,
      quality: 'invalid',
      reason: 'empty_name',
      confidence: 0,
      fixer: 'none',
    };
  }
  const titled = text
    .split(' ')
    .filter(Boolean)
    .map(
      (word) =>
        word.charAt(0).toLocaleUpperCase('vi-VN') + word.slice(1).toLocaleLowerCase('vi-VN'),
    )
    .join(' ');
  const changed = titled !== text || text !== String(raw);
  return {
    value: titled,
    original: raw,
    quality: changed ? 'fixed_rule' : 'valid',
    reason: changed ? 'normalized_name_vn' : null,
    confidence: 0.99,
    fixer: changed ? 'rule' : 'none',
  };
}

export function normalizeCellByField(params: {
  raw: unknown;
  type: CdpFieldType;
  normalizer?: CdpNormalizer;
  options?: string[];
  required?: boolean;
}): NormalizedCellResult {
  const text = cleanStructuralText(params.raw);
  if (!text) {
    if (params.required) {
      return {
        value: null,
        original: params.raw,
        quality: 'invalid',
        reason: 'required_field_empty',
        confidence: 0,
        fixer: 'none',
      };
    }
    return {
      value: null,
      original: params.raw,
      quality: 'valid',
      reason: null,
      confidence: 1,
      fixer: 'none',
    };
  }

  if (params.type === 'phone' || params.normalizer === 'phone_vn') {
    return normalizeVietnamPhone(params.raw);
  }
  if (params.type === 'email' || params.normalizer === 'email_lower') {
    return normalizeEmail(params.raw);
  }
  if (
    params.type === 'date' ||
    params.type === 'datetime' ||
    params.normalizer === 'date_dmy' ||
    params.normalizer === 'date_iso'
  ) {
    return normalizeDate(params.raw, params.normalizer === 'date_iso' ? 'iso' : 'dmy');
  }
  if (params.type === 'number' || params.normalizer === 'number_vnd') {
    return normalizeNumber(params.raw);
  }
  if (params.type === 'boolean') {
    const lower = text.toLowerCase();
    if (['true', '1', 'yes', 'có', 'y'].includes(lower)) {
      return {
        value: true,
        original: params.raw,
        quality: lower === 'true' ? 'valid' : 'fixed_rule',
        reason: null,
        confidence: 1,
        fixer: lower === 'true' ? 'none' : 'rule',
      };
    }
    if (['false', '0', 'no', 'không', 'n'].includes(lower)) {
      return {
        value: false,
        original: params.raw,
        quality: lower === 'false' ? 'valid' : 'fixed_rule',
        reason: null,
        confidence: 1,
        fixer: lower === 'false' ? 'none' : 'rule',
      };
    }
    return {
      value: null,
      original: params.raw,
      quality: 'invalid',
      reason: 'invalid_boolean',
      confidence: 0,
      fixer: 'none',
    };
  }
  if (params.type === 'url') {
    try {
      const parsed = new URL(text);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return {
          value: parsed.toString(),
          original: params.raw,
          quality: 'valid',
          reason: null,
          confidence: 1,
          fixer: 'none',
        };
      }
    } catch {
      // fall through
    }
    return {
      value: null,
      original: params.raw,
      quality: 'invalid',
      reason: 'invalid_url',
      confidence: 0,
      fixer: 'none',
    };
  }
  if (params.type === 'select' && params.options && params.options.length > 0) {
    const matched = params.options.find((opt) => opt.toLowerCase() === text.toLowerCase());
    if (!matched) {
      return {
        value: null,
        original: params.raw,
        quality: 'invalid',
        reason: 'invalid_select_option',
        confidence: 0,
        fixer: 'none',
      };
    }
    return {
      value: matched,
      original: params.raw,
      quality: matched === text ? 'valid' : 'fixed_rule',
      reason: matched === text ? null : 'normalized_select_case',
      confidence: 1,
      fixer: matched === text ? 'none' : 'rule',
    };
  }
  if (params.normalizer === 'name_vn') {
    return normalizeVietnameseName(params.raw);
  }

  return {
    value: text,
    original: params.raw,
    quality: text === String(params.raw) ? 'valid' : 'fixed_rule',
    reason: text === String(params.raw) ? null : 'structural_clean',
    confidence: 1,
    fixer: text === String(params.raw) ? 'none' : 'rule',
  };
}

/**
 * Simple RFC-4180-compatible CSV parser supporting quoted fields and `,` / `;` / `\t` delimiters.
 */
export function parseCsvText(
  csvText: string,
  delimiter?: ',' | ';' | '\t',
): { headers: string[]; rows: Array<Record<string, string>>; detectedDelimiter: ',' | ';' | '\t' } {
  const clean = csvText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const firstLine = clean.split('\n')[0] ?? '';
  const detectedDelimiter: ',' | ';' | '\t' =
    delimiter ??
    (firstLine.includes('\t')
      ? '\t'
      : firstLine.split(';').length > firstLine.split(',').length
        ? ';'
        : ',');

  const lines: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === detectedDelimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) {
        lines.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim().length > 0)) {
      lines.push(row);
    }
  }

  if (lines.length === 0) {
    return { headers: [], rows: [], detectedDelimiter };
  }

  const headers = lines[0]!.map((h, idx) => cleanStructuralText(h) || `col_${idx + 1}`);
  const rows = lines.slice(1).map((cols) => {
    const record: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      record[headers[i]!] = cols[i] ?? '';
    }
    return record;
  });

  return { headers, rows, detectedDelimiter };
}
