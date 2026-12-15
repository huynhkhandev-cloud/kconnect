import { buildDashboardCsp, buildDashboardSecurityHeaders } from './security-headers.util';

describe('S5.4 / T5.4.1 Dashboard security headers & nonce-based CSP', () => {
  it('builds strict nonce-based CSP allowing only configured API HTTPS/WSS origins and denying framing', () => {
    const csp = buildDashboardCsp('abc123nonce', 'https://api.kconnect.example.com');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'nonce-abc123nonce'");
    expect(csp).toContain(
      "connect-src 'self' https://api.kconnect.example.com wss://api.kconnect.example.com",
    );
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('unsafe-eval');
  });

  it('includes HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy, and Permissions-Policy', () => {
    const headers = buildDashboardSecurityHeaders('nonce-xyz', 'https://api.kconnect.example.com');
    expect(headers['Strict-Transport-Security']).toBe('max-age=31536000; includeSubDomains');
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['Permissions-Policy']).toBe('camera=(), microphone=(), geolocation=()');
  });
});
