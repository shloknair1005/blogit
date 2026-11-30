const {
  getPool,
  jsonResponse,
  handleOptions,
  isValidUuid,
  embedText,
  upsertUser,
} = require('./_shared');

const SIMILARITY_THRESHOLD = 0.38;

exports.handler = async (event) => {
  const preflight = handleOptions(event);
  if (preflight) return preflight;

  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  const query = (event.queryStringParameters?.q || '').trim();
  const visitorId = event.queryStringParameters?.visitor_id;
  const sessionId = event.queryStringParameters?.session_id;

  if (!query) {
    return jsonResponse(200, { query: '', results: [] });
  }

  try {
    const queryVector = await embedText(query, 'RETRIEVAL_QUERY');
    const pool = getPool();

    const { rows } = await pool.query(
      `
      SELECT id, title, subtitle, author, word_count, estimated_read_secs, created_at,
             ROUND((1 - (embedding <=> $1::extensions.halfvec(768)))::numeric, 4) AS similarity
      FROM public.posts
      WHERE embedding IS NOT NULL
        AND (1 - (embedding <=> $1::extensions.halfvec(768))) > $2
      ORDER BY embedding <=> $1::extensions.halfvec(768) ASC
      LIMIT 20;
      `,
      [queryVector, SIMILARITY_THRESHOLD]
    );

    if (isValidUuid(visitorId)) {
      const client = await pool.connect();
      try {
        await upsertUser(client, { visitorId });
        await client.query(
          `
          INSERT INTO public.analytics_events (visitor_id, session_id, event_name, metadata)
          VALUES ($1, $2, 'semantic_search', $3::jsonb);
          `,
          [
            visitorId,
            isValidUuid(sessionId) ? sessionId : null,
            JSON.stringify({
              query,
              result_count: rows.length,
              top_similarity: rows.length > 0 ? Number(rows[0].similarity) : null,
            }),
          ]
        );
      } finally {
        client.release();
      }
    }

    return jsonResponse(200, { query, results: rows });
  } catch (err) {
    console.error('search error:', err);
    return jsonResponse(500, { error: 'Semantic search failed' });
  }
};
