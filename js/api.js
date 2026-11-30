const API_BASE = '/api';

async function requestJson(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export async function fetchPosts() {
  const data = await requestJson('/posts');
  return data.posts || [];
}

export async function fetchPostById(id) {
  const data = await requestJson(`/posts?id=${encodeURIComponent(id)}`);
  return data.post;
}

export async function searchPosts(query, visitorId, sessionId) {
  const params = new URLSearchParams({ q: query });
  if (visitorId) params.set('visitor_id', visitorId);
  if (sessionId) params.set('session_id', sessionId);
  const data = await requestJson(`/search?${params.toString()}`);
  return data.results || [];
}

export async function publishPost(payload) {
  const data = await requestJson('/publish-post', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.post;
}
