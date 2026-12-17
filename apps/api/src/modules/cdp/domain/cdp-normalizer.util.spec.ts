import {
  normalizeCellByField,
  normalizeDate,
  normalizeEmail,
  normalizeNumber,
  normalizeVietnamPhone,
  normalizeVietnameseName,
  parseCsvText,
  sanitizeCsvExportCell,
} from './cdp-normalizer.util';

describe('S9.4 CDP Deterministic Normalisers, Vietnamese Spelled Digits & CSV Parser', () => {
  it('normalises Vietnamese phone variants to E.164, fixes OCR & spelled digits, and rejects ambiguous short numbers', () => {
    expect(normalizeVietnamPhone('+84901234567')).toMatchObject({
      value: '+84901234567',
      quality: 'valid',
    });
    expect(normalizeVietnamPhone('0901.234.567')).toMatchObject({
      value: '+84901234567',
      quality: 'fixed_rule',
    });
    expect(normalizeVietnamPhone('84 912-345-678')).toMatchObject({
      value: '+84912345678',
      quality: 'fixed_rule',
    });
    // OCR letter O -> 0
    expect(normalizeVietnamPhone('O9O1 234 567')).toMatchObject({
      value: '+84901234567',
      quality: 'fixed_rule',
    });
    // Vietnamese spelled digits
    expect(normalizeVietnamPhone('không chín 01 234 năm sáu bảy')).toMatchObject({
      value: '+84901234567',
      quality: 'fixed_rule',
    });
    // Docs/23 §5 example: `0chin,.214bốn` has too few digits -> MUST be invalid (never invent digits!)
    expect(normalizeVietnamPhone('0chin,.214bốn')).toMatchObject({
      value: null,
      quality: 'invalid',
    });

    // Idempotency property check
    const once = normalizeVietnamPhone('0909 111 222');
    const twice = normalizeVietnamPhone(once.value);
    expect(twice.value).toBe(once.value);
    expect(twice.quality).toBe('valid');
  });

  it('normalises emails, DMY/ISO dates, VND numbers, Vietnamese names & prevents CSV formula injection', () => {
    expect(normalizeEmail('  KHAN@Acme.VN ')).toMatchObject({
      value: 'khan@acme.vn',
      quality: 'fixed_rule',
    });
    expect(normalizeEmail('not-an-email').quality).toBe('invalid');

    expect(normalizeDate('25/12/2026', 'dmy')).toMatchObject({
      value: '2026-12-25',
      quality: 'fixed_rule',
    });
    expect(normalizeDate('2026-12-25', 'iso')).toMatchObject({
      value: '2026-12-25',
      quality: 'valid',
    });
    expect(normalizeDate('31/02/2026', 'dmy').quality).toBe('invalid');

    expect(normalizeNumber('1.500.000 VNĐ')).toMatchObject({
      value: 1_500_000,
      quality: 'fixed_rule',
    });

    expect(normalizeVietnameseName('  nguyễn   văn  an  ')).toMatchObject({
      value: 'Nguyễn Văn An',
      quality: 'fixed_rule',
    });

    expect(sanitizeCsvExportCell('=CMD("calc")')).toBe('\'=CMD("calc")');
    expect(sanitizeCsvExportCell('Normal Name')).toBe('Normal Name');
  });

  it('parses CSV with quoted values & auto-detected delimiter and validates select fields', () => {
    const parsed = parseCsvText('Họ tên;SĐT;Hạng\n"Nguyễn, An";0901234567;vip\n');
    expect(parsed.detectedDelimiter).toBe(';');
    expect(parsed.headers).toEqual(['Họ tên', 'SĐT', 'Hạng']);
    expect(parsed.rows[0]).toEqual({ 'Họ tên': 'Nguyễn, An', SĐT: '0901234567', Hạng: 'vip' });

    expect(
      normalizeCellByField({ raw: 'VIP', type: 'select', options: ['standard', 'vip'] }),
    ).toMatchObject({ value: 'vip', quality: 'fixed_rule' });
    expect(
      normalizeCellByField({ raw: 'unknown', type: 'select', options: ['standard', 'vip'] })
        .quality,
    ).toBe('invalid');
  });
});
