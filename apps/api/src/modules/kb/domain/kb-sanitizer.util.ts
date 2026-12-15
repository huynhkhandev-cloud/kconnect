import type { ArticleEntity } from './kb.entity';

const BLOCKED_TAG_PAIRS =
  /<(script|iframe|object|embed|style|svg|math|form)\b[^>]*>[\s\S]*?<\/\1>/gi;
const BLOCKED_SELF_CLOSING_TAGS =
  /<\/?(script|iframe|object|embed|style|svg|math|form|input|button|meta|link|base)\b[^>]*>/gi;
const INLINE_EVENT_HANDLERS = /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_MD_PROTOCOLS = /\]\(\s*(?:javascript|vbscript|data)\s*:[^)]*\)/gi;
const DANGEROUS_HREF_PROTOCOLS =
  /(href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*')/gi;

/**
 * Strips script tags, embedded HTML frames/objects, inline event handlers, and
 * javascript:/data:/vbscript: URLs from user-authored Markdown before storage.
 */
export function sanitizeKbMarkdown(markdown: string): string {
  return markdown
    .replace(BLOCKED_TAG_PAIRS, '')
    .replace(BLOCKED_SELF_CLOSING_TAGS, '')
    .replace(INLINE_EVENT_HANDLERS, '')
    .replace(DANGEROUS_MD_PROTOCOLS, '](#)')
    .replace(DANGEROUS_HREF_PROTOCOLS, '$1="#"')
    .trim();
}

/**
 * Generates a lowercase kebab-case slug with Vietnamese diacritic folding.
 */
export function slugifyKbText(input: string): string {
  const normalized = input
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return normalized || 'article';
}

export function buildKbExcerpt(bodyMarkdown: string, explicit?: string | null): string {
  const source = explicit && explicit.trim().length > 0 ? explicit.trim() : bodyMarkdown;
  const plain = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= 220 ? plain : `${plain.slice(0, 217).trimEnd()}...`;
}

function normalizeForMatch(input: string): string {
  return input
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function tokenizeKbQuery(query: string): string[] {
  return Array.from(
    new Set(
      normalizeForMatch(query)
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 2),
    ),
  );
}

/**
 * Computes relevance score for KB suggestions (widget / agent insert).
 * Weights: exact phrase in title (+12), title token (+5), tag match (+4),
 * excerpt token (+2), body token (+1).
 */
export function scoreKbRelevance(article: ArticleEntity, query: string): number {
  const normQuery = normalizeForMatch(query).trim();
  const tokens = tokenizeKbQuery(query);
  if (tokens.length === 0) return 0;

  const normTitle = normalizeForMatch(article.title);
  const normExcerpt = normalizeForMatch(article.excerpt);
  const normBody = normalizeForMatch(article.bodyMarkdown);
  const normTags = article.tags.map(normalizeForMatch);

  let score = 0;
  if (normQuery.length >= 3 && normTitle.includes(normQuery)) {
    score += 12;
  }

  for (const token of tokens) {
    if (normTitle.includes(token)) score += 5;
    if (normTags.some((tag) => tag.includes(token))) score += 4;
    if (normExcerpt.includes(token)) score += 2;
    if (normBody.includes(token)) score += 1;
  }

  return score;
}
