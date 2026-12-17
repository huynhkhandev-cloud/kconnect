import {
  compileEmailBlocks,
  extractTemplateVariables,
  renderCampaignContent,
  sanitizeCampaignHtml,
} from './campaign-template.util';
import { signUnsubscribeToken, verifyUnsubscribeToken } from './unsubscribe-token.util';

describe('S10.1 & S10.7 Campaign Email Compiler, Variable Renderer, Sanitizer & Unsubscribe Token', () => {
  it('compiles blocks to client-safe table HTML with mandatory unsubscribe link and quality warnings', () => {
    const compiled = compileEmailBlocks({
      subject: 'Welcome {{customer.full_name|Friend}}',
      preheader: 'Special offer inside',
      blocks: [
        { type: 'text', content: 'Hello {{customer.full_name|Friend}}!', align: 'left' },
        { type: 'image', src: 'https://cdn.example.com/banner.png', alt: '' },
        {
          type: 'button',
          label: 'Shop Now',
          url: 'https://shop.example.com',
          background_color: '#2563eb',
        },
        { type: 'divider' },
        { type: 'footer', company_name: 'Acme VN', address: 'District 1, HCMC' },
      ],
    });

    expect(compiled.html).toContain('<table role="presentation"');
    expect(compiled.html).toContain('Unsubscribe');
    expect(compiled.text).toContain('Shop Now: https://shop.example.com');
    expect(compiled.warnings.some((w) => w.includes('missing alt text'))).toBe(true);

    expect(extractTemplateVariables(compiled.html)).toEqual(['customer.full_name']);
    const rendered = renderCampaignContent(
      compiled.text,
      { full_name: 'An' },
      'https://app.kconnect.test/u/tok123',
    );
    expect(rendered).toContain('Hello An!');
    expect(rendered).toContain('https://app.kconnect.test/u/tok123');
  });

  it('sanitizes script, iframe, form & inline event handlers from custom HTML', () => {
    const dirty =
      '<p onclick="alert(1)">Hi</p><script>evil()</script><iframe src="https://x"></iframe><a href="javascript:void(0)">x</a>';
    const clean = sanitizeCampaignHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick=');
    expect(clean).not.toContain('javascript:');
  });

  it('signs and verifies HMAC-SHA256 unsubscribe tokens and rejects tampered tokens', () => {
    const secret = 'test-unsub-secret-key-123456';
    const tok = signUnsubscribeToken(
      {
        workspaceId: 'ws-1',
        customerId: 'cust-1',
        channel: 'email',
        address: 'an@acme.vn',
        campaignId: 'cmp-1',
      },
      secret,
    );
    expect(verifyUnsubscribeToken(tok, secret)).toMatchObject({
      workspaceId: 'ws-1',
      customerId: 'cust-1',
      address: 'an@acme.vn',
    });
    expect(verifyUnsubscribeToken(`${tok}tamper`, secret)).toBeNull();
    expect(verifyUnsubscribeToken(tok, 'wrong-secret')).toBeNull();
  });
});
