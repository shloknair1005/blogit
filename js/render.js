export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ALLOWED_INLINE_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'CODE', 'BR']);

/**
 * Sanitizes inline HTML produced by contenteditable (keeps basic formatting tags,
 * strips scripts, event handlers, and unexpected elements).
 */
export function sanitizeInlineHtml(html) {
  if (!html) return '';
  const template = document.createElement('template');
  template.innerHTML = html;

  function cleanNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtml(node.textContent);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return '';
    }
    const tag = node.tagName.toUpperCase();
    const inner = Array.from(node.childNodes).map(cleanNode).join('');
    if (!ALLOWED_INLINE_TAGS.has(tag)) {
      return inner;
    }
    if (tag === 'BR') return '<br>';
    const lower = tag.toLowerCase();
    return `<${lower}>${inner}</${lower}>`;
  }

  return Array.from(template.content.childNodes).map(cleanNode).join('');
}

export function formatReadTime(seconds) {
  const mins = Math.max(1, Math.round((Number(seconds) || 60) / 60));
  return `${mins} min read`;
}

export function formatDate(isoString) {
  if (!isoString) return 'Draft';
  const date = new Date(isoString);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function renderBlocksHtml(bodyBlocks) {
  if (!Array.isArray(bodyBlocks)) return '';
  return bodyBlocks
    .map((block) => {
      if (!block) return '';
      switch (block.type) {
        case 'heading':
          return `<h2>${sanitizeInlineHtml(block.content)}</h2>`;
        case 'quote':
          return `<blockquote>${sanitizeInlineHtml(block.content)}</blockquote>`;
        case 'callout':
          return `<aside class="callout-block">${sanitizeInlineHtml(block.content)}</aside>`;
        case 'code':
          return `<pre><code>${escapeHtml(block.text ?? stripTags(block.content || ''))}</code></pre>`;
        case 'divider':
          return `<hr />`;
        case 'paragraph':
        default:
          return `<p>${sanitizeInlineHtml(block.content)}</p>`;
      }
    })
    .join('\n');
}

function stripTags(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.textContent || '';
}

export function renderArticleHtml(post) {
  const footerHtml = post.footer && post.footer.trim()
    ? `
      <footer class="article-colophon">
        <p class="article-colophon-text">${escapeHtml(post.footer.trim())}</p>
      </footer>
    `
    : '';

  return `
    <header class="article-header">
      <h1 class="article-title">${escapeHtml(post.title)}</h1>
      <p class="article-subtitle">${escapeHtml(post.subtitle)}</p>
      <div class="article-byline">
        <span class="meta-author">${escapeHtml(post.author)}</span>
        <span class="meta-dot">&middot;</span>
        <span>${formatDate(post.created_at)}</span>
        <span class="meta-dot">&middot;</span>
        <span>${formatReadTime(post.estimated_read_secs)}</span>
      </div>
    </header>
    <div class="article-body">
      ${renderBlocksHtml(post.body_blocks)}
    </div>
    ${footerHtml}
  `;
}
