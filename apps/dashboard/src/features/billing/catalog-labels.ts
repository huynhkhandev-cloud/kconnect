import { useLocale } from 'next-intl';

const features: Record<string, [string, string]> = {
  seats: ['Thành viên', 'Team members'],
  teams: ['Nhóm hỗ trợ', 'Support teams'],
  web_chat_channels: ['Kênh trò chuyện trên web', 'Web chat channels'],
  allowed_origins_per_channel: ['Tên miền được phép trên mỗi kênh', 'Allowed origins per channel'],
  email_channel: ['Kênh email', 'Email channel'],
  social_channels: ['Kênh mạng xã hội', 'Social channels'],
  routing_rules: ['Quy tắc phân luồng', 'Routing rules'],
  assignment_strategies: ['Cách phân công', 'Assignment strategies'],
  sla_policies: ['Chính sách SLA', 'SLA policies'],
  automation_rules: ['Quy tắc tự động hóa', 'Automation rules'],
  custom_fields: ['Trường tùy chỉnh', 'Custom fields'],
  canned_responses: ['Mẫu trả lời', 'Saved replies'],
  knowledge_base: ['Kho kiến thức', 'Knowledge base'],
  reports_level: ['Báo cáo', 'Reporting'],
  csat: ['Khảo sát hài lòng', 'Satisfaction surveys'],
  api_access: ['Quyền truy cập API', 'API access'],
  audit_log_retention_days: ['Thời gian lưu nhật ký (ngày)', 'Audit log retention (days)'],
  ticket_retention_days: ['Thời gian lưu phiếu (ngày)', 'Ticket history (days)'],
  storage_mb: ['Dung lượng lưu trữ (MB)', 'Storage (MB)'],
  max_upload_mb: ['Dung lượng tối đa mỗi tệp (MB)', 'Upload limit per file (MB)'],
  tickets_per_month: ['Phiếu hỗ trợ', 'Tickets'],
  email_sends_per_month: ['Email gửi đi', 'Outbound emails'],
  ai_credits_per_month: ['Tín dụng AI', 'AI credits'],
  ai_knowledge: ['Tìm kiếm bằng AI', 'AI knowledge search'],
  ai_suggest_replies: ['AI gợi ý trả lời', 'AI reply suggestions'],
  ai_auto_reply: ['AI tự động trả lời', 'AI auto-replies'],
  ai_knowledge_docs: ['Tài liệu cho AI', 'AI knowledge documents'],
  channel_facebook_page: ['Trang Facebook', 'Facebook Page'],
  channel_zalo_oa: ['Zalo OA', 'Zalo OA'],
  social_channel_accounts: ['Tài khoản mạng xã hội', 'Social accounts'],
  channel_zalo_personal: ['Zalo cá nhân', 'Personal Zalo'],
  channel_facebook_personal: ['Facebook cá nhân', 'Personal Facebook'],
  personal_channel_accounts: ['Tài khoản cá nhân', 'Personal accounts'],
  cdp: ['Nền tảng dữ liệu khách hàng', 'Customer data platform'],
  cdp_records: ['Hồ sơ khách hàng', 'Customer profiles'],
  cdp_custom_fields: ['Trường tùy chỉnh CDP', 'Custom CDP fields'],
  cdp_filterable_fields: ['Trường lọc CDP', 'Filterable CDP fields'],
  import_rows_per_month: ['Dòng dữ liệu nhập', 'Imported rows'],
  cdp_ai_cleaning: ['Làm sạch dữ liệu bằng AI', 'AI data cleaning'],
  campaigns: ['Chiến dịch', 'Campaigns'],
  campaign_emails_per_month: ['Email chiến dịch', 'Campaign emails'],
  campaign_zalo_per_month: ['Tin nhắn chiến dịch Zalo', 'Zalo campaign messages'],
  campaign_facebook_per_month: ['Tin nhắn chiến dịch Facebook', 'Facebook campaign messages'],
  sending_domains: ['Tên miền gửi email', 'Sending domains'],
  remove_branding: ['Ẩn thương hiệu KConnect', 'Remove KConnect branding'],
  two_factor_enforcement: ['Bắt buộc xác thực hai bước', 'Enforce two-factor authentication'],
  priority_support: ['Hỗ trợ ưu tiên', 'Priority support'],
};

const options: Record<string, [string, string]> = {
  manual: ['Thủ công', 'Manual'],
  round_robin: ['Luân phiên', 'Round robin'],
  least_loaded: ['Ít việc nhất', 'Least loaded'],
  skill_based: ['Theo kỹ năng', 'Skill based'],
  none: ['Không có', 'None'],
  basic: ['Cơ bản', 'Basic'],
  advanced: ['Nâng cao', 'Advanced'],
};

// Only translate seeded copy. Admin edits and new catalog entries are displayed verbatim.
const translations = new Map([
  [
    'Permanent free workspace to start live chat support immediately.',
    'Bắt đầu hỗ trợ khách hàng qua trò chuyện trực tuyến, miễn phí lâu dài.',
  ],
  [
    'For growing support teams with routing, SLA basics and reporting.',
    'Phân luồng phiếu, quản lý SLA cơ bản và xem báo cáo cho nhóm đang phát triển.',
  ],
  [
    'Full omnichannel support with automation, API access, KB and advanced analytics.',
    'Hỗ trợ đa kênh với tự động hóa, API, kho kiến thức và phân tích nâng cao.',
  ],
  [
    'Custom unlimited capacity, dedicated support and bespoke governance.',
    'Tùy chỉnh hạn mức, quy trình quản trị và hỗ trợ riêng.',
  ],
  ['+1,000 Tickets Pack', 'Thêm 1.000 phiếu hỗ trợ'],
  ['+5,000 AI Credits Pack', 'Thêm 5.000 tín dụng AI'],
  ['+5,000 Outbound Emails Pack', 'Thêm 5.000 email gửi đi'],
  [
    'Adds 1,000 extra monthly ticket credits valid for 90 days.',
    'Tăng số phiếu hỗ trợ có thể tạo trong kỳ.',
  ],
  [
    'Adds 5,000 extra AI credits for classification and reply drafting (90 days).',
    'Dùng AI để phân loại phiếu và soạn câu trả lời.',
  ],
  [
    'Adds 5,000 outbound email sends valid for 90 days.',
    'Tăng hạn mức gửi email hỗ trợ và thông báo.',
  ],
]);

export function useCatalogLabels() {
  const vi = useLocale() === 'vi';
  const index = vi ? 0 : 1;
  return {
    feature(key: string, description?: string | null) {
      return features[key]?.[index] ?? description ?? key.replaceAll('_', ' ');
    },
    option(value: string) {
      return options[value]?.[index] ?? value;
    },
    copy(value: string | null) {
      if (!vi || !value) return value;
      return translations.get(value) ?? value;
    },
  };
}
