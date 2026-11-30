-- 1. Enable pgvector extension in Supabase
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- 2. Users dimension table (Tracks visitors, readers, writers, and activity timestamps)
CREATE TABLE public.users (
    visitor_id UUID PRIMARY KEY,
    display_name TEXT,                       -- Populated when a user publishes a post
    is_reader BOOLEAN DEFAULT FALSE,         -- TRUE once they open at least 1 post
    is_writer BOOLEAN DEFAULT FALSE,         -- TRUE once they publish at least 1 post
    first_seen_at TIMESTAMPTZ DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ DEFAULT NOW(),
    visit_days_count INT DEFAULT 1           -- Incremented when seen on a new UTC calendar day
);

-- 3. Posts table (Content + Semantic Embeddings)
CREATE TABLE public.posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author_visitor_id UUID REFERENCES public.users(visitor_id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    body_blocks JSONB NOT NULL,              -- Structured JSON array from the block editor
    plain_text TEXT NOT NULL,                -- Stripped text used for embedding & snippets
    footer TEXT,
    author TEXT NOT NULL,
    word_count INT DEFAULT 0,
    estimated_read_secs INT DEFAULT 60,
    embedding extensions.halfvec(768),       -- 768-dim half-precision vector (Gemini text-embedding-004)
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Reading Sessions table (Granular dwell time, scroll depth, and session timestamps per read)
CREATE TABLE public.reading_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL,                -- Browser tab session ID
    visitor_id UUID REFERENCES public.users(visitor_id) ON DELETE CASCADE,
    post_id UUID REFERENCES public.posts(id) ON DELETE CASCADE,
    active_read_seconds INT DEFAULT 0,       -- Only counts time while tab is visible/active
    max_scroll_pct NUMERIC(5,2) DEFAULT 0,   -- 0.00 to 100.00
    referrer_source TEXT,                    -- 'feed', 'semantic_search', 'direct'
    started_at TIMESTAMPTZ DEFAULT NOW(),
    ended_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (session_id, post_id)
);

-- 5. Raw Behavioral Events log (Append-only event stream for retention & funnel analysis)
CREATE TABLE public.analytics_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    visitor_id UUID REFERENCES public.users(visitor_id) ON DELETE CASCADE,
    session_id UUID,
    event_name TEXT NOT NULL,                -- 'page_view', 'post_open', 'post_publish', 'semantic_search', 'editor_start'
    post_id UUID REFERENCES public.posts(id) ON DELETE SET NULL,
    metadata JSONB DEFAULT '{}'::jsonb,      -- e.g., {"query": "...", "result_count": 4, "top_similarity": 0.72}
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Indexes for Vector Search & Fast Querying
CREATE INDEX posts_embedding_hnsw_idx
ON public.posts
USING hnsw (embedding extensions.halfvec_cosine_ops)
WITH (m = 16, ef_construction = 64);

CREATE INDEX idx_reading_sessions_post_id ON public.reading_sessions(post_id);
CREATE INDEX idx_reading_sessions_visitor_date ON public.reading_sessions(visitor_id, started_at);
CREATE INDEX idx_analytics_events_name_date ON public.analytics_events(event_name, created_at);
CREATE INDEX idx_users_last_seen ON public.users(last_seen_at);

-- 7. Enable Row Level Security (Netlify Functions & PowerBI/Databricks DB credentials bypass RLS)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reading_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_events ENABLE ROW LEVEL SECURITY;
