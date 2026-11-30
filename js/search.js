import { searchPosts } from './api.js';
import { getVisitorId, getSessionId } from './tracker.js';
import { escapeHtml } from './render.js';

export function initSearch({ onResults, onReset, onSearching }) {
  const input = document.getElementById('semantic-search-input');
  const clearBtn = document.getElementById('search-clear-btn');
  const resetFeedBtn = document.getElementById('reset-feed-btn');
  const statusBar = document.getElementById('search-status-bar');
  const statusText = document.getElementById('search-status-text');

  if (!input) return;

  let debounceTimer = null;
  let activeRequestId = 0;

  function updateClearVisibility() {
    if (clearBtn) {
      clearBtn.classList.toggle('visible', input.value.trim().length > 0);
    }
  }

  function clearSearch() {
    clearTimeout(debounceTimer);
    activeRequestId += 1;
    input.value = '';
    updateClearVisibility();
    statusBar?.classList.add('hidden');
    onReset();
  }

  async function executeSearch(query) {
    const requestId = ++activeRequestId;
    onSearching(query);

    try {
      const results = await searchPosts(query, getVisitorId(), getSessionId());
      if (requestId !== activeRequestId) return;

      if (statusBar && statusText) {
        statusText.innerHTML = `Showing <strong>${results.length}</strong> semantic ${results.length === 1 ? 'match' : 'matches'} for &ldquo;${escapeHtml(query)}&rdquo;`;
        statusBar.classList.remove('hidden');
      }

      onResults(results, query);
    } catch (err) {
      if (requestId !== activeRequestId) return;
      if (statusBar && statusText) {
        statusText.textContent = err.message || 'Semantic search is temporarily unavailable.';
        statusBar.classList.remove('hidden');
      }
      onResults([], query, err);
    }
  }

  input.addEventListener('input', () => {
    updateClearVisibility();
    const query = input.value.trim();
    clearTimeout(debounceTimer);

    if (!query) {
      statusBar?.classList.add('hidden');
      onReset();
      return;
    }

    debounceTimer = window.setTimeout(() => {
      executeSearch(query);
    }, 300);
  });

  clearBtn?.addEventListener('click', clearSearch);
  resetFeedBtn?.addEventListener('click', clearSearch);
}
