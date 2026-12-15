import type { SupportedLocale } from '@kconnect/shared';
import { AppError } from '../errors/app-error.util';

const HEADER_INJECTION_RE = /[\r\n\0]/;

export function assertSafeEmailRecipient(to: string): string {
  const trimmed = to.trim();
  if (!trimmed || HEADER_INJECTION_RE.test(trimmed)) {
    throw new AppError('validation_failed', 'Invalid email recipient header');
  }
  return trimmed;
}

export function sanitizeEmailSubject(subject: string): string {
  return subject.replace(/[\r\n\0]+/g, ' ').trim();
}

export function escapeMailHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type NotificationEmailTemplateKey =
  'ticket_assigned' | 'mention' | 'new_customer_message' | 'offline_confirmation';

export interface NotificationEmailTemplateVars {
  recipientName?: string | null;
  ticketCode?: string | null;
  actorName?: string | null;
  preview?: string | null;
  ticketUrl?: string | null;
}

export interface RenderedMailContent {
  subject: string;
  text: string;
  html: string;
}

function wrapHtml(
  title: string,
  greeting: string,
  bodyLines: string[],
  cta?: { label: string; url: string },
): string {
  const safeTitle = escapeMailHtml(title);
  const safeGreeting = escapeMailHtml(greeting);
  const paragraphs = bodyLines
    .map(
      (line) =>
        `<p style="margin:0 0 12px;color:#1f2937;line-height:1.5">${escapeMailHtml(line)}</p>`,
    )
    .join('');
  const ctaHtml =
    cta && /^https?:\/\//i.test(cta.url)
      ? `<p style="margin:20px 0 0"><a href="${escapeMailHtml(cta.url)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">${escapeMailHtml(cta.label)}</a></p>`
      : '';

  return `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;padding:24px"><div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:24px"><h2 style="margin:0 0 16px;font-size:18px;color:#0f172a">${safeTitle}</h2><p style="margin:0 0 12px;color:#334155">${safeGreeting}</p>${paragraphs}${ctaHtml}</div></body></html>`;
}

export function renderNotificationEmail(
  template: NotificationEmailTemplateKey,
  locale: SupportedLocale,
  vars: NotificationEmailTemplateVars,
): RenderedMailContent {
  const name = vars.recipientName?.trim() || (locale === 'vi' ? 'bạn' : 'there');
  const code = vars.ticketCode?.trim() || '';
  const actor = vars.actorName?.trim() || (locale === 'vi' ? 'Hệ thống' : 'System');
  const preview = (vars.preview ?? '').trim().slice(0, 200);
  const url = vars.ticketUrl?.trim() || '';

  if (locale === 'vi') {
    switch (template) {
      case 'ticket_assigned': {
        const subject = sanitizeEmailSubject(`[KConnect] Phiếu ${code} đã được giao cho bạn`);
        const greeting = `Xin chào ${name},`;
        const lines = [
          `${actor} vừa giao phiếu hỗ trợ ${code} cho bạn.`,
          ...(preview ? [`Nội dung: "${preview}"`] : []),
        ];
        return {
          subject,
          text: [greeting, '', ...lines, ...(url ? ['', `Xem phiếu: ${url}`] : [])].join('\n'),
          html: wrapHtml(
            subject,
            greeting,
            lines,
            url ? { label: 'Mở phiếu hỗ trợ', url } : undefined,
          ),
        };
      }
      case 'mention': {
        const subject = sanitizeEmailSubject(`[KConnect] ${actor} đã nhắc đến bạn trong ${code}`);
        const greeting = `Xin chào ${name},`;
        const lines = [
          `${actor} đã nhắc đến bạn trong ghi chú nội bộ của phiếu ${code}.`,
          ...(preview ? [`Ghi chú: "${preview}"`] : []),
        ];
        return {
          subject,
          text: [greeting, '', ...lines, ...(url ? ['', `Xem ghi chú: ${url}`] : [])].join('\n'),
          html: wrapHtml(
            subject,
            greeting,
            lines,
            url ? { label: 'Xem hội thoại', url } : undefined,
          ),
        };
      }
      case 'new_customer_message': {
        const subject = sanitizeEmailSubject(`[KConnect] Tin nhắn mới từ khách hàng trên ${code}`);
        const greeting = `Xin chào ${name},`;
        const lines = [
          `Khách hàng vừa gửi tin nhắn mới trong phiếu ${code}.`,
          ...(preview ? [`Tin nhắn: "${preview}"`] : []),
        ];
        return {
          subject,
          text: [greeting, '', ...lines, ...(url ? ['', `Trả lời ngay: ${url}`] : [])].join('\n'),
          html: wrapHtml(
            subject,
            greeting,
            lines,
            url ? { label: 'Trả lời khách hàng', url } : undefined,
          ),
        };
      }
      case 'offline_confirmation': {
        const subject = sanitizeEmailSubject(`[KConnect] Chúng tôi đã nhận yêu cầu hỗ trợ ${code}`);
        const greeting = `Xin chào ${name},`;
        const lines = [
          `Cảm ơn bạn đã liên hệ. Yêu cầu hỗ trợ ${code} của bạn đã được ghi nhận và đội ngũ của chúng tôi sẽ phản hồi sớm nhất trong giờ làm việc.`,
          ...(preview ? [`Nội dung bạn gửi: "${preview}"`] : []),
        ];
        return {
          subject,
          text: [greeting, '', ...lines].join('\n'),
          html: wrapHtml(subject, greeting, lines),
        };
      }
    }
  }

  switch (template) {
    case 'ticket_assigned': {
      const subject = sanitizeEmailSubject(`[KConnect] Ticket ${code} assigned to you`);
      const greeting = `Hello ${name},`;
      const lines = [
        `${actor} assigned ticket ${code} to you.`,
        ...(preview ? [`Preview: "${preview}"`] : []),
      ];
      return {
        subject,
        text: [greeting, '', ...lines, ...(url ? ['', `Open ticket: ${url}`] : [])].join('\n'),
        html: wrapHtml(subject, greeting, lines, url ? { label: 'Open ticket', url } : undefined),
      };
    }
    case 'mention': {
      const subject = sanitizeEmailSubject(`[KConnect] ${actor} mentioned you on ${code}`);
      const greeting = `Hello ${name},`;
      const lines = [
        `${actor} mentioned you in an internal note on ticket ${code}.`,
        ...(preview ? [`Note: "${preview}"`] : []),
      ];
      return {
        subject,
        text: [greeting, '', ...lines, ...(url ? ['', `View note: ${url}`] : [])].join('\n'),
        html: wrapHtml(
          subject,
          greeting,
          lines,
          url ? { label: 'View conversation', url } : undefined,
        ),
      };
    }
    case 'new_customer_message': {
      const subject = sanitizeEmailSubject(`[KConnect] New customer message on ${code}`);
      const greeting = `Hello ${name},`;
      const lines = [
        `A customer replied on ticket ${code}.`,
        ...(preview ? [`Message: "${preview}"`] : []),
      ];
      return {
        subject,
        text: [greeting, '', ...lines, ...(url ? ['', `Reply now: ${url}`] : [])].join('\n'),
        html: wrapHtml(
          subject,
          greeting,
          lines,
          url ? { label: 'Reply to customer', url } : undefined,
        ),
      };
    }
    case 'offline_confirmation': {
      const subject = sanitizeEmailSubject(`[KConnect] We received your request ${code}`);
      const greeting = `Hello ${name},`;
      const lines = [
        `Thank you for reaching out. Your support ticket ${code} has been created and our team will reply during business hours.`,
        ...(preview ? [`Your message: "${preview}"`] : []),
      ];
      return {
        subject,
        text: [greeting, '', ...lines].join('\n'),
        html: wrapHtml(subject, greeting, lines),
      };
    }
  }
}
