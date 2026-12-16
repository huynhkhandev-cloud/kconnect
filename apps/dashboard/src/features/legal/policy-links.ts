export const policies = [
  { slug: 'terms', vi: 'Điều khoản dịch vụ', en: 'Terms of service' },
  { slug: 'privacy', vi: 'Quyền riêng tư', en: 'Privacy policy' },
  { slug: 'billing', vi: 'Thanh toán và hoàn tiền', en: 'Billing and refunds' },
] as const;

export type PolicySlug = (typeof policies)[number]['slug'];
