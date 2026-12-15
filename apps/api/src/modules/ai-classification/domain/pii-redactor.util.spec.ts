import { classifyByKeywords, redactPiiForLlm } from './pii-redactor.util';

describe('pii-redactor.util & keyword classifier benchmark (S4.1)', () => {
  const categories = [
    { id: '6571a1f2c3d4e5f607182901', name: 'Billing & Refunds', slug: 'billing' },
    { id: '6571a1f2c3d4e5f607182902', name: 'Technical Support', slug: 'technical' },
    { id: '6571a1f2c3d4e5f607182903', name: 'Shipping & Delivery', slug: 'shipping' },
    { id: '6571a1f2c3d4e5f607182904', name: 'Account & Security', slug: 'account' },
    { id: '6571a1f2c3d4e5f607182905', name: 'Sales & Pricing', slug: 'sales' },
  ];

  it('redacts emails, phone numbers, ID/card numbers, and URL query tokens before LLM calls', () => {
    const raw =
      'Hi, email me at alice.nguyen@example.com or call +84 901-234-567. Card 4111-1111-1111-4242, link https://shop.test/reset?token=secret123';
    const redacted = redactPiiForLlm(raw);

    expect(redacted).not.toContain('alice.nguyen@example.com');
    expect(redacted).not.toContain('901-234-567');
    expect(redacted).not.toContain('4242');
    expect(redacted).not.toContain('secret123');
    expect(redacted).toContain('[EMAIL]');
    expect(redacted).toContain('[NUMBER]');
    expect(redacted).toContain('[URL]');
  });

  it('achieves >= 90% category/language accuracy on a 10-ticket bilingual labelled benchmark set', () => {
    const benchmark = [
      {
        subject: 'Double charged on my invoice',
        message: 'Please issue a refund for my last payment.',
        expectedCat: 'Billing & Refunds',
        expectedLang: 'en',
        expectedPriority: 'high',
      },
      {
        subject: 'Yêu cầu hoàn tiền đơn hàng',
        message: 'Tôi bị trừ tiền 2 lần khi thanh toán hóa đơn.',
        expectedCat: 'Billing & Refunds',
        expectedLang: 'vi',
        expectedPriority: 'high',
      },
      {
        subject: 'App crash with error 500',
        message: 'Our dashboard is broken and API calls timeout.',
        expectedCat: 'Technical Support',
        expectedLang: 'en',
        expectedPriority: 'high',
      },
      {
        subject: 'Khẩn cấp sập hệ thống',
        message: 'Hệ thống bị lỗi không đăng nhập được ngay lúc này!',
        expectedCat: 'Technical Support',
        expectedLang: 'vi',
        expectedPriority: 'urgent',
      },
      {
        subject: 'Late delivery tracking',
        message: 'My parcel has not arrived and courier tracking stopped.',
        expectedCat: 'Shipping & Delivery',
        expectedLang: 'en',
        expectedPriority: 'normal',
      },
      {
        subject: 'Chưa nhận được hàng',
        message: 'Kiểm tra giúp mình mã vận đơn giao hàng bị chậm.',
        expectedCat: 'Shipping & Delivery',
        expectedLang: 'vi',
        expectedPriority: 'normal',
      },
      {
        subject: 'Account locked after 2FA',
        message: 'My account was suspended during verification.',
        expectedCat: 'Account & Security',
        expectedLang: 'en',
        expectedPriority: 'normal',
      },
      {
        subject: 'Xác minh tài khoản bị khóa',
        message: 'Nhờ hỗ trợ mở khóa bảo mật tài khoản của tôi.',
        expectedCat: 'Account & Security',
        expectedLang: 'vi',
        expectedPriority: 'normal',
      },
      {
        subject: 'Enterprise pricing quote',
        message: 'We want to upgrade our plan and request a demo.',
        expectedCat: 'Sales & Pricing',
        expectedLang: 'en',
        expectedPriority: 'normal',
      },
      {
        subject: 'Xin báo giá gói dịch vụ',
        message: 'Cảm ơn đội ngũ, mình muốn nâng cấp gói doanh nghiệp.',
        expectedCat: 'Sales & Pricing',
        expectedLang: 'vi',
        expectedPriority: 'normal',
      },
    ];

    let correctCategory = 0;
    let correctLanguage = 0;
    let correctPriority = 0;

    for (const [idx, sample] of benchmark.entries()) {
      const result = classifyByKeywords({
        ticketId: `t-${idx}`,
        subject: sample.subject,
        message: sample.message,
        categories,
      });
      if (result.suggestedCategoryName === sample.expectedCat) correctCategory += 1;
      if (result.language === sample.expectedLang) correctLanguage += 1;
      if (result.suggestedPriority === sample.expectedPriority) correctPriority += 1;
    }

    expect(correctCategory / benchmark.length).toBeGreaterThanOrEqual(0.9);
    expect(correctLanguage / benchmark.length).toBeGreaterThanOrEqual(0.9);
    expect(correctPriority / benchmark.length).toBeGreaterThanOrEqual(0.9);
  });
});
