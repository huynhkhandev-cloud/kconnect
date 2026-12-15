const SAFE_URL_RE = /\bhttps?:\/\/[^\s<>"']+/gi;

/**
 * Safely renders plain message text with auto-linked http(s) URLs using ONLY `textContent`
 * and DOM nodes (NEVER `innerHTML`). Blocks `javascript:` and `data:` schemes (docs/11-security.md §5).
 */
export function appendSafeMessageContent(container: HTMLElement, text: string): void {
  const doc = container.ownerDocument;
  let lastIndex = 0;
  SAFE_URL_RE.lastIndex = 0;

  let match = SAFE_URL_RE.exec(text);
  while (match !== null) {
    const start = match.index;
    const rawUrl = match[0];

    if (start > lastIndex) {
      container.appendChild(doc.createTextNode(text.slice(lastIndex, start)));
    }

    let isSafeHttp: boolean;
    try {
      const parsed = new URL(rawUrl);
      isSafeHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      isSafeHttp = false;
    }

    if (isSafeHttp) {
      const link = doc.createElement('a');
      link.href = rawUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer nofollow';
      link.textContent = rawUrl;
      container.appendChild(link);
    } else {
      container.appendChild(doc.createTextNode(rawUrl));
    }

    lastIndex = start + rawUrl.length;
    match = SAFE_URL_RE.exec(text);
  }

  if (lastIndex < text.length) {
    container.appendChild(doc.createTextNode(text.slice(lastIndex)));
  }
}
