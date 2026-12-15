import type { ReactNode } from 'react';

const INLINE_PATTERN = /(\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*)/g;

function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('#')
  );
}

function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  INLINE_PATTERN.lastIndex = 0;

  while ((match = INLINE_PATTERN.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }

    if (match[2] !== undefined && match[3] !== undefined) {
      const label = match[2];
      const href = match[3].trim();
      if (isSafeHref(href)) {
        const external = href.startsWith('http://') || href.startsWith('https://');
        nodes.push(
          <a
            key={`${keyPrefix}-a-${idx++}`}
            href={href}
            {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            className="text-[var(--color-accent)] underline hover:opacity-80"
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    } else if (match[4] !== undefined) {
      nodes.push(
        <code
          key={`${keyPrefix}-code-${idx++}`}
          className="rounded bg-[var(--color-surface-subtle)] px-1 py-0.5 font-mono text-xs"
        >
          {match[4]}
        </code>,
      );
    } else if (match[5] !== undefined) {
      nodes.push(
        <strong key={`${keyPrefix}-strong-${idx++}`} className="font-semibold">
          {match[5]}
        </strong>,
      );
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes;
}

/**
 * Pure React Markdown renderer with zero dangerouslySetInnerHTML usage.
 */
export function KbMarkdownView({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (key: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={key} className="list-disc space-y-1 pl-5 text-sm leading-6">
        {listItems.map((item, idx) => (
          <li key={`${key}-${idx}`}>{renderInline(item, `${key}-${idx}`)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`list-${index}`);
      return;
    }

    if (line.startsWith('- ') || line.startsWith('* ')) {
      listItems.push(line.slice(2).trim());
      return;
    }

    flushList(`list-before-${index}`);

    if (line.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${index}`} className="pt-3 text-base font-semibold text-[var(--color-ink)]">
          {renderInline(line.slice(4), `h3-${index}`)}
        </h3>,
      );
    } else if (line.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${index}`} className="pt-4 text-lg font-semibold text-[var(--color-ink)]">
          {renderInline(line.slice(3), `h2-${index}`)}
        </h2>,
      );
    } else if (line.startsWith('# ')) {
      blocks.push(
        <h1 key={`h1-${index}`} className="pt-2 text-xl font-bold text-[var(--color-ink)]">
          {renderInline(line.slice(2), `h1-${index}`)}
        </h1>,
      );
    } else {
      blocks.push(
        <p key={`p-${index}`} className="text-sm leading-6 text-[var(--color-ink-secondary)]">
          {renderInline(line, `p-${index}`)}
        </p>,
      );
    }
  });

  flushList('list-end');

  return <div className="space-y-2.5">{blocks}</div>;
}
