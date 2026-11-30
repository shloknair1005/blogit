import { publishPost } from './api.js';
import { getVisitorId, getSessionId, trackEvent } from './tracker.js';
import { renderArticleHtml } from './render.js';

const DRAFT_STORAGE_KEY = 'folio_editor_draft_v1';

const BLOCK_TYPES = [
  { type: 'paragraph', label: 'Paragraph', desc: 'Plain editorial body text', icon: '¶', gutter: 'p' },
  { type: 'heading', label: 'Section Heading', desc: 'Medium serif section title (H2)', icon: 'H2', gutter: 'h2' },
  { type: 'quote', label: 'Pull Quote', desc: 'Italicized excerpt with accent rule', icon: '“', gutter: 'qt' },
  { type: 'callout', label: 'Callout Box', desc: 'Highlighted aside for key context', icon: '!', gutter: 'as' },
  { type: 'code', label: 'Code Block', desc: 'Monospace snippet or configuration', icon: '</>', gutter: '{}' },
  { type: 'divider', label: 'Divider', desc: 'Subtle horizontal section break', icon: '—', gutter: 'hr' },
];

const PLACEHOLDERS = {
  paragraph: "Write your thought, or type '/' for commands…",
  heading: 'Section heading',
  quote: 'Pull quote…',
  callout: 'Callout note…',
  code: 'Paste or type code…',
};

const authorInput = document.getElementById('author-input');
const titleInput = document.getElementById('title-input');
const subtitleInput = document.getElementById('subtitle-input');
const footerInput = document.getElementById('footer-input');
const blocksContainer = document.getElementById('blocks-container');
const slashMenu = document.getElementById('slash-menu');
const wordCountDisplay = document.getElementById('word-count-display');
const draftStatus = document.getElementById('draft-status');
const writePane = document.getElementById('write-pane');
const previewPane = document.getElementById('preview-pane');
const modeWriteBtn = document.getElementById('mode-write-btn');
const modePreviewBtn = document.getElementById('mode-preview-btn');
const publishBtn = document.getElementById('publish-btn');
const errorBanner = document.getElementById('editor-error');

let blocks = [createBlock('paragraph', '')];
let slashState = { open: false, blockIndex: -1, activeIdx: 0 };

function createBlock(type = 'paragraph', content = '') {
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
    type,
    content,
  };
}

function autoResizeTextarea(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

function stripHtmlText(html) {
  const div = document.createElement('div');
  div.innerHTML = html || '';
  return (div.textContent || '').trim();
}

function computeStats() {
  const textParts = blocks
    .filter((b) => b.type !== 'divider')
    .map((b) => (b.type === 'code' ? (b.text || stripHtmlText(b.content)) : stripHtmlText(b.content)))
    .filter(Boolean);
  const full = textParts.join(' ').trim();
  const words = full ? full.split(/\s+/).length : 0;
  const mins = Math.max(1, Math.round(words / 220));
  wordCountDisplay.textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${mins} min read`;
}

function saveDraft() {
  const payload = {
    author: authorInput.value,
    title: titleInput.value,
    subtitle: subtitleInput.value,
    footer: footerInput.value,
    blocks,
    savedAt: Date.now(),
  };
  localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
  draftStatus.textContent = 'Saved locally';
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (draft.author) authorInput.value = draft.author;
    if (draft.title) titleInput.value = draft.title;
    if (draft.subtitle) subtitleInput.value = draft.subtitle;
    if (draft.footer) footerInput.value = draft.footer;
    if (Array.isArray(draft.blocks) && draft.blocks.length > 0) {
      blocks = draft.blocks;
    }
    draftStatus.textContent = 'Restored draft';
  } catch {
    // Ignore malformed localStorage drafts
  }
}

function showError(msg) {
  if (!msg) {
    errorBanner.classList.add('hidden');
    errorBanner.textContent = '';
    return;
  }
  errorBanner.textContent = msg;
  errorBanner.classList.remove('hidden');
}

function focusBlock(index, atEnd = true) {
  const row = blocksContainer.children[index];
  if (!row) return;
  const editable = row.querySelector('.block-editable');
  if (!editable) return;
  editable.focus();

  if (atEnd) {
    const range = document.createRange();
    range.selectNodeContents(editable);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

function closeSlashMenu() {
  slashState = { open: false, blockIndex: -1, activeIdx: 0 };
  slashMenu.classList.add('hidden');
}

function openSlashMenu(blockIndex, anchorEl) {
  slashState = { open: true, blockIndex, activeIdx: 0 };
  renderSlashMenuItems();

  const rect = anchorEl.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 280, rect.bottom + 6);
  const left = Math.min(window.innerWidth - 276, Math.max(16, rect.left));
  slashMenu.style.top = `${top}px`;
  slashMenu.style.left = `${left}px`;
  slashMenu.classList.remove('hidden');
}

function renderSlashMenuItems() {
  slashMenu.innerHTML = `
    <div class="slash-menu-label">Insert block</div>
    ${BLOCK_TYPES.map(
      (item, idx) => `
        <button
          type="button"
          class="slash-menu-item ${idx === slashState.activeIdx ? 'active' : ''}"
          data-type="${item.type}"
          role="option"
          aria-selected="${idx === slashState.activeIdx}"
        >
          <span class="slash-item-icon">${item.icon}</span>
          <span class="slash-item-text">
            <span class="slash-item-title">${item.label}</span>
            <span class="slash-item-desc">${item.desc}</span>
          </span>
        </button>
      `
    ).join('')}
  `;

  slashMenu.querySelectorAll('.slash-menu-item').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      applySlashSelection(btn.dataset.type);
    });
  });
}

function applySlashSelection(newType) {
  const idx = slashState.blockIndex;
  closeSlashMenu();
  if (idx < 0 || idx >= blocks.length) return;

  blocks[idx].type = newType;
  blocks[idx].content = '';
  if (newType === 'code') blocks[idx].text = '';

  if (newType === 'divider') {
    const nextBlock = createBlock('paragraph', '');
    blocks.splice(idx + 1, 0, nextBlock);
    renderBlocks();
    focusBlock(idx + 1, false);
  } else {
    renderBlocks();
    focusBlock(idx, false);
  }

  computeStats();
  saveDraft();
}

function renderBlocks() {
  blocksContainer.innerHTML = '';

  blocks.forEach((block, index) => {
    const row = document.createElement('div');
    row.className = 'editor-block-row';
    row.dataset.index = String(index);

    const meta = BLOCK_TYPES.find((t) => t.type === block.type) || BLOCK_TYPES[0];
    const gutter = document.createElement('div');
    gutter.className = 'block-type-gutter';
    gutter.textContent = meta.gutter;
    row.appendChild(gutter);

    if (block.type === 'divider') {
      const wrap = document.createElement('div');
      wrap.className = 'block-divider-wrap';
      wrap.tabIndex = 0;
      wrap.title = 'Press Backspace to remove divider';
      wrap.innerHTML = '<div class="block-divider-line"></div>';
      wrap.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault();
          removeBlockAt(index);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          insertBlockAfter(index);
        }
      });
      row.appendChild(wrap);
      blocksContainer.appendChild(row);
      return;
    }

    const editable = document.createElement('div');
    editable.className = `block-editable block-${block.type}`;
    editable.contentEditable = 'true';
    editable.dataset.placeholder = PLACEHOLDERS[block.type] || PLACEHOLDERS.paragraph;

    if (block.type === 'code') {
      editable.textContent = block.text ?? stripHtmlText(block.content || '');
    } else {
      editable.innerHTML = block.content || '';
    }

    editable.addEventListener('input', () => {
      if (block.type === 'code') {
        block.text = editable.textContent;
        block.content = editable.textContent;
      } else {
        block.content = editable.innerHTML;
      }

      const plain = editable.textContent.trim();
      if (plain === '/') {
        openSlashMenu(index, editable);
      } else if (slashState.open && slashState.blockIndex === index) {
        closeSlashMenu();
      }

      computeStats();
      saveDraft();
    });

    editable.addEventListener('keydown', (e) => {
      if (slashState.open && slashState.blockIndex === index) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          slashState.activeIdx = (slashState.activeIdx + 1) % BLOCK_TYPES.length;
          renderSlashMenuItems();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          slashState.activeIdx = (slashState.activeIdx - 1 + BLOCK_TYPES.length) % BLOCK_TYPES.length;
          renderSlashMenuItems();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          applySlashSelection(BLOCK_TYPES[slashState.activeIdx].type);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeSlashMenu();
          return;
        }
      }

      if ((e.metaKey || e.ctrlKey) && block.type !== 'code') {
        if (e.key.toLowerCase() === 'b') {
          e.preventDefault();
          document.execCommand('bold');
          return;
        }
        if (e.key.toLowerCase() === 'i') {
          e.preventDefault();
          document.execCommand('italic');
          return;
        }
      }

      if (e.key === 'Enter') {
        if (block.type === 'code' && !(e.metaKey || e.ctrlKey)) {
          return;
        }
        if (!e.shiftKey) {
          e.preventDefault();
          insertBlockAfter(index);
        }
      } else if (e.key === 'Backspace') {
        const isEmpty = editable.textContent.trim() === '' && !editable.querySelector('br');
        if (isEmpty && blocks.length > 1) {
          e.preventDefault();
          removeBlockAt(index);
        }
      }
    });

    row.appendChild(editable);
    blocksContainer.appendChild(row);
  });
}

function insertBlockAfter(index) {
  const next = createBlock('paragraph', '');
  blocks.splice(index + 1, 0, next);
  renderBlocks();
  focusBlock(index + 1, false);
  saveDraft();
}

function removeBlockAt(index) {
  if (blocks.length <= 1) return;
  blocks.splice(index, 1);
  renderBlocks();
  focusBlock(Math.max(0, index - 1), true);
  computeStats();
  saveDraft();
}

function setMode(mode) {
  if (mode === 'preview') {
    modeWriteBtn.classList.remove('active');
    modeWriteBtn.setAttribute('aria-selected', 'false');
    modePreviewBtn.classList.add('active');
    modePreviewBtn.setAttribute('aria-selected', 'true');
    writePane.classList.add('hidden');
    previewPane.classList.remove('hidden');

    const plainWords = blocks
      .filter((b) => b.type !== 'divider')
      .map((b) => (b.type === 'code' ? (b.text || '') : stripHtmlText(b.content)))
      .join(' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;

    previewPane.innerHTML = renderArticleHtml({
      title: titleInput.value.trim() || 'Untitled Essay',
      subtitle: subtitleInput.value.trim() || 'Add a subtitle in Write mode…',
      author: authorInput.value.trim() || 'Anonymous',
      footer: footerInput.value.trim(),
      body_blocks: blocks,
      estimated_read_secs: Math.max(60, Math.round((plainWords / 220) * 60)),
      created_at: new Date().toISOString(),
    });
  } else {
    modePreviewBtn.classList.remove('active');
    modePreviewBtn.setAttribute('aria-selected', 'false');
    modeWriteBtn.classList.add('active');
    modeWriteBtn.setAttribute('aria-selected', 'true');
    previewPane.classList.add('hidden');
    writePane.classList.remove('hidden');
  }
}

async function handlePublish() {
  showError('');

  const author = authorInput.value.trim();
  const title = titleInput.value.trim();
  const subtitle = subtitleInput.value.trim();
  const footer = footerInput.value.trim();

  const cleanedBlocks = blocks.filter((b) => {
    if (b.type === 'divider') return true;
    const text = b.type === 'code' ? (b.text || '') : stripHtmlText(b.content);
    return text.length > 0;
  });

  if (!author) {
    showError('Please enter your author name before publishing.');
    authorInput.focus();
    return;
  }
  if (!title) {
    showError('Please add an essay title before publishing.');
    titleInput.focus();
    return;
  }
  if (!subtitle) {
    showError('Please add a concise subtitle before publishing.');
    subtitleInput.focus();
    return;
  }
  if (cleanedBlocks.length === 0) {
    showError('Please write at least one paragraph before publishing.');
    focusBlock(0, false);
    return;
  }

  publishBtn.disabled = true;
  publishBtn.textContent = 'Publishing…';

  try {
    const created = await publishPost({
      visitor_id: getVisitorId(),
      session_id: getSessionId(),
      author,
      title,
      subtitle,
      body_blocks: cleanedBlocks,
      footer: footer || null,
    });

    localStorage.removeItem(DRAFT_STORAGE_KEY);
    window.location.href = `/index.html#post/${encodeURIComponent(created.id)}`;
  } catch (err) {
    showError(err.message || 'Could not publish essay. Please try again.');
    publishBtn.disabled = false;
    publishBtn.textContent = 'Publish';
  }
}

[titleInput, subtitleInput, footerInput].forEach((el) => {
  el.addEventListener('input', () => {
    autoResizeTextarea(el);
    saveDraft();
  });
});

authorInput.addEventListener('input', saveDraft);
modeWriteBtn.addEventListener('click', () => setMode('write'));
modePreviewBtn.addEventListener('click', () => setMode('preview'));
publishBtn.addEventListener('click', handlePublish);

document.addEventListener('click', (e) => {
  if (slashState.open && !slashMenu.contains(e.target)) {
    closeSlashMenu();
  }
});

loadDraft();
autoResizeTextarea(titleInput);
autoResizeTextarea(subtitleInput);
autoResizeTextarea(footerInput);
renderBlocks();
computeStats();

trackEvent('editor_start', { metadata: { has_draft: Boolean(localStorage.getItem(DRAFT_STORAGE_KEY)) } });
