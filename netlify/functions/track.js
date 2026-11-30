const {
  getPool,
  jsonResponse,
  handleOptions,
  isValidUuid,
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

  const { visitor_id, session_id, event_name, post_id, metadata, is_reader, reading_session } = body;

  if (!isValidUuid(visitor_id)) {
    return jsonResponse(400, { error: 'Valid visitor_id UUID is required' });
  }

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const readerFlag = Boolean(is_reader) || event_name === 'post_open' || Boolean(reading_session);
    await upsertUser(client, {
      visitorId: visitor_id,
      isReader: readerFlag,
    });

    const validSessionId = isValidUuid(session_id) ? session_id : null;
    const validPostId = isValidUuid(post_id) ? post_id : null;

    if (reading_session && isValidUuid(reading_session.session_id) && isValidUuid(reading_session.post_id)) {
      const activeSecs = Math.max(0, Math.round(Number(reading_session.active_read_seconds) || 0));
      const maxScroll = Math.min(100, Math.max(0, Number(reading_session.max_scroll_pct) || 0));
      const referrerSource = typeof reading_session.referrer_source === 'string'
        ? reading_session.referrer_source.slice(0, 64)
        : 'direct';

      await client.query(
        `
        INSERT INTO public.reading_sessions (
          session_id, visitor_id, post_id, active_read_seconds, max_scroll_pct, referrer_source, started_at, ended_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
        ON CONFLICT (session_id, post_id) DO UPDATE SET
          active_read_seconds = GREATEST(public.reading_sessions.active_read_seconds, EXCLUDED.active_read_seconds),
          max_scroll_pct = GREATEST(public.reading_sessions.max_scroll_pct, EXCLUDED.max_scroll_pct),
          ended_at = NOW();
        `,
        [
          reading_session.session_id,
          visitor_id,
          reading_session.post_id,
          activeSecs,
          maxScroll,
          referrerSource,
        ]
      );
    }

    if (typeof event_name === 'string' && event_name.trim()) {
      await client.query(
        `
        INSERT INTO public.analytics_events (visitor_id, session_id, event_name, post_id, metadata)
        VALUES ($1, $2, $3, $4, $5::jsonb);
        `,
        [
          visitor_id,
          validSessionId,
          event_name.trim().slice(0, 64),
          validPostId,
          JSON.stringify(metadata && typeof metadata === 'object' ? metadata : {}),
        ]
      );
    }

    await client.query('COMMIT');
    return jsonResponse(200, { ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('track error:', err);
    return jsonResponse(500, { error: 'Failed to record telemetry' });
  } finally {
    client.release();
  }
};
