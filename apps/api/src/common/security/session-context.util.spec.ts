import {
  buildSessionContext,
  detectDeviceType,
  hashClientIp,
  lookupCountryFromIp,
} from './session-context.util';

describe('FR-CON-006 & T1.2.3 Session context capture (privacy-safe IP hashing)', () => {
  const key = 'unit-test-encryption-key-material';

  it('hashes IP addresses deterministically and never returns raw IP text', () => {
    const rawIp = '113.161.42.99';
    const ctx = buildSessionContext({
      pageUrl: 'https://shop.example.com/products/1',
      referrer: 'https://google.com/search?q=kconnect',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
      rawIp,
      keyMaterial: key,
    });

    expect(ctx.ipHash).toMatch(/^[a-f0-9]{32}$/);
    expect(ctx.ipHash).toBe(hashClientIp(`::ffff:${rawIp}`, key));
    expect(JSON.stringify(ctx)).not.toContain(rawIp);
    expect(ctx.country).toBe('VN');
    expect(ctx.deviceType).toBe('mobile');
    expect(ctx.pageUrl).toBe('https://shop.example.com/products/1');
  });

  it('detects desktop, tablet, mobile, bot, and unknown device types', () => {
    expect(detectDeviceType('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('desktop');
    expect(detectDeviceType('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('tablet');
    expect(detectDeviceType('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile')).toBe('mobile');
    expect(detectDeviceType('Googlebot/2.1 (+http://www.google.com/bot.html)')).toBe('bot');
    expect(detectDeviceType('')).toBe('unknown');
  });

  it('resolves country from proxy header or local GeoIP ranges and ignores private IPs', () => {
    expect(lookupCountryFromIp('192.168.1.5', 'SG')).toBe('SG');
    expect(lookupCountryFromIp('192.168.1.5', 'XX')).toBeNull();
    expect(lookupCountryFromIp('127.0.0.1')).toBeNull();
    expect(lookupCountryFromIp('8.8.8.8')).toBe('US');
    expect(lookupCountryFromIp('171.240.10.2')).toBe('VN');
  });

  it('drops non-http(s) URLs in page_url and referrer', () => {
    const ctx = buildSessionContext({
      pageUrl: 'javascript:alert(1)',
      referrer: 'data:text/html,evil',
      userAgent: 'Mozilla/5.0 Chrome/130.0',
      rawIp: null,
      keyMaterial: key,
    });
    expect(ctx.pageUrl).toBeNull();
    expect(ctx.referrer).toBeNull();
    expect(ctx.ipHash).toBeNull();
    expect(ctx.deviceType).toBe('desktop');
  });
});
