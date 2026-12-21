// Layout only. Musical state continues to belong to the existing follow ports.
const COMPACT_QUERY = '(max-width: 640px), (max-height: 560px) and (max-width: 1024px)';

export function createViolinDockPresentation({ root } = {}) {
  const win = root?.ownerDocument?.defaultView;
  let dock = null, workspace = null, score = null;
  let resize = null, mutation = null, frame = null, key = null;
  let detailScroll = null;
  let detailOpen = false, followPending = false, disposed = false;

  let playing = false, smoothTarget = null;

  function cancelMotion() {
    if (smoothTarget === null) return;
    smoothTarget = null;
    win?.scrollBy?.({ top: 0, behavior: 'instant' });
  }

  const scrollEnded = () => { smoothTarget = null; };

  function setDetail(open, focus = false) {
    if (open && !detailOpen) {
      cancelMotion();
      detailScroll = null;
    }
    const restoreY = !open && detailOpen ? detailScroll : null;
    detailOpen = open;
    const detail = root?.querySelector?.('[data-violin-detail]');
    const button = root?.querySelector?.('[data-action="toggle-violin-detail"]');
    if (detail) detail.hidden = !open;
    button?.setAttribute?.('aria-expanded', String(open));
    if (focus) {
      const target = open ? detail?.querySelector?.('[data-action="close-violin-detail"]') : button;
      target?.focus?.({ preventScroll: true });
      // Replacing the dock during a tempo update may collapse the page temporarily.
      if (Number.isFinite(restoreY) && win?.scrollY !== restoreY) {
        win?.scrollTo?.({ top: restoreY, behavior: 'instant' });
      }
    }
  }

  function update() {
    frame = null;
    if (disposed || !dock) return;
    const follow = followPending;
    followPending = false;
    if (detailOpen && !win.matchMedia(COMPACT_QUERY).matches) setDetail(false);
    const viewport = win.visualViewport;
    const bottomInset = viewport && viewport.scale === 1
      ? Math.max(0, win.innerHeight - viewport.height - viewport.offsetTop) : 0;
    const bottom = `${bottomInset}px`;
    if (workspace && dock.style.bottom !== bottom) dock.style.bottom = bottom;
    const bounds = dock.getBoundingClientRect();
    if (Number.isFinite(bounds.height) && bounds.height > 0) {
      workspace?.style?.setProperty('--violin-dock-height', `${Math.ceil(bounds.height + bottomInset)}px`);
    }
    // The transport owns playback state even during rests or without a fingerboard.
    if (!follow || !playing || detailOpen || viewport?.scale > 1) return;
    const cursor = score?.querySelector?.('img[id^="cursorImg-"]');
    if (dock.isConnected === false || score?.isConnected === false || cursor?.isConnected === false) return;
    const active = cursor?.getBoundingClientRect?.();
    if (!active || active.height <= 0) return;
    const note = score?.querySelector?.('[data-st-score-highlight="true"]')?.getBoundingClientRect?.() ?? active;
    const scoreBounds = score?.getBoundingClientRect?.();
    if (scoreBounds && Number.isFinite(note.left) && Number.isFinite(note.right)) {
      const leftEdge = Math.max(0, scoreBounds.left) + 8;
      const rightEdge = Math.min(win.innerWidth, scoreBounds.right) - 8;
      const horizontalDelta = note.left < leftEdge ? note.left - leftEdge : note.right > rightEdge ? note.right - rightEdge : 0;
      if (rightEdge > leftEdge && Math.abs(horizontalDelta) > 1) score?.scrollBy?.({ left: horizontalDelta, behavior: 'instant' });
    }
    const top = (viewport?.offsetTop ?? 0) + 8;
    const viewportBottom = win.innerHeight - bottomInset;
    const bottomEdge = workspace && bounds.height > 0 ? Math.min(viewportBottom, bounds.top) - 8 : viewportBottom - 8;
    const available = bottomEdge - top;
    if (available <= 0) return;
    const center = active.top + active.height / 2;
    const clipped = active.top < top || active.bottom > bottomEdge;
    if (!clipped && center < top + available * 0.7) return;

    // Leave room to read ahead, but keep a tall staff entirely visible when possible.
    const inset = Math.max(0, available * 0.3 - active.height / 2);
    const delta = active.top - top - inset;
    if (Math.abs(delta) <= 1) return;
    const target = Math.round((win.scrollY ?? 0) + delta);
    if (target === smoothTarget) return;
    const smooth = !clipped && !win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    smoothTarget = smooth ? target : null;
    win.scrollBy({ top: delta, behavior: smooth ? 'smooth' : 'instant' });
  }

  function schedule(follow = false) {
    if (disposed || !dock) return;
    followPending ||= follow;
    if (frame !== null) return;
    if (typeof win?.requestAnimationFrame === 'function') frame = win.requestAnimationFrame(update);
    else update();
  }
  const resized = () => schedule(true);
  const viewportScrolled = () => schedule(false);
  const escaped = event => {
    if (event.key === 'Escape' && detailOpen) { event.preventDefault?.(); setDetail(false, true); }
  };

  function disconnect() {
    cancelMotion();
    win?.removeEventListener?.('scrollend', scrollEnded);
    resize?.disconnect(); mutation?.disconnect();
    resize = mutation = null;
    if (frame !== null) win?.cancelAnimationFrame?.(frame);
    frame = null; followPending = false;
    workspace?.style?.removeProperty('--violin-dock-height');
    if (dock?.style) dock.style.bottom = '';
    win?.removeEventListener?.('resize', resized);
    win?.visualViewport?.removeEventListener?.('resize', resized);
    win?.visualViewport?.removeEventListener?.('scroll', viewportScrolled);
    root?.removeEventListener?.('keydown', escaped);
    dock = workspace = score = null;
  }

  return Object.freeze({
    setPlaying(value) {
      if (disposed || playing === value) return;
      playing = value;
      if (playing) schedule(true);
      else cancelMotion();
    },
    captureScroll() {
      if (detailOpen && detailScroll === null) detailScroll = win?.scrollY;
    },
    synchronize(nextKey) {
      if (disposed) return;
      if (nextKey !== key) { detailOpen = false; key = nextKey; }
      const nextDock = root?.querySelector?.('[data-violin-dock]') ?? root?.querySelector?.('.practice-playback') ?? null;
      if (nextDock !== dock) {
        disconnect(); dock = nextDock;
        workspace = root?.querySelector?.('.piece-workspace') ?? null;
        score = root?.querySelector?.('#st-score-root') ?? null;
        if (dock) {
          win?.addEventListener?.('resize', resized);
          win?.addEventListener?.('scrollend', scrollEnded);
          win?.visualViewport?.addEventListener?.('resize', resized);
          win?.visualViewport?.addEventListener?.('scroll', viewportScrolled);
          root?.addEventListener?.('keydown', escaped);
          resize = typeof win?.ResizeObserver === 'function' ? new win.ResizeObserver(resized) : null;
          resize?.observe(dock);
          mutation = typeof win?.MutationObserver === 'function' ? new win.MutationObserver(() => schedule(true)) : null;
          if (score) mutation?.observe(score, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-st-score-highlight'] });
        }
      }
      setDetail(detailOpen);
      schedule(true);
    },
    toggleDetail() { if (dock) setDetail(!detailOpen, true); },
    closeDetail() { setDetail(false, true); },
    dispose() {
      disposed = true;
      disconnect();
    },
  });
}
