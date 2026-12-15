import { compileSafeRegex, isSafeRegexPattern, testSafeRegex } from './safe-regex.util';

describe('T2.2.2 ReDoS-safe regex utility', () => {
  it('accepts safe keyword and URL patterns and matches case-insensitively', () => {
    expect(isSafeRegexPattern('refund|chargeback|double charge')).toEqual({ safe: true });
    expect(isSafeRegexPattern('^/billing/[0-9]{1,8}$')).toEqual({ safe: true });

    expect(testSafeRegex('refund|chargeback', 'I need a REFUND please')).toBe(true);
    expect(testSafeRegex('^/billing/[0-9]+$', '/billing/12345')).toBe(true);
    expect(testSafeRegex('^/billing/[0-9]+$', '/support/12345')).toBe(false);

    // Compiled regex is cached
    const r1 = compileSafeRegex('refund|chargeback');
    const r2 = compileSafeRegex('refund|chargeback');
    expect(r1).toBe(r2);
  });

  it('rejects catastrophic ReDoS patterns (nested quantifiers, ambiguous alternations, >200 chars, backrefs)', () => {
    const evilPatterns = [
      '(a+)+$',
      '(a*)*',
      '([a-z]+)+',
      '(a+){2,}',
      '(a|aa)+',
      '(\\w|\\d)+',
      '(.*a){10}',
      '(a)\\1+',
      'a'.repeat(201),
    ];

    for (const evil of evilPatterns) {
      const result = isSafeRegexPattern(evil);
      expect(result.safe).toBe(false);
    }
  });
});
