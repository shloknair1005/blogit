const {
  getPool,
  jsonResponse,
  handleOptions,
  isValidUuid,
  extractPlainText,
  embedText,
  upsertUser,
} = require('./_shared');

exports.handler = async (event) => {
  const preflight = handleOptions(event);
  if (preflight) return preflight;

  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return jsonResponse(400, { error: 'Invalid JSON payload' });
  }

  const { visitor_id, session_id, title, subtitle, body_blocks, footer, author } = body;

  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  const cleanSubtitle = typeof subtitle === 'string' ? subtitle.trim() : '';
  const cleanAuthor = typeof author === 'string' ? author.trim() : '';
  const cleanFooter = typeof footer === 'string' ? footer.trim() : null;

  if (!cleanTitle || !cleanSubtitle || !cleanAuthor) {
    return jsonResponse(400, { error: 'Title, subtitle, and author are required.' });
  }

  if (!Array.isArray(body_blocks) || body_blocks.length === 0) {
    return jsonResponse(400, { error: 'Essay body cannot be empty.' });
  }

  const plainBody = extractPlainText(body_blocks);
  if (!plainBody) {
    return jsonResponse(400, { error: 'Essay body must contain text.' });
  }

  const fullPlainText = [cleanTitle, cleanSubtitle, plainBody, cleanFooter].filter(Boolean).join('\n\n');
  const words = plainBody.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const estimatedReadSecs = Math.max(60, Math.round((wordCount / 220) * 60));

  let embeddingVector = null;
  if (process.env.GEMINI_API_KEY) {
    try {
      embeddingVector = await embedText(fullPlainText, 'RETRIEVAL_DOCUMENT');
    } catch (embedErr) {
      console.error('Embedding generation failed during publish:', embedErr);
      return jsonResponse(502, { error: 'Failed to generate semantic embedding for this essay.' });
    }
  }

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const validVisitorId = isValidUuid(visitor_id) ? visitor_id : null;
    if (validVisitorId) {
      await upsertUser(client, {
        visitorId: validVisitorId,
        displayName: cleanAuthor,
        isWriter: true,
      });
    }

    const insertResult = await client.query(
      `
      INSERT INTO public.posts (
        author_visitor_id, title, subtitle, body_blocks, plain_text,
        footer, author, word_count, estimated_read_secs, embedding
      )
      VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10::extensions.halfvec)
      RETURNING id, title, created_at;
      `,
      [
        validVisitorId,
        cleanTitle,
        cleanSubtitle,
        JSON.stringify(body_blocks),
        plainBody,
        cleanFooter,
        cleanAuthor,
        wordCount,
        estimatedReadSecs,
        embeddingVector,
      ]
    );

    const createdPost = insertResult.rows[0];

    if (validVisitorId) {
      await client.query(
        `
        INSERT INTO public.analytics_events (visitor_id, session_id, event_name, post_id, metadata)
        VALUES ($1, $2, 'post_publish', $3, $4::jsonb);
        `,
        [
          validVisitorId,
          isValidUuid(session_id) ? session_id : null,
          createdPost.id,
          JSON.stringify({ word_count: wordCount, block_count: body_blocks.length }),
        ]
      );
    }

    await client.query('COMMIT');
    return jsonResponse(201, { post: createdPost });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('publish-post error:', err);
    return jsonResponse(500, { error: 'Failed to publish essay' });
  } finally {
    client.release();
  }
};
