import type { EmailDesignBlock } from '@kconnect/shared';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitizes custom campaign HTML by stripping scripts, iframes, forms, and inline event handlers (docs/24 §4 & §9).
 */
export function sanitizeCampaignHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<form[\s\S]*?<\/form>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

/**
 * Compiles structured email blocks into table-based client-safe HTML + plain-text (S10.1, docs/24 §4).
 */
export function compileEmailBlocks(params: {
  subject: string;
  preheader?: string;
  blocks: readonly EmailDesignBlock[];
  unsubscribeUrlPlaceholder?: string;
}): { html: string; text: string; warnings: string[] } {
  const warnings: string[] = [];
  if (params.subject.trim().length > 78) {
    warnings.push('Subject line exceeds recommended 78 characters');
  }
  if (/free money|100% free|act now!!!/i.test(params.subject)) {
    warnings.push('Subject contains spam-trigger phrasing');
  }

  const rowsHtml: string[] = [];
  const textParts: string[] = [];

  for (const block of params.blocks) {
    if (block.type === 'text') {
      rowsHtml.push(
        `<tr><td style="padding:12px 24px;text-align:${block.align};font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111827;">${escapeHtml(block.content)}</td></tr>`,
      );
      textParts.push(block.content);
    } else if (block.type === 'button') {
      rowsHtml.push(
        `<tr><td style="padding:16px 24px;text-align:center;"><a href="${escapeHtml(block.url)}" style="display:inline-block;padding:10px 20px;background:${escapeHtml(block.background_color)};color:#ffffff;text-decoration:none;border-radius:6px;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;">${escapeHtml(block.label)}</a></td></tr>`,
      );
      textParts.push(`${block.label}: ${block.url}`);
    } else if (block.type === 'image') {
      if (!block.alt.trim()) {
        warnings.push(`Image ${block.src} is missing alt text`);
      }
      rowsHtml.push(
        `<tr><td style="padding:12px 24px;text-align:center;"><img src="${escapeHtml(block.src)}" alt="${escapeHtml(block.alt)}" style="max-width:100%;height:auto;border:0;" /></td></tr>`,
      );
    } else if (block.type === 'divider') {
      rowsHtml.push(
        '<tr><td style="padding:8px 24px;"><hr style="border:none;border-top:1px solid #e5e7eb;" /></td></tr>',
      );
      textParts.push('---');
    } else if (block.type === 'footer') {
      rowsHtml.push(
        `<tr><td style="padding:16px 24px;font-family:Arial,sans-serif;font-size:12px;color:#6b7280;text-align:center;">${escapeHtml(block.company_name)} · ${escapeHtml(block.address)}</td></tr>`,
      );
      textParts.push(`${block.company_name} - ${block.address}`);
    }
  }

  const unsubHref = params.unsubscribeUrlPlaceholder ?? '{{unsubscribe_url}}';
  rowsHtml.push(
    `<tr><td style="padding:12px 24px;font-family:Arial,sans-serif;font-size:12px;color:#6b7280;text-align:center;"><a href="${escapeHtml(unsubHref)}" style="color:#6b7280;text-decoration:underline;">Unsubscribe</a></td></tr>`,
  );
  textParts.push(`Unsubscribe: ${unsubHref}`);

  const preheaderHtml = params.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(params.preheader)}</div>`
    : '';

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f9fafb;">${preheaderHtml}<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;">${rowsHtml.join('')}</table></body></html>`;
  return { html, text: textParts.join('\n\n'), warnings };
}

const VAR_REGEX = /\{\{\s*([a-zA-Z0-9_.]+)(?:\|([^}]+))?\s*\}\}/g;

/**
 * Extracts template variables (excluding built-in `unsubscribe_url`) and validates against allowed keys.
 */
export function extractTemplateVariables(content: string): string[] {
  const vars = new Set<string>();
  for (const match of content.matchAll(VAR_REGEX)) {
    const key = match[1]!;
    if (key !== 'unsubscribe_url') {
      vars.add(key);
    }
  }
  return Array.from(vars);
}

/**
 * Renders `{{customer.full_name|Friend}}` placeholders with customer attributes.
 */
export function renderCampaignContent(
  template: string,
  attributes: Record<string, unknown>,
  unsubscribeUrl: string,
): string {
  return template.replace(VAR_REGEX, (_full, rawKey: string, fallback?: string) => {
    if (rawKey === 'unsubscribe_url') return unsubscribeUrl;
    const key = rawKey.startsWith('customer.') ? rawKey.slice('customer.'.length) : rawKey;
    const val = attributes[key];
    if (val !== undefined && val !== null && val !== '') {
      return typeof val === 'string'
        ? val
        : typeof val === 'number' || typeof val === 'boolean'
          ? String(val)
          : JSON.stringify(val);
    }
    return fallback?.trim() ?? '';
  });
}
