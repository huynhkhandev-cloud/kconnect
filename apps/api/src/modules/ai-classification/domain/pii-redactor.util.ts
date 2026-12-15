import type { TicketLanguage, TicketPriority, TicketSentiment } from '@kconnect/shared';
import type { ClassifyTicketInput, TicketClassificationResult } from './ticket-classifier.port';

const MAX_LLM_INPUT_CHARS = 1500;
const VIETNAMESE_DIACRITIC_REGEX =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const VIETNAMESE_ASCII_TOKENS = [
  'khong',
  'don hang',
  'hoan tien',
  'ho tro',
  'thanh toan',
  'tai khoan',
  'cam on',
  'giao hang',
];

const ENGLISH_TOKENS = [
  'help',
  'order',
  'refund',
  'invoice',
  'billing',
  'payment',
  'error',
  'bug',
  'crash',
  'login',
  'password',
  'account',
  'shipping',
  'delivery',
  'please',
  'thank',
  'cannot',
  'urgent',
  'question',
  'pricing',
];

const TOPIC_CLUSTERS: ReadonlyArray<{
  topic: string;
  categoryAliases: readonly string[];
  keywords: readonly string[];
}> = [
  {
    topic: 'billing',
    categoryAliases: [
      'billing',
      'payment',
      'refund',
      'invoice',
      'thanh-toan',
      'hoa-don',
      'tai-chinh',
    ],
    keywords: [
      'refund',
      'invoice',
      'billing',
      'charged',
      'charge',
      'payment',
      'card',
      'receipt',
      'subscription',
      'hoàn tiền',
      'hóa đơn',
      'thanh toán',
      'trừ tiền',
      'chuyển khoản',
      'hoan tien',
      'thanh toan',
    ],
  },
  {
    topic: 'technical',
    categoryAliases: ['technical', 'tech', 'bug', 'support', 'ky-thuat', 'loi'],
    keywords: [
      'error',
      'bug',
      'crash',
      '500',
      'broken',
      'cannot login',
      'login failed',
      'password reset',
      'api',
      'timeout',
      'outage',
      'down',
      'lỗi',
      'không đăng nhập',
      'sập',
      'treo',
      'mật khẩu',
      'kỹ thuật',
    ],
  },
  {
    topic: 'shipping',
    categoryAliases: ['shipping', 'delivery', 'order', 'logistics', 'giao-hang', 'don-hang'],
    keywords: [
      'shipping',
      'delivery',
      'package',
      'parcel',
      'tracking',
      'courier',
      'shipped',
      'late delivery',
      'giao hàng',
      'vận chuyển',
      'đơn hàng',
      'mã vận đơn',
      'chưa nhận được hàng',
      'giao hang',
    ],
  },
  {
    topic: 'account',
    categoryAliases: ['account', 'profile', 'security', 'tai-khoan', 'bao-mat'],
    keywords: [
      'account',
      'verify',
      'verification',
      '2fa',
      'locked',
      'suspended',
      'delete account',
      'tài khoản',
      'xác minh',
      'bị khóa',
      'bảo mật',
    ],
  },
  {
    topic: 'sales',
    categoryAliases: ['sales', 'pricing', 'enterprise', 'kinh-doanh', 'bao-gia'],
    keywords: [
      'pricing',
      'quote',
      'demo',
      'enterprise',
      'upgrade',
      'discount',
      'plan',
      'báo giá',
      'nâng cấp',
      'gói dịch vụ',
      'tư vấn mua',
    ],
  },
];

const URGENT_KEYWORDS = [
  'urgent',
  'asap',
  'emergency',
  'outage',
  'production down',
  'hacked',
  'fraud',
  'security breach',
  'khẩn cấp',
  'gấp',
  'sập hệ thống',
  'bị hack',
  'lừa đảo',
];

const HIGH_KEYWORDS = [
  'refund',
  'double charged',
  'cannot login',
  'payment failed',
  'broken',
  'error 500',
  'crash',
  'hoàn tiền',
  'trừ tiền 2 lần',
  'lỗi thanh toán',
  'không đăng nhập',
  'không thể truy cập',
];

const LOW_KEYWORDS = [
  'feature request',
  'suggestion',
  'curious',
  'general question',
  'đề xuất',
  'góp ý',
  'hỏi thăm',
];

const NEGATIVE_SENTIMENT_KEYWORDS = [
  'angry',
  'terrible',
  'worst',
  'broken',
  'failed',
  'error',
  'crash',
  'refund',
  'frustrated',
  'unacceptable',
  'slow',
  'disappointed',
  'scam',
  'lỗi',
  'tệ',
  'bực',
  'thất vọng',
  'chậm',
  'hoàn tiền',
  'không thể',
  'hỏng',
];

const POSITIVE_SENTIMENT_KEYWORDS = [
  'thank you',
  'thanks',
  'great',
  'awesome',
  'love',
  'helpful',
  'appreciate',
  'excellent',
  'cảm ơn',
  'tuyệt vời',
  'hài lòng',
  'rất tốt',
];

export function redactPiiForLlm(rawText: string): string {
  const redacted = rawText
    // Emails
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL]')
    // URLs with query strings (may contain tokens/PII)
    .replace(/https?:\/\/[^\s?]+\?[^\s]+/gi, '[URL]')
    // Phone numbers, credit cards, national IDs (8+ digits with optional separators)
    .replace(/(?:\+?\d[\d\s\-().]{7,}\d)/g, '[NUMBER]')
    .trim();

  if (redacted.length <= MAX_LLM_INPUT_CHARS) {
    return redacted;
  }
  return `${redacted.slice(0, MAX_LLM_INPUT_CHARS)}…`;
}

export function detectLanguage(text: string): TicketLanguage {
  const trimmed = text.trim();
  if (!trimmed) return 'unknown';
  if (VIETNAMESE_DIACRITIC_REGEX.test(trimmed)) {
    return 'vi';
  }
  const lower = trimmed.toLowerCase();
  if (VIETNAMESE_ASCII_TOKENS.some((token) => lower.includes(token))) {
    return 'vi';
  }
  const englishHits = ENGLISH_TOKENS.filter((token) => lower.includes(token)).length;
  if (englishHits >= 1) {
    return 'en';
  }
  return /[a-z]{3,}/i.test(trimmed) ? 'en' : 'unknown';
}

export function detectSentiment(text: string): TicketSentiment {
  const lower = text.toLowerCase();
  let neg = 0;
  let pos = 0;
  for (const kw of NEGATIVE_SENTIMENT_KEYWORDS) {
    if (lower.includes(kw)) neg += 1;
  }
  for (const kw of POSITIVE_SENTIMENT_KEYWORDS) {
    if (lower.includes(kw)) pos += 1;
  }
  if (neg > pos) return 'negative';
  if (pos > neg) return 'positive';
  return 'neutral';
}

export function classifyByKeywords(input: ClassifyTicketInput): TicketClassificationResult {
  const combined = `${input.subject}\n${input.message}`.trim();
  const lower = combined.toLowerCase();
  const language = detectLanguage(combined);
  const sentiment = detectSentiment(combined);

  // 1. Score priority
  let suggestedPriority: TicketPriority = 'normal';
  let prioritySignals = 0;
  if (URGENT_KEYWORDS.some((kw) => lower.includes(kw))) {
    suggestedPriority = 'urgent';
    prioritySignals = 2;
  } else if (HIGH_KEYWORDS.some((kw) => lower.includes(kw))) {
    suggestedPriority = 'high';
    prioritySignals = 2;
  } else if (LOW_KEYWORDS.some((kw) => lower.includes(kw))) {
    suggestedPriority = 'low';
    prioritySignals = 1;
  }

  // 2. Score categories
  let bestCategory: { id: string; name: string; score: number; matched: string[] } | null = null;

  for (const cat of input.categories) {
    const catNameLower = cat.name.toLowerCase();
    const catSlugLower = cat.slug.toLowerCase();
    const matched: string[] = [];
    let score = 0;

    if (catNameLower.length >= 3 && lower.includes(catNameLower)) {
      score += 3;
      matched.push(cat.name);
    }

    for (const cluster of TOPIC_CLUSTERS) {
      const catMatchesCluster = cluster.categoryAliases.some(
        (alias) => catNameLower.includes(alias) || catSlugLower.includes(alias),
      );
      if (!catMatchesCluster) continue;

      for (const kw of cluster.keywords) {
        if (lower.includes(kw)) {
          score += 2;
          matched.push(kw);
        }
      }
    }

    if (score > 0 && (!bestCategory || score > bestCategory.score)) {
      bestCategory = { id: cat.id, name: cat.name, score, matched };
    }
  }

  const rawConfidence = bestCategory
    ? Math.min(0.94, 0.58 + bestCategory.score * 0.08 + prioritySignals * 0.04)
    : Math.min(0.72, 0.48 + prioritySignals * 0.1);
  const confidence = Math.round(rawConfidence * 100) / 100;

  const rationaleParts: string[] = [];
  if (bestCategory) {
    rationaleParts.push(
      `Matched category "${bestCategory.name}" via keywords: ${bestCategory.matched.slice(0, 4).join(', ')}`,
    );
  } else {
    rationaleParts.push('No category keyword match found');
  }
  rationaleParts.push(
    `priority=${suggestedPriority}, sentiment=${sentiment}, language=${language}`,
  );

  return {
    provider: 'keyword',
    suggestedCategoryId: bestCategory?.id ?? null,
    suggestedCategoryName: bestCategory?.name ?? null,
    suggestedPriority,
    sentiment,
    language,
    confidence,
    rationale: rationaleParts.join('; '),
  };
}
