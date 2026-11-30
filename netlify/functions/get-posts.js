const { getPool, jsonResponse, handleOptions, isValidUuid } = require('./_shared');

exports.handler = async (event) => {
  const preflight = handleOptions(event);
  if (preflight) return preflight;

  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  try {
    const pool = getPool();
    const id = event.queryStringParameters?.id;

    if (id) {
      if (!isValidUuid(id)) {
        return jsonResponse(400, { error: 'Invalid post ID format' });
      }

      const { rows } = await pool.query(
        `
        SELECT id, author_visitor_id, title, subtitle, body_blocks, plain_text,
               footer, author, word_count, estimated_read_secs, created_at
        FROM public.posts
        WHERE id = $1
        LIMIT 1;
        `,
        [id]
      );

      if (rows.length === 0) {
        return jsonResponse(404, { error: 'Post not found' });
      }

      return jsonResponse(200, { post: rows[0] });
    }

    const limit = Math.min(Math.max(parseInt(event.queryStringParameters?.limit || '50', 10) || 50, 1), 100);
    const offset = Math.max(parseInt(event.queryStringParameters?.offset || '0', 10) || 0, 0);

    const { rows } = await pool.query(
      `
      SELECT id, title, subtitle, author, word_count, estimated_read_secs, created_at
      FROM public.posts
      ORDER BY created_at DESC
      LIMIT $1 OFFSET $2;
      `,
      [limit, offset]
    );

    return jsonResponse(200, { posts: rows });
  } catch (err) {
    console.error('get-posts error:', err);
    return jsonResponse(500, { error: 'Failed to load posts' });
  }
};
