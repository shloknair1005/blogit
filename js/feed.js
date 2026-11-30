import { fetchPosts, fetchPostById } from './api.js';
import { trackEvent, ReadingTracker } from './tracker.js';
import { escapeHtml, formatDate, formatReadTime, renderArticleHtml } from './render.js';
import { initSearch } from './search.js';

const feedView = document.getElementById('feed-view');
const articleView = document.getElementById('article-view');
const postsGrid = document.getElementById('posts-grid');
const feedState = document.getElementById('feed-state');
const articleContent = document.getElementById('article-content');

let cachedPosts = [];
let activeSearchQuery = '';
let activeReaderTracker = null;

function showStatePanel(title, message, actionHtml = '') {
  postsGrid.innerHTML = '';
  feedState.innerHTML = `
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(message)}</p>
    ${actionHtml}
  `;
  feedState.classList.remove('hidden');
}

function hideStatePanel() {
  feedState.classList.add('hidden');
  feedState.innerHTML = '';
}

function renderCards(posts, { isSearch = false } = {}) {
  if (!posts || posts.length === 0) {
    if (isSearch) {
      showStatePanel(
        'No close semantic matches',
        'Try rephrasing your concept or clear the search to browse all essays.'
      );
    } else {
      showStatePanel(
        'No essays published yet',
        'Be the first to publish an essay on Folio.',
        '<a href="/write.html" class="btn-primary">Write an Essay</a>'
      );
    }
    return;
  }

  hideStatePanel();

  postsGrid.innerHTML = posts
    .map((post) => {
      const similarityPct = post.similarity != null
        ? Math.round(Number(post.similarity) * 100)
        : null;
      const badgeHtml = isSearch && similarityPct !== null
        ? `<div class="match-badge">${similarityPct}% semantic match</div>`
        : '';

      return `
        <a href="#post/${encodeURIComponent(post.id)}" class="post-card" data-post-id="${escapeHtml(post.id)}">
          <div class="post-card-top">
            ${badgeHtml}
            <h2 class="post-card-title">${escapeHtml(post.title)}</h2>
            <p class="post-card-subtitle">${escapeHtml(post.subtitle)}</p>
          </div>
          <div class="post-card-meta">
            <span class="meta-author">${escapeHtml(post.author)}</span>
            <span class="meta-dot">&middot;</span>
            <span>${formatDate(post.created_at)}</span>
            <span class="meta-dot">&middot;</span>
            <span>${formatReadTime(post.estimated_read_secs)}</span>
          </div>
        </a>
      `;
    })
    .join('');
}

async function loadFeed() {
  showStatePanel('Loading essays…', 'Fetching the latest dispatches.');
  try {
    cachedPosts = await fetchPosts();
    renderCards(cachedPosts, { isSearch: false });
  } catch (err) {
    showStatePanel('Unable to load essays', err.message || 'Check your database connection and try again.');
  }
}

function stopActiveTracker() {
  if (activeReaderTracker) {
    activeReaderTracker.stop();
    activeReaderTracker = null;
  }
}

async function openArticle(postId) {
  stopActiveTracker();
  feedView.classList.add('hidden');
  articleView.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'instant' });

  articleContent.innerHTML = `
    <div class="state-panel">
      <h3>Loading essay…</h3>
      <p>Preparing reading view.</p>
    </div>
  `;

  try {
    const post = await fetchPostById(postId);
    document.title = `${post.title} — Folio`;
    articleContent.innerHTML = renderArticleHtml(post);

    const referrerSource = activeSearchQuery ? 'semantic_search' : 'feed';
    trackEvent('post_open', {
      postId: post.id,
      isReader: true,
      metadata: {
        referrer_source: referrerSource,
        search_query: activeSearchQuery || null,
      },
    });

    activeReaderTracker = new ReadingTracker(post.id, referrerSource);
    activeReaderTracker.start();
  } catch (err) {
    articleContent.innerHTML = `
      <div class="state-panel">
        <h3>Essay unavailable</h3>
        <p>${escapeHtml(err.message || 'This essay could not be loaded.')}</p>
        <a href="#/" class="btn-primary">Return to feed</a>
      </div>
    `;
  }
}

function showFeedView() {
  stopActiveTracker();
  document.title = 'Folio — Editorial Essays';
  articleView.classList.add('hidden');
  feedView.classList.remove('hidden');
}

function handleRoute() {
  const hash = window.location.hash || '#/';
  const match = hash.match(/^#\/?post\/([^/]+)$/);
  if (match) {
    openArticle(decodeURIComponent(match[1]));
  } else {
    showFeedView();
  }
}

initSearch({
  onSearching: () => {
    if (!articleView.classList.contains('hidden')) {
      window.location.hash = '#/';
    }
    showStatePanel('Searching…', 'Finding conceptually related essays.');
  },
  onResults: (results, query, err) => {
    activeSearchQuery = query;
    if (err) {
      showStatePanel('Search error', err.message || 'Could not complete semantic search.');
      return;
    }
    renderCards(results, { isSearch: true });
  },
  onReset: () => {
    activeSearchQuery = '';
    renderCards(cachedPosts, { isSearch: false });
  },
});

window.addEventListener('hashchange', handleRoute);

trackEvent('page_view', { metadata: { page: 'feed' } });
loadFeed().then(handleRoute);
