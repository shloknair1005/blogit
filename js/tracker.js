const VISITOR_KEY = 'folio_visitor_id';
const SESSION_KEY = 'folio_session_id';

export function getVisitorId() {
  let id = localStorage.getItem(VISITOR_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(VISITOR_KEY, id);
  }
  return id;
}

export function getSessionId() {
  let id = sessionStorage.getItem(SESSION_KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(SESSION_KEY, id);
  }
  return id;
}

function sendBeaconPayload(payload) {
  const body = JSON.stringify(payload);
  if (navigator.sendBeacon) {
    const blob = new Blob([body], { type: 'application/json' });
    navigator.sendBeacon('/api/track', blob);
  } else {
    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  }
}

export function trackEvent(eventName, { postId = null, metadata = {}, isReader = false } = {}) {
  sendBeaconPayload({
    visitor_id: getVisitorId(),
    session_id: getSessionId(),
    event_name: eventName,
    post_id: postId,
    metadata,
    is_reader: isReader,
  });
}

/**
 * Tracks active reading seconds (pauses when tab is hidden) and max scroll depth (0-100%)
 * for an open article, flushing via sendBeacon on visibilitychange / pagehide / stop().
 */
export class ReadingTracker {
  constructor(postId, referrerSource = 'direct') {
    this.postId = postId;
    this.referrerSource = referrerSource;
    this.visitorId = getVisitorId();
    this.sessionId = getSessionId();
    this.activeSeconds = 0;
    this.maxScrollPct = 0;
    this.timer = null;
    this.stopped = false;

    this.onScroll = this.handleScroll.bind(this);
    this.onVisibilityChange = this.handleVisibilityChange.bind(this);
    this.onPageHide = this.flush.bind(this);
  }

  start() {
    this.handleScroll();
    this.startTimer();
    window.addEventListener('scroll', this.onScroll, { passive: true });
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pagehide', this.onPageHide);
  }

  startTimer() {
    if (this.timer || document.visibilityState !== 'visible') return;
    this.timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        this.activeSeconds += 1;
      }
    }, 1000);
  }

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  handleScroll() {
    const doc = document.documentElement;
    const scrollTop = window.scrollY || doc.scrollTop || 0;
    const scrollHeight = doc.scrollHeight - doc.clientHeight;
    if (scrollHeight <= 0) {
      this.maxScrollPct = 100;
      return;
    }
    const pct = Math.min(100, Math.max(0, (scrollTop / scrollHeight) * 100));
    if (pct > this.maxScrollPct) {
      this.maxScrollPct = Number(pct.toFixed(2));
    }
  }

  handleVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      this.stopTimer();
      this.flush();
    } else {
      this.startTimer();
    }
  }

  flush() {
    if (!this.postId) return;
    sendBeaconPayload({
      visitor_id: this.visitorId,
      session_id: this.sessionId,
      post_id: this.postId,
      is_reader: true,
      reading_session: {
        session_id: this.sessionId,
        post_id: this.postId,
        active_read_seconds: this.activeSeconds,
        max_scroll_pct: this.maxScrollPct,
        referrer_source: this.referrerSource,
      },
    });
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.stopTimer();
    this.flush();
    window.removeEventListener('scroll', this.onScroll);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('pagehide', this.onPageHide);
  }
}
