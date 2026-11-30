const { Pool } = require('pg');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let pool;

/**
 * Returns a singleton PostgreSQL connection pool configured for Supavisor
 * transaction pooling (max: 1 connection per serverless instance).
 */
function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL environment variable is not configured.');
    }
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 1,
      ssl: { rejectUnauthorized: false },
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 5000,
    });
  }
  return pool;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json',
};

function jsonResponse(statusCode, data) {
  return {
    statusCode,
    headers: CORS_HEADERS,
    body: JSON.stringify(data),
  };
}

function handleOptions(event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }
  return null;
}

function isValidUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Strips HTML tags and normalizes whitespace from a string.
 */
function stripHtml(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts plain text from structured editor blocks for embedding & word count.
 */
function extractPlainText(bodyBlocks) {
  if (!Array.isArray(bodyBlocks)) return '';
  return bodyBlocks
    .map((block) => {
      if (!block || block.type === 'divider') return '';
      return stripHtml(block.content || '');
    })
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Generates a 768-dimension embedding via Google Gemini text-embedding-004.
 * Returns a pgvector-compatible vector literal string, or null if API key is missing.
 */
async function embedText(text, taskType = 'RETRIEVAL_DOCUMENT') {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is not configured.');
  }

  const truncated = (text || '').slice(0, 20000);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'models/text-embedding-004',
      content: { parts: [{ text: truncated }] },
      taskType,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini embedding failed (${response.status}): ${errText}`);
  }

  const payload = await response.json();
  const values = payload?.embedding?.values;
  if (!Array.isArray(values) || values.length !== 768) {
    throw new Error('Unexpected embedding dimensions returned from Gemini.');
  }

  return `[${values.join(',')}]`;
}

/**
 * Upserts a visitor row in public.users, incrementing visit_days_count when
 * seen on a new UTC calendar day.
 */
async function upsertUser(client, { visitorId, displayName = null, isReader = false, isWriter = false }) {
  if (!isValidUuid(visitorId)) return;

  await client.query(
    `
    INSERT INTO public.users (visitor_id, display_name, is_reader, is_writer, first_seen_at, last_seen_at, visit_days_count)
    VALUES ($1, $2, $3, $4, NOW(), NOW(), 1)
    ON CONFLICT (visitor_id) DO UPDATE SET
      display_name = COALESCE(NULLIF(EXCLUDED.display_name, ''), public.users.display_name),
      is_reader = public.users.is_reader OR EXCLUDED.is_reader,
      is_writer = public.users.is_writer OR EXCLUDED.is_writer,
      visit_days_count = CASE
        WHEN (public.users.last_seen_at AT TIME ZONE 'UTC')::date < (NOW() AT TIME ZONE 'UTC')::date
          THEN public.users.visit_days_count + 1
        ELSE public.users.visit_days_count
      END,
      last_seen_at = NOW();
    `,
    [visitorId, displayName, Boolean(isReader), Boolean(isWriter)]
  );
}

module.exports = {
  getPool,
  jsonResponse,
  handleOptions,
  isValidUuid,
  stripHtml,
  extractPlainText,
  embedText,
  upsertUser,
};
