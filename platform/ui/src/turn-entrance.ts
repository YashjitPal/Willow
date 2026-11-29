const sampleEmphasisedEase = (t: number): number => {
  const axis = (c1: number, c2: number, u: number) => {
    const a = 3 * c1;
    const b = 3 * (c2 - c1) - a;
    const c = 1 - a - b;
    return ((c * u + b) * u + a) * u;
  };
  const axisSlope = (c1: number, c2: number, u: number) => {
    const a = 3 * c1;
    const b = 3 * (c2 - c1) - a;
    const c = 1 - a - b;
    return (3 * c * u + 2 * b) * u + a;
  };
  let u = t;
  for (let i = 0; i < 5; i += 1) {
    const slope = axisSlope(0.2, 0, u);
    if (Math.abs(slope) < 1e-6) break;
    u -= (axis(0.2, 0, u) - t) / slope;
  }
  return axis(0, 1, Math.min(1, Math.max(0, u)));
};

// The empty space and the real scroll travel share one clock. After a short
// reply the new turn starts at the composer even if it has little distance to scroll.
export function animateTurnEntrance(
  container: HTMLElement,
  elements: HTMLElement[],
  anchorTop: () => number,
  offset: number,
): () => void {
  const startTop = container.scrollTop;
  const target = () => Math.max(0, Math.min(anchorTop(), container.scrollHeight - container.clientHeight));
  const scrollLeg = Math.max(0, target() - startTop);
  const travel = offset + scrollLeg;
  const duration = Math.min(520, Math.max(240, 240 + travel * 0.28));
  let frame = 0;
  let translation = offset;

  const translate = (y: number) => {
    translation = y;
    for (const el of elements) el.style.transform = y ? `translateY(${y}px)` : '';
  };
  const detach = () => {
    container.removeEventListener('wheel', interrupt);
    container.removeEventListener('touchstart', interrupt);
    container.removeEventListener('keydown', interrupt);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    detach();
    translate(0);
  };
  function interrupt() {
    cancelAnimationFrame(frame);
    detach();
    const remaining = translation;
    const start = performance.now();
    const settle = (now: number) => {
      const t = Math.min(1, (now - start) / 120);
      translate(remaining * (1 - sampleEmphasisedEase(t)));
      if (t < 1) frame = requestAnimationFrame(settle);
    };
    frame = requestAnimationFrame(settle);
  }

  translate(offset);
  container.addEventListener('wheel', interrupt, { passive: true });
  container.addEventListener('touchstart', interrupt, { passive: true });
  container.addEventListener('keydown', interrupt);
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const travelled = travel * sampleEmphasisedEase(t);
    translate(t === 1 ? 0 : Math.max(0, offset - travelled));
    const fraction = scrollLeg ? Math.max(0, Math.min(1, (travelled - offset) / scrollLeg)) : 1;
    // Re-read the anchor as the reply lays out. A late frame must never rewind the scroll.
    const next = startTop + Math.max(0, target() - startTop) * fraction;
    if (next > container.scrollTop) container.scrollTop = next;
    if (t < 1) frame = requestAnimationFrame(step);
    else detach();
  };
  frame = requestAnimationFrame(step);
  return stop;
}
